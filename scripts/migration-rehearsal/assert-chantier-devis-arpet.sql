-- assert-chantier-devis-arpet.sql — vérifie 20270105_1 (chantier_quote_stats compte le devis Arpet accepté).
-- Autonome : crée ses leads, chantiers et devis. Tout est annulé à la fin.
BEGIN;
DO $$
DECLARE
  v_org  uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_l1   uuid := '77777777-7777-7777-7777-000000000001'; -- devis Arpet seulement
  v_l2   uuid := '77777777-7777-7777-7777-000000000002'; -- devis Arpet ET devis Pennylane
  v_l3   uuid := '77777777-7777-7777-7777-000000000003'; -- deux chantiers
  v_c1   uuid := '77777777-7777-7777-7777-000000000011';
  v_c2   uuid; -- créé par le trigger du devis Pennylane
  v_c3a  uuid := '77777777-7777-7777-7777-000000000031';
  v_c3b  uuid := '77777777-7777-7777-7777-000000000032';
  v_q    uuid;
  r record;
  v_cols text[];
BEGIN
  SELECT array_agg(column_name || ':' || data_type ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'chantier_quote_stats';
  IF v_cols <> ARRAY['chantier_id:uuid','org_id:uuid','quotes_count:bigint','validated_count:bigint','invoiced_count:bigint','pending_count:bigint','validated_sum:numeric'] THEN
    RAISE EXCEPTION 'colonnes de chantier_quote_stats changées : %', v_cols;
  END IF;
  IF (SELECT reloptions::text FROM pg_class WHERE oid = 'majordhome.chantier_quote_stats'::regclass) NOT LIKE '%security_invoker=true%' THEN
    RAISE EXCEPTION 'chantier_quote_stats sans security_invoker';
  END IF;
  IF has_table_privilege('anon', 'majordhome.chantier_quote_stats', 'SELECT') THEN RAISE EXCEPTION 'chantier_quote_stats ouverte à anon'; END IF;
  IF NOT (has_table_privilege('authenticated', 'majordhome.chantier_quote_stats', 'SELECT') AND has_table_privilege('service_role', 'majordhome.chantier_quote_stats', 'SELECT')) THEN
    RAISE EXCEPTION 'chantier_quote_stats illisible par authenticated ou service_role';
  END IF;

  INSERT INTO majordhome.leads (id, org_id, first_name, last_name, is_deleted)
  VALUES (v_l1, v_org, 'TEST', 'ARPET', false), (v_l2, v_org, 'TEST', 'DOUBLE', false), (v_l3, v_org, 'TEST', 'DEUXCHANTIERS', false);
  INSERT INTO majordhome.chantiers (id, org_id, lead_id, chantier_status, won_date, created_at)
  VALUES (v_c1, v_org, v_l1, 'gagne', CURRENT_DATE, now()),
         (v_c3a, v_org, v_l3, 'gagne', CURRENT_DATE, now() - interval '1 day'), (v_c3b, v_org, v_l3, 'gagne', CURRENT_DATE, now());

  -- brouillon, envoyé, refusé et devis de SAV ne comptent pas
  INSERT INTO majordhome.quotes (org_id, quote_number, lead_id, status, total_ht) VALUES
    (v_org, 'TEST-ARP-1', v_l1, 'brouillon', 5352.57), (v_org, 'TEST-ARP-2', v_l1, 'envoye', 10), (v_org, 'TEST-ARP-3', v_l1, 'refuse', 20);
  IF EXISTS (SELECT 1 FROM majordhome.chantier_quote_stats WHERE chantier_id = v_c1) THEN RAISE EXCEPTION 'un devis non accepté compte'; END IF;

  -- accepté : compté validé, avec son montant, jusque dans la vue du kanban
  UPDATE majordhome.quotes SET status = 'accepte', accepted_at = now() WHERE quote_number = 'TEST-ARP-1' RETURNING id INTO v_q;
  SELECT quotes_count, validated_quotes_count, linked_quotes_amount_ht, is_invoiced INTO r FROM public.majordhome_chantiers WHERE id = v_c1;
  IF r.quotes_count <> 1 OR r.validated_quotes_count <> 1 OR r.linked_quotes_amount_ht <> 5352.57 OR r.is_invoiced THEN
    RAISE EXCEPTION 'devis Arpet accepté mal compté : %', r;
  END IF;

  -- deux devis acceptés s'additionnent ; en retirer un le retire du chantier
  UPDATE majordhome.quotes SET status = 'accepte' WHERE quote_number = 'TEST-ARP-2';
  SELECT validated_count, validated_sum INTO r FROM majordhome.chantier_quote_stats WHERE chantier_id = v_c1;
  IF r.validated_count <> 2 OR r.validated_sum <> 5362.57 THEN RAISE EXCEPTION 'deux devis acceptés : %', r; END IF;
  UPDATE majordhome.quotes SET status = 'envoye', accepted_at = NULL WHERE quote_number = 'TEST-ARP-2';
  SELECT validated_count INTO r FROM majordhome.chantier_quote_stats WHERE chantier_id = v_c1;
  IF r.validated_count <> 1 THEN RAISE EXCEPTION 'devis retiré encore compté'; END IF;

  -- même lead, devis Pennylane rattaché : Pennylane seul compte (pas de double)
  INSERT INTO majordhome.quotes (org_id, quote_number, lead_id, status, total_ht) VALUES (v_org, 'TEST-ARP-4', v_l2, 'accepte', 1000);
  INSERT INTO majordhome.lead_pennylane_quotes (org_id, lead_id, pennylane_quote_id, quote_status, quote_amount_ht) VALUES (v_org, v_l2, 999000111, 'accepted', 1000);
  SELECT id INTO v_c2 FROM majordhome.chantiers WHERE lead_id = v_l2;
  SELECT quotes_count, validated_sum INTO r FROM majordhome.chantier_quote_stats WHERE chantier_id = v_c2;
  IF r.quotes_count <> 1 OR r.validated_sum <> 1000 THEN RAISE EXCEPTION 'double compte Arpet + Pennylane : %', r; END IF;

  -- deux chantiers sur le lead : le devis va au premier seulement
  INSERT INTO majordhome.quotes (org_id, quote_number, lead_id, status, total_ht) VALUES (v_org, 'TEST-ARP-5', v_l3, 'accepte', 700);
  IF (SELECT array_agg(chantier_id) FROM majordhome.chantier_quote_stats WHERE chantier_id IN (v_c3a, v_c3b)) <> ARRAY[v_c3a] THEN
    RAISE EXCEPTION 'devis compté sur le mauvais chantier, ou sur les deux';
  END IF;

  RAISE NOTICE 'assert-chantier-devis-arpet : OK';
END $$;
ROLLBACK;
