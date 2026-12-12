-- 20261216_4_quote_accord_contexte_a_jour.sql
-- Recette du 2026-12-13 : un devis modifié sans être renvoyé refusait bien la réponse du client, mais sa page
-- lui disait « ce devis a été mis à jour, relisez-le » en montrant toujours l'ancienne version, sans issue.
-- Le contexte rendu à l'edge dit maintenant si le devis en base est encore celui qui a été envoyé
-- (`contenu_a_jour`) : sinon la page écrit que le devis est en cours de mise à jour et ne propose pas de réponse.
-- Même fonction, une clé de plus ; droits inchangés (CREATE OR REPLACE les garde : service_role seul).
CREATE OR REPLACE FUNCTION public.quote_accord_contexte(p_quote_id uuid, p_marquer_ouverture boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_marquer_ouverture IS TRUE THEN
    UPDATE majordhome.quote_accords
       SET opened_at = now(), updated_at = now()
     WHERE quote_id = p_quote_id AND opened_at IS NULL AND reponse IS NULL AND envoi_id IS NOT NULL;
  END IF;

  SELECT jsonb_build_object(
    'devis', jsonb_build_object(
      'id', q.id, 'org_id', q.org_id, 'quote_number', q.quote_number, 'status', q.status, 'subject', q.subject,
      'validity_date', q.validity_date, 'total_ttc', q.total_ttc, 'intervention_id', q.intervention_id,
      'client_id', q.client_id, 'lead_id', q.lead_id, 'pennylane_quote_id', q.pennylane_quote_id),
    'lignes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('line_type', ql.line_type, 'unit_price_ht', ql.unit_price_ht) ORDER BY ql.sort_order)
        FROM majordhome.quote_lines ql WHERE ql.quote_id = q.id), '[]'::jsonb),
    'client', CASE WHEN cl.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', cl.id, 'nom', cl.display_name, 'email', NULLIF(btrim(cl.email), '')) END,
    'carte', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', i.id, 'workflow_status', i.workflow_status, 'devis_status', i.devis_status) END,
    'settings', COALESCE(o.settings, '{}'::jsonb),
    'accord', CASE WHEN a.quote_id IS NULL THEN NULL ELSE to_jsonb(a) END,
    -- Le devis en base est-il encore celui qui a été envoyé (total et contenu) ? NULL = jamais envoyé.
    'contenu_a_jour', CASE WHEN a.envoi_id IS NULL THEN NULL ELSE
      (a.total_ttc_centimes = round(COALESCE(q.total_ttc, 0) * 100)::bigint
       AND a.contenu_md5 = majordhome.quote_accord_empreinte(q.id)) IS TRUE END
  ) INTO v
    FROM majordhome.quotes q
    JOIN core.organizations o ON o.id = q.org_id
    LEFT JOIN majordhome.clients cl ON cl.id = q.client_id
    LEFT JOIN majordhome.interventions i ON i.id = q.intervention_id
    LEFT JOIN majordhome.quote_accords a ON a.quote_id = q.id
   WHERE q.id = p_quote_id;

  RETURN v;
END;
$$;
