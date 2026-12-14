-- supabase/migrations/20261223_2_mensualisation_recap_hebdo.sql
-- ============================================================================
-- Récapitulatif hebdomadaire des incidents de la mensualisation : au lieu d'une alerte à chaque passage, le bureau reçoit
-- UN e-mail par semaine (lundi 7 h de Paris) avec ce qui demande une action. L'edge mensualisation-echeances (action
-- « recap », recap.ts) lit les incidents de chaque organisation avec la fonction ci-dessous et rédige l'e-mail.
--
-- 1. public.mensualisation_incidents(p_org_id uuid) → jsonb : un tableau, une ligne par incident
--      { client, contrat, rang, date_prevue, montant_centimes, etat_echeance, etat_mensualisation, depuis, reste_du_centimes }
--    Trois sortes de lignes, dans le MODE réglé de l'organisation seulement (m.stripe_livemode = (settings.stripe.mode = 'live'),
--    même convention que 20261219_1 ; une mensualisation d'un autre mode n'est jamais rendue) :
--      - échéance `echouee` (prélèvement refusé) ou `rejetee` (contestée) d'une mensualisation active, en défaut ou terminée ;
--        depuis = jour de Paris du dernier événement (à défaut de la dernière mise à jour de la ligne) ;
--      - échéance `prevue`, sans paiement, d'une mensualisation active ou en défaut, en retard d'au moins 3 jours
--        (RETARD_ALERTE_JOURS du module pur, même seuil que l'ancienne alerte) ; depuis = date prévue ;
--      - mandat retiré : mensualisation `resiliee` qui a encore un reste dû (> 0) ; une seule ligne par mensualisation,
--        etat_echeance / rang / date_prevue / montant_centimes nuls ; depuis = jour de Paris de la résiliation.
--        Les échéances refusées, contestées ou en retard d'une mensualisation résiliée n'ont PAS de ligne à elles : leur
--        montant est dans le reste dû.
--    reste_du_centimes = montant annuel − échéances payées (confirmee, versee, reglee_hors_prelevement), c'est
--    soldeDuCentimes du module pur (src/lib/mensualisation.js). Les dates sont des jours de Paris ('AAAA-MM-JJ').
--    Aucune cause du prestataire de paiement (derniere_cause) n'est rendue : le récapitulatif ne parle qu'en motifs clairs.
--    La liste des organisations à traiter (Stripe activé) est lue par l'edge (core.organizations) : pas de seconde fonction.
--    SECURITY DEFINER, search_path = majordhome, public, service_role seul (REVOKE … FROM PUBLIC, anon, authenticated).
--
-- 2. Tâche planifiée `mensualisation-recap-hebdo` : lundi à 5 h et à 6 h UTC. 7 h de Paris tombe à 6 h UTC en hiver et à
--    5 h UTC en été : l'edge n'envoie que s'il est 7 h à Paris (heureRecapOuverte), la clé d'idempotence hebdomadaire
--    `mens-recap-<org>-<semaine ISO>` étant une seconde garde. Même URL et même secret du coffre que `mensualisation-echeances`.
--
-- Rien n'est supprimé. Retour arrière :
--   SELECT cron.unschedule('mensualisation-recap-hebdo');
--   DROP FUNCTION public.mensualisation_incidents(uuid);
-- Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'mensualisation-recap-hebdo';
--            SELECT public.mensualisation_incidents('<org_id>');   -- en service_role
-- S'applique APRÈS 20261219_1 (tables et colonnes Stripe).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.mensualisation_incidents(p_org_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  WITH org AS (
    SELECT o.id,
           ((o.settings #>> '{stripe,mode}') = 'live') AS live,
           (now() AT TIME ZONE 'Europe/Paris')::date AS aujourdhui
      FROM core.organizations o
     WHERE o.id = p_org_id
  ),
  -- Une mensualisation du mode réglé de l'organisation, avec son reste dû (soldeDuCentimes).
  mens AS (
    SELECT m.id, m.contract_id, m.client_id, m.etat, m.resiliee_at, m.updated_at,
           m.montant_annuel_centimes - COALESCE((
             SELECT sum(p.montant_centimes) FROM majordhome.mensualisation_echeances p
              WHERE p.mensualisation_id = m.id AND p.etat IN ('confirmee', 'versee', 'reglee_hors_prelevement')), 0) AS reste_du
      FROM majordhome.contract_mensualisations m
      JOIN org ON org.id = m.org_id AND m.stripe_livemode = org.live
  ),
  incidents AS (
    -- Prélèvement refusé ou contesté
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat AS etat_echeance, m.etat AS etat_mensualisation,
           (COALESCE(e.dernier_evenement_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date AS depuis,
           m.reste_du, m.contract_id, m.client_id
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
     WHERE e.etat IN ('echouee', 'rejetee') AND m.etat IN ('active', 'en_defaut', 'terminee')
    UNION ALL
    -- Échéance prévue en retard d'au moins 3 jours, sans paiement
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat,
           e.date_prevue, m.reste_du, m.contract_id, m.client_id
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
      CROSS JOIN org
     WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL AND m.etat IN ('active', 'en_defaut')
       AND org.aujourdhui - e.date_prevue >= 3
    UNION ALL
    -- Mandat retiré avec un reste dû
    SELECT NULL::int, NULL::date, NULL::int, NULL::text, m.etat,
           (COALESCE(m.resiliee_at, m.updated_at) AT TIME ZONE 'Europe/Paris')::date, m.reste_du, m.contract_id, m.client_id
      FROM mens m
     WHERE m.etat = 'resiliee' AND m.reste_du > 0
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'client', NULLIF(btrim(concat_ws(' ', cl.first_name, cl.last_name)), ''),
           'contrat', c.contract_number,
           'rang', i.rang,
           'date_prevue', i.date_prevue,
           'montant_centimes', i.montant_centimes,
           'etat_echeance', i.etat_echeance,
           'etat_mensualisation', i.etat_mensualisation,
           'depuis', i.depuis,
           'reste_du_centimes', GREATEST(i.reste_du, 0))
         ORDER BY i.depuis, cl.last_name, c.contract_number, i.rang), '[]'::jsonb)
    FROM incidents i
    JOIN majordhome.contracts c ON c.id = i.contract_id
    LEFT JOIN majordhome.clients cl ON cl.id = i.client_id;
$$;

REVOKE ALL ON FUNCTION public.mensualisation_incidents(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_incidents(uuid) TO service_role;

-- ── Tâche planifiée : récapitulatif du lundi ────────────────────────────────
-- Sur le modèle de `mensualisation-echeances` (20261219_1) : même URL, même secret du coffre. Appelée sans condition le
-- lundi à 5 h et 6 h UTC ; l'edge décide (7 h de Paris) et ne fait rien d'autre qu'une lecture quand il n'y a pas d'incident.
-- Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'mensualisation-recap-hebdo';
DO $$ BEGIN
  PERFORM cron.unschedule('mensualisation-recap-hebdo');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule('mensualisation-recap-hebdo', '0 5,6 * * 1', $$
    SELECT net.http_post(
      url := 'https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/mensualisation-echeances',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret' LIMIT 1)),
      body := '{"action": "recap"}'::jsonb, timeout_milliseconds := 150000);
$$);
