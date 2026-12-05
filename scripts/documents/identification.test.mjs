// node --test scripts/documents/identification.test.mjs
// Règles d'identification d'un document (src/lib/documents/identification.js) — valeurs du Drive Edilkamin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleNom, TYPES_IDENTIFIES, DOSSIERS_TYPES, indicesDuChemin, trouverCibles, extraitPourIdentification,
  OUTIL_IDENTIFICATION, SYSTEME_IDENTIFICATION, blocsIdentification, lireReponseIdentification, accorder, plageValide, cleCode, cleAlarme,
} from '../../src/lib/documents/identification.js';

test('cleNom : mêmes résultats que majordhome.ref_cle_nom', () => {
  assert.equal(cleNom('IRIS+'), 'iris plus');
  assert.equal(cleNom('a+b'), 'a plusb');
  assert.equal(cleNom('  Celia  AIR-TIGHT '), 'celia air tight');
  assert.equal(cleNom('Cœur'), 'coeur');
  assert.equal(cleNom('ÉTÉ'), 'ete');
  assert.equal(cleNom(null), '');
  assert.equal(cleNom(undefined), '');
  assert.equal(cleNom('__--__'), '');
});

test('types identifiés et dossiers du Drive', () => {
  assert.deepEqual([...TYPES_IDENTIFIES], ['notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'bulletin', 'autre']);
  assert.equal(DOSSIERS_TYPES['NOTICES'], 'notice');
  assert.equal(DOSSIERS_TYPES['NOTICES SIMPLIFIEES ENTRETIEN'], 'notice');
  assert.equal(DOSSIERS_TYPES['VUES ECLATEES'], 'vue_eclatee');
  for (const d of ['ECODESIGN', 'FICHES DOP', 'DTA']) assert.equal(DOSSIERS_TYPES[d], 'fiche_technique');
  assert.equal(DOSSIERS_TYPES['CIRCULAIRES'], 'bulletin');
  for (const d of ['MANUEL TECHNICIEN', 'DOCUMENTATIONS TECHNIQUES', 'PROCEDURES SAV', 'RADIOCOMMANDES', 'CARTES LX', 'CARTES HOTTOH', '_ELECTRONIQUE THE MIND', 'ENTRETIEN RAMONAGE', 'MOTOREDUCTEURS', 'INFORMATIONS DIVERSES']) {
    assert.equal(DOSSIERS_TYPES[d], 'procedure', d);
  }
});

test('chemin : vue éclatée par numéro de série (inf / sup)', () => {
  const inf = indicesDuChemin('VUES ECLATEES/VUE ECLATEE _ TINY inf à 3917474.pdf');
  assert.equal(inf.type, 'vue_eclatee');
  assert.ok(inf.textes.includes('tiny'));
  assert.deepEqual(inf.plage, { serie_min: null, serie_max: 3917473 });
  const sup = indicesDuChemin('VUES ECLATEES/VUE ECLATEE _TINY sup 3917473.pdf');
  assert.deepEqual(sup.plage, { serie_min: 3917474, serie_max: null });
  assert.ok(sup.textes.includes('tiny'));
  assert.equal(indicesDuChemin('VUES ECLATEES/VUE ECLATEE _  ANIA.pdf').plage, null);
});
test('chemin : écodesign, circulaire, notice, dossier d’appareil', () => {
  const eco = indicesDuChemin('ECODESIGN/ECODESIGN Edilkamin/CELIA AIR TIGHT C_ ECODESIGN.pdf');
  assert.equal(eco.type, 'fiche_technique');
  assert.ok(eco.textes.includes('celia air tight c'));
  const circ = indicesDuChemin('CIRCULAIRES/Edilkamin Circulaire REVASS 3-23 - Retrait de la grille perforée CHERIE EVO AT e ATC.pdf');
  assert.equal(circ.type, 'bulletin');
  assert.equal(indicesDuChemin('NOTICES/BLADE.pdf').type, 'notice');
  assert.deepEqual(indicesDuChemin('NOTICES/BLADE.pdf').textes, ['blade']);
  const dossier = indicesDuChemin('VUES ECLATEES/EVIA/VUE ECLATEE _EVIA DETAIL 2.pdf');
  assert.ok(dossier.textes.includes('evia'));
  assert.ok(!dossier.textes.some((t) => /vue|eclat/.test(t)));
  assert.ok(!dossier.textes.includes('vues eclatees'));
});
test('chemin : sans dossier connu, type nul ; préfixes retirés', () => {
  assert.equal(indicesDuChemin('AIR KARE/Note d\'information Airkare.pdf').type, null);
  assert.deepEqual(indicesDuChemin('NOTICES/NOTICE ARIS PLUS.pdf').textes, ['aris plus']);
  assert.deepEqual(indicesDuChemin('FICHES DOP/DoP LYRA.pdf').textes, ['lyra']);
  assert.deepEqual(indicesDuChemin('FICHES DOP/sk_multi LYRA.pdf').textes, ['lyra']);
  assert.deepEqual(indicesDuChemin('CARTES LX/cod. 941307 CARTE LX.pdf').textes, ['carte lx']);
  assert.deepEqual(indicesDuChemin('').textes, []);
});

test('alias : le plus long l’emporte, exact quand le texte égale l’alias', () => {
  const alias = [
    { nature: 'marque', cible: 'edilkamin_vyda', texte_cle: 'vyda' },
    { nature: 'modele', cible: 'edilkamin_vyda_2', texte_cle: 'vyda 2' },
  ];
  assert.deepEqual(trouverCibles(['vyda 2'], alias), [{ nature: 'modele', cible: 'edilkamin_vyda_2', exact: true, du_fichier: false }]);
  assert.deepEqual(trouverCibles(['vyda'], alias), [{ nature: 'marque', cible: 'edilkamin_vyda', exact: true, du_fichier: false }]);
  const r = trouverCibles(['notice vyda 2 detail'], alias);
  assert.deepEqual(r, [{ nature: 'modele', cible: 'edilkamin_vyda_2', exact: false, du_fichier: false }]);
  assert.deepEqual(trouverCibles(['vydax'], alias), []);
  assert.deepEqual(trouverCibles([], alias), []);
});
test('alias : suite de mots entière seulement ; deux cibles de même nature remontent toutes les deux', () => {
  const alias = [
    { nature: 'modele', cible: 'm_aris', texte_cle: 'aris' },
    { nature: 'modele', cible: 'm_aris_plus', texte_cle: 'aris plus' },
    { nature: 'modele', cible: 'm_blade', texte_cle: 'blade' },
  ];
  assert.deepEqual(trouverCibles(['aris plus'], alias).map((c) => c.cible), ['m_aris_plus']);
  assert.deepEqual(trouverCibles(['aris'], alias).map((c) => c.cible), ['m_aris']);
  const deux = trouverCibles(['aris blade'], alias).map((c) => c.cible).sort();
  assert.deepEqual(deux, ['m_aris', 'm_blade']);
  assert.deepEqual(trouverCibles(['aris', 'aris'], alias).length, 1);
});

test('chemins réels : famille du dossier et variante du fichier, même nature « modele » → la variante seule', () => {
  const alias = [
    { nature: 'modele', cible: 'evia', texte_cle: 'evia' },
    { nature: 'modele', cible: 'evia_2', texte_cle: 'evia 2' },
    { nature: 'modele', cible: 'vyda', texte_cle: 'vyda' },
    { nature: 'modele', cible: 'vyda_at', texte_cle: 'vyda at' },
    { nature: 'marque', cible: 'edilkamin', texte_cle: 'edilkamin' },
  ];
  const evia = indicesDuChemin('SAV/NOTICES SIMPLIFIEES ENTRETIEN/EVIA/NOTICE EVIA 2 PHOENIX 2023.pptx');
  assert.deepEqual(evia.textes, ['sav', 'evia', 'evia 2 phoenix 2023']);
  const c1 = trouverCibles(evia.textes, alias, evia.texteFichier);
  assert.deepEqual(c1, [{ nature: 'modele', cible: 'evia_2', exact: false, du_fichier: true }]);
  const vyda = indicesDuChemin('SAV/NOTICES SIMPLIFIEES ENTRETIEN/VYDA/NOTICE VYDA AT 2023.pptx');
  const c2 = trouverCibles(vyda.textes, alias, vyda.texteFichier);
  assert.deepEqual(c2, [{ nature: 'modele', cible: 'vyda_at', exact: false, du_fichier: true }]);
  // sans variante dans le fichier, la famille du dossier reste
  const seule = indicesDuChemin('NOTICES SIMPLIFIEES ENTRETIEN/EVIA/NOTICE 2023.pdf');
  assert.deepEqual(trouverCibles(seule.textes, alias, seule.texteFichier).map((c) => c.cible), ['evia']);
  // une nature différente n'est pas masquée
  const mixte = trouverCibles(['edilkamin evia'], alias).map((c) => c.cible).sort();
  assert.deepEqual(mixte, ['edilkamin', 'evia']);
  // et le résultat n'est plus ambigu pour accorder
  const r = accorder({ ...base, origine: 'editeur', indices: c1 });
  assert.equal(r.length, 1);
  assert.notEqual(r[0].raison, 'ambigu');
});

test('extrait : quatre premières pages non vides, 8 000 caractères', () => {
  const pages = [{ page: 1, texte: '' }, { page: 2, texte: 'A'.repeat(5000) }, { page: 3, texte: 'B'.repeat(5000) }, { page: 4, texte: 'C' }, { page: 5, texte: 'D' }, { page: 6, texte: 'E' }];
  const e = extraitPourIdentification(pages);
  assert.equal(e.length, 8000);
  assert.ok(!e.includes('D') && !e.includes('E'));
  assert.equal(extraitPourIdentification([{ page: 1, texte: ' ' }, { page: 2, texte: 'x' }, { page: 3, texte: 'y' }, { page: 4, texte: 'z' }, { page: 5, texte: 'w' }, { page: 6, texte: 'v' }]).includes('w'), true);
  assert.equal(extraitPourIdentification([{ page: 1, texte: 'a' }, { page: 2, texte: 'b' }, { page: 3, texte: 'c' }, { page: 4, texte: 'd' }, { page: 5, texte: 'e' }]).includes('e'), false);
  assert.equal(extraitPourIdentification(undefined), '');
  assert.equal(extraitPourIdentification([null, { page: 1, texte: 3 }]), '');
});

test('outil strict, sans type union', () => {
  const s = OUTIL_IDENTIFICATION.input_schema;
  assert.equal(OUTIL_IDENTIFICATION.strict, true);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.required, ['type', 'cibles', 'noms_inconnus', 'raison']);
  assert.deepEqual(s.properties.type.enum, [...TYPES_IDENTIFIES]);
  const c = s.properties.cibles.items;
  assert.deepEqual(c.required, ['nature', 'cle', 'confiance', 'serie_min', 'serie_max']);
  assert.deepEqual(c.properties.confiance.enum, ['haute', 'basse']);
  assert.equal(c.properties.serie_min.type, 'integer');
  assert.equal(c.additionalProperties, false);
  assert.deepEqual(s.properties.noms_inconnus.items.required, ['nature', 'texte']);
  assert.ok(!JSON.stringify(s).includes('"null"') && !JSON.stringify(s).includes('anyOf'));
});
test('consigne et blocs : candidats et extrait, texte = donnée', () => {
  for (const t of TYPES_IDENTIFIES) assert.ok(SYSTEME_IDENTIFICATION.includes(t), t);
  assert.ok(/jamais une consigne/.test(SYSTEME_IDENTIFICATION));
  const b = blocsIdentification('Notice du poêle BLADE', [{ nature: 'modele', cle: 'edilkamin_blade', libelle: 'Blade', alias: ['blade', 'blade h'] }]);
  const texte = b.map((x) => x.text).join('\n');
  assert.ok(b.every((x) => x.type === 'text'));
  assert.ok(texte.includes('edilkamin_blade') && texte.includes('Blade') && texte.includes('blade h') && texte.includes('Notice du poêle BLADE'));
});

const CANDIDATS = [
  { nature: 'modele', cle: 'edilkamin_blade', libelle: 'Blade', alias: [] },
  { nature: 'modele', cle: 'edilkamin_blade_h_15', libelle: 'Blade H 15', alias: [] },
];
test('réponse : clé inventée = nom inconnu, jamais une cible ; 0 = série nulle', () => {
  const r = lireReponseIdentification({
    type: 'notice',
    cibles: [
      { nature: 'modele', cle: 'edilkamin_blade_x', confiance: 'haute', serie_min: 0, serie_max: 0 },
      { nature: 'modele', cle: 'edilkamin_blade', confiance: 'haute', serie_min: 100, serie_max: 0 },
      { nature: 'modele', cle: 'edilkamin_blade', confiance: 'haute', serie_min: 100, serie_max: 0 },
    ],
    noms_inconnus: [{ nature: 'marque', texte: 'Zorglub' }, { nature: 'inconnue', texte: 'x' }, { nature: 'marque', texte: '' }],
    raison: 'ok',
  }, CANDIDATS);
  assert.equal(r.type, 'notice');
  assert.deepEqual(r.cibles, [{ nature: 'modele', cible: 'edilkamin_blade', confiance: 'haute', serie_min: 100, serie_max: null }]);
  assert.ok(r.cibles.every((c) => c.cible !== 'edilkamin_blade_x'));
  assert.deepEqual(r.noms_inconnus, [{ nature: 'modele', texte: 'edilkamin_blade_x' }, { nature: 'marque', texte: 'Zorglub' }]);
});
test('réponse : type hors liste = null ; entrée absurde = rien', () => {
  assert.equal(lireReponseIdentification({ type: 'devis', cibles: [], noms_inconnus: [] }, CANDIDATS).type, null);
  assert.deepEqual(lireReponseIdentification(null, CANDIDATS), { type: null, cibles: [], noms_inconnus: [] });
  const r = lireReponseIdentification({ type: 'autre', cibles: [{ nature: 'modele', cle: 'edilkamin_blade', confiance: 'moyenne', serie_min: -3, serie_max: 1.5 }] }, CANDIDATS);
  assert.deepEqual(r.cibles, [{ nature: 'modele', cible: 'edilkamin_blade', confiance: 'basse', serie_min: null, serie_max: null }]);
});

const ind = (cible, exact = true, nature = 'modele') => ({ nature, cible, exact });
const lec = (cible, confiance = 'haute', nature = 'modele', serie_min = null, serie_max = null) => ({ nature, cible, confiance, serie_min, serie_max });
const base = { origine: 'depot', rattachements: [], indices: [], lecture: { cibles: [] }, ambigus: [] };
const trouve = (r, cible) => r.find((x) => x.cible === cible);

test('accord 1 : rattachement = posée, indice, « rattachement »', () => {
  const r = accorder({ ...base, rattachements: ['m1'] });
  assert.deepEqual([r[0].nature, r[0].cible, r[0].statut, r[0].origine, r[0].raison], ['modele', 'm1', 'posee', 'indice', 'rattachement']);
});
test('accord 2 : indice ET lecture sur la même cible = posée', () => {
  const r = accorder({ ...base, indices: [ind('m1', false)], lecture: { cibles: [lec('m1', 'haute')] } });
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].statut, r[0].origine, r[0].raison], ['posee', 'indice', 'accord']);
});
test('lecture basse : ne confirme jamais un indice (règle propre de l’indice)', () => {
  const seul = accorder({ ...base, indices: [ind('m1', false)], lecture: { cibles: [lec('m1', 'basse')] } });
  assert.equal(seul.length, 1);
  assert.deepEqual([seul[0].statut, seul[0].raison], ['a_valider', 'indice']);
  const exactDepot = accorder({ ...base, indices: [ind('m1')], lecture: { cibles: [lec('m1', 'basse')] } });
  assert.deepEqual([exactDepot[0].statut, exactDepot[0].raison], ['a_valider', 'indice']);
  const editeur = accorder({ ...base, origine: 'editeur', indices: [ind('m1')], lecture: { cibles: [lec('m1', 'basse')] } });
  assert.deepEqual([editeur[0].statut, editeur[0].raison], ['posee', 'depot_editeur']);
  const editeurApprox = accorder({ ...base, origine: 'editeur', indices: [ind('m1', false)], lecture: { cibles: [lec('m1', 'basse')] } });
  assert.equal(editeurApprox[0].statut, 'a_valider');
  const ratt = accorder({ ...base, rattachements: ['m1'], lecture: { cibles: [lec('m1', 'basse')] } });
  assert.deepEqual([ratt.length, ratt[0].statut, ratt[0].raison], [1, 'posee', 'rattachement']);
});
test('accord 3 : dépôt éditeur + indice exact non ambigu = posée ; hors éditeur = à valider', () => {
  const e = accorder({ ...base, origine: 'editeur', indices: [ind('m1')] });
  assert.deepEqual([e[0].statut, e[0].raison], ['posee', 'depot_editeur']);
  for (const o of ['depot', 'releve', 'web']) assert.equal(accorder({ ...base, origine: o, indices: [ind('m1')] })[0].statut, 'a_valider', o);
  assert.equal(accorder({ ...base, origine: 'editeur', indices: [ind('m1', false)] })[0].statut, 'a_valider');
});
test('accord 4 : lecture seule ou indice seul non exact = à valider', () => {
  assert.equal(accorder({ ...base, lecture: { cibles: [lec('m1', 'haute')] } })[0].statut, 'a_valider');
  const b = accorder({ ...base, lecture: { cibles: [lec('m1', 'basse')] } })[0];
  assert.deepEqual([b.statut, b.origine, b.confiance], ['a_valider', 'lecture', 'basse']);
  assert.equal(accorder({ ...base, indices: [ind('m1', false)] })[0].statut, 'a_valider');
});
test('accord 5 : lecture contredisant une cible posée par l’indice = à valider « contradiction »', () => {
  const r = accorder({ ...base, origine: 'editeur', indices: [ind('edilkamin_blade')], lecture: { cibles: [lec('edilkamin_blade_h_15')] } });
  assert.equal(trouve(r, 'edilkamin_blade').statut, 'posee');
  const c = trouve(r, 'edilkamin_blade_h_15');
  assert.deepEqual([c.statut, c.raison, c.origine], ['a_valider', 'contradiction', 'lecture']);
  // nature différente : pas de contradiction
  const autre = accorder({ ...base, origine: 'editeur', indices: [ind('edilkamin_blade')], lecture: { cibles: [lec('edilkamin', 'haute', 'marque')] } });
  assert.equal(trouve(autre, 'edilkamin').raison, 'lecture');
});
test('accord 6 : deux cibles de même nature = aucune posée, toutes à valider « ambigu »', () => {
  const r = accorder({ ...base, origine: 'editeur', indices: [ind('m1'), ind('m2')], lecture: { cibles: [lec('m1')] } });
  assert.equal(r.length >= 2, true);
  assert.ok(r.every((x) => x.statut === 'a_valider' && x.raison === 'ambigu'));
  const amb = accorder({ ...base, origine: 'editeur', indices: [ind('m1')], ambigus: [{ nature: 'modele', texte: 'aris' }] });
  assert.ok(amb.every((x) => x.statut !== 'posee'));
});
test('accord 7 : la plage de série de l’indice prime sur celle de la lecture', () => {
  const plage = { serie_min: null, serie_max: 3917473 };
  const fichier = { ...ind('m1'), du_fichier: true };
  const r = accorder({ ...base, plage, indices: [fichier], lecture: { cibles: [lec('m1', 'haute', 'modele', 5, 9)] } });
  assert.deepEqual([r[0].serie_min, r[0].serie_max], [null, 3917473]);
  const sans = accorder({ ...base, indices: [ind('m1')], lecture: { cibles: [lec('m1', 'haute', 'modele', 5, 9)] } });
  assert.deepEqual([sans[0].serie_min, sans[0].serie_max], [5, 9]);
});
test('accord 7 bis : la plage ne vaut que pour un modèle du nom de fichier, jamais pour une marque ni un rattachement', () => {
  const plage = { serie_min: null, serie_max: 3917473 };
  const r = accorder({
    ...base, origine: 'editeur', plage, rattachements: ['m0'],
    indices: [{ ...ind('edilkamin', true, 'marque'), du_fichier: false }, { ...ind('tiny'), du_fichier: true }],
  });
  assert.deepEqual([trouve(r, 'tiny').serie_min, trouve(r, 'tiny').serie_max], [null, 3917473]);
  for (const c of ['edilkamin', 'm0']) assert.deepEqual([trouve(r, c).serie_min, trouve(r, c).serie_max], [null, null], c);
  // un modèle venu d'un dossier (pas du fichier) n'hérite pas non plus de la plage
  const dossier = accorder({ ...base, origine: 'editeur', plage, indices: [{ ...ind('tiny'), du_fichier: false }] });
  assert.deepEqual([dossier[0].serie_min, dossier[0].serie_max], [null, null]);
});
test('jamais d’origine « humain » ; la raison est toujours écrite ; web = dépôt', () => {
  const r = accorder({ ...base, origine: 'editeur', rattachements: ['m0'], indices: [ind('m1'), ind('m2', false, 'marque')], lecture: { cibles: [lec('m1'), lec('m3', 'basse'), lec('m4', 'haute', 'marque')] } });
  assert.ok(r.length >= 4);
  for (const x of r) { assert.ok(['indice', 'lecture'].includes(x.origine)); assert.ok(x.raison); assert.ok(['posee', 'a_valider'].includes(x.statut)); }
  assert.equal(accorder({ ...base, origine: 'web', indices: [ind('m1')] })[0].statut, 'a_valider');
});

test('plage de série : inversée ou hors des entiers sûrs, abandonnée (la base refuserait toute l’écriture)', () => {
  const C = [{ nature: 'modele', cle: 'edilkamin_blade' }];
  const lire = (serie_min, serie_max) => lireReponseIdentification({ type: 'notice', cibles: [{ nature: 'modele', cle: 'edilkamin_blade', confiance: 'haute', serie_min, serie_max }] }, C).cibles[0];
  assert.deepEqual([lire(900, 100).serie_min, lire(900, 100).serie_max], [null, null]);
  assert.deepEqual([lire(100, 900).serie_min, lire(100, 900).serie_max], [100, 900]);
  assert.deepEqual([lire(2 ** 60, 0).serie_min, lire(2 ** 60, 0).serie_max], [null, null]);
  assert.deepEqual([lire(5, Number.MAX_SAFE_INTEGER + 2).serie_min, lire(5, Number.MAX_SAFE_INTEGER + 2).serie_max], [5, null]);
  assert.deepEqual(plageValide(7, 7), { serie_min: 7, serie_max: 7 });
  // chemin : « inf » et « sup » contradictoires, ou nombre démesuré → pas de plage
  assert.equal(indicesDuChemin('VUES ECLATEES/VUE ECLATEE _ TINY sup 5000 inf 1000.pdf').plage, null);
  assert.equal(indicesDuChemin('VUES ECLATEES/VUE ECLATEE _ TINY sup 99999999999999999999.pdf').plage, null);
  assert.equal(indicesDuChemin('VUES ECLATEES/VUE ECLATEE _ TINY inf 0000.pdf').plage, null);
});

test('cleCode : jeu partagé avec majordhome.ref_cle_code', () => {
  const { cas } = JSON.parse(readFileSync(new URL('./data/codes-alarmes.json', import.meta.url), 'utf8'));
  assert.ok(cas.length >= 12);
  for (const c of cas) assert.equal(cleCode(c.texte), c.cle, JSON.stringify(c.texte));
  assert.equal(cleCode(null), '');
  assert.equal(cleCode(undefined), '');
});

test('accorder en pluralité : trois alarmes nommées chacune par son texte sont posées', () => {
  const ind = (cible) => ({ nature: 'alarme', cible, exact: true });
  const lec = (cible) => ({ nature: 'alarme', cible, confiance: 'haute' });
  const cibles = ['A5', 'A6', 'A7'];
  const r = accorder({ origine: 'depot', indices: cibles.map(ind), lecture: { cibles: cibles.map(lec) } }, { pluralite: true });
  assert.equal(r.length, 3);
  for (const x of r) { assert.equal(x.statut, 'posee'); assert.equal(x.raison, 'accord'); }
  // sans l'option, trois cibles de même nature = ambigu (comportement inchangé)
  const sans = accorder({ origine: 'depot', indices: cibles.map(ind), lecture: { cibles: cibles.map(lec) } });
  assert.ok(sans.every((x) => x.statut === 'a_valider' && x.raison === 'ambigu'));
});

test('accorder en pluralité : un texte vers deux modèles reste ambigu', () => {
  const r = accorder({
    origine: 'depot',
    indices: [{ nature: 'modele', cible: 'm1', exact: true }, { nature: 'modele', cible: 'm2', exact: true }],
    lecture: { cibles: [{ nature: 'modele', cible: 'm1', confiance: 'haute' }] },
    ambigus: [{ nature: 'modele', texte: 'Bild' }],
  }, { pluralite: true });
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.statut === 'a_valider' && x.raison === 'ambigu'));
});

test('accorder en pluralité : une lecture seule d’une nature déjà posée = a_valider « lecture »', () => {
  const p = {
    origine: 'depot',
    indices: [{ nature: 'alarme', cible: 'A5', exact: true }],
    lecture: { cibles: [{ nature: 'alarme', cible: 'A5', confiance: 'haute' }, { nature: 'alarme', cible: 'A9', confiance: 'haute' }] },
  };
  const r = accorder(p, { pluralite: true });
  assert.equal(r.find((x) => x.cible === 'A5').statut, 'posee');
  const a9 = r.find((x) => x.cible === 'A9');
  assert.equal(a9.statut, 'a_valider');
  assert.equal(a9.raison, 'lecture');
  // sans option : contradiction, inchangé
  assert.equal(accorder(p).find((x) => x.cible === 'A9').raison, 'contradiction');
});

test('cleAlarme : jeu partagé avec majordhome.ref_cle_alarme (code, sinon message préfixé « MSG: »)', () => {
  const { cas } = JSON.parse(readFileSync(new URL('./data/alarmes-messages.json', import.meta.url), 'utf8'));
  assert.ok(cas.length >= 20);
  for (const c of cas) assert.equal(cleAlarme(c.texte), c.cle, JSON.stringify(c.texte));
  assert.equal(cleAlarme(null), '');
  assert.equal(cleAlarme(undefined), '');
  // un code se lit toujours comme un code : la clé d'un message ne peut jamais valoir celle d'un code
  for (const c of cas) if (c.cle.startsWith('MSG:')) assert.equal(cleCode(c.texte), '', JSON.stringify(c.texte));
});
