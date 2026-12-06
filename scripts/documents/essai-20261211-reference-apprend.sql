-- essai-20261211-reference-apprend.sql — assertions de 20261211_1_reference_qui_apprend.sql, jouées EN PRODUCTION dans
-- une transaction annulée :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_guides_carte,public.ref_charger_et_relancer \
--     supabase/migrations/20261211_1_reference_qui_apprend.sql scripts/documents/essai-20261211-reference-apprend.sql
-- (a) amorçage des quatre guides du 2026-12-06 (empreintes relues par titre), plafond par défaut : 0 lien créé, 75 liens
--     Invicta inchangés, aucune marque touchée, rien relancé ;
--     puis un guide sur une carte témoin : un lien guide_fabricant posé, rejoué = 0.
-- (b) guide d'empreinte inconnue ⇒ document_inconnu ; carte inconnue ⇒ 23503 ; ref_guides_carte inchangée.
-- (c) marques touchées et relance : marque témoin relancée (2 documents : un enrichi, un en cours ; son doublon ni
--     compté ni relancé) ; alias sur un modèle Invicta ⇒ {invicta},
--     plafond 1 ⇒ relance_trop_large, rien remis en file ; concept ⇒ toutes.
-- (d) rag_document_signer avec un jeton faux ⇒ bail_perdu, rien d'écrit.
-- (e) deux documents témoins de même signature : nouveau puis doublon (sources déplacées, doublon_de, bail vidé).
-- (f) une source posée ou déplacée sur le doublon va au document existant.
-- (g) rag_sante() rend toutes ses clés, doublons_evites >= 1.
-- (h) aucune des quatre fonctions publiques (ni la fonction interne) n'est exécutable par anon ou authenticated.
-- (i) un doublon complète l'existant : indice repris, marque gardée, identification refaite.
-- (j) dépôt de l'éditeur sur l'empreinte d'un doublon ⇒ travaille sur l'existant et rend son id.
-- (k) un existant en échec cède sa signature : la copie devient la référence (nouveau), pas un doublon.
-- (l) bibliotheque_lire (administrateur de Mayer) : l'existant est listé, le doublon non.
-- Tout est annulé par l'exception finale.

-- Appelle ref_charger_et_relancer et rend « ok » ou « SQLSTATE:message » (sous-transaction : rien ne reste d'un refus).
CREATE FUNCTION pg_temp.charger(p_lot jsonb, p_plafond int) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM public.ref_charger_et_relancer(p_lot, p_plafond);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

CREATE FUNCTION pg_temp.signer(p_doc uuid, p_jeton uuid, p_sig text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  RETURN public.rag_document_signer(p_doc, p_jeton, p_sig)::text;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

CREATE FUNCTION pg_temp.sig(p text) RETURNS text LANGUAGE sql AS $f$
  SELECT 'sha256:' || encode(sha256(convert_to(p, 'UTF8')), 'hex')
$f$;

CREATE FUNCTION pg_temp.doc(p_empreinte text, p_statut text, p_jeton uuid, p_marque text DEFAULT NULL,
                            p_enrichissement text DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type, marque, statut,
                                        bail_jeton, bail_jusqu_a, generation_en_cours, generation_active, enrichissement,
                                        identification)
  VALUES ('commune', p_empreinte, 'essai/' || p_empreinte || '.pdf', 'Essai ' || p_empreinte, 'notice', p_marque, p_statut,
          p_jeton, CASE WHEN p_jeton IS NULL THEN NULL ELSE now() + interval '3 minutes' END,
          CASE WHEN p_statut = 'en_cours' THEN 1 ELSE NULL END, CASE WHEN p_statut = 'pret' THEN 1 ELSE 0 END,
          p_enrichissement, 'a_faire')
  RETURNING id
$f$;

DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  r jsonb; t text; n int; n2 int; v_lot jsonb;
  v_liens_invicta int; v_afaire int;
  v_modele text; v_empreinte text; v_marque_modele text; v_concept jsonb;
  v_d1 uuid; v_d2 uuid; v_d3 uuid; v_d4 uuid; v_dm uuid; v_dc uuid; v_ddb uuid;
  v_d5 uuid; v_d6 uuid; v_d7 uuid; v_d8 uuid; v_admin uuid;
  v_j6 uuid := gen_random_uuid(); v_j8 uuid := gen_random_uuid();
  v_j1 uuid := gen_random_uuid(); v_j2 uuid := gen_random_uuid(); v_j3 uuid := gen_random_uuid();
  v_s1 uuid := gen_random_uuid(); v_s2 uuid := gen_random_uuid(); v_s3 uuid := gen_random_uuid();
  f text; ok boolean;
BEGIN
  -- ── (a) amorçage des quatre guides ───────────────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_liens_invicta FROM majordhome.ref_modele_electroniques me
    JOIN majordhome.ref_modeles m ON m.cle = me.modele WHERE m.marque = 'invicta';
  IF v_liens_invicta <> 75 THEN RAISE EXCEPTION '(a) fixtures : % liens Invicta en base, 75 attendus', v_liens_invicta; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_modele_electroniques WHERE origine <> 'manuel') THEN
    RAISE EXCEPTION '(a) un lien existant n''a pas l''origine manuel';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('empreinte', d.empreinte, 'electronique', g.carte)), count(*)
    INTO v_lot, n
    FROM (VALUES ('Micronova N100 Depannage', 'micronova'), ('MICRONOVA ALARME 4', 'micronova'),
                 ('Guide des alarmes', 'invicta_granules'),
                 ('Menu Installateur Version AIR + Guide Dépannage', 'invicta_granules')) g(titre, carte)
    JOIN majordhome.rag_documents d ON d.titre = g.titre AND d.couche = 'commune';
  IF n <> 4 THEN RAISE EXCEPTION '(a) fixtures : % guides retrouvés par titre, 4 attendus', n; END IF;
  SELECT count(*) INTO v_afaire FROM majordhome.rag_documents WHERE couche = 'commune' AND enrichissement = 'a_faire';

  r := public.ref_charger_et_relancer(jsonb_build_object('guides_carte', v_lot));   -- plafond par défaut (100)
  IF (r->'liens_guides'->>'crees')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION '(a) amorçage : % lien(s) créé(s), 0 attendu (%)', r->'liens_guides'->>'crees', r; END IF;
  IF (r->>'guides')::int IS DISTINCT FROM 4 THEN RAISE EXCEPTION '(a) guides = %, 4 attendus', r->>'guides'; END IF;
  SELECT count(*) INTO n FROM majordhome.ref_modele_electroniques me
    JOIN majordhome.ref_modeles m ON m.cle = me.modele WHERE m.marque = 'invicta';
  IF n <> v_liens_invicta THEN RAISE EXCEPTION '(a) liens Invicta : % après, % avant', n, v_liens_invicta; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_modele_electroniques WHERE origine = 'guide_fabricant') THEN
    RAISE EXCEPTION '(a) un lien guide_fabricant a été posé à l''amorçage';
  END IF;
  SELECT count(*) INTO n FROM majordhome.ref_guides_carte;
  IF n <> 4 THEN RAISE EXCEPTION '(a) ref_guides_carte : % lignes, 4 attendues', n; END IF;
  -- un guide déclaré sans lien créé ne touche aucune marque : rien n'est relancé, même au plafond par défaut
  IF jsonb_array_length(r->'marques') <> 0 OR (r->>'toutes')::boolean THEN RAISE EXCEPTION '(a) marques touchées inattendues : %', r; END IF;
  IF (r->>'a_relancer')::int <> 0 OR (r->>'relances')::int <> 0 OR r->>'relance_refusee' IS NOT NULL THEN
    RAISE EXCEPTION '(a) amorçage : aucune relance attendue (%)', r;
  END IF;
  SELECT count(*) INTO n FROM majordhome.rag_documents WHERE couche = 'commune' AND enrichissement = 'a_faire';
  IF n <> v_afaire THEN RAISE EXCEPTION '(a) amorçage : % document(s) remis en file', n - v_afaire; END IF;

  -- (a') un guide sur une carte témoin : le lien est posé avec sa provenance, rejoué il n'est pas doublé
  SELECT em.ref_modele, d.empreinte, m.marque INTO v_modele, v_empreinte, v_marque_modele
    FROM majordhome.rag_documents d
    JOIN majordhome.rag_sources s ON s.rag_document_id = d.id AND s.source_type = 'equipment_document'
    JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
    JOIN majordhome.equipment_models em ON em.id = ed.equipment_model_id
    JOIN majordhome.ref_modeles m ON m.cle = em.ref_modele
   WHERE d.couche = 'commune' AND em.ref_modele IS NOT NULL
   ORDER BY em.ref_modele LIMIT 1;
  IF v_modele IS NULL THEN RAISE EXCEPTION '(a'') fixtures : aucun modèle de la référence porteur d''un document commun'; END IF;
  v_lot := jsonb_build_object(
    'electroniques', jsonb_build_array(jsonb_build_object('cle', 'essai_apprend_carte', 'libelle', 'Carte essai', 'fabricant', 'EssaiCarte')),
    'guides_carte', jsonb_build_array(jsonb_build_object('empreinte', v_empreinte, 'electronique', 'essai_apprend_carte')));
  r := public.ref_charger_et_relancer(v_lot, 1);
  IF (r->'liens_guides'->>'crees')::int < 1 OR NOT (r->'liens_guides'->'modeles' ? v_modele) THEN
    RAISE EXCEPTION '(a'') aucun lien posé pour % (%)', v_modele, r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_modele_electroniques
                  WHERE modele = v_modele AND electronique = 'essai_apprend_carte' AND origine = 'guide_fabricant'
                    AND source LIKE 'Guide du fabricant : %' AND source LIKE '%' || v_empreinte || '%') THEN
    RAISE EXCEPTION '(a'') lien sans origine guide_fabricant ou sans provenance';
  END IF;
  IF NOT (r->'marques' ? v_marque_modele) THEN RAISE EXCEPTION '(a'') la marque % du lien créé n''est pas touchée (%)', v_marque_modele, r; END IF;
  r := public.ref_charger_et_relancer(v_lot, 1);
  IF (r->'liens_guides'->>'crees')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION '(a'') rejoué : % lien(s) créé(s)', r->'liens_guides'->>'crees'; END IF;
  SELECT count(*) INTO n FROM majordhome.ref_modele_electroniques WHERE modele = v_modele AND electronique = 'essai_apprend_carte';
  IF n <> 1 THEN RAISE EXCEPTION '(a'') % liens pour le même modèle et la même carte', n; END IF;

  -- ── (b) guide d'empreinte inconnue, carte inconnue : tout ou rien ────────────────────────────────────────────
  SELECT count(*) INTO n FROM majordhome.ref_guides_carte;
  t := pg_temp.charger(jsonb_build_object(
         'marques', jsonb_build_array(jsonb_build_object('cle', 'essaiapprendb', 'libelle', 'EssaiApprendB')),
         'guides_carte', jsonb_build_array(jsonb_build_object('empreinte', 'etag:essai-inconnu', 'electronique', 'micronova'))), 100);
  IF t NOT LIKE 'P0002:document_inconnu%' THEN RAISE EXCEPTION '(b) empreinte inconnue : % (document_inconnu attendu)', t; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques WHERE cle = 'essaiapprendb') THEN RAISE EXCEPTION '(b) le lot refusé a laissé sa marque'; END IF;
  t := pg_temp.charger(jsonb_build_object(
         'guides_carte', jsonb_build_array(jsonb_build_object('empreinte', v_empreinte, 'electronique', 'carte_inexistante_essai'))), 100);
  IF t NOT LIKE '23503:%' THEN RAISE EXCEPTION '(b) carte inconnue : % (23503 attendu)', t; END IF;
  t := pg_temp.charger(jsonb_build_object('guides_carte', jsonb_build_array(jsonb_build_object('empreinte', v_empreinte))), 100);
  IF t NOT LIKE '22023:lot_invalide%' THEN RAISE EXCEPTION '(b) guide sans carte : % (lot_invalide attendu)', t; END IF;
  t := pg_temp.charger('{}'::jsonb, 0);
  IF t NOT LIKE '22023:parametres_invalides%' THEN RAISE EXCEPTION '(b) plafond 0 : % (parametres_invalides attendu)', t; END IF;
  SELECT count(*) INTO n2 FROM majordhome.ref_guides_carte;
  IF n2 <> n THEN RAISE EXCEPTION '(b) ref_guides_carte : % lignes après les refus, % avant', n2, n; END IF;

  -- ── (c) marques touchées et relance plafonnée ────────────────────────────────────────────────────────────────
  v_dm := pg_temp.doc('x:essai-apprend-marque', 'pret', NULL, 'EssaiApprend', 'faite');
  v_dc := pg_temp.doc('x:essai-apprend-encours', 'pret', NULL, 'EssaiApprend', 'en_cours');
  UPDATE majordhome.rag_documents SET enrichissement_jeton = gen_random_uuid(), enrichissement_bail_jusqua = now() + interval '3 minutes',
         enrichissement_essais = 1 WHERE id = v_dc;
  v_ddb := pg_temp.doc('x:essai-apprend-doublon-marque', 'pret', NULL, 'EssaiApprend', 'faite');
  UPDATE majordhome.rag_documents SET statut = 'doublon', doublon_de = v_dm WHERE id = v_ddb;
  r := public.ref_charger_et_relancer(jsonb_build_object(
         'marques', jsonb_build_array(jsonb_build_object('cle', 'essaiapprend', 'libelle', 'EssaiApprend')),
         'modeles', jsonb_build_array(jsonb_build_object('cle', 'essaiapprend_m1', 'marque', 'essaiapprend',
                                                         'libelle', 'M1', 'metier', 'poele_granules'))), 100);
  IF r->'marques' IS DISTINCT FROM '["essaiapprend"]'::jsonb OR (r->>'toutes')::boolean THEN RAISE EXCEPTION '(c) marque témoin : %', r; END IF;
  IF (r->>'a_relancer')::int <> 2 OR (r->>'relances')::int <> 2 OR r->>'relance_refusee' IS NOT NULL THEN
    RAISE EXCEPTION '(c) marque témoin : 2 documents à relancer et relancés attendus (%)', r;
  END IF;
  IF (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_dm) IS DISTINCT FROM 'a_faire' THEN
    RAISE EXCEPTION '(c) le document de la marque témoin n''est pas remis en file';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_dc AND enrichissement = 'a_faire'
                   AND enrichissement_jeton IS NULL AND enrichissement_essais = 0) THEN
    RAISE EXCEPTION '(c) le document en cours d''enrichissement n''est pas remis en file';
  END IF;
  IF (SELECT enrichissement FROM majordhome.rag_documents WHERE id = v_ddb) IS DISTINCT FROM 'faite' THEN
    RAISE EXCEPTION '(c) un doublon a été relancé';
  END IF;
  IF (r->'compteurs'->>'modeles')::int <> 1 THEN RAISE EXCEPTION '(c) compteurs du chargeur absents : %', r; END IF;

  SELECT count(*) INTO v_afaire FROM majordhome.rag_documents WHERE couche = 'commune' AND enrichissement = 'a_faire';
  SELECT cle INTO v_modele FROM majordhome.ref_modeles WHERE marque = 'invicta' AND NOT est_famille ORDER BY cle LIMIT 1;
  r := public.ref_charger_et_relancer(jsonb_build_object('alias', jsonb_build_array(
         jsonb_build_object('nature', 'modele', 'cible', v_modele, 'texte', 'essai apprend alias zz'))), 1);
  IF r->'marques' IS DISTINCT FROM '["invicta"]'::jsonb OR (r->>'toutes')::boolean THEN RAISE EXCEPTION '(c) alias Invicta : %', r; END IF;
  IF r->>'relance_refusee' IS DISTINCT FROM 'relance_trop_large' OR (r->>'relances')::int <> 0 OR (r->>'a_relancer')::int <= 1 THEN
    RAISE EXCEPTION '(c) alias Invicta, plafond 1 : relance_trop_large attendu (%)', r;
  END IF;
  SELECT count(*) INTO n FROM majordhome.rag_documents WHERE couche = 'commune' AND enrichissement = 'a_faire';
  IF n <> v_afaire THEN RAISE EXCEPTION '(c) relance refusée mais % document(s) remis en file', n - v_afaire; END IF;

  SELECT jsonb_build_object('cle', c.cle, 'metier', c.metier, 'famille_concept', c.famille_concept, 'libelle', c.libelle)
    INTO v_concept FROM majordhome.ref_concepts c ORDER BY c.cle LIMIT 1;
  r := public.ref_charger_et_relancer(jsonb_build_object('concepts', jsonb_build_array(v_concept)), 1);
  IF (r->>'toutes')::boolean IS NOT TRUE OR r->>'relance_refusee' IS DISTINCT FROM 'relance_trop_large' THEN
    RAISE EXCEPTION '(c) concept : toutes et relance_trop_large attendus (%)', r;
  END IF;
  r := public.ref_charger_et_relancer(jsonb_build_object('marques',
         jsonb_build_array(jsonb_build_object('cle', 'essaiapprend', 'libelle', 'EssaiApprend'))), 100);
  IF jsonb_array_length(r->'marques') <> 0 OR (r->>'toutes')::boolean OR (r->>'a_relancer')::int <> 0 THEN
    RAISE EXCEPTION '(c) une marque seule ne touche rien (%)', r;
  END IF;

  -- ── (d) signer avec un jeton faux ────────────────────────────────────────────────────────────────────────────
  v_d1 := pg_temp.doc('x:essai-apprend-1', 'en_cours', v_j1);
  v_d2 := pg_temp.doc('x:essai-apprend-2', 'en_cours', v_j2);
  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id) VALUES
    (v_d1, 'equipment_document', v_s1, v_mayer), (v_d2, 'equipment_document', v_s2, v_mayer);
  t := pg_temp.signer(v_d1, gen_random_uuid(), pg_temp.sig('essai-apprend'));
  IF t NOT LIKE '55000:bail_perdu%' THEN RAISE EXCEPTION '(d) jeton faux : % (bail_perdu attendu)', t; END IF;
  t := pg_temp.signer(v_d1, NULL, pg_temp.sig('essai-apprend'));
  IF t NOT LIKE '55000:bail_perdu%' THEN RAISE EXCEPTION '(d) jeton NULL : % (bail_perdu attendu)', t; END IF;
  t := pg_temp.signer(v_d1, v_j1, 'md5:abc');
  IF t NOT LIKE '22023:parametres_invalides%' THEN RAISE EXCEPTION '(d) signature mal formée : %', t; END IF;
  IF (SELECT signature FROM majordhome.rag_documents WHERE id = v_d1) IS NOT NULL THEN RAISE EXCEPTION '(d) une signature a été écrite'; END IF;

  -- ── (e) même signature : nouveau puis doublon ────────────────────────────────────────────────────────────────
  r := public.rag_document_signer(v_d1, v_j1, pg_temp.sig('essai-apprend'));
  IF r->>'etat' IS DISTINCT FROM 'nouveau' THEN RAISE EXCEPTION '(e) premier : % (nouveau attendu)', r; END IF;
  IF (SELECT signature FROM majordhome.rag_documents WHERE id = v_d1) IS DISTINCT FROM pg_temp.sig('essai-apprend') THEN
    RAISE EXCEPTION '(e) signature du premier non posée';
  END IF;
  r := public.rag_document_signer(v_d2, v_j2, pg_temp.sig('essai-apprend'));
  IF r->>'etat' IS DISTINCT FROM 'doublon' OR (r->>'document_id')::uuid IS DISTINCT FROM v_d1 THEN
    RAISE EXCEPTION '(e) second : % (doublon de % attendu)', r, v_d1;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d2 AND statut = 'doublon' AND doublon_de = v_d1
                   AND signature IS NULL AND bail_jeton IS NULL AND bail_jusqu_a IS NULL AND generation_en_cours IS NULL) THEN
    RAISE EXCEPTION '(e) le second n''est pas un doublon propre';
  END IF;
  IF (SELECT rag_document_id FROM majordhome.rag_sources WHERE source_type = 'equipment_document' AND source_id = v_s2) IS DISTINCT FROM v_d1 THEN
    RAISE EXCEPTION '(e) la source du doublon n''est pas passée au premier';
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources WHERE rag_document_id = v_d2) THEN RAISE EXCEPTION '(e) le doublon garde une source'; END IF;
  t := pg_temp.signer(v_d2, v_j2, pg_temp.sig('essai-apprend'));
  IF t NOT LIKE '55000:bail_perdu%' THEN RAISE EXCEPTION '(e) un doublon ne se signe plus : %', t; END IF;
  IF (SELECT majordhome.rag_identification_etat_prenable(d) FROM majordhome.rag_documents d WHERE d.id = v_d2) THEN
    RAISE EXCEPTION '(e) un doublon reste identifiable';
  END IF;
  v_d3 := pg_temp.doc('x:essai-apprend-3', 'en_cours', v_j3);
  r := public.rag_document_signer(v_d3, v_j3, NULL);
  IF r->>'etat' IS DISTINCT FROM 'sans_signature' THEN RAISE EXCEPTION '(e) signature NULL : %', r; END IF;
  ok := false;
  BEGIN
    UPDATE majordhome.rag_documents SET signature = pg_temp.sig('essai-apprend') WHERE id = v_d3;
  EXCEPTION WHEN unique_violation THEN ok := true;
  END;
  IF NOT ok THEN RAISE EXCEPTION '(e) deux documents communs non doublons portent la même signature'; END IF;

  -- rattrapage : ne fusionne jamais
  v_d4 := pg_temp.doc('x:essai-apprend-4', 'pret', NULL);
  IF public.rag_document_signature_poser(v_d4, pg_temp.sig('essai-apprend')) THEN RAISE EXCEPTION '(e) rattrapage : signature prise acceptée'; END IF;
  IF (SELECT statut FROM majordhome.rag_documents WHERE id = v_d4) <> 'pret' THEN RAISE EXCEPTION '(e) rattrapage : le document a changé d''état'; END IF;
  IF NOT public.rag_document_signature_poser(v_d4, pg_temp.sig('essai-apprend-4')) THEN RAISE EXCEPTION '(e) rattrapage : signature libre refusée'; END IF;
  IF public.rag_document_signature_poser(v_d4, pg_temp.sig('essai-apprend-4b')) THEN RAISE EXCEPTION '(e) rattrapage : signature déjà posée remplacée'; END IF;
  IF public.rag_document_signature_poser(v_d3, pg_temp.sig('essai-apprend-3')) THEN RAISE EXCEPTION '(e) rattrapage : document non prêt signé'; END IF;

  -- ── (f) une source arrivée sur le doublon va au document existant ───────────────────────────────────────────
  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id) VALUES (v_d2, 'equipment_document', v_s3, v_mayer);
  IF (SELECT rag_document_id FROM majordhome.rag_sources WHERE source_type = 'equipment_document' AND source_id = v_s3) IS DISTINCT FROM v_d1 THEN
    RAISE EXCEPTION '(f) insertion sur le doublon non redirigée';
  END IF;
  UPDATE majordhome.rag_sources SET rag_document_id = v_d2 WHERE source_type = 'equipment_document' AND source_id = v_s1;
  IF (SELECT rag_document_id FROM majordhome.rag_sources WHERE source_type = 'equipment_document' AND source_id = v_s1) IS DISTINCT FROM v_d1 THEN
    RAISE EXCEPTION '(f) déplacement vers le doublon non redirigé';
  END IF;
  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id) VALUES (v_d2, 'equipment_document', v_s3, v_mayer)
    ON CONFLICT (source_type, source_id) DO UPDATE SET rag_document_id = EXCLUDED.rag_document_id;
  IF EXISTS (SELECT 1 FROM majordhome.rag_sources WHERE rag_document_id = v_d2) THEN RAISE EXCEPTION '(f) ON CONFLICT DO UPDATE a posé une source sur le doublon'; END IF;

  -- ── (i) un doublon complète l'existant sans rien remplacer ──────────────────────────────────────────────────
  v_d5 := pg_temp.doc('x:essai-apprend-5', 'pret', NULL, 'MarqueGardee');
  UPDATE majordhome.rag_documents SET indice = NULL, identification = 'faite', identification_essais = 2 WHERE id = v_d5;
  IF NOT public.rag_document_signature_poser(v_d5, pg_temp.sig('essai-apprend-5')) THEN RAISE EXCEPTION '(i) fixture : signature de l''existant'; END IF;
  v_d6 := pg_temp.doc('x:essai-apprend-6', 'en_cours', v_j6, 'MarqueCopie');
  UPDATE majordhome.rag_documents SET indice = '{"chemin": "essai/dossier"}'::jsonb WHERE id = v_d6;
  r := public.rag_document_signer(v_d6, v_j6, pg_temp.sig('essai-apprend-5'));
  IF r->>'etat' IS DISTINCT FROM 'doublon' OR (r->>'document_id')::uuid IS DISTINCT FROM v_d5 THEN RAISE EXCEPTION '(i) % (doublon de % attendu)', r, v_d5; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d5
                   AND indice = '{"chemin": "essai/dossier"}'::jsonb AND marque = 'MarqueGardee'
                   AND identification = 'a_faire' AND identification_essais = 0 AND identification_jeton IS NULL) THEN
    RAISE EXCEPTION '(i) l''existant n''a pas repris l''indice du doublon (marque gardée, identification refaite)';
  END IF;

  -- ── (j) dépôt de l'éditeur sur l'empreinte d'un doublon ─────────────────────────────────────────────────────
  UPDATE majordhome.rag_documents SET identification = 'faite' WHERE id = v_d1;
  r := public.rag_editeur_deposer('x:essai-apprend-2', 'Essai éditeur', 'essai/editeur.pdf', 'notice', '{"dossier": "Essai"}'::jsonb, 'EssaiEditeur');
  IF (r->>'document_id')::uuid IS DISTINCT FROM v_d1 OR (r->>'cree')::boolean THEN RAISE EXCEPTION '(j) % (document existant % attendu)', r, v_d1; END IF;
  IF (SELECT rag_document_id FROM majordhome.rag_sources WHERE source_type = 'editeur' AND source_id = md5('x:essai-apprend-2')::uuid) IS DISTINCT FROM v_d1 THEN
    RAISE EXCEPTION '(j) la source de l''éditeur n''est pas sur le document existant';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d1 AND indice = '{"dossier": "Essai"}'::jsonb
                   AND marque = 'EssaiEditeur' AND identification = 'a_faire') THEN
    RAISE EXCEPTION '(j) l''existant n''a pas reçu l''indice et la marque de l''éditeur';
  END IF;
  IF (SELECT indice FROM majordhome.rag_documents WHERE id = v_d2) IS NOT NULL THEN RAISE EXCEPTION '(j) le doublon a été modifié'; END IF;

  -- ── (k) un existant en échec cède sa signature ──────────────────────────────────────────────────────────────
  v_d7 := pg_temp.doc('x:essai-apprend-7', 'echec', NULL);
  UPDATE majordhome.rag_documents SET signature = pg_temp.sig('essai-apprend-7') WHERE id = v_d7;
  v_d8 := pg_temp.doc('x:essai-apprend-8', 'en_cours', v_j8);
  r := public.rag_document_signer(v_d8, v_j8, pg_temp.sig('essai-apprend-7'));
  IF r->>'etat' IS DISTINCT FROM 'nouveau' OR (r->>'signature_reprise_de')::uuid IS DISTINCT FROM v_d7 THEN
    RAISE EXCEPTION '(k) % (nouveau, signature reprise de % attendu)', r, v_d7;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d8 AND statut = 'en_cours' AND doublon_de IS NULL
                   AND signature = pg_temp.sig('essai-apprend-7')) THEN
    RAISE EXCEPTION '(k) la copie n''est pas devenue la référence';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.rag_documents WHERE id = v_d7 AND statut = 'echec' AND signature IS NULL) THEN
    RAISE EXCEPTION '(k) le document en échec garde sa signature ou a changé d''état';
  END IF;

  -- ── (l) Bibliothèque : le doublon n'est pas listé ───────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_admin FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.status = 'active' AND om.role = 'org_admin' ORDER BY om.user_id LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION '(l) fixtures : aucun administrateur actif de Mayer'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  r := public.bibliotheque_lire(v_mayer);
  PERFORM set_config('request.jwt.claims', '', true);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'documents') x WHERE (x->>'id')::uuid = v_d1) THEN
    RAISE EXCEPTION '(l) le document existant n''est pas listé';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'documents') x WHERE (x->>'id')::uuid IN (v_d2, v_d6, v_ddb))
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(r->'liens') x WHERE (x->>'document_id')::uuid IN (v_d2, v_d6, v_ddb)) THEN
    RAISE EXCEPTION '(l) un doublon est listé dans la Bibliothèque';
  END IF;

  -- ── (g) santé ────────────────────────────────────────────────────────────────────────────────────────────────
  r := public.rag_sante();
  FOREACH f IN ARRAY ARRAY['sans_source', 'textes_identiques', 'doublons_evites', 'echecs_preparation', 'echecs_identification',
                           'echecs_enrichissement', 'propositions_en_attente', 'liens_guides_30j', 'cartes_alarmes_sans_modele'] LOOP
    IF NOT (r ? f) OR jsonb_typeof(r->f) <> 'number' OR (r->>f) !~ '^[0-9]+$' THEN RAISE EXCEPTION '(g) clé absente ou non numérique : % (%)', f, r; END IF;
  END LOOP;
  IF r ? 'marques_alarmes_sans_lien' THEN RAISE EXCEPTION '(g) ancienne clé marques_alarmes_sans_lien encore rendue'; END IF;
  -- doublon en échec d'identification ou d'enrichissement : jamais compté
  UPDATE majordhome.rag_documents SET identification = 'echec', enrichissement = 'echec' WHERE id = v_d2;
  IF (public.rag_sante()->>'echecs_identification')::int <> (r->>'echecs_identification')::int
     OR (public.rag_sante()->>'echecs_enrichissement')::int <> (r->>'echecs_enrichissement')::int THEN
    RAISE EXCEPTION '(g) un doublon est compté parmi les échecs';
  END IF;
  IF (r->>'doublons_evites')::int < 1 THEN RAISE EXCEPTION '(g) doublons_evites = % (au moins 1 attendu)', r->>'doublons_evites'; END IF;
  IF (r->>'liens_guides_30j')::int < 1 THEN RAISE EXCEPTION '(g) liens_guides_30j = % (le lien témoin de (a'') attendu)', r->>'liens_guides_30j'; END IF;

  -- ── (h) droits ───────────────────────────────────────────────────────────────────────────────────────────────
  FOREACH f IN ARRAY ARRAY['public.ref_charger_et_relancer(jsonb, integer)', 'public.rag_document_signer(uuid, uuid, text)',
                           'public.rag_document_signature_poser(uuid, text)', 'public.rag_sante()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '(h) % exécutable par anon ou authenticated', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(h) % non exécutable par service_role', f; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'majordhome.ref_liens_depuis_guides()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.ref_liens_depuis_guides()', 'EXECUTE') THEN
    RAISE EXCEPTION '(h) ref_liens_depuis_guides exécutable par anon ou authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'majordhome' AND c.relname = 'ref_guides_carte' AND c.relrowsecurity) THEN
    RAISE EXCEPTION '(h) ref_guides_carte sans RLS';
  END IF;
  IF has_table_privilege('anon', 'majordhome.ref_guides_carte', 'SELECT') OR has_table_privilege('authenticated', 'majordhome.ref_guides_carte', 'SELECT')
     OR NOT has_table_privilege('service_role', 'majordhome.ref_guides_carte', 'SELECT') THEN
    RAISE EXCEPTION '(h) droits de ref_guides_carte';
  END IF;
  IF has_column_privilege('authenticated', 'majordhome.rag_documents', 'signature', 'SELECT')
     OR has_column_privilege('authenticated', 'majordhome.rag_documents', 'doublon_de', 'SELECT') THEN
    RAISE EXCEPTION '(h) signature ou doublon_de lisible par authenticated';
  END IF;
END $$;

DO $fin$ BEGIN RAISE EXCEPTION 'ESSAI_OK 20261211_1 : référence qui apprend (a)-(l)'; END $fin$;
