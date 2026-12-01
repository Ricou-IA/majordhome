-- 20261203_1_documents_depot_selon_profil.sql — déposer un document pour un modèle ou une marque devient un droit
--
-- Eric 2026-12-01 : « le type de dépôt doit dépendre du profil de l'utilisateur qui dépose ». Un document de portée
-- « modèle » ou « marque » sert tout le parc de l'entreprise et, s'il s'agit d'un document de produit, son contenu
-- est partagé entre les entreprises : ce n'est pas le geste d'un technicien devant un appareil.
--
-- Nouvelle ressource `documents` du registre (src/lib/permissionsRegistry.js, source unique) :
--   view          : la page Bibliothèque — tous les rôles ;
--   deposer_large : déposer ou modifier un document de portée modèle ou marque — responsable oui, commercial et
--                   technicien non, réglable par entreprise dans Droits d'accès.
-- Déposer pour UN appareil et retirer restent sous `clients.edit` / `clients.delete` (règles inchangées).
--
-- Règles relues dans pg_policies le 2026-12-01 :
--   insert : role_can(org_id,'clients','edit') AND equipment_model_id IS NULL AND source IS NULL
--   update : USING      role_can(org_id,'clients','edit') AND equipment_model_id IS NULL
--            WITH CHECK role_can(org_id,'clients','edit') AND equipment_model_id IS NULL AND source IS NULL
-- Chacune reçoit la même condition : portée « appareil », ou le droit de dépôt large (garde positive : un verdict
-- NULL refuse). La portée d'un document est immuable (20261114_1) : USING et WITH CHECK jugent donc la même portée.
-- Les droits par colonne de 20261114_3 (label, document_type) ne sont pas touchés : aucun GRANT ici.
--
-- Répétition : scripts/migration-rehearsal/assert-documents-depot-profil.sql. Idempotent.

-- 1. Défauts du droit (lignes de `node scripts/gen-app-role-permissions-sql.mjs` pour la ressource `documents`).
INSERT INTO majordhome.app_role_permissions (role, resource, action, allowed) VALUES
  ('team_leader','documents','view',true),
  ('commercial','documents','view',true),
  ('technicien','documents','view',true),
  ('team_leader','documents','deposer_large',true),
  ('commercial','documents','deposer_large',false),
  ('technicien','documents','deposer_large',false)
ON CONFLICT (role, resource, action) DO UPDATE SET allowed = EXCLUDED.allowed;

-- 2. Dépôt : la portée large exige le droit.
DROP POLICY IF EXISTS equipment_documents_insert_role_can ON majordhome.equipment_documents;
CREATE POLICY equipment_documents_insert_role_can ON majordhome.equipment_documents FOR INSERT
  WITH CHECK (
    majordhome.role_can(org_id, 'clients', 'edit')
    AND equipment_model_id IS NULL
    AND source IS NULL
    AND (scope = 'appareil' OR majordhome.role_can(org_id, 'documents', 'deposer_large') IS TRUE)
  );

-- 3. Modification (libellé, type) : même condition. Sans le droit, un document de modèle ou de marque ne se modifie plus.
DROP POLICY IF EXISTS equipment_documents_update_role_can ON majordhome.equipment_documents;
CREATE POLICY equipment_documents_update_role_can ON majordhome.equipment_documents FOR UPDATE
  USING (
    majordhome.role_can(org_id, 'clients', 'edit')
    AND equipment_model_id IS NULL
    AND (scope = 'appareil' OR majordhome.role_can(org_id, 'documents', 'deposer_large') IS TRUE)
  )
  WITH CHECK (
    majordhome.role_can(org_id, 'clients', 'edit')
    AND equipment_model_id IS NULL
    AND source IS NULL
    AND (scope = 'appareil' OR majordhome.role_can(org_id, 'documents', 'deposer_large') IS TRUE)
  );

-- 4. Garde : les deux règles portent la condition (échec bruyant si une réécriture future l'oublie).
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'majordhome' AND tablename = 'equipment_documents'
        AND policyname IN ('equipment_documents_insert_role_can', 'equipment_documents_update_role_can')
        AND coalesce(with_check, '') LIKE '%deposer_large%') <> 2 THEN
    RAISE EXCEPTION '20261203_1 : règles de dépôt ou de modification sans la condition de portée large';
  END IF;
END
$$;
