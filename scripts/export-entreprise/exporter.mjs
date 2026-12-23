// scripts/export-entreprise/exporter.mjs
// ============================================================================
// Copie des données d'UNE entreprise, remise sur sa demande (conditions de vente, article 12 et annexe 2) :
// un ZIP de classeurs Excel, de CSV, et de ses photos et documents. Mode d'emploi : docs/regles/export-donnees.md.
//
//   node scripts/export-entreprise/exporter.mjs --org <identifiant> [--sans-fichiers] [--sans-zip] [--sortie <dossier>]
//   node scripts/export-entreprise/exporter.mjs --controle        toute table de la base est-elle classée ?
//
// LECTURE SEULE : le SQL passe par le compte Postgres en lecture seule de l'API d'administration (`read_only`).
// Relancer après une coupure reprend les fichiers déjà copiés. Code 1 = copie incomplète, à ne pas remettre.
// .env.local : SUPABASE_ACCESS_TOKEN, et pour les fichiers DST_URL, DST_KEY.
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { toCsv } from '../../src/lib/csv.js';
import { DOSSIERS, EXCLUES, TABLES } from './classement.mjs';
import { celluleExcel, cheminFichier, controlerClassement, estSecret, imageEmbarquee, lisezMoi, pageSql, porteeSql, sansSecrets } from './regles.mjs';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const PROJET = 'ejqqqwudmizqisdkxohw';
const TEMOIN = '.export-arpet';
const OCTETS_PAR_PAGE = 1_500_000; // une page reste légère pour la base, quel que soit le poids des lignes
const ENTRE_REQUETES = 1_100; // l'API d'administration refuse au-delà de 60 requêtes par minute

const args = process.argv.slice(2);
const option = (nom) => { const i = args.indexOf(nom); return i >= 0 ? args[i + 1] : undefined; };
const env = Object.fromEntries(fs.readFileSync(path.join(RACINE, '.env.local'), 'utf8').split(/\r?\n/)
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));

const attendre = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** Quatre essais : une coupure ou un « trop de requêtes » ne fait pas perdre toute la copie. */
async function appeler(url, init, lire) {
  for (let essai = 1; ; essai += 1) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) });
      if (r.ok) return await lire(r);
      const texte = (await r.text()).slice(0, 300);
      const erreur = new Error(`${r.status} ${texte}`);
      erreur.definitive = r.status < 500 && r.status !== 429;
      erreur.attente = r.status === 429 ? 30_000 : 0;
      throw erreur;
    } catch (e) {
      if (e.definitive || essai === 4) throw e;
      await attendre(e.attente || essai * 3_000);
    }
  }
}
let prochaine = 0;
async function sql(query) {
  const depart = Math.max(Date.now(), prochaine);
  prochaine = depart + ENTRE_REQUETES;
  await attendre(depart - Date.now());
  return appeler(`https://api.supabase.com/v1/projects/${PROJET}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, read_only: true }),
  }, (r) => r.json());
}

async function lireSchema() {
  const [colonnes, cles] = await Promise.all([
    sql(`select n.nspname||'.'||c.relname as t, a.attname as nom, format_type(a.atttypid, a.atttypmod) as type
         from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('core', 'majordhome') and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped order by 1, a.attnum`),
    sql(`select n.nspname||'.'||c.relname as t, array_agg(a.attname::text order by array_position(k.conkey, a.attnum)) as cle
         from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
         join pg_attribute a on a.attrelid = c.oid and a.attnum = any(k.conkey)
         where k.contype = 'p' and n.nspname in ('core', 'majordhome') group by 1`),
  ]);
  const parTable = {};
  for (const { t, nom, type } of colonnes) (parTable[t] ||= []).push({ nom, type });
  return { colonnes: parTable, cles: Object.fromEntries(cles.map((c) => [c.t, c.cle])) };
}

function verifierClassement(colonnes) {
  const { oubliees, disparues } = controlerClassement(Object.keys(colonnes));
  if (disparues.length) console.warn(`Classées mais absentes de la base : ${disparues.join(', ')}`);
  if (oubliees.length) throw new Error(`tables non classées dans classement.mjs : ${oubliees.join(', ')}`);
}

/** Nombre de lignes de l'entreprise et poids moyen d'une ligne (sur 40), par table. */
async function mesurerTables(schema, ids) {
  const requetes = Object.keys(TABLES).map((t) => {
    const portee = porteeSql(t, schema.colonnes, ids);
    return `select '${t}' as t, (select count(*) from ${t} where ${portee})::int as n,
      (select coalesce(avg(octet_length(e::text)), 0) from (select * from ${t} where ${portee} limit 40) e)::int as poids`;
  });
  const mesures = {};
  for (let i = 0; i < requetes.length; i += 15) {
    for (const { t, n, poids } of await sql(requetes.slice(i, i + 15).join(' union all '))) mesures[t] = { attendues: n, poids };
  }
  return mesures;
}

/** Une table vers son CSV et son onglet. Rend le nombre de lignes écrites. */
async function exporterTable({ table, def, schema, ids, dossier, classeur, poids }) {
  const colonnes = schema.colonnes[table];
  const cle = schema.cles[table];
  const portee = porteeSql(table, schema.colonnes, ids);

  const visibles = colonnes.filter((c) => !estSecret(c.nom));
  const entetes = visibles.map((c) => ({ key: c.nom, label: c.nom }));
  const taille = Math.min(2_000, Math.max(20, Math.floor(OCTETS_PAR_PAGE / Math.max(1, poids))));
  const chemin = path.join(dossier, DOSSIERS[def.dossier], `${def.fichier}.csv`);
  fs.mkdirSync(path.dirname(chemin), { recursive: true });
  fs.writeFileSync(chemin, `\ufeff${toCsv([], entetes)}`);
  const onglet = classeur?.addWorksheet(def.fichier, { views: [{ state: 'frozen', ySplit: 1 }] });
  if (onglet) {
    onglet.columns = visibles.map((c) => ({ header: c.nom, width: Math.min(40, Math.max(12, c.nom.length + 2)) }));
    onglet.getRow(1).font = { bold: true };
  }

  let lignes = 0;
  for (let apres; ;) {
    const page = await sql(pageSql({ table, colonnes, cle, portee, apres, taille }));
    for (const ligne of page) {
      for (const { nom } of visibles) {
        const image = imageEmbarquee(ligne[nom]);
        if (image) {
          const nomImage = `signatures/${def.fichier}/${cle.map((_, i) => ligne[`__cle${i}`]).join('_')}-${nom}.${image.extension}`;
          fs.mkdirSync(path.join(dossier, 'signatures', def.fichier), { recursive: true });
          fs.writeFileSync(path.join(dossier, nomImage), image.contenu);
          ligne[nom] = nomImage;
        } else ligne[nom] = sansSecrets(ligne[nom]);
      }
      onglet?.addRow(visibles.map((c) => celluleExcel(ligne[c.nom], c.type))).commit();
    }
    if (page.length) fs.appendFileSync(chemin, toCsv(page, entetes).slice(toCsv([], entetes).length));
    lignes += page.length;
    if (page.length < taille) break;
    apres = cle.map((_, i) => page.at(-1)[`__cle${i}`]);
  }
  onglet?.commit();
  return lignes;
}

async function exporterTables({ schema, ids, dossier }) {
  const mesures = await mesurerTables(schema, ids);
  const bilan = [];
  for (const [code, nomDossier] of Object.entries(DOSSIERS)) {
    // Le journal est trop long pour un onglet : CSV seul.
    fs.mkdirSync(path.join(dossier, nomDossier), { recursive: true });
    const xlsx = path.join(dossier, nomDossier, `${nomDossier}.xlsx`);
    const classeur = code === 'journal' ? null : new ExcelJS.stream.xlsx.WorkbookWriter({ filename: xlsx, useStyles: true });
    let pleins = 0;
    for (const [table, def] of Object.entries(TABLES).filter(([, d]) => d.dossier === code)) {
      const { attendues, poids } = mesures[table];
      const lignes = attendues ? await exporterTable({ table, def, schema, ids, dossier, classeur, poids }) : 0;
      bilan.push({ table, def, lignes, attendues });
      if (lignes) { pleins += 1; console.log(`  ${def.fichier} : ${lignes}`); }
    }
    if (classeur && pleins) await classeur.commit();
    else if (classeur) { classeur.addWorksheet('vide').commit(); await classeur.commit(); fs.rmSync(xlsx); }
    if (!pleins) fs.rmdirSync(path.join(dossier, nomDossier));
  }
  return bilan;
}

async function exporterFichiers({ ids, dossier }) {
  const cle = env.DST_KEY;
  if (!cle || !env.DST_URL?.includes(PROJET)) throw new Error('DST_URL et DST_KEY de la production absents de .env.local');
  const liste = [];
  for (;;) {
    const dernier = liste.at(-1);
    const page = await sql(`select bucket_id as bucket, name as nom, (metadata->>'size')::bigint::text as octets from storage.objects
      where split_part(name, '/', 1) in ('${ids.core}', '${ids.metier ?? ids.core}')
      ${dernier ? `and (bucket_id, name) > ('${dernier.bucket.replace(/'/g, "''")}', '${dernier.nom.replace(/'/g, "''")}')` : ''}
      order by bucket_id, name limit 1000`);
    liste.push(...page);
    if (page.length < 1000) break;
  }
  const pris = new Map();
  for (const f of liste) {
    f.chemin = cheminFichier(f.bucket, f.nom, ids);
    const cleWindows = f.chemin.toLowerCase();
    const deja = pris.get(cleWindows) ?? 0;
    pris.set(cleWindows, deja + 1);
    if (deja) { const { dir, name, ext } = path.posix.parse(f.chemin); f.chemin = `${dir}/${name}~${deja}${ext}`; }
  }
  const total = liste.reduce((s, f) => s + Number(f.octets ?? 0), 0);
  console.log(`${liste.length} photos et documents, ${Math.round(total / 1e6)} Mo`);

  const echecs = [];
  let suivant = 0;
  const ouvrier = async () => {
    while (suivant < liste.length) {
      const f = liste[suivant];
      suivant += 1;
      const cible = path.join(dossier, f.chemin);
      if (!fs.existsSync(cible) || (f.octets && fs.statSync(cible).size !== Number(f.octets))) {
        try {
          const url = `${env.DST_URL}/storage/v1/object/${f.bucket}/${f.nom.split('/').map(encodeURIComponent).join('/')}`;
          const contenu = await appeler(url, { headers: { Authorization: `Bearer ${cle}`, apikey: cle } }, async (r) => Buffer.from(await r.arrayBuffer()));
          if (f.octets && contenu.length !== Number(f.octets)) throw new Error(`${contenu.length} octets reçus sur ${f.octets}`);
          fs.mkdirSync(path.dirname(cible), { recursive: true });
          fs.writeFileSync(cible, contenu);
        } catch (e) { echecs.push(`${f.bucket}/${f.nom} : ${e.message}`); }
      }
      if (suivant % 250 === 0) console.log(`  ${suivant}/${liste.length}`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, ouvrier));
  fs.writeFileSync(path.join(dossier, 'fichiers.csv'), `\ufeff${toCsv(liste.map((f) => ({ ...f, origine: f.nom })), [
    { key: 'chemin', label: 'fichier' }, { key: 'origine', label: 'nom_dans_arpet' }, { key: 'octets', label: 'octets' }])}`);
  return { nombre: liste.length, echecs };
}

function compresser(dossier) {
  const zip = `${dossier}.zip`;
  const tar = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe');
  if (!fs.existsSync(tar)) { console.warn('tar.exe de Windows introuvable : dossier laissé tel quel, à compresser à la main.'); return dossier; }
  fs.rmSync(zip, { force: true });
  const r = spawnSync(tar, ['-a', '-c', '-f', zip, '--exclude', TEMOIN, '-C', path.dirname(dossier), path.basename(dossier)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`compression : ${r.stderr}`);
  const relu = spawnSync(tar, ['-t', '-f', zip], { encoding: 'utf8', maxBuffer: 256e6 });
  if (relu.status !== 0) throw new Error(`archive illisible : ${relu.stderr}`);
  fs.rmSync(dossier, { recursive: true }); // dossier créé ici, témoin vérifié à l'ouverture
  return zip;
}

async function main() {
  if (!env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN absent de .env.local');
  const schema = await lireSchema();
  verifierClassement(schema.colonnes);
  if (args.includes('--controle')) {
    console.log(`${Object.keys(TABLES).length} tables exportées, ${Object.keys(EXCLUES).length} exclues, aucune oubliée.`);
    return;
  }
  const demande = option('--org');
  if (!/^[0-9a-f-]{36}$/.test(demande ?? '')) throw new Error('--org <identifiant de l’entreprise> attendu');
  const [org] = await sql(`select o.id, o.name, o.slug, m.id as metier from core.organizations o left join majordhome.organizations m on m.core_org_id = o.id where o.id = '${demande}' and o.app_id = 'majordhome'`);
  if (!org) throw new Error('entreprise introuvable');
  const ids = { core: org.id, metier: org.metier };

  const jour = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const nom = (org.slug || org.name).normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const dossier = path.join(path.resolve(option('--sortie') ?? path.join(os.homedir(), 'Documents', 'Exports Arpet')), `donnees-${nom}-${jour}`);
  if (!path.relative(RACINE, dossier).startsWith('..') && !path.isAbsolute(path.relative(RACINE, dossier))) throw new Error('jamais dans le dépôt : ce sont des données personnelles');
  if (fs.existsSync(dossier) && !fs.existsSync(path.join(dossier, TEMOIN))) throw new Error(`${dossier} existe et ne vient pas de cet outil`);
  fs.mkdirSync(dossier, { recursive: true });
  fs.writeFileSync(path.join(dossier, TEMOIN), '');

  console.log(`${org.name} → ${dossier}`);
  const bilan = await exporterTables({ schema, ids, dossier });
  const sansFichiers = args.includes('--sans-fichiers');
  const fichiers = sansFichiers ? { nombre: 0, echecs: [] } : await exporterFichiers({ ids, dossier });

  const pleines = bilan.filter((b) => b.lignes);
  const emplacement = (b) => `${DOSSIERS[b.def.dossier]}/${b.def.fichier}.csv`;
  fs.writeFileSync(path.join(dossier, 'contenu.csv'), `\ufeff${toCsv(bilan.map((b) => ({ f: b.lignes ? emplacement(b) : '', c: b.def.contenu, n: b.lignes })), [
    { key: 'c', label: 'contenu' }, { key: 'n', label: 'lignes' }, { key: 'f', label: 'fichier' }])}`);
  fs.writeFileSync(path.join(dossier, 'structure.csv'), `\ufeff${toCsv(pleines.flatMap((b) => schema.colonnes[b.table].filter((c) => !estSecret(c.nom))
    .map((c) => ({ f: emplacement(b), c: c.nom, t: c.type }))), [{ key: 'f', label: 'fichier' }, { key: 'c', label: 'colonne' }, { key: 't', label: 'type' }])}`);
  const lignes = bilan.reduce((s, b) => s + b.lignes, 0);
  fs.writeFileSync(path.join(dossier, 'LISEZ-MOI.txt'), `\ufeff${lisezMoi({
    entreprise: org.name, date: new Date().toLocaleDateString('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }),
    tables: pleines.length, lignes, fichiers: fichiers.nombre, sansFichiers })}`);

  // Moins de lignes que compté : une page s'est perdue. Quelques-unes en plus : saisies pendant la copie.
  const manques = bilan.filter((b) => b.lignes < b.attendues).map((b) => `${b.table} : ${b.lignes} lignes sur ${b.attendues}`);
  const defauts = [...manques, ...fichiers.echecs];
  console.log(`${pleines.length} fichiers de données, ${lignes} lignes, ${fichiers.nombre} photos et documents.`);
  if (defauts.length) {
    console.error(`COPIE INCOMPLÈTE, à ne pas remettre (${defauts.length}) :\n${defauts.slice(0, 30).join('\n')}\nRelancer la même commande reprend la copie.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Prêt : ${args.includes('--sans-zip') ? dossier : compresser(dossier)}`);
}

main().catch((e) => { console.error(`ÉCHEC : ${e.message}`); process.exitCode = 1; });
