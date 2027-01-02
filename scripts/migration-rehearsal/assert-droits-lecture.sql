-- assert-droits-lecture.sql — vérifie 20270110_1 et _2 : ce que chaque profil LIT par les vues, les fonctions
-- et les fichiers. Joue fixture-droits.sql d'abord. Sans 20270110_2, le bloc B échoue (contre-essai).
\o /dev/null

-- Données de lecture : un objet de chaque sorte sur le lead de Kevin (l-kevin) et sur celui de Michel (l-michel).
CREATE TABLE droits_essai.attendu (personne text, quoi text, n int);
GRANT SELECT ON droits_essai.attendu TO authenticated;
DO $$ DECLARE r record; o uuid := droits_essai.id('A'); BEGIN
  FOR r IN SELECT x.qui, x.lead, x.devis, x.pl FROM (VALUES
      ('kevin', droits_essai.id('l-kevin'), droits_essai.id('lec-q-kevin'), 9001::bigint),
      ('michel', droits_essai.id('l-michel'), droits_essai.id('lec-q-michel'), 9002::bigint)) x(qui, lead, devis, pl) LOOP
    INSERT INTO majordhome.quotes (id, org_id, quote_number, lead_id, created_by) VALUES (r.devis, o, 'LEC-' || r.qui, r.lead, droits_essai.id('admin'));
    INSERT INTO majordhome.quote_lines (quote_id, sort_order, line_type, designation) VALUES (r.devis, 1, 'product', 'Ligne ' || r.qui);
    INSERT INTO majordhome.quote_accords (quote_id, org_id) VALUES (r.devis, o);
    INSERT INTO majordhome.pennylane_quotes (org_id, pennylane_quote_id, quote_number, status) VALUES (o, r.pl, 'D-' || r.pl, 'pending');
    INSERT INTO majordhome.lead_pennylane_quotes (org_id, lead_id, pennylane_quote_id, quote_status) VALUES (o, r.lead, r.pl, 'pending');
    INSERT INTO majordhome.lead_activities (org_id, lead_id, activity_type, description) VALUES (o, r.lead, 'note', 'lec');
    INSERT INTO majordhome.lead_interactions (org_id, lead_id, channel, summary) VALUES (o, r.lead, 'phone', 'lec');
    INSERT INTO majordhome.technical_visits (org_id, lead_id) VALUES (o, r.lead);
    INSERT INTO majordhome.mailing_logs (org_id, lead_id, campaign_name, subject, email_to) VALUES (o, r.lead, 'lec', 'lec', 'x@y.fr');
    INSERT INTO majordhome.audit_log (id, org_id, table_name, record_id, action, new_values) VALUES (r.pl, o, 'leads', r.lead, 'UPDATE', '{"notes":"secret"}');
    INSERT INTO storage.objects (bucket_id, name) VALUES ('quotes', o || '/' || r.devis || '.pdf'), ('quotes', o || '/envois/' || r.devis || '/e.pdf'),
      ('quotes', o || '/accords/' || r.devis || '/a-v2.pdf'), ('technical-visits', o || '/' || r.lead || '/facade_1.jpg');
    UPDATE majordhome.leads SET phone = '06 10 00 00 0' || (r.pl - 9000), email = r.qui || '@client.fr', notes = 'secret', latitude = 43.9, longitude = 1.9 WHERE id = r.lead;
  END LOOP;
  INSERT INTO majordhome.pennylane_quotes (org_id, pennylane_quote_id, quote_number, status) VALUES (o, 9003, 'D-9003', 'pending');
  INSERT INTO majordhome.leads (id, org_id, last_name, status_id) SELECT droits_essai.id('lec-l-seul'), o, 'SEUL', id FROM majordhome.statuses WHERE display_order = 1;
  INSERT INTO majordhome.lead_pennylane_quotes (org_id, lead_id, pennylane_quote_id, quote_status) VALUES (o, droits_essai.id('lec-l-seul'), 9003, 'pending');  -- lead sans commercial ni chantier
  INSERT INTO majordhome.audit_log (id, org_id, table_name, record_id, action) VALUES (9003, o, 'clients', droits_essai.id('cl-A'), 'UPDATE');
END $$;

/* Lignes de lecture : combien en voit la personne courante, parmi celles posées ci-dessus. */
CREATE FUNCTION droits_essai.lus() RETURNS TABLE(quoi text, kevin int, michel int, autres int) LANGUAGE plpgsql AS $$
DECLARE v record; BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('leads', 'SELECT id AS l, NULL::uuid AS q, NULL::bigint AS p FROM public.majordhome_leads'),
      ('cartes', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_kanban_cards'),
      ('activites', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_lead_activities WHERE description = ''lec'''),
      ('echanges', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_lead_interactions WHERE summary = ''lec'''),
      ('envois', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_mailing_logs WHERE campaign_name = ''lec'''),
      ('journal', 'SELECT record_id, NULL::uuid, NULL::bigint FROM public.majordhome_audit_log WHERE table_name = ''leads'' AND new_values ? ''notes'''),
      ('visites', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_technical_visits'),
      ('devis', 'SELECT NULL::uuid, id, NULL::bigint FROM public.majordhome_quotes WHERE quote_number LIKE ''LEC-%'''),
      ('devis_ecriture', 'SELECT NULL::uuid, id, NULL::bigint FROM public.majordhome_quotes_write WHERE quote_number LIKE ''LEC-%'''),
      ('devis_reunis', 'SELECT NULL::uuid, quote_id, pennylane_quote_id FROM public.majordhome_quotes_all WHERE quote_number ~ ''^(LEC-|D-900)'''),
      ('lignes', 'SELECT NULL::uuid, quote_id, NULL::bigint FROM public.majordhome_quote_lines WHERE designation LIKE ''Ligne %'''),
      ('lignes_ecriture', 'SELECT NULL::uuid, quote_id, NULL::bigint FROM public.majordhome_quote_lines_write WHERE designation LIKE ''Ligne %'''),
      ('accords', 'SELECT NULL::uuid, quote_id, NULL::bigint FROM public.majordhome_quote_accord_detail'),
      ('pennylane', 'SELECT NULL::uuid, NULL::uuid, pennylane_quote_id FROM public.majordhome_pennylane_quotes'),
      ('liens_pennylane', 'SELECT lead_id, NULL::uuid, NULL::bigint FROM public.majordhome_lead_pennylane_quotes'),
      ('pdf_devis', 'SELECT NULL::uuid, substring(name FROM ''[0-9a-f-]{36}'' || ''(?=\.pdf$|/[a-z0-9-]+\.pdf$)'')::uuid, NULL::bigint FROM storage.objects WHERE bucket_id = ''quotes'''),
      ('photos', 'SELECT (storage.foldername(name))[2]::uuid, NULL::uuid, NULL::bigint FROM storage.objects WHERE bucket_id = ''technical-visits''')) t(q, s) LOOP
    RETURN QUERY EXECUTE format($q$SELECT %L::text,
      (count(*) FILTER (WHERE l = droits_essai.id('l-kevin') OR q = droits_essai.id('lec-q-kevin') OR p = 9001))::int,
      (count(*) FILTER (WHERE l = droits_essai.id('l-michel') OR q = droits_essai.id('lec-q-michel') OR p = 9002))::int,
      (count(*) FILTER (WHERE p = 9003))::int FROM (%s) x(l, q, p)$q$, v.q, v.s);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION droits_essai.lus() TO authenticated;

/* Exige que la personne lise l'un, l'autre, les deux ou rien, pour chaque sorte d'objet nommée. */
CREATE FUNCTION droits_essai.lit(p_qui text, p_quoi text[], p_kevin boolean, p_michel boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; n int := 0; BEGIN
  FOR r IN SELECT * FROM droits_essai.lus() u WHERE u.quoi = ANY (p_quoi) LOOP
    n := n + 1;
    IF (r.kevin > 0) <> p_kevin OR (r.michel > 0) <> p_michel THEN
      RAISE EXCEPTION '% lit % : Kevin %, Michel % (attendu %, %)', p_qui, r.quoi, r.kevin, r.michel, p_kevin, p_michel;
    END IF;
  END LOOP;
  IF n <> cardinality(p_quoi) THEN RAISE EXCEPTION 'essai mal écrit : % sortes sur %', n, cardinality(p_quoi); END IF;
END $$;
GRANT EXECUTE ON FUNCTION droits_essai.lit(text, text[], boolean, boolean) TO authenticated;
\set leads_ '{leads,cartes,activites,echanges,envois,journal}'
\set devis_ '{devis,devis_ecriture,devis_reunis,lignes,lignes_ecriture,accords,pdf_devis}'

-- A. Qui a « Tous » voit tout, comme avant : administrateur, responsable.
SELECT droits_essai.agir('admin');
SELECT droits_essai.lit('(A) admin', :'leads_', true, true); SELECT droits_essai.lit('(A) admin', :'devis_', true, true);
SELECT droits_essai.lit('(A) admin', '{pennylane,liens_pennylane,visites,photos}', true, true); RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT droits_essai.lit('(A) responsable', :'leads_', true, true); SELECT droits_essai.lit('(A) responsable', :'devis_', true, true); RESET ROLE;

-- B. Technicien : ni lead ni devis, par aucun chemin. Voisin et suspendu : rien du tout.
SELECT droits_essai.agir('tech');
SELECT droits_essai.lit('(B) technicien', :'leads_', false, false); SELECT droits_essai.lit('(B) technicien', :'devis_', false, false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.update_majordhome_lead(droits_essai.id('l-michel'), '{}')) THEN RAISE EXCEPTION '(B) fiche rendue par une modification vide'; END IF;
  IF EXISTS (SELECT 1 FROM public.lead_search_for_attach(droits_essai.id('A'), 'michel')) THEN RAISE EXCEPTION '(B) recherche de rattachement'; END IF;
  IF EXISTS (SELECT 1 FROM public.lead_search(droits_essai.id('A'), 'client.fr', NULL, 10, true)) THEN RAISE EXCEPTION '(B) recherche « tous »'; END IF;
  IF EXISTS (SELECT 1 FROM public.lead_doublons(droits_essai.id('A'), NULL, '0610000002')) THEN RAISE EXCEPTION '(B) doublons sans droit de créer'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_audit_log WHERE table_name = 'clients') THEN RAISE EXCEPTION '(B) le journal des clients reste lisible'; END IF;
END $$;
SELECT droits_essai.refuse('(B) aperçu d''un segment', format('SELECT * FROM public.mail_segment_preview(''{"audience":"leads"}'', NULL, %L)', droits_essai.id('A')), 'droit_campagnes_voir');
RESET ROLE;
SELECT droits_essai.agir('voisin');
SELECT droits_essai.lit('(B) voisin', :'leads_', false, false); SELECT droits_essai.lit('(B) voisin', :'devis_', false, false);
SELECT droits_essai.lit('(B) voisin', '{pennylane,liens_pennylane,visites,photos}', false, false);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.majordhome_leads_rdv WHERE org_id = droits_essai.id('A')) OR EXISTS (SELECT 1 FROM public.majordhome_leads_etapes WHERE org_id = droits_essai.id('A')) THEN RAISE EXCEPTION '(B) voisin, vue réduite'; END IF; END $$; RESET ROLE;
SELECT droits_essai.agir('suspendu');
SELECT droits_essai.lit('(B) suspendu', :'leads_', false, false); SELECT droits_essai.lit('(B) suspendu', :'devis_', false, false);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.majordhome_leads_rdv) THEN RAISE EXCEPTION '(B) suspendu, vue réduite'; END IF; END $$; RESET ROLE;

-- C. Commercial « les siens » : ses leads par tous les chemins ; les devis restent « tous » d'origine.
SELECT droits_essai.agir('kevin');
SELECT droits_essai.lit('(C) Kevin', :'leads_', true, false); SELECT droits_essai.lit('(C) Kevin', '{visites,photos}', true, false);
SELECT droits_essai.lit('(C) Kevin', :'devis_', true, true);
DO $$ DECLARE d record; BEGIN
  IF (SELECT count(*) FROM public.update_majordhome_lead(droits_essai.id('l-kevin'), '{"notes":"vu"}')) <> 1 THEN RAISE EXCEPTION '(C) sa propre fiche n''est plus rendue'; END IF;
  -- Doublon : il apprend qu'il existe et qui le suit, sans le contact qu'il n'a pas tapé.
  SELECT * INTO d FROM public.lead_doublons(droits_essai.id('A'), NULL, '+33 6 10 00 00 02');
  IF d.id IS DISTINCT FROM droits_essai.id('l-michel') OR d.phone IS NULL OR d.email IS NOT NULL OR d.suivi_par IS NULL THEN RAISE EXCEPTION '(C) doublon par téléphone : %', d; END IF;
  SELECT * INTO d FROM public.lead_doublons(droits_essai.id('A'), NULL, NULL, 'MICHEL@client.fr');
  IF d.id IS DISTINCT FROM droits_essai.id('l-michel') OR d.email IS NULL OR d.phone IS NOT NULL THEN RAISE EXCEPTION '(C) doublon par e-mail : %', d; END IF;
  IF EXISTS (SELECT 1 FROM public.lead_doublons(droits_essai.id('A'), NULL, '0600', 'client.fr', NULL, 'x')) THEN RAISE EXCEPTION '(C) doublon sur une saisie incomplète'; END IF;
END $$;
RESET ROLE;

-- D. Devis « les siens » : Michel ne voit plus que ceux de ses leads, PDF et Pennylane compris.
INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee) VALUES
  (droits_essai.id('A'), 'commercial', 'devis', 'view', true, 'siens'), (droits_essai.id('A'), 'commercial', 'devis', 'edit', true, 'siens')
  ON CONFLICT (org_id, role, resource, action) DO UPDATE SET allowed = true, portee = 'siens';
SELECT droits_essai.agir('michel');
SELECT droits_essai.lit('(D) Michel', :'devis_', false, true);
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM droits_essai.lus() u WHERE u.quoi = 'pennylane';
  IF r.michel <> 1 OR r.autres <> 0 THEN RAISE EXCEPTION '(D) devis Pennylane : %', r; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_quotes_write SET subject = ''x'' WHERE id = %L', droits_essai.id('lec-q-michel'))) <> 1 THEN RAISE EXCEPTION '(D) il modifie le sien'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_quotes_write SET subject = ''x'' WHERE id = %L', droits_essai.id('lec-q-kevin'))) <> 0 THEN RAISE EXCEPTION '(D) il modifie celui d''un autre'; END IF;
END $$;
-- Créer un devis et relire ce qu'on vient d'écrire, comme le fait l'écran.
INSERT INTO public.majordhome_quotes_write (id, org_id, quote_number, lead_id, created_by) VALUES (droits_essai.id('lec-q-neuf'), droits_essai.id('A'), 'LEC-neuf', droits_essai.id('l-michel'), droits_essai.id('michel')) RETURNING id;
INSERT INTO public.majordhome_quote_lines_write (quote_id, sort_order, line_type, designation) VALUES (droits_essai.id('lec-q-neuf'), 1, 'product', 'neuve') RETURNING id;
DO $$ BEGIN IF (SELECT count(*) FROM public.majordhome_quote_lines l JOIN public.majordhome_quotes q ON q.id = l.quote_id WHERE q.quote_number = 'LEC-neuf') <> 1 THEN RAISE EXCEPTION '(D) devis neuf'; END IF; END $$;
RESET ROLE;

-- E. Ce dont les autres écrans ont besoin reste là. Planning : position, étape, « devis fait ». Chantier :
--    les devis Pennylane et la fiche technique de ce qu'on pose. SAV : l'étape du projet relié.
SELECT droits_essai.agir('tech');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.majordhome_leads_rdv WHERE id = droits_essai.id('l-michel');
  IF r.latitude IS NULL OR r.status_id IS NULL OR r.devis_rattache IS NOT TRUE THEN RAISE EXCEPTION '(E) lead vu du planning : %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_leads_etapes WHERE lead_id = droits_essai.id('l-michel')) THEN RAISE EXCEPTION '(E) étape du projet'; END IF;
  IF (SELECT count(*) FROM public.majordhome_chantiers) = 0 THEN RAISE EXCEPTION '(E) chantiers du technicien'; END IF;
  IF EXISTS (SELECT 1 FROM public.majordhome_chantiers c WHERE c.last_name IS NULL AND c.lead_id IS NOT NULL) THEN RAISE EXCEPTION '(E) un chantier a perdu le nom de son client'; END IF;
  IF EXISTS (SELECT c.lead_id FROM public.majordhome_chantiers c JOIN majordhome.lead_pennylane_quotes p ON p.lead_id = c.lead_id
             EXCEPT SELECT lead_id FROM public.majordhome_lead_pennylane_quotes) THEN RAISE EXCEPTION '(E) devis d''un chantier'; END IF;
  IF EXISTS (SELECT lead_id FROM public.majordhome_lead_pennylane_quotes EXCEPT SELECT lead_id FROM public.majordhome_chantiers) THEN RAISE EXCEPTION '(E) devis d''un lead sans chantier'; END IF;
  IF EXISTS (SELECT 1 FROM public.majordhome_pennylane_quotes WHERE pennylane_quote_id = 9003) THEN RAISE EXCEPTION '(E) numéro d''un devis sans chantier'; END IF;
  IF (SELECT count(*) FROM public.majordhome_entretien_sav) = 0 THEN RAISE EXCEPTION '(E) tableau du SAV'; END IF;
END $$;
RESET ROLE;

-- F. Les edges (service_role) lisent tout.
SELECT set_config('request.jwt.claim.sub', '', false); SET ROLE service_role;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.majordhome_quotes WHERE quote_number LIKE 'LEC-%') < 3 OR (SELECT count(*) FROM public.majordhome_leads) < 2 OR (SELECT count(*) FROM public.majordhome_leads_rdv) < 2
     OR (SELECT count(*) FROM public.majordhome_pennylane_quotes) < 3 THEN RAISE EXCEPTION '(F) service_role'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['majordhome.orgs_ou(text,text,text)','majordhome.mes_leads()','majordhome.mes_devis()','majordhome.leads_de_mes_chantiers()','public.lead_doublons(uuid,uuid,text,text,text,text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(F) ouverte à anon : %', f; END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.majordhome_leads_rdv', 'SELECT') OR has_table_privilege('anon', 'public.majordhome_leads_etapes', 'SELECT') THEN RAISE EXCEPTION '(F) vue réduite ouverte à anon'; END IF;
END $$;
\o
\echo assert-droits-lecture : OK
