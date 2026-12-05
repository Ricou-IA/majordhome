// scripts/documents/identification-etape.test.mjs — passe « identifier » de l'edge documents-ingestion, dépendances factices
import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetIdentification, identifierDocuments } from '../../supabase/functions/documents-ingestion/identification.js';

const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';

/** Document de l'éditeur, déposé avec son chemin du Drive. */
const DOC_EDITEUR = {
  id: 'd-blade', empreinte: 'sha256:blade', couche: 'commune', apporte_par_org: null, titre: 'VUE ECLATEE _ BLADE',
  document_type: 'a_identifier', marque: 'edilkamin', origine: 'editeur', jeton: 'j-blade', rattachements: [],
  indice: { chemin: 'VUES ECLATEES/VUE ECLATEE _ BLADE.pdf', nom_fichier: 'VUE ECLATEE _ BLADE.pdf', marque: 'edilkamin' },
};
/** Document relevé chez un fabricant, sans chemin parlant. */
const DOC_RELEVE = {
  id: 'd-rel', empreinte: 'etag:rel', couche: 'commune', apporte_par_org: ORG, titre: 'Notice', document_type: 'notice',
  marque: 'edilkamin', origine: 'releve', jeton: 'j-rel', rattachements: [], indice: null,
};

const ALIAS_EDILKAMIN = [
  { nature: 'marque', cible: 'edilkamin', texte_cle: 'edilkamin' },
  { nature: 'modele', cible: 'edilkamin_blade', texte_cle: 'blade' },
  { nature: 'modele', cible: 'edilkamin_vyda', texte_cle: 'vyda' },
  { nature: 'electronique', cible: 'micronova', texte_cle: 'micronova' },
];
const CANDIDATS_EDILKAMIN = [
  { nature: 'modele', cle: 'edilkamin_blade', libelle: 'Blade', alias: ['Blade'], est_famille: false },
  { nature: 'modele', cle: 'edilkamin_vyda', libelle: 'Vyda', alias: ['Vyda'], est_famille: true },
  { nature: 'marque', cle: 'edilkamin', libelle: 'Edilkamin', alias: ['Edilkamin'], est_famille: false },
  { nature: 'electronique', cle: 'micronova', libelle: 'Micronova', alias: ['Micronova'], est_famille: false },
];
/** Sans marque : marques, électroniques, composants (jamais un modèle). */
const ALIAS_SANS_MARQUE = ALIAS_EDILKAMIN.filter((a) => a.nature !== 'modele');
const CANDIDATS_SANS_MARQUE = CANDIDATS_EDILKAMIN.filter((c) => c.nature !== 'modele');

const LECTURE_BLADE = {
  type: 'vue_eclatee',
  cibles: [{ nature: 'modele', cle: 'edilkamin_blade', confiance: 'haute', serie_min: 0, serie_max: 0 }],
  noms_inconnus: [], raison: 'Vue éclatée du Blade.',
};

/** Dépendances factices : chaque appel est enregistré dans `appels`, chaque fonction se surcharge. */
function deps({ docs = [DOC_EDITEUR], reponse = LECTURE_BLADE, pages = [{ page: 1, texte: 'Vue éclatée Blade, pièces détachées' }], org = ORG, ...surcharges } = {}) {
  const appels = { prendre: [], lireTexte: [], alias: [], candidats: [], appeler: [], ecrire: [], rendre: [], journaliser: [] };
  const file = [...docs]; // la base ne rend pas deux fois un document pris
  const base = {
    prendre: async (limite) => file.splice(0, limite),
    lireTexte: async () => pages,
    alias: async (marque) => (marque ? ALIAS_EDILKAMIN : ALIAS_SANS_MARQUE),
    candidats: async (marque) => (marque ? CANDIDATS_EDILKAMIN : CANDIDATS_SANS_MARQUE),
    appeler: async () => ({ ok: true, entree: reponse, usage: { input_tokens: 900, output_tokens: 60 }, dureeMs: 900 }),
    ecrire: async () => ({ cibles: 1 }),
    rendre: async () => true,
    journaliser: async () => {},
    orgDeJournal: (doc) => doc.apporte_par_org ?? org ?? null,
  };
  const d = { appels };
  for (const nom of Object.keys(base)) {
    const f = surcharges[nom] ?? base[nom];
    d[nom] = nom === 'orgDeJournal'
      ? f
      : async (...args) => { appels[nom].push(args.length === 1 ? args[0] : args); return f(...args); };
  }
  if (surcharges.maintenant) d.maintenant = surcharges.maintenant;
  return d;
}

test('dépôt de l’éditeur « VUE ECLATEE _ BLADE » + lecture d’accord : une cible posée', async () => {
  const d = deps();
  const r = await identifierDocuments(d, { budgetMs: 20_000 });
  assert.equal(r.faits, 1);
  assert.equal(r.a_valider, 0);
  assert.equal(r.echecs, 0);
  assert.equal(r.sans_organisation, 0);
  assert.equal(d.appels.ecrire.length, 1);
  const [id, jeton, resultat] = d.appels.ecrire[0];
  assert.equal(id, DOC_EDITEUR.id);
  assert.equal(jeton, DOC_EDITEUR.jeton);
  assert.equal(resultat.type, 'vue_eclatee');
  assert.deepEqual(resultat.cibles.map((c) => [c.nature, c.cible, c.statut, c.origine, c.raison]),
    [['modele', 'edilkamin_blade', 'posee', 'indice', 'accord']]);
  assert.deepEqual(resultat.noms_inconnus, []);
  // le texte lu est celui du document commun, au nom de l'organisation de journal
  assert.deepEqual(d.appels.lireTexte[0], [DOC_EDITEUR.empreinte, ORG]);
  assert.equal(d.appels.journaliser.length, 1);
  assert.equal(d.appels.journaliser[0][0], ORG);
});

test('le modèle ne reçoit que l’extrait et les candidats', async () => {
  const d = deps({ pages: [{ page: 1, texte: 'A'.repeat(9000) }] });
  await identifierDocuments(d);
  const blocs = d.appels.appeler[0];
  assert.ok(Array.isArray(blocs));
  const texte = blocs.map((b) => b.text).join('\n');
  assert.ok(texte.includes('edilkamin_blade'));
  assert.ok(!texte.includes('VUES ECLATEES') && !texte.includes('BLADE.pdf'), 'le chemin ne part pas au modèle');
  assert.ok(!texte.includes(ORG), 'aucune organisation');
  assert.ok(texte.length < 9000 + 1000, 'extrait borné');
});

test('organisation absente : aucun appel, aucune écriture, essai rendu, compté sans_organisation', async () => {
  const d = deps({ org: null });
  const r = await identifierDocuments(d);
  assert.equal(r.sans_organisation, 1);
  assert.equal(r.faits, 0);
  assert.equal(d.appels.lireTexte.length, 0);
  assert.equal(d.appels.appeler.length, 0);
  assert.equal(d.appels.ecrire.length, 0);
  assert.equal(d.appels.journaliser.length, 0);
  assert.deepEqual(d.appels.rendre[0], [DOC_EDITEUR.id, DOC_EDITEUR.jeton]);
});

test('clé inconnue rendue par le modèle : transmise en noms_inconnus, jamais en cible', async () => {
  const d = deps({
    docs: [DOC_RELEVE],
    reponse: { type: 'notice', cibles: [{ nature: 'modele', cle: 'edilkamin_zzz', confiance: 'haute', serie_min: 0, serie_max: 0 }], noms_inconnus: [], raison: 'x' },
  });
  const r = await identifierDocuments(d);
  assert.equal(r.faits, 1);
  const [, , resultat] = d.appels.ecrire[0];
  assert.deepEqual(resultat.cibles, []);
  assert.deepEqual(resultat.noms_inconnus, [{ nature: 'modele', texte: 'edilkamin_zzz', marque: 'edilkamin' }]);
});

test('panne de l’appel : aucune écriture, journalisé quand même', async () => {
  const d = deps({ appeler: async () => ({ ok: false, usage: null, dureeMs: 120000 }) });
  const r = await identifierDocuments(d);
  assert.deepEqual([r.faits, r.echecs], [0, 1]);
  assert.equal(d.appels.ecrire.length, 0);
  assert.equal(d.appels.journaliser.length, 1);
  assert.equal(d.appels.rendre.length, 0, 'l’essai reste compté');
});

test('réponse illisible : aucune écriture', async () => {
  const d = deps({ reponse: 'pas un objet' });
  const r = await identifierDocuments(d);
  assert.deepEqual([r.faits, r.echecs], [0, 1]);
  assert.equal(d.appels.ecrire.length, 0);
});

test('budget épuisé : aucun document commencé (ni même pris)', async () => {
  const d = deps({ docs: [DOC_EDITEUR, DOC_RELEVE] });
  const r = await identifierDocuments(d, { budgetMs: 0 });
  assert.deepEqual([r.faits, r.echecs, r.sans_organisation], [0, 0, 0]);
  assert.equal(d.appels.prendre.length, 0);
});

test('le temps s’épuise en cours de passage : les suivants attendent', async () => {
  let t = 0;
  const d = deps({ docs: [DOC_EDITEUR, { ...DOC_RELEVE }], maintenant: () => t, ecrire: async () => { t = 30_000; return {}; } });
  const r = await identifierDocuments(d, { budgetMs: 20_000 });
  assert.equal(r.faits, 1);
  assert.equal(d.appels.prendre.length, 1);
});

test('budget compté depuis le début de l’edge : 20 s, jamais négatif', () => {
  assert.equal(budgetIdentification(1_000, 1_000), 20_000);
  assert.equal(budgetIdentification(1_000, 6_000), 15_000);
  assert.equal(budgetIdentification(1_000, 21_000), 0);
  assert.equal(budgetIdentification(1_000, 90_000), 0); // après une longue boucle d'ingestion : rien
});

test('le temps s’épuise entre la prise et l’appel : pas d’appel, essai rendu, rien écrit', async () => {
  let t = 0;
  const d = deps({ docs: [DOC_EDITEUR, DOC_RELEVE], maintenant: () => t, lireTexte: async () => { t = 20_000; return [{ page: 1, texte: 'Blade' }]; } });
  const r = await identifierDocuments(d, { budgetMs: 20_000 });
  assert.equal(d.appels.appeler.length, 0);
  assert.equal(d.appels.ecrire.length, 0);
  assert.deepEqual(d.appels.rendre[0], [DOC_EDITEUR.id, DOC_EDITEUR.jeton]);
  assert.equal(d.appels.prendre.length, 1, 'le suivant n’est pas pris');
  assert.deepEqual([r.faits, r.echecs], [0, 0]);
});

test('type posé seulement pour un document « à identifier »', async () => {
  const d = deps({ docs: [DOC_RELEVE], reponse: { ...LECTURE_BLADE, type: 'vue_eclatee' } });
  await identifierDocuments(d);
  assert.equal(d.appels.ecrire[0][2].type, null);
  // à identifier : le dossier du chemin prime sur la lecture
  const d2 = deps({ reponse: { ...LECTURE_BLADE, type: 'notice' } });
  await identifierDocuments(d2);
  assert.equal(d2.appels.ecrire[0][2].type, 'vue_eclatee');
  // à identifier sans dossier parlant : la lecture
  const d3 = deps({ docs: [{ ...DOC_EDITEUR, indice: { chemin: 'BLADE.pdf' } }], reponse: { ...LECTURE_BLADE, type: 'notice' } });
  await identifierDocuments(d3);
  assert.equal(d3.appels.ecrire[0][2].type, 'notice');
});

test('une famille est écrite en nature « famille » (alias de nature modèle)', async () => {
  const d = deps({
    docs: [{ ...DOC_EDITEUR, id: 'd-vyda', indice: { chemin: 'VUES ECLATEES/VUE ECLATEE _ VYDA.pdf' } }],
    reponse: { type: 'vue_eclatee', cibles: [{ nature: 'modele', cle: 'edilkamin_vyda', confiance: 'haute', serie_min: 0, serie_max: 0 }], noms_inconnus: [], raison: 'x' },
  });
  await identifierDocuments(d);
  assert.deepEqual(d.appels.ecrire[0][2].cibles.map((c) => [c.nature, c.cible, c.statut]), [['famille', 'edilkamin_vyda', 'posee']]);
});

test('marque inconnue du document : devinée par le chemin quand une seule marque s’y lit', async () => {
  const d = deps({ docs: [{ ...DOC_EDITEUR, marque: null, indice: { chemin: 'EDILKAMIN/VUES ECLATEES/VUE ECLATEE _ BLADE.pdf' } }] });
  await identifierDocuments(d);
  assert.deepEqual(d.appels.candidats, [null, 'edilkamin']);
  assert.ok(d.appels.ecrire[0][2].cibles.some((c) => c.nature === 'modele' && c.cible === 'edilkamin_blade' && c.statut === 'posee'));
});

test('marque inconnue et rien dans le chemin : candidats sans modèle, lecture seule à valider', async () => {
  const d = deps({ docs: [{ ...DOC_RELEVE, marque: null }], reponse: { type: 'notice', cibles: [{ nature: 'electronique', cle: 'micronova', confiance: 'haute', serie_min: 0, serie_max: 0 }], noms_inconnus: [], raison: 'x' } });
  const r = await identifierDocuments(d);
  assert.deepEqual(d.appels.candidats, [null]);
  assert.equal(r.a_valider, 1);
  assert.deepEqual(d.appels.ecrire[0][2].cibles.map((c) => [c.nature, c.cible, c.statut]), [['electronique', 'micronova', 'a_valider']]);
});

test('rattachement d’un relevé : posé, et marque devinée par la clé du modèle quand elle manque', async () => {
  const d = deps({ docs: [{ ...DOC_RELEVE, marque: null, rattachements: ['edilkamin_blade'] }], reponse: { type: 'notice', cibles: [], noms_inconnus: [], raison: 'x' } });
  await identifierDocuments(d);
  assert.deepEqual(d.appels.candidats, [null, 'edilkamin']);
  assert.deepEqual(d.appels.ecrire[0][2].cibles.map((c) => [c.nature, c.cible, c.statut, c.raison]), [['modele', 'edilkamin_blade', 'posee', 'rattachement']]);
});

test('une cible hors des candidats n’est jamais envoyée (la base refuserait tout le document)', async () => {
  const d = deps({ docs: [{ ...DOC_RELEVE, rattachements: ['autremarque_x'] }], reponse: { type: 'notice', cibles: [], noms_inconnus: [], raison: 'x' } });
  const r = await identifierDocuments(d);
  assert.deepEqual(d.appels.ecrire[0][2].cibles, []);
  assert.equal(r.cibles_ecartees, 1);
});

test('extrait vide : pas d’appel, les indices seuls décident', async () => {
  const d = deps({ pages: [{ page: 1, texte: '   ' }] });
  const r = await identifierDocuments(d);
  assert.equal(d.appels.appeler.length, 0);
  assert.equal(r.faits, 1);
  // dépôt de l'éditeur, alias exact : posé sans lecture
  assert.deepEqual(d.appels.ecrire[0][2].cibles.map((c) => [c.cible, c.statut, c.raison]), [['edilkamin_blade', 'posee', 'depot_editeur']]);
});

test('texte absent : aucune écriture, compté en échec', async () => {
  const d = deps({ lireTexte: async () => null });
  const r = await identifierDocuments(d);
  assert.deepEqual([r.faits, r.echecs], [0, 1]);
  assert.equal(d.appels.appeler.length, 0);
});

test('une erreur sur un document ne bloque pas le suivant ; le journal en panne n’échoue rien', async () => {
  let n = 0;
  const d = deps({ docs: [DOC_EDITEUR, { ...DOC_EDITEUR, id: 'd2', jeton: 'j2' }], ecrire: async () => { n += 1; if (n === 1) { const e = new Error('bail'); e.code = '55000'; throw e; } return {}; },
    journaliser: async () => { throw new Error('journal'); } });
  const r = await identifierDocuments(d);
  assert.deepEqual([r.faits, r.echecs], [1, 1]);
  assert.equal(d.appels.ecrire[1][0], 'd2');
});

test('dix documents au plus par passage, pris un par un', async () => {
  const douze = Array.from({ length: 12 }, (_, i) => ({ ...DOC_EDITEUR, id: `d${i}`, jeton: `j${i}` }));
  const d = deps({ docs: douze });
  const r = await identifierDocuments(d);
  assert.equal(r.faits, 10);
  assert.ok(d.appels.prendre.every((l) => l === 1));
  assert.equal(d.appels.prendre.length, 10);
});

test('aucun document : un seul appel, rien de fait', async () => {
  const d = deps({ docs: [] });
  assert.deepEqual(await identifierDocuments(d), { faits: 0, a_valider: 0, echecs: 0, sans_organisation: 0, cibles_ecartees: 0 });
  assert.deepEqual(d.appels.prendre, [1]);
});

test('plafond de 200 lignes par liste avant l’écriture (la base refuserait toute l’écriture au-delà)', async () => {
  const n = 250;
  const candidats = Array.from({ length: n }, (_, i) => ({ nature: 'modele', cle: `edilkamin_m${i}`, libelle: `M${i}`, alias: [], est_famille: false }));
  const reponse = {
    type: 'notice',
    cibles: candidats.map((c) => ({ nature: 'modele', cle: c.cle, confiance: 'haute', serie_min: 0, serie_max: 0 })),
    noms_inconnus: Array.from({ length: n }, (_, i) => ({ nature: 'modele', texte: `Inconnu ${i}` })),
  };
  const d = deps({ reponse, candidats: async () => candidats, alias: async () => [] });
  const bilan = await identifierDocuments(d);
  assert.equal(bilan.faits, 1);
  const [, , ecrit] = d.appels.ecrire[0];
  assert.equal(ecrit.cibles.length, 200);
  assert.equal(ecrit.noms_inconnus.length, 200);
});
