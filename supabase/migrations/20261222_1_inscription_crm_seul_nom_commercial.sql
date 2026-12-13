-- 20261222_1_inscription_crm_seul_nom_commercial.sql
-- ============================================================================
-- Création d'entreprise, suite de la recette du lot 2 (2026-12-13) : deux ajouts à
-- public.inscription_finaliser(), rien d'autre ne change (mêmes refus, mêmes verrous,
-- mêmes droits ; corps repris de 20261221_3).
--
--   1. CRM seul (Eric 2026-12-13 : « CRM pour commencer »). Une entreprise qui s'inscrit
--      naît avec settings.modules = { entretiens: false, solaire: false, thermique: false } :
--      ce sont les trois modules que le catalogue (src/lib/modules.js, `parDefaut`) ouvre
--      sans drapeau. Le CRM reste ouvert ; les autres modules sont déjà fermés par défaut.
--      Un module s'ouvre ensuite depuis Baikal (org_set_modules), comme pour toute entreprise.
--      Le test scripts/entreprise-neuve.test.mjs refuse un module ajouté au catalogue avec
--      `parDefaut: true` qui ne serait pas fermé ici.
--   2. Nom commercial. settings.brand_name = le nom saisi à l'inscription : l'écran
--      Identité l'affichait vide et « obligatoire » alors que l'artisan venait de le donner.
--
-- `modules` est une clé réservée (20261221_2) : elle se pose ici à l'INSERT, par une fonction
-- SECURITY DEFINER ; la garde de core.organizations ne joue que sur un changement.
-- Les entreprises existantes ne sont pas touchées (aucun UPDATE).
-- Harnais : scripts/migration-rehearsal/assert-inscription-finaliser.sql. Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.inscription_finaliser()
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

  RETURN jsonb_build_object('org_id', v_org_id, 'cree', true);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Droit d'exécuter (PUBLIC n'est pas optionnel : anon en hérite)
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.inscription_finaliser() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inscription_finaliser() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Contrôle : par NOM. Un écart annule toute la migration.
-- ---------------------------------------------------------------------------
DO $controle$
DECLARE v_liste text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
  INTO v_liste
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.proname = 'inscription_finaliser'
    AND (n.nspname <> 'public'
         OR pg_get_function_identity_arguments(p.oid) <> ''
         OR has_function_privilege('anon', p.oid, 'EXECUTE')
         OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_liste IS NOT NULL THEN
    RAISE EXCEPTION 'inscription_finaliser : fonction ou droit d''exécuter inattendu sur %', v_liste;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'inscription_finaliser') THEN
    RAISE EXCEPTION 'inscription_finaliser : fonction absente';
  END IF;
END $controle$;

-- ---------------------------------------------------------------------------
-- Contrôle : la fonction en place pose bien le nom commercial et ferme les trois modules.
-- ---------------------------------------------------------------------------
DO $controle_contenu$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'inscription_finaliser';
  IF (v_src LIKE '%''brand_name'', v_nom%'
      AND v_src LIKE '%''entretiens'', false%'
      AND v_src LIKE '%''solaire'', false%'
      AND v_src LIKE '%''thermique'', false%') IS NOT TRUE THEN
    RAISE EXCEPTION 'inscription_finaliser : nom commercial ou fermeture des modules absents de la fonction';
  END IF;
END $controle_contenu$;
