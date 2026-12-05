-- 20261210_1_rag_enrichissement.sql
-- Étiquetage des documents, tranche 3, tâche 2 : tables et file de l'étape « enrichir » des passages, accroches des
-- appareils d'une question.
--   • Tables par passage (cibles par passage : rag_passage_cibles, posée par 20261209_3) :
--       majordhome.rag_passage_concepts   (passage_id, generation, concept)          — clés de ref_concepts ;
--       majordhome.rag_passage_references (passage_id, generation, texte, texte_cle) — références imprimées, telles
--                                          qu'écrites, clé = ref_cle_nom (rapprochées plus tard des composants) ;
--       majordhome.rag_passage_questions  (id, passage_id, generation, ordre, texte) — 1 à 4 questions types de 3 à
--                                          120 caractères (leurs vecteurs : 20261210_2).
--     Lecture : même règle que le passage (rag_peut_lire sur sa couche) ; aucune écriture hors RPC service_role ;
--     supprimées avec leur passage.
--   • majordhome.rag_passage_enrichis (passage_id, document_id, generation, jeton, enrichi_le) : marquage INTERNE
--     « passage traité dans le tour en cours », posé par l'écriture d'un lot pour chaque passage cité (avec ou sans
--     accroche ; une question n'est pas la preuve qu'un passage est traité). RLS sans règle, aucun droit pour
--     authenticated ni anon.
--   • majordhome.rag_enrichissement_prenable(d) : SEULE définition de « document à enrichir » (couche commune, prêt,
--     identifié ; jamais tenté, à faire, bail expiré, ou échec dont la reprise est passée et qui a moins de 6 essais ;
--     référence commune non vide). Lue par la prise ET par le réveil du cron. Elle se compose comme celle de
--     l'identification (20261207_3 § 3) : une partie sans sous-requête, incorporée par le planificateur (l'index
--     partiel rag_documents_enrichissement_idx resserre les lignes lues), et la garde « référence non vide ».
--   • majordhome.rag_enrichissement_a_reveiller() : le cron réveille l'edge quand un document est à enrichir.
--   • RPC service_role (aucun état ajouté : les colonnes enrichissement_* naissent en 20261209_3) :
--       rag_enrichissement_prendre(limite)                 bail de 3 minutes, jeton, un essai de plus ; rend la
--                                                          génération active (que l'écrivain revérifie à chaque
--                                                          lot), les essais (l'edge termine en échec à 3 ou plus)
--                                                          et l'organisation qui a apporté le document (journal) ;
--                                                          à la première prise d'un tour (essais = 1 : document
--                                                          neuf, remis ou relancé), efface concepts, références et
--                                                          questions de tous ses passages (toutes générations ; pas
--                                                          les cibles de passage, que chaque lot remplace) et leur
--                                                          marquage : en reprise, « marqué » = « traité dans CE tour ».
--                                                          Un document en cours de nouvel enrichissement perd donc
--                                                          ses questions types jusqu'à ce que ses lots repassent
--                                                          (accepté) ;
--                                                          un document en cours au bail expiré à 3 essais ou plus
--                                                          n'est pas pris : il passe en échec (traitement interrompu,
--                                                          comme rag_document_prendre), repris dans 24 h ;
--       rag_enrichissement_passages(document, jeton)       passages de la génération active à relire : TOUS à la
--                                                          première prise (essais = 1 : document neuf, remis ou
--                                                          relancé), sans ceux déjà marqués en reprise ;
--       rag_enrichissement_ecrire_lot(document, jeton, génération, lignes, noms_inconnus)
--                                                          REMPLACE concepts, références et questions des passages
--                                                          cités (niveau 1), les MARQUE sous ce jeton, puis note les
--                                                          noms inconnus en propositions (nature obligatoire, dans
--                                                          la contrainte de ref_propositions ;
--                                                          majordhome.ref_propositions_noter, 20261209_3) ; rend
--                                                          { lignes, propositions, alarmes_sans_carte, questions }
--                                                          (bilan de l'edge ; questions = [{ id, passage_id,
--                                                          ordre }] écrites, pour leurs vecteurs) ;
--       rag_enrichissement_terminer(document, jeton, issue, raison, version)   faite | echec (reprise dans 24 h tant
--                                                          que moins de 6 essais ; au-delà, seule la relance) ; la
--                                                          raison n'est PAS stockée (aucune colonne) : l'edge la
--                                                          journalise dans rag_ingestion_runs ;
--       rag_enrichissement_rendre(document, jeton, compte) compte = false (budget épuisé) : SI un lot a été écrit
--                                                          sous ce jeton (garde de progrès : marquage portant ce
--                                                          jeton), essai rendu (jamais sous 1), bail libéré, a_faire ;
--                                                          sinon rien ne change (essai compté : un document qui
--                                                          n'avance jamais finit en échec par le plafond de 3) ;
--                                                          compte = true (panne, réponse illisible) : essai compté, le
--                                                          bail court à son terme ;
--       rag_enrichissement_relancer(limite, marque?)      faite / echec → à faire, essais 0 ; la marque est écrite
--                                                          comme on l'écrit (« Edilkamin »), comparée par sa clé.
--   • Limite acceptée : la première prise n'efface PAS les cibles de passage (rag_passage_cibles) : chaque lot les
--     remplace pour les passages qu'il cite ; un tour interrompu (échec) laisse donc aux passages non cités leurs
--     cibles du tour précédent jusqu'au tour suivant.
--   • public.rag_accroches_appareils(org, client, fiche modèle) : alarmes actives des cartes, concepts des métiers
--     (héritage compris) et composants des appareils d'une question, au jeton de la personne (gardes de
--     rag_cibles_question, 20261209_1).
--   • Cron documents-ingestion : commande de 20261207_3 § 5 reprise À L'IDENTIQUE, plus
--     `OR majordhome.rag_enrichissement_a_reveiller()`.
-- Refus nommés de l'écriture d'un lot (mêmes noms que rag_passage_cibles_ecrire, rien n'est écrit) : jeton_invalide
-- (jeton faux, nul, ou document pas en_cours), bail_expire, generation_changee, passage_etranger (passage d'un autre
-- document, d'une autre génération, ou de niveau 0), concept_inconnu ; + parametres_invalides (plus de 5 passages,
-- lignes ou noms hors tableau), ligne_invalide (passage cité deux fois, plus de 4 questions, question hors 3..120
-- caractères, plus de 30 références, élément qui n'est pas un texte, nom inconnu qui n'est pas un objet ou sans nature
-- de la contrainte de ref_propositions), document_introuvable.
-- Spec : docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md § 5.3, 5.5, 5.6.
-- Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md (tâche 2).
-- Répétition : scripts/migration-rehearsal/assert-rag-enrichissement.sql (chaîne dans son en-tête).
-- Ordre : après 20261209_1 et 20261209_3. Rien n'est appliqué en production sans l'accord d'Eric ; déployer l'étape
-- « enrichir » de documents-ingestion (tâche 4) dans la foulée : sans elle, le cron réveille l'edge chaque minute
-- tant qu'un document est à enrichir.
--
-- RETOUR ARRIÈRE (une seule transaction) :
--   1. Remettre la commande du cron telle que 20261207_3 § 5 l'a posée : rejouer ce bloc (le DO … cron.unschedule puis
--      le SELECT cron.schedule('documents-ingestion', …)) de supabase/migrations/20261207_3_ref_candidats.sql.
--   2. Puis :
--   DROP FUNCTION IF EXISTS public.rag_accroches_appareils(uuid, uuid, uuid);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_relancer(int, text);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_rendre(uuid, uuid, boolean);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_terminer(uuid, uuid, text, text, int);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_ecrire_lot(uuid, uuid, int, jsonb, jsonb);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_passages(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.rag_enrichissement_prendre(int);
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_a_reveiller();
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_prenable(majordhome.rag_documents);
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_reference_chargee();
--   DROP FUNCTION IF EXISTS majordhome.rag_enrichissement_etat_prenable(majordhome.rag_documents);
--   DROP INDEX IF EXISTS majordhome.rag_documents_enrichissement_idx;
--   DROP TABLE IF EXISTS majordhome.rag_passage_enrichis, majordhome.rag_passage_questions, majordhome.rag_passage_references,
--     majordhome.rag_passage_concepts;
--   (Les colonnes enrichissement_* de rag_documents et le déclencheur de génération appartiennent à 20261209_3.)

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tables par passage
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_passage_concepts (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  generation int NOT NULL,
  concept    text NOT NULL REFERENCES majordhome.ref_concepts(cle) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (passage_id, concept)
);
COMMENT ON TABLE majordhome.rag_passage_concepts IS 'Étiquetage tranche 3 : concepts (ref_concepts) que traite un passage. generation = celle du passage (recopiée). Lecture : même règle que le passage (rag_peut_lire sur sa couche). Écriture : public.rag_enrichissement_ecrire_lot (service_role) seulement. Supprimée avec son passage.';
CREATE INDEX IF NOT EXISTS rag_passage_concepts_concept_idx ON majordhome.rag_passage_concepts (concept);

CREATE TABLE IF NOT EXISTS majordhome.rag_passage_references (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  generation int NOT NULL,
  texte      text NOT NULL CHECK (char_length(texte) BETWEEN 1 AND 200),
  texte_cle  text NOT NULL CHECK (texte_cle <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (passage_id, texte_cle)
);
COMMENT ON TABLE majordhome.rag_passage_references IS 'Étiquetage tranche 3 : références de pièces ou codes imprimés dans un passage, tels qu''écrits (texte) ; texte_cle = ref_cle_nom(texte), une par clé. Rapprochées plus tard des composants. Lecture : rag_peut_lire sur la couche du passage. Écriture : public.rag_enrichissement_ecrire_lot (service_role) seulement.';
CREATE INDEX IF NOT EXISTS rag_passage_references_cle_idx ON majordhome.rag_passage_references (texte_cle);

CREATE TABLE IF NOT EXISTS majordhome.rag_passage_questions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  generation int NOT NULL,
  ordre      smallint NOT NULL CHECK (ordre BETWEEN 1 AND 4),
  texte      text NOT NULL CHECK (char_length(texte) BETWEEN 3 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rag_passage_questions_ordre_uniq UNIQUE (passage_id, ordre)
);
CREATE TABLE IF NOT EXISTS majordhome.rag_passage_enrichis (
  passage_id  uuid PRIMARY KEY REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  generation  int NOT NULL,
  jeton       uuid NOT NULL,
  enrichi_le  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.rag_passage_enrichis IS 'Étiquetage tranche 3 : marquage interne « ce passage a été traité dans le tour d''enrichissement en cours », posé par public.rag_enrichissement_ecrire_lot pour CHAQUE passage cité (avec ou sans accroche), sous le jeton de la prise. Lu par rag_enrichissement_passages (reprise : passages non marqués) et par rag_enrichissement_rendre (garde de progrès : un essai n''est rendu que si un lot a été écrit sous ce jeton). Effacé à la première prise d''un tour, avec les accroches. RLS sans règle, aucun droit pour authenticated ni anon.';
CREATE INDEX IF NOT EXISTS rag_passage_enrichis_doc_jeton_idx ON majordhome.rag_passage_enrichis (document_id, jeton);
ALTER TABLE majordhome.rag_passage_enrichis ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.rag_passage_enrichis FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_passage_enrichis TO service_role;

COMMENT ON TABLE majordhome.rag_passage_questions IS 'Étiquetage tranche 3 : questions types (1 à 4, 3 à 120 caractères, texte simple) auxquelles un passage répond ; servent à retrouver le passage, jamais à répondre. id = clé de leurs vecteurs (20261210_2). Lecture : rag_peut_lire sur la couche du passage. Écriture : public.rag_enrichissement_ecrire_lot (service_role) seulement.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rag_passage_concepts', 'rag_passage_references', 'rag_passage_questions'] LOOP
    EXECUTE format('ALTER TABLE majordhome.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON majordhome.%I', t || '_select', t);
    EXECUTE format($p$CREATE POLICY %I ON majordhome.%I FOR SELECT
      USING (EXISTS (SELECT 1 FROM majordhome.rag_passages p
                     WHERE p.id = %I.passage_id
                       AND (majordhome.rag_peut_lire(p.couche, p.org_id, p.created_by)) IS TRUE))$p$, t || '_select', t, t);
    EXECUTE format('REVOKE ALL ON majordhome.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON majordhome.%I TO authenticated, service_role', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. « Document à enrichir » : une seule définition (prise ET réveil du cron)
-- ---------------------------------------------------------------------------------------------------------------
-- Index partiel de la prise et du réveil : seuls les documents communs prêts et identifiés dont l'étape n'est pas
-- « faite » (un document enrichi en sort, la file reste petite). Son prédicat est impliqué par celui de
-- rag_enrichissement_etat_prenable, une fois la fonction incorporée.
CREATE INDEX IF NOT EXISTS rag_documents_enrichissement_idx ON majordhome.rag_documents (priorite DESC, created_at)
  WHERE couche = 'commune' AND statut = 'pret' AND identification = 'faite'
    AND (enrichissement IS NULL OR enrichissement IN ('a_faire', 'en_cours', 'echec'));

-- Sans sous-requête, sans SET ni SECURITY DEFINER : incorporée dans la requête appelante.
CREATE OR REPLACE FUNCTION majordhome.rag_enrichissement_etat_prenable(d majordhome.rag_documents)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT d.couche = 'commune' AND d.statut = 'pret' AND d.identification = 'faite'
     AND (d.enrichissement IS NULL
          OR d.enrichissement = 'a_faire'
          OR (d.enrichissement = 'en_cours' AND COALESCE(d.enrichissement_bail_jusqua, '-infinity'::timestamptz) <= now())
          OR (d.enrichissement = 'echec' AND COALESCE(d.enrichissement_reprendre_apres, '-infinity'::timestamptz) <= now()
              AND d.enrichissement_essais < 6));
$$;
COMMENT ON FUNCTION majordhome.rag_enrichissement_etat_prenable(majordhome.rag_documents) IS 'Étiquetage tranche 3 : état d''un document à enrichir (couche commune, prêt, identifié ; jamais tenté, à faire, bail expiré, ou échec repris avec moins de 6 essais). Sans sous-requête : incorporée, l''index partiel rag_documents_enrichissement_idx reste utilisable. Partie de rag_enrichissement_prenable.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_enrichissement_etat_prenable(majordhome.rag_documents) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_enrichissement_etat_prenable(majordhome.rag_documents) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_enrichissement_reference_chargee()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM majordhome.ref_marques);
$$;
COMMENT ON FUNCTION majordhome.rag_enrichissement_reference_chargee() IS 'Étiquetage tranche 3 : la référence commune n''est pas vide (sans elle, un document serait « enrichi » sans aucun candidat). Partie de rag_enrichissement_prenable.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_enrichissement_reference_chargee() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_enrichissement_reference_chargee() TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_enrichissement_prenable(d majordhome.rag_documents)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT majordhome.rag_enrichissement_etat_prenable(d) AND majordhome.rag_enrichissement_reference_chargee();
$$;
COMMENT ON FUNCTION majordhome.rag_enrichissement_prenable(majordhome.rag_documents) IS 'Étiquetage tranche 3 : le document est-il à enrichir (couche commune, prêt, identifié ; NULL ou a_faire, en_cours au bail expiré, ou echec dont la reprise est passée avec moins de 6 essais ; référence commune non vide) ? Seule définition, lue par rag_enrichissement_prendre et rag_enrichissement_a_reveiller.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_enrichissement_prenable(majordhome.rag_documents) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_enrichissement_prenable(majordhome.rag_documents) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_enrichissement_a_reveiller()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE majordhome.rag_enrichissement_prenable(d));
$$;
COMMENT ON FUNCTION majordhome.rag_enrichissement_a_reveiller() IS 'Étiquetage tranche 3 : vrai quand un document est à enrichir (rag_enrichissement_prenable). Lue par la commande du cron documents-ingestion.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_enrichissement_a_reveiller() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_enrichissement_a_reveiller() TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Prendre : bail de 3 minutes, jeton, un essai de plus ; la génération active est rendue
-- ---------------------------------------------------------------------------------------------------------------
-- Le type de retour a changé (apporte_par_org ajouté) : CREATE OR REPLACE ne sait pas le changer, la fonction est
-- supprimée d'abord (REVOKE / GRANT reposés après sa création).
DROP FUNCTION IF EXISTS public.rag_enrichissement_prendre(int);
CREATE FUNCTION public.rag_enrichissement_prendre(p_limite int DEFAULT 1)
RETURNS TABLE (id uuid, jeton uuid, generation int, empreinte text, marque text, essais int, apporte_par_org uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  -- Traitement interrompu (comme rag_document_prendre) : un document en cours dont le bail a expiré à 3 essais ou plus
  -- (l'edge est tombée sans rendre ni terminer) n'est pas repris ; il passe en échec, repris dans 24 h tant qu'il a
  -- moins de 6 essais (rag_enrichissement_prenable), seule la relance le remet au-delà.
  UPDATE majordhome.rag_documents d
  SET enrichissement = 'echec', enrichissement_jeton = NULL, enrichissement_bail_jusqua = NULL,
      enrichissement_reprendre_apres = now() + interval '24 hours'
  WHERE majordhome.rag_enrichissement_etat_prenable(d)
    AND d.enrichissement = 'en_cours' AND d.enrichissement_essais >= 3;

  RETURN QUERY
  WITH choisis AS (
    SELECT d.id
    FROM majordhome.rag_documents d
    WHERE majordhome.rag_enrichissement_prenable(d)
    ORDER BY d.priorite DESC, d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 1), 20))
    FOR UPDATE SKIP LOCKED
  ), pris AS (
    UPDATE majordhome.rag_documents d
    SET enrichissement = 'en_cours',
        enrichissement_jeton = gen_random_uuid(),
        enrichissement_bail_jusqua = now() + interval '3 minutes',
        enrichissement_essais = d.enrichissement_essais + 1,
        enrichissement_reprendre_apres = NULL
    FROM choisis c
    WHERE d.id = c.id
    RETURNING d.id AS doc_id, d.enrichissement_jeton AS doc_jeton, d.generation_active AS doc_generation,
              d.empreinte AS doc_empreinte, d.marque AS doc_marque, d.enrichissement_essais AS doc_essais,
              d.apporte_par_org AS doc_org
  ), premiers AS (
    -- première prise d'un tour (essais = 1 : document neuf, remis ou relancé) : les accroches d'avant sont effacées sur
    -- tous ses passages, toutes générations, pour qu'en reprise « a déjà une question » veuille dire « enrichi dans CE
    -- tour ». Les cibles de passage restent : chaque lot les remplace en citant tous ses passages.
    SELECT rp.id FROM majordhome.rag_passages rp JOIN pris p ON p.doc_id = rp.document_id WHERE p.doc_essais = 1
  ), sans_concepts AS (
    DELETE FROM majordhome.rag_passage_concepts c USING premiers x WHERE c.passage_id = x.id
  ), sans_references AS (
    DELETE FROM majordhome.rag_passage_references r USING premiers x WHERE r.passage_id = x.id
  ), sans_questions AS (
    DELETE FROM majordhome.rag_passage_questions q USING premiers x WHERE q.passage_id = x.id
  ), sans_marquage AS (
    DELETE FROM majordhome.rag_passage_enrichis e USING premiers x WHERE e.passage_id = x.id
  )
  SELECT p.doc_id, p.doc_jeton, p.doc_generation, p.doc_empreinte, p.doc_marque, p.doc_essais, p.doc_org FROM pris p;
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_prendre(int) IS 'Étiquetage tranche 3 : met d''abord en échec (repris dans 24 h) les documents en cours au bail expiré à 3 essais ou plus (traitement interrompu), puis prend des documents à enrichir (rag_enrichissement_prenable), priorité puis ancienneté ; bail de 3 min, jeton, essais + 1 ; à la première prise d''un tour (essais = 1), efface concepts, références, questions et marquage de tous ses passages (pas les cibles de passage). Rend id, jeton, génération active (revérifiée par l''écrivain à chaque lot), empreinte, marque, essais (après la prise : l''edge met en échec à 3 ou plus) et organisation qui a apporté le document (journal de l''edge ; NULL pour un dépôt de l''éditeur). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_prendre(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_prendre(int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Passages à relire, sous le jeton
-- ---------------------------------------------------------------------------------------------------------------
-- Première prise (essais ≤ 1 : document neuf, remis ou relancé) : tous les passages (niveau 1) de la génération active.
-- Reprise (essais > 1 : document coupé par le budget ou bail expiré) : sans ceux déjà traités dans ce tour (marqués
-- dans rag_passage_enrichis par un lot, même cités sans aucune accroche). Le consommateur cite chaque passage rendu dans rag_passage_cibles_ecrire, avec ou
-- sans cible (une ligne { passage_id } seule vide ses cibles périmées).
CREATE OR REPLACE FUNCTION public.rag_enrichissement_passages(p_document_id uuid, p_jeton uuid)
RETURNS TABLE (id uuid, ordre int, contenu text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
BEGIN
  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.enrichissement = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.enrichissement_jeton = p_jeton) IS NOT TRUE THEN
    RAISE EXCEPTION 'jeton_invalide' USING ERRCODE = '55000';
  END IF;
  IF (v_doc.enrichissement_bail_jusqua > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_expire' USING ERRCODE = '55000';
  END IF;

  RETURN QUERY
  SELECT p.id, p.ordre, p.contenu
  FROM majordhome.rag_passages p
  WHERE p.document_id = p_document_id
    AND p.generation = v_doc.generation_active
    AND p.niveau = 1
    AND (v_doc.enrichissement_essais <= 1
         OR NOT EXISTS (SELECT 1 FROM majordhome.rag_passage_enrichis e WHERE e.passage_id = p.id))
  ORDER BY p.ordre;
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_passages(uuid, uuid) IS 'Étiquetage tranche 3 : passages (niveau 1, génération active) d''un document pris sous ce jeton : tous à la première prise (essais = 1), sans ceux déjà traités dans ce tour (rag_passage_enrichis) en reprise (essais > 1). Refus : jeton_invalide, bail_expire, document_introuvable. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_passages(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_passages(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Écrire un lot : p_lignes = [{ passage_id, concepts: [clé], references: [texte], questions: [texte] }] (5 au plus)
--    p_noms_inconnus = [{ nature, texte, marque?, electronique? }] → propositions (ref_propositions_noter) ; nature
--    obligatoire, prise dans la contrainte de ref_propositions (marque, modele, famille, electronique, composant, alarme).
--    Marque CHAQUE passage cité dans rag_passage_enrichis (sous ce jeton), avec ou sans accroche.
--    Rend { lignes, propositions, alarmes_sans_carte, questions } : lignes écrites (concepts + références + questions),
--    le retour de ref_propositions_noter (propositions notées, alarmes ignorées faute de carte connue), et les questions
--    écrites [{ id, passage_id, ordre }] : l'edge y attache leurs vecteurs (rag_question_vecteurs_ecrire).
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rag_enrichissement_ecrire_lot(uuid, uuid, int, jsonb, jsonb);
CREATE FUNCTION public.rag_enrichissement_ecrire_lot(p_document_id uuid, p_jeton uuid, p_generation int,
                                                     p_lignes jsonb, p_noms_inconnus jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_lignes jsonb := COALESCE(p_lignes, '[]'::jsonb);
  v_noms jsonb := COALESCE(p_noms_inconnus, '[]'::jsonb);
  v_x jsonb;
  v_concepts jsonb;
  v_references jsonb;
  v_questions jsonb;
  v_n int;
  v_total int := 0;
  v_prop jsonb;
  v_questions_ecrites jsonb := '[]'::jsonb;
BEGIN
  IF (jsonb_typeof(v_lignes) = 'array' AND jsonb_array_length(v_lignes) <= 5
      AND jsonb_typeof(v_noms) = 'array' AND jsonb_array_length(v_noms) <= 200) IS NOT TRUE THEN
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

  -- un passage cité deux fois : on ne sait pas laquelle des deux lignes garder
  IF (SELECT count(*) = count(DISTINCT x->>'passage_id') FROM jsonb_array_elements(v_lignes) x) IS NOT TRUE THEN
    RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
  END IF;

  FOR v_x IN SELECT e FROM jsonb_array_elements(v_lignes) e LOOP
    v_concepts := COALESCE(v_x->'concepts', '[]'::jsonb);
    v_references := COALESCE(v_x->'references', '[]'::jsonb);
    v_questions := COALESCE(v_x->'questions', '[]'::jsonb);
    IF (jsonb_typeof(v_x) = 'object'
        AND v_x->>'passage_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND jsonb_typeof(v_concepts) = 'array' AND jsonb_array_length(v_concepts) <= 50
        AND jsonb_typeof(v_references) = 'array' AND jsonb_array_length(v_references) <= 30
        AND jsonb_typeof(v_questions) = 'array' AND jsonb_array_length(v_questions) <= 4
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_concepts) c WHERE jsonb_typeof(c) <> 'string')
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_references) r
                        WHERE jsonb_typeof(r) <> 'string' OR char_length(btrim(r #>> '{}')) NOT BETWEEN 1 AND 200)
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_questions) q
                        WHERE jsonb_typeof(q) <> 'string' OR char_length(btrim(q #>> '{}')) NOT BETWEEN 3 AND 120)) IS NOT TRUE THEN
      RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM majordhome.rag_passages p
                   WHERE p.id = (v_x->>'passage_id')::uuid AND p.document_id = p_document_id AND p.generation = p_generation
                     AND p.niveau = 1) THEN
      RAISE EXCEPTION 'passage_etranger' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_concepts) c
               WHERE NOT EXISTS (SELECT 1 FROM majordhome.ref_concepts k WHERE k.cle = btrim(c))) THEN
      RAISE EXCEPTION 'concept_inconnu' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- noms inconnus : chacun est un objet dont la nature est dans la contrainte de ref_propositions (sinon l'INSERT de
  -- ref_propositions_noter échouerait après l'écriture des accroches, ou le nom serait perdu en silence)
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_noms) x
             WHERE jsonb_typeof(x) <> 'object'
                OR (x->>'nature' IN ('marque', 'modele', 'famille', 'electronique', 'composant', 'alarme')) IS NOT TRUE) THEN
    RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
  END IF;

  -- Remplacement : les accroches des passages cités, et seulement les leurs, dans la même transaction.
  DELETE FROM majordhome.rag_passage_concepts c
  WHERE c.passage_id IN (SELECT (x->>'passage_id')::uuid FROM jsonb_array_elements(v_lignes) x);
  DELETE FROM majordhome.rag_passage_references r
  WHERE r.passage_id IN (SELECT (x->>'passage_id')::uuid FROM jsonb_array_elements(v_lignes) x);
  DELETE FROM majordhome.rag_passage_questions q
  WHERE q.passage_id IN (SELECT (x->>'passage_id')::uuid FROM jsonb_array_elements(v_lignes) x);

  INSERT INTO majordhome.rag_passage_concepts (passage_id, generation, concept)
  SELECT DISTINCT (x->>'passage_id')::uuid, p_generation, btrim(c)
  FROM jsonb_array_elements(v_lignes) x
  CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(x->'concepts', '[]'::jsonb)) c;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;

  -- une référence par clé : la première écrite, telle qu'imprimée ; une référence sans clé (que des signes) est sautée
  INSERT INTO majordhome.rag_passage_references (passage_id, generation, texte, texte_cle)
  SELECT DISTINCT ON (y.passage_id, y.cle) y.passage_id, p_generation, y.texte, y.cle
  FROM (SELECT (x->>'passage_id')::uuid AS passage_id, btrim(r.v) AS texte, majordhome.ref_cle_nom(r.v) AS cle, r.ord
        FROM jsonb_array_elements(v_lignes) x
        CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(x->'references', '[]'::jsonb)) WITH ORDINALITY AS r(v, ord)) y
  WHERE y.cle <> ''
  ORDER BY y.passage_id, y.cle, y.ord;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;

  -- les questions écrites sont rendues (id, passage, rang) : l'edge y attache leurs vecteurs (rag_question_vecteurs_ecrire)
  WITH ecrites AS (
    INSERT INTO majordhome.rag_passage_questions (passage_id, generation, ordre, texte)
    SELECT (x->>'passage_id')::uuid, p_generation, q.ord::smallint, btrim(q.v)
    FROM jsonb_array_elements(v_lignes) x
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(x->'questions', '[]'::jsonb)) WITH ORDINALITY AS q(v, ord)
    RETURNING id, passage_id, ordre
  )
  SELECT count(*)::int,
         COALESCE(jsonb_agg(jsonb_build_object('id', e.id, 'passage_id', e.passage_id, 'ordre', e.ordre)
                            ORDER BY e.passage_id, e.ordre), '[]'::jsonb)
    INTO v_n, v_questions_ecrites
    FROM ecrites e;
  v_total := v_total + v_n;

  -- marquage : chaque passage cité est traité dans ce tour (reprise, garde de progrès de rag_enrichissement_rendre)
  INSERT INTO majordhome.rag_passage_enrichis (passage_id, document_id, generation, jeton, enrichi_le)
  SELECT (x->>'passage_id')::uuid, p_document_id, p_generation, p_jeton, now()
  FROM jsonb_array_elements(v_lignes) x
  ON CONFLICT (passage_id) DO UPDATE
    SET document_id = EXCLUDED.document_id, generation = EXCLUDED.generation, jeton = EXCLUDED.jeton,
        enrichi_le = EXCLUDED.enrichi_le;

  -- noms inconnus lus dans le lot → propositions (même écrivain que l'identification ; une alarme sans carte y est
  -- ignorée et comptée)
  v_prop := majordhome.ref_propositions_noter(p_document_id, v_noms);

  RETURN jsonb_build_object('lignes', v_total,
                            'propositions', COALESCE((v_prop->>'propositions')::int, 0),
                            'alarmes_sans_carte', COALESCE((v_prop->>'alarmes_sans_carte')::int, 0),
                            'questions', v_questions_ecrites);
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_ecrire_lot(uuid, uuid, int, jsonb, jsonb) IS 'Étiquetage tranche 3 : écrit les accroches d''un lot de passages (5 au plus : concepts, 30 références, 4 questions de 3 à 120 caractères par passage) sous bail d''enrichissement, en REMPLAÇANT celles des passages cités, marque chaque passage cité (rag_passage_enrichis, sous ce jeton), puis note les noms inconnus en propositions (ref_propositions_noter ; nature obligatoire, dans la contrainte de ref_propositions). Refus nommés sans rien écrire : jeton_invalide, bail_expire, generation_changee, passage_etranger (autre document, autre génération, niveau 0), concept_inconnu, ligne_invalide, parametres_invalides, document_introuvable. Rend { lignes, propositions, alarmes_sans_carte, questions: [{ id, passage_id, ordre }] } (questions écrites, pour leurs vecteurs). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_ecrire_lot(uuid, uuid, int, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_ecrire_lot(uuid, uuid, int, jsonb, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Terminer : faite | echec (reprise dans 24 h) ; version de la règle posée ; jeton et bail retirés
-- ---------------------------------------------------------------------------------------------------------------
-- p_raison n'est pas stockée (aucune colonne, choix accepté) : l'edge la journalise dans rag_ingestion_runs.
CREATE OR REPLACE FUNCTION public.rag_enrichissement_terminer(p_document_id uuid, p_jeton uuid, p_issue text, p_raison text, p_version int)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
BEGIN
  IF (p_issue IN ('faite', 'echec') AND p_version IS NOT NULL AND p_version >= 1) IS NOT TRUE THEN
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

  UPDATE majordhome.rag_documents d
  SET enrichissement = p_issue,
      enrichissement_version = p_version,
      enrichissement_jeton = NULL,
      enrichissement_bail_jusqua = NULL,
      enrichissement_essais = CASE WHEN p_issue = 'faite' THEN 0 ELSE d.enrichissement_essais END,
      enrichissement_reprendre_apres = CASE WHEN p_issue = 'echec' THEN now() + interval '24 hours' END
  WHERE d.id = p_document_id;
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_terminer(uuid, uuid, text, text, int) IS 'Étiquetage tranche 3 : clôt l''enrichissement d''un document pris sous ce jeton : faite (essais 0) ou echec (repris après 24 h s''il a moins de 6 essais) ; pose enrichissement_version. p_raison non stockée. Refus : parametres_invalides, jeton_invalide, bail_expire, document_introuvable. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_terminer(uuid, uuid, text, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_terminer(uuid, uuid, text, text, int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Rendre un document pris sous ce jeton
-- ---------------------------------------------------------------------------------------------------------------
--   p_compte = false (budget de temps épuisé, rien de raté) : SI au moins un lot a été écrit sous ce jeton (garde de
--     progrès : une ligne de rag_passage_enrichis porte ce jeton), l'essai est rendu (essais − 1, jamais sous 1 : la
--     prise suivante reste une REPRISE, qui saute les passages déjà traités — sous 1 elle redeviendrait une première
--     prise et relirait tout, sans fin pour un document trop long pour un passage) et le bail est libéré tout de suite
--     (a_faire, jeton et bail retirés). Sans aucun lot écrit sous ce jeton, rien ne change : l'essai reste compté et le
--     bail court à son terme (un document qui n'avance jamais finit en échec par le plafond de 3 essais de la prise) ;
--   p_compte = true (panne passagère, réponse illisible) : l'essai reste compté, le bail court jusqu'à son terme (rien
--     n'est écrit : l'appel ne fait que le dire).
-- Sans effet sous un autre jeton ou un bail expiré. p_compte nul : parametres_invalides.
CREATE OR REPLACE FUNCTION public.rag_enrichissement_rendre(p_document_id uuid, p_jeton uuid, p_compte boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  IF p_compte IS NULL THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF p_compte THEN
    RETURN;
  END IF;
  UPDATE majordhome.rag_documents d
  SET enrichissement = 'a_faire',
      enrichissement_essais = GREATEST(d.enrichissement_essais - 1, 1),
      enrichissement_jeton = NULL,
      enrichissement_bail_jusqua = NULL
  WHERE d.id = p_document_id
    AND d.enrichissement = 'en_cours'
    AND p_jeton IS NOT NULL AND d.enrichissement_jeton = p_jeton
    AND d.enrichissement_bail_jusqua > now()
    AND EXISTS (SELECT 1 FROM majordhome.rag_passage_enrichis e WHERE e.document_id = p_document_id AND e.jeton = p_jeton);
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_rendre(uuid, uuid, boolean) IS 'Étiquetage tranche 3 : rend un document pris sous ce jeton. p_compte = false (budget épuisé) : si au moins un lot a été écrit sous ce jeton (rag_passage_enrichis), essai rendu (jamais sous 1, la prise suivante reste une reprise), bail libéré, a_faire ; sans lot écrit, rien ne change (essai compté, le plafond de 3 joue). p_compte = true (panne, réponse illisible) : essai compté, bail gardé jusqu''à son terme. Sans effet sous un autre jeton ou un bail expiré. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_rendre(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_rendre(uuid, uuid, boolean) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Relancer (après un chargement de la référence, sur décision) : faite / echec → a_faire, essais 0
-- ---------------------------------------------------------------------------------------------------------------
-- p_marque (facultative), écrite comme on l'écrit (« Edilkamin », « La Nordica ») : sa clé ref_cle_nom est comparée à la
-- marque du document (ref_cle_nom aussi) et, espaces remplacées par « _ », à la clé de la cible marque posée (« edilkamin »,
-- « la_nordica »). Une marque donnée dont la clé est vide ne relance rien. Rend le nombre de documents remis en file.
CREATE OR REPLACE FUNCTION public.rag_enrichissement_relancer(p_limite int DEFAULT 200, p_marque text DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_marque text := NULLIF(btrim(COALESCE(p_marque, '')), '');
  v_cle text := majordhome.ref_cle_nom(p_marque);
  v_n int;
BEGIN
  WITH choisis AS (
    SELECT d.id FROM majordhome.rag_documents d
    WHERE d.couche = 'commune' AND d.enrichissement IN ('faite', 'echec')
      AND (v_marque IS NULL
           OR (v_cle <> '' AND (majordhome.ref_cle_nom(d.marque) = v_cle
                                OR EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c
                                           WHERE c.document_id = d.id AND c.nature = 'marque' AND c.statut = 'posee'
                                             AND c.cible = replace(v_cle, ' ', '_')))))
    ORDER BY d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 200), 5000))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE majordhome.rag_documents d
  SET enrichissement = 'a_faire', enrichissement_essais = 0, enrichissement_jeton = NULL,
      enrichissement_bail_jusqua = NULL, enrichissement_reprendre_apres = NULL
  FROM choisis c
  WHERE d.id = c.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
COMMENT ON FUNCTION public.rag_enrichissement_relancer(int, text) IS 'Étiquetage tranche 3 : remet à faire (essais 0) des documents communs enrichis ou en échec, les plus anciens d''abord, de cette marque si elle est donnée (clé ref_cle_nom de p_marque comparée à la marque du document et, espaces en « _ », à la cible marque posée). Rend le nombre remis en file. service_role seul (action enrichir_relancer de l''edge).';
REVOKE EXECUTE ON FUNCTION public.rag_enrichissement_relancer(int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_enrichissement_relancer(int, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Accroches des appareils d'une question (au jeton de la personne)
-- ---------------------------------------------------------------------------------------------------------------
-- Gardes de rag_cibles_question (20261209_1) : utilisateur connu, membre actif de p_org_id ; nommer un client exige le
-- droit de voir les clients. Appareils : la fiche p_equipment_model_id de p_org_id et les appareils du client p_client_id
-- de p_org_id (fiche de p_org_id si rattachée, sinon texte marque + modèle ; série lue par serie_numerique), résolus
-- vers la référence et leurs cibles par rag_cibles_appareil (réunion pour un client). Rend :
--   { alarmes: [{ cle, electronique, code_cle, alias[] }]  alarmes ACTIVES des cartes de ces appareils,
--     concepts: [{ cle, mots[] }]                          concepts des métiers de leurs modèles et familles, héritage
--                                                         compris (ref_metier_heritages, parcouru en UNION),
--     composants: [{ cle, alias[] }] }                     composants de ces appareils.
-- Aucun identifiant d'appareil, aucun numéro de série, rien d'un client n'est rendu.
CREATE OR REPLACE FUNCTION public.rag_accroches_appareils(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_resultat jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NOT NULL AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  WITH RECURSIVE appareils AS (
    SELECT m.ref_modele AS ref, NULL::bigint AS serie
    FROM majordhome.equipment_models m
    WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
    UNION ALL
    SELECT COALESCE(fm.ref_modele, majordhome.ref_modele_de_texte(e.brand, e.model)), majordhome.serie_numerique(e.serial_number)
    FROM majordhome.clients c
    JOIN majordhome.equipments e ON e.project_id = c.project_id
    LEFT JOIN majordhome.equipment_models fm ON fm.id = e.equipment_model_id AND fm.org_id = p_org_id
    WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
  ), refs AS (
    SELECT DISTINCT a.ref, a.serie FROM appareils a WHERE a.ref IS NOT NULL
  ), cibles AS (
    SELECT DISTINCT x.nature, x.cible FROM refs r CROSS JOIN LATERAL majordhome.rag_cibles_appareil(r.ref, r.serie) x
  ), chaine(metier) AS (
    SELECT mo.metier FROM majordhome.ref_modeles mo
    JOIN cibles k ON k.nature IN ('modele', 'famille') AND k.cible = mo.cle
    UNION
    SELECT h.herite_de FROM chaine ch JOIN majordhome.ref_metier_heritages h ON h.metier = ch.metier
  )
  SELECT jsonb_build_object(
    'alarmes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'cle', a.cle, 'electronique', a.electronique, 'code_cle', a.code_cle,
               'alias', COALESCE((SELECT jsonb_agg(al.texte ORDER BY al.texte_cle, al.texte) FROM majordhome.ref_alias al
                                  WHERE al.nature = 'alarme' AND al.cible = a.cle), '[]'::jsonb))
             ORDER BY a.electronique, a.code_cle, a.cle)
      FROM majordhome.ref_alarmes a
      WHERE a.actif AND a.electronique IN (SELECT k.cible FROM cibles k WHERE k.nature = 'electronique')), '[]'::jsonb),
    'concepts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('cle', c.cle, 'mots', to_jsonb(c.mots)) ORDER BY c.cle)
      FROM majordhome.ref_concepts c
      WHERE c.metier IN (SELECT ch.metier FROM chaine ch)), '[]'::jsonb),
    'composants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'cle', k.cle,
               'alias', COALESCE((SELECT jsonb_agg(al.texte ORDER BY al.texte_cle, al.texte) FROM majordhome.ref_alias al
                                  WHERE al.nature = 'composant' AND al.cible = k.cle), '[]'::jsonb))
             ORDER BY k.cle)
      FROM majordhome.ref_composants k
      WHERE k.cle IN (SELECT ci.cible FROM cibles ci WHERE ci.nature = 'composant')), '[]'::jsonb))
  INTO v_resultat;

  RETURN v_resultat;
END;
$$;
COMMENT ON FUNCTION public.rag_accroches_appareils(uuid, uuid, uuid) IS 'Étiquetage tranche 3 : accroches des appareils d''une question (fiche modèle ou appareils d''un client de p_org_id) : alarmes actives de leurs cartes (avec alias), concepts de leurs métiers héritage compris (avec mots), composants (avec alias). Gardes de rag_cibles_question (membre actif ; droit de voir les clients pour un client), 42501 sinon. Lue par l''edge documents-repondre au jeton de la personne.';
REVOKE EXECUTE ON FUNCTION public.rag_accroches_appareils(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_accroches_appareils(uuid, uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 10. Cron : commande de 20261207_3 § 5 reprise à l'identique, plus le réveil pour l'enrichissement
--     Vérifier : SELECT jobname, schedule, command FROM cron.job WHERE jobname = 'documents-ingestion';
-- ---------------------------------------------------------------------------------------------------------------
DO $$ BEGIN
  PERFORM cron.unschedule('documents-ingestion');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule('documents-ingestion', '* * * * *', $$
    SELECT net.http_post(
      url := 'https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/documents-ingestion',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret' LIMIT 1)),
      body := '{"action":"traiter"}'::jsonb, timeout_milliseconds := 140000)
    WHERE EXISTS (SELECT 1 FROM majordhome.rag_documents d
                  WHERE d.couche = 'commune' AND d.priorite >= 1
                    AND (d.reprendre_apres IS NULL OR d.reprendre_apres <= now())
                    AND (d.statut = 'en_attente'
                         OR (d.statut = 'en_cours' AND COALESCE(d.bail_jusqu_a, '-infinity'::timestamptz) <= now())
                         OR (d.statut = 'echec' AND d.essais < 3 AND COALESCE(d.termine_at, '-infinity'::timestamptz) < now() - interval '24 hours')))
       OR EXISTS (SELECT 1 FROM majordhome.rag_copies_a_purger)
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed WHERE ed.document_type = 'a_classer')
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed
                  WHERE ed.created_at > now() - interval '2 days'
                    AND (lower(ed.storage_path) LIKE '%.pdf' OR ed.mime_type = 'application/pdf')
                    AND ed.scope IS DISTINCT FROM 'appareil'
                    AND ed.document_type <> 'a_classer'
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id))
       OR majordhome.rag_identification_a_reveiller()
       OR majordhome.rag_enrichissement_a_reveiller();
$$);
