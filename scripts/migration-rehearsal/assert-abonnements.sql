-- assert-abonnements.sql — vérifie 20270101_1_abonnements.sql (fin du mois offert et abonnement).
-- Entreprises et comptes fabriqués ici. Tous les écarts sont relevés avant l'échec final.
CREATE FUNCTION pg_temp.a(p_jour text, p_heure text DEFAULT '12:00') RETURNS timestamptz LANGUAGE sql AS
$f$ SELECT (p_jour || ' ' || p_heure)::timestamp AT TIME ZONE 'Europe/Paris' $f$;

CREATE FUNCTION pg_temp.org(p_nom text, p_settings jsonb) RETURNS uuid LANGUAGE sql AS
$f$ INSERT INTO core.organizations (name, slug, app_id, settings) VALUES (p_nom, 'abo-' || md5(p_nom), 'majordhome', p_settings) RETURNING id $f$;

DO $$
DECLARE
  ko text[] := '{}';
  o uuid; o31 uuid; ocli uuid; otest uuid; ovide uuid; ofaux uuid; autre uuid;
  v_admin uuid := gen_random_uuid(); v_tech uuid := gen_random_uuid(); v_etranger uuid := gen_random_uuid();
  j jsonb; t text; b boolean; n int; dest text[];
  essai jsonb := '{"statut_commercial":"essai","essai_depuis":"2026-12-14"}';
  r record;
BEGIN
  o     := pg_temp.org('Abo essai', essai);
  o31   := pg_temp.org('Abo 31', '{"statut_commercial":"essai","essai_depuis":"2027-01-31"}');
  ocli  := pg_temp.org('Abo cliente', '{"statut_commercial":"client"}');
  otest := pg_temp.org('Abo demo', '{"statut_commercial":"essai","essai_depuis":"2020-01-01","est_test":true}');
  ovide := pg_temp.org('Abo vide', '{}');
  ofaux := pg_temp.org('Abo date fausse', '{"statut_commercial":"essai","essai_depuis":"2026-02-31"}');
  autre := pg_temp.org('Abo autre', essai);
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES
    (v_admin, o, 'admin-abo@essai.test', 'org_admin', 'majordhome'),
    (v_tech, o, 'tech-abo@essai.test', 'user', 'majordhome'),
    (v_etranger, autre, 'autre-abo@essai.test', 'org_admin', 'majordhome');

  -- 1. Interrupteur vide : rien ne se ferme, aucun rappel.
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-06-01'));
  IF j->>'etat' <> 'termine' OR j->>'acces' <> 'true' OR j->>'en_service' <> 'false' THEN ko := ko || ('hors service : ' || j); END IF;
  SELECT count(*) INTO n FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-07'));
  IF n <> 0 THEN ko := ko || 'hors service : des rappels sortent'; END IF;

  -- 2. En service depuis longtemps : la table des cas.
  UPDATE majordhome.abonnement_reglages SET en_service_le = '2026-11-01';
  FOR r IN SELECT * FROM (VALUES
      (o,     '2027-01-07 00:01', 'essai',   true,  7),
      (o,     '2027-01-14 23:59', 'essai',   true,  0),
      (o,     '2027-01-15 00:00', 'termine', false, NULL),
      (o31,   '2027-02-28 23:59', 'essai',   true,  0),
      (o31,   '2027-03-01 00:00', 'termine', false, NULL),
      (ocli,  '2030-01-01 12:00', 'client',  true,  NULL),
      (otest, '2030-01-01 12:00', 'test',    true,  NULL),
      (ovide, '2030-01-01 12:00', 'ouvert',  true,  NULL),
      (ofaux, '2030-01-01 12:00', 'ouvert',  true,  NULL)) v(org, quand, etat, acces, reste) LOOP
    j := majordhome.abonnement_calcul(r.org, r.quand::timestamp AT TIME ZONE 'Europe/Paris');
    IF j->>'etat' IS DISTINCT FROM r.etat OR (j->>'acces')::boolean IS DISTINCT FROM r.acces OR (j->>'jours_restants')::int IS DISTINCT FROM r.reste THEN
      ko := ko || format('%s à %s : %s', r.etat, r.quand, j);
    END IF;
  END LOOP;

  -- 3. Mise en service tardive : 14 jours au moins pour un essai déjà fini.
  UPDATE majordhome.abonnement_reglages SET en_service_le = '2027-02-10';
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-02-24'));
  IF j->>'dernier_jour' <> '2027-02-24' OR j->>'acces' <> 'true' THEN ko := ko || ('14 jours à la mise en service : ' || j); END IF;
  UPDATE majordhome.abonnement_reglages SET en_service_le = '2026-11-01';

  -- 4. Client Stripe : posé une fois.
  IF public.abonnement_client_poser(o, 'cus_un') <> 'cus_un' OR public.abonnement_client_poser(o, 'cus_deux') <> 'cus_un' THEN ko := ko || 'client Stripe : le premier doit rester'; END IF;
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-01-10'));
  IF j->>'etat' <> 'essai' OR j->>'portail' <> 'false' THEN ko := ko || ('client sans abonnement : ' || j); END IF;

  -- 5. Abonnement pris pendant l'essai, puis actif.
  t := public.abonnement_enregistrer('cus_un', 'evt_1', 'customer.subscription.created', '{"abonnement":"sub_1","statut":"trialing","periode_fin":"2027-01-14T23:00:00Z","resiliation_prevue":false}', pg_temp.a('2027-01-10'));
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-03-01'));
  IF t <> 'enregistre' OR j->>'etat' <> 'abonne' OR j->>'acces' <> 'true' OR j->>'prochain_paiement' <> '2027-01-15' OR j->>'portail' <> 'true' THEN ko := ko || ('abonné : ' || t || j); END IF;

  -- 6. Lecture plus ancienne : refusée. Même événement deux fois : une seule ligne.
  t := public.abonnement_enregistrer('cus_un', 'evt_0', 'customer.subscription.updated', '{"abonnement":"sub_1","statut":"canceled"}', pg_temp.a('2027-01-09'));
  IF t <> 'ancien' OR majordhome.abonnement_calcul(o, pg_temp.a('2027-03-01'))->>'etat' <> 'abonne' THEN ko := ko || ('désordre : ' || t); END IF;
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_1', 'customer.subscription.created', '{"abonnement":"sub_1","statut":"trialing","periode_fin":"2027-01-14T23:00:00Z"}', pg_temp.a('2027-01-10'));
  SELECT count(*) INTO n FROM majordhome.abonnement_evenements WHERE id = 'evt_1';
  IF n <> 1 THEN ko := ko || 'événement rejoué : plusieurs lignes'; END IF;

  -- 7. Second abonnement : le premier vivant reste. Client inconnu : dit.
  t := public.abonnement_enregistrer('cus_un', 'evt_2', 'customer.subscription.created', '{"abonnement":"sub_2","statut":"active"}', pg_temp.a('2027-01-11'));
  IF t <> 'autre_abonnement' OR (SELECT stripe_subscription_id FROM majordhome.abonnements WHERE core_org_id = o) <> 'sub_1' THEN ko := ko || ('second abonnement : ' || t); END IF;
  t := public.abonnement_enregistrer('cus_inconnu', 'evt_3', 'x', '{"abonnement":"sub_9","statut":"active"}', now());
  IF t <> 'inconnu' THEN ko := ko || ('client inconnu : ' || t); END IF;

  -- 8. Refus : 14 jours, puis fermé ; un second refus ne redonne pas de délai ; le paiement rouvre.
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_4', 'invoice.payment_failed', '{"abonnement":"sub_1","statut":"past_due"}', pg_temp.a('2027-02-15'));
  UPDATE majordhome.abonnements SET premier_refus_le = pg_temp.a('2027-02-15') WHERE core_org_id = o;
  IF majordhome.abonnement_calcul(o, pg_temp.a('2027-02-28', '23:59'))->>'acces' <> 'true' THEN ko := ko || 'refus : fermé trop tôt'; END IF;
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-03-01', '00:00'));
  IF j->>'acces' <> 'false' OR j->>'fermeture_le' <> '2027-03-01' THEN ko := ko || ('refus : pas fermé au 14e jour ' || j); END IF;
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_5', 'customer.subscription.updated', '{"abonnement":"sub_1","statut":"unpaid"}', pg_temp.a('2027-03-02'));
  IF majordhome.abonnement_calcul(o, pg_temp.a('2027-03-03'))->>'acces' <> 'false' THEN ko := ko || 'second refus : délai redonné'; END IF;

  -- 9. Résilié après refus, réabonné avec un compte vide : ouvert pendant l'encaissement, fermé dès le nouveau refus.
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_6', 'customer.subscription.deleted', '{"abonnement":"sub_1","statut":"canceled"}', pg_temp.a('2027-03-04'));
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-03-05'));
  IF j->>'etat' <> 'resilie' OR j->>'acces' <> 'false' THEN ko := ko || ('résilié : ' || j); END IF;
  t := public.abonnement_enregistrer('cus_un', 'evt_7', 'customer.subscription.created', '{"abonnement":"sub_3","statut":"active"}', pg_temp.a('2027-03-06'));
  IF t <> 'enregistre' OR majordhome.abonnement_calcul(o, pg_temp.a('2027-03-06'))->>'acces' <> 'true' THEN ko := ko || ('réabonné : ' || t); END IF;
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_8', 'invoice.payment_failed', '{"abonnement":"sub_3","statut":"past_due"}', pg_temp.a('2027-03-12'));
  IF majordhome.abonnement_calcul(o, pg_temp.a('2027-03-12'))->>'acces' <> 'false' THEN ko := ko || 'réabonné sans payer : 14 jours redonnés'; END IF;
  -- Un ancien abonnement mort qui arrive en retard ne remplace pas le courant.
  t := public.abonnement_enregistrer('cus_un', 'evt_9', 'customer.subscription.deleted', '{"abonnement":"sub_1","statut":"canceled"}', pg_temp.a('2027-03-13'));
  IF t <> 'autre_abonnement' THEN ko := ko || ('ancien abonnement : ' || t); END IF;
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_10', 'invoice.paid', '{"abonnement":"sub_3","statut":"active","periode_fin":"2027-04-06T10:00:00Z"}', pg_temp.a('2027-03-14'), pg_temp.a('2027-03-14'));
  IF (SELECT premier_refus_le FROM majordhome.abonnements WHERE core_org_id = o) IS NOT NULL THEN ko := ko || 'paiement reçu : premier refus non effacé'; END IF;
  -- Résiliation demandée : ouvert jusqu'au bout, sans prochain paiement.
  PERFORM public.abonnement_enregistrer('cus_un', 'evt_11', 'customer.subscription.updated', '{"abonnement":"sub_3","statut":"active","periode_fin":"2027-04-06T10:00:00Z","resiliation_prevue":true}', pg_temp.a('2027-03-15'));
  j := majordhome.abonnement_calcul(o, pg_temp.a('2027-03-16'));
  IF j->>'acces' <> 'true' OR j->>'prochain_paiement' IS NOT NULL OR j->>'fin_abonnement' <> '2027-04-06' THEN ko := ko || ('résiliation prévue : ' || j); END IF;

  -- 10. Résilié pendant le mois offert : le mois va au bout.
  PERFORM public.abonnement_client_poser(o31, 'cus_31');
  PERFORM public.abonnement_enregistrer('cus_31', 'evt_20', 'x', '{"abonnement":"sub_31","statut":"canceled"}', pg_temp.a('2027-02-05'));
  IF majordhome.abonnement_calcul(o31, pg_temp.a('2027-02-20'))->>'etat' <> 'essai' OR majordhome.abonnement_calcul(o31, pg_temp.a('2027-03-01'))->>'etat' <> 'resilie' THEN ko := ko || 'résilié pendant l''essai'; END IF;

  -- 11. Rappels : bon jour, administrateurs seuls, une fois, rattrapage.
  SELECT x.type, x.destinataires INTO t, dest FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-07')) x WHERE x.org_id = autre;
  IF t IS DISTINCT FROM 'essai_j7' OR dest <> ARRAY['autre-abo@essai.test'] THEN ko := ko || format('J-7 : %s %s', t, dest); END IF;
  IF EXISTS (SELECT 1 FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-06')) x WHERE x.org_id = autre) THEN ko := ko || 'J-8 : rappel trop tôt'; END IF;
  b := public.abonnement_envoi_reserver(autre, 'essai_j7', '2027-01-14');
  IF b IS NOT TRUE OR public.abonnement_envoi_reserver(autre, 'essai_j7', '2027-01-14') IS NOT FALSE THEN ko := ko || 'réservation : deux fois'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-08')) x WHERE x.org_id = autre) THEN ko := ko || 'J-7 renvoyé'; END IF;
  PERFORM public.abonnement_envoi_liberer(autre, 'essai_j7', '2027-01-14');
  IF NOT EXISTS (SELECT 1 FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-08')) x WHERE x.org_id = autre AND x.type = 'essai_j7') THEN ko := ko || 'J-7 : pas rattrapé'; END IF;
  SELECT x.type INTO t FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-13')) x WHERE x.org_id = autre;
  IF t IS DISTINCT FROM 'essai_veille' THEN ko := ko || format('veille : %s', t); END IF;
  IF EXISTS (SELECT 1 FROM majordhome.abonnement_rappels_calcul(pg_temp.a('2027-01-07')) x WHERE x.org_id IN (ocli, otest, ovide)) THEN ko := ko || 'rappel à une entreprise non concernée'; END IF;

  -- 12. Prolongation.
  j := public.abonnement_prolonger(autre, (now() AT TIME ZONE 'Europe/Paris')::date + 200, 'essai');
  IF j->>'etat' <> 'essai' THEN ko := ko || ('prolongé : ' || j); END IF;

  -- 13. Droits : membre actif oui ; étranger, sans jeton, anonyme non ; tables fermées.
  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  IF public.abonnement_etat(o)->>'etat' IS NULL THEN ko := ko || 'membre : refusé'; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_etranger::text, true);
  BEGIN PERFORM public.abonnement_etat(o); ko := ko || 'étranger : accepté'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN PERFORM public.abonnement_etat(o); ko := ko || 'sans jeton : accepté'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOR t IN SELECT unnest(ARRAY['abonnement_reglages', 'abonnements', 'abonnement_evenements', 'abonnement_envois']) LOOP
    IF has_table_privilege('authenticated', 'majordhome.' || t, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('anon', 'majordhome.' || t, 'SELECT') THEN ko := ko || ('table ouverte : ' || t); END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role', 'public.abonnement_enregistrer(text,text,text,jsonb,timestamptz,timestamptz)', 'EXECUTE') THEN ko := ko || 'service_role : enregistrer refusé'; END IF;

  IF array_length(ko, 1) > 0 THEN RAISE EXCEPTION E'abonnements :\n%', array_to_string(ko, E'\n'); END IF;
  RAISE NOTICE 'abonnements : tout est conforme';
END $$;
