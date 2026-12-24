-- ============================================================================
-- 20270105_1 — chantier_quote_stats compte aussi le devis fait dans Arpet
--
-- Les compteurs d'un chantier ne lisaient que les devis Pennylane. Une entreprise sans
-- Pennylane voyait donc « 0 € » et « sans devis validé » sur un chantier dont le devis
-- Arpet était accepté (Cimaj, 2026-12-24).
--
-- Un devis Arpet compte quand :
--   - il est accepté (`quotes.status = 'accepte'`) et n'est pas fléché sur un SAV ;
--   - son lead n'a AUCUN devis Pennylane rattaché : sinon le même devis, envoyé dans
--     Pennylane, compterait deux fois ;
--   - il va au premier chantier du lead (seul un devis Pennylane se détache en chantier
--     distinct).
-- Il vaut « accepted » : une seule définition de « validé », `quote_status_bucket()`.
-- Il n'est jamais « facturé » : Arpet n'en sait rien sans Pennylane.
--
-- Colonnes, ordre et types inchangés : majordhome_chantiers, majordhome_appointments,
-- appointment_est_facture, chantiers_verrou_facture et chantier_group suivent sans être touchés.
-- Aucune donnée modifiée. Retour arrière : la définition de 20260930_16.
-- ============================================================================

CREATE OR REPLACE VIEW majordhome.chantier_quote_stats WITH (security_invoker = true) AS
SELECT d.chantier_id, d.org_id,
       count(*)                                                                               AS quotes_count,
       count(*) FILTER (WHERE majordhome.quote_status_bucket(d.quote_status) = 'validated')   AS validated_count,
       count(*) FILTER (WHERE d.quote_status = 'invoiced')                                    AS invoiced_count,
       count(*) FILTER (WHERE majordhome.quote_status_bucket(d.quote_status) = 'pending')     AS pending_count,
       sum(d.quote_amount_ht) FILTER (WHERE majordhome.quote_status_bucket(d.quote_status) = 'validated') AS validated_sum
  FROM (
    SELECT p.chantier_id, p.org_id, p.quote_status, p.quote_amount_ht
      FROM majordhome.lead_pennylane_quotes p
     WHERE p.ejected_at IS NULL AND p.chantier_id IS NOT NULL
    UNION ALL
    SELECT c.id, c.org_id, 'accepted'::text, q.total_ht
      FROM majordhome.quotes q
      JOIN majordhome.chantiers c ON c.lead_id = q.lead_id AND c.org_id = q.org_id
     WHERE q.status = 'accepte' AND q.intervention_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM majordhome.lead_pennylane_quotes p2
                        WHERE p2.lead_id = q.lead_id AND p2.ejected_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM majordhome.chantiers c0
                        WHERE c0.lead_id = c.lead_id AND (c0.created_at, c0.id) < (c.created_at, c.id))
  ) d
 GROUP BY d.chantier_id, d.org_id;

GRANT SELECT ON majordhome.chantier_quote_stats TO authenticated, service_role;
