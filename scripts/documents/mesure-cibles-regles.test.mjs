import test from 'node:test';
import assert from 'node:assert/strict';
import { sqlCouples, sqlMarqueSeule, resumeMarqueSeule } from './mesure-cibles-regles.mjs';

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

test('documents de marque seule : niveau par la vraie fonction, cibles non rejetées, agrégats seulement, borné', () => {
  const q = sqlMarqueSeule();
  assert.match(q, /min\(majordhome\.rag_cible_niveau\(c\.nature\)\)/);
  assert.match(q, /c\.statut <> 'rejetee'/);
  assert.match(q, /d\.couche = 'commune'/);
  assert.match(q, /WHERE niv\.niveau = 3\n/);
  assert.match(q, /LIMIT 500$/);
  const rendu = q.slice(q.lastIndexOf('SELECT m.cible'), q.indexOf('FROM niv\nJOIN'));
  assert.doesNotMatch(rendu, /\bd\.id AS|document_id AS|client/);
  assert.doesNotMatch(q, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  assert.doesNotMatch(q, /m\.cible = replace/);
});

test('documents de marque seule : filtre de marque échappé, marque vide refusée', () => {
  const q = sqlMarqueSeule({ marque: "Edil'kamin" });
  assert.match(q, /AND m\.cible = replace\(majordhome\.ref_cle_nom\('Edil''kamin'\), ' ', '_'\)/);
  assert.throws(() => sqlMarqueSeule({ marque: '  ' }), /marque vide/);
});

test('résumé des documents de marque seule : une ligne par marque, notices et vues éclatées à revoir', () => {
  const r = resumeMarqueSeule([
    { marque: 'edilkamin', type: 'bulletin', documents: 3, posees: 3 },
    { marque: 'edilkamin', type: 'notice', documents: 2, posees: 1 },
    { marque: 'edilkamin', type: 'vue_eclatee', documents: 1, posees: 1 },
    { marque: 'invicta', type: 'procedure', documents: 4, posees: 4 },
  ]);
  assert.deepEqual(r.marques, [
    { marque: 'edilkamin', documents: 6, types: 'bulletin 3, notice 2, vue_eclatee 1', aRevoir: 3 },
    { marque: 'invicta', documents: 4, types: 'procedure 4', aRevoir: 0 },
  ]);
  assert.equal(r.aRevoir, 3);
  assert.deepEqual(resumeMarqueSeule([]), { marques: [], aRevoir: 0 });
  assert.deepEqual(resumeMarqueSeule(null), { marques: [], aRevoir: 0 });
});
