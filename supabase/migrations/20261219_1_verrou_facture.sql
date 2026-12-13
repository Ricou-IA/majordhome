-- 20261219_1_verrou_facture.sql
-- ============================================================================
-- Rien de facturé ne bouge (Eric 2026-12-13, MOROY : chantier facturé remis en
-- « À planifier » depuis la fiche). Pendant en base des gardes de l'application
-- (`refusReculFacture` de src/lib/installOrder.js, `refusRdvFacture` de
-- src/lib/deplacementRdv.js) :
--   1. un chantier facturé ne revient pas en amont de « Planifié » ;
--   2. un RDV facturé ne change ni de date, ni d'heure, ni de durée, ne s'annule
--      ni ne se supprime.
--
-- Le verrou vise les gestes d'une personne (écritures par les vues publiques,
-- rôle `authenticated`). Les fonctions du serveur (RPC SECURITY DEFINER, crons,
-- `service_role`) ne sont pas retenues : elles ont leurs propres gardes
-- (suppression d'un lead par l'administrateur, fusion, figeage d'une journée).
--
-- « Facturé » : même définition que les vues, à tenir alignée avec elles —
--   chantier : `is_invoiced` de public.majordhome_chantiers ;
--   RDV      : `target_invoiced` de public.majordhome_appointments
--              (majordhome.appointment_est_facture en est la copie ; l'essai
--              scripts/chantiers/essai-20261219-verrou-facture.sql compare les
--              deux sur tous les RDV).
-- Rejouable.
-- ============================================================================

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. RDV facturé ? (copie de la colonne target_invoiced de majordhome_appointments)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.appointment_est_facture(
  p_intervention_id uuid,
  p_appointment_type text,
  p_chantier_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = majordhome, public, pg_temp
AS $$
  SELECT CASE
    WHEN p_intervention_id IS NOT NULL THEN COALESCE((
      SELECT (i.invoiced_at IS NOT NULL) OR (i.workflow_status = 'facture')
        FROM majordhome.interventions i
       WHERE i.id = p_intervention_id), false)
    WHEN p_appointment_type = 'installation' AND p_chantier_id IS NOT NULL THEN EXISTS (
      SELECT 1
        FROM majordhome.chantier_quote_stats s
       WHERE s.chantier_id = p_chantier_id
         AND s.validated_count > 0
         AND s.invoiced_count = s.validated_count)
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION majordhome.appointment_est_facture(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.appointment_est_facture(uuid, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Chantier facturé : pas de retour en amont
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.chantiers_verrou_facture()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public, pg_temp
AS $$
DECLARE
  v_rang_avant int;
  v_rang_apres int;
BEGIN
  -- Fonctions du serveur : non retenues (elles tournent sous le rôle de leur propriétaire).
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.chantier_status IS NOT DISTINCT FROM OLD.chantier_status THEN
    RETURN NEW;
  END IF;

  v_rang_avant := CASE OLD.chantier_status
    WHEN 'gagne' THEN 1 WHEN 'commande_a_faire' THEN 2 WHEN 'commande_recue' THEN 3
    WHEN 'planification' THEN 4 WHEN 'realise' THEN 5 WHEN 'facture' THEN 6 ELSE 0 END;
  v_rang_apres := CASE NEW.chantier_status
    WHEN 'gagne' THEN 1 WHEN 'commande_a_faire' THEN 2 WHEN 'commande_recue' THEN 3
    WHEN 'planification' THEN 4 WHEN 'realise' THEN 5 WHEN 'facture' THEN 6 ELSE 0 END;

  -- Seul un recul vers l'amont de « Planifié » est en cause.
  IF v_rang_apres >= 4 OR v_rang_apres >= v_rang_avant THEN
    RETURN NEW;
  END IF;

  IF OLD.chantier_status = 'facture' OR EXISTS (
       SELECT 1
         FROM majordhome.chantier_quote_stats s
        WHERE s.chantier_id = OLD.id
          AND s.validated_count > 0
          AND s.invoiced_count = s.validated_count) THEN
    RAISE EXCEPTION 'chantier_facture'
      USING ERRCODE = 'P0001',
            DETAIL = 'Un chantier facturé ne revient pas en amont.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.chantiers_verrou_facture() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_chantiers_verrou_facture ON majordhome.chantiers;
CREATE TRIGGER trg_chantiers_verrou_facture
  BEFORE UPDATE OF chantier_status ON majordhome.chantiers
  FOR EACH ROW EXECUTE FUNCTION majordhome.chantiers_verrou_facture();

-- ---------------------------------------------------------------------------
-- 3. RDV facturé : ni déplacé, ni annulé, ni supprimé
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.appointments_verrou_facture()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public, pg_temp
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.scheduled_date   IS NOT DISTINCT FROM OLD.scheduled_date
       AND NEW.scheduled_start  IS NOT DISTINCT FROM OLD.scheduled_start
       AND NEW.scheduled_end    IS NOT DISTINCT FROM OLD.scheduled_end
       AND NEW.duration_minutes IS NOT DISTINCT FROM OLD.duration_minutes
       AND NOT (NEW.status IN ('cancelled', 'no_show') AND NEW.status IS DISTINCT FROM OLD.status) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF majordhome.appointment_est_facture(OLD.intervention_id, OLD.appointment_type, OLD.chantier_id) THEN
    RAISE EXCEPTION 'rdv_facture'
      USING ERRCODE = 'P0001',
            DETAIL = 'Un RDV facturé ne se déplace, ne s''annule ni ne se supprime.';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.appointments_verrou_facture() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_appointments_verrou_facture ON majordhome.appointments;
CREATE TRIGGER trg_appointments_verrou_facture
  BEFORE DELETE OR UPDATE OF scheduled_date, scheduled_start, scheduled_end, duration_minutes, status
  ON majordhome.appointments
  FOR EACH ROW EXECUTE FUNCTION majordhome.appointments_verrou_facture();

-- ---------------------------------------------------------------------------
-- NETTOYAGE (retour arrière)
--   DROP TRIGGER IF EXISTS trg_appointments_verrou_facture ON majordhome.appointments;
--   DROP TRIGGER IF EXISTS trg_chantiers_verrou_facture ON majordhome.chantiers;
--   DROP FUNCTION IF EXISTS majordhome.appointments_verrou_facture();
--   DROP FUNCTION IF EXISTS majordhome.chantiers_verrou_facture();
--   DROP FUNCTION IF EXISTS majordhome.appointment_est_facture(uuid, text, uuid);
-- ---------------------------------------------------------------------------
