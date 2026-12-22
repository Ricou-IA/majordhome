-- assert-quote-aides-saisies.sql — vérifie 20270101_3. Crée ses devis sur des membres de la photo ; tout est annulé.
--   node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20270101_3_quote_aides_saisies.sql \
--     --assert scripts/migration-rehearsal/assert-quote-aides-saisies.sql
BEGIN;
DO $$
DECLARE
  f text; r text; n int; lu jsonb;
  v_org uuid; v_autre uuid; v_oui uuid; v_non uuid; m record;
  q uuid := gen_random_uuid(); q2 uuid := gen_random_uuid();
BEGIN
  -- A. Droits
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.quote_aides_saisies'::regclass) IS NOT TRUE THEN RAISE EXCEPTION 'sans RLS'; END IF;
  FOREACH r IN ARRAY ARRAY['anon', 'service_role', 'baikal_reader'] LOOP
    IF has_table_privilege(r, 'majordhome.quote_aides_saisies', 'SELECT') THEN RAISE EXCEPTION 'table lisible par %', r; END IF;
    FOREACH f IN ARRAY ARRAY['public.quote_aides_lire(uuid,uuid)', 'public.quote_aides_enregistrer(uuid,uuid,jsonb)'] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par %', f, r; END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_views WHERE definition ILIKE '%quote_aides_saisies%') THEN RAISE EXCEPTION 'une vue expose la saisie'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'majordhome.quote_aides_saisies'::regclass AND NOT tgisinternal) THEN RAISE EXCEPTION 'trigger inattendu'; END IF;

  -- B. Un membre qui fait des devis, un membre de la même organisation qui n'en fait pas, une autre organisation
  FOR m IN SELECT org_id, user_id FROM core.organization_members LOOP
    PERFORM set_config('request.jwt.claim.sub', m.user_id::text, true);
    IF majordhome.role_can(m.org_id, 'devis', 'create') OR majordhome.role_can(m.org_id, 'devis', 'edit') THEN
      IF v_oui IS NULL OR v_non IS NULL THEN v_oui := m.user_id; v_org := m.org_id;
        SELECT om.user_id INTO v_non FROM core.organization_members om WHERE om.org_id = v_org AND om.user_id <> v_oui
          AND NOT EXISTS (SELECT 1 FROM (SELECT set_config('request.jwt.claim.sub', om.user_id::text, true)) x
                          WHERE majordhome.role_can(v_org, 'devis', 'create') OR majordhome.role_can(v_org, 'devis', 'edit')) LIMIT 1;
      END IF;
    END IF;
  END LOOP;
  IF v_oui IS NULL THEN RAISE EXCEPTION 'aucun membre avec le droit devis dans la photo'; END IF;
  SELECT id INTO v_autre FROM core.organizations o WHERE id <> v_org
    AND NOT EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = o.id AND om.user_id = v_oui) LIMIT 1;
  IF v_autre IS NULL THEN v_autre := gen_random_uuid(); INSERT INTO core.organizations (id, name) VALUES (v_autre, 'Autre'); END IF;
  INSERT INTO majordhome.quotes (id, org_id, quote_number) VALUES (q, v_org, 'ESSAI-1'), (q2, v_autre, 'ESSAI-2');

  PERFORM set_config('request.jwt.claim.sub', v_oui::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.quote_aides_enregistrer(v_org, q, '{"revenu":"32000"}');
  PERFORM public.quote_aides_enregistrer(v_org, q, '{"revenu":"33000"}');
  IF public.quote_aides_lire(v_org, q)->>'revenu' IS DISTINCT FROM '33000' THEN RAISE EXCEPTION 'la saisie ne se relit pas'; END IF;
  BEGIN PERFORM public.quote_aides_enregistrer(v_autre, q2, '{"revenu":"1"}'); RAISE EXCEPTION 'ECHEC écriture chez une autre organisation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.quote_aides_enregistrer(v_org, q2, '{"revenu":"1"}'); RAISE EXCEPTION 'ECHEC devis d''une autre organisation accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.quote_aides_enregistrer(v_org, q, '[1]'); RAISE EXCEPTION 'ECHEC un tableau est accepté';
  EXCEPTION WHEN check_violation THEN NULL; END;

  IF v_non IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub', v_non::text, true);
    IF public.quote_aides_lire(v_org, q) IS NOT NULL THEN RAISE EXCEPTION 'saisie lue sans le droit devis'; END IF;
    PERFORM public.quote_aides_enregistrer(v_org, q, NULL); -- sans droit : ne retire rien
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF public.quote_aides_lire(v_org, q) IS NOT NULL THEN RAISE EXCEPTION 'saisie lue sans utilisateur'; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_oui::text, true);
  lu := public.quote_aides_lire(v_org, q);
  IF lu->>'revenu' IS DISTINCT FROM '33000' THEN RAISE EXCEPTION 'saisie retirée sans droit'; END IF;
  PERFORM public.quote_aides_enregistrer(v_org, q, NULL);
  IF public.quote_aides_lire(v_org, q) IS NOT NULL THEN RAISE EXCEPTION 'saisie non effacée'; END IF;
  PERFORM public.quote_aides_enregistrer(v_org, q, '{"revenu":"34000"}');
  RESET ROLE;
  DELETE FROM majordhome.quotes WHERE id = q;
  SELECT count(*) INTO n FROM majordhome.quote_aides_saisies WHERE quote_id = q;
  IF n <> 0 THEN RAISE EXCEPTION 'la saisie survit au devis'; END IF;
  RAISE NOTICE 'quote_aides_saisies OK (membre sans droit testé : %)', v_non IS NOT NULL;
END $$;
ROLLBACK;
