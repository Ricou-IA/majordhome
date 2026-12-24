-- assert-documentation-entretiens-et-ia.sql — vérifie 20270106_1_documentation_entretiens_et_option_ia.sql : la
-- documentation d'appareil demande l'option IA ET le module Entretiens.
-- Chaîne : celle de assert-ia-reservee-au-module.sql, puis 20270106_1. (assert-ia-reservee-au-module.sql fige l'état
-- d'avant : il ne se joue plus après cette migration.) Fixtures annulées (ROLLBACK).
BEGIN;
DO $$
DECLARE
  v_deux uuid; v_ia uuid; v_ent uuid; v_texte uuid; v_doc record; v_id uuid; v_n int; v_couche text;
BEGIN
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT DOC DEUX', '{"modules":{"ia_service":true,"entretiens":true}}') RETURNING id INTO v_deux;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT DOC IA', '{"modules":{"ia_service":true}}') RETURNING id INTO v_ia;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT DOC ENT', '{"modules":{"entretiens":true}}') RETURNING id INTO v_ent;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT DOC TEXTE', '{"modules":{"ia_service":true,"entretiens":"true"}}') RETURNING id INTO v_texte;

  -- (a) il faut les deux, en booléens JSON
  IF majordhome.module_ia_ouvert(v_deux) IS NOT TRUE THEN RAISE EXCEPTION '(a) Entretiens et option IA lus fermés'; END IF;
  IF majordhome.module_ia_ouvert(v_ia) IS NOT FALSE THEN RAISE EXCEPTION '(a) option IA seule lue ouverte'; END IF;
  IF majordhome.module_ia_ouvert(v_ent) IS NOT FALSE THEN RAISE EXCEPTION '(a) Entretiens seul lu ouvert'; END IF;
  IF majordhome.module_ia_ouvert(v_texte) IS NOT FALSE OR majordhome.module_ia_ouvert(NULL) IS NOT FALSE
     OR majordhome.module_ia_ouvert(gen_random_uuid()) IS NOT FALSE THEN
    RAISE EXCEPTION '(a) texte, NULL ou organisation inconnue lu ouvert';
  END IF;

  -- (b) droits inchangés
  IF has_function_privilege('authenticated', 'majordhome.module_ia_ouvert(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'majordhome.module_ia_ouvert(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'majordhome.module_ia_ouvert(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '(b) droits inattendus sur module_ia_ouvert';
  END IF;

  INSERT INTO storage.objects (bucket_id, name, metadata)
  SELECT 'product-documents', o || '/equipment-models/doc.pdf', jsonb_build_object('eTag', '"' || replace(o::text, '-', '') || '"')
  FROM unnest(ARRAY[v_deux, v_ia]) o;

  -- (c) les deux ouverts : le PDF attend son classement ; option IA seule : « autre », marqué, hors file
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_deux, 'MARQUE DOC', 'M1', 'autre', 'doc.pdf', v_deux || '/equipment-models/doc.pdf', 'application/pdf', 'modele') RETURNING * INTO v_doc;
  IF v_doc.document_type <> 'a_classer' THEN RAISE EXCEPTION '(c) dépôt avec les deux : %', v_doc.document_type; END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_ia, 'MARQUE DOC', 'M1', 'a_classer', 'doc.pdf', v_ia || '/equipment-models/doc.pdf', 'application/pdf', 'modele') RETURNING * INTO v_doc;
  v_id := v_doc.id;
  IF v_doc.document_type <> 'autre' OR v_doc.classement ->> 'raison_code' IS DISTINCT FROM 'module_ferme' THEN
    RAISE EXCEPTION '(c) dépôt avec l''option IA seule : % / %', v_doc.document_type, v_doc.classement;
  END IF;
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_id;
  PERFORM public.rag_rattraper_sources(5000);
  SELECT count(*) INTO v_n FROM majordhome.rag_documents WHERE apporte_par_org = v_ia;
  IF v_n <> 0 THEN RAISE EXCEPTION '(c) % document(s) en file sans Entretiens', v_n; END IF;

  -- (d) Entretiens ouvert ensuite : repris, à l'entreprise seulement (jamais contrôlé)
  UPDATE core.organizations SET settings = '{"modules":{"ia_service":true,"entretiens":true}}' WHERE id = v_ia;
  PERFORM public.rag_rattraper_sources(5000);
  SELECT d.couche INTO v_couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_id;
  IF v_couche IS DISTINCT FROM 'entreprise' THEN RAISE EXCEPTION '(d) document repris en couche %', v_couche; END IF;

  RAISE NOTICE 'assert-documentation-entretiens-et-ia : OK';
END $$;
ROLLBACK;
