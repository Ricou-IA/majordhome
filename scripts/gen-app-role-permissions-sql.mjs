// scripts/gen-app-role-permissions-sql.mjs
// Émet le SQL de seed app_role_permissions depuis le registre (registre = source unique).
// Lancement : node scripts/gen-app-role-permissions-sql.mjs
import { iterAppDefaults } from '../src/lib/permissionsRegistry.js';

const texte = (v) => (v === null ? 'NULL' : `'${v}'`);
const rows = [...iterAppDefaults()]
  .map((r) => `  ('${r.role}','${r.resource}','${r.action}',${r.allowed},${texte(r.portee)},${r.portees},${r.verrou})`)
  .join(',\n');

// Le registre est la source unique : une ligne qui n'y est plus sort aussi de la base.
console.log(`DELETE FROM majordhome.app_role_permissions;
INSERT INTO majordhome.app_role_permissions (role, resource, action, allowed, portee, portees, verrou) VALUES
${rows};`);
