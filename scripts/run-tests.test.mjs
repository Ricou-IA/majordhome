// node --test scripts/run-tests.test.mjs — lanceur de tests de audit:quality (liste dans scripts/tests-audit-quality.txt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { lireListe } from './run-tests.mjs';

test('lireListe : une entrée par ligne, commentaires et vides ignorés', () => {
  assert.deepEqual(lireListe('# tests\nscripts/a.test.mjs\n\n  scripts/b.test.mjs  \r\n'), ['scripts/a.test.mjs', 'scripts/b.test.mjs']);
  assert.throws(() => lireListe('scripts/a.test.mjs\nscripts/a.test.mjs\n'), /scripts\/a\.test\.mjs/);
});

test('la liste de audit:quality : chaque fichier existe, la commande tient sous 8191 caractères', () => {
  const liste = lireListe(readFileSync(new URL('./tests-audit-quality.txt', import.meta.url), 'utf8'));
  assert.ok(liste.length >= 222);
  for (const f of liste) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.scripts['audit:quality'].length < 1000);
  assert.ok(pkg.scripts['audit:quality'].includes('node scripts/run-tests.mjs scripts/tests-audit-quality.txt'));
});
