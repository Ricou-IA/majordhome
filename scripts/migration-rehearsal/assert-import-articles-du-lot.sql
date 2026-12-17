-- assert-import-articles-du-lot.sql — vérifie 20261227_1 : un import ne crée que les articles de ses propres lignes.
-- Autonome : crée ses fournisseurs dans Mayer, tout est annulé à la fin (ROLLBACK). Sans la migration, (1) échoue.
BEGIN;
DO $$
DECLARE
  v_org uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_a uuid; v_b uuid; v_res jsonb; v_n int; f text;
  v_ligne jsonb := '{"name":"Test","brand":"CONTURA","purchase_price_ht":100,"selling_price_ht_defaut":150,"category":"poele"}'::jsonb;
BEGIN
  INSERT INTO majordhome.suppliers (org_id, name, is_active) VALUES (v_org, 'TEST LOT A', true) RETURNING id INTO v_a;
  INSERT INTO majordhome.suppliers (org_id, name, is_active) VALUES (v_org, 'TEST LOT B', true) RETURNING id INTO v_b;
  -- A : 300 lignes écrites en direct, sans article (ancienne version de l'application) ; B en a une, hors du lot
  INSERT INTO majordhome.supplier_products (supplier_id, org_id, reference, name, purchase_price_ht, is_active)
  SELECT v_a, v_org, 'A' || g, 'Ligne A' || g, 10, true FROM generate_series(1, 300) g;
  INSERT INTO majordhome.supplier_products (supplier_id, org_id, reference, name, purchase_price_ht, is_active)
  VALUES (v_b, v_org, 'B-ANCIENNE', 'Ligne B ancienne', 10, true);

  -- (1) lot partiel de B : un article, le sien ; les lignes en attente ne bougent pas
  v_res := public.supplier_catalog_upsert(v_org, v_b, 'tarif-fichier_test',
             jsonb_build_array(v_ligne || '{"reference":"697109"}'::jsonb), '{"desactiver_absents": false}'::jsonb);
  IF (v_res -> 'articles' ->> 'crees')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION '(1) 1 article attendu : %', v_res; END IF;
  SELECT count(*) INTO v_n FROM majordhome.supplier_products WHERE supplier_id = v_b AND reference = '697109' AND catalog_item_id IS NOT NULL;
  IF v_n <> 1 THEN RAISE EXCEPTION '(1) la ligne du lot n''a pas d''article'; END IF;
  SELECT count(*) INTO v_n FROM majordhome.supplier_products WHERE supplier_id IN (v_a, v_b) AND catalog_item_id IS NULL;
  IF v_n <> 301 THEN RAISE EXCEPTION '(1) lignes en attente touchées : % restantes sur 301', v_n; END IF;

  -- (2) le même lot rejoué ne crée rien
  v_res := public.supplier_catalog_upsert(v_org, v_b, 'tarif-fichier_test',
             jsonb_build_array(v_ligne || '{"reference":"697109"}'::jsonb), '{"desactiver_absents": false}'::jsonb);
  IF (v_res -> 'articles' ->> 'crees')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION '(2) rejeu : %', v_res; END IF;

  -- (3) une ligne en attente reçoit son article quand SON fournisseur est réimporté
  v_res := public.supplier_catalog_upsert(v_org, v_a, 'tarif-fichier_test',
             jsonb_build_array(v_ligne || '{"reference":"A1"}'::jsonb), '{"desactiver_absents": false}'::jsonb);
  SELECT count(*) INTO v_n FROM majordhome.supplier_products WHERE supplier_id = v_a AND catalog_item_id IS NOT NULL;
  IF v_n <> 1 THEN RAISE EXCEPTION '(3) 1 ligne A rattachée attendue, % vues', v_n; END IF;

  -- (4) relevé complet de B : la ligne nouvelle, plus 200 lignes en attente au plus
  v_res := public.supplier_catalog_upsert(v_org, v_b, 'releve', jsonb_build_array(v_ligne || '{"reference":"B2"}'::jsonb));
  IF (v_res -> 'articles' ->> 'crees')::int + (v_res -> 'articles' ->> 'rattaches')::int IS DISTINCT FROM 201 THEN
    RAISE EXCEPTION '(4) 201 lignes traitées attendues : %', v_res;
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.supplier_products WHERE supplier_id = v_a AND catalog_item_id IS NULL;
  IF v_n <> 99 THEN RAISE EXCEPTION '(4) 99 lignes A en attente attendues, % vues', v_n; END IF;

  -- (5) une seule signature, service_role seul
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'catalog_items_ensure') <> 1 THEN RAISE EXCEPTION '(5) signature en double'; END IF;
  f := 'public.catalog_items_ensure(uuid, integer, uuid, text[])';
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
     OR has_function_privilege('service_role', f, 'EXECUTE') IS NOT TRUE THEN RAISE EXCEPTION '(5) droits de %', f; END IF;
  RAISE NOTICE 'assert-import-articles-du-lot : OK';
END $$;
ROLLBACK;
