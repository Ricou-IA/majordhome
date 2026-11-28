-- assert-org-settings-cle-reservee.sql — vérifie 20261130_1_org_settings_cle_reservee.sql.
-- org_update_settings ne change plus settings.modules (palier et interrupteurs = Baikal seul, via org_set_modules) :
-- un patch qui porte `modules` n'est accepté que s'il est identique à la valeur enregistrée.
-- Impersonation : SET LOCAL ROLE authenticated + request.jwt.claim(s). Le bloc s'exécute dans une transaction annulée
-- en cas d'échec ; les écritures de test sont remises en l'état en fin de bloc.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid;            -- org_admin actif de Mayer
  v_simple uuid;           -- membre de Mayer qui n'est pas org_admin
  v_avant jsonb; v_apres jsonb; v_modules jsonb; v_res jsonb;
  ok boolean; v_msg text; v_n int;
BEGIN
  SELECT om.user_id INTO v_admin FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_simple FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role <> 'org_admin' AND om.status = 'active' LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'fixture : il faut un org_admin Mayer'; END IF;
  SELECT settings INTO v_avant FROM core.organizations WHERE id = v_mayer;
  v_modules := v_avant->'modules';
  IF v_modules IS NULL THEN RAISE EXCEPTION 'fixture : Mayer sans settings.modules dans le snapshot'; END IF;

  -- Conditions de prod absentes du snapshot : droit UPDATE(settings) pour authenticated sur la table et sur la vue
  -- publique security_invoker (pas de RLS dans le harnais : c'est le déclencheur qui est éprouvé).
  GRANT UPDATE (settings, name) ON core.organizations TO authenticated;
  IF to_regclass('public.organizations') IS NULL THEN
    EXECUTE 'CREATE VIEW public.organizations WITH (security_invoker = true) AS SELECT * FROM core.organizations';
  END IF;
  GRANT SELECT ON public.organizations TO authenticated;
  GRANT UPDATE (settings, name) ON public.organizations TO authenticated;

  -- (d) droits : anon et PUBLIC n'exécutent pas, authenticated oui
  IF has_function_privilege('anon', 'public.org_update_settings(uuid,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION '(d) anon exécute org_update_settings'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.org_update_settings(uuid,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION '(d) authenticated n''exécute plus org_update_settings'; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- (a) un patch sans `modules` passe
  v_res := public.org_update_settings(v_mayer, '{"brand_name":"Essai cle reservee"}'::jsonb);
  IF v_res->>'brand_name' IS DISTINCT FROM 'Essai cle reservee' THEN RAISE EXCEPTION '(a) patch simple non appliqué : %', v_res->>'brand_name'; END IF;

  -- (b) un patch `modules` identique à l'enregistré passe (l'écran peut renvoyer l'objet complet)
  v_res := public.org_update_settings(v_mayer, jsonb_build_object('modules', v_modules));
  IF v_res->'modules' IS DISTINCT FROM v_modules THEN RAISE EXCEPTION '(b) modules modifiés par un patch identique'; END IF;

  -- (c) un patch `modules` différent est refusé 42501 / cle_reservee, rien n'est écrit
  ok := false;
  BEGIN
    PERFORM public.org_update_settings(v_mayer, '{"modules":{"ia":true}}'::jsonb);
  EXCEPTION WHEN SQLSTATE '42501' THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; ok := (v_msg = 'cle_reservee');
  END;
  IF NOT ok THEN RAISE EXCEPTION '(c) patch modules différent non refusé par cle_reservee (message : %)', v_msg; END IF;
  -- même refus quand le patch mêle une clé permise et `modules` différent, et ne laisse rien passer
  ok := false;
  BEGIN
    PERFORM public.org_update_settings(v_mayer, jsonb_build_object('brand_name', 'Autre', 'modules', v_modules || '{"ia":true}'::jsonb));
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(c) patch mixte non refusé'; END IF;
  -- retirer la clé (valeur JSON null) est aussi un changement
  ok := false;
  BEGIN
    PERFORM public.org_update_settings(v_mayer, '{"modules":null}'::jsonb);
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(c) modules:null non refusé'; END IF;

  RESET ROLE;
  SELECT settings INTO v_apres FROM core.organizations WHERE id = v_mayer;
  IF v_apres->'modules' IS DISTINCT FROM v_modules THEN RAISE EXCEPTION '(c) settings.modules a bougé malgré le refus'; END IF;
  IF v_apres->>'brand_name' IS DISTINCT FROM 'Essai cle reservee' THEN RAISE EXCEPTION '(c) le patch mixte refusé a écrit brand_name'; END IF;

  -- (e) les gardes d'origine tiennent : non-membre, membre non admin, org inconnue
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.org_update_settings(v_mayer, '{"brand_name":"x"}'::jsonb); EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(e) un non-membre écrit les settings'; END IF;
  RESET ROLE;
  IF v_simple IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub', v_simple::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_simple, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    ok := false;
    BEGIN PERFORM public.org_update_settings(v_mayer, '{"brand_name":"x"}'::jsonb); EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
    IF NOT ok THEN RAISE EXCEPTION '(e) un membre non org_admin écrit les settings'; END IF;
    RESET ROLE;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.org_update_settings(gen_random_uuid(), '{"brand_name":"x"}'::jsonb); EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION '(e) org inconnue : le refus de non-membre a disparu'; END IF;
  RESET ROLE;

  -- (f) patch NULL, tableau, scalaire : refusés patch_invalide, réglages intacts
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOREACH v_msg IN ARRAY ARRAY['NULL', '[1]', '"x"', '12', 'true'] LOOP
    ok := false;
    BEGIN
      IF v_msg = 'NULL' THEN PERFORM public.org_update_settings(v_mayer, NULL);
      ELSE PERFORM public.org_update_settings(v_mayer, v_msg::jsonb); END IF;
    EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
    END;
    IF NOT ok THEN RAISE EXCEPTION '(f) patch % non refusé en patch_invalide', v_msg; END IF;
  END LOOP;
  RESET ROLE;
  SELECT settings INTO v_apres FROM core.organizations WHERE id = v_mayer;
  IF v_apres->'modules' IS DISTINCT FROM v_modules OR jsonb_typeof(v_apres) <> 'object' THEN RAISE EXCEPTION '(f) réglages abîmés par un patch invalide'; END IF;

  -- (g) org_admin SUSPENDU refusé
  UPDATE core.organization_members SET status = 'suspended' WHERE user_id = v_admin AND org_id = v_mayer;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION '(g) fixture : adhésion de l''admin introuvable'; END IF;
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN PERFORM public.org_update_settings(v_mayer, '{"brand_name":"x"}'::jsonb); EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
  RESET ROLE;
  UPDATE core.organization_members SET status = 'active' WHERE user_id = v_admin AND org_id = v_mayer;
  IF NOT ok THEN RAISE EXCEPTION '(g) un org_admin suspendu écrit les settings'; END IF;

  -- (h) UPDATE direct de core.organizations.settings (PostgREST) : modules changé refusé, brand_name passe
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN
    UPDATE core.organizations SET settings = settings || '{"modules":{"ia":true}}'::jsonb WHERE id = v_mayer;
  EXCEPTION WHEN SQLSTATE '42501' THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; ok := (v_msg = 'cle_reservee');
  END;
  IF NOT ok THEN RAISE EXCEPTION '(h) UPDATE direct de modules non refusé (core)'; END IF;
  ok := false;
  BEGIN
    UPDATE core.organizations SET settings = settings - 'modules' WHERE id = v_mayer;
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(h) retrait direct de modules non refusé (core)'; END IF;
  UPDATE core.organizations SET settings = settings || '{"brand_name":"Direct ok"}'::jsonb WHERE id = v_mayer;
  -- (h') même chose par la vue publique
  ok := false;
  BEGIN
    UPDATE public.organizations SET settings = settings || '{"modules":{"ia":true}}'::jsonb WHERE id = v_mayer;
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(h) UPDATE de modules non refusé par la vue publique'; END IF;
  UPDATE public.organizations SET settings = settings || '{"brand_name":"Vue ok"}'::jsonb WHERE id = v_mayer;
  RESET ROLE;
  SELECT settings INTO v_apres FROM core.organizations WHERE id = v_mayer;
  IF v_apres->'modules' IS DISTINCT FROM v_modules OR v_apres->>'brand_name' IS DISTINCT FROM 'Vue ok' THEN
    RAISE EXCEPTION '(h) état inattendu après les UPDATE directs';
  END IF;

  -- (i) service_role passe (jeton service_role) ; sans aucun jeton (postgres) passe
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  UPDATE core.organizations SET settings = settings || '{"modules":{"ia_test":true}}'::jsonb WHERE id = v_mayer;
  IF to_regprocedure('public.org_set_modules(uuid,jsonb,text)') IS NOT NULL THEN
    PERFORM public.org_set_modules(v_mayer, '{"maintenance": true}'::jsonb, 'assert');
    SELECT settings INTO v_apres FROM core.organizations WHERE id = v_mayer;
    IF (v_apres->'modules'->>'maintenance')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(i) org_set_modules n''a pas écrit'; END IF;
  ELSE
    RAISE NOTICE '(i) org_set_modules absente du cluster : rejouer avec --migration 20260926_1';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE core.organizations SET settings = settings || '{"modules":{"ia_test2":true}}'::jsonb WHERE id = v_mayer;

  -- remise en l'état
  UPDATE core.organizations SET settings = v_avant WHERE id = v_mayer;
  RAISE NOTICE 'org_update_settings cle reservee : OK';
END;
$$;
