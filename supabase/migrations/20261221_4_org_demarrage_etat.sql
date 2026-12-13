-- 20261221_4_org_demarrage_etat.sql
-- ============================================================================
-- Création d'entreprise, lot 1 : ce qu'il reste à régler à une entreprise neuve.
--
--   public.org_demarrage_etat() RETURNS jsonb
--     = {"types_equipement": bool, "tarifs": bool, "equipe": bool, "clients": bool}
--
-- L'encadré « Pour bien démarrer » reste calculé à UN endroit :
-- src/lib/organisation/demarrage.js (identité, mentions, logo… lus dans
-- settings). Cette fonction ne rend que les quatre faits que le navigateur ne
-- peut pas lire dans settings ; le lot 2 les branche dans etapesDeDemarrage.
--
-- Aucun paramètre : l'entreprise est celle du profil de l'appelant, qui doit en
-- être org_admin par son adhésion active. Sinon 42501. Lecture seule.
--
-- De quel identifiant dépend org_id (catalogue de production, 2026-12-13) — une
-- requête sur le mauvais identifiant rend toujours faux, sans erreur :
--   · majordhome.pricing_equipment_types.org_id → core.organizations(id)
--   · majordhome.pricing_zones.org_id           → core.organizations(id)
--   · majordhome.pricing_rates.org_id           → core.organizations(id)
--   · majordhome.clients.org_id                 → core.organizations(id)
--   · core.organization_members.org_id          → core.organizations(id)
-- (majordhome.team_members.org_id, lui, vise majordhome.organizations : non lu ici.)
--
-- Les quatre faits :
--   · types_equipement : au moins un type d'équipement actif ;
--   · tarifs           : au moins un tarif (une zone seule ne suffit pas) ;
--   · equipe           : au moins un autre membre actif que l'appelant ;
--   · clients          : au moins un client qui n'est pas un brouillon web.
-- Harnais : scripts/migration-rehearsal/assert-org-demarrage-etat.sql. Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.org_demarrage_etat()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'core', 'majordhome', 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_org_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_authentifie' USING ERRCODE = '42501';
  END IF;

  -- L'entreprise du profil, si l'appelant en est administrateur par son adhésion active.
  SELECT p.org_id INTO v_org_id
  FROM core.profiles p
  JOIN core.organizations o ON o.id = p.org_id AND o.app_id = 'majordhome'
  JOIN core.organization_members m ON m.org_id = p.org_id AND m.user_id = p.id
  WHERE p.id = v_uid AND m.role = 'org_admin' AND m.status = 'active';

  IF (v_org_id IS NOT NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'org_admin_requis' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'types_equipement', EXISTS (SELECT 1 FROM majordhome.pricing_equipment_types t WHERE t.org_id = v_org_id AND t.is_active IS TRUE),
    'tarifs',           EXISTS (SELECT 1 FROM majordhome.pricing_rates r WHERE r.org_id = v_org_id),
    'equipe',           EXISTS (SELECT 1 FROM core.organization_members m
                                WHERE m.org_id = v_org_id AND m.status = 'active' AND m.user_id IS NOT NULL AND m.user_id <> v_uid),
    'clients',          EXISTS (SELECT 1 FROM majordhome.clients c WHERE c.org_id = v_org_id AND c.is_web_draft IS NOT TRUE)
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Droit d'exécuter (PUBLIC n'est pas optionnel : anon en hérite)
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.org_demarrage_etat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_demarrage_etat() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contrôle : par NOM. Un écart annule toute la migration.
-- ---------------------------------------------------------------------------
DO $controle$
DECLARE v_liste text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
  INTO v_liste
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.proname = 'org_demarrage_etat'
    AND (n.nspname <> 'public'
         OR pg_get_function_identity_arguments(p.oid) <> ''
         OR has_function_privilege('anon', p.oid, 'EXECUTE')
         OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_liste IS NOT NULL THEN
    RAISE EXCEPTION 'org_demarrage_etat : fonction ou droit d''exécuter inattendu sur %', v_liste;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'org_demarrage_etat') THEN
    RAISE EXCEPTION 'org_demarrage_etat : fonction absente';
  END IF;
END $controle$;
