-- assert-rag-recherche.sql — vérifie 20261201_2_rag_vecteurs_recherche.sql (après 20261201_1).
-- pgvector est absent du harnais local : ce fichier se joue EN PRODUCTION dans une transaction annulée, par
-- scripts/documents/essai-en-prod.mjs (migrations + ce bloc dans une seule requête ; le bloc se termine par une
-- exception « ESSAI_OK », qui annule tout — rien n'est conservé).
-- Les résultats sont lus dans une variable jsonb (aucune table créée sous le rôle authenticated).
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_modele CONSTANT text := 'openai/text-embedding-3-small';
  v_autre uuid;
  v_admin_mayer uuid;
  v_membre_autre uuid;
  v_client uuid;
  v_eqm uuid;
  v_c1 uuid; v_d1 uuid; v_e1 uuid; v_cm uuid;
  v_p1 uuid := gen_random_uuid(); v_p2 uuid := gen_random_uuid(); v_p3 uuid := gen_random_uuid();
  v_p4 uuid := gen_random_uuid(); v_p5 uuid := gen_random_uuid(); v_p6 uuid := gen_random_uuid();
  v_p7 uuid := gen_random_uuid();
  v_va public.vector; v_vb public.vector; v_proche public.vector; v_moins_proche public.vector;
  v_res jsonb; v_res2 jsonb;
  v_n int;
  v_ok boolean;
  v_avant bigint;
  v_plan text := '';
  v_ligne text;
  f text := 'public.rag_rechercher(uuid, text, public.vector, text, integer, text[], uuid, uuid, double precision, double precision)';
BEGIN
  -- Vecteurs de 1 536 composantes : A = (1, 0, 0…), B = (0, 1, 0…), proches de A = (0,95 ; 0,05…) et (0,8 ; 0,2…).
  v_va := ('[1,0,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_vb := ('[0,1,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_proche := ('[0.95,0.05,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_moins_proche := ('[0.8,0.2,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;

  -- une autre entreprise DE MAJORD'HOME (core.organizations porte aussi les organisations d'autres applications,
  -- dont les membres ne lisent pas la couche commune) ; choix stable
  SELECT mo.core_org_id INTO v_autre FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer
    AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = mo.core_org_id AND om.status = 'active'
                AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer))
    ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_admin_mayer FROM core.organization_members om
    WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role = 'org_admin' LIMIT 1;
  SELECT om.user_id INTO v_membre_autre FROM core.organization_members om
    WHERE om.org_id = v_autre AND om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer) LIMIT 1;
  -- un client de Mayer sans équipement : son filtre ne ramène que son dossier
  SELECT c.id INTO v_client FROM majordhome.clients c
    WHERE c.org_id = v_mayer AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id) LIMIT 1;
  IF v_autre IS NULL OR v_admin_mayer IS NULL OR v_membre_autre IS NULL OR v_client IS NULL THEN
    RAISE EXCEPTION 'fixtures : autre org %, admin %, membre autre %, client %', v_autre, v_admin_mayer, v_membre_autre, v_client;
  END IF;

  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active, priorite)
    VALUES ('commune', 'assert:c1', v_mayer || '/equipment-models/site/doc-assert.pdf', 'assert_c1.pdf', 'Notice assert', 'notice', 'pret', 1, 0)
    RETURNING id INTO v_c1;
  INSERT INTO majordhome.rag_documents (couche, org_id, client_id, empreinte, source_path, titre, document_type, statut, generation_active)
    VALUES ('dossier', v_mayer, v_client, 'assert:d1', v_mayer || '/equipments/x/plaque.pdf', 'Plaque', 'autre', 'pret', 1) RETURNING id INTO v_d1;
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, statut, generation_active)
    VALUES ('entreprise', v_mayer, 'assert:e1', v_mayer || '/x/maison.pdf', 'Procédure maison', 'autre', 'pret', 1) RETURNING id INTO v_e1;

  -- Un modèle de Mayer et sa notice relevée : le déclencheur de 20261201_1 crée le document commun et sa source.
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
    VALUES (v_mayer, 'ASSERT', 'assert', 'assert-rag-recherche', 'R1', 'r1', 'Modèle assert', 'Assert') RETURNING id INTO v_eqm;
  -- `model` renseigné : le déclencheur de production equipment_documents_set_keys refuse un document de portée
  -- « modele » sans modèle (equipment_document_model_required) ; le harnais local ne rejoue pas ce déclencheur.
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_mayer, 'ASSERT', 'R1', 'notice', 'Notice du modèle assert', 'n.pdf', v_mayer || '/equipment-models/site/doc-assertm1.pdf', 'application/pdf', v_eqm, '{"site":"x"}', 'modele');
  SELECT d.id INTO v_cm FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.empreinte = 'etag:assertm1';
  IF v_cm IS NULL THEN RAISE EXCEPTION 'fixtures : le déclencheur de mise en file n''a pas créé le document du modèle'; END IF;
  UPDATE majordhome.rag_documents SET statut = 'pret', generation_active = 1, storage_path = 'etag_assertm1.pdf' WHERE id = v_cm;

  INSERT INTO majordhome.rag_passages (id, document_id, couche, org_id, client_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe) VALUES
    (v_p1, v_c1, 'commune', NULL, NULL, 1, 0, 12, 12, 'Remplacement de la vitre du poêle', '[Document : Notice assert] [Page 12]' || E'\n' || 'Remplacement de la vitre du poêle'),
    (v_p2, v_c1, 'commune', NULL, NULL, 1, 1, 52, 52, 'Joint référence 1251114300', 'Joint référence 1251114300'),
    (v_p3, v_c1, 'commune', NULL, NULL, 1, 2, 13, 14, 'Vitre vitrocéramique fêlée', 'Vitre vitrocéramique fêlée'),
    (v_p4, v_c1, 'commune', NULL, NULL, 0, 0, 1, 1, 'Ancienne génération vitre', 'Ancienne génération vitre'),
    (v_p5, v_d1, 'dossier', v_mayer, v_client, 1, 0, 1, 1, 'Plaque du client, vitre remplacée', 'Plaque du client, vitre remplacée'),
    (v_p6, v_e1, 'entreprise', v_mayer, NULL, 1, 0, 1, 1, 'Procédure maison de pose de vitre', 'Procédure maison de pose de vitre'),
    (v_p7, v_cm, 'commune', NULL, NULL, 1, 0, 3, 3, 'Vitre du modèle assert', 'Vitre du modèle assert');
  INSERT INTO majordhome.rag_vecteurs (passage_id, modele, dimension, embedding) VALUES
    (v_p1, v_modele, 1536, v_va), (v_p2, v_modele, 1536, v_vb), (v_p3, v_modele, 1536, v_proche),
    (v_p4, v_modele, 1536, v_va), (v_p5, v_modele, 1536, v_moins_proche), (v_p6, v_modele, 1536, v_vb),
    (v_p7, v_modele, 1536, v_moins_proche),
    -- un autre modèle, d'une AUTRE dimension, pour le même passage : il ne compte pas et ne casse rien
    (v_p2, 'essai/trois', 3, '[1,0,0]'::public.vector);

  -- ── (a) administrateur de Mayer : vecteurs + mots, provenance ; (b) génération inactive et autre modèle ignorés ──
  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"1251114300" OR "vitre"', 20) x;
  RESET ROLE;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p1::text) IS DISTINCT FROM 'intersection' THEN
    RAISE EXCEPTION '(a) P1 : intersection attendue : %', v_res;
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p2::text) IS DISTINCT FROM 'fulltext' THEN
    RAISE EXCEPTION '(a)(b) P2 : trouvé par les mots seulement (son vecteur du modèle actif est loin, celui d''un autre modèle ne compte pas)';
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p3::text) IS DISTINCT FROM 'intersection' THEN
    RAISE EXCEPTION '(a) P3 : intersection attendue';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p4::text) THEN
    RAISE EXCEPTION '(b) un passage d''une génération inactive ne sort jamais';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' IN (v_p5::text, v_p6::text)) <> 2 THEN
    RAISE EXCEPTION '(a) dossier et entreprise visibles de l''administrateur';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p1::text AND e->>'titre' = 'Notice assert'
                 AND (e->>'page_debut')::int = 12 AND e->>'bucket' = 'documents-communs' AND e->>'storage_path' = 'assert_c1.pdf'
                 AND (e->>'similarite')::float8 > 0.99) THEN
    RAISE EXCEPTION '(a) colonnes de P1 inattendues';
  END IF;
  IF (SELECT e->>'passage_id' FROM jsonb_array_elements(v_res) e ORDER BY (e->>'score')::float8 DESC LIMIT 1) <> v_p1::text THEN
    RAISE EXCEPTION '(a) P1 (le plus proche, trouvé des deux côtés) doit être premier';
  END IF;

  -- ── (a bis) le chemin de production : l'index HNSW du modèle ─────────────────────────────────────────────
  -- Avec huit vecteurs, le planificateur balaierait la table : l'index et le balayage itératif, qui sont le chemin
  -- réel en production, ne seraient jamais exécutés. On les force, on vérifie que l'index sert l'expression de la
  -- fonction, puis que la fonction elle-même est passée par lui (compteur de lectures de l'index dans la transaction).
  SET LOCAL enable_seqscan = off;
  SET LOCAL enable_sort = off;
  FOR v_ligne IN EXECUTE format(
    'EXPLAIN SELECT v.passage_id FROM majordhome.rag_vecteurs v WHERE v.modele = %L AND v.dimension = 1536 '
    || 'ORDER BY (v.embedding::public.vector(1536)) <=> (%L::public.vector(1536)) LIMIT 8', v_modele, v_va::text)
  LOOP v_plan := v_plan || v_ligne || E'\n'; END LOOP;
  IF v_plan NOT LIKE '%rag_vecteurs_openai_3_small_idx%' THEN
    RAISE EXCEPTION '(a bis) l''index du modèle ne sert pas l''expression de distance : %', v_plan;
  END IF;
  v_avant := COALESCE(pg_stat_get_xact_numscans('majordhome.rag_vecteurs_openai_3_small_idx'::regclass), 0);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res2
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"1251114300" OR "vitre"', 20) x;
  RESET ROLE;
  IF COALESCE(pg_stat_get_xact_numscans('majordhome.rag_vecteurs_openai_3_small_idx'::regclass), 0) <= v_avant THEN
    RAISE EXCEPTION '(a bis) rag_rechercher n''est pas passée par l''index du modèle (balayage forcé coupé)';
  END IF;
  IF (SELECT e->>'passage_id' FROM jsonb_array_elements(v_res2) e ORDER BY (e->>'score')::float8 DESC LIMIT 1) <> v_p1::text
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_res2) e WHERE e->>'passage_id' = v_p4::text)
     OR (SELECT e->>'provenance' FROM jsonb_array_elements(v_res2) e WHERE e->>'passage_id' = v_p3::text) IS DISTINCT FROM 'intersection' THEN
    RAISE EXCEPTION '(a bis) par l''index : mêmes résultats attendus qu''en (a) : %', v_res2;
  END IF;
  SET LOCAL enable_seqscan = on;
  SET LOCAL enable_sort = on;

  -- ── (d) poids de la couche commune : à 0,5, le passage du dossier passe devant ───────────────────────────
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'dossier'], NULL, NULL, 0.5) x;
  RESET ROLE;
  IF (SELECT e->>'passage_id' FROM jsonb_array_elements(v_res) e ORDER BY (e->>'score')::float8 DESC LIMIT 1) <> v_p5::text THEN
    RAISE EXCEPTION '(d) poids 0,5 : le dossier d''abord';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p6::text) THEN RAISE EXCEPTION '(d) couche non demandée rendue'; END IF;

  -- ── (f) filtres : client → son dossier ; modèle → ses documents ; (g) sans vecteur : mots seuls ──────────
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'entreprise', 'dossier'], v_client) x;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res2
    FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'entreprise', 'dossier'], NULL, v_eqm) x;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p5::text)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' <> v_p5::text) THEN
    RAISE EXCEPTION '(f) filtre client : seul son dossier attendu : %', v_res;
  END IF;
  IF jsonb_array_length(v_res2) <> 1 OR v_res2->0->>'passage_id' <> v_p7::text THEN
    RAISE EXCEPTION '(f) filtre modèle : seul le document du modèle attendu : %', v_res2;
  END IF;
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_mayer, v_modele, NULL, '"1251114300"', 20) x;
  RESET ROLE;
  IF jsonb_array_length(v_res) <> 1 OR v_res->0->>'provenance' <> 'fulltext' OR v_res->0->>'passage_id' <> v_p2::text THEN
    RAISE EXCEPTION '(g) sans vecteur : la référence se trouve par les mots : %', v_res;
  END IF;

  -- ── (c) membre d'une autre entreprise : la couche commune, jamais Mayer ; refus s'il nomme Mayer ──────────
  PERFORM set_config('request.jwt.claim.sub', v_membre_autre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre_autre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res
    FROM public.rag_rechercher(v_autre, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'entreprise', 'dossier', 'personnel']) x;
  -- un client et un modèle de Mayer nommés par un membre d'une autre entreprise : aucun document
  SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_res2
    FROM public.rag_rechercher(v_autre, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'entreprise', 'dossier'], v_client, v_eqm) x;
  v_ok := false;
  BEGIN
    PERFORM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 8);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION '(c) un membre d''une autre entreprise ne cherche pas au nom de Mayer'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' IN (v_p5::text, v_p6::text)) THEN
    RAISE EXCEPTION '(c) passages de Mayer visibles d''une autre entreprise';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'passage_id' = v_p1::text) THEN
    RAISE EXCEPTION '(c) la couche commune est visible de toute entreprise';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e->>'storage_path' LIKE '%' || v_mayer || '%') THEN
    RAISE EXCEPTION '(c) un chemin de Mayer est rendu';
  END IF;
  IF jsonb_array_length(v_res2) <> 0 THEN RAISE EXCEPTION '(c) client et modèle d''une autre entreprise : aucun résultat attendu : %', v_res2; END IF;

  -- ── (e) sans utilisateur : refus ; anon n'exécute pas ───────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  v_ok := false;
  BEGIN
    PERFORM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 8);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(e) sans utilisateur : refus attendu'; END IF;
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(e) rag_rechercher ouverte à anon'; END IF;
  IF has_function_privilege('authenticated', 'public.rag_vecteurs_ecrire(uuid, uuid, text, integer, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rag_vecteurs_ecrire(uuid, uuid, text, integer, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rag_passages_a_vectoriser(text, uuid, integer, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_passages_a_vectoriser(text, uuid, integer, integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'majordhome.rag_vecteurs', 'SELECT') OR has_table_privilege('anon', 'majordhome.rag_vecteurs', 'SELECT') THEN
    RAISE EXCEPTION '(e) droits trop larges sur les vecteurs';
  END IF;

  -- ── (h) ajout d'un autre modèle à côté : passages à vectoriser, écriture sans bail sur un document prêt ───
  SELECT count(*) INTO v_n FROM public.rag_passages_a_vectoriser('essai/modele', v_c1, 1, 500);
  IF v_n <> 3 THEN RAISE EXCEPTION '(h) 3 passages actifs du document à vectoriser, %', v_n; END IF;
  v_n := public.rag_vecteurs_ecrire(v_c1, NULL, 'essai/modele', 3,
    jsonb_build_array(jsonb_build_object('passage_id', v_p1, 'embedding', jsonb_build_array(0.1, 0.2, 0.3)),
                      jsonb_build_object('passage_id', v_p4, 'embedding', jsonb_build_array(0.1, 0.2, 0.3)),
                      jsonb_build_object('passage_id', v_p5, 'embedding', jsonb_build_array(0.1, 0.2, 0.3))));
  IF v_n <> 1 THEN RAISE EXCEPTION '(h) seul le passage actif du document nommé est écrit (% écrits)', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.rag_passages_a_vectoriser('essai/modele', v_c1, 1, 500);
  IF v_n <> 2 THEN RAISE EXCEPTION '(h) 2 passages restent à vectoriser, %', v_n; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.rag_vecteurs_ecrire(v_c1, gen_random_uuid(), 'essai/modele', 3, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '55000' THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(h) mauvais jeton : bail_perdu attendu'; END IF;

  -- Tout est annulé par cette exception : c'est le signal de réussite lu par essai-en-prod.mjs.
  RAISE EXCEPTION 'ESSAI_OK assert-rag-recherche (a)-(h)';
END $$;
