-- assert-reference-commune.sql — vérifie 20261207_1_reference_commune.sql.
-- RLS, droits, lecture par un membre Majord'home / un inconnu, chargement idempotent, normaliseur, rattachement
-- des equipment_models relevés. Fixtures supprimées en fin de bloc.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_membre uuid;
  v_inconnu uuid := gen_random_uuid();
  v_t text;
  v_lot jsonb;
  v_r1 jsonb; v_r2 jsonb;
  v_n int;
  v_m uuid; v_m2 uuid; v_m3 uuid;
BEGIN
  -- (1) RLS active sur les sept tables + alias
  FOREACH v_t IN ARRAY ARRAY['ref_marques','ref_modeles','ref_electroniques','ref_composants',
                             'ref_modele_electroniques','ref_modele_composants','ref_alias'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'majordhome' AND c.relname = v_t AND c.relrowsecurity) THEN
      RAISE EXCEPTION '(1) RLS inactive ou table absente : %', v_t;
    END IF;
    IF has_table_privilege('anon', 'majordhome.' || v_t, 'SELECT') THEN
      RAISE EXCEPTION '(2) anon peut lire %', v_t;
    END IF;
    IF has_table_privilege('authenticated', 'majordhome.' || v_t, 'INSERT')
       OR has_table_privilege('authenticated', 'majordhome.' || v_t, 'UPDATE')
       OR has_table_privilege('authenticated', 'majordhome.' || v_t, 'DELETE') THEN
      RAISE EXCEPTION '(2) authenticated peut écrire %', v_t;
    END IF;
    IF NOT has_table_privilege('service_role', 'majordhome.' || v_t, 'SELECT') THEN
      RAISE EXCEPTION '(2) service_role sans SELECT sur %', v_t;
    END IF;
  END LOOP;

  -- (3) droits des fonctions
  IF has_function_privilege('anon', 'public.ref_reference_charger(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.ref_reference_charger(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '(3) ref_reference_charger ouverte à anon/authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.ref_reference_charger(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '(3) service_role sans EXECUTE';
  END IF;

  -- (4) normaliseur
  IF majordhome.ref_cle_nom('IRIS+') <> 'iris plus' THEN RAISE EXCEPTION '(4) IRIS+ -> %', majordhome.ref_cle_nom('IRIS+'); END IF;
  IF majordhome.ref_cle_nom('  Celia  AIR-TIGHT ') <> 'celia air tight' THEN RAISE EXCEPTION '(4) Celia -> %', majordhome.ref_cle_nom('  Celia  AIR-TIGHT '); END IF;
  IF majordhome.ref_cle_nom('Électra Évo') <> 'electra evo' THEN RAISE EXCEPTION '(4) accents -> %', majordhome.ref_cle_nom('Électra Évo'); END IF;

  -- (5) chargement : deux fois le même lot, mêmes compteurs, rien de dupliqué
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, origin)
    VALUES (v_mayer, 'ASSERTREF', 'assertref', 'src-1', 'R1', 'r1', 'Modèle ref', 'Ref', 'releve_fabricant') RETURNING id INTO v_m;
  v_lot := jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle','assertref','libelle','AssertRef','metiers',jsonb_build_array('poele'))),
    'modeles', jsonb_build_array(
      jsonb_build_object('cle','assertref_vyda','marque','assertref','libelle','Vyda','metier','poele','est_famille',true),
      jsonb_build_object('cle','assertref_vyda_12','marque','assertref','libelle','Vyda 12','metier','poele','famille','assertref_vyda','releve_cle','assertref:src-1')),
    'electroniques', jsonb_build_array(jsonb_build_object('cle','assertref_e1','libelle','Carte E1','fabricant','AssertRef')),
    'composants', jsonb_build_array(jsonb_build_object('cle','assertref_c1','nature','radiocommande','libelle','Radio C1')),
    'liens_electroniques', jsonb_build_array(jsonb_build_object('modele','assertref_vyda_12','electronique','assertref_e1','serie_min',100,'serie_max',200,'source','test')),
    'liens_composants', jsonb_build_array(jsonb_build_object('modele','assertref_vyda_12','composant','assertref_c1','source','test')),
    'alias', jsonb_build_array(jsonb_build_object('nature','modele','cible','assertref_vyda_12','texte','Vyda+ 12')));
  v_r1 := public.ref_reference_charger(v_lot);
  v_r2 := public.ref_reference_charger(v_lot);
  IF v_r1 IS DISTINCT FROM v_r2 THEN RAISE EXCEPTION '(5) compteurs différents : % vs %', v_r1, v_r2; END IF;
  IF (v_r1->>'equipment_models_rattaches')::int < 1 THEN RAISE EXCEPTION '(5) aucun equipment_models rattaché : %', v_r1; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_modeles WHERE cle LIKE 'assertref%';
  IF v_n <> 2 THEN RAISE EXCEPTION '(5) modèles dupliqués : %', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_modele_electroniques WHERE modele = 'assertref_vyda_12';
  IF v_n <> 1 THEN RAISE EXCEPTION '(5) liens électronique dupliqués : %', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_modele_composants WHERE modele = 'assertref_vyda_12';
  IF v_n <> 1 THEN RAISE EXCEPTION '(5) liens composant dupliqués : %', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_alias WHERE cible = 'assertref_vyda_12';
  IF v_n <> 1 THEN RAISE EXCEPTION '(5) alias dupliqués : %', v_n; END IF;
  IF (SELECT texte_cle FROM majordhome.ref_alias WHERE cible = 'assertref_vyda_12') <> 'vyda plus 12' THEN
    RAISE EXCEPTION '(5) texte_cle de l''alias';
  END IF;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_m) IS DISTINCT FROM 'assertref_vyda_12' THEN
    RAISE EXCEPTION '(5) le chargement n''a pas rattaché l''equipment_models existant';
  END IF;

  -- (6) déclencheur : un equipment_models relevé inséré APRÈS reçoit son ref_modele
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, origin)
    VALUES (v_mayer, 'ASSERTREF', 'zz', 'src-2', 'R2', 'r2', 'Modèle ref 2', 'Ref2', 'releve_fabricant') RETURNING id INTO v_m2;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_m2) IS NOT NULL THEN
    RAISE EXCEPTION '(6) rattachement sans releve_cle connu';
  END IF;
  UPDATE majordhome.ref_modeles SET releve_cle = 'assertref:src-2' WHERE cle = 'assertref_vyda';
  DELETE FROM majordhome.equipment_models WHERE id = v_m2;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, origin)
    VALUES (v_mayer, 'ASSERTREF', 'zz', 'src-2', 'R2', 'r2', 'Modèle ref 2', 'Ref2', 'releve_fabricant') RETURNING id INTO v_m2;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_m2) IS DISTINCT FROM 'assertref_vyda' THEN
    RAISE EXCEPTION '(6) le déclencheur n''a pas posé ref_modele';
  END IF;

  -- (6b) un UPDATE de la marque seule relance le rattachement
  UPDATE majordhome.ref_modeles SET releve_cle = 'assertref:src-3' WHERE cle = 'assertref_vyda';
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, origin)
    VALUES (v_mayer, 'AUTRE', 'zz', 'src-3', 'R3', 'r3', 'M3', 'M3', 'releve_fabricant') RETURNING id INTO v_m3;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_m3) IS NOT NULL THEN RAISE EXCEPTION '(6b) rattaché à tort'; END IF;
  UPDATE majordhome.equipment_models SET brand = 'AssertRef' WHERE id = v_m3;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_m3) IS DISTINCT FROM 'assertref_vyda' THEN
    RAISE EXCEPTION '(6b) UPDATE de brand sans rattachement';
  END IF;
  DELETE FROM majordhome.equipment_models WHERE id = v_m3;
  UPDATE majordhome.ref_modeles SET releve_cle = 'assertref:src-2' WHERE cle = 'assertref_vyda';

  -- (8) format des clés refusé par la base
  BEGIN
    INSERT INTO majordhome.ref_marques (cle, libelle) VALUES ('Edilkamin Blade', 'X');
    RAISE EXCEPTION '(8) clé invalide acceptée';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier) VALUES ('sansprefixe', 'assertref', 'X', 'poele');
    RAISE EXCEPTION '(8) clé de modèle sans préfixe de marque acceptée';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- (9) lot partiel : rien n'est écrasé par NULL, la marque ne bouge pas
  PERFORM public.ref_reference_charger(jsonb_build_object('modeles', jsonb_build_array(
    jsonb_build_object('cle','assertref_vyda_12','marque','assertref','libelle','Vyda 12','metier','poele'))));
  IF (SELECT famille FROM majordhome.ref_modeles WHERE cle = 'assertref_vyda_12') IS DISTINCT FROM 'assertref_vyda' THEN
    RAISE EXCEPTION '(9) famille effacée par un lot partiel';
  END IF;
  IF (SELECT releve_cle FROM majordhome.ref_modeles WHERE cle = 'assertref_vyda_12') IS DISTINCT FROM 'assertref:src-1' THEN
    RAISE EXCEPTION '(9) releve_cle effacée par un lot partiel';
  END IF;
  BEGIN
    PERFORM public.ref_reference_charger(jsonb_build_object('marques', jsonb_build_array(jsonb_build_object('cle','autremarque','libelle','Autre')),
      'modeles', jsonb_build_array(jsonb_build_object('cle','assertref_vyda_12','marque','autremarque','libelle','Vyda 12','metier','poele'))));
    RAISE EXCEPTION '(9) changement de marque accepté';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'marque_modifiee' THEN RAISE EXCEPTION '(9) mauvais message : %', SQLERRM; END IF;
  END;

  -- (7) lecture : membre actif d'une org Majord'home voit ; inconnu voit 0
  SELECT om.user_id INTO v_membre FROM core.organization_members om
    JOIN majordhome.organizations mo ON mo.core_org_id = om.org_id
    WHERE om.status = 'active' LIMIT 1;
  IF v_membre IS NULL THEN RAISE EXCEPTION '(7) fixture : aucun membre Majord''home'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ref_modeles WHERE cle LIKE 'assertref%';
  IF v_n <> 2 THEN RESET ROLE; RAISE EXCEPTION '(7) membre : % modèles lus au lieu de 2', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_alias WHERE cible LIKE 'assertref%';
  IF v_n <> 1 THEN RESET ROLE; RAISE EXCEPTION '(7) membre : alias non lus'; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_inconnu)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_inconnu::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ref_modeles;
  IF v_n <> 0 THEN RESET ROLE; RAISE EXCEPTION '(7) inconnu : % lignes lues', v_n; END IF;
  RESET ROLE;

  -- nettoyage
  DELETE FROM majordhome.equipment_models WHERE id IN (v_m, v_m2);
  DELETE FROM majordhome.ref_alias WHERE cible LIKE 'assertref%';
  DELETE FROM majordhome.ref_modele_composants WHERE modele LIKE 'assertref%';
  DELETE FROM majordhome.ref_modele_electroniques WHERE modele LIKE 'assertref%';
  DELETE FROM majordhome.ref_composants WHERE cle LIKE 'assertref%';
  DELETE FROM majordhome.ref_electroniques WHERE cle LIKE 'assertref%';
  DELETE FROM majordhome.ref_modeles WHERE cle LIKE 'assertref%' AND famille IS NOT NULL;
  DELETE FROM majordhome.ref_modeles WHERE cle LIKE 'assertref%';
  DELETE FROM majordhome.ref_marques WHERE cle IN ('assertref','autremarque');
  RAISE NOTICE 'assert-reference-commune : OK';
END $$;
