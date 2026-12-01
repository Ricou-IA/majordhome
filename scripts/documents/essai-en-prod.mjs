// Essai d'une migration EN PRODUCTION dans une transaction annulée (rien n'est conservé).
// Raison d'être : pgvector est absent du harnais local (scripts/migration-rehearsal), la migration des vecteurs du
// RAG ne peut donc pas s'y répéter.
//
// Usage :
//   node scripts/documents/essai-en-prod.mjs [--env .env.local] [--ref ejqqqwudmizqisdkxohw] \
//     --absent majordhome.rag_documents,public.rag_rechercher <a.sql> <b.sql> … <assertions.sql>
//
// Avant l'essai, le script PROUVE sur un objet anodin que l'API joue bien plusieurs instructions en une seule
// transaction (une table témoin créée puis une exception : la table ne doit plus exister). Sans cette preuve, rien
// n'est envoyé. `--absent` est obligatoire : l'annulation de l'essai lui-même est constatée, jamais supposée.
// L'envoi commence par un délai de verrou de 3 s : si un verrou de production ne s'obtient pas (storage.objects,
// equipment_documents), l'essai échoue tout de suite au lieu de faire attendre les autres applications de l'instance.
//
// Les fichiers sont mis bout à bout et envoyés en UNE requête à l'API de management : plusieurs instructions dans
// une même requête forment une seule transaction implicite. Le DERNIER fichier doit finir par
// `RAISE EXCEPTION 'ESSAI_OK …'` : cette exception annule tout (migrations comprises) et sert de signal de réussite.
// Toute autre erreur est un échec, et annule tout de la même façon. Aucune instruction BEGIN / COMMIT n'est admise
// dans les fichiers (elle romprait la transaction unique) : le script refuse d'envoyer.
//
// ⚠ Le temps de la requête, les verrous des migrations sont tenus en production (création de déclencheurs, règle
// sur storage.objects) : quelques secondes. À lancer sur le oui d'Eric, hors des passages des crons lourds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (nom, defaut) => { const i = args.indexOf(nom); if (i < 0) return defaut; const v = args[i + 1]; args.splice(i, 2); return v; };
const envFichier = path.resolve(racine, opt('--env', '.env.local'));
const ref = opt('--ref', 'ejqqqwudmizqisdkxohw');
// --absent a,b,c : tables, vues ou fonctions (nom qualifié, sans arguments) créées par les migrations essayées et qui
// ne doivent PLUS exister après l'essai. Avant l'essai, elles ne doivent pas exister non plus (sinon l'essai rejouerait
// une migration déjà appliquée et le contrôle ne prouverait rien).
const controles = (opt('--absent', '') || '').split(',').map((x) => x.trim()).filter(Boolean);
const fichiers = args;

if (fichiers.length < 2) { console.error('Usage : essai-en-prod.mjs --absent <objets> <migration.sql>… <assertions.sql>'); process.exit(2); }
if (!controles.length) { console.error('--absent est obligatoire : sans lui, l\'annulation de l\'essai ne serait pas constatée.'); process.exit(2); }

const jeton = (fs.readFileSync(envFichier, 'utf8').split(/\r?\n/).find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')) || '')
  .split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
if (!jeton) { console.error(`SUPABASE_ACCESS_TOKEN absent de ${path.basename(envFichier)}`); process.exit(2); }

const morceaux = fichiers.map((f) => ({ f, sql: fs.readFileSync(path.resolve(racine, f), 'utf8') }));
for (const { f, sql } of morceaux) {
  // Hors commentaires et hors corps de fonction : un BEGIN; / COMMIT; / ROLLBACK; de transaction romprait l'essai.
  const sansCommentaires = sql.replace(/--[^\n]*/g, '');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\s*;/im.test(sansCommentaires)) {
    console.error(`${f} : instruction de transaction (BEGIN / COMMIT / ROLLBACK) refusée dans un essai`);
    process.exit(2);
  }
}
const dernier = morceaux.at(-1);
const signal = /RAISE\s+EXCEPTION\s+'(ESSAI_OK[^']*)'/i.exec(dernier.sql)?.[1];
if (!signal) {
  console.error(`${dernier.f} doit finir par RAISE EXCEPTION 'ESSAI_OK …' : sans elle, l'essai serait CONSERVÉ en production.`);
  process.exit(2);
}

if (controles.length) {
  const deja = (await constaterAbsents()).filter((a) => a.present);
  if (deja.length) {
    console.error(`Essai refusé : ${deja.map((a) => a.nom).join(', ')} existe(nt) déjà en production (migration déjà appliquée ?).`);
    process.exit(2);
  }
}

// pgvector : le balayage itératif de l'index (hnsw.iterative_scan) n'existe qu'à partir de la version 0.8.0.
if (morceaux.some((m) => /iterative_scan/.test(m.sql))) {
  const lignes = await requete(`SELECT extversion FROM pg_extension WHERE extname = 'vector'`);
  const version = String(lignes?.[0]?.extversion ?? '');
  const [majeur, mineur] = version.split('.').map(Number);
  if (!(majeur > 0 || mineur >= 8)) {
    console.error(`Essai refusé : pgvector ${version || '(absent)'} ; hnsw.iterative_scan demande la version 0.8.0 ou plus.`);
    process.exit(2);
  }
  console.log(`pgvector ${version}`);
}

// Preuve de la transaction unique, sur un objet anodin : une table témoin puis une exception, en une requête.
{
  const temoin = `essai_temoin_${Math.random().toString(16).slice(2, 10)}`;
  const rt = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: `CREATE TABLE public.${temoin} (x int)\n;\nDO $$ BEGIN RAISE EXCEPTION 'ESSAI_TEMOIN'; END $$` }),
  });
  const corpsTemoin = await rt.text();
  const reste = await requete(`SELECT to_regclass('public.${temoin}') IS NOT NULL AS present`);
  if (reste?.[0]?.present !== false) {
    await requete(`DROP TABLE IF EXISTS public.${temoin}`);
    console.error('Essai refusé : l\'API ne joue pas plusieurs instructions en une seule transaction (la table témoin a survécu à l\'exception ; elle a été retirée). Un essai « annulé » laisserait les migrations en production.');
    process.exit(3);
  }
  if (rt.ok || !/ESSAI_TEMOIN/.test(corpsTemoin)) {
    console.error(`Essai refusé : la requête témoin n'a pas rendu l'exception attendue (HTTP ${rt.status}) : ${corpsTemoin.slice(0, 300)}`);
    process.exit(3);
  }
  console.log('Transaction unique prouvée (table témoin annulée par l\'exception).');
}

const debut = Date.now();
const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
  body: JSON.stringify({ query: [`SELECT set_config('lock_timeout', '3s', true)`, ...morceaux.map((m) => m.sql)].join('\n;\n') }),
});
const texte = await r.text();
const duree = ((Date.now() - debut) / 1000).toFixed(1);
if (r.ok) {
  console.error(`⚠ La requête a RÉUSSI sans l'exception finale (${duree} s) : son effet est peut-être CONSERVÉ en production. Vérifier tout de suite.`);
  process.exit(3);
}
let message = texte;
try { message = JSON.parse(texte).message ?? texte; } catch { /* texte brut */ }
// Contrôle après coup : l'annulation n'est pas supposée, elle est CONSTATÉE. Les objets nommés par --absent (créés par
// les migrations essayées) ne doivent plus exister ; s'il en reste un, la requête n'a pas été jouée en une seule
// transaction et l'essai a laissé une trace en production.
const absents = controles.length ? await constaterAbsents() : [];
const reste = absents.filter((a) => a.present);
if (reste.length) {
  console.error(`⚠ ESSAI NON ANNULÉ : ${reste.map((a) => a.nom).join(', ')} existe(nt) en production après l'essai. À traiter tout de suite.`);
  process.exit(3);
}
const constat = ` ; annulation constatée (${controles.length} objet(s) absents)`;
// Réussite = le message EXACT de la dernière ligne du fichier d'assertions, pas le seul mot ESSAI_OK.
if (message.includes(signal)) {
  console.log(`Essai réussi et annulé (${duree} s) : ${signal}${constat}`);
  // Le détail de l'exception finale (USING DETAIL : mesures de l'essai) suit le signal dans le message de l'API.
  if (message.length > signal.length + 40) console.log(message.slice(0, 2000));
  process.exit(0);
}
console.error(`Essai en ÉCHEC (${duree} s)${constat} :\n${message.slice(0, 2000)}`);
process.exit(1);

/** Une requête (lecture, ou le retrait de la table témoin) par l'API de management. Arrête le script si elle échoue. */
async function requete(q) {
  const rq = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: q }),
  });
  if (!rq.ok) { console.error(`Requête de contrôle impossible (HTTP ${rq.status}) : vérifier à la main.`); process.exit(3); }
  return await rq.json();
}

async function constaterAbsents() {
  const valeurs = controles.map((n) => `('${n.replace(/'/g, "''")}')`).join(', ');
  const q = `SELECT nom, (to_regclass(nom) IS NOT NULL OR to_regproc(nom) IS NOT NULL) AS present FROM (VALUES ${valeurs}) v(nom)`;
  const rc = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: q }),
  });
  if (!rc.ok) { console.error(`Contrôle d'annulation impossible (HTTP ${rc.status}) : vérifier à la main.`); process.exit(3); }
  return await rc.json();
}
