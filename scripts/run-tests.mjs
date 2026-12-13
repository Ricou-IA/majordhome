// scripts/run-tests.mjs — lance `node --test` sur une liste de fichiers lue dans un fichier texte.
// Usage : node scripts/run-tests.mjs scripts/tests-audit-quality.txt
// Pourquoi : la ligne de audit:quality dépassait 8191 caractères, la limite de cmd.exe sous Windows.
// Liste : un fichier par ligne, chemin depuis la racine du dépôt ; lignes vides et lignes « # … » ignorées ;
// un doublon est une erreur. Chaque fichier doit exister. Lancement sans shell, code de sortie transmis.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Entrées d'une liste de tests : une par ligne, espaces retirés, vides et commentaires ignorés ; doublon ⇒ exception. */
export function lireListe(texte) {
  const vus = new Set();
  const liste = [];
  for (const brute of String(texte).split(/\r?\n/)) {
    const ligne = brute.trim();
    if (!ligne || ligne.startsWith('#')) continue;
    if (vus.has(ligne)) throw new Error(`Fichier de test en double dans la liste : ${ligne}`);
    vus.add(ligne);
    liste.push(ligne);
  }
  return liste;
}

function principal(argv) {
  const fichierListe = argv[0];
  if (!fichierListe) {
    console.error('Usage : node scripts/run-tests.mjs <fichier-liste>');
    return 1;
  }
  if (!existsSync(fichierListe)) {
    console.error(`Liste introuvable : ${fichierListe}`);
    return 1;
  }
  let fichiers;
  try {
    fichiers = lireListe(readFileSync(fichierListe, 'utf8'));
  } catch (e) {
    console.error(e.message);
    return 1;
  }
  const absents = fichiers.filter((f) => !existsSync(f));
  if (absents.length) {
    for (const f of absents) console.error(`Fichier de test introuvable : ${f}`);
    return 1;
  }
  if (!fichiers.length) {
    console.error(`Aucun fichier de test dans ${fichierListe}`);
    return 1;
  }
  const r = spawnSync(process.execPath, ['--test', ...fichiers], { stdio: 'inherit' });
  if (r.error) {
    console.error(r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = principal(process.argv.slice(2));
}
