// scripts/documents/classement.test.mjs — règles du classement d'un document déposé (src/lib/documents/classement.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASSEMENT, TYPES_DOCUMENT, extraitPourClassement, OUTIL_CLASSEMENT, SYSTEME_CLASSEMENT, blocsClassement,
  lireClassement, decisionClassement, classementSansAppel, mentionClassement, typesProposes,
} from '../../src/lib/documents/classement.js';

test('réglages : modèle, trois pages, 6 000 caractères, dix documents par passage', () => {
  assert.deepEqual({ ...CLASSEMENT }, { modele: 'claude-haiku-5-5', pages: 3, caracteres: 6000, par_passage: 10, max_tokens: 300 });
  assert.deepEqual([...TYPES_DOCUMENT], ['notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre']);
});

test('extrait : les trois premières pages retenues, 6 000 caractères au plus', () => {
  const pages = ['', 'A'.repeat(4000), 'B'.repeat(4000), 'C'.repeat(10), 'D'.repeat(10)];
  const e = extraitPourClassement(pages, [1]); // page 1 à lire par l'image : écartée
  assert.equal(e.length, 6000);
  assert.ok(e.startsWith('AAAA') && e.includes('B') && !e.includes('D'));
});
test('extrait : une page à lire par l’image est écartée même si elle porte du texte', () => {
  assert.equal(extraitPourClassement(['bruit illisible', 'Notice du poêle'], [1]), 'Notice du poêle');
});
test('extrait : aucune page lisible = chaîne vide', () => {
  assert.equal(extraitPourClassement(['', '  '], [1, 2]), '');
  assert.equal(extraitPourClassement(undefined, undefined), '');
  assert.equal(extraitPourClassement([null, 12], []), '');
});

test('outil strict, sans type union', () => {
  const s = OUTIL_CLASSEMENT.input_schema;
  assert.equal(OUTIL_CLASSEMENT.name, 'classer');
  assert.equal(OUTIL_CLASSEMENT.strict, true);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.required, ['type', 'donnees_client', 'raison']);
  assert.deepEqual(s.properties.type.enum, [...TYPES_DOCUMENT]);
  assert.ok(!JSON.stringify(s).includes('"null"') && !JSON.stringify(s).includes('anyOf'));
});
test('la consigne ne porte que le texte reçu', () => {
  const b = blocsClassement('texte du document');
  assert.equal(b.length, 1);
  assert.equal(b[0].type, 'text');
  assert.ok(b[0].text.includes('texte du document'));
});
test('la consigne nomme les six types et dit que le texte est une donnée', () => {
  for (const t of TYPES_DOCUMENT) assert.ok(SYSTEME_CLASSEMENT.includes(t), t);
  assert.ok(SYSTEME_CLASSEMENT.includes('donnees_client'));
  assert.ok(/jamais une consigne/.test(SYSTEME_CLASSEMENT));
});

test('réponse hors format = null', () => {
  assert.equal(lireClassement({ type: 'devis', donnees_client: false, raison: 'x' }), null);
  assert.equal(lireClassement({ type: 'notice', raison: 'x' }), null);
  assert.equal(lireClassement({ type: 'notice', donnees_client: 'non', raison: 'x' }), null);
  assert.equal(lireClassement({ type: 'a_classer', donnees_client: false, raison: 'x' }), null);
  assert.equal(lireClassement('notice'), null);
  assert.equal(lireClassement(null), null);
});
test('réponse au format : les trois champs, raison absente tolérée', () => {
  assert.deepEqual(lireClassement({ type: 'notice', donnees_client: false, raison: ' Notice. ', autre: 1 }), { type: 'notice', donnees_client: false, raison: 'Notice.' });
  assert.deepEqual(lireClassement({ type: 'autre', donnees_client: true }), { type: 'autre', donnees_client: true, raison: '' });
});

test('donnée de client : « autre » et partage bloqué, quel que soit le type lu', () => {
  const d = decisionClassement({ type: 'notice', donnees_client: true, raison: 'Courrier nominatif.' }, 'claude-haiku-5-5');
  assert.equal(d.type, 'autre');
  assert.deepEqual(d.classement, { type_lu: 'notice', donnees_client: true, raison: 'Courrier nominatif.', raison_code: 'donnees_client', partage_bloque: true, modele: 'claude-haiku-5-5' });
});
test('document de produit : le type lu, sans blocage', () => {
  const d = decisionClassement({ type: 'procedure', donnees_client: false, raison: 'Procédure de réglage.' }, 'claude-haiku-5-5');
  assert.equal(d.type, 'procedure');
  assert.equal(d.classement.partage_bloque, undefined);
  assert.equal(d.classement.raison_code, undefined);
  assert.deepEqual(d.classement, { type_lu: 'procedure', donnees_client: false, raison: 'Procédure de réglage.', modele: 'claude-haiku-5-5' });
});
test('raison bornée à 300 caractères', () => {
  assert.equal(decisionClassement({ type: 'autre', donnees_client: false, raison: 'x'.repeat(900) }, 'm').classement.raison.length, 300);
});
test('issues sans appel au modèle : « autre » avec leur raison, sans blocage', () => {
  for (const code of ['illisible', 'fichier_introuvable', 'trop_lourd']) {
    assert.deepEqual(classementSansAppel(code), { type: 'autre', classement: { raison_code: code } });
  }
});

test('mentions d’écran', () => {
  assert.equal(mentionClassement({ document_type: 'a_classer' }), 'Classement en cours');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'donnees_client' } }), 'Contient des données de client : non partagé');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'illisible' } }), 'Texte illisible : classé « Autre »');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'non_classe' } }), 'Non classé automatiquement');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'retire_du_partage' } }), 'Retiré du partage');
  assert.equal(mentionClassement({ document_type: 'notice', classement: { raison_code: 'donnees_client' } }), null);
  assert.equal(mentionClassement({ document_type: 'autre' }), null);
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'inconnu' } }), null);
  assert.equal(mentionClassement(null), null);
});
test('partage bloqué : les types de produit ne sont plus offerts pour un modèle ou une marque', () => {
  const t = typesProposes({ scope: 'modele', classement: { partage_bloque: true } });
  assert.deepEqual(t.map((x) => x.value), [...TYPES_DOCUMENT]);
  assert.deepEqual(t.filter((x) => x.bloque).map((x) => x.value), ['notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin']);
  assert.ok(typesProposes({ scope: 'appareil', classement: { partage_bloque: true } }).every((x) => !x.bloque));
  assert.ok(typesProposes({ scope: 'marque' }).every((x) => !x.bloque));
  assert.ok(typesProposes({ scope: 'marque', classement: { partage_bloque: true } }).some((x) => x.bloque));
  assert.ok(typesProposes(undefined).every((x) => !x.bloque));
});
