-- assert-client-merge.sql — vérifie 20261204_3 (fusion de deux fiches client) sur le cluster de répétition.
-- Autonome : fabrique ses fiches dans Mayer (A) et vérifie l'étanchéité avec Cimaj (B). Aucune donnée réelle.
-- Chaque écart lève une exception. Les membres sont lus dans la photo (administrateur et responsable actifs).
-- Se mettre à la place d'un membre : request.jwt.claim.sub (stub auth.uid() du harnais) + request.jwt.claims
-- (forme de la prod) puis SET LOCAL ROLE authenticated.

-- ── Aides de test ─────────────────────────────────────────────────────────────
-- Exécute une instruction et exige qu'elle échoue avec ce message (et ce SQLSTATE s'il est donné).
CREATE OR REPLACE FUNCTION public.zz_assert_erreur(p_sql text, p_message text, p_etat text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_passe boolean := false; v_msg text; v_etat text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    v_passe := true;
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM; v_etat := SQLSTATE;
  END;
  IF v_passe THEN RAISE EXCEPTION 'aurait dû échouer (%) : %', p_message, p_sql; END IF;
  IF v_msg IS DISTINCT FROM p_message THEN RAISE EXCEPTION 'attendu « % », reçu « % » [%] : %', p_message, v_msg, v_etat, p_sql; END IF;
  IF p_etat IS NOT NULL AND v_etat IS DISTINCT FROM p_etat THEN RAISE EXCEPTION 'SQLSTATE attendu %, reçu % : %', p_etat, v_etat, p_sql; END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.zz_assert_erreur(text, text, text) TO authenticated;

-- Une fiche en mémoire (rien n'est écrit) : sert au calcul du sort des champs.
CREATE OR REPLACE FUNCTION public.zz_c(p jsonb) RETURNS majordhome.clients LANGUAGE sql AS $$
  SELECT jsonb_populate_record(NULL::majordhome.clients,
    jsonb_build_object('id', gen_random_uuid(), 'client_number', 'CLI-90002', 'display_name', 'ZZ FUSION') || p)
$$;

-- Une fiche écrite, avec son projet. Rend son identifiant.
CREATE OR REPLACE FUNCTION public.zz_fiche(p_org uuid, p jsonb DEFAULT '{}'::jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_project uuid; v_id uuid;
BEGIN
  INSERT INTO core.projects (org_id, name, slug, status, identity)
  VALUES (p_org, 'zz fusion', 'zz-fusion-' || gen_random_uuid(), 'active', '{}'::jsonb) RETURNING id INTO v_project;
  INSERT INTO majordhome.clients (org_id, project_id, display_name, last_name, first_name, email, phone, phone_secondary,
                                  address, postal_code, city, is_archived, auth_user_id)
  VALUES (p_org, v_project, COALESCE(p->>'display_name', 'ZZ FUSION'), p->>'last_name', p->>'first_name', p->>'email',
          p->>'phone', p->>'phone_secondary', p->>'address', p->>'postal_code', p->>'city',
          COALESCE((p->>'is_archived')::boolean, false), (p->>'auth_user_id')::uuid)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Identifiants de test, lus dans la photo.
CREATE OR REPLACE FUNCTION public.zz_membre(p_org uuid, p_role text) RETURNS uuid LANGUAGE sql AS $$
  SELECT user_id FROM core.organization_members
   WHERE org_id = p_org AND role = p_role AND status = 'active' ORDER BY user_id LIMIT 1
$$;

-- Le compteur des numéros de client du cluster repart de zéro : on le place au-delà des fiches photographiées.
SELECT setval('majordhome.client_number_seq', 700000);

-- ══ TÂCHE 1 ═══════════════════════════════════════════════════════════════════

-- ── 1. Structure, vue, historique ─────────────────────────────────────────────
DO $$
DECLARE v_cols text[]; f text;
BEGIN
  SELECT array_agg(column_name::text ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'majordhome_clients';
  IF v_cols[array_length(v_cols, 1) - 1] IS DISTINCT FROM 'merged_into' OR v_cols[array_length(v_cols, 1)] IS DISTINCT FROM 'merged_at' THEN
    RAISE EXCEPTION 'majordhome_clients : merged_into, merged_at attendues en fin, trouvé %', v_cols[array_length(v_cols, 1) - 1 :];
  END IF;
  IF v_cols[array_length(v_cols, 1) - 2] IS DISTINCT FROM 'recherche' THEN RAISE EXCEPTION 'majordhome_clients : recherche doit précéder merged_into'; END IF;
  IF (SELECT 'security_invoker=true' = ANY (reloptions) FROM pg_class WHERE oid = 'public.majordhome_clients'::regclass) IS NOT TRUE THEN
    RAISE EXCEPTION 'majordhome_clients sans security_invoker=true';
  END IF;
  FOREACH f IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF has_table_privilege('anon', 'public.majordhome_clients', f) THEN RAISE EXCEPTION 'majordhome_clients : anon a %', f; END IF;
    IF has_table_privilege('anon', 'majordhome.dedup_merge_history', f) THEN RAISE EXCEPTION 'dedup_merge_history : anon a %', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
    IF has_table_privilege('authenticated', 'majordhome.dedup_merge_history', f) THEN
      RAISE EXCEPTION 'dedup_merge_history : authenticated ne doit plus avoir % (seule la fusion écrit)', f;
    END IF;
  END LOOP;
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.dedup_merge_history'::regclass) IS NOT TRUE THEN RAISE EXCEPTION 'dedup_merge_history sans RLS'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'dedup_merge_history'
              AND roles && ARRAY['authenticated', 'public']::name[] AND cmd <> 'SELECT') THEN
    RAISE EXCEPTION 'dedup_merge_history : une règle laisse encore écrire un membre';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'majordhome' AND table_name = 'dedup_merge_history' AND column_name = 'canonical_before') THEN
    RAISE EXCEPTION 'dedup_merge_history.canonical_before absente';
  END IF;
  FOREACH f IN ARRAY ARRAY['majordhome.client_merge_cibles()', 'majordhome.client_merge_fk_inconnues()',
                           'majordhome.client_merge_calcul(majordhome.clients, majordhome.clients)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% : exécutable par anon ou authenticated', f;
    END IF;
  END LOOP;
  RAISE NOTICE 'tâche 1 · structure : ok';
END $$;

-- ── 2. Garde de la colonne ────────────────────────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_tl uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'team_leader');
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  c1 uuid; c2 uuid; c3 uuid; v_who uuid;
BEGIN
  IF v_tl IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'photo sans administrateur ou responsable actif de Mayer'; END IF;
  c1 := public.zz_fiche(v_a); c2 := public.zz_fiche(v_a); c3 := public.zz_fiche(v_a);
  -- postgres (la fonction de fusion) écrit le marqueur
  UPDATE majordhome.clients SET merged_into = c1, merged_at = now(), is_archived = true, archived_at = now() WHERE id = c3;

  FOREACH v_who IN ARRAY ARRAY[v_tl, v_admin] LOOP
    PERFORM set_config('request.jwt.claim.sub', v_who::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_who, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET merged_into = %L WHERE id = %L', c1, c2), 'fiche_fusionnee_garde', '42501');
    PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET merged_at = now() WHERE id = %L', c2), 'fiche_fusionnee_garde', '42501');
    PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET merged_into = NULL WHERE id = %L', c3), 'fiche_fusionnee_garde', '42501');
    PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET is_archived = false WHERE id = %L', c3), 'fiche_fusionnee_garde', '42501');
    PERFORM public.zz_assert_erreur(format('UPDATE majordhome.clients SET merged_into = %L WHERE id = %L', c1, c2), 'fiche_fusionnee_garde', '42501');
    -- une écriture ordinaire passe toujours, sur une fiche vivante comme sur une fiche fusionnée
    UPDATE public.majordhome_clients SET city = 'Albi' WHERE id = c2;
    UPDATE public.majordhome_clients SET internal_notes = 'note' WHERE id = c3;
    SET LOCAL ROLE postgres;
  END LOOP;

  -- création : un membre ne peut pas faire naître une fiche déjà « fusionnée »
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format(
    'INSERT INTO majordhome.clients (org_id, project_id, display_name, merged_into) VALUES (%L, (SELECT project_id FROM majordhome.clients WHERE id = %L), %L, %L)',
    v_a, c2, 'ZZ', c1), 'fiche_fusionnee_garde', '42501');
  SET LOCAL ROLE postgres;

  IF (SELECT city FROM majordhome.clients WHERE id = c2) IS DISTINCT FROM 'Albi' THEN RAISE EXCEPTION 'écriture ordinaire perdue'; END IF;
  -- postgres défait à la main
  UPDATE majordhome.clients SET merged_into = NULL, merged_at = NULL, is_archived = false WHERE id = c3;
  DELETE FROM majordhome.clients WHERE id IN (c1, c2, c3);
  RAISE NOTICE 'tâche 1 · garde de la colonne : ok';
END $$;

-- ── 3. Cibles ─────────────────────────────────────────────────────────────────
DO $$
DECLARE v text[]; n int;
BEGIN
  v := majordhome.client_merge_fk_inconnues();
  IF array_length(v, 1) IS NOT NULL THEN RAISE EXCEPTION 'clés étrangères hors de client_merge_cibles() : %', v; END IF;
  SELECT count(*) INTO n FROM (SELECT tbl, col FROM majordhome.client_merge_cibles() GROUP BY 1, 2 HAVING count(*) > 1) d;
  IF n > 0 THEN RAISE EXCEPTION 'client_merge_cibles() cite deux fois le même couple (table, colonne)'; END IF;
  IF EXISTS (SELECT 1 FROM majordhome.client_merge_cibles() WHERE cle NOT IN ('client', 'project') OR mode NOT IN ('deplacer', 'laisser')) THEN
    RAISE EXCEPTION 'client_merge_cibles() : clé ou mode inconnu';
  END IF;
  -- toute cible présente sur ce cluster a bien sa colonne (une colonne renommée ne passe pas inaperçue)
  SELECT array_agg(t.tbl || '.' || t.col) INTO v FROM majordhome.client_merge_cibles() t
   WHERE to_regclass('majordhome.' || quote_ident(t.tbl)) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('majordhome.' || quote_ident(t.tbl))
                      AND a.attname = t.col AND NOT a.attisdropped);
  IF v IS NOT NULL THEN RAISE EXCEPTION 'cibles sans leur colonne : %', v; END IF;
  RAISE NOTICE 'tâche 1 · cibles : ok';
END $$;

-- ── 4. Sort des champs ────────────────────────────────────────────────────────
DO $$
DECLARE r jsonb; v_jour text := to_char(now() AT TIME ZONE 'Europe/Paris', 'DD/MM/YYYY');
BEGIN
  -- vides
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Durand","email":"  "}'), public.zz_c('{"last_name":"Durand","email":"a@exemple.fr"}'));
  IF r #>> '{patch,email}' IS DISTINCT FROM 'a@exemple.fr' THEN RAISE EXCEPTION 'vides : e-mail non hérité (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Durand","email":"s@exemple.fr"}'), public.zz_c('{"last_name":"Durand","email":"a@exemple.fr"}'));
  IF r -> 'patch' ? 'email' THEN RAISE EXCEPTION 'vides : e-mail de la fiche qui reste écrasé'; END IF;
  IF NOT r -> 'non_repris' @> '[{"champ":"email","valeur":"a@exemple.fr"}]' THEN RAISE EXCEPTION 'vides : e-mail non repris absent (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Durand","email":"A@Exemple.fr"}'), public.zz_c('{"last_name":"Durand","email":"a@exemple.fr "}'));
  IF jsonb_array_length(r -> 'non_repris') <> 0 THEN RAISE EXCEPTION 'vides : même e-mail écrit autrement compté non repris (%)', r; END IF;

  -- téléphones
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","phone":"06 12 34 56 78"}'),
                                      public.zz_c('{"last_name":"D","phone":"+33 6 12 34 56 78","phone_secondary":"612345678"}'));
  IF r -> 'patch' ? 'phone_secondary' OR r -> 'patch' ? 'phone' THEN RAISE EXCEPTION 'téléphones : même numéro pris pour un autre (%)', r; END IF;
  IF r -> 'non_repris' @> '[{"champ":"phone"}]' THEN RAISE EXCEPTION 'téléphones : même numéro compté non repris (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","phone":"0612345678"}'),
                                      public.zz_c('{"last_name":"D","phone":"0700000001","phone_secondary":"0700000002"}'));
  IF r #>> '{patch,phone_secondary}' IS DISTINCT FROM '0700000001' THEN RAISE EXCEPTION 'téléphones : second téléphone attendu 0700000001 (%)', r; END IF;
  IF NOT r -> 'non_repris' @> '[{"champ":"phone","valeur":"0700000002"}]' THEN RAISE EXCEPTION 'téléphones : troisième numéro perdu (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","phone_secondary":"0611111111"}'), public.zz_c('{"last_name":"D","phone":"0700000001"}'));
  IF r #>> '{patch,phone}' IS DISTINCT FROM '0700000001' OR r -> 'patch' ? 'phone_secondary' THEN RAISE EXCEPTION 'téléphones : principal manquant mal hérité (%)', r; END IF;

  -- prénom
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Durand"}'), public.zz_c('{"last_name":"Martin","first_name":"Jean"}'));
  IF r -> 'patch' ? 'first_name' OR r -> 'patch' ? 'last_name' THEN RAISE EXCEPTION 'prénom : hérité malgré deux noms (%)', r; END IF;
  IF NOT r -> 'non_repris' @> '[{"champ":"last_name","valeur":"Martin"},{"champ":"first_name","valeur":"Jean"}]' THEN RAISE EXCEPTION 'prénom : nom ou prénom non repris absent (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Lefèvre"}'), public.zz_c('{"last_name":"LEFEVRE ","first_name":"Jean"}'));
  IF r #>> '{patch,first_name}' IS DISTINCT FROM 'Jean' THEN RAISE EXCEPTION 'prénom : non hérité à nom égal (%)', r; END IF;
  IF jsonb_array_length(r -> 'non_repris') <> 0 THEN RAISE EXCEPTION 'prénom : rien ne devait rester non repris (%)', r; END IF;

  -- adresse : héritée en bloc, jamais à moitié
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","city":"Albi","postal_code":"81000"}'),
                                      public.zz_c('{"last_name":"D","address":"9 rue Z","postal_code":"31000","city":"Toulouse","surface":120}'));
  IF r -> 'patch' ? 'address' OR r -> 'patch' ? 'surface' THEN RAISE EXCEPTION 'adresse : rue d''une autre ville héritée (%)', r; END IF;
  IF NOT r -> 'non_repris' @> '[{"champ":"adresse","valeur":"9 rue Z 31000 Toulouse"}]' THEN RAISE EXCEPTION 'adresse : non reprise absente (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","postal_code":"81000"}'),
                                      public.zz_c('{"last_name":"D","address":"1 rue A","postal_code":"81000","city":"Albi","surface":120,"access_instructions":"portail vert"}'));
  IF r #>> '{patch,address}' IS DISTINCT FROM '1 rue A' OR r #>> '{patch,city}' IS DISTINCT FROM 'Albi' OR (r #>> '{patch,surface}')::numeric <> 120
     OR r #>> '{patch,access_instructions}' IS DISTINCT FROM 'portail vert' THEN RAISE EXCEPTION 'adresse : bloc non hérité au même code postal (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","address":"1 Rue A","postal_code":"81000"}'),
                                      public.zz_c('{"last_name":"D","address":"1 rue a","postal_code":"81000","city":"Albi"}'));
  IF r #>> '{patch,city}' IS DISTINCT FROM 'Albi' OR r -> 'non_repris' @> '[{"champ":"adresse"}]' THEN RAISE EXCEPTION 'adresse : ville non complétée à adresse égale (%)', r; END IF;

  -- désinscription : le plus protecteur gagne
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","mail_optin":true}'), public.zz_c('{"last_name":"D","mail_optin":false,"sms_optin":false}'));
  IF (r #>> '{patch,mail_optin}')::boolean IS NOT FALSE OR (r #>> '{patch,sms_optin}')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'désinscription : refus non repris (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","mail_optin":false}'), public.zz_c('{"last_name":"D","mail_optin":true,"sms_optin":true}'));
  IF r -> 'patch' ? 'mail_optin' OR r -> 'patch' ? 'sms_optin' THEN RAISE EXCEPTION 'désinscription : refus de la fiche qui reste levé (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","email_unsubscribed_at":"2026-06-01T10:00:00Z","email_unsubscribe_reason":"s"}'),
                                      public.zz_c('{"last_name":"D","email_unsubscribed_at":"2026-03-01T10:00:00Z","email_unsubscribe_reason":"a"}'));
  IF (r #>> '{patch,email_unsubscribed_at}')::timestamptz <> '2026-03-01T10:00:00Z'::timestamptz OR r #>> '{patch,email_unsubscribe_reason}' IS DISTINCT FROM 'a' THEN
    RAISE EXCEPTION 'désinscription : date la plus ancienne non reprise (%)', r;
  END IF;

  -- notes, étiquettes
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","notes":"n1","tags":["a","b"]}'), public.zz_c('{"last_name":"D","notes":"n2","tags":["b","c",""]}'));
  IF r #>> '{patch,notes}' IS DISTINCT FROM E'n1\n\n[fusion CLI-90002]\nn2' THEN RAISE EXCEPTION 'notes : concaténation inattendue (%)', r #>> '{patch,notes}'; END IF;
  IF r #> '{patch,tags}' IS DISTINCT FROM '["a","b","c"]'::jsonb THEN RAISE EXCEPTION 'étiquettes : réunion inattendue (%)', r #> '{patch,tags}'; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","notes":"n1","tags":["a"]}'), public.zz_c('{"last_name":"D","notes":"n1","tags":["a"]}'));
  IF r -> 'patch' ? 'notes' OR r -> 'patch' ? 'tags' THEN RAISE EXCEPTION 'notes : identiques réécrites (%)', r; END IF;

  -- note interne : toujours une ligne de marque, puis ce qui n'a pas trouvé de place
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","internal_notes":"avant"}'), public.zz_c('{"last_name":"D"}'));
  IF r ->> 'note' IS DISTINCT FROM '[Fiche CLI-90002 fusionnée le ' || v_jour || ']' THEN RAISE EXCEPTION 'note : marque seule attendue (%)', r ->> 'note'; END IF;
  IF r #>> '{patch,internal_notes}' IS DISTINCT FROM E'avant\n\n[Fiche CLI-90002 fusionnée le ' || v_jour || ']' THEN RAISE EXCEPTION 'note : notes internes (%)', r #>> '{patch,internal_notes}'; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"Durand","first_name":"Anne","email":"s@exemple.fr","phone":"0611111111","phone_secondary":"0622222222","address":"1 rue A","postal_code":"81000","city":"Albi"}'),
                                      public.zz_c('{"last_name":"Martin","first_name":"Jean","email":"a@exemple.fr","phone":"0733333333","address":"9 rue Z","postal_code":"31000","city":"Toulouse","external_ref":"X12"}'));
  IF r ->> 'note' IS DISTINCT FROM '[Fiche CLI-90002 fusionnée le ' || v_jour || '] Nom : Martin · Prénom : Jean · E-mail : a@exemple.fr · Tél. : 0733333333 · Adresse : 9 rue Z 31000 Toulouse' THEN
    RAISE EXCEPTION 'note : texte inattendu (%)', r ->> 'note';
  END IF;
  IF r #>> '{patch,external_ref}' IS DISTINCT FROM 'X12' THEN RAISE EXCEPTION 'ancien numéro non hérité (%)', r; END IF;

  -- jamais hérités
  r := majordhome.client_merge_calcul(
    public.zz_c('{}'),
    public.zz_c('{"last_name":"D","dpe_number":"2181E0000000A","dpe_rating":"C","latitude":43.9,"longitude":1.9,"client_category":"entreprise","import_line":3,"merged_at":"2026-01-01T00:00:00Z"}'));
  IF r -> 'patch' ?| ARRAY['id', 'org_id', 'project_id', 'client_number', 'display_name', 'client_category', 'dpe_number', 'dpe_rating',
                           'import_id', 'import_line', 'latitude', 'longitude', 'created_at', 'merged_into', 'merged_at', 'is_archived'] THEN
    RAISE EXCEPTION 'jamais hérités : colonne interdite dans le patch (%)', r -> 'patch';
  END IF;
  RAISE NOTICE 'tâche 1 · sort des champs : ok';
END $$;

-- ══ TÂCHE 2 ═══════════════════════════════════════════════════════════════════

-- Numéros de contrat au-delà de ceux de la photo (cinq chiffres : lpad tronque au-delà).
SELECT setval('majordhome.contract_number_seq', 90000);

-- Se mettre à la place d'un membre (NULL = personne). Le rôle se change dans le bloc appelant.
CREATE OR REPLACE FUNCTION public.zz_comme(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
END $$;

-- Garnit une fiche : contrat, appareil et intervention (par le projet), RDV à venir, projet, chantier, certificat.
CREATE OR REPLACE FUNCTION public.zz_garnir(p_client uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c majordhome.clients; v_mdh uuid; v_contrat uuid; v_equip uuid; v_interv uuid; v_rdv uuid; v_lead uuid; v_chantier uuid; v_cert uuid;
BEGIN
  SELECT * INTO c FROM majordhome.clients WHERE id = p_client;
  SELECT id INTO v_mdh FROM majordhome.organizations WHERE core_org_id = c.org_id;
  INSERT INTO majordhome.contracts (org_id, client_id) VALUES (c.org_id, c.id) RETURNING id INTO v_contrat;
  INSERT INTO majordhome.equipments (project_id, category) VALUES (c.project_id, 'poele') RETURNING id INTO v_equip;
  INSERT INTO majordhome.interventions (project_id) VALUES (c.project_id) RETURNING id INTO v_interv;
  INSERT INTO majordhome.appointments (org_id, client_id, scheduled_date, scheduled_start)
  VALUES (v_mdh, c.id, current_date + 7, '09:00') RETURNING id INTO v_rdv;
  INSERT INTO majordhome.leads (org_id, client_id, project_id) VALUES (c.org_id, c.id, c.project_id) RETURNING id INTO v_lead;
  INSERT INTO majordhome.chantiers (org_id, lead_id, client_id) VALUES (c.org_id, v_lead, c.id) RETURNING id INTO v_chantier;
  INSERT INTO majordhome.certificats (intervention_id, client_id, org_id, equipement_type, technicien_nom, date_intervention, reference)
  VALUES (v_interv, c.id, c.org_id, 'poele', 'ZZ', current_date, 'ZZ-' || gen_random_uuid()) RETURNING id INTO v_cert;
  RETURN jsonb_build_object('contrat', v_contrat, 'appareil', v_equip, 'intervention', v_interv, 'rdv', v_rdv,
                            'projet', v_lead, 'chantier', v_chantier, 'certificat', v_cert);
END $$;

-- Lignes qui citent encore une fiche (ou son projet) dans les tables à déplacer.
CREATE OR REPLACE FUNCTION public.zz_restes(p_client uuid) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE c majordhome.clients; t record; n int; v text[] := '{}';
BEGIN
  SELECT * INTO c FROM majordhome.clients WHERE id = p_client;
  FOR t IN SELECT * FROM majordhome.client_merge_cibles() WHERE mode = 'deplacer' LOOP
    CONTINUE WHEN to_regclass('majordhome.' || quote_ident(t.tbl)) IS NULL;
    EXECUTE format('SELECT count(*) FROM majordhome.%I WHERE %I = $1', t.tbl, t.col)
       INTO n USING CASE t.cle WHEN 'client' THEN c.id ELSE c.project_id END;
    IF n > 0 THEN v := v || (t.tbl || '.' || t.col || '=' || n); END IF;
  END LOOP;
  RETURN v;
END $$;

-- ── 5. Droits et garde ────────────────────────────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_b constant uuid := '62cd2073-96e0-4300-adae-4c1bb8934546';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  v_tl uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'team_leader');
  v_admin_b uuid;
  s uuid; a uuid; b uuid; f text; v_appel text;
BEGIN
  SELECT m.user_id INTO v_admin_b FROM core.organization_members m
   WHERE m.org_id = v_b AND m.role = 'org_admin' AND m.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM core.organization_members x WHERE x.org_id = v_a AND x.user_id = m.user_id)
   ORDER BY m.user_id LIMIT 1;
  IF v_admin_b IS NULL THEN RAISE EXCEPTION 'photo sans administrateur de Cimaj étranger à Mayer'; END IF;

  FOREACH f IN ARRAY ARRAY['majordhome.client_merge_cibles()', 'majordhome.client_merge_fk_inconnues()',
      'majordhome.client_merge_calcul(majordhome.clients, majordhome.clients)', 'majordhome.client_merge_comptes(majordhome.clients)',
      'majordhome.client_merge_refus(majordhome.clients, majordhome.clients)', 'majordhome.client_merge_lire(uuid, uuid, boolean)',
      'majordhome.client_merge_sauf(regclass, text)', 'majordhome.client_merge_norm(text)', 'majordhome.client_merge_tel(text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% : exécutable par anon ou authenticated', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.client_merge_preview(uuid, uuid)', 'public.client_merge(uuid, uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '% : exécutable par anon', f; END IF;
    IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '% : fermée à authenticated', f; END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure) IS NOT TRUE THEN RAISE EXCEPTION '% : pas SECURITY DEFINER', f; END IF;
  END LOOP;
  IF to_regprocedure('majordhome.merge_dedup_pair(uuid)') IS NOT NULL THEN RAISE EXCEPTION 'merge_dedup_pair (mai 2026, sans garde) existe encore'; END IF;

  s := public.zz_fiche(v_a, '{"last_name":"Droits"}'); a := public.zz_fiche(v_a, '{"last_name":"Droits"}');
  b := public.zz_fiche(v_b, '{"last_name":"Droits"}');

  FOREACH f IN ARRAY ARRAY['client_merge_preview', 'client_merge'] LOOP
    v_appel := 'SELECT public.' || f || '(%L, %L)';
    -- personne
    PERFORM public.zz_comme(NULL); SET LOCAL ROLE authenticated;
    PERFORM public.zz_assert_erreur(format(v_appel, s, a), 'unauthenticated', '42501');
    -- responsable de l'organisation
    PERFORM public.zz_comme(v_tl);
    PERFORM public.zz_assert_erreur(format(v_appel, s, a), 'org_admin_required', '42501');
    -- administrateur d'une autre organisation
    PERFORM public.zz_comme(v_admin_b);
    PERFORM public.zz_assert_erreur(format(v_appel, s, a), 'org_admin_required', '42501');
    -- administrateur, mais l'une des deux fiches est d'une autre organisation (dans les deux sens)
    PERFORM public.zz_comme(v_admin);
    PERFORM public.zz_assert_erreur(format(v_appel, s, b), 'autre_organisation', '42501');
    PERFORM public.zz_assert_erreur(format(v_appel, b, s), 'org_admin_required', '42501');
    -- paire mal formée, fiche inconnue
    PERFORM public.zz_assert_erreur(format(v_appel, s, s), 'paire_invalide', '22023');
    PERFORM public.zz_assert_erreur(format('SELECT public.' || f || '(%L, NULL)', s), 'paire_invalide', '22023');
    PERFORM public.zz_assert_erreur(format(v_appel, s, gen_random_uuid()), 'fiche_introuvable', 'P0002');
    SET LOCAL ROLE postgres;
    -- administrateur dont l'adhésion n'est plus active
    UPDATE core.organization_members SET status = 'suspended' WHERE org_id = v_a AND user_id = v_admin;
    SET LOCAL ROLE authenticated;
    PERFORM public.zz_assert_erreur(format(v_appel, s, a), 'org_admin_required', '42501');
    SET LOCAL ROLE postgres;
    UPDATE core.organization_members SET status = 'active' WHERE org_id = v_a AND user_id = v_admin;
  END LOOP;

  IF EXISTS (SELECT 1 FROM majordhome.clients WHERE id IN (s, a, b) AND (merged_into IS NOT NULL OR is_archived)) THEN
    RAISE EXCEPTION 'droits : un appel refusé a écrit';
  END IF;
  RAISE NOTICE 'tâche 2 · droits et garde : ok';
END $$;

-- ── 6. Cas simple, aperçu = fusion, rejeu ─────────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  s uuid; a uuid; g jsonb; ap jsonb; r jsonb;
  cs majordhome.clients; av majordhome.clients; ca majordhome.clients; apres majordhome.clients;
  h majordhome.dedup_merge_history; t0 timestamptz; v_ms numeric; v text[]; n int; v_attendu jsonb;
BEGIN
  s := public.zz_fiche(v_a, '{"last_name":"Durand","phone":"0611111111"}');
  a := public.zz_fiche(v_a, '{"last_name":"DURAND","first_name":"Jean","email":"a@exemple.fr","phone":"0733333333","phone_secondary":"0744444444","address":"1 rue A","postal_code":"81000","city":"Albi"}');
  UPDATE majordhome.clients SET parrainage_code = 'ZZPAR1', pellets_total_token = 'zz-jeton-1', auth_user_id = gen_random_uuid(),
         tags = ARRAY['x'], notes = 'note a', internal_notes = 'interne a' WHERE id = a;
  g := public.zz_garnir(a);
  SELECT * INTO cs FROM majordhome.clients WHERE id = s;
  SELECT * INTO av FROM majordhome.clients WHERE id = a;

  PERFORM public.zz_comme(v_admin); SET LOCAL ROLE authenticated;
  ap := public.client_merge_preview(s, a);
  t0 := clock_timestamp();
  r := public.client_merge(s, a);
  v_ms := round((extract(epoch FROM clock_timestamp() - t0) * 1000)::numeric, 1);
  SET LOCAL ROLE postgres;

  -- aperçu
  IF ap -> 'refus' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'cas simple : refus inattendus (%)', ap -> 'refus'; END IF;
  IF ap -> 'comptes_absorbee' IS DISTINCT FROM jsonb_build_object('contrats', 1, 'contrat_actif', true, 'equipements', 1, 'interventions', 1,
       'rdv', 1, 'rdv_a_venir', 1, 'projets', 1, 'chantiers', 1, 'devis', 0, 'factures', 0, 'certificats', 1, 'emails', 0, 'sms', 0) THEN
    RAISE EXCEPTION 'cas simple : comptes de la fiche absorbée (%)', ap -> 'comptes_absorbee';
  END IF;
  IF (ap #>> '{comptes_survivant,contrats}')::int <> 0 OR (ap #>> '{comptes_survivant,contrat_actif}')::boolean THEN
    RAISE EXCEPTION 'cas simple : comptes de la fiche qui reste (%)', ap -> 'comptes_survivant';
  END IF;
  IF ap #>> '{survivor,id}' IS DISTINCT FROM s::text OR ap #>> '{absorbed,email}' IS DISTINCT FROM 'a@exemple.fr'
     OR ap #>> '{absorbed,client_number}' IS DISTINCT FROM av.client_number THEN RAISE EXCEPTION 'cas simple : fiches de l''aperçu (%)', ap; END IF;
  IF ap -> 'pennylane' IS DISTINCT FROM '{"survivant":null,"absorbee":null}'::jsonb THEN RAISE EXCEPTION 'cas simple : Pennylane de l''aperçu (%)', ap -> 'pennylane'; END IF;

  -- plus rien ne cite la fiche absorbée ni son projet
  v := public.zz_restes(a);
  IF array_length(v, 1) IS NOT NULL THEN RAISE EXCEPTION 'cas simple : lignes restées sur la fiche absorbée : %', v; END IF;
  -- le contrat a suivi et n'est pas archivé
  IF (SELECT client_id FROM majordhome.contracts WHERE id = (g ->> 'contrat')::uuid) IS DISTINCT FROM s
     OR (SELECT status::text FROM majordhome.contracts WHERE id = (g ->> 'contrat')::uuid) IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'cas simple : contrat non déplacé ou archivé';
  END IF;
  IF (SELECT project_id FROM majordhome.equipments WHERE id = (g ->> 'appareil')::uuid) IS DISTINCT FROM cs.project_id
     OR (SELECT project_id FROM majordhome.interventions WHERE id = (g ->> 'intervention')::uuid) IS DISTINCT FROM cs.project_id THEN
    RAISE EXCEPTION 'cas simple : appareil ou intervention restés sur l''ancien projet';
  END IF;

  -- retour
  v_attendu := jsonb_build_object('contracts.client_id', 1, 'appointments.client_id', 1, 'leads.client_id', 1, 'chantiers.client_id', 1,
    'certificats.client_id', 1, 'equipments.project_id', 1, 'interventions.project_id', 1, 'leads.project_id', 1);
  IF r -> 'deplacees' IS DISTINCT FROM v_attendu THEN RAISE EXCEPTION 'cas simple : déplacées % (attendu %)', r -> 'deplacees', v_attendu; END IF;
  IF r -> 'laissees' IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'cas simple : laissées (%)', r -> 'laissees'; END IF;
  IF r ->> 'survivor_id' IS DISTINCT FROM s::text OR r ->> 'absorbed_id' IS DISTINCT FROM a::text OR r ->> 'pennylane' IS DISTINCT FROM 'aucun' THEN
    RAISE EXCEPTION 'cas simple : retour (%)', r;
  END IF;
  IF NOT (r -> 'herites' @> '["first_name","email","phone_secondary","address","city","auth_user_id","parrainage_code"]'::jsonb)
     OR r -> 'herites' @> '["internal_notes"]'::jsonb THEN RAISE EXCEPTION 'cas simple : hérités (%)', r -> 'herites'; END IF;

  -- aperçu = fusion : la fiche qui reste est exactement la fiche d'avant + le patch de l'aperçu
  SELECT * INTO apres FROM majordhome.clients WHERE id = s;
  IF to_jsonb(apres) - 'updated_at' IS DISTINCT FROM to_jsonb(jsonb_populate_record(cs, ap #> '{calcul,patch}')) - 'updated_at' THEN
    RAISE EXCEPTION 'aperçu ≠ fusion : % / %', to_jsonb(apres) - 'updated_at', to_jsonb(jsonb_populate_record(cs, ap #> '{calcul,patch}')) - 'updated_at';
  END IF;
  IF apres.first_name IS DISTINCT FROM 'Jean' OR apres.last_name IS DISTINCT FROM 'Durand' OR apres.email IS DISTINCT FROM 'a@exemple.fr'
     OR apres.phone IS DISTINCT FROM '0611111111' OR apres.phone_secondary IS DISTINCT FROM '0733333333'
     OR apres.auth_user_id IS DISTINCT FROM av.auth_user_id OR apres.parrainage_code IS DISTINCT FROM 'ZZPAR1'
     OR apres.pellets_total_token IS DISTINCT FROM 'zz-jeton-1' OR apres.notes IS DISTINCT FROM 'note a'
     OR apres.internal_notes NOT LIKE 'interne a' || E'\n\n' || '[Fiche ' || av.client_number || ' fusionnée le %] Tél. : 0744444444' THEN
    RAISE EXCEPTION 'cas simple : fiche qui reste (%)', to_jsonb(apres);
  END IF;
  IF apres.is_archived OR apres.merged_into IS NOT NULL THEN RAISE EXCEPTION 'cas simple : fiche qui reste archivée ou marquée'; END IF;

  -- la fiche absorbée
  SELECT * INTO ca FROM majordhome.clients WHERE id = a;
  IF ca.is_archived IS NOT TRUE OR ca.archived_at IS NULL OR ca.merged_into IS DISTINCT FROM s OR ca.merged_at IS NULL
     OR ca.email IS NOT NULL OR ca.phone IS NOT NULL OR ca.phone_secondary IS NOT NULL
     OR ca.auth_user_id IS NOT NULL OR ca.parrainage_code IS NOT NULL OR ca.pellets_total_token IS NOT NULL
     OR ca.internal_notes NOT LIKE 'interne a' || E'\n\n' || '[Fusionnée dans ' || cs.client_number || ' le %]'
     OR ca.last_name IS DISTINCT FROM 'DURAND' OR ca.address IS DISTINCT FROM '1 rue A' THEN
    RAISE EXCEPTION 'cas simple : fiche absorbée (%)', to_jsonb(ca);
  END IF;

  -- l'instantané
  SELECT count(*) INTO n FROM majordhome.dedup_merge_history WHERE duplicate_client_id = a;
  IF n <> 1 THEN RAISE EXCEPTION 'cas simple : % ligne(s) d''historique', n; END IF;
  SELECT * INTO h FROM majordhome.dedup_merge_history WHERE duplicate_client_id = a;
  IF h.org_id IS DISTINCT FROM v_a OR h.canonical_client_id IS DISTINCT FROM s OR h.duplicate_project_id IS DISTINCT FROM av.project_id
     OR h.merged_by IS DISTINCT FROM v_admin OR h.merge_strategy IS DISTINCT FROM 'manuel'
     OR h.duplicate_snapshot IS DISTINCT FROM to_jsonb(av) OR h.canonical_before - 'updated_at' IS DISTINCT FROM to_jsonb(cs) - 'updated_at'
     OR h.fk_migration #> '{deplacees,contracts.client_id}' IS DISTINCT FROM jsonb_build_array(g ->> 'contrat')
     OR h.fk_migration #> '{deplacees,equipments.project_id}' IS DISTINCT FROM jsonb_build_array(g ->> 'appareil')
     OR h.fk_migration #> '{deplacees,interventions.project_id}' IS DISTINCT FROM jsonb_build_array(g ->> 'intervention')
     OR h.fk_migration -> 'patch' IS DISTINCT FROM ap #> '{calcul,patch}' OR h.fk_migration ->> 'pennylane' IS DISTINCT FROM 'aucun' THEN
    RAISE EXCEPTION 'cas simple : instantané (%)', to_jsonb(h) - 'duplicate_snapshot' - 'canonical_before';
  END IF;

  IF v_ms >= 2000 THEN RAISE EXCEPTION 'cas simple : fusion en % ms (plafond 2 000)', v_ms; END IF;

  -- rejeu : refusé, rien ne bouge ; l'inverse aussi
  PERFORM public.zz_comme(v_admin); SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'deja_fusionnee', 'P0001');
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', a, s), 'survivant_archive', 'P0001');
  r := public.client_merge_preview(s, a);
  SET LOCAL ROLE postgres;
  IF r -> 'refus' IS DISTINCT FROM '["deja_fusionnee"]'::jsonb THEN RAISE EXCEPTION 'rejeu : refus de l''aperçu (%)', r -> 'refus'; END IF;
  SELECT count(*) INTO n FROM majordhome.dedup_merge_history WHERE duplicate_client_id IN (a, s) OR canonical_client_id = a;
  IF n <> 1 THEN RAISE EXCEPTION 'rejeu : l''historique a bougé (%)', n; END IF;
  IF (SELECT to_jsonb(c) FROM majordhome.clients c WHERE id = s) IS DISTINCT FROM to_jsonb(apres) THEN RAISE EXCEPTION 'rejeu : la fiche qui reste a bougé'; END IF;
  RAISE NOTICE 'tâche 2 · cas simple, aperçu = fusion, rejeu : ok (fusion en % ms)', v_ms;
END $$;

-- ── 7. Refus ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  s uuid; a uuid; x uuid; r jsonb; n int;
BEGIN
  -- refus rejugés à la fusion : aperçu sans refus, puis un contrat apparaît sur la fiche qui reste
  s := public.zz_fiche(v_a, '{"last_name":"Refus"}'); a := public.zz_fiche(v_a, '{"last_name":"Refus"}');
  INSERT INTO majordhome.contracts (org_id, client_id) VALUES (v_a, a);
  PERFORM public.zz_comme(v_admin); SET LOCAL ROLE authenticated;
  r := public.client_merge_preview(s, a);
  SET LOCAL ROLE postgres;
  IF r -> 'refus' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'refus rejugés : aperçu (%)', r -> 'refus'; END IF;
  INSERT INTO majordhome.contracts (org_id, client_id, status) VALUES (v_a, s, 'cancelled');
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'deux_contrats', 'P0001');
  SET LOCAL ROLE postgres;
  SELECT count(*) INTO n FROM majordhome.dedup_merge_history WHERE duplicate_client_id = a;
  IF n <> 0 OR EXISTS (SELECT 1 FROM majordhome.clients WHERE id IN (s, a) AND (merged_into IS NOT NULL OR is_archived))
     OR (SELECT count(*) FROM majordhome.contracts WHERE client_id = a) <> 1 THEN
    RAISE EXCEPTION 'refus rejugés : une fusion refusée a écrit';
  END IF;

  -- deux comptes du portail en plus : l'aperçu les rend tous, dans l'ordre ; la fusion lève le premier
  UPDATE majordhome.clients SET auth_user_id = gen_random_uuid() WHERE id IN (s, a);
  SET LOCAL ROLE authenticated;
  r := public.client_merge_preview(s, a);
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'deux_contrats', 'P0001');
  SET LOCAL ROLE postgres;
  IF r -> 'refus' IS DISTINCT FROM '["deux_contrats","deux_comptes_portail"]'::jsonb THEN RAISE EXCEPTION 'refus : liste et ordre (%)', r -> 'refus'; END IF;
  DELETE FROM majordhome.contracts WHERE client_id IN (s, a);
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'deux_comptes_portail', 'P0001');
  SET LOCAL ROLE postgres;
  UPDATE majordhome.clients SET auth_user_id = NULL WHERE id = a;

  -- fiche qui reste archivée
  UPDATE majordhome.clients SET is_archived = true, archived_at = now() WHERE id = s;
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'survivant_archive', 'P0001');
  SET LOCAL ROLE postgres;
  UPDATE majordhome.clients SET is_archived = false, archived_at = NULL WHERE id = s;

  -- deux clients Pennylane différents
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'client', s, 900001), (v_a, 'client', a, 900002);
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'pennylane_deux_clients', 'P0001');
  r := public.client_merge_preview(s, a);
  SET LOCAL ROLE postgres;
  IF r -> 'pennylane' IS DISTINCT FROM '{"survivant":900001,"absorbee":900002}'::jsonb THEN RAISE EXCEPTION 'refus : Pennylane de l''aperçu (%)', r -> 'pennylane'; END IF;
  DELETE FROM majordhome.pennylane_sync WHERE local_id IN (s, a);

  -- rapport d'intervention SAV archivé sous le projet de la fiche absorbée
  INSERT INTO majordhome.interventions (project_id, metadata)
  VALUES ((SELECT project_id FROM majordhome.clients WHERE id = a), '{"rapport_sav":{"path":"x"}}') RETURNING id INTO x;
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'rapport_sav_archive', 'P0001');
  SET LOCAL ROLE postgres;
  DELETE FROM majordhome.interventions WHERE id = x;

  -- facture émise par Majord'home : figée, elle ne change pas de client (un brouillon, lui, suit)
  INSERT INTO majordhome.invoices (org_id, client_id, status, number, issued_at, invoice_date)
  VALUES (v_a, a, 'issued', 'ZZ-FUSION-1', now(), current_date) RETURNING id INTO x;
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'facture_emise', 'P0001');
  SET LOCAL ROLE postgres;
  DELETE FROM majordhome.invoices WHERE id = x;

  -- une table que la liste des cibles ne connaît pas
  CREATE TABLE majordhome.zz_fk_inconnue (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid REFERENCES majordhome.clients(id));
  SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'fk_inconnue', 'P0001');
  r := public.client_merge_preview(s, a);
  SET LOCAL ROLE postgres;
  IF r -> 'refus' IS DISTINCT FROM '["fk_inconnue"]'::jsonb THEN RAISE EXCEPTION 'refus : fk_inconnue absente de l''aperçu (%)', r -> 'refus'; END IF;
  DROP TABLE majordhome.zz_fk_inconnue;

  -- aucun de ces refus n'a écrit ; la paire fusionne une fois les obstacles levés
  IF EXISTS (SELECT 1 FROM majordhome.clients WHERE id IN (s, a) AND (merged_into IS NOT NULL OR is_archived))
     OR EXISTS (SELECT 1 FROM majordhome.dedup_merge_history WHERE duplicate_client_id = a) THEN
    RAISE EXCEPTION 'refus : une fusion refusée a écrit';
  END IF;
  INSERT INTO majordhome.invoices (org_id, client_id) VALUES (v_a, a) RETURNING id INTO x;   -- brouillon
  SET LOCAL ROLE authenticated;
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF (SELECT client_id FROM majordhome.invoices WHERE id = x) IS DISTINCT FROM s THEN RAISE EXCEPTION 'refus : le brouillon de facture n''a pas suivi'; END IF;
  RAISE NOTICE 'tâche 2 · refus : ok';
END $$;

-- ── 8. Pennylane ──────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  s uuid; a uuid; r jsonb; ap jsonb;
BEGIN
  -- même client Pennylane des deux côtés
  s := public.zz_fiche(v_a, '{"last_name":"PL"}'); a := public.zz_fiche(v_a, '{"last_name":"PL"}');
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'client', s, 910001), (v_a, 'client', a, 910001);
  UPDATE majordhome.clients SET pennylane_account_number = '411ZZA' WHERE id = a;
  PERFORM public.zz_comme(v_admin); SET LOCAL ROLE authenticated;
  ap := public.client_merge_preview(s, a);
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF ap -> 'refus' IS DISTINCT FROM '[]'::jsonb OR ap -> 'pennylane' IS DISTINCT FROM '{"survivant":910001,"absorbee":910001}'::jsonb THEN
    RAISE EXCEPTION 'Pennylane, même client : aperçu (%)', ap;
  END IF;
  IF r ->> 'pennylane' IS DISTINCT FROM 'meme_client' OR EXISTS (SELECT 1 FROM majordhome.pennylane_sync WHERE local_id = a)
     OR (SELECT count(*) FROM majordhome.pennylane_sync WHERE local_id = s AND entity_type = 'client' AND pennylane_id = 910001) <> 1
     OR (SELECT pennylane_account_number FROM majordhome.clients WHERE id = s) IS DISTINCT FROM '411ZZA'
     OR (SELECT pennylane_account_number FROM majordhome.clients WHERE id = a) IS NOT NULL THEN
    RAISE EXCEPTION 'Pennylane, même client : % / %', r, (SELECT jsonb_agg(to_jsonb(p)) FROM majordhome.pennylane_sync p WHERE local_id IN (s, a));
  END IF;

  -- lien du seul côté absorbé : il passe à la fiche qui reste
  s := public.zz_fiche(v_a, '{"last_name":"PL"}'); a := public.zz_fiche(v_a, '{"last_name":"PL"}');
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'client', a, 910002);
  UPDATE majordhome.clients SET pennylane_account_number = '411ZZB' WHERE id = a;
  SET LOCAL ROLE authenticated;
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF r ->> 'pennylane' IS DISTINCT FROM 'repris' OR EXISTS (SELECT 1 FROM majordhome.pennylane_sync WHERE local_id = a)
     OR (SELECT pennylane_id FROM majordhome.pennylane_sync WHERE local_id = s AND entity_type = 'client') IS DISTINCT FROM 910002
     OR (SELECT pennylane_account_number FROM majordhome.clients WHERE id = s) IS DISTINCT FROM '411ZZB'
     OR (SELECT pennylane_account_number FROM majordhome.clients WHERE id = a) IS NOT NULL THEN
    RAISE EXCEPTION 'Pennylane, repris : %', r;
  END IF;

  -- lien du seul côté qui reste : rien ne bouge
  s := public.zz_fiche(v_a, '{"last_name":"PL"}'); a := public.zz_fiche(v_a, '{"last_name":"PL"}');
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'client', s, 910003);
  UPDATE majordhome.clients SET pennylane_account_number = '411ZZC' WHERE id = s;
  -- une ligne d'un autre type rangée sous le même identifiant n'est pas un lien de client
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'quote', a, 910004);
  SET LOCAL ROLE authenticated;
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF r ->> 'pennylane' IS DISTINCT FROM 'garde'
     OR (SELECT pennylane_id FROM majordhome.pennylane_sync WHERE local_id = s AND entity_type = 'client') IS DISTINCT FROM 910003
     OR (SELECT pennylane_account_number FROM majordhome.clients WHERE id = s) IS DISTINCT FROM '411ZZC'
     OR NOT EXISTS (SELECT 1 FROM majordhome.pennylane_sync WHERE local_id = a AND entity_type = 'quote') THEN
    RAISE EXCEPTION 'Pennylane, gardé : %', r;
  END IF;
  RAISE NOTICE 'tâche 2 · Pennylane : ok';
END $$;

-- ── 9. Absorbée déjà archivée, chaîne, liens entre fiches, paire en attente, clés uniques ──
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  fa uuid; fb uuid; fc uuid; fd uuid; s uuid; a uuid; r jsonb; v_paire uuid; v_date timestamptz := '2026-01-15 10:00:00+00'; v_sauf text;
BEGIN
  PERFORM public.zz_comme(v_admin);

  -- absorbée déjà archivée : elle se fusionne, sa date d'archivage d'origine est gardée
  s := public.zz_fiche(v_a, '{"last_name":"Arch"}'); a := public.zz_fiche(v_a, '{"last_name":"Arch","is_archived":true}');
  UPDATE majordhome.clients SET archived_at = v_date WHERE id = a;
  SET LOCAL ROLE authenticated;
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF (SELECT archived_at FROM majordhome.clients WHERE id = a) IS DISTINCT FROM v_date
     OR (SELECT merged_into FROM majordhome.clients WHERE id = a) IS DISTINCT FROM s THEN RAISE EXCEPTION 'absorbée archivée : date d''archivage perdue ou fusion absente'; END IF;

  -- chaîne : A absorbe B, puis C absorbe A ⇒ B pointe sur C
  fa := public.zz_fiche(v_a, '{"last_name":"Chaine"}'); fb := public.zz_fiche(v_a, '{"last_name":"Chaine"}');
  fc := public.zz_fiche(v_a, '{"last_name":"Chaine"}'); fd := public.zz_fiche(v_a, '{"last_name":"Filleul"}');
  -- liens entre fiches : un filleul de A le suit ; C, filleule de A, ne devient pas sa propre marraine
  UPDATE majordhome.clients SET parrain_id = fa, owner_client_id = fa WHERE id IN (fc, fd);
  SET LOCAL ROLE authenticated;
  PERFORM public.client_merge(fa, fb);
  r := public.client_merge(fc, fa);
  SET LOCAL ROLE postgres;
  IF (SELECT merged_into FROM majordhome.clients WHERE id = fb) IS DISTINCT FROM fc
     OR (SELECT merged_into FROM majordhome.clients WHERE id = fa) IS DISTINCT FROM fc THEN RAISE EXCEPTION 'chaîne : B ou A ne pointe pas sur C'; END IF;
  IF (r #>> '{deplacees,clients.merged_into}')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'chaîne : retour (%)', r -> 'deplacees'; END IF;
  IF (SELECT parrain_id FROM majordhome.clients WHERE id = fd) IS DISTINCT FROM fc
     OR (SELECT owner_client_id FROM majordhome.clients WHERE id = fd) IS DISTINCT FROM fc THEN RAISE EXCEPTION 'liens : le filleul n''a pas suivi'; END IF;
  IF (SELECT parrain_id FROM majordhome.clients WHERE id = fc) IS NOT NULL
     OR (SELECT owner_client_id FROM majordhome.clients WHERE id = fc) IS NOT NULL THEN RAISE EXCEPTION 'liens : la fiche qui reste pointe sur elle-même'; END IF;

  -- paire en attente (rangée dans l'autre sens) : décidée par la fusion, citée par l'instantané
  s := public.zz_fiche(v_a, '{"last_name":"Paire"}'); a := public.zz_fiche(v_a, '{"last_name":"Paire"}');
  INSERT INTO majordhome.dedup_candidates (org_id, canonical_client_id, duplicate_client_id, match_criteria, confidence_score, auto_classification)
  VALUES (v_a, a, s, ARRAY['phone'], 90, 'arbitrate') RETURNING id INTO v_paire;
  SET LOCAL ROLE authenticated;
  PERFORM public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  IF NOT EXISTS (SELECT 1 FROM majordhome.dedup_candidates WHERE id = v_paire AND decision = 'merge' AND decided_by = v_admin
                   AND decided_at IS NOT NULL AND decision_reason = 'Fusion depuis la fiche client') THEN
    RAISE EXCEPTION 'paire en attente : non décidée (%)', (SELECT to_jsonb(d) FROM majordhome.dedup_candidates d WHERE id = v_paire);
  END IF;
  IF (SELECT pair_id FROM majordhome.dedup_merge_history WHERE duplicate_client_id = a) IS DISTINCT FROM v_paire THEN RAISE EXCEPTION 'paire en attente : absente de l''instantané'; END IF;

  -- clés uniques : une ligne qui heurterait une clé unique de la fiche qui reste n'est pas déplacée
  v_sauf := majordhome.client_merge_sauf('majordhome.contracts'::regclass, 'client_id');
  IF v_sauf IS DISTINCT FROM ' AND NOT EXISTS (SELECT 1 FROM majordhome.contracts x WHERE x.client_id = $1)' THEN RAISE EXCEPTION 'clés uniques : contrats (%)', v_sauf; END IF;
  CREATE TABLE majordhome.zz_unique (id uuid, project_id uuid, user_id uuid, UNIQUE (project_id, user_id));
  v_sauf := majordhome.client_merge_sauf('majordhome.zz_unique'::regclass, 'project_id');
  IF v_sauf IS DISTINCT FROM ' AND NOT EXISTS (SELECT 1 FROM majordhome.zz_unique x WHERE x.project_id = $1 AND x.user_id IS NOT DISTINCT FROM t.user_id)' THEN
    RAISE EXCEPTION 'clés uniques : clé composée (%)', v_sauf;
  END IF;
  DROP TABLE majordhome.zz_unique;
  IF majordhome.client_merge_sauf('majordhome.appointments'::regclass, 'client_id') IS DISTINCT FROM '' THEN RAISE EXCEPTION 'clés uniques : RDV sans clé unique attendus'; END IF;
  RAISE NOTICE 'tâche 2 · absorbée archivée, chaîne, liens, paire en attente, clés uniques : ok';
END $$;

-- ── 10. Constats de la relecture (2026-12-04) ─────────────────────────────────
DO $$
DECLARE
  v_a constant uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_admin uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'org_admin');
  v_tl uuid := public.zz_membre('3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', 'team_leader');
  r jsonb; ap jsonb; s uuid; a uuid; cs majordhome.clients; apres majordhome.clients; v text[];
BEGIN
  -- adresse : jamais un mélange de deux communes
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","city":"Albi"}'),
                                      public.zz_c('{"last_name":"D","address":"9 rue Z","postal_code":"31000","city":"Toulouse"}'));
  IF r -> 'patch' ?| ARRAY['address', 'postal_code', 'city'] OR NOT r -> 'non_repris' @> '[{"champ":"adresse","valeur":"9 rue Z 31000 Toulouse"}]' THEN
    RAISE EXCEPTION 'adresse : rue et code postal d''une autre ville hérités (%)', r;
  END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","postal_code":"81000","city":"Albi"}'),
                                      public.zz_c('{"last_name":"D","address":"9 rue Z","city":"Toulouse"}'));
  IF r -> 'patch' ? 'address' OR NOT r -> 'non_repris' @> '[{"champ":"adresse","valeur":"9 rue Z Toulouse"}]' THEN
    RAISE EXCEPTION 'adresse : rue d''une autre ville héritée sans code postal (%)', r;
  END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","city":"Albi"}'),
                                      public.zz_c('{"last_name":"D","postal_code":"31000","city":"Toulouse"}'));
  IF r -> 'patch' ? 'postal_code' OR NOT r -> 'non_repris' @> '[{"champ":"adresse","valeur":"31000 Toulouse"}]' THEN
    RAISE EXCEPTION 'adresse : code postal d''une autre ville hérité, ou adresse non notée (%)', r;
  END IF;
  r := majordhome.client_merge_calcul(
    public.zz_c('{"last_name":"D","address":"12 chemin du Moulin","postal_code":"81600","city":"Gaillac"}'),
    public.zz_c('{"last_name":"D","address":"12 Chemin du Moulin","postal_code":"82000","city":"Montauban","surface":90,"housing_type":"maison","access_instructions":"portail bleu"}'));
  IF r -> 'patch' ?| ARRAY['surface', 'housing_type', 'access_instructions'] OR NOT r -> 'non_repris' @> '[{"champ":"adresse"}]' THEN
    RAISE EXCEPTION 'adresse : logement d''une autre commune hérité à rue égale (%)', r;
  END IF;
  -- … mais une fiche incomplète se complète quand rien ne contredit
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","city":"Albi"}'),
                                      public.zz_c('{"last_name":"D","address":"9 rue Z","postal_code":"81000"}'));
  IF r #>> '{patch,address}' IS DISTINCT FROM '9 rue Z' OR r #>> '{patch,postal_code}' IS DISTINCT FROM '81000' OR r -> 'non_repris' @> '[{"champ":"adresse"}]' THEN
    RAISE EXCEPTION 'adresse : fiche incomplète non complétée (%)', r;
  END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","address":"1 rue A","postal_code":"81000","city":"Albi"}'),
                                      public.zz_c('{"last_name":"D","postal_code":"81000","city":"ALBI"}'));
  IF r -> 'non_repris' @> '[{"champ":"adresse"}]' THEN RAISE EXCEPTION 'adresse : même commune notée comme une autre adresse (%)', r; END IF;

  -- téléphone : deux numéros dans un champ ne se confondent pas avec le second
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","phone":"05 63 11 11 11"}'),
                                      public.zz_c('{"last_name":"D","phone":"06 12 34 56 78 / 05 63 11 11 11"}'));
  IF r #>> '{patch,phone_secondary}' IS DISTINCT FROM '06 12 34 56 78 / 05 63 11 11 11' THEN RAISE EXCEPTION 'téléphone : champ à deux numéros perdu (%)', r; END IF;

  -- compte client Pennylane : hérité s'il manque, annoncé par l'aperçu ; deux comptes différents = deux clients
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D"}'), public.zz_c('{"last_name":"D","pennylane_account_number":"411ZZA"}'));
  IF r #>> '{patch,pennylane_account_number}' IS DISTINCT FROM '411ZZA' THEN RAISE EXCEPTION '411 : non hérité (%)', r; END IF;
  r := majordhome.client_merge_calcul(public.zz_c('{"last_name":"D","pennylane_account_number":"411ZZS"}'), public.zz_c('{"last_name":"D","pennylane_account_number":"411ZZA"}'));
  IF r -> 'patch' ? 'pennylane_account_number' OR NOT r -> 'non_repris' @> '[{"champ":"pennylane_account_number","valeur":"411ZZA"}]' THEN
    RAISE EXCEPTION '411 : celui de la fiche qui reste écrasé, ou l''autre non noté (%)', r;
  END IF;

  s := public.zz_fiche(v_a, '{"last_name":"Compte"}'); a := public.zz_fiche(v_a, '{"last_name":"Compte"}');
  UPDATE majordhome.clients SET pennylane_account_number = '411ZZS' WHERE id = s;
  UPDATE majordhome.clients SET pennylane_account_number = '411ZZA' WHERE id = a;
  INSERT INTO majordhome.pennylane_sync (org_id, entity_type, local_id, pennylane_id) VALUES (v_a, 'client', a, 920001);
  PERFORM public.zz_comme(v_admin); SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('SELECT public.client_merge(%L, %L)', s, a), 'pennylane_deux_clients', 'P0001');
  SET LOCAL ROLE postgres;

  -- aperçu = fusion quand le lien Pennylane est repris ; l'envoi en attente de la fiche absorbée est abandonné
  UPDATE majordhome.clients SET pennylane_account_number = NULL WHERE id = s;
  UPDATE majordhome.pennylane_sync SET metadata = '{"pending_push":{"columns":["phone"]},"autre":1}' WHERE local_id = a;
  SELECT * INTO cs FROM majordhome.clients WHERE id = s;
  SET LOCAL ROLE authenticated;
  ap := public.client_merge_preview(s, a);
  r := public.client_merge(s, a);
  SET LOCAL ROLE postgres;
  SELECT * INTO apres FROM majordhome.clients WHERE id = s;
  IF r ->> 'pennylane' IS DISTINCT FROM 'repris' OR NOT r -> 'herites' @> '["pennylane_account_number"]'::jsonb
     OR apres.pennylane_account_number IS DISTINCT FROM '411ZZA'
     OR to_jsonb(apres) - 'updated_at' IS DISTINCT FROM to_jsonb(jsonb_populate_record(cs, ap #> '{calcul,patch}')) - 'updated_at' THEN
    RAISE EXCEPTION '411 repris : aperçu ≠ fusion (%)', r;
  END IF;
  IF (SELECT metadata FROM majordhome.pennylane_sync WHERE local_id = s AND entity_type = 'client') IS DISTINCT FROM '{"autre":1}'::jsonb THEN
    RAISE EXCEPTION '411 repris : envoi en attente non abandonné (%)', (SELECT metadata FROM majordhome.pennylane_sync WHERE local_id = s);
  END IF;

  -- une fiche fusionnée ne retrouve ni e-mail ni téléphone par la main d'un membre (aucun rapprochement
  -- automatique ne doit retomber sur elle) ; le reste de la fiche s'écrit toujours
  PERFORM public.zz_comme(v_tl); SET LOCAL ROLE authenticated;
  PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET email = %L WHERE id = %L', 'x@exemple.fr', a), 'fiche_fusionnee_garde', '42501');
  PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET phone = %L WHERE id = %L', '0600000000', a), 'fiche_fusionnee_garde', '42501');
  PERFORM public.zz_assert_erreur(format('UPDATE public.majordhome_clients SET phone_secondary = %L WHERE id = %L', '0600000000', a), 'fiche_fusionnee_garde', '42501');
  UPDATE public.majordhome_clients SET notes = 'vu' WHERE id = a;
  SET LOCAL ROLE postgres;

  -- search_path de toutes les fonctions de la fusion : fermé par pg_temp
  SELECT array_agg(p.oid::regprocedure::text) INTO v FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE ((n.nspname = 'majordhome' AND (p.proname LIKE 'client\_merge\_%' OR p.proname = 'clients_garde_fusion'))
          OR (n.nspname = 'public' AND p.proname IN ('client_merge', 'client_merge_preview')))
     AND NOT COALESCE(p.proconfig::text, '') ~ 'search_path=.*pg_temp';
  IF v IS NOT NULL THEN RAISE EXCEPTION 'search_path sans pg_temp : %', v; END IF;
  RAISE NOTICE 'tâche 2 · constats de la relecture : ok';
END $$;
