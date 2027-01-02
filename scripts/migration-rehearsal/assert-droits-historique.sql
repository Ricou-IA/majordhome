-- assert-droits-historique.sql — vérifie 20270112_1 : chaque changement de droit laisse une trace exacte, une seule,
-- lisible par l'administrateur de l'entreprise et par personne d'autre. Joue fixture-droits.sql d'abord.
\o /dev/null
DELETE FROM majordhome.role_permissions WHERE org_id = droits_essai.id('A');
DELETE FROM majordhome.member_org_roles WHERE org_id = droits_essai.id('A');
DELETE FROM majordhome.droits_historique;
UPDATE core.profiles SET business_role = 'Commercial', app_role = 'user' WHERE id = droits_essai.id('stagiaire');

/* Les lignes écrites depuis la dernière question, en clair : « genre profil/membre ressource.action avant>apres (auteur) ». */
CREATE TABLE droits_essai.lu (jusqua bigint); INSERT INTO droits_essai.lu VALUES (0);
CREATE FUNCTION droits_essai.trace(p_quoi text, VARIADIC p_attendu text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v text[]; BEGIN
  SELECT COALESCE(array_agg(concat_ws(' ', h.genre, COALESCE(h.profil_nom, h.profil), h.membre_nom, h.ressource || '.' || h.action,
           COALESCE(h.avant, '-') || '>' || COALESCE(h.apres, '-'), '(' || COALESCE(h.fait_par_nom, 'personne') || ')') ORDER BY h.id), '{}') INTO v
    FROM majordhome.droits_historique h WHERE h.id > (SELECT jusqua FROM droits_essai.lu);
  UPDATE droits_essai.lu SET jusqua = (SELECT COALESCE(max(id), 0) FROM majordhome.droits_historique);
  IF v IS DISTINCT FROM p_attendu THEN RAISE EXCEPTION '% : tracé %, attendu %', p_quoi, v, p_attendu; END IF;
END $$;
CREATE FUNCTION droits_essai.apprenti() RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ SELECT id FROM majordhome.org_roles WHERE code = 'apprenti' $$;
GRANT EXECUTE ON FUNCTION droits_essai.trace(text, text[]), droits_essai.apprenti() TO authenticated;

-- A. Un droit : avant et après sont ce que le profil pouvait VRAIMENT faire, droit d'origine compris.
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'pipeline', 'view', true, 'tous');
SELECT droits_essai.trace('(A) premier réglage', 'droit commercial pipeline.view siens>tous (Admin)');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'pipeline', 'view', true, 'tous');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'clients', 'create', true);   -- déjà ouvert d'origine
SELECT droits_essai.trace('(A) même valeur, rien à dire', VARIADIC '{}');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'clients', 'create', false);
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'technicien', 'chantiers', 'view', true, 'siens');
SELECT droits_essai.trace('(A) fermer, réduire', 'droit commercial clients.create tous>aucun (Admin)', 'droit technicien chantiers.view tous>siens (Admin)');

-- B. Droits d'origine : une ligne, avec le détail des seuls réglages qui changeaient quelque chose.
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'devis', 'create', true);      -- égal à l'origine
SELECT public.org_role_permissions_reset(droits_essai.id('A'), 'commercial');
SELECT droits_essai.trace('(B) droits d''origine', 'origine commercial ->- (Admin)');
SELECT public.org_role_permissions_reset(droits_essai.id('A'), 'commercial');
SELECT droits_essai.trace('(B) rien à remettre', VARIADIC '{}');
DO $$ DECLARE d jsonb; BEGIN
  SELECT details INTO d FROM public.majordhome_droits_historique WHERE genre = 'origine';
  IF d -> 'reglages' <> '[{"ressource":"clients","action":"create","avant":"aucun","apres":"tous"},{"ressource":"pipeline","action":"view","avant":"tous","apres":"siens"}]'::jsonb THEN RAISE EXCEPTION '(B) détail : %', d; END IF;
END $$;

-- C. Profils maison : créé, renommé, désactivé avec ses membres, supprimé.
SELECT public.org_role_create(droits_essai.id('A'), 'Apprenti', 'commercial');
SELECT droits_essai.trace('(C) créé', 'profil_cree Apprenti ->commercial (Admin)');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'apprenti', 'pipeline', 'view', true, 'tous');
SELECT droits_essai.trace('(C) réglé', 'droit Apprenti pipeline.view siens>tous (Admin)');
SELECT public.member_set_org_role(droits_essai.id('A'), droits_essai.id('stagiaire'), droits_essai.apprenti());
SELECT public.member_set_org_role(droits_essai.id('A'), droits_essai.id('stagiaire'), droits_essai.apprenti());
SELECT droits_essai.trace('(C) posé une fois', 'membre_profil Stagiaire commercial>Apprenti (Admin)');
SELECT public.org_role_update(droits_essai.apprenti(), 'Alternant', NULL);
SELECT public.org_role_update(droits_essai.apprenti(), 'Alternant', false);
SELECT droits_essai.trace('(C) renommé puis désactivé', 'profil_renomme Alternant Apprenti>Alternant (Admin)', 'profil_actif Alternant oui>non (Admin)');
SELECT public.org_role_update(droits_essai.apprenti(), NULL, true);
SELECT public.org_role_delete(droits_essai.apprenti());
SELECT droits_essai.trace('(C) réactivé, supprimé : le nom reste', 'profil_actif Alternant non>oui (Admin)', 'profil_supprime Alternant Alternant>- (Admin)');
DO $$ BEGIN IF (SELECT count(*) FROM public.majordhome_droits_historique WHERE genre IN ('profil_actif', 'profil_supprime') AND details = '{"modele":"commercial","membres":["Stagiaire"]}') <> 3 THEN RAISE EXCEPTION '(C) membres concernés'; END IF; END $$;

-- D. Rôle d'un membre, et « suit des leads ».
SELECT public.update_member_role(droits_essai.id('A'), droits_essai.id('stagiaire'), 'user', 'Technicien', 'member');
SELECT public.update_member_role(droits_essai.id('A'), droits_essai.id('stagiaire'), 'user', 'Technicien', 'member');
SELECT public.update_member_role(droits_essai.id('A'), droits_essai.id('stagiaire'), 'org_admin', NULL, 'org_admin');
SELECT droits_essai.trace('(D) rôle', 'membre_profil Stagiaire commercial>technicien (Admin)', 'membre_profil Stagiaire technicien>org_admin (Admin)');
SELECT public.update_member_role(droits_essai.id('A'), droits_essai.id('stagiaire'), 'user', 'Commercial', 'member');
SELECT public.commercial_set_for_user(droits_essai.id('A'), droits_essai.id('sansfiche'), true);
SELECT public.commercial_set_for_user(droits_essai.id('A'), droits_essai.id('sansfiche'), true);
SELECT public.commercial_set_for_user(droits_essai.id('A'), droits_essai.id('sansfiche'), false);
SELECT public.commercial_set_for_user(droits_essai.id('A'), droits_essai.id('tech'), false);   -- n'en suivait pas
SELECT droits_essai.trace('(D) suit des leads', 'membre_profil Stagiaire org_admin>commercial (Admin)', 'membre_leads Sans fiche non>oui (Admin)', 'membre_leads Sans fiche oui>non (Admin)');

-- E. Un refus ne change rien et n'écrit rien. Personne n'écrit ni n'efface le journal.
SELECT droits_essai.refuse('(E) droit verrouillé', format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''clients'', ''delete'', true)', droits_essai.id('A')), 'droit_verrouille');
SELECT droits_essai.refuse('(E) effacer', 'DELETE FROM public.majordhome_droits_historique', 'permission denied');
SELECT droits_essai.refuse('(E) effacer la table', 'DELETE FROM majordhome.droits_historique', 'permission denied');
SELECT droits_essai.refuse('(E) noter à la main', format('SELECT majordhome.droits_noter(%L, ''droit'', ''a'', ''b'')', droits_essai.id('A')), 'permission denied');
SELECT droits_essai.refuse('(E) ajout noté par un membre', format('SELECT public.membre_ajout_noter(%L, %L, %L)', droits_essai.id('A'), droits_essai.id('tech'), droits_essai.id('admin')), 'permission denied');
RESET ROLE;
SELECT droits_essai.agir('responsable');
SELECT droits_essai.refuse('(E) responsable règle un droit', format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''pipeline'', ''view'', true, ''tous'')', droits_essai.id('A')), 'org_admin_required');
RESET ROLE;
SELECT droits_essai.trace('(E) aucun refus tracé', VARIADIC '{}');

-- F. Lu par l'administrateur de l'entreprise, et lui seul.
DO $$ DECLARE p text; n int; BEGIN
  FOREACH p IN ARRAY ARRAY['responsable', 'kevin', 'tech', 'suspendu', 'voisin'] LOOP
    PERFORM droits_essai.agir(p); SELECT count(*) INTO n FROM public.majordhome_droits_historique; RESET ROLE;
    IF n <> 0 THEN RAISE EXCEPTION '(F) % lit % ligne(s)', p, n; END IF;
  END LOOP;
  PERFORM droits_essai.agir('admin'); SELECT count(*) INTO n FROM public.majordhome_droits_historique; RESET ROLE;
  IF n <> 16 THEN RAISE EXCEPTION '(F) administrateur : % lignes', n; END IF;
END $$;
SELECT droits_essai.agir('voisin');
SELECT public.org_upsert_role_permission(droits_essai.id('B'), 'commercial', 'devis', 'view', false);
DO $$ BEGIN IF (SELECT count(*) FROM public.majordhome_droits_historique) <> 1 THEN RAISE EXCEPTION '(F) chez lui'; END IF; END $$; RESET ROLE;
SELECT droits_essai.trace('(F) voisin', 'droit commercial devis.view tous>aucun (Voisin)');

-- G. Membre ajouté par l'edge : service_role note qui l'a demandé. anon n'a rien.
GRANT USAGE ON SCHEMA droits_essai TO service_role; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA droits_essai TO service_role;
SELECT set_config('request.jwt.claim.sub', '', false); SET ROLE service_role;
SELECT public.membre_ajout_noter(droits_essai.id('A'), droits_essai.id('tech'), droits_essai.id('admin'));
SELECT droits_essai.refuse('(G) inconnu de l''entreprise', format('SELECT public.membre_ajout_noter(%L, %L, %L)', droits_essai.id('A'), droits_essai.id('voisin'), droits_essai.id('admin')), 'membre_introuvable');
RESET ROLE;
SELECT droits_essai.trace('(G) ajouté', 'membre_ajoute Technicien ->technicien (Admin)');
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['majordhome.droits_noter(uuid,text,text,text,text,uuid,text,text,text,jsonb,uuid)', 'majordhome.portee_du_profil(uuid,text,text,text,text)', 'majordhome.profil_du_membre(uuid,uuid)',
      'majordhome.membres_du_profil(uuid)', 'majordhome.membre_profil_noter(uuid,uuid,text)', 'public.membre_ajout_noter(uuid,uuid,uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(G) ouverte : %', f; END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.majordhome_droits_historique', 'SELECT') OR has_table_privilege('authenticated', 'majordhome.droits_historique', 'INSERT') THEN RAISE EXCEPTION '(G) table trop ouverte'; END IF;
END $$;
-- Le décor est rendu comme trouvé : parite-droits.mjs compte sur le profil maison du stagiaire.
DELETE FROM majordhome.role_permissions WHERE org_id = droits_essai.id('B');
INSERT INTO majordhome.member_org_roles (org_id, user_id, org_role_id) VALUES (droits_essai.id('A'), droits_essai.id('stagiaire'), droits_essai.id('p-stag'))
  ON CONFLICT (org_id, user_id) DO UPDATE SET org_role_id = EXCLUDED.org_role_id;
\o
\echo assert-droits-historique : OK
