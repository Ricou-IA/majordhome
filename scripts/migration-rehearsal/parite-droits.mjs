// L'écran et la base disent-ils la même chose ? Compare, pour chaque profil et chaque droit du
// registre, `resoudrePortee` / `resolvePermission` (écran) à `majordhome.portee` / `role_can` (base),
// avec les défauts puis avec des réglages tirés au hasard (graine fixe).
//
//   node scripts/migration-rehearsal/parite-droits.mjs --hote localhost --port 55432 --base rehearsal
//
// À lancer après `20270108_1` et `fixture-droits.sql` (schéma droits_essai). ÉCRIT dans
// majordhome.role_permissions de l'organisation d'essai : base de répétition seulement, jamais la production.
import { spawnSync } from 'node:child_process';
import { REGISTRY, resolvePermission, resoudrePortee } from '../../src/lib/permissionsRegistry.js';
import { buildPermissionMap } from '../../src/lib/permissions.js';

const opt = (nom, defaut) => { const i = process.argv.indexOf(nom); return i === -1 ? defaut : process.argv[i + 1]; };
const HOTE = opt('--hote', 'localhost');
if (!['localhost', '127.0.0.1'].includes(HOTE) && !HOTE.startsWith('/')) throw new Error('Base de répétition locale seulement');

function sql(texte) {
  const r = spawnSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', HOTE, '-p', opt('--port', '55432'), '-U', 'postgres', '-d', opt('--base', 'rehearsal')], { input: texte, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

const ORG = "droits_essai.id('A')";
const droits = Object.entries(REGISTRY).flatMap(([r, d]) => Object.keys(d.actions).map((a) => [r, a]));
// personne d'essai → [rôle standard, profil maison]
const PERSONNES = { responsable: ['team_leader'], kevin: ['commercial'], tech: ['technicien'], stagiaire: ['commercial', 'stagiaire'], admin: ['org_admin'] };

let graine = 7;
const alea = (n) => { graine = (graine * 1103515245 + 12345) % 2147483648; return graine % n; };

function reglagesAuHasard() {
  const lignes = [];
  for (const role of ['team_leader', 'commercial', 'technicien', 'stagiaire']) {
    for (const [r, a] of droits) {
      const spec = REGISTRY[r].actions[a];
      if (spec.verrou || alea(3)) continue; // un droit sur trois est réglé
      const portee = spec.portees ? ['aucun', 'siens', 'tous'][alea(3)] : ['aucun', 'tous'][alea(2)];
      const valeur = spec.portees && portee !== 'aucun' ? `'${portee}'` : 'NULL';
      lignes.push(`(${ORG}, '${role}', '${r}', '${a}', ${portee !== 'aucun'}, ${valeur})`);
    }
  }
  return `INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee) VALUES ${lignes.join(',')};`;
}

let compares = 0;
let ecarts = 0;
for (let tour = 0; tour < 6; tour++) {
  sql(`DELETE FROM majordhome.role_permissions WHERE org_id = ${ORG}; ${tour === 0 ? '' : reglagesAuHasard()}`);
  const map = buildPermissionMap(JSON.parse(sql(`SELECT coalesce(json_agg(t), '[]') FROM (SELECT role, resource, action, allowed, portee FROM majordhome.role_permissions WHERE org_id = ${ORG}) t`)));
  for (const [qui, [role, profil]] of Object.entries(PERSONNES)) {
    const enBase = JSON.parse(sql(`SELECT set_config('request.jwt.claim.sub', droits_essai.id('${qui}')::text, false) \\g /dev/null
      SELECT json_agg(json_build_array(majordhome.portee(${ORG}, r, a), majordhome.role_can(${ORG}, r, a)) ORDER BY o)
        FROM (VALUES ${droits.map(([r, a], i) => `(${i}, '${r}', '${a}')`).join(',')}) v(o, r, a);`));
    droits.forEach(([r, a], i) => {
      compares += 1;
      const ecran = [resoudrePortee(map, role, r, a, profil), resolvePermission(map, role, r, a, profil)];
      if (enBase[i][0] !== ecran[0] || enBase[i][1] !== ecran[1]) {
        ecarts += 1;
        console.error(`❌ ${qui} · ${r}.${a} : base ${enBase[i]} · écran ${ecran} (tour ${tour})`);
      }
    });
  }
}
sql(`DELETE FROM majordhome.role_permissions WHERE org_id = ${ORG};`);
console.log(`${compares} verdicts comparés, ${ecarts} écart(s)`);
process.exitCode = ecarts > 0 ? 1 : 0;
