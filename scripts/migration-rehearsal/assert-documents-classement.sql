-- assert-documents-classement.sql — vérifie 20261203_2_documents_classement.sql.
-- Le type d'un dépôt à la main est posé par la base (PDF = « à classer », sinon « autre »), jamais par l'écran ; un
-- document à classer n'entre pas dans la file du RAG ; trois RPC du serveur listent, classent et comptent les essais ;
-- un document dont le partage est bloqué ne reprend pas un type de produit pour un modèle ou une marque.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2. Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées par le ROLLBACK.
BEGIN;
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid; v_eq uuid; v_client uuid; v_m uuid;
  v_pdf uuid; v_img uuid; v_rel uuid; v_app uuid; v_corrige uuid; v_bloque uuid; v_bloque_app uuid; v_rate uuid; v_vieux uuid;
  v_ids uuid[]; v_attendu uuid[]; v_recu uuid[]; v_recu2 uuid[];
  v_doc record; v_n int; v_txt text; ok boolean; i int;
BEGIN
  -- ── (a) structure ────────────────────────────────────────────────────────────────────────────────────────────
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'equipment_documents_document_type_check'
                           AND conrelid = 'majordhome.equipment_documents'::regclass)) NOT LIKE '%a_classer%' THEN
    RAISE EXCEPTION '(a) le contrôle du type n''accepte pas a_classer';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'equipment_documents'
                 AND column_name = 'classement' AND data_type = 'jsonb') THEN
    RAISE EXCEPTION '(a) colonne classement absente';
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['majordhome_equipment_documents', 'majordhome_equipment_model_documents'] LOOP
    IF (SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = v_txt
        ORDER BY ordinal_position DESC LIMIT 1) IS DISTINCT FROM 'classement' THEN
      RAISE EXCEPTION '(a) la vue % ne porte pas classement en dernière colonne', v_txt;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = ('public.' || v_txt)::regclass AND c.reloptions @> ARRAY['security_invoker=true']) THEN
      RAISE EXCEPTION '(a) la vue % n''est plus en security_invoker', v_txt;
    END IF;
    IF has_table_privilege('anon', 'public.' || v_txt, 'SELECT') THEN RAISE EXCEPTION '(a) anon lit la vue %', v_txt; END IF;
  END LOOP;
  IF has_column_privilege('authenticated', 'majordhome.equipment_documents', 'classement', 'UPDATE')
     OR has_table_privilege('authenticated', 'majordhome.equipment_documents', 'UPDATE') THEN
    RAISE EXCEPTION '(a) authenticated peut écrire classement';
  END IF;

  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_admin FROM core.organization_members om WHERE om.org_id = v_mayer AND om.role = 'org_admin' LIMIT 1;
  SELECT e.id, c.id INTO v_eq, v_client FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer LIMIT 1;
  IF v_admin IS NULL OR v_eq IS NULL THEN RAISE EXCEPTION 'fixture : il faut un org_admin et un équipement de Mayer rattaché à un client'; END IF;
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipment-models/manuel/cls-pdf.pdf', '{"eTag":"\"clspdf\""}'),
    ('product-documents', v_mayer || '/equipments/' || v_eq || '/cls-app.PDF', '{"eTag":"\"clsapp\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/cls-corrige.pdf', '{"eTag":"\"clscorrige\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/cls-bloque.pdf', '{"eTag":"\"clsbloque\""}'),
    ('product-documents', v_mayer || '/equipments/' || v_eq || '/cls-bloque-app.pdf', '{"eTag":"\"clsbloqueapp\""}');

  -- ── (b) dépôt à la main : le type envoyé et un classement forgé sont ignorés ────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, classement)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'notice', 'Notice', 'n.pdf', v_mayer || '/equipment-models/manuel/cls-pdf.pdf', 'application/pdf', 'modele',
          '{"type_lu":"notice","partage_bloque":false}'::jsonb)
  RETURNING id INTO v_pdf;
  -- extension en majuscules, type MIME absent : toujours un PDF
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, scope, equipment_id)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'notice', 'Courrier', 'c.PDF', v_mayer || '/equipments/' || v_eq || '/cls-app.PDF', 'appareil', v_eq)
  RETURNING id INTO v_app;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, classement)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'notice', 'Photo', 'p.jpg', v_mayer || '/equipment-models/manuel/cls-img.jpg', 'image/jpeg', 'modele', '{"x":1}'::jsonb)
  RETURNING id INTO v_img;
  RESET ROLE;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_pdf;
  IF v_doc.document_type <> 'a_classer' OR v_doc.classement IS NOT NULL THEN
    RAISE EXCEPTION '(b) un PDF déposé à la main naît % (classement %), attendu a_classer sans classement', v_doc.document_type, v_doc.classement;
  END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_app;
  IF v_doc.document_type <> 'a_classer' THEN RAISE EXCEPTION '(b) un PDF (.PDF, sans type MIME) naît %', v_doc.document_type; END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_img;
  IF v_doc.document_type <> 'autre' OR v_doc.classement IS NOT NULL THEN
    RAISE EXCEPTION '(b) une image déposée à la main naît % (classement %), attendu autre sans classement', v_doc.document_type, v_doc.classement;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_id IN (v_pdf, v_app)) THEN
    RAISE EXCEPTION '(b) un document à classer est entré dans la file du RAG';
  END IF;
  -- le rattrapage ne le met pas en file non plus
  PERFORM public.rag_rattraper_sources(5000);
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_id IN (v_pdf, v_app)) THEN
    RAISE EXCEPTION '(b) le rattrapage a mis en file un document à classer';
  END IF;

  -- ── (c) une ligne relevée garde le type envoyé ──────────────────────────────────────────────────────────────
  -- brand_key posé à la main : le déclencheur de clés d'equipment_models n'est pas photographié
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'TestCls', majordhome.equipment_model_key('TestCls'), 'CLS1', 'CLSREF1', majordhome.equipment_model_key('CLSREF1'), 'POELE TEST CLS', 'TEST CLS')
  RETURNING id INTO v_m;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'TestCls', 'TEST CLS', 'notice', 'Notice relevée', 'r.pdf', v_mayer || '/equipment-models/site/doc-clsrel1.pdf', 'application/pdf', v_m, '{"id":"CLSR1"}'::jsonb, 'modele')
  RETURNING id INTO v_rel;
  IF (SELECT document_type FROM majordhome.equipment_documents WHERE id = v_rel) <> 'notice' THEN
    RAISE EXCEPTION '(c) une ligne relevée a changé de type à l''insertion';
  END IF;

  -- ── (d) classement par le serveur : le partage découle du type et de la portée ──────────────────────────────
  IF public.equipment_document_classer(v_pdf, 'notice', '{"type_lu":"notice","donnees_client":false,"raison":"Notice.","modele":"m","essais":2,"pris_le":"2026-01-01T00:00:00Z"}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION '(d) classement d''un document à classer refusé';
  END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_pdf;
  IF v_doc.document_type <> 'notice' OR v_doc.classement ->> 'type_lu' <> 'notice' OR v_doc.classement ? 'essais' OR v_doc.classement ? 'pris_le'
     OR v_doc.classement ->> 'classe_le' IS NULL THEN
    RAISE EXCEPTION '(d) document classé inattendu : % / %', v_doc.document_type, v_doc.classement;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_pdf AND d.couche = 'commune' AND d.org_id IS NULL AND d.origine = 'depot' AND d.priorite = 1) THEN
    RAISE EXCEPTION '(d) une notice de modèle classée n''est pas en couche commune';
  END IF;
  IF public.equipment_document_classer(v_app, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION '(d) classement du document d''appareil refusé'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_app AND d.couche = 'dossier' AND d.client_id = v_client) THEN
    RAISE EXCEPTION '(d) une notice d''appareil classée n''est pas au dossier du client';
  END IF;
  -- un second appel n'écrit plus rien
  IF public.equipment_document_classer(v_pdf, 'procedure', '{}'::jsonb) IS NOT FALSE THEN RAISE EXCEPTION '(d) un document déjà classé a été reclassé'; END IF;
  -- type hors liste, classement qui n'est pas un objet
  ok := false;
  BEGIN PERFORM public.equipment_document_classer(v_pdf, 'a_classer', '{}'::jsonb); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(d) type a_classer accepté par le classement'; END IF;
  ok := false;
  BEGIN PERFORM public.equipment_document_classer(v_pdf, 'devis', '{}'::jsonb); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(d) type inconnu accepté par le classement'; END IF;
  ok := false;
  BEGIN PERFORM public.equipment_document_classer(v_pdf, 'notice', '[1]'::jsonb); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(d) classement non objet accepté'; END IF;

  -- ── (e) type corrigé à la main pendant que l'IA répond : le serveur n'écrase rien ───────────────────────────
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Fiche', 'f.pdf', v_mayer || '/equipment-models/manuel/cls-corrige.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_corrige;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  UPDATE majordhome.equipment_documents SET document_type = 'fiche_technique' WHERE id = v_corrige;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  IF v_n <> 1 THEN RAISE EXCEPTION '(e) l''administrateur n''a pas pu corriger le type (% ligne)', v_n; END IF;
  IF public.equipment_document_classer(v_corrige, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT FALSE THEN
    RAISE EXCEPTION '(e) le serveur a écrasé un type corrigé à la main';
  END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_corrige;
  IF v_doc.document_type <> 'fiche_technique' OR v_doc.classement IS NOT NULL THEN
    RAISE EXCEPTION '(e) type ou classement modifié après correction : % / %', v_doc.document_type, v_doc.classement;
  END IF;

  -- ── (f) partage bloqué ──────────────────────────────────────────────────────────────────────────────────────
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Devis', 'd.pdf', v_mayer || '/equipment-models/manuel/cls-bloque.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_bloque;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Devis', 'd2.pdf', v_mayer || '/equipments/' || v_eq || '/cls-bloque-app.pdf', 'application/pdf', 'appareil', v_eq)
  RETURNING id INTO v_bloque_app;
  ok := false;
  BEGIN PERFORM public.equipment_document_classer(v_bloque, 'notice', '{"partage_bloque":true}'::jsonb); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(f) un partage bloqué a été classé « notice »'; END IF;
  IF public.equipment_document_classer(v_bloque, 'autre', '{"type_lu":"notice","donnees_client":true,"raison_code":"donnees_client","partage_bloque":true}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_bloque_app, 'autre', '{"raison_code":"donnees_client","partage_bloque":true}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION '(f) classement « autre » avec partage bloqué refusé';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
             WHERE s.source_id = v_bloque AND d.couche = 'commune') THEN
    RAISE EXCEPTION '(f) un document à partage bloqué est en couche commune';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  ok := false;
  BEGIN
    UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_bloque;
  EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'partage_bloque'); END;
  IF NOT ok THEN RESET ROLE; RAISE EXCEPTION '(f) un document à partage bloqué a repris un type de produit pour un modèle'; END IF;
  -- « autre » → « autre » ou un type non partagé : rien à bloquer ; pour un appareil, le type de produit passe
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_bloque_app;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  IF v_n <> 1 THEN RAISE EXCEPTION '(f) document bloqué de portée « appareil » : changement de type = % ligne', v_n; END IF;
  -- le serveur non plus ne rouvre pas le partage
  ok := false;
  BEGIN
    UPDATE majordhome.equipment_documents SET document_type = 'procedure' WHERE id = v_bloque;
  EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'partage_bloque'); END;
  IF NOT ok THEN RAISE EXCEPTION '(f) le serveur a rouvert un partage bloqué'; END IF;
  IF (SELECT document_type FROM majordhome.equipment_documents WHERE id = v_bloque) <> 'autre' THEN RAISE EXCEPTION '(f) le document bloqué a changé de type'; END IF;

  -- ── (g) « à classer » ne se pose pas depuis l'écran ─────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  ok := false;
  BEGIN
    UPDATE majordhome.equipment_documents SET document_type = 'a_classer' WHERE id = v_corrige;
  EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'type_reserve'); END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(g) le type a_classer a été posé depuis l''écran'; END IF;

  -- ── (h) essais ratés : trois, ou 24 heures ──────────────────────────────────────────────────────────────────
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Raté', 'x.pdf', v_mayer || '/equipment-models/manuel/cls-rate.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_rate;
  -- l'appel et la relecture sont deux instructions : dans une seule, la relecture ne verrait pas l'écriture de l'appel
  v_txt := public.equipment_document_classement_rate(v_rate, 'ia_indisponible');
  IF v_txt IS DISTINCT FROM 'a_classer' OR (SELECT classement ->> 'essais' FROM majordhome.equipment_documents WHERE id = v_rate) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION '(h) premier essai raté inattendu (%)', v_txt;
  END IF;
  v_txt := public.equipment_document_classement_rate(v_rate, 'reponse_invalide');
  IF v_txt IS DISTINCT FROM 'a_classer' OR (SELECT classement ->> 'essais' FROM majordhome.equipment_documents WHERE id = v_rate) IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION '(h) deuxième essai raté inattendu (%)', v_txt;
  END IF;
  v_txt := public.equipment_document_classement_rate(v_rate, 'reponse_invalide');
  IF v_txt IS DISTINCT FROM 'autre' THEN RAISE EXCEPTION '(h) le troisième essai raté ne classe pas « autre » (%)', v_txt; END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_rate;
  IF v_doc.document_type <> 'autre' OR v_doc.classement ->> 'raison_code' <> 'non_classe' OR v_doc.classement ->> 'dernier_code' <> 'reponse_invalide'
     OR v_doc.classement ? 'partage_bloque' THEN
    RAISE EXCEPTION '(h) document non classé inattendu : % / %', v_doc.document_type, v_doc.classement;
  END IF;
  -- sans effet sur un document qui n'est plus à classer ; inconnu = NULL
  IF public.equipment_document_classement_rate(v_rate, 'x') IS DISTINCT FROM 'autre' OR public.equipment_document_classement_rate(gen_random_uuid(), 'x') IS NOT NULL THEN
    RAISE EXCEPTION '(h) essai raté sur un document classé ou inconnu';
  END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, created_at)
  VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Vieux', 'v.pdf', v_mayer || '/equipment-models/manuel/cls-vieux.pdf', 'application/pdf', 'modele', now() - interval '25 hours')
  RETURNING id INTO v_vieux;
  IF public.equipment_document_classement_rate(v_vieux, 'stockage_indisponible') IS DISTINCT FROM 'autre' THEN
    RAISE EXCEPTION '(h) un document à classer depuis plus de 24 heures n''est pas classé « autre » au premier essai raté';
  END IF;

  -- ── (i) liste des documents à classer : les plus anciens, dix au plus, pris pour trois minutes ──────────────
  v_ids := ARRAY[]::uuid[];
  FOR i IN 1..12 LOOP
    INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, created_at)
    VALUES (v_mayer, 'TestCls', 'Modele Un', 'autre', 'Lot ' || i, 'l.pdf', v_mayer || '/equipment-models/manuel/cls-lot-' || i || '.pdf', 'application/pdf', 'modele',
            now() - make_interval(mins => 30 - i))
    RETURNING id INTO v_pdf;
    v_ids := v_ids || v_pdf;
  END LOOP;
  SELECT array_agg(x.id ORDER BY x.created_at, x.id) INTO v_attendu FROM (
    SELECT d.id, d.created_at FROM majordhome.equipment_documents d WHERE d.document_type = 'a_classer' ORDER BY d.created_at, d.id LIMIT 10) x;
  SELECT array_agg(r.id), count(*) FILTER (WHERE r.org_id = v_mayer AND r.storage_path LIKE '%/cls-lot-%' AND r.essais = 0)
    INTO v_recu, v_n FROM public.equipment_documents_a_classer(50) r;
  IF v_recu IS DISTINCT FROM v_attendu OR array_length(v_recu, 1) <> 10 OR v_n <> 10 THEN
    RAISE EXCEPTION '(i) liste à classer : reçu % (% conformes), attendu %', v_recu, v_n, v_attendu;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.equipment_documents d WHERE d.id = ANY (v_recu) AND d.classement ->> 'pris_le' IS NULL) THEN
    RAISE EXCEPTION '(i) un document rendu n''est pas marqué pris';
  END IF;
  SELECT array_agg(r.id) INTO v_recu2 FROM public.equipment_documents_a_classer(10) r;
  IF v_recu2 && v_recu OR array_length(v_recu2, 1) <> 2 THEN RAISE EXCEPTION '(i) second appel : % (les deux restants attendus)', v_recu2; END IF;
  IF (SELECT count(*) FROM public.equipment_documents_a_classer(10)) <> 0 THEN RAISE EXCEPTION '(i) troisième appel : des documents déjà pris sont rendus'; END IF;
  UPDATE majordhome.equipment_documents SET classement = classement || jsonb_build_object('pris_le', now() - interval '4 minutes', 'essais', 1) WHERE id = v_recu[1];
  SELECT array_agg(r.id), max(r.essais) INTO v_recu2, v_n FROM public.equipment_documents_a_classer(NULL) r;
  IF v_recu2 IS DISTINCT FROM ARRAY[v_recu[1]] OR v_n <> 1 THEN RAISE EXCEPTION '(i) un document pris depuis plus de trois minutes ne revient pas (% / essais %)', v_recu2, v_n; END IF;

  -- ── (i bis) un document pris sans jamais être rendu (edge coupée en plein traitement) ne reste pas à classer ───
  IF (SELECT classement ->> 'prises' FROM majordhome.equipment_documents WHERE id = v_recu[2]) IS DISTINCT FROM '1'
     OR (SELECT classement ->> 'prises' FROM majordhome.equipment_documents WHERE id = v_recu[1]) IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION '(i bis) chaque prise doit être comptée';
  END IF;
  -- pris trois fois, bail expiré, aucune issue : rangé « autre » avant la liste, et pas rendu
  UPDATE majordhome.equipment_documents SET classement = jsonb_build_object('prises', 3, 'pris_le', now() - interval '4 minutes') WHERE id = v_recu[2];
  -- pris trois fois mais bail en cours (un passage le traite peut-être) : laissé tranquille
  UPDATE majordhome.equipment_documents SET classement = jsonb_build_object('prises', 3, 'pris_le', now()) WHERE id = v_recu[3];
  -- vieux de plus de 24 heures : jamais pris ⇒ un essai lui est donné ; déjà pris une fois sans issue ⇒ rangé « autre »
  UPDATE majordhome.equipment_documents SET created_at = now() - interval '25 hours', classement = NULL WHERE id = v_recu[4];
  UPDATE majordhome.equipment_documents SET created_at = now() - interval '25 hours', classement = jsonb_build_object('prises', 1, 'pris_le', now() - interval '4 minutes') WHERE id = v_recu[5];
  SELECT array_agg(r.id) INTO v_recu2 FROM public.equipment_documents_a_classer(10) r;
  IF v_recu2 IS DISTINCT FROM ARRAY[v_recu[4]] THEN RAISE EXCEPTION '(i bis) liste après les sorties de secours : % (attendu le seul document jamais pris)', v_recu2; END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_recu[2];
  IF v_doc.document_type <> 'autre' OR v_doc.classement ->> 'raison_code' <> 'non_classe' OR v_doc.classement ->> 'dernier_code' <> 'prise_sans_issue' THEN
    RAISE EXCEPTION '(i bis) un document pris trois fois sans issue reste % / %', v_doc.document_type, v_doc.classement;
  END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_recu[5];
  IF v_doc.document_type <> 'autre' OR v_doc.classement ->> 'dernier_code' <> 'delai_depasse' THEN
    RAISE EXCEPTION '(i bis) un document de plus de 24 heures déjà pris sans issue reste % / %', v_doc.document_type, v_doc.classement;
  END IF;
  IF (SELECT document_type FROM majordhome.equipment_documents WHERE id = v_recu[3]) <> 'a_classer' THEN
    RAISE EXCEPTION '(i bis) un document dont la prise est en cours a été rangé';
  END IF;

  -- ── (j) cron ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT count(*), max(command) INTO v_n, v_txt FROM cron.job WHERE jobname = 'documents-ingestion' AND schedule = '* * * * *' AND active;
  IF v_n <> 1 OR position('ed.document_type = ''a_classer''' IN v_txt) = 0 OR position('ed.document_type <> ''a_classer''' IN v_txt) = 0
     OR position('rag_copies_a_purger' IN v_txt) = 0 OR position('"action":"traiter"' IN v_txt) = 0 THEN
    RAISE EXCEPTION '(j) commande du cron (% tâche) : %', v_n, v_txt;
  END IF;

  -- ── (k) droits ──────────────────────────────────────────────────────────────────────────────────────────────
  FOREACH v_txt IN ARRAY ARRAY['public.equipment_documents_a_classer(int)', 'public.equipment_document_classer(uuid, text, jsonb)',
                               'public.equipment_document_classement_rate(uuid, text)'] LOOP
    IF has_function_privilege('anon', v_txt, 'EXECUTE') OR has_function_privilege('authenticated', v_txt, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_txt, 'EXECUTE') THEN
      RAISE EXCEPTION '(k) droits de %', v_txt;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'majordhome.equipment_documents_type_au_depot()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.equipment_documents_garde_type()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_rattraper_sources(int)', 'EXECUTE') THEN
    RAISE EXCEPTION '(k) une fonction interne est exécutable par un utilisateur';
  END IF;

  RAISE NOTICE 'assert-documents-classement : OK (structure ; type posé au dépôt ; relevé intact ; classement et partage ; correction à la main gardée ; partage bloqué ; type réservé ; essais ; liste ; cron ; droits)';
END
$$;
ROLLBACK;
