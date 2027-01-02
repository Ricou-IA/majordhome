-- ============================================================================
-- 20270110_1 — Droits, lot 4 : préparer la lecture tenue par la base
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 8.4. Aujourd'hui tout membre peut
-- lire par l'API ce que son écran lui cache. 20270110_2 fermera les leads et les devis. Celle-ci pose
-- avant ce dont les autres écrans auront besoin une fois la porte fermée : le planning, la feuille de
-- route, les tournées et le SAV lisent un lead pour sa position ou son étape, jamais pour l'affaire.
--
-- Sans effet visible : elle n'ajoute que des objets. S'applique AVANT le site qui les lit, lui-même AVANT
-- 20270110_2. Les edges des tournées lisent en `service_role` : rien à redéployer pour la fermeture.
-- Répétée : scripts/migration-rehearsal/assert-droits-lecture.sql.
-- ============================================================================

-- ── 1. Trois questions, posées une fois par requête et non par ligne ────────
/* Mes entreprises où ce droit a exactement cette portée. */
CREATE OR REPLACE FUNCTION majordhome.orgs_ou(p_resource text, p_action text, p_portee text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT om.org_id FROM core.organization_members om
   WHERE om.user_id = auth.uid() AND om.status = 'active'
     AND majordhome.portee(om.org_id, p_resource, p_action) = p_portee;
$function$;

/* Les leads attribués à l'une de mes fiches commerciales (leadEstLeMien, src/lib/perimetre.js). */
CREATE OR REPLACE FUNCTION majordhome.mes_leads()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT l.id FROM majordhome.leads l
    JOIN majordhome.commercials c ON c.id = l.assigned_user_id AND c.org_id = l.org_id
   WHERE c.profile_id = auth.uid();
$function$;

/* Lecture qui n'est pas celle d'un utilisateur : edges (service_role), fonctions SECURITY DEFINER,
   administration. L'API ne sert que deux rôles à un navigateur, `authenticated` et `anon`. SECURITY
   INVOKER obligatoire : en DEFINER, current_user serait toujours le propriétaire. */
CREATE OR REPLACE FUNCTION majordhome.lecture_interne()
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT current_user NOT IN ('authenticated', 'anon');
$function$;

-- ── 2. Le calcul des cartes du tableau des leads sort de la vue publique ────
-- Même définition que public.majordhome_kanban_cards, qui la lira à travers le droit (20270110_2).
CREATE OR REPLACE VIEW majordhome.v_kanban_cards WITH (security_invoker = true) AS
 WITH lead_quote_stats AS (
         SELECT lead_quote_stats.lead_id,
            lead_quote_stats.org_id,
            lead_quote_stats.pending_count,
            lead_quote_stats.accepted_count,
            lead_quote_stats.refused_count,
            lead_quote_stats.pending_sum,
            lead_quote_stats.accepted_sum,
            lead_quote_stats.refused_sum
           FROM majordhome.lead_quote_stats
        ), lead_rdv AS (
         SELECT a.lead_id,
            min(a.scheduled_date) AS next_rdv_date,
            bool_or(true) AS has_active_rdv
           FROM majordhome.appointments a
          WHERE ((a.lead_id IS NOT NULL) AND (a.appointment_type = ANY (ARRAY['rdv_technical'::text, 'rdv_agency'::text])) AND (a.status <> ALL (ARRAY['cancelled'::text, 'no_show'::text])))
          GROUP BY a.lead_id
        ), lead_quote_dates AS (
         SELECT q.lead_id,
            min(q.quote_date) AS first_quote_date,
            min(pq.pl_updated_at) FILTER (WHERE (majordhome.quote_status_bucket(q.quote_status) = 'validated'::text)) AS quotes_validated_at,
            max(pq.pl_updated_at) FILTER (WHERE (majordhome.quote_status_bucket(q.quote_status) = 'refused'::text)) AS quotes_refused_at,
            max(q.quote_date) FILTER (WHERE (majordhome.quote_status_bucket(q.quote_status) = 'pending'::text)) AS last_open_quote_date
           FROM (majordhome.lead_pennylane_quotes q
             LEFT JOIN majordhome.pennylane_quotes pq ON (((pq.org_id = q.org_id) AND (pq.pennylane_quote_id = q.pennylane_quote_id))))
          WHERE (q.ejected_at IS NULL)
          GROUP BY q.lead_id
        )
 SELECT ((l.id)::text || ':devis_envoye'::text) AS card_key,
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
   FROM (((majordhome.leads l
     JOIN lead_quote_stats lqs ON ((lqs.lead_id = l.id)))
     LEFT JOIN lead_rdv lr ON ((lr.lead_id = l.id)))
     LEFT JOIN lead_quote_dates lqd ON ((lqd.lead_id = l.id)))
  WHERE ((lqs.pending_count > 0) AND (COALESCE(l.is_deleted, false) = false))
UNION ALL
 SELECT ((l.id)::text || ':gagne'::text) AS card_key,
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
   FROM (((majordhome.leads l
     JOIN lead_quote_stats lqs ON ((lqs.lead_id = l.id)))
     LEFT JOIN lead_rdv lr ON ((lr.lead_id = l.id)))
     LEFT JOIN lead_quote_dates lqd ON ((lqd.lead_id = l.id)))
  WHERE ((lqs.accepted_count > 0) AND (COALESCE(l.is_deleted, false) = false))
UNION ALL
 SELECT ((l.id)::text || ':perdu'::text) AS card_key,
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
   FROM (((majordhome.leads l
     JOIN lead_quote_stats lqs ON ((lqs.lead_id = l.id)))
     LEFT JOIN lead_rdv lr ON ((lr.lead_id = l.id)))
     LEFT JOIN lead_quote_dates lqd ON ((lqd.lead_id = l.id)))
  WHERE ((lqs.refused_count > 0) AND (lqs.accepted_count = 0) AND (lqs.pending_count = 0) AND (COALESCE(l.is_deleted, false) = false))
UNION ALL
 SELECT ((l.id)::text || ':classic'::text) AS card_key,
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
    COALESCE(l.order_amount_ht, (0)::numeric) AS total_amount,
    0 AS pending_count,
    0 AS accepted_count,
    0 AS refused_count,
    lr.next_rdv_date,
    COALESCE(lr.has_active_rdv, false) AS has_active_rdv,
    NULL::date AS first_quote_date,
    NULL::timestamp with time zone AS quotes_validated_at,
    NULL::timestamp with time zone AS quotes_refused_at,
    NULL::date AS last_open_quote_date
   FROM ((majordhome.leads l
     LEFT JOIN majordhome.statuses s ON ((s.id = l.status_id)))
     LEFT JOIN lead_rdv lr ON ((lr.lead_id = l.id)))
  WHERE ((COALESCE(l.is_deleted, false) = false) AND (NOT (EXISTS ( SELECT 1
           FROM lead_quote_stats lqs
          WHERE (lqs.lead_id = l.id)))));

-- ── 3. Un lead vu du planning : où, quelle étape, à qui. Ni nom, ni contact, ni montant ──
CREATE OR REPLACE VIEW public.majordhome_leads_rdv WITH (security_invoker = true) AS
 SELECT l.id,
    l.org_id,
    l.client_id,
    l.status_id,
    l.assigned_user_id,
    l.latitude,
    l.longitude,
    l.is_deleted,
    l.created_at,
    EXISTS (SELECT 1 FROM majordhome.lead_pennylane_quotes p WHERE p.lead_id = l.id AND p.ejected_at IS NULL) AS devis_rattache
   FROM majordhome.leads l
  WHERE (SELECT majordhome.lecture_interne())
    OR l.org_id IN (SELECT majordhome.orgs_ou('planning', 'view', 'tous'));

/* Étapes du projet relié à un SAV (src/lib/savProjet.js) : la demande quitte le SAV quand il avance. */
CREATE OR REPLACE VIEW public.majordhome_leads_etapes WITH (security_invoker = true) AS
 SELECT k.lead_id,
    k.org_id,
    k.column_key
   FROM majordhome.v_kanban_cards k
  WHERE (SELECT majordhome.lecture_interne())
    OR k.org_id IN (SELECT majordhome.orgs_ou('sav', 'view', 'tous'))
    OR k.org_id IN (SELECT majordhome.orgs_ou('sav', 'view', 'siens'))
    OR k.org_id IN (SELECT majordhome.orgs_ou('pipeline', 'view', 'tous'));

-- ── 4. Doublons à la création : chercher partout, ne montrer que ce qu'on a déjà saisi ──
/* Leads de l'entreprise qui ont CE client, CE téléphone, CET e-mail ou CE nom complet. Le contact n'est
   rendu que s'il est celui qu'on vient de taper ; « suivi_par » dit à qui demander. La confirmation finale
   reste à src/lib/leadDuplicateMatch.js. */
CREATE OR REPLACE FUNCTION public.lead_doublons(p_org_id uuid, p_client_id uuid DEFAULT NULL, p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL, p_first_name text DEFAULT NULL, p_last_name text DEFAULT NULL)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, phone text, city text, client_id uuid, status_label text,
   status_color text, source_name text, created_at timestamp with time zone, assigned_user_id uuid, suivi_par text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
WITH saisie AS (
  SELECT CASE WHEN length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 8
              THEN right(regexp_replace(p_phone, '\D', '', 'g'), 9) END AS tel,
         CASE WHEN p_email LIKE '%@%' THEN lower(btrim(p_email)) END AS mail,
         CASE WHEN btrim(coalesce(p_first_name, '')) <> '' AND btrim(coalesce(p_last_name, '')) <> ''
              THEN lower(public.unaccent(regexp_replace(btrim(p_first_name) || '|' || btrim(p_last_name), '\s+', ' ', 'g'))) END AS nom
   WHERE majordhome.role_can(p_org_id, 'pipeline', 'create') OR majordhome.role_can(p_org_id, 'planning', 'create')
),
trouves AS (
  SELECT l.*,
         (s.tel IS NOT NULL AND length(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g')) >= 8
           AND right(regexp_replace(l.phone, '\D', '', 'g'), 9) = s.tel) AS meme_tel,
         (s.mail IS NOT NULL AND lower(btrim(l.email)) = s.mail) AS meme_mail,
         (s.nom IS NOT NULL AND lower(public.unaccent(regexp_replace(btrim(coalesce(l.first_name, '')) || '|' || btrim(coalesce(l.last_name, '')), '\s+', ' ', 'g'))) = s.nom) AS meme_nom
    FROM majordhome.leads l CROSS JOIN saisie s
   WHERE l.org_id = p_org_id AND coalesce(l.is_deleted, false) = false
)
SELECT t.id, t.first_name, t.last_name, CASE WHEN t.meme_mail THEN t.email END, CASE WHEN t.meme_tel THEN t.phone END, t.city,
       CASE WHEN t.client_id = p_client_id THEN t.client_id END, s.label, s.color, src.name, t.created_at, t.assigned_user_id, c.full_name
  FROM trouves t
  LEFT JOIN majordhome.statuses s    ON s.id = t.status_id
  LEFT JOIN majordhome.sources src   ON src.id = t.source_id
  LEFT JOIN majordhome.commercials c ON c.id = t.assigned_user_id
 WHERE t.meme_tel OR t.meme_mail OR t.meme_nom OR (p_client_id IS NOT NULL AND t.client_id = p_client_id)
 ORDER BY t.created_at DESC
 LIMIT 20;
$function$;

-- ── 5. Droits ───────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION majordhome.orgs_ou(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.mes_leads()               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.lecture_interne()         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_doublons(uuid, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.orgs_ou(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.mes_leads()               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.lecture_interne()         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_doublons(uuid, uuid, text, text, text, text) TO authenticated, service_role;
REVOKE ALL ON majordhome.v_kanban_cards     FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.v_kanban_cards   TO authenticated, service_role;
REVOKE ALL ON public.majordhome_leads_rdv, public.majordhome_leads_etapes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_leads_rdv, public.majordhome_leads_etapes TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
