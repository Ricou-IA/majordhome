#!/usr/bin/env node
/**
 * audit-dead-code.mjs — Détecte les fichiers sources jamais importés
 * ============================================================================
 * Lance : `npm run audit:dead-code`
 *
 * Heuristique simple :
 * 1. Liste tous les .js / .jsx / .ts / .tsx de src/
 * 2. Pour chaque fichier, grep des imports/from pointant vers son basename
 *    dans le reste du codebase
 * 3. Si 0 référence (hors self-import), c'est un candidat orphelin
 *
 * Exclusions : index, routes, App, main, setup, config, *.test, *.spec,
 * fichiers de pages (auto-routés), workers, types.
 *
 * Limites :
 * - Faux positifs si import par chemin absolu de package ou via aliasing
 *   exotique. Vérifier manuellement avant suppression.
 * - Ne détecte pas les exports inutilisés AU SEIN d'un fichier utilisé
 *   (utiliser ESLint no-unused-vars pour ça).
 *
 * Codes de sortie :
 *   0 — aucun orphelin
 *   1 — orphelins détectés (utile en CI pour fail si du code mort apparaît)
 * ============================================================================
 */

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, basename, extname } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

const EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);
const IGNORE_BASENAMES = new Set([
  'index', 'routes', 'App', 'main', 'setup',
]);
const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', 'public']);
const IGNORE_PATH_PATTERNS = [
  /\.test\./, /\.spec\./, /pages[/\\][^/\\]+\.(js|jsx)$/,
  /\.config\./, /\.d\.ts$/, /worker/i,
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...walk(full));
    } else if (EXTENSIONS.has(extname(full))) {
      out.push(full);
    }
  }
  return out;
}

function shouldIgnore(file) {
  const name = basename(file, extname(file));
  if (IGNORE_BASENAMES.has(name)) return true;
  const rel = relative(ROOT, file);
  return IGNORE_PATH_PATTERNS.some((p) => p.test(rel));
}

function isReferenced(targetFile, allFiles) {
  const name = basename(targetFile, extname(targetFile));
  // Cherche `(from|import)\s+['"\`].*[/.]${name}(\.ext)?['"\`/]`
  // Le délimiteur de fin (['"\`/] OR EOL) évite les faux positifs où `name`
  // est sous-chaîne d'un identifiant plus long (ex `CardSkeleton` matche
  // dans `ClientCardSkeleton` sans cette borne).
  const re = new RegExp(
    `(?:from|import)\\s*[(]?\\s*['"\`][^'"\`]*[/.]${name}(?:\\.[a-z]+)?['"\`/]`,
  );
  for (const other of allFiles) {
    if (other === targetFile) continue;
    try {
      const content = readFileSync(other, 'utf8');
      if (re.test(content)) return true;
    } catch {
      // Skip read errors
    }
  }
  return false;
}

// Whitelist : fichiers récemment créés non encore propagés.
// À retirer une fois les imports en place.
const ALLOW_ORPHAN = new Set([
  'src/lib/logger.js',          // P1.7 — wrapper créé, migration au fil de l'eau
  'src/lib/permissionsRegistry.js', // Phase 1 — inerte (seed only) ; consommé par can() en Phase 3
  'src/apps/solaire/lib/pvgisHourly.js', // cœur moteur autoconso horaire (testé scripts/pvgis-hourly.test.mjs) — branchement UI à venir
  'src/lib/tournee/proposer-contrat.js', // consommé par l'edge slots-propose via sa copie _shared/tournee (sync-tournee-engine), jamais importé depuis src/
  'src/lib/tournee/auto-rdv.js', // consommé par l'edge auto-rdv via sa copie _shared/tournee (sync-tournee-engine), jamais importé depuis src/
  // Consommés par l'edge auto-rdv-cron via leurs copies _shared/tournee, jamais importés depuis src/ :
  'src/lib/tournee/invitations.js',
  'src/lib/tournee/etiquetage.js',
  'src/lib/tournee/secteurs.js',
  'src/lib/tournee/populations.js',
  'src/lib/maintenance/digestModel.js', // consommé par l'edge maintenance-digest via sa copie _shared/maintenance (sync-tournee-engine), jamais importé depuis src/
  // Aspirateur de sites fournisseurs : consommés par les edges fournisseur-aspirer* (copies _shared/aspirateur) et le
  // service VPS ops/aspirateur (copies lib/) ; recette.js et lecture.js ne sont jamais importés depuis src/.
  'src/lib/aspirateur/recette.js',
  'src/lib/aspirateur/lecture.js',
  'src/lib/aspirateur/relais.js',
  'src/lib/agentTelephonique.js', // consommé par l'edge agent-verifier-client via sa copie _shared/ (sync-tournee-engine), jamais importé depuis src/
  'src/lib/catalogue/enrichissementAppareil.js', // consommé par l'edge equipment-model-enrich via sa copie _shared/catalogue (sync-tournee-engine), jamais importé depuis src/
  'src/lib/catalogue/ressourcesPage.js', // idem (photo et documents lus dans la page du fabricant)
  'src/lib/documents/contexteClient.js', // consommé par l'edge documents-repondre via sa copie _shared/documents (sync-tournee-engine), jamais importé depuis src/
  'src/lib/documents/accrochesQuestion.js', // consommé par l'edge documents-repondre via sa copie _shared/documents (sync-tournee-engine), jamais importé depuis src/
  'src/lib/documents/identification.js', // consommé par l'edge documents-ingestion via sa copie _shared/documents (sync-tournee-engine), jamais importé depuis src/
  'src/lib/documents/signature.js', // consommé par l'edge documents-ingestion via sa copie _shared/documents (sync-tournee-engine) et par scripts/documents/, jamais importé depuis src/
  'src/lib/documents/depotEditeur.js', // consommé par scripts/documents/depot-editeur.mjs (dépôt de l'éditeur), jamais importé depuis src/
  // Adaptateurs de relevé fournisseur : consommés par scripts/catalogue/import-releve.mjs et par l'edge
  // supplier-catalog-sync via leurs copies _shared/catalogue (sync-tournee-engine), jamais importés depuis src/.
  'src/lib/catalogue/suitecommerce.js',
  'src/lib/catalogue/woocommerce.js',
  'src/lib/catalogue/woocommercePieces.js', // relevé de pièces détachées (Energies Bois Distribution) : même chemin, via la copie _shared/catalogue
  'src/lib/catalogue/cataloguePieces.js', // accord du marchand + mode « boutique publique » : lu par l'edge supplier-catalog-sync via la copie _shared/catalogue
  'src/lib/catalogue/modelKey.js',
  'src/lib/catalogue/mapping.js',
  // Socle IA : consommés par l'edge ia-notice via leurs copies _shared/ia (sync-tournee-engine), jamais importés depuis src/.
  'src/lib/ia/lisibilite.js',
  'src/lib/ia/reponseNotice.js',
  // Outil Documents (RAG) : consommés par les edges documents-ingestion et documents-rechercher via leurs copies
  // _shared/documents (sync-tournee-engine) et par scripts/documents/, jamais importés depuis src/.
  'src/lib/documents/decoupage.js',
  'src/lib/documents/ingestion.js',
  'src/lib/documents/reponseRecherche.js',
  'src/lib/documents/poidsCouche.js',
  // Assistant (bêta « explorer la base ») : consommés par l'edge assistant-base via leurs copies _shared/assistant
  // (sync-tournee-engine) et par scripts/assistant/ (carte de la base, banc), jamais importés depuis src/.
  'src/lib/assistant/carte.js',
  'src/lib/assistant/notesBase.js',
]);

const allFiles = walk(SRC);
const orphans = [];

for (const file of allFiles) {
  if (shouldIgnore(file)) continue;
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (ALLOW_ORPHAN.has(rel)) continue;
  if (!isReferenced(file, allFiles)) {
    const loc = readFileSync(file, 'utf8').split('\n').length;
    orphans.push({ file: rel, loc });
  }
}

if (orphans.length === 0) {
  console.log('✅ Aucun fichier orphelin détecté.');
  process.exit(0);
}

console.log(`⚠️  ${orphans.length} fichier(s) orphelin(s) détecté(s) :\n`);
let totalLoc = 0;
for (const { file, loc } of orphans.sort((a, b) => b.loc - a.loc)) {
  console.log(`  ${String(loc).padStart(5)} LOC  ${file}`);
  totalLoc += loc;
}
console.log(`\n  Total : ${totalLoc} LOC de code potentiellement mort.`);
console.log(`\n  ⚠️  Vérifier manuellement avant suppression (faux positifs possibles via aliasing).`);
process.exit(1);
