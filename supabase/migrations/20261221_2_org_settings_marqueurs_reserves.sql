-- 20261221_2_org_settings_marqueurs_reserves.sql
-- ============================================================================
-- Création d'entreprise, lot 1 : trois marqueurs de core.organizations.settings
-- deviennent des clés réservées, comme l'est déjà `modules` (20261130_1) :
--   · statut_commercial : 'essai' ou 'client', toujours écrit, jamais déduit ;
--   · essai_depuis      : date de création de l'entreprise en essai ;
--   · est_test          : entreprise de démonstration, exclue des listes.
-- L'administrateur d'une entreprise ne les change, ne les ajoute ni ne les
-- retire : ni par org_update_settings, ni par un UPDATE direct de la colonne
-- (authenticated en a le droit). Le serveur (service_role) et une migration
-- (aucun jeton) les écrivent. Une valeur identique passe toujours.
--
-- Les deux fonctions sont celles de la production au 2026-12-13 ; seule la
-- comparaison, qui ne portait que sur `modules`, s'étend aux quatre clés.
-- La liste vit à deux endroits (la fonction, le trigger) : les tenir ensemble.
-- Harnais : scripts/migration-rehearsal/assert-org-settings-marqueurs.sql.
-- Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.org_update_settings(p_org_id uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_courant jsonb;
  v_new_settings jsonb;
  v_cle text;
BEGIN
  -- 0. Le patch est un objet JSON (sinon la fusion `||` écraserait les réglages)
  IF p_patch IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'patch_invalide' USING ERRCODE = '22023';
  END IF;

  -- 1. Membership check : user est bien membre de cette org
  SELECT role INTO v_role
  FROM core.organization_members
  WHERE user_id = v_user_id AND org_id = p_org_id AND status = 'active';

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Not a member of this org' USING ERRCODE = '42501';
  END IF;
  IF (v_role = 'org_admin') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only org_admin can edit settings (role=%)', v_role
      USING ERRCODE = '42501';
  END IF;

  -- 2. Réglages courants relus sous verrou (la comparaison des clés réservées porte sur cette valeur)
  SELECT settings INTO v_courant
  FROM core.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Org % not found', p_org_id USING ERRCODE = 'P0002';
  END IF;

  -- 3. Clés réservées : `modules` ne se change que par Baikal (org_set_modules) ; le statut commercial, la date
  --    d'essai et le marqueur de test ne se posent que par le serveur. Une valeur identique passe.
  --    Même liste dans core.organizations_garde_modules.
  FOREACH v_cle IN ARRAY ARRAY['modules', 'statut_commercial', 'essai_depuis', 'est_test'] LOOP
    IF p_patch ? v_cle AND (p_patch->v_cle) IS DISTINCT FROM (v_courant->v_cle) THEN
      RAISE EXCEPTION 'cle_reservee' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  -- 4. Shallow merge JSONB (|| opérateur 1er niveau seulement)
  UPDATE core.organizations
  SET settings = COALESCE(settings, '{}'::jsonb) || p_patch,
      updated_at = NOW()
  WHERE id = p_org_id
  RETURNING settings INTO v_new_settings;

  RETURN v_new_settings;
END;
$function$;

CREATE OR REPLACE FUNCTION core.organizations_garde_modules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'core', 'public'
AS $function$
DECLARE
  v_claims text := NULLIF(current_setting('request.jwt.claims', true), '');
  v_role text;
  v_cle text;
  v_change boolean := false;
BEGIN
  -- Même liste que dans public.org_update_settings.
  FOREACH v_cle IN ARRAY ARRAY['modules', 'statut_commercial', 'essai_depuis', 'est_test'] LOOP
    IF NEW.settings->v_cle IS DISTINCT FROM OLD.settings->v_cle THEN
      v_change := true;
    END IF;
  END LOOP;
  IF NOT v_change THEN
    RETURN NEW;
  END IF;
  IF v_claims IS NOT NULL THEN
    BEGIN
      v_role := v_claims::jsonb->>'role';
    EXCEPTION WHEN others THEN
      v_role := NULL;
    END;
  END IF;
  v_role := COALESCE(v_role, NULLIF(current_setting('request.jwt.claim.role', true), ''));
  IF v_role IS NULL AND v_claims IS NULL AND NULLIF(current_setting('request.jwt.claim.sub', true), '') IS NULL THEN
    RETURN NEW;
  END IF;
  IF (v_role = 'service_role') IS TRUE THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'cle_reservee' USING ERRCODE = '42501';
END;
$function$;

-- Droits : inchangés, réaffirmés (PUBLIC n'est pas optionnel).
REVOKE EXECUTE ON FUNCTION public.org_update_settings(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_update_settings(uuid, jsonb) TO authenticated;

DO $controle$
BEGIN
  IF has_function_privilege('anon', 'public.org_update_settings(uuid, jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.org_update_settings(uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'marqueurs réservés : droit d''exécuter inattendu sur public.org_update_settings';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'organizations_garde_modules' AND tgrelid = 'core.organizations'::regclass AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'marqueurs réservés : le trigger organizations_garde_modules est absent de core.organizations';
  END IF;
END $controle$;
