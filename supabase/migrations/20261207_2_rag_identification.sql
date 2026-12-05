-- 20261207_2_rag_identification.sql
-- Étiquetage des documents, tranche 1 : fiche d'identité d'un document du RAG (cibles prises dans la référence
-- commune de 20261207_1), dépôt de l'éditeur (source sans entreprise), file d'identification (bail, jeton, essais),
-- file de validation de l'éditeur (Baikal), propositions d'ajout à la référence, journal des décisions.
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.2, 5.4, 5.6, 5.9, 6.
--
-- Mesure préalable en production (2026-12-05, lecture agrégée) : rag_documents.document_type ∈ {notice, procedure,
-- fiche_technique} ; origine ∈ {releve, depot} ; couche ∈ {commune, dossier}. Les CHECK ci-dessous les contiennent.
--
-- Règles :
--   • `rag_sources.org_id` devient facultatif, pour le seul genre `editeur` (CHECK). Tout ce qui lit rag_sources joint
--     sur `org_id = <org>` (rag_rechercher, rag_document_prioriser, documents_question_etat_client,
--     rag_documents_appareils, règle de lecture rag_sources_select) : une source de l'éditeur n'y paraît jamais.
--     rag_detacher_source ne supprime un document que s'il ne lui reste AUCUNE source : une source `editeur` le garde.
--   • Un document commun déposé par l'éditeur n'a ni entreprise ni apporteur (`apporte_par_org` NULL).
--   • Les cibles d'un document se lisent avec la même règle que le document (rag_peut_lire) ; aucune écriture hors RPC.
--   • La machine (rag_identification_ecrire) ne remplace que ses propres cibles (`indice`, `lecture`) : une cible
--     `humain` (acceptée, corrigée ou rejetée par l'éditeur) survit à toute nouvelle identification.
--   • La file de validation ne montre QUE les documents de la couche commune : l'éditeur ne lit jamais un document
--     d'entreprise. Une proposition d'ajout et le journal ne portent ni organisation ni document.
--
-- Toutes les RPC : SECURITY DEFINER, service_role seul (REVOKE FROM PUBLIC, anon, authenticated).
-- Répétition : scripts/migration-rehearsal/assert-rag-identification.sql (chaîne dans son en-tête).
--
-- RETOUR ARRIÈRE (avant toute écriture de l'éditeur ; une source `editeur` empêche le NOT NULL) :
--   DROP FUNCTION IF EXISTS public.reference_validation_agir(text, uuid, jsonb, text);
--   DROP FUNCTION IF EXISTS public.reference_validation_lister(int, uuid);
--   DROP FUNCTION IF EXISTS public.rag_identification_relancer(int);
--   DROP FUNCTION IF EXISTS public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb);
--   DROP FUNCTION IF EXISTS public.rag_identification_prendre(int);
--   DROP FUNCTION IF EXISTS public.rag_editeur_deposer(text, text, text, text, jsonb, text);
--   DROP TABLE IF EXISTS majordhome.reference_journal, majordhome.ref_propositions, majordhome.rag_document_cibles;
--   DROP FUNCTION IF EXISTS majordhome.reference_journal_ajout_seul();
--   DROP FUNCTION IF EXISTS majordhome.ref_cible_existe(text, text);
--   DELETE FROM majordhome.rag_documents WHERE origine = 'editeur';  -- emporte leurs sources
--   DELETE FROM majordhome.rag_sources WHERE source_type = 'editeur';
--   ALTER TABLE majordhome.rag_sources DROP CONSTRAINT rag_sources_editeur_sans_org, ALTER COLUMN org_id SET NOT NULL;
--   (puis remettre les CHECK de 20261201_1 / 20261203_2 et DROP des colonnes identification*, indice)
--   Fonctions EXISTANTES recréées ici : les remettre en rejouant leur dernière définition, telle quelle, AVANT les DROP
--   ci-dessus (elles citent `bulletin`, rag_document_cibles ou ref_propositions) :
--     • majordhome.equipment_documents_garde_type()                  → § 3 de 20261203_2_documents_classement.sql
--     • majordhome.rag_enfiler_equipment_document(equipment_documents, int) → § 4 de 20261203_2_documents_classement.sql
--     • public.equipment_document_classer(uuid, text, jsonb)          → § 5 de 20261203_2_documents_classement.sql
--     • public.equipment_models_set_files(uuid, text, text, jsonb)    → 20261112_6_referentiel_appareils_correctifs.sql
--     • public.ref_reference_charger(jsonb)                           → 20261207_1_reference_commune.sql (§ 11 ici)
--     • public.bibliotheque_lire(uuid)                                → 20261203_3_bibliotheque.sql (§ 12 ici)
--   puis DROP FUNCTION IF EXISTS majordhome.ref_proposition_couverte(text, text, text);

-- ---------------------------------------------------------------------------------------------------------------
-- 1. rag_documents : type fermé, origine « editeur », état de l'identification, indice de la source
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_document_type_check;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_document_type_check
  CHECK (document_type IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre', 'a_classer', 'a_identifier'));
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_origine_check;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_origine_check
  CHECK (origine IN ('releve', 'web', 'depot', 'editeur'));

ALTER TABLE majordhome.rag_documents
  ADD COLUMN IF NOT EXISTS identification text NOT NULL DEFAULT 'a_faire',
  ADD COLUMN IF NOT EXISTS identification_jeton uuid NULL,
  ADD COLUMN IF NOT EXISTS identification_bail timestamptz NULL,
  ADD COLUMN IF NOT EXISTS identification_essais int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS indice jsonb NULL;
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_identification_check;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_identification_check
  CHECK (identification IN ('a_faire', 'en_cours', 'faite', 'echec'));
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_indice_objet;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_indice_objet
  CHECK (indice IS NULL OR jsonb_typeof(indice) = 'object');
COMMENT ON COLUMN majordhome.rag_documents.identification IS 'Étiquetage : a_faire → en_cours (bail de 3 min, jeton) → faite ; echec au 3ᵉ essai sans issue. Écrit par rag_identification_prendre / _ecrire / _relancer (service_role) seulement.';
COMMENT ON COLUMN majordhome.rag_documents.indice IS 'Indice de la source pour l''identification, sans appel payant : { chemin, nom_fichier, marque } d''un dépôt de l''éditeur. Jamais lisible par authenticated.';
-- Aucun GRANT de colonne : authenticated garde sa liste de colonnes de 20261201_1 (ni jeton, ni indice).
CREATE INDEX IF NOT EXISTS rag_documents_identification_idx ON majordhome.rag_documents (priorite DESC, created_at)
  WHERE couche = 'commune' AND identification IN ('a_faire', 'en_cours');

-- `bulletin` (circulaire du fabricant) est un type de produit, traité comme une notice (fonctions reprises au § 10).
ALTER TABLE majordhome.equipment_documents DROP CONSTRAINT IF EXISTS equipment_documents_document_type_check;
ALTER TABLE majordhome.equipment_documents ADD CONSTRAINT equipment_documents_document_type_check
  CHECK (document_type = ANY (ARRAY['notice'::text, 'vue_eclatee'::text, 'fiche_technique'::text, 'procedure'::text,
                                    'bulletin'::text, 'autre'::text, 'a_classer'::text]));

-- ---------------------------------------------------------------------------------------------------------------
-- 2. rag_sources : nouveau genre « editeur », sans entreprise
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.rag_sources DROP CONSTRAINT IF EXISTS rag_sources_source_type_check;
ALTER TABLE majordhome.rag_sources ADD CONSTRAINT rag_sources_source_type_check
  CHECK (source_type IN ('equipment_document', 'editeur'));
ALTER TABLE majordhome.rag_sources ALTER COLUMN org_id DROP NOT NULL;
ALTER TABLE majordhome.rag_sources DROP CONSTRAINT IF EXISTS rag_sources_editeur_sans_org;
ALTER TABLE majordhome.rag_sources ADD CONSTRAINT rag_sources_editeur_sans_org
  CHECK ((source_type = 'editeur') = (org_id IS NULL));
COMMENT ON TABLE majordhome.rag_sources IS 'Outil Documents : ligne d''origine → document indexé. equipment_document : org_id = entreprise de la ligne d''origine. editeur : dépôt de la plateforme, org_id NULL (jamais visible d''une entreprise : la règle de lecture compare org_id). Un document qui garde une source editeur n''est jamais supprimé par rag_detacher_source.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Une cible existe-t-elle dans la référence commune ? (seule définition, lue par l'écriture et la validation)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_cible_existe(p_nature text, p_cible text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT CASE p_nature
    WHEN 'marque'       THEN EXISTS (SELECT 1 FROM majordhome.ref_marques m WHERE m.cle = p_cible)
    WHEN 'modele'       THEN EXISTS (SELECT 1 FROM majordhome.ref_modeles m WHERE m.cle = p_cible AND m.est_famille IS FALSE)
    WHEN 'famille'      THEN EXISTS (SELECT 1 FROM majordhome.ref_modeles m WHERE m.cle = p_cible AND m.est_famille IS TRUE)
    WHEN 'electronique' THEN EXISTS (SELECT 1 FROM majordhome.ref_electroniques e WHERE e.cle = p_cible)
    WHEN 'composant'    THEN EXISTS (SELECT 1 FROM majordhome.ref_composants c WHERE c.cle = p_cible)
    ELSE false
  END;
$$;
COMMENT ON FUNCTION majordhome.ref_cible_existe(text, text) IS 'Étiquetage : la cible (nature, clé) existe-t-elle dans la référence commune ? modele = modèle qui n''est pas une famille ; famille = ref_modeles.est_famille.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_cible_existe(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_cible_existe(text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Cibles d'un document (sa fiche d'identité)
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_document_cibles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  nature      text NOT NULL CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant')),
  cible       text NOT NULL,
  serie_min   bigint NULL,
  serie_max   bigint NULL,
  origine     text NOT NULL CHECK (origine IN ('indice', 'lecture', 'humain')),
  statut      text NOT NULL CHECK (statut IN ('posee', 'a_valider', 'rejetee')),
  confiance   text NULL CHECK (confiance IN ('haute', 'basse')),
  raison      text NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  decide_par  text NULL,
  decide_at   timestamptz NULL,
  CONSTRAINT rag_document_cibles_serie CHECK (serie_min IS NULL OR serie_max IS NULL OR serie_min <= serie_max),
  CONSTRAINT rag_document_cibles_unique UNIQUE NULLS NOT DISTINCT (document_id, nature, cible, serie_min, serie_max)
);
COMMENT ON TABLE majordhome.rag_document_cibles IS 'Étiquetage : cibles d''un document du RAG (marque, modèle, famille, électronique, composant de la référence commune, plage de série facultative). origine indice | lecture = machine (remplacées à chaque identification) ; humain = décision de l''éditeur (jamais touchée par la machine). Lecture : même règle que le document (rag_peut_lire). Écriture : RPC service_role seulement.';
CREATE INDEX IF NOT EXISTS rag_document_cibles_a_valider_idx ON majordhome.rag_document_cibles (id) WHERE statut = 'a_valider';
CREATE INDEX IF NOT EXISTS rag_document_cibles_cible_idx ON majordhome.rag_document_cibles (nature, cible);

ALTER TABLE majordhome.rag_document_cibles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_document_cibles_select ON majordhome.rag_document_cibles;
CREATE POLICY rag_document_cibles_select ON majordhome.rag_document_cibles FOR SELECT
  USING (EXISTS (SELECT 1 FROM majordhome.rag_documents d
                 WHERE d.id = rag_document_cibles.document_id
                   AND (majordhome.rag_peut_lire(d.couche, d.org_id, d.created_by)) IS TRUE));
REVOKE ALL ON majordhome.rag_document_cibles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_document_cibles TO service_role;
-- Lecture PAR COLONNE : `decide_par` (nom de l'opérateur de l'éditeur) n'est lisible que du serveur. Ne jamais
-- réémettre un GRANT SELECT de table entière à authenticated (il rouvrirait la colonne en silence).
GRANT SELECT (id, document_id, nature, cible, serie_min, serie_max, origine, statut, confiance, raison,
              created_at, updated_at, decide_at) ON majordhome.rag_document_cibles TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Propositions d'ajout à la référence : un nom lu, jamais le document ni l'entreprise d'où il vient
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.ref_propositions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nature       text NOT NULL CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant')),
  texte        text NOT NULL,
  texte_cle    text NOT NULL CHECK (texte_cle <> ''),
  marque       text NULL,
  nb_documents int NOT NULL DEFAULT 1,
  statut       text NOT NULL DEFAULT 'ouverte' CHECK (statut IN ('ouverte', 'ajoutee', 'rattachee', 'ecartee')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_propositions_unique UNIQUE NULLS NOT DISTINCT (nature, texte_cle, marque)
);
COMMENT ON TABLE majordhome.ref_propositions IS 'Étiquetage : nom lu dans un document et absent de la référence commune (noms_inconnus de l''identification). nb_documents = nombre d''identifications qui l''ont rencontré. Ne porte JAMAIS d''id de document ni d''organisation. Éditeur seul (service_role).';
ALTER TABLE majordhome.ref_propositions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.ref_propositions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.ref_propositions TO service_role;

-- Une proposition est COUVERTE quand la référence connaît déjà ce nom : un alias de même nature (une famille se cherche
-- dans les alias de nature « modele ») au même texte_cle ; pour un modèle ou une famille proposé sous une marque, l'alias
-- doit viser un modèle DE CETTE MARQUE (marque reconnue par sa clé, son libellé ou un alias de marque, comme
-- ref_candidats). Une électronique ou un composant n'a pas de marque : le nom suffit. Seule définition, lue par la file
-- de validation (une proposition couverte n'est plus montrée) et par le chargeur (qui la clôt « rattachee »).
CREATE OR REPLACE FUNCTION majordhome.ref_proposition_couverte(p_nature text, p_texte_cle text, p_marque text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM majordhome.ref_alias a
    WHERE a.nature = CASE WHEN p_nature = 'famille' THEN 'modele' ELSE p_nature END
      AND a.texte_cle = p_texte_cle
      AND (p_nature NOT IN ('modele', 'famille') OR p_marque IS NULL
           OR EXISTS (SELECT 1 FROM majordhome.ref_modeles mo
                      JOIN majordhome.ref_marques m ON m.cle = mo.marque
                      WHERE mo.cle = a.cible
                        AND (m.cle = p_marque
                             OR m.cle = replace(majordhome.ref_cle_nom(p_marque), ' ', '_')
                             OR majordhome.ref_cle_nom(m.libelle) = majordhome.ref_cle_nom(p_marque)
                             OR EXISTS (SELECT 1 FROM majordhome.ref_alias am
                                        WHERE am.nature = 'marque' AND am.cible = m.cle
                                          AND am.texte_cle = majordhome.ref_cle_nom(p_marque))))));
$$;
COMMENT ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) IS 'Étiquetage : la référence connaît-elle déjà ce nom proposé (alias de même nature, et de la même marque pour un modèle ou une famille) ? Lue par reference_validation_lister et ref_reference_charger.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Journal des décisions de l'éditeur : ajout seul
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.reference_journal (
  id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  geste  text NOT NULL,
  objet  jsonb NOT NULL,
  avant  jsonb NULL,
  apres  jsonb NULL,
  auteur text NULL,
  at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.reference_journal IS 'Étiquetage : journal des décisions de l''éditeur sur les cibles et les propositions (avant / après). Ajout seul (déclencheur), sans id de document ni d''organisation. Écrit par reference_validation_agir.';
ALTER TABLE majordhome.reference_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.reference_journal FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.reference_journal TO service_role;

CREATE OR REPLACE FUNCTION majordhome.reference_journal_ajout_seul()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  RAISE EXCEPTION 'journal_ajout_seul' USING ERRCODE = '42501';
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.reference_journal_ajout_seul() FROM PUBLIC, anon, authenticated;
-- Niveau instruction : refuse même un UPDATE / DELETE qui ne toucherait aucune ligne, et TRUNCATE.
DROP TRIGGER IF EXISTS reference_journal_ajout_seul ON majordhome.reference_journal;
CREATE TRIGGER reference_journal_ajout_seul BEFORE UPDATE OR DELETE OR TRUNCATE ON majordhome.reference_journal
  FOR EACH STATEMENT EXECUTE FUNCTION majordhome.reference_journal_ajout_seul();

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Dépôt de l'éditeur : document commun sans entreprise, source « editeur »
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_editeur_deposer(p_empreinte text, p_titre text, p_storage_path text,
                                                      p_document_type text, p_indice jsonb, p_marque text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_id uuid;
  v_cree boolean := false;
BEGIN
  IF (char_length(COALESCE(p_empreinte, '')) BETWEEN 1 AND 700
      AND btrim(COALESCE(p_titre, '')) <> ''
      AND btrim(COALESCE(p_storage_path, '')) <> ''
      AND p_document_type IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre', 'a_identifier')
      AND (p_indice IS NULL OR jsonb_typeof(p_indice) = 'object')) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;

  INSERT INTO majordhome.rag_documents AS d
    (couche, org_id, client_id, created_by, origine, apporte_par_org, empreinte, source_bucket, source_path, storage_path,
     titre, document_type, marque, priorite, indice)
  VALUES
    ('commune', NULL, NULL, NULL, 'editeur', NULL, p_empreinte, 'documents-communs', p_storage_path, p_storage_path,
     left(btrim(p_titre), 300), p_document_type, NULLIF(btrim(COALESCE(p_marque, '')), ''), 1, p_indice)
  ON CONFLICT (couche, empreinte, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
               (COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  DO NOTHING
  RETURNING d.id INTO v_id;

  IF v_id IS NOT NULL THEN
    v_cree := true;
  ELSE
    -- Déjà connu (dépôt rejoué, ou document relevé / déposé du même contenu) : il garde son origine, son titre, son
    -- type et son chemin ; il reçoit la source de l'éditeur.
    SELECT d.id INTO v_id FROM majordhome.rag_documents d
    WHERE d.couche = 'commune' AND d.empreinte = p_empreinte AND d.org_id IS NULL AND d.client_id IS NULL
    FOR UPDATE;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
    END IF;
    -- L'indice de l'éditeur (chemin, marque) complète ce qui manque, sans rien remplacer ; quand il apporte quelque
    -- chose, l'identification est refaite pour s'en servir (un bail en cours est perdu : son écriture sera refusée et
    -- le document repris). Un dépôt rejoué qui n'apporte rien ne relance rien (pas d'appel payant pour rien).
    UPDATE majordhome.rag_documents d
    SET indice = COALESCE(d.indice, p_indice),
        marque = COALESCE(d.marque, NULLIF(btrim(COALESCE(p_marque, '')), '')),
        identification = 'a_faire', identification_jeton = NULL, identification_bail = NULL, identification_essais = 0,
        updated_at = now()
    WHERE d.id = v_id
      AND ((d.indice IS NULL AND p_indice IS NOT NULL)
           OR (d.marque IS NULL AND NULLIF(btrim(COALESCE(p_marque, '')), '') IS NOT NULL));
  END IF;

  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id)
  VALUES (v_id, 'editeur', md5(p_empreinte)::uuid, NULL)
  ON CONFLICT (source_type, source_id) DO NOTHING;

  RETURN jsonb_build_object('document_id', v_id, 'cree', v_cree);
END;
$$;
COMMENT ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) IS 'Étiquetage : dépôt de l''éditeur (Baikal). Crée ou retrouve par empreinte le document commun (origine editeur, sans entreprise, compartiment documents-communs, priorité 1) et pose une source editeur (source_id = md5(empreinte)). Un document déjà connu garde son origine ; il reçoit l''indice et la marque qui lui manquent, et son identification est alors refaite. Rend { document_id, cree }. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. File d'identification
-- ---------------------------------------------------------------------------------------------------------------
-- 8.1 Prendre : documents communs dont le texte commun est prêt ; bail de 3 minutes et jeton ; un essai de plus.
--     Un bail expiré au 3ᵉ essai = trois prises sans issue : le document passe en échec au lieu d'être repris.
--     `rattachements` : modèles de la référence que servent les lignes equipment_documents sources (relevé
--     fabricant rattaché), sans aucune organisation.
CREATE OR REPLACE FUNCTION public.rag_identification_prendre(p_limite int DEFAULT 5)
RETURNS TABLE (id uuid, empreinte text, couche text, apporte_par_org uuid, titre text, document_type text, marque text,
               indice jsonb, origine text, jeton uuid, rattachements jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  UPDATE majordhome.rag_documents d
  SET identification = 'echec', identification_jeton = NULL, identification_bail = NULL, updated_at = now()
  WHERE d.couche = 'commune' AND d.identification = 'en_cours'
    AND COALESCE(d.identification_bail, '-infinity'::timestamptz) <= now() AND d.identification_essais >= 3;

  RETURN QUERY
  WITH choisis AS (
    SELECT d.id
    FROM majordhome.rag_documents d
    WHERE d.couche = 'commune'
      AND (d.identification = 'a_faire'
           OR (d.identification = 'en_cours' AND COALESCE(d.identification_bail, '-infinity'::timestamptz) <= now()))
      AND EXISTS (SELECT 1 FROM majordhome.document_textes t
                  WHERE t.empreinte = d.empreinte AND t.portee = 'commun' AND t.org_id IS NULL AND t.statut = 'pret')
    ORDER BY d.priorite DESC, d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 5), 20))
    FOR UPDATE SKIP LOCKED
  ), pris AS (
    UPDATE majordhome.rag_documents d
    SET identification = 'en_cours',
        identification_jeton = gen_random_uuid(),
        identification_bail = now() + interval '3 minutes',
        identification_essais = d.identification_essais + 1,
        updated_at = now()
    FROM choisis c
    WHERE d.id = c.id
    RETURNING d.*
  )
  SELECT p.id, p.empreinte, p.couche, p.apporte_par_org, p.titre, p.document_type, p.marque, p.indice, p.origine,
         p.identification_jeton,
         COALESCE((SELECT jsonb_agg(DISTINCT em.ref_modele ORDER BY em.ref_modele)
                   FROM majordhome.rag_sources s
                   JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
                   JOIN majordhome.equipment_models em ON em.id = ed.equipment_model_id
                   WHERE s.rag_document_id = p.id AND s.source_type = 'equipment_document' AND em.ref_modele IS NOT NULL),
                  '[]'::jsonb)
  FROM pris p;
END;
$$;
COMMENT ON FUNCTION public.rag_identification_prendre(int) IS 'Étiquetage : prend des documents communs à identifier (texte commun prêt), bail de 3 min et jeton ; échec au 3ᵉ essai sans issue. Rend aussi les modèles de la référence rattachés par les sources (sans organisation). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_prendre(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_prendre(int) TO service_role;

-- 8.2 Écrire (porteur du jeton, bail non expiré) : remplace les cibles de la machine, garde celles de l'éditeur ;
--     pose le type d'un document « à identifier » ; compte les noms inconnus en propositions (une fois par document).
--     p_cibles = [{ nature, cible, serie_min?, serie_max?, origine: indice|lecture, statut: posee|a_valider,
--                   confiance?: haute|basse, raison? }] ; p_noms_inconnus = [{ nature, texte, marque? }].
CREATE OR REPLACE FUNCTION public.rag_identification_ecrire(p_document_id uuid, p_jeton uuid, p_type text,
                                                            p_cibles jsonb, p_noms_inconnus jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_cibles jsonb := COALESCE(p_cibles, '[]'::jsonb);
  v_noms jsonb := COALESCE(p_noms_inconnus, '[]'::jsonb);
  v_x jsonb;
  v_n_cibles int;
  v_n_prop int;
  v_type text;
BEGIN
  IF (jsonb_typeof(v_cibles) = 'array' AND jsonb_typeof(v_noms) = 'array'
      AND jsonb_array_length(v_cibles) <= 200 AND jsonb_array_length(v_noms) <= 200
      AND (p_type IS NULL OR p_type IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre'))) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.identification = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.identification_jeton = p_jeton
      AND v_doc.identification_bail > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_perdu' USING ERRCODE = '55000';
  END IF;

  FOR v_x IN SELECT e FROM jsonb_array_elements(v_cibles) e LOOP
    IF (jsonb_typeof(v_x) = 'object'
        AND v_x->>'origine' IN ('indice', 'lecture')
        AND v_x->>'statut' IN ('posee', 'a_valider')
        AND (v_x->>'confiance' IS NULL OR v_x->>'confiance' IN ('haute', 'basse'))) IS NOT TRUE THEN
      RAISE EXCEPTION 'cible_invalide' USING ERRCODE = '22023';
    END IF;
    IF (majordhome.ref_cible_existe(v_x->>'nature', v_x->>'cible')) IS NOT TRUE THEN
      RAISE EXCEPTION 'cible_inconnue' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  DELETE FROM majordhome.rag_document_cibles c
  WHERE c.document_id = p_document_id AND c.origine IN ('indice', 'lecture');

  -- Une cible de l'éditeur sur la même clé l'emporte (DO NOTHING) : un rejet reste un rejet.
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, serie_min, serie_max, origine, statut, confiance, raison)
  SELECT p_document_id, x->>'nature', x->>'cible', (x->>'serie_min')::bigint, (x->>'serie_max')::bigint,
         x->>'origine', x->>'statut', x->>'confiance', NULLIF(left(btrim(COALESCE(x->>'raison', '')), 500), '')
  FROM jsonb_array_elements(v_cibles) x
  ON CONFLICT ON CONSTRAINT rag_document_cibles_unique DO NOTHING;
  GET DIAGNOSTICS v_n_cibles = ROW_COUNT;

  INSERT INTO majordhome.ref_propositions AS p (nature, texte, texte_cle, marque)
  SELECT DISTINCT ON (y.nature, y.texte_cle, y.marque) y.nature, y.texte, y.texte_cle, y.marque
  FROM (SELECT x->>'nature' AS nature, left(btrim(x->>'texte'), 200) AS texte,
               majordhome.ref_cle_nom(x->>'texte') AS texte_cle,
               NULLIF(lower(btrim(COALESCE(x->>'marque', ''))), '') AS marque
        FROM jsonb_array_elements(v_noms) x
        WHERE jsonb_typeof(x) = 'object') y
  WHERE y.texte_cle <> ''
  ORDER BY y.nature, y.texte_cle, y.marque
  ON CONFLICT ON CONSTRAINT ref_propositions_unique
  DO UPDATE SET nb_documents = p.nb_documents + 1, updated_at = now();
  GET DIAGNOSTICS v_n_prop = ROW_COUNT;

  UPDATE majordhome.rag_documents d
  SET document_type = CASE WHEN d.document_type = 'a_identifier' AND p_type IS NOT NULL THEN p_type ELSE d.document_type END,
      identification = 'faite', identification_jeton = NULL, identification_bail = NULL, identification_essais = 0,
      updated_at = now()
  WHERE d.id = p_document_id
  RETURNING d.document_type INTO v_type;

  RETURN jsonb_build_object('document_id', p_document_id, 'cibles', v_n_cibles, 'propositions', v_n_prop, 'document_type', v_type);
END;
$$;
COMMENT ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) IS 'Étiquetage : écrit l''identification d''un document sous bail (55000 sinon) : remplace les cibles indice / lecture, garde les cibles humain, pose le type d''un document à identifier, compte les noms inconnus en propositions. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- 8.3 Relancer (rattrapage après un chargement de la référence) : faite / echec → a_faire, les moins récemment
--     touchés d'abord. Rend le nombre de documents remis en file.
CREATE OR REPLACE FUNCTION public.rag_identification_relancer(p_limite int DEFAULT 200)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_n int;
BEGIN
  WITH choisis AS (
    SELECT d.id FROM majordhome.rag_documents d
    WHERE d.identification IN ('faite', 'echec')
    ORDER BY d.updated_at, d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 200), 5000))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE majordhome.rag_documents d
  SET identification = 'a_faire', identification_essais = 0, identification_jeton = NULL, identification_bail = NULL,
      updated_at = now()
  FROM choisis c
  WHERE d.id = c.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_identification_relancer(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_relancer(int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Validation par l'éditeur (Baikal)
-- ---------------------------------------------------------------------------------------------------------------
-- 9.1 Lister : cibles à valider des documents COMMUNS seulement (jamais un document d'entreprise ni de dossier),
--     page par page après p_apres (id de cible) ; propositions ouvertes, les plus rencontrées d'abord.
--     `chemin` = copie dans documents-communs (jamais source_path, qui porte l'identifiant d'une entreprise).
CREATE OR REPLACE FUNCTION public.reference_validation_lister(p_limite int DEFAULT 100, p_apres uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT jsonb_build_object(
    'cibles', COALESCE((
      SELECT jsonb_agg(x.o ORDER BY x.id) FROM (
        SELECT c.id, jsonb_build_object(
                 'id', c.id, 'document_id', d.id, 'titre', d.titre, 'type', d.document_type, 'marque', d.marque,
                 'nature', c.nature, 'cible', c.cible, 'serie_min', c.serie_min, 'serie_max', c.serie_max,
                 'origine', c.origine, 'confiance', c.confiance, 'raison', c.raison, 'chemin', d.storage_path) AS o
        FROM majordhome.rag_document_cibles c
        JOIN majordhome.rag_documents d ON d.id = c.document_id
        WHERE c.statut = 'a_valider' AND d.couche = 'commune' AND (p_apres IS NULL OR c.id > p_apres)
        ORDER BY c.id
        LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 100), 500))
      ) x), '[]'::jsonb),
    'propositions', COALESCE((
      SELECT jsonb_agg(y.o ORDER BY y.nb DESC, y.texte, y.id) FROM (
        SELECT p.id, p.nb_documents AS nb, p.texte, jsonb_build_object(
                 'id', p.id, 'nature', p.nature, 'texte', p.texte, 'marque', p.marque, 'nb_documents', p.nb_documents) AS o
        FROM majordhome.ref_propositions p
        WHERE p.statut = 'ouverte'
          -- un nom que la référence connaît depuis (chargement par lots en cours) n'est plus à décider
          AND (majordhome.ref_proposition_couverte(p.nature, p.texte_cle, p.marque)) IS NOT TRUE
        ORDER BY p.nb_documents DESC, p.texte, p.id
        LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 100), 500))
      ) y), '[]'::jsonb));
$$;
COMMENT ON FUNCTION public.reference_validation_lister(int, uuid) IS 'Étiquetage : file de validation de l''éditeur. Cibles à valider des documents de la couche commune seulement (pagination par id de cible), propositions ouvertes que la référence ne couvre pas encore (ref_proposition_couverte). Aucune organisation. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.reference_validation_lister(int, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reference_validation_lister(int, uuid) TO service_role;

-- 9.2 Agir. Cible (document commun seulement) : accepter | rejeter | corriger → origine humain (accepter / corriger :
--     posée ; rejeter : rejetée). Proposition : ajouter (élément de référence + alias, depuis p_correction) |
--     rattacher (alias vers p_correction.cible) | ecarter. Journal avant / après, sans id de document.
--     Refus : geste_inconnu, deja_traitee, cible_inconnue (P0001) ; cible_introuvable, proposition_introuvable (P0002) ;
--     correction_invalide (22023). Une clé déjà prise par la référence (ajouter) lève l'unicité (23505).
CREATE OR REPLACE FUNCTION public.reference_validation_agir(p_geste text, p_id uuid, p_correction jsonb, p_auteur text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_auteur text := NULLIF(left(btrim(COALESCE(p_auteur, '')), 200), '');
  v_corr jsonb := COALESCE(p_correction, '{}'::jsonb);
  v_c majordhome.rag_document_cibles%ROWTYPE;
  v_p majordhome.ref_propositions%ROWTYPE;
  v_id uuid := p_id;
  v_avant jsonb;
  v_apres jsonb;
  v_nature text;
  v_cible text;
  v_smin bigint;
  v_smax bigint;
  v_autre uuid;
  v_cle text;
  v_libelle text;
  v_alias_nature text;
  v_statut text;
BEGIN
  IF (p_geste IN ('accepter', 'rejeter', 'corriger', 'ajouter', 'rattacher', 'ecarter')) IS NOT TRUE THEN
    RAISE EXCEPTION 'geste_inconnu' USING ERRCODE = 'P0001';
  END IF;
  IF (jsonb_typeof(v_corr) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'correction_invalide' USING ERRCODE = '22023';
  END IF;

  IF p_geste IN ('accepter', 'rejeter', 'corriger') THEN
    -- l'éditeur ne lit ni n'agit jamais sur un document d'entreprise : hors couche commune = introuvable
    SELECT c.* INTO v_c
    FROM majordhome.rag_document_cibles c
    JOIN majordhome.rag_documents d ON d.id = c.document_id
    WHERE c.id = p_id AND d.couche = 'commune'
    FOR UPDATE OF c;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'cible_introuvable' USING ERRCODE = 'P0002';
    END IF;
    IF v_c.statut <> 'a_valider' THEN
      RAISE EXCEPTION 'deja_traitee' USING ERRCODE = 'P0001';
    END IF;
    v_avant := to_jsonb(v_c) - 'document_id';

    IF p_geste = 'accepter' THEN
      UPDATE majordhome.rag_document_cibles c
      SET statut = 'posee', origine = 'humain', decide_par = v_auteur, decide_at = now(), updated_at = now()
      WHERE c.id = v_c.id;
    ELSIF p_geste = 'rejeter' THEN
      UPDATE majordhome.rag_document_cibles c
      SET statut = 'rejetee', origine = 'humain', decide_par = v_auteur, decide_at = now(), updated_at = now()
      WHERE c.id = v_c.id;
    ELSE
      v_nature := COALESCE(NULLIF(btrim(v_corr->>'nature'), ''), v_c.nature);
      v_cible := COALESCE(NULLIF(btrim(v_corr->>'cible'), ''), v_c.cible);
      v_smin := CASE WHEN v_corr ? 'serie_min' THEN (v_corr->>'serie_min')::bigint ELSE v_c.serie_min END;
      v_smax := CASE WHEN v_corr ? 'serie_max' THEN (v_corr->>'serie_max')::bigint ELSE v_c.serie_max END;
      IF (majordhome.ref_cible_existe(v_nature, v_cible)) IS NOT TRUE THEN
        RAISE EXCEPTION 'cible_inconnue' USING ERRCODE = 'P0001';
      END IF;
      -- la correction rejoint une cible déjà posée sur le document : celle-ci devient la décision, l'autre part
      SELECT c.id INTO v_autre FROM majordhome.rag_document_cibles c
      WHERE c.document_id = v_c.document_id AND c.id <> v_c.id AND c.nature = v_nature AND c.cible = v_cible
        AND c.serie_min IS NOT DISTINCT FROM v_smin AND c.serie_max IS NOT DISTINCT FROM v_smax
      FOR UPDATE;
      IF v_autre IS NOT NULL THEN
        DELETE FROM majordhome.rag_document_cibles c WHERE c.id = v_c.id;
        v_id := v_autre;
        UPDATE majordhome.rag_document_cibles c
        SET statut = 'posee', origine = 'humain', decide_par = v_auteur, decide_at = now(), updated_at = now()
        WHERE c.id = v_autre;
      ELSE
        UPDATE majordhome.rag_document_cibles c
        SET nature = v_nature, cible = v_cible, serie_min = v_smin, serie_max = v_smax,
            statut = 'posee', origine = 'humain', decide_par = v_auteur, decide_at = now(), updated_at = now()
        WHERE c.id = v_c.id;
      END IF;
    END IF;
    SELECT to_jsonb(c) - 'document_id' INTO v_apres FROM majordhome.rag_document_cibles c WHERE c.id = v_id;

    INSERT INTO majordhome.reference_journal (geste, objet, avant, apres, auteur)
    VALUES (p_geste, jsonb_build_object('type', 'cible', 'id', v_id), v_avant, v_apres, v_auteur);
    RETURN jsonb_build_object('geste', p_geste, 'id', v_id, 'apres', v_apres);
  END IF;

  -- Proposition
  SELECT p.* INTO v_p FROM majordhome.ref_propositions p WHERE p.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'proposition_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF v_p.statut <> 'ouverte' THEN
    RAISE EXCEPTION 'deja_traitee' USING ERRCODE = 'P0001';
  END IF;
  v_avant := to_jsonb(v_p);
  v_alias_nature := CASE WHEN v_p.nature = 'famille' THEN 'modele' ELSE v_p.nature END;

  IF p_geste = 'ajouter' THEN
    v_cle := btrim(COALESCE(v_corr->>'cle', ''));
    v_libelle := btrim(COALESCE(v_corr->>'libelle', ''));
    IF (v_cle ~ '^[a-z0-9_]+$' AND v_libelle <> '') IS NOT TRUE THEN
      RAISE EXCEPTION 'correction_invalide' USING ERRCODE = '22023';
    END IF;
    IF v_p.nature = 'marque' THEN
      INSERT INTO majordhome.ref_marques (cle, libelle) VALUES (v_cle, v_libelle);
    ELSIF v_p.nature IN ('modele', 'famille') THEN
      IF (btrim(COALESCE(v_corr->>'marque', '')) <> '' AND btrim(COALESCE(v_corr->>'metier', '')) <> '') IS NOT TRUE THEN
        RAISE EXCEPTION 'correction_invalide' USING ERRCODE = '22023';
      END IF;
      INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier, est_famille, famille)
      VALUES (v_cle, btrim(v_corr->>'marque'), v_libelle, btrim(v_corr->>'metier'), v_p.nature = 'famille',
              NULLIF(btrim(COALESCE(v_corr->>'famille', '')), ''));
    ELSIF v_p.nature = 'electronique' THEN
      IF (btrim(COALESCE(v_corr->>'fabricant', '')) <> '') IS NOT TRUE THEN
        RAISE EXCEPTION 'correction_invalide' USING ERRCODE = '22023';
      END IF;
      INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES (v_cle, v_libelle, btrim(v_corr->>'fabricant'));
    ELSE
      INSERT INTO majordhome.ref_composants (cle, nature, libelle, fabricant)
      VALUES (v_cle, COALESCE(NULLIF(btrim(COALESCE(v_corr->>'type', '')), ''), 'autre'), v_libelle,
              NULLIF(btrim(COALESCE(v_corr->>'fabricant', '')), ''));
    END IF;
    v_cible := v_cle;
    v_statut := 'ajoutee';
  ELSIF p_geste = 'rattacher' THEN
    v_cible := btrim(COALESCE(v_corr->>'cible', ''));
    IF (majordhome.ref_cible_existe(v_p.nature, v_cible)) IS NOT TRUE THEN
      RAISE EXCEPTION 'cible_inconnue' USING ERRCODE = 'P0001';
    END IF;
    v_statut := 'rattachee';
  ELSIF p_geste = 'ecarter' THEN
    v_statut := 'ecartee';
  ELSE
    -- geste de cible sur un id de proposition : déjà écarté plus haut, garde positive tout de même
    RAISE EXCEPTION 'geste_inconnu' USING ERRCODE = 'P0001';
  END IF;

  IF v_statut IN ('ajoutee', 'rattachee') THEN
    INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle)
    VALUES (v_alias_nature, v_cible, v_p.texte, majordhome.ref_cle_nom(v_p.texte))
    ON CONFLICT ON CONSTRAINT ref_alias_unique DO NOTHING;
  END IF;

  UPDATE majordhome.ref_propositions p SET statut = v_statut, updated_at = now() WHERE p.id = v_p.id;
  SELECT to_jsonb(p) || jsonb_build_object('reference', v_cible) INTO v_apres FROM majordhome.ref_propositions p WHERE p.id = v_p.id;

  INSERT INTO majordhome.reference_journal (geste, objet, avant, apres, auteur)
  VALUES (p_geste, jsonb_build_object('type', 'proposition', 'id', v_p.id), v_avant, v_apres, v_auteur);
  RETURN jsonb_build_object('geste', p_geste, 'id', v_p.id, 'apres', v_apres);
END;
$$;
COMMENT ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) IS 'Étiquetage : décision de l''éditeur (Baikal) sur une cible d''un document commun (accepter | rejeter | corriger) ou une proposition (ajouter | rattacher | ecarter). Journalisée dans reference_journal. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 10. `bulletin` est un TYPE DE PRODUIT (spec § 5.2), traité exactement comme notice / vue_eclatee / fiche_technique /
--     procedure partout où la base porte cette liste. Corps repris À L'IDENTIQUE de leur dernière définition, seule la
--     liste change (+ le titre « Bulletin » d'un dépôt commun, sinon il s'intitulerait « Vue éclatée ») :
--       equipment_documents_garde_type, rag_enfiler_equipment_document, equipment_document_classer (20261203_2) ;
--       equipment_models_set_files (20261112_6).
--     Laissées : les listes ('notice', 'fiche_technique') d'equipment_model_create_from_web / _attach (20261112_6 / _8),
--     sous-ensemble voulu de ce qu'une recherche web rattache, pas la liste des types de produit.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.equipment_documents_garde_type() RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF NEW.document_type IS NOT DISTINCT FROM OLD.document_type THEN
    RETURN NEW;
  END IF;
  -- « À classer » est un état posé par la base au dépôt, jamais un choix de l'écran.
  IF current_user = 'authenticated' AND NEW.document_type = 'a_classer' THEN
    RAISE EXCEPTION 'type_reserve' USING ERRCODE = '42501';
  END IF;
  -- Partage bloqué (donnée de client lue, ou retiré du partage) : plus de type de produit pour un modèle ou une
  -- marque, pour personne. Un document de portée « appareil » reste au dossier du client quel que soit son type.
  IF OLD.classement ->> 'partage_bloque' = 'true' AND OLD.scope IS DISTINCT FROM 'appareil'
     AND NEW.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin') THEN
    RAISE EXCEPTION 'partage_bloque' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.equipment_documents_garde_type() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION majordhome.rag_enfiler_equipment_document(p_doc majordhome.equipment_documents, p_priorite int DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_couche text;
  v_client uuid;
  v_etag text;
  v_empreinte text;
  v_origine text;
  v_statut text := 'en_attente';
  v_erreur text;
  v_titre text;
  v_id uuid;
BEGIN
  IF p_doc.id IS NULL OR p_doc.org_id IS NULL OR p_doc.storage_path IS NULL THEN
    RETURN NULL;
  END IF;
  IF (lower(p_doc.storage_path) LIKE '%.pdf' OR p_doc.mime_type = 'application/pdf') IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  -- Pas encore classé : la couche dépend du type, que le serveur n'a pas encore posé.
  IF p_doc.document_type = 'a_classer' THEN
    RETURN NULL;
  END IF;

  -- « Ce client seulement » l'emporte : la portée « appareil » va au dossier du client, quel que soit le type.
  -- Sinon la nature décide. Même règle que coucheDuDocument (src/lib/documents/reglages.js).
  v_couche := CASE
    WHEN p_doc.scope = 'appareil' THEN 'dossier'
    WHEN p_doc.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin') THEN 'commune'
    ELSE 'entreprise' END;

  IF v_couche = 'dossier' THEN
    SELECT c.id INTO v_client
    FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = p_doc.org_id
    WHERE e.id = p_doc.equipment_id
    LIMIT 1;
    IF v_client IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  v_origine := CASE
    WHEN p_doc.source IS NULL THEN 'depot'
    WHEN p_doc.storage_path LIKE '%/equipment-models/web/%' THEN 'web'
    ELSE 'releve' END;

  -- Empreinte : même règle que l'edge ia-notice (empreinteReleve) pour un fichier relevé ; sinon l'eTag de l'objet.
  v_etag := substring(p_doc.storage_path from '/equipment-models/site/doc-([A-Za-z0-9-]+)\.pdf$');
  IF v_etag IS NOT NULL THEN
    v_empreinte := 'etag:' || lower(v_etag);
  ELSE
    SELECT lower(btrim(replace(regexp_replace(btrim(o.metadata->>'eTag'), '^W/', '', 'i'), '"', ''))) INTO v_etag
    FROM storage.objects o
    WHERE o.bucket_id = 'product-documents' AND o.name = p_doc.storage_path
    LIMIT 1;
    IF v_etag ~ '^[a-z0-9-]{1,180}$' THEN
      v_empreinte := 'md5:' || v_etag;
    ELSE
      v_empreinte := 'chemin:' || left(p_doc.storage_path, 600);
      v_statut := 'echec';
      v_erreur := 'objet_introuvable';
    END IF;
  END IF;

  -- Titre. Un document commun déposé à la main est visible de toutes les entreprises : son titre est bâti du type,
  -- de la marque et du modèle, jamais du libellé ni du nom de fichier saisis (ils peuvent nommer un client).
  IF v_couche = 'commune' AND v_origine = 'depot' THEN
    SELECT btrim(concat_ws(' ',
             CASE p_doc.document_type WHEN 'notice' THEN 'Notice' WHEN 'fiche_technique' THEN 'Fiche technique'
                                      WHEN 'procedure' THEN 'Procédure'
                                      WHEN 'bulletin' THEN 'Bulletin' ELSE 'Vue éclatée' END,
             NULLIF(btrim(COALESCE(p_doc.brand, e.brand)), ''), NULLIF(btrim(COALESCE(p_doc.model, e.model)), '')))
      INTO v_titre
    FROM (SELECT 1) un
    LEFT JOIN majordhome.equipments e ON e.id = p_doc.equipment_id;
  ELSE
    v_titre := COALESCE(NULLIF(btrim(p_doc.label), ''), NULLIF(btrim(p_doc.file_name), ''), 'Document');
  END IF;

  INSERT INTO majordhome.rag_documents AS d
    (couche, org_id, client_id, origine, apporte_par_org, empreinte, source_path, titre, document_type, marque,
     statut, erreur, essais, termine_at, priorite)
  VALUES
    (v_couche,
     CASE WHEN v_couche = 'commune' THEN NULL ELSE p_doc.org_id END,
     v_client, v_origine, p_doc.org_id, left(v_empreinte, 700), p_doc.storage_path,
     left(COALESCE(NULLIF(v_titre, ''), 'Document'), 300),
     p_doc.document_type, NULLIF(btrim(p_doc.brand), ''),
     v_statut, v_erreur, CASE WHEN v_statut = 'echec' THEN 1 ELSE 0 END,
     CASE WHEN v_statut = 'echec' THEN now() ELSE NULL END,
     COALESCE(p_priorite, CASE WHEN v_origine = 'releve' THEN 0 ELSE 1 END))
  ON CONFLICT (couche, empreinte, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
               (COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  DO UPDATE SET priorite = GREATEST(d.priorite, EXCLUDED.priorite), updated_at = now()
  RETURNING d.id INTO v_id;

  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id)
  VALUES (v_id, 'equipment_document', p_doc.id, p_doc.org_id)
  ON CONFLICT (source_type, source_id) DO UPDATE SET rag_document_id = EXCLUDED.rag_document_id;

  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.equipment_document_classer(p_id uuid, p_type text, p_classement jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_classement jsonb := COALESCE(p_classement, '{}'::jsonb);
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre') THEN
    RAISE EXCEPTION 'type_invalide' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_classement) <> 'object' THEN
    RAISE EXCEPTION 'classement_invalide' USING ERRCODE = '22023';
  END IF;
  -- Un partage bloqué ne va qu'avec « autre » : sinon la trace dirait bloqué et le type partagerait.
  IF v_classement ->> 'partage_bloque' = 'true' AND p_type <> 'autre' THEN
    RAISE EXCEPTION 'partage_bloque_exige_autre' USING ERRCODE = '22023';
  END IF;

  UPDATE majordhome.equipment_documents d
  SET document_type = p_type,
      classement = (v_classement - 'essais' - 'pris_le') || jsonb_build_object('classe_le', now())
  WHERE d.id = p_id AND d.document_type = 'a_classer';
  RETURN FOUND;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.equipment_document_classer(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_document_classer(uuid, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.equipment_models_set_files(
  p_org_id uuid,
  p_brand text,
  p_source_version text,
  p_files jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_bk text := majordhome.equipment_model_key(p_brand);
  v_prefix text := p_org_id::text || '/equipment-models/';
  v_ref text;
  v_models int := 0;
  v_docs int := 0;
  v_retires int := 0;
BEGIN
  IF p_org_id IS NULL OR v_bk IS NULL THEN
    RAISE EXCEPTION 'org_and_brand_required' USING ERRCODE = '22023';
  END IF;
  IF p_files IS NULL OR jsonb_typeof(p_files) <> 'array' OR jsonb_array_length(p_files) = 0 THEN
    RAISE EXCEPTION 'files_empty' USING ERRCODE = '22023';
  END IF;

  IF to_regclass('pg_temp.t_files') IS NOT NULL THEN DROP TABLE pg_temp.t_files; END IF;
  CREATE TEMP TABLE t_files ON COMMIT DROP AS
    SELECT f.source_id, f.photo_path,
           CASE WHEN jsonb_typeof(f.exploded_views) = 'array' THEN f.exploded_views ELSE '[]'::jsonb END AS exploded_views,
           CASE WHEN jsonb_typeof(f.documents) = 'array' THEN f.documents ELSE '[]'::jsonb END AS documents,
           COALESCE(jsonb_typeof(f.documents) = 'array', false) AS documents_fournis,
           NULL::uuid AS model_id
    FROM jsonb_to_recordset(p_files) AS f(source_id text, photo_path text, exploded_views jsonb, documents jsonb);
  CREATE INDEX ON t_files (source_id);
  ANALYZE t_files;
  IF (SELECT count(*) - count(DISTINCT source_id) FROM t_files) > 0 THEN
    RAISE EXCEPTION 'model_en_double' USING ERRCODE = '22023';
  END IF;

  UPDATE t_files f SET model_id = em.id
  FROM majordhome.equipment_models em
  WHERE em.org_id = p_org_id AND em.brand_key = v_bk AND em.source_id = f.source_id;
  SELECT f.source_id INTO v_ref FROM t_files f WHERE f.model_id IS NULL LIMIT 1;
  IF v_ref IS NOT NULL THEN
    RAISE EXCEPTION 'modele_introuvable: %', v_ref USING ERRCODE = '22023';
  END IF;

  IF to_regclass('pg_temp.t_docs') IS NOT NULL THEN DROP TABLE pg_temp.t_docs; END IF;
  CREATE TEMP TABLE t_docs ON COMMIT DROP AS
    SELECT f.model_id, d.id AS source_doc_id, d.type, d.label, d.file_name, d.storage_path, d.file_size, d.mime_type, d."fileKey" AS file_key
    FROM t_files f
    CROSS JOIN LATERAL jsonb_to_recordset(f.documents)
      AS d(id text, type text, label text, file_name text, storage_path text, file_size bigint, mime_type text, "fileKey" text);
  CREATE INDEX ON t_docs (model_id, source_doc_id);
  ANALYZE t_docs;

  -- Tout chemin écrit doit être sous le dossier de l'org (les colonnes texte de equipment_models n'ont pas de CHECK).
  SELECT x.p INTO v_ref FROM (
    SELECT photo_path AS p FROM t_files WHERE photo_path IS NOT NULL
    UNION ALL SELECT v ->> 'path' FROM t_files, jsonb_array_elements(exploded_views) v
    UNION ALL SELECT storage_path FROM t_docs
  ) x WHERE x.p IS NULL OR x.p NOT LIKE v_prefix || '%' LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'chemin_hors_org: %', COALESCE(v_ref, '(vide)') USING ERRCODE = '22023';
  END IF;
  SELECT source_doc_id INTO v_ref FROM t_docs
  WHERE COALESCE(source_doc_id, '') = '' OR COALESCE(file_name, '') = ''
     OR type IS NULL OR type NOT IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre') LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'document_invalide: %', COALESCE(v_ref, '(sans identifiant)') USING ERRCODE = '22023';
  END IF;

  UPDATE majordhome.equipment_models em SET
    photo_path = COALESCE(f.photo_path, em.photo_path),
    exploded_views = CASE WHEN jsonb_array_length(f.exploded_views) > 0 THEN f.exploded_views ELSE em.exploded_views END,
    updated_at = now()
  FROM t_files f WHERE em.id = f.model_id;
  GET DIAGNOSTICS v_models = ROW_COUNT;

  DELETE FROM majordhome.equipment_documents d
  USING t_files f
  WHERE d.equipment_model_id = f.model_id AND f.documents_fournis
    AND d.source ? 'id'  -- document RELEVÉ seulement : un document web passé par une fusion n'a pas d'identifiant du site
    AND NOT EXISTS (SELECT 1 FROM t_docs t WHERE t.model_id = f.model_id AND t.source_doc_id = d.source ->> 'id');
  GET DIAGNOSTICS v_retires = ROW_COUNT;

  INSERT INTO majordhome.equipment_documents
    (org_id, brand, model, document_type, label, file_name, storage_path, file_size, mime_type, equipment_model_id, source)
  SELECT p_org_id, em.brand, em.reference, t.type, NULLIF(btrim(t.label), ''), t.file_name, t.storage_path, t.file_size::integer, t.mime_type,
         em.id, jsonb_build_object('site', em.source ->> 'site', 'id', t.source_doc_id, 'fileKey', t.file_key, 'version', p_source_version)
  FROM t_docs t JOIN majordhome.equipment_models em ON em.id = t.model_id
  ON CONFLICT (equipment_model_id, (source ->> 'id')) WHERE equipment_model_id IS NOT NULL DO UPDATE SET
    document_type = EXCLUDED.document_type, label = EXCLUDED.label, file_name = EXCLUDED.file_name,
    storage_path = EXCLUDED.storage_path, file_size = EXCLUDED.file_size, mime_type = EXCLUDED.mime_type, source = EXCLUDED.source;
  GET DIAGNOSTICS v_docs = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'modeles', v_models, 'documents', v_docs, 'documents_retires', v_retires);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.equipment_models_set_files(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_models_set_files(uuid, text, text, jsonb) TO service_role;
COMMENT ON FUNCTION public.equipment_models_set_files(uuid, text, text, jsonb) IS
  'Seul écrivain des fichiers d''un modèle d''appareil (service_role) : photo et vues éclatées posées si fournies, documents relevés remplacés par la liste (lignes seulement — les objets Storage, partagés par contenu, restent). Refuse un chemin hors du dossier de l''org.';

-- ---------------------------------------------------------------------------------------------------------------
-- 11. Chargeur de la référence (20261207_1) : corps repris À L'IDENTIQUE, plus la clôture des propositions que la
--     référence couvre désormais (ref_proposition_couverte, § 5). La référence se charge par lots (Invicta, Edilkamin,
--     2 000 éléments au plus par appel) : sans cela, une proposition née entre deux lots resterait ouverte alors que
--     le lot suivant apporte le nom.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ref_reference_charger(p_lot jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_rattaches int;
  v_propositions int;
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

  -- Propositions que la référence couvre désormais (chargement par lots : un nom proposé sous un lot partiel peut être
  -- apporté par le lot suivant) : closes « rattachee », journalisées sans auteur (geste du chargeur, pas de l'éditeur).
  WITH closes AS (
    UPDATE majordhome.ref_propositions p SET statut = 'rattachee', updated_at = now()
    WHERE p.statut = 'ouverte' AND (majordhome.ref_proposition_couverte(p.nature, p.texte_cle, p.marque)) IS TRUE
    RETURNING p.*
  )
  INSERT INTO majordhome.reference_journal (geste, objet, avant, apres, auteur)
  SELECT 'rattachee_au_chargement', jsonb_build_object('type', 'proposition', 'id', c.id),
         to_jsonb(c) || jsonb_build_object('statut', 'ouverte'), to_jsonb(c), NULL
  FROM closes c;
  GET DIAGNOSTICS v_propositions = ROW_COUNT;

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
    'equipment_models_rattaches', v_rattaches,
    'propositions_rattachees', v_propositions);
END;
$$;
COMMENT ON FUNCTION public.ref_reference_charger(jsonb) IS 'Référence commune : charge un lot (marques, modèles, électroniques, composants, liens, alias) par upsert sur la clé, sans jamais rien effacer, puis rattache les equipment_models relevés et clôt « rattachee » les propositions que la référence couvre désormais (journalisé). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 12. Bibliothèque (20261203_3) : corps repris À L'IDENTIQUE, plus les liens tirés des étiquettes posées des documents
--     partagés (CTE `etiquettes`). Un dépôt de l'éditeur (source sans entreprise) n'a aucune ligne d'entreprise : sans
--     ces liens il tomberait toujours sous « Autres modèles ». La liste des documents partagés est inchangée (toute la
--     couche commune, sans `apporte_par_org`) : aucune organisation n'est rendue.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bibliotheque_lire(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_resultat jsonb;
BEGIN
  -- Gardes en positif : un verdict NULL refuse.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF (p_org_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM core.organization_members om
                  WHERE om.user_id = auth.uid() AND om.org_id = p_org_id AND om.status = 'active')
      -- entreprise DE MAJORD'HOME : core.organization_members est partagée avec les autres applications de l'instance
      AND EXISTS (SELECT 1 FROM majordhome.organizations mo WHERE mo.core_org_id = p_org_id)
      AND majordhome.role_can(p_org_id, 'documents', 'view') IS TRUE) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  WITH lignes AS (
    -- documents de l'entreprise valables pour un modèle ou une marque, et le document partagé dont ils sont la source
    -- `modele_ref` : le modèle du référentiel que la ligne sert. Une ligne relevée le porte ; un dépôt à la main
    -- (« Tous les <modèle> », toujours sans equipment_model_id) est rattaché au modèle de même marque et de même nom
    -- s'il est UNIQUE — sinon la ligne du modèle resterait vide alors qu'un document le sert. Deux modèles de même
    -- nom : on ne devine pas, le dépôt reste sous le modèle tel que saisi.
    SELECT ed.id, ed.scope, ed.brand, ed.model, ed.brand_key, ed.model_key, ed.document_type,
           ed.label, ed.file_name, ed.storage_path, ed.source, c.id AS commun_id,
           COALESCE(ed.equipment_model_id, ref.id) AS modele_ref
    FROM majordhome.equipment_documents ed
    LEFT JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id
    LEFT JOIN majordhome.rag_documents c ON c.id = s.rag_document_id AND c.couche = 'commune'
    LEFT JOIN LATERAL (
      SELECT (array_agg(m.id))[1] AS id
      FROM majordhome.equipment_models m
      WHERE ed.scope = 'modele' AND ed.equipment_model_id IS NULL
        AND ed.brand_key IS NOT NULL AND ed.model_key IS NOT NULL
        AND m.org_id = p_org_id AND m.brand_key = ed.brand_key AND m.model_name_key = ed.model_key
      HAVING count(*) = 1
    ) ref ON true
    WHERE ed.org_id = p_org_id AND ed.scope IN ('modele', 'marque')
  ),
  etiquettes AS (
    -- documents partagés étiquetés (dépôt de l'éditeur compris, qui n'a aucune ligne d'entreprise) : une cible POSÉE de
    -- modèle ou de famille de la référence commune désigne les modèles du référentiel DE CETTE ENTREPRISE rattachés à
    -- la référence (equipment_models.ref_modele), une famille aussi ceux de ses variantes. Ni la cible ni le document
    -- ne portent d'organisation ; seuls les modèles de l'appelant sont lus. Une cible à valider ne range rien.
    SELECT DISTINCT c.document_id, m.id AS modele_id
    FROM majordhome.rag_document_cibles c
    JOIN majordhome.rag_documents d ON d.id = c.document_id AND d.couche = 'commune'
    JOIN majordhome.ref_modeles r ON r.cle = c.cible OR (c.nature = 'famille' AND r.famille = c.cible)
    JOIN majordhome.equipment_models m ON m.org_id = p_org_id AND m.ref_modele = r.cle
    WHERE c.statut = 'posee' AND c.nature IN ('modele', 'famille')
  ),
  liens AS (
    SELECT DISTINCT COALESCE(l.commun_id, l.id) AS document_id,
           CASE WHEN l.scope = 'marque' THEN NULL
                WHEN l.modele_ref IS NOT NULL THEN l.modele_ref::text
                ELSE 'texte:' || COALESCE(l.brand_key, '') || '|' || COALESCE(l.model_key, '') END AS modele_id,
           l.scope AS portee
    FROM lignes l
    UNION
    SELECT e.document_id, e.modele_id::text, 'modele'
    FROM etiquettes e
  ),
  documents AS (
    -- partagés : toute la couche commune, y compris ce que l'entreprise n'a pas apporté
    SELECT c.id, true AS partage, c.titre, c.document_type AS type, c.marque, c.statut AS etat, c.origine,
           c.storage_path AS copie,
           (SELECT min(l.storage_path) FROM lignes l WHERE l.commun_id = c.id) AS fichier
    FROM majordhome.rag_documents c
    WHERE c.couche = 'commune'
    UNION ALL
    -- propres à l'entreprise : ses lignes qui ne sont la source d'aucun document partagé
    SELECT l.id, false, COALESCE(NULLIF(btrim(l.label), ''), NULLIF(btrim(l.file_name), ''), 'Document'), l.document_type,
           NULLIF(btrim(l.brand), ''), 'non_indexe',
           CASE WHEN l.source IS NULL THEN 'depot' WHEN l.storage_path LIKE '%/equipment-models/web/%' THEN 'web' ELSE 'releve' END,
           NULL, l.storage_path
    FROM lignes l
    WHERE l.commun_id IS NULL
  ),
  modeles AS (
    -- modèles du référentiel de l'entreprise : servis par un document, ou installés chez un client
    SELECT m.id::text AS id, m.brand AS marque, COALESCE(NULLIF(btrim(m.model_name), ''), m.name) AS nom,
           EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.equipment_model_id = m.id) AS installe
    FROM majordhome.equipment_models m
    WHERE m.org_id = p_org_id
      AND (EXISTS (SELECT 1 FROM lignes l WHERE l.modele_ref = m.id)
           OR EXISTS (SELECT 1 FROM etiquettes e WHERE e.modele_id = m.id)
           OR EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.equipment_model_id = m.id))
    UNION ALL
    -- modèles saisis à la main sur un dépôt, absents du référentiel (ou ambigus) : marque et modèle tels que saisis
    SELECT 'texte:' || COALESCE(l.brand_key, '') || '|' || COALESCE(l.model_key, ''), min(l.brand), min(l.model), false
    FROM lignes l
    WHERE l.scope = 'modele' AND l.modele_ref IS NULL
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'documents', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'partage', d.partage, 'titre', d.titre, 'type', d.type, 'marque', d.marque, 'etat', d.etat,
        'origine', d.origine, 'copie', d.copie, 'fichier', d.fichier) ORDER BY d.titre, d.id) FROM documents d), '[]'::jsonb),
    'liens', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'document_id', l.document_id, 'modele_id', l.modele_id, 'portee', l.portee)) FROM liens l), '[]'::jsonb),
    'modeles', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'marque', m.marque, 'nom', m.nom, 'installe', m.installe) ORDER BY m.marque, m.nom, m.id) FROM modeles m), '[]'::jsonb)
  ) INTO v_resultat;
  RETURN v_resultat;
END;
$$;
COMMENT ON FUNCTION public.bibliotheque_lire(uuid) IS 'Bibliothèque des documents d''une entreprise (droit documents.view) : documents partagés (dépôts de l''éditeur compris) et propres à l''entreprise, liens aux modèles (lignes de l''entreprise et étiquettes posées de la référence commune), modèles du référentiel. Ne rend jamais qui a apporté un document partagé, son erreur ni son coût.';
REVOKE EXECUTE ON FUNCTION public.bibliotheque_lire(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bibliotheque_lire(uuid) TO authenticated, service_role;
