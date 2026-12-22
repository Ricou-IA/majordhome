-- assert-conditions-acceptation.sql — vérifie 20270103_1_conditions_acceptation.sql.
-- Rien de publié : l'inscription ne demande rien. Version publiée : pas d'entreprise sans son acceptation, et la trace naît avec elle.
-- Comptes et entreprises fabriqués ici.

CREATE FUNCTION pg_temp.finaliser(p_sub uuid, p_conditions text DEFAULT NULL, p_sans_argument boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_sub::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;
    IF p_sans_argument THEN v_res := public.inscription_finaliser()::text; ELSE v_res := public.inscription_finaliser(p_conditions)::text; END IF;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN v_res := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  RETURN v_res;
END $f$;

CREATE FUNCTION pg_temp.compte(p_nom text, p_meta jsonb DEFAULT '{}') RETURNS uuid
LANGUAGE sql AS $f$
  INSERT INTO auth.users (email, email_confirmed_at, raw_user_meta_data)
  VALUES (p_nom || '@conditions.test', now(), jsonb_build_object('entreprise_nom', 'Conditions ' || p_nom) || p_meta) RETURNING id
$f$;

DO $$
DECLARE
  v_e text[] := '{}'; v_res text; v_u uuid; v_org uuid; v_n int; v_autre uuid; v_ok boolean; r record;
  v_sha text := repeat('a', 64);
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.conditions_versions) THEN RAISE EXCEPTION 'banc non vide'; END IF;

  -- a. Rien de publié : inscription inchangée, appel sans argument compris, aucune trace, souscription non acceptée.
  v_u := pg_temp.compte('avant');
  v_res := pg_temp.finaliser(v_u, NULL, true);
  IF v_res NOT LIKE '%"cree": true%' THEN v_e := v_e || format('a. sans version, création attendue (%s)', v_res); END IF;
  v_org := (v_res::jsonb->>'org_id')::uuid;
  IF public.conditions_en_vigueur() IS NOT NULL THEN v_e := v_e || text 'a. aucune version attendue'; END IF;
  IF public.conditions_accepter(v_org, v_u, '2027-01') THEN v_e := v_e || text 'a. acceptation sans version publiée'; END IF;
  -- Une version inventée dans les métadonnées ne gêne pas et ne laisse aucune trace.
  v_res := pg_temp.finaliser(pg_temp.compte('inventee', '{"conditions_version":"9999"}'));
  IF v_res NOT LIKE '%"cree": true%' THEN v_e := v_e || format('a. version inventée, création attendue (%s)', v_res); END IF;
  SELECT count(*) INTO v_n FROM majordhome.conditions_acceptations;
  IF v_n <> 0 THEN v_e := v_e || format('a. aucune trace attendue (%s)', v_n); END IF;

  -- b. La version en vigueur est la dernière dont la date est passée.
  INSERT INTO majordhome.conditions_versions (version, en_vigueur_le, fichier, empreinte) VALUES
    ('2026-12', now() - interval '30 days', 'cgv-2026-12.pdf', v_sha), ('2027-01', now() - interval '1 day', 'cgv-2027-01.pdf', v_sha),
    ('2027-06', now() + interval '30 days', 'cgv-2027-06.pdf', v_sha);
  IF public.conditions_en_vigueur() <> '{"version":"2027-01","fichier":"cgv-2027-01.pdf"}'::jsonb THEN v_e := v_e || format('b. 2027-01 attendue (%s)', public.conditions_en_vigueur()); END IF;

  -- c. Refus, rien d'écrit : sans acceptation, version ancienne, à venir, vide, d'un autre type, métadonnées non objet.
  FOR r IN SELECT * FROM (VALUES ('sans', '{}'), ('ancienne', '{"conditions_version":"2026-12"}'), ('avenir', '{"conditions_version":"2027-06"}'),
                                 ('vide', '{"conditions_version":""}'), ('nulle', '{"conditions_version":null}'), ('vrai', '{"conditions_version":true}')) AS t(nom, meta) LOOP
    v_res := pg_temp.finaliser(pg_temp.compte(r.nom, r.meta::jsonb));
    IF v_res <> 'conditions_a_accepter' THEN v_e := v_e || format('c. %s : refus attendu (%s)', r.nom, v_res); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM core.organizations WHERE name IN ('Conditions sans', 'Conditions ancienne', 'Conditions avenir')) THEN v_e := v_e || text 'c. entreprise créée malgré le refus'; END IF;

  -- d. Case cochée à l'inscription : entreprise et trace ensemble ; l'appel rejoué n'en ajoute pas.
  v_u := pg_temp.compte('cochee', '{"conditions_version":"2027-01"}');
  v_res := pg_temp.finaliser(v_u);
  v_org := (v_res::jsonb->>'org_id')::uuid;
  PERFORM pg_temp.finaliser(v_u);
  SELECT count(*) INTO v_n FROM majordhome.conditions_acceptations a WHERE a.core_org_id = v_org AND a.user_id = v_u AND a.version = '2027-01'
    AND a.contexte = 'inscription' AND a.email = 'cochee@conditions.test' AND a.accepte_le = now();
  IF v_n <> 1 THEN v_e := v_e || format('d. une trace attendue (%s, %s)', v_n, v_res); END IF;

  -- e. Reprise : refusé, puis accepté par le paramètre. Une mauvaise version en paramètre reste refusée.
  SELECT id INTO v_autre FROM auth.users WHERE email = 'ancienne@conditions.test';
  IF pg_temp.finaliser(v_autre, '2026-12') <> 'conditions_a_accepter' THEN v_e := v_e || text 'e. ancienne version en paramètre acceptée'; END IF;
  v_res := pg_temp.finaliser(v_autre, '2027-01');
  IF v_res NOT LIKE '%"cree": true%' THEN v_e := v_e || format('e. création attendue (%s)', v_res); END IF;

  -- f. Souscription : version en vigueur seulement, administrateur actif de CETTE entreprise seulement.
  IF NOT public.conditions_accepter(v_org, v_u, '2027-01') THEN v_e := v_e || text 'f. acceptation attendue'; END IF;
  IF public.conditions_accepter(v_org, v_u, '2026-12') OR public.conditions_accepter(v_org, v_u, NULL) THEN v_e := v_e || text 'f. version périmée ou absente acceptée'; END IF;
  BEGIN
    v_ok := public.conditions_accepter(v_org, v_autre, '2027-01');
    v_e := v_e || text 'f. administrateur d''une autre entreprise accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO v_n FROM majordhome.conditions_acceptations WHERE core_org_id = v_org AND contexte = 'souscription' AND email = 'cochee@conditions.test';
  IF v_n <> 1 THEN v_e := v_e || format('f. une trace de souscription attendue (%s)', v_n); END IF;

  -- g. Une version acceptée ne se modifie ni ne se supprime.
  BEGIN UPDATE majordhome.conditions_versions SET fichier = 'autre.pdf' WHERE version = '2027-01'; v_e := v_e || text 'g. version modifiée';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM majordhome.conditions_versions WHERE version = '2027-01'; v_e := v_e || text 'g. version acceptée supprimée';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  -- h. Cloisonnement : tables fermées, une seule fonction d'inscription, bucket privé sans policy.
  FOR r IN SELECT ro, t FROM unnest(ARRAY['anon', 'authenticated']) ro, unnest(ARRAY['majordhome.conditions_versions', 'majordhome.conditions_acceptations']) t LOOP
    IF has_table_privilege(r.ro, r.t, 'SELECT, INSERT, UPDATE, DELETE') THEN v_e := v_e || format('h. %s a un droit sur %s', r.ro, r.t); END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_proc WHERE proname = 'inscription_finaliser';
  IF v_n <> 1 THEN v_e := v_e || format('h. %s fonctions inscription_finaliser', v_n); END IF;
  IF (SELECT public FROM storage.buckets WHERE id = 'conditions') IS DISTINCT FROM false THEN v_e := v_e || text 'h. bucket absent ou public'; END IF;

  IF cardinality(v_e) > 0 THEN RAISE EXCEPTION E'conditions :\n%', array_to_string(v_e, E'\n'); END IF;
  RAISE NOTICE 'assert-conditions-acceptation : OK (a à h)';
END $$;
