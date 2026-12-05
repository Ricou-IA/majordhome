-- 20261209_3_prealables_enrichissement.sql
-- Étiquetage des documents, tranche 3 (préalables) : ce que l'enrichissement des passages exige avant d'être écrit.
--   Section 1 : état de l'étape d'enrichissement sur rag_documents, cibles PAR PASSAGE (rag_passage_cibles) et leur
--               écrivain, remise de l'enrichissement à « a_faire » quand ses données d'entrée changent, écrivain
--               interne des propositions (ref_propositions_noter, partagé avec l'identification).
--   Section 2 : alarmes (sous leur carte), concepts, héritages de métiers dans la référence commune, nature « alarme »
--               dans les CHECK, validation et chargeur de l'éditeur étendus (en-tête détaillé à la section)
--   Section 3 : (tâche 4) candidats d'un document
-- Ordre : après 20261207_2 (rag_identification_ecrire, rag_document_cibles), 20261207_3 et 20261209_1. Les sections 2 et 3
-- s'ajoutent à ce fichier ; rien n'est appliqué en production sans l'accord d'Eric.
--
-- Règles :
--   • Une cible de passage se lit avec la même règle que le passage (rag_peut_lire sur la couche du passage) ; aucune
--     écriture hors RPC. Même vocabulaire de nature / statut / origine que rag_document_cibles (la nature « alarme » est
--     ajoutée à ces deux tables, à ref_alias et à ref_propositions par la section 2 : les CHECK portent un nom).
--   • L'étape d'enrichissement a son propre bail et son propre jeton (colonnes enrichissement_*), comme l'identification.
--     enrichissement NULL = jamais tenté (vaut « a_faire »).
--   • Remise à « a_faire » (majordhome.rag_enrichissement_remettre) : quand l'ensemble des cibles POSÉES d'un document
--     change (rag_identification_ecrire), et quand sa génération active change (déclencheur). Un enrichissement en cours
--     perd son jeton : son écriture sera refusée (jeton_invalide) et le document repris.
--   • Passage « traité, zéro cible » : une ligne { "passage_id": … } sans nature ni cible (absentes ou nulles TOUTES LES
--     DEUX ; une seule des deux = ligne_invalide) passe la garde passage_etranger, n'insère rien et inclut le passage dans
--     le remplacement : ses anciennes cibles disparaissent. Le consommateur cite donc TOUS les passages d'un lot, avec ou
--     sans cible, sinon une cible périmée resterait sur un passage que l'enrichissement ne pose plus.
--   • rag_passage_cibles_ecrire : sous verrou du document, jeton + bail + génération vérifiés ; remplace les lignes des
--     seuls passages cités. Refus nommés (rien n'est écrit) : jeton_invalide, bail_expire, generation_changee,
--     passage_etranger, cible_inconnue (+ ligne_invalide, parametres_invalides, document_introuvable).
--
-- Toutes les RPC : SECURITY DEFINER, service_role seul (REVOKE FROM PUBLIC, anon, authenticated) ; les fonctions internes
-- (majordhome.*) n'ont aucun GRANT ou le seul service_role selon leur appelant.
-- Répétition : scripts/migration-rehearsal/assert-prealables-enrichissement.sql (chaîne dans son en-tête).
--
-- RETOUR ARRIÈRE (tout le fichier, sections 3 → 2 → 1, UNE SEULE transaction : entre deux étapes l'identification en
-- service et la validation de l'éditeur planteraient). Les lignes « --   » ci-dessous sont le SQL à jouer tel quel ;
-- « @rejouer <fonction> » = rejouer le bloc de cette fonction dans supabase/migrations/20261207_2_rag_identification.sql
-- (du « CREATE OR REPLACE FUNCTION » au « GRANT EXECUTE … TO service_role; » inclus : définition d'avant, COMMENT et droits).
-- Éprouvé sur le harnais : scripts/migration-rehearsal/retour-arriere-20261209_3.mjs lit ces lignes (jamais une copie) et
-- écrit le SQL complet ; assert-prealables-retour-arriere.sql le vérifie (à jouer EN DERNIER : il défait la migration).
--   BEGIN;
--   -- Section 3
--   DROP FUNCTION IF EXISTS public.ref_candidats_document(uuid);
--   -- Section 2 : fonctions d'avant (ref_proposition_couverte à trois arguments d'abord : la liste et le chargeur l'appellent)
--   @rejouer majordhome.ref_cible_existe                 -- 20261207_2 § 3
--   @rejouer majordhome.ref_proposition_couverte         -- 20261207_2 § 5
--   @rejouer public.reference_validation_lister          -- 20261207_2 § 9.1
--   @rejouer public.reference_validation_agir            -- 20261207_2 § 9.2
--   @rejouer public.ref_reference_charger                -- 20261207_2 § 11
--   DROP FUNCTION IF EXISTS majordhome.ref_proposition_couverte(text, text, text, text);
--   -- Section 2 : les lignes de nature « alarme » partent AVANT les CHECK et l'unicité d'avant
--   DELETE FROM majordhome.ref_alias WHERE nature = 'alarme';
--   DELETE FROM majordhome.ref_propositions WHERE nature = 'alarme';
--   DELETE FROM majordhome.rag_document_cibles WHERE nature = 'alarme';
--   DELETE FROM majordhome.rag_passage_cibles WHERE nature = 'alarme';
--   ALTER TABLE majordhome.ref_alias DROP CONSTRAINT ref_alias_nature_check,
--     ADD CONSTRAINT ref_alias_nature_check CHECK (nature IN ('marque', 'modele', 'electronique', 'composant'));
--   ALTER TABLE majordhome.rag_document_cibles DROP CONSTRAINT rag_document_cibles_nature_check,
--     ADD CONSTRAINT rag_document_cibles_nature_check CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant'));
--   ALTER TABLE majordhome.rag_passage_cibles DROP CONSTRAINT rag_passage_cibles_nature_check,
--     ADD CONSTRAINT rag_passage_cibles_nature_check CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant'));
--   ALTER TABLE majordhome.ref_propositions DROP CONSTRAINT ref_propositions_nature_check,
--     ADD CONSTRAINT ref_propositions_nature_check CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant'));
--   ALTER TABLE majordhome.ref_propositions DROP CONSTRAINT ref_propositions_alarme_carte,
--     DROP CONSTRAINT ref_propositions_unique, DROP COLUMN electronique,
--     ADD CONSTRAINT ref_propositions_unique UNIQUE NULLS NOT DISTINCT (nature, texte_cle, marque);
--   DROP TRIGGER IF EXISTS ref_alias_alarme_cible ON majordhome.ref_alias;
--   DROP FUNCTION IF EXISTS majordhome.ref_alias_verifier_alarme();
--   DROP TABLE IF EXISTS majordhome.ref_metier_heritages, majordhome.ref_concepts, majordhome.ref_alarmes;
--   DROP FUNCTION IF EXISTS majordhome.ref_alarmes_poser_cle();
--   DROP FUNCTION IF EXISTS majordhome.ref_cle_code(text);
--   -- Section 1 : rag_identification_ecrire d'avant AVANT de supprimer le noter, la remise et l'empreinte qu'elle appelle
--   @rejouer public.rag_identification_ecrire            -- 20261207_2 § 8.2
--   DROP TRIGGER IF EXISTS rag_documents_enrichissement_generation ON majordhome.rag_documents;
--   DROP FUNCTION IF EXISTS majordhome.rag_documents_enrichissement_generation();
--   DROP FUNCTION IF EXISTS public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb);
--   DROP TABLE IF EXISTS majordhome.rag_passage_cibles;
--   DROP FUNCTION IF EXISTS majordhome.ref_propositions_noter(uuid, jsonb);
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_remettre(uuid, text);
--   DROP FUNCTION IF EXISTS majordhome.rag_cibles_posees_empreinte(uuid);
--   ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_enrichissement_check,
--     DROP COLUMN IF EXISTS enrichissement, DROP COLUMN IF EXISTS enrichissement_version, DROP COLUMN IF EXISTS enrichissement_jeton,
--     DROP COLUMN IF EXISTS enrichissement_bail_jusqua, DROP COLUMN IF EXISTS enrichissement_essais,
--     DROP COLUMN IF EXISTS enrichissement_reprendre_apres;
--   COMMIT;

-- ===============================================================================================================
-- SECTION 1 : état de l'enrichissement, cibles par passage, remise à « a_faire »
-- ===============================================================================================================

-- ---------------------------------------------------------------------------------------------------------------
-- 1.1 État de l'étape sur rag_documents (aucun GRANT de colonne : authenticated garde sa liste de 20261201_1)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.rag_documents
  ADD COLUMN IF NOT EXISTS enrichissement text NULL,
  ADD COLUMN IF NOT EXISTS enrichissement_version int NULL,
  ADD COLUMN IF NOT EXISTS enrichissement_jeton uuid NULL,
  ADD COLUMN IF NOT EXISTS enrichissement_bail_jusqua timestamptz NULL,
  ADD COLUMN IF NOT EXISTS enrichissement_essais int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS enrichissement_reprendre_apres timestamptz NULL;
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_enrichissement_check;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_enrichissement_check
  CHECK (enrichissement IS NULL OR enrichissement IN ('a_faire', 'en_cours', 'faite', 'echec'));
COMMENT ON COLUMN majordhome.rag_documents.enrichissement IS 'Enrichissement des passages (cibles par passage) : NULL = jamais tenté (vaut a_faire) ; a_faire → en_cours (bail, jeton) → faite | echec. Remis à a_faire par majordhome.rag_enrichissement_remettre quand les cibles posées ou la génération active changent. Jamais lisible par authenticated.';
COMMENT ON COLUMN majordhome.rag_documents.enrichissement_version IS 'Version de la règle d''enrichissement qui a produit l''état « faite » (une règle plus récente le rend à refaire).';
COMMENT ON COLUMN majordhome.rag_documents.enrichissement_jeton IS 'Jeton du porteur du bail d''enrichissement ; rag_passage_cibles_ecrire refuse tout autre (jeton_invalide).';
COMMENT ON COLUMN majordhome.rag_documents.enrichissement_bail_jusqua IS 'Fin du bail d''enrichissement ; passé ce délai l''écriture est refusée (bail_expire) et le document peut être repris.';

-- ---------------------------------------------------------------------------------------------------------------
-- 1.2 Cibles par passage
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_passage_cibles (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  generation int NOT NULL,
  nature     text NOT NULL,
  cible      text NOT NULL,
  statut     text NOT NULL,
  origine    text NOT NULL,
  confiance  text NULL,
  raison     text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (passage_id, nature, cible),
  -- Contraintes NOMMÉES : la section 2 remplace le CHECK de nature (alarme), ici et sur rag_document_cibles.
  CONSTRAINT rag_passage_cibles_nature_check CHECK (nature IN ('marque', 'modele', 'famille', 'electronique', 'composant')),
  CONSTRAINT rag_passage_cibles_statut_check CHECK (statut IN ('posee', 'a_valider', 'rejetee')),
  CONSTRAINT rag_passage_cibles_origine_check CHECK (origine IN ('indice', 'lecture', 'humain')),
  CONSTRAINT rag_passage_cibles_confiance_check CHECK (confiance IS NULL OR confiance IN ('haute', 'basse'))
);
COMMENT ON TABLE majordhome.rag_passage_cibles IS 'Étiquetage tranche 3 : cibles (référence commune) propres à UN passage, plus fines que celles du document (rag_document_cibles). generation = celle du passage (recopiée, pour juger la fraîcheur sans jointure). Lecture : même règle que le passage (rag_peut_lire sur sa couche). Écriture : public.rag_passage_cibles_ecrire (service_role) seulement. Supprimée avec son passage.';
CREATE INDEX IF NOT EXISTS rag_passage_cibles_cible_idx ON majordhome.rag_passage_cibles (nature, cible);

ALTER TABLE majordhome.rag_passage_cibles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_passage_cibles_select ON majordhome.rag_passage_cibles;
CREATE POLICY rag_passage_cibles_select ON majordhome.rag_passage_cibles FOR SELECT
  USING (EXISTS (SELECT 1 FROM majordhome.rag_passages p
                 WHERE p.id = rag_passage_cibles.passage_id
                   AND (majordhome.rag_peut_lire(p.couche, p.org_id, p.created_by)) IS TRUE));
REVOKE ALL ON majordhome.rag_passage_cibles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_passage_cibles TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 1.3 Remise à « a_faire » (interne : le déclencheur et rag_identification_ecrire l'appellent)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_enrichissement_remettre(p_document_id uuid, p_raison text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  -- La raison n'est pas stockée (réservée à un journal futur) mais contrôlée : une valeur hors liste est un bug d'appelant.
  IF (p_raison IN ('cible_posee', 'validation', 'generation')) IS NOT TRUE THEN
    RAISE EXCEPTION 'raison_invalide' USING ERRCODE = '22023';
  END IF;
  UPDATE majordhome.rag_documents d
  SET enrichissement = 'a_faire',
      enrichissement_jeton = NULL,
      enrichissement_essais = 0,
      enrichissement_reprendre_apres = NULL
  WHERE d.id = p_document_id;
END;
$$;
COMMENT ON FUNCTION majordhome.rag_enrichissement_remettre(uuid, text) IS 'Étiquetage tranche 3 : remet l''enrichissement d''un document à a_faire (jeton NULL, essais 0, reprise NULL). p_raison ∈ cible_posee | validation | generation, contrôlée, non stockée. Interne : service_role seul.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_enrichissement_remettre(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_enrichissement_remettre(uuid, text) TO service_role;

-- Empreinte de l'ensemble des cibles POSÉES d'un document : (nature, cible, serie_min, serie_max), triées.
CREATE OR REPLACE FUNCTION majordhome.rag_cibles_posees_empreinte(p_document_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT COALESCE(string_agg(c.nature || '|' || c.cible || '|' || COALESCE(c.serie_min::text, '') || '|' || COALESCE(c.serie_max::text, ''),
                             E'\n' ORDER BY c.nature, c.cible, c.serie_min NULLS FIRST, c.serie_max NULLS FIRST), '')
  FROM majordhome.rag_document_cibles c
  WHERE c.document_id = p_document_id AND c.statut = 'posee';
$$;
COMMENT ON FUNCTION majordhome.rag_cibles_posees_empreinte(uuid) IS 'Étiquetage tranche 3 : empreinte (texte trié) de l''ensemble (nature, cible, serie_min, serie_max) des cibles posées d''un document. Comparée avant / après une identification. Interne : service_role seul.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_cibles_posees_empreinte(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_cibles_posees_empreinte(uuid) TO service_role;

-- Nouvelle génération active ⇒ les passages ne sont plus les mêmes ⇒ enrichissement à refaire.
CREATE OR REPLACE FUNCTION majordhome.rag_documents_enrichissement_generation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  PERFORM majordhome.rag_enrichissement_remettre(NEW.id, 'generation');
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_documents_enrichissement_generation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS rag_documents_enrichissement_generation ON majordhome.rag_documents;
CREATE TRIGGER rag_documents_enrichissement_generation
  AFTER UPDATE OF generation_active ON majordhome.rag_documents
  FOR EACH ROW
  WHEN (OLD.generation_active IS DISTINCT FROM NEW.generation_active)
  EXECUTE FUNCTION majordhome.rag_documents_enrichissement_generation();

-- ---------------------------------------------------------------------------------------------------------------
-- 1.4 Écrivain des cibles par passage
--     p_lignes = [{ passage_id, nature, cible, statut, origine, confiance?, raison? }]
--     Retourne le nombre de lignes écrites. Ne modifie pas l'état du document (c'est à l'appelant de le faire avancer).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_passage_cibles_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_lignes jsonb)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_lignes jsonb := COALESCE(p_lignes, '[]'::jsonb);
  v_x jsonb;
  v_n int;
BEGIN
  IF (CASE WHEN jsonb_typeof(v_lignes) = 'array' THEN jsonb_array_length(v_lignes) <= 5000 END) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.enrichissement = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.enrichissement_jeton = p_jeton) IS NOT TRUE THEN
    RAISE EXCEPTION 'jeton_invalide' USING ERRCODE = '55000';
  END IF;
  IF (v_doc.enrichissement_bail_jusqua > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_expire' USING ERRCODE = '55000';
  END IF;
  IF (p_generation IS NOT NULL AND p_generation = v_doc.generation_active) IS NOT TRUE THEN
    RAISE EXCEPTION 'generation_changee' USING ERRCODE = '55000';
  END IF;

  FOR v_x IN SELECT e FROM jsonb_array_elements(v_lignes) e LOOP
    -- Ligne « passage traité, zéro cible » : nature ET cible absentes ou nulles toutes les deux. Une seule des deux = invalide.
    IF (jsonb_typeof(v_x) = 'object'
        AND v_x->>'passage_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND ((v_x->>'nature' IS NULL AND v_x->>'cible' IS NULL)
             OR (btrim(COALESCE(v_x->>'cible', '')) <> ''
                 AND v_x->>'nature' IS NOT NULL
                 AND v_x->>'statut' IN ('posee', 'a_valider', 'rejetee')
                 AND v_x->>'origine' IN ('indice', 'lecture', 'humain')
                 AND (v_x->>'confiance' IS NULL OR v_x->>'confiance' IN ('haute', 'basse'))))) IS NOT TRUE THEN
      RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM majordhome.rag_passages p
                   WHERE p.id = (v_x->>'passage_id')::uuid AND p.document_id = p_document_id AND p.generation = p_generation) THEN
      RAISE EXCEPTION 'passage_etranger' USING ERRCODE = '22023';
    END IF;
    IF v_x->>'nature' IS NOT NULL AND (majordhome.ref_cible_existe(v_x->>'nature', v_x->>'cible')) IS NOT TRUE THEN
      RAISE EXCEPTION 'cible_inconnue' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Remplacement : les lignes des passages cités, et seulement les leurs, dans la même transaction.
  DELETE FROM majordhome.rag_passage_cibles c
  WHERE c.passage_id IN (SELECT DISTINCT (x->>'passage_id')::uuid FROM jsonb_array_elements(v_lignes) x);

  -- Une même (passage, nature, cible) répétée dans la demande : la première l'emporte.
  INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine, confiance, raison)
  SELECT (x->>'passage_id')::uuid, p_generation, x->>'nature', btrim(x->>'cible'), x->>'statut', x->>'origine',
         x->>'confiance', NULLIF(left(btrim(COALESCE(x->>'raison', '')), 500), '')
  FROM jsonb_array_elements(v_lignes) WITH ORDINALITY AS t(x, ord)
  WHERE x->>'nature' IS NOT NULL
  ORDER BY ord
  ON CONFLICT ON CONSTRAINT rag_passage_cibles_pkey DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
COMMENT ON FUNCTION public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb) IS 'Étiquetage tranche 3 : écrit les cibles de passages d''un document sous bail d''enrichissement. Refus nommés sans rien écrire : jeton_invalide (jeton ≠ enrichissement_jeton ou pas en_cours), bail_expire, generation_changee, passage_etranger (passage d''un autre document ou d''une autre génération), cible_inconnue (absente de la référence commune). Remplace les lignes des seuls passages cités ; une ligne { passage_id } sans nature ni cible vide le passage. Rend le nombre de lignes écrites. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 1.5 Écrivain des propositions d'ajout à la référence (interne). Extrait de rag_identification_ecrire, dont il reprend
--     le bloc à l'identique : appelé par elle (identification) et par l'écrivain de l'enrichissement des passages
--     (20261210_1, sous son propre jeton). `noms` = [{ nature, texte, marque?, electronique? }] (200 au plus).
--     Une proposition d'alarme porte sa carte (`electronique`, qui doit exister) ; sans carte, ou avec une carte inconnue,
--     elle est ignorée (jamais un lot annulé) et comptée dans `alarmes_sans_carte`. Une carte donnée à une autre nature est
--     ignorée. Rend { propositions, alarmes_sans_carte } : `propositions` = lignes insérées ou comptées (ON CONFLICT).
--     p_document_id n'écrit rien (une proposition ne porte jamais d'id de document) : il est réservé à l'appelant.
--     Aucun GRANT : appelée par des fonctions SECURITY DEFINER seulement ; ni anon, ni authenticated, ni service_role.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_propositions_noter(p_document_id uuid, p_noms jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_noms jsonb := COALESCE(p_noms, '[]'::jsonb);
  v_n_prop int;
  v_alarmes_sans_carte int;
BEGIN
  IF (jsonb_typeof(v_noms) = 'array' AND jsonb_array_length(v_noms) <= 200) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;

  SELECT count(DISTINCT (majordhome.ref_cle_nom(x->>'texte'), NULLIF(lower(btrim(COALESCE(x->>'marque', ''))), ''), NULLIF(btrim(COALESCE(x->>'electronique', '')), '')))
    INTO v_alarmes_sans_carte
  FROM jsonb_array_elements(v_noms) x
  WHERE jsonb_typeof(x) = 'object' AND x->>'nature' = 'alarme' AND majordhome.ref_cle_nom(x->>'texte') <> ''
    AND (EXISTS (SELECT 1 FROM majordhome.ref_electroniques e WHERE e.cle = NULLIF(btrim(COALESCE(x->>'electronique', '')), ''))) IS NOT TRUE;

  INSERT INTO majordhome.ref_propositions AS p (nature, texte, texte_cle, marque, electronique)
  SELECT DISTINCT ON (y.nature, y.texte_cle, y.marque, y.electronique) y.nature, y.texte, y.texte_cle, y.marque, y.electronique
  FROM (SELECT x->>'nature' AS nature, left(btrim(x->>'texte'), 200) AS texte,
               majordhome.ref_cle_nom(x->>'texte') AS texte_cle,
               NULLIF(lower(btrim(COALESCE(x->>'marque', ''))), '') AS marque,
               CASE WHEN x->>'nature' = 'alarme' THEN NULLIF(btrim(COALESCE(x->>'electronique', '')), '') END AS electronique
        FROM jsonb_array_elements(v_noms) x
        WHERE jsonb_typeof(x) = 'object') y
  WHERE y.texte_cle <> ''
    AND (y.nature <> 'alarme' OR EXISTS (SELECT 1 FROM majordhome.ref_electroniques e WHERE e.cle = y.electronique))
  ORDER BY y.nature, y.texte_cle, y.marque, y.electronique
  ON CONFLICT ON CONSTRAINT ref_propositions_unique
  DO UPDATE SET nb_documents = p.nb_documents + 1, updated_at = now();
  GET DIAGNOSTICS v_n_prop = ROW_COUNT;

  RETURN jsonb_build_object('propositions', v_n_prop, 'alarmes_sans_carte', v_alarmes_sans_carte);
END;
$$;
COMMENT ON FUNCTION majordhome.ref_propositions_noter(uuid, jsonb) IS 'Étiquetage : écrit les noms inconnus lus dans un document en propositions d''ajout à la référence (ref_propositions), une proposition d''alarme portant sa carte (sans carte ou carte inconnue : ignorée et comptée dans alarmes_sans_carte). Rend { propositions, alarmes_sans_carte }. Interne : appelée par rag_identification_ecrire et par l''écrivain de l''enrichissement ; aucun GRANT.';
REVOKE ALL ON FUNCTION majordhome.ref_propositions_noter(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 1.6 rag_identification_ecrire recréée : corps de 20261207_2 § 8.2 À L'IDENTIQUE, plus la remise de l'enrichissement
--     quand l'ensemble des cibles posées a changé (avant / après l'écriture).
-- ---------------------------------------------------------------------------------------------------------------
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
  v_posees_avant text;
  v_alarmes_sans_carte int;
  v_prop jsonb;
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

  -- (ajout 20261209_3) l'ensemble des cibles posées avant l'écriture, pour le comparer à celui d'après
  v_posees_avant := majordhome.rag_cibles_posees_empreinte(p_document_id);

  DELETE FROM majordhome.rag_document_cibles c
  WHERE c.document_id = p_document_id AND c.origine IN ('indice', 'lecture');

  -- Une cible de l'éditeur sur la même clé l'emporte (DO NOTHING) : un rejet reste un rejet.
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, serie_min, serie_max, origine, statut, confiance, raison)
  SELECT p_document_id, x->>'nature', x->>'cible', (x->>'serie_min')::bigint, (x->>'serie_max')::bigint,
         x->>'origine', x->>'statut', x->>'confiance', NULLIF(left(btrim(COALESCE(x->>'raison', '')), 500), '')
  FROM jsonb_array_elements(v_cibles) x
  ON CONFLICT ON CONSTRAINT rag_document_cibles_unique DO NOTHING;
  GET DIAGNOSTICS v_n_cibles = ROW_COUNT;

  -- (ajout 20261209_3) les noms inconnus deviennent des propositions : écrivain unique majordhome.ref_propositions_noter
  -- (même corps qu'avant, extrait pour que l'enrichissement des passages écrive ses propositions par la même règle)
  v_prop := majordhome.ref_propositions_noter(p_document_id, v_noms);
  v_n_prop := (v_prop->>'propositions')::int;
  v_alarmes_sans_carte := (v_prop->>'alarmes_sans_carte')::int;

  UPDATE majordhome.rag_documents d
  SET document_type = CASE WHEN d.document_type = 'a_identifier' AND p_type IS NOT NULL THEN p_type ELSE d.document_type END,
      identification = 'faite', identification_jeton = NULL, identification_bail = NULL, identification_essais = 0,
      updated_at = now()
  WHERE d.id = p_document_id
  RETURNING d.document_type INTO v_type;

  -- (ajout 20261209_3) l'ensemble des cibles posées a changé : l'enrichissement des passages est à refaire
  IF v_posees_avant IS DISTINCT FROM majordhome.rag_cibles_posees_empreinte(p_document_id) THEN
    PERFORM majordhome.rag_enrichissement_remettre(p_document_id, 'cible_posee');
  END IF;

  RETURN jsonb_build_object('document_id', p_document_id, 'cibles', v_n_cibles, 'propositions', v_n_prop, 'document_type', v_type,
                            'alarmes_sans_carte', v_alarmes_sans_carte);
END;
$$;
COMMENT ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) IS 'Étiquetage : écrit l''identification d''un document sous bail (55000 sinon) : remplace les cibles indice / lecture, garde les cibles humain, pose le type d''un document à identifier, compte les noms inconnus en propositions ; remet l''enrichissement des passages à a_faire quand l''ensemble des cibles posées a changé. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- ===============================================================================================================
-- SECTION 2 : alarmes, concepts, héritages de métiers dans la référence commune (tâche 3)
--   • majordhome.ref_cle_code : clé de comparaison d'un code d'alarme (jumelle de cleCode, src/lib/documents/identification.js ;
--     jeu partagé scripts/documents/data/codes-alarmes.json).
--   • ref_alarmes (toujours SOUS une carte), ref_concepts (par métier), ref_metier_heritages (un métier hérite d'un ou
--     plusieurs autres) : niveau application, sans org_id, mêmes droits et même RLS que les autres ref_*.
--   • nature « alarme » dans les CHECK de ref_alias, rag_document_cibles, rag_passage_cibles et ref_propositions ;
--     ref_propositions.electronique (la carte d'une proposition d'alarme) et son unicité à quatre colonnes.
--   • Recréées (corps courant de 20261207_2, plus ce qui est dit) : ref_cible_existe, ref_proposition_couverte (forme à
--     quatre arguments ; la forme à trois arguments la délègue), reference_validation_lister / _agir, ref_reference_charger.
--   • Une cible POSÉE qui change par une validation de l'éditeur remet l'enrichissement du document à « a_faire ».
--
-- RETOUR ARRIÈRE : voir la note unique en tête de fichier (sections 3 → 2 → 1, une seule transaction).
-- ===============================================================================================================

-- ---------------------------------------------------------------------------------------------------------------
-- 2.1 Clé de comparaison d'un code d'alarme. Même règle que cleCode : séparateurs retirés (espace, tabulation, espace
--     insécable U+00A0, espace fine insécable U+202F, point, tiret — et eux seuls), majuscules sur l'ASCII seulement
--     (jamais upper() : « ß » → « SS » selon la locale), lettres ASCII puis chiffres exigés (tout autre caractère rend
--     '' : la clé est vide), zéros de tête de la partie chiffrée retirés (« A05 » → « A5 », « A00 » → « A0 »).
--     Ne remplace jamais ref_cle_nom (qui garde les zéros) et n'en dérive pas.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_cle_code(p_texte text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN s.m IS NULL THEN ''
              ELSE s.m[1] || COALESCE(NULLIF(ltrim(s.m[2], '0'), ''), '0') END
  FROM (SELECT regexp_match(
                 translate(regexp_replace(COALESCE(p_texte, ''), '[ ' || chr(9) || chr(160) || chr(8239) || '.-]+', '', 'g'),
                           'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
                 '^([A-Z]+)([0-9]+)$') AS m) s;
$$;
COMMENT ON FUNCTION majordhome.ref_cle_code(text) IS 'Clé de comparaison d''un code d''alarme : séparateurs (espace, tabulation, U+00A0, U+202F, point, tiret) retirés, majuscules ASCII, lettres puis chiffres exigés (sinon chaîne vide), zéros de tête des chiffres retirés (A05 → A5). Jumeau SQL de cleCode (jeu partagé scripts/documents/data/codes-alarmes.json).';
REVOKE EXECUTE ON FUNCTION majordhome.ref_cle_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.ref_cle_code(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.2 Tables : alarmes (sous leur carte), concepts (par métier), héritages de métiers
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.ref_alarmes (
  cle          text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  electronique text NOT NULL REFERENCES majordhome.ref_electroniques(cle),
  code         text NOT NULL CHECK (btrim(code) <> ''),
  code_cle     text NOT NULL CHECK (code_cle <> ''),
  libelle      text NOT NULL,
  actif        boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_alarmes_unique UNIQUE (electronique, code_cle)
);
COMMENT ON TABLE majordhome.ref_alarmes IS 'Référence commune : une alarme n''existe que sous sa carte (electronique) ; code = tel qu''écrit sur l''appareil, code_cle = ref_cle_code(code), posé par la base ; unique par carte. Écriture : chargeur et validation (service_role).';

CREATE TABLE IF NOT EXISTS majordhome.ref_concepts (
  cle             text PRIMARY KEY CHECK (cle ~ '^[a-z0-9_]+$'),
  metier          text NOT NULL CHECK (btrim(metier) <> ''),
  famille_concept text NOT NULL CHECK (famille_concept IN ('sujet', 'geste', 'symptome')),
  libelle         text NOT NULL,
  parent          text NULL REFERENCES majordhome.ref_concepts(cle),
  mots            text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ref_concepts_parent_pas_soi CHECK (parent IS NULL OR parent <> cle)
);
COMMENT ON TABLE majordhome.ref_concepts IS 'Référence commune : concepts d''un métier (sujet, geste, symptôme), arborescence par parent, mots = formes écrites reconnues. Écriture : chargeur (service_role).';
CREATE INDEX IF NOT EXISTS ref_concepts_metier_idx ON majordhome.ref_concepts (metier);

CREATE TABLE IF NOT EXISTS majordhome.ref_metier_heritages (
  metier     text NOT NULL CHECK (btrim(metier) <> ''),
  herite_de  text NOT NULL CHECK (btrim(herite_de) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (metier, herite_de),
  CONSTRAINT ref_metier_heritages_pas_soi CHECK (metier <> herite_de)
);
COMMENT ON TABLE majordhome.ref_metier_heritages IS 'Référence commune : un métier hérite des concepts d''un ou plusieurs autres. Aucun cycle : le chargeur refuse tout lot qui en produit un (heritage_cycle).';

-- code_cle toujours posé par la base, jamais par l'appelant
CREATE OR REPLACE FUNCTION majordhome.ref_alarmes_poser_cle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  NEW.code_cle := majordhome.ref_cle_code(NEW.code);
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.ref_alarmes_poser_cle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ref_alarmes_poser_cle ON majordhome.ref_alarmes;
CREATE TRIGGER ref_alarmes_poser_cle BEFORE INSERT OR UPDATE OF code ON majordhome.ref_alarmes
  FOR EACH ROW EXECUTE FUNCTION majordhome.ref_alarmes_poser_cle();

-- Un alias d'alarme vise une alarme qui existe (ref_alias.cible est polymorphe : pas de clé étrangère possible).
CREATE OR REPLACE FUNCTION majordhome.ref_alias_verifier_alarme()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF NEW.nature = 'alarme' AND (EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = NEW.cible)) IS NOT TRUE THEN
    RAISE EXCEPTION 'alias_alarme_inconnue' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.ref_alias_verifier_alarme() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ref_alias_alarme_cible ON majordhome.ref_alias;
CREATE TRIGGER ref_alias_alarme_cible BEFORE INSERT OR UPDATE OF nature, cible ON majordhome.ref_alias
  FOR EACH ROW EXECUTE FUNCTION majordhome.ref_alias_verifier_alarme();

-- Droits et RLS : exactement ceux des autres ref_* (20261207_1) — lecture par un membre actif d'une entreprise de
-- Majord'home, aucune écriture hors RPC service_role, aucun droit pour anon.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ref_alarmes','ref_concepts','ref_metier_heritages'] LOOP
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

-- ---------------------------------------------------------------------------------------------------------------
-- 2.3 La nature « alarme » dans les quatre CHECK. Le nom d'une contrainte écrite en ligne est généré : on retrouve
--     par pg_constraint celle qui porte sur la colonne nature (une seule par table) avant de la remplacer par une
--     contrainte nommée <table>_nature_check. Listes = l'existant + alarme (ref_alias n'a pas « famille » : une
--     famille s'y cherche en « modele »).
-- ---------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  k record;
  v_liste text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ref_alias', 'rag_document_cibles', 'rag_passage_cibles', 'ref_propositions'] LOOP
    FOR k IN SELECT c.conname FROM pg_constraint c
              WHERE c.conrelid = ('majordhome.' || t)::regclass AND c.contype = 'c'
                AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'nature')]
    LOOP
      EXECUTE format('ALTER TABLE majordhome.%I DROP CONSTRAINT %I', t, k.conname);
    END LOOP;
    v_liste := CASE WHEN t = 'ref_alias' THEN '''marque'', ''modele'', ''electronique'', ''composant'', ''alarme'''
                    ELSE '''marque'', ''modele'', ''famille'', ''electronique'', ''composant'', ''alarme''' END;
    EXECUTE format('ALTER TABLE majordhome.%I ADD CONSTRAINT %I CHECK (nature IN (%s))', t, t || '_nature_check', v_liste);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.4 Propositions : une proposition d'alarme porte sa carte, et elle seule. L'unicité garde son nom
--     (rag_identification_ecrire s'y réfère par ON CONFLICT ON CONSTRAINT) et gagne la carte : le même texte peut être
--     proposé sous deux cartes.
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.ref_propositions
  ADD COLUMN IF NOT EXISTS electronique text NULL REFERENCES majordhome.ref_electroniques(cle);
ALTER TABLE majordhome.ref_propositions DROP CONSTRAINT IF EXISTS ref_propositions_alarme_carte;
ALTER TABLE majordhome.ref_propositions ADD CONSTRAINT ref_propositions_alarme_carte
  CHECK ((nature = 'alarme') = (electronique IS NOT NULL));
ALTER TABLE majordhome.ref_propositions DROP CONSTRAINT IF EXISTS ref_propositions_unique;
ALTER TABLE majordhome.ref_propositions ADD CONSTRAINT ref_propositions_unique
  UNIQUE NULLS NOT DISTINCT (nature, texte_cle, marque, electronique);
COMMENT ON COLUMN majordhome.ref_propositions.electronique IS 'Carte d''une proposition d''alarme (obligatoire pour la nature alarme, NULL sinon) : une alarme n''existe que sous sa carte.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2.5 ref_cible_existe : une alarme existe dans ref_alarmes (corps de 20261207_2 § 3 + une branche)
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
    WHEN 'alarme'       THEN EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = p_cible)
    ELSE false
  END;
$$;
COMMENT ON FUNCTION majordhome.ref_cible_existe(text, text) IS 'Étiquetage : la cible (nature, clé) existe-t-elle dans la référence commune ? modele = modèle qui n''est pas une famille ; famille = ref_modeles.est_famille ; alarme = ref_alarmes.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_cible_existe(text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.6 ref_proposition_couverte : une proposition d'alarme est couverte par un alias d'alarme d'une alarme de SA carte.
--     Forme à quatre arguments (la carte) = seule définition ; la forme à trois arguments (inchangée pour ses appelants et
--     ses droits) la délègue sans carte : une proposition d'alarme sans carte n'est jamais couverte. Corps de
--     20261207_2 § 5 repris à l'identique pour les autres natures.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_proposition_couverte(p_nature text, p_texte_cle text, p_marque text, p_electronique text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT CASE WHEN p_nature = 'alarme' THEN
    (p_electronique IS NOT NULL AND EXISTS (
       SELECT 1 FROM majordhome.ref_alias a
       JOIN majordhome.ref_alarmes al ON al.cle = a.cible
       WHERE a.nature = 'alarme' AND a.texte_cle = p_texte_cle AND al.electronique = p_electronique)
     OR (majordhome.ref_cle_code(p_texte_cle) <> '' AND EXISTS (
       SELECT 1 FROM majordhome.ref_alarmes al
       WHERE al.electronique = p_electronique AND al.code_cle = majordhome.ref_cle_code(p_texte_cle))))
  ELSE
  EXISTS (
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
                                          AND am.texte_cle = majordhome.ref_cle_nom(p_marque))))))
  END;
$$;
COMMENT ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) IS 'Étiquetage : la référence connaît-elle déjà ce nom proposé ? Alias de même nature (et de la même marque pour un modèle ou une famille) ; pour une alarme, alias d''une alarme de la carte p_electronique, ou alarme de cette carte dont code_cle = ref_cle_code(texte) (sans carte : jamais couverte). Lue par reference_validation_lister et ref_reference_charger.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.ref_proposition_couverte(p_nature text, p_texte_cle text, p_marque text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT majordhome.ref_proposition_couverte(p_nature, p_texte_cle, p_marque, NULL::text);
$$;
COMMENT ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) IS 'Étiquetage : forme sans carte de ref_proposition_couverte (quatre arguments) ; pour une alarme, jamais couverte sans sa carte.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.7 File de validation de l'éditeur (corps de 20261207_2 § 9.1, plus la carte des propositions d'alarme et la
--     couverture à quatre arguments)
-- ---------------------------------------------------------------------------------------------------------------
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
                 'id', p.id, 'nature', p.nature, 'texte', p.texte, 'marque', p.marque, 'nb_documents', p.nb_documents)
                 -- une proposition d'alarme porte sa carte ; les autres natures gardent leur forme d'avant
                 || CASE WHEN p.electronique IS NOT NULL THEN jsonb_build_object('electronique', p.electronique) ELSE '{}'::jsonb END AS o
        FROM majordhome.ref_propositions p
        WHERE p.statut = 'ouverte'
          -- un nom que la référence connaît depuis (chargement par lots en cours) n'est plus à décider
          AND (majordhome.ref_proposition_couverte(p.nature, p.texte_cle, p.marque, p.electronique)) IS NOT TRUE
        ORDER BY p.nb_documents DESC, p.texte, p.id
        LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 100), 500))
      ) y), '[]'::jsonb));
$$;
COMMENT ON FUNCTION public.reference_validation_lister(int, uuid) IS 'Étiquetage : file de validation de l''éditeur. Cibles à valider des documents de la couche commune seulement (pagination par id de cible), propositions ouvertes que la référence ne couvre pas encore (ref_proposition_couverte ; une proposition d''alarme porte sa carte : electronique). Aucune organisation. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.reference_validation_lister(int, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reference_validation_lister(int, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.8 Gestes de l'éditeur (corps de 20261207_2 § 9.2, plus : la remise de l'enrichissement quand une cible posée change,
--     l'ajout d'une proposition d'alarme sous sa carte, le rattachement d'une alarme à une alarme de sa carte)
--     Gestes d'une proposition d'alarme : ajouter (p_correction : cle, code, libelle ; la carte est celle de la
--     proposition) | rattacher (cible = alarme de la même carte) | ecarter. Refus ajoutés : correction_invalide (22023)
--     si le code ne se lit pas (ref_cle_code vide) ; l'unicité (carte, code) lève 23505.
-- ---------------------------------------------------------------------------------------------------------------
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
  v_posees_avant text;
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
    -- (ajout 20261209_3) l'ensemble des cibles posées du document avant le geste, pour le comparer à celui d'après
    v_posees_avant := majordhome.rag_cibles_posees_empreinte(v_c.document_id);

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
    -- (ajout 20261209_3) une cible posée de plus, de moins ou changée : l'enrichissement des passages est à refaire
    -- (rejeter une cible à valider, ou corriger vers une cible déjà posée, ne change pas l'ensemble : rien)
    IF v_posees_avant IS DISTINCT FROM majordhome.rag_cibles_posees_empreinte(v_c.document_id) THEN
      PERFORM majordhome.rag_enrichissement_remettre(v_c.document_id, 'validation');
    END IF;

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
    ELSIF v_p.nature = 'alarme' THEN
      -- (ajout 20261209_3) l'alarme naît sous la carte de la PROPOSITION et son code doit se lire ; une carte donnée par la
      -- correction doit être celle de la proposition (jamais ignorée en silence)
      IF (v_p.electronique IS NOT NULL AND majordhome.ref_cle_code(v_corr->>'code') <> ''
          AND COALESCE(NULLIF(btrim(COALESCE(v_corr->>'electronique', '')), ''), v_p.electronique) = v_p.electronique) IS NOT TRUE THEN
        RAISE EXCEPTION 'correction_invalide' USING ERRCODE = '22023';
      END IF;
      INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
      VALUES (v_cle, v_p.electronique, btrim(v_corr->>'code'), v_libelle);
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
    -- (ajout 20261209_3) une alarme se rattache à une alarme de SA carte seulement
    IF v_p.nature = 'alarme' AND (EXISTS (SELECT 1 FROM majordhome.ref_alarmes a
                                          WHERE a.cle = v_cible AND a.electronique = v_p.electronique)) IS NOT TRUE THEN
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
COMMENT ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) IS 'Étiquetage : décision de l''éditeur (Baikal) sur une cible d''un document commun (accepter | rejeter | corriger) ou une proposition (ajouter | rattacher | ecarter). Journalisée dans reference_journal. Une cible posée de plus, de moins ou changée remet l''enrichissement du document à a_faire ; ajouter une proposition d''alarme crée l''alarme sous la carte de la proposition. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reference_validation_agir(text, uuid, jsonb, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2.9 Chargeur de la référence (corps de 20261207_2 § 11, plus alarmes, concepts et héritages de métiers)
--     Lot : { …, alarmes [{cle, electronique, code, libelle, actif?}], concepts [{cle, metier, famille_concept, libelle,
--     parent?, mots?}], metier_heritages [{metier, herite_de}] }. Refus nommés (rien n'est écrit) : heritage_cycle,
--     electronique_modifiee (en plus de lot_invalide et marque_modifiee d'avant).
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
  -- (ajout 20261209_3) jamais de changement de carte d'une alarme existante (la carte fait partie de son identité)
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_lot->'alarmes', '[]'::jsonb)) x
              JOIN majordhome.ref_alarmes a ON a.cle = x->>'cle'
             WHERE a.electronique IS DISTINCT FROM x->>'electronique') THEN
    RAISE EXCEPTION 'electronique_modifiee' USING ERRCODE = 'P0001';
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

  -- (ajout 20261209_3) alarmes (sous leur carte, déjà chargée ci-dessus ; code_cle posé par la base), AVANT les alias
  -- (un alias d'alarme vise une alarme qui existe) ; la clé facultative `actif` absente garde la valeur actuelle.
  INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle, actif)
  SELECT x->>'cle', x->>'electronique', x->>'code', x->>'libelle', COALESCE((x->>'actif')::boolean, true)
    FROM jsonb_array_elements(COALESCE(p_lot->'alarmes', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET code = EXCLUDED.code, libelle = EXCLUDED.libelle,
    actif = CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_lot->'alarmes') y WHERE y->>'cle' = ref_alarmes.cle AND y ? 'actif')
                 THEN EXCLUDED.actif ELSE ref_alarmes.actif END,
    updated_at = now();

  -- (ajout 20261209_3) concepts : d'abord sans parent (un parent peut venir après son enfant dans le lot), puis le parent ;
  -- `mots` et `parent` absents du lot gardent la valeur actuelle.
  INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle, mots)
  SELECT x->>'cle', x->>'metier', x->>'famille_concept', x->>'libelle',
         COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(x->'mots', '[]'::jsonb))), '{}')
    FROM jsonb_array_elements(COALESCE(p_lot->'concepts', '[]'::jsonb)) x
  ON CONFLICT (cle) DO UPDATE SET metier = EXCLUDED.metier, famille_concept = EXCLUDED.famille_concept, libelle = EXCLUDED.libelle,
    mots = CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_lot->'concepts') y WHERE y->>'cle' = ref_concepts.cle AND y ? 'mots')
                THEN EXCLUDED.mots ELSE ref_concepts.mots END,
    updated_at = now();
  UPDATE majordhome.ref_concepts c SET parent = NULLIF(x->>'parent', ''), updated_at = now()
    FROM jsonb_array_elements(COALESCE(p_lot->'concepts', '[]'::jsonb)) x
   WHERE c.cle = x->>'cle' AND x ? 'parent' AND c.parent IS DISTINCT FROM NULLIF(x->>'parent', '');

  -- (ajout 20261209_3) héritages de métiers : soi-même = cycle ; puis, sur l'ÉTAT COMPLET de la table après le lot,
  -- tout métier qui se retrouve parmi ses propres ancêtres refuse le lot entier (une seule transaction : rien n'est écrit).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_lot->'metier_heritages', '[]'::jsonb)) x
              WHERE x->>'metier' = x->>'herite_de') THEN
    RAISE EXCEPTION 'heritage_cycle' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO majordhome.ref_metier_heritages (metier, herite_de)
  SELECT x->>'metier', x->>'herite_de'
    FROM jsonb_array_elements(COALESCE(p_lot->'metier_heritages', '[]'::jsonb)) x
  ON CONFLICT ON CONSTRAINT ref_metier_heritages_pkey DO NOTHING;
  IF (WITH RECURSIVE parcours(origine, courant, chemin) AS (
        SELECT h.metier, h.herite_de, ARRAY[h.herite_de] FROM majordhome.ref_metier_heritages h
        UNION ALL
        SELECT p.origine, h.herite_de, p.chemin || h.herite_de
          FROM parcours p JOIN majordhome.ref_metier_heritages h ON h.metier = p.courant
         WHERE NOT (h.herite_de = ANY (p.chemin))
      ) SELECT EXISTS (SELECT 1 FROM parcours WHERE courant = origine)) THEN
    RAISE EXCEPTION 'heritage_cycle' USING ERRCODE = 'P0001';
  END IF;

  -- texte_cle est posé par le déclencheur ; la clé d'unicité porte dessus, on la calcule donc ici aussi
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle)
  SELECT x->>'nature', x->>'cible', x->>'texte', majordhome.ref_cle_nom(x->>'texte')
    FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
  ON CONFLICT ON CONSTRAINT ref_alias_unique DO UPDATE SET texte = EXCLUDED.texte;

  -- Propositions que la référence couvre désormais (chargement par lots : un nom proposé sous un lot partiel peut être
  -- apporté par le lot suivant) : closes « rattachee », journalisées sans auteur (geste du chargeur, pas de l'éditeur).
  WITH closes AS (
    UPDATE majordhome.ref_propositions p SET statut = 'rattachee', updated_at = now()
    WHERE p.statut = 'ouverte' AND (majordhome.ref_proposition_couverte(p.nature, p.texte_cle, p.marque, p.electronique)) IS TRUE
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
    'alarmes', jsonb_array_length(COALESCE(p_lot->'alarmes', '[]'::jsonb)),
    'concepts', jsonb_array_length(COALESCE(p_lot->'concepts', '[]'::jsonb)),
    'metier_heritages', jsonb_array_length(COALESCE(p_lot->'metier_heritages', '[]'::jsonb)),
    'equipment_models_rattaches', v_rattaches,
    'propositions_rattachees', v_propositions);
END;
$$;
COMMENT ON FUNCTION public.ref_reference_charger(jsonb) IS 'Référence commune : charge un lot (marques, modèles, électroniques, composants, liens, alarmes sous leur carte, concepts, héritages de métiers, alias) par upsert sur la clé, sans jamais rien effacer, puis rattache les equipment_models relevés et clôt « rattachee » les propositions que la référence couvre désormais (journalisé). Refuse le lot entier avec heritage_cycle si l''état des héritages après chargement contient un cycle (soi-même compris), avec electronique_modifiee si une alarme change de carte. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_reference_charger(jsonb) TO service_role;


-- ---------------------------------------------------------------------------------------------------------------
-- 3. public.ref_candidats_document(p_document_id) : ce que l'étape d'enrichissement propose au modèle pour UN document
-- ---------------------------------------------------------------------------------------------------------------
-- Rend { metier, cibles_document, candidats, liens_cartes, concepts } ; un document inconnu, NULL ou sans cible POSÉE
-- rend la forme vide { metier: null, cibles_document: [], candidats: [], liens_cartes: [], concepts: [] }, jamais une erreur.
--   • Seules les cibles `posee` servent (ni a_valider ni rejetee) : candidats et liens ne s'étendent qu'à partir d'elles.
--   • cibles_document : [{ nature, cible, serie_min, serie_max }].
--   • candidats : [{ nature, cle, libelle, alias[], electronique?, code_cle? }] dédoublonnés par (nature, cle). Natures :
--     marque, modele, famille (un modèle `est_famille`, comme dans rag_document_cibles), electronique, composant, alarme
--     (seule à porter `electronique` et `code_cle`). Contenu : les cibles posées existantes ; pour une famille posée ses
--     modèles, pour un modèle posé sa famille (sans filtre `actif` : un modèle arrêté reste installé chez des clients) ;
--     les cartes et composants liés à l'ENSEMBLE ÉTENDU (modèles et familles posés + famille de chaque modèle posé +
--     modèles d'une famille posée : la carte d'une famille vaut pour ses modèles), plus les cartes posées (et celle d'une
--     alarme posée) ; les alarmes ACTIVES de ces cartes (une alarme posée reste proposée même inactive). `candidats` n'est
--     PAS borné (contrairement à ref_candidats(text)) : sa taille est celle d'une famille, de ses cartes et de leurs alarmes. Alias : ceux de ref_alias, ordre de
--     texte_cle ; une famille s'appelle par les alias de nature « modele » (la table n'a pas de nature famille).
--   • liens_cartes : [{ modele, electronique, serie_min, serie_max }] de tous les modèles et familles de l'ensemble étendu
--     (les deux sens), chacun une fois, avec leurs plages : liste déjà pertinente, à prendre ENTIÈRE par le consommateur.
--   • metier, premier qui tranche : (1) métier unique des modèles / familles posés ; (2) sinon métier unique des modèles
--     reliés aux cartes posées ; (3) sinon métier unique des marques posées (`ref_marques.metiers` pris ensemble) ; (4) NULL.
--     « Unique » : plusieurs métiers différents à un rang ne tranchent pas, on passe au rang suivant.
--   • concepts : [{ cle, famille_concept, libelle, mots[] }] du métier ET de toute sa chaîne d'héritage
--     (ref_metier_heritages), chacun une fois. La chaîne se parcourt en UNION (jeu de métiers) : un cycle, que seule une
--     écriture hors chargeur peut produire, ne boucle donc jamais.
-- Aucune donnée de client, aucune organisation. SECURITY DEFINER, service_role seul (lue par l'edge documents-ingestion).
CREATE OR REPLACE FUNCTION public.ref_candidats_document(p_document_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_modeles text[];     -- modèles et familles posés (existants)
  v_etendus text[];     -- posés + famille de chaque modèle posé + modèles d'une famille posée
  v_cartes text[];      -- cartes posées, plus celles des alarmes posées
  v_composants text[];
  v_marques text[];
  v_alarmes text[];
  v_metier text;
  v_chaine text[];
  v_cibles jsonb;
  v_candidats jsonb;
  v_liens jsonb;
  v_concepts jsonb;
BEGIN
  IF p_document_id IS NULL THEN
    RETURN jsonb_build_object('metier', NULL, 'cibles_document', '[]'::jsonb, 'candidats', '[]'::jsonb,
                              'liens_cartes', '[]'::jsonb, 'concepts', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('nature', c.nature, 'cible', c.cible, 'serie_min', c.serie_min, 'serie_max', c.serie_max)
                            ORDER BY c.nature, c.cible, c.serie_min NULLS FIRST, c.serie_max NULLS FIRST), '[]'::jsonb)
    INTO v_cibles
    FROM majordhome.rag_document_cibles c
   WHERE c.document_id = p_document_id AND c.statut = 'posee';

  IF jsonb_array_length(v_cibles) = 0 THEN
    RETURN jsonb_build_object('metier', NULL, 'cibles_document', '[]'::jsonb, 'candidats', '[]'::jsonb,
                              'liens_cartes', '[]'::jsonb, 'concepts', '[]'::jsonb);
  END IF;

  v_modeles := ARRAY(SELECT DISTINCT m.cle FROM majordhome.ref_modeles m
                      JOIN majordhome.rag_document_cibles c ON c.document_id = p_document_id AND c.statut = 'posee'
                       AND c.nature IN ('modele', 'famille') AND c.cible = m.cle);
  v_alarmes := ARRAY(SELECT DISTINCT a.cle FROM majordhome.ref_alarmes a
                      JOIN majordhome.rag_document_cibles c ON c.document_id = p_document_id AND c.statut = 'posee'
                       AND c.nature = 'alarme' AND c.cible = a.cle);
  v_etendus := ARRAY(SELECT x FROM unnest(v_modeles) x
                     UNION
                     SELECT m.famille FROM majordhome.ref_modeles m WHERE m.cle = ANY (v_modeles) AND m.famille IS NOT NULL
                     UNION
                     SELECT c.cle FROM majordhome.ref_modeles c WHERE c.famille = ANY (v_modeles));
  v_cartes := ARRAY(SELECT e.cle FROM majordhome.ref_electroniques e
                     JOIN majordhome.rag_document_cibles c ON c.document_id = p_document_id AND c.statut = 'posee'
                      AND c.nature = 'electronique' AND c.cible = e.cle
                    UNION
                    SELECT a.electronique FROM majordhome.ref_alarmes a WHERE a.cle = ANY (v_alarmes));
  v_composants := ARRAY(SELECT DISTINCT k.cle FROM majordhome.ref_composants k
                         JOIN majordhome.rag_document_cibles c ON c.document_id = p_document_id AND c.statut = 'posee'
                          AND c.nature = 'composant' AND c.cible = k.cle);
  v_marques := ARRAY(SELECT DISTINCT m.cle FROM majordhome.ref_marques m
                      JOIN majordhome.rag_document_cibles c ON c.document_id = p_document_id AND c.statut = 'posee'
                       AND c.nature = 'marque' AND c.cible = m.cle);

  -- métier : (1) modèles / familles posés, (2) modèles reliés aux cartes posées, (3) marques posées, (4) NULL
  SELECT CASE WHEN count(DISTINCT m.metier) = 1 THEN min(m.metier) END INTO v_metier
    FROM majordhome.ref_modeles m WHERE m.cle = ANY (v_modeles);
  IF v_metier IS NULL THEN
    SELECT CASE WHEN count(DISTINCT m.metier) = 1 THEN min(m.metier) END INTO v_metier
      FROM majordhome.ref_modeles m
     WHERE m.cle IN (SELECT l.modele FROM majordhome.ref_modele_electroniques l WHERE l.electronique = ANY (v_cartes));
  END IF;
  IF v_metier IS NULL THEN
    SELECT CASE WHEN count(DISTINCT u.metier) = 1 THEN min(u.metier) END INTO v_metier
      FROM (SELECT unnest(m.metiers) AS metier FROM majordhome.ref_marques m WHERE m.cle = ANY (v_marques)) u;
  END IF;

  -- candidats : cibles posées, voisins (famille ↔ modèles), cartes, composants, alarmes ; dédoublonnés, posés d'abord
  WITH voisins AS (
    SELECT cle FROM unnest(v_etendus) AS cle
  ), cartes_liees AS (
    SELECT cle FROM unnest(v_cartes) AS cle
    UNION
    SELECT l.electronique FROM majordhome.ref_modele_electroniques l WHERE l.modele = ANY (v_etendus)
  ), composants_lies AS (
    SELECT cle FROM unnest(v_composants) AS cle
    UNION
    SELECT l.composant FROM majordhome.ref_modele_composants l WHERE l.modele = ANY (v_etendus)
  ), tous AS (
    SELECT 1 AS rang, 'marque'::text AS nature, m.cle, m.libelle, NULL::text AS electronique, NULL::text AS code_cle
      FROM majordhome.ref_marques m WHERE m.cle = ANY (v_marques)
    UNION ALL
    SELECT 1, CASE WHEN m.est_famille THEN 'famille' ELSE 'modele' END, m.cle, m.libelle, NULL, NULL
      FROM majordhome.ref_modeles m WHERE m.cle = ANY (v_modeles)
    UNION ALL
    SELECT 1, 'electronique', e.cle, e.libelle, NULL, NULL
      FROM majordhome.ref_electroniques e WHERE e.cle = ANY (v_cartes)
    UNION ALL
    SELECT 1, 'composant', k.cle, k.libelle, NULL, NULL
      FROM majordhome.ref_composants k WHERE k.cle = ANY (v_composants)
    UNION ALL
    SELECT 1, 'alarme', a.cle, a.libelle, a.electronique, a.code_cle
      FROM majordhome.ref_alarmes a WHERE a.cle = ANY (v_alarmes)
    UNION ALL
    SELECT 2, CASE WHEN m.est_famille THEN 'famille' ELSE 'modele' END, m.cle, m.libelle, NULL, NULL
      FROM majordhome.ref_modeles m WHERE m.cle IN (SELECT cle FROM voisins)
    UNION ALL
    SELECT 2, 'electronique', e.cle, e.libelle, NULL, NULL
      FROM majordhome.ref_electroniques e WHERE e.cle IN (SELECT cle FROM cartes_liees)
    UNION ALL
    SELECT 2, 'composant', k.cle, k.libelle, NULL, NULL
      FROM majordhome.ref_composants k WHERE k.cle IN (SELECT cle FROM composants_lies)
    UNION ALL
    SELECT 2, 'alarme', a.cle, a.libelle, a.electronique, a.code_cle
      FROM majordhome.ref_alarmes a WHERE a.actif AND a.electronique IN (SELECT cle FROM cartes_liees)
  ), uniques AS (
    SELECT DISTINCT ON (t.nature, t.cle) t.* FROM tous t ORDER BY t.nature, t.cle, t.rang
  )
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object('nature', u.nature, 'cle', u.cle, 'libelle', u.libelle,
             'alias', COALESCE((SELECT jsonb_agg(a.texte ORDER BY a.texte_cle, a.texte) FROM majordhome.ref_alias a
                                 WHERE a.cible = u.cle
                                   AND a.nature = CASE WHEN u.nature = 'famille' THEN 'modele' ELSE u.nature END), '[]'::jsonb))
           || CASE WHEN u.nature = 'alarme' THEN jsonb_build_object('electronique', u.electronique, 'code_cle', u.code_cle) ELSE '{}'::jsonb END
           ORDER BY u.rang, u.nature, u.cle), '[]'::jsonb)
    INTO v_candidats
    FROM uniques u;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('modele', l.modele, 'electronique', l.electronique,
                                               'serie_min', l.serie_min, 'serie_max', l.serie_max)
                            ORDER BY l.modele, l.electronique, l.serie_min NULLS FIRST, l.serie_max NULLS FIRST), '[]'::jsonb)
    INTO v_liens
    FROM majordhome.ref_modele_electroniques l WHERE l.modele = ANY (v_etendus);

  -- concepts du métier et de sa chaîne d'héritage ; UNION (pas UNION ALL) : un cycle ne reboucle jamais
  IF v_metier IS NOT NULL THEN
    v_chaine := ARRAY(WITH RECURSIVE chaine(metier) AS (
                        SELECT v_metier
                        UNION
                        SELECT h.herite_de FROM chaine c JOIN majordhome.ref_metier_heritages h ON h.metier = c.metier
                      ) SELECT metier FROM chaine);
    SELECT COALESCE(jsonb_agg(jsonb_build_object('cle', c.cle, 'famille_concept', c.famille_concept, 'libelle', c.libelle,
                                                 'mots', to_jsonb(c.mots)) ORDER BY c.famille_concept, c.cle), '[]'::jsonb)
      INTO v_concepts
      FROM majordhome.ref_concepts c WHERE c.metier = ANY (v_chaine);
  ELSE
    v_concepts := '[]'::jsonb;
  END IF;

  RETURN jsonb_build_object('metier', v_metier, 'cibles_document', v_cibles, 'candidats', v_candidats,
                            'liens_cartes', v_liens, 'concepts', v_concepts);
END;
$$;
COMMENT ON FUNCTION public.ref_candidats_document(uuid) IS 'Étiquetage tranche 3 : ce que l''enrichissement propose au modèle pour un document — métier (modèle posé, sinon carte, sinon marque), cibles posées, candidats (posées + famille/modèles + cartes, composants, alarmes actives liés à l''ensemble étendu, avec alias), liens modèle-carte de cet ensemble et leurs plages, concepts du métier et de ses héritages. Seules les cibles posées servent ; document inconnu ou sans cible posée = forme vide. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.ref_candidats_document(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_candidats_document(uuid) TO service_role;
