-- ============================================================================
-- 20261231_2 — majordhome_kanban_cards : la date du dernier devis en cours
--
-- Le compteur « N j » d'une carte « Devis envoyé » part du DERNIER devis (Eric,
-- 2026-12-22). Il partait du changement de statut : 10 cartes affichaient plus de
-- 90 jours alors que leur dernier devis était plus récent.
-- leads.quote_sent_date ne convient pas : sur 173 cartes avec devis, elle manque
-- 17 fois et diffère du dernier devis 54 fois.
--
-- Une colonne en FIN de liste (CREATE OR REPLACE VIEW n'en autorise pas ailleurs) :
--   last_open_quote_date : date la plus récente d'un devis en cours du lead
--                          (bucket « pending », non éjecté). Un devis refusé ne
--                          relance pas le compteur. NULL sans devis en cours.
--
-- Corps repris de 20261117_2 ; placement, compteurs, montants et les 15 premières
-- colonnes inchangés.
-- ============================================================================

CREATE OR REPLACE VIEW public.majordhome_kanban_cards
WITH (security_invoker = true) AS
 WITH lead_quote_stats AS (
         SELECT * FROM majordhome.lead_quote_stats
        ), lead_rdv AS (
         SELECT a.lead_id,
            min(a.scheduled_date) AS next_rdv_date,
            bool_or(true) AS has_active_rdv
           FROM majordhome.appointments a
          WHERE a.lead_id IS NOT NULL AND (a.appointment_type = ANY (ARRAY['rdv_technical'::text, 'rdv_agency'::text])) AND (a.status <> ALL (ARRAY['cancelled'::text, 'no_show'::text]))
          GROUP BY a.lead_id
        ), lead_quote_dates AS (
         SELECT q.lead_id,
            min(q.quote_date) AS first_quote_date,
            min(pq.pl_updated_at) FILTER (WHERE majordhome.quote_status_bucket(q.quote_status) = 'validated'::text) AS quotes_validated_at,
            max(pq.pl_updated_at) FILTER (WHERE majordhome.quote_status_bucket(q.quote_status) = 'refused'::text) AS quotes_refused_at,
            max(q.quote_date) FILTER (WHERE majordhome.quote_status_bucket(q.quote_status) = 'pending'::text) AS last_open_quote_date
           FROM majordhome.lead_pennylane_quotes q
             LEFT JOIN majordhome.pennylane_quotes pq ON pq.org_id = q.org_id AND pq.pennylane_quote_id = q.pennylane_quote_id
          WHERE q.ejected_at IS NULL
          GROUP BY q.lead_id
        )
 SELECT l.id::text || ':devis_envoye'::text AS card_key,
    l.id AS lead_id,
    l.org_id,
    'lead'::text AS card_type,
    'devis_envoye'::text AS column_key,
    lqs.pending_count AS devis_count,
    round(lqs.pending_sum) AS total_amount,
    lqs.pending_count,
    lqs.accepted_count,
    lqs.refused_count,
    lr.next_rdv_date,
    COALESCE(lr.has_active_rdv, false) AS has_active_rdv,
    lqd.first_quote_date,
    lqd.quotes_validated_at,
    lqd.quotes_refused_at,
    lqd.last_open_quote_date
   FROM majordhome.leads l
     JOIN lead_quote_stats lqs ON lqs.lead_id = l.id
     LEFT JOIN lead_rdv lr ON lr.lead_id = l.id
     LEFT JOIN lead_quote_dates lqd ON lqd.lead_id = l.id
  WHERE lqs.pending_count > 0 AND COALESCE(l.is_deleted, false) = false
UNION ALL
 SELECT l.id::text || ':gagne'::text AS card_key,
    l.id AS lead_id,
    l.org_id,
    'lead'::text AS card_type,
    'gagne'::text AS column_key,
    lqs.accepted_count AS devis_count,
    round(lqs.accepted_sum) AS total_amount,
    lqs.pending_count,
    lqs.accepted_count,
    lqs.refused_count,
    lr.next_rdv_date,
    COALESCE(lr.has_active_rdv, false) AS has_active_rdv,
    lqd.first_quote_date,
    lqd.quotes_validated_at,
    lqd.quotes_refused_at,
    lqd.last_open_quote_date
   FROM majordhome.leads l
     JOIN lead_quote_stats lqs ON lqs.lead_id = l.id
     LEFT JOIN lead_rdv lr ON lr.lead_id = l.id
     LEFT JOIN lead_quote_dates lqd ON lqd.lead_id = l.id
  WHERE lqs.accepted_count > 0 AND COALESCE(l.is_deleted, false) = false
UNION ALL
 SELECT l.id::text || ':perdu'::text AS card_key,
    l.id AS lead_id,
    l.org_id,
    'lead'::text AS card_type,
    'perdu'::text AS column_key,
    lqs.refused_count AS devis_count,
    round(lqs.refused_sum) AS total_amount,
    lqs.pending_count,
    lqs.accepted_count,
    lqs.refused_count,
    lr.next_rdv_date,
    COALESCE(lr.has_active_rdv, false) AS has_active_rdv,
    lqd.first_quote_date,
    lqd.quotes_validated_at,
    lqd.quotes_refused_at,
    lqd.last_open_quote_date
   FROM majordhome.leads l
     JOIN lead_quote_stats lqs ON lqs.lead_id = l.id
     LEFT JOIN lead_rdv lr ON lr.lead_id = l.id
     LEFT JOIN lead_quote_dates lqd ON lqd.lead_id = l.id
  WHERE lqs.refused_count > 0 AND lqs.accepted_count = 0 AND lqs.pending_count = 0 AND COALESCE(l.is_deleted, false) = false
UNION ALL
 SELECT l.id::text || ':classic'::text AS card_key,
    l.id AS lead_id,
    l.org_id,
    'lead'::text AS card_type,
        CASE s.display_order
            WHEN 1 THEN 'nouveau'::text
            WHEN 2 THEN 'contacte'::text
            WHEN 3 THEN 'rdv_planifie'::text
            WHEN 4 THEN 'devis_envoye'::text
            WHEN 5 THEN 'gagne'::text
            WHEN 6 THEN 'perdu'::text
            ELSE 'unknown'::text
        END AS column_key,
    0 AS devis_count,
    COALESCE(l.order_amount_ht, 0::numeric) AS total_amount,
    0 AS pending_count,
    0 AS accepted_count,
    0 AS refused_count,
    lr.next_rdv_date,
    COALESCE(lr.has_active_rdv, false) AS has_active_rdv,
    NULL::date AS first_quote_date,
    NULL::timestamp with time zone AS quotes_validated_at,
    NULL::timestamp with time zone AS quotes_refused_at,
    NULL::date AS last_open_quote_date
   FROM majordhome.leads l
     LEFT JOIN majordhome.statuses s ON s.id = l.status_id
     LEFT JOIN lead_rdv lr ON lr.lead_id = l.id
  WHERE COALESCE(l.is_deleted, false) = false AND NOT (EXISTS ( SELECT 1
           FROM lead_quote_stats lqs
          WHERE lqs.lead_id = l.id));

-- CREATE OR REPLACE conserve l'ACL ; on la repose quand même (vue publique :
-- l'ACL par défaut du schéma public rouvrirait anon sur une vue recréée).
REVOKE ALL ON public.majordhome_kanban_cards FROM PUBLIC, anon;
GRANT SELECT ON public.majordhome_kanban_cards TO authenticated, service_role;

COMMENT ON VIEW public.majordhome_kanban_cards IS
  'Cartes du pipeline (1 lead → 1 à 2 cartes), placées par les devis Pennylane rattachés, sinon par leads.status_id. Colonnes de dates des devis (first_quote_date, quotes_validated_at, quotes_refused_at) = 20261117_2, last_open_quote_date = 20261231_2 ; la date et le compteur de jours affichés par colonne sont décidés par src/lib/leadCardDate.js.';
