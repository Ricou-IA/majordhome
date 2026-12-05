-- assert-rag-identification.sql — vérifie 20261207_2_rag_identification.sql (après 20261207_1_reference_commune.sql).
-- Fiche d'identité d'un document du RAG (cibles), dépôt de l'éditeur (source sans entreprise), file d'identification
-- (bail, jeton, essais), file de validation de l'éditeur (documents communs seulement), propositions d'ajout sans
-- document ni organisation, journal en ajout seul, rag_detacher_source face à une source « editeur ».
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20261203_3, 20261205_1, 20261207_1, 20261207_2 (et 20261207_3, sans effet ici). Les écarts lèvent une exception → run.mjs
-- sort en ECHEC. Fixtures annulées (ROLLBACK : le journal refuse DELETE).
BEGIN;
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_membre uuid; v_membre2 uuid; v_inconnu uuid := gen_random_uuid();
  v_em uuid;
  v_l_rel uuid; v_l_dep uuid; v_l_dep2 uuid;
  v_d_rel uuid; v_d_ed uuid; v_d_ed3 uuid; v_d_ent uuid; v_d_dep uuid; v_d_dep2 uuid;
  v_c_ent uuid; v_c_linx uuid; v_c_blade_rel uuid; v_c_tiny uuid;
  v_p_evo uuid; v_p_linx uuid; v_p_tele uuid;
  v_jeton uuid; v_jeton_rel uuid;
  r jsonb; v_rec record; v_n int; v_txt text; ok boolean; f text;
  v_d_bib uuid; v_em_tiny uuid; v_em_evo uuid; v_doc jsonb;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_p4 uuid; v_p5 uuid; v_d_conn uuid;
BEGIN
  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_membre FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_membre2 FROM core.organization_members om
   WHERE om.org_id = v_org2 AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id = v_mayer) LIMIT 1;
  IF v_org2 IS NULL OR v_membre IS NULL OR v_membre2 IS NULL THEN
    RAISE EXCEPTION 'fixtures : seconde organisation %, membre Mayer %, membre de l''autre %', v_org2, v_membre, v_membre2;
  END IF;

  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle','assertid','libelle','AssertId')),
    'modeles', jsonb_build_array(
      jsonb_build_object('cle','assertid_cherie','marque','assertid','libelle','Cherie','metier','poele','est_famille',true),
      jsonb_build_object('cle','assertid_blade','marque','assertid','libelle','Blade','metier','poele','releve_cle','assertid:src-id-1'),
      jsonb_build_object('cle','assertid_tiny','marque','assertid','libelle','Tiny','metier','poele')),
    'electroniques', jsonb_build_array(jsonb_build_object('cle','assertid_linx','libelle','Linx LX','fabricant','Linx')),
    'composants', jsonb_build_array(jsonb_build_object('cle','assertid_radio','nature','radiocommande','libelle','Radio'))));

  -- document relevé chez le fabricant, rattaché à un modèle relié à la référence
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, origin)
    VALUES (v_mayer, 'ASSERTID', 'assertid', 'src-id-1', 'R1', 'r1', 'Blade', 'Blade', 'releve_fabricant') RETURNING id INTO v_em;
  IF (SELECT ref_modele FROM majordhome.equipment_models WHERE id = v_em) IS DISTINCT FROM 'assertid_blade' THEN
    RAISE EXCEPTION 'fixtures : equipment_models non rattaché à la référence';
  END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_mayer, 'ASSERTID', 'Blade', 'notice', 'Notice Blade', 'n.pdf', v_mayer || '/equipment-models/site/doc-ASSERTIDREL.pdf', 'application/pdf', v_em, '{"site":"x"}', 'modele')
    RETURNING id INTO v_l_rel;
  SELECT s.rag_document_id INTO v_d_rel FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = v_l_rel;
  IF v_d_rel IS NULL THEN RAISE EXCEPTION 'fixtures : document relevé non mis en file'; END IF;

  -- ── (1) droits ──────────────────────────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.rag_editeur_deposer(text, text, text, text, jsonb, text)',
                           'public.rag_identification_prendre(integer)',
                           'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)',
                           'public.rag_identification_relancer(integer)',
                           'public.reference_validation_lister(integer, uuid)',
                           'public.reference_validation_agir(text, uuid, jsonb, text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(1) % ouverte à anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(1) % fermée à service_role', f; END IF;
  END LOOP;
  FOR v_rec IN SELECT p.oid::regprocedure::text AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'majordhome' AND p.proname IN ('ref_cible_existe', 'reference_journal_ajout_seul') LOOP
    IF has_function_privilege('anon', v_rec.sig, 'EXECUTE') OR has_function_privilege('authenticated', v_rec.sig, 'EXECUTE') THEN
      RAISE EXCEPTION '(1) % ouverte à anon ou authenticated', v_rec.sig;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['rag_document_cibles', 'ref_propositions', 'reference_journal'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'majordhome' AND c.relname = f AND c.relrowsecurity) THEN
      RAISE EXCEPTION '(1) RLS inactive ou table absente : %', f;
    END IF;
    IF has_table_privilege('anon', 'majordhome.' || f, 'SELECT') THEN RAISE EXCEPTION '(1) anon lit %', f; END IF;
    IF has_table_privilege('authenticated', 'majordhome.' || f, 'INSERT') OR has_table_privilege('authenticated', 'majordhome.' || f, 'UPDATE')
       OR has_table_privilege('authenticated', 'majordhome.' || f, 'DELETE') THEN
      RAISE EXCEPTION '(1) authenticated écrit %', f;
    END IF;
    IF NOT has_table_privilege('service_role', 'majordhome.' || f, 'SELECT') THEN RAISE EXCEPTION '(1) service_role sans SELECT sur %', f; END IF;
  END LOOP;
  -- les cibles se lisent (RLS) par colonne : jamais `decide_par`, le nom de l'opérateur de l'éditeur
  IF NOT has_column_privilege('authenticated', 'majordhome.rag_document_cibles', 'cible', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'majordhome.rag_document_cibles', 'decide_at', 'SELECT') THEN
    RAISE EXCEPTION '(1) les cibles se lisent (RLS)';
  END IF;
  IF has_column_privilege('authenticated', 'majordhome.rag_document_cibles', 'decide_par', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_document_cibles', 'SELECT') THEN
    RAISE EXCEPTION '(1) decide_par (nom de l''opérateur) lisible par authenticated';
  END IF;
  IF has_function_privilege('anon', 'majordhome.ref_proposition_couverte(text, text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.ref_proposition_couverte(text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '(1) ref_proposition_couverte ouverte à anon ou authenticated';
  END IF;
  IF has_table_privilege('authenticated', 'majordhome.ref_propositions', 'SELECT') OR has_table_privilege('authenticated', 'majordhome.reference_journal', 'SELECT') THEN
    RAISE EXCEPTION '(1) propositions et journal : éditeur seul (service_role)';
  END IF;
  -- colonnes de rag_documents : la file d'identification n'est pas lisible par authenticated
  IF has_column_privilege('authenticated', 'majordhome.rag_documents', 'identification_jeton', 'SELECT')
     OR has_column_privilege('authenticated', 'majordhome.rag_documents', 'indice', 'SELECT') THEN
    RAISE EXCEPTION '(1) identification_jeton / indice lisibles par authenticated';
  END IF;

  -- ── (2) contraintes : types, origine, source sans entreprise seulement pour l'éditeur ────────────────────────
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type) VALUES ('commune', 'x:type', 'p', 't', 'xyz');
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(2) un type hors liste doit être refusé'; END IF;
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, origine) VALUES ('commune', 'x:orig', 'p', 't', 'notice', 'inconnue');
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(2) une origine hors liste doit être refusée'; END IF;
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id) VALUES (v_d_rel, 'equipment_document', gen_random_uuid(), NULL);
  EXCEPTION WHEN check_violation OR not_null_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(2) une source d''entreprise sans entreprise doit être refusée'; END IF;
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id) VALUES (v_d_rel, 'editeur', gen_random_uuid(), v_mayer);
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(2) une source de l''éditeur avec une entreprise doit être refusée'; END IF;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, label, file_name, storage_path, mime_type, equipment_model_id, source, scope)
    VALUES (v_mayer, 'ASSERTID', 'Blade', 'bulletin', 'Circulaire', 'c.pdf', v_mayer || '/equipment-models/site/doc-ASSERTIDBUL.pdf', 'application/pdf', v_em, '{"site":"x"}', 'modele');
  IF NOT EXISTS (SELECT 1 FROM majordhome.equipment_documents WHERE document_type = 'bulletin' AND label = 'Circulaire') THEN
    RAISE EXCEPTION '(2) le type bulletin doit être accepté sur equipment_documents';
  END IF;

  -- ── (3) dépôt de l'éditeur : document commun sans entreprise, source « editeur » ; rejoué : rien de créé ──────
  r := public.rag_editeur_deposer('sha256:assertid-ed1', 'VUE ECLATEE _ BLADE', 'editeur/assertid-ed1.pdf', 'a_identifier',
         '{"chemin":"VUES ECLATEES/VUE ECLATEE _ BLADE.pdf","nom_fichier":"VUE ECLATEE _ BLADE.pdf","marque":"assertid"}'::jsonb, 'assertid');
  v_d_ed := (r->>'document_id')::uuid;
  IF (r->>'cree')::boolean IS NOT TRUE OR v_d_ed IS NULL THEN RAISE EXCEPTION '(3) premier dépôt : %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_ed AND d.couche = 'commune' AND d.org_id IS NULL
                   AND d.client_id IS NULL AND d.apporte_par_org IS NULL AND d.origine = 'editeur'
                   AND d.source_bucket = 'documents-communs' AND d.source_path = 'editeur/assertid-ed1.pdf'
                   AND d.storage_path = 'editeur/assertid-ed1.pdf' AND d.priorite = 1 AND d.document_type = 'a_identifier'
                   AND d.marque = 'assertid' AND d.identification = 'a_faire' AND d.indice->>'chemin' = 'VUES ECLATEES/VUE ECLATEE _ BLADE.pdf') THEN
    RAISE EXCEPTION '(3) document de l''éditeur mal posé';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.rag_document_id = v_d_ed AND s.source_type = 'editeur'
                   AND s.org_id IS NULL AND s.source_id = md5('sha256:assertid-ed1')::uuid) THEN
    RAISE EXCEPTION '(3) source editeur attendue, sans entreprise';
  END IF;
  r := public.rag_editeur_deposer('sha256:assertid-ed1', 'VUE ECLATEE _ BLADE', 'editeur/assertid-ed1.pdf', 'a_identifier', NULL, 'assertid');
  IF (r->>'cree')::boolean IS DISTINCT FROM false OR (r->>'document_id')::uuid IS DISTINCT FROM v_d_ed THEN RAISE EXCEPTION '(3) dépôt rejoué : %', r; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_documents d WHERE d.empreinte = 'sha256:assertid-ed1';
  IF v_n <> 1 THEN RAISE EXCEPTION '(3) dépôt rejoué : % documents', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_sources s WHERE s.rag_document_id = v_d_ed;
  IF v_n <> 1 THEN RAISE EXCEPTION '(3) dépôt rejoué : % sources', v_n; END IF;
  -- document existant d'une autre origine : il garde son origine et reçoit seulement la source
  r := public.rag_editeur_deposer('etag:assertidrel', 'Notice Blade (éditeur)', 'editeur/rel.pdf', 'notice', NULL, 'assertid');
  IF (r->>'cree')::boolean IS DISTINCT FROM false OR (r->>'document_id')::uuid IS DISTINCT FROM v_d_rel THEN RAISE EXCEPTION '(3) document existant : %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_rel AND d.origine = 'releve'
                   AND d.source_bucket = 'product-documents' AND d.titre = 'Notice Blade' AND d.apporte_par_org = v_mayer) THEN
    RAISE EXCEPTION '(3) un document existant d''une autre origine ne doit pas changer';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.rag_document_id = v_d_rel AND s.source_type = 'editeur' AND s.org_id IS NULL) THEN
    RAISE EXCEPTION '(3) le document existant doit recevoir la source editeur';
  END IF;
  ok := false;
  BEGIN
    PERFORM public.rag_editeur_deposer('sha256:x', 't', 'p.pdf', 'a_classer', NULL, NULL);
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(3) un type « à classer » doit être refusé au dépôt de l''éditeur'; END IF;

  -- ── (4) prendre : texte commun prêt seulement, bail et jeton, rattachements sans organisation ────────────────
  IF EXISTS (SELECT 1 FROM public.rag_identification_prendre(20) p WHERE p.id IN (v_d_ed, v_d_rel)) THEN
    RAISE EXCEPTION '(4) un document sans texte prêt ne doit pas être pris';
  END IF;
  INSERT INTO majordhome.document_textes (empreinte, portee, org_id, statut, pages)
    VALUES ('sha256:assertid-ed1', 'commun', NULL, 'pret', '[]'), ('etag:assertidrel', 'commun', NULL, 'pret', '[]');
  FOR v_rec IN SELECT * FROM public.rag_identification_prendre(20) p WHERE p.id IN (v_d_ed, v_d_rel) LOOP
    IF v_rec.id = v_d_ed THEN
      v_jeton := v_rec.jeton;
      IF v_rec.origine <> 'editeur' OR v_rec.indice->>'nom_fichier' <> 'VUE ECLATEE _ BLADE.pdf' OR v_rec.rattachements <> '[]'::jsonb
         OR v_rec.apporte_par_org IS NOT NULL OR v_rec.couche <> 'commune' THEN
        RAISE EXCEPTION '(4) document de l''éditeur pris : %', row_to_json(v_rec);
      END IF;
    ELSE
      v_jeton_rel := v_rec.jeton;
      IF v_rec.rattachements <> '["assertid_blade"]'::jsonb THEN RAISE EXCEPTION '(4) rattachements du relevé : %', v_rec.rattachements; END IF;
    END IF;
  END LOOP;
  IF v_jeton IS NULL OR v_jeton_rel IS NULL THEN RAISE EXCEPTION '(4) les deux documents au texte prêt doivent être pris'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_ed AND d.identification = 'en_cours'
                   AND d.identification_jeton = v_jeton AND d.identification_bail > now() AND d.identification_essais = 1) THEN
    RAISE EXCEPTION '(4) bail, jeton et essai attendus';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_identification_prendre(20) p WHERE p.id = v_d_ed) THEN
    RAISE EXCEPTION '(4) un document sous bail ne doit pas être repris';
  END IF;

  -- ── (5) écrire : refus sans le bon jeton ; cibles, type, propositions ───────────────────────────────────────
  ok := false;
  BEGIN
    PERFORM public.rag_identification_ecrire(v_d_ed, gen_random_uuid(), 'vue_eclatee', '[]'::jsonb, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '55000' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) un mauvais jeton doit être refusé (55000)'; END IF;
  ok := false;
  BEGIN
    PERFORM public.rag_identification_ecrire(v_d_ed, v_jeton, 'vue_eclatee',
      '[{"nature":"modele","cible":"assertid_inexistant","origine":"lecture","statut":"posee"}]'::jsonb, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) une cible absente de la référence doit être refusée'; END IF;
  ok := false;
  BEGIN
    PERFORM public.rag_identification_ecrire(v_d_ed, v_jeton, 'vue_eclatee',
      '[{"nature":"modele","cible":"assertid_blade","origine":"humain","statut":"posee"}]'::jsonb, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) la machine ne pose pas de cible « humain »'; END IF;

  r := public.rag_identification_ecrire(v_d_ed, v_jeton, 'vue_eclatee',
    '[{"nature":"modele","cible":"assertid_blade","origine":"indice","statut":"posee","confiance":"haute","raison":"chemin"},
      {"nature":"electronique","cible":"assertid_linx","origine":"lecture","statut":"a_valider","confiance":"basse","raison":"lu p. 2"}]'::jsonb,
    '[{"nature":"modele","texte":"Blade Evo 2","marque":"assertid"},{"nature":"modele","texte":"BLADE-EVO  2","marque":"assertid"}]'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_ed AND d.document_type = 'vue_eclatee'
                   AND d.identification = 'faite' AND d.identification_jeton IS NULL AND d.identification_bail IS NULL) THEN
    RAISE EXCEPTION '(5) type posé et identification faite attendus : %', r;
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_ed;
  IF v_n <> 2 THEN RAISE EXCEPTION '(5) deux cibles attendues, %', v_n; END IF;
  SELECT c.id INTO v_c_linx FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_ed AND c.cible = 'assertid_linx' AND c.statut = 'a_valider';
  SELECT p.id INTO v_p_evo FROM majordhome.ref_propositions p WHERE p.nature = 'modele' AND p.texte_cle = 'blade evo 2' AND p.marque = 'assertid' AND p.nb_documents = 1 AND p.statut = 'ouverte';
  IF v_c_linx IS NULL OR v_p_evo IS NULL THEN RAISE EXCEPTION '(5) cible à valider et proposition (une fois par document) attendues'; END IF;
  ok := false;
  BEGIN
    PERFORM public.rag_identification_ecrire(v_d_ed, v_jeton, NULL, '[]'::jsonb, '[]'::jsonb);
  EXCEPTION WHEN SQLSTATE '55000' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) le jeton ne sert qu''une fois'; END IF;

  -- relevé : son type (notice) n'est pas « à identifier », il reste ; la proposition compte un document de plus
  PERFORM public.rag_identification_ecrire(v_d_rel, v_jeton_rel, 'procedure',
    '[{"nature":"modele","cible":"assertid_blade","origine":"lecture","statut":"a_valider","confiance":"basse","raison":"titre"}]'::jsonb,
    '[{"nature":"modele","texte":"Blade Evo 2","marque":"assertid"}]'::jsonb);
  IF (SELECT document_type FROM majordhome.rag_documents WHERE id = v_d_rel) <> 'notice' THEN RAISE EXCEPTION '(5) le type d''un document typé ne change pas'; END IF;
  IF (SELECT nb_documents FROM majordhome.ref_propositions WHERE id = v_p_evo) <> 2 THEN RAISE EXCEPTION '(5) proposition : deux documents attendus'; END IF;
  SELECT c.id INTO v_c_blade_rel FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_rel AND c.cible = 'assertid_blade';

  -- ── (6) une proposition et le journal ne portent ni organisation ni document ────────────────────────────────
  SELECT count(*) INTO v_n FROM information_schema.columns
   WHERE table_schema = 'majordhome' AND table_name IN ('ref_propositions', 'reference_journal')
     AND (data_type = 'uuid' AND column_name <> 'id'
          OR column_name ~ '(^|_)(org|organisation|organization|document|client)(_id)?$' OR column_name LIKE '%org_id%');
  IF v_n <> 0 THEN RAISE EXCEPTION '(6) une colonne d''organisation ou de document dans propositions / journal'; END IF;

  -- ── (7) RLS des cibles : membre Majord'home oui, inconnu non ; document d'entreprise : ses membres seuls ──────
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, apporte_par_org)
    VALUES ('entreprise', v_mayer, 'md5:assertid-ent', v_mayer || '/x/ent.pdf', 'Note maison', 'autre', v_mayer) RETURNING id INTO v_d_ent;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance, raison)
    VALUES (v_d_ent, 'modele', 'assertid_tiny', 'lecture', 'a_valider', 'basse', 'secret maison') RETURNING id INTO v_c_ent;

  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_document_cibles c WHERE c.document_id IN (v_d_ed, v_d_ent);
  RESET ROLE;
  IF v_n <> 3 THEN RAISE EXCEPTION '(7) un membre de Mayer lit les cibles communes et celles de son entreprise : %', v_n; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_membre2::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_ent;
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(7) un membre d''une autre entreprise lit les cibles d''un document de Mayer'; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_inconnu::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_inconnu, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_document_cibles c;
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(7) un non-membre de Majord''home lit % cible(s)', v_n; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut) VALUES (v_d_ed, 'marque', 'assertid', 'humain', 'posee');
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  IF NOT ok THEN RAISE EXCEPTION '(7) authenticated ne doit pas écrire de cible'; END IF;

  -- ── (8) file de validation : cibles des documents COMMUNS seulement, propositions ouvertes ───────────────────
  r := public.reference_validation_lister(500, NULL);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'cibles') c WHERE (c->>'id')::uuid = v_c_linx
                   AND c->>'titre' = 'VUE ECLATEE _ BLADE' AND c->>'chemin' = 'editeur/assertid-ed1.pdf' AND c->>'raison' = 'lu p. 2') THEN
    RAISE EXCEPTION '(8) la cible à valider du document de l''éditeur doit être listée : %', r->'cibles';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'cibles') c WHERE (c->>'id')::uuid = v_c_ent) OR r::text LIKE '%secret maison%' THEN
    RAISE EXCEPTION '(8) une cible d''un document d''entreprise ne doit jamais être listée';
  END IF;
  IF r::text LIKE '%' || v_mayer::text || '%' THEN RAISE EXCEPTION '(8) la file ne doit nommer aucune organisation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p WHERE (p->>'id')::uuid = v_p_evo AND (p->>'nb_documents')::int = 2) THEN
    RAISE EXCEPTION '(8) la proposition ouverte doit être listée';
  END IF;
  r := public.reference_validation_lister(500, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid);
  IF jsonb_array_length(r->'cibles') <> 0 THEN RAISE EXCEPTION '(8) pagination : rien après le dernier id'; END IF;

  -- ── (9) gestes de validation ────────────────────────────────────────────────────────────────────────────────
  r := public.reference_validation_agir('accepter', v_c_linx, NULL, 'Eric');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.id = v_c_linx AND c.origine = 'humain' AND c.statut = 'posee'
                   AND c.decide_par = 'Eric' AND c.decide_at IS NOT NULL) THEN
    RAISE EXCEPTION '(9) accepter : humain et posée attendus';
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.reference_journal j
   WHERE j.geste = 'accepter' AND j.auteur = 'Eric' AND j.avant->>'statut' = 'a_valider' AND j.apres->>'statut' = 'posee';
  IF v_n <> 1 THEN RAISE EXCEPTION '(9) journal de l''acceptation attendu (avant / après)'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('accepter', v_c_linx, NULL, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := SQLERRM = 'deja_traitee';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(9) une cible déjà traitée : deja_traitee attendu'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('accepter', gen_random_uuid(), NULL, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0002' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(9) id inconnu : P0002 attendu'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('accepter', v_c_ent, NULL, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0002' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(9) l''éditeur n''agit jamais sur une cible d''un document d''entreprise'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('supprimer', v_c_blade_rel, NULL, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := SQLERRM = 'geste_inconnu';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(9) geste inconnu : geste_inconnu attendu'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('corriger', v_c_blade_rel, '{"cible":"assertid_inexistant"}'::jsonb, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := SQLERRM = 'cible_inconnue';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(9) correction vers une cible inconnue : cible_inconnue attendu'; END IF;
  PERFORM public.reference_validation_agir('corriger', v_c_blade_rel, '{"cible":"assertid_tiny","serie_max":3917474}'::jsonb, 'Eric');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.id = v_c_blade_rel AND c.cible = 'assertid_tiny'
                   AND c.serie_max = 3917474 AND c.serie_min IS NULL AND c.origine = 'humain' AND c.statut = 'posee') THEN
    RAISE EXCEPTION '(9) corriger : cible, plage, humain et posée attendus';
  END IF;
  -- le journal ne porte aucun id de document
  SELECT count(*) INTO v_n FROM majordhome.reference_journal j
   WHERE (j.objet::text || COALESCE(j.avant::text, '') || COALESCE(j.apres::text, '')) LIKE '%' || v_d_rel::text || '%'
      OR (j.objet::text || COALESCE(j.avant::text, '') || COALESCE(j.apres::text, '')) LIKE '%' || v_d_ed::text || '%';
  IF v_n <> 0 THEN RAISE EXCEPTION '(9) le journal ne doit porter aucun id de document'; END IF;

  -- ── (10) une cible « humain » survit à une nouvelle écriture de la machine ──────────────────────────────────
  v_n := public.rag_identification_relancer(5000);
  IF v_n < 2 OR NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_ed AND d.identification = 'a_faire' AND d.identification_essais = 0) THEN
    RAISE EXCEPTION '(10) relancer : documents faits remis à faire (%)', v_n;
  END IF;
  SELECT p.jeton INTO v_jeton FROM public.rag_identification_prendre(20) p WHERE p.id = v_d_ed;
  IF v_jeton IS NULL THEN RAISE EXCEPTION '(10) le document relancé doit être repris'; END IF;
  PERFORM public.rag_identification_ecrire(v_d_ed, v_jeton, 'notice',
    '[{"nature":"modele","cible":"assertid_tiny","origine":"lecture","statut":"a_valider","confiance":"basse","raison":"p. 1"},
      {"nature":"electronique","cible":"assertid_linx","origine":"lecture","statut":"a_valider","confiance":"basse","raison":"doublon"}]'::jsonb,
    '[{"nature":"electronique","texte":"Linx LX","marque":null},{"nature":"composant","texte":"Télécommande X","marque":"assertid"}]'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.id = v_c_linx AND c.origine = 'humain' AND c.statut = 'posee') THEN
    RAISE EXCEPTION '(10) la cible humaine doit survivre';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_ed AND c.cible = 'assertid_blade') THEN
    RAISE EXCEPTION '(10) les cibles de la machine précédentes doivent être remplacées';
  END IF;
  SELECT c.id INTO v_c_tiny FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d_ed AND c.cible = 'assertid_tiny' AND c.origine = 'lecture';
  IF v_c_tiny IS NULL THEN RAISE EXCEPTION '(10) nouvelle cible de la machine attendue'; END IF;
  IF (SELECT document_type FROM majordhome.rag_documents WHERE id = v_d_ed) <> 'vue_eclatee' THEN
    RAISE EXCEPTION '(10) un type déjà posé ne change plus';
  END IF;
  PERFORM public.reference_validation_agir('rejeter', v_c_tiny, NULL, 'Eric');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.id = v_c_tiny AND c.statut = 'rejetee' AND c.origine = 'humain') THEN
    RAISE EXCEPTION '(10) rejeter : rejetée et humaine (elle survit aux réécritures) attendu';
  END IF;

  -- ── (11) propositions : ajouter, rattacher, écarter ─────────────────────────────────────────────────────────
  SELECT p.id INTO v_p_linx FROM majordhome.ref_propositions p WHERE p.nature = 'electronique' AND p.texte_cle = 'linx lx' AND p.marque IS NULL;
  SELECT p.id INTO v_p_tele FROM majordhome.ref_propositions p WHERE p.nature = 'composant' AND p.texte_cle = 'telecommande x';
  IF v_p_linx IS NULL OR v_p_tele IS NULL THEN RAISE EXCEPTION '(11) propositions attendues'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('ajouter', v_p_evo, '{"cle":"assertid_blade_evo_2"}'::jsonb, 'Eric');
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(11) ajouter sans libellé ni marque doit être refusé'; END IF;
  PERFORM public.reference_validation_agir('ajouter', v_p_evo,
    '{"cle":"assertid_blade_evo_2","marque":"assertid","libelle":"Blade Evo 2","metier":"poele","famille":"assertid_cherie"}'::jsonb, 'Eric');
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_modeles m WHERE m.cle = 'assertid_blade_evo_2' AND m.famille = 'assertid_cherie')
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_alias a WHERE a.nature = 'modele' AND a.cible = 'assertid_blade_evo_2' AND a.texte_cle = 'blade evo 2')
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p_evo) <> 'ajoutee' THEN
    RAISE EXCEPTION '(11) ajouter : modèle, alias et statut attendus';
  END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('rattacher', v_p_linx, '{"cible":"assertid_rien"}'::jsonb, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := SQLERRM = 'cible_inconnue';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(11) rattacher à une cible inconnue : cible_inconnue attendu'; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_electroniques;
  PERFORM public.reference_validation_agir('rattacher', v_p_linx, '{"cible":"assertid_linx"}'::jsonb, 'Eric');
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alias a WHERE a.nature = 'electronique' AND a.cible = 'assertid_linx' AND a.texte_cle = 'linx lx')
     OR (SELECT count(*) FROM majordhome.ref_electroniques) <> v_n
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p_linx) <> 'rattachee' THEN
    RAISE EXCEPTION '(11) rattacher : alias seul, statut rattachee';
  END IF;
  PERFORM public.reference_validation_agir('ecarter', v_p_tele, NULL, 'Eric');
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p_tele) <> 'ecartee' THEN RAISE EXCEPTION '(11) ecarter'; END IF;
  ok := false;
  BEGIN PERFORM public.reference_validation_agir('ecarter', v_p_tele, NULL, 'Eric');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN ok := SQLERRM = 'deja_traitee';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(11) proposition déjà traitée : deja_traitee attendu'; END IF;
  r := public.reference_validation_lister(500, NULL);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p WHERE (p->>'id')::uuid IN (v_p_evo, v_p_linx, v_p_tele)) THEN
    RAISE EXCEPTION '(11) une proposition traitée n''est plus listée';
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.reference_journal j WHERE j.geste IN ('ajouter', 'rattacher', 'ecarter');
  IF v_n <> 3 THEN RAISE EXCEPTION '(11) trois gestes de proposition au journal, %', v_n; END IF;

  -- ── (12) le journal est en ajout seul ───────────────────────────────────────────────────────────────────────
  ok := false;
  BEGIN UPDATE majordhome.reference_journal SET auteur = 'x';
  EXCEPTION WHEN OTHERS THEN ok := SQLERRM = 'journal_ajout_seul';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(12) UPDATE du journal refusé attendu'; END IF;
  ok := false;
  BEGIN DELETE FROM majordhome.reference_journal;
  EXCEPTION WHEN OTHERS THEN ok := SQLERRM = 'journal_ajout_seul';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(12) DELETE du journal refusé attendu'; END IF;

  -- ── (13) au 3ᵉ essai sans issue, l'identification passe en échec ────────────────────────────────────────────
  r := public.rag_editeur_deposer('sha256:assertid-ed3', 'Notice Tiny', 'editeur/assertid-ed3.pdf', 'notice', NULL, 'assertid');
  v_d_ed3 := (r->>'document_id')::uuid;
  INSERT INTO majordhome.document_textes (empreinte, portee, org_id, statut, pages) VALUES ('sha256:assertid-ed3', 'commun', NULL, 'pret', '[]');
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_bail = now() - interval '1 minute',
         identification_jeton = gen_random_uuid(), identification_essais = 2 WHERE id = v_d_ed3;
  IF NOT EXISTS (SELECT 1 FROM public.rag_identification_prendre(20) p WHERE p.id = v_d_ed3) THEN
    RAISE EXCEPTION '(13) un bail expiré au 2ᵉ essai est repris';
  END IF;
  UPDATE majordhome.rag_documents SET identification_bail = now() - interval '1 minute' WHERE id = v_d_ed3;
  IF EXISTS (SELECT 1 FROM public.rag_identification_prendre(20) p WHERE p.id = v_d_ed3) THEN
    RAISE EXCEPTION '(13) au 3ᵉ essai sans issue, le document n''est plus repris';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_ed3 AND d.identification = 'echec'
                   AND d.identification_jeton IS NULL AND d.identification_bail IS NULL) THEN
    RAISE EXCEPTION '(13) identification en échec attendue';
  END IF;

  -- ── (14) rag_detacher_source ne supprime pas un document qui garde une source « editeur » ───────────────────
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-dep.pdf', '{"eTag":"\"assertiddep1\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-dep2.pdf', '{"eTag":"\"assertiddep2\""}');
  -- dépôt à la main pour un modèle (« à classer » à l'insertion), puis classé « notice » : couche commune, origine depot
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'Dépôt', 'notice', 'd.pdf', v_mayer || '/equipment-models/manuel/assertid-dep.pdf', 'application/pdf', 'modele')
    RETURNING id INTO v_l_dep;
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'Dépôt', 'notice', 'd2.pdf', v_mayer || '/equipment-models/manuel/assertid-dep2.pdf', 'application/pdf', 'modele')
    RETURNING id INTO v_l_dep2;
  UPDATE majordhome.equipment_documents SET document_type = 'notice' WHERE id IN (v_l_dep, v_l_dep2);
  SELECT d.id INTO v_d_dep FROM majordhome.rag_documents d WHERE d.empreinte = 'md5:assertiddep1' AND d.couche = 'commune' AND d.origine = 'depot';
  SELECT d.id INTO v_d_dep2 FROM majordhome.rag_documents d WHERE d.empreinte = 'md5:assertiddep2' AND d.couche = 'commune' AND d.origine = 'depot';
  IF v_d_dep IS NULL OR v_d_dep2 IS NULL THEN RAISE EXCEPTION '(14) fixtures : documents communs déposés attendus'; END IF;
  PERFORM public.rag_editeur_deposer('md5:assertiddep1', 'Notice dépôt', 'editeur/dep1.pdf', 'notice', NULL, NULL);
  DELETE FROM majordhome.equipment_documents WHERE id IN (v_l_dep, v_l_dep2);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_dep) THEN
    RAISE EXCEPTION '(14) un document qui garde une source editeur ne doit pas être supprimé';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_dep2) THEN
    RAISE EXCEPTION '(14) témoin : sans source editeur, le document déposé part avec sa dernière source';
  END IF;

  -- ── (15) « bulletin » est un type de produit : mis en file comme une notice, refusé si le partage est bloqué ──
  -- relevé de (2) : couche commune, comme une notice relevée
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.empreinte = 'etag:assertidbul' AND d.couche = 'commune'
                   AND d.org_id IS NULL AND d.document_type = 'bulletin' AND d.origine = 'releve') THEN
    RAISE EXCEPTION '(15) un bulletin relevé va en couche commune';
  END IF;
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-bul1.pdf', '{"eTag":"\"assertidbul1\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-bul2.pdf', '{"eTag":"\"assertidbul2\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-bul3.pdf', '{"eTag":"\"assertidbul3\""}'),
    ('product-documents', v_mayer || '/equipment-models/manuel/assertid-bul4.pdf', '{"eTag":"\"assertidbul4\""}');
  -- dépôt à la main pour un modèle, classé « bulletin » à la main : commune, titre « Bulletin … »
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'Blade', 'notice', 'b1.pdf', v_mayer || '/equipment-models/manuel/assertid-bul1.pdf', 'application/pdf', 'modele')
    RETURNING id INTO v_l_dep;
  UPDATE majordhome.equipment_documents SET document_type = 'bulletin' WHERE id = v_l_dep;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_l_dep AND d.couche = 'commune' AND d.org_id IS NULL AND d.origine = 'depot'
                   AND d.document_type = 'bulletin' AND d.titre = 'Bulletin ASSERTID Blade') THEN
    RAISE EXCEPTION '(15) un bulletin déposé pour un modèle va en couche commune, titre « Bulletin ASSERTID Blade »';
  END IF;
  -- pour une marque, classé par le serveur : commune aussi
  INSERT INTO majordhome.equipment_documents (org_id, brand, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'notice', 'b2.pdf', v_mayer || '/equipment-models/manuel/assertid-bul2.pdf', 'application/pdf', 'marque')
    RETURNING id INTO v_l_dep2;
  IF (SELECT document_type FROM majordhome.equipment_documents WHERE id = v_l_dep2) <> 'a_classer' THEN
    RAISE EXCEPTION '(15) fixture : un dépôt à la main naît à classer';
  END IF;
  IF public.equipment_document_classer(v_l_dep2, 'bulletin', '{"type_lu":"bulletin"}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION '(15) le classement doit accepter « bulletin »';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d JOIN majordhome.rag_sources s ON s.rag_document_id = d.id
                 WHERE s.source_id = v_l_dep2 AND d.couche = 'commune' AND d.document_type = 'bulletin') THEN
    RAISE EXCEPTION '(15) un bulletin classé pour une marque va en couche commune';
  END IF;
  -- partage bloqué : plus de bulletin pour un modèle, pour personne
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'Blade', 'notice', 'b3.pdf', v_mayer || '/equipment-models/manuel/assertid-bul3.pdf', 'application/pdf', 'modele')
    RETURNING id INTO v_l_dep;
  IF public.equipment_document_classer(v_l_dep, 'autre', '{"partage_bloque":true,"raison_code":"donnees_client"}'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION '(15) fixture : classement « autre », partage bloqué';
  END IF;
  ok := false;
  BEGIN
    UPDATE majordhome.equipment_documents SET document_type = 'bulletin' WHERE id = v_l_dep;
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := SQLERRM = 'partage_bloque';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(15) un bulletin doit être refusé sur un document au partage bloqué'; END IF;
  -- et le serveur ne peut pas poser bulletin avec un partage bloqué
  INSERT INTO majordhome.equipment_documents (org_id, brand, model, document_type, file_name, storage_path, mime_type, scope)
    VALUES (v_mayer, 'ASSERTID', 'Blade', 'notice', 'b4.pdf', v_mayer || '/equipment-models/manuel/assertid-bul4.pdf', 'application/pdf', 'modele')
    RETURNING id INTO v_l_dep2;
  ok := false;
  BEGIN
    PERFORM public.equipment_document_classer(v_l_dep2, 'bulletin', '{"partage_bloque":true}'::jsonb);
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := SQLERRM = 'partage_bloque_exige_autre';
  END;
  IF NOT ok THEN RAISE EXCEPTION '(15) classer « bulletin » avec un partage bloqué doit être refusé'; END IF;
  -- le relevé de fichiers d'un modèle (écrivain réel, corps repris de 20261112_6) accepte un bulletin, mis en file en commune
  -- (index de 20261111_3, en production mais absent de la photo : son ON CONFLICT en dépend)
  CREATE UNIQUE INDEX IF NOT EXISTS equipment_documents_model_source_unique
    ON majordhome.equipment_documents (equipment_model_id, (source ->> 'id')) WHERE equipment_model_id IS NOT NULL;
  PERFORM public.equipment_models_set_files(v_mayer, 'ASSERTID', 'p1', jsonb_build_array(jsonb_build_object('source_id', 'src-id-1',
    'documents', jsonb_build_array(jsonb_build_object('id', 'BUL1', 'type', 'bulletin', 'label', 'Circulaire 3-23', 'file_name', 'c.pdf',
      'storage_path', v_mayer || '/equipment-models/site/doc-assertidbulrel.pdf', 'file_size', 10, 'mime_type', 'application/pdf', 'fileKey', 'K')))));
  IF NOT EXISTS (SELECT 1 FROM majordhome.equipment_documents ed
                 JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id
                 JOIN majordhome.rag_documents d ON d.id = s.rag_document_id
                 WHERE ed.equipment_model_id = v_em AND ed.source ->> 'id' = 'BUL1' AND ed.document_type = 'bulletin'
                   AND d.couche = 'commune' AND d.empreinte = 'etag:assertidbulrel') THEN
    RAISE EXCEPTION '(15) equipment_models_set_files doit accepter un bulletin relevé (mis en file en commune)';
  END IF;

  -- ── (16) decide_par : un membre ne le lit pas, même sur une cible qu'il voit ────────────────────────────────
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_document_cibles c WHERE c.id = v_c_linx AND c.decide_at IS NOT NULL;
  ok := false;
  BEGIN
    SELECT c.decide_par INTO v_txt FROM majordhome.rag_document_cibles c WHERE c.id = v_c_linx;
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  IF v_n <> 1 THEN RAISE EXCEPTION '(16) un membre lit les colonnes permises d''une cible décidée'; END IF;
  IF NOT ok THEN RAISE EXCEPTION '(16) authenticated ne doit pas lire decide_par'; END IF;

  -- ── (17) bibliothèque : un dépôt de l'éditeur paraît, rangé sous les modèles DE L'ENTREPRISE que ses cibles posées
  --         désignent ; aucune organisation n'est rendue ─────────────────────────────────────────────────────────
  r := public.rag_editeur_deposer('sha256:assertid-bib', 'NOTICE _ TINY', 'editeur/assertid-bib.pdf', 'notice',
         '{"chemin":"NOTICES/NOTICE _ TINY.pdf","nom_fichier":"NOTICE _ TINY.pdf","marque":"assertid"}'::jsonb, 'assertid');
  v_d_bib := (r->>'document_id')::uuid;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance)
    VALUES (v_d_bib, 'modele', 'assertid_tiny', 'indice', 'posee', 'haute'),
           (v_d_bib, 'famille', 'assertid_cherie', 'lecture', 'posee', 'haute'),
           (v_d_bib, 'modele', 'assertid_blade', 'lecture', 'a_valider', 'basse');
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
    VALUES (v_mayer, 'ASSERTID', 'assertid', 'src-bib-tiny', 'RT', 'rt', 'Tiny', 'Tiny') RETURNING id INTO v_em_tiny;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
    VALUES (v_mayer, 'ASSERTID', 'assertid', 'src-bib-evo', 'RE', 're', 'Blade Evo 2', 'Blade Evo 2') RETURNING id INTO v_em_evo;
  UPDATE majordhome.equipment_models SET ref_modele = 'assertid_tiny' WHERE id = v_em_tiny;
  UPDATE majordhome.equipment_models SET ref_modele = 'assertid_blade_evo_2' WHERE id = v_em_evo;  -- variante de la famille Cherie (11)
  -- un modèle de l'AUTRE entreprise rattaché à la même référence ne doit jamais paraître
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, ref_modele)
    VALUES (v_org2, 'ASSERTID', 'assertid', 'src-bib-autre', 'RX', 'rx', 'Tiny autre', 'Tiny autre', 'assertid_tiny');

  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.bibliotheque_lire(v_mayer);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT d INTO v_doc FROM jsonb_array_elements(r->'documents') d WHERE (d->>'id')::uuid = v_d_bib;
  IF v_doc IS NULL OR (v_doc->>'partage')::boolean IS NOT TRUE OR v_doc->>'origine' <> 'editeur' OR v_doc->>'copie' <> 'editeur/assertid-bib.pdf' THEN
    RAISE EXCEPTION '(17) le dépôt de l''éditeur doit paraître, partagé, origine editeur : %', v_doc;
  END IF;
  IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_doc) k)
     <> ARRAY['copie', 'etat', 'fichier', 'id', 'marque', 'origine', 'partage', 'titre', 'type'] THEN
    RAISE EXCEPTION '(17) un document de la bibliothèque ne porte que ses champs d''affichage : %', v_doc;
  END IF;
  SELECT count(*) INTO v_n FROM jsonb_array_elements(r->'liens') l
   WHERE (l->>'document_id')::uuid = v_d_bib AND l->>'portee' = 'modele' AND l->>'modele_id' IN (v_em_tiny::text, v_em_evo::text);
  IF v_n <> 2 THEN RAISE EXCEPTION '(17) liens tirés des cibles posées (modèle et famille) : %', v_n; END IF;
  SELECT count(*) INTO v_n FROM jsonb_array_elements(r->'liens') l WHERE (l->>'document_id')::uuid = v_d_bib;
  IF v_n <> 2 THEN RAISE EXCEPTION '(17) une cible à valider ne range rien, un modèle d''une autre entreprise non plus : % liens', v_n; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'modeles') m WHERE m->>'id' = v_em_tiny::text)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'modeles') m WHERE m->>'id' = v_em_evo::text) THEN
    RAISE EXCEPTION '(17) un modèle désigné par une étiquette a sa ligne';
  END IF;
  IF r::text LIKE '%' || v_org2::text || '%' OR r::text LIKE '%apporte%' THEN
    RAISE EXCEPTION '(17) la bibliothèque ne doit nommer aucune autre organisation ni apporteur';
  END IF;
  -- un membre de l'autre entreprise voit le document partagé, rangé sous SES modèles seulement
  PERFORM set_config('request.jwt.claim.sub', v_membre2::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    r := public.bibliotheque_lire(v_org2);
  EXCEPTION WHEN insufficient_privilege THEN r := NULL;  -- module ou droit fermé chez l'autre : rien à vérifier
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  IF r IS NOT NULL AND (r::text LIKE '%' || v_mayer::text || '%' OR r::text LIKE '%' || v_em_tiny::text || '%') THEN
    RAISE EXCEPTION '(17) la bibliothèque de l''autre entreprise ne montre rien de Mayer';
  END IF;

  -- ── (18) propositions couvertes par la référence : plus listées, closes « rattachee » au chargement suivant ────
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES
    ('modele', 'Tiny Plus', 'tiny plus', 'assertid') RETURNING id INTO v_p1;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES
    ('modele', 'Tiny Plus', 'tiny plus', 'autremarque') RETURNING id INTO v_p2;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES
    ('electronique', 'Linx Mini', 'linx mini', 'assertid') RETURNING id INTO v_p3;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES
    ('famille', 'Cherie Line', 'cherie line', 'AssertId') RETURNING id INTO v_p4;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES
    ('modele', 'Tiny Max', 'tiny max', 'assertid') RETURNING id INTO v_p5;
  -- un alias posé hors chargeur : la file ne montre plus la proposition, qui reste ouverte jusqu'au chargement
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('modele', 'assertid_tiny', 'Tiny Max', 'tiny max');
  r := public.reference_validation_lister(500, NULL);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p WHERE (p->>'id')::uuid = v_p5) THEN
    RAISE EXCEPTION '(18) une proposition couverte par un alias ne doit plus être listée';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p WHERE (p->>'id')::uuid = v_p1) THEN
    RAISE EXCEPTION '(18) une proposition non couverte reste listée';
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.reference_journal j WHERE j.geste = 'rattachee_au_chargement';
  r := public.ref_reference_charger(jsonb_build_object('alias', jsonb_build_array(
         jsonb_build_object('nature', 'modele', 'cible', 'assertid_tiny', 'texte', 'TINY-PLUS'),
         jsonb_build_object('nature', 'electronique', 'cible', 'assertid_linx', 'texte', 'Linx Mini'),
         jsonb_build_object('nature', 'modele', 'cible', 'assertid_cherie', 'texte', 'Cherie Line'))));
  IF (r->>'propositions_rattachees')::int <> 4 THEN RAISE EXCEPTION '(18) quatre propositions closes attendues : %', r; END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p1) <> 'rattachee'
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p3) <> 'rattachee'
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p4) <> 'rattachee'
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p5) <> 'rattachee' THEN
    RAISE EXCEPTION '(18) modèle de la même marque, électronique, famille par son libellé de marque, alias hors chargeur : closes';
  END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_p2) <> 'ouverte' THEN
    RAISE EXCEPTION '(18) un modèle proposé sous une AUTRE marque reste ouvert';
  END IF;
  IF (SELECT count(*) FROM majordhome.reference_journal j WHERE j.geste = 'rattachee_au_chargement') <> v_n + 4 THEN
    RAISE EXCEPTION '(18) chaque clôture du chargeur est journalisée';
  END IF;

  -- ── (19) dépôt de l'éditeur sur un contenu déjà connu : l'indice et la marque qui manquent sont posés et
  --         l'identification est refaite ; un dépôt rejoué qui n'apporte rien ne relance rien ─────────────────────
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, origine, apporte_par_org,
                                        identification, identification_essais)
    VALUES ('commune', NULL, 'md5:assertid-conn', v_mayer || '/x/conn.pdf', 'Notice connue', 'notice', 'depot', v_mayer, 'faite', 2)
    RETURNING id INTO v_d_conn;
  r := public.rag_editeur_deposer('md5:assertid-conn', 'NOTICE _ BLADE', 'editeur/conn.pdf', 'notice',
         '{"chemin":"NOTICES/NOTICE _ BLADE.pdf","nom_fichier":"NOTICE _ BLADE.pdf","marque":"assertid"}'::jsonb, 'assertid');
  IF (r->>'cree')::boolean IS DISTINCT FROM false OR (r->>'document_id')::uuid IS DISTINCT FROM v_d_conn THEN RAISE EXCEPTION '(19) %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_conn
                   AND d.indice->>'chemin' = 'NOTICES/NOTICE _ BLADE.pdf' AND d.marque = 'assertid'
                   AND d.identification = 'a_faire' AND d.identification_essais = 0
                   AND d.origine = 'depot' AND d.titre = 'Notice connue' AND d.source_path = v_mayer || '/x/conn.pdf') THEN
    RAISE EXCEPTION '(19) indice et marque posés, identification refaite, le reste inchangé';
  END IF;
  UPDATE majordhome.rag_documents SET identification = 'faite' WHERE id = v_d_conn;
  PERFORM public.rag_editeur_deposer('md5:assertid-conn', 'NOTICE _ BLADE', 'editeur/conn.pdf', 'notice',
         '{"chemin":"AUTRE/NOTICE.pdf","nom_fichier":"NOTICE.pdf","marque":"autre"}'::jsonb, 'autre');
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d_conn
                   AND d.indice->>'chemin' = 'NOTICES/NOTICE _ BLADE.pdf' AND d.marque = 'assertid' AND d.identification = 'faite') THEN
    RAISE EXCEPTION '(19) un dépôt rejoué ne remplace rien et ne relance rien';
  END IF;

  RAISE NOTICE 'assert-rag-identification : OK (1)-(19)';
END $$;
ROLLBACK;
