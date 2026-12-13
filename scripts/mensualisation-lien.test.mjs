// node --test scripts/mensualisation-lien.test.mjs : l'état du bouton « Copier le lien d'adhésion » (fiche du contrat).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copierLien, etatLienAdhesion } from '../src/lib/mensualisationLien.js';

const contrat = { status: 'active', amount: 213 };
const base = { contrat, clientEmail: 'client@example.fr', mensualisation: null, echeances: [] };
const echeances = (etats) => etats.map((etat, i) => ({ rang: i + 1, etat }));

test('contrat actif, avec montant et e-mail, sans mensualisation : ouvert', () => {
  assert.deepEqual(etatLienAdhesion(base), { ouvert: true });
});

test('contrat non actif : fermé avec sa raison', () => {
  const r = etatLienAdhesion({ ...base, contrat: { status: 'cancelled', amount: 213 } });
  assert.equal(r.ouvert, false);
  assert.match(r.raison, /pas en cours/);
});

test('sans montant (0, vide, absent) : fermé', () => {
  for (const amount of [0, '0', '', null, undefined]) {
    const r = etatLienAdhesion({ ...base, contrat: { status: 'active', amount } });
    assert.equal(r.ouvert, false, `amount=${amount}`);
    assert.match(r.raison, /montant/);
  }
});

test('sans e-mail client (vide ou espaces) : fermé', () => {
  for (const clientEmail of [null, undefined, '', '   ']) {
    const r = etatLienAdhesion({ ...base, clientEmail });
    assert.equal(r.ouvert, false);
    assert.match(r.raison, /e-mail/);
  }
});

test('déjà mensualisé (active) : fermé, état en une ligne', () => {
  const r = etatLienAdhesion({
    ...base,
    mensualisation: { etat: 'active', nb_echeances: 12 },
    echeances: echeances(['confirmee', 'versee', 'reglee_hors_prelevement', 'prevue', 'soumise', 'echouee', 'prevue', 'prevue', 'prevue', 'prevue', 'prevue', 'prevue']),
  });
  assert.equal(r.ouvert, false);
  assert.equal(r.resume, 'Mensualisé, 3 échéances sur 12 prélevées');
  assert.ok(r.raison);
});

test('une seule échéance prélevée : singulier', () => {
  const r = etatLienAdhesion({
    ...base,
    mensualisation: { etat: 'active', nb_echeances: 12 },
    echeances: echeances(['confirmee', 'prevue']),
  });
  assert.equal(r.resume, 'Mensualisé, 1 échéance sur 12 prélevée');
});

test('aucune échéance prélevée : zéro, singulier', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'active', nb_echeances: 6 }, echeances: echeances(['prevue']) });
  assert.equal(r.resume, 'Mensualisé, 0 échéance sur 6 prélevée');
});

test('nb_echeances absent : on compte les échéances lues', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'active' }, echeances: echeances(['versee', 'prevue', 'prevue']) });
  assert.equal(r.resume, 'Mensualisé, 1 échéance sur 3 prélevée');
});

test('en défaut : fermé, le résumé le dit', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'en_defaut', nb_echeances: 12 }, echeances: echeances(['confirmee']) });
  assert.equal(r.ouvert, false);
  assert.match(r.resume, /^Mensualisé, 1 échéance sur 12 prélevée/);
  assert.match(r.resume, /incident/);
});

test('terminée : fermé, affichée', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'terminee', nb_echeances: 2 }, echeances: echeances(['versee', 'confirmee']) });
  assert.equal(r.ouvert, false);
  assert.equal(r.resume, 'Mensualisé, 2 échéances sur 2 prélevées');
});

test('mandat en attente : le bouton reste ouvert pour renvoyer le lien', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'en_attente_mandat', nb_echeances: 12 }, echeances: [] });
  assert.equal(r.ouvert, true);
  assert.equal(r.resume, 'Mandat en attente de signature');
});

test('mandat en attente mais contrat sans e-mail : fermé avec sa raison, résumé conservé', () => {
  const r = etatLienAdhesion({ ...base, clientEmail: '', mensualisation: { etat: 'en_attente_mandat' } });
  assert.equal(r.ouvert, false);
  assert.match(r.raison, /e-mail/);
  assert.equal(r.resume, 'Mandat en attente de signature');
});

test('mensualisation abandonnée : ne bloque pas, le lien peut être redonné', () => {
  assert.deepEqual(etatLienAdhesion({ ...base, mensualisation: { etat: 'abandonnee' }, echeances: [] }), { ouvert: true });
});

test('mensualisation résiliée cette année : fermé, comme l\'edge (pas de ré-adhésion en tranche 1)', () => {
  const r = etatLienAdhesion({ ...base, mensualisation: { etat: 'resiliee', nb_echeances: 12 }, echeances: [] });
  assert.equal(r.ouvert, false);
  assert.equal(r.raison, 'Mensualisation résiliée cette année : pas de nouveau lien (ré-adhésion prévue en tranche 2)');
});

test('incident (échéancier non programmé chez GoCardless) : avertissement à la place de l\'état habituel', () => {
  for (const etat of ['active', 'en_defaut', 'en_attente_mandat']) {
    const r = etatLienAdhesion({
      ...base, mensualisation: { etat, nb_echeances: 12, incident_code: 'echeancier_refuse' }, echeances: echeances(['prevue']),
    });
    assert.equal(r.resume, 'Prélèvements non programmés chez GoCardless (echeancier_refuse) — à reprendre', etat);
    assert.equal(r.alerte, true, etat);
  }
  const actif = etatLienAdhesion({ ...base, mensualisation: { etat: 'active', incident_code: 'date_depassee' }, echeances: [] });
  assert.equal(actif.ouvert, false);
  // Sans incident : pas d'alerte.
  assert.equal(etatLienAdhesion({ ...base, mensualisation: { etat: 'active', incident_code: null }, echeances: [] }).alerte, undefined);
});

test('copierLien : presse-papiers absent ou refusé ⇒ le lien est rendu pour être montré, jamais perdu', async () => {
  const url = 'https://app.exemple/mensualisation/mens.x';
  const ecrits = [];
  assert.deepEqual(await copierLien(url, { writeText: async (t) => { ecrits.push(t); } }), { copie: true });
  assert.deepEqual(ecrits, [url]);
  assert.deepEqual(await copierLien(url, { writeText: async () => { throw new Error('NotAllowedError'); } }), { copie: false, url });
  assert.deepEqual(await copierLien(url, undefined), { copie: false, url });
  assert.deepEqual(await copierLien(url, {}), { copie: false, url });
});

test('entrées absentes : pas de plantage, fermé', () => {
  const r = etatLienAdhesion({});
  assert.equal(r.ouvert, false);
  assert.ok(r.raison);
});
