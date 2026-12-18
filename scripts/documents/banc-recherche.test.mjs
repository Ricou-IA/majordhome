// Règles du banc de recherche (scripts/documents/banc-recherche-regles.mjs) : jeu de questions, notation, résumé,
// requête envoyée à la base. Le banc lui-même (banc-recherche.mjs) n'appelle rien dans ces tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { noterQuestion, questionsDuBanc, resumer, sqlAppareil, sqlRecherche } from './banc-recherche-regles.mjs';

const ici = path.dirname(fileURLToPath(import.meta.url));
const lire = (f) => JSON.parse(fs.readFileSync(path.resolve(ici, f), 'utf8'));

const passage = (titre, debut, fin, provenance = 'les_deux') => ({ titre, page_debut: debut, page_fin: fin, provenance });

test('le jeu = les questions du banc de la notice + les questions propres à la recherche', () => {
  const notice = lire('../ia/data/banc-notice.json');
  const propres = lire('./data/banc-recherche.json');
  const questions = questionsDuBanc(notice, propres);
  assert.equal(questions.length, notice.questions.length + propres.questions.length);
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length, 'identifiants uniques');
  const vitre = questions.find((q) => q.id === 'antaya-vitre');
  assert.deepEqual(
    { page: vitre.page, documentContient: vitre.documentContient, absent: vitre.absent, valide: vitre.valide },
    { page: 5, documentContient: 'Notice', absent: false, valide: false },
  );
  assert.match(vitre.equipmentModelId, /^[0-9a-f-]{36}$/);
  // les deux questions-référence du plan : une référence seule, un modèle nommé — sans filtre d'appareil
  const reference = questions.find((q) => q.question === '1251114300');
  const modele = questions.find((q) => q.question === 'Lodi 10 vitre');
  assert.ok(reference && modele);
  assert.equal(reference.equipmentModelId, null);
  assert.equal(modele.equipmentModelId, null);
});

test('une question dont la réponse est absente de la notice n\'est pas notée', () => {
  const note = noterQuestion({ page: null, documentContient: 'Notice', absent: true }, [passage('Notice.pdf', 1, 2)]);
  assert.deepEqual(note, { controle: 'aucun', trouve: null, rang: null, provenance: null });
});

test('page attendue : trouvée à une page près, dans le bon document, au premier rang qui convient', () => {
  const q = { page: 41, documentContient: 'LODI', absent: false };
  const passages = [
    passage('Notice DATURA 6-9.pdf', 40, 42),          // bonne page, mauvais document
    passage('NUOVA NOLA-LODI 7-10.pdf', 12, 13),       // bon document, mauvaise page
    passage('nuova nola-lodi 7-10.pdf', 42, 43, 'mots'), // page 41 à une page près
    passage('NUOVA NOLA-LODI 7-10.pdf', 41, 41),
  ];
  assert.deepEqual(noterQuestion(q, passages), { controle: 'page', trouve: true, rang: 3, provenance: 'mots' });
  assert.deepEqual(noterQuestion(q, passages.slice(0, 2)), { controle: 'page', trouve: false, rang: null, provenance: null });
  // deux pages d'écart : pas trouvé
  assert.equal(noterQuestion(q, [passage('NUOVA NOLA-LODI 7-10.pdf', 43, 44)]).trouve, false);
});

test('sans page attendue, on contrôle le document ; sans document non plus, rien', () => {
  const passages = [passage('Notice DATURA 6-9.pdf', 1, 1), passage('NUOVA NOLA-LODI 7-10.pdf', 5, 5, 'vecteurs')];
  assert.deepEqual(noterQuestion({ page: null, documentContient: 'lodi', absent: false }, passages),
    { controle: 'document', trouve: true, rang: 2, provenance: 'vecteurs' });
  assert.equal(noterQuestion({ page: null, documentContient: '', absent: false }, passages).controle, 'aucun');
  // une page attendue sans document : la page seule fait foi
  assert.equal(noterQuestion({ page: 5, documentContient: '', absent: false }, passages).rang, 2);
});

test('résumé : taux et rang réciproque moyen sur les seules questions contrôlées', () => {
  const r = resumer([
    { id: 'a', valide: false, note: { controle: 'page', trouve: true, rang: 1 } },
    { id: 'b', valide: true, note: { controle: 'page', trouve: true, rang: 4 } },
    { id: 'c', valide: false, note: { controle: 'document', trouve: false, rang: null } },
    { id: 'd', valide: false, note: { controle: 'aucun', trouve: null, rang: null } },
  ]);
  assert.equal(r.questions, 4);
  assert.equal(r.controlees, 3);
  assert.equal(r.trouvees, 2);
  assert.equal(r.taux, 2 / 3);
  assert.equal(r.mrr, (1 + 0.25 + 0) / 3);
  assert.equal(r.nonValidees, 3);
  assert.deepEqual(resumer([]), { questions: 0, controlees: 0, trouvees: 0, taux: null, mrr: null, nonValidees: 0 });
});

test('la requête : une seule instruction, l\'utilisateur posé avant l\'appel, rien d\'interpolé sans contrôle', () => {
  const base = {
    userId: '11111111-1111-4111-8111-111111111111', orgId: '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1',
    modele: 'openai/text-embedding-3-small', vecteur: [0.25, -0.5], requeteMots: '"lodi" OR "l\'union"', nombre: 8,
    equipmentModelId: null, poidsCommune: 1, seuil: 0.35,
  };
  const requete = sqlRecherche(base);
  assert.equal(requete.trim().split(';').filter((x) => x.trim()).length, 1, 'une seule instruction (transaction implicite)');
  assert.match(requete, /set_config\('request\.jwt\.claims'/);
  assert.match(requete, /public\.rag_rechercher\(/);
  assert.match(requete, /'\[0\.25,-0\.5\]'::public\.vector/);
  assert.match(requete, /'"lodi" OR "l''union"'/, 'apostrophe doublée');
  assert.match(requete, /p_equipment_model_id := NULL/);
  assert.doesNotMatch(requete, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  // vecteur absent : recherche par mots seule
  assert.match(sqlRecherche({ ...base, vecteur: null }), /p_vecteur := NULL/);
  assert.doesNotMatch(requete, /p_genre/);
  assert.match(sqlRecherche({ ...base, genre: 'regles' }), /p_genre := 'regles'/);
  assert.throws(() => sqlRecherche({ ...base, genre: "x' OR 1=1" }), /genre invalide/);
  assert.match(sqlRecherche({ ...base, equipmentModelId: '6aa03593-0000-4000-8000-000000000000' }), /p_equipment_model_id := '6aa03593-0000-4000-8000-000000000000'::uuid/);
  // tout identifiant est contrôlé, tout nombre est un nombre
  assert.throws(() => sqlRecherche({ ...base, userId: "x'; DROP TABLE a; --" }), /identifiant/);
  assert.throws(() => sqlRecherche({ ...base, equipmentModelId: 'pas-un-uuid' }), /identifiant/);
  assert.throws(() => sqlRecherche({ ...base, vecteur: [0.1, 'x'] }), /vecteur/);
  assert.throws(() => sqlRecherche({ ...base, nombre: '8; DROP' }), /nombre/);
});

test('clientId : refusé s il n est pas un identifiant, présent dans la requête sinon, NULL par défaut', () => {
  const base = {
    userId: '11111111-1111-4111-8111-111111111111', orgId: '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1',
    modele: 'm', vecteur: null, requeteMots: 'a', nombre: 8, equipmentModelId: null, poidsCommune: 1, seuil: 0.35,
  };
  assert.match(sqlRecherche(base), /p_client_id := NULL/);
  assert.match(sqlRecherche({ ...base, clientId: '22222222-2222-4222-8222-222222222222' }), /p_client_id := '22222222-2222-4222-8222-222222222222'::uuid/);
  assert.throws(() => sqlRecherche({ ...base, clientId: "x'; DROP TABLE a; --" }), /identifiant/);
});

test('une question à « appareil » (sans equipment_model_id) passe la validation du jeu', () => {
  const propres = lire('./data/banc-recherche.json');
  const questions = questionsDuBanc(lire('../ia/data/banc-notice.json'), propres);
  const parAppareil = questions.filter((q) => q.appareil);
  assert.ok(parAppareil.length >= 5);
  for (const q of parAppareil) {
    assert.equal(q.equipmentModelId, null);
    assert.equal(q.valide, false, 'attendu non validé');
    // un document attendu est permis (C814), mais toujours avec sa page
    if (q.documentContient) assert.ok(Number.isInteger(q.page) && q.page > 0, q.id);
    else assert.equal(q.page, null);
  }
  assert.ok(questions.some((q) => q.question === 'Blade, alarme A03' && q.appareil.marque === 'EDILKAMIN'));
  // le jeu d'avant est inchangé : aucune question antérieure ne porte « appareil »
  assert.ok(questions.filter((q) => !q.appareil).length >= 20);
  // exclusifs, et marque + modèle obligatoires
  assert.throws(() => questionsDuBanc({}, { questions: [{ id: 'x', question: 'q', equipment_model_id: 'a', appareil: { marque: 'A', modele: 'B' } }] }), /exclusifs/);
  assert.throws(() => questionsDuBanc({}, { questions: [{ id: 'x', question: 'q', appareil: { marque: 'A' } }] }), /marque et un modèle/);
});

test('la résolution de l appareil : une lecture bornée par organisation, ref_cle_nom des deux côtés', () => {
  const requete = sqlAppareil({ orgId: '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', marque: "EDILKAMIN", modele: "l'Iris+" });
  assert.match(requete, /c\.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'::uuid/);
  assert.match(requete, /ref_cle_nom\(e\.brand\) = majordhome\.ref_cle_nom\('EDILKAMIN'\)/);
  assert.match(requete, /'l''Iris\+'/);
  assert.match(requete, /ORDER BY c\.id\s+LIMIT 1/);
  assert.doesNotMatch(requete, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
  assert.throws(() => sqlAppareil({ orgId: 'x', marque: 'A', modele: 'B' }), /identifiant/);
  assert.throws(() => sqlAppareil({ orgId: '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1', marque: ' ', modele: 'B' }), /appareil/);
});
