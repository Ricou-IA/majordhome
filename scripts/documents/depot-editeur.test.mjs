import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { convertirEnPdf } from './conversion-office.mjs';
import { retenir, lireInventaire, recapitulatif } from '../../src/lib/documents/depotEditeur.js';

const PDF = 'application/pdf';

test('retenir : vue éclatée PDF gardée', () => {
  assert.deepEqual(retenir({ chemin: 'VUES ECLATEES/EVIA/VUE ECLATEE EVIA.pdf', mimeType: PDF }), { garde: true, conversion: false, raison: 'pdf' });
});
test('retenir : micrologiciel écarté', () => {
  const r = retenir({ chemin: 'SAV/_FIRMWARES/LX/x.bin', mimeType: 'application/octet-stream' });
  assert.equal(r.garde, false); assert.equal(r.raison, 'micrologiciel');
});
test('retenir : formulaire distributeur écarté', () => {
  const r = retenir({ chemin: 'CIRCULAIRES/RETOUR PIECES SAV/FORMULAIRE SAV EDILKAMIN.pdf', mimeType: PDF });
  assert.equal(r.garde, false); assert.equal(r.raison, 'formulaire_distributeur');
});
test('retenir : pptx gardé avec conversion', () => {
  const r = retenir({ chemin: 'SAV/NOTICES SIMPLIFIEES ENTRETIEN/NOTICE LOGO 2023.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  assert.deepEqual(r, { garde: true, conversion: true, raison: 'office_a_convertir' });
});
test('retenir : tableur écarté, photo écartée, dossier non retenu écarté', () => {
  assert.equal(retenir({ chemin: 'SAV/LISTE PIECES DETACHEES/liste.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }).raison, 'tableur');
  assert.equal(retenir({ chemin: 'PHOTOS HD/STUFE/a.jpg', mimeType: 'image/jpeg' }).raison, 'photo');
  assert.equal(retenir({ chemin: 'FORMATIONS EDILKAMIN/FORMATION 2025/x.pdf', mimeType: PDF }).raison, 'formation');
  assert.equal(retenir({ chemin: 'FLAMME VERTE/x.pdf', mimeType: PDF }).raison, 'dossier_non_retenu');
  assert.equal(retenir({ chemin: 'NOTICES/video.mp4', mimeType: 'video/mp4' }).raison, 'video');
});

test('inventaire complet : nombre de fichiers gardés figé', () => {
  const lignes = lireInventaire(fs.readFileSync('docs/references-documentaires/drive-edilkamin-inventaire.csv', 'utf8'));
  const gardes = lignes.map((l) => retenir({ chemin: l.chemin, mimeType: l.mimeType })).filter((r) => r.garde);
  const pdf = gardes.filter((r) => !r.conversion).length;
  const conv = gardes.length - pdf;
  assert.equal(lignes.length, 3451);
  assert.equal(conv, 53);
  assert.equal(pdf, 508);
});

test('lireInventaire : guillemets et séparateur', () => {
  const r = lireInventaire('chemin;nom\n"a;b/c.pdf";"d ""e"""\n');
  assert.deepEqual(r, [{ chemin: 'a;b/c.pdf', nom: 'd "e"' }]);
});

test('recapitulatif : invariant', () => {
  const ok = recapitulatif({ lus: 10, deposes: 4, dejaPresents: 1, ecartes: { photo: 3, tableur: 1 }, echecs: 1 });
  assert.equal(ok.invariant, true); assert.equal(ok.ecartes_total, 4);
  assert.equal(recapitulatif({ lus: 10, deposes: 4, dejaPresents: 0, ecartes: {}, echecs: 0 }).invariant, false);
});

test('conversion : deux fichiers de même nom de base ne partagent jamais un PDF, un échec ne reprend rien', () => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-test-'));
  try {
    const a = path.join(racine, 'A', 'Notice.docx');
    const b = path.join(racine, 'B', 'Notice.docx');
    for (const f of [a, b]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, f); }
    const dossiers = [];
    // exécuteur factice : écrit « Notice.pdf » dans le dossier demandé, avec le contenu de la source
    const ecrit = (source, dossier) => { dossiers.push(dossier); fs.writeFileSync(path.join(dossier, 'Notice.pdf'), `pdf de ${source}`); };
    const pa = convertirEnPdf(a, racine, ecrit);
    const pb = convertirEnPdf(b, racine, ecrit);
    assert.ok(pa && pb);
    assert.notEqual(pa, pb);
    assert.notEqual(dossiers[0], dossiers[1]);
    assert.equal(fs.readFileSync(pa, 'utf8'), `pdf de ${a}`);
    assert.equal(fs.readFileSync(pb, 'utf8'), `pdf de ${b}`);
    // un second « Notice.docx » dont la conversion ne produit rien n'hérite pas du PDF précédent
    assert.equal(convertirEnPdf(b, racine, () => {}), null);
    // une conversion qui échoue (soffice absent, délai) rend null
    assert.equal(convertirEnPdf(a, racine, () => { throw new Error('soffice absent'); }), null);
  } finally {
    fs.rmSync(racine, { recursive: true, force: true });
  }
});

// Profil « bibliothèque » (Batipedia…) : tout PDF du dossier, sans marque, type `autre`.
import { profilDepot, retenirBibliotheque, inventaireDepuisListe } from '../../src/lib/documents/depotEditeur.js';

test('retenirBibliotheque : tout PDF gardé, quel que soit le dossier', () => {
  assert.deepEqual(retenirBibliotheque({ chemin: 'Normes/JYG-2 - NF EN 1443.pdf' }), { garde: true, conversion: false, raison: 'pdf' });
  assert.deepEqual(retenirBibliotheque({ chemin: 'ATEC-DTA 14.2/UJCR-1 - ATec.PDF' }), { garde: true, conversion: false, raison: 'pdf' });
});

test('retenirBibliotheque : raccourcis Google et autres types écartés', () => {
  assert.equal(retenirBibliotheque({ chemin: 'LISEZMOI.gdoc' }).raison, 'type_non_retenu');
  assert.equal(retenirBibliotheque({ chemin: 'Inventaire.gsheet' }).raison, 'type_non_retenu');
  assert.equal(retenirBibliotheque({ chemin: 'Guides/x.docx' }).garde, false);
});

test('profilDepot : edilkamin garde son comportement, bibliotheque sans marque en type autre', () => {
  const e = profilDepot('edilkamin');
  assert.equal(e.retenir, retenir);
  assert.equal(e.marque, 'edilkamin');
  assert.equal(e.type, null);
  assert.equal(e.nettoyer, false);
  const b = profilDepot('bibliotheque', { source: 'batipedia' });
  assert.equal(b.retenir, retenirBibliotheque);
  assert.equal(b.marque, null);
  assert.equal(b.type, 'autre');
  assert.equal(b.source, 'batipedia');
  assert.equal(b.nettoyer, true);
  assert.equal(b.nature, true);
  assert.throws(() => profilDepot('inconnu'), /profil_inconnu/);
});

test('inventaireDepuisListe : chemins relatifs « / » et triés', () => {
  const inv = inventaireDepuisListe(['Normes\\b.pdf','Guides/a.pdf', 'LISEZMOI.gdoc']);
  assert.deepEqual(inv.map((l) => l.chemin), ['Guides/a.pdf', 'LISEZMOI.gdoc', 'Normes/b.pdf']);
  assert.equal(inv[0].mimeType, 'application/pdf');
  assert.equal(inv[1].mimeType, '');
});

test('pagesAvecFiligrane : ligne apprise ou e-mail restant, blancs ignorés', async () => {
  const { pagesAvecFiligrane } = await import('../../src/lib/documents/depotEditeur.js');
  const lignes = ['Jean Dupont - jean.dupont@exemple.fr', 'Editions pour ABONNE le 28/11/2026 12:24'];
  assert.deepEqual(pagesAvecFiligrane(['corps propre', 'fin d\'abaque Jean Dupont -  jean.dupont@exemple.fr', 'x jean.dupont@exemple.fr', 'EditionspourABONNE le 28/11/2026 12:24'], lignes), [2, 3, 4]);
  assert.deepEqual(pagesAvecFiligrane(['contact@cstb.fr', 'Jean Dupont seul'], lignes), []);
  assert.deepEqual(pagesAvecFiligrane(['n\'importe quoi'], []), []);
});
