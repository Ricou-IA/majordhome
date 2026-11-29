-- assert-rag-recherche.sql — vérifie 20261201_2_rag_vecteurs_recherche.sql (après 20261201_1).
-- pgvector est absent du harnais local : ce fichier se joue EN PRODUCTION dans une transaction annulée, par
-- scripts/documents/essai-en-prod.mjs (migrations + ce bloc dans une seule requête ; le bloc se termine par une
-- exception « ESSAI_OK », qui annule tout — rien n'est conservé).
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_modele CONSTANT text := 'openai/text-embedding-3-small';
  v_autre uuid;
  v_admin_mayer uuid;
  v_membre_autre uuid;
  v_client uuid;
  v_c1 uuid; v_d1 uuid; v_e1 uuid;
  v_p1 uuid := gen_random_uuid(); v_p2 uuid := gen_random_uuid(); v_p3 uuid := gen_random_uuid();
  v_p4 uuid := gen_random_uuid(); v_p5 uuid := gen_random_uuid(); v_p6 uuid := gen_random_uuid();
  v_va public.vector; v_vb public.vector; v_proche public.vector; v_moins_proche public.vector;
  v_n int;
  v_ok boolean;
  r record;
  f text := 'public.rag_rechercher(uuid, text, public.vector, text, integer, text[], uuid, uuid, double precision, double precision)';
BEGIN
  -- Vecteurs de 1 536 composantes : A = (1, 0, 0…), B = (0, 1, 0…), proches de A = (0,95 ; 0,05…) et (0,8 ; 0,2…).
  v_va := ('[1,0,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_vb := ('[0,1,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_proche := ('[0.95,0.05,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_moins_proche := ('[0.8,0.2,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;

  SELECT o.id INTO v_autre FROM core.organizations o WHERE o.id <> v_mayer
    AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = o.id AND om.status = 'active'
                AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer)) LIMIT 1;
  SELECT om.user_id INTO v_admin_mayer FROM core.organization_members om
    WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role = 'org_admin' LIMIT 1;
  SELECT om.user_id INTO v_membre_autre FROM core.organization_members om
    WHERE om.org_id = v_autre AND om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer) LIMIT 1;
  SELECT c.id INTO v_client FROM majordhome.clients c WHERE c.org_id = v_mayer LIMIT 1;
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

  INSERT INTO majordhome.rag_passages (id, document_id, couche, org_id, client_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe) VALUES
    (v_p1, v_c1, 'commune', NULL, NULL, 1, 0, 12, 12, 'Remplacement de la vitre du poêle', '[Document : Notice assert] [Page 12]' || E'\n' || 'Remplacement de la vitre du poêle'),
    (v_p2, v_c1, 'commune', NULL, NULL, 1, 1, 52, 52, 'Joint référence 1251114300', 'Joint référence 1251114300'),
    (v_p3, v_c1, 'commune', NULL, NULL, 1, 2, 13, 14, 'Vitre vitrocéramique fêlée', 'Vitre vitrocéramique fêlée'),
    (v_p4, v_c1, 'commune', NULL, NULL, 0, 0, 1, 1, 'Ancienne génération vitre', 'Ancienne génération vitre'),
    (v_p5, v_d1, 'dossier', v_mayer, v_client, 1, 0, 1, 1, 'Plaque du client, vitre remplacée', 'Plaque du client, vitre remplacée'),
    (v_p6, v_e1, 'entreprise', v_mayer, NULL, 1, 0, 1, 1, 'Procédure maison de pose de vitre', 'Procédure maison de pose de vitre');
  INSERT INTO majordhome.rag_vecteurs (passage_id, modele, dimension, embedding) VALUES
    (v_p1, v_modele, 1536, v_va), (v_p2, v_modele, 1536, v_vb), (v_p3, v_modele, 1536, v_proche),
    (v_p4, v_modele, 1536, v_va), (v_p5, v_modele, 1536, v_moins_proche), (v_p6, v_modele, 1536, v_vb),
    (v_p2, 'autre/modele', 1536, v_va);

  -- ── (a) administrateur de Mayer : vecteurs + mots, provenance ; (b) génération inactive et autre modèle ignorés ──
  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  CREATE TEMP TABLE res ON COMMIT DROP AS
    SELECT * FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"1251114300" OR "vitre"', 8);
  RESET ROLE;
  IF (SELECT provenance FROM res WHERE passage_id = v_p1) IS DISTINCT FROM 'intersection' THEN RAISE EXCEPTION '(a) P1 : intersection attendue'; END IF;
  IF (SELECT provenance FROM res WHERE passage_id = v_p2) IS DISTINCT FROM 'fulltext' THEN
    RAISE EXCEPTION '(a)(b) P2 : trouvé par les mots seulement (son vecteur du modèle actif est loin, celui d''un autre modèle ne compte pas) : %', (SELECT provenance FROM res WHERE passage_id = v_p2);
  END IF;
  IF (SELECT provenance FROM res WHERE passage_id = v_p3) IS DISTINCT FROM 'intersection' THEN RAISE EXCEPTION '(a) P3 : intersection attendue'; END IF;
  IF EXISTS (SELECT 1 FROM res WHERE passage_id = v_p4) THEN RAISE EXCEPTION '(b) un passage d''une génération inactive ne sort jamais'; END IF;
  IF (SELECT count(*) FROM res WHERE passage_id IN (v_p5, v_p6)) <> 2 THEN RAISE EXCEPTION '(a) dossier et entreprise visibles de l''administrateur'; END IF;
  SELECT * INTO r FROM res WHERE passage_id = v_p1;
  IF r.titre <> 'Notice assert' OR r.page_debut <> 12 OR r.bucket <> 'documents-communs' OR r.storage_path <> 'assert_c1.pdf' OR r.similarite < 0.99 THEN
    RAISE EXCEPTION '(a) colonnes de P1 inattendues : %', r;
  END IF;
  IF (SELECT passage_id FROM res ORDER BY score DESC LIMIT 1) <> v_p1 THEN RAISE EXCEPTION '(a) P1 (le plus proche, trouvé des deux côtés) doit être premier'; END IF;
  DROP TABLE res;

  -- ── (d) poids de la couche commune : à 0,5, le passage du dossier passe devant ───────────────────────────
  SET LOCAL ROLE authenticated;
  CREATE TEMP TABLE res ON COMMIT DROP AS
    SELECT * FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 8, ARRAY['commune', 'dossier'], NULL, NULL, 0.5);
  RESET ROLE;
  IF (SELECT passage_id FROM res ORDER BY score DESC LIMIT 1) <> v_p5 THEN RAISE EXCEPTION '(d) poids 0,5 : le dossier d''abord'; END IF;
  IF EXISTS (SELECT 1 FROM res WHERE passage_id = v_p6) THEN RAISE EXCEPTION '(d) couche non demandée rendue'; END IF;
  DROP TABLE res;

  -- ── (f) filtre par client : son dossier, pas les documents communs sans lien ; (g) sans vecteur : mots seuls ──
  SET LOCAL ROLE authenticated;
  CREATE TEMP TABLE res ON COMMIT DROP AS
    SELECT * FROM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 8, ARRAY['commune', 'entreprise', 'dossier'], v_client);
  CREATE TEMP TABLE res2 ON COMMIT DROP AS
    SELECT * FROM public.rag_rechercher(v_mayer, v_modele, NULL, '"1251114300"', 8);
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM res WHERE passage_id = v_p5) OR EXISTS (SELECT 1 FROM res WHERE passage_id IN (v_p1, v_p6)) THEN
    RAISE EXCEPTION '(f) filtre client : seul son dossier attendu';
  END IF;
  IF (SELECT count(*) FROM res2) <> 1 OR (SELECT provenance FROM res2 LIMIT 1) <> 'fulltext' OR (SELECT passage_id FROM res2 LIMIT 1) <> v_p2 THEN
    RAISE EXCEPTION '(g) sans vecteur : la référence se trouve par les mots';
  END IF;
  DROP TABLE res; DROP TABLE res2;

  -- ── (c) membre d'une autre entreprise : la couche commune, jamais Mayer ; refus s'il nomme Mayer ──────────
  PERFORM set_config('request.jwt.claim.sub', v_membre_autre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre_autre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  CREATE TEMP TABLE res ON COMMIT DROP AS
    SELECT * FROM public.rag_rechercher(v_autre, v_modele, v_va, '"vitre"', 20, ARRAY['commune', 'entreprise', 'dossier', 'personnel']);
  v_ok := false;
  BEGIN
    PERFORM public.rag_rechercher(v_mayer, v_modele, v_va, '"vitre"', 8);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  RESET ROLE;
  IF NOT v_ok THEN RAISE EXCEPTION '(c) un membre d''une autre entreprise ne cherche pas au nom de Mayer'; END IF;
  IF EXISTS (SELECT 1 FROM res WHERE passage_id IN (v_p5, v_p6)) THEN RAISE EXCEPTION '(c) passages de Mayer visibles d''une autre entreprise'; END IF;
  IF NOT EXISTS (SELECT 1 FROM res WHERE passage_id = v_p1) THEN RAISE EXCEPTION '(c) la couche commune est visible de toute entreprise'; END IF;
  IF EXISTS (SELECT 1 FROM res WHERE storage_path LIKE '%' || v_mayer || '%') THEN RAISE EXCEPTION '(c) un chemin de Mayer est rendu'; END IF;
  DROP TABLE res;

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
     OR has_function_privilege('anon', 'public.rag_passages_a_vectoriser(text, uuid, integer, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_passages_a_vectoriser(text, uuid, integer, integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'majordhome.rag_vecteurs', 'SELECT') OR has_table_privilege('anon', 'majordhome.rag_vecteurs', 'SELECT') THEN
    RAISE EXCEPTION '(e) droits trop larges sur les vecteurs';
  END IF;

  -- ── (h) ajout d'un autre modèle à côté : passages à vectoriser, écriture sans bail sur un document prêt ───
  SELECT count(*) INTO v_n FROM public.rag_passages_a_vectoriser('essai/modele', NULL, NULL, 500) x WHERE x.document_id = v_c1;
  IF v_n <> 3 THEN RAISE EXCEPTION '(h) 3 passages actifs de la couche commune à vectoriser, %', v_n; END IF;
  v_n := public.rag_vecteurs_ecrire(v_c1, NULL, 'essai/modele', 3,
    jsonb_build_array(jsonb_build_object('passage_id', v_p1, 'embedding', jsonb_build_array(0.1, 0.2, 0.3)),
                      jsonb_build_object('passage_id', v_p4, 'embedding', jsonb_build_array(0.1, 0.2, 0.3)),
                      jsonb_build_object('passage_id', v_p5, 'embedding', jsonb_build_array(0.1, 0.2, 0.3))));
  IF v_n <> 1 THEN RAISE EXCEPTION '(h) seul le passage actif du document nommé est écrit (% écrits)', v_n; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.rag_vecteurs_ecrire(v_c1, gen_random_uuid(), 'essai/modele', 3, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '55000' THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(h) mauvais jeton : bail_perdu attendu'; END IF;

  -- Tout est annulé par cette exception : c'est le signal de réussite lu par essai-en-prod.mjs.
  RAISE EXCEPTION 'ESSAI_OK assert-rag-recherche (a)-(h)';
END $$;
