-- assert-rag-ingestion.sql — vérifie 20261201_3_rag_ingestion_cron.sql (après 20261130_2, 20261130_3 et 20261201_1).
-- Mesure du stock (documents à mesurer, estimation rangée, état de la file), écran d'utilisation sans le travail de
-- fond, cron déclaré, droits. Fixtures supprimées.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_user uuid;
  v_doc uuid;
  v_etat jsonb;
  v_n int;
  v_u1 uuid; v_u2 uuid;
  f text;
BEGIN
  SELECT om.user_id INTO v_user FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;

  -- ── (a) documents à mesurer, estimation, état de la file ─────────────────────────────────────────────────
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, apporte_par_org)
    VALUES ('commune', 'etag:assertingestion', v_mayer || '/equipment-models/site/doc-assertingestion.pdf', 'Notice', 'notice', v_mayer)
    RETURNING id INTO v_doc;
  IF NOT EXISTS (SELECT 1 FROM public.rag_documents_a_mesurer(50) m WHERE m.id = v_doc AND m.source_bucket = 'product-documents') THEN
    RAISE EXCEPTION '(a) le document en attente doit être à mesurer';
  END IF;
  PERFORM public.rag_document_noter_estimation(v_doc, '{"nb_pages":56,"pages_a_lire":9,"cout_lecture_usd":0.0855,"cout_vecteurs_usd":0.0005}'::jsonb);
  IF EXISTS (SELECT 1 FROM public.rag_documents_a_mesurer(50) m WHERE m.id = v_doc) THEN RAISE EXCEPTION '(a) un document mesuré ne l''est plus'; END IF;
  v_etat := public.rag_file_etat();
  IF (v_etat->'par_statut'->>'commune:en_attente:p0')::int < 1 THEN RAISE EXCEPTION '(a) état de la file : %', v_etat->'par_statut'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_etat->'estimations') e WHERE (e->>'pages_a_lire')::int = 9) THEN
    RAISE EXCEPTION '(a) estimation absente de l''état';
  END IF;
  BEGIN
    PERFORM public.rag_document_noter_estimation(v_doc, '[]'::jsonb);
    RAISE EXCEPTION '(a) une estimation qui n''est pas un objet doit être refusée';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- ── (b) l'écran d'utilisation ne montre pas le travail de fond (sans utilisateur, sans crédit) ───────────
  v_u1 := public.ia_usage_journaliser(v_mayer, NULL, 'preparation_document', '{"cout_usd":0.03,"modele":"claude-sonnet-5-5"}'::jsonb);
  v_u2 := public.ia_usage_journaliser(v_mayer, v_user, 'preparation_document', '{"cout_usd":0.03,"modele":"claude-sonnet-5-5"}'::jsonb);
  IF EXISTS (SELECT 1 FROM public.majordhome_ia_usages u WHERE u.id = v_u1) THEN RAISE EXCEPTION '(b) une ligne de fond ne doit pas paraître à l''écran'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_ia_usages u WHERE u.id = v_u2) THEN RAISE EXCEPTION '(b) une ligne d''un utilisateur doit paraître'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ia_usages u WHERE u.id = v_u1 AND u.cout_usd = 0.03) THEN RAISE EXCEPTION '(b) la ligne de fond reste au journal'; END IF;
  IF has_table_privilege('anon', 'public.majordhome_ia_usages', 'SELECT') THEN RAISE EXCEPTION '(b) la vue ne doit pas s''ouvrir à anon'; END IF;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_ia_usages', 'SELECT') THEN RAISE EXCEPTION '(b) la vue reste lisible des membres'; END IF;

  -- ── (c) cron déclaré ────────────────────────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n FROM cron.job j WHERE j.jobname = 'documents-ingestion' AND j.schedule = '* * * * *'
    AND j.command LIKE '%/functions/v1/documents-ingestion%' AND j.command LIKE '%mdh_cron_secret%' AND j.command LIKE '%priorite >= 1%';
  IF v_n <> 1 THEN RAISE EXCEPTION '(c) cron documents-ingestion attendu, chaque minute, priorité ≥ 1 seulement'; END IF;

  -- ── (d) droits ──────────────────────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.rag_documents_a_mesurer(integer)', 'public.rag_document_noter_estimation(uuid, jsonb)', 'public.rag_file_etat()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(d) % ouverte à anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(d) % fermée à service_role', f; END IF;
  END LOOP;
  IF has_column_privilege('authenticated', 'majordhome.rag_documents', 'qualite_estimee', 'SELECT') THEN
    RAISE EXCEPTION '(d) qualite_estimee ne doit pas être lisible par authenticated';
  END IF;

  DELETE FROM majordhome.ia_usages WHERE id IN (v_u1, v_u2);
  DELETE FROM majordhome.rag_documents WHERE id = v_doc;
  RAISE NOTICE 'assert-rag-ingestion : OK (a)-(d)';
END $$;
