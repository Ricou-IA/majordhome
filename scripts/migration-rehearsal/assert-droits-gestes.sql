-- assert-droits-gestes.sql — vérifie 20270109_1 : chaque geste « responsable » suit la grille, chaque
-- module a son droit, un profil maison vit sa vie, la place au planning se règle à part.
-- Joue fixture-droits.sql d'abord.
\set regle 'SELECT public.org_upsert_role_permission(%L, %L, %L, %L, %L)'
\o /dev/null

-- A. D'origine : factures, journées, tournées au responsable ; ni au commercial ni au technicien.
DO $$ DECLARE qui text; g text[]; BEGIN
  FOREACH qui IN ARRAY ARRAY['responsable','kevin','tech'] LOOP
    PERFORM set_config('request.jwt.claim.sub', droits_essai.id(qui)::text, true);
    FOREACH g SLICE 1 IN ARRAY ARRAY[['facturation','emettre'],['facturation','mensualiser'],['planning','chiffre'],['planning','journees'],
        ['entretiens','certificats'],['boutique','traiter'],['boutique','tournees']] LOOP
      IF majordhome.role_can(droits_essai.id('A'), g[1], g[2]) IS DISTINCT FROM (qui = 'responsable') THEN RAISE EXCEPTION '(A) % %.%', qui, g[1], g[2]; END IF;
    END LOOP;
    IF NOT majordhome.role_can(droits_essai.id('A'), 'facturation', 'encaisser') THEN RAISE EXCEPTION '(A) % encaisser', qui; END IF;
    IF majordhome.role_can(droits_essai.id('A'), 'campagnes', 'view') OR majordhome.role_can(droits_essai.id('A'), 'cedants', 'view')
       OR majordhome.role_can(droits_essai.id('A'), 'visibilite', 'view') OR majordhome.role_can(droits_essai.id('A'), 'settings', 'view') THEN
      RAISE EXCEPTION '(A) % ouvre un module réservé', qui; END IF;
  END LOOP;
END $$;

-- B. Factures : la fonction refuse, puis accepte dès que la grille l'ouvre.
SELECT droits_essai.agir('kevin');
SELECT droits_essai.refuse('(B) commercial facture', format('SELECT public.invoice_create_draft(%L, ''[{"label":"x"}]'')', json_build_object('org_id', droits_essai.id('A'))), 'team_leader_required');
RESET ROLE;
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'facturation', 'emettre', true);
RESET ROLE;
SELECT droits_essai.agir('kevin');
DO $$ DECLARE v uuid; BEGIN
  v := public.invoice_create_draft(json_build_object('org_id', droits_essai.id('A'), 'total_ht', 100, 'total_tva', 10, 'total_ttc', 110)::jsonb,
                                   '[{"label":"Entretien","unit_price_ht":100,"ht":100,"tva":10,"ttc":110,"vat_rate":10}]'::jsonb);
  PERFORM public.invoice_issue(v);
  PERFORM public.invoice_cancel_with_credit_note(v);
END $$;
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF droits_essai.touche('UPDATE majordhome.invoices SET pdf_path = ''x''') <> 0 THEN RAISE EXCEPTION '(B) technicien modifie une facture'; END IF; END $$;
RESET ROLE;

-- C. Journées du planning.
SELECT droits_essai.agir('tech');
SELECT droits_essai.refuse('(C) technicien règle un départ', format('SELECT * FROM public.team_member_set_day_endpoints(%L, CURRENT_DATE, ''agence'', NULL)', droits_essai.id('t-tech')), 'droit_planning_journees');
RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT count(*) FROM public.team_member_set_day_endpoints(droits_essai.id('t-tech'), CURRENT_DATE, 'agence', NULL);
INSERT INTO majordhome.journees_secteur (org_id, date, team_member_id, origine) VALUES (droits_essai.id('A'), CURRENT_DATE, droits_essai.id('t-tech'), 'deduite');
RESET ROLE;

-- D. Contrats : tout profil d'origine les modifie ; prix forcé, remise et suppression à l'administrateur.
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF droits_essai.touche(format('UPDATE majordhome.contracts SET signed_at = now(), amount = 200 WHERE id = %L', droits_essai.id('ct-A'))) <> 1 THEN RAISE EXCEPTION '(D) signature sur place'; END IF; END $$;
INSERT INTO majordhome.contract_equipments (contract_id, equipment_id) VALUES (droits_essai.id('ct-A'), droits_essai.id('eq'));
RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT droits_essai.refuse('(D) remise d''un responsable', format('UPDATE majordhome.contracts SET exceptional_discount = 20 WHERE id = %L', droits_essai.id('ct-A')), 'droit_contrat_prix');
SELECT droits_essai.refuse('(D) prix forcé d''un responsable', format('INSERT INTO majordhome.contract_pricing_items (contract_id, equipment_id, equipment_type_id, zone_id, quantity, base_price, unit_price, line_total) VALUES (%L, %L, %L, %L, 1, 1, 1, 1)', droits_essai.id('ct-A'), droits_essai.id('eq'), droits_essai.id('ty'), droits_essai.id('zo')), 'row-level security');
INSERT INTO majordhome.contract_pricing_items (contract_id, equipment_type_id, zone_id, quantity, base_price, unit_price, line_total) VALUES (droits_essai.id('ct-A'), droits_essai.id('ty'), droits_essai.id('zo'), 1, 1, 1, 1);
DO $$ BEGIN IF droits_essai.touche(format('DELETE FROM majordhome.contracts WHERE id = %L', droits_essai.id('ct-A'))) <> 0 THEN RAISE EXCEPTION '(D) responsable supprime un contrat'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('admin');
UPDATE majordhome.contracts SET exceptional_discount = 20 WHERE id = droits_essai.id('ct-A');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'technicien', 'contrats', 'edit', false);
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF droits_essai.touche(format('UPDATE majordhome.contracts SET notes = ''x'' WHERE id = %L', droits_essai.id('ct-A'))) <> 0 THEN RAISE EXCEPTION '(D) contrat fermé au technicien'; END IF; END $$;
SELECT droits_essai.refuse('(D) appareil du contrat fermé', format('INSERT INTO majordhome.contract_equipments (contract_id, equipment_id) VALUES (%L, gen_random_uuid())', droits_essai.id('ct-A')), 'row-level security');
RESET ROLE;

-- E. Cédants et Prospection : deux droits sur un même fichier. Campagnes et visibilité fermées d'origine.
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'team_leader', 'prospection_commerciale', 'view', true);
SELECT droits_essai.refuse('(E) gérer les campagnes sous cadenas', format(:'regle', droits_essai.id('A'), 'team_leader', 'campagnes', 'gerer', true), 'droit_verrouille');
SELECT droits_essai.refuse('(E) paramètres sous cadenas', format(:'regle', droits_essai.id('A'), 'team_leader', 'settings', 'view', true), 'droit_verrouille');
RESET ROLE;
SELECT droits_essai.agir('responsable');
DO $$ BEGIN
  IF droits_essai.touche(format('UPDATE majordhome.prospects SET notes = ''x'' WHERE id = %L', droits_essai.id('p-com'))) <> 1 THEN RAISE EXCEPTION '(E) prospection ouverte'; END IF;
  IF droits_essai.touche(format('UPDATE majordhome.prospects SET notes = ''x'' WHERE id = %L', droits_essai.id('p-ced'))) <> 0 THEN RAISE EXCEPTION '(E) cédants fermés'; END IF;
END $$;
SELECT droits_essai.refuse('(E) texte d''une campagne', format('INSERT INTO majordhome.mail_campaigns (org_id, key, label) VALUES (%L, ''x'', ''x'')', droits_essai.id('A')), 'row-level security');
SELECT droits_essai.refuse('(E) note sur un cédant', format('INSERT INTO majordhome.prospect_interactions (prospect_id, type) VALUES (%L, ''note'')', droits_essai.id('p-ced')), 'row-level security');
SELECT droits_essai.refuse('(E) liste de mots-clés', format('INSERT INTO majordhome.geogrid_keyword_lists (org_id, name) VALUES (%L, ''x'')', droits_essai.id('A')), 'row-level security');
RESET ROLE;

-- F. Un profil maison copie, puis ne suit plus. La place au planning ne bouge plus avec le profil.
SELECT droits_essai.agir('admin');
DO $$ DECLARE v majordhome.org_roles; BEGIN
  v := public.org_role_create(droits_essai.id('A'), 'Commercial confirmé', 'commercial');
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_role_permissions WHERE org_id = droits_essai.id('A') AND role = v.code AND resource = 'facturation' AND action = 'emettre' AND allowed) THEN
    RAISE EXCEPTION '(F) réglages non copiés'; END IF;
  PERFORM public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'facturation', 'emettre', false);
  PERFORM public.member_set_org_role(droits_essai.id('A'), droits_essai.id('tech'), v.id);
  IF (SELECT role FROM majordhome.team_members WHERE id = droits_essai.id('t-tech')) <> 'technician' THEN RAISE EXCEPTION '(F) place au planning déplacée'; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ BEGIN IF NOT majordhome.role_can(droits_essai.id('A'), 'facturation', 'emettre') THEN RAISE EXCEPTION '(F) le profil a suivi son origine'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('admin');
SELECT public.member_set_org_role(droits_essai.id('A'), droits_essai.id('tech'), NULL);
SELECT public.update_member_role(droits_essai.id('A'), droits_essai.id('tech'), 'user', 'Technicien', 'member');
SELECT public.team_member_set_planning_role(droits_essai.id('t-tech'), 'commercial');
DO $$ BEGIN IF (SELECT role FROM majordhome.team_members WHERE id = droits_essai.id('t-tech')) <> 'commercial' THEN RAISE EXCEPTION '(F) place non posée'; END IF; END $$;
SELECT public.team_member_set_planning_role(droits_essai.id('t-tech'), 'technician');
SELECT public.org_role_permissions_reset(droits_essai.id('A'), r) FROM unnest(ARRAY['commercial','technicien','team_leader']) r;
RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT droits_essai.refuse('(F) responsable déplace quelqu''un', format('SELECT public.team_member_set_planning_role(%L, ''admin'')', droits_essai.id('t-tech')), 'org_admin_required');
RESET ROLE;
SELECT droits_essai.agir('suspendu');
SELECT droits_essai.refuse('(F) administrateur suspendu', format(:'regle', droits_essai.id('A'), 'commercial', 'planning', 'chiffre', true), 'org_admin_required');
RESET ROLE;

-- G. Exécution fermée à anon.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.team_member_set_planning_role(uuid,text)','majordhome.contrat_can(uuid,text)','majordhome.prospect_can(uuid,text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(G) anon exécute %', f; END IF;
  END LOOP;
END $$;
SELECT set_config('request.jwt.claim.sub', '', false);
\o
\echo assert-droits-gestes : OK
