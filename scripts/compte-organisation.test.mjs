// Tests de la lecture de l'organisation du compte (src/lib/compteOrganisation.js).
// node --test scripts/compte-organisation.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueOrganisation, DELAIS_NOUVEL_ESSAI_MS } from '../src/lib/compteOrganisation.js';

const ORG = { id: 'org-1' };
const panne = new TypeError('Failed to fetch');

test('adhésion lue : organisation connue', () => {
  assert.equal(issueOrganisation({ profil: null, adhesion: { organization: ORG, error: null } }), 'connue');
});

test('adhésion en échec mais profil rangé dans une organisation : connue (repli)', () => {
  assert.equal(issueOrganisation({ profil: { org_id: 'org-1' }, adhesion: { organization: null, error: panne } }), 'connue');
});

test('profil ET adhésion en échec : inconnue, jamais « aucune »', () => {
  assert.equal(issueOrganisation({ profil: null, adhesion: { organization: null, error: panne } }), 'inconnue');
});

test('adhésion absente de la réponse : inconnue', () => {
  assert.equal(issueOrganisation({ profil: null, adhesion: null }), 'inconnue');
  assert.equal(issueOrganisation(), 'inconnue');
});

test('adhésion lue sans erreur et vide, profil sans organisation : aucune', () => {
  assert.equal(issueOrganisation({ profil: { org_id: null }, adhesion: { organization: null, error: null } }), 'aucune');
});

test('adhésion lue sans erreur et vide, profil illisible : aucune (la lecture de l’adhésion fait foi)', () => {
  assert.equal(issueOrganisation({ profil: null, adhesion: { organization: null, error: null } }), 'aucune');
});

test('les nouveaux essais restent courts (moins de 10 s au total)', () => {
  const total = DELAIS_NOUVEL_ESSAI_MS.reduce((a, b) => a + b, 0);
  assert.ok(DELAIS_NOUVEL_ESSAI_MS.length >= 2);
  assert.ok(total < 10_000);
});

test('identiteChange : seulement quand un autre utilisateur remplace celui à l\'écran', async () => {
  const { identiteChange } = await import('../src/lib/compteOrganisation.js');
  assert.equal(identiteChange('a', 'b'), true);
  assert.equal(identiteChange('a', 'a'), false, 'même utilisateur (retour d\'onglet, jeton renouvelé)');
  assert.equal(identiteChange(null, 'b'), false, 'première session');
  assert.equal(identiteChange('a', null), false, 'déconnexion : traitée ailleurs');
  assert.equal(identiteChange(undefined, undefined), false);
});

test('AuthContext recharge la page quand l\'utilisateur de la session change', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/contexts/AuthContext.jsx', import.meta.url), 'utf8');
  for (const evenement of ['SIGNED_IN', 'TOKEN_REFRESHED']) {
    const bloc = source.split(`case '${evenement}':`)[1]?.split('break;')[0] ?? '';
    assert.match(bloc, /changerDIdentite\(/, `${evenement} doit traiter le changement d'utilisateur`);
  }
});
