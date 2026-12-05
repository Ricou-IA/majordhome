// scripts/documents/depot-editeur.mjs — dépose en bibliothèque commune les documents d'un éditeur, téléchargés dans un dossier local.
//   node scripts/documents/depot-editeur.mjs --dossier <racine locale> --inventaire <csv> [--marque edilkamin] [--essai] [--env .env.local]
// Lit l'inventaire (« ; », UTF-8), garde les lignes `retenir`, convertit l'Office en PDF (LibreOffice, `soffice`), calcule le md5
// du PDF, l'envoie dans `documents-communs` (sans écraser) puis appelle `rag_editeur_deposer`. Identifiants : DST_URL et DST_KEY
// (service_role de PRODUCTION) lus dans le fichier --env, jamais affichés. --essai : aucun appel réseau, rien n'est envoyé.
// Récapitulatif : scripts/documents/out/depot-<date>.json ; sortie en erreur si lus ≠ déposés + déjà présents + écartés + en échec.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { retenir, lireInventaire, recapitulatif } from '../../src/lib/documents/depotEditeur.js';
import { indicesDuChemin } from '../../src/lib/documents/identification.js';
import { cheminCopieCommune } from '../../src/lib/documents/ingestion.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => { const i = argv.indexOf(nom); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut; };
const DOSSIER = option('--dossier');
const INVENTAIRE = option('--inventaire');
const MARQUE = option('--marque', 'edilkamin');
const ESSAI = argv.includes('--essai');
if (!DOSSIER || !INVENTAIRE) { console.error('Usage : depot-editeur.mjs --dossier <racine locale> --inventaire <csv> [--marque edilkamin] [--essai] [--env .env.local]'); process.exit(2); }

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
const echecs = [];
const ecarter = (raison) => { compteurs.ecartes[raison] = (compteurs.ecartes[raison] ?? 0) + 1; };

/** @returns {string|null} chemin du PDF produit, null si `soffice` est absent ou échoue. */
function convertir(source) {
  try {
    execFileSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', tmp, source], { stdio: 'ignore', timeout: 180000 });
    const sortie = path.join(tmp, `${path.basename(source, path.extname(source))}.pdf`);
    return fs.existsSync(sortie) ? sortie : null;
  } catch { return null; }
}

const dejaLa = (e) => /already exists|duplicate|409/i.test(`${e?.message ?? ''} ${e?.statusCode ?? ''} ${e?.error ?? ''}`);

const lignes = lireInventaire(fs.readFileSync(path.resolve(INVENTAIRE), 'utf8'));
for (const l of lignes) {
  compteurs.lus++;
  const r = retenir({ chemin: l.chemin, mimeType: l.mimeType });
  if (!r.garde) { ecarter(r.raison); continue; }
  const local = path.join(path.resolve(DOSSIER), ...l.chemin.split('/'));
  if (!fs.existsSync(local)) { ecarter('fichier_absent_localement'); continue; }
  try {
    let pdf = local;
    if (r.conversion) {
      pdf = convertir(local);
      if (!pdf) { ecarter('non_converti'); continue; }
    }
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
      p_document_type: indices.type ?? 'a_identifier',
      p_indice: { chemin: l.chemin, nom_fichier: path.basename(l.chemin), marque: MARQUE },
      p_marque: MARQUE,
    });
    if (error) throw new Error(`rpc : ${error.message}`);
    if (data?.cree) compteurs.deposes++; else compteurs.dejaPresents++;
  } catch (e) {
    compteurs.echecs++;
    echecs.push({ chemin: l.chemin, erreur: String(e?.message ?? e).slice(0, 200) });
  }
}
fs.rmSync(tmp, { recursive: true, force: true });

const recap = { ...recapitulatif(compteurs), essai: ESSAI, marque: MARQUE, echecs_detail: echecs };
const sortieDir = path.join(RACINE, 'scripts', 'documents', 'out');
fs.mkdirSync(sortieDir, { recursive: true });
const fichier = path.join(sortieDir, `depot-${new Date().toISOString().slice(0, 10)}${ESSAI ? '-essai' : ''}.json`);
fs.writeFileSync(fichier, JSON.stringify(recap, null, 2));
console.log(JSON.stringify({ ...recap, echecs_detail: undefined }, null, 2));
console.log(`Récapitulatif : ${fichier}`);
if (!recap.invariant) { console.error('Invariant rompu : lus ≠ déposés + déjà présents + écartés + en échec'); process.exit(1); }
