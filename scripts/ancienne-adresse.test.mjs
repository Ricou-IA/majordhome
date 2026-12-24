// Tests de la sortie de l'ancienne adresse (src/lib/ancienneAdresse.js, vercel.json).
// node --test scripts/ancienne-adresse.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adresseAJour } from '../src/lib/ancienneAdresse.js';

const page = (url) => { const { hostname, pathname, search, hash } = new URL(url); return { hostname, pathname, search, hash }; };

test("ancienne adresse : même page sur app.arpet.ai, chemin, paramètres et ancre gardés", () => {
  assert.equal(adresseAJour(page('https://majordhome.vercel.app/')), 'https://app.arpet.ai/');
  assert.equal(adresseAJour(page('https://majordhome.vercel.app/clients/12?onglet=devis#bas')),
    'https://app.arpet.ai/clients/12?onglet=devis#bas');
});

test('partout ailleurs : on ne bouge pas', () => {
  for (const url of ['https://app.arpet.ai/', 'http://localhost:5173/', 'https://majordhome-git-main-x.vercel.app/']) {
    assert.equal(adresseAJour(page(url)), null, url);
  }
});

test("vercel.json : sur l'ancienne adresse, la page est renvoyée mais les fichiers de l'application sont servis", () => {
  const { redirects } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(redirects.length, 2);
  for (const r of redirects) {
    // Un navigateur refuse un service worker servi par une redirection : le poste resterait sur son ancienne version.
    assert.equal(r.missing.length, 1);
    assert.equal(r.missing[0].type, 'header');
    assert.equal(r.missing[0].key, 'sec-fetch-dest');
    const servis = r.missing[0].value.inc;
    for (const d of ['serviceworker', 'script', 'empty', 'style', 'font', 'image']) assert.ok(servis.includes(d), d);
    assert.ok(!servis.includes('document'));
  }
});
