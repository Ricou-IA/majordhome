-- assert-prealables-retour-arriere.sql — éprouve le RETOUR ARRIÈRE de 20261209_3_prealables_enrichissement.sql.
-- ⚠ À JOUER EN DERNIER, APRÈS TOUTES LES AUTRES ASSERTIONS : il défait la migration (rien n'est annulé par ROLLBACK).
-- Préparer le SQL du retour (lu dans la note de l'en-tête de la migration, jamais retapé), depuis la racine du dépôt :
--   node scripts/migration-rehearsal/retour-arriere-20261209_3.mjs > scripts/migration-rehearsal/scratch/retour-arriere.sql
--   LAST=1 ASSERTS="assert-prealables-enrichissement.sql … assert-prealables-retour-arriere.sql assert-rag-identification.sql" bash chain.sh
-- (psql se lance depuis la racine : le \i ci-dessous est relatif à elle.) Chaîne : celle de assert-prealables-enrichissement.sql.
-- Étapes : (A) données qui rendent le retour difficile (alarme, mêmes propositions sous deux cartes, cible de document et
-- de passage de nature alarme) ; (B) le retour, en UNE transaction ; (C) l'état d'avant est rétabli. assert-rag-identification.sql
-- rejouée ensuite doit repasser sur cet état d'avant.

-- (A) données posées AVANT le retour (validées, hors transaction : le retour les rencontre pour de bon)
DO $$
DECLARE v_d uuid; v_p uuid; v_j uuid := gen_random_uuid();
BEGIN
  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle', 'retar', 'libelle', 'Retar')),
    'modeles', jsonb_build_array(jsonb_build_object('cle', 'retar_alpha', 'marque', 'retar', 'libelle', 'Alpha', 'metier', 'poele')),
    'electroniques', jsonb_build_array(jsonb_build_object('cle', 'retar_carte_a', 'libelle', 'Carte A', 'fabricant', 'Ra'),
                                       jsonb_build_object('cle', 'retar_carte_b', 'libelle', 'Carte B', 'fabricant', 'Ra')),
    'alarmes', jsonb_build_array(jsonb_build_object('cle', 'retar_a5_a', 'electronique', 'retar_carte_a', 'code', 'A05', 'libelle', 'A5'),
                                 jsonb_build_object('cle', 'retar_a5_b', 'electronique', 'retar_carte_b', 'code', 'A05', 'libelle', 'A5')),
    'alias', jsonb_build_array(jsonb_build_object('nature', 'alarme', 'cible', 'retar_a5_a', 'texte', 'Alarme bougie'))));
  -- le même texte proposé sous deux cartes : tient avec l'unicité à quatre colonnes, pas avec celle d'avant (23505 attendu au retour si on ne supprimait pas)
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES
    ('alarme', 'Bip deux fois', 'bip deux fois', 'retar_carte_a'), ('alarme', 'Bip deux fois', 'bip deux fois', 'retar_carte_b');
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES ('modele', 'Retar Beta', 'retar beta', 'retar');
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:retar-1', 'r/1.pdf', 'Notice retar', 'notice', 1, 'pret') RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 1, 1, 1, 1, 'Passage retar', 'Passage retar') RETURNING id INTO v_p;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_d, 'alarme', 'retar_a5_a', 'lecture', 'posee', 'haute'), (v_d, 'modele', 'retar_alpha', 'lecture', 'posee', 'haute');
  INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine, confiance) VALUES
    (v_p, 1, 'alarme', 'retar_a5_a', 'posee', 'lecture', 'haute');
  -- un état d'enrichissement quelconque : la colonne disparaît avec le retour
  UPDATE majordhome.rag_documents SET enrichissement = 'faite', enrichissement_version = 1 WHERE id = v_d;
  -- l'identification en service avant le retour (alarme proposée avec sa carte) : fonctionne
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  PERFORM public.rag_identification_ecrire(v_d, v_j, NULL, '[]'::jsonb,
            jsonb_build_array(jsonb_build_object('nature', 'alarme', 'texte', 'Bip trois fois', 'electronique', 'retar_carte_a')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE texte_cle = 'bip trois fois' AND electronique = 'retar_carte_a') THEN
    RAISE EXCEPTION '(A) données de départ : proposition d''alarme attendue';
  END IF;
  RAISE NOTICE 'assert-prealables-retour-arriere : (A) données posées';
END $$;

-- (B) le retour arrière lui-même (BEGIN … COMMIT contenu dans le fichier)
\i scripts/migration-rehearsal/scratch/retour-arriere.sql

-- (C) l'état d'avant est rétabli
DO $$
DECLARE
  f text;
  v_def text;
  v_r jsonb;
  v_d uuid;
  v_j uuid := gen_random_uuid();
BEGIN
  -- tables, colonnes, fonctions neuves : disparues
  FOREACH f IN ARRAY ARRAY['majordhome.ref_alarmes', 'majordhome.ref_concepts', 'majordhome.ref_metier_heritages', 'majordhome.rag_passage_cibles'] LOOP
    IF to_regclass(f) IS NOT NULL THEN RAISE EXCEPTION '(C) % existe encore', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.ref_candidats_document', 'public.rag_passage_cibles_ecrire', 'majordhome.ref_propositions_noter',
                           'majordhome.rag_enrichissement_remettre', 'majordhome.rag_cibles_posees_empreinte', 'majordhome.ref_cle_code',
                           'majordhome.ref_alias_verifier_alarme', 'majordhome.ref_alarmes_poser_cle',
                           'majordhome.rag_documents_enrichissement_generation'] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname || '.' || p.proname = f) THEN
      RAISE EXCEPTION '(C) la fonction % existe encore', f;
    END IF;
  END LOOP;
  IF to_regprocedure('majordhome.ref_proposition_couverte(text, text, text, text)') IS NOT NULL THEN
    RAISE EXCEPTION '(C) la surcharge à quatre arguments de ref_proposition_couverte existe encore';
  END IF;
  IF to_regprocedure('majordhome.ref_proposition_couverte(text, text, text)') IS NULL THEN
    RAISE EXCEPTION '(C) ref_proposition_couverte à trois arguments doit exister';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome'
             AND ((table_name = 'rag_documents' AND column_name LIKE 'enrichissement%')
               OR (table_name = 'ref_propositions' AND column_name = 'electronique'))) THEN
    RAISE EXCEPTION '(C) colonnes d''enrichissement ou ref_propositions.electronique encore présentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname IN ('rag_documents_enrichissement_generation', 'ref_alias_alarme_cible') AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION '(C) un déclencheur de la migration existe encore';
  END IF;

  -- plus aucune ligne de nature alarme, CHECK et unicité d'avant
  IF EXISTS (SELECT 1 FROM majordhome.ref_alias WHERE nature = 'alarme') OR EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE nature = 'alarme')
     OR EXISTS (SELECT 1 FROM majordhome.rag_document_cibles WHERE nature = 'alarme') THEN
    RAISE EXCEPTION '(C) il reste des lignes de nature alarme';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'majordhome.ref_alias'::regclass AND conname = 'ref_alias_nature_check') LIKE '%alarme%'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'majordhome.rag_document_cibles'::regclass AND conname = 'rag_document_cibles_nature_check') LIKE '%alarme%'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'majordhome.ref_propositions'::regclass AND conname = 'ref_propositions_nature_check') LIKE '%alarme%' THEN
    RAISE EXCEPTION '(C) un CHECK de nature cite encore « alarme »';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'majordhome.ref_alias'::regclass AND conname = 'ref_alias_nature_check')
       NOT LIKE '%marque%modele%electronique%composant%'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'majordhome.rag_document_cibles'::regclass AND conname = 'rag_document_cibles_nature_check')
       NOT LIKE '%famille%' THEN
    RAISE EXCEPTION '(C) les CHECK de nature d''avant ne sont pas rétablis';
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint WHERE conrelid = 'majordhome.ref_propositions'::regclass AND conname = 'ref_propositions_unique';
  IF v_def IS NULL OR v_def NOT LIKE '%(nature, texte_cle, marque)%' THEN
    RAISE EXCEPTION '(C) unicité de ref_propositions à trois colonnes attendue : %', v_def;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'majordhome.ref_propositions'::regclass AND conname = 'ref_propositions_alarme_carte') THEN
    RAISE EXCEPTION '(C) ref_propositions_alarme_carte existe encore';
  END IF;

  -- fonctions rétablies : plus aucune trace de la migration dans leur corps, droits d'avant
  FOREACH f IN ARRAY ARRAY['public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'public.reference_validation_agir(text, uuid, jsonb, text)',
                           'public.reference_validation_lister(integer, uuid)', 'public.ref_reference_charger(jsonb)',
                           'majordhome.ref_cible_existe(text, text)', 'majordhome.ref_proposition_couverte(text, text, text)'] LOOP
    v_def := pg_get_functiondef(f::regprocedure);
    IF v_def ~ '20261209_3|rag_enrichissement_remettre|rag_cibles_posees_empreinte|ref_propositions_noter|ref_cle_code|ref_alarmes|alarmes_sans_carte' THEN
      RAISE EXCEPTION '(C) % porte encore du code de 20261209_3', f;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '(C) droits de rag_identification_ecrire : service_role seul';
  END IF;

  -- l'identification en service après le retour : elle écrit un lot (nom de modèle inconnu), sans alarme_sans_carte
  SELECT id INTO v_d FROM majordhome.rag_documents WHERE empreinte = 'x:retar-1';
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  v_r := public.rag_identification_ecrire(v_d, v_j, NULL, '[]'::jsonb,
           jsonb_build_array(jsonb_build_object('nature', 'modele', 'texte', 'Retar Gamma', 'marque', 'retar')));
  IF (v_r->>'propositions')::int <> 1 OR v_r ? 'alarmes_sans_carte' THEN
    RAISE EXCEPTION '(C) identification après retour : une proposition attendue, ancien format de retour : %', v_r;
  END IF;
  -- la file de validation d'avant répond
  PERFORM public.reference_validation_lister(10, NULL);

  RAISE NOTICE 'assert-prealables-retour-arriere : OK (A)-(C)';
END $$;
