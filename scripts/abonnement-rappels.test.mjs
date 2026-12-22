import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerRappel } from '../supabase/functions/abonnement-rappels/textes.js';

const URL = 'https://app.test';

test('mois offert : date dans l’objet, lien vers la page Abonnement', () => {
  for (const type of ['essai_j7', 'essai_veille']) {
    const { subject, html } = composerRappel({ type, jour_vise: '2027-01-14', fermeture_le: null }, URL);
    assert.equal(subject, 'Votre mois offert se termine le 14 janvier');
    assert.ok(html.includes('https://app.test/settings/abonnement'));
    assert.ok(html.includes('vos données sont conservées'));
  }
});

test('paiement refusé : date de fermeture si elle est connue', () => {
  const r = { type: 'paiement_refuse', jour_vise: '2027-02-15', fermeture_le: '2027-03-01' };
  assert.match(composerRappel(r, URL).html, /ferme le 1er mars/);
  assert.doesNotMatch(composerRappel({ ...r, fermeture_le: null }, URL).html, /ferme le/);
});

test('type inconnu : rien n’est composé', () => {
  assert.throws(() => composerRappel({ type: 'autre', jour_vise: '2027-01-01' }, URL));
});
