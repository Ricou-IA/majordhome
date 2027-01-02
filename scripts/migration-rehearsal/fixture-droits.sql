-- fixture-droits.sql — deux entreprises et une personne par profil, pour assert-droits-portee.sql et
-- assert-droits-gardes.sql, assert-droits-gestes.sql, assert-droits-interventions.sql. À jouer en `--migration`, après les migrations 20270108 et 20270109.
-- `droits_essai.agir(personne)` prend la place d'un compte ; `refuse(…)` exige un refus précis.
CREATE SCHEMA droits_essai;
GRANT USAGE ON SCHEMA droits_essai TO authenticated;

CREATE FUNCTION droits_essai.id(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('droits:' || p)::uuid $$;

CREATE FUNCTION droits_essai.agir(p text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', droits_essai.id(p)::text, false);
  EXECUTE 'SET ROLE authenticated';
END $$;

/* La requête doit échouer sur ce motif ; sinon l'essai échoue. */
CREATE FUNCTION droits_essai.refuse(p_quoi text, p_sql text, p_motif text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ~ p_motif THEN RETURN; END IF;
    RAISE EXCEPTION '% : refus « % » attendu, reçu « % » (%)', p_quoi, p_motif, SQLERRM, SQLSTATE;
  END;
  RAISE EXCEPTION '% : accepté, alors qu''un refus « % » était attendu', p_quoi, p_motif;
END $$;

/* Lignes touchées par une écriture. */
CREATE FUNCTION droits_essai.touche(p_sql text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int; BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA droits_essai TO authenticated;

INSERT INTO core.organizations (id, name, slug, settings) VALUES
  (droits_essai.id('A'), 'Essai A', 'essai-droits-a', '{}'), (droits_essai.id('B'), 'Essai B', 'essai-droits-b', '{}');
INSERT INTO majordhome.organizations (id, name, slug, core_org_id) VALUES
  (droits_essai.id('mA'), 'Essai A', 'essai-droits-a', droits_essai.id('A')), (droits_essai.id('mB'), 'Essai B', 'essai-droits-b', droits_essai.id('B'));

-- org_id laissé vide sur les profils : l'adhésion est posée à la main, comme le fait la création d'un membre.
INSERT INTO core.profiles (id, full_name, app_role, business_role) VALUES
  (droits_essai.id('admin'),       'Admin',        'org_admin',   NULL),
  (droits_essai.id('responsable'), 'Responsable',  'team_leader', NULL),
  (droits_essai.id('kevin'),       'Kevin',        'user',        'Commercial'),
  (droits_essai.id('michel'),      'Michel',       'user',        'Commercial'),
  (droits_essai.id('sansfiche'),   'Sans fiche',   'user',        'Commercial'),
  (droits_essai.id('tech'),        'Technicien',   'user',        'Technicien'),
  (droits_essai.id('stagiaire'),   'Stagiaire',    'user',        'Commercial'),
  (droits_essai.id('suspendu'),    'Suspendu',     'org_admin',   NULL),
  (droits_essai.id('voisin'),      'Voisin',       'org_admin',   NULL);
INSERT INTO core.organization_members (org_id, user_id, role, status) VALUES
  (droits_essai.id('A'), droits_essai.id('admin'),       'org_admin',   'active'),
  (droits_essai.id('A'), droits_essai.id('responsable'), 'team_leader', 'active'),
  (droits_essai.id('A'), droits_essai.id('kevin'),       'member',      'active'),
  (droits_essai.id('A'), droits_essai.id('michel'),      'member',      'active'),
  (droits_essai.id('A'), droits_essai.id('sansfiche'),   'member',      'active'),
  (droits_essai.id('A'), droits_essai.id('tech'),        'member',      'active'),
  (droits_essai.id('A'), droits_essai.id('stagiaire'),   'member',      'active'),
  (droits_essai.id('A'), droits_essai.id('suspendu'),    'org_admin',   'disabled'),
  (droits_essai.id('B'), droits_essai.id('voisin'),      'org_admin',   'active');

-- Fiches commerciales : Kevin en a deux, dont une désactivée ; « sansfiche » n'en a pas.
INSERT INTO majordhome.commercials (id, org_id, full_name, profile_id, is_active) VALUES
  (droits_essai.id('f-kevin'),   droits_essai.id('A'), 'Kevin',            droits_essai.id('kevin'),  true),
  (droits_essai.id('f-kevin-0'), droits_essai.id('A'), 'Kevin (ancienne)', droits_essai.id('kevin'),  false),
  (droits_essai.id('f-michel'),  droits_essai.id('A'), 'Michel',           droits_essai.id('michel'), true),
  (droits_essai.id('f-stag'),    droits_essai.id('A'), 'Stagiaire',        droits_essai.id('stagiaire'), true),
  (droits_essai.id('f-voisin'),  droits_essai.id('B'), 'Voisin',           droits_essai.id('voisin'), true);
INSERT INTO majordhome.team_members (id, org_id, first_name, last_name, role, user_id, email) VALUES
  (droits_essai.id('t-kevin'), droits_essai.id('mA'), 'Kevin', 'K', 'commercial', droits_essai.id('kevin'), 'k@essai.test'),
  (droits_essai.id('t-tech'),  droits_essai.id('mA'), 'Tech',  'T', 'technician', droits_essai.id('tech'),  't@essai.test');

INSERT INTO majordhome.statuses (id, label, display_order)
SELECT droits_essai.id('s' || o), l, o FROM (VALUES (1,'Nouveau'),(2,'Contacté'),(3,'RDV planifié'),(4,'Devis envoyé'),(5,'Gagné'),(6,'Perdu')) v(o, l)
ON CONFLICT (label) DO NOTHING;

INSERT INTO majordhome.leads (id, org_id, last_name, first_name, status_id, assigned_user_id) VALUES
  (droits_essai.id('l-kevin'),    droits_essai.id('A'), 'DUPONT',  'Lead de Kevin',  (SELECT id FROM majordhome.statuses WHERE display_order = 1), droits_essai.id('f-kevin')),
  (droits_essai.id('l-ancien'),   droits_essai.id('A'), 'DUPONT',  'Ancien Kevin',   (SELECT id FROM majordhome.statuses WHERE display_order = 1), droits_essai.id('f-kevin-0')),
  (droits_essai.id('l-michel'),   droits_essai.id('A'), 'DUPONT',  'Lead de Michel', (SELECT id FROM majordhome.statuses WHERE display_order = 1), droits_essai.id('f-michel')),
  (droits_essai.id('l-devis'),    droits_essai.id('A'), 'DEVISE',  'Lead de Michel', (SELECT id FROM majordhome.statuses WHERE display_order = 3), droits_essai.id('f-michel')),
  (droits_essai.id('l-personne'), droits_essai.id('A'), 'DUPONT',  'Sans commercial',(SELECT id FROM majordhome.statuses WHERE display_order = 1), NULL),
  (droits_essai.id('l-voisin'),   droits_essai.id('B'), 'DUPONT',  'Autre société',  (SELECT id FROM majordhome.statuses WHERE display_order = 1), droits_essai.id('f-voisin'));
INSERT INTO majordhome.quotes (id, org_id, quote_number, lead_id, created_by) VALUES
  (droits_essai.id('q-michel'), droits_essai.id('A'), 'ESSAI-1', droits_essai.id('l-devis'), droits_essai.id('michel'));
INSERT INTO majordhome.chantiers (id, org_id, lead_id, chantier_status) VALUES
  (droits_essai.id('c-kevin'),  droits_essai.id('A'), droits_essai.id('l-kevin'),  'gagne'),
  (droits_essai.id('c-michel'), droits_essai.id('A'), droits_essai.id('l-michel'), 'planification'),
  (droits_essai.id('c-pose'),   droits_essai.id('A'), droits_essai.id('l-devis'),  'commande_recue');
-- Kevin est posé au planning sur un chantier de Michel, et un RDV annulé ne compte pas.
INSERT INTO majordhome.appointments (id, org_id, chantier_id, scheduled_date, scheduled_start, appointment_type, status, assigned_commercial_id) VALUES
  (droits_essai.id('r-pose'),   droits_essai.id('mA'), droits_essai.id('c-pose'),   CURRENT_DATE, '08:00', 'installation', 'scheduled', NULL),
  (droits_essai.id('r-annule'), droits_essai.id('mA'), droits_essai.id('c-michel'), CURRENT_DATE, '08:00', 'installation', 'cancelled', droits_essai.id('t-kevin'));
INSERT INTO majordhome.appointment_technicians (appointment_id, technician_id) VALUES (droits_essai.id('r-pose'), droits_essai.id('t-kevin'));

-- Profil maison « Stagiaire » bâti sur Commercial.
INSERT INTO majordhome.org_roles (id, org_id, code, label, base_role) VALUES
  (droits_essai.id('p-stag'), droits_essai.id('A'), 'stagiaire', 'Stagiaire', 'commercial');
INSERT INTO majordhome.member_org_roles (org_id, user_id, org_role_id) VALUES
  (droits_essai.id('A'), droits_essai.id('stagiaire'), droits_essai.id('p-stag'));

-- ── Lot 3 : contrats, entretiens, SAV, factures, boutique, prospects ────────
INSERT INTO core.projects (id, org_id, name) VALUES
  (droits_essai.id('pr-A'), droits_essai.id('A'), 'Client A'), (droits_essai.id('pr-B'), droits_essai.id('B'), 'Client B');
INSERT INTO majordhome.clients (id, org_id, project_id, last_name, first_name, display_name) VALUES
  (droits_essai.id('cl-A'), droits_essai.id('A'), droits_essai.id('pr-A'), 'CLIENT', 'A', 'CLIENT A');
INSERT INTO majordhome.contracts (id, org_id, client_id, status, amount) VALUES
  (droits_essai.id('ct-A'), droits_essai.id('A'), droits_essai.id('cl-A'), 'active', 180);
INSERT INTO majordhome.interventions (id, project_id, client_id, contract_id, intervention_type, workflow_status, status, created_by) VALUES
  (droits_essai.id('i-entretien'), droits_essai.id('pr-A'), droits_essai.id('cl-A'), droits_essai.id('ct-A'), 'entretien', 'planifie', 'scheduled', droits_essai.id('responsable')),
  (droits_essai.id('i-sav'),       droits_essai.id('pr-A'), droits_essai.id('cl-A'), NULL, 'sav', 'demande', 'scheduled', droits_essai.id('responsable')),
  (droits_essai.id('i-sav-fait'),  droits_essai.id('pr-A'), droits_essai.id('cl-A'), NULL, 'sav', 'realise', 'completed', droits_essai.id('responsable')),
  (droits_essai.id('i-sav-ent'),   droits_essai.id('pr-A'), droits_essai.id('cl-A'), NULL, 'sav', 'planifie', 'scheduled', droits_essai.id('responsable'));
UPDATE majordhome.interventions SET includes_entretien = true WHERE id = droits_essai.id('i-sav-ent');
INSERT INTO majordhome.prospects (id, org_id, module, siren, raison_sociale) VALUES
  (droits_essai.id('p-ced'), droits_essai.id('A'), 'cedants', '111111111', 'Cédant'),
  (droits_essai.id('p-com'), droits_essai.id('A'), 'commercial', '222222222', 'Prospect');
INSERT INTO majordhome.quotes (id, org_id, quote_number, lead_id, created_by) VALUES
  (droits_essai.id('q-kevin'), droits_essai.id('A'), 'ESSAI-2', NULL, droits_essai.id('kevin'));
