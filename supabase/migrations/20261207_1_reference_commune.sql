-- 20261207_1_reference_commune.sql
-- Référence commune des appareils (étiquetage des documents, tranche 1) : marques, modèles (familles et variantes),
-- électroniques, composants, leurs liens et les alias de recherche. Données de la PLATEFORME (pas d'org_id) : lues
-- par tout membre actif d'une entreprise de Majord'home, écrites par le seul chargeur service_role.
-- Ajoute aussi equipment_models.ref_modele (rattachement d'un modèle relevé chez un fabricant à la référence).
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.1 et § 6.
--
-- RETOUR ARRIÈRE :
--   DROP TRIGGER IF EXISTS equipment_models_ref_modele ON majordhome.equipment_models;
--   DROP FUNCTION IF EXISTS majordhome.equipment_models_poser_ref_modele();
--   ALTER TABLE majordhome.equipment_models DROP COLUMN IF EXISTS ref_modele;
--   DROP FUNCTION IF EXISTS public.ref_reference_charger(jsonb);
--   DROP TABLE IF EXISTS majordhome.ref_alias, majordhome.ref_modele_composants, majordhome.ref_modele_electroniques,
--     majordhome.ref_composants, majordhome.ref_electroniques, majordhome.ref_modeles, majordhome.ref_marques;
--   DROP FUNCTION IF EXISTS majordhome.ref_alias_poser_cle();
--   DROP FUNCTION IF EXISTS majordhome.ref_cle_nom(text);
--
-- Appliquée sur le oui d'Eric, après essai annulé (harnais assert-reference-commune.sql).

-- ── Normaliseur : même règle que `cleNom` côté JS (minuscules, sans accent, « + » → « plus », le reste → espace) ──
CREATE OR REPLACE FUNCTION majordhome.ref_cle_nom(p_texte text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT btrim(regexp_replace(replace(lower(public.unaccent(coalesce(p_texte, ''))), '+', ' plus'), '[^a-z0-9]+', ' ', 'g'));
$$;
COMMENT ON FUNCTION majordhome.ref_cle_nom(text) IS 'Clé de recherche d''un nom d''appareil : minuscules, sans accent, + devient « plus », tout autre signe devient une espace, espaces réduites. Jumeau SQL de cleNom (src/lib/documents).';
REVOKE EXECUTE ON FUNCTION majordhome.ref_cle_nom(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.ref_cle_nom(text) TO authenticated, service_role;

-- ── Tables ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS majordhome.ref_marques (
  cle        text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  libelle    text NOT NULL,
  metiers    text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS majordhome.ref_modeles (
  cle         text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  marque      text NOT NULL REFERENCES majordhome.ref_marques(cle),
  libelle     text NOT NULL,
  metier      text NOT NULL,
  famille     text NULL REFERENCES majordhome.ref_modeles(cle),
  est_famille boolean NOT NULL DEFAULT false,
  actif       boolean NOT NULL DEFAULT true,
  annees      int4range NULL,
  releve_cle  text NULL UNIQUE,
  photo_path  text NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_modeles_famille_pas_soi CHECK (famille IS NULL OR famille <> cle),
  CONSTRAINT ref_modeles_cle_prefixee CHECK (left(cle, length(marque) + 1) = marque || '_')
);
CREATE INDEX IF NOT EXISTS ref_modeles_marque_idx ON majordhome.ref_modeles (marque);
CREATE INDEX IF NOT EXISTS ref_modeles_famille_idx ON majordhome.ref_modeles (famille) WHERE famille IS NOT NULL;

CREATE TABLE IF NOT EXISTS majordhome.ref_electroniques (
  cle        text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  libelle    text NOT NULL,
  fabricant  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS majordhome.ref_composants (
  cle        text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  nature     text NOT NULL CHECK (nature IN ('radiocommande','motoreducteur','module_wifi','allumeur','autre')),
  libelle    text NOT NULL,
  fabricant  text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS majordhome.ref_modele_electroniques (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modele      text NOT NULL REFERENCES majordhome.ref_modeles(cle),
  electronique text NOT NULL REFERENCES majordhome.ref_electroniques(cle),
  serie_min   bigint NULL,
  serie_max   bigint NULL,
  annee_min   int NULL,
  annee_max   int NULL,
  source      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_modele_electroniques_unique UNIQUE NULLS NOT DISTINCT (modele, electronique, serie_min, serie_max)
);

CREATE TABLE IF NOT EXISTS majordhome.ref_modele_composants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modele      text NOT NULL REFERENCES majordhome.ref_modeles(cle),
  composant   text NOT NULL REFERENCES majordhome.ref_composants(cle),
  serie_min   bigint NULL,
  serie_max   bigint NULL,
  annee_min   int NULL,
  annee_max   int NULL,
  source      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_modele_composants_unique UNIQUE NULLS NOT DISTINCT (modele, composant, serie_min, serie_max)
);

CREATE TABLE IF NOT EXISTS majordhome.ref_alias (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nature    text NOT NULL CHECK (nature IN ('marque','modele','electronique','composant')),
  cible     text NOT NULL,
  texte     text NOT NULL,
  texte_cle text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_alias_unique UNIQUE (nature, texte_cle, cible)
);
CREATE INDEX IF NOT EXISTS ref_alias_recherche_idx ON majordhome.ref_alias (nature, texte_cle);

-- texte_cle toujours posé par la base, jamais par l'appelant
CREATE OR REPLACE FUNCTION majordhome.ref_alias_poser_cle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  NEW.texte_cle := majordhome.ref_cle_nom(NEW.texte);
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.ref_alias_poser_cle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ref_alias_poser_cle ON majordhome.ref_alias;
CREATE TRIGGER ref_alias_poser_cle BEFORE INSERT OR UPDATE OF texte ON majordhome.ref_alias
  FOR EACH ROW EXECUTE FUNCTION majordhome.ref_alias_poser_cle();

-- ── RLS : lecture par un membre actif d'une entreprise de Majord'home (même jointure que rag_peut_lire, couche
--    commune : core.organization_members est partagée avec les autres applications de l'instance). Aucune écriture. ──
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ref_marques','ref_modeles','ref_electroniques','ref_composants',
                           'ref_modele_electroniques','ref_modele_composants','ref_alias'] LOOP
    EXECUTE format('ALTER TABLE majordhome.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON majordhome.%I', t || '_select', t);
    EXECUTE format($p$CREATE POLICY %I ON majordhome.%I FOR SELECT USING (
        auth.uid() IS NOT NULL
        AND EXISTS (SELECT 1 FROM core.organization_members om
                    JOIN majordhome.organizations mo ON mo.core_org_id = om.org_id
                    WHERE om.user_id = auth.uid() AND om.status = 'active'))$p$, t || '_select', t);
    EXECUTE format('REVOKE ALL ON majordhome.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON majordhome.%I TO authenticated, service_role', t);
  END LOOP;
END $$;

-- ── equipment_models.ref_modele + déclencheur de rattachement ──
-- La clé de marque est recalculée ici (equipment_models_set_keys, qui pose brand_key, passe après ce déclencheur).────────────────────────────────────────────
ALTER TABLE majordhome.equipment_models
  ADD COLUMN IF NOT EXISTS ref_modele text NULL REFERENCES majordhome.ref_modeles(cle);
CREATE INDEX IF NOT EXISTS equipment_models_ref_modele_idx ON majordhome.equipment_models (ref_modele) WHERE ref_modele IS NOT NULL;

CREATE OR REPLACE FUNCTION majordhome.equipment_models_poser_ref_modele()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF NEW.origin = 'releve_fabricant' AND NEW.ref_modele IS NULL THEN
    SELECT r.cle INTO NEW.ref_modele
      FROM majordhome.ref_modeles r
     WHERE r.releve_cle = majordhome.equipment_model_key(NEW.brand) || ':' || NEW.source_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.equipment_models_poser_ref_modele() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS equipment_models_ref_modele ON majordhome.equipment_models;
CREATE TRIGGER equipment_models_ref_modele BEFORE INSERT OR UPDATE OF source_id, brand, brand_key ON majordhome.equipment_models
  FOR EACH ROW EXECUTE FUNCTION majordhome.equipment_models_poser_ref_modele();

-- ── Chargeur : upsert par clé, n'efface jamais rien, puis rattache les modèles relevés ────────────────────────
-- Lot : { marques, modeles, electroniques, composants, liens_electroniques, liens_composants, alias } (tableaux).
-- Compteurs rendus = éléments du lot par table (un lot rejoué rend les mêmes), plus equipment_models_rattaches =
-- nombre TOTAL d'equipment_models relevés rattachés à une référence après le chargement.
CREATE OR REPLACE FUNCTION public.ref_reference_charger(p_lot jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_rattaches int;
BEGIN
  IF (p_lot IS NOT NULL AND jsonb_typeof(p_lot) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'lot_invalide' USING ERRCODE = '22023';
  END IF;

  -- jamais de changement de marque d'un modèle existant
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_lot->'modeles', '[]'::jsonb)) x
              JOIN majordhome.ref_modeles m ON m.cle = x->>'cle'
             WHERE m.marque IS DISTINCT FROM x->>'marque') THEN
    RAISE EXCEPTION 'marque_modifiee' USING ERRCODE = 'P0001';
  END IF;

  -- Champs facultatifs : une clé absente du lot garde la valeur actuelle (COALESCE), jamais un NULL écrit.
  INSERT INTO majordhome.ref_marques (cle, libelle, metiers)
  SELECT x->>'cle', x->>'libelle',
         COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(x->'metiers', '[]'::jsonb))), '{}')
    FROM jsonb_array_elements(COALESCE(p_lot->'marques', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET libelle = EXCLUDED.libelle,
    metiers = CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_lot->'marques') y
                                 WHERE y->>'cle' = ref_marques.cle AND y ? 'metiers')
                   THEN EXCLUDED.metiers ELSE ref_marques.metiers END,
    updated_at = now();

  -- modèles : d'abord sans famille (une famille peut venir après sa variante dans le lot), puis la famille
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier, est_famille, actif, annees, releve_cle, photo_path)
  SELECT x->>'cle', x->>'marque', x->>'libelle', x->>'metier',
         COALESCE((x->>'est_famille')::boolean, false), COALESCE((x->>'actif')::boolean, true),
         NULLIF(x->>'annees', '')::int4range, NULLIF(x->>'releve_cle', ''), NULLIF(x->>'photo_path', '')
    FROM jsonb_array_elements(COALESCE(p_lot->'modeles', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET libelle = EXCLUDED.libelle, metier = EXCLUDED.metier,
    est_famille = CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_lot->'modeles') y WHERE y->>'cle' = ref_modeles.cle AND y ? 'est_famille')
                       THEN EXCLUDED.est_famille ELSE ref_modeles.est_famille END,
    actif = CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_lot->'modeles') y WHERE y->>'cle' = ref_modeles.cle AND y ? 'actif')
                 THEN EXCLUDED.actif ELSE ref_modeles.actif END,
    annees = COALESCE(EXCLUDED.annees, ref_modeles.annees),
    releve_cle = COALESCE(EXCLUDED.releve_cle, ref_modeles.releve_cle),
    photo_path = COALESCE(EXCLUDED.photo_path, ref_modeles.photo_path),
    updated_at = now();
  UPDATE majordhome.ref_modeles m SET famille = NULLIF(x->>'famille', '')
    FROM jsonb_array_elements(COALESCE(p_lot->'modeles', '[]'::jsonb)) x
   WHERE m.cle = x->>'cle' AND x ? 'famille' AND m.famille IS DISTINCT FROM NULLIF(x->>'famille', '');

  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant)
  SELECT x->>'cle', x->>'libelle', x->>'fabricant'
    FROM jsonb_array_elements(COALESCE(p_lot->'electroniques', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET libelle = EXCLUDED.libelle, fabricant = EXCLUDED.fabricant, updated_at = now();

  INSERT INTO majordhome.ref_composants (cle, nature, libelle, fabricant)
  SELECT x->>'cle', x->>'nature', x->>'libelle', NULLIF(x->>'fabricant', '')
    FROM jsonb_array_elements(COALESCE(p_lot->'composants', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET nature = EXCLUDED.nature, libelle = EXCLUDED.libelle,
    fabricant = COALESCE(EXCLUDED.fabricant, ref_composants.fabricant), updated_at = now();

  INSERT INTO majordhome.ref_modele_electroniques (modele, electronique, serie_min, serie_max, annee_min, annee_max, source)
  SELECT x->>'modele', x->>'electronique', (x->>'serie_min')::bigint, (x->>'serie_max')::bigint,
         (x->>'annee_min')::int, (x->>'annee_max')::int, x->>'source'
    FROM jsonb_array_elements(COALESCE(p_lot->'liens_electroniques', '[]'::jsonb)) x
  ON CONFLICT ON CONSTRAINT ref_modele_electroniques_unique DO UPDATE SET
    annee_min = COALESCE(EXCLUDED.annee_min, ref_modele_electroniques.annee_min),
    annee_max = COALESCE(EXCLUDED.annee_max, ref_modele_electroniques.annee_max),
    source = EXCLUDED.source;

  INSERT INTO majordhome.ref_modele_composants (modele, composant, serie_min, serie_max, annee_min, annee_max, source)
  SELECT x->>'modele', x->>'composant', (x->>'serie_min')::bigint, (x->>'serie_max')::bigint,
         (x->>'annee_min')::int, (x->>'annee_max')::int, x->>'source'
    FROM jsonb_array_elements(COALESCE(p_lot->'liens_composants', '[]'::jsonb)) x
  ON CONFLICT ON CONSTRAINT ref_modele_composants_unique DO UPDATE SET
    annee_min = COALESCE(EXCLUDED.annee_min, ref_modele_composants.annee_min),
    annee_max = COALESCE(EXCLUDED.annee_max, ref_modele_composants.annee_max),
    source = EXCLUDED.source;

  -- texte_cle est posé par le déclencheur ; la clé d'unicité porte dessus, on la calcule donc ici aussi
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle)
  SELECT x->>'nature', x->>'cible', x->>'texte', majordhome.ref_cle_nom(x->>'texte')
    FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
  ON CONFLICT ON CONSTRAINT ref_alias_unique DO UPDATE SET texte = EXCLUDED.texte;

  UPDATE majordhome.equipment_models em SET ref_modele = r.cle
    FROM majordhome.ref_modeles r
   WHERE em.ref_modele IS NULL AND em.origin = 'releve_fabricant'
     AND r.releve_cle = majordhome.equipment_model_key(em.brand) || ':' || em.source_id;

  SELECT count(*) INTO v_rattaches FROM majordhome.equipment_models
   WHERE origin = 'releve_fabricant' AND ref_modele IS NOT NULL;

  RETURN jsonb_build_object(
    'marques', jsonb_array_length(COALESCE(p_lot->'marques', '[]'::jsonb)),
    'modeles', jsonb_array_length(COALESCE(p_lot->'modeles', '[]'::jsonb)),
    'electroniques', jsonb_array_length(COALESCE(p_lot->'electroniques', '[]'::jsonb)),
    'composants', jsonb_array_length(COALESCE(p_lot->'composants', '[]'::jsonb)),
    'liens_electroniques', jsonb_array_length(COALESCE(p_lot->'liens_electroniques', '[]'::jsonb)),
    'liens_composants', jsonb_array_length(COALESCE(p_lot->'liens_composants', '[]'::jsonb)),
    'alias', jsonb_array_length(COALESCE(p_lot->'alias', '[]'::jsonb)),
    'equipment_models_rattaches', v_rattaches);
END;
$$;
COMMENT ON FUNCTION public.ref_reference_charger(jsonb) IS 'Référence commune : charge un lot (marques, modèles, électroniques, composants, liens, alias) par upsert sur la clé, sans jamais rien effacer, puis rattache les equipment_models relevés. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) TO service_role;
