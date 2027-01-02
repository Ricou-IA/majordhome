-- assert-droits-interventions.sql — vérifie 20270109_2 : ce que chaque profil écrit sur une carte
-- d'entretien ou de SAV, les gestes de terrain relevés dans le journal, et « les siens » des devis.
-- Joue fixture-droits.sql d'abord.
\set maj 'UPDATE public.majordhome_interventions SET %s WHERE id = %L'
\o /dev/null

-- A. Technicien. Entretien : tout. SAV : clôturer, compte rendu, encaisser, ouvrir une demande.
SELECT droits_essai.agir('tech');
DO $$ DECLARE s text; id uuid; BEGIN
  FOR s, id IN SELECT * FROM (VALUES
      ('report_notes = ''note''', droits_essai.id('i-sav')),
      ('work_performed = ''fait'', metadata = ''{"a":1}''', droits_essai.id('i-sav')),
      ('workflow_status = ''realise'', status = ''completed'', scheduled_date = CURRENT_DATE', droits_essai.id('i-sav')),
      ('workflow_status = ''demande'', status = ''scheduled''', droits_essai.id('i-sav')),      -- RDV non inscrit : retour en arrière
      ('workflow_status = ''facture''', droits_essai.id('i-sav-fait')),
      ('workflow_status = ''realise''', droits_essai.id('i-sav-fait')),
      ('workflow_status = ''realise'', report_notes = ''x'', contract_id = NULL', droits_essai.id('i-sav-ent')), -- SAV fait avec l'entretien
      ('workflow_status = ''realise'', status = ''completed''', droits_essai.id('i-entretien')),
      ('report_date = now()', droits_essai.id('i-entretien'))) v LOOP
    IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET %s WHERE id = %L', s, id)) <> 1 THEN RAISE EXCEPTION '(A) technicien : %', s; END IF;
  END LOOP;
END $$;
SELECT droits_essai.refuse('(A) technicien change le devis du SAV', format(:'maj', 'devis_status = ''accepte''', droits_essai.id('i-sav')), 'droit_sav_modifier');
SELECT droits_essai.refuse('(A) technicien change l''urgence', format(:'maj', 'sav_urgency = ''urgent''', droits_essai.id('i-sav')), 'droit_sav_modifier');
SELECT droits_essai.refuse('(A) technicien planifie un SAV', format(:'maj', 'workflow_status = ''planifie''', droits_essai.id('i-sav')), 'droit_sav_modifier');
INSERT INTO public.majordhome_interventions (project_id, client_id, intervention_type, workflow_status, sav_description, sav_origin) VALUES (droits_essai.id('pr-A'), droits_essai.id('cl-A'), 'sav', 'demande', 'fuite', 'entretien');
INSERT INTO public.majordhome_interventions (project_id, client_id, parent_id, intervention_type, workflow_status) VALUES (droits_essai.id('pr-A'), droits_essai.id('cl-A'), droits_essai.id('i-entretien'), 'entretien', 'planifie');
INSERT INTO public.majordhome_maintenance_visits (org_id, contract_id, visit_year, visit_date, status) VALUES (droits_essai.id('A'), droits_essai.id('ct-A'), 2026, '2026-06-01', 'completed');
INSERT INTO public.majordhome_certificats (org_id, intervention_id, client_id, equipement_type, technicien_nom, date_intervention, mode) VALUES (droits_essai.id('A'), droits_essai.id('i-entretien'), droits_essai.id('cl-A'), 'poele', 'T', CURRENT_DATE, 'allege');
DO $$ BEGIN IF droits_essai.touche('DELETE FROM public.majordhome_certificats') <> 0 THEN RAISE EXCEPTION '(A) technicien retire un certificat'; END IF; END $$;
SELECT droits_essai.refuse('(A) technicien offre une pièce', format('SELECT public.certificat_set_piece_offert(%L, 0, true)', droits_essai.id('i-entretien')), 'team_leader_required');
DO $$ BEGIN IF droits_essai.touche(format('DELETE FROM public.majordhome_interventions WHERE id = %L', droits_essai.id('i-sav'))) <> 0 THEN RAISE EXCEPTION '(A) technicien supprime un SAV'; END IF; END $$;
RESET ROLE;

-- B. Commercial sans droit sur le SAV : il le planifie et y fait un devis, il ne le déplace pas autrement.
SELECT droits_essai.agir('kevin');
SELECT droits_essai.refuse('(B) commercial déplace un SAV', format(:'maj', 'workflow_status = ''realise''', droits_essai.id('i-sav')), 'droit_sav_modifier');
SELECT droits_essai.refuse('(B) commercial écrit les notes d''un SAV', format(:'maj', 'report_notes = ''x''', droits_essai.id('i-sav')), 'droit_sav_modifier');
SELECT droits_essai.refuse('(B) commercial modifie un entretien', format(:'maj', 'report_notes = ''autre''', droits_essai.id('i-entretien')), 'droit_entretien_modifier');
DO $$ DECLARE s text; BEGIN
  FOREACH s IN ARRAY ARRAY['devis_status = ''envoye'', devis_amount = 120, workflow_status = ''devis_envoye''',
      'workflow_status = ''planifie'', scheduled_date = CURRENT_DATE, planned_team_size = 2', 'workflow_status = ''a_planifier''', 'sav_description = ''précisé au RDV'', sav_urgency = ''urgent''', 'equipment_id = NULL, tags = ARRAY[''x'']'] LOOP
    IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET %s WHERE id = %L', s, droits_essai.id('i-sav'))) <> 1 THEN RAISE EXCEPTION '(B) ricochet : %', s; END IF;
  END LOOP;
  IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET workflow_status = ''facture'' WHERE id = %L', droits_essai.id('i-sav-fait'))) <> 1 THEN RAISE EXCEPTION '(B) encaisser'; END IF;
END $$;
RESET ROLE;

-- C. Responsable : tout, sauf supprimer. Bureau : il retire un « conforme ». Voisin et suspendu : rien.
SELECT droits_essai.agir('responsable');
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET sav_urgency = ''urgent'', parts_order_status = ''commande'', workflow_status = ''demande'' WHERE id = %L', droits_essai.id('i-sav'))) <> 1 THEN RAISE EXCEPTION '(C) responsable'; END IF;
  IF droits_essai.touche('DELETE FROM public.majordhome_certificats') <> 1 THEN RAISE EXCEPTION '(C) conforme retiré'; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('voisin');
DO $$ BEGIN IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET report_notes = ''x'' WHERE id = %L', droits_essai.id('i-sav'))) <> 0 THEN RAISE EXCEPTION '(C) voisin'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('suspendu');
DO $$ BEGIN IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET report_notes = ''x'' WHERE id = %L', droits_essai.id('i-sav'))) <> 0 THEN RAISE EXCEPTION '(C) suspendu'; END IF; END $$;
RESET ROLE;

-- D. « Clients : modifier » fermé au technicien : il ouvre quand même l'entretien, plus dépendant des clients.
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'technicien', 'clients', 'edit', false);
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF droits_essai.touche(format('UPDATE public.majordhome_interventions SET report_notes = ''sans clients'' WHERE id = %L', droits_essai.id('i-entretien'))) <> 1 THEN RAISE EXCEPTION '(D) entretien lié aux clients'; END IF; END $$;
RESET ROLE;

-- E. Devis « les siens » : celui que j'ai créé, celui de mon lead ; pas celui d'un collègue.
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'devis', 'edit', true, 'siens');
RESET ROLE;
INSERT INTO majordhome.quotes (id, org_id, quote_number, lead_id, created_by) VALUES (droits_essai.id('q-lead-kevin'), droits_essai.id('A'), 'ESSAI-3', droits_essai.id('l-kevin'), droits_essai.id('admin'));
SELECT droits_essai.agir('kevin');
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE public.majordhome_quotes_write SET subject = ''x'' WHERE id = %L', droits_essai.id('q-kevin'))) <> 1 THEN RAISE EXCEPTION '(E) devis que j''ai créé'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_quotes_write SET subject = ''x'' WHERE id = %L', droits_essai.id('q-lead-kevin'))) <> 1 THEN RAISE EXCEPTION '(E) devis de mon lead'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_quotes_write SET subject = ''x'' WHERE id = %L', droits_essai.id('q-michel'))) <> 0 THEN RAISE EXCEPTION '(E) devis d''un collègue'; END IF;
  IF NOT public.devis_can(droits_essai.id('q-kevin'), 'edit') OR public.devis_can(droits_essai.id('q-michel'), 'edit') THEN RAISE EXCEPTION '(E) devis_can'; END IF;
  IF (SELECT lead_assigned_user_id FROM public.majordhome_quotes WHERE id = droits_essai.id('q-lead-kevin')) <> droits_essai.id('f-kevin') THEN RAISE EXCEPTION '(E) vue'; END IF;
END $$;
INSERT INTO public.majordhome_quote_lines_write (quote_id, designation) VALUES (droits_essai.id('q-lead-kevin'), 'Pose');
SELECT droits_essai.refuse('(E) ligne sur le devis d''un collègue', format('INSERT INTO public.majordhome_quote_lines_write (quote_id, designation) VALUES (%L, ''x'')', droits_essai.id('q-michel')), 'row-level security');
SELECT droits_essai.refuse('(E) le lead du collègue ne suit plus', format('SELECT public.update_majordhome_lead(%L, %L::jsonb)', droits_essai.id('l-devis'), '{"order_amount_ht": 999}'), 'droit_lead_modifier');
RESET ROLE;
SELECT droits_essai.agir('admin');
SELECT public.org_role_permissions_reset(droits_essai.id('A'), r) FROM unnest(ARRAY['commercial','technicien']) r;
RESET ROLE;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.devis_can(uuid,text)','majordhome.devis_est_le_mien(uuid,uuid,uuid)','majordhome.lead_a_un_devis_modifiable(uuid,uuid)','public.maintenance_visit_clear(uuid)'] LOOP
    IF f <> 'public.maintenance_visit_clear(uuid)' AND has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(F) anon exécute %', f; END IF;
  END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub', '', false);
\o
\echo assert-droits-interventions : OK
