-- assert-rag-portee-appareil.sql — vérifie 20261202_1_rag_portee_appareil_jamais_commune.sql (recette R403).
-- Un document de portée « appareil » va au dossier du client quel que soit son type ; la nature ne décide que pour le
-- modèle et la marque ; le rattrapage suit la même règle ; la garde de la migration refuse un état incohérent.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1. Fixtures supprimées.
-- FIGÉ sur 20261202_1 : après 20261203_2 un dépôt à la main naît « à classer » (hors file) ; la suite est couverte
-- par assert-documents-classement.sql.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_eq uuid;
  v_client uuid;
  v_type text;
  v_doc uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_rag uuid;
  v_marque_notice uuid;
  v_marque_autre uuid;
  v_n int;
BEGIN
  SELECT e.id, c.id INTO v_eq, v_client FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer LIMIT 1;
  IF v_eq IS NULL THEN RAISE EXCEPTION 'fixtures : aucun équipement de Mayer rattaché à un client'; END IF;

  -- ── (a) portée « appareil » : dossier du client, pour CHAQUE type (les types de produit compris) ─────────────
  FOREACH v_type IN ARRAY ARRAY['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'autre'] LOOP
    INSERT INTO storage.objects (bucket_id, name, metadata)
      VALUES ('product-documents', v_mayer || '/equipments/' || v_eq || '/r403-' || v_type || '.pdf', jsonb_build_object('eTag', '"r403' || replace(v_type, '_', '') || '"'));
    INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
      VALUES (v_mayer, 'ASSERT', 'Modèle 9', v_type, 'Courrier de M. DUPONT', 'courrier DUPONT.pdf',
              v_mayer || '/equipments/' || v_eq || '/r403-' || v_type || '.pdf', 'application/pdf', 'appareil', v_eq)
      RETURNING id INTO v_doc;
    v_ids := v_ids || v_doc;
    SELECT d.id INTO v_rag FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
      WHERE s.source_id = v_doc AND d.couche = 'dossier' AND d.org_id = v_mayer AND d.client_id = v_client
        AND d.empreinte = 'md5:r403' || replace(v_type, '_', '') AND d.origine = 'depot' AND d.statut = 'en_attente';
    IF v_rag IS NULL THEN
      RAISE EXCEPTION '(a) % déposé pour un appareil : attendu au dossier du client, trouvé %', v_type,
        (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_doc);
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.empreinte LIKE 'md5:r403%';
  IF v_n <> 0 THEN RAISE EXCEPTION '(a) % document(s) d''appareil en couche commune', v_n; END IF;
  -- le titre d'un document de dossier reste le libellé saisi : il n'est lu que par l'entreprise et sous le droit de voir les clients
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.empreinte LIKE 'md5:r403%' AND d.org_id IS NULL) THEN
    RAISE EXCEPTION '(a) un document d''appareil sans entreprise';
  END IF;

  -- ── (b) portées « marque » : la nature décide toujours (notice → commune, autre → entreprise) ──────────────────
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipment-models/manuel/r403-marque-notice.pdf', '{"eTag":"\"r403mn\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/r403-marque-autre.pdf', '{"eTag":"\"r403ma\""}');
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, document_type, label, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERT', 'assert', 'notice', 'Notice de la marque', 'n.pdf', v_mayer || '/equipment-models/manuel/r403-marque-notice.pdf', 'application/pdf', 'marque')
    RETURNING id INTO v_marque_notice;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, document_type, label, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERT', 'assert', 'autre', 'Note maison', 'm.pdf', v_mayer || '/equipment-models/manuel/r403-marque-autre.pdf', 'application/pdf', 'marque')
    RETURNING id INTO v_marque_autre;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_marque_notice AND d.couche = 'commune' AND d.org_id IS NULL AND d.client_id IS NULL AND d.priorite = 1) THEN
    RAISE EXCEPTION '(b) une notice déposée pour la marque va en couche commune, priorité 1';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_marque_autre AND d.couche = 'entreprise' AND d.org_id = v_mayer AND d.client_id IS NULL) THEN
    RAISE EXCEPTION '(b) un document « autre » déposé pour la marque reste à l''entreprise';
  END IF;

  -- ── (c) rattrapage : une notice d'appareil sans source est remise en file AU DOSSIER, jamais en commune ─────────
  DELETE FROM majordhome.rag_sources WHERE source_id = v_ids[1];
  PERFORM public.rag_rattraper_sources(5000);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_ids[1] AND d.couche = 'dossier' AND d.client_id = v_client) THEN
    RAISE EXCEPTION '(c) rattrapage : la notice d''appareil doit revenir au dossier du client';
  END IF;

  -- ── (d) la garde de la migration : aucun document de portée « appareil » en couche commune ────────────────────
  SELECT count(*) INTO v_n
  FROM majordhome.rag_sources s
  JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
  JOIN majordhome.rag_documents d ON d.id = s.rag_document_id
  WHERE s.source_type = 'equipment_document' AND ed.scope = 'appareil' AND d.couche = 'commune';
  IF v_n <> 0 THEN RAISE EXCEPTION '(d) % document(s) de portée « appareil » en couche commune', v_n; END IF;

  -- ── (e) droits : la mise en file reste fermée, le rattrapage réservé au serveur ───────────────────────────────
  IF has_function_privilege('anon', 'public.rag_rattraper_sources(int)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_rattraper_sources(int)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.rag_rattraper_sources(int)', 'EXECUTE') THEN
    RAISE EXCEPTION '(e) droits de rag_rattraper_sources';
  END IF;
  IF has_function_privilege('anon', 'majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int)', 'EXECUTE') THEN
    RAISE EXCEPTION '(e) la mise en file est exécutable par un utilisateur';
  END IF;

  -- ── Nettoyage ───────────────────────────────────────────────────────────────────────────────────────────────
  DELETE FROM majordhome.equipment_documents WHERE id = ANY (v_ids) OR id IN (v_marque_notice, v_marque_autre);
  DELETE FROM majordhome.rag_documents WHERE empreinte LIKE 'md5:r403%';
  DELETE FROM majordhome.rag_copies_a_purger WHERE storage_path LIKE 'md5_r403%';
  DELETE FROM storage.objects WHERE bucket_id = 'product-documents' AND name LIKE v_mayer || '/equip%' AND name LIKE '%r403-%';
  SELECT count(*) INTO v_n FROM majordhome.rag_documents d WHERE d.empreinte LIKE 'md5:r403%';
  IF v_n <> 0 THEN RAISE EXCEPTION 'nettoyage : % document(s) de fixture restent', v_n; END IF;

  RAISE NOTICE 'assert-rag-portee-appareil : OK (portée « appareil » jamais en couche commune, 5 types ; marque : la nature décide ; rattrapage ; garde ; droits)';
END
$$;
