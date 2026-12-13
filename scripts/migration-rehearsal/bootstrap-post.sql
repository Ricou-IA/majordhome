-- bootstrap-post.sql — privilèges tels qu'observés en prod sur les objets
-- existants (has_table_privilege, 2026-09-12), appliqués APRÈS schema-generated.sql.
-- service_role a SELECT/INSERT/UPDATE sur les tables majordhome du sous-ensemble ;
-- authenticated a SELECT/UPDATE (et INSERT/DELETE via l'ACL par défaut).

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA majordhome TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA majordhome TO authenticated; -- plus d'anon depuis 20261029_1 (2026-10-27)
GRANT SELECT ON ALL TABLES IN SCHEMA majordhome TO baikal_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
-- 20261029_1 (2026-10-27) : en prod, les vues public.majordhome_* n'accordent plus rien à anon (REVOKE nominatif, le
-- défaut du schéma public partagé reste ouvert) — reproduit ici pour que la baseline reflète la prod.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND c.relkind IN ('v', 'm') AND c.relname LIKE 'majordhome\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', r.relname);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA majordhome TO authenticated, service_role;

-- Les RPC existantes gardent leur posture prod : anon révoqué.
REVOKE EXECUTE ON FUNCTION public.team_member_set_routing_settings(uuid, integer, boolean, text[], jsonb, jsonb, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.team_member_set_routing_settings(uuid, integer, boolean, text[], jsonb, jsonb, boolean, boolean) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.process_web_entretien(uuid, text, text, text, text, text, text, text, text, jsonb, numeric, numeric, integer, numeric, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION majordhome.process_web_entretien(uuid, text, text, text, text, text, text, text, text, jsonb, numeric, numeric, integer, numeric, text, jsonb, text) FROM PUBLIC, anon, authenticated;

-- Socle (20261221_*, création d'entreprise) : index uniques et triggers de la prod que le relevé ne photographie pas
-- (un index unique sans contrainte n'est pas dans pg_constraint ; les triggers updated_at de ces tables appellent
-- config.handle_updated_at, hors du sous-ensemble). Définitions lues au catalogue le 2026-12-13.
CREATE UNIQUE INDEX IF NOT EXISTS unique_core_org_user ON core.organization_members USING btree (org_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_slug ON core.organizations USING btree (slug) WHERE (slug IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS team_members_org_user_uniq ON majordhome.team_members USING btree (org_id, user_id) WHERE (user_id IS NOT NULL);
DROP TRIGGER IF EXISTS trg_sync_profile_org_membership ON core.profiles;
CREATE TRIGGER trg_sync_profile_org_membership AFTER INSERT OR UPDATE OF org_id ON core.profiles FOR EACH ROW EXECUTE FUNCTION core.sync_profile_org_membership();
DROP TRIGGER IF EXISTS organizations_garde_modules ON core.organizations;
CREATE TRIGGER organizations_garde_modules BEFORE UPDATE OF settings ON core.organizations FOR EACH ROW EXECUTE FUNCTION core.organizations_garde_modules();
