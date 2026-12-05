import test from 'node:test';
import assert from 'node:assert/strict';
import { sqlCouples } from './mesure-cibles-regles.mjs';

const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';

test('la requête appelle la vraie fonction, résout la fiche modèle d\'abord, et ne rend aucun identifiant', () => {
  const q = sqlCouples({ orgId: ORG, couples: [{ marque: 'Edilkamin ', modele: "l'Iris+" }, { marque: 'X', modele: 'Y' }] });
  assert.match(q, /COALESCE\(fm\.ref_modele, majordhome\.ref_modele_de_texte\(e\.brand, e\.model\)\)/);
  assert.match(q, /majordhome\.rag_documents_par_cibles\('3c68193e-[0-9a-f-]+'::uuid, rep\.client_id, NULL, ARRAY\['posee'\]\)/);
  assert.match(q, /fm\.org_id = '3c68193e/);
  assert.match(q, /c\.org_id = '3c68193e/);
  assert.match(q, /'l''Iris\+'/);
  assert.match(q, /\(1, 'X', 'Y'\)/);
  // colonnes rendues : jamais client_id
  const rendu = q.slice(q.lastIndexOf('SELECT rep.n'));
  assert.match(rendu, /^SELECT rep\.n, rep\.ref, rep\.isole,/);
  assert.doesNotMatch(rendu.split('FROM rep')[0].replace(/rep\.client_id/g, ''), /client_id|\bc\.id\b/);
  assert.match(q, /ORDER BY 3 DESC, c\.id, e\.id\s+LIMIT 1/);
  assert.doesNotMatch(q, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
});

test('org invalide ou liste vide refusées', () => {
  assert.throws(() => sqlCouples({ orgId: "x'; --", couples: [{ marque: 'a', modele: 'b' }] }), /identifiant/);
  assert.throws(() => sqlCouples({ orgId: ORG, couples: [] }), /aucun couple/);
});
