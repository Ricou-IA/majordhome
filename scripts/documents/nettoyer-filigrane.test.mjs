// Nettoyage d'un filigrane de téléchargement (en-tête répété en petite police) avant le dépôt d'un PDF.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ici = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(ici, 'nettoyer-filigrane.py');
const pyOk = spawnSync('python', ['-I', '-c', 'import fitz'], { encoding: 'utf8' }).status === 0;

const fabrique = `
import sys, fitz
d = fitz.open()
for i in range(5):
    p = d.new_page()
    if i > 0:
        p.insert_text((40, 12), 'Editions pour ABONNE le 28/11/2026 12:24', fontsize=8)
        p.insert_text((40, 24), 'Jean Dupont - jean.dupont@exemple.fr', fontsize=8)
    p.insert_text((40, 30), 'TITRE REPETE EN GRAND', fontsize=14)
    p.insert_text((40, 200), f'Corps de la page {i + 1} : le conduit debouche a 40 cm.', fontsize=11)
d.save(sys.argv[1])
`;

const texte = (pdf) => spawnSync('python', ['-I', '-c', 'import sys,fitz;sys.stdout.reconfigure(encoding="utf-8");print("\\n".join(p.get_text() for p in fitz.open(sys.argv[1])))', pdf], { encoding: 'utf8' }).stdout;

test('nettoyer-filigrane : retire l’en-tête répété en petite police, garde le corps et les titres', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filigrane-'));
  const entree = path.join(dir, 'a.pdf');
  const sortie = path.join(dir, 'b.pdf');
  assert.equal(spawnSync('python', ['-I', '-c', fabrique, entree]).status, 0);
  const r = spawnSync('python', ['-I', script, entree, sortie], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rapport = JSON.parse(r.stdout);
  assert.equal(rapport.pages, 5);
  assert.equal(rapport.lignes_retirees, 8);
  const t = texte(sortie);
  assert.doesNotMatch(t, /jean\.dupont@exemple\.fr/);
  assert.doesNotMatch(t, /Editions pour ABONNE/);
  assert.match(t, /TITRE REPETE EN GRAND/);
  for (let i = 1; i <= 5; i++) assert.match(t, new RegExp(`Corps de la page ${i}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nettoyer-filigrane : un PDF sans filigrane ressort sans ligne retirée', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filigrane-'));
  const entree = path.join(dir, 'a.pdf');
  const sortie = path.join(dir, 'b.pdf');
  const simple = 'import sys,fitz\nd=fitz.open()\nfor i in range(4):\n    p=d.new_page(); p.insert_text((40,200), f"Page {i+1}", fontsize=11)\nd.save(sys.argv[1])';
  assert.equal(spawnSync('python', ['-I', '-c', simple, entree]).status, 0);
  const r = spawnSync('python', ['-I', script, entree, sortie], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).lignes_retirees, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
