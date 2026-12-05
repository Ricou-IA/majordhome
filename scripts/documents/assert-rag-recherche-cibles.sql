-- assert-rag-recherche-cibles.sql — vérifie 20261209_2_rag_rechercher_par_cibles.sql (après 20261209_1).
-- pgvector est absent du harnais local : ce fichier se joue EN PRODUCTION dans une transaction annulée, par
-- scripts/documents/essai-en-prod.mjs, avec les deux migrations dans la même requête (sur le oui d'Eric) :
--   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents_par_cibles supabase/migrations/20261209_1_recherche_par_cibles.sql supabase/migrations/20261209_2_rag_rechercher_par_cibles.sql scripts/documents/assert-rag-recherche-cibles.sql
-- Le dernier bloc se termine par l'exception « ESSAI_OK », qui annule tout : rien n'est conservé.
-- Prérequis : la tranche 1 de l'étiquetage en production (tables ref_* et rag_document_cibles, 20261207_1 à _3).
--
-- Vérifie :
--   (a) un document commun visé par une cible posée sort pour l'appareil du client et pour sa fiche modèle, et
--       seulement par l'appareil : l'ancien filtre ne l'atteint pas, et il disparaît quand l'appareil n'est plus reconnu ;
--   (b) la notice d'un autre modèle qui partage la carte de l'appareil ne sort pas ;
--   (c) le second passage « à valider » ne joue que si le premier ne rend rien ;
--   (d) pour un vrai client de Mayer, chaque document de l'ancien filtre (requête de 20261201_2 recopiée telle quelle
--       dans pg_temp.ancien_filtre) reste atteignable par la nouvelle fonction (lecture seule, bornée : un client,
--       dix documents au plus) ;
--   (e) un membre d'une autre organisation reste refusé au nom de Mayer, et ne tire rien d'un client ou d'une fiche de
--       Mayer depuis la sienne ; sans utilisateur : refus ; droits de la fonction inchangés.
-- Fixtures créées dans la transaction : marque d'essai « zzrc » (modèles Alpha et Beta, carte partagée), trois
-- documents communs prêts avec passage et vecteur de 1 536 composantes, un appareil chez un vrai client de Mayer sans
-- appareil, une fiche modèle de Mayer rattachée à Alpha. Vrais membres : un administrateur de Mayer et un
-- administrateur d'une autre organisation de Majord'home, chacun d'une seule organisation. Lectures bornées (LIMIT).

-- ── Ancien filtre d'appareil : le SELECT du bloc « IF v_filtre » de 20261201_2, recopié TEL QUEL (oracle de (d)) ──
-- Les paramètres portent les noms de ceux de rag_rechercher : le texte est celui de la fonction, sans retouche.
CREATE FUNCTION pg_temp.ancien_filtre(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid) RETURNS uuid[]
LANGUAGE plpgsql AS $f$
DECLARE v_docs uuid[] := ARRAY[]::uuid[];
BEGIN
    -- « Quels documents s'appliquent à un équipement » n'a qu'une définition : la vue
    -- public.majordhome_equipment_model_documents (relevés du modèle, dépôts par marque + modèle, par marque, par
    -- appareil). On passe par elle, puis par rag_sources, toujours pour les lignes de p_org_id.
    SELECT COALESCE(array_agg(DISTINCT x.id), ARRAY[]::uuid[]) INTO v_docs
    FROM (
      -- modèle : par les équipements de l'org rattachés à ce modèle
      SELECT s.rag_document_id AS id
      FROM majordhome.equipments e
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND e.equipment_model_id = p_equipment_model_id
        -- les documents propres à UN appareil (plaque, facture d'un client) ne sont pas des documents du modèle
        AND vd.scope IS DISTINCT FROM 'appareil'
        AND EXISTS (SELECT 1 FROM majordhome.equipment_models m WHERE m.id = p_equipment_model_id AND m.org_id = p_org_id)
      UNION ALL
      -- modèle : directement (un modèle sans équipement), documents relevés du modèle et documents de sa marque
      SELECT s.rag_document_id
      FROM majordhome.equipment_models m
      JOIN majordhome.equipment_documents ed
        ON ed.org_id = p_org_id
       AND (ed.equipment_model_id = m.id OR (ed.scope = 'marque' AND ed.brand_key IS NOT NULL AND ed.brand_key = m.brand_key))
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id AND s.org_id = p_org_id
      WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
      UNION ALL
      -- client : son dossier
      SELECT d.id
      FROM majordhome.rag_documents d
      JOIN majordhome.clients c ON c.id = d.client_id AND c.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND d.client_id = p_client_id AND d.org_id = p_org_id
      UNION ALL
      -- client : les documents de ses appareils
      SELECT s.rag_document_id
      FROM majordhome.clients c
      JOIN majordhome.equipments e ON e.project_id = c.project_id
      JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
      JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
      WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
    ) x;
  RETURN v_docs;
END $f$;

-- ── rag_rechercher au jeton d'un utilisateur (NULL = sans utilisateur), sous authenticated ─────────────────────
-- Rend les lignes en jsonb, ou { erreur: SQLSTATE, message } sur refus ; rôle et réglages de session sont défaits
-- par la sentinelle (sous-transaction annulée).
CREATE FUNCTION pg_temp.chercher(p_user uuid, p_org uuid, p_vecteur public.vector, p_mots text, p_couches text[],
                                 p_client uuid, p_eqm uuid) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '{}'
                         ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    SET LOCAL ROLE authenticated;
    SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v
      FROM public.rag_rechercher(p_org, 'openai/text-embedding-3-small', p_vecteur, p_mots, 20, p_couches, p_client, p_eqm) x;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN v;
    WHEN OTHERS THEN RETURN jsonb_build_object('erreur', SQLSTATE, 'message', SQLERRM);
  END;
END $f$;

-- Le résultat contient-il un passage de ce document ? Nombre de passages rendus (-1 pour un refus) ?
CREATE FUNCTION pg_temp.a_doc(p_res jsonb, p_doc uuid) RETURNS boolean LANGUAGE sql AS $f$
  SELECT CASE WHEN jsonb_typeof(p_res) = 'array'
              THEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_res) e WHERE e->>'document_id' = p_doc::text)
              ELSE false END
$f$;
CREATE FUNCTION pg_temp.nb(p_res jsonb) RETURNS int LANGUAGE sql AS $f$
  SELECT CASE WHEN jsonb_typeof(p_res) = 'array' THEN jsonb_array_length(p_res) ELSE -1 END
$f$;
-- Ce qu'un message d'échec peut imprimer d'un résultat : le code d'un refus, ou le nombre de passages et les
-- identifiants des documents rendus. Jamais le contenu d'un passage (couches entreprise et dossier demandées) ni le
-- message d'erreur, qui peut citer des valeurs.
CREATE FUNCTION pg_temp.resume(p_res jsonb) RETURNS text LANGUAGE sql AS $f$
  SELECT CASE
    WHEN jsonb_typeof(p_res) = 'array' THEN
      jsonb_array_length(p_res) || ' passage(s), documents ['
      || COALESCE((SELECT string_agg(DISTINCT e->>'document_id', ', ') FROM jsonb_array_elements(p_res) e), '') || ']'
    WHEN p_res ? 'erreur' THEN 'refus ' || (p_res->>'erreur')
    ELSE 'résultat illisible' END
$f$;

-- ── (a) (b) (c) (e) : fixtures et recherches ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_modele CONSTANT text := 'openai/text-embedding-3-small';
  c_commune CONSTANT text[] := ARRAY['commune'];
  v_org2 uuid; v_admin uuid; v_autre uuid;
  v_client uuid; v_projet uuid; v_eq uuid; v_fiche uuid;
  v_da uuid; v_db uuid; v_dv uuid;
  v_va public.vector; v_vb public.vector;
  v_res jsonb;
  f text := 'public.rag_rechercher(uuid, text, public.vector, text, integer, text[], uuid, uuid, double precision, double precision)';
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.ref_marques WHERE cle = 'zzrc') THEN
    RAISE EXCEPTION 'fixtures : la marque « zzrc » existe déjà dans la référence';
  END IF;
  -- A = (1, 0, 0…), B = (0, 1, 0…) : orthogonaux (similarité 0, sous le seuil de 0,35)
  v_va := ('[1,0,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;
  v_vb := ('[0,1,' || array_to_string(array_fill(0, ARRAY[1534]), ',') || ']')::public.vector;

  -- une autre organisation DE MAJORD'HOME qui a des clients ; membres d'UNE seule organisation
  SELECT mo.core_org_id INTO v_org2 FROM majordhome.organizations mo
  WHERE mo.core_org_id <> v_mayer AND EXISTS (SELECT 1 FROM majordhome.clients c WHERE c.org_id = mo.core_org_id)
  ORDER BY mo.core_org_id LIMIT 1;
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  ORDER BY om.user_id LIMIT 1;
  SELECT om.user_id INTO v_autre FROM core.organization_members om
  WHERE om.org_id = v_org2 AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_org2)
  ORDER BY om.user_id LIMIT 1;
  -- un client de Mayer sans appareil : l'ancien filtre ne lui trouve aucun document commun
  SELECT c.id, c.project_id INTO v_client, v_projet FROM majordhome.clients c
  WHERE c.org_id = v_mayer AND c.project_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.project_id = c.project_id)
  ORDER BY c.id LIMIT 1;
  IF v_org2 IS NULL OR v_admin IS NULL OR v_autre IS NULL OR v_client IS NULL THEN
    RAISE EXCEPTION 'fixtures : org2 %, admin Mayer %, membre org2 %, client Mayer %',
      v_org2 IS NOT NULL, v_admin IS NOT NULL, v_autre IS NOT NULL, v_client IS NOT NULL;
  END IF;

  -- référence d'essai : marque zzrc, modèles Alpha et Beta, une carte partagée par les deux
  INSERT INTO majordhome.ref_marques (cle, libelle) VALUES ('zzrc', 'ZZRC');
  INSERT INTO majordhome.ref_modeles (cle, marque, libelle, metier) VALUES
    ('zzrc_alpha', 'zzrc', 'Alpha', 'poele'), ('zzrc_beta', 'zzrc', 'Beta', 'poele');
  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES ('zzrc_carte', 'Carte ZZRC', 'ZZRC');
  INSERT INTO majordhome.ref_modele_electroniques (modele, electronique, source) VALUES
    ('zzrc_alpha', 'zzrc_carte', 'assert'), ('zzrc_beta', 'zzrc_carte', 'assert');

  -- trois documents communs prêts, un passage chacun, tous trouvables par le mot « zzrcmot » :
  --   DA : cible modèle Alpha posée (vecteur B) ;
  --   DB : notice de Beta, qui porte aussi la carte partagée (modèle Beta + carte, posées ; vecteur A) ;
  --   DV : cible modèle Alpha À VALIDER, seul à porter le mot « zzrcvalider » (vecteur A).
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active)
    VALUES ('commune', 'assert-rag-cibles:DA', 'assert-rag-cibles/DA.pdf', 'assert_rag_cibles_da.pdf', 'Assert cibles DA', 'notice', 'pret', 1)
    RETURNING id INTO v_da;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active)
    VALUES ('commune', 'assert-rag-cibles:DB', 'assert-rag-cibles/DB.pdf', 'assert_rag_cibles_db.pdf', 'Assert cibles DB', 'notice', 'pret', 1)
    RETURNING id INTO v_db;
  INSERT INTO majordhome.rag_documents (couche, empreinte, source_path, storage_path, titre, document_type, statut, generation_active)
    VALUES ('commune', 'assert-rag-cibles:DV', 'assert-rag-cibles/DV.pdf', 'assert_rag_cibles_dv.pdf', 'Assert cibles DV', 'notice', 'pret', 1)
    RETURNING id INTO v_dv;
  INSERT INTO majordhome.rag_document_cibles (document_id, nature, cible, origine, statut) VALUES
    (v_da, 'modele', 'zzrc_alpha', 'humain', 'posee'),
    (v_db, 'modele', 'zzrc_beta', 'humain', 'posee'),
    (v_db, 'electronique', 'zzrc_carte', 'humain', 'posee'),
    (v_dv, 'modele', 'zzrc_alpha', 'humain', 'a_valider');
  WITH p AS (
    INSERT INTO majordhome.rag_passages (document_id, couche, org_id, client_id, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
    VALUES (v_da, 'commune', NULL, NULL, 1, 0, 1, 1, 'zzrcmot zzrcalpha', 'zzrcmot zzrcalpha'),
           (v_db, 'commune', NULL, NULL, 1, 0, 1, 1, 'zzrcmot zzrcbeta', 'zzrcmot zzrcbeta'),
           (v_dv, 'commune', NULL, NULL, 1, 0, 1, 1, 'zzrcmot zzrcvalider', 'zzrcmot zzrcvalider')
    RETURNING id, document_id)
  INSERT INTO majordhome.rag_vecteurs (passage_id, modele, dimension, embedding)
  SELECT p.id, v_modele, 1536, CASE WHEN p.document_id = v_da THEN v_vb ELSE v_va END FROM p;
  IF (SELECT count(*) FROM majordhome.rag_vecteurs v JOIN majordhome.rag_passages p ON p.id = v.passage_id
      WHERE p.document_id IN (v_da, v_db, v_dv) AND v.modele = v_modele) <> 3 THEN
    RAISE EXCEPTION 'fixtures : trois vecteurs attendus';
  END IF;

  -- un appareil Alpha (en texte, sans fiche) chez le client ; une fiche modèle de Mayer rattachée à Alpha
  INSERT INTO majordhome.equipments (project_id, category, brand, model) VALUES (v_projet, 'autre', 'ZZRC', 'Alpha')
    RETURNING id INTO v_eq;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name, ref_modele)
  VALUES (v_mayer, 'ZZRC', majordhome.equipment_model_key('ZZRC'), 'assert-rag-cibles-1', 'ZZRCALPHA', 'zzrcalpha',
          'POELE ZZRC ALPHA', 'Alpha', 'zzrc_alpha') RETURNING id INTO v_fiche;
  IF majordhome.ref_modele_de_texte('ZZRC', 'Alpha') IS DISTINCT FROM 'zzrc_alpha' THEN
    RAISE EXCEPTION 'fixtures : l''appareil « ZZRC Alpha » doit se résoudre en zzrc_alpha';
  END IF;

  -- témoin : sans filtre, les trois documents sont trouvables (leur absence plus bas tient donc au filtre)
  v_res := pg_temp.chercher(v_admin, v_mayer, v_va, '"zzrcmot"', c_commune, NULL, NULL);
  IF v_res ? 'erreur' OR NOT (pg_temp.a_doc(v_res, v_da) AND pg_temp.a_doc(v_res, v_db) AND pg_temp.a_doc(v_res, v_dv)) THEN
    RAISE EXCEPTION 'témoin : DA, DB et DV attendus sans filtre : %', pg_temp.resume(v_res);
  END IF;

  -- ── (a) le document visé par cible sort pour l'appareil, et seulement par lui ───────────────────────────────
  IF v_da = ANY (pg_temp.ancien_filtre(v_mayer, v_client, NULL)) OR v_da = ANY (pg_temp.ancien_filtre(v_mayer, NULL, v_fiche)) THEN
    RAISE EXCEPTION '(a) l''ancien filtre atteint déjà DA : l''essai ne prouverait rien';
  END IF;
  v_res := pg_temp.chercher(v_admin, v_mayer, v_vb, '"zzrcmot"', c_commune, v_client, NULL);
  IF v_res ? 'erreur' OR NOT pg_temp.a_doc(v_res, v_da) THEN
    RAISE EXCEPTION '(a) client : DA attendu : %', pg_temp.resume(v_res);
  END IF;
  IF (SELECT e->>'provenance' FROM jsonb_array_elements(v_res) e WHERE e->>'document_id' = v_da::text) IS DISTINCT FROM 'intersection' THEN
    RAISE EXCEPTION '(a) client : DA trouvé par les vecteurs ET les mots attendu : %', pg_temp.resume(v_res);
  END IF;
  -- ── (b) la notice de Beta, qui partage la carte, ne sort pas ; DV (à valider) non plus : le passage a trouvé ─
  IF pg_temp.a_doc(v_res, v_db) THEN RAISE EXCEPTION '(b) client : la notice d''un autre modèle (DB) est sortie : %', pg_temp.resume(v_res); END IF;
  IF pg_temp.a_doc(v_res, v_dv) THEN RAISE EXCEPTION '(c) client : DV (à valider) sorti alors que le premier passage a trouvé : %', pg_temp.resume(v_res); END IF;
  -- par la fiche modèle
  v_res := pg_temp.chercher(v_admin, v_mayer, v_vb, '"zzrcmot"', c_commune, NULL, v_fiche);
  IF v_res ? 'erreur' OR NOT pg_temp.a_doc(v_res, v_da) OR pg_temp.a_doc(v_res, v_db) OR pg_temp.a_doc(v_res, v_dv) THEN
    RAISE EXCEPTION '(a)(b) fiche modèle : DA seul attendu : %', pg_temp.resume(v_res);
  END IF;

  -- ── (c) premier passage non vide : DV absent même s'il porte un mot demandé ; vide : DV sort ─────────────────
  v_res := pg_temp.chercher(v_admin, v_mayer, NULL, '"zzrcmot" OR "zzrcvalider"', c_commune, v_client, NULL);
  IF v_res ? 'erreur' OR NOT pg_temp.a_doc(v_res, v_da) OR pg_temp.a_doc(v_res, v_dv) OR pg_temp.a_doc(v_res, v_db) THEN
    RAISE EXCEPTION '(c) premier passage non vide : DA seul attendu : %', pg_temp.resume(v_res);
  END IF;
  v_res := pg_temp.chercher(v_admin, v_mayer, NULL, '"zzrcvalider"', c_commune, v_client, NULL);
  IF v_res ? 'erreur' OR pg_temp.nb(v_res) <> 1 OR NOT pg_temp.a_doc(v_res, v_dv) THEN
    RAISE EXCEPTION '(c) client, premier passage vide : DV seul attendu (second passage) : %', pg_temp.resume(v_res);
  END IF;
  v_res := pg_temp.chercher(v_admin, v_mayer, NULL, '"zzrcvalider"', c_commune, NULL, v_fiche);
  IF v_res ? 'erreur' OR pg_temp.nb(v_res) <> 1 OR NOT pg_temp.a_doc(v_res, v_dv) THEN
    RAISE EXCEPTION '(c) fiche modèle, premier passage vide : DV seul attendu (second passage) : %', pg_temp.resume(v_res);
  END IF;

  -- ── (a) suite : l'appareil n'est plus reconnu → plus rien, ni au premier passage ni au second ──────────────
  UPDATE majordhome.equipments SET model = 'KELLY 9kW' WHERE id = v_eq;
  v_res := pg_temp.chercher(v_admin, v_mayer, v_vb, '"zzrcmot" OR "zzrcvalider"', c_commune, v_client, NULL);
  IF v_res ? 'erreur' OR pg_temp.nb(v_res) <> 0 THEN
    RAISE EXCEPTION '(a) appareil non reconnu : aucun résultat attendu : %', pg_temp.resume(v_res);
  END IF;
  UPDATE majordhome.equipments SET model = 'Alpha' WHERE id = v_eq;

  -- ── (e) une autre organisation ──────────────────────────────────────────────────────────────────────────────
  -- témoin : la couche commune lui est visible sans filtre
  v_res := pg_temp.chercher(v_autre, v_org2, NULL, '"zzrcmot"', c_commune, NULL, NULL);
  IF v_res ? 'erreur' OR NOT pg_temp.a_doc(v_res, v_da) THEN
    RAISE EXCEPTION '(e) témoin : la couche commune est visible de toute entreprise : %', pg_temp.resume(v_res);
  END IF;
  -- le client et la fiche de Mayer, nommés depuis sa propre organisation : rien, à aucun des deux passages
  v_res := pg_temp.chercher(v_autre, v_org2, v_vb, '"zzrcmot" OR "zzrcvalider"', ARRAY['commune', 'entreprise', 'dossier'], v_client, NULL);
  IF v_res ? 'erreur' OR pg_temp.nb(v_res) <> 0 THEN
    RAISE EXCEPTION '(e) client de Mayer depuis l''autre organisation : aucun résultat attendu : %', pg_temp.resume(v_res);
  END IF;
  v_res := pg_temp.chercher(v_autre, v_org2, v_vb, '"zzrcmot" OR "zzrcvalider"', ARRAY['commune', 'entreprise', 'dossier'], NULL, v_fiche);
  IF v_res ? 'erreur' OR pg_temp.nb(v_res) <> 0 THEN
    RAISE EXCEPTION '(e) fiche de Mayer depuis l''autre organisation : aucun résultat attendu : %', pg_temp.resume(v_res);
  END IF;
  -- au nom de Mayer : refus ; sans utilisateur : refus
  v_res := pg_temp.chercher(v_autre, v_mayer, v_vb, '"zzrcmot"', c_commune, v_client, NULL);
  IF v_res->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(e) membre de l''autre organisation au nom de Mayer : refus 42501 attendu : %', pg_temp.resume(v_res); END IF;
  v_res := pg_temp.chercher(NULL, v_mayer, v_vb, '"zzrcmot"', c_commune, v_client, NULL);
  IF v_res->>'erreur' IS DISTINCT FROM '42501' THEN RAISE EXCEPTION '(e) sans utilisateur : refus 42501 attendu : %', pg_temp.resume(v_res); END IF;
  -- droits et réglages de la fonction inchangés
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(e) rag_rechercher ouverte à anon'; END IF;
  IF NOT has_function_privilege('authenticated', f, 'EXECUTE') OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
    RAISE EXCEPTION '(e) rag_rechercher fermée à authenticated ou service_role';
  END IF;
  IF has_function_privilege('authenticated', 'majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[])', 'EXECUTE') THEN
    RAISE EXCEPTION '(e) rag_documents_par_cibles ouverte à authenticated';
  END IF;
  IF (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=majordhome, core, public'] FROM pg_proc p WHERE p.oid = f::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '(e) rag_rechercher : SECURITY DEFINER et search_path majordhome, core, public attendus';
  END IF;
  RAISE NOTICE 'assert-rag-recherche-cibles : (a) (b) (c) (e) OK';
END $$;

-- ── (d) pas de régression sur un vrai client de Mayer (lecture seule, bornée) ─────────────────────────────────
-- Oracle : l'ancien filtre (pg_temp.ancien_filtre). Pour chaque document qu'il rend (dix au plus) et qui a un passage
-- vectorisé, la nouvelle fonction, interrogée avec le vecteur de ce passage et le filtre du client, doit rendre ce
-- document : il est donc toujours dans les documents permis.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_modele CONSTANT text := 'openai/text-embedding-3-small';
  v_admin uuid; v_client uuid;
  v_ancien uuid[];
  v_doc uuid; v_vec public.vector;
  v_res jsonb;
  v_verifies int := 0; v_sans_vecteur int := 0;
BEGIN
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id <> v_mayer)
  ORDER BY om.user_id LIMIT 1;
  -- un client de Mayer dont un appareil a un document relevé, prêt et vectorisé (départ : les sources de Mayer)
  SELECT c.id INTO v_client
  FROM majordhome.rag_sources s
  JOIN majordhome.equipment_documents ed ON ed.id = s.source_id AND ed.org_id = v_mayer AND ed.equipment_model_id IS NOT NULL
  JOIN majordhome.equipments e ON e.equipment_model_id = ed.equipment_model_id
  JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = v_mayer
  WHERE s.source_type = 'equipment_document' AND s.org_id = v_mayer
    AND EXISTS (SELECT 1 FROM majordhome.rag_documents d
                JOIN majordhome.rag_passages p ON p.document_id = d.id AND p.generation = d.generation_active AND p.niveau = 1
                JOIN majordhome.rag_vecteurs v ON v.passage_id = p.id AND v.modele = v_modele
                WHERE d.id = s.rag_document_id AND d.statut = 'pret')
  ORDER BY c.id LIMIT 1;
  IF v_admin IS NULL OR v_client IS NULL THEN
    RAISE EXCEPTION '(d) fixtures : admin Mayer %, client réel avec document vectorisé %', v_admin IS NOT NULL, v_client IS NOT NULL;
  END IF;

  v_ancien := pg_temp.ancien_filtre(v_mayer, v_client, NULL);
  FOR v_doc IN SELECT x FROM unnest(v_ancien) x ORDER BY x LIMIT 10 LOOP
    v_vec := NULL;
    SELECT v.embedding INTO v_vec
    FROM majordhome.rag_documents d
    JOIN majordhome.rag_passages p ON p.document_id = d.id AND p.generation = d.generation_active AND p.niveau = 1
    JOIN majordhome.rag_vecteurs v ON v.passage_id = p.id AND v.modele = v_modele AND v.dimension = 1536
    WHERE d.id = v_doc
    ORDER BY p.ordre LIMIT 1;
    IF v_vec IS NULL THEN
      v_sans_vecteur := v_sans_vecteur + 1;
      CONTINUE;
    END IF;
    v_res := pg_temp.chercher(v_admin, v_mayer, v_vec, NULL, ARRAY['commune', 'entreprise', 'dossier'], v_client, NULL);
    IF v_res ? 'erreur' OR NOT pg_temp.a_doc(v_res, v_doc) THEN
      RAISE EXCEPTION '(d) régression : le document % de l''ancien filtre n''est plus rendu pour le client réel : %', v_doc, pg_temp.resume(v_res);
    END IF;
    v_verifies := v_verifies + 1;
  END LOOP;
  IF v_verifies = 0 THEN
    RAISE EXCEPTION '(d) aucun document de l''ancien filtre vérifié (% rendus, % sans vecteur) : l''essai ne prouverait rien',
      cardinality(v_ancien), v_sans_vecteur;
  END IF;

  -- Tout est annulé par cette exception : c'est le signal de réussite lu par essai-en-prod.mjs.
  RAISE EXCEPTION 'ESSAI_OK assert-rag-recherche-cibles (a)-(e)'
    USING DETAIL = format('(d) client réel : %s document(s) par l''ancien filtre, %s vérifié(s), %s sans vecteur',
                          cardinality(v_ancien), v_verifies, v_sans_vecteur);
END $$;
