-- supabase/migrations/20261225_1_mailing_logs_recap_mensualisation.sql
-- ============================================================================
-- Journal des envois : le récapitulatif hebdomadaire de la mensualisation peut y être écrit (recette, anomalie R4,
-- 2026-12-15). `mailing_logs_target_check` exigeait un client ou un prospect ; or ce récapitulatif part au bureau
-- (`campaign_name` = 'mensualisation_incident', `client_id` et `lead_id` nuls) : l'e-mail partait, sa ligne était refusée.
-- La règle reste entière pour tous les autres envois : seule cette campagne peut se passer de destinataire en base.
-- La nouvelle règle est plus large que l'ancienne : aucune ligne existante ne peut la violer.
-- Aucune fonction à redéployer : `mensualisation-echeances` écrit déjà cette ligne.
-- Requête de vérification :
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'majordhome.mailing_logs'::regclass AND conname = 'mailing_logs_target_check';

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE majordhome.mailing_logs
  DROP CONSTRAINT mailing_logs_target_check,
  ADD CONSTRAINT mailing_logs_target_check
    CHECK (client_id IS NOT NULL OR lead_id IS NOT NULL OR campaign_name = 'mensualisation_incident');

COMMIT;
