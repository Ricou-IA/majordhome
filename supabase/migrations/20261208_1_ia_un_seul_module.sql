-- 20261208_1_ia_un_seul_module.sql — Toute l'IA en un seul module (décision d'Eric, 2026-12-05).
--
-- Le module `ia_service` ouvre désormais toute l'IA : notice, documentation, Assistant (exploration de la base),
-- recherche web. Les clés `exploration_base`, `questions_documents` et `assistant` ne sont plus au catalogue
-- (src/lib/modules.js) et n'ouvrent plus rien.
--
-- Seule écriture en base : la garde de l'Assistant ne demande plus que `ia_service`. Tout le reste de la fonction est
-- repris À L'IDENTIQUE de 20261204_2 (administrateur actif, une seule organisation, profil rangé, pas super_admin).
-- Les valeurs restées dans `settings.modules` (Mayer) ne sont pas effacées : elles ne servent plus à rien.

CREATE OR REPLACE FUNCTION majordhome.assistant_base_garde(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_modules jsonb;
BEGIN
  IF v_uid IS NULL OR p_org_id IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  -- administrateur ACTIF de l'organisation demandée
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.role = 'org_admin' AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  -- UNE seule organisation, quel que soit l'état de l'adhésion : une requête libre lit tout ce que la RLS de
  -- l'appelant laisse passer, donc les lignes de toutes ses organisations.
  IF ((SELECT count(DISTINCT om.org_id) FROM core.organization_members om WHERE om.user_id = v_uid) = 1) IS NOT TRUE THEN
    RAISE EXCEPTION 'plusieurs_organisations' USING ERRCODE = '42501';
  END IF;
  -- profil rangé dans cette organisation, et pas super_admin (la RLS de core lui montre toutes les entreprises)
  IF ((SELECT p.org_id = p_org_id AND p.app_role <> 'super_admin' FROM core.profiles p WHERE p.id = v_uid)) IS NOT TRUE THEN
    RAISE EXCEPTION 'compte_non_admis' USING ERRCODE = '42501';
  END IF;
  -- module IA ouvert par Baikal : booléen JSON strict
  SELECT o.settings -> 'modules' INTO v_modules FROM core.organizations o WHERE o.id = p_org_id;
  IF (v_modules -> 'ia_service' = 'true'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION 'module_ferme' USING ERRCODE = '42501';
  END IF;
END;
$$;
COMMENT ON FUNCTION majordhome.assistant_base_garde(uuid) IS 'Assistant IA : refuse (42501) tout appelant qui n''est pas l''org_admin actif d''une seule organisation (profil rangé dans celle-ci, pas super_admin) dont le module IA (ia_service) est ouvert. Appelée par public.assistant_base_lire.';
REVOKE EXECUTE ON FUNCTION majordhome.assistant_base_garde(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.assistant_base_garde(uuid) TO authenticated, service_role;
