-- assert-rattrapage-entreprises.sql — vérifie 20261221_5_rattrapage_entreprises.sql.
-- Après le rattrapage : toute entreprise de l'application a sa ligne planning et son statut commercial, une seule est
-- marquée « test » (Démonstration), et RIEN d'autre n'a changé — aucune clé de settings perdue ni modifiée (modules
-- compris), aucune ligne majordhome.organizations existante touchée, aucune entreprise d'un autre produit touchée.
-- Exige fixture-rattrapage-entreprises.sql joué avant la migration (photo public._essai_rattrapage_avant).
-- Tous les écarts sont relevés avant l'échec final.

DO $$
DECLARE
  v_echecs text[] := '{}';
  v_n int; r record; k text;
  v_hors_settings text[] := ARRAY['settings', 'updated_at'];
BEGIN
  IF to_regclass('public._essai_rattrapage_avant') IS NULL THEN
    RAISE EXCEPTION 'fixture : jouer fixture-rattrapage-entreprises.sql avant la migration';
  END IF;

  -- ── 1. Les deux mesures ──
  SELECT count(*) INTO v_n FROM core.organizations o
  WHERE o.app_id = 'majordhome' AND NOT EXISTS (SELECT 1 FROM majordhome.organizations m WHERE m.core_org_id = o.id);
  IF v_n <> 0 THEN v_echecs := v_echecs || format('%s entreprise(s) sans ligne majordhome.organizations (core_orgs_sans_ligne_mdh)', v_n); END IF;
  SELECT count(*) INTO v_n FROM core.organizations o
  WHERE o.app_id = 'majordhome' AND (o.settings->>'statut_commercial') IS DISTINCT FROM 'client' AND (o.settings->>'statut_commercial') IS DISTINCT FROM 'essai';
  IF v_n <> 0 THEN v_echecs := v_echecs || format('%s entreprise(s) sans statut commercial (client ou essai)', v_n); END IF;
  SELECT count(*) INTO v_n FROM majordhome.organizations WHERE core_org_id IS NOT NULL GROUP BY core_org_id HAVING count(*) > 1;
  IF v_n IS NOT NULL THEN v_echecs := v_echecs || text 'une entreprise a deux lignes planning'; END IF;

  -- ── 2. Une seule entreprise de test : Démonstration, à l'essai ──
  SELECT count(*) INTO v_n FROM core.organizations WHERE settings ? 'est_test';
  IF v_n <> 1 THEN v_echecs := v_echecs || format('1 entreprise portant est_test attendue, %s trouvée(s)', v_n); END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organizations WHERE name = 'Démonstration' AND app_id = 'majordhome'
                 AND settings->'est_test' = 'true'::jsonb AND settings->>'statut_commercial' = 'essai') THEN
    v_echecs := v_echecs || text 'Démonstration : est_test = true et statut_commercial = essai attendus';
  END IF;

  -- ── 3. Le statut de chacune ──
  FOR r IN SELECT * FROM (VALUES ('Essai Rattrapage Cliente', 'client'), ('Essai Rattrapage Sans Planning', 'client'),
                                 ('Essai Rattrapage Déjà Essai', 'essai'), ('Démonstration Essai Homonyme', 'essai'), ('Essai Rattrapage Settings Nuls', 'client')) AS t(nom, statut) LOOP
    IF (SELECT settings->>'statut_commercial' FROM core.organizations WHERE name = r.nom) IS DISTINCT FROM r.statut THEN
      v_echecs := v_echecs || format('%s : statut_commercial = %s attendu (%s)', r.nom, r.statut, (SELECT settings FROM core.organizations WHERE name = r.nom));
    END IF;
  END LOOP;

  -- ── 4. Rien d'autre n'a changé dans core.organizations ──
  SELECT count(*) INTO v_n FROM core.organizations;
  IF v_n <> (SELECT count(*) FROM public._essai_rattrapage_avant WHERE source = 'core') THEN v_echecs := v_echecs || text 'le nombre d''entreprises a changé'; END IF;
  FOR r IN SELECT a.id, a.ligne AS avant, to_jsonb(o) AS apres, o.name, o.app_id
           FROM public._essai_rattrapage_avant a LEFT JOIN core.organizations o ON o.id = a.id WHERE a.source = 'core' LOOP
    IF r.apres IS NULL THEN v_echecs := v_echecs || format('entreprise %s disparue', r.avant->>'name'); CONTINUE; END IF;
    IF (r.avant - v_hors_settings) IS DISTINCT FROM (r.apres - v_hors_settings) THEN
      v_echecs := v_echecs || format('%s : une colonne autre que settings a changé', r.name);
    END IF;
    IF r.app_id IS DISTINCT FROM 'majordhome' THEN
      IF r.avant->'settings' IS DISTINCT FROM r.apres->'settings' THEN v_echecs := v_echecs || format('%s (autre produit) : settings modifié', r.name); END IF;
      IF EXISTS (SELECT 1 FROM majordhome.organizations WHERE core_org_id = r.id) THEN v_echecs := v_echecs || format('%s (autre produit) : une ligne planning a été posée', r.name); END IF;
      CONTINUE;
    END IF;
    -- settings d'avant ⊆ settings d'après : chaque clé d'avant garde exactement sa valeur
    IF jsonb_typeof(r.avant->'settings') = 'object' THEN
      FOR k IN SELECT jsonb_object_keys(r.avant->'settings') LOOP
        IF (r.apres->'settings'->k) IS DISTINCT FROM (r.avant->'settings'->k) THEN
          v_echecs := v_echecs || format('%s : la clé settings.%s a changé (%s → %s)', r.name, k, r.avant->'settings'->k, r.apres->'settings'->k);
        END IF;
      END LOOP;
    END IF;
    -- et seules des clés du rattrapage ont pu apparaître
    FOR k IN SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(r.apres->'settings') = 'object' THEN r.apres->'settings' ELSE '{}'::jsonb END) LOOP
      IF k NOT IN ('statut_commercial', 'est_test') AND NOT (jsonb_typeof(r.avant->'settings') = 'object' AND (r.avant->'settings') ? k) THEN
        v_echecs := v_echecs || format('%s : clé settings.%s inattendue', r.name, k);
      END IF;
    END LOOP;
  END LOOP;

  -- ── 5. Les lignes planning qui existaient sont identiques ; une seule est née ──
  FOR r IN SELECT a.ligne AS avant, to_jsonb(m) AS apres FROM public._essai_rattrapage_avant a LEFT JOIN majordhome.organizations m ON m.id = a.id WHERE a.source = 'majordhome' LOOP
    IF r.apres IS DISTINCT FROM r.avant THEN v_echecs := v_echecs || format('ligne planning « %s » modifiée ou disparue', r.avant->>'name'); END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM majordhome.organizations m WHERE NOT EXISTS (SELECT 1 FROM public._essai_rattrapage_avant a WHERE a.source = 'majordhome' AND a.id = m.id);
  IF v_n <> 1 THEN v_echecs := v_echecs || format('1 ligne planning née attendue, %s trouvée(s)', v_n); END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.organizations m JOIN core.organizations o ON o.id = m.core_org_id
                 WHERE o.name = 'Essai Rattrapage Sans Planning' AND m.name = o.name AND m.slug = 'essai-rattrapage-sans-planning') THEN
    v_echecs := v_echecs || text 'entreprise sans planning : ligne à son nom et à son slug attendue';
  END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION E'rattrapage des entreprises : % écart(s)\n · %', array_length(v_echecs, 1), array_to_string(v_echecs, E'\n · ');
  END IF;
  RAISE NOTICE 'rattrapage des entreprises : OK';
END $$;
