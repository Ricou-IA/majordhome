-- fixture-equipment-documents-prod.sql — met `majordhome.equipment_documents` du harnais dans l'état de la production
-- pour ce que la photo ne reproduit pas : RLS activée, règle de lecture (20261028_5), UPDATE par colonne (20261114_3).
-- À passer en `--migration` AVANT la migration répétée quand une assertion agit sous `authenticated` sur cette table.
-- Relu en production le 2026-12-01 (pg_policies, information_schema.column_privileges).
ALTER TABLE majordhome.equipment_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS equipment_documents_select ON majordhome.equipment_documents;
CREATE POLICY equipment_documents_select ON majordhome.equipment_documents FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid()));
REVOKE UPDATE ON majordhome.equipment_documents FROM authenticated;
GRANT UPDATE (label, document_type) ON majordhome.equipment_documents TO authenticated;
