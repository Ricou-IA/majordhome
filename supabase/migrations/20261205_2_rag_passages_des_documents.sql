-- ============================================================================
-- 20261205_2 — Outil Documents : lire en entier les documents COURTS trouvés par une recherche
-- ============================================================================
-- Cas d'origine (2026-12-04, Eric, CDC LP9 de CLI-01053) : « donne-moi la liste des codes erreurs ». Le guide des
-- alarmes tient en 11 passages ; la recherche (8 passages, tous documents confondus) n'en ramenait qu'un, la réponse
-- disait « pas de liste complète ». La règle (`elargirPassages`, src/lib/documents/reponseQuestion.js) : un passage
-- trouvé dans un document court fait lire au modèle tout ce document. Cette fonction rend ces documents.
--
-- SECURITY INVOKER : appelée au jeton de la personne par l'edge documents-repondre, la RLS de rag_passages
-- (rag_peut_lire) et de rag_documents décide seule de ce qui est rendu — aucune organisation n'est reçue ni dérivée.
-- On ne rend que la version active (generation_active, celle que cherche rag_rechercher, même pendant une ré-indexation), et seulement les documents de
-- p_passages_max passages au plus (borné à 30) ; huit documents au plus par appel.
-- Rien n'est écrit. Retour arrière : DROP FUNCTION public.rag_passages_des_documents(uuid[], int);

CREATE OR REPLACE FUNCTION public.rag_passages_des_documents(p_document_ids uuid[], p_passages_max int DEFAULT 15)
RETURNS TABLE (
  passage_id uuid, document_id uuid, ordre int, page_debut int, page_fin int, titre_section text, contenu text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = majordhome, public
AS $$
  WITH docs AS (
    SELECT d.id, d.generation_active
    FROM majordhome.rag_documents d
    WHERE d.id = ANY ((COALESCE(p_document_ids, ARRAY[]::uuid[]))[1:8])
  ), courts AS (
    SELECT docs.id, docs.generation_active
    FROM docs
    WHERE (SELECT count(*) FROM majordhome.rag_passages q
           WHERE q.document_id = docs.id AND q.generation = docs.generation_active)
          BETWEEN 1 AND LEAST(GREATEST(COALESCE(p_passages_max, 15), 1), 30)
  )
  SELECT p.id, p.document_id, p.ordre, p.page_debut, p.page_fin, p.titre_section, p.contenu
  FROM courts c
  JOIN majordhome.rag_passages p ON p.document_id = c.id AND p.generation = c.generation_active
  ORDER BY p.document_id, p.niveau, p.ordre;
$$;

COMMENT ON FUNCTION public.rag_passages_des_documents(uuid[], int) IS
  'Outil Documents : passages (version active) des documents courts parmi ceux donnés, pour élargir une réponse au document entier. SECURITY INVOKER : la RLS décide.';

REVOKE ALL ON FUNCTION public.rag_passages_des_documents(uuid[], int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_passages_des_documents(uuid[], int) TO authenticated, service_role;
