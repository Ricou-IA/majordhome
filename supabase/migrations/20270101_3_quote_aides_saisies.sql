-- 20270101_3_quote_aides_saisies.sql — saisie du calcul des aides, gardée avec le devis (Eric, 2026-12-22 : « il faudrait
-- garder la saisie initiale », « revenu compris »).
--
-- La saisie porte le revenu fiscal du foyer : elle ne va PAS dans `quotes`, que tout membre de l'organisation et
-- `baikal_reader` peuvent lire. Table à part, lue et écrite par qui peut faire des devis (role_can), effacée avec le devis.
-- Aucune vue publique (l'assistant IA interroge les vues) et aucun droit au service_role : deux fonctions INVOKER, la RLS
-- décide. Table non suivie par le journal d'audit : ne pas y poser `audit_row_change`, il recopierait le revenu.

CREATE TABLE IF NOT EXISTS majordhome.quote_aides_saisies (
  quote_id   uuid PRIMARY KEY REFERENCES majordhome.quotes(id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  saisie     jsonb NOT NULL CHECK (jsonb_typeof(saisie) = 'object' AND length(saisie::text) <= 4000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.quote_aides_saisies IS
  'Saisie du calcul des aides d''un devis, revenu fiscal compris. Donnée sensible : jamais dans une vue, un export ou un journal.';

ALTER TABLE majordhome.quote_aides_saisies ENABLE ROW LEVEL SECURITY;

-- Les droits par défaut du schéma donnent la lecture à baikal_reader : retirée ici.
REVOKE ALL ON majordhome.quote_aides_saisies FROM PUBLIC, anon, service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.quote_aides_saisies FROM baikal_reader;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.quote_aides_saisies TO authenticated;

DROP POLICY IF EXISTS quote_aides_saisies_devis ON majordhome.quote_aides_saisies;
CREATE POLICY quote_aides_saisies_devis ON majordhome.quote_aides_saisies FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'devis', 'create') OR majordhome.role_can(org_id, 'devis', 'edit'))
  WITH CHECK (
    (majordhome.role_can(org_id, 'devis', 'create') OR majordhome.role_can(org_id, 'devis', 'edit'))
    AND EXISTS (SELECT 1 FROM majordhome.quotes q WHERE q.id = quote_id AND q.org_id = quote_aides_saisies.org_id)
  );

CREATE OR REPLACE FUNCTION public.quote_aides_lire(p_org_id uuid, p_quote_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = majordhome, public
AS $$
  SELECT s.saisie FROM majordhome.quote_aides_saisies s WHERE s.org_id = p_org_id AND s.quote_id = p_quote_id;
$$;

-- p_saisie NULL : la prime a été retirée du devis, sa saisie part avec.
CREATE OR REPLACE FUNCTION public.quote_aides_enregistrer(p_org_id uuid, p_quote_id uuid, p_saisie jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = majordhome, public
AS $$
BEGIN
  IF p_saisie IS NULL OR jsonb_typeof(p_saisie) = 'null' THEN
    DELETE FROM majordhome.quote_aides_saisies WHERE org_id = p_org_id AND quote_id = p_quote_id;
    RETURN;
  END IF;
  INSERT INTO majordhome.quote_aides_saisies AS s (quote_id, org_id, saisie)
  VALUES (p_quote_id, p_org_id, p_saisie)
  ON CONFLICT (quote_id) DO UPDATE SET saisie = EXCLUDED.saisie, updated_at = now() WHERE s.org_id = EXCLUDED.org_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.quote_aides_lire(uuid, uuid) FROM PUBLIC, anon, service_role;
REVOKE EXECUTE ON FUNCTION public.quote_aides_enregistrer(uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.quote_aides_lire(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_aides_enregistrer(uuid, uuid, jsonb) TO authenticated;
