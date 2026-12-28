// La société du client sur le devis (src/lib/devisClient.js) : règle, aperçu pendant la saisie, bloc client du document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { societeDuLead, contactDuDevis } from '../src/lib/devisClient.js';
import { quoteApercu } from '../src/lib/devisApercu.js';
import { buildDevisDocumentModel } from '../src/lib/devisDocumentModel.js';
import { photoDuDevis } from '../src/lib/devisAccord.js';

const contact = { first_name: 'ANNE', last_name: 'BERTRAND', address: '5 rue du Test', postal_code: '81500', city: 'Teulat' };
const blocClient = (quote) => buildDevisDocumentModel({ quote, lines: [], totals: {}, company: {} }).client.lignes;

test('societeDuLead : société saisie, sauf si la fiche liée porte un autre nom', () => {
  assert.equal(societeDuLead({ ...contact, company_name: ' SCI  TEST ' }), 'SCI TEST');
  assert.equal(societeDuLead({ ...contact, company_name: 'Sci Test', client_display_name: 'SCI TEST' }), 'Sci Test');
  // fiche de particulier : son nom fait foi, le champ société y est souvent un nom recopié
  assert.equal(societeDuLead({ ...contact, company_name: 'BERTRAND', client_display_name: 'BERTRAND ANNE' }), '');
  assert.equal(societeDuLead({ ...contact, company_name: '', client_display_name: 'BERTRAND ANNE' }), '');
  assert.equal(societeDuLead(null), '');
});

test('contactDuDevis : seulement sous une société, jamais en double', () => {
  assert.equal(contactDuDevis({ client_company_name: 'SCI TEST', client_first_name: 'ANNE', client_last_name: 'BERTRAND' }), 'ANNE BERTRAND');
  assert.equal(contactDuDevis({ client_company_name: null, client_first_name: 'ANNE', client_last_name: 'BERTRAND' }), '');
  assert.equal(contactDuDevis({ client_company_name: 'SCI Test', client_first_name: null, client_last_name: 'SCI TEST' }), '');
  assert.equal(contactDuDevis({ client_company_name: 'SCI TEST' }), '');
  assert.equal(contactDuDevis(null), '');
});

test('devis enregistré d\'une société : société, contact, puis adresse', () => {
  const quote = {
    client_display_name: 'SCI TEST', client_company_name: 'SCI TEST', client_first_name: 'ANNE', client_last_name: 'BERTRAND',
    client_address: '5 rue du Test', client_postal_code: '81500', client_city: 'Teulat',
  };
  assert.deepEqual(blocClient(quote), ['SCI TEST', 'ANNE BERTRAND', '5 rue du Test', '81500 Teulat']);
  assert.equal(photoDuDevis(null, quote).client.nom, 'SCI TEST'); // page d'accord en ligne
});

test('l\'aperçu pendant la saisie montre le même bloc client que le devis enregistré', () => {
  const attendu = ['SCI TEST', 'ANNE BERTRAND', '5 rue du Test', '81500 Teulat'];
  assert.deepEqual(blocClient(quoteApercu({ lead: { ...contact, company_name: 'SCI TEST' }, form: {} })), attendu);
  assert.deepEqual(blocClient(quoteApercu({ lead: { ...contact, company_name: 'SCI TEST', client_display_name: 'SCI TEST' }, form: {} })), attendu);
});

test('particulier : bloc client inchangé', () => {
  assert.deepEqual(blocClient(quoteApercu({ lead: contact, form: {} })), ['ANNE BERTRAND', '5 rue du Test', '81500 Teulat']);
  // vue pas encore migrée : la colonne manque, rien ne change
  assert.deepEqual(blocClient({ client_display_name: 'ANNE BERTRAND', client_first_name: 'ANNE', client_last_name: 'BERTRAND' }), ['ANNE BERTRAND']);
});
