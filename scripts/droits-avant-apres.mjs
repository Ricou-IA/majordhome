// Droits effectifs de chaque membre AVANT et APRÈS un changement du registre : à chaque lot de la
// refonte (spec 2026-12-30-refonte-droits-design.md § 9), la différence doit se réduire à ce que la
// spec annonce. Lecture seule : l'état des membres et des réglages arrive dans un fichier.
//
//   node scripts/droits-avant-apres.mjs --etat etat.json --avant <commit>
//
// `etat.json` = { membres: [{ entreprise, org, membre, statut, role, profil }], reglages: [{ org, role,
// base, resource, action, allowed, portee? }] } — requête en bas de ce fichier.
// `--avant` = commit dont on prend le registre ; l'« après » est le registre du dossier.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REGISTRY, resoudrePortee } from '../src/lib/permissionsRegistry.js';

const opt = (nom) => { const i = process.argv.indexOf(nom); return i === -1 ? null : process.argv[i + 1]; };
const etat = JSON.parse(readFileSync(opt('--etat'), 'utf8'));
const dossier = mkdtempSync(join(tmpdir(), 'droits-'));
const ancienFichier = join(dossier, 'registre.mjs');
writeFileSync(ancienFichier, execFileSync('git', ['show', `${opt('--avant')}:src/lib/permissionsRegistry.js`]));
const ancien = await import(pathToFileURL(ancienFichier));
rmSync(dossier, { recursive: true });

const cle = (r) => `${r.role}:${r.resource}:${r.action}`;
const reglagesDe = (org) => etat.reglages.filter((r) => r.org === org);

/**
 * Avant la portée (commits antérieurs à la refonte), le registre ne disait que oui ou non et les
 * écrans ajoutaient leurs règles. On les écrit ici pour comparer ce que la personne pouvait VRAIMENT.
 */
function porteeAvantRefonte(map, m, resource, action) {
  if (m.role === 'org_admin') return 'tous';
  const oui = (a) => ancien.resolvePermission(map, m.role, resource, a, m.profil);
  const objetsAProprietaire = ['pipeline', 'chantiers', 'entretiens', 'sav'].includes(resource);
  if (action === 'view' && objetsAProprietaire) return !oui('view') ? 'aucun' : m.role === 'commercial' ? 'siens' : 'tous';
  if (action === 'delete' && ['pipeline', 'clients'].includes(resource)) return 'aucun'; // bouton d'administrateur
  if (resource === 'chantiers' && action === 'edit') return oui('edit') ? 'tous' : oui('edit_own') && m.role === 'commercial' ? 'siens' : 'aucun';
  if (resource === 'chantiers' && action === 'receptionner') return m.role === 'technicien' || oui('edit') ? 'tous' : oui('edit_own') ? 'siens' : 'aucun';
  if (resource === 'pipeline' && action === 'edit') return oui('edit') ? 'tous' : oui('edit_own') ? 'siens' : 'aucun';
  if (resource === 'sav' && action === 'cloturer') return m.role === 'technicien' || oui('edit') ? 'tous' : 'aucun';
  return oui(action) ? 'tous' : 'aucun';
}

/**
 * Avant le lot 3 (registre sans `facturation`), ces droits étaient des noms de rôle dans le code, ou
 * suivaient un autre droit (`reprise` du registre). `r` = responsable, `c` = commercial, `t` = technicien.
 */
const EN_DUR_AVANT_LOT_3 = {
  'facturation.emettre': 'r', 'facturation.mensualiser': 'r', 'facturation.encaisser': 'rct', 'planning.chiffre': 'r', 'planning.journees': 'r',
  'entretiens.certificats': 'r', 'entretiens.programmer': 'rc', 'chantiers.avant_pose': 'rc', 'boutique.tournees': 'r',
  'contrats.prix': '', 'contrats.delete': '', 'campagnes.gerer': '', 'cedants.view': '', 'prospection_commerciale.view': '',
};
const LETTRE = { team_leader: 'r', commercial: 'c', technicien: 't' };
function porteeAvantLot3(map, m, resource, action) {
  if (m.role === 'org_admin') return 'tous';
  const reprise = REGISTRY[resource].actions[action].reprise;
  const enDur = EN_DUR_AVANT_LOT_3[`${resource}.${action}`];
  if (enDur !== undefined) return enDur.includes(LETTRE[m.role]) ? 'tous' : 'aucun';
  if (!reprise || ancien.REGISTRY[resource]?.actions[action]) return ancien.resoudrePortee(map, m.role, resource, action, m.profil);
  const p = ancien.resoudrePortee(map, m.role, reprise[0], reprise[1], m.profil);
  return (reprise[1] === 'view' ? p !== 'aucun' : p === 'tous') ? 'tous' : 'aucun';
}

/** Réglages après la migration 20270109_1 (§ 2) : lignes reprises, puis copiées sur les profils maison. */
function apresLot3(lignes, profils) {
  const sortie = new Map(lignes.map((r) => [cle(r), { ...r, portee: r.allowed && r.resource === 'devis' && ['view', 'edit'].includes(r.action) ? r.portee || 'tous' : r.portee }]));
  const ajouter = (r) => { if (!sortie.has(cle(r))) sortie.set(cle(r), r); };
  for (const r of lignes) for (const [resource, def] of Object.entries(REGISTRY)) for (const [action, spec] of Object.entries(def.actions)) {
    if (spec.reprise?.[0] === r.resource && spec.reprise[1] === r.action) ajouter({ ...r, resource, action, allowed: r.allowed && (r.action === 'view' || r.portee !== 'siens'), portee: null });
  }
  for (const { profil, role } of profils) for (const r of [...sortie.values()].filter((x) => x.role === role)) ajouter({ ...r, role: profil });
  return [...sortie.values()].filter((r) => !REGISTRY[r.resource]?.actions[r.action]?.verrou);
}

/** Réglages repris par la migration 20270108_1 (§ 3) quand la ligne n'a pas encore de portée. */
function repris(r) {
  if (!r.allowed) return 'aucun';
  if (r.portee) return r.portee;
  const aPortees = REGISTRY[r.resource]?.actions[r.action]?.portees;
  return aPortees && r.action === 'view' && r.base === 'commercial' ? 'siens' : 'tous';
}

let verdicts = 0;
const ecarts = [];
for (const m of etat.membres.filter((x) => x.statut === 'active')) {
  const lignes = reglagesDe(m.org);
  const mapAvant = Object.fromEntries(lignes.map((r) => [cle(r), ancien.resoudrePortee ? (r.allowed ? r.portee || 'tous' : 'aucun') : r.allowed]));
  const avantLot3 = !!ancien.resoudrePortee && !ancien.REGISTRY.facturation;
  const profils = etat.membres.filter((x) => x.org === m.org && x.profil);
  const mapApres = Object.fromEntries((avantLot3 ? apresLot3(lignes, profils) : lignes).map((r) => [cle(r), repris(r)]));
  for (const [resource, def] of Object.entries(REGISTRY)) {
    for (const action of Object.keys(def.actions)) {
      verdicts += 1;
      const avant = avantLot3 ? porteeAvantLot3(mapAvant, m, resource, action)
        : ancien.resoudrePortee ? ancien.resoudrePortee(mapAvant, m.role, resource, action, m.profil)
          : porteeAvantRefonte(mapAvant, m, resource, action);
      const apres = resoudrePortee(mapApres, m.role, resource, action, m.profil);
      if (avant !== apres) ecarts.push(`${m.entreprise} · ${m.membre} (${m.profil || m.role}) · ${resource}.${action} : ${avant} → ${apres}`);
    }
  }
}
const suspendus = etat.membres.filter((x) => x.statut !== 'active').length;
console.log(`${etat.membres.length} membres, ${verdicts} droits comparés, ${ecarts.length} écart(s)${suspendus ? `, ${suspendus} adhésion(s) suspendue(s) sans droit` : ''}`);
ecarts.forEach((e) => console.log(' ', e));
process.exitCode = ecarts.length > 0 ? 1 : 0;

/* Requête de l'état (lecture seule, aucun nom de personne) :
select jsonb_build_object(
 'membres', (select jsonb_agg(jsonb_build_object('entreprise', o.name, 'org', o.id, 'membre', left(m.user_id::text, 8), 'statut', m.status,
    'role', case when m.role = 'org_admin' or p.app_role = 'org_admin' then 'org_admin' when m.role = 'team_leader' or p.app_role = 'team_leader' then 'team_leader'
                 when lower(coalesce(p.business_role, '')) = 'commercial' then 'commercial' else 'technicien' end,
    'profil', (select r.code from majordhome.member_org_roles mr join majordhome.org_roles r on r.id = mr.org_role_id
                where mr.org_id = m.org_id and mr.user_id = m.user_id and r.is_active)))
   from core.organization_members m join core.organizations o on o.id = m.org_id left join core.profiles p on p.id = m.user_id
  where exists (select 1 from majordhome.organizations mo where mo.core_org_id = o.id)),
 'reglages', (select jsonb_agg(jsonb_build_object('org', org_id, 'role', role, 'resource', resource, 'action', action, 'allowed', allowed,
    'base', coalesce((select base_role from majordhome.org_roles r where r.org_id = x.org_id and r.code = x.role), role)))
   from majordhome.role_permissions x));
*/
