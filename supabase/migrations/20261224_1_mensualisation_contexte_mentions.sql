-- supabase/migrations/20261224_1_mensualisation_contexte_mentions.sql
-- ============================================================================
-- Contexte de mensualisation : `mensualisation_contexte` rend en plus, dans `settings`, les mentions de l'entreprise
-- que le contrat PDF écrit comme le devis (recette A7, Eric 2026-12-15) : `siret`, `tva_intra`, `legal_form`,
-- `capital`, `rcs`. Ce sont des mentions publiques (pied de page des devis) ; elles ne sortent pas vers le navigateur :
-- `reponsePublique` (edge mensualisation) construit sa réponse champ par champ.
-- Reprise de la fonction de 20261223_1 à l'identique, à cette liste de clés près.
-- Signature, SECURITY DEFINER, search_path et droits inchangés : REVOKE / GRANT rejoués à l'identique.
-- S'applique APRÈS 20261223_1. Sans elle, le contrat PDF sort sans SIRET, TVA ni mentions légales (rien ne casse).
-- Requête de vérification :
--   SELECT public.mensualisation_contexte('<id>') #> '{settings,siret}';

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
                                  'status', v_contrat.status, 'amount', v_contrat.amount, 'client_id', v_contrat.client_id, 'maintenance_month', v_contrat.maintenance_month),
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
      'accord_at', v_mens.accord_at, 'accord_email', v_mens.accord_email, 'accord_empreinte', v_mens.accord_empreinte, 'accord_texte', v_mens.accord_texte,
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
                          'email_habillage', 'email_skeleton_html', 'rge_certifications',
                          -- mentions du contrat PDF (_shared/mensualisationContratPdf.ts) : en-tête et pied de page du devis
                          'siret', 'tva_intra', 'legal_form', 'capital', 'rcs']) AS k
       WHERE v_settings ? k)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mensualisation_contexte(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_contexte(uuid) TO service_role;
