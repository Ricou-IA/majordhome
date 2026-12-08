// Mesure des mentions répétées d'une source de documents (découpage v3, R804) et rangement en base.
// Usage : node scripts/documents/mentions-source.mjs --source batipedia [--essai] [--env .env.local] [--ref …]
//
// Lit les trois premières pages des documents communs non doublons de la source (indice->>'source'), applique
// `mentionsDeSource` (src/lib/documents/decoupage.js, seule définition) et écrit le résultat par
// public.rag_mentions_source_ecrire (migration 20261214_1). `--essai` : mesure sans écrire. Rien n'est affiché du texte
// des documents : seulement le nombre de documents et de segments (les segments peuvent porter un tampon d'abonné).
// À relancer quand une source reçoit de nouveaux documents d'un autre type ; l'ingestion lit la mesure à chaque découpage.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mentionsDeSource } from '../../src/lib/documents/decoupage.js';
import { DECOUPAGE } from '../../src/lib/documents/reglages.js';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const opt = (nom, defaut) => { const i = process.argv.indexOf(nom); return i >= 0 ? process.argv[i + 1] : defaut; };
const source = opt('--source', '');
const essai = process.argv.includes('--essai');
const ref = opt('--ref', 'ejqqqwudmizqisdkxohw');
if (!/^[a-z0-9][a-z0-9_-]{0,59}$/.test(source)) { console.error('--source <nom> obligatoire (minuscules, chiffres, - ou _)'); process.exit(1); }

const jeton = (fs.readFileSync(path.resolve(racine, opt('--env', '.env.local')), 'utf8').split(/\r?\n/)
  .find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')) || '').split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
if (!jeton) { console.error('SUPABASE_ACCESS_TOKEN absent'); process.exit(1); }

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
const litteral = (s) => `'${String(s).replace(/'/g, "''")}'`;

const lignes = await sql(`select d.id, (pg->>'page')::int as page, pg->>'texte' as texte
  from majordhome.rag_documents d join majordhome.document_textes t on t.empreinte = d.empreinte,
       jsonb_array_elements(t.pages) pg
 where d.couche = 'commune' and d.doublon_de is null and d.indice->>'source' = ${litteral(source)}
   and (pg->>'page')::int <= 3`);
const documents = new Map();
for (const l of lignes) {
  if (!documents.has(l.id)) documents.set(l.id, { pages: [] });
  documents.get(l.id).pages.push({ page: l.page, texte: l.texte ?? '' });
}
const segments = mentionsDeSource([...documents.values()]);
console.log(`${source} : ${documents.size} document(s), ${segments.length} segment(s) répétés${essai ? ' (essai, rien écrit)' : ''}.`);
if (essai) process.exit(0);
const tableau = segments.length ? `ARRAY[${segments.map(litteral).join(',')}]::text[]` : `'{}'::text[]`;
const r = await sql(`select public.rag_mentions_source_ecrire(${litteral(source)}, ${tableau}, ${documents.size}, ${DECOUPAGE.version}) as r`);
console.log(`Écrit : ${JSON.stringify(r[0]?.r)}`);
