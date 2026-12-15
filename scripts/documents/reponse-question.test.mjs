// scripts/documents/reponse-question.test.mjs — règles de la question à la documentation (module pur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSAGES_MAX, MAX_TOKENS_QUESTION, APPAREILS_PAR_SOURCE_MAX, CODES_QUESTION, OUTIL_REPONSE_QUESTION,
  validerDemande, decisionAppel, construireConsigneQuestion, verifierReponseQuestion, sourcesDeLaReponse,
  reponseAGarder, reponseSansModele, creditsMaxQuestion, phraseAppareils,
} from '../../src/lib/documents/reponseQuestion.js';

const UUID = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
const P = (n) => Array.from({ length: n }, (_, i) => ({ rang: i + 1, passageId: `p${i}`, documentId: i < 2 ? 'd1' : `d${i}`,
  titre: 'Notice', typeDocument: 'notice', pageDebut: 10 + i, pageFin: 10 + i, section: null, contenu: `texte ${i}`,
  bucket: 'documents-communs', chemin: `etag_${i}.pdf`, appareils: ['INVICTA Lodi 10'] }));

test('constantes de la spec', () => {
  assert.equal(PASSAGES_MAX, 8);
  assert.equal(APPAREILS_PAR_SOURCE_MAX, 5);
  assert.ok(Number.isInteger(MAX_TOKENS_QUESTION) && MAX_TOKENS_QUESTION > 0);
});

test('validerDemande : client et modèle ensemble refusés', () => {
  assert.deepEqual(validerDemande({ org_id: UUID, question: 'x', client_id: UUID, equipment_model_id: UUID }), { ok: false, code: 'identifiant_invalide' });
  assert.equal(validerDemande({ org_id: UUID, question: ' ' }).code, 'question_requise');
  assert.equal(validerDemande({ org_id: UUID, question: 'a'.repeat(501) }).code, 'question_trop_longue');
});

test('validerDemande : identifiants stricts, question rognée', () => {
  assert.equal(validerDemande(null).code, 'identifiant_invalide');
  assert.equal(validerDemande({ org_id: 'abc', question: 'x' }).code, 'identifiant_invalide');
  assert.equal(validerDemande({ org_id: UUID, question: 'x', client_id: "1' or 1=1" }).code, 'identifiant_invalide');
  assert.deepEqual(validerDemande({ org_id: UUID, question: '  Quel diamètre ?  ', client_id: UUID }), {
    ok: true, params: { orgId: UUID, question: 'Quel diamètre ?', clientId: UUID, equipmentModelId: null },
  });
  assert.equal(validerDemande({ org_id: UUID, question: 'a'.repeat(500) }).ok, true);
});

test('decisionAppel', () => {
  assert.equal(decisionAppel({ passages: P(1), clientId: null, contexteVide: true }), 'appeler');
  assert.equal(decisionAppel({ passages: [], clientId: null, contexteVide: true }), 'rien_documentation');
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: false }), 'appeler');
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: true }), 'rien_a_lire');
});

test('decisionAppel : une fiche illisible n\'est jamais « rien à lire »', () => {
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: true, ficheIncomplete: true }), 'fiche_indisponible');
  // quelque chose à lire malgré tout : on appelle (la consigne dit que la fiche est incomplète)
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: false, ficheIncomplete: true }), 'appeler');
  assert.equal(decisionAppel({ passages: P(1), clientId: 'c', contexteVide: true, ficheIncomplete: true }), 'appeler');
  assert.ok(CODES_QUESTION.fiche_indisponible);
});

test('consigne : une fiche incomplète est dite au modèle', () => {
  const t = (o) => construireConsigneQuestion({ question: 'Q ?', passages: P(1), ...o }).blocs.map((b) => b.text).join('\n');
  assert.match(t({ contexte: 'Contrat\n- actif', ficheIncomplete: true }), /Fiche du client \(incomplète/);
  assert.match(t({ contexte: '', ficheIncomplete: true }), /Fiche du client \(incomplète/);
  assert.doesNotMatch(t({ contexte: 'Contrat\n- actif' }), /incomplète/);
  assert.doesNotMatch(t({ contexte: '' }), /Fiche du client/);
});

test('decisionAppel : passages absents ou mal formés = aucun passage', () => {
  assert.equal(decisionAppel({ passages: null, clientId: null, contexteVide: true }), 'rien_documentation');
  assert.equal(decisionAppel({ passages: undefined, clientId: 'c', contexteVide: true }), 'rien_a_lire');
});

test('verifier : citations hors des passages retirées, doublons retirés', () => {
  const v = verifierReponseQuestion({ reponse: 'Conduit de 80 mm.', rien_trouve: false, citations: [2, 2, 0, -1, 9, 1.5, 1], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 3, avecContexte: false });
  assert.deepEqual(v.citations, [2, 1]);
  assert.equal(v.sansSource, false);
});

test('verifier : sans citation valable ni fiche ⇒ sans source vérifiée', () => {
  const v = verifierReponseQuestion({ reponse: 'Oui.', rien_trouve: false, citations: [7], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 3, avecContexte: false });
  assert.equal(v.sansSource, true);
});

test('verifier : d_apres_la_fiche ignoré sans contexte ; rien_trouve vide les citations', () => {
  assert.equal(verifierReponseQuestion({ reponse: 'x', rien_trouve: false, citations: [], d_apres_la_fiche: true, etapes: [] }, { nbPassages: 0, avecContexte: false }).dApresLaFiche, false);
  assert.deepEqual(verifierReponseQuestion({ reponse: '', rien_trouve: true, citations: [1], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 2, avecContexte: false }).citations, []);
});

test('verifier : réponse d’après la fiche seule n’est pas « sans source »', () => {
  const v = verifierReponseQuestion({ reponse: 'Il a un Lodi 10.', rien_trouve: false, citations: [], d_apres_la_fiche: true, etapes: [] }, { nbPassages: 0, avecContexte: true });
  assert.equal(v.ok, true);
  assert.equal(v.dApresLaFiche, true);
  assert.equal(v.sansSource, false);
});

test('verifier : rien_trouve ⇒ ni fiche, ni étapes, ni « sans source »', () => {
  const v = verifierReponseQuestion({ reponse: 'Je ne sais pas.', rien_trouve: true, citations: [1], d_apres_la_fiche: true, etapes: ['a'] }, { nbPassages: 2, avecContexte: true });
  assert.deepEqual([v.rienTrouve, v.citations, v.dApresLaFiche, v.etapes, v.sansSource], [true, [], false, [], false]);
});

test('verifier : forme non respectée ⇒ ok false', () => {
  assert.equal(verifierReponseQuestion('du texte', { nbPassages: 1, avecContexte: false }).ok, false);
  assert.equal(verifierReponseQuestion('du texte', { nbPassages: 1, avecContexte: false }).brut, 'du texte');
  assert.equal(verifierReponseQuestion({ reponse: '', rien_trouve: false, citations: [], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 1, avecContexte: false }).ok, false);
  assert.equal(verifierReponseQuestion(null, { nbPassages: 1, avecContexte: false }).ok, false);
  assert.equal(verifierReponseQuestion({ reponse: 'x', rien_trouve: 'non', citations: [], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 1, avecContexte: false }).ok, false);
  assert.equal(verifierReponseQuestion({ reponse: 'x', rien_trouve: false, citations: '1', d_apres_la_fiche: false, etapes: [] }, { nbPassages: 1, avecContexte: false }).ok, false);
});

test('verifier : étapes gardées en texte, vides retirées', () => {
  const v = verifierReponseQuestion({ reponse: 'Voici.', rien_trouve: false, citations: [1], d_apres_la_fiche: false, etapes: [' Couper le courant ', '', 3, 'Ouvrir la trappe'] }, { nbPassages: 1, avecContexte: false });
  assert.deepEqual(v.etapes, ['Couper le courant', 'Ouvrir la trappe']);
});

test('sources : une par document et page, cinq appareils au plus', () => {
  const p = P(3); p[0].appareils = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const s = sourcesDeLaReponse([1, 2, 1], p);
  assert.equal(s.length, 2);
  assert.equal(s[0].appareils.length, 5);
  assert.equal(s[0].pages, 'p. 10');
});

test('sources : même document, même page citée deux fois = une source ; citation inconnue ignorée', () => {
  const p = P(2); p[1].pageDebut = 10; p[1].pageFin = 10;
  const s = sourcesDeLaReponse([1, 2, 5], p);
  assert.equal(s.length, 1);
  assert.deepEqual(Object.keys(s[0]).sort(), ['appareils', 'bucket', 'chemin', 'documentId', 'pageDebut', 'pages', 'titre', 'typeDocument']);
  assert.equal(s[0].pageDebut, 10);
  assert.equal(s[0].bucket, 'documents-communs');
});

test('consigne : passages numérotés, appareils nommés, aucun prix', () => {
  const { system, blocs } = construireConsigneQuestion({ question: 'Quel diamètre ?', passages: P(2), contexte: '' });
  const tout = system + blocs.map((b) => b.text).join('\n');
  assert.match(tout, /\[Passage 1\]/); assert.match(tout, /INVICTA Lodi 10/); assert.match(tout, /p\. 10/);
  assert.doesNotMatch(tout, /prix d.achat|marge/i);
});

test('consigne : contenu entier du passage, cinq appareils au plus, fiche après les passages', () => {
  const p = P(1); p[0].contenu = 'x'.repeat(1900); p[0].appareils = ['A1', 'B2', 'C3', 'D4', 'E5', 'F6'];
  const { blocs } = construireConsigneQuestion({ question: 'Quel diamètre ?', passages: p, contexte: 'Appareils\n- Poêle INVICTA Lodi 10' });
  const tout = blocs.map((b) => b.text).join('\n');
  assert.ok(tout.includes('x'.repeat(1900)));
  assert.match(tout, /E5/); assert.doesNotMatch(tout, /F6/);
  assert.ok(tout.indexOf('Fiche du client') > tout.indexOf('[Passage 1]'));
  assert.ok(tout.includes('Quel diamètre ?'));
  for (const b of blocs) assert.equal(b.type, 'text');
});

test('consigne : sans passage ni fiche, pas de titre orphelin', () => {
  const { blocs } = construireConsigneQuestion({ question: 'Bonjour ?', passages: [], contexte: '' });
  const tout = blocs.map((b) => b.text).join('\n');
  assert.doesNotMatch(tout, /Fiche du client|\[Passage/);
});

test('outil strict : tous les champs requis, aucun type union', () => {
  const s = OUTIL_REPONSE_QUESTION.input_schema;
  assert.equal(OUTIL_REPONSE_QUESTION.name, 'repondre');
  assert.equal(OUTIL_REPONSE_QUESTION.strict, true);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
  assert.deepEqual(Object.keys(s.properties).sort(), ['citations', 'd_apres_la_fiche', 'etapes', 'reponse', 'rien_trouve']);
  assert.doesNotMatch(JSON.stringify(s), /anyOf|oneOf|"null"/);
});

test('reponseAGarder : forme rangée, sources calculées, rien d’autre', () => {
  const v = verifierReponseQuestion({ reponse: 'Conduit de 80 mm.', rien_trouve: false, citations: [1], d_apres_la_fiche: true, etapes: [] }, { nbPassages: 2, avecContexte: true });
  const r = reponseAGarder(v, P(2), { modele: 'claude-haiku-5-5' });
  assert.deepEqual(Object.keys(r).sort(), ['d_apres_la_fiche', 'etapes', 'modele', 'rien_trouve', 'sans_source', 'sources', 'texte']);
  assert.equal(r.texte, 'Conduit de 80 mm.');
  assert.equal(r.sources.length, 1);
  assert.equal(r.modele, 'claude-haiku-5-5');
  assert.equal(r.d_apres_la_fiche, true);
});

test('reponseSansModele : même forme, rien trouvé, aucun modèle', () => {
  for (const d of ['rien_documentation', 'rien_a_lire']) {
    const r = reponseSansModele(d);
    assert.deepEqual(Object.keys(r).sort(), ['d_apres_la_fiche', 'etapes', 'modele', 'rien_trouve', 'sans_source', 'sources', 'texte']);
    assert.equal(r.rien_trouve, true); assert.deepEqual(r.sources, []); assert.equal(r.modele, null);
    assert.ok(r.texte.length > 0);
  }
  assert.notEqual(reponseSansModele('rien_documentation').texte, reponseSansModele('rien_a_lire').texte);
});

test('creditsMaxQuestion : au moins 1, croît avec la taille', () => {
  const a = creditsMaxQuestion({ caracteres: 1000, maxTokens: 1200, modele: 'claude-haiku-5-5' });
  const b = creditsMaxQuestion({ caracteres: 400000, maxTokens: 1200, modele: 'claude-sonnet-5-5' });
  assert.ok(a >= 1 && b > a);
  assert.ok(creditsMaxQuestion({ caracteres: 0, maxTokens: 0, modele: 'modele-inconnu' }) >= 1);
});

test('CODES_QUESTION : chaque code a sa phrase', () => {
  for (const c of ['module_ferme', 'non_autorise', 'question_requise', 'question_trop_longue', 'identifiant_invalide', 'client_introuvable', 'credits_epuises', 'ia_indisponible', 'reponse_illisible', 'recherche_indisponible', 'action_inconnue', 'question_introuvable']) {
    assert.ok(CODES_QUESTION[c] && CODES_QUESTION[c].length < 120, c);
  }
});

test('consigne : une liste demandée part élément par élément, complète, avec son document (recette 2026-12-04)', () => {
  const { system } = construireConsigneQuestion({ question: 'Donne-moi la liste des codes erreurs', passages: P(2), contexte: '' });
  assert.match(system, /liste/);
  assert.match(system, /chaque élément va dans « etapes »/);
  assert.match(system, /TOUS les éléments/);
  assert.match(system, /documents différents/);
  assert.match(OUTIL_REPONSE_QUESTION.input_schema.properties.etapes.description, /liste demandée/);
});

test('consigne : « d_apres_la_fiche » = la réponse rapporte une information de la fiche, pas « la fiche a dit quel appareil » (recette A702)', () => {
  const { system } = construireConsigneQuestion({ question: 'Que faire ?', passages: P(2), contexte: 'Appareil : X' });
  assert.match(system, /rapporte une information lue sur la fiche/);
  assert.match(system, /ne suffit pas/);
  assert.doesNotMatch(system, /quand la réponse s’en sert/);
  assert.match(OUTIL_REPONSE_QUESTION.input_schema.properties.d_apres_la_fiche.description, /rapporte une information lue sur la fiche/);
});

// ── État des appareils (référence commune) ──────────────────────────────────────────────────────────────────────
const APP = { libelle: 'Edilkamin Blade', reconnu: true, ref_libelle: 'Edilkamin Blade', serie_connue: true, cartes: ['Micronova'], cartes_incertaines: false };

test('phraseAppareils : appareil reconnu, carte sûre', () => {
  assert.equal(phraseAppareils({ appareils: [APP] }), '« Edilkamin Blade » = Edilkamin Blade, carte Micronova.');
});

test('phraseAppareils : carte incertaine, série inconnue ou connue', () => {
  const a = { ...APP, serie_connue: false, cartes: ['Micronova', 'Sit'], cartes_incertaines: true };
  assert.equal(phraseAppareils({ appareils: [a] }),
    '« Edilkamin Blade » = Edilkamin Blade : carte Micronova ou Sit, numéro de série inconnu. Si la réponse dépend de la carte, dis-le.');
  assert.equal(phraseAppareils({ appareils: [{ ...a, serie_connue: true }] }),
    '« Edilkamin Blade » = Edilkamin Blade : carte Micronova ou Sit. Si la réponse dépend de la carte, dis-le.');
});

test('phraseAppareils : appareil reconnu dont la référence ne connaît aucune carte : aucune mention de carte', () => {
  const a = { ...APP, cartes: [], cartes_incertaines: false };
  assert.equal(phraseAppareils({ appareils: [a] }), '« Edilkamin Blade » = Edilkamin Blade.');
  assert.equal(phraseAppareils({ appareils: [{ ...a, cartes: undefined }] }), '« Edilkamin Blade » = Edilkamin Blade.');
});

test('phraseAppareils : appareil non reconnu', () => {
  const a = { libelle: 'KELLY 9kW', reconnu: false, ref_libelle: null, serie_connue: false, cartes: [], cartes_incertaines: false };
  assert.equal(phraseAppareils({ appareils: [a] }), '« KELLY 9kW » : modèle non reconnu dans la référence, ses documents peuvent manquer.');
});

test('phraseAppareils : une ligne par appareil, rien à dire = chaîne vide', () => {
  assert.equal(phraseAppareils({ appareils: [APP, APP] }).split('\n').length, 2);
  assert.equal(phraseAppareils(null), '');
  assert.equal(phraseAppareils(undefined), '');
  assert.equal(phraseAppareils({ appareils: [] }), '');
  assert.equal(phraseAppareils({}), '');
});

test('construireConsigneQuestion : sans appareils, identique à avant ; avec, un bloc avant la question', () => {
  const base = { question: 'Q ?', passages: P(2), contexte: 'Appareils\n- x' };
  const avant = construireConsigneQuestion(base);
  assert.deepEqual(construireConsigneQuestion({ ...base, appareils: '' }), avant);
  assert.deepEqual(construireConsigneQuestion({ ...base, appareils: undefined }), avant);
  const avec = construireConsigneQuestion({ ...base, appareils: phraseAppareils({ appareils: [APP] }) });
  assert.equal(avec.blocs.length, avant.blocs.length + 1);
  assert.equal(avec.system, avant.system);
  assert.match(avec.blocs.at(-2).text, /^Appareils\n« Edilkamin Blade »/);
  assert.equal(avec.blocs.at(-1).text, 'Question : Q ?');
  assert.deepEqual(avec.blocs.filter((b) => !b.text.startsWith('Appareils\n')), avant.blocs);
});

test('consigne (R806) : sans client, ne parle d’aucune fiche ; avec client, règles de la fiche', async () => {
  const { consigneQuestion } = await import('../../src/lib/documents/reponseQuestion.js');
  const sans = consigneQuestion({ avecFiche: false });
  const avec = consigneQuestion({ avecFiche: true });
  assert.doesNotMatch(sans.replace('ne parle d’aucune fiche', ''), /fiche du client|la fiche/);
  assert.match(sans, /Aucun client n’est en jeu/);
  assert.match(avec, /fiche du client sert à savoir de quel appareil/);
  // Le cas est déduit de l'appel : client en jeu (avecFiche), fiche fournie ou fiche incomplète.
  const sys = (o) => construireConsigneQuestion({ question: 'Q ?', passages: P(1), contexte: '', ...o }).system;
  assert.equal(sys({}), sans);
  assert.equal(sys({ avecFiche: true }), avec);
  assert.equal(sys({ contexte: 'Contrat\n- actif' }), avec);
  assert.equal(sys({ ficheIncomplete: true }), avec);
});

test('consigne (R805, R809) : deux natures de documentation, absence dite des passages consultés', async () => {
  const { consigneQuestion } = await import('../../src/lib/documents/reponseQuestion.js');
  for (const avecFiche of [false, true]) {
    const c = consigneQuestion({ avecFiche });
    assert.match(c, /règles du métier \(réglementation, normes, DTU/);
    assert.match(c, /documentation des fabricants/);
    assert.match(c, /Je n’ai pas trouvé ce point dans les passages consultés/);
    assert.match(c, /Ne dis jamais que la documentation ne contient pas/);
    assert.match(c, /signale l’écart/);
    assert.match(c, /ne parle ni « du passage »/);
  }
});

test('réponses sans modèle : jamais « rien dans la documentation » (R809)', async () => {
  const { reponseSansModele } = await import('../../src/lib/documents/reponseQuestion.js');
  for (const d of ['rien_documentation', 'rien_a_lire']) {
    assert.match(reponseSansModele(d).texte, /La recherche n’a trouvé aucun passage/);
    assert.doesNotMatch(reponseSansModele(d).texte, /Rien dans la documentation|Ni la documentation/);
  }
});

test('R805, R811 : chaque passage dit la nature de son document et l’édition qui le remplace', () => {
  const [p] = P(1);
  const avec = (o) => construireConsigneQuestion({ question: 'Q ?', passages: [{ ...p, ...o }], contexte: '' });
  const t = avec({ autorite: 1, remplacePar: 'AFIK-2 - NF EN 50292 (avril 2023)' }).blocs.map((b) => b.text).join('\n');
  assert.match(t, /\[Nature : réglementation ou norme\]/);
  assert.match(t, /\[Édition remplacée par : AFIK-2 - NF EN 50292 \(avril 2023\)\]/);
  const sans = avec({}).blocs.map((b) => b.text).join('\n');
  assert.doesNotMatch(sans, /\[Nature|Édition remplacée/);
  assert.match(avec({ autorite: 4 }).blocs.map((b) => b.text).join('\n'), /\[Nature : documentation du fabricant\]/);
  const { system } = avec({});
  assert.match(system, /texte de plus haut niveau/);
  assert.match(system, /édition remplacée/);
});

test('R805 : la règle du métier se lit avant la notice, sans changer les numéros cités', () => {
  const p = (rang, titre, autorite) => ({ rang, passageId: `p${rang}`, documentId: `d${rang}`, titre, contenu: 'x', autorite, appareils: [] });
  const passages = [p(1, 'Notice', 4), p(2, 'Sans nature', null), p(3, 'Guide', 2), p(4, 'Arrêté A', 1), p(5, 'Arrêté B', 1)];
  const { blocs } = construireConsigneQuestion({ question: 'q', passages, contexte: '' });
  assert.deepEqual([...blocs[0].text.matchAll(/\[Passage (\d)\]/g)].map((m) => m[1]), ['4', '5', '3', '1', '2']);
  assert.deepEqual(passages.map((x) => x.rang), [1, 2, 3, 4, 5]);
});
