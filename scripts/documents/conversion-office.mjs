// scripts/documents/conversion-office.mjs — conversion d'un fichier Office en PDF pour depot-editeur.mjs.
// Chaque conversion écrit dans un sous-dossier UNIQUE (mkdtemp) : deux fichiers de même nom de base (« Notice.docx »
// dans deux dossiers du Drive) ne peuvent jamais se partager un PDF, et un PDF resté d'une conversion précédente n'est
// jamais repris pour un fichier dont la conversion a échoué. Le PDF n'est rendu que s'il est produit DANS ce dossier.
// Testé par scripts/documents/depot-editeur.test.mjs (exécuteur factice : `soffice` n'est pas requis).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** Exécuteur réel : LibreOffice sans écran, 3 minutes au plus. */
export function executerSoffice(source, dossierSortie) {
  execFileSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', dossierSortie, source], { stdio: 'ignore', timeout: 180000 });
}

/**
 * Convertit `source` en PDF dans un sous-dossier neuf de `racineTmp`.
 * @param {string} source chemin du fichier Office
 * @param {string} racineTmp dossier temporaire de la session de dépôt
 * @param {(source: string, dossierSortie: string) => void} [executer]
 * @returns {string|null} chemin du PDF produit, null si la conversion échoue ou ne produit rien dans son dossier
 */
export function convertirEnPdf(source, racineTmp, executer = executerSoffice) {
  let dossier;
  try {
    dossier = fs.mkdtempSync(path.join(racineTmp, 'conv-'));
    executer(source, dossier);
    const sortie = path.join(dossier, `${path.basename(source, path.extname(source))}.pdf`);
    return fs.existsSync(sortie) && fs.statSync(sortie).isFile() ? sortie : null;
  } catch {
    return null;
  }
}
