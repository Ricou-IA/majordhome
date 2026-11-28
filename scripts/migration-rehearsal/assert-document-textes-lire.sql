-- assert-document-textes-lire.sql — vérifie 20261130_3_document_textes_lire.sql (à rejouer après 20261130_2).
-- public.document_textes_lire(p_empreintes, p_org_id) : texte commun rendu, texte d'organisation de p_org_id rendu,
-- celui d'une autre org jamais rendu, p_org_id NULL refusé, aucun bail posé, service_role seul. Fixtures supprimées.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_autre uuid;
  v_res jsonb;
  v_msg text;
  f text := 'public.document_textes_lire(text[], uuid)';
BEGIN
  SELECT o.id INTO v_autre FROM core.organizations o WHERE o.id <> v_mayer LIMIT 1;
  IF v_autre IS NULL THEN RAISE EXCEPTION 'fixture : il faut une autre organisation'; END IF;

  INSERT INTO majordhome.document_textes (empreinte, portee, org_id, statut, nb_pages, methode, pages)
  VALUES ('etag:assert-commun', 'commun', NULL, 'pret', 1, 'texte', '[{"page":1,"texte":"commun"}]'),
         ('sha256:assert-org', 'organisation', v_mayer, 'en_cours', 2, NULL, '[{"page":2,"texte":"mayer"}]'),
         ('sha256:assert-org', 'organisation', v_autre, 'pret', 1, 'texte', '[{"page":1,"texte":"autre"}]'),
         ('sha256:assert-autre-seule', 'organisation', v_autre, 'pret', 1, 'texte', '[{"page":1,"texte":"secret"}]');

  -- (a) commun + organisation de Mayer rendus ; la ligne de l'autre org, même empreinte, jamais
  v_res := public.document_textes_lire(ARRAY['etag:assert-commun', 'sha256:assert-org', 'sha256:assert-autre-seule'], v_mayer);
  IF jsonb_array_length(v_res) <> 2 THEN RAISE EXCEPTION '(a) 2 lignes attendues, % rendues : %', jsonb_array_length(v_res), v_res; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) x WHERE x->>'empreinte' = 'etag:assert-commun' AND x->>'portee' = 'commun'
                 AND x->>'statut' = 'pret' AND x->'pages' = '[{"page":1,"texte":"commun"}]'::jsonb) THEN
    RAISE EXCEPTION '(a) texte commun absent : %', v_res;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) x WHERE x->>'empreinte' = 'sha256:assert-org'
                 AND x->>'statut' = 'en_cours' AND (x->>'nb_pages')::int = 2 AND x->'pages'->0->>'texte' = 'mayer') THEN
    RAISE EXCEPTION '(a) texte d''organisation de Mayer absent : %', v_res;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) x WHERE x::text LIKE '%autre%' OR x::text LIKE '%secret%') THEN
    RAISE EXCEPTION '(a) texte d''une autre organisation rendu : %', v_res;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) x WHERE x ? 'id' AND x ? 'methode' AND x ? 'qualite' AND x ? 'erreur' AND x ? 'termine_at') THEN
    RAISE EXCEPTION '(a) colonnes attendues absentes : %', v_res;
  END IF;

  -- (b) vue depuis l'autre org : ses deux lignes, jamais celle de Mayer
  v_res := public.document_textes_lire(ARRAY['sha256:assert-org', 'sha256:assert-autre-seule'], v_autre);
  IF jsonb_array_length(v_res) <> 2 OR v_res::text LIKE '%mayer%' THEN RAISE EXCEPTION '(b) lecture de l''autre org : %', v_res; END IF;

  -- (c) empreinte inconnue → tableau vide ; liste vide → tableau vide
  IF public.document_textes_lire(ARRAY['etag:inconnue'], v_mayer) <> '[]'::jsonb THEN RAISE EXCEPTION '(c) empreinte inconnue'; END IF;
  IF public.document_textes_lire(ARRAY[]::text[], v_mayer) <> '[]'::jsonb THEN RAISE EXCEPTION '(c) liste vide'; END IF;

  -- (d) p_org_id NULL refusé
  BEGIN
    PERFORM public.document_textes_lire(ARRAY['etag:assert-commun'], NULL);
    RAISE EXCEPTION '(d) org NULL accepté';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg <> 'parametres_invalides' THEN RAISE EXCEPTION '(d) message inattendu : %', v_msg; END IF;
  END;

  -- (e) aucun bail posé par la lecture
  IF EXISTS (SELECT 1 FROM majordhome.document_textes t WHERE t.empreinte LIKE '%assert-%' AND (t.bail_jusqu_a IS NOT NULL OR t.bail_jeton IS NOT NULL)) THEN
    RAISE EXCEPTION '(e) la lecture a posé un bail';
  END IF;

  -- (f) droits : ni anon ni authenticated ni PUBLIC ; service_role oui
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(f) anon exécute %', f; END IF;
  IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(f) authenticated exécute %', f; END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(f) service_role n''exécute pas %', f; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
             WHERE p.oid = f::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION '(f) PUBLIC exécute %', f;
  END IF;
  IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = f::regprocedure) IS NOT TRUE THEN RAISE EXCEPTION '(f) pas SECURITY DEFINER'; END IF;

  DELETE FROM majordhome.document_textes WHERE empreinte LIKE '%assert-%';
  RAISE NOTICE 'assert-document-textes-lire : OK (a)-(f)';
END;
$$;

-- ia_solde (même migration) : la seule définition du solde ; ia_credit_reserver la lit. Cas (a)(b)(e) d'assert-socle-ia :
-- ia_solde rend le solde que voit la réservation. Privilèges : service_role seul.
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_debut_mois timestamptz := date_trunc('month', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris';
  v_tech uuid; v_autre uuid; v_etranger uuid;
  v_res jsonb; v_msg text;
  f text := 'public.ia_solde(uuid, integer)';
BEGIN
  SELECT om.user_id INTO v_tech FROM core.organization_members om WHERE om.org_id = v_mayer AND om.status = 'active' LIMIT 1;
  SELECT om.org_id, om.user_id INTO v_autre, v_etranger FROM core.organization_members om
   WHERE om.org_id <> v_mayer AND om.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members m2 WHERE m2.user_id = om.user_id AND m2.org_id = v_mayer)
   LIMIT 1;
  IF v_tech IS NULL OR v_etranger IS NULL THEN RAISE EXCEPTION 'fixture : membres manquants'; END IF;
  DELETE FROM majordhome.ia_usages WHERE org_id IN (v_mayer, v_autre);

  -- (a) vide : solde = dotation ; après une réserve de 250 sur 300, ia_solde = 50 = solde rendu par la réservation
  IF public.ia_solde(v_mayer, 300) <> 300 THEN RAISE EXCEPTION 'ia_solde (a) vide : %', public.ia_solde(v_mayer, 300); END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 250, 300, '{}'::jsonb);
  IF (v_res->>'solde')::int IS DISTINCT FROM 50 OR public.ia_solde(v_mayer, 300) <> 50 THEN
    RAISE EXCEPTION 'ia_solde (a) : réservation % / ia_solde %', v_res, public.ia_solde(v_mayer, 300);
  END IF;
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 100, 300, '{}'::jsonb);
  IF (v_res->>'ok')::boolean IS NOT FALSE OR (v_res->>'solde')::int IS DISTINCT FROM public.ia_solde(v_mayer, 300) THEN
    RAISE EXCEPTION 'ia_solde (a) refus : % / %', v_res, public.ia_solde(v_mayer, 300);
  END IF;

  -- (b) réservation de 16 min : ne compte plus ; de 14 min : compte
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, created_at)
  VALUES (v_mayer, v_tech, 'essai', 'reservee', 250, now() - interval '16 minutes');
  IF public.ia_solde(v_mayer, 300) <> 300 THEN RAISE EXCEPTION 'ia_solde (b) 16 min compte encore'; END IF;
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, created_at)
  VALUES (v_mayer, v_tech, 'essai', 'reservee', 250, now() - interval '14 minutes');
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 100, 300, '{}'::jsonb);
  IF public.ia_solde(v_mayer, 300) <> 50 OR (v_res->>'solde')::int IS DISTINCT FROM 50 THEN RAISE EXCEPTION 'ia_solde (b) 14 min : %', v_res; END IF;

  -- (e) ligne réglée le mois précédent : ne compte pas ; du mois courant : compte ; sans regle_at : created_at fait foi
  DELETE FROM majordhome.ia_usages WHERE org_id = v_mayer;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, credits_reels, created_at, regle_at)
  VALUES (v_mayer, v_tech, 'essai', 'reglee', 300, 300, v_debut_mois - interval '2 hours', v_debut_mois - interval '1 minute');
  IF public.ia_solde(v_mayer, 300) <> 300 THEN RAISE EXCEPTION 'ia_solde (e) mois précédent compte'; END IF;
  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, credits_reels, created_at, regle_at)
  VALUES (v_mayer, v_tech, 'essai', 'reglee', 100, 100, v_debut_mois, v_debut_mois + interval '1 minute'),
         (v_mayer, v_tech, 'essai', 'reglee', 20, 20, v_debut_mois + interval '1 minute', NULL);
  v_res := public.ia_credit_reserver(v_mayer, v_tech, 'essai', 250, 300, '{}'::jsonb);
  IF public.ia_solde(v_mayer, 300) <> 180 OR (v_res->>'solde')::int IS DISTINCT FROM 180 THEN
    RAISE EXCEPTION 'ia_solde (e) mois courant : % / %', v_res, public.ia_solde(v_mayer, 300);
  END IF;
  IF public.ia_solde(v_autre, 300) <> 300 THEN RAISE EXCEPTION 'ia_solde (e) une org voit le solde d''une autre'; END IF;
  IF public.ia_solde(v_mayer, 100) <> -20 THEN RAISE EXCEPTION 'ia_solde : solde négatif non rendu tel quel'; END IF;

  -- gardes et privilèges
  BEGIN
    PERFORM public.ia_solde(NULL, 300);
    RAISE EXCEPTION 'ia_solde : org NULL acceptée';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg <> 'parametres_invalides' THEN RAISE EXCEPTION 'ia_solde : message %', v_msg; END IF;
  END;
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'ia_solde exécutable par anon ou authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION 'ia_solde non exécutable par service_role'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
             WHERE p.oid = f::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'PUBLIC exécute ia_solde';
  END IF;
  f := 'public.ia_credit_reserver(uuid, uuid, text, integer, integer, jsonb)';
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
     OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'privilèges de ia_credit_reserver changés par la recréation';
  END IF;
  IF (SELECT pg_get_functiondef(f::regprocedure) LIKE '%ia_solde(%') IS NOT TRUE THEN RAISE EXCEPTION 'ia_credit_reserver ne lit pas ia_solde'; END IF;

  DELETE FROM majordhome.ia_usages WHERE org_id IN (v_mayer, v_autre);
  RAISE NOTICE 'assert-document-textes-lire : ia_solde OK (a)(b)(e), privilèges';
END;
$$;
