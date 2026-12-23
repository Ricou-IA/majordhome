-- 20270104_1_devis_saut_page_sous_total.sql
-- Devis : un saut de page et un sous-total peuvent être posés entre deux chapitres (Eric 2026-12-23).
--   page_break_after : le chapitre imprimé suivant commence sur une nouvelle page.
--   subtotal_after   : un sous-total HT s'imprime après ce chapitre, depuis le sous-total précédent.
-- Portées par la ligne section_title, comme hide_prices et kit_label. Présentation seule : aucun montant n'est stocké.
-- Colonnes ajoutées EN FIN des deux vues (CREATE OR REPLACE VIEW n'autorise l'ajout qu'en fin de liste), droits conservés.
-- Gelées après la réponse du client, comme le reste de la ligne. HORS de l'empreinte de l'accord (quote_accord_empreinte,
-- inchangée) : les montants y sont déjà, et l'écran du bureau ne verrait pas pourquoi l'accord serait refusé.
-- À appliquer AVANT le site : l'enregistrement d'un devis écrit ces colonnes.

ALTER TABLE majordhome.quote_lines
  ADD COLUMN IF NOT EXISTS page_break_after boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS subtotal_after boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW public.majordhome_quote_lines WITH (security_invoker = true) AS
  SELECT ql.id, ql.quote_id, ql.sort_order, ql.line_type, ql.supplier_product_id, ql.supplier_id, ql.designation, ql.description,
         ql.reference, ql.quantity, ql.unit, ql.purchase_price_ht, ql.unit_price_ht, ql.tva_rate, ql.total_ht, ql.total_tva,
         ql.total_ttc, ql.created_at, s.name AS supplier_name, ql.catalog_item_id, ql.brand, ql.discount_percent,
         ql.hide_prices, ql.show_specs, ql.caracteristiques, ql.kit_label,
         ql.page_break_after, ql.subtotal_after
  FROM majordhome.quote_lines ql
  LEFT JOIN majordhome.suppliers s ON s.id = ql.supplier_id;

CREATE OR REPLACE VIEW public.majordhome_quote_lines_write WITH (security_invoker = true) AS
  SELECT id, quote_id, sort_order, line_type, supplier_product_id, supplier_id, designation, description, reference, quantity,
         unit, purchase_price_ht, unit_price_ht, tva_rate, total_ht, total_tva, total_ttc, created_at, catalog_item_id, brand,
         discount_percent, hide_prices, show_specs, caracteristiques, kit_label, page_break_after, subtotal_after
  FROM majordhome.quote_lines;

-- Gel après réponse : corps repris de 20261223_1, les deux colonnes en plus.
CREATE OR REPLACE FUNCTION majordhome.quote_lines_contenu_fige() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_quote uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.quote_id ELSE OLD.quote_id END;
BEGIN
  -- Modification d'une ligne : seul son contenu compte (un article fusionné ou un fournisseur retiré la touchent aussi).
  IF TG_OP = 'UPDATE' AND NEW.quote_id = OLD.quote_id
     AND (NEW.sort_order, NEW.line_type, NEW.designation, NEW.description, NEW.reference, NEW.quantity, NEW.unit,
          NEW.unit_price_ht, NEW.tva_rate, NEW.discount_percent, NEW.total_ht, NEW.total_tva, NEW.total_ttc,
          NEW.hide_prices, NEW.show_specs, NEW.caracteristiques, NEW.kit_label,
          NEW.page_break_after, NEW.subtotal_after)
         IS NOT DISTINCT FROM
         (OLD.sort_order, OLD.line_type, OLD.designation, OLD.description, OLD.reference, OLD.quantity, OLD.unit,
          OLD.unit_price_ht, OLD.tva_rate, OLD.discount_percent, OLD.total_ht, OLD.total_tva, OLD.total_ttc,
          OLD.hide_prices, OLD.show_specs, OLD.caracteristiques, OLD.kit_label,
          OLD.page_break_after, OLD.subtotal_after) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.quote_accords a WHERE a.quote_id = v_quote AND a.reponse IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND NEW.quote_id <> OLD.quote_id
         AND EXISTS (SELECT 1 FROM majordhome.quote_accords a WHERE a.quote_id = NEW.quote_id AND a.reponse IS NOT NULL)) THEN
    RAISE EXCEPTION 'devis_avec_reponse' USING HINT = 'Ce devis porte la réponse du client : ses lignes ne se modifient plus.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION majordhome.quote_lines_contenu_fige() FROM PUBLIC, anon, authenticated;

-- Contrôle : la fonction du gel reste fermée.
DO $$
BEGIN
  IF has_function_privilege('anon', 'majordhome.quote_lines_contenu_fige()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.quote_lines_contenu_fige()', 'EXECUTE') THEN
    RAISE EXCEPTION 'droits inattendus sur quote_lines_contenu_fige';
  END IF;
END;
$$;
