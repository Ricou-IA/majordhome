-- assert-rag-enrichissement.sql — vérifie 20261210_1_rag_enrichissement.sql (étiquetage, tranche 3, tâche 2).
-- Tables par passage (concepts, références imprimées, questions types), file de l'étape « enrichir » (prenable, prise,
-- passages à relire, écriture d'un lot, fin, rendu, relance), réveil du cron, accroches des appareils d'une question.
-- Points tenus (Review Focus du plan, 4 et 5) : une ré-indexation, un bail expiré ou un jeton perdu refusent l'écriture
-- d'un lot, rien n'est mélangé entre générations ; un membre d'une autre organisation n'obtient aucune accroche.
-- Chaîne : 20261130_2, 20261130_3, 20261130_4, 20261130_5, 20261130_6, 20261201_1, 20261201_3, 20261202_1, 20261203_1,
-- 20261203_2, 20261203_3, 20261205_1, 20261205_2, 20261207_1, 20261207_2, 20261207_3, 20261209_1, 20261209_3, 20261210_1.
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées (ROLLBACK).
BEGIN;

CREATE TEMP TABLE enr_fx (cle text PRIMARY KEY, id uuid NOT NULL);
CREATE FUNCTION pg_temp.fx(p_cle text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM enr_fx WHERE cle = p_cle $f$;

-- Nom de fixture d'un identifiant (« ? » sinon).
CREATE FUNCTION pg_temp.nom(p uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE((SELECT f.cle FROM enr_fx f WHERE f.id = p), '?')
$f$;

-- rag_enrichissement_ecrire_lot → « ok:<lignes> » ou le message de l'exception ; le retour complet est gardé dans
-- enr_retour (une ligne, remplacée à chaque appel réussi).
CREATE TEMP TABLE enr_retour (r jsonb);
CREATE FUNCTION pg_temp.lot(p_doc uuid, p_jeton uuid, p_gen int, p_lignes jsonb, p_noms jsonb DEFAULT '[]'::jsonb)
RETURNS text LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  r := public.rag_enrichissement_ecrire_lot(p_doc, p_jeton, p_gen, p_lignes, p_noms);
  DELETE FROM enr_retour;
  INSERT INTO enr_retour VALUES (r);
  RETURN 'ok:' || COALESCE(r->>'lignes', '?');
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $f$;

-- rag_enrichissement_passages → noms des passages rendus, triés par ordre, ou le message de l'exception.
CREATE FUNCTION pg_temp.passages(p_doc uuid, p_jeton uuid) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  SELECT COALESCE(string_agg(pg_temp.nom(p.id), ',' ORDER BY p.ordre), '') INTO v
  FROM public.rag_enrichissement_passages(p_doc, p_jeton) p;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'erreur:' || SQLERRM;
END $f$;

-- Autre appel qui ne rend rien : « ok » ou le message de l'exception.
CREATE FUNCTION pg_temp.terminer(p_doc uuid, p_jeton uuid, p_issue text, p_version int) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM public.rag_enrichissement_terminer(p_doc, p_jeton, p_issue, 'assert', p_version);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $f$;

-- Une ligne de lot.
CREATE FUNCTION pg_temp.ligne(p_passage uuid, p_concepts text[], p_refs text[], p_questions text[]) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('passage_id', p_passage, 'concepts', to_jsonb(p_concepts),
                            'references', to_jsonb(p_refs), 'questions', to_jsonb(p_questions))
$f$;

-- Prend le document de fixture (priorité la plus haute) et rend son jeton ; erreur s'il n'est pas pris.
CREATE FUNCTION pg_temp.prendre(p_doc uuid) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.rag_enrichissement_prendre(1) LIMIT 1;
  IF r.id IS DISTINCT FROM p_doc THEN
    RAISE EXCEPTION 'prise : % pris au lieu du document de fixture', COALESCE(pg_temp.nom(r.id), 'rien');
  END IF;
  RETURN r.jeton;
END $f$;

-- Remet le document dans l'état « en cours sous ce jeton » (bail valable, essais donnés).
CREATE FUNCTION pg_temp.armer(p_doc uuid, p_jeton uuid, p_essais int) RETURNS void LANGUAGE sql AS $f$
  UPDATE majordhome.rag_documents SET enrichissement = 'en_cours', enrichissement_jeton = p_jeton,
         enrichissement_bail_jusqua = now() + interval '3 minutes', enrichissement_essais = p_essais,
         enrichissement_reprendre_apres = NULL
  WHERE id = p_doc
$f$;

-- Une écriture d'identification (service_role) : réarme le bail d'identification, puis écrit ces cibles.
CREATE FUNCTION pg_temp.identifier(p_doc uuid, p_cibles jsonb) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE j uuid := gen_random_uuid();
BEGIN
  UPDATE majordhome.rag_documents SET identification = 'en_cours', identification_jeton = j,
         identification_bail = now() + interval '3 minutes' WHERE id = p_doc;
  PERFORM public.rag_identification_ecrire(p_doc, j, NULL, p_cibles, '[]'::jsonb);
END $f$;

-- rag_passage_cibles_ecrire → nombre de lignes écrites (-1 sur erreur).
CREATE FUNCTION pg_temp.ecrire_cibles(p_doc uuid, p_jeton uuid, p_gen int, p_lignes jsonb) RETURNS int LANGUAGE plpgsql AS $f$
BEGIN
  RETURN public.rag_passage_cibles_ecrire(p_doc, p_jeton, p_gen, p_lignes);
EXCEPTION WHEN OTHERS THEN
  RETURN -1;
END $f$;

-- Prenable ?
CREATE FUNCTION pg_temp.prenable(p_doc uuid) RETURNS boolean LANGUAGE sql AS $f$
  SELECT majordhome.rag_enrichissement_prenable(d) FROM majordhome.rag_documents d WHERE d.id = p_doc
$f$;

-- rag_accroches_appareils au jeton d'un utilisateur (NULL = sans utilisateur), sous authenticated. Rend le jsonb, ou
-- { erreur: SQLSTATE, message } sur refus ; les réglages de session sont défaits par la sentinelle.
CREATE FUNCTION pg_temp.accroches(p_user uuid, p_org uuid, p_client uuid, p_modele uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '{}'
                         ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    SET LOCAL ROLE authenticated;
    v := public.rag_accroches_appareils(p_org, p_client, p_modele);
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN v;
    WHEN OTHERS THEN RETURN jsonb_build_object('erreur', SQLSTATE, 'message', SQLERRM);
  END;
END $f$;

-- Nombre de lignes d'une table par passage lues au jeton d'un utilisateur, sous authenticated (-1 sur erreur).
CREATE FUNCTION pg_temp.lire(p_user uuid, p_table text, p_passage uuid) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE n int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT count(*) FROM majordhome.%I WHERE passage_id = $1', p_table) INTO n USING p_passage;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN n;
    WHEN OTHERS THEN RETURN -1;
  END;
END $f$;

-- ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_admin uuid; v_autre uuid; v_client uuid; v_projet uuid;
  v_d uuid; v_d2 uuid; v_de uuid; v_dn uuid; v_p uuid; v_bk text; v_fiche uuid;
  i int;
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques WHERE cle = 'tm') THEN
    RAISE EXCEPTION 'fixtures : la marque « tm » existe déjà dans la référence';
  END IF;
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo
  WHERE mo.core_org_id <> v_mayer
    AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = mo.core_org_id AND om.status = 'active')
  ORDER BY mo.core_org_id LIMIT 1;
  -- membres d'UNE seule organisation : rien ne doit leur être ouvert par une autre adhésion
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  ORDER BY om.user_id LIMIT 1;
  -- administrateur de l'autre organisation de préférence : il passe toutes les gardes avec SA propre organisation
  SELECT om.user_id INTO v_autre FROM core.organization_members om
  WHERE om.org_id = v_org2 AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_org2)
  ORDER BY (om.role = 'org_admin') DESC, om.user_id LIMIT 1;
  SELECT c.id, c.project_id INTO v_client, v_projet FROM majordhome.clients c
  WHERE c.org_id = v_mayer AND c.project_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id)
  ORDER BY c.id LIMIT 1;
  IF v_org2 IS NULL OR v_admin IS NULL OR v_autre IS NULL OR v_client IS NULL THEN
    RAISE EXCEPTION 'fixtures : org2 %, admin Mayer %, membre org2 %, client Mayer %',
      v_org2 IS NOT NULL, v_admin IS NOT NULL, v_autre IS NOT NULL, v_client IS NOT NULL;
  END IF;

  -- référence : marque tm ; Lodi (poêle à granulés) sur la carte Micro ; Thermo (thermo-poêle à granulés, qui hérite
  -- des concepts du poêle à granulés), sans carte ; une vis sans fin sur Lodi ; deux alarmes de la carte Micro, A5
  -- active et A1 inactive ; deux concepts du poêle à granulés ; un concept d'un autre métier
  INSERT INTO majordhome.ref_marques (cle, libelle) VALUES ('tm', 'TM');
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier) VALUES
    ('tm_lodi', 'tm', 'Lodi', 'poele_granules'), ('tm_thermo', 'tm', 'Thermo', 'thermo_poele_granules');
  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES ('tm_micro', 'Carte Micro', 'TM');
  INSERT INTO majordhome.ref_modele_electroniques (modele, electronique, source) VALUES ('tm_lodi', 'tm_micro', 'assert');
  INSERT INTO majordhome.ref_composants (cle, nature, libelle) VALUES ('tm_vis', 'motoreducteur', 'Vis sans fin');
  INSERT INTO majordhome.ref_modele_composants (modele, composant, source) VALUES ('tm_lodi', 'tm_vis', 'assert');
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES
    ('composant', 'tm_vis', 'vis sans fin', majordhome.ref_cle_nom('vis sans fin'));
  INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle, actif) VALUES
    ('tm_micro_a5', 'tm_micro', 'A05', 'Défaut d''allumage', true),
    ('tm_micro_a1', 'tm_micro', 'A01', 'Sonde fumées', false);
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES
    ('alarme', 'tm_micro_a5', 'alarme 5', majordhome.ref_cle_nom('alarme 5'));
  INSERT INTO majordhome.ref_concepts (cle, metier, famille_concept, libelle, mots) VALUES
    ('tm_allumage', 'poele_granules', 'sujet', 'Allumage', ARRAY['allumage', 'allumer']),
    ('tm_alarmes', 'poele_granules', 'sujet', 'Alarmes', ARRAY['alarme']),
    ('tm_thermo_eau', 'thermo_poele_granules', 'sujet', 'Circuit d''eau', ARRAY['eau', 'circulateur']),
    ('tm_clim_gaz', 'tm_climatisation', 'sujet', 'Gaz frigorigène', ARRAY['gaz']);
  INSERT INTO majordhome.ref_metier_heritages (metier, herite_de) VALUES ('thermo_poele_granules', 'poele_granules');

  -- D : document commun prêt et identifié (Lodi posé), trois passages de génération 1 et un de génération 2 ;
  -- D2 : un autre document commun ; DE : document d'entreprise ; DN : document commun pas encore identifié
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut,
                                        identification, priorite, marque, apporte_par_org)
    VALUES ('commune', 'assert-enr:D', 'assert-enr/D.pdf', 'Notice Lodi', 'notice', 1, 'pret', 'faite', 1000, 'TM', v_mayer) RETURNING id INTO v_d;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut) VALUES (v_d, 'modele', 'tm_lodi', 'humain', 'posee');
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut, identification)
    VALUES ('commune', 'assert-enr:D2', 'assert-enr/D2.pdf', 'Autre notice', 'notice', 1, 'pret', 'faite') RETURNING id INTO v_d2;
  INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type, generation_active, statut, identification)
    VALUES ('entreprise', v_mayer, 'assert-enr:DE', 'assert-enr/DE.pdf', 'Doc entreprise', 'notice', 1, 'pret', 'faite') RETURNING id INTO v_de;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut, identification)
    VALUES ('commune', 'assert-enr:DN', 'assert-enr/DN.pdf', 'Notice non identifiée', 'notice', 1, 'pret', 'a_faire') RETURNING id INTO v_dn;
  INSERT INTO enr_fx VALUES ('D', v_d), ('D2', v_d2), ('DE', v_de), ('DN', v_dn);
  FOR i IN 1..3 LOOP
    INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
      VALUES (v_d, 'commune', 1, i, i, i, 'Passage ' || i, 'Passage ' || i) RETURNING id INTO v_p;
    INSERT INTO enr_fx VALUES ('P' || i, v_p);
  END LOOP;
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 2, 1, 1, 1, 'Passage de génération 2', 'x') RETURNING id INTO v_p;
  INSERT INTO enr_fx VALUES ('PG2', v_p);
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d2, 'commune', 1, 1, 1, 1, 'Passage d''un autre document', 'x') RETURNING id INTO v_p;
  INSERT INTO enr_fx VALUES ('PX', v_p);
  -- un passage de niveau 0 (résumé de section) de D, génération 1 : jamais enrichi
  INSERT INTO majordhome.rag_passages (document_id, couche, generation, niveau, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_d, 'commune', 1, 0, 1, 1, 3, 'Résumé', 'x') RETURNING id INTO v_p;
  INSERT INTO enr_fx VALUES ('PN0', v_p);

  -- un client de Mayer avec un appareil Lodi et un appareil Thermo (texte) ; une fiche modèle Thermo de Mayer
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_projet, 'autre', 'TM', 'Lodi');
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_projet, 'autre', 'TM', 'Thermo');
  v_bk := majordhome.equipment_model_key('TM');
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, ref_modele)
  VALUES (v_mayer, 'TM', v_bk, 'assert-enr-1', 'TMTHERMO', 'tmthermo', 'THERMO TM', 'Thermo', 'tm_thermo') RETURNING id INTO v_fiche;

  INSERT INTO enr_fx VALUES ('mayer', v_mayer), ('org2', v_org2), ('admin', v_admin), ('autre', v_autre), ('client', v_client), ('fiche', v_fiche);
END $$;

-- ── (1) prenable, réveil, commande du cron ────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_n int; v_txt text;
BEGIN
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) document commun prêt et identifié : prenable attendu'; END IF;
  IF pg_temp.prenable(pg_temp.fx('DN')) IS NOT FALSE THEN RAISE EXCEPTION '(1) document non identifié : non prenable'; END IF;
  IF pg_temp.prenable(pg_temp.fx('DE')) IS NOT FALSE THEN RAISE EXCEPTION '(1) couche entreprise : non prenable'; END IF;
  IF (majordhome.rag_enrichissement_a_reveiller()) IS NOT TRUE THEN RAISE EXCEPTION '(1) document prenable : réveil attendu'; END IF;

  UPDATE majordhome.rag_documents SET enrichissement = 'faite' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(1) faite : non prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement = 'a_faire' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) a_faire : prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement = 'en_cours', enrichissement_bail_jusqua = now() + interval '1 minute' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(1) en cours sous bail : non prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) bail expiré : prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement = 'echec', enrichissement_bail_jusqua = NULL, enrichissement_essais = 1,
         enrichissement_reprendre_apres = now() + interval '1 hour' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(1) échec avant sa reprise : non prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement_reprendre_apres = now() - interval '1 second' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) échec repris, 1 essai : prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement_essais = 5 WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) échec repris, 5 essais : prenable'; END IF;
  UPDATE majordhome.rag_documents SET enrichissement_essais = 6 WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(1) échec à 6 essais : non prenable (seule la relance le remet)'; END IF;
  -- en cours au bail expiré : prenable quel que soit le nombre d'essais (le plafond est tenu par la prise, (5))
  UPDATE majordhome.rag_documents SET enrichissement = 'en_cours', enrichissement_bail_jusqua = now() - interval '1 second',
         enrichissement_reprendre_apres = NULL WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(1) en cours, bail expiré, 6 essais : prenable'; END IF;
  UPDATE majordhome.rag_documents SET statut = 'en_cours', enrichissement = NULL, enrichissement_essais = 0,
         enrichissement_reprendre_apres = NULL WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(1) document pas prêt : non prenable'; END IF;
  UPDATE majordhome.rag_documents SET statut = 'pret' WHERE id = v_d;

  -- commande du cron : clauses d'avant gardées, réveil de l'enrichissement ajouté
  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT count(*), max(command) INTO v_n, v_txt FROM cron.job WHERE jobname = 'documents-ingestion' AND schedule = '* * * * *' AND active;
    IF v_n <> 1 OR position('OR majordhome.rag_enrichissement_a_reveiller()' IN v_txt) = 0
       OR position('majordhome.rag_identification_a_reveiller()' IN v_txt) = 0
       OR position('ed.document_type = ''a_classer''' IN v_txt) = 0 OR position('rag_copies_a_purger' IN v_txt) = 0
       OR position('d.priorite >= 1' IN v_txt) = 0 OR position('"action":"traiter"' IN v_txt) = 0
       OR position('mdh_cron_secret' IN v_txt) = 0 OR position('timeout_milliseconds := 140000' IN v_txt) = 0 THEN
      RAISE EXCEPTION '(1) commande du cron (% tâche) : %', v_n, v_txt;
    END IF;
  END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (1) OK';
END $$;

-- ── (2) prise, passages à relire, écriture d'un lot, remplacement, reprise, remise ────────────────────────────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_p1 uuid := pg_temp.fx('P1'); v_p2 uuid := pg_temp.fx('P2'); v_p3 uuid := pg_temp.fx('P3');
  v_j uuid; v_r record; v_txt text; v_n int;
BEGIN
  SELECT * INTO v_r FROM public.rag_enrichissement_prendre(1) LIMIT 1;
  IF v_r.id IS DISTINCT FROM v_d OR v_r.jeton IS NULL OR v_r.generation IS DISTINCT FROM 1
     OR v_r.empreinte IS DISTINCT FROM 'assert-enr:D' OR v_r.marque IS DISTINCT FROM 'TM' OR v_r.essais IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION '(2) prise : % / % / % / % / % / %', pg_temp.nom(v_r.id), v_r.jeton, v_r.generation, v_r.empreinte, v_r.marque, v_r.essais;
  END IF;
  -- l'organisation qui a apporté le document est rendue (journal de l'edge)
  IF v_r.apporte_par_org IS NULL
     OR v_r.apporte_par_org IS DISTINCT FROM (SELECT d.apporte_par_org FROM majordhome.rag_documents d WHERE d.id = v_d) THEN
    RAISE EXCEPTION '(2) prise : organisation qui a apporté le document attendue, %', v_r.apporte_par_org;
  END IF;
  v_j := v_r.jeton;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours'
                   AND d.enrichissement_jeton = v_j AND d.enrichissement_essais = 1
                   AND d.enrichissement_bail_jusqua BETWEEN now() + interval '2 minutes' AND now() + interval '4 minutes') THEN
    RAISE EXCEPTION '(2) prise : en cours, jeton, essais 1, bail de 3 minutes attendus';
  END IF;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(2) document pris : plus prenable'; END IF;
  IF EXISTS (SELECT 1 FROM public.rag_enrichissement_prendre(5) p WHERE p.id = v_d) THEN
    RAISE EXCEPTION '(2) un document sous bail ne doit pas être repris';
  END IF;

  -- première prise : tous les passages de la génération active
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P1,P2,P3' THEN RAISE EXCEPTION '(2) première prise : P1,P2,P3 attendus, %', v_txt; END IF;
  v_txt := pg_temp.passages(v_d, gen_random_uuid());
  IF v_txt <> 'erreur:jeton_invalide' THEN RAISE EXCEPTION '(2) passages sous un autre jeton : %', v_txt; END IF;

  -- un lot
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(
             pg_temp.ligne(v_p1, ARRAY['tm_allumage', 'tm_alarmes'], ARRAY['Ref. 1251114300', 'REF 1251114300', 'Bougie B12'],
                           ARRAY['Comment allumer le poêle ?', 'Que faire si l''allumage échoue ?']),
             pg_temp.ligne(v_p2, ARRAY['tm_alarmes'], ARRAY[]::text[], ARRAY['Que signifie l''alarme A05 ?', 'Comment acquitter une alarme ?'])),
           jsonb_build_array(jsonb_build_object('nature', 'composant', 'texte', 'Bougie assert-enr XYZ')));
  IF v_txt <> 'ok:9' THEN RAISE EXCEPTION '(2) premier lot : % (3 concepts + 2 références + 4 questions attendus)', v_txt; END IF;
  IF (SELECT string_agg(c.concept, ',' ORDER BY c.concept) FROM majordhome.rag_passage_concepts c WHERE c.passage_id = v_p1) <> 'tm_alarmes,tm_allumage'
     OR (SELECT count(*) FROM majordhome.rag_passage_concepts c WHERE c.passage_id = v_p2 AND c.concept = 'tm_alarmes' AND c.generation = 1) <> 1 THEN
    RAISE EXCEPTION '(2) concepts mal écrits';
  END IF;
  -- deux références de même clé ne font qu'une, la première écrite gardée telle qu'imprimée
  IF (SELECT string_agg(r.texte || '=' || r.texte_cle, '|' ORDER BY r.texte_cle) FROM majordhome.rag_passage_references r WHERE r.passage_id = v_p1)
       <> 'Bougie B12=bougie b12|Ref. 1251114300=ref 1251114300' THEN
    RAISE EXCEPTION '(2) références : %', (SELECT string_agg(r.texte || '=' || r.texte_cle, '|' ORDER BY r.texte_cle) FROM majordhome.rag_passage_references r WHERE r.passage_id = v_p1);
  END IF;
  IF (SELECT string_agg(q.ordre || ':' || q.texte, '|' ORDER BY q.ordre) FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p1 AND q.generation = 1)
       <> '1:Comment allumer le poêle ?|2:Que faire si l''allumage échoue ?' THEN
    RAISE EXCEPTION '(2) questions mal écrites';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_propositions p WHERE p.nature = 'composant' AND p.texte_cle = majordhome.ref_cle_nom('Bougie assert-enr XYZ')) THEN
    RAISE EXCEPTION '(2) les noms inconnus doivent devenir des propositions';
  END IF;
  -- retour : lignes, propositions, alarmes sans carte (le bilan de l'edge les lit), questions écrites
  IF (SELECT r - 'questions' FROM enr_retour) IS DISTINCT FROM '{"lignes": 9, "propositions": 1, "alarmes_sans_carte": 0}'::jsonb THEN
    RAISE EXCEPTION '(2) retour du lot : %', (SELECT r FROM enr_retour);
  END IF;
  -- questions : les quatre écrites, chacune avec son id, son passage et son rang (l'edge y attache les vecteurs)
  IF (SELECT jsonb_array_length(r->'questions') FROM enr_retour) IS DISTINCT FROM 4
     OR EXISTS (SELECT 1 FROM enr_retour, jsonb_array_elements(r->'questions') x
                WHERE NOT EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q
                                  WHERE q.id = (x->>'id')::uuid AND q.passage_id = (x->>'passage_id')::uuid
                                    AND q.ordre = (x->>'ordre')::int))
     OR (SELECT string_agg(pg_temp.nom((x->>'passage_id')::uuid) || ':' || (x->>'ordre'), ',' ORDER BY pg_temp.nom((x->>'passage_id')::uuid), (x->>'ordre')::int)
         FROM enr_retour, jsonb_array_elements(r->'questions') x) IS DISTINCT FROM 'P1:1,P1:2,P2:1,P2:2' THEN
    RAISE EXCEPTION '(2) questions rendues par le lot : %', (SELECT r->'questions' FROM enr_retour);
  END IF;
  -- marquage : chaque passage cité est noté enrichi sous ce jeton et cette génération, les autres non
  IF (SELECT string_agg(pg_temp.nom(e.passage_id), ',' ORDER BY pg_temp.nom(e.passage_id)) FROM majordhome.rag_passage_enrichis e
      WHERE e.document_id = v_d AND e.jeton = v_j AND e.generation = 1) IS DISTINCT FROM 'P1,P2' THEN
    RAISE EXCEPTION '(2) marquage après le premier lot : P1,P2 attendus';
  END IF;

  -- le même passage réécrit : remplacé, sans doublon ; un passage non cité ne bouge pas
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(
             pg_temp.ligne(v_p1, ARRAY['tm_allumage'], ARRAY['Bougie B12'], ARRAY['Comment allumer le poêle ?', 'Pourquoi le poêle ne démarre pas ?', 'Où est la bougie ?'])));
  IF v_txt <> 'ok:5' THEN RAISE EXCEPTION '(2) réécriture : %', v_txt; END IF;
  IF (SELECT count(*) FROM majordhome.rag_passage_concepts c WHERE c.passage_id = v_p1) <> 1
     OR (SELECT count(*) FROM majordhome.rag_passage_references r WHERE r.passage_id = v_p1) <> 1
     OR (SELECT count(*) FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p1) <> 3
     OR (SELECT count(*) FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p2) <> 2 THEN
    RAISE EXCEPTION '(2) réécriture : remplacement attendu sans doublon, passage non cité intact';
  END IF;
  -- un passage cité sans rien : vidé
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p3, 'concepts', '[]'::jsonb,
             'references', '[]'::jsonb, 'questions', '[]'::jsonb)));
  IF v_txt <> 'ok:0' THEN RAISE EXCEPTION '(2) passage sans accroche : %', v_txt; END IF;

  -- reprise (bail expiré, essais 2) : les passages déjà traités dans ce tour sont écartés, y compris P3 cité sans
  -- question (« traité » se lit dans le marquage, pas dans les questions)
  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 2 THEN RAISE EXCEPTION '(2) reprise : essais 2 attendus'; END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> '' THEN RAISE EXCEPTION '(2) reprise : aucun passage attendu (P3 cité sans question est traité), %', v_txt; END IF;

  -- reprise sans aucun lot écrit sous ce jeton, puis rendre(false) : aucun progrès, l'essai reste compté (rien ne change)
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, false);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours'
                   AND d.enrichissement_essais = 2 AND d.enrichissement_jeton = v_j AND d.enrichissement_bail_jusqua > now()) THEN
    RAISE EXCEPTION '(2) rendre(false) sans lot écrit sous ce jeton : essai gardé (2), en cours, jeton et bail gardés';
  END IF;

  -- une identification qui ajoute une cible posée remet l'étape à faire ; la prise suivante relit TOUT
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(jsonb_build_object('nature', 'marque', 'cible', 'tm', 'origine', 'lecture',
                                                                          'statut', 'posee', 'confiance', 'haute')));
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire'
                   AND d.enrichissement_jeton IS NULL AND d.enrichissement_essais = 0) THEN
    RAISE EXCEPTION '(2) remise cible_posee attendue';
  END IF;
  IF pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p3, ARRAY['tm_allumage'], ARRAY[]::text[], ARRAY['Une question ?', 'Une autre ?'])))
     <> 'jeton_invalide' THEN
    RAISE EXCEPTION '(2) après remise, l''ancien jeton doit être refusé';
  END IF;
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 1 THEN RAISE EXCEPTION '(2) après remise : essais 1 attendus'; END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P1,P2,P3' THEN RAISE EXCEPTION '(2) après remise : tous les passages attendus, questions existantes comprises, %', v_txt; END IF;
  INSERT INTO enr_fx VALUES ('jeton', v_j);
  RAISE NOTICE 'assert-rag-enrichissement : (2) OK';
END $$;

-- ── (3) refus : rien n'est écrit ──────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_p1 uuid := pg_temp.fx('P1'); v_j uuid := pg_temp.fx('jeton');
  v_ok jsonb; v_txt text; v_avant text;
BEGIN
  v_ok := jsonb_build_array(pg_temp.ligne(v_p1, ARRAY['tm_alarmes'], ARRAY[]::text[], ARRAY['Question remplacée ?', 'Autre ?']));
  v_avant := (SELECT string_agg(q.texte, '|' ORDER BY q.ordre) FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p1);

  v_txt := pg_temp.lot(v_d, gen_random_uuid(), 1, v_ok);
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(3) mauvais jeton : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, NULL, 1, v_ok);
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(3) jeton nul : %', v_txt; END IF;

  UPDATE majordhome.rag_documents SET enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok);
  IF v_txt <> 'bail_expire' THEN RAISE EXCEPTION '(3) bail expiré : %', v_txt; END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'erreur:bail_expire' THEN RAISE EXCEPTION '(3) passages, bail expiré : %', v_txt; END IF;

  -- génération active passée à 2 (le déclencheur remet l'étape), document réarmé sous le même jeton
  UPDATE majordhome.rag_documents SET generation_active = 2 WHERE id = v_d;
  PERFORM pg_temp.armer(v_d, v_j, 1);
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok);
  IF v_txt <> 'generation_changee' THEN RAISE EXCEPTION '(3) génération 1, active 2 : %', v_txt; END IF;
  -- un passage de la génération 1 écrit sous la génération 2 : étranger
  v_txt := pg_temp.lot(v_d, v_j, 2, v_ok);
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage d''une autre génération : %', v_txt; END IF;
  UPDATE majordhome.rag_documents SET generation_active = 1 WHERE id = v_d;
  PERFORM pg_temp.armer(v_d, v_j, 1);

  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('PX'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?', 'Autre ?'])));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage d''un autre document : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('PG2'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?', 'Autre ?'])));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage de génération 2 sous la génération 1 : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY['tm_inconnu'], ARRAY[]::text[], ARRAY['Question ?', 'Autre ?'])));
  IF v_txt <> 'concept_inconnu' THEN RAISE EXCEPTION '(3) concept inconnu : %', v_txt; END IF;

  -- bornes : 5 passages, 4 questions de 3 à 120 caractères, 30 références
  v_txt := pg_temp.lot(v_d, v_j, 1, (SELECT jsonb_agg(pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?'])) FROM generate_series(1, 6)));
  IF v_txt <> 'parametres_invalides' THEN RAISE EXCEPTION '(3) 6 passages : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY['Q1 ?', 'Q2 ?', 'Q3 ?', 'Q4 ?', 'Q5 ?'])));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) 5 questions : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY[repeat('x', 121)])));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) question de 121 caractères : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY['ab'])));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) question de 2 caractères : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY[]::text[],
             ARRAY(SELECT 'REF' || g FROM generate_series(1, 31) g), ARRAY['Question ?'])));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) 31 références : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?']),
                                                      pg_temp.ligne(v_p1, ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?'])));
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) passage cité deux fois : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, '{"a":1}'::jsonb);
  IF v_txt <> 'parametres_invalides' THEN RAISE EXCEPTION '(3) lignes hors tableau : %', v_txt; END IF;
  v_txt := pg_temp.lot(gen_random_uuid(), v_j, 1, v_ok);
  IF v_txt <> 'document_introuvable' THEN RAISE EXCEPTION '(3) document inconnu : %', v_txt; END IF;
  -- un passage de niveau 0 (résumé) n'est jamais enrichi : étranger
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('PN0'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?'])));
  IF v_txt <> 'passage_etranger' THEN RAISE EXCEPTION '(3) passage de niveau 0 : %', v_txt; END IF;

  -- noms inconnus : élément sans nature, de nature hors liste, ou qui n'est pas un objet → refus AVANT toute écriture
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok, '[{"texte": "Nom assert-enr sans nature"}]'::jsonb);
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) nom inconnu sans nature : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok, '[{"nature": "piece", "texte": "Nom assert-enr piece"}]'::jsonb);
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) nom inconnu de nature hors liste : %', v_txt; END IF;
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok, '["Nom assert-enr en texte"]'::jsonb);
  IF v_txt <> 'ligne_invalide' THEN RAISE EXCEPTION '(3) nom inconnu qui n''est pas un objet : %', v_txt; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_propositions p WHERE p.texte LIKE 'Nom assert-enr%') THEN
    RAISE EXCEPTION '(3) un nom refusé ne doit devenir aucune proposition';
  END IF;

  IF (SELECT string_agg(q.texte, '|' ORDER BY q.ordre) FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p1) IS DISTINCT FROM v_avant THEN
    RAISE EXCEPTION '(3) un refus ne doit rien écrire';
  END IF;
  -- le bon jeton passe toujours ; une alarme sans carte est ignorée et comptée
  v_txt := pg_temp.lot(v_d, v_j, 1, v_ok, '[{"nature": "alarme", "texte": "E99 assert-enr"}]'::jsonb);
  IF v_txt <> 'ok:3' THEN RAISE EXCEPTION '(3) écriture valide après les refus : %', v_txt; END IF;
  IF (SELECT r - 'questions' FROM enr_retour) IS DISTINCT FROM '{"lignes": 3, "propositions": 0, "alarmes_sans_carte": 1}'::jsonb THEN
    RAISE EXCEPTION '(3) retour, alarme sans carte : %', (SELECT r FROM enr_retour);
  END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (3) OK';
END $$;

-- ── (4) ré-indexation pendant l'enrichissement : remise, ancien jeton refusé ──────────────────────────────────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_j uuid := pg_temp.fx('jeton'); v_txt text;
BEGIN
  PERFORM pg_temp.armer(v_d, v_j, 1);
  UPDATE majordhome.rag_documents SET generation_active = 2 WHERE id = v_d;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_jeton IS NULL) THEN
    RAISE EXCEPTION '(4) nouvelle génération : étape remise à faire attendue';
  END IF;
  v_txt := pg_temp.lot(v_d, v_j, 2, jsonb_build_array(pg_temp.ligne(pg_temp.fx('PG2'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?'])));
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(4) ancien jeton après ré-indexation : %', v_txt; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q WHERE q.passage_id = pg_temp.fx('PG2')) THEN
    RAISE EXCEPTION '(4) rien ne doit être écrit sur la nouvelle génération';
  END IF;
  -- la prise suivante travaille sur la génération 2
  IF (SELECT r.generation FROM public.rag_enrichissement_prendre(1) r WHERE r.id = v_d) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '(4) la prise doit rendre la génération active (2)';
  END IF;
  UPDATE majordhome.rag_documents SET generation_active = 1 WHERE id = v_d;
  RAISE NOTICE 'assert-rag-enrichissement : (4) OK';
END $$;

-- ── (5) fin, rendu, relance ───────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_j uuid; v_txt text; v_n int; v_dk uuid; v_dl uuid;
BEGIN
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 1 THEN RAISE EXCEPTION '(5) prise : essais 1 attendus'; END IF;
  -- rendre sous un autre jeton : sans effet
  PERFORM public.rag_enrichissement_rendre(v_d, gen_random_uuid(), false);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours'
                   AND d.enrichissement_essais = 1 AND d.enrichissement_jeton = v_j) THEN
    RAISE EXCEPTION '(5) rendre sous un autre jeton : sans effet';
  END IF;
  -- rendre(true) (panne, réponse illisible) : l'essai reste compté, le bail court jusqu'à son terme
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, true);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours' AND d.enrichissement_essais = 1
                   AND d.enrichissement_jeton = v_j AND d.enrichissement_bail_jusqua > now()) THEN
    RAISE EXCEPTION '(5) rendre(true) : essai gardé, bail gardé';
  END IF;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(5) rendre(true) : pas repris avant la fin du bail'; END IF;
  BEGIN
    PERFORM public.rag_enrichissement_rendre(v_d, v_j, NULL);
    RAISE EXCEPTION '(5) rendre sans p_compte : refus attendu';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- rendre(false) sans aucun lot écrit sous ce jeton (aucun progrès) : sans effet, l'essai reste compté
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, false);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'en_cours' AND d.enrichissement_essais = 1
                   AND d.enrichissement_jeton = v_j AND d.enrichissement_bail_jusqua > now()) THEN
    RAISE EXCEPTION '(5) rendre(false) sans progrès : essai, jeton et bail gardés';
  END IF;
  -- un lot (P1), puis rendre(false) (budget épuisé) : essai rendu sans repasser en première prise, bail libéré,
  -- prenable tout de suite
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('P1'), ARRAY['tm_allumage'], ARRAY[]::text[], ARRAY['Question un ?'])));
  IF v_txt <> 'ok:2' THEN RAISE EXCEPTION '(5) lot avant le rendu : %', v_txt; END IF;
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, false);
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire' AND d.enrichissement_essais = 1
                   AND d.enrichissement_jeton IS NULL AND d.enrichissement_bail_jusqua IS NULL) THEN
    RAISE EXCEPTION '(5) rendre(false) après un lot : a_faire, essais 1, jeton et bail retirés';
  END IF;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(5) rendre(false) : prenable de suite'; END IF;
  -- la prise suivante est une reprise (essais 2) : P1, traité dans ce tour, est sauté
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 2 THEN RAISE EXCEPTION '(5) reprise après budget : essais 2'; END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P2,P3' THEN RAISE EXCEPTION '(5) reprise après budget : P2,P3 attendus, %', v_txt; END IF;
  -- un lot sous le jeton de la reprise (P2), rendre(false) : essai rendu (2 → 1, jamais sous 1)
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('P2'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question deux ?'])));
  IF v_txt <> 'ok:1' THEN RAISE EXCEPTION '(5) lot de la reprise : %', v_txt; END IF;
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, false);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 1 THEN RAISE EXCEPTION '(5) rendre(false) depuis 2 : essais 1'; END IF;
  v_j := pg_temp.prendre(v_d);
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P3' THEN RAISE EXCEPTION '(5) seconde reprise : P3 attendu, %', v_txt; END IF;

  v_txt := pg_temp.terminer(v_d, gen_random_uuid(), 'faite', 1);
  IF v_txt <> 'jeton_invalide' THEN RAISE EXCEPTION '(5) terminer sous un autre jeton : %', v_txt; END IF;
  v_txt := pg_temp.terminer(v_d, v_j, 'abandon', 1);
  IF v_txt <> 'parametres_invalides' THEN RAISE EXCEPTION '(5) issue hors liste : %', v_txt; END IF;

  v_txt := pg_temp.terminer(v_d, v_j, 'echec', 3);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(5) terminer échec : %', v_txt; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'echec' AND d.enrichissement_jeton IS NULL
                   AND d.enrichissement_version = 3 AND d.enrichissement_reprendre_apres > now() + interval '23 hours') THEN
    RAISE EXCEPTION '(5) échec : reprise dans 24 h, version posée, jeton retiré';
  END IF;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(5) échec : non prenable avant 24 h'; END IF;
  IF pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(pg_temp.fx('P1'), ARRAY[]::text[], ARRAY[]::text[], ARRAY['Question ?'])))
     <> 'jeton_invalide' THEN
    RAISE EXCEPTION '(5) après la fin, le jeton ne vaut plus rien';
  END IF;

  -- relance d'une autre marque : rien ; de la marque posée : remis à faire, essais 0
  v_n := public.rag_enrichissement_relancer(50, 'zzz_inconnue');
  IF (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'echec' THEN RAISE EXCEPTION '(5) relance d''une autre marque : document touché'; END IF;
  v_n := public.rag_enrichissement_relancer(50, 'tm');
  IF v_n < 1 OR NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'a_faire'
                              AND d.enrichissement_essais = 0 AND d.enrichissement_reprendre_apres IS NULL) THEN
    RAISE EXCEPTION '(5) relance de la marque : a_faire, essais 0 attendus (% relancés)', v_n;
  END IF;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(5) relancé : prenable'; END IF;

  -- fin réussie : faite, version posée ; relance sans marque : de nouveau à faire
  v_j := pg_temp.prendre(v_d);
  -- l'appel d'abord, la lecture ensuite (l'ordre d'évaluation d'un OR n'est pas garanti)
  v_txt := pg_temp.terminer(v_d, v_j, 'faite', 2);
  IF v_txt <> 'ok' OR NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d
       AND d.enrichissement = 'faite' AND d.enrichissement_version = 2 AND d.enrichissement_jeton IS NULL
       AND d.enrichissement_reprendre_apres IS NULL AND d.enrichissement_essais = 0) THEN
    RAISE EXCEPTION '(5) terminer faite : % / %', v_txt, (SELECT row_to_json(x) FROM (SELECT enrichissement, enrichissement_version, enrichissement_jeton,
      enrichissement_reprendre_apres, enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) x);
  END IF;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(5) faite : non prenable'; END IF;
  v_n := public.rag_enrichissement_relancer(5000);
  IF v_n < 1 OR pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(5) relance sans marque'; END IF;

  -- traitement interrompu : en cours, bail expiré, 3 essais → la prise le met en échec au lieu de le prendre
  v_j := pg_temp.prendre(v_d);
  UPDATE majordhome.rag_documents SET enrichissement_essais = 3, enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  IF pg_temp.prenable(v_d) IS NOT TRUE THEN RAISE EXCEPTION '(5) bail expiré à 3 essais : prenable (le plafond est à la prise)'; END IF;
  IF EXISTS (SELECT 1 FROM public.rag_enrichissement_prendre(5) p WHERE p.id = v_d) THEN
    RAISE EXCEPTION '(5) bail expiré à 3 essais : ne doit pas être pris';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = v_d AND d.enrichissement = 'echec' AND d.enrichissement_essais = 3
                   AND d.enrichissement_jeton IS NULL AND d.enrichissement_bail_jusqua IS NULL
                   AND d.enrichissement_reprendre_apres > now() + interval '23 hours') THEN
    RAISE EXCEPTION '(5) bail expiré à 3 essais : échec, reprise dans 24 h, jeton et bail retirés';
  END IF;
  IF pg_temp.prenable(v_d) IS NOT FALSE THEN RAISE EXCEPTION '(5) interrompu : non prenable avant 24 h'; END IF;
  -- 24 h plus tard (3 essais < 6) : repris
  UPDATE majordhome.rag_documents SET enrichissement_reprendre_apres = now() - interval '1 second' WHERE id = v_d;
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 4 THEN RAISE EXCEPTION '(5) échec repris : essais 4'; END IF;
  -- bail expiré à 2 essais : pris normalement
  UPDATE majordhome.rag_documents SET enrichissement_essais = 2, enrichissement_bail_jusqua = now() - interval '1 second' WHERE id = v_d;
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 3 THEN RAISE EXCEPTION '(5) bail expiré à 2 essais : repris, essais 3'; END IF;

  -- relance par une marque écrite comme on l'écrit (« Edilkamin », « La Nordica ») : la cible marque posée (clé
  -- « edilkamin », « la_nordica ») est retrouvée par la clé normalisée ; un document d'une autre marque n'est pas touché
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut,
                                        identification, enrichissement)
    VALUES ('commune', 'assert-enr:DK', 'assert-enr/DK.pdf', 'Notice Edilkamin', 'notice', 1, 'pret', 'faite', 'faite') RETURNING id INTO v_dk;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, generation_active, statut,
                                        identification, enrichissement)
    VALUES ('commune', 'assert-enr:DL', 'assert-enr/DL.pdf', 'Notice La Nordica', 'notice', 1, 'pret', 'faite', 'faite') RETURNING id INTO v_dl;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut) VALUES
    (v_dk, 'marque', 'edilkamin', 'humain', 'posee'), (v_dl, 'marque', 'la_nordica', 'humain', 'posee');
  v_n := public.rag_enrichissement_relancer(5000, 'Edilkamin');
  IF v_n < 1 OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_dk) IS DISTINCT FROM 'a_faire'
     OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_dl) IS DISTINCT FROM 'faite' THEN
    RAISE EXCEPTION '(5) relance « Edilkamin » : DK à faire, DL intact attendus (% relancés)', v_n;
  END IF;
  v_n := public.rag_enrichissement_relancer(5000, 'La Nordica');
  IF v_n < 1 OR (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_dl) IS DISTINCT FROM 'a_faire' THEN
    RAISE EXCEPTION '(5) relance « La Nordica » : DL à faire attendu (% relancés)', v_n;
  END IF;
  -- hors file pour la suite
  UPDATE majordhome.rag_documents SET statut = 'en_cours' WHERE id IN (v_dk, v_dl);
  RAISE NOTICE 'assert-rag-enrichissement : (5) OK';
END $$;

-- ── (6) accroches des appareils d'une question ────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v jsonb; v_txt text;
BEGIN
  v := pg_temp.accroches(pg_temp.fx('admin'), pg_temp.fx('mayer'), pg_temp.fx('client'), NULL);
  IF v ? 'erreur' THEN RAISE EXCEPTION '(6) membre de Mayer, son client : %', v; END IF;
  v_txt := (SELECT string_agg(a->>'cle', ',' ORDER BY a->>'cle') FROM jsonb_array_elements(v->'alarmes') a);
  IF v_txt IS DISTINCT FROM 'tm_micro_a5' THEN RAISE EXCEPTION '(6) alarmes actives de la carte de Lodi : %', v_txt; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'alarmes') a
                 WHERE a->>'electronique' = 'tm_micro' AND a->>'code_cle' = 'A5' AND (a->'alias') @> '["alarme 5"]'::jsonb) THEN
    RAISE EXCEPTION '(6) forme d''une alarme : %', v->'alarmes';
  END IF;
  -- concepts : poêle à granulés (Lodi, et Thermo par héritage) ET thermo-poêle (Thermo, résolu par son TEXTE marque + modèle)
  v_txt := (SELECT string_agg(c->>'cle', ',' ORDER BY c->>'cle') FROM jsonb_array_elements(v->'concepts') c);
  IF v_txt IS DISTINCT FROM 'tm_alarmes,tm_allumage,tm_thermo_eau' THEN RAISE EXCEPTION '(6) concepts du client (Lodi + Thermo) : %', v_txt; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'concepts') c WHERE c->>'cle' = 'tm_allumage' AND (c->'mots') @> '["allumer"]'::jsonb) THEN
    RAISE EXCEPTION '(6) mots d''un concept : %', v->'concepts';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'composants') c WHERE c->>'cle' = 'tm_vis' AND (c->'alias') @> '["vis sans fin"]'::jsonb)
     OR jsonb_array_length(v->'composants') <> 1 THEN
    RAISE EXCEPTION '(6) composants : %', v->'composants';
  END IF;

  -- la fiche modèle Thermo seule : son concept propre et ceux hérités du poêle à granulés, aucune alarme (pas de carte)
  v := pg_temp.accroches(pg_temp.fx('admin'), pg_temp.fx('mayer'), NULL, pg_temp.fx('fiche'));
  IF v ? 'erreur' THEN RAISE EXCEPTION '(6) fiche modèle : %', v; END IF;
  v_txt := (SELECT string_agg(c->>'cle', ',' ORDER BY c->>'cle') FROM jsonb_array_elements(v->'concepts') c);
  IF v_txt IS DISTINCT FROM 'tm_alarmes,tm_allumage,tm_thermo_eau' OR jsonb_array_length(v->'alarmes') <> 0 OR jsonb_array_length(v->'composants') <> 0 THEN
    RAISE EXCEPTION '(6) Thermo (héritage) : %', v;
  END IF;

  -- un membre d'une autre organisation, ou personne : refus
  v := pg_temp.accroches(pg_temp.fx('autre'), pg_temp.fx('mayer'), pg_temp.fx('client'), NULL);
  IF v->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(6) membre d''une autre organisation : %', v; END IF;
  v := pg_temp.accroches(pg_temp.fx('autre'), pg_temp.fx('mayer'), NULL, pg_temp.fx('fiche'));
  IF v->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(6) autre organisation, fiche modèle : %', v; END IF;
  v := pg_temp.accroches(NULL, pg_temp.fx('mayer'), pg_temp.fx('client'), NULL);
  IF v->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(6) sans utilisateur : %', v; END IF;
  -- un membre d'une autre organisation avec SA propre organisation (gardes passées) et un client ou une fiche de Mayer :
  -- listes vides, rien de Mayer
  v := pg_temp.accroches(pg_temp.fx('autre'), pg_temp.fx('org2'), pg_temp.fx('client'), NULL);
  IF v ? 'erreur' OR v IS DISTINCT FROM '{"alarmes": [], "concepts": [], "composants": []}'::jsonb THEN
    RAISE EXCEPTION '(6) autre organisation (la sienne), client de Mayer : listes vides attendues, %', v;
  END IF;
  v := pg_temp.accroches(pg_temp.fx('autre'), pg_temp.fx('org2'), NULL, pg_temp.fx('fiche'));
  IF v ? 'erreur' OR v IS DISTINCT FROM '{"alarmes": [], "concepts": [], "composants": []}'::jsonb THEN
    RAISE EXCEPTION '(6) autre organisation (la sienne), fiche de Mayer : listes vides attendues, %', v;
  END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (6) OK';
END $$;

-- ── (7) lecture des tables par passage, droits ────────────────────────────────────────────────────────────────
DO $$
DECLARE
  t text; v_n int;
BEGIN
  -- accroches posées ici (les prises de (5) effacent celles d'avant : première prise d'un tour)
  DELETE FROM majordhome.rag_passage_questions WHERE passage_id = pg_temp.fx('P1');
  DELETE FROM majordhome.rag_passage_concepts WHERE passage_id = pg_temp.fx('P1');
  DELETE FROM majordhome.rag_passage_references WHERE passage_id = pg_temp.fx('P1');
  INSERT INTO majordhome.rag_passage_questions (passage_id, generation, ordre, texte) VALUES (pg_temp.fx('P1'), 1, 1, 'Question lue ?');
  INSERT INTO majordhome.rag_passage_concepts (passage_id, generation, concept) VALUES (pg_temp.fx('P1'), 1, 'tm_allumage');
  INSERT INTO majordhome.rag_passage_references (passage_id, generation, texte, texte_cle) VALUES (pg_temp.fx('P1'), 1, 'Bougie B12', 'bougie b12');
  v_n := pg_temp.lire(pg_temp.fx('admin'), 'rag_passage_questions', pg_temp.fx('P1'));
  IF v_n < 1 THEN RAISE EXCEPTION '(7) un membre lit les questions d''un passage commun : %', v_n; END IF;
  v_n := pg_temp.lire(pg_temp.fx('admin'), 'rag_passage_concepts', pg_temp.fx('P1'));
  IF v_n < 1 THEN RAISE EXCEPTION '(7) un membre lit les concepts d''un passage commun : %', v_n; END IF;
  v_n := pg_temp.lire(pg_temp.fx('admin'), 'rag_passage_references', pg_temp.fx('P1'));
  IF v_n <> 1 THEN RAISE EXCEPTION '(7) un membre lit les références d''un passage commun : %', v_n; END IF;
  -- le marquage est interne : RLS sans règle, aucun droit pour authenticated ni anon
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'majordhome' AND c.relname = 'rag_passage_enrichis' AND c.relrowsecurity)
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'rag_passage_enrichis')
     OR has_table_privilege('authenticated', 'majordhome.rag_passage_enrichis', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.rag_passage_enrichis', 'INSERT')
     OR has_table_privilege('anon', 'majordhome.rag_passage_enrichis', 'SELECT') THEN
    RAISE EXCEPTION '(7) rag_passage_enrichis : RLS sans règle, fermée à authenticated et anon attendue';
  END IF;
  FOREACH t IN ARRAY ARRAY['rag_passage_concepts', 'rag_passage_references', 'rag_passage_questions'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'majordhome' AND c.relname = t AND c.relrowsecurity) THEN
      RAISE EXCEPTION '(7) % absente ou sans RLS', t;
    END IF;
    IF has_table_privilege('anon', 'majordhome.' || t, 'SELECT')
       OR has_table_privilege('authenticated', 'majordhome.' || t, 'INSERT')
       OR has_table_privilege('authenticated', 'majordhome.' || t, 'UPDATE')
       OR has_table_privilege('authenticated', 'majordhome.' || t, 'DELETE') THEN
      RAISE EXCEPTION '(7) % : anon lit ou authenticated écrit', t;
    END IF;
    IF NOT has_table_privilege('authenticated', 'majordhome.' || t, 'SELECT')
       OR NOT has_table_privilege('service_role', 'majordhome.' || t, 'SELECT') THEN
      RAISE EXCEPTION '(7) % : lecture authenticated (RLS) et service_role attendue', t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'majordhome.rag_passage_questions'::regclass AND k.contype = 'p'
                   AND k.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = 'id')]) THEN
    RAISE EXCEPTION '(7) rag_passage_questions : clé primaire id attendue';
  END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (7) OK';
END $$;

-- ── (8) droits des fonctions ──────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.rag_enrichissement_prendre(integer)', 'public.rag_enrichissement_passages(uuid, uuid)',
                           'public.rag_enrichissement_ecrire_lot(uuid, uuid, integer, jsonb, jsonb)',
                           'public.rag_enrichissement_terminer(uuid, uuid, text, text, integer)',
                           'public.rag_enrichissement_rendre(uuid, uuid, boolean)', 'public.rag_enrichissement_relancer(integer, text)',
                           'majordhome.rag_enrichissement_prenable(majordhome.rag_documents)',
                           'majordhome.rag_enrichissement_a_reveiller()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR has_function_privilege('public', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(8) % ouverte à public, anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(8) % fermée à service_role', f; END IF;
  END LOOP;
  f := 'public.rag_accroches_appareils(uuid, uuid, uuid)';
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('public', f, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
    RAISE EXCEPTION '(8) % : authenticated seul attendu (ni anon ni public)', f;
  END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (8) OK';
END $$;

-- ── (9) index partiel utilisé par la prise et par le réveil (critère incorporé, pas appelé ligne à ligne) ─────
-- Table minuscule sur le harnais : enable_seqscan = off force le choix si l'index est UTILISABLE.
DO $$
DECLARE v_rec record; v_txt text := '';
BEGIN
  PERFORM set_config('enable_seqscan', 'off', true);
  FOR v_rec IN EXECUTE 'EXPLAIN SELECT d.id FROM majordhome.rag_documents d WHERE majordhome.rag_enrichissement_prenable(d)
                        ORDER BY d.priorite DESC, d.created_at LIMIT 5' LOOP
    v_txt := v_txt || E'\n' || v_rec."QUERY PLAN";
  END LOOP;
  IF position('rag_documents_enrichissement_idx' IN v_txt) = 0 OR position('rag_enrichissement_prenable' IN v_txt) > 0
     OR position('rag_enrichissement_etat_prenable' IN v_txt) > 0 THEN
    RAISE EXCEPTION '(9) la prise n''utilise pas l''index partiel (critère non incorporé) :%', v_txt;
  END IF;
  v_txt := '';
  FOR v_rec IN EXECUTE 'EXPLAIN SELECT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE majordhome.rag_enrichissement_prenable(d))' LOOP
    v_txt := v_txt || E'\n' || v_rec."QUERY PLAN";
  END LOOP;
  IF position('rag_documents_enrichissement_idx' IN v_txt) = 0 THEN
    RAISE EXCEPTION '(9) le réveil n''utilise pas l''index partiel :%', v_txt;
  END IF;
  -- balayage « traitement interrompu » de la prise
  v_txt := '';
  FOR v_rec IN EXECUTE 'EXPLAIN SELECT d.id FROM majordhome.rag_documents d WHERE majordhome.rag_enrichissement_etat_prenable(d)
                        AND d.enrichissement = ''en_cours'' AND d.enrichissement_essais >= 3' LOOP
    v_txt := v_txt || E'\n' || v_rec."QUERY PLAN";
  END LOOP;
  IF position('rag_documents_enrichissement_idx' IN v_txt) = 0 OR position('etat_prenable' IN v_txt) > 0 THEN
    RAISE EXCEPTION '(9) le balayage de la prise n''utilise pas l''index partiel :%', v_txt;
  END IF;
  PERFORM set_config('enable_seqscan', 'on', true);
  RAISE NOTICE 'assert-rag-enrichissement : (9) OK';
END $$;

-- ── (10) première prise d'un tour : les accroches d'avant sont effacées, la reprise ne saute que ce tour ───────
DO $$
DECLARE
  v_d uuid := pg_temp.fx('D'); v_p1 uuid := pg_temp.fx('P1'); v_p2 uuid := pg_temp.fx('P2'); v_p3 uuid := pg_temp.fx('P3');
  v_j uuid := gen_random_uuid(); v_txt text; v_cibles int;
BEGIN
  -- document enrichi : accroches sur ses trois passages, une question sur un passage de génération inactive, une cible
  PERFORM pg_temp.armer(v_d, v_j, 2);
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(
             pg_temp.ligne(v_p1, ARRAY['tm_allumage'], ARRAY['Bougie B12'], ARRAY['Question un ?', 'Question deux ?']),
             pg_temp.ligne(v_p2, ARRAY['tm_alarmes'], ARRAY['REF 99'], ARRAY['Question trois ?']),
             pg_temp.ligne(v_p3, ARRAY['tm_alarmes'], ARRAY['REF 98'], ARRAY['Question quatre ?'])));
  IF v_txt <> 'ok:10' THEN RAISE EXCEPTION '(10) mise en place : %', v_txt; END IF;
  INSERT INTO majordhome.rag_passage_questions (passage_id, generation, ordre, texte) VALUES (pg_temp.fx('PG2'), 2, 1, 'Ancienne question ?');
  INSERT INTO majordhome.rag_passage_concepts (passage_id, generation, concept) VALUES (pg_temp.fx('PG2'), 2, 'tm_alarmes');
  IF pg_temp.ecrire_cibles(v_d, v_j, 1, jsonb_build_array(jsonb_build_object('passage_id', v_p2, 'nature', 'marque', 'cible', 'tm',
       'statut', 'posee', 'origine', 'lecture', 'confiance', 'haute'))) <> 1 THEN
    RAISE EXCEPTION '(10) mise en place : cible de passage';
  END IF;
  v_cibles := (SELECT count(*) FROM majordhome.rag_passage_cibles c JOIN majordhome.rag_passages p ON p.id = c.passage_id WHERE p.document_id = v_d);

  -- remise cible_posee (une carte posée en plus), puis prise : essais 1, accroches effacées, tous les passages rendus
  PERFORM pg_temp.identifier(v_d, jsonb_build_array(
    jsonb_build_object('nature', 'marque', 'cible', 'tm', 'origine', 'lecture', 'statut', 'posee', 'confiance', 'haute'),
    jsonb_build_object('nature', 'electronique', 'cible', 'tm_micro', 'origine', 'lecture', 'statut', 'posee', 'confiance', 'haute')));
  IF (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_d) <> 'a_faire' THEN RAISE EXCEPTION '(10) remise attendue'; END IF;
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 1 THEN RAISE EXCEPTION '(10) première prise : essais 1'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q JOIN majordhome.rag_passages p ON p.id = q.passage_id WHERE p.document_id = v_d)
     OR EXISTS (SELECT 1 FROM majordhome.rag_passage_concepts c JOIN majordhome.rag_passages p ON p.id = c.passage_id WHERE p.document_id = v_d)
     OR EXISTS (SELECT 1 FROM majordhome.rag_passage_references r JOIN majordhome.rag_passages p ON p.id = r.passage_id WHERE p.document_id = v_d)
     OR EXISTS (SELECT 1 FROM majordhome.rag_passage_enrichis e WHERE e.document_id = v_d) THEN
    RAISE EXCEPTION '(10) première prise : concepts, références, questions et marquage de tous les passages (toutes générations) effacés';
  END IF;
  IF (SELECT count(*) FROM majordhome.rag_passage_cibles c JOIN majordhome.rag_passages p ON p.id = c.passage_id WHERE p.document_id = v_d) <> v_cibles THEN
    RAISE EXCEPTION '(10) première prise : les cibles de passage ne sont pas touchées';
  END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P1,P2,P3' THEN RAISE EXCEPTION '(10) première prise : tous les passages, %', v_txt; END IF;

  -- un lot (P1) puis budget épuisé ; la reprise ne relit que les passages pas encore réécrits dans ce tour
  v_txt := pg_temp.lot(v_d, v_j, 1, jsonb_build_array(pg_temp.ligne(v_p1, ARRAY['tm_allumage'], ARRAY[]::text[], ARRAY['Question neuve ?'])));
  IF v_txt <> 'ok:2' THEN RAISE EXCEPTION '(10) lot du tour : %', v_txt; END IF;
  PERFORM public.rag_enrichissement_rendre(v_d, v_j, false);
  v_j := pg_temp.prendre(v_d);
  IF (SELECT enrichissement_essais FROM majordhome.rag_documents WHERE id = v_d) <> 2 THEN RAISE EXCEPTION '(10) reprise : essais 2'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_passage_questions q WHERE q.passage_id = v_p1 AND q.texte = 'Question neuve ?') THEN
    RAISE EXCEPTION '(10) reprise : les accroches du tour sont gardées';
  END IF;
  v_txt := pg_temp.passages(v_d, v_j);
  IF v_txt <> 'P2,P3' THEN RAISE EXCEPTION '(10) reprise : P2,P3 attendus, %', v_txt; END IF;
  RAISE NOTICE 'assert-rag-enrichissement : (10) OK';
END $$;

ROLLBACK;
