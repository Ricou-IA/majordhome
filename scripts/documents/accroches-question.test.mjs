// node --test scripts/documents/accroches-question.test.mjs — maillage de « Demander à la documentation » (tranche 3).
// Accroches d'une question (alarmes, concepts, composants des appareils) et fusion des passages maillés après les
// passages trouvés. Module pur ; les deux derniers tests lisent les sources de l'edge (pas d'exécution).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAILLAGE, accrochesDeLaQuestion, fusionnerMaillage } from '../../src/lib/documents/accrochesQuestion.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');

// Forme rendue par public.rag_accroches_appareils (20261210_1).
const ACCROCHES = {
  alarmes: [
    { cle: 'micronova_a5', electronique: 'micronova', code_cle: 'A5', alias: ['Alarme 5'] },
    { cle: 'micronova_a4', electronique: 'micronova', code_cle: 'A4', alias: [] },
    { cle: 'micronova_e101', electronique: 'micronova', code_cle: 'E101', alias: [] },
    { cle: 'micronova_a1', electronique: 'micronova', code_cle: 'A1', alias: ['A1'] },
  ],
  concepts: [
    { cle: 'ne_s_allume_pas', mots: ["ne s'allume pas", 'allumage impossible'] },
    { cle: 'ramonage', mots: ['ramonage'] },
    { cle: 'vide', mots: ['', 'de'] },
  ],
  composants: [
    { cle: 'bougie', alias: ["bougie d'allumage", 'résistance'] },
  ],
};
const alarmes = (q, a = ACCROCHES) => accrochesDeLaQuestion(q, a).alarmes;
const concepts = (q, a = ACCROCHES) => accrochesDeLaQuestion(q, a).concepts;

test('alarme reconnue par son code tel qu\'écrit : « A05 sur mon LODI »', () => {
  assert.deepEqual(accrochesDeLaQuestion('A05 sur mon LODI', ACCROCHES), { alarmes: ['micronova_a5'], concepts: [], composants: [] });
  assert.deepEqual(alarmes('le code a-05 revient'), ['micronova_a5']);
  assert.deepEqual(alarmes('Que veut dire E101 ?'), ['micronova_e101']);
  assert.deepEqual(alarmes('code E 101 au démarrage'), ['micronova_e101']);
});

test('alarme reconnue par un alias : « alarme 5 »', () => {
  assert.deepEqual(alarmes('alarme 5'), ['micronova_a5']);
  assert.deepEqual(alarmes('ALARME 5 !'), ['micronova_a5']);
  assert.deepEqual(alarmes('alarme 50'), []);
  // le nombre se compare aussi sans ses zéros en tête
  assert.deepEqual(alarmes('alarme 05 au démarrage'), ['micronova_a5']);
  assert.deepEqual(alarmes('alarme 005'), ['micronova_a5']);
  assert.deepEqual(alarmes('alarme 0'), []);
});

test('code collé : accepté sauf près d\'un mot de format (« format A4 » ne rend rien)', () => {
  assert.deepEqual(alarmes('A5 sur mon LODI'), ['micronova_a5']);
  assert.deepEqual(alarmes('voyant A5 allumé'), ['micronova_a5']);
  assert.deepEqual(alarmes('panne A4'), ['micronova_a4']);
  assert.deepEqual(alarmes('le poêle affiche A4'), ['micronova_a4']);
  assert.deepEqual(alarmes('A4 s\'affiche à l\'écran'), ['micronova_a4']);
  assert.deepEqual(alarmes('format A4'), []);
  assert.deepEqual(alarmes('imprimer en A4'), []);
  assert.deepEqual(alarmes('section A5'), []);
  assert.deepEqual(alarmes('il y a une erreur dans le format papier A4'), []);
  const avecE1 = { ...ACCROCHES, alarmes: [...ACCROCHES.alarmes, { cle: 'micronova_e1', electronique: 'micronova', code_cle: 'E1', alias: [] }] };
  assert.deepEqual(alarmes('classe E1', avecE1), []);
  assert.deepEqual(alarmes('étiquette énergie A4'), []);
  // le mot de format doit être proche (trois mots au plus)
  assert.deepEqual(alarmes('format de la notice, le poêle affiche E1', avecE1), ['micronova_e1']);
  // un alias qui est lui-même un code suit la même règle
  assert.deepEqual(alarmes('feuille A1'), []);
  assert.deepEqual(alarmes('code A1'), ['micronova_a1']);
  // mots coupés aussi sur « : »
  assert.deepEqual(alarmes('Alarme:A5'), ['micronova_a5']);
});

test('code en deux mots : lettres en majuscules, jamais un mot courant (« il y a 5 bips » ne rend rien)', () => {
  assert.deepEqual(alarmes('le message clignote, il y a 5 bips'), []);
  assert.deepEqual(alarmes('il y a 5 bips'), []);
  assert.deepEqual(alarmes('erreur A 4'), []); // « A » seul est aussi le verbe : jamais lu en deux mots
  assert.deepEqual(alarmes('code e 101'), []); // minuscules
  assert.deepEqual(alarmes('code E 101 au démarrage'), ['micronova_e101']);
  assert.deepEqual(alarmes('page E 101'), []);
});

test('jamais un code lu dans un numéro de section', () => {
  assert.deepEqual(alarmes('voir le paragraphe 5.A5 de la notice'), []);
  assert.deepEqual(alarmes('alarme au § 3.A4'), []);
  assert.deepEqual(alarmes('alarme A5.'), ['micronova_a5']); // un point de fin de phrase n'est pas une section
});

test('un même code sur deux cartes : les deux alarmes', () => {
  const a = { ...ACCROCHES, alarmes: [...ACCROCHES.alarmes, { cle: 'lx_a5', electronique: 'lx', code_cle: 'A5', alias: [] }] };
  assert.deepEqual(alarmes('A05', a), ['micronova_a5', 'lx_a5']);
});

test('concept reconnu par ses mots, racine sans accent : « le poêle ne s\'allume pas »', () => {
  assert.deepEqual(concepts('le poêle ne s\'allume pas'), ['ne_s_allume_pas']);
  assert.deepEqual(concepts('Le poêle NE S’ALLUME PAS depuis hier'), ['ne_s_allume_pas']);
  assert.deepEqual(concepts('allumage impossibles'), ['ne_s_allume_pas']);
  assert.deepEqual(concepts('les ramonages du conduit'), ['ramonage']);
  // des mots en désordre ou incomplets ne suffisent pas
  assert.deepEqual(concepts('pas allumé, ne démarre pas'), []);
  assert.deepEqual(concepts('allumage'), []);
  // un mot de moins de trois lettres n'accroche rien
  assert.deepEqual(concepts('de la fumée'), []);
});

test('composant reconnu par un alias', () => {
  assert.deepEqual(accrochesDeLaQuestion('changer la bougie d\'allumage', ACCROCHES).composants, ['bougie']);
  assert.deepEqual(accrochesDeLaQuestion('la RESISTANCE chauffe', ACCROCHES).composants, ['bougie']);
});

test('entrées absentes ou mal formées : rien, jamais une erreur', () => {
  const vide = { alarmes: [], concepts: [], composants: [] };
  assert.deepEqual(accrochesDeLaQuestion('A05', null), vide);
  assert.deepEqual(accrochesDeLaQuestion(null, ACCROCHES), vide);
  assert.deepEqual(accrochesDeLaQuestion('A05', { alarmes: [null, { cle: 'x' }, { code_cle: 'A5' }], concepts: 'non' }), vide);
  assert.deepEqual(accrochesDeLaQuestion('A05 et A5', ACCROCHES).alarmes, ['micronova_a5']); // sans doublon
});

// ── Fusion ───────────────────────────────────────────────────────────────────────────────────────────────────
const trouve = (id, doc, extra = {}) => ({
  passage_id: id, document_id: doc, couche: 'commune', titre: `Titre ${doc}`, document_type: 'notice', page_debut: 1, page_fin: 1,
  titre_section: null, contenu: `contenu ${id}`, similarite: 0.8, score: 1, provenance: 'vector', bucket: 'documents-communs',
  storage_path: `${doc}.pdf`, ...extra,
});
const maille = (id, doc, accroche = 'micronova_a5', nature = 'alarme') => ({
  passage_id: id, document_id: doc, page_debut: 4, page_fin: 4, titre_section: 'Alarmes', contenu: `maillé ${id}`,
  similarite: 0.6, accroche, accroche_nature: nature,
});

test('réglages du maillage : 6 par alarme, 12 au total', () => {
  assert.equal(MAILLAGE.parAlarme, 6);
  assert.equal(MAILLAGE.total, 12);
});

test('sans maillé : identique aux trouvés', () => {
  const t = [trouve('a', 'd1'), trouve('b', 'd2')];
  assert.deepEqual(fusionnerMaillage(t, []), t);
  assert.deepEqual(fusionnerMaillage(t, null), t);
});

test('trouvés en tête, maillés ensuite sans doublon, provenance « maillage »', () => {
  const t = [trouve('a', 'd1'), trouve('b', 'd2')];
  const m = [maille('a', 'd1'), maille('c', 'd1'), maille('c', 'd1'), maille('d', 'd9', 'ne_s_allume_pas', 'concept')];
  const f = fusionnerMaillage(t, m);
  assert.deepEqual(f.map((l) => l.passage_id), ['a', 'b', 'c', 'd']);
  assert.equal(f[0], t[0]); // un trouvé reste tel quel, même s'il est aussi maillé
  assert.equal(f[2].provenance, 'maillage');
  assert.equal(f[2].accroche, 'micronova_a5');
  assert.equal(f[2].accroche_nature, 'alarme');
  assert.equal(f[3].accroche_nature, 'concept');
  // un maillé d'un document trouvé reprend ses champs de document ; d'un autre document, rien n'est inventé
  assert.equal(f[2].titre, 'Titre d1');
  assert.equal(f[2].storage_path, 'd1.pdf');
  assert.equal(f[2].bucket, 'documents-communs');
  assert.equal(f[3].titre, null);
  assert.equal(f[3].storage_path, null);
  assert.equal(f[2].page_debut, 4);
  assert.equal(f[2].similarite, 0.6);
});

test('champs de source rendus par la base : repris tels quels, même pour un document non trouvé', () => {
  const avecSource = { ...maille('x', 'd9'), couche: 'commune', titre: 'Procédure Micronova', document_type: 'procedure',
    bucket: 'documents-communs', storage_path: 'etag_abc.pdf' };
  const [, f] = fusionnerMaillage([trouve('a', 'd1')], [avecSource]);
  assert.deepEqual([f.couche, f.titre, f.document_type, f.bucket, f.storage_path],
    ['commune', 'Procédure Micronova', 'procedure', 'documents-communs', 'etag_abc.pdf']);
  // ceux de la base priment sur ceux d'un trouvé du même document
  const [, g] = fusionnerMaillage([trouve('a', 'd1')], [{ ...avecSource, document_id: 'd1', titre: 'Titre base' }]);
  assert.equal(g.titre, 'Titre base');
  assert.equal(g.storage_path, 'etag_abc.pdf');
});

test('la nature de l\'accroche vient de accroche_nature, jamais de la clé', () => {
  const f = fusionnerMaillage([], [
    { ...maille('x', 'd1', 'micronova_a5'), accroche_nature: undefined },
    maille('y', 'd1', 'ramonage', 'alarme'),
    { ...maille('z', 'd1'), accroche_nature: 'autre' },
  ]);
  assert.deepEqual(f.map((l) => l.accroche_nature), [null, 'alarme', null]);
});

test('au plus 12 maillés ajoutés (ou la borne donnée) ; lignes illisibles écartées', () => {
  const t = [trouve('a', 'd1')];
  const m = Array.from({ length: 20 }, (_, i) => maille(`m${i}`, 'd1'));
  assert.equal(fusionnerMaillage(t, m).length, 1 + 12);
  assert.equal(fusionnerMaillage(t, m, { total: 3 }).length, 1 + 3);
  assert.equal(fusionnerMaillage(t, [null, {}, { passage_id: 'p', document_id: 'd' }, { ...maille('q', 'd'), contenu: '' }]).length, 1);
});

test('un passage maillé cité devient une source de la réponse, avec son titre et son fichier', async () => {
  const { elargirPassages, verifierReponseQuestion, reponseAGarder } = await import('../../src/lib/documents/reponseQuestion.js');
  const m = { ...maille('b', 'd9'), titre: 'Procédure Micronova', document_type: 'procedure', bucket: 'documents-communs', storage_path: 'etag_m.pdf' };
  // même chaîne que documents-repondre : fusion → élargissement → liste numérotée donnée au modèle
  const lignes = elargirPassages(fusionnerMaillage([trouve('a', 'd1')], [m]), new Map()).lignes;
  const passages = lignes.map((l, i) => ({
    rang: i + 1, passageId: l.passage_id, documentId: l.document_id, titre: l.titre ?? 'Document', typeDocument: l.document_type,
    pageDebut: l.page_debut, pageFin: l.page_fin, section: l.titre_section, contenu: l.contenu,
    bucket: l.bucket, chemin: l.storage_path, appareils: [],
  }));
  const v = verifierReponseQuestion({ reponse: 'r', rien_trouve: false, d_apres_la_fiche: false, citations: [2, 3], etapes: [] },
    { nbPassages: passages.length, avecContexte: false });
  assert.deepEqual(v.citations, [2]); // le maillé (rang 2) est accepté, le rang 3 n'existe pas
  const [source] = reponseAGarder(v, passages, { modele: 'x' }).sources;
  assert.equal(source.documentId, 'd9');
  assert.equal(source.titre, 'Procédure Micronova');
  assert.equal(source.bucket, 'documents-communs');
  assert.equal(source.chemin, 'etag_m.pdf');
});

test('élargissement d\'un document court ouvert par un maillé : ni provenance ni accroche recopiées', async () => {
  const { elargirPassages } = await import('../../src/lib/documents/reponseQuestion.js');
  const m = { ...maille('d9-1', 'd9'), titre: 'Guide des alarmes', storage_path: 'g.pdf', bucket: 'documents-communs' };
  const lignes = fusionnerMaillage([trouve('a', 'd1')], [m]);
  const complet = [0, 1, 2].map((i) => ({ passage_id: `d9-${i}`, document_id: 'd9', page_debut: i + 1, page_fin: i + 1, titre_section: null, contenu: `c${i}` }));
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map([['d9', complet]]));
  assert.deepEqual(elargis, ['d9']);
  const parId = new Map(sortie.map((l) => [l.passage_id, l]));
  // le passage maillé lui-même garde son accroche
  assert.equal(parId.get('d9-1').provenance, 'maillage');
  assert.equal(parId.get('d9-1').accroche, 'micronova_a5');
  for (const id of ['d9-0', 'd9-2']) {
    const l = parId.get(id);
    assert.equal(l.provenance, 'elargissement');
    assert.equal('accroche' in l, false);
    assert.equal('accroche_nature' in l, false);
    assert.equal(l.titre, 'Guide des alarmes'); // les champs du document, eux, sont repris
    assert.equal(l.storage_path, 'g.pdf');
  }
});

// ── Edge documents-repondre (lecture des sources) ─────────────────────────────────────────────────────────────
test('edge : maillage au jeton de la personne, seulement pour un client ou un modèle, entre la recherche et l\'élargissement', () => {
  const s = lire('supabase/functions/documents-repondre/index.ts');
  assert.match(s, /user\.rpc\("rag_accroches_appareils"/);
  assert.match(s, /user\.rpc\("rag_passages_mailles"/);
  assert.doesNotMatch(s, /admin\.rpc\("rag_accroches_appareils"|admin\.rpc\("rag_passages_mailles"/);
  assert.match(s, /if \(p\.clientId \|\| p\.equipmentModelId\)/);
  const i = (m) => s.indexOf(m);
  const accroches = i('user.rpc("rag_accroches_appareils"');
  const mailles = i('user.rpc("rag_passages_mailles"');
  assert.ok(i('rechercherPassages(') < accroches && accroches < i('accrochesDeLaQuestion('));
  assert.ok(i('accrochesDeLaQuestion(') < mailles && mailles < i('fusionnerMaillage('));
  assert.ok(i('fusionnerMaillage(') < i('documentsAElargir(') && i('fusionnerMaillage(') < i('elargirPassages('));
  for (const ligne of s.split('\n').filter((l) => l.includes('console.'))) assert.doesNotMatch(ligne, /question|reponse|contexte|contenu/i, ligne);
});

test('recherche partagée : rend le vecteur de la question', () => {
  const s = lire('supabase/functions/_shared/documents/recherche.ts');
  assert.match(s, /vecteur: number\[\] \| null/);
  assert.equal((s.match(/\bvecteur, /g) || []).length >= 2, true);
});

// ------------------------------------------------------------------------------- alarmes reconnues par leur message
const MESSAGES = {
  alarmes: [
    { cle: 'invicta_granules_no_pellet', electronique: 'invicta_granules', code_cle: 'MSG:no pellet', alias: [] },
    { cle: 'invicta_granules_thermostat', electronique: 'invicta_granules', code_cle: 'MSG:thermostat', alias: ['ALARME THERMOSTAT'] },
    { cle: 'invicta_granules_pressostat', electronique: 'invicta_granules', code_cle: 'MSG:pressostat', alias: [] },
    { cle: 'invicta_granules_allum_rate', electronique: 'invicta_granules', code_cle: 'MSG:allum rate', alias: [] },
    { cle: 'invicta_granules_deblocage', electronique: 'invicta_granules', code_cle: 'MSG:deblocage', alias: [] },
  ],
  concepts: [],
  composants: [{ cle: 'thermostat_securite', alias: ['thermostat'] }],
};
const msg = (q) => accrochesDeLaQuestion(q, MESSAGES).alarmes;

test('message en MAJUSCULES comme à l\'afficheur : « mon poêle affiche NO PELLET »', () => {
  assert.deepEqual(msg('mon poêle affiche NO PELLET'), ['invicta_granules_no_pellet']);
  assert.deepEqual(msg('NO PELLET au démarrage'), ['invicta_granules_no_pellet']);
  assert.deepEqual(msg('Que veut dire ALLUM. RATÉ ?'), ['invicta_granules_allum_rate']);
  assert.deepEqual(msg('il marque ALLUM RATE depuis hier'), ['invicta_granules_allum_rate']);
});

test('message en minuscules : seulement près d\'un mot d\'alarme (trois mots au plus)', () => {
  assert.deepEqual(msg('le thermostat est cassé'), []);
  assert.deepEqual(msg('comment changer le pressostat'), []);
  assert.deepEqual(msg('le poêle est en deblocage'), []);
  assert.deepEqual(msg('mon poêle affiche no pellet'), ['invicta_granules_no_pellet']);
  assert.deepEqual(msg('alarme pressostat au démarrage'), ['invicta_granules_pressostat']);
  assert.deepEqual(msg('message deblocage à l’écran'), ['invicta_granules_deblocage']);
  assert.deepEqual(msg('Le voyant clignote et il y a écrit allum raté'), []); // « écrit » n'est pas un mot d'alarme, voyant trop loin
  assert.deepEqual(msg('erreur no pellet'), ['invicta_granules_no_pellet']);
  assert.deepEqual(msg('le pressostat, il est sale, je pense, et la vis est bloquée'), []);
});

test('l\'écran affiche THERMOSTAT : l\'alarme ; « le thermostat est cassé » : rien (le composant seul)', () => {
  assert.deepEqual(msg('l\'écran affiche THERMOSTAT'), ['invicta_granules_thermostat']);
  assert.deepEqual(accrochesDeLaQuestion('le thermostat est cassé', MESSAGES), { alarmes: [], concepts: [], composants: ['thermostat_securite'] });
  // l'alias « ALARME THERMOSTAT » reste un nom : il se lit en minuscules
  assert.deepEqual(msg('j’ai une alarme thermostat'), ['invicta_granules_thermostat']);
});

test('un message en partie en majuscules n\'est pas « comme à l\'afficheur »', () => {
  assert.deepEqual(msg('il y a No Pellet sur le poêle'), []);
  assert.deepEqual(msg('NO pellet sur le poêle'), []);
});

test('relecture : un message d\'un seul mot exige un mot d\'alarme proche, les majuscules ne suffisent pas', () => {
  const kcc = { ...MESSAGES, alarmes: [...MESSAGES.alarmes, { cle: 'invicta_granules_kcc', electronique: 'invicta_granules', code_cle: 'MSG:kcc', alias: [] }] };
  assert.deepEqual(accrochesDeLaQuestion('comment étalonner le KCC ?', kcc).alarmes, []);
  assert.deepEqual(accrochesDeLaQuestion('le poêle affiche KCC', kcc).alarmes, ['invicta_granules_kcc']);
  assert.deepEqual(msg('il y a PRESSOSTAT sur le poêle'), []);
  assert.deepEqual(msg('DEBLOCAGE sur mon poêle'), []);
  assert.deepEqual(msg('l\'écran affiche THERMOSTAT'), ['invicta_granules_thermostat']);
});

test('relecture : une question sans aucune minuscule ne vaut pas « comme à l\'afficheur »', () => {
  assert.deepEqual(msg('LE POELE EST EN PANNE, THERMOSTAT A CHANGER ?'), []);
  assert.deepEqual(msg('NO PELLET SUR LE POELE'), []);
  // un mot d'alarme proche suffit toujours
  assert.deepEqual(msg('MON POELE AFFICHE NO PELLET'), ['invicta_granules_no_pellet']);
});

test('relecture : panne, défaut et code ne font pas lire un message ; indique et marqué, si', () => {
  assert.deepEqual(msg('le thermostat est en panne'), []);
  assert.deepEqual(msg('code de déblocage de la vis'), []);
  assert.deepEqual(msg('défaut pressostat'), []);
  assert.deepEqual(msg('il est marqué no pellet'), ['invicta_granules_no_pellet']);
  assert.deepEqual(msg('le poêle indique thermostat'), ['invicta_granules_thermostat']);
  // la règle des codes est inchangée : « panne A4 » rend toujours l'alarme A4
  assert.deepEqual(alarmes('panne A4'), ['micronova_a4']);
});
