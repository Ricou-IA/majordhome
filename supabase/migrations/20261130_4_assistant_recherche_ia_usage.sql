-- 20261130_4_assistant_recherche_ia_usage.sql — recherche de pièce (Hermes) sur les crédits IA.
-- Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md § 6.6.
-- La colonne assistant_recherches.ia_usage_id existe depuis 20261130_2 ; assistant_recherches n'a aucune policy
-- d'écriture : le lien vers la ligne de journal passe par cette RPC service_role seul. Garde positive : la recherche
-- ET la ligne de journal existent et sont de la MÊME org (CORE), sinon refus. Ne touche pas assistant_recherche_ouvrir
-- (appelée aussi hors crédits).
-- Répétée sur scripts/migration-rehearsal/ (assert-assistant-recherche-ia-usage.sql).

CREATE OR REPLACE FUNCTION public.assistant_recherche_lier_usage(p_id uuid, p_ia_usage_id uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_org_recherche uuid;
  v_org_usage uuid;
BEGIN
  SELECT r.org_id INTO v_org_recherche FROM majordhome.assistant_recherches r WHERE r.id = p_id;
  IF v_org_recherche IS NULL THEN
    RAISE EXCEPTION 'recherche_introuvable' USING ERRCODE = 'P0002';
  END IF;
  SELECT u.org_id INTO v_org_usage FROM majordhome.ia_usages u WHERE u.id = p_ia_usage_id;
  IF v_org_usage IS NULL THEN
    RAISE EXCEPTION 'usage_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_org_recherche = v_org_usage) IS NOT TRUE THEN
    RAISE EXCEPTION 'usage_autre_organisation' USING ERRCODE = '42501';
  END IF;
  UPDATE majordhome.assistant_recherches r SET ia_usage_id = p_ia_usage_id WHERE r.id = p_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assistant_recherche_lier_usage(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_recherche_lier_usage(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.assistant_recherche_lier_usage(uuid, uuid) IS
  'Lie une recherche de pièce à sa ligne de journal IA (service_role) : les deux existent et sont de la même org CORE.';

-- Lecture du lien (service_role) : la vue publique de la recherche ne porte pas ia_usage_id (écran), et le cron ne connaît
-- que id / run_id / created_at. Rend NULL si la recherche n'existe pas ou n'est pas sur les crédits.
CREATE OR REPLACE FUNCTION public.assistant_recherche_usage_lire(p_id uuid) RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT r.ia_usage_id FROM majordhome.assistant_recherches r WHERE r.id = p_id;
$$;
REVOKE EXECUTE ON FUNCTION public.assistant_recherche_usage_lire(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_recherche_usage_lire(uuid) TO service_role;
COMMENT ON FUNCTION public.assistant_recherche_usage_lire(uuid) IS
  'Id de la ligne de journal IA d''une recherche de pièce (service_role), NULL si la recherche n''est pas sur les crédits.';
