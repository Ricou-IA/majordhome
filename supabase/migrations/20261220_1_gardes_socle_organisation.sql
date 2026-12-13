-- 20261220_1_gardes_socle_organisation.sql
-- ============================================================================
-- Gardes des fonctions du socle qui créent ou modifient une organisation,
-- changent un rôle ou listent des comptes (préalable à la page publique
-- « Créer mon compte » : un compte fraîchement inscrit est connecté SANS
-- profil tant que son entreprise n'est pas créée).
--
-- Avant : la garde s'écrivait « IF rôle != 'super_admin' THEN refuser ». Sans
-- profil le rôle est NULL, la comparaison aussi, et le refus était sauté.
--   · create_organization / update_organization : un anonyme créait ou
--     modifiait n'importe quelle organisation ;
--   · update_user_role : un compte connecté sans profil rétrogradait n'importe
--     qui, super administrateur compris ; un chef d'équipe touchait un compte
--     d'une autre organisation ; le nouveau rôle n'était pas borné ;
--   · get_invitations : garde sautée pour un anonyme (aucune ligne rendue).
--
-- Après : autorisation POSITIVE (« IF (autorisé) IS NOT TRUE THEN refuser »),
-- un refus d'autorisation est une exception 42501, et le droit d'exécuter est
-- retiré à PUBLIC et anon sur les huit fonctions, core et public.
--   · toutes les fonctions core : service_role seul ;
--   · enveloppes public create / update / delete_organization et
--     update_user_role : service_role seul (aucun écran ne les appelle) ;
--   · enveloppes public get_admin_stats, get_invitations, get_pending_users,
--     get_users_for_admin : authenticated et service_role.
-- update_user_role refuse en plus toute cible super administrateur.
-- Les corps sont ceux de la production au 2026-12-13 ; seule la garde change.
-- Harnais : scripts/migration-rehearsal/assert-gardes-socle-organisation.sql.
-- Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. create_organization : serveur (service_role) ou super administrateur
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.create_organization(p_name text, p_slug text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_plan text DEFAULT 'free'::text, p_settings jsonb DEFAULT NULL::jsonb, p_app_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public', 'pg_temp'
AS $function$
DECLARE
    v_new_org_id UUID;
    v_slug TEXT;
BEGIN
    -- Autorisation positive : le serveur, ou un super administrateur connecté.
    -- (auth.role() NULL, auth.uid() NULL, profil absent : rien n'est TRUE, donc refus.)
    IF (auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND core.is_super_admin())) IS NOT TRUE THEN
        RAISE EXCEPTION 'Réservé aux super administrateurs' USING ERRCODE = '42501';
    END IF;

    -- Générer le slug si non fourni
    v_slug := COALESCE(p_slug, core.generate_slug(p_name));

    -- Vérifier l'unicité du slug
    IF EXISTS (SELECT 1 FROM core.organizations WHERE slug = v_slug) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Slug already exists'
        );
    END IF;

    -- Créer l'organisation
    INSERT INTO core.organizations (name, slug, description, plan, settings, app_id)
    VALUES (p_name, v_slug, p_description, p_plan, COALESCE(p_settings, '{}'::jsonb), p_app_id)
    RETURNING id INTO v_new_org_id;

    RETURN jsonb_build_object(
        'success', true,
        'org_id', v_new_org_id,
        'slug', v_slug
    );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. update_organization : même garde
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.update_organization(p_org_id uuid, p_name text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_plan text DEFAULT NULL::text, p_settings jsonb DEFAULT NULL::jsonb, p_is_active boolean DEFAULT NULL::boolean, p_app_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public', 'pg_temp'
AS $function$
BEGIN
    IF (auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND core.is_super_admin())) IS NOT TRUE THEN
        RAISE EXCEPTION 'Réservé aux super administrateurs' USING ERRCODE = '42501';
    END IF;

    -- Vérifier que l'org existe
    IF NOT EXISTS (SELECT 1 FROM core.organizations WHERE id = p_org_id) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Organization not found'
        );
    END IF;

    -- Mettre à jour les champs non-null
    UPDATE core.organizations
    SET
        name = COALESCE(p_name, name),
        description = COALESCE(p_description, description),
        plan = COALESCE(p_plan, plan),
        settings = COALESCE(p_settings, settings),
        is_active = COALESCE(p_is_active, is_active),
        app_id = COALESCE(p_app_id, app_id),
        updated_at = NOW()
    WHERE id = p_org_id;

    RETURN jsonb_build_object(
        'success', true,
        'org_id', p_org_id
    );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. update_user_role : l'appelant a un profil, la cible est de son
--    organisation (sauf super administrateur), le nouveau rôle est borné.
--    Les refus métier (hiérarchie) restent des réponses {success:false}.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.update_user_role(p_target_user_id uuid, p_new_app_role text, p_new_business_role text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
DECLARE
    v_current_user_id UUID;
    v_current_user_role TEXT;
    v_current_user_org_id UUID;
    v_current_user_email TEXT;
    v_target_org_id UUID;
    v_target_old_role TEXT;
    v_target_old_business_role TEXT;
    v_target_email TEXT;
    v_current_level INT;
    v_target_old_level INT;
    v_target_new_level INT;
BEGIN
    v_current_user_id := auth.uid();

    IF v_current_user_id IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;

    -- Interdiction de modifier son propre rôle
    IF v_current_user_id = p_target_user_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'Vous ne pouvez pas modifier votre propre rôle');
    END IF;

    -- Récupérer les infos de l'utilisateur courant : sans profil, aucun droit
    SELECT app_role, org_id, email
    INTO v_current_user_role, v_current_user_org_id, v_current_user_email
    FROM core.profiles
    WHERE id = v_current_user_id;

    IF NOT FOUND OR v_current_user_role IS NULL THEN
        RAISE EXCEPTION 'Profil requis' USING ERRCODE = '42501';
    END IF;

    -- Le nouveau rôle est pris dans la liste (jamais super_admin, jamais une valeur libre, jamais NULL)
    IF (p_new_app_role IN ('org_admin', 'team_leader', 'user')) IS NOT TRUE THEN
        RAISE EXCEPTION 'Rôle non attribuable par cette fonction' USING ERRCODE = '42501';
    END IF;

    -- Récupérer les infos de l'utilisateur cible
    SELECT app_role, business_role, org_id, email
    INTO v_target_old_role, v_target_old_business_role, v_target_org_id, v_target_email
    FROM core.profiles
    WHERE id = p_target_user_id;

    -- Hors super administrateur, la cible est de l'organisation de l'appelant — quel que soit son rôle.
    -- Avant « cible introuvable » : un appelant d'une autre organisation n'apprend pas si le compte existe.
    IF v_current_user_role IS DISTINCT FROM 'super_admin'
       AND (v_target_org_id = v_current_user_org_id) IS NOT TRUE THEN
        RAISE EXCEPTION 'Compte hors de votre organisation' USING ERRCODE = '42501';
    END IF;

    IF v_target_email IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Utilisateur non trouvé');
    END IF;

    -- Un super administrateur ne se modifie pas par cette fonction, même par un autre super administrateur
    IF v_target_old_role = 'super_admin' THEN
        RAISE EXCEPTION 'Un super administrateur ne se modifie pas par cette fonction' USING ERRCODE = '42501';
    END IF;

    -- Définir les niveaux hiérarchiques (1 = plus haut)
    v_current_level := CASE v_current_user_role
        WHEN 'super_admin' THEN 1
        WHEN 'org_admin' THEN 2
        WHEN 'team_leader' THEN 3
        ELSE 4
    END;

    v_target_old_level := CASE v_target_old_role
        WHEN 'super_admin' THEN 1
        WHEN 'org_admin' THEN 2
        WHEN 'team_leader' THEN 3
        ELSE 4
    END;

    v_target_new_level := CASE p_new_app_role
        WHEN 'super_admin' THEN 1
        WHEN 'org_admin' THEN 2
        WHEN 'team_leader' THEN 3
        ELSE 4
    END;

    -- On ne peut pas modifier un user de niveau égal ou supérieur
    IF v_target_old_level <= v_current_level AND v_current_user_role IS DISTINCT FROM 'super_admin' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Vous ne pouvez pas modifier un utilisateur de niveau égal ou supérieur');
    END IF;

    -- On ne peut pas promouvoir au-dessus de son propre niveau
    IF v_target_new_level < v_current_level THEN
        RETURN jsonb_build_object('success', false, 'error', 'Vous ne pouvez pas promouvoir au-dessus de votre niveau');
    END IF;

    -- Mettre à jour le profil
    UPDATE core.profiles
    SET
        app_role = p_new_app_role,
        business_role = COALESCE(p_new_business_role, business_role),
        updated_at = NOW()
    WHERE id = p_target_user_id;

    -- Logger le changement
    INSERT INTO core.role_changes_log (
        target_user_id,
        target_user_email,
        change_type,
        old_app_role,
        new_app_role,
        old_business_role,
        new_business_role,
        old_org_id,
        new_org_id,
        changed_by,
        changed_by_email,
        changed_by_role,
        reason
    )
    VALUES (
        p_target_user_id,
        v_target_email,
        'role_change',
        v_target_old_role,
        p_new_app_role,
        v_target_old_business_role,
        COALESCE(p_new_business_role, v_target_old_business_role),
        v_target_org_id,
        v_target_org_id,
        v_current_user_id,
        v_current_user_email,
        v_current_user_role,
        p_reason
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Rôle mis à jour',
        'user_id', p_target_user_id,
        'old_role', v_target_old_role,
        'new_role', p_new_app_role
    );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. get_invitations : super administrateur ou administrateur de l'organisation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.get_invitations(p_org_id uuid DEFAULT NULL::uuid, p_include_inactive boolean DEFAULT false, p_include_expired boolean DEFAULT false)
 RETURNS TABLE(id uuid, org_id uuid, org_name text, code text, label text, max_uses integer, current_uses integer, expires_at timestamp with time zone, default_app_role text, default_business_role text, is_active boolean, is_expired boolean, is_exhausted boolean, created_by uuid, created_by_name text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
DECLARE
    v_current_user_org_id UUID;
    v_is_super_admin BOOLEAN;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;

    -- Récupérer les infos de l'utilisateur courant
    SELECT p.org_id, core.is_super_admin()
    INTO v_current_user_org_id, v_is_super_admin
    FROM core.profiles p
    WHERE p.id = auth.uid();

    v_is_super_admin := COALESCE(v_is_super_admin, false); -- sans profil : NULL, donc ni l'un ni l'autre

    -- Vérifier les droits d'accès
    IF (v_is_super_admin OR core.is_org_admin(v_current_user_org_id)) IS NOT TRUE THEN
        RAISE EXCEPTION 'Droits insuffisants' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        i.id,
        i.org_id,
        o.name as org_name,
        i.code,
        i.label,
        i.max_uses,
        i.current_uses,
        i.expires_at,
        i.default_app_role,
        i.default_business_role,
        i.is_active,
        (i.expires_at IS NOT NULL AND i.expires_at < NOW()) as is_expired,
        (i.max_uses IS NOT NULL AND i.current_uses >= i.max_uses) as is_exhausted,
        i.created_by,
        p.full_name as created_by_name,
        i.created_at
    FROM core.org_invitations i
    INNER JOIN core.organizations o ON i.org_id = o.id
    LEFT JOIN core.profiles p ON i.created_by = p.id
    WHERE
        -- Filtre par org
        (v_is_super_admin OR i.org_id = v_current_user_org_id)
        -- org_admin ne voit pas les invitations créées par super_admin
        AND (v_is_super_admin OR p.app_role != 'super_admin' OR p.app_role IS NULL)
        -- Filtres optionnels
        AND (p_org_id IS NULL OR i.org_id = p_org_id)
        AND (p_include_inactive OR i.is_active = true)
        AND (p_include_expired OR i.expires_at IS NULL OR i.expires_at > NOW())
    ORDER BY i.created_at DESC;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Droit d'exécuter. PUBLIC n'est pas optionnel : anon en hérite, et un
--    REVOKE … FROM anon seul réussit sans rien retirer.
--    Les fonctions core ne sont appelables que par le serveur : un compte
--    connecté passe par l'enveloppe public (SECURITY DEFINER), jamais par le
--    schéma core servi tel quel, qui contournerait les refus de l'enveloppe.
--    Enveloppes create / update / delete_organization et update_user_role :
--    serveur seul aussi (aucun écran ne les appelle ; le rôle d'un membre se
--    change par update_member_role, bornée). Enveloppes de lecture : comptes
--    connectés et serveur.
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION core.create_organization(text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.create_organization(text, text, text, text, jsonb, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.create_organization(text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text, text, text, jsonb, text) TO service_role;
REVOKE EXECUTE ON FUNCTION core.update_organization(uuid, text, text, text, jsonb, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.update_organization(uuid, text, text, text, jsonb, boolean, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.update_organization(uuid, text, text, text, jsonb, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_organization(uuid, text, text, text, jsonb, boolean, text) TO service_role;
REVOKE EXECUTE ON FUNCTION core.delete_organization(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.delete_organization(uuid, boolean) TO service_role;
REVOKE EXECUTE ON FUNCTION public.delete_organization(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_organization(uuid, boolean) TO service_role;
REVOKE EXECUTE ON FUNCTION core.update_user_role(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.update_user_role(uuid, text, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.update_user_role(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_user_role(uuid, text, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION core.get_admin_stats(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.get_admin_stats(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_admin_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_stats(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION core.get_invitations(uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.get_invitations(uuid, boolean, boolean) TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_invitations(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invitations(uuid, boolean, boolean) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION core.get_pending_users() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.get_pending_users() TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_pending_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pending_users() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION core.get_users_for_admin(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION core.get_users_for_admin(uuid, text, integer, integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_users_for_admin(uuid, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_users_for_admin(uuid, text, integer, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Contrôle : par NOM (une surcharge oubliée ci-dessus serait vue ici).
--    Un écart annule toute la migration.
-- ---------------------------------------------------------------------------
DO $controle$
DECLARE v_liste text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
  INTO v_liste
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('core', 'public')
    AND p.proname IN ('create_organization', 'update_organization', 'delete_organization', 'update_user_role', 'get_admin_stats', 'get_invitations', 'get_pending_users', 'get_users_for_admin')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE')
         OR (n.nspname = 'core' AND has_function_privilege('authenticated', p.oid, 'EXECUTE'))
         OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'));
  IF v_liste IS NOT NULL THEN
    RAISE EXCEPTION 'gardes du socle : droit d''exécuter inattendu sur %', v_liste;
  END IF;
END $controle$;
