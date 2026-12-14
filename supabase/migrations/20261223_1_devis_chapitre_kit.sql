-- 20261223_1_devis_chapitre_kit.sql
-- Devis : un chapitre peut s'afficher au client « sous forme de kit » (Eric 2026-12-14). Le document (PDF, page d'accord,
-- Pennylane) ne montre alors qu'UNE ligne au libellé du kit, quantité 1, au total du chapitre ; les lignes d'articles
-- restent dans Arpet (elles serviront au bon de commande fournisseur).
--   kit_label : porté par la ligne section_title, comme hide_prices. NULL = chapitre détaillé ; rempli = kit, sous ce libellé.
-- Colonne ajoutée EN FIN des deux vues (CREATE OR REPLACE VIEW n'autorise l'ajout qu'en fin de liste), droits conservés.
-- C'est du contenu lu par le client : il entre dans le gel après réponse et dans l'empreinte de l'accord en ligne.

-- Empreintes des devis envoyés avant la migration, pour vérifier à la fin qu'elles n'ont pas bougé.
CREATE TEMP TABLE _empreintes_avant ON COMMIT DROP AS
  SELECT a.quote_id, majordhome.quote_accord_empreinte(a.quote_id) AS empreinte
  FROM majordhome.quote_accords a;

ALTER TABLE majordhome.quote_lines
  ADD COLUMN IF NOT EXISTS kit_label text;

CREATE OR REPLACE VIEW public.majordhome_quote_lines WITH (security_invoker = true) AS
  SELECT ql.id, ql.quote_id, ql.sort_order, ql.line_type, ql.supplier_product_id, ql.supplier_id, ql.designation, ql.description,
         ql.reference, ql.quantity, ql.unit, ql.purchase_price_ht, ql.unit_price_ht, ql.tva_rate, ql.total_ht, ql.total_tva,
         ql.total_ttc, ql.created_at, s.name AS supplier_name, ql.catalog_item_id, ql.brand, ql.discount_percent,
         ql.hide_prices, ql.show_specs, ql.caracteristiques, ql.kit_label
  FROM majordhome.quote_lines ql
  LEFT JOIN majordhome.suppliers s ON s.id = ql.supplier_id;

CREATE OR REPLACE VIEW public.majordhome_quote_lines_write WITH (security_invoker = true) AS
  SELECT id, quote_id, sort_order, line_type, supplier_product_id, supplier_id, designation, description, reference, quantity,
         unit, purchase_price_ht, unit_price_ht, tva_rate, total_ht, total_tva, total_ttc, created_at, catalog_item_id, brand,
         discount_percent, hide_prices, show_specs, caracteristiques, kit_label
  FROM majordhome.quote_lines;

-- Gel après réponse : kit_label fait partie du contenu d'une ligne (corps repris de 20261216_3, une colonne en plus).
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
          NEW.hide_prices, NEW.show_specs, NEW.caracteristiques, NEW.kit_label)
         IS NOT DISTINCT FROM
         (OLD.sort_order, OLD.line_type, OLD.designation, OLD.description, OLD.reference, OLD.quantity, OLD.unit,
          OLD.unit_price_ht, OLD.tva_rate, OLD.discount_percent, OLD.total_ht, OLD.total_tva, OLD.total_ttc,
          OLD.hide_prices, OLD.show_specs, OLD.caracteristiques, OLD.kit_label) THEN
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

-- Empreinte de l'accord : kit_label en DERNIER et SANS COALESCE. concat_ws ignore un argument NULL : une ligne sans kit
-- garde exactement l'empreinte d'avant, donc un devis déjà envoyé et pas encore répondu n'est pas refusé « devis_modifie ».
CREATE OR REPLACE FUNCTION majordhome.quote_accord_empreinte(p_quote_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT md5(
    (SELECT concat_ws(chr(31), COALESCE(q.subject, ''), COALESCE(q.validity_date::text, ''), COALESCE(q.commentaire, ''),
                      COALESCE(q.conditions, ''), COALESCE(q.global_discount_percent, 0)::text, COALESCE(q.total_ttc, 0)::text)
       FROM majordhome.quotes q WHERE q.id = p_quote_id)
    || chr(30) ||
    COALESCE((SELECT string_agg(concat_ws(chr(31), l.sort_order::text, l.line_type, l.designation, COALESCE(l.description, ''),
                                          COALESCE(l.reference, ''), l.quantity::text, l.unit, l.unit_price_ht::text, l.tva_rate::text,
                                          l.discount_percent::text, l.hide_prices::text, l.show_specs::text,
                                          array_to_string(l.caracteristiques, chr(29)), l.kit_label),
                                chr(30) ORDER BY l.sort_order, l.line_type, l.designation, l.quantity, l.unit_price_ht)
                FROM majordhome.quote_lines l WHERE l.quote_id = p_quote_id), ''));
$$;
REVOKE ALL ON FUNCTION majordhome.quote_accord_empreinte(uuid) FROM PUBLIC, anon, authenticated;

-- Contrôle : l'empreinte d'aucun devis déjà envoyé n'a bougé, et les fonctions restent fermées.
DO $$
DECLARE
  v_ecarts int;
BEGIN
  SELECT count(*) INTO v_ecarts FROM _empreintes_avant e
   WHERE majordhome.quote_accord_empreinte(e.quote_id) IS DISTINCT FROM e.empreinte;
  IF v_ecarts > 0 THEN
    RAISE EXCEPTION 'empreinte modifiée pour % devis déjà envoyé(s)', v_ecarts;
  END IF;
  IF has_function_privilege('anon', 'majordhome.quote_accord_empreinte(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.quote_accord_empreinte(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'majordhome.quote_lines_contenu_fige()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.quote_lines_contenu_fige()', 'EXECUTE') THEN
    RAISE EXCEPTION 'droits inattendus sur les fonctions du devis';
  END IF;
END;
$$;
