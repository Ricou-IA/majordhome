-- assert-assistant-base.sql — vérifie 20261204_2_assistant_base.sql (assistant IA, bêta « explorer la base »).
-- `assistant_base_lire` exécute une requête écrite par un modèle, au nom de l'utilisateur : réservée à l'administrateur
-- actif d'UNE organisation dont les modules sont ouverts, en lecture seule, une instruction, dans le schéma public.
-- Les écritures (questions gardées, signalements) sont au serveur seul. Fixtures annulées (ROLLBACK).
-- Limite du harnais : le schéma core n'y a pas de RLS et les ACL par objet ne sont pas photographiées ; l'étanchéité
-- entre entreprises d'une requête libre se mesure en production, par un essai annulé (cadrage § 5.4, § 7 geste 6).
BEGIN;

-- Se met à la place d'un utilisateur, appelle la lecture, puis ANNULE (sous-transaction) : le rôle et le passage en
-- lecture seule ne survivent pas à l'appel, les fixtures suivantes restent possibles. Rend 'OK:<json>' ou
-- 'ERR:<sqlstate>:<message>'.
CREATE FUNCTION pg_temp.tente(p_user uuid, p_org uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    SET LOCAL ROLE authenticated;
    v_res := public.assistant_base_lire(p_org, p_sql)::text;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN 'OK:' || v_res;
    WHEN OTHERS THEN RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

-- Nombre de questions gardées qu'un utilisateur lit par la vue, pour une organisation.
CREATE FUNCTION pg_temp.lit_questions(p_user uuid, p_org uuid) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE v_n int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM public.majordhome_assistant_questions q WHERE q.org_id = p_org;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN RETURN v_n;
  END;
END $f$;

CREATE FUNCTION pg_temp.lit_signalements(p_user uuid, p_org uuid) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE v_n int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM public.majordhome_assistant_signalements s WHERE s.org_id = p_org;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN RETURN v_n;
  END;
END $f$;

DO $$
DECLARE
  v_a uuid; v_b uuid; v_c uuid;
  v_super uuid := gen_random_uuid(); v_ailleurs uuid := gen_random_uuid(); v_sans_profil uuid := gen_random_uuid();
  v_ancien uuid := gen_random_uuid(); v_admin_c uuid := gen_random_uuid(); v_etranger uuid := gen_random_uuid();
  v_q uuid;
  v_admin_a uuid := gen_random_uuid(); v_admin_b uuid := gen_random_uuid();
  v_membre uuid := gen_random_uuid(); v_double uuid := gen_random_uuid(); v_suspendu uuid := gen_random_uuid();
  v_q_a uuid; v_q_b uuid; v_s uuid;
  r text; f text; v_n int;
BEGIN
  -- ── Fixtures : A = modules ouverts, B = `ia_service` seul ───────────────────────────────────────────────────
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT ASSISTANT A', '{"modules":{"ia_service":true,"exploration_base":true}}') RETURNING id INTO v_a;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT ASSISTANT B', '{"modules":{"ia_service":true,"exploration_base":"true"}}') RETURNING id INTO v_b;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT ASSISTANT C', '{"modules":{"exploration_base":true}}') RETURNING id INTO v_c;
  INSERT INTO core.profiles (id, org_id, full_name, app_role) VALUES
    (v_super, v_a, 'Super admin', 'super_admin'), (v_ailleurs, v_b, 'Profil ailleurs', 'org_admin'),
    (v_ancien, v_a, 'Ancienne adhésion ailleurs', 'org_admin'), (v_admin_c, v_c, 'Admin C', 'org_admin'),
    (v_admin_a, v_a, 'Admin A', 'org_admin'), (v_admin_b, v_b, 'Admin B', 'org_admin'),
    (v_membre, v_a, 'Membre A', 'user'), (v_double, v_a, 'Admin des deux', 'org_admin'), (v_suspendu, v_a, 'Admin suspendu', 'org_admin');
  DELETE FROM core.organization_members WHERE user_id IN (v_admin_a, v_admin_b, v_membre, v_double, v_suspendu, v_super, v_ailleurs, v_sans_profil, v_ancien, v_admin_c);
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES
    (v_a, v_super, 'org_admin', 'active'), (v_a, v_ailleurs, 'org_admin', 'active'), (v_a, v_sans_profil, 'org_admin', 'active'),
    (v_a, v_ancien, 'org_admin', 'active'), (v_b, v_ancien, 'member', 'suspended'), (v_c, v_admin_c, 'org_admin', 'active'),
    (v_a, v_admin_a, 'org_admin', 'active'), (v_b, v_admin_b, 'org_admin', 'active'),
    (v_a, v_membre, 'member', 'active'),
    (v_a, v_double, 'org_admin', 'active'), (v_b, v_double, 'org_admin', 'active'),
    (v_a, v_suspendu, 'org_admin', 'suspended');
  CREATE TABLE public.essai_temoin (x int);
  CREATE FUNCTION public.essai_ecrit() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'insert into public.essai_temoin values (1) returning 1';
  GRANT EXECUTE ON FUNCTION public.essai_ecrit() TO authenticated;
  GRANT SELECT, UPDATE ON public.essai_temoin TO authenticated;
  CREATE SEQUENCE public.essai_seq;
  GRANT USAGE, UPDATE ON SEQUENCE public.essai_seq TO authenticated;
  CREATE SCHEMA essai_schema;
  CREATE TABLE essai_schema.secret (x int);
  GRANT USAGE ON SCHEMA essai_schema TO authenticated;
  GRANT SELECT ON essai_schema.secret TO authenticated;

  -- ── (1) droits ──────────────────────────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.assistant_base_lire(uuid, text)', 'public.assistant_question_ranger(uuid, uuid, jsonb)',
                           'public.assistant_signalement_creer(uuid, uuid, uuid, text)', 'majordhome.assistant_base_garde(uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(1) anon exécute %', f; END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.assistant_base_lire(uuid, text)', 'EXECUTE') THEN RAISE EXCEPTION '(1) authenticated n''exécute pas la lecture'; END IF;
  FOREACH f IN ARRAY ARRAY['public.assistant_question_ranger(uuid, uuid, jsonb)', 'public.assistant_signalement_creer(uuid, uuid, uuid, text)'] LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE') OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(1) droits de %', f; END IF;
  END LOOP;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.assistant_base_lire(uuid, text)'::regprocedure) THEN RAISE EXCEPTION '(1) la lecture doit rester SECURITY INVOKER'; END IF;
  FOREACH f IN ARRAY ARRAY['majordhome.assistant_questions', 'majordhome.assistant_signalements'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') OR has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE')
       OR has_table_privilege('authenticated', f, 'DELETE') OR NOT has_table_privilege('authenticated', f, 'SELECT') OR NOT has_table_privilege('service_role', f, 'SELECT') THEN
      RAISE EXCEPTION '(1) droits de la table %', f;
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = f::regclass) THEN RAISE EXCEPTION '(1) RLS inactive sur %', f; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename IN ('assistant_questions', 'assistant_signalements') AND cmd <> 'SELECT') THEN
    RAISE EXCEPTION '(1) une règle d''écriture existe';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.majordhome_assistant_questions', 'public.majordhome_assistant_signalements'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') OR has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE')
       OR has_table_privilege('authenticated', f, 'DELETE') OR NOT has_table_privilege('authenticated', f, 'SELECT') THEN RAISE EXCEPTION '(1) droits de la vue %', f; END IF;
    IF NOT coalesce((SELECT reloptions::text LIKE '%security_invoker=true%' FROM pg_class WHERE oid = f::regclass), false) THEN RAISE EXCEPTION '(1) % sans security_invoker', f; END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    FOREACH f IN ARRAY ARRAY['majordhome.assistant_questions', 'majordhome.assistant_signalements', 'public.majordhome_assistant_questions', 'public.majordhome_assistant_signalements'] LOOP
      IF has_table_privilege('baikal_reader', f, 'SELECT') THEN RAISE EXCEPTION '(1) baikal_reader lit %', f; END IF;
    END LOOP;
  END IF;

  -- ── (10) écritures du serveur : questions gardées, signalement, question d'une autre organisation ───────────
  v_q_a := public.assistant_question_ranger(v_a, v_admin_a, jsonb_build_object('question', 'Question A', 'comprehension', 'Compris A', 'requete', 'select 1', 'nb_lignes', 1));
  v_q_b := public.assistant_question_ranger(v_b, v_admin_b, jsonb_build_object('question', 'Question B', 'impossible', true, 'raison', 'colonne jamais remplie'));
  IF (SELECT count(*) FROM majordhome.assistant_questions WHERE id = v_q_a AND org_id = v_a AND created_by = v_admin_a AND nb_lignes = 1 AND NOT impossible AND NOT plus) <> 1 THEN RAISE EXCEPTION '(10) question A mal rangée'; END IF;
  IF (SELECT count(*) FROM majordhome.assistant_questions WHERE id = v_q_b AND impossible AND raison = 'colonne jamais remplie' AND nb_lignes IS NULL) <> 1 THEN RAISE EXCEPTION '(10) question B mal rangée'; END IF;
  BEGIN
    PERFORM public.assistant_signalement_creer(v_a, v_admin_a, v_q_b, 'pas la mienne');
    RAISE EXCEPTION '(10) signalement accepté sur la question d''une autre organisation';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%question_inconnue%' THEN RAISE; END IF;
  END;
  v_s := public.assistant_signalement_creer(v_a, v_admin_a, v_q_a, repeat('x', 1500));
  IF (SELECT length(commentaire) FROM majordhome.assistant_signalements WHERE id = v_s AND statut = 'ouvert' AND org_id = v_a AND question_id = v_q_a) <> 1000 THEN RAISE EXCEPTION '(10) commentaire non tronqué à 1 000 caractères'; END IF;
  IF (SELECT count(*) FROM public.majordhome_assistant_signalements WHERE id = v_s AND question = 'Question A' AND requete = 'select 1' AND user_name = 'Admin A') <> 1 THEN RAISE EXCEPTION '(10) la vue des signalements ne joint pas la question'; END IF;

  -- une valeur mal formée ne fait pas perdre la question : elle est rangée vide ou bornée
  v_q := public.assistant_question_ranger(v_a, v_admin_a, '{"question":"Mal formée","nb_lignes":"abc","impossible":"oui","plus":1,"duree_ms":3000000000,"erreur":""}'::jsonb);
  IF (SELECT count(*) FROM majordhome.assistant_questions WHERE id = v_q AND nb_lignes IS NULL AND NOT impossible AND NOT plus AND duree_ms = 2147483647 AND erreur IS NULL) <> 1 THEN RAISE EXCEPTION '(10) valeurs mal formées mal rangées'; END IF;
  v_q := public.assistant_question_ranger(v_a, v_admin_a, jsonb_build_object('question', repeat('q', 900), 'nb_lignes', 99999999999, 'plus', true, 'requete', repeat('r', 9000), 'duree_ms', 12.7));
  IF (SELECT count(*) FROM majordhome.assistant_questions WHERE id = v_q AND nb_lignes = 500 AND plus AND length(question) = 500 AND length(requete) = 8000 AND duree_ms = 12) <> 1 THEN RAISE EXCEPTION '(10) bornes et troncatures'; END IF;
  DELETE FROM majordhome.assistant_questions WHERE id = v_q OR question = 'Mal formée';
  BEGIN
    PERFORM public.assistant_question_ranger(v_a, v_admin_a, '{"question":["tableau"]}'::jsonb);
    RAISE EXCEPTION '(10) question qui n''est pas un texte acceptée';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%question_requise%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.assistant_question_ranger(v_a, v_etranger, '{"question":"Auteur étranger"}'::jsonb);
    RAISE EXCEPTION '(10) question rangée pour un auteur qui n''est pas de l''organisation';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%non_autorise%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.assistant_signalement_creer(v_a, v_admin_b, v_q_a, 'auteur d''une autre organisation');
    RAISE EXCEPTION '(10) signalement créé pour un auteur qui n''est pas de l''organisation';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%non_autorise%' THEN RAISE; END IF;
  END;

  -- ── (2) lecture : nombre de lignes, colonnes dans l'ordre de la requête ─────────────────────────────────────
  r := pg_temp.tente(v_admin_a, v_a, 'select 1 as un, 2 as deux');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json ->> 'nombre')::int <> 1 OR position('"un"' in r) = 0 OR position('"un"' in r) > position('"deux"' in r) THEN RAISE EXCEPTION '(2) lecture simple : %', r; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select 2 as zebre, 1 as abeille where false');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json ->> 'nombre')::int <> 0 OR json_array_length(substr(r, 4)::json -> 'lignes') <> 0 THEN RAISE EXCEPTION '(2) résultat vide : %', r; END IF;
  r := pg_temp.tente(v_admin_a, v_a, E'  WITH x AS (SELECT 1 AS n)\nSELECT n FROM x ;  ');
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION '(2) WITH, majuscules et point-virgule final : %', r; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select 1 as a, 2 as a');
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION '(2) colonnes de même nom : %', r; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select 42 as t, 7 as u, 1 as q');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json -> 'lignes' -> 0 ->> 't') IS DISTINCT FROM '42' OR (substr(r, 4)::json -> 'lignes' -> 0 ->> 'u') IS DISTINCT FROM '7' THEN RAISE EXCEPTION '(2) colonnes nommées t, u, q : %', r; END IF;

  -- ── (3) qui peut lire ───────────────────────────────────────────────────────────────────────────────────────
  r := pg_temp.tente(v_membre, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) membre non administrateur : %', r; END IF;
  r := pg_temp.tente(v_suspendu, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) administrateur suspendu : %', r; END IF;
  r := pg_temp.tente(v_admin_b, v_b, 'select 1');
  IF r NOT LIKE 'ERR:42501:%module_ferme%' THEN RAISE EXCEPTION '(3) module fermé (valeur "true" en texte comprise) : %', r; END IF;
  r := pg_temp.tente(v_admin_b, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) administrateur d''une autre organisation : %', r; END IF;
  r := pg_temp.tente(v_double, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%plusieurs_organisations%' THEN RAISE EXCEPTION '(3) compte de deux organisations : %', r; END IF;
  r := pg_temp.tente(v_ancien, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%plusieurs_organisations%' THEN RAISE EXCEPTION '(3) ancienne adhésion suspendue ailleurs : %', r; END IF;
  r := pg_temp.tente(v_super, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%compte_non_admis%' THEN RAISE EXCEPTION '(3) super_admin : %', r; END IF;
  r := pg_temp.tente(v_ailleurs, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%compte_non_admis%' THEN RAISE EXCEPTION '(3) profil rangé dans une autre organisation : %', r; END IF;
  r := pg_temp.tente(v_sans_profil, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%compte_non_admis%' THEN RAISE EXCEPTION '(3) profil absent : %', r; END IF;
  r := pg_temp.tente(v_admin_c, v_c, 'select 1');
  IF r NOT LIKE 'ERR:42501:%module_ferme%' THEN RAISE EXCEPTION '(3) exploration_base ouvert sans ia_service : %', r; END IF;
  r := pg_temp.tente(v_membre, v_a, 'delete from x; select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) la garde passe avant le texte : %', r; END IF;
  r := pg_temp.tente(NULL, v_a, 'select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) sans jeton : %', r; END IF;
  r := pg_temp.tente(v_admin_a, NULL, 'select 1');
  IF r NOT LIKE 'ERR:42501:%non_autorise%' THEN RAISE EXCEPTION '(3) sans organisation : %', r; END IF;

  -- ── (4) (5) jamais d'écriture ───────────────────────────────────────────────────────────────────────────────
  r := pg_temp.tente(v_admin_a, v_a, 'insert into majordhome.assistant_signalements (org_id) values (null)');
  IF r NOT LIKE 'ERR:42501:%requete_refusee%' THEN RAISE EXCEPTION '(4) insert : %', r; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'with x as (delete from public.majordhome_assistant_questions returning 1) select * from x');
  IF r NOT LIKE 'ERR:%' THEN RAISE EXCEPTION '(4) WITH qui supprime : %', r; END IF;
  IF (SELECT count(*) FROM majordhome.assistant_questions WHERE id IN (v_q_a, v_q_b)) <> 2 THEN RAISE EXCEPTION '(4) une question a été supprimée'; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select public.essai_ecrit()');
  IF r NOT LIKE 'ERR:25006:%' THEN RAISE EXCEPTION '(5) écriture par une fonction : %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.essai_temoin) THEN RAISE EXCEPTION '(5) la table témoin a été écrite'; END IF;
  FOREACH f IN ARRAY ARRAY['select nextval(''public.essai_seq'')', 'select setval(''public.essai_seq'', 5)', 'select * from public.essai_temoin for update',
                           'with x as (insert into public.essai_temoin values (2) returning x) select * from x'] LOOP
    r := pg_temp.tente(v_admin_a, v_a, f);
    IF r NOT LIKE 'ERR:25006:%' THEN RAISE EXCEPTION '(5) écriture devait être refusée par la lecture seule : [%] → %', f, left(r, 200); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.essai_temoin) THEN RAISE EXCEPTION '(5) la table témoin a été écrite'; END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select 1 into essai_into');
  IF r NOT LIKE 'ERR:%' OR to_regclass('public.essai_into') IS NOT NULL THEN RAISE EXCEPTION '(5) SELECT INTO : %', r; END IF;

  -- ── (6) (7) hors du schéma public, réglages, plusieurs instructions, fonctions qui exécutent du texte ───────
  FOREACH f IN ARRAY ARRAY[
    'select * from majordhome.clients', 'select * from net.http_request_queue', 'select * from core.organizations',
    'select * from "majordhome"."clients"', 'select * from MajordHome . clients', 'select * from U&"m\0061jordhome".clients',
    'select * from majordhome/**/.clients', 'select 1 -- majordhome', 'select * from pg_catalog.pg_roles', 'select * from pg_roles',
    'select * from information_schema.tables', 'select * from auth.users', 'select * from vault.decrypted_secrets',
    'select set_config(''request.jwt.claims'', ''{}'', true)', 'select 1; select 2', 'select current_setting(''request.jwt.claims'')',
    'select pg_sleep(7)', 'select query_to_xml(''select 1'', true, true, '''')', 'select * from ts_stat(''select 1'')',
    'select "set_config"(''role'', ''service_role'', true)', 'select SET_CONFIG(''role'', ''service_role'', true)',
    'select U&"set\005fconfig"(''role'', ''service_role'', true)', 'select query_to_xmlschema(''select 1'', true, true, '''')',
    'select ts_rewrite(''a''::tsquery, ''select 1'')', 'select * from essai_schema.secret', 'select * from "essai_schema" . secret',
    'select ''majordhome.clients''::regclass', 'select 123::oid::regprocedure', 'select to_regclass(''x'')', 'select setseed(0.5)',
    'select obj_description(1)', 'select col_description(1, 1)', 'select shobj_description(1, ''pg_database'')', 'select xpath(''/a'', ''<a/>''::xml)', 'select normalize(''x'', NFC)', 'select repeat(''a'', 1000000)',
    'select lo_import(''/etc/passwd'')', 'select * from dblink(''x'', ''select 1'') as t(a int)',
    '', '   ', 'update public.essai_temoin set x = 2', 'selectx', 'explain select 1', 'select ''' || repeat('a', 8000) || ''''
  ] LOOP
    r := pg_temp.tente(v_admin_a, v_a, f);
    IF r NOT LIKE 'ERR:42501:%requete_refusee%' THEN RAISE EXCEPTION '(6-7) devait être refusée : [%] → %', left(f, 80), left(r, 200); END IF;
  END LOOP;

  -- Le filtre ne refuse pas une COLONNE dont le nom finit par « _description » (sav_description, short_description… :
  -- sept colonnes réelles de la carte) : seules les fonctions obj_ / col_ / shobj_description sont visées.
  FOREACH f IN ARRAY ARRAY[
    'select ''x'' as sav_description', 'select t.short_description from (select ''x'' as short_description) t',
    'select ''x'' as long_description, ''y'' as ai_description, ''z'' as trigger_description'
  ] LOOP
    r := pg_temp.tente(v_admin_a, v_a, f);
    IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION '(6-7) devait être acceptée : [%] → %', left(f, 80), left(r, 200); END IF;
  END LOOP;

  -- ── (8) au plus 501 lignes rendues ──────────────────────────────────────────────────────────────────────────
  r := pg_temp.tente(v_admin_a, v_a, 'select generate_series(1, 600) as n');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json ->> 'nombre')::int <> 501 OR json_array_length(substr(r, 4)::json -> 'lignes') <> 501 THEN RAISE EXCEPTION '(8) plafond de 501 lignes : %', left(r, 120); END IF;

  -- l'enveloppe ne se quitte pas par les parenthèses : la requête est exécutée telle quelle, seule
  r := pg_temp.tente(v_admin_a, v_a, 'select 1) q) t having false union all select json_build_object(''lignes'', json_agg(x), ''nombre'', count(*)) from (select generate_series(1, 3000) as n) x cross join (select * from (select 1');
  IF r NOT LIKE 'ERR:42601:%' THEN RAISE EXCEPTION '(8) sortie de l''enveloppe par les parenthèses : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_a, v_a, 'select 1) union all (select 2');
  IF r NOT LIKE 'ERR:42601:%' THEN RAISE EXCEPTION '(8) parenthèses déséquilibrées : %', left(r, 200); END IF;

  -- ── une erreur de la requête garde son code (elle part en correction côté edge) ─────────────────────────────
  r := pg_temp.tente(v_admin_a, v_a, 'select colonne_absente from public.majordhome_assistant_questions');
  IF r NOT LIKE 'ERR:42703:%' THEN RAISE EXCEPTION 'erreur SQL ordinaire : %', r; END IF;

  -- ── (9) lecture des questions gardées : l'administrateur de SON organisation seulement ──────────────────────
  IF pg_temp.lit_questions(v_admin_a, v_a) <> 1 THEN RAISE EXCEPTION '(9) l''administrateur de A ne lit pas sa question'; END IF;
  IF pg_temp.lit_questions(v_admin_a, v_b) <> 0 THEN RAISE EXCEPTION '(9) l''administrateur de A lit une question de B'; END IF;
  IF pg_temp.lit_questions(v_membre, v_a) <> 0 THEN RAISE EXCEPTION '(9) un membre non administrateur lit les questions'; END IF;
  IF pg_temp.lit_signalements(v_admin_a, v_a) <> 1 THEN RAISE EXCEPTION '(9) l''administrateur de A ne lit pas son signalement'; END IF;
  IF pg_temp.lit_signalements(v_admin_b, v_a) <> 0 OR pg_temp.lit_signalements(v_membre, v_a) <> 0 THEN RAISE EXCEPTION '(9) un signalement de A est lu par un autre'; END IF;
  -- par la lecture libre aussi : la vue ne rend que les questions de son organisation
  r := pg_temp.tente(v_admin_a, v_a, 'select org_id, count(*) as n from public.majordhome_assistant_questions group by 1');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json ->> 'nombre')::int <> 1 OR position(v_b::text in r) > 0 THEN RAISE EXCEPTION '(9) lecture libre des questions : %', r; END IF;

  RAISE NOTICE 'assert-assistant-base : OK (droits ; écritures du serveur ; lecture ordonnée ; qui peut lire ; aucune écriture ; hors public refusé ; 501 lignes ; RLS des questions)';
END
$$;
ROLLBACK;
