// scripts/assistant/carte-base.mjs — produit la carte de la base remise au modèle de l'assistant, et l'inventaire
// de la dette. LECTURE SEULE de la production (rpc exec_sql, des SELECT seulement), même voie que
// scripts/permissions-coherence.mjs.
//
//   node scripts/assistant/carte-base.mjs --env C:/Dev/Frontend-Majordhome/.env.local [--dry-run]
//
// Sans --dry-run, écrit : supabase/functions/assistant-base/carteBase.js (embarqué par l'edge) et
// docs/assistant/dette-base.md. À RELIRE avant de commiter : aucune valeur ne doit être un nom, une adresse, un
// téléphone ou un e-mail (les règles sont dans src/lib/assistant/carte.js ; une colonne fautive s'y ajoute avec son test).
// --dry-run n'écrit rien : il affiche les comptes et ce qui a changé de structure depuis la carte commitée (c'est le
// moyen de savoir qu'elle est périmée : à lancer après toute migration qui touche une vue).
//
// Les taux de remplissage et les valeurs sont mesurés sur l'entreprise pilote quand la vue porte org_id (l'un ou
// l'autre des deux identifiants), sur toute la base sinon. Cadrage § 5.5.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  colonneSensible, vueRetenue, construireCarte, texteDeLaCarte, inventaireDette, texteDette, ecartsDeCarte, SEUIL_VALEURS,
} from '../../src/lib/assistant/carte.js';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FICHIER_CARTE = path.join(racine, 'supabase', 'functions', 'assistant-base', 'carteBase.js');
const FICHIER_DETTE = path.join(racine, 'docs', 'assistant', 'dette-base.md');
// Entreprise pilote de la bêta (organisation CORE de Mayer, cf. CLAUDE.md) ; son identifiant « majordhome » est lu en base.
const ORG_CORE_PILOTE = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
const TYPES_A_VALEURS = new Set(['text', 'character varying', 'USER-DEFINED', 'boolean']);
// Vues du socle dont la table n'est pas dans le schéma majordhome.
const TABLES_DU_SOCLE = { profiles: 'core.profiles', organizations: 'core.organizations', organization_members: 'core.organization_members', projects: 'core.projects' };

const args = process.argv.slice(2);
const opt = (nom) => { const i = args.indexOf(nom); return i !== -1 ? args[i + 1] : null; };
const dryRun = args.includes('--dry-run');
const qi = (nom) => `"${String(nom).replace(/"/g, '""')}"`;
const ql = (v) => `'${String(v).replace(/'/g, "''")}'`;

function lireEnv(fichier) {
  const txt = fs.readFileSync(fichier, 'utf8');
  return Object.fromEntries(txt.split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
}

function requeteur() {
  const envFile = opt('--env');
  if (!envFile) throw new Error('Usage : node scripts/assistant/carte-base.mjs --env <fichier .env DST_URL/DST_KEY> [--dry-run]');
  const env = lireEnv(path.resolve(envFile));
  if (!env.DST_URL || !env.DST_KEY) throw new Error('DST_URL / DST_KEY absents du fichier env');
  const lire = async (query) => {
    const r = await fetch(`${env.DST_URL}/rest/v1/rpc/exec_sql`, {
      method: 'POST',
      headers: { apikey: env.DST_KEY, Authorization: `Bearer ${env.DST_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query_text: query.trim() }),
    });
    const txt = await r.text();
    if (!r.ok) throw new Error(`exec_sql ${r.status}: ${txt.slice(0, 300)}`);
    const parsed = JSON.parse(txt);
    if (parsed && !Array.isArray(parsed) && parsed.error) throw new Error(`exec_sql: ${parsed.error}`);
    return parsed;
  };
  // Un délai dépassé (57014) dépend de la charge du moment : un second essai, après une pause.
  return async (query) => {
    try { return await lire(query); } catch (e) {
      if (!String(e.message).includes('57014')) throw e;
      await new Promise((ok) => setTimeout(ok, 3000));
      return lire(query);
    }
  };
}

/** Découpe une liste en paquets de `n`. */
const paquets = (liste, n) => Array.from({ length: Math.ceil(liste.length / n) }, (_, i) => liste.slice(i * n, (i + 1) * n));

/** Écrit la carte en un module JS (une colonne par ligne : relisible, et un diff lisible). */
function moduleCarte(carte) {
  const vues = carte.vues.map((v) => {
    const { colonnes, ...tete } = v;
    return `  { ...${JSON.stringify(tete)}, colonnes: [\n${colonnes.map((c) => `    ${JSON.stringify(c)},`).join('\n')}\n  ] },`;
  }).join('\n');
  return `// ⚠️ FICHIER PRODUIT par scripts/assistant/carte-base.mjs — ne pas éditer. Relu avant d'être commité.\n`
    + `// Carte de la base remise au modèle de l'assistant : structure, taux de remplissage, valeurs de classement. Aucune ligne.\n`
    + `export const CARTE_BASE = {\n  date: ${JSON.stringify(carte.date)},\n  vues: [\n${vues}\n  ],\n};\n`;
}

async function carteCommitee() {
  if (!fs.existsSync(FICHIER_CARTE)) return null;
  const m = await import(`${pathToFileURL(FICHIER_CARTE).href}?t=${Date.now()}`);
  return m.CARTE_BASE || null;
}

async function main() {
  const q = requeteur();
  const date = new Date().toISOString().slice(0, 10);

  const [{ id: orgMajordhome } = {}] = await q(`select id from majordhome.organizations where core_org_id = ${ql(ORG_CORE_PILOTE)}`);
  if (!orgMajordhome) throw new Error('organisation majordhome de l’entreprise pilote introuvable');

  // 1. Vues du schéma public lisibles par un utilisateur connecté
  const toutes = await q(`
    select c.relname as nom, coalesce(obj_description(c.oid), '') as description
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v' and has_table_privilege('authenticated', c.oid, 'SELECT')
    order by 1`);
  const retenues = toutes.filter((v) => vueRetenue(v.nom));

  // 2. Colonnes
  const cols = await q(`
    select col.table_name as vue, col.column_name as nom, col.data_type as type,
           coalesce(col_description(('public.' || quote_ident(col.table_name))::regclass, col.ordinal_position), '') as description
    from information_schema.columns col
    where col.table_schema = 'public' and col.table_name in (${retenues.map((v) => ql(v.nom)).join(', ')})
    order by col.table_name, col.ordinal_position`);
  const parVue = new Map();
  for (const c of cols) parVue.set(c.vue, [...(parVue.get(c.vue) || []), c]);

  // 3. Mesures, vue par vue
  const vues = [];
  const remplissage = {};
  const valeurs = {};
  const nonMesurees = [];
  const sansDistincts = [];
  for (const v of retenues) {
    const colonnes = parVue.get(v.nom) || [];
    if (colonnes.length === 0) { nonMesurees.push(`${v.nom} (colonnes illisibles)`); continue; }
    const rel = `public.${qi(v.nom)}`;
    const aOrg = colonnes.some((c) => c.nom === 'org_id' && c.type === 'uuid');
    let filtre = '';
    let org = null;
    let lignes = null;
    try {
      if (aOrg) {
        const [n] = await q(`
          select count(*) filter (where org_id = ${ql(ORG_CORE_PILOTE)}) as pilote_core,
                 count(*) filter (where org_id = ${ql(orgMajordhome)}) as pilote_majordhome,
                 count(*) filter (where org_id in (select id from core.organizations)) as tout_core,
                 count(*) filter (where org_id in (select id from majordhome.organizations)) as tout_majordhome
          from ${rel}`);
        org = Number(n.pilote_majordhome) > Number(n.pilote_core) || (Number(n.pilote_core) === 0 && Number(n.tout_majordhome) > Number(n.tout_core)) ? 'majordhome' : 'core';
        if (Number(n.tout_core) === 0 && Number(n.tout_majordhome) === 0) org = null; // vue vide partout : référentiel inconnu
        filtre = ` where org_id = ${ql(org === 'majordhome' ? orgMajordhome : ORG_CORE_PILOTE)}`;
      }
      const mesurables = colonnes.filter((c) => !colonneSensible(c.nom, c.type));
      // Par paquets de colonnes : une vue large et lourde dépasse sinon le délai de lecture (8 s).
      for (const paquet of paquets(colonnes, 30)) {
        const [m] = await q(`select count(*) as n, ${paquet.map((c, i) => `count(${qi(c.nom)}) as c${i}`).join(', ')} from ${rel}${filtre}`);
        lignes = Number(m.n);
        paquet.forEach((c, i) => { remplissage[`${v.nom}.${c.nom}`] = { remplies: Number(m[`c${i}`]), distinctes: null }; });
      }
      for (const paquet of lignes > 0 ? paquets(mesurables, 10) : []) {
        try {
          const [m] = await q(`select ${paquet.map((c, i) => `count(distinct ${qi(c.nom)}) as d${i}`).join(', ')} from ${rel}${filtre}`);
          paquet.forEach((c, i) => { remplissage[`${v.nom}.${c.nom}`].distinctes = Number(m[`d${i}`]); });
        } catch (e) {
          sansDistincts.push(`${v.nom} (${paquet.length} colonnes : ${String(e.message).slice(0, 80)})`);
        }
      }
      // valeurs des colonnes de classement
      const aLister = mesurables.filter((c) => {
        const d = remplissage[`${v.nom}.${c.nom}`].distinctes;
        return TYPES_A_VALEURS.has(c.type) && c.nom !== 'id' && !c.nom.endsWith('_id') && d !== null && d >= 1 && d <= SEUIL_VALEURS;
      });
      if (lignes > 0 && aLister.length > 0) {
        const objets = aLister.map((c) => `${ql(c.nom)}, (select json_agg(x) from (select distinct ${qi(c.nom)}::text as x from ${rel}${filtre ? `${filtre} and` : ' where'} ${qi(c.nom)} is not null order by 1 limit ${SEUIL_VALEURS + 1}) s)`);
        const [r] = await q(`select json_build_object(${objets.join(', ')}) as v`);
        for (const c of aLister) if (Array.isArray(r.v?.[c.nom])) valeurs[`${v.nom}.${c.nom}`] = r.v[c.nom];
      }
    } catch (e) {
      nonMesurees.push(`${v.nom} (${String(e.message).slice(0, 120)})`);
      lignes = null;
    }
    vues.push({ nom: v.nom, description: v.description, portee: aOrg ? 'entreprise' : 'toute_la_base', org, lignes });
  }

  // 4. Liens : clés étrangères des tables, rapportées aux vues par nom de colonne
  const fks = await q(`
    select n.nspname || '.' || c.relname as tbl, a.attname as col, fn.nspname || '.' || fc.relname as ref_tbl, fa.attname as ref_col
    from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_class fc on fc.oid = k.confrelid join pg_namespace fn on fn.oid = fc.relnamespace
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    join pg_attribute fa on fa.attrelid = k.confrelid and fa.attnum = k.confkey[1]
    where k.contype = 'f' and array_length(k.conkey, 1) = 1 and n.nspname in ('majordhome', 'core')`);
  const tableDeVue = (nom) => TABLES_DU_SOCLE[nom] || (nom.startsWith('majordhome_') ? `majordhome.${nom.slice('majordhome_'.length)}` : null);
  const vueDeTable = new Map(vues.map((v) => [tableDeVue(v.nom), v.nom]).filter(([t]) => t));
  const liens = {};
  for (const v of vues) {
    const table = tableDeVue(v.nom);
    const colonnes = new Set((parVue.get(v.nom) || []).map((c) => c.nom));
    for (const fk of fks.filter((f) => f.tbl === table)) {
      const cible = vueDeTable.get(fk.ref_tbl);
      if (!cible || !colonnes.has(fk.col)) continue;
      if (!(parVue.get(cible) || []).some((c) => c.nom === fk.ref_col)) continue;
      liens[`${v.nom}.${fk.col}`] = `${cible}.${fk.ref_col}`;
    }
  }

  const carte = construireCarte({ date, vues, colonnes: cols.filter((c) => vues.some((v) => v.nom === c.vue)), remplissage, valeurs, liens });
  const texte = texteDeLaCarte(carte);
  const dette = inventaireDette(carte);
  const nbColonnes = carte.vues.reduce((s, v) => s + v.colonnes.length, 0);
  const ecarts = ecartsDeCarte(await carteCommitee(), carte);

  console.log(`Carte du ${date} : ${carte.vues.length} vues (${toutes.length - retenues.length} écartées), ${nbColonnes} colonnes.`);
  console.log(`Vues sans ligne : ${dette.vuesVides.length} ; colonnes jamais remplies : ${dette.jamaisRemplies.length} ; à valeur unique : ${dette.valeurUnique.length}.`);
  console.log(`Liens : ${Object.keys(liens).length} ; colonnes à valeurs listées : ${carte.vues.reduce((s, v) => s + v.colonnes.filter((c) => c.valeurs).length, 0)}.`);
  console.log(`Poids du texte remis au modèle : ${texte.length} caractères.`);
  if (nonMesurees.length) console.log(`Non mesurées (${nonMesurees.length}) :\n  ${nonMesurees.join('\n  ')}`);
  const lister = (titre, liste) => { if (liste.length) console.log(`${titre} (${liste.length}) : ${liste.slice(0, 40).join(', ')}${liste.length > 40 ? ', …' : ''}`); };
  lister('Vues apparues depuis la carte commitée', ecarts.vuesApparues);
  lister('Vues disparues', ecarts.vuesDisparues);
  lister('Colonnes apparues', ecarts.colonnesApparues);
  lister('Colonnes disparues', ecarts.colonnesDisparues);
  if (!ecarts.vuesApparues.length && !ecarts.vuesDisparues.length && !ecarts.colonnesApparues.length && !ecarts.colonnesDisparues.length) {
    console.log('Structure identique à la carte commitée.');
  }

  if (dryRun) { console.log('--dry-run : rien n’est écrit.'); return; }
  fs.mkdirSync(path.dirname(FICHIER_CARTE), { recursive: true });
  fs.mkdirSync(path.dirname(FICHIER_DETTE), { recursive: true });
  fs.writeFileSync(FICHIER_CARTE, moduleCarte(carte));
  fs.writeFileSync(FICHIER_DETTE, texteDette(dette, date));
  console.log(`Écrit : ${path.relative(racine, FICHIER_CARTE)} et ${path.relative(racine, FICHIER_DETTE)}. À relire avant de commiter.`);
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
