// Essai annulé de la migration 20261222_1 en production : la migration et scripts/inscription/essai-20261222-1.sql
// partent en UNE requête à l'API de management (une seule transaction implicite). L'essai finit toujours par une
// exception, qui défait tout. L'annulation est CONSTATÉE : empreinte de la fonction et nombre de comptes d'essai
// relus avant et après. Lecture seule en dehors de l'essai. À lancer sur le oui d'Eric.
//   node scripts/inscription/essai-en-prod.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const racine = fileURLToPath(new URL('../..', import.meta.url));
const PROJET = 'ejqqqwudmizqisdkxohw';
const jeton = (readFileSync(`${racine}/.env.local`, 'utf8').match(/^SUPABASE_ACCESS_TOKEN=(.*)$/m)?.[1] || '').replace(/["'\r]/g, '').trim();
if (!jeton) throw new Error('SUPABASE_ACCESS_TOKEN absent de .env.local');

const lire = (f) => readFileSync(`${racine}/${f}`, 'utf8').replace(/\r\n/g, '\n');
const sql = async (query) => {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJET}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  return { ok: r.ok, texte: await r.text() };
};
const ETAT = `select md5(p.prosrc) as empreinte,
  (select count(*) from auth.users where email like 'essai-%@exemple.invalid') as comptes_essai,
  (select count(*) from core.organizations) as organisations
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'inscription_finaliser'`;

const avant = await sql(ETAT);
if (!avant.ok) throw new Error(`Lecture refusée : ${avant.texte.slice(0, 200)}`);

const essai = await sql(`SET LOCAL lock_timeout = '3s';\n${lire('supabase/migrations/20261222_1_inscription_crm_seul_nom_commercial.sql')}\n${lire('scripts/inscription/essai-20261222-1.sql')}`);
const apres = await sql(ETAT);

const reussi = essai.texte.includes('ESSAI_OK');
console.log(reussi ? 'ESSAI_OK' : 'ESSAI EN ÉCHEC');
console.log(essai.texte.slice(0, 900));
console.log(`avant : ${avant.texte}\naprès : ${apres.texte}`);
if (avant.texte !== apres.texte) { console.log('⚠ L’état a changé : l’essai n’a pas été annulé.'); process.exit(2); }
console.log('Annulation constatée : fonction, comptes d’essai et nombre d’organisations inchangés.');
process.exit(reussi ? 0 : 1);
