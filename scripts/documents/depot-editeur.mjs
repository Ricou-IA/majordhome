// scripts/documents/depot-editeur.mjs — dépose en bibliothèque commune les documents d'un éditeur, téléchargés dans un dossier local.
//   node scripts/documents/depot-editeur.mjs --dossier <racine locale> --inventaire <csv> [--marque edilkamin] [--essai] [--env .env.local]
//   node scripts/documents/depot-editeur.mjs --profil bibliotheque --source batipedia --dossier <racine locale> [--inventaire <csv>] [--essai]
// Profil `bibliotheque` (documents de métier sans marque : Batipedia, guides, normes) : nature posée au dépôt
// (métiers, autorité, édition, rag_document_nature_poser) ; tout PDF est déposé, type `autre`,
// source notée dans l'indice, filigrane de téléchargement retiré du PDF avant l'envoi (nettoyer-filigrane.py, PyMuPDF), puis contrôle
// bloquant : un filigrane encore lisible (flux du PDF ou unpdf) refuse le fichier. Sans --inventaire, l'inventaire est la liste des fichiers du dossier (sous-dossiers compris).
// Lit l'inventaire (« ; », UTF-8), garde les lignes `retenir`, convertit l'Office en PDF (LibreOffice, `soffice`), calcule le md5
// du PDF, l'envoie dans `documents-communs` (sans écraser) puis appelle `rag_editeur_deposer`. Identifiants : DST_URL et DST_KEY
// (service_role de PRODUCTION) lus dans le fichier --env, jamais affichés. --essai : aucun appel réseau, rien n'est envoyé.
// Récapitulatif : scripts/documents/out/depot-<date>.json ; sortie en erreur si lus ≠ déposés + déjà présents + écartés + en échec.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { lireInventaire, recapitulatif, profilDepot, inventaireDepuisListe, pagesAvecFiligrane } from '../../src/lib/documents/depotEditeur.js';
import { natureDeBibliotheque } from '../../src/lib/documents/natureDocument.js';
import { indicesDuChemin } from '../../src/lib/documents/identification.js';
import { cheminCopieCommune } from '../../src/lib/documents/ingestion.js';
import { convertirEnPdf } from './conversion-office.mjs';
import { spawnSync } from 'node:child_process';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => { const i = argv.indexOf(nom); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut; };
const DOSSIER = option('--dossier');
const INVENTAIRE = option('--inventaire');
const PROFIL = profilDepot(option('--profil', 'edilkamin'), { marque: option('--marque'), source: option('--source') });
const MARQUE = PROFIL.marque;
const ESSAI = argv.includes('--essai');
if (!DOSSIER || (!INVENTAIRE && option('--profil', 'edilkamin') === 'edilkamin')) { console.error('Usage : depot-editeur.mjs --dossier <racine locale> --inventaire <csv> [--marque edilkamin] [--essai] [--env .env.local]  |  --profil bibliotheque --source <nom> --dossier <racine> [--inventaire <csv>]'); process.exit(2); }

let client = null;
if (!ESSAI) {
  const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, option('--env', '.env.local')), 'utf8').split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
  if (!env.DST_URL || !env.DST_KEY) { console.error('DST_URL ou DST_KEY absent du fichier --env'); process.exit(2); }
  client = createClient(env.DST_URL, env.DST_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'depot-editeur-'));
const compteurs = { lus: 0, deposes: 0, dejaPresents: 0, ecartes: {}, echecs: 0 };
let lignesFiligrane = 0;
/**
 * PDF débarrassé de son filigrane de téléchargement (sous-dossier unique), puis CONTRÔLÉ deux fois : par le script
 * (flux des caractères, code 3 s'il reste une ligne apprise) et ici par unpdf, le lecteur de l'ingestion. Un filigrane
 * restant refuse le dépôt de ce fichier (`filigrane_restant`) : jamais un dépôt « à peu près » nettoyé (R801).
 * Les lignes apprises (nom et e-mail de l'abonné) restent dans le dossier temporaire, jamais affichées.
 */
const nettoyer = async (source) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'net-'));
  const sortie = path.join(dir, 'propre.pdf');
  const fichierLignes = path.join(dir, 'lignes.json');
  const r = spawnSync('python', ['-I', path.join(RACINE, 'scripts', 'documents', 'nettoyer-filigrane.py'), source, sortie, '--lignes', fichierLignes], { encoding: 'utf8' });
  if (r.status === 3) throw new Error('filigrane_restant (contrôle du flux)');
  if (r.status !== 0) throw new Error(`nettoyage : ${(r.stderr || '').slice(-200)}`);
  lignesFiligrane += JSON.parse(r.stdout).caracteres_biffes;
  const lignes = JSON.parse(fs.readFileSync(fichierLignes, 'utf8'));
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(fs.readFileSync(sortie))), { mergePages: false });
  const restes = pagesAvecFiligrane(text, lignes);
  if (restes.length) throw new Error(`filigrane_restant (unpdf, ${restes.length} page(s))`);
  return sortie;
};
const echecs = [];
const ecarter = (raison) => { compteurs.ecartes[raison] = (compteurs.ecartes[raison] ?? 0) + 1; };

/** @returns {string|null} chemin du PDF produit (sous-dossier unique par fichier), null si `soffice` est absent ou échoue. */
const convertir = (source) => convertirEnPdf(source, tmp);

const dejaLa = (e) => /already exists|duplicate|409/i.test(`${e?.message ?? ''} ${e?.statusCode ?? ''} ${e?.error ?? ''}`);

const lignes = INVENTAIRE
  ? lireInventaire(fs.readFileSync(path.resolve(INVENTAIRE), 'utf8'))
  : inventaireDepuisListe(fs.readdirSync(path.resolve(DOSSIER), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => path.relative(path.resolve(DOSSIER), path.join(e.parentPath ?? e.path, e.name))));
for (const l of lignes) {
  compteurs.lus++;
  const r = PROFIL.retenir({ chemin: l.chemin, mimeType: l.mimeType });
  if (!r.garde) { ecarter(r.raison); continue; }
  const local = path.join(path.resolve(DOSSIER), ...l.chemin.split('/'));
  if (!fs.existsSync(local)) { ecarter('fichier_absent_localement'); continue; }
  try {
    let pdf = local;
    if (r.conversion) {
      pdf = convertir(local);
      if (!pdf) { ecarter('non_converti'); continue; }
    }
    if (PROFIL.nettoyer) pdf = await nettoyer(pdf);
    const octets = fs.readFileSync(pdf);
    const empreinte = `md5:${crypto.createHash('md5').update(octets).digest('hex')}`;
    if (ESSAI) { compteurs.deposes++; continue; }
    const cible = cheminCopieCommune(empreinte);
    const { error: eUp } = await client.storage.from('documents-communs').upload(cible, octets, { contentType: 'application/pdf', upsert: false });
    if (eUp && !dejaLa(eUp)) throw new Error(`stockage : ${eUp.message}`);
    const indices = indicesDuChemin(l.chemin);
    const { data, error } = await client.rpc('rag_editeur_deposer', {
      p_empreinte: empreinte,
      p_titre: path.basename(l.chemin, path.extname(l.chemin)),
      p_storage_path: cible,
      p_document_type: PROFIL.type ?? indices.type ?? 'a_identifier',
      p_indice: Object.fromEntries(Object.entries({ chemin: l.chemin, nom_fichier: path.basename(l.chemin), marque: MARQUE, source: PROFIL.source })
        .filter(([, v]) => v != null)),
      p_marque: MARQUE,
    });
    if (error) throw new Error(`rpc : ${error.message}`);
    // Bibliothèque de métier : métiers, autorité, référence et édition lus dans le titre (natureDocument.js), posés
    // aussitôt ; une édition plus récente remplace l'ancienne en base (R803, R805, R810, R811). Rejouable.
    if (PROFIL.nature) {
      const n = natureDeBibliotheque(path.basename(l.chemin, path.extname(l.chemin)));
      const { error: eNature } = await client.rpc('rag_document_nature_poser', {
        p_document_id: data?.document_id, p_metiers: n.metiers, p_autorite: n.autorite, p_reference: n.reference, p_edition: n.edition,
      });
      if (eNature) throw new Error(`nature : ${eNature.message}`);
    }
    if (data?.cree) compteurs.deposes++; else compteurs.dejaPresents++;
  } catch (e) {
    compteurs.echecs++;
    echecs.push({ chemin: l.chemin, erreur: String(e?.message ?? e).slice(0, 200) });
  }
}
fs.rmSync(tmp, { recursive: true, force: true });

const recap = { ...recapitulatif(compteurs), essai: ESSAI, marque: MARQUE, source: PROFIL.source, caracteres_filigrane_biffes: lignesFiligrane, echecs_detail: echecs };
const sortieDir = path.join(RACINE, 'scripts', 'documents', 'out');
fs.mkdirSync(sortieDir, { recursive: true });
const fichier = path.join(sortieDir, `depot-${new Date().toISOString().slice(0, 10)}${ESSAI ? '-essai' : ''}.json`);
fs.writeFileSync(fichier, JSON.stringify(recap, null, 2));
console.log(JSON.stringify({ ...recap, echecs_detail: undefined }, null, 2));
console.log(`Récapitulatif : ${fichier}`);
if (!recap.invariant) { console.error('Invariant rompu : lus ≠ déposés + déjà présents + écartés + en échec'); process.exit(1); }
