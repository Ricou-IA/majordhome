-- 20261209_2_rag_rechercher_par_cibles.sql
-- Étiquetage des documents, tranche 2, tâche 2 : rag_rechercher suit les cibles d'un appareil.
-- Recréée à partir de sa définition ACTUELLE (20261201_2, identique en production le 2026-12-05), à trois changements
-- près, et rien d'autre (signature, colonnes, provenance, SECURITY DEFINER, search_path et droits inchangés) :
--   • dans le bloc du filtre (client ou modèle), les documents permis reçoivent en plus les documents communs dont une
--     cible POSÉE répond à l'appareil : majordhome.rag_documents_par_cibles(…, ARRAY['posee']) (20261209_1) ;
--   • si ce premier passage ne rend rien, les documents dont une cible À VALIDER répond s'y ajoutent ; s'ils en ajoutent
--     au moins un, la même requête est rejouée une fois ;
--   • le commentaire de la fonction le dit.
-- Les cibles ne font qu'ajouter : les documents trouvés par l'ancien filtre (vue majordhome_equipment_model_documents,
-- dossier du client) le restent.
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.5, § 7 (tranche 2).
-- Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-2-recherche-par-cibles.md (tâche 2).
--
-- pgvector est absent du harnais local : cette migration s'essaie en production dans une transaction annulée, AVEC
-- 20261209_1 dans la même requête (sur le oui d'Eric) :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents_par_cibles supabase/migrations/20261209_1_recherche_par_cibles.sql supabase/migrations/20261209_2_rag_rechercher_par_cibles.sql scripts/documents/assert-rag-recherche-cibles.sql
--
-- RETOUR ARRIÈRE (avant celui de 20261209_1) : rejouer telle quelle la définition de public.rag_rechercher de
-- 20261201_2_rag_vecteurs_recherche.sql (§ 4 : CREATE OR REPLACE, COMMENT, REVOKE, GRANT).
--
-- Appliquée sur le oui d'Eric, après 20261209_1, et après essai annulé.

-- ---------------------------------------------------------------------------------------------------------------
-- Recherche hybride. Appelée AU JETON DE L'UTILISATEUR par les edges documents-rechercher et documents-repondre.
--    Accès : auth.uid() doit être membre actif de p_org_id (sinon refus) ; les couches rendues sont celles demandées
--    ET permises (rag_peut_lire) — jamais un paramètre d'accès. Seule la génération active de chaque document et les
--    vecteurs du modèle nommé sont lus.
--    p_vecteur NULL (service de vecteurs en panne) : recherche par mots seule.
--    `similarite` est NULL pour un passage trouvé par les mots seuls (v15 y rendait le rang plein texte) : l'appelant
--    ne filtre ni ne trie sur elle, seulement sur `score`.
--    Le seuil de similarité s'applique APRÈS la réserve des plus proches voisins (v15 le posait avant) : même
--    résultat, et l'index n'est jamais poussé à balayer loin quand peu de passages dépassent le seuil.
--    Filtres : p_equipment_model_id (documents rattachés à ce modèle ou à sa marque PAR LES LIGNES DE p_org_id) ;
--    p_client_id (documents de son dossier et de ses appareils). Avec un filtre, le tri vectoriel est exact (sans
--    index) : l'ensemble est petit, et un index approché perdrait des voisins derrière le filtre.
--    Cibles (20261209_1) : avec un filtre, s'y ajoutent les documents communs dont une cible posée répond à la fiche
--    modèle ou aux appareils du client ; un premier passage vide est rejoué une fois avec les cibles à valider.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_rechercher(
  p_org_id uuid,
  p_modele text,
  p_vecteur public.vector,
  p_requete_mots text,
  p_nombre int DEFAULT 8,
  p_couches text[] DEFAULT ARRAY['commune', 'entreprise', 'dossier'],
  p_client_id uuid DEFAULT NULL,
  p_equipment_model_id uuid DEFAULT NULL,
  p_poids_commune double precision DEFAULT 1.0,
  p_seuil double precision DEFAULT 0.35)
RETURNS TABLE (
  passage_id uuid, document_id uuid, couche text, titre text, document_type text, page_debut int, page_fin int,
  titre_section text, contenu text, similarite double precision, score double precision, provenance text,
  bucket text, storage_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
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
  v_filtre boolean := (p_client_id IS NOT NULL OR p_equipment_model_id IS NOT NULL);
  v_docs uuid[] := ARRAY[]::uuid[];
  v_ajout uuid[];
  v_requete text;
  v_mots tsquery;
  v_avec_mots boolean;
  v_avec_vecteur boolean := (p_vecteur IS NOT NULL);
  v_dim int;
  v_distance text;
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
    ) x;
  END IF;

  v_mots := CASE WHEN length(btrim(COALESCE(p_requete_mots, ''))) > 2
                 THEN websearch_to_tsquery('majordhome.rag_fr'::regconfig, p_requete_mots) ELSE NULL END;
  v_avec_mots := v_mots IS NOT NULL AND numnode(v_mots) > 0;

  IF v_avec_vecteur THEN
    v_dim := public.vector_dims(p_vecteur);
    -- Sans filtre : expression de l'index partiel du modèle (voisins approchés, balayage itératif derrière les
    -- conditions d'accès). Avec filtre : distance exacte sur le petit ensemble permis.
    v_distance := CASE WHEN v_filtre THEN '(v.embedding <=> $1)'
                       ELSE format('((v.embedding::public.vector(%s)) <=> ($1::public.vector(%s)))', v_dim, v_dim) END;
    PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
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
    par_vecteur AS (
      SELECT t.id, (1 - t.dist)::double precision AS sim, ROW_NUMBER() OVER (ORDER BY t.dist, t.id) AS rn
      FROM (
        SELECT p.id, %1$s AS dist
        FROM majordhome.rag_vecteurs v
        JOIN majordhome.rag_passages p ON p.id = v.passage_id
        JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
        WHERE $11 AND v.modele = %2$L AND v.dimension = %4$s AND p.niveau = 1 AND %3$s
        ORDER BY %1$s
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
             CASE WHEN EXISTS (SELECT 1 FROM par_mots m WHERE m.id = pv.id) THEN 'intersection' ELSE 'vector' END AS src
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
              * CASE WHEN p.couche = 'commune' THEN $17 ELSE 1.0 END)::double precision AS rrf,
           pr.src::text,
           CASE WHEN p.couche = 'commune' AND d.storage_path IS NOT NULL THEN 'documents-communs'
                WHEN p.couche = 'commune' THEN NULL ELSE d.source_bucket END,
           CASE WHEN p.couche = 'commune' THEN d.storage_path ELSE d.source_path END
    FROM primaires pr
    JOIN majordhome.rag_passages p ON p.id = pr.id
    JOIN majordhome.rag_documents d ON d.id = p.document_id
    ORDER BY rrf DESC, p.document_id, p.page_debut, p.ordre
    LIMIT $18
  $q$, v_distance, p_modele, v_acces, COALESCE(v_dim, 0));
  RETURN QUERY EXECUTE v_requete
  USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
        v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre;

  -- Premier passage vide avec un filtre : les documents dont une cible À VALIDER répond s'ajoutent ; s'ils en ajoutent
  -- au moins un, la même requête est rejouée une fois (le premier passage n'a rendu aucune ligne).
  IF v_filtre AND NOT FOUND THEN
    v_ajout := ARRAY(SELECT unnest(majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['a_valider']))
                     EXCEPT SELECT unnest(v_docs));
    IF cardinality(v_ajout) > 0 THEN
      v_docs := v_docs || v_ajout;
      RETURN QUERY EXECUTE v_requete
      USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
            v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre;
    END IF;
  END IF;
END;
$$;
COMMENT ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) IS
  'Outil Documents : recherche hybride (vecteurs + mots, fusion RRF), portage de rag.match_documents_v15 d''Arpet. Accès dérivé d''auth.uid() : membre actif de p_org_id, couches permises par rag_peut_lire. Le chemin d''origine d''un document commun (dossier d''une entreprise) n''est jamais rendu : seule sa copie de l''espace commun l''est. Avec un filtre (client ou modèle), les documents permis sont ceux de l''ancien filtre plus les documents communs dont une cible posée répond à l''appareil (rag_documents_par_cibles) ; si ce premier passage ne rend rien, les documents dont une cible à valider répond s''ajoutent et la requête est rejouée une fois.';
REVOKE EXECUTE ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) TO authenticated, service_role;
