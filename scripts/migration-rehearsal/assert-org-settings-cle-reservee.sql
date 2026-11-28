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
  ok boolean; v_msg text;
BEGIN
  SELECT om.user_id INTO v_admin FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_simple FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role <> 'org_admin' AND om.status = 'active' LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'fixture : il faut un org_admin Mayer'; END IF;
  SELECT settings INTO v_avant FROM core.organizations WHERE id = v_mayer;
  v_modules := v_avant->'modules';
  IF v_modules IS NULL THEN RAISE EXCEPTION 'fixture : Mayer sans settings.modules dans le snapshot'; END IF;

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

  -- remise en l'état
  UPDATE core.organizations SET settings = v_avant WHERE id = v_mayer;
  RAISE NOTICE 'org_update_settings cle reservee : OK';
END;
$$;
