-- essai-20261213-nature-documents.sql — assertions de 20261213_1_rag_nature_documents.sql, jouées EN PRODUCTION dans
-- une transaction annulée, après le SQL de nature généré par nature-bibliotheque.mjs :
--   node scripts/documents/essai-en-prod.mjs --absent public.rag_document_nature_poser \
--     supabase/migrations/20261213_1_rag_nature_documents.sql scripts/documents/out/nature-batipedia-<date>.sql \
--     scripts/documents/essai-20261213-nature-documents.sql
-- (a) éditions : NF EN 50292 de 2013 remplacée par celle de 2023, version 8 d'un avis remplacée par la version 10 ;
-- (b) l'écrivain refuse une édition, une autorité ou un métier invalides ;
-- (c) droits : écrivain réservé à service_role, lecture des libellés et recherche à authenticated, rien pour anon ;
--     l'ancienne signature de rag_rechercher n'existe plus ;
-- (d) libellés des appareils d'un client de Mayer qui a un poêle à granulés : « Poêle à granulés » y est ;
-- (e) p_metiers = poêle à granulés : tout passage rendu vient d'un document de ce métier ; autorité rendue ;
-- (f) NF EN 50292 (mots seuls, la référence isole les deux éditions) : l'édition 2023 passe devant l'édition 2013,
--     qui porte le titre de son remplaçant ;
-- (g) métier de la question : avec « poêle à granulés » favorisé, pas plus de passages de documents des seules
--     chaudières dans les 8 premiers que sans ;
-- (h) chaque recherche en moins de 2 s.
-- Tout est annulé par l'exception finale.
DO $essai$
DECLARE
  k_org CONSTANT uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  k_modele CONSTANT text := 'openai/text-embedding-3-small';
  v_2013 uuid; v_2023 uuid; v_v8 uuid; v_v10 uuid;
  v_user uuid; v_client uuid;
  v_libelles text[];
  v_n int; v_m int; v_rang_2013 int; v_rang_2023 int; v_titre text;
  v_t0 timestamptz; v_ms int;
  v_ok boolean;
BEGIN
  -- (a)
  SELECT id INTO v_2013 FROM majordhome.rag_documents WHERE couche = 'commune' AND reference_norme = 'NF EN 50292' AND edition = 'D2013-11';
  SELECT id INTO v_2023 FROM majordhome.rag_documents WHERE couche = 'commune' AND reference_norme = 'NF EN 50292' AND edition = 'D2023-04';
  IF v_2013 IS NULL OR v_2023 IS NULL THEN RAISE EXCEPTION '(a) les deux éditions de NF EN 50292 ne sont pas posées'; END IF;
  IF (SELECT remplace_par FROM majordhome.rag_documents WHERE id = v_2013) IS DISTINCT FROM v_2023 THEN RAISE EXCEPTION '(a) 2013 non remplacée par 2023'; END IF;
  IF (SELECT remplace_par FROM majordhome.rag_documents WHERE id = v_2023) IS NOT NULL THEN RAISE EXCEPTION '(a) 2023 remplacée'; END IF;
  SELECT id INTO v_v8 FROM majordhome.rag_documents WHERE couche = 'commune' AND reference_norme = 'AT 14.2-14-2036' AND edition = 'V0008';
  SELECT id INTO v_v10 FROM majordhome.rag_documents WHERE couche = 'commune' AND reference_norme = 'AT 14.2-14-2036' AND edition = 'V0010';
  IF v_v8 IS NULL OR v_v10 IS NULL OR (SELECT remplace_par FROM majordhome.rag_documents WHERE id = v_v8) IS DISTINCT FROM v_v10 THEN
    RAISE EXCEPTION '(a) avis technique : V8 non remplacée par V10';
  END IF;
  IF (SELECT count(*) FROM majordhome.rag_documents WHERE couche = 'commune' AND indice->>'source' = 'batipedia' AND autorite IS NULL) > 0 THEN
    RAISE EXCEPTION '(a) un document de la bibliothèque sans nature';
  END IF;

  -- (b)
  v_ok := false;
  BEGIN PERFORM public.rag_document_nature_poser(v_2023, ARRAY['poele_granules'], 1::smallint, 'NF EN 50292', '2023');
  EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM = 'edition_invalide'; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(b) édition invalide acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.rag_document_nature_poser(v_2023, ARRAY['poele_granules'], 5::smallint, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM = 'autorite_invalide'; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(b) autorité invalide acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.rag_document_nature_poser(v_2023, ARRAY['Poêle'], 1::smallint, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN v_ok := SQLERRM = 'metier_invalide'; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(b) métier invalide accepté'; END IF;

  -- (c)
  IF has_function_privilege('anon', 'public.rag_document_nature_poser(uuid, text[], smallint, text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_document_nature_poser(uuid, text[], smallint, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.rag_document_nature_poser(uuid, text[], smallint, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '(c) droits de rag_document_nature_poser';
  END IF;
  IF has_function_privilege('anon', 'public.rag_libelles_appareils(uuid, uuid, uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.rag_libelles_appareils(uuid, uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '(c) droits de rag_libelles_appareils';
  END IF;
  IF has_function_privilege('anon', 'public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision, text[], text[])', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision, text[], text[])', 'EXECUTE') THEN
    RAISE EXCEPTION '(c) droits de rag_rechercher';
  END IF;
  IF to_regprocedure('public.rag_rechercher(uuid, text, public.vector, text, int, text[], uuid, uuid, double precision, double precision)') IS NOT NULL THEN
    RAISE EXCEPTION '(c) ancienne signature de rag_rechercher encore présente';
  END IF;

  -- (d) un administrateur de Mayer, un client qui a un poêle à granulés (jamais affiché)
  SELECT om.user_id INTO v_user FROM core.organization_members om
  WHERE om.org_id = k_org AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1;
  SELECT c.id INTO v_client FROM majordhome.clients c
  JOIN majordhome.equipments e ON e.project_id = c.project_id
  JOIN majordhome.pricing_equipment_types t ON t.id = e.equipment_type_id
  WHERE c.org_id = k_org AND t.org_id = k_org AND t.code = 'poele_granules_elec' ORDER BY c.id LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  v_libelles := public.rag_libelles_appareils(k_org, v_client, NULL);
  IF NOT ('Poêle à granulés' = ANY (v_libelles)) THEN RAISE EXCEPTION '(d) libellés : %', v_libelles; END IF;

  -- (e)
  v_t0 := clock_timestamp();
  SELECT count(*), count(*) FILTER (WHERE NOT (d.metiers && ARRAY['poele_granules']) OR r.autorite IS NULL) INTO v_n, v_m
  FROM public.rag_rechercher(k_org, k_modele, NULL, '"ramonage" OR "fois"', 20, ARRAY['commune','entreprise','dossier'],
                             NULL, NULL, 1.0, 0.35, ARRAY['poele_granules'], NULL) r
  JOIN majordhome.rag_documents d ON d.id = r.document_id;
  v_ms := extract(milliseconds FROM clock_timestamp() - v_t0)::int;
  IF v_n = 0 THEN RAISE EXCEPTION '(e) aucun passage de la bibliothèque des poêles à granulés'; END IF;
  IF v_m > 0 THEN RAISE EXCEPTION '(e) % passage(s) hors du métier ou sans autorité', v_m; END IF;
  IF v_ms > 2000 THEN RAISE EXCEPTION '(h) recherche par métier trop lente : % ms', v_ms; END IF;

  -- (f)
  v_t0 := clock_timestamp();
  SELECT min(x.rn) FILTER (WHERE x.document_id = v_2013), min(x.rn) FILTER (WHERE x.document_id = v_2023),
         max(x.remplace_par_titre) FILTER (WHERE x.document_id = v_2013)
    INTO v_rang_2013, v_rang_2023, v_titre
  FROM (SELECT r.document_id, r.remplace_par_titre, row_number() OVER () AS rn
        FROM public.rag_rechercher(k_org, k_modele, NULL, '"50292" OR "détecteur"', 20,
                                   ARRAY['commune','entreprise','dossier'], NULL, NULL, 1.0, 0.35, NULL, NULL) r) x;
  v_ms := extract(milliseconds FROM clock_timestamp() - v_t0)::int;
  IF v_rang_2023 IS NULL THEN RAISE EXCEPTION '(f) édition 2023 absente des 20 premiers'; END IF;
  IF v_rang_2013 IS NOT NULL AND v_rang_2013 < v_rang_2023 THEN RAISE EXCEPTION '(f) 2013 (rang %) devant 2023 (rang %)', v_rang_2013, v_rang_2023; END IF;
  IF v_rang_2013 IS NOT NULL AND v_titre IS NULL THEN RAISE EXCEPTION '(f) remplace_par_titre absent'; END IF;
  IF v_ms > 2000 THEN RAISE EXCEPTION '(h) recherche trop lente : % ms', v_ms; END IF;

  -- (g)
  SELECT count(*) INTO v_n FROM (
    SELECT r.document_id FROM public.rag_rechercher(k_org, k_modele, NULL, '"mise" OR "service" OR "granulés"', 8,
      ARRAY['commune','entreprise','dossier'], NULL, NULL, 1.0, 0.35, NULL, ARRAY['poele_granules']) r) x
  JOIN majordhome.rag_documents d ON d.id = x.document_id WHERE d.metiers = ARRAY['chaudiere_bois'];
  SELECT count(*) INTO v_m FROM (
    SELECT r.document_id FROM public.rag_rechercher(k_org, k_modele, NULL, '"mise" OR "service" OR "granulés"', 8,
      ARRAY['commune','entreprise','dossier'], NULL, NULL, 1.0, 0.35, NULL, NULL) r) x
  JOIN majordhome.rag_documents d ON d.id = x.document_id WHERE d.metiers = ARRAY['chaudiere_bois'];
  IF v_n > v_m THEN RAISE EXCEPTION '(g) favoriser les poêles à granulés ajoute des chaudières (% contre %)', v_n, v_m; END IF;

  RAISE EXCEPTION 'ESSAI_OK nature des documents, bibliothèque par métier, éditions remplacées (annulé)';
END $essai$;
