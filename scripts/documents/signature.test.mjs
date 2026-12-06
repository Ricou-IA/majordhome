// scripts/documents/signature.test.mjs — signature du texte d'un document (src/lib/documents/signature.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNATURE, texteNormalise, signatureTexte } from '../../src/lib/documents/signature.js';

const phrase = 'Le poêle à granulés doit être ramoné chaque année par un professionnel qualifié. ';
const pages = (casse = (s) => s, sep = ' ') => [
  { page: 1, texte: casse(phrase.repeat(4)).replaceAll(' ', sep) },
  { page: 2, texte: casse(phrase.repeat(4)).replaceAll(' ', sep) + ' fin' },
];

test('réglages : 500 caractères minimum, préfixe sha256:', () => {
  assert.deepEqual({ ...SIGNATURE }, { minCaracteres: 500, prefixe: 'sha256:' });
});

test('même texte, casse et espaces différents ⇒ même signature', async () => {
  const a = await signatureTexte(pages());
  const b = await signatureTexte(pages((s) => s.toUpperCase(), '  \u00a0\u202f '));
  assert.equal(a, b);
});

test("ordre des pages indifférent à l'entrée", async () => {
  const p = pages();
  assert.equal(await signatureTexte(p), await signatureTexte([...p].reverse()));
});

test('texte sous 500 caractères ⇒ null', async () => {
  assert.equal(await signatureTexte([{ page: 1, texte: 'court' }]), null);
});

test('une page de plus ⇒ signature différente', async () => {
  const p = pages();
  assert.notEqual(await signatureTexte(p), await signatureTexte([...p, { page: 3, texte: 'une page en plus' }]));
});

test('forme : sha256: + 64 hexadécimaux', async () => {
  assert.match(await signatureTexte(pages()), /^sha256:[0-9a-f]{64}$/);
});

test('texteNormalise : minuscules, contrôles retirés, espaces réduites, pages jointes par \n', () => {
  assert.equal(texteNormalise([{ page: 2, texte: 'B\u0000 \u00a0 b' }, { page: 1, texte: '  A\tA ' }]), 'a a\nb b');
});

test('un caractère de contrôle entre deux espaces ne laisse pas de double espace', () => {
  assert.equal(texteNormalise([{ page: 1, texte: 'a \u0000 b' }]), texteNormalise([{ page: 1, texte: 'a b' }]));
});

test('NFD et NFC : même texte normalisé', () => {
  assert.equal(texteNormalise([{ page: 1, texte: 'e\u0301' }]), texteNormalise([{ page: 1, texte: '\u00e9' }]));
});
