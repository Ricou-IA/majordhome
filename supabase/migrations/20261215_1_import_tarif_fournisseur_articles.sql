-- ============================================================================
-- 20261215_1 — Import d'un tarif fournisseur (fichier) par l'écrivain unique
-- ============================================================================
-- Constat (Cimaj, 2026-12-08) : le bouton « Importer » de la fiche fournisseur écrivait les lignes
-- directement dans `supplier_products` (supprimer tout, réinsérer), sans passer par
-- `supplier_catalog_upsert`. Aucun article Majord'home n'était donc créé : 20 988 lignes Viessmann
-- invisibles dans les devis (le picker ne lit que les articles), et toute ligne rattachée perdue à
-- chaque réimport.
--
-- 1. `supplier_catalog_upsert` accepte trois champs de plus, facultatifs : `code_ean`, `code_famille`,
--    `diametre` (le tarif fichier les porte ; l'EAN sert au rattachement d'article, le diamètre à la
--    fumisterie). Absent = NULL = valeur existante conservée : les autres appelants ne changent pas.
-- 2. `public.supplier_tarif_import_lot` : un lot (≤ 500 lignes) d'un import, droit `articles.create`,
--    organisation dérivée du fournisseur, liste FERMÉE de clés, puis l'écrivain unique sans
--    désactivation (un lot n'est pas le tarif entier).
-- 3. `public.supplier_tarif_import_terminer` : quand TOUS les lots sont passés (nombre vérifié), désactive
--    les lignes absentes du fichier — seulement celles d'un import de fichier précédent ou sans origine
--    (ancien import), jamais celles d'un relevé, d'une facture, d'une offre ou d'un import d'articles.
--    Désactivées, jamais supprimées : un devis ou un article qui les cite reste entier.
-- ============================================================================

SET lock_timeout = '3s';

-- 1. Écrivain unique : définition de production (= 20261129_2) ; changements marqués « 20261215_1 ».
CREATE OR REPLACE FUNCTION public.supplier_catalog_upsert(p_org_id uuid, p_supplier_id uuid, p_source_version text, p_rows jsonb, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
DECLARE
  v_ins int := 0;
  v_upd int := 0;
  v_des int := 0;
  v_ign int := 0;
  v_total int := 0;
  v_res jsonb;
  v_art jsonb;
  v_desactiver boolean := COALESCE((p_meta ->> 'desactiver_absents')::boolean, true);
  -- 20261129_2 : import d'articles — une date absente reste NULL à l'insertion (« date inconnue »)
  v_sans_date boolean := COALESCE((p_meta ->> 'prix_sans_date')::boolean, false);
  -- 20261129_2 : import d'articles — `catalog_sync_error` n'est pas effacée (ce n'est pas un relevé)
  v_garder_erreur boolean := COALESCE((p_meta ->> 'conserver_erreur_releve')::boolean, false);
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'rows_empty' USING ERRCODE = '22023';
  END IF;
  IF p_org_id IS NULL OR p_supplier_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM majordhome.suppliers s WHERE s.id = p_supplier_id AND s.org_id = p_org_id) THEN
    RAISE EXCEPTION 'supplier_not_in_org' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('pg_temp.t_imp') IS NOT NULL THEN DROP TABLE pg_temp.t_imp; END IF;
  CREATE TEMP TABLE t_imp ON COMMIT DROP AS
    SELECT r.reference, r.name, r.brand, r.gamme, r.product_kind, r.purchase_price_ht, r.selling_price_ht_defaut,
           r.default_tva_rate, r.unit, r.category,
           COALESCE(r.specs, '{}'::jsonb)
             || CASE WHEN r.category IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('categorie_releve', r.category) END AS specs,
           r.image_url, r.image_source_url, r.model_key,
           -- date du prix : fournie par l'appelant (import d'achats : date de la facture), sinon le relevé = maintenant
           COALESCE(r.purchase_price_at, now()) AS purchase_price_at,
           -- prix public et taux de remise = faits fournisseur (« Prix de base » Soditelem), rafraîchis à chaque relevé
           r.tarif_public, r.taux_remise,
           -- 20261129_2 : date telle que fournie (NULL si absente) et article à rattacher à l'insertion
           r.purchase_price_at AS purchase_price_at_fourni,
           r.catalog_item_id,
           -- 20261215_1 : faits du tarif fichier (NULL = inchangé)
           r.code_ean, r.code_famille, r.diametre
    FROM jsonb_to_recordset(p_rows) AS r(
      reference text, name text, brand text, gamme text, product_kind text, purchase_price_ht numeric,
      selling_price_ht_defaut numeric, default_tva_rate numeric, unit text, category text, specs jsonb,
      image_url text, image_source_url text, model_key text, purchase_price_at timestamptz,
      tarif_public numeric, taux_remise numeric, catalog_item_id uuid,
      code_ean text, code_famille text, diametre text);

  IF EXISTS (SELECT 1 FROM t_imp WHERE reference IS NULL OR reference = '' OR name IS NULL OR name = '' OR purchase_price_ht IS NULL) THEN
    RAISE EXCEPTION 'row_invalid' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) - count(DISTINCT reference) FROM t_imp) > 0 THEN
    RAISE EXCEPTION 'reference_en_double' USING ERRCODE = '22023';
  END IF;

  UPDATE majordhome.supplier_products p SET
    purchase_price_ht = t.purchase_price_ht,
    purchase_price_at = t.purchase_price_at,
    tarif_public = COALESCE(t.tarif_public, p.tarif_public),
    taux_remise = COALESCE(t.taux_remise, p.taux_remise),
    selling_price_ht = CASE WHEN p.selling_price_ht = 0 AND COALESCE(t.selling_price_ht_defaut, 0) > 0
                            THEN t.selling_price_ht_defaut ELSE p.selling_price_ht END,
    default_tva_rate = COALESCE(t.default_tva_rate, p.default_tva_rate),
    unit = COALESCE(t.unit, p.unit),
    image_url = COALESCE(p.image_url, t.image_url),
    image_source_url = CASE WHEN p.image_url IS NULL THEN COALESCE(t.image_source_url, p.image_source_url) ELSE p.image_source_url END,
    model_key = CASE WHEN p.model_key_source = 'manuel' THEN p.model_key
                     WHEN t.model_key IS NOT NULL THEN t.model_key
                     WHEN p.model_key_source = 'ia' THEN p.model_key
                     ELSE NULL END,
    model_key_source = CASE WHEN p.model_key_source = 'manuel' THEN 'manuel'
                            WHEN t.model_key IS NOT NULL THEN 'cle'
                            WHEN p.model_key_source = 'ia' THEN 'ia'
                            ELSE NULL END,
    -- 20261215_1 : faits du tarif fichier
    code_ean = COALESCE(t.code_ean, p.code_ean),
    code_famille = COALESCE(t.code_famille, p.code_famille),
    diametre = COALESCE(t.diametre, p.diametre),
    specs = (COALESCE(p.specs, '{}'::jsonb) || t.specs
             || jsonb_build_object('canonical', COALESCE(p.specs -> 'canonical', '{}'::jsonb) || COALESCE(t.specs -> 'canonical', '{}'::jsonb))
            ) - 'desactive_par_releve',
    is_active = CASE WHEN p.is_active THEN true
                     WHEN (p.specs ->> 'desactive_par_releve')::boolean IS TRUE THEN true
                     ELSE false END,
    updated_at = now()
  FROM t_imp t
  WHERE p.supplier_id = p_supplier_id AND p.org_id = p_org_id AND p.reference = t.reference;
  GET DIAGNOSTICS v_upd = ROW_COUNT;

  SELECT count(*) INTO v_ign FROM majordhome.supplier_products p JOIN t_imp t ON t.reference = p.reference
  WHERE p.supplier_id = p_supplier_id AND p.org_id = p_org_id AND NOT p.is_active;

  INSERT INTO majordhome.supplier_products
    (supplier_id, org_id, reference, name, category, gamme, brand, purchase_price_ht, purchase_price_at, selling_price_ht,
     default_tva_rate, unit, specs, product_kind, is_active, image_url, image_source_url, model_key, model_key_source,
     tarif_public, taux_remise,
     catalog_item_id, catalog_item_link_source, catalog_item_linked_at,
     code_ean, code_famille, diametre)
  SELECT p_supplier_id, p_org_id, t.reference, t.name, t.category, t.gamme, t.brand, t.purchase_price_ht,
         -- 20261129_2 : prix_sans_date ⇒ la date fournie, NULL comprise
         CASE WHEN v_sans_date THEN t.purchase_price_at_fourni ELSE t.purchase_price_at END,
         COALESCE(t.selling_price_ht_defaut, 0), COALESCE(t.default_tva_rate, 20), COALESCE(t.unit, 'pièce'),
         t.specs, COALESCE(t.product_kind, 'main'), true, t.image_url, t.image_source_url, t.model_key,
         CASE WHEN t.model_key IS NOT NULL THEN 'cle' ELSE NULL END,
         t.tarif_public, COALESCE(t.taux_remise, 0),
         -- 20261129_2 : article fourni par l'appelant, seulement s'il est de la même org, actif et non fusionné
         ci.id, CASE WHEN ci.id IS NOT NULL THEN 'import' END, CASE WHEN ci.id IS NOT NULL THEN now() END,
         -- 20261215_1
         t.code_ean, t.code_famille, t.diametre
  FROM t_imp t
  LEFT JOIN LATERAL (SELECT i.id FROM majordhome.catalog_items i
                      WHERE i.id = t.catalog_item_id AND i.org_id = p_org_id AND i.is_active AND i.merged_into IS NULL) ci ON true
  WHERE NOT EXISTS (SELECT 1 FROM majordhome.supplier_products p
                    WHERE p.supplier_id = p_supplier_id AND p.org_id = p_org_id AND p.reference = t.reference);
  GET DIAGNOSTICS v_ins = ROW_COUNT;

  IF v_desactiver THEN
    UPDATE majordhome.supplier_products p
    SET is_active = false, specs = COALESCE(p.specs, '{}'::jsonb) || '{"desactive_par_releve": true}'::jsonb, updated_at = now()
    WHERE p.supplier_id = p_supplier_id AND p.org_id = p_org_id AND p.is_active
      -- 20261111_2 : un relevé du tarif ne désactive jamais les pièces détachées (écrites par supplier_pieces_upsert)
      AND p.category IS DISTINCT FROM 'piece_detachee'
      AND NOT EXISTS (SELECT 1 FROM t_imp t WHERE t.reference = p.reference);
    GET DIAGNOSTICS v_des = ROW_COUNT;
  END IF;

  SELECT count(*) INTO v_total FROM majordhome.supplier_products p
  WHERE p.supplier_id = p_supplier_id AND p.org_id = p_org_id AND p.is_active;

  -- Articles Majord'home : chaque ligne active sans article en reçoit un (rattachement franc ou création).
  v_art := public.catalog_items_ensure(p_org_id);

  v_res := jsonb_build_object('ok', true, 'at', now(), 'version', p_source_version,
                              'inseres', v_ins, 'mis_a_jour', v_upd - v_ign, 'desactives', v_des,
                              'ignores_inactifs', v_ign, 'total', v_total,
                              'categories_vues', COALESCE(p_meta -> 'categories_vues', '[]'::jsonb),
                              'desactiver_absents', v_desactiver,
                              'articles', v_art);
  -- 20261129_2 : un lot d'import n'est pas un relevé — l'erreur du dernier relevé du fournisseur reste affichée.
  UPDATE majordhome.suppliers SET catalog_sync_at = now(), catalog_sync_result = v_res,
         catalog_sync_error = CASE WHEN v_garder_erreur THEN catalog_sync_error END, updated_at = now()
  WHERE id = p_supplier_id AND org_id = p_org_id;
  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public.supplier_catalog_upsert(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_catalog_upsert(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- 2. Un lot d'un import de tarif fichier.
--    Clés acceptées (liste fermée, règle `src/lib/catalogue/tarifFichier.js::lignePourLot`) : reference, name,
--    brand, gamme, category, purchase_price_ht, selling_price_ht_defaut, tarif_public, taux_remise,
--    default_tva_rate, unit, code_ean, code_famille, diametre. Toute autre clé est ignorée (jamais d'org_id, ni
--    d'article, ni de specs venus de l'écran).
CREATE OR REPLACE FUNCTION public.supplier_tarif_import_lot(p_supplier_id uuid, p_import text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
DECLARE
  v_org uuid;
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT s.org_id INTO v_org FROM majordhome.suppliers s WHERE s.id = p_supplier_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'fournisseur_inconnu' USING ERRCODE = '22023'; END IF;
  PERFORM majordhome.catalog_item_require_edit(v_org, 'create');

  IF p_import IS NULL OR p_import !~ '^tarif-fichier_[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'import_invalide' USING ERRCODE = '22023';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'rows_empty' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) > 500 THEN RAISE EXCEPTION 'lot_trop_grand' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) r
             WHERE NULLIF(r ->> 'category', '') IS NOT NULL
               AND r ->> 'category' <> ALL (ARRAY['poele', 'climatisation', 'chauffage', 'fumisterie', 'batterie',
                                                  'photovoltaique', 'borne_recharge', 'piece_detachee'])) THEN
    RAISE EXCEPTION 'categorie_inconnue' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'reference', NULLIF(btrim(r ->> 'reference'), ''),
           'name', NULLIF(btrim(r ->> 'name'), ''),
           'brand', NULLIF(btrim(r ->> 'brand'), ''),
           'gamme', NULLIF(btrim(r ->> 'gamme'), ''),
           'category', NULLIF(r ->> 'category', ''),
           'purchase_price_ht', (r ->> 'purchase_price_ht')::numeric,
           'selling_price_ht_defaut', (r ->> 'selling_price_ht_defaut')::numeric,
           'tarif_public', (r ->> 'tarif_public')::numeric,
           'taux_remise', (r ->> 'taux_remise')::numeric,
           'default_tva_rate', (r ->> 'default_tva_rate')::numeric,
           'unit', NULLIF(btrim(r ->> 'unit'), ''),
           'code_ean', NULLIF(btrim(r ->> 'code_ean'), ''),
           'code_famille', NULLIF(btrim(r ->> 'code_famille'), ''),
           'diametre', NULLIF(btrim(r ->> 'diametre'), ''),
           'product_kind', 'main',
           'specs', jsonb_build_object('source_version', p_import))))
    INTO v_rows
  FROM jsonb_array_elements(p_rows) r;

  RETURN public.supplier_catalog_upsert(v_org, p_supplier_id, p_import, v_rows,
                                        '{"desactiver_absents": false, "conserver_erreur_releve": true}'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.supplier_tarif_import_lot(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_tarif_import_lot(uuid, text, jsonb) TO authenticated, service_role;
COMMENT ON FUNCTION public.supplier_tarif_import_lot(uuid, text, jsonb) IS
  'Un lot (≤ 500 lignes) d''un import de tarif fichier : droit articles.create, organisation dérivée du fournisseur, liste fermée de clés, écrivain unique sans désactivation (articles créés). 20261215_1.';

-- 3. Fin d'un import : toutes les lignes du fichier doivent être passées, puis les absentes sont désactivées.
CREATE OR REPLACE FUNCTION public.supplier_tarif_import_terminer(p_supplier_id uuid, p_import text, p_nb_references int)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
DECLARE
  v_org uuid;
  v_vues int;
  v_des int := 0;
  v_total int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT s.org_id INTO v_org FROM majordhome.suppliers s WHERE s.id = p_supplier_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'fournisseur_inconnu' USING ERRCODE = '22023'; END IF;
  PERFORM majordhome.catalog_item_require_edit(v_org, 'create');
  IF p_import IS NULL OR p_import !~ '^tarif-fichier_[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'import_invalide' USING ERRCODE = '22023';
  END IF;

  -- Garde positive : rien n'est désactivé tant que la base n'a pas vu exactement les références du fichier.
  SELECT count(DISTINCT p.reference) INTO v_vues FROM majordhome.supplier_products p
  WHERE p.supplier_id = p_supplier_id AND p.org_id = v_org AND p.specs ->> 'source_version' = p_import;
  IF (p_nb_references IS NOT NULL AND p_nb_references > 0 AND v_vues = p_nb_references) IS NOT TRUE THEN
    RAISE EXCEPTION 'import_incomplet' USING ERRCODE = '22023', DETAIL = format('%s sur %s', v_vues, p_nb_references);
  END IF;

  UPDATE majordhome.supplier_products p
  SET is_active = false, specs = COALESCE(p.specs, '{}'::jsonb) || '{"desactive_par_releve": true}'::jsonb, updated_at = now()
  WHERE p.supplier_id = p_supplier_id AND p.org_id = v_org AND p.is_active
    AND (p.specs ->> 'source_version') IS DISTINCT FROM p_import
    -- seulement un ancien import de fichier, ou une ligne sans origine (bouton d'avant le 2026-12-08)
    AND (NOT (COALESCE(p.specs, '{}'::jsonb) ? 'source_version')
         OR starts_with(p.specs ->> 'source_version', 'tarif-fichier_'));
  GET DIAGNOSTICS v_des = ROW_COUNT;

  SELECT count(*) INTO v_total FROM majordhome.supplier_products p
  WHERE p.supplier_id = p_supplier_id AND p.org_id = v_org AND p.is_active;

  RETURN jsonb_build_object('desactives', v_des, 'total', v_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.supplier_tarif_import_terminer(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_tarif_import_terminer(uuid, text, int) TO authenticated, service_role;
COMMENT ON FUNCTION public.supplier_tarif_import_terminer(uuid, text, int) IS
  'Fin d''un import de tarif fichier : vérifie que toutes les références sont passées, puis désactive les lignes absentes issues d''un import de fichier (jamais un relevé, une facture, une offre, un import d''articles). 20261215_1.';
