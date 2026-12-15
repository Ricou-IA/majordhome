-- assert-catalog-items-chercher.sql — vérifie 20261224_2_catalog_items_chercher.sql
-- Chaîne : 20261124_2 (colonne recherche et ses déclencheurs, absents de la photo du harnais), 20261224_1 (colonne
-- diametre de la vue) puis 20261224_2.
-- Couvre : droits (anon rien, pas SECURITY DEFINER), tous les mots exigés, classement (référence interne, tête du
-- libellé, libellé avant référence fournisseur, mot entier), filtres (catégorie, marque, diamètre, proposable, pièces
-- détachées), total et pagination, articles désactivés écartés, étanchéité pour un non-membre.
DO $$
DECLARE
  v_org uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_sup uuid; v_tete uuid; v_milieu uuid; v_ref uuid; v_code uuid; v_1500 uuid; v_off uuid; v_piece uuid;
  r jsonb; v_noms text;
  f text := 'public.catalog_items_chercher(uuid, text[], text[], text[], text, text, text, boolean, boolean, integer, integer)';
  noms CONSTANT text := 'SELECT string_agg(e->>''name'', '' | '' ORDER BY o) FROM jsonb_array_elements($1->''items'') WITH ORDINALITY AS t(e, o)';
BEGIN
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION 'anon exécute catalog_items_chercher'; END IF;
  IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION 'authenticated n''exécute pas catalog_items_chercher'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure) THEN RAISE EXCEPTION 'catalog_items_chercher est SECURITY DEFINER'; END IF;

  INSERT INTO majordhome.suppliers (org_id, name, is_active) VALUES (v_org, 'TEST CHERCHER', true) RETURNING id INTO v_sup;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Zcoude 30 D 150', 'TESTM', 'test_chercher', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_tete;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Element zcoude 150', 'TESTM', 'test_chercher', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_milieu;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Autre piece 150', 'TESTN', 'test_chercher', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_ref;
  INSERT INTO majordhome.catalog_items (org_id, name, code, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Article a code', 'ZCOUDE', 'TESTN', 'test_chercher', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_code;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Zcoude 1500', 'TESTM', 'test_chercher', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_1500;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin, is_active)
  VALUES (v_org, 'Zcoude inactif', 'TESTM', 'test_chercher', 'accessory', 'pièce', 'manuel', false) RETURNING id INTO v_off;
  INSERT INTO majordhome.catalog_items (org_id, name, brand, category, product_kind, unit, origin)
  VALUES (v_org, 'Zcoude piece detachee', 'TESTM', 'piece_detachee', 'accessory', 'pièce', 'manuel') RETURNING id INTO v_piece;
  INSERT INTO majordhome.supplier_products (org_id, supplier_id, reference, name, catalog_item_id, diametre, purchase_price_ht, is_active) VALUES
    (v_org, v_sup, 'TC-1', 'a', v_tete, '150', 10, true),
    (v_org, v_sup, 'TC-2', 'b', v_milieu, '150', 10, true),
    (v_org, v_sup, 'ZCOUDE-REF', 'c', v_ref, '150', 10, true),
    (v_org, v_sup, 'TC-5', 'e', v_1500, '1500', 10, false);

  -- Classement : référence interne égale au mot, puis tête du libellé, puis dans le libellé, puis référence fournisseur seule.
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher']);
  EXECUTE noms INTO v_noms USING r;
  IF v_noms <> 'Article a code | Zcoude 1500 | Zcoude 30 D 150 | Element zcoude 150 | Autre piece 150' THEN RAISE EXCEPTION 'classement « zcoude » : %', v_noms; END IF;
  IF (r->>'total')::int <> 5 THEN RAISE EXCEPTION 'total « zcoude » : %', r->>'total'; END IF;
  IF r->'items'->0 ? 'score' THEN RAISE EXCEPTION 'le score sort dans les articles'; END IF;
  IF NOT (r->'items'->0 ? 'diametre' AND r->'items'->0 ? 'fournisseurs') THEN RAISE EXCEPTION 'colonnes de la vue absentes des articles'; END IF;

  -- Tous les mots exigés ; « 150 » en mot entier passe devant « 1500 ».
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude', '150'], ARRAY['test_chercher']);
  EXECUTE noms INTO v_noms USING r;
  IF v_noms <> 'Zcoude 30 D 150 | Zcoude 1500 | Element zcoude 150 | Autre piece 150' THEN RAISE EXCEPTION 'classement « zcoude 150 » : %', v_noms; END IF;

  -- Filtres : marque, diamètre, proposable (l'article sans ligne active mais avec une ligne inactive n'est pas proposable).
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher'], NULL, 'TESTN');
  IF (r->>'total')::int <> 2 THEN RAISE EXCEPTION 'filtre marque : %', r->>'total'; END IF;
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher'], NULL, NULL, NULL, '150');
  IF (r->>'total')::int <> 3 THEN RAISE EXCEPTION 'filtre diamètre : %', r->>'total'; END IF;
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher'], NULL, NULL, NULL, NULL, true);
  EXECUTE noms INTO v_noms USING r;
  IF v_noms <> 'Article a code | Zcoude 30 D 150 | Element zcoude 150 | Autre piece 150' THEN RAISE EXCEPTION 'proposable : %', v_noms; END IF;
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], NULL, ARRAY['main']);
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'filtre nature : %', r->>'total'; END IF;

  -- Sans catégorie : les pièces détachées sortent, sauf si on les écarte.
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude', 'detachee']);
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'pièce détachée attendue : %', r->>'total'; END IF;
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude', 'detachee'], NULL, NULL, NULL, NULL, NULL, false, true);
  IF (r->>'total')::int <> 0 THEN RAISE EXCEPTION 'pièce détachée non écartée : %', r->>'total'; END IF;

  -- Pagination : le total reste celui de la recherche, la page suit le classement.
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher'], NULL, NULL, NULL, NULL, false, false, 2, 1);
  EXECUTE noms INTO v_noms USING r;
  IF v_noms <> 'Zcoude 1500 | Zcoude 30 D 150' OR (r->>'total')::int <> 5 THEN RAISE EXCEPTION 'pagination : % (total %)', v_noms, r->>'total'; END IF;

  -- Un article sans texte de recherche ne répond à aucun mot (il ne passe pas le filtre par défaut).
  UPDATE majordhome.catalog_items SET recherche = NULL WHERE id = v_1500;
  IF (SELECT recherche FROM majordhome.catalog_items WHERE id = v_1500) IS NULL THEN
    r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher']);
    IF (r->>'total')::int <> 4 THEN RAISE EXCEPTION 'article sans texte de recherche trouvé : %', r->>'total'; END IF;
  END IF;

  -- Aucun mot : rien n'est filtré par le texte (le front n'appelle la fonction qu'avec des mots).
  r := public.catalog_items_chercher(v_org, ARRAY[]::text[], ARRAY['test_chercher']);
  IF (r->>'total')::int <> 5 THEN RAISE EXCEPTION 'sans mot : %', r->>'total'; END IF;

  -- Étanchéité : un compte connecté qui n'est membre d'aucune organisation ne trouve rien.
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', current_setting('request.jwt.claim.sub'), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.catalog_items_chercher(v_org, ARRAY['zcoude'], ARRAY['test_chercher']);
  RESET ROLE;
  IF (r->>'total')::int <> 0 OR jsonb_array_length(r->'items') <> 0 THEN RAISE EXCEPTION 'un non-membre trouve des articles : %', r; END IF;

  RAISE NOTICE 'assert-catalog-items-chercher : OK';
END $$;
