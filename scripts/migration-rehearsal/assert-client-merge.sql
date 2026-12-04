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
