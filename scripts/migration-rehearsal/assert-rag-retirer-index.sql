-- assert-rag-retirer-index.sql — vérifie 20261229_1_rag_documents_retirer_index.sql, en répétition AUTONOME (cluster
-- jetable, tables du RAG de fixture-rag-retirer-index.sql). Commande (Git Bash, binaires PostgreSQL du PATH) :
--   D=$(mktemp -d) && initdb -D "$D/pg" -U postgres -A trust >/dev/null && pg_ctl -D "$D/pg" -o "-p 55433" -l "$D/log" -w start \
--   && createdb -h localhost -p 55433 -U postgres essai && for f in scripts/migration-rehearsal/bootstrap-pre.sql \
--      scripts/migration-rehearsal/fixture-rag-retirer-index.sql supabase/migrations/20261229_1_rag_documents_retirer_index.sql \
--      scripts/migration-rehearsal/assert-rag-retirer-index.sql; do psql -h localhost -p 55433 -U postgres -d essai \
--      -v ON_ERROR_STOP=1 -q -f "$f" || break; done; pg_ctl -D "$D/pg" -m fast stop
-- Couvre : retrait d'un document prêt et d'un document en échec (passages et tout ce qui en pend supprimés, document
-- remis en stock, ce qui doit rester reste), refus d'un document au bail vivant, reprise d'un bail expiré, doublons et
-- autres couches ignorés, bornes, droits.
DO $$
DECLARE
  v_a uuid; v_b uuid; v_c uuid; v_d uuid; v_e uuid; v_f uuid;
  v_r jsonb;
  v_n int;
  v_trop uuid[];

  p uuid; q uuid; i int; k int;
BEGIN
  INSERT INTO majordhome.rag_documents (couche, origine, empreinte, source_path, titre, document_type, marque, statut,
      priorite, nb_passages, decoupage_version, vecteurs_modele, generation_active, identification, enrichissement,
      enrichissement_version, signature, cout_usd)
    VALUES ('commune', 'releve', 'etag:a', 'x/a.pdf', 'Notice A (FR, ES, SV)', 'notice', 'PALAZZETTI', 'pret',
      2, 3, 3, 'openai/text-embedding-3-small', 4, 'faite', 'faite', 2, 'sha256:' || repeat('a', 64), 0.12)
    RETURNING id INTO v_a;
  INSERT INTO majordhome.rag_documents (couche, origine, empreinte, source_path, titre, document_type, marque, statut,
      essais, erreur, priorite, generation_active, generation_en_cours, reprendre_apres, identification)
    VALUES ('commune', 'releve', 'etag:b', 'x/b.pdf', 'Notice B', 'notice', 'PALAZZETTI', 'echec',
      3, 'traitement_interrompu', 1, 0, 1, now() + interval '1 day', 'a_faire')
    RETURNING id INTO v_b;
  INSERT INTO majordhome.rag_documents (couche, origine, empreinte, source_path, titre, document_type, marque, statut,
      priorite, generation_active, generation_en_cours, bail_jusqu_a, bail_jeton)
    VALUES ('commune', 'releve', 'etag:c', 'x/c.pdf', 'Notice C', 'notice', 'PALAZZETTI', 'en_cours',
      2, 1, 2, now() + interval '5 minutes', gen_random_uuid())
    RETURNING id INTO v_c;
  INSERT INTO majordhome.rag_documents (couche, origine, empreinte, source_path, titre, document_type, marque, statut, doublon_de)
    VALUES ('commune', 'releve', 'etag:d', 'x/d.pdf', 'Notice D', 'notice', 'PALAZZETTI', 'doublon', v_a)
    RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, statut, nb_passages)
    VALUES ('entreprise', gen_random_uuid(), 'md5:e', 'x/e.pdf', 'Document E', 'autre', 'pret', 1)
    RETURNING id INTO v_e;
  INSERT INTO majordhome.rag_documents (couche, origine, empreinte, source_path, titre, document_type, marque, statut, nb_passages)
    VALUES ('commune', 'releve', 'etag:f', 'x/f.pdf', 'Notice F', 'notice', 'INVICTA', 'pret', 1)
    RETURNING id INTO v_f;

  -- A : 3 passages complets ; B : 1 passage d'une génération en cours ; E et F : 1 passage chacun (doivent rester).
  FOR k IN 1..6 LOOP
    INSERT INTO majordhome.rag_passages (document_id, generation, ordre, contenu)
      VALUES ((ARRAY[v_a, v_a, v_a, v_b, v_e, v_f])[k], CASE WHEN k = 4 THEN 1 ELSE 4 END, k, 'passage ' || k)
      RETURNING id INTO p;
    INSERT INTO majordhome.rag_vecteurs VALUES (p, 'openai/text-embedding-3-small', ARRAY[0.1, 0.2]);
    INSERT INTO majordhome.rag_passage_enrichis VALUES (p, (SELECT document_id FROM majordhome.rag_passages WHERE id = p));
    INSERT INTO majordhome.rag_passage_cibles VALUES (p, 'modele:x');
    INSERT INTO majordhome.rag_passage_concepts VALUES (p, 'ramonage');
    INSERT INTO majordhome.rag_passage_references VALUES (p, 'DTU 24.1');
    FOR i IN 1..2 LOOP
      INSERT INTO majordhome.rag_passage_questions (passage_id, ordre, question) VALUES (p, i, 'question ' || i) RETURNING id INTO q;
      INSERT INTO majordhome.rag_question_vecteurs VALUES (q, 'openai/text-embedding-3-small', ARRAY[0.3]);
    END LOOP;
  END LOOP;
  -- un passage de F a pour parent un passage de A : le retrait de A le détache (SET NULL) sans le supprimer
  UPDATE majordhome.rag_passages SET parent_id = (SELECT id FROM majordhome.rag_passages WHERE document_id = v_a LIMIT 1)
   WHERE document_id = v_f;
  INSERT INTO majordhome.rag_sources (rag_document_id) VALUES (v_a), (v_a), (v_b), (v_f);
  INSERT INTO majordhome.rag_document_cibles VALUES (v_a, 'modele:x'), (v_b, 'marque:palazzetti');

  -- ── (a) bornes ───────────────────────────────────────────────────────────────────────────────────────────
  IF public.rag_documents_retirer_index(NULL) <> '{"documents":0,"passages":0}'::jsonb
     OR public.rag_documents_retirer_index(ARRAY[]::uuid[]) <> '{"documents":0,"passages":0}'::jsonb THEN
    RAISE EXCEPTION '(a) une liste vide ne retire rien';
  END IF;
  SELECT array_agg(gen_random_uuid()) INTO v_trop FROM generate_series(1, 51);
  BEGIN
    PERFORM public.rag_documents_retirer_index(v_trop);
    RAISE EXCEPTION '(a) plus de 50 documents doit être refusé';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- ── (b) un document au bail vivant fait tout refuser, sans rien toucher ─────────────────────────────────
  BEGIN
    PERFORM public.rag_documents_retirer_index(ARRAY[v_a, v_c]);
    RAISE EXCEPTION '(b) un document en cours (bail vivant) doit faire refuser l''appel';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  IF (SELECT count(*) FROM majordhome.rag_passages WHERE document_id = v_a) <> 3
     OR (SELECT statut FROM majordhome.rag_documents WHERE id = v_a) <> 'pret' THEN
    RAISE EXCEPTION '(b) un appel refusé ne doit rien avoir retiré';
  END IF;

  -- ── (c) retrait de A (prêt) et B (échec), plus D (doublon) et E (entreprise) ignorés ─────────────────────
  v_r := public.rag_documents_retirer_index(ARRAY[v_a, v_b, v_d, v_e]);
  IF v_r <> '{"documents":2,"passages":4}'::jsonb THEN RAISE EXCEPTION '(c) retour inattendu : %', v_r; END IF;

  IF EXISTS (SELECT 1 FROM majordhome.rag_passages WHERE document_id IN (v_a, v_b)) THEN RAISE EXCEPTION '(c) passages restants'; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_passages; -- E et F
  IF v_n <> 2 THEN RAISE EXCEPTION '(c) % passages au lieu de 2 (E et F doivent rester)', v_n; END IF;
  IF (SELECT count(*) FROM majordhome.rag_vecteurs) <> 2
     OR (SELECT count(*) FROM majordhome.rag_passage_questions) <> 4
     OR (SELECT count(*) FROM majordhome.rag_question_vecteurs) <> 4
     OR (SELECT count(*) FROM majordhome.rag_passage_enrichis) <> 2
     OR (SELECT count(*) FROM majordhome.rag_passage_cibles) <> 2
     OR (SELECT count(*) FROM majordhome.rag_passage_concepts) <> 2
     OR (SELECT count(*) FROM majordhome.rag_passage_references) <> 2 THEN
    RAISE EXCEPTION '(c) ce qui pend aux passages retirés doit partir avec eux, le reste rester';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passages WHERE document_id = v_f AND parent_id IS NOT NULL) THEN
    RAISE EXCEPTION '(c) le passage de F doit être détaché de son parent retiré';
  END IF;

  -- A remis en stock, ce qui ne se repaie pas reste
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_a
       AND d.statut = 'en_attente' AND d.priorite = 0 AND d.nb_passages = 0 AND d.erreur = 'retire_de_l_index'
       AND d.decoupage_version IS NULL AND d.vecteurs_modele IS NULL AND d.enrichissement IS NULL
       AND d.enrichissement_essais = 0 AND d.essais = 0 AND d.rendus = 0 AND d.reprendre_apres IS NULL
       AND d.bail_jeton IS NULL AND d.bail_jusqu_a IS NULL AND d.generation_en_cours IS NULL
       AND d.generation_active = 4 AND d.identification = 'faite' AND d.marque = 'PALAZZETTI'
       AND d.signature = 'sha256:' || repeat('a', 64) AND d.cout_usd = 0.12) THEN
    RAISE EXCEPTION '(c) A mal remis en stock : %', (SELECT to_jsonb(d) FROM majordhome.rag_documents d WHERE d.id = v_a);
  END IF;
  -- B : l'échec est effacé, la file ne le reprendra qu'à une priorité ≥ 1
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_b
       AND d.statut = 'en_attente' AND d.priorite = 0 AND d.essais = 0 AND d.reprendre_apres IS NULL
       AND d.generation_en_cours IS NULL AND d.generation_active = 0) THEN
    RAISE EXCEPTION '(c) B mal remis en stock';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.essai_generation_changee) THEN RAISE EXCEPTION '(c) la génération active ne doit pas bouger'; END IF;
  IF (SELECT count(*) FROM majordhome.rag_sources WHERE rag_document_id IN (v_a, v_b)) <> 3
     OR (SELECT count(*) FROM majordhome.rag_document_cibles WHERE document_id IN (v_a, v_b)) <> 2 THEN
    RAISE EXCEPTION '(c) sources et cibles du document doivent rester';
  END IF;
  IF (SELECT statut FROM majordhome.rag_documents WHERE id = v_d) <> 'doublon'
     OR (SELECT statut FROM majordhome.rag_documents WHERE id = v_e) <> 'pret'
     OR (SELECT statut FROM majordhome.rag_documents WHERE id = v_f) <> 'pret'
     OR (SELECT statut FROM majordhome.rag_documents WHERE id = v_c) <> 'en_cours' THEN
    RAISE EXCEPTION '(c) doublon, entreprise, document non visé et document en cours ne doivent pas bouger';
  END IF;

  -- ── (d) rappel : idempotent ; un bail expiré n'empêche pas le retrait ────────────────────────────────────
  IF public.rag_documents_retirer_index(ARRAY[v_a, v_b]) <> '{"documents":2,"passages":0}'::jsonb THEN
    RAISE EXCEPTION '(d) un second retrait ne retire plus aucun passage';
  END IF;
  UPDATE majordhome.rag_documents SET bail_jusqu_a = now() - interval '1 minute' WHERE id = v_c;
  -- appel d'abord, contrôle ensuite : dans un même IF, la sous-requête du statut serait lue avant l'appel
  v_r := public.rag_documents_retirer_index(ARRAY[v_c]);
  IF v_r <> '{"documents":1,"passages":0}'::jsonb OR (SELECT statut FROM majordhome.rag_documents WHERE id = v_c) <> 'en_attente' THEN
    RAISE EXCEPTION '(d) un document au bail expiré doit être retiré';
  END IF;

  -- ── (e) droits : service_role seul ───────────────────────────────────────────────────────────────────────
  IF has_function_privilege('anon', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION '(e) ouverte à anon ou authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.rag_documents_retirer_index(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION '(e) fermée à service_role';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'public.rag_documents_retirer_index(uuid[])'::regprocedure) THEN
    RAISE EXCEPTION '(e) SECURITY DEFINER attendu';
  END IF;

  RAISE NOTICE 'assert-rag-retirer-index : OK (bornes, refus au bail vivant, retrait et cascades, remise en stock, droits)';
END $$;
