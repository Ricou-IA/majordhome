-- assert-org-provisionner.sql — vérifie 20261221_1_org_provisionner.sql.
-- org_provisionner pose la ligne majordhome.organizations d'une entreprise qui n'en a pas (seule dépendance dure d'une
-- entreprise neuve : planning, pipeline, SAV, tournées lèvent sans elle), et rien d'autre. Réservée au serveur.
-- Entreprises et comptes fabriqués ici. Tous les écarts sont relevés avant l'échec final.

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
  v_a uuid; v_b uuid; v_c uuid; v_d uuid; v_e uuid; v_autre uuid;
  v_admin uuid := gen_random_uuid();
  v_echecs text[] := '{}';
  v_res text; v_res2 text; v_n int; v_avant jsonb; v_apres jsonb; v_mdh uuid; r record;
BEGIN
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Provision A', 'essai-provision-a', 'majordhome') RETURNING id INTO v_a;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Provision B', 'essai-provision-b', 'majordhome') RETURNING id INTO v_b;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Provision C', 'essai-provision-c', 'majordhome') RETURNING id INTO v_c;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('★★★', NULL, 'majordhome') RETURNING id INTO v_d;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Provision E', 'essai-provision-e', 'majordhome') RETURNING id INTO v_e;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Autre Produit', 'essai-autre-produit', NULL) RETURNING id INTO v_autre;
  -- B a déjà sa ligne ; le slug de C est déjà pris par une autre ligne
  INSERT INTO majordhome.organizations (name, slug, core_org_id, phone) VALUES ('Nom déjà là', 'slug-deja-la', v_b, '0500000000') RETURNING id INTO v_mdh;
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Squatteur', 'essai-provision-c', NULL);
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_admin, v_e, 'admin-e@essai.test', 'org_admin', 'majordhome');

  -- ── 1. Droit d'exécuter ──
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = 'org_provisionner' AND n.nspname IN ('public', 'majordhome');
  IF v_n <> 2 THEN v_echecs := v_echecs || format('2 fonctions org_provisionner attendues (public, majordhome), %s trouvée(s)', v_n); END IF;
  FOR r IN SELECT p.oid, n.nspname || '.' || p.proname AS nom FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = 'org_provisionner' AND n.nspname IN ('public', 'majordhome') LOOP
    IF has_function_privilege('anon', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : anon peut exécuter', r.nom); END IF;
    IF has_function_privilege('authenticated', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : authenticated peut exécuter', r.nom); END IF;
    IF NOT has_function_privilege('service_role', r.oid, 'EXECUTE') THEN v_echecs := v_echecs || format('%s : service_role ne peut pas exécuter', r.nom); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'majordhome' AND tablename = 'organizations' AND indexdef ILIKE '%UNIQUE%(core_org_id)%') THEN v_echecs := v_echecs || text 'index unique sur majordhome.organizations(core_org_id) absent'; END IF;

  -- ── 2. Refus ──
  IF pg_temp.essai('anon', 'anon', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_a)) <> 'REFUS' THEN v_echecs := v_echecs || text 'anon passe'; END IF;
  IF pg_temp.essai('authenticated', 'authenticated', v_admin, format($q$SELECT public.org_provisionner(%L)$q$, v_e)) <> 'REFUS' THEN v_echecs := v_echecs || text 'un org_admin provisionne sa propre entreprise (serveur seul attendu)'; END IF;
  -- la garde elle-même, appelée en propriétaire avec l'identité du jeton
  IF pg_temp.essai(NULL, 'authenticated', v_admin, format($q$SELECT public.org_provisionner(%L)$q$, v_e)) <> 'REFUS' THEN v_echecs := v_echecs || text 'la garde laisse passer un compte connecté'; END IF;
  IF pg_temp.essai(NULL, NULL, NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_e)) <> 'REFUS' THEN v_echecs := v_echecs || text 'la garde laisse passer un appel sans jeton'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id IN (v_a, v_e)) THEN v_echecs := v_echecs || text 'une ligne a été posée par un appelant refusé'; END IF;

  -- ── 3. Le serveur pose la ligne, une fois ──
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_a));
  IF v_res !~ '^[0-9a-f-]{36}$' THEN v_echecs := v_echecs || format('service_role : uuid attendu (%s)', v_res);
  ELSE
    IF NOT EXISTS (SELECT 1 FROM majordhome.organizations WHERE id = v_res::uuid AND core_org_id = v_a AND name = 'Essai Provision A' AND slug = 'essai-provision-a') THEN v_echecs := v_echecs || text 'ligne posée : nom, slug ou core_org_id inattendu'; END IF;
    v_res2 := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_a));
    IF v_res2 IS DISTINCT FROM v_res THEN v_echecs := v_echecs || format('second appel : même uuid attendu (%s puis %s)', v_res, v_res2); END IF;
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.organizations WHERE core_org_id = v_a;
  IF v_n <> 1 THEN v_echecs := v_echecs || format('une seule ligne attendue pour A, %s trouvée(s)', v_n); END IF;

  -- ── 4. Une entreprise qui a déjà sa ligne n'est pas touchée ──
  SELECT to_jsonb(o) INTO v_avant FROM majordhome.organizations o WHERE id = v_mdh;
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_b));
  SELECT to_jsonb(o) INTO v_apres FROM majordhome.organizations o WHERE id = v_mdh;
  IF v_res IS DISTINCT FROM v_mdh::text THEN v_echecs := v_echecs || format('ligne existante : son uuid attendu (%s)', v_res); END IF;
  IF v_avant IS DISTINCT FROM v_apres THEN v_echecs := v_echecs || text 'ligne existante modifiée'; END IF;

  -- ── 5. Slug pris, slug absent ──
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_c));
  IF NOT EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id = v_c AND slug <> 'essai-provision-c' AND slug LIKE 'essai-provision-c-%') THEN v_echecs := v_echecs || format('slug déjà pris : ligne à slug suffixé attendue (%s)', v_res); END IF;
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_d));
  IF NOT EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id = v_d AND length(slug) > 0) THEN v_echecs := v_echecs || format('nom sans lettre ni chiffre, slug NULL : ligne à slug non vide attendue (%s)', v_res); END IF;

  -- ── 6. Entreprise inconnue ou d'un autre produit ──
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, gen_random_uuid()));
  IF v_res NOT LIKE 'ERREUR P0002%' THEN v_echecs := v_echecs || format('entreprise inconnue : P0002 attendu (%s)', v_res); END IF;
  v_res := pg_temp.essai('service_role', 'service_role', NULL, format($q$SELECT public.org_provisionner(%L)$q$, v_autre));
  IF v_res NOT LIKE 'ERREUR P0002%' THEN v_echecs := v_echecs || format('entreprise d''un autre produit : P0002 attendu (%s)', v_res); END IF;
  IF EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id = v_autre) THEN v_echecs := v_echecs || text 'une ligne posée pour une entreprise d''un autre produit'; END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'org_provisionner : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'org_provisionner : OK';
END $$;
