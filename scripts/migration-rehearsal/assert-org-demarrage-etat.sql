-- assert-org-demarrage-etat.sql — vérifie 20261221_4_org_demarrage_etat.sql.
-- org_demarrage_etat() rend, pour l'entreprise de l'administrateur qui l'appelle, les quatre faits de l'encadré
-- « Pour bien démarrer » que le navigateur ne peut pas lire dans settings : types d'équipement, tarifs, équipe, clients.
-- Les deux entreprises sont créées par inscription_finaliser. Tous les écarts sont relevés avant l'échec final.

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
    v_res := 'ERREUR ' || SQLSTATE || ' ' || SQLERRM;
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  RETURN coalesce(v_res, 'NULL');
END $f$;

-- L'appel tel que le fait le navigateur d'un compte connecté.
CREATE FUNCTION pg_temp.etat(p_sub uuid) RETURNS text
LANGUAGE sql AS $f$ SELECT pg_temp.essai('authenticated', 'authenticated', p_sub, 'SELECT public.org_demarrage_etat()::text') $f$;

-- Relève un écart si l'état rendu n'est pas exactement celui attendu.
CREATE FUNCTION pg_temp.ecart(p_cas text, p_res text, p_types boolean, p_tarifs boolean, p_equipe boolean, p_clients boolean) RETURNS text[]
LANGUAGE plpgsql AS $f$
BEGIN
  IF p_res !~ '^\{' OR p_res::jsonb IS DISTINCT FROM jsonb_build_object('types_equipement', p_types, 'tarifs', p_tarifs, 'equipe', p_equipe, 'clients', p_clients) THEN
    RETURN ARRAY[format('%s : types=%s tarifs=%s equipe=%s clients=%s attendu (%s)', p_cas, p_types, p_tarifs, p_equipe, p_clients, p_res)];
  END IF;
  RETURN '{}'::text[];
END $f$;

DO $$
DECLARE
  v_admin uuid; v_voisin uuid; v_collegue uuid; v_invite uuid; v_ancien uuid; v_sans_profil uuid; v_ailleurs uuid; v_org_ailleurs uuid;
  v_org uuid; v_org_voisine uuid; v_cat uuid; v_cat_v uuid; v_type uuid; v_type_v uuid; v_zone uuid; v_zone_v uuid; v_projet uuid; v_client uuid;
  v_echecs text[] := '{}';
  v_res text; v_oid oid;
BEGIN
  -- ── Fabrication : deux entreprises neuves ──
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('demarrage@essai.test', now(), '{"entreprise_nom":"Essai Démarrage"}') RETURNING id INTO v_admin;
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data) VALUES ('voisin@essai.test', now(), '{"entreprise_nom":"Essai Voisine"}') RETURNING id INTO v_voisin;
  INSERT INTO auth.users (email, email_confirmed_at) VALUES ('collegue@essai.test', now()) RETURNING id INTO v_collegue;
  INSERT INTO auth.users (email, email_confirmed_at) VALUES ('invite@essai.test', now()) RETURNING id INTO v_invite;
  INSERT INTO auth.users (email, email_confirmed_at) VALUES ('ancien@essai.test', now()) RETURNING id INTO v_ancien;
  INSERT INTO auth.users (email, email_confirmed_at) VALUES ('sans-profil-demarrage@essai.test', now()) RETURNING id INTO v_sans_profil;
  v_org := (pg_temp.essai('authenticated', 'authenticated', v_admin, 'SELECT public.inscription_finaliser()::text')::jsonb->>'org_id')::uuid;
  v_org_voisine := (pg_temp.essai('authenticated', 'authenticated', v_voisin, 'SELECT public.inscription_finaliser()::text')::jsonb->>'org_id')::uuid;
  IF v_org IS NULL OR v_org_voisine IS NULL THEN RAISE EXCEPTION 'fixture : les deux entreprises doivent être créées par inscription_finaliser'; END IF;

  -- ── 1. Droit d'exécuter ──
  SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'org_demarrage_etat';
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'org_demarrage_etat : fonction public.org_demarrage_etat() absente';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN v_echecs := v_echecs || text 'anon peut exécuter'; END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN v_echecs := v_echecs || text 'authenticated ne peut pas exécuter'; END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = v_oid) <> 's' THEN v_echecs := v_echecs || text 'la fonction n''est pas STABLE (lecture seule attendue)'; END IF;
  IF COALESCE((SELECT proconfig::text FROM pg_proc WHERE oid = v_oid), '') NOT LIKE '%search_path=%' THEN v_echecs := v_echecs || text 'search_path non fixé'; END IF;

  -- ── 2. Refus ──
  v_res := pg_temp.essai('anon', 'anon', NULL, 'SELECT public.org_demarrage_etat()::text');
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('anon : REFUS attendu (%s)', v_res); END IF;
  v_res := pg_temp.essai(NULL, NULL, NULL, 'SELECT public.org_demarrage_etat()::text');
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('sans jeton, en propriétaire : REFUS attendu (%s)', v_res); END IF;
  v_res := pg_temp.etat(v_sans_profil);
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('compte sans profil : REFUS attendu (%s)', v_res); END IF;

  -- administrateur d'une entreprise d'un AUTRE produit de la base : ce n'est pas une entreprise de l'application
  INSERT INTO auth.users (email, email_confirmed_at) VALUES ('ailleurs@essai.test', now()) RETURNING id INTO v_ailleurs;
  INSERT INTO core.organizations (name, slug, app_id) VALUES ('Essai Démarrage Ailleurs', 'essai-demarrage-ailleurs', NULL) RETURNING id INTO v_org_ailleurs;
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_ailleurs, v_org_ailleurs, 'ailleurs@essai.test', 'org_admin', 'default');
  v_res := pg_temp.etat(v_ailleurs);
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('administrateur d''une entreprise d''un autre produit : REFUS attendu (%s)', v_res); END IF;

  -- ── 3. Entreprise neuve : rien n'est fait ──
  v_echecs := v_echecs || pg_temp.ecart('entreprise neuve', pg_temp.etat(v_admin), false, false, false, false);

  -- ── 4. Ce que fait l'entreprise VOISINE ne compte pas ──
  INSERT INTO majordhome.equipment_categories (org_id, code, label) VALUES (v_org_voisine, 'essai_cat', 'Essai') RETURNING id INTO v_cat_v;
  INSERT INTO majordhome.pricing_equipment_types (org_id, code, label, category, category_id) VALUES (v_org_voisine, 'essai_type', 'Essai', 'essai', v_cat_v) RETURNING id INTO v_type_v;
  INSERT INTO majordhome.pricing_zones (org_id, code, label) VALUES (v_org_voisine, 'essai_zone', 'Essai') RETURNING id INTO v_zone_v;
  INSERT INTO majordhome.pricing_rates (org_id, zone_id, equipment_type_id, price) VALUES (v_org_voisine, v_zone_v, v_type_v, 100);
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_ancien, v_org_voisine, 'ancien@essai.test', 'user', 'majordhome');
  INSERT INTO core.projects (org_id, name) VALUES (v_org_voisine, 'Client voisin') RETURNING id INTO v_projet;
  INSERT INTO majordhome.clients (project_id, org_id, display_name) VALUES (v_projet, v_org_voisine, 'Client voisin');
  v_echecs := v_echecs || pg_temp.ecart('entreprise voisine équipée', pg_temp.etat(v_admin), false, false, false, false);
  v_echecs := v_echecs || pg_temp.ecart('la voisine, elle', pg_temp.etat(v_voisin), true, true, true, true);
  -- un membre non administrateur de la voisine n'a pas l'état
  v_res := pg_temp.etat(v_ancien);
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('membre non administrateur : REFUS attendu (%s)', v_res); END IF;

  -- ── 5. Les quatre faits, un à un ──
  INSERT INTO majordhome.equipment_categories (org_id, code, label) VALUES (v_org, 'essai_cat', 'Essai') RETURNING id INTO v_cat;
  v_echecs := v_echecs || pg_temp.ecart('une catégorie seule', pg_temp.etat(v_admin), false, false, false, false);
  INSERT INTO majordhome.pricing_equipment_types (org_id, code, label, category, category_id, is_active) VALUES (v_org, 'essai_inactif', 'Essai', 'essai', v_cat, false);
  v_echecs := v_echecs || pg_temp.ecart('un type désactivé seul', pg_temp.etat(v_admin), false, false, false, false);
  INSERT INTO majordhome.pricing_equipment_types (org_id, code, label, category, category_id) VALUES (v_org, 'essai_type', 'Essai', 'essai', v_cat) RETURNING id INTO v_type;
  v_echecs := v_echecs || pg_temp.ecart('un type d''équipement', pg_temp.etat(v_admin), true, false, false, false);

  INSERT INTO majordhome.pricing_zones (org_id, code, label) VALUES (v_org, 'essai_zone', 'Essai') RETURNING id INTO v_zone;
  v_echecs := v_echecs || pg_temp.ecart('une zone seule', pg_temp.etat(v_admin), true, false, false, false);
  INSERT INTO majordhome.pricing_rates (org_id, zone_id, equipment_type_id, price) VALUES (v_org, v_zone, v_type, 120);
  v_echecs := v_echecs || pg_temp.ecart('zone + tarif', pg_temp.etat(v_admin), true, true, false, false);

  INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES (v_org, v_invite, 'user', 'invited');
  INSERT INTO core.organization_members (org_id, user_id, role, status, invited_email) VALUES (v_org, NULL, 'user', 'active', 'pas-encore@essai.test');
  v_echecs := v_echecs || pg_temp.ecart('un invité non actif, une invitation sans compte', pg_temp.etat(v_admin), true, true, false, false);
  INSERT INTO core.profiles (id, org_id, email, app_role, app_id) VALUES (v_collegue, v_org, 'collegue@essai.test', 'user', 'majordhome');
  v_echecs := v_echecs || pg_temp.ecart('un second membre actif', pg_temp.etat(v_admin), true, true, true, false);

  INSERT INTO core.projects (org_id, name) VALUES (v_org, 'Brouillon') RETURNING id INTO v_projet;
  INSERT INTO majordhome.clients (project_id, org_id, display_name, is_web_draft) VALUES (v_projet, v_org, 'Brouillon', true);
  v_echecs := v_echecs || pg_temp.ecart('un brouillon web seul', pg_temp.etat(v_admin), true, true, true, false);
  INSERT INTO core.projects (org_id, name) VALUES (v_org, 'Client') RETURNING id INTO v_projet;
  INSERT INTO majordhome.clients (project_id, org_id, display_name) VALUES (v_projet, v_org, 'Client') RETURNING id INTO v_client;
  v_echecs := v_echecs || pg_temp.ecart('un client', pg_temp.etat(v_admin), true, true, true, true);

  -- ── 6. Le collègue, simple membre, n'a pas l'état ; l'administrateur désactivé non plus ──
  v_res := pg_temp.etat(v_collegue);
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('collègue non administrateur : REFUS attendu (%s)', v_res); END IF;
  UPDATE core.organization_members SET status = 'inactive' WHERE org_id = v_org AND user_id = v_admin;
  v_res := pg_temp.etat(v_admin);
  IF v_res NOT LIKE 'REFUS%' THEN v_echecs := v_echecs || format('administrateur à l''adhésion inactive : REFUS attendu (%s)', v_res); END IF;
  UPDATE core.organization_members SET status = 'active' WHERE org_id = v_org AND user_id = v_admin;

  -- ── 7. Lecture seule : rien n'a été écrit par les appels ──
  IF (SELECT count(*) FROM majordhome.clients WHERE org_id = v_org) <> 2 OR (SELECT count(*) FROM core.organization_members WHERE org_id = v_org) <> 4 THEN
    v_echecs := v_echecs || text 'les appels ont écrit des lignes';
  END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'org_demarrage_etat : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'org_demarrage_etat : OK';
END $$;
