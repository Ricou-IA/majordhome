#!/usr/bin/env node
// Reprise d'un document COMMUN déjà ingéré : (1) remplacer sa copie commune par un PDF corrigé (facultatif), (2) effacer
// son texte vérifié, (3) le remettre en file d'ingestion (priorité ≥ 1). L'ingestion refait alors tout depuis la copie :
// préparation du texte (lecture par l'image comprise, payée par la plateforme), découpage, vecteurs, identification et
// enrichissement (remis par le changement de génération). L'ancienne génération de passages est supprimée quand la
// nouvelle est prête (rag_document_terminer) : jusque-là, le document reste cherchable sur l'ancienne.
//
// Sert à : un filigrane resté dans un document de bibliothèque (R801 : PDF renettoyé par nettoyer-filigrane.py, puis
// contrôlé ici par unpdf avec --lignes-de), une préparation à refaire (texte abîmé, R802 : sans --pdf), une préparation
// interrompue à reprendre là où elle s'est arrêtée (--garder-texte : les pages déjà lues restent, rien n'est repayé).
// L'empreinte du document ne change pas : elle reste celle du fichier déposé à l'origine (identité du dépôt).
//
// node scripts/documents/reprendre-document-commun.mjs --document <uuid> [--pdf <fichier>] [--lignes-de <json>] [--essai] [--env .env.local]
//   --lignes-de : lignes de filigrane à rechercher dans le PDF fourni (relu par unpdf) ; un reste refuse la reprise.
//   --relire-pages 12,59,62 : ces pages (tableaux ou abaques en image, R807) sont retirées du texte gardé et ajoutées
//     aux pages à lire par l'image de la décision enregistrée ; seules elles sont relues et payées (texte gardé).
//   --essai : rien n'est envoyé ; la remise en file est jouée dans une transaction annulée.
// Un document à la fois : jamais de boucle sur un lot (incident du 2026-12-07, base saturée par une réindexation de masse).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { pagesAvecFiligrane } from '../../src/lib/documents/depotEditeur.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const documentId = arg('--document');
const fichier = arg('--pdf');
const fichierLignes = arg('--lignes-de');
const essai = process.argv.includes('--essai');
const brutesARelire = arg('--relire-pages');
const pagesARelire = brutesARelire === undefined ? [] : [...new Set(brutesARelire.split(',').map((x) => Number(x.trim())))].sort((a, b) => a - b);
if (brutesARelire !== undefined && (!pagesARelire.length || pagesARelire.some((n) => !Number.isInteger(n) || n < 1 || n > 5000))) {
  console.error('--relire-pages : liste de numéros de page séparés par des virgules'); process.exit(2);
}
const garderTexte = process.argv.includes('--garder-texte') || pagesARelire.length > 0;
if (!/^[0-9a-f-]{36}$/i.test(documentId ?? '')) { console.error('Usage : --document <uuid> [--pdf <fichier>] [--lignes-de <json>] [--garder-texte] [--relire-pages 1,2] [--essai]'); process.exit(2); }
if (garderTexte && fichier) { console.error('--garder-texte (ou --relire-pages) et --pdf s’excluent : un nouveau PDF impose de relire son texte'); process.exit(2); }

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

const [doc] = await sql(`select id, couche, statut, empreinte, storage_path, left(titre, 60) titre from majordhome.rag_documents where id = '${documentId}'`);
if (!doc) { console.error('document inconnu'); process.exit(1); }
if (doc.couche !== 'commune') { console.error(`couche ${doc.couche} : seule la couche commune est reprise ici`); process.exit(1); }
if (doc.statut === 'en_cours') { console.error('document en cours de traitement : reprendre plus tard'); process.exit(1); }
if (!doc.storage_path) { console.error('document sans copie commune'); process.exit(1); }

if (fichier) {
  const octets = fs.readFileSync(fichier);
  if (octets.subarray(0, 5).toString('latin1') !== '%PDF-') { console.error('le fichier fourni n\'est pas un PDF'); process.exit(1); }
  if (fichierLignes) {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(octets)), { mergePages: false });
    const restes = pagesAvecFiligrane(text, JSON.parse(fs.readFileSync(fichierLignes, 'utf8')));
    if (restes.length) { console.error(`filigrane_restant : ${restes.length} page(s), reprise refusée`); process.exit(3); }
    console.log(`Contrôle du filigrane (unpdf) : ${text.length} pages, aucune ne le porte.`);
  }
  if (!essai) {
    if (!env.DST_URL || !env.DST_KEY) { console.error('DST_URL ou DST_KEY absent du fichier --env'); process.exit(2); }
    const client = createClient(env.DST_URL, env.DST_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await client.storage.from('documents-communs').upload(doc.storage_path, octets, { contentType: 'application/pdf', upsert: true });
    if (error) { console.error(`copie commune non remplacée : ${error.message}`); process.exit(1); }
    console.log(`Copie commune remplacée (${octets.length} octets).`);
  }
}

const empreinte = doc.empreinte.replace(/'/g, "''");
const liste = `ARRAY[${pagesARelire.join(',')}]::int[]`;
// Pages à relire : retirées du texte, ajoutées à `qualite.a_lire` (décision relue par decisionEnregistree), texte remis
// « en cours » ; la préparation ne relit que les pages absentes de cette liste.
const relire = `update majordhome.document_textes t
     set pages = coalesce((select jsonb_agg(p order by (p->>'page')::int) from jsonb_array_elements(t.pages) p
                            where not ((p->>'page')::int = any (${liste}))), '[]'::jsonb),
         statut = 'en_cours',
         qualite = coalesce(t.qualite, '{}'::jsonb) || jsonb_build_object(
           'a_lire', (select jsonb_agg(n order by n) from (
              select distinct n from (
                select (x)::int n from jsonb_array_elements_text(coalesce(t.qualite->'a_lire', '[]'::jsonb)) x
                union select unnest(${liste})) u
              where n between 1 and t.nb_pages) v),
           'lot_essai', null, 'essais_sans_texte', 0, 'omises_reessayees', '[]'::jsonb,
           -- pages encore vides hors de la liste relue (celles de la liste sont recomptées par la préparation)
           'pagesNonTranscrites', (select count(*) from jsonb_array_elements(t.pages) p
                                    where not ((p->>'page')::int = any (${liste})) and coalesce(btrim(p->>'texte'), '') = ''))
   where t.empreinte = '${empreinte}' and t.portee = 'commun' and t.statut = 'pret' and t.methode is not null
     and t.nb_pages >= (select max(n) from unnest(${liste}) n);
  get diagnostics n_textes = row_count;
  if n_textes <> 1 then raise exception 'texte_non_relisible (texte absent, pas prêt, ou page hors du document)'; end if;`;
const requete = `do $bloc$
declare n_textes int; n_docs int;
begin
  ${pagesARelire.length ? relire : garderTexte ? 'n_textes := 0;' : `delete from majordhome.document_textes where empreinte = '${empreinte}' and portee = 'commun';
  get diagnostics n_textes = row_count;`}
  update majordhome.rag_documents
     set statut = 'en_attente', priorite = greatest(priorite, 1), essais = 0, erreur = null, rendus = 0,
         reprendre_apres = null, bail_jusqu_a = null, bail_jeton = null, updated_at = now()
   where id = '${doc.id}' and statut <> 'en_cours';
  get diagnostics n_docs = row_count;
  if n_docs <> 1 then raise exception 'document_non_remis'; end if;
  ${essai ? `raise exception 'ESSAI_OK textes touchés % document remis % (annulé)', n_textes, n_docs;` : 'null;'}
end $bloc$;`;
try {
  await sql(requete);
  console.log(`${doc.titre} : ${pagesARelire.length ? `${pagesARelire.length} page(s) à relire par l'image, reste du texte gardé` : garderTexte ? 'texte gardé' : 'texte effacé'}, document remis en file (priorité ≥ 1).`);
} catch (e) {
  if (essai && String(e.message).includes('ESSAI_OK')) { console.log(`${doc.titre} : ${String(e.message).replace(/^.*?(ESSAI_OK)/, '$1')}`); process.exit(0); }
  console.error('Remise en file refusée :', e.message);
  process.exit(1);
}
