-- assert-devis-raison-sociale.sql : vérifie 20270107_1. Fabrique ses lignes, tout est annulé à la fin.
BEGIN;
DO $$
DECLARE
  v_org uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_proj uuid; v_sci uuid; v_part uuid; v_lead uuid; v_quote uuid; v_cols text[]; r record;
BEGIN
  SELECT array_agg(column_name::text ORDER BY ordinal_position) INTO v_cols
  FROM (SELECT column_name, ordinal_position FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'majordhome_quotes' ORDER BY ordinal_position DESC LIMIT 3) x;
  IF v_cols <> ARRAY['commentaire', 'intervention_id', 'client_company_name'] THEN RAISE EXCEPTION 'fin de liste %', v_cols; END IF;
  IF (SELECT reloptions::text FROM pg_class WHERE oid = 'public.majordhome_quotes'::regclass) NOT LIKE '%security_invoker=true%' THEN
    RAISE EXCEPTION 'security_invoker perdu';
  END IF;
  IF has_table_privilege('anon', 'public.majordhome_quotes', 'SELECT') THEN RAISE EXCEPTION 'vue ouverte à anon'; END IF;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_quotes', 'SELECT') THEN RAISE EXCEPTION 'vue fermée à authenticated'; END IF;

  INSERT INTO core.projects (org_id, name, status) VALUES (v_org, 'TEST SOCIETE 1', 'active') RETURNING id INTO v_proj;
  INSERT INTO majordhome.clients (org_id, project_id, display_name, first_name, last_name, company_name, client_category, address, city)
    VALUES (v_org, v_proj, 'SCI TEST', 'ANNE', 'BERTRAND', 'SCI TEST', 'entreprise', '5 rue du Test', 'Teulat') RETURNING id INTO v_sci;
  INSERT INTO core.projects (org_id, name, status) VALUES (v_org, 'TEST SOCIETE 2', 'active') RETURNING id INTO v_proj;
  INSERT INTO majordhome.clients (org_id, project_id, display_name, first_name, last_name, company_name, client_category)
    VALUES (v_org, v_proj, 'BERTRAND ANNE', 'ANNE', 'BERTRAND', 'BERTRAND', 'particulier') RETURNING id INTO v_part;

  -- 1. devis d'un lead sans fiche, société saisie sur le lead
  INSERT INTO majordhome.leads (org_id, first_name, last_name, company_name, address, city)
    VALUES (v_org, 'ANNE', 'BERTRAND', ' SCI TEST ', '5 rue du Test', 'Teulat') RETURNING id INTO v_lead;
  INSERT INTO majordhome.quotes (org_id, quote_number, lead_id) VALUES (v_org, 'TEST-SOCIETE', v_lead) RETURNING id INTO v_quote;
  SELECT * INTO r FROM public.majordhome_quotes WHERE id = v_quote;
  IF (r.client_display_name, r.client_company_name, r.client_first_name, r.client_last_name, r.client_address)
     IS DISTINCT FROM ('SCI TEST', 'SCI TEST', 'ANNE', 'BERTRAND', '5 rue du Test') THEN RAISE EXCEPTION 'cas 1 : %', r; END IF;

  -- 2. lead relié à la fiche de la société, devis sans client_id (cas du devis DEV-2026-0115)
  UPDATE majordhome.leads SET client_id = v_sci, company_name = NULL WHERE id = v_lead;
  SELECT * INTO r FROM public.majordhome_quotes WHERE id = v_quote;
  IF (r.client_id IS NULL AND r.client_display_name = 'SCI TEST' AND r.client_address = '5 rue du Test') IS NOT TRUE THEN RAISE EXCEPTION 'cas 2 : %', r; END IF;

  -- 3. devis relié à la fiche, sans lead (devis SAV)
  UPDATE majordhome.quotes SET client_id = v_sci, lead_id = NULL WHERE id = v_quote;
  SELECT * INTO r FROM public.majordhome_quotes WHERE id = v_quote;
  IF (r.client_display_name = 'SCI TEST' AND r.client_last_name = 'BERTRAND') IS NOT TRUE THEN RAISE EXCEPTION 'cas 3 : %', r; END IF;

  -- 4. fiche de particulier : le champ société ne compte pas, même rempli sur le lead
  UPDATE majordhome.leads SET client_id = v_part, company_name = 'BERTRAND' WHERE id = v_lead;
  UPDATE majordhome.quotes SET client_id = NULL, lead_id = v_lead WHERE id = v_quote;
  SELECT * INTO r FROM public.majordhome_quotes WHERE id = v_quote;
  IF (r.client_company_name IS NULL AND r.client_display_name = 'ANNE BERTRAND') IS NOT TRUE THEN RAISE EXCEPTION 'cas 4 : %', r; END IF;

  -- 5. ni lead ni client : une seule ligne, nom vide comme avant
  UPDATE majordhome.quotes SET lead_id = NULL WHERE id = v_quote;
  IF (SELECT count(*) FROM public.majordhome_quotes WHERE id = v_quote AND client_display_name = '' AND client_company_name IS NULL) <> 1 THEN
    RAISE EXCEPTION 'cas 5';
  END IF;
  RAISE NOTICE 'assert-devis-raison-sociale : OK';
END $$;
ROLLBACK;
