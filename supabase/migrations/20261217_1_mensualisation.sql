-- supabase/migrations/20261217_1_mensualisation.sql
-- ============================================================================
-- Mensualisation du contrat d'entretien : le client règle son contrat annuel par
-- prélèvements SEPA mensuels, pilotés par GoCardless (tranche 1 : adhésion).
-- Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 0, § 6, § 8)
--
-- 1. Tables (RLS dès la création, lecture par les membres de l'organisation, AUCUNE policy d'écriture) :
--    - contract_mensualisations : une ligne par contrat et par année (une seule vivante à la fois),
--      l'accord du client (preuve) et les identifiants GoCardless ;
--    - mensualisation_echeances : l'échéancier, une ligne par prélèvement ;
--    - gocardless_events : chaque événement reçu, une fois (dédoublonnage + audit).
-- 2. Vues public.majordhome_* (security_invoker). Ni l'IP ni le navigateur de l'accord dans la vue.
-- 3. RPC SECURITY DEFINER réservées à service_role (edges `mensualisation` et `gocardless-webhook`) :
--    toutes les écritures de la fonctionnalité passent par elles. L'organisation vient toujours du
--    contrat ou du point de réception du webhook, jamais d'une charge utile.
--
-- Montants : centimes entiers. contracts.amount est en euros : comparé par round(amount * 100).
-- contracts.org_id = organisation CORE (core.organizations.id), comme quote_accords / auto_rdv_invitations.
-- ============================================================================

-- ── Tables ──────────────────────────────────────────────────────────────────
CREATE TABLE majordhome.contract_mensualisations (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                     uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  contract_id                uuid NOT NULL REFERENCES majordhome.contracts(id) ON DELETE CASCADE,
  client_id                  uuid NOT NULL REFERENCES majordhome.clients(id) ON DELETE CASCADE,
  annee                      integer NOT NULL CHECK (annee BETWEEN 2000 AND 2100),
  etat                       text NOT NULL DEFAULT 'en_attente_mandat'
                               CHECK (etat IN ('en_attente_mandat', 'active', 'en_defaut', 'resiliee', 'terminee', 'abandonnee')),
  montant_annuel_centimes    integer NOT NULL CHECK (montant_annuel_centimes > 0),
  nb_echeances               integer NOT NULL CHECK (nb_echeances BETWEEN 1 AND 12),
  jour_prelevement           integer NOT NULL CHECK (jour_prelevement BETWEEN 1 AND 28),
  -- accord du client (preuve)
  accord_nom                 text NOT NULL CHECK (char_length(accord_nom) BETWEEN 1 AND 120),
  accord_at                  timestamptz NOT NULL DEFAULT now(),
  accord_ip                  text CHECK (accord_ip IS NULL OR char_length(accord_ip) <= 45),
  accord_navigateur          text CHECK (accord_navigateur IS NULL OR char_length(accord_navigateur) <= 300),
  accord_email               text CHECK (accord_email IS NULL OR char_length(accord_email) <= 320),
  accord_empreinte           text NOT NULL CHECK (accord_empreinte ~ '^[0-9a-f]{64}$'), -- SHA-256 hex de empreinteOffre
  accord_texte               text NOT NULL CHECK (char_length(accord_texte) BETWEEN 1 AND 5000),
  -- GoCardless (identifiants seulement : aucune donnée bancaire)
  gc_customer_id             text,
  gc_billing_request_id      text,
  gc_flow_id                 text,
  gc_flow_url                text,
  gc_flow_expires_at         timestamptz,
  gc_mandate_id              text,
  gc_instalment_schedule_id  text,
  confirmation_sent_at       timestamptz,
  -- incident : mandat signé mais échéancier non programmé chez GoCardless (le bureau reprend) ; effacé quand
  -- l'échéancier est noté. incident_notifie_at : l'alerte au bureau est partie (une seule fois).
  incident_code              text CHECK (incident_code IS NULL OR incident_code ~ '^[a-z_]{1,50}$'),
  incident_at                timestamptz,
  incident_notifie_at        timestamptz,
  -- résiliation
  resiliee_at                timestamptz,
  resiliee_par               uuid,
  resiliation_motif          text CHECK (resiliation_motif IS NULL OR char_length(resiliation_motif) <= 500),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX contract_mensualisations_vivante_uniq ON majordhome.contract_mensualisations (contract_id, annee)
  WHERE etat IN ('en_attente_mandat', 'active', 'en_defaut');
CREATE INDEX contract_mensualisations_org_annee_etat_idx ON majordhome.contract_mensualisations (org_id, annee, etat);
CREATE INDEX contract_mensualisations_billing_request_idx ON majordhome.contract_mensualisations (gc_billing_request_id);
CREATE INDEX contract_mensualisations_schedule_idx ON majordhome.contract_mensualisations (gc_instalment_schedule_id);
CREATE INDEX contract_mensualisations_mandate_idx ON majordhome.contract_mensualisations (gc_mandate_id);
CREATE INDEX contract_mensualisations_contrat_annee_idx ON majordhome.contract_mensualisations (contract_id, annee);
CREATE INDEX contract_mensualisations_client_idx ON majordhome.contract_mensualisations (client_id);

COMMENT ON TABLE majordhome.contract_mensualisations IS
  'Mensualisation d''un contrat d''entretien pour une année (prélèvements GoCardless). Écrite par les seules RPC mensualisation_* / gocardless_apply_event (service_role).';

CREATE TABLE majordhome.mensualisation_echeances (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  mensualisation_id     uuid NOT NULL REFERENCES majordhome.contract_mensualisations(id) ON DELETE CASCADE,
  rang                  integer NOT NULL CHECK (rang BETWEEN 1 AND 12),
  date_prevue           date NOT NULL,
  montant_centimes      integer NOT NULL CHECK (montant_centimes > 0),
  gc_payment_id         text,
  etat                  text NOT NULL DEFAULT 'prevue'
                          CHECK (etat IN ('prevue', 'soumise', 'confirmee', 'versee', 'echouee', 'annulee', 'rejetee', 'reglee_hors_prelevement')),
  dernier_evenement_at  timestamptz,
  derniere_cause        text CHECK (derniere_cause IS NULL OR char_length(derniere_cause) <= 200),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mensualisation_id, rang)
);

CREATE UNIQUE INDEX mensualisation_echeances_payment_uniq ON majordhome.mensualisation_echeances (gc_payment_id)
  WHERE gc_payment_id IS NOT NULL;
CREATE INDEX mensualisation_echeances_org_idx ON majordhome.mensualisation_echeances (org_id);

COMMENT ON TABLE majordhome.mensualisation_echeances IS
  'Échéancier d''une mensualisation : un prélèvement par ligne. Écrite par les seules RPC (service_role).';

CREATE TABLE majordhome.gocardless_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  event_id           text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 100),
  resource_type      text,
  action             text,
  payload            jsonb,
  effet              text,
  mensualisation_id  uuid REFERENCES majordhome.contract_mensualisations(id) ON DELETE SET NULL,
  received_at        timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, event_id)
);

CREATE INDEX gocardless_events_mensualisation_idx ON majordhome.gocardless_events (mensualisation_id);

COMMENT ON TABLE majordhome.gocardless_events IS
  'Événements GoCardless reçus (un par identifiant et par organisation) et leur effet. Écrite par gocardless_apply_event (service_role).';

CREATE TRIGGER trg_contract_mensualisations_updated_at BEFORE UPDATE ON majordhome.contract_mensualisations
  FOR EACH ROW EXECUTE FUNCTION majordhome.handle_updated_at();
CREATE TRIGGER trg_mensualisation_echeances_updated_at BEFORE UPDATE ON majordhome.mensualisation_echeances
  FOR EACH ROW EXECUTE FUNCTION majordhome.handle_updated_at();
CREATE TRIGGER trg_gocardless_events_updated_at BEFORE UPDATE ON majordhome.gocardless_events
  FOR EACH ROW EXECUTE FUNCTION majordhome.handle_updated_at();

-- RLS : lecture par les membres de l'organisation ; aucune policy d'écriture (service_role seulement).
-- gocardless_events n'a ni vue ni lecteur côté bureau en tranche 1 (le schéma majordhome n'est pas exposé) : pas de
-- GRANT à authenticated ; sa policy reste prête pour une vue de suivi (tranche 2).
ALTER TABLE majordhome.contract_mensualisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.mensualisation_echeances ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.gocardless_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY contract_mensualisations_select ON majordhome.contract_mensualisations FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
CREATE POLICY mensualisation_echeances_select ON majordhome.mensualisation_echeances FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
CREATE POLICY gocardless_events_select ON majordhome.gocardless_events FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));

REVOKE ALL ON majordhome.contract_mensualisations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON majordhome.mensualisation_echeances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON majordhome.gocardless_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.contract_mensualisations TO authenticated;
GRANT SELECT ON majordhome.mensualisation_echeances TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.contract_mensualisations TO service_role;
GRANT SELECT, INSERT, UPDATE ON majordhome.mensualisation_echeances TO service_role;
GRANT SELECT, INSERT, UPDATE ON majordhome.gocardless_events TO service_role;

-- L'ACL par défaut du schéma ouvre les nouvelles tables au rôle de lecture d'une app voisine :
-- un accord de prélèvement (IP, navigateur, e-mail) n'a rien à y faire.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.contract_mensualisations FROM baikal_reader;
    REVOKE ALL ON majordhome.mensualisation_echeances FROM baikal_reader;
    REVOKE ALL ON majordhome.gocardless_events FROM baikal_reader;
  END IF;
END $$;

-- ── Vues de lecture (security_invoker : la RLS de la table s'applique) ──────
-- Sans accord_ip ni accord_navigateur : ils ne se lisent que sur la table (bureau, tranche 2). Sans gc_flow_url non
-- plus (adresse du parcours de signature du client) : l'edge la lit par mensualisation_contexte, personne par la vue.
CREATE VIEW public.majordhome_contract_mensualisations WITH (security_invoker = true) AS
  SELECT id, org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement,
         accord_nom, accord_at, accord_email, accord_empreinte, accord_texte,
         gc_customer_id, gc_billing_request_id, gc_flow_id, gc_flow_expires_at, gc_mandate_id,
         gc_instalment_schedule_id, confirmation_sent_at, incident_code, incident_at,
         resiliee_at, resiliee_par, resiliation_motif, created_at, updated_at
    FROM majordhome.contract_mensualisations;

CREATE VIEW public.majordhome_mensualisation_echeances WITH (security_invoker = true) AS
  SELECT id, org_id, mensualisation_id, rang, date_prevue, montant_centimes, gc_payment_id, etat,
         dernier_evenement_at, derniere_cause, created_at, updated_at
    FROM majordhome.mensualisation_echeances;

REVOKE ALL ON public.majordhome_contract_mensualisations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.majordhome_mensualisation_echeances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_contract_mensualisations TO authenticated, service_role;
GRANT SELECT ON public.majordhome_mensualisation_echeances TO authenticated, service_role;

-- ── Règles internes ─────────────────────────────────────────────────────────
-- Transitions permises d'une échéance. ⚠️ COPIE EXACTE de TRANSITIONS dans src/lib/mensualisation.js
-- (transitionEcheancePermise) : les deux tables doivent rester identiques ; toute modification de l'une se
-- reporte dans l'autre et dans scripts/migration-rehearsal/assert-mensualisation.sql (§ B).
-- Jamais de recul vers « à venir » : reglee_hors_prelevement et annulee sont finales ; versee n'accepte que rejetee
-- (contestation après versement) et echouee (échec tardif) ; confirmee accepte aussi echouee (échec tardif).
CREATE FUNCTION majordhome.mensualisation_transition_permise(p_de text, p_vers text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = majordhome, public
AS $$
  SELECT COALESCE(CASE p_de
    WHEN 'prevue'    THEN p_vers IN ('soumise', 'confirmee', 'versee', 'echouee', 'annulee')
    WHEN 'soumise'   THEN p_vers IN ('confirmee', 'versee', 'echouee', 'annulee')
    WHEN 'confirmee' THEN p_vers IN ('versee', 'rejetee', 'echouee')
    WHEN 'echouee'   THEN p_vers IN ('soumise', 'confirmee', 'reglee_hors_prelevement')
    WHEN 'rejetee'   THEN p_vers IN ('reglee_hors_prelevement')
    WHEN 'annulee'   THEN false
    WHEN 'versee'    THEN p_vers IN ('rejetee', 'echouee')
    WHEN 'reglee_hors_prelevement' THEN false
    ELSE false
  END, false);
$$;

REVOKE ALL ON FUNCTION majordhome.mensualisation_transition_permise(text, text) FROM PUBLIC, anon, authenticated;

-- État d'une mensualisation déduit de ses échéances (cahier § 6), sous verrou de ligne :
--   une échéance echouee / rejetee ⇒ en_defaut ; plus aucune et en_defaut ⇒ active ;
--   toutes payées (confirmee, versee, reglee_hors_prelevement = ETATS_PAYES) ⇒ terminee.
-- Ne ressuscite jamais une résiliée ou une abandonnée, ne touche pas une ligne en attente de mandat ;
-- une terminée ne bouge que vers en_defaut (échéance versée puis contestée, l'année finie).
-- Rend le nouvel état.
CREATE FUNCTION majordhome.mensualisation_recalculer_etat(p_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
DECLARE
  v_etat    text;
  v_nouveau text;
  v_total   int;
  v_echecs  int;
  v_payees  int;
BEGIN
  SELECT m.etat INTO v_etat FROM majordhome.contract_mensualisations m WHERE m.id = p_id FOR UPDATE;
  IF NOT FOUND OR v_etat NOT IN ('active', 'en_defaut', 'terminee') THEN
    RETURN v_etat;
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE e.etat IN ('echouee', 'rejetee')),
         count(*) FILTER (WHERE e.etat IN ('confirmee', 'versee', 'reglee_hors_prelevement'))
    INTO v_total, v_echecs, v_payees
    FROM majordhome.mensualisation_echeances e WHERE e.mensualisation_id = p_id;

  v_nouveau := CASE
    WHEN v_echecs > 0 THEN 'en_defaut'
    WHEN v_etat = 'terminee' THEN 'terminee'
    WHEN v_total > 0 AND v_payees = v_total THEN 'terminee'
    WHEN v_etat = 'en_defaut' THEN 'active'
    ELSE v_etat
  END;

  IF v_nouveau IS DISTINCT FROM v_etat THEN
    UPDATE majordhome.contract_mensualisations SET etat = v_nouveau WHERE id = p_id;
  END IF;
  RETURN v_nouveau;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.mensualisation_recalculer_etat(uuid) FROM PUBLIC, anon, authenticated;

-- ───────────────────────── RPC (service_role seul) ─────────────────────────

-- Accord du client. `p_payload` = { annee, montant_annuel_centimes, nb_echeances, jour_prelevement, nom, ip,
-- navigateur, email, empreinte, texte }. L'organisation et le client viennent du contrat, jamais du payload.
-- Sous verrou du contrat :
--   1. une attente de mandat dont le parcours GoCardless a expiré (ou, sans parcours, accordée il y a plus
--      d'une heure) passe abandonnee ;
--   2. une mensualisation active / en défaut, ou terminée la même année ⇒ deja_mensualise ;
--   3. contrat relu : actif, et montant = celui de l'offre, sinon contrat_inactif / offre_modifiee (avant de
--      toucher à une attente de mandat : une requête au montant périmé n'abandonne pas le parcours en cours) ;
--   4. une attente de mandat à la même empreinte ⇒ reprise (même ligne, même parcours) ; une autre empreinte
--      ⇒ l'ancienne est abandonnée ;
--   5. nouvelle ligne.
CREATE FUNCTION public.mensualisation_accord_enregistrer(p_contract_id uuid, p_payload jsonb)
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
     AND (gc_flow_expires_at < now() OR (gc_flow_expires_at IS NULL AND accord_at < now() - interval '1 hour'));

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

  IF (v_contrat.status = 'active') IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'contrat_inactif');
  END IF;
  IF (round(v_contrat.amount * 100)::bigint = v_montant) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'offre_modifiee');
  END IF;

  IF v_vivante.id IS NOT NULL THEN
    IF v_vivante.accord_empreinte = v_empreinte THEN
      RETURN jsonb_build_object('ok', true, 'id', v_vivante.id, 'reprise', true, 'flow_url', v_vivante.gc_flow_url);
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

-- Demande de mandat et parcours GoCardless d'une ligne en attente de mandat. `p_payload` =
-- { billing_request_id, flow_id, flow_url, flow_expires_at }. Rejouable ; une autre demande que celle déjà
-- liée est refusée (deja_liee).
CREATE FUNCTION public.mensualisation_lier_demande(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne   majordhome.contract_mensualisations%ROWTYPE;
  v_demande text;
  v_flow    text;
  v_url     text;
  v_exp     timestamptz;
BEGIN
  IF p_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  v_demande := NULLIF(btrim(p_payload ->> 'billing_request_id'), '');
  v_flow    := NULLIF(btrim(p_payload ->> 'flow_id'), '');
  v_url     := NULLIF(btrim(p_payload ->> 'flow_url'), '');
  BEGIN
    v_exp := (p_payload ->> 'flow_expires_at')::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END;
  IF v_demande IS NULL OR char_length(v_demande) > 100 OR v_flow IS NULL OR char_length(v_flow) > 100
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
  IF v_ligne.gc_billing_request_id IS NOT NULL AND v_ligne.gc_billing_request_id <> v_demande THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_liee');
  END IF;

  UPDATE majordhome.contract_mensualisations
     SET gc_billing_request_id = v_demande, gc_flow_id = v_flow, gc_flow_url = v_url, gc_flow_expires_at = v_exp
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Mandat signé : écrit l'échéancier définitif et passe la mensualisation active. `p_payload` =
-- { mandate_id, customer_id, echeances: [{ rang, date, montant_centimes }] }. Idempotente : déjà active,
-- en défaut ou terminée ⇒ { deja: true } sans rien écrire (le retour de la page et le webhook peuvent
-- arriver tous deux). Exige Σ montants = montant annuel, rangs 1..N avec N = nb_echeances, dates dans
-- l'année, strictement croissantes.
CREATE FUNCTION public.mensualisation_activer(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne    majordhome.contract_mensualisations%ROWTYPE;
  v_mandat   text;
  v_client   text;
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
    RETURN jsonb_build_object('ok', true, 'deja', true, 'schedule_id', v_ligne.gc_instalment_schedule_id,
                              'confirmation_envoyee', v_ligne.confirmation_sent_at IS NOT NULL);
  END IF;
  IF v_ligne.etat <> 'en_attente_mandat' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'etat_invalide', 'etat', v_ligne.etat);
  END IF;

  v_mandat := NULLIF(btrim(p_payload ->> 'mandate_id'), '');
  v_client := NULLIF(btrim(p_payload ->> 'customer_id'), '');
  IF v_mandat IS NULL OR char_length(v_mandat) > 100 OR v_client IS NULL OR char_length(v_client) > 100
     OR jsonb_typeof(p_payload -> 'echeances') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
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
     SET etat = 'active', gc_mandate_id = v_mandat, gc_customer_id = v_client
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'deja', false);
END;
$$;

-- Note un fait sur une mensualisation. `p_patch` n'accepte que :
--   gc_instalment_schedule_id : posé une fois (même valeur ⇒ sans effet, autre valeur ⇒ schedule_deja_pose) ; efface
--                               l'incident (incident_code, incident_at, incident_notifie_at) ;
--   confirmation_sent_at      : la première date reste (e-mail de confirmation envoyé une seule fois) ;
--   incident_code             : code court [a-z_] ; incident_at = now() seulement quand le code change ;
--   incident_notifie          : true seulement ⇒ incident_notifie_at = COALESCE(incident_notifie_at, now()).
-- gc_instalment_schedule_id ne se combine pas avec incident_code / incident_notifie.
-- Rend { ok, incident_notifie } : l'alerte au bureau est-elle déjà partie ?
CREATE FUNCTION public.mensualisation_noter(p_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_ligne    majordhome.contract_mensualisations%ROWTYPE;
  v_schedule text;
  v_envoi    timestamptz;
  v_incident text;
  v_notifie  boolean := false;
BEGIN
  IF p_id IS NULL OR p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k
                 WHERE k NOT IN ('gc_instalment_schedule_id', 'confirmation_sent_at', 'incident_code', 'incident_notifie'))
     OR (p_patch ? 'gc_instalment_schedule_id' AND (p_patch ? 'incident_code' OR p_patch ? 'incident_notifie')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  IF p_patch ? 'gc_instalment_schedule_id' THEN
    v_schedule := NULLIF(btrim(p_patch ->> 'gc_instalment_schedule_id'), '');
    IF v_schedule IS NULL OR char_length(v_schedule) > 100 THEN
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
  IF p_patch ? 'incident_code' THEN
    v_incident := p_patch ->> 'incident_code';
    IF jsonb_typeof(p_patch -> 'incident_code') IS DISTINCT FROM 'string' OR (v_incident ~ '^[a-z_]{1,50}$') IS NOT TRUE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    END IF;
  END IF;
  IF p_patch ? 'incident_notifie' THEN
    IF (p_patch -> 'incident_notifie') IS DISTINCT FROM 'true'::jsonb THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    END IF;
    v_notifie := true;
  END IF;

  SELECT * INTO v_ligne FROM majordhome.contract_mensualisations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'mensualisation_inconnue');
  END IF;
  IF v_schedule IS NOT NULL AND v_ligne.gc_instalment_schedule_id IS NOT NULL AND v_ligne.gc_instalment_schedule_id <> v_schedule THEN
    RETURN jsonb_build_object('ok', false, 'code', 'schedule_deja_pose');
  END IF;

  -- Les colonnes lues à droite sont celles d'avant la mise à jour. Rien n'est réécrit (updated_at compris) si rien
  -- ne change.
  UPDATE majordhome.contract_mensualisations
     SET gc_instalment_schedule_id = COALESCE(gc_instalment_schedule_id, v_schedule),
         confirmation_sent_at = COALESCE(confirmation_sent_at, v_envoi),
         incident_code = CASE WHEN v_schedule IS NOT NULL THEN NULL ELSE COALESCE(v_incident, incident_code) END,
         incident_at = CASE WHEN v_schedule IS NOT NULL THEN NULL
                            WHEN v_incident IS NOT NULL AND v_incident IS DISTINCT FROM incident_code THEN now()
                            ELSE incident_at END,
         incident_notifie_at = CASE WHEN v_schedule IS NOT NULL THEN NULL
                                    WHEN v_notifie THEN COALESCE(incident_notifie_at, now())
                                    ELSE incident_notifie_at END
   WHERE id = p_id
     AND ((v_schedule IS NOT NULL AND (gc_instalment_schedule_id IS NULL OR incident_code IS NOT NULL
                                       OR incident_at IS NOT NULL OR incident_notifie_at IS NOT NULL))
          OR (v_envoi IS NOT NULL AND confirmation_sent_at IS NULL)
          OR (v_incident IS NOT NULL AND incident_code IS DISTINCT FROM v_incident)
          OR (v_notifie AND incident_notifie_at IS NULL));

  RETURN jsonb_build_object('ok', true, 'incident_notifie',
    (SELECT m.incident_notifie_at IS NOT NULL FROM majordhome.contract_mensualisations m WHERE m.id = p_id));
END;
$$;

-- Rattache les paiements GoCardless aux échéances. `p_paires` = [{ rang, payment_id }]. Un identifiant déjà
-- posé n'est jamais remplacé, un paiement déjà rattaché ailleurs n'est jamais réutilisé : ces paires sont
-- rendues dans `conflits` (rangs), sans rien écrire. Rejouable.
CREATE FUNCTION public.mensualisation_rattacher_paiements(p_id uuid, p_paires jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_paire      record;
  v_echeance   majordhome.mensualisation_echeances%ROWTYPE;
  v_paiement   text;
  v_rattachees int := 0;
  v_inchangees int := 0;
  v_conflits   jsonb := '[]'::jsonb;
BEGIN
  IF p_id IS NULL OR p_paires IS NULL OR jsonb_typeof(p_paires) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  PERFORM 1 FROM majordhome.contract_mensualisations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'mensualisation_inconnue');
  END IF;

  BEGIN
    FOR v_paire IN SELECT x.rang, x.payment_id FROM jsonb_to_recordset(p_paires) AS x(rang int, payment_id text) LOOP
      v_paiement := NULLIF(btrim(v_paire.payment_id), '');
      SELECT * INTO v_echeance FROM majordhome.mensualisation_echeances
       WHERE mensualisation_id = p_id AND rang = v_paire.rang FOR UPDATE;
      IF NOT FOUND OR v_paiement IS NULL OR char_length(v_paiement) > 100 THEN
        v_conflits := v_conflits || to_jsonb(v_paire.rang);
      ELSIF v_echeance.gc_payment_id = v_paiement THEN
        v_inchangees := v_inchangees + 1;
      ELSIF v_echeance.gc_payment_id IS NOT NULL
         OR EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances e WHERE e.gc_payment_id = v_paiement) THEN
        v_conflits := v_conflits || to_jsonb(v_paire.rang);
      ELSE
        UPDATE majordhome.mensualisation_echeances SET gc_payment_id = v_paiement WHERE id = v_echeance.id;
        v_rattachees := v_rattachees + 1;
      END IF;
    END LOOP;
  -- Paire mal formée : rien n'est écrit (sous-transaction annulée). Paiement posé au même moment par un
  -- autre appel : conflit. Toute autre erreur (verrou mortel, etc.) remonte telle quelle.
  EXCEPTION
    WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value
         OR datatype_mismatch OR invalid_datetime_format THEN
      RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'code', 'conflit');
  END;

  RETURN jsonb_build_object('ok', true, 'rattachees', v_rattachees, 'inchangees', v_inchangees, 'conflits', v_conflits);
END;
$$;

-- Applique un événement GoCardless reçu par le point de réception de l'organisation `p_org_id` (l'edge
-- l'a dérivée du secret du webhook, jamais du contenu). `p_effet` = sortie de effetEvenement (module pur) :
-- { cible: 'echeance'|'mensualisation'|'finaliser'|'rattacher'|'aucun', etat? }. La base ne lui fait pas
-- confiance : un état hors de la liste de sa cible est consigné sans effet (effet_invalide).
-- Consigne l'événement une fois (dédoublonné par (org, event_id) : rejoué ⇒ { nouveau: false }, rien ne bouge).
--   echeance       : l'échéance du paiement links.payment DANS l'organisation ; transition si permise
--                    (mensualisation_transition_permise), puis état de la mensualisation recalculé.
--   mensualisation : les mensualisations du mandat links.mandate ou de l'échéancier links.instalment_schedule ;
--                    resiliee (active / en défaut ⇒ résiliée ; échéances prévues / soumises SANS paiement GoCardless
--                    annulées — celles qui ont un paiement suivent leurs propres événements payments/*, car GoCardless
--                    n'annule que les paiements pas encore soumis et le dit par payments/cancelled) ou
--                    en_defaut (active ⇒ en défaut).
--   finaliser, rattacher, aucun : consignés, sans autre effet (l'edge agit) ; la mensualisation concernée est
--                    rendue quand elle se trouve (demande de mandat, échéancier).
-- Rend { ok, nouveau, effet, mensualisation_id } — au rejeu aussi (effet et mensualisation déjà consignés).
CREATE FUNCTION public.gocardless_apply_event(p_org_id uuid, p_event jsonb, p_effet jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_event_id   text := NULLIF(btrim(p_event ->> 'id'), '');
  v_ligne_id   uuid;
  v_cible      text;
  v_etat       text;
  v_effet      text;
  v_mens       uuid;
  v_cause      text := left(NULLIF(btrim(p_event #>> '{details,cause}'), ''), 200);
  v_quand      timestamptz;
  v_paiement   text := NULLIF(btrim(p_event #>> '{links,payment}'), '');
  v_mandat     text := NULLIF(btrim(p_event #>> '{links,mandate}'), '');
  v_schedule   text := NULLIF(btrim(p_event #>> '{links,instalment_schedule}'), '');
  v_demande    text := NULLIF(btrim(p_event #>> '{links,billing_request}'), '');
  v_echeance   record;
  v_m          record;
  v_change     boolean := false;
BEGIN
  IF p_org_id IS NULL OR p_event IS NULL OR jsonb_typeof(p_event) <> 'object' OR v_event_id IS NULL OR char_length(v_event_id) > 100 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'organisation_inconnue');
  END IF;

  INSERT INTO majordhome.gocardless_events (org_id, event_id, resource_type, action, payload)
  VALUES (p_org_id, v_event_id, left(p_event ->> 'resource_type', 100), left(p_event ->> 'action', 100), p_event)
  ON CONFLICT (org_id, event_id) DO NOTHING
  RETURNING id INTO v_ligne_id;
  IF v_ligne_id IS NULL THEN
    -- Rejeu (GoCardless redélivre si l'edge a échoué après ce commit) : l'effet déjà décidé est rendu, pour que
    -- l'edge refasse ce qui se fait hors de la base (finaliser, rattacher, avis au bureau). Rien n'est réappliqué.
    RETURN (SELECT jsonb_build_object('ok', true, 'nouveau', false, 'effet', g.effet, 'mensualisation_id', g.mensualisation_id)
              FROM majordhome.gocardless_events g WHERE g.org_id = p_org_id AND g.event_id = v_event_id);
  END IF;

  BEGIN
    v_quand := COALESCE((p_event ->> 'created_at')::timestamptz, now());
  EXCEPTION WHEN others THEN
    v_quand := now();
  END;

  IF p_effet IS NOT NULL AND jsonb_typeof(p_effet) = 'object' THEN
    v_cible := p_effet ->> 'cible';
    v_etat  := p_effet ->> 'etat';
  END IF;

  IF (v_cible = 'echeance' AND v_etat IN ('soumise', 'confirmee', 'versee', 'echouee', 'annulee', 'rejetee')) IS TRUE THEN
    SELECT e.id, e.etat, e.mensualisation_id INTO v_echeance
      FROM majordhome.mensualisation_echeances e
      JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
     WHERE e.gc_payment_id = v_paiement AND e.org_id = p_org_id AND m.org_id = p_org_id
     FOR UPDATE OF m, e;
    IF NOT FOUND THEN
      v_effet := 'paiement_inconnu';
    ELSE
      v_mens := v_echeance.mensualisation_id;
      IF majordhome.mensualisation_transition_permise(v_echeance.etat, v_etat) IS TRUE THEN
        UPDATE majordhome.mensualisation_echeances
           SET etat = v_etat, dernier_evenement_at = v_quand, derniere_cause = v_cause
         WHERE id = v_echeance.id;
        PERFORM majordhome.mensualisation_recalculer_etat(v_mens);
        v_effet := 'echeance_' || v_etat;
      ELSE
        v_effet := 'transition_refusee';
      END IF;
    END IF;

  ELSIF (v_cible = 'mensualisation' AND v_etat IN ('resiliee', 'en_defaut')) IS TRUE THEN
    FOR v_m IN
      SELECT m.id, m.etat FROM majordhome.contract_mensualisations m
       WHERE m.org_id = p_org_id
         AND ((v_mandat IS NOT NULL AND m.gc_mandate_id = v_mandat)
              OR (v_schedule IS NOT NULL AND m.gc_instalment_schedule_id = v_schedule))
       ORDER BY m.created_at, m.id
       FOR UPDATE
    LOOP
      v_mens := COALESCE(v_mens, v_m.id);
      IF v_etat = 'resiliee' AND v_m.etat IN ('active', 'en_defaut') THEN
        UPDATE majordhome.contract_mensualisations
           SET etat = 'resiliee', resiliee_at = now(), resiliation_motif = left('mandat:' || COALESCE(v_cause, 'inconnu'), 500)
         WHERE id = v_m.id;
        UPDATE majordhome.mensualisation_echeances
           SET etat = 'annulee', dernier_evenement_at = v_quand, derniere_cause = v_cause
         WHERE mensualisation_id = v_m.id AND etat IN ('prevue', 'soumise') AND gc_payment_id IS NULL;
        v_change := true;
      ELSIF v_etat = 'en_defaut' AND v_m.etat = 'active' THEN
        UPDATE majordhome.contract_mensualisations SET etat = 'en_defaut' WHERE id = v_m.id;
        v_change := true;
      END IF;
    END LOOP;
    v_effet := CASE WHEN v_mens IS NULL THEN 'mensualisation_inconnue'
                    WHEN v_change THEN 'mensualisation_' || v_etat
                    ELSE 'sans_changement' END;

  ELSIF v_cible IN ('finaliser', 'rattacher', 'aucun') AND v_etat IS NULL THEN
    v_effet := v_cible;
    IF v_cible = 'finaliser' AND v_demande IS NOT NULL THEN
      SELECT m.id INTO v_mens FROM majordhome.contract_mensualisations m
       WHERE m.org_id = p_org_id AND m.gc_billing_request_id = v_demande ORDER BY m.created_at DESC LIMIT 1;
    ELSIF v_cible = 'rattacher' AND v_schedule IS NOT NULL THEN
      SELECT m.id INTO v_mens FROM majordhome.contract_mensualisations m
       WHERE m.org_id = p_org_id AND m.gc_instalment_schedule_id = v_schedule ORDER BY m.created_at DESC LIMIT 1;
    END IF;

  ELSE
    v_effet := 'effet_invalide';
  END IF;

  UPDATE majordhome.gocardless_events SET effet = v_effet, mensualisation_id = v_mens WHERE id = v_ligne_id;

  RETURN jsonb_build_object('ok', true, 'nouveau', true, 'effet', v_effet, 'mensualisation_id', v_mens);
END;
$$;

-- Classe une fois pour toutes un événement consigné `paiement_inconnu` de l'organisation `p_org_id` comme
-- `paiement_etranger` : l'edge a relu le paiement chez GoCardless et établi qu'il n'appartient à aucun échéancier de
-- l'organisation. Au rejeu, gocardless_apply_event rend cet effet et l'edge saute l'événement sans appeler GoCardless.
-- Seule transition permise (paiement_inconnu → paiement_etranger) ; déjà étranger ⇒ { ok, deja: true } ; tout autre
-- effet consigné ⇒ { ok: false, code: 'transition_refusee' } ; événement d'une autre organisation ⇒ evenement_inconnu.
CREATE FUNCTION public.gocardless_event_classer(p_org_id uuid, p_event_id text, p_effet text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_event_id text := NULLIF(btrim(p_event_id), '');
  v_ligne    majordhome.gocardless_events%ROWTYPE;
BEGIN
  IF p_org_id IS NULL OR v_event_id IS NULL OR char_length(v_event_id) > 100 OR p_effet IS DISTINCT FROM 'paiement_etranger' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  SELECT * INTO v_ligne FROM majordhome.gocardless_events WHERE org_id = p_org_id AND event_id = v_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'evenement_inconnu');
  END IF;
  IF v_ligne.effet = 'paiement_etranger' THEN
    RETURN jsonb_build_object('ok', true, 'deja', true);
  END IF;
  IF v_ligne.effet IS DISTINCT FROM 'paiement_inconnu' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'transition_refusee');
  END IF;
  UPDATE majordhome.gocardless_events SET effet = 'paiement_etranger' WHERE id = v_ligne.id;
  RETURN jsonb_build_object('ok', true, 'deja', false);
END;
$$;

-- Tout ce que l'edge `mensualisation` lit pour un contrat, en un appel. NULL si le contrat n'existe pas.
-- Année visée : settings.mensualisation.annee (entier), sinon l'année de Paris (même règle que
-- reglagesMensualisation). `mensualisation` = la vivante de l'année, sinon la dernière terminée ou résiliée
-- de l'année (la page montre l'état) ; jamais l'IP ni le navigateur de l'accord.
-- `settings` : liste FERMÉE — sous-objets mensualisation et gocardless, et les clés que lisent orgBranding /
-- wrapWithSkeleton (_shared/mail.ts → expediteur.js, mailHabillage.js). Jamais le reste des réglages (jetons
-- d'intégrations tierces, etc.).
CREATE FUNCTION public.mensualisation_contexte(p_contract_id uuid)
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
    'mensualisation', CASE WHEN v_mens.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_mens.id, 'etat', v_mens.etat, 'annee', v_mens.annee, 'montant_annuel_centimes', v_mens.montant_annuel_centimes,
      'nb_echeances', v_mens.nb_echeances, 'jour_prelevement', v_mens.jour_prelevement, 'accord_nom', v_mens.accord_nom,
      'accord_at', v_mens.accord_at, 'accord_email', v_mens.accord_email, 'accord_empreinte', v_mens.accord_empreinte,
      'gc_customer_id', v_mens.gc_customer_id, 'gc_billing_request_id', v_mens.gc_billing_request_id, 'gc_flow_id', v_mens.gc_flow_id,
      'gc_flow_url', v_mens.gc_flow_url, 'gc_flow_expires_at', v_mens.gc_flow_expires_at, 'gc_mandate_id', v_mens.gc_mandate_id,
      'gc_instalment_schedule_id', v_mens.gc_instalment_schedule_id, 'confirmation_sent_at', v_mens.confirmation_sent_at,
      'resiliee_at', v_mens.resiliee_at, 'resiliation_motif', v_mens.resiliation_motif, 'created_at', v_mens.created_at,
      'echeances', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('rang', e.rang, 'date_prevue', e.date_prevue, 'montant_centimes', e.montant_centimes,
                                            'etat', e.etat, 'gc_payment_id', e.gc_payment_id, 'dernier_evenement_at', e.dernier_evenement_at)
                         ORDER BY e.rang)
          FROM majordhome.mensualisation_echeances e WHERE e.mensualisation_id = v_mens.id), '[]'::jsonb)) END,
    'settings', (
      SELECT COALESCE(jsonb_object_agg(k, v_settings -> k), '{}'::jsonb)
        FROM unnest(ARRAY['mensualisation', 'gocardless',
                          -- orgBranding / wrapWithSkeleton (_shared/mail.ts, expediteur.js, mailHabillage.js)
                          'brand_name', 'from_name', 'from_email', 'reply_to', 'resend', 'phone', 'address', 'postal_code',
                          'city', 'website_url', 'accent_color', 'secondary_color', 'email_tagline', 'logo_url',
                          'email_habillage', 'email_skeleton_html', 'rge_certifications']) AS k
       WHERE v_settings ? k)
  );
END;
$$;

-- Charte : PUBLIC est obligatoire dans le REVOKE (sinon anon garde EXECUTE par héritage).
REVOKE ALL ON FUNCTION public.mensualisation_accord_enregistrer(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_lier_demande(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_activer(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_noter(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_rattacher_paiements(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gocardless_apply_event(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gocardless_event_classer(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mensualisation_contexte(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_accord_enregistrer(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_lier_demande(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_activer(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_noter(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_rattacher_paiements(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gocardless_apply_event(uuid, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gocardless_event_classer(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mensualisation_contexte(uuid) TO service_role;
