-- assert-mensualisation.sql — vérifie 20261217_1 (mensualisation du contrat d'entretien, GoCardless) sur le
-- cluster de répétition. Autonome : crée ses contrats, équipement, intervention et organisation voisine sur
-- des clients de la photo. Un écart lève une exception ; la partie fonctionnelle est annulée à la fin.
--   node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261217_1_mensualisation.sql \
--     --assert scripts/migration-rehearsal/assert-mensualisation.sql

-- ── A. Structure et droits ──────────────────────────────────────────────────
DO $$
DECLARE
  n int;
  f text;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.gocardless_events',
                           'public.majordhome_contract_mensualisations', 'public.majordhome_mensualisation_echeances'] LOOP
    IF to_regclass(t) IS NULL THEN RAISE EXCEPTION '% absente', t; END IF;
  END LOOP;
  IF to_regclass('public.majordhome_gocardless_events') IS NOT NULL THEN RAISE EXCEPTION 'vue gocardless_events inattendue'; END IF;

  -- RLS active, une seule policy, de lecture, sur chaque table
  FOREACH t IN ARRAY ARRAY['contract_mensualisations', 'mensualisation_echeances', 'gocardless_events'] LOOP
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

  -- Droits des tables et des vues : anon rien, authenticated lecture seule, service_role lit et écrit (tables)
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.gocardless_events',
                           'public.majordhome_contract_mensualisations', 'public.majordhome_mensualisation_echeances'] LOOP
    IF has_table_privilege('anon', t, 'SELECT') OR has_table_privilege('anon', t, 'INSERT')
       OR has_table_privilege('anon', t, 'UPDATE') OR has_table_privilege('anon', t, 'DELETE') THEN
      RAISE EXCEPTION '% ouvert à anon', t;
    END IF;
    -- gocardless_events : aucun lecteur côté bureau en tranche 1 (ni vue, ni GRANT).
    IF t = 'majordhome.gocardless_events' THEN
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
  FOREACH t IN ARRAY ARRAY['majordhome.contract_mensualisations', 'majordhome.mensualisation_echeances', 'majordhome.gocardless_events'] LOOP
    IF has_table_privilege('service_role', t, 'INSERT') IS NOT TRUE OR has_table_privilege('service_role', t, 'UPDATE') IS NOT TRUE THEN
      RAISE EXCEPTION '% : service_role doit pouvoir écrire', t;
    END IF;
  END LOOP;

  SELECT count(*) INTO n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN ('majordhome_contract_mensualisations', 'majordhome_mensualisation_echeances')
     AND c.reloptions::text LIKE '%security_invoker=true%';
  IF n <> 2 THEN RAISE EXCEPTION 'security_invoker attendu sur 2 vues, trouvé %', n; END IF;
  -- L'adresse IP et le navigateur de l'accord ne se lisent que sur la table (bureau, tranche 2)
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_contract_mensualisations'
     AND column_name IN ('accord_ip', 'accord_navigateur');
  IF n <> 0 THEN RAISE EXCEPTION 'majordhome_contract_mensualisations expose accord_ip ou accord_navigateur'; END IF;
  -- L'adresse du parcours de signature du client ne se lit que par mensualisation_contexte (edge)
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'majordhome_contract_mensualisations' AND column_name = 'gc_flow_url') THEN
    RAISE EXCEPTION 'majordhome_contract_mensualisations expose gc_flow_url';
  END IF;
  -- L'incident (échéancier non programmé) se lit dans la vue ; l'heure de l'alerte reste sur la table
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_contract_mensualisations' AND column_name IN ('incident_code', 'incident_at');
  IF n <> 2 THEN RAISE EXCEPTION 'vue des mensualisations sans incident_code / incident_at'; END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'majordhome' AND table_name = 'contract_mensualisations'
     AND column_name IN ('incident_code', 'incident_at', 'incident_notifie_at') AND is_nullable = 'YES';
  IF n <> 3 THEN RAISE EXCEPTION 'colonnes d''incident absentes ou non nullables (% sur 3)', n; END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_contract_mensualisations' AND column_name IN ('etat', 'accord_nom', 'gc_mandate_id');
  IF n <> 3 THEN RAISE EXCEPTION 'vue des mensualisations incomplète'; END IF;

  -- Index : une seule mensualisation vivante par contrat et par année ; un paiement GoCardless, une échéance ;
  -- un événement, une ligne par organisation.
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'contract_mensualisations'
                   AND indexdef ILIKE 'CREATE UNIQUE%(contract_id, annee)%WHERE%en_attente_mandat%active%en_defaut%') THEN
    RAISE EXCEPTION 'index unique partiel (contract_id, annee) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'mensualisation_echeances'
                   AND indexdef ILIKE 'CREATE UNIQUE%(gc_payment_id)%WHERE%gc_payment_id IS NOT NULL%') THEN
    RAISE EXCEPTION 'index unique partiel gc_payment_id absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'majordhome.mensualisation_echeances'::regclass AND contype = 'u'
                   AND pg_get_constraintdef(oid) = 'UNIQUE (mensualisation_id, rang)') THEN
    RAISE EXCEPTION 'UNIQUE (mensualisation_id, rang) absent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'majordhome.gocardless_events'::regclass AND contype = 'u'
                   AND pg_get_constraintdef(oid) = 'UNIQUE (org_id, event_id)') THEN
    RAISE EXCEPTION 'UNIQUE (org_id, event_id) absent';
  END IF;
  FOREACH t IN ARRAY ARRAY['(org_id, annee, etat)', '(gc_billing_request_id)', '(gc_instalment_schedule_id)', '(gc_mandate_id)',
                           '(contract_id, annee)', '(client_id)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'contract_mensualisations'
                     AND indexdef LIKE 'CREATE INDEX %' || t) THEN
      RAISE EXCEPTION 'index % absent', t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'gocardless_events'
                   AND indexdef LIKE 'CREATE INDEX %(mensualisation_id)') THEN
    RAISE EXCEPTION 'index gocardless_events (mensualisation_id) absent';
  END IF;
  -- Le contrat est relu sous verrou partagé à l'accord (montant et statut stables jusqu'à l'insertion)
  IF pg_get_functiondef('public.mensualisation_accord_enregistrer(uuid, jsonb)'::regprocedure) NOT LIKE '%FROM majordhome.contracts WHERE id = p_contract_id FOR SHARE%' THEN
    RAISE EXCEPTION 'accord_enregistrer ne relit pas le contrat FOR SHARE';
  END IF;

  -- Les 8 RPC : service_role seul
  FOREACH f IN ARRAY ARRAY[
    'public.mensualisation_accord_enregistrer(uuid, jsonb)',
    'public.mensualisation_lier_demande(uuid, jsonb)',
    'public.mensualisation_activer(uuid, jsonb)',
    'public.mensualisation_noter(uuid, jsonb)',
    'public.mensualisation_rattacher_paiements(uuid, jsonb)',
    'public.gocardless_apply_event(uuid, jsonb, jsonb)',
    'public.gocardless_event_classer(uuid, text, text)',
    'public.mensualisation_contexte(uuid)'
  ] LOOP
    IF to_regprocedure(f) IS NULL THEN RAISE EXCEPTION '% absente', f; END IF;
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par anon', f; END IF;
    IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par authenticated', f; END IF;
    IF has_function_privilege('service_role', f, 'EXECUTE') IS NOT TRUE THEN RAISE EXCEPTION '% non exécutable par service_role', f; END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure(f)) IS NOT TRUE THEN RAISE EXCEPTION '% n''est pas SECURITY DEFINER', f; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(f) AND array_to_string(proconfig, ',') LIKE 'search_path=%') THEN
      RAISE EXCEPTION '% sans search_path', f;
    END IF;
  END LOOP;
  -- Fonctions internes : personne d'autre que leur propriétaire
  FOREACH f IN ARRAY ARRAY['majordhome.mensualisation_transition_permise(text, text)', 'majordhome.mensualisation_recalculer_etat(uuid)'] LOOP
    IF to_regprocedure(f) IS NULL THEN RAISE EXCEPTION '% absente', f; END IF;
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% exécutable par anon ou authenticated', f;
    END IF;
  END LOOP;
  RAISE NOTICE 'assert-mensualisation A (structure, droits) : OK';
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

-- ── C. Fonctionnel (annulé) ─────────────────────────────────────────────────
BEGIN;
SET LOCAL ROLE postgres;
DO $$
DECLARE
  v_org uuid; v_membre uuid; v_autre_org uuid; v_intrus uuid := gen_random_uuid();
  v_client uuid; v_proj uuid; v_client2 uuid;
  v_contrat uuid; v_contrat2 uuid; v_equip uuid; v_label text;
  v_annee int := extract(year FROM (now() AT TIME ZONE 'Europe/Paris'))::int;
  v_base jsonb;
  v_ech12 jsonb; v_ech_fausse jsonb; v_ech11 jsonb;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid;
  r jsonb; n int; s text; avant text; apres text;
  e1 text := repeat('a', 64); e2 text := repeat('b', 64); e3 text := repeat('c', 64);
  e4 text := repeat('d', 64);
BEGIN
  -- ── Données d'essai ────────────────────────────────────────────────────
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
  IF v_client IS NULL OR v_client2 IS NULL THEN RAISE EXCEPTION 'deux clients sans contrat introuvables'; END IF;
  UPDATE majordhome.clients SET email = 'essai.mensualisation@example.test', first_name = 'Marie', last_name = 'DURAND' WHERE id = v_client;

  -- Une organisation voisine et son membre (aucun lien avec v_org)
  INSERT INTO core.organizations (name, settings) VALUES ('Essai voisine', '{}'::jsonb) RETURNING id INTO v_autre_org;
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_autre_org, v_intrus, 'org_admin', 'active');

  UPDATE core.organizations
     SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
           'mensualisation', jsonb_build_object('enabled', true, 'jour_prelevement', 10),
           'gocardless', jsonb_build_object('enabled', true, 'environment', 'sandbox'),
           'brand_name', 'Essai Énergie', 'phone', '05 00 00 00 00', 'logo_url', 'https://example.test/logo.png',
           'zz_cle_privee_essai', 'NE-DOIT-PAS-SORTIR')
   WHERE id = v_org;

  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_org, v_client, 'active', 213.00) RETURNING id INTO v_contrat;
  INSERT INTO majordhome.contracts (org_id, client_id, status, amount) VALUES (v_org, v_client2, 'active', 82.50) RETURNING id INTO v_contrat2;
  SELECT id, label INTO v_equip, v_label FROM majordhome.pricing_equipment_types ORDER BY sort_order, label LIMIT 1;
  IF v_equip IS NULL THEN RAISE EXCEPTION 'aucun type d''équipement dans la photo'; END IF;
  INSERT INTO majordhome.equipments (project_id, category, equipment_type_id) VALUES (v_proj, 'poele', v_equip) RETURNING id INTO v_equip;
  INSERT INTO majordhome.contract_equipments (contract_id, equipment_id) VALUES (v_contrat, v_equip);

  v_base := jsonb_build_object('annee', v_annee, 'montant_annuel_centimes', 21300, 'nb_echeances', 12, 'jour_prelevement', 10,
              'nom', '  Marie DURAND ', 'ip', '1.2.3.4', 'navigateur', 'Essai/1.0', 'email', 'essai.mensualisation@example.test',
              'empreinte', e1, 'texte', 'Vous vous engagez pour l''année.',
              -- tentative de forcer l'organisation et le client : doit être ignorée
              'org_id', v_autre_org, 'client_id', v_client2);
  SELECT jsonb_agg(jsonb_build_object('rang', k, 'date', make_date(v_annee, k, 10), 'montant_centimes', 1775) ORDER BY k)
    INTO v_ech12 FROM generate_series(1, 12) k;
  SELECT jsonb_agg(jsonb_build_object('rang', k, 'date', make_date(v_annee, k, 10), 'montant_centimes', CASE WHEN k = 12 THEN 1776 ELSE 1775 END) ORDER BY k)
    INTO v_ech_fausse FROM generate_series(1, 12) k;
  SELECT jsonb_agg(jsonb_build_object('rang', k, 'date', make_date(v_annee, k + 1, 10), 'montant_centimes', CASE WHEN k = 1 THEN 1775 * 2 ELSE 1775 END) ORDER BY k)
    INTO v_ech11 FROM generate_series(1, 11) k;

  -- ── Accord ─────────────────────────────────────────────────────────────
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
             AND accord_nom = 'Marie DURAND' AND accord_ip = '1.2.3.4' AND accord_empreinte = e1 AND accord_at IS NOT NULL
        FROM majordhome.contract_mensualisations WHERE id = m1) IS NOT TRUE THEN
    RAISE EXCEPTION 'ligne d''accord inattendue (organisation ou client pris dans la charge utile ?)';
  END IF;

  r := public.mensualisation_lier_demande(m1, jsonb_build_object('billing_request_id', 'BRQ1', 'flow_id', 'BRF1',
         'flow_url', 'https://pay-sandbox.gocardless.com/flow/BRF1', 'flow_expires_at', now() + interval '7 days'));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'lier_demande refusée : %', r; END IF;
  r := public.mensualisation_lier_demande(m1, jsonb_build_object('billing_request_id', 'BRQ-AUTRE', 'flow_id', 'BRF9',
         'flow_url', 'https://pay-sandbox.gocardless.com/flow/BRF9', 'flow_expires_at', now() + interval '7 days'));
  IF (r ->> 'ok')::boolean IS NOT FALSE OR (SELECT gc_billing_request_id FROM majordhome.contract_mensualisations WHERE id = m1) <> 'BRQ1' THEN
    RAISE EXCEPTION 'demande de mandat remplacée par une autre : %', r;
  END IF;

  -- Review Focus 1 : rejeu à l'identique → reprise, une seule ligne
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base);
  IF (r ->> 'reprise')::boolean IS NOT TRUE OR (r ->> 'id')::uuid IS DISTINCT FROM m1
     OR r ->> 'flow_url' IS DISTINCT FROM 'https://pay-sandbox.gocardless.com/flow/BRF1' THEN
    RAISE EXCEPTION 'rejeu : reprise attendue : %', r;
  END IF;
  SELECT count(*) INTO n FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat;
  IF n <> 1 THEN RAISE EXCEPTION 'rejeu : % lignes au lieu d''une', n; END IF;

  -- Rejeu avec une autre offre → l'ancienne abandonnée, une nouvelle
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e2));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'reprise')::boolean IS NOT FALSE OR (r ->> 'id')::uuid = m1 THEN
    RAISE EXCEPTION 'autre offre : nouvelle ligne attendue : %', r;
  END IF;
  m2 := (r ->> 'id')::uuid;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m1) <> 'abandonnee' THEN RAISE EXCEPTION 'ancienne offre non abandonnée'; END IF;
  SELECT count(*) INTO n FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat;
  IF n <> 2 THEN RAISE EXCEPTION 'autre offre : % lignes au lieu de 2', n; END IF;

  -- Review Focus 3 : un montant qui n'est plus celui du contrat → offre_modifiee, rien ne bouge
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('montant_annuel_centimes', 21400, 'empreinte', e3));
  IF r ->> 'code' IS DISTINCT FROM 'offre_modifiee' THEN RAISE EXCEPTION 'montant différent accepté : %', r; END IF;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'en_attente_mandat'
     OR (SELECT count(*) FROM majordhome.contract_mensualisations WHERE contract_id = v_contrat) <> 2 THEN
    RAISE EXCEPTION 'offre_modifiee a modifié des lignes';
  END IF;
  -- Contrat qui n'est plus actif
  UPDATE majordhome.contracts SET status = 'cancelled' WHERE id = v_contrat;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e3));
  IF r ->> 'code' IS DISTINCT FROM 'contrat_inactif' THEN RAISE EXCEPTION 'contrat résilié accepté : %', r; END IF;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e2));
  IF r ->> 'code' IS DISTINCT FROM 'contrat_inactif' THEN RAISE EXCEPTION 'reprise sur un contrat résilié : %', r; END IF;
  UPDATE majordhome.contracts SET status = 'active' WHERE id = v_contrat;

  -- Review Focus 5 : parcours GoCardless expiré → abandonnée au nouvel accord, même à empreinte égale
  UPDATE majordhome.contract_mensualisations SET gc_flow_expires_at = now() - interval '1 minute' WHERE id = m2;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e2));
  IF (r ->> 'reprise')::boolean IS NOT FALSE OR (r ->> 'id')::uuid = m2 THEN RAISE EXCEPTION 'parcours expiré repris : %', r; END IF;
  m3 := (r ->> 'id')::uuid;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m2) <> 'abandonnee' THEN RAISE EXCEPTION 'parcours expiré non abandonné'; END IF;
  -- Sans parcours, accord de plus d'une heure → abandonnée aussi
  UPDATE majordhome.contract_mensualisations SET accord_at = now() - interval '2 hours' WHERE id = m3;
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e2));
  IF (r ->> 'reprise')::boolean IS NOT FALSE OR (r ->> 'id')::uuid = m3 THEN RAISE EXCEPTION 'accord sans parcours de plus d''une heure repris : %', r; END IF;
  m4 := (r ->> 'id')::uuid;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m3) <> 'abandonnee' THEN RAISE EXCEPTION 'accord sans parcours non abandonné'; END IF;

  -- L'index partiel interdit deux mensualisations vivantes pour un contrat et une année
  BEGIN
    INSERT INTO majordhome.contract_mensualisations (org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances,
           jour_prelevement, accord_nom, accord_empreinte, accord_texte)
    VALUES (v_org, v_contrat, v_client, v_annee, 'active', 21300, 12, 10, 'X', e4, 'T');
    RAISE EXCEPTION 'deux mensualisations vivantes acceptées';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- ── Activation ─────────────────────────────────────────────────────────
  r := public.mensualisation_activer(m4, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech_fausse));
  IF r ->> 'code' IS DISTINCT FROM 'echeancier_incoherent' THEN RAISE EXCEPTION 'somme fausse acceptée : %', r; END IF;
  r := public.mensualisation_activer(m4, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech11));
  IF r ->> 'code' IS DISTINCT FROM 'echeancier_incoherent' THEN RAISE EXCEPTION 'nombre d''échéances faux accepté : %', r; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4)
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_attente_mandat' THEN
    RAISE EXCEPTION 'échéancier incohérent : des lignes ont été écrites';
  END IF;
  r := public.mensualisation_activer(m1, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech12));
  IF (r ->> 'ok')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'mensualisation abandonnée activée : %', r; END IF;

  r := public.mensualisation_activer(m4, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech12));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'activation refusée : %', r; END IF;
  SELECT count(*) INTO n FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND etat = 'prevue' AND org_id = v_org;
  IF n <> 12 THEN RAISE EXCEPTION 'activation : % échéances au lieu de 12', n; END IF;
  IF (SELECT etat || '|' || gc_mandate_id || '|' || gc_customer_id FROM majordhome.contract_mensualisations WHERE id = m4) <> 'active|MD1|CU1' THEN
    RAISE EXCEPTION 'activation : ligne inattendue';
  END IF;
  -- Review Focus 2 : rejeu → deja, toujours 12 échéances
  r := public.mensualisation_activer(m4, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech12));
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT TRUE OR (r ->> 'confirmation_envoyee')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'rejeu d''activation : %', r;
  END IF;
  SELECT count(*) INTO n FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4;
  IF n <> 12 THEN RAISE EXCEPTION 'rejeu d''activation : % échéances', n; END IF;

  -- Une mensualisation active ferme l'accord
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e3));
  IF r ->> 'code' IS DISTINCT FROM 'deja_mensualise' THEN RAISE EXCEPTION 'second accord sur un contrat mensualisé : %', r; END IF;

  -- ── Noter ──────────────────────────────────────────────────────────────
  r := public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS1"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter échéancier refusé : %', r; END IF;
  r := public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS1"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter échéancier identique refusé : %', r; END IF;
  r := public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS2"}');
  IF (r ->> 'ok')::boolean IS NOT FALSE OR (SELECT gc_instalment_schedule_id FROM majordhome.contract_mensualisations WHERE id = m4) <> 'IS1' THEN
    RAISE EXCEPTION 'échéancier GoCardless écrasé : %', r;
  END IF;
  r := public.mensualisation_noter(m4, '{"etat": "terminee"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'active' THEN
    RAISE EXCEPTION 'noter accepte une autre clé : %', r;
  END IF;
  r := public.mensualisation_noter(m4, jsonb_build_object('confirmation_sent_at', now()));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter confirmation refusé : %', r; END IF;

  -- ── Incident (échéancier non programmé) ────────────────────────────────
  -- Sur m4 (échéancier IS1 déjà noté) puis effacé par un nouvel appel qui note IS1 ; la date d'incident n'avance
  -- que si le code change (now() est figé dans la transaction : on la recule à la main pour le voir).
  r := public.mensualisation_noter(m4, '{"incident_code": "echeancier_refuse"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'incident_notifie')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'noter incident : %', r; END IF;
  IF (SELECT incident_code = 'echeancier_refuse' AND incident_at IS NOT NULL AND incident_notifie_at IS NULL
        FROM majordhome.contract_mensualisations WHERE id = m4) IS NOT TRUE THEN
    RAISE EXCEPTION 'incident non noté';
  END IF;
  UPDATE majordhome.contract_mensualisations SET incident_at = '2000-01-01' WHERE id = m4;
  r := public.mensualisation_noter(m4, '{"incident_code": "echeancier_refuse"}');
  IF (SELECT incident_at FROM majordhome.contract_mensualisations WHERE id = m4) <> '2000-01-01'::timestamptz THEN
    RAISE EXCEPTION 'même code d''incident : la date a bougé';
  END IF;
  r := public.mensualisation_noter(m4, '{"incident_code": "date_depassee"}');
  IF (SELECT incident_code = 'date_depassee' AND incident_at > '2000-01-01'::timestamptz FROM majordhome.contract_mensualisations WHERE id = m4) IS NOT TRUE THEN
    RAISE EXCEPTION 'nouveau code d''incident : code ou date non mis à jour';
  END IF;
  r := public.mensualisation_noter(m4, '{"incident_notifie": true}');
  IF (r ->> 'incident_notifie')::boolean IS NOT TRUE OR (SELECT incident_notifie_at FROM majordhome.contract_mensualisations WHERE id = m4) IS NULL THEN
    RAISE EXCEPTION 'alerte d''incident non notée : %', r;
  END IF;
  UPDATE majordhome.contract_mensualisations SET incident_notifie_at = '2000-01-01' WHERE id = m4;
  r := public.mensualisation_noter(m4, '{"incident_notifie": true}');
  IF (SELECT incident_notifie_at FROM majordhome.contract_mensualisations WHERE id = m4) <> '2000-01-01'::timestamptz THEN
    RAISE EXCEPTION 'alerte d''incident : la première date doit rester';
  END IF;
  r := public.mensualisation_noter(m4, '{"incident_code": "echeancier_refuse"}');
  IF (r ->> 'incident_notifie')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'noter incident : alerte déjà partie non rendue : %', r; END IF;
  FOREACH s IN ARRAY ARRAY['{"incident_code": "Pas Valide"}', '{"incident_code": ""}', '{"incident_code": 3}',
                           '{"incident_notifie": false}', '{"incident_notifie": "true"}',
                           '{"gc_instalment_schedule_id": "IS1", "incident_code": "echeancier_refuse"}'] LOOP
    r := public.mensualisation_noter(m4, s::jsonb);
    IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'noter accepte % : %', s, r; END IF;
  END LOOP;
  r := public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS1"}');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'incident_notifie')::boolean IS NOT FALSE
     OR (SELECT incident_code IS NULL AND incident_at IS NULL AND incident_notifie_at IS NULL AND gc_instalment_schedule_id = 'IS1'
           FROM majordhome.contract_mensualisations WHERE id = m4) IS NOT TRUE THEN
    RAISE EXCEPTION 'échéancier noté : incident non effacé : %', r;
  END IF;
  -- Un échéancier différent reste refusé, et n'efface rien
  PERFORM public.mensualisation_noter(m4, '{"incident_code": "echeancier_refuse"}');
  r := public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS9"}');
  IF r ->> 'code' IS DISTINCT FROM 'schedule_deja_pose'
     OR (SELECT incident_code FROM majordhome.contract_mensualisations WHERE id = m4) IS DISTINCT FROM 'echeancier_refuse' THEN
    RAISE EXCEPTION 'échéancier différent : %', r;
  END IF;
  PERFORM public.mensualisation_noter(m4, '{"gc_instalment_schedule_id": "IS1"}');
  IF (SELECT incident_code FROM majordhome.contract_mensualisations WHERE id = m4) IS NOT NULL THEN RAISE EXCEPTION 'incident non effacé au rejeu'; END IF;
  r := public.mensualisation_activer(m4, jsonb_build_object('mandate_id', 'MD1', 'customer_id', 'CU1', 'echeances', v_ech12));
  IF r ->> 'schedule_id' IS DISTINCT FROM 'IS1' OR (r ->> 'confirmation_envoyee')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'rejeu d''activation après noter : %', r;
  END IF;

  -- ── Rattacher les paiements ────────────────────────────────────────────
  r := public.mensualisation_rattacher_paiements(m4,
         (SELECT jsonb_agg(jsonb_build_object('rang', k, 'payment_id', 'PM' || lpad(k::text, 2, '0'))) FROM generate_series(1, 12) k));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'rattacher refusé : %', r; END IF;
  SELECT count(*) INTO n FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND gc_payment_id = 'PM' || lpad(rang::text, 2, '0');
  IF n <> 12 THEN RAISE EXCEPTION 'rattacher : % paiements posés', n; END IF;
  r := public.mensualisation_rattacher_paiements(m4, '[{"rang": 1, "payment_id": "PMX"}, {"rang": 2, "payment_id": "PM02"}]');
  IF (SELECT gc_payment_id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 1) <> 'PM01' THEN
    RAISE EXCEPTION 'paiement déjà posé remplacé : %', r;
  END IF;
  -- Paires mal formées : parametres_invalides, rien d'écrit
  r := public.mensualisation_rattacher_paiements(m4, '[{"rang": "x", "payment_id": "PMY"}]');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'rang non numérique : %', r; END IF;
  r := public.mensualisation_rattacher_paiements(m4, '[3]');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'paire non objet : %', r; END IF;

  -- ── Contexte ───────────────────────────────────────────────────────────
  IF public.mensualisation_contexte(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'contexte rendu pour un contrat inconnu'; END IF;
  r := public.mensualisation_contexte(v_contrat);
  IF r #>> '{contrat,id}' IS DISTINCT FROM v_contrat::text OR r #>> '{contrat,org_id}' IS DISTINCT FROM v_org::text
     OR (r #>> '{contrat,amount}')::numeric <> 213.00 OR r #>> '{contrat,status}' <> 'active'
     OR r #>> '{client,email}' IS DISTINCT FROM 'essai.mensualisation@example.test' OR r #>> '{client,first_name}' <> 'Marie' THEN
    RAISE EXCEPTION 'contexte : contrat ou client inattendu : %', r;
  END IF;
  IF NOT (r -> 'equipements') @> to_jsonb(ARRAY[v_label]) THEN RAISE EXCEPTION 'contexte : libellé d''équipement absent : %', r -> 'equipements'; END IF;
  IF (r ->> 'entretien_facture_cette_annee')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'contexte : entretien facturé à tort'; END IF;
  IF r #>> '{mensualisation,id}' IS DISTINCT FROM m4::text OR jsonb_array_length(r #> '{mensualisation,echeances}') <> 12 THEN
    RAISE EXCEPTION 'contexte : mensualisation vivante absente : %', r -> 'mensualisation';
  END IF;
  IF r::text LIKE '%1.2.3.4%' OR r::text LIKE '%Essai/1.0%' THEN RAISE EXCEPTION 'contexte : IP ou navigateur de l''accord rendus'; END IF;
  IF r #>> '{settings,mensualisation,enabled}' IS DISTINCT FROM 'true' OR r #>> '{settings,gocardless,environment}' IS DISTINCT FROM 'sandbox'
     OR r #>> '{settings,brand_name}' IS DISTINCT FROM 'Essai Énergie' OR r #>> '{settings,logo_url}' IS NULL THEN
    RAISE EXCEPTION 'contexte : réglages incomplets : %', r -> 'settings';
  END IF;
  IF r::text LIKE '%NE-DOIT-PAS-SORTIR%' THEN RAISE EXCEPTION 'contexte : réglage hors liste rendu'; END IF;
  INSERT INTO majordhome.interventions (project_id, client_id, contract_id, intervention_type, status, scheduled_date, invoiced_at)
  VALUES (v_proj, v_client, v_contrat, 'entretien', 'completed', make_date(v_annee, 6, 15), now());
  IF (public.mensualisation_contexte(v_contrat) ->> 'entretien_facture_cette_annee')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'contexte : entretien facturé de l''année non vu';
  END IF;

  -- ── Événements GoCardless ──────────────────────────────────────────────
  r := public.gocardless_apply_event(v_org,
         '{"id": "EV1", "resource_type": "payments", "action": "failed", "links": {"payment": "PM01"}, "details": {"cause": "insufficient_funds"}}',
         '{"cible": "echeance", "etat": "echouee"}');
  IF (r ->> 'nouveau')::boolean IS NOT TRUE OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m4 THEN RAISE EXCEPTION 'EV1 : %', r; END IF;
  IF (SELECT etat || '|' || derniere_cause FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 1) <> 'echouee|insufficient_funds'
     OR (SELECT dernier_evenement_at FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 1) IS NULL THEN
    RAISE EXCEPTION 'EV1 : échéance non échouée';
  END IF;
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_defaut' THEN RAISE EXCEPTION 'EV1 : mensualisation non en défaut'; END IF;
  IF (SELECT mensualisation_id FROM majordhome.gocardless_events WHERE org_id = v_org AND event_id = 'EV1') IS DISTINCT FROM m4 THEN
    RAISE EXCEPTION 'EV1 : événement non consigné';
  END IF;

  -- Même événement rejoué (même avec un autre effet) : rien ne bouge
  SELECT string_agg(rang || ':' || ctid::text || ':' || etat || ':' || COALESCE(derniere_cause, ''), ',' ORDER BY rang) INTO avant
    FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4;
  r := public.gocardless_apply_event(v_org,
         '{"id": "EV1", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM01"}}',
         '{"cible": "echeance", "etat": "confirmee"}');
  SELECT string_agg(rang || ':' || ctid::text || ':' || etat || ':' || COALESCE(derniere_cause, ''), ',' ORDER BY rang) INTO apres
    FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4;
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'nouveau')::boolean IS NOT FALSE OR avant <> apres
     OR r ->> 'effet' IS DISTINCT FROM 'echeance_echouee' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m4
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_defaut'
     OR (SELECT count(*) FROM majordhome.gocardless_events WHERE event_id = 'EV1') <> 1 THEN
    RAISE EXCEPTION 'EV1 rejoué : % (avant %, après %)', r, avant, apres;
  END IF;

  -- confirmed, paid_out, confirmed → reste versee
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV2", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM02"}}', '{"cible": "echeance", "etat": "confirmee"}');
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV3", "resource_type": "payments", "action": "paid_out", "links": {"payment": "PM02"}}', '{"cible": "echeance", "etat": "versee"}');
  r := public.gocardless_apply_event(v_org, '{"id": "EV4", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM02"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 2) <> 'versee' THEN
    RAISE EXCEPTION 'versee a reculé : %', r;
  END IF;
  IF (r ->> 'nouveau')::boolean IS NOT TRUE OR (SELECT count(*) FROM majordhome.gocardless_events WHERE org_id = v_org AND event_id = 'EV4') <> 1 THEN
    RAISE EXCEPTION 'EV4 non consigné : %', r;
  END IF;

  -- L'échéance en échec représentée puis confirmée : plus d'échec ⇒ la mensualisation redevient active
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM01"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'active' THEN RAISE EXCEPTION 'EV5 : mensualisation pas redevenue active'; END IF;

  -- Échec tardif après confirmation : confirmee → echouee, mensualisation en défaut ; puis de nouveau confirmée
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5b", "resource_type": "payments", "action": "failed", "links": {"payment": "PM01"}, "details": {"cause": "late_failure_settled"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 1) <> 'echouee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_defaut' THEN
    RAISE EXCEPTION 'EV5b : échec tardif après confirmation perdu';
  END IF;
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5c", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM01"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'active' THEN RAISE EXCEPTION 'EV5c : pas redevenue active'; END IF;
  -- Échec tardif après versement : versee → echouee (échéance 3), puis représentée et confirmée
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5d", "resource_type": "payments", "action": "paid_out", "links": {"payment": "PM03"}}', '{"cible": "echeance", "etat": "versee"}');
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5e", "resource_type": "payments", "action": "failed", "links": {"payment": "PM03"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 3) <> 'echouee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_defaut' THEN
    RAISE EXCEPTION 'EV5e : échec tardif après versement perdu';
  END IF;
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV5f", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM03"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'active' THEN RAISE EXCEPTION 'EV5f : pas redevenue active'; END IF;

  -- Contestation après versement : versee → rejetee, mensualisation en défaut
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV6", "resource_type": "payments", "action": "charged_back", "links": {"payment": "PM02"}, "details": {"cause": "payment_disputed"}}', '{"cible": "echeance", "etat": "rejetee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 2) <> 'rejetee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'en_defaut' THEN
    RAISE EXCEPTION 'EV6 : contestation après versement non appliquée';
  END IF;

  -- Review Focus 4 : paiement inconnu → paiement_inconnu, aucune ligne modifiée (ctid : toute UPDATE en crée un nouveau ;
  -- updated_at ne suffit pas, now() est figé dans la transaction)
  SELECT string_agg(id::text || ':' || ctid::text || ':' || etat || ':' || COALESCE(derniere_cause, ''), ',' ORDER BY id) INTO avant
    FROM majordhome.mensualisation_echeances;
  avant := avant || (SELECT string_agg(id::text || ':' || ctid::text || ':' || etat, ',' ORDER BY id) FROM majordhome.contract_mensualisations);
  r := public.gocardless_apply_event(v_org, '{"id": "EV7", "resource_type": "payments", "action": "failed", "links": {"payment": "PM_INCONNU"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF r ->> 'effet' IS DISTINCT FROM 'paiement_inconnu' OR (r ->> 'nouveau')::boolean IS NOT TRUE OR (r ->> 'ok')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'EV7 : %', r;
  END IF;
  -- Un paiement d'une AUTRE organisation n'est pas trouvé non plus (le webhook voisin ne touche pas v_org)
  r := public.gocardless_apply_event(v_autre_org, '{"id": "EV8", "resource_type": "payments", "action": "failed", "links": {"payment": "PM03"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF r ->> 'effet' IS DISTINCT FROM 'paiement_inconnu' THEN RAISE EXCEPTION 'EV8 : paiement d''une autre organisation trouvé : %', r; END IF;
  -- Un état non permis pour sa cible : consigné, sans effet
  r := public.gocardless_apply_event(v_org, '{"id": "EV9", "resource_type": "payments", "action": "x", "links": {"payment": "PM03"}}', '{"cible": "echeance", "etat": "reglee_hors_prelevement"}');
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'EV9 : état d''échéance hors liste appliqué : %', r; END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV10", "resource_type": "mandates", "action": "x", "links": {"mandate": "MD1"}}', '{"cible": "mensualisation", "etat": "active"}');
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'EV10 : état de mensualisation hors liste appliqué : %', r; END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV11", "resource_type": "payments", "action": "x", "links": {"payment": "PM03"}}', '{"cible": "nimporte"}');
  IF r ->> 'effet' IS DISTINCT FROM 'effet_invalide' THEN RAISE EXCEPTION 'EV11 : cible inconnue : %', r; END IF;
  -- Cibles consignées sans effet (l'edge finalise / rattache elle-même) ; l'identifiant de la mensualisation est rendu
  r := public.gocardless_apply_event(v_org, '{"id": "EV12", "resource_type": "billing_requests", "action": "fulfilled", "links": {"billing_request": "BRQ1"}}', '{"cible": "finaliser"}');
  IF r ->> 'effet' IS DISTINCT FROM 'finaliser' OR (r ->> 'nouveau')::boolean IS NOT TRUE OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m1 THEN
    RAISE EXCEPTION 'EV12 : %', r;
  END IF;
  -- Rejeu après un échec de l'edge : l'effet et la mensualisation consignés sont rendus, pour refaire le travail hors base
  r := public.gocardless_apply_event(v_org, '{"id": "EV12", "resource_type": "billing_requests", "action": "fulfilled", "links": {"billing_request": "BRQ1"}}', '{"cible": "finaliser"}');
  IF (r ->> 'nouveau')::boolean IS NOT FALSE OR r ->> 'effet' IS DISTINCT FROM 'finaliser' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m1 THEN
    RAISE EXCEPTION 'EV12 rejoué : effet ou mensualisation non rendus : %', r;
  END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV13", "resource_type": "instalment_schedules", "action": "created", "links": {"instalment_schedule": "IS1"}}', '{"cible": "rattacher"}');
  IF r ->> 'effet' IS DISTINCT FROM 'rattacher' OR (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m4 THEN RAISE EXCEPTION 'EV13 : %', r; END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV14", "resource_type": "subscriptions", "action": "finished"}', '{"cible": "aucun"}');
  IF r ->> 'effet' IS DISTINCT FROM 'aucun' THEN RAISE EXCEPTION 'EV14 : %', r; END IF;
  SELECT string_agg(id::text || ':' || ctid::text || ':' || etat || ':' || COALESCE(derniere_cause, ''), ',' ORDER BY id) INTO apres
    FROM majordhome.mensualisation_echeances;
  apres := apres || (SELECT string_agg(id::text || ':' || ctid::text || ':' || etat, ',' ORDER BY id) FROM majordhome.contract_mensualisations);
  IF avant <> apres THEN RAISE EXCEPTION 'EV7 à EV14 ont modifié des lignes'; END IF;
  SELECT count(*) INTO n FROM majordhome.gocardless_events WHERE event_id IN ('EV7', 'EV8', 'EV9', 'EV10', 'EV11', 'EV12', 'EV13', 'EV14');
  IF n <> 8 THEN RAISE EXCEPTION 'événements sans effet non consignés (% sur 8)', n; END IF;
  IF (SELECT org_id FROM majordhome.gocardless_events WHERE event_id = 'EV8') <> v_autre_org THEN RAISE EXCEPTION 'EV8 consigné dans la mauvaise organisation'; END IF;
  -- Paiement établi étranger par l'edge : paiement_inconnu → paiement_etranger, une fois, dans l'organisation seule
  r := public.gocardless_apply_event(v_autre_org, '{"id": "EV7", "resource_type": "payments", "action": "failed", "links": {"payment": "PM_INCONNU"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF r ->> 'effet' IS DISTINCT FROM 'paiement_inconnu' THEN RAISE EXCEPTION 'EV7 voisin : %', r; END IF;
  r := public.gocardless_event_classer(v_org, 'EV7', 'paiement_etranger');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'classer EV7 : %', r; END IF;
  IF (SELECT effet FROM majordhome.gocardless_events WHERE org_id = v_org AND event_id = 'EV7') IS DISTINCT FROM 'paiement_etranger' THEN
    RAISE EXCEPTION 'classer EV7 : effet non changé';
  END IF;
  IF (SELECT effet FROM majordhome.gocardless_events WHERE org_id = v_autre_org AND event_id = 'EV7') IS DISTINCT FROM 'paiement_inconnu'
     OR (SELECT effet FROM majordhome.gocardless_events WHERE org_id = v_autre_org AND event_id = 'EV8') IS DISTINCT FROM 'paiement_inconnu' THEN
    RAISE EXCEPTION 'classer EV7 : l''organisation voisine a été touchée';
  END IF;
  r := public.gocardless_event_classer(v_org, 'EV7', 'paiement_etranger');
  IF (r ->> 'ok')::boolean IS NOT TRUE OR (r ->> 'deja')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'classer EV7 rejoué : %', r; END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV7", "resource_type": "payments", "action": "failed", "links": {"payment": "PM_INCONNU"}}', '{"cible": "echeance", "etat": "echouee"}');
  IF (r ->> 'nouveau')::boolean IS NOT FALSE OR r ->> 'effet' IS DISTINCT FROM 'paiement_etranger' THEN RAISE EXCEPTION 'EV7 rejoué après classement : %', r; END IF;
  r := public.gocardless_event_classer(v_org, 'EV12', 'paiement_etranger');
  IF r ->> 'code' IS DISTINCT FROM 'transition_refusee'
     OR (SELECT effet FROM majordhome.gocardless_events WHERE org_id = v_org AND event_id = 'EV12') IS DISTINCT FROM 'finaliser' THEN
    RAISE EXCEPTION 'classer un événement finaliser accepté : %', r;
  END IF;
  r := public.gocardless_event_classer(v_org, 'EV8', 'paiement_etranger');
  IF r ->> 'code' IS DISTINCT FROM 'evenement_inconnu' THEN RAISE EXCEPTION 'classer l''événement d''une autre organisation : %', r; END IF;
  r := public.gocardless_event_classer(v_autre_org, 'EV8', 'echeance_confirmee');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides'
     OR (SELECT effet FROM majordhome.gocardless_events WHERE org_id = v_autre_org AND event_id = 'EV8') IS DISTINCT FROM 'paiement_inconnu' THEN
    RAISE EXCEPTION 'classer vers un autre effet accepté : %', r;
  END IF;
  r := public.gocardless_apply_event(v_org, '{"resource_type": "payments"}', '{"cible": "aucun"}');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'événement sans identifiant accepté : %', r; END IF;

  -- ── Mandat annulé ──────────────────────────────────────────────────────
  -- Échéance 4 déjà soumise à la banque (payments/submitted) ; échéance 12 sans paiement GoCardless (fixture).
  r := public.gocardless_apply_event(v_org, '{"id": "EV14b", "resource_type": "payments", "action": "submitted", "links": {"payment": "PM04"}}', '{"cible": "echeance", "etat": "soumise"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 4) <> 'soumise' THEN RAISE EXCEPTION 'EV14b : %', r; END IF;
  UPDATE majordhome.mensualisation_echeances SET gc_payment_id = NULL WHERE mensualisation_id = m4 AND rang = 12;
  r := public.gocardless_apply_event(v_org, '{"id": "EV15", "resource_type": "mandates", "action": "cancelled", "links": {"mandate": "MD1"}, "details": {"cause": "bank_account_closed"}}',
         '{"cible": "mensualisation", "etat": "resiliee"}');
  IF (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m4 THEN RAISE EXCEPTION 'EV15 : %', r; END IF;
  IF (SELECT etat = 'resiliee' AND resiliee_at IS NOT NULL AND resiliation_motif = 'mandat:bank_account_closed'
        FROM majordhome.contract_mensualisations WHERE id = m4) IS NOT TRUE THEN
    RAISE EXCEPTION 'EV15 : mensualisation non résiliée';
  END IF;
  SELECT string_agg(rang || ':' || etat, ',' ORDER BY rang) INTO s FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4;
  -- Les échéances qui ont un paiement GoCardless suivent leurs propres événements ; seule celle sans paiement est annulée.
  IF s <> '1:confirmee,2:rejetee,3:confirmee,4:soumise,5:prevue,6:prevue,7:prevue,8:prevue,9:prevue,10:prevue,11:prevue,12:annulee' THEN
    RAISE EXCEPTION 'EV15 : échéances inattendues : %', s;
  END IF;
  -- GoCardless annule ce qu'il n'a pas soumis (payments/cancelled) ; ce qui était soumis peut encore être confirmé.
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV15b", "resource_type": "payments", "action": "cancelled", "links": {"payment": "PM05"}, "details": {"cause": "mandate_cancelled"}}', '{"cible": "echeance", "etat": "annulee"}');
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV15c", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PM04"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 5) <> 'annulee'
     OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 4) <> 'confirmee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'resiliee' THEN
    RAISE EXCEPTION 'après résiliation : annulation ou confirmation d''un paiement rattaché mal appliquée';
  END IF;
  -- Une résiliée ne ressuscite pas : versement puis contestation de l'échéance 1
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV16", "resource_type": "payments", "action": "paid_out", "links": {"payment": "PM01"}}', '{"cible": "echeance", "etat": "versee"}');
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV17", "resource_type": "payments", "action": "charged_back", "links": {"payment": "PM01"}}', '{"cible": "echeance", "etat": "rejetee"}');
  IF (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m4 AND rang = 1) <> 'rejetee'
     OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m4) <> 'resiliee' THEN
    RAISE EXCEPTION 'mensualisation résiliée ressuscitée';
  END IF;
  -- Après résiliation, une nouvelle adhésion est possible (C11)
  r := public.mensualisation_accord_enregistrer(v_contrat, v_base || jsonb_build_object('empreinte', e3));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'nouvelle adhésion après résiliation refusée : %', r; END IF;

  -- ── Terminée, puis contestée : terminee → en_defaut (seule résurrection admise) ──
  r := public.mensualisation_accord_enregistrer(v_contrat2, v_base || jsonb_build_object('montant_annuel_centimes', 8250, 'nb_echeances', 1, 'empreinte', e4));
  m5 := (r ->> 'id')::uuid;
  r := public.mensualisation_activer(m5, jsonb_build_object('mandate_id', 'MD2', 'customer_id', 'CU2',
         'echeances', jsonb_build_array(jsonb_build_object('rang', 1, 'date', make_date(v_annee, 12, 10), 'montant_centimes', 8250))));
  IF (r ->> 'deja')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'activation m5 : %', r; END IF;
  PERFORM public.mensualisation_rattacher_paiements(m5, '[{"rang": 1, "payment_id": "PMZ1"}]');
  -- Un paiement déjà rattaché à une autre échéance n'est pas réutilisé
  r := public.mensualisation_rattacher_paiements(m5, '[{"rang": 1, "payment_id": "PM03"}]');
  IF (SELECT gc_payment_id FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m5) <> 'PMZ1' THEN RAISE EXCEPTION 'paiement réutilisé'; END IF;
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV20", "resource_type": "payments", "action": "confirmed", "links": {"payment": "PMZ1"}}', '{"cible": "echeance", "etat": "confirmee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m5) <> 'terminee' THEN RAISE EXCEPTION 'toutes payées : non terminée'; END IF;
  -- L'année entièrement payée : pas de seconde adhésion
  r := public.mensualisation_accord_enregistrer(v_contrat2, v_base || jsonb_build_object('montant_annuel_centimes', 8250, 'nb_echeances', 1, 'empreinte', e1));
  IF r ->> 'code' IS DISTINCT FROM 'deja_mensualise' THEN RAISE EXCEPTION 'accord sur une année terminée : %', r; END IF;
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV21", "resource_type": "payments", "action": "paid_out", "links": {"payment": "PMZ1"}}', '{"cible": "echeance", "etat": "versee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m5) <> 'terminee' THEN RAISE EXCEPTION 'versee : plus terminée'; END IF;
  r := public.mensualisation_activer(m5, jsonb_build_object('mandate_id', 'MD2', 'customer_id', 'CU2', 'echeances', '[]'::jsonb));
  IF (r ->> 'deja')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'rejeu d''activation sur terminée : %', r; END IF;
  PERFORM public.gocardless_apply_event(v_org, '{"id": "EV22", "resource_type": "payments", "action": "charged_back", "links": {"payment": "PMZ1"}}', '{"cible": "echeance", "etat": "rejetee"}');
  IF (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m5) <> 'en_defaut' THEN RAISE EXCEPTION 'terminée contestée : pas en défaut'; END IF;
  -- Échéancier GoCardless en erreur : la cible mensualisation se trouve aussi par l'échéancier
  PERFORM public.mensualisation_noter(m5, '{"gc_instalment_schedule_id": "IS5"}');
  r := public.gocardless_apply_event(v_org, '{"id": "EV23", "resource_type": "instalment_schedules", "action": "cancelled", "links": {"instalment_schedule": "IS5"}, "details": {"cause": "schedule_cancelled"}}',
         '{"cible": "mensualisation", "etat": "resiliee"}');
  IF (r ->> 'mensualisation_id')::uuid IS DISTINCT FROM m5 OR (SELECT etat FROM majordhome.contract_mensualisations WHERE id = m5) <> 'resiliee'
     OR (SELECT etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = m5) <> 'rejetee' THEN
    RAISE EXCEPTION 'EV23 : %', r;
  END IF;
  r := public.gocardless_apply_event(v_org, '{"id": "EV24", "resource_type": "mandates", "action": "cancelled", "links": {"mandate": "MD_INCONNU"}}', '{"cible": "mensualisation", "etat": "resiliee"}');
  IF r ->> 'effet' IS DISTINCT FROM 'mensualisation_inconnue' THEN RAISE EXCEPTION 'EV24 : %', r; END IF;

  -- ── Droits vus par un utilisateur ──────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.majordhome_contract_mensualisations WHERE contract_id IN (v_contrat, v_contrat2);
  IF n < 2 THEN RAISE EXCEPTION 'un membre doit lire les mensualisations de son organisation (% lues)', n; END IF;
  SELECT count(*) INTO n FROM public.majordhome_mensualisation_echeances WHERE mensualisation_id IN (m4, m5);
  IF n <> 13 THEN RAISE EXCEPTION 'un membre doit lire les échéances de son organisation (% lues)', n; END IF;
  BEGIN
    SELECT count(*) INTO n FROM majordhome.gocardless_events WHERE org_id = v_org;
    RAISE EXCEPTION 'un membre lit gocardless_events sans lecteur prévu';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE majordhome.contract_mensualisations SET etat = 'active' WHERE id = m4;
    RAISE EXCEPTION 'un membre a pu écrire une mensualisation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.mensualisation_noter(m4, '{"confirmation_sent_at": null}');
    RAISE EXCEPTION 'un membre a pu appeler mensualisation_noter';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Un membre d'une autre organisation : 0 ligne partout
  PERFORM set_config('request.jwt.claim.sub', v_intrus::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_intrus, 'role', 'authenticated')::text, true);
  SELECT (SELECT count(*) FROM majordhome.contract_mensualisations) + (SELECT count(*) FROM majordhome.mensualisation_echeances)
       + (SELECT count(*) FROM public.majordhome_contract_mensualisations) + (SELECT count(*) FROM public.majordhome_mensualisation_echeances)
    INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'un membre d''une autre organisation lit % ligne(s)', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  RAISE NOTICE 'assert-mensualisation C : OK (accord, reprise, expiration, activation, noter, incident, rattacher, contexte, événements, échecs tardifs, résiliation, droits)';
END $$;
ROLLBACK;
