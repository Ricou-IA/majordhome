-- assert-prealables-enrichissement.sql — vérifie 20261209_3_prealables_enrichissement.sql (étiquetage, tranche 3, préalables).
-- Section 1 (tâche 2) : état de l'étape d'enrichissement sur rag_documents, cibles par passage (rag_passage_cibles) et
-- son écrivain, remise à « a_faire » (par un changement de cibles posées, par une nouvelle génération).
-- Section 2 (tâche 3) : ref_cle_code, alarmes sous leur carte, concepts, héritages de métiers, nature « alarme »,
-- propositions d'alarme, validation et chargeur étendus (groupes (7) à (16)). Section 3 : candidats d'un document (17)-(24).
-- (25) : majordhome.ref_propositions_noter (écrivain interne des propositions, section 1.5).
-- Chaîne : 20261130_2, 20261130_3, 20261130_4, 20261130_5, 20261130_6, 20261201_1, 20261201_3, 20261202_1, 20261203_1,
-- 20261203_2, 20261203_3, 20261205_1, 20261205_2, 20261207_1, 20261207_2, 20261207_3, 20261209_1, 20261209_3.
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées (ROLLBACK).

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

-- ===============================================================================================================
-- SECTION 2 (tâche 3) : alarmes, concepts, héritages de métiers dans la référence commune
-- Groupes (7) à (16). Fixtures propres (préfixe « assertal »), indépendantes de celles de la section 1.
-- ===============================================================================================================

-- Exécute un ordre SQL ; rend « ok » ou « SQLSTATE:message » (la sous-transaction annule l'ordre refusé).
CREATE FUNCTION pg_temp.essai(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

-- Appelle le chargeur ; rend « ok:<compteurs> » ou « SQLSTATE:message ».
CREATE FUNCTION pg_temp.charger(p_lot jsonb) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  RETURN 'ok:' || public.ref_reference_charger(p_lot)::text;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

-- Appelle la validation ; rend « ok » ou « SQLSTATE:message ».
CREATE FUNCTION pg_temp.agir(p_geste text, p_id uuid, p_correction jsonb) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM public.reference_validation_agir(p_geste, p_id, p_correction, 'Eric');
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

DO $$
DECLARE
  v_membre uuid;
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_d uuid; v_p1 uuid;
  v_j uuid := gen_random_uuid();
  v_txt text; v_n int; v_n2 int; f text; ok boolean; v_rec record; r jsonb; r2 jsonb;
  v_prop uuid; v_prop2 uuid; v_prop3 uuid; v_prop4 uuid;
  v_c_carte_b uuid; v_c_modele uuid; v_c_carte uuid; v_c_dup uuid; v_c_alarme uuid;
BEGIN
  SELECT om.user_id INTO v_membre FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  IF v_membre IS NULL THEN RAISE EXCEPTION 'fixtures : aucun membre actif de Mayer'; END IF;

  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle','assertal','libelle','AssertAl')),
    'modeles', jsonb_build_array(jsonb_build_object('cle','assertal_alpha','marque','assertal','libelle','Alpha','metier','poele')),
    'electroniques', jsonb_build_array(
      jsonb_build_object('cle','assertal_carte_a','libelle','Carte A','fabricant','Al'),
      jsonb_build_object('cle','assertal_carte_b','libelle','Carte B','fabricant','Al'))));

  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:assertal-1', 'al/1.pdf', 'Notice AL 1', 'notice', 1, 'pret') RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 1, 1, 1, 1, 'Passage AL', 'Passage AL') RETURNING id INTO v_p1;

  -- ── (7) ref_cle_code : même jeu que scripts/documents/data/codes-alarmes.json (copie voulue, à tenir identique) ─
  --        Les caractères non ASCII sont écrits en séquences \u : ß = ß, ﬁ = ﬁ, ı = ı, Ä = Ä,
  --          = espace insécable,   = espace fine insécable.
  FOR v_rec IN SELECT * FROM (VALUES
      ('A05', 'A5'), ('a 05', 'A5'), ('A.5', 'A5'), ('AL 04', 'AL4'), ('E108', 'E108'), ('E-108', 'E108'), ('A00', 'A0'),
      ('5.A5', ''), ('A', ''), ('05', ''), ('', ''), ('AB12C', ''),
      (E'ß05', ''), (E'ﬁ1', ''), (E'ı5', ''), (E'A 05', 'A5'), (E'A 05', 'A5'), (E'Ä5', '')
    ) AS t(texte, cle) LOOP
    IF majordhome.ref_cle_code(v_rec.texte) IS DISTINCT FROM v_rec.cle THEN
      RAISE EXCEPTION '(7) ref_cle_code(%) = % ; attendu %', v_rec.texte, majordhome.ref_cle_code(v_rec.texte), v_rec.cle;
    END IF;
  END LOOP;
  IF majordhome.ref_cle_code(NULL) IS DISTINCT FROM '' THEN RAISE EXCEPTION '(7) ref_cle_code(NULL) doit rendre une chaîne vide'; END IF;
  IF majordhome.ref_cle_code(E'A5\n') <> '' OR majordhome.ref_cle_code(E'A\t05') <> 'A5' THEN
    RAISE EXCEPTION '(7) retour à la ligne : refusé ; tabulation : séparateur';
  END IF;
  -- jamais l'une pour l'autre : cleNom garde les zéros
  IF majordhome.ref_cle_nom('A05') <> 'a05' OR majordhome.ref_cle_code('A05') <> 'A5' THEN
    RAISE EXCEPTION '(7) ref_cle_nom garde les zéros, ref_cle_code non';
  END IF;
  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'majordhome.ref_cle_code(text)'::regprocedure) <> 'i' THEN
    RAISE EXCEPTION '(7) ref_cle_code doit être IMMUTABLE';
  END IF;
  IF has_function_privilege('anon', 'majordhome.ref_cle_code(text)', 'EXECUTE') OR has_function_privilege('public', 'majordhome.ref_cle_code(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '(7) ref_cle_code ouverte à anon ou PUBLIC';
  END IF;

  -- ── (8) alarmes : toujours sous une carte, unicité (carte, code_cle), droits ────────────────────────────────
  FOREACH f IN ARRAY ARRAY['ref_alarmes', 'ref_concepts', 'ref_metier_heritages'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'majordhome' AND c.relname = f AND c.relrowsecurity) THEN
      RAISE EXCEPTION '(8) % absente ou sans RLS', f;
    END IF;
    IF has_table_privilege('anon', 'majordhome.' || f, 'SELECT')
       OR has_table_privilege('authenticated', 'majordhome.' || f, 'INSERT')
       OR has_table_privilege('authenticated', 'majordhome.' || f, 'UPDATE')
       OR has_table_privilege('authenticated', 'majordhome.' || f, 'DELETE') THEN
      RAISE EXCEPTION '(8) droits de % : anon lit ou authenticated écrit', f;
    END IF;
    IF NOT has_table_privilege('authenticated', 'majordhome.' || f, 'SELECT') OR NOT has_table_privilege('service_role', 'majordhome.' || f, 'SELECT') THEN
      RAISE EXCEPTION '(8) % : lecture authenticated (RLS) et service_role attendue', f;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = f AND cmd = 'SELECT') THEN
      RAISE EXCEPTION '(8) % sans règle de lecture', f;
    END IF;
  END LOOP;
  FOR v_rec IN SELECT * FROM (VALUES ('ref_alarmes', 'cle'), ('ref_alarmes', 'electronique'), ('ref_alarmes', 'code'), ('ref_alarmes', 'code_cle'),
                                    ('ref_alarmes', 'libelle'), ('ref_alarmes', 'actif'), ('ref_concepts', 'metier'), ('ref_concepts', 'famille_concept'),
                                    ('ref_concepts', 'parent'), ('ref_concepts', 'mots'), ('ref_metier_heritages', 'metier'),
                                    ('ref_metier_heritages', 'herite_de'), ('ref_propositions', 'electronique')) AS t(tbl, col) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = v_rec.tbl AND column_name = v_rec.col) THEN
      RAISE EXCEPTION '(8) colonne absente : %.%', v_rec.tbl, v_rec.col;
    END IF;
  END LOOP;

  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertal_a5_a', 'assertal_carte_a', 'A05', 'Alarme A5 carte A')$q$);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(8) alarme valide refusée : %', v_txt; END IF;
  IF (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertal_a5_a') <> 'A5' THEN
    RAISE EXCEPTION '(8) code_cle doit être posé par la base (A05 → A5)';
  END IF;
  -- sans carte : refusée (not_null) ; carte inconnue : refusée (clé étrangère)
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, code, libelle) VALUES ('assertal_sans_carte', 'A05', 'x')$q$);
  IF v_txt NOT LIKE '23502:%' THEN RAISE EXCEPTION '(8) une alarme sans carte doit être refusée (23502) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle) VALUES ('assertal_carte_inconnue', 'assertal_rien', 'A05', 'x')$q$);
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(8) une alarme sous une carte inconnue doit être refusée (23503) : %', v_txt; END IF;
  -- même code (écrit autrement) sous la même carte : refusé ; sous une autre carte : accepté
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle) VALUES ('assertal_a5_bis', 'assertal_carte_a', 'a 5', 'doublon')$q$);
  IF v_txt NOT LIKE '23505:%' THEN RAISE EXCEPTION '(8) doublon (carte, code_cle) : refus 23505 attendu : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle) VALUES ('assertal_a5_b', 'assertal_carte_b', 'A.5', 'Alarme A5 carte B')$q$);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(8) le même code sous une autre carte doit être accepté : %', v_txt; END IF;
  -- un code illisible est refusé ; un code_cle fourni par l'appelant est ignoré
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle) VALUES ('assertal_mauvais', 'assertal_carte_a', '5.A5', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(8) un code illisible doit être refusé (23514) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, code_cle, libelle) VALUES ('assertal_b7', 'assertal_carte_a', 'B07', 'ZZ9', 'B7')$q$);
  IF v_txt <> 'ok' OR (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertal_b7') <> 'B7' THEN
    RAISE EXCEPTION '(8) code_cle fourni par l''appelant : ignoré, recalculé (B7) : %', v_txt;
  END IF;
  UPDATE majordhome.ref_alarmes SET code = 'B08' WHERE cle = 'assertal_b7';
  IF (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertal_b7') <> 'B8' THEN
    RAISE EXCEPTION '(8) un code modifié recalcule code_cle';
  END IF;
  IF NOT (SELECT actif FROM majordhome.ref_alarmes WHERE cle = 'assertal_b7') THEN RAISE EXCEPTION '(8) actif par défaut'; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle) VALUES ('Mauvaise Cle', 'assertal_carte_a', 'C01', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(8) clé d''alarme hors format : %', v_txt; END IF;

  -- ── (9) alias d'alarme : vers une alarme qui existe ; ref_cible_existe ──────────────────────────────────────
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('alarme', 'assertal_inexistante', 'Alarme fantôme', 'x')$q$);
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(9) un alias d''alarme vers une alarme inexistante doit être refusé (23503) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('alarme', 'assertal_a5_a', 'Alarme bougie', 'x')$q$);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(9) un alias d''alarme vers une alarme existante : %', v_txt; END IF;
  IF (SELECT texte_cle FROM majordhome.ref_alias WHERE nature = 'alarme' AND cible = 'assertal_a5_a') <> 'alarme bougie' THEN
    RAISE EXCEPTION '(9) texte_cle d''un alias d''alarme posé par la base (ref_cle_nom)';
  END IF;
  v_txt := pg_temp.essai($q$UPDATE majordhome.ref_alias SET cible = 'assertal_inexistante' WHERE nature = 'alarme' AND cible = 'assertal_a5_a'$q$);
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(9) rediriger un alias d''alarme vers une alarme inexistante : refus attendu : %', v_txt; END IF;
  IF NOT majordhome.ref_cible_existe('alarme', 'assertal_a5_a') OR majordhome.ref_cible_existe('alarme', 'assertal_inexistante')
     OR majordhome.ref_cible_existe('alarme', 'assertal_carte_a') THEN
    RAISE EXCEPTION '(9) ref_cible_existe(alarme, …) : vrai pour une alarme, faux sinon (une carte n''est pas une alarme)';
  END IF;
  IF NOT majordhome.ref_cible_existe('marque', 'assertal') OR majordhome.ref_cible_existe('marque', 'assertal_a5_a') THEN
    RAISE EXCEPTION '(9) ref_cible_existe : les autres natures sont inchangées';
  END IF;

  -- ── (10) la nature « alarme » dans les quatre CHECK, sous un nom explicite ──────────────────────────────────
  FOREACH f IN ARRAY ARRAY['ref_alias', 'rag_document_cibles', 'rag_passage_cibles', 'ref_propositions'] LOOP
    SELECT count(*) INTO v_n FROM pg_constraint k
     WHERE k.conrelid = ('majordhome.' || f)::regclass AND k.contype = 'c'
       AND k.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = 'nature')];
    IF v_n <> 1 THEN RAISE EXCEPTION '(10) % : un seul CHECK sur nature attendu, % trouvés', f, v_n; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = ('majordhome.' || f)::regclass AND k.conname = f || '_nature_check'
                    AND k.contype = 'c' AND pg_get_constraintdef(k.oid) LIKE '%alarme%') THEN
      RAISE EXCEPTION '(10) % : contrainte %_nature_check avec « alarme » attendue', f, f;
    END IF;
  END LOOP;
  -- les autres natures de ref_alias restent admises, et « famille » n'y est pas ajoutée
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('famille', 'assertal_alpha', 'x', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(10) ref_alias n''admet pas la nature famille (inchangé) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('xyz', 'x', 'x', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(10) ref_alias : nature hors liste refusée : %', v_txt; END IF;
  v_txt := pg_temp.essai(format($q$INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut) VALUES (%L, 'xyz', 'x', 'lecture', 'posee')$q$, v_d));
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(10) rag_document_cibles : nature hors liste refusée : %', v_txt; END IF;
  v_txt := pg_temp.essai(format($q$INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine) VALUES (%L, 1, 'xyz', 'x', 'posee', 'lecture')$q$, v_p1));
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(10) rag_passage_cibles : nature hors liste refusée : %', v_txt; END IF;
  -- une cible d'alarme se pose sur un document (identification) et sur un passage (écrivain), si l'alarme existe
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(pg_temp.cible('alarme', 'assertal_a5_a', 'posee')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'alarme' AND c.cible = 'assertal_a5_a' AND c.statut = 'posee') THEN
    RAISE EXCEPTION '(10) une cible d''alarme se pose sur un document';
  END IF;
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  v_txt := pg_temp.essai(format($q$SELECT public.rag_identification_ecrire(%L, %L, NULL, %L::jsonb, '[]'::jsonb)$q$, v_d, v_j,
                                jsonb_build_array(pg_temp.cible('alarme', 'assertal_inconnue', 'posee'))::text));
  IF v_txt NOT LIKE '22023:cible_inconnue%' THEN RAISE EXCEPTION '(10) une cible d''alarme inconnue sur un document : cible_inconnue attendu : %', v_txt; END IF;
  PERFORM pg_temp.armer(v_d, v_j);
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'alarme', 'assertal_a5_a')));
  IF v_txt <> 'ok:1' THEN RAISE EXCEPTION '(10) une cible d''alarme se pose sur un passage : %', v_txt; END IF;
  v_txt := pg_temp.ecrire(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, 'alarme', 'assertal_inconnue')));
  IF v_txt <> 'cible_inconnue' THEN RAISE EXCEPTION '(10) une cible d''alarme inconnue sur un passage : cible_inconnue attendu, %', v_txt; END IF;

  -- ── (11) propositions d'alarme : toujours sous une carte ; unicité à quatre colonnes ────────────────────────
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle) VALUES ('alarme', 'Alarme sans carte', 'alarme sans carte')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(11) une proposition d''alarme sans carte doit être refusée (23514) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('modele', 'Modèle avec carte', 'modele avec carte', 'assertal_carte_a')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(11) seule une proposition d''alarme porte une carte (23514) : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme carte inconnue', 'alarme carte inconnue', 'assertal_rien')$q$);
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(11) une proposition d''alarme sous une carte inconnue (23503) : %', v_txt; END IF;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme bougie', 'alarme bougie', 'assertal_carte_a') RETURNING id INTO v_prop;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme bougie', 'alarme bougie', 'assertal_carte_b') RETURNING id INTO v_prop2;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme bougie', 'alarme bougie', 'assertal_carte_a')$q$);
  IF v_txt NOT LIKE '23505:%' THEN RAISE EXCEPTION '(11) la même proposition d''alarme sous la même carte : refus 23505 : %', v_txt; END IF;
  -- l'unicité garde son nom (rag_identification_ecrire s'y réfère) et porte les quatre colonnes
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'majordhome.ref_propositions'::regclass AND k.conname = 'ref_propositions_unique'
                  AND k.contype = 'u' AND array_length(k.conkey, 1) = 4) THEN
    RAISE EXCEPTION '(11) ref_propositions_unique : unicité (nature, texte_cle, marque, electronique) attendue';
  END IF;
  -- une proposition qui n'est pas une alarme se dédoublonne comme avant (NULL = NULL)
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES ('modele', 'Alpha 2', 'alpha 2', 'assertal');
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, marque) VALUES ('modele', 'Alpha 2', 'alpha 2', 'assertal')$q$);
  IF v_txt NOT LIKE '23505:%' THEN RAISE EXCEPTION '(11) doublon d''une proposition de modèle : refus 23505 : %', v_txt; END IF;

  -- couverture : alias d'alarme d'une alarme de SA carte (l'alias « alarme bougie » vise l'alarme de la carte A)
  IF NOT majordhome.ref_proposition_couverte('alarme', 'alarme bougie', NULL, 'assertal_carte_a') THEN
    RAISE EXCEPTION '(11) une proposition d''alarme est couverte par l''alias d''une alarme de sa carte';
  END IF;
  IF majordhome.ref_proposition_couverte('alarme', 'alarme bougie', NULL, 'assertal_carte_b') THEN
    RAISE EXCEPTION '(11) l''alias d''une alarme de la carte A ne couvre pas la même proposition sous la carte B';
  END IF;
  IF majordhome.ref_proposition_couverte('alarme', 'alarme bougie', NULL, NULL) OR majordhome.ref_proposition_couverte('alarme', 'alarme bougie', NULL) THEN
    RAISE EXCEPTION '(11) sans carte, une proposition d''alarme n''est jamais couverte';
  END IF;
  -- les natures d'avant : même verdict avec ou sans la forme à trois arguments
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES ('modele', 'assertal_alpha', 'Alpha 2', 'x');
  IF NOT majordhome.ref_proposition_couverte('modele', 'alpha 2', 'assertal') OR NOT majordhome.ref_proposition_couverte('modele', 'alpha 2', 'assertal', NULL)
     OR majordhome.ref_proposition_couverte('modele', 'alpha 2', 'autremarque') THEN
    RAISE EXCEPTION '(11) ref_proposition_couverte : natures d''avant inchangées (modèle sous sa marque)';
  END IF;

  -- la file de validation : la proposition d'alarme non couverte porte sa carte, la couverte n'y est plus
  r := public.reference_validation_lister(500, NULL);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p WHERE (p->>'id')::uuid = v_prop) THEN
    RAISE EXCEPTION '(11) une proposition d''alarme couverte n''est plus listée';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'propositions') p
                 WHERE (p->>'id')::uuid = v_prop2 AND p->>'nature' = 'alarme' AND p->>'electronique' = 'assertal_carte_b') THEN
    RAISE EXCEPTION '(11) la proposition d''alarme non couverte est listée avec sa carte : %', r->'propositions';
  END IF;

  -- ajouter : crée l'alarme sous la carte de la proposition (jamais celle de la correction) et son alias
  v_txt := pg_temp.agir('ajouter', v_prop2, '{"cle":"assertal_pression_b","libelle":"Pression"}'::jsonb);
  IF v_txt NOT LIKE '22023:%' THEN RAISE EXCEPTION '(11) ajouter une alarme sans code : correction_invalide attendu : %', v_txt; END IF;
  v_txt := pg_temp.agir('ajouter', v_prop2, '{"cle":"assertal_pression_b","code":"5.A5","libelle":"Pression"}'::jsonb);
  IF v_txt NOT LIKE '22023:%' THEN RAISE EXCEPTION '(11) ajouter une alarme au code illisible : correction_invalide attendu : %', v_txt; END IF;
  v_txt := pg_temp.agir('ajouter', v_prop2, '{"cle":"assertal_pression_b","code":"B09","libelle":"Pression","electronique":"assertal_carte_a"}'::jsonb);
  IF v_txt NOT LIKE '22023:%' OR EXISTS (SELECT 1 FROM majordhome.ref_alarmes WHERE cle = 'assertal_pression_b')
     OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop2) <> 'ouverte' THEN
    RAISE EXCEPTION '(11) une carte de correction différente de celle de la proposition : correction_invalide, rien d''écrit : %', v_txt;
  END IF;
  -- la même carte que la proposition (ou aucune) est acceptée
  v_txt := pg_temp.agir('ajouter', v_prop2, '{"cle":"assertal_pression_b","code":"B09","libelle":"Pression","electronique":"assertal_carte_b"}'::jsonb);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(11) ajouter une proposition d''alarme : %', v_txt; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = 'assertal_pression_b' AND a.electronique = 'assertal_carte_b'
                   AND a.code = 'B09' AND a.code_cle = 'B9' AND a.libelle = 'Pression' AND a.actif) THEN
    RAISE EXCEPTION '(11) l''alarme doit être créée sous la carte de la proposition (carte B), pas celle de la correction';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alias a WHERE a.nature = 'alarme' AND a.cible = 'assertal_pression_b' AND a.texte_cle = 'alarme bougie') THEN
    RAISE EXCEPTION '(11) le texte de la proposition devient un alias d''alarme';
  END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop2) <> 'ajoutee' THEN RAISE EXCEPTION '(11) proposition ajoutée'; END IF;
  -- un code déjà pris sous la carte : unicité (23505), rien n'est écrit
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme neuf', 'alarme neuf', 'assertal_carte_b') RETURNING id INTO v_prop3;
  v_txt := pg_temp.agir('ajouter', v_prop3, '{"cle":"assertal_neuf_b","code":"b 09","libelle":"Neuf"}'::jsonb);
  IF v_txt NOT LIKE '23505:%' THEN RAISE EXCEPTION '(11) ajouter une alarme dont le code existe sous la carte : 23505 attendu : %', v_txt; END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop3) <> 'ouverte' OR EXISTS (SELECT 1 FROM majordhome.ref_alarmes WHERE cle = 'assertal_neuf_b') THEN
    RAISE EXCEPTION '(11) un ajout refusé n''écrit rien';
  END IF;
  -- rattacher : à une alarme de la même carte seulement
  v_txt := pg_temp.agir('rattacher', v_prop3, '{"cible":"assertal_a5_a"}'::jsonb);
  IF v_txt NOT LIKE 'P0001:cible_inconnue%' THEN RAISE EXCEPTION '(11) rattacher à l''alarme d''une autre carte : cible_inconnue attendu : %', v_txt; END IF;
  v_txt := pg_temp.agir('rattacher', v_prop3, '{"cible":"assertal_inexistante"}'::jsonb);
  IF v_txt NOT LIKE 'P0001:cible_inconnue%' THEN RAISE EXCEPTION '(11) rattacher à une alarme inconnue : %', v_txt; END IF;
  v_txt := pg_temp.agir('rattacher', v_prop3, '{"cible":"assertal_pression_b"}'::jsonb);
  IF v_txt <> 'ok' OR (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop3) <> 'rattachee'
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_alias a WHERE a.nature = 'alarme' AND a.cible = 'assertal_pression_b' AND a.texte_cle = 'alarme neuf') THEN
    RAISE EXCEPTION '(11) rattacher à une alarme de la même carte : alias et statut : %', v_txt;
  END IF;

  -- chargeur : une proposition d'alarme que la référence couvre devient « rattachee » (journalisée)
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'Alarme allumeur', 'alarme allumeur', 'assertal_carte_a') RETURNING id INTO v_prop4;
  SELECT count(*) INTO v_n FROM majordhome.reference_journal j WHERE j.geste = 'rattachee_au_chargement';
  v_txt := pg_temp.charger(jsonb_build_object('alias', jsonb_build_array(
             jsonb_build_object('nature', 'alarme', 'cible', 'assertal_a5_a', 'texte', 'Alarme allumeur'))));
  IF v_txt NOT LIKE 'ok:%' THEN RAISE EXCEPTION '(11) chargement d''un alias d''alarme : %', v_txt; END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop4) <> 'rattachee' THEN
    RAISE EXCEPTION '(11) la proposition d''alarme couverte doit être close « rattachee » par le chargeur';
  END IF;
  IF (SELECT count(*) FROM majordhome.reference_journal j WHERE j.geste = 'rattachee_au_chargement') < v_n + 1 THEN
    RAISE EXCEPTION '(11) la clôture est journalisée';
  END IF;
  -- un alias d'alarme vers une alarme inconnue refuse tout le lot
  v_txt := pg_temp.charger(jsonb_build_object('alias', jsonb_build_array(
             jsonb_build_object('nature', 'alarme', 'cible', 'assertal_inexistante', 'texte', 'Fantôme'))));
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(11) le chargeur refuse un alias d''alarme inconnue : %', v_txt; END IF;

  -- (11 b) proposition d'alarme déjà ouverte, alarme chargée ensuite sous la même carte (code identique) : couverte et close ;
  --        sous une autre carte : reste ouverte
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'E 77', 'e 77', 'assertal_carte_a') RETURNING id INTO v_prop;
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique) VALUES ('alarme', 'E 77', 'e 77', 'assertal_carte_b') RETURNING id INTO v_prop2;
  IF majordhome.ref_proposition_couverte('alarme', 'e 77', NULL, 'assertal_carte_a') THEN RAISE EXCEPTION '(11) pas encore couverte'; END IF;
  v_txt := pg_temp.charger(jsonb_build_object('alarmes', jsonb_build_array(
             jsonb_build_object('cle', 'assertal_e77_a', 'electronique', 'assertal_carte_a', 'code', 'E077', 'libelle', 'E77'))));
  IF v_txt NOT LIKE 'ok:%' THEN RAISE EXCEPTION '(11) chargement de l''alarme : %', v_txt; END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop) <> 'rattachee' THEN
    RAISE EXCEPTION '(11) l''alarme de même code sous la même carte ferme la proposition (rattachee)';
  END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_prop2) <> 'ouverte' THEN
    RAISE EXCEPTION '(11) la même proposition sous une autre carte reste ouverte';
  END IF;
  -- une clé de code vide : seuls les alias comptent
  IF majordhome.ref_proposition_couverte('alarme', 'alarme sans chiffre', NULL, 'assertal_carte_a') THEN
    RAISE EXCEPTION '(11) texte sans code lisible : jamais couvert par un code';
  END IF;

  -- (11 c) l'identification écrit les propositions d'alarme avec leur carte ; sans carte (ou carte inconnue) : ignorées, lot écrit
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  r := public.rag_identification_ecrire(v_d, v_j, NULL, '[]'::jsonb, jsonb_build_array(
         jsonb_build_object('nature', 'alarme', 'texte', 'Bip trois fois', 'electronique', 'assertal_carte_a'),
         jsonb_build_object('nature', 'alarme', 'texte', 'Bip quatre fois'),
         jsonb_build_object('nature', 'alarme', 'texte', 'Bip cinq fois', 'electronique', 'assertal_rien'),
         jsonb_build_object('nature', 'modele', 'texte', 'Modele inconnu al', 'marque', 'assertal', 'electronique', 'assertal_carte_a')));
  IF (r->>'alarmes_sans_carte')::int <> 2 OR (r->>'propositions')::int <> 2 THEN
    RAISE EXCEPTION '(11) retour de l''identification : alarmes_sans_carte = 2 et 2 propositions attendues : %', r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE nature = 'alarme' AND texte_cle = 'bip trois fois' AND electronique = 'assertal_carte_a')
     OR EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE texte_cle IN ('bip quatre fois', 'bip cinq fois'))
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE nature = 'modele' AND texte_cle = 'modele inconnu al' AND electronique IS NULL) THEN
    RAISE EXCEPTION '(11) proposition d''alarme avec sa carte écrite ; sans carte ou carte inconnue ignorées ; une carte donnée à un modèle ignorée';
  END IF;
  IF (SELECT identification FROM majordhome.rag_documents WHERE id = v_d) <> 'faite' THEN RAISE EXCEPTION '(11) le lot est écrit quand même'; END IF;
  -- rejoué : le compteur de la proposition monte, pas de doublon
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  PERFORM public.rag_identification_ecrire(v_d, v_j, NULL, '[]'::jsonb, jsonb_build_array(
            jsonb_build_object('nature', 'alarme', 'texte', 'Bip trois fois', 'electronique', 'assertal_carte_a')));
  IF (SELECT nb_documents FROM majordhome.ref_propositions WHERE texte_cle = 'bip trois fois') <> 2 THEN RAISE EXCEPTION '(11) nb_documents d''une proposition d''alarme rencontrée deux fois'; END IF;

  -- ── (12) héritages de métiers : ni soi, ni cycle ; plusieurs parents et diamant acceptés ─────────────────────
  SELECT count(*) INTO v_n FROM majordhome.ref_metier_heritages;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_metier_heritages (metier, herite_de) VALUES ('assertal_m', 'assertal_m')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(12) un métier qui hérite de lui-même : refus par CHECK : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object(
             'marques', jsonb_build_array(jsonb_build_object('cle', 'assertal_marque_cycle', 'libelle', 'Cycle')),
             'metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_s', 'herite_de', 'assertal_s'))));
  IF v_txt NOT LIKE 'P0001:heritage_cycle%' THEN RAISE EXCEPTION '(12) soi-même : heritage_cycle attendu : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object(
             'marques', jsonb_build_array(jsonb_build_object('cle', 'assertal_marque_cycle', 'libelle', 'Cycle')),
             'metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_x', 'herite_de', 'assertal_y'),
                                                   jsonb_build_object('metier', 'assertal_y', 'herite_de', 'assertal_x'))));
  IF v_txt NOT LIKE 'P0001:heritage_cycle%' THEN RAISE EXCEPTION '(12) A → B → A : heritage_cycle attendu : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object(
             'marques', jsonb_build_array(jsonb_build_object('cle', 'assertal_marque_cycle', 'libelle', 'Cycle')),
             'metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_c1', 'herite_de', 'assertal_c2'),
                                                   jsonb_build_object('metier', 'assertal_c2', 'herite_de', 'assertal_c3'),
                                                   jsonb_build_object('metier', 'assertal_c3', 'herite_de', 'assertal_c1'))));
  IF v_txt NOT LIKE 'P0001:heritage_cycle%' THEN RAISE EXCEPTION '(12) cycle à trois : heritage_cycle attendu : %', v_txt; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques WHERE cle = 'assertal_marque_cycle') OR (SELECT count(*) FROM majordhome.ref_metier_heritages) <> v_n THEN
    RAISE EXCEPTION '(12) un lot refusé n''écrit rien (ni la marque du lot, ni un héritage)';
  END IF;
  -- diamant et plusieurs parents : acceptés ; rejoué à l'identique : mêmes compteurs, mêmes lignes
  v_txt := pg_temp.charger(jsonb_build_object('metier_heritages', jsonb_build_array(
             jsonb_build_object('metier', 'assertal_d1', 'herite_de', 'assertal_d2'),
             jsonb_build_object('metier', 'assertal_d1', 'herite_de', 'assertal_d3'),
             jsonb_build_object('metier', 'assertal_d2', 'herite_de', 'assertal_d4'),
             jsonb_build_object('metier', 'assertal_d3', 'herite_de', 'assertal_d4'))));
  IF v_txt NOT LIKE 'ok:%' THEN RAISE EXCEPTION '(12) diamant et plusieurs parents : acceptés : %', v_txt; END IF;
  IF (SELECT count(*) FROM majordhome.ref_metier_heritages WHERE metier LIKE 'assertal\_d%') <> 4 THEN RAISE EXCEPTION '(12) quatre héritages attendus'; END IF;
  v_txt := pg_temp.charger(jsonb_build_object('metier_heritages', jsonb_build_array(
             jsonb_build_object('metier', 'assertal_d1', 'herite_de', 'assertal_d2'),
             jsonb_build_object('metier', 'assertal_d1', 'herite_de', 'assertal_d3'),
             jsonb_build_object('metier', 'assertal_d2', 'herite_de', 'assertal_d4'),
             jsonb_build_object('metier', 'assertal_d3', 'herite_de', 'assertal_d4'))));
  IF v_txt NOT LIKE 'ok:%' OR (SELECT count(*) FROM majordhome.ref_metier_heritages WHERE metier LIKE 'assertal\_d%') <> 4 THEN
    RAISE EXCEPTION '(12) un héritage rechargé ne se duplique pas : %', v_txt;
  END IF;
  -- un cycle qui se ferme avec ce qui est DÉJÀ en base (le lot seul n'en contient pas) : refusé, l'ancien reste
  v_txt := pg_temp.charger(jsonb_build_object('metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_d4', 'herite_de', 'assertal_d1'))));
  IF v_txt NOT LIKE 'P0001:heritage_cycle%' THEN RAISE EXCEPTION '(12) cycle fermé avec l''état en base : heritage_cycle attendu : %', v_txt; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_metier_heritages WHERE metier = 'assertal_d4') OR (SELECT count(*) FROM majordhome.ref_metier_heritages WHERE metier LIKE 'assertal\_d%') <> 4 THEN
    RAISE EXCEPTION '(12) le cycle refusé n''écrit rien, les héritages d''avant restent';
  END IF;

  -- ── (13) concepts : famille de concept fermée, parent connu, chargeur par clé ───────────────────────────────
  FOREACH f IN ARRAY ARRAY['sujet', 'geste', 'symptome'] LOOP
    v_txt := pg_temp.essai(format($q$INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle) VALUES (%L, 'assertal_metier', %L, 'x')$q$, 'assertal_c_' || f, f));
    IF v_txt <> 'ok' THEN RAISE EXCEPTION '(13) famille de concept % acceptée : %', f, v_txt; END IF;
  END LOOP;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle) VALUES ('assertal_c_mauvais', 'assertal_metier', 'panne', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(13) famille_concept hors liste : refus attendu : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object('concepts', jsonb_build_array(
             jsonb_build_object('cle', 'assertal_c_mauvais', 'metier', 'assertal_metier', 'famille_concept', 'panne', 'libelle', 'x'))));
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(13) le chargeur refuse une famille_concept hors liste : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle, parent) VALUES ('assertal_c_orphelin', 'assertal_metier', 'sujet', 'x', 'assertal_rien')$q$);
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(13) un parent inconnu : refus attendu : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle, parent) VALUES ('assertal_c_soi', 'assertal_metier', 'sujet', 'x', 'assertal_c_soi')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(13) un concept ne peut pas être son propre parent : %', v_txt; END IF;
  IF (SELECT mots FROM majordhome.ref_concepts WHERE cle = 'assertal_c_sujet') <> '{}' THEN RAISE EXCEPTION '(13) mots : tableau vide par défaut'; END IF;

  -- ── (14) chargeur : alarmes, concepts, héritages ; rejoué = mêmes compteurs ; rien d'effacé ─────────────────
  v_txt := pg_temp.charger(jsonb_build_object(
    'electroniques', jsonb_build_array(jsonb_build_object('cle', 'assertal_carte_c', 'libelle', 'Carte C', 'fabricant', 'Al')),
    'alarmes', jsonb_build_array(
      jsonb_build_object('cle', 'assertal_c3_c', 'electronique', 'assertal_carte_c', 'code', 'C03', 'libelle', 'Trois'),
      jsonb_build_object('cle', 'assertal_c4_c', 'electronique', 'assertal_carte_c', 'code', 'C 04', 'libelle', 'Quatre', 'actif', false)),
    'concepts', jsonb_build_array(
      jsonb_build_object('cle', 'assertal_k_enfant', 'metier', 'assertal_metier', 'famille_concept', 'symptome', 'libelle', 'Enfant',
                         'parent', 'assertal_k_parent', 'mots', jsonb_build_array('fume', 'noir')),
      jsonb_build_object('cle', 'assertal_k_parent', 'metier', 'assertal_metier', 'famille_concept', 'sujet', 'libelle', 'Parent')),
    'metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_h1', 'herite_de', 'assertal_h2'))));
  IF v_txt NOT LIKE 'ok:%' THEN RAISE EXCEPTION '(14) premier chargement : %', v_txt; END IF;
  r := substr(v_txt, 4)::jsonb;
  IF (r->>'alarmes')::int <> 2 OR (r->>'concepts')::int <> 2 OR (r->>'metier_heritages')::int <> 1 THEN
    RAISE EXCEPTION '(14) compteurs des trois nouvelles tables : %', r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = 'assertal_c4_c' AND a.code_cle = 'C4' AND NOT a.actif)
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = 'assertal_c3_c' AND a.code_cle = 'C3' AND a.actif) THEN
    RAISE EXCEPTION '(14) alarmes chargées : code_cle calculé, actif respecté';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_concepts c WHERE c.cle = 'assertal_k_enfant' AND c.parent = 'assertal_k_parent' AND c.mots = ARRAY['fume', 'noir']) THEN
    RAISE EXCEPTION '(14) concept chargé avant son parent : parent posé, mots rangés';
  END IF;
  SELECT count(*) INTO v_n FROM majordhome.ref_alarmes;
  SELECT count(*) INTO v_n2 FROM majordhome.ref_concepts;
  v_txt := pg_temp.charger(jsonb_build_object(
    'electroniques', jsonb_build_array(jsonb_build_object('cle', 'assertal_carte_c', 'libelle', 'Carte C', 'fabricant', 'Al')),
    'alarmes', jsonb_build_array(
      jsonb_build_object('cle', 'assertal_c3_c', 'electronique', 'assertal_carte_c', 'code', 'C03', 'libelle', 'Trois'),
      jsonb_build_object('cle', 'assertal_c4_c', 'electronique', 'assertal_carte_c', 'code', 'C 04', 'libelle', 'Quatre', 'actif', false)),
    'concepts', jsonb_build_array(
      jsonb_build_object('cle', 'assertal_k_enfant', 'metier', 'assertal_metier', 'famille_concept', 'symptome', 'libelle', 'Enfant',
                         'parent', 'assertal_k_parent', 'mots', jsonb_build_array('fume', 'noir')),
      jsonb_build_object('cle', 'assertal_k_parent', 'metier', 'assertal_metier', 'famille_concept', 'sujet', 'libelle', 'Parent')),
    'metier_heritages', jsonb_build_array(jsonb_build_object('metier', 'assertal_h1', 'herite_de', 'assertal_h2'))));
  IF v_txt <> 'ok:' || r::text THEN RAISE EXCEPTION '(14) chargeur rejoué : mêmes compteurs attendus, % ≠ %', v_txt, r; END IF;
  IF (SELECT count(*) FROM majordhome.ref_alarmes) <> v_n OR (SELECT count(*) FROM majordhome.ref_concepts) <> v_n2 THEN
    RAISE EXCEPTION '(14) rejouer ne crée rien';
  END IF;
  -- une clé facultative absente garde la valeur actuelle (actif, mots, parent) ; le libellé se met à jour
  v_txt := pg_temp.charger(jsonb_build_object(
    'alarmes', jsonb_build_array(jsonb_build_object('cle', 'assertal_c4_c', 'electronique', 'assertal_carte_c', 'code', 'C04', 'libelle', 'Quatre bis')),
    'concepts', jsonb_build_array(jsonb_build_object('cle', 'assertal_k_enfant', 'metier', 'assertal_metier', 'famille_concept', 'symptome', 'libelle', 'Enfant bis'))));
  IF v_txt NOT LIKE 'ok:%' THEN RAISE EXCEPTION '(14) chargement partiel : %', v_txt; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = 'assertal_c4_c' AND NOT a.actif AND a.libelle = 'Quatre bis')
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_concepts c WHERE c.cle = 'assertal_k_enfant' AND c.parent = 'assertal_k_parent' AND c.mots = ARRAY['fume', 'noir'] AND c.libelle = 'Enfant bis') THEN
    RAISE EXCEPTION '(14) une clé facultative absente garde la valeur actuelle';
  END IF;
  -- une alarme ne change jamais de carte par un lot ; sans carte ou sous une carte inconnue : refus
  v_txt := pg_temp.charger(jsonb_build_object('alarmes', jsonb_build_array(
             jsonb_build_object('cle', 'assertal_c3_c', 'electronique', 'assertal_carte_a', 'code', 'C03', 'libelle', 'Trois'))));
  IF v_txt NOT LIKE 'P0001:electronique_modifiee%' THEN RAISE EXCEPTION '(14) changer la carte d''une alarme : electronique_modifiee attendu : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object('alarmes', jsonb_build_array(jsonb_build_object('cle', 'assertal_sans', 'code', 'D01', 'libelle', 'x'))));
  IF v_txt NOT LIKE '23502:%' THEN RAISE EXCEPTION '(14) alarme sans carte dans un lot : refus 23502 : %', v_txt; END IF;
  v_txt := pg_temp.charger(jsonb_build_object('alarmes', jsonb_build_array(
             jsonb_build_object('cle', 'assertal_d01', 'electronique', 'assertal_rien', 'code', 'D01', 'libelle', 'x'))));
  IF v_txt NOT LIKE '23503:%' THEN RAISE EXCEPTION '(14) alarme sous une carte inconnue dans un lot : refus 23503 : %', v_txt; END IF;
  -- un lot sans les nouvelles clés rend quand même leurs compteurs (à zéro)
  v_txt := pg_temp.charger('{}'::jsonb);
  IF v_txt NOT LIKE 'ok:%' OR (substr(v_txt, 4)::jsonb->>'alarmes') <> '0' OR (substr(v_txt, 4)::jsonb->>'concepts') <> '0'
     OR (substr(v_txt, 4)::jsonb->>'metier_heritages') <> '0' THEN
    RAISE EXCEPTION '(14) lot vide : compteurs à zéro : %', v_txt;
  END IF;

  -- ── (15) validation de l'éditeur : une cible POSÉE qui change remet l'enrichissement à « a_faire » ──────────
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(
    pg_temp.cible('marque', 'assertal', 'posee'),
    jsonb_build_object('nature', 'marque', 'cible', 'assertal', 'serie_min', 1, 'origine', 'lecture', 'statut', 'a_valider', 'confiance', 'basse'),
    pg_temp.cible('modele', 'assertal_alpha', 'a_valider'),
    pg_temp.cible('electronique', 'assertal_carte_a', 'a_valider'),
    pg_temp.cible('electronique', 'assertal_carte_b', 'a_valider'),
    pg_temp.cible('alarme', 'assertal_a5_a', 'a_valider')));
  SELECT c.id INTO v_c_dup FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'marque' AND c.serie_min = 1;
  SELECT c.id INTO v_c_modele FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'modele';
  SELECT c.id INTO v_c_carte FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'electronique' AND c.cible = 'assertal_carte_a';
  SELECT c.id INTO v_c_carte_b FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'electronique' AND c.cible = 'assertal_carte_b';
  SELECT c.id INTO v_c_alarme FROM majordhome.rag_document_cibles c WHERE c.document_id = v_d AND c.nature = 'alarme';
  -- rejeter : l'ensemble des cibles posées ne change pas → l'enrichissement reste « faite »
  PERFORM pg_temp.faite(v_d, v_j);
  v_txt := pg_temp.agir('rejeter', v_c_carte_b, NULL);
  IF v_txt <> 'ok' OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'faite' THEN
    RAISE EXCEPTION '(15) rejeter une cible à valider ne remet rien : % / %', v_txt, (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d);
  END IF;
  -- corriger vers une cible déjà posée (même clé, même série) : l'ensemble posé ne change pas → rien
  v_txt := pg_temp.agir('corriger', v_c_dup, '{"serie_min":null}'::jsonb);
  IF v_txt <> 'ok' OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'faite' THEN
    RAISE EXCEPTION '(15) corriger vers une cible déjà posée ne remet rien : % / %', v_txt, (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d);
  END IF;
  -- accepter : une cible posée de plus → « a_faire », jeton effacé, essais à zéro, reprise levée
  v_txt := pg_temp.agir('accepter', v_c_modele, NULL);
  SELECT * INTO v_rec FROM majordhome.rag_documents WHERE id = v_d;
  IF v_txt <> 'ok' OR v_rec.enrichissement <> 'a_faire' OR v_rec.enrichissement_jeton IS NOT NULL OR v_rec.enrichissement_essais <> 0
     OR v_rec.enrichissement_reprendre_apres IS NOT NULL THEN
    RAISE EXCEPTION '(15) accepter une cible : enrichissement remis à a_faire (jeton NULL, essais 0) : % / %', v_txt, v_rec.enrichissement;
  END IF;
  -- corriger vers une autre cible (la carte B) : l'ensemble posé change → remise
  PERFORM pg_temp.faite(v_d, v_j);
  v_txt := pg_temp.agir('corriger', v_c_carte, '{"cible":"assertal_carte_b"}'::jsonb);
  IF v_txt <> 'ok' OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'a_faire' THEN
    RAISE EXCEPTION '(15) corriger une cible : remise à a_faire : % / %', v_txt, (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d);
  END IF;
  -- une alarme acceptée
  PERFORM pg_temp.faite(v_d, v_j);
  v_txt := pg_temp.agir('accepter', v_c_alarme, NULL);
  IF v_txt <> 'ok' OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'a_faire' THEN
    RAISE EXCEPTION '(15) accepter une cible d''alarme : remise à a_faire : %', v_txt;
  END IF;
  -- un geste refusé ne remet rien
  PERFORM pg_temp.faite(v_d, v_j);
  v_txt := pg_temp.agir('accepter', v_c_alarme, NULL);
  IF v_txt NOT LIKE 'P0001:deja_traitee%' OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'faite' THEN
    RAISE EXCEPTION '(15) un geste refusé ne remet rien : %', v_txt;
  END IF;

  -- ── (16) droits des fonctions : service_role seul (hors ref_cle_code, pure) ─────────────────────────────────
  FOREACH f IN ARRAY ARRAY['majordhome.ref_cible_existe(text, text)', 'majordhome.ref_proposition_couverte(text, text, text)',
                           'majordhome.ref_proposition_couverte(text, text, text, text)', 'public.reference_validation_lister(integer, uuid)',
                           'public.reference_validation_agir(text, uuid, jsonb, text)', 'public.ref_reference_charger(jsonb)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') OR has_function_privilege('public', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(16) % exécutable par PUBLIC, anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(16) % fermée à service_role', f; END IF;
  END LOOP;
  -- authenticated lit les nouvelles tables (RLS : membre d'une entreprise de Majord'home), un inconnu n'y lit rien
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ref_alarmes;
  RESET ROLE;
  IF v_n < 3 THEN RAISE EXCEPTION '(16) un membre lit les alarmes (% lues)', v_n; END IF;
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ref_alarmes;
  SELECT count(*) INTO v_n2 FROM majordhome.ref_concepts;
  RESET ROLE;
  IF v_n <> 0 OR v_n2 <> 0 THEN RAISE EXCEPTION '(16) un inconnu ne lit ni alarmes ni concepts'; END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  RAISE NOTICE 'assert-prealables-enrichissement : OK (7)-(16) (section 2)';
END $$;

-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- Section 3 : public.ref_candidats_document(p_document_id)
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  v_vide constant jsonb := '{"metier": null, "cibles_document": [], "candidats": [], "liens_cartes": [], "concepts": []}'::jsonb;
  v_a uuid; v_b uuid; v_c uuid; v_d uuid; v_e uuid; v_f uuid; v_g uuid;
  r jsonb; r2 jsonb; v_n int; f text; v_el jsonb;
BEGIN
  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(jsonb_build_object('cle','cdmarq','libelle','CdMarq','metiers', jsonb_build_array('cdtest_thermo'))),
    'modeles', jsonb_build_array(
      jsonb_build_object('cle','cdmarq_bild','marque','cdmarq','libelle','Bild','metier','cdtest_thermo','est_famille',true),
      jsonb_build_object('cle','cdmarq_bild_at','marque','cdmarq','libelle','Bild AT','metier','cdtest_thermo','famille','cdmarq_bild'),
      jsonb_build_object('cle','cdmarq_bild_bt','marque','cdmarq','libelle','Bild BT','metier','cdtest_thermo','famille','cdmarq_bild'),
      jsonb_build_object('cle','cdmarq_bild_ancien','marque','cdmarq','libelle','Bild ancien','metier','cdtest_thermo','famille','cdmarq_bild','actif',false),
      jsonb_build_object('cle','cdmarq_autre','marque','cdmarq','libelle','Autre','metier','cdtest_bois'),
      jsonb_build_object('cle','cdmarq_autre2','marque','cdmarq','libelle','Autre 2','metier','cdtest_froid'),
      jsonb_build_object('cle','cdmarq_lag','marque','cdmarq','libelle','Lag','metier','cdtest_poele','est_famille',true),
      jsonb_build_object('cle','cdmarq_lag_x','marque','cdmarq','libelle','Lag X','metier','cdtest_poele','famille','cdmarq_lag')),
    'electroniques', jsonb_build_array(
      jsonb_build_object('cle','cd_mind','libelle','Mind','fabricant','Cd'),
      jsonb_build_object('cle','cd_phoenix','libelle','Phoenix','fabricant','Cd'),
      jsonb_build_object('cle','cd_autre_carte','libelle','Carte autre','fabricant','Cd'),
      jsonb_build_object('cle','cd_mixte','libelle','Carte mixte','fabricant','Cd'),
      jsonb_build_object('cle','cd_micro','libelle','Micro','fabricant','Cd')),
    'composants', jsonb_build_array(
      jsonb_build_object('cle','cd_radio','nature','radiocommande','libelle','Radio'),
      jsonb_build_object('cle','cd_radio2','nature','radiocommande','libelle','Radio 2')),
    'liens_electroniques', jsonb_build_array(
      -- liens portés par la FAMILLE (cas réel de la référence : le modèle n'a aucun lien propre)
      jsonb_build_object('modele','cdmarq_bild','electronique','cd_mind','serie_min',100,'serie_max',200,'source','assert'),
      jsonb_build_object('modele','cdmarq_bild','electronique','cd_phoenix','serie_min',201,'source','assert'),
      jsonb_build_object('modele','cdmarq_lag','electronique','cd_micro','source','assert'),
      jsonb_build_object('modele','cdmarq_autre','electronique','cd_autre_carte','source','assert'),
      jsonb_build_object('modele','cdmarq_autre','electronique','cd_mixte','source','assert'),
      jsonb_build_object('modele','cdmarq_autre2','electronique','cd_mixte','source','assert')),
    'liens_composants', jsonb_build_array(
      jsonb_build_object('modele','cdmarq_bild_at','composant','cd_radio','source','assert')),
    'alarmes', jsonb_build_array(
      jsonb_build_object('cle','cd_mind_a05','electronique','cd_mind','code','A05','libelle','Défaut sonde'),
      jsonb_build_object('cle','cd_mind_a06','electronique','cd_mind','code','A06','libelle','Défaut vis'),
      jsonb_build_object('cle','cd_mind_a99','electronique','cd_mind','code','A99','libelle','Ancienne alarme','actif',false),
      jsonb_build_object('cle','cd_phoenix_e108','electronique','cd_phoenix','code','E108','libelle','Défaut allumage'),
      jsonb_build_object('cle','cd_autre_z1','electronique','cd_autre_carte','code','Z1','libelle','Alarme Z'),
      jsonb_build_object('cle','cd_micro_e1','electronique','cd_micro','code','E1','libelle','Défaut micro')),
    'alias', jsonb_build_array(
      jsonb_build_object('nature','modele','cible','cdmarq_bild_at','texte','Bild A.T.'),
      jsonb_build_object('nature','alarme','cible','cd_mind_a05','texte','Al 5'),
      jsonb_build_object('nature','electronique','cible','cd_mind','texte','Carte Mind')),
    'concepts', jsonb_build_array(
      jsonb_build_object('cle','cd_th_1','metier','cdtest_thermo','famille_concept','sujet','libelle','Sonde','mots',jsonb_build_array('sonde','thermocouple')),
      jsonb_build_object('cle','cd_th_2','metier','cdtest_thermo','famille_concept','geste','libelle','Régler','parent','cd_th_1'),
      jsonb_build_object('cle','cd_pg_1','metier','cdtest_poele','famille_concept','symptome','libelle','Ne s''allume pas'),
      jsonb_build_object('cle','cd_base_1','metier','cdtest_base','famille_concept','sujet','libelle','Ramonage'),
      jsonb_build_object('cle','cd_bois_1','metier','cdtest_bois','famille_concept','sujet','libelle','Bûches')),
    'metier_heritages', jsonb_build_array(
      jsonb_build_object('metier','cdtest_thermo','herite_de','cdtest_poele'),
      jsonb_build_object('metier','cdtest_thermo','herite_de','cdtest_base'),
      jsonb_build_object('metier','cdtest_poele','herite_de','cdtest_base'))));

  -- documents (couche commune) et leurs cibles, insérées à la main
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-a', 'cd/a.pdf', 'Notice Bild AT', 'notice', 1, 'pret') RETURNING id INTO v_a;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, serie_min, serie_max, origine, statut, confiance) VALUES
    (v_a, 'modele', 'cdmarq_bild_at', NULL, NULL, 'lecture', 'posee', 'haute'),
    (v_a, 'marque', 'cdmarq', NULL, NULL, 'lecture', 'a_valider', 'basse'),
    (v_a, 'composant', 'cd_radio2', NULL, NULL, 'lecture', 'a_valider', 'basse'),
    (v_a, 'composant', 'cd_radio2', 5, 6, 'lecture', 'rejetee', 'basse');

  -- (17) forme complète du document posé sur le SEUL modèle « Bild AT » ; cartes Mind / Phoenix liées à la famille Bild
  r := public.ref_candidats_document(v_a);
  IF jsonb_typeof(r) <> 'object' OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k)
       IS DISTINCT FROM ARRAY['candidats', 'cibles_document', 'concepts', 'liens_cartes', 'metier'] THEN
    RAISE EXCEPTION '(17) clés de la réponse : %', r;
  END IF;
  IF r->>'metier' IS DISTINCT FROM 'cdtest_thermo' THEN RAISE EXCEPTION '(17) métier du modèle posé : %', r->'metier'; END IF;
  -- cibles du document : posées seulement, avec leurs plages
  IF jsonb_array_length(r->'cibles_document') <> 1
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r->'cibles_document') x WHERE x->>'cible' IN ('cdmarq', 'cd_radio2')) THEN
    RAISE EXCEPTION '(17) cibles du document : posées seulement : %', r->'cibles_document';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'cibles_document') x
                 WHERE x = '{"nature":"modele","cible":"cdmarq_bild_at","serie_min":null,"serie_max":null}'::jsonb) THEN
    RAISE EXCEPTION '(17) cibles du document : forme des éléments : %', r->'cibles_document';
  END IF;
  -- candidats : posés + sa famille + cartes et composants liés + alarmes actives de ces cartes ; rien d'autre
  IF (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x)
       IS DISTINCT FROM ARRAY['alarme:cd_mind_a05', 'alarme:cd_mind_a06', 'alarme:cd_phoenix_e108', 'composant:cd_radio',
                              'electronique:cd_mind', 'electronique:cd_phoenix', 'famille:cdmarq_bild', 'modele:cdmarq_bild_at'] THEN
    RAISE EXCEPTION '(17) candidats : %', (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x);
  END IF;
  -- chaque candidat : nature, cle, libelle, alias[] ; une alarme porte sa carte et son code_cle, les autres non
  FOR v_el IN SELECT x FROM jsonb_array_elements(r->'candidats') x LOOP
    IF jsonb_typeof(v_el->'alias') <> 'array' OR v_el->>'libelle' IS NULL THEN RAISE EXCEPTION '(17) candidat sans alias[] ou libellé : %', v_el; END IF;
    IF (v_el->>'nature' = 'alarme') <> (v_el ? 'electronique' AND v_el ? 'code_cle') THEN RAISE EXCEPTION '(17) electronique / code_cle d''une alarme seulement : %', v_el; END IF;
    IF v_el->>'nature' <> 'alarme' AND (v_el ? 'electronique' OR v_el ? 'code_cle') THEN RAISE EXCEPTION '(17) clé en trop : %', v_el; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') x
                 WHERE x->>'cle' = 'cd_mind_a05' AND x->>'electronique' = 'cd_mind' AND x->>'code_cle' = 'A5' AND x->'alias' = '["Al 5"]'::jsonb) THEN
    RAISE EXCEPTION '(17) alarme A05 : carte, code_cle et alias : %', r->'candidats';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') x WHERE x->>'cle' = 'cdmarq_bild_at' AND x->'alias' = '["Bild A.T."]'::jsonb)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') x WHERE x->>'cle' = 'cd_mind' AND x->'alias' = '["Carte Mind"]'::jsonb) THEN
    RAISE EXCEPTION '(17) alias du modèle et de la carte : %', r->'candidats';
  END IF;
  -- liens modèle ↔ carte avec leurs plages
  IF jsonb_array_length(r->'liens_cartes') <> 2
     OR NOT (r->'liens_cartes' @> '[{"modele":"cdmarq_bild","electronique":"cd_mind","serie_min":100,"serie_max":200}]'::jsonb)
     OR NOT (r->'liens_cartes' @> '[{"modele":"cdmarq_bild","electronique":"cd_phoenix","serie_min":201,"serie_max":null}]'::jsonb) THEN
    RAISE EXCEPTION '(17) liens_cartes : %', r->'liens_cartes';
  END IF;
  -- concepts : ceux du métier et de toute sa chaîne d'héritage (thermo, poele, base), chacun une fois
  IF (SELECT array_agg(x->>'cle' ORDER BY x->>'cle') FROM jsonb_array_elements(r->'concepts') x)
       IS DISTINCT FROM ARRAY['cd_base_1', 'cd_pg_1', 'cd_th_1', 'cd_th_2'] THEN
    RAISE EXCEPTION '(17) concepts : %', r->'concepts';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'concepts') x
                 WHERE x = '{"cle":"cd_th_1","famille_concept":"sujet","libelle":"Sonde","mots":["sonde","thermocouple"]}'::jsonb) THEN
    RAISE EXCEPTION '(17) forme d''un concept : %', r->'concepts';
  END IF;

  -- (18) une cible a_valider ne sert pas : un document sans cible posée rend la forme vide ; un document inconnu aussi
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-b', 'cd/b.pdf', 'Notice à valider', 'notice', 1, 'pret') RETURNING id INTO v_b;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_b, 'modele', 'cdmarq_bild_at', 'lecture', 'a_valider', 'basse'),
    (v_b, 'electronique', 'cd_mind', 'lecture', 'rejetee', 'basse');
  IF public.ref_candidats_document(v_b) IS DISTINCT FROM v_vide THEN RAISE EXCEPTION '(18) sans cible posée : %', public.ref_candidats_document(v_b); END IF;
  IF public.ref_candidats_document(gen_random_uuid()) IS DISTINCT FROM v_vide THEN RAISE EXCEPTION '(18) document inconnu'; END IF;
  IF public.ref_candidats_document(NULL) IS DISTINCT FROM v_vide THEN RAISE EXCEPTION '(18) identifiant NULL'; END IF;

  -- (19) une famille posée : tous ses modèles (l'arrêté aussi : il reste installé), ses cartes (liens de la famille), son métier
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-c', 'cd/c.pdf', 'Notice famille Bild', 'notice', 1, 'pret') RETURNING id INTO v_c;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_c, 'famille', 'cdmarq_bild', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_c);
  IF r->>'metier' IS DISTINCT FROM 'cdtest_thermo' THEN RAISE EXCEPTION '(19) métier de la famille : %', r->'metier'; END IF;
  IF (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x)
       IS DISTINCT FROM ARRAY['alarme:cd_mind_a05', 'alarme:cd_mind_a06', 'alarme:cd_phoenix_e108', 'composant:cd_radio',
                              'electronique:cd_mind', 'electronique:cd_phoenix', 'famille:cdmarq_bild',
                              'modele:cdmarq_bild_ancien', 'modele:cdmarq_bild_at', 'modele:cdmarq_bild_bt'] THEN
    RAISE EXCEPTION '(19) candidats d''une famille : %', (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x);
  END IF;
  IF jsonb_array_length(r->'liens_cartes') <> 2 THEN RAISE EXCEPTION '(19) liens_cartes d''une famille : %', r->'liens_cartes'; END IF;

  -- (20) métier : un document dont seule une carte est posée prend le métier UNIQUE de ses modèles
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-d', 'cd/d.pdf', 'Fiche carte autre', 'fiche_technique', 1, 'pret') RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_d, 'electronique', 'cd_autre_carte', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_d);
  IF r->>'metier' IS DISTINCT FROM 'cdtest_bois' THEN RAISE EXCEPTION '(20) métier unique des modèles de la carte : %', r->'metier'; END IF;
  IF (SELECT array_agg(x->>'cle' ORDER BY x->>'cle') FROM jsonb_array_elements(r->'candidats') x) IS DISTINCT FROM ARRAY['cd_autre_carte', 'cd_autre_z1'] THEN
    RAISE EXCEPTION '(20) candidats d''une carte posée seule : %', r->'candidats';
  END IF;
  IF (SELECT array_agg(x->>'cle') FROM jsonb_array_elements(r->'concepts') x) IS DISTINCT FROM ARRAY['cd_bois_1'] THEN
    RAISE EXCEPTION '(20) concepts du métier du bois : %', r->'concepts';
  END IF;
  -- carte reliée à deux métiers : rien à ce rang ; sans autre indice, NULL ; avec une marque posée à métier unique, celui de la marque
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-e', 'cd/e.pdf', 'Fiche carte mixte', 'fiche_technique', 1, 'pret') RETURNING id INTO v_e;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_e, 'electronique', 'cd_mixte', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_e);
  IF r->'metier' <> 'null'::jsonb OR jsonb_array_length(r->'concepts') <> 0 THEN RAISE EXCEPTION '(20) carte à deux métiers : métier NULL, aucun concept : %', r; END IF;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_e, 'marque', 'cdmarq', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_e);
  IF r->>'metier' IS DISTINCT FROM 'cdtest_thermo' THEN RAISE EXCEPTION '(20) métier unique de la marque posée : %', r->'metier'; END IF;
  -- le métier du modèle prime sur celui de la marque
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_e, 'modele', 'cdmarq_autre', 'lecture', 'posee', 'haute');
  IF public.ref_candidats_document(v_e)->>'metier' IS DISTINCT FROM 'cdtest_bois' THEN RAISE EXCEPTION '(20) le modèle posé prime sur la marque'; END IF;

  -- (23) famille à carte unique (type Laguna → micronova) : un modèle posé rend sa famille, la carte, ses alarmes et le lien
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-f', 'cd/f.pdf', 'Notice Lag X', 'notice', 1, 'pret') RETURNING id INTO v_f;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_f, 'modele', 'cdmarq_lag_x', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_f);
  IF (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x)
       IS DISTINCT FROM ARRAY['alarme:cd_micro_e1', 'electronique:cd_micro', 'famille:cdmarq_lag', 'modele:cdmarq_lag_x']
     OR r->'liens_cartes' IS DISTINCT FROM '[{"modele":"cdmarq_lag","electronique":"cd_micro","serie_min":null,"serie_max":null}]'::jsonb
     OR r->>'metier' IS DISTINCT FROM 'cdtest_poele' THEN
    RAISE EXCEPTION '(23) famille à carte unique : %', r;
  END IF;

  -- (24) une ALARME comme cible posée : elle reste proposée avec sa carte (et les alarmes actives de celle-ci) ; métier = celui de la famille Bild liée à la carte
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:cd-g', 'cd/g.pdf', 'Tableau d''alarmes', 'fiche_technique', 1, 'pret') RETURNING id INTO v_g;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut, confiance) VALUES
    (v_g, 'alarme', 'cd_mind_a99', 'lecture', 'posee', 'haute');
  r := public.ref_candidats_document(v_g);
  IF (SELECT array_agg(x->>'nature' || ':' || (x->>'cle') ORDER BY x->>'nature', x->>'cle') FROM jsonb_array_elements(r->'candidats') x)
       IS DISTINCT FROM ARRAY['alarme:cd_mind_a05', 'alarme:cd_mind_a06', 'alarme:cd_mind_a99', 'electronique:cd_mind']
     OR r->>'metier' IS DISTINCT FROM 'cdtest_thermo' THEN
    RAISE EXCEPTION '(24) alarme posée : %', r;
  END IF;

  -- (21) cycle d'héritage écrit en contournant le chargeur : la fonction rend, chaque concept une fois
  --      (le chargeur le refuserait ; ici une insertion directe, comme l'écrirait deux chargements simultanés)
  INSERT INTO majordhome.ref_metier_heritages (metier, herite_de) VALUES ('cdtest_base', 'cdtest_thermo');
  UPDATE majordhome.ref_concepts SET parent = 'cd_th_2' WHERE cle = 'cd_th_1';   -- et un cycle de parents : sans effet ici
  r2 := public.ref_candidats_document(v_a);
  IF jsonb_array_length(r2->'concepts') <> 4
     OR (SELECT count(DISTINCT x->>'cle') FROM jsonb_array_elements(r2->'concepts') x) <> 4 THEN
    RAISE EXCEPTION '(21) cycle d''héritage : chaque concept une fois : %', r2->'concepts';
  END IF;

  -- (22) droits : service_role seul
  f := 'public.ref_candidats_document(uuid)';
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') OR has_function_privilege('public', f, 'EXECUTE') THEN
    RAISE EXCEPTION '(22) % exécutable par PUBLIC, anon ou authenticated', f;
  END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(22) % fermée à service_role', f; END IF;

  RAISE NOTICE 'assert-prealables-enrichissement : OK (17)-(24) (section 3)';
END $$;

-- ── (25) écrivain interne des propositions : majordhome.ref_propositions_noter ────────────────────────────────────
DO $$
DECLARE
  v_noms jsonb;
  r jsonb; r2 jsonb; v_d uuid; v_j uuid := gen_random_uuid(); f text; v_txt text;
BEGIN
  -- insertion directe : le bloc (21) a laissé un cycle d'héritage que le chargeur refuserait
  INSERT INTO majordhome.ref_marques (cle, libelle) VALUES ('assertno', 'AssertNo');
  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES ('assertno_carte', 'Carte NO', 'No');
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('commune', 'x:assertno-1', 'n/1.pdf', 'Notice NO', 'notice', 1, 'pret') RETURNING id INTO v_d;
  v_noms := jsonb_build_array(
    jsonb_build_object('nature', 'alarme', 'texte', 'Bip noter un', 'electronique', 'assertno_carte'),
    jsonb_build_object('nature', 'alarme', 'texte', 'Bip noter deux'),
    jsonb_build_object('nature', 'alarme', 'texte', 'Bip noter trois', 'electronique', 'assertno_inconnue'),
    jsonb_build_object('nature', 'modele', 'texte', 'Modele noter', 'marque', 'assertno', 'electronique', 'assertno_carte'));

  -- appel direct (rôle propriétaire) : une alarme avec carte et une sans carte
  r := majordhome.ref_propositions_noter(v_d, v_noms);
  IF (r->>'propositions')::int <> 2 OR (r->>'alarmes_sans_carte')::int <> 2 THEN
    RAISE EXCEPTION '(25) appel direct : 2 propositions et 2 alarmes sans carte attendues : %', r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE nature = 'alarme' AND texte_cle = 'bip noter un' AND electronique = 'assertno_carte')
     OR EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE texte_cle IN ('bip noter deux', 'bip noter trois'))
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions WHERE nature = 'modele' AND texte_cle = 'modele noter' AND electronique IS NULL) THEN
    RAISE EXCEPTION '(25) appel direct : la proposition d''alarme garde sa carte, les alarmes sans carte ou à carte inconnue sont ignorées, une carte donnée à un modèle aussi';
  END IF;

  -- mêmes noms par l'identification : mêmes compteurs (comportement inchangé), compteur de la proposition +1
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = v_j, identification_bail = now() + interval '3 minutes' WHERE id = v_d;
  r2 := public.rag_identification_ecrire(v_d, v_j, NULL, '[]'::jsonb, v_noms);
  IF (r2->>'propositions')::int <> (r->>'propositions')::int OR (r2->>'alarmes_sans_carte')::int <> (r->>'alarmes_sans_carte')::int THEN
    RAISE EXCEPTION '(25) l''identification rend les mêmes compteurs que le noter : % contre %', r2, r;
  END IF;
  IF (SELECT nb_documents FROM majordhome.ref_propositions WHERE texte_cle = 'bip noter un') <> 2 THEN
    RAISE EXCEPTION '(25) une proposition rencontrée deux fois : nb_documents = 2';
  END IF;

  -- liste vide, NULL : rien écrit, compteurs à zéro ; hors forme : refus nommé, rien écrit
  r := majordhome.ref_propositions_noter(v_d, NULL);
  IF (r->>'propositions')::int <> 0 OR (r->>'alarmes_sans_carte')::int <> 0 THEN RAISE EXCEPTION '(25) NULL : rien : %', r; END IF;
  BEGIN
    PERFORM majordhome.ref_propositions_noter(v_d, '{"nature":"alarme"}'::jsonb);
    RAISE EXCEPTION '(25) un objet à la place d''une liste doit être refusé';
  EXCEPTION WHEN sqlstate '22023' THEN v_txt := 'ok';
  END;

  -- droits : aucun GRANT (appelée par des fonctions SECURITY DEFINER seulement)
  f := 'majordhome.ref_propositions_noter(uuid, jsonb)';
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
     OR has_function_privilege('service_role', f, 'EXECUTE') OR has_function_privilege('public', f, 'EXECUTE') THEN
    RAISE EXCEPTION '(25) % ne doit être exécutable ni par PUBLIC, anon, authenticated ni service_role', f;
  END IF;

  RAISE NOTICE 'assert-prealables-enrichissement : OK (25) (écrivain interne des propositions)';
END $$;

-- ── Essai en production seulement : étanchéité de la lecture des cibles de passage entre organisations ─────────
-- (le harnais n'a pas de RLS sur core : rag_peut_lire ne s'y éprouve pas). Un passage de couche « entreprise » de
-- l'autre organisation, avec une cible : un membre de Mayer (d'une seule organisation) n'en lit aucune ligne, un
-- membre de l'autre organisation (d'une seule organisation) la lit. Tout est annulé avec l'essai.
DO $etanche$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_m1 uuid; v_m2 uuid; v_d uuid; v_p uuid; v_n1 int; v_n2 int;
BEGIN
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo WHERE mo.core_org_id <> v_mayer ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_m1 FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer) LIMIT 1;
  SELECT om.user_id INTO v_m2 FROM core.organization_members om
   WHERE om.org_id = v_org2 AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_org2) LIMIT 1;
  IF v_org2 IS NULL OR v_m1 IS NULL OR v_m2 IS NULL THEN
    RAISE EXCEPTION 'étanchéité : fixtures (org %, membre Mayer %, membre autre %)', v_org2, v_m1, v_m2;
  END IF;
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, generation_active, statut)
    VALUES ('entreprise', v_org2, 'x:essai-etanche', 'p/etanche.pdf', 'Notice étanche', 'notice', 1, 'pret') RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_passages (document_id, couche, org_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'entreprise', v_org2, 1, 1, 1, 1, 'Passage étanche', 'Passage étanche') RETURNING id INTO v_p;
  INSERT INTO majordhome.rag_passage_cibles (passage_id, generation, nature, cible, statut, origine)
    VALUES (v_p, 1, 'marque', 'invicta', 'posee', 'lecture');

  PERFORM set_config('request.jwt.claim.sub', v_m1::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n1 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_m2::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_m2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n2 FROM majordhome.rag_passage_cibles c WHERE c.passage_id = v_p;
  RESET ROLE;
  IF v_n1 <> 0 THEN RAISE EXCEPTION 'étanchéité : un membre de Mayer lit % cible(s) d''un passage de l''autre organisation', v_n1; END IF;
  IF v_n2 <> 1 THEN RAISE EXCEPTION 'étanchéité : le membre de l''organisation lit % cible(s) de son propre passage (1 attendue)', v_n2; END IF;
END $etanche$;

DO $fin$ BEGIN RAISE EXCEPTION 'ESSAI_OK 20261209_3 : préalables (1)-(25) et étanchéité entre organisations'; END $fin$;
