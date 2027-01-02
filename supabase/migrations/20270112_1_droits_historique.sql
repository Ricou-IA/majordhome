-- ============================================================================
-- 20270112_1 — Droits, lot 5 : qui a changé quel droit, quand, avant, après
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, § 7 et § 18. Une ligne par changement : droit
-- d'un profil, retour aux droits d'origine, profil créé, renommé, désactivé, supprimé, profil d'un membre,
-- « suit des leads », membre ajouté. Écrite par les fonctions qui font le changement, dans la même transaction :
-- pas de changement sans trace. Lue par l'administrateur seul.
--
-- Additive : le site et les edges en place continuent de marcher. S'applique AVANT le site et l'edge create-user.
-- Répétée : scripts/migration-rehearsal/assert-droits-historique.sql.
-- Retour arrière : reposer les huit fonctions, puis DROP TABLE majordhome.droits_historique CASCADE.
-- ============================================================================

-- ── 1. La table ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS majordhome.droits_historique (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  fait_at      timestamptz NOT NULL DEFAULT now(),
  fait_par     uuid,
  fait_par_nom text,           -- noms du jour : un membre parti ou un profil supprimé reste lisible
  genre        text NOT NULL CHECK (genre IN ('droit', 'origine', 'profil_cree', 'profil_renomme', 'profil_actif', 'profil_supprime',
                                              'membre_profil', 'membre_leads', 'membre_ajoute')),
  profil       text,           -- rôle standard ou code d'un profil maison
  profil_nom   text,           -- libellé du profil maison ; vide pour un rôle standard
  membre_id    uuid,
  membre_nom   text,
  ressource    text,
  action       text,
  avant        text,           -- portée, profil (rôle standard ou libellé maison), libellé, ou oui / non
  apres        text,
  details      jsonb
);
CREATE INDEX IF NOT EXISTS droits_historique_org_idx ON majordhome.droits_historique (org_id, id DESC);
ALTER TABLE majordhome.droits_historique ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS droits_historique_select ON majordhome.droits_historique;
CREATE POLICY droits_historique_select ON majordhome.droits_historique FOR SELECT TO authenticated
  USING (org_id IN (SELECT majordhome.orgs_ou('settings', 'view', 'tous')));
REVOKE ALL ON majordhome.droits_historique FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.droits_historique TO authenticated, service_role;

CREATE OR REPLACE VIEW public.majordhome_droits_historique WITH (security_invoker = true) AS
 SELECT id, org_id, fait_at, fait_par, fait_par_nom, genre, profil, profil_nom, membre_id, membre_nom, ressource, action, avant, apres, details
   FROM majordhome.droits_historique;
REVOKE ALL ON public.majordhome_droits_historique FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_droits_historique TO authenticated, service_role;

-- ── 2. Ce que les fonctions notent ──────────────────────────────────────────
/* Seule écriture du journal. Interne : appelée par les fonctions ci-dessous, jamais par l'application. */
CREATE OR REPLACE FUNCTION majordhome.droits_noter(
  p_org_id uuid, p_genre text, p_avant text, p_apres text,
  p_profil text DEFAULT NULL, p_membre uuid DEFAULT NULL, p_ressource text DEFAULT NULL, p_action text DEFAULT NULL,
  p_profil_nom text DEFAULT NULL, p_details jsonb DEFAULT NULL, p_par uuid DEFAULT auth.uid())
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  INSERT INTO majordhome.droits_historique (org_id, genre, avant, apres, profil, profil_nom, membre_id, membre_nom, ressource, action, details, fait_par, fait_par_nom)
  VALUES (p_org_id, p_genre, p_avant, p_apres, p_profil,
          COALESCE(p_profil_nom, (SELECT r.label FROM majordhome.org_roles r WHERE r.org_id = p_org_id AND r.code = p_profil)),
          p_membre, (SELECT COALESCE(NULLIF(trim(p.full_name), ''), p.email) FROM core.profiles p WHERE p.id = p_membre),
          p_ressource, p_action, p_details,
          p_par, (SELECT COALESCE(NULLIF(trim(p.full_name), ''), p.email) FROM core.profiles p WHERE p.id = p_par));
$function$;

/* Portée qu'un profil a aujourd'hui : son réglage, sinon le droit d'origine du rôle dont il part. */
CREATE OR REPLACE FUNCTION majordhome.portee_du_profil(p_org_id uuid, p_profil text, p_modele text, p_resource text, p_action text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE(
    (SELECT CASE WHEN r.allowed THEN COALESCE(r.portee, 'tous') ELSE 'aucun' END FROM majordhome.role_permissions r
      WHERE r.org_id = p_org_id AND r.role = p_profil AND r.resource = p_resource AND r.action = p_action),
    (SELECT CASE WHEN a.allowed THEN COALESCE(a.portee, 'tous') ELSE 'aucun' END FROM majordhome.app_role_permissions a
      WHERE a.role = p_modele AND a.resource = p_resource AND a.action = p_action),
    'aucun');
$function$;

/* Profil d'un membre : le libellé de son profil maison actif, sinon son rôle standard. */
CREATE OR REPLACE FUNCTION majordhome.profil_du_membre(p_org_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT COALESCE(
    (SELECT r.label FROM majordhome.member_org_roles m JOIN majordhome.org_roles r ON r.id = m.org_role_id AND r.is_active
      WHERE m.org_id = p_org_id AND m.user_id = p_user_id),
    (SELECT majordhome.effective_role_for(p.app_role, p.business_role, om.role)
       FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
      WHERE om.org_id = p_org_id AND om.user_id = p_user_id));
$function$;
REVOKE ALL ON FUNCTION majordhome.droits_noter(uuid, text, text, text, text, uuid, text, text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.portee_du_profil(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.profil_du_membre(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. Les changements, tracés ──────────────────────────────────────────────
-- Corps de production, auxquels s'ajoute la trace. Mêmes gardes, mêmes signatures.

CREATE OR REPLACE FUNCTION public.org_upsert_role_permission(p_org_id uuid, p_role text, p_resource text, p_action text, p_allowed boolean, p_portee text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_modele text;
  v_defaut majordhome.app_role_permissions;
  v_portee text;
  v_avant  text;
  v_apres  text;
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

  v_avant := majordhome.portee_du_profil(p_org_id, p_role, v_modele, p_resource, p_action);

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
  VALUES (p_org_id, p_role, p_resource, p_action, p_allowed, v_portee, now())
  ON CONFLICT (org_id, role, resource, action)
  DO UPDATE SET allowed = EXCLUDED.allowed, portee = EXCLUDED.portee, updated_at = now();

  v_apres := majordhome.portee_du_profil(p_org_id, p_role, v_modele, p_resource, p_action);
  IF v_apres <> v_avant THEN
    PERFORM majordhome.droits_noter(p_org_id, 'droit', v_avant, v_apres, p_profil => p_role, p_ressource => p_resource, p_action => p_action);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.org_role_permissions_reset(p_org_id uuid, p_role text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_n       integer;
  v_modele  text;
  v_retires jsonb;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_role IS NULL THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  v_modele := COALESCE((SELECT o.base_role FROM majordhome.org_roles o WHERE o.org_id = p_org_id AND o.code = p_role), p_role);
  -- Seuls les réglages qui s'écartaient du droit d'origine : les autres ne changent rien à personne.
  SELECT jsonb_agg(jsonb_build_object('ressource', x.resource, 'action', x.action, 'avant', x.avant, 'apres', x.apres) ORDER BY x.resource, x.action)
    INTO v_retires
    FROM (SELECT r.resource, r.action,
                 CASE WHEN r.allowed THEN COALESCE(r.portee, 'tous') ELSE 'aucun' END AS avant,
                 COALESCE(CASE WHEN a.allowed THEN COALESCE(a.portee, 'tous') ELSE 'aucun' END, 'aucun') AS apres
            FROM majordhome.role_permissions r
            LEFT JOIN majordhome.app_role_permissions a ON a.role = v_modele AND a.resource = r.resource AND a.action = r.action
           WHERE r.org_id = p_org_id AND r.role = p_role) x
   WHERE x.avant <> x.apres;
  DELETE FROM majordhome.role_permissions WHERE org_id = p_org_id AND role = p_role;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    PERFORM majordhome.droits_noter(p_org_id, 'origine', NULL, NULL, p_profil => p_role, p_details => jsonb_build_object('reglages', COALESCE(v_retires, '[]'::jsonb)));
  END IF;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.org_role_create(p_org_id uuid, p_label text, p_base_role text)
 RETURNS majordhome.org_roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_label text := NULLIF(trim(p_label), '');
  v_base  text;
  v_code  text;
  v_i     int := 1;
  v_row   majordhome.org_roles;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF v_label IS NULL THEN
    RAISE EXCEPTION 'label_required' USING ERRCODE = '22023';
  END IF;
  IF p_base_role NOT IN ('team_leader', 'commercial', 'technicien') THEN
    RAISE EXCEPTION 'invalid_base_role (%)', p_base_role USING ERRCODE = '22023';
  END IF;

  -- code : translittération (unaccent) → minuscules → [a-z0-9_] → bornes nettoyées
  v_base := trim(both '_' from regexp_replace(lower(public.unaccent(v_label)), '[^a-z0-9]+', '_', 'g'));
  IF v_base = '' OR v_base IN ('org_admin', 'team_leader', 'commercial', 'technicien') THEN
    v_base := 'profil_' || v_base;
  END IF;
  v_code := v_base;
  WHILE EXISTS (SELECT 1 FROM majordhome.org_roles WHERE org_id = p_org_id AND code = v_code) LOOP
    v_i := v_i + 1;
    v_code := v_base || '_' || v_i;
  END LOOP;

  INSERT INTO majordhome.org_roles (org_id, code, label, base_role)
  VALUES (p_org_id, v_code, v_label, p_base_role)
  RETURNING * INTO v_row;

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
  SELECT p_org_id, v_code, r.resource, r.action, r.allowed, r.portee, now()
    FROM majordhome.role_permissions r
   WHERE r.org_id = p_org_id AND r.role = p_base_role
  ON CONFLICT (org_id, role, resource, action) DO NOTHING;

  PERFORM majordhome.droits_noter(p_org_id, 'profil_cree', NULL, p_base_role, p_profil => v_code);
  RETURN v_row;
END;
$function$;

/* Noms des membres qui portent un profil maison : eux aussi changent de droits quand il est désactivé ou supprimé. */
CREATE OR REPLACE FUNCTION majordhome.membres_du_profil(p_org_role_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(COALESCE(NULLIF(trim(p.full_name), ''), p.email) ORDER BY p.full_name), '[]'::jsonb)
    FROM majordhome.member_org_roles m JOIN core.profiles p ON p.id = m.user_id WHERE m.org_role_id = p_org_role_id;
$function$;
REVOKE ALL ON FUNCTION majordhome.membres_du_profil(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.org_role_update(p_org_role_id uuid, p_label text DEFAULT NULL::text, p_is_active boolean DEFAULT NULL::boolean)
 RETURNS majordhome.org_roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row   majordhome.org_roles;
  v_avant majordhome.org_roles;
BEGIN
  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM majordhome.org_roles_require_admin(v_row.org_id);
  IF p_label IS NOT NULL AND NULLIF(trim(p_label), '') IS NULL THEN
    RAISE EXCEPTION 'label_required' USING ERRCODE = '22023';
  END IF;

  v_avant := v_row;
  UPDATE majordhome.org_roles
     SET label      = COALESCE(NULLIF(trim(p_label), ''), label),
         is_active  = COALESCE(p_is_active, is_active),
         updated_at = now()
   WHERE id = p_org_role_id
   RETURNING * INTO v_row;
  IF v_row.label <> v_avant.label THEN
    PERFORM majordhome.droits_noter(v_row.org_id, 'profil_renomme', v_avant.label, v_row.label, p_profil => v_row.code);
  END IF;
  IF v_row.is_active <> v_avant.is_active THEN
    PERFORM majordhome.droits_noter(v_row.org_id, 'profil_actif', CASE WHEN v_avant.is_active THEN 'oui' ELSE 'non' END,
      CASE WHEN v_row.is_active THEN 'oui' ELSE 'non' END, p_profil => v_row.code,
      p_details => jsonb_build_object('modele', v_row.base_role, 'membres', majordhome.membres_du_profil(v_row.id)));
  END IF;
  RETURN v_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.org_role_delete(p_org_role_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row       majordhome.org_roles;
  v_members   int;
  v_overrides int;
  v_noms      jsonb;
BEGIN
  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM majordhome.org_roles_require_admin(v_row.org_id);

  SELECT count(*) INTO v_members FROM majordhome.member_org_roles WHERE org_role_id = v_row.id;
  v_noms := majordhome.membres_du_profil(v_row.id);
  -- surcharges : pas de FK possible sur un code texte → purge explicite
  DELETE FROM majordhome.role_permissions WHERE org_id = v_row.org_id AND role = v_row.code;
  GET DIAGNOSTICS v_overrides = ROW_COUNT;
  -- assignations : CASCADE de la FK ; les champs core des membres portent déjà le modèle
  DELETE FROM majordhome.org_roles WHERE id = v_row.id;

  PERFORM majordhome.droits_noter(v_row.org_id, 'profil_supprime', v_row.label, NULL, p_profil => v_row.code, p_profil_nom => v_row.label,
    p_details => jsonb_build_object('modele', v_row.base_role, 'membres', v_noms));
  RETURN jsonb_build_object('members_reset', v_members, 'overrides_deleted', v_overrides);
END;
$function$;

/* Note le nouveau profil d'un membre s'il a changé. `p_avant` : profil_du_membre() lu avant le changement. */
CREATE OR REPLACE FUNCTION majordhome.membre_profil_noter(p_org_id uuid, p_user_id uuid, p_avant text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE v_apres text := majordhome.profil_du_membre(p_org_id, p_user_id);
BEGIN
  IF v_apres IS DISTINCT FROM p_avant THEN
    PERFORM majordhome.droits_noter(p_org_id, 'membre_profil', p_avant, v_apres, p_membre => p_user_id);
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION majordhome.membre_profil_noter(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.member_set_org_role(p_org_id uuid, p_user_id uuid, p_org_role_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row       majordhome.org_roles;
  v_is_member boolean;
  v_avant     text;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM core.organization_members WHERE org_id = p_org_id AND user_id = p_user_id
  ) INTO v_is_member;
  IF v_is_member IS NOT TRUE THEN
    RAISE EXCEPTION 'not_an_org_member' USING ERRCODE = '42501';
  END IF;

  v_avant := majordhome.profil_du_membre(p_org_id, p_user_id);

  -- retour à un rôle standard : on retire la ligne, l'appelant pose le standard (update_member_role)
  IF p_org_role_id IS NULL THEN
    DELETE FROM majordhome.member_org_roles WHERE org_id = p_org_id AND user_id = p_user_id;
    PERFORM majordhome.membre_profil_noter(p_org_id, p_user_id, v_avant);
    RETURN NULL;
  END IF;

  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id AND org_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = '42501'; -- profil inconnu OU d'une autre org : même refus
  END IF;

  INSERT INTO majordhome.member_org_roles (org_id, user_id, org_role_id)
  VALUES (p_org_id, p_user_id, v_row.id)
  ON CONFLICT (org_id, user_id) DO UPDATE SET org_role_id = EXCLUDED.org_role_id;

  -- les champs core, partagés avec d'autres applications, portent le rôle standard dont part le profil
  CASE v_row.base_role
    WHEN 'team_leader' THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'team_leader', NULL, 'team_leader');
    WHEN 'commercial'  THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'user', 'Commercial', 'member');
    WHEN 'technicien'  THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'user', 'Technicien', 'member');
  END CASE;

  PERFORM majordhome.membre_profil_noter(p_org_id, p_user_id, v_avant);
  RETURN v_row.code;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_member_role(p_org_id uuid, p_user_id uuid, p_app_role text, p_business_role text DEFAULT NULL::text, p_membership_role text DEFAULT 'member'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
DECLARE v_avant text := majordhome.profil_du_membre(p_org_id, p_user_id);
BEGIN
  PERFORM core.update_member_role(p_org_id, p_user_id, p_app_role, p_business_role, p_membership_role);   -- garde comprise
  PERFORM majordhome.membre_profil_noter(p_org_id, p_user_id, v_avant);
END;
$function$;

CREATE OR REPLACE FUNCTION public.commercial_set_for_user(p_core_org_id uuid, p_user_id uuid, p_active boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_caller_role text;
  v_is_member   boolean;
  v_full_name   text;
  v_email       text;
  v_id          uuid;
  v_suivait     boolean;
BEGIN
  IF p_core_org_id IS NULL OR p_user_id IS NULL OR p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_caller_role
  FROM core.organization_members
  WHERE user_id = auth.uid() AND org_id = p_core_org_id;

  IF v_caller_role IS DISTINCT FROM 'org_admin' THEN
    RAISE EXCEPTION 'org_admin_required (role=%)', v_caller_role USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM core.organization_members
    WHERE user_id = p_user_id AND org_id = p_core_org_id
  ) INTO v_is_member;

  IF v_is_member IS NOT TRUE THEN
    RAISE EXCEPTION 'not_an_org_member' USING ERRCODE = '42501';
  END IF;

  SELECT NULLIF(TRIM(full_name), ''), NULLIF(TRIM(email), '')
    INTO v_full_name, v_email
  FROM core.profiles
  WHERE id = p_user_id;

  -- Ligne déjà reliée au membre
  SELECT id INTO v_id
  FROM majordhome.commercials
  WHERE org_id = p_core_org_id AND profile_id = p_user_id;

  -- Sinon : ligne orpheline de même e-mail (posée à la main avant le lien profil)
  IF v_id IS NULL AND v_email IS NOT NULL THEN
    SELECT id INTO v_id
    FROM majordhome.commercials
    WHERE org_id = p_core_org_id
      AND profile_id IS NULL
      AND LOWER(email) = LOWER(v_email)
    ORDER BY created_at
    LIMIT 1;
  END IF;

  v_suivait := EXISTS (SELECT 1 FROM majordhome.commercials WHERE org_id = p_core_org_id AND profile_id = p_user_id AND is_active);
  IF v_suivait <> p_active THEN
    PERFORM majordhome.droits_noter(p_core_org_id, 'membre_leads', CASE WHEN v_suivait THEN 'oui' ELSE 'non' END,
      CASE WHEN p_active THEN 'oui' ELSE 'non' END, p_membre => p_user_id);
  END IF;

  IF v_id IS NOT NULL THEN
    UPDATE majordhome.commercials
       SET is_active  = p_active,
           profile_id = p_user_id,
           full_name  = COALESCE(v_full_name, full_name),
           email      = COALESCE(v_email, email),
           updated_at = NOW()
     WHERE id = v_id;
    RETURN v_id;
  END IF;

  IF p_active IS NOT TRUE THEN
    RETURN NULL; -- rien à désactiver
  END IF;

  INSERT INTO majordhome.commercials (org_id, full_name, email, profile_id, is_active)
  VALUES (p_core_org_id, COALESCE(v_full_name, v_email, 'Utilisateur'), v_email, p_user_id, true)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

/* Membre ajouté à l'équipe. L'edge create-user crée le compte en service_role : elle dit qui l'a demandé. */
CREATE OR REPLACE FUNCTION public.membre_ajout_noter(p_org_id uuid, p_user_id uuid, p_par uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE v_profil text := majordhome.profil_du_membre(p_org_id, p_user_id);
BEGIN
  IF v_profil IS NULL THEN RAISE EXCEPTION 'membre_introuvable' USING ERRCODE = 'P0002'; END IF;
  PERFORM majordhome.droits_noter(p_org_id, 'membre_ajoute', NULL, v_profil, p_membre => p_user_id, p_par => p_par);
END;
$function$;
REVOKE ALL ON FUNCTION public.membre_ajout_noter(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.membre_ajout_noter(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
