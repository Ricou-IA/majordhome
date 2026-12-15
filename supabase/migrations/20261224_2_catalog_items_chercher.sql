-- 20261224_2_catalog_items_chercher.sql
-- Recherche d'articles CLASSÉE (retour d'Eric 2026-12-15 : « la recherche n'est pas optimum »). La liste lue par PostgREST
-- ne sait trier que par une colonne : une recherche sortait par ordre alphabétique, le bon article noyé dans la page.
-- public.catalog_items_chercher applique les mêmes filtres que la liste (vue majordhome_catalog_items_list) et classe :
--   référence interne égale à un mot            +20
--   mot en tête du libellé                      +8
--   mot dans le libellé                         +4   (sinon +1 : marque, gamme, référence fournisseur…)
--   mot entier (« 150 » et non « 1500 »)        +4
-- puis par libellé. `recherche` commence par le libellé normalisé (catalog_item_texte) : la position du mot dit s'il
-- est dans le libellé. Les mots arrivent normalisés par le front (sans accents, minuscules, « 1,5 » → « 1_5 » :
-- le « _ » reste un joker de LIKE, comme dans la lecture par PostgREST).
-- Un article sans texte de recherche (NULL) ne répond à aucun mot, comme dans la lecture par PostgREST.
-- Lecture seule, SECURITY INVOKER : la RLS s'applique à l'appelant à travers la vue (security_invoker).

CREATE OR REPLACE FUNCTION public.catalog_items_chercher(
  p_org_id uuid,
  p_mots text[],
  p_categories text[] DEFAULT NULL,
  p_natures text[] DEFAULT NULL,
  p_brand text DEFAULT NULL,
  p_gamme text DEFAULT NULL,
  p_diametre text DEFAULT NULL,
  p_proposable boolean DEFAULT false,
  p_sans_pieces boolean DEFAULT false,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = majordhome, public
AS $$
  WITH mots AS (
    SELECT DISTINCT m FROM unnest(COALESCE(p_mots, ARRAY[]::text[])) WITH ORDINALITY AS u(m, rang)
     WHERE btrim(m) <> '' AND rang <= 8
  ),
  trouves AS (
    SELECT l.*,
           COALESCE((
             SELECT sum(
               CASE WHEN lower(COALESCE(l.code, '')) = mots.m THEN 20 ELSE 0 END
               + CASE WHEN strpos(COALESCE(l.recherche, ''), mots.m) = 1 THEN 8 ELSE 0 END
               + CASE WHEN strpos(COALESCE(l.recherche, ''), mots.m) BETWEEN 1 AND length(l.name) THEN 4 ELSE 1 END
               + CASE WHEN strpos(' ' || COALESCE(l.recherche, '') || ' ', ' ' || mots.m || ' ') > 0 THEN 4 ELSE 0 END
             ) FROM mots), 0) AS score
      FROM public.majordhome_catalog_items_list l
     WHERE l.org_id = p_org_id
       AND l.is_active
       AND l.merged_into IS NULL
       AND (p_proposable IS NOT TRUE OR l.offres_actives > 0 OR l.offres_total = 0)
       AND (p_natures IS NULL OR cardinality(p_natures) = 0 OR l.product_kind = ANY (p_natures))
       AND CASE
             WHEN cardinality(COALESCE(p_categories, ARRAY[]::text[])) > 0 THEN l.category = ANY (p_categories)
             WHEN p_sans_pieces THEN l.category IS NULL OR l.category <> 'piece_detachee'
             ELSE true
           END
       AND (p_brand IS NULL OR l.brand = p_brand)
       AND (p_gamme IS NULL OR l.gamme = p_gamme)
       AND (p_diametre IS NULL OR l.diametre = p_diametre)
       AND NOT EXISTS (SELECT 1 FROM mots WHERE COALESCE(l.recherche, '') NOT LIKE '%' || mots.m || '%')
  ),
  page AS (
    SELECT * FROM trouves ORDER BY score DESC, name, id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM trouves),
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(page) - 'score' ORDER BY page.score DESC, page.name, page.id) FROM page), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.catalog_items_chercher(uuid, text[], text[], text[], text, text, text, boolean, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.catalog_items_chercher(uuid, text[], text[], text[], text, text, text, boolean, boolean, integer, integer) TO authenticated, service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.catalog_items_chercher(uuid, text[], text[], text[], text, text, text, boolean, boolean, integer, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'catalog_items_chercher exécutable par anon';
  END IF;
END $$;
