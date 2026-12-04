-- 20261206_1_devis_lecture_unique.sql
-- Une lecture des devis, quelle que soit leur origine (Majord'home ou Pennylane).
-- Spec : docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md (approuvée par Eric
-- le 2026-12-04) · plan : docs/superpowers/plans/2026-12-04-devis-lecture-unique.md
-- Harnais : scripts/migration-rehearsal/assert-devis-lecture-unique.sql
--
-- Pourquoi : l'assistant, interrogé sur « les devis avec des clims Hitachi », ne lisait que les lignes des devis
-- Majord'home ; les devis Pennylane n'avaient que leur en-tête en base.
--
-- Deux écrivains, une lecture :
--   - devis Majord'home (quotes / quote_lines) : inchangés, seuls modifiables ;
--   - lignes des devis Pennylane : copie en LECTURE SEULE (pennylane_quote_lines), écrite par la seule RPC
--     pennylane_quote_lines_replace (service_role, appelée par l'edge pennylane-quotes-sweep) ;
--   - deux vues communes : majordhome_quotes_all, majordhome_quote_lines_all (colonne origine, sans doublon : un
--     devis Majord'home envoyé à Pennylane compte une fois, avec SES lignes et le statut de Pennylane).
-- Règles qui mordent :
--   - aucune liste de statuts Pennylane ici : majordhome.quote_status_bucket() reste la seule définition ;
--   - prix d'achat et fournisseur absents des vues communes (ils restent dans majordhome_quote_lines) ;
--   - les lignes Pennylane se lisent sous role_can(org, 'devis', 'view') (décision d'Eric) ; les devis natifs et les
--     en-têtes Pennylane restent lisibles par tout membre (alignement prévu dans un passage à part) ;
--   - un devis n'est jamais effacé quand il disparaît de Pennylane (missing_since).
--
-- Retour arrière :
--   DROP VIEW IF EXISTS public.majordhome_quote_lines_all, public.majordhome_quotes_all;
--   DROP FUNCTION IF EXISTS public.pennylane_quote_lines_replace(uuid, jsonb), public.pennylane_quote_lines_mark_error(uuid, bigint, text),
--     public.pennylane_quotes_lines_due(uuid, integer), majordhome.devis_natif_lie(uuid, bigint), majordhome.devis_statut_commun(text, text);
--   DROP TABLE IF EXISTS majordhome.pennylane_quote_lines;
--   ALTER TABLE majordhome.pennylane_quotes DROP COLUMN IF EXISTS lines_synced_at, DROP COLUMN IF EXISTS lines_pl_updated_at,
--     DROP COLUMN IF EXISTS lines_error, DROP COLUMN IF EXISTS lines_tried_at;

-- ── 1. État du relevé, par devis ─────────────────────────────────────────────────────────────────────────────
-- La vue majordhome_pennylane_quotes (miroir simple) n'est pas recréée : ces colonnes ne servent qu'au relevé.
-- pennylane_quotes_upsert_batch liste ses colonnes : elle ne les touche pas.
ALTER TABLE majordhome.pennylane_quotes
  ADD COLUMN IF NOT EXISTS lines_synced_at     timestamptz,  -- dernier relevé réussi des lignes
  ADD COLUMN IF NOT EXISTS lines_pl_updated_at timestamptz,  -- pl_updated_at du devis au moment de ce relevé
  ADD COLUMN IF NOT EXISTS lines_error         text,         -- code du dernier échec (NULL sinon)
  ADD COLUMN IF NOT EXISTS lines_tried_at      timestamptz;  -- dernier essai, réussi ou non

-- ── 2. Lignes des devis Pennylane (miroir en lecture seule) ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS majordhome.pennylane_quote_lines (
  org_id               uuid        NOT NULL,
  pennylane_quote_id   bigint      NOT NULL,
  pennylane_line_id    bigint      NOT NULL,  -- id de la ligne, ou de la section
  line_type            text        NOT NULL CHECK (line_type IN ('product', 'section_title')),
  sort_order           integer     NOT NULL,  -- ordre du PDF, calculé par le relevé (src/lib/pennylaneLignesDevis.js)
  section_rank         integer,
  designation          text        NOT NULL DEFAULT '',
  description          text,
  unit                 text,
  quantity             numeric,
  unit_price_ht        numeric,
  discount_type        text,
  discount_value       numeric,
  vat_code             text,                  -- code Pennylane brut (FR_200…)
  tva_rate             numeric,               -- taux lu dans le code ; NULL si inconnu, jamais 0 deviné
  total_ht             numeric,
  total_tva            numeric,
  total_ttc            numeric,
  pennylane_product_id bigint,
  pl_updated_at        timestamptz,
  synced_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, pennylane_quote_id, line_type, pennylane_line_id),
  FOREIGN KEY (org_id, pennylane_quote_id)
    REFERENCES majordhome.pennylane_quotes (org_id, pennylane_quote_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pl_quote_lines_ordre
  ON majordhome.pennylane_quote_lines (org_id, pennylane_quote_id, sort_order);

ALTER TABLE majordhome.pennylane_quote_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pennylane_quote_lines_select ON majordhome.pennylane_quote_lines;
CREATE POLICY pennylane_quote_lines_select ON majordhome.pennylane_quote_lines
  FOR SELECT TO authenticated
  USING (majordhome.role_can(org_id, 'devis', 'view') IS TRUE);

-- Aucune écriture hors de la RPC : retirer ce que l'ACL par défaut du schéma accorde à authenticated.
REVOKE ALL ON majordhome.pennylane_quote_lines FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON majordhome.pennylane_quote_lines FROM authenticated;
GRANT SELECT ON majordhome.pennylane_quote_lines TO authenticated, service_role;

COMMENT ON TABLE majordhome.pennylane_quote_lines IS
  'Lignes des devis Pennylane, copie en lecture seule (sections = lignes section_title). Écrivain unique : public.pennylane_quote_lines_replace (edge pennylane-quotes-sweep). Lecture commune : public.majordhome_quote_lines_all.';

-- ── 3. Règles partagées par la vue et le relevé ──────────────────────────────────────────────────────────────
-- Un devis Pennylane est « lié » à un devis Majord'home quand l'un des deux liens écrits par pushQuote le désigne :
-- quotes.pennylane_quote_id OU pennylane_sync (type quote). Un lien présent d'un seul côté suffit (échec partiel).
-- Le lien pennylane_sync ne compte que si le devis Majord'home existe encore : supprimer un devis envoyé laisse sa
-- ligne pennylane_sync (pas de clé étrangère), et le devis Pennylane disparaîtrait sinon des vues et du relevé.
-- Volontairement SANS clause SET (noms entièrement qualifiés, SECURITY INVOKER) : PostgreSQL peut ainsi l'insérer
-- dans les vues et en faire une anti-jointure, au lieu d'un appel par ligne.
CREATE OR REPLACE FUNCTION majordhome.devis_natif_lie(p_org_id uuid, p_pennylane_quote_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
           SELECT 1 FROM majordhome.quotes q
           WHERE q.org_id = p_org_id AND q.pennylane_quote_id = p_pennylane_quote_id::text)
      OR EXISTS (
           SELECT 1 FROM majordhome.pennylane_sync s
           JOIN majordhome.quotes q ON q.id = s.local_id AND q.org_id = s.org_id
           WHERE s.org_id = p_org_id AND s.entity_type = 'quote' AND s.pennylane_id = p_pennylane_quote_id);
$$;

COMMENT ON FUNCTION majordhome.devis_natif_lie(uuid, bigint) IS
  'Vrai si un devis Majord''home de l''organisation porte ce devis Pennylane (quotes.pennylane_quote_id ou pennylane_sync type quote). Anti-doublon de majordhome_quotes_all et du relevé des lignes. SECURITY INVOKER.';

-- Statut commun : brouillon | en_attente | valide | refuse | autre. Un statut Pennylane connu fait foi (devis
-- Pennylane, ou devis Majord'home envoyé) et passe par quote_status_bucket ; sinon le statut natif.
-- Seule définition du statut natif.
CREATE OR REPLACE FUNCTION majordhome.devis_statut_commun(p_statut_natif text, p_statut_pennylane text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_statut_pennylane IS NOT NULL THEN
      CASE majordhome.quote_status_bucket(p_statut_pennylane)
        WHEN 'pending'   THEN 'en_attente'
        WHEN 'validated' THEN 'valide'
        WHEN 'refused'   THEN 'refuse'
        ELSE 'autre'
      END
    ELSE
      CASE p_statut_natif
        WHEN 'brouillon' THEN 'brouillon'
        WHEN 'envoye'    THEN 'en_attente'
        WHEN 'accepte'   THEN 'valide'
        WHEN 'refuse'    THEN 'refuse'
        ELSE 'autre'
      END
  END;
$$;

COMMENT ON FUNCTION majordhome.devis_statut_commun(text, text) IS
  'Statut commun d''un devis (brouillon | en_attente | valide | refuse | autre) : statut Pennylane via quote_status_bucket s''il est connu, sinon statut natif. Seule définition du statut natif.';

-- ── 4. Écriture des lignes (service_role seul) ───────────────────────────────────────────────────────────────
-- p_rows = [{ pennylane_quote_id, pl_updated_at, lignes: [LigneMiroir…] }] ; par devis : DELETE puis INSERT,
-- état du relevé posé. Tout ou rien pour le lot (un lot refusé est rejoué devis par devis par l'edge).
CREATE OR REPLACE FUNCTION public.pennylane_quote_lines_replace(p_org_id uuid, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  d jsonb;
  v_id bigint;
  v_n integer := 0;
BEGIN
  IF p_org_id IS NULL OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'parametres_invalides';
  END IF;

  FOR d IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_id := (d->>'pennylane_quote_id')::bigint;
    IF EXISTS (SELECT 1 FROM majordhome.pennylane_quotes q
               WHERE q.org_id = p_org_id AND q.pennylane_quote_id = v_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'devis_inconnu' USING DETAIL = format('devis Pennylane %s', v_id);
    END IF;

    DELETE FROM majordhome.pennylane_quote_lines WHERE org_id = p_org_id AND pennylane_quote_id = v_id;

    INSERT INTO majordhome.pennylane_quote_lines (
      org_id, pennylane_quote_id, pennylane_line_id, line_type, sort_order, section_rank, designation, description,
      unit, quantity, unit_price_ht, discount_type, discount_value, vat_code, tva_rate, total_ht, total_tva,
      total_ttc, pennylane_product_id, pl_updated_at, synced_at)
    SELECT p_org_id, v_id,
           (l->>'pennylane_line_id')::bigint,
           l->>'line_type',
           (l->>'sort_order')::integer,
           NULLIF(l->>'section_rank', '')::integer,
           coalesce(l->>'designation', ''),
           l->>'description',
           l->>'unit',
           NULLIF(l->>'quantity', '')::numeric,
           NULLIF(l->>'unit_price_ht', '')::numeric,
           l->>'discount_type',
           NULLIF(l->>'discount_value', '')::numeric,
           l->>'vat_code',
           NULLIF(l->>'tva_rate', '')::numeric,
           NULLIF(l->>'total_ht', '')::numeric,
           NULLIF(l->>'total_tva', '')::numeric,
           NULLIF(l->>'total_ttc', '')::numeric,
           NULLIF(l->>'pennylane_product_id', '')::bigint,
           NULLIF(l->>'pl_updated_at', '')::timestamptz,
           now()
    FROM jsonb_array_elements(coalesce(d->'lignes', '[]'::jsonb)) AS l;

    UPDATE majordhome.pennylane_quotes q
       SET lines_synced_at     = now(),
           lines_pl_updated_at = NULLIF(d->>'pl_updated_at', '')::timestamptz,
           lines_error         = NULL,
           lines_tried_at      = now()
     WHERE q.org_id = p_org_id AND q.pennylane_quote_id = v_id;

    v_n := v_n + 1;
  END LOOP;

  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.pennylane_quote_lines_replace(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_quote_lines_replace(uuid, jsonb) TO service_role;

-- Un échec de lecture est noté, les lignes déjà connues restent.
CREATE OR REPLACE FUNCTION public.pennylane_quote_lines_mark_error(p_org_id uuid, p_pennylane_quote_id bigint, p_code text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  UPDATE majordhome.pennylane_quotes q
     SET lines_error = left(coalesce(p_code, 'erreur'), 80),
         lines_tried_at = now()
   WHERE q.org_id = p_org_id AND q.pennylane_quote_id = p_pennylane_quote_id;
$$;

REVOKE ALL ON FUNCTION public.pennylane_quote_lines_mark_error(uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_quote_lines_mark_error(uuid, bigint, text) TO service_role;

-- Devis dont les lignes sont à relever : jamais relevés ou modifiés depuis (plus récents d'abord), puis le filet
-- (en attente, lignes de plus de 7 jours — modifier une ligne ne change peut-être pas updated_at chez Pennylane).
-- Un devis en échec n'est retenté qu'une heure après. Les devis Majord'home liés sont sautés (leurs lignes font foi).
CREATE OR REPLACE FUNCTION public.pennylane_quotes_lines_due(p_org_id uuid, p_limit integer)
RETURNS TABLE (pennylane_quote_id bigint, pl_updated_at timestamptz, amount_ht numeric)
LANGUAGE sql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT q.pennylane_quote_id, q.pl_updated_at, q.amount_ht
  FROM majordhome.pennylane_quotes q
  WHERE q.org_id = p_org_id
    AND q.missing_since IS NULL
    AND NOT majordhome.devis_natif_lie(q.org_id, q.pennylane_quote_id)
    AND NOT (q.lines_error IS NOT NULL AND q.lines_tried_at > now() - interval '1 hour')
    AND (
      q.lines_synced_at IS NULL
      OR q.lines_pl_updated_at IS DISTINCT FROM q.pl_updated_at
      OR (majordhome.quote_status_bucket(q.status) = 'pending' AND q.lines_synced_at < now() - interval '7 days')
    )
  ORDER BY
    (q.lines_synced_at IS NOT NULL AND q.lines_pl_updated_at IS NOT DISTINCT FROM q.pl_updated_at),  -- filet en dernier
    q.pl_updated_at DESC NULLS LAST,
    q.pennylane_quote_id DESC
  LIMIT least(greatest(coalesce(p_limit, 30), 1), 100);
$$;

REVOKE ALL ON FUNCTION public.pennylane_quotes_lines_due(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_quotes_lines_due(uuid, integer) TO service_role;

-- ── 5. Vue commune des devis ─────────────────────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.majordhome_quote_lines_all;
DROP VIEW IF EXISTS public.majordhome_quotes_all;

CREATE VIEW public.majordhome_quotes_all WITH (security_invoker = true) AS
WITH natifs AS (
  SELECT q.*,
         coalesce(
           CASE WHEN q.pennylane_quote_id ~ '^[0-9]+$' THEN q.pennylane_quote_id::bigint END,
           (SELECT s.pennylane_id FROM majordhome.pennylane_sync s
             WHERE s.org_id = q.org_id AND s.entity_type = 'quote' AND s.local_id = q.id
             ORDER BY s.updated_at DESC NULLS LAST LIMIT 1)
         ) AS pl_id
  FROM majordhome.quotes q
)
SELECT
  'mdh:' || n.id::text                                   AS cle,
  'majordhome'::text                                     AS origine,
  n.org_id,
  n.id                                                   AS quote_id,
  n.pl_id                                                AS pennylane_quote_id,
  n.quote_number,
  n.subject,
  (coalesce(n.sent_at, n.created_at) AT TIME ZONE 'Europe/Paris')::date AS quote_date,
  n.validity_date,
  n.total_ht,
  n.total_ttc,
  coalesce(p.status, n.status)                           AS status_source,
  majordhome.devis_statut_commun(n.status, p.status)     AS statut,
  n.client_id,
  n.lead_id,
  n.intervention_id,
  true                                                   AS lignes_connues,
  p.missing_since                                        AS supprime_dans_pennylane_depuis,
  n.created_at,
  n.updated_at
FROM natifs n
LEFT JOIN majordhome.pennylane_quotes p ON p.org_id = n.org_id AND p.pennylane_quote_id = n.pl_id
UNION ALL
SELECT
  'pl:' || p.pennylane_quote_id::text,
  'pennylane'::text,
  p.org_id,
  NULL::uuid,
  p.pennylane_quote_id,
  p.quote_number,
  p.pdf_invoice_subject,
  p.quote_date,
  p.deadline,
  p.amount_ht,
  p.amount_ttc,
  p.status,
  majordhome.devis_statut_commun(NULL, p.status),
  coalesce(lien.client_id, payeur.client_id),
  lien.lead_id,
  NULL::uuid,
  p.lines_synced_at IS NOT NULL,
  p.missing_since,
  p.pl_created_at,
  p.pl_updated_at
FROM majordhome.pennylane_quotes p
LEFT JOIN LATERAL (
  SELECT l.id AS lead_id, l.client_id
  FROM majordhome.lead_pennylane_quotes lpq
  JOIN majordhome.leads l ON l.id = lpq.lead_id AND coalesce(l.is_deleted, false) = false
  WHERE lpq.org_id = p.org_id AND lpq.pennylane_quote_id = p.pennylane_quote_id AND lpq.ejected_at IS NULL
  ORDER BY lpq.assigned_at DESC NULLS LAST
  LIMIT 1
) lien ON true
LEFT JOIN LATERAL (
  -- client du payeur Pennylane, seulement s'il n'y a qu'une fiche : jamais une fiche choisie au hasard
  SELECT min(s.local_id::text)::uuid AS client_id
  FROM majordhome.pennylane_sync s
  WHERE s.org_id = p.org_id AND s.entity_type = 'client' AND s.pennylane_id = p.customer_id
  HAVING count(DISTINCT s.local_id) = 1
) payeur ON true
WHERE NOT majordhome.devis_natif_lie(p.org_id, p.pennylane_quote_id);

REVOKE ALL ON public.majordhome_quotes_all FROM PUBLIC, anon;
GRANT SELECT ON public.majordhome_quotes_all TO authenticated, service_role;

COMMENT ON VIEW public.majordhome_quotes_all IS
  'Devis de toutes origines (majordhome | pennylane), une ligne par devis, sans doublon : un devis Majord''home envoyé à Pennylane compte une fois (statut de Pennylane). lignes_connues faux = contenu Pennylane pas encore relevé. Lignes : majordhome_quote_lines_all (jointure par cle).';

-- ── 6. Vue commune des lignes ────────────────────────────────────────────────────────────────────────────────
CREATE VIEW public.majordhome_quote_lines_all WITH (security_invoker = true) AS
SELECT
  'mdh:' || q.id::text                          AS cle,
  'majordhome'::text                            AS origine,
  q.org_id,
  q.id                                          AS quote_id,
  CASE WHEN q.pennylane_quote_id ~ '^[0-9]+$' THEN q.pennylane_quote_id::bigint END AS pennylane_quote_id,
  ql.sort_order,
  ql.line_type,
  (SELECT t.designation FROM majordhome.quote_lines t
    WHERE t.quote_id = ql.quote_id AND t.line_type = 'section_title' AND t.sort_order <= ql.sort_order
    ORDER BY t.sort_order DESC LIMIT 1)         AS chapitre,
  ql.designation,
  ql.description,
  ql.reference,
  ql.brand,
  ql.catalog_item_id,
  ql.quantity,
  ql.unit,
  ql.unit_price_ht,
  ql.discount_percent                           AS remise_pourcent,
  NULL::numeric                                 AS remise_montant,
  ql.tva_rate,
  ql.total_ht,
  ql.total_tva,
  ql.total_ttc
FROM majordhome.quote_lines ql
JOIN majordhome.quotes q ON q.id = ql.quote_id
UNION ALL
SELECT
  'pl:' || pl.pennylane_quote_id::text,
  'pennylane'::text,
  pl.org_id,
  NULL::uuid,
  pl.pennylane_quote_id,
  pl.sort_order,
  pl.line_type,
  (SELECT t.designation FROM majordhome.pennylane_quote_lines t
    WHERE t.org_id = pl.org_id AND t.pennylane_quote_id = pl.pennylane_quote_id
      AND t.line_type = 'section_title' AND t.section_rank = pl.section_rank
    LIMIT 1),
  pl.designation,
  pl.description,
  NULL::text,
  NULL::text,
  NULL::uuid,
  pl.quantity,
  pl.unit,
  pl.unit_price_ht,
  CASE WHEN pl.discount_type = 'relative' THEN pl.discount_value END,
  CASE WHEN pl.discount_type = 'absolute' THEN pl.discount_value END,
  pl.tva_rate,
  pl.total_ht,
  pl.total_tva,
  pl.total_ttc
FROM majordhome.pennylane_quote_lines pl
WHERE NOT majordhome.devis_natif_lie(pl.org_id, pl.pennylane_quote_id);

REVOKE ALL ON public.majordhome_quote_lines_all FROM PUBLIC, anon;
GRANT SELECT ON public.majordhome_quote_lines_all TO authenticated, service_role;

COMMENT ON VIEW public.majordhome_quote_lines_all IS
  'Lignes des devis de toutes origines (majordhome | pennylane), jointure à majordhome_quotes_all par cle. Pas de prix d''achat ni de fournisseur. Une ligne Pennylane n''a ni référence, ni marque, ni article : la marque se cherche dans designation / description.';
