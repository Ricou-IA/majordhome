-- Adresse d'envoi du PV (20261231_1) : fiche client d'abord, lead en repli.
DO $$
DECLARE
  v_org     uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_client  uuid;
  v_lead    uuid := '77777777-7777-7777-7777-0000000000c2';
  v_ch      uuid := '77777777-7777-7777-7777-0000000000c3';
  cas       record;
  v_lu      text;
BEGIN
  -- Une fiche existante de la copie locale : la base est jetable.
  SELECT id INTO v_client FROM majordhome.clients WHERE org_id = v_org LIMIT 1;
  IF v_client IS NULL THEN RAISE EXCEPTION 'aucune fiche client dans la copie locale'; END IF;
  INSERT INTO majordhome.leads (id, org_id, client_id, last_name, is_deleted) VALUES (v_lead, v_org, v_client, 'TEST PV', false);
  INSERT INTO majordhome.chantiers (id, org_id, lead_id, chantier_status, won_date)
  VALUES (v_ch, v_org, v_lead, 'planification', CURRENT_DATE);

  FOR cas IN SELECT * FROM (VALUES
    ('fiche corrigée',          ' nouvelle@example.test ',              'ancienne@example.test', 'nouvelle@example.test'),
    ('fiche vide',              '',                                     'lead@example.test',     'lead@example.test'),
    ('fiche absente',           NULL,                                   'lead@example.test',     'lead@example.test'),
    ('fiche à plusieurs',       'a@example.test, b@example.test',       'lead@example.test',     'lead@example.test'),
    ('fiche à plusieurs, ;',    'a@example.test;b@example.test',        'lead@example.test',     'lead@example.test'),
    ('lead vide',               'fiche@example.test',                   NULL,                    'fiche@example.test'),
    ('rien',                    NULL,                                   ' ',                     NULL)
  ) t(nom, fiche, lead, attendu) LOOP
    UPDATE majordhome.clients SET email = cas.fiche WHERE id = v_client;
    UPDATE majordhome.leads SET email = cas.lead WHERE id = v_lead;
    v_lu := public.chantier_pv_contexte(v_ch)->'client'->>'email';
    IF v_lu IS DISTINCT FROM cas.attendu THEN
      RAISE EXCEPTION '% : % attendu, % lu', cas.nom, cas.attendu, v_lu;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.chantier_pv_contexte(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.chantier_pv_contexte(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.chantier_pv_contexte(uuid, boolean)', 'EXECUTE') IS NOT TRUE THEN
    RAISE EXCEPTION 'chantier_pv_contexte : service_role seul attendu';
  END IF;
  RAISE NOTICE 'PV, adresse d''envoi : OK';
END $$;
