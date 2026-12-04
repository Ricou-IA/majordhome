-- assert-devis-lecture-unique.sql — vérifie 20261206_1_devis_lecture_unique.sql.
-- Spec : docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md
-- (a) droits : anon / authenticated sans EXECUTE sur les RPC d'écriture, vues sans anon, security_invoker, RLS ;
-- (b) lecture : org_admin Mayer voit les lignes Pennylane de Mayer, membre Cimaj rien de Mayer, technicien Mayer
--     aucune ligne Pennylane (devis.view refusé par défaut) ;
-- (c) remplacement atomique, devis inconnu refusé ; (d) anti-doublon par quotes.pennylane_quote_id OU pennylane_sync ;
-- (e) statut commun ; (f) échec noté sans toucher aux lignes, pas de nouvel essai dans l'heure ;
-- (g) entreprise sans Pennylane ; (h) chapitre. Fixture nettoyée (tout est dans un bloc annulé par l'exception finale).
DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_cimaj uuid := '62cd2073-96e0-4300-adae-4c1bb8934546';
  v_admin uuid; v_tech uuid; v_cimaj_user uuid;
  v_client uuid := gen_random_uuid();
  v_natif_lie uuid; v_natif_sync uuid; v_natif_brouillon uuid; v_natif_cimaj uuid;
  v_n int; v_t text; v_b boolean; v_err text;
  -- devis Pennylane d'essai : 990000001 lignes, 990000002 lié par la colonne, 990000003 lié par pennylane_sync,
  -- 990000004 sans lignes relevées, 990000005 inconnu (pas dans le miroir)
  r jsonb;
BEGIN
  -- ── (a) Structure et droits ─────────────────────────────────────────────────────────────────────────────
  IF to_regclass('majordhome.pennylane_quote_lines') IS NULL THEN RAISE EXCEPTION 'table majordhome.pennylane_quote_lines absente'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.pennylane_quote_lines'::regclass) THEN
    RAISE EXCEPTION 'RLS inactive sur pennylane_quote_lines';
  END IF;
  IF has_table_privilege('authenticated', 'majordhome.pennylane_quote_lines', 'INSERT')
     OR has_table_privilege('authenticated', 'majordhome.pennylane_quote_lines', 'UPDATE')
     OR has_table_privilege('authenticated', 'majordhome.pennylane_quote_lines', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated peut écrire dans pennylane_quote_lines';
  END IF;
  IF NOT has_table_privilege('service_role', 'majordhome.pennylane_quote_lines', 'SELECT') THEN
    RAISE EXCEPTION 'service_role sans SELECT sur pennylane_quote_lines';
  END IF;
  FOREACH v_t IN ARRAY ARRAY['public.majordhome_quotes_all', 'public.majordhome_quote_lines_all'] LOOP
    IF to_regclass(v_t) IS NULL THEN RAISE EXCEPTION 'vue % absente', v_t; END IF;
    IF has_table_privilege('anon', v_t, 'SELECT') THEN RAISE EXCEPTION 'anon lit %', v_t; END IF;
    IF NOT has_table_privilege('authenticated', v_t, 'SELECT') OR NOT has_table_privilege('service_role', v_t, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated / service_role sans SELECT sur %', v_t;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = v_t::regclass AND 'security_invoker=true' = ANY(coalesce(reloptions, '{}'))) THEN
      RAISE EXCEPTION '% n''est pas security_invoker', v_t;
    END IF;
  END LOOP;
  FOREACH v_t IN ARRAY ARRAY['public.pennylane_quote_lines_replace(uuid,jsonb)',
                             'public.pennylane_quote_lines_mark_error(uuid,bigint,text)',
                             'public.pennylane_quotes_lines_due(uuid,integer)'] LOOP
    IF has_function_privilege('anon', v_t, 'EXECUTE') OR has_function_privilege('authenticated', v_t, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon ou authenticated peut exécuter %', v_t;
    END IF;
    IF NOT has_function_privilege('service_role', v_t, 'EXECUTE') THEN RAISE EXCEPTION 'service_role sans EXECUTE sur %', v_t; END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_t::regprocedure) THEN RAISE EXCEPTION '% doit être SECURITY DEFINER', v_t; END IF;
  END LOOP;

  -- Les policies de ces trois tables ne sont pas photographiées (snapshot.mjs) : on recrée celles de la production
  -- (lecture par membre de l'organisation, relevées le 2026-12-04), sinon le banc les lit sans RLS.
  ALTER TABLE majordhome.pennylane_quotes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE majordhome.pennylane_sync ENABLE ROW LEVEL SECURITY;
  ALTER TABLE majordhome.lead_pennylane_quotes ENABLE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'pennylane_quotes' AND policyname = 'plq_select') THEN
    CREATE POLICY plq_select ON majordhome.pennylane_quotes FOR SELECT
      USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'pennylane_sync' AND policyname = 'pennylane_sync_select') THEN
    CREATE POLICY pennylane_sync_select ON majordhome.pennylane_sync FOR SELECT
      USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'lead_pennylane_quotes' AND policyname = 'lead_pennylane_quotes_org_members') THEN
    CREATE POLICY lead_pennylane_quotes_org_members ON majordhome.lead_pennylane_quotes FOR ALL
      USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid()));
  END IF;

  -- ── Fixture ────────────────────────────────────────────────────────────────────────────────────────────
  SELECT om.user_id INTO v_admin FROM core.organization_members om
  WHERE om.org_id = v_mayer AND om.role = 'org_admin' LIMIT 1;
  SELECT om.user_id INTO v_tech FROM core.organization_members om LEFT JOIN core.profiles p ON p.id = om.user_id
  WHERE om.org_id = v_mayer AND om.role NOT IN ('org_admin', 'team_leader')
    AND coalesce(p.app_role, '') NOT IN ('org_admin', 'team_leader') AND lower(coalesce(p.business_role, '')) <> 'commercial'
    AND NOT EXISTS (SELECT 1 FROM majordhome.member_org_roles m WHERE m.user_id = om.user_id AND m.org_id = om.org_id)
  LIMIT 1;
  SELECT om.user_id INTO v_cimaj_user FROM core.organization_members om
  WHERE om.org_id = v_cimaj AND NOT EXISTS (SELECT 1 FROM core.organization_members o2 WHERE o2.user_id = om.user_id AND o2.org_id = v_mayer)
  LIMIT 1;
  IF v_admin IS NULL OR v_tech IS NULL OR v_cimaj_user IS NULL THEN
    RAISE EXCEPTION 'fixture : admin Mayer=% technicien Mayer=% membre Cimaj=%', v_admin, v_tech, v_cimaj_user;
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.role_permissions WHERE org_id = v_mayer AND resource = 'devis') THEN
    RAISE EXCEPTION 'fixture : surcharge Mayer sur devis — le verdict du technicien n''est plus le défaut';
  END IF;

  INSERT INTO majordhome.pennylane_quotes (org_id, pennylane_quote_id, quote_number, status, quote_date, amount_ht, amount_ttc,
         customer_id, pdf_invoice_subject, pl_updated_at)
  VALUES (v_mayer, 990000001, 'D-TEST-1', 'pending', current_date, 200, 240, 880000001, 'Clim Hitachi', '2026-12-02T10:00:00Z'),
         (v_mayer, 990000002, 'D-TEST-2', 'accepted', current_date, 100, 120, 880000001, 'Natif lié', now()),
         (v_mayer, 990000003, 'D-TEST-3', 'pending', current_date, 100, 120, 880000001, 'Natif lié par sync', now()),
         (v_mayer, 990000004, 'D-TEST-4', 'denied', current_date, 50, 60, 880000002, 'Pas encore relevé', now()),
         (v_mayer, 990000006, 'D-TEST-6', 'pending', current_date, 70, 84, 880000002, 'Lien sync orphelin', now());
  -- devis Majord'home supprimé après envoi : sa ligne pennylane_sync reste (pas de clé étrangère)
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id, sync_status)
  VALUES (v_mayer, 'quote', gen_random_uuid(), 990000006, 'synced');
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id, sync_status)
  VALUES (v_mayer, 'client', v_client, 880000001, 'synced');

  INSERT INTO majordhome.quotes (org_id, quote_number, status, subject, total_ht, total_ttc, pennylane_quote_id, sent_at)
  VALUES (v_mayer, 'TEST-N1', 'envoye', 'Natif envoyé', 100, 120, '990000002', '2026-12-04T23:30:00Z') RETURNING id INTO v_natif_lie;
  INSERT INTO majordhome.quotes (org_id, quote_number, status, subject, total_ht, total_ttc)
  VALUES (v_mayer, 'TEST-N2', 'envoye', 'Natif lié seulement par sync', 100, 120) RETURNING id INTO v_natif_sync;
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id, sync_status)
  VALUES (v_mayer, 'quote', v_natif_sync, 990000003, 'synced');
  INSERT INTO majordhome.quotes (org_id, quote_number, status, subject, total_ht, total_ttc)
  VALUES (v_mayer, 'TEST-N3', 'brouillon', 'Brouillon', 10, 12) RETURNING id INTO v_natif_brouillon;
  INSERT INTO majordhome.quote_lines (quote_id, sort_order, line_type, designation, quantity, unit_price_ht, tva_rate, total_ht)
  VALUES (v_natif_brouillon, 0, 'section_title', 'FUMISTERIE', 1, 0, 0, 0),
         (v_natif_brouillon, 1, 'product', 'Conduit inox', 1, 10, 20, 10);
  INSERT INTO majordhome.quotes (org_id, quote_number, status, subject, total_ht, total_ttc)
  VALUES (v_cimaj, 'TEST-N4', 'brouillon', 'Devis Cimaj', 10, 12) RETURNING id INTO v_natif_cimaj;

  -- ── (c) Remplacement ───────────────────────────────────────────────────────────────────────────────────
  BEGIN
    PERFORM public.pennylane_quote_lines_replace(v_mayer, jsonb_build_array(jsonb_build_object(
      'pennylane_quote_id', 990000005, 'pl_updated_at', now(), 'lignes', '[]'::jsonb)));
    RAISE EXCEPTION 'devis inconnu accepté';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err NOT LIKE '%devis_inconnu%' THEN RAISE EXCEPTION 'devis inconnu : erreur inattendue %', v_err; END IF;
  END;
  -- un devis d'une autre organisation est aussi inconnu
  BEGIN
    PERFORM public.pennylane_quote_lines_replace(v_cimaj, jsonb_build_array(jsonb_build_object(
      'pennylane_quote_id', 990000001, 'pl_updated_at', now(), 'lignes', '[]'::jsonb)));
    RAISE EXCEPTION 'devis d''une autre organisation accepté';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err NOT LIKE '%devis_inconnu%' THEN RAISE EXCEPTION 'cross-org : erreur inattendue %', v_err; END IF;
  END;

  r := jsonb_build_array(jsonb_build_object('pennylane_quote_id', 990000001, 'pl_updated_at', '2026-12-01T10:00:00Z', 'lignes', jsonb_build_array(
    jsonb_build_object('pennylane_line_id', 1, 'line_type', 'product', 'sort_order', 0, 'designation', 'Sans section', 'total_ht', 20),
    jsonb_build_object('pennylane_line_id', 500, 'line_type', 'section_title', 'sort_order', 1, 'section_rank', 0, 'designation', 'CLIMATISATION'),
    jsonb_build_object('pennylane_line_id', 2, 'line_type', 'product', 'sort_order', 2, 'section_rank', 0, 'designation', 'Unité Hitachi',
                       'quantity', 1, 'unit_price_ht', 180, 'discount_type', 'relative', 'discount_value', 10, 'vat_code', 'FR_55',
                       'tva_rate', 5.5, 'total_ht', 180, 'total_tva', 9.9, 'total_ttc', 189.9, 'pennylane_product_id', 42))));
  v_n := public.pennylane_quote_lines_replace(v_mayer, r);
  IF v_n <> 1 THEN RAISE EXCEPTION 'replace : % devis écrits, 1 attendu', v_n; END IF;
  SELECT count(*) INTO v_n FROM majordhome.pennylane_quote_lines WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF v_n <> 3 THEN RAISE EXCEPTION 'replace : % lignes, 3 attendues', v_n; END IF;
  -- rejoué avec 2 lignes : il en reste 2
  r := jsonb_build_array(jsonb_build_object('pennylane_quote_id', 990000001, 'pl_updated_at', '2026-12-02T10:00:00Z', 'lignes', jsonb_build_array(
    jsonb_build_object('pennylane_line_id', 500, 'line_type', 'section_title', 'sort_order', 0, 'section_rank', 0, 'designation', 'CLIMATISATION'),
    jsonb_build_object('pennylane_line_id', 2, 'line_type', 'product', 'sort_order', 1, 'section_rank', 0, 'designation', 'Unité Hitachi',
                       'quantity', 1, 'unit_price_ht', 200, 'discount_type', 'relative', 'discount_value', 0, 'vat_code', 'FR_55',
                       'tva_rate', 5.5, 'total_ht', 200, 'total_tva', 11, 'total_ttc', 211))));
  PERFORM public.pennylane_quote_lines_replace(v_mayer, r);
  SELECT count(*) INTO v_n FROM majordhome.pennylane_quote_lines WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF v_n <> 2 THEN RAISE EXCEPTION 'replace rejoué : % lignes, 2 attendues', v_n; END IF;
  IF (SELECT lines_synced_at IS NULL OR lines_pl_updated_at <> '2026-12-02T10:00:00Z'::timestamptz OR lines_error IS NOT NULL
      FROM majordhome.pennylane_quotes WHERE org_id = v_mayer AND pennylane_quote_id = 990000001) THEN
    RAISE EXCEPTION 'replace : état du relevé non posé';
  END IF;

  -- ── (d) Anti-doublon et file du relevé ─────────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all
  WHERE origine = 'pennylane' AND pennylane_quote_id IN (990000002, 990000003);
  IF v_n <> 0 THEN RAISE EXCEPTION 'anti-doublon : % copie(s) Pennylane de devis natifs', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all WHERE quote_id IN (v_natif_lie, v_natif_sync);
  IF v_n <> 2 THEN RAISE EXCEPTION 'anti-doublon : devis natifs liés vus % fois, 2 attendues', v_n; END IF;
  IF (SELECT pennylane_quote_id FROM public.majordhome_quotes_all WHERE quote_id = v_natif_sync) IS DISTINCT FROM 990000003 THEN
    RAISE EXCEPTION 'devis natif lié par pennylane_sync : pennylane_quote_id non repris';
  END IF;
  SELECT count(*) INTO v_n FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id IN (990000002, 990000003);
  IF v_n <> 0 THEN RAISE EXCEPTION 'lines_due rend un devis natif lié'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000004) THEN
    RAISE EXCEPTION 'lines_due ne rend pas un devis jamais relevé';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000001) THEN
    RAISE EXCEPTION 'lines_due rend un devis déjà relevé et inchangé';
  END IF;
  -- devis modifié dans Pennylane depuis le relevé : à relire
  UPDATE majordhome.pennylane_quotes SET pl_updated_at = now() WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF NOT EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000001) THEN
    RAISE EXCEPTION 'lines_due ne rend pas un devis modifié depuis son relevé';
  END IF;
  -- filet : en attente, lignes de plus de 7 jours, date Pennylane inchangée
  UPDATE majordhome.pennylane_quotes SET lines_pl_updated_at = pl_updated_at, lines_synced_at = now() - interval '8 days'
  WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF NOT EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000001) THEN
    RAISE EXCEPTION 'filet : devis en attente relevé il y a 8 jours non rendu';
  END IF;
  UPDATE majordhome.pennylane_quotes SET lines_synced_at = now() WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;

  -- lien pennylane_sync orphelin : le devis Pennylane reste visible et relevable
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_quotes_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000006) THEN
    RAISE EXCEPTION 'lien pennylane_sync orphelin : le devis Pennylane disparaît de la vue';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000006) THEN
    RAISE EXCEPTION 'lien pennylane_sync orphelin : le devis n''est plus relevé';
  END IF;
  -- date d'un devis natif = jour de Paris (23 h 30 UTC le 4 décembre = 5 décembre à Paris)
  IF (SELECT quote_date FROM public.majordhome_quotes_all WHERE quote_id = v_natif_lie) <> date '2026-12-05' THEN
    RAISE EXCEPTION 'date d''un devis natif : pas le jour de Paris';
  END IF;
  -- anti-doublon inlinable (perf des vues) : pas de SET dans la fonction
  IF (SELECT proconfig FROM pg_proc WHERE oid = 'majordhome.devis_natif_lie(uuid,bigint)'::regprocedure) IS NOT NULL THEN
    RAISE EXCEPTION 'devis_natif_lie porte un SET : PostgreSQL ne peut plus l''insérer dans les vues';
  END IF;

  -- ── (e) Statut commun ──────────────────────────────────────────────────────────────────────────────────
  IF (SELECT statut FROM public.majordhome_quotes_all WHERE quote_id = v_natif_lie) <> 'valide' THEN
    RAISE EXCEPTION 'statut : natif « envoyé » accepté dans Pennylane ≠ valide';
  END IF;
  IF (SELECT statut FROM public.majordhome_quotes_all WHERE quote_id = v_natif_brouillon) <> 'brouillon' THEN
    RAISE EXCEPTION 'statut : brouillon natif ≠ brouillon';
  END IF;
  IF (SELECT statut FROM public.majordhome_quotes_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000004) <> 'refuse' THEN
    RAISE EXCEPTION 'statut : devis Pennylane refusé ≠ refuse';
  END IF;
  IF majordhome.devis_statut_commun(NULL, 'scheduled') <> 'autre' THEN RAISE EXCEPTION 'statut inconnu ≠ autre'; END IF;
  IF majordhome.devis_statut_commun('envoye', NULL) <> 'en_attente' THEN RAISE EXCEPTION 'envoye ≠ en_attente'; END IF;

  -- client par pennylane_sync (unique), lignes connues
  IF (SELECT client_id FROM public.majordhome_quotes_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000001) IS DISTINCT FROM v_client THEN
    RAISE EXCEPTION 'client d''un devis Pennylane non résolu par pennylane_sync';
  END IF;
  IF (SELECT lignes_connues FROM public.majordhome_quotes_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000004) IS NOT FALSE THEN
    RAISE EXCEPTION 'devis jamais relevé : lignes_connues doit être faux';
  END IF;

  -- ── (f) Échec noté, lignes intactes ────────────────────────────────────────────────────────────────────
  PERFORM public.pennylane_quote_lines_mark_error(v_mayer, 990000001, 'http_500');
  SELECT count(*) INTO v_n FROM majordhome.pennylane_quote_lines WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF v_n <> 2 THEN RAISE EXCEPTION 'mark_error a touché les lignes (%)', v_n; END IF;
  UPDATE majordhome.pennylane_quotes SET pl_updated_at = now() WHERE org_id = v_mayer AND pennylane_quote_id = 990000001;
  IF EXISTS (SELECT 1 FROM public.pennylane_quotes_lines_due(v_mayer, 100) d WHERE d.pennylane_quote_id = 990000001) THEN
    RAISE EXCEPTION 'un devis en échec est retenté dans l''heure';
  END IF;

  -- ── (h) Chapitre ───────────────────────────────────────────────────────────────────────────────────────
  IF (SELECT chapitre FROM public.majordhome_quote_lines_all WHERE quote_id = v_natif_brouillon AND designation = 'Conduit inox') <> 'FUMISTERIE' THEN
    RAISE EXCEPTION 'chapitre d''une ligne native';
  END IF;
  IF (SELECT chapitre FROM public.majordhome_quote_lines_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000001 AND designation = 'Unité Hitachi') <> 'CLIMATISATION' THEN
    RAISE EXCEPTION 'chapitre d''une ligne Pennylane';
  END IF;
  IF (SELECT tva_rate FROM public.majordhome_quote_lines_all WHERE origine = 'pennylane' AND designation = 'Unité Hitachi') <> 5.5 THEN
    RAISE EXCEPTION 'taux de TVA d''une ligne Pennylane';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'majordhome_quote_lines_all'
             AND column_name IN ('purchase_price_ht', 'supplier_id', 'supplier_product_id')) THEN
    RAISE EXCEPTION 'prix d''achat ou fournisseur exposé dans la vue commune';
  END IF;

  -- ── (b) Lecture selon la personne ──────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.majordhome_quote_lines_all WHERE origine = 'pennylane' AND pennylane_quote_id = 990000001;
  IF v_n <> 2 THEN RAISE EXCEPTION 'admin Mayer : % lignes Pennylane visibles, 2 attendues', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all WHERE quote_id = v_natif_cimaj;
  IF v_n <> 0 THEN RAISE EXCEPTION 'admin Mayer voit un devis de Cimaj'; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all
  WHERE origine = 'pennylane' AND pennylane_quote_id IN (990000002, 990000003);
  IF v_n <> 0 THEN RAISE EXCEPTION 'admin Mayer : anti-doublon en défaut sous authenticated (%)', v_n; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_tech::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.majordhome_quote_lines_all WHERE origine = 'pennylane';
  IF v_n <> 0 THEN RAISE EXCEPTION 'technicien Mayer : % lignes Pennylane visibles, 0 attendue', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all
  WHERE origine = 'pennylane' AND pennylane_quote_id IN (990000002, 990000003);
  IF v_n <> 0 THEN RAISE EXCEPTION 'technicien Mayer : anti-doublon en défaut sous authenticated (%)', v_n; END IF;

  PERFORM set_config('request.jwt.claim.sub', v_cimaj_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_cimaj_user, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION 'membre Cimaj : % devis de Mayer visibles', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.majordhome_quote_lines_all WHERE org_id = v_mayer;
  IF v_n <> 0 THEN RAISE EXCEPTION 'membre Cimaj : % lignes de Mayer visibles', v_n; END IF;
  -- (g) entreprise sans Pennylane : ses devis natifs, lignes connues
  SELECT count(*) INTO v_n FROM public.majordhome_quotes_all WHERE quote_id = v_natif_cimaj AND origine = 'majordhome' AND lignes_connues;
  IF v_n <> 1 THEN RAISE EXCEPTION 'membre Cimaj : son devis natif absent de la vue commune'; END IF;
  RESET ROLE;

  RAISE EXCEPTION 'ASSERT_OK devis lecture unique';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
  IF v_err = 'ASSERT_OK devis lecture unique' THEN
    RAISE NOTICE 'assert-devis-lecture-unique : OK (fixture annulée)';
  ELSE
    RAISE;
  END IF;
END $$;
