-- assert-pennylane-lead-sans-reecriture.sql — vérifie 20261230_1_pennylane_sync_lead_sans_reecriture.sql
-- Le jeu d'essai est créé ici, puis retiré. `ctid` change à chaque écriture d'une ligne : c'est
-- lui qui prouve « rien n'a été écrit » (`updated_at` = now(), constant dans une transaction).

-- ── A. Droits ───────────────────────────────────────────────────────────────
DO $$
DECLARE f text := 'public.pennylane_sync_overwrite_lead_fields(uuid, uuid, jsonb)';
BEGIN
  IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION 'exécutable par anon'; END IF;
  IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION 'exécutable par authenticated'; END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION 'non exécutable par service_role'; END IF;
END $$;

-- ── B. Comportement ─────────────────────────────────────────────────────────
DO $$
DECLARE
  v_core uuid;
  v_lead uuid := gen_random_uuid();
  v_avant tid; v_apres tid;
  v majordhome.leads%ROWTYPE;
  v_identique jsonb := jsonb_build_object(
    'first_name', 'Jeanne', 'last_name', 'ESSAI', 'email', 'essai@example.invalid', 'phone', '0600000000',
    'address', '1 rue du Test', 'postal_code', '81600', 'city', 'GAILLAC');
BEGIN
  SELECT o.core_org_id INTO v_core FROM majordhome.organizations o WHERE o.core_org_id IS NOT NULL LIMIT 1;
  IF v_core IS NULL THEN RAISE EXCEPTION 'aucune organisation dans le snapshot'; END IF;

  INSERT INTO majordhome.leads (id, org_id, first_name, last_name, email, phone, address, postal_code, city)
  VALUES (v_lead, v_core, 'Jeanne', 'ESSAI', 'essai@example.invalid', '0600000000', '1 rue du Test', '81600', 'GAILLAC');
  SELECT ctid INTO v_avant FROM majordhome.leads WHERE id = v_lead;

  -- 1. Mêmes valeurs : aucune écriture.
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, v_identique);
  SELECT ctid INTO v_apres FROM majordhome.leads WHERE id = v_lead;
  IF v_apres <> v_avant THEN RAISE EXCEPTION '1 : lead réécrit sans changement'; END IF;

  -- 2. Champs vides, nuls ou absents : aucune écriture, rien d'effacé.
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"email":"","phone":null,"city":"GAILLAC"}'::jsonb);
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{}'::jsonb);
  SELECT ctid INTO v_apres FROM majordhome.leads WHERE id = v_lead;
  IF v_apres <> v_avant THEN RAISE EXCEPTION '2 : lead réécrit par des champs vides'; END IF;

  -- 3. Autre organisation : aucune écriture.
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, gen_random_uuid(), '{"city":"ALBI"}'::jsonb);
  SELECT ctid INTO v_apres FROM majordhome.leads WHERE id = v_lead;
  IF v_apres <> v_avant THEN RAISE EXCEPTION '3 : lead écrit pour une autre organisation'; END IF;

  -- 4. Chaque champ, changé seul, est écrit ; les autres ne bougent pas.
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, v_identique || '{"first_name":"Anne"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"last_name":"ESSAIS"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"email":"autre@example.invalid"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"phone":"0611111111"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"address":"2 rue du Test"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"postal_code":"81000"}');
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"city":"ALBI"}');
  SELECT * INTO v FROM majordhome.leads WHERE id = v_lead;
  IF (v.first_name, v.last_name, v.email, v.phone, v.address, v.postal_code, v.city)
     IS DISTINCT FROM ('Anne', 'ESSAIS', 'autre@example.invalid', '0611111111', '2 rue du Test', '81000', 'ALBI') THEN
    RAISE EXCEPTION '4 : valeurs inattendues (%)', to_jsonb(v);
  END IF;

  -- 5. Un champ vide du lead se remplit (NULL n'est pas « égal » à la valeur reçue).
  UPDATE majordhome.leads SET email = NULL WHERE id = v_lead;
  PERFORM public.pennylane_sync_overwrite_lead_fields(v_lead, v_core, '{"email":"rempli@example.invalid"}');
  IF (SELECT email FROM majordhome.leads WHERE id = v_lead) IS DISTINCT FROM 'rempli@example.invalid' THEN
    RAISE EXCEPTION '5 : champ vide non rempli';
  END IF;

  DELETE FROM majordhome.leads WHERE id = v_lead;
  RAISE NOTICE 'pennylane_sync_overwrite_lead_fields : écrit seulement si une valeur change';
END $$;
