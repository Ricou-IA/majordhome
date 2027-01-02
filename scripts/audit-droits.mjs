// Contrôle anti-retour des droits en dur (refonte du 2026-12-30, spec 2026-12-30-refonte-droits-design.md § 9).
//   1. Tests de rôle dans l'application et les edges : le total peut baisser, jamais monter.
//      Un droit se demande à la grille (`can`, `portee`, `useDroits`, `user_can`), pas à un nom de rôle.
//   2. Toute action du registre a un lecteur : une ligne de l'écran des droits a toujours un effet.
//   3. Toute action citée dans le code existe au registre (faute de frappe = droit toujours refusé).
// `node scripts/audit-droits.mjs` ; `--update` réécrit la ligne de base, seulement quand le total baisse ;
// `--liste` montre où sont les tests de rôle qui restent.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/lib/permissionsRegistry.js';

const RACINE = resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = join(RACINE, 'scripts', 'audit-droits.baseline.json');

// Là où le rôle se calcule : ces fichiers ont le droit de le nommer.
const SOURCES_DU_ROLE = new Set([
  'src/contexts/AuthContext.jsx', 'src/lib/permissions.js', 'src/lib/permissionsRegistry.js', 'src/lib/orgRoles.js',
  'src/shared/hooks/usePermissions.js', 'src/shared/services/auth.service.js', 'src/shared/services/permissions.service.js',
]);
// Nommer un rôle sans en faire un droit : liste fermée, chaque entrée dit pourquoi.
const ADMIS = new Map([
  // Commercial PROPOSÉ à un administrateur qui crée un lead : celui du responsable. Une suggestion, pas un droit.
  ['src/apps/artisan/components/pipeline/LeadModal.jsx', 1],
]);
// `isOrgAdmin` n'est pas compté : l'administrateur a tout, c'est la seule exception voulue (cadenas).
const ROLES_EN_DUR = [
  /(?:effectiveRole|base_role|business_role|app_role|membershipRole)\s*(?:===|!==)\s*["'](?:team_leader|commercial|technicien|Commercial|Technicien|member|user)["']/g,
  /\bisTeamLeader(?:OrAbove)?\b/g,
  /requiredRole:\s*["']team_leader["']/g,
];

function fichiers(dossier, motif) {
  return readdirSync(join(RACINE, dossier), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && motif.test(f.name) && !/node_modules/.test(f.parentPath))
    .map((f) => join(f.parentPath, f.name));
}
const nom = (f) => relative(RACINE, f).split(sep).join('/');
const sansCommentaires = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const sources = [...fichiers('src', /\.jsx?$/), ...fichiers('supabase/functions', /\.ts$/)]
  .map((f) => ({ nom: nom(f), texte: sansCommentaires(readFileSync(f, 'utf8')) }));
const echecs = [];

// ── 1. Rôles en dur ──
const parFichier = {};
for (const { nom: f, texte } of sources) {
  if (SOURCES_DU_ROLE.has(f)) continue;
  const n = ROLES_EN_DUR.reduce((s, motif) => s + (texte.match(motif) || []).length, 0) - (ADMIS.get(f) || 0);
  if (n > 0) parFichier[f] = n;
}
const total = Object.values(parFichier).reduce((s, n) => s + n, 0);
const reference = JSON.parse(readFileSync(BASE, 'utf8')).rolesEnDur;

// ── 2. et 3. Registre ↔ code ──
const lus = new Set();
const inconnus = new Set();
const PAIRES = [
  /\b(?:can|portee|user_can|role_can)\(\s*'([a-z_]+)'\s*,\s*'([a-z_]+)'/g,          // can('devis', 'create')
  /droitRefuse\([^,]+,[^,]+,\s*"([a-z_]+)",\s*"([a-z_]+)"\)/g,                          // edges, helper partagé
  /p_resource:\s*["']([a-z_]+)["'],\s*p_action:\s*["']([a-z_]+)["']/g,               // edges
  /resource:\s*["']([a-z_]+)["'],\s*action:\s*["']([a-z_]+)["']/g,                   // menu, tuiles, SettingsPage
  /<(?:RouteGuard|PermissionGate) resource="([a-z_]+)"(?: action="([a-z_]+)")?/g,   // routes (« view » par défaut)
];
for (const { nom: f, texte } of sources) {
  for (const motif of PAIRES) {
    for (const [, r, a = 'view'] of texte.matchAll(motif)) {
      lus.add(`${r}.${a}`);
      if (!REGISTRY[r]?.actions[a]) inconnus.add(`${r}.${a} (${f})`);
    }
  }
  // edges, portées en un appel : p_droits: ["chantiers.edit", …]
  for (const [, liste] of texte.matchAll(/p_droits:\s*\[([^\]]+)\]/g)) {
    for (const [, r, a] of liste.matchAll(/["']([a-z_]+)\.([a-z_]+)["']/g)) {
      lus.add(`${r}.${a}`);
      if (!REGISTRY[r]?.actions[a]) inconnus.add(`${r}.${a} (${f})`);
    }
  }
  // useDroits('pipeline') lit « voir » ; peut('edit', …) sur cette ressource
  for (const [, r] of texte.matchAll(/useDroits\(\s*'([a-z_]+)'\s*\)/g)) {
    lus.add(`${r}.view`);
    for (const [, a] of texte.matchAll(/\bpeut(?:SurLeads)?\(\s*'([a-z_]+)'/g)) lus.add(`${r}.${a}`);
  }
}
// Menu : `resource: 'x'` sans action = « view »
for (const { texte } of sources) for (const [, r] of texte.matchAll(/resource:\s*'([a-z_]+)',\s*(?!action)/g)) lus.add(`${r}.view`);

for (const [r, def] of Object.entries(REGISTRY)) {
  for (const [a, spec] of Object.entries(def.actions)) {
    if (!spec.verrou && !lus.has(`${r}.${a}`)) echecs.push(`${r}.${a} : dans la grille, mais aucun écran ne le lit (case sans effet)`);
  }
}
for (const i of inconnus) echecs.push(`${i} : demandé par le code, absent du registre (toujours refusé)`);

if (process.argv.includes('--liste')) {
  Object.entries(parFichier).sort((x, y) => y[1] - x[1]).forEach(([f, n]) => console.log(String(n).padStart(3), f));
}
if (total > reference) echecs.push(`${total} tests de rôle en dur, ${reference} admis : passer par la grille (can, portee, useDroits)`);
if (process.argv.includes('--update') && total < reference) {
  writeFileSync(BASE, `${JSON.stringify({ rolesEnDur: total }, null, 2)}\n`);
  console.log('audit-droits : ligne de base réécrite.');
}
if (echecs.length > 0) {
  echecs.forEach((e) => console.error('❌', e));
  process.exit(1);
}
console.log(`audit-droits : ${total} tests de rôle en dur (${reference} admis) · ${Object.values(REGISTRY).flatMap((d) => Object.keys(d.actions)).length} droits, tous lus.`);
if (total < reference && !process.argv.includes('--update')) console.log('audit-droits : en baisse, pensez à « --update ».');
