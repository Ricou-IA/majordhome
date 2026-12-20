#!/usr/bin/env node
// Préparation du texte d'un document COMMUN trop lourd pour l'edge (« CPU Time exceeded » à la lecture du PDF) :
// même lecture que lirePdfTexte (unpdf, toutes les pages), même choix que choisirMethode (src/lib/ia/lisibilite.js),
// puis écriture par les écrivains de la base (document_texte_prendre → document_texte_avancer, statut « pret »), par
// l'API de management. L'ingestion reprend ensuite le document normalement : le texte étant prêt, elle ne relit plus
// le PDF (découpage, vecteurs, identification, enrichissement inchangés).
//
// Le PDF lu doit être le contenu du document déposé : pour un dépôt de bibliothèque, le fichier NETTOYÉ du filigrane
// (scripts/documents/nettoyer-filigrane.py), jamais l'original téléchargé — le texte écrit ici devient le texte commun.
// Refus si une page demande une lecture par l'image (pas de modèle ici : laisser ces documents à l'edge).
//
// node scripts/documents/preparer-hors-edge.mjs --document <id rag_documents> --pdf <fichier> [--pages-blanches 12,14]
//   [--decision] [--essai] [--env .env.local]
//   --pages-blanches : pages signalées « à lire par l'image » mais constatées vides (versos blancs) ; écrites vides.
//   --decision : pages à lire par l'image acceptées. Le texte lu et la décision (qualite.a_lire) sont écrits « en cours »,
//     comme le premier passage de preparerUnLot, puis le bail est rendu : l'edge reprend par decisionEnregistree et ne
//     fait plus que les lots par l'image, sans relire le PDF (lecture trop longue pour elle, 2026-12-19). Remettre
//     ensuite le document en file (reprendre-document-commun.mjs --garder-texte).
//   --essai : tout est écrit puis annulé (RAISE à la fin), compteurs dans le message.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { extractText, getDocumentProxy } = await import(pathToFileURL(path.join(racine, 'node_modules/unpdf/dist/index.mjs')).href);
const { choisirMethode } = await import(pathToFileURL(path.join(racine, 'src/lib/ia/lisibilite.js')).href);

const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const documentId = arg('--document');
const fichier = arg('--pdf');
const essai = process.argv.includes('--essai');
const envFichier = arg('--env') ?? path.join(racine, '.env.local');
if (!/^[0-9a-f-]{36}$/i.test(documentId ?? '') || !fichier) {
  console.error('Usage : --document <uuid> --pdf <fichier> [--essai] [--env .env.local]');
  process.exit(1);
}
const jeton = (fs.readFileSync(envFichier, 'utf8').split(/\r?\n/).find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')) ?? '')
  .split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
if (!jeton) { console.error('SUPABASE_ACCESS_TOKEN absent du fichier d\'environnement'); process.exit(1); }
const PROJET = 'ejqqqwudmizqisdkxohw';

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJET}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const corps = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(corps?.message ?? `HTTP ${r.status}`), { corps });
  return corps;
}

/** Littéral SQL sûr par dollar-quoting, avec une étiquette absente du texte. */
function litteral(texte) {
  let tag = 'x';
  while (texte.includes(`$${tag}$`)) tag += 'x';
  return `$${tag}$${texte}$${tag}$`;
}

const [doc] = await sql(`select id, couche, statut, empreinte from majordhome.rag_documents where id = '${documentId}'`);
if (!doc) { console.error('document inconnu'); process.exit(1); }
if (doc.couche !== 'commune') { console.error(`couche ${doc.couche} : seule la couche commune est préparée ici`); process.exit(1); }

const t0 = Date.now();
const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(fichier)));
const { text } = await extractText(pdf, { mergePages: false });
const brutes = (Array.isArray(text) ? text : [text]).map((t) => String(t ?? ''));
if (!brutes.length) { console.error('aucune page'); process.exit(1); }
const choix = choisirMethode(brutes);
// Pages blanches CONSTATÉES (ni texte, ni image, ni dessin dans le PDF, vérifié à part, par ex. PyMuPDF) : écrites
// vides, comme preparerUnLot écrit une page sans texte, et comptées à part. Toute autre page à lire par l'image : refus.
const blanches = (arg('--pages-blanches') ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
const aLire = choix.pagesALire.filter((n) => !blanches.includes(n));
const blanchesInutiles = blanches.filter((n) => !choix.pagesALire.includes(n));
if (blanchesInutiles.length) { console.error(`pages déclarées blanches mais lisibles : ${blanchesInutiles.join(', ')}`); process.exit(1); }
const avecDecision = process.argv.includes('--decision') && aLire.length > 0;
if (aLire.length && !avecDecision) {
  console.error(`${aLire.length} page(s) à lire par l'image (${aLire.slice(0, 20).join(', ')}…) : --decision pour les laisser à l'edge, ou --pages-blanches si elles sont vides`);
  process.exit(1);
}
// Mêmes pages et même qualité que preparerUnLot (_shared/ia/preparationDocument.ts) : document entièrement lu, ou
// (--decision) texte retenu et pages à lire par l'image, comme son premier passage.
const pages = [
  ...choix.pages.flatMap((t, i) => (t ? [{ page: i + 1, texte: t }] : [])),
  ...blanches.map((n) => ({ page: n, texte: '' })),
].sort((a, b) => a.page - b.page);
const qualite = avecDecision
  ? { ...choix.qualite, a_lire: aLire, pagesNonTranscrites: 0, pagesBlanches: blanches.length, essais_sans_texte: 0, lot_essai: null, omises_reessayees: [] }
  : { ...choix.qualite, pagesNonTranscrites: 0, pagesBlanches: blanches.length, essais_sans_texte: 0, lot_essai: null };
// Méthode de choisirMethode, les pages blanches ôtées : aucune page n'est lue par l'image.
if (!avecDecision && choix.methode === 'lecture_image') choix.methode = choix.qualite.pagesDecalees > 0 ? 'decalage' : 'texte';
const statut = avecDecision ? 'en_cours' : 'pret';
console.log(JSON.stringify({ document: doc.id, empreinte: doc.empreinte, pages: brutes.length, pages_texte: pages.length, a_lire: aLire.length, methode: choix.methode, statut, lecture_ms: Date.now() - t0 }));

const requete = `do $bloc$
declare r jsonb; n int;
begin
  r := public.document_texte_prendre(${litteral(doc.empreinte)}, 'commun', null);
  if r->>'etat' is distinct from 'pris' then raise exception 'texte_non_pris %', r; end if;
  perform public.document_texte_avancer((r->>'id')::uuid, ${litteral(JSON.stringify(pages))}::jsonb, ${litteral(choix.methode)},
    ${litteral(JSON.stringify(qualite))}::jsonb, ${brutes.length}, '${statut}', null, (r->>'jeton')::uuid);
  ${avecDecision ? `perform public.document_texte_liberer((r->>'id')::uuid, (r->>'jeton')::uuid);` : ''}
  select jsonb_array_length(pages) into n from majordhome.document_textes where id = (r->>'id')::uuid;
  ${essai ? `raise exception 'ESSAI_OK % pages écrites (annulé)', n;` : `raise notice 'ecrit % pages', n;`}
end $bloc$;`;

try {
  await sql(requete);
  const [l] = await sql(`select statut, nb_pages, jsonb_array_length(pages) pages from majordhome.document_textes where empreinte = ${litteral(doc.empreinte)} and portee = 'commun'`);
  console.log('Texte écrit :', JSON.stringify(l));
} catch (e) {
  const m = e.message ?? '';
  if (essai && m.includes('ESSAI_OK')) { console.log(m.replace(/^.*?(ESSAI_OK)/, '$1')); process.exit(0); }
  console.error('Écriture refusée :', m);
  process.exit(1);
}
