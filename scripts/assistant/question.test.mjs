// Tests des règles de la question et de la réponse du modèle (src/lib/assistant/question.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CODES_ASSISTANT } from '../../src/lib/assistant/codes.js';
import {
  QUESTION_MAX, ECHANGES_MAX, RESERVE_CREDITS, MAX_TOKENS, validerQuestion, OUTIL_REPONSE, construireDemande,
  lireReponseModele, nettoyerErreurSql, codeDeRefus, natureErreurLecture, messageErreurBase, REFUS_DE_LA_LECTURE,
  corrigeable, erreurPourCorrection, precedentsRetenus,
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

// ── Relecture indépendante de l'edge (2026-12-04) ──────────────────────────────────────────────────────────────────

test('nettoyerErreurSql : une valeur qui contient elle-même des guillemets est masquée en entier', () => {
  const m = nettoyerErreurSql({ code: '22P02', message: 'invalid input syntax for type integer: "SARL "Les Tilleuls" Dupont"' });
  assert.ok(!m.includes('Tilleuls') && !m.includes('Dupont') && !m.includes('SARL'), m);
  const m2 = nettoyerErreurSql({ code: '22P02', message: `invalid input syntax for type integer: "O'Brien dit "Bob" Martin"` });
  assert.ok(!m2.includes('Bob') && !m2.includes('Brien') && !m2.includes('Martin'), m2);
  assert.ok(m2.includes('invalid input syntax'));
});

test('nettoyerErreurSql : hors erreurs de valeur (22) et de requête (42), le code seul part au modèle', () => {
  // le message d'un RAISE d'une fonction appelée par une vue peut citer une valeur SANS guillemets
  assert.equal(nettoyerErreurSql({ code: 'P0001', message: 'client Dupont introuvable' }), 'P0001 : requête refusée');
  assert.equal(nettoyerErreurSql({ code: '21000', message: 'more than one row returned by a subquery used as an expression' }), '21000 : requête refusée');
  assert.ok(nettoyerErreurSql({ code: '42703', message: 'column x does not exist' }).includes('does not exist'));
});

test('natureErreurLecture : refus connu, erreur de la requête, ou panne', () => {
  assert.equal(natureErreurLecture({ code: '42501', message: 'compte_non_admis' }), 'refus');
  assert.equal(natureErreurLecture({ code: '57014', message: 'canceling statement due to statement timeout' }), 'refus');
  assert.equal(natureErreurLecture({ code: '42703', message: 'column x does not exist' }), 'sql');
  assert.equal(natureErreurLecture({ code: '22P02', message: 'invalid input syntax' }), 'sql');
  assert.equal(natureErreurLecture({ code: '21000', message: 'more than one row' }), 'sql');
  assert.equal(natureErreurLecture({ code: '25006', message: 'cannot execute INSERT in a read-only transaction' }), 'sql');
  assert.equal(natureErreurLecture({ code: 'P0001', message: 'x' }), 'sql');
  // ce que le modèle ne peut pas corriger : jeton expiré, fonction absente du cache, réseau, base indisponible
  assert.equal(natureErreurLecture({ code: 'PGRST301', message: 'JWT expired' }), 'panne');
  assert.equal(natureErreurLecture({ code: 'PGRST202', message: 'Could not find the function' }), 'panne');
  assert.equal(natureErreurLecture({ code: '', message: 'TypeError: fetch failed' }), 'panne');
  assert.equal(natureErreurLecture({ message: '<html>502</html>' }), 'panne');
  assert.equal(natureErreurLecture({ code: '53300', message: 'too many connections' }), 'panne');
  assert.equal(natureErreurLecture({ code: '08006', message: 'connection failure' }), 'panne');
  assert.equal(natureErreurLecture({ code: 'XX000', message: 'internal error' }), 'panne');
  assert.equal(natureErreurLecture({ code: '42501', message: 'permission denied for function assistant_base_lire' }), 'panne');
  assert.equal(natureErreurLecture({ code: '42501', message: 'permission denied for table clients' }), 'sql');
  assert.equal(natureErreurLecture(null), 'panne');
});

test('validerQuestion : les caractères de contrôle sont retirés (un caractère nul ferait refuser le rangement)', () => {
  assert.deepEqual(validerQuestion('Combien\u0000 de\u0007 clients ?'), { ok: true, question: 'Combien de clients ?' });
  assert.deepEqual(validerQuestion('ligne 1\nligne 2'), { ok: true, question: 'ligne 1\nligne 2' });
  assert.deepEqual(validerQuestion('\u0000\u0001'), { ok: false, code: 'question_requise' });
});

test('messageErreurBase : code, message, détail et indication, pour l’administrateur seul', () => {
  assert.equal(messageErreurBase({ code: '42703', message: 'column x does not exist' }), '42703 : column x does not exist');
  assert.equal(
    messageErreurBase({ code: '42703', message: 'column x does not exist', details: null, hint: 'Perhaps you meant "y".' }),
    '42703 : column x does not exist\nIndication : Perhaps you meant "y".',
  );
  assert.equal(messageErreurBase({ code: '22P02', message: 'm', details: 'd', hint: 'h' }), '22P02 : m\nDétail : d\nIndication : h');
  assert.ok(messageErreurBase({ code: '42601', message: 'x'.repeat(5000) }).length <= 2000);
  assert.equal(messageErreurBase(null), 'erreur : ');
});

test('tout refus levé par la lecture a sa phrase', () => {
  for (const code of REFUS_DE_LA_LECTURE) assert.ok(Object.hasOwn(CODES_ASSISTANT, code), code);
  assert.ok(Object.hasOwn(CODES_ASSISTANT, 'refus_modele'));
});

// ── Relecture finale de la branche (2026-12-04) ────────────────────────────────────────────────────────────────────

test('corrigeable : une erreur de la requête ou une requête refusée par le filtre, rien d’autre', () => {
  assert.equal(corrigeable({ code: '42703', message: 'column x does not exist' }), true);
  assert.equal(corrigeable({ code: '42501', message: 'requete_refusee' }), true, 'le modèle peut réécrire une requête refusée');
  assert.equal(corrigeable({ code: '57014', message: 'canceling statement due to statement timeout' }), false);
  assert.equal(corrigeable({ code: '42501', message: 'compte_non_admis' }), false);
  assert.equal(corrigeable({ code: 'PGRST301', message: 'JWT expired' }), false);
  assert.equal(corrigeable(null), false);
});

test('erreurPourCorrection : message fixe pour une requête refusée, message nettoyé sinon', () => {
  const refus = erreurPourCorrection({ code: '42501', message: 'requete_refusee' });
  assert.match(refus, /refusée/);
  assert.match(refus, /public/);
  assert.match(refus, /point-virgule/);
  const sql = { code: '22P02', message: 'invalid input syntax for type integer: "Dupont"' };
  assert.equal(erreurPourCorrection(sql), nettoyerErreurSql(sql));
  assert.ok(!erreurPourCorrection(sql).includes('Dupont'));
});

test('precedentsRetenus : identifiants valides, sans doublon, la DERNIÈRE occurrence fait foi', () => {
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const c = '33333333-3333-4333-8333-333333333333';
  // a, b, c puis « Rejouer » de b : la question suivante s'appuie sur b, pas sur c
  assert.deepEqual(precedentsRetenus([a, b, c, b]), [a, c, b]);
  assert.deepEqual(precedentsRetenus([a.toUpperCase(), 'x', 12, null, a]), [a]);
  assert.deepEqual(precedentsRetenus('texte'), []);
  const huit = Array.from({ length: 8 }, (_, i) => `${i}0000000-0000-4000-8000-000000000000`);
  assert.deepEqual(precedentsRetenus(huit), huit.slice(-ECHANGES_MAX));
});

test('natureErreurLecture : seul le droit d’exécuter LA LECTURE est une panne', () => {
  assert.equal(natureErreurLecture({ code: '42501', message: 'permission denied for function assistant_base_lire' }), 'panne');
  // une fonction interdite citée par la requête est une erreur de la requête, pas « service injoignable »
  assert.equal(natureErreurLecture({ code: '42501', message: 'permission denied for function find_or_create_client' }), 'sql');
});

test('consigne : quote_id ne désigne qu’un devis de public.majordhome_quotes', () => {
  const { system } = construireDemande({ carteTexte: 'carte', notes: [], orgCore: 'a', orgMajordhome: 'b', aujourdhui: '2026-12-04', echanges: [], question: 'q', correction: null });
  assert.match(system, /quote_id est toujours[^;]*public.majordhome_quotes/);
  assert.match(system, /Pennylane[^.]*lead_id/);
});

test('consigne : périmètre — ni écran ni fiche ouverte, jamais demander de nommer une personne (recette 2026-12-06)', () => {
  const { system } = construireDemande({ carteTexte: 'carte', notes: [], orgCore: 'a', orgMajordhome: 'b', aujourdhui: '2026-12-06', echanges: [], question: 'q', correction: null });
  assert.match(system, /Tu ne connais ni l'écran ni la fiche/);
  assert.match(system, /recherche de l'application/);
  assert.match(system, /jamais de nommer une personne/);
});
