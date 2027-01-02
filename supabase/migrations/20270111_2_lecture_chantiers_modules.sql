-- ============================================================================
-- 20270111_2 — Droits, lot 4 (suite) : chantiers, boutique, campagnes, cédants, prospection, visibilité
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 17. Ce que l'écran cachait, la base
-- ne le rend plus. Un chantier suit « Chantiers : voir » (aucun, les siens, tous) ET « Voir avant la pose ».
--
-- S'applique APRÈS 20270111_1, le site et l'edge pennylane-proxy.
-- Le dossier du client (contrats, entretiens, SAV, certificats, factures) se lit en entier, ou pas du tout :
-- la fiche du client le montre, et l'anti-doublon, la clôture et la programmation le relisent à chaque geste.
-- En cacher une partie ferait créer un second contrat ou une seconde carte.
-- Répétée : scripts/migration-rehearsal/assert-droits-lecture-modules.sql.
-- Retour arrière : reposer les définitions précédentes.
-- ============================================================================

-- ── 1. Chantiers ────────────────────────────────────────────────────────────
/* Les chantiers que je vois. Seule définition en base (chantiersVisibles, src/lib/perimetre.js). */
CREATE OR REPLACE FUNCTION majordhome.chantiers_visibles()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT ch.id FROM majordhome.chantiers ch
   WHERE (ch.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'view', 'tous'))
          OR (ch.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'view', 'siens'))
              AND (ch.lead_id IN (SELECT majordhome.mes_leads())
                   OR ch.id IN (SELECT p.chantier_id FROM majordhome.orgs_ou('chantiers', 'view', 'siens') o
                                 CROSS JOIN LATERAL majordhome.mes_poses_au_planning(o) p WHERE p.chantier_id IS NOT NULL))))
     AND (ch.chantier_status IN ('planification', 'realise')   -- au planning, ou fait (ETAPES_POSEES)
          OR ch.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'avant_pose', 'tous')));
$function$;

/* Leads dont je vois un chantier : leurs devis Pennylane et leur fiche technique (20270110_2). */
CREATE OR REPLACE FUNCTION majordhome.leads_de_mes_chantiers()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT ch.lead_id FROM majordhome.chantiers ch
   WHERE ch.lead_id IS NOT NULL AND ch.id IN (SELECT majordhome.chantiers_visibles());
$function$;
REVOKE ALL ON FUNCTION majordhome.chantiers_visibles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.chantiers_visibles() TO authenticated, service_role;

CREATE OR REPLACE VIEW public.majordhome_chantiers WITH (security_invoker = true) AS
 SELECT c.id,
    c.org_id,
    l.first_name,
    l.last_name,
    l.company_name,
    l.email,
    l.phone,
    l.address,
    l.postal_code,
    l.city,
    l.order_amount_ht,
    l.estimated_revenue,
    c.chantier_status,
    c.equipment_order_status,
    c.materials_order_status,
    c.estimated_date,
    c.planification_date,
    c.chantier_notes,
    c.won_date,
    l.client_id,
    l.project_id,
    l.assigned_user_id,
    c.equipment_type_id,
    c.pv_reception_path,
    c.updated_at,
    c.created_at,
    pet.label AS equipment_type_label,
    pet.category AS equipment_type_category,
    l.pennylane_quote_id,
    COALESCE(s.validated_sum, (0)::numeric) AS linked_quotes_amount_ht,
    rdv.next_rdv_date,
    COALESCE(rdv.has_active_rdv, false) AS has_active_rdv,
    COALESCE(s.validated_count, (0)::bigint) AS validated_quotes_count,
    c.planned_team_size,
    c.planned_days,
    c.lead_id,
    c.label,
    COALESCE(s.quotes_count, (0)::bigint) AS quotes_count,
    COALESCE(((s.validated_count > 0) AND (s.invoiced_count = s.validated_count)), false) AS is_invoiced,
    ( SELECT count(*) AS count
           FROM majordhome.chantiers c2
          WHERE (c2.lead_id = c.lead_id)) AS lead_chantiers_count,
    COALESCE(c.realized_date, rdv.last_rdv_date) AS realized_date,
    pv.sent_at AS pv_sent_at,
    pv.signed_at AS pv_signed_at,
    COALESCE(((pv.signed_at IS NOT NULL) AND (pv.reception_type = 'avec_reserves'::text)), false) AS pv_avec_reserves,
    pv.levee_signed_at AS pv_reserves_levees_at,
    c.pv_levee_path
   FROM (((((majordhome.chantiers c
     JOIN majordhome.leads l ON (((l.id = c.lead_id) AND (l.is_deleted = false))))
     LEFT JOIN majordhome.pricing_equipment_types pet ON ((pet.id = c.equipment_type_id)))
     LEFT JOIN majordhome.chantier_quote_stats s ON ((s.chantier_id = c.id)))
     LEFT JOIN majordhome.chantier_pv pv ON ((pv.chantier_id = c.id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(min(a.scheduled_date) FILTER (WHERE (a.scheduled_date >= CURRENT_DATE)), min(a.scheduled_date)) AS next_rdv_date,
            max(a.scheduled_date) AS last_rdv_date,
            bool_or(true) AS has_active_rdv
           FROM majordhome.appointments a
          WHERE ((a.chantier_id = c.id) AND (a.appointment_type = 'installation'::text) AND (a.status <> ALL (ARRAY['cancelled'::text, 'no_show'::text])))) rdv ON (true))
  WHERE (SELECT majordhome.lecture_interne())
    OR c.id IN (SELECT majordhome.chantiers_visibles());

CREATE OR REPLACE VIEW public.majordhome_chantiers_write WITH (security_invoker = true) AS
 SELECT id,
    org_id,
    lead_id,
    client_id,
    label,
    chantier_status,
    equipment_order_status,
    materials_order_status,
    estimated_date,
    planification_date,
    won_date,
    chantier_notes,
    pv_reception_path,
    planned_team_size,
    planned_days,
    equipment_type_id,
    sort_order,
    created_at,
    updated_at,
    realized_date,
    pv_levee_path
   FROM majordhome.chantiers
  WHERE (SELECT majordhome.lecture_interne())
    OR chantiers.id IN (SELECT majordhome.chantiers_visibles());

CREATE OR REPLACE VIEW public.majordhome_chantier_pv WITH (security_invoker = true) AS
 SELECT chantier_id,
    org_id,
    sent_at,
    sent_to,
    sent_by,
    sent_count,
    opened_at,
    signed_at,
    signataire_nom,
    signature_png,
    reception_type,
    reserves_nature,
    reserves_travaux,
    info_recues,
    notices_recues,
    entretien_recues,
    created_at,
    updated_at,
    gabarit,
    points_entreprise,
    prepare_at,
    prepare_par,
    devis,
    points_client,
    reserves_reponse,
    reserves_echeance,
    reserves_repondu_at,
    reserves_repondu_par,
    levee_demandee_at,
    levee_sent_to,
    levee_sent_count,
    levee_signed_at,
    levee_signataire_nom,
    levee_signature_png,
    observation
   FROM majordhome.chantier_pv pv
  WHERE (SELECT majordhome.lecture_interne())
    OR pv.chantier_id IN (SELECT majordhome.chantiers_visibles());

CREATE OR REPLACE VIEW public.majordhome_chantier_line_receptions WITH (security_invoker = true) AS
 SELECT id,
    org_id,
    chantier_id,
    pennylane_quote_id,
    pennylane_line_id,
    line_label,
    line_unit_price_ht,
    line_vat_rate,
    line_quantity_total,
    quantity_received,
    received_at,
    received_by,
    notes,
    fae_link_id,
    created_at
   FROM majordhome.chantier_line_receptions
  WHERE (SELECT majordhome.lecture_interne())
    OR chantier_id IN (SELECT majordhome.chantiers_visibles());

/* Journal : les fiches de chantier suivent le droit des chantiers, comme celles des leads (20270110_2). Un chantier
   supprimé n'a plus de ligne à comparer : sa trace reste à qui voit tous les chantiers. */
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
   FROM majordhome.audit_log a
     LEFT JOIN profiles p ON p.id = a.changed_by
  WHERE (SELECT majordhome.lecture_interne())
    OR a.table_name NOT IN ('leads', 'chantiers')
    OR (a.table_name = 'leads' AND (a.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'))
        OR (a.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'siens')) AND a.record_id IN (SELECT majordhome.mes_leads()))))
    OR (a.table_name = 'chantiers' AND (a.record_id IN (SELECT majordhome.chantiers_visibles())
        OR (a.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'view', 'tous')) AND a.org_id IN (SELECT majordhome.orgs_ou('chantiers', 'avant_pose', 'tous')))));

-- ── 2. Le chiffre programmé (Planning, Accueil) ─────────────────────────────
-- Montants des chantiers et des contrats de la période : « Planning : voir le chiffre programmé ».
-- SECURITY DEFINER avec garde : le chiffre porte sur tous les chantiers, même pour qui n'en voit que les siens.

CREATE OR REPLACE FUNCTION public.planning_ca_affaires(p_core_org_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  WITH org AS (
    SELECT o.id FROM majordhome.organizations o WHERE o.core_org_id = p_core_org_id
       AND majordhome.role_can(p_core_org_id, 'planning', 'chiffre')
  ),
  affiches AS (
    SELECT DISTINCT a.appointment_type, a.chantier_id, a.intervention_id
    FROM majordhome.appointments a
    JOIN org ON org.id = a.org_id
    WHERE a.scheduled_date BETWEEN p_from AND p_to
      AND a.status NOT IN ('cancelled', 'no_show')
      AND ((a.appointment_type = 'installation' AND a.chantier_id IS NOT NULL)
        OR (a.appointment_type = 'maintenance' AND a.intervention_id IS NOT NULL))
  ),
  rdvs AS (
    SELECT a.id, a.appointment_type, a.scheduled_date, a.status, a.chantier_id, a.intervention_id
    FROM majordhome.appointments a
    JOIN org ON org.id = a.org_id
    WHERE (a.appointment_type = 'installation'
           AND a.chantier_id IN (SELECT f.chantier_id FROM affiches f WHERE f.appointment_type = 'installation'))
       OR (a.appointment_type = 'maintenance'
           AND a.intervention_id IN (SELECT f.intervention_id FROM affiches f WHERE f.appointment_type = 'maintenance'))
  ),
  chantiers AS (
    SELECT c.id, c.validated_quotes_count, c.linked_quotes_amount_ht, c.order_amount_ht, c.estimated_revenue
    FROM public.majordhome_chantiers c
    WHERE c.org_id = p_core_org_id
      AND c.id IN (SELECT f.chantier_id FROM affiches f WHERE f.appointment_type = 'installation')
  ),
  contrats AS (
    SELECT i.id AS intervention_id, ct.amount,
           COALESCE((SELECT jsonb_agg(cat.default_vat_rate)
                     FROM majordhome.contract_equipments x
                     JOIN majordhome.equipments e ON e.id = x.equipment_id
                     LEFT JOIN majordhome.equipment_categories cat ON cat.id = e.category_id
                     WHERE x.contract_id = ct.id), '[]'::jsonb) AS taux
    FROM majordhome.interventions i
    JOIN majordhome.contracts ct ON ct.id = i.contract_id
    WHERE ct.org_id = p_core_org_id
      AND i.id IN (SELECT f.intervention_id FROM affiches f WHERE f.appointment_type = 'maintenance')
  )
  SELECT jsonb_build_object(
    'rdvs', COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM rdvs r), '[]'::jsonb),
    'chantiers', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM chantiers c), '[]'::jsonb),
    'contrats', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM contrats c), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public.planning_ca_affaires(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planning_ca_affaires(uuid, date, date) TO authenticated, service_role;

-- ── 3. Modules dont aucun autre écran ne lit les données : la policy de lecture suffit ──

-- Boutique
DROP POLICY IF EXISTS webshop_orders_select_org_members ON majordhome.webshop_orders;
DROP POLICY IF EXISTS webshop_orders_select ON majordhome.webshop_orders;
CREATE POLICY webshop_orders_select ON majordhome.webshop_orders FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('boutique', 'view', 'tous')));
DROP POLICY IF EXISTS webshop_order_items_select ON majordhome.webshop_order_items;
CREATE POLICY webshop_order_items_select ON majordhome.webshop_order_items FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('boutique', 'view', 'tous')));
DROP POLICY IF EXISTS webshop_delivery_slots_select_org_members ON majordhome.webshop_delivery_slots;
DROP POLICY IF EXISTS webshop_delivery_slots_select ON majordhome.webshop_delivery_slots;
CREATE POLICY webshop_delivery_slots_select ON majordhome.webshop_delivery_slots FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('boutique', 'view', 'tous')));

-- Visibilité locale
DROP POLICY IF EXISTS geogrid_scans_select ON majordhome.geogrid_scans;
CREATE POLICY geogrid_scans_select ON majordhome.geogrid_scans FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('visibilite', 'view', 'tous')));
DROP POLICY IF EXISTS geogrid_benchmarks_select ON majordhome.geogrid_benchmarks;
CREATE POLICY geogrid_benchmarks_select ON majordhome.geogrid_benchmarks FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('visibilite', 'view', 'tous')));
DROP POLICY IF EXISTS geogrid_keyword_lists_select ON majordhome.geogrid_keyword_lists;
CREATE POLICY geogrid_keyword_lists_select ON majordhome.geogrid_keyword_lists FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('visibilite', 'view', 'tous')));
-- geogrid_results_select suit déjà geogrid_scans.

-- Cédants et prospection : un fichier, deux droits
DROP POLICY IF EXISTS prospects_select ON majordhome.prospects;
CREATE POLICY prospects_select ON majordhome.prospects FOR SELECT TO authenticated
  USING ((module = 'cedants' AND org_id IN (SELECT majordhome.orgs_ou('cedants', 'view', 'tous')))
    OR (module IS DISTINCT FROM 'cedants' AND org_id IN (SELECT majordhome.orgs_ou('prospection_commerciale', 'view', 'tous'))));
DROP POLICY IF EXISTS interactions_select ON majordhome.prospect_interactions;
CREATE POLICY interactions_select ON majordhome.prospect_interactions FOR SELECT TO authenticated
  USING (prospect_id IN (SELECT p.id FROM majordhome.prospects p));

-- Segments de campagne
DROP POLICY IF EXISTS mail_segments_select ON majordhome.mail_segments;
CREATE POLICY mail_segments_select ON majordhome.mail_segments FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous')));

-- ── 4. Le dossier du client : contrats, entretiens, SAV, certificats, factures ──
/* Entreprises dont je peux ouvrir un dossier client : au moins un écran qui le lit. Posé sur les tables, à la place
   de la simple adhésion ; l'espace client garde ses propres règles (client_portal_*). */
CREATE OR REPLACE FUNCTION majordhome.orgs_dossier()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT om.org_id FROM core.organization_members om
   WHERE om.user_id = auth.uid() AND om.status = 'active'
     AND EXISTS (SELECT 1 FROM (VALUES ('clients'), ('contrats'), ('entretiens'), ('sav'), ('planning'), ('chantiers')) r (ressource)
                  WHERE majordhome.portee(om.org_id, r.ressource, 'view') IN ('tous', 'siens'));
$function$;
REVOKE ALL ON FUNCTION majordhome.orgs_dossier() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.orgs_dossier() TO authenticated, service_role;

DROP POLICY IF EXISTS contracts_select_org_member ON majordhome.contracts;
CREATE POLICY contracts_select_org_member ON majordhome.contracts FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_dossier()));
DROP POLICY IF EXISTS contract_equip_select ON majordhome.contract_equipments;
CREATE POLICY contract_equip_select ON majordhome.contract_equipments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.id = contract_equipments.contract_id AND c.org_id IN (SELECT majordhome.orgs_dossier())));
DROP POLICY IF EXISTS contract_pricing_items_select ON majordhome.contract_pricing_items;
CREATE POLICY contract_pricing_items_select ON majordhome.contract_pricing_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.id = contract_pricing_items.contract_id AND c.org_id IN (SELECT majordhome.orgs_dossier())));
DROP POLICY IF EXISTS interventions_select_org_member ON majordhome.interventions;
CREATE POLICY interventions_select_org_member ON majordhome.interventions FOR SELECT TO authenticated
  USING (majordhome.project_org_id(project_id) IN (SELECT majordhome.orgs_dossier()));
DROP POLICY IF EXISTS certificats_select ON majordhome.certificats;
CREATE POLICY certificats_select ON majordhome.certificats FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_dossier()));
DROP POLICY IF EXISTS maintenance_visits_select ON majordhome.maintenance_visits;
CREATE POLICY maintenance_visits_select ON majordhome.maintenance_visits FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_dossier()));
DROP POLICY IF EXISTS invoices_select ON majordhome.invoices;
CREATE POLICY invoices_select ON majordhome.invoices FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_dossier()));
DROP POLICY IF EXISTS invoice_lines_select ON majordhome.invoice_lines;
CREATE POLICY invoice_lines_select ON majordhome.invoice_lines FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_dossier()));

-- Leurs fichiers, rangés sous le dossier de l'entreprise.
DROP POLICY IF EXISTS certificats_org_select ON storage.objects;
CREATE POLICY certificats_org_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'certificats' AND (storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_dossier() o));
DROP POLICY IF EXISTS contracts_org_select ON storage.objects;
CREATE POLICY contracts_org_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'contracts' AND (storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_dossier() o));
DROP POLICY IF EXISTS interventions_org_select ON storage.objects;
CREATE POLICY interventions_org_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'interventions' AND (storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_dossier() o));
DROP POLICY IF EXISTS invoices_org_select ON storage.objects;
CREATE POLICY invoices_org_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'invoices' AND (storage.foldername(name))[1] IN (SELECT o::text FROM majordhome.orgs_dossier() o));

-- ── 5. Campagnes : résultats, événements, inscriptions ──────────────────────
-- Les textes (mail_campaigns) restent lisibles : la proposition de contrat et les envois manuels s'en servent.

CREATE OR REPLACE VIEW public.majordhome_mail_campaign_stats WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT ml.org_id,
    ml.campaign_name,
    count(*) AS total_sent,
    count(*) FILTER (WHERE (ml.status = ANY (ARRAY['sent'::text, 'delivered'::text, 'opened'::text, 'clicked'::text]))) AS total_delivered,
    count(*) FILTER (WHERE (ml.status = ANY (ARRAY['opened'::text, 'clicked'::text]))) AS total_opened,
    count(*) FILTER (WHERE (ml.status = 'clicked'::text)) AS total_clicked,
    count(*) FILTER (WHERE (ml.status = 'bounced'::text)) AS total_bounced,
    count(*) FILTER (WHERE (ml.status = 'failed'::text)) AS total_failed,
    count(*) FILTER (WHERE (ml.status = 'complained'::text)) AS total_complained,
    count(*) FILTER (WHERE (((c.email_unsubscribed_at IS NOT NULL) AND (c.email_unsubscribed_at >= ml.sent_at)) OR ((l.email_unsubscribed_at IS NOT NULL) AND (l.email_unsubscribed_at >= ml.sent_at)))) AS total_unsubscribed,
    COALESCE(sum(ml.open_count), (0)::bigint) AS total_open_events,
    COALESCE(sum(ml.click_count), (0)::bigint) AS total_click_events,
    min(ml.sent_at) AS first_sent_at,
    max(ml.sent_at) AS last_sent_at
   FROM ((majordhome.mailing_logs ml
     LEFT JOIN majordhome.clients c ON ((c.id = ml.client_id)))
     LEFT JOIN majordhome.leads l ON ((l.id = ml.lead_id)))
  GROUP BY ml.org_id, ml.campaign_name
  ORDER BY (max(ml.sent_at)) DESC
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous'));

CREATE OR REPLACE VIEW public.majordhome_mailing_events WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT me.id,
    me.mailing_log_id,
    me.provider_id,
    me.event_type,
    me.event_at,
    me.svix_id,
    me.payload,
    me.received_at,
    ml.org_id
   FROM (majordhome.mailing_events me
     LEFT JOIN majordhome.mailing_logs ml ON ((ml.id = me.mailing_log_id)))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous'));

/* Lues par la Boutique (commandes de granulés) et les campagnes. */
CREATE OR REPLACE VIEW public.majordhome_campaign_inscriptions WITH (security_invoker = true) AS
 SELECT v.*
   FROM (
 SELECT i.id,
    i.org_id,
    i.campaign_key,
    i.client_id,
    i.lead_id,
    i.first_name,
    i.last_name,
    i.email,
    i.phone,
    i.address,
    i.postal_code,
    i.city,
    i.data,
    i.parrainage_code_used,
    i.parrain_id,
    i.source,
    i.from_token,
    i.created_at,
    mc.label AS campaign_label,
    c.display_name AS client_display_name,
    c.client_number
   FROM ((majordhome.campaign_inscriptions i
     LEFT JOIN majordhome.mail_campaigns mc ON (((mc.key = i.campaign_key) AND (mc.org_id = i.org_id))))
     LEFT JOIN majordhome.clients c ON ((c.id = i.client_id)))
   ) v
  WHERE (SELECT majordhome.lecture_interne())
    OR v.org_id IN (SELECT majordhome.orgs_ou('boutique', 'view', 'tous'))
    OR v.org_id IN (SELECT majordhome.orgs_ou('campagnes', 'view', 'tous'));

NOTIFY pgrst, 'reload schema';
