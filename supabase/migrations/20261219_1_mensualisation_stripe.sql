-- supabase/migrations/20261219_1_mensualisation_stripe.sql
-- ============================================================================
-- Mensualisation du contrat d'entretien : passage de GoCardless à Stripe (mandat SEPA par session Checkout en mode
-- setup, puis un PaymentIntent hors session par échéance, créé par la tâche planifiée).
-- Avenant : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md (fait autorité) ;
-- cahier d'origine : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md.
-- S'applique APRÈS 20261217_1 (qui ne se modifie pas). Suppose ses trois tables VIDES (garde en tête) : rien n'a été
-- prélevé par GoCardless. Aucune table supprimée.
--
-- 1. Colonnes : identifiants GoCardless renommés ou supprimés au profit des identifiants Stripe ; l'incident
--    (échéancier non programmé chez GoCardless) disparaît ; l'échéance gagne son bail de prise (prise_at,
--    tentatives) et ses quatre alertes (alerte_retard_at, alerte_blocage_at, alerte_contrat_clos_at,
--    alerte_soumise_at), chacune envoyée une fois.
-- 2. majordhome.gocardless_events → majordhome.stripe_events (mêmes colonnes ; index, contraintes, trigger, policy
--    renommés ; toujours aucun GRANT à authenticated).
-- 3. Vues public.majordhome_* recréées (security_invoker) avec les colonnes Stripe ; ni IP, ni navigateur, ni
--    adresse de session.
-- 4. RPC (service_role seul) : contexte, accord, lier_session, activer, noter réécrites ; prise d'une échéance
--    (bail de 30 minutes, SKIP LOCKED), issue d'un prélèvement, échéances à signaler, événements Stripe.
--    Supprimées : gocardless_apply_event, gocardless_event_classer, mensualisation_lier_demande,
--    mensualisation_rattacher_paiements. Fonctions internes (transition_permise, recalculer_etat) INCHANGÉES.
-- 5. Tâche pg_cron `mensualisation-echeances` → edge mensualisation-echeances (MDH_CRON_SECRET depuis le coffre),
--    jours ouvrés de 5 h à 7 h 50 (UTC), appel seulement s'il existe une échéance due et pas bloquée.
--
-- Montants : centimes entiers. L'organisation vient toujours du contrat ou du point de réception du webhook, jamais
-- d'une charge utile.
--
-- RETOUR ARRIÈRE (tables vides, aucun prélèvement Stripe) — dans une transaction :
--   SELECT cron.unschedule('mensualisation-echeances');
--   DROP FUNCTION public.mensualisation_lier_session(uuid, jsonb), public.mensualisation_echeances_prendre(date, integer, uuid[]),
--     public.mensualisation_echeance_noter(uuid, jsonb), public.mensualisation_echeances_a_signaler(date, integer, integer),
--     public.stripe_apply_event(uuid, jsonb, jsonb);
--   DROP VIEW public.majordhome_contract_mensualisations, public.majordhome_mensualisation_echeances;
--   puis, en sens inverse de la section « Colonnes » ci-dessous : DROP INDEX mensualisation_echeances_dues_idx ;
--   colonnes ajoutées supprimées (stripe_setup_intent_id, stripe_payment_method_id, stripe_livemode, prise_at,
--   tentatives, alerte_retard_at, alerte_blocage_at, alerte_contrat_clos_at, alerte_soumise_at) ; colonnes renommées vers gc_* ; gc_flow_id,
--   gc_instalment_schedule_id, incident_code (CHECK '^[a-z_]{1,50}$'), incident_at, incident_notifie_at recréées ;
--   index schedule_idx recréé, session_idx → billing_request_idx, payment_intent_uniq → payment_uniq ;
--   stripe_events → gocardless_events (index, contraintes, trigger, policy) ; enfin rejouer depuis 20261217_1 les
--   sections « Vues de lecture » et « RPC » (CREATE OR REPLACE / CREATE) avec leurs REVOKE / GRANT.
-- ============================================================================

-- ── Garde : la migration suppose des tables vides ───────────────────────────
DO $$
BEGIN
  IF to_regclass('majordhome.gocardless_events') IS NULL OR to_regclass('majordhome.contract_mensualisations') IS NULL
     OR to_regclass('majordhome.mensualisation_echeances') IS NULL THEN
    RAISE EXCEPTION '20261219_1 : majordhome.gocardless_events (ou une table de 20261217_1) absente : migration déjà appliquée, ou 20261217_1 manquante';
  END IF;
  -- Personne n'écrit entre le contrôle et la fin de la migration (verrous tenus jusqu'au COMMIT).
  LOCK TABLE majordhome.contract_mensualisations, majordhome.mensualisation_echeances, majordhome.gocardless_events
    IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM majordhome.contract_mensualisations)
     OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances)
     OR EXISTS (SELECT 1 FROM majordhome.gocardless_events) THEN
    RAISE EXCEPTION '20261219_1 : les tables de mensualisation ne sont pas vides, migration arrêtée (voir l''en-tête)';
  END IF;
END $$;

-- ── Ce qui dépend des colonnes changées ─────────────────────────────────────
DROP VIEW public.majordhome_contract_mensualisations;
DROP VIEW public.majordhome_mensualisation_echeances;

DROP FUNCTION public.gocardless_apply_event(uuid, jsonb, jsonb);
DROP FUNCTION public.gocardless_event_classer(uuid, text, text);
DROP FUNCTION public.mensualisation_lier_demande(uuid, jsonb);
DROP FUNCTION public.mensualisation_rattacher_paiements(uuid, jsonb);

-- ── Colonnes ────────────────────────────────────────────────────────────────
ALTER TABLE majordhome.contract_mensualisations RENAME COLUMN gc_customer_id TO stripe_customer_id;
ALTER TABLE majordhome.contract_mensualisations RENAME COLUMN gc_billing_request_id TO stripe_session_id;
ALTER TABLE majordhome.contract_mensualisations RENAME COLUMN gc_flow_url TO stripe_session_url;
ALTER TABLE majordhome.contract_mensualisations RENAME COLUMN gc_flow_expires_at TO stripe_session_expires_at;
ALTER TABLE majordhome.contract_mensualisations RENAME COLUMN gc_mandate_id TO stripe_mandate_id;
ALTER TABLE majordhome.contract_mensualisations
  DROP COLUMN gc_flow_id,
  DROP COLUMN gc_instalment_schedule_id,   -- emporte contract_mensualisations_schedule_idx
  DROP COLUMN incident_code,
  DROP COLUMN incident_at,
  DROP COLUMN incident_notifie_at,
  ADD COLUMN stripe_setup_intent_id text,
  ADD COLUMN stripe_payment_method_id text,
  -- mode Stripe (réel ou essai) de la session : la prise ne prélève que dans le mode actuel de l'organisation
  ADD COLUMN stripe_livemode boolean;
ALTER INDEX majordhome.contract_mensualisations_billing_request_idx RENAME TO contract_mensualisations_session_idx;

ALTER TABLE majordhome.mensualisation_echeances RENAME COLUMN gc_payment_id TO stripe_payment_intent_id;
ALTER TABLE majordhome.mensualisation_echeances
  -- bail : prise par la tâche planifiée (une prise de plus de 30 minutes sans issue se reprend)
  ADD COLUMN prise_at timestamptz,
  ADD COLUMN tentatives integer NOT NULL DEFAULT 0 CHECK (tentatives >= 0),
  -- alertes au bureau (3 jours de retard, plus de 10 jours) : chacune une fois
  ADD COLUMN alerte_retard_at timestamptz,
  ADD COLUMN alerte_blocage_at timestamptz,
  -- alertes au bureau : contrat clos (prélèvement suspendu) ; prélèvement soumis resté sans nouvelle plus de 14 jours
  ADD COLUMN alerte_contrat_clos_at timestamptz,
  ADD COLUMN alerte_soumise_at timestamptz;
ALTER INDEX majordhome.mensualisation_echeances_payment_uniq RENAME TO mensualisation_echeances_payment_intent_uniq;
CREATE INDEX mensualisation_echeances_dues_idx ON majordhome.mensualisation_echeances (date_prevue)
  WHERE etat = 'prevue' AND stripe_payment_intent_id IS NULL;

ALTER TABLE majordhome.gocardless_events RENAME TO stripe_events;
ALTER TABLE majordhome.stripe_events RENAME CONSTRAINT gocardless_events_pkey TO stripe_events_pkey;
ALTER TABLE majordhome.stripe_events RENAME CONSTRAINT gocardless_events_org_id_event_id_key TO stripe_events_org_id_event_id_key;
ALTER TABLE majordhome.stripe_events RENAME CONSTRAINT gocardless_events_org_id_fkey TO stripe_events_org_id_fkey;
ALTER TABLE majordhome.stripe_events RENAME CONSTRAINT gocardless_events_mensualisation_id_fkey TO stripe_events_mensualisation_id_fkey;
ALTER TABLE majordhome.stripe_events RENAME CONSTRAINT gocardless_events_event_id_check TO stripe_events_event_id_check;
ALTER INDEX majordhome.gocardless_events_mensualisation_idx RENAME TO stripe_events_mensualisation_idx;
ALTER TRIGGER trg_gocardless_events_updated_at ON majordhome.stripe_events RENAME TO trg_stripe_events_updated_at;
ALTER POLICY gocardless_events_select ON majordhome.stripe_events RENAME TO stripe_events_select;

COMMENT ON TABLE majordhome.contract_mensualisations IS
  'Mensualisation d''un contrat d''entretien pour une année (prélèvements SEPA Stripe). Écrite par les seules RPC mensualisation_* / stripe_apply_event (service_role).';
COMMENT ON TABLE majordhome.mensualisation_echeances IS
  'Échéancier d''une mensualisation : un prélèvement Stripe (PaymentIntent) par ligne. Écrite par les seules RPC (service_role).';
COMMENT ON TABLE majordhome.stripe_events IS
  'Événements Stripe reçus (forme réduite, un par identifiant et par organisation) et leur effet. Écrite par stripe_apply_event (service_role).';

-- Droits : un renommage garde l'ACL de la table (aucune ACL par défaut n'est réappliquée). Rappelés ici pour que
-- l'état final se lise dans cette migration. stripe_events : pas de lecteur côté bureau, pas de GRANT à authenticated.
REVOKE ALL ON majordhome.contract_mensualisations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON majordhome.mensualisation_echeances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON majordhome.stripe_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.contract_mensualisations TO authenticated;
GRANT SELECT ON majordhome.mensualisation_echeances TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.contract_mensualisations TO service_role;
GRANT SELECT, INSERT, UPDATE ON majordhome.mensualisation_echeances TO service_role;
GRANT SELECT, INSERT, UPDATE ON majordhome.stripe_events TO service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.contract_mensualisations FROM baikal_reader;
    REVOKE ALL ON majordhome.mensualisation_echeances FROM baikal_reader;
    REVOKE ALL ON majordhome.stripe_events FROM baikal_reader;
  END IF;
END $$;

-- ── Vues de lecture (security_invoker : la RLS de la table s'applique) ──────
-- Sans accord_ip ni accord_navigateur (table seulement), sans stripe_session_url (adresse de la session du client :
-- l'edge la lit par mensualisation_contexte, personne par la vue).
CREATE VIEW public.majordhome_contract_mensualisations WITH (security_invoker = true) AS
  SELECT id, org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement,
         accord_nom, accord_at, accord_email, accord_empreinte, accord_texte,
         stripe_customer_id, stripe_session_id, stripe_session_expires_at, stripe_setup_intent_id, stripe_payment_method_id,
         stripe_mandate_id, stripe_livemode, confirmation_sent_at,
         resiliee_at, resiliee_par, resiliation_motif, created_at, updated_at
    FROM majordhome.contract_mensualisations;

CREATE VIEW public.majordhome_mensualisation_echeances WITH (security_invoker = true) AS
  SELECT id, org_id, mensualisation_id, rang, date_prevue, montant_centimes, stripe_payment_intent_id, etat,
         prise_at, tentatives, alerte_retard_at, alerte_blocage_at, dernier_evenement_at, derniere_cause, created_at, updated_at
    FROM majordhome.mensualisation_echeances;

REVOKE ALL ON public.majordhome_contract_mensualisations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.majordhome_mensualisation_echeances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_contract_mensualisations TO authenticated, service_role;
GRANT SELECT ON public.majordhome_mensualisation_echeances TO authenticated, service_role;

-- ───────────────────────── RPC (service_role seul) ─────────────────────────

-- Accord du client : même corps que 20261217_1, sur les colonnes Stripe. Une attente de mandat dont la session a
-- expiré (ou, sans session, accordée il y a plus d'une heure) passe abandonnee ; la reprise rend session_url.
-- Une mensualisation résiliée la même année ferme l'accord (deja_resiliee), comme une terminée (deja_mensualise).
CREATE OR REPLACE FUNCTION public.mensualisation_accord_enregistrer(p_contract_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_contrat   majordhome.contracts%ROWTYPE;
  v_vivante   majordhome.contract_mensualisations%ROWTYPE;
  v_annee     int;
  v_montant   int;
  v_nb        int;
  v_jour      int;
  v_nom       text;
  v_empreinte text;
  v_texte     text;
  v_id        uuid;
BEGIN
  IF p_contract_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  BEGIN
    v_annee   := (p_payload ->> 'annee')::int;
    v_montant := (p_payload ->> 'montant_annuel_centimes')::int;
    v_nb      := (p_payload ->> 'nb_echeances')::int;
    v_jour    := (p_payload ->> 'jour_prelevement')::int;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END;
  v_nom       := NULLIF(btrim(p_payload ->> 'nom'), '');
  v_empreinte := p_payload ->> 'empreinte';
  v_texte     := NULLIF(btrim(p_payload ->> 'texte'), '');
  IF v_nom IS NULL OR char_length(v_nom) > 120 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'nom_requis');
  END IF;
  IF (v_annee BETWEEN 2000 AND 2100) IS NOT TRUE OR (v_montant > 0) IS NOT TRUE OR (v_nb BETWEEN 1 AND 12) IS NOT TRUE
     OR (v_jour BETWEEN 1 AND 28) IS NOT TRUE OR (v_montant >= v_nb) IS NOT TRUE
     OR (v_empreinte ~ '^[0-9a-f]{64}$') IS NOT TRUE OR v_texte IS NULL OR char_length(v_texte) > 5000 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_contract_id::text));

  SELECT * INTO v_contrat FROM majordhome.contracts WHERE id = p_contract_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'contrat_inconnu');
  END IF;

  UPDATE majordhome.contract_mensualisations
     SET etat = 'abandonnee'
   WHERE contract_id = p_contract_id AND annee = v_annee AND etat = 'en_attente_mandat'
     AND (stripe_session_expires_at < now() OR (stripe_session_expires_at IS NULL AND accord_at < now() - interval '1 hour'));

  SELECT * INTO v_vivante FROM majordhome.contract_mensualisations
   WHERE contract_id = p_contract_id AND annee = v_annee AND etat IN ('en_attente_mandat', 'active', 'en_defaut')
   FOR UPDATE;
  IF FOUND AND v_vivante.etat IN ('active', 'en_defaut') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_mensualise');
  END IF;
  -- L'année déjà entièrement payée par prélèvements : pas de seconde adhésion.
  IF EXISTS (SELECT 1 FROM majordhome.contract_mensualisations
              WHERE contract_id = p_contract_id AND annee = v_annee AND etat = 'terminee') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_mensualise');
  END IF;
  -- Résiliée dans l'année : pas de nouvelle adhésion au montant annuel complet (les mois déjà payés seraient
  -- reprélevés). Une reprise « sur le solde dû » est de la tranche 2 (C11).
  IF EXISTS (SELECT 1 FROM majordhome.contract_mensualisations
              WHERE contract_id = p_contract_id AND annee = v_annee AND etat = 'resiliee') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_resiliee');
  END IF;

  IF (v_contrat.status = 'active') IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'contrat_inactif');
  END IF;
  IF (round(v_contrat.amount * 100)::bigint = v_montant) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'offre_modifiee');
  END IF;

  IF v_vivante.id IS NOT NULL THEN
    IF v_vivante.accord_empreinte = v_empreinte THEN
      RETURN jsonb_build_object('ok', true, 'id', v_vivante.id, 'reprise', true, 'session_url', v_vivante.stripe_session_url);
    END IF;
    UPDATE majordhome.contract_mensualisations SET etat = 'abandonnee' WHERE id = v_vivante.id;
  END IF;

  INSERT INTO majordhome.contract_mensualisations
    (org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement,
     accord_nom, accord_at, accord_ip, accord_navigateur, accord_email, accord_empreinte, accord_texte)
  VALUES
    (v_contrat.org_id, v_contrat.id, v_contrat.client_id, v_annee, 'en_attente_mandat', v_montant, v_nb, v_jour,
     v_nom, now(), left(NULLIF(btrim(p_payload ->> 'ip'), ''), 45), left(NULLIF(btrim(p_payload ->> 'navigateur'), ''), 300),
     left(NULLIF(btrim(p_payload ->> 'email'), ''), 320), v_empreinte, v_texte)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'reprise', false);
END;
$$;

-- Session Checkout (mode setup) d'une ligne en attente de mandat. `p_payload` =
-- { customer_id, session_id, session_url, session_expires_at, livemode }. Rejouable avec la même session ; une autre
-- session que celle déjà liée est refusée (deja_liee).
CREATE FUNCTION public.mensualisation_lier_session(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne   majordhome.contract_mensualisations%ROWTYPE;
  v_client  text;
  v_session text;
  v_url     text;
  v_exp     timestamptz;
  v_live    boolean;
BEGIN
  IF p_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR jsonb_typeof(p_payload -> 'livemode') IS DISTINCT FROM 'boolean' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  v_live    := (p_payload -> 'livemode')::boolean;
  v_client  := NULLIF(btrim(p_payload ->> 'customer_id'), '');
  v_session := NULLIF(btrim(p_payload ->> 'session_id'), '');
  v_url     := NULLIF(btrim(p_payload ->> 'session_url'), '');
  BEGIN
    v_exp := (p_payload ->> 'session_expires_at')::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END;
  IF v_client IS NULL OR char_length(v_client) > 255 OR v_session IS NULL OR char_length(v_session) > 255
     OR (v_url LIKE 'https://%') IS NOT TRUE OR char_length(v_url) > 1000 OR v_exp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  SELECT * INTO v_ligne FROM majordhome.contract_mensualisations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'mensualisation_inconnue');
  END IF;
  IF v_ligne.etat <> 'en_attente_mandat' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'etat_invalide', 'etat', v_ligne.etat);
  END IF;
  IF v_ligne.stripe_session_id IS NOT NULL AND v_ligne.stripe_session_id <> v_session THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_liee');
  END IF;

  UPDATE majordhome.contract_mensualisations
     SET stripe_customer_id = v_client, stripe_session_id = v_session, stripe_session_url = v_url,
         stripe_session_expires_at = v_exp, stripe_livemode = v_live
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Mandat signé (session finalisée) : écrit l'échéancier définitif et passe la mensualisation active. `p_payload` =
-- { customer_id, setup_intent_id, payment_method_id, mandate_id, echeances: [{ rang, date, montant_centimes }] }.
-- Idempotente : déjà active, en défaut ou terminée ⇒ { deja: true } sans rien écrire (le retour de la page et le
-- webhook peuvent arriver tous deux). Le client Stripe doit être celui de la session liée (client_different sinon) ;
-- un setup intent déjà noté n'est jamais remplacé (setup_intent_deja_pose).
-- Exige Σ montants = montant annuel, rangs 1..N avec N = nb_echeances, dates dans l'année, strictement croissantes.
CREATE OR REPLACE FUNCTION public.mensualisation_activer(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne    majordhome.contract_mensualisations%ROWTYPE;
  v_client   text;
  v_si       text;
  v_pm       text;
  v_mandat   text;
  v_nb       int;
  v_distinct int;
  v_somme    bigint;
  v_min      int;
  v_max      int;
  v_valides  boolean;
  v_ordre    boolean;
BEGIN
  IF p_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  SELECT * INTO v_ligne FROM majordhome.contract_mensualisations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'mensualisation_inconnue');
  END IF;
  IF v_ligne.etat IN ('active', 'en_defaut', 'terminee') THEN
    RETURN jsonb_build_object('ok', true, 'deja', true, 'confirmation_envoyee', v_ligne.confirmation_sent_at IS NOT NULL);
  END IF;
  IF v_ligne.etat <> 'en_attente_mandat' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'etat_invalide', 'etat', v_ligne.etat);
  END IF;

  v_client := NULLIF(btrim(p_payload ->> 'customer_id'), '');
  v_si     := NULLIF(btrim(p_payload ->> 'setup_intent_id'), '');
  v_pm     := NULLIF(btrim(p_payload ->> 'payment_method_id'), '');
  v_mandat := NULLIF(btrim(p_payload ->> 'mandate_id'), '');
  IF v_client IS NULL OR char_length(v_client) > 255 OR v_si IS NULL OR char_length(v_si) > 255
     OR v_pm IS NULL OR char_length(v_pm) > 255 OR v_mandat IS NULL OR char_length(v_mandat) > 255
     OR jsonb_typeof(p_payload -> 'echeances') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  IF v_ligne.stripe_customer_id IS DISTINCT FROM v_client THEN
    RETURN jsonb_build_object('ok', false, 'code', 'client_different');
  END IF;
  -- Un setup intent déjà noté (mensualisation_noter) n'est jamais remplacé.
  IF v_ligne.stripe_setup_intent_id IS NOT NULL AND v_ligne.stripe_setup_intent_id <> v_si THEN
    RETURN jsonb_build_object('ok', false, 'code', 'setup_intent_deja_pose');
  END IF;

  BEGIN
    SELECT count(*), count(DISTINCT x.rang), sum(x.montant_centimes), min(x.rang), max(x.rang),
           COALESCE(bool_and(x.montant_centimes > 0 AND x."date" IS NOT NULL AND x.rang IS NOT NULL
                             AND extract(year FROM x."date")::int = v_ligne.annee), false)
      INTO v_nb, v_distinct, v_somme, v_min, v_max, v_valides
      FROM jsonb_to_recordset(p_payload -> 'echeances') AS x(rang int, "date" date, montant_centimes int);
    SELECT NOT EXISTS (
      SELECT 1
        FROM jsonb_to_recordset(p_payload -> 'echeances') AS a(rang int, "date" date)
        JOIN jsonb_to_recordset(p_payload -> 'echeances') AS b(rang int, "date" date) ON a.rang < b.rang
       WHERE a."date" >= b."date")
      INTO v_ordre;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END;

  IF (v_nb = v_ligne.nb_echeances AND v_distinct = v_nb AND v_min = 1 AND v_max = v_nb
      AND v_somme = v_ligne.montant_annuel_centimes AND v_valides AND v_ordre) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'echeancier_incoherent');
  END IF;

  INSERT INTO majordhome.mensualisation_echeances (org_id, mensualisation_id, rang, date_prevue, montant_centimes)
  SELECT v_ligne.org_id, v_ligne.id, x.rang, x."date", x.montant_centimes
    FROM jsonb_to_recordset(p_payload -> 'echeances') AS x(rang int, "date" date, montant_centimes int);

  UPDATE majordhome.contract_mensualisations
     SET etat = 'active', stripe_setup_intent_id = COALESCE(stripe_setup_intent_id, v_si), stripe_payment_method_id = v_pm,
         stripe_mandate_id = v_mandat
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'deja', false);
END;
$$;

-- Note un fait sur une mensualisation. `p_patch` n'accepte que :
--   confirmation_sent_at   : la première date reste (e-mail de confirmation envoyé une seule fois) ;
--   stripe_setup_intent_id : posé une fois (même valeur ⇒ sans effet, autre valeur ⇒ setup_intent_deja_pose).
-- Rend { ok }.
CREATE OR REPLACE FUNCTION public.mensualisation_noter(p_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne majordhome.contract_mensualisations%ROWTYPE;
  v_si    text;
  v_envoi timestamptz;
BEGIN
  IF p_id IS NULL OR p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('confirmation_sent_at', 'stripe_setup_intent_id')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  IF p_patch ? 'stripe_setup_intent_id' THEN
    v_si := NULLIF(btrim(p_patch ->> 'stripe_setup_intent_id'), '');
    IF jsonb_typeof(p_patch -> 'stripe_setup_intent_id') IS DISTINCT FROM 'string' OR v_si IS NULL OR char_length(v_si) > 255 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    END IF;
  END IF;
  IF p_patch ? 'confirmation_sent_at' THEN
    BEGIN
      v_envoi := (p_patch ->> 'confirmation_sent_at')::timestamptz;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    END;
    IF v_envoi IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    END IF;
  END IF;

  SELECT * INTO v_ligne FROM majordhome.contract_mensualisations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'mensualisation_inconnue');
  END IF;
  IF v_si IS NOT NULL AND v_ligne.stripe_setup_intent_id IS NOT NULL AND v_ligne.stripe_setup_intent_id <> v_si THEN
    RETURN jsonb_build_object('ok', false, 'code', 'setup_intent_deja_pose');
  END IF;

  -- Rien n'est réécrit (updated_at compris) si rien ne change.
  UPDATE majordhome.contract_mensualisations
     SET stripe_setup_intent_id = COALESCE(stripe_setup_intent_id, v_si),
         confirmation_sent_at = COALESCE(confirmation_sent_at, v_envoi)
   WHERE id = p_id
     AND ((v_si IS NOT NULL AND stripe_setup_intent_id IS NULL) OR (v_envoi IS NOT NULL AND confirmation_sent_at IS NULL));

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Prend UNE échéance à prélever, atomiquement (Review Focus 1 et 3) : `prevue`, sans paiement, due
-- (date_prevue <= p_aujourdhui) depuis p_retard_max_jours au plus — au-delà, elle n'est jamais prélevée toute seule —,
-- d'une mensualisation active ou en défaut dont le mandat Stripe est complet et dont le CONTRAT est actif, d'une
-- organisation où Stripe est activé
-- et dans le mode de la session. Bail : prise_at = now(), tentatives + 1 ; une prise de moins de 30 minutes n'est pas
-- reprise (deux passages en même temps, edge arrêtée en cours de route). p_aujourdhui au plus le jour de Paris + 1. SKIP LOCKED : deux appels simultanés ne
-- prennent jamais la même ligne. p_exclure_orgs : organisations écartées pour ce passage (coupe-circuit de l'edge :
-- Stripe mal réglé ou en panne pour elles) ; NULL ou vide ⇒ aucune. Rend { ok, echeance: null } quand il n'y a rien.
-- Une seule signature : une éventuelle version (date, integer) est supprimée.
DROP FUNCTION IF EXISTS public.mensualisation_echeances_prendre(date, integer);
CREATE FUNCTION public.mensualisation_echeances_prendre(p_aujourdhui date, p_retard_max_jours int, p_exclure_orgs uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- Jamais au-delà du jour de Paris + 1 : un appel avec une date lointaine ne prélève pas des mois d'avance.
  IF p_aujourdhui IS NULL OR (p_retard_max_jours >= 0) IS NOT TRUE
     OR p_aujourdhui > (now() AT TIME ZONE 'Europe/Paris')::date + 1 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  WITH cible AS (
    SELECT e.id
      FROM majordhome.mensualisation_echeances e
      JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
      JOIN core.organizations o ON o.id = m.org_id
      JOIN majordhome.contracts c ON c.id = m.contract_id
     WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL
       AND e.date_prevue <= p_aujourdhui AND p_aujourdhui - e.date_prevue <= p_retard_max_jours
       -- Contrat clos (cancelled, archived, ou revenu en pending / proposal_sent) : plus rien n'est prélevé (I6) ;
       -- ses échéances remontent « contrat_clos » dans l'alerte au bureau.
       AND c.status = 'active'
       AND (e.prise_at IS NULL OR e.prise_at < now() - interval '30 minutes')
       AND (p_exclure_orgs IS NULL OR (m.org_id = ANY (p_exclure_orgs)) IS NOT TRUE)
       AND m.etat IN ('active', 'en_defaut')
       AND m.stripe_customer_id IS NOT NULL AND m.stripe_payment_method_id IS NOT NULL AND m.stripe_mandate_id IS NOT NULL
       AND (o.settings #>> '{stripe,enabled}') = 'true'
       AND m.stripe_livemode = ((o.settings #>> '{stripe,mode}') = 'live')
     ORDER BY e.date_prevue, e.id
     LIMIT 1
     FOR UPDATE OF e SKIP LOCKED)
  UPDATE majordhome.mensualisation_echeances e
     SET prise_at = now(), tentatives = e.tentatives + 1
    FROM cible WHERE e.id = cible.id
  RETURNING e.id INTO v_id;

  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'echeance', NULL);
  END IF;

  RETURN (
    SELECT jsonb_build_object('ok', true, 'echeance', jsonb_build_object(
             'id', e.id, 'org_id', e.org_id, 'mensualisation_id', e.mensualisation_id, 'contract_id', m.contract_id,
             'contract_number', c.contract_number, 'annee', m.annee, 'rang', e.rang, 'nb_echeances', m.nb_echeances,
             'date_prevue', e.date_prevue, 'montant_centimes', e.montant_centimes, 'tentatives', e.tentatives,
             'stripe_customer_id', m.stripe_customer_id, 'stripe_payment_method_id', m.stripe_payment_method_id,
             'stripe_mandate_id', m.stripe_mandate_id, 'stripe_livemode', m.stripe_livemode,
             'payment_method_configuration', o.settings #>> '{stripe,payment_method_configuration}'))
      FROM majordhome.mensualisation_echeances e
      JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
      JOIN majordhome.contracts c ON c.id = m.contract_id
      JOIN core.organizations o ON o.id = m.org_id
     WHERE e.id = v_id);
END;
$$;

-- Issue d'un prélèvement ou d'une alerte, notée par la tâche planifiée. `p_payload` =
-- { issue: soumise | echouee | panne | alerte_retard | alerte_blocage | alerte_contrat_clos | alerte_soumise,
--   payment_intent_id?, cause? }.
-- Sous verrou (mensualisation puis échéance, même ordre que stripe_apply_event). Un payment_intent_id reçu alors que
-- l'échéance en porte un autre (ou qu'une autre échéance le porte) ⇒ paiement_different, rien n'est écrit.
--   soumise        : payment_intent_id exigé ; prevue ⇒ soumise, paiement posé ;
--   echouee        : paiement posé s'il est donné ; prevue / soumise ⇒ echouee si la transition est permise,
--                    derniere_cause notée, état de la mensualisation recalculé ;
--   panne          : rien n'a été créé chez Stripe : derniere_cause notée, ni l'état ni le bail ne bougent ;
--   alerte_retard / alerte_blocage / alerte_contrat_clos / alerte_soumise : la première date reste.
-- Un état déjà plus avancé (le webhook est passé avant) ⇒ sans_changement, jamais de recul (le paiement est seulement
-- posé s'il manquait). soumise sur une échéance close entre la prise et la note (annulee, rejetee,
-- reglee_hors_prelevement : résiliation, règlement à la main) ⇒ effet echeance_plus_prevue, le paiement est posé (pour être
-- retrouvé), l'état ne bouge pas : l'edge alerte le bureau (un paiement est parti pour une échéance qui ne devait plus
-- l'être). Rend { ok, effet, mensualisation_id, mensualisation_etat }.
CREATE FUNCTION public.mensualisation_echeance_noter(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_issue text;
  v_pi    text;
  v_cause text;
  v_mens  uuid;
  v_e     majordhome.mensualisation_echeances%ROWTYPE;
  v_effet text := 'sans_changement';
BEGIN
  IF p_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  v_issue := p_payload ->> 'issue';
  IF (v_issue IN ('soumise', 'echouee', 'panne', 'alerte_retard', 'alerte_blocage', 'alerte_contrat_clos', 'alerte_soumise')) IS NOT TRUE
     OR jsonb_typeof(p_payload -> 'payment_intent_id') NOT IN ('string', 'null')
     OR jsonb_typeof(p_payload -> 'cause') NOT IN ('string', 'null') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  v_pi    := NULLIF(btrim(p_payload ->> 'payment_intent_id'), '');
  v_cause := left(NULLIF(btrim(p_payload ->> 'cause'), ''), 200);
  IF (char_length(v_pi) > 255) IS TRUE OR (v_issue = 'soumise' AND v_pi IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  SELECT e.mensualisation_id INTO v_mens FROM majordhome.mensualisation_echeances e WHERE e.id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'echeance_inconnue');
  END IF;
  PERFORM 1 FROM majordhome.contract_mensualisations m WHERE m.id = v_mens FOR UPDATE;
  SELECT * INTO v_e FROM majordhome.mensualisation_echeances e WHERE e.id = p_id FOR UPDATE;

  IF v_pi IS NOT NULL AND (v_e.stripe_payment_intent_id IS DISTINCT FROM v_pi)
     AND (v_e.stripe_payment_intent_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances x WHERE x.stripe_payment_intent_id = v_pi)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'paiement_different');
  END IF;

  IF v_issue IN ('soumise', 'echouee') AND v_pi IS NOT NULL AND v_e.stripe_payment_intent_id IS NULL THEN
    UPDATE majordhome.mensualisation_echeances SET stripe_payment_intent_id = v_pi WHERE id = p_id;
  END IF;

  IF v_issue = 'soumise' THEN
    IF v_e.etat = 'prevue' THEN
      UPDATE majordhome.mensualisation_echeances SET etat = 'soumise' WHERE id = p_id;
      v_effet := 'echeance_soumise';
    ELSIF v_e.etat IN ('annulee', 'rejetee', 'reglee_hors_prelevement') THEN
      v_effet := 'echeance_plus_prevue';
    END IF;
  ELSIF v_issue = 'echouee' THEN
    IF v_e.etat IN ('prevue', 'soumise') AND majordhome.mensualisation_transition_permise(v_e.etat, 'echouee') IS TRUE THEN
      UPDATE majordhome.mensualisation_echeances SET etat = 'echouee', derniere_cause = v_cause WHERE id = p_id;
      PERFORM majordhome.mensualisation_recalculer_etat(v_mens);
      v_effet := 'echeance_echouee';
    END IF;
  ELSIF v_issue = 'panne' THEN
    IF v_e.etat = 'prevue' THEN
      UPDATE majordhome.mensualisation_echeances SET derniere_cause = v_cause WHERE id = p_id;
      v_effet := 'panne_notee';
    END IF;
  ELSIF v_issue = 'alerte_retard' THEN
    IF v_e.alerte_retard_at IS NULL THEN
      UPDATE majordhome.mensualisation_echeances SET alerte_retard_at = COALESCE(alerte_retard_at, now()) WHERE id = p_id;
      v_effet := 'alerte_notee';
    END IF;
  ELSIF v_issue = 'alerte_blocage' THEN
    IF v_e.alerte_blocage_at IS NULL THEN
      UPDATE majordhome.mensualisation_echeances SET alerte_blocage_at = COALESCE(alerte_blocage_at, now()) WHERE id = p_id;
      v_effet := 'alerte_notee';
    END IF;
  ELSIF v_issue = 'alerte_contrat_clos' THEN
    IF v_e.alerte_contrat_clos_at IS NULL THEN
      UPDATE majordhome.mensualisation_echeances SET alerte_contrat_clos_at = now() WHERE id = p_id;
      v_effet := 'alerte_notee';
    END IF;
  ELSIF v_issue = 'alerte_soumise' THEN
    IF v_e.alerte_soumise_at IS NULL THEN
      UPDATE majordhome.mensualisation_echeances SET alerte_soumise_at = now() WHERE id = p_id;
      v_effet := 'alerte_notee';
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'effet', v_effet, 'mensualisation_id', v_mens,
    'mensualisation_etat', (SELECT m.etat FROM majordhome.contract_mensualisations m WHERE m.id = v_mens));
END;
$$;

-- Échéances à signaler au bureau (Review Focus 3), chacune une fois (l'edge note l'alerte par
-- mensualisation_echeance_noter, seulement si l'e-mail est parti). Motifs :
--   retard / blocage : `prevue`, sans paiement, d'une mensualisation active ou en défaut, contrat actif, organisation
--     où Stripe est activé, dans le mode de l'organisation (comme la prise). Plus de p_retard_blocage_jours de retard ⇒
--     `blocage` (si alerte_blocage_at est vide) ; sinon, au moins p_retard_alerte_jours ⇒ `retard` (si
--     alerte_retard_at est vide) ;
--   contrat_clos (I6) : mêmes filtres, mais contrat qui n'est plus `active` : échéance due (date_prevue ⩽ jour) que la
--     prise n'emporte plus ⇒ « contrat clos : prélèvement suspendu » (si alerte_contrat_clos_at est vide) ; jamais
--     retard ni blocage pour elle ;
--   soumise_sans_issue (I5) : `soumise` sans événement Stripe depuis plus de 14 jours (jour de Paris du dernier
--     événement, à défaut de la prise), si alerte_soumise_at est vide. Sans filtre d'état, d'interrupteur ni de mode :
--     un prélèvement parti doit toujours finir par avoir une issue connue (webhook cassé, coupé, mauvais secret).
-- retard_jours : jours depuis date_prevue (soumise_sans_issue : depuis le dernier signe de vie).
CREATE FUNCTION public.mensualisation_echeances_a_signaler(p_aujourdhui date, p_retard_alerte_jours int, p_retard_blocage_jours int)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF p_aujourdhui IS NULL OR (p_retard_alerte_jours >= 0) IS NOT TRUE OR (p_retard_blocage_jours >= p_retard_alerte_jours) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  RETURN jsonb_build_object('ok', true, 'echeances', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', x.id, 'org_id', x.org_id, 'motif', x.motif, 'retard_jours', x.retard, 'rang', x.rang,
             'nb_echeances', x.nb_echeances, 'date_prevue', x.date_prevue, 'montant_centimes', x.montant_centimes,
             'contract_number', x.contract_number, 'client_nom', x.client_nom, 'tentatives', x.tentatives,
             'derniere_cause', x.derniere_cause)
           ORDER BY x.date_prevue, x.id)
      FROM (
        SELECT e.id, e.org_id, e.rang, e.date_prevue, e.montant_centimes, e.tentatives, e.derniere_cause,
               m.nb_echeances, c.contract_number,
               NULLIF(btrim(concat_ws(' ', cl.first_name, cl.last_name)), '') AS client_nom,
               p_aujourdhui - e.date_prevue AS retard,
               CASE
                 WHEN c.status IS DISTINCT FROM 'active' THEN
                   CASE WHEN e.date_prevue <= p_aujourdhui AND e.alerte_contrat_clos_at IS NULL THEN 'contrat_clos' END
                 WHEN p_aujourdhui - e.date_prevue > p_retard_blocage_jours THEN
                   CASE WHEN e.alerte_blocage_at IS NULL THEN 'blocage' END
                 WHEN p_aujourdhui - e.date_prevue >= p_retard_alerte_jours THEN
                   CASE WHEN e.alerte_retard_at IS NULL THEN 'retard' END
               END AS motif
          FROM majordhome.mensualisation_echeances e
          JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
          JOIN core.organizations o ON o.id = m.org_id
          JOIN majordhome.contracts c ON c.id = m.contract_id
          LEFT JOIN majordhome.clients cl ON cl.id = m.client_id
         WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL
           AND m.etat IN ('active', 'en_defaut')
           AND (o.settings #>> '{stripe,enabled}') = 'true'
           AND m.stripe_livemode = ((o.settings #>> '{stripe,mode}') = 'live')
        UNION ALL
        SELECT e.id, e.org_id, e.rang, e.date_prevue, e.montant_centimes, e.tentatives, e.derniere_cause,
               m.nb_echeances, c.contract_number,
               NULLIF(btrim(concat_ws(' ', cl.first_name, cl.last_name)), '') AS client_nom,
               p_aujourdhui - (COALESCE(e.dernier_evenement_at, e.prise_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date AS retard,
               'soumise_sans_issue' AS motif
          FROM majordhome.mensualisation_echeances e
          JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
          JOIN majordhome.contracts c ON c.id = m.contract_id
          LEFT JOIN majordhome.clients cl ON cl.id = m.client_id
         WHERE e.etat = 'soumise' AND e.alerte_soumise_at IS NULL
           AND p_aujourdhui - (COALESCE(e.dernier_evenement_at, e.prise_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date > 14) x
     WHERE x.motif IS NOT NULL), '[]'::jsonb));
END;
$$;

-- Applique un événement Stripe reçu par le point de réception de l'organisation `p_org_id` (l'edge l'a dérivée de
-- l'adresse, jamais du contenu). `p_event` = evenementReduit (la seule forme consignée) ; `p_effet` = effetEvenement
-- (module pur), auquel la base ne fait pas confiance : un couple cible / état hors liste est consigné sans effet
-- (effet_invalide). Consigne l'événement une fois par (org, event_id) : rejoué ⇒ { nouveau: false } avec l'effet et
-- la mensualisation déjà consignés, rien n'est réappliqué. Tout se cherche DANS p_org_id (Review Focus 2), et parmi
-- les lignes du mode de l'événement (p_event.livemode = stripe_livemode de la ligne) : une ligne réelle reçoit ses
-- événements réels même si l'organisation est repassée en essai, et inversement ; sinon ⇒ etranger.
--   echeance (soumise, confirmee, echouee, annulee, rejetee) : l'échéance du paiement payment_intent_id, à défaut
--       celle d'id echeance_id (paiement posé si elle n'en a pas ; un autre ⇒ paiement_different) ; introuvable ⇒
--       etranger ; même état ⇒ sans_changement ; événement plus ancien que dernier_evenement_at (ou sans date alors
--       qu'elle est renseignée) ⇒ transition_refusee ;
--       transition permise ⇒ état, dernier_evenement_at = created, derniere_cause (gardée si l'événement n'en porte pas),
--       état de la mensualisation recalculé ; sinon transition_refusee ;
--   mensualisation resiliee (mandate_id) : active / en défaut ⇒ résiliée (motif « mandat »), échéances prévues
--       annulées (une soumise suit ses propres événements) ;
--   mensualisation abandonnee (mensualisation_id + session_id) : en attente de mandat ⇒ abandonnée ;
--   finaliser (mensualisation_id + session_id) : consigné, la mensualisation est rendue (l'edge finalise) ;
--   aucun ⇒ etranger. Ligne trouvée sans changement ⇒ sans_changement.
CREATE FUNCTION public.stripe_apply_event(p_org_id uuid, p_event jsonb, p_effet jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_event_id  text;
  v_type      text;
  v_action    text;
  v_ressource text;
  v_ligne_id  uuid;
  v_cible     text;
  v_etat      text;
  v_pi        text;
  v_mandat    text;
  v_session   text;
  v_cause     text;
  v_ech_id    uuid;
  v_mens_id   uuid;
  v_quand     timestamptz;
  v_effet     text;
  v_mens      uuid;
  v_e_id      uuid;
  v_e_etat    text;
  v_e_pi      text;
  v_e_mens    uuid;
  v_e_dernier timestamptz;
  v_m         record;
  v_m_etat    text;
  v_change    boolean := false;
  v_live      boolean;
BEGIN
  IF p_org_id IS NULL OR p_event IS NULL OR jsonb_typeof(p_event) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  v_event_id := NULLIF(btrim(p_event ->> 'id'), '');
  IF v_event_id IS NULL OR char_length(v_event_id) > 100 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'organisation_inconnue');
  END IF;

  -- payment_intent.succeeded → payment_intent / succeeded ; charge.dispute.created → charge.dispute / created
  v_type := left(NULLIF(btrim(p_event ->> 'type'), ''), 100);
  IF strpos(v_type, '.') > 0 THEN
    v_action    := substring(v_type FROM '([^.]*)$');
    v_ressource := left(v_type, char_length(v_type) - char_length(v_action) - 1);
  ELSE
    v_ressource := v_type;
  END IF;

  INSERT INTO majordhome.stripe_events (org_id, event_id, resource_type, action, payload)
  VALUES (p_org_id, v_event_id, v_ressource, v_action, p_event)
  ON CONFLICT (org_id, event_id) DO NOTHING
  RETURNING id INTO v_ligne_id;
  IF v_ligne_id IS NULL THEN
    -- Rejeu (Stripe redélivre si l'edge a répondu 500 après ce commit) : l'effet déjà décidé est rendu, pour que l'edge
    -- refasse ce qui se fait hors de la base (finaliser, avis au bureau). Rien n'est réappliqué.
    RETURN (SELECT jsonb_build_object('ok', true, 'nouveau', false, 'effet', s.effet, 'mensualisation_id', s.mensualisation_id)
              FROM majordhome.stripe_events s WHERE s.org_id = p_org_id AND s.event_id = v_event_id);
  END IF;

  -- Date de l'événement chez Stripe ; absente ou illisible ⇒ NULL (dernier_evenement_at n'est alors pas touché : il ne
  -- porte que des dates Stripe, comparées pour écarter un événement en retard).
  BEGIN
    v_quand := to_timestamp((p_event ->> 'created')::double precision);
  EXCEPTION WHEN others THEN
    v_quand := NULL;
  END;
  -- Mode de l'événement (I1) : il s'applique à une ligne du MÊME mode (stripe_livemode de la ligne), jamais selon le
  -- mode actuel de l'organisation. Absent ou illisible ⇒ NULL : aucune ligne ne correspond (étranger).
  IF jsonb_typeof(p_event -> 'livemode') = 'boolean' THEN
    v_live := (p_event -> 'livemode')::boolean;
  END IF;

  IF p_effet IS NOT NULL AND jsonb_typeof(p_effet) = 'object' THEN
    v_cible   := p_effet ->> 'cible';
    v_etat    := p_effet ->> 'etat';
    v_pi      := left(NULLIF(btrim(p_effet ->> 'payment_intent_id'), ''), 255);
    v_mandat  := NULLIF(btrim(p_effet ->> 'mandate_id'), '');
    v_session := NULLIF(btrim(p_effet ->> 'session_id'), '');
    v_cause   := left(NULLIF(btrim(p_effet ->> 'cause'), ''), 200);
    IF (p_effet ->> 'echeance_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_ech_id := (p_effet ->> 'echeance_id')::uuid;
    END IF;
    IF (p_effet ->> 'mensualisation_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_mens_id := (p_effet ->> 'mensualisation_id')::uuid;
    END IF;
  END IF;

  IF (v_cible = 'echeance' AND v_etat IN ('soumise', 'confirmee', 'echouee', 'annulee', 'rejetee')) IS TRUE THEN
    IF v_pi IS NOT NULL THEN
      SELECT e.id, e.etat, e.stripe_payment_intent_id, e.mensualisation_id, e.dernier_evenement_at
        INTO v_e_id, v_e_etat, v_e_pi, v_e_mens, v_e_dernier
        FROM majordhome.mensualisation_echeances e
        JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
       WHERE e.stripe_payment_intent_id = v_pi AND e.org_id = p_org_id AND m.org_id = p_org_id AND m.stripe_livemode = v_live
       FOR UPDATE OF m, e;
    END IF;
    IF v_e_id IS NULL AND v_ech_id IS NOT NULL THEN
      SELECT e.id, e.etat, e.stripe_payment_intent_id, e.mensualisation_id, e.dernier_evenement_at
        INTO v_e_id, v_e_etat, v_e_pi, v_e_mens, v_e_dernier
        FROM majordhome.mensualisation_echeances e
        JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
       WHERE e.id = v_ech_id AND e.org_id = p_org_id AND m.org_id = p_org_id AND m.stripe_livemode = v_live
       FOR UPDATE OF m, e;
      IF v_e_id IS NOT NULL THEN
        IF v_e_pi IS NOT NULL OR (v_pi IS NOT NULL AND EXISTS (
             SELECT 1 FROM majordhome.mensualisation_echeances x WHERE x.stripe_payment_intent_id = v_pi)) THEN
          -- L'échéance porte un autre paiement (ou ce paiement est déjà celui d'une autre) : jamais remplacé.
          v_effet := 'paiement_different';
          v_mens  := v_e_mens;
        ELSIF v_pi IS NOT NULL THEN
          UPDATE majordhome.mensualisation_echeances SET stripe_payment_intent_id = v_pi WHERE id = v_e_id;
        END IF;
      END IF;
    END IF;

    IF v_effet IS NULL THEN
      IF v_e_id IS NULL THEN
        v_effet := 'etranger';
      ELSE
        v_mens := v_e_mens;
        IF v_e_etat = v_etat THEN
          -- Même état reçu deux fois (processing après soumise par la tâche, etc.)
          v_effet := 'sans_changement';
        ELSIF v_e_dernier IS NOT NULL AND (v_quand IS NULL OR v_quand < v_e_dernier) THEN
          -- Événement plus ancien que le dernier appliqué (Stripe ne garantit pas l'ordre), ou sans date lisible alors
          -- qu'une date est déjà notée : ignoré
          v_effet := 'transition_refusee';
        ELSIF majordhome.mensualisation_transition_permise(v_e_etat, v_etat) IS TRUE THEN
          UPDATE majordhome.mensualisation_echeances
             SET etat = v_etat, dernier_evenement_at = COALESCE(v_quand, dernier_evenement_at),
                 derniere_cause = COALESCE(v_cause, derniere_cause)
           WHERE id = v_e_id;
          PERFORM majordhome.mensualisation_recalculer_etat(v_mens);
          v_effet := 'echeance_' || v_etat;
        ELSE
          v_effet := 'transition_refusee';
        END IF;
      END IF;
    END IF;

  ELSIF (v_cible = 'mensualisation' AND v_etat = 'resiliee') IS TRUE THEN
    IF v_mandat IS NOT NULL THEN
      FOR v_m IN
        SELECT m.id, m.etat FROM majordhome.contract_mensualisations m
         WHERE m.org_id = p_org_id AND m.stripe_mandate_id = v_mandat AND m.stripe_livemode = v_live
         ORDER BY m.created_at, m.id
         FOR UPDATE
      LOOP
        v_mens := COALESCE(v_mens, v_m.id);
        IF v_m.etat IN ('active', 'en_defaut') THEN
          UPDATE majordhome.contract_mensualisations
             SET etat = 'resiliee', resiliee_at = now(), resiliation_motif = 'mandat'
           WHERE id = v_m.id;
          UPDATE majordhome.mensualisation_echeances
             SET etat = 'annulee', dernier_evenement_at = COALESCE(v_quand, dernier_evenement_at)
           WHERE mensualisation_id = v_m.id AND etat = 'prevue';
          v_change := true;
        END IF;
      END LOOP;
    END IF;
    v_effet := CASE WHEN v_mens IS NULL THEN 'etranger' WHEN v_change THEN 'mensualisation_resiliee' ELSE 'sans_changement' END;

  ELSIF (v_cible = 'mensualisation' AND v_etat = 'abandonnee') IS TRUE THEN
    SELECT m.id, m.etat INTO v_mens, v_m_etat FROM majordhome.contract_mensualisations m
     WHERE m.id = v_mens_id AND m.org_id = p_org_id AND m.stripe_session_id = v_session AND m.stripe_livemode = v_live
     FOR UPDATE;
    IF v_mens IS NULL THEN
      v_effet := 'etranger';
    ELSIF v_m_etat = 'en_attente_mandat' THEN
      UPDATE majordhome.contract_mensualisations SET etat = 'abandonnee' WHERE id = v_mens;
      v_effet := 'mensualisation_abandonnee';
    ELSE
      v_effet := 'sans_changement';
    END IF;

  ELSIF (v_cible = 'finaliser' AND v_etat IS NULL) IS TRUE THEN
    SELECT m.id INTO v_mens FROM majordhome.contract_mensualisations m
     WHERE m.id = v_mens_id AND m.org_id = p_org_id AND m.stripe_session_id = v_session AND m.stripe_livemode = v_live;
    v_effet := CASE WHEN v_mens IS NULL THEN 'etranger' ELSE 'finaliser' END;

  ELSIF (v_cible = 'aucun' AND v_etat IS NULL) IS TRUE THEN
    v_effet := 'etranger';

  ELSE
    v_effet := 'effet_invalide';
  END IF;

  UPDATE majordhome.stripe_events SET effet = v_effet, mensualisation_id = v_mens WHERE id = v_ligne_id;

  RETURN jsonb_build_object('ok', true, 'nouveau', true, 'effet', v_effet, 'mensualisation_id', v_mens);
END;
$$;

-- Tout ce que l'edge `mensualisation` lit pour un contrat, en un appel. NULL si le contrat n'existe pas.
-- Année visée : settings.mensualisation.annee (entier), sinon l'année de Paris. `mensualisation` = la vivante de
-- l'année, sinon la dernière terminée ou résiliée de l'année ; jamais l'IP ni le navigateur de l'accord.
-- `stripe_customer_connu` : le client Stripe le plus récent du même client Majord'home dans la même organisation,
-- créé dans le mode actuel (settings.stripe.mode) — « créer ou retrouver » sans droit de recherche sur la clé.
-- `settings` : liste FERMÉE — sous-objets mensualisation et stripe, et les clés que lisent orgBranding /
-- wrapWithSkeleton (_shared/mail.ts → expediteur.js, mailHabillage.js). Jamais le reste des réglages.
CREATE OR REPLACE FUNCTION public.mensualisation_contexte(p_contract_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_contrat  majordhome.contracts%ROWTYPE;
  v_settings jsonb;
  v_annee    int;
  v_brut     jsonb;
  v_mens     majordhome.contract_mensualisations%ROWTYPE;
BEGIN
  SELECT * INTO v_contrat FROM majordhome.contracts WHERE id = p_contract_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(o.settings, '{}'::jsonb) INTO v_settings FROM core.organizations o WHERE o.id = v_contrat.org_id;
  v_settings := COALESCE(v_settings, '{}'::jsonb);

  v_brut := v_settings #> '{mensualisation,annee}';
  IF jsonb_typeof(v_brut) = 'number' AND (v_brut::text::numeric BETWEEN 2000 AND 2100) AND v_brut::text::numeric = trunc(v_brut::text::numeric) THEN
    v_annee := v_brut::text::numeric::int;
  ELSE
    v_annee := extract(year FROM (now() AT TIME ZONE 'Europe/Paris'))::int;
  END IF;

  SELECT * INTO v_mens FROM majordhome.contract_mensualisations m
   WHERE m.contract_id = v_contrat.id AND m.annee = v_annee
   ORDER BY (m.etat IN ('en_attente_mandat', 'active', 'en_defaut')) DESC, m.created_at DESC
   LIMIT 1;
  IF FOUND AND v_mens.etat NOT IN ('en_attente_mandat', 'active', 'en_defaut', 'terminee', 'resiliee') THEN
    v_mens := NULL;
  END IF;

  RETURN jsonb_build_object(
    'annee', v_annee,
    'contrat', jsonb_build_object('id', v_contrat.id, 'org_id', v_contrat.org_id, 'contract_number', v_contrat.contract_number,
                                  'status', v_contrat.status, 'amount', v_contrat.amount, 'client_id', v_contrat.client_id),
    'client', (SELECT jsonb_build_object('first_name', cl.first_name, 'last_name', cl.last_name, 'email', NULLIF(btrim(cl.email), ''))
                 FROM majordhome.clients cl WHERE cl.id = v_contrat.client_id),
    'equipements', COALESCE((
      SELECT jsonb_agg(l.label ORDER BY l.label)
        FROM (SELECT DISTINCT pet.label
                FROM majordhome.contract_equipments ce
                JOIN majordhome.equipments eq ON eq.id = ce.equipment_id
                JOIN majordhome.pricing_equipment_types pet ON pet.id = eq.equipment_type_id
               WHERE ce.contract_id = v_contrat.id AND pet.label IS NOT NULL) l), '[]'::jsonb),
    'entretien_facture_cette_annee', EXISTS (
      SELECT 1 FROM majordhome.interventions i
       WHERE i.contract_id = v_contrat.id AND i.intervention_type = 'entretien' AND i.parent_id IS NULL
         AND i.scheduled_date >= make_date(v_annee, 1, 1) AND i.scheduled_date < make_date(v_annee + 1, 1, 1)
         AND (i.invoice_id IS NOT NULL OR i.invoiced_at IS NOT NULL)),
    'mensualisation_vivante', COALESCE(v_mens.etat IN ('en_attente_mandat', 'active', 'en_defaut'), false),
    'stripe_customer_connu', (
      SELECT m.stripe_customer_id FROM majordhome.contract_mensualisations m
       WHERE m.org_id = v_contrat.org_id AND m.client_id = v_contrat.client_id AND m.stripe_customer_id IS NOT NULL
         AND m.stripe_livemode = ((v_settings #>> '{stripe,mode}') = 'live')
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 1),
    'mensualisation', CASE WHEN v_mens.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_mens.id, 'etat', v_mens.etat, 'annee', v_mens.annee, 'montant_annuel_centimes', v_mens.montant_annuel_centimes,
      'nb_echeances', v_mens.nb_echeances, 'jour_prelevement', v_mens.jour_prelevement, 'accord_nom', v_mens.accord_nom,
      'accord_at', v_mens.accord_at, 'accord_email', v_mens.accord_email, 'accord_empreinte', v_mens.accord_empreinte,
      'stripe_customer_id', v_mens.stripe_customer_id, 'stripe_session_id', v_mens.stripe_session_id,
      'stripe_session_url', v_mens.stripe_session_url, 'stripe_session_expires_at', v_mens.stripe_session_expires_at,
      'stripe_setup_intent_id', v_mens.stripe_setup_intent_id, 'stripe_payment_method_id', v_mens.stripe_payment_method_id,
      'stripe_mandate_id', v_mens.stripe_mandate_id, 'stripe_livemode', v_mens.stripe_livemode,
      'confirmation_sent_at', v_mens.confirmation_sent_at,
      'resiliee_at', v_mens.resiliee_at, 'resiliation_motif', v_mens.resiliation_motif, 'created_at', v_mens.created_at,
      'echeances', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('rang', e.rang, 'date_prevue', e.date_prevue, 'montant_centimes', e.montant_centimes,
                                            'etat', e.etat, 'stripe_payment_intent_id', e.stripe_payment_intent_id,
                                            'dernier_evenement_at', e.dernier_evenement_at)
                         ORDER BY e.rang)
          FROM majordhome.mensualisation_echeances e WHERE e.mensualisation_id = v_mens.id), '[]'::jsonb)) END,
    'settings', (
      SELECT COALESCE(jsonb_object_agg(k, v_settings -> k), '{}'::jsonb)
        FROM unnest(ARRAY['mensualisation', 'stripe',
                          -- orgBranding / wrapWithSkeleton (_shared/mail.ts, expediteur.js, mailHabillage.js)
                          'brand_name', 'from_name', 'from_email', 'reply_to', 'resend', 'phone', 'address', 'postal_code',
                          'city', 'website_url', 'accent_color', 'secondary_color', 'email_tagline', 'logo_url',
                          'email_habillage', 'email_skeleton_html', 'rge_certifications']) AS k
       WHERE v_settings ? k)
  );
END;
$$;

-- Charte : PUBLIC est obligatoire dans le REVOKE (sinon anon garde EXECUTE par héritage). Les 9 RPC, réécrites ou
-- nouvelles, sont rappelées ici.
REVOKE ALL ON FUNCTION public.mensualisation_contexte(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_accord_enregistrer(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_lier_session(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_activer(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_noter(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_echeances_prendre(date, integer, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_echeance_noter(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_echeances_a_signaler(date, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_apply_event(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_contexte(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_accord_enregistrer(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_lier_session(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_activer(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_noter(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_echeances_prendre(date, integer, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_echeance_noter(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_echeances_a_signaler(date, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_apply_event(uuid, jsonb, jsonb) TO service_role;

-- ── Tâche planifiée : prélèvement des échéances et alertes ──────────────────
-- Sur le modèle de 20261113_2 (même projet, MDH_CRON_SECRET lu au coffre). Toutes les 10 minutes de 5 h à 7 h 50
-- (UTC), du lundi au vendredi ; l'edge décide du jour ouvré (fériés) et prend les échéances une à une. La commande
-- n'appelle l'edge QUE s'il existe une échéance prévue, sans paiement, due au jour de Paris et pas encore signalée
-- bloquée, d'une mensualisation active ou en défaut, Stripe activé, dans le mode de l'organisation (mêmes filtres que
-- la prise et les alertes ; index partiel mensualisation_echeances_dues_idx). timeout_milliseconds 150000 : budget de l'edge + marge.
-- Elle appelle aussi l'edge pour une échéance due d'un contrat clos pas encore signalée (I6), ou une échéance soumise
-- sans nouvelle depuis plus de 14 jours pas encore signalée (I5), pour que l'alerte au bureau parte.
-- La tâche s'exécute sous le rôle qui l'a planifiée (postgres), propriétaire de la table : aucun GRANT ajouté.
-- Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'mensualisation-echeances';
DO $$ BEGIN
  PERFORM cron.unschedule('mensualisation-echeances');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule('mensualisation-echeances', '*/10 5-7 * * 1-5', $$
    SELECT net.http_post(
      url := 'https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/mensualisation-echeances',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret' LIMIT 1)),
      body := '{}'::jsonb, timeout_milliseconds := 150000)
    WHERE EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances e
                   JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
                   JOIN core.organizations o ON o.id = m.org_id
                   JOIN majordhome.contracts c ON c.id = m.contract_id
                   WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL
                     AND e.date_prevue <= (now() AT TIME ZONE 'Europe/Paris')::date
                     AND ((c.status = 'active' AND e.alerte_blocage_at IS NULL)
                          OR (c.status <> 'active' AND e.alerte_contrat_clos_at IS NULL))
                     AND m.etat IN ('active', 'en_defaut')
                     AND (o.settings #>> '{stripe,enabled}') = 'true'
                     AND m.stripe_livemode = ((o.settings #>> '{stripe,mode}') = 'live'))
       OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances e
                   WHERE e.etat = 'soumise' AND e.alerte_soumise_at IS NULL
                     AND (now() AT TIME ZONE 'Europe/Paris')::date
                         - (COALESCE(e.dernier_evenement_at, e.prise_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date > 14);
$$);
