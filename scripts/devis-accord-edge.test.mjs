// node --test scripts/devis-accord-edge.test.mjs — edge `devis-accord` : règles pures et alignement des codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cheminPdfEnvoi, estPdf, empreinteConforme, ipDuClient, entreprisePourPage, statutDuRefus, CLES_ENTREPRISE,
} from '../supabase/functions/devis-accord/gardes.js';
import { ACCORD_CODES } from '../src/lib/devisAccord.js';

const SOURCE = readFileSync(new URL('../supabase/functions/devis-accord/index.ts', import.meta.url), 'utf8');
const MIGRATION = readFileSync(new URL('../supabase/migrations/20261216_1_quote_accords.sql', import.meta.url), 'utf8');
const A = '11111111-2222-4333-8444-555555555555';
const B = '66666666-7777-4888-8999-aaaaaaaaaaaa';
const C = 'BBBBBBBB-CCCC-4DDD-8EEE-FFFFFFFFFFFF';

test('chaque code d\'erreur de l\'edge a son message à l\'écran', () => {
  const codes = new Set();
  for (const m of SOURCE.matchAll(/refuser\(req, "([a-z_]+)"/g)) codes.add(m[1]);
  for (const m of SOURCE.matchAll(/non\("([a-z_]+)"/g)) codes.add(m[1]);
  assert.ok(codes.size >= 8, `trop peu de codes lus (${codes.size}) : l'expression ne lit plus l'edge`);
  for (const code of codes) assert.ok(ACCORD_CODES.includes(code), `code « ${code} » de l'edge sans message dans devisAccord.js`);
});

test('chaque code de refus des RPC a son message, sauf les erreurs de forme internes', () => {
  const codes = new Set([...MIGRATION.matchAll(/'code', '([a-z_]+)'/g)].map((m) => m[1]));
  codes.delete('parametres_invalides'); // forme d'un appel de l'edge, jamais montrée telle quelle
  assert.ok(codes.size >= 6);
  for (const code of codes) assert.ok(ACCORD_CODES.includes(code), `code « ${code} » de la migration sans message`);
});

test('chemin du PDF d\'un envoi : dérivé de trois uuid, rien d\'autre', () => {
  assert.equal(cheminPdfEnvoi(A, B, C), `${A}/envois/${B}/${C.toLowerCase()}.pdf`);
  assert.equal(cheminPdfEnvoi(A, B, '../x'), null);
  assert.equal(cheminPdfEnvoi(A, `${B}/..`, C), null);
  assert.equal(cheminPdfEnvoi('', B, C), null);
  assert.equal(cheminPdfEnvoi(A, B, null), null);
});

test('PDF reconnu à son en-tête', () => {
  assert.equal(estPdf(new TextEncoder().encode('%PDF-1.7 …')), true);
  assert.equal(estPdf(new TextEncoder().encode('<html>')), false);
  assert.equal(estPdf(new Uint8Array(3)), false);
  assert.equal(estPdf(null), false);
});

test('empreinte : deux SHA-256 égales, rien d\'autre', () => {
  assert.equal(empreinteConforme('a'.repeat(64), 'a'.repeat(64)), true);
  assert.equal(empreinteConforme('a'.repeat(64), 'b'.repeat(64)), false);
  assert.equal(empreinteConforme('a'.repeat(10), 'a'.repeat(10)), false);
  assert.equal(empreinteConforme(null, null), false);
  assert.equal(empreinteConforme('A'.repeat(64), 'A'.repeat(64)), false);
});

test('adresse IP du client : première de x-forwarded-for', () => {
  const h = (v) => ({ get: (n) => (n === 'x-forwarded-for' ? v : null) });
  assert.equal(ipDuClient(h('1.2.3.4, 10.0.0.1')), '1.2.3.4');
  assert.equal(ipDuClient(h('2001:db8::1')), '2001:db8::1');
  assert.equal(ipDuClient(h(null)), null);
  assert.equal(ipDuClient(h('<script>')), null);
  assert.equal(ipDuClient(h('1'.repeat(60))), null);
});

test('entreprise transmise à la page : liste fermée', () => {
  const e = entreprisePourPage({
    brand_name: ' Chauffage Dupont ', phone: '05 63 00 00 00', signatory_signature_path: 'x/y.png', resend: { api: 'k' },
    from_email: 'contact@exemple.fr', pennylane: { enabled: true }, modules: { crm: true }, logo_url: '',
  });
  assert.deepEqual(e, { brand_name: 'Chauffage Dupont', phone: '05 63 00 00 00' });
  for (const cle of Object.keys(entreprisePourPage(Object.fromEntries(CLES_ENTREPRISE.map((c) => [c, 'x']))))) {
    assert.ok(CLES_ENTREPRISE.includes(cle));
  }
  assert.deepEqual(entreprisePourPage(null), {});
});

test('statut HTTP d\'un refus', () => {
  assert.equal(statutDuRefus('deja_repondu'), 409);
  assert.equal(statutDuRefus('devis_modifie'), 409);
  assert.equal(statutDuRefus('devis_expire'), 410);
  assert.equal(statutDuRefus('devis_inconnu'), 404);
  assert.equal(statutDuRefus('not_authorized'), 403);
  assert.equal(statutDuRefus('nom_requis'), 400);
});

test('l\'edge ne lit rien d\'interne et ne sert jamais une ligne entière', () => {
  for (const interdit of ['notes_internes', 'purchase_price', 'select("*")', "select('*')", 'marge']) {
    assert.ok(!SOURCE.includes(interdit), `index.ts contient « ${interdit} »`);
  }
  // Le chemin du PDF et l'adresse du client ne viennent jamais du corps de la requête.
  assert.ok(!/body\.pdf_path|body\.email|body\.sent_to/.test(SOURCE));
  assert.ok(SOURCE.includes('cheminPdfEnvoi('));
  assert.ok(SOURCE.includes('normaliserPhoto('));
  assert.ok(SOURCE.includes('empreinteConforme('));
});

test('cheminPdfAccord : dérivé, sous le dossier accords de l\'organisation', async () => {
  const { cheminPdfAccord } = await import('../supabase/functions/devis-accord/gardes.js');
  const A = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', B = 'e482d9f9-cd18-48cf-a280-2820b24725d4', C = 'C5EEC5B3-3375-4D2D-A098-11F11B61435B';
  // Le nom porte la version de la mise en page : un devis signé d'une version antérieure est refait à la demande.
  assert.equal(cheminPdfAccord(A, B, C), `${A}/accords/${B}/${C.toLowerCase()}-v2.pdf`);
  assert.equal(cheminPdfAccord(A, B, '../x'), null);
  assert.equal(cheminPdfAccord(A, null, C), null);
});
