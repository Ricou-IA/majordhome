-- 20270109_1_devis_sans_expiration.sql
-- Un devis ouvert n'expire jamais : sa date d'échéance est repoussée dans Pennylane quand elle est atteinte.
-- Plan : docs/superpowers/plans/2027-01-01-devis-sans-expiration.md
-- Harnais : scripts/migration-rehearsal/assert-devis-sans-expiration.sql
--
-- Pourquoi : Pennylane passe un devis en « expiré » à son échéance, et un devis expiré ne peut plus être accepté ni
-- refusé sans rallonger sa date à la main (Eric, 2027-01-01). Ce statut n'apprend rien et bloque deux gestes utiles.
--
-- Ce que pose cette migration :
--   - la règle de la nouvelle date (majordhome.pl_devis_nouvelle_echeance), seule définition ;
--   - un journal (majordhome.pennylane_devis_prolongations), écrit AVANT chaque appel à Pennylane : l'ancienne
--     échéance n'est jamais perdue, même si l'edge est coupée en route ;
--   - deux fonctions pour l'edge pennylane-quotes-sweep : réserver les devis à prolonger, noter le résultat.
-- Règles qui mordent :
--   - rien ne part tant que settings.pennylane.devis_sans_expiration n'est pas vrai pour l'entreprise ;
--   - la base ne modifie jamais la copie locale (majordhome.pennylane_quotes) : le balayage s'en charge ;
--   - une échéance encore à venir n'est jamais touchée.
-- Sans effet à l'application : aucun appelant avant le redéploiement de l'edge, réglage absent partout.
--
-- Retour arrière :
--   DROP VIEW IF EXISTS public.majordhome_pennylane_devis_prolongations;
--   DROP FUNCTION IF EXISTS public.pennylane_devis_prolonger_noter(uuid, jsonb),
--     public.pennylane_devis_prolonger_reserver(uuid, integer, bigint), majordhome.pl_devis_nouvelle_echeance(date);
--   DROP TABLE IF EXISTS majordhome.pennylane_devis_prolongations;   -- perd les anciennes échéances : l'exporter avant

-- ── 1. La nouvelle date ──────────────────────────────────────────────────────────────────────────────────────
-- Fin du mois, avec au moins 15 jours devant : 01/01 et 16/01 donnent le 31/01, 17/01 donne le 28/02. De 15 à 45 jours.
-- `::timestamp` (sans fuseau) : avec un fuseau, date_trunc dépendrait du réglage de la session.
CREATE OR REPLACE FUNCTION majordhome.pl_devis_nouvelle_echeance(p_jour date)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT (date_trunc('month', (p_jour + 15)::timestamp) + interval '1 month - 1 day')::date;
$$;

REVOKE ALL ON FUNCTION majordhome.pl_devis_nouvelle_echeance(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.pl_devis_nouvelle_echeance(date) TO service_role;

COMMENT ON FUNCTION majordhome.pl_devis_nouvelle_echeance(date) IS
  'Nouvelle échéance d''un devis Pennylane resté ouvert : fin du mois, 15 jours au moins après p_jour. Seule définition.';

-- ── 2. Journal des prolongations ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS majordhome.pennylane_devis_prolongations (
  id                 bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id             uuid        NOT NULL,
  pennylane_quote_id bigint      NOT NULL,
  quote_number       text,
  ancienne_echeance  date,                                     -- NULL si Pennylane n'en portait pas
  nouvelle_echeance  date        NOT NULL,
  resultat           text        NOT NULL DEFAULT 'en_cours'
                     CHECK (resultat IN ('en_cours', 'prolonge', 'echec', 'interrompu')),
  raison             text,                                     -- code ou message court ; NULL si prolongé sans remarque
  statut_apres       text,                                     -- statut renvoyé par Pennylane après la modification
  essai              boolean     NOT NULL DEFAULT false,       -- passage limité à un seul devis, réglage éteint ou non
  reserve_at         timestamptz NOT NULL DEFAULT now(),
  termine_at         timestamptz,
  CHECK ((resultat = 'en_cours') = (termine_at IS NULL)),
  FOREIGN KEY (org_id, pennylane_quote_id)
    REFERENCES majordhome.pennylane_quotes (org_id, pennylane_quote_id) ON DELETE CASCADE
);

-- Un devis n'est réservé qu'une fois à la fois, même si deux passages se croisent.
CREATE UNIQUE INDEX IF NOT EXISTS pennylane_devis_prolongations_en_cours_uniq
  ON majordhome.pennylane_devis_prolongations (org_id, pennylane_quote_id) WHERE (resultat = 'en_cours');
CREATE INDEX IF NOT EXISTS idx_pl_devis_prolongations_devis
  ON majordhome.pennylane_devis_prolongations (org_id, pennylane_quote_id, termine_at DESC);
CREATE INDEX IF NOT EXISTS idx_pl_devis_prolongations_recentes
  ON majordhome.pennylane_devis_prolongations (org_id, reserve_at DESC);

ALTER TABLE majordhome.pennylane_devis_prolongations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pennylane_devis_prolongations_select ON majordhome.pennylane_devis_prolongations;
CREATE POLICY pennylane_devis_prolongations_select ON majordhome.pennylane_devis_prolongations
  FOR SELECT TO authenticated
  USING (majordhome.role_can(org_id, 'devis', 'view') IS TRUE);

-- Aucune écriture hors des deux fonctions : retirer ce que l'ACL par défaut du schéma accorde à authenticated.
REVOKE ALL ON majordhome.pennylane_devis_prolongations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.pennylane_devis_prolongations TO authenticated, service_role;

COMMENT ON TABLE majordhome.pennylane_devis_prolongations IS
  'Échéances de devis Pennylane repoussées par Arpet, avec l''ancienne date. Écrivains uniques : public.pennylane_devis_prolonger_reserver et _noter (edge pennylane-quotes-sweep).';

CREATE OR REPLACE VIEW public.majordhome_pennylane_devis_prolongations
  WITH (security_invoker = true) AS
  SELECT id, org_id, pennylane_quote_id, quote_number, ancienne_echeance, nouvelle_echeance,
         resultat, raison, statut_apres, essai, reserve_at, termine_at
  FROM majordhome.pennylane_devis_prolongations;

REVOKE ALL ON public.majordhome_pennylane_devis_prolongations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_pennylane_devis_prolongations TO authenticated, service_role;

-- ── 3. Réserver les devis à prolonger ────────────────────────────────────────────────────────────────────────
-- Choisit les devis et les inscrit au journal d'un seul geste. L'edge n'envoie à Pennylane que ce qui est rendu ici.
-- p_essai : limite le passage à CE devis, même réglage éteint (premier essai réel). Toutes les autres règles tiennent.
-- Les colonnes rendues ont d'autres noms que celles de la table : homonymes, ON CONFLICT serait ambigu (42702).
CREATE OR REPLACE FUNCTION public.pennylane_devis_prolonger_reserver(
  p_org_id uuid,
  p_limite integer DEFAULT 40,
  p_essai  bigint  DEFAULT NULL
)
RETURNS TABLE (prolongation_id bigint, devis_pl_id bigint, echeance_avant date, echeance_visee date, montant_ht numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_jour    date := (now() AT TIME ZONE 'Europe/Paris')::date;  -- le jour du client, pas celui du serveur (UTC)
  v_reglage jsonb;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'parametres_invalides';
  END IF;

  SELECT o.settings -> 'pennylane' INTO v_reglage FROM core.organizations o WHERE o.id = p_org_id;
  IF (v_reglage -> 'enabled' = 'true'::jsonb) IS NOT TRUE THEN RETURN; END IF;
  IF p_essai IS NULL AND (v_reglage -> 'devis_sans_expiration' = 'true'::jsonb) IS NOT TRUE THEN RETURN; END IF;

  -- Réservations restées ouvertes (edge coupée en route). La copie locale dit si Pennylane avait pris la date.
  UPDATE majordhome.pennylane_devis_prolongations p
     SET resultat   = CASE WHEN q.deadline = p.nouvelle_echeance THEN 'prolonge' ELSE 'interrompu' END,
         raison     = CASE WHEN q.deadline = p.nouvelle_echeance THEN 'constate_ensuite' END,
         termine_at = now()
    FROM majordhome.pennylane_quotes q
   WHERE p.org_id = p_org_id AND p.resultat = 'en_cours' AND p.reserve_at < now() - interval '1 hour'
     AND q.org_id = p.org_id AND q.pennylane_quote_id = p.pennylane_quote_id;

  -- Un montant changé par une modification de date est impossible en théorie : on arrête tout pendant 24 heures.
  IF EXISTS (SELECT 1 FROM majordhome.pennylane_devis_prolongations p
              WHERE p.org_id = p_org_id AND p.resultat = 'echec' AND p.raison = 'montant_different'
                AND p.termine_at > now() - interval '24 hours') THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH a_prolonger AS (
    SELECT q.pennylane_quote_id AS devis, q.quote_number AS numero, q.deadline AS echeance, q.amount_ht AS montant
    FROM majordhome.pennylane_quotes q
    WHERE q.org_id = p_org_id
      AND (p_essai IS NULL OR q.pennylane_quote_id = p_essai)
      -- Liste fermée, et non quote_status_bucket() : la question est « ce devis peut-il expirer ? ». Un brouillon
      -- est dans le groupe « en attente » mais n'a pas été envoyé, on n'y touche pas.
      AND q.status IN ('pending', 'expired')
      AND (q.deadline <= v_jour OR (q.status = 'expired' AND q.deadline IS NULL))
      AND q.archived_at IS NULL
      AND q.missing_since IS NULL
      AND q.synced_at > now() - interval '10 minutes'          -- copie locale figée : on s'abstient
      -- Déjà réservé (sinon un passage coupé bloquerait les suivants sur les mêmes devis), ou traité depuis moins de
      -- 24 heures : ni deux écritures pour une copie en retard, ni acharnement sur un refus. Un essai peut reprendre un
      -- devis en échec, c'est un geste voulu.
      AND NOT EXISTS (
        SELECT 1 FROM majordhome.pennylane_devis_prolongations p
        WHERE p.org_id = q.org_id AND p.pennylane_quote_id = q.pennylane_quote_id
          AND (p.resultat = 'en_cours'
               OR (p.termine_at > now() - interval '24 hours'
                   AND (p.resultat = 'prolonge' OR (p.resultat = 'echec' AND p_essai IS NULL)))))
    -- D'abord ceux qui expirent ce soir, puis les plus récents.
    ORDER BY (q.status = 'pending') DESC, q.quote_date DESC NULLS LAST, q.pennylane_quote_id DESC
    LIMIT least(greatest(coalesce(p_limite, 40), 1), 100)
  ), reserves AS (
    INSERT INTO majordhome.pennylane_devis_prolongations AS j
      (org_id, pennylane_quote_id, quote_number, ancienne_echeance, nouvelle_echeance, essai)
    SELECT p_org_id, d.devis, d.numero, d.echeance, majordhome.pl_devis_nouvelle_echeance(v_jour), p_essai IS NOT NULL
    FROM a_prolonger d
    ON CONFLICT (org_id, pennylane_quote_id) WHERE (resultat = 'en_cours') DO NOTHING
    RETURNING j.id, j.pennylane_quote_id, j.ancienne_echeance, j.nouvelle_echeance
  )
  SELECT r.id, r.pennylane_quote_id, r.ancienne_echeance, r.nouvelle_echeance, d.montant
  FROM reserves r JOIN a_prolonger d ON d.devis = r.pennylane_quote_id
  ORDER BY r.id;
END;
$$;

REVOKE ALL ON FUNCTION public.pennylane_devis_prolonger_reserver(uuid, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_devis_prolonger_reserver(uuid, integer, bigint) TO service_role;

COMMENT ON FUNCTION public.pennylane_devis_prolonger_reserver(uuid, integer, bigint) IS
  'Devis Pennylane ouverts arrivés à échéance, inscrits au journal et rendus à l''edge pennylane-quotes-sweep. Rien si settings.pennylane.devis_sans_expiration n''est pas vrai, sauf essai sur un devis.';

-- ── 4. Noter le résultat ─────────────────────────────────────────────────────────────────────────────────────
-- p_rows : [{ "id", "resultat", "raison", "statut_apres" }]. Rend le nombre de réservations closes : l'edge le compare
-- à ce qu'elle a envoyé. Une réservation déjà close n'est jamais réécrite.
--   prolonge : Pennylane a pris la date ;
--   echec    : refus ou réponse inattendue, pas de nouvel essai avant 24 heures ;
--   rendu    : rien n'a été envoyé ou modifié (limite de débit, passage arrêté). La réservation est effacée : le journal
--              ne garde que de vraies tentatives, et le devis est repris au passage suivant.
CREATE OR REPLACE FUNCTION public.pennylane_devis_prolonger_noter(p_org_id uuid, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_rendus integer;
  v_clos   integer;
BEGIN
  IF p_org_id IS NULL OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'parametres_invalides';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) AS r
              WHERE (r ->> 'resultat' IN ('prolonge', 'echec', 'rendu')) IS NOT TRUE) THEN
    RAISE EXCEPTION 'resultat_inconnu';
  END IF;

  DELETE FROM majordhome.pennylane_devis_prolongations p
   USING jsonb_to_recordset(p_rows) AS r(id bigint, resultat text)
   WHERE p.id = r.id AND p.org_id = p_org_id AND p.resultat = 'en_cours' AND r.resultat = 'rendu';
  GET DIAGNOSTICS v_rendus = ROW_COUNT;

  UPDATE majordhome.pennylane_devis_prolongations p
     SET resultat     = r.resultat,
         raison       = left(NULLIF(r.raison, ''), 300),
         statut_apres = left(NULLIF(r.statut_apres, ''), 40),
         termine_at   = now()
    FROM jsonb_to_recordset(p_rows) AS r(id bigint, resultat text, raison text, statut_apres text)
   WHERE p.id = r.id AND p.org_id = p_org_id AND p.resultat = 'en_cours' AND r.resultat <> 'rendu';
  GET DIAGNOSTICS v_clos = ROW_COUNT;

  RETURN v_rendus + v_clos;
END;
$$;

REVOKE ALL ON FUNCTION public.pennylane_devis_prolonger_noter(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_devis_prolonger_noter(uuid, jsonb) TO service_role;

-- ── Vérification après application (lecture seule) ───────────────────────────────────────────────────────────
-- Attendu : table et vue présentes, rls vrai, les quatre « ouvert » faux, les deux « serveur » vrais, 0 ligne.
--   SELECT to_regclass('majordhome.pennylane_devis_prolongations') AS table_journal,
--          to_regclass('public.majordhome_pennylane_devis_prolongations') AS vue,
--          (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.pennylane_devis_prolongations'::regclass) AS rls,
--          has_function_privilege('anon', 'public.pennylane_devis_prolonger_reserver(uuid,integer,bigint)', 'execute') AS ouvert_anon,
--          has_function_privilege('authenticated', 'public.pennylane_devis_prolonger_reserver(uuid,integer,bigint)', 'execute') AS ouvert_membre,
--          has_function_privilege('authenticated', 'public.pennylane_devis_prolonger_noter(uuid,jsonb)', 'execute') AS ouvert_membre_noter,
--          has_table_privilege('authenticated', 'majordhome.pennylane_devis_prolongations', 'insert') AS ouvert_ecriture,
--          has_function_privilege('service_role', 'public.pennylane_devis_prolonger_reserver(uuid,integer,bigint)', 'execute') AS serveur_reserver,
--          has_function_privilege('service_role', 'public.pennylane_devis_prolonger_noter(uuid,jsonb)', 'execute') AS serveur_noter,
--          (SELECT count(*) FROM majordhome.pennylane_devis_prolongations) AS lignes;
