-- 20261209_3_prealables_enrichissement.sql
-- Étiquetage des documents, tranche 3 (préalables) : ce que l'enrichissement des passages exige avant d'être écrit.
--   Section 1 : état de l'étape d'enrichissement sur rag_documents, cibles PAR PASSAGE (rag_passage_cibles) et leur
--               écrivain, remise de l'enrichissement à « a_faire » quand ses données d'entrée changent.
--   Section 2 : (tâche 3) nature « alarme »
--   Section 3 : (tâche 4) concepts
-- Ordre : après 20261207_2 (rag_identification_ecrire, rag_document_cibles), 20261207_3 et 20261209_1. Les sections 2 et 3
-- s'ajoutent à ce fichier ; rien n'est appliqué en production sans l'accord d'Eric.
--
-- Règles :
--   • Une cible de passage se lit avec la même règle que le passage (rag_peut_lire sur la couche du passage) ; aucune
--     écriture hors RPC. Même vocabulaire de nature / statut / origine que rag_document_cibles (la nature « alarme » est
--     ajoutée aux DEUX tables par la section 2 : les CHECK portent un nom, pour être remplacés ensemble).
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
-- Toutes les RPC : SECURITY DEFINER, service_role seul (REVOKE FROM PUBLIC, anon, authenticated).
-- Répétition : scripts/migration-rehearsal/assert-prealables-enrichissement.sql (chaîne dans son en-tête).
--
-- RETOUR ARRIÈRE (section 1) :
--   DROP TRIGGER IF EXISTS rag_documents_enrichissement_generation ON majordhome.rag_documents;
--   DROP FUNCTION IF EXISTS majordhome.rag_documents_enrichissement_generation();
--   DROP FUNCTION IF EXISTS public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb);
--   DROP TABLE IF EXISTS majordhome.rag_passage_cibles;
--   puis rétablir public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) en rejouant sa définition de
--   20261207_2_rag_identification.sql (§ 8.2, telle quelle), AVANT de supprimer la remise et l'empreinte :
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_remettre(uuid, text);
--   DROP FUNCTION IF EXISTS majordhome.rag_cibles_posees_empreinte(uuid);
--   ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_enrichissement_check,
--     DROP COLUMN IF EXISTS enrichissement, DROP COLUMN IF EXISTS enrichissement_version, DROP COLUMN IF EXISTS enrichissement_jeton,
--     DROP COLUMN IF EXISTS enrichissement_bail_jusqua, DROP COLUMN IF EXISTS enrichissement_essais,
--     DROP COLUMN IF EXISTS enrichissement_reprendre_apres;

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
-- 1.5 rag_identification_ecrire recréée : corps de 20261207_2 § 8.2 À L'IDENTIQUE, plus la remise de l'enrichissement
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

  -- (ajout 20261209_3) l'ensemble des cibles posées a changé : l'enrichissement des passages est à refaire
  IF v_posees_avant IS DISTINCT FROM majordhome.rag_cibles_posees_empreinte(p_document_id) THEN
    PERFORM majordhome.rag_enrichissement_remettre(p_document_id, 'cible_posee');
  END IF;

  RETURN jsonb_build_object('document_id', p_document_id, 'cibles', v_n_cibles, 'propositions', v_n_prop, 'document_type', v_type);
END;
$$;
COMMENT ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) IS 'Étiquetage : écrit l''identification d''un document sous bail (55000 sinon) : remplace les cibles indice / lecture, garde les cibles humain, pose le type d''un document à identifier, compte les noms inconnus en propositions ; remet l''enrichissement des passages à a_faire quand l''ensemble des cibles posées a changé. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb) TO service_role;
