// Essai du découpage sur les textes déjà préparés en base (lecture seule, API de management).
// Usage : node scripts/documents/essai-decoupage.mjs [--env .env.local] [--ref ejqqqwudmizqisdkxohw]
// Affiche, par document de `document_textes` prêt : pages, passages, tailles (min / médiane / max), sections trouvées.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decouperDocument } from '../../src/lib/documents/decoupage.js';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const opt = (nom, defaut) => { const i = process.argv.indexOf(nom); return i >= 0 ? process.argv[i + 1] : defaut; };
const envFichier = path.resolve(racine, opt('--env', '.env.local'));
const ref = opt('--ref', 'ejqqqwudmizqisdkxohw');

const jeton = (fs.readFileSync(envFichier, 'utf8').split(/\r?\n/).find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')) || '').split('=').slice(1).join('=').trim();
if (!jeton) { console.error('SUPABASE_ACCESS_TOKEN absent'); process.exit(1); }

const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
  body: JSON.stringify({ query: "select empreinte, nb_pages, pages from majordhome.document_textes where statut = 'pret' order by nb_pages desc" }),
});
if (!r.ok) { console.error(`HTTP ${r.status}`); process.exit(1); }

for (const d of await r.json()) {
  const passages = decouperDocument({ titre: d.empreinte, pages: d.pages });
  const tailles = passages.map((p) => p.contenu.length).sort((a, b) => a - b);
  const sections = new Set(passages.map((p) => p.titreSection).filter(Boolean));
  const caracteres = (d.pages || []).reduce((n, p) => n + String(p.texte || '').replace(/\s+/g, '').length, 0);
  const gardes = passages.reduce((n, p) => n + p.contenu.replace(/\s+/g, '').length, 0);
  console.log(`${d.empreinte} : ${d.nb_pages} p. → ${passages.length} passages, tailles ${tailles[0] ?? 0} / ${tailles[Math.floor(tailles.length / 2)] ?? 0} / ${tailles.at(-1) ?? 0}, `
    + `${sections.size} sections, texte gardé ${gardes === caracteres ? 'en entier' : `${gardes} sur ${caracteres}`}`);
  if (process.argv.includes('--sections')) console.log(`   ${[...sections].slice(0, 12).join(' · ')}`);
}
