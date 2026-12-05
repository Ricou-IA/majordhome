// scripts/migration-rehearsal/retour-arriere-20261209_3.mjs
// Écrit sur la sortie standard le SQL du retour arrière de 20261209_3 (une seule transaction, sections 3 → 2 → 1).
// Source unique : la note « RETOUR ARRIÈRE » de l'en-tête de la migration (lignes « --   »). Une ligne « @rejouer <fonction> »
// y est remplacée par le bloc de cette fonction dans 20261207_2_rag_identification.sql, du « CREATE OR REPLACE FUNCTION »
// au « GRANT EXECUTE … TO service_role; » inclus, recopié mot pour mot (jamais retapé).
//   node scripts/migration-rehearsal/retour-arriere-20261209_3.mjs > scripts/migration-rehearsal/scratch/retour-arriere.sql
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const lire = (f) => fs.readFileSync(path.join(RACINE, 'supabase', 'migrations', f), 'utf8').split(/\r?\n/);

const migration = lire('20261209_3_prealables_enrichissement.sql');
const avant = lire('20261207_2_rag_identification.sql');

function bloc(nom) {
  const esc = nom.replace(/\./g, '\\.');
  const debut = avant.findIndex((l) => new RegExp(`^CREATE OR REPLACE FUNCTION ${esc}\\(`).test(l));
  if (debut < 0) throw new Error(`@rejouer ${nom} : définition introuvable dans 20261207_2`);
  const fin = avant.findIndex((l, i) => i > debut && new RegExp(`^GRANT EXECUTE ON FUNCTION ${esc}\\(.*TO service_role;$`).test(l));
  if (fin < 0) throw new Error(`@rejouer ${nom} : GRANT de fin introuvable dans 20261207_2`);
  return avant.slice(debut, fin + 1);
}

const i0 = migration.findIndex((l) => l.startsWith('-- RETOUR ARRIÈRE (tout le fichier'));
if (i0 < 0) throw new Error('note de retour arrière introuvable en tête de la migration');
const i1 = migration.findIndex((l, i) => i > i0 && l === '--   COMMIT;');
if (i1 < 0) throw new Error('la note de retour arrière ne finit pas par COMMIT;');

const sortie = [];
for (const l of migration.slice(i0, i1 + 1)) {
  if (!l.startsWith('--   ')) continue;
  const sql = l.slice(5);
  const m = sql.match(/^@rejouer (\S+)/);
  if (m) sortie.push(...bloc(m[1]));
  else sortie.push(sql);
}
process.stdout.write(sortie.join('\n') + '\n');
