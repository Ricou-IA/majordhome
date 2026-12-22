-- 20270103_1_conditions_acceptation.sql
-- ============================================================================
-- Acceptation des conditions générales de vente d'Arpet, avec sa date et sa version
-- (articles 3 et 5 des conditions) : à l'inscription, puis à chaque souscription.
--
--   * majordhome.conditions_versions       versions publiées. VIDE = rien n'est demandé à l'inscription,
--                                          et la souscription en ligne est refusée (edge `abonnement`).
--   * majordhome.conditions_acceptations   journal : entreprise, compte, version, moment, contexte.
--   * bucket privé `conditions`            le PDF de chaque version ; aucune policy : seule l'edge
--                                          `conditions` en remet un lien temporaire.
--   * public.inscription_finaliser(p_conditions)  corps de 20261222_1 + l'acceptation. Le paramètre a un
--                                          défaut : l'appel sans argument de l'écran en ligne reste valable.
--
-- La version en vigueur est la dernière dont la date est passée. Une version publiée ne se modifie pas : on en
-- publie une autre. Aucun membre ne lit ni n'écrit ces tables. Rejouable.
-- Ne plus rejouer 20261221_3 ni 20261222_1 après celle-ci : elles recréeraient la fonction sans argument.
-- Publier : docs/regles/abonnement.md. Harnais : scripts/migration-rehearsal/assert-conditions-acceptation.sql.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Versions et acceptations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.conditions_versions (
  version       text PRIMARY KEY CHECK (version ~ '^[0-9A-Za-z.-]{1,40}$'),
  en_vigueur_le timestamptz NOT NULL,
  fichier       text NOT NULL UNIQUE CHECK (fichier ~ '^[0-9A-Za-z._-]+\.pdf$'),
  empreinte     text NOT NULL CHECK (empreinte ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN majordhome.conditions_versions.empreinte IS 'SHA-256 du PDF publié : prouve quel texte a été accepté.';

CREATE TABLE IF NOT EXISTS majordhome.conditions_acceptations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  core_org_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  version     text NOT NULL REFERENCES majordhome.conditions_versions(version),
  contexte    text NOT NULL CHECK (contexte IN ('inscription', 'souscription')),
  user_id     uuid NOT NULL,
  email       text,
  accepte_le  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN majordhome.conditions_acceptations.accepte_le IS
  'Heure du serveur. Inscription : création de l''entreprise, juste après la confirmation de l''adresse. Souscription : clic sur S''abonner.';
CREATE INDEX IF NOT EXISTS conditions_acceptations_org_idx ON majordhome.conditions_acceptations (core_org_id, accepte_le DESC);

ALTER TABLE majordhome.conditions_versions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE majordhome.conditions_acceptations ENABLE ROW LEVEL SECURITY;
-- Aucune policy : aucun compte connecté ne lit ni n'écrit ces tables en direct.
REVOKE ALL ON majordhome.conditions_versions, majordhome.conditions_acceptations FROM PUBLIC, anon, authenticated;

-- Un texte accepté ne change plus.
CREATE OR REPLACE FUNCTION majordhome.conditions_version_figee()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'majordhome', 'pg_temp'
AS $function$ BEGIN RAISE EXCEPTION 'conditions_version_figee' USING ERRCODE = '42501'; END; $function$;
DROP TRIGGER IF EXISTS conditions_versions_figees ON majordhome.conditions_versions;
CREATE TRIGGER conditions_versions_figees BEFORE UPDATE ON majordhome.conditions_versions
  FOR EACH ROW EXECUTE FUNCTION majordhome.conditions_version_figee();

INSERT INTO storage.buckets (id, name, public) VALUES ('conditions', 'conditions', false) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. La version en vigueur : { version, fichier }, NULL si rien n'est publié
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.conditions_en_vigueur()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'majordhome', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('version', v.version, 'fichier', v.fichier)
  FROM majordhome.conditions_versions v WHERE v.en_vigueur_le <= now()
  ORDER BY v.en_vigueur_le DESC, v.created_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.conditions_en_vigueur()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'majordhome', 'pg_temp'
AS $function$ SELECT majordhome.conditions_en_vigueur(); $function$;

-- ---------------------------------------------------------------------------
-- 3. Souscription : trace posée par l'edge `abonnement` avant d'ouvrir la page de paiement
-- ---------------------------------------------------------------------------
-- Rend vrai si la version est celle en vigueur et que l'acceptation est notée, faux sinon.
CREATE OR REPLACE FUNCTION public.conditions_accepter(p_org_id uuid, p_user_id uuid, p_version text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'majordhome', 'core', 'pg_temp'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.organization_members m
                 WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'org_admin' AND m.status = 'active') THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (p_version = majordhome.conditions_en_vigueur()->>'version') IS NOT TRUE THEN RETURN false; END IF;
  INSERT INTO majordhome.conditions_acceptations (core_org_id, version, contexte, user_id, email)
  VALUES (p_org_id, p_version, 'souscription', p_user_id, (SELECT p.email FROM core.profiles p WHERE p.id = p_user_id));
  RETURN true;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Inscription
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.inscription_finaliser();

CREATE OR REPLACE FUNCTION public.inscription_finaliser(p_conditions text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'core', 'majordhome', 'public'
AS $function$
DECLARE
  v_uid         uuid := auth.uid();
  v_email       text;
  v_confirme    timestamptz;
  v_meta        jsonb;
  v_profil_org  uuid;
  v_profil_app  text;
  v_nom         text;
  v_full_name   text;
  v_org_id      uuid;
  v_slug        text;
  v_conditions  text := majordhome.conditions_en_vigueur()->>'version';
BEGIN
  -- 1. Sans compte, rien.
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_authentifie' USING ERRCODE = '42501';
  END IF;

  -- 2. Un appel à la fois par compte (double clic, deux onglets).
  PERFORM pg_advisory_xact_lock(hashtextextended('inscription:' || v_uid::text, 0));

  -- 3. Le compte existe et son e-mail est confirmé.
  SELECT u.email, u.email_confirmed_at, COALESCE(u.raw_user_meta_data, '{}'::jsonb)
    INTO v_email, v_confirme, v_meta
  FROM auth.users u
  WHERE u.id = v_uid;

  IF (v_confirme IS NOT NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'email_non_confirme' USING ERRCODE = '42501';
  END IF;

  -- 4. Profil déjà là : son entreprise si c'est une entreprise de l'application, sinon refus.
  SELECT p.org_id, o.app_id INTO v_profil_org, v_profil_app
  FROM core.profiles p
  LEFT JOIN core.organizations o ON o.id = p.org_id
  WHERE p.id = v_uid;

  IF FOUND THEN
    IF (v_profil_org IS NOT NULL AND v_profil_app = 'majordhome') IS NOT TRUE THEN
      RAISE EXCEPTION 'profil_existant' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('org_id', v_profil_org, 'cree', false);
  END IF;

  -- 5. Un invité ou un client du portail ne devient pas une entreprise.
  IF EXISTS (SELECT 1 FROM core.organization_members m
             WHERE m.user_id = v_uid
                OR (m.user_id IS NULL AND v_email IS NOT NULL AND lower(m.invited_email) = lower(v_email))) THEN
    RAISE EXCEPTION 'deja_membre' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.clients c WHERE c.auth_user_id = v_uid) THEN
    RAISE EXCEPTION 'compte_client' USING ERRCODE = '42501';
  END IF;

  -- Le nom : une chaîne (pas un nombre ni un objet rendu en texte), débarrassée des blancs et des
  -- invisibles de ses bords (insécables, largeur nulle), sans caractère de contrôle.
  -- Codes écrits en \x (hexadécimal) : la forme \u a été décodée en caractères invisibles par un outil
  -- de transport lors de la première application (2026-12-13).
  IF jsonb_typeof(v_meta) = 'object' AND jsonb_typeof(v_meta->'entreprise_nom') = 'string' THEN
    v_nom := regexp_replace(v_meta->>'entreprise_nom', '^[\s\xA0\x200B-\x200D\x2060\xFEFF]+|[\s\xA0\x200B-\x200D\x2060\xFEFF]+$', '', 'g');
  END IF;
  IF (char_length(v_nom) BETWEEN 2 AND 120 AND v_nom !~ '[\x01-\x1F\x7F]') IS NOT TRUE THEN
    RAISE EXCEPTION 'nom_entreprise_manquant' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_meta->'full_name') = 'string' THEN
    v_full_name := NULLIF(left(regexp_replace(regexp_replace(v_meta->>'full_name', '[\x01-\x1F\x7F]', ' ', 'g'), '^\s+|\s+$', '', 'g'), 120), '');
  END IF;

  -- Les conditions en vigueur, acceptées : case cochée à l'inscription (métadonnées) ou à l'écran de reprise
  -- (paramètre). Aucune version publiée ⇒ rien n'est demandé.
  IF v_conditions IS NOT NULL
     AND (v_conditions IN (p_conditions, CASE WHEN jsonb_typeof(v_meta) = 'object' THEN v_meta->>'conditions_version' END)) IS NOT TRUE THEN
    RAISE EXCEPTION 'conditions_a_accepter' USING ERRCODE = '22023';
  END IF;

  -- 6. L'entreprise. L'identifiant est tiré avant l'insertion : il départage deux slugs identiques.
  v_org_id := gen_random_uuid();
  v_slug := COALESCE(NULLIF(core.generate_slug(v_nom), ''), 'entreprise');
  PERFORM pg_advisory_xact_lock(hashtextextended('inscription-slug:' || v_slug, 0));
  IF EXISTS (SELECT 1 FROM core.organizations o WHERE o.slug = v_slug)
     OR EXISTS (SELECT 1 FROM majordhome.organizations m WHERE m.slug = v_slug) THEN
    v_slug := v_slug || '-' || left(v_org_id::text, 8);
  END IF;

  INSERT INTO core.organizations (id, name, slug, app_id, settings)
  VALUES (v_org_id, v_nom, v_slug, 'majordhome',
          jsonb_build_object('statut_commercial', 'essai',
                             'essai_depuis', to_char((now() AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD'),
                             -- Nom commercial : celui de l'inscription (lu par les documents et l'écran Identité).
                             'brand_name', v_nom,
                             -- CRM seul : les modules ouverts par défaut au catalogue sont fermés à la naissance.
                             'modules', jsonb_build_object('entretiens', false, 'solaire', false, 'thermique', false)));

  -- 7. La ligne planning.
  PERFORM majordhome.org_provisionner(v_org_id);

  -- 8. Le profil administrateur ; son trigger pose l'adhésion, qu'on affirme ensuite.
  INSERT INTO core.profiles (id, org_id, email, full_name, app_role, app_id)
  VALUES (v_uid, v_org_id, v_email, v_full_name, 'org_admin', 'majordhome');

  UPDATE core.organization_members
     SET role = 'org_admin', status = 'active'
   WHERE org_id = v_org_id AND user_id = v_uid;
  IF NOT FOUND THEN
    INSERT INTO core.organization_members (org_id, user_id, role, status)
    VALUES (v_org_id, v_uid, 'org_admin', 'active');
  END IF;

  -- 9. La ressource planning (exige l'adhésion org_admin de l'appelant : posée à l'instant).
  PERFORM public.team_member_ensure_for_user(v_org_id, v_uid, NULL);

  -- 10. La trace de l'acceptation, dans la même transaction que l'entreprise.
  IF v_conditions IS NOT NULL THEN
    INSERT INTO majordhome.conditions_acceptations (core_org_id, version, contexte, user_id, email)
    VALUES (v_org_id, v_conditions, 'inscription', v_uid, v_email);
  END IF;

  RETURN jsonb_build_object('org_id', v_org_id, 'cree', true);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Droits (PUBLIC n'est pas optionnel : anon en hérite), puis contrôle par nom
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION majordhome.conditions_version_figee(), majordhome.conditions_en_vigueur(), public.conditions_en_vigueur(),
  public.conditions_accepter(uuid, uuid, text), public.inscription_finaliser(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.conditions_en_vigueur(), public.conditions_accepter(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.inscription_finaliser(text) TO authenticated, service_role;

DO $controle$
DECLARE v_liste text; v_nombre int;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') FILTER (
           WHERE has_function_privilege('anon', p.oid, 'EXECUTE')
              OR has_function_privilege('authenticated', p.oid, 'EXECUTE') <> (p.proname = 'inscription_finaliser')), count(*)
    INTO v_liste, v_nombre
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'majordhome')
    AND p.proname IN ('conditions_version_figee', 'conditions_en_vigueur', 'conditions_accepter', 'inscription_finaliser');
  IF v_liste IS NOT NULL OR v_nombre <> 5 THEN
    RAISE EXCEPTION 'conditions : % fonction(s), droit inattendu sur %', v_nombre, COALESCE(v_liste, 'aucune');
  END IF;
END $controle$;

NOTIFY pgrst, 'reload schema';
