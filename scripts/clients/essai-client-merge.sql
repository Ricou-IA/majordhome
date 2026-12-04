-- essai-client-merge.sql — essai ANNULÉ en production de la fusion de deux fiches client (plan du 2026-12-04, tâche 3).
-- À jouer À LA SUITE de la migration, dans la même transaction annulée, sur le oui d'Eric, hors 04:00 UTC et minute 20 :
--   node scripts/documents/essai-en-prod.mjs --absent public.client_merge,public.client_merge_preview \
--     supabase/migrations/20261204_3_client_merge.sql scripts/clients/essai-client-merge.sql
--
-- Ce que le harnais local ne peut pas prouver se mesure ici, sur le vrai schéma :
--   - la liste des cibles est complète (aucune clé étrangère hors liste) et chaque table citée existe ;
--   - le déplacement passe sur les 16 tables absentes du harnais (triggers, clés uniques, noms de colonnes) ;
--   - la garde et la règle de lecture de l'historique tiennent sous la vraie RLS, à la place d'un administrateur
--     et d'un responsable de Mayer, et d'un administrateur de Cimaj ;
--   - le journal d'audit reçoit les écritures sous la source `client_merge` ;
--   - la durée de la fusion.
-- Aucune donnée réelle : deux fiches de test sont fabriquées dans Mayer, une dans Cimaj. Aucun numéro n'est pris
-- dans une séquence (numéros de client, de contrat, de certificat donnés à la main). Les identifiants des
-- membres sont lus en base, jamais écrits ici. Rien n'est conservé : la dernière instruction lève ESSAI_OK, ce qui
-- annule tout. Aucune instruction de transaction dans ce fichier (le script d'essai les refuse).

-- Exécute une instruction à la place d'un membre. Rend 'OK:<résultat>' ou 'ERR:<sqlstate>:<message>'.
-- En cas d'erreur, l'instruction et le changement de rôle sont annulés (sous-transaction) ; en cas de succès,
-- ce qu'elle a écrit reste (jusqu'à l'annulation finale de l'essai).
CREATE FUNCTION pg_temp.comme(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO v_res;
    RESET ROLE;
    RETURN 'OK:' || COALESCE(v_res, '');
  EXCEPTION WHEN OTHERS THEN
    RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  v_mayer constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';  -- organisation CORE de Mayer
  v_cimaj constant uuid := '62cd2073-96e0-4300-adae-4c1bb8934546';  -- organisation CORE de Cimaj
  v_admin uuid; v_tl uuid; v_admin_cimaj uuid; v_mdh uuid;
  s uuid; a uuid; b uuid; f uuid; v_ps uuid; v_pa uuid; v_pb uuid; v_pf uuid;
  v_contrat uuid; v_interv uuid; v_lead uuid; v_doc uuid;
  v text[]; t record; n bigint; r text; j jsonb; ap jsonb;
  t0 timestamptz; v_ms numeric;
  v_fabriquees text[] := '{}'::text[];
  v_non_fabriquees jsonb := '{}'::jsonb;
  v_restes jsonb := '{}'::jsonb;
  v_audit bigint;
  cs majordhome.clients; ca majordhome.clients;
BEGIN
  -- ── 0. Le vrai schéma ───────────────────────────────────────────────────────
  v := majordhome.client_merge_fk_inconnues();
  IF array_length(v, 1) IS NOT NULL THEN RAISE EXCEPTION 'ESSAI_KO clés étrangères hors de client_merge_cibles() : %', v; END IF;
  SELECT array_agg(c.tbl || '.' || c.col) INTO v FROM majordhome.client_merge_cibles() c
   WHERE to_regclass('majordhome.' || quote_ident(c.tbl)) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = to_regclass('majordhome.' || quote_ident(c.tbl))
                      AND x.attname = c.col AND NOT x.attisdropped);
  IF v IS NOT NULL THEN RAISE EXCEPTION 'ESSAI_KO cibles sans table ou sans colonne : %', v; END IF;
  SELECT array_agg(p.policyname || ' (' || p.cmd || ' → ' || array_to_string(p.roles, ',') || ')') INTO v
    FROM pg_policies p WHERE p.schemaname = 'majordhome' AND p.tablename = 'dedup_merge_history'
     AND p.policyname <> 'dedup_merge_history_select_org_admin' AND p.roles && ARRAY['authenticated', 'public', 'anon']::name[];
  IF v IS NOT NULL THEN RAISE EXCEPTION 'ESSAI_KO une autre règle ouvre l''historique aux membres : %', v; END IF;
  IF has_function_privilege('anon', 'public.client_merge(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.client_merge_preview(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.client_merge_lire(uuid, uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'majordhome.client_merge_calcul(majordhome.clients, majordhome.clients)', 'EXECUTE')
     OR has_table_privilege('anon', 'public.majordhome_clients', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.dedup_merge_history', 'INSERT') THEN
    RAISE EXCEPTION 'ESSAI_KO droits : une fonction ou une table de la fusion est trop ouverte';
  END IF;
  IF to_regprocedure('majordhome.merge_dedup_pair(uuid)') IS NOT NULL THEN RAISE EXCEPTION 'ESSAI_KO merge_dedup_pair existe encore'; END IF;

  -- ── 1. Membres (lus en base) ────────────────────────────────────────────────
  SELECT m.user_id INTO v_admin FROM core.organization_members m
   WHERE m.org_id = v_mayer AND m.role = 'org_admin' AND m.status = 'active' ORDER BY m.created_at LIMIT 1;
  SELECT m.user_id INTO v_tl FROM core.organization_members m
   WHERE m.org_id = v_mayer AND m.role = 'team_leader' AND m.status = 'active' ORDER BY m.created_at LIMIT 1;
  SELECT m.user_id INTO v_admin_cimaj FROM core.organization_members m
   WHERE m.org_id = v_cimaj AND m.role = 'org_admin' AND m.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members x WHERE x.org_id = v_mayer AND x.user_id = m.user_id)
   ORDER BY m.created_at LIMIT 1;
  IF v_admin IS NULL OR v_tl IS NULL OR v_admin_cimaj IS NULL THEN RAISE EXCEPTION 'ESSAI_KO membres de test introuvables'; END IF;
  SELECT id INTO v_mdh FROM majordhome.organizations WHERE core_org_id = v_mayer;

  -- ── 2. Fiches de test ───────────────────────────────────────────────────────
  INSERT INTO core.projects (org_id, name, slug, status, identity) VALUES (v_mayer, 'zz essai fusion', 'zz-essai-fusion-s', 'active', '{}'::jsonb) RETURNING id INTO v_ps;
  INSERT INTO core.projects (org_id, name, slug, status, identity) VALUES (v_mayer, 'zz essai fusion', 'zz-essai-fusion-a', 'active', '{}'::jsonb) RETURNING id INTO v_pa;
  INSERT INTO core.projects (org_id, name, slug, status, identity) VALUES (v_cimaj, 'zz essai fusion', 'zz-essai-fusion-b', 'active', '{}'::jsonb) RETURNING id INTO v_pb;
  INSERT INTO core.projects (org_id, name, slug, status, identity) VALUES (v_mayer, 'zz essai fusion', 'zz-essai-fusion-f', 'active', '{}'::jsonb) RETURNING id INTO v_pf;
  INSERT INTO majordhome.clients (org_id, project_id, client_number, display_name, last_name, phone)
  VALUES (v_mayer, v_ps, 'ZZ-ESSAI-S', 'ZZ ESSAI FUSION', 'Zzessai', '0600000001') RETURNING id INTO s;
  INSERT INTO majordhome.clients (org_id, project_id, client_number, display_name, last_name, first_name, email, phone, address, postal_code, city)
  VALUES (v_mayer, v_pa, 'ZZ-ESSAI-A', 'ZZ ESSAI FUSION', 'ZZESSAI', 'Test', 'zz-essai-fusion@exemple.invalid', '0700000002', '1 rue de l''Essai', '81000', 'Albi')
  RETURNING id INTO a;
  INSERT INTO majordhome.clients (org_id, project_id, client_number, display_name, last_name)
  VALUES (v_cimaj, v_pb, 'ZZ-ESSAI-B', 'ZZ ESSAI FUSION', 'Zzessai') RETURNING id INTO b;
  -- un filleul de la fiche absorbée
  INSERT INTO majordhome.clients (org_id, project_id, client_number, display_name, last_name, parrain_id, owner_client_id)
  VALUES (v_mayer, v_pf, 'ZZ-ESSAI-F', 'ZZ ESSAI FILLEUL', 'Zzfilleul', a, a) RETURNING id INTO f;

  -- ── 3. Ce que porte la fiche absorbée ───────────────────────────────────────
  -- Le cœur : tout échec ici arrête l'essai.
  INSERT INTO majordhome.contracts (org_id, client_id, contract_number) VALUES (v_mayer, a, 'ZZ-ESSAI-C1') RETURNING id INTO v_contrat;
  INSERT INTO majordhome.equipments (project_id, category) VALUES (v_pa, 'poele');
  INSERT INTO majordhome.interventions (project_id) VALUES (v_pa) RETURNING id INTO v_interv;
  INSERT INTO majordhome.appointments (org_id, client_id, scheduled_date, scheduled_start) VALUES (v_mdh, a, current_date + 30, '09:00');
  INSERT INTO majordhome.leads (org_id, client_id, project_id) VALUES (v_mayer, a, v_pa) RETURNING id INTO v_lead;
  INSERT INTO majordhome.chantiers (org_id, lead_id, client_id) VALUES (v_mayer, v_lead, a);
  INSERT INTO majordhome.certificats (intervention_id, client_id, org_id, equipement_type, technicien_nom, date_intervention, reference)
  VALUES (v_interv, a, v_mayer, 'poele', 'ZZ', current_date, 'ZZ-ESSAI-CERT');
  v_fabriquees := ARRAY['contracts', 'equipments', 'interventions', 'appointments', 'leads', 'chantiers', 'certificats', 'clients'];

  -- Le reste : une ligne par table. Une ligne qui ne se fabrique pas (contrainte inconnue d'ici) est notée au
  -- bilan, elle n'arrête pas l'essai : le déplacement de cette table n'aura alors tourné qu'à vide.
  BEGIN INSERT INTO majordhome.quotes (org_id, client_id, quote_number) VALUES (v_mayer, a, 'ZZ-ESSAI-D1'); v_fabriquees := v_fabriquees || 'quotes'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('quotes', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.invoices (org_id, client_id) VALUES (v_mayer, a); v_fabriquees := v_fabriquees || 'invoices'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('invoices', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.client_activities (client_id, org_id, activity_type, title)
        VALUES (a, v_mayer, (enum_range(NULL::majordhome.activity_type))[1], 'zz essai'); v_fabriquees := v_fabriquees || 'client_activities'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('client_activities', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.mailing_logs (org_id, client_id, campaign_name, subject, email_to)
        VALUES (v_mayer, a, 'zz_essai_fusion', 'zz', 'zz-essai-fusion@exemple.invalid'); v_fabriquees := v_fabriquees || 'mailing_logs'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('mailing_logs', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.sms_logs (org_id, client_id, phone_to, message, campaign_name)
        VALUES (v_mayer, a, '0700000002', 'zz', 'zz_essai_fusion'); v_fabriquees := v_fabriquees || 'sms_logs'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('sms_logs', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.pellets_orders (client_id, first_name, last_name, email, phone, address, postal_code, city, product, quantity)
        VALUES (a, 'Test', 'Zzessai', 'zz-essai-fusion@exemple.invalid', '0700000002', '1 rue de l''Essai', '81000', 'Albi', 'pellets_sac', 1); v_fabriquees := v_fabriquees || 'pellets_orders'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('pellets_orders', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.agent_verifications (org_id, client_id, conversation_id, agent_id, verifie)
        VALUES (v_mayer, a, 'zz-essai', 'zz-essai', true); v_fabriquees := v_fabriquees || 'agent_verifications'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('agent_verifications', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.rag_documents (org_id, client_id, couche, empreinte, source_path, titre, document_type)
        VALUES (v_mayer, a, 'dossier', 'zz:essai-fusion', 'zz/essai-fusion.pdf', 'zz essai', 'autre') RETURNING id INTO v_doc; v_fabriquees := v_fabriquees || 'rag_documents'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('rag_documents', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.rag_passages (document_id, org_id, client_id, couche, generation, ordre, page_debut, page_fin, contenu, contenu_indexe)
        VALUES (v_doc, v_mayer, a, 'dossier', 1, 1, 1, 1, 'zz', 'zz'); v_fabriquees := v_fabriquees || 'rag_passages'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('rag_passages', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.pv_dossiers (org_id, client_id, created_by) VALUES (v_mayer, a, v_admin); v_fabriquees := v_fabriquees || 'pv_dossiers'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('pv_dossiers', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.pv_simulations (org_id, client_id, created_by, inputs, pvgis_monthly, results)
        VALUES (v_mayer, a, v_admin, '{}', '[]', '{}'); v_fabriquees := v_fabriquees || 'pv_simulations'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('pv_simulations', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.thermal_studies (org_id, client_id, created_by, input, engine_version)
        VALUES (v_mayer, a, v_admin, '{}', 'zz-essai'); v_fabriquees := v_fabriquees || 'thermal_studies'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('thermal_studies', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.voice_memos (org_id, client_id, audio_path) VALUES (v_mayer, a, 'zz/essai-fusion.webm'); v_fabriquees := v_fabriquees || 'voice_memos'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('voice_memos', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.webshop_orders (client_id, order_number, channel, order_type, total_ttc, first_name, last_name, phone)
        VALUES (a, 'ZZ-ESSAI-W1', 'particulier', 'vente_directe', 0, 'Test', 'Zzessai', '0700000002'); v_fabriquees := v_fabriquees || 'webshop_orders'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('webshop_orders', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.campaign_inscriptions (org_id, client_id, campaign_key) VALUES (v_mayer, a, 'zz_essai_fusion'); v_fabriquees := v_fabriquees || 'campaign_inscriptions'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('campaign_inscriptions', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.parrainage_leads (parrain_id, first_name, last_name) VALUES (a, 'Test', 'Zzessai'); v_fabriquees := v_fabriquees || 'parrainage_leads'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('parrainage_leads', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.prospects (org_id, siren, raison_sociale, module, converted_client_id)
        VALUES (v_mayer, '000000000', 'ZZ ESSAI FUSION', 'commercial', a); v_fabriquees := v_fabriquees || 'prospects'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('prospects', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.conversations (project_id, user_id) VALUES (v_pa, v_admin); v_fabriquees := v_fabriquees || 'conversations'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('conversations', SQLSTATE || ' ' || SQLERRM); END;
  BEGIN INSERT INTO majordhome.service_requests (project_id, request_type, contact_phone)
        VALUES (v_pa, (enum_range(NULL::majordhome.service_request_type))[1], '0700000002'); v_fabriquees := v_fabriquees || 'service_requests'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('service_requests', SQLSTATE || ' ' || SQLERRM); END;
  -- clés uniques : une ligne de chaque côté ⇒ celle de la fiche absorbée doit RESTER (et être comptée « laissée »)
  BEGIN INSERT INTO majordhome.home_details (project_id) VALUES (v_ps), (v_pa); v_fabriquees := v_fabriquees || 'home_details'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('home_details', SQLSTATE || ' ' || SQLERRM); END;
  -- … et pour project_access : même utilisateur des deux côtés (reste), un autre utilisateur côté absorbé (suit)
  BEGIN INSERT INTO majordhome.project_access (project_id, user_id) VALUES (v_ps, v_admin), (v_pa, v_admin), (v_pa, v_tl); v_fabriquees := v_fabriquees || 'project_access'::text;
  EXCEPTION WHEN OTHERS THEN v_non_fabriquees := v_non_fabriquees || jsonb_build_object('project_access', SQLSTATE || ' ' || SQLERRM); END;

  SELECT * INTO cs FROM majordhome.clients WHERE id = s;

  -- ── 4. Étanchéité AVANT la fusion ───────────────────────────────────────────
  r := pg_temp.comme(v_admin_cimaj, format('SELECT public.client_merge(%L, %L)::text', s, a));
  IF r NOT LIKE 'ERR:42501:org_admin_required' THEN RAISE EXCEPTION 'ESSAI_KO administrateur d''une autre entreprise : %', r; END IF;
  r := pg_temp.comme(v_admin_cimaj, format('SELECT public.client_merge_preview(%L, %L)::text', s, a));
  IF r NOT LIKE 'ERR:42501:org_admin_required' THEN RAISE EXCEPTION 'ESSAI_KO aperçu par une autre entreprise : %', r; END IF;
  r := pg_temp.comme(v_admin_cimaj, format('SELECT public.client_merge(%L, %L)::text', b, a));
  IF r NOT LIKE 'ERR:42501:autre_organisation' THEN RAISE EXCEPTION 'ESSAI_KO fiches de deux entreprises : %', r; END IF;
  r := pg_temp.comme(v_admin, format('SELECT public.client_merge(%L, %L)::text', s, b));
  IF r NOT LIKE 'ERR:42501:autre_organisation' THEN RAISE EXCEPTION 'ESSAI_KO fiche d''une autre entreprise absorbée : %', r; END IF;
  r := pg_temp.comme(v_tl, format('SELECT public.client_merge(%L, %L)::text', s, a));
  IF r NOT LIKE 'ERR:42501:org_admin_required' THEN RAISE EXCEPTION 'ESSAI_KO responsable : %', r; END IF;
  r := pg_temp.comme(v_tl, format('UPDATE public.majordhome_clients SET merged_into = %L WHERE id = %L RETURNING id::text', s, a));
  IF r NOT LIKE 'ERR:42501:fiche_fusionnee_garde' THEN RAISE EXCEPTION 'ESSAI_KO marqueur posé à la main par un membre : %', r; END IF;

  -- ── 5. Aperçu, puis fusion, à la place de l'administrateur ──────────────────
  r := pg_temp.comme(v_admin, format('SELECT public.client_merge_preview(%L, %L)::text', s, a));
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION 'ESSAI_KO aperçu : %', r; END IF;
  ap := substr(r, 4)::jsonb;
  IF ap -> 'refus' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'ESSAI_KO refus inattendus : %', ap -> 'refus'; END IF;

  t0 := clock_timestamp();
  r := pg_temp.comme(v_admin, format('SELECT public.client_merge(%L, %L)::text', s, a));
  v_ms := round((extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric, 1);
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION 'ESSAI_KO fusion : %', r; END IF;
  j := substr(r, 4)::jsonb;

  -- ── 6. Contrôles ────────────────────────────────────────────────────────────
  -- ce qui cite encore la fiche absorbée ou son projet = exactement ce que la fusion dit avoir laissé
  FOR t IN SELECT * FROM majordhome.client_merge_cibles() WHERE mode = 'deplacer' LOOP
    EXECUTE format('SELECT count(*) FROM majordhome.%I WHERE %I = $1', t.tbl, t.col)
       INTO n USING CASE t.cle WHEN 'client' THEN a ELSE v_pa END;
    IF n > 0 THEN v_restes := v_restes || jsonb_build_object(t.tbl || '.' || t.col, n); END IF;
  END LOOP;
  IF v_restes IS DISTINCT FROM j -> 'laissees' THEN RAISE EXCEPTION 'ESSAI_KO lignes restées % ≠ laissées annoncées %', v_restes, j -> 'laissees'; END IF;
  IF 'home_details' = ANY (v_fabriquees) AND (j #>> '{laissees,home_details.project_id}')::int IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'ESSAI_KO home_details : la ligne en double devait rester (%)', j -> 'laissees';
  END IF;
  IF 'project_access' = ANY (v_fabriquees) AND ((j #>> '{laissees,project_access.project_id}')::int IS DISTINCT FROM 1
        OR (j #>> '{deplacees,project_access.project_id}')::int IS DISTINCT FROM 1) THEN
    RAISE EXCEPTION 'ESSAI_KO project_access : une ligne devait rester, une suivre (% / %)', j -> 'laissees', j -> 'deplacees';
  END IF;
  -- chaque table garnie a bien vu une ligne se déplacer
  SELECT array_agg(x) INTO v FROM unnest(v_fabriquees) x
   WHERE x <> 'home_details' AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(j -> 'deplacees') k WHERE k LIKE x || '.%');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'ESSAI_KO tables garnies sans déplacement : % (déplacées : %)', v, j -> 'deplacees'; END IF;
  -- le contrat a suivi, il n'est pas archivé ; le filleul a suivi
  IF NOT EXISTS (SELECT 1 FROM majordhome.contracts WHERE id = v_contrat AND client_id = s AND status = 'active') THEN
    RAISE EXCEPTION 'ESSAI_KO contrat non déplacé ou archivé';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.clients WHERE id = f AND parrain_id = s AND owner_client_id = s) THEN RAISE EXCEPTION 'ESSAI_KO filleul non déplacé'; END IF;
  -- la fiche absorbée
  SELECT * INTO ca FROM majordhome.clients WHERE id = a;
  IF ca.is_archived IS NOT TRUE OR ca.merged_into IS DISTINCT FROM s OR ca.merged_at IS NULL OR ca.email IS NOT NULL OR ca.phone IS NOT NULL THEN
    RAISE EXCEPTION 'ESSAI_KO fiche absorbée mal marquée';
  END IF;
  -- la fiche qui reste = la fiche d'avant + le patch de l'aperçu (hors colonnes que les triggers tiennent)
  IF (SELECT to_jsonb(c) - 'updated_at' - 'latitude' - 'longitude' - 'geocoded_at' - 'geocode_attempts' - 'address_precision' FROM majordhome.clients c WHERE c.id = s)
     IS DISTINCT FROM to_jsonb(jsonb_populate_record(cs, ap #> '{calcul,patch}')) - 'updated_at' - 'latitude' - 'longitude' - 'geocoded_at' - 'geocode_attempts' - 'address_precision' THEN
    RAISE EXCEPTION 'ESSAI_KO aperçu ≠ fusion';
  END IF;
  -- l'instantané ; le journal d'audit
  IF NOT EXISTS (SELECT 1 FROM majordhome.dedup_merge_history h WHERE h.canonical_client_id = s AND h.duplicate_client_id = a
                   AND h.merged_by = v_admin AND h.merge_strategy = 'manuel' AND h.duplicate_snapshot ->> 'email' = 'zz-essai-fusion@exemple.invalid') THEN
    RAISE EXCEPTION 'ESSAI_KO instantané absent ou incomplet';
  END IF;
  -- Dans un essai, la requête racine est tout le texte envoyé : la source lue par le journal n'est pas
  -- « client_merge » (elle l'est quand l'appel vient de PostgREST). On constate donc que les écritures de la
  -- fusion sont au journal, au nom de l'administrateur, rattachées à la fiche qui reste ; la source est rapportée.
  SELECT count(*) INTO v_audit FROM majordhome.audit_log l WHERE l.client_id = s AND l.changed_by = v_admin AND l.action = 'UPDATE';
  IF v_audit = 0 THEN RAISE EXCEPTION 'ESSAI_KO journal d''audit : aucune écriture de la fusion rattachée à la fiche qui reste'; END IF;
  IF NOT EXISTS (SELECT 1 FROM majordhome.audit_log l WHERE l.table_name = 'clients' AND l.record_id = a AND l.changed_by = v_admin
                   AND 'merged_into' = ANY (l.changed_fields)) THEN
    RAISE EXCEPTION 'ESSAI_KO journal d''audit : le marquage de la fiche absorbée n''est pas tracé';
  END IF;

  -- ── 7. Après la fusion ──────────────────────────────────────────────────────
  r := pg_temp.comme(v_admin, format('SELECT public.client_merge(%L, %L)::text', s, a));
  IF r NOT LIKE 'ERR:P0001:deja_fusionnee' THEN RAISE EXCEPTION 'ESSAI_KO rejeu : %', r; END IF;
  r := pg_temp.comme(v_tl, format('UPDATE public.majordhome_clients SET is_archived = false WHERE id = %L RETURNING id::text', a));
  IF r NOT LIKE 'ERR:42501:fiche_fusionnee_garde' THEN RAISE EXCEPTION 'ESSAI_KO fiche fusionnée désarchivée par un membre : %', r; END IF;
  r := pg_temp.comme(v_tl, format('UPDATE public.majordhome_clients SET email = %L WHERE id = %L RETURNING id::text', 'zz@exemple.invalid', a));
  IF r NOT LIKE 'ERR:42501:fiche_fusionnee_garde' THEN RAISE EXCEPTION 'ESSAI_KO e-mail rendu à une fiche fusionnée : %', r; END IF;
  -- la fiche fusionnée se lit par la vue, avec son marqueur
  r := pg_temp.comme(v_admin, format('SELECT merged_into::text FROM public.majordhome_clients WHERE id = %L', a));
  IF r IS DISTINCT FROM 'OK:' || s::text THEN RAISE EXCEPTION 'ESSAI_KO marqueur illisible par la vue : %', r; END IF;
  -- l'historique : lu par l'administrateur de Mayer, par personne d'autre
  r := pg_temp.comme(v_admin, format('SELECT count(*)::text FROM majordhome.dedup_merge_history WHERE duplicate_client_id = %L', a));
  IF r IS DISTINCT FROM 'OK:1' THEN RAISE EXCEPTION 'ESSAI_KO historique illisible par l''administrateur : %', r; END IF;
  r := pg_temp.comme(v_tl, 'SELECT count(*)::text FROM majordhome.dedup_merge_history');
  IF r IS DISTINCT FROM 'OK:0' AND r NOT LIKE 'ERR:42501:%' THEN RAISE EXCEPTION 'ESSAI_KO historique lu par un responsable : %', r; END IF;
  r := pg_temp.comme(v_admin_cimaj, format('SELECT count(*)::text FROM majordhome.dedup_merge_history WHERE org_id = %L', v_mayer));
  IF r IS DISTINCT FROM 'OK:0' AND r NOT LIKE 'ERR:42501:%' THEN RAISE EXCEPTION 'ESSAI_KO historique de Mayer lu par Cimaj : %', r; END IF;

  RAISE EXCEPTION 'ESSAI_OK fusion de fiches client' USING DETAIL = jsonb_build_object(
    'fusion_ms', v_ms,
    'deplacees', j -> 'deplacees',
    'laissees', j -> 'laissees',
    'herites', j -> 'herites',
    'tables_garnies', array_length(v_fabriquees, 1),
    'non_garnies', v_non_fabriquees,
    'lignes_audit', v_audit,
    'source_audit', (SELECT jsonb_agg(DISTINCT l.source) FROM majordhome.audit_log l WHERE l.client_id = s AND l.changed_by = v_admin))::text;
END $$;
