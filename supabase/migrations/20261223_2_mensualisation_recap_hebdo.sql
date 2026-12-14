-- supabase/migrations/20261223_2_mensualisation_recap_hebdo.sql
-- ============================================================================
-- Récapitulatif hebdomadaire des incidents de la mensualisation : au lieu d'une alerte à chaque passage, le bureau reçoit
-- UN e-mail par semaine (lundi 7 h de Paris) avec ce qui demande une action. L'edge mensualisation-echeances (action
-- « recap », recap.ts) lit les incidents de chaque organisation avec la fonction ci-dessous et rédige l'e-mail. Il reprend
-- TOUS les signaux de l'ancienne alerte du passage (retard, blocage, contrat clos, soumise sans nouvelle, paiement inattendu).
--
-- 1. Deux colonnes sur majordhome.mensualisation_echeances, nulles par défaut :
--      paiement_a_verifier_at  — jour où un prélèvement est parti sur une échéance close (relevé par le passage) ;
--      paiement_a_verifier_ref — référence du paiement chez le prestataire (jamais écrite dans un e-mail).
--    et la RPC public.mensualisation_echeance_paiement_a_verifier(p_echeance_id, p_ref) → jsonb, qui ne les pose que si
--    paiement_a_verifier_at est vide (idempotente : un rejeu ne change rien). Elle ne touche ni l'état, ni les alertes,
--    ni la prise : le moteur est inchangé. SECURITY DEFINER, search_path = majordhome, public, service_role seul.
--
-- 2. public.mensualisation_incidents(p_org_id uuid) → jsonb : un tableau, une ligne par incident
--      { client, contrat, rang, date_prevue, montant_centimes, etat_echeance, etat_mensualisation, depuis, reste_du_centimes,
--        contrat_clos, double_prelevement, paiement_a_verifier }
--    `depuis` = le jour de Paris où la ligne est devenue un incident (sert à la ranger « nouveau » ou « toujours ouvert »).
--    Une échéance n'a jamais plus d'une ligne. Dans le MODE réglé de l'organisation (m.stripe_livemode = (settings.stripe.mode
--    = 'live'), convention de 20261219_1), sauf « sans nouvelle » (voir plus bas). Sortes de lignes :
--      - paiement à vérifier : paiement_a_verifier_at dans les 35 derniers jours, quel que soit l'état de l'échéance ;
--        depuis = jour du relevé ;
--      - échéance `echouee` (refusée) ou `rejetee` (contestée) d'une mensualisation active, en défaut ou terminée ;
--        depuis = jour du dernier événement (à défaut de la dernière mise à jour de la ligne) ;
--      - échéance `prevue` portant la cause `paiements_multiples` (deux prélèvements trouvés chez le prestataire) :
--        double_prelevement ; jamais aussi « en retard » ; depuis = jour du dernier événement ou de la mise à jour ;
--      - échéance `prevue` sans paiement, d'une mensualisation active ou en défaut, d'un contrat clos (status <> 'active') et
--        due : contrat_clos, dès le premier jour ; depuis = date prévue ;
--      - échéance `prevue` sans paiement d'un contrat actif en retard d'au moins 3 jours (RETARD_ALERTE_JOURS du module pur) ;
--        depuis = date prévue + 3 jours ;
--      - échéance `soumise` sans nouvelle depuis plus de 14 jours : MÊME condition que mensualisation_echeances_a_signaler
--        (20261219_1) : dernier événement, à défaut prise, à défaut mise à jour ; sans filtre de mode (un prélèvement parti
--        doit toujours finir par avoir une issue connue) ; depuis = ce jour + 15 ;
--      - mandat retiré : mensualisation `resiliee` qui a encore un reste dû (> 0) ; une seule ligne par mensualisation,
--        etat_echeance / rang / date_prevue / montant_centimes nuls ; depuis = jour de Paris de la résiliation. Les
--        échéances refusées, contestées ou en retard d'une mensualisation résiliée n'ont PAS de ligne à elles : leur
--        montant est dans le reste dû.
--    Borne d'âge : seules les lignes dont `depuis` date de moins de 180 jours sont rendues. Un incident jamais réglé au bout
--    de six mois n'a plus besoin d'être rappelé chaque lundi (il resterait dans l'e-mail indéfiniment) ; il reste visible
--    sur la fiche du client.
--    reste_du_centimes = montant annuel − échéances payées (confirmee, versee, reglee_hors_prelevement), c'est
--    soldeDuCentimes du module pur (src/lib/mensualisation.js). Les dates sont des jours de Paris ('AAAA-MM-JJ').
--    Aucune cause du prestataire de paiement (derniere_cause) n'est rendue : seulement les trois booleens ci-dessus.
--    SECURITY DEFINER, search_path = majordhome, public, service_role seul (REVOKE … FROM PUBLIC, anon, authenticated).
--    Et public.mensualisation_organisations() → jsonb : le tableau des identifiants des organisations qui ont au moins une
--    mensualisation (peu importe l'interrupteur Stripe), que l'edge parcourt : couper Stripe n'éteint pas le récapitulatif,
--    des prélèvements déjà partis pouvant encore être refusés, contestés ou rester sans nouvelle. Une organisation sans
--    incident n'a aucun e-mail (mensualisation_incidents rend []). Même sécurité.
--
-- 3. Tâche planifiée `mensualisation-recap-hebdo` : lundi à 5 h et à 6 h UTC. 7 h de Paris tombe à 6 h UTC en hiver et à
--    5 h UTC en été : l'edge n'envoie que s'il est lundi 7 h à Paris (heureRecapOuverte), la clé d'idempotence hebdomadaire
--    `mens-recap-<org>-<semaine ISO>` étant une seconde garde. Même URL et même secret du coffre que `mensualisation-echeances`.
--
-- Retour arrière :
--   SELECT cron.unschedule('mensualisation-recap-hebdo');
--   DROP FUNCTION public.mensualisation_organisations();
--   DROP FUNCTION public.mensualisation_incidents(uuid);
--   DROP FUNCTION public.mensualisation_echeance_paiement_a_verifier(uuid, text);
--   ALTER TABLE majordhome.mensualisation_echeances DROP COLUMN paiement_a_verifier_at, DROP COLUMN paiement_a_verifier_ref;
-- Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'mensualisation-recap-hebdo';
--            SELECT public.mensualisation_incidents('<org_id>');   -- en service_role
--            SELECT public.mensualisation_organisations();         -- en service_role
-- S'applique APRÈS 20261219_1 (tables et colonnes Stripe).
-- ============================================================================

ALTER TABLE majordhome.mensualisation_echeances
  ADD COLUMN IF NOT EXISTS paiement_a_verifier_at timestamptz,
  ADD COLUMN IF NOT EXISTS paiement_a_verifier_ref text CHECK (paiement_a_verifier_ref IS NULL OR char_length(paiement_a_verifier_ref) <= 100);

-- Relève un paiement parti sur une échéance close. Idempotente : ne pose rien si la date est déjà posée.
-- { ok: true, effet: 'pose' | 'sans_changement' } ; { ok: false, code } si l'échéance est inconnue ou la référence invalide.
CREATE OR REPLACE FUNCTION public.mensualisation_echeance_paiement_a_verifier(p_echeance_id uuid, p_ref text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  n int;
BEGIN
  IF p_echeance_id IS NULL OR p_ref IS NULL OR btrim(p_ref) = '' OR char_length(p_ref) > 100 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  UPDATE majordhome.mensualisation_echeances
     SET paiement_a_verifier_at = now(), paiement_a_verifier_ref = p_ref
   WHERE id = p_echeance_id AND paiement_a_verifier_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN RETURN jsonb_build_object('ok', true, 'effet', 'pose'); END IF;
  IF EXISTS (SELECT 1 FROM majordhome.mensualisation_echeances WHERE id = p_echeance_id) THEN
    RETURN jsonb_build_object('ok', true, 'effet', 'sans_changement');
  END IF;
  RETURN jsonb_build_object('ok', false, 'code', 'echeance_inconnue');
END;
$$;

REVOKE ALL ON FUNCTION public.mensualisation_echeance_paiement_a_verifier(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_echeance_paiement_a_verifier(uuid, text) TO service_role;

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
    -- Paiement à vérifier : relevé dans les 35 derniers jours (une ligne, quel que soit l'état de l'échéance)
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat AS etat_echeance, m.etat AS etat_mensualisation,
           (e.paiement_a_verifier_at AT TIME ZONE 'Europe/Paris')::date AS depuis,
           m.reste_du, m.contract_id, m.client_id, 'paiement_a_verifier' AS signal
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
     WHERE e.paiement_a_verifier_at IS NOT NULL AND e.paiement_a_verifier_at >= now() - interval '35 days'
    UNION ALL
    -- Prélèvement refusé ou contesté
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat,
           (COALESCE(e.dernier_evenement_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date,
           m.reste_du, m.contract_id, m.client_id, NULL
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
     WHERE e.etat IN ('echouee', 'rejetee') AND m.etat IN ('active', 'en_defaut', 'terminee')
       AND NOT (e.paiement_a_verifier_at IS NOT NULL AND e.paiement_a_verifier_at >= now() - interval '35 days')
    UNION ALL
    -- Deux prélèvements trouvés pour la même échéance (cause paiements_multiples notée par le passage)
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat,
           (COALESCE(e.dernier_evenement_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date,
           m.reste_du, m.contract_id, m.client_id, 'double_prelevement'
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
     WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL AND e.derniere_cause = 'paiements_multiples'
       AND m.etat IN ('active', 'en_defaut')
       AND NOT (e.paiement_a_verifier_at IS NOT NULL AND e.paiement_a_verifier_at >= now() - interval '35 days')
    UNION ALL
    -- Échéance prévue d'un contrat clos (dès son jour) ou d'un contrat actif en retard d'au moins 3 jours
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat,
           CASE WHEN c.status IS DISTINCT FROM 'active' THEN e.date_prevue ELSE e.date_prevue + 3 END,
           m.reste_du, m.contract_id, m.client_id,
           CASE WHEN c.status IS DISTINCT FROM 'active' THEN 'contrat_clos' END
      FROM majordhome.mensualisation_echeances e
      JOIN mens m ON m.id = e.mensualisation_id
      JOIN majordhome.contracts c ON c.id = m.contract_id
      CROSS JOIN org
     WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL AND m.etat IN ('active', 'en_defaut')
       AND e.derniere_cause IS DISTINCT FROM 'paiements_multiples'
       AND NOT (e.paiement_a_verifier_at IS NOT NULL AND e.paiement_a_verifier_at >= now() - interval '35 days')
       AND org.aujourdhui - e.date_prevue >= CASE WHEN c.status IS DISTINCT FROM 'active' THEN 0 ELSE 3 END
    UNION ALL
    -- Soumise sans nouvelle depuis plus de 14 jours : condition de mensualisation_echeances_a_signaler (sans filtre de mode)
    SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat,
           (COALESCE(e.dernier_evenement_at, e.prise_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date + 15,
           NULL::int, m.contract_id, m.client_id, NULL
      FROM majordhome.mensualisation_echeances e
      JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id AND m.org_id = p_org_id
      CROSS JOIN org
     WHERE e.etat = 'soumise'
       AND org.aujourdhui - (COALESCE(e.dernier_evenement_at, e.prise_at, e.updated_at) AT TIME ZONE 'Europe/Paris')::date > 14
       AND NOT (e.paiement_a_verifier_at IS NOT NULL AND e.paiement_a_verifier_at >= now() - interval '35 days')
    UNION ALL
    -- Mandat retiré avec un reste dû
    SELECT NULL::int, NULL::date, NULL::int, NULL::text, m.etat,
           (COALESCE(m.resiliee_at, m.updated_at) AT TIME ZONE 'Europe/Paris')::date, m.reste_du, m.contract_id, m.client_id, NULL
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
           'reste_du_centimes', GREATEST(i.reste_du, 0),
           'contrat_clos', COALESCE(i.signal = 'contrat_clos', false),
           'double_prelevement', COALESCE(i.signal = 'double_prelevement', false),
           'paiement_a_verifier', COALESCE(i.signal = 'paiement_a_verifier', false))
         ORDER BY i.depuis, cl.last_name, c.contract_number, i.rang), '[]'::jsonb)
    FROM incidents i
    CROSS JOIN org
    JOIN majordhome.contracts c ON c.id = i.contract_id
    LEFT JOIN majordhome.clients cl ON cl.id = i.client_id
   WHERE i.depuis >= org.aujourdhui - 180;
$$;

REVOKE ALL ON FUNCTION public.mensualisation_incidents(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_incidents(uuid) TO service_role;

-- Organisations à parcourir par le récapitulatif : celles qui ont au moins une mensualisation, quel que soit leur interrupteur Stripe.
-- Rendue en jsonb (un tableau d'identifiants) : PostgREST plafonne un SELECT à 1000 lignes, pas la valeur d'une fonction.
CREATE OR REPLACE FUNCTION public.mensualisation_organisations()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT COALESCE(jsonb_agg(o.org_id ORDER BY o.org_id), '[]'::jsonb)
    FROM (SELECT DISTINCT m.org_id FROM majordhome.contract_mensualisations m) o;
$$;

REVOKE ALL ON FUNCTION public.mensualisation_organisations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mensualisation_organisations() TO service_role;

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
