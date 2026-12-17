-- ============================================================================
-- 20261227_1 — Un import ne crée que les articles de ses propres lignes
-- ============================================================================
-- Constat (Cimaj, 2026-12-17) : l'import Excel du fournisseur CONTURA échoue en « statement timeout » même avec
-- UNE ligne. `supplier_catalog_upsert` terminait par `catalog_items_ensure(org)`, qui traite toutes les lignes sans
-- article de l'organisation : 17 456 lignes SODICO, écrites le 2026-12-15 sans article par un téléphone resté sur
-- l'ancienne version de l'application. À 3,4 ms la ligne, environ une minute, contre 8 s permises ; tout est annulé,
-- et l'import suivant recommence au même point, quel que soit le fournisseur.
--
-- 1. `catalog_items_ensure` : deux paramètres facultatifs, `p_supplier_id` et `p_references`. Sans eux, inchangée.
-- 2. `supplier_catalog_upsert` : articles des seules lignes du lot ; un relevé complet rattrape en plus, au reste de
--    l'organisation, 200 lignes au plus par appel.
-- Aucune donnée modifiée : les lignes SODICO se rattrapent à part.
-- ============================================================================

SET lock_timeout = '3s';

-- Signature élargie : l'ancienne est retirée, sinon `catalog_items_ensure(org)` serait ambigu.
DROP FUNCTION public.catalog_items_ensure(uuid, integer);

-- 1. Définition de production (= 20261129_4) ; changement marqué « 20261227_1 ».
CREATE OR REPLACE FUNCTION public.catalog_items_ensure(p_org_id uuid, p_limit integer DEFAULT NULL::integer,
                                                       p_supplier_id uuid DEFAULT NULL::uuid, p_references text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
DECLARE
  v_crees int := 0;
  v_ratt int := 0;
  r record;
  v_item uuid;
  v_src text;
  v_n int;
  v_ean boolean;
  v_ean_r text;     -- EAN valide de la ligne (8 à 14 chiffres), sinon NULL
  v_cle_r boolean;  -- la ligne porte marque + model_key
  v_ids uuid[];     -- articles qui portent une clé de la ligne
  v_ids_ean uuid[]; -- … dont par l'EAN
BEGIN
  IF p_org_id IS NULL THEN RAISE EXCEPTION 'org_required' USING ERRCODE = '22023'; END IF;

  -- Recadrage d'Eric (spec § 9) : une ligne sans prix d'achat ou offerte dans un pack n'a rien à faire dans la base devis.
  FOR r IN SELECT p.* FROM majordhome.supplier_products p
           WHERE p.org_id = p_org_id AND p.is_active AND p.catalog_item_id IS NULL
             AND COALESCE(p.purchase_price_ht, 0) > 0
             AND (p.specs -> 'canonical' ->> 'offert_dans_pack')::boolean IS NOT TRUE
             -- 20261227_1 : périmètre facultatif, les seules lignes que l'appelant vient d'écrire
             AND (p_supplier_id IS NULL OR p.supplier_id = p_supplier_id)
             AND (p_references IS NULL OR p.reference = ANY (p_references))
           ORDER BY p.created_at, p.id
           LIMIT COALESCE(p_limit, 2147483647)
  LOOP
    v_item := NULL; v_src := NULL;
    -- un EAN fait de zéros (« 00000000 ») ne désigne aucun produit : écarté comme un EAN invalide
    v_ean_r := CASE WHEN r.code_ean ~ '^[0-9]{8,14}$' AND r.code_ean !~ '^0+$' THEN r.code_ean END;
    v_cle_r := r.model_key IS NOT NULL AND r.brand IS NOT NULL;

    -- (1) une autre ligne du même fournisseur et même référence (doublon legacy) est déjà rattachée : même article
    SELECT q.catalog_item_id INTO v_item FROM majordhome.supplier_products q
    WHERE q.supplier_id = r.supplier_id AND q.reference = r.reference AND q.id <> r.id AND q.catalog_item_id IS NOT NULL
    ORDER BY q.created_at LIMIT 1;
    IF v_item IS NOT NULL THEN v_src := 'auto'; END IF;

    -- (2) rattachement franc : même marque + modèle, ou même EAN, portés par l'article ou par une de ses lignes
    --     actives ; un seul article candidat ; aucune ligne ACTIVE de ce fournisseur ; même nature ; prix plausible
    --     (rapport ≤ 2 avec la meilleure offre active de l'article, ou, s'il n'en a pas, achat ≤ prix de vente
    --     quand celui-ci est renseigné).
    --     En deux temps : (2a) les articles qui portent la clé, une branche par clé et par origine, chacune sur son
    --     index ; (2b) les contrôles, sur ces seuls articles. D'un seul tenant, le planificateur partait de tous les
    --     articles de l'organisation dès que ses statistiques la croyaient vide (organisation nouvelle, gros premier
    --     relevé) : 2,7 ms par ligne au lieu de 0,7 mesurés sur le harnais (2 000 lignes : 5,5 s contre 1,4 s).
    IF v_item IS NULL AND (v_cle_r OR v_ean_r IS NOT NULL) THEN
      SELECT array_agg(DISTINCT x.item), array_agg(DISTINCT x.item) FILTER (WHERE x.par_ean)
        INTO v_ids, v_ids_ean
      FROM (
        SELECT i2.id AS item, false AS par_ean FROM majordhome.catalog_items i2
         WHERE v_cle_r AND i2.org_id = p_org_id AND lower(i2.brand) = lower(r.brand) AND i2.model_key = r.model_key
           AND i2.is_active AND i2.merged_into IS NULL
        UNION ALL
        SELECT i2.id, true FROM majordhome.catalog_items i2
         WHERE v_ean_r IS NOT NULL AND i2.org_id = p_org_id AND i2.code_ean = v_ean_r
           AND i2.is_active AND i2.merged_into IS NULL
        UNION ALL
        SELECT q.catalog_item_id, false FROM majordhome.supplier_products q
          JOIN majordhome.suppliers s ON s.id = q.supplier_id AND s.is_active
          JOIN majordhome.catalog_items ci ON ci.id = q.catalog_item_id AND ci.is_active AND ci.merged_into IS NULL
         WHERE v_cle_r AND q.org_id = p_org_id AND lower(q.brand) = lower(r.brand) AND q.model_key = r.model_key
           AND q.is_active AND q.catalog_item_id IS NOT NULL
        UNION ALL
        SELECT q.catalog_item_id, true FROM majordhome.supplier_products q
          JOIN majordhome.suppliers s ON s.id = q.supplier_id AND s.is_active
          JOIN majordhome.catalog_items ci ON ci.id = q.catalog_item_id AND ci.is_active AND ci.merged_into IS NULL
         WHERE v_ean_r IS NOT NULL AND q.org_id = p_org_id AND q.code_ean = v_ean_r
           AND q.is_active AND q.catalog_item_id IS NOT NULL
      ) x;

      -- plus de 10 articles VIVANTS (actifs, non absorbés) portent la clé, par eux-mêmes ou par une ligne active d'un
      -- fournisseur actif : elle ne distingue rien (même seuil, sur le même ensemble, que les propositions) ⇒ ambigu,
      -- création. Les quatre branches de 2a ne retiennent que des articles vivants (revue 2).
      IF v_ids IS NOT NULL AND cardinality(v_ids) <= 10 THEN
        SELECT count(*), (array_agg(i.id))[1], bool_or(i.id = ANY (COALESCE(v_ids_ean, '{}'::uuid[])))
          INTO v_n, v_item, v_ean
        FROM majordhome.catalog_items i
        JOIN LATERAL (SELECT min(q.purchase_price_ht) AS prix FROM majordhome.supplier_products q
                      WHERE q.catalog_item_id = i.id AND q.is_active AND q.purchase_price_ht > 0) m ON true
        WHERE i.id = ANY (v_ids)
          AND i.org_id = p_org_id AND i.is_active AND i.merged_into IS NULL
          AND i.product_kind = COALESCE(r.product_kind, 'main')
          -- la ligne posée par un import de fichier, que nul relevé n'a encore reprise (source_version de l'import),
          -- ne compte pas : un relevé PARTIEL (factures, offre, prix publics) du même fournisseur sous une autre
          -- référence doit retrouver l'article importé, pas en créer un second (revue finale)
          AND NOT EXISTS (SELECT 1 FROM majordhome.supplier_products q
                          WHERE q.catalog_item_id = i.id AND q.supplier_id = r.supplier_id AND q.is_active
                            AND (q.catalog_item_link_source = 'import'
                                 AND starts_with(q.specs ->> 'source_version', 'import-articles_')) IS NOT TRUE)
          AND CASE WHEN m.prix IS NOT NULL
                   THEN greatest(r.purchase_price_ht, m.prix) <= 2 * least(r.purchase_price_ht, m.prix)
                   ELSE COALESCE(i.selling_price_ht, 0) <= 0 OR r.purchase_price_ht <= i.selling_price_ht
              END;
        IF v_n = 1 THEN v_src := CASE WHEN v_ean THEN 'ean' ELSE 'cle' END; ELSE v_item := NULL; END IF;
      END IF;
    END IF;

    -- (3) sinon : création (copie des champs humains et des specs canoniques de la ligne)
    IF v_item IS NULL THEN
      INSERT INTO majordhome.catalog_items
        (org_id, name, brand, model_key, code_ean, category, gamme, product_kind, unit, default_tva_rate, selling_price_ht,
         description, image_url, specs, source_product_id, origin)
      VALUES
        (p_org_id, r.name, r.brand, r.model_key, v_ean_r, r.category, r.gamme, COALESCE(r.product_kind, 'main'),
         COALESCE(r.unit, 'pièce'), COALESCE(r.default_tva_rate, 20), COALESCE(r.selling_price_ht, 0), r.description, r.image_url,
         jsonb_build_object('canonical', COALESCE(r.specs -> 'canonical', '{}'::jsonb)), r.id, 'auto')
      RETURNING id INTO v_item;
      v_src := 'auto';
      v_crees := v_crees + 1;
    ELSE
      v_ratt := v_ratt + 1;
    END IF;

    UPDATE majordhome.supplier_products
    SET catalog_item_id = v_item, catalog_item_link_source = v_src, catalog_item_linked_at = now()
    WHERE id = r.id;
  END LOOP;

  RETURN jsonb_build_object('crees', v_crees, 'rattaches', v_ratt);
END;
$function$;

REVOKE ALL ON FUNCTION public.catalog_items_ensure(uuid, integer, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_items_ensure(uuid, integer, uuid, text[]) TO service_role;

-- 2. Définition de production (= 20261215_1) ; changements marqués « 20261227_1 ».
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
  v_reste jsonb;  -- 20261227_1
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

  -- Articles Majord'home : chaque ligne active écrite par CET appel en reçoit un (rattachement franc ou création).
  -- 20261227_1 : jamais les lignes en attente d'un autre fournisseur, dont le nombre ferait dépasser les 8 s.
  v_art := public.catalog_items_ensure(p_org_id, NULL, p_supplier_id, (SELECT array_agg(reference) FROM t_imp));
  -- Relevé complet (aucun utilisateur n'attend un lot) : rattrapage plafonné du reste de l'organisation, par exemple
  -- une ligne à 0 € dont le prix a été saisi à la main.
  IF v_desactiver THEN
    v_reste := public.catalog_items_ensure(p_org_id, 200);
    v_art := jsonb_build_object('crees', (v_art ->> 'crees')::int + (v_reste ->> 'crees')::int,
                                'rattaches', (v_art ->> 'rattaches')::int + (v_reste ->> 'rattaches')::int);
  END IF;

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
