-- assert-rag-documents.sql — vérifie 20261201_1_rag_documents.sql.
-- Mise en file par déclencheur (couche par nature du document, empreinte, dédoublonnage, priorité), retrait, accès
-- par couche sous un autre membre, RPC de l'ingestion (bail, générations, échecs), droits. Fixtures supprimées.
-- FIGÉ sur 20261201_1 : (b) « une notice déposée pour un appareil va en couche commune » n'est plus vrai après
-- 20261202_1 (portée « appareil » → dossier, assert-rag-portee-appareil.sql). Ne pas rejouer ce fichier après elle.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_autre uuid;
  v_hors uuid;
  v_admin_mayer uuid;
  v_membre_autre uuid;
  v_eq uuid;
  v_client uuid;
  v_modele uuid;
  v_modele_autre uuid;
  v_d1 uuid; v_d2 uuid; v_d3 uuid; v_d4 uuid; v_d5 uuid; v_d6 uuid; v_d7 uuid; v_d8 uuid;
  v_commun uuid; v_dossier uuid; v_entreprise uuid; v_depot uuid;
  v_n int;
  v_pris record;
  v_jeton uuid;
  v_gen int;
  v_ok boolean;
  f text;
BEGIN
  -- ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────────────
  SELECT o.id INTO v_autre FROM core.organizations o WHERE o.id <> v_mayer
    AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = o.id AND om.status = 'active') LIMIT 1;
  SELECT om.user_id INTO v_admin_mayer FROM core.organization_members om
    WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role = 'org_admin' LIMIT 1;
  SELECT om.user_id INTO v_membre_autre FROM core.organization_members om
    WHERE om.org_id = v_autre AND om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer) LIMIT 1;
  SELECT e.id, c.id INTO v_eq, v_client FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer LIMIT 1;
  IF v_autre IS NULL OR v_admin_mayer IS NULL OR v_membre_autre IS NULL OR v_eq IS NULL THEN
    RAISE EXCEPTION 'fixtures : autre org %, admin %, membre autre %, équipement %', v_autre, v_admin_mayer, v_membre_autre, v_eq;
  END IF;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
    VALUES (v_mayer, 'ASSERT', 'assert', 'assert-rag-1', 'R1', 'r1', 'Modèle assert', 'Assert') RETURNING id INTO v_modele;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
    VALUES (v_autre, 'ASSERT', 'assert', 'assert-rag-2', 'R1', 'r1', 'Modèle assert', 'Assert') RETURNING id INTO v_modele_autre;
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipments/' || v_eq || '/plaque.pdf', '{"eTag":"\"AAA111\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/maison.pdf', '{"eTag":"\"bbb222\""}'),
    ('product-documents', v_mayer || '/equipments/' || v_eq || '/notice-deposee.pdf', '{"eTag":"\"ccc333\""}');

  -- ── (a) notice relevée → commune, empreinte etag, priorité 0, origine releve ─────────────────────────────
  INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_mayer, 'ASSERT', 'notice', 'Notice assert', 'n.pdf', v_mayer || '/equipment-models/site/doc-ABC123.pdf', 'application/pdf', v_modele, '{"site":"x"}', 'modele')
    RETURNING id INTO v_d1;
  SELECT d.id INTO v_commun FROM majordhome.rag_documents d
    WHERE d.couche = 'commune' AND d.empreinte = 'etag:abc123' AND d.org_id IS NULL AND d.statut = 'en_attente'
      AND d.priorite = 0 AND d.origine = 'releve' AND d.apporte_par_org = v_mayer AND d.titre = 'Notice assert';
  -- (un document relevé garde son libellé : il vient du site du fabricant)
  IF v_commun IS NULL THEN RAISE EXCEPTION '(a) document commun attendu pour la notice relevée'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_id = v_d1 AND s.rag_document_id = v_commun AND s.org_id = v_mayer) THEN
    RAISE EXCEPTION '(a) source attendue';
  END IF;

  -- ── (b) autre + appareil → dossier du client ; autre + modèle → entreprise ; notice déposée → commune, priorité 1
  INSERT INTO majordhome.equipment_documents (org_id, document_type, file_name, storage_path, mime_type, scope, equipment_id)
    VALUES (v_mayer, 'autre', 'plaque.pdf', v_mayer || '/equipments/' || v_eq || '/plaque.pdf', 'application/pdf', 'appareil', v_eq) RETURNING id INTO v_d2;
  SELECT d.id INTO v_dossier FROM majordhome.rag_documents d
    WHERE d.couche = 'dossier' AND d.client_id = v_client AND d.org_id = v_mayer AND d.empreinte = 'md5:aaa111' AND d.priorite = 1 AND d.origine = 'depot';
  IF v_dossier IS NULL THEN RAISE EXCEPTION '(b) document de dossier attendu (client de l''équipement, empreinte md5)'; END IF;

  INSERT INTO majordhome.equipment_documents (org_id, brand, brand_key, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERT', 'assert', 'autre', 'maison.pdf', v_mayer || '/equipment-models/manuel/maison.pdf', 'application/pdf', 'marque') RETURNING id INTO v_d3;
  SELECT d.id INTO v_entreprise FROM majordhome.rag_documents d
    WHERE d.couche = 'entreprise' AND d.org_id = v_mayer AND d.client_id IS NULL AND d.empreinte = 'md5:bbb222';
  IF v_entreprise IS NULL THEN RAISE EXCEPTION '(b) document d''entreprise attendu'; END IF;

  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, scope, equipment_id)
    VALUES (v_mayer, 'ASSERT', 'Modèle 9', 'notice', 'Notice de M. DUPONT', 'notice DUPONT.pdf', v_mayer || '/equipments/' || v_eq || '/notice-deposee.pdf', 'application/pdf', 'appareil', v_eq) RETURNING id INTO v_d4;
  SELECT d.id INTO v_depot FROM majordhome.rag_documents d
    WHERE d.couche = 'commune' AND d.org_id IS NULL AND d.client_id IS NULL AND d.empreinte = 'md5:ccc333' AND d.priorite = 1 AND d.origine = 'depot';
  IF v_depot IS NULL THEN RAISE EXCEPTION '(b) une notice déposée pour un appareil va en couche commune, priorité 1'; END IF;
  -- titre d'un dépôt commun : type + marque + modèle, jamais le libellé ni le nom de fichier saisis
  IF (SELECT titre FROM majordhome.rag_documents WHERE id = v_depot) <> 'Notice ASSERT Modèle 9' THEN
    RAISE EXCEPTION '(b) titre d''un dépôt commun : %', (SELECT titre FROM majordhome.rag_documents WHERE id = v_depot);
  END IF;

  -- pas un PDF : rien ; objet introuvable : echec « objet_introuvable »
  INSERT INTO majordhome.equipment_documents (org_id, document_type, file_name, storage_path, mime_type, scope, equipment_id)
    VALUES (v_mayer, 'autre', 'photo.jpg', v_mayer || '/equipments/' || v_eq || '/photo.jpg', 'image/jpeg', 'appareil', v_eq) RETURNING id INTO v_d5;
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_id = v_d5) THEN RAISE EXCEPTION '(b) une image ne se met pas en file'; END IF;
  INSERT INTO majordhome.equipment_documents (org_id, document_type, file_name, storage_path, mime_type, scope, equipment_id)
    VALUES (v_mayer, 'notice', 'absente.pdf', v_mayer || '/equipments/' || v_eq || '/absente.pdf', 'application/pdf', 'appareil', v_eq) RETURNING id INTO v_d6;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_d6 AND d.statut = 'echec' AND d.erreur = 'objet_introuvable' AND d.empreinte LIKE 'chemin:%') THEN
    RAISE EXCEPTION '(b) objet introuvable : echec attendu';
  END IF;

  -- ── (c) même fichier, deux lignes et deux entreprises → un seul document, trois sources ─────────────────
  INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_mayer, 'ASSERT', 'procedure', 'Autre libellé', 'n.pdf', v_mayer || '/equipment-models/site/doc-abc123.pdf', 'application/pdf', v_modele, '{"site":"x"}', 'modele')
    RETURNING id INTO v_d7;
  INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_autre, 'ASSERT', 'notice', 'n.pdf', v_autre || '/equipment-models/site/doc-abc123.pdf', 'application/pdf', v_modele_autre, '{"site":"x"}', 'modele')
    RETURNING id INTO v_d8;
  SELECT count(*) INTO v_n FROM majordhome.rag_documents d WHERE d.empreinte = 'etag:abc123';
  IF v_n <> 1 THEN RAISE EXCEPTION '(c) un seul document attendu pour le même fichier, % trouvés', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_sources s WHERE s.rag_document_id = v_commun;
  IF v_n <> 3 THEN RAISE EXCEPTION '(c) trois sources attendues, %', v_n; END IF;
  IF (SELECT apporte_par_org FROM majordhome.rag_documents WHERE id = v_commun) IS DISTINCT FROM v_mayer THEN
    RAISE EXCEPTION '(c) apporte_par_org ne change pas';
  END IF;

  -- ── (e) accès par couche (avant les retraits) ────────────────────────────────────────────────────────────
  INSERT INTO majordhome.rag_passages (document_id, couche, org_id, client_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
  VALUES (v_commun, 'commune', NULL, NULL, 0, 0, 1, 1, 'commun fêlée', '[Document : n] [Page 1]' || E'\n' || 'commun fêlée'),
         (v_dossier, 'dossier', v_mayer, v_client, 0, 0, 1, 1, 'dossier', 'dossier'),
         (v_entreprise, 'entreprise', v_mayer, NULL, 0, 0, 1, 1, 'entreprise', 'entreprise');
  -- recherche sans accent : « felee » retrouve « fêlée »
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_passages p WHERE p.document_id = v_commun
                 AND p.fts @@ websearch_to_tsquery('majordhome.rag_fr', '"felee"')) THEN
    RAISE EXCEPTION '(e) la recherche par mots doit ignorer les accents';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_membre_autre::text, true); -- stub auth.uid() du harnais
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre_autre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id IN (v_dossier, v_entreprise);
  IF v_n <> 0 THEN RAISE EXCEPTION '(e) un membre d''une autre entreprise voit % passage(s) de Mayer', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_documents d WHERE d.id IN (v_dossier, v_entreprise);
  IF v_n <> 0 THEN RAISE EXCEPTION '(e) un membre d''une autre entreprise voit % document(s) de Mayer', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id = v_commun;
  IF v_n <> 1 THEN RAISE EXCEPTION '(e) la couche commune est visible de tout membre (% vu)', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_sources s WHERE s.org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(e) sources de Mayer visibles d''une autre entreprise'; END IF;
  v_ok := false;
  BEGIN
    INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
      VALUES (v_commun, 'commune', 0, 9, 1, 1, 'x', 'x');
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(e) authenticated ne doit pas écrire de passage'; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_admin_mayer::text, true); -- stub auth.uid() du harnais
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mayer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id IN (v_commun, v_dossier, v_entreprise);
  IF v_n <> 3 THEN RAISE EXCEPTION '(e) un administrateur de Mayer voit ses trois couches (% vu)', v_n; END IF;
  RESET ROLE;

  -- Membre d'une organisation d'une AUTRE application de l'instance (aucune ligne majordhome.organizations) :
  -- la couche commune ne lui est pas ouverte. Sans une telle personne dans la photo, l'assertion est sautée, et dite.
  SELECT om.user_id INTO v_hors FROM core.organization_members om
    WHERE om.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM core.organization_members m2
                      JOIN majordhome.organizations mo ON mo.core_org_id = m2.org_id
                      WHERE m2.user_id = om.user_id AND m2.status = 'active') LIMIT 1;
  IF v_hors IS NULL THEN
    RAISE NOTICE '(e) aucun membre hors Majord''home dans la photo : assertion « couche commune fermée aux autres applications » sautée';
  ELSE
    PERFORM set_config('request.jwt.claim.sub', v_hors::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_hors, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id = v_commun;
    IF v_n <> 0 THEN RAISE EXCEPTION '(e) un membre d''une autre application voit la couche commune (% vu)', v_n; END IF;
    RESET ROLE;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_passages;
  IF v_n <> 0 THEN RAISE EXCEPTION '(e) sans utilisateur, aucun passage (% vu)', v_n; END IF;
  RESET ROLE;

  FOREACH f IN ARRAY ARRAY['majordhome.rag_documents', 'majordhome.rag_passages', 'majordhome.rag_sources', 'majordhome.rag_ingestion_runs'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') OR has_table_privilege('authenticated', f, 'INSERT')
       OR has_table_privilege('authenticated', f, 'UPDATE') OR has_table_privilege('authenticated', f, 'DELETE') THEN
      RAISE EXCEPTION '(e) droits trop larges sur %', f;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'majordhome.rag_ingestion_runs', 'SELECT') THEN RAISE EXCEPTION '(e) journal lisible'; END IF;
  IF has_table_privilege('authenticated', 'majordhome.rag_copies_a_purger', 'SELECT') OR has_table_privilege('anon', 'majordhome.rag_copies_a_purger', 'SELECT') THEN
    RAISE EXCEPTION '(e) liste des copies à purger lisible';
  END IF;
  -- une ligne commune ne montre ni qui l'a apportée, ni son chemin d'origine, ni l'erreur, ni le coût
  FOREACH f IN ARRAY ARRAY['apporte_par_org', 'source_path', 'source_bucket', 'erreur', 'cout_usd', 'empreinte', 'origine'] LOOP
    IF has_column_privilege('authenticated', 'majordhome.rag_documents', f, 'SELECT') THEN
      RAISE EXCEPTION '(e) colonne % de rag_documents lisible par authenticated', f;
    END IF;
  END LOOP;
  IF NOT has_column_privilege('authenticated', 'majordhome.rag_documents', 'titre', 'SELECT') THEN RAISE EXCEPTION '(e) titre doit rester lisible'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'documents_communs_lecture'
             AND ('anon' = ANY (roles) OR 'public' = ANY (roles))) THEN
    RAISE EXCEPTION '(e) l''espace commun ne doit pas être lisible sans compte';
  END IF;

  -- ── (f) prendre : bail, priorité, couches, échecs ───────────────────────────────────────────────────────
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_commun) THEN
    RAISE EXCEPTION '(f) priorité 0 : jamais pris par défaut';
  END IF;
  UPDATE majordhome.rag_documents SET statut = 'en_attente', bail_jusqu_a = NULL WHERE id = v_depot; -- pris ci-dessus
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20, 0) p WHERE p.id = v_commun;
  IF v_pris.id IS NULL OR v_pris.jeton IS NULL OR v_pris.generation <> 1 THEN RAISE EXCEPTION '(f) prise attendue, génération 1 : %', v_pris; END IF;
  v_jeton := v_pris.jeton; v_gen := v_pris.generation;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20, 0) p WHERE p.id = v_commun) THEN
    RAISE EXCEPTION '(f) un document sous bail n''est pas repris';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20, 0) p WHERE p.couche <> 'commune') THEN
    RAISE EXCEPTION '(f) seules les couches demandées sont prises';
  END IF;
  UPDATE majordhome.rag_documents SET bail_jusqu_a = now() - interval '1 second' WHERE id = v_commun;
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20, 0) p WHERE p.id = v_commun;
  IF v_pris.id IS NULL OR v_pris.jeton = v_jeton OR v_pris.generation <> v_gen THEN
    RAISE EXCEPTION '(f) bail expiré : repris avec un nouveau jeton et la même génération : %', v_pris;
  END IF;
  v_jeton := v_pris.jeton;

  -- ── (g) écrire, terminer, générations ───────────────────────────────────────────────────────────────────
  v_ok := false;
  BEGIN
    PERFORM public.rag_passages_ecrire(v_commun, gen_random_uuid(), v_gen, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '55000' THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(g) mauvais jeton : bail_perdu attendu'; END IF;
  v_n := public.rag_passages_ecrire(v_commun, v_jeton, v_gen,
    '[{"ordre":0,"page_debut":1,"page_fin":1,"contenu":"a","contenu_indexe":"a"},{"ordre":1,"page_debut":2,"page_fin":3,"titre_section":"S","contenu":"b","contenu_indexe":"b"}]'::jsonb, true);
  IF v_n <> 2 THEN RAISE EXCEPTION '(g) 2 passages écrits attendus, %', v_n; END IF;
  -- rejouer le même lot ne duplique rien
  PERFORM public.rag_passages_ecrire(v_commun, v_jeton, v_gen, '[{"ordre":1,"page_debut":2,"page_fin":3,"contenu":"b2","contenu_indexe":"b2"}]'::jsonb);
  SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id = v_commun AND p.generation = v_gen;
  IF v_n <> 2 THEN RAISE EXCEPTION '(g) lot rejoué : toujours 2 passages, %', v_n; END IF;
  -- tant que le document n'est pas prêt, l'ancienne génération reste la seule active
  IF (SELECT generation_active FROM majordhome.rag_documents WHERE id = v_commun) <> 0 THEN RAISE EXCEPTION '(g) génération active changée trop tôt'; END IF;
  PERFORM public.rag_document_terminer(v_commun, v_jeton, 'pret', v_gen, NULL, 0.01, 'etag_abc123.pdf', 1, 'openai/text-embedding-3-small');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_commun AND d.statut = 'pret' AND d.generation_active = v_gen
                 AND d.generation_en_cours IS NULL AND d.nb_passages = 2 AND d.bail_jeton IS NULL AND d.cout_usd = 0.01
                 AND d.storage_path = 'etag_abc123.pdf' AND d.decoupage_version = 1) THEN
    RAISE EXCEPTION '(g) état « pret » inattendu';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passages p WHERE p.document_id = v_commun AND p.generation <> v_gen) THEN
    RAISE EXCEPTION '(g) les passages de l''ancienne génération doivent disparaître';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20, 0) p WHERE p.id = v_commun) THEN
    RAISE EXCEPTION '(g) un document prêt n''est pas repris';
  END IF;

  -- échec : essais + 1, repris après 24 h seulement, plus du tout au 3ᵉ ; la génération active reste
  UPDATE majordhome.rag_documents SET statut = 'en_attente', bail_jusqu_a = NULL WHERE id = v_depot; -- pris par les appels de (f)
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
  IF v_pris.id IS NULL THEN RAISE EXCEPTION '(g) le document déposé (priorité 1) doit être pris'; END IF;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'echec', NULL, 'pdf_illisible');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_depot AND d.statut = 'echec' AND d.essais = 1 AND d.erreur = 'pdf_illisible') THEN
    RAISE EXCEPTION '(g) échec attendu';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot) THEN RAISE EXCEPTION '(g) échec récent repris'; END IF;
  UPDATE majordhome.rag_documents SET termine_at = now() - interval '25 hours' WHERE id = v_depot;
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
  IF v_pris.id IS NULL THEN RAISE EXCEPTION '(g) échec de plus de 24 h : repris'; END IF;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'en_attente');
  IF (SELECT statut FROM majordhome.rag_documents WHERE id = v_depot) <> 'en_attente' THEN RAISE EXCEPTION '(g) rendu à la file attendu'; END IF;
  -- rendu pour le budget : suite normale, ni raison ni compteur, repris 20 s plus tard (pas dans le même passage)
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_depot AND d.rendus = 0
                 AND d.reprendre_apres BETWEEN now() AND now() + interval '30 seconds') THEN
    RAISE EXCEPTION '(g) rendu « budget » : reprise 20 s plus tard, sans compter';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot) THEN
    RAISE EXCEPTION '(g) un document rendu n''est pas repris avant son heure';
  END IF;
  -- panne passagère : raison notée, reprise repoussée de 5 min × rendus ; au 12ᵉ rendu, échec visible
  UPDATE majordhome.rag_documents SET reprendre_apres = NULL WHERE id = v_depot;
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'en_attente', NULL, 'vecteurs_indisponibles');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_depot AND d.statut = 'en_attente' AND d.rendus = 1
                 AND d.erreur = 'vecteurs_indisponibles' AND d.reprendre_apres > now() + interval '4 minutes') THEN
    RAISE EXCEPTION '(g) panne passagère : raison, compteur et report attendus';
  END IF;
  UPDATE majordhome.rag_documents SET reprendre_apres = NULL, rendus = 11 WHERE id = v_depot;
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'en_attente', NULL, 'vecteurs_indisponibles');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_depot AND d.statut = 'echec' AND d.erreur = 'vecteurs_indisponibles' AND d.rendus = 0) THEN
    RAISE EXCEPTION '(g) 12ᵉ rendu : le document passe en échec';
  END IF;
  -- copie disparue : p_storage_path = '' l'efface (elle sera refaite)
  UPDATE majordhome.rag_documents SET statut = 'en_attente', essais = 0, termine_at = NULL, storage_path = 'md5_ccc333.pdf' WHERE id = v_depot;
  SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'en_cours', NULL, NULL, NULL, '');
  IF (SELECT storage_path FROM majordhome.rag_documents WHERE id = v_depot) IS NOT NULL THEN RAISE EXCEPTION '(g) copie notée non effacée'; END IF;
  PERFORM public.rag_document_terminer(v_depot, v_pris.jeton, 'en_attente');
  UPDATE majordhome.rag_documents SET reprendre_apres = NULL WHERE id = v_depot;
  -- traitement interrompu (edge tuée, erreur inattendue : personne ne rend le document, le bail expire) : chaque
  -- reprise d'un bail expiré compte ; à la troisième, le document n'est plus repris, il passe en échec avec sa raison.
  FOR v_n IN 1..3 LOOP
    SELECT * INTO v_pris FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot;
    IF v_pris.id IS NULL THEN RAISE EXCEPTION '(g) bail expiré : reprise % attendue', v_n; END IF;
    IF (SELECT rendus FROM majordhome.rag_documents WHERE id = v_depot) <> (v_n - 1) * 4 THEN
      RAISE EXCEPTION '(g) bail expiré : la reprise % doit compter (rendus = %)', v_n, (SELECT rendus FROM majordhome.rag_documents WHERE id = v_depot);
    END IF;
    UPDATE majordhome.rag_documents SET bail_jusqu_a = now() - interval '1 minute' WHERE id = v_depot;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot) THEN
    RAISE EXCEPTION '(g) un document interrompu trois fois ne doit plus être repris';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_depot AND d.statut = 'echec'
                 AND d.erreur = 'traitement_interrompu' AND d.essais = 1 AND d.bail_jeton IS NULL AND d.rendus = 0) THEN
    RAISE EXCEPTION '(g) document interrompu trois fois : échec « traitement_interrompu » attendu';
  END IF;
  UPDATE majordhome.rag_documents SET statut = 'en_attente', essais = 0, termine_at = NULL, erreur = NULL WHERE id = v_depot;
  UPDATE majordhome.rag_documents SET statut = 'echec', essais = 3, termine_at = now() - interval '25 hours' WHERE id = v_depot;
  IF EXISTS (SELECT 1 FROM public.rag_document_prendre(ARRAY['commune'], 20) p WHERE p.id = v_depot) THEN RAISE EXCEPTION '(g) 3 essais : plus de reprise'; END IF;

  -- ── (i) priorité relevée par les sources de l'org ; rattrapage ──────────────────────────────────────────
  UPDATE majordhome.rag_documents SET statut = 'en_attente', priorite = 0 WHERE id = v_commun;
  IF public.rag_document_prioriser(v_autre, ARRAY[v_d1]) <> 0 THEN RAISE EXCEPTION '(i) une source d''une autre org ne relève rien'; END IF;
  -- (l'appel et la relecture sont deux instructions : dans la même, la relecture verrait l'état d'avant)
  v_n := public.rag_document_prioriser(v_mayer, ARRAY[v_d1]);
  IF v_n <> 1 OR (SELECT priorite FROM majordhome.rag_documents WHERE id = v_commun) <> 2 THEN
    RAISE EXCEPTION '(i) priorité 2 attendue (% relevé)', v_n;
  END IF;
  DELETE FROM majordhome.rag_sources WHERE source_id = v_d7;
  v_n := public.rag_rattraper_sources(5000);
  IF v_n < 1 OR NOT EXISTS (SELECT 1 FROM majordhome.rag_sources WHERE source_id = v_d7 AND rag_document_id = v_commun) THEN
    RAISE EXCEPTION '(i) rattrapage attendu (% rattrapé)', v_n;
  END IF;

  -- ── (d) retraits ────────────────────────────────────────────────────────────────────────────────────────
  DELETE FROM majordhome.equipment_documents WHERE id = v_d7;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_commun) THEN RAISE EXCEPTION '(d) un document commun reste'; END IF;
  DELETE FROM majordhome.equipment_documents WHERE id IN (v_d1, v_d8);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_commun) THEN RAISE EXCEPTION '(d) un document commun reste, même sans source'; END IF;
  DELETE FROM majordhome.equipment_documents WHERE id = v_d2;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_dossier) OR EXISTS (SELECT 1 FROM majordhome.rag_passages WHERE document_id = v_dossier) THEN
    RAISE EXCEPTION '(d) un document de dossier part avec sa source';
  END IF;

  -- ── (k) type corrigé : le document change de couche ; dépôt commun supprimé : il part, sa copie est à purger ──
  UPDATE majordhome.rag_documents SET statut = 'pret', essais = 0, storage_path = 'md5_ccc333.pdf' WHERE id = v_depot;
  UPDATE majordhome.equipment_documents SET document_type = 'autre' WHERE id = v_d4;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_depot) THEN
    RAISE EXCEPTION '(k) une notice déposée reclassée « autre » ne reste pas en couche commune';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_copies_a_purger WHERE storage_path = 'md5_ccc333.pdf') THEN
    RAISE EXCEPTION '(k) la copie commune d''un document retiré doit être notée à purger';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_d4 AND d.couche = 'dossier' AND d.client_id = v_client AND d.titre = 'Notice de M. DUPONT') THEN
    RAISE EXCEPTION '(k) le document reclassé doit entrer dans le dossier du client';
  END IF;
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id = v_d4;
  SELECT d.id INTO v_depot FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
    WHERE s.source_id = v_d4 AND d.couche = 'commune';
  IF v_depot IS NULL OR EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.couche = 'dossier' AND d.empreinte = 'md5:ccc333') THEN
    RAISE EXCEPTION '(k) retour en « notice » : de nouveau commun, plus rien au dossier';
  END IF;
  IF public.rag_copies_purger(NULL, 10) IS DISTINCT FROM ARRAY['md5_ccc333.pdf'] THEN RAISE EXCEPTION '(k) liste des copies à purger attendue'; END IF;
  IF cardinality(public.rag_copies_purger(ARRAY['md5_ccc333.pdf'], 10)) <> 0 THEN RAISE EXCEPTION '(k) copie confirmée supprimée : liste vide attendue'; END IF;
  DELETE FROM majordhome.equipment_documents WHERE id = v_d4;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_depot) THEN
    RAISE EXCEPTION '(k) un document commun déposé à la main part avec sa dernière source';
  END IF;

  -- ── (j) retrait de la couche commune ; journal ─────────────────────────────────────────────────────────
  IF public.rag_document_retirer_commun(v_commun) IS DISTINCT FROM 'etag_abc123.pdf' THEN
    RAISE EXCEPTION '(j) retrait commun : chemin de la copie attendu';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passages WHERE document_id = v_commun) THEN
    RAISE EXCEPTION '(j) retrait commun : passages supprimés attendus';
  END IF;
  v_ok := false;
  BEGIN PERFORM public.rag_document_retirer_commun(v_entreprise); EXCEPTION WHEN SQLSTATE 'P0002' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(j) retirer_commun ne touche pas une autre couche'; END IF;
  PERFORM public.rag_ingestion_noter(now(), 2, 1, '{"x":1}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_ingestion_runs WHERE traites = 2 AND erreurs = 1) THEN RAISE EXCEPTION '(j) journal attendu'; END IF;

  -- ── (h) droits des fonctions ───────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY[
    'public.rag_rattraper_sources(integer)', 'public.rag_document_prendre(text[], integer, integer)',
    'public.rag_passages_ecrire(uuid, uuid, integer, jsonb, boolean)',
    'public.rag_document_terminer(uuid, uuid, text, integer, text, numeric, text, integer, text)',
    'public.rag_document_prioriser(uuid, uuid[])', 'public.rag_document_retirer_commun(uuid)',
    'public.rag_copies_purger(text[], integer)', 'majordhome.rag_detacher_source(text, uuid)',
    'public.rag_ingestion_noter(timestamp with time zone, integer, integer, jsonb)',
    'majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, integer)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(h) % ouverte à anon ou authenticated', f;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'majordhome.rag_peut_lire(text, uuid, uuid)', 'EXECUTE') THEN RAISE EXCEPTION '(h) rag_peut_lire ouverte à anon'; END IF;
  IF NOT has_function_privilege('service_role', 'public.rag_document_prendre(text[], integer, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '(h) service_role doit exécuter les RPC';
  END IF;

  -- ── Nettoyage ──────────────────────────────────────────────────────────────────────────────────────────
  DELETE FROM majordhome.equipment_documents WHERE id IN (v_d3, v_d5, v_d6);
  DELETE FROM majordhome.rag_documents WHERE id = v_entreprise OR empreinte LIKE 'chemin:%absente.pdf';
  DELETE FROM majordhome.rag_copies_a_purger WHERE storage_path IN ('md5_ccc333.pdf', 'etag_abc123.pdf');
  DELETE FROM majordhome.equipment_models WHERE id IN (v_modele, v_modele_autre);
  DELETE FROM storage.objects WHERE bucket_id = 'product-documents' AND name LIKE v_mayer || '/equip%' AND metadata->>'eTag' IN ('"AAA111"', '"bbb222"', '"ccc333"');
  DELETE FROM majordhome.rag_ingestion_runs WHERE detail = '{"x":1}'::jsonb;
  RAISE NOTICE 'assert-rag-documents : OK (a)-(k)';
END $$;
