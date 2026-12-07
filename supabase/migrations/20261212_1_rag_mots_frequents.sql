-- 20261212_1 — Recherche par mots : mots trop fréquents du corpus écartés (R808, recette du 2026-12-07).
-- ============================================================================================================
-- La requête par mots part en OU (leçon d'Arpet) et ts_rank_cd donne le même poids à chaque mot : un mot présent
-- presque partout noie le classement. Mesuré le 2026-12-07 sur 13 340 passages : « section » dans 97 % (l'en-tête
-- indexé « [Section : …] » de chaque passage), « conduit » 48 %, « fumée » 36 %, « air » 31 %, « granulés » 24 %.
-- Une liste de mots vides écrite à la main ne suit pas le corpus ; la fréquence, si.
--
-- 1. majordhome.rag_requete_rare(requête, fréquence max = 0,2) : garde, dans une requête « "a" OR "b" » (forme de
--    requeteMots, src/lib/documents/motsCles.js), les termes présents dans au plus 20 % des passages. Un terme que le
--    dictionnaire réduit à rien est écarté (websearch le jetterait). Rien de gardé ⇒ la requête entière, telle quelle
--    (jamais pire qu'avant). Un seul terme, ou un corpus de moins de 100 passages : requête inchangée. Comptage borné
--    (LIMIT plafond + 1) par l'index GIN : le coût ne dépend pas de la taille du corpus. Total = estimation du
--    planificateur (pg_class.reltuples), suffisante pour un seuil. Toutes couches confondues : un mot de l'entreprise
--    ne change qu'un classement, jamais un accès (la RLS et rag_peut_lire décident toujours de ce qui est rendu).
--    Fonction interne : aucun droit pour PUBLIC, anon, authenticated ; appelée par rag_rechercher (SECURITY DEFINER).
-- 2. public.rag_rechercher : la seule ligne qui construit v_mots passe par rag_requete_rare. Reste de la définition
--    repris de la production (pg_get_functiondef, 2026-12-07), signature, droits et commentaire inchangés.
--
-- Retour arrière : recréer rag_rechercher avec « websearch_to_tsquery('majordhome.rag_fr'::regconfig, p_requete_mots) »,
-- puis DROP FUNCTION majordhome.rag_requete_rare(text, double precision).
-- ============================================================================================================

CREATE OR REPLACE FUNCTION majordhome.rag_requete_rare(p_requete text, p_frequence_max double precision DEFAULT 0.2)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = majordhome, public
AS $$
DECLARE
  v_total double precision;
  v_plafond int;
  v_termes text[];
  v_gardes text[] := ARRAY[]::text[];
  v_terme text;
  v_q tsquery;
  v_n int;
BEGIN
  IF length(btrim(COALESCE(p_requete, ''))) <= 2 THEN
    RETURN p_requete;
  END IF;
  SELECT array_agg(r.m[1] ORDER BY r.ord) INTO v_termes
  FROM regexp_matches(p_requete, '"([^"]+)"', 'g') WITH ORDINALITY AS r(m, ord);
  IF v_termes IS NULL OR cardinality(v_termes) < 2 THEN
    RETURN p_requete;
  END IF;
  SELECT GREATEST(c.reltuples, 0) INTO v_total FROM pg_class c WHERE c.oid = 'majordhome.rag_passages'::regclass;
  IF (v_total >= 100) IS NOT TRUE THEN
    RETURN p_requete;
  END IF;
  v_plafond := GREATEST(ceil(v_total * LEAST(GREATEST(COALESCE(p_frequence_max, 0.2), 0.01), 1.0))::int, 1);
  FOREACH v_terme IN ARRAY v_termes LOOP
    v_q := websearch_to_tsquery('majordhome.rag_fr'::regconfig, v_terme);
    CONTINUE WHEN numnode(v_q) = 0;
    SELECT count(*) INTO v_n FROM (SELECT 1 FROM majordhome.rag_passages p WHERE p.fts @@ v_q LIMIT v_plafond + 1) x;
    IF v_n <= v_plafond THEN
      v_gardes := v_gardes || format('"%s"', v_terme);
    END IF;
  END LOOP;
  IF cardinality(v_gardes) = 0 THEN
    RETURN p_requete;
  END IF;
  RETURN array_to_string(v_gardes, ' OR ');
END;
$$;
COMMENT ON FUNCTION majordhome.rag_requete_rare(text, double precision) IS 'R808 (20261212_1) : termes d''une requête par mots « "a" OR "b" » présents dans au plus p_frequence_max des passages (rien de gardé ⇒ requête entière). Interne, appelée par rag_rechercher.';
REVOKE ALL ON FUNCTION majordhome.rag_requete_rare(text, double precision) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rag_rechercher(p_org_id uuid, p_modele text, p_vecteur vector, p_requete_mots text, p_nombre integer DEFAULT 8, p_couches text[] DEFAULT ARRAY['commune'::text, 'entreprise'::text, 'dossier'::text], p_client_id uuid DEFAULT NULL::uuid, p_equipment_model_id uuid DEFAULT NULL::uuid, p_poids_commune double precision DEFAULT 1.0, p_seuil double precision DEFAULT 0.35)
 RETURNS TABLE(passage_id uuid, document_id uuid, couche text, titre text, document_type text, page_debut integer, page_fin integer, titre_section text, contenu text, similarite double precision, score double precision, provenance text, bucket text, storage_path text)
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
