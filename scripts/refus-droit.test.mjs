// Tests du module pur src/lib/refusDroit.js, et du lien avec les codes levés par la migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estRefusDeDroit, messageRefusDroit } from '../src/lib/refusDroit.js';

test('un refus de droit se dit en clair, une panne garde le message de l’écran', () => {
  assert.equal(messageRefusDroit({ message: 'droit_lead_modifier' }, 'Erreur'), 'Vos droits ne permettent pas de modifier ce lead.');
  assert.equal(messageRefusDroit({ message: 'Failed to fetch' }, 'Erreur'), 'Erreur');
  assert.equal(messageRefusDroit(null, 'Erreur'), 'Erreur');
  assert.equal(estRefusDeDroit({ message: 'droit_chantier_modifier' }), true);
  assert.equal(estRefusDeDroit(undefined), false);
});

test('chaque code levé par la base a sa phrase', () => {
  const sql = ['20270108_1_droits_portee.sql', '20270108_2_droits_gardes_ecriture.sql']
    .map((f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8')).join('\n');
  const codes = [...new Set([...sql.matchAll(/RAISE EXCEPTION '(droit_[a-z_]+)'/g)].map((m) => m[1]))].filter((c) => c !== 'droit_inconnu');
  assert.ok(codes.length >= 6);
  for (const code of codes) assert.equal(estRefusDeDroit({ message: code }), true, code);
});
