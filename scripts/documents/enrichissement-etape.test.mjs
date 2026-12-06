// scripts/documents/enrichissement-etape.test.mjs — étape « enrichir » de l'edge documents-ingestion, dépendances factices
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENRICHISSEMENT } from '../../src/lib/documents/enrichissement.js';
import { enrichirDocuments, natureErreur } from '../../supabase/functions/documents-ingestion/enrichissement.js';

const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';

/** Candidats d'une notice LODI (une seule carte possible : Micronova). */
const REF = {
  metier: 'poele_granules',
  cibles_document: [{ nature: 'modele', cible: 'lodi', serie_min: null, serie_max: null }],
  candidats: [
    { nature: 'modele', cle: 'lodi', libelle: 'Lodi', alias: ['lodi 2'] },
    { nature: 'electronique', cle: 'micronova', libelle: 'Micronova', alias: [] },
    { nature: 'alarme', cle: 'micronova_a5', libelle: 'Alarme A05', alias: [], electronique: 'micronova', code_cle: 'A5' },
    { nature: 'alarme', cle: 'micronova_a1', libelle: 'Alarme A01', alias: [], electronique: 'micronova', code_cle: 'A1' },
  ],
  liens_cartes: [{ modele: 'lodi', electronique: 'micronova', serie_min: null, serie_max: null }],
  concepts: [{ cle: 'allumage', famille_concept: 'fonction', libelle: 'Allumage', mots: ['allumage'] }],
};

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const passage = (n, contenu = `Passage ${n} : nettoyage du brasero.`) => ({ id: uuid(n), ordre: n, contenu });
const SEPT = Array.from({ length: 7 }, (_, i) => passage(i + 1));

const DOC2 = { id: 'doc-2', jeton: 'j-2', generation: 1, empreinte: 'etag:2', marque: 'Edilkamin', essais: 1, apporte_par_org: ORG };
const DOC = { id: 'doc-lodi', jeton: 'j-lodi', generation: 2, empreinte: 'etag:lodi', marque: 'Edilkamin', essais: 1, apporte_par_org: ORG };

/** Réponse du modèle pour un lot : deux questions par passage, rien d'autre. */
function reponsePour(blocs) {
  const ordres = blocs.slice(1).map((b) => Number(/^<passage ordre="(\d+)">/.exec(b.text)?.[1]));
  return {
    ok: true, usage: { input_tokens: 1000, output_tokens: 200 }, dureeMs: 800,
    entree: {
      passages: ordres.map((ordre) => ({
        ordre, cibles: [], concepts: [], references: [],
        questions: [`Comment nettoyer le brasero (${ordre}) ?`, `Quand nettoyer le brasero (${ordre}) ?`], justification: '',
      })),
    },
  };
}

/** Dépendances factices : chaque appel est noté dans `appels` et dans `ordre` (suite des écritures). */
function deps({ docs = [DOC], passages = SEPT, horloge = { t: 0 }, ...surcharges } = {}) {
  const appels = { prendre: [], candidats: [], passages: [], appeler: [], vectoriser: [], ecrireCibles: [], ecrireLot: [], ecrireVecteursQuestions: [], terminer: [], rendre: [], journaliser: [] };
  const ordre = [];
  const file = [...docs];
  let compteurQuestions = 0;
  const base = {
    prendre: async (limite) => file.splice(0, limite),
    candidats: async () => REF,
    passages: async () => passages,
    appeler: async (blocs) => reponsePour(blocs),
    cout: () => 0.001,
    vectoriser: async (textes) => ({ vecteurs: textes.map(() => [0.1, 0.2]), jetons: 10, coutUsd: 0.000001 }),
    ecrireCibles: async (_id, _jeton, _gen, lignes) => lignes.filter((l) => l.nature).length,
    ecrireLot: async (_id, _jeton, _gen, lignes) => ({
      lignes: 1, propositions: 0, alarmes_sans_carte: 0,
      questions: lignes.flatMap((l) => l.questions.map((_q, i) => ({ id: uuid(1000 + (compteurQuestions += 1)), passage_id: l.passage_id, ordre: i + 1 }))),
    }),
    ecrireVecteursQuestions: async (_id, _jeton, lignes) => lignes.length,
    terminer: async () => {},
    rendre: async () => {},
    journaliser: async () => {},
    orgDeJournal: (doc) => doc.apporte_par_org ?? null,
  };
  const d = { appels, ordre, maintenant: () => horloge.t, editeurConfigure: surcharges.editeurConfigure ?? true };
  for (const nom of Object.keys(base)) {
    const f = surcharges[nom] ?? base[nom];
    if (nom === 'orgDeJournal' || nom === 'cout') { d[nom] = f; continue; }
    if (nom === 'editeurConfigure') continue;
    d[nom] = async (...args) => {
      appels[nom].push(args);
      if (['ecrireCibles', 'ecrireLot', 'ecrireVecteursQuestions', 'terminer', 'rendre'].includes(nom)) ordre.push(nom);
      return f(...args);
    };
  }
  return d;
}

test('un document de 7 passages : deux lots (5 + 2), terminé « faite »', async () => {
  const d = deps();
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.appeler.length, 2);
  assert.equal(d.appels.ecrireLot.length, 2);
  assert.deepEqual(d.appels.ecrireLot.map((a) => a[3].length), [5, 2]);
  assert.deepEqual(d.appels.terminer, [[DOC.id, DOC.jeton, 'faite', null, ENRICHISSEMENT.version]]);
  assert.equal(d.appels.rendre.length, 0);
  assert.equal(b.documents, 1);
  assert.equal(b.lots, 2);
  assert.equal(b.passages, 7);
  assert.equal(b.questions, 14);
  assert.equal(b.questions_sans_vecteur, 0);
  assert.equal(b.echecs, 0);
  assert.equal(b.rendus, 0);
  assert.ok(Math.abs(b.cout_usd - 0.002002) < 1e-9, String(b.cout_usd)); // 2 appels × 0,001 + 2 vectorisations × 0,000001
  // chaque appel au modèle est journalisé au nom de l'organisation du document
  assert.equal(d.appels.journaliser.length, 2);
  assert.equal(d.appels.journaliser[0][0], ORG);
});

test('écritures par lot dans l’ordre : cibles, lot, vecteurs ; chaque passage cité dans les cibles', async () => {
  const d = deps({ passages: SEPT.slice(0, 3) });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.deepEqual(d.ordre, ['ecrireCibles', 'ecrireLot', 'ecrireVecteursQuestions', 'terminer']);
  const [id, jeton, generation, lignes] = d.appels.ecrireCibles[0];
  assert.deepEqual([id, jeton, generation], [DOC.id, DOC.jeton, DOC.generation]);
  // aucun passage n'a de cible : une ligne { passage_id } seule par passage (« traité, zéro cible »)
  assert.deepEqual(lignes, SEPT.slice(0, 3).map((p) => ({ passage_id: p.id })));
  const vecteurs = d.appels.ecrireVecteursQuestions[0][2];
  assert.equal(vecteurs.length, 6);
  assert.ok(vecteurs.every((v) => /^0{8}-/.test(v.question_id) && Array.isArray(v.embedding)));
  // les textes vectorisés sont ceux des questions, dans l'ordre rendu par l'écrivain
  assert.deepEqual(d.appels.vectoriser[0][0].slice(0, 2), ['Comment nettoyer le brasero (1) ?', 'Quand nettoyer le brasero (1) ?']);
});

test('budget atteint après le premier lot : un lot écrit, rendre(false), pas de terminer', async () => {
  const horloge = { t: 50_000 };
  const d = deps({
    horloge,
    appeler: async (blocs) => { horloge.t += 60_000; return reponsePour(blocs); },
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.ecrireLot.length, 1);
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, false]]);
  assert.equal(d.appels.terminer.length, 0);
  assert.equal(b.lots, 1);
  assert.equal(b.rendus, 1);
  assert.equal(d.appels.prendre.length, 1, 'aucun autre document pris après le budget');
});

test('plafond de coût atteint après le premier lot : idem', async () => {
  const d = deps({ cout: () => ENRICHISSEMENT.plafond_usd_par_passage });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.ecrireLot.length, 1);
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, false]]);
  assert.equal(d.appels.terminer.length, 0);
  assert.equal(b.rendus, 1);
});

test('aucun document pris une fois le budget passé', async () => {
  const d = deps({ horloge: { t: ENRICHISSEMENT.budget_depart_ms } });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.prendre.length, 0);
  assert.equal(b.documents, 0);
});

test('réponse illisible : rendre(true), rien d’écrit ; au troisième essai : terminer(« echec »)', async () => {
  const illisible = async () => ({ ok: true, entree: 'pas un objet', usage: null, dureeMs: 10 });
  const d1 = deps({ appeler: illisible });
  const b1 = await enrichirDocuments(d1, { debutEdge: 0 });
  assert.deepEqual(d1.appels.rendre, [[DOC.id, DOC.jeton, true]]);
  assert.equal(d1.appels.ecrireCibles.length + d1.appels.ecrireLot.length, 0);
  assert.equal(d1.appels.terminer.length, 0);
  assert.equal(b1.rendus, 1);
  assert.equal(b1.echecs, 0);
  assert.equal(d1.appels.journaliser.length, 1, 'l’appel raté est journalisé');

  const d3 = deps({ docs: [{ ...DOC, essais: 3 }], appeler: illisible });
  const b3 = await enrichirDocuments(d3, { debutEdge: 0 });
  assert.deepEqual(d3.appels.terminer, [[DOC.id, DOC.jeton, 'echec', 'reponse_illisible', ENRICHISSEMENT.version]]);
  assert.equal(d3.appels.rendre.length, 0);
  assert.equal(b3.echecs, 1);
});

test('panne du modèle : rendre(true) ; outil sans aucun passage connu = réponse illisible', async () => {
  const d = deps({ appeler: async () => ({ ok: false, code: 'ia_indisponible', transitoire: true, usage: null, dureeMs: 5 }) });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, true]]);
  assert.equal(d.appels.ecrireLot.length, 0);

  const vide = deps({ appeler: async () => ({ ok: true, entree: { passages: [{ ordre: 99, cibles: [], concepts: [], references: [], questions: [], justification: '' }] }, usage: null, dureeMs: 5 }) });
  await enrichirDocuments(vide, { debutEdge: 0 });
  assert.deepEqual(vide.appels.rendre, [[DOC.id, DOC.jeton, true]]);
  assert.equal(vide.appels.ecrireLot.length, 0);
});

test('panne du service de vecteurs : lot écrit, questions comptées sans vecteur', async () => {
  const d = deps({ passages: SEPT.slice(0, 2), vectoriser: async () => { throw new Error('vecteurs indisponibles'); } });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.ecrireLot.length, 1);
  assert.equal(d.appels.ecrireVecteursQuestions.length, 0);
  assert.equal(b.questions_sans_vecteur, 4);
  assert.deepEqual(d.appels.terminer.map((a) => a[2]), ['faite']);
});

test('vectorisation lancée à 134 s : délai de 6 s au plus ; à 138 s : aucun appel', async () => {
  const horloge = { t: 90_000 };
  const d = deps({
    horloge, passages: SEPT.slice(0, 2),
    appeler: async (blocs) => { horloge.t = 134_000; return reponsePour(blocs); },
  });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.vectoriser.length, 1);
  const delai = d.appels.vectoriser[0][2];
  assert.ok(typeof delai === 'number' && delai > 0 && delai <= 6_000, `délai ${delai}`);

  const h2 = { t: 90_000 };
  const d2 = deps({
    horloge: h2, passages: SEPT.slice(0, 2),
    appeler: async (blocs) => { h2.t = 138_000; return reponsePour(blocs); },
  });
  const b2 = await enrichirDocuments(d2, { debutEdge: 0 });
  assert.equal(d2.appels.ecrireLot.length, 1);
  assert.equal(d2.appels.vectoriser.length, 0);
  assert.equal(b2.questions_sans_vecteur, 4);
  assert.deepEqual(d2.appels.terminer.map((a) => a[2]), ['faite']);
});

test('passage absent de la réponse : seuls les passages rendus sont écrits, document rendu (rendre(false)) à la fin', async () => {
  const d = deps({
    passages: SEPT.slice(0, 3),
    appeler: async (blocs) => {
      const r = reponsePour(blocs);
      r.entree.passages = r.entree.passages.filter((p) => p.ordre !== 2);
      return r;
    },
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.deepEqual(d.appels.ecrireCibles[0][3].map((l) => l.passage_id), [uuid(1), uuid(3)]);
  assert.deepEqual(d.appels.ecrireLot[0][3].map((l) => l.passage_id), [uuid(1), uuid(3)]);
  assert.equal(d.appels.terminer.length, 0);
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, false]]);
  assert.equal(b.passages, 2);
  assert.equal(b.passages_sans_reponse, 1);
  assert.equal(b.rendus, 1);
});

test('réponse coupée (max_tokens) : réponse illisible, essai compté, rien d’écrit', async () => {
  const d = deps({ appeler: async (blocs) => ({ ...reponsePour(blocs), stopReason: 'max_tokens' }) });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, true]]);
  assert.equal(d.appels.ecrireCibles.length + d.appels.ecrireLot.length, 0);
});

test('appel sans coût connu (délai atteint) : coût maximal compté dans le plafond', async () => {
  const d = deps({
    docs: [DOC, DOC2],
    appeler: async () => ({ ok: false, code: 'ia_indisponible', transitoire: true, delaiSansTexte: true, usage: null, dureeMs: 40_000 }),
    cout: () => null,
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  // au moins le prix des jetons maximaux de sortie de claude-haiku-5-5 (3 000 × 0,50 $ / M)
  assert.ok(b.cout_usd >= ENRICHISSEMENT.max_tokens * 0.5 / 1e6, String(b.cout_usd));
});

test('noms inconnus au-delà de 200 par lot : écartés et comptés', async () => {
  const cibles = Array.from({ length: 205 }, (_, i) => ({ nature: 'composant', cle: `piece_inconnue_${i}`, confiance: 'haute' }));
  const d = deps({
    passages: [passage(1)],
    appeler: async () => ({ ok: true, usage: null, dureeMs: 5, entree: { passages: [{ ordre: 1, cibles, concepts: [], references: [], questions: [], justification: '' }] } }),
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.ecrireLot[0][4].length, 200);
  assert.equal(b.noms_ecartes, 5);
});

test('sans MDH_EDITEUR_ORG_ID : aucune prise, le bilan le dit', async () => {
  const d = deps({ editeurConfigure: false });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.prendre.length, 0);
  assert.equal(d.appels.rendre.length, 0);
  assert.equal(b.sans_org_editeur, true);
  assert.equal(b.documents, 0);
});

test('marge de prise : aucun document pris à moins de 5 s de la fin du budget de départ', async () => {
  const d = deps({ horloge: { t: ENRICHISSEMENT.budget_depart_ms - 4_000 } });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.prendre.length, 0);
  const d2 = deps({ horloge: { t: ENRICHISSEMENT.budget_depart_ms - 6_000 } });
  await enrichirDocuments(d2, { debutEdge: 0 });
  assert.equal(d2.appels.prendre.length >= 1, true);
});

test('panne sur le premier document : le suivant est traité', async () => {
  let n = 0;
  const d = deps({
    docs: [DOC, DOC2], passages: SEPT.slice(0, 2),
    appeler: async (blocs) => { n += 1; return n === 1 ? { ok: false, code: 'ia_indisponible', transitoire: true, usage: null, dureeMs: 5 } : reponsePour(blocs); },
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.deepEqual(d.appels.rendre, [[DOC.id, DOC.jeton, true]]);
  assert.deepEqual(d.appels.terminer, [[DOC2.id, DOC2.jeton, 'faite', null, ENRICHISSEMENT.version]]);
  assert.equal(b.documents, 2);
  assert.equal(b.faites, 1);
  assert.equal(b.rendus, 1);
});

test('vecteurs des questions refusés pour bail perdu : document lâché, bilan cohérent', async () => {
  const d = deps({
    docs: [DOC, DOC2],
    ecrireVecteursQuestions: async (id) => { if (id === DOC.id) throw Object.assign(new Error('bail_expire'), { code: '55000' }); return 1; },
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.ecrireLot.filter((a) => a[0] === DOC.id).length, 1, 'aucun lot suivant pour le document lâché');
  assert.equal(d.appels.terminer.filter((a) => a[0] === DOC.id).length, 0);
  assert.equal(d.appels.rendre.filter((a) => a[0] === DOC.id).length, 0);
  assert.equal(b.bail_perdu, 1);
  assert.equal(b.questions_sans_vecteur, 0);
  assert.deepEqual(d.appels.terminer.map((a) => a[0]), [DOC2.id]);
});

test('bilan : posées par nature, à valider par raison, propositions et alarmes sans carte', async () => {
  const p1 = passage(1, 'Alarme A05 : défaut d’allumage du poêle Lodi.');
  const d = deps({
    passages: [p1],
    appeler: async () => ({
      ok: true, usage: null, dureeMs: 5,
      entree: { passages: [{
        ordre: 1,
        cibles: [
          { nature: 'alarme', cle: 'micronova_a5', confiance: 'haute' },
          { nature: 'electronique', cle: 'micronova', confiance: 'basse' },
          { nature: 'composant', cle: 'resistance_inconnue', confiance: 'haute' },
        ],
        concepts: ['allumage', 'concept_hors_liste'], references: ['A05'],
        questions: ['Que veut dire l’alarme A05 ?', 'Que faire si le poêle ne s’allume pas ?'], justification: 'tableau',
      }] },
    }),
    ecrireLot: async (_i, _j, _g, lignes, noms) => ({
      lignes: 4, propositions: noms.length, alarmes_sans_carte: 2,
      questions: lignes[0].questions.map((_q, i) => ({ id: uuid(500 + i), passage_id: lignes[0].passage_id, ordre: i + 1 })),
    }),
  });
  const b = await enrichirDocuments(d, { debutEdge: 0 });
  const lignes = d.appels.ecrireCibles[0][3];
  const resume = lignes.map((l) => `${l.nature}|${l.cible}|${l.statut}|${l.raison}`).sort();
  assert.deepEqual(resume, [
    'alarme|micronova_a5|posee|accord',
    'electronique|micronova|a_valider|lecture_basse',
    'modele|lodi|a_valider|indice',
  ]);
  assert.ok(lignes.every((l) => l.passage_id === p1.id && ['indice', 'lecture'].includes(l.origine)));
  assert.deepEqual(b.posees, { alarme: 1 });
  assert.deepEqual(b.a_valider, { lecture_basse: 1, indice: 1 });
  // lot : concepts filtrés, noms inconnus vers les propositions, avec la marque du document
  const [, , , lot, noms] = d.appels.ecrireLot[0];
  assert.deepEqual(lot[0].concepts, ['allumage']);
  assert.deepEqual(noms, [{ nature: 'composant', texte: 'resistance_inconnue', marque: 'Edilkamin' }]);
  assert.equal(b.propositions, 1);
  assert.equal(b.alarmes_sans_carte, 2);
});

test('écriture refusée : bail perdu → document lâché ; donnée refusée → échec, jamais une boucle', async () => {
  const perdu = deps({ ecrireCibles: async () => { throw Object.assign(new Error('generation_changee'), { code: '55000' }); } });
  const b1 = await enrichirDocuments(perdu, { debutEdge: 0 });
  assert.equal(perdu.appels.terminer.length + perdu.appels.rendre.length, 0);
  assert.equal(perdu.appels.ecrireLot.length, 0);
  assert.equal(b1.bail_perdu, 1);

  const refuse = deps({ ecrireLot: async () => { throw Object.assign(new Error('concept_inconnu'), { code: '22023' }); } });
  const b2 = await enrichirDocuments(refuse, { debutEdge: 0 });
  assert.deepEqual(refuse.appels.terminer, [[DOC.id, DOC.jeton, 'echec', 'ecriture_refusee_concept_inconnu', ENRICHISSEMENT.version]]);
  assert.equal(refuse.appels.appeler.length, 1, 'aucun lot suivant');
  assert.equal(b2.echecs, 1);
});

test('natureErreur : bail perdu, donnée refusée, panne', () => {
  assert.equal(natureErreur({ code: '55000', message: 'jeton_invalide' }).nature, 'bail_perdu');
  assert.equal(natureErreur({ message: 'bail_expire' }).nature, 'bail_perdu');
  const r = natureErreur({ code: '22023', message: 'passage_etranger' });
  assert.deepEqual(r, { nature: 'donnee_refusee', code: 'passage_etranger' });
  assert.equal(natureErreur({ code: 'P0002', message: 'document_introuvable' }).nature, 'donnee_refusee');
  assert.equal(natureErreur(new Error('fetch failed')).nature, 'panne');
});

test('aucun passage à relire (reprise déjà au bout) : terminé « faite » sans appel', async () => {
  const d = deps({ passages: [] });
  await enrichirDocuments(d, { debutEdge: 0 });
  assert.equal(d.appels.appeler.length, 0);
  assert.deepEqual(d.appels.terminer.map((a) => a[2]), ['faite']);
});
