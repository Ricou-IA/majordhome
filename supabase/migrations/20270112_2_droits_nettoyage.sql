-- ============================================================================
-- 20270112_2 — Droits, lot 5 : retirer ce qui ne sert plus
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 8.5 et § 18.
-- S'applique APRÈS l'edge chantier-pv qui n'interroge plus « edit_own ».
-- Retour arrière : docs/superpowers/specs/2027-01-02-droits-lot5-retour-arriere.sql (définitions relevées avant application).
-- ============================================================================

-- ── 1. Cinq vues internes sans lecteur ──────────────────────────────────────
-- Elles ignoraient les règles d'accès et mélangeaient toutes les entreprises. Vérifié en production le 2027-01-02 :
-- aucune vue, fonction, tâche planifiée ni requête (statistiques depuis le 2026-12-04) ne les lit ; schéma non exposé.
-- RESTRICT : si quelque chose en dépend malgré tout, la migration échoue au lieu de l'emporter.
DROP VIEW IF EXISTS majordhome.v_leads_pipeline RESTRICT;
DROP VIEW IF EXISTS majordhome.v_pipeline_stats RESTRICT;
DROP VIEW IF EXISTS majordhome.v_planning RESTRICT;
DROP VIEW IF EXISTS majordhome.v_equipments_maintenance RESTRICT;
DROP VIEW IF EXISTS majordhome.v_homes RESTRICT;

-- ── 2. « edit_own », ancien nom de « modifier les siens » ───────────────────
-- Derniers appelants : l'edge chantier-pv, qui lit maintenant les portées (user_portees), et deux policies, réécrites
-- à l'identique avant de retirer le nom : sans elles, plus personne ne modifierait « les siens ».
ALTER POLICY leads_update_role_can ON majordhome.leads
  USING (majordhome.role_can_sur(org_id, 'pipeline', 'edit', true))
  WITH CHECK (majordhome.role_can_sur(org_id, 'pipeline', 'edit', true));
ALTER POLICY chantiers_update_role_can ON majordhome.chantiers
  USING (majordhome.role_can_sur(org_id, 'chantiers', 'edit', true) OR majordhome.role_can_sur(org_id, 'chantiers', 'receptionner', true)
         OR majordhome.role_can(org_id, 'planning', 'create'))
  WITH CHECK (majordhome.role_can_sur(org_id, 'chantiers', 'edit', true) OR majordhome.role_can_sur(org_id, 'chantiers', 'receptionner', true)
         OR majordhome.role_can(org_id, 'planning', 'create'));

CREATE OR REPLACE FUNCTION majordhome.role_can(p_org_id uuid, p_resource text, p_action text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
BEGIN
  IF p_action = 'view' THEN
    RETURN majordhome.portee(p_org_id, p_resource, p_action) <> 'aucun';
  END IF;
  RETURN majordhome.portee(p_org_id, p_resource, p_action) = 'tous';
END;
$function$;
