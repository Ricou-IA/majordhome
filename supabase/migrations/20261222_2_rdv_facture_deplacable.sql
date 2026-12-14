-- 20261222_2_rdv_facture_deplacable.sql
-- ============================================================================
-- Un RDV facturé se déplace (Eric 2026-12-14 : une pose facturée d'avance doit
-- pouvoir se décaler). Le verrou de 20261219_1 ne retient plus que l'annulation
-- et la suppression ; date, heure et durée redeviennent libres. Pendant en base
-- de `refusRdvFacture` (src/lib/deplacementRdv.js). Le verrou des chantiers
-- facturés (pas de retour en amont) ne change pas.
-- Essai : scripts/chantiers/essai-20261219-verrou-facture.sql. Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION majordhome.appointments_verrou_facture()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public, pg_temp
AS $$
BEGIN
  -- Fonctions du serveur : non retenues (elles tournent sous le rôle de leur propriétaire).
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  -- Seule une annulation (ou une absence) est en cause à la modification.
  IF TG_OP = 'UPDATE'
     AND NOT (NEW.status IN ('cancelled', 'no_show') AND NEW.status IS DISTINCT FROM OLD.status) THEN
    RETURN NEW;
  END IF;

  IF majordhome.appointment_est_facture(OLD.intervention_id, OLD.appointment_type, OLD.chantier_id) THEN
    RAISE EXCEPTION 'rdv_facture'
      USING ERRCODE = 'P0001',
            DETAIL = 'Un RDV facturé ne s''annule ni ne se supprime.';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.appointments_verrou_facture() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_appointments_verrou_facture ON majordhome.appointments;
CREATE TRIGGER trg_appointments_verrou_facture
  BEFORE DELETE OR UPDATE OF status
  ON majordhome.appointments
  FOR EACH ROW EXECUTE FUNCTION majordhome.appointments_verrou_facture();

-- ---------------------------------------------------------------------------
-- NETTOYAGE (retour arrière) : rejouer la section 3 de 20261219_1_verrou_facture.sql.
-- ---------------------------------------------------------------------------
