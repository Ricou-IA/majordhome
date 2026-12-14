-- marques-fumisterie-lot.sql — pose la marque des articles de fumisterie de Mayer Énergie (accord d'Eric, 2026-12-15).
-- Les tarifs DINAK et MODINOX / ALTEMA ont été importés sans marque : le filtre « Marque » de la bibliothèque du devis
-- était vide (0 marque pour 20 151 articles). Marque = DINAK pour le fournisseur DINAK, ALTEMA pour MODINOX / ALTEMA.
-- UN LOT par exécution (3 000 lignes fournisseur et leurs articles) : rejouer jusqu'à ce que la mesure rende 0, pour ne
-- pas tenir une longue transaction sur une base partagée. Ne touche que les marques VIDES (une marque saisie est gardée)
-- et que l'organisation de Mayer : une autre entreprise porte aussi un fournisseur DINAK, elle n'est pas concernée ici.
--   node scripts/fumisterie/apply-sql.mjs --env .env.local --ref ejqqqwudmizqisdkxohw scripts/catalogue/marques-fumisterie-lot.sql
-- Mesure du reste :
--   select count(*) from majordhome.supplier_products p join majordhome.suppliers s on s.id = p.supplier_id
--    where s.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' and s.name in ('DINAK', 'MODINOX / ALTEMA')
--      and p.category = 'fumisterie' and p.brand is null;

-- 1. Lignes fournisseur du lot (le déclencheur d'instruction recalcule le texte de recherche de leurs articles).
UPDATE majordhome.supplier_products sp
   SET brand = CASE s.name WHEN 'DINAK' THEN 'DINAK' ELSE 'ALTEMA' END
  FROM majordhome.suppliers s
 WHERE s.id = sp.supplier_id
   AND sp.id IN (
     SELECT p.id
       FROM majordhome.supplier_products p
       JOIN majordhome.suppliers f ON f.id = p.supplier_id
      WHERE f.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'
        AND f.name IN ('DINAK', 'MODINOX / ALTEMA')
        AND p.category = 'fumisterie'
        AND p.brand IS NULL
      LIMIT 3000
   );

-- 2. Articles sans marque dont une ligne fournisseur vient de recevoir la sienne.
UPDATE majordhome.catalog_items ci
   SET brand = l.brand
  FROM (
    SELECT DISTINCT ON (p.catalog_item_id) p.catalog_item_id, p.brand
      FROM majordhome.supplier_products p
      JOIN majordhome.suppliers f ON f.id = p.supplier_id
     WHERE f.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'
       AND f.name IN ('DINAK', 'MODINOX / ALTEMA')
       AND p.category = 'fumisterie'
       AND p.brand IN ('DINAK', 'ALTEMA')
       AND p.catalog_item_id IS NOT NULL
     ORDER BY p.catalog_item_id, p.brand
  ) l
 WHERE ci.id = l.catalog_item_id
   AND ci.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'
   AND ci.category = 'fumisterie'
   AND ci.brand IS NULL;
