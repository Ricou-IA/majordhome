-- assert-socle-ia.sql — vérifie 20261130_2_socle_ia.sql (socle IA : crédits, journal, texte vérifié, réponses gardées).
-- Tables ia_usages / document_textes / notice_questions (org_id = org CORE), six RPC service_role seul, deux vues
-- security_invoker, colonne assistant_recherches.ia_usage_id. Org Mayer = org CORE (3c68…).
-- Cas (a)..(i) du brief + gardes (membre, objet, bornes). Impersonation : SET LOCAL ROLE authenticated +
-- request.jwt.claim.sub (stub auth.uid() du harnais). Fixtures supprimées en fin.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_autre uuid;            -- autre org CORE
  v_admin uuid;            -- org_admin actif de Mayer
  v_tech uuid;             -- membre actif de Mayer qui n'est pas org_admin
  v_etranger uuid;         -- membre de l'autre org, pas de Mayer
  v_eq uuid; v_eq_a uuid;  -- équipement Mayer / de l'autre org
  v_proj_a uuid; v_old_model uuid;
  v_model uuid;
  v_debut_mois timestamptz := date_trunc('month', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris';
  v_j1 uuid; v_j2 uuid; v_msg text; v_res jsonb; v_u1 uuid; v_u2 uuid; v_ua uuid; v_doc uuid; v_doc2 uuid; v_nq uuid;
  v_row record;
  v_ok boolean; v_n int;
  f text;
  v_fonctions text[] := ARRAY[
    'public.ia_credit_reserver(uuid, uuid, text, integer, integer, jsonb)',
    'public.ia_credit_regler(uuid, integer, jsonb)',
    'public.ia_usage_journaliser(uuid, uuid, text, jsonb)',
    'public.document_texte_prendre(text, text, uuid)',
    'public.document_texte_avancer(uuid, jsonb, text, jsonb, integer, text, text, uuid)',
    'public.notice_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, uuid, uuid)'];
BEGIN
  -- ── Fixtures ─────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_admin FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om
   WHERE om.org_id = v_mayer AND om.role <> 'org_admin' AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer AND m2.role = 'org_admin')
   LIMIT 1;
  SELECT om.org_id, om.user_id INTO v_autre, v_etranger FROM core.organization_members om
   WHERE om.org_id <> v_mayer AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer)
   LIMIT 1;
  IF v_admin IS NULL OR v_tech IS NULL OR v_etranger IS NULL THEN
    RAISE EXCEPTION 'fixture : il faut un org_admin et un non-admin Mayer et un membre d''une autre org';
  END IF;
  SELECT e.id INTO v_eq FROM majordhome.equipments e WHERE majordhome.project_org_id(e.project_id) = v_mayer LIMIT 1;
  IF v_eq IS NULL THEN RAISE EXCEPTION 'fixture : aucun équipement Mayer'; END IF;
  SELECT equipment_model_id INTO v_old_model FROM majordhome.equipments WHERE id = v_eq;
  SELECT e.id INTO v_eq_a FROM majordhome.equipments e WHERE majordhome.project_org_id(e.project_id) = v_autre LIMIT 1;
  IF v_eq_a IS NULL THEN
    SELECT c.project_id INTO v_proj_a FROM majordhome.clients c WHERE c.org_id = v_autre AND c.project_id IS NOT NULL LIMIT 1;
    IF v_proj_a IS NULL THEN RAISE EXCEPTION 'fixture : aucun client de l''autre org'; END IF;
    INSERT INTO majordhome.equipments (project_id, category) VALUES (v_proj_a, 'autre') RETURNING id INTO v_eq_a;
  END IF;
  INSERT INTO majordhome.equipment_models (org_id, brand, brand_key, source_id, reference, reference_key, name, model_name)
  VALUES (v_mayer, 'TEST', 'test', 'assert-socle-ia', 'REF-IA', 'ref-ia', 'Modèle essai', 'Modèle essai') RETURNING id INTO v_model;

  -- ── (g) droits : aucune des six RPC n'est exécutable par anon / authenticated / PUBLIC ; service_role oui ──
  FOREACH f IN ARRAY v_fonctions LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(g) anon exécute %', f; END IF;
    IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(g) authenticated exécute %', f; END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(g) service_role n''exécute pas %', f; END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
               WHERE p.oid = f::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION '(g) PUBLIC garde EXECUTE sur %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.majordhome_ia_usages', 'public.majordhome_notice_questions'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') THEN RAISE EXCEPTION '(g) anon lit %', f; END IF;
    IF NOT has_table_privilege('authenticated', f, 'SELECT') THEN RAISE EXCEPTION '(g) authenticated ne lit pas %', f; END IF;
    IF has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE') OR has_table_privilege('authenticated', f, 'DELETE') THEN
      RAISE EXCEPTION '(g) authenticated écrit sur %', f;
    END IF;
    IF (SELECT COALESCE(c.reloptions @> ARRAY['security_invoker=true'], false) FROM pg_class c WHERE c.oid = f::regclass) IS NOT TRUE THEN
      RAISE EXCEPTION '(g) % n''est pas security_invoker', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['majordhome.ia_usages', 'majordhome.document_textes', 'majordhome.notice_questions'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') THEN RAISE EXCEPTION '(g) anon lit %', f; END IF;
    IF has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE') OR has_table_privilege('authenticated', f, 'DELETE') THEN
      RAISE EXCEPTION '(g) authenticated écrit sur %', f;
    END IF;
    IF NOT has_table_privilege('service_role', f, 'SELECT') THEN RAISE EXCEPTION '(g) service_role ne lit pas %', f; END IF;
    IF (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = f::regclass) IS NOT TRUE THEN RAISE EXCEPTION '(g) RLS absente sur %', f; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'assistant_recherches' AND column_name = 'ia_usage_id') THEN
    RAISE EXCEPTION 'assistant_recherches.ia_usage_id absente';
  END IF;

  DELETE FROM majordhome.ia_usages WHERE org_id IN (v_mayer, v_autre);

  -- ── (a) 250 sur 300 : ok ; 100 : credits_epuises, solde 50 ; 50 : ok, solde 0 ────────────────────────────
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 250, 300,
             jsonb_build_object('equipment_id', v_eq, 'equipment_model_id', v_model));
  IF (v_res->>'ok')::boolean IS NOT TRUE OR (v_res->>'solde')::int IS DISTINCT FROM 50 OR v_res->>'id' IS NULL THEN
    RAISE EXCEPTION '(a) première réservation inattendue : %', v_res;
  END IF;
  v_u1 := (v_res->>'id')::uuid;
  SELECT * INTO v_row FROM majordhome.ia_usages WHERE id = v_u1;
  IF v_row.statut IS DISTINCT FROM 'reservee' OR v_row.credits_reserves IS DISTINCT FROM 250 OR v_row.org_id IS DISTINCT FROM v_mayer
     OR v_row.user_id IS DISTINCT FROM v_tech OR v_row.usage IS DISTINCT FROM 'essai' OR v_row.credits_reels IS NOT NULL
     OR v_row.equipment_id IS DISTINCT FROM v_eq OR v_row.equipment_model_id IS DISTINCT FROM v_model THEN
    RAISE EXCEPTION '(a) ligne réservée inattendue : %', row_to_json(v_row);
  END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 100, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT FALSE OR v_res->>'code' IS DISTINCT FROM 'credits_epuises' OR (v_res->>'solde')::int IS DISTINCT FROM 50 THEN
    RAISE EXCEPTION '(a) refus attendu credits_epuises / solde 50 : %', v_res;
  END IF;
  IF (SELECT count(*) FROM majordhome.ia_usages WHERE org_id = v_mayer) <> 1 THEN RAISE EXCEPTION '(a) un refus a écrit une ligne'; END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 50, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE OR (v_res->>'solde')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION '(a) réserver exactement le solde refusé : %', v_res; END IF;

  -- gardes : crédits non positifs ou NULL, dotation NULL, usage vide, utilisateur non membre
  FOREACH f IN ARRAY ARRAY['0|300|essai', '-5|300|essai', '|300|essai', '10||essai', '10|300|   '] LOOP
    v_ok := false;
    BEGIN
      PERFORM public.ia_credit_reserver(v_mayer, v_tech, NULLIF(split_part(f, '|', 3), '   '), NULLIF(split_part(f, '|', 1), '')::int,
                                        NULLIF(split_part(f, '|', 2), '')::int, '{}'::jsonb);
    EXCEPTION WHEN invalid_parameter_value THEN v_ok := true;
    END;
    IF NOT v_ok THEN RAISE EXCEPTION '(a) paramètres invalides acceptés : %', f; END IF;
  END LOOP;
  v_ok := false;
  BEGIN
    PERFORM public.ia_credit_reserver(v_mayer, v_etranger, 'essai', 1, 300, '{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(a) un non-membre réserve des crédits de l''org'; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.ia_credit_reserver(v_mayer, v_tech, 'essai', 1, 300, jsonb_build_object('equipment_id', v_eq_a));
  EXCEPTION WHEN no_data_found THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(a) un équipement d''une autre org est accepté dans l''objet'; END IF;

  -- ── (b) une réservation antidatée de 16 min ne compte plus ; à 14 min elle compte ───────────────────────
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, created_at)
  VALUES (v_mayer, v_tech, 'essai', 'reservee', 250, now() - interval '16 minutes');
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 300, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(b) une réservation de 16 min bloque encore : %', v_res; END IF;
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, created_at)
  VALUES (v_mayer, v_tech, 'essai', 'reservee', 250, now() - interval '14 minutes');
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 100, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT FALSE OR (v_res->>'solde')::int IS DISTINCT FROM 50 THEN RAISE EXCEPTION '(b) une réservation de 14 min ne compte pas : %', v_res; END IF;

  -- ── (c) régler à 400 une réserve de 250 : plafonné à 250 ; détails rangés ─────────────────────────────
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 250, 5000, '{}'::jsonb);
  v_u1 := (v_res->>'id')::uuid;
  v_res := public.ia_credit_regler(v_u1, 400, jsonb_build_object('cout_usd', 2.41234, 'fournisseur', 'anthropic', 'modele', 'claude-x',
             'jetons', jsonb_build_object('entree', 1000, 'sortie', 200, 'cache', 50), 'duree_ms', '1233.6', 'code_erreur', NULL));
  IF (v_res->>'ok')::boolean IS NOT TRUE OR (v_res->>'credits_reels')::int IS DISTINCT FROM 250 THEN RAISE EXCEPTION '(c) règlement inattendu : %', v_res; END IF;
  SELECT * INTO v_row FROM majordhome.ia_usages WHERE id = v_u1;
  IF v_row.statut IS DISTINCT FROM 'reglee' OR v_row.credits_reels IS DISTINCT FROM 250 OR v_row.credits_reserves IS DISTINCT FROM 250
     OR v_row.regle_at IS NULL OR v_row.cout_usd IS DISTINCT FROM 2.41234 OR v_row.fournisseur IS DISTINCT FROM 'anthropic'
     OR v_row.modele IS DISTINCT FROM 'claude-x' OR (v_row.jetons->>'entree')::int IS DISTINCT FROM 1000 OR v_row.duree_ms IS DISTINCT FROM 1234 THEN
    RAISE EXCEPTION '(c) ligne réglée inattendue : %', row_to_json(v_row);
  END IF;
  -- réglé à moins que la réserve : on garde le réel ; la dotation se libère de la différence
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 100, 5000, '{}'::jsonb);
  v_u2 := (v_res->>'id')::uuid;
  PERFORM public.ia_credit_regler(v_u2, 30, '{}'::jsonb);
  IF (SELECT credits_reels FROM majordhome.ia_usages WHERE id = v_u2) IS DISTINCT FROM 30 THEN RAISE EXCEPTION '(c) crédits réels non gardés'; END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 4720, 5000, '{}'::jsonb); -- 5000 - 250 - 30 = 4720
  IF (v_res->>'ok')::boolean IS NOT TRUE OR (v_res->>'solde')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION '(c) le solde ne suit pas les crédits réels : %', v_res; END IF;
  -- annulation : p_credits_reels NULL, rien n'est débité
  v_u2 := (v_res->>'id')::uuid;
  v_res := public.ia_credit_regler(v_u2, NULL, jsonb_build_object('code_erreur', 'fournisseur_indisponible'));
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(c) annulation refusée : %', v_res; END IF;
  SELECT * INTO v_row FROM majordhome.ia_usages WHERE id = v_u2;
  IF v_row.statut IS DISTINCT FROM 'annulee' OR v_row.credits_reels IS NOT NULL OR v_row.code_erreur IS DISTINCT FROM 'fournisseur_indisponible' OR v_row.regle_at IS NULL THEN
    RAISE EXCEPTION '(c) ligne annulée inattendue : %', row_to_json(v_row);
  END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 4720, 5000, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(c) une réservation annulée débite encore : %', v_res; END IF;

  -- ── (d) régler deux fois : deja_reglee, rien ne change ; id inconnu : refus ───────────────────────────
  v_res := public.ia_credit_regler(v_u1, 10, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT FALSE OR v_res->>'code' IS DISTINCT FROM 'deja_reglee' THEN RAISE EXCEPTION '(d) second règlement non refusé : %', v_res; END IF;
  IF (SELECT credits_reels FROM majordhome.ia_usages WHERE id = v_u1) IS DISTINCT FROM 250 THEN RAISE EXCEPTION '(d) le second règlement a modifié la ligne'; END IF;
  v_res := public.ia_credit_regler(v_u2, 10, '{}'::jsonb);
  IF v_res->>'code' IS DISTINCT FROM 'deja_reglee' THEN RAISE EXCEPTION '(d) règlement d''une annulée non refusé : %', v_res; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.ia_credit_regler(gen_random_uuid(), 1, '{}'::jsonb);
  EXCEPTION WHEN no_data_found THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(d) règlement d''un id inconnu accepté'; END IF;

  -- ── (e) une ligne réglée le mois précédent (heure de Paris) ne compte pas ; une du mois courant compte ──
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, credits_reels, created_at, regle_at)
  VALUES (v_mayer, v_tech, 'essai', 'reglee', 300, 300, v_debut_mois - interval '2 hours', v_debut_mois - interval '1 minute');
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 300, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(e) une ligne du mois précédent compte encore : %', v_res; END IF;
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, credits_reels, created_at, regle_at)
  VALUES (v_mayer, v_tech, 'essai', 'reglee', 100, 100, v_debut_mois, v_debut_mois + interval '1 minute');
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 250, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT FALSE OR (v_res->>'solde')::int IS DISTINCT FROM 200 THEN RAISE EXCEPTION '(e) une ligne du mois courant ne compte pas : %', v_res; END IF;
  -- une autre organisation a son propre solde
  v_res := public.ia_credit_reserver(v_autre, v_etranger, 'essai', 250, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(e) le solde d''une org gêne une autre : %', v_res; END IF;

  -- journaliser : ligne directement réglée à 0 crédit, sans réserver ; user NULL permis ; org inconnue refusée
  v_u2 := public.ia_usage_journaliser(v_mayer, NULL, 'preparation_document', jsonb_build_object('cout_usd', 0.5, 'fournisseur', 'anthropic', 'modele', 'm'));
  SELECT * INTO v_row FROM majordhome.ia_usages WHERE id = v_u2;
  IF v_row.statut IS DISTINCT FROM 'reglee' OR v_row.credits_reserves IS DISTINCT FROM 0 OR v_row.credits_reels IS DISTINCT FROM 0
     OR v_row.regle_at IS NULL OR v_row.cout_usd IS DISTINCT FROM 0.5 OR v_row.user_id IS NOT NULL THEN
    RAISE EXCEPTION '(journaliser) ligne inattendue : %', row_to_json(v_row);
  END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 200, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION '(journaliser) une ligne à 0 crédit entame le solde : %', v_res; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.ia_usage_journaliser(gen_random_uuid(), NULL, 'x', '{}'::jsonb);
  EXCEPTION WHEN no_data_found THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(journaliser) org inconnue acceptée'; END IF;

  -- ── (f) document_texte_prendre : pris, occupe, bail expiré → pris, puis pret / echec ─────────────────
  DELETE FROM majordhome.document_textes WHERE empreinte LIKE 'assert-socle-ia-%';
  v_res := public.document_texte_prendre('assert-socle-ia-1', 'commun', NULL);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' OR (v_res->>'pages_faites')::int IS DISTINCT FROM 0 OR v_res->>'id' IS NULL THEN RAISE EXCEPTION '(f) première prise inattendue : %', v_res; END IF;
  v_doc := (v_res->>'id')::uuid;
  v_j1 := (v_res->>'jeton')::uuid;
  IF v_j1 IS NULL THEN RAISE EXCEPTION '(f) pas de jeton rendu : %', v_res; END IF;
  SELECT * INTO v_row FROM majordhome.document_textes WHERE id = v_doc;
  IF v_row.statut IS DISTINCT FROM 'en_cours' OR v_row.portee IS DISTINCT FROM 'commun' OR v_row.org_id IS NOT NULL
     OR v_row.bail_jusqu_a IS NULL OR v_row.bail_jusqu_a < now() + interval '2 minutes' OR v_row.bail_jusqu_a > now() + interval '4 minutes' THEN
    RAISE EXCEPTION '(f) ligne prise inattendue : %', row_to_json(v_row);
  END IF;
  v_res := public.document_texte_prendre('assert-socle-ia-1', 'commun', NULL);
  IF v_res->>'etat' IS DISTINCT FROM 'occupe' THEN RAISE EXCEPTION '(f) seconde prise non refusée : %', v_res; END IF;
  -- avancer : ajoute les pages, prolonge le bail
  UPDATE majordhome.document_textes SET bail_jusqu_a = now() + interval '5 seconds' WHERE id = v_doc;
  PERFORM public.document_texte_avancer(v_doc, '[{"page":1,"texte":"un"},{"page":2,"texte":"deux"}]'::jsonb, 'texte',
            '{"mots_fr":0.2}'::jsonb, 5, 'en_cours', NULL, v_j1);
  SELECT * INTO v_row FROM majordhome.document_textes WHERE id = v_doc;
  IF jsonb_array_length(v_row.pages) <> 2 OR v_row.methode IS DISTINCT FROM 'texte' OR v_row.nb_pages IS DISTINCT FROM 5
     OR v_row.statut IS DISTINCT FROM 'en_cours' OR v_row.bail_jusqu_a < now() + interval '2 minutes' OR (v_row.qualite->>'mots_fr') IS DISTINCT FROM '0.2' THEN
    RAISE EXCEPTION '(f) avancer en_cours inattendu : %', row_to_json(v_row);
  END IF;
  -- bail expiré : un autre processus reprend, avec les pages déjà faites
  UPDATE majordhome.document_textes SET bail_jusqu_a = now() - interval '1 second' WHERE id = v_doc;
  v_res := public.document_texte_prendre('assert-socle-ia-1', 'commun', NULL);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' OR (v_res->>'pages_faites')::int IS DISTINCT FROM 2 OR (v_res->>'id')::uuid IS DISTINCT FROM v_doc THEN
    RAISE EXCEPTION '(f) reprise après bail expiré inattendue : %', v_res;
  END IF;
  v_j2 := (v_res->>'jeton')::uuid;
  IF v_j2 IS NULL OR v_j2 = v_j1 THEN RAISE EXCEPTION '(f) le jeton n''est pas renouvelé à la reprise : %', v_res; END IF;
  -- l'ancien preneur (jeton périmé) ne peut plus rien écrire
  v_ok := false;
  BEGIN
    PERFORM public.document_texte_avancer(v_doc, '[{"page":3,"texte":"ancien"}]'::jsonb, NULL, NULL, NULL, 'en_cours', NULL, v_j1);
  EXCEPTION WHEN object_not_in_prerequisite_state THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; v_ok := (v_msg = 'bail_perdu');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) l''ancien jeton n''est pas refusé par bail_perdu'; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.document_texte_avancer(v_doc, '[]'::jsonb, NULL, NULL, NULL, 'en_cours', NULL, NULL);
  EXCEPTION WHEN object_not_in_prerequisite_state THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) jeton NULL accepté'; END IF;
  IF jsonb_array_length((SELECT pages FROM majordhome.document_textes WHERE id = v_doc)) <> 2 THEN RAISE EXCEPTION '(f) un refus a écrit des pages'; END IF;
  -- le bon jeton avec un bail expiré est refusé aussi
  UPDATE majordhome.document_textes SET bail_jusqu_a = now() - interval '1 second' WHERE id = v_doc;
  v_ok := false;
  BEGIN
    PERFORM public.document_texte_avancer(v_doc, '[]'::jsonb, NULL, NULL, NULL, 'en_cours', NULL, v_j2);
  EXCEPTION WHEN object_not_in_prerequisite_state THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) un bail expiré est accepté avec le bon jeton'; END IF;
  UPDATE majordhome.document_textes SET bail_jusqu_a = now() + interval '2 minutes' WHERE id = v_doc;
  -- fin : pret, bail libéré, préparé le ; ensuite pret
  -- pages fusionnées PAR NUMÉRO : la 2 renvoyée remplace, la 3 envoyée deux fois n'apparaît qu'une fois
  PERFORM public.document_texte_avancer(v_doc, '[{"page":3,"texte":"trois"},{"page":2,"texte":"deux bis"},{"page":3,"texte":"trois"}]'::jsonb,
            NULL, NULL, NULL, 'pret', NULL, v_j2);
  SELECT * INTO v_row FROM majordhome.document_textes WHERE id = v_doc;
  IF (SELECT count(*) FROM jsonb_array_elements(v_row.pages) x WHERE (x->>'page') = '2') <> 1
     OR (SELECT x->>'texte' FROM jsonb_array_elements(v_row.pages) x WHERE (x->>'page') = '2') IS DISTINCT FROM 'deux bis'
     OR (SELECT count(*) FROM jsonb_array_elements(v_row.pages) x WHERE (x->>'page') = '3') <> 1 THEN
    RAISE EXCEPTION '(f) pages non fusionnées par numéro : %', v_row.pages;
  END IF;
  IF v_row.termine_at IS NULL OR v_row.bail_jeton IS NOT NULL THEN RAISE EXCEPTION '(f) termine_at / jeton après pret : %', row_to_json(v_row); END IF;
  IF jsonb_array_length(v_row.pages) <> 3 OR v_row.statut IS DISTINCT FROM 'pret' OR v_row.bail_jusqu_a IS NOT NULL OR v_row.prepare_at IS NULL
     OR v_row.methode IS DISTINCT FROM 'texte' OR v_row.nb_pages IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION '(f) avancer pret inattendu : %', row_to_json(v_row);
  END IF;
  v_res := public.document_texte_prendre('assert-socle-ia-1', 'commun', NULL);
  IF v_res->>'etat' IS DISTINCT FROM 'pret' OR (v_res->>'id')::uuid IS DISTINCT FROM v_doc THEN RAISE EXCEPTION '(f) pret non rendu : %', v_res; END IF;
  -- un texte terminé ne se réécrit plus
  v_ok := false;
  BEGIN
    PERFORM public.document_texte_avancer(v_doc, '[]'::jsonb, NULL, NULL, NULL, 'en_cours', NULL, v_j2);
  EXCEPTION WHEN OTHERS THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) avancer sur un texte terminé accepté'; END IF;
  -- échec : rendu tel quel
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'organisation', v_mayer);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' THEN RAISE EXCEPTION '(f) prise organisation inattendue : %', v_res; END IF;
  v_doc2 := (v_res->>'id')::uuid;
  PERFORM public.document_texte_avancer(v_doc2, '[{"page":1,"texte":"a"}]'::jsonb, NULL,
    '{"essais_sans_texte":2,"lot_essai":3,"abandon":"refus_modele"}'::jsonb, NULL, 'echec', 'illisible', (v_res->>'jeton')::uuid);
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'organisation', v_mayer);
  IF v_res->>'etat' IS DISTINCT FROM 'echec' OR v_res->>'erreur' IS DISTINCT FROM 'illisible' THEN RAISE EXCEPTION '(f) echec récent non rendu : %', v_res; END IF;
  -- un échec de plus de 24 h est remis à zéro : nouvelle prise, pages vidées, erreur effacée
  UPDATE majordhome.document_textes SET termine_at = now() - interval '23 hours' WHERE id = v_doc2;
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'organisation', v_mayer);
  IF v_res->>'etat' IS DISTINCT FROM 'echec' THEN RAISE EXCEPTION '(f) echec de 23 h déjà repris : %', v_res; END IF;
  UPDATE majordhome.document_textes SET termine_at = now() - interval '25 hours' WHERE id = v_doc2;
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'organisation', v_mayer);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' OR (v_res->>'pages_faites')::int IS DISTINCT FROM 0 OR (v_res->>'id')::uuid IS DISTINCT FROM v_doc2 OR v_res->>'jeton' IS NULL THEN
    RAISE EXCEPTION '(f) echec de 25 h non repris : %', v_res;
  END IF;
  SELECT * INTO v_row FROM majordhome.document_textes WHERE id = v_doc2;
  IF v_row.statut IS DISTINCT FROM 'en_cours' OR v_row.pages <> '[]'::jsonb OR v_row.erreur IS NOT NULL OR v_row.termine_at IS NOT NULL OR v_row.bail_jusqu_a < now() + interval '2 minutes' THEN
    RAISE EXCEPTION '(f) remise à zéro incomplète : %', row_to_json(v_row);
  END IF;
  -- les compteurs de la tentative précédente (essais sans texte, lot, abandon) ne sont pas hérités
  IF v_row.qualite IS NOT NULL THEN RAISE EXCEPTION '(f) qualite héritée de l''échec : %', v_row.qualite; END IF;
  -- même empreinte, autre portée / autre org : lignes distinctes
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'commun', NULL);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' OR (v_res->>'id')::uuid = v_doc2 THEN RAISE EXCEPTION '(f) portée commune confondue avec l''organisation : %', v_res; END IF;
  v_res := public.document_texte_prendre('assert-socle-ia-2', 'organisation', v_autre);
  IF v_res->>'etat' IS DISTINCT FROM 'pris' THEN RAISE EXCEPTION '(f) autre org confondue : %', v_res; END IF;
  -- cohérence portée / org refusée (RPC et CHECK de table)
  v_ok := false;
  BEGIN PERFORM public.document_texte_prendre('assert-socle-ia-3', 'commun', v_mayer); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) portée commune avec org acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.document_texte_prendre('assert-socle-ia-3', 'organisation', NULL); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) portée organisation sans org acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.document_texte_prendre('assert-socle-ia-3', 'autre', NULL); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) portée inconnue acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.document_texte_prendre(NULL, 'commun', NULL); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) empreinte NULL acceptée'; END IF;
  v_ok := false;
  BEGIN
    INSERT INTO majordhome.document_textes (empreinte, portee, org_id) VALUES ('assert-socle-ia-1', 'commun', NULL);
  EXCEPTION WHEN unique_violation THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) l''unicité (empreinte, portée, org NULL) ne tient pas'; END IF;
  v_ok := false;
  BEGIN
    INSERT INTO majordhome.document_textes (empreinte, portee, org_id) VALUES ('assert-socle-ia-4', 'commun', v_mayer);
  EXCEPTION WHEN check_violation THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) CHECK portée / org absent'; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.document_texte_avancer(v_doc2, '[]'::jsonb, 'inconnue', NULL, NULL, 'pret', NULL, (SELECT bail_jeton FROM majordhome.document_textes WHERE id = v_doc2));
  EXCEPTION WHEN OTHERS THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(f) avancer accepte une méthode inconnue'; END IF;
  IF (SELECT statut FROM majordhome.document_textes WHERE id = v_doc2) IS DISTINCT FROM 'en_cours' THEN RAISE EXCEPTION '(f) une méthode inconnue a modifié le texte'; END IF;

  -- ── notice_question_ranger ───────────────────────────────────────────────────────────────────────────
  v_ua := public.ia_usage_journaliser(v_mayer, v_tech, 'notice_question', '{}'::jsonb);
  -- le modèle doit être celui de l'équipement
  UPDATE majordhome.equipments SET equipment_model_id = NULL WHERE id = v_eq;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, 'x', '{}'::jsonb, NULL, v_tech);
  EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; v_ok := (v_msg = 'modele_incoherent'); END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) modèle sans rapport avec l''équipement accepté'; END IF;
  UPDATE majordhome.equipments SET equipment_model_id = v_model WHERE id = v_eq;
  v_nq := public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, 'Comment purger le circuit ?',
            '{"reponse":"Voir page 4","citations":[{"page":4}]}'::jsonb, v_ua, v_tech);
  SELECT * INTO v_row FROM majordhome.notice_questions WHERE id = v_nq;
  IF v_row.org_id IS DISTINCT FROM v_mayer OR v_row.equipment_id IS DISTINCT FROM v_eq OR v_row.equipment_model_id IS DISTINCT FROM v_model
     OR v_row.demande IS DISTINCT FROM 'Comment purger le circuit ?' OR v_row.ia_usage_id IS DISTINCT FROM v_ua OR v_row.created_by IS DISTINCT FROM v_tech
     OR v_row.created_at IS NULL OR (v_row.reponse->'citations'->0->>'page') IS DISTINCT FROM '4' THEN
    RAISE EXCEPTION '(ranger) ligne inattendue : %', row_to_json(v_row);
  END IF;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq_a, v_model, NULL, 'x', '{}'::jsonb, NULL, v_tech); EXCEPTION WHEN no_data_found THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) équipement d''une autre org accepté'; END IF;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq, gen_random_uuid(), NULL, 'x', '{}'::jsonb, NULL, v_tech); EXCEPTION WHEN no_data_found THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) modèle inconnu accepté'; END IF;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, 'x', '{}'::jsonb, NULL, v_etranger); EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) non-membre accepté'; END IF;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, '   ', '{}'::jsonb, NULL, v_tech); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) demande vide acceptée'; END IF;
  v_ok := false;
  BEGIN PERFORM public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, 'x', NULL, NULL, v_tech); EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) réponse NULL acceptée'; END IF;
  v_ok := false;
  BEGIN
    PERFORM public.notice_question_ranger(v_mayer, v_eq, v_model, NULL, 'x', '{}'::jsonb,
              public.ia_usage_journaliser(v_autre, v_etranger, 'notice_question', '{}'::jsonb), v_tech);
  EXCEPTION WHEN no_data_found THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(ranger) un usage d''une autre org est accepté'; END IF;

  -- ── (h) un membre d'une autre org : 0 ligne de ia_usages / notice_questions de la fixture ; commun lisible ──
  -- ── (i) un non-admin de l'org ne lit pas ia_usages, lit notice_questions ; l'admin lit tout ──────────────
  SELECT count(*) INTO v_n FROM majordhome.ia_usages WHERE org_id = v_mayer;
  IF v_n < 3 THEN RAISE EXCEPTION '(h) fixture : lignes ia_usages Mayer attendues, vu %', v_n; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_etranger::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_etranger, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ia_usages WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(h) un autre org lit % ligne(s) de ia_usages Mayer', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_ia_usages WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(h) un autre org lit % ligne(s) de la vue ia_usages Mayer', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.notice_questions WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(h) un autre org lit % réponse(s) gardée(s) Mayer', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_notice_questions WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(h) un autre org lit % réponse(s) Mayer par la vue', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.document_textes WHERE id = v_doc;
  IF v_n <> 1 THEN RAISE EXCEPTION '(h) un texte commun n''est pas lisible par tout authenticated'; END IF;
  SELECT count(*) INTO v_n FROM majordhome.document_textes WHERE id = v_doc2;
  IF v_n <> 0 THEN RAISE EXCEPTION '(h) un texte d''organisation Mayer est lisible d''une autre org'; END IF;
  -- aucune écriture directe
  v_ok := false;
  BEGIN INSERT INTO majordhome.ia_usages (org_id, usage, statut, credits_reserves) VALUES (v_autre, 'x', 'reglee', 0);
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION '(h) authenticated écrit dans ia_usages'; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ia_usages WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(i) un non-admin lit % ligne(s) de ia_usages', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_ia_usages WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION '(i) un non-admin lit % ligne(s) de la vue ia_usages', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.notice_questions WHERE org_id = v_mayer;
  IF v_n <> 1 THEN RAISE EXCEPTION '(i) un membre ne lit pas les réponses gardées de son org (vu %)', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_notice_questions WHERE org_id = v_mayer;
  IF v_n <> 1 THEN RAISE EXCEPTION '(i) un membre ne lit pas les réponses gardées par la vue (vu %)', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.document_textes WHERE id IN (v_doc, v_doc2);
  IF v_n <> 2 THEN RAISE EXCEPTION '(i) un membre ne lit pas les textes de son org et le commun (vu %)', v_n; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_n FROM majordhome.ia_usages WHERE org_id = v_mayer;
  IF v_n < 3 THEN RAISE EXCEPTION '(i) l''org_admin ne lit pas ia_usages (vu %)', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_ia_usages WHERE org_id = v_mayer;
  IF v_n < 3 THEN RAISE EXCEPTION '(i) l''org_admin ne lit pas la vue ia_usages (vu %)', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.ia_usages WHERE org_id = v_autre;
  IF v_n <> 0 THEN RAISE EXCEPTION '(i) l''org_admin Mayer lit des lignes d''une autre org'; END IF;
  RESET ROLE;

  -- clés étrangères de notice_questions (comme assistant_recherches)
  v_ok := false;
  BEGIN
    INSERT INTO majordhome.notice_questions (org_id, equipment_id, equipment_model_id, demande, reponse)
    VALUES (v_mayer, gen_random_uuid(), v_model, 'x', '{}'::jsonb);
  EXCEPTION WHEN foreign_key_violation THEN v_ok := true;
  END;
  IF NOT v_ok THEN RAISE EXCEPTION '(fk) notice_questions accepte un équipement inexistant'; END IF;

  -- ── Nettoyage ────────────────────────────────────────────────────────────────────────────────────────
  DELETE FROM majordhome.notice_questions WHERE org_id = v_mayer;
  DELETE FROM majordhome.document_textes WHERE empreinte LIKE 'assert-socle-ia-%';
  DELETE FROM majordhome.ia_usages WHERE org_id IN (v_mayer, v_autre);
  UPDATE majordhome.equipments SET equipment_model_id = v_old_model WHERE id = v_eq;
  DELETE FROM majordhome.equipment_models WHERE id = v_model;
  RAISE NOTICE 'assert-socle-ia : OK (a)-(i)';
END $$;
