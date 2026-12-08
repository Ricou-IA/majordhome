-- 20261214_1 — RAG, découpage v3 (R804) : mentions d'une source de documents.
-- Recette docs/recette-2026-12-rag-batipedia.md, plan docs/superpowers/plans/2026-12-08-rag-decoupage-v3-tableaux-texte-abime.md.
--
-- Un distributeur ajoute à chacun de ses documents les mêmes lignes : page de téléchargement portant le tampon de
-- l'abonné (société, n° client, date), avant-propos commun des avis techniques. Elles se mesurent PAR RÉPÉTITION sur
-- les premières pages des documents d'une même source (`mentionsDeSource`, src/lib/documents/decoupage.js), pas par une
-- liste. La mesure coûte la lecture de toutes ces pages : elle se fait UNE fois par source (script
-- scripts/documents/mentions-source.mjs) et se range ici ; l'ingestion relit la ligne de la source du document
-- (`indice->>'source'`) et retire ces segments des premières pages au découpage.
--
-- 1. majordhome.rag_mentions_source : une ligne par source. RLS sans aucune règle, aucun droit pour anon ni
--    authenticated : seules les deux fonctions ci-dessous y touchent.
-- 2. public.rag_mentions_source_ecrire (service_role) : seul écrivain, remplace la mesure d'une source.
-- 3. public.rag_mentions_document (service_role) : segments de la source d'un document, '{}' sans source ni mesure.
--
-- Retour arrière : DROP FUNCTION public.rag_mentions_source_ecrire(text, text[], integer, integer),
-- public.rag_mentions_document(uuid) ; DROP TABLE majordhome.rag_mentions_source.

CREATE TABLE IF NOT EXISTS majordhome.rag_mentions_source (
  source text PRIMARY KEY CHECK (source ~ '^[a-z0-9][a-z0-9_-]{0,59}$'),
  segments text[] NOT NULL DEFAULT '{}',
  nb_documents integer NOT NULL CHECK (nb_documents >= 0),
  decoupage_version integer NOT NULL,
  calcule_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.rag_mentions_source IS 'Mentions répétées d''une source de documents (clés de segments, chiffres masqués), retirées des premières pages au découpage (v3, 20261214_1). Écrite par rag_mentions_source_ecrire seulement.';

ALTER TABLE majordhome.rag_mentions_source ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE majordhome.rag_mentions_source FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rag_mentions_source_ecrire(p_source text, p_segments text[], p_nb_documents integer,
  p_decoupage_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'public'
AS $$
BEGIN
  IF p_source IS NULL OR p_source !~ '^[a-z0-9][a-z0-9_-]{0,59}$' THEN RAISE EXCEPTION 'source_invalide' USING ERRCODE = '22023'; END IF;
  IF p_segments IS NULL OR cardinality(p_segments) > 500
     OR EXISTS (SELECT 1 FROM unnest(p_segments) s WHERE s IS NULL OR length(s) NOT BETWEEN 5 AND 600) THEN
    RAISE EXCEPTION 'segments_invalides' USING ERRCODE = '22023';
  END IF;
  IF p_nb_documents IS NULL OR p_nb_documents < 0 OR p_decoupage_version IS NULL THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  INSERT INTO majordhome.rag_mentions_source (source, segments, nb_documents, decoupage_version, calcule_at)
  VALUES (p_source, p_segments, p_nb_documents, p_decoupage_version, now())
  ON CONFLICT (source) DO UPDATE SET segments = EXCLUDED.segments, nb_documents = EXCLUDED.nb_documents,
    decoupage_version = EXCLUDED.decoupage_version, calcule_at = EXCLUDED.calcule_at;
  RETURN jsonb_build_object('source', p_source, 'segments', cardinality(p_segments));
END;
$$;
COMMENT ON FUNCTION public.rag_mentions_source_ecrire(text, text[], integer, integer) IS 'Seul écrivain de rag_mentions_source (service_role) : remplace la mesure d''une source (20261214_1).';
REVOKE ALL ON FUNCTION public.rag_mentions_source_ecrire(text, text[], integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_mentions_source_ecrire(text, text[], integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.rag_mentions_document(p_document_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'majordhome', 'public'
AS $$
  SELECT COALESCE((
    SELECT m.segments
      FROM majordhome.rag_documents d
      JOIN majordhome.rag_mentions_source m ON m.source = d.indice->>'source'
     WHERE d.id = p_document_id
  ), '{}'::text[]);
$$;
COMMENT ON FUNCTION public.rag_mentions_document(uuid) IS 'Mentions de la source d''un document (indice->>''source''), ''{}'' sans source ni mesure ; lue par documents-ingestion avant le découpage (20261214_1).';
REVOKE ALL ON FUNCTION public.rag_mentions_document(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_mentions_document(uuid) TO service_role;
