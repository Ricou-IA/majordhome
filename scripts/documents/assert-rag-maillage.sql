-- assert-rag-maillage.sql — vérifie 20261210_2_rag_questions_maillage.sql (après 20261210_1).
-- pgvector est absent du harnais local : ce fichier se joue EN PRODUCTION dans une transaction annulée, par
-- scripts/documents/essai-en-prod.mjs, avec les deux migrations dans la même requête (sur le oui d'Eric ; 20261209_1,
-- _2 et _3 doivent être en production avant) :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_passage_questions supabase/migrations/20261210_1_rag_enrichissement.sql supabase/migrations/20261210_2_rag_questions_maillage.sql scripts/documents/assert-rag-maillage.sql
-- Le bloc se termine par l'exception « ESSAI_OK », qui annule tout : rien n'est conservé.
--
-- Vérifie :
--   (d) d'abord, avant toute fixture, sur de vraies données (lecture seule, bornée) : sans aucune question type,
--       la nouvelle rag_rechercher rend exactement ce que rendait celle de 20261209_2 (recopiée TELLE QUELLE dans
--       pg_temp.rag_rechercher_avant, oracle) : mêmes passages, même ordre, même provenance, même score — sans filtre
--       (vecteur d'un vrai passage commun) et pour un vrai client de Mayer ;
--   (e) rag_question_vecteurs_ecrire : écriture et remplacement sous le jeton d'enrichissement ; refus nommés sans rien
--       écrire (jeton_invalide, bail_expire, passage_etranger, ligne_invalide, parametres_invalides,
--       document_introuvable) ; un vecteur part avec sa question ; droits ;
--   (a) rag_passages_mailles rend les passages de l'alarme posée dans deux documents, triés par proximité, puis le
--       passage du concept dans les documents de l'appareil ; ni alarme à valider, ni génération inactive, ni concept
--       hors des documents de l'appareil ; bornes par alarme et totale ; sans vecteur : sans proximité ; chaque passage
--       maillé porte les champs de source de rag_rechercher (couche, titre, type, compartiment, chemin : copie
--       documents-communs pour un document commun, origine pour un document d'entreprise), lus par
--       majordhome.rag_sources_passages (SECURITY DEFINER, comme rag_rechercher) ;
--   (b) un membre d'une autre organisation n'obtient que la couche commune ; au nom de Mayer ou sans utilisateur :
--       rien ; anon n'exécute pas ; un compte membre de deux organisations qui demande pour l'une ne reçoit jamais un
--       passage d'entreprise de l'autre ; une organisation hors Majord'home (même membre actif) : rien ; mêmes bornes
--       pour rag_sources_passages ;
--   (c) rag_rechercher rend le passage dont seule la question type est proche, provenance « question_type »
--       (« intersection » si les mots le trouvent aussi ; à égalité, la proximité du passage l'emporte) ; question d'une
--       génération inactive ou d'un autre modèle ignorée ; filtre client ; l'index des questions sert la branche ;
--       rag_sources_passages rend, passage par passage, les champs de source que rend rag_rechercher.
-- Fixtures créées dans la transaction : un concept « zzmaill_concept », deux documents communs prêts, un document
-- d'entreprise de Mayer, un dossier d'un vrai client de Mayer sans appareil, leurs passages, vecteurs (1 536
-- composantes), alarme « zzmaill_alarme » posée (et à valider), concept, questions types. Vrais membres : un
-- administrateur de Mayer et un membre d'une autre entreprise de Majord'home ; pour (b2) et (b3), un compte réel
-- membre de Mayer et d'une autre organisation (de Majord'home, puis hors Majord'home) s'il existe, sinon une adhésion
-- d'essai de l'administrateur de Mayer créée dans la transaction (refusée si un déclencheur de
-- core.organization_members peut agir hors de la base). Lectures bornées (LIMIT).

-- ── Oracle de (d) : rag_rechercher de 20261209_2, corps recopié TEL QUEL (sans SECURITY DEFINER : appelée par le
--    propriétaire de la fonction, comme la vraie l'est) ──────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.rag_rechercher_avant(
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
SET search_path = majordhome, core, public
AS $f$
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
$f$;

DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_modele CONSTANT text := 'openai/text-embedding-3-small';
  v_alarme CONSTANT text := 'zzmaill_alarme';
  v_concept CONSTANT text := 'zzmaill_concept';
  v_autre uuid;
  v_admin_mayer uuid;
  v_membre_autre uuid;
  v_res3 jsonb; v_n2 int;
  v_double uuid; v_double_org uuid;
  v_hors uuid; v_hors_org uuid;
  v_client uuid;
  v_client_reel uuid;
  v_vec_reel public.vector;
  v_c1 uuid; v_c2 uuid; v_e1 uuid; v_d1 uuid;
  -- c1 : PA1 (alarme posée + concept), PK1 (concept), PV (passage proche, question loin), PQ (passage loin, question
  --      proche), PVAL (alarme à valider), PINACT (génération inactive : alarme posée, passage et question proches)
  -- c2 : PA2 (alarme posée), PK2 (concept, document hors de l'appareil), PT (passage et question à égalité)
  -- e1 : PE (entreprise de Mayer, alarme posée) ; d1 : PD (dossier du client, passage loin, question proche)
  v_pa1 uuid := gen_random_uuid(); v_pk1 uuid := gen_random_uuid(); v_pv uuid := gen_random_uuid();
  v_pq uuid := gen_random_uuid(); v_pval uuid := gen_random_uuid(); v_pinact uuid := gen_random_uuid();
  v_pa2 uuid := gen_random_uuid(); v_pk2 uuid := gen_random_uuid(); v_pt uuid := gen_random_uuid();
  v_pe uuid := gen_random_uuid(); v_pd uuid := gen_random_uuid();
  v_qv uuid := gen_random_uuid(); v_qq uuid := gen_random_uuid(); v_qinact uuid := gen_random_uuid();
  v_qt uuid := gen_random_uuid(); v_qa2 uuid := gen_random_uuid(); v_qd uuid := gen_random_uuid();
  v_qk1 uuid := gen_random_uuid(); v_qk2 uuid := gen_random_uuid();
  v_jeton uuid := gen_random_uuid();
  v_va public.vector; v_vb public.vector; v_vc public.vector; v_proche public.vector; v_moins_proche public.vector;
  v_ja jsonb; v_jb jsonb; v_jc jsonb;
  v_res jsonb; v_res2 jsonb;
  v_n int;
  v_ok boolean;
  v_msg text;
  v_avant bigint;
  v_plan text := '';
  v_ligne text;
  f_m text := 'public.rag_passages_mailles(uuid, text[], text[], uuid[], public.vector, text, integer, integer)';
  f_e text := 'public.rag_question_vecteurs_ecrire(uuid, uuid, text, integer, jsonb)';
  f_s text := 'majordhome.rag_similarites(uuid[], public.vector, text)';
  f_src text := 'majordhome.rag_sources_passages(uuid, uuid[])';
  f_r text := 'public.rag_rechercher(uuid, text, public.vector, text, integer, text[], uuid, uuid, double precision, double precision)';
BEGIN
  -- Vecteurs de 1 536 composantes : A = (1, 0, 0…), B = (0, 1, 0…), C = (0, 0, 1, 0…), proches de A = (0,95 ; 0,05…)
  -- et (0,8 ; 0,2…). Les vrais vecteurs (normés, denses) sont loin de ces axes : sous le seuil de 0,35.
  v_va := ('[1,0,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_vb := ('[0,1,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_vc := ('[0,0,1,' || array_to_string(array_fill(0, ARRAY[1533]), ',') || ']')::public.vector;
  v_proche := ('[0.95,0.05,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_moins_proche := ('[0.8,0.2,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_ja := ('[1,0,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::jsonb;
  v_jc := ('[0,0,1,' || array_to_string(array_fill(0, ARRAY[1533]), ',') || ']')::jsonb;

  -- une autre entreprise DE MAJORD'HOME, choix stable ; un administrateur de Mayer ; un membre de l'autre qui n'est
  -- pas membre de Mayer ; un client de Mayer sans appareil (son filtre ne ramène que son dossier)
  SELECT mo.core_org_id INTO v_autre FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer
    AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = mo.core_org_id AND om.status = 'active'
                AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer))
    ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_admin_mayer FROM core.organization_members om
    WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role = 'org_admin' LIMIT 1;
  SELECT om.user_id INTO v_membre_autre FROM core.organization_members om
    WHERE om.org_id = v_autre AND om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer) LIMIT 1;
  SELECT c.id INTO v_client FROM majordhome.clients c
    WHERE c.org_id = v_mayer AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id) LIMIT 1;
  IF v_autre IS NULL OR v_admin_mayer IS NULL OR v_membre_autre IS NULL OR v_client IS NULL THEN
    RAISE EXCEPTION 'fixtures : autre org %, admin %, membre autre %, client %', v_autre, v_admin_mayer, v_membre_autre, v_client;
  END IF;

  -- ══ (d) SANS question type : la nouvelle fonction rend ce que rendait celle de 20261209_2 ═══════════════════════
  IF EXISTS (SELECT 1 FROM majordhome.rag_question_vecteurs LIMIT 1) THEN
    RAISE EXCEPTION '(d) préalable : aucune question type ne doit exister avant les fixtures';
  END IF;
  -- vecteur d'un vrai passage commun prêt (lecture bornée)
  SELECT v.embedding INTO v_vec_reel
  FROM majordhome.rag_documents d
  JOIN majordhome.rag_passages p ON p.document_id = d.id AND p.generation = d.generation_active AND p.niveau = 1
  JOIN majordhome.rag_vecteurs v ON v.passage_id = p.id AND v.modele = v_modele
  WHERE d.couche = 'commune' AND d.statut = 'pret'
  LIMIT 1;
  -- un vrai client de Mayer dont un appareil a un document prêt (sinon : un client de Mayer avec un appareil)
  SELECT c.id INTO v_client_reel
  FROM majordhome.rag_sources s
  JOIN majordhome.rag_documents d ON d.id = s.rag_document_id AND d.statut = 'pret'
  JOIN majordhome.equipment_documents ed ON ed.id = s.source_id AND ed.org_id = v_mayer AND ed.equipment_model_id IS NOT NULL
  JOIN majordhome.equipments e ON e.equipment_model_id = ed.equipment_model_id
  JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer
  WHERE s.source_type = 'equipment_document' AND s.org_id = v_mayer
  LIMIT 1;
  IF v_client_reel IS NULL THEN
    SELECT c.id INTO v_client_reel FROM majordhome.clients c
      WHERE c.org_id = v_mayer AND EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id) LIMIT 1;
  END IF;
  IF v_vec_reel IS NULL OR v_client_reel IS NULL THEN
    RAISE EXCEPTION '(d) fixtures réelles : vecteur %, client %', v_vec_reel IS NOT NULL, v_client_reel;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  -- (d1) sans filtre. Lecture d'un échec : le chemin sans filtre passe par un index APPROCHÉ (HNSW, balayage itératif
  -- « relaxed_order ») et les deux fonctions ont des plans différents ; un écart qui ne porte que sur les dernières
  -- lignes de la réserve est un écart de plan, pas une régression (la branche questions est vide ici). Un écart sur
  -- les premières lignes, sur une provenance ou sur un score, en est une.
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(jsonb_build_array(x.passage_id, x.provenance, round(x.score::numeric, 12), round(x.similarite::numeric, 12)) ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_rechercher(v_mayer, v_modele, v_vec_reel, '"nettoyage" OR "alarme"', 20) WITH ORDINALITY x(passage_id, document_id, couche, titre, document_type, page_debut, page_fin, titre_section, contenu, similarite, score, provenance, bucket, storage_path, n);
  RESET ROLE;
  SELECT COALESCE(jsonb_agg(jsonb_build_array(x.passage_id, x.provenance, round(x.score::numeric, 12), round(x.similarite::numeric, 12)) ORDER BY x.n), '[]'::jsonb)
    INTO v_res2 FROM pg_temp.rag_rechercher_avant(v_mayer, v_modele, v_vec_reel, '"nettoyage" OR "alarme"', 20) WITH ORDINALITY x(passage_id, document_id, couche, titre, document_type, page_debut, page_fin, titre_section, contenu, similarite, score, provenance, bucket, storage_path, n);
  IF jsonb_array_length(v_res) = 0 THEN RAISE EXCEPTION '(d1) le vecteur d''un vrai passage doit au moins le retrouver'; END IF;
  IF v_res IS DISTINCT FROM v_res2 THEN
    RAISE EXCEPTION '(d1) sans filtre : résultats différents de 20261209_2 : après % ; avant %', v_res, v_res2;
  END IF;
  v_n := jsonb_array_length(v_res);
  -- (d2) un vrai client de Mayer
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(jsonb_build_array(x.passage_id, x.provenance, round(x.score::numeric, 12), round(x.similarite::numeric, 12)) ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_rechercher(v_mayer, v_modele, v_vec_reel, '"nettoyage" OR "alarme"', 20, ARRAY['commune', 'entreprise', 'dossier'], v_client_reel) WITH ORDINALITY x(passage_id, document_id, couche, titre, document_type, page_debut, page_fin, titre_section, contenu, similarite, score, provenance, bucket, storage_path, n);
  RESET ROLE;
  SELECT COALESCE(jsonb_agg(jsonb_build_array(x.passage_id, x.provenance, round(x.score::numeric, 12), round(x.similarite::numeric, 12)) ORDER BY x.n), '[]'::jsonb)
    INTO v_res2 FROM pg_temp.rag_rechercher_avant(v_mayer, v_modele, v_vec_reel, '"nettoyage" OR "alarme"', 20, ARRAY['commune', 'entreprise', 'dossier'], v_client_reel) WITH ORDINALITY x(passage_id, document_id, couche, titre, document_type, page_debut, page_fin, titre_section, contenu, similarite, score, provenance, bucket, storage_path, n);
  IF jsonb_array_length(v_res) = 0 THEN
    RAISE EXCEPTION '(d2) le client réel % doit avoir au moins un passage trouvé (sinon la comparaison ne prouve rien)', v_client_reel;
  END IF;
  IF v_res IS DISTINCT FROM v_res2 THEN
    RAISE EXCEPTION '(d2) client réel : résultats différents de 20261209_2 : après % ; avant %', v_res, v_res2;
  END IF;
  RAISE NOTICE '(d) mêmes résultats qu''avant : % passage(s) sans filtre, % pour le client', v_n, jsonb_array_length(v_res);

  -- ══ Fixtures ══════════════════════════════════════════════════════════════════════════════════════════════
  INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle)
    VALUES (v_concept, 'zzmaill_metier', 'sujet', 'Concept d''essai du maillage');
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active, priorite)
    VALUES ('commune', 'assert:maill1', v_mayer || '/equipment-models/site/doc-assertmaill1.pdf', 'assert_maill1.pdf', 'Notice maillage 1', 'notice', 'pret', 1, 0)
    RETURNING id INTO v_c1;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active, priorite)
    VALUES ('commune', 'assert:maill2', v_mayer || '/equipment-models/site/doc-assertmaill2.pdf', 'assert_maill2.pdf', 'Notice maillage 2', 'notice', 'pret', 1, 0)
    RETURNING id INTO v_c2;
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, statut, generation_active)
    VALUES ('entreprise', v_mayer, 'assert:maille1', v_mayer || '/x/maillage.pdf', 'Procédure maison maillage', 'autre', 'pret', 1)
    RETURNING id INTO v_e1;
  INSERT INTO majordhome.rag_documents (couche, org_id, client_id, empreinte, source_path, titre, document_type, statut, generation_active)
    VALUES ('dossier', v_mayer, v_client, 'assert:mailld1', v_mayer || '/equipments/x/maillage.pdf', 'Dossier maillage', 'autre', 'pret', 1)
    RETURNING id INTO v_d1;

  INSERT INTO majordhome.rag_passages (id, document_id, couche, org_id, client_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe) VALUES
    (v_pa1, v_c1, 'commune', NULL, NULL, 1, 0, 4, 4, 'Alarme d''essai, premier document', 'Alarme d''essai, premier document'),
    (v_pk1, v_c1, 'commune', NULL, NULL, 1, 1, 5, 5, 'Concept d''essai', 'Concept d''essai'),
    (v_pv, v_c1, 'commune', NULL, NULL, 1, 2, 6, 6, 'Passage proche', 'Passage proche'),
    (v_pq, v_c1, 'commune', NULL, NULL, 1, 3, 7, 7, 'Passage zzmaillmot', 'Passage zzmaillmot'),
    (v_pval, v_c1, 'commune', NULL, NULL, 1, 4, 8, 8, 'Alarme à valider', 'Alarme à valider'),
    (v_pinact, v_c1, 'commune', NULL, NULL, 0, 0, 1, 1, 'Ancienne génération', 'Ancienne génération'),
    (v_pa2, v_c2, 'commune', NULL, NULL, 1, 0, 9, 9, 'Alarme d''essai, second document', 'Alarme d''essai, second document'),
    (v_pk2, v_c2, 'commune', NULL, NULL, 1, 1, 10, 10, 'Concept hors appareil', 'Concept hors appareil'),
    (v_pt, v_c2, 'commune', NULL, NULL, 1, 2, 11, 11, 'Égalité', 'Égalité'),
    (v_pe, v_e1, 'entreprise', v_mayer, NULL, 1, 0, 1, 1, 'Alarme d''essai, procédure maison', 'Alarme d''essai, procédure maison'),
    (v_pd, v_d1, 'dossier', v_mayer, v_client, 1, 0, 1, 1, 'Dossier du client', 'Dossier du client');
  INSERT INTO majordhome.rag_vecteurs (passage_id, modele, dimension, embedding) VALUES
    (v_pa1, v_modele, 1536, v_proche), (v_pk1, v_modele, 1536, v_moins_proche), (v_pv, v_modele, 1536, v_va),
    (v_pq, v_modele, 1536, v_vb), (v_pval, v_modele, 1536, v_va), (v_pinact, v_modele, 1536, v_va),
    (v_pa2, v_modele, 1536, v_moins_proche), (v_pk2, v_modele, 1536, v_va), (v_pt, v_modele, 1536, v_va),
    (v_pe, v_modele, 1536, v_va), (v_pd, v_modele, 1536, v_vb);
  INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine, confiance) VALUES
    (v_pa1, 1, 'alarme', v_alarme, 'posee', 'lecture', 'haute'),
    (v_pa2, 1, 'alarme', v_alarme, 'posee', 'lecture', 'haute'),
    (v_pe, 1, 'alarme', v_alarme, 'posee', 'lecture', 'haute'),
    (v_pval, 1, 'alarme', v_alarme, 'a_valider', 'lecture', 'basse'),
    (v_pinact, 0, 'alarme', v_alarme, 'posee', 'lecture', 'haute');
  INSERT INTO majordhome.rag_passage_concepts (passage_id, generation, concept) VALUES
    (v_pa1, 1, v_concept), (v_pk1, 1, v_concept), (v_pk2, 1, v_concept);
  INSERT INTO majordhome.rag_passage_questions (id, passage_id, generation, ordre, texte) VALUES
    (v_qv, v_pv, 1, 1, 'Question loin du passage proche ?'),
    (v_qq, v_pq, 1, 1, 'Question proche du passage loin ?'),
    (v_qinact, v_pinact, 0, 1, 'Question d''une génération inactive ?'),
    (v_qt, v_pt, 1, 1, 'Question à égalité ?'),
    (v_qa2, v_pa2, 1, 1, 'Question d''un autre modèle ?'),
    (v_qd, v_pd, 1, 1, 'Question du dossier ?'),
    (v_qk1, v_pk1, 1, 1, 'Question écrite par la fonction ?'),
    (v_qk2, v_pk2, 1, 1, 'Question d''un autre document ?');
  INSERT INTO majordhome.rag_question_vecteurs (question_id, modele, dimension, embedding) VALUES
    (v_qv, v_modele, 1536, v_vb), (v_qinact, v_modele, 1536, v_va), (v_qt, v_modele, 1536, v_va),
    (v_qd, v_modele, 1536, v_va),
    -- un autre modèle, d'une autre dimension : il ne compte pas et ne casse rien
    (v_qa2, 'essai/trois', 3, '[1,0,0]'::public.vector);

  -- ══ (e) écriture des vecteurs des questions sous le jeton d'enrichissement ═════════════════════════════════
  UPDATE majordhome.rag_documents SET enrichissement = 'en_cours', enrichissement_jeton = v_jeton,
    enrichissement_bail_jusqua = now() + interval '3 minutes', enrichissement_essais = 1 WHERE id = v_c1;
  -- le vecteur de PQ (proche de A) passe par la fonction
  v_n := public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
           jsonb_build_array(jsonb_build_object('question_id', v_qq, 'embedding', v_ja)));
  IF v_n <> 1 THEN RAISE EXCEPTION '(e) un vecteur écrit attendu, %', v_n; END IF;
  -- remplacement : deux écritures pour la même question = une ligne, le dernier vecteur
  v_n := public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
           jsonb_build_array(jsonb_build_object('question_id', v_qk1, 'embedding', v_ja)));
  v_n := v_n + public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
           jsonb_build_array(jsonb_build_object('question_id', v_qk1, 'embedding', v_jc)));
  IF v_n <> 2 OR (SELECT count(*) FROM majordhome.rag_question_vecteurs WHERE question_id = v_qk1) <> 1
     OR (SELECT (embedding <=> v_vc) FROM majordhome.rag_question_vecteurs WHERE question_id = v_qk1 AND modele = v_modele) > 0.0001 THEN
    RAISE EXCEPTION '(e) remplacement par (question, modèle) attendu';
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_question_vecteurs WHERE question_id IN (v_qv, v_qq, v_qinact, v_qt, v_qa2, v_qd, v_qk1, v_qk2);

  -- refus nommés, rien n'est écrit
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, gen_random_uuid(), v_modele, 1536, '[]'::jsonb); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'jeton_invalide' THEN RAISE EXCEPTION '(e) jeton faux : jeton_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, NULL, v_modele, 1536, '[]'::jsonb); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'jeton_invalide' THEN RAISE EXCEPTION '(e) jeton nul : jeton_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c2, v_jeton, v_modele, 1536, '[]'::jsonb); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'jeton_invalide' THEN RAISE EXCEPTION '(e) document pas en cours : jeton_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(gen_random_uuid(), v_jeton, v_modele, 1536, '[]'::jsonb); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'document_introuvable' THEN RAISE EXCEPTION '(e) document inconnu : document_introuvable attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
          jsonb_build_array(jsonb_build_object('question_id', v_qk2, 'embedding', v_ja))); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'passage_etranger' THEN RAISE EXCEPTION '(e) question d''un autre document : passage_etranger attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
          jsonb_build_array(jsonb_build_object('question_id', v_qinact, 'embedding', v_ja))); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'passage_etranger' THEN RAISE EXCEPTION '(e) question d''une génération inactive : passage_etranger attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
          jsonb_build_array(jsonb_build_object('question_id', v_qk1, 'embedding', jsonb_build_array(1, 0, 0)))); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'ligne_invalide' THEN RAISE EXCEPTION '(e) vecteur de mauvaise dimension : ligne_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
          jsonb_build_array(jsonb_build_object('question_id', v_qk1, 'embedding', v_ja), jsonb_build_object('question_id', v_qk1, 'embedding', v_jc))); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'ligne_invalide' THEN RAISE EXCEPTION '(e) question citée deux fois : ligne_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536, jsonb_build_array('texte')); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'ligne_invalide' THEN RAISE EXCEPTION '(e) ligne qui n''est pas un objet : ligne_invalide attendu, %', v_msg; END IF;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, 'x', 1536, '[]'::jsonb); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'parametres_invalides' THEN RAISE EXCEPTION '(e) modèle trop court : parametres_invalides attendu, %', v_msg; END IF;
  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_c1;
  BEGIN PERFORM public.rag_question_vecteurs_ecrire(v_c1, v_jeton, v_modele, 1536,
          jsonb_build_array(jsonb_build_object('question_id', v_qk1, 'embedding', v_ja))); v_msg := 'ok';
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  IF v_msg <> 'bail_expire' THEN RAISE EXCEPTION '(e) bail expiré : bail_expire attendu, %', v_msg; END IF;
  IF (SELECT count(*) FROM majordhome.rag_question_vecteurs WHERE question_id IN (v_qv, v_qq, v_qinact, v_qt, v_qa2, v_qd, v_qk1, v_qk2)) <> v_n
     OR (SELECT (embedding <=> v_vc) FROM majordhome.rag_question_vecteurs WHERE question_id = v_qk1 AND modele = v_modele) > 0.0001 THEN
    RAISE EXCEPTION '(e) un refus n''écrit rien';
  END IF;
  -- un vecteur part avec sa question (purge des accroches d'un nouveau tour)
  DELETE FROM majordhome.rag_passage_questions WHERE id = v_qk1;
  IF EXISTS (SELECT 1 FROM majordhome.rag_question_vecteurs WHERE question_id = v_qk1) THEN
    RAISE EXCEPTION '(e) le vecteur d''une question supprimée doit partir avec elle';
  END IF;
  -- droits
  IF has_function_privilege('anon', f_e, 'EXECUTE') OR has_function_privilege('authenticated', f_e, 'EXECUTE')
     OR NOT has_function_privilege('service_role', f_e, 'EXECUTE')
     OR has_table_privilege('anon', 'majordhome.rag_question_vecteurs', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_question_vecteurs', 'SELECT')
     OR NOT has_table_privilege('service_role', 'majordhome.rag_question_vecteurs', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_question_vecteurs', 'INSERT')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.rag_question_vecteurs'::regclass)
     OR has_function_privilege('anon', f_s, 'EXECUTE')
     OR has_function_privilege('anon', f_src, 'EXECUTE') OR NOT has_function_privilege('authenticated', f_src, 'EXECUTE')
     OR has_function_privilege('anon', f_m, 'EXECUTE') OR NOT has_function_privilege('authenticated', f_m, 'EXECUTE')
     OR has_function_privilege('anon', f_r, 'EXECUTE') OR NOT has_function_privilege('authenticated', f_r, 'EXECUTE') THEN
    RAISE EXCEPTION '(e) droits inattendus';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = f_m::regprocedure) THEN
    RAISE EXCEPTION '(e) rag_passages_mailles doit être SECURITY INVOKER';
  END IF;
  -- comme rag_rechercher : SECURITY DEFINER (authenticated ne lit ni source_bucket ni source_path)
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f_src::regprocedure)
     OR has_column_privilege('authenticated', 'majordhome.rag_documents', 'source_path', 'SELECT')
     OR has_column_privilege('authenticated', 'majordhome.rag_documents', 'source_bucket', 'SELECT') THEN
    RAISE EXCEPTION '(e) rag_sources_passages doit être SECURITY DEFINER, et les colonnes d''origine fermées à authenticated';
  END IF;

  -- ══ (a) passages maillés, administrateur de Mayer ═════════════════════════════════════════════════════════
  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('p', x.passage_id, 'd', x.document_id, 's', x.similarite, 'a', x.accroche, 'n', x.accroche_nature,
                   'co', x.couche, 't', x.titre, 'ty', x.document_type, 'b', x.bucket, 'c', x.storage_path) ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele)
    WITH ORDINALITY x(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche, accroche_nature, couche, titre, document_type, bucket, storage_path, n);
  RESET ROLE;
  -- ordre attendu : alarme d'abord, par proximité (PE = A, PA1 = proche, PA2 = moins proche), puis le concept (PK1) ;
  -- PA1 porte aussi le concept : une seule fois, avec l'accroche de l'alarme
  IF (SELECT jsonb_agg(e->>'p' ORDER BY o) FROM jsonb_array_elements(v_res) WITH ORDINALITY t(e, o))
     IS DISTINCT FROM jsonb_build_array(v_pe, v_pa1, v_pa2, v_pk1) THEN
    RAISE EXCEPTION '(a) PE, PA1, PA2 puis PK1 attendus : %', v_res;
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_res) e WHERE e->>'a' = v_alarme) <> 3
     OR (SELECT e->>'a' FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pk1::text) IS DISTINCT FROM v_concept
     OR (SELECT count(*) FROM jsonb_array_elements(v_res) e WHERE e->>'a' = v_alarme AND e->>'n' = 'alarme') <> 3
     OR (SELECT e->>'n' FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pk1::text) IS DISTINCT FROM 'concept' THEN
    RAISE EXCEPTION '(a) accroches inattendues : %', v_res;
  END IF;
  IF (SELECT (e->>'s')::float8 FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pa1::text) < 0.99
     OR (SELECT e->>'d' FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pa1::text) <> v_c1::text
     OR (SELECT e->>'d' FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pa2::text) <> v_c2::text THEN
    RAISE EXCEPTION '(a) PA1 (premier document, proche) et PA2 (second document) attendus : %', v_res;
  END IF;
  -- champs de source, comme rag_rechercher : document commun = sa copie (documents-communs), jamais le chemin
  -- d'origine ; document d'entreprise = compartiment et chemin d'origine
  IF (SELECT jsonb_build_array(e->>'co', e->>'t', e->>'ty', e->>'b', e->>'c') FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pa1::text)
       IS DISTINCT FROM jsonb_build_array('commune', 'Notice maillage 1', 'notice', 'documents-communs', 'assert_maill1.pdf')
     OR (SELECT jsonb_build_array(e->>'co', e->>'t', e->>'b', e->>'c') FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pa2::text)
       IS DISTINCT FROM jsonb_build_array('commune', 'Notice maillage 2', 'documents-communs', 'assert_maill2.pdf')
     OR (SELECT jsonb_build_array(e->>'co', e->>'t', e->>'ty', e->>'b', e->>'c') FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pe::text)
       IS DISTINCT FROM jsonb_build_array('entreprise', 'Procédure maison maillage', 'autre', 'product-documents', v_mayer || '/x/maillage.pdf')
     OR (SELECT e->>'t' FROM jsonb_array_elements(v_res) e WHERE e->>'p' = v_pk1::text) IS DISTINCT FROM 'Notice maillage 1' THEN
    RAISE EXCEPTION '(a) titre et chemin des passages maillés inattendus : %', v_res;
  END IF;
  -- bornes : une par alarme ; deux au total ; sans vecteur, pas de proximité
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(x.passage_id ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele, 1)
    WITH ORDINALITY x(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche, accroche_nature, couche, titre, document_type, bucket, storage_path, n);
  SELECT COALESCE(jsonb_agg(x.passage_id ORDER BY x.n), '[]'::jsonb)
    INTO v_res2 FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele, 6, 2)
    WITH ORDINALITY x(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche, accroche_nature, couche, titre, document_type, bucket, storage_path, n);
  RESET ROLE;
  -- p_par_alarme = 1 : PE seul pour l'alarme ; PA1 revient alors par le concept (premier document)
  IF v_res IS DISTINCT FROM jsonb_build_array(v_pe, v_pa1, v_pk1) THEN RAISE EXCEPTION '(a) une par alarme : %', v_res; END IF;
  IF v_res2 IS DISTINCT FROM jsonb_build_array(v_pe, v_pa1) THEN RAISE EXCEPTION '(a) deux au total : %', v_res2; END IF;
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('p', x.passage_id, 's', x.similarite)), '[]'::jsonb)
    INTO v_res FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], NULL, v_modele) x;
  -- sans alarme ni concept : rien
  SELECT count(*) INTO v_n FROM public.rag_passages_mailles(v_mayer, ARRAY[]::text[], NULL, ARRAY[v_c1], v_va, v_modele);
  RESET ROLE;
  IF jsonb_array_length(v_res) <> 4 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'s' IS NOT NULL) THEN
    RAISE EXCEPTION '(a) sans vecteur : les quatre passages, sans proximité : %', v_res;
  END IF;
  IF v_n <> 0 THEN RAISE EXCEPTION '(a) sans alarme ni concept : rien attendu (%)', v_n; END IF;

  -- proximité : la meilleure du passage et de ses questions ; un passage d'une génération inactive n'en a pas
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_object_agg(s.passage_id, s.similarite), '{}'::jsonb) INTO v_res
    FROM majordhome.rag_similarites(ARRAY[v_pq, v_pv, v_pinact, v_pa2, v_pe], v_va, v_modele) s;
  RESET ROLE;
  IF (v_res->>v_pq::text)::float8 < 0.99 OR (v_res->>v_pv::text)::float8 < 0.99 OR (v_res->>v_pinact::text) IS NOT NULL
     OR (v_res->>v_pa2::text)::float8 > 0.98 OR (v_res->>v_pe::text) IS NULL THEN
    RAISE EXCEPTION '(a) proximités inattendues : %', v_res;
  END IF;

  -- ══ (b) membre d'une autre entreprise : la couche commune seulement ; au nom de Mayer ou sans utilisateur : rien ══
  PERFORM set_config('request.jwt.claim.sub', v_membre_autre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre_autre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(x.passage_id ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_passages_mailles(v_autre, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1, v_e1], v_va, v_modele)
    WITH ORDINALITY x(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche, accroche_nature, couche, titre, document_type, bucket, storage_path, n);
  SELECT count(*) INTO v_n FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele);
  SELECT COALESCE(jsonb_object_agg(s.passage_id, s.similarite), '{}'::jsonb) INTO v_res2
    FROM majordhome.rag_similarites(ARRAY[v_pe, v_pd, v_pa1], v_va, v_modele) s;
  SELECT COALESCE(jsonb_agg(s.passage_id ORDER BY s.passage_id), '[]'::jsonb) INTO v_res3
    FROM majordhome.rag_sources_passages(v_autre, ARRAY[v_pe, v_pd, v_pa1]) s;
  SELECT count(*) INTO v_n2 FROM majordhome.rag_sources_passages(v_mayer, ARRAY[v_pe, v_pd, v_pa1]);
  RESET ROLE;
  IF v_res3 IS DISTINCT FROM jsonb_build_array(v_pa1) OR v_n2 <> 0 THEN
    RAISE EXCEPTION '(b) sources : couche commune seulement pour l''autre entreprise, rien au nom de Mayer : % / %', v_res3, v_n2;
  END IF;
  IF v_res IS DISTINCT FROM jsonb_build_array(v_pa1, v_pa2, v_pk1) THEN
    RAISE EXCEPTION '(b) autre entreprise : PA1, PA2, PK1 (couche commune) seulement : %', v_res;
  END IF;
  IF v_n <> 0 THEN RAISE EXCEPTION '(b) au nom de Mayer : rien attendu (%)', v_n; END IF;
  IF (v_res2->>v_pe::text) IS NOT NULL OR (v_res2->>v_pd::text) IS NOT NULL OR (v_res2->>v_pa1::text) IS NULL THEN
    RAISE EXCEPTION '(b) proximités : couche commune seulement : %', v_res2;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.rag_passages_mailles(v_mayer, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele);
  SELECT v_n + count(*) INTO v_n FROM majordhome.rag_similarites(ARRAY[v_pa1], v_va, v_modele);
  SELECT v_n + count(*) INTO v_n FROM majordhome.rag_sources_passages(v_mayer, ARRAY[v_pa1, v_pe]);
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(b) sans utilisateur : rien attendu (%)', v_n; END IF;

  -- (b2) un compte membre de Mayer ET d'une autre entreprise de Majord'home, qui demande pour l'autre : jamais le
  -- passage d'entreprise de Mayer (lisible par lui, hors de p_org_id). (b3) une organisation hors Majord'home dont il
  -- est membre actif : rien. Comptes réels si possible ; sinon une adhésion d'essai est créée dans la transaction
  -- (annulée), seulement si aucun déclencheur de core.organization_members ne peut agir hors de la base.
  SELECT om.user_id, om2.org_id INTO v_double, v_double_org
    FROM core.organization_members om
    JOIN core.organization_members om2 ON om2.user_id = om.user_id AND om2.org_id <> v_mayer AND om2.status = 'active'
    JOIN majordhome.organizations mo ON mo.core_org_id = om2.org_id
    WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  SELECT om.user_id, om2.org_id INTO v_hors, v_hors_org
    FROM core.organization_members om
    JOIN core.organization_members om2 ON om2.user_id = om.user_id AND om2.status = 'active'
    WHERE om.org_id = v_mayer AND om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM majordhome.organizations mo WHERE mo.core_org_id = om2.org_id) LIMIT 1;
  IF (v_double IS NULL OR v_hors IS NULL)
     AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
                 WHERE t.tgrelid = 'core.organization_members'::regclass AND NOT t.tgisinternal
                   AND f.prosrc ~* '(http|net\.|dblink|pg_notify)') THEN
    RAISE EXCEPTION 'fixtures (b2)(b3) : aucun compte réel, et un déclencheur de core.organization_members peut agir hors de la base : à trancher avant l''essai';
  END IF;
  IF v_double IS NULL THEN
    INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_autre, v_admin_mayer, 'member', 'active');
    v_double := v_admin_mayer; v_double_org := v_autre;
  END IF;
  IF v_hors IS NULL THEN
    SELECT o.id INTO v_hors_org FROM core.organizations o
      WHERE NOT EXISTS (SELECT 1 FROM majordhome.organizations mo WHERE mo.core_org_id = o.id) ORDER BY o.id LIMIT 1;
    IF v_hors_org IS NULL THEN RAISE EXCEPTION 'fixtures (b3) : aucune organisation hors Majord''home'; END IF;
    INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_hors_org, v_admin_mayer, 'member', 'active');
    v_hors := v_admin_mayer;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_double::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_double, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(x.passage_id ORDER BY x.n), '[]'::jsonb)
    INTO v_res FROM public.rag_passages_mailles(v_double_org, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1, v_e1], v_va, v_modele)
    WITH ORDINALITY x(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche, accroche_nature, couche, titre, document_type, bucket, storage_path, n);
  SELECT COALESCE(jsonb_agg(s.passage_id), '[]'::jsonb) INTO v_res3
    FROM majordhome.rag_sources_passages(v_double_org, ARRAY[v_pe, v_pa1]) s;
  RESET ROLE;
  IF v_res3 IS DISTINCT FROM jsonb_build_array(v_pa1) THEN
    RAISE EXCEPTION '(b2) sources, demande pour l''autre : PA1 seulement (jamais la source de PE de Mayer) : %', v_res3;
  END IF;
  IF v_res IS DISTINCT FROM jsonb_build_array(v_pa1, v_pa2, v_pk1) THEN
    RAISE EXCEPTION '(b2) membre de deux organisations, demande pour l''autre : PA1, PA2, PK1 seulement (jamais PE de Mayer) : %', v_res;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_hors::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_hors, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.rag_passages_mailles(v_hors_org, ARRAY[v_alarme], ARRAY[v_concept], ARRAY[v_c1], v_va, v_modele);
  SELECT v_n + count(*) INTO v_n FROM majordhome.rag_sources_passages(v_hors_org, ARRAY[v_pa1]);
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(b3) organisation hors Majord''home : rien attendu (%)', v_n; END IF;

  -- ══ (c) rag_rechercher : branche des questions types ═══════════════════════════════════════════════════════
  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, NULL, 20) x;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res2
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"zzmaillmot"', 20) x;
  RESET ROLE;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pq::text) IS DISTINCT FROM 'question_type'
     OR (SELECT (e->>'similarite')::float8 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pq::text) < 0.99 THEN
    RAISE EXCEPTION '(c) PQ (passage loin, question proche) : question_type attendu : %', v_res;
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pv::text) IS DISTINCT FROM 'vector' THEN
    RAISE EXCEPTION '(c) PV (passage proche, question loin) : vector attendu';
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pt::text) IS DISTINCT FROM 'vector' THEN
    RAISE EXCEPTION '(c) PT (égalité) : la proximité du passage l''emporte, vector attendu';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pq::text) <> 1 THEN
    RAISE EXCEPTION '(c) un passage ne sort qu''une fois';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pinact::text) THEN
    RAISE EXCEPTION '(c) une question d''une génération inactive ne fait pas sortir son passage';
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pa2::text) IS DISTINCT FROM 'vector' THEN
    RAISE EXCEPTION '(c) PA2 : la question d''un autre modèle ne compte pas, vector attendu';
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res2) e WHERE e->>'passage_id' = v_pq::text) IS DISTINCT FROM 'intersection' THEN
    RAISE EXCEPTION '(c) PQ trouvé aussi par les mots : intersection attendue : %', v_res2;
  END IF;
  -- champs de source : rag_sources_passages rend, pour chaque passage trouvé, exactement ceux de rag_rechercher
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_object_agg(s.passage_id, jsonb_build_array(s.couche, s.titre, s.document_type, s.bucket, s.storage_path)), '{}'::jsonb)
    INTO v_res3
    FROM majordhome.rag_sources_passages(v_mayer, ARRAY(SELECT (e->>'passage_id')::uuid FROM jsonb_array_elements(v_res) e LIMIT 30)) s;
  RESET ROLE;
  IF (SELECT count(*) FROM jsonb_array_elements(v_res) e) = 0
     OR EXISTS (SELECT 1 FROM (SELECT e FROM jsonb_array_elements(v_res) e LIMIT 30) t
                WHERE v_res3->(t.e->>'passage_id') IS DISTINCT FROM
                      jsonb_build_array(t.e->'couche', t.e->'titre', t.e->'document_type', t.e->'bucket', t.e->'storage_path')) THEN
    RAISE EXCEPTION '(c) champs de source différents de rag_rechercher : % / %', v_res3, v_res;
  END IF;
  -- filtre client : son dossier, sorti par sa question
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, NULL, 20, ARRAY['commune', 'entreprise', 'dossier'], v_client) x;
  RESET ROLE;
  IF jsonb_array_length(v_res) <> 1 OR v_res->0->>'passage_id' <> v_pd::text OR v_res->0->>'provenance' <> 'question_type' THEN
    RAISE EXCEPTION '(c) filtre client : PD par sa question type attendu : %', v_res;
  END IF;

  -- le chemin de production : l'index HNSW des questions sert la branche (balayage forcé coupé, comme
  -- assert-rag-recherche (a bis))
  SET LOCAL enable_seqscan = off;
  SET LOCAL enable_sort = off;
  FOR v_ligne IN EXECUTE format(
    'EXPLAIN SELECT v.question_id FROM majordhome.rag_question_vecteurs v WHERE v.modele = %L AND v.dimension = 1536 '
    || 'ORDER BY (v.embedding::public.vector(1536)) <=> (%L::public.vector(1536)) LIMIT 8', v_modele, v_va::text)
  LOOP v_plan := v_plan || v_ligne || E'\n'; END LOOP;
  IF v_plan NOT LIKE '%rag_question_vecteurs_openai_3_small_idx%' THEN
    RAISE EXCEPTION '(c) l''index des questions ne sert pas l''expression de distance : %', v_plan;
  END IF;
  v_avant := COALESCE(pg_stat_get_xact_numscans('majordhome.rag_question_vecteurs_openai_3_small_idx'::regclass), 0);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, NULL, 20) x;
  RESET ROLE;
  IF COALESCE(pg_stat_get_xact_numscans('majordhome.rag_question_vecteurs_openai_3_small_idx'::regclass), 0) <= v_avant THEN
    RAISE EXCEPTION '(c) rag_rechercher n''est pas passée par l''index des questions (balayage forcé coupé)';
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_pq::text) IS DISTINCT FROM 'question_type' THEN
    RAISE EXCEPTION '(c) par l''index : PQ question_type attendu : %', v_res;
  END IF;
  SET LOCAL enable_seqscan = on;
  SET LOCAL enable_sort = on;

  -- Tout est annulé par cette exception : c'est le signal de réussite lu par essai-en-prod.mjs.
  RAISE EXCEPTION 'ESSAI_OK assert-rag-maillage (d), (e), (a), (b), (c)';
END $$;
