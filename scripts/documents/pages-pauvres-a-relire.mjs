#!/usr/bin/env node
// Mesure, en LECTURE SEULE, des pages pauvres restées en texte dans les documents communs prêts : pages gardées
// « lisibles » alors que leur contenu est une image (abaque, tableau, figure) dont seuls l'en-tête ou la légende
// s'extraient (AFMA-1 p. 28 à 45, 2026-12-14). Même règle que l'ingestion : `lignesCourantes` et
// `texteHorsLignesCourantes` de src/lib/ia/lisibilite.js, sous `LONGUEUR_PAGE_PAUVRE`.
//
// Écrit la liste attendue par reindexer-un-par-un.mjs ([{ id, titre, pages }]) ; ne remet rien en file et ne paie rien.
// La base est lue par tranches d'identifiants (16 lectures), jamais d'un coup.
//
// node scripts/documents/pages-pauvres-a-relire.mjs --sortie <json> [--env .env.local]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lignesCourantes, texteHorsLignesCourantes, LONGUEUR_PAGE_PAUVRE } from '../../src/lib/ia/lisibilite.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const sortie = arg('--sortie');
if (!sortie) { console.error('Usage : --sortie <json> [--env .env.local]'); process.exit(2); }

const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, arg('--env') ?? '.env.local'), 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
if (!env.SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN absent du fichier d\'environnement'); process.exit(2); }

async function sql(query) {
  const r = await fetch('https://api.supabase.com/v1/projects/ejqqqwudmizqisdkxohw/database/query', {
    method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const corps = await r.json().catch(() => null);
  if (!r.ok) throw new Error(corps?.message ?? `HTTP ${r.status}`);
  return corps;
}

const liste = [];
let documents = 0;
for (const tranche of '0123456789abcdef') {
  const lignes = await sql(`select d.id, d.titre, t.nb_pages, t.pages, coalesce(t.qualite->'a_lire', '[]'::jsonb) a_lire
    from majordhome.rag_documents d
    join majordhome.document_textes t on t.empreinte = d.empreinte and t.portee = 'commun' and t.statut = 'pret'
   where d.statut = 'pret' and d.couche = 'commune' and substr(d.id::text, 1, 1) = '${tranche}'`);
  for (const doc of lignes) {
    documents += 1;
    const textes = Array.from({ length: doc.nb_pages }, () => '');
    for (const p of doc.pages ?? []) if (p.page >= 1 && p.page <= doc.nb_pages) textes[p.page - 1] = String(p.texte ?? '');
    const courantes = lignesCourantes(textes);
    const dejaLues = new Set(doc.a_lire);
    const pages = textes.map((t, i) => ({ n: i + 1, t }))
      .filter(({ n, t }) => t.trim() && !dejaLues.has(n) && texteHorsLignesCourantes(t, courantes).length < LONGUEUR_PAGE_PAUVRE)
      .map(({ n }) => n);
    if (pages.length) liste.push({ id: doc.id, titre: doc.titre, nb_pages: doc.nb_pages, pages });
  }
}
liste.sort((a, b) => b.pages.length - a.pages.length);
fs.writeFileSync(sortie, `${JSON.stringify(liste, null, 1)}\n`);
const total = liste.reduce((s, d) => s + d.pages.length, 0);
console.log(`${documents} documents lus, ${liste.length} avec des pages pauvres, ${total} pages à relire par l'image.`);
for (const d of liste.slice(0, 25)) console.log(`${String(d.pages.length).padStart(4)}  ${d.titre.slice(0, 80)}`);
