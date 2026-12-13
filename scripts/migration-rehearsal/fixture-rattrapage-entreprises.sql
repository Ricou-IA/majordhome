-- fixture-rattrapage-entreprises.sql — entreprises d'avant le lot 1, pour l'essai de 20261221_5_rattrapage_entreprises.sql.
-- Le banc n'a aucune donnée : ce fichier se joue en --migration AVANT le rattrapage (après 20261221_1 à _4), puis
-- assert-rattrapage-entreprises.sql compare l'état d'après à la photo prise ici (public._essai_rattrapage_avant,
-- table du banc seulement). Aucun nom réel : « Démonstration » est le seul nom d'entreprise de la production cité.

DO $$
DECLARE v_id uuid;
BEGIN
  -- l'entreprise de démonstration : sa ligne planning, ses modules, ses réglages
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Démonstration', 'demonstration', 'majordhome', '{"modules":{"planning":true,"sav":false},"legal_name":"Démonstration SAS"}') RETURNING id INTO v_id;
  INSERT INTO majordhome.organizations (name, slug, core_org_id, phone, primary_color) VALUES ('Démonstration', 'demonstration', v_id, '0500000001', '#112233');

  -- une entreprise cliente complète
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Essai Rattrapage Cliente', 'essai-rattrapage-cliente', 'majordhome', '{"modules":{"planning":true,"webshop":true},"legal_name":"Cliente SARL","siret":"00000000000000"}') RETURNING id INTO v_id;
  INSERT INTO majordhome.organizations (name, slug, core_org_id, phone, city) VALUES ('Nom planning différent', 'slug-planning-different', v_id, '0500000002', 'Essaiville');

  -- une entreprise cliente SANS ligne planning (le cas relevé en production), désactivée de surcroît
  INSERT INTO core.organizations (name, slug, app_id, settings, is_active)
  VALUES ('Essai Rattrapage Sans Planning', 'essai-rattrapage-sans-planning', 'majordhome', '{"modules":{"sav":false}}', false);

  -- une entreprise née par inscription_finaliser avant le rattrapage : elle reste à l'essai
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Essai Rattrapage Déjà Essai', 'essai-rattrapage-deja-essai', 'majordhome', '{"statut_commercial":"essai","essai_depuis":"2026-12-01"}') RETURNING id INTO v_id;
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Essai Rattrapage Déjà Essai', 'essai-rattrapage-deja-essai', v_id);

  -- une entreprise née par inscription dont le gérant a choisi un nom qui commence comme celui de la démonstration
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Démonstration Essai Homonyme', 'demonstration-essai-homonyme', 'majordhome', '{"statut_commercial":"essai","essai_depuis":"2026-12-10"}') RETURNING id INTO v_id;
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Démonstration Essai Homonyme', 'demonstration-essai-homonyme', v_id);

  -- settings NULL (la colonne l'autorise)
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Essai Rattrapage Settings Nuls', 'essai-rattrapage-settings-nuls', 'majordhome', NULL) RETURNING id INTO v_id;
  INSERT INTO majordhome.organizations (name, slug, core_org_id) VALUES ('Essai Rattrapage Settings Nuls', 'essai-rattrapage-settings-nuls', v_id);

  -- une entreprise d'un AUTRE produit de la base, au nom piège : jamais touchée
  INSERT INTO core.organizations (name, slug, app_id, settings)
  VALUES ('Démonstration ailleurs', 'demonstration-ailleurs', NULL, '{"modules":{"x":true}}');
END $$;

CREATE TABLE public._essai_rattrapage_avant AS
  SELECT 'core'::text AS source, o.id, to_jsonb(o) AS ligne FROM core.organizations o
  UNION ALL
  SELECT 'majordhome', m.id, to_jsonb(m) FROM majordhome.organizations m;
