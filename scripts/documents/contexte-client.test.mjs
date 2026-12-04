// scripts/documents/contexte-client.test.mjs — ce que la question à la documentation envoie d'un client (module pur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXTE_MAX, CHAMP_MAX, INTERVENTIONS_MAX, DEVIS_MAX, LIGNES_DEVIS_MAX, COLONNES_CONTEXTE, construireContexteClient,
} from '../../src/lib/documents/contexteClient.js';

test('constantes', () => {
  assert.deepEqual([CONTEXTE_MAX, CHAMP_MAX, INTERVENTIONS_MAX, DEVIS_MAX, LIGNES_DEVIS_MAX], [6000, 400, 10, 10, 40]);
  assert.ok(Object.isFrozen(COLONNES_CONTEXTE));
});

test('aucune colonne interdite dans les listes', () => {
  const interdites = /purchase|marge|first_name|last_name|client_name|display_name|address|postal|city|phone|email|notes/;
  for (const liste of Object.values(COLONNES_CONTEXTE)) for (const c of liste) assert.doesNotMatch(c, interdites, c);
});

test('une clé hors liste présente dans les données ne sort jamais', () => {
  const { texte } = construireContexteClient({
    appareils: [{ id: 'e1', brand: 'INVICTA', model: 'Lodi 10', notes: 'chez M. DURAND' }],
    devisNatifs: [{ id: 'q1', quote_number: 'D-1', subject: 'Poêle', total_ht: 3000, client_last_name: 'DURAND', client_email: 'a@b.fr' }],
    lignesDevis: [{ quote_id: 'q1', designation: 'Poêle Lodi 10', quantity: 1, unit_price_ht: 2500, purchase_price_ht: 1400 }],
  });
  assert.match(texte, /Lodi 10/); assert.match(texte, /2500|2 500/);
  assert.doesNotMatch(texte, /DURAND|a@b\.fr|1400|1 400/);
});

test('vide quand rien n\'est fourni', () => {
  assert.deepEqual(construireContexteClient({}), { texte: '', vide: true, tronque: false });
  assert.equal(construireContexteClient({ appareils: [], interventions: [] }).vide, true);
  assert.equal(construireContexteClient({ appareils: null, contrat: null, devisNatifs: null }).vide, true);
  assert.equal(construireContexteClient(undefined).vide, true);
});

test('bornes : dix interventions, champ libre coupé, texte borné', () => {
  const interventions = Array.from({ length: 30 }, (_, i) => ({ intervention_type: 'sav', created_at: `2026-01-${String(i + 1).padStart(2, '0')}`, sav_description: 'x'.repeat(5000) }));
  const r = construireContexteClient({ interventions });
  assert.ok(r.texte.length <= CONTEXTE_MAX); assert.equal(r.tronque, true);
  assert.equal((r.texte.match(/sav/gi) || []).length <= INTERVENTIONS_MAX * 2, true);
});

test('caractères de contrôle retirés', () => {
  const { texte } = construireContexteClient({ interventions: [{ intervention_type: 'sav', work_performed: 'a\u0000b\u0007c' }] });
  assert.ok([...texte].every((c) => c.charCodeAt(0) > 8), 'caractère de contrôle resté');
  assert.match(texte, /abc/);
});

test('appareil : la fiche de modèle rattachée est nommée', () => {
  const { texte, vide, tronque } = construireContexteClient({
    appareils: [{ id: 'e1', category: 'poele', brand: 'INVICTA', model: 'lodi', serial_number: 'SN42', installation_year: 2019, equipment_model_id: 'm1' }],
    modeles: [{ id: 'm1', brand: 'INVICTA', name: 'Lodi 10', reference: 'P954044' }, { id: 'm2', brand: 'INVICTA', name: 'Autre', reference: 'X' }],
  });
  assert.equal(vide, false); assert.equal(tronque, false);
  assert.match(texte, /^Appareils\n/);
  assert.match(texte, /Lodi 10/); assert.match(texte, /P954044/); assert.match(texte, /SN42/); assert.match(texte, /2019/);
  assert.doesNotMatch(texte, /Autre/);
});

test('interventions : les plus récentes d\'abord, date = rapport, sinon prévue, sinon création', () => {
  const { texte } = construireContexteClient({ interventions: [
    { intervention_type: 'maintenance', created_at: '2024-01-01T10:00:00Z', scheduled_date: '2024-02-01', work_performed: 'ancien' },
    { intervention_type: 'sav', created_at: '2026-03-01T10:00:00Z', sav_description: 'récent' },
    { intervention_type: 'maintenance', created_at: '2025-01-01T10:00:00Z', report_date: '2025-06-15', work_performed: 'milieu' },
  ] });
  assert.ok(texte.indexOf('récent') < texte.indexOf('milieu') && texte.indexOf('milieu') < texte.indexOf('ancien'));
  assert.match(texte, /2026-03-01/); assert.match(texte, /2025-06-15/); assert.match(texte, /2024-02-01/);
});

test('devis : lignes rangées sous leur devis, titres de chapitre écartés, bornes', () => {
  const lignes = Array.from({ length: 60 }, (_, i) => ({ quote_id: 'q1', sort_order: i, line_type: 'product', designation: `Article ${i}`, quantity: 1, unit_price_ht: 10 }));
  lignes.push({ quote_id: 'q1', sort_order: -1, line_type: 'section_title', designation: 'CHAPITRE CACHE' });
  lignes.push({ quote_id: 'q9', sort_order: 0, line_type: 'product', designation: 'Ligne orpheline' });
  const r = construireContexteClient({ devisNatifs: [{ id: 'q1', quote_number: 'D-1', subject: 'Poêle', status: 'sent', total_ht: 600 }], lignesDevis: lignes });
  assert.match(r.texte, /Article 0/); assert.match(r.texte, /Article 39/);
  assert.doesNotMatch(r.texte, /Article 40\b|CHAPITRE CACHE|Ligne orpheline/);
  assert.equal(r.tronque, true);
});

test('une section sans donnée n\'a pas de titre', () => {
  const { texte } = construireContexteClient({ contrat: { status: 'active', frequency: 'annuel', maintenance_month: 9 }, interventions: [], devisPennylane: [] });
  assert.match(texte, /^Contrat\n/);
  assert.doesNotMatch(texte, /Interventions|Devis/);
});

test('devis Pennylane : en-tête seulement, avec son OBJET (pas son libellé, qui n\'est que le numéro)', () => {
  const { texte } = construireContexteClient({ devisPennylane: [{ quote_number: 'D-2026-1', label: 'LIBELLE-X', pdf_invoice_subject: 'Insert', status: 'accepted', quote_date: '2026-05-02', amount_ht: 4200, customer_name: 'DURAND Paul', pdf_url: 'https://x' }] });
  assert.match(texte, /D-2026-1/); assert.match(texte, /Insert/); assert.match(texte, /4200/);
  assert.doesNotMatch(texte, /DURAND|https|LIBELLE-X/);
  assert.ok(COLONNES_CONTEXTE.devisPennylane.includes('pdf_invoice_subject'));
  assert.ok(!COLONNES_CONTEXTE.devisPennylane.includes('label'));
});
