-- 20261224_1_catalog_items_filtres_diametre.sql
-- Bibliothèque du devis (retour d'Eric 2026-12-15 : « la recherche n'est pas optimum, la marque n'est pas visible »).
--   1. public.catalog_items_valeurs : valeurs distinctes d'un filtre (marque, gamme, diamètre) calculées en base. Le front
--      lisait les lignes puis dédoublonnait : PostgREST plafonne à 1 000 lignes sans le dire, la fumisterie en a 20 151,
--      la liste des gammes en montrait 20 sur 828.
--   2. Vue liste : colonne `diametre` EN FIN (CREATE OR REPLACE VIEW n'autorise l'ajout qu'en fin de liste), lue sur les
--      lignes fournisseur actives de l'article, pour filtrer la bibliothèque par diamètre.
-- Lecture seule, SECURITY INVOKER : la RLS de catalog_items et de supplier_products s'applique à l'appelant, p_org_id ne
-- fait que restreindre (un org_id d'une autre entreprise rend une liste vide).

CREATE OR REPLACE FUNCTION public.catalog_items_valeurs(
  p_org_id uuid,
  p_champ text,
  p_categories text[] DEFAULT NULL,
  p_brand text DEFAULT NULL,
  p_gamme text DEFAULT NULL
) RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = majordhome, public
AS $$
  SELECT COALESCE(array_agg(t.v ORDER BY t.v), ARRAY[]::text[])
  FROM (
    SELECT DISTINCT CASE p_champ WHEN 'brand' THEN i.brand WHEN 'gamme' THEN i.gamme WHEN 'diametre' THEN d.diametre END AS v
    FROM majordhome.catalog_items i
    LEFT JOIN LATERAL (
      SELECT p.diametre
        FROM majordhome.supplier_products p
        JOIN majordhome.suppliers s ON s.id = p.supplier_id
       WHERE p_champ = 'diametre' AND p.catalog_item_id = i.id AND p.is_active AND s.is_active
    ) d ON true
    WHERE i.org_id = p_org_id
      AND i.is_active
      AND i.merged_into IS NULL
      AND (p_categories IS NULL OR cardinality(p_categories) = 0 OR i.category = ANY (p_categories))
      -- la marque choisie resserre les gammes et les diamètres ; la gamme choisie resserre les diamètres
      AND (p_brand IS NULL OR p_champ = 'brand' OR i.brand = p_brand)
      AND (p_gamme IS NULL OR p_champ <> 'diametre' OR i.gamme = p_gamme)
  ) t
  WHERE t.v IS NOT NULL AND btrim(t.v) <> '';
$$;

REVOKE ALL ON FUNCTION public.catalog_items_valeurs(uuid, text, text[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.catalog_items_valeurs(uuid, text, text[], text, text) TO authenticated, service_role;

CREATE OR REPLACE VIEW public.majordhome_catalog_items_list WITH (security_invoker = true) AS
 SELECT i.id,
    i.org_id,
    i.name,
    i.brand,
    i.model_key,
    i.code_ean,
    i.category,
    i.gamme,
    i.product_kind,
    i.unit,
    i.default_tva_rate,
    i.selling_price_ht,
    i.description,
    i.image_url,
    i.specs,
    i.is_active,
    i.source_product_id,
    i.origin,
    i.merged_into,
    i.created_at,
    i.updated_at,
    (COALESCE(o.offres_actives, (0)::bigint))::integer AS offres_actives,
    (COALESCE(o.offres_total, (0)::bigint))::integer AS offres_total,
    o.meilleur_prix_achat,
    COALESCE(o.fournisseurs, ARRAY[]::text[]) AS fournisseurs,
    o.prix_le_plus_recent,
    i.recherche,
    i.code,
    o.diametre
   FROM majordhome.catalog_items i
     LEFT JOIN LATERAL (
       SELECT count(*) FILTER (WHERE (p.is_active AND s.is_active)) AS offres_actives,
              count(*) AS offres_total,
              min(p.purchase_price_ht) FILTER (WHERE (p.is_active AND s.is_active AND (p.purchase_price_ht > (0)::numeric))) AS meilleur_prix_achat,
              array_agg(DISTINCT s.name) FILTER (WHERE (p.is_active AND s.is_active)) AS fournisseurs,
              max(p.purchase_price_at) FILTER (WHERE (p.is_active AND s.is_active)) AS prix_le_plus_recent,
              min(p.diametre) FILTER (WHERE (p.is_active AND s.is_active)) AS diametre
         FROM majordhome.supplier_products p
         JOIN majordhome.suppliers s ON s.id = p.supplier_id
        WHERE p.catalog_item_id = i.id
     ) o ON true;

REVOKE ALL ON public.majordhome_catalog_items_list FROM PUBLIC, anon;

-- Contrôle : la migration s'annule si un droit inattendu reste ou si la vue a perdu security_invoker.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.catalog_items_valeurs(uuid, text, text[], text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'catalog_items_valeurs exécutable par anon';
  END IF;
  IF has_table_privilege('anon', 'public.majordhome_catalog_items_list', 'SELECT') THEN
    RAISE EXCEPTION 'anon lit la liste des articles';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND c.relname = 'majordhome_catalog_items_list'
                    AND c.reloptions::text LIKE '%security_invoker=true%') THEN
    RAISE EXCEPTION 'security_invoker perdu sur majordhome_catalog_items_list';
  END IF;
END $$;
