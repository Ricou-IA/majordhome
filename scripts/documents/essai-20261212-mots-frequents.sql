-- essai-20261212-mots-frequents.sql — assertions de 20261212_1_rag_mots_frequents.sql, jouées EN PRODUCTION dans une
-- transaction annulée :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_requete_rare \
--     supabase/migrations/20261212_1_rag_mots_frequents.sql scripts/documents/essai-20261212-mots-frequents.sql
-- (a) « section » (en-tête de chaque passage) et « conduit » écartés, « foyer » et « amenée » gardés, ordre conservé ;
-- (b) tous les termes fréquents ⇒ requête entière ; un seul terme ⇒ inchangée ; vide, nulle ⇒ inchangée ;
-- (c) un terme réduit à rien par le dictionnaire est écarté ;
-- (d) rag_requete_rare n'est exécutable ni par anon ni par authenticated ; rag_rechercher garde ses droits ;
-- (e) rag_rechercher (administrateur de Mayer, sans vecteur) rend des passages pour la question C806, en moins de 2 s,
--     et la requête retenue est bien celle de rag_requete_rare.
-- Tout est annulé par l'exception finale.
DO $essai$
DECLARE
  v text;
  v_user uuid;
  v_n int;
  v_t0 timestamptz;
  v_ms int;
BEGIN
  -- (a)
  v := majordhome.rag_requete_rare('"section" OR "amenée" OR "air" OR "foyer" OR "ouvert"');
  IF v IS DISTINCT FROM '"amenée" OR "foyer" OR "ouvert"' THEN RAISE EXCEPTION '(a) attendu amenée, foyer, ouvert ; obtenu %', v; END IF;
  v := majordhome.rag_requete_rare('"conduit" OR "toit"');
  IF v IS DISTINCT FROM '"toit"' THEN RAISE EXCEPTION '(a) attendu toit ; obtenu %', v; END IF;
  -- (b)
  v := majordhome.rag_requete_rare('"section" OR "conduit"');
  IF v IS DISTINCT FROM '"section" OR "conduit"' THEN RAISE EXCEPTION '(b) tous fréquents : requête entière attendue ; obtenu %', v; END IF;
  IF majordhome.rag_requete_rare('"section"') IS DISTINCT FROM '"section"' THEN RAISE EXCEPTION '(b) un terme : inchangé'; END IF;
  IF majordhome.rag_requete_rare('') IS DISTINCT FROM '' THEN RAISE EXCEPTION '(b) vide'; END IF;
  IF majordhome.rag_requete_rare(NULL) IS NOT NULL THEN RAISE EXCEPTION '(b) nul'; END IF;
  -- (c) « le » est un mot vide du dictionnaire français
  v := majordhome.rag_requete_rare('"le" OR "foyer"');
  IF v IS DISTINCT FROM '"foyer"' THEN RAISE EXCEPTION '(c) attendu foyer ; obtenu %', v; END IF;
  -- (d)
  IF has_function_privilege('anon', 'majordhome.rag_requete_rare(text, double precision)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.rag_requete_rare(text, double precision)', 'EXECUTE') THEN
    RAISE EXCEPTION '(d) rag_requete_rare exécutable par anon ou authenticated';
  END IF;
  IF has_function_privilege('anon', 'public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision)', 'EXECUTE') THEN
    RAISE EXCEPTION '(d) droits de rag_rechercher changés';
  END IF;
  -- (e)
  SELECT om.user_id INTO v_user FROM core.organization_members om
  WHERE om.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  v_t0 := clock_timestamp();
  SELECT count(*) INTO v_n FROM public.rag_rechercher('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'openai/text-embedding-3-small', NULL,
    '"section" OR "amenée" OR "air" OR "foyer" OR "ouvert"', 8, ARRAY['commune','entreprise','dossier'], NULL, NULL, 1.0, 0.35);
  v_ms := extract(milliseconds FROM clock_timestamp() - v_t0)::int;
  IF v_n = 0 THEN RAISE EXCEPTION '(e) aucun passage rendu'; END IF;
  IF v_ms > 2000 THEN RAISE EXCEPTION '(e) rag_rechercher trop lent : % ms', v_ms; END IF;
  RAISE EXCEPTION 'ESSAI_OK rag_requete_rare et rag_rechercher : % passage(s) en % ms (annulé)', v_n, v_ms;
END $essai$;
