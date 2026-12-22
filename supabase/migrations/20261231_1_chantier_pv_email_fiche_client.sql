-- 20261231_1_chantier_pv_email_fiche_client.sql : le PV part à l'adresse de la fiche client
-- Eric 2026-12-22 : adresse corrigée sur la fiche client, « Renvoyer au client » repart à l'ancienne.
-- Cause : `chantier_pv_contexte` prenait l'e-mail du lead (copie faite à l'entrée du projet) avant celui
-- de la fiche. La fiche client passe désormais devant ; le lead reste le repli quand la fiche est vide ou
-- ne porte pas UNE adresse valide (certaines en listent plusieurs, que l'envoi refuserait).
-- Seule la ligne `email` change ; signature et droits inchangés, l'edge `chantier-pv` n'est pas à redéployer.

CREATE OR REPLACE FUNCTION public.chantier_pv_contexte(p_chantier_id uuid, p_marquer_ouverture boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_marquer_ouverture IS TRUE THEN
    UPDATE majordhome.chantier_pv
       SET opened_at = now(), updated_at = now()
     WHERE chantier_id = p_chantier_id AND opened_at IS NULL;
  END IF;

  SELECT jsonb_build_object(
    'chantier_id', c.id,
    'org_id', c.org_id,
    'statut', c.chantier_status,
    'libelle', c.label,
    'equipement', pet.label,
    'gabarit_type', pet.reception_profile,
    'pv_archive', c.pv_reception_path IS NOT NULL,
    'client', jsonb_build_object(
      'id', l.client_id,
      'lead_id', l.id,
      'prenom', l.first_name,
      'nom', l.last_name,
      'email', CASE WHEN btrim(cl.email) ~ '^[^[:space:]@,;]+@[^[:space:]@,;]+[.][^[:space:]@,;]+$' THEN btrim(cl.email)
                    ELSE COALESCE(NULLIF(btrim(l.email), ''), NULLIF(btrim(cl.email), '')) END,
      'adresse', l.address,
      'code_postal', l.postal_code,
      'ville', l.city
    ),
    'poses', COALESCE((
      SELECT jsonb_agg(d ORDER BY d)
        FROM (SELECT DISTINCT a.scheduled_date AS d
                FROM majordhome.appointments a
               WHERE a.chantier_id = c.id AND a.appointment_type = 'installation'
                 AND a.status <> ALL (ARRAY['cancelled'::text, 'no_show'::text])) jours
    ), '[]'::jsonb),
    'devis', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('libelle', q.quote_label, 'date', q.quote_date)
                       ORDER BY q.quote_date, q.pennylane_quote_id)
        FROM majordhome.lead_pennylane_quotes q
       WHERE q.chantier_id = c.id AND q.ejected_at IS NULL
         AND majordhome.quote_status_bucket(q.quote_status) = 'validated'
    ), '[]'::jsonb),
    'settings', COALESCE(o.settings, '{}'::jsonb),
    'pv', CASE WHEN pv.chantier_id IS NULL THEN NULL ELSE jsonb_build_object(
      'sent_at', pv.sent_at, 'sent_to', pv.sent_to, 'sent_count', pv.sent_count,
      'opened_at', pv.opened_at, 'signed_at', pv.signed_at,
      'signataire_nom', pv.signataire_nom, 'signature_png', pv.signature_png,
      'reception_type', pv.reception_type,
      'reserves_nature', pv.reserves_nature, 'reserves_travaux', pv.reserves_travaux,
      'info_recues', pv.info_recues, 'notices_recues', pv.notices_recues, 'entretien_recues', pv.entretien_recues,
      'gabarit', pv.gabarit, 'points_entreprise', pv.points_entreprise, 'observation', pv.observation,
      'prepare_at', pv.prepare_at, 'prepare_par', pv.prepare_par,
      'devis', pv.devis, 'points_client', pv.points_client,
      'reserves_reponse', pv.reserves_reponse, 'reserves_echeance', pv.reserves_echeance,
      'reserves_repondu_at', pv.reserves_repondu_at, 'reserves_repondu_par', pv.reserves_repondu_par,
      'levee_demandee_at', pv.levee_demandee_at, 'levee_sent_to', pv.levee_sent_to,
      'levee_sent_count', pv.levee_sent_count,
      'levee_signed_at', pv.levee_signed_at, 'levee_signataire_nom', pv.levee_signataire_nom,
      'levee_signature_png', pv.levee_signature_png
    ) END
  )
  INTO v
  FROM majordhome.chantiers c
  JOIN majordhome.leads l ON l.id = c.lead_id AND l.is_deleted = false
  JOIN core.organizations o ON o.id = c.org_id
  LEFT JOIN majordhome.clients cl ON cl.id = l.client_id
  LEFT JOIN majordhome.pricing_equipment_types pet ON pet.id = c.equipment_type_id
  LEFT JOIN majordhome.chantier_pv pv ON pv.chantier_id = c.id
  WHERE c.id = p_chantier_id;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.chantier_pv_contexte(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chantier_pv_contexte(uuid, boolean) TO service_role;
