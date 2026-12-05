-- 20261210_2_rag_questions_maillage.sql
-- Étiquetage des documents, tranche 3, tâche 3 : vecteurs des questions types, branche des questions dans
-- rag_rechercher, passages maillés.
--   • majordhome.rag_question_vecteurs (question_id, modele, dimension, embedding) : même forme que rag_vecteurs
--     (20261201_2), une ligne par question type ET par modèle, index HNSW partiel du modèle de départ. Supprimée avec sa
--     question (ON DELETE CASCADE) : la purge des accroches à la première prise d'un tour (20261210_1) emporte les
--     vecteurs. RLS activée, lecture par jointure question → passage sous rag_peut_lire de la couche du passage ;
--     SELECT pour service_role seulement (comme rag_vecteurs : un utilisateur ne lit jamais un vecteur, il passe par
--     les fonctions de recherche).
--   • public.rag_question_vecteurs_ecrire(document, jeton, modèle, dimension, lignes) : SEUL écrivain, sous le jeton
--     d'enrichissement (verrou du document, jeton, bail ; une question d'un autre document, d'une génération inactive
--     ou d'un passage de niveau 0 → passage_etranger). Remplace par (question, modèle). service_role seul.
--   • majordhome.rag_similarites(passages, vecteur, modèle) : proximité d'un vecteur avec des passages (meilleure des
--     proximités du passage et de ses questions types), seulement pour les passages de génération active que
--     l'utilisateur connecté peut lire (rag_peut_lire). SECURITY DEFINER parce que authenticated ne lit pas les
--     vecteurs ; ne rend qu'un nombre par passage lisible, jamais un vecteur. Lue par rag_passages_mailles.
--   • public.rag_rechercher : recréée à partir de sa définition de 20261209_2, à UN changement près : la branche
--     vecteurs cherche aussi les vecteurs des questions types du modèle nommé (rag_question_vecteurs →
--     rag_passage_questions → passage de la génération active) ; pour un passage, la meilleure des deux proximités
--     l'emporte (à égalité, celle du passage), et la provenance est « question_type » quand c'est une question qui
--     l'emporte (« intersection » reste prioritaire : le bonus d'intersection ne change pas). Réserve, seuil,
--     signature, droits, SET et filtres inchangés. Sans aucune question type, elle rend exactement ce que rendait
--     20261209_2 (assertion (d)).
--   • public.rag_passages_mailles(org, alarmes, concepts, documents, vecteur, modèle, par alarme, total) : SECURITY
--     INVOKER, au jeton de la personne (la RLS des passages et des cibles décide), bornée à p_org_id (couche commune
--     ou org_id = p_org_id) ; vide sans utilisateur ou si p_org_id n'est pas une entreprise de Majord'home dont il est
--     membre actif (majordhome.rag_membre_actif_majordhome). Passages de génération active qui portent une alarme
--     POSÉE demandée (tous documents confondus, au plus p_par_alarme par alarme), puis ceux qui portent un concept
--     demandé dans p_document_ids ; triés par proximité avec p_vecteur (sans vecteur : par ordre du passage), au plus
--     p_total ; accroche = la clé qui l'a fait venir, accroche_nature = 'alarme' | 'concept'. Présélections et
--     troncatures écrites en tête de la fonction (§ 5.2). En fin de ligne, les champs de source que rag_rechercher rend
--     pour un passage (couche, titre, document_type, bucket, storage_path), lus par majordhome.rag_sources_passages.
--   • majordhome.rag_sources_passages(org, passages) : ces champs de source, calculés EXACTEMENT comme rag_rechercher
--     (couche commune : compartiment documents-communs et chemin de sa copie ; autres couches : compartiment et chemin
--     d'origine), seulement pour les passages de génération active que l'utilisateur lit (rag_peut_lire) et bornés à
--     p_org_id (couche commune ou org_id = p_org_id), membre actif de cette entreprise de Majord'home. SECURITY
--     DEFINER comme rag_rechercher : authenticated ne lit ni source_bucket ni source_path (droits par colonne de
--     rag_documents). 30 passages au plus (p_total de rag_passages_mailles).
-- Spec : docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md § 5.5, 5.6.
-- Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md (tâche 3).
--
-- pgvector est absent du harnais local : cette migration s'essaie en production dans une transaction annulée, AVEC
-- 20261210_1 dans la même requête (sur le oui d'Eric ; 20261209_1, _2 et _3 doivent être en production avant) :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_passage_questions supabase/migrations/20261210_1_rag_enrichissement.sql supabase/migrations/20261210_2_rag_questions_maillage.sql scripts/documents/assert-rag-maillage.sql
-- Appliquée sur le oui d'Eric, après 20261210_1, et après essai annulé.
--
-- RETOUR ARRIÈRE (une seule transaction, avant celui de 20261210_1) :
--   1. Rejouer telle quelle la définition de public.rag_rechercher de 20261209_2_rag_rechercher_par_cibles.sql
--      (du « CREATE OR REPLACE FUNCTION public.rag_rechercher » au « GRANT EXECUTE … TO authenticated, service_role; »
--      inclus : définition, COMMENT, REVOKE, GRANT) — elle ne lit plus rag_question_vecteurs.
--   2. Puis :
--   DROP FUNCTION IF EXISTS public.rag_passages_mailles(uuid, text[], text[], uuid[], public.vector, text, int, int);
--   DROP FUNCTION IF EXISTS majordhome.rag_sources_passages(uuid, uuid[]);
--   DROP FUNCTION IF EXISTS majordhome.rag_membre_actif_majordhome(uuid);
--   DROP FUNCTION IF EXISTS majordhome.rag_similarites(uuid[], public.vector, text);
--   DROP FUNCTION IF EXISTS public.rag_question_vecteurs_ecrire(uuid, uuid, text, int, jsonb);
--   DROP TABLE IF EXISTS majordhome.rag_question_vecteurs;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Vecteurs des questions types
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_question_vecteurs (
  question_id uuid NOT NULL REFERENCES majordhome.rag_passage_questions(id) ON DELETE CASCADE,
  modele text NOT NULL CHECK (char_length(modele) BETWEEN 3 AND 120),
  dimension int NOT NULL CHECK (dimension BETWEEN 1 AND 4000),
  embedding public.vector NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, modele),
  CONSTRAINT rag_question_vecteurs_dimension CHECK (public.vector_dims(embedding) = dimension)
);
COMMENT ON TABLE majordhome.rag_question_vecteurs IS 'Étiquetage tranche 3 : vecteur d''une question type (rag_passage_questions) pour UN modèle, même forme que rag_vecteurs ; un index HNSW partiel par modèle. Cherché par la branche vecteurs de rag_rechercher (la meilleure proximité du passage ou de ses questions l''emporte). Écriture : public.rag_question_vecteurs_ecrire (service_role, sous le jeton d''enrichissement) seulement. Supprimé avec sa question.';

-- Index du modèle de départ (mêmes valeurs que rag_vecteurs_openai_3_small_idx : m = 16, ef_construction = 64).
CREATE INDEX IF NOT EXISTS rag_question_vecteurs_openai_3_small_idx ON majordhome.rag_question_vecteurs
  USING hnsw ((embedding::public.vector(1536)) public.vector_cosine_ops) WITH (m = 16, ef_construction = 64)
  WHERE modele = 'openai/text-embedding-3-small';

ALTER TABLE majordhome.rag_question_vecteurs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_question_vecteurs_select ON majordhome.rag_question_vecteurs;
CREATE POLICY rag_question_vecteurs_select ON majordhome.rag_question_vecteurs FOR SELECT
  USING (EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q
                 JOIN majordhome.rag_passages p ON p.id = q.passage_id
                 WHERE q.id = rag_question_vecteurs.question_id
                   AND (majordhome.rag_peut_lire(p.couche, p.org_id, p.created_by)) IS TRUE));
REVOKE ALL ON majordhome.rag_question_vecteurs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_question_vecteurs TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Écriture des vecteurs des questions (service_role), sous le jeton d'enrichissement.
--    p_lignes = [{ question_id, embedding: [..] }], 100 au plus, chaque vecteur de p_dimension composantes.
--    Refus nommés, rien n'est écrit : parametres_invalides, document_introuvable, jeton_invalide (jeton faux, nul, ou
--    document pas en_cours), bail_expire, ligne_invalide (élément qui n'est pas un objet, identifiant invalide, question
--    citée deux fois, vecteur qui n'est pas un tableau de nombres de p_dimension composantes), passage_etranger
--    (question d'un autre document, ou d'un passage d'une génération inactive ou de niveau 0 : la génération est jugée
--    sur la génération active du document, verrouillé). Rend le nombre de vecteurs écrits ; remplace par
--    (question, modèle). Ne prolonge pas le bail (comme rag_enrichissement_ecrire_lot).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_question_vecteurs_ecrire(p_document_id uuid, p_jeton uuid, p_modele text,
                                                               p_dimension int, p_lignes jsonb)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_lignes jsonb := COALESCE(p_lignes, '[]'::jsonb);
  v_n int;
BEGIN
  IF (jsonb_typeof(v_lignes) = 'array' AND jsonb_array_length(v_lignes) <= 100
      AND char_length(COALESCE(p_modele, '')) BETWEEN 3 AND 120 AND p_dimension BETWEEN 1 AND 4000) IS NOT TRUE THEN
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

  -- forme de chaque ligne (garde en positif : une ligne dont la forme n'est pas prouvée bonne est refusée)
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_lignes) x
             WHERE (jsonb_typeof(x) = 'object'
                    AND COALESCE(x->>'question_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    AND jsonb_typeof(x->'embedding') = 'array'
                    AND jsonb_array_length(x->'embedding') = p_dimension
                    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(x->'embedding') e WHERE jsonb_typeof(e) <> 'number'))
                   IS NOT TRUE) THEN
    RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
  END IF;
  -- une question citée deux fois : on ne sait pas lequel des deux vecteurs garder
  IF (SELECT count(*) = count(DISTINCT lower(x->>'question_id')) FROM jsonb_array_elements(v_lignes) x) IS NOT TRUE THEN
    RAISE EXCEPTION 'ligne_invalide' USING ERRCODE = '22023';
  END IF;
  -- chaque question appartient à un passage (niveau 1) de la génération ACTIVE de ce document
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_lignes) x
             WHERE NOT EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q
                               JOIN majordhome.rag_passages p ON p.id = q.passage_id
                               WHERE q.id = (x->>'question_id')::uuid AND p.document_id = p_document_id
                                 AND p.generation = v_doc.generation_active AND p.niveau = 1)) THEN
    RAISE EXCEPTION 'passage_etranger' USING ERRCODE = '22023';
  END IF;

  INSERT INTO majordhome.rag_question_vecteurs (question_id, modele, dimension, embedding)
  SELECT (x->>'question_id')::uuid, p_modele, p_dimension, (x->'embedding')::text::public.vector
  FROM jsonb_array_elements(v_lignes) x
  ON CONFLICT (question_id, modele) DO UPDATE
    SET embedding = EXCLUDED.embedding, dimension = EXCLUDED.dimension, created_at = now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
COMMENT ON FUNCTION public.rag_question_vecteurs_ecrire(uuid, uuid, text, int, jsonb) IS 'Étiquetage tranche 3 : écrit les vecteurs des questions types d''un document pris sous le jeton d''enrichissement (100 au plus, remplacés par question et modèle). Refus nommés sans rien écrire : parametres_invalides, document_introuvable, jeton_invalide, bail_expire, ligne_invalide, passage_etranger (autre document, génération inactive, niveau 0). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_question_vecteurs_ecrire(uuid, uuid, text, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_question_vecteurs_ecrire(uuid, uuid, text, int, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Proximité d'un vecteur avec des passages lisibles (interne au maillage).
--    authenticated ne lit pas les vecteurs (rag_vecteurs, rag_question_vecteurs : service_role seul) ; cette fonction
--    ne rend qu'un nombre par passage, et seulement pour les passages de génération active que l'utilisateur
--    connecté peut lire (rag_peut_lire : rien sans auth.uid()). Proximité = la meilleure de celle du passage et de
--    celles de ses questions types, pour le modèle nommé et la dimension du vecteur. Distance exacte : l'ensemble est
--    petit : PLAFOND de 2 000 passages, les premiers de la liste dans son ordre (au-delà : ignorés, sans proximité).
--    Un passage sans vecteur du modèle n'est pas rendu. rag_passages_mailles lui envoie au plus 2 000 candidats.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_similarites(p_passage_ids uuid[], p_vecteur public.vector, p_modele text)
RETURNS TABLE (passage_id uuid, similarite double precision)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT p.id, max(1 - x.dist)::double precision
  FROM majordhome.rag_passages p
  JOIN majordhome.rag_documents d ON d.id = p.document_id AND d.generation_active = p.generation
  CROSS JOIN LATERAL (
    SELECT (rv.embedding <=> p_vecteur) AS dist
    FROM majordhome.rag_vecteurs rv
    WHERE rv.passage_id = p.id AND rv.modele = p_modele AND rv.dimension = public.vector_dims(p_vecteur)
    UNION ALL
    SELECT (qv.embedding <=> p_vecteur)
    FROM majordhome.rag_passage_questions q
    JOIN majordhome.rag_question_vecteurs qv ON qv.question_id = q.id
    WHERE q.passage_id = p.id AND qv.modele = p_modele AND qv.dimension = public.vector_dims(p_vecteur)
  ) x
  WHERE p_vecteur IS NOT NULL AND p_modele IS NOT NULL
    AND p.id = ANY ((COALESCE(p_passage_ids, ARRAY[]::uuid[]))[1:2000])
    AND (majordhome.rag_peut_lire(p.couche, p.org_id, p.created_by)) IS TRUE
  GROUP BY p.id;
$$;
COMMENT ON FUNCTION majordhome.rag_similarites(uuid[], public.vector, text) IS 'Étiquetage tranche 3 : proximité (1 − distance cosinus) d''un vecteur avec des passages de génération active LISIBLES par l''utilisateur connecté (rag_peut_lire), meilleure de celle du passage et de ses questions types pour le modèle nommé ; jamais un vecteur rendu. Lue par public.rag_passages_mailles (SECURITY INVOKER).';
REVOKE EXECUTE ON FUNCTION majordhome.rag_similarites(uuid[], public.vector, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.rag_similarites(uuid[], public.vector, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Recherche hybride, recréée à partir de 20261209_2 : seule la branche vecteurs change (questions types).
--    En-tête de 20261209_2 repris tel quel, plus la dernière ligne.
-- ---------------------------------------------------------------------------------------------------------------
-- Recherche hybride. Appelée AU JETON DE L'UTILISATEUR par les edges documents-rechercher et documents-repondre.
--    Accès : auth.uid() doit être membre actif de p_org_id (sinon refus) ; les couches rendues sont celles demandées
--    ET permises (rag_peut_lire) — jamais un paramètre d'accès. Seule la génération active de chaque document et les
--    vecteurs du modèle nommé sont lus.
--    p_vecteur NULL (service de vecteurs en panne) : recherche par mots seule.
--    `similarite` est NULL pour un passage trouvé par les mots seuls (v15 y rendait le rang plein texte) : l'appelant
--    ne filtre ni ne trie sur elle, seulement sur `score`.
--    Le seuil de similarité s'applique APRÈS la réserve des plus proches voisins (v15 le posait avant) : même
--    résultat, et l'index n'est jamais poussé à balayer loin quand peu de passages dépassent le seuil.
--    Filtres : p_equipment_model_id (documents rattachés à ce modèle ou à sa marque PAR LES LIGNES DE p_org_id) ;
--    p_client_id (documents de son dossier et de ses appareils). Avec un filtre, le tri vectoriel est exact (sans
--    index) : l'ensemble est petit, et un index approché perdrait des voisins derrière le filtre.
--    Cibles (20261209_1) : avec un filtre, s'y ajoutent les documents communs dont une cible posée répond à la fiche
--    modèle ou aux appareils du client ; un premier passage vide est rejoué une fois avec les cibles à valider.
--    Questions types (20261210_2) : la branche vecteurs cherche aussi les vecteurs des questions types du modèle nommé ;
--    pour un passage, la meilleure proximité l'emporte, provenance « question_type » quand c'est une question.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_rechercher(
  p_org_id uuid,
  p_modele text,
  p_vecteur public.vector,
  p_requete_mots text,
  p_nombre int DEFAULT 8,
  p_couches text[] DEFAULT ARRAY['commune', 'entreprise', 'dossier'],
  p_client_id uuid DEFAULT NULL,
  p_equipment_model_id uuid DEFAULT NULL,
  p_poids_commune double precision DEFAULT 1.0,
  p_seuil double precision DEFAULT 0.35)
RETURNS TABLE (
  passage_id uuid, document_id uuid, couche text, titre text, document_type text, page_debut int, page_fin int,
  titre_section text, contenu text, similarite double precision, score double precision, provenance text,
  bucket text, storage_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  k_rrf CONSTANT int := 60;
  bonus_intersection CONSTANT double precision := 1.5;
  v_uid uuid := auth.uid();
  v_nombre int := LEAST(GREATEST(COALESCE(p_nombre, 8), 1), 20);
  v_reserve int;
  v_poids double precision := LEAST(GREATEST(COALESCE(p_poids_commune, 1.0), 0.1), 1.0);
  v_seuil double precision := COALESCE(p_seuil, 0.35);
  v_commune boolean;
  v_entreprise boolean;
  v_dossier boolean;
  v_personnel boolean;
  v_filtre boolean := (p_client_id IS NOT NULL OR p_equipment_model_id IS NOT NULL);
  v_docs uuid[] := ARRAY[]::uuid[];
  v_ajout uuid[];
  v_requete text;
  v_mots tsquery;
  v_avec_mots boolean;
  v_avec_vecteur boolean := (p_vecteur IS NOT NULL);
  v_dim int;
  v_distance text;
  -- Conditions d'accès et de filtre, reprises telles quelles dans chaque étape (paramètres $3 à $10).
  v_acces CONSTANT text := $a$(   ($4 AND p.couche = 'commune')
          OR ($5 AND p.couche = 'entreprise' AND p.org_id = $3)
          OR ($6 AND p.couche = 'dossier' AND p.org_id = $3)
          OR ($7 AND p.couche = 'personnel' AND p.org_id = $3 AND p.created_by = $8))
         AND (NOT $9 OR p.document_id = ANY ($10))$a$;
BEGIN
  -- Garde en positif : un appelant sans utilisateur ou hors de l'org est refusé.
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  -- Nommer un client, c'est lire son dossier ET la liste de ses appareils (leurs documents communs) : il faut le
  -- droit de voir les clients, même si la couche « dossier » n'est pas demandée.
  IF p_client_id IS NOT NULL AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  v_reserve := GREATEST(v_nombre * 4, 8);
  v_commune := ('commune' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('commune', NULL, NULL)) IS TRUE;
  v_entreprise := ('entreprise' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('entreprise', p_org_id, NULL)) IS TRUE;
  v_dossier := ('dossier' = ANY (p_couches)) IS TRUE AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS TRUE;
  v_personnel := ('personnel' = ANY (p_couches)) IS TRUE;

  -- Filtres : documents permis, calculés à partir des lignes de p_org_id seulement.
  IF v_filtre THEN
    -- « Quels documents s'appliquent à un équipement » n'a qu'une définition : la vue
    -- public.majordhome_equipment_model_documents (relevés du modèle, dépôts par marque + modèle, par marque, par
    -- appareil). On passe par elle, puis par rag_sources, toujours pour les lignes de p_org_id.
    SELECT COALESCE(array_agg(DISTINCT x.id), ARRAY[]::uuid[]) INTO v_docs
    FROM (
      -- modèle : par les équipements de l'org rattachés à ce modèle
      SELECT s.rag_document_id AS id
      FROM majordhome.equipments e
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND e.equipment_model_id = p_equipment_model_id
        -- les documents propres à UN appareil (plaque, facture d'un client) ne sont pas des documents du modèle
        AND vd.scope IS DISTINCT FROM 'appareil'
        AND EXISTS (SELECT 1 FROM majordhome.equipment_models m WHERE m.id = p_equipment_model_id AND m.org_id = p_org_id)
      UNION ALL
      -- modèle : directement (un modèle sans équipement), documents relevés du modèle et documents de sa marque
      SELECT s.rag_document_id
      FROM majordhome.equipment_models m
      JOIN majordhome.equipment_documents ed
        ON ed.org_id = p_org_id
       AND (ed.equipment_model_id = m.id OR (ed.scope = 'marque' AND ed.brand_key IS NOT NULL AND ed.brand_key = m.brand_key))
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
      UNION ALL
      -- client : son dossier
      SELECT d.id
      FROM majordhome.rag_documents d
      JOIN majordhome.clients c ON c.id = d.client_id AND c.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND d.client_id = p_client_id AND d.org_id = p_org_id
      UNION ALL
      -- client : les documents de ses appareils
      SELECT s.rag_document_id
      FROM majordhome.clients c
      JOIN majordhome.equipments e ON e.project_id = c.project_id
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
      UNION ALL
      -- cibles : documents communs dont une cible posée répond à la fiche modèle ou aux appareils du client (20261209_1,
      -- lectures bornées à p_org_id)
      SELECT unnest(majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['posee']))
    ) x;
  END IF;

  v_mots := CASE WHEN length(btrim(COALESCE(p_requete_mots, ''))) > 2
                 THEN websearch_to_tsquery('majordhome.rag_fr'::regconfig, p_requete_mots) ELSE NULL END;
  v_avec_mots := v_mots IS NOT NULL AND numnode(v_mots) > 0;

  IF v_avec_vecteur THEN
    v_dim := public.vector_dims(p_vecteur);
    -- Sans filtre : expression de l'index partiel du modèle (voisins approchés, balayage itératif derrière les
    -- conditions d'accès). Avec filtre : distance exacte sur le petit ensemble permis.
    v_distance := CASE WHEN v_filtre THEN '(v.embedding <=> $1)'
                       ELSE format('((v.embedding::public.vector(%s)) <=> ($1::public.vector(%s)))', v_dim, v_dim) END;
    PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
  ELSE
    v_distance := 'NULL::double precision';
  END IF;

  -- Les conditions d'accès sont écrites DANS chaque étape (comme Arpet), pas dans une étape commune : une étape
  -- commune serait calculée en entier (tous les passages permis) et l'index des vecteurs ne servirait plus.
  v_requete := format($q$
    WITH
    -- ÉTAPE 1 : recherche vectorielle (réserve × 4)
    -- Le tri et la limite sont faits d'abord, seuls (c'est la forme que l'index sait servir) ; le rang est numéroté
    -- ensuite, ce qui remet aussi en ordre exact les voisins rendus par le balayage itératif « relaxed_order ».
    -- Questions types (20261210_2) : les vecteurs des questions d'un passage sont cherchés de la même façon (même
    -- expression de distance, alias v, index partiel du modèle sur rag_question_vecteurs, même réserve) ; pour un
    -- passage, la plus petite distance l'emporte (à égalité, celle du passage), puis la réserve est reprise sur
    -- l'ensemble. par_question dit si c'est une question qui l'a emporté.
    par_vecteur AS (
      SELECT t.id, (1 - t.dist)::double precision AS sim, t.par_question,
             ROW_NUMBER() OVER (ORDER BY t.dist, t.id) AS rn
      FROM (
        SELECT u.id, u.dist, u.par_question
        FROM (
          SELECT DISTINCT ON (c.id) c.id, c.dist, c.par_question
          FROM (
            (SELECT p.id, %1$s AS dist, false AS par_question
             FROM majordhome.rag_vecteurs v
             JOIN majordhome.rag_passages p ON p.id = v.passage_id
             JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
             WHERE $11 AND v.modele = %2$L AND v.dimension = %4$s AND p.niveau = 1 AND %3$s
             ORDER BY %1$s
             LIMIT $13)
            UNION ALL
            (SELECT p.id, %1$s AS dist, true AS par_question
             FROM majordhome.rag_question_vecteurs v
             JOIN majordhome.rag_passage_questions q ON q.id = v.question_id
             JOIN majordhome.rag_passages p ON p.id = q.passage_id
             JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
             WHERE $11 AND v.modele = %2$L AND v.dimension = %4$s AND p.niveau = 1 AND %3$s
             ORDER BY %1$s
             LIMIT $13)
          ) c
          ORDER BY c.id, c.dist, c.par_question
        ) u
        ORDER BY u.dist, u.id
        LIMIT $13
      ) t
      WHERE (1 - t.dist) >= $12
    ),
    -- ÉTAPE 2 : plein texte (réserve × 4) — la requête arrive déjà en « ou »
    par_mots AS (
      SELECT p.id, ts_rank_cd(p.fts, $2)::double precision AS sim,
             ROW_NUMBER() OVER (ORDER BY ts_rank_cd(p.fts, $2) DESC) AS rn
      FROM majordhome.rag_passages p
      JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
      WHERE $14 AND p.fts @@ $2 AND p.niveau = 1 AND %3$s
      ORDER BY ts_rank_cd(p.fts, $2) DESC
      LIMIT $13
    ),
    -- ÉTAPE 6 : fusion avec détection d'intersection
    primaires AS (
      SELECT pv.id, pv.sim, pv.rn,
             CASE WHEN EXISTS (SELECT 1 FROM par_mots m WHERE m.id = pv.id) THEN 'intersection'
                  WHEN pv.par_question THEN 'question_type' ELSE 'vector' END AS src
      FROM par_vecteur pv
      UNION ALL
      SELECT m.id, NULL::double precision, m.rn, 'fulltext'
      FROM par_mots m
      WHERE NOT EXISTS (SELECT 1 FROM par_vecteur pv WHERE pv.id = m.id)
    )
    -- ÉTAPE 9 : RRF, bonus d'intersection, pondération de la couche commune
    SELECT p.id, p.document_id, p.couche, d.titre, d.document_type, p.page_debut, p.page_fin, p.titre_section,
           p.contenu, pr.sim,
           ((1.0 / ($15 + pr.rn)) * CASE WHEN pr.src = 'intersection' THEN $16 ELSE 1.0 END
              * CASE WHEN p.couche = 'commune' THEN $17 ELSE 1.0 END)::double precision AS rrf,
           pr.src::text,
           CASE WHEN p.couche = 'commune' AND d.storage_path IS NOT NULL THEN 'documents-communs'
                WHEN p.couche = 'commune' THEN NULL ELSE d.source_bucket END,
           CASE WHEN p.couche = 'commune' THEN d.storage_path ELSE d.source_path END
    FROM primaires pr
    JOIN majordhome.rag_passages p ON p.id = pr.id
    JOIN majordhome.rag_documents d ON d.id = p.document_id
    ORDER BY rrf DESC, p.document_id, p.page_debut, p.ordre
    LIMIT $18
  $q$, v_distance, p_modele, v_acces, COALESCE(v_dim, 0));
  RETURN QUERY EXECUTE v_requete
  USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
        v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre;

  -- Premier passage vide avec un filtre : les documents dont une cible À VALIDER répond s'ajoutent ; s'ils en ajoutent
  -- au moins un, la même requête est rejouée une fois (le premier passage n'a rendu aucune ligne).
  IF v_filtre AND NOT FOUND THEN
    v_ajout := ARRAY(SELECT unnest(majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['a_valider']))
                     EXCEPT SELECT unnest(v_docs));
    IF cardinality(v_ajout) > 0 THEN
      v_docs := v_docs || v_ajout;
      RETURN QUERY EXECUTE v_requete
      USING p_vecteur, v_mots, p_org_id, v_commune, v_entreprise, v_dossier, v_personnel, v_uid, v_filtre, v_docs,
            v_avec_vecteur, v_seuil, v_reserve, v_avec_mots, k_rrf, bonus_intersection, v_poids, v_nombre;
    END IF;
  END IF;
END;
$$;
COMMENT ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) IS
  'Outil Documents : recherche hybride (vecteurs + mots, fusion RRF), portage de rag.match_documents_v15 d''Arpet. Accès dérivé d''auth.uid() : membre actif de p_org_id, couches permises par rag_peut_lire. Le chemin d''origine d''un document commun (dossier d''une entreprise) n''est jamais rendu : seule sa copie de l''espace commun l''est. Avec un filtre (client ou modèle), les documents permis sont ceux de l''ancien filtre plus les documents communs dont une cible posée répond à l''appareil (rag_documents_par_cibles) ; si ce premier passage ne rend rien, les documents dont une cible à valider répond s''ajoutent et la requête est rejouée une fois. La branche vecteurs cherche aussi les vecteurs des questions types (rag_question_vecteurs, 20261210_2) : pour un passage, la meilleure proximité l''emporte, provenance question_type quand c''est une question.';
REVOKE EXECUTE ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Passages maillés
-- 5.1 Garde : l'utilisateur connecté est membre ACTIF de p_org_id, et p_org_id est une entreprise de Majord'home
--     (majordhome.organizations). SECURITY DEFINER : core.organization_members n'est pas lisible en entier au jeton.
--     Interne au maillage ; jamais NULL (faux sans utilisateur ou sans organisation).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_membre_actif_majordhome(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT COALESCE(auth.uid() IS NOT NULL AND p_org_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM core.organization_members om
    JOIN majordhome.organizations mo ON mo.core_org_id = om.org_id
    WHERE om.user_id = auth.uid() AND om.status = 'active' AND om.org_id = p_org_id), false);
$$;
COMMENT ON FUNCTION majordhome.rag_membre_actif_majordhome(uuid) IS 'Étiquetage tranche 3 : l''utilisateur connecté est-il membre actif de p_org_id, entreprise de Majord''home (majordhome.organizations) ? Jamais NULL. Garde de public.rag_passages_mailles.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_membre_actif_majordhome(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.rag_membre_actif_majordhome(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5.1 bis Champs de source d'un passage maillé : ceux que rag_rechercher rend pour un passage (couche, titre,
--     document_type, bucket, storage_path), calculés EXACTEMENT comme elle (couche commune : copie de l'espace commun,
--     compartiment documents-communs, jamais le chemin d'origine ; autres couches : compartiment et chemin d'origine).
--     SECURITY DEFINER comme rag_rechercher : authenticated ne lit ni source_bucket ni source_path (droits par colonne
--     de rag_documents). Règle d'accès qui n'est pas plus large que celle de rag_rechercher : appelant membre actif de
--     p_org_id, entreprise de Majord'home (rag_membre_actif_majordhome) ; passages de niveau 1, de génération active,
--     lisibles par lui (rag_peut_lire, la règle des couches de rag_rechercher), bornés à p_org_id (couche commune ou
--     org_id = p_org_id). 30 passages au plus (p_total de rag_passages_mailles), les premiers de la liste. Interne :
--     lue par public.rag_passages_mailles.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_sources_passages(p_org_id uuid, p_passage_ids uuid[])
RETURNS TABLE (passage_id uuid, couche text, titre text, document_type text, bucket text, storage_path text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT p.id, p.couche, d.titre, d.document_type,
         CASE WHEN p.couche = 'commune' AND d.storage_path IS NOT NULL THEN 'documents-communs'
              WHEN p.couche = 'commune' THEN NULL ELSE d.source_bucket END,
         CASE WHEN p.couche = 'commune' THEN d.storage_path ELSE d.source_path END
  FROM majordhome.rag_passages p
  JOIN majordhome.rag_documents d ON d.id = p.document_id AND d.generation_active = p.generation
  WHERE (majordhome.rag_membre_actif_majordhome(p_org_id)) IS TRUE
    AND p.id = ANY ((COALESCE(p_passage_ids, ARRAY[]::uuid[]))[1:30])
    AND p.niveau = 1
    AND (p.couche = 'commune' OR p.org_id = p_org_id)
    AND (majordhome.rag_peut_lire(p.couche, p.org_id, p.created_by)) IS TRUE;
$$;
COMMENT ON FUNCTION majordhome.rag_sources_passages(uuid, uuid[]) IS 'Étiquetage tranche 3 : champs de source (couche, titre, document_type, bucket, storage_path) de passages, calculés comme public.rag_rechercher (couche commune : copie documents-communs ; autres : compartiment et chemin d''origine), pour les seuls passages de niveau 1, de génération active, lisibles par l''utilisateur connecté (rag_peut_lire) et bornés à p_org_id, appelant membre actif de cette entreprise de Majord''home ; 30 au plus. Lue par public.rag_passages_mailles (SECURITY INVOKER).';
REVOKE EXECUTE ON FUNCTION majordhome.rag_sources_passages(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.rag_sources_passages(uuid, uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5.2 Passages maillés. Appelée AU JETON DE L'UTILISATEUR par l'edge documents-repondre (SECURITY INVOKER : la RLS de
--    rag_passages, rag_passage_cibles et rag_passage_concepts, toutes sous rag_peut_lire de la couche du passage,
--    décide de ce qui est lu). Garde en positif (rag_membre_actif_majordhome) : sans utilisateur, ou si p_org_id n'est
--    pas une entreprise de Majord'home dont il est membre actif, rien n'est rendu (jamais d'erreur : le maillage est un
--    complément, la réponse continue sans lui). Bornée à p_org_id comme rag_rechercher : un passage d'une autre
--    organisation n'est jamais rendu, même lisible par un compte membre de plusieurs (couche commune, ou org_id =
--    p_org_id).
--    Rend, pour la génération active, niveau 1 :
--      1. les passages qui portent une alarme de p_alarmes au statut « posee » (tous documents confondus), au plus
--         p_par_alarme par alarme, les plus proches de p_vecteur ;
--      2. puis ceux qui portent un concept de p_concepts dans p_document_ids (les documents de l'appareil) ;
--    sans doublon (un passage venu par une alarme garde cette accroche), triés par groupe (alarmes, puis concepts),
--    puis par proximité avec p_vecteur (proximité du passage ou de ses questions types, majordhome.rag_similarites ;
--    sans vecteur ou sans modèle : par document puis ordre du passage), au plus p_total.
--    accroche = la clé qui l'a fait venir, accroche_nature = 'alarme' | 'concept'.
--    En fin de ligne : couche, titre, document_type, bucket, storage_path, comme rag_rechercher les rend pour un
--    passage (majordhome.rag_sources_passages, 5.1 bis), lus pour les seuls passages gardés.
--    Troncatures, dans cet ordre (aucune autre) :
--      • entrées : 8 premières alarmes de p_alarmes, 20 premiers concepts de p_concepts, 50 premiers documents de
--        p_document_ids ; p_par_alarme ramené à 1..20, p_total à 1..30 ;
--      • présélection AVANT tout calcul de proximité (on ne peut pas trier sur une proximité qu'on n'a pas encore) :
--        200 passages par alarme, pris par document puis ordre du passage (au-delà, un passage de cette alarme n'est
--        jamais considéré) ; 400 passages de concepts au total, pris par rang du concept dans p_concepts, document,
--        ordre ;
--      • ces candidats (8 × 200 + 400 = 2 000 au plus, exactement le PLAFOND de majordhome.rag_similarites, donc rien
--        n'y est coupé) lui sont envoyés dans un ordre fixe : alarmes d'abord (rang de l'alarme, document, ordre), puis
--        concepts ; un passage présent deux fois garde sa première place ;
--      • seul ensuite le classement par proximité garde les p_par_alarme plus proches de chaque alarme, puis p_total.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_passages_mailles(
  p_org_id uuid,
  p_alarmes text[],
  p_concepts text[],
  p_document_ids uuid[],
  p_vecteur public.vector,
  p_modele text,
  p_par_alarme int DEFAULT 6,
  p_total int DEFAULT 12)
RETURNS TABLE (
  passage_id uuid, document_id uuid, page_debut int, page_fin int, titre_section text, contenu text,
  similarite double precision, accroche text, accroche_nature text,
  couche text, titre text, document_type text, bucket text, storage_path text)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = majordhome, public
AS $$
#variable_conflict use_column
DECLARE
  v_par_alarme int := LEAST(GREATEST(COALESCE(p_par_alarme, 6), 1), 20);
  v_total int := LEAST(GREATEST(COALESCE(p_total, 12), 1), 30);
  v_alarmes text[] := (COALESCE(p_alarmes, ARRAY[]::text[]))[1:8];
  v_concepts text[] := (COALESCE(p_concepts, ARRAY[]::text[]))[1:20];
  v_docs uuid[] := (COALESCE(p_document_ids, ARRAY[]::uuid[]))[1:50];
BEGIN
  IF (majordhome.rag_membre_actif_majordhome(p_org_id)) IS NOT TRUE THEN
    RETURN;
  END IF;
  IF COALESCE(cardinality(v_alarmes), 0) = 0 AND COALESCE(cardinality(v_concepts), 0) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH cand_alarme AS (
    -- présélection : 200 par alarme, par document puis ordre ; rang global = rang de l'alarme, puis ce rang
    SELECT x.pid, x.cle, x.rang
    FROM (
      SELECT pc.passage_id AS pid, pc.cible AS cle,
             row_number() OVER (PARTITION BY pc.cible ORDER BY p.document_id, p.ordre) AS n,
             row_number() OVER (ORDER BY array_position(v_alarmes, pc.cible), p.document_id, p.ordre) AS rang
      FROM majordhome.rag_passage_cibles pc
      JOIN majordhome.rag_passages p ON p.id = pc.passage_id AND p.niveau = 1
      JOIN majordhome.rag_documents d ON d.id = p.document_id AND d.generation_active = p.generation
      WHERE pc.nature = 'alarme' AND pc.statut = 'posee' AND pc.cible = ANY (v_alarmes)
        AND (p.couche = 'commune' OR p.org_id = p_org_id)
    ) x
    WHERE x.n <= 200
  ), cand_concept AS (
    -- présélection : 400 au total, par rang du concept, document, ordre
    SELECT x.pid, x.cle, x.rang
    FROM (
      SELECT pk.passage_id AS pid, pk.concept AS cle,
             row_number() OVER (ORDER BY array_position(v_concepts, pk.concept), p.document_id, p.ordre) AS rang
      FROM majordhome.rag_passage_concepts pk
      JOIN majordhome.rag_passages p ON p.id = pk.passage_id AND p.niveau = 1
      JOIN majordhome.rag_documents d ON d.id = p.document_id AND d.generation_active = p.generation
      WHERE pk.concept = ANY (v_concepts) AND p.document_id = ANY (v_docs)
        AND (p.couche = 'commune' OR p.org_id = p_org_id)
    ) x
    WHERE x.rang <= 400
  ), candidats AS (
    -- ordre fixe envoyé à rag_similarites : alarmes d'abord, puis concepts ; un doublon garde sa première place
    SELECT array_agg(z.pid ORDER BY z.rang) AS ids
    FROM (
      SELECT DISTINCT ON (y.pid) y.pid, y.rang
      FROM (
        SELECT ca.pid, ca.rang FROM cand_alarme ca
        UNION ALL
        SELECT cc.pid, 1000000 + cc.rang FROM cand_concept cc
      ) y
      ORDER BY y.pid, y.rang
    ) z
  ), proximites AS (
    SELECT s.passage_id AS pid, s.similarite AS sim
    FROM candidats c
    CROSS JOIN LATERAL majordhome.rag_similarites(c.ids, p_vecteur, p_modele) s
  ), par_alarme AS (
    SELECT y.pid, y.cle, y.sim
    FROM (
      SELECT ca.pid, ca.cle, pr.sim,
             row_number() OVER (PARTITION BY ca.cle ORDER BY pr.sim DESC NULLS LAST, p.document_id, p.ordre) AS n
      FROM cand_alarme ca
      JOIN majordhome.rag_passages p ON p.id = ca.pid
      LEFT JOIN proximites pr ON pr.pid = ca.pid
    ) y
    WHERE y.n <= v_par_alarme
  ), retenus AS (
    -- un passage venu par une alarme garde cette accroche (groupe 1), sinon celle de son concept (groupe 2)
    SELECT DISTINCT ON (g.pid) g.pid, g.cle, g.sim, g.groupe
    FROM (
      SELECT pa.pid, pa.cle, pa.sim, 1 AS groupe FROM par_alarme pa
      UNION ALL
      SELECT cc.pid, cc.cle, pr.sim, 2 FROM cand_concept cc LEFT JOIN proximites pr ON pr.pid = cc.pid
    ) g
    ORDER BY g.pid, g.groupe, g.sim DESC NULLS LAST, g.cle
  ), gardes AS (
    SELECT p.id AS pid, p.document_id AS did, p.page_debut AS pdeb, p.page_fin AS pfin, p.titre_section AS sect,
           p.contenu AS txt, r.sim, r.cle, r.groupe, p.ordre AS rang_doc
    FROM retenus r
    JOIN majordhome.rag_passages p ON p.id = r.pid
    ORDER BY r.groupe, r.sim DESC NULLS LAST, p.document_id, p.ordre
    LIMIT v_total
  ), sources AS (
    -- champs de source des seuls passages gardés, calculés comme rag_rechercher (SECURITY DEFINER, même règle d'accès)
    SELECT s.passage_id AS pid, s.couche AS src_couche, s.titre AS src_titre, s.document_type AS src_type,
           s.bucket AS src_bucket, s.storage_path AS src_chemin
    FROM majordhome.rag_sources_passages(p_org_id, ARRAY(SELECT g.pid FROM gardes g)) s
  )
  SELECT g.pid, g.did, g.pdeb, g.pfin, g.sect, g.txt, g.sim, g.cle,
         CASE g.groupe WHEN 1 THEN 'alarme' ELSE 'concept' END,
         so.src_couche, so.src_titre, so.src_type, so.src_bucket, so.src_chemin
  FROM gardes g
  LEFT JOIN sources so ON so.pid = g.pid
  ORDER BY g.groupe, g.sim DESC NULLS LAST, g.did, g.rang_doc;
END;
$$;
COMMENT ON FUNCTION public.rag_passages_mailles(uuid, text[], text[], uuid[], public.vector, text, int, int) IS
  'Étiquetage tranche 3 : passages maillés d''une question, au jeton de la personne (SECURITY INVOKER, la RLS décide), bornés à p_org_id (couche commune ou org_id = p_org_id) : passages de génération active portant une alarme posée demandée (tous documents, présélection de 200 par alarme, p_par_alarme plus proches gardés), puis un concept demandé dans p_document_ids (400 au plus) ; triés par proximité avec p_vecteur, au plus p_total ; accroche = la clé qui l''a fait venir, accroche_nature = alarme | concept ; puis les champs de source de rag_rechercher (couche, titre, document_type, bucket, storage_path, majordhome.rag_sources_passages). Vide sans utilisateur ou si p_org_id n''est pas une entreprise de Majord''home dont il est membre actif.';
REVOKE ALL ON FUNCTION public.rag_passages_mailles(uuid, text[], text[], uuid[], public.vector, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_passages_mailles(uuid, text[], text[], uuid[], public.vector, text, int, int) TO authenticated, service_role;
