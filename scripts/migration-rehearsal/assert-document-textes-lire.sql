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
