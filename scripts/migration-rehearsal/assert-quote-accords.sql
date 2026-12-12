-- assert-quote-accords.sql — vérifie 20261216_1 (envoi d'un devis et accord en ligne) sur le cluster
-- de répétition. Autonome : crée ses cartes SAV et ses devis sur un client de la photo. Un écart lève
-- une exception ; tout est annulé à la fin.
--   node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261216_1_quote_accords.sql \
--     --assert scripts/migration-rehearsal/assert-quote-accords.sql

-- ── A. Structure et droits ──────────────────────────────────────────────────
DO $$
DECLARE
  n int;
  f text;
BEGIN
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.quote_accords'::regclass) IS NOT TRUE THEN
    RAISE EXCEPTION 'quote_accords sans RLS';
  END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'quote_accords';
  IF n <> 1 THEN RAISE EXCEPTION 'quote_accords : 1 policy attendue (lecture), % trouvée(s)', n; END IF;
  IF (SELECT cmd FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'quote_accords') <> 'SELECT' THEN
    RAISE EXCEPTION 'quote_accords : la seule policy doit être une lecture';
  END IF;

  FOREACH f IN ARRAY ARRAY['majordhome.quote_accords', 'public.majordhome_quote_accords', 'public.majordhome_quote_accord_detail'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') OR has_table_privilege('anon', f, 'INSERT')
       OR has_table_privilege('anon', f, 'UPDATE') OR has_table_privilege('anon', f, 'DELETE') THEN
      RAISE EXCEPTION '% ouvert à anon', f;
    END IF;
    IF has_table_privilege('authenticated', f, 'SELECT') IS NOT TRUE THEN RAISE EXCEPTION '% illisible par authenticated', f; END IF;
    IF has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE')
       OR has_table_privilege('authenticated', f, 'DELETE') THEN
      RAISE EXCEPTION '% : authenticated ne doit pas pouvoir écrire', f;
    END IF;
  END LOOP;

  SELECT count(*) INTO n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN ('majordhome_quote_accords', 'majordhome_quote_accord_detail') AND c.reloptions::text LIKE '%security_invoker=true%';
  IF n <> 2 THEN RAISE EXCEPTION 'security_invoker attendu sur 2 vues, trouvé %', n; END IF;
  -- La vue de liste ne porte ni l'image de la signature, ni l'adresse IP, ni le navigateur, ni la photo.
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'majordhome_quote_accords'
     AND column_name IN ('signature_png', 'ip', 'user_agent', 'photo', 'pdf_sha256');
  IF n <> 0 THEN RAISE EXCEPTION 'majordhome_quote_accords expose % colonne(s) réservée(s) au détail', n; END IF;

  FOREACH f IN ARRAY ARRAY[
    'public.quote_accord_contexte(uuid, boolean)',
    'public.quote_accord_envoyer(uuid, jsonb, uuid)',
    'public.quote_accord_repondre(uuid, jsonb)',
    'public.quote_accord_noter(uuid, jsonb, uuid)',
    'public.quote_accord_archiver(uuid, text)',
    'majordhome.quote_accord_effet_carte(uuid, jsonb)',
    'majordhome.quote_accord_ecrire_reponse(majordhome.quotes, text, jsonb)'
  ] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par anon', f; END IF;
    IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '% exécutable par authenticated', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.quote_accord_contexte(uuid, boolean)', 'public.quote_accord_envoyer(uuid, jsonb, uuid)',
    'public.quote_accord_repondre(uuid, jsonb)', 'public.quote_accord_noter(uuid, jsonb, uuid)',
    'public.quote_accord_archiver(uuid, text)'
  ] LOOP
    IF has_function_privilege('service_role', f, 'EXECUTE') IS NOT TRUE THEN RAISE EXCEPTION '% non exécutable par service_role', f; END IF;
  END LOOP;
  -- Le PDF d'un envoi ne se remplace ni ne se supprime depuis l'application (il fait preuve)
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname IN ('quotes_envois_no_update', 'quotes_envois_no_delete') AND permissive = 'RESTRICTIVE') <> 2 THEN
    RAISE EXCEPTION 'règles restrictives du dossier envois absentes';
  END IF;
  -- 20261216_2 : le devis signé (dossier accords) ne se dépose pas non plus depuis l'application
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname = 'quotes_accords_no_insert' AND permissive = 'RESTRICTIVE' AND cmd = 'INSERT')
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname IN ('quotes_envois_no_update', 'quotes_envois_no_delete') AND qual LIKE '%accords%') <> 2 THEN
    RAISE EXCEPTION 'règles restrictives du dossier accords absentes';
  END IF;
  IF has_function_privilege('authenticated', 'majordhome.quote_accord_empreinte(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'quote_accord_empreinte exécutable par authenticated';
  END IF;
  RAISE NOTICE 'assert-quote-accords A (structure, droits) : OK';
END $$;

-- ── B. Fonctionnel (annulé) ─────────────────────────────────────────────────
BEGIN;
SET LOCAL ROLE postgres;
DO $$
DECLARE
  v_client uuid; v_proj uuid; v_org uuid; v_admin uuid;
  v_carte_demande uuid; v_carte_planifie uuid; v_carte_note uuid;
  q_ok uuid := '88888888-0000-4000-8000-000000000001';      -- envoyé puis accepté
  q_planif uuid := '88888888-0000-4000-8000-000000000002';  -- carte déjà planifiée
  q_modif uuid := '88888888-0000-4000-8000-000000000003';   -- total changé après l'envoi
  q_envoye uuid := '88888888-0000-4000-8000-000000000004';  -- seulement envoyé : se supprime
  q_note uuid := '88888888-0000-4000-8000-000000000005';    -- accord noté par le bureau, jamais envoyé
  q_expire uuid := '88888888-0000-4000-8000-000000000006';  -- lien expiré
  e1 uuid := '99999999-0000-4000-8000-000000000001';
  e2 uuid := '99999999-0000-4000-8000-000000000002';
  v_sha text := repeat('a', 64);
  v_sig text := 'data:image/png;base64,' || repeat('A', 400);
  v_exp bigint := extract(epoch FROM now())::bigint + 86400;
  r jsonb; n int; s text; w text;

  -- Corps d'un envoi pour un devis donné (total en centimes fourni).
  v_photo jsonb := jsonb_build_object('objet', 'Essai');
BEGIN
  SELECT cl.id, cl.project_id INTO v_client, v_proj
    FROM majordhome.clients cl WHERE cl.project_id IS NOT NULL ORDER BY cl.created_at DESC LIMIT 1;
  IF v_client IS NULL THEN RAISE EXCEPTION 'aucun client avec projet dans la photo'; END IF;
  v_org := majordhome.project_org_id(v_proj);
  IF v_org IS NULL THEN RAISE EXCEPTION 'organisation du projet introuvable'; END IF;
  SELECT om.user_id INTO v_admin FROM core.organization_members om WHERE om.org_id = v_org AND om.role = 'org_admin' LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'aucun administrateur de l''organisation dans la photo'; END IF;

  INSERT INTO majordhome.interventions (id, project_id, client_id, intervention_type, status, workflow_status)
  VALUES (gen_random_uuid(), v_proj, v_client, 'sav', 'scheduled', 'demande') RETURNING id INTO v_carte_demande;
  INSERT INTO majordhome.interventions (id, project_id, client_id, intervention_type, status, workflow_status, devis_status)
  VALUES (gen_random_uuid(), v_proj, v_client, 'sav', 'scheduled', 'planifie', 'envoye') RETURNING id INTO v_carte_planifie;
  INSERT INTO majordhome.interventions (id, project_id, client_id, intervention_type, status, workflow_status)
  VALUES (gen_random_uuid(), v_proj, v_client, 'sav', 'scheduled', 'devis_envoye') RETURNING id INTO v_carte_note;

  INSERT INTO majordhome.quotes (id, org_id, quote_number, client_id, intervention_id, status, total_ht, total_ttc, notes_internes) VALUES
    (q_ok,     v_org, 'ESSAI-ACCORD-1', v_client, v_carte_demande,  'brouillon', 400, 480.00, 'NOTE-SECRETE'),
    (q_planif, v_org, 'ESSAI-ACCORD-2', v_client, v_carte_planifie, 'brouillon', 100, 120.00, NULL),
    (q_modif,  v_org, 'ESSAI-ACCORD-3', v_client, NULL,             'brouillon', 100, 120.00, NULL),
    (q_envoye, v_org, 'ESSAI-ACCORD-4', v_client, NULL,             'brouillon', 100, 120.00, NULL),
    (q_note,   v_org, 'ESSAI-ACCORD-5', v_client, v_carte_note,     'brouillon', 100, 120.00, NULL),
    (q_expire, v_org, 'ESSAI-ACCORD-6', v_client, NULL,             'brouillon', 100, 120.00, NULL);
  INSERT INTO majordhome.quote_lines (quote_id, sort_order, designation, quantity, unit_price_ht) VALUES (q_ok, 0, 'Ligne d''essai', 1, 400);

  -- ── Contexte : rien d'interne ne sort ────────────────────────────────────
  r := public.quote_accord_contexte(q_ok, false);
  IF r #>> '{devis,quote_number}' <> 'ESSAI-ACCORD-1' OR r #>> '{carte,workflow_status}' <> 'demande' OR r -> 'accord' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'contexte inattendu : %', r;
  END IF;
  IF r::text LIKE '%NOTE-SECRETE%' THEN RAISE EXCEPTION 'le contexte rend les notes internes'; END IF;
  IF public.quote_accord_contexte('88888888-0000-4000-8000-0000000000ff', false) IS NOT NULL THEN
    RAISE EXCEPTION 'contexte rendu pour un devis inconnu';
  END IF;

  -- ── Envoi : refus de forme, puis envoi ───────────────────────────────────
  r := public.quote_accord_envoyer(q_ok, jsonb_build_object('envoi_id', e1, 'canal', 'email', 'sent_to', 'a@example.test',
        'pdf_path', v_org || '/envois/' || q_ok || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 47900, 'lien_exp', v_exp), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'photo_incoherente' THEN RAISE EXCEPTION 'total différent accepté : %', r; END IF;
  r := public.quote_accord_envoyer(q_ok, jsonb_build_object('envoi_id', e1, 'canal', 'email',
        'pdf_path', 'ailleurs/envois/x.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 48000, 'lien_exp', v_exp), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'chemin hors du dossier accepté : %', r; END IF;

  r := public.quote_accord_envoyer(q_ok, jsonb_build_object('envoi_id', e1, 'canal', 'email', 'sent_to', ' a@example.test ',
        'pdf_path', v_org || '/envois/' || q_ok || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 48000, 'lien_exp', v_exp,
        'effet_carte', jsonb_build_object('devisStatus', 'envoye', 'workflow', 'devis_envoye')), v_admin);
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'envoi refusé : %', r; END IF;
  SELECT status INTO s FROM majordhome.quotes WHERE id = q_ok;
  SELECT workflow_status INTO w FROM majordhome.interventions WHERE id = v_carte_demande;
  IF s <> 'envoye' OR w <> 'devis_envoye' THEN RAISE EXCEPTION 'après envoi : devis %, carte %', s, w; END IF;
  IF (SELECT sent_to FROM majordhome.quote_accords WHERE quote_id = q_ok) <> 'a@example.test' THEN RAISE EXCEPTION 'adresse non nettoyée'; END IF;

  -- Première ouverture notée une fois
  PERFORM public.quote_accord_contexte(q_ok, true);
  IF (SELECT opened_at FROM majordhome.quote_accords WHERE quote_id = q_ok) IS NULL THEN RAISE EXCEPTION 'ouverture non notée'; END IF;

  -- Renvoi : nouvelle version, compteur à 2, ouverture remise à zéro
  r := public.quote_accord_envoyer(q_ok, jsonb_build_object('envoi_id', e2, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_ok || '/' || e2 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 48000, 'lien_exp', v_exp), v_admin);
  SELECT sent_count INTO n FROM majordhome.quote_accords WHERE quote_id = q_ok;
  IF n <> 2 OR (SELECT opened_at FROM majordhome.quote_accords WHERE quote_id = q_ok) IS NOT NULL THEN
    RAISE EXCEPTION 'renvoi : compteur % ou ouverture gardée', n;
  END IF;

  -- ── Réponse : ancienne version refusée, puis accord ──────────────────────
  r := public.quote_accord_repondre(q_ok, jsonb_build_object('envoi_id', e1, 'reponse', 'accepte', 'signataire_nom', 'Marie DURAND', 'signature_png', v_sig));
  IF r ->> 'code' IS DISTINCT FROM 'devis_modifie' THEN RAISE EXCEPTION 'réponse à une ancienne version acceptée : %', r; END IF;
  r := public.quote_accord_repondre(q_ok, jsonb_build_object('envoi_id', e2, 'reponse', 'accepte', 'signataire_nom', ' ', 'signature_png', v_sig));
  IF r ->> 'code' IS DISTINCT FROM 'nom_requis' THEN RAISE EXCEPTION 'accord sans nom accepté : %', r; END IF;
  r := public.quote_accord_repondre(q_ok, jsonb_build_object('envoi_id', e2, 'reponse', 'accepte', 'signataire_nom', 'Marie DURAND', 'signature_png', 'x'));
  IF r ->> 'code' IS DISTINCT FROM 'signature_requise' THEN RAISE EXCEPTION 'accord sans signature accepté : %', r; END IF;

  r := public.quote_accord_repondre(q_ok, jsonb_build_object('envoi_id', e2, 'reponse', 'accepte', 'signataire_nom', '  Marie DURAND ',
        'signature_png', v_sig, 'ip', '1.2.3.4', 'user_agent', 'Essai',
        'effet_carte', jsonb_build_object('devisStatus', 'accepte', 'workflow', 'pieces_commandees')));
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'accord refusé : %', r; END IF;
  SELECT status INTO s FROM majordhome.quotes WHERE id = q_ok;
  SELECT workflow_status INTO w FROM majordhome.interventions WHERE id = v_carte_demande;
  IF s <> 'accepte' OR w <> 'pieces_commandees' THEN RAISE EXCEPTION 'après accord : devis %, carte %', s, w; END IF;
  IF (SELECT accepted_at FROM majordhome.quotes WHERE id = q_ok) IS NULL THEN RAISE EXCEPTION 'accepted_at non posé'; END IF;
  IF (SELECT signataire_nom || '|' || origine || '|' || ip FROM majordhome.quote_accords WHERE quote_id = q_ok) <> 'Marie DURAND|client_en_ligne|1.2.3.4' THEN
    RAISE EXCEPTION 'preuve inattendue';
  END IF;

  -- Une seule réponse
  r := public.quote_accord_repondre(q_ok, jsonb_build_object('envoi_id', e2, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'deja_repondu' THEN RAISE EXCEPTION 'seconde réponse acceptée : %', r; END IF;
  IF (SELECT reponse FROM majordhome.quote_accords WHERE quote_id = q_ok) <> 'accepte' THEN RAISE EXCEPTION 'réponse réécrite'; END IF;
  r := public.quote_accord_envoyer(q_ok, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_ok || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 48000, 'lien_exp', v_exp), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'deja_repondu' THEN RAISE EXCEPTION 'renvoi après réponse accepté : %', r; END IF;
  r := public.quote_accord_noter(q_ok, jsonb_build_object('reponse', 'refuse', 'motif', 'telephone'), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'deja_repondu' THEN RAISE EXCEPTION 'note après réponse acceptée : %', r; END IF;

  -- ── Ligne figée, devis non supprimable ───────────────────────────────────
  BEGIN
    UPDATE majordhome.quote_accords SET signataire_nom = 'Autre' WHERE quote_id = q_ok;
    RAISE EXCEPTION 'réponse modifiée';
  EXCEPTION WHEN others THEN IF SQLERRM <> 'accord_fige' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM majordhome.quote_accords WHERE quote_id = q_ok;
    RAISE EXCEPTION 'réponse supprimée';
  EXCEPTION WHEN others THEN IF SQLERRM <> 'accord_fige' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM majordhome.quotes WHERE id = q_ok;
    RAISE EXCEPTION 'devis répondu supprimé';
  EXCEPTION WHEN others THEN IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  -- 20261216_3 : le contenu d'un devis qui porte une réponse ne se modifie plus (ni en-tête, ni lignes)
  BEGIN
    UPDATE majordhome.quotes SET subject = 'Après la signature', total_ttc = 999 WHERE id = q_ok;
    RAISE EXCEPTION 'contenu d''un devis répondu modifié';
  EXCEPTION WHEN others THEN IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO majordhome.quote_lines (quote_id, sort_order, designation, quantity, unit_price_ht) VALUES (q_ok, 9, 'Ajout après la signature', 1, 10);
    RAISE EXCEPTION 'ligne ajoutée à un devis répondu';
  EXCEPTION WHEN others THEN IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE majordhome.quote_lines SET unit_price_ht = 60 WHERE quote_id = q_ok;
    IF FOUND THEN RAISE EXCEPTION 'ligne d''un devis répondu modifiée'; END IF;
  EXCEPTION WHEN others THEN IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM majordhome.quote_lines WHERE quote_id = q_ok;
    IF FOUND THEN RAISE EXCEPTION 'ligne d''un devis répondu supprimée'; END IF;
  EXCEPTION WHEN others THEN IF SQLERRM <> 'devis_avec_reponse' THEN RAISE; END IF;
  END;
  -- Ce qui n'est pas son contenu reste modifiable : suivi Pennylane, rattachement d'article d'une ligne
  UPDATE majordhome.quotes SET pennylane_synced_at = now() WHERE id = q_ok;
  UPDATE majordhome.quote_lines SET catalog_item_id = NULL, supplier_id = NULL WHERE quote_id = q_ok;

  -- Le chemin du document archivé reste posable, sous le dossier de l'organisation seulement
  r := public.quote_accord_archiver(q_ok, 'ailleurs/accords/x.pdf');
  IF r ->> 'code' IS DISTINCT FROM 'parametres_invalides' THEN RAISE EXCEPTION 'archivage hors dossier accepté : %', r; END IF;
  r := public.quote_accord_archiver(q_ok, v_org || '/accords/' || q_ok || '/accord.pdf');
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'archivage refusé : %', r; END IF;

  -- ── Carte déjà planifiée : l'accord est écrit, la colonne ne recule pas ──
  PERFORM public.quote_accord_envoyer(q_planif, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_planif || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', v_exp,
        'effet_carte', jsonb_build_object('devisStatus', 'envoye', 'workflow', 'devis_envoye')), v_admin);
  r := public.quote_accord_repondre(q_planif, jsonb_build_object('envoi_id', e1, 'reponse', 'accepte', 'signataire_nom', 'Paul', 'signature_png', v_sig,
        'effet_carte', jsonb_build_object('devisStatus', 'accepte', 'workflow', 'pieces_commandees')));
  SELECT workflow_status, devis_status INTO w, s FROM majordhome.interventions WHERE id = v_carte_planifie;
  IF (r ->> 'ok')::boolean IS NOT TRUE OR w <> 'planifie' OR s <> 'accepte' THEN
    RAISE EXCEPTION 'carte planifiée : réponse %, colonne %, devis %', r, w, s;
  END IF;
  -- Une colonne que la règle ne connaît pas est ignorée
  PERFORM majordhome.quote_accord_effet_carte(v_carte_note, jsonb_build_object('workflow', 'facture'));
  IF (SELECT workflow_status FROM majordhome.interventions WHERE id = v_carte_note) <> 'devis_envoye' THEN RAISE EXCEPTION 'colonne inconnue écrite'; END IF;

  -- ── Total changé après l'envoi ───────────────────────────────────────────
  PERFORM public.quote_accord_envoyer(q_modif, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_modif || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', v_exp), v_admin);
  -- Contenu changé à total égal (objet, puis une ligne) : le client n'a pas lu cette version
  UPDATE majordhome.quotes SET subject = 'Autre objet' WHERE id = q_modif;
  r := public.quote_accord_repondre(q_modif, jsonb_build_object('envoi_id', e1, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'devis_modifie' THEN RAISE EXCEPTION 'réponse sur un devis à l''objet changé acceptée : %', r; END IF;
  -- 20261216_5 : le contexte rend les devis de la carte (aucun pour un devis sans carte)
  IF jsonb_array_length(public.quote_accord_contexte(q_planif, false) -> 'devis_carte') <> 1
     OR (public.quote_accord_contexte(q_planif, false) -> 'devis_carte' -> 0 ->> 'id') IS DISTINCT FROM q_planif::text
     OR jsonb_array_length(public.quote_accord_contexte(q_modif, false) -> 'devis_carte') <> 0 THEN
    RAISE EXCEPTION 'contexte : devis de la carte mal rendus';
  END IF;
  -- 20261216_4 : le contexte dit que le devis en base n'est plus celui qui a été envoyé
  IF (public.quote_accord_contexte(q_modif, false) ->> 'contenu_a_jour') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'contexte : devis modifié non signalé (%)', public.quote_accord_contexte(q_modif, false) -> 'contenu_a_jour';
  END IF;
  IF (public.quote_accord_contexte(q_planif, false) ->> 'contenu_a_jour') IS DISTINCT FROM 'true'
     OR (public.quote_accord_contexte(q_note, false) -> 'contenu_a_jour') IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'contexte : devis à jour ou jamais envoyé mal dit';
  END IF;
  PERFORM public.quote_accord_envoyer(q_modif, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_modif || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', v_exp), v_admin);
  INSERT INTO majordhome.quote_lines (quote_id, sort_order, designation, quantity, unit_price_ht) VALUES (q_modif, 1, 'Pièce ajoutée', 1, 0);
  r := public.quote_accord_repondre(q_modif, jsonb_build_object('envoi_id', e1, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'devis_modifie' THEN RAISE EXCEPTION 'réponse sur un devis aux lignes changées acceptée : %', r; END IF;
  -- Renvoyé tel qu'il est maintenant : la réponse repasse le contrôle du contenu (elle bute ensuite sur le total)
  PERFORM public.quote_accord_envoyer(q_modif, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_modif || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', v_exp), v_admin);
  UPDATE majordhome.quotes SET total_ttc = 150 WHERE id = q_modif;
  r := public.quote_accord_repondre(q_modif, jsonb_build_object('envoi_id', e1, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'devis_modifie' THEN RAISE EXCEPTION 'réponse sur un devis au total changé acceptée : %', r; END IF;

  -- ── Lien expiré ──────────────────────────────────────────────────────────
  PERFORM public.quote_accord_envoyer(q_expire, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_expire || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', extract(epoch FROM now())::bigint - 10), v_admin);
  r := public.quote_accord_repondre(q_expire, jsonb_build_object('envoi_id', e1, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'devis_expire' THEN RAISE EXCEPTION 'réponse après expiration acceptée : %', r; END IF;

  -- ── Devis déjà accepté à la main (avant ce parcours) : ni note, ni réponse ─
  UPDATE majordhome.quotes SET status = 'accepte' WHERE id = q_expire;
  r := public.quote_accord_noter(q_expire, jsonb_build_object('reponse', 'refuse', 'motif', 'telephone'), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'deja_repondu' THEN RAISE EXCEPTION 'devis déjà accepté noté refusé : %', r; END IF;
  IF (SELECT status FROM majordhome.quotes WHERE id = q_expire) <> 'accepte' THEN RAISE EXCEPTION 'statut d''un devis déjà accepté modifié'; END IF;

  -- ── Devis seulement envoyé : se supprime, sa ligne part avec lui ─────────
  PERFORM public.quote_accord_envoyer(q_envoye, jsonb_build_object('envoi_id', e1, 'canal', 'lien',
        'pdf_path', v_org || '/envois/' || q_envoye || '/' || e1 || '.pdf', 'pdf_sha256', v_sha, 'photo', v_photo,
        'total_ttc_centimes', 12000, 'lien_exp', v_exp), v_admin);
  DELETE FROM majordhome.quotes WHERE id = q_envoye;
  IF EXISTS (SELECT 1 FROM majordhome.quote_accords WHERE quote_id = q_envoye) THEN RAISE EXCEPTION 'ligne d''envoi orpheline'; END IF;
  -- Répondre à un devis jamais envoyé
  r := public.quote_accord_repondre(q_note, jsonb_build_object('envoi_id', e1, 'reponse', 'refuse'));
  IF r ->> 'code' IS DISTINCT FROM 'devis_modifie' THEN RAISE EXCEPTION 'réponse à un devis jamais envoyé acceptée : %', r; END IF;

  -- ── Accord noté par le bureau, sur un devis jamais envoyé ────────────────
  r := public.quote_accord_noter(q_note, jsonb_build_object('reponse', 'accepte', 'motif', 'autre'), v_admin);
  IF r ->> 'code' IS DISTINCT FROM 'motif_requis' THEN RAISE EXCEPTION '« Autre » sans commentaire accepté : %', r; END IF;
  r := public.quote_accord_noter(q_note, jsonb_build_object('reponse', 'accepte', 'motif', 'telephone', 'commentaire', '  ',
        'effet_carte', jsonb_build_object('devisStatus', 'accepte', 'workflow', 'pieces_commandees')), v_admin);
  IF (r ->> 'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'note refusée : %', r; END IF;
  IF (SELECT origine || '|' || origine_motif || '|' || repondu_par::text || '|' || COALESCE(signature_png, 'aucune')
        FROM majordhome.quote_accords WHERE quote_id = q_note) <> 'bureau|telephone|' || v_admin || '|aucune' THEN
    RAISE EXCEPTION 'note du bureau inattendue';
  END IF;
  IF (SELECT status FROM majordhome.quotes WHERE id = q_note) <> 'accepte'
     OR (SELECT workflow_status FROM majordhome.interventions WHERE id = v_carte_note) <> 'pieces_commandees' THEN
    RAISE EXCEPTION 'note du bureau : devis ou carte non mis à jour';
  END IF;

  -- ── Droits vus par un utilisateur ────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.majordhome_quote_accords WHERE quote_id IN (q_ok, q_planif, q_note);
  IF n <> 3 THEN RAISE EXCEPTION 'un administrateur doit lire les accords de son organisation (% lus)', n; END IF;
  SELECT count(*) INTO n FROM public.majordhome_quote_accord_detail WHERE quote_id = q_ok AND signature_png IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'détail illisible par un administrateur'; END IF;
  BEGIN
    UPDATE public.majordhome_quote_accords SET sent_to = 'pirate@example.test' WHERE quote_id = q_planif;
    RAISE EXCEPTION 'un membre a pu écrire dans l''accord';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.quote_accord_noter(q_planif, jsonb_build_object('reponse', 'accepte', 'motif', 'telephone'), v_admin);
    RAISE EXCEPTION 'un membre a pu appeler quote_accord_noter';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '99999999-9999-9999-9999-999999999999', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.majordhome_quote_accords;
  IF n <> 0 THEN RAISE EXCEPTION 'un inconnu lit % accord(s)', n; END IF;
  SELECT count(*) INTO n FROM public.majordhome_quote_accord_detail;
  IF n <> 0 THEN RAISE EXCEPTION 'un inconnu lit % détail(s)', n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  RAISE NOTICE 'assert-quote-accords B : OK (envoi, renvoi, accord, refus de version, ligne figée, carte, note du bureau, droits)';
END $$;
ROLLBACK;
