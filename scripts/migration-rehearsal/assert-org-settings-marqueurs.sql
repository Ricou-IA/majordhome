-- assert-org-settings-marqueurs.sql — vérifie 20261221_2_org_settings_marqueurs_reserves.sql.
-- Quatre clés de core.organizations.settings sont réservées : modules (déjà), statut_commercial, essai_depuis,
-- est_test. L'administrateur d'une entreprise ne les change ni par org_update_settings ni par un UPDATE direct de la
-- colonne (authenticated en a le droit) ; le serveur et une migration (sans jeton) les écrivent.
-- Entreprise et compte fabriqués ici. Tous les écarts sont relevés avant l'échec final.

-- Joue p_sql sous un rôle PostgreSQL (NULL = propriétaire) et une identité de jeton (rôle + sub).
-- Rend 'REFUS' sur insufficient_privilege (42501), 'ERREUR <code> <message>' sur toute autre exception, sinon le résultat en texte.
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
    v_res := 'REFUS'; -- le retour arrière du bloc rend aussi le rôle
  WHEN OTHERS THEN
    v_res := 'ERREUR ' || SQLSTATE || ' ' || SQLERRM; -- un refus qui n'est pas un 42501 se lit comme un écart, pas comme un arrêt
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  RETURN coalesce(v_res, 'NULL');
END $f$;

DO $$
DECLARE
  v_org uuid;
  v_admin uuid := gen_random_uuid();
  v_base jsonb := '{"statut_commercial":"essai","essai_depuis":"2026-12-13","est_test":false,"modules":{"communication":true},"legal_name":"Avant"}'::jsonb;
  v_echecs text[] := '{}';
  v_res text; v_cle text; v_autre jsonb; v_set jsonb;
BEGIN
  INSERT INTO core.organizations (name, slug, app_id, settings) VALUES ('Essai Marqueurs', 'essai-marqueurs', 'majordhome', v_base) RETURNING id INTO v_org;
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_admin, v_org, 'admin-marqueurs@essai.test', 'org_admin', 'majordhome');
  IF NOT EXISTS (SELECT 1 FROM core.organization_members WHERE user_id = v_admin AND org_id = v_org AND role = 'org_admin' AND status = 'active') THEN
    RAISE EXCEPTION 'fixture : le trigger d''adhésion n''a pas posé l''adhésion org_admin';
  END IF;

  FOREACH v_cle IN ARRAY ARRAY['modules', 'statut_commercial', 'essai_depuis', 'est_test'] LOOP
    v_autre := CASE v_cle WHEN 'modules' THEN '{"communication":false}'::jsonb WHEN 'statut_commercial' THEN '"client"'::jsonb
                          WHEN 'essai_depuis' THEN '"2020-01-01"'::jsonb ELSE 'true'::jsonb END;

    -- par la fonction des réglages
    v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_update_settings(%L, %L::jsonb)$q$, v_org, jsonb_build_object(v_cle, v_autre)));
    IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('%s : org_update_settings accepte une autre valeur (%s)', v_cle, left(v_res, 60)); END IF;
    v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_update_settings(%L, %L::jsonb)$q$, v_org, jsonb_build_object(v_cle, NULL)));
    IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('%s : org_update_settings accepte null (%s)', v_cle, left(v_res, 60)); END IF;
    v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_update_settings(%L, %L::jsonb)$q$, v_org, jsonb_build_object(v_cle, v_base -> v_cle)));
    IF left(v_res, 1) <> '{' THEN v_echecs := v_echecs || format('%s : la valeur identique devrait passer (%s)', v_cle, left(v_res, 80)); END IF;

    -- par un UPDATE direct de la colonne, sous le jeton d'un compte connecté
    v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$UPDATE core.organizations SET settings = settings || %L::jsonb WHERE id = %L RETURNING 'ecrit'$q$, jsonb_build_object(v_cle, v_autre), v_org));
    IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('%s : UPDATE direct qui change la clé accepté (%s)', v_cle, left(v_res, 60)); END IF;
    v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$UPDATE core.organizations SET settings = settings - %L WHERE id = %L RETURNING 'ecrit'$q$, v_cle, v_org));
    IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('%s : UPDATE direct qui retire la clé accepté (%s)', v_cle, left(v_res, 60)); END IF;

    SELECT settings INTO v_set FROM core.organizations WHERE id = v_org;
    IF v_set IS DISTINCT FROM v_base THEN v_echecs := v_echecs || format('%s : settings modifié par un appelant refusé', v_cle); UPDATE core.organizations SET settings = v_base WHERE id = v_org; END IF;
  END LOOP;

  -- une clé libre passe, les marqueurs restent
  v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_update_settings(%L, '{"legal_name":"Après"}'::jsonb)$q$, v_org));
  SELECT settings INTO v_set FROM core.organizations WHERE id = v_org;
  IF v_set IS DISTINCT FROM (v_base || '{"legal_name":"Après"}'::jsonb) THEN v_echecs := v_echecs || format('clé libre : legal_name seul devait changer (%s)', left(v_res, 80)); END IF;
  -- ajouter une clé réservée absente est refusé aussi
  UPDATE core.organizations SET settings = v_base - 'est_test' WHERE id = v_org;
  v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_update_settings(%L, '{"est_test":true}'::jsonb)$q$, v_org));
  IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('est_test : ajout d''une clé réservée absente accepté (%s)', left(v_res, 60)); END IF;
  v_res := pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$UPDATE core.organizations SET settings = settings || '{"est_test":true}'::jsonb WHERE id = %L RETURNING 'ecrit'$q$, v_org));
  IF v_res <> 'REFUS' THEN v_echecs := v_echecs || format('est_test : ajout par UPDATE direct accepté (%s)', left(v_res, 60)); END IF;

  -- le serveur écrit ; une migration (aucun jeton) écrit
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$UPDATE core.organizations SET settings = settings || '{"statut_commercial":"client"}'::jsonb WHERE id = %L RETURNING settings ->> 'statut_commercial'$q$, v_org));
  IF v_res <> 'client' THEN v_echecs := v_echecs || format('service_role ne peut pas écrire statut_commercial (%s)', left(v_res, 80)); END IF;
  UPDATE core.organizations SET settings = settings || '{"est_test":true}'::jsonb WHERE id = v_org;
  IF (SELECT settings ->> 'est_test' FROM core.organizations WHERE id = v_org) IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || text 'contexte sans jeton (migration) : est_test non écrit'; END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'marqueurs réservés : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'marqueurs réservés : OK';
END $$;
