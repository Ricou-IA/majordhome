import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
