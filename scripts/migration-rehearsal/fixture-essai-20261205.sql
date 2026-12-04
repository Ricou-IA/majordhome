-- fixture-essai-20261205.sql — HARNAIS SEULEMENT. Donne à la photo locale ce que scripts/documents/essai-20261205-questions.sql
-- trouve en production : un modèle chez Mayer et chez Cimaj, un document que seule Mayer rattache, un document rattaché
-- par les deux (même fichier relevé chez le fabricant, donc même document commun), un client de Mayer dont l'appareil
-- sert ces documents. À passer en --migration après 20261205_1, avant --assert scripts/documents/essai-20261205-questions.sql.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_cimaj uuid := '62cd2073-96e0-4300-adae-4c1bb8934546';
  v_bk text := majordhome.equipment_model_key('ESSAIQ');
  v_m uuid; v_mc uuid; v_proj uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id = v_cimaj) THEN
    RAISE EXCEPTION 'fixture : Cimaj absente de la photo';
  END IF;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'ESSAIQ', v_bk, 'EQ1', 'EQREF1', 'eqref1', 'POELE ESSAIQ', 'Essai Un') RETURNING id INTO v_m;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_cimaj, 'ESSAIQ', v_bk, 'EQ1', 'EQREF1', 'eqref1', 'POELE ESSAIQ', 'Essai Un') RETURNING id INTO v_mc;
  SELECT c.project_id INTO v_proj FROM majordhome.clients c WHERE c.org_id = v_mayer AND c.project_id IS NOT NULL ORDER BY c.id LIMIT 1;
  INSERT INTO majordhome.equipments (project_id, category, brand, model, equipment_model_id) VALUES (v_proj, 'autre', 'ESSAIQ', 'Essai Un', v_m);
  -- relevé chez Mayer seulement
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'ESSAIQ', v_bk, 'Essai Un', 'notice', 'Notice Mayer seule', 'a.pdf', v_mayer || '/equipment-models/site/doc-essaiqa.pdf', 'application/pdf', v_m, '{"id":"EQA"}'::jsonb, 'modele');
  -- même fichier relevé chez les deux entreprises
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'ESSAIQ', v_bk, 'Essai Un', 'fiche_technique', 'Fiche partagée', 'b.pdf', v_mayer || '/equipment-models/site/doc-essaiqb.pdf', 'application/pdf', v_m, '{"id":"EQB"}'::jsonb, 'modele');
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_cimaj, 'ESSAIQ', v_bk, 'Essai Un', 'fiche_technique', 'Fiche partagée', 'b.pdf', v_cimaj || '/equipment-models/site/doc-essaiqb.pdf', 'application/pdf', v_mc, '{"id":"EQB"}'::jsonb, 'modele');
  IF (SELECT count(DISTINCT s.rag_document_id) FROM majordhome.rag_sources s JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
      WHERE ed.brand = 'ESSAIQ') <> 2 THEN
    RAISE EXCEPTION 'fixture : deux documents communs attendus (un de Mayer seule, un partagé)';
  END IF;
END $$;
