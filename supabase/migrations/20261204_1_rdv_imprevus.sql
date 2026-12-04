-- ============================================================================
-- 20261204_1 — RDV : imprévus (annulation / décalage) avec motif
-- ============================================================================
-- Journal en AJOUT SEUL des imprévus d'un RDV : motif (liste fermée), commentaire,
-- ancien et nouveau créneau, « le client avait été prévenu ».
--
-- Qui / quand / ancienne et nouvelle date sont déjà dans majordhome.audit_log
-- (trigger trg_audit_appointments) ; cette table porte le MOTIF et l'ancien créneau
-- lisible par le planning (« Anciens créneaux »). Une colonne sur appointments serait
-- écrasée au décalage suivant : d'où un journal.
--
-- Pas de clé étrangère vers appointments : la trace survit à la suppression du RDV
-- (même principe que bibliotheque_journal). À l'insertion, le trigger vérifie que le
-- RDV existe et appartient à l'organisation de la ligne (garde positive), et pose
-- l'auteur (auth.uid(), jamais reçu du front).
--
-- Écriture par le front (membre de l'organisation), lecture par les membres ;
-- aucune policy UPDATE / DELETE : le journal ne se réécrit pas.
-- Aucun rattrapage des 35 annulations passées : elles gardent leur texte libre
-- dans appointments.cancellation_reason.
-- ============================================================================

CREATE TABLE majordhome.appointment_imprevus (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES majordhome.organizations(id),
  appointment_id  uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('annulation', 'decalage')),
  motif           text NOT NULL CHECK (motif IN (
                    'client_absent', 'meteo', 'materiel_non_livre', 'panne',
                    'malade', 'demande_client', 'autre')),
  commentaire     text,
  ancien_date     date,
  ancien_debut    time,
  ancien_fin      time,
  nouveau_date    date,
  nouveau_debut   time,
  nouveau_fin     time,
  client_etait_confirme boolean NOT NULL DEFAULT false,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imprevus_autre_commente
    CHECK (motif <> 'autre' OR length(btrim(coalesce(commentaire, ''))) >= 3),
  CONSTRAINT imprevus_decalage_nouvelle_date
    CHECK (kind <> 'decalage' OR nouveau_date IS NOT NULL),
  CONSTRAINT imprevus_commentaire_borne
    CHECK (commentaire IS NULL OR length(commentaire) <= 1000)
);

COMMENT ON TABLE majordhome.appointment_imprevus IS
  'Imprévus sur un RDV (annulation, décalage) : motif, commentaire, ancien et nouveau créneau. Ajout seul.';

CREATE INDEX appointment_imprevus_rdv_idx
  ON majordhome.appointment_imprevus (appointment_id, created_at DESC);
CREATE INDEX appointment_imprevus_decalages_idx
  ON majordhome.appointment_imprevus (org_id, ancien_date) WHERE kind = 'decalage';

-- Auteur posé par la base ; le RDV doit exister et être de l'organisation de la ligne.
CREATE FUNCTION majordhome.appointment_imprevus_avant_ajout() RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF (EXISTS (
        SELECT 1 FROM majordhome.appointments a
        WHERE a.id = NEW.appointment_id AND a.org_id = NEW.org_id
      )) IS NOT TRUE THEN
    RAISE EXCEPTION 'imprevu_rdv_inconnu' USING ERRCODE = '23503';
  END IF;
  NEW.created_by := auth.uid();
  NEW.created_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.appointment_imprevus_avant_ajout() FROM PUBLIC, anon;

CREATE TRIGGER trg_appointment_imprevus_avant_ajout
  BEFORE INSERT ON majordhome.appointment_imprevus
  FOR EACH ROW EXECUTE FUNCTION majordhome.appointment_imprevus_avant_ajout();

ALTER TABLE majordhome.appointment_imprevus ENABLE ROW LEVEL SECURITY;

-- Même règle d'appartenance que majordhome.appointments (org majordhome → org core → membres).
CREATE POLICY imprevus_select_org_member ON majordhome.appointment_imprevus
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM majordhome.organizations mo
    JOIN core.organization_members om ON om.org_id = mo.core_org_id
    WHERE mo.id = appointment_imprevus.org_id AND om.user_id = (SELECT auth.uid())
  ));

CREATE POLICY imprevus_insert_org_member ON majordhome.appointment_imprevus
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM majordhome.organizations mo
    JOIN core.organization_members om ON om.org_id = mo.core_org_id
    WHERE mo.id = appointment_imprevus.org_id AND om.user_id = (SELECT auth.uid())
  ));
-- Aucune policy UPDATE / DELETE.

REVOKE ALL ON majordhome.appointment_imprevus FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON majordhome.appointment_imprevus TO authenticated;
GRANT SELECT ON majordhome.appointment_imprevus TO service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.appointment_imprevus FROM baikal_reader;
  END IF;
END $$;

-- Vue publique : miroir simple (insérable), security_invoker.
CREATE VIEW public.majordhome_appointment_imprevus WITH (security_invoker = true) AS
  SELECT id, org_id, appointment_id, kind, motif, commentaire,
         ancien_date, ancien_debut, ancien_fin,
         nouveau_date, nouveau_debut, nouveau_fin,
         client_etait_confirme, created_by, created_at
  FROM majordhome.appointment_imprevus;

REVOKE ALL ON public.majordhome_appointment_imprevus FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.majordhome_appointment_imprevus TO authenticated;
GRANT SELECT ON public.majordhome_appointment_imprevus TO service_role;

-- ----------------------------------------------------------------------------
-- NETTOYAGE (retour arrière, dans une migration versionnée) :
--   DROP VIEW IF EXISTS public.majordhome_appointment_imprevus;
--   DROP TABLE IF EXISTS majordhome.appointment_imprevus;
--   DROP FUNCTION IF EXISTS majordhome.appointment_imprevus_avant_ajout();
-- ----------------------------------------------------------------------------
