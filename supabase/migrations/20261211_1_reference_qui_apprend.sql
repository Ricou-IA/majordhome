-- 20261211_1_reference_qui_apprend.sql
-- Référence qui apprend, tranche 1 (spec docs/superpowers/specs/2026-12-06-reference-qui-apprend-tranche-1-design.md,
-- plan docs/superpowers/plans/2026-12-06-reference-qui-apprend-tranche-1.md). Quatre pièces, toutes service_role :
--   § 1. Liens modèle → carte posés par les guides du fabricant : table majordhome.ref_guides_carte (quels documents
--        définissent les alarmes d'une carte, par leur EMPREINTE, jamais par leur titre), colonne
--        ref_modele_electroniques.origine (manuel | guide_fabricant), majordhome.ref_liens_depuis_guides() (interne).
--   § 2. public.ref_charger_et_relancer(p_lot, p_plafond) : chargeur de la référence + guides + liens des guides +
--        marques touchées + relance de l'enrichissement plafonnée (relance_trop_large au-delà), en UNE transaction.
--   § 3. Le même texte n'est ingéré qu'une fois : rag_documents.signature / doublon_de, statut « doublon », index
--        unique de la signature (couche commune), public.rag_document_signer (sous le bail du document),
--        public.rag_document_signature_poser (rattrapage), déclencheur qui redirige vers le document existant toute
--        source arrivée sur un doublon ; un doublon n'est jamais identifié (rag_identification_etat_prenable).
--   § 4. public.rag_sante() : compteurs de santé de la base documentaire (couche commune), lecture seule.
--
-- Règle de fond (Eric, 2026-12-06) : le système n'écrit seul dans la référence que sur une preuve écrite par une règle,
-- et ce qu'une règle pose porte sa provenance. La règle des guides ne modifie ni ne supprime jamais un lien existant.
--
-- Fonctions recréées (mêmes signatures, mêmes droits) :
--   • majordhome.rag_identification_etat_prenable(rag_documents) (20261207_3 § 3) : « AND d.statut <> 'doublon' » ;
--   • public.rag_editeur_deposer(text, text, text, text, jsonb, text) (20261207_2 § 7) : un dépôt sur l'empreinte d'un
--     doublon travaille sur le document existant (§ 3.5) ;
--   • public.bibliotheque_lire(uuid) (20261207_2 § 12) : un doublon n'est pas listé (§ 3.6).
-- Rien d'autre d'existant n'est modifié ; le chargeur public.ref_reference_charger (20261209_3 § 2.9) et
-- majordhome.rag_enrichissement_remettre (20261209_3) sont appelés tels quels.
--
-- Ordre : après 20261210_3. Rien n'est appliqué en production sans l'accord d'Eric.
-- Essai : node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_guides_carte,public.ref_charger_et_relancer
--         supabase/migrations/20261211_1_reference_qui_apprend.sql scripts/documents/essai-20261211-reference-apprend.sql
--
-- RETOUR ARRIÈRE (une seule transaction). Les documents « doublon » sont d'abord rendus à la file (ils n'ont ni passage
-- ni source : leurs sources sont chez le document existant, elles y restent).
--   BEGIN;
--   DROP TRIGGER IF EXISTS rag_sources_vers_existant ON majordhome.rag_sources;
--   DROP FUNCTION IF EXISTS majordhome.rag_sources_vers_existant();
--   DROP FUNCTION IF EXISTS public.rag_sante();
--   DROP FUNCTION IF EXISTS public.rag_document_signature_poser(uuid, text);
--   DROP FUNCTION IF EXISTS public.rag_document_signer(uuid, uuid, text);
--   DROP FUNCTION IF EXISTS public.ref_charger_et_relancer(jsonb, int);
--   DROP FUNCTION IF EXISTS majordhome.ref_liens_depuis_guides();
--   @rejouer majordhome.rag_identification_etat_prenable   -- 20261207_3 § 3 (bloc CREATE … GRANT)
--   @rejouer public.rag_editeur_deposer                   -- 20261207_2 § 7 (bloc CREATE … GRANT)
--   @rejouer public.bibliotheque_lire                     -- 20261207_2 § 12 (bloc CREATE … GRANT)
--   DELETE FROM majordhome.rag_documents WHERE statut = 'doublon';
--   DROP INDEX IF EXISTS majordhome.rag_documents_signature_uidx;
--   DROP INDEX IF EXISTS majordhome.rag_documents_doublon_de_idx;
--   ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_doublon_coherent;
--   ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_statut_check;
--   ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_statut_check
--     CHECK (statut IN ('en_attente', 'en_cours', 'pret', 'echec'));
--   ALTER TABLE majordhome.rag_documents DROP COLUMN IF EXISTS doublon_de, DROP COLUMN IF EXISTS signature;
--   DROP TABLE IF EXISTS majordhome.ref_guides_carte;
--   ALTER TABLE majordhome.ref_modele_electroniques DROP COLUMN IF EXISTS origine;   -- les liens posés par les guides restent, sans provenance
--   COMMIT;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Liens modèle → carte par les guides du fabricant
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.ref_modele_electroniques
  ADD COLUMN IF NOT EXISTS origine text NOT NULL DEFAULT 'manuel'
    CONSTRAINT ref_modele_electroniques_origine_check CHECK (origine IN ('manuel', 'guide_fabricant'));
COMMENT ON COLUMN majordhome.ref_modele_electroniques.origine IS 'Provenance du lien : manuel (chargé par Baikal après relecture) ou guide_fabricant (posé par ref_liens_depuis_guides : le fabricant rattache à ce modèle un document déclaré dans ref_guides_carte ; `source` nomme le guide et son empreinte).';

CREATE TABLE IF NOT EXISTS majordhome.ref_guides_carte (
  empreinte text NOT NULL,
  electronique text NOT NULL REFERENCES majordhome.ref_electroniques(cle),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empreinte, electronique)
);
COMMENT ON TABLE majordhome.ref_guides_carte IS 'Référence commune : documents (par EMPREINTE, jamais par titre) qui définissent les alarmes d''une carte. Un modèle auquel le fabricant rattache un de ces documents reçoit le lien modèle → carte (ref_liens_depuis_guides, origine guide_fabricant). Écrite par ref_charger_et_relancer (clé de lot guides_carte, Baikal) seulement.';
ALTER TABLE majordhome.ref_guides_carte ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.ref_guides_carte FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.ref_guides_carte TO service_role;

-- Crée les liens manquants (modèle, carte) pour chaque modèle de la référence qui porte un document déclaré :
-- equipment_models.ref_modele → equipment_documents (equipment_model_id) → rag_sources (equipment_document)
-- → rag_documents commun (empreinte) → ref_guides_carte. Un lien qui existe déjà pour ce modèle et cette carte, quelle
-- que soit sa plage de série, n'est ni modifié ni doublé. Rend { crees, modeles[] } (modèles qui ont reçu un lien).
CREATE OR REPLACE FUNCTION majordhome.ref_liens_depuis_guides()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
DECLARE
  v_crees int;
  v_modeles text[];
BEGIN
  WITH candidats AS (
    SELECT DISTINCT ON (em.ref_modele, g.electronique)
           em.ref_modele AS modele, g.electronique,
           'Guide du fabricant : « ' || d.titre || ' » (' || d.empreinte || ')' AS source
      FROM majordhome.ref_guides_carte g
      JOIN majordhome.rag_documents d ON d.empreinte = g.empreinte AND d.couche = 'commune' AND d.statut <> 'doublon'
      JOIN majordhome.rag_sources s ON s.rag_document_id = d.id AND s.source_type = 'equipment_document'
      JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
      JOIN majordhome.equipment_models em ON em.id = ed.equipment_model_id
     WHERE em.ref_modele IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM majordhome.ref_modele_electroniques me
                        WHERE me.modele = em.ref_modele AND me.electronique = g.electronique)
     ORDER BY em.ref_modele, g.electronique, d.empreinte
  ), poses AS (
    INSERT INTO majordhome.ref_modele_electroniques (modele, electronique, source, origine)
    SELECT c.modele, c.electronique, c.source, 'guide_fabricant' FROM candidats c
    ON CONFLICT ON CONSTRAINT ref_modele_electroniques_unique DO NOTHING
    RETURNING modele
  )
  SELECT count(*)::int, COALESCE(array_agg(DISTINCT p.modele ORDER BY p.modele), '{}') INTO v_crees, v_modeles FROM poses p;
  RETURN jsonb_build_object('crees', v_crees, 'modeles', to_jsonb(v_modeles));
END;
$$;
COMMENT ON FUNCTION majordhome.ref_liens_depuis_guides() IS 'Référence qui apprend : pose (origine guide_fabricant) les liens modèle → carte manquants pour chaque modèle de la référence qui porte un document déclaré dans ref_guides_carte (chemin equipment_models → equipment_documents → rag_sources → rag_documents.empreinte). Ne modifie ni ne supprime jamais un lien. Rend { crees, modeles[] }. Interne (appelée par ref_charger_et_relancer), sans GRANT.';
REVOKE ALL ON FUNCTION majordhome.ref_liens_depuis_guides() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Charger la référence, poser les liens des guides, relancer l'enrichissement des marques touchées (plafonné)
-- ---------------------------------------------------------------------------------------------------------------
-- Lot : celui de ref_reference_charger, plus guides_carte [{ empreinte, electronique }]. Une transaction : un refus
-- annule tout (lot, guides, liens, relance). Refus : lot_invalide (22023) ; document_inconnu (P0002) si l'empreinte
-- d'un guide n'est pas celle d'un document commun (non doublon) ; 23503 si sa carte est inconnue ; ceux de
-- ref_reference_charger tels quels. p_plafond : 1 à 5000 (parametres_invalides sinon).
-- Marques touchées (clés de ref_marques) : marque d'un modèle du lot ; marque du modèle d'un lien du lot (cartes et
-- composants) ou d'un lien créé par les guides ; marques des modèles liés à une carte du lot (electroniques[].cle,
-- alarmes[].electronique) ; un guide déclaré ne touche rien par lui-même (il ne change aucun candidat : seuls les liens
-- qu'il fait créer comptent) ; marque de la cible d'un alias (modèle, marque ; carte, alarme
-- et composant : marques des modèles liés). concepts ou metier_heritages non vides ⇒ toutes = true.
-- Relance : a_relancer = documents communs non doublons de ces marques (ou tous si toutes) dont l'enrichissement est
-- faite, echec ou en_cours ; au-dessus du plafond rien n'est relancé (relance_refusee = 'relance_trop_large') ; sinon
-- faite / echec reçoivent la remise de rag_enrichissement_relancer, en_cours passe par rag_enrichissement_remettre
-- (raison cible_posee) ; relances = a_relancer.
CREATE OR REPLACE FUNCTION public.ref_charger_et_relancer(p_lot jsonb, p_plafond int DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_compteurs jsonb;
  v_guides jsonb;
  v_liens jsonb;
  v_marques text[];
  v_cartes text[];
  v_toutes boolean;
  v_a_relancer int;
  v_relances int := 0;
  v_refus text := NULL;
  v_ids uuid[];
  v_id uuid;
BEGIN
  IF (p_lot IS NOT NULL AND jsonb_typeof(p_lot) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'lot_invalide' USING ERRCODE = '22023';
  END IF;
  IF (p_plafond IS NOT NULL AND p_plafond BETWEEN 1 AND 5000) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  v_guides := COALESCE(p_lot->'guides_carte', '[]'::jsonb);
  IF (jsonb_typeof(v_guides) = 'array'
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_guides) x
                       WHERE jsonb_typeof(x) <> 'object'
                          OR NULLIF(btrim(COALESCE(x->>'empreinte', '')), '') IS NULL
                          OR NULLIF(btrim(COALESCE(x->>'electronique', '')), '') IS NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'lot_invalide' USING ERRCODE = '22023';
  END IF;

  -- 1. la référence (cartes du lot comprises : un guide peut viser une carte apportée par le même lot)
  v_compteurs := public.ref_reference_charger(p_lot - 'guides_carte');

  -- 2. les guides : l'empreinte doit être celle d'un document commun ; la carte, connue (clé étrangère, 23503)
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_guides) x
              WHERE NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d
                                 WHERE d.couche = 'commune' AND d.statut <> 'doublon'
                                   AND d.empreinte = x->>'empreinte')) THEN
    RAISE EXCEPTION 'document_inconnu' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO majordhome.ref_guides_carte (empreinte, electronique)
  SELECT DISTINCT x->>'empreinte', x->>'electronique' FROM jsonb_array_elements(v_guides) x
  ON CONFLICT (empreinte, electronique) DO NOTHING;

  -- 3. les liens que les guides prouvent
  v_liens := majordhome.ref_liens_depuis_guides();

  -- 4. marques touchées
  v_cartes := ARRAY(
    SELECT x->>'cle' FROM jsonb_array_elements(COALESCE(p_lot->'electroniques', '[]'::jsonb)) x
    UNION SELECT x->>'electronique' FROM jsonb_array_elements(COALESCE(p_lot->'alarmes', '[]'::jsonb)) x
    UNION SELECT a.electronique FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
            JOIN majordhome.ref_alarmes a ON a.cle = x->>'cible' WHERE x->>'nature' = 'alarme'
    UNION SELECT x->>'cible' FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
           WHERE x->>'nature' = 'electronique');
  v_marques := ARRAY(
    SELECT DISTINCT t.marque FROM (
      SELECT x->>'marque' AS marque FROM jsonb_array_elements(COALESCE(p_lot->'modeles', '[]'::jsonb)) x
      UNION ALL
      SELECT r.marque FROM jsonb_array_elements(COALESCE(p_lot->'liens_electroniques', '[]'::jsonb)
                                                || COALESCE(p_lot->'liens_composants', '[]'::jsonb)) x
        JOIN majordhome.ref_modeles r ON r.cle = x->>'modele'
      UNION ALL
      SELECT r.marque FROM jsonb_array_elements_text(COALESCE(v_liens->'modeles', '[]'::jsonb)) t
        JOIN majordhome.ref_modeles r ON r.cle = t
      UNION ALL
      SELECT r.marque FROM majordhome.ref_modele_electroniques me
        JOIN majordhome.ref_modeles r ON r.cle = me.modele
       WHERE me.electronique = ANY (v_cartes)
      UNION ALL
      SELECT r.marque FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
        JOIN majordhome.ref_modeles r ON r.cle = x->>'cible'
       WHERE x->>'nature' IN ('modele', 'famille')
      UNION ALL
      SELECT x->>'cible' FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
       WHERE x->>'nature' = 'marque'
      UNION ALL
      SELECT r.marque FROM jsonb_array_elements(COALESCE(p_lot->'alias', '[]'::jsonb)) x
        JOIN majordhome.ref_modele_composants mc ON mc.composant = x->>'cible'
        JOIN majordhome.ref_modeles r ON r.cle = mc.modele
       WHERE x->>'nature' = 'composant'
    ) t
    WHERE NULLIF(btrim(COALESCE(t.marque, '')), '') IS NOT NULL
    ORDER BY 1);
  v_toutes := jsonb_array_length(COALESCE(p_lot->'concepts', '[]'::jsonb)) > 0
           OR jsonb_array_length(COALESCE(p_lot->'metier_heritages', '[]'::jsonb)) > 0;

  -- 5. relance plafonnée. Documents visés : communs, jamais un doublon (il n'a ni passage ni enrichissement), de la
  --    marque par la marque du document ou par la cible marque posée (même critère de marque que
  --    rag_enrichissement_relancer), enrichis, en échec OU EN COURS (un enrichissement en cours finirait avec l'ancienne
  --    référence). Le plafond porte sur cet ensemble entier, qui est exactement celui qui est remis en file.
  v_ids := ARRAY(
    SELECT d.id FROM majordhome.rag_documents d
     WHERE d.couche = 'commune' AND d.statut <> 'doublon' AND d.enrichissement IN ('faite', 'echec', 'en_cours')
       AND (v_toutes
            OR EXISTS (SELECT 1 FROM unnest(v_marques) m(marque)
                        WHERE majordhome.ref_cle_nom(m.marque) <> ''
                          AND (majordhome.ref_cle_nom(d.marque) = majordhome.ref_cle_nom(m.marque)
                               OR EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c
                                           WHERE c.document_id = d.id AND c.nature = 'marque' AND c.statut = 'posee'
                                             AND c.cible = replace(majordhome.ref_cle_nom(m.marque), ' ', '_')))))
     ORDER BY d.created_at);
  v_a_relancer := cardinality(v_ids);

  IF v_a_relancer > p_plafond THEN
    v_refus := 'relance_trop_large';
  ELSIF v_a_relancer > 0 THEN
    -- enrichis ou en échec : même remise que rag_enrichissement_relancer
    UPDATE majordhome.rag_documents d
       SET enrichissement = 'a_faire', enrichissement_essais = 0, enrichissement_jeton = NULL,
           enrichissement_bail_jusqua = NULL, enrichissement_reprendre_apres = NULL
     WHERE d.id = ANY (v_ids) AND d.enrichissement IN ('faite', 'echec');
    GET DIAGNOSTICS v_relances = ROW_COUNT;
    -- en cours : remis par la remise unique (jeton retiré : l'écriture du tour en cours sera refusée, jeton_invalide)
    FOR v_id IN SELECT d.id FROM majordhome.rag_documents d WHERE d.id = ANY (v_ids) AND d.enrichissement = 'en_cours' LOOP
      PERFORM majordhome.rag_enrichissement_remettre(v_id, 'cible_posee');
      v_relances := v_relances + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'compteurs', v_compteurs,
    'guides', jsonb_array_length(v_guides),
    'liens_guides', v_liens,
    'marques', to_jsonb(v_marques),
    'toutes', v_toutes,
    'relances', v_relances,
    'a_relancer', v_a_relancer,
    'relance_refusee', v_refus);
END;
$$;
COMMENT ON FUNCTION public.ref_charger_et_relancer(jsonb, int) IS 'Référence qui apprend : en une transaction, charge le lot (ref_reference_charger), déclare les guides du fabricant (guides_carte), pose les liens qu''ils prouvent (ref_liens_depuis_guides), calcule les marques touchées et remet en file l''enrichissement de leurs documents communs non doublons (enrichis, en échec ou en cours), rien au-dessus de p_plafond (relance_refusee = relance_trop_large). Rend { compteurs, guides, liens_guides, marques, toutes, relances, a_relancer, relance_refusee }. Refus : lot_invalide, parametres_invalides, document_inconnu (P0002), 23503 (carte inconnue), et ceux du chargeur. service_role seul (action reference-charger de baikal-admin).';
REVOKE EXECUTE ON FUNCTION public.ref_charger_et_relancer(jsonb, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_charger_et_relancer(jsonb, int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Le même texte n'est ingéré qu'une fois : signature du texte, état « doublon »
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.rag_documents
  ADD COLUMN IF NOT EXISTS signature text NULL,
  ADD COLUMN IF NOT EXISTS doublon_de uuid NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE;
COMMENT ON COLUMN majordhome.rag_documents.signature IS 'Signature du texte vérifié (sha256: + empreinte du texte normalisé de toutes ses pages, src/lib/documents/signature.js), posée sous le bail par rag_document_signer avant le découpage ; NULL sous 500 caractères ou pas encore calculée. Unique parmi les documents communs non doublons.';
COMMENT ON COLUMN majordhome.rag_documents.doublon_de IS 'Document commun au même texte qui a reçu les sources de celui-ci (statut doublon). Supprimé avec lui.';
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_statut_check;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_statut_check
  CHECK (statut IN ('en_attente', 'en_cours', 'pret', 'echec', 'doublon'));
ALTER TABLE majordhome.rag_documents DROP CONSTRAINT IF EXISTS rag_documents_doublon_coherent;
ALTER TABLE majordhome.rag_documents ADD CONSTRAINT rag_documents_doublon_coherent
  CHECK ((statut = 'doublon') = (doublon_de IS NOT NULL) AND (doublon_de IS NULL OR doublon_de <> id));
CREATE UNIQUE INDEX IF NOT EXISTS rag_documents_signature_uidx ON majordhome.rag_documents (signature)
  WHERE couche = 'commune' AND signature IS NOT NULL AND statut <> 'doublon';
CREATE INDEX IF NOT EXISTS rag_documents_doublon_de_idx ON majordhome.rag_documents (doublon_de) WHERE doublon_de IS NOT NULL;
-- Aucun GRANT de colonne : authenticated garde sa liste de colonnes de 20261201_1 (ni signature, ni doublon_de).

-- 3.1 Signer sous le bail du document (étape d'ingestion, avant le découpage).
--     Bail : même contrôle que rag_passages_ecrire (en_cours, jeton, bail non expiré), sinon bail_perdu (55000).
--     p_signature NULL ⇒ { etat: 'sans_signature' } (la signature éventuelle d'une ingestion précédente est effacée).
--     Signature portée par un autre document commun non doublon ⇒ ce document passe « doublon » (doublon_de, bail et
--     jeton vidés, signature NULL, passages et cibles supprimés), ses sources vont au document existant, et son indice
--     et sa marque complètent ceux de l'existant (COALESCE, jamais remplacés ; quand ils apportent quelque chose,
--     l'identification de l'existant est refaite, même règle que rag_editeur_deposer) ;
--     { etat: 'doublon', document_id: <existant> }. Sinon la signature est posée : { etat: 'nouveau' }.
--     Un existant en ÉCHEC d'ingestion (statut echec) ne capture pas la copie : sa signature lui est retirée et donnée
--     à celle-ci, qui devient la référence : { etat: 'nouveau', signature_reprise_de: <document en échec> }. Deux copies
--     signées en même temps : l'index unique fait échouer la seconde, qui devient doublon de la première.
CREATE OR REPLACE FUNCTION public.rag_document_signer(p_document_id uuid, p_jeton uuid, p_signature text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_existant uuid;
  v_existant_statut text;
  v_repris_de uuid;
  v_marque text;
BEGIN
  IF (p_signature IS NULL OR p_signature ~ '^sha256:[0-9a-f]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.statut = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.bail_jeton = p_jeton AND v_doc.bail_jusqu_a > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_perdu' USING ERRCODE = '55000';
  END IF;

  IF p_signature IS NULL THEN
    UPDATE majordhome.rag_documents d SET signature = NULL, updated_at = now()
     WHERE d.id = p_document_id AND d.signature IS NOT NULL;
    RETURN jsonb_build_object('etat', 'sans_signature');
  END IF;

  IF v_doc.couche = 'commune' THEN
    SELECT d.id, d.statut INTO v_existant, v_existant_statut FROM majordhome.rag_documents d
     WHERE d.couche = 'commune' AND d.signature = p_signature AND d.statut <> 'doublon' AND d.id <> p_document_id
     FOR UPDATE;
    IF v_existant_statut = 'echec' THEN
      -- un document en échec ne capture pas les copies suivantes : sa signature passe à celle-ci
      UPDATE majordhome.rag_documents d SET signature = NULL, updated_at = now() WHERE d.id = v_existant;
      v_repris_de := v_existant;
      v_existant := NULL;
    END IF;
  END IF;

  IF v_existant IS NULL THEN
    BEGIN
      UPDATE majordhome.rag_documents d SET signature = p_signature, updated_at = now() WHERE d.id = p_document_id;
      IF v_repris_de IS NULL THEN
        RETURN jsonb_build_object('etat', 'nouveau');
      END IF;
      RETURN jsonb_build_object('etat', 'nouveau', 'signature_reprise_de', v_repris_de);
    EXCEPTION WHEN unique_violation THEN
      -- une autre copie du même texte vient d'être signée (transaction concurrente validée entre-temps)
      SELECT d.id, d.statut INTO v_existant, v_existant_statut FROM majordhome.rag_documents d
       WHERE d.couche = 'commune' AND d.signature = p_signature AND d.statut <> 'doublon' AND d.id <> p_document_id
       FOR UPDATE;
      IF v_existant IS NULL OR v_existant_statut = 'echec' THEN
        RAISE;
      END IF;
    END;
  END IF;

  -- doublon : plus de passage ni de cible, plus de bail ; les sources vont au document existant
  DELETE FROM majordhome.rag_passages p WHERE p.document_id = p_document_id;
  DELETE FROM majordhome.rag_document_cibles c WHERE c.document_id = p_document_id;
  UPDATE majordhome.rag_documents d
     SET statut = 'doublon', doublon_de = v_existant, signature = NULL, erreur = NULL,
         bail_jeton = NULL, bail_jusqu_a = NULL, generation_en_cours = NULL, termine_at = now(), updated_at = now()
   WHERE d.id = p_document_id;
  UPDATE majordhome.rag_sources s SET rag_document_id = v_existant WHERE s.rag_document_id = p_document_id;
  UPDATE majordhome.rag_documents d SET priorite = GREATEST(d.priorite, v_doc.priorite), updated_at = now()
   WHERE d.id = v_existant AND d.priorite < v_doc.priorite;
  -- ce que la copie apportait (indice de dépôt, marque) complète l'existant sans rien remplacer ; quand cela apporte
  -- quelque chose, son identification est refaite (même colonnes et même règle que rag_editeur_deposer, 20261207_2 § 7)
  v_marque := NULLIF(btrim(COALESCE(v_doc.marque, '')), '');
  UPDATE majordhome.rag_documents d
     SET indice = COALESCE(d.indice, v_doc.indice),
         marque = COALESCE(d.marque, v_marque),
         identification = 'a_faire', identification_jeton = NULL, identification_bail = NULL, identification_essais = 0,
         updated_at = now()
   WHERE d.id = v_existant
     AND ((d.indice IS NULL AND v_doc.indice IS NOT NULL)
          OR (d.marque IS NULL AND v_marque IS NOT NULL));
  RETURN jsonb_build_object('etat', 'doublon', 'document_id', v_existant);
END;
$$;
COMMENT ON FUNCTION public.rag_document_signer(uuid, uuid, text) IS 'Référence qui apprend : sous le bail du document (bail_perdu sinon), pose la signature du texte (nouveau), l''efface (sans_signature, signature NULL), ou, si un autre document commun non doublon porte la même signature, passe ce document en doublon (doublon_de, sources déplacées vers l''existant, indice et marque qui manquent à l''existant repris avec son identification refaite, passages et cibles supprimés) et rend { etat: doublon, document_id }. Un existant en échec (statut echec) cède sa signature : { etat: nouveau, signature_reprise_de }. Appelée par documents-ingestion avant le découpage. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_document_signer(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_signer(uuid, uuid, text) TO service_role;

-- 3.2 Rattrapage des documents déjà prêts : pose seulement sur un document commun prêt sans signature, ne fusionne
--     jamais ; faux si la signature est déjà portée par un autre document commun (ou si rien n'est posé).
CREATE OR REPLACE FUNCTION public.rag_document_signature_poser(p_document_id uuid, p_signature text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF (p_document_id IS NOT NULL AND p_signature ~ '^sha256:[0-9a-f]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  BEGIN
    UPDATE majordhome.rag_documents d SET signature = p_signature, updated_at = now()
     WHERE d.id = p_document_id AND d.couche = 'commune' AND d.statut = 'pret' AND d.signature IS NULL;
    RETURN FOUND;
  EXCEPTION WHEN unique_violation THEN
    RETURN false;
  END;
END;
$$;
COMMENT ON FUNCTION public.rag_document_signature_poser(uuid, text) IS 'Référence qui apprend : rattrapage de la signature d''un document commun prêt qui n''en a pas. Ne fusionne jamais ; rend faux si la signature est déjà prise ou si le document n''est pas dans cet état. service_role seul (scripts/documents/signatures-rattrapage.mjs).';
REVOKE EXECUTE ON FUNCTION public.rag_document_signature_poser(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_signature_poser(uuid, text) TO service_role;

-- 3.3 Une source qui arrive sur un doublon (relevé suivant, dépôt de l'éditeur, rattrapage) va au document existant.
--     Un seul déclencheur couvre toutes les voies d'entrée (INSERT … ON CONFLICT DO UPDATE compris).
CREATE OR REPLACE FUNCTION majordhome.rag_sources_vers_existant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
DECLARE
  v_statut text;
  v_vers uuid;
  v_tours int := 0;
BEGIN
  LOOP
    SELECT d.statut, d.doublon_de INTO v_statut, v_vers FROM majordhome.rag_documents d WHERE d.id = NEW.rag_document_id;
    EXIT WHEN (v_statut = 'doublon' AND v_vers IS NOT NULL) IS NOT TRUE OR v_tours >= 5;
    NEW.rag_document_id := v_vers;
    v_tours := v_tours + 1;
  END LOOP;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION majordhome.rag_sources_vers_existant() IS 'Référence qui apprend : une source posée sur un document doublon est rattachée au document dont il est le doublon (doublon_de).';
REVOKE EXECUTE ON FUNCTION majordhome.rag_sources_vers_existant() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS rag_sources_vers_existant ON majordhome.rag_sources;
CREATE TRIGGER rag_sources_vers_existant
  BEFORE INSERT OR UPDATE OF rag_document_id ON majordhome.rag_sources
  FOR EACH ROW EXECUTE FUNCTION majordhome.rag_sources_vers_existant();

-- 3.4 Un doublon n'est jamais identifié (un dépôt de l'éditeur peut remettre son identification à faire).
--     Corps de 20261207_3 § 3, plus « d.statut <> 'doublon' » ; reste sans sous-requête (incorporée).
CREATE OR REPLACE FUNCTION majordhome.rag_identification_etat_prenable(d majordhome.rag_documents)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT d.couche = 'commune' AND d.statut <> 'doublon'
     AND (d.identification = 'a_faire'
          OR (d.identification = 'en_cours' AND COALESCE(d.identification_bail, '-infinity'::timestamptz) <= now()));
$$;
COMMENT ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) IS 'Étiquetage : état d''un document identifiable (couche commune, pas doublon, à faire ou bail expiré). Sans sous-requête : incorporée par le planificateur, l''index partiel rag_documents_identification_idx reste utilisable. Partie de rag_identification_prenable.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) TO service_role;

-- 3.5 Dépôt de l'éditeur sur l'empreinte d'un doublon : il travaille sur le document existant (doublon_de, chaîne
--     suivie jusqu'à 5 sauts comme le déclencheur des sources), dont il rend l'id. Corps de 20261207_2 § 7, plus ce
--     renvoi ; mêmes signature et droits.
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
  v_statut text;
  v_vers uuid;
  v_tours int := 0;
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
    -- Un doublon (même texte qu'un autre document commun) : on travaille sur le document existant.
    LOOP
      SELECT d.statut, d.doublon_de INTO v_statut, v_vers FROM majordhome.rag_documents d WHERE d.id = v_id;
      EXIT WHEN (v_statut = 'doublon' AND v_vers IS NOT NULL) IS NOT TRUE OR v_tours >= 5;
      v_id := v_vers;
      v_tours := v_tours + 1;
    END LOOP;
    PERFORM 1 FROM majordhome.rag_documents d WHERE d.id = v_id FOR UPDATE;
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
COMMENT ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) IS 'Étiquetage : dépôt de l''éditeur (Baikal). Crée ou retrouve par empreinte le document commun (origine editeur, sans entreprise, compartiment documents-communs, priorité 1) et pose une source editeur (source_id = md5(empreinte)). Un document déjà connu garde son origine ; il reçoit l''indice et la marque qui lui manquent, et son identification est alors refaite. Un doublon (même texte) renvoie au document existant (doublon_de), sur lequel tout se fait et dont l''id est rendu. Rend { document_id, cree }. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_editeur_deposer(text, text, text, text, jsonb, text) TO service_role;

-- 3.6 Bibliothèque : un doublon n'est jamais listé (il apparaîtrait sous « Autres modèles », compté, à l'état inconnu,
--     ouvrable). Corps de 20261207_2 § 12 À L'IDENTIQUE, plus « AND c.statut <> 'doublon' » dans la liste des documents
--     partagés ; mêmes signature et droits.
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
    -- partagés : toute la couche commune, y compris ce que l'entreprise n'a pas apporté ; jamais un doublon (ses sources
    -- sont chez le document existant, qui est déjà listé)
    SELECT c.id, true AS partage, c.titre, c.document_type AS type, c.marque, c.statut AS etat, c.origine,
           c.storage_path AS copie,
           (SELECT min(l.storage_path) FROM lignes l WHERE l.commun_id = c.id) AS fichier
    FROM majordhome.rag_documents c
    WHERE c.couche = 'commune' AND c.statut <> 'doublon'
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

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Santé de la base documentaire (couche commune), lecture seule. Seuil : 0 pour chaque anomalie.
-- ---------------------------------------------------------------------------------------------------------------
--   sans_source               documents communs (hors doublons) sans aucune source
--   textes_identiques         groupes de documents communs au texte identique (passages de niveau 1, génération active)
--   doublons_evites           documents passés « doublon » (information, pas une anomalie)
--   echecs_preparation        documents communs en échec d'ingestion (statut echec)
--   echecs_identification     documents communs (hors doublons) en échec d'identification
--   echecs_enrichissement     documents communs (hors doublons) en échec d'enrichissement
--   propositions_en_attente   propositions ouvertes (à valider dans Baikal)
--   liens_guides_30j          liens modèle → carte posés par les guides depuis 30 jours (information)
--   cartes_alarmes_sans_modele cartes qui portent au moins une alarme mais qu'aucun modèle ne relie (alarmes
--                             qu'aucun appareil n'atteint)
CREATE OR REPLACE FUNCTION public.rag_sante()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT jsonb_build_object(
    'sans_source', (SELECT count(*) FROM majordhome.rag_documents d
                     WHERE d.couche = 'commune' AND d.statut <> 'doublon'
                       AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.rag_document_id = d.id)),
    'textes_identiques', (SELECT count(*) FROM (
        SELECT h.h FROM (
          SELECT d.id, md5(string_agg(p.contenu, '' ORDER BY p.ordre)) AS h
            FROM majordhome.rag_documents d
            JOIN majordhome.rag_passages p ON p.document_id = d.id AND p.generation = d.generation_active AND p.niveau = 1
           WHERE d.couche = 'commune' GROUP BY d.id) h
        GROUP BY h.h HAVING count(*) > 1) g),
    'doublons_evites', (SELECT count(*) FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.statut = 'doublon'),
    'echecs_preparation', (SELECT count(*) FROM majordhome.rag_documents d WHERE d.couche = 'commune' AND d.statut = 'echec'),
    'echecs_identification', (SELECT count(*) FROM majordhome.rag_documents d
                               WHERE d.couche = 'commune' AND d.statut <> 'doublon' AND d.identification = 'echec'),
    'echecs_enrichissement', (SELECT count(*) FROM majordhome.rag_documents d
                               WHERE d.couche = 'commune' AND d.statut <> 'doublon' AND d.enrichissement = 'echec'),
    'propositions_en_attente', (SELECT count(*) FROM majordhome.ref_propositions p WHERE p.statut = 'ouverte'),
    'liens_guides_30j', (SELECT count(*) FROM majordhome.ref_modele_electroniques me
                          WHERE me.origine = 'guide_fabricant' AND me.created_at > now() - interval '30 days'),
    'cartes_alarmes_sans_modele', (SELECT count(*) FROM majordhome.ref_electroniques e
       WHERE EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.electronique = e.cle)
         AND NOT EXISTS (SELECT 1 FROM majordhome.ref_modele_electroniques me WHERE me.electronique = e.cle)));
$$;
COMMENT ON FUNCTION public.rag_sante() IS 'Référence qui apprend : compteurs de santé de la base documentaire commune (sans_source, textes_identiques, doublons_evites, echecs_preparation, echecs_identification, echecs_enrichissement, propositions_en_attente, liens_guides_30j, cartes_alarmes_sans_modele). Lecture seule. service_role seul (action documents-sante de baikal-admin, scripts/documents/sante.mjs).';
REVOKE EXECUTE ON FUNCTION public.rag_sante() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_sante() TO service_role;
