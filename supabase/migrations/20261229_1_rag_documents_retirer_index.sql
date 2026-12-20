-- 20261229_1 — Retirer des documents communs de l'index du RAG, en gardant leur texte préparé.
-- ============================================================================================================
-- Constat du 2026-12-20 (alerte Supabase « Disk IO Budget ») : les 398 notices Palazzetti relevées font 64 % des
-- passages et des vecteurs (25 233 passages, 64 735 questions types) pour 7 appareils au parc et aucune question posée,
-- et la moitié de leurs passages ne sont pas en français. Les index HNSW (1,2 Go) ne tiennent plus dans la mémoire de
-- l'instance : chaque écriture de vecteur et chaque recherche lisent le disque. Eric : retirer Palazzetti de l'index,
-- et la bibliothèque des modèles en français seulement.
--
-- public.rag_documents_retirer_index(p_document_ids) : pour des documents COMMUNS (doublons exclus), supprime leurs
-- passages (et, en cascade, vecteurs, questions types et leurs vecteurs, références, concepts, cibles de passage,
-- enrichis) et les remet EN STOCK : statut « en_attente », priorité 0, jamais repris d'office par le cron (il exige une
-- priorité ≥ 1). Restent : la ligne du document, ses sources, ses cibles de document (identification), et son texte
-- préparé (document_textes) : le réindexer plus tard ne repaie pas la lecture du PDF. Ouvrir un appareil dont c'est la
-- notice le remet en file (rag_document_prioriser, priorité 2), comme tout document du stock.
-- La génération active ne bouge pas : la reprise écrira la suivante, et le déclencheur de génération remettra
-- l'enrichissement à faire à ce moment-là. La signature du texte reste : une autre copie du même texte deviendra son
-- doublon et lui passera sa priorité. Un document en cours de traitement (bail vivant) fait tout refuser.
-- Charge : chaque cascade a son index (rag_vecteurs, rag_passage_questions, rag_question_vecteurs… vérifié le
-- 2026-12-20). Les index HNSW, eux, se défont mal ligne à ligne : pour un gros retrait, les supprimer avant et les
-- reconstruire après (docs/superpowers/plans/2026-12-20-alleger-index-rag.md).
-- Au plus 50 documents par appel : la suppression d'une notice entraîne quelques milliers de lignes en cascade.
-- Droits : service_role seul (et postgres). Contrôle : has_function_privilege en fin de fichier.
-- Retour arrière : DROP FUNCTION ; les documents retirés se réindexent par la file (priorité ≥ 1).

CREATE OR REPLACE FUNCTION public.rag_documents_retirer_index(p_document_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_passages int := 0;
  v_documents int := 0;
BEGIN
  IF p_document_ids IS NULL OR cardinality(p_document_ids) = 0 THEN
    RETURN jsonb_build_object('documents', 0, 'passages', 0);
  END IF;
  IF cardinality(p_document_ids) > 50 THEN
    RAISE EXCEPTION 'trop_de_documents' USING ERRCODE = '22023';
  END IF;

  -- Verrou des lignes visées, puis refus si l'une est en cours de traitement (bail vivant) : l'ingestion écrirait
  -- ensuite des passages sous une génération dont le document ne veut plus.
  PERFORM 1 FROM majordhome.rag_documents d
   WHERE d.id = ANY (p_document_ids) AND d.couche = 'commune' AND d.statut <> 'doublon'
   ORDER BY d.id
   FOR UPDATE;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents d
              WHERE d.id = ANY (p_document_ids) AND d.couche = 'commune' AND d.statut = 'en_cours'
                AND COALESCE(d.bail_jusqu_a, '-infinity'::timestamptz) > now()) THEN
    RAISE EXCEPTION 'document_en_cours' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(array_agg(d.id), ARRAY[]::uuid[]) INTO v_ids
    FROM majordhome.rag_documents d
   WHERE d.id = ANY (p_document_ids) AND d.couche = 'commune' AND d.statut <> 'doublon';

  DELETE FROM majordhome.rag_passages p WHERE p.document_id = ANY (v_ids);
  GET DIAGNOSTICS v_passages = ROW_COUNT;

  UPDATE majordhome.rag_documents d
     SET statut = 'en_attente', priorite = 0, nb_passages = 0, erreur = 'retire_de_l_index',
         decoupage_version = NULL, vecteurs_modele = NULL,
         generation_en_cours = NULL, bail_jusqu_a = NULL, bail_jeton = NULL,
         essais = 0, rendus = 0, reprendre_apres = NULL,
         enrichissement = NULL, enrichissement_jeton = NULL, enrichissement_bail_jusqua = NULL,
         enrichissement_essais = 0, enrichissement_reprendre_apres = NULL,
         updated_at = now()
   WHERE d.id = ANY (v_ids);
  GET DIAGNOSTICS v_documents = ROW_COUNT;

  RETURN jsonb_build_object('documents', v_documents, 'passages', v_passages);
END;
$$;

REVOKE ALL ON FUNCTION public.rag_documents_retirer_index(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_documents_retirer_index(uuid[]) TO service_role;

-- Contrôle après application (attendu : f, f, t) :
-- SELECT has_function_privilege('anon', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE'),
--        has_function_privilege('authenticated', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE'),
--        has_function_privilege('service_role', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE');
