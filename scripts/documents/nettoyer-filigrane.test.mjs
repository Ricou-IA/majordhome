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

// Pages 2 à 5 : filigrane dans le bandeau. Page 4 : la ligne de l'abonné est AUSSI écrite au milieu d'une page
// d'abaque, collée à la fin d'une autre ligne (même ligne de base) : c'est le cas qu'il fallait attraper (R801).
const fabrique = `
import sys, fitz
d = fitz.open()
for i in range(5):
    p = d.new_page()
    if i > 0:
        p.insert_text((40, 12), 'Editions pour ABONNE le 28/11/2026 12:24', fontsize=8)
        p.insert_text((40, 24), 'Jean Dupont - jean.dupont@exemple.fr', fontsize=8)
    p.insert_text((40, 60), 'TITRE REPETE EN GRAND', fontsize=14)
    p.insert_text((40, 200), f'Corps de la page {i + 1} : le conduit debouche a 40 cm.', fontsize=11)
    if i == 3:
        p.insert_text((40, 500), 'P mini DN 150', fontsize=9)
        p.insert_text((110, 500), 'Jean Dupont - jean.dupont@exemple.fr', fontsize=8)
d.save(sys.argv[1])
`;

// Texte du flux de chaque page, sans aucun blanc (comme le contrôle du script), pages séparées par « | ».
const texte = (pdf) => spawnSync('python', ['-I', '-c', 'import sys,fitz;sys.stdout.reconfigure(encoding="utf-8");print("|".join("".join(chr(c[0]) for s in p.get_texttrace() for c in s["chars"] if not chr(c[0]).isspace()) for p in fitz.open(sys.argv[1])))', pdf], { encoding: 'utf8' }).stdout;

const dossier = () => fs.mkdtempSync(path.join(os.tmpdir(), 'filigrane-'));

test('nettoyer-filigrane : biffe le filigrane partout (bandeau et ligne collée ailleurs), garde corps et titres', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = dossier();
  const [entree, sortie, lignes] = ['a.pdf', 'b.pdf', 'l.json'].map((n) => path.join(dir, n));
  assert.equal(spawnSync('python', ['-I', '-c', fabrique, entree]).status, 0);
  const r = spawnSync('python', ['-I', script, entree, sortie, '--lignes', lignes], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rapport = JSON.parse(r.stdout);
  assert.equal(rapport.pages, 5);
  assert.equal(rapport.lignes_apprises, 2);
  assert.equal(rapport.occurrences, 9); // 4 pages × 2 lignes + la ligne collée de la page 4
  assert.equal(rapport.residus, 0);
  assert.equal(rapport.pages_corps_touche, 0);
  // Les lignes apprises ne sortent jamais sur la sortie standard, seulement dans le fichier demandé.
  assert.doesNotMatch(r.stdout, /exemple\.fr|Dupont|ABONNE/);
  assert.equal(JSON.parse(fs.readFileSync(lignes, 'utf8')).length, 2);
  const t = texte(sortie);
  assert.doesNotMatch(t, /jean\.dupont@exemple\.fr/);
  assert.doesNotMatch(t, /EditionspourABONNE/);
  assert.match(t, /TITREREPETEENGRAND/);
  assert.match(t, /PminiDN150/);
  for (let i = 1; i <= 5; i++) assert.match(t, new RegExp(`Corpsdelapage${i}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nettoyer-filigrane --verifier : échoue (code 3) sur un PDF qui porte encore le filigrane, passe sur le nettoyé', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = dossier();
  const [entree, sortie, lignes] = ['a.pdf', 'b.pdf', 'l.json'].map((n) => path.join(dir, n));
  assert.equal(spawnSync('python', ['-I', '-c', fabrique, entree]).status, 0);
  assert.equal(spawnSync('python', ['-I', script, entree, sortie, '--lignes', lignes]).status, 0);
  const avant = spawnSync('python', ['-I', script, '--verifier', entree, '--lignes-de', lignes], { encoding: 'utf8' });
  assert.equal(avant.status, 3);
  assert.equal(JSON.parse(avant.stdout).residus, 9);
  assert.equal(spawnSync('python', ['-I', script, '--verifier', sortie, '--lignes-de', lignes]).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nettoyer-filigrane --lignes-de : reprend un PDF déjà nettoyé dont il ne reste qu’une occurrence isolée', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = dossier();
  const [entree, propre, lignes, repris] = ['a.pdf', 'b.pdf', 'l.json', 'c.pdf'].map((n) => path.join(dir, n));
  // Un seul reste, hors bandeau : rien à apprendre, il faut fournir les lignes.
  const isole = 'import sys,fitz\nd=fitz.open()\nfor i in range(4):\n    p=d.new_page(); p.insert_text((40,200), f"Page {i+1}", fontsize=11)\nd[2].insert_text((40,600), "Jean Dupont - jean.dupont@exemple.fr", fontsize=8)\nd.save(sys.argv[1])';
  assert.equal(spawnSync('python', ['-I', '-c', isole, entree]).status, 0);
  fs.writeFileSync(lignes, JSON.stringify(['Jean Dupont - jean.dupont@exemple.fr']));
  const seul = JSON.parse(spawnSync('python', ['-I', script, entree, propre], { encoding: 'utf8' }).stdout);
  assert.equal(seul.lignes_apprises, 0);
  const r = spawnSync('python', ['-I', script, entree, repris, '--lignes-de', lignes], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).occurrences, 1);
  assert.doesNotMatch(texte(repris), /jean\.dupont@exemple\.fr/);
  assert.match(texte(repris), /Page3/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nettoyer-filigrane : un PDF sans filigrane ressort sans rien biffer', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = dossier();
  const [entree, sortie] = ['a.pdf', 'b.pdf'].map((n) => path.join(dir, n));
  const simple = 'import sys,fitz\nd=fitz.open()\nfor i in range(4):\n    p=d.new_page(); p.insert_text((40,200), f"Page {i+1}", fontsize=11)\nd.save(sys.argv[1])';
  assert.equal(spawnSync('python', ['-I', '-c', simple, entree]).status, 0);
  const r = spawnSync('python', ['-I', script, entree, sortie], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { pages: 4, lignes_apprises: 0, caracteres_biffes: 0, occurrences: 0, residus: 0, pages_corps_touche: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nettoyer-filigrane : refuse (code 4) quand la biffure emporterait un gros titre qui chevauche le bandeau', { skip: !pyOk && 'PyMuPDF absent' }, () => {
  const dir = dossier();
  const [entree, sortie] = ['a.pdf', 'b.pdf'].map((n) => path.join(dir, n));
  const chevauche = fabrique.replace("p.insert_text((40, 60), 'TITRE", "p.insert_text((40, 30), 'TITRE");
  assert.equal(spawnSync('python', ['-I', '-c', chevauche, entree]).status, 0);
  const r = spawnSync('python', ['-I', script, entree, sortie], { encoding: 'utf8' });
  assert.equal(r.status, 4);
  assert.equal(JSON.parse(r.stdout).residus, 0);
  assert.ok(JSON.parse(r.stdout).pages_corps_touche > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
