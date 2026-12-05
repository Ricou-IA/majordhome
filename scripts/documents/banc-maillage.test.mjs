// Banc du maillage (scripts/documents/banc-maillage.mjs) et échantillon d'enrichissement
// (scripts/documents/echantillon-enrichissement.mjs) : règles pures, jeu de questions, --dry-run sans appel réseau.
// Aucun de ces tests n'appelle la base ni un service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  CARACTERES_PAR_JETON, COUCHES_EDGE, caracteresConsigne, coutDuMaillage, enLectureSeule, lireJeuMaillage,
  passagesPourConsigne, rappelDocumentaire, resumerMaillage, sqlAccroches, sqlPassagesDesDocuments, sqlPassagesMailles,
  trouvesCommeLEdge,
} from './banc-maillage-regles.mjs';
import { accrochesDeLaQuestion } from '../../src/lib/documents/accrochesQuestion.js';
import { cleAlarme } from '../../src/lib/documents/identification.js';
import { lireTaille, rendreEchantillon, sqlCompte, sqlDetails, sqlTirage } from './echantillon-enrichissement-regles.mjs';

const ici = path.dirname(fileURLToPath(import.meta.url));
const lireJson = (f) => JSON.parse(fs.readFileSync(path.resolve(ici, f), 'utf8'));
const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
const USER = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const DOC = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const ligne = (id, doc, titre, contenu, extra = {}) => ({
  passage_id: id, document_id: doc, titre, document_type: 'notice', page_debut: 3, page_fin: 3,
  titre_section: null, contenu, score: 0.5, provenance: 'vector', ...extra,
});

// ------------------------------------------------------------------------------------------------------ le jeu
test('le jeu du maillage se valide : une dizaine de questions Invicta, attendus vides, rien de validé', () => {
  const jeu = lireJson('./data/banc-maillage.json');
  const questions = lireJeuMaillage(jeu);
  assert.ok(questions.length >= 8 && questions.length <= 14, `${questions.length} questions`);
  assert.equal(jeu.valide_par_eric, false);
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length, 'identifiants uniques');
  for (const q of questions) {
    assert.equal(q.appareil.marque, 'INVICTA');
    assert.ok(q.appareil.modele.length > 0);
    assert.deepEqual(q.documentsAttendus, []);
    assert.equal(q.valide, false);
  }
  // l'alarme 5 du LODI sous les trois écritures : technicien, afficheur Micronova, code que la règle ne lit pas
  const textes = questions.map((q) => q.question);
  assert.ok(textes.includes('alarme 5 sur un LODI'));
  assert.ok(textes.includes('AL5 sur un LODI'));
  assert.ok(textes.includes('A05 sur un LODI'));
  // jamais un client stocké dans le jeu
  assert.doesNotMatch(JSON.stringify(jeu), /client_id|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
});

test('les questions d\'alarme du jeu accrochent ce que leur note annonce (alarmes Micronova amorcées)', () => {
  const ref = lireJson('./data/reference-alarmes-invicta.json');
  // comme rag_accroches_appareils : les alarmes de la carte du LODI (Micronova) seulement, code_cle = clé posée par la base
  const alarmes = ref.alarmes.filter((a) => a.electronique === 'micronova')
    .map((a) => ({ cle: a.cle, code_cle: cleAlarme(a.code), alias: a.alias }));
  const parId = Object.fromEntries(lireJeuMaillage(lireJson('./data/banc-maillage.json')).map((q) => [q.id, q.question]));
  const accroche = (id) => accrochesDeLaQuestion(parId[id], { alarmes }).alarmes;
  assert.deepEqual(accroche('lodi-alarme-5-technicien'), ['micronova_al5']);
  assert.deepEqual(accroche('lodi-alarme-al5-afficheur'), ['micronova_al5']);
  assert.deepEqual(accroche('lodi-alarme-a05'), [], '« A05 » n\'est pas « AL5 » : ce que la règle ne reconnaît pas');
  assert.deepEqual(accroche('lodi-allumage-rate'), ['micronova_al5']);
  assert.deepEqual(accroche('lodi-manquant-depression'), ['micronova_al8']);
});

test('un jeu mal formé est refusé, question par question', () => {
  const q = { id: 'a', question: 'q', appareil: { marque: 'INVICTA', modele: 'LODI 10' }, documents_attendus: [], valide_par_eric: false };
  assert.throws(() => lireJeuMaillage({ questions: [] }), /aucune question/);
  assert.throws(() => lireJeuMaillage({ questions: [q, { ...q }] }), /deux fois/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, id: 'A b' }] }), /identifiant/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, question: ' ' }] }), /question vide/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, appareil: null }] }), /marque et un modèle/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, appareil: { marque: 'INVICTA' } }] }), /marque et un modèle/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, documents_attendus: 'LODI' }] }), /documents_attendus/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, documents_attendus: ['LODI', ''] }] }), /documents_attendus/);
  assert.throws(() => lireJeuMaillage({ questions: [{ ...q, client_id: CLIENT }] }), /client/);
  const [lu] = lireJeuMaillage({ questions: [{ ...q, documents_attendus: [' Notice LODI '], valide_par_eric: true }] });
  assert.deepEqual(lu.documentsAttendus, ['Notice LODI']);
  assert.equal(lu.valide, true);
});

// ---------------------------------------------------------------------------------------------------- le rappel
test('rappel documentaire : 2 attendus dont 1 rendu = 0,5 ; sans attendu, non noté', () => {
  const lignes = [ligne('p1', DOC(1), 'NUOVA NOLA-LODI 7-10.pdf', 'x'), ligne('p2', DOC(2), 'Notice DATURA', 'y')];
  assert.deepEqual(rappelDocumentaire(['lodi', 'Micronova N100'], lignes),
    { attendus: 2, presents: 1, manquants: ['Micronova N100'], rappel: 0.5 });
  assert.equal(rappelDocumentaire(['LODI', 'datura'], lignes).rappel, 1);
  assert.deepEqual(rappelDocumentaire([], lignes), { attendus: 0, presents: 0, manquants: [], rappel: null });
  // un passage sans titre ne compte pour aucun document
  assert.equal(rappelDocumentaire(['lodi'], [ligne('p3', DOC(3), null, 'z')]).rappel, 0);
});

// ------------------------------------------------------------------------------------------- le coût ajouté
test('coût du maillage : passages ajoutés et longueur ajoutée à la consigne, mesurés par la même consigne que l\'edge', () => {
  const sans = [ligne('p1', DOC(1), 'Notice LODI', 'a'.repeat(100))];
  const maille = ligne('p9', DOC(2), 'Micronova N100 Depannage', 'b'.repeat(300), { provenance: 'maillage', accroche: 'micronova_al5' });
  const avec = [...sans, maille];
  const cout = coutDuMaillage({ question: 'AL5 sur un LODI', sans, avec, modele: 'claude-haiku-5-5' });
  assert.equal(cout.passagesAjoutes, 1);
  const attendu = caracteresConsigne('AL5 sur un LODI', avec) - caracteresConsigne('AL5 sur un LODI', sans);
  assert.equal(cout.caracteresAjoutes, attendu);
  assert.ok(cout.caracteresAjoutes > 300, 'le contenu du passage et son en-tête');
  assert.equal(cout.jetonsAjoutes, Math.ceil(attendu / CARACTERES_PAR_JETON));
  assert.ok(cout.coutUsdAjoute > 0);
  // sans maillé : rien d'ajouté
  assert.deepEqual(coutDuMaillage({ question: 'q', sans, avec: sans, modele: 'claude-haiku-5-5' }),
    { passagesAjoutes: 0, caracteresAjoutes: 0, jetonsAjoutes: 0, coutUsdAjoute: 0 });
  // modèle sans tarif : coût inconnu, jamais 0
  assert.equal(coutDuMaillage({ question: 'q', sans, avec, modele: 'inconnu' }).coutUsdAjoute, null);
});

test('la consigne mesurée est celle de l\'edge : passages numérotés, titre « Document » à défaut', () => {
  const passages = passagesPourConsigne([ligne('p1', DOC(1), null, 'texte', { titre_section: 'Alarmes' })]);
  assert.deepEqual(passages[0], {
    rang: 1, passageId: 'p1', documentId: DOC(1), titre: 'Document', typeDocument: 'notice', pageDebut: 3, pageFin: 3,
    section: 'Alarmes', contenu: 'texte', bucket: null, chemin: null, appareils: [],
  });
  assert.ok(caracteresConsigne('q', []) > 0, 'consigne et question, même sans passage');
});

test('trouvés comme l\'edge : triés par score, PASSAGES_MAX au plus', () => {
  const lignes = Array.from({ length: 12 }, (_, i) => ligne(`p${i}`, DOC(1), 'T', 'c', { score: i / 100 }));
  const t = trouvesCommeLEdge(lignes);
  assert.equal(t.length, 8);
  assert.equal(t[0].passage_id, 'p11');
  assert.deepEqual(COUCHES_EDGE, ['commune', 'entreprise', 'dossier']);
});

test('résumé : rappel moyen avec et sans maillage sur les seules questions notées, coût moyen sur toutes', () => {
  const r = resumerMaillage([
    { rappelSans: { rappel: 0.5 }, rappelAvec: { rappel: 1 }, cout: { passagesAjoutes: 2, caracteresAjoutes: 900, jetonsAjoutes: 300, coutUsdAjoute: 0.0003 } },
    { rappelSans: { rappel: null }, rappelAvec: { rappel: null }, cout: { passagesAjoutes: 0, caracteresAjoutes: 0, jetonsAjoutes: 0, coutUsdAjoute: 0 } },
    { rappelSans: { rappel: 0 }, rappelAvec: { rappel: 0 }, cout: { passagesAjoutes: 4, caracteresAjoutes: 2100, jetonsAjoutes: 700, coutUsdAjoute: 0.0007 } },
  ]);
  assert.equal(r.questions, 3);
  assert.equal(r.notees, 2);
  assert.equal(r.rappelSans, 0.25);
  assert.equal(r.rappelAvec, 0.5);
  assert.equal(r.avecMaillage, 2);
  assert.equal(r.passagesAjoutesMoyen, 2);
  assert.equal(r.caracteresAjoutesMoyen, 1000);
  assert.equal(r.caracteresAjoutesMax, 2100);
  assert.equal(r.jetonsAjoutesMoyen, Math.round(1000 / 3));
  assert.deepEqual(resumerMaillage([]).rappelSans, null);
});

// ------------------------------------------------------------------------------------------------ les requêtes
test('lecture seule : la transaction passe en lecture seule, puis l\'identité, puis le rôle de la personne', () => {
  const env = enLectureSeule('SELECT 1', { userId: USER });
  const instructions = env.split(';\n').map((s) => s.trim());
  assert.match(instructions[0], /set_config\('transaction_read_only', 'on', true\)/);
  assert.match(instructions[1], /set_config\('request\.jwt\.claims', '\{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"\}', true\)/);
  assert.match(instructions[1], /set_config\('request\.jwt\.claim\.sub', '11111111-1111-4111-8111-111111111111', true\)/);
  assert.equal(instructions[2], 'SET LOCAL ROLE authenticated');
  assert.equal(instructions[3], 'SELECT 1');
  // sans identité (lecture de service : résolution de l'appareil) : lecture seule quand même, ni rôle ni jeton
  const service = enLectureSeule('SELECT 2');
  assert.match(service, /transaction_read_only/);
  assert.doesNotMatch(service, /ROLE|jwt/);
  assert.throws(() => enLectureSeule('SELECT 1', { userId: "x'; DROP" }), /identifiant/);
  assert.throws(() => enLectureSeule('DELETE FROM a'), /lecture/);
  assert.throws(() => enLectureSeule('SELECT 1; DELETE FROM a'), /lecture/);
});

test('accroches et passages maillés : mêmes paramètres que l\'edge, rien d\'interpolé sans contrôle', () => {
  const a = sqlAccroches({ orgId: ORG, clientId: CLIENT });
  assert.match(a, /public\.rag_accroches_appareils\(p_org_id := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'::uuid, p_client_id := '22222222-2222-4222-8222-222222222222'::uuid, p_equipment_model_id := NULL\)/);
  assert.throws(() => sqlAccroches({ orgId: ORG, clientId: 'x' }), /identifiant/);

  const m = sqlPassagesMailles({
    orgId: ORG, alarmes: ['micronova_al5'], concepts: ["poele_granules_allumage"], documentIds: [DOC(1)],
    vecteur: [0.5, -0.25], modele: 'openai/text-embedding-3-small', parAlarme: 6, total: 12,
  });
  assert.match(m, /public\.rag_passages_mailles\(/);
  assert.match(m, /p_alarmes := ARRAY\['micronova_al5'\]::text\[\]/);
  assert.match(m, /p_concepts := ARRAY\['poele_granules_allumage'\]::text\[\]/);
  assert.match(m, /p_document_ids := ARRAY\['00000000-0000-4000-8000-000000000001'::uuid\]::uuid\[\]/);
  assert.match(m, /p_vecteur := '\[0\.5,-0\.25\]'::public\.vector/);
  assert.match(m, /p_par_alarme := 6, p_total := 12/);
  const vide = sqlPassagesMailles({ orgId: ORG, alarmes: [], concepts: [], documentIds: [], vecteur: null, modele: 'm', parAlarme: 6, total: 12 });
  assert.match(vide, /p_alarmes := ARRAY\[\]::text\[\]/);
  assert.match(vide, /p_vecteur := NULL/);
  assert.throws(() => sqlPassagesMailles({ orgId: ORG, alarmes: ["x'); DROP"], concepts: [], documentIds: [], vecteur: null, modele: 'm', parAlarme: 6, total: 12 }), /clé/);
  assert.throws(() => sqlPassagesMailles({ orgId: ORG, alarmes: [], concepts: [], documentIds: ['x'], vecteur: null, modele: 'm', parAlarme: 6, total: 12 }), /identifiant/);
  assert.throws(() => sqlPassagesMailles({ orgId: ORG, alarmes: [], concepts: [], documentIds: [], vecteur: [1, 'a'], modele: 'm', parAlarme: 6, total: 12 }), /vecteur/);

  const d = sqlPassagesDesDocuments({ documentIds: [DOC(1), DOC(2)], passagesMax: 15 });
  assert.match(d, /public\.rag_passages_des_documents\(ARRAY\['00000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-4000-8000-000000000002'::uuid\]::uuid\[\], 15\)/);
  for (const r of [a, m, d]) assert.doesNotMatch(r, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
});

// ------------------------------------------------------------------------------------------------ --dry-run
// Préchargement qui remplace fetch : tout appel réseau arrête le script avec le code 7.
const SANS_RESEAU = `data:text/javascript,${encodeURIComponent("globalThis.fetch = () => { process.stderr.write('APPEL_RESEAU'); process.exit(7); };")}`;
const lancer = (script, args) => spawnSync(process.execPath, ['--import', SANS_RESEAU, path.resolve(ici, script), ...args], {
  encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? '' }, timeout: 30_000,
});

test('banc du maillage --dry-run : liste les questions, aucun appel, aucun jeton lu', () => {
  const r = lancer('banc-maillage.mjs', ['--dry-run', '--env', 'n-existe-pas.env']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /APPEL_RESEAU/);
  assert.match(r.stdout, /A05 sur un LODI/);
  assert.match(r.stdout, /AL5 sur un LODI/);
  assert.match(r.stdout, /Aucun appel fait/);
  // la règle des accroches ne lit pas « A05 » comme l'afficheur Micronova « AL5 » : c'est ce que le banc mesure
  assert.match(r.stdout, /attendus non validés/i);
});

test('échantillon --dry-run : dit ce qu\'il lirait, aucun appel', () => {
  const r = lancer('echantillon-enrichissement.mjs', ['--dry-run', '--taille', '50', '--env', 'n-existe-pas.env']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /APPEL_RESEAU/);
  assert.match(r.stdout, /50 passages/);
  assert.match(r.stdout, /Aucun appel fait/);
});

// ------------------------------------------------------------------------------------------------ l'échantillon
test('échantillon : taille bornée, tirage borné, couche commune et génération active seulement', () => {
  assert.equal(lireTaille(undefined), 50);
  assert.equal(lireTaille('20'), 20);
  for (const x of ['0', '201', 'abc', '5.5']) assert.throws(() => lireTaille(x), /taille/);
  const compte = sqlCompte();
  assert.match(compte, /count\(\*\)/);
  assert.match(compte, /generation_active/);
  assert.match(compte, /couche = 'commune'/);
  // petit volume : tri au hasard ; grand volume : tirage d'abord (jamais un tri de toute la table)
  const petit = sqlTirage({ taille: 50, total: 1200 });
  assert.match(petit, /ORDER BY random\(\)\s+LIMIT 50/);
  assert.doesNotMatch(petit, /TABLESAMPLE/);
  const grand = sqlTirage({ taille: 50, total: 100_000 });
  assert.match(grand, /TABLESAMPLE BERNOULLI \(0\.2\)/);
  assert.match(grand, /LIMIT 50/);
  assert.throws(() => sqlTirage({ taille: 0, total: 10 }), /taille/);
});

test('échantillon : détails de 200 passages au plus, identifiants contrôlés, cibles posées et à valider', () => {
  const ids = [DOC(1), DOC(2)];
  const s = sqlDetails(ids);
  assert.match(s, /'00000000-0000-4000-8000-000000000001'::uuid/);
  assert.match(s, /statut IN \('posee', 'a_valider'\)/);
  assert.match(s, /rag_passage_concepts/);
  assert.match(s, /rag_passage_references/);
  assert.match(s, /rag_passage_questions/);
  assert.match(s, /couche = 'commune'/);
  assert.doesNotMatch(s, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  assert.throws(() => sqlDetails(['x']), /identifiant/);
  assert.throws(() => sqlDetails(Array.from({ length: 201 }, () => DOC(1))), /200/);
  assert.equal(sqlDetails([]), null);
});

test('échantillon : le rendu Markdown dit tout ce qu\'on relit, sans rien inventer', () => {
  const md = rendreEchantillon({
    horodatage: '2026-12-05-1200', taille: 50, total: 3,
    lignes: [{
      passage_id: DOC(1), titre: 'Micronova N100 Depannage', document_type: 'procedure', page_debut: 4, page_fin: 5,
      titre_section: 'Alarmes', contenu: 'AL5 : allumage raté | vider le brûleur',
      cibles: [{ nature: 'alarme', cible: 'micronova_al5', statut: 'posee', origine: 'lecture', confiance: 'haute', raison: null },
        { nature: 'modele', cible: 'invicta_lodi_10', statut: 'a_valider', origine: 'lecture', confiance: 'basse', raison: 'lecture' }],
      concepts: [{ cle: 'poele_granules_allumage', libelle: 'Allumage' }],
      references: ['1049200300'], questions: ['Que faire après une alarme AL5 ?'],
    }, {
      passage_id: DOC(2), titre: 'Notice', document_type: 'notice', page_debut: 1, page_fin: 1, titre_section: null,
      contenu: 'Sommaire', cibles: [], concepts: [], references: [], questions: [],
    }],
  });
  assert.match(md, /# Échantillon d'enrichissement — 2026-12-05-1200/);
  assert.match(md, /2 passages tirés sur 3 passages enrichis \(50 demandés\)/);
  assert.match(md, /Micronova N100 Depannage · p\. 4-5 · Alarmes/);
  assert.match(md, /Posées : alarme `micronova_al5` \(lecture, haute\)/);
  assert.match(md, /À valider : modele `invicta_lodi_10` \(lecture, basse ; lecture\)/);
  assert.match(md, /Concepts : `poele_granules_allumage` \(Allumage\)/);
  assert.match(md, /Références : 1049200300/);
  assert.match(md, /- Que faire après une alarme AL5 \?/);
  assert.match(md, /Posées : aucune/);
  assert.match(md, /Questions types : aucune/);
  assert.match(md, /> AL5 : allumage raté \| vider le brûleur/);
});
