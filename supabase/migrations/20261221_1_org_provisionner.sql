-- 20261221_1_org_provisionner.sql
-- ============================================================================
-- Création d'entreprise, lot 1 : poser ce qu'une entreprise doit avoir pour que
-- l'application fonctionne.
--
-- Une entreprise porte deux lignes : core.organizations (clients, leads,
-- contrats, réglages) et majordhome.organizations (planning, équipe). Sans la
-- seconde, le planning, le pipeline, le SAV et les tournées lèvent
-- « Organisation majordhome introuvable ». Tout le reste a un repli dans le
-- code ou se crée depuis /settings/* : org_provisionner ne pose donc que cette
-- ligne, et ne copie jamais rien d'une autre entreprise.
--
--   · majordhome.org_provisionner(uuid) : la logique. Schéma non servi par
--     l'API, fermée à tous sauf au serveur ; appelée par inscription_finaliser
--     (20261221_3) et par le rattrapage (20261221_5). Idempotente.
--   · public.org_provisionner(uuid) : l'enveloppe du serveur (service_role).
--   · index unique sur majordhome.organizations(core_org_id) : une entreprise
--     n'a qu'une ligne planning, même sous deux appels simultanés.
-- Harnais : scripts/migration-rehearsal/assert-org-provisionner.sql. Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Une ligne planning par entreprise
-- ---------------------------------------------------------------------------
DO $doublons$
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id IS NOT NULL GROUP BY core_org_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'org_provisionner : deux lignes majordhome.organizations partagent un core_org_id, index unique impossible';
  END IF;
END $doublons$;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_core_org_id_key
  ON majordhome.organizations (core_org_id) WHERE core_org_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. La logique
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.org_provisionner(p_core_org_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_name   text;
  v_slug   text;
  v_app_id text;
  v_id     uuid;
BEGIN
  -- Verrou sur l'entreprise : deux appels simultanés passent l'un après l'autre.
  SELECT o.name, o.slug, o.app_id INTO v_name, v_slug, v_app_id
  FROM core.organizations o
  WHERE o.id = p_core_org_id
  FOR UPDATE;

  IF NOT FOUND OR v_app_id IS DISTINCT FROM 'majordhome' THEN
    RAISE EXCEPTION 'entreprise_introuvable' USING ERRCODE = 'P0002';
  END IF;

  SELECT m.id INTO v_id FROM majordhome.organizations m WHERE m.core_org_id = p_core_org_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  v_slug := COALESCE(NULLIF(trim(v_slug), ''), NULLIF(core.generate_slug(v_name), ''), 'entreprise');
  IF EXISTS (SELECT 1 FROM majordhome.organizations m WHERE m.slug = v_slug) THEN
    v_slug := v_slug || '-' || left(p_core_org_id::text, 8);
  END IF;

  INSERT INTO majordhome.organizations (name, slug, core_org_id)
  VALUES (v_name, v_slug, p_core_org_id)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. L'enveloppe du serveur
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.org_provisionner(p_core_org_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'core', 'public'
AS $function$
BEGIN
  -- Autorisation positive : sans jeton, anonyme ou compte connecté, rien n'est TRUE.
  IF (auth.role() = 'service_role') IS NOT TRUE THEN
    RAISE EXCEPTION 'Réservé au serveur' USING ERRCODE = '42501';
  END IF;
  RETURN majordhome.org_provisionner(p_core_org_id);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Droit d'exécuter (PUBLIC n'est pas optionnel : anon en hérite)
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION majordhome.org_provisionner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.org_provisionner(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.org_provisionner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.org_provisionner(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Contrôle : par NOM. Un écart annule toute la migration.
-- ---------------------------------------------------------------------------
DO $controle$
DECLARE v_liste text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
  INTO v_liste
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('majordhome', 'public') AND p.proname = 'org_provisionner'
    AND (has_function_privilege('anon', p.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
         OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'));
  IF v_liste IS NOT NULL THEN
    RAISE EXCEPTION 'org_provisionner : droit d''exécuter inattendu sur %', v_liste;
  END IF;
END $controle$;
