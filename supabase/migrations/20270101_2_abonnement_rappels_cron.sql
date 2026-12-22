-- 20270101_2_abonnement_rappels_cron.sql
-- ============================================================================
-- Tâche quotidienne des rappels d'abonnement (edge `abonnement-rappels`). À passer APRÈS le déploiement de l'edge.
-- 7 h UTC : 8 h ou 9 h à Paris. Sans effet tant que majordhome.abonnement_reglages.en_service_le est vide.
-- Vérifier : SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'abonnement-rappels';
-- ============================================================================
DO $$ BEGIN
  PERFORM cron.unschedule('abonnement-rappels');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule('abonnement-rappels', '0 7 * * *', $$
    SELECT net.http_post(
      url := 'https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/abonnement-rappels',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret' LIMIT 1)),
      body := '{}'::jsonb, timeout_milliseconds := 150000);
$$);
