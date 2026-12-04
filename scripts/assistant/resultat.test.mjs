// Tests de la mise en forme du résultat (src/lib/assistant/resultat.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CELLULE_MAX, LIGNES_AFFICHEES, LIGNES_COMPTEES, formeAttendue, mettreEnForme, valeurAffichee } from '../../src/lib/assistant/resultat.js';

const lignes = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, nom: `L${i + 1}` }));

test('valeurs fixées par le cadrage', () => {
  assert.equal(LIGNES_AFFICHEES, 200);
  assert.equal(LIGNES_COMPTEES, 500);
});

test('mettreEnForme : résultat vide', () => {
  assert.deepEqual(mettreEnForme({ lignes: [], nombre: 0 }), { colonnes: [], lignes: [], total: 0, plus: false });
});

test('mettreEnForme : colonnes dans l’ordre de la première ligne', () => {
  const r = mettreEnForme({ lignes: [{ zebre: 1, abeille: 2, client_id: 'x' }], nombre: 1 });
  assert.deepEqual(r.colonnes, ['zebre', 'abeille', 'client_id']);
  assert.equal(r.total, 1);
  assert.equal(r.plus, false);
});

test('mettreEnForme : 201 lignes → 200 rendues, total 201', () => {
  const r = mettreEnForme({ lignes: lignes(201), nombre: 201 });
  assert.equal(r.lignes.length, 200);
  assert.equal(r.total, 201);
  assert.equal(r.plus, false);
});

test('mettreEnForme : 501 lignes → total 500, « plus »', () => {
  const r = mettreEnForme({ lignes: lignes(501), nombre: 501 });
  assert.equal(r.lignes.length, 200);
  assert.equal(r.total, 500);
  assert.equal(r.plus, true);
});

test('mettreEnForme : exactement 500 lignes, pas de « plus »', () => {
  const r = mettreEnForme({ lignes: lignes(500), nombre: 500 });
  assert.equal(r.total, 500);
  assert.equal(r.plus, false);
});

test('mettreEnForme : entrée qui n’a pas la forme attendue', () => {
  const vide = { colonnes: [], lignes: [], total: 0, plus: false };
  for (const e of ['x', null, undefined, 42, [], {}, { lignes: 'x', nombre: 3 }, { lignes: [1, 'a', null], nombre: 3 }]) {
    assert.deepEqual(mettreEnForme(e), vide, JSON.stringify(e));
  }
});

test('mettreEnForme : nombre absent ou faux → compte des lignes reçues', () => {
  assert.equal(mettreEnForme({ lignes: lignes(3) }).total, 3);
  assert.equal(mettreEnForme({ lignes: lignes(3), nombre: 'beaucoup' }).total, 3);
  assert.equal(mettreEnForme({ lignes: lignes(3), nombre: -1 }).total, 3);
});

test('valeurAffichee : vide, booléen, nombre, texte', () => {
  assert.equal(valeurAffichee(null), '—');
  assert.equal(valeurAffichee(undefined), '—');
  assert.equal(valeurAffichee(''), '—');
  assert.equal(valeurAffichee(true), 'oui');
  assert.equal(valeurAffichee(false), 'non');
  assert.equal(valeurAffichee(0), '0');
  assert.equal(valeurAffichee(1250.5), '1250,5');
  assert.equal(valeurAffichee('Albi'), 'Albi');
});

test('valeurAffichee : dates', () => {
  assert.equal(valeurAffichee('2026-11-12'), '12/11/2026');
  // un instant daté avec son fuseau est rendu à l'heure de Paris (la base les rend en UTC)
  assert.equal(valeurAffichee('2026-11-11T23:00:00+00:00'), '12/11/2026', 'minuit à Paris : la date seule');
  assert.equal(valeurAffichee('2026-11-12T00:00:00+00:00'), '12/11/2026 01:00');
  assert.equal(valeurAffichee('2026-11-12T14:30:00+00:00'), '12/11/2026 15:30');
  assert.equal(valeurAffichee('2026-07-01T12:00:00.123Z'), '01/07/2026 14:00', 'heure d’été');
  // sans fuseau : l'heure est déjà locale, rendue telle quelle
  assert.equal(valeurAffichee('2026-11-12 09:05:00'), '12/11/2026 09:05');
  assert.equal(valeurAffichee('2026-11-12T00:00:00'), '12/11/2026');
  assert.equal(valeurAffichee('2026-13-45'), '2026-13-45', 'pas une date : rendue telle quelle');
  assert.equal(valeurAffichee('CTR-2026-11-12'), 'CTR-2026-11-12');
});

test('valeurAffichee : objet et tableau en JSON tronqué', () => {
  assert.equal(valeurAffichee({ a: 1 }), '{"a":1}');
  assert.equal(valeurAffichee([1, 2]), '[1,2]');
  const long = valeurAffichee({ t: 'x'.repeat(300) });
  assert.ok(long.length <= 121 && long.endsWith('…'));
});

test('formeAttendue : ce que rend assistant_base_lire, rien d’autre', () => {
  assert.equal(formeAttendue({ lignes: [], nombre: 0 }), true);
  assert.equal(formeAttendue({ lignes: [{ a: 1 }], nombre: 1 }), true);
  assert.equal(formeAttendue(null), false);
  assert.equal(formeAttendue([]), false);
  assert.equal(formeAttendue({ lignes: null, nombre: 0 }), false, 'forme inattendue : jamais « Aucune ligne »');
  assert.equal(formeAttendue({ lignes: [1, 2] }), false);
  assert.equal(formeAttendue('texte'), false);
});

test('mettreEnForme : une cellule de texte très longue est coupée (HTML d’un mail, note)', () => {
  assert.equal(CELLULE_MAX, 2000);
  const r = mettreEnForme({ lignes: [{ a: 'x'.repeat(5000), b: 'court', c: 12, d: { k: 'y'.repeat(5000) } }], nombre: 1 });
  assert.equal(r.lignes[0].a.length, CELLULE_MAX + 1);
  assert.ok(r.lignes[0].a.endsWith('…'));
  assert.equal(r.lignes[0].b, 'court');
  assert.equal(r.lignes[0].c, 12);
  assert.equal(typeof r.lignes[0].d, 'string', 'un objet trop lourd est rendu en texte coupé');
  assert.ok(r.lignes[0].d.length <= CELLULE_MAX + 1);
});
