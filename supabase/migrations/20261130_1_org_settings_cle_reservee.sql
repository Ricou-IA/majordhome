-- 20261130_1 — org_update_settings ne change plus `settings.modules`.
--
-- Le palier (modules ouverts) et l'interrupteur de chaque module ne s'écrivent que par Baikal : edge `baikal-admin` →
-- RPC `org_set_modules` (service_role, journal `org_modules_journal`). Jusqu'ici `org_update_settings` (org_admin, fusion
-- JSONB de premier niveau) laissait un administrateur d'entreprise se donner n'importe quel module en envoyant
-- `{"modules": {...}}` — sans passer par Baikal, sans journal.
--
-- Règle : un patch qui porte la clé `modules` n'est accepté que si sa valeur est IDENTIQUE à celle enregistrée (l'écran
-- peut renvoyer l'objet complet sans rien changer) ; sinon refus 42501 `cle_reservee`. La comparaison se fait contre la
-- valeur courante, relue sous verrou de ligne (`FOR UPDATE`) pour qu'un changement concurrent ne la rende pas caduque.
-- `modules: null` (retrait de la clé) est un changement, donc refusé. Le reste de la fonction est inchangé (membre actif
-- exigé, org_admin exigé, fusion `||`, P0002 si l'organisation n'existe pas) ; les deux gardes sont écrites en positif.
-- Droits inchangés : PUBLIC et anon n'exécutent pas, authenticated oui.
--
-- Trois durcissements dans la même migration :
--  1. Le patch doit être un objet JSON (`patch_invalide`, 22023) : un patch NULL, tableau ou scalaire rendait `?` NULL
--     ou faux et `settings || patch` écrasait les réglages, `modules` compris.
--  2. Seul un membre ACTIF org_admin écrit (le filtre `status = 'active'` manquait : « membre actif exigé » était faux).
--  3. Autre porte : `authenticated` a UPDATE sur la colonne `settings` de `core.organizations` (et de la vue
--     `public.organizations`), et la policy `orgs_update_secure` laisse l'org_admin écrire directement par PostgREST.
--     Un déclencheur BEFORE UPDATE OF settings refuse tout changement de `modules` hors `service_role` (celui de
--     `org_set_modules` via baikal-admin). Un appel SANS jeton (migration, rôle postgres, SQL Editor) passe.

CREATE OR REPLACE FUNCTION public.org_update_settings(
  p_org_id uuid,
  p_patch jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = core, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_courant jsonb;
  v_new_settings jsonb;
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

  -- 2. Réglages courants relus sous verrou (la comparaison de la clé réservée porte sur cette valeur)
  SELECT settings INTO v_courant
  FROM core.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Org % not found', p_org_id USING ERRCODE = 'P0002';
  END IF;

  -- 3. Clé réservée : `modules` ne se change que par Baikal (org_set_modules). Une valeur identique passe.
  IF p_patch ? 'modules' AND (p_patch->'modules') IS DISTINCT FROM (v_courant->'modules') THEN
    RAISE EXCEPTION 'cle_reservee' USING ERRCODE = '42501';
  END IF;

  -- 4. Shallow merge JSONB (|| opérateur 1er niveau seulement)
  --    Convention : l'UI envoie des patches plats au 1er niveau.
  --    Pour les sous-arbres (territoire_centers), l'UI envoie l'arbre entier.
  UPDATE core.organizations
  SET settings = COALESCE(settings, '{}'::jsonb) || p_patch,
      updated_at = NOW()
  WHERE id = p_org_id
  RETURNING settings INTO v_new_settings;

  RETURN v_new_settings;
END;
$$;

-- ── Porte directe : changer `modules` par UPDATE de core.organizations (PostgREST, vue publique) ────────────
CREATE OR REPLACE FUNCTION core.organizations_garde_modules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = core, public
AS $$
DECLARE
  v_claims text := NULLIF(current_setting('request.jwt.claims', true), '');
  v_role text;
BEGIN
  IF NEW.settings->'modules' IS NOT DISTINCT FROM OLD.settings->'modules' THEN
    RETURN NEW;
  END IF;
  -- Le rôle du jeton : `request.jwt.claims` (PostgREST récent) ou `request.jwt.claim.role` (ancien format).
  IF v_claims IS NOT NULL THEN
    BEGIN
      v_role := v_claims::jsonb->>'role';
    EXCEPTION WHEN others THEN
      v_role := NULL;
    END;
  END IF;
  v_role := COALESCE(v_role, NULLIF(current_setting('request.jwt.claim.role', true), ''));
  -- Aucun jeton du tout (migration, rôle postgres) : passe. Un jeton qui n'est pas service_role : refus.
  IF v_role IS NULL AND v_claims IS NULL AND NULLIF(current_setting('request.jwt.claim.sub', true), '') IS NULL THEN
    RETURN NEW;
  END IF;
  IF (v_role = 'service_role') IS TRUE THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'cle_reservee' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS organizations_garde_modules ON core.organizations;
CREATE TRIGGER organizations_garde_modules
  BEFORE UPDATE OF settings ON core.organizations
  FOR EACH ROW EXECUTE FUNCTION core.organizations_garde_modules();

-- Un CREATE OR REPLACE conserve les droits existants ; on les réaffirme (PUBLIC compris : sans lui, le REVOKE anon seul
-- ne retire rien, PostgreSQL accordant EXECUTE à PUBLIC par défaut).
REVOKE EXECUTE ON FUNCTION public.org_update_settings(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_update_settings(uuid, jsonb) TO authenticated;

COMMENT ON FUNCTION public.org_update_settings IS
  'Merge JSONB shallow des settings d''une org. Réservée org_admin. Refuse de changer settings.modules (cle_reservee) : palier et interrupteurs ne s''écrivent que par Baikal (org_set_modules). Cf docs/superpowers/specs/2026-05-22-multitenant-settings-organization-design.md §8.4';
