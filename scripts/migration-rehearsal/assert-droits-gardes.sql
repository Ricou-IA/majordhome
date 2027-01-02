-- assert-droits-gardes.sql — vérifie 20270108_2 : ce que chaque profil peut écrire, et les conséquences
-- d'un geste d'un autre module qui doivent continuer de passer. Joue fixture-droits.sql d'abord.
\set maj 'SELECT public.update_majordhome_lead(%L, %L::jsonb)'
\o /dev/null

-- A. Technicien : ne modifie, ne crée, ne supprime aucun lead ; ne touche pas un devis.
SELECT droits_essai.agir('tech');
SELECT droits_essai.refuse('(A) technicien modifie un lead', format(:'maj', droits_essai.id('l-kevin'), '{"notes":"x"}'), 'droit_lead_modifier');
SELECT droits_essai.refuse('(A) technicien retire un lead', format(:'maj', droits_essai.id('l-kevin'), '{"is_deleted":true}'), 'droit_lead_modifier');
SELECT droits_essai.refuse('(A) technicien attribue', format(:'maj', droits_essai.id('l-kevin'), json_build_object('assigned_user_id', droits_essai.id('f-michel'))), 'droit_lead_attribuer');
SELECT droits_essai.refuse('(A) technicien crée un lead', format('SELECT public.create_majordhome_lead(%L::jsonb)', json_build_object('org_id', droits_essai.id('A'), 'last_name', 'X')), 'droit_lead_creer');
SELECT droits_essai.refuse('(A) technicien note un échange', format('SELECT public.create_majordhome_lead_interaction(%L::jsonb)', json_build_object('lead_id', droits_essai.id('l-kevin'), 'channel', 'note', 'summary', 'x')), 'droit_lead_modifier');
SELECT droits_essai.refuse('(A) technicien ajoute une ligne de devis', format('INSERT INTO public.majordhome_quote_lines_write (quote_id, designation) VALUES (%L, ''x'')', droits_essai.id('q-michel')), 'row-level security');
-- le géocodage et la fiche client créée passent
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), '{"latitude":43.9,"longitude":1.9,"zone":"Gaillac"}');
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), json_build_object('client_id', gen_random_uuid(), 'converted_date', CURRENT_DATE)::jsonb);
RESET ROLE;

-- B. Commercial : les siens (sa fiche, l'ancienne aussi), pas ceux des autres.
SELECT droits_essai.agir('kevin');
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), '{"notes":"à moi","phone":"0600000000"}');
SELECT public.update_majordhome_lead(droits_essai.id('l-ancien'), '{"notes":"à moi aussi"}');
SELECT public.create_majordhome_lead_interaction(json_build_object('lead_id', droits_essai.id('l-kevin'), 'channel', 'note', 'summary', 'appelé')::jsonb);
SELECT droits_essai.refuse('(B) lead d''un collègue', format(:'maj', droits_essai.id('l-michel'), '{"notes":"x"}'), 'droit_lead_modifier');
SELECT droits_essai.refuse('(B) lead sans commercial', format(:'maj', droits_essai.id('l-personne'), '{"notes":"x"}'), 'droit_lead_modifier');
SELECT droits_essai.refuse('(B) réattribuer sans le droit', format(:'maj', droits_essai.id('l-kevin'), json_build_object('assigned_user_id', droits_essai.id('f-michel'))), 'droit_lead_attribuer');
-- renvoyer le même commercial (la fiche l'envoie toujours) n'est pas réattribuer
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), json_build_object('assigned_user_id', droits_essai.id('f-kevin'), 'notes', 'ok')::jsonb);
-- requalifier un lead (suppression douce) reste possible sur les siens
SELECT public.update_majordhome_lead(droits_essai.id('l-ancien'), '{"is_deleted":true}');
-- il crée un lead, à son nom
SELECT count(*) FROM public.create_majordhome_lead(json_build_object('org_id', droits_essai.id('A'), 'last_name', 'NEUF', 'assigned_user_id', droits_essai.id('f-kevin'))::jsonb);
RESET ROLE;

-- C. Ricochets permis sur le lead d'un collègue.
SELECT droits_essai.agir('kevin');
--   RDV posé : date, lien, passage en « RDV planifié », premier commercial d'un lead sans commercial
SELECT public.update_majordhome_lead(droits_essai.id('l-michel'), json_build_object('appointment_date', CURRENT_DATE, 'status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 3))::jsonb);
SELECT public.update_majordhome_lead(droits_essai.id('l-personne'), json_build_object('assigned_user_id', droits_essai.id('f-michel'), 'status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 3))::jsonb);
--   mais pas un retour en arrière, ni un passage en « Perdu »
SELECT droits_essai.refuse('(C) reculer le lead d''un collègue', format(:'maj', droits_essai.id('l-michel'), json_build_object('status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 1))), 'droit_lead_modifier');
SELECT droits_essai.refuse('(C) perdre le lead d''un collègue', format(:'maj', droits_essai.id('l-devis'), json_build_object('status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 6))), 'droit_lead_modifier');
--   devis envoyé puis accepté : le lead suit (il a un devis)
SELECT public.update_majordhome_lead(droits_essai.id('l-devis'), json_build_object('status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 4), 'quote_sent_date', CURRENT_DATE, 'order_amount_ht', 1200)::jsonb);
SELECT public.update_majordhome_lead(droits_essai.id('l-devis'), json_build_object('status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 5), 'won_date', CURRENT_DATE)::jsonb);
--   un lead sans devis ne passe pas en « Devis envoyé » par quelqu'un qui n'y a pas droit
SELECT droits_essai.refuse('(C) devis envoyé sans devis', format(:'maj', droits_essai.id('l-michel'), json_build_object('status_id', (SELECT id FROM majordhome.statuses WHERE display_order = 4))), 'droit_lead_modifier');
--   lignes de devis : le droit « Devis : modifier » suffit
INSERT INTO public.majordhome_quote_lines_write (quote_id, designation) VALUES (droits_essai.id('q-michel'), 'Pose');
RESET ROLE;

-- D. Responsable et administrateur : tout ; l'attribution aussi.
SELECT droits_essai.agir('responsable');
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), json_build_object('notes', 'responsable', 'assigned_user_id', droits_essai.id('f-michel'))::jsonb);
SELECT public.update_majordhome_lead(droits_essai.id('l-kevin'), json_build_object('assigned_user_id', droits_essai.id('f-kevin'))::jsonb);
RESET ROLE;
SELECT droits_essai.agir('voisin');
SELECT droits_essai.refuse('(D) administrateur d''une autre entreprise', format(:'maj', droits_essai.id('l-kevin'), '{"notes":"x"}'), 'Acces refuse');
RESET ROLE;
SELECT droits_essai.agir('suspendu');
SELECT droits_essai.refuse('(D) administrateur suspendu', format(:'maj', droits_essai.id('l-kevin'), '{"notes":"x"}'), 'droit_lead_modifier');
RESET ROLE;

-- E. Chantiers, par la vue que l'application écrit. Depuis 20270111_2, un chantier qu'on ne voit pas n'y est plus :
--    l'écriture ne touche aucune ligne au lieu d'être refusée par la garde. Les deux conviennent.
CREATE FUNCTION droits_essai.sans_effet(p_quoi text, p_sql text, p_motif text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n int; BEGIN
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN IF SQLERRM ~ p_motif THEN RETURN; END IF; RAISE; END;
  IF n > 0 THEN RAISE EXCEPTION '% : accepté', p_quoi; END IF;
END $$;
GRANT EXECUTE ON FUNCTION droits_essai.sans_effet(text, text, text) TO authenticated;
SELECT droits_essai.agir('tech');
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET pv_reception_path = ''pv.pdf'' WHERE id = %L', droits_essai.id('c-michel'))) <> 1 THEN RAISE EXCEPTION '(E) PV sur place'; END IF;
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET chantier_status = ''realise'', updated_at = now() WHERE id = %L', droits_essai.id('c-michel'))) <> 1 THEN RAISE EXCEPTION '(E) réceptionner'; END IF;
END $$;
SELECT droits_essai.refuse('(E) technicien écrit les notes', format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''x'' WHERE id = %L', droits_essai.id('c-michel')), 'droit_chantier_modifier');
SELECT droits_essai.sans_effet('(E) technicien réceptionne un chantier non planifié', format('UPDATE public.majordhome_chantiers_write SET chantier_status = ''realise'' WHERE id = %L', droits_essai.id('c-kevin')), 'droit_chantier_modifier');
RESET ROLE;
SELECT droits_essai.agir('kevin');
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''à moi'', equipment_order_status = ''recu'' WHERE id = %L', droits_essai.id('c-kevin'))) <> 1 THEN RAISE EXCEPTION '(E) commercial, son chantier'; END IF;
  -- posé dessus au planning : c'est aussi le sien
  IF droits_essai.touche(format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''sur place'' WHERE id = %L', droits_essai.id('c-pose'))) <> 1 THEN RAISE EXCEPTION '(E) commercial au planning'; END IF;
END $$;
SELECT droits_essai.sans_effet('(E) commercial, chantier d''un collègue', format('UPDATE public.majordhome_chantiers_write SET chantier_notes = ''x'' WHERE id = %L', droits_essai.id('c-michel')), 'droit_chantier_modifier');
RESET ROLE;
SELECT droits_essai.agir('michel');
DO $$ BEGIN
  -- RDV d'installation posé sur le chantier d'un collègue : la carte passe en « Planifié » (vue réduite du planning, 20270111_1)
  IF droits_essai.touche(format('UPDATE %s SET chantier_status = ''planification'', planification_date = CURRENT_DATE WHERE id = %L',
       COALESCE(to_regclass('public.majordhome_chantiers_rdv'), 'public.majordhome_chantiers_write'::regclass), droits_essai.id('c-kevin'))) <> 1 THEN RAISE EXCEPTION '(E) RDV posé'; END IF;
END $$;
RESET ROLE;

-- F. Recherche : les siens, sauf le contrôle des doublons qui dit qui suit le lead.
SELECT droits_essai.agir('kevin');
DO $$ DECLARE o uuid := droits_essai.id('A'); n int; BEGIN
  SELECT count(*) INTO n FROM public.lead_search(o, 'dupont');
  IF n <> 1 THEN RAISE EXCEPTION '(F) recherche d''un commercial : % leads', n; END IF;
  -- Doublons : dans toute l'entreprise, par p_tous jusqu'au lot 3, par lead_doublons depuis 20270110_2.
  IF to_regprocedure('majordhome.mes_devis()') IS NULL THEN
    SELECT count(*) INTO n FROM public.lead_search(p_org_id => o, p_term => 'dupont', p_tous => true);
    IF n <> 3 THEN RAISE EXCEPTION '(F) doublons : % leads', n; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lead_search(p_org_id => o, p_term => 'dupont', p_tous => true) WHERE suivi_par = 'Michel') THEN RAISE EXCEPTION '(F) suivi_par'; END IF;
  ELSE
    SELECT count(*) INTO n FROM public.lead_search(p_org_id => o, p_term => 'dupont', p_tous => true);
    IF n <> 1 THEN RAISE EXCEPTION '(F) p_tous lève encore la portée : % leads', n; END IF;
  END IF;
  -- l'ancien site appelle avec quatre arguments nommés
  PERFORM * FROM public.lead_search(p_org_id => o, p_term => 'dupont', p_status_ids => NULL, p_limit => 8);
  SELECT count(*) INTO n FROM public.lead_search(p_org_id => droits_essai.id('B'), p_term => 'dupont', p_tous => true);
  IF n <> 0 THEN RAISE EXCEPTION '(F) fuite vers une autre entreprise : %', n; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.lead_search(droits_essai.id('A'), 'dupont')) THEN RAISE EXCEPTION '(F) technicien trouve des leads'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('responsable');
DO $$ DECLARE n int; BEGIN SELECT count(*) INTO n FROM public.lead_search(droits_essai.id('A'), 'dupont'); IF n <> 3 THEN RAISE EXCEPTION '(F) responsable : %', n; END IF; END $$;
RESET ROLE;

-- G. Sans utilisateur (crons, Pennylane, formulaires) : rien n'est retenu.
SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE majordhome.leads SET notes = 'cron', status_id = (SELECT id FROM majordhome.statuses WHERE display_order = 6) WHERE id = droits_essai.id('l-michel');
UPDATE majordhome.chantiers SET chantier_notes = 'cron' WHERE id = droits_essai.id('c-kevin');
INSERT INTO majordhome.lead_pennylane_quotes (org_id, lead_id, pennylane_quote_id, quote_status) VALUES (droits_essai.id('A'), droits_essai.id('l-kevin'), 42, 'pending');
-- devis Pennylane accepté par un utilisateur : le chantier que crée le déclencheur suit sans garde de plus
SELECT droits_essai.agir('kevin');
UPDATE majordhome.lead_pennylane_quotes SET quote_status = 'accepted' WHERE pennylane_quote_id = 42;
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM majordhome.lead_pennylane_quotes WHERE pennylane_quote_id = 42 AND chantier_id IS NOT NULL) THEN RAISE EXCEPTION '(G) chantier non créé'; END IF; END $$;
SELECT droits_essai.agir('tech');
SELECT droits_essai.refuse('(G) technicien touche un devis rattaché', 'UPDATE majordhome.lead_pennylane_quotes SET quote_status = ''refused'' WHERE pennylane_quote_id = 42', 'droit_devis_modifier');
RESET ROLE;

-- H. Rien d'ouvert à anon.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.lead_search(uuid,text,uuid[],integer,boolean)','majordhome.lead_modifiable(uuid,uuid)',
    'majordhome.chantier_est_le_mien(uuid,uuid,uuid)','majordhome.quote_lignes_modifiables(uuid)','majordhome.leads_garde_droits()',
    'majordhome.chantiers_garde_droits()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(H) anon exécute %', f; END IF;
  END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub', '', false);
\echo assert-droits-gardes : OK
