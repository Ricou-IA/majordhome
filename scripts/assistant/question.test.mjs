// Tests des règles de la question et de la réponse du modèle (src/lib/assistant/question.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUESTION_MAX, ECHANGES_MAX, RESERVE_CREDITS, MAX_TOKENS, validerQuestion, OUTIL_REPONSE, construireDemande,
  lireReponseModele, nettoyerErreurSql, codeDeRefus,
} from '../../src/lib/assistant/question.js';

test('valeurs fixées par le cadrage', () => {
  assert.equal(QUESTION_MAX, 500);
  assert.equal(ECHANGES_MAX, 6);
  assert.ok(RESERVE_CREDITS > 0);
  assert.ok(MAX_TOKENS >= 1000);
});

test('validerQuestion : vide, blancs, trop longue, rognée', () => {
  assert.deepEqual(validerQuestion(''), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerQuestion('   \n\t '), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerQuestion(null), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerQuestion(42), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerQuestion('a'.repeat(501)), { ok: false, code: 'question_trop_longue' });
  assert.deepEqual(validerQuestion('a'.repeat(500)), { ok: true, question: 'a'.repeat(500) });
  assert.deepEqual(validerQuestion('  ok  '), { ok: true, question: 'ok' });
});

test('OUTIL_REPONSE : outil strict, quatre champs requis, aucun type union', () => {
  assert.equal(OUTIL_REPONSE.name, 'repondre');
  assert.equal(OUTIL_REPONSE.strict, true);
  const s = OUTIL_REPONSE.input_schema;
  assert.equal(s.additionalProperties, false);
  assert.deepEqual([...s.required].sort(), ['comprehension', 'impossible', 'raison', 'sql']);
  assert.equal(s.properties.comprehension.type, 'string');
  assert.equal(s.properties.sql.type, 'string');
  assert.equal(s.properties.impossible.type, 'boolean');
  assert.equal(s.properties.raison.type, 'string');
  assert.ok(!JSON.stringify(s).includes('anyOf') && !JSON.stringify(s).includes('"null"'));
});

const BASE = {
  carteTexte: 'public.majordhome_clients — clients (10 lignes)\n  id uuid',
  notes: ['Note un.', 'Note deux.'],
  orgCore: '11111111-1111-1111-1111-111111111111',
  orgMajordhome: '22222222-2222-2222-2222-222222222222',
  aujourdhui: '2026-12-04',
  echanges: [],
  question: 'Quels clients ont un poêle ?',
};

test('construireDemande : carte et notes en premier bloc mis en cache, question en dernier', () => {
  const d = construireDemande(BASE);
  assert.equal(typeof d.system, 'string');
  assert.ok(d.system.length > 200);
  assert.deepEqual(d.blocs[0].cache_control, { type: 'ephemeral' });
  assert.ok(d.blocs[0].text.includes('public.majordhome_clients'));
  assert.ok(d.blocs[0].text.includes('Note un.') && d.blocs[0].text.includes('Note deux.'));
  for (const b of d.blocs.slice(1)) assert.equal(b.cache_control, undefined);
  const tout = d.blocs.map((b) => b.text).join('\n');
  assert.ok(tout.includes(BASE.orgCore) && tout.includes(BASE.orgMajordhome) && tout.includes('2026-12-04'));
  assert.ok(d.blocs.at(-1).text.includes('Quels clients ont un poêle ?'));
  for (const b of d.blocs) assert.equal(b.type, 'text');
});

test('construireDemande : la consigne fixe les règles de la requête', () => {
  const { system } = construireDemande(BASE);
  for (const mot of ['SELECT', 'WITH', 'public.', 'client_id', 'lead_id', 'quote_id', 'impossible', 'jamais remplie', '12 colonnes']) {
    assert.ok(system.includes(mot), `consigne sans « ${mot} »`);
  }
});

test('construireDemande : échanges précédents sans aucune ligne de résultat, bornés', () => {
  const echanges = Array.from({ length: 9 }, (_, i) => ({
    question: `Question ${i}`, comprehension: `Compris ${i}`, requete: `select ${i}`, nb_lignes: i,
    lignes: [{ nom: 'DUPONT-SECRET' }], colonnes: ['nom'],
  }));
  const d = construireDemande({ ...BASE, echanges });
  const tout = JSON.stringify(d.blocs);
  assert.ok(!tout.includes('DUPONT-SECRET'), 'une ligne de résultat est partie au modèle');
  assert.ok(!tout.includes('"lignes"'));
  assert.ok(!tout.includes('Question 2') && tout.includes('Question 3') && tout.includes('Question 8'), 'six échanges au plus, les derniers');
  assert.ok(tout.includes('select 8'));
  assert.ok(d.blocs.at(-1).text.includes(BASE.question));
});

test('construireDemande : tour de correction, la question reste et l’erreur suit', () => {
  const d = construireDemande({ ...BASE, correction: { requete: 'select x from y', erreur: '42703 : column … does not exist' } });
  const dernier = d.blocs.at(-1).text;
  assert.ok(dernier.includes('select x from y'));
  assert.ok(dernier.includes('42703'));
  assert.ok(d.blocs.some((b) => b.text.includes(BASE.question)));
});

test('lireReponseModele : réponse ordinaire, point-virgule final retiré', () => {
  assert.deepEqual(
    lireReponseModele({ comprehension: ' Les clients. ', sql: ' select 1 ;\n', impossible: false, raison: '' }),
    { ok: true, comprehension: 'Les clients.', sql: 'select 1', impossible: false, raison: '' },
  );
});

test('lireReponseModele : impossible exige une raison et ne rend pas de requête', () => {
  assert.deepEqual(lireReponseModele({ comprehension: 'x', sql: '', impossible: true, raison: '' }), { ok: false, code: 'reponse_illisible' });
  assert.deepEqual(
    lireReponseModele({ comprehension: 'x', sql: 'select 1', impossible: true, raison: 'colonne jamais remplie' }),
    { ok: true, comprehension: 'x', sql: '', impossible: true, raison: 'colonne jamais remplie' },
  );
});

test('lireReponseModele : entrées illisibles', () => {
  for (const e of [null, undefined, 'texte', 42, [], {}, { comprehension: 'x', sql: '', impossible: false, raison: '' },
    { comprehension: 'x', sql: '   ', impossible: false, raison: '' }, { comprehension: 'x', sql: 'select 1', impossible: 'non', raison: '' },
    { comprehension: 3, sql: 'select 1', impossible: false, raison: '' }]) {
    assert.deepEqual(lireReponseModele(e), { ok: false, code: 'reponse_illisible' }, JSON.stringify(e));
  }
});

test('nettoyerErreurSql : aucune valeur citée ne passe', () => {
  const m = nettoyerErreurSql({ code: '22P02', message: 'invalid input syntax for type integer: "Dupont"' });
  assert.ok(!m.includes('Dupont'));
  assert.ok(m.includes('22P02') && m.includes('invalid input syntax'));
  const m2 = nettoyerErreurSql({ code: '22007', message: "invalid input syntax for type date: '12 rue des Lilas' et «Martin» puis jean.martin@exemple.fr" });
  assert.ok(!m2.includes('Lilas') && !m2.includes('Martin') && !m2.includes('@'));
  const long = nettoyerErreurSql({ code: '42601', message: `erreur ${'x'.repeat(60)} fin` });
  assert.ok(!long.includes('x'.repeat(41)));
  assert.ok(nettoyerErreurSql({ code: '42703', message: 'a '.repeat(400) }).length <= 300);
  assert.equal(typeof nettoyerErreurSql({}), 'string');
  assert.equal(typeof nettoyerErreurSql(undefined), 'string');
});

test('nettoyerErreurSql : un nom de colonne entre guillemets est masqué aussi (on ne sait pas distinguer)', () => {
  const m = nettoyerErreurSql({ code: '42703', message: 'column "nom_client" does not exist' });
  assert.ok(m.includes('column') && m.includes('does not exist') && !m.includes('nom_client'));
});

test('codeDeRefus : refus de la fonction, délai, erreur ordinaire', () => {
  assert.equal(codeDeRefus({ code: '42501', message: 'non_autorise' }), 'non_autorise');
  assert.equal(codeDeRefus({ code: '42501', message: 'module_ferme' }), 'module_ferme');
  assert.equal(codeDeRefus({ code: '42501', message: 'plusieurs_organisations' }), 'plusieurs_organisations');
  assert.equal(codeDeRefus({ code: '42501', message: 'requete_refusee' }), 'requete_refusee');
  assert.equal(codeDeRefus({ code: '42501', message: 'compte_non_admis' }), 'compte_non_admis');
  assert.equal(codeDeRefus({ code: '57014', message: 'canceling statement due to statement timeout' }), 'delai_depasse');
  assert.equal(codeDeRefus({ code: '42501', message: 'permission denied for table clients' }), null);
  assert.equal(codeDeRefus({ code: '42703', message: 'column x does not exist' }), null);
  assert.equal(codeDeRefus({ code: '22P02', message: 'non_autorise' }), null, 'le code SQL fait foi, pas le texte');
  assert.equal(codeDeRefus(null), null);
});
