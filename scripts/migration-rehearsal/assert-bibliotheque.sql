-- assert-bibliotheque.sql — vérifie 20261203_3_bibliotheque.sql.
-- `bibliotheque_lire` rend à un membre les documents partagés (couche commune) et ceux de son entreprise (portées
-- modèle et marque), leurs liens aux modèles et les modèles du référentiel ; elle ne dit jamais qui a apporté un
-- document partagé. Les gestes d'administration (préparer, relancer, retirer du partage) sont au serveur seul.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20261203_3. Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées.
BEGIN;
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_tech uuid; v_hors_user uuid; v_hors_org uuid;
  v_proj uuid; v_eq uuid; v_eq_client uuid;
  v_m1 uuid; v_m2 uuid; v_m_inst uuid; v_m_ref uuid;
  v_l_rel1 uuid; v_l_rel2 uuid; v_l_dep uuid; v_l_dep2 uuid; v_l_autre uuid; v_l_marque uuid; v_l_app uuid;
  v_l_ref uuid; v_l_double uuid;
  v_d_rel uuid; v_d_dep uuid; v_d_app uuid;
  v_bk text; v_mk text; v_modele_texte text;
  r jsonb; v_x jsonb; v_n int; v_txt text; ok boolean; v_journal int;
BEGIN
  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role NOT IN ('org_admin', 'team_leader')
    AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id = v_org2)
  LIMIT 1;
  SELECT e.id INTO v_eq_client FROM majordhome.equipments e JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer LIMIT 1;
  IF v_org2 IS NULL OR v_tech IS NULL OR v_eq_client IS NULL THEN
    RAISE EXCEPTION 'fixtures : seconde organisation %, technicien %, équipement %', v_org2, v_tech, v_eq_client;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer AND resource = 'documents') THEN
    RAISE EXCEPTION 'fixture : surcharge Mayer sur documents — les verdicts attendus ne sont plus les défauts';
  END IF;
  v_bk := majordhome.equipment_model_key('BIBLIO');
  v_mk := majordhome.equipment_model_key('Depot Un');
  v_modele_texte := 'texte:' || v_bk || '|' || v_mk;

  -- référentiel : deux modèles servis par le même document relevé, un modèle installé sans document
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'BIB1', 'BIBREF1', 'bibref1', 'POELE BIBLIO UN', 'Biblio Un') RETURNING id INTO v_m1;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'BIB2', 'BIBREF2', 'bibref2', 'POELE BIBLIO DEUX', '') RETURNING id INTO v_m2;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'BIB3', 'BIBREF3', 'bibref3', 'POELE BIBLIO INSTALLE', 'Biblio Installé') RETURNING id INTO v_m_inst;
  -- un modèle du référentiel installé, qu'un dépôt à la main nommera par son nom ; deux modèles de même nom (ambigus)
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, model_name_key)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'BIB4', 'BIBREF4', 'bibref4', 'POELE BIBLIO REF', 'Depot Ref', majordhome.equipment_model_key('Depot Ref')) RETURNING id INTO v_m_ref;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, model_name_key)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'BIB5', 'BIBREF5', 'bibref5', 'POELE BIBLIO DOUBLE A', 'Double', majordhome.equipment_model_key('Double')),
         (v_mayer, 'BIBLIO', v_bk, 'BIB6', 'BIBREF6', 'bibref6', 'POELE BIBLIO DOUBLE B', 'Double', majordhome.equipment_model_key('Double'));
  INSERT INTO core.projects (org_id, name, status) VALUES (v_mayer, 'TEST BIBLIO projet', 'active') RETURNING id INTO v_proj;
  INSERT INTO majordhome.equipments (project_id, category, brand, model, equipment_model_id)
  VALUES (v_proj, 'autre', 'BIBLIO', 'Biblio Installé', v_m_inst) RETURNING id INTO v_eq;
  INSERT INTO majordhome.equipments (project_id, category, brand, model, equipment_model_id)
  VALUES (v_proj, 'autre', 'BIBLIO', 'Biblio Installé', v_m_inst);

  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipment-models/manuel/bib-dep.pdf', '{"eTag":"\"bibdep\""}'),
    ('product-documents', v_org2 || '/equipment-models/manuel/bib-dep.pdf', '{"eTag":"\"bibdep\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/bib-autre.pdf', '{"eTag":"\"bibautre\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/bib-marque.pdf', '{"eTag":"\"bibmarque\""}'),
    ('product-documents', v_mayer || '/equipments/' || v_eq_client || '/bib-app.pdf', '{"eTag":"\"bibapp\""}');

  -- document relevé chez le fabricant, rattaché à deux modèles (même fichier, donc un seul document commun)
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'Biblio Un', 'notice', 'Notice relevée', 'r.pdf', v_mayer || '/equipment-models/site/doc-bibrel1.pdf', 'application/pdf', v_m1, '{"id":"BIBR1"}'::jsonb, 'modele')
  RETURNING id INTO v_l_rel1;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'Biblio Deux', 'notice', 'Notice relevée', 'r.pdf', v_mayer || '/equipment-models/site/doc-bibrel1.pdf', 'application/pdf', v_m2, '{"id":"BIBR2"}'::jsonb, 'modele')
  RETURNING id INTO v_l_rel2;
  SELECT s.rag_document_id INTO v_d_rel FROM majordhome.rag_sources s WHERE s.source_id = v_l_rel1;
  IF v_d_rel IS NULL OR (SELECT count(*) FROM majordhome.rag_sources s WHERE s.rag_document_id = v_d_rel) <> 2 THEN
    RAISE EXCEPTION 'fixture : le document relevé devrait être un document commun à deux sources';
  END IF;

  -- dépôts à la main (clés posées ici : le déclencheur de clés n'est pas photographié), classés par la RPC du serveur
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, model_key, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'Depot Un', v_mk, 'autre', 'Notice de M. DUPONT', 'n.pdf', v_mayer || '/equipment-models/manuel/bib-dep.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_l_dep;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, model_key, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_org2, 'BIBLIO', v_bk, 'Depot Un', v_mk, 'autre', 'Notice', 'n.pdf', v_org2 || '/equipment-models/manuel/bib-dep.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_l_dep2;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, model_key, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'Depot Un', v_mk, 'autre', 'Note maison', 'a.pdf', v_mayer || '/equipment-models/manuel/bib-autre.pdf', 'application/pdf', 'modele')
  RETURNING id INTO v_l_autre;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, document_type, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'autre', 'catalogue.pdf', v_mayer || '/equipment-models/manuel/bib-marque.pdf', 'application/pdf', 'marque')
  RETURNING id INTO v_l_marque; -- laissé à classer
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'autre', 'Courrier', 'c.pdf', v_mayer || '/equipments/' || v_eq_client || '/bib-app.pdf', 'application/pdf', 'appareil', v_eq_client)
  RETURNING id INTO v_l_app;
  -- dépôts à la main « Tous les <modèle> » dont le modèle saisi est celui d'un modèle du référentiel (images : « autre » d'emblée)
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, model_key, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'Biblio', v_bk, 'depot  REF', majordhome.equipment_model_key('Depot Ref'), 'autre', 'Photo du modèle', 'p.jpg', v_mayer || '/equipment-models/manuel/bib-ref.jpg', 'image/jpeg', 'modele')
  RETURNING id INTO v_l_ref;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, model_key, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'BIBLIO', v_bk, 'Double', majordhome.equipment_model_key('Double'), 'autre', 'Photo ambiguë', 'd.jpg', v_mayer || '/equipment-models/manuel/bib-double.jpg', 'image/jpeg', 'modele')
  RETURNING id INTO v_l_double;
  UPDATE majordhome.equipments SET equipment_model_id = v_m_ref WHERE id = v_eq;
  IF public.equipment_document_classer(v_l_dep, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_l_dep2, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_l_autre, 'autre', '{"type_lu":"autre"}'::jsonb) IS NOT TRUE
     OR public.equipment_document_classer(v_l_app, 'notice', '{"type_lu":"notice"}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION 'fixture : classement des dépôts refusé';
  END IF;
  SELECT s.rag_document_id INTO v_d_dep FROM majordhome.rag_sources s WHERE s.source_id = v_l_dep;
  SELECT s.rag_document_id INTO v_d_app FROM majordhome.rag_sources s WHERE s.source_id = v_l_app;
  IF v_d_dep IS NULL OR v_d_dep IS DISTINCT FROM (SELECT s.rag_document_id FROM majordhome.rag_sources s WHERE s.source_id = v_l_dep2)
     OR (SELECT couche FROM majordhome.rag_documents WHERE id = v_d_dep) <> 'commune' OR v_d_app IS NULL THEN
    RAISE EXCEPTION 'fixture : le même fichier déposé par deux entreprises devrait être un seul document commun';
  END IF;
  UPDATE majordhome.rag_documents SET storage_path = 'md5_bibdep.pdf' WHERE id = v_d_dep;

  -- ── (a) lecture par un membre : documents distincts, liens, modèles ─────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  r := public.bibliotheque_lire(v_mayer);
  RESET ROLE;
  IF jsonb_typeof(r -> 'documents') <> 'array' OR jsonb_typeof(r -> 'liens') <> 'array' OR jsonb_typeof(r -> 'modeles') <> 'array' THEN
    RAISE EXCEPTION '(a) forme du résultat : %', left(r::text, 300);
  END IF;
  SELECT count(*) INTO v_n FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_d_rel::text;
  IF v_n <> 1 THEN RAISE EXCEPTION '(a) le document relevé apparaît % fois dans les documents', v_n; END IF;
  SELECT d INTO v_x FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_d_rel::text;
  IF (v_x ->> 'partage')::boolean IS NOT TRUE OR v_x ->> 'origine' <> 'releve' OR v_x ->> 'type' <> 'notice' OR v_x ->> 'etat' <> 'en_attente'
     OR v_x ->> 'marque' <> 'BIBLIO' OR v_x ->> 'fichier' <> v_mayer || '/equipment-models/site/doc-bibrel1.pdf' OR v_x -> 'copie' <> 'null'::jsonb THEN
    RAISE EXCEPTION '(a) document relevé inattendu : %', v_x;
  END IF;
  SELECT count(*), count(*) FILTER (WHERE l ->> 'modele_id' IN (v_m1::text, v_m2::text) AND l ->> 'portee' = 'modele') INTO v_n, v_journal
  FROM jsonb_array_elements(r -> 'liens') l WHERE l ->> 'document_id' = v_d_rel::text;
  IF v_n <> 2 OR v_journal <> 2 THEN RAISE EXCEPTION '(a) liens du document relevé : % (dont % vers ses deux modèles)', v_n, v_journal; END IF;
  -- un dépôt à la main nommant un modèle du référentiel (unique) se range sous CE modèle, pas sous un modèle « texte »
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'liens') l WHERE l ->> 'document_id' = v_l_ref::text AND l ->> 'modele_id' = v_m_ref::text AND l ->> 'portee' = 'modele')
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'modeles') m WHERE m ->> 'id' = 'texte:' || v_bk || '|' || majordhome.equipment_model_key('Depot Ref')) THEN
    RAISE EXCEPTION '(a) le dépôt à la main n''est pas rattaché au modèle du référentiel de même nom';
  END IF;
  SELECT m INTO v_x FROM jsonb_array_elements(r -> 'modeles') m WHERE m ->> 'id' = v_m_ref::text;
  IF v_x IS NULL OR (v_x ->> 'installe')::boolean IS NOT TRUE OR v_x ->> 'nom' <> 'Depot Ref' THEN
    RAISE EXCEPTION '(a) le modèle du référentiel installé, servi par un dépôt, est absent ou inexact : %', v_x;
  END IF;
  -- deux modèles du référentiel portent ce nom : on ne devine pas, le dépôt reste sous le modèle saisi
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'liens') l WHERE l ->> 'document_id' = v_l_double::text
                 AND l ->> 'modele_id' = 'texte:' || v_bk || '|' || majordhome.equipment_model_key('Double')) THEN
    RAISE EXCEPTION '(a) un nom de modèle ambigu a été rattaché à un modèle du référentiel';
  END IF;
  SELECT m INTO v_x FROM jsonb_array_elements(r -> 'modeles') m WHERE m ->> 'id' = v_m_inst::text;
  IF v_x IS NULL OR (v_x ->> 'installe')::boolean IS NOT TRUE OR v_x ->> 'nom' <> 'Biblio Installé' OR v_x ->> 'marque' <> 'BIBLIO' THEN
    RAISE EXCEPTION '(a) le modèle installé sans document est absent ou inexact : %', v_x;
  END IF;
  SELECT m INTO v_x FROM jsonb_array_elements(r -> 'modeles') m WHERE m ->> 'id' = v_m2::text;
  IF v_x ->> 'nom' <> 'POELE BIBLIO DEUX' OR (v_x ->> 'installe')::boolean IS NOT FALSE THEN RAISE EXCEPTION '(a) modèle sans nom court : %', v_x; END IF;
  -- dépôt partagé : une fois, avec le fichier de l'entreprise et la copie commune, lié au modèle « texte »
  SELECT d INTO v_x FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_d_dep::text;
  IF v_x IS NULL OR (v_x ->> 'partage')::boolean IS NOT TRUE OR v_x ->> 'origine' <> 'depot' OR v_x ->> 'copie' <> 'md5_bibdep.pdf'
     OR v_x ->> 'fichier' <> v_mayer || '/equipment-models/manuel/bib-dep.pdf' OR v_x ->> 'titre' LIKE '%DUPONT%' THEN
    RAISE EXCEPTION '(a) dépôt partagé inattendu : %', v_x;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'liens') l WHERE l ->> 'document_id' = v_d_dep::text AND l ->> 'modele_id' = v_modele_texte)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'modeles') m WHERE m ->> 'id' = v_modele_texte AND m ->> 'nom' = 'Depot Un'
                    AND m ->> 'marque' = 'BIBLIO' AND (m ->> 'installe')::boolean IS FALSE) THEN
    RAISE EXCEPTION '(a) le dépôt de modèle n''est pas lié à son modèle saisi (%)', v_modele_texte;
  END IF;
  -- chaque modèle n'apparaît qu'une fois
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'modeles') m GROUP BY m ->> 'id' HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'documents') d GROUP BY d ->> 'id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION '(a) un modèle ou un document est rendu deux fois';
  END IF;

  -- ── (b) portée « appareil » invisible ; document de l'entreprise non indexé ; document à classer ─────────────
  IF r::text LIKE '%' || v_l_app::text || '%' OR r::text LIKE '%' || v_d_app::text || '%' OR r::text LIKE '%bib-app.pdf%' THEN
    RAISE EXCEPTION '(b) un document de portée « appareil » est dans la bibliothèque';
  END IF;
  SELECT d INTO v_x FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_l_autre::text;
  IF v_x IS NULL OR (v_x ->> 'partage')::boolean IS NOT FALSE OR v_x ->> 'etat' <> 'non_indexe' OR v_x ->> 'type' <> 'autre' OR v_x ->> 'origine' <> 'depot'
     OR v_x ->> 'titre' <> 'Note maison' OR v_x ->> 'fichier' <> v_mayer || '/equipment-models/manuel/bib-autre.pdf' THEN
    RAISE EXCEPTION '(b) document de l''entreprise inattendu : %', v_x;
  END IF;
  SELECT d INTO v_x FROM jsonb_array_elements(r -> 'documents') d WHERE d ->> 'id' = v_l_marque::text;
  IF v_x IS NULL OR v_x ->> 'type' <> 'a_classer' OR v_x ->> 'titre' <> 'catalogue.pdf' OR (v_x ->> 'partage')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION '(b) document de marque à classer inattendu : %', v_x;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'liens') l WHERE l ->> 'document_id' = v_l_marque::text AND l ->> 'portee' = 'marque' AND l -> 'modele_id' = 'null'::jsonb) THEN
    RAISE EXCEPTION '(b) le document de marque n''a pas son lien de portée « marque »';
  END IF;
  -- la ligne de l'autre entreprise n'apparaît pas
  IF r::text LIKE '%' || v_l_dep2::text || '%' OR r::text LIKE '%' || v_org2::text || '%' THEN
    RAISE EXCEPTION '(b) une ligne ou un chemin d''une autre entreprise est rendu';
  END IF;

  -- ── (c) rien sur qui a apporté, pourquoi ça échoue, combien ça coûte ────────────────────────────────────────
  UPDATE majordhome.rag_documents SET erreur = 'ERREUR_SECRETE', cout_usd = 1.234567 WHERE id = v_d_dep;
  SET LOCAL ROLE authenticated;
  r := public.bibliotheque_lire(v_mayer);
  RESET ROLE;
  FOREACH v_txt IN ARRAY ARRAY['apporte_par', 'erreur', 'ERREUR_SECRETE', 'cout_usd', '1.234567', '"org_id"', 'source_path', 'empreinte'] LOOP
    IF position(v_txt IN r::text) > 0 THEN RAISE EXCEPTION '(c) le résultat porte « % »', v_txt; END IF;
  END LOOP;

  -- ── (d) refus ───────────────────────────────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.bibliotheque_lire(v_org2); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(d) un membre de Mayer lit la bibliothèque d''une autre entreprise'; END IF;
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.bibliotheque_lire(NULL); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(d) lecture sans entreprise acceptée'; END IF;

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed) VALUES (v_mayer, 'technicien', 'documents', 'view', false);
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.bibliotheque_lire(v_mayer); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(d) un profil sans documents.view lit la bibliothèque'; END IF;
  DELETE FROM majordhome.role_permissions WHERE org_id = v_mayer AND role = 'technicien' AND resource = 'documents';

  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.bibliotheque_lire(v_mayer); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(d) lecture sans utilisateur acceptée'; END IF;

  -- membre d'une organisation d'une AUTRE application (absente de majordhome.organizations) : refusé pour elle
  SELECT om.user_id, om.org_id INTO v_hors_user, v_hors_org FROM core.organization_members om
  WHERE om.status = 'active' AND NOT EXISTS (SELECT 1 FROM majordhome.organizations mo WHERE mo.core_org_id = om.org_id)
  LIMIT 1;
  IF v_hors_user IS NULL THEN
    RAISE NOTICE '(d) aucun membre d''une organisation hors Majord''home dans la photo : refus « organisation d''une autre application » sauté';
  ELSE
    PERFORM set_config('request.jwt.claim.sub', v_hors_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_hors_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    ok := false;
    BEGIN PERFORM public.bibliotheque_lire(v_hors_org); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '(d) une organisation d''une autre application lit la bibliothèque'; END IF;
  END IF;

  -- ── (e) gestes d'administration : préparer, relancer ────────────────────────────────────────────────────────
  v_x := public.bibliotheque_admin_agir(v_d_rel, 'preparer', '  Eric  ');
  IF (SELECT priorite FROM majordhome.rag_documents WHERE id = v_d_rel) <> 3 OR v_x ->> 'id' <> v_d_rel::text THEN
    RAISE EXCEPTION '(e) préparer : priorité % / retour %', (SELECT priorite FROM majordhome.rag_documents WHERE id = v_d_rel), v_x;
  END IF;
  UPDATE majordhome.rag_documents SET statut = 'pret' WHERE id = v_d_rel;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_rel, 'preparer', 'Eric'); EXCEPTION WHEN raise_exception THEN ok := (SQLERRM = 'deja_pret'); END;
  IF NOT ok THEN RAISE EXCEPTION '(e) préparer un document prêt accepté'; END IF;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_rel, 'relancer', 'Eric'); EXCEPTION WHEN raise_exception THEN ok := (SQLERRM = 'pas_en_echec'); END;
  IF NOT ok THEN RAISE EXCEPTION '(e) relancer un document qui n''est pas en échec accepté'; END IF;
  UPDATE majordhome.rag_documents SET statut = 'echec', essais = 3, rendus = 5, erreur = 'pdf_illisible', termine_at = now(), reprendre_apres = now() + interval '1 hour', priorite = 0 WHERE id = v_d_rel;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_rel, 'preparer', 'Eric'); EXCEPTION WHEN raise_exception THEN ok := (SQLERRM = 'en_echec'); END;
  IF NOT ok THEN RAISE EXCEPTION '(e) préparer un document en échec accepté (il faut relancer)'; END IF;
  PERFORM public.bibliotheque_admin_agir(v_d_rel, 'relancer', NULL);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_rel AND d.statut = 'en_attente' AND d.essais = 0 AND d.rendus = 0
                 AND d.erreur IS NULL AND d.reprendre_apres IS NULL AND d.termine_at IS NULL AND d.priorite >= 1) THEN
    RAISE EXCEPTION '(e) relancer : état inattendu';
  END IF;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(gen_random_uuid(), 'preparer', 'Eric'); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(e) document inconnu accepté'; END IF;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_app, 'preparer', 'Eric'); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(e) un document de dossier est administrable'; END IF;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_rel, 'supprimer', 'Eric'); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(e) geste inconnu accepté'; END IF;

  -- ── (f) retirer du partage ──────────────────────────────────────────────────────────────────────────────────
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_rel, 'retirer_partage', 'Eric'); EXCEPTION WHEN raise_exception THEN ok := (SQLERRM = 'document_releve'); END;
  IF NOT ok THEN RAISE EXCEPTION '(f) un document relevé chez le fabricant a été retiré du partage'; END IF;
  IF (SELECT count(*) FROM majordhome.rag_sources s WHERE s.rag_document_id = v_d_rel) <> 2
     OR (SELECT count(*) FROM majordhome.equipment_documents WHERE id IN (v_l_rel1, v_l_rel2) AND document_type = 'notice' AND classement IS NULL) <> 2 THEN
    RAISE EXCEPTION '(f) le refus du retrait a modifié le document relevé';
  END IF;
  v_x := public.bibliotheque_admin_agir(v_d_dep, 'retirer_partage', 'Eric');
  IF (SELECT count(*) FROM majordhome.equipment_documents WHERE id IN (v_l_dep, v_l_dep2) AND document_type = 'autre'
        AND classement ->> 'partage_bloque' = 'true' AND classement ->> 'raison_code' = 'retire_du_partage' AND classement ->> 'type_lu' = 'notice') <> 2 THEN
    RAISE EXCEPTION '(f) les deux lignes sources ne sont pas « autre » avec partage bloqué';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d_dep) THEN RAISE EXCEPTION '(f) le document commun existe encore'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_copies_a_purger WHERE storage_path = 'md5_bibdep.pdf') THEN RAISE EXCEPTION '(f) la copie commune n''est pas à purger'; END IF;
  IF (SELECT count(*) FROM storage.objects WHERE bucket_id = 'product-documents' AND name LIKE '%/equipment-models/manuel/bib-dep.pdf') <> 2 THEN
    RAISE EXCEPTION '(f) un fichier d''entreprise a été supprimé';
  END IF;
  IF (v_x ->> 'lignes')::int <> 2 THEN RAISE EXCEPTION '(f) retour du retrait : %', v_x; END IF;
  -- ni l'écran ni le serveur ne rouvrent le partage
  ok := false;
  BEGIN UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_l_dep; EXCEPTION WHEN insufficient_privilege THEN ok := (SQLERRM = 'partage_bloque'); END;
  IF NOT ok THEN RAISE EXCEPTION '(f) un document retiré du partage a repris un type de produit'; END IF;
  ok := false;
  BEGIN PERFORM public.bibliotheque_admin_agir(v_d_dep, 'retirer_partage', 'Eric'); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(f) second retrait du même document accepté'; END IF;

  -- ── (g) journal : un geste réussi = une ligne, un geste refusé = aucune ─────────────────────────────────────
  SELECT count(*) INTO v_journal FROM majordhome.bibliotheque_journal;
  IF v_journal <> 3 THEN RAISE EXCEPTION '(g) journal : % ligne(s), 3 attendues (préparer, relancer, retirer)', v_journal; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.bibliotheque_journal j WHERE j.document_id = v_d_rel AND j.geste = 'preparer' AND j.auteur = 'Eric' AND j.titre = 'Notice relevée')
     OR NOT EXISTS (SELECT 1 FROM majordhome.bibliotheque_journal j WHERE j.document_id = v_d_rel AND j.geste = 'relancer' AND j.auteur IS NULL)
     OR NOT EXISTS (SELECT 1 FROM majordhome.bibliotheque_journal j WHERE j.document_id = v_d_dep AND j.geste = 'retirer_partage' AND j.auteur = 'Eric'
                    AND (j.detail ->> 'lignes')::int = 2) THEN
    RAISE EXCEPTION '(g) lignes du journal inattendues';
  END IF;

  -- ── liste d'administration ──────────────────────────────────────────────────────────────────────────────────
  v_x := public.bibliotheque_admin_lister();
  SELECT d INTO r FROM jsonb_array_elements(v_x) d WHERE d ->> 'id' = v_d_rel::text;
  IF r IS NULL OR r -> 'apporte_par' <> 'null'::jsonb OR r ->> 'statut' <> 'en_attente' OR NOT (r ? 'erreur' AND r ? 'cout_usd' AND r ? 'essais' AND r ? 'rendus' AND r ? 'priorite' AND r ? 'nb_passages' AND r ? 'termine_at' AND r ? 'created_at') THEN
    RAISE EXCEPTION '(g) liste d''administration, document relevé : %', r;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_x) d WHERE d ->> 'id' IN (v_d_app::text, v_d_dep::text)) THEN
    RAISE EXCEPTION '(g) la liste d''administration rend un document de dossier ou retiré';
  END IF;

  -- ── (h) droits ──────────────────────────────────────────────────────────────────────────────────────────────
  IF has_function_privilege('anon', 'public.bibliotheque_lire(uuid)', 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.bibliotheque_lire(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '(h) droits de bibliotheque_lire';
  END IF;
  FOREACH v_txt IN ARRAY ARRAY['public.bibliotheque_admin_lister()', 'public.bibliotheque_admin_agir(uuid, text, text)'] LOOP
    IF has_function_privilege('anon', v_txt, 'EXECUTE') OR has_function_privilege('authenticated', v_txt, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_txt, 'EXECUTE') THEN
      RAISE EXCEPTION '(h) droits de %', v_txt;
    END IF;
  END LOOP;
  FOREACH v_txt IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'majordhome.bibliotheque_journal', v_txt) OR has_table_privilege('authenticated', 'majordhome.bibliotheque_journal', v_txt) THEN
      RAISE EXCEPTION '(h) journal : % ouvert à un utilisateur', v_txt;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.bibliotheque_journal'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'bibliotheque_journal') THEN
    RAISE EXCEPTION '(h) journal : RLS inactive ou règle présente';
  END IF;

  RAISE NOTICE 'assert-bibliotheque : OK (lecture : documents distincts, liens, modèles ; portée appareil absente ; rien sur l''apporteur ; refus ; préparer, relancer, retirer du partage ; journal ; droits)';
END
$$;
ROLLBACK;
