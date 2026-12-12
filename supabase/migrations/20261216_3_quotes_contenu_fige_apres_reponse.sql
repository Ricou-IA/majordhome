-- 20261216_3_quotes_contenu_fige_apres_reponse.sql
-- Recette du 2026-12-12 : un devis accepté en ligne à 50 € a pu être modifié 45 secondes plus tard (60 €) depuis
-- une fenêtre de saisie restée ouverte ; la fiche affichait alors « Accepté · 60 € », comme si le client avait
-- accepté la version modifiée. La preuve (photo, PDF, empreinte) n'était pas touchée, mais le devis ne disait
-- plus ce qui avait été accepté.
--
-- Dès qu'un devis porte une réponse (accord ou refus, en ligne ou noté par le bureau), son CONTENU est figé en
-- base : l'en-tête que lit le client (objet, validité, commentaire, conditions, remise, totaux) et ses lignes
-- (ajout, suppression, contenu d'une ligne). Tout le reste bouge encore : statut, suivi Pennylane, notes internes,
-- rattachements (client, lead, article ou fournisseur d'une ligne). Corriger un devis répondu = en créer un autre.
-- Refus : `devis_avec_reponse` (même code que la suppression d'un devis répondu).

CREATE FUNCTION majordhome.quotes_contenu_fige() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF (NEW.subject, NEW.validity_days, NEW.validity_date, NEW.commentaire, NEW.conditions, NEW.global_discount_percent,
      NEW.total_ht, NEW.total_tva, NEW.total_ttc)
     IS DISTINCT FROM
     (OLD.subject, OLD.validity_days, OLD.validity_date, OLD.commentaire, OLD.conditions, OLD.global_discount_percent,
      OLD.total_ht, OLD.total_tva, OLD.total_ttc)
     AND EXISTS (SELECT 1 FROM majordhome.quote_accords a WHERE a.quote_id = OLD.id AND a.reponse IS NOT NULL) THEN
    RAISE EXCEPTION 'devis_avec_reponse' USING HINT = 'Ce devis porte la réponse du client : son contenu ne se modifie plus.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION majordhome.quotes_contenu_fige() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER quotes_contenu_fige
  BEFORE UPDATE ON majordhome.quotes
  FOR EACH ROW EXECUTE FUNCTION majordhome.quotes_contenu_fige();

CREATE FUNCTION majordhome.quote_lines_contenu_fige() RETURNS trigger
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
          NEW.hide_prices, NEW.show_specs, NEW.caracteristiques)
         IS NOT DISTINCT FROM
         (OLD.sort_order, OLD.line_type, OLD.designation, OLD.description, OLD.reference, OLD.quantity, OLD.unit,
          OLD.unit_price_ht, OLD.tva_rate, OLD.discount_percent, OLD.total_ht, OLD.total_tva, OLD.total_ttc,
          OLD.hide_prices, OLD.show_specs, OLD.caracteristiques) THEN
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

CREATE TRIGGER quote_lines_contenu_fige
  BEFORE INSERT OR UPDATE OR DELETE ON majordhome.quote_lines
  FOR EACH ROW EXECUTE FUNCTION majordhome.quote_lines_contenu_fige();
