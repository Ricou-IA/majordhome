-- 20261210_3_ref_alarmes_message.sql
-- Étiquetage des documents, tranche 3 : une alarme de la référence commune peut être reconnue par son MESSAGE quand
-- l'afficheur n'a pas de code (poêles à granulés Invicta : « NO PELLET », « ALLUM. RATÉ », « KCC »…). Décision
-- d'Eric du 2026-12-05.
--
-- Règle unique de la clé d'une alarme, des deux côtés :
--   majordhome.ref_cle_alarme(code) ≡ cleAlarme(code) (src/lib/documents/identification.js)
--     = ref_cle_code(code) s'il n'est pas vide (« A05 » → « A5 »),
--       sinon 'MSG:' || ref_cle_nom(code) (« ALLUM. RATÉ » → « MSG:allum rate ») SEULEMENT si ref_cle_nom n'est fait
--       que de mots en lettres (^[a-z]+( [a-z]+)*$) dont au moins un de deux lettres ou plus ([a-z]{2}),
--       sinon '' (refusé par le CHECK code_cle <> '') : un code mal tapé (« A5/ », « E1O1 », « 5.A5 », « A ») ne devient
--       jamais un message fantôme.
--   Le « : » rend toute collision avec un code impossible (un code n'est fait que de lettres et de chiffres).
--   Jeu partagé : scripts/documents/data/alarmes-messages.json, recopié dans
--   scripts/migration-rehearsal/assert-ref-alarmes-message.sql.
--
-- Fonctions recréées À L'IDENTIQUE de 20261209_3 sauf le calcul de la clé d'une alarme depuis un texte
-- (ref_cle_code → ref_cle_alarme), mêmes signatures, mêmes droits :
--   • majordhome.ref_alarmes_poser_cle()                     (§ 2.2 : code_cle posé par la base)
--   • majordhome.ref_proposition_couverte(text, text, text, text) (§ 2.6 : une proposition « no pellet » est couverte
--     par l'alarme NO PELLET de sa carte)
--   • public.reference_validation_agir(text, uuid, jsonb, text)   (§ 2.8 : ajouter une proposition d'alarme dont le
--     code est un message)
-- Le chargeur (ref_reference_charger) n'a rien à changer : il n'écrit que `code`, la clé est posée par le déclencheur.
-- ref_candidats_document et rag_accroches_appareils rendent code_cle tel quel (« MSG:… » pour un message).
--
-- Ordre : après 20261209_3, 20261210_1 et 20261210_2. Rien n'est appliqué en production sans l'accord d'Eric.
-- Répétition : scripts/migration-rehearsal/assert-ref-alarmes-message.sql (chaîne dans son en-tête).
--
-- RETOUR ARRIÈRE (une seule transaction). « @rejouer <fonction> » = rejouer le bloc de cette fonction dans
-- supabase/migrations/20261209_3_prealables_enrichissement.sql (du « CREATE OR REPLACE FUNCTION » au
-- « GRANT EXECUTE … » / « CREATE TRIGGER … » inclus). Les alarmes à message (code_cle « MSG:… ») partent AVANT : la règle
-- d'avant ne sait pas les porter.
--   BEGIN;
--   DELETE FROM majordhome.ref_alias WHERE nature = 'alarme'
--     AND cible IN (SELECT cle FROM majordhome.ref_alarmes WHERE code_cle LIKE 'MSG:%');
--   DELETE FROM majordhome.rag_passage_cibles WHERE nature = 'alarme'
--     AND cible IN (SELECT cle FROM majordhome.ref_alarmes WHERE code_cle LIKE 'MSG:%');
--   DELETE FROM majordhome.rag_document_cibles WHERE nature = 'alarme'
--     AND cible IN (SELECT cle FROM majordhome.ref_alarmes WHERE code_cle LIKE 'MSG:%');
--   DELETE FROM majordhome.ref_alarmes WHERE code_cle LIKE 'MSG:%';
--   @rejouer majordhome.ref_alarmes_poser_cle              -- 20261209_3 § 2.2 (fonction et déclencheur)
--   @rejouer majordhome.ref_proposition_couverte(4 arguments) -- 20261209_3 § 2.6
--   @rejouer public.reference_validation_agir              -- 20261209_3 § 2.8
--   COMMENT ON TABLE majordhome.ref_alarmes IS 'Référence commune : une alarme n''existe que sous sa carte (electronique) ; code = tel qu''écrit sur l''appareil, code_cle = ref_cle_code(code), posé par la base ; unique par carte. Écriture : chargeur et validation (service_role).';
--   COMMENT ON COLUMN majordhome.ref_alarmes.code_cle IS NULL;
--   DROP FUNCTION IF EXISTS majordhome.ref_cle_alarme(text);
--   COMMIT;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Clé d'une alarme : code s'il se lit comme un code, sinon message
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_cle_alarme(p_texte text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT CASE WHEN majordhome.ref_cle_code(p_texte) <> '' THEN majordhome.ref_cle_code(p_texte)
              WHEN majordhome.ref_cle_nom(p_texte) ~ '^[a-z]+( [a-z]+)*$' AND majordhome.ref_cle_nom(p_texte) ~ '[a-z]{2}'
                THEN 'MSG:' || majordhome.ref_cle_nom(p_texte)
              ELSE '' END;
$$;
COMMENT ON FUNCTION majordhome.ref_cle_alarme(text) IS 'Clé d''une alarme : ref_cle_code(code) s''il n''est pas vide (code « A05 » → « A5 »), sinon ''MSG:'' || ref_cle_nom(code) (message d''afficheur sans code, « ALLUM. RATÉ » → « MSG:allum rate ») si ref_cle_nom n''est fait que de mots en lettres dont au moins un de deux lettres, sinon chaîne vide (un code mal tapé n''est jamais un message). Le « : » interdit toute collision avec un code. Jumeau SQL de cleAlarme (src/lib/documents/identification.js ; jeu partagé scripts/documents/data/alarmes-messages.json). STABLE comme ref_cle_nom (unaccent).';
REVOKE EXECUTE ON FUNCTION majordhome.ref_cle_alarme(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.ref_cle_alarme(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. code_cle toujours posé par la base (20261209_3 § 2.2, clé d'alarme au lieu de clé de code)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ref_alarmes_poser_cle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  NEW.code_cle := majordhome.ref_cle_alarme(NEW.code);
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.ref_alarmes_poser_cle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ref_alarmes_poser_cle ON majordhome.ref_alarmes;
CREATE TRIGGER ref_alarmes_poser_cle BEFORE INSERT OR UPDATE OF code ON majordhome.ref_alarmes
  FOR EACH ROW EXECUTE FUNCTION majordhome.ref_alarmes_poser_cle();

COMMENT ON TABLE majordhome.ref_alarmes IS 'Référence commune : une alarme n''existe que sous sa carte (electronique) ; code = tel qu''écrit sur l''afficheur (un code « A05 » ou un message sans code « NO PELLET »), code_cle = ref_cle_alarme(code), posé par la base (« A5 », « MSG:no pellet ») ; unique par carte. Écriture : chargeur et validation (service_role).';
COMMENT ON COLUMN majordhome.ref_alarmes.code_cle IS 'Clé de l''alarme, posée par la base : ref_cle_alarme(code). Code lisible par ref_cle_code → sa clé (« A5 ») ; sinon « MSG: » suivi de ref_cle_nom du message (« MSG:no pellet »).';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. ref_proposition_couverte, forme à quatre arguments (20261209_3 § 2.6, clé d'alarme au lieu de clé de code)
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
     OR (majordhome.ref_cle_alarme(p_texte_cle) <> '' AND EXISTS (
       SELECT 1 FROM majordhome.ref_alarmes al
       WHERE al.electronique = p_electronique AND al.code_cle = majordhome.ref_cle_alarme(p_texte_cle))))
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
COMMENT ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) IS 'Étiquetage : la référence connaît-elle déjà ce nom proposé ? Alias de même nature (et de la même marque pour un modèle ou une famille) ; pour une alarme, alias d''une alarme de la carte p_electronique, ou alarme de cette carte dont code_cle = ref_cle_alarme(texte) (un code ou un message) (sans carte : jamais couverte). Lue par reference_validation_lister et ref_reference_charger.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_proposition_couverte(text, text, text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Gestes de l'éditeur (20261209_3 § 2.8, clé d'alarme au lieu de clé de code pour « ajouter » une alarme :
--    un message d'afficheur sans code se lit ; correction_invalide seulement si ref_cle_alarme est vide)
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
      IF (v_p.electronique IS NOT NULL AND majordhome.ref_cle_alarme(v_corr->>'code') <> ''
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
