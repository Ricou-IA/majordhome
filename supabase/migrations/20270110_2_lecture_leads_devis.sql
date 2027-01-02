-- ============================================================================
-- 20270110_2 — Droits, lot 4 : les leads et les devis se ferment à qui n'a pas le droit de les voir
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 8.4. La portée se pose dans les
-- vues `public`, seul chemin de l'application (le schéma `majordhome` n'est pas exposé) ; les tables
-- restent lisibles à tout membre, car les vues des chantiers et du SAV en ont besoin.
--
-- S'applique APRÈS 20270110_1 et le site qui lit `majordhome_leads_rdv` : un ancien écran qui lirait
-- encore `majordhome_leads` pour une position recevrait une liste vide, sans erreur.
-- Qui a « Tous » ne voit aucune différence. Un chantier montre toujours les devis Pennylane qui lui sont
-- rattachés et sa fiche technique : c'est ce qu'il faut poser.
-- Répétée : scripts/migration-rehearsal/assert-droits-lecture.sql.
-- Retour arrière : reposer les définitions précédentes (les mêmes, sans la clause WHERE).
-- ============================================================================

-- ── 1. « Les miens » ────────────────────────────────────────────────────────
/* Les devis que j'ai créés, et ceux de mes leads (devisEstLeMien, src/lib/perimetre.js). */
CREATE OR REPLACE FUNCTION majordhome.mes_devis()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT q.id FROM majordhome.quotes q
   WHERE q.created_by = auth.uid() OR q.lead_id IN (SELECT majordhome.mes_leads());
$function$;

/* Leads dont je vois un chantier : tous, ou ceux où je suis (chantierEstLeMien). */
CREATE OR REPLACE FUNCTION majordhome.leads_de_mes_chantiers()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT ch.lead_id FROM majordhome.chantiers ch
   WHERE ch.lead_id IS NOT NULL
     AND (ch.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'view', 'tous'))
          OR (ch.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'view', 'siens'))
              AND (ch.lead_id IN (SELECT majordhome.mes_leads())
                   OR ch.id IN (SELECT p.chantier_id FROM majordhome.orgs_ou('chantiers', 'view', 'siens') o
                                 CROSS JOIN LATERAL majordhome.mes_poses_au_planning(o) p WHERE p.chantier_id IS NOT NULL))));
$function$;

-- ── 2. Leads ────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.majordhome_leads WITH (security_invoker = true) AS
 SELECT l.id,
    l.first_name,
    l.last_name,
    l.email,
    l.phone,
    l.phone_secondary,
    l.address,
    l.address_complement,
    l.postal_code,
    l.city,
    l.source_id,
    l.status_id,
    l.assigned_user_id,
    l.project_id,
    l.order_amount_ht,
    l.estimated_revenue,
    l.probability,
    l.notes,
    l.next_action,
    l.next_action_date,
    l.created_date,
    l.converted_date,
    l.lost_reason,
    l.is_deleted,
    l.external_id,
    l.external_source,
    l.external_data,
    l.created_at,
    l.updated_at,
    l.org_id,
    l.equipment_type_id,
    l.last_call_date,
    l.call_count,
    l.appointment_date,
    l.quote_sent_date,
    l.won_date,
    l.client_id,
    l.company_name,
    l.appointment_id,
    l.latitude,
    l.longitude,
    l.geocoded_at,
    l.zone,
    l.chantier_status,
    l.equipment_order_status,
    l.materials_order_status,
    l.estimated_date,
    l.chantier_notes,
    l.planification_date,
    l.last_call_result,
    l.email_sent,
    l.sort_order,
    l.followup_count,
    l.last_followup_date,
    l.pv_reception_path,
    l.email_unsubscribed_at,
    l.email_unsubscribe_reason,
    l.meta_campaign_id,
    l.meta_adset_id,
    l.meta_ad_id,
    l.status_changed_at,
    l.is_long_term_project,
    l.long_term_started_at,
    l.long_term_notes,
    s.label AS status_label,
    s.color AS status_color,
    s.display_order AS status_display_order,
    s.is_final AS status_is_final,
    s.is_won AS status_is_won,
    src.name AS source_name,
    src.color AS source_color,
    pet.label AS equipment_type_label,
    pet.category AS equipment_type_category,
    c.display_name AS client_display_name,
    c.client_number,
    ( SELECT max(li.created_at) AS max
           FROM majordhome.lead_interactions li
          WHERE (li.lead_id = l.id)) AS last_interaction_at,
    l.project_family_key
   FROM ((((majordhome.leads l
     LEFT JOIN majordhome.statuses s ON ((s.id = l.status_id)))
     LEFT JOIN majordhome.sources src ON ((src.id = l.source_id)))
     LEFT JOIN majordhome.pricing_equipment_types pet ON ((pet.id = l.equipment_type_id)))
     LEFT JOIN majordhome.clients c ON ((c.id = l.client_id)))
  WHERE (SELECT majordhome.lecture_interne())
    OR l.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (l.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND l.id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_kanban_cards WITH (security_invoker = true) AS
 SELECT k.card_key, k.lead_id, k.org_id, k.card_type, k.column_key, k.devis_count, k.total_amount, k.pending_count,
    k.accepted_count, k.refused_count, k.next_rdv_date, k.has_active_rdv, k.first_quote_date, k.quotes_validated_at,
    k.quotes_refused_at, k.last_open_quote_date
   FROM majordhome.v_kanban_cards k
  WHERE (SELECT majordhome.lecture_interne())
    OR k.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (k.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND k.lead_id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_lead_activities WITH (security_invoker = true) AS
 SELECT la.id,
    la.lead_id,
    la.user_id,
    la.activity_type,
    la.description,
    la.old_status_id,
    la.new_status_id,
    la.metadata,
    la.created_at,
    la.org_id,
    old_s.label AS old_status_label,
    old_s.color AS old_status_color,
    new_s.label AS new_status_label,
    new_s.color AS new_status_color,
    p.full_name AS user_full_name
   FROM (((majordhome.lead_activities la
     LEFT JOIN majordhome.statuses old_s ON ((old_s.id = la.old_status_id)))
     LEFT JOIN majordhome.statuses new_s ON ((new_s.id = la.new_status_id)))
     LEFT JOIN profiles p ON ((p.id = la.user_id)))
  WHERE (SELECT majordhome.lecture_interne())
    OR la.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (la.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND la.lead_id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_lead_interactions WITH (security_invoker = true) AS
 SELECT li.id,
    li.lead_id,
    li.org_id,
    li.channel,
    li.summary,
    li.next_action,
    li.next_action_date,
    li.created_by,
    li.created_at,
    p.full_name AS created_by_name
   FROM (majordhome.lead_interactions li
     LEFT JOIN profiles p ON ((p.id = li.created_by)))
  WHERE (SELECT majordhome.lecture_interne())
    OR li.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (li.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND li.lead_id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_lead_multi_customers WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 WITH par_customer AS (
         SELECT q.org_id,
            q.lead_id,
            q.pennylane_customer_id,
            (count(*))::integer AS quote_count,
            array_agg(q.pennylane_quote_id ORDER BY q.pennylane_quote_id) AS quote_ids,
            array_agg(q.quote_status ORDER BY q.pennylane_quote_id) AS quote_statuses,
            max(q.assigned_at) AS last_assigned_at
           FROM majordhome.lead_pennylane_quotes q
          WHERE ((q.ejected_at IS NULL) AND (q.pennylane_customer_id IS NOT NULL))
          GROUP BY q.org_id, q.lead_id, q.pennylane_customer_id
        )
 SELECT l.org_id,
    l.id AS lead_id,
    l.last_name,
    l.first_name,
    l.city AS lead_city,
    l.client_id,
    (count(*))::integer AS customer_count,
    jsonb_agg(jsonb_build_object('pennylane_id', pc.pennylane_customer_id, 'name', c.name, 'city', c.city, 'quote_count', pc.quote_count, 'quote_ids', to_jsonb(pc.quote_ids), 'quote_statuses', to_jsonb(pc.quote_statuses), 'last_assigned_at', pc.last_assigned_at) ORDER BY pc.last_assigned_at DESC) AS customers
   FROM ((par_customer pc
     JOIN majordhome.leads l ON (((l.id = pc.lead_id) AND (l.org_id = pc.org_id) AND (l.is_deleted = false))))
     LEFT JOIN majordhome.pennylane_customer_lookup c ON (((c.pennylane_id = pc.pennylane_customer_id) AND (c.org_id = pc.org_id))))
  GROUP BY l.org_id, l.id, l.last_name, l.first_name, l.city, l.client_id
 HAVING (count(*) > 1)
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (v.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND v.lead_id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_call_attempts WITH (security_invoker = true) AS
 SELECT id,
    org_id,
    session_id,
    intervention_id,
    lead_id,
    phone_dialed,
    result,
    note,
    attempt_at,
    created_by,
    created_at
   FROM majordhome.call_attempts
  WHERE (SELECT majordhome.lecture_interne())
    OR lead_id IS NULL
    OR org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND lead_id IN (SELECT majordhome.mes_leads()));

CREATE OR REPLACE VIEW public.majordhome_mailing_logs WITH (security_invoker = true) AS
 SELECT id,
    client_id,
    lead_id,
    org_id,
    campaign_name,
    subject,
    email_to,
    sent_at,
    status,
    provider_id,
    error_message,
    delivered_at,
    opened_at,
    clicked_at,
    bounced_at,
    complained_at,
    last_event_at,
    open_count,
    click_count,
    created_at
   FROM majordhome.mailing_logs ml
  WHERE (SELECT majordhome.lecture_interne())
    OR lead_id IS NULL
    OR org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous'))
    OR org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND lead_id IN (SELECT majordhome.mes_leads()));

/* Comptes par campagne, pour l’écran Publicité : aucun nom. */
CREATE OR REPLACE VIEW public.majordhome_meta_ads_leads_attribution WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT l.org_id,
    l.meta_campaign_id AS campaign_id,
    l.meta_adset_id AS adset_id,
    l.assigned_user_id AS commercial_id,
    date((COALESCE(((l.external_data ->> 'created_time'::text))::timestamp with time zone, l.created_at) AT TIME ZONE 'Europe/Paris'::text)) AS date_start,
    count(*) AS leads_total,
    count(*) FILTER (WHERE ((s.display_order >= 2) AND (s.display_order IS NOT NULL))) AS leads_contacted,
    count(*) FILTER (WHERE ((s.display_order >= 3) AND (s.display_order <> 6) AND (s.display_order IS NOT NULL))) AS leads_planified,
    count(*) FILTER (WHERE ((s.display_order >= 4) AND (s.display_order <> 6) AND (s.display_order IS NOT NULL))) AS leads_quoted,
    count(*) FILTER (WHERE ((s.is_won = true) OR pq.pl_won)) AS leads_won,
    count(*) FILTER (WHERE ((s.display_order = 6) AND (NOT COALESCE(pq.pl_won, false)))) AS leads_lost
   FROM ((majordhome.leads l
     LEFT JOIN majordhome.statuses s ON ((s.id = l.status_id)))
     LEFT JOIN LATERAL ( SELECT bool_or((q.is_winning_quote OR (q.quote_status = ANY (ARRAY['accepted'::text, 'invoiced'::text])))) AS pl_won
           FROM majordhome.lead_pennylane_quotes q
          WHERE ((q.lead_id = l.id) AND (q.ejected_at IS NULL))) pq ON (true))
  WHERE (l.external_source = 'meta_ads'::text)
  GROUP BY l.org_id, l.meta_campaign_id, l.meta_adset_id, l.assigned_user_id, (date((COALESCE(((l.external_data ->> 'created_time'::text))::timestamp with time zone, l.created_at) AT TIME ZONE 'Europe/Paris'::text)))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('meta_ads', 'view', 'tous'));

/* Noms et e-mails des destinataires, leads compris. */
CREATE OR REPLACE VIEW public.majordhome_mail_campaign_recipients WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT ml.id,
    ml.org_id,
    ml.campaign_name,
    ml.subject,
    ml.email_to,
    ml.client_id,
    ml.lead_id,
    COALESCE(NULLIF(btrim(c.company_name), ''::text), NULLIF(btrim(concat_ws(' '::text, c.first_name, c.last_name)), ''::text), NULLIF(btrim(l.company_name), ''::text), NULLIF(btrim(concat_ws(' '::text, l.first_name, l.last_name)), ''::text)) AS recipient_name,
    c.client_number,
    ml.status,
    ml.sent_at,
    ml.delivered_at,
    ml.opened_at,
    ml.clicked_at,
    ml.bounced_at,
    ml.complained_at,
    ml.last_event_at,
    ml.open_count,
    ml.click_count,
    ml.error_message,
    (((c.email_unsubscribed_at IS NOT NULL) AND (c.email_unsubscribed_at >= ml.sent_at)) OR ((l.email_unsubscribed_at IS NOT NULL) AND (l.email_unsubscribed_at >= ml.sent_at))) AS unsubscribed_after_send,
    COALESCE(c.email_unsubscribed_at, l.email_unsubscribed_at) AS unsubscribed_at
   FROM ((majordhome.mailing_logs ml
     LEFT JOIN majordhome.clients c ON ((c.id = ml.client_id)))
     LEFT JOIN majordhome.leads l ON ((l.id = ml.lead_id)))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous'));

/* Le journal garde l’avant et l’après de chaque fiche : celles des leads suivent le même droit. */
CREATE OR REPLACE VIEW public.majordhome_audit_log WITH (security_invoker = true) AS
 SELECT a.id,
    a.org_id,
    a.table_name,
    a.record_id,
    a.lead_id,
    a.action,
    a.changed_fields,
    a.old_values,
    a.new_values,
    a.changed_by,
    a.changed_by_role,
    a.source,
    a.changed_at,
    p.full_name AS changed_by_name,
    a.client_id
   FROM (majordhome.audit_log a
     LEFT JOIN profiles p ON ((p.id = a.changed_by)))
  WHERE (SELECT majordhome.lecture_interne())
    OR a.table_name <> 'leads'
    OR a.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (a.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND a.record_id IN (SELECT majordhome.mes_leads()));

-- ── 3. Ce qu'un chantier montre de son lead ─────────────────────────────────

CREATE OR REPLACE VIEW public.majordhome_technical_visits WITH (security_invoker = true) AS
 SELECT tv.id,
    tv.lead_id,
    tv.org_id,
    tv.status,
    tv.locked,
    tv.locked_at,
    tv.locked_by,
    tv.visit_date,
    tv.commercial_id,
    tv.commercial_name,
    tv.project_type,
    tv.building_type,
    tv.building_surface,
    tv.building_year,
    tv.building_levels,
    tv.building_rooms,
    tv.insulation_type,
    tv.glazing_type,
    tv.dpe_rating,
    tv.dpe_number,
    tv.existing_energy,
    tv.existing_equipment_type,
    tv.existing_brand_model,
    tv.existing_year,
    tv.existing_condition,
    tv.existing_ecs,
    tv.existing_ac,
    tv.existing_ac_type,
    tv.existing_observations,
    tv.outdoor_access,
    tv.electrical_panel_ok,
    tv.electrical_panel_notes,
    tv.specific_constraints,
    tv.key_points,
    tv.product_recommendation,
    tv.next_devis,
    tv.next_etude_technique,
    tv.next_visite_complementaire,
    tv.next_dossier_aides,
    tv.next_rdv_signature,
    tv.next_other,
    tv.pdf_path,
    tv.pdf_generated_at,
    tv.created_by,
    tv.created_at,
    tv.updated_at,
    l.first_name AS lead_first_name,
    l.last_name AS lead_last_name,
    l.address AS lead_address,
    l.city AS lead_city,
    l.postal_code AS lead_postal_code
   FROM (majordhome.technical_visits tv
     LEFT JOIN majordhome.leads l ON ((l.id = tv.lead_id)))
  WHERE (SELECT majordhome.lecture_interne())
    OR tv.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (tv.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND tv.lead_id IN (SELECT majordhome.mes_leads()))
    OR tv.lead_id IN (SELECT majordhome.leads_de_mes_chantiers());

CREATE OR REPLACE VIEW public.majordhome_technical_visit_photos WITH (security_invoker = true) AS
 SELECT id,
    technical_visit_id,
    org_id,
    category,
    storage_path,
    file_name,
    file_size,
    caption,
    sort_order,
    uploaded_by,
    created_at
   FROM majordhome.technical_visit_photos
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR technical_visit_id IN (SELECT tv.id FROM public.majordhome_technical_visits tv);

CREATE OR REPLACE VIEW public.majordhome_lead_pennylane_quotes WITH (security_invoker = true) AS
 SELECT lpq.id,
    lpq.org_id,
    lpq.lead_id,
    lpq.pennylane_quote_id,
    lpq.pennylane_customer_id,
    lpq.pennylane_client_id,
    lpq.quote_amount_ht,
    lpq.quote_label,
    lpq.quote_date,
    lpq.quote_status,
    COALESCE(pq.pdf_url, lpq.pdf_url) AS pdf_url,
    lpq.assigned_at,
    lpq.ejected_at,
    lpq.ejected_reason,
    lpq.created_at,
    lpq.is_winning_quote,
    l.last_name AS lead_last_name,
    l.first_name AS lead_first_name,
    l.status_id AS lead_status_id,
    l.client_id,
    c.client_number,
    c.last_name AS client_last_name,
    c.first_name AS client_first_name,
    c.pennylane_account_number AS client_pl_number,
    (majordhome.quote_status_bucket(lpq.quote_status) = 'validated'::text) AS is_validated,
    lpq.chantier_id
   FROM (((majordhome.lead_pennylane_quotes lpq
     JOIN majordhome.leads l ON ((l.id = lpq.lead_id)))
     LEFT JOIN majordhome.clients c ON ((c.id = l.client_id)))
     LEFT JOIN majordhome.pennylane_quotes pq ON (((pq.org_id = lpq.org_id) AND (pq.pennylane_quote_id = lpq.pennylane_quote_id))))
  WHERE (SELECT majordhome.lecture_interne())
    OR lpq.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (lpq.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND lpq.lead_id IN (SELECT majordhome.mes_leads()))
    OR lpq.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (lpq.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND lpq.lead_id IN (SELECT majordhome.mes_leads()))
    OR lpq.lead_id IN (SELECT majordhome.leads_de_mes_chantiers());

CREATE OR REPLACE VIEW public.majordhome_lead_quote_revisions WITH (security_invoker = true) AS
 SELECT id,
    org_id,
    lead_quote_id,
    lead_id,
    pennylane_quote_id,
    detected_at,
    amount_ht,
    quote_label,
    quote_date,
    quote_status,
    previous_amount_ht,
    amount_delta,
    amount_delta_pct,
    source,
    anomaly_flags
   FROM majordhome.lead_quote_revisions
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND lead_id IN (SELECT majordhome.mes_leads()))
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'));

-- ── 4. Devis ────────────────────────────────────────────────────────────────

/* Facturer un SAV demande son devis accepté (FacturerSavDialog), même sans « Devis : voir ». */
CREATE OR REPLACE VIEW public.majordhome_quotes WITH (security_invoker = true) AS
 SELECT q.id,
    q.org_id,
    q.quote_number,
    q.lead_id,
    q.client_id,
    q.status,
    q.subject,
    q.validity_days,
    q.validity_date,
    q.total_ht,
    q.total_tva,
    q.total_ttc,
    q.global_discount_percent,
    q.conditions,
    q.notes_internes,
    q.sent_at,
    q.accepted_at,
    q.refused_at,
    q.quote_pdf_path,
    q.pennylane_quote_id,
    q.pennylane_synced_at,
    q.created_by,
    q.created_at,
    q.updated_at,
    COALESCE(c.first_name, l.first_name) AS client_first_name,
    COALESCE(c.last_name, l.last_name) AS client_last_name,
    COALESCE(s.societe, NULLIF(concat_ws(' '::text, c.first_name, c.last_name), ''::text), NULLIF(concat_ws(' '::text, l.first_name, l.last_name), ''::text), ''::text) AS client_display_name,
    COALESCE(c.address, l.address) AS client_address,
    COALESCE(c.postal_code, l.postal_code) AS client_postal_code,
    COALESCE(c.city, l.city) AS client_city,
    COALESCE(c.phone, l.phone) AS client_phone,
    COALESCE(c.email, l.email) AS client_email,
    l.first_name AS lead_first_name,
    l.last_name AS lead_last_name,
    l.status_id AS lead_status_id,
    q.commentaire,
    q.intervention_id,
    s.societe AS client_company_name,
    l.assigned_user_id AS lead_assigned_user_id
   FROM ((((majordhome.quotes q
     LEFT JOIN majordhome.clients c ON ((c.id = q.client_id)))
     LEFT JOIN majordhome.leads l ON ((l.id = q.lead_id)))
     LEFT JOIN majordhome.clients f ON ((f.id = COALESCE(q.client_id, l.client_id))))
     CROSS JOIN LATERAL ( SELECT
                CASE
                    WHEN ((f.id IS NULL) OR ((f.client_category)::text = ANY (ARRAY['entreprise'::text, 'public'::text]))) THEN COALESCE(NULLIF(btrim(f.company_name), ''::text), NULLIF(btrim(l.company_name), ''::text))
                    ELSE NULL::text
                END AS societe) s)
  WHERE (SELECT majordhome.lecture_interne())
    OR q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND q.id IN (SELECT majordhome.mes_devis()))
    OR (q.intervention_id IS NOT NULL AND q.org_id IN (SELECT majordhome.orgs_ou('facturation', 'emettre', 'tous')));

CREATE OR REPLACE VIEW public.majordhome_quotes_write WITH (security_invoker = true) AS
 SELECT id,
    org_id,
    quote_number,
    lead_id,
    client_id,
    status,
    subject,
    validity_days,
    validity_date,
    total_ht,
    total_tva,
    total_ttc,
    global_discount_percent,
    conditions,
    notes_internes,
    sent_at,
    accepted_at,
    refused_at,
    quote_pdf_path,
    pennylane_quote_id,
    pennylane_synced_at,
    created_by,
    created_at,
    updated_at,
    commentaire,
    intervention_id
   FROM majordhome.quotes
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND id IN (SELECT majordhome.mes_devis()));

CREATE OR REPLACE VIEW public.majordhome_quote_lines WITH (security_invoker = true) AS
 SELECT ql.id,
    ql.quote_id,
    ql.sort_order,
    ql.line_type,
    ql.supplier_product_id,
    ql.supplier_id,
    ql.designation,
    ql.description,
    ql.reference,
    ql.quantity,
    ql.unit,
    ql.purchase_price_ht,
    ql.unit_price_ht,
    ql.tva_rate,
    ql.total_ht,
    ql.total_tva,
    ql.total_ttc,
    ql.created_at,
    s.name AS supplier_name,
    ql.catalog_item_id,
    ql.brand,
    ql.discount_percent,
    ql.hide_prices,
    ql.show_specs,
    ql.caracteristiques,
    ql.kit_label,
    ql.page_break_after,
    ql.subtotal_after
   FROM (majordhome.quote_lines ql
     LEFT JOIN majordhome.suppliers s ON ((s.id = ql.supplier_id)))
  WHERE (SELECT majordhome.lecture_interne())
    OR EXISTS (SELECT 1 FROM majordhome.quotes q
        WHERE q.id = ql.quote_id
          AND (q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
          OR (q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND q.id IN (SELECT majordhome.mes_devis()))
          OR (q.intervention_id IS NOT NULL AND q.org_id IN (SELECT majordhome.orgs_ou('facturation', 'emettre', 'tous')))));

CREATE OR REPLACE VIEW public.majordhome_quote_lines_write WITH (security_invoker = true) AS
 SELECT id,
    quote_id,
    sort_order,
    line_type,
    supplier_product_id,
    supplier_id,
    designation,
    description,
    reference,
    quantity,
    unit,
    purchase_price_ht,
    unit_price_ht,
    tva_rate,
    total_ht,
    total_tva,
    total_ttc,
    created_at,
    catalog_item_id,
    brand,
    discount_percent,
    hide_prices,
    show_specs,
    caracteristiques,
    kit_label,
    page_break_after,
    subtotal_after
   FROM majordhome.quote_lines
  WHERE (SELECT majordhome.lecture_interne())
    OR EXISTS (SELECT 1 FROM majordhome.quotes q
        WHERE q.id = quote_lines.quote_id
          AND (q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
          OR (q.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND q.id IN (SELECT majordhome.mes_devis()))));

CREATE OR REPLACE VIEW public.majordhome_quotes_all WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 WITH natifs AS (
         SELECT q.id,
            q.org_id,
            q.quote_number,
            q.lead_id,
            q.client_id,
            q.status,
            q.subject,
            q.validity_days,
            q.validity_date,
            q.total_ht,
            q.total_tva,
            q.total_ttc,
            q.global_discount_percent,
            q.conditions,
            q.notes_internes,
            q.sent_at,
            q.accepted_at,
            q.refused_at,
            q.quote_pdf_path,
            q.pennylane_quote_id,
            q.pennylane_synced_at,
            q.created_by,
            q.created_at,
            q.updated_at,
            q.commentaire,
            q.intervention_id,
            COALESCE(
                CASE
                    WHEN (q.pennylane_quote_id ~ '^[0-9]+$'::text) THEN (q.pennylane_quote_id)::bigint
                    ELSE NULL::bigint
                END, ( SELECT s.pennylane_id
                   FROM majordhome.pennylane_sync s
                  WHERE ((s.org_id = q.org_id) AND (s.entity_type = 'quote'::text) AND (s.local_id = q.id))
                  ORDER BY s.updated_at DESC NULLS LAST
                 LIMIT 1)) AS pl_id
           FROM majordhome.quotes q
        )
 SELECT ('mdh:'::text || (n.id)::text) AS cle,
    'majordhome'::text AS origine,
    n.org_id,
    n.id AS quote_id,
    n.pl_id AS pennylane_quote_id,
    n.quote_number,
    n.subject,
    ((COALESCE(n.sent_at, n.created_at) AT TIME ZONE 'Europe/Paris'::text))::date AS quote_date,
    n.validity_date,
    n.total_ht,
    n.total_ttc,
    COALESCE(p.status, n.status) AS status_source,
    majordhome.devis_statut_commun(n.status, p.status) AS statut,
    n.client_id,
    n.lead_id,
    n.intervention_id,
    true AS lignes_connues,
    p.missing_since AS supprime_dans_pennylane_depuis,
    n.created_at,
    n.updated_at
   FROM (natifs n
     LEFT JOIN majordhome.pennylane_quotes p ON (((p.org_id = n.org_id) AND (p.pennylane_quote_id = n.pl_id))))
UNION ALL
 SELECT ('pl:'::text || (p.pennylane_quote_id)::text) AS cle,
    'pennylane'::text AS origine,
    p.org_id,
    NULL::uuid AS quote_id,
    p.pennylane_quote_id,
    p.quote_number,
    p.pdf_invoice_subject AS subject,
    p.quote_date,
    p.deadline AS validity_date,
    p.amount_ht AS total_ht,
    p.amount_ttc AS total_ttc,
    p.status AS status_source,
    majordhome.devis_statut_commun(NULL::text, p.status) AS statut,
    COALESCE(lien.client_id, payeur.client_id) AS client_id,
    lien.lead_id,
    NULL::uuid AS intervention_id,
    (p.lines_synced_at IS NOT NULL) AS lignes_connues,
    p.missing_since AS supprime_dans_pennylane_depuis,
    p.pl_created_at AS created_at,
    p.pl_updated_at AS updated_at
   FROM ((majordhome.pennylane_quotes p
     LEFT JOIN LATERAL ( SELECT l.id AS lead_id,
            l.client_id
           FROM (majordhome.lead_pennylane_quotes lpq
             JOIN majordhome.leads l ON (((l.id = lpq.lead_id) AND (COALESCE(l.is_deleted, false) = false))))
          WHERE ((lpq.org_id = p.org_id) AND (lpq.pennylane_quote_id = p.pennylane_quote_id) AND (lpq.ejected_at IS NULL))
          ORDER BY lpq.assigned_at DESC NULLS LAST
         LIMIT 1) lien ON (true))
     LEFT JOIN LATERAL ( SELECT (min((s.local_id)::text))::uuid AS client_id
           FROM majordhome.pennylane_sync s
          WHERE ((s.org_id = p.org_id) AND (s.entity_type = 'client'::text) AND (s.pennylane_id = p.customer_id))
         HAVING (count(DISTINCT s.local_id) = 1)) payeur ON (true))
  WHERE (NOT majordhome.devis_natif_lie(p.org_id, p.pennylane_quote_id))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (v.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND (v.quote_id IN (SELECT majordhome.mes_devis()) OR v.lead_id IN (SELECT majordhome.mes_leads())));

CREATE OR REPLACE VIEW public.majordhome_quote_lines_all WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT ('mdh:'::text || (q.id)::text) AS cle,
    'majordhome'::text AS origine,
    q.org_id,
    q.id AS quote_id,
        CASE
            WHEN (q.pennylane_quote_id ~ '^[0-9]+$'::text) THEN (q.pennylane_quote_id)::bigint
            ELSE NULL::bigint
        END AS pennylane_quote_id,
    ql.sort_order,
    ql.line_type,
    ( SELECT t.designation
           FROM majordhome.quote_lines t
          WHERE ((t.quote_id = ql.quote_id) AND (t.line_type = 'section_title'::text) AND (t.sort_order <= ql.sort_order))
          ORDER BY t.sort_order DESC
         LIMIT 1) AS chapitre,
    ql.designation,
    ql.description,
    ql.reference,
    ql.brand,
    ql.catalog_item_id,
    ql.quantity,
    ql.unit,
    ql.unit_price_ht,
    ql.discount_percent AS remise_pourcent,
    NULL::numeric AS remise_montant,
    ql.tva_rate,
    ql.total_ht,
    ql.total_tva,
    ql.total_ttc
   FROM (majordhome.quote_lines ql
     JOIN majordhome.quotes q ON ((q.id = ql.quote_id)))
UNION ALL
 SELECT ('pl:'::text || (pl.pennylane_quote_id)::text) AS cle,
    'pennylane'::text AS origine,
    pl.org_id,
    NULL::uuid AS quote_id,
    pl.pennylane_quote_id,
    pl.sort_order,
    pl.line_type,
    ( SELECT t.designation
           FROM majordhome.pennylane_quote_lines t
          WHERE ((t.org_id = pl.org_id) AND (t.pennylane_quote_id = pl.pennylane_quote_id) AND (t.line_type = 'section_title'::text) AND (t.section_rank = pl.section_rank))
         LIMIT 1) AS chapitre,
    pl.designation,
    pl.description,
    NULL::text AS reference,
    NULL::text AS brand,
    NULL::uuid AS catalog_item_id,
    pl.quantity,
    pl.unit,
    pl.unit_price_ht,
        CASE
            WHEN (pl.discount_type = 'relative'::text) THEN pl.discount_value
            ELSE NULL::numeric
        END AS remise_pourcent,
        CASE
            WHEN (pl.discount_type = 'absolute'::text) THEN pl.discount_value
            ELSE NULL::numeric
        END AS remise_montant,
    pl.tva_rate,
    pl.total_ht,
    pl.total_tva,
    pl.total_ttc
   FROM majordhome.pennylane_quote_lines pl
  WHERE (NOT majordhome.devis_natif_lie(pl.org_id, pl.pennylane_quote_id))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (v.org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND (v.quote_id IN (SELECT majordhome.mes_devis()) OR v.pennylane_quote_id IN (SELECT p.pennylane_quote_id FROM majordhome.lead_pennylane_quotes p
          WHERE p.org_id = v.org_id AND p.ejected_at IS NULL AND p.lead_id IN (SELECT majordhome.mes_leads()))));

/* Ou rattaché à un lead ou à un chantier que je vois : son numéro s’affiche sur la carte. */
CREATE OR REPLACE VIEW public.majordhome_pennylane_quotes WITH (security_invoker = true) AS
 SELECT org_id,
    pennylane_quote_id,
    quote_number,
    label,
    status,
    quote_date,
    deadline,
    amount_ht,
    amount_ttc,
    pdf_url,
    customer_id,
    customer_name,
    pdf_invoice_subject,
    archived_at,
    pl_created_at,
    pl_updated_at,
    missing_since,
    synced_at
   FROM majordhome.pennylane_quotes
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (org_id, pennylane_quote_id) IN (SELECT p.org_id, p.pennylane_quote_id FROM public.majordhome_lead_pennylane_quotes p);

CREATE OR REPLACE VIEW public.majordhome_pennylane_quote_dismissals WITH (security_invoker = true) AS
 SELECT org_id,
    pennylane_quote_id,
    reason,
    dismissed_by,
    dismissed_at
   FROM majordhome.pennylane_quote_dismissals
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens'));

CREATE OR REPLACE VIEW public.majordhome_quote_accords WITH (security_invoker = true) AS
 SELECT quote_id,
    org_id,
    envoi_id,
    envoi_at,
    envoi_par,
    canal,
    sent_to,
    sent_count,
    opened_at,
    pdf_path,
    total_ttc_centimes,
    lien_exp,
    reponse,
    repondu_at,
    signataire_nom,
    motif_refus,
    origine,
    origine_motif,
    origine_commentaire,
    repondu_par,
    accord_pdf_path,
    created_at,
    updated_at
   FROM majordhome.quote_accords
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND quote_id IN (SELECT majordhome.mes_devis()));

CREATE OR REPLACE VIEW public.majordhome_quote_accord_detail WITH (security_invoker = true) AS
 SELECT quote_id,
    org_id,
    envoi_id,
    envoi_at,
    envoi_par,
    canal,
    sent_to,
    sent_count,
    opened_at,
    pdf_path,
    pdf_sha256,
    photo,
    total_ttc_centimes,
    lien_exp,
    reponse,
    repondu_at,
    signataire_nom,
    signature_png,
    motif_refus,
    origine,
    origine_motif,
    origine_commentaire,
    repondu_par,
    ip,
    user_agent,
    accord_pdf_path,
    created_at,
    updated_at
   FROM majordhome.quote_accords
  WHERE (SELECT majordhome.lecture_interne())
    OR org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'tous'))
    OR (org_id IN (SELECT majordhome.orgs_ou('devis', 'view', 'siens')) AND quote_id IN (SELECT majordhome.mes_devis()));

-- ── 5. Les fonctions qui rendaient un lead à tout membre ────────────────────
-- Corps inchangés hors la garde de lecture.
/* Rendait la fiche entière, même pour une modification vide. */

CREATE OR REPLACE FUNCTION public.update_majordhome_lead(p_lead_id uuid, p_updates jsonb)
 RETURNS SETOF majordhome.leads
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'majordhome', 'core', 'pg_temp'
AS $function$
DECLARE
  v_lead_org_id UUID;
BEGIN
  SELECT org_id INTO v_lead_org_id
  FROM majordhome.leads
  WHERE id = p_lead_id;

  IF v_lead_org_id IS NULL THEN
    RAISE EXCEPTION 'Lead introuvable: %', p_lead_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM core.organization_members om
    WHERE om.org_id = v_lead_org_id AND om.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Acces refuse';
  END IF;

  UPDATE majordhome.leads SET
    first_name = CASE WHEN p_updates ? 'first_name' THEN NULLIF(btrim(p_updates->>'first_name'), '') ELSE first_name END,
    last_name = COALESCE(p_updates->>'last_name', last_name),
    email = CASE WHEN p_updates ? 'email' THEN NULLIF(btrim(p_updates->>'email'), '') ELSE email END,
    phone = CASE WHEN p_updates ? 'phone' THEN NULLIF(btrim(p_updates->>'phone'), '') ELSE phone END,
    phone_secondary = CASE WHEN p_updates ? 'phone_secondary' THEN NULLIF(btrim(p_updates->>'phone_secondary'), '') ELSE phone_secondary END,
    address = CASE WHEN p_updates ? 'address' THEN NULLIF(btrim(p_updates->>'address'), '') ELSE address END,
    address_complement = CASE WHEN p_updates ? 'address_complement' THEN NULLIF(btrim(p_updates->>'address_complement'), '') ELSE address_complement END,
    postal_code = CASE WHEN p_updates ? 'postal_code' THEN NULLIF(btrim(p_updates->>'postal_code'), '') ELSE postal_code END,
    city = CASE WHEN p_updates ? 'city' THEN NULLIF(btrim(p_updates->>'city'), '') ELSE city END,
    company_name = CASE WHEN p_updates ? 'company_name' THEN NULLIF(btrim(p_updates->>'company_name'), '') ELSE company_name END,
    source_id = COALESCE((p_updates->>'source_id')::UUID, source_id),
    status_id = COALESCE((p_updates->>'status_id')::UUID, status_id),
    assigned_user_id = CASE WHEN p_updates ? 'assigned_user_id' THEN (p_updates->>'assigned_user_id')::UUID ELSE assigned_user_id END,
    client_id = CASE WHEN p_updates ? 'client_id' THEN (p_updates->>'client_id')::UUID ELSE client_id END,
    project_id = CASE WHEN p_updates ? 'project_id' THEN (p_updates->>'project_id')::UUID ELSE project_id END,
    appointment_id = CASE WHEN p_updates ? 'appointment_id' THEN (p_updates->>'appointment_id')::UUID ELSE appointment_id END,
    equipment_type_id = CASE WHEN p_updates ? 'equipment_type_id' THEN (p_updates->>'equipment_type_id')::UUID ELSE equipment_type_id END,
    order_amount_ht = COALESCE((p_updates->>'order_amount_ht')::NUMERIC, order_amount_ht),
    estimated_revenue = COALESCE((p_updates->>'estimated_revenue')::NUMERIC, estimated_revenue),
    probability = COALESCE((p_updates->>'probability')::INTEGER, probability),
    call_count = COALESCE((p_updates->>'call_count')::INTEGER, call_count),
    notes = CASE WHEN p_updates ? 'notes' THEN NULLIF(btrim(p_updates->>'notes'), '') ELSE notes END,
    next_action = CASE WHEN p_updates ? 'next_action' THEN NULLIF(btrim(p_updates->>'next_action'), '') ELSE next_action END,
    lost_reason = CASE WHEN p_updates ? 'lost_reason' THEN p_updates->>'lost_reason' ELSE lost_reason END,
    next_action_date = CASE WHEN p_updates ? 'next_action_date' THEN (p_updates->>'next_action_date')::DATE ELSE next_action_date END,
    created_date = CASE WHEN p_updates ? 'created_date' THEN (p_updates->>'created_date')::DATE ELSE created_date END,
    converted_date = CASE WHEN p_updates ? 'converted_date' THEN (p_updates->>'converted_date')::DATE ELSE converted_date END,
    appointment_date = CASE WHEN p_updates ? 'appointment_date' THEN (p_updates->>'appointment_date')::DATE ELSE appointment_date END,
    quote_sent_date = CASE WHEN p_updates ? 'quote_sent_date' THEN (p_updates->>'quote_sent_date')::DATE ELSE quote_sent_date END,
    won_date = CASE WHEN p_updates ? 'won_date' THEN (p_updates->>'won_date')::DATE ELSE won_date END,
    estimated_date = CASE WHEN p_updates ? 'estimated_date' THEN (p_updates->>'estimated_date')::DATE ELSE estimated_date END,
    last_call_date = CASE WHEN p_updates ? 'last_call_date' THEN (p_updates->>'last_call_date')::TIMESTAMPTZ ELSE last_call_date END,
    is_deleted = COALESCE((p_updates->>'is_deleted')::BOOLEAN, is_deleted),
    external_id = COALESCE(p_updates->>'external_id', external_id),
    external_source = COALESCE(p_updates->>'external_source', external_source),
    external_data = CASE WHEN p_updates ? 'external_data' THEN (p_updates->'external_data') ELSE external_data END,
    chantier_status = CASE WHEN p_updates ? 'chantier_status' THEN p_updates->>'chantier_status' ELSE chantier_status END,
    equipment_order_status = CASE WHEN p_updates ? 'equipment_order_status' THEN p_updates->>'equipment_order_status' ELSE equipment_order_status END,
    materials_order_status = CASE WHEN p_updates ? 'materials_order_status' THEN p_updates->>'materials_order_status' ELSE materials_order_status END,
    pennylane_quote_id = CASE WHEN p_updates ? 'pennylane_quote_id' THEN NULLIF(p_updates->>'pennylane_quote_id', '')::BIGINT ELSE pennylane_quote_id END,
    chantier_notes = CASE WHEN p_updates ? 'chantier_notes' THEN p_updates->>'chantier_notes' ELSE chantier_notes END,
    is_long_term_project = COALESCE((p_updates->>'is_long_term_project')::BOOLEAN, is_long_term_project),
    long_term_started_at = CASE WHEN p_updates ? 'long_term_started_at' THEN NULLIF(p_updates->>'long_term_started_at', '')::TIMESTAMPTZ ELSE long_term_started_at END,
    long_term_notes = CASE WHEN p_updates ? 'long_term_notes' THEN p_updates->>'long_term_notes' ELSE long_term_notes END,
    planned_team_size = CASE WHEN p_updates ? 'planned_team_size' THEN NULLIF(p_updates->>'planned_team_size', '')::SMALLINT ELSE planned_team_size END,
    planned_days = CASE WHEN p_updates ? 'planned_days' THEN NULLIF(p_updates->>'planned_days', '')::SMALLINT ELSE planned_days END,
    project_family_key = CASE WHEN p_updates ? 'project_family_key' THEN NULLIF(btrim(p_updates->>'project_family_key'), '') ELSE project_family_key END,
    latitude = CASE WHEN p_updates ? 'latitude' THEN NULLIF(p_updates->>'latitude', '')::DOUBLE PRECISION ELSE latitude END,
    longitude = CASE WHEN p_updates ? 'longitude' THEN NULLIF(p_updates->>'longitude', '')::DOUBLE PRECISION ELSE longitude END,
    geocoded_at = CASE WHEN p_updates ? 'geocoded_at' THEN NULLIF(p_updates->>'geocoded_at', '')::TIMESTAMPTZ ELSE geocoded_at END,
    zone = CASE WHEN p_updates ? 'zone' THEN NULLIF(btrim(p_updates->>'zone'), '') ELSE zone END,
    last_call_result = CASE WHEN p_updates ? 'last_call_result' THEN NULLIF(btrim(p_updates->>'last_call_result'), '') ELSE last_call_result END,
    last_followup_date = CASE WHEN p_updates ? 'last_followup_date' THEN NULLIF(p_updates->>'last_followup_date', '')::TIMESTAMPTZ ELSE last_followup_date END,
    followup_count = COALESCE((p_updates->>'followup_count')::INTEGER, followup_count),
    email_sent = COALESCE((p_updates->>'email_sent')::BOOLEAN, email_sent),
    updated_at = COALESCE((p_updates->>'updated_at')::TIMESTAMPTZ, NOW())
  WHERE id = p_lead_id;

  -- L'écriture est jugée par leads_garde_droits ; la fiche n'est rendue qu'à qui peut la voir.
  RETURN QUERY SELECT l.* FROM majordhome.leads l
   WHERE l.id = p_lead_id
     AND (auth.uid() IS NULL OR majordhome.role_can_sur(l.org_id, 'pipeline', 'view', l.id IN (SELECT majordhome.mes_leads())));
END;
$function$;


/* Chercher un lead où rattacher un devis : seulement parmi ceux que je vois. */

CREATE OR REPLACE FUNCTION public.lead_search_for_attach(p_org_id uuid, p_term text DEFAULT NULL::text, p_client_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(id uuid, first_name text, last_name text, city text, status_label text, client_match boolean, matched_tokens integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
WITH tokens AS (
  SELECT t FROM unnest(majordhome.lead_search_tokens(p_term)) AS t
),
leads AS (
  SELECT l.id, l.first_name, l.last_name, l.city, l.client_id, l.status_id, l.created_at,
         lower(public.unaccent(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, ''))) AS nm
  FROM majordhome.leads l
  WHERE l.org_id = p_org_id
    AND coalesce(l.is_deleted, false) = false
    AND (auth.uid() IS NULL OR l.id IN (SELECT v.id FROM public.majordhome_leads v WHERE v.org_id = p_org_id))
),
scored AS (
  SELECT l.id, l.first_name, l.last_name, l.city, s.label AS status_label, l.created_at,
         -- IS TRUE : un lead sans client_id donnerait NULL, trié AVANT true en DESC.
         (p_client_id IS NOT NULL AND l.client_id = p_client_id) IS TRUE AS client_match,
         (SELECT count(*) FROM tokens WHERE l.nm LIKE '%' || tokens.t || '%')::integer AS matched_tokens
  FROM leads l
  LEFT JOIN majordhome.statuses s ON s.id = l.status_id
)
SELECT id, first_name, last_name, city, status_label, client_match, matched_tokens
FROM scored
WHERE client_match OR matched_tokens > 0
ORDER BY client_match DESC, matched_tokens DESC, created_at DESC
LIMIT greatest(1, least(coalesce(p_limit, 20), 50));
$function$;


/* `p_tous` ne lève plus la portée : le contrôle des doublons passe par lead_doublons. */

CREATE OR REPLACE FUNCTION public.lead_search(p_org_id uuid, p_term text, p_status_ids uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 10, p_tous boolean DEFAULT false)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, phone text, city text, postal_code text, address text, client_id uuid, status_id uuid, status_label text, status_color text, source_name text, created_at timestamp with time zone, assigned_user_id uuid, suivi_par text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
WITH tokens AS (
  SELECT t FROM unnest(majordhome.lead_search_tokens(p_term)) AS t
),
droit AS MATERIALIZED (
  SELECT CASE WHEN auth.uid() IS NULL THEN 'tous' ELSE majordhome.portee(p_org_id, 'pipeline', 'view') END AS portee
),
leads AS (
  SELECT l.*,
         -- Meule de foin : identité + contact + ville, sans accent ni casse. Le téléphone
         -- est présent tel que stocké (« 06 10 36 56 72 ») ET en chiffres seuls, pour
         -- qu'une saisie « 0610365672 » le trouve aussi.
         lower(public.unaccent(concat_ws(' ',
           l.first_name, l.last_name, l.email, l.phone,
           regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'),
           l.city
         ))) AS hay
  FROM majordhome.leads l
  WHERE l.org_id = p_org_id
    AND coalesce(l.is_deleted, false) = false
    AND (p_status_ids IS NULL OR l.status_id = ANY (p_status_ids))
    AND ((SELECT portee FROM droit) = 'tous'
         OR ((SELECT portee FROM droit) = 'siens'
             AND l.assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales(p_org_id))))
)
SELECT l.id, l.first_name, l.last_name, l.email, l.phone, l.city, l.postal_code, l.address,
       l.client_id, l.status_id, s.label AS status_label, s.color AS status_color,
       src.name AS source_name, l.created_at, l.assigned_user_id, c.full_name AS suivi_par
FROM leads l
LEFT JOIN majordhome.statuses s     ON s.id = l.status_id
LEFT JOIN majordhome.sources  src   ON src.id = l.source_id
LEFT JOIN majordhome.commercials c  ON c.id = l.assigned_user_id
WHERE EXISTS (SELECT 1 FROM tokens)
  AND NOT EXISTS (SELECT 1 FROM tokens WHERE l.hay NOT LIKE '%' || tokens.t || '%')
ORDER BY l.created_at DESC
LIMIT greatest(1, least(coalesce(p_limit, 10), 50));
$function$;


/* L'aperçu d'un segment rend des noms et des e-mails : réservé à qui voit les campagnes. */

CREATE OR REPLACE FUNCTION public.mail_segment_compile(p_filters jsonb, p_campaign_name text DEFAULT NULL::text, p_org_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'majordhome'
AS $function$
DECLARE
  v_audience text;
  v_select text;
  v_from text;
  v_where text[] := ARRAY[]::text[];
  v_order text := '';
  v_limit text := '';
  v_base jsonb;
  v_attrs jsonb;
  v_hist jsonb;
  v_limits jsonb;
  v_arr text[];
  v_uuids uuid[];
  v_str text;
  v_int integer;
  v_upstream_ids uuid[];
  v_pl_keys text[];
  v_status_clause text;
BEGIN
  -- ===== SECURITY CHECK (P0.0.9) =====
  IF auth.uid() IS NOT NULL THEN
    IF p_org_id IS NULL THEN
      RAISE EXCEPTION 'org_id required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM core.organization_members om
      WHERE om.org_id = p_org_id AND om.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Acces refuse';
    END IF;
    IF majordhome.role_can(p_org_id, 'campagnes', 'view') IS NOT TRUE THEN
      RAISE EXCEPTION 'droit_campagnes_voir' USING ERRCODE = '42501', HINT = 'Vos droits n''ouvrent pas les campagnes.';
    END IF;
  END IF;
  -- ===================================

  v_audience := COALESCE(p_filters->>'audience', 'clients');
  v_base := COALESCE(p_filters->'base', '{}'::jsonb);
  v_attrs := COALESCE(p_filters->'attributes', '{}'::jsonb);
  v_hist := COALESCE(p_filters->'mailing_history', '{"exclude_current_campaign":true}'::jsonb);
  v_limits := COALESCE(p_filters->'limits', '{}'::jsonb);

  IF v_audience = 'clients' THEN
    v_select := 'SELECT c.id, c.first_name, c.last_name, c.display_name, c.email, c.pellets_total_token';
    v_from := 'FROM majordhome.clients c';
    v_where := array_append(v_where, 'c.is_archived = false');
    v_where := array_append(v_where, 'c.mail_optin = true');
    v_where := array_append(v_where, 'c.email_unsubscribed_at IS NULL');
    v_where := array_append(v_where, 'c.email IS NOT NULL AND c.email <> '''' ');
    IF p_org_id IS NOT NULL THEN
      v_where := array_append(v_where, format('c.org_id = %L', p_org_id));
    END IF;

    IF v_base->>'kind' = 'has_contract' THEN
      v_arr := ARRAY(SELECT jsonb_array_elements_text(v_base->'contract_statuses'));
      IF array_length(v_arr, 1) > 0 THEN
        v_where := array_append(v_where, format('c.id IN (SELECT DISTINCT co.client_id FROM majordhome.contracts co WHERE co.status::text = ANY(%L::text[]))', v_arr));
      END IF;
      IF (v_base->>'exclude_with_active')::boolean IS TRUE THEN
        v_where := array_append(v_where, 'c.id NOT IN (SELECT DISTINCT co.client_id FROM majordhome.contracts co WHERE co.status::text = ''active'')');
      END IF;
    ELSIF v_base->>'kind' = 'no_contract' THEN
      v_where := array_append(v_where, 'c.id NOT IN (SELECT DISTINCT co.client_id FROM majordhome.contracts co)');
    END IF;

    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'cities'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.city = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'postal_codes'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.postal_code = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'housing_types'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.housing_type::text = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'dpe_ratings'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.dpe_rating::text = ANY(%L::text[])', v_arr)); END IF;
    v_int := NULLIF(v_attrs->>'surface_min', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('c.surface >= %s', v_int)); END IF;
    v_int := NULLIF(v_attrs->>'construction_year_max', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('c.construction_year <= %s', v_int)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'lead_sources'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.lead_source = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'tags_any'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.tags && %L::text[]', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'tags_all'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('c.tags @> %L::text[]', v_arr)); END IF;
    -- NOUVEAU : exclusion par tag (isolation, ex. 'public' = mairies). NULL-safe : un client
    -- sans tag (tags=NULL) est conservé (COALESCE vers tableau vide).
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'tags_exclude'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('NOT (COALESCE(c.tags, ''{}''::text[]) && %L::text[])', v_arr)); END IF;
    v_str := v_attrs#>>'{created_between,from}';
    IF v_str IS NOT NULL AND v_str <> '' THEN v_where := array_append(v_where, format('c.created_at >= %L', v_str)); END IF;
    v_str := v_attrs#>>'{created_between,to}';
    IF v_str IS NOT NULL AND v_str <> '' THEN v_where := array_append(v_where, format('c.created_at <= %L', v_str)); END IF;
    v_uuids := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'equipment_type_ids')::uuid);
    IF array_length(v_uuids, 1) > 0 THEN
      v_where := array_append(v_where, format('c.id IN (SELECT DISTINCT co.client_id FROM majordhome.contracts co JOIN majordhome.contract_equipments ce ON ce.contract_id = co.id JOIN majordhome.equipments e ON e.id = ce.equipment_id WHERE e.equipment_type_id = ANY(%L::uuid[]))', v_uuids));
    END IF;

    IF COALESCE((v_hist->>'exclude_current_campaign')::boolean, true) AND p_campaign_name IS NOT NULL THEN
      v_where := array_append(v_where, format('c.id NOT IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.campaign_name = %L)', p_campaign_name));
    END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_hist->'exclude_campaigns'));
    IF array_length(v_arr, 1) > 0 THEN
      v_int := NULLIF(v_hist->>'exclude_within_days', '')::integer;
      IF v_int IS NOT NULL THEN
        v_where := array_append(v_where, format('c.id NOT IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.campaign_name = ANY(%L::text[]) AND ml.sent_at > NOW() - INTERVAL ''%s days'')', v_arr, v_int));
      ELSE
        v_where := array_append(v_where, format('c.id NOT IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.campaign_name = ANY(%L::text[]))', v_arr));
      END IF;
    END IF;
    v_int := NULLIF(v_hist->>'cooldown_any_campaign_days', '')::integer;
    IF v_int IS NOT NULL THEN
      v_where := array_append(v_where, format('c.id NOT IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.sent_at > NOW() - INTERVAL ''%s days'')', v_int));
    END IF;
    v_str := v_hist->>'include_opened_campaign';
    IF v_str IS NOT NULL AND v_str <> '' THEN
      v_where := array_append(v_where, format('c.id IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.campaign_name = %L AND ml.opened_at IS NOT NULL)', v_str));
    END IF;
    v_str := v_hist->>'include_clicked_campaign';
    IF v_str IS NOT NULL AND v_str <> '' THEN
      v_where := array_append(v_where, format('c.id IN (SELECT ml.client_id FROM majordhome.mailing_logs ml WHERE ml.client_id IS NOT NULL AND ml.campaign_name = %L AND ml.clicked_at IS NOT NULL)', v_str));
    END IF;

  ELSIF v_audience = 'leads' THEN
    v_select := 'SELECT l.id, l.first_name, l.last_name, l.first_name AS display_name, l.email, NULL::text AS pellets_total_token';
    v_from := 'FROM majordhome.leads l';
    v_where := array_append(v_where, 'l.email_unsubscribed_at IS NULL');
    v_where := array_append(v_where, 'l.email IS NOT NULL AND l.email <> '''' ');
    v_where := array_append(v_where, '(l.is_deleted IS NULL OR l.is_deleted = false)');
    IF p_org_id IS NOT NULL THEN
      v_where := array_append(v_where, format('l.org_id = %L', p_org_id));
    END IF;

    v_uuids := ARRAY(SELECT jsonb_array_elements_text(v_base->'status_ids')::uuid);
    IF array_length(v_uuids, 1) > 0 THEN
      IF p_org_id IS NOT NULL THEN
        SELECT
          COALESCE(array_agg(s.id) FILTER (WHERE s.label NOT IN ('Devis envoyé','Gagné','Perdu')), '{}'::uuid[]),
          COALESCE(array_agg(CASE s.label WHEN 'Devis envoyé' THEN 'devis_envoye' WHEN 'Gagné' THEN 'gagne' WHEN 'Perdu' THEN 'perdu' END) FILTER (WHERE s.label IN ('Devis envoyé','Gagné','Perdu')), '{}'::text[])
        INTO v_upstream_ids, v_pl_keys
        FROM majordhome.statuses s WHERE s.id = ANY(v_uuids);
      ELSE
        v_upstream_ids := v_uuids;
        v_pl_keys := '{}'::text[];
      END IF;
      v_status_clause := '';
      IF array_length(v_upstream_ids, 1) > 0 THEN
        v_status_clause := format('l.status_id = ANY(%L::uuid[])', v_upstream_ids);
      END IF;
      IF array_length(v_pl_keys, 1) > 0 THEN
        IF v_status_clause <> '' THEN v_status_clause := v_status_clause || ' OR '; END IF;
        v_status_clause := v_status_clause || format('l.id IN (SELECT kc.lead_id FROM public.majordhome_kanban_cards kc WHERE kc.org_id = %L AND kc.column_key = ANY(%L::text[]))', p_org_id, v_pl_keys);
      END IF;
      IF v_status_clause <> '' THEN
        v_where := array_append(v_where, '(' || v_status_clause || ')');
      END IF;
    END IF;
    v_int := NULLIF(v_base->>'days_in_status_min', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.status_changed_at <= NOW() - INTERVAL ''%s days''', v_int)); END IF;
    v_int := NULLIF(v_base->>'days_in_status_max', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.status_changed_at >= NOW() - INTERVAL ''%s days''', v_int)); END IF;
    v_int := NULLIF(v_base->>'days_since_quote_min', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.quote_sent_date <= CURRENT_DATE - %s', v_int)); END IF;
    v_int := NULLIF(v_base->>'days_since_quote_max', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.quote_sent_date >= CURRENT_DATE - %s', v_int)); END IF;
    v_int := NULLIF(v_base->>'days_since_appointment_min', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.appointment_date <= CURRENT_DATE - %s', v_int)); END IF;
    v_int := NULLIF(v_base->>'days_since_appointment_max', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.appointment_date >= CURRENT_DATE - %s', v_int)); END IF;

    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'cities'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.city = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'postal_codes'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.postal_code = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'zones'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.zone = ANY(%L::text[])', v_arr)); END IF;
    v_uuids := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'equipment_type_ids')::uuid);
    IF array_length(v_uuids, 1) > 0 THEN v_where := array_append(v_where, format('l.equipment_type_id = ANY(%L::uuid[])', v_uuids)); END IF;
    v_uuids := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'source_ids')::uuid);
    IF array_length(v_uuids, 1) > 0 THEN v_where := array_append(v_where, format('l.source_id = ANY(%L::uuid[])', v_uuids)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'meta_campaign_ids'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.meta_campaign_id = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'meta_adset_ids'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.meta_adset_id = ANY(%L::text[])', v_arr)); END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'meta_ad_ids'));
    IF array_length(v_arr, 1) > 0 THEN v_where := array_append(v_where, format('l.meta_ad_id = ANY(%L::text[])', v_arr)); END IF;
    v_uuids := ARRAY(SELECT jsonb_array_elements_text(v_attrs->'assigned_user_ids')::uuid);
    IF array_length(v_uuids, 1) > 0 THEN v_where := array_append(v_where, format('l.assigned_user_id = ANY(%L::uuid[])', v_uuids)); END IF;
    v_int := NULLIF(v_attrs->>'estimated_revenue_min', '')::integer;
    IF v_int IS NOT NULL THEN v_where := array_append(v_where, format('l.estimated_revenue >= %s', v_int)); END IF;
    v_str := v_attrs#>>'{created_between,from}';
    IF v_str IS NOT NULL AND v_str <> '' THEN v_where := array_append(v_where, format('l.created_at >= %L', v_str)); END IF;
    v_str := v_attrs#>>'{created_between,to}';
    IF v_str IS NOT NULL AND v_str <> '' THEN v_where := array_append(v_where, format('l.created_at <= %L', v_str)); END IF;

    IF COALESCE((v_hist->>'exclude_current_campaign')::boolean, true) AND p_campaign_name IS NOT NULL THEN
      v_where := array_append(v_where, format('l.id NOT IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.campaign_name = %L)', p_campaign_name));
    END IF;
    v_arr := ARRAY(SELECT jsonb_array_elements_text(v_hist->'exclude_campaigns'));
    IF array_length(v_arr, 1) > 0 THEN
      v_int := NULLIF(v_hist->>'exclude_within_days', '')::integer;
      IF v_int IS NOT NULL THEN
        v_where := array_append(v_where, format('l.id NOT IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.campaign_name = ANY(%L::text[]) AND ml.sent_at > NOW() - INTERVAL ''%s days'')', v_arr, v_int));
      ELSE
        v_where := array_append(v_where, format('l.id NOT IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.campaign_name = ANY(%L::text[]))', v_arr));
      END IF;
    END IF;
    v_int := NULLIF(v_hist->>'cooldown_any_campaign_days', '')::integer;
    IF v_int IS NOT NULL THEN
      v_where := array_append(v_where, format('l.id NOT IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.sent_at > NOW() - INTERVAL ''%s days'')', v_int));
    END IF;
    v_str := v_hist->>'include_opened_campaign';
    IF v_str IS NOT NULL AND v_str <> '' THEN
      v_where := array_append(v_where, format('l.id IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.campaign_name = %L AND ml.opened_at IS NOT NULL)', v_str));
    END IF;
    v_str := v_hist->>'include_clicked_campaign';
    IF v_str IS NOT NULL AND v_str <> '' THEN
      v_where := array_append(v_where, format('l.id IN (SELECT ml.lead_id FROM majordhome.mailing_logs ml WHERE ml.lead_id IS NOT NULL AND ml.campaign_name = %L AND ml.clicked_at IS NOT NULL)', v_str));
    END IF;

  ELSE
    RAISE EXCEPTION 'Invalid audience: %', v_audience;
  END IF;

  CASE COALESCE(v_limits->>'order_by', 'recency_desc')
    WHEN 'recency_desc' THEN v_order := ' ORDER BY ' || (CASE WHEN v_audience = 'clients' THEN 'c.created_at DESC' ELSE 'l.created_at DESC' END);
    WHEN 'recency_asc' THEN v_order := ' ORDER BY ' || (CASE WHEN v_audience = 'clients' THEN 'c.created_at ASC' ELSE 'l.created_at ASC' END);
    WHEN 'city' THEN v_order := ' ORDER BY ' || (CASE WHEN v_audience = 'clients' THEN 'c.city NULLS LAST, c.last_name' ELSE 'l.city NULLS LAST, l.last_name' END);
    WHEN 'random' THEN v_order := ' ORDER BY random()';
    ELSE v_order := ' ORDER BY ' || (CASE WHEN v_audience = 'clients' THEN 'c.created_at DESC' ELSE 'l.created_at DESC' END);
  END CASE;

  v_int := NULLIF(v_limits->>'max', '')::integer;
  IF v_int IS NOT NULL AND v_int > 0 THEN
    v_limit := format(' LIMIT %s', v_int);
  END IF;

  RETURN v_select || ' ' || v_from || ' WHERE ' || array_to_string(v_where, ' AND ') || v_order || v_limit;
END;
$function$;


-- ── 6. Fichiers : PDF des devis, photos des visites techniques ──────────────
-- Devis : <entreprise>/<devis>.pdf, <entreprise>/envois/<devis>/…, <entreprise>/accords/<devis>/…
DROP POLICY IF EXISTS quotes_org_select ON storage.objects;
CREATE POLICY quotes_org_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'quotes'
    AND ((storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_ou('devis', 'view', 'tous') o)
      OR ((storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_ou('devis', 'view', 'siens') o)
        AND COALESCE((storage.foldername(name))[3], split_part(storage.filename(name), '.', 1)) IN (SELECT d::text FROM majordhome.mes_devis() d))));
-- Visites : <entreprise>/<lead>/…
DROP POLICY IF EXISTS org_members_select_technical_visits ON storage.objects;
CREATE POLICY org_members_select_technical_visits ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'technical-visits'
    AND ((storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_ou('pipeline', 'view', 'tous') o)
      OR ((storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_ou('pipeline', 'view', 'siens') o)
        AND (storage.foldername(name))[2] IN (SELECT l::text FROM majordhome.mes_leads() l))
      OR (storage.foldername(name))[2] IN (SELECT l::text FROM majordhome.leads_de_mes_chantiers() l)));

-- ── 7. Droits d'exécution ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION majordhome.mes_devis()              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.leads_de_mes_chantiers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.mes_devis()              TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.leads_de_mes_chantiers() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
