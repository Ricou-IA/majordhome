-- assert-inscription-finaliser.sql — vérifie 20261221_3_inscription_finaliser.sql.
-- Un compte confirmé et sans profil obtient, par un seul appel, une entreprise complète : deux lignes d'organisation,
-- profil administrateur, adhésion, ressource planning. Tout autre compte est refusé et rien n'est écrit.
-- Comptes et entreprises fabriqués ici. Tous les écarts sont relevés avant l'échec final.

-- Joue p_sql sous un rôle PostgreSQL (NULL = propriétaire) et une identité de jeton (rôle + sub).
-- Rend 'REFUS <message>' sur insufficient_privilege (42501), 'ERREUR <code> <message>' sur toute autre exception, sinon le résultat en texte.
CREATE FUNCTION pg_temp.essai(p_pg_role text, p_jwt_role text, p_sub uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
    PERFORM set_config('request.jwt.claim.role', coalesce(p_jwt_role, ''), true);
    IF p_pg_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_pg_role); END IF;
    EXECUTE p_sql INTO v_res;
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN
    v_res := 'REFUS ' || SQLERRM; -- le retour arrière du bloc rend aussi le rôle
  WHEN OTHERS THEN
    v_res := 'ERREUR ' || SQLSTATE || ' ' || SQLERRM; -- un refus qui n'est pas un 42501 se lit comme un écart, pas comme un arrêt
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  RETURN coalesce(v_res, 'NULL');
END $f$;

-- L'appel tel que le fait le navigateur d'un compte connecté.
CREATE FUNCTION pg_temp.finaliser(p_sub uuid) RETURNS text
LANGUAGE sql AS $f$ SELECT pg_temp.essai('authenticated', 'authenticated', p_sub, 'SELECT public.inscription_finaliser()::text') $f$;

-- Le nombre de lignes des cinq tables qu'une inscription écrit : identique avant et après tout refus.
CREATE FUNCTION pg_temp.compte() RETURNS text
LANGUAGE sql AS $f$
  SELECT concat_ws('/', (SELECT count(*) FROM core.organizations), (SELECT count(*) FROM majordhome.organizations),
                        (SELECT count(*) FROM core.profiles), (SELECT count(*) FROM core.organization_members),
                        (SELECT count(*) FROM majordhome.team_members))
$f$;

DO $$
DECLARE
  v_non_confirme uuid; v_sans_nom uuid; v_nom_blanc uuid; v_nom_court uuid; v_nom_long uuid;
  v_ok uuid; v_jumeau uuid; v_etoiles uuid; v_profil_seul uuid; v_profil_org uuid; v_profil_autre uuid;
  v_inactif uuid; v_invite_mail uuid; v_slug_planning uuid; v_sans_trigger uuid;
  v_membre uuid; v_client uuid; v_brouillon uuid; v_fantome uuid := gen_random_uuid();
  v_org_existante uuid; v_org_autre uuid; v_projet uuid; v_projet2 uuid;
  v_echecs text[] := '{}';
  v_res text; v_res2 text; v_n int; v_avant text; v_org uuid; v_org2 uuid; v_mdh uuid; v_oid oid; v_settings jsonb;
  v_jour text := to_char((now() AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD');
  r record;
BEGIN
  -- ── Fabrication ──
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('non-confirme@essai.test', NULL, '{"entreprise_nom":"Jamais Créée"}') RETURNING id INTO v_non_confirme;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('sans-nom@essai.test', now(), '{"source":"autre-produit"}') RETURNING id INTO v_sans_nom;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('nom-blanc@essai.test', now(), '{"entreprise_nom":"  "}') RETURNING id INTO v_nom_blanc;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('nom-court@essai.test', now(), '{"entreprise_nom":" X "}') RETURNING id INTO v_nom_court;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('nom-long@essai.test', now(), jsonb_build_object('entreprise_nom', repeat('a', 121))) RETURNING id INTO v_nom_long;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('gerant@essai.test', now(), '{"entreprise_nom":"  Chauffage Essai ","full_name":"Camille Essai"}') RETURNING id INTO v_ok;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('jumeau@essai.test', now(), '{"entreprise_nom":"Chauffage Essai"}') RETURNING id INTO v_jumeau;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('etoiles@essai.test', now(), '{"entreprise_nom":"★★★"}') RETURNING id INTO v_etoiles;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('profil-seul@essai.test', now(), '{"entreprise_nom":"Profil Seul"}') RETURNING id INTO v_profil_seul;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('profil-org@essai.test', now(), '{"entreprise_nom":"Profil Org"}') RETURNING id INTO v_profil_org;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('profil-autre@essai.test', now(), '{"entreprise_nom":"Profil Autre"}') RETURNING id INTO v_profil_autre;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('membre@essai.test', now(), '{"entreprise_nom":"Membre Invité"}') RETURNING id INTO v_membre;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('client@essai.test', now(), '{"entreprise_nom":"Client Portail"}') RETURNING id INTO v_client;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('brouillon@essai.test', now(), '{"entreprise_nom":"Client Brouillon"}') RETURNING id INTO v_brouillon;

  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('inactif@essai.test', now(), '{"entreprise_nom":"Membre Inactif"}') RETURNING id INTO v_inactif;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('invite-mail@essai.test', now(), '{"entreprise_nom":"Invité Par Mail"}') RETURNING id INTO v_invite_mail;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('slug-planning@essai.test', now(), '{"entreprise_nom":"Slug Pris Planning"}') RETURNING id INTO v_slug_planning;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('sans-trigger@essai.test', now(), '{"entreprise_nom":"Sans Trigger"}') RETURNING id INTO v_sans_trigger;

  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Existante', 'essai-existante', 'majordhome') RETURNING id INTO v_org_existante;
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Essai Existante', 'essai-existante', v_org_existante);
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Autre Produit Inscription', 'essai-autre-produit-inscription', NULL) RETURNING id INTO v_org_autre;
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_profil_seul, NULL, 'profil-seul@essai.test', 'user', 'majordhome');
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_profil_org, v_org_existante, 'profil-org@essai.test', 'user', 'majordhome');
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_profil_autre, v_org_autre, 'profil-autre@essai.test', 'user', 'default');
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_org_existante, v_membre, 'user', 'active');
  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_org_existante, v_inactif, 'user', 'inactive');
  INSERT INTO core.organization_members (org_id, user_id, role, status, invited_email) VALUES (v_org_existante, NULL, 'user', 'invited', 'Invite-Mail@essai.test');
  -- un slug pris dans majordhome.organizations seulement (ligne planning sans entreprise)
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Squatteur planning', 'slug-pris-planning', NULL);
  INSERT INTO core.projects (org_id, name) VALUES (v_org_existante, 'Client du portail') RETURNING id INTO v_projet;
  INSERT INTO core.projects (org_id, name) VALUES (v_org_existante, 'Brouillon web') RETURNING id INTO v_projet2;
  INSERT INTO majordhome.clients (project_id, org_id, display_name, auth_user_id) VALUES (v_projet, v_org_existante, 'Client du portail', v_client);
  INSERT INTO majordhome.clients (project_id, org_id, display_name, auth_user_id, is_web_draft) VALUES (v_projet2, v_org_existante, 'Brouillon web', v_brouillon, true);

  -- ── 1. Droit d'exécuter ──
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'inscription_finaliser';
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'inscription_finaliser : fonction public.inscription_finaliser() absente';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN v_echecs := v_echecs || text 'anon peut exécuter'; END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN v_echecs := v_echecs || text 'authenticated ne peut pas exécuter'; END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid) THEN v_echecs := v_echecs || text 'la fonction n''est pas SECURITY DEFINER'; END IF;
  IF COALESCE((SELECT proconfig::text FROM pg_proc WHERE oid = v_oid), '') NOT LIKE '%search_path=%' THEN v_echecs := v_echecs || text 'search_path non fixé'; END IF;

  -- ── 2. Refus : rien n'est écrit ──
  v_avant := pg_temp.compte();
  v_res := pg_temp.essai('anon', 'anon', NULL, 'SELECT public.inscription_finaliser()::text');
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('anon : REFUS attendu (%s)', v_res); END IF;
  v_res := pg_temp.essai(NULL, NULL, NULL, 'SELECT public.inscription_finaliser()::text');
  IF v_res <> 'REFUS non_authentifie' THEN v_echecs := v_echecs || format('sans jeton, en propriétaire : REFUS non_authentifie attendu (%s)', v_res); END IF;
  v_res := pg_temp.essai(NULL, 'service_role', NULL, 'SELECT public.inscription_finaliser()::text');
  IF v_res <> 'REFUS non_authentifie' THEN v_echecs := v_echecs || format('service_role sans compte : REFUS non_authentifie attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_fantome);
  IF v_res <> 'REFUS email_non_confirme' THEN v_echecs := v_echecs || format('compte absent de auth.users : REFUS email_non_confirme attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_non_confirme);
  IF v_res <> 'REFUS email_non_confirme' THEN v_echecs := v_echecs || format('e-mail non confirmé : REFUS email_non_confirme attendu (%s)', v_res); END IF;
  FOR r IN SELECT * FROM (VALUES (v_sans_nom, 'sans entreprise_nom (compte d''un autre produit)'), (v_nom_blanc, 'nom fait de blancs'),
                                 (v_nom_court, 'nom d''un seul caractère'), (v_nom_long, 'nom de 121 caractères')) AS t(id, cas) LOOP
    v_res := pg_temp.finaliser(r.id);
    IF v_res <> 'ERREUR 22023 nom_entreprise_manquant' THEN v_echecs := v_echecs || format('%s : 22023 nom_entreprise_manquant attendu (%s)', r.cas, v_res); END IF;
  END LOOP;
  -- un nom qui n'est pas une chaîne, un nom invisible, un nom à caractère de contrôle : même refus
  FOR r IN SELECT * FROM (VALUES ('12', 'nom qui est un nombre'), ('{"a":1}', 'nom qui est un objet'), ('["x","y"]', 'nom qui est un tableau'), ('true', 'nom qui est un booléen'),
                                 ('"\u00a0\u00a0\u00a0"', 'nom fait d''espaces insécables'), ('"\u200b\u200b\ufeff"', 'nom fait de caractères de largeur nulle'),
                                 ('" \u00a0X\u200b "', 'un seul caractère visible entre des invisibles'), ('"Ligne1\nLigne2"', 'nom à saut de ligne')) AS t(valeur, cas) LOOP
    UPDATE auth.users SET raw_user_meta_data = jsonb_build_object('entreprise_nom', r.valeur::jsonb) WHERE id = v_sans_nom;
    v_res := pg_temp.finaliser(v_sans_nom);
    IF v_res <> 'ERREUR 22023 nom_entreprise_manquant' THEN v_echecs := v_echecs || format('%s : 22023 nom_entreprise_manquant attendu (%s)', r.cas, v_res); END IF;
  END LOOP;
  UPDATE auth.users SET raw_user_meta_data = NULL WHERE id = v_sans_nom;
  v_res := pg_temp.finaliser(v_sans_nom);
  IF v_res <> 'ERREUR 22023 nom_entreprise_manquant' THEN v_echecs := v_echecs || format('métadonnées NULL : 22023 nom_entreprise_manquant attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_inactif);
  IF v_res <> 'REFUS deja_membre' THEN v_echecs := v_echecs || format('adhésion inactive sans profil : REFUS deja_membre attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_invite_mail);
  IF v_res <> 'REFUS deja_membre' THEN v_echecs := v_echecs || format('invitation par e-mail (sans compte lié, casse différente) : REFUS deja_membre attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_profil_seul);
  IF v_res <> 'REFUS profil_existant' THEN v_echecs := v_echecs || format('profil sans entreprise : REFUS profil_existant attendu (%s)', v_res); END IF;
  IF NOT EXISTS (SELECT 1 FROM core.profiles WHERE id = v_profil_seul AND org_id IS NULL AND app_role = 'user') THEN v_echecs := v_echecs || text 'profil sans entreprise : profil modifié'; END IF;
  v_res := pg_temp.finaliser(v_profil_autre);
  IF v_res <> 'REFUS profil_existant' THEN v_echecs := v_echecs || format('profil d''une entreprise d''un autre produit : REFUS profil_existant attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_membre);
  IF v_res <> 'REFUS deja_membre' THEN v_echecs := v_echecs || format('adhésion sans profil : REFUS deja_membre attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_client);
  IF v_res <> 'REFUS compte_client' THEN v_echecs := v_echecs || format('client du portail : REFUS compte_client attendu (%s)', v_res); END IF;
  v_res := pg_temp.finaliser(v_brouillon);
  IF v_res <> 'REFUS compte_client' THEN v_echecs := v_echecs || format('client brouillon web : REFUS compte_client attendu (%s)', v_res); END IF;
  -- profil d'une entreprise existante : rendue telle quelle, rien de créé
  v_res := pg_temp.finaliser(v_profil_org);
  IF v_res !~ '^\{' OR (v_res::jsonb->>'org_id') IS DISTINCT FROM v_org_existante::text OR (v_res::jsonb->'cree') IS DISTINCT FROM 'false'::jsonb THEN
    v_echecs := v_echecs || format('profil d''une entreprise existante : son org_id et cree=false attendus (%s)', v_res);
  END IF;
  IF pg_temp.compte() <> v_avant THEN v_echecs := v_echecs || format('des lignes ont été écrites par des appels refusés (%s puis %s)', v_avant, pg_temp.compte()); END IF;
  IF EXISTS (SELECT 1 FROM core.profiles WHERE id = v_profil_org AND app_role <> 'user') THEN v_echecs := v_echecs || text 'profil d''une entreprise existante : rôle modifié'; END IF;

  -- ── 3. Création ──
  v_res := pg_temp.finaliser(v_ok);
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb OR (v_res::jsonb->>'org_id') IS NULL THEN
    v_echecs := v_echecs || format('compte confirmé : {org_id, cree:true} attendu (%s)', v_res);
  ELSE
    v_org := (v_res::jsonb->>'org_id')::uuid;
    IF (SELECT count(*) FROM jsonb_object_keys(v_res::jsonb)) <> 2 THEN v_echecs := v_echecs || format('retour : exactement org_id et cree attendus (%s)', v_res); END IF;
    SELECT settings INTO v_settings FROM core.organizations WHERE id = v_org AND name = 'Chauffage Essai' AND app_id = 'majordhome' AND is_active AND slug = 'chauffage-essai';
    IF NOT FOUND THEN v_echecs := v_echecs || text 'core.organizations : nom (sans blancs autour), slug, app_id ou is_active inattendu';
    ELSIF v_settings IS DISTINCT FROM jsonb_build_object('statut_commercial', 'essai', 'essai_depuis', v_jour, 'brand_name', 'Chauffage Essai',
                                                        'modules', jsonb_build_object('entretiens', false, 'solaire', false, 'thermique', false)) THEN
      v_echecs := v_echecs || format('settings : statut_commercial, essai_depuis, brand_name et modules (CRM seul, 20261222_1) attendus (%s)', v_settings);
    END IF;
    SELECT count(*), min(id::text)::uuid INTO v_n, v_mdh FROM majordhome.organizations WHERE core_org_id = v_org;
    IF v_n <> 1 THEN v_echecs := v_echecs || format('1 ligne majordhome.organizations attendue, %s trouvée(s)', v_n); END IF;
    SELECT count(*) INTO v_n FROM core.profiles WHERE id = v_ok AND org_id = v_org AND app_role = 'org_admin' AND app_id = 'majordhome' AND email = 'gerant@essai.test' AND full_name = 'Camille Essai';
    IF v_n <> 1 THEN v_echecs := v_echecs || text 'profil : org_admin, org_id, app_id, e-mail ou nom inattendu'; END IF;
    SELECT count(*) INTO v_n FROM core.organization_members WHERE user_id = v_ok;
    IF v_n <> 1 OR NOT EXISTS (SELECT 1 FROM core.organization_members WHERE user_id = v_ok AND org_id = v_org AND role = 'org_admin' AND status = 'active') THEN
      v_echecs := v_echecs || format('adhésion : une seule, org_admin active attendue (%s ligne(s))', v_n);
    END IF;
    SELECT count(*) INTO v_n FROM majordhome.team_members WHERE user_id = v_ok;
    IF v_n <> 1 OR NOT EXISTS (SELECT 1 FROM majordhome.team_members WHERE user_id = v_ok AND org_id = v_mdh AND role = 'admin' AND is_active) THEN
      v_echecs := v_echecs || format('ressource planning : une seule, rôle admin, attendue (%s ligne(s))', v_n);
    END IF;

    -- second appel : la même entreprise, rien de plus
    v_avant := pg_temp.compte();
    v_res2 := pg_temp.finaliser(v_ok);
    IF v_res2 !~ '^\{' OR (v_res2::jsonb->>'org_id') IS DISTINCT FROM v_org::text OR (v_res2::jsonb->'cree') IS DISTINCT FROM 'false'::jsonb THEN
      v_echecs := v_echecs || format('second appel : même org_id et cree=false attendus (%s)', v_res2);
    END IF;
    IF pg_temp.compte() <> v_avant THEN v_echecs := v_echecs || format('second appel : des lignes ont été écrites (%s puis %s)', v_avant, pg_temp.compte()); END IF;

    -- le nouvel administrateur règle son entreprise, mais pas son statut commercial
    v_res := pg_temp.essai('authenticated', 'authenticated', v_ok, format($q$SELECT public.org_update_settings(%L, '{"legal_name":"X"}'::jsonb)::text$q$, v_org));
    IF v_res LIKE 'REFUS%' OR v_res LIKE 'ERREUR%' THEN v_echecs := v_echecs || format('le nouvel administrateur ne peut pas régler son entreprise (%s)', v_res); END IF;
    v_res := pg_temp.essai('authenticated', 'authenticated', v_ok, format($q$SELECT public.org_update_settings(%L, '{"statut_commercial":"client"}'::jsonb)::text$q$, v_org));
    IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('le nouvel administrateur change son statut commercial (%s)', v_res); END IF;
    IF (SELECT settings->>'statut_commercial' FROM core.organizations WHERE id = v_org) IS DISTINCT FROM 'essai' THEN v_echecs := v_echecs || text 'statut commercial modifié'; END IF;
  END IF;

  -- ── 4. Même nom d'entreprise, nom sans lettre ni chiffre ──
  v_res := pg_temp.finaliser(v_jumeau);
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('même nom d''entreprise : création attendue (%s)', v_res);
  ELSE
    v_org2 := (v_res::jsonb->>'org_id')::uuid;
    IF v_org2 IS NOT DISTINCT FROM v_org THEN v_echecs := v_echecs || text 'même nom d''entreprise : deux comptes dans la même entreprise'; END IF;
    SELECT count(DISTINCT slug) INTO v_n FROM majordhome.organizations WHERE core_org_id IN (v_org, v_org2);
    IF v_n <> 2 THEN v_echecs := v_echecs || format('même nom d''entreprise : 2 slugs planning différents attendus, %s trouvé(s)', v_n); END IF;
    SELECT count(DISTINCT slug) INTO v_n FROM core.organizations WHERE id IN (v_org, v_org2);
    IF v_n <> 2 THEN v_echecs := v_echecs || format('même nom d''entreprise : 2 slugs différents attendus, %s trouvé(s)', v_n); END IF;
    IF EXISTS (SELECT 1 FROM core.organization_members WHERE org_id = v_org2 AND user_id <> v_jumeau) THEN v_echecs := v_echecs || text 'même nom d''entreprise : un autre compte est membre de la seconde'; END IF;
  END IF;
  v_res := pg_temp.finaliser(v_etoiles);
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('nom sans lettre ni chiffre : création attendue (%s)', v_res);
  ELSIF NOT EXISTS (SELECT 1 FROM majordhome.organizations m JOIN core.organizations o ON o.id = m.core_org_id
                    WHERE o.id = (v_res::jsonb->>'org_id')::uuid AND o.name = '★★★' AND length(o.slug) > 0 AND length(m.slug) > 0) THEN
    v_echecs := v_echecs || text 'nom sans lettre ni chiffre : slug non vide attendu sur les deux lignes';
  END IF;

  -- slug libre dans core.organizations mais pris par une ligne planning : suffixé dans les deux tables
  v_res := pg_temp.finaliser(v_slug_planning);
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('slug pris côté planning : création attendue (%s)', v_res);
  ELSIF NOT EXISTS (SELECT 1 FROM majordhome.organizations m JOIN core.organizations o ON o.id = m.core_org_id
                    WHERE o.id = (v_res::jsonb->>'org_id')::uuid AND o.slug LIKE 'slug-pris-planning-%' AND m.slug = o.slug) THEN
    v_echecs := v_echecs || text 'slug pris côté planning : même slug suffixé attendu sur les deux lignes';
  END IF;

  -- sans le trigger d'adhésion du profil, la fonction pose elle-même l'adhésion org_admin
  ALTER TABLE core.profiles DISABLE TRIGGER trg_sync_profile_org_membership;
  v_res := pg_temp.finaliser(v_sans_trigger);
  ALTER TABLE core.profiles ENABLE TRIGGER trg_sync_profile_org_membership;
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('sans trigger d''adhésion : création attendue (%s)', v_res);
  ELSIF (SELECT count(*) FROM core.organization_members WHERE user_id = v_sans_trigger AND org_id = (v_res::jsonb->>'org_id')::uuid AND role = 'org_admin' AND status = 'active') <> 1 THEN
    v_echecs := v_echecs || text 'sans trigger d''adhésion : une adhésion org_admin active attendue';
  END IF;

  -- ── 5. Une erreur au milieu ne laisse rien ──
  -- La dernière écriture (la ressource planning) est mise en panne par un trigger temporaire : l'organisation, le
  -- profil et l'adhésion déjà écrits doivent disparaître avec elle.
  CREATE FUNCTION pg_temp.casse() RETURNS trigger LANGUAGE plpgsql AS $t$ BEGIN RAISE EXCEPTION 'panne fabriquée' USING ERRCODE = 'P0001'; END $t$;
  CREATE TRIGGER essai_panne BEFORE INSERT ON majordhome.team_members FOR EACH ROW EXECUTE FUNCTION pg_temp.casse();
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('panne@essai.test', now(), '{"entreprise_nom":"Panne Au Milieu"}') RETURNING id INTO v_fantome;
  v_avant := pg_temp.compte();
  v_res := pg_temp.finaliser(v_fantome);
  IF v_res NOT LIKE 'ERREUR P0001%' THEN v_echecs := v_echecs || format('panne au milieu : l''erreur doit remonter (%s)', v_res); END IF;
  IF pg_temp.compte() <> v_avant OR EXISTS (SELECT 1 FROM core.organizations WHERE name = 'Panne Au Milieu') THEN v_echecs := v_echecs || text 'panne au milieu : des lignes sont restées'; END IF;
  DROP TRIGGER essai_panne ON majordhome.team_members;
  v_res := pg_temp.finaliser(v_fantome);
  IF v_res !~ '^\{' OR (v_res::jsonb->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('après la panne : le même compte doit pouvoir créer son entreprise (%s)', v_res); END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'inscription_finaliser : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'inscription_finaliser : OK';
END $$;
