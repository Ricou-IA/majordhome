-- ============================================================================
-- 20270108_1 — Droits : la portée (aucun / les siens / tous), une seule question posée partout
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, lot 1. Un droit ne savait dire
-- que oui ou non ; « ses leads » était donc codé en dur dans chaque écran. Il dit maintenant une
-- portée, calculée ici et nulle part ailleurs :
--   majordhome.portee(org, ressource, action) → 'aucun' | 'siens' | 'tous'
--
-- Rien ne change pour personne le jour de l'application : les défauts et les surcharges reprennent
-- le comportement du jour (un commercial voit et modifie les siens). Mesure avant / après :
-- scripts/droits-avant-apres.mjs.
--
-- S'applique AVANT le déploiement du site qui lit `portee`. L'ancien site continue de marcher :
-- `allowed` garde son sens, `edit_own` reste compris par role_can.
-- Répétée : scripts/migration-rehearsal/assert-droits-portee.sql.
-- Retour arrière : redéployer le site précédent, puis rejouer role_can et user_effective_role de
-- 20261006_1 / 20260930_12 ; les colonnes ajoutées ne gênent personne.
-- ============================================================================

-- Une surcharge « Modifier (les siens) » se reprend à la main (0 en production le 2026-12-30) :
-- la convertir en silence pourrait retirer ou élargir un droit.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE action = 'edit_own') THEN
    RAISE EXCEPTION 'surcharges edit_own présentes : les reprendre en « edit » + portée avant cette migration';
  END IF;
END $$;

-- ── 1. Colonnes ─────────────────────────────────────────────────────────────
-- `allowed` dit toujours oui ou non ; `portee` le précise quand l'objet a un propriétaire.
-- NULL = droit sans portée (oui vaut « tous »).
ALTER TABLE majordhome.role_permissions
  ADD COLUMN IF NOT EXISTS portee text
  CONSTRAINT role_permissions_portee_check CHECK (portee IN ('siens', 'tous'));

ALTER TABLE majordhome.app_role_permissions
  ADD COLUMN IF NOT EXISTS portee  text
    CONSTRAINT app_role_permissions_portee_check CHECK (portee IN ('siens', 'tous')),
  ADD COLUMN IF NOT EXISTS portees boolean NOT NULL DEFAULT false, -- l'action accepte « les siens »
  ADD COLUMN IF NOT EXISTS verrou  boolean NOT NULL DEFAULT false; -- administrateur seul, non réglable

COMMENT ON COLUMN majordhome.role_permissions.portee IS
  'siens | tous ; NULL = droit sans portée. Écrit par org_upsert_role_permission seulement.';

-- ── 2. Défauts de l'application (générés : node scripts/gen-app-role-permissions-sql.mjs) ──
DELETE FROM majordhome.app_role_permissions;
INSERT INTO majordhome.app_role_permissions (role, resource, action, allowed, portee, portees, verrou) VALUES
  ('team_leader','dashboard','view',true,NULL,false,false),
  ('commercial','dashboard','view',true,NULL,false,false),
  ('technicien','dashboard','view',true,NULL,false,false),
  ('team_leader','clients','view',true,NULL,false,false),
  ('commercial','clients','view',true,NULL,false,false),
  ('technicien','clients','view',true,NULL,false,false),
  ('team_leader','clients','create',true,NULL,false,false),
  ('commercial','clients','create',true,NULL,false,false),
  ('technicien','clients','create',false,NULL,false,false),
  ('team_leader','clients','edit',true,NULL,false,false),
  ('commercial','clients','edit',true,NULL,false,false),
  ('technicien','clients','edit',true,NULL,false,false),
  ('team_leader','clients','delete',false,NULL,false,true),
  ('commercial','clients','delete',false,NULL,false,true),
  ('technicien','clients','delete',false,NULL,false,true),
  ('team_leader','pipeline','view',true,'tous',true,false),
  ('commercial','pipeline','view',true,'siens',true,false),
  ('technicien','pipeline','view',false,NULL,true,false),
  ('team_leader','pipeline','create',true,NULL,false,false),
  ('commercial','pipeline','create',true,NULL,false,false),
  ('technicien','pipeline','create',false,NULL,false,false),
  ('team_leader','pipeline','edit',true,'tous',true,false),
  ('commercial','pipeline','edit',true,'siens',true,false),
  ('technicien','pipeline','edit',false,NULL,true,false),
  ('team_leader','pipeline','delete',false,NULL,false,true),
  ('commercial','pipeline','delete',false,NULL,false,true),
  ('technicien','pipeline','delete',false,NULL,false,true),
  ('team_leader','pipeline','assign',true,NULL,false,false),
  ('commercial','pipeline','assign',false,NULL,false,false),
  ('technicien','pipeline','assign',false,NULL,false,false),
  ('team_leader','chantiers','view',true,'tous',true,false),
  ('commercial','chantiers','view',true,'siens',true,false),
  ('technicien','chantiers','view',true,'tous',true,false),
  ('team_leader','chantiers','edit',true,'tous',true,false),
  ('commercial','chantiers','edit',true,'siens',true,false),
  ('technicien','chantiers','edit',false,NULL,true,false),
  ('team_leader','chantiers','receptionner',true,'tous',true,false),
  ('commercial','chantiers','receptionner',true,'siens',true,false),
  ('technicien','chantiers','receptionner',true,'tous',true,false),
  ('team_leader','planning','view',true,NULL,false,false),
  ('commercial','planning','view',true,NULL,false,false),
  ('technicien','planning','view',true,NULL,false,false),
  ('team_leader','planning','create',true,NULL,false,false),
  ('commercial','planning','create',true,NULL,false,false),
  ('technicien','planning','create',false,NULL,false,false),
  ('team_leader','entretiens','view',true,'tous',true,false),
  ('commercial','entretiens','view',true,'siens',true,false),
  ('technicien','entretiens','view',true,'tous',true,false),
  ('team_leader','entretiens','create',true,NULL,false,false),
  ('commercial','entretiens','create',true,NULL,false,false),
  ('technicien','entretiens','create',true,NULL,false,false),
  ('team_leader','entretiens','edit',true,NULL,false,false),
  ('commercial','entretiens','edit',false,NULL,false,false),
  ('technicien','entretiens','edit',true,NULL,false,false),
  ('team_leader','sav','view',true,'tous',true,false),
  ('commercial','sav','view',true,'siens',true,false),
  ('technicien','sav','view',true,'tous',true,false),
  ('team_leader','sav','create',true,NULL,false,false),
  ('commercial','sav','create',false,NULL,false,false),
  ('technicien','sav','create',false,NULL,false,false),
  ('team_leader','sav','edit',true,NULL,false,false),
  ('commercial','sav','edit',false,NULL,false,false),
  ('technicien','sav','edit',false,NULL,false,false),
  ('team_leader','sav','cloturer',true,NULL,false,false),
  ('commercial','sav','cloturer',false,NULL,false,false),
  ('technicien','sav','cloturer',true,NULL,false,false),
  ('team_leader','devis','view',true,NULL,false,false),
  ('commercial','devis','view',true,NULL,false,false),
  ('technicien','devis','view',false,NULL,false,false),
  ('team_leader','devis','create',true,NULL,false,false),
  ('commercial','devis','create',true,NULL,false,false),
  ('technicien','devis','create',false,NULL,false,false),
  ('team_leader','devis','edit',true,NULL,false,false),
  ('commercial','devis','edit',true,NULL,false,false),
  ('technicien','devis','edit',false,NULL,false,false),
  ('team_leader','devis','delete',false,NULL,false,false),
  ('commercial','devis','delete',false,NULL,false,false),
  ('technicien','devis','delete',false,NULL,false,false),
  ('team_leader','devis','marges',true,NULL,false,false),
  ('commercial','devis','marges',false,NULL,false,false),
  ('technicien','devis','marges',false,NULL,false,false),
  ('team_leader','articles','create',true,NULL,false,false),
  ('commercial','articles','create',false,NULL,false,false),
  ('technicien','articles','create',false,NULL,false,false),
  ('team_leader','articles','edit',true,NULL,false,false),
  ('commercial','articles','edit',false,NULL,false,false),
  ('technicien','articles','edit',false,NULL,false,false),
  ('team_leader','documents','view',true,NULL,false,false),
  ('commercial','documents','view',true,NULL,false,false),
  ('technicien','documents','view',true,NULL,false,false),
  ('team_leader','documents','deposer_large',true,NULL,false,false),
  ('commercial','documents','deposer_large',false,NULL,false,false),
  ('technicien','documents','deposer_large',false,NULL,false,false),
  ('team_leader','territoire','view',true,NULL,false,false),
  ('commercial','territoire','view',true,NULL,false,false),
  ('technicien','territoire','view',true,NULL,false,false),
  ('team_leader','meta_ads','view',false,NULL,false,false),
  ('commercial','meta_ads','view',false,NULL,false,false),
  ('technicien','meta_ads','view',false,NULL,false,false),
  ('team_leader','voice_recorder','use',true,NULL,false,false),
  ('commercial','voice_recorder','use',false,NULL,false,false),
  ('technicien','voice_recorder','use',false,NULL,false,false),
  ('team_leader','pv_calculator','view',true,NULL,false,false),
  ('commercial','pv_calculator','view',true,NULL,false,false),
  ('technicien','pv_calculator','view',false,NULL,false,false),
  ('team_leader','thermal_study','view',true,NULL,false,false),
  ('commercial','thermal_study','view',true,NULL,false,false),
  ('technicien','thermal_study','view',false,NULL,false,false),
  ('team_leader','assistant_pieces','use',true,NULL,false,false),
  ('commercial','assistant_pieces','use',true,NULL,false,false),
  ('technicien','assistant_pieces','use',true,NULL,false,false),
  ('team_leader','maintenance','view',true,NULL,false,false),
  ('commercial','maintenance','view',true,NULL,false,false),
  ('technicien','maintenance','view',true,NULL,false,false),
  ('team_leader','maintenance','edit',false,NULL,false,false),
  ('commercial','maintenance','edit',false,NULL,false,false),
  ('technicien','maintenance','edit',false,NULL,false,false),
  ('team_leader','settings','view',false,NULL,false,false),
  ('commercial','settings','view',false,NULL,false,false),
  ('technicien','settings','view',false,NULL,false,false);

-- ── 3. Surcharges déjà posées par les entreprises ───────────────────────────
-- « Modifier » coché = tous (c'était son sens). « Voir » coché = ce que l'écran montrait : les siens
-- pour un commercial ou un profil bâti sur lui, tous pour les autres.
UPDATE majordhome.role_permissions r
   SET portee = CASE
         WHEN r.action = 'view'
          AND COALESCE((SELECT o.base_role FROM majordhome.org_roles o WHERE o.org_id = r.org_id AND o.code = r.role), r.role) = 'commercial'
           THEN 'siens'
         ELSE 'tous' END
 WHERE r.allowed
   AND r.portee IS NULL
   AND EXISTS (SELECT 1 FROM majordhome.app_role_permissions d
                WHERE d.resource = r.resource AND d.action = r.action AND d.portees);

-- Un droit sous cadenas ne se surcharge pas.
DELETE FROM majordhome.role_permissions r
 WHERE EXISTS (SELECT 1 FROM majordhome.app_role_permissions d
                WHERE d.resource = r.resource AND d.action = r.action AND d.verrou);

CREATE OR REPLACE VIEW public.majordhome_role_permissions WITH (security_invoker = true) AS
SELECT id, org_id, role, resource, action, allowed, created_at, updated_at, portee
  FROM majordhome.role_permissions;

-- ── 4. Qui suis-je dans cette entreprise ────────────────────────────────────
-- Une adhésion suspendue n'a plus aucun droit (0 cas le 2026-12-30).
CREATE OR REPLACE FUNCTION majordhome.user_effective_role(p_org_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
  SELECT CASE
    WHEN om.role = 'org_admin'   OR p.app_role = 'org_admin'   THEN 'org_admin'
    WHEN om.role = 'team_leader' OR p.app_role = 'team_leader' THEN 'team_leader'
    WHEN lower(coalesce(p.business_role, '')) = 'commercial'   THEN 'commercial'
    ELSE 'technicien'
  END
  FROM core.organization_members om
  LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.user_id = auth.uid() AND om.org_id = p_org_id AND om.status = 'active'
  LIMIT 1;
$function$;

-- ── 5. La portée : même chaîne que resoudrePortee (src/lib/permissionsRegistry.js) ──
CREATE OR REPLACE FUNCTION majordhome.portee(p_org_id uuid, p_resource text, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_role   text := majordhome.user_effective_role(p_org_id);
  v_code   text;
  v_defaut majordhome.app_role_permissions;
  v_regle  majordhome.role_permissions;
BEGIN
  IF v_role IS NULL THEN RETURN 'aucun'; END IF;        -- pas membre actif de l'entreprise
  IF v_role = 'org_admin' THEN RETURN 'tous'; END IF;

  SELECT * INTO v_defaut FROM majordhome.app_role_permissions
   WHERE role = v_role AND resource = p_resource AND action = p_action;
  IF v_defaut.verrou THEN RETURN 'aucun'; END IF;        -- cadenas : administrateur seul

  -- profil maison, puis modèle (réglages de l'entreprise)
  v_code := majordhome.user_org_role_code(p_org_id);
  IF v_code IS NOT NULL THEN
    SELECT * INTO v_regle FROM majordhome.role_permissions
     WHERE org_id = p_org_id AND role = v_code AND resource = p_resource AND action = p_action;
  END IF;
  IF v_regle.id IS NULL THEN
    SELECT * INTO v_regle FROM majordhome.role_permissions
     WHERE org_id = p_org_id AND role = v_role AND resource = p_resource AND action = p_action;
  END IF;
  IF v_regle.id IS NOT NULL THEN
    IF v_regle.allowed IS NOT TRUE THEN RETURN 'aucun'; END IF;
    RETURN CASE WHEN v_defaut.portees AND v_regle.portee = 'siens' THEN 'siens' ELSE 'tous' END;
  END IF;

  -- défaut de l'application ; droit inconnu = refus
  IF v_defaut.allowed IS NOT TRUE THEN RETURN 'aucun'; END IF;
  RETURN COALESCE(v_defaut.portee, 'tous');
END;
$function$;

-- Oui / non : « view » dès qu'on voit quelque chose ; toute autre action si elle vaut pour TOUS les
-- objets (même règle que `autorise`). Pour un objet précis : role_can_sur.
CREATE OR REPLACE FUNCTION majordhome.role_can(p_org_id uuid, p_resource text, p_action text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
BEGIN
  -- Ancien nom de « modifier les siens » : l'edge chantier-pv et les pages ouvertes avant la mise à
  -- jour l'appellent encore. Le technicien y passait pour le PV : c'est « réceptionner » aujourd'hui.
  IF p_action = 'edit_own' THEN
    RETURN majordhome.portee(p_org_id, p_resource, 'edit') <> 'aucun'
        OR (p_resource = 'chantiers' AND majordhome.portee(p_org_id, 'chantiers', 'receptionner') <> 'aucun');
  END IF;
  IF p_action = 'view' THEN
    RETURN majordhome.portee(p_org_id, p_resource, p_action) <> 'aucun';
  END IF;
  RETURN majordhome.portee(p_org_id, p_resource, p_action) = 'tous';
END;
$function$;

/* Un droit sur UN objet : tous, ou les siens si celui-ci est le mien. */
CREATE OR REPLACE FUNCTION majordhome.role_can_sur(p_org_id uuid, p_resource text, p_action text, p_est_le_mien boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT CASE majordhome.portee(p_org_id, p_resource, p_action)
           WHEN 'tous' THEN true
           WHEN 'siens' THEN COALESCE(p_est_le_mien, false)
           ELSE false END;
$function$;

-- ── 6. « Les siens » : seule définition en base (écran : src/lib/perimetre.js) ──
/* Mes fiches commerciales, actives ou non : retirer quelqu'un des commerciaux lui laisse ses leads passés. */
CREATE OR REPLACE FUNCTION majordhome.mes_fiches_commerciales(p_org_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT c.id FROM majordhome.commercials c WHERE c.org_id = p_org_id AND c.profile_id = auth.uid();
$function$;

/* Ce sur quoi je suis posé au planning (RDV actifs) : intervenant, ou commercial du RDV. */
CREATE OR REPLACE FUNCTION majordhome.mes_poses_au_planning(p_org_id uuid)
 RETURNS TABLE (intervention_id uuid, chantier_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  WITH moi AS (
    SELECT tm.id FROM majordhome.team_members tm
      JOIN majordhome.organizations o ON o.id = tm.org_id   -- team_members.org_id = org majordhome
     WHERE o.core_org_id = p_org_id AND tm.user_id = auth.uid()
  )
  SELECT DISTINCT a.intervention_id, a.chantier_id
    FROM majordhome.appointments a
   WHERE (a.intervention_id IS NOT NULL OR a.chantier_id IS NOT NULL)
     AND COALESCE(a.status, '') NOT IN ('cancelled', 'no_show')
     AND (a.assigned_commercial_id IN (SELECT id FROM moi)
          OR a.id IN (SELECT t.appointment_id FROM majordhome.appointment_technicians t WHERE t.technician_id IN (SELECT id FROM moi)));
$function$;

/* Le même « moi » pour l'écran, en un appel. Rien d'une autre personne ni d'une autre entreprise. */
CREATE OR REPLACE FUNCTION public.mon_perimetre(p_org_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT jsonb_build_object(
    'fiches',        COALESCE((SELECT jsonb_agg(f) FROM majordhome.mes_fiches_commerciales(p_org_id) f), '[]'::jsonb),
    'interventions', COALESCE((SELECT jsonb_agg(DISTINCT p.intervention_id) FROM majordhome.mes_poses_au_planning(p_org_id) p WHERE p.intervention_id IS NOT NULL), '[]'::jsonb),
    'chantiers',     COALESCE((SELECT jsonb_agg(DISTINCT p.chantier_id) FROM majordhome.mes_poses_au_planning(p_org_id) p WHERE p.chantier_id IS NOT NULL), '[]'::jsonb));
$function$;

-- ── 7. Régler un droit ──────────────────────────────────────────────────────
-- Signature étendue (p_portee) : l'ancien site l'appelle avec cinq arguments nommés, le défaut suit.
DROP FUNCTION IF EXISTS public.org_upsert_role_permission(uuid, text, text, text, boolean);
CREATE OR REPLACE FUNCTION public.org_upsert_role_permission(
  p_org_id uuid, p_role text, p_resource text, p_action text, p_allowed boolean, p_portee text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_modele text;
  v_defaut majordhome.app_role_permissions;
  v_portee text;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_role IS NULL OR p_role = 'org_admin' OR p_allowed IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  v_modele := COALESCE((SELECT o.base_role FROM majordhome.org_roles o WHERE o.org_id = p_org_id AND o.code = p_role), p_role);
  SELECT * INTO v_defaut FROM majordhome.app_role_permissions
   WHERE role = v_modele AND resource = p_resource AND action = p_action;
  IF v_defaut.role IS NULL THEN
    RAISE EXCEPTION 'droit_inconnu' USING ERRCODE = '22023', DETAIL = p_resource || '.' || p_action;
  END IF;
  IF v_defaut.verrou THEN
    RAISE EXCEPTION 'droit_verrouille' USING ERRCODE = '42501', HINT = 'Ce droit reste à l''administrateur.';
  END IF;
  IF p_portee IS NOT NULL AND (p_portee NOT IN ('siens', 'tous') OR (p_portee = 'siens' AND NOT v_defaut.portees)) THEN
    RAISE EXCEPTION 'portee_invalide' USING ERRCODE = '22023', DETAIL = p_portee;
  END IF;

  -- Droit à portée coché sans portée (ancien site) : celle déjà réglée, sinon celle d'origine.
  IF p_allowed AND v_defaut.portees THEN
    v_portee := COALESCE(p_portee,
      (SELECT r.portee FROM majordhome.role_permissions r
        WHERE r.org_id = p_org_id AND r.role = p_role AND r.resource = p_resource AND r.action = p_action),
      v_defaut.portee, 'tous');
  END IF;

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
  VALUES (p_org_id, p_role, p_resource, p_action, p_allowed, v_portee, now())
  ON CONFLICT (org_id, role, resource, action)
  DO UPDATE SET allowed = EXCLUDED.allowed, portee = EXCLUDED.portee, updated_at = now();
END;
$function$;

/* « Revenir aux droits d'origine » : retire les réglages d'un profil. Rend le nombre de réglages retirés. */
CREATE OR REPLACE FUNCTION public.org_role_permissions_reset(p_org_id uuid, p_role text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_role IS NULL THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  DELETE FROM majordhome.role_permissions WHERE org_id = p_org_id AND role = p_role;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

-- ── 8. Droits d'exécution ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION majordhome.portee(uuid, text, text)                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.role_can_sur(uuid, text, text, boolean)     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.mes_fiches_commerciales(uuid)               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.mes_poses_au_planning(uuid)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mon_perimetre(uuid)                             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_upsert_role_permission(uuid, text, text, text, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_role_permissions_reset(uuid, text)          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.portee(uuid, text, text)                 TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.role_can_sur(uuid, text, text, boolean)  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.mes_fiches_commerciales(uuid)            TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.mes_poses_au_planning(uuid)              TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mon_perimetre(uuid)                          TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_upsert_role_permission(uuid, text, text, text, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_role_permissions_reset(uuid, text)       TO authenticated, service_role;

COMMENT ON FUNCTION majordhome.portee(uuid, text, text) IS
  'Seul arbitre des droits : aucun | siens | tous. Même chaîne que resoudrePortee (src/lib/permissionsRegistry.js).';

NOTIFY pgrst, 'reload schema';
