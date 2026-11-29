// Essai d'une migration EN PRODUCTION dans une transaction annulée (rien n'est conservé).
// Raison d'être : pgvector est absent du harnais local (scripts/migration-rehearsal), la migration des vecteurs du
// RAG ne peut donc pas s'y répéter.
//
// Usage :
//   node scripts/documents/essai-en-prod.mjs [--env .env.local] [--ref ejqqqwudmizqisdkxohw] \
//     [--absent majordhome.rag_documents,public.rag_rechercher] <a.sql> <b.sql> … <assertions.sql>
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

if (fichiers.length < 2) { console.error('Usage : essai-en-prod.mjs <migration.sql>… <assertions.sql>'); process.exit(2); }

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
if (!/RAISE\s+EXCEPTION\s+'ESSAI_OK/i.test(dernier.sql)) {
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

const debut = Date.now();
const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
  body: JSON.stringify({ query: morceaux.map((m) => m.sql).join('\n;\n') }),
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
const constat = controles.length ? ` ; annulation constatée (${controles.length} objet(s) absents)` : ' ; annulation NON contrôlée (aucun --absent)';
if (/ESSAI_OK/.test(message)) {
  console.log(`Essai réussi et annulé (${duree} s) : ${message.match(/ESSAI_OK[^\n"]*/)[0]}${constat}`);
  process.exit(0);
}
console.error(`Essai en ÉCHEC (${duree} s)${constat} :\n${message.slice(0, 2000)}`);
process.exit(1);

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
