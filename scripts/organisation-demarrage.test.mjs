import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { etapesDeDemarrage, demarrageTermine } from '../src/lib/organisation/demarrage.js';

const COMPLETE = {
  brand_name: 'Atelier du Chauffage', legal_name: 'ATELIER DU CHAUFFAGE', legal_form: 'SAS', capital: '6 000',
  siret: '100 288 224 00015', tva_intra: 'FR 75 100288224', rcs: '100 288 224 R.C.S. Albi', insurance: 'RC pro',
  address: '26 rue des Pyrénées', postal_code: '81600', city: 'Gaillac', phone: '05 63 33 23 14',
  logo_url: 'https://exemple.fr/logo.png', from_email: 'contact@exemple.fr',
  territoire_centers: { siege: { label: 'Siège', lat: 43.9, lng: 1.9 } },
  devis: { familles: [{ key: 'vmc', actif: true }, { key: 'autre', actif: true }] },
  modules: { entretiens: true }, // module payant, fermé sans drapeau : ouvert ici pour l'étape « Tarifs »
};
const ENTRETIENS = { modules: { entretiens: true } };
const RIEN = { types_equipement: false, tarifs: false, equipe: false, clients: false };
const TOUT = { types_equipement: true, tarifs: true, equipe: true, clients: true };
const fait = (s, faits = RIEN) => Object.fromEntries(etapesDeDemarrage(s, faits).map((e) => [e.cle, e.fait]));

test('une entreprise sans réglage n’a rien de fait', () => {
  for (const f of [null, {}]) {
    const r = fait(f);
    assert.ok(Object.keys(r).length >= 4);
    assert.ok(Object.values(r).every((v) => v === false));
  }
});

test('une étape cesse d’être à faire dès que son réglage est posé', () => {
  const r = fait(COMPLETE);
  assert.equal(r.logo, true);
  assert.equal(r.siege, true);
  assert.equal(r.coordonnees, true);
});

test('un siège sans position n’est pas un siège sur la carte', () => {
  assert.equal(fait({ ...COMPLETE, territoire_centers: { siege: { label: 'Siège', lat: null, lng: null } } }).siege, false);
});

test('l’adresse d’envoi n’est proposée qu’avec le module Communication', () => {
  const ouvert = etapesDeDemarrage({ ...COMPLETE, from_email: '', modules: { communication: true } });
  const ferme = etapesDeDemarrage({ ...COMPLETE, from_email: '', modules: { communication: false } });
  assert.equal(ouvert.find((e) => e.cle === 'expediteur')?.fait, false);
  assert.equal(ferme.find((e) => e.cle === 'expediteur'), undefined);
});

test('« Autre » seul ne compte pas comme une activité renseignée', () => {
  assert.equal(fait({ ...COMPLETE, devis: { familles: [{ key: 'autre', actif: true }] } }).activite, false);
  assert.equal(fait(COMPLETE).activite, true);
});

test('sans les faits de la base, leurs étapes sont inconnues et rien n’est dit terminé', () => {
  for (const faits of [undefined, null]) {
    const r = Object.fromEntries(etapesDeDemarrage(COMPLETE, faits).map((e) => [e.cle, e.fait]));
    for (const cle of ['equipements', 'tarifs', 'equipe', 'clients']) assert.equal(r[cle], null, cle);
    assert.equal(r.logo, true);
    assert.equal(demarrageTermine(etapesDeDemarrage(COMPLETE, faits)), false);
  }
});

test('chaque fait de la base coche sa seule étape', () => {
  const paires = { types_equipement: 'equipements', tarifs: 'tarifs', equipe: 'equipe', clients: 'clients' };
  for (const [cleFait, cleEtape] of Object.entries(paires)) {
    const r = fait(ENTRETIENS, { ...RIEN, [cleFait]: true });
    assert.deepEqual(Object.keys(r).filter((k) => r[k] === true), [cleEtape]);
  }
});

test('une valeur qui n’est pas un booléen est inconnue, jamais cochée', () => {
  const r = fait(ENTRETIENS, { types_equipement: 'true', tarifs: 1, equipe: null });
  for (const cle of ['equipements', 'tarifs', 'equipe', 'clients']) assert.equal(r[cle], null, cle);
});

test('terminé seulement quand tout est fait', () => {
  const s = { ...COMPLETE, modules: { communication: true, entretiens: true } };
  assert.equal(demarrageTermine(etapesDeDemarrage(s, TOUT)), true);
  assert.equal(demarrageTermine(etapesDeDemarrage(s, { ...TOUT, clients: false })), false);
  assert.equal(demarrageTermine(etapesDeDemarrage({ ...s, logo_url: '' }, TOUT)), false);
  assert.equal(demarrageTermine([]), false);
});

test('une étape dont l’écran est dans un module fermé n’est pas proposée', () => {
  const cles = (s) => etapesDeDemarrage(s, RIEN).map((e) => e.cle);
  assert.ok(!cles({ modules: { entretiens: false } }).includes('tarifs'));
  assert.ok(!cles({ modules: { crm: false } }).includes('clients'));
  // Entreprise neuve : aucune clé modules, les défauts du catalogue s'appliquent.
  const neuve = cles({ statut_commercial: 'essai', essai_depuis: '2026-12-13' });
  assert.deepEqual(neuve, ['identite', 'coordonnees', 'logo', 'activite', 'equipements', 'siege', 'equipe', 'clients']);
});

test('chaque étape mène à un écran qui existe', () => {
  const routes = readFileSync(new URL('../src/apps/artisan/routes.jsx', import.meta.url), 'utf8');
  const etapes = etapesDeDemarrage({ modules: { communication: true, entretiens: true } }, RIEN);
  const vers = Object.fromEntries(etapes.map((e) => [e.cle, e.vers]));
  assert.equal(vers.equipements, '/settings/activite');
  assert.equal(vers.tarifs, '/settings/pricing');
  assert.equal(vers.equipe, '/settings/team');
  assert.equal(vers.clients, '/clients/import');
  for (const e of etapes) {
    const chemin = e.vers.split('?')[0].replace(/^\//, '');
    assert.ok(routes.includes(`path: '${chemin}'`), `${e.cle} → ${e.vers}`);
    assert.ok(e.titre && e.detail, e.cle);
  }
});

test('une étape courte s’ouvre dans une fenêtre, une grande reste une page', () => {
  const etapes = etapesDeDemarrage({ modules: { communication: true, entretiens: true } }, RIEN);
  const fenetre = Object.fromEntries(etapes.map((e) => [e.cle, e.fenetre]));
  assert.deepEqual(fenetre, {
    identite: 'identite', coordonnees: 'coordonnees', logo: 'logo', activite: 'metiers', equipements: 'metiers',
    tarifs: null, siege: 'siege', equipe: null, clients: null, expediteur: null,
  });
  // Toute étape garde son écran : la fenêtre ne remplace pas l'adresse.
  assert.ok(etapes.every((e) => typeof e.vers === 'string' && e.vers.startsWith('/')));
});

test('le nom commercial seul (posé à l’inscription) ne fait pas l’identité', () => {
  assert.equal(fait({ brand_name: 'Atelier Martin' }).identite, false);
  assert.equal(fait({ brand_name: 'Atelier Martin', legal_name: 'ATELIER MARTIN', siret: '100 288 224 00015' }).identite, false);
  assert.equal(fait({ brand_name: 'Atelier Martin', legal_name: 'ATELIER MARTIN', siret: '100 288 224 00015', legal_form: 'SAS' }).identite, true);
});
