-- 20261226_1 — Recherche dans les documents : choisir « Règles et guides » ou « Notices ».
-- ============================================================================================================
-- Une question générale ne dit pas si elle attend la règle ou une notice, et aucun dosage ne sert les deux (mesures du
-- 2026-12-16, docs/regles/interroger-documentation.md) : la personne le dit à l'écran, la recherche s'y limite.
-- rag_rechercher reçoit un paramètre de plus, p_genre (NULL par défaut : recherche inchangée). Signature changée : DROP
-- puis CREATE, mêmes droits. Les edges déjà en ligne appellent par noms de paramètres et continuent de marcher.
--   regles  : documents d'autorité 1 à 3 (réglementation et normes, guides, avis techniques) ;
--   notices : tous les autres (documentation du fabricant, documents de l'entreprise sans autorité posée).
-- Le genre ne relâche aucun accès : il s'ajoute aux conditions de couche et d'organisation, dans chaque étape.
-- Tout le reste du corps est celui de 20261213_2, à l'identique.
-- Contrôle : une seule signature, de 13 paramètres ; anon sans droit (requêtes en fin de fichier).
-- Retour arrière : DROP de cette signature, puis rejouer 20261213_2.

DROP FUNCTION IF EXISTS public.rag_rechercher(uuid, text, vector, text, integer, text[], uuid, uuid, double precision, double precision, text[], text[]);

CREATE FUNCTION public.rag_rechercher(p_org_id uuid, p_modele text, p_vecteur vector, p_requete_mots text, p_nombre integer DEFAULT 8, p_couches text[] DEFAULT ARRAY['commune'::text, 'entreprise'::text, 'dossier'::text], p_client_id uuid DEFAULT NULL::uuid, p_equipment_model_id uuid DEFAULT NULL::uuid, p_poids_commune double precision DEFAULT 1.0, p_seuil double precision DEFAULT 0.35, p_metiers text[] DEFAULT NULL::text[], p_metiers_favoris text[] DEFAULT NULL::text[], p_genre text DEFAULT NULL::text)
 RETURNS TABLE(passage_id uuid, document_id uuid, couche text, titre text, document_type text, page_debut integer, page_fin integer, titre_section text, contenu text, similarite double precision, score double precision, provenance text, bucket text, storage_path text, autorite smallint, remplace_par_titre text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $$
DECLARE
  k_rrf CONSTANT int := 60;
  bonus_intersection CONSTANT double precision := 1.5;
  v_uid uuid := auth.uid();
  v_nombre int := LEAST(GREATEST(COALESCE(p_nombre, 8), 1), 20);
  v_reserve int;
  v_poids double precision := LEAST(GREATEST(COALESCE(p_poids_commune, 1.0), 0.1), 1.0);
  v_seuil double precision := COALESCE(p_seuil, 0.35);
  v_commune boolean;
  v_entreprise boolean;
  v_dossier boolean;
  v_personnel boolean;
  v_metiers text[] := CASE WHEN cardinality(p_metiers) > 0 THEN p_metiers END;
  v_favoris text[] := CASE WHEN cardinality(p_metiers_favoris) > 0 THEN p_metiers_favoris END;
  -- COALESCE : cardinality(NULL) vaut NULL, et un filtre NULL ne laisserait passer aucune ligne
  v_filtre boolean := (p_client_id IS NOT NULL OR p_equipment_model_id IS NOT NULL OR COALESCE(cardinality(p_metiers), 0) > 0);
  v_docs uuid[] := ARRAY[]::uuid[];
  v_ajout uuid[];
  v_requete text;
  v_mots tsquery;
  v_avec_mots boolean;
  v_avec_vecteur boolean := (p_vecteur IS NOT NULL);
  v_dim int;
  v_distance text;
  -- Genre demandé (20261226_1) : condition sur le document, ajoutée à chaque étape. Textes constants, jamais la saisie.
  v_genre text := CASE p_genre WHEN 'regles' THEN ' AND d.autorite BETWEEN 1 AND 3'
                               WHEN 'notices' THEN ' AND (d.autorite IS NULL OR d.autorite = 4)' ELSE '' END;
  v_par_index boolean := false;
  -- Conditions d'accès et de filtre, reprises telles quelles dans chaque étape (paramètres $3 à $10).
  v_acces CONSTANT text := $a$(   ($4 AND p.couche = 'commune')
          OR ($5 AND p.couche = 'entreprise' AND p.org_id = $3)
          OR ($6 AND p.couche = 'dossier' AND p.org_id = $3)
          OR ($7 AND p.couche = 'personnel' AND p.org_id = $3 AND p.created_by = $8))
         AND (NOT $9 OR p.document_id = ANY ($10))$a$;
BEGIN
  -- Garde en positif : un appelant sans utilisateur ou hors de l'org est refusé.
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  -- Nommer un client, c'est lire son dossier ET la liste de ses appareils (leurs documents communs) : il faut le
  -- droit de voir les clients, même si la couche « dossier » n'est pas demandée.
  IF p_client_id IS NOT NULL AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  IF p_genre IS NOT NULL AND p_genre NOT IN ('regles', 'notices') THEN
    RAISE EXCEPTION 'genre_invalide' USING ERRCODE = '22023';
  END IF;

  v_reserve := GREATEST(v_nombre * 4, 8);
  v_commune := ('commune' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('commune', NULL, NULL)) IS TRUE;
  v_entreprise := ('entreprise' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('entreprise', p_org_id, NULL)) IS TRUE;
  v_dossier := ('dossier' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS TRUE;
  v_personnel := ('personnel' = ANY (p_couches)) IS TRUE;

  -- Filtres : documents permis, calculés à partir des lignes de p_org_id seulement.
  IF v_filtre THEN
    -- « Quels documents s'appliquent à un équipement » n'a qu'une définition : la vue
    -- public.majordhome_equipment_model_documents (relevés du modèle, dépôts par marque + modèle, par marque, par
    -- appareil). On passe par elle, puis par rag_sources, toujours pour les lignes de p_org_id.
    SELECT COALESCE(array_agg(DISTINCT x.id), ARRAY[]::uuid[]) INTO v_docs
    FROM (
      -- modèle : par les équipements de l'org rattachés à ce modèle
      SELECT s.rag_document_id AS id
      FROM majordhome.equipments e
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND e.equipment_model_id = p_equipment_model_id
        -- les documents propres à UN appareil (plaque, facture d'un client) ne sont pas des documents du modèle
        AND vd.scope IS DISTINCT FROM 'appareil'
        AND EXISTS (SELECT 1 FROM majordhome.equipment_models m WHERE m.id = p_equipment_model_id AND m.org_id = p_org_id)
      UNION ALL
      -- modèle : directement (un modèle sans équipement), documents relevés du modèle et documents de sa marque
      SELECT s.rag_document_id
      FROM majordhome.equipment_models m
      JOIN majordhome.equipment_documents ed
        ON ed.org_id = p_org_id
       AND (ed.equipment_model_id = m.id OR (ed.scope = 'marque' AND ed.brand_key IS NOT NULL AND ed.brand_key = m.brand_key))
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
      UNION ALL
      -- client : son dossier
      SELECT d.id
      FROM majordhome.rag_documents d
      JOIN majordhome.clients c ON c.id = d.client_id AND c.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND d.client_id = p_client_id AND d.org_id = p_org_id
      UNION ALL
      -- client : les documents de ses appareils
      SELECT s.rag_document_id
      FROM majordhome.clients c
      JOIN majordhome.equipments e ON e.project_id = c.project_id
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
      UNION ALL
      -- cibles : documents communs dont une cible posée répond à la fiche modèle ou aux appareils du client (20261209_1,
      -- lectures bornées à p_org_id)
      SELECT unnest(majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['posee']))
      WHERE p_client_id IS NOT NULL OR p_equipment_model_id IS NOT NULL
      UNION ALL
      -- bibliothèque de métier (20261213_1, R803) : documents communs dont la nature, posée au dépôt, nomme un des
      -- métiers demandés. Un document transversal (aucun métier) n'en fait pas partie.
      SELECT d.id
      FROM majordhome.rag_documents d
      WHERE v_metiers IS NOT NULL AND d.couche = 'commune' AND d.metiers && v_metiers
    ) x;
  END IF;

  -- Mots trop fréquents dans le corpus écartés de la requête par mots (R808, 20261212_1) : en OU, chaque mot pèse
  -- autant, et un mot présent dans un passage sur cinq ou plus (« conduit », « section » de l'en-tête indexé) noie le
  -- classement. La fréquence se mesure sur le corpus, aucune liste de mots.
  v_mots := CASE WHEN length(btrim(COALESCE(p_requete_mots, ''))) > 2
                 THEN websearch_to_tsquery('majordhome.rag_fr'::regconfig, majordhome.rag_requete_rare(p_requete_mots)) ELSE NULL END;
  v_avec_mots := v_mots IS NOT NULL AND numnode(v_mots) > 0;

  IF v_avec_vecteur THEN
    v_dim := public.vector_dims(p_vecteur);
    -- Sans filtre : expression de l'index partiel du modèle (voisins approchés, balayage itératif derrière les
    -- conditions d'accès). Avec filtre : distance exacte sur le petit ensemble permis.
    v_distance := CASE WHEN v_filtre THEN '(v.embedding <=> $1)'
                       ELSE format('((v.embedding::public.vector(%s)) <=> ($1::public.vector(%s)))', v_dim, v_dim) END;
    PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
    -- Genre sans filtre d'appareil : le planificateur choisirait le calcul exact de toutes les distances du genre (6 s
    -- pour les règles et guides). On l'oblige à suivre l'index des vecteurs, qui avance jusqu'à remplir la réserve,
    -- 2 000 voisins lus au plus : une question de notice posée aux règles ne balaie pas tout l'index (12 s sans borne).
    IF p_genre IS NOT NULL AND NOT v_filtre THEN
      v_par_index := true;
      PERFORM set_config('enable_seqscan', 'off', true), set_config('enable_sort', 'off', true),
              set_config('hnsw.max_scan_tuples', '2000', true);
    END IF;
  ELSE
    v_distance := 'NULL::double precision';
  END IF;

  -- Les conditions d'accès sont écrites DANS chaque étape (comme Arpet), pas dans une étape commune : une étape
  -- commune serait calculée en entier (tous les passages permis) et l'index des vecteurs ne servirait plus.
  v_requete := format($q$
    WITH
    -- ÉTAPE 1 : recherche vectorielle (réserve × 4)
    -- Le tri et la limite sont faits d'abord, seuls (c'est la forme que l'index sait servir) ; le rang est numéroté
    -- ensuite, ce qui remet aussi en ordre exact les voisins rendus par le balayage itératif « relaxed_order ».
    -- Questions types (20261210_2) : les vecteurs des questions d'un passage sont cherchés de la même façon (même
    -- expression de distance, alias v, index partiel du modèle sur rag_question_vecteurs, même réserve) ; pour un
    -- passage, la plus petite distance l'emporte (à égalité, celle du passage), puis la réserve est reprise sur
    -- l'ensemble. par_question dit si c'est une question qui l'a emporté.
    par_vecteur AS (
      SELECT t.id, (1 - t.dist)::double precision AS sim, t.par_question,
             ROW_NUMBER() OVER (ORDER BY t.dist, t.id) AS rn
      FROM (
        SELECT u.id, u.dist, u.par_question
        FROM (
          SELECT DISTINCT ON (c.id) c.id, c.dist, c.par_question
          FROM (
            (SELECT p.id, %1$s AS dist, false AS par_question
             FROM majordhome.rag_vecteurs v
             JOIN majordhome.rag_passages p ON p.id = v.passage_id
             JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
             WHERE $11 AND v.modele = %2$L AND v.dimension = %4$s AND p.niveau = 1 AND %3$s
             ORDER BY %1$s
             LIMIT $13)
            UNION ALL
            (SELECT p.id, %1$s AS dist, true AS par_question
             FROM majordhome.rag_question_vecteurs v
             JOIN majordhome.rag_passage_questions q ON q.id = v.question_id
             JOIN majordhome.rag_passages p ON p.id = q.passage_id
             JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
             WHERE $11 AND v.modele = %2$L AND v.dimension = %4$s AND p.niveau = 1 AND %3$s
             ORDER BY %1$s
             LIMIT $13)
          ) c
          ORDER BY c.id, c.dist, c.par_question
        ) u
        ORDER BY u.dist, u.id
        LIMIT $13
      ) t
      WHERE (1 - t.dist) >= $12
    ),
    -- ÉTAPE 2 : plein texte (réserve × 4) — la requête arrive déjà en « ou »
    par_mots AS (
      SELECT p.id, ts_rank_cd(p.fts, $2)::double precision AS sim,
             ROW_NUMBER() OVER (ORDER BY ts_rank_cd(p.fts, $2) DESC) AS rn
      FROM majordhome.rag_passages p
      JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
      WHERE $14 AND p.fts @@ $2 AND p.niveau = 1 AND %3$s
      ORDER BY ts_rank_cd(p.fts, $2) DESC
      LIMIT $13
    ),
    -- ÉTAPE 6 : fusion avec détection d'intersection
    primaires AS (
      SELECT pv.id, pv.sim, pv.rn,
             CASE WHEN EXISTS (SELECT 1 FROM par_mots m WHERE m.id = pv.id) THEN 'intersection'
                  WHEN pv.par_question THEN 'question_type' ELSE 'vector' END AS src
      FROM par_vecteur pv
      UNION ALL
      SELECT m.id, NULL::double precision, m.rn, 'fulltext'
      FROM par_mots m
      WHERE NOT EXISTS (SELECT 1 FROM par_vecteur pv WHERE pv.id = m.id)
    )
    -- ÉTAPE 9 : RRF, bonus d'intersection, pondération de la couche commune
    SELECT p.id, p.document_id, p.couche, d.titre, d.document_type, p.page_debut, p.page_fin, p.titre_section,
           p.contenu, pr.sim,
           ((1.0 / ($15 + pr.rn)) * CASE WHEN pr.src = 'intersection' THEN $16 ELSE 1.0 END
              * CASE WHEN p.couche = 'commune' THEN $17 ELSE 1.0 END
              -- ÉTAPE 10 (20261213_1, 20261213_2) : nature du document. Autorité (R805) : réglementation et normes
              -- × 1,05, le reste × 1 — un départage, pas un reclassement : les scores RRF sont serrés (rang 1 = 0,0164,
              -- rang 8 = 0,0147), × 1,1 faisait passer un guide devant la notice d'un appareil sur une question propre
              -- à cet appareil. Édition remplacée par une plus récente (R811) × 0,4. Métier
              -- de la question (R810) : document de ce métier × 1,2, document d'un autre appareil × 0,6, document
              -- transversal ou de nature inconnue × 1.
              * CASE n.autorite WHEN 1 THEN 1.05 ELSE 1.0 END
              * CASE WHEN d.remplace_par IS NOT NULL THEN 0.4 ELSE 1.0 END
              * CASE WHEN $19::text[] IS NULL OR d.metiers IS NULL OR cardinality(d.metiers) = 0 THEN 1.0
                     WHEN d.metiers && $19::text[] THEN 1.2 ELSE 0.6 END)::double precision AS rrf,
           pr.src::text,
           CASE WHEN p.couche = 'commune' AND d.storage_path IS NOT NULL THEN 'documents-communs'
                WHEN p.couche = 'commune' THEN NULL ELSE d.source_bucket END,
           CASE WHEN p.couche = 'commune' THEN d.storage_path ELSE d.source_path END,
           n.autorite,
           r.titre
    FROM primaires pr
    JOIN majordhome.rag_passages p ON p.id = pr.id
    JOIN majordhome.rag_documents d ON d.id = p.document_id
    CROSS JOIN LATERAL (SELECT COALESCE(d.autorite,
                          CASE WHEN d.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin')
                               THEN 4::smallint END) AS autorite) n
    LEFT JOIN majordhome.rag_documents r ON r.id = d.remplace_par
    ORDER BY rrf DESC, p.document_id, p.page_debut, p.ordre
    LIMIT $18
  $q$, v_distance, p_modele, v_acces || v_genre, COALESCE(v_dim, 0));
  RETURN QUERY EXECUTE v_requete
  USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
        v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre, v_favoris;

  -- Premier passage vide avec un filtre : les documents dont une cible À VALIDER répond s'ajoutent ; s'ils en ajoutent
  -- au moins un, la même requête est rejouée une fois (le premier passage n'a rendu aucune ligne).
  IF v_filtre AND NOT FOUND AND (p_client_id IS NOT NULL OR p_equipment_model_id IS NOT NULL) THEN
    v_ajout := ARRAY(SELECT unnest(majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['a_valider']))
                     EXCEPT SELECT unnest(v_docs));
    IF cardinality(v_ajout) > 0 THEN
      v_docs := v_docs || v_ajout;
      RETURN QUERY EXECUTE v_requete
      USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
            v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre, v_favoris;
    END IF;
  END IF;

  -- Réglages du genre rendus : la suite de la transaction de l'appelant ne doit pas en hériter.
  IF v_par_index THEN
    PERFORM set_config('enable_seqscan', 'on', true), set_config('enable_sort', 'on', true),
            set_config('hnsw.max_scan_tuples', '20000', true);
  END IF;
END;
$$;

COMMENT ON FUNCTION public.rag_rechercher(uuid, text, vector, text, integer, text[], uuid, uuid, double precision, double precision, text[], text[], text) IS 'Outil Documents : recherche hybride (vecteurs + mots, fusion RRF), portage de rag.match_documents_v15 d''Arpet. Accès dérivé d''auth.uid() : membre actif de p_org_id, couches permises par rag_peut_lire. Le chemin d''origine d''un document commun (dossier d''une entreprise) n''est jamais rendu : seule sa copie de l''espace commun l''est. Avec un filtre (client ou modèle), les documents permis sont ceux de l''ancien filtre plus les documents communs dont une cible posée répond à l''appareil (rag_documents_par_cibles) ; si ce premier passage ne rend rien, les documents dont une cible à valider répond s''ajoutent et la requête est rejouée une fois. La branche vecteurs cherche aussi les vecteurs des questions types (rag_question_vecteurs, 20261210_2) : pour un passage, la meilleure proximité l''emporte, provenance question_type quand c''est une question. Mots trop fréquents du corpus écartés de la requête par mots (rag_requete_rare, 20261212_1). Nature des documents (20261213_1) : p_metiers = bibliothèque des métiers demandés (documents communs dont les métiers les recoupent) ; p_metiers_favoris = métiers de la question (document de ces métiers × 1,2, d''un autre appareil × 0,6) ; autorité × 1,05 (réglementation et normes, 20261213_2) ; édition remplacée × 0,4 ; colonnes autorite et remplace_par_titre. p_genre (20261226_1) : « regles » = documents d''autorité 1 à 3, « notices » = tous les autres, NULL = tout.';
REVOKE ALL ON FUNCTION public.rag_rechercher(uuid, text, vector, text, integer, text[], uuid, uuid, double precision, double precision, text[], text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_rechercher(uuid, text, vector, text, integer, text[], uuid, uuid, double precision, double precision, text[], text[], text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- Vérification après application :
--   SELECT p.pronargs, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS membre
--   FROM pg_proc p WHERE p.proname = 'rag_rechercher';   -- une ligne : 13, false, true
