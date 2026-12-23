// scripts/export-entreprise/regles.mjs — règles pures de l'export (aucune lecture, aucune écriture).
import { DOSSIERS, EXCLUES, TABLES } from './classement.mjs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Une clé ou un jeton ne sort jamais, en colonne comme dans un réglage. */
const SECRET = /(^|_)(token|secret|password|hash|api_?key)(_|$)/i;
const NOMBRE = /^(smallint|integer|bigint|numeric|real|double precision)/;

export const estSecret = (nom) => SECRET.test(nom);
export const estNombre = (type) => NOMBRE.test(type);
const id = (nom) => `"${nom.replace(/"/g, '""')}"`;
const litteral = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** Écarts entre les tables de la base et le classement ; vide = rien n'est oublié. */
export function controlerClassement(tablesDeLaBase, tables = TABLES, exclues = EXCLUES) {
  const base = new Set(tablesDeLaBase);
  const classees = [...Object.keys(tables), ...Object.keys(exclues)];
  return {
    oubliees: [...base].filter((t) => !tables[t] && !exclues[t]).sort(),
    disparues: classees.filter((t) => !base.has(t)).sort(),
  };
}

/**
 * Condition SQL qui réserve une table à UNE entreprise. `org_id` porte selon la table l'un ou l'autre de ses deux
 * identifiants : les deux sont cherchés. Une table sans portée connue lève : jamais d'export sans filtre.
 * @param {string} table
 * @param {Record<string, { nom: string, type: string }[]>} colonnes par table
 * @param {{ core: string, metier: string|null }} ids
 */
export function porteeSql(table, colonnes, ids, tables = TABLES) {
  const valeurs = [ids.core, ids.metier].filter(Boolean);
  if (!ids.core || valeurs.some((v) => !UUID.test(v))) throw new Error('identifiant d’entreprise invalide');
  const liste = `(${valeurs.map(litteral).join(', ')})`;
  const def = tables[table] ?? {};
  if (table === 'core.organizations') return `id = ${litteral(ids.core)}`;
  if (def.toutes) return 'true';
  if (def.par) return `(${def.par.map(([col, parent]) => `${id(col)} IN (SELECT id FROM ${parent} WHERE ${porteeSql(parent, colonnes, ids, tables)})`).join(' OR ')})`;
  const noms = (colonnes[table] ?? []).map((c) => c.nom);
  const cle = ['org_id', 'core_org_id'].find((c) => noms.includes(c));
  if (!cle) throw new Error(`${table} : aucune portée connue`);
  return def.communes ? `(${cle} IN ${liste} OR ${cle} IS NULL)` : `${cle} IN ${liste}`;
}

/** Page suivante d'une table, dans l'ordre de sa clé primaire. Tout est lu en texte : aucun chiffre ne se perd. */
export function pageSql({ table, colonnes, cle, portee, apres, taille }) {
  const types = new Map(colonnes.map((c) => [c.nom, c.type]));
  const champs = colonnes.filter((c) => !estSecret(c.nom)).map((c) => `${id(c.nom)}::text AS ${id(c.nom)}`);
  const reperes = cle.map((c, i) => `${id(c)}::text AS "__cle${i}"`);
  const suite = apres ? ` AND (${cle.map(id).join(', ')}) > (${cle.map((c, i) => `${litteral(apres[i])}::${types.get(c)}`).join(', ')})` : '';
  return `SELECT ${[...champs, ...reperes].join(', ')} FROM ${table} WHERE ${portee}${suite} ORDER BY ${cle.map((c) => `${table}.${id(c)}`).join(', ')} LIMIT ${taille}`;
}

/** Retire les secrets d'un réglage JSON, à toute profondeur, et le jeton d'une adresse signée. Tout autre texte reste entier. */
export function sansSecrets(brut) {
  if (typeof brut !== 'string' || !/token|secret|password|hash|api_?key/i.test(brut)) return brut;
  const texte = brut.replace(/\?token=[\w.-]+/g, '');
  let valeur;
  try { valeur = JSON.parse(texte); } catch { return texte; }
  const nettoyer = (v) => {
    if (Array.isArray(v)) return v.map(nettoyer);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !estSecret(k)).map(([k, x]) => [k, nettoyer(x)]));
    return v;
  };
  return JSON.stringify(nettoyer(valeur));
}

/** Signature ou photo enregistrée dans la base : { extension, contenu } ; null sinon. */
export function imageEmbarquee(valeur) {
  const r = typeof valeur === 'string' && /^data:image\/(png|jpe?g|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/.exec(valeur);
  if (!r) return null;
  return { extension: { jpeg: 'jpg', 'svg+xml': 'svg' }[r[1]] ?? r[1], contenu: Buffer.from(r[2], 'base64') };
}

/** Chemin d'un fichier du stockage dans l'archive : sans l'identifiant de l'entreprise, valable sous Windows. */
export function cheminFichier(bucket, nom, ids) {
  const segments = nom.split('/');
  if (![ids.core, ids.metier].includes(segments[0])) throw new Error('fichier d’une autre entreprise');
  const surs = segments.slice(1).map((s) => s.replace(/[<>:"\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '_'));
  if (!surs.length || surs.some((s) => !s)) throw new Error(`chemin de fichier illisible : ${nom}`);
  return ['fichiers', bucket, ...surs].join('/');
}

/** Valeur d'une cellule Excel : nombre pour une colonne de nombres, texte borné sinon (limite d'Excel : 32 767). */
export function celluleExcel(valeur, type) {
  if (valeur === null || valeur === undefined) return null;
  if (estNombre(type) && String(valeur).length <= 15 && Number.isFinite(Number(valeur))) return Number(valeur);
  const s = String(valeur);
  return s.length > 32_000 ? `${s.slice(0, 32_000)}… (suite dans le fichier CSV)` : s;
}

/** Texte d'accueil de l'archive. */
export function lisezMoi({ entreprise, date, tables, lignes, fichiers, sansFichiers }) {
  return `Données de ${entreprise} dans Arpet
Copie du ${date}

CONTENU
${Object.values(DOSSIERS).map((d) => `  ${d}`).join('\n')}
  signatures          signatures et photos enregistrées avec les fiches
  fichiers            photos et documents, dans leur format d'origine
  contenu.csv         liste des fichiers de données et leur nombre de lignes
  structure.csv       colonnes de chaque fichier et leur type
  fichiers.csv        nom d'origine de chaque photo ou document et sa place dans l'archive

${tables} fichiers de données, ${lignes} lignes. ${sansFichiers ? 'Photos et documents non compris dans cette copie.' : `${fichiers} photos et documents.`}

POUR LIRE LES DONNÉES
Chaque dossier contient un classeur Excel, avec un onglet par type de donnée.
Les fichiers CSV portent les mêmes données pour un autre logiciel : UTF-8, virgule, point décimal, dates ISO.
Une cellule trop longue pour Excel est coupée dans le classeur et complète dans le CSV.
Le journal des modifications est en CSV seulement.

LIENS ENTRE LES FICHIERS
La colonne "id" identifie une ligne. Une colonne terminée par "_id" renvoie à l'id d'un autre fichier.
  client_id        01-clients/clients
  project_id       01-clients/dossiers (chaque client a le sien)
  equipment_id     02-appareils/appareils
  lead_id          03-suivi-commercial/demandes
  quote_id         04-devis/devis
  appointment_id   05-planning/rendez-vous
Un chemin de document (par exemple storage_path) se retrouve dans fichiers.csv.

NON COMPRIS
Mots de passe et clés d'accès, règles de calcul du logiciel, traces techniques, catalogues et documents communs d'Arpet.

Une question : contact@arpet.ai
`.replace(/\n/g, '\r\n');
}
