-- assert-mensualisation.sql — vérifie l'état final de la mensualisation du contrat d'entretien (20261217_1 puis
-- 20261219_1 : passage de GoCardless à Stripe ; puis 20261223_1 et 20261223_2 : contexte et récapitulatif hebdomadaire) sur le
-- cluster de répétition. Autonome : crée ses contrats,
-- équipement et organisation voisine sur des clients de la photo. Un écart lève une exception ; la partie
-- fonctionnelle est annulée à la fin. Les tables de 20261217_1 ne sont pas dans la photo : la chaîne rejoue les quatre,
-- dans cet ordre (les sections A à I s'appuient sur les colonnes, fonctions et droits de chacune).
--   node scripts/migration-rehearsal/run.mjs \
--     --migration supabase/migrations/20261217_1_mensualisation.sql \
--     --migration supabase/migrations/20261219_1_mensualisation_stripe.sql \
--     --migration supabase/migrations/20261223_1_mensualisation_contexte_visite.sql \
--     --migration supabase/migrations/20261223_2_mensualisation_recap_hebdo.sql \
--     --assert scripts/migration-rehearsal/assert-mensualisation.sql

-- ── A. Structure et droits ──────────────────────────────────────────────────
DO $$
DECLARE
  n int;
  f text;
  t text;
  v_cmd text;
BEGIN
  IF to_regclass('majordhome.gocardless_events') IS NOT NULL THEN RAISE EXCEPTION 'majordhome.gocardless_events toujours là'; END IF;
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.stripe_events',
                           'public.majordhome_contract_mensualisations', 'public.majordhome_mensualisation_echeances'] LOOP
    IF to_regclass(t) IS NULL THEN RAISE EXCEPTION '% absente', t; END IF;
  END LOOP;
  IF to_regclass('public.majordhome_stripe_events') IS NOT NULL OR to_regclass('public.majordhome_gocardless_events') IS NOT NULL THEN
    RAISE EXCEPTION 'vue des événements inattendue';
  END IF;

  -- Plus aucune trace de GoCardless ni de l'incident (tables et vues)
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE ((table_schema = 'majordhome' AND table_name IN ('contract_mensualisations', 'mensualisation_echeances', 'stripe_events'))
          OR (table_schema = 'public' AND table_name IN ('majordhome_contract_mensualisations', 'majordhome_mensualisation_echeances')))
     AND (column_name LIKE 'gc\_%' OR column_name LIKE 'incident\_%');
  IF n <> 0 THEN RAISE EXCEPTION '% colonne(s) gc_* ou incident_* restante(s)', n; END IF;

  -- Colonnes ajoutées ou renommées
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'majordhome' AND table_name = 'contract_mensualisations'
     AND column_name IN ('stripe_customer_id', 'stripe_session_id', 'stripe_session_url', 'stripe_session_expires_at',
                         'stripe_mandate_id', 'stripe_setup_intent_id', 'stripe_payment_method_id', 'stripe_livemode');
  IF n <> 8 THEN RAISE EXCEPTION 'contract_mensualisations : % colonne(s) stripe_* sur 8', n; END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'majordhome' AND table_name = 'mensualisation_echeances'
     AND column_name IN ('stripe_payment_intent_id', 'prise_at', 'tentatives', 'alerte_retard_at', 'alerte_blocage_at',
                         'alerte_contrat_clos_at', 'alerte_soumise_at');
  IF n <> 7 THEN RAISE EXCEPTION 'mensualisation_echeances : % colonne(s) ajoutée(s) sur 7', n; END IF;
  IF (SELECT is_nullable = 'NO' AND column_default = '0' FROM information_schema.columns
       WHERE table_schema = 'majordhome' AND table_name = 'mensualisation_echeances' AND column_name = 'tentatives') IS NOT TRUE THEN
    RAISE EXCEPTION 'tentatives : NOT NULL DEFAULT 0 attendu';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'majordhome' AND table_name = 'contract_mensualisations' AND column_name = 'stripe_livemode') <> 'boolean' THEN
    RAISE EXCEPTION 'stripe_livemode doit être un booléen';
  END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'majordhome' AND table_name = 'stripe_events'
     AND column_name IN ('id', 'org_id', 'event_id', 'resource_type', 'action', 'payload', 'effet', 'mensualisation_id',
                         'received_at', 'created_at', 'updated_at');
  IF n <> 11 THEN RAISE EXCEPTION 'stripe_events : % colonne(s) sur 11', n; END IF;

  -- Fonctions GoCardless supprimées
  SELECT count(*) INTO n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname LIKE 'gocardless\_%' OR p.proname IN ('mensualisation_lier_demande', 'mensualisation_rattacher_paiements'));
  IF n <> 0 THEN RAISE EXCEPTION '% fonction(s) GoCardless restante(s)', n; END IF;

  -- RLS active, une seule policy, de lecture, et le trigger updated_at sur chaque table
  FOREACH t IN ARRAY ARRAY['contract_mensualisations', 'mensualisation_echeances', 'stripe_events'] LOOP
    IF (SELECT relrowsecurity FROM pg_class WHERE oid = ('majordhome.' || t)::regclass) IS NOT TRUE THEN
      RAISE EXCEPTION '% sans RLS', t;
    END IF;
    SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = t;
    IF n <> 1 THEN RAISE EXCEPTION '% : 1 policy attendue, % trouvée(s)', t, n; END IF;
    IF (SELECT cmd FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = t) <> 'SELECT' THEN
      RAISE EXCEPTION '% : la seule policy doit être une lecture', t;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = ('majordhome.' || t)::regclass AND NOT tgisinternal
                     AND tgfoid = 'majordhome.handle_updated_at()'::regprocedure) THEN
      RAISE EXCEPTION '% sans trigger updated_at', t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'stripe_events' AND policyname = 'stripe_events_select') THEN
    RAISE EXCEPTION 'policy stripe_events_select absente (non renommée ?)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'majordhome.stripe_events'::regclass AND tgname = 'trg_stripe_events_updated_at') THEN
    RAISE EXCEPTION 'trigger trg_stripe_events_updated_at absent (non renommé ?)';
  END IF;

  -- Droits des tables et des vues : anon rien, authenticated lecture seule (rien sur stripe_events), service_role lit et écrit
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.stripe_events',
                           'public.majordhome_contract_mensualisations', 'public.majordhome_mensualisation_echeances'] LOOP
    IF has_table_privilege('anon', t, 'SELECT') OR has_table_privilege('anon', t, 'INSERT')
       OR has_table_privilege('anon', t, 'UPDATE') OR has_table_privilege('anon', t, 'DELETE') THEN
      RAISE EXCEPTION '% ouvert à anon', t;
    END IF;
    IF t = 'majordhome.stripe_events' THEN
      IF has_table_privilege('authenticated', t, 'SELECT') THEN RAISE EXCEPTION '% lisible par authenticated sans lecteur', t; END IF;
    ELSIF has_table_privilege('authenticated', t, 'SELECT') IS NOT TRUE THEN
      RAISE EXCEPTION '% illisible par authenticated', t;
    END IF;
    IF has_table_privilege('authenticated', t, 'INSERT') OR has_table_privilege('authenticated', t, 'UPDATE')
       OR has_table_privilege('authenticated', t, 'DELETE') THEN
      RAISE EXCEPTION '% : authenticated ne doit pas pouvoir écrire', t;
    END IF;
    IF has_table_privilege('service_role', t, 'SELECT') IS NOT TRUE THEN RAISE EXCEPTION '% illisible par service_role', t; END IF;
    IF has_table_privilege('baikal_reader', t, 'SELECT') THEN RAISE EXCEPTION '% lisible par baikal_reader', t; END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.stripe_events'] LOOP
    IF has_table_privilege('service_role', t, 'INSERT') IS NOT TRUE OR has_table_privilege('service_role', t, 'UPDATE') IS NOT TRUE THEN
      RAISE EXCEPTION '% : service_role doit pouvoir écrire', t;
    END IF;
  END LOOP;

  -- Vues : security_invoker, colonnes exactes, ni IP, ni navigateur, ni adresse de session
  SELECT count(*) INTO n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN ('majordhome_contract_mensualisations', 'majordhome_mensualisation_echeances')
     AND c.reloptions::text LIKE '%security_invoker=true%';
  IF n <> 2 THEN RAISE EXCEPTION 'security_invoker attendu sur 2 vues, trouvé %', n; END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_contract_mensualisations'
     AND column_name IN ('accord_ip', 'accord_navigateur', 'stripe_session_url');
  IF n <> 0 THEN RAISE EXCEPTION 'majordhome_contract_mensualisations expose accord_ip, accord_navigateur ou stripe_session_url'; END IF;
  IF (SELECT string_agg(column_name::text, ',' ORDER BY ordinal_position) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'majordhome_contract_mensualisations')
     IS DISTINCT FROM 'id,org_id,contract_id,client_id,annee,etat,montant_annuel_centimes,nb_echeances,jour_prelevement,'
                   || 'accord_nom,accord_at,accord_email,accord_empreinte,accord_texte,stripe_customer_id,stripe_session_id,'
                   || 'stripe_session_expires_at,stripe_setup_intent_id,stripe_payment_method_id,stripe_mandate_id,stripe_livemode,'
                   || 'confirmation_sent_at,resiliee_at,resiliee_par,resiliation_motif,created_at,updated_at' THEN
    RAISE EXCEPTION 'vue des mensualisations : colonnes inattendues';
  END IF;
  IF (SELECT string_agg(column_name::text, ',' ORDER BY ordinal_position) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'majordhome_mensualisation_echeances')
     IS DISTINCT FROM 'id,org_id,mensualisation_id,rang,date_prevue,montant_centimes,stripe_payment_intent_id,etat,prise_at,'
                   || 'tentatives,alerte_retard_at,alerte_blocage_at,dernier_evenement_at,derniere_cause,created_at,updated_at' THEN
    RAISE EXCEPTION 'vue des échéances : colonnes inattendues';
  END IF;

  -- Index
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'contract_mensualisations'
                   AND indexdef ILIKE 'CREATE UNIQUE%(contract_id, annee)%WHERE%en_attente_mandat%active%en_defaut%') THEN
    RAISE EXCEPTION 'index unique partiel (contract_id, annee) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'contract_mensualisations'
                   AND indexname = 'contract_mensualisations_session_idx' AND indexdef LIKE '%(stripe_session_id)') THEN
    RAISE EXCEPTION 'index contract_mensualisations_session_idx absent';
  END IF;
  IF to_regclass('majordhome.contract_mensualisations_billing_request_idx') IS NOT NULL
     OR to_regclass('majordhome.contract_mensualisations_schedule_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'index GoCardless restant';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'contract_mensualisations'
                   AND indexdef LIKE 'CREATE INDEX %(stripe_mandate_id)') THEN
    RAISE EXCEPTION 'index (stripe_mandate_id) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'mensualisation_echeances'
                   AND indexname = 'mensualisation_echeances_payment_intent_uniq'
                   AND indexdef ILIKE 'CREATE UNIQUE%(stripe_payment_intent_id)%WHERE%stripe_payment_intent_id IS NOT NULL%') THEN
    RAISE EXCEPTION 'index unique partiel mensualisation_echeances_payment_intent_uniq absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'mensualisation_echeances'
                   AND indexname = 'mensualisation_echeances_dues_idx'
                   AND indexdef ILIKE '%(date_prevue)%WHERE%prevue%stripe_payment_intent_id IS NULL%') THEN
    RAISE EXCEPTION 'index partiel mensualisation_echeances_dues_idx absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'majordhome.mensualisation_echeances'::regclass AND contype = 'c'
                   AND pg_get_constraintdef(oid) LIKE '%tentatives >= 0%') THEN
    RAISE EXCEPTION 'CHECK (tentatives >= 0) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'majordhome.stripe_events'::regclass AND contype = 'u'
                   AND pg_get_constraintdef(oid) = 'UNIQUE (org_id, event_id)') THEN
    RAISE EXCEPTION 'stripe_events : UNIQUE (org_id, event_id) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'stripe_events'
                   AND indexname = 'stripe_events_mensualisation_idx' AND indexdef LIKE 'CREATE INDEX %(mensualisation_id)') THEN
    RAISE EXCEPTION 'index stripe_events_mensualisation_idx absent';
  END IF;
  IF pg_get_functiondef('public.mensualisation_accord_enregistrer(uuid, jsonb)'::regprocedure) NOT LIKE '%FROM majordhome.contracts WHERE id = p_contract_id FOR SHARE%' THEN
    RAISE EXCEPTION 'accord_enregistrer ne relit pas le contrat FOR SHARE';
  END IF;
  IF pg_get_functiondef('public.mensualisation_echeances_prendre(date, integer, uuid[])'::regprocedure) NOT LIKE '%FOR UPDATE OF e SKIP LOCKED%' THEN
    RAISE EXCEPTION 'echeances_prendre ne prend pas sous verrou SKIP LOCKED';
  END IF;
  -- Une seule signature de la prise : l'ancienne (date, integer) n'existe plus.
  IF to_regprocedure('public.mensualisation_echeances_prendre(date, integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'ancienne signature mensualisation_echeances_prendre(date, integer) encore là';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'mensualisation_echeances_prendre') <> 1 THEN
    RAISE EXCEPTION 'mensualisation_echeances_prendre : plus d''une signature';
  END IF;

  -- Les 12 RPC : service_role seul
  FOREACH f IN ARRAY ARRAY[
    'public.mensualisation_contexte(uuid)',
    'public.mensualisation_accord_enregistrer(uuid, jsonb)',
    'public.mensualisation_lier_session(uuid, jsonb)',
    'public.mensualisation_activer(uuid, jsonb)',
    'public.mensualisation_noter(uuid, jsonb)',
    'public.mensualisation_echeances_prendre(date, integer, uuid[])',
    'public.mensualisation_echeance_noter(uuid, jsonb)',
    'public.mensualisation_echeances_a_signaler(date, integer, integer)',
    'public.stripe_apply_event(uuid, jsonb, jsonb)',
    'public.mensualisation_incidents(uuid)',
    'public.mensualisation_echeance_paiement_a_verifier(uuid, text)',
    'public.mensualisation_organisations()'
  ] LOOP
    IF to_regprocedure(f) IS NULL THEN RAISE EXCEPTION '% absente', f; END IF;
    IF has_function_privilege('anon', to_regprocedure(f), 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par anon', f; END IF;
    IF has_function_privilege('authenticated', to_regprocedure(f), 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par authenticated', f; END IF;
    IF has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE') IS NOT TRUE THEN RAISE EXCEPTION '% non exécutable par service_role', f; END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure(f)) IS NOT TRUE THEN RAISE EXCEPTION '% n''est pas SECURITY DEFINER', f; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(f) AND array_to_string(proconfig, ',') = 'search_path=majordhome, public') THEN
      RAISE EXCEPTION '% sans search_path = majordhome, public', f;
    END IF;
    IF (SELECT prorettype = 'jsonb'::regtype FROM pg_proc WHERE oid = to_regprocedure(f)) IS NOT TRUE THEN RAISE EXCEPTION '% ne rend pas jsonb', f; END IF;
  END LOOP;
  -- Fonctions internes inchangées : personne d'autre que leur propriétaire
  FOREACH f IN ARRAY ARRAY['majordhome.mensualisation_transition_permise(text, text)', 'majordhome.mensualisation_recalculer_etat(uuid)'] LOOP
    IF to_regprocedure(f) IS NULL THEN RAISE EXCEPTION '% absente', f; END IF;
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% exécutable par anon ou authenticated', f;
    END IF;
  END LOOP;

  -- Tâche planifiée
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'mensualisation-echeances' AND schedule = '*/10 5-7 * * 1-5';
  IF v_cmd IS NULL THEN RAISE EXCEPTION 'tâche cron mensualisation-echeances absente ou au mauvais rythme'; END IF;
  IF v_cmd NOT LIKE '%/functions/v1/mensualisation-echeances%' OR v_cmd NOT LIKE '%mdh_cron_secret%'
     OR v_cmd NOT LIKE '%WHERE EXISTS%' OR v_cmd NOT LIKE '%alerte_blocage_at IS NULL%'
     OR v_cmd NOT LIKE '%{stripe,enabled}%' OR v_cmd NOT LIKE '%{stripe,mode}%' OR v_cmd NOT LIKE '%stripe_livemode%'
     OR v_cmd NOT LIKE '%''active'', ''en_defaut''%'
     -- I6 : contrat clos pas encore signalé ; I5 : soumise sans nouvelle pas encore signalée
     OR v_cmd NOT LIKE '%c.status%' OR v_cmd NOT LIKE '%alerte_contrat_clos_at IS NULL%' OR v_cmd NOT LIKE '%alerte_soumise_at IS NULL%' THEN
    RAISE EXCEPTION 'commande de la tâche cron inattendue : %', v_cmd;
  END IF;
  -- Récapitulatif hebdomadaire : lundi 5 h et 6 h UTC (l'edge n'envoie qu'à 7 h de Paris), action « recap »
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'mensualisation-recap-hebdo' AND schedule = '0 5,6 * * 1';
  IF v_cmd IS NULL THEN RAISE EXCEPTION 'tâche cron mensualisation-recap-hebdo absente ou au mauvais rythme'; END IF;
  IF v_cmd NOT LIKE '%/functions/v1/mensualisation-echeances%' OR v_cmd NOT LIKE '%mdh_cron_secret%' OR v_cmd NOT LIKE '%"action": "recap"%' THEN
    RAISE EXCEPTION 'commande de la tâche cron mensualisation-recap-hebdo inattendue : %', v_cmd;
  END IF;
  RAISE NOTICE 'assert-mensualisation A (structure, droits, tâche planifiée) : OK';
END $$;

-- ── B. Table des transitions d'échéance = TRANSITIONS de src/lib/mensualisation.js ────────────────
-- Les deux tables doivent rester identiques : toute modification de l'une se reporte dans l'autre ET ici.
DO $$
DECLARE
  etats text[] := ARRAY['prevue', 'soumise', 'confirmee', 'versee', 'echouee', 'annulee', 'rejetee', 'reglee_hors_prelevement'];
  attendu jsonb := '{
    "prevue": ["soumise", "confirmee", "versee", "echouee", "annulee"],
    "soumise": ["confirmee", "versee", "echouee", "annulee"],
    "confirmee": ["versee", "rejetee", "echouee"],
    "echouee": ["soumise", "confirmee", "reglee_hors_prelevement"],
    "rejetee": ["reglee_hors_prelevement"],
    "annulee": [],
    "versee": ["rejetee", "echouee"],
    "reglee_hors_prelevement": []
  }';
  de text; vers text; permis boolean;
BEGIN
  FOREACH de IN ARRAY etats LOOP
    FOREACH vers IN ARRAY etats LOOP
      permis := (attendu -> de) ? vers;
      IF majordhome.mensualisation_transition_permise(de, vers) IS DISTINCT FROM permis THEN
        RAISE EXCEPTION 'transition % → % : attendu %', de, vers, permis;
      END IF;
    END LOOP;
  END LOOP;
  IF majordhome.mensualisation_transition_permise('inconnu', 'versee') IS DISTINCT FROM false
     OR majordhome.mensualisation_transition_permise(NULL, 'versee') IS DISTINCT FROM false
     OR majordhome.mensualisation_transition_permise('prevue', NULL) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'transition inconnue ou nulle permise';
  END IF;
  RAISE NOTICE 'assert-mensualisation B (transitions) : OK';
END $$;

-- ── C à H. Fonctionnel (annulé) ─────────────────────────────────────────────
BEGIN;
SET LOCAL ROLE postgres;

-- Aides de l'essai (pg_temp : disparaissent avec la session)
CREATE FUNCTION pg_temp.ech(p_m uuid, p_rang int) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = p_m AND rang = p_rang $$;
CREATE FUNCTION pg_temp.ev_t(p_org uuid, p_id text, p_type text, p_created bigint, p_effet jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.stripe_apply_event(p_org,
    jsonb_build_object('id', p_id, 'type', p_type, 'created', p_created, 'livemode', false,
                       'objet', jsonb_build_object('id', 'obj_' || p_id, 'metadata', '{}'::jsonb)),
    p_effet) $$;
-- Même chose avec le livemode de l'événement choisi (I1 : il doit être celui de la LIGNE visée).
CREATE FUNCTION pg_temp.ev_l(p_org uuid, p_id text, p_type text, p_live boolean, p_effet jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.stripe_apply_event(p_org,
    jsonb_build_object('id', p_id, 'type', p_type, 'created', 1800000000, 'livemode', p_live,
                       'objet', jsonb_build_object('id', 'obj_' || p_id, 'metadata', '{}'::jsonb)),
    p_effet) $$;
CREATE FUNCTION pg_temp.ev(p_org uuid, p_id text, p_type text, p_effet jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.ev_t(p_org, p_id, p_type, 1800000000, p_effet) $$;
-- prendre refuse un jour au-delà du jour de Paris + 1 et now() est figé : les dates de l'essai (écrites en 2027) sont
-- décalées pour que le « 10 avril 2027 » soit le jour de Paris de l'essai (les écarts entre dates sont gardés).
CREATE FUNCTION pg_temp.j(p_d text) RETURNS date LANGUAGE sql AS $$
  SELECT p_d::date + ((now() AT TIME ZONE 'Europe/Paris')::date - date '2027-04-10') $$;
-- Photo des lignes : toute UPDATE change le ctid (updated_at ne suffit pas, now() est figé dans la transaction)
CREATE FUNCTION pg_temp.photo() RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT string_agg(id::text || ':' || ctid::text || ':' || etat, ',' ORDER BY id) FROM majordhome.mensualisation_echeances), '')
      || '|' || COALESCE((SELECT string_agg(id::text || ':' || ctid::text || ':' || etat, ',' ORDER BY id) FROM majordhome.contract_mensualisations), '') $$;

DO $$
DECLARE
  v_org uuid; v_membre uuid; v_autre_org uuid; v_intrus uuid := gen_random_uuid();
  v_client uuid; v_proj uuid; v_client2 uuid; v_client3 uuid; v_client4 uuid;
  v_contrat uuid; v_contrat_b uuid; v_contrat2 uuid; v_contrat_v uuid; v_equip uuid; v_label text;
  v_annee int := 2027;
  v_base jsonb; v_session jsonb;
  v_ech12 jsonb; v_ech_fausse jsonb;
  m1 uuid; m2 uuid; mb uuid; mc uuid; m5 uuid; mv uuid;
  e uuid; e_v uuid;
  r jsonb; n int; s text; avant text; apres text; v_quand timestamptz;
  e1 text := repeat('a', 64); e2 text := repeat('b', 64); e3 text := repeat('c', 64); e4 text := repeat('d', 64);
  cle text;
BEGIN
  -- ── Données d'essai ────────────────────────────────────────────────────
  IF EXISTS (SELECT 1 FROM majordhome.contract_mensualisations) THEN RAISE EXCEPTION 'tables de mensualisation non vides avant l''essai'; END IF;
  SELECT cl.org_id INTO v_org FROM majordhome.clients cl
   WHERE EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = cl.org_id AND om.user_id IS NOT NULL)
   GROUP BY cl.org_id HAVING count(*) >= 2 ORDER BY count(*) DESC LIMIT 1;
  IF v_org IS NULL THEN RAISE EXCEPTION 'aucune organisation avec membres et clients dans la photo'; END IF;
  SELECT om.user_id INTO v_membre FROM core.organization_members om WHERE om.org_id = v_org AND om.user_id IS NOT NULL LIMIT 1;
  SELECT cl.id, cl.project_id INTO v_client, v_proj FROM majordhome.clients cl
   WHERE cl.org_id = v_org AND NOT EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.client_id = cl.id)
   ORDER BY cl.created_at DESC LIMIT 1;
  SELECT cl.id INTO v_client2 FROM majordhome.clients cl
   WHERE cl.org_id = v_org AND cl.id <> v_client AND NOT EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.client_id = cl.id)
   ORDER BY cl.created_at DESC LIMIT 1;
  SELECT cl.id INTO v_client3 FROM majordhome.clients cl
   WHERE cl.org_id = v_org AND cl.id NOT IN (v_client, v_client2) AND NOT EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.client_id = cl.id)
   ORDER BY cl.created_at DESC LIMIT 1;
  SELECT cl.id INTO v_client4 FROM majordhome.clients cl
   WHERE cl.org_id = v_org AND cl.id NOT IN (v_client, v_client2, v_client3) AND NOT EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.client_id = cl.id)
   ORDER BY cl.created_at DESC LIMIT 1;
  IF v_client IS NULL OR v_client2 IS NULL OR v_client3 IS NULL OR v_client4 IS NULL THEN RAISE EXCEPTION 'quatre clients sans contrat introuvables'; END IF;
  UPDATE majordhome.clients SET email = 'essai.mensualisation@example.test', first_name = 'Marie', last_name = 'DURAND' WHERE id = v_client;

  -- Une organisation voisine (Stripe activé aussi) et son membre
  INSERT INTO core.organizations (name, settings)
  VALUES ('Essai voisine', '{"stripe": {"enabled": true, "mode": "test", "payment_method_configuration": "pmc_voisine"}}'::jsonb)
  RETURNING id INTO v_autre_org;
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_autre_org, v_intrus, 'org_admin', 'active');

  UPDATE core.organizations
     SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
           'mensualisation', jsonb_build_object('enabled', true, 'jour_prelevement', 10, 'annee', v_annee),
           'stripe', jsonb_build_object('enabled', true, 'mode', 'test', 'payment_method_configuration', 'pmc_test'),
           'gocardless', jsonb_build_object('enabled', true, 'environment', 'sandbox'),
           'brand_name', 'Essai Énergie', 'phone', '05 00 00 00 00', 'logo_url', 'https://example.test/logo.png',
           'zz_cle_privee_essai', 'NE-DOIT-PAS-SORTIR')
   WHERE id = v_org;

  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_org, v_client, 'active', 213.00) RETURNING id INTO v_contrat;
  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_org, v_client3, 'active', 213.00) RETURNING id INTO v_contrat_b;
  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_org, v_client2, 'active', 82.50) RETURNING id INTO v_contrat2;
  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_autre_org, v_client4, 'active', 82.50) RETURNING id INTO v_contrat_v;
  SELECT id, label INTO v_equip, v_label FROM majordhome.pricing_equipment_types ORDER BY sort_order, label LIMIT 1;
  IF v_equip IS NULL THEN RAISE EXCEPTION 'aucun type d''équipement dans la photo'; END IF;
  INSERT INTO majordhome.equipments (project_id, category, equipment_type_id) VALUES (v_proj, 'poele', v_equip) RETURNING id INTO v_equip;
  INSERT INTO majordhome.contract_equipments (contract_id, equipment_id) VALUES (v_contrat, v_equip);

  v_base := jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12, 'jour_prelevement', 10,
              'nom', '  Marie DURAND ', 'ip', '1.2.3.4', 'navigateur', 'Essai/1.0', 'email', 'essai.mensualisation@example.test',
              'empreinte', e1, 'texte', 'Vous vous engagez pour l''année.',
              -- tentative de forcer l'organisation et le client : doit être ignorée
              'org_id', v_autre_org, 'client_id', v_client2);
  v_session := jsonb_build_object('customer_id', 'cus_A', 'session_id', 'cs_A', 'session_url', 'https://checkout.stripe.com/c/pay/cs_A',
                                  'session_expires_at', now() + interval '24 hours', 'livemode', false);
  -- Échéancier : 22 janvier (rang 1), 10 février (rang 2), puis le 10 de chaque mois
  SELECT jsonb_agg(jsonb_build_object('rang', k, 'date', CASE WHEN k = 1 THEN make_date(v_annee, 1, 22) ELSE make_date(v_annee, k, 10) END,
                                      'montant_centimes', 1775) ORDER BY k)
    INTO v_ech12 FROM generate_series(1, 12) k;
  SELECT jsonb_agg(jsonb_build_object('rang', k, 'date', make_date(v_annee, k, 10), 'montant_centimes', CASE WHEN k = 12 THEN 1776 ELSE 1775 END) ORDER BY k)
    INTO v_ech_fausse FROM generate_series(1, 12) k;

  -- ── C. Accord et session ───────────────────────────────────────────────
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || '{"nom": "   "}');
  IF r ->> 'code' IS DISTINCT FROM 'nom_requis' THEN RAISE EXCEPTION 'accord sans nom accepté : %', r; END IF;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || '{"empreinte": "pas-un-hash"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'empreinte invalide acceptée : %', r; END IF;
  r := public.mensualisation_accord_enregistrer(gen_random_uuid(), v_base);
  IF r ->> 'code' IS DISTINCT FROM 'contrat_inconnu' THEN RAISE EXCEPTION 'contrat inconnu accepté : %', r; END IF;

  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'reprise')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'accord refusé : %', r; END IF;
  m1 := (r ->> 'id')::uuid;
  IF (SELECT org_id = v_org AND client_id = v_client AND etat = 'en_attente_mandat' AND montant_annuel_centimes = 21300
             AND accord_nom = 'Marie DURAND' AND accord_ip = '1.2.3.4' AND accord_empreinte = e1 AND stripe_livemode IS NULL
        FROM majordhome.contract_mensualisations WHERE id = m1) IS NOT TRUE THEN
    RAISE EXCEPTION 'ligne d''accord inattendue (organisation ou client pris dans la charge utile ?)';
  END IF;
  -- Rejeu à l'identique → reprise, une seule ligne
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'reprise')::boolean IS NOT TRUE OR (r ->> 'id')::uuid IS DISTINCT FROM m1 THEN RAISE EXCEPTION 'rejeu : reprise attendue : %', r; END IF;
  IF (SELECT count(*) FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat) <> 1 THEN RAISE EXCEPTION 'rejeu : plus d''une ligne'; END IF;

  -- lier_session : paramètres
  FOREACH cle IN ARRAY ARRAY['{"livemode": null}', '{"livemode": "false"}', '{"session_url": "http://checkout.stripe.com/x"}',
                           '{"session_id": ""}', '{"customer_id": null}', '{"session_expires_at": "pas une date"}'] LOOP
    r := public.mensualisation_lier_session(m1, v_session || cle::jsonb);
    IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'lier_session accepte % : %', cle, r; END IF;
  END LOOP;
  r := public.mensualisation_lier_session(m1, v_session || jsonb_build_object('session_url', 'https://checkout.stripe.com/' || repeat('x', 1000)));
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'lier_session accepte une adresse de plus de 1000 caractères : %', r; END IF;
  r := public.mensualisation_lier_session(gen_random_uuid(), v_session);
  IF r ->> 'code' IS DISTINCT FROM 'mensualisation_inconnue' THEN RAISE EXCEPTION 'lier_session sur une ligne inconnue : %', r; END IF;

  r := public.mensualisation_lier_session(m1, v_session);
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'lier_session refusée : %', r; END IF;
  IF (SELECT stripe_customer_id = 'cus_A' AND stripe_session_id = 'cs_A' AND stripe_session_url = 'https://checkout.stripe.com/c/pay/cs_A'
             AND stripe_session_expires_at = now() + interval '24 hours' AND stripe_livemode = false
        FROM majordhome.contract_mensualisations WHERE id = m1) IS NOT TRUE THEN
    RAISE EXCEPTION 'lier_session : colonnes non posées';
  END IF;
  r := public.mensualisation_lier_session(m1, v_session);
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'lier_session rejouée refusée : %', r; END IF;
  -- Rejeu de l'accord → reprise avec l'adresse de session
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'reprise')::boolean IS NOT TRUE OR (r ->> 'id')::uuid IS DISTINCT FROM m1
     OR r ->> 'session_url' IS DISTINCT FROM 'https://checkout.stripe.com/c/pay/cs_A' THEN
    RAISE EXCEPTION 'rejeu après session : reprise avec session_url attendue : %', r;
  END IF;
  IF (SELECT count(*) FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat) <> 1 THEN RAISE EXCEPTION 'rejeu : plus d''une ligne'; END IF;
  -- Une autre session → deja_liee, rien ne bouge
  r := public.mensualisation_lier_session(m1, v_session || '{"session_id": "cs_AUTRE", "session_url": "https://checkout.stripe.com/c/pay/cs_AUTRE"}');
  IF r ->> 'code' IS DISTINCT FROM 'deja_liee'
     OR (SELECT stripe_session_id || '|' || stripe_session_url FROM majordhome.contract_mensualisations WHERE id = m1)
        <> 'cs_A|https://checkout.stripe.com/c/pay/cs_A' THEN
    RAISE EXCEPTION 'session remplacée par une autre : %', r;
  END IF;
  -- Montant qui n'est plus celui du contrat → offre_modifiee, rien ne bouge
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('montant_annuel_centimes', 21400, 'empreinte', e3));
  IF r ->> 'code' IS DISTINCT FROM 'offre_modifiee' THEN RAISE EXCEPTION 'montant différent accepté : %', r; END IF;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m1) <> 'en_attente_mandat' THEN RAISE EXCEPTION 'offre_modifiee a abandonné l''attente'; END IF;
  -- Contrat qui n'est plus actif
  UPDATE majordhome.contracts SET status = 'cancelled' WHERE id = v_contrat;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF r ->> 'code' IS DISTINCT FROM 'contrat_inactif' THEN RAISE EXCEPTION 'reprise sur un contrat résilié : %', r; END IF;
  UPDATE majordhome.contracts SET status = 'active' WHERE id = v_contrat;

  -- Session expirée → abandonnée au nouvel accord, même à empreinte égale
  UPDATE majordhome.contract_mensualisations SET stripe_session_expires_at = now() - interval '1 minute' WHERE id = m1;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'reprise')::boolean IS NOT FALSE OR (r ->> 'id')::uuid = m1 THEN RAISE EXCEPTION 'session expirée reprise : %', r; END IF;
  m2 := (r ->> 'id')::uuid;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m1) <> 'abandonnee' THEN RAISE EXCEPTION 'session expirée non abandonnée'; END IF;
  r := public.mensualisation_lier_session(m1, v_session);
  IF r ->> 'code' IS DISTINCT FROM 'etat_invalide' THEN RAISE EXCEPTION 'lier_session sur une abandonnée : %', r; END IF;
  -- Sans session, accord de plus d'une heure → abandonnée aussi
  UPDATE majordhome.contract_mensualisations SET accord_at = now() - interval '2 hours' WHERE id = m2;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'reprise')::boolean IS NOT FALSE OR (r ->> 'id')::uuid = m2 THEN RAISE EXCEPTION 'accord sans session de plus d''une heure repris : %', r; END IF;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'abandonnee' THEN RAISE EXCEPTION 'accord sans session non abandonné'; END IF;
  m2 := (r ->> 'id')::uuid;

  -- Client Stripe déjà connu : même organisation, même client, même mode. Un client n'a qu'un contrat
  -- (contracts_client_id_key) : la nouvelle adhésion du même client se fait sur le même contrat (m2, sans session).
  r := public.mensualisation_contexte(v_contrat);
  IF r ->> 'stripe_customer_connu' IS DISTINCT FROM 'cus_A' THEN RAISE EXCEPTION 'stripe_customer_connu : cus_A attendu : %', r ->> 'stripe_customer_connu'; END IF;
  IF NOT (r ? 'stripe_customer_connu') THEN RAISE EXCEPTION 'contexte sans stripe_customer_connu'; END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,mode}', '"live"') WHERE id = v_org;
  r := public.mensualisation_contexte(v_contrat);
  IF NOT (r ? 'stripe_customer_connu') OR r -> 'stripe_customer_connu' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'stripe_customer_connu d''un autre mode rendu : %', r -> 'stripe_customer_connu';
  END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,mode}', '"test"') WHERE id = v_org;
  IF public.mensualisation_contexte(v_contrat2) -> 'stripe_customer_connu' <> 'null'::jsonb
     OR public.mensualisation_contexte(v_contrat_b) -> 'stripe_customer_connu' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'stripe_customer_connu d''un autre client rendu';
  END IF;
  RAISE NOTICE 'assert-mensualisation C (accord, session, client connu) : OK';

  -- ── D. Activation (Review Focus 4) ─────────────────────────────────────
  r := public.mensualisation_lier_session(m2, v_session || '{"session_id": "cs_A2", "session_url": "https://checkout.stripe.com/c/pay/cs_A2"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'lier_session m2 : %', r; END IF;

  -- noter : setup intent posé une fois
  r := public.mensualisation_noter(m2, '{"stripe_setup_intent_id": "seti_A"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (SELECT stripe_setup_intent_id FROM majordhome.contract_mensualisations WHERE id = m2) <> 'seti_A' THEN
    RAISE EXCEPTION 'noter setup intent : %', r;
  END IF;
  r := public.mensualisation_noter(m2, '{"stripe_setup_intent_id": "seti_A"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter setup intent identique refusé : %', r; END IF;
  r := public.mensualisation_noter(m2, '{"stripe_setup_intent_id": "seti_B"}');
  IF r ->> 'code' IS DISTINCT FROM 'setup_intent_deja_pose'
     OR (SELECT stripe_setup_intent_id FROM majordhome.contract_mensualisations WHERE id = m2) <> 'seti_A' THEN
    RAISE EXCEPTION 'setup intent écrasé : %', r;
  END IF;
  FOREACH cle IN ARRAY ARRAY['{}', '{"etat": "active"}', '{"stripe_setup_intent_id": ""}', '{"confirmation_sent_at": "pas une date"}',
                           '{"gc_instalment_schedule_id": "IS1"}', '{"incident_code": "x"}'] LOOP
    r := public.mensualisation_noter(m2, cle::jsonb);
    IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'noter accepte % : %', cle, r; END IF;
  END LOOP;
  r := public.mensualisation_noter(gen_random_uuid(), '{"stripe_setup_intent_id": "seti_A"}');
  IF r ->> 'code' IS DISTINCT FROM 'mensualisation_inconnue' THEN RAISE EXCEPTION 'noter sur une ligne inconnue : %', r; END IF;

  v_base := jsonb_build_object('customer_id', 'cus_A', 'setup_intent_id', 'seti_A', 'payment_method_id', 'pm_A', 'mandate_id', 'mandate_A');
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('echeances', v_ech_fausse));
  IF r ->> 'code' IS DISTINCT FROM 'echeancier_incoherent' THEN RAISE EXCEPTION 'somme fausse acceptée : %', r; END IF;
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('customer_id', 'cus_AUTRE', 'echeances', v_ech12));
  IF r ->> 'code' IS DISTINCT FROM 'client_different' THEN RAISE EXCEPTION 'autre client Stripe accepté : %', r; END IF;
  -- Un setup intent déjà noté n'est jamais remplacé
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('setup_intent_id', 'seti_B', 'echeances', v_ech12));
  IF r ->> 'code' IS DISTINCT FROM 'setup_intent_deja_pose'
     OR (SELECT stripe_setup_intent_id FROM majordhome.contract_mensualisations WHERE id = m2) <> 'seti_A' THEN
    RAISE EXCEPTION 'activation : setup intent remplacé : %', r;
  END IF;
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('payment_method_id', '', 'echeances', v_ech12));
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'activation sans moyen de paiement : %', r; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2)
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_attente_mandat' THEN
    RAISE EXCEPTION 'activation refusée : des lignes ont été écrites';
  END IF;
  r := public.mensualisation_activer(m1, v_base || jsonb_build_object('echeances', v_ech12));
  IF r ->> 'code' IS DISTINCT FROM 'etat_invalide' THEN RAISE EXCEPTION 'mensualisation abandonnée activée : %', r; END IF;
  r := public.mensualisation_activer(gen_random_uuid(), v_base || jsonb_build_object('echeances', v_ech12));
  IF r ->> 'code' IS DISTINCT FROM 'mensualisation_inconnue' THEN RAISE EXCEPTION 'activation d''une ligne inconnue : %', r; END IF;

  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('echeances', v_ech12));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'activation refusée : %', r; END IF;
  SELECT count(*) INTO n FROM majordhome.mensualisation_echeances
   WHERE mensualisation_id = m2 AND etat = 'prevue' AND org_id = v_org AND tentatives = 0 AND prise_at IS NULL AND stripe_payment_intent_id IS NULL;
  IF n <> 12 THEN RAISE EXCEPTION 'activation : % échéances au lieu de 12', n; END IF;
  IF (SELECT etat || '|' || stripe_mandate_id || '|' || stripe_customer_id || '|' || stripe_payment_method_id || '|' || stripe_setup_intent_id
        FROM majordhome.contract_mensualisations WHERE id = m2) <> 'active|mandate_A|cus_A|pm_A|seti_A' THEN
    RAISE EXCEPTION 'activation : ligne inattendue';
  END IF;
  -- Rejeu → deja, toujours 12 échéances, rien d'écrit
  avant := pg_temp.photo();
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('echeances', v_ech12));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT TRUE OR (r ->> 'confirmation_envoyee')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'rejeu d''activation : %', r;
  END IF;
  IF pg_temp.photo() <> avant OR (SELECT count(*) FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2) <> 12 THEN
    RAISE EXCEPTION 'rejeu d''activation : des lignes ont bougé';
  END IF;
  -- Une mensualisation active ferme l'accord
  r := public.mensualisation_accord_enregistrer(v_contrat, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12,
         'jour_prelevement', 10, 'nom', 'Marie DURAND', 'empreinte', e3, 'texte', 'T'));
  IF r ->> 'code' IS DISTINCT FROM 'deja_mensualise' THEN RAISE EXCEPTION 'second accord sur un contrat mensualisé : %', r; END IF;
  -- Confirmation : la première date reste
  r := public.mensualisation_noter(m2, jsonb_build_object('confirmation_sent_at', '2027-01-02T10:00:00Z'));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter confirmation refusé : %', r; END IF;
  PERFORM public.mensualisation_noter(m2, jsonb_build_object('confirmation_sent_at', '2027-03-02T10:00:00Z'));
  IF (SELECT confirmation_sent_at FROM majordhome.contract_mensualisations WHERE id = m2) <> '2027-01-02T10:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'confirmation : la première date doit rester';
  END IF;
  r := public.mensualisation_activer(m2, v_base || jsonb_build_object('echeances', '[]'::jsonb));
  IF (r ->> 'deja')::boolean IS NOT TRUE OR (r ->> 'confirmation_envoyee')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'rejeu après confirmation : %', r; END IF;

  -- Contexte de la mensualisation active : clés Stripe, aucune clé GoCardless
  r := public.mensualisation_contexte(v_contrat);
  IF r #>> '{mensualisation,id}' IS DISTINCT FROM m2::text OR jsonb_array_length(r #> '{mensualisation,echeances}') <> 12 THEN
    RAISE EXCEPTION 'contexte : mensualisation active absente : %', r -> 'mensualisation';
  END IF;
  FOREACH cle IN ARRAY ARRAY['stripe_customer_id', 'stripe_session_id', 'stripe_session_url', 'stripe_session_expires_at', 'stripe_setup_intent_id',
                           'stripe_payment_method_id', 'stripe_mandate_id', 'stripe_livemode'] LOOP
    IF NOT ((r -> 'mensualisation') ? cle) THEN RAISE EXCEPTION 'contexte : clé % absente', cle; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(r -> 'mensualisation') x WHERE x LIKE 'gc\_%' OR x LIKE 'incident%') THEN
    RAISE EXCEPTION 'contexte : clé GoCardless rendue : %', r -> 'mensualisation';
  END IF;
  IF r #>> '{mensualisation,stripe_mandate_id}' <> 'mandate_A' OR r #>> '{mensualisation,stripe_session_url}' <> 'https://checkout.stripe.com/c/pay/cs_A2'
     OR (r #>> '{mensualisation,stripe_livemode}')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'contexte : valeurs Stripe inattendues : %', r -> 'mensualisation';
  END IF;
  IF NOT ((r #> '{mensualisation,echeances,0}') ? 'stripe_payment_intent_id') OR (r #> '{mensualisation,echeances,0}') ? 'gc_payment_id' THEN
    RAISE EXCEPTION 'contexte : échéances sans stripe_payment_intent_id';
  END IF;
  UPDATE majordhome.mensualisation_echeances SET date_prevue = date_prevue + (pg_temp.j('2027-04-10') - date '2027-04-10') WHERE mensualisation_id = m2;
  RAISE NOTICE 'assert-mensualisation D (activation, noter) : OK';

  -- ── E. Prise d'une échéance (Review Focus 1 et 3) ──────────────────────
  r := public.mensualisation_echeances_prendre(NULL, 10);
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'prendre sans date : %', r; END IF;
  r := public.mensualisation_echeances_prendre(((now() AT TIME ZONE 'Europe/Paris')::date + 2), 10);
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides'
     OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances WHERE prise_at IS NOT NULL OR tentatives <> 0) THEN
    RAISE EXCEPTION 'prendre au-delà du jour de Paris + 1 accepté : %', r;
  END IF;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), -1);
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'prendre avec un retard négatif : %', r; END IF;

  -- Organisation exclue (coupe-circuit de l'edge) : rien n'est pris, aucun bail posé ; une autre exclue ou une liste
  -- vide ne gênent pas.
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10, ARRAY[v_org]);
  IF (r ->> 'ok')::boolean IS NOT TRUE OR r -> 'echeance' <> 'null'::jsonb
     OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances WHERE prise_at IS NOT NULL OR tentatives <> 0) THEN
    RAISE EXCEPTION 'prendre : organisation exclue prise : %', r;
  END IF;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10, ARRAY[gen_random_uuid(), v_autre_org]);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM pg_temp.ech(m2, 2) THEN RAISE EXCEPTION 'prendre : exclusion d''une autre organisation : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET prise_at = NULL, tentatives = 0 WHERE id = pg_temp.ech(m2, 2);
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10, ARRAY[]::uuid[]);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM pg_temp.ech(m2, 2) THEN RAISE EXCEPTION 'prendre : liste d''exclusion vide : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET prise_at = NULL, tentatives = 0 WHERE id = pg_temp.ech(m2, 2);

  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10);
  e := pg_temp.ech(m2, 2);
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r #>> '{echeance,id}')::uuid IS DISTINCT FROM e THEN
    RAISE EXCEPTION 'prendre le 10 février : rang 2 attendu (le rang 1 a 19 jours de retard) : %', r;
  END IF;
  IF (r #>> '{echeance,rang}')::int <> 2 OR (r #>> '{echeance,tentatives}')::int <> 1 OR (r #>> '{echeance,org_id}')::uuid <> v_org
     OR (r #>> '{echeance,mensualisation_id}')::uuid <> m2 OR (r #>> '{echeance,contract_id}')::uuid <> v_contrat
     OR r #>> '{echeance,contract_number}' IS NULL OR (r #>> '{echeance,annee}')::int <> 2027 OR (r #>> '{echeance,nb_echeances}')::int <> 12
     OR (r #>> '{echeance,date_prevue}')::date <> pg_temp.j('2027-02-10') OR (r #>> '{echeance,montant_centimes}')::int <> 1775
     OR r #>> '{echeance,stripe_customer_id}' <> 'cus_A' OR r #>> '{echeance,stripe_payment_method_id}' <> 'pm_A'
     OR r #>> '{echeance,stripe_mandate_id}' <> 'mandate_A' OR (r #>> '{echeance,stripe_livemode}')::boolean IS NOT FALSE
     OR r #>> '{echeance,payment_method_configuration}' IS DISTINCT FROM 'pmc_test' THEN
    RAISE EXCEPTION 'prendre : échéance rendue inattendue : %', r;
  END IF;
  IF (SELECT tentatives = 1 AND prise_at = now() FROM majordhome.mensualisation_echeances WHERE id = e) IS NOT TRUE THEN
    RAISE EXCEPTION 'prendre : bail non posé';
  END IF;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10);
  IF (r ->> 'ok')::boolean IS NOT TRUE OR r -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'second appel : rien attendu (bail en cours) : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET prise_at = prise_at - interval '31 minutes' WHERE id = e;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM e OR (r #>> '{echeance,tentatives}')::int <> 2 THEN
    RAISE EXCEPTION 'bail expiré : rang 2 attendu de nouveau, tentatives = 2 : %', r;
  END IF;

  -- noter : paramètres
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'soumise sans paiement acceptée : %', r; END IF;
  r := public.mensualisation_echeance_noter(e, '{"issue": "versee", "payment_intent_id": "pi_A"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'issue inconnue acceptée : %', r; END IF;
  r := public.mensualisation_echeance_noter(gen_random_uuid(), '{"issue": "soumise", "payment_intent_id": "pi_A"}');
  IF r ->> 'code' IS DISTINCT FROM 'echeance_inconnue' THEN RAISE EXCEPTION 'échéance inconnue : %', r; END IF;

  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_A"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR r ->> 'effet' IS DISTINCT FROM 'echeance_soumise' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m2
     OR r ->> 'mensualisation_etat' IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'noter soumise : %', r;
  END IF;
  IF (SELECT etat || '|' || stripe_payment_intent_id FROM majordhome.mensualisation_echeances WHERE id = e) <> 'soumise|pi_A' THEN
    RAISE EXCEPTION 'noter soumise : échéance non soumise';
  END IF;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-02-10'), 10);
  IF r -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'une échéance soumise reprise : %', r; END IF;
  SELECT ctid::text INTO avant FROM majordhome.mensualisation_echeances WHERE id = e;
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_B"}');
  IF r ->> 'code' IS DISTINCT FROM 'paiement_different'
     OR (SELECT ctid::text || '|' || stripe_payment_intent_id FROM majordhome.mensualisation_echeances WHERE id = e) <> avant || '|pi_A' THEN
    RAISE EXCEPTION 'paiement différent : la ligne a bougé : %', r;
  END IF;
  -- Paiement déjà porté par une autre échéance ⇒ paiement_different, rien d'écrit
  SELECT ctid::text INTO avant FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 7);
  r := public.mensualisation_echeance_noter(pg_temp.ech(m2, 7), '{"issue": "soumise", "payment_intent_id": "pi_A"}');
  IF r ->> 'code' IS DISTINCT FROM 'paiement_different'
     OR (SELECT ctid::text FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 7)) <> avant THEN
    RAISE EXCEPTION 'paiement d''une autre échéance accepté : %', r;
  END IF;
  -- Déjà soumise : sans changement, jamais de recul
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' THEN RAISE EXCEPTION 'soumise rejouée : %', r; END IF;

  -- Rien n'est pris : Stripe désactivé, mensualisation résiliée, autre mode
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'false') WHERE id = v_org;
  IF public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10) -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'prise avec Stripe désactivé'; END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'true') WHERE id = v_org;
  UPDATE majordhome.contract_mensualisations SET etat = 'resiliee' WHERE id = m2;
  IF public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10) -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'prise sur une mensualisation résiliée'; END IF;
  UPDATE majordhome.contract_mensualisations SET etat = 'active', stripe_livemode = true WHERE id = m2;
  IF public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10) -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'prise d''une mensualisation réelle en mode test'; END IF;
  -- Contrat clos (I6) : ses échéances ne sont plus prises, quel que soit le statut non actif
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = false WHERE id = m2;
  FOREACH s IN ARRAY ARRAY['cancelled', 'archived', 'pending'] LOOP
    UPDATE majordhome.contracts SET status = s::majordhome.contract_status WHERE id = v_contrat;
    IF public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10) -> 'echeance' <> 'null'::jsonb THEN
      RAISE EXCEPTION 'prise sur un contrat %', s;
    END IF;
  END LOOP;
  UPDATE majordhome.contracts SET status = 'active' WHERE id = v_contrat;
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = true WHERE id = m2;
  -- Réelle avec l'organisation en mode réel : prise
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,mode}', '"live"') WHERE id = v_org;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM pg_temp.ech(m2, 3) OR (r #>> '{echeance,stripe_livemode}')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'mensualisation réelle en mode réel non prise : %', r;
  END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,mode}', '"test"') WHERE id = v_org;
  UPDATE majordhome.mensualisation_echeances SET prise_at = NULL, tentatives = 0 WHERE id = pg_temp.ech(m2, 3);
  -- En défaut : la prise continue (C14)
  UPDATE majordhome.contract_mensualisations SET etat = 'en_defaut', stripe_livemode = false WHERE id = m2;
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-03-10'), 10);
  e := pg_temp.ech(m2, 3);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM e THEN RAISE EXCEPTION 'prise sur une mensualisation en défaut : rang 3 attendu : %', r; END IF;
  UPDATE majordhome.contract_mensualisations SET etat = 'active' WHERE id = m2;
  -- Échec : échéance échouée, mensualisation en défaut, cause notée
  r := public.mensualisation_echeance_noter(e, '{"issue": "echouee", "payment_intent_id": "pi_C", "cause": "card_declined"}');
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_echouee' OR r ->> 'mensualisation_etat' IS DISTINCT FROM 'en_defaut' THEN RAISE EXCEPTION 'noter echouee : %', r; END IF;
  IF (SELECT etat || '|' || stripe_payment_intent_id || '|' || derniere_cause FROM majordhome.mensualisation_echeances WHERE id = e) <> 'echouee|pi_C|card_declined'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_defaut' THEN
    RAISE EXCEPTION 'noter echouee : lignes inattendues';
  END IF;
  -- Panne : la cause est notée, ni l'état ni le bail ne bougent
  r := public.mensualisation_echeances_prendre(pg_temp.j('2027-04-10'), 10);
  e := pg_temp.ech(m2, 4);
  IF (r #>> '{echeance,id}')::uuid IS DISTINCT FROM e THEN RAISE EXCEPTION 'prise du rang 4 : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET prise_at = '2027-04-10T05:00:00Z' WHERE id = e;
  r := public.mensualisation_echeance_noter(e, '{"issue": "panne", "cause": "rate_limit"}');
  IF r ->> 'effet' IS DISTINCT FROM 'panne_notee' THEN RAISE EXCEPTION 'noter panne : %', r; END IF;
  IF (SELECT etat = 'prevue' AND derniere_cause = 'rate_limit' AND prise_at = '2027-04-10T05:00:00Z'::timestamptz AND stripe_payment_intent_id IS NULL
        FROM majordhome.mensualisation_echeances WHERE id = e) IS NOT TRUE THEN
    RAISE EXCEPTION 'noter panne : état, bail ou paiement touchés';
  END IF;
  -- Paiement soumis sur une échéance close entre la prise et la note (résiliation) : effet dédié, le paiement est
  -- posé pour être retrouvé, l'état ne bouge pas.
  e := pg_temp.ech(m2, 8);
  UPDATE majordhome.mensualisation_echeances SET etat = 'annulee' WHERE id = e;
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_Z"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR r ->> 'effet' IS DISTINCT FROM 'echeance_plus_prevue' THEN RAISE EXCEPTION 'soumise sur échéance annulée : %', r; END IF;
  IF (SELECT etat || '|' || stripe_payment_intent_id FROM majordhome.mensualisation_echeances WHERE id = e) <> 'annulee|pi_Z' THEN
    RAISE EXCEPTION 'soumise sur échéance annulée : état changé ou paiement non posé';
  END IF;
  -- Rejouée (même paiement) : toujours signalée.
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_Z"}');
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_plus_prevue' THEN RAISE EXCEPTION 'soumise rejouée sur échéance annulée : %', r; END IF;
  FOREACH s IN ARRAY ARRAY['reglee_hors_prelevement', 'rejetee'] LOOP
    UPDATE majordhome.mensualisation_echeances SET etat = s WHERE id = e;
    r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_Z"}');
    IF r ->> 'effet' IS DISTINCT FROM 'echeance_plus_prevue' THEN RAISE EXCEPTION 'soumise sur échéance % : %', s, r; END IF;
  END LOOP;
  -- Déjà soumise ou confirmée par le webhook avec ce paiement : sans_changement (pas d'alerte).
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee' WHERE id = e;
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_Z"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' THEN RAISE EXCEPTION 'soumise sur échéance confirmée : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET etat = 'prevue', stripe_payment_intent_id = NULL WHERE id = e;
  RAISE NOTICE 'assert-mensualisation E (prise, bail, issues) : OK';

  -- ── F. Échéances à signaler (Review Focus 3) ───────────────────────────
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-10'), 3, 10);
  e := pg_temp.ech(m2, 1);
  SELECT count(*) INTO n FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid IN (SELECT id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2);
  IF (r ->> 'ok')::boolean IS NOT TRUE OR n <> 1 THEN RAISE EXCEPTION 'à signaler le 10 février : rang 1 seul attendu : %', r; END IF;
  SELECT x INTO r FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e;
  IF r ->> 'motif' IS DISTINCT FROM 'blocage' OR (r ->> 'retard_jours')::int <> 19 OR (r ->> 'rang')::int <> 1 OR (r ->> 'nb_echeances')::int <> 12
     OR (r ->> 'org_id')::uuid <> v_org OR (r ->> 'date_prevue')::date <> pg_temp.j('2027-01-22') OR (r ->> 'montant_centimes')::int <> 1775
     OR r ->> 'contract_number' IS NULL OR r ->> 'client_nom' IS DISTINCT FROM 'Marie DURAND' OR (r ->> 'tentatives')::int <> 0
     OR NOT (r ? 'derniere_cause') THEN
    RAISE EXCEPTION 'à signaler : rang 1 inattendu : %', r;
  END IF;
  -- Mode de la mensualisation différent de celui de l'organisation : rien à signaler
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = true WHERE id = m2;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-10'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'org_id')::uuid = v_org) THEN
    RAISE EXCEPTION 'à signaler : mensualisation d''un autre mode rendue : %', r;
  END IF;
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = false WHERE id = m2;
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_blocage"}');
  IF r ->> 'effet' IS DISTINCT FROM 'alerte_notee' OR (SELECT alerte_blocage_at FROM majordhome.mensualisation_echeances WHERE id = e) <> now() THEN
    RAISE EXCEPTION 'noter alerte_blocage : %', r;
  END IF;
  UPDATE majordhome.mensualisation_echeances SET alerte_blocage_at = '2027-02-10T06:00:00Z' WHERE id = e;
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_blocage"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement'
     OR (SELECT alerte_blocage_at FROM majordhome.mensualisation_echeances WHERE id = e) <> '2027-02-10T06:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'alerte_blocage rejouée : la première date doit rester : %', r;
  END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-10'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'rang 1 signalé deux fois : %', r; END IF;
  -- Une échéance du 5 février non prise : retard à 5 jours, une fois ; puis blocage le 16
  e := pg_temp.ech(m2, 5);
  UPDATE majordhome.mensualisation_echeances SET date_prevue = pg_temp.j('2027-02-05') WHERE id = e;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-10'), 3, 10);
  SELECT x INTO r FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e;
  IF r ->> 'motif' IS DISTINCT FROM 'retard' OR (r ->> 'retard_jours')::int <> 5 THEN RAISE EXCEPTION 'échéance du 5 février : retard de 5 jours attendu : %', r; END IF;
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_retard"}');
  IF r ->> 'effet' IS DISTINCT FROM 'alerte_notee' THEN RAISE EXCEPTION 'noter alerte_retard : %', r; END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-10'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'retard signalé deux fois : %', r; END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-16'), 3, 10);
  SELECT x INTO r FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e;
  IF r ->> 'motif' IS DISTINCT FROM 'blocage' OR (r ->> 'retard_jours')::int <> 11 THEN RAISE EXCEPTION 'échéance du 5 février le 16 : blocage attendu : %', r; END IF;
  -- Une échéance de plus de 10 jours n'est jamais prise
  IF public.mensualisation_echeances_prendre(pg_temp.j('2027-02-16'), 10) -> 'echeance' <> 'null'::jsonb THEN RAISE EXCEPTION 'échéance bloquée prise'; END IF;
  -- Stripe désactivé : rien à signaler
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'false') WHERE id = v_org;
  IF jsonb_array_length(public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-16'), 3, 10) -> 'echeances') <> 0 THEN RAISE EXCEPTION 'signalé avec Stripe désactivé'; END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'true') WHERE id = v_org;
  -- Contrat clos (I6) : les échéances dues non prélevées remontent « contrat_clos », jamais en retard ni en blocage,
  -- chacune une fois.
  UPDATE majordhome.contracts SET status = 'cancelled' WHERE id = v_contrat;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-16'), 3, 10);
  SELECT string_agg((x ->> 'rang') || ':' || (x ->> 'motif'), ',' ORDER BY (x ->> 'rang')::int) INTO s
    FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid IN (SELECT id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2);
  IF s IS DISTINCT FROM '1:contrat_clos,5:contrat_clos' THEN RAISE EXCEPTION 'contrat clos : rangs 1 et 5 « contrat_clos » attendus : %', s; END IF;
  e := pg_temp.ech(m2, 5);
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_contrat_clos"}');
  IF r ->> 'effet' IS DISTINCT FROM 'alerte_notee' OR (SELECT alerte_contrat_clos_at FROM majordhome.mensualisation_echeances WHERE id = e) IS NULL THEN
    RAISE EXCEPTION 'noter alerte_contrat_clos : %', r;
  END IF;
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_contrat_clos"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' THEN RAISE EXCEPTION 'alerte_contrat_clos rejouée : %', r; END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-02-16'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'contrat clos signalé deux fois : %', r; END IF;
  UPDATE majordhome.contracts SET status = 'active' WHERE id = v_contrat;
  -- Soumise sans nouvelle depuis plus de 14 jours (I5) : rang 2, soumis par la tâche (prise_at = aujourd'hui de
  -- l'essai, aucun événement). 14 jours ⇒ rien ; 15 ⇒ « soumise_sans_issue », même Stripe coupé ; une fois.
  e := pg_temp.ech(m2, 2);
  IF (SELECT etat || '|' || COALESCE(dernier_evenement_at::text, '-') FROM majordhome.mensualisation_echeances WHERE id = e) <> 'soumise|-' THEN
    RAISE EXCEPTION 'essai I5 : rang 2 soumis sans événement attendu';
  END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-04-24'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'soumise signalée à 14 jours : %', r; END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'false') WHERE id = v_org;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-04-25'), 3, 10);
  SELECT x INTO r FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e;
  IF r ->> 'motif' IS DISTINCT FROM 'soumise_sans_issue' OR (r ->> 'retard_jours')::int <> 15 OR (r ->> 'rang')::int <> 2 THEN
    RAISE EXCEPTION 'soumise sans nouvelle depuis 15 jours (Stripe coupé) non signalée : %', r;
  END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'true') WHERE id = v_org;
  r := public.mensualisation_echeance_noter(e, '{"issue": "alerte_soumise"}');
  IF r ->> 'effet' IS DISTINCT FROM 'alerte_notee' OR (SELECT alerte_soumise_at FROM majordhome.mensualisation_echeances WHERE id = e) IS NULL
     OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = e) <> 'soumise' THEN
    RAISE EXCEPTION 'noter alerte_soumise : %', r;
  END IF;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-04-25'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'soumise signalée deux fois : %', r; END IF;
  -- Un événement récent remet le compteur : la date du dernier événement fait foi.
  UPDATE majordhome.mensualisation_echeances SET alerte_soumise_at = NULL, dernier_evenement_at = now() + interval '10 days' WHERE id = e;
  r := public.mensualisation_echeances_a_signaler(pg_temp.j('2027-04-25'), 3, 10);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'echeances') x WHERE (x ->> 'id')::uuid = e) THEN RAISE EXCEPTION 'soumise avec un événement récent signalée : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET dernier_evenement_at = NULL WHERE id = e;
  RAISE NOTICE 'assert-mensualisation F (à signaler) : OK';

  -- ── G. Événements Stripe (Review Focus 2 et 4) ─────────────────────────
  -- Échéance voisine (autre organisation), paiement pi_V
  r := public.mensualisation_accord_enregistrer(v_contrat_v, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 8250, 'nb_echeances', 1,
         'jour_prelevement', 10, 'nom', 'Voisin', 'empreinte', e4, 'texte', 'T'));
  mv := (r ->> 'id')::uuid;
  PERFORM public.mensualisation_lier_session(mv, v_session || '{"customer_id": "cus_V", "session_id": "cs_V"}');
  r := public.mensualisation_activer(mv, jsonb_build_object('customer_id', 'cus_V', 'setup_intent_id', 'seti_V', 'payment_method_id', 'pm_V',
         'mandate_id', 'mandate_V', 'echeances', jsonb_build_array(jsonb_build_object('rang', 1, 'date', '2027-12-10', 'montant_centimes', 8250))));
  IF (r ->> 'deja')::boolean IS NOT FALSE OR (SELECT org_id FROM majordhome.contract_mensualisations WHERE id = mv) <> v_autre_org THEN
    RAISE EXCEPTION 'mensualisation voisine : %', r;
  END IF;
  e_v := pg_temp.ech(mv, 1);
  UPDATE majordhome.mensualisation_echeances SET stripe_payment_intent_id = 'pi_V', etat = 'soumise' WHERE id = e_v;

  -- Paramètres
  r := public.stripe_apply_event(v_org, '{"type": "payment_intent.processing"}', '{"cible": "aucun"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'événement sans identifiant : %', r; END IF;
  r := pg_temp.ev(gen_random_uuid(), 'evt_0', 'payment_intent.processing', '{"cible": "aucun"}');
  IF r ->> 'code' IS DISTINCT FROM 'organisation_inconnue' THEN RAISE EXCEPTION 'organisation inconnue : %', r; END IF;

  -- processing sur une échéance SANS paiement noté, trouvée par echeance_id ⇒ soumise, paiement posé
  e := pg_temp.ech(m2, 6);
  r := pg_temp.ev(v_org, 'evt_1', 'payment_intent.processing', jsonb_build_object('cible', 'echeance', 'etat', 'soumise', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2, 'cause', null));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'nouveau')::boolean IS NOT TRUE OR r ->> 'effet' IS DISTINCT FROM 'echeance_soumise'
     OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m2 THEN
    RAISE EXCEPTION 'evt_1 : %', r;
  END IF;
  IF (SELECT etat = 'soumise' AND stripe_payment_intent_id = 'pi_6' AND dernier_evenement_at = to_timestamp(1800000000)
        FROM majordhome.mensualisation_echeances WHERE id = e) IS NOT TRUE THEN
    RAISE EXCEPTION 'evt_1 : échéance non soumise ou paiement non posé';
  END IF;
  IF (SELECT resource_type || '|' || action || '|' || effet || '|' || mensualisation_id::text || '|' || (payload ->> 'type')
        FROM majordhome.stripe_events WHERE org_id = v_org AND event_id = 'evt_1') IS DISTINCT FROM 'payment_intent|processing|echeance_soumise|' || m2::text || '|payment_intent.processing' THEN
    RAISE EXCEPTION 'evt_1 : consignation inattendue';
  END IF;
  -- Même événement rejoué (même avec un autre effet) : rien ne bouge
  avant := pg_temp.photo();
  r := pg_temp.ev(v_org, 'evt_1', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2));
  IF (r ->> 'nouveau')::boolean IS NOT FALSE OR r ->> 'effet' IS DISTINCT FROM 'echeance_soumise' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m2
     OR pg_temp.photo() <> avant OR (SELECT count(*) FROM majordhome.stripe_events WHERE event_id = 'evt_1') <> 1 THEN
    RAISE EXCEPTION 'evt_1 rejoué : %', r;
  END IF;
  -- Même état reçu deux fois (autre événement processing) ⇒ sans_changement
  r := pg_temp.ev(v_org, 'evt_1b', 'payment_intent.processing', jsonb_build_object('cible', 'echeance', 'etat', 'soumise', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' OR pg_temp.photo() <> avant THEN RAISE EXCEPTION 'evt_1b : %', r; END IF;
  -- succeeded puis processing ⇒ reste confirmée
  r := pg_temp.ev(v_org, 'evt_2', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_confirmee' THEN RAISE EXCEPTION 'evt_2 : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_3', 'payment_intent.processing', jsonb_build_object('cible', 'echeance', 'etat', 'soumise', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'transition_refusee' OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = e) <> 'confirmee' THEN
    RAISE EXCEPTION 'evt_3 : confirmée a reculé : %', r;
  END IF;
  -- La tâche note après le webhook : sans changement
  r := public.mensualisation_echeance_noter(e, '{"issue": "soumise", "payment_intent_id": "pi_6"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = e) <> 'confirmee' THEN
    RAISE EXCEPTION 'noter après le webhook : %', r;
  END IF;
  -- Rang 3 (échoué en E) réglé : plus d'échec ⇒ la mensualisation redevient active
  r := pg_temp.ev(v_org, 'evt_4', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_C',
         'echeance_id', pg_temp.ech(m2, 3), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_confirmee' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'active' THEN
    RAISE EXCEPTION 'evt_4 : mensualisation pas redevenue active : %', r;
  END IF;
  -- La tâche note un échec sur une échéance que le webhook a confirmée : jamais de recul
  r := public.mensualisation_echeance_noter(pg_temp.ech(m2, 3), '{"issue": "echouee", "payment_intent_id": "pi_C", "cause": "tardif"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 3)) <> 'confirmee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'active' THEN
    RAISE EXCEPTION 'noter echouee sur une confirmée : %', r;
  END IF;
  -- payment_failed ⇒ échouée, mensualisation en défaut, cause
  r := pg_temp.ev(v_org, 'evt_5', 'payment_intent.payment_failed', jsonb_build_object('cible', 'echeance', 'etat', 'echouee', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2, 'cause', 'insufficient_funds'));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_echouee'
     OR (SELECT etat || '|' || derniere_cause FROM majordhome.mensualisation_echeances WHERE id = e) <> 'echouee|insufficient_funds'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_defaut' THEN
    RAISE EXCEPTION 'evt_5 : %', r;
  END IF;
  -- Événement en retard (processing plus ancien que l'échec) : refusé, l'état ne bouge pas
  r := pg_temp.ev_t(v_org, 'evt_5b', 'payment_intent.processing', 1799999000, jsonb_build_object('cible', 'echeance', 'etat', 'soumise',
         'payment_intent_id', 'pi_6', 'echeance_id', e, 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'transition_refusee'
     OR (SELECT etat || '|' || dernier_evenement_at::text FROM majordhome.mensualisation_echeances WHERE id = e) <> 'echouee|' || to_timestamp(1800000000)::text
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_defaut' THEN
    RAISE EXCEPTION 'evt_5b : événement en retard appliqué : %', r;
  END IF;
  -- Événement sans date lisible alors qu'une date est déjà notée : refusé de même
  r := pg_temp.ev_t(v_org, 'evt_5c', 'payment_intent.processing', NULL, jsonb_build_object('cible', 'echeance', 'etat', 'soumise',
         'payment_intent_id', 'pi_6', 'echeance_id', e, 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'transition_refusee'
     OR (SELECT etat || '|' || dernier_evenement_at::text FROM majordhome.mensualisation_echeances WHERE id = e) <> 'echouee|' || to_timestamp(1800000000)::text
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_defaut' THEN
    RAISE EXCEPTION 'evt_5c : événement sans date appliqué : %', r;
  END IF;
  -- Représentée et payée, puis contestée : confirmée ⇒ rejetée, en défaut
  PERFORM pg_temp.ev(v_org, 'evt_6', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_6',
         'echeance_id', e, 'mensualisation_id', m2));
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'active' THEN RAISE EXCEPTION 'evt_6 : pas redevenue active'; END IF;
  r := pg_temp.ev(v_org, 'evt_7', 'charge.dispute.created', jsonb_build_object('cible', 'echeance', 'etat', 'rejetee', 'payment_intent_id', 'pi_6',
         'echeance_id', null, 'mensualisation_id', null, 'cause', 'fraudulent'));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_rejetee' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m2
     OR (SELECT etat || '|' || derniere_cause FROM majordhome.mensualisation_echeances WHERE id = e) <> 'rejetee|fraudulent'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_defaut' THEN
    RAISE EXCEPTION 'evt_7 : contestation non appliquée : %', r;
  END IF;
  IF (SELECT resource_type || '|' || action FROM majordhome.stripe_events WHERE org_id = v_org AND event_id = 'evt_7') <> 'charge.dispute|created' THEN
    RAISE EXCEPTION 'evt_7 : type mal découpé';
  END IF;

  -- Paiement inconnu, échéance d'une autre organisation : étranger, aucune ligne modifiée
  avant := pg_temp.photo();
  r := pg_temp.ev(v_org, 'evt_8', 'payment_intent.payment_failed', jsonb_build_object('cible', 'echeance', 'etat', 'echouee', 'payment_intent_id', 'pi_INCONNU',
         'echeance_id', null, 'mensualisation_id', null));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR (r ->> 'nouveau')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'evt_8 : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_9', 'payment_intent.payment_failed', jsonb_build_object('cible', 'echeance', 'etat', 'echouee', 'payment_intent_id', 'pi_V',
         'echeance_id', e_v, 'mensualisation_id', mv));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR r -> 'mensualisation_id' <> 'null'::jsonb THEN RAISE EXCEPTION 'evt_9 : échéance voisine trouvée : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_10', 'payment_intent.payment_failed', jsonb_build_object('cible', 'echeance', 'etat', 'echouee', 'payment_intent_id', 'pi_NEUF',
         'echeance_id', e_v, 'mensualisation_id', mv));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_10 : échéance voisine trouvée par son id : %', r; END IF;
  -- Échéance connue portant déjà pi_A, événement de pi_Z ⇒ paiement_different
  r := pg_temp.ev(v_org, 'evt_11', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_Z',
         'echeance_id', pg_temp.ech(m2, 2), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'paiement_different' THEN RAISE EXCEPTION 'evt_11 : %', r; END IF;
  -- Échéance sans paiement visée par son id, avec un paiement déjà porté par une autre échéance ⇒ paiement_different
  r := pg_temp.ev(v_org, 'evt_11b', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_V',
         'echeance_id', pg_temp.ech(m2, 7), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'paiement_different' THEN RAISE EXCEPTION 'evt_11b : %', r; END IF;
  -- Cibles et états hors liste ⇒ effet_invalide ; aucun ⇒ etranger
  r := pg_temp.ev(v_org, 'evt_12', 'payment_intent.x', jsonb_build_object('cible', 'echeance', 'etat', 'versee', 'payment_intent_id', 'pi_A'));
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'evt_12 : état d''échéance hors liste : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_13', 'mandate.updated', '{"cible": "mensualisation", "etat": "active", "mandate_id": "mandate_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'evt_13 : état de mensualisation hors liste : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_14', 'x.y', '{"cible": "nimporte"}');
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'evt_14 : cible inconnue : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_15', 'payment_intent.succeeded', '{"cible": "aucun"}');
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_15 : cible aucun : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_16', 'mandate.updated', '{"cible": "mensualisation", "etat": "resiliee", "mandate_id": "mandate_V"}');
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_16 : mandat voisin trouvé : %', r; END IF;
  -- I1 : un événement dont le livemode n'est pas celui de la ligne visée (ici une ligne d'essai) ne la touche pas,
  -- quel que soit le mode de l'organisation : échéance par paiement ou par id, mandat.
  r := pg_temp.ev_l(v_org, 'evt_16l', 'payment_intent.payment_failed', true, jsonb_build_object('cible', 'echeance', 'etat', 'echouee',
         'payment_intent_id', 'pi_A', 'echeance_id', pg_temp.ech(m2, 2), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_16l : événement réel appliqué à une ligne d''essai : %', r; END IF;
  r := pg_temp.ev_l(v_org, 'evt_16m', 'payment_intent.processing', true, jsonb_build_object('cible', 'echeance', 'etat', 'soumise',
         'payment_intent_id', 'pi_NEUF2', 'echeance_id', pg_temp.ech(m2, 7), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_16m : événement réel appliqué par id à une ligne d''essai : %', r; END IF;
  r := pg_temp.ev_l(v_org, 'evt_16n', 'mandate.updated', true, '{"cible": "mensualisation", "etat": "resiliee", "mandate_id": "mandate_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_16n : mandat d''essai résilié par un événement réel : %', r; END IF;
  r := pg_temp.ev_l(v_org, 'evt_16o', 'mandate.updated', NULL, '{"cible": "mensualisation", "etat": "resiliee", "mandate_id": "mandate_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_16o : événement sans livemode appliqué : %', r; END IF;
  IF pg_temp.photo() <> avant THEN RAISE EXCEPTION 'evt_8 à evt_16o ont modifié des lignes'; END IF;
  IF (SELECT count(*) FROM majordhome.stripe_events WHERE org_id = v_org AND event_id IN ('evt_8', 'evt_9', 'evt_10', 'evt_11', 'evt_11b', 'evt_12', 'evt_13', 'evt_14', 'evt_15', 'evt_16')) <> 10 THEN
    RAISE EXCEPTION 'événements sans effet non consignés';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.stripe_events WHERE org_id = v_autre_org) THEN RAISE EXCEPTION 'événement consigné dans l''organisation voisine'; END IF;

  -- Le webhook passe après une panne notée : la cause de la panne reste
  r := pg_temp.ev(v_org, 'evt_16b', 'payment_intent.processing', jsonb_build_object('cible', 'echeance', 'etat', 'soumise', 'payment_intent_id', 'pi_4',
         'echeance_id', pg_temp.ech(m2, 4), 'mensualisation_id', m2, 'cause', null));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_soumise'
     OR (SELECT etat || '|' || stripe_payment_intent_id || '|' || COALESCE(derniere_cause, '') FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 4))
        <> 'soumise|pi_4|rate_limit' THEN
    RAISE EXCEPTION 'evt_16b : cause de la panne effacée : %', r;
  END IF;
  -- Mandat inactif ⇒ résiliée, motif mandat, les prévues annulées ; la soumise et les payées intactes
  r := pg_temp.ev(v_org, 'evt_17', 'mandate.updated', '{"cible": "mensualisation", "etat": "resiliee", "mandate_id": "mandate_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'mensualisation_resiliee' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m2 THEN RAISE EXCEPTION 'evt_17 : %', r; END IF;
  IF (SELECT etat = 'resiliee' AND resiliee_at = now() AND resiliation_motif = 'mandat' FROM majordhome.contract_mensualisations WHERE id = m2) IS NOT TRUE THEN
    RAISE EXCEPTION 'evt_17 : mensualisation non résiliée';
  END IF;
  SELECT string_agg(rang || ':' || etat, ',' ORDER BY rang) INTO s FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2;
  IF s <> '1:annulee,2:soumise,3:confirmee,4:soumise,5:annulee,6:rejetee,7:annulee,8:annulee,9:annulee,10:annulee,11:annulee,12:annulee' THEN
    RAISE EXCEPTION 'evt_17 : échéances inattendues : %', s;
  END IF;
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = e_v) <> 'soumise' THEN RAISE EXCEPTION 'evt_17 : échéance voisine touchée'; END IF;
  r := pg_temp.ev(v_org, 'evt_18', 'mandate.updated', '{"cible": "mensualisation", "etat": "resiliee", "mandate_id": "mandate_A"}');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement' THEN RAISE EXCEPTION 'evt_18 : %', r; END IF;
  -- La soumise suit ses propres événements
  r := pg_temp.ev(v_org, 'evt_19', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_A',
         'echeance_id', pg_temp.ech(m2, 2), 'mensualisation_id', m2));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_confirmee' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'resiliee' THEN
    RAISE EXCEPTION 'evt_19 : % (une résiliée ne ressuscite pas)', r;
  END IF;
  -- Ré-adhésion la même année après résiliation (F1) : refusée par la base, aucune ligne créée (les mois payés ne
  -- sont jamais reprélevés par une nouvelle adhésion au montant annuel complet).
  SELECT count(*) INTO n FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat;
  r := public.mensualisation_accord_enregistrer(v_contrat, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12,
         'jour_prelevement', 10, 'nom', 'Marie DURAND', 'empreinte', e4, 'texte', 'T'));
  IF r ->> 'code' IS DISTINCT FROM 'deja_resiliee'
     OR (SELECT count(*) FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat) <> n THEN
    RAISE EXCEPTION 'ré-adhésion après résiliation acceptée : %', r;
  END IF;

  -- Session expirée ⇒ abandonnée ; une autre session ⇒ étranger
  r := public.mensualisation_accord_enregistrer(v_contrat_b, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12,
         'jour_prelevement', 10, 'nom', 'Marie DURAND', 'empreinte', e2, 'texte', 'T'));
  mb := (r ->> 'id')::uuid;
  PERFORM public.mensualisation_lier_session(mb, v_session || '{"session_id": "cs_B"}');
  r := pg_temp.ev(v_org, 'evt_20', 'checkout.session.expired', jsonb_build_object('cible', 'mensualisation', 'etat', 'abandonnee', 'mensualisation_id', mb, 'session_id', 'cs_AUTRE'));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = mb) <> 'en_attente_mandat' THEN
    RAISE EXCEPTION 'evt_20 : autre session : %', r;
  END IF;
  r := pg_temp.ev_l(v_org, 'evt_20l', 'checkout.session.expired', true, jsonb_build_object('cible', 'mensualisation', 'etat', 'abandonnee', 'mensualisation_id', mb, 'session_id', 'cs_B'));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = mb) <> 'en_attente_mandat' THEN
    RAISE EXCEPTION 'evt_20l : session d''essai abandonnée par un événement réel : %', r;
  END IF;
  r := pg_temp.ev(v_org, 'evt_21', 'checkout.session.expired', jsonb_build_object('cible', 'mensualisation', 'etat', 'abandonnee', 'mensualisation_id', mb, 'session_id', 'cs_B'));
  IF r ->> 'effet' IS DISTINCT FROM 'mensualisation_abandonnee' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM mb
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = mb) <> 'abandonnee' THEN
    RAISE EXCEPTION 'evt_21 : %', r;
  END IF;
  r := pg_temp.ev(v_autre_org, 'evt_21', 'checkout.session.expired', jsonb_build_object('cible', 'mensualisation', 'etat', 'abandonnee', 'mensualisation_id', mb, 'session_id', 'cs_B'));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR (r ->> 'nouveau')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'evt_21 voisin : %', r; END IF;
  -- finaliser ⇒ consigné, mensualisation rendue, et rendue de nouveau au rejeu
  r := public.mensualisation_accord_enregistrer(v_contrat_b, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12,
         'jour_prelevement', 10, 'nom', 'Marie DURAND', 'empreinte', e3, 'texte', 'T'));
  mc := (r ->> 'id')::uuid;
  PERFORM public.mensualisation_lier_session(mc, v_session || '{"session_id": "cs_C"}');
  avant := pg_temp.photo();
  r := pg_temp.ev(v_org, 'evt_22', 'checkout.session.completed', jsonb_build_object('cible', 'finaliser', 'mensualisation_id', mc, 'session_id', 'cs_C'));
  IF r ->> 'effet' IS DISTINCT FROM 'finaliser' OR (r ->> 'nouveau')::boolean IS NOT TRUE OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM mc THEN
    RAISE EXCEPTION 'evt_22 : %', r;
  END IF;
  r := pg_temp.ev(v_org, 'evt_22', 'checkout.session.completed', jsonb_build_object('cible', 'finaliser', 'mensualisation_id', mc, 'session_id', 'cs_C'));
  IF r ->> 'effet' IS DISTINCT FROM 'finaliser' OR (r ->> 'nouveau')::boolean IS NOT FALSE OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM mc THEN
    RAISE EXCEPTION 'evt_22 rejoué : %', r;
  END IF;
  r := pg_temp.ev_l(v_org, 'evt_22l', 'checkout.session.completed', true, jsonb_build_object('cible', 'finaliser', 'mensualisation_id', mc, 'session_id', 'cs_C'));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_22l : session d''essai finalisée par un événement réel : %', r; END IF;
  r := pg_temp.ev(v_org, 'evt_23', 'checkout.session.completed', jsonb_build_object('cible', 'finaliser', 'mensualisation_id', mc, 'session_id', 'cs_AUTRE'));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' THEN RAISE EXCEPTION 'evt_23 : autre session finalisée : %', r; END IF;
  IF pg_temp.photo() <> avant THEN RAISE EXCEPTION 'finaliser a modifié des lignes'; END IF;

  -- Toutes les échéances confirmées ⇒ terminée
  r := public.mensualisation_accord_enregistrer(v_contrat2, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 8250, 'nb_echeances', 1,
         'jour_prelevement', 10, 'nom', 'Client Deux', 'empreinte', e4, 'texte', 'T'));
  m5 := (r ->> 'id')::uuid;
  PERFORM public.mensualisation_lier_session(m5, v_session || '{"customer_id": "cus_5", "session_id": "cs_5"}');
  r := public.mensualisation_activer(m5, jsonb_build_object('customer_id', 'cus_5', 'setup_intent_id', 'seti_5', 'payment_method_id', 'pm_5',
         'mandate_id', 'mandate_5', 'echeances', jsonb_build_array(jsonb_build_object('rang', 1, 'date', '2027-12-10', 'montant_centimes', 8250))));
  IF (r ->> 'deja')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'activation m5 : %', r; END IF;
  -- I1 : ligne RÉELLE, organisation repassée en Essai. Un événement d'essai ne la touche pas ; un événement réel
  -- s'applique (l'issue d'un vrai prélèvement n'est jamais perdue).
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = true WHERE id = m5;
  IF (SELECT settings #>> '{stripe,mode}' FROM core.organizations WHERE id = v_org) <> 'test' THEN RAISE EXCEPTION 'essai : organisation pas en mode test'; END IF;
  r := pg_temp.ev(v_org, 'evt_24a', 'payment_intent.succeeded', jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_T',
         'echeance_id', pg_temp.ech(m5, 1), 'mensualisation_id', m5));
  IF r ->> 'effet' IS DISTINCT FROM 'etranger' OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m5, 1)) <> 'prevue' THEN
    RAISE EXCEPTION 'evt_24a : événement d''essai appliqué à une ligne réelle : %', r;
  END IF;
  r := pg_temp.ev_l(v_org, 'evt_24', 'payment_intent.succeeded', true, jsonb_build_object('cible', 'echeance', 'etat', 'confirmee', 'payment_intent_id', 'pi_T',
         'echeance_id', pg_temp.ech(m5, 1), 'mensualisation_id', m5));
  IF r ->> 'effet' IS DISTINCT FROM 'echeance_confirmee' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m5) <> 'terminee'
     OR (SELECT stripe_payment_intent_id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m5) <> 'pi_T' THEN
    RAISE EXCEPTION 'toutes payées : non terminée : %', r;
  END IF;
  r := public.mensualisation_accord_enregistrer(v_contrat2, jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 8250, 'nb_echeances', 1,
         'jour_prelevement', 10, 'nom', 'Client Deux', 'empreinte', e1, 'texte', 'T'));
  IF r ->> 'code' IS DISTINCT FROM 'deja_mensualise' THEN RAISE EXCEPTION 'accord sur une année terminée : %', r; END IF;
  RAISE NOTICE 'assert-mensualisation G (événements) : OK';

  -- ── H. Lecture ─────────────────────────────────────────────────────────
  IF public.mensualisation_contexte(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'contexte rendu pour un contrat inconnu'; END IF;
  -- Tout l'essai tient dans une transaction : les lignes du contrat ont le même created_at, et le contexte départage par
  -- created_at. On date la ligne résiliée après les abandonnées, comme en production où chaque accord a son heure.
  UPDATE majordhome.contract_mensualisations SET created_at = created_at + interval '1 minute'
   WHERE contract_id = v_contrat AND etat = 'resiliee';
  r := public.mensualisation_contexte(v_contrat);
  IF r #>> '{contrat,id}' IS DISTINCT FROM v_contrat::text OR r #>> '{contrat,org_id}' IS DISTINCT FROM v_org::text
     OR r #>> '{client,email}' IS DISTINCT FROM 'essai.mensualisation@example.test' OR (r ->> 'annee')::int <> 2027 THEN
    RAISE EXCEPTION 'contexte : contrat ou client inattendu : %', r;
  END IF;
  IF NOT ((r #> '{contrat}') ? 'maintenance_month') THEN RAISE EXCEPTION 'contexte : contrat.maintenance_month absent : %', r; END IF;
  IF NOT (r -> 'equipements') @> to_jsonb(ARRAY[v_label]) THEN RAISE EXCEPTION 'contexte : libellé d''équipement absent'; END IF;
  IF r::text LIKE '%1.2.3.4%' OR r::text LIKE '%Essai/1.0%' THEN RAISE EXCEPTION 'contexte : IP ou navigateur de l''accord rendus'; END IF;
  -- Le texte d'engagement accepté (20261223_1) : celui de la ligne, non vide, pour que le contrat PDF reprenne ce que le client a signé
  IF NULLIF(btrim(r #>> '{mensualisation,accord_texte}'), '') IS NULL
     OR r #>> '{mensualisation,accord_texte}' IS DISTINCT FROM (SELECT accord_texte FROM majordhome.contract_mensualisations
                                                                WHERE id = (r #>> '{mensualisation,id}')::uuid) THEN
    RAISE EXCEPTION 'contexte : mensualisation.accord_texte absent ou différent de la ligne : %', r -> 'mensualisation';
  END IF;
  IF r #>> '{settings,stripe,payment_method_configuration}' IS DISTINCT FROM 'pmc_test' OR r #>> '{settings,mensualisation,enabled}' IS DISTINCT FROM 'true'
     OR r #>> '{settings,brand_name}' IS DISTINCT FROM 'Essai Énergie' OR r #>> '{settings,logo_url}' IS NULL THEN
    RAISE EXCEPTION 'contexte : réglages incomplets : %', r -> 'settings';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(r -> 'settings') x
              WHERE x NOT IN ('mensualisation', 'stripe', 'brand_name', 'from_name', 'from_email', 'reply_to', 'resend', 'phone', 'address',
                              'postal_code', 'city', 'website_url', 'accent_color', 'secondary_color', 'email_tagline', 'logo_url',
                              'email_habillage', 'email_skeleton_html', 'rge_certifications')) THEN
    RAISE EXCEPTION 'contexte : réglage hors liste rendu : %', (SELECT array_agg(x) FROM jsonb_object_keys(r -> 'settings') x);
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.majordhome_contract_mensualisations WHERE contract_id IN (v_contrat, v_contrat_b, v_contrat2);
  IF n < 3 THEN RAISE EXCEPTION 'un membre doit lire les mensualisations de son organisation (% lues)', n; END IF;
  SELECT count(*) INTO n FROM public.majordhome_mensualisation_echeances WHERE mensualisation_id IN (m2, m5);
  IF n <> 13 THEN RAISE EXCEPTION 'un membre doit lire les échéances de son organisation (% lues)', n; END IF;
  BEGIN
    SELECT count(*) INTO n FROM majordhome.stripe_events WHERE org_id = v_org;
    RAISE EXCEPTION 'un membre lit stripe_events sans lecteur prévu';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee' WHERE mensualisation_id = m2;
    RAISE EXCEPTION 'un membre a pu écrire une échéance';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.mensualisation_echeances_prendre('2027-12-31', 10);
    RAISE EXCEPTION 'un membre a pu appeler mensualisation_echeances_prendre';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Un membre d'une autre organisation : 0 ligne de v_org dans les deux vues
  PERFORM set_config('request.jwt.claim.sub', v_intrus::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_intrus, 'role', 'authenticated')::text, true);
  SELECT (SELECT count(*) FROM public.majordhome_contract_mensualisations WHERE org_id = v_org)
       + (SELECT count(*) FROM public.majordhome_mensualisation_echeances WHERE org_id = v_org)
       + (SELECT count(*) FROM public.majordhome_contract_mensualisations WHERE org_id <> v_autre_org)
       + (SELECT count(*) FROM public.majordhome_mensualisation_echeances WHERE org_id <> v_autre_org)
    INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'un membre d''une autre organisation lit % ligne(s)', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  RAISE NOTICE 'assert-mensualisation H (lecture) : OK';

  -- ── I. Incidents du récapitulatif hebdomadaire (public.mensualisation_incidents) ──────────────────────
  -- Reprend m2 (résiliée par G) : les états sont posés à la main, chaque cas se lit par le numéro de son contrat.
  SELECT contract_number INTO s FROM majordhome.contracts WHERE id = v_contrat;
  UPDATE core.organizations SET settings = jsonb_set(jsonb_set(settings, '{stripe,enabled}', 'true'), '{stripe,mode}', '"test"') WHERE id = v_org;
  UPDATE majordhome.contract_mensualisations SET etat = 'active', stripe_livemode = false, resiliee_at = NULL WHERE id = m2;
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee', dernier_evenement_at = NULL, derniere_cause = NULL WHERE mensualisation_id = m2;
  IF (SELECT count(*) FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s) <> 0 THEN
    RAISE EXCEPTION 'incidents : une mensualisation à jour a des incidents';
  END IF;
  -- Refusée (depuis le dernier événement), contestée (depuis 20 jours), prévue en retard de 4 jours ; prévue de la veille et annulée : rien.
  UPDATE majordhome.mensualisation_echeances SET etat = 'echouee', dernier_evenement_at = now() - interval '2 days', derniere_cause = 'insufficient_funds'
   WHERE id = pg_temp.ech(m2, 1);
  UPDATE majordhome.mensualisation_echeances SET etat = 'rejetee', dernier_evenement_at = now() - interval '20 days' WHERE id = pg_temp.ech(m2, 2);
  UPDATE majordhome.mensualisation_echeances SET etat = 'prevue', stripe_payment_intent_id = NULL,
         date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date - 4 WHERE id = pg_temp.ech(m2, 3);
  UPDATE majordhome.mensualisation_echeances SET etat = 'prevue', stripe_payment_intent_id = NULL,
         date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date - 1 WHERE id = pg_temp.ech(m2, 4);
  UPDATE majordhome.mensualisation_echeances SET etat = 'annulee' WHERE id = pg_temp.ech(m2, 5);
  r := public.mensualisation_incidents(v_org);
  IF jsonb_typeof(r) <> 'array' THEN RAISE EXCEPTION 'incidents : un tableau est attendu : %', r; END IF;
  SELECT string_agg((x ->> 'rang') || ':' || (x ->> 'etat_echeance'), ',' ORDER BY (x ->> 'rang')::int) INTO avant
    FROM jsonb_array_elements(r) x WHERE x ->> 'contrat' = s;
  IF avant IS DISTINCT FROM '1:echouee,2:rejetee,3:prevue' THEN RAISE EXCEPTION 'incidents : rangs 1 à 3 attendus : %', avant; END IF;
  SELECT x INTO r FROM jsonb_array_elements(r) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 1;
  IF r ->> 'client' IS DISTINCT FROM 'Marie DURAND' OR (r ->> 'montant_centimes')::int <> 1775 OR r ->> 'etat_mensualisation' <> 'active'
     OR (r ->> 'date_prevue')::date <> pg_temp.j('2027-01-22')
     OR (r ->> 'depuis')::date <> ((now() - interval '2 days') AT TIME ZONE 'Europe/Paris')::date
     OR (r ->> 'reste_du_centimes')::int IS NULL OR r ? 'derniere_cause' THEN
    RAISE EXCEPTION 'incidents : rang 1 inattendu (aucun code du prestataire de paiement ne doit sortir) : %', r;
  END IF;
  r := public.mensualisation_incidents(v_org);
  SELECT x INTO r FROM jsonb_array_elements(r) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 2;
  IF (r ->> 'depuis')::date <> ((now() - interval '20 days') AT TIME ZONE 'Europe/Paris')::date THEN RAISE EXCEPTION 'incidents : rang 2, depuis : %', r; END IF;
  r := public.mensualisation_incidents(v_org);
  SELECT x INTO r FROM jsonb_array_elements(r) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 3;
  IF (r ->> 'depuis')::date <> (now() AT TIME ZONE 'Europe/Paris')::date - 1 THEN RAISE EXCEPTION 'incidents : prévue en retard, depuis = date prévue + 3 jours attendu : %', r; END IF;
  IF (r ->> 'contrat_clos')::boolean OR (r ->> 'double_prelevement')::boolean OR (r ->> 'paiement_a_verifier')::boolean THEN RAISE EXCEPTION 'incidents : rang 3, signaux : %', r; END IF;
  -- Prélèvement en double : le rang 4 (prévue la veille) porte la cause ; une seule ligne, double_prelevement
  UPDATE majordhome.mensualisation_echeances SET derniere_cause = 'paiements_multiples',
         date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date - 5 WHERE id = pg_temp.ech(m2, 4);
  SELECT count(*) INTO n FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 4;
  SELECT x INTO r FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 4;
  IF n <> 1 OR (r ->> 'double_prelevement')::boolean IS NOT TRUE OR r ? 'derniere_cause' THEN RAISE EXCEPTION 'incidents : prélèvement en double, une ligne attendue : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee', derniere_cause = NULL WHERE id = pg_temp.ech(m2, 4);
  -- Contrat clos : le rang 3 (prévue depuis 4 jours) devient « contrat clos », depuis = date prévue ; une échéance due aujourd'hui
  -- l'est dès le premier jour
  UPDATE majordhome.contracts SET status = 'cancelled' WHERE id = v_contrat;
  UPDATE majordhome.mensualisation_echeances SET etat = 'prevue', stripe_payment_intent_id = NULL,
         date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date WHERE id = pg_temp.ech(m2, 4);
  SELECT string_agg((x ->> 'rang') || ':' || (x ->> 'contrat_clos') || ':' || (x ->> 'depuis'), ',' ORDER BY (x ->> 'rang')::int) INTO avant
    FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int IN (3, 4);
  IF avant IS DISTINCT FROM '3:true:' || ((now() AT TIME ZONE 'Europe/Paris')::date - 4)::text || ',4:true:' || (now() AT TIME ZONE 'Europe/Paris')::date::text THEN
    RAISE EXCEPTION 'incidents : contrat clos dès le premier jour attendu : %', avant;
  END IF;
  UPDATE majordhome.contracts SET status = 'active' WHERE id = v_contrat;
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee' WHERE id = pg_temp.ech(m2, 4);
  -- Sans nouvelle de la banque : soumise depuis 20 jours ⇒ une ligne (depuis = dernier signe + 15) ; depuis 10 jours ⇒ aucune
  UPDATE majordhome.mensualisation_echeances SET etat = 'soumise', stripe_payment_intent_id = 'pi_assert_I6',
         dernier_evenement_at = now() - interval '10 days' WHERE id = pg_temp.ech(m2, 6);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 6) THEN
    RAISE EXCEPTION 'incidents : soumise depuis 10 jours rendue';
  END IF;
  UPDATE majordhome.mensualisation_echeances SET dernier_evenement_at = now() - interval '20 days' WHERE id = pg_temp.ech(m2, 6);
  SELECT x INTO r FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 6;
  IF r ->> 'etat_echeance' IS DISTINCT FROM 'soumise' OR (r ->> 'depuis')::date <> ((now() - interval '20 days') AT TIME ZONE 'Europe/Paris')::date + 15 THEN
    RAISE EXCEPTION 'incidents : soumise sans nouvelle depuis 20 jours : %', r;
  END IF;
  -- Paiement à vérifier : relevé une fois par la RPC (idempotente), listé 35 jours sans la référence, puis retiré
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee', dernier_evenement_at = NULL WHERE id = pg_temp.ech(m2, 6);
  UPDATE majordhome.mensualisation_echeances SET etat = 'annulee' WHERE id = pg_temp.ech(m2, 7);
  r := public.mensualisation_echeance_paiement_a_verifier(pg_temp.ech(m2, 7), 'pi_assert_I7');
  IF r ->> 'effet' IS DISTINCT FROM 'pose' THEN RAISE EXCEPTION 'paiement_a_verifier : pose attendue : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET paiement_a_verifier_at = now() - interval '3 days' WHERE id = pg_temp.ech(m2, 7);
  r := public.mensualisation_echeance_paiement_a_verifier(pg_temp.ech(m2, 7), 'pi_autre');
  IF r ->> 'effet' IS DISTINCT FROM 'sans_changement'
     OR (SELECT paiement_a_verifier_ref FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 7)) <> 'pi_assert_I7'
     OR (SELECT paiement_a_verifier_at FROM majordhome.mensualisation_echeances WHERE id = pg_temp.ech(m2, 7)) >= now() - interval '2 days' THEN
    RAISE EXCEPTION 'paiement_a_verifier : rejeu, la première pose doit rester : %', r;
  END IF;
  IF public.mensualisation_echeance_paiement_a_verifier(gen_random_uuid(), 'pi_x') ->> 'code' IS DISTINCT FROM 'echeance_inconnue' THEN
    RAISE EXCEPTION 'paiement_a_verifier : échéance inconnue acceptée';
  END IF;
  SELECT x INTO r FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 7;
  IF (r ->> 'paiement_a_verifier')::boolean IS NOT TRUE OR r::text LIKE '%pi_assert_I7%' THEN RAISE EXCEPTION 'incidents : paiement à vérifier, sans référence : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET paiement_a_verifier_at = now() - interval '36 days' WHERE id = pg_temp.ech(m2, 7);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 7) THEN
    RAISE EXCEPTION 'incidents : paiement à vérifier de plus de 35 jours rendu';
  END IF;
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee', paiement_a_verifier_at = NULL, paiement_a_verifier_ref = NULL WHERE id = pg_temp.ech(m2, 7);
  -- Borne d'âge : une échéance prévue depuis 200 jours n'est plus rappelée
  UPDATE majordhome.mensualisation_echeances SET date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date - 200 WHERE id = pg_temp.ech(m2, 3);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s AND (x ->> 'rang')::int = 3) THEN
    RAISE EXCEPTION 'incidents : incident de plus de 180 jours rendu';
  END IF;
  UPDATE majordhome.mensualisation_echeances SET date_prevue = (now() AT TIME ZONE 'Europe/Paris')::date - 4 WHERE id = pg_temp.ech(m2, 3);
  -- Mode : une mensualisation du mode réel dans une organisation réglée en essai n'est pas rendue
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = true WHERE id = m2;
  IF (SELECT count(*) FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s) <> 0 THEN
    RAISE EXCEPTION 'incidents : mensualisation d''un autre mode rendue';
  END IF;
  UPDATE majordhome.contract_mensualisations SET stripe_livemode = false WHERE id = m2;
  -- Mandat retiré : une seule ligne par mensualisation résiliée, seulement s'il reste un dû ; les échéances refusées,
  -- contestées ou en retard de cette mensualisation n'ont pas de ligne à elles (le reste dû les contient).
  UPDATE majordhome.contract_mensualisations SET etat = 'resiliee', resiliee_at = now() - interval '3 days' WHERE id = m2;
  SELECT x INTO r FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s;
  IF (SELECT count(*) FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s) <> 1
     OR r ->> 'etat_mensualisation' <> 'resiliee' OR r ->> 'etat_echeance' IS NOT NULL
     OR (r ->> 'depuis')::date <> ((now() - interval '3 days') AT TIME ZONE 'Europe/Paris')::date
     OR (r ->> 'reste_du_centimes')::int <> (SELECT m.montant_annuel_centimes - COALESCE(sum(e.montant_centimes), 0)
                                               FROM majordhome.contract_mensualisations m
                                               LEFT JOIN majordhome.mensualisation_echeances e ON e.mensualisation_id = m.id
                                                    AND e.etat IN ('confirmee', 'versee', 'reglee_hors_prelevement')
                                              WHERE m.id = m2 GROUP BY m.montant_annuel_centimes)
     OR (r ->> 'reste_du_centimes')::int <= 0 THEN
    RAISE EXCEPTION 'incidents : mandat retiré avec un reste dû : une ligne attendue : %', r;
  END IF;
  UPDATE majordhome.mensualisation_echeances SET etat = 'confirmee' WHERE mensualisation_id = m2;
  UPDATE majordhome.contract_mensualisations SET montant_annuel_centimes = (SELECT sum(montant_centimes) FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m2)
   WHERE id = m2;
  IF (SELECT count(*) FROM jsonb_array_elements(public.mensualisation_incidents(v_org)) x WHERE x ->> 'contrat' = s) <> 0 THEN
    RAISE EXCEPTION 'incidents : mandat retiré sans reste dû rendu';
  END IF;
  -- Une autre organisation ne voit rien de v_org ; une organisation inconnue : tableau vide
  IF (SELECT count(*) FROM jsonb_array_elements(public.mensualisation_incidents(v_autre_org)) x WHERE x ->> 'contrat' = s) <> 0 THEN
    RAISE EXCEPTION 'incidents : lignes d''une autre organisation';
  END IF;
  IF public.mensualisation_incidents(gen_random_uuid()) <> '[]'::jsonb THEN RAISE EXCEPTION 'incidents : organisation inconnue ⇒ tableau vide attendu'; END IF;
  -- Organisations à parcourir : celles qui ont une mensualisation, interrupteur Stripe coupé ou non ; jamais une sans mensualisation
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'false') WHERE id = v_org;
  r := public.mensualisation_organisations();
  IF jsonb_typeof(r) <> 'array' OR NOT (r @> to_jsonb(ARRAY[v_org::text])) THEN
    RAISE EXCEPTION 'organisations : v_org (Stripe coupé, mensualisations) attendue : %', r;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(r) x
              WHERE NOT EXISTS (SELECT 1 FROM majordhome.contract_mensualisations m WHERE m.org_id = x::uuid)) THEN
    RAISE EXCEPTION 'organisations : une organisation sans mensualisation est rendue : %', r;
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements_text(r)) <> (SELECT count(DISTINCT org_id) FROM majordhome.contract_mensualisations) THEN
    RAISE EXCEPTION 'organisations : doublon ou oubli : %', r;
  END IF;
  UPDATE core.organizations SET settings = jsonb_set(settings, '{stripe,enabled}', 'true') WHERE id = v_org;
  -- Droits : ni un membre connecté ni un visiteur
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.mensualisation_incidents(v_org);
    RAISE EXCEPTION 'un membre a pu appeler mensualisation_incidents';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.mensualisation_organisations();
    RAISE EXCEPTION 'un membre a pu appeler mensualisation_organisations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  RAISE NOTICE 'assert-mensualisation I (incidents du récapitulatif) : OK';
END $$;
ROLLBACK;
