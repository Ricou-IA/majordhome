-- Essai annulé de 20261203_1, _2 et _3 en production. Tout ce qui suit s'exécute dans la transaction des migrations
-- et se termine par une exception : RIEN n'est conservé (ni migrations, ni lignes d'essai, ni tâche planifiée).
-- Ce que l'essai prouve et que le harnais local ne peut pas : droits réels par colonne, déclencheur de clés de la
-- production (equipment_documents_set_keys), accès par ligne réels, lecture de la bibliothèque sur les vraies données.
-- Aucune écriture dans storage.objects. Les lignes d'essai portent la marque « ESSAI1203 ».
DO $essai$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_admin uuid; v_tech uuid; v_eq uuid; v_client uuid;
  v_app uuid; v_mod uuid; v_bloque uuid; v_doc record; v_releve uuid; v_attente uuid;
  v_n int; v_n2 int; v_txt text; ok boolean; r jsonb; v_x jsonb;
  v_avant_types jsonb; v_t0 timestamptz; v_ms int; v_docs int; v_partages int; v_modeles int;
  v_marque text; v_modele text;
BEGIN
  -- ── Structure et droits réels ───────────────────────────────────────────────────────────────────────────────
  IF (SELECT count(*) FROM majordhome.app_role_permissions WHERE resource = 'documents') <> 6 THEN RAISE EXCEPTION 'essai : défauts du droit documents'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'equipment_documents') <> 4
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'equipment_documents'
           AND policyname IN ('equipment_documents_insert_role_can', 'equipment_documents_update_role_can') AND with_check LIKE '%deposer_large%') <> 2 THEN
    RAISE EXCEPTION 'essai : règles d''accès de equipment_documents (% règles)', (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'equipment_documents');
  END IF;
  IF has_table_privilege('authenticated', 'majordhome.equipment_documents', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.majordhome_equipment_documents', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'majordhome.equipment_documents', 'document_type', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'public.majordhome_equipment_documents', 'document_type', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'public.majordhome_equipment_documents', 'label', 'UPDATE')
     OR has_column_privilege('authenticated', 'majordhome.equipment_documents', 'classement', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.majordhome_equipment_documents', 'classement', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.majordhome_equipment_documents', 'scope', 'UPDATE') THEN
    RAISE EXCEPTION 'essai : droits de modification par colonne (table ou miroir)';
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['majordhome_equipment_documents', 'majordhome_equipment_model_documents'] LOOP
    IF (SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = v_txt ORDER BY ordinal_position DESC LIMIT 1) <> 'classement'
       OR NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = ('public.' || v_txt)::regclass AND c.reloptions @> ARRAY['security_invoker=true'])
       OR has_table_privilege('anon', 'public.' || v_txt, 'SELECT')
       OR NOT has_table_privilege('authenticated', 'public.' || v_txt, 'SELECT')
       OR NOT has_column_privilege('authenticated', 'public.' || v_txt, 'classement', 'SELECT') THEN
      RAISE EXCEPTION 'essai : vue %', v_txt;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_equipment_documents', 'INSERT')
     OR NOT has_table_privilege('authenticated', 'public.majordhome_equipment_documents', 'DELETE') THEN
    RAISE EXCEPTION 'essai : le miroir a perdu INSERT ou DELETE pour authenticated';
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['public.equipment_documents_a_classer(int)', 'public.equipment_document_classer(uuid, text, jsonb)',
                               'public.equipment_document_classement_rate(uuid, text)', 'public.bibliotheque_admin_lister()',
                               'public.bibliotheque_admin_agir(uuid, text, text)', 'public.rag_rattraper_sources(int)'] LOOP
    IF has_function_privilege('anon', v_txt, 'EXECUTE') OR has_function_privilege('authenticated', v_txt, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_txt, 'EXECUTE') THEN
      RAISE EXCEPTION 'essai : droits de %', v_txt;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.bibliotheque_lire(uuid)', 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.bibliotheque_lire(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'essai : droits de bibliotheque_lire';
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'majordhome.bibliotheque_journal', v_txt) OR has_table_privilege('authenticated', 'majordhome.bibliotheque_journal', v_txt) THEN
      RAISE EXCEPTION 'essai : journal ouvert (%)', v_txt;
    END IF;
  END LOOP;
  SELECT count(*), max(command) INTO v_n, v_txt FROM cron.job WHERE jobname = 'documents-ingestion' AND schedule = '* * * * *' AND active;
  IF v_n <> 1 OR position('ed.document_type = ''a_classer''' IN v_txt) = 0 THEN RAISE EXCEPTION 'essai : tâche planifiée (% tâche)', v_n; END IF;
  -- déclencheurs : les trois du RAG et celui des clés sont toujours là, les deux nouveaux aussi
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'majordhome.equipment_documents'::regclass AND NOT tgisinternal
        AND tgname IN ('equipment_documents_set_keys', 'trg_rag_sur_equipment_document', 'trg_rag_maj_equipment_document',
                       'trg_rag_retrait_equipment_document', 'equipment_documents_type_au_depot', 'equipment_documents_garde_type')) <> 6 THEN
    RAISE EXCEPTION 'essai : déclencheurs de equipment_documents';
  END IF;

  -- ── Les lignes relevées chez le fabricant ne bougent pas ────────────────────────────────────────────────────
  SELECT count(*), count(*) FILTER (WHERE source IS NULL AND equipment_model_id IS NULL) INTO v_n, v_n2 FROM majordhome.equipment_documents;
  IF EXISTS (SELECT 1 FROM majordhome.equipment_documents WHERE document_type = 'a_classer' OR classement IS NOT NULL) THEN
    RAISE EXCEPTION 'essai : une ligne existante a été reclassée par la migration';
  END IF;
  SELECT jsonb_object_agg(document_type, n) INTO v_avant_types FROM (SELECT document_type, count(*) n FROM majordhome.equipment_documents GROUP BY 1) x;

  -- ── Personnes et appareil de l'essai ────────────────────────────────────────────────────────────────────────
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_admin FROM core.organization_members om WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role NOT IN ('org_admin', 'team_leader')
    AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  LIMIT 1;
  SELECT e.id, c.id INTO v_eq, v_client FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer
  WHERE majordhome.equipment_model_key(e.brand) IS NOT NULL AND majordhome.equipment_model_key(e.model) IS NOT NULL LIMIT 1;
  SELECT e.brand, e.model INTO v_marque, v_modele FROM majordhome.equipments e WHERE e.id = v_eq;
  IF v_org2 IS NULL OR v_admin IS NULL OR v_tech IS NULL OR v_eq IS NULL THEN
    RAISE EXCEPTION 'essai : personnes ou appareil introuvables (org2 %, admin %, technicien %, appareil %)', v_org2 IS NOT NULL, v_admin IS NOT NULL, v_tech IS NOT NULL, v_eq IS NOT NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer AND (resource = 'documents' OR (resource = 'clients' AND action = 'edit' AND role = 'technicien'))) THEN
    RAISE EXCEPTION 'essai : Mayer a une surcharge sur documents ou clients.edit, les verdicts attendus ne sont plus les défauts';
  END IF;

  -- ── Technicien : « cet appareil » oui, modèle non ; le type envoyé est ignoré ───────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  SET LOCAL ROLE authenticated;
  IF majordhome.role_can(v_mayer, 'documents', 'deposer_large') IS NOT FALSE OR majordhome.role_can(v_mayer, 'documents', 'view') IS NOT TRUE THEN
    RESET ROLE; RAISE EXCEPTION 'essai : droits du technicien sur documents';
  END IF;
  INSERT INTO public.majordhome_equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id, uploaded_by, classement)
  VALUES (v_mayer, v_marque, v_modele, 'notice', 'ESSAI1203 appareil', 'essai.pdf', v_mayer || '/equipments/' || v_eq || '/essai1203-app.pdf', 'application/pdf', 'appareil', v_eq, v_tech, '{"forge":true}'::jsonb)
  RETURNING id INTO v_app;
  ok := false;
  BEGIN
    INSERT INTO public.majordhome_equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, uploaded_by)
    VALUES (v_mayer, v_marque, v_modele, 'notice', 'ESSAI1203 modèle technicien', 'essai.pdf', v_mayer || '/equipment-models/essai1203-tech.pdf', 'application/pdf', 'modele', v_tech);
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF v_app IS NULL THEN RAISE EXCEPTION 'essai : le technicien n''a pas pu déposer pour un appareil'; END IF;
  IF NOT ok THEN RAISE EXCEPTION 'essai : le technicien a déposé pour un modèle'; END IF;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_app;
  IF v_doc.document_type <> 'a_classer' OR v_doc.classement IS NOT NULL THEN RAISE EXCEPTION 'essai : dépôt d''appareil né % / %', v_doc.document_type, v_doc.classement; END IF;

  -- ── Administrateur : dépôt pour un modèle, à classer, clés posées par le déclencheur de la production ────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.majordhome_equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, uploaded_by)
  VALUES (v_mayer, v_marque, v_modele, 'notice', 'ESSAI1203 modèle', 'essai.pdf', v_mayer || '/equipment-models/essai1203-mod.pdf', 'application/pdf', 'modele', v_admin)
  RETURNING id INTO v_mod;
  INSERT INTO public.majordhome_equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, uploaded_by)
  VALUES (v_mayer, v_marque, v_modele, 'notice', 'ESSAI1203 devis', 'devis.pdf', v_mayer || '/equipment-models/essai1203-devis.pdf', 'application/pdf', 'modele', v_admin)
  RETURNING id INTO v_bloque;
  -- la lecture par la vue rend la colonne
  IF (SELECT count(*) FROM public.majordhome_equipment_documents WHERE id IN (v_app, v_mod, v_bloque) AND document_type = 'a_classer' AND classement IS NULL) <> 3 THEN
    RESET ROLE; RAISE EXCEPTION 'essai : les dépôts ne se lisent pas « à classer » par la vue';
  END IF;
  RESET ROLE;
  SELECT * INTO v_doc FROM majordhome.equipment_documents WHERE id = v_mod;
  IF v_doc.brand_key IS NULL OR v_doc.model_key IS NULL OR v_doc.scope <> 'modele' THEN RAISE EXCEPTION 'essai : clés du dépôt de modèle non posées'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_id IN (v_app, v_mod, v_bloque)) THEN RAISE EXCEPTION 'essai : un document à classer est en file'; END IF;

  -- ── Liste, classement, partage bloqué (RPC du serveur, à travers les déclencheurs réels) ────────────────────
  SELECT count(*) INTO v_n FROM public.equipment_documents_a_classer(10) x WHERE x.id IN (v_app, v_mod, v_bloque);
  IF v_n <> 3 OR (SELECT classement ->> 'prises' FROM majordhome.equipment_documents WHERE id = v_mod) <> '1' THEN
    RAISE EXCEPTION 'essai : liste des documents à classer (% des 3 rendus)', v_n;
  END IF;
  IF public.equipment_document_classer(v_mod, 'notice', '{"type_lu":"notice","donnees_client":false,"raison":"essai","modele":"essai"}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_app, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_bloque, 'autre', '{"type_lu":"autre","donnees_client":true,"raison_code":"donnees_client","partage_bloque":true}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION 'essai : classement refusé';
  END IF;
  IF (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_mod) IS DISTINCT FROM 'commune'
     OR (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_app) IS DISTINCT FROM 'dossier'
     OR (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_bloque) IS DISTINCT FROM 'entreprise' THEN
    RAISE EXCEPTION 'essai : couches après classement (modèle %, appareil %, bloqué %)',
      (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_mod),
      (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_app),
      (SELECT d.couche FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id WHERE s.source_id = v_bloque);
  END IF;
  IF public.equipment_document_classer(v_mod, 'procedure', '{}'::jsonb) IS NOT FALSE THEN RAISE EXCEPTION 'essai : un document classé a été reclassé'; END IF;
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN UPDATE public.majordhome_equipment_documents SET document_type = 'notice' WHERE id = v_bloque; EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'partage_bloque'); END;
  IF NOT ok THEN RESET ROLE; RAISE EXCEPTION 'essai : un partage bloqué a été rouvert depuis l''écran'; END IF;
  ok := false;
  BEGIN UPDATE public.majordhome_equipment_documents SET document_type = 'a_classer' WHERE id = v_mod; EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'type_reserve'); END;
  IF NOT ok THEN RESET ROLE; RAISE EXCEPTION 'essai : « à classer » posé depuis l''écran'; END IF;
  UPDATE public.majordhome_equipment_documents SET document_type = 'fiche_technique' WHERE id = v_mod;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  IF v_n <> 1 THEN RAISE EXCEPTION 'essai : l''administrateur n''a pas pu changer le type (% ligne)', v_n; END IF;
  -- le technicien ne modifie pas le document de modèle
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.majordhome_equipment_documents SET document_type = 'autre' WHERE id = v_mod;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN RESET ROLE; RAISE EXCEPTION 'essai : le technicien a modifié un document de modèle'; END IF;

  -- ── Bibliothèque : lecture réelle par le technicien ─────────────────────────────────────────────────────────
  v_t0 := clock_timestamp();
  r := public.bibliotheque_lire(v_mayer);
  v_ms := round(extract(epoch FROM clock_timestamp() - v_t0) * 1000);
  ok := false;
  BEGIN PERFORM public.bibliotheque_lire(v_org2); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION 'essai : un membre de Mayer lit la bibliothèque d''une autre entreprise'; END IF;
  v_docs := jsonb_array_length(r -> 'documents');
  v_modeles := jsonb_array_length(r -> 'modeles');
  SELECT count(*) INTO v_partages FROM jsonb_array_elements(r -> 'documents') d WHERE (d ->> 'partage')::boolean;
  IF v_partages <> (SELECT count(*) FROM majordhome.rag_documents WHERE couche = 'commune') THEN
    RAISE EXCEPTION 'essai : documents partagés rendus (%) ≠ couche commune (%)', v_partages, (SELECT count(*) FROM majordhome.rag_documents WHERE couche = 'commune');
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['apporte_par', 'erreur', 'cout_usd', '"org_id"', 'source_path', 'empreinte', v_org2::text] LOOP
    IF position(v_txt IN r::text) > 0 THEN RAISE EXCEPTION 'essai : la bibliothèque rend « % »', v_txt; END IF;
  END LOOP;
  IF r::text LIKE '%' || v_app::text || '%' OR r::text LIKE '%essai1203-app%' THEN RAISE EXCEPTION 'essai : un document d''appareil est dans la bibliothèque'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_bloque::text AND (d ->> 'partage')::boolean IS FALSE AND d ->> 'etat' = 'non_indexe') THEN
    RAISE EXCEPTION 'essai : le document de l''entreprise n''est pas rendu « non indexé »';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'documents') d GROUP BY d ->> 'id' HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'modeles') m GROUP BY m ->> 'id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'essai : un document ou un modèle est rendu deux fois';
  END IF;

  -- ── Administration ──────────────────────────────────────────────────────────────────────────────────────────
  v_x := public.bibliotheque_admin_lister();
  IF jsonb_array_length(v_x) <> (SELECT count(*) FROM majordhome.rag_documents WHERE couche = 'commune') THEN RAISE EXCEPTION 'essai : liste d''administration'; END IF;
  SELECT d.id INTO v_releve FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.origine = 'releve' LIMIT 1;
  SELECT d.id INTO v_attente FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.statut = 'en_attente' AND d.origine = 'releve' LIMIT 1;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_releve, 'retirer_partage', 'essai'); EXCEPTION WHEN raise_exception THEN ok := (SQLERRM = 'document_releve'); END;
  IF NOT ok THEN RAISE EXCEPTION 'essai : un document relevé a été retiré du partage'; END IF;
  IF v_attente IS NOT NULL THEN
    PERFORM public.bibliotheque_admin_agir(v_attente, 'preparer', 'essai');
    IF (SELECT priorite FROM majordhome.rag_documents WHERE id = v_attente) <> 3 OR (SELECT count(*) FROM majordhome.bibliotheque_journal) <> 1 THEN
      RAISE EXCEPTION 'essai : « préparer » ou son journal';
    END IF;
  END IF;

  -- ── Les lignes d'avant l'essai n'ont pas changé de type ─────────────────────────────────────────────────────
  IF (SELECT jsonb_object_agg(document_type, n) FROM (SELECT document_type, count(*) n FROM majordhome.equipment_documents
        WHERE id NOT IN (v_app, v_mod, v_bloque) GROUP BY 1) x) IS DISTINCT FROM v_avant_types THEN
    RAISE EXCEPTION 'essai : les types des lignes existantes ont changé';
  END IF;

  RAISE EXCEPTION 'ESSAI_OK trois migrations' USING DETAIL = format(
    'droits par colonne et vues conformes ; technicien : appareil seul ; type posé par la base ; classement, couches et partage bloqué à travers les déclencheurs réels ; bibliothèque lue en %s ms (%s documents dont %s partagés, %s modèles) ; administration ; %s lignes existantes intactes (%s dépôts à la main)',
    v_ms, v_docs, v_partages, v_modeles, (SELECT count(*) FROM majordhome.equipment_documents WHERE id NOT IN (v_app, v_mod, v_bloque)), v_n2);
END
$essai$;
