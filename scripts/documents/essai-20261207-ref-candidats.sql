-- assert-ref-candidats.sql — vérifie 20261207_3_ref_candidats.sql (après 20261207_1 et 20261207_2).
-- ref_candidats : droits, forme, famille et variante rendues toutes deux en nature « modele » (famille marquée),
-- aucun modèle sans marque reconnue (NULL, inconnue, ambiguë), marque reconnue par clé, libellé ou alias.
-- rag_identification_rendre : droits, essai rendu au porteur du jeton seulement, bail gardé (pas de reprise).
-- Réveil du cron pour l'identification : jamais avec une référence vide ; référence chargée + document identifiable =
-- réveil ; document pris sous bail = plus de réveil. Commande du cron : clauses de 20261203_2 gardées, réveil ajouté.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20261203_3, 20261205_1, 20261207_1, 20261207_2, 20261207_3. Fixtures annulées (ROLLBACK).
DO $$
DECLARE
  r jsonb; f text; v_d uuid; v_jeton uuid; v_rec record; v_n int; v_txt text;
BEGIN
  -- ── (1) droits ──────────────────────────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.ref_candidats(text)', 'public.rag_identification_rendre(uuid, uuid)',
                           'majordhome.rag_identification_prenable(majordhome.rag_documents)',
                           'majordhome.rag_identification_a_reveiller()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR has_function_privilege('public', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(1) % ouverte à public, anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(1) % fermée à service_role', f; END IF;
  END LOOP;

  -- ── (0) référence vide : un document identifiable ne réveille pas le cron ──────────────────────────────────
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques) THEN RAISE EXCEPTION '(0) fixture : la référence doit être vide au départ'; END IF;
  r := public.rag_editeur_deposer('sha256:assertcand-rendre', 'Notice', 'editeur/assertcand-rendre.pdf', 'a_identifier', NULL, NULL);
  v_d := (r->>'document_id')::uuid;
  IF majordhome.rag_identification_a_reveiller() THEN RAISE EXCEPTION '(0) sans texte prêt : pas de réveil'; END IF;
  INSERT INTO majordhome.document_textes (empreinte, portee, org_id, statut, pages) VALUES ('sha256:assertcand-rendre', 'commun', NULL, 'pret', '[]');
  IF (SELECT majordhome.rag_identification_etat_prenable(d) FROM majordhome.rag_documents d WHERE d.id = v_d) IS NOT TRUE THEN
    RAISE EXCEPTION '(0) fixture : le document doit être à faire, en couche commune';
  END IF;
  IF (SELECT majordhome.rag_identification_prenable(d) FROM majordhome.rag_documents d WHERE d.id = v_d) IS NOT FALSE THEN
    RAISE EXCEPTION '(0) référence vide : le document au texte prêt ne doit pas être identifiable';
  END IF;
  IF majordhome.rag_identification_a_reveiller() THEN RAISE EXCEPTION '(0) référence vide : aucun réveil pour l''identification'; END IF;
  IF EXISTS (SELECT 1 FROM public.rag_identification_prendre(20)) THEN RAISE EXCEPTION '(0) référence vide : la prise ne doit rien rendre'; END IF;
  IF (SELECT identification_essais FROM majordhome.rag_documents WHERE id = v_d) <> 0
     OR (SELECT identification FROM majordhome.rag_documents WHERE id = v_d) <> 'a_faire' THEN
    RAISE EXCEPTION '(0) référence vide : le document ne doit être ni pris ni compté';
  END IF;

  -- fixtures : deux marques, une famille et sa variante, un modèle d'une autre marque, une électronique, un composant
  PERFORM public.ref_reference_charger(jsonb_build_object(
    'marques', jsonb_build_array(
      jsonb_build_object('cle','assertcand','libelle','Assert Cand','metiers',jsonb_build_array('poele')),
      jsonb_build_object('cle','assertautre','libelle','Assert Autre','metiers',jsonb_build_array('poele'))),
    'modeles', jsonb_build_array(
      jsonb_build_object('cle','assertcand_vyda','marque','assertcand','libelle','Vyda','metier','poele','est_famille',true),
      jsonb_build_object('cle','assertcand_vyda_12','marque','assertcand','libelle','Vyda 12','metier','poele','famille','assertcand_vyda'),
      jsonb_build_object('cle','assertautre_x','marque','assertautre','libelle','X','metier','poele')),
    'electroniques', jsonb_build_array(jsonb_build_object('cle','assertcand_e1','libelle','Carte E1','fabricant','Micronova')),
    'composants', jsonb_build_array(jsonb_build_object('cle','assertcand_c1','nature','radiocommande','libelle','Radio C1')),
    'alias', jsonb_build_array(
      jsonb_build_object('nature','modele','cible','assertcand_vyda','texte','Vyda'),
      jsonb_build_object('nature','modele','cible','assertcand_vyda_12','texte','Vyda+ 12'),
      jsonb_build_object('nature','modele','cible','assertautre_x','texte','X Autre'),
      jsonb_build_object('nature','marque','cible','assertcand','texte','AC Poêles'),
      jsonb_build_object('nature','marque','cible','assertcand','texte','Ambigu Brand'),
      jsonb_build_object('nature','marque','cible','assertautre','texte','Ambigu Brand'),
      jsonb_build_object('nature','electronique','cible','assertcand_e1','texte','E1 Carte'))));

  -- référence chargée + document identifiable : réveil
  IF (SELECT majordhome.rag_identification_prenable(d) FROM majordhome.rag_documents d WHERE d.id = v_d) IS NOT TRUE THEN
    RAISE EXCEPTION '(0) référence chargée : le document au texte prêt doit être identifiable';
  END IF;
  IF (majordhome.rag_identification_a_reveiller()) IS NOT TRUE THEN RAISE EXCEPTION '(0) référence chargée et document identifiable : réveil attendu'; END IF;

  -- ── (2) forme et contenu pour une marque ────────────────────────────────────────────────────────────────────
  r := public.ref_candidats('assertcand');
  IF r->>'marque' IS DISTINCT FROM 'assertcand' THEN RAISE EXCEPTION '(2) marque reconnue : %', r->>'marque'; END IF;
  IF jsonb_typeof(r->'alias') <> 'array' OR jsonb_typeof(r->'candidats') <> 'array' OR (r->>'tronque')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION '(2) forme : %', jsonb_build_object('alias', jsonb_typeof(r->'alias'), 'candidats', jsonb_typeof(r->'candidats'), 'tronque', r->'tronque');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c
                 WHERE c->>'nature' = 'modele' AND c->>'cle' = 'assertcand_vyda' AND (c->>'est_famille')::boolean
                   AND c->>'libelle' = 'Vyda' AND c->'alias' @> '["Vyda"]'::jsonb) THEN
    RAISE EXCEPTION '(2) la famille doit être rendue en nature modele, marquée famille';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c
                 WHERE c->>'nature' = 'modele' AND c->>'cle' = 'assertcand_vyda_12' AND NOT (c->>'est_famille')::boolean) THEN
    RAISE EXCEPTION '(2) la variante doit être rendue en nature modele';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'cle' = 'assertautre_x') THEN
    RAISE EXCEPTION '(2) un modèle d''une autre marque ne doit pas être candidat';
  END IF;
  IF NOT (EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'nature' = 'marque' AND c->>'cle' = 'assertautre')
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'nature' = 'electronique' AND c->>'cle' = 'assertcand_e1')
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'nature' = 'composant' AND c->>'cle' = 'assertcand_c1')) THEN
    RAISE EXCEPTION '(2) marques, électroniques et composants attendus';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'alias') a
                 WHERE a->>'nature' = 'modele' AND a->>'cible' = 'assertcand_vyda_12' AND a->>'texte_cle' = 'vyda plus 12') THEN
    RAISE EXCEPTION '(2) alias de la variante attendu (texte_cle)';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'alias') a WHERE a->>'cible' = 'assertautre_x') THEN
    RAISE EXCEPTION '(2) alias d''un modèle d''une autre marque';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'alias') a WHERE NOT (a ?& ARRAY['nature','cible','texte_cle'])) THEN
    RAISE EXCEPTION '(2) forme d''un alias';
  END IF;

  -- ── (3) marque reconnue par son libellé ou un alias ─────────────────────────────────────────────────────────
  IF public.ref_candidats('ASSERT CAND')->>'marque' IS DISTINCT FROM 'assertcand' THEN RAISE EXCEPTION '(3) par le libellé'; END IF;
  IF public.ref_candidats('ac poeles')->>'marque' IS DISTINCT FROM 'assertcand' THEN RAISE EXCEPTION '(3) par un alias de marque'; END IF;

  -- ── (4) sans marque reconnue : aucun modèle ─────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY[NULL, '', 'marque-inconnue-zz', 'Ambigu Brand'] LOOP
    r := public.ref_candidats(f);
    IF r->>'marque' IS NOT NULL THEN RAISE EXCEPTION '(4) % : marque reconnue à tort (%)', COALESCE(f, 'NULL'), r->>'marque'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'nature' = 'modele') THEN
      RAISE EXCEPTION '(4) % : un modèle rendu sans marque', COALESCE(f, 'NULL');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'alias') a WHERE a->>'nature' = 'modele') THEN
      RAISE EXCEPTION '(4) % : un alias de modèle rendu sans marque', COALESCE(f, 'NULL');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'candidats') c WHERE c->>'nature' = 'marque' AND c->>'cle' = 'assertcand')
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'alias') a WHERE a->>'nature' = 'electronique' AND a->>'cible' = 'assertcand_e1') THEN
      RAISE EXCEPTION '(4) % : marques et électroniques attendues', COALESCE(f, 'NULL');
    END IF;
  END LOOP;

  -- ── (5) rendre l'essai d'un document pris ───────────────────────────────────────────────────────────────────
  FOR v_rec IN SELECT * FROM public.rag_identification_prendre(20) p WHERE p.id = v_d LOOP v_jeton := v_rec.jeton; END LOOP;
  IF v_jeton IS NULL THEN RAISE EXCEPTION '(5) fixture : document non pris'; END IF;
  IF majordhome.rag_identification_a_reveiller() THEN RAISE EXCEPTION '(5) document pris sous bail : plus de réveil'; END IF;
  IF (SELECT identification_essais FROM majordhome.rag_documents WHERE id = v_d) <> 1 THEN RAISE EXCEPTION '(5) un essai attendu après la prise'; END IF;
  IF public.rag_identification_rendre(v_d, gen_random_uuid()) THEN RAISE EXCEPTION '(5) un autre jeton ne rend rien'; END IF;
  IF public.rag_identification_rendre(v_d, NULL) THEN RAISE EXCEPTION '(5) un jeton nul ne rend rien'; END IF;
  IF (public.rag_identification_rendre(v_d, v_jeton)) IS NOT TRUE THEN RAISE EXCEPTION '(5) le porteur du jeton rend l''essai'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.identification_essais = 0
                   AND d.identification = 'en_cours' AND d.identification_jeton = v_jeton AND d.identification_bail > now()) THEN
    RAISE EXCEPTION '(5) essai rendu, bail et jeton gardés';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rag_identification_prendre(20) p WHERE p.id = v_d) THEN
    RAISE EXCEPTION '(5) un document au bail gardé ne doit pas être repris';
  END IF;
  -- rendu deux fois : jamais sous zéro
  PERFORM public.rag_identification_rendre(v_d, v_jeton);
  IF (SELECT identification_essais FROM majordhome.rag_documents WHERE id = v_d) <> 0 THEN RAISE EXCEPTION '(5) essais sous zéro'; END IF;
  -- bail expiré : plus rien à rendre
  UPDATE majordhome.rag_documents SET identification_bail = now() - interval '1 second', identification_essais = 2 WHERE id = v_d;
  IF public.rag_identification_rendre(v_d, v_jeton) THEN RAISE EXCEPTION '(5) bail expiré : rien à rendre'; END IF;

  -- bail expiré : de nouveau identifiable, réveil
  IF (majordhome.rag_identification_a_reveiller()) IS NOT TRUE THEN RAISE EXCEPTION '(5) bail expiré : réveil attendu'; END IF;

  -- ── (6) commande du cron : clauses d'avant gardées, réveil d'identification ajouté ─────────────────────────
  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT count(*), max(command) INTO v_n, v_txt FROM cron.job WHERE jobname = 'documents-ingestion' AND schedule = '* * * * *' AND active;
    IF v_n <> 1 OR position('majordhome.rag_identification_a_reveiller()' IN v_txt) = 0
       OR position('ed.document_type = ''a_classer''' IN v_txt) = 0 OR position('rag_copies_a_purger' IN v_txt) = 0
       OR position('d.priorite >= 1' IN v_txt) = 0 OR position('"action":"traiter"' IN v_txt) = 0 THEN
      RAISE EXCEPTION '(6) commande du cron (% tâche) : %', v_n, v_txt;
    END IF;
  END IF;

  -- ── (7) index partiel utilisé par la prise et par le réveil (critère incorporé, pas appelé ligne à ligne) ─────
  -- Table minuscule sur le harnais : enable_seqscan = off force le choix si l'index est UTILISABLE ; s'il ne l'était
  -- pas (fonction non incorporée), le plan resterait un Seq Scan malgré ce réglage.
  PERFORM set_config('enable_seqscan', 'off', true);
  v_txt := '';
  FOR v_rec IN EXECUTE 'EXPLAIN SELECT d.id FROM majordhome.rag_documents d WHERE majordhome.rag_identification_prenable(d)
                        ORDER BY d.priorite DESC, d.created_at LIMIT 5' LOOP
    v_txt := v_txt || E'\n' || v_rec."QUERY PLAN";
  END LOOP;
  RAISE NOTICE '(7) plan de la prise :%', v_txt;
  IF position('rag_documents_identification_idx' IN v_txt) = 0 OR position('rag_identification_prenable' IN v_txt) > 0
     OR position('rag_identification_etat_prenable' IN v_txt) > 0 THEN
    RAISE EXCEPTION '(7) la prise n''utilise pas l''index partiel (critère non incorporé) :%', v_txt;
  END IF;
  v_txt := '';
  FOR v_rec IN EXECUTE 'EXPLAIN SELECT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE majordhome.rag_identification_prenable(d))' LOOP
    v_txt := v_txt || E'\n' || v_rec."QUERY PLAN";
  END LOOP;
  RAISE NOTICE '(7) plan du réveil :%', v_txt;
  IF position('rag_documents_identification_idx' IN v_txt) = 0 THEN
    RAISE EXCEPTION '(7) le réveil n''utilise pas l''index partiel :%', v_txt;
  END IF;
  PERFORM set_config('enable_seqscan', 'on', true);

  RAISE NOTICE 'assert-ref-candidats : OK (0)-(7)';
END $$;

-- Fin de l'essai en production : tout est annulé (migrations, fixtures, documents mis de côté).
DO $fin$ BEGIN RAISE EXCEPTION 'ESSAI_OK 20261207_1..3 : assertions reference-commune, rag-identification, ref-candidats passées'; END $fin$;
