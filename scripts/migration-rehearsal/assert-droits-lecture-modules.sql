-- assert-droits-lecture-modules.sql — vérifie 20270111_1 et _2 : chantiers, boutique, campagnes, prospects,
-- visibilité, et le dossier du client (contrats, interventions, certificats, factures). Joue fixture-droits.sql
-- d'abord. Repart des droits d'origine de l'entreprise A. Sans 20270111_2, le bloc B échoue (contre-essai).
\o /dev/null
DELETE FROM majordhome.role_permissions WHERE org_id = droits_essai.id('A');

-- Un chantier de chaque sorte, chacun avec son PV, une réception et une trace au journal.
DO $$ DECLARE r record; a uuid := droits_essai.id('A'); m uuid := droits_essai.id('mA'); BEGIN
  FOR r IN SELECT * FROM (VALUES ('kevin', 'l-kevin', 'gagne'), ('pose', 'l-devis', 'commande_recue'), ('michel', 'l-michel', 'planification'), ('avant', 'l-michel', 'commande_recue')) x(c, lead, statut) LOOP
    INSERT INTO majordhome.chantiers (id, org_id, lead_id, chantier_status, label) VALUES (droits_essai.id('mod-c-' || r.c), a, droits_essai.id(r.lead), r.statut, 'mod-' || r.c);
    INSERT INTO majordhome.chantier_pv (chantier_id, org_id) VALUES (droits_essai.id('mod-c-' || r.c), a);
    INSERT INTO majordhome.chantier_line_receptions (org_id, chantier_id, pennylane_quote_id, pennylane_line_id, line_label, line_quantity_total, quantity_received)
      VALUES (a, droits_essai.id('mod-c-' || r.c), 9100, 1, 'mod', 1, 1);
  END LOOP;
  DELETE FROM majordhome.audit_log WHERE table_name = 'chantiers';
  INSERT INTO majordhome.audit_log (id, org_id, table_name, record_id, action)
    SELECT 9200 + row_number() OVER (), a, 'chantiers', droits_essai.id('mod-c-' || c), 'UPDATE' FROM unnest(ARRAY['kevin','pose','michel','avant','supprime']) c;
  -- Kevin est posé au planning sur un chantier de Michel, encore « à planifier ».
  INSERT INTO majordhome.appointments (id, org_id, chantier_id, scheduled_date, scheduled_start, appointment_type, status) VALUES
    (droits_essai.id('mod-r'), m, droits_essai.id('mod-c-pose'), CURRENT_DATE + 3, '08:00', 'installation', 'scheduled');
  INSERT INTO majordhome.appointment_technicians (appointment_id, technician_id) VALUES (droits_essai.id('mod-r'), droits_essai.id('t-kevin'));

  INSERT INTO majordhome.webshop_orders (id, org_id, channel, order_type, total_ttc, first_name, last_name, phone) VALUES (droits_essai.id('mod-o'), a, 'particulier', 'vente_directe', 10, 'A', 'B', '0600000000');
  INSERT INTO majordhome.webshop_order_items (org_id, order_id, product_name, product_slug, qty, unit_price_ttc_cents, vat_rate, shipping_kind, line_total_ttc_cents) VALUES (a, droits_essai.id('mod-o'), 'x', 'x', 1, 1, 20, 'parcel', 1);
  INSERT INTO majordhome.webshop_delivery_slots (org_id, sector_id, delivery_date, capacity_stops) VALUES (a, gen_random_uuid(), CURRENT_DATE, 5);
  INSERT INTO majordhome.geogrid_scans (id, org_id, business_name, keyword, center_lat, center_lng) VALUES (droits_essai.id('mod-s'), a, 'x', 'x', 1, 1);
  INSERT INTO majordhome.geogrid_results (scan_id, row_idx, col_idx, lat, lng) VALUES (droits_essai.id('mod-s'), 0, 0, 1, 1);
  INSERT INTO majordhome.geogrid_keyword_lists (id, org_id, name) VALUES (droits_essai.id('mod-k'), a, 'x');
  INSERT INTO majordhome.geogrid_benchmarks (org_id, list_id, scan_mode, business_name, total_keywords) VALUES (a, droits_essai.id('mod-k'), 'grid', 'x', 1);
  INSERT INTO majordhome.prospect_interactions (prospect_id, type) VALUES (droits_essai.id('p-ced'), 'note'), (droits_essai.id('p-com'), 'note');
  INSERT INTO majordhome.mail_segments (org_id, name, audience) VALUES (a, 'mod', 'leads');
  INSERT INTO majordhome.mail_campaigns (org_id, key, label, subject) VALUES (a, 'mod', 'mod', 'mod');
  INSERT INTO majordhome.mailing_logs (id, org_id, campaign_name, subject, email_to) VALUES (droits_essai.id('mod-m'), a, 'mod', 'mod', 'x@y.fr');
  INSERT INTO majordhome.mailing_events (mailing_log_id, event_type) VALUES (droits_essai.id('mod-m'), 'email.opened');
  INSERT INTO majordhome.campaign_inscriptions (org_id, campaign_key) VALUES (a, 'mod');

  INSERT INTO majordhome.maintenance_visits (org_id, contract_id, visit_year) VALUES (a, droits_essai.id('ct-A'), 2030);
  INSERT INTO majordhome.contract_equipments (contract_id, equipment_id) VALUES (droits_essai.id('ct-A'), gen_random_uuid());
  INSERT INTO majordhome.contract_pricing_items (contract_id, equipment_type_id, zone_id, base_price, line_total) VALUES (droits_essai.id('ct-A'), gen_random_uuid(), gen_random_uuid(), 1, 1);
  INSERT INTO majordhome.certificats (intervention_id, client_id, org_id, equipement_type, technicien_nom, date_intervention) VALUES (droits_essai.id('i-entretien'), droits_essai.id('cl-A'), a, 'x', 'x', CURRENT_DATE);
  INSERT INTO majordhome.invoices (id, org_id, client_id) VALUES (droits_essai.id('mod-f'), a, droits_essai.id('cl-A'));
  INSERT INTO majordhome.invoice_lines (invoice_id, org_id, position, label) VALUES (droits_essai.id('mod-f'), a, 1, 'x');
  INSERT INTO storage.objects (bucket_id, name) SELECT b, a || '/mod/x.pdf' FROM unnest(ARRAY['certificats','contracts','interventions','invoices']) b;
END $$;

/* Chantiers d'essai lus par la personne courante, sur chaque chemin. Attendu : la même liste partout. */
CREATE FUNCTION droits_essai.chantiers_lus(p_qui text, p_attendu text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v record; lu text; BEGIN
  FOR v IN SELECT * FROM (VALUES ('chantiers', 'SELECT id FROM public.majordhome_chantiers'), ('chantiers_write', 'SELECT id FROM public.majordhome_chantiers_write'),
      ('pv', 'SELECT chantier_id FROM public.majordhome_chantier_pv'), ('receptions', 'SELECT chantier_id FROM public.majordhome_chantier_line_receptions'),
      ('journal', 'SELECT record_id FROM public.majordhome_audit_log WHERE table_name = ''chantiers''')) t(q, s) LOOP
    EXECUTE format('SELECT COALESCE(string_agg(DISTINCT c, '','' ORDER BY c), '''') FROM unnest(ARRAY[''avant'',''kevin'',''michel'',''pose'']) c WHERE droits_essai.id(''mod-c-'' || c) IN (%s)', v.s) INTO lu;
    IF lu <> p_attendu THEN RAISE EXCEPTION '% lit % : « % » (attendu « % »)', p_qui, v.q, lu, p_attendu; END IF;
  END LOOP;
END $$;
/* Chaque source nommée rend des lignes (true) ou aucune (false). */
CREATE FUNCTION droits_essai.sources(p_qui text, p_sources text[], p_lisible boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s text; n int; BEGIN
  FOREACH s IN ARRAY p_sources LOOP
    IF s LIKE 'fichiers:%' THEN EXECUTE format('SELECT count(*) FROM storage.objects WHERE bucket_id = %L', substring(s FROM 10)) INTO n;
    ELSE EXECUTE format('SELECT count(*) FROM public.majordhome_%s', s) INTO n; END IF;
    IF (n > 0) <> p_lisible THEN RAISE EXCEPTION '% lit % : % ligne(s), attendu %', p_qui, s, n, CASE WHEN p_lisible THEN 'au moins une' ELSE 'aucune' END; END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA droits_essai TO authenticated;
\set boutique '{webshop_orders,webshop_orders_write,webshop_order_items,webshop_delivery_slots}'
\set pilotage '{geogrid_scans,geogrid_scans_write,geogrid_results,geogrid_results_write,geogrid_benchmarks,geogrid_benchmarks_write,geogrid_keyword_lists,geogrid_keyword_lists_write,prospects,prospect_interactions,mail_segments,mail_campaign_stats,mailing_events}'
\set dossier '{contracts,contracts_write,contract_equipments,contract_parc,contract_pricing_items_write,interventions,entretien_sav,certificats,maintenance_visits,invoices,invoice_lines,fichiers:certificats,fichiers:contracts,fichiers:interventions,fichiers:invoices}'

-- A. Administrateur : tout. Responsable : tout, sauf les modules qu'aucun profil n'a d'origine.
SELECT droits_essai.agir('admin');
SELECT droits_essai.chantiers_lus('(A) admin', 'avant,kevin,michel,pose');
SELECT droits_essai.sources('(A) admin', :'boutique', true); SELECT droits_essai.sources('(A) admin', :'pilotage', true);
SELECT droits_essai.sources('(A) admin', :'dossier', true); SELECT droits_essai.sources('(A) admin', '{campaign_inscriptions,mail_campaigns,chantiers_rdv}', true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.majordhome_audit_log WHERE record_id = droits_essai.id('mod-c-supprime')) <> 1 THEN RAISE EXCEPTION '(A) trace d''un chantier supprimé'; END IF;
  IF (SELECT count(*) FROM public.majordhome_prospects) <> 2 THEN RAISE EXCEPTION '(A) deux fichiers de prospects'; END IF;
END $$; RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT droits_essai.chantiers_lus('(A) responsable', 'avant,kevin,michel,pose');
SELECT droits_essai.sources('(A) responsable', :'boutique', true); SELECT droits_essai.sources('(A) responsable', :'dossier', true); RESET ROLE;

-- B. Technicien : les chantiers au planning ou faits, rien avant la pose, rien des modules du bureau.
SELECT droits_essai.agir('tech');
SELECT droits_essai.chantiers_lus('(B) technicien', 'michel');
SELECT droits_essai.sources('(B) technicien', :'boutique', false); SELECT droits_essai.sources('(B) technicien', :'pilotage', false);
SELECT droits_essai.sources('(B) technicien', '{campaign_inscriptions}', false); SELECT droits_essai.sources('(B) technicien', :'dossier', true);
DO $$ DECLARE j jsonb; BEGIN
  j := public.planning_ca_affaires(droits_essai.id('A'), CURRENT_DATE - 10, CURRENT_DATE + 10);
  IF j <> '{"rdvs": [], "chantiers": [], "contrats": []}'::jsonb THEN RAISE EXCEPTION '(B) chiffre du planning : %', j; END IF;
  IF EXISTS (SELECT 1 FROM public.majordhome_audit_log WHERE record_id = droits_essai.id('mod-c-supprime')) THEN RAISE EXCEPTION '(B) trace d''un chantier supprimé'; END IF;
  -- Le planning garde le statut et les commandes de tous les chantiers posés.
  IF (SELECT count(*) FROM public.majordhome_chantiers_rdv WHERE label LIKE 'mod-%') <> 4 THEN RAISE EXCEPTION '(B) chantiers vus du planning'; END IF;
  IF public.user_portees(droits_essai.id('A'), ARRAY['devis.view','clients.view','rien.du.tout']) <> '{"devis.view":"aucun","clients.view":"tous","rien.du.tout":"aucun"}' OR public.user_portees(droits_essai.id('B'), ARRAY['clients.view']) <> '{"clients.view":"aucun"}' OR public.user_portees(droits_essai.id('A'), '{}') <> '{}' THEN RAISE EXCEPTION '(B) portées'; END IF;
END $$; RESET ROLE;

-- C. Commercial « les siens » : son lead, et le chantier où il est posé. Il pose un RDV sur un chantier qu'il ne voit pas.
SELECT droits_essai.agir('kevin');
DO $$ BEGIN IF public.user_portees(droits_essai.id('A'), ARRAY['pipeline.view']) <> '{"pipeline.view":"siens"}' THEN RAISE EXCEPTION '(C) portée « les siens »'; END IF; END $$;
SELECT droits_essai.chantiers_lus('(C) Kevin', 'kevin,pose');
SELECT droits_essai.sources('(C) Kevin', :'boutique', true); SELECT droits_essai.sources('(C) Kevin', :'pilotage', false);
SELECT droits_essai.sources('(C) Kevin', :'dossier', true);
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_rdv SET chantier_status = ''planification'', planification_date = CURRENT_DATE WHERE id = %L AND org_id = %L', droits_essai.id('mod-c-avant'), droits_essai.id('A'))) <> 1 THEN RAISE EXCEPTION '(C) le planning n''avance plus le chantier'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''x'' WHERE id = %L', droits_essai.id('mod-c-avant'))) <> 0 THEN RAISE EXCEPTION '(C) il modifie un chantier qu''il ne voit pas'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''x'' WHERE id = %L', droits_essai.id('mod-c-kevin'))) <> 1 THEN RAISE EXCEPTION '(C) il ne modifie plus le sien'; END IF;
END $$;
SELECT droits_essai.refuse('(C) réceptionner par la vue réduite', format('UPDATE public.majordhome_chantiers_rdv SET chantier_status = ''realise'' WHERE id = %L', droits_essai.id('mod-c-avant')), 'droit_chantier_modifier');
RESET ROLE;
UPDATE majordhome.chantiers SET chantier_status = 'commande_recue' WHERE id = droits_essai.id('mod-c-avant');

-- D. Droits réglés par l'entreprise : chaque module s'ouvre et se ferme seul.
INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee)
  SELECT droits_essai.id('A'), 'commercial', r, a, p = 'tous', NULL FROM (VALUES
    ('cedants','view','tous'), ('visibilite','view','tous'), ('campagnes','view','tous'), ('boutique','view','aucun'),
    ('chantiers','view','tous'), ('chantiers','avant_pose','aucun'), ('planning','chiffre','tous')) v(r, a, p);
SELECT droits_essai.agir('michel');
SELECT droits_essai.chantiers_lus('(D) Michel, sans « avant la pose »', 'michel');
SELECT droits_essai.sources('(D) Michel', :'pilotage', true); SELECT droits_essai.sources('(D) Michel', :'boutique', false);
SELECT droits_essai.sources('(D) Michel', '{campaign_inscriptions}', true);
DO $$ BEGIN
  IF (SELECT string_agg(module, ',') FROM public.majordhome_prospects) <> 'cedants' OR (SELECT count(*) FROM public.majordhome_prospect_interactions) <> 1 THEN RAISE EXCEPTION '(D) cédants sans la prospection'; END IF;
  IF jsonb_array_length(public.planning_ca_affaires(droits_essai.id('A'), CURRENT_DATE - 10, CURRENT_DATE + 10) -> 'chantiers') < 2 THEN RAISE EXCEPTION '(D) le chiffre porte sur tous les chantiers'; END IF;
  IF public.planning_ca_affaires(droits_essai.id('B'), CURRENT_DATE - 10, CURRENT_DATE + 10) <> '{"rdvs": [], "chantiers": [], "contrats": []}'::jsonb THEN RAISE EXCEPTION '(D) chiffre du voisin'; END IF;
END $$; RESET ROLE;

-- E. Profil limité aux leads : ni chantier, ni dossier client, ni fichier.
INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee)
  SELECT droits_essai.id('A'), 'stagiaire', r, 'view', false, NULL FROM unnest(ARRAY['clients','contrats','entretiens','sav','planning','chantiers','boutique']) r;
SELECT droits_essai.agir('stagiaire');
SELECT droits_essai.chantiers_lus('(E) stagiaire', '');
SELECT droits_essai.sources('(E) stagiaire', :'dossier', false); SELECT droits_essai.sources('(E) stagiaire', :'boutique', false);
SELECT droits_essai.sources('(E) stagiaire', '{chantiers_rdv}', false); RESET ROLE;
-- Un seul droit du dossier suffit à le rouvrir en entier.
UPDATE majordhome.role_permissions SET allowed = true, portee = 'siens' WHERE org_id = droits_essai.id('A') AND role = 'stagiaire' AND resource = 'sav';
SELECT droits_essai.agir('stagiaire'); SELECT droits_essai.sources('(E) stagiaire, SAV « les siens »', :'dossier', true); RESET ROLE;

-- F. Voisin et suspendu : rien. Espace client : le contrat et les interventions de la personne, rien d'autre.
SELECT droits_essai.agir('voisin');
SELECT droits_essai.chantiers_lus('(F) voisin', ''); SELECT droits_essai.sources('(F) voisin', :'dossier', false);
SELECT droits_essai.sources('(F) voisin', :'boutique', false); SELECT droits_essai.sources('(F) voisin', :'pilotage', false); SELECT droits_essai.sources('(F) voisin', '{chantiers_rdv,campaign_inscriptions}', false); RESET ROLE;
SELECT droits_essai.agir('suspendu');
SELECT droits_essai.chantiers_lus('(F) suspendu', ''); SELECT droits_essai.sources('(F) suspendu', :'dossier', false);
SELECT droits_essai.sources('(F) suspendu', :'boutique', false); SELECT droits_essai.sources('(F) suspendu', :'pilotage', false); SELECT droits_essai.sources('(F) suspendu', '{chantiers_rdv,campaign_inscriptions}', false); RESET ROLE;
UPDATE majordhome.clients SET auth_user_id = droits_essai.id('portail') WHERE id = droits_essai.id('cl-A');
SELECT droits_essai.agir('portail');
SELECT droits_essai.sources('(F) espace client', '{contracts,interventions}', true); SELECT droits_essai.sources('(F) espace client', '{certificats,invoices,chantiers,chantiers_rdv,webshop_orders,prospects}', false); RESET ROLE;

-- G. Les edges (service_role) lisent tout ; rien d'ouvert à anon.
SELECT set_config('request.jwt.claim.sub', '', false); SET ROLE service_role;
DO $$ DECLARE v text; n int; BEGIN
  FOREACH v IN ARRAY ARRAY['chantiers','chantiers_write','chantiers_rdv','chantier_pv','mail_campaign_stats','mailing_events','campaign_inscriptions','webshop_orders','prospects','contracts','interventions','invoices'] LOOP
    EXECUTE format('SELECT count(*) FROM public.majordhome_%s', v) INTO n; IF n = 0 THEN RAISE EXCEPTION '(G) service_role ne lit plus %', v; END IF;
  END LOOP;
END $$; RESET ROLE;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['majordhome.chantiers_visibles()','majordhome.leads_de_mes_chantiers()','majordhome.orgs_dossier()','public.user_portees(uuid,text[])','public.planning_ca_affaires(uuid,date,date)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(G) droits d''exécution : %', f; END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.majordhome_chantiers_rdv', 'SELECT') OR has_table_privilege('authenticated', 'public.majordhome_chantiers_rdv', 'DELETE') THEN RAISE EXCEPTION '(G) vue réduite trop ouverte'; END IF;
END $$;
\o
\echo assert-droits-lecture-modules : OK
