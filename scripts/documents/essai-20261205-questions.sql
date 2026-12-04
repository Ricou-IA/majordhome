-- Essai annulé de 20261205_1 (questions à la documentation) EN PRODUCTION. Tout ce qui suit s'exécute dans la
-- transaction de la migration et se termine par une exception : RIEN n'est conservé (ni table, ni fonctions, ni lignes).
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.documents_questions,public.majordhome_documents_questions,public.documents_question_ranger,public.rag_documents_appareils supabase/migrations/20261205_1_documents_questions.sql scripts/documents/essai-20261205-questions.sql
-- Ce que l'essai prouve et que le harnais local ne peut pas : la règle de lecture jouée avec la RLS RÉELLE de
-- core.organization_members, de vrais membres de Mayer et de Cimaj, les droits réels (anon, authenticated,
-- baikal_reader), et les deux lectures de service sur les vraies données, où Mayer et Cimaj partagent les mêmes
-- documents communs (relevé Invicta copié pour les deux).
-- Non couvert ici, prouvé sur le harnais (assert-documents-questions.sql) : le membre suspendu (aucun en production,
-- et suspendre un vrai membre ferait jouer ses déclencheurs) et le détail des valeurs gardées.
-- Écritures : des lignes de documents_questions marquées « ESSAI1205 » et une surcharge temporaire de droits, toutes
-- annulées. Lectures : bornées à un client et à quelques documents, jamais une table entière.

-- Lignes de la vue qu'un utilisateur lit pour une question (au nom de cette personne, sous authenticated).
CREATE FUNCTION pg_temp.essai_lit(p_user uuid, p_id uuid) RETURNS int LANGUAGE plpgsql AS $f$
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
CREATE FUNCTION pg_temp.essai_refus(p_org uuid, p_user uuid, p_client uuid, p_modele uuid, p_usage uuid) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    PERFORM public.documents_question_ranger(p_org, p_user, p_client, p_modele, 'ESSAI1205 refus ?', '{"texte":"x","sources":[]}'::jsonb, false, '{}'::jsonb, p_usage);
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN NULL;
    WHEN OTHERS THEN RETURN SQLERRM;
  END;
END $f$;

DO $essai$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_cimaj uuid;
  v_admin uuid; v_tech uuid; v_tech2 uuid; v_autre uuid;
  v_client uuid; v_projet uuid; v_client_cimaj uuid;
  v_modele uuid; v_modele_cimaj uuid; v_usage_mayer uuid;
  v_doc_mayer uuid; v_doc_partage uuid;
  v_q_client uuid; v_q_libre uuid; v_q_modele uuid; v_q_cimaj uuid;
  v_rep jsonb := '{"texte":"ESSAI1205 réponse","etapes":[],"sources":[]}'::jsonb;
  v_ids uuid[];
  f text; r text; v_n int; v_n2 int; ok boolean; ligne record;
BEGIN
  -- ── (1) structure et droits réels ───────────────────────────────────────────────────────────────────────────
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.documents_questions'::regclass) IS NOT TRUE THEN
    RAISE EXCEPTION 'essai (1) : RLS non activée';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'documents_questions') <> 1
     OR (SELECT cmd FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'documents_questions') <> 'SELECT' THEN
    RAISE EXCEPTION 'essai (1) : une seule règle, de lecture, est attendue';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.majordhome_documents_questions'::regclass AND c.reloptions @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'essai (1) : la vue n''est pas security_invoker';
  END IF;
  FOREACH f IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'majordhome.documents_questions', f) OR has_table_privilege('anon', 'public.majordhome_documents_questions', f) THEN
      RAISE EXCEPTION 'essai (1) : anon a % sur les questions', f;
    END IF;
    IF f <> 'SELECT' AND (has_table_privilege('authenticated', 'majordhome.documents_questions', f)
                          OR has_table_privilege('authenticated', 'public.majordhome_documents_questions', f)) THEN
      RAISE EXCEPTION 'essai (1) : authenticated a % sur les questions', f;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader')
       AND (has_table_privilege('baikal_reader', 'majordhome.documents_questions', f) OR has_table_privilege('baikal_reader', 'public.majordhome_documents_questions', f)) THEN
      RAISE EXCEPTION 'essai (1) : baikal_reader a % sur les questions', f;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_documents_questions', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.majordhome_documents_questions', 'SELECT')
     OR NOT has_table_privilege('service_role', 'majordhome.documents_questions', 'SELECT') THEN
    RAISE EXCEPTION 'essai (1) : lecture refusée à qui doit lire';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid)',
                           'public.documents_question_signaler(uuid, uuid, uuid, text)',
                           'public.documents_question_etat_client(uuid, uuid)',
                           'public.rag_documents_appareils(uuid, uuid[], uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'essai (1) : droits de %', f;
    END IF;
  END LOOP;

  -- ── (2) vraies personnes et vraies données ─────────────────────────────────────────────────────────────────
  SELECT mo.core_org_id INTO v_cimaj FROM majordhome.organizations mo WHERE mo.core_org_id = '62cd2073-96e0-4300-adae-4c1bb8934546';
  -- membres d'UNE seule organisation : la lecture ne doit rien leur ouvrir par une autre adhésion
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  ORDER BY om.user_id LIMIT 1;
  SELECT om.user_id INTO v_autre FROM core.organization_members om
  WHERE om.org_id = v_cimaj AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_cimaj)
  ORDER BY om.user_id LIMIT 1;
  -- techniciens « purs » de Mayer (même sélection que l'essai du 2026-12-03)
  SELECT array_agg(x.user_id ORDER BY x.user_id) INTO v_ids FROM (
    SELECT om.user_id FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
    WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role NOT IN ('org_admin', 'team_leader')
      AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
      AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
      AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
    ORDER BY om.user_id LIMIT 2) x;
  v_tech := v_ids[1];
  v_tech2 := v_ids[2];
  -- un client de Mayer dont un appareil a un document dans la base interrogeable
  --   (parti des sources du RAG : évaluer la vue des documents client par client serait une lecture de toute la base)
  SELECT c.id, c.project_id INTO v_client, v_projet FROM majordhome.rag_sources s
    JOIN public.majordhome_equipment_model_documents vd ON vd.id = s.source_id AND vd.org_id = v_mayer
    JOIN majordhome.equipments e ON e.id = vd.equipment_id
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer
  WHERE s.org_id = v_mayer AND s.source_type = 'equipment_document'
  ORDER BY c.id LIMIT 1;
  SELECT c.id INTO v_client_cimaj FROM majordhome.clients c WHERE c.org_id = v_cimaj ORDER BY c.id LIMIT 1;
  SELECT m.id INTO v_modele FROM majordhome.equipment_models m WHERE m.org_id = v_mayer ORDER BY m.id LIMIT 1;
  SELECT m.id INTO v_modele_cimaj FROM majordhome.equipment_models m WHERE m.org_id = v_cimaj ORDER BY m.id LIMIT 1;
  SELECT u.id INTO v_usage_mayer FROM majordhome.ia_usages u WHERE u.org_id = v_mayer ORDER BY u.created_at DESC LIMIT 1;
  -- un document que seule Mayer rattache, et un document rattaché par les deux entreprises
  SELECT s.rag_document_id INTO v_doc_mayer FROM majordhome.rag_sources s
  WHERE s.org_id = v_mayer AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s2 WHERE s2.rag_document_id = s.rag_document_id AND s2.org_id <> v_mayer)
  ORDER BY s.rag_document_id LIMIT 1;
  SELECT s.rag_document_id INTO v_doc_partage FROM majordhome.rag_sources s
  JOIN majordhome.rag_sources s2 ON s2.rag_document_id = s.rag_document_id AND s2.org_id = v_cimaj
  WHERE s.org_id = v_mayer ORDER BY s.rag_document_id LIMIT 1;
  IF v_cimaj IS NULL OR v_admin IS NULL OR v_autre IS NULL OR v_tech IS NULL OR v_tech2 IS NULL OR v_client IS NULL
     OR v_client_cimaj IS NULL OR v_modele IS NULL OR v_modele_cimaj IS NULL OR v_doc_mayer IS NULL OR v_doc_partage IS NULL THEN
    RAISE EXCEPTION 'essai (2) : données introuvables (cimaj %, admin %, autre %, tech %, tech2 %, client %, client cimaj %, modèles %/%, docs %/%)',
      v_cimaj IS NOT NULL, v_admin IS NOT NULL, v_autre IS NOT NULL, v_tech IS NOT NULL, v_tech2 IS NOT NULL, v_client IS NOT NULL,
      v_client_cimaj IS NOT NULL, v_modele IS NOT NULL, v_modele_cimaj IS NOT NULL, v_doc_mayer IS NOT NULL, v_doc_partage IS NOT NULL;
  END IF;
  IF (SELECT allowed FROM majordhome.app_role_permissions WHERE role = 'technicien' AND resource = 'clients' AND action = 'view') IS NOT TRUE
     OR EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer AND role = 'technicien' AND resource = 'clients' AND action = 'view') THEN
    RAISE EXCEPTION 'essai (2) : le technicien de Mayer devrait voir les clients par défaut, sans surcharge';
  END IF;

  -- ── (3) ranger : refus sur les vraies données ──────────────────────────────────────────────────────────────
  r := pg_temp.essai_refus(v_mayer, gen_random_uuid(), NULL, NULL, NULL);
  IF r IS DISTINCT FROM 'membre_requis' THEN RAISE EXCEPTION 'essai (3) : non-membre : %', r; END IF;
  r := pg_temp.essai_refus(v_mayer, v_autre, NULL, NULL, NULL);
  IF r IS DISTINCT FROM 'membre_requis' THEN RAISE EXCEPTION 'essai (3) : membre de Cimaj rangé chez Mayer : %', r; END IF;
  r := pg_temp.essai_refus(v_mayer, v_tech, NULL, v_modele_cimaj, NULL);
  IF r IS DISTINCT FROM 'modele_autre_organisation' THEN RAISE EXCEPTION 'essai (3) : modèle de Cimaj chez Mayer : %', r; END IF;
  r := pg_temp.essai_refus(v_mayer, v_tech, v_client_cimaj, NULL, NULL);
  IF r IS DISTINCT FROM 'client_autre_organisation' THEN RAISE EXCEPTION 'essai (3) : client de Cimaj chez Mayer : %', r; END IF;
  r := pg_temp.essai_refus(v_cimaj, v_autre, v_client, NULL, NULL);
  IF r IS DISTINCT FROM 'client_autre_organisation' THEN RAISE EXCEPTION 'essai (3) : client de Mayer chez Cimaj : %', r; END IF;
  r := pg_temp.essai_refus(v_cimaj, v_autre, NULL, v_modele, NULL);
  IF r IS DISTINCT FROM 'modele_autre_organisation' THEN RAISE EXCEPTION 'essai (3) : modèle de Mayer chez Cimaj : %', r; END IF;
  IF v_usage_mayer IS NOT NULL THEN
    r := pg_temp.essai_refus(v_cimaj, v_autre, NULL, NULL, v_usage_mayer);
    IF r IS DISTINCT FROM 'usage_introuvable' THEN RAISE EXCEPTION 'essai (3) : usage IA de Mayer chez Cimaj : %', r; END IF;
  END IF;

  -- ── (4) ranger, puis lire au nom de chacun, avec la RLS réelle de core ─────────────────────────────────────
  v_q_client := public.documents_question_ranger(v_mayer, v_tech, v_client, NULL, 'ESSAI1205 sur un client ?', v_rep, false, '{"modele":"claude-haiku-5-5","credits":1}'::jsonb, NULL);
  v_q_libre := public.documents_question_ranger(v_mayer, v_tech, NULL, NULL, 'ESSAI1205 libre ?', v_rep, true, '{}'::jsonb, NULL);
  v_q_modele := public.documents_question_ranger(v_mayer, v_admin, NULL, v_modele, 'ESSAI1205 sur un modèle ?', v_rep, false, '{}'::jsonb, NULL);
  v_q_cimaj := public.documents_question_ranger(v_cimaj, v_autre, NULL, NULL, 'ESSAI1205 chez Cimaj ?', v_rep, false, '{}'::jsonb, NULL);
  IF (SELECT count(*) FROM majordhome.documents_questions WHERE question LIKE 'ESSAI1205%') <> 4 THEN
    RAISE EXCEPTION 'essai (4) : quatre questions rangées attendues';
  END IF;

  IF pg_temp.essai_lit(v_autre, v_q_client) <> 0 OR pg_temp.essai_lit(v_autre, v_q_libre) <> 0 OR pg_temp.essai_lit(v_autre, v_q_modele) <> 0 THEN
    RAISE EXCEPTION 'essai (4) : l''administrateur de Cimaj lit une question de Mayer';
  END IF;
  IF pg_temp.essai_lit(v_autre, v_q_cimaj) <> 1 THEN RAISE EXCEPTION 'essai (4) : l''administrateur de Cimaj ne lit pas sa question'; END IF;
  IF pg_temp.essai_lit(v_admin, v_q_cimaj) <> 0 OR pg_temp.essai_lit(v_tech, v_q_cimaj) <> 0 THEN
    RAISE EXCEPTION 'essai (4) : Mayer lit une question de Cimaj';
  END IF;
  IF pg_temp.essai_lit(v_tech, v_q_client) <> 1 OR pg_temp.essai_lit(v_tech, v_q_libre) <> 1 THEN
    RAISE EXCEPTION 'essai (4) : l''auteur ne lit pas ses questions';
  END IF;
  IF pg_temp.essai_lit(v_tech2, v_q_client) <> 1 THEN RAISE EXCEPTION 'essai (4) : un collègue qui voit les clients ne lit pas la question sur un client'; END IF;
  IF pg_temp.essai_lit(v_tech2, v_q_libre) <> 0 OR pg_temp.essai_lit(v_tech2, v_q_modele) <> 0 THEN
    RAISE EXCEPTION 'essai (4) : un technicien lit la question libre d''un collègue';
  END IF;
  IF pg_temp.essai_lit(v_admin, v_q_client) <> 1 OR pg_temp.essai_lit(v_admin, v_q_libre) <> 1 OR pg_temp.essai_lit(v_admin, v_q_modele) <> 1 THEN
    RAISE EXCEPTION 'essai (4) : l''administrateur de Mayer ne lit pas tout chez lui';
  END IF;
  IF pg_temp.essai_lit(gen_random_uuid(), v_q_client) <> 0 THEN RAISE EXCEPTION 'essai (4) : un inconnu lit une question'; END IF;
  -- sans clients.view (surcharge temporaire, annulée avec tout l'essai) : plus la question d'un collègue sur un client
  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed) VALUES (v_mayer, 'technicien', 'clients', 'view', false);
  IF pg_temp.essai_lit(v_tech2, v_q_client) <> 0 THEN RAISE EXCEPTION 'essai (4) : un technicien sans clients.view lit la question d''un collègue sur un client'; END IF;
  IF pg_temp.essai_lit(v_tech, v_q_client) <> 1 THEN RAISE EXCEPTION 'essai (4) : l''auteur ne lit plus sa question sur un client'; END IF;
  DELETE FROM majordhome.role_permissions WHERE org_id = v_mayer AND role = 'technicien' AND resource = 'clients' AND action = 'view';
  -- sans utilisateur, puis anon
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM public.majordhome_documents_questions WHERE question LIKE 'ESSAI1205%';
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION 'essai (4) : lecture sans utilisateur : % ligne(s)', v_n; END IF;
  ok := false;
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM 1 FROM public.majordhome_documents_questions LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION 'essai (4) : anon lit la vue des questions'; END IF;
  -- écriture directe refusée, même à l'administrateur
  ok := false;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.majordhome_documents_questions SET question = 'ESSAI1205 réécrite' WHERE id = v_q_modele;
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION 'essai (4) : l''administrateur réécrit une question par la vue'; END IF;

  -- ── (5) signaler : jamais d'une autre entreprise ───────────────────────────────────────────────────────────
  ok := public.documents_question_signaler(v_cimaj, v_q_client, v_autre, 'ESSAI1205');
  IF ok IS NOT FALSE OR (SELECT signalee_at FROM majordhome.documents_questions WHERE id = v_q_client) IS NOT NULL THEN
    RAISE EXCEPTION 'essai (5) : Cimaj signale une question de Mayer';
  END IF;
  ok := false;
  BEGIN PERFORM public.documents_question_signaler(v_mayer, v_q_client, v_autre, 'ESSAI1205'); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'essai (5) : un membre de Cimaj signale chez Mayer'; END IF;
  ok := public.documents_question_signaler(v_mayer, v_q_client, v_tech2, 'ESSAI1205 page fausse');
  SELECT * INTO ligne FROM majordhome.documents_questions WHERE id = v_q_client;
  IF ok IS NOT TRUE OR ligne.signalee_par <> v_tech2 OR ligne.signalement <> 'ESSAI1205 page fausse' THEN
    RAISE EXCEPTION 'essai (5) : signalement d''un collègue refusé';
  END IF;

  -- ── (6) état de la documentation d'un vrai client ──────────────────────────────────────────────────────────
  SELECT count(*), count(*) FILTER (WHERE documents > 0) INTO v_n, v_n2 FROM public.documents_question_etat_client(v_mayer, v_client);
  IF v_n = 0 OR v_n2 = 0 THEN RAISE EXCEPTION 'essai (6) : % appareil(s), % documenté(s) pour un client documenté', v_n, v_n2; END IF;
  IF EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_mayer, v_client) x
             WHERE NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.id = x.equipment_id AND e.project_id = v_projet)) THEN
    RAISE EXCEPTION 'essai (6) : un appareil rendu n''est pas au client';
  END IF;
  IF EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_mayer, v_client) x, unnest(x.sources_en_attente) sid
             WHERE NOT EXISTS (SELECT 1 FROM majordhome.equipment_documents ed WHERE ed.id = sid AND ed.org_id = v_mayer)) THEN
    RAISE EXCEPTION 'essai (6) : une ligne à préparer n''est pas de Mayer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_cimaj, v_client))
     OR EXISTS (SELECT 1 FROM public.documents_question_etat_client(v_mayer, v_client_cimaj))
     OR EXISTS (SELECT 1 FROM public.documents_question_etat_client(NULL, v_client)) THEN
    RAISE EXCEPTION 'essai (6) : état rendu pour le client d''une autre entreprise ou sans entreprise';
  END IF;

  -- ── (7) appareils servis par un document, documents partagés entre les deux entreprises ─────────────────────
  IF NOT EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, ARRAY[v_doc_mayer])) THEN
    RAISE EXCEPTION 'essai (7) : aucun appareil pour un document de Mayer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_cimaj, ARRAY[v_doc_mayer])) THEN
    RAISE EXCEPTION 'essai (7) : Cimaj voit les appareils d''un document que seule Mayer rattache';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_cimaj, ARRAY[v_doc_partage])) THEN
    RAISE EXCEPTION 'essai (7) : Cimaj ne voit pas ses propres appareils d''un document partagé';
  END IF;
  -- avec un client : seulement ses appareils, et jamais le client d'une autre entreprise
  SELECT array_agg(DISTINCT s.rag_document_id) INTO v_ids FROM majordhome.equipments e
    JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = v_mayer
    JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = v_mayer
  WHERE e.project_id = v_projet;
  IF NOT EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, v_ids, v_client)) THEN
    RAISE EXCEPTION 'essai (7) : aucun appareil du client pour ses propres documents';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_cimaj, v_ids, v_client))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, v_ids, v_client_cimaj))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(NULL, v_ids, v_client))
     OR EXISTS (SELECT 1 FROM public.rag_documents_appareils(v_mayer, ARRAY[gen_random_uuid()])) THEN
    RAISE EXCEPTION 'essai (7) : appareils rendus pour une autre entreprise, son client, ou un document inconnu';
  END IF;

  RAISE EXCEPTION 'ESSAI_OK questions (1)-(7)';
END $essai$;
