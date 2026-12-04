-- assert-documents-questions.sql — vérifie 20261205_1_documents_questions.sql.
-- La table des questions à la documentation ne s'écrit que par le serveur ; elle se lit par son auteur, par qui a le
-- droit de voir les clients quand la question porte sur un client, et par l'administrateur — toujours membre ACTIF
-- de l'organisation. Les deux lectures de service ne rendent rien d'une autre organisation.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20261203_3, 20261205_1. Les écarts lèvent une exception → run.mjs sort en ECHEC.
-- Fixtures annulées (ROLLBACK).
BEGIN;

-- Nombre de lignes de la vue qu'un utilisateur lit pour une question donnée.
CREATE FUNCTION pg_temp.lit(p_user uuid, p_id uuid) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE v_n int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM public.majordhome_documents_questions q WHERE q.id = p_id;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN RETURN v_n;
  END;
END $f$;

-- Code de refus d'un rangement (NULL s'il passe ; la ligne créée est annulée).
CREATE FUNCTION pg_temp.refus_ranger(p_org uuid, p_user uuid, p_client uuid, p_modele uuid, p_question text, p_reponse jsonb)
RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM public.documents_question_ranger(p_org, p_user, p_client, p_modele, p_question, p_reponse, false, '{}'::jsonb, NULL);
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN NULL;
    WHEN OTHERS THEN RETURN SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid;
  v_admin uuid := gen_random_uuid(); v_tech uuid := gen_random_uuid(); v_tech2 uuid := gen_random_uuid();
  v_suspendu uuid := gen_random_uuid(); v_autre uuid := gen_random_uuid(); v_etranger uuid := gen_random_uuid();
  v_client uuid; v_proj uuid; v_client2 uuid;
  v_m1 uuid; v_m_org2 uuid; v_eq1 uuid; v_eq2 uuid;
  v_l1 uuid; v_l2 uuid; v_d1 uuid; v_d2 uuid;
  v_q_client uuid; v_q_libre uuid; v_q_admin uuid; v_q_susp uuid; v_q_org2 uuid;
  v_bk text; f text; r text; v_n int; ok boolean; v_rep jsonb := '{"texte":"Conduit de 80 mm.","sources":[]}'::jsonb;
  ligne record;
BEGIN
  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer ORDER BY mo.core_org_id LIMIT 1;
  SELECT c.id, c.project_id INTO v_client, v_proj FROM majordhome.clients c
  WHERE c.org_id = v_mayer AND c.project_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id) LIMIT 1;
  IF v_org2 IS NULL OR v_client IS NULL THEN RAISE EXCEPTION 'fixtures : seconde organisation %, client sans appareil %', v_org2, v_client; END IF;
  SELECT c.id INTO v_client2 FROM majordhome.clients c WHERE c.org_id = v_org2 LIMIT 1;
  IF (SELECT allowed FROM majordhome.app_role_permissions WHERE role = 'technicien' AND resource = 'clients' AND action = 'view') IS NOT TRUE
     OR EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer AND role = 'technicien' AND resource = 'clients' AND action = 'view') THEN
    RAISE EXCEPTION 'fixture : le technicien de Mayer devrait voir les clients par défaut, sans surcharge';
  END IF;

  INSERT INTO core.profiles (id, org_id, full_name, app_role) VALUES
    (v_admin, v_mayer, 'Admin Questions', 'org_admin'), (v_tech, v_mayer, '  Tech Un  ', 'user'), (v_tech2, v_mayer, 'Tech Deux', 'user'),
    (v_suspendu, v_mayer, 'Tech Suspendu', 'user'), (v_autre, v_org2, 'Membre Autre', 'org_admin');
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES
    (v_mayer, v_admin, 'org_admin', 'active'), (v_mayer, v_tech, 'member', 'active'), (v_mayer, v_tech2, 'member', 'active'),
    (v_mayer, v_suspendu, 'member', 'active'), (v_org2, v_autre, 'org_admin', 'active');

  v_bk := majordhome.equipment_model_key('ASSERTQ');
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'ASSERTQ', v_bk, 'AQ1', 'AQREF1', 'aqref1', 'POELE ASSERTQ UN', 'Modele Un') RETURNING id INTO v_m1;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_org2, 'ASSERTQ', v_bk, 'AQ9', 'AQREF9', 'aqref9', 'POELE ASSERTQ AUTRE ORG', '') RETURNING id INTO v_m_org2;
  INSERT INTO majordhome.equipments (project_id, category, brand, model, equipment_model_id)
  VALUES (v_proj, 'autre', 'ASSERTQ', 'saisie libre', v_m1) RETURNING id INTO v_eq1;
  INSERT INTO majordhome.equipments (project_id, category, brand, model)
  VALUES (v_proj, 'autre', 'SANSDOC', 'Rien') RETURNING id INTO v_eq2;

  -- deux documents relevés du même modèle (deux fichiers, donc deux documents communs), l'un prêt, l'autre en attente
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'ASSERTQ', v_bk, 'Modele Un', 'notice', 'Notice relevée', 'n.pdf', v_mayer || '/equipment-models/site/doc-assertq1.pdf', 'application/pdf', v_m1, '{"id":"AQR1"}'::jsonb, 'modele')
  RETURNING id INTO v_l1;
  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
  VALUES (v_mayer, 'ASSERTQ', v_bk, 'Modele Un', 'fiche_technique', 'Fiche relevée', 'f.pdf', v_mayer || '/equipment-models/site/doc-assertq2.pdf', 'application/pdf', v_m1, '{"id":"AQR2"}'::jsonb, 'modele')
  RETURNING id INTO v_l2;
  SELECT s.rag_document_id INTO v_d1 FROM majordhome.rag_sources s WHERE s.source_id = v_l1;
  SELECT s.rag_document_id INTO v_d2 FROM majordhome.rag_sources s WHERE s.source_id = v_l2;
  IF v_d1 IS NULL OR v_d2 IS NULL OR v_d1 = v_d2 THEN RAISE EXCEPTION 'fixture : deux documents communs attendus (% / %)', v_d1, v_d2; END IF;
  UPDATE majordhome.rag_documents SET statut = 'pret' WHERE id = v_d1;
  UPDATE majordhome.rag_documents SET statut = 'en_attente' WHERE id = v_d2;

  -- ── (1) droits : la table et la vue ne s'écrivent pas, anon n'a rien ────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'majordhome.documents_questions', f) OR has_table_privilege('anon', 'public.majordhome_documents_questions', f) THEN
      RAISE EXCEPTION '(1) anon a % sur les questions', f;
    END IF;
    IF f <> 'SELECT' AND (has_table_privilege('authenticated', 'majordhome.documents_questions', f)
                          OR has_table_privilege('authenticated', 'public.majordhome_documents_questions', f)) THEN
      RAISE EXCEPTION '(1) authenticated a % sur les questions', f;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_documents_questions', 'SELECT')
     OR NOT has_table_privilege('service_role', 'majordhome.documents_questions', 'SELECT') THEN
    RAISE EXCEPTION '(1) lecture de la vue ou de la table refusée à qui doit lire';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.documents_questions'::regclass) IS NOT TRUE THEN
    RAISE EXCEPTION '(1) RLS non activée';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'documents_questions') <> 1
     OR (SELECT cmd FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'documents_questions') <> 'SELECT' THEN
    RAISE EXCEPTION '(1) une seule règle, de lecture, est attendue';
  END IF;
  IF (SELECT reloptions::text FROM pg_class WHERE oid = 'public.majordhome_documents_questions'::regclass) NOT LIKE '%security_invoker=true%' THEN
    RAISE EXCEPTION '(1) la vue n''est pas security_invoker';
  END IF;

  -- ── (2) fonctions : service_role seul ───────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid)',
                           'public.documents_question_signaler(uuid, uuid, uuid, text)',
                           'public.documents_question_etat_client(uuid, uuid)',
                           'public.rag_documents_appareils(uuid, uuid[], uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(2) droits de %', f;
    END IF;
  END LOOP;

  -- ── (3) ranger : refus ──────────────────────────────────────────────────────────────────────────────────────
  r := pg_temp.refus_ranger(v_mayer, v_etranger, NULL, NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'membre_requis' THEN RAISE EXCEPTION '(3) non-membre : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_autre, NULL, NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'membre_requis' THEN RAISE EXCEPTION '(3) membre d''une autre organisation : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, NULL, v_m_org2, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'modele_autre_organisation' THEN RAISE EXCEPTION '(3) modèle d''une autre organisation : %', r; END IF;
  r := pg_temp.refus_ranger(v_org2, v_autre, v_client, NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'client_autre_organisation' THEN RAISE EXCEPTION '(3) client d''une autre organisation : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, gen_random_uuid(), NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'client_autre_organisation' THEN RAISE EXCEPTION '(3) client inconnu : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, v_client, v_m1, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION '(3) client et modèle ensemble : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, NULL, NULL, '   ', v_rep);
  IF r IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION '(3) question vide : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, NULL, NULL, repeat('a', 501), v_rep);
  IF r IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION '(3) question trop longue : %', r; END IF;
  r := pg_temp.refus_ranger(v_mayer, v_tech, NULL, NULL, 'Question ?', '"texte"'::jsonb);
  IF r IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION '(3) réponse qui n''est pas un objet : %', r; END IF;
  r := pg_temp.refus_ranger(NULL, v_tech, NULL, NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION '(3) sans organisation : %', r; END IF;
  ok := false;
  BEGIN
    PERFORM public.documents_question_ranger(v_mayer, v_tech, NULL, NULL, 'Question ?', v_rep, false, '{}'::jsonb, gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN ok := (SQLERRM = 'usage_introuvable');
  END;
  IF NOT ok THEN RAISE EXCEPTION '(3) usage IA inconnu accepté'; END IF;

  -- ── (3 bis) ranger : ce qui est gardé ───────────────────────────────────────────────────────────────────────
  v_q_client := public.documents_question_ranger(v_mayer, v_tech, v_client, NULL, '  Quel conduit ?  ', v_rep, false,
    '{"modele":"claude-haiku-5-5","cout_usd":0.0012,"credits":1.9,"duree_ms":2345.7}'::jsonb, NULL);
  v_q_libre := public.documents_question_ranger(v_mayer, v_tech, NULL, NULL, 'Question libre ?', v_rep, true, NULL, NULL);
  v_q_admin := public.documents_question_ranger(v_mayer, v_admin, NULL, v_m1, 'Question de l''admin ?', v_rep, false, '{"credits":"x","cout_usd":-3}'::jsonb, NULL);
  v_q_susp := public.documents_question_ranger(v_mayer, v_suspendu, NULL, NULL, 'Question du suspendu ?', v_rep, false, '{}'::jsonb, NULL);
  v_q_org2 := public.documents_question_ranger(v_org2, v_autre, NULL, NULL, 'Question de l''autre entreprise ?', v_rep, false, '{}'::jsonb, NULL);
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_client;
  IF ligne.question <> 'Quel conduit ?' OR ligne.created_by_name <> 'Tech Un' OR ligne.client_id <> v_client OR ligne.org_id <> v_mayer
     OR ligne.modele <> 'claude-haiku-5-5' OR ligne.cout_usd <> 0.0012 OR ligne.credits <> 1 OR ligne.duree_ms <> 2345 OR ligne.rien_trouve THEN
    RAISE EXCEPTION '(3 bis) ligne gardée inattendue : %', row_to_json(ligne);
  END IF;
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_libre;
  IF ligne.rien_trouve IS NOT TRUE OR ligne.modele IS NOT NULL OR ligne.cout_usd IS NOT NULL OR ligne.credits IS NOT NULL OR ligne.duree_ms IS NOT NULL THEN
    RAISE EXCEPTION '(3 bis) détails absents : %', row_to_json(ligne);
  END IF;
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_admin;
  IF ligne.credits IS NOT NULL OR ligne.cout_usd <> 0 OR ligne.equipment_model_id <> v_m1 THEN
    RAISE EXCEPTION '(3 bis) détails mal formés : %', row_to_json(ligne);
  END IF;
  UPDATE core.organization_members SET status = 'suspended' WHERE org_id = v_mayer AND user_id = v_suspendu;
  r := pg_temp.refus_ranger(v_mayer, v_suspendu, NULL, NULL, 'Question ?', v_rep);
  IF r IS DISTINCT FROM 'membre_requis' THEN RAISE EXCEPTION '(3 bis) membre suspendu : %', r; END IF;

  -- ── (4) lecture par la vue, au nom de chacun ────────────────────────────────────────────────────────────────
  IF pg_temp.lit(v_tech, v_q_client) <> 1 OR pg_temp.lit(v_tech, v_q_libre) <> 1 THEN RAISE EXCEPTION '(4) l''auteur ne lit pas ses questions'; END IF;
  IF pg_temp.lit(v_autre, v_q_client) <> 0 OR pg_temp.lit(v_autre, v_q_libre) <> 0 OR pg_temp.lit(v_autre, v_q_admin) <> 0 THEN
    RAISE EXCEPTION '(4) un membre d''une AUTRE organisation lit une question de Mayer';
  END IF;
  IF pg_temp.lit(v_tech, v_q_org2) <> 0 OR pg_temp.lit(v_admin, v_q_org2) <> 0 THEN RAISE EXCEPTION '(4) Mayer lit une question de l''autre organisation'; END IF;
  IF pg_temp.lit(v_tech2, v_q_client) <> 1 THEN RAISE EXCEPTION '(4) un collègue qui voit les clients ne lit pas la question sur un client'; END IF;
  IF pg_temp.lit(v_tech2, v_q_libre) <> 0 OR pg_temp.lit(v_tech2, v_q_admin) <> 0 THEN
    RAISE EXCEPTION '(4) un membre non administrateur lit la question libre d''un collègue';
  END IF;
  IF pg_temp.lit(v_admin, v_q_client) <> 1 OR pg_temp.lit(v_admin, v_q_libre) <> 1 OR pg_temp.lit(v_admin, v_q_susp) <> 1 THEN
    RAISE EXCEPTION '(4) l''administrateur ne lit pas tout';
  END IF;
  IF pg_temp.lit(v_suspendu, v_q_susp) <> 0 THEN RAISE EXCEPTION '(4) un membre suspendu lit encore sa question'; END IF;
  IF pg_temp.lit(v_etranger, v_q_client) <> 0 THEN RAISE EXCEPTION '(4) un inconnu lit une question'; END IF;
  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed) VALUES (v_mayer, 'technicien', 'clients', 'view', false);
  IF pg_temp.lit(v_tech2, v_q_client) <> 0 THEN RAISE EXCEPTION '(4) un membre sans clients.view lit la question d''un collègue sur un client'; END IF;
  IF pg_temp.lit(v_tech, v_q_client) <> 1 THEN RAISE EXCEPTION '(4) l''auteur ne lit plus sa question sur un client'; END IF;
  DELETE FROM majordhome.role_permissions WHERE org_id = v_mayer AND role = 'technicien' AND resource = 'clients' AND action = 'view';
  -- sans utilisateur
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.majordhome_documents_questions;
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(4) lecture sans utilisateur : % ligne(s)', v_n; END IF;
  -- écriture directe refusée
  ok := false;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.majordhome_documents_questions SET question = 'réécrite' WHERE id = v_q_admin;
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(4) l''administrateur réécrit une question par la vue'; END IF;

  -- ── (5) signaler ────────────────────────────────────────────────────────────────────────────────────────────
  ok := public.documents_question_signaler(v_org2, v_q_client, v_autre, 'faux');
  IF ok IS NOT FALSE OR (SELECT signalee_at FROM majordhome.documents_questions WHERE id = v_q_client) IS NOT NULL THEN
    RAISE EXCEPTION '(5) une autre organisation signale une question de Mayer';
  END IF;
  ok := false;
  BEGIN PERFORM public.documents_question_signaler(v_mayer, v_q_client, v_autre, 'faux'); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(5) un non-membre signale'; END IF;
  IF public.documents_question_signaler(v_mayer, v_q_client, v_tech2, '  La page citée est fausse.  ') IS NOT TRUE THEN RAISE EXCEPTION '(5) signalement refusé'; END IF;
  IF public.documents_question_signaler(v_mayer, v_q_client, v_admin, 'second avis') IS NOT TRUE THEN RAISE EXCEPTION '(5) second signalement : faux rendu'; END IF;
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_client;
  IF ligne.signalee_par <> v_tech2 OR ligne.signalement <> 'La page citée est fausse.' OR ligne.signalee_at IS NULL THEN
    RAISE EXCEPTION '(5) le second signalement a remplacé le premier : %', row_to_json(ligne);
  END IF;
  -- (appel et relecture en deux instructions : une sous-requête de la même instruction ne verrait pas l'écriture)
  ok := public.documents_question_signaler(v_mayer, v_q_libre, v_tech, NULL);
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_libre;
  IF ok IS NOT TRUE OR ligne.signalement IS NOT NULL OR ligne.signalee_at IS NULL OR ligne.signalee_par <> v_tech THEN
    RAISE EXCEPTION '(5) signalement sans commentaire : %', row_to_json(ligne);
  END IF;
  IF public.documents_question_signaler(v_mayer, gen_random_uuid(), v_tech, 'x') IS NOT FALSE THEN RAISE EXCEPTION '(5) question inconnue : vrai rendu'; END IF;

  -- ── (6) état de la documentation d'un client ────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n FROM public.documents_question_etat_client(v_mayer, v_client);
  IF v_n <> 2 THEN RAISE EXCEPTION '(6) % appareil(s) rendus, 2 attendus', v_n; END IF;
  SELECT * INTO ligne FROM public.documents_question_etat_client(v_mayer, v_client) WHERE equipment_id = v_eq1;
  IF ligne.documents <> 2 OR ligne.prets <> 1 OR ligne.sources_en_attente <> ARRAY[v_l2] OR ligne.equipment_model_id <> v_m1 THEN
    RAISE EXCEPTION '(6) appareil documenté : %', row_to_json(ligne);
  END IF;
  SELECT * INTO ligne FROM public.documents_question_etat_client(v_mayer, v_client) WHERE equipment_id = v_eq2;
  IF ligne.documents <> 0 OR ligne.prets <> 0 OR cardinality(ligne.sources_en_attente) <> 0 THEN
    RAISE EXCEPTION '(6) appareil sans document : %', row_to_json(ligne);
  END IF;
  UPDATE majordhome.rag_documents SET statut = 'echec' WHERE id = v_d2;
  SELECT * INTO ligne FROM public.documents_question_etat_client(v_mayer, v_client) WHERE equipment_id = v_eq1;
  IF ligne.documents <> 1 OR ligne.prets <> 1 OR cardinality(ligne.sources_en_attente) <> 0 THEN
    RAISE EXCEPTION '(6) un document en échec compte encore : %', row_to_json(ligne);
  END IF;
  UPDATE majordhome.rag_documents SET statut = 'en_attente' WHERE id = v_d2;
  IF EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_org2, v_client))
     OR EXISTS (SELECT 1 FROM public.documents_question_etat_client(NULL, v_client))
     OR EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_mayer, gen_random_uuid())) THEN
    RAISE EXCEPTION '(6) état rendu pour un client d''une autre organisation, sans organisation ou inconnu';
  END IF;

  -- ── (7) appareils servis par un document ────────────────────────────────────────────────────────────────────
  SELECT string_agg(a.appareil, '|' ORDER BY a.appareil) INTO r FROM public.rag_documents_appareils(v_mayer, ARRAY[v_d1, v_d2]) a WHERE a.document_id = v_d1;
  IF r IS DISTINCT FROM 'ASSERTQ Modele Un' THEN RAISE EXCEPTION '(7) sans client : %', r; END IF;
  SELECT count(*) INTO v_n FROM public.rag_documents_appareils(v_mayer, ARRAY[v_d1, v_d2]);
  IF v_n <> 2 THEN RAISE EXCEPTION '(7) % ligne(s) pour deux documents d''un modèle', v_n; END IF;
  SELECT string_agg(a.appareil, '|' ORDER BY a.appareil) INTO r FROM public.rag_documents_appareils(v_mayer, ARRAY[v_d1], v_client) a;
  IF r IS DISTINCT FROM 'ASSERTQ Modele Un' THEN RAISE EXCEPTION '(7) avec le client : %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_org2, ARRAY[v_d1, v_d2]))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(NULL, ARRAY[v_d1]))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_org2, ARRAY[v_d1], v_client))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, ARRAY[v_d1], gen_random_uuid()))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, ARRAY[gen_random_uuid()]))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, NULL)) THEN
    RAISE EXCEPTION '(7) appareils rendus pour une autre organisation, un client inconnu ou un document inconnu';
  END IF;
  IF v_client2 IS NOT NULL AND EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, ARRAY[v_d1], v_client2)) THEN
    RAISE EXCEPTION '(7) appareils rendus pour le client d''une autre organisation';
  END IF;

  RAISE NOTICE 'assert-documents-questions : tout est conforme (questions %, %, %, %)', v_q_client, v_q_libre, v_q_admin, v_q_org2;
END $$;
ROLLBACK;
