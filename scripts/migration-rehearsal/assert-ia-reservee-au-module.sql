-- assert-ia-reservee-au-module.sql — vérifie 20270102_1_ia_reservee_au_module.sql : sans le module IA (`ia_service`),
-- aucun document d'appareil n'est classé ni mis en file ; avec lui, rien ne change.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20270102_1. Fixtures annulées (ROLLBACK).
BEGIN;
DO $$
DECLARE
  v_a uuid; v_b uuid; v_c uuid;  -- A : module ouvert ; B : fermé ; C : « true » en texte (fermé)
  v_ma uuid; v_mc uuid; v_doc record; v_id uuid; v_notice uuid; v_n int; v_couche text; v_user uuid := gen_random_uuid();
BEGIN
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA A', '{"modules":{"ia_service":true}}') RETURNING id INTO v_a;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA B', '{"modules":{"crm":true}}') RETURNING id INTO v_b;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA C', '{"modules":{"ia_service":"true"}}') RETURNING id INTO v_c;

  -- (a) garde stricte et droits
  IF majordhome.module_ia_ouvert(v_a) IS NOT TRUE THEN RAISE EXCEPTION '(a) module ouvert lu fermé'; END IF;
  IF majordhome.module_ia_ouvert(v_b) IS NOT FALSE OR majordhome.module_ia_ouvert(v_c) IS NOT FALSE
     OR majordhome.module_ia_ouvert(NULL) IS NOT FALSE OR majordhome.module_ia_ouvert(gen_random_uuid()) IS NOT FALSE THEN
    RAISE EXCEPTION '(a) module fermé, texte, NULL ou organisation inconnue lu ouvert';
  END IF;
  IF has_function_privilege('authenticated', 'majordhome.module_ia_ouvert(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'majordhome.module_ia_ouvert(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.equipment_documents_a_classer(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rag_rattraper_sources(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '(a) une fonction interne est exécutable par un utilisateur';
  END IF;

  INSERT INTO storage.objects (bucket_id, name, metadata)
  SELECT 'product-documents', o || '/equipment-models/ia-' || k || '.pdf', jsonb_build_object('eTag', '"' || k || replace(o::text, '-', '') || '"')
  FROM unnest(ARRAY[v_a, v_b, v_c]) o, unnest(ARRAY['un', 'deux']) k;

  -- (b) module ouvert : inchangé
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_a, 'MARQUE IA', 'M1', 'autre', 'un.pdf', v_a || '/equipment-models/ia-un.pdf', 'application/pdf', 'modele') RETURNING * INTO v_doc;
  IF v_doc.document_type <> 'a_classer' OR v_doc.classement IS NOT NULL THEN RAISE EXCEPTION '(b) dépôt avec module : % / %', v_doc.document_type, v_doc.classement; END IF;

  -- (c) module fermé : « autre », marqué, hors file ; une image n'est pas marquée
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_b, 'MARQUE IA', 'M1', 'a_classer', 'un.pdf', v_b || '/equipment-models/ia-un.pdf', 'application/pdf', 'modele') RETURNING * INTO v_doc;
  v_id := v_doc.id;
  IF v_doc.document_type <> 'autre' OR v_doc.classement ->> 'raison_code' IS DISTINCT FROM 'module_ferme' THEN RAISE EXCEPTION '(c) dépôt sans module : % / %', v_doc.document_type, v_doc.classement; END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_b, 'MARQUE IA', 'M1', 'autre', 'p.png', v_b || '/equipment-models/p.png', 'image/png', 'modele') RETURNING * INTO v_doc;
  IF v_doc.document_type <> 'autre' OR v_doc.classement IS NOT NULL THEN RAISE EXCEPTION '(c) image sans module : %', v_doc.classement; END IF;

  -- (d) type corrigé à la main : toujours hors file
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_id;
  SELECT count(*) INTO v_n FROM majordhome.rag_documents WHERE apporte_par_org = v_b;
  IF v_n <> 0 THEN RAISE EXCEPTION '(d) % document(s) en file sans module', v_n; END IF;

  -- (e) un relevé du fabricant dans une entreprise sans module n'entre pas en file ; avec le module, si
  -- brand_key posé à la main : le déclencheur de clés d'equipment_models n'est pas photographié
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_a, 'MARQUE IA', majordhome.equipment_model_key('MARQUE IA'), 'IA1', 'IAREF1', majordhome.equipment_model_key('IAREF1'), 'APPAREIL IA', 'M1') RETURNING id INTO v_ma;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_c, 'MARQUE IA', majordhome.equipment_model_key('MARQUE IA'), 'IA1', 'IAREF1', majordhome.equipment_model_key('IAREF1'), 'APPAREIL IA', 'M1') RETURNING id INTO v_mc;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope, equipment_model_id, source)
  VALUES (v_c, 'MARQUE IA', 'M1', 'notice', 'deux.pdf', v_c || '/equipment-models/ia-deux.pdf', 'application/pdf', 'modele', v_mc, '{"id":"A"}');
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope, equipment_model_id, source)
  VALUES (v_a, 'MARQUE IA', 'M1', 'notice', 'deux.pdf', v_a || '/equipment-models/ia-deux.pdf', 'application/pdf', 'modele', v_ma, '{"id":"A"}') RETURNING id INTO v_notice;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE apporte_par_org = v_c) THEN RAISE EXCEPTION '(e) relevé en file sans module'; END IF;
  SELECT d.couche INTO v_couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_notice;
  IF v_couche IS DISTINCT FROM 'commune' THEN RAISE EXCEPTION '(e) relevé avec module : couche %', v_couche; END IF;

  -- (f) rattrapage : rien tant que le module est fermé ; à l'ouverture, repris à l'ENTREPRISE, jamais en commun
  PERFORM public.rag_rattraper_sources(5000);
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE apporte_par_org IN (v_b, v_c)) THEN RAISE EXCEPTION '(f) rattrapé sans module'; END IF;
  UPDATE core.organizations SET settings = '{"modules":{"ia_service":true}}' WHERE id = v_b;
  PERFORM public.rag_rattraper_sources(5000);
  SELECT d.couche INTO v_couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_id;
  IF v_couche IS DISTINCT FROM 'entreprise' THEN RAISE EXCEPTION '(f) document non contrôlé repris en couche %', v_couche; END IF;

  -- (g) module fermé pendant l'attente : rangé « autre » sans être rendu à l'edge
  UPDATE core.organizations SET settings = '{"modules":{"ia_service":false}}' WHERE id = v_a;
  IF EXISTS (SELECT 1 FROM public.equipment_documents_a_classer(10) x WHERE x.org_id = v_a) THEN RAISE EXCEPTION '(g) document rendu au classement sans module'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.equipment_documents WHERE org_id = v_a AND document_type = 'a_classer') THEN RAISE EXCEPTION '(g) document resté à classer'; END IF;

  -- (h) une seule tâche, avec la garde
  SELECT count(*) INTO v_n FROM cron.job WHERE jobname = 'documents-ingestion' AND command LIKE '%module_ia_ouvert(ed.org_id)%';
  IF v_n <> 1 OR (SELECT count(*) FROM cron.job WHERE jobname = 'documents-ingestion') <> 1 THEN RAISE EXCEPTION '(h) tâche documents-ingestion inattendue'; END IF;
  RAISE NOTICE 'assert-ia-reservee-au-module : OK';
END $$;

-- (i) dépôt par un utilisateur (rôle authenticated) : la garde interne ne bloque pas l'insertion
DO $$
DECLARE v_admin uuid; v_org uuid; v_type text; v_m jsonb;
BEGIN
  SELECT om.user_id, om.org_id INTO v_admin, v_org FROM core.organization_members om
  WHERE om.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' AND om.role = 'org_admin' LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION '(i) fixture : pas d''administrateur'; END IF;
  UPDATE core.organizations SET settings = jsonb_set(COALESCE(settings, '{}'), '{modules}', '{"ia_service":false}') WHERE id = v_org;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope, uploaded_by)
  VALUES (v_org, 'MARQUE IA', 'M9', 'a_classer', 'x.pdf', v_org || '/equipment-models/ia-x.pdf', 'application/pdf', 'modele', v_admin)
  RETURNING document_type, classement INTO v_type, v_m;
  RESET ROLE;
  IF v_type <> 'autre' OR v_m ->> 'raison_code' IS DISTINCT FROM 'module_ferme' THEN RAISE EXCEPTION '(i) dépôt utilisateur : % / %', v_type, v_m; END IF;
  RAISE NOTICE 'assert-ia-reservee-au-module (i) : OK';
END $$;
ROLLBACK;
