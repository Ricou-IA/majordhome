-- ============================================================================
-- 20270111_1 — Droits, lot 4 (suite) : préparer la fermeture des chantiers et des modules
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 17. Le planning avance et recule un
-- chantier quand on pose ou annule un RDV, même si son auteur ne voit pas ce chantier ; le SAV suit
-- l'étape du projet relié. Ils passent par une vue réduite, sans nom de client, note ni montant.
--
-- Sans effet visible : n'ajoute que des objets. S'applique AVANT le site et l'edge pennylane-proxy, eux-mêmes
-- AVANT 20270111_2. Répétée : scripts/migration-rehearsal/assert-droits-lecture-modules.sql.
-- ============================================================================

-- ── 1. Un chantier vu du planning ───────────────────────────────────────────
-- Modifiable (une seule table) : les écritures restent jugées par chantiers_garde_droits et par les policies.
CREATE OR REPLACE VIEW public.majordhome_chantiers_rdv WITH (security_invoker = true) AS
 SELECT c.id,
    c.org_id,
    c.lead_id,
    c.label,
    c.chantier_status,
    c.equipment_order_status,
    c.materials_order_status,
    c.planification_date,
    c.planned_team_size,
    c.planned_days,
    c.updated_at,
    COALESCE((SELECT s.validated_count > 0 AND s.invoiced_count = s.validated_count
                FROM majordhome.chantier_quote_stats s WHERE s.chantier_id = c.id), false) AS is_invoiced
   FROM majordhome.chantiers c
  WHERE (SELECT majordhome.lecture_interne())
    OR c.org_id IN (SELECT majordhome.orgs_ou('planning', 'view', 'tous'))
    OR c.org_id IN (SELECT majordhome.orgs_ou('sav', 'view', 'tous'))
    OR c.org_id IN (SELECT majordhome.orgs_ou('sav', 'view', 'siens'));

-- ── 2. Les portées de la personne, pour les edges ───────────────────────────
/* ARRAY['devis.view', …] → {"devis.view": "aucun" | "siens" | "tous"}, au jeton de la personne. `user_can` ne
   distingue pas « les siens » de « tous », et ne répond qu'à une question à la fois (pennylane-proxy). */
CREATE OR REPLACE FUNCTION public.user_portees(p_org_id uuid, p_droits text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE(jsonb_object_agg(d, COALESCE(majordhome.portee(p_org_id, split_part(d, '.', 1), split_part(d, '.', 2)), 'aucun')), '{}'::jsonb)
    FROM unnest(p_droits) d;
$function$;

-- ── 3. Droits ───────────────────────────────────────────────────────────────
REVOKE ALL ON public.majordhome_chantiers_rdv FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.majordhome_chantiers_rdv TO authenticated;
GRANT SELECT, UPDATE ON public.majordhome_chantiers_rdv TO service_role;
REVOKE ALL ON FUNCTION public.user_portees(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_portees(uuid, text[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
