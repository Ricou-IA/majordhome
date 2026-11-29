-- assert-document-texte-liberer.sql — vérifie 20261130_5_document_texte_liberer.sql (à rejouer après 20261130_2).
-- Après un lot écrit en en_cours puis le bail rendu, la préparation suivante reprend tout de suite (« pris », et non
-- « occupe ») ; mauvais jeton, texte terminé ou bail expiré : rien n'est fait (faux) ; service_role seul.
DO $$
DECLARE
  v_res jsonb;
  v_doc uuid;
  v_j1 uuid;
  v_j2 uuid;
  f text := 'public.document_texte_liberer(uuid, uuid)';
BEGIN
  -- (a) prendre, écrire un lot en en_cours : sans libération, la reprise est « occupe » (le défaut R301)
  v_res := public.document_texte_prendre('assert-liberer-1', 'commun', NULL);
  IF v_res->>'etat' <> 'pris' THEN RAISE EXCEPTION '(a) pris attendu : %', v_res; END IF;
  v_doc := (v_res->>'id')::uuid; v_j1 := (v_res->>'jeton')::uuid;
  PERFORM public.document_texte_avancer(v_doc, '[{"page":1,"texte":"un"}]'::jsonb, 'texte', NULL, 3, 'en_cours', NULL, v_j1);
  v_res := public.document_texte_prendre('assert-liberer-1', 'commun', NULL);
  IF v_res->>'etat' <> 'occupe' THEN RAISE EXCEPTION '(a) occupe attendu avant libération : %', v_res; END IF;

  -- (b) mauvais jeton : faux, bail intact
  IF public.document_texte_liberer(v_doc, gen_random_uuid()) THEN RAISE EXCEPTION '(b) mauvais jeton accepté'; END IF;
  IF (SELECT bail_jeton FROM majordhome.document_textes WHERE id = v_doc) IS DISTINCT FROM v_j1 THEN
    RAISE EXCEPTION '(b) bail modifié par un mauvais jeton';
  END IF;

  -- (c) bon jeton : vrai, puis la reprise est « pris » avec les pages déjà faites, nouveau jeton
  IF public.document_texte_liberer(v_doc, v_j1) IS NOT TRUE THEN RAISE EXCEPTION '(c) libération refusée au porteur'; END IF;
  v_res := public.document_texte_prendre('assert-liberer-1', 'commun', NULL);
  IF v_res->>'etat' <> 'pris' OR (v_res->>'pages_faites')::int <> 1 THEN RAISE EXCEPTION '(c) reprise attendue : %', v_res; END IF;
  v_j2 := (v_res->>'jeton')::uuid;
  IF v_j2 = v_j1 THEN RAISE EXCEPTION '(c) jeton non renouvelé'; END IF;

  -- (d) l'ancien jeton ne libère plus rien ; texte terminé : faux
  IF public.document_texte_liberer(v_doc, v_j1) THEN RAISE EXCEPTION '(d) ancien jeton accepté'; END IF;
  PERFORM public.document_texte_avancer(v_doc, '[{"page":2,"texte":"deux"}]'::jsonb, NULL, NULL, NULL, 'pret', NULL, v_j2);
  IF public.document_texte_liberer(v_doc, v_j2) THEN RAISE EXCEPTION '(d) texte pret libéré'; END IF;
  IF (SELECT statut FROM majordhome.document_textes WHERE id = v_doc) <> 'pret' THEN RAISE EXCEPTION '(d) statut changé'; END IF;

  -- (e) arguments NULL : faux, pas d'erreur
  IF public.document_texte_liberer(NULL, NULL) THEN RAISE EXCEPTION '(e) NULL accepté'; END IF;

  -- (f) droits
  IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
    RAISE EXCEPTION '(f) % ouverte à anon ou authenticated', f;
  END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION '(f) % fermée à service_role', f; END IF;

  DELETE FROM majordhome.document_textes WHERE empreinte = 'assert-liberer-1';
  RAISE NOTICE 'assert-document-texte-liberer : OK';
END $$;
