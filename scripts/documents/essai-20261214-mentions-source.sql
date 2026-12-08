-- Assertions de la migration 20261214_1 (mentions d'une source), jouées dans une transaction annulée :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_mentions_source,public.rag_mentions_document \
--     supabase/migrations/20261214_1_rag_mentions_source.sql scripts/documents/essai-20261214-mentions-source.sql
DO $$
DECLARE
  v_doc uuid;
  v_seg text[];
BEGIN
  -- (a) aucun droit pour anon ni authenticated, fonctions réservées à service_role
  IF has_table_privilege('anon', 'majordhome.rag_mentions_source', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_mentions_source', 'SELECT') THEN
    RAISE EXCEPTION 'echec (a) : table lisible hors service';
  END IF;
  IF has_function_privilege('anon', 'public.rag_mentions_source_ecrire(text, text[], integer, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_mentions_source_ecrire(text, text[], integer, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.rag_mentions_document(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_mentions_document(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'echec (a) : fonction exécutable hors service';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.rag_mentions_document(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'echec (a) : service_role ne lit pas';
  END IF;

  -- (b) écrire puis relire par un document de la source ; un document sans source rend '{}'
  PERFORM public.rag_mentions_source_ecrire('batipedia', ARRAY['société :', 'n° client :'], 179, 3);
  SELECT id INTO v_doc FROM majordhome.rag_documents WHERE indice->>'source' = 'batipedia' LIMIT 1;
  v_seg := public.rag_mentions_document(v_doc);
  IF v_seg IS DISTINCT FROM ARRAY['société :', 'n° client :'] THEN RAISE EXCEPTION 'echec (b) : relu %', v_seg; END IF;
  SELECT id INTO v_doc FROM majordhome.rag_documents WHERE indice->>'source' IS NULL LIMIT 1;
  IF public.rag_mentions_document(v_doc) <> '{}'::text[] THEN RAISE EXCEPTION 'echec (b) : document sans source'; END IF;
  IF public.rag_mentions_document(gen_random_uuid()) <> '{}'::text[] THEN RAISE EXCEPTION 'echec (b) : document inconnu'; END IF;

  -- (c) remplacement, et refus d'une entrée invalide
  PERFORM public.rag_mentions_source_ecrire('batipedia', ARRAY['téléchargé le :'], 180, 3);
  IF (SELECT segments FROM majordhome.rag_mentions_source WHERE source = 'batipedia') <> ARRAY['téléchargé le :'] THEN
    RAISE EXCEPTION 'echec (c) : non remplacé';
  END IF;
  BEGIN
    PERFORM public.rag_mentions_source_ecrire('Bati pedia', ARRAY['abcde'], 1, 3);
    RAISE EXCEPTION 'echec (c) : source invalide acceptée';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.rag_mentions_source_ecrire('batipedia', ARRAY['abc'], 1, 3);
    RAISE EXCEPTION 'echec (c) : segment trop court accepté';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  RAISE EXCEPTION 'ESSAI_OK mentions de source : droits, écriture, relecture, refus';
END $$;
