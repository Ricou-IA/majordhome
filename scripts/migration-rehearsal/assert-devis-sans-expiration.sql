-- assert-devis-sans-expiration.sql — vérifie 20270109_1_devis_sans_expiration.sql.
-- Plan : docs/superpowers/plans/2027-01-01-devis-sans-expiration.md
-- (a) droits : deux fonctions au serveur seul, journal sans écriture d'un membre, vue sans anon, security_invoker ;
-- (b) nouvelle date : les cinq exemples du plan, 15 à 45 jours, toujours une fin de mois ;
-- (c) réglage : rien sans settings.pennylane.devis_sans_expiration = true (absent, "true" en texte, Pennylane éteint) ;
-- (d) choix : échéance du jour prise, du lendemain laissée ; accepté, facturé, refusé, brouillon, archivé, disparu,
--     copie figée et autre organisation jamais pris ; plafond ; ordre ;
-- (e) journal : ancienne date gardée, copie locale intacte, pas de double réservation, résultats, 24 heures ;
-- (f) passage interrompu, montant différent = arrêt ; (g) essai sur un seul devis ; (h) lecture par les membres.
-- Fixture annulée en fin de bloc : le script se rejoue et ne laisse rien.
DO $$
DECLARE
  v_mayer  uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_cimaj  uuid := '62cd2073-96e0-4300-adae-4c1bb8934546';
  v_admin  uuid; v_tech uuid; v_cimaj_user uuid;
  v_jour   date := (now() AT TIME ZONE 'Europe/Paris')::date;
  v_cible  date;
  v_n      int;  v_m int; v_t text; v_err text; v_id bigint; v_ids bigint[]; v_d date;
  r        record;
BEGIN
  -- ── (a) Structure et droits ─────────────────────────────────────────────────────────────────────────────
  IF to_regclass('majordhome.pennylane_devis_prolongations') IS NULL THEN RAISE EXCEPTION 'journal absent'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.pennylane_devis_prolongations'::regclass) THEN
    RAISE EXCEPTION 'RLS inactive sur le journal';
  END IF;
  FOREACH v_t IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
    IF has_table_privilege('authenticated', 'majordhome.pennylane_devis_prolongations', v_t) THEN RAISE EXCEPTION 'authenticated a % sur le journal', v_t; END IF;
    IF has_table_privilege('authenticated', 'public.majordhome_pennylane_devis_prolongations', v_t) THEN RAISE EXCEPTION 'authenticated a % sur la vue', v_t; END IF;
  END LOOP;
  FOREACH v_t IN ARRAY ARRAY['majordhome.pennylane_devis_prolongations', 'public.majordhome_pennylane_devis_prolongations'] LOOP
    IF has_table_privilege('anon', v_t, 'SELECT') THEN RAISE EXCEPTION 'anon lit %', v_t; END IF;
    IF NOT has_table_privilege('authenticated', v_t, 'SELECT') OR NOT has_table_privilege('service_role', v_t, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated ou service_role sans SELECT sur %', v_t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.majordhome_pennylane_devis_prolongations'::regclass
                   AND 'security_invoker=true' = ANY (coalesce(reloptions, '{}'))) THEN
    RAISE EXCEPTION 'la vue n''est pas security_invoker';
  END IF;
  FOREACH v_t IN ARRAY ARRAY['public.pennylane_devis_prolonger_reserver(uuid,integer,bigint)',
                             'public.pennylane_devis_prolonger_noter(uuid,jsonb)'] LOOP
    IF has_function_privilege('anon', v_t, 'EXECUTE') OR has_function_privilege('authenticated', v_t, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon ou authenticated peut exécuter %', v_t;
    END IF;
    IF NOT has_function_privilege('service_role', v_t, 'EXECUTE') THEN RAISE EXCEPTION 'service_role sans EXECUTE sur %', v_t; END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_t::regprocedure) THEN RAISE EXCEPTION '% doit être SECURITY DEFINER', v_t; END IF;
  END LOOP;

  -- ── (b) Nouvelle date ──────────────────────────────────────────────────────────────────────────────────
  FOR r IN SELECT * FROM (VALUES
    (date '2027-01-01', date '2027-01-31'), (date '2027-01-16', date '2027-01-31'), (date '2027-01-17', date '2027-02-28'),
    (date '2027-01-31', date '2027-02-28'), (date '2027-02-28', date '2027-03-31'),
    (date '2028-02-14', date '2028-02-29'), (date '2027-12-17', date '2028-01-31')) AS t(jour, attendu)
  LOOP
    IF majordhome.pl_devis_nouvelle_echeance(r.jour) IS DISTINCT FROM r.attendu THEN
      RAISE EXCEPTION 'nouvelle échéance du % : % au lieu de %', r.jour, majordhome.pl_devis_nouvelle_echeance(r.jour), r.attendu;
    END IF;
  END LOOP;
  SELECT min(c.cible - c.jour), max(c.cible - c.jour) INTO v_n, v_m
  FROM (SELECT d::date AS jour, majordhome.pl_devis_nouvelle_echeance(d::date) AS cible
        FROM generate_series(timestamp '2027-01-01', timestamp '2030-12-31', interval '1 day') d) c;
  IF v_n <> 15 OR v_m <> 45 THEN RAISE EXCEPTION 'délai de % à % jours au lieu de 15 à 45', v_n, v_m; END IF;
  IF EXISTS (SELECT 1 FROM generate_series(timestamp '2027-01-01', timestamp '2030-12-31', interval '1 day') d
              WHERE extract(day FROM majordhome.pl_devis_nouvelle_echeance(d::date) + 1) <> 1) THEN
    RAISE EXCEPTION 'une nouvelle échéance n''est pas une fin de mois';
  END IF;
  v_cible := majordhome.pl_devis_nouvelle_echeance(v_jour);

  -- ── Fixture ────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_admin FROM core.organization_members om WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role NOT IN ('org_admin', 'team_leader')
    AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
  LIMIT 1;
  SELECT om.user_id INTO v_cimaj_user FROM core.organization_members om
  WHERE om.org_id = v_cimaj AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id = v_mayer)
  LIMIT 1;
  IF v_admin IS NULL OR v_tech IS NULL OR v_cimaj_user IS NULL THEN
    RAISE EXCEPTION 'fixture : administrateur=% technicien=% membre de l''autre organisation=%', v_admin, v_tech, v_cimaj_user;
  END IF;

  BEGIN  -- sous-bloc annulé à la fin par « fixture_ok » : rien ne reste en base
    DELETE FROM majordhome.pennylane_quotes WHERE org_id IN (v_mayer, v_cimaj);
    INSERT INTO majordhome.pennylane_quotes
      (org_id, pennylane_quote_id, quote_number, status, quote_date, deadline, amount_ht, archived_at, missing_since, synced_at)
    VALUES
      (v_mayer, 990000001, 'D-TEST-01', 'expired',  v_jour - 60,  v_jour - 30, 1000, NULL, NULL, now()),  -- pris
      (v_mayer, 990000002, 'D-TEST-02', 'pending',  v_jour - 30,  v_jour,      2000, NULL, NULL, now()),  -- expire ce soir : pris, et en premier
      (v_mayer, 990000003, 'D-TEST-03', 'pending',  v_jour - 29,  v_jour + 1,  3000, NULL, NULL, now()),  -- expire demain : laissé
      (v_mayer, 990000004, 'D-TEST-04', 'expired',  v_jour - 300, v_jour - 200, NULL, NULL, NULL, now()), -- ancien, sans montant : pris, en dernier
      (v_mayer, 990000005, 'D-TEST-05', 'accepted', v_jour - 60,  v_jour - 30, 10, NULL, NULL, now()),
      (v_mayer, 990000006, 'D-TEST-06', 'invoiced', v_jour - 60,  v_jour - 30, 10, NULL, NULL, now()),
      (v_mayer, 990000007, 'D-TEST-07', 'denied',   v_jour - 60,  v_jour - 30, 10, NULL, NULL, now()),
      (v_mayer, 990000008, 'D-TEST-08', 'draft',    v_jour - 60,  v_jour - 30, 10, NULL, NULL, now()),
      (v_mayer, 990000009, 'D-TEST-09', 'expired',  v_jour - 60,  v_jour - 30, 10, now(), NULL, now()),   -- archivé
      (v_mayer, 990000010, 'D-TEST-10', 'expired',  v_jour - 60,  v_jour - 30, 10, NULL, now(), now()),   -- disparu
      (v_mayer, 990000011, 'D-TEST-11', 'expired',  v_jour - 60,  v_jour - 30, 10, NULL, NULL, now() - interval '11 minutes'), -- copie figée
      (v_mayer, 990000012, 'D-TEST-12', 'pending',  v_jour - 60,  v_jour + 90, 10, NULL, NULL, now()),    -- date fixée plus loin
      (v_mayer, 990000013, 'D-TEST-13', 'expired',  v_jour - 50,  NULL,        10, NULL, NULL, now()),    -- expiré sans date : pris
      (v_mayer, 990000014, 'D-TEST-14', 'pending',  v_jour - 50,  NULL,        10, NULL, NULL, now()),    -- en attente sans date : n'expire pas
      (v_cimaj, 990000021, 'D-TEST-21', 'expired',  v_jour - 60,  v_jour - 30, 10, NULL, NULL, now());

    -- ── (c) Réglage ──────────────────────────────────────────────────────────────────────────────────────
    FOR r IN SELECT * FROM (VALUES
      ('sans réglage Pennylane',      '{}'::jsonb),
      ('réglage absent',              '{"pennylane":{"enabled":true}}'::jsonb),
      ('réglage éteint',              '{"pennylane":{"enabled":true,"devis_sans_expiration":false}}'::jsonb),
      ('réglage en texte',            '{"pennylane":{"enabled":true,"devis_sans_expiration":"true"}}'::jsonb),
      ('Pennylane éteint',            '{"pennylane":{"enabled":false,"devis_sans_expiration":true}}'::jsonb)) AS t(cas, reglage)
    LOOP
      UPDATE core.organizations SET settings = r.reglage WHERE id = v_mayer;
      SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40);
      IF v_n <> 0 THEN RAISE EXCEPTION '% : % devis pris', r.cas, v_n; END IF;
    END LOOP;
    SELECT count(*) INTO v_n FROM majordhome.pennylane_devis_prolongations;
    IF v_n <> 0 THEN RAISE EXCEPTION 'réglage éteint : % lignes au journal', v_n; END IF;
    UPDATE core.organizations SET settings = '{"pennylane":{"enabled":true,"devis_sans_expiration":true}}'::jsonb WHERE id IN (v_mayer, v_cimaj);

    -- ── (d) Choix des devis ──────────────────────────────────────────────────────────────────────────────
    BEGIN
      SELECT array_agg(x.devis_pl_id ORDER BY x.prolongation_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 2) x;
      IF v_ids IS DISTINCT FROM ARRAY[990000002, 990000013]::bigint[] THEN RAISE EXCEPTION 'plafond ou ordre : %', v_ids; END IF;
      -- Passage coupé avec des réservations ouvertes : le suivant prend les devis d'après, il ne reste pas bloqué.
      SELECT array_agg(x.devis_pl_id ORDER BY x.prolongation_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 2) x;
      IF v_ids IS DISTINCT FROM ARRAY[990000001, 990000004]::bigint[] THEN RAISE EXCEPTION 'passage suivant bloqué : %', v_ids; END IF;
      RAISE EXCEPTION 'retour_plafond';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
      IF v_err <> 'retour_plafond' THEN RAISE EXCEPTION '%', v_err; END IF;
    END;
    SELECT array_agg(x.devis_pl_id ORDER BY x.prolongation_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40) x;
    IF v_ids IS DISTINCT FROM ARRAY[990000002, 990000013, 990000001, 990000004]::bigint[] THEN RAISE EXCEPTION 'devis pris : %', v_ids; END IF;

    -- ── (e) Journal ──────────────────────────────────────────────────────────────────────────────────────
    IF EXISTS (SELECT 1 FROM majordhome.pennylane_devis_prolongations p JOIN majordhome.pennylane_quotes q USING (org_id, pennylane_quote_id)
                WHERE p.ancienne_echeance IS DISTINCT FROM q.deadline OR p.nouvelle_echeance <> v_cible OR p.quote_number <> q.quote_number
                   OR p.resultat <> 'en_cours' OR p.essai) THEN
      RAISE EXCEPTION 'journal : ancienne date, nouvelle date ou état inattendu';
    END IF;
    IF (SELECT deadline FROM majordhome.pennylane_quotes WHERE org_id = v_mayer AND pennylane_quote_id = 990000001) <> v_jour - 30 THEN
      RAISE EXCEPTION 'la copie locale a été modifiée';
    END IF;
    SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40);
    IF v_n <> 0 THEN RAISE EXCEPTION 'double réservation : %', v_n; END IF;
    BEGIN
      INSERT INTO majordhome.pennylane_devis_prolongations (org_id, pennylane_quote_id, nouvelle_echeance) VALUES (v_mayer, 990000001, v_cible);
      RAISE EXCEPTION 'deux réservations ouvertes sur un même devis';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    -- Une autre organisation ne clôt pas les réservations de celle-ci ; un résultat inconnu est refusé.
    SELECT id INTO v_id FROM majordhome.pennylane_devis_prolongations WHERE pennylane_quote_id = 990000001;
    IF public.pennylane_devis_prolonger_noter(v_cimaj, jsonb_build_array(jsonb_build_object('id', v_id, 'resultat', 'prolonge'))) <> 0 THEN
      RAISE EXCEPTION 'une autre organisation a clos la réservation';
    END IF;
    FOREACH v_t IN ARRAY ARRAY['en_cours', 'interrompu', 'bidon'] LOOP
      BEGIN
        PERFORM public.pennylane_devis_prolonger_noter(v_mayer, jsonb_build_array(jsonb_build_object('id', v_id, 'resultat', v_t)));
        RAISE EXCEPTION 'résultat % accepté', v_t;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
        IF v_err <> 'resultat_inconnu' THEN RAISE EXCEPTION '%', v_err; END IF;
      END;
    END LOOP;

    -- 01 prolongé, 02 refusé, 13 rendu, 04 laissé ouvert.
    SELECT public.pennylane_devis_prolonger_noter(v_mayer, jsonb_agg(jsonb_build_object('id', p.id,
             'resultat', CASE p.pennylane_quote_id WHEN 990000001 THEN 'prolonge' WHEN 990000002 THEN 'echec' ELSE 'rendu' END,
             'raison', CASE p.pennylane_quote_id WHEN 990000002 THEN 'http_422' END,
             'statut_apres', CASE p.pennylane_quote_id WHEN 990000001 THEN 'pending' END)))
      INTO v_n FROM majordhome.pennylane_devis_prolongations p WHERE p.pennylane_quote_id IN (990000001, 990000002, 990000013);
    IF v_n <> 3 THEN RAISE EXCEPTION 'réservations closes : % au lieu de 3', v_n; END IF;
    SELECT string_agg(pennylane_quote_id || ' ' || resultat || ' ' || coalesce(raison, '-') || ' ' || coalesce(statut_apres, '-'), ' ; ' ORDER BY pennylane_quote_id)
      INTO v_t FROM majordhome.pennylane_devis_prolongations;
    IF v_t <> '990000001 prolonge - pending ; 990000002 echec http_422 - ; 990000004 en_cours - -' THEN RAISE EXCEPTION 'journal : %', v_t; END IF;
    IF public.pennylane_devis_prolonger_noter(v_mayer, jsonb_build_array(jsonb_build_object('id', v_id, 'resultat', 'echec'))) <> 0 THEN
      RAISE EXCEPTION 'un résultat déjà noté a été réécrit';
    END IF;

    -- Copie locale encore en retard : seul le devis rendu revient. Ni le prolongé, ni le refusé.
    SELECT array_agg(x.devis_pl_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40) x;
    IF v_ids IS DISTINCT FROM ARRAY[990000013]::bigint[] THEN RAISE EXCEPTION 'repris tout de suite : %', v_ids; END IF;

    -- 24 heures plus tard, le refusé est retenté.
    UPDATE majordhome.pennylane_devis_prolongations SET termine_at = now() - interval '25 hours' WHERE pennylane_quote_id = 990000002;
    SELECT array_agg(x.devis_pl_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40) x;
    IF v_ids IS DISTINCT FROM ARRAY[990000002]::bigint[] THEN RAISE EXCEPTION 'repris après 24 heures : %', v_ids; END IF;

    -- ── (f) Passage interrompu, montant différent ────────────────────────────────────────────────────────
    -- 04 : Pennylane n'a rien pris, il est repris. 13 : Pennylane avait pris la date, la copie locale le montre.
    UPDATE majordhome.pennylane_devis_prolongations SET reserve_at = now() - interval '61 minutes' WHERE pennylane_quote_id IN (990000004, 990000013);
    UPDATE majordhome.pennylane_quotes SET deadline = v_cible, status = 'pending' WHERE org_id = v_mayer AND pennylane_quote_id = 990000013;
    SELECT array_agg(x.devis_pl_id) INTO v_ids FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40) x;
    IF v_ids IS DISTINCT FROM ARRAY[990000004]::bigint[] THEN RAISE EXCEPTION 'après interruption : %', v_ids; END IF;
    SELECT string_agg(pennylane_quote_id || ' ' || resultat || ' ' || coalesce(raison, '-'), ' ; ' ORDER BY id)
      INTO v_t FROM majordhome.pennylane_devis_prolongations WHERE pennylane_quote_id IN (990000004, 990000013);
    IF v_t <> '990000004 interrompu - ; 990000013 prolonge constate_ensuite ; 990000004 en_cours -' THEN RAISE EXCEPTION 'interruption : %', v_t; END IF;

    SELECT id INTO v_id FROM majordhome.pennylane_devis_prolongations WHERE pennylane_quote_id = 990000004 AND resultat = 'en_cours';
    PERFORM public.pennylane_devis_prolonger_noter(v_mayer, jsonb_build_array(jsonb_build_object('id', v_id, 'resultat', 'echec', 'raison', 'montant_different')));
    INSERT INTO majordhome.pennylane_quotes (org_id, pennylane_quote_id, quote_number, status, quote_date, deadline, amount_ht, synced_at)
    VALUES (v_mayer, 990000015, 'D-TEST-15', 'expired', v_jour - 40, v_jour - 10, 10, now());
    SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40);
    SELECT count(*) INTO v_m FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40, 990000015);
    IF v_n <> 0 OR v_m <> 0 THEN RAISE EXCEPTION 'montant différent : % devis pris, % en essai', v_n, v_m; END IF;
    UPDATE majordhome.pennylane_devis_prolongations SET termine_at = now() - interval '25 hours' WHERE raison = 'montant_different';

    -- ── (g) Essai sur un seul devis, réglage éteint ──────────────────────────────────────────────────────
    UPDATE core.organizations SET settings = '{"pennylane":{"enabled":true}}'::jsonb WHERE id = v_mayer;
    SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40, 990000005);
    IF v_n <> 0 THEN RAISE EXCEPTION 'essai : un devis accepté a été pris'; END IF;
    SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40, 990000021);
    IF v_n <> 0 THEN RAISE EXCEPTION 'essai : un devis d''une autre organisation a été pris'; END IF;
    SELECT array_agg(x.devis_pl_id), min(x.echeance_avant), min(x.prolongation_id) INTO v_ids, v_d, v_id
      FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40, 990000015) x;
    IF v_ids IS DISTINCT FROM ARRAY[990000015]::bigint[] OR v_d <> v_jour - 10 THEN RAISE EXCEPTION 'essai : % %', v_ids, v_d; END IF;
    IF NOT (SELECT essai FROM majordhome.pennylane_devis_prolongations WHERE id = v_id) THEN RAISE EXCEPTION 'essai non marqué au journal'; END IF;
    PERFORM public.pennylane_devis_prolonger_noter(v_mayer, jsonb_build_array(jsonb_build_object('id', v_id, 'resultat', 'echec', 'raison', 'http_500')));
    SELECT count(*) INTO v_n FROM public.pennylane_devis_prolonger_reserver(v_mayer, 40, 990000015);
    IF v_n <> 1 THEN RAISE EXCEPTION 'un essai en échec ne peut pas être refait'; END IF;

    -- Paramètres invalides
    FOREACH v_t IN ARRAY ARRAY['SELECT * FROM public.pennylane_devis_prolonger_reserver(NULL)',
                               'SELECT public.pennylane_devis_prolonger_noter(NULL, ''[]'')',
                               format('SELECT public.pennylane_devis_prolonger_noter(%L, ''{}'')', v_mayer)] LOOP
      BEGIN
        EXECUTE v_t;
        RAISE EXCEPTION 'accepté : %', v_t;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
        IF v_err <> 'parametres_invalides' THEN RAISE EXCEPTION '%', v_err; END IF;
      END;
    END LOOP;

    -- ── (h) Lecture par les membres ──────────────────────────────────────────────────────────────────────
    SELECT count(*) INTO v_m FROM majordhome.pennylane_devis_prolongations WHERE org_id = v_mayer;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    SELECT count(*) INTO v_n FROM public.majordhome_pennylane_devis_prolongations WHERE org_id = v_mayer;
    IF v_n <> v_m OR v_n = 0 THEN RAISE EXCEPTION 'l''administrateur lit % lignes sur %', v_n, v_m; END IF;
    PERFORM set_config('request.jwt.claim.sub', v_cimaj_user::text, true);
    SELECT count(*) INTO v_n FROM public.majordhome_pennylane_devis_prolongations WHERE org_id = v_mayer;
    IF v_n <> 0 THEN RAISE EXCEPTION 'un membre d''une autre organisation lit % lignes', v_n; END IF;
    PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
    SELECT count(*) INTO v_n FROM public.majordhome_pennylane_devis_prolongations;
    IF v_n <> 0 THEN RAISE EXCEPTION 'un technicien sans droit sur les devis lit % lignes', v_n; END IF;
    RESET ROLE;

    RAISE EXCEPTION 'fixture_ok';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err <> 'fixture_ok' THEN RAISE EXCEPTION '%', v_err; END IF;
  END;

  SELECT count(*) INTO v_n FROM majordhome.pennylane_devis_prolongations;
  IF v_n <> 0 THEN RAISE EXCEPTION 'la fixture a laissé % lignes au journal', v_n; END IF;
  RAISE NOTICE 'devis-sans-expiration : toutes les assertions passent';
END $$;
