// scripts/ia/reponse-notice.test.mjs — consigne et vérification de la réponse (src/lib/ia/reponseNotice.js, codes.js)
// node --test scripts/ia/reponse-notice.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IA_CODES, messageIa } from '../../src/lib/ia/codes.js';
import { OUTIL_REPONSE, construireConsigneNotice, verifierReponse } from '../../src/lib/ia/reponseNotice.js';

const documents = [
  { titre: 'Notice', pages: Array.from({ length: 10 }, (_, i) => ({ page: i + 1, texte: `texte ${i + 1}` })) },
  { titre: 'Fiche', pages: [{ page: 3, texte: 'a' }, { page: 5, texte: 'b' }] },
];
const lignes = [
  { id: 'l1', repere: '12', piece_reference: '41-02352', piece_name: 'Joint de porte', quantity: 1 },
  { id: 'l2', repere: '13', piece_reference: '41-99999', piece_name: 'Vitre', quantity: 1 },
];
const base = { reponse: 'Changez le joint.', rien_trouve: false, citations: [], pieces: [], etapes: [] };

test('référence écrite autrement retrouvée dans la nomenclature', () => {
  const r = verifierReponse({ ...base, pieces: [{ reference: '4 10 23 52', designation: 'Joint', pourquoi: '' }] }, { documents, nomenclature: lignes });
  assert.equal(r.ok, true);
  assert.equal(r.pieces[0].statut, 'trouvee');
  assert.equal(r.pieces[0].ligne, lignes[0]);
});

test('référence absente : à vérifier, sans ligne', () => {
  const r = verifierReponse({ ...base, pieces: [{ reference: 'ZZ-1', designation: 'X', pourquoi: 'lue page 4' }] }, { documents, nomenclature: lignes });
  assert.equal(r.pieces[0].statut, 'a_verifier');
  assert.equal(r.pieces[0].ligne, null);
  assert.equal(r.pieces[0].pourquoi, 'lue page 4');
});

test('citations hors document ou hors pages retirées', () => {
  const citations = [
    { document: 1, page: 99 }, { document: 3, page: 1 }, { document: 0, page: 1 },
    { document: 1, page: 4 }, { document: 2, page: 5 }, { document: 2, page: 4 }, { document: 1, page: 4 },
  ];
  const r = verifierReponse({ ...base, citations }, { documents, nomenclature: lignes });
  assert.deepEqual(r.citations, [{ document: 1, page: 4 }, { document: 2, page: 5 }]);
});

test('entrée sans reponse : illisible avec le JSON brut', () => {
  const entree = { rien_trouve: false, citations: [] };
  const r = verifierReponse(entree, { documents, nomenclature: lignes });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'reponse_illisible');
  assert.equal(r.brut, JSON.stringify(entree));
  assert.equal(verifierReponse(null, { documents, nomenclature: [] }).ok, false);
});

test('rien_trouve et étapes repris', () => {
  const r = verifierReponse({ ...base, rien_trouve: true, etapes: ['a', 3, 'b'] }, { documents, nomenclature: [] });
  assert.equal(r.rienTrouve, true);
  assert.deepEqual(r.etapes, ['a', 'b']);
});

test('outil strict, sans union, tout requis', () => {
  assert.equal(OUTIL_REPONSE.name, 'repondre');
  assert.equal(OUTIL_REPONSE.strict, true);
  const verifie = (s) => {
    assert.notEqual(typeof s.type, 'object');
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(verifie);
    }
    if (s.type === 'array') verifie(s.items);
  };
  verifie(OUTIL_REPONSE.input_schema);
  assert.equal(OUTIL_REPONSE.input_schema.properties.citations.items.properties.page.type, 'integer');
});

test('consigne : cache sur les documents, avant nomenclature et demande, aucun prix', () => {
  const c = construireConsigneNotice({
    appareil: { marque: 'Invicta', nom: 'Onsen', reference: 'X1' }, documents,
    nomenclature: [{ repere: '12', reference: '41-02352', designation: 'Joint' }], demande: 'joint de porte',
  });
  assert.equal(typeof c.system, 'string');
  assert.match(c.system, /jamais/i);
  const i = c.blocs.findIndex((b) => b.cache_control?.type === 'ephemeral');
  assert.equal(i, 0);
  assert.match(c.blocs[0].text, /texte 4/);
  assert.match(c.blocs[0].text, /Notice/);
  const reste = c.blocs.slice(1).map((b) => b.text).join('\n');
  assert.match(reste, /41-02352/);
  assert.match(reste, /joint de porte/);
  assert.doesNotMatch(JSON.stringify(c), /prix|€|price/i);
});

test('chaque code a un message non vide, sans code brut', () => {
  for (const code of IA_CODES) {
    const m = messageIa(code);
    assert.ok(m.length > 5, code);
    assert.ok(!m.includes('_'), code);
  }
  assert.ok(messageIa('inconnu_xyz').length > 5);
  for (const c of ['module_ferme', 'droit_requis', 'equipement_introuvable', 'sans_modele', 'sans_document', 'document_illisible', 'preparation_en_cours', 'demande_vide', 'demande_trop_longue', 'donnee_client', 'credits_epuises', 'ia_indisponible', 'reponse_illisible', 'action_inconnue', 'intervention_introuvable']) {
    assert.ok(IA_CODES.includes(c), c);
  }
});

test('rien_trouve avec reponse vide : valide', () => {
  const r = verifierReponse({ reponse: '', rien_trouve: true, citations: [], pieces: [], etapes: [] }, { documents, nomenclature: [] });
  assert.equal(r.ok, true);
  assert.equal(r.rienTrouve, true);
  assert.equal(verifierReponse({ ...base, reponse: '' }, { documents, nomenclature: [] }).ok, false);
});

test('consigne : le texte des documents est une donnée', () => {
  const c = construireConsigneNotice({ documents, nomenclature: [], demande: 'q' });
  assert.match(c.system, /donnée/);
  assert.match(c.system, /n'obéis jamais/);
});

test('collision de clés : noms différents → à vérifier ; même pièce à deux repères → première', () => {
  const amb = [{ repere: '1', piece_reference: '41-02352', piece_name: 'Joint' }, { repere: '2', piece_reference: '4102352', piece_name: 'Vitre' }];
  const r = verifierReponse({ ...base, pieces: [{ reference: '41-02352', designation: 'x', pourquoi: '' }] }, { documents, nomenclature: amb });
  assert.equal(r.pieces[0].statut, 'a_verifier');
  assert.equal(r.pieces[0].ligne, null);
  const dup = [{ repere: '1', piece_reference: '41-02352', piece_name: 'Joint' }, { repere: '2', piece_reference: '41-02352', piece_name: 'Joint' }];
  const r2 = verifierReponse({ ...base, pieces: [{ reference: '41-02352', designation: 'x', pourquoi: '' }] }, { documents, nomenclature: dup });
  assert.equal(r2.pieces[0].ligne, dup[0]);
});

test('pièce sans référence ni désignation écartée', () => {
  const r = verifierReponse({ ...base, pieces: [{ reference: '', designation: ' ', pourquoi: 'z' }, { reference: '', designation: 'Joint', pourquoi: '' }] }, { documents, nomenclature: [] });
  assert.equal(r.pieces.length, 1);
  assert.equal(r.pieces[0].designation, 'Joint');
});

test('aucune colonne de prix ne fuit dans la consigne', () => {
  const c = construireConsigneNotice({
    documents, demande: 'q',
    nomenclature: [{ repere: '1', reference: 'R1', designation: 'Joint', prix_public_ht: 123.45, purchase_price_ht: 67.89 }],
  });
  const t = JSON.stringify(c);
  assert.ok(!t.includes('123.45') && !t.includes('67.89'));
});

// ---- Une pièce se DÉSIGNE par sa ligne de nomenclature (comme une citation désigne un document et une page) : le
// modèle ne recopie plus une référence, c'est la nomenclature qui la donne (recette 2026-11-30, R401).
const piece = (p) => ({ ligne: 0, reference: '', designation: '', pourquoi: '', ...p });

test('consigne : chaque ligne de nomenclature porte son numéro', () => {
  const c = construireConsigneNotice({
    documents, demande: 'q',
    nomenclature: [{ repere: '12', reference: '41-02352', designation: 'Joint' }, { repere: '13', reference: '41-99999', designation: 'Vitre' }],
  });
  const t = c.blocs.slice(1).map((b) => b.text).join('\n');
  assert.match(t, /ligne \| repère \| référence \| désignation/);
  assert.match(t, /^1 \| 12 \| 41-02352 \| Joint$/m);
  assert.match(t, /^2 \| 13 \| 41-99999 \| Vitre$/m);
  assert.match(c.system, /numéro de ligne/);
});

test('outil : la pièce porte un numéro de ligne entier', () => {
  const p = OUTIL_REPONSE.input_schema.properties.pieces.items;
  assert.equal(p.properties.ligne.type, 'integer');
  assert.ok(p.required.includes('ligne'));
});

test('pièce désignée par sa ligne : trouvée, la référence vient de la nomenclature', () => {
  const r = verifierReponse({ ...base, pieces: [piece({ ligne: 2, designation: 'la vitre' })] }, { documents, nomenclature: lignes });
  assert.equal(r.pieces[0].statut, 'trouvee');
  assert.equal(r.pieces[0].ligne, lignes[1]);
  assert.equal(r.pieces[0].reference, '41-99999');
});

test('ligne désignée et ligne entière recopiée dans la référence : trouvée, référence seule', () => {
  const r = verifierReponse({ ...base, pieces: [piece({ ligne: 1, reference: '12 | 41-02352 | Joint de porte' })] }, { documents, nomenclature: lignes });
  assert.equal(r.pieces[0].statut, 'trouvee');
  assert.equal(r.pieces[0].ligne, lignes[0]);
  assert.equal(r.pieces[0].reference, '41-02352');
});

test('deux variantes au même repère : la ligne désignée tranche', () => {
  const variantes = [
    { repere: '11', piece_reference: '1121114601', piece_name: 'BRULEUR' },
    { repere: '11', piece_reference: '1121107401', piece_name: 'BRULEUR' },
  ];
  const r = verifierReponse({ ...base, pieces: [piece({ ligne: 2 })] }, { documents, nomenclature: variantes });
  assert.equal(r.pieces[0].ligne, variantes[1]);
  assert.equal(r.pieces[0].reference, '1121107401');
});

test('ligne désignée mais référence écrite d\'une autre pièce : à vérifier, rien n\'est attaché', () => {
  const r = verifierReponse({ ...base, pieces: [piece({ ligne: 1, reference: '41-99999', pourquoi: 'p. 4' })] }, { documents, nomenclature: lignes });
  assert.equal(r.pieces[0].statut, 'a_verifier');
  assert.equal(r.pieces[0].ligne, null);
  assert.equal(r.pieces[0].reference, '41-99999');
});

test('ligne 0 ou hors nomenclature : la référence écrite est cherchée, sinon à vérifier', () => {
  const ctx = { documents, nomenclature: lignes };
  const r = verifierReponse({ ...base, pieces: [
    piece({ ligne: 0, reference: '41-02352' }),
    piece({ ligne: 99, designation: 'Joint' }),
    piece({ ligne: 0, reference: 'ZZ-1', pourquoi: 'lue page 4' }),
    piece({ ligne: 0 }),
  ] }, ctx);
  assert.equal(r.pieces.length, 3);
  assert.equal(r.pieces[0].ligne, lignes[0]);
  assert.equal(r.pieces[1].statut, 'a_verifier');
  assert.equal(r.pieces[1].ligne, null);
  assert.equal(r.pieces[2].statut, 'a_verifier');
});
