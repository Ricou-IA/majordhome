-- assert-documents-depot-profil.sql — vérifie 20261203_1_documents_depot_selon_profil.sql.
-- Déposer un document pour un modèle ou une marque est un droit (`documents.deposer_large`) : responsable oui,
-- commercial et technicien non, réglable par entreprise. Déposer pour UN appareil reste sous `clients.edit`.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql
-- (RLS, lecture, UPDATE par colonne : non photographiés), 20261203_1. La vue publique n'est pas photographiée :
-- l'assertion agit sur la table, que la vue ne fait que refléter (security_invoker).
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées par le ROLLBACK final.
BEGIN;
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_tl uuid; v_tech uuid; v_proj uuid; v_eq uuid;
  v_app uuid; v_mod uuid; v_marque uuid;
  v_n int; ok boolean;
BEGIN
  -- ── (a) défauts du registre ─────────────────────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n FROM majordhome.app_role_permissions WHERE resource = 'documents';
  IF v_n <> 6 THEN RAISE EXCEPTION '(a) défauts documents : % ligne(s), 6 attendues', v_n; END IF;
  IF EXISTS (SELECT 1 FROM (VALUES
      ('team_leader', 'view', true), ('commercial', 'view', true), ('technicien', 'view', true),
      ('team_leader', 'deposer_large', true), ('commercial', 'deposer_large', false), ('technicien', 'deposer_large', false)
    ) AS attendu(role, action, allowed)
    WHERE NOT EXISTS (SELECT 1 FROM majordhome.app_role_permissions p
                      WHERE p.resource = 'documents' AND p.role = attendu.role AND p.action = attendu.action AND p.allowed = attendu.allowed)) THEN
    RAISE EXCEPTION '(a) défauts documents différents du registre';
  END IF;

  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_tl FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND (om.role = 'team_leader' OR p.app_role = 'team_leader')
    AND om.role <> 'org_admin' AND coalesce(p.app_role, '') <> 'org_admin'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
  LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND om.role NOT IN ('org_admin', 'team_leader')
    AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
  LIMIT 1;
  IF v_tl IS NULL OR v_tech IS NULL THEN
    RAISE EXCEPTION 'fixture : il faut un responsable et un technicien Mayer sans profil maison (tl=% tech=%)', v_tl, v_tech;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer
             AND (resource = 'documents' OR (resource = 'clients' AND action = 'edit'))) THEN
    RAISE EXCEPTION 'fixture : surcharge Mayer sur documents ou clients.edit — les verdicts attendus ne sont plus les défauts';
  END IF;
  INSERT INTO core.projects (org_id, name, status) VALUES (v_mayer, 'TEST DEPOT PROFIL projet', 'active') RETURNING id INTO v_proj;
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_proj, 'autre', 'TestProfil', 'Modele Un') RETURNING id INTO v_eq;

  -- ── (b) technicien : « cet appareil » oui, modèle et marque non ─────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  IF majordhome.role_can(v_mayer, 'documents', 'deposer_large') IS NOT FALSE THEN RAISE EXCEPTION '(b) role_can(deposer_large) devrait être faux pour un technicien'; END IF;
  IF majordhome.role_can(v_mayer, 'documents', 'view') IS NOT TRUE THEN RAISE EXCEPTION '(b) role_can(documents.view) devrait être vrai pour un technicien'; END IF;

  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
  VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Photo', 'a.jpg', v_mayer || '/equipments/' || v_eq || '/profil-a.jpg', 'image/jpeg', 'appareil', v_eq)
  RETURNING id INTO v_app;
  IF v_app IS NULL THEN RAISE EXCEPTION '(b) technicien : dépôt pour un appareil refusé'; END IF;

  ok := false;
  BEGIN
    INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Note', 'm.jpg', v_mayer || '/equipment-models/manuel/profil-tech-m.jpg', 'image/jpeg', 'modele');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(b) technicien : dépôt pour un modèle accepté'; END IF;
  ok := false;
  BEGIN
    INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, label, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'TestProfil', 'autre', 'Note', 'q.jpg', v_mayer || '/equipment-models/manuel/profil-tech-q.jpg', 'image/jpeg', 'marque');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(b) technicien : dépôt pour une marque accepté'; END IF;
  -- sans portée envoyée (écran ancien) : la base retombe sur « modèle », donc refusé aussi
  ok := false;
  BEGIN
    INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type)
    VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Note', 's.jpg', v_mayer || '/equipment-models/manuel/profil-tech-s.jpg', 'image/jpeg');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(b) technicien : dépôt sans portée (défaut modèle) accepté'; END IF;
  RESET ROLE;

  -- ── (c) responsable : les trois portées ─────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tl::text, true);
  IF majordhome.role_can(v_mayer, 'documents', 'deposer_large') IS NOT TRUE THEN RAISE EXCEPTION '(c) role_can(deposer_large) devrait être vrai pour un responsable'; END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
  VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Photo', 'b.jpg', v_mayer || '/equipments/' || v_eq || '/profil-b.jpg', 'image/jpeg', 'appareil', v_eq);
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Note modèle', 'm.jpg', v_mayer || '/equipment-models/manuel/profil-tl-m.jpg', 'image/jpeg', 'modele')
  RETURNING id INTO v_mod;
  INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestProfil', 'autre', 'Note marque', 'q.jpg', v_mayer || '/equipment-models/manuel/profil-tl-q.jpg', 'image/jpeg', 'marque')
  RETURNING id INTO v_marque;
  IF v_mod IS NULL OR v_marque IS NULL THEN RAISE EXCEPTION '(c) responsable : dépôt pour un modèle ou une marque refusé'; END IF;
  -- il change le type d'un document de modèle
  UPDATE majordhome.equipment_documents SET document_type = 'fiche_technique' WHERE id = v_mod;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION '(c) responsable : changement de type d''un document de modèle = % ligne(s)', v_n; END IF;
  RESET ROLE;

  -- ── (d) technicien : ne modifie plus un document de modèle ou de marque, modifie le sien ────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_mod;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN RAISE EXCEPTION '(d) technicien : type d''un document de modèle modifié'; END IF;
  UPDATE majordhome.equipment_documents SET label = 'Renommé' WHERE id = v_marque;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN RAISE EXCEPTION '(d) technicien : document de marque modifié'; END IF;
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_app;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION '(d) technicien : type de son document d''appareil = % ligne(s)', v_n; END IF;
  RESET ROLE;
  IF (SELECT document_type FROM majordhome.equipment_documents WHERE id = v_mod) <> 'fiche_technique' THEN
    RAISE EXCEPTION '(d) le document de modèle a changé de type';
  END IF;

  -- ── (e) surcharge de l'entreprise : le technicien dépose pour un modèle ─────────────────────────────────────
  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed) VALUES (v_mayer, 'technicien', 'documents', 'deposer_large', true);
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope)
  VALUES (v_mayer, 'TestProfil', 'Modele Un', 'autre', 'Note', 'e.jpg', v_mayer || '/equipment-models/manuel/profil-tech-e.jpg', 'image/jpeg', 'modele');
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_mod;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION '(e) technicien avec le droit : type d''un document de modèle = % ligne(s)', v_n; END IF;
  RESET ROLE;

  -- ── (f) droits par colonne intacts ──────────────────────────────────────────────────────────────────────────
  IF has_table_privilege('authenticated', 'majordhome.equipment_documents', 'UPDATE') THEN
    RAISE EXCEPTION '(f) authenticated a UPDATE sur la table entière';
  END IF;
  IF NOT has_column_privilege('authenticated', 'majordhome.equipment_documents', 'document_type', 'UPDATE')
     OR has_column_privilege('authenticated', 'majordhome.equipment_documents', 'scope', 'UPDATE') THEN
    RAISE EXCEPTION '(f) droits par colonne modifiés';
  END IF;
  -- un relevé ne s'insère toujours pas depuis l'écran, même avec le droit
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_tl::text, true);
  ok := false;
  BEGIN
    INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, source, scope)
    VALUES (v_mayer, 'TestProfil', 'Modele Un', 'notice', 'x.pdf', v_mayer || '/equipment-models/manuel/profil-x.pdf', '{"id":"X"}'::jsonb, 'modele');
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(f) une ligne « relevée » s''insère depuis l''écran'; END IF;
  RESET ROLE;

  RAISE NOTICE 'assert-documents-depot-profil : OK (défauts ; technicien : appareil seul ; responsable : trois portées ; modification fermée ; surcharge ; droits par colonne)';
END
$$;
ROLLBACK;
