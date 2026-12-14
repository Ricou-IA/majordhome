-- assert-catalog-items-filtres-diametre.sql — vérifie 20261224_1_catalog_items_filtres_diametre.sql
-- Couvre : droits (anon rien, authenticated exécute), vue toujours security_invoker avec `diametre` en dernière colonne,
-- valeurs distinctes par champ (marque, gamme, diamètre), resserrées par catégorie / marque / gamme, sans les articles
-- désactivés ni absorbés, sans les lignes fournisseur inactives ; étanchéité : un membre d'une autre organisation ne lit rien.
DO $$
DECLARE
  v_org uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_sup uuid; v_a uuid; v_b uuid; v_c uuid; v_off uuid;
  v_vals text[]; v_txt text; v_n int;
  f text := 'public.catalog_items_valeurs(uuid, text, text[], text, text)';
BEGIN
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION 'anon exécute catalog_items_valeurs'; END IF;
  IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION 'authenticated n''exécute pas catalog_items_valeurs'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure) THEN RAISE EXCEPTION 'catalog_items_valeurs est SECURITY DEFINER'; END IF;
  IF has_table_privilege('anon', 'public.majordhome_catalog_items_list', 'SELECT') THEN RAISE EXCEPTION 'anon lit la liste des articles'; END IF;
  SELECT count(*) INTO v_n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'majordhome_catalog_items_list' AND c.reloptions::text LIKE '%security_invoker=true%';
  IF v_n <> 1 THEN RAISE EXCEPTION 'security_invoker perdu'; END IF;
  SELECT column_name || ':' || data_type INTO v_txt FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_catalog_items_list' ORDER BY ordinal_position DESC LIMIT 1;
  IF v_txt <> 'diametre:text' THEN RAISE EXCEPTION 'dernière colonne de la vue : %', v_txt; END IF;

  INSERT INTO majordhome.suppliers (org_id, name, is_active) VALUES (v_org, 'TEST FILTRES', true) RETURNING id INTO v_sup;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, gamme, category, product_kind, unit, origin)
  VALUES (v_org, 'Coude 30 D150', 'TESTDINAK', 'DW', 'test_filtres', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_a;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, gamme, category, product_kind, unit, origin)
  VALUES (v_org, 'Coude 30 D200', 'TESTDINAK', 'SW', 'test_filtres', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_b;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, gamme, category, product_kind, unit, origin)
  VALUES (v_org, 'Chapeau D80', 'TESTALTEMA', 'TRIO', 'test_filtres', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_c;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, gamme, category, product_kind, unit, origin, is_active)
  VALUES (v_org, 'Désactivé', 'TESTFANTOME', 'FANTOME', 'test_filtres', 'accessory', 'pièce', 'manuel', false) RETURNING id INTO v_off;
  INSERT INTO majordhome.supplier_products (org_id, supplier_id, reference, name, catalog_item_id, diametre, purchase_price_ht, is_active) VALUES
    (v_org, v_sup, 'TF-A', 'a', v_a, '150', 10, true),
    (v_org, v_sup, 'TF-B', 'b', v_b, '200', 10, true),
    (v_org, v_sup, 'TF-B2', 'b ancien', v_b, '999', 10, false),
    (v_org, v_sup, 'TF-C', 'c', v_c, '80', 10, true),
    (v_org, v_sup, 'TF-OFF', 'off', v_off, '777', 10, true);

  v_vals := public.catalog_items_valeurs(v_org, 'brand', ARRAY['test_filtres']);
  IF v_vals <> ARRAY['TESTALTEMA', 'TESTDINAK'] THEN RAISE EXCEPTION 'marques : %', v_vals; END IF;
  v_vals := public.catalog_items_valeurs(v_org, 'gamme', ARRAY['test_filtres']);
  IF v_vals <> ARRAY['DW', 'SW', 'TRIO'] THEN RAISE EXCEPTION 'gammes : %', v_vals; END IF;
  v_vals := public.catalog_items_valeurs(v_org, 'gamme', ARRAY['test_filtres'], 'TESTDINAK');
  IF v_vals <> ARRAY['DW', 'SW'] THEN RAISE EXCEPTION 'gammes de la marque : %', v_vals; END IF;
  v_vals := public.catalog_items_valeurs(v_org, 'diametre', ARRAY['test_filtres']);
  IF v_vals <> ARRAY['150', '200', '80'] THEN RAISE EXCEPTION 'diamètres : %', v_vals; END IF;
  v_vals := public.catalog_items_valeurs(v_org, 'diametre', ARRAY['test_filtres'], 'TESTDINAK', 'SW');
  IF v_vals <> ARRAY['200'] THEN RAISE EXCEPTION 'diamètres de la gamme : %', v_vals; END IF;
  -- la marque choisie ne resserre pas la liste des marques ; un champ inconnu ne rend rien
  v_vals := public.catalog_items_valeurs(v_org, 'brand', ARRAY['test_filtres'], 'TESTDINAK');
  IF v_vals <> ARRAY['TESTALTEMA', 'TESTDINAK'] THEN RAISE EXCEPTION 'marques avec marque choisie : %', v_vals; END IF;
  v_vals := public.catalog_items_valeurs(v_org, 'org_id', ARRAY['test_filtres']);
  IF v_vals <> ARRAY[]::text[] THEN RAISE EXCEPTION 'champ inconnu : %', v_vals; END IF;
  -- sans catégorie : toutes les catégories, la marque de test s'y trouve
  IF NOT ('TESTDINAK' = ANY (public.catalog_items_valeurs(v_org, 'brand'))) THEN RAISE EXCEPTION 'marques toutes catégories'; END IF;

  IF (SELECT diametre FROM public.majordhome_catalog_items_list WHERE id = v_b) <> '200' THEN RAISE EXCEPTION 'diamètre de la vue (ligne inactive ignorée)'; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_catalog_items_list WHERE org_id = v_org AND category = 'test_filtres' AND diametre = '150';
  IF v_n <> 1 THEN RAISE EXCEPTION 'filtre de la vue par diamètre : %', v_n; END IF;

  -- Étanchéité : un compte connecté qui n'est membre d'aucune organisation ne lit aucune valeur (RLS de l'appelant).
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', current_setting('request.jwt.claim.sub'), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_vals := public.catalog_items_valeurs(v_org, 'brand', ARRAY['test_filtres']);
  RESET ROLE;
  IF v_vals <> ARRAY[]::text[] THEN RAISE EXCEPTION 'un non-membre lit les marques : %', v_vals; END IF;

  RAISE NOTICE 'assert-catalog-items-filtres-diametre : OK';
END $$;
