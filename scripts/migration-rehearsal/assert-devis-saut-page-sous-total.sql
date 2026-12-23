-- assert-devis-saut-page-sous-total.sql : vérifie 20270104_1. Tout est annulé à la fin.
BEGIN;
DO $$
DECLARE
  v_org uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_quote uuid; v_titre uuid; v_avant text; v_cols text[]; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('page_break_after'), ('subtotal_after')) AS t(c) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'quote_lines'
                     AND column_name = r.c AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false') THEN
      RAISE EXCEPTION 'colonne % absente ou mal définie', r.c;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES ('majordhome_quote_lines'), ('majordhome_quote_lines_write')) AS t(v) LOOP
    SELECT array_agg(column_name::text ORDER BY ordinal_position) INTO v_cols
    FROM (SELECT column_name, ordinal_position FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = r.v ORDER BY ordinal_position DESC LIMIT 3) x;
    IF v_cols <> ARRAY['kit_label','page_break_after','subtotal_after'] THEN RAISE EXCEPTION '% : fin de liste %', r.v, v_cols; END IF;
    IF (SELECT reloptions::text FROM pg_class WHERE oid = ('public.' || r.v)::regclass) NOT LIKE '%security_invoker=true%' THEN
      RAISE EXCEPTION '% a perdu security_invoker', r.v;
    END IF;
    IF has_table_privilege('anon', 'public.' || r.v, 'SELECT') THEN RAISE EXCEPTION '% ouverte à anon', r.v; END IF;
  END LOOP;

  -- aller-retour par la vue d'écriture ; la mise en page ne touche pas l'empreinte d'un devis déjà envoyé
  INSERT INTO majordhome.quotes (org_id, quote_number) VALUES (v_org, 'TEST-MISE-EN-PAGE') RETURNING id INTO v_quote;
  INSERT INTO public.majordhome_quote_lines_write (quote_id, line_type, designation) VALUES (v_quote, 'section_title', 'A') RETURNING id INTO v_titre;
  v_avant := majordhome.quote_accord_empreinte(v_quote);
  UPDATE public.majordhome_quote_lines_write SET page_break_after = true, subtotal_after = true WHERE id = v_titre;
  SELECT page_break_after, subtotal_after INTO r FROM public.majordhome_quote_lines WHERE id = v_titre;
  IF r.page_break_after IS NOT TRUE OR r.subtotal_after IS NOT TRUE THEN RAISE EXCEPTION 'valeurs non relues : %', r; END IF;
  IF majordhome.quote_accord_empreinte(v_quote) <> v_avant THEN RAISE EXCEPTION 'la mise en page change l''empreinte'; END IF;

  -- gel : un devis qui porte la réponse du client ne change plus de mise en page
  BEGIN
    INSERT INTO majordhome.quote_accords (org_id, quote_id, reponse, repondu_at, origine, origine_motif) VALUES (v_org, v_quote, 'refuse', now(), 'bureau', 'telephone');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'fixture accord : %', SQLERRM;
  END;
  BEGIN
    UPDATE public.majordhome_quote_lines_write SET page_break_after = false WHERE id = v_titre;
    RAISE EXCEPTION 'gel_absent';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'assert-devis-saut-page-sous-total : OK';
END $$;
ROLLBACK;
