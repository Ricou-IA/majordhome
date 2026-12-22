-- 20270101_1_abonnements.sql
-- ============================================================================
-- Fin du mois offert et abonnement à Arpet.
-- Conception : docs/superpowers/specs/2026-12-22-fin-essai-abonnement-design.md
--
--   * majordhome.abonnement_reglages    une ligne : en_service_le. VIDE = rien ne se ferme, aucun e-mail.
--   * majordhome.abonnements            une ligne par entreprise (identifiants Stripe, état, prolongation).
--   * majordhome.abonnement_evenements  journal : événements Stripe reçus, prolongations.
--   * majordhome.abonnement_envois      un rappel ne part qu'une fois.
--   * public.abonnement_etat(org)       SEULE règle d'accès ; l'écran l'affiche, ne la recalcule pas.
--
-- Aucun membre n'écrit ici : tout passe par des fonctions réservées à service_role. Rejouable.
-- Harnais : scripts/migration-rehearsal/assert-abonnements.sql.
-- Mettre en service (quand le paiement réel est vérifié) :
--   UPDATE majordhome.abonnement_reglages SET en_service_le = (now() AT TIME ZONE 'Europe/Paris')::date;
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.abonnement_reglages (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  en_service_le date
);
INSERT INTO majordhome.abonnement_reglages (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS majordhome.abonnements (
  core_org_id             uuid PRIMARY KEY REFERENCES core.organizations(id) ON DELETE CASCADE,
  essai_prolonge_jusqu_au date,
  stripe_customer_id      text UNIQUE,
  stripe_subscription_id  text UNIQUE,
  statut                  text,
  periode_fin             timestamptz,
  resiliation_prevue      boolean NOT NULL DEFAULT false,
  premier_refus_le        timestamptz,
  lu_le                   timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN majordhome.abonnements.lu_le IS
  'Heure à laquelle le webhook a commencé à relire l''abonnement chez Stripe : une lecture plus ancienne ne remplace jamais une plus récente.';

CREATE TABLE IF NOT EXISTS majordhome.abonnement_evenements (
  id          text PRIMARY KEY,
  core_org_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  type        text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  recu_le     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS abonnement_evenements_org_idx ON majordhome.abonnement_evenements (core_org_id, recu_le DESC);

CREATE TABLE IF NOT EXISTS majordhome.abonnement_envois (
  core_org_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('essai_j7', 'essai_veille', 'paiement_refuse')),
  jour_vise   date NOT NULL,
  reserve_le  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (core_org_id, type, jour_vise)
);

ALTER TABLE majordhome.abonnement_reglages   ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.abonnements           ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.abonnement_evenements ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.abonnement_envois     ENABLE ROW LEVEL SECURITY;
-- Aucune policy : aucun compte connecté ne lit ni n'écrit ces tables en direct.
REVOKE ALL ON majordhome.abonnement_reglages, majordhome.abonnements, majordhome.abonnement_evenements, majordhome.abonnement_envois
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. La règle d'accès
-- ---------------------------------------------------------------------------
-- Dans l'ordre : entreprise de test ; abonnement vivant ; abonnement résilié ; cliente hors Stripe ; essai ;
-- information manquante ⇒ ouvert (on ne ferme jamais sur un doute).
CREATE OR REPLACE FUNCTION majordhome.abonnement_calcul(p_org_id uuid, p_maintenant timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE
  v_jour      date := (p_maintenant AT TIME ZONE 'Europe/Paris')::date;
  v_settings  jsonb;
  v_service   date;
  a           majordhome.abonnements%ROWTYPE;
  v_debut     date;
  v_dernier   date;
  v_fermeture date;
  v_etat      text;
  v_acces     boolean;
BEGIN
  SELECT o.settings INTO v_settings FROM core.organizations o WHERE o.id = p_org_id;
  SELECT r.en_service_le INTO v_service FROM majordhome.abonnement_reglages r;
  SELECT * INTO a FROM majordhome.abonnements x WHERE x.core_org_id = p_org_id;

  -- Dernier jour offert, inclus : même jour du mois suivant. Date illisible ⇒ inconnue.
  IF v_settings->>'statut_commercial' = 'essai' AND v_settings->>'essai_depuis' ~ '^\d{4}-\d{2}-\d{2}$' THEN
    BEGIN
      v_debut := (v_settings->>'essai_depuis')::date;
    EXCEPTION WHEN OTHERS THEN
      v_debut := NULL;
    END;
  END IF;
  IF v_debut IS NOT NULL THEN
    -- GREATEST ignore les NULL. Mise en service : 14 jours au moins pour les essais déjà commencés.
    v_dernier := GREATEST((v_debut + interval '1 month')::date, a.essai_prolonge_jusqu_au, v_service + 14);
  END IF;

  IF v_settings->>'est_test' = 'true' THEN
    v_etat := 'test'; v_acces := true;
  ELSIF a.statut IN ('active', 'trialing') THEN
    v_etat := 'abonne'; v_acces := true;
  ELSIF a.statut IN ('past_due', 'unpaid') THEN
    v_etat := 'paiement_refuse';
    v_fermeture := (a.premier_refus_le AT TIME ZONE 'Europe/Paris')::date + 14;
    v_acces := COALESCE(v_jour < v_fermeture, true);
  ELSIF a.statut = 'canceled' AND (v_jour <= v_dernier) IS NOT TRUE THEN
    v_etat := 'resilie'; v_acces := false;
  ELSIF v_settings->>'statut_commercial' = 'client' THEN
    v_etat := 'client'; v_acces := true;
  ELSIF v_dernier IS NOT NULL THEN
    v_acces := v_jour <= v_dernier;
    v_etat := CASE WHEN v_acces THEN 'essai' ELSE 'termine' END;
  ELSE
    v_etat := 'ouvert'; v_acces := true;
  END IF;

  RETURN jsonb_build_object(
    'etat', v_etat,
    'acces', v_acces OR v_service IS NULL,
    'en_service', v_service IS NOT NULL,
    'dernier_jour', CASE WHEN v_etat IN ('essai', 'termine') THEN v_dernier END,
    'jours_restants', CASE WHEN v_etat = 'essai' THEN v_dernier - v_jour END,
    'prochain_paiement', CASE WHEN v_etat = 'abonne' AND NOT a.resiliation_prevue THEN (a.periode_fin AT TIME ZONE 'Europe/Paris')::date END,
    'fin_abonnement', CASE WHEN v_etat = 'abonne' AND a.resiliation_prevue THEN (a.periode_fin AT TIME ZONE 'Europe/Paris')::date END,
    'fermeture_le', v_fermeture,
    'portail', a.stripe_subscription_id IS NOT NULL);
END;
$function$;

-- Lecture par l'écran : membre actif de l'entreprise seulement.
CREATE OR REPLACE FUNCTION public.abonnement_etat(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
BEGIN
  IF (auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1 FROM core.organization_members m
        WHERE m.org_id = p_org_id AND m.user_id = auth.uid() AND m.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  RETURN majordhome.abonnement_calcul(p_org_id, now());
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Serveur : souscription
-- ---------------------------------------------------------------------------
-- Ce que l'edge `abonnement` doit savoir avant d'ouvrir une page de paiement. fin_essai_le : 0 h (Paris) du
-- lendemain du dernier jour offert, tant qu'il court.
CREATE OR REPLACE FUNCTION public.abonnement_dossier(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE
  v_etat jsonb;
  v_nom  text;
BEGIN
  SELECT COALESCE(NULLIF(btrim(o.settings->>'legal_name'), ''), o.name) INTO v_nom
  FROM core.organizations o WHERE o.id = p_org_id AND o.app_id = 'majordhome';
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_etat := majordhome.abonnement_calcul(p_org_id, now());
  RETURN v_etat || (
    SELECT jsonb_build_object(
      'nom', v_nom,
      'stripe_customer_id', a.stripe_customer_id,
      'stripe_subscription_id', a.stripe_subscription_id,
      'fin_essai_le', CASE WHEN v_etat->>'etat' = 'essai'
        THEN ((v_etat->>'dernier_jour')::date + 1)::timestamp AT TIME ZONE 'Europe/Paris' END)
    FROM (SELECT 1) u LEFT JOIN majordhome.abonnements a ON a.core_org_id = p_org_id);
END;
$function$;

-- Le client Stripe d'une entreprise se pose une fois : le premier gagne, et c'est lui qui est rendu.
CREATE OR REPLACE FUNCTION public.abonnement_client_poser(p_org_id uuid, p_customer text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE v_retenu text;
BEGIN
  IF (p_customer ~ '^cus_[A-Za-z0-9]+$') IS NOT TRUE THEN
    RAISE EXCEPTION 'client_invalide' USING ERRCODE = '22023';
  END IF;
  INSERT INTO majordhome.abonnements AS a (core_org_id, stripe_customer_id) VALUES (p_org_id, p_customer)
  ON CONFLICT (core_org_id) DO UPDATE
    SET stripe_customer_id = COALESCE(a.stripe_customer_id, EXCLUDED.stripe_customer_id), updated_at = now()
  RETURNING a.stripe_customer_id INTO v_retenu;
  RETURN v_retenu;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Serveur : ce que le webhook enregistre
-- ---------------------------------------------------------------------------
-- p_etat = { abonnement, statut, periode_fin, resiliation_prevue }, relu chez Stripe à partir de p_lu_le.
-- p_paye_le : heure d'un paiement réussi (montant > 0), seul à effacer la date du premier refus.
-- Rend : enregistre | ancien (lecture dépassée) | autre_abonnement | inconnu.
CREATE OR REPLACE FUNCTION public.abonnement_enregistrer(
  p_customer text, p_evenement text, p_type text, p_etat jsonb, p_lu_le timestamptz, p_paye_le timestamptz DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE
  a        majordhome.abonnements%ROWTYPE;
  v_id     text := p_etat->>'abonnement';
  v_statut text := p_etat->>'statut';
  v_issue  text;
  v_refus  timestamptz;
BEGIN
  IF (v_id IS NOT NULL AND v_statut IS NOT NULL AND p_lu_le IS NOT NULL AND p_evenement IS NOT NULL AND p_type IS NOT NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO a FROM majordhome.abonnements x WHERE x.stripe_customer_id = p_customer FOR UPDATE;
  IF NOT FOUND THEN RETURN 'inconnu'; END IF;

  v_refus := CASE WHEN p_paye_le > a.premier_refus_le THEN NULL ELSE a.premier_refus_le END;

  IF a.stripe_subscription_id IS NOT NULL AND a.stripe_subscription_id <> v_id
     AND (a.statut IN ('active', 'trialing', 'past_due', 'unpaid') OR v_statut IN ('canceled', 'incomplete', 'incomplete_expired')) THEN
    -- Le premier abonnement vivant est gardé ; un ancien abonnement mort ne revient pas.
    v_issue := 'autre_abonnement';
  ELSIF a.lu_le > p_lu_le THEN
    v_issue := 'ancien';
    UPDATE majordhome.abonnements SET premier_refus_le = v_refus, updated_at = now() WHERE core_org_id = a.core_org_id;
  ELSE
    v_issue := 'enregistre';
    UPDATE majordhome.abonnements SET
      stripe_subscription_id = v_id,
      statut = v_statut,
      periode_fin = (p_etat->>'periode_fin')::timestamptz,
      resiliation_prevue = COALESCE((p_etat->>'resiliation_prevue')::boolean, false),
      premier_refus_le = CASE WHEN v_statut IN ('past_due', 'unpaid') THEN COALESCE(v_refus, now()) ELSE v_refus END,
      lu_le = p_lu_le,
      updated_at = now()
    WHERE core_org_id = a.core_org_id;
  END IF;

  INSERT INTO majordhome.abonnement_evenements (id, core_org_id, type, detail)
  VALUES (p_evenement, a.core_org_id, p_type, jsonb_build_object('issue', v_issue) || p_etat)
  ON CONFLICT (id) DO NOTHING;
  RETURN v_issue;
END;
$function$;

-- Prolonger un mois offert, à la demande d'Eric. Journalisé.
CREATE OR REPLACE FUNCTION public.abonnement_prolonger(p_org_id uuid, p_jusqu_au date, p_auteur text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE v_jour date := (now() AT TIME ZONE 'Europe/Paris')::date;
BEGIN
  IF (p_jusqu_au BETWEEN v_jour AND v_jour + 366 AND btrim(p_auteur) <> '') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id AND o.app_id = 'majordhome') THEN
    RAISE EXCEPTION 'entreprise_introuvable' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO majordhome.abonnements (core_org_id, essai_prolonge_jusqu_au) VALUES (p_org_id, p_jusqu_au)
  ON CONFLICT (core_org_id) DO UPDATE SET essai_prolonge_jusqu_au = EXCLUDED.essai_prolonge_jusqu_au, updated_at = now();
  INSERT INTO majordhome.abonnement_evenements (id, core_org_id, type, detail)
  VALUES ('prolongation:' || gen_random_uuid(), p_org_id, 'prolongation', jsonb_build_object('jusqu_au', p_jusqu_au, 'auteur', p_auteur));
  RETURN majordhome.abonnement_calcul(p_org_id, now());
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Serveur : rappels
-- ---------------------------------------------------------------------------
-- Ce qui reste à envoyer aujourd'hui. Un passage manqué se rattrape : J-7 tant qu'il reste 2 jours, la veille
-- jusqu'au dernier jour.
CREATE OR REPLACE FUNCTION majordhome.abonnement_rappels_calcul(p_maintenant timestamptz)
RETURNS TABLE (org_id uuid, type text, jour_vise date, fermeture_le date, destinataires text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
  WITH etats AS (
    SELECT o.id, majordhome.abonnement_calcul(o.id, p_maintenant) AS e, a.premier_refus_le
    FROM core.organizations o LEFT JOIN majordhome.abonnements a ON a.core_org_id = o.id
    WHERE o.app_id = 'majordhome'
  ), dus AS (
    SELECT id, (e->>'fermeture_le')::date AS fermeture,
      CASE WHEN e->>'etat' = 'essai' AND (e->>'jours_restants')::int BETWEEN 2 AND 7 THEN 'essai_j7'
           WHEN e->>'etat' = 'essai' AND (e->>'jours_restants')::int BETWEEN 0 AND 1 THEN 'essai_veille'
           WHEN e->>'etat' = 'paiement_refuse' AND (e->>'acces')::boolean THEN 'paiement_refuse' END AS quoi,
      CASE WHEN e->>'etat' = 'essai' THEN (e->>'dernier_jour')::date
           ELSE (premier_refus_le AT TIME ZONE 'Europe/Paris')::date END AS jour
    FROM etats WHERE (e->>'en_service')::boolean
  )
  SELECT d.id, d.quoi, d.jour, d.fermeture,
    ARRAY(SELECT DISTINCT lower(btrim(p.email)) FROM core.organization_members m JOIN core.profiles p ON p.id = m.user_id
          WHERE m.org_id = d.id AND m.role = 'org_admin' AND m.status = 'active' AND p.email LIKE '%_@_%')
  FROM dus d
  WHERE d.quoi IS NOT NULL AND d.jour IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM majordhome.abonnement_envois v WHERE v.core_org_id = d.id AND v.type = d.quoi AND v.jour_vise = d.jour);
$function$;

CREATE OR REPLACE FUNCTION public.abonnement_rappels()
RETURNS TABLE (org_id uuid, type text, jour_vise date, fermeture_le date, destinataires text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$ SELECT * FROM majordhome.abonnement_rappels_calcul(now()); $function$;

-- Vrai une seule fois par rappel ; libéré si l'envoi échoue, pour repartir le lendemain.
CREATE OR REPLACE FUNCTION public.abonnement_envoi_reserver(p_org_id uuid, p_type text, p_jour date)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'majordhome', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO majordhome.abonnement_envois (core_org_id, type, jour_vise) VALUES (p_org_id, p_type, p_jour) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.abonnement_envoi_liberer(p_org_id uuid, p_type text, p_jour date)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'majordhome', 'pg_temp'
AS $function$ DELETE FROM majordhome.abonnement_envois WHERE core_org_id = p_org_id AND type = p_type AND jour_vise = p_jour; $function$;

-- ---------------------------------------------------------------------------
-- 6. Droits (PUBLIC n'est pas optionnel : anon en hérite), puis contrôle par nom
-- ---------------------------------------------------------------------------
DO $droits$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('public', 'majordhome') AND p.proname LIKE 'abonnement\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.nspname = 'public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig); END IF;
  END LOOP;
END $droits$;
GRANT EXECUTE ON FUNCTION public.abonnement_etat(uuid) TO authenticated;

DO $controle$
DECLARE v_liste text; v_nombre int;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') FILTER (
           WHERE has_function_privilege('anon', p.oid, 'EXECUTE')
              OR has_function_privilege('authenticated', p.oid, 'EXECUTE') <> (p.proname = 'abonnement_etat')), count(*)
    INTO v_liste, v_nombre
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'majordhome') AND p.proname LIKE 'abonnement\_%';
  IF v_liste IS NOT NULL OR v_nombre <> 10 THEN
    RAISE EXCEPTION 'abonnements : % fonction(s), droit inattendu sur %', v_nombre, COALESCE(v_liste, 'aucune');
  END IF;
END $controle$;
