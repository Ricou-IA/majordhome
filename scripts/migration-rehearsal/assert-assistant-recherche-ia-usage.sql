-- assert-assistant-recherche-ia-usage.sql — vérifie 20261130_4_assistant_recherche_ia_usage.sql
-- (public.assistant_recherche_lier_usage : écrit assistant_recherches.ia_usage_id). Chaîne : 20261130_2 puis 20261130_4.
-- Cas : (a) lien de même org accepté, (b) lien inter-org refusé, (c) recherche ou usage inconnu refusé, (d) droits,
-- (e) appel sous service_role, (f) un autre lien remplace le précédent (idempotent).
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_autre uuid;
  v_eq uuid;
  v_rech uuid; v_u1 uuid; v_u2 uuid; v_ua uuid;
  v_ok boolean;
  v_user uuid;
  v_lu uuid;
  f text := 'public.assistant_recherche_lier_usage(uuid, uuid)';
  g text := 'public.assistant_recherche_usage_lire(uuid)';
  fn text;
BEGIN
  SELECT om.org_id INTO v_autre FROM core.organization_members om WHERE om.org_id <> v_mayer AND om.status = 'active' LIMIT 1;
  IF v_autre IS NULL THEN RAISE EXCEPTION 'fixture : aucune autre org'; END IF;
  SELECT e.id INTO v_eq FROM majordhome.equipments e WHERE majordhome.project_org_id(e.project_id) = v_mayer LIMIT 1;
  IF v_eq IS NULL THEN RAISE EXCEPTION 'fixture : aucun équipement Mayer'; END IF;

  SELECT om.user_id INTO v_user FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  INSERT INTO majordhome.assistant_recherches (org_id, equipment_id, demande, created_by) VALUES (v_mayer, v_eq, 'essai lier usage', v_user) RETURNING id INTO v_rech;
  INSERT INTO majordhome.ia_usages (org_id, usage, statut, credits_reserves) VALUES (v_mayer, 'recherche_web', 'reservee', 45) RETURNING id INTO v_u1;
  INSERT INTO majordhome.ia_usages (org_id, usage, statut, credits_reserves) VALUES (v_mayer, 'recherche_web', 'reservee', 45) RETURNING id INTO v_u2;
  INSERT INTO majordhome.ia_usages (org_id, usage, statut, credits_reserves) VALUES (v_autre, 'recherche_web', 'reservee', 45) RETURNING id INTO v_ua;

  -- (d) droits (lier et lire)
  FOREACH fn IN ARRAY ARRAY[f, g] LOOP
    IF has_function_privilege('anon', fn, 'EXECUTE') THEN RAISE EXCEPTION '(d) anon exécute %', fn; END IF;
    IF has_function_privilege('authenticated', fn, 'EXECUTE') THEN RAISE EXCEPTION '(d) authenticated exécute %', fn; END IF;
    IF NOT has_function_privilege('service_role', fn, 'EXECUTE') THEN RAISE EXCEPTION '(d) service_role n''exécute pas %', fn; END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
               WHERE p.oid = fn::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION '(d) PUBLIC garde EXECUTE sur %', fn;
    END IF;
  END LOOP;

  -- (a) + (e) même org, sous service_role
  SET LOCAL ROLE service_role;
  PERFORM public.assistant_recherche_lier_usage(v_rech, v_u1);
  RESET ROLE;
  SELECT ia_usage_id INTO v_lu FROM majordhome.assistant_recherches WHERE id = v_rech;
  IF v_lu IS DISTINCT FROM v_u1 THEN RAISE EXCEPTION '(a) lien non posé'; END IF;

  -- (b) inter-org refusé, lien précédent intact
  v_ok := false;
  BEGIN PERFORM public.assistant_recherche_lier_usage(v_rech, v_ua);
  EXCEPTION WHEN SQLSTATE '42501' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(b) lien inter-org accepté'; END IF;
  SELECT ia_usage_id INTO v_lu FROM majordhome.assistant_recherches WHERE id = v_rech;
  IF v_lu IS DISTINCT FROM v_u1 THEN RAISE EXCEPTION '(b) le lien a bougé après un refus'; END IF;

  -- (c) inconnus refusés
  v_ok := false;
  BEGIN PERFORM public.assistant_recherche_lier_usage(gen_random_uuid(), v_u1);
  EXCEPTION WHEN SQLSTATE 'P0002' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(c) recherche inconnue acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.assistant_recherche_lier_usage(v_rech, gen_random_uuid());
  EXCEPTION WHEN SQLSTATE 'P0002' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(c) usage inconnu accepté'; END IF;
  v_ok := false;
  BEGIN PERFORM public.assistant_recherche_lier_usage(NULL, v_u1);
  EXCEPTION WHEN SQLSTATE 'P0002' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(c) NULL accepté'; END IF;

  -- (f) rejouable avec un autre usage de la même org
  PERFORM public.assistant_recherche_lier_usage(v_rech, v_u2);
  SELECT ia_usage_id INTO v_lu FROM majordhome.assistant_recherches WHERE id = v_rech;
  IF v_lu IS DISTINCT FROM v_u2 THEN RAISE EXCEPTION '(f) second lien non posé'; END IF;

  -- (g) lecture du lien
  IF public.assistant_recherche_usage_lire(v_rech) IS DISTINCT FROM v_u2 THEN RAISE EXCEPTION '(g) lecture du lien fausse'; END IF;
  IF public.assistant_recherche_usage_lire(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION '(g) lien lu pour une recherche inconnue'; END IF;

  DELETE FROM majordhome.assistant_recherches WHERE id = v_rech;
  DELETE FROM majordhome.ia_usages WHERE id IN (v_u1, v_u2, v_ua);
  RAISE NOTICE 'assert-assistant-recherche-ia-usage : OK (a)-(g)';
END $$;
