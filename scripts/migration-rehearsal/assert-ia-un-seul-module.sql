-- assert-ia-un-seul-module.sql — vérifie 20261208_1_ia_un_seul_module.sql : la garde de l'Assistant ne demande plus
-- que le module IA (`ia_service`, booléen JSON strict) ; l'ancienne clé `exploration_base` n'ouvre plus rien.
-- Le reste de la garde (administrateur actif, une organisation, profil rangé) est éprouvé par assert-assistant-base.sql.
-- Fixtures annulées (ROLLBACK).
BEGIN;

CREATE FUNCTION pg_temp.tente(p_user uuid, p_org uuid) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.assistant_base_lire(p_org, 'select 1 as un')::text;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN 'OK:' || v_res;
    WHEN OTHERS THEN RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  v_x uuid; v_y uuid; v_z uuid;
  v_ax uuid := gen_random_uuid(); v_ay uuid := gen_random_uuid(); v_az uuid := gen_random_uuid();
  r text;
BEGIN
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA X', '{"modules":{"ia_service":true}}') RETURNING id INTO v_x;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA Y', '{"modules":{"ia_service":"true"}}') RETURNING id INTO v_y;
  INSERT INTO core.organizations (name, settings) VALUES ('ASSERT IA Z', '{"modules":{"exploration_base":true,"questions_documents":true,"assistant":true}}') RETURNING id INTO v_z;
  INSERT INTO core.profiles (id, org_id, full_name, app_role) VALUES
    (v_ax, v_x, 'Admin X', 'org_admin'), (v_ay, v_y, 'Admin Y', 'org_admin'), (v_az, v_z, 'Admin Z', 'org_admin');
  DELETE FROM core.organization_members WHERE user_id IN (v_ax, v_ay, v_az);
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES
    (v_x, v_ax, 'org_admin', 'active'), (v_y, v_ay, 'org_admin', 'active'), (v_z, v_az, 'org_admin', 'active');

  -- (1) le module IA seul suffit
  r := pg_temp.tente(v_ax, v_x);
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION '(1) ia_service seul devrait ouvrir l''Assistant : %', r; END IF;
  -- (2) booléen strict : la valeur texte "true" n'ouvre rien
  r := pg_temp.tente(v_ay, v_y);
  IF r NOT LIKE 'ERR:42501:%module_ferme%' THEN RAISE EXCEPTION '(2) ia_service en texte : %', r; END IF;
  -- (3) les anciennes clés, sans ia_service, n'ouvrent rien
  r := pg_temp.tente(v_az, v_z);
  IF r NOT LIKE 'ERR:42501:%module_ferme%' THEN RAISE EXCEPTION '(3) anciennes clés sans ia_service : %', r; END IF;
  -- (4) droits inchangés
  IF has_function_privilege('anon', 'majordhome.assistant_base_garde(uuid)', 'EXECUTE') THEN RAISE EXCEPTION '(4) anon exécute la garde'; END IF;
  IF NOT has_function_privilege('authenticated', 'majordhome.assistant_base_garde(uuid)', 'EXECUTE') THEN RAISE EXCEPTION '(4) authenticated n''exécute plus la garde'; END IF;
  IF position('exploration_base' in pg_get_functiondef('majordhome.assistant_base_garde(uuid)'::regprocedure)) > 0 THEN RAISE EXCEPTION '(4) la garde cite encore exploration_base'; END IF;
  RAISE NOTICE 'ASSERT_OK ia un seul module (1)-(4)';
END $$;

ROLLBACK;
