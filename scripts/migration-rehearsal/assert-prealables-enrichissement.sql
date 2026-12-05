-- assert-prealables-enrichissement.sql — vérifie 20261209_3_prealables_enrichissement.sql (étiquetage, tranche 3, préalables).
-- Section 1 (tâche 2) : état de l'étape d'enrichissement sur rag_documents, cibles par passage (rag_passage_cibles) et
-- son écrivain, remise à « a_faire » (par un changement de cibles posées, par une nouvelle génération). Les sections 2
-- et 3 (alarme, concepts) ajouteront leurs groupes à ce fichier.
-- Chaîne : 20261130_2, 20261130_3, 20261130_4, 20261130_5, 20261130_6, 20261201_1, 20261201_3, 20261202_1, 20261203_1,
-- 20261203_2, 20261203_3, 20261205_1, 20261205_2, 20261207_1, 20261207_2, 20261207_3, 20261209_1, 20261209_3.
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées (ROLLBACK).
BEGIN;

CREATE TEMP TABLE prealables_fx (cle text PRIMARY KEY, id uuid NOT NULL);
CREATE FUNCTION pg_temp.fx(p_cle text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM prealables_fx WHERE cle = p_cle $f$;

-- Appelle l'écrivain et rend « ok:<n> » ou le message de l'exception (sans rien laisser derrière une erreur).
CREATE FUNCTION pg_temp.ecrire(p_doc uuid, p_jeton uuid, p_gen int, p_lignes jsonb) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE n int;
BEGIN
  n := public.rag_passage_cibles_ecrire(p_doc, p_jeton, p_gen, p_lignes);
  RETURN 'ok:' || n;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $f$;

-- Une ligne d'écriture.
CREATE FUNCTION pg_temp.ligne(p_passage uuid, p_nature text, p_cible text, p_statut text DEFAULT 'posee') RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('passage_id', p_passage, 'nature', p_nature, 'cible', p_cible, 'statut', p_statut,
                            'origine', 'lecture', 'confiance', 'haute', 'raison', 'test')
$f$;

-- Remet le document de fixture dans l'état « enrichissement en cours sous ce jeton ».
CREATE FUNCTION pg_temp.armer(p_doc uuid, p_jeton uuid) RETURNS void LANGUAGE sql AS $f$
  UPDATE majordhome.rag_documents SET enrichissement = 'en_cours', enrichissement_jeton = p_jeton,
         enrichissement_bail_jusqua = now() + interval '3 minutes', enrichissement_essais = 2,
         enrichissement_reprendre_apres = now() + interval '1 hour', enrichissement_version = 1
  WHERE id = p_doc
$f$;

-- Remet le document dans un état « faite » reconnaissable (un document que la remise doit défaire).
CREATE FUNCTION pg_temp.faite(p_doc uuid, p_jeton uuid) RETURNS void LANGUAGE sql AS $f$
  UPDATE majordhome.rag_documents SET enrichissement = 'faite', enrichissement_jeton = p_jeton,
         enrichissement_bail_jusqua = now() + interval '3 minutes', enrichissement_essais = 2,
         enrichissement_reprendre_apres = now() + interval '1 hour', enrichissement_version = 1
  WHERE id = p_doc
$f$;

-- Une écriture d'identification (service_role) : rearme le bail d'identification, puis écrit ces cibles.
CREATE FUNCTION pg_temp.identifier(p_doc uuid, p_cibles jsonb) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE j uuid := gen_random_uuid();
BEGIN
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = j,
         identification_bail = now() + interval '3 minutes' WHERE id = p_doc;
  PERFORM public.rag_identification_ecrire(p_doc, j, NULL, p_cibles, '[]'::jsonb);
END $f$;

CREATE FUNCTION pg_temp.cible(p_nature text, p_cible text, p_statut text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('nature', p_nature, 'cible', p_cible, 'origine', 'lecture', 'statut', p_statut, 'confiance', 'haute')
$f$;

DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_membre uuid;
  v_inconnu uuid := gen_random_uuid();
  v_d uuid; v_d2 uuid;
  v_p1 uuid; v_p2 uuid; v_p_autre_gen uuid; v_p_autre_doc uuid;
  v_j uuid := gen_random_uuid();
  v_txt text; v_n int; v_avant bigint; f text; ok boolean; v_rec record;
BEGIN
  -- ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_membre FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  IF v_membre IS NULL THEN RAISE EXCEPTION 'fixtures : aucun membre actif de Mayer'; END IF;

  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle','assertpc','libelle','AssertPc')),
    'modeles', jsonb_build_array(
      jsonb_build_object('cle','assertpc_alpha','marque','assertpc','libelle','Alpha','metier','poele'),
      jsonb_build_object('cle','assertpc_beta','marque','assertpc','libelle','Beta','metier','poele')),
    'electroniques', jsonb_build_array(jsonb_build_object('cle','assertpc_carte','libelle','Carte PC','fabricant','Pc'))));

  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:assertpc-1', 'p/1.pdf', 'Notice PC 1', 'notice', 1, 'pret') RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:assertpc-2', 'p/2.pdf', 'Notice PC 2', 'notice', 1, 'pret') RETURNING id INTO v_d2;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 1, 1, 1, 1, 'Passage un', 'Passage un') RETURNING id INTO v_p1;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 1, 2, 2, 2, 'Passage deux', 'Passage deux') RETURNING id INTO v_p2;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 2, 1, 1, 1, 'Passage ancienne ou future génération', 'x') RETURNING id INTO v_p_autre_gen;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d2, 'commune', 1, 1, 1, 1, 'Passage d''un autre document', 'x') RETURNING id INTO v_p_autre_doc;
  INSERT INTO prealables_fx VALUES ('d', v_d), ('d2', v_d2), ('p1', v_p1), ('p2', v_p2);

  -- ── (1) colonnes, CHECK, table, droits ──────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['enrichissement', 'enrichissement_version', 'enrichissement_jeton', 'enrichissement_bail_jusqua',
                           'enrichissement_essais', 'enrichissement_reprendre_apres'] LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'rag_documents' AND column_name = f) THEN
      RAISE EXCEPTION '(1) colonne absente : rag_documents.%', f;
    END IF;
    IF has_column_privilege('authenticated', 'majordhome.rag_documents', f, 'SELECT') THEN
      RAISE EXCEPTION '(1) rag_documents.% lisible par authenticated', f;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND (d.enrichissement IS NOT NULL OR d.enrichissement_essais <> 0)) THEN
    RAISE EXCEPTION '(1) un document neuf n''a jamais été tenté : enrichissement NULL, essais 0';
  END IF;
  ok := false;
  BEGIN
    UPDATE majordhome.rag_documents SET enrichissement = 'xyz' WHERE id = v_d;
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(1) un état d''enrichissement hors liste doit être refusé'; END IF;
  FOREACH f IN ARRAY ARRAY['a_faire', 'en_cours', 'faite', 'echec'] LOOP
    UPDATE majordhome.rag_documents SET enrichissement = f WHERE id = v_d;
  END LOOP;
  UPDATE majordhome.rag_documents SET enrichissement = NULL WHERE id = v_d;

  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'majordhome' AND c.relname = 'rag_passage_cibles' AND c.relrowsecurity) THEN
    RAISE EXCEPTION '(1) rag_passage_cibles absente ou sans RLS';
  END IF;
  FOREACH f IN ARRAY ARRAY['rag_passage_cibles_nature_check', 'rag_passage_cibles_statut_check', 'rag_passage_cibles_origine_check'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'majordhome.rag_passage_cibles'::regclass AND k.conname = f AND k.contype = 'c') THEN
      RAISE EXCEPTION '(1) contrainte nommée absente : %', f;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'majordhome.rag_passage_cibles', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_passage_cibles', 'INSERT')
     OR has_table_privilege('authenticated', 'majordhome.rag_passage_cibles', 'UPDATE')
     OR has_table_privilege('authenticated', 'majordhome.rag_passage_cibles', 'DELETE') THEN
    RAISE EXCEPTION '(1) droits de rag_passage_cibles : anon lit ou authenticated écrit';
  END IF;
  IF NOT has_table_privilege('authenticated', 'majordhome.rag_passage_cibles', 'SELECT')
     OR NOT has_table_privilege('service_role', 'majordhome.rag_passage_cibles', 'SELECT') THEN
    RAISE EXCEPTION '(1) rag_passage_cibles : lecture authenticated (RLS) et service_role attendue';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.rag_passage_cibles_ecrire(uuid, uuid, integer, jsonb)',
                           'majordhome.rag_enrichissement_remettre(uuid, text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR has_function_privilege('public', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(1) % exécutable par PUBLIC, anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(1) % fermée à service_role', f; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE')
     OR has_function_privilege('public', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '(1) rag_identification_ecrire recréée : droits attendus service_role seul';
  END IF;
  -- la nature de l'étiquette d'un passage = celle d'un document, même vocabulaire (alarme viendra en section 2, aux deux)
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine)
      VALUES (v_p1, 1, 'inconnue', 'x', 'posee', 'lecture');
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(1) une nature hors liste doit être refusée'; END IF;
  ok := false;
  BEGIN
    INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine)
      VALUES (v_p1, 1, 'marque', 'assertpc', 'xyz', 'lecture');
  EXCEPTION WHEN check_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(1) un statut hors liste doit être refusé'; END IF;

  -- ── (2) écriture sous jeton valide, puis remplacement des seuls passages cités ──────────────────────────────
  PERFORM pg_temp.armer(v_d, v_j);
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(
             pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p1, 'modele', 'assertpc_alpha'),
             pg_temp.ligne(v_p2, 'electronique', 'assertpc_carte', 'a_valider')));
  IF v_txt <> 'ok:3' THEN RAISE EXCEPTION '(2) première écriture : %', v_txt; END IF;
  SELECT count(*) INTO v_n FROM majordhome.rag_passage_cibles c WHERE c.passage_id IN (v_p1, v_p2) AND c.generation = 1;
  IF v_n <> 3 THEN RAISE EXCEPTION '(2) 3 lignes attendues, % trouvées', v_n; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p2 AND c.nature = 'electronique'
                   AND c.cible = 'assertpc_carte' AND c.statut = 'a_valider' AND c.origine = 'lecture'
                   AND c.confiance = 'haute' AND c.raison = 'test') THEN
    RAISE EXCEPTION '(2) ligne a_valider mal écrite';
  END IF;
  -- le second appel cite le seul passage 1 : ses lignes sont REMPLACÉES, celles du passage 2 ne bougent pas
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'modele', 'assertpc_beta')));
  IF v_txt <> 'ok:1' THEN RAISE EXCEPTION '(2) second appel : %', v_txt; END IF;
  IF (SELECT string_agg(c.cible, ',' ORDER BY c.cible) FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p1) <> 'assertpc_beta' THEN
    RAISE EXCEPTION '(2) les lignes du passage cité doivent être remplacées';
  END IF;
  IF (SELECT count(*) FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p2) <> 1 THEN
    RAISE EXCEPTION '(2) les lignes d''un passage non cité ne doivent pas être touchées';
  END IF;
  -- l'écrivain ne touche pas à l'état du document : c'est à l'appelant de le faire avancer
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours' AND d.enrichissement_jeton = v_j) THEN
    RAISE EXCEPTION '(2) l''écrivain ne doit pas modifier l''état du document';
  END IF;
  -- un tableau vide écrit zéro ligne, sans rien supprimer
  v_txt := pg_temp.ecrire(v_d, v_j, 1, '[]'::jsonb);
  IF v_txt <> 'ok:0' OR (SELECT count(*) FROM majordhome.rag_passage_cibles c WHERE c.passage_id IN (v_p1, v_p2)) <> 2 THEN
    RAISE EXCEPTION '(2) tableau vide : % ', v_txt;
  END IF;

  -- un passage cité SANS cible est vidé ; les autres passages ne bougent pas ; la ligne compte 0
  PERFORM pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p2, 'modele', 'assertpc_alpha')));
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p1)));
  IF v_txt <> 'ok:0' THEN RAISE EXCEPTION '(2) passage cité sans cible : % (0 ligne écrite attendue)', v_txt; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p1) THEN
    RAISE EXCEPTION '(2) les lignes d''un passage cité sans cible doivent disparaître';
  END IF;
  IF (SELECT count(*) FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p2) <> 1 THEN
    RAISE EXCEPTION '(2) les lignes d''un passage non cité ne doivent pas bouger';
  END IF;
  -- mélange : une ligne vide et une ligne pleine → seule la pleine compte
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p2, 'nature', NULL, 'cible', NULL),
                                                       pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'ok:1' OR EXISTS (SELECT 1 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p2) THEN
    RAISE EXCEPTION '(2) ligne vide (nulls) + ligne pleine : %', v_txt;
  END IF;
  PERFORM pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p2, 'modele', 'assertpc_alpha')));
  PERFORM pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'modele', 'assertpc_beta'), pg_temp.ligne(v_p2, 'electronique', 'assertpc_carte', 'a_valider')));
  PERFORM pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'modele', 'assertpc_beta')));

  -- ── (3) les cinq refus : rien n'est écrit ───────────────────────────────────────────────────────────────────
  CREATE TEMP TABLE photo_avant ON COMMIT DROP AS SELECT c.* FROM majordhome.rag_passage_cibles c;
  -- jeton ≠ jeton du document
  v_txt := pg_temp.ecrire(v_d, gen_random_uuid(), 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(3) mauvais jeton : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, NULL, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(3) jeton nul : %', v_txt; END IF;
  -- document pas « en_cours » (même jeton)
  UPDATE majordhome.rag_documents SET enrichissement = 'a_faire' WHERE id = v_d;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(3) document pas en cours : %', v_txt; END IF;
  -- bail expiré
  PERFORM pg_temp.armer(v_d, v_j);
  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'bail_expire' THEN RAISE EXCEPTION '(3) bail expiré : %', v_txt; END IF;
  PERFORM pg_temp.armer(v_d, v_j);
  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = NULL WHERE id = v_d;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'bail_expire' THEN RAISE EXCEPTION '(3) bail absent : %', v_txt; END IF;
  PERFORM pg_temp.armer(v_d, v_j);
  -- génération qui n'est plus la génération active
  v_txt := pg_temp.ecrire(v_d, v_j, 2, jsonb_build_array(pg_temp.ligne(v_p_autre_gen, 'marque', 'assertpc')));
  IF v_txt <> 'generation_changee' THEN RAISE EXCEPTION '(3) génération changée : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, NULL, '[]'::jsonb);
  IF v_txt <> 'generation_changee' THEN RAISE EXCEPTION '(3) génération nulle : %', v_txt; END IF;
  -- passage d'un autre document, puis d'une autre génération du même document
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p_autre_doc, 'marque', 'assertpc')));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage d''un autre document : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p_autre_gen, 'marque', 'assertpc')));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage d''une autre génération : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(gen_random_uuid(), 'marque', 'assertpc')));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage inexistant : %', v_txt; END IF;
  -- cible absente de la référence commune (la seconde ligne seulement : la première, valide, ne doit rien laisser)
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p2, 'modele', 'assertpc_fantome')));
  IF v_txt <> 'cible_inconnue' THEN RAISE EXCEPTION '(3) cible inconnue : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'electronique', 'assertpc_alpha')));
  IF v_txt <> 'cible_inconnue' THEN RAISE EXCEPTION '(3) cible d''une autre nature : %', v_txt; END IF;
  -- forme de la demande
  v_txt := pg_temp.ecrire(v_d, v_j, 1, '{}'::jsonb);
  IF v_txt <> 'parametres_invalides' THEN RAISE EXCEPTION '(3) p_lignes pas un tableau : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p1, 'nature', 'marque', 'cible', 'assertpc',
                                                                           'statut', 'rejetee_peut_etre', 'origine', 'lecture')));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) statut hors liste : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p1, 'nature', 'marque')));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) nature sans cible : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p1, 'cible', 'assertpc')));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) cible sans nature : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p_autre_doc)));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage étranger sans cible : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(gen_random_uuid(), v_j, 1, '[]'::jsonb);
  IF v_txt <> 'document_introuvable' THEN RAISE EXCEPTION '(3) document inconnu : %', v_txt; END IF;
  -- rien d'écrit par aucun de ces refus
  IF EXISTS (SELECT 1 FROM majordhome.rag_passage_cibles c WHERE NOT EXISTS (SELECT 1 FROM photo_avant a WHERE a.passage_id = c.passage_id AND a.nature = c.nature AND a.cible = c.cible AND a.statut = c.statut))
     OR (SELECT count(*) FROM majordhome.rag_passage_cibles) <> (SELECT count(*) FROM photo_avant) THEN
    RAISE EXCEPTION '(3) un refus a laissé des lignes derrière lui';
  END IF;
  DROP TABLE photo_avant;

  -- ── (4) l'identification qui change les cibles POSÉES remet l'enrichissement à « a_faire » ─────────────────
  PERFORM pg_temp.faite(v_d, v_j);
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL
                   AND d.enrichissement_essais = 0 AND d.enrichissement_reprendre_apres IS NULL) THEN
    RAISE EXCEPTION '(4) une cible posée ajoutée doit remettre à a_faire (jeton NULL, essais 0, reprise NULL) : %',
      (SELECT row(d.enrichissement, d.enrichissement_jeton, d.enrichissement_essais, d.enrichissement_reprendre_apres)::text FROM majordhome.rag_documents d WHERE d.id = v_d);
  END IF;
  -- l'écriture d'identification elle-même a bien fait son travail
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.identification = 'faite') THEN
    RAISE EXCEPTION '(4) rag_identification_ecrire doit toujours conclure l''identification';
  END IF;
  -- une cible « a_valider » de plus : l'ensemble des posées est le même → l'état ne bouge pas
  PERFORM pg_temp.faite(v_d, v_j);
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee'), pg_temp.cible('modele', 'assertpc_beta', 'a_valider')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'faite' AND d.enrichissement_jeton = v_j
                   AND d.enrichissement_essais = 2 AND d.enrichissement_reprendre_apres IS NOT NULL) THEN
    RAISE EXCEPTION '(4) une cible a_valider ajoutée ne doit rien remettre';
  END IF;
  -- les mêmes cibles réécrites : inchangé
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee'), pg_temp.cible('modele', 'assertpc_beta', 'a_valider')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'faite' AND d.enrichissement_jeton = v_j AND d.enrichissement_essais = 2) THEN
    RAISE EXCEPTION '(4) les mêmes cibles réécrites ne doivent rien remettre';
  END IF;
  -- une a_valider qui devient posée : l'ensemble a changé
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee'), pg_temp.cible('modele', 'assertpc_beta', 'posee')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL AND d.enrichissement_essais = 0) THEN
    RAISE EXCEPTION '(4) une cible qui devient posée doit remettre à a_faire';
  END IF;
  -- une posée qui disparaît : l'ensemble a changé aussi
  PERFORM pg_temp.faite(v_d, v_j);
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL) THEN
    RAISE EXCEPTION '(4) une cible posée retirée doit remettre à a_faire';
  END IF;
  -- la plage de série fait partie de la cible posée
  PERFORM pg_temp.faite(v_d, v_j);
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(jsonb_build_object('nature', 'marque', 'cible', 'assertpc', 'origine', 'lecture',
                                                                     'statut', 'posee', 'confiance', 'haute', 'serie_min', 100, 'serie_max', 200)));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire') THEN
    RAISE EXCEPTION '(4) une plage de série ajoutée à une cible posée doit remettre à a_faire';
  END IF;
  -- un document jamais tenté (NULL) : sans effet visible, il reste « jamais tenté ou a_faire »
  UPDATE majordhome.rag_documents SET enrichissement = NULL WHERE id = v_d2;
  PERFORM pg_temp.identifier(v_d2, jsonb_build_array(pg_temp.cible('marque', 'assertpc', 'posee')));
  IF (SELECT d.enrichissement FROM majordhome.rag_documents d WHERE d.id = v_d2) IS NOT NULL
     AND (SELECT d.enrichissement FROM majordhome.rag_documents d WHERE d.id = v_d2) <> 'a_faire' THEN
    RAISE EXCEPTION '(4) un document jamais tenté reste NULL ou a_faire';
  END IF;

  -- ── (5) nouvelle génération → a_faire ; la même valeur réécrite ne remet rien ────────────────────────────────
  PERFORM pg_temp.faite(v_d, v_j);
  UPDATE majordhome.rag_documents SET generation_active = generation_active, titre = 'Notice PC 1 bis' WHERE id = v_d;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'faite' AND d.enrichissement_jeton = v_j) THEN
    RAISE EXCEPTION '(5) une génération réécrite à l''identique ne doit rien remettre';
  END IF;
  UPDATE majordhome.rag_documents SET titre = 'Notice PC 1 ter' WHERE id = v_d;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'faite') THEN
    RAISE EXCEPTION '(5) une autre colonne modifiée ne doit rien remettre';
  END IF;
  UPDATE majordhome.rag_documents SET generation_active = 2 WHERE id = v_d;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL
                   AND d.enrichissement_essais = 0 AND d.enrichissement_reprendre_apres IS NULL) THEN
    RAISE EXCEPTION '(5) une nouvelle génération active doit remettre à a_faire';
  END IF;
  -- l'écrivain refuse alors la génération précédente
  PERFORM pg_temp.armer(v_d, v_j);
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc')));
  IF v_txt <> 'generation_changee' THEN RAISE EXCEPTION '(5) après bascule, la génération 1 doit être refusée : %', v_txt; END IF;
  -- remise : raison contrôlée contre la liste
  FOREACH f IN ARRAY ARRAY['cible_posee', 'validation', 'generation'] LOOP
    PERFORM pg_temp.faite(v_d, v_j);
    PERFORM majordhome.rag_enrichissement_remettre(v_d, f);
    IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL) THEN
      RAISE EXCEPTION '(5) remise « % » sans effet', f;
    END IF;
  END LOOP;
  ok := false;
  BEGIN
    PERFORM majordhome.rag_enrichissement_remettre(v_d, 'au_hasard');
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) une raison hors liste doit être refusée'; END IF;
  ok := false;
  BEGIN
    PERFORM majordhome.rag_enrichissement_remettre(v_d, NULL);
  EXCEPTION WHEN SQLSTATE '22023' THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(5) une raison nulle doit être refusée (garde positive)'; END IF;

  -- ── (6) RLS : un membre lit les cibles d'un passage commun, anon rien ; authenticated n'exécute rien ───────
  UPDATE majordhome.rag_documents SET generation_active = 1 WHERE id = v_d;
  PERFORM pg_temp.armer(v_d, v_j);
  PERFORM pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'marque', 'assertpc'), pg_temp.ligne(v_p2, 'modele', 'assertpc_alpha')));
  SELECT count(*) INTO v_avant FROM majordhome.rag_passage_cibles c WHERE c.passage_id IN (v_p1, v_p2);
  IF v_avant <> 2 THEN RAISE EXCEPTION '(6) fixtures : % lignes', v_avant; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_passage_cibles c WHERE c.passage_id IN (v_p1, v_p2);
  RESET ROLE;
  IF v_n <> 2 THEN RAISE EXCEPTION '(6) un membre doit lire les cibles d''un passage commun (% lues)', v_n; END IF;
  -- authenticated ne peut ni écrire dans la table ni appeler l'écrivain / la remise
  FOREACH f IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'ECRIRE', 'REMETTRE'] LOOP
    ok := false;
    SET LOCAL ROLE authenticated;
    BEGIN
      IF f = 'INSERT' THEN
        INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine) VALUES (v_p1, 1, 'marque', 'assertpc', 'posee', 'lecture');
      ELSIF f = 'UPDATE' THEN
        UPDATE majordhome.rag_passage_cibles SET raison = 'pirate';
      ELSIF f = 'DELETE' THEN
        DELETE FROM majordhome.rag_passage_cibles;
      ELSIF f = 'ECRIRE' THEN
        PERFORM public.rag_passage_cibles_ecrire(v_d, v_j, 1, '[]'::jsonb);
      ELSE
        PERFORM majordhome.rag_enrichissement_remettre(v_d, 'validation');
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN ok := true;
    END;
    RESET ROLE;
    IF NOT ok THEN RAISE EXCEPTION '(6) authenticated ne doit pas pouvoir faire : %', f; END IF;
  END LOOP;
  -- un utilisateur qui n'est membre d'aucune entreprise ne lit rien
  PERFORM set_config('request.jwt.claim.sub', v_inconnu::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_inconnu, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.rag_passage_cibles c;
  RESET ROLE;
  IF v_n <> 0 THEN RAISE EXCEPTION '(6) un inconnu ne doit lire aucune cible (% lues)', v_n; END IF;
  -- anon : aucun droit
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  ok := false;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM count(*) FROM majordhome.rag_passage_cibles;
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  RESET ROLE;
  IF NOT ok THEN RAISE EXCEPTION '(6) anon ne doit rien lire'; END IF;

  -- supprimer un passage emporte ses cibles (la ré-indexation d'un document ne laisse aucune cible orpheline)
  DELETE FROM majordhome.rag_passages WHERE id = v_p2;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p2) THEN
    RAISE EXCEPTION '(6) les cibles d''un passage supprimé doivent disparaître avec lui';
  END IF;

  RAISE NOTICE 'assert-prealables-enrichissement : OK (1)-(6)';
END $$;
ROLLBACK;
