-- assert-gardes-socle-organisation.sql — vérifie 20261220_1_gardes_socle_organisation.sql.
-- Les fonctions du socle qui créent ou modifient une organisation, changent un rôle ou listent des comptes
-- refusent tout appelant qui n'est pas positivement autorisé : anonyme, compte connecté SANS profil, membre d'une
-- autre organisation. Deux preuves distinctes pour chaque fonction écrivante :
--   · le droit d'exécuter (has_function_privilege, puis l'appel réel sous le rôle) ;
--   · la garde elle-même, appelée en propriétaire (le droit d'exécuter ne joue plus) avec l'identité du jeton —
--     c'est elle qui tient si un GRANT revient un jour.
-- Les organisations et les comptes sont fabriqués ici ; rien n'est lu des données photographiées.
-- Tous les écarts sont relevés avant l'échec final, pour lire d'un coup ce qui manque.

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
  v_org_a uuid; v_org_b uuid;
  v_sa uuid := gen_random_uuid();        -- super admin
  v_sa2 uuid := gen_random_uuid();       -- un second super admin
  v_admin_a uuid := gen_random_uuid();   -- org_admin de A
  v_tl_a uuid := gen_random_uuid();      -- team_leader de A
  v_user_a uuid := gen_random_uuid();    -- user de A
  v_user_b uuid := gen_random_uuid();    -- user de B
  v_sans uuid := gen_random_uuid();      -- compte connecté sans profil
  v_echecs text[] := '{}';
  v_res text; v_n int; v_n0 int; r record;
BEGIN
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai gardes A', 'essai-gardes-a', 'majordhome') RETURNING id INTO v_org_a;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai gardes B', 'essai-gardes-b', 'majordhome') RETURNING id INTO v_org_b;
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES
    (v_sa, NULL, 'sa@essai.test', 'super_admin', 'majordhome'),
    (v_sa2, NULL, 'sa2@essai.test', 'super_admin', 'majordhome'),
    (v_admin_a, v_org_a, 'admin-a@essai.test', 'org_admin', 'majordhome'),
    (v_tl_a, v_org_a, 'tl-a@essai.test', 'team_leader', 'majordhome'),
    (v_user_a, v_org_a, 'user-a@essai.test', 'user', 'majordhome'),
    (v_user_b, v_org_b, 'user-b@essai.test', 'user', 'majordhome');
  INSERT INTO core.org_invitations (org_id, code, created_by) VALUES (v_org_a, 'ESSAI-GARDES-A', v_admin_a);

  -- ── 1. Droit d'exécuter ────────────────────────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT p.oid, n.nspname || '.' || p.proname AS nom,
           (n.nspname = 'core' OR p.proname IN ('create_organization', 'update_organization', 'delete_organization', 'update_user_role')) AS serveur_seul
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('core', 'public')
      AND p.proname IN ('create_organization', 'update_organization', 'delete_organization', 'update_user_role',
                        'get_admin_stats', 'get_invitations', 'get_pending_users', 'get_users_for_admin')
  LOOP
    IF has_function_privilege('anon', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : anon peut exécuter', r.nom); END IF;
    IF NOT has_function_privilege('service_role', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : service_role ne peut plus exécuter', r.nom); END IF;
    IF r.serveur_seul AND has_function_privilege('authenticated', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : authenticated peut exécuter', r.nom); END IF;
    IF NOT r.serveur_seul AND NOT has_function_privilege('authenticated', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : authenticated ne peut plus exécuter', r.nom); END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('core', 'public') AND p.proname IN ('create_organization', 'update_organization', 'delete_organization',
        'update_user_role', 'get_admin_stats', 'get_invitations', 'get_pending_users', 'get_users_for_admin');
  IF v_n <> 16 THEN v_echecs := v_echecs || format('16 fonctions attendues (8 core + 8 public), %s trouvées', v_n); END IF;

  -- ── 2. create_organization ─────────────────────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n0 FROM core.organizations;
  IF pg_temp.essai('anon', 'anon', NULL, $q$SELECT public.create_organization('Pirate')$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'create_organization : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai('authenticated', 'authenticated', v_sa, $q$SELECT public.create_organization('Pirate')$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'create_organization : authenticated passe par l''enveloppe public (serveur seul attendu)'; END IF;
  IF pg_temp.essai(NULL, 'anon', NULL, $q$SELECT core.create_organization('Pirate')$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'create_organization : la garde laisse passer un anonyme'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sans, $q$SELECT core.create_organization('Pirate')$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'create_organization : la garde laisse passer un compte sans profil'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_admin_a, $q$SELECT core.create_organization('Pirate')$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'create_organization : la garde laisse passer un org_admin'; END IF;
  SELECT count(*) INTO v_n FROM core.organizations;
  IF v_n <> v_n0 THEN v_echecs := v_echecs || format('create_organization : %s organisation(s) créée(s) par un appelant refusé', v_n - v_n0); END IF;
  DELETE FROM core.organizations WHERE name = 'Pirate';

  v_res := pg_temp.essai('service_role', 'service_role', NULL, $q$SELECT core.create_organization('Essai gardes serveur', 'essai-gardes-serveur', p_app_id => 'majordhome')$q$);
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('create_organization : service_role refusé (%s)', v_res); END IF;
  v_res := pg_temp.essai(NULL, 'authenticated', v_sa, $q$SELECT core.create_organization('Essai gardes super admin', 'essai-gardes-sa')$q$);
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('create_organization : la garde refuse un super admin (%s)', v_res); END IF;

  -- ── 3. update_organization ─────────────────────────────────────────────────────────────────────────────────
  IF pg_temp.essai('anon', 'anon', NULL, format($q$SELECT public.update_organization(%L, p_name => 'Piraté')$q$, v_org_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_organization : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai(NULL, 'anon', NULL, format($q$SELECT core.update_organization(%L, p_name => 'Piraté')$q$, v_org_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_organization : la garde laisse passer un anonyme'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sans, format($q$SELECT core.update_organization(%L, p_is_active => false)$q$, v_org_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_organization : la garde laisse passer un compte sans profil'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_admin_a, format($q$SELECT core.update_organization(%L, p_name => 'Piraté')$q$, v_org_b)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_organization : la garde laisse passer un org_admin'; END IF;
  IF EXISTS (SELECT 1 FROM core.organizations WHERE id IN (v_org_a, v_org_b) AND (name = 'Piraté' OR NOT is_active)) THEN
    v_echecs := v_echecs || text 'update_organization : une organisation a été modifiée par un appelant refusé';
    UPDATE core.organizations SET name = 'Essai gardes', is_active = true WHERE id IN (v_org_a, v_org_b);
  END IF;
  v_res := pg_temp.essai(NULL, 'authenticated', v_sa, format($q$SELECT core.update_organization(%L, p_description => 'vu')$q$, v_org_a));
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('update_organization : la garde refuse un super admin (%s)', v_res); END IF;
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT core.update_organization(%L, p_description => 'vu serveur')$q$, v_org_a));
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('update_organization : service_role refusé (%s)', v_res); END IF;

  -- ── 4. delete_organization : garde déjà stricte, seul le droit d'exécuter change ───────────────────────────
  IF pg_temp.essai('anon', 'anon', NULL, format($q$SELECT public.delete_organization(%L, true)$q$, v_org_b)) <> 'REFUS' THEN v_echecs := v_echecs || text 'delete_organization : anon passe par l''enveloppe public'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organizations WHERE id = v_org_b) THEN v_echecs := v_echecs || text 'delete_organization : organisation supprimée par un anonyme'; END IF;

  -- ── 5. update_user_role ────────────────────────────────────────────────────────────────────────────────────
  IF pg_temp.essai('anon', 'anon', NULL, format($q$SELECT public.update_user_role(%L, 'user')$q$, v_admin_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai('authenticated', 'authenticated', v_admin_a, format($q$SELECT public.update_user_role(%L, 'team_leader')$q$, v_user_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un compte connecté passe par l''enveloppe public (serveur seul attendu : update_member_role est la porte des écrans)'; END IF;
  -- la garde, appelée en propriétaire avec l'identité du jeton
  -- compte connecté sans profil : c'est le cas qui rétrogradait n'importe qui
  IF pg_temp.essai(NULL, 'authenticated', v_sans, format($q$SELECT core.update_user_role(%L, 'user')$q$, v_admin_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un compte sans profil rétrograde un org_admin'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sans, format($q$SELECT core.update_user_role(%L, 'user')$q$, v_sa)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un compte sans profil rétrograde un super admin'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sans, format($q$SELECT core.update_user_role(%L, 'toto')$q$, v_user_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un compte sans profil pose un rôle arbitraire'; END IF;
  -- autre organisation, quel que soit le rôle de l'appelant
  IF pg_temp.essai(NULL, 'authenticated', v_tl_a, format($q$SELECT core.update_user_role(%L, 'user')$q$, v_user_b)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un team_leader touche un compte d''une autre organisation'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_admin_a, format($q$SELECT core.update_user_role(%L, 'team_leader')$q$, v_user_b)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un org_admin touche un compte d''une autre organisation'; END IF;
  -- rôle hors liste
  IF pg_temp.essai(NULL, 'authenticated', v_admin_a, format($q$SELECT core.update_user_role(%L, 'super_admin')$q$, v_user_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : super_admin accepté comme nouveau rôle'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_admin_a, format($q$SELECT core.update_user_role(%L, 'toto')$q$, v_user_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : rôle inconnu accepté'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sa, format($q$SELECT core.update_user_role(%L, NULL)$q$, v_user_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : rôle NULL accepté'; END IF;
  -- rien n'a bougé
  SELECT count(*) INTO v_n FROM core.profiles
  WHERE (id = v_sa AND app_role = 'super_admin') OR (id = v_admin_a AND app_role = 'org_admin') OR (id = v_tl_a AND app_role = 'team_leader')
     OR (id IN (v_user_a, v_user_b) AND app_role = 'user');
  IF v_n <> 5 THEN v_echecs := v_echecs || format('update_user_role : %s rôle(s) modifié(s) par un appelant refusé', 5 - v_n); END IF;
  UPDATE core.profiles SET app_role = 'super_admin' WHERE id = v_sa;
  UPDATE core.profiles SET app_role = 'org_admin' WHERE id = v_admin_a;
  UPDATE core.profiles SET app_role = 'user' WHERE id IN (v_user_a, v_user_b);
  -- non-régression : l'usage légitime marche et se journalise
  v_res := pg_temp.essai(NULL, 'authenticated', v_admin_a, format($q$SELECT core.update_user_role(%L, 'team_leader', NULL, 'essai')$q$, v_user_a));
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('update_user_role : org_admin refusé sur un membre de son organisation (%s)', v_res); END IF;
  IF NOT EXISTS (SELECT 1 FROM core.profiles WHERE id = v_user_a AND app_role = 'team_leader') THEN v_echecs := v_echecs || text 'update_user_role : le rôle légitime n''est pas écrit'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.role_changes_log WHERE target_user_id = v_user_a AND changed_by = v_admin_a AND new_app_role = 'team_leader') THEN v_echecs := v_echecs || text 'update_user_role : changement légitime non journalisé'; END IF;
  v_res := pg_temp.essai(NULL, 'authenticated', v_sa, format($q$SELECT core.update_user_role(%L, 'org_admin')$q$, v_user_b));
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'true' THEN v_echecs := v_echecs || format('update_user_role : super admin refusé sur une autre organisation (%s)', v_res); END IF;
  -- un super administrateur ne se rétrograde pas par cette fonction, même par un autre super administrateur
  IF pg_temp.essai(NULL, 'authenticated', v_sa, format($q$SELECT core.update_user_role(%L, 'user')$q$, v_sa2)) <> 'REFUS' THEN v_echecs := v_echecs || text 'update_user_role : un super admin en rétrograde un autre'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.profiles WHERE id = v_sa2 AND app_role = 'super_admin') THEN v_echecs := v_echecs || text 'update_user_role : le second super admin a perdu son rôle'; END IF;
  -- un refus métier (pas d'autorisation en cause) reste une réponse, pas une exception
  v_res := pg_temp.essai(NULL, 'authenticated', v_tl_a, format($q$SELECT core.update_user_role(%L, 'user')$q$, v_admin_a));
  IF v_res = 'REFUS' OR (v_res::jsonb ->> 'success') IS DISTINCT FROM 'false' THEN v_echecs := v_echecs || format('update_user_role : team_leader sur son org_admin, réponse {success:false} attendue (%s)', v_res); END IF;

  -- ── 6. Lectures : get_invitations (garde durcie), les autres (droit d'exécuter seulement) ──────────────────
  IF pg_temp.essai('anon', 'anon', NULL, $q$SELECT public.get_invitations()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_invitations : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai(NULL, 'anon', NULL, $q$SELECT count(*) FROM core.get_invitations()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_invitations : la garde laisse passer un anonyme'; END IF;
  IF pg_temp.essai(NULL, 'authenticated', v_sans, $q$SELECT count(*) FROM core.get_invitations()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_invitations : la garde laisse passer un compte sans profil'; END IF;
  -- v_tl_a et non v_user_b : le § 5 vient de faire de v_user_b un org_admin
  IF pg_temp.essai(NULL, 'authenticated', v_tl_a, $q$SELECT count(*) FROM core.get_invitations()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_invitations : la garde laisse passer un membre qui n''est pas administrateur'; END IF;
  v_res := pg_temp.essai('authenticated', 'authenticated', v_admin_a, $q$SELECT jsonb_array_length(public.get_invitations())$q$);
  IF v_res <> '1' THEN v_echecs := v_echecs || format('get_invitations : org_admin doit lire l''invitation de son organisation (%s)', v_res); END IF;
  IF pg_temp.essai('anon', 'anon', NULL, $q$SELECT public.get_admin_stats()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_admin_stats : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai('anon', 'anon', NULL, $q$SELECT public.get_pending_users()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_pending_users : anon passe par l''enveloppe public'; END IF;
  IF pg_temp.essai('anon', 'anon', NULL, $q$SELECT public.get_users_for_admin()$q$) <> 'REFUS' THEN v_echecs := v_echecs || text 'get_users_for_admin : anon passe par l''enveloppe public'; END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'gardes du socle : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'gardes du socle : OK (droits d''exécuter, gardes anonyme / sans profil / autre organisation, usages légitimes)';
END $$;
