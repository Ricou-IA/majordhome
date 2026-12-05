-- assert-recherche-par-cibles.sql — vérifie 20261209_1_recherche_par_cibles.sql (étiquetage, tranche 2, tâche 1).
-- Résolution d'un appareil vers la référence commune (fiche modèle, sinon texte marque + modèle), ensemble de ses
-- cibles, documents communs dont le niveau le plus précis répond à l'appareil, état des appareils pour la question.
-- Points tenus (Review Focus du plan) : document de marque seule rendu seulement s'il n'a rien de plus précis ; notice
-- d'un autre modèle qui partage une carte jamais rendue ; série lisible = les plages filtrent, inconnue = toutes les
-- cartes ; texte libre non reconnu = rien ; une autre organisation ne rend rien et ne révèle rien.
-- Chaîne : 20261130_2, 20261130_3, 20261201_1, 20261201_3, 20261202_1, fixture-equipment-documents-prod.sql,
-- 20261203_1, 20261203_2, 20261203_3, 20261205_1, 20261207_1, 20261207_2, 20261207_3, 20261209_1.
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées (ROLLBACK).
-- scripts/documents/essai-20261209-cibles.sql est la copie de ce fichier pour l'essai annulé en production : seuls
-- BEGIN, ROLLBACK et la ligne finale (ESSAI_OK) diffèrent. Toute modification se fait dans les deux. Essai (oui d'Eric) :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents_par_cibles,public.rag_cibles_question supabase/migrations/20261209_1_recherche_par_cibles.sql scripts/documents/essai-20261209-cibles.sql
-- En production, les fixtures prennent de vrais membres (un administrateur de Mayer, un administrateur de l'autre
-- organisation, chacun d'une seule organisation) et deux vrais clients sans appareil ; lectures bornées (LIMIT 1).

-- Identifiants des fixtures, d'un bloc DO à l'autre.
CREATE TEMP TABLE cibles_fx (cle text PRIMARY KEY, id uuid NOT NULL);
CREATE FUNCTION pg_temp.fx(p_cle text) RETURNS uuid LANGUAGE sql AS $f$ SELECT id FROM cibles_fx WHERE cle = p_cle $f$;

-- Noms des documents de fixture rendus (« ? » pour un document inconnu), triés, séparés par des virgules.
CREATE FUNCTION pg_temp.noms(p uuid[]) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(string_agg(n, ',' ORDER BY n), '')
  FROM (SELECT COALESCE((SELECT f.cle FROM cibles_fx f WHERE f.id = x AND f.cle LIKE 'D%'), '?') AS n FROM unnest(p) x) s
$f$;

-- Remet l'appareil de fixture d'un client dans un état donné.
CREATE FUNCTION pg_temp.appareil(p_id uuid, p_marque text, p_modele text, p_serie text) RETURNS void LANGUAGE sql AS $f$
  UPDATE majordhome.equipments SET brand = p_marque, model = p_modele, serial_number = p_serie WHERE id = p_id
$f$;

-- rag_cibles_question au jeton d'un utilisateur (NULL = sans utilisateur), sous authenticated. Rend le jsonb, ou
-- { erreur: SQLSTATE, message } sur refus ; les réglages de session sont défaits par la sentinelle.
CREATE FUNCTION pg_temp.question(p_user uuid, p_org uuid, p_client uuid, p_modele uuid) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '{}'
                         ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    SET LOCAL ROLE authenticated;
    v := public.rag_cibles_question(p_org, p_client, p_modele);
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN v;
    WHEN OTHERS THEN RETURN jsonb_build_object('erreur', SQLSTATE, 'message', SQLERRM);
  END;
END $f$;

-- ── Fixtures ──────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org2 uuid; v_admin uuid; v_autre uuid;
  v_client uuid; v_projet uuid; v_client2 uuid; v_projet2 uuid;
  v_eq uuid; v_eq2 uuid; v_fiche uuid; v_fiche2 uuid; v_d uuid; v_bk text;
  d record;
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques WHERE cle = 'tm') THEN
    RAISE EXCEPTION 'fixtures : la marque « tm » existe déjà dans la référence';
  END IF;
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo
  WHERE mo.core_org_id <> v_mayer
    AND EXISTS (SELECT 1 FROM majordhome.clients c WHERE c.org_id = mo.core_org_id)
  ORDER BY mo.core_org_id LIMIT 1;
  -- membres d'UNE seule organisation : rien ne doit leur être ouvert par une autre adhésion
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  ORDER BY om.user_id LIMIT 1;
  SELECT om.user_id INTO v_autre FROM core.organization_members om
  WHERE om.org_id = v_org2 AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_org2)
  ORDER BY om.user_id LIMIT 1;
  -- un client de chaque organisation, sans appareil (lecture bornée par la clé du projet)
  SELECT c.id, c.project_id INTO v_client, v_projet FROM majordhome.clients c
  WHERE c.org_id = v_mayer AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id)
  ORDER BY c.id LIMIT 1;
  SELECT c.id, c.project_id INTO v_client2, v_projet2 FROM majordhome.clients c
  WHERE c.org_id = v_org2 AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id)
  ORDER BY c.id LIMIT 1;
  IF v_org2 IS NULL OR v_admin IS NULL OR v_autre IS NULL OR v_client IS NULL OR v_client2 IS NULL THEN
    RAISE EXCEPTION 'fixtures : org2 %, admin Mayer %, membre org2 %, client Mayer %, client org2 %',
      v_org2 IS NOT NULL, v_admin IS NOT NULL, v_autre IS NOT NULL, v_client IS NOT NULL, v_client2 IS NOT NULL;
  END IF;

  -- référence : marque tm ; famille Bild et ses modèles Bild AT, Bild PHX ; modèle Lodi ; trois cartes
  INSERT INTO majordhome.ref_marques (cle, libelle) VALUES ('tm', 'TM');
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier, est_famille) VALUES ('tm_bild', 'tm', 'Bild', 'poele', true);
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier, famille) VALUES
    ('tm_bild_at', 'tm', 'Bild AT', 'poele', 'tm_bild'), ('tm_bild_phx', 'tm', 'Bild PHX', 'poele', 'tm_bild');
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier) VALUES ('tm_lodi', 'tm', 'Lodi', 'poele');
  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES
    ('tm_mind', 'Carte Mind', 'TM'), ('tm_phx', 'Carte PHX', 'TM'), ('tm_micro', 'Carte Micro', 'TM');
  INSERT INTO majordhome.ref_modele_electroniques (modele, electronique, serie_min, serie_max, source) VALUES
    ('tm_bild_at', 'tm_mind', 1, 1000, 'assert'), ('tm_bild_at', 'tm_phx', 1001, NULL, 'assert'),
    ('tm_lodi', 'tm_micro', NULL, NULL, 'assert');
  INSERT INTO majordhome.ref_alias (nature, cible, texte, texte_cle) VALUES
    ('modele', 'tm_bild_at', 'BILD AT', majordhome.ref_cle_nom('BILD AT')),
    ('modele', 'tm_bild', 'BILD', majordhome.ref_cle_nom('BILD')),
    ('modele', 'tm_bild_at', 'Ambigu', majordhome.ref_cle_nom('Ambigu')),
    ('modele', 'tm_bild_phx', 'Ambigu', majordhome.ref_cle_nom('Ambigu'));

  -- documents communs et leurs cibles ; D7 : plage de série sur la cible du document ; D8 : cible rejetée seulement ;
  -- D9 : document d'entreprise (jamais rendu : seule la couche commune porte des cibles)
  FOR d IN SELECT * FROM (VALUES
      ('D1', 'commune', 'modele', 'tm_bild_at', 'posee', NULL::bigint, NULL::bigint),
      ('D2', 'commune', 'electronique', 'tm_mind', 'posee', NULL, NULL),
      ('D3', 'commune', 'marque', 'tm', 'posee', NULL, NULL),
      ('D4', 'commune', 'modele', 'tm_lodi', 'posee', NULL, NULL),
      ('D5', 'commune', 'famille', 'tm_bild', 'posee', NULL, NULL),
      ('D6', 'commune', 'electronique', 'tm_phx', 'a_valider', NULL, NULL),
      ('D7', 'commune', 'modele', 'tm_bild_at', 'posee', 2000, 3000),
      ('D8', 'commune', 'modele', 'tm_bild_at', 'rejetee', NULL, NULL),
      ('D9', 'entreprise', 'modele', 'tm_bild_at', 'posee', NULL, NULL)) AS t(nom, couche, nature, cible, statut, smin, smax)
  LOOP
    INSERT INTO majordhome.rag_documents (couche, org_id, empreinte, source_path, titre, document_type)
    VALUES (d.couche, CASE WHEN d.couche = 'commune' THEN NULL ELSE v_mayer END, 'assert-cibles:' || d.nom,
            'assert-cibles/' || d.nom || '.pdf', 'Assert cibles ' || d.nom, 'notice')
    RETURNING id INTO v_d;
    INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, serie_min, serie_max, origine, statut)
    VALUES (v_d, d.nature, d.cible, d.smin, d.smax, 'humain', d.statut);
    INSERT INTO cibles_fx VALUES (d.nom, v_d);
  END LOOP;
  -- D4 porte aussi la carte de Lodi : son niveau le plus précis reste le modèle. D4b : notice de Lodi qui porte la carte
  -- Mind, partagée avec Bild AT (Review Focus 2). D3b : marque + carte Micro (le plus précis est la carte).
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut)
  VALUES (pg_temp.fx('D4'), 'electronique', 'tm_micro', 'humain', 'posee');
  -- D4c / D4d : notice de Lodi dont le modèle est à valider, avec la marque posée (D4c) ou la carte Mind posée (D4d) :
  -- leur niveau reste le modèle (cibles non rejetées), jamais la marque ni la carte (correctif 1 de la relecture).
  FOR d IN SELECT * FROM (VALUES ('D4b', 'modele', 'tm_lodi', 'posee', 'electronique', 'tm_mind'),
                                 ('D3b', 'marque', 'tm', 'posee', 'electronique', 'tm_micro'),
                                 ('D4c', 'modele', 'tm_lodi', 'a_valider', 'marque', 'tm'),
                                 ('D4d', 'modele', 'tm_lodi', 'a_valider', 'electronique', 'tm_mind')) AS t(nom, n1, c1, s1, n2, c2)
  LOOP
    INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, titre, document_type)
    VALUES ('commune', 'assert-cibles:' || d.nom, 'assert-cibles/' || d.nom || '.pdf', 'Assert cibles ' || d.nom, 'notice')
    RETURNING id INTO v_d;
    INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut)
    VALUES (v_d, d.n1, d.c1, 'humain', d.s1), (v_d, d.n2, d.c2, 'humain', 'posee');
    INSERT INTO cibles_fx VALUES (d.nom, v_d);
  END LOOP;

  -- un appareil chez chaque client ; une fiche modèle de chaque organisation rattachée à Lodi
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_projet, 'autre', 'TM', 'Bild AT') RETURNING id INTO v_eq;
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_projet2, 'autre', 'TM', 'Bild AT') RETURNING id INTO v_eq2;
  v_bk := majordhome.equipment_model_key('TM');
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, ref_modele)
  VALUES (v_mayer, 'TM', v_bk, 'assert-cibles-1', 'TMLODI', 'tmlodi', 'POELE TM LODI', 'Lodi', 'tm_lodi') RETURNING id INTO v_fiche;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, ref_modele)
  VALUES (v_org2, 'TM', v_bk, 'assert-cibles-2', 'TMLODI', 'tmlodi', 'POELE TM LODI', 'Lodi', 'tm_lodi') RETURNING id INTO v_fiche2;

  INSERT INTO cibles_fx VALUES ('mayer', v_mayer), ('org2', v_org2), ('admin', v_admin), ('autre', v_autre),
    ('client', v_client), ('client2', v_client2), ('eq', v_eq), ('eq2', v_eq2), ('fiche', v_fiche), ('fiche2', v_fiche2);
END $$;

-- ── (1) série lue dans un texte ───────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF majordhome.serie_numerique('SN 3 917.474') IS DISTINCT FROM 3917474 THEN
    RAISE EXCEPTION '(1) « SN 3 917.474 » : % au lieu de 3917474', majordhome.serie_numerique('SN 3 917.474');
  END IF;
  IF majordhome.serie_numerique('3-917-474') IS DISTINCT FROM 3917474 THEN RAISE EXCEPTION '(1) « 3-917-474 »'; END IF;
  IF majordhome.serie_numerique('12/45') IS NOT NULL THEN RAISE EXCEPTION '(1) « 12/45 » doit être illisible'; END IF;
  IF majordhome.serie_numerique('') IS NOT NULL THEN RAISE EXCEPTION '(1) texte vide'; END IF;
  IF majordhome.serie_numerique(NULL) IS NOT NULL THEN RAISE EXCEPTION '(1) NULL'; END IF;
  IF majordhome.serie_numerique('SN') IS NOT NULL THEN RAISE EXCEPTION '(1) lettres sans chiffre'; END IF;
  IF majordhome.serie_numerique('A12B34') IS NOT NULL THEN RAISE EXCEPTION '(1) chiffres coupés par des lettres'; END IF;
  IF majordhome.serie_numerique('1234567890123456789') IS NOT NULL THEN RAISE EXCEPTION '(1) plus de 18 chiffres'; END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (1) OK';
END $$;

-- ── (2) appareil saisi en texte → référence ───────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF majordhome.ref_modele_de_texte('TM ', 'Bild AT') IS DISTINCT FROM 'tm_bild_at' THEN
    RAISE EXCEPTION '(2) « TM  » / « Bild AT » : %', majordhome.ref_modele_de_texte('TM ', 'Bild AT');
  END IF;
  IF majordhome.ref_modele_de_texte('tm', 'BILD') IS DISTINCT FROM 'tm_bild' THEN RAISE EXCEPTION '(2) famille par alias et libellé'; END IF;
  IF majordhome.ref_modele_de_texte('TM', 'lodi') IS DISTINCT FROM 'tm_lodi' THEN RAISE EXCEPTION '(2) modèle par son libellé'; END IF;
  IF majordhome.ref_modele_de_texte('TM', 'Ambigu') IS NOT NULL THEN RAISE EXCEPTION '(2) texte ambigu : rien'; END IF;
  IF majordhome.ref_modele_de_texte('Inconnue', 'Bild AT') IS NOT NULL THEN RAISE EXCEPTION '(2) marque inconnue : rien'; END IF;
  IF majordhome.ref_modele_de_texte('TM', 'KELLY 9kW') IS NOT NULL THEN RAISE EXCEPTION '(2) modèle inconnu : rien'; END IF;
  IF majordhome.ref_modele_de_texte('TM', '') IS NOT NULL OR majordhome.ref_modele_de_texte('', 'Bild AT') IS NOT NULL
     OR majordhome.ref_modele_de_texte(NULL, NULL) IS NOT NULL THEN
    RAISE EXCEPTION '(2) marque ou modèle vide : rien';
  END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (2) OK';
END $$;

-- ── (3) à (6) documents d'un appareil par ses cibles ──────────────────────────────────────────────────────────
DO $$
DECLARE
  v_mayer uuid := pg_temp.fx('mayer'); v_client uuid := pg_temp.fx('client'); v_eq uuid := pg_temp.fx('eq');
  v text;
BEGIN
  -- (3) Bild AT, série 500 : modèle, carte Mind, famille, marque seule ; jamais une notice de Lodi, même quand elle
  --     porte la carte Mind (D4b), ni un document de marque qui porte une autre carte (D3b), ni une cible à valider, ni
  --     une plage de document hors série, ni une cible rejetée, ni un document d'entreprise
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', 'SN 500');
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5' THEN RAISE EXCEPTION '(3) Bild AT série 500 : % au lieu de D1,D2,D3,D5', v; END IF;

  -- (4) série 1500 : la carte Mind (1 à 1000) n'est plus la sienne ; série inconnue : toutes les cartes possibles et
  --     la plage du document ne filtre plus
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', '1500');
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D3,D5' THEN RAISE EXCEPTION '(4) Bild AT série 1500 : % au lieu de D1,D3,D5', v; END IF;
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', '2500');
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D3,D5,D7' THEN RAISE EXCEPTION '(4) Bild AT série 2500 (plage du document) : % au lieu de D1,D3,D5,D7', v; END IF;
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', 'N° 12/45');
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5,D7' THEN RAISE EXCEPTION '(4) Bild AT série illisible : % au lieu de D1,D2,D3,D5,D7', v; END IF;
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5,D7' THEN RAISE EXCEPTION '(4) Bild AT sans série : % au lieu de D1,D2,D3,D5,D7', v; END IF;

  -- (5) Lodi : ses notices (D4, D4b), la marque seule (D3), la marque + carte Micro (D3b) ; jamais Bild AT, ni la
  --     carte Mind seule (D2)
  PERFORM pg_temp.appareil(v_eq, 'TM ', 'lodi', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D3,D3b,D4,D4b' THEN RAISE EXCEPTION '(5) Lodi (texte) : % au lieu de D3,D3b,D4,D4b', v; END IF;
  -- par la fiche modèle de l'organisation (série inconnue)
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, NULL, pg_temp.fx('fiche'), ARRAY['posee']));
  IF v IS DISTINCT FROM 'D3,D3b,D4,D4b' THEN RAISE EXCEPTION '(5) Lodi (fiche modèle) : % au lieu de D3,D3b,D4,D4b', v; END IF;
  -- la famille Bild : toutes ses variantes et toutes leurs cartes
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5,D7' THEN RAISE EXCEPTION '(5) famille Bild : % au lieu de D1,D2,D3,D5,D7', v; END IF;
  -- texte libre non reconnu, texte ambigu, marque seule : rien n'est rattaché
  PERFORM pg_temp.appareil(v_eq, 'TM', 'KELLY 9kW', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v <> '' THEN RAISE EXCEPTION '(5) modèle non reconnu : % au lieu de rien', v; END IF;
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Ambigu', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v <> '' THEN RAISE EXCEPTION '(5) modèle ambigu : % au lieu de rien', v; END IF;
  PERFORM pg_temp.appareil(v_eq, 'TM', NULL, NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee']));
  IF v <> '' THEN RAISE EXCEPTION '(5) marque seule, sans modèle : % au lieu de rien', v; END IF;

  -- Lodi avec les cibles à valider : ses notices au modèle à valider (D4c, D4d) répondent
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Lodi', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee', 'a_valider']));
  IF v IS DISTINCT FROM 'D3,D3b,D4,D4b,D4c,D4d' THEN RAISE EXCEPTION '(5) Lodi avec à valider : % au lieu de D3,D3b,D4,D4b,D4c,D4d', v; END IF;

  -- (6) avec les cibles à valider, D6 (carte PHX) apparaît pour Bild AT sans série ; jamais D4c ni D4d (leur niveau est
  --     le modèle Lodi, même à valider)
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', NULL);
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee', 'a_valider']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5,D6,D7' THEN RAISE EXCEPTION '(6) avec à valider : % au lieu de D1,D2,D3,D5,D6,D7', v; END IF;
  -- une cible rejetée ne compte jamais, même demandée
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, v_client, NULL, ARRAY['posee', 'a_valider', 'rejetee']));
  IF v IS DISTINCT FROM 'D1,D2,D3,D5,D6,D7' THEN RAISE EXCEPTION '(6) une cible rejetée a compté : %', v; END IF;
  -- sans client ni modèle : rien
  v := pg_temp.noms(majordhome.rag_documents_par_cibles(v_mayer, NULL, NULL, ARRAY['posee']));
  IF v <> '' THEN RAISE EXCEPTION '(6) sans appareil : % au lieu de rien', v; END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (3)-(6) OK';
END $$;

-- ── (7) étanchéité : un client ou une fiche d'une autre organisation ne rend rien ─────────────────────────────
DO $$
DECLARE v uuid[];
BEGIN
  v := majordhome.rag_documents_par_cibles(pg_temp.fx('mayer'), pg_temp.fx('client2'), NULL, ARRAY['posee', 'a_valider']);
  IF v IS NULL OR cardinality(v) <> 0 THEN RAISE EXCEPTION '(7) client de l''autre organisation : % au lieu d''un tableau vide', pg_temp.noms(v); END IF;
  v := majordhome.rag_documents_par_cibles(pg_temp.fx('mayer'), NULL, pg_temp.fx('fiche2'), ARRAY['posee']);
  IF v IS NULL OR cardinality(v) <> 0 THEN RAISE EXCEPTION '(7) fiche de l''autre organisation : % au lieu d''un tableau vide', pg_temp.noms(v); END IF;
  -- témoin : le même client lu avec SON organisation rend bien ses documents
  IF pg_temp.noms(majordhome.rag_documents_par_cibles(pg_temp.fx('org2'), pg_temp.fx('client2'), NULL, ARRAY['posee'])) <> 'D1,D2,D3,D5,D7' THEN
    RAISE EXCEPTION '(7) témoin : le client de l''autre organisation, lu avec la sienne, doit rendre ses documents';
  END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (7) OK';
END $$;

-- ── (8) état des appareils pour la question, au jeton d'un membre ─────────────────────────────────────────────
DO $$
DECLARE
  v_mayer uuid := pg_temp.fx('mayer'); v_client uuid := pg_temp.fx('client'); v_eq uuid := pg_temp.fx('eq');
  r jsonb; a jsonb;
BEGIN
  -- Bild AT sans série : reconnu, deux cartes possibles
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', NULL);
  r := pg_temp.question(pg_temp.fx('admin'), v_mayer, v_client, NULL);
  IF r ? 'erreur' THEN RAISE EXCEPTION '(8) refus inattendu : %', r; END IF;
  IF jsonb_typeof(r->'appareils') <> 'array' OR jsonb_array_length(r->'appareils') <> 1 THEN RAISE EXCEPTION '(8) un appareil attendu : %', r; END IF;
  a := r->'appareils'->0;
  IF a->>'libelle' IS DISTINCT FROM 'TM Bild AT' OR a->>'ref_modele' IS DISTINCT FROM 'tm_bild_at'
     OR a->>'ref_libelle' IS DISTINCT FROM 'TM Bild AT' OR (a->>'reconnu')::boolean IS NOT TRUE
     OR (a->>'serie_connue')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION '(8) appareil : %', a;
  END IF;
  IF (a->>'cartes_incertaines')::boolean IS NOT TRUE OR a->'cartes' <> '["Carte Mind", "Carte PHX"]'::jsonb THEN
    RAISE EXCEPTION '(8) sans série : deux cartes incertaines attendues : %', a;
  END IF;
  -- série 500 : une seule carte, sûre
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', 'SN 500');
  a := pg_temp.question(pg_temp.fx('admin'), v_mayer, v_client, NULL)->'appareils'->0;
  IF (a->>'serie_connue')::boolean IS NOT TRUE OR (a->>'cartes_incertaines')::boolean IS NOT FALSE
     OR a->'cartes' <> '["Carte Mind"]'::jsonb THEN
    RAISE EXCEPTION '(8) série 500 : une carte sûre attendue : %', a;
  END IF;
  -- non reconnu : rendu, sans référence ni carte
  PERFORM pg_temp.appareil(v_eq, 'TM', 'KELLY 9kW', NULL);
  a := pg_temp.question(pg_temp.fx('admin'), v_mayer, v_client, NULL)->'appareils'->0;
  IF (a->>'reconnu')::boolean IS NOT FALSE OR a->>'ref_modele' IS NOT NULL OR a->>'ref_libelle' IS NOT NULL
     OR a->'cartes' <> '[]'::jsonb OR (a->>'cartes_incertaines')::boolean IS NOT FALSE OR a->>'libelle' IS DISTINCT FROM 'TM KELLY 9kW' THEN
    RAISE EXCEPTION '(8) non reconnu : %', a;
  END IF;
  -- sans marque ni modèle : pas rendu
  PERFORM pg_temp.appareil(v_eq, '  ', NULL, '123');
  r := pg_temp.question(pg_temp.fx('admin'), v_mayer, v_client, NULL);
  IF r->'appareils' <> '[]'::jsonb THEN RAISE EXCEPTION '(8) appareil sans marque ni modèle rendu : %', r; END IF;
  -- par la fiche modèle : Lodi, une carte
  a := pg_temp.question(pg_temp.fx('admin'), v_mayer, NULL, pg_temp.fx('fiche'))->'appareils'->0;
  IF a->>'ref_modele' IS DISTINCT FROM 'tm_lodi' OR a->'cartes' <> '["Carte Micro"]'::jsonb OR (a->>'serie_connue')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION '(8) fiche modèle : %', a;
  END IF;

  -- refus : sans utilisateur, membre de l'autre organisation
  r := pg_temp.question(NULL, v_mayer, v_client, NULL);
  IF r->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(8) sans utilisateur : refus 42501 attendu : %', r; END IF;
  r := pg_temp.question(pg_temp.fx('autre'), v_mayer, v_client, NULL);
  IF r->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(8) membre de l''autre organisation : refus 42501 attendu : %', r; END IF;
  -- membre de l'autre organisation, avec SON organisation, sur un client ou une fiche de Mayer : rien
  PERFORM pg_temp.appareil(v_eq, 'TM', 'Bild AT', NULL);
  r := pg_temp.question(pg_temp.fx('autre'), pg_temp.fx('org2'), v_client, NULL);
  IF r ? 'erreur' OR r->'appareils' <> '[]'::jsonb THEN RAISE EXCEPTION '(8) client de Mayer lu depuis l''autre organisation : %', r; END IF;
  r := pg_temp.question(pg_temp.fx('autre'), pg_temp.fx('org2'), NULL, pg_temp.fx('fiche'));
  IF r ? 'erreur' OR r->'appareils' <> '[]'::jsonb THEN RAISE EXCEPTION '(8) fiche de Mayer lue depuis l''autre organisation : %', r; END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (8) OK';
END $$;

-- ── (9) droits ────────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['majordhome.serie_numerique(text)', 'majordhome.ref_modele_de_texte(text, text)',
                           'majordhome.rag_cibles_appareil(text, bigint)',
                           'majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[])',
                           'public.rag_cibles_question(uuid, uuid, uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(9) % ouverte à anon', f; END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(9) % fermée à service_role', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['majordhome.serie_numerique(text)', 'majordhome.ref_modele_de_texte(text, text)',
                           'majordhome.rag_cibles_appareil(text, bigint)',
                           'majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[])'] LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(9) fonction interne % ouverte à authenticated', f; END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.rag_cibles_question(uuid, uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '(9) rag_cibles_question fermée à authenticated';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[])'::regprocedure) IS NOT TRUE
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.rag_cibles_question(uuid, uuid, uuid)'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '(9) rag_documents_par_cibles et rag_cibles_question doivent être SECURITY DEFINER';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'majordhome.serie_numerique(text)'::regprocedure) <> 'i' THEN
    RAISE EXCEPTION '(9) serie_numerique doit être IMMUTABLE';
  END IF;
  RAISE NOTICE 'assert-recherche-par-cibles : (9) OK';
END $$;

DO $$ BEGIN RAISE EXCEPTION 'ESSAI_OK recherche par cibles (1)-(9)'; END $$;
