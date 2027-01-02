// scripts/pennylane-proxy-edge.test.mjs — qui peut demander quoi à Pennylane par le relais
// node --test scripts/pennylane-proxy-edge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adresseDirecte, demandePermise, devisDeLaListe, devisVise, droitsUtiles, lectureDeDevis, listeReduite } from '../supabase/functions/pennylane-proxy/regles.js';
import { REGISTRY } from '../src/lib/permissionsRegistry.js';

const ROUTES = [['GET', '/customers?limit=10'], ['POST', '/customers'], ['GET', '/customer_invoices?filter=x'], ['POST', '/customer_invoices'],
  ['GET', '/quotes?limit=100'], ['GET', '/quotes/12'], ['POST', '/quotes'], ['PUT', '/quotes/12'], ['GET', '/ledger_accounts?limit=100'], ['GET', '/ledger_accounts/5']];

test('chaque route du relais cite des droits qui existent', () => {
  for (const [m, p] of ROUTES) {
    for (const d of droitsUtiles(m, p)) {
      const [ressource, action] = d.split('.');
      assert.ok(REGISTRY[ressource]?.actions[action], `${m} ${p} : ${d}`);
    }
  }
});

test('sans aucun droit, seul le plan comptable répond ; la liste des devis est triée à part', () => {
  const passent = ROUTES.filter(([m, p]) => demandePermise(m, p, {})).map(([, p]) => p);
  assert.deepEqual(passent, ['/ledger_accounts?limit=100', '/ledger_accounts/5']);
  assert.equal(demandePermise('GET', '/quotes', null), false, 'portées absentes : refus');
  assert.equal(demandePermise('GET', '/quotes', { 'devis.view': 'aucun' }), false);
});

test('un technicien crée encore la fiche Pennylane d’un client qu’il modifie, mais n’émet pas de facture', () => {
  const tech = { 'clients.view': 'tous', 'clients.edit': 'tous', 'clients.create': 'aucun', 'facturation.emettre': 'aucun', 'devis.create': 'aucun', 'devis.edit': 'aucun' };
  assert.equal(demandePermise('POST', '/customers', tech), true);
  assert.equal(demandePermise('GET', '/customer_invoices?filter=x', tech), true, 'factures de la fiche client');
  assert.equal(demandePermise('POST', '/customer_invoices', tech), false);
  assert.equal(demandePermise('PUT', '/quotes/12', tech), false);
  assert.equal(demandePermise('POST', '/quotes', { 'devis.create': 'tous' }), true);
});

test('lecture de devis : un devis précis, une liste, ou une adresse à refuser', () => {
  assert.equal(lectureDeDevis('GET', '/quotes/12/invoice_lines?cursor=x'), true);
  assert.equal(lectureDeDevis('PUT', '/quotes/12'), false);
  assert.equal(lectureDeDevis('GET', '/customers'), false);
  assert.equal(devisVise('/quotes'), null);
  assert.equal(devisVise('/quotes/?limit=100'), null);
  assert.equal(devisVise('/quotes?filter=%5B%5D'), null);
  assert.equal(devisVise('/quotes/12'), '12');
  assert.equal(devisVise('/quotes/12/invoice_lines?cursor=x'), '12');
  for (const p of ['/quotes/changelog', '/quotes/..', '/quotes/12abc', '/quotes//12', '/quotes/%31']) assert.equal(devisVise(p), undefined, p);
});

test('une adresse à détour est refusée avant tout', () => {
  for (const [, p] of ROUTES) assert.equal(adresseDirecte(p), true, p);
  assert.equal(adresseDirecte(`/quotes?filter=${encodeURIComponent(JSON.stringify([{ field: 'customer_id', operator: 'eq', value: 1 }]))}`), true);
  assert.equal(adresseDirecte('/customers?filters=%5B%7B%22value%22%3A%22..%2F%C3%A9%22%7D%5D'), true, 'la saisie est après le ?');
  for (const p of ['/customers/../quotes', '/customers/%2e%2e/quotes', '/customers/%2E./quotes', '/customers\\..\\quotes', '/quotes#/12', '//autre.fr/quotes', '/quotes/1\t2', 'quotes', '', null, 12, { length: 1 }]) {
    assert.equal(adresseDirecte(p), false, JSON.stringify(p));
  }
});

test('liste réduite : les devis visibles, la pagination, rien d’autre', () => {
  const reponse = { items: [{ id: 1, label: 'à moi' }, { id: 2, label: 'à un autre' }], has_more: true, next_cursor: 'abc', total: 2 };
  assert.deepEqual(listeReduite(reponse, new Set(['1'])), { items: [{ id: 1, label: 'à moi' }], has_more: true, next_cursor: 'abc' });
  assert.deepEqual(listeReduite([{ id: 1 }, { id: 2 }], new Set(['2'])), [{ id: 2 }]);
  assert.deepEqual(listeReduite({ quotes: [{ id: 1 }] }, new Set(['1'])), { items: [], has_more: false, next_cursor: null });
  assert.deepEqual(devisDeLaListe({ data: [{ id: 3 }] }), [{ id: 3 }]);
  assert.deepEqual(devisDeLaListe(null), []);
});

test('l’edge lit les droits avant d’appeler Pennylane, et trie avant de répondre', () => {
  const src = readFileSync(new URL('../supabase/functions/pennylane-proxy/index.ts', import.meta.url), 'utf8');
  const rang = (t) => { const i = src.indexOf(t); assert.ok(i > 0, t); return i; };
  assert.ok(rang('await requireOrgMembership(') < rang('.rpc("user_portees"'));
  assert.ok(rang('if (!permis)') < rang('await callPennylane('));
  assert.ok(rang('await callPennylane(') < rang('listeReduite(result.data'));
});
