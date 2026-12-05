// scripts/documents/bibliotheque.test.mjs — tableau croisé de la bibliothèque (src/lib/documents/bibliotheque.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIBELLES_TYPE, LIBELLES_ETAT, LIBELLES_ORIGINE, FILTRES_VIDES, filtresDepuisUrl, urlDepuisFiltres,
  construireTableau, documentsDeCase, sourceOuverture, optionsDeFiltre, filtresActifs, compterDocuments,
} from '../../src/lib/documents/bibliotheque.js';

// Marque « INVICTA » au référentiel, documents communs marqués « Invicta ». d1 (relevé, notice) sert m1, m2, m3 ;
// m4 est installé sans document ; d2 (commun, fiche technique) n'a aucun lien : une autre entreprise l'a apporté ;
// d3 (entreprise, autre) vaut pour toute la marque ; d4 (entreprise, à classer) est sur m1 ; d5 (DEVILLE) est prêt.
const DONNEES = {
  documents: [
    { id: 'd1', partage: true, titre: 'Notice Altea', type: 'notice', marque: 'Invicta', etat: 'en_attente', origine: 'releve', copie: null, fichier: 'o/site/doc-1.pdf' },
    { id: 'd2', partage: true, titre: 'Fiche Lodi', type: 'fiche_technique', marque: 'invicta', etat: 'pret', origine: 'depot', copie: 'md5_2.pdf', fichier: null },
    { id: 'd3', partage: false, titre: 'Conditions de garantie', type: 'autre', marque: 'INVICTA', etat: 'non_indexe', origine: 'depot', copie: null, fichier: 'o/equipment-models/g.pdf' },
    { id: 'd4', partage: false, titre: 'a.pdf', type: 'a_classer', marque: 'Invicta ', etat: 'non_indexe', origine: 'depot', copie: null, fichier: 'o/equipment-models/a.pdf' },
    { id: 'd5', partage: true, titre: 'Notice Chamane', type: 'notice', marque: 'Deville', etat: 'pret', origine: 'web', copie: 'md5_5.pdf', fichier: null },
  ],
  liens: [
    { document_id: 'd1', modele_id: 'm1', portee: 'modele' },
    { document_id: 'd1', modele_id: 'm2', portee: 'modele' },
    { document_id: 'd1', modele_id: 'm3', portee: 'modele' },
    { document_id: 'd3', modele_id: null, portee: 'marque' },
    { document_id: 'd4', modele_id: 'm1', portee: 'modele' },
    { document_id: 'd5', modele_id: 'm9', portee: 'modele' },
  ],
  modeles: [
    { id: 'm1', marque: 'INVICTA', nom: 'Altea', installe: true },
    { id: 'm2', marque: 'INVICTA', nom: 'Bradford', installe: false },
    { id: 'm3', marque: 'INVICTA', nom: 'Chamane 10', installe: false },
    { id: 'm4', marque: 'INVICTA', nom: 'Lodi', installe: true },
    { id: 'm9', marque: 'DEVILLE', nom: 'Chamane', installe: false },
  ],
};
const marque = (t, cle) => t.marques.find((m) => m.cle === cle);
const ligne = (t, cleMarque, cleLigne) => marque(t, cleMarque)?.lignes.find((l) => l.cle === cleLigne);

test('libellés des types, des états et des origines', () => {
  assert.deepEqual(LIBELLES_TYPE, { notice: 'Notice', fiche_technique: 'Fiche technique', procedure: 'Procédure', vue_eclatee: 'Vue éclatée', bulletin: 'Bulletin', autre: 'Autre', a_classer: 'À classer' });
  assert.deepEqual(LIBELLES_ETAT, { pret: 'Prêt', en_attente: 'En attente', en_cours: 'En cours', echec: 'En échec', non_indexe: 'Non indexé' });
  assert.deepEqual(LIBELLES_ORIGINE, { releve: 'Fabricant', depot: 'Déposé', web: 'Trouvé sur le web', editeur: 'Éditeur' });
});

test('un document qui sert trois modèles compte une fois dans sa marque et dans le total', () => {
  const t = construireTableau(DONNEES, FILTRES_VIDES);
  const invicta = t.marques.find((m) => m.marque === 'INVICTA');
  assert.equal(invicta.parType.notice, 1);
  assert.equal(invicta.lignes.filter((l) => l.parType.notice === 1).length, 3);
  assert.equal(invicta.total, 4);
  assert.equal(t.total, 5);
  assert.deepEqual(t.parType, { notice: 2, fiche_technique: 1, autre: 1, a_classer: 1 });
});
test('marque : « Invicta » et « INVICTA » font une seule ligne, affichée en majuscules', () => {
  const t = construireTableau(DONNEES, FILTRES_VIDES);
  assert.equal(t.marques.filter((m) => m.cle === 'invicta').length, 1);
  assert.deepEqual(t.marques.map((m) => m.marque), ['DEVILLE', 'INVICTA']);
});
test('un modèle installé sans document a sa ligne, à zéro', () => {
  const l = ligne(construireTableau(DONNEES, FILTRES_VIDES), 'invicta', 'm4');
  assert.equal(l.installe, true);
  assert.equal(l.total, 0);
  assert.equal(l.genre, 'modele');
  assert.equal(l.nom, 'Lodi');
});
test('un document sans modèle connu va sous « Autres modèles »', () => {
  const l = marque(construireTableau(DONNEES, FILTRES_VIDES), 'invicta').lignes.find((x) => x.genre === 'autres');
  assert.equal(l.nom, 'Autres modèles');
  assert.equal(l.total, 1);
  assert.equal(l.parType.fiche_technique, 1);
});
test('un document de portée « marque » va sous « Toute la marque »', () => {
  const l = marque(construireTableau(DONNEES, FILTRES_VIDES), 'invicta').lignes.find((x) => x.genre === 'marque');
  assert.equal(l.nom, 'Toute la marque');
  assert.equal(l.total, 1);
  assert.equal(l.parType.autre, 1);
});
test('ordre des lignes : toute la marque, les modèles par nom, autres modèles', () => {
  assert.deepEqual(marque(construireTableau(DONNEES, FILTRES_VIDES), 'invicta').lignes.map((l) => l.nom),
    ['Toute la marque', 'Altea', 'Bradford', 'Chamane 10', 'Lodi', 'Autres modèles']);
});
test('un lien vers un modèle absent de la liste retombe sous « Autres modèles »', () => {
  const d = { ...DONNEES, liens: [...DONNEES.liens, { document_id: 'd2', modele_id: 'inconnu', portee: 'modele' }] };
  const l = marque(construireTableau(d, FILTRES_VIDES), 'invicta').lignes.find((x) => x.genre === 'autres');
  assert.equal(l.total, 1);
  assert.equal(construireTableau(d, FILTRES_VIDES).total, 5);
});
test('un document sans marque suit la marque de son modèle, sinon « Sans marque », en dernier', () => {
  const d = {
    ...DONNEES,
    documents: [...DONNEES.documents,
      { id: 'd6', partage: true, titre: 'Sans marque lié', type: 'notice', marque: null, etat: 'pret', origine: 'depot' },
      { id: 'd7', partage: true, titre: 'Sans marque', type: 'notice', marque: '', etat: 'pret', origine: 'depot' }],
    liens: [...DONNEES.liens, { document_id: 'd6', modele_id: 'm2', portee: 'modele' }],
  };
  const t = construireTableau(d, FILTRES_VIDES);
  assert.equal(ligne(t, 'invicta', 'm2').total, 2);
  assert.deepEqual(t.marques.map((m) => m.marque), ['DEVILLE', 'INVICTA', 'Sans marque']);
  assert.equal(t.marques[2].total, 1);
  assert.equal(t.total, 7);
});
test('la colonne « À classer » n’existe que s’il y a un document à classer', () => {
  assert.ok(construireTableau(DONNEES, FILTRES_VIDES).colonnes.includes('a_classer'));
  assert.ok(!construireTableau({ ...DONNEES, documents: DONNEES.documents.filter((d) => d.type !== 'a_classer') }, FILTRES_VIDES).colonnes.includes('a_classer'));
});
test('ordre des colonnes', () => {
  assert.deepEqual(construireTableau(DONNEES, FILTRES_VIDES).colonnes, ['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin', 'autre', 'a_classer']);
});
test('un type inconnu compte sous « Autre »', () => {
  const d = { ...DONNEES, documents: [...DONNEES.documents, { id: 'd8', partage: true, titre: 'X', type: 'devis', marque: 'Deville', etat: 'pret', origine: 'depot' }] };
  assert.equal(marque(construireTableau(d, FILTRES_VIDES), 'deville').parType.autre, 1);
});
test('filtre « propre à l’entreprise » : les documents partagés disparaissent, les totaux suivent', () => {
  const t = construireTableau(DONNEES, { ...FILTRES_VIDES, partage: 'entreprise' });
  assert.equal(t.total, 2); // d3 et d4
  assert.deepEqual(t.marques.map((m) => m.marque), ['INVICTA']);
  assert.equal(construireTableau(DONNEES, { ...FILTRES_VIDES, partage: 'partage' }).total, 3);
});
test('filtres état, origine, type, marque', () => {
  assert.equal(construireTableau(DONNEES, { ...FILTRES_VIDES, etat: 'pret' }).total, 2); // d2, d5
  assert.equal(construireTableau(DONNEES, { ...FILTRES_VIDES, origine: 'depot' }).total, 3); // d2, d3, d4
  assert.equal(construireTableau(DONNEES, { ...FILTRES_VIDES, type: 'notice' }).total, 2); // d1, d5
  const t = construireTableau(DONNEES, { ...FILTRES_VIDES, marque: 'deville' });
  assert.equal(t.total, 1);
  assert.deepEqual(t.marques.map((m) => m.cle), ['deville']);
});
test('recherche par nom de modèle : seules les lignes qui correspondent restent, sans accent ni casse', () => {
  const t = construireTableau(DONNEES, { ...FILTRES_VIDES, q: 'altéa' });
  assert.deepEqual(marque(t, 'invicta').lignes.map((l) => l.nom), ['Altea']);
  assert.equal(t.total, 2); // d1 et d4, sur m1
  assert.equal(marque(t, 'deville'), undefined);
  // un mot commun à deux marques garde les deux
  assert.deepEqual(construireTableau(DONNEES, { ...FILTRES_VIDES, q: 'CHAMANE' }).marques.map((m) => m.marque), ['DEVILLE', 'INVICTA']);
});
test('avec un filtre de document, un modèle installé sans document n’est plus listé', () => {
  assert.equal(ligne(construireTableau(DONNEES, { ...FILTRES_VIDES, etat: 'pret' }), 'invicta', 'm4'), undefined);
  assert.equal(ligne(construireTableau(DONNEES, { ...FILTRES_VIDES, partage: 'partage' }), 'invicta', 'm4'), undefined);
  // la recherche d'un modèle n'est pas un filtre de document : le modèle installé sans document reste visible
  assert.equal(ligne(construireTableau(DONNEES, { ...FILTRES_VIDES, q: 'lodi' }), 'invicta', 'm4').total, 0);
});
test('une marque sans document ni modèle retenu n’est pas rendue', () => {
  assert.equal(marque(construireTableau(DONNEES, { ...FILTRES_VIDES, type: 'procedure' }), 'invicta'), undefined);
});
test('case → documents, sans doublon, triés par titre', () => {
  assert.deepEqual(documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'invicta', ligne: 'm1', type: 'notice' }).map((d) => d.id), ['d1']);
  assert.deepEqual(documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'invicta', ligne: 'm1' }).map((d) => d.id), ['d4', 'd1']);
  assert.deepEqual(documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'invicta' }).map((d) => d.id), ['d4', 'd3', 'd2', 'd1']);
  assert.deepEqual(documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'invicta', type: 'notice' }).map((d) => d.id), ['d1']);
  assert.deepEqual(documentsDeCase(DONNEES, { ...FILTRES_VIDES, partage: 'partage' }, { marque: 'invicta', ligne: 'm1' }).map((d) => d.id), ['d1']);
  assert.deepEqual(documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'inconnue' }), []);
  assert.deepEqual(documentsDeCase(undefined, FILTRES_VIDES, { marque: 'invicta' }), []);
});
test('ouverture : le fichier de l’entreprise, sinon la copie commune, sinon rien', () => {
  assert.deepEqual(sourceOuverture({ fichier: 'o/f.pdf', copie: 'c.pdf' }), { bucket: 'product-documents', chemin: 'o/f.pdf' });
  assert.deepEqual(sourceOuverture({ fichier: null, copie: 'c.pdf' }), { bucket: 'documents-communs', chemin: 'c.pdf' });
  assert.equal(sourceOuverture({ fichier: null, copie: null }), null);
  assert.equal(sourceOuverture(null), null);
});
test('filtres ↔ URL : aller et retour, rien pour les valeurs par défaut', () => {
  assert.equal(urlDepuisFiltres(FILTRES_VIDES), '');
  const f = { ...FILTRES_VIDES, marque: 'invicta', partage: 'partage', q: 'lodi' };
  assert.deepEqual(filtresDepuisUrl(new URLSearchParams(urlDepuisFiltres(f))), f);
  const tout = { marque: 'la nordica', type: 'fiche_technique', etat: 'echec', origine: 'web', partage: 'entreprise', q: 'Extra flame 8' };
  assert.deepEqual(filtresDepuisUrl(new URLSearchParams(urlDepuisFiltres(tout))), tout);
  assert.equal(filtresDepuisUrl(new URLSearchParams('partage=nimporte')).partage, 'tous');
  assert.equal(filtresDepuisUrl(new URLSearchParams('type=devis&etat=x&origine=y')).type, '');
  assert.deepEqual(filtresDepuisUrl(new URLSearchParams('marque=INVICTA%20')), { ...FILTRES_VIDES, marque: 'invicta' });
  assert.deepEqual(filtresDepuisUrl(undefined), FILTRES_VIDES);
});
test('filtresActifs : la recherche et tout filtre autre que le défaut', () => {
  assert.equal(filtresActifs(FILTRES_VIDES), false);
  assert.equal(filtresActifs({ ...FILTRES_VIDES, q: 'a' }), true);
  assert.equal(filtresActifs({ ...FILTRES_VIDES, partage: 'partage' }), true);
  assert.equal(filtresActifs(undefined), false);
});
test('options de filtre : ce que les données contiennent, dans l’ordre des libellés', () => {
  const o = optionsDeFiltre(DONNEES);
  assert.deepEqual(o.marques, [{ value: 'deville', label: 'DEVILLE' }, { value: 'invicta', label: 'INVICTA' }]);
  assert.deepEqual(o.types, ['notice', 'fiche_technique', 'autre', 'a_classer']);
  assert.deepEqual(o.etats, ['pret', 'en_attente', 'non_indexe']);
  assert.deepEqual(o.origines, ['releve', 'depot', 'web']);
  assert.deepEqual(optionsDeFiltre(null), { marques: [], types: [], etats: [], origines: [] });
});
test('compte des documents : total et partagés, sans filtre', () => {
  assert.deepEqual(compterDocuments(DONNEES), { total: 5, partages: 3 });
  assert.deepEqual(compterDocuments(undefined), { total: 0, partages: 0 });
});
test('données absentes ou abîmées : un tableau vide, jamais une erreur', () => {
  assert.equal(construireTableau(undefined, FILTRES_VIDES).total, 0);
  assert.deepEqual(construireTableau(undefined, undefined).marques, []);
  assert.equal(construireTableau({ documents: null, liens: [{}], modeles: [null] }, FILTRES_VIDES).marques.length, 0);
  const t = construireTableau({ documents: [null, { id: 'x' }, { id: 'x' }], liens: [null, { document_id: 'x' }], modeles: [{ id: 'm' }] }, FILTRES_VIDES);
  assert.equal(t.total, 1); // un identifiant en double ne compte qu'une fois
});

test('identifiant d’une case : marque, ligne et type, vides quand absents', async () => {
  const { idDeCase } = await import('../../src/lib/documents/bibliotheque.js');
  assert.equal(idDeCase({ marque: 'invicta', ligne: 'm1', type: 'notice' }), 'invicta|m1|notice');
  assert.equal(idDeCase({ marque: 'invicta' }), 'invicta||');
  assert.equal(idDeCase({ marque: '', type: 'autre' }), '||autre');
  assert.equal(idDeCase(null), '||');
});

// R701 (recette du 2026-12-05) : une marque dépliée d'office (une seule marque, ou une recherche) se replie au clic.
test('marque dépliée d’office : elle se replie au clic, puis se redéplie', async () => {
  const { marqueOuverte, basculerMarque, PLIAGE_VIDE } = await import('../../src/lib/documents/bibliotheque.js');
  let p = PLIAGE_VIDE;
  assert.equal(marqueOuverte(p, 'INVICTA', true), true);
  p = basculerMarque(p, 'INVICTA', true);
  assert.equal(marqueOuverte(p, 'INVICTA', true), false);
  p = basculerMarque(p, 'INVICTA', true);
  assert.equal(marqueOuverte(p, 'INVICTA', true), true);
});

test('marque repliée par défaut : le clic la déplie, et le repli forcé ne déborde pas sur l’autre mode', async () => {
  const { marqueOuverte, basculerMarque, PLIAGE_VIDE } = await import('../../src/lib/documents/bibliotheque.js');
  let p = PLIAGE_VIDE;
  assert.equal(marqueOuverte(p, 'INVICTA', false), false);
  p = basculerMarque(p, 'INVICTA', false);
  assert.equal(marqueOuverte(p, 'INVICTA', false), true);
  assert.equal(marqueOuverte(p, 'DEVILLE', false), false);
  // Replier pendant une recherche ne referme pas la marque quand la recherche est effacée.
  let q = basculerMarque(PLIAGE_VIDE, 'INVICTA', false);
  q = basculerMarque(q, 'INVICTA', true);
  assert.equal(marqueOuverte(q, 'INVICTA', true), false);
  assert.equal(marqueOuverte(q, 'INVICTA', false), true);
  assert.equal(PLIAGE_VIDE.ouvertes.size + PLIAGE_VIDE.fermees.size, 0); // jamais modifié
});

test('document de l’éditeur : partagé, origine « Éditeur » filtrable, rangé sous le modèle que ses étiquettes désignent', () => {
  const donnees = {
    documents: [...DONNEES.documents,
      { id: 'd6', partage: true, titre: 'VUE ECLATEE _ ALTEA', type: 'a_identifier', marque: 'invicta', etat: 'pret', origine: 'editeur', copie: 'md5_6.pdf', fichier: null }],
    liens: [...DONNEES.liens, { document_id: 'd6', modele_id: 'm1', portee: 'modele' }],
    modeles: DONNEES.modeles,
  };
  assert.ok(optionsDeFiltre(donnees).origines.includes('editeur'));
  const t = construireTableau(donnees, { ...FILTRES_VIDES, origine: 'editeur' });
  assert.equal(t.total, 1);
  assert.equal(ligne(t, 'invicta', 'm1').total, 1);
  // « à identifier » n'est pas une colonne : il compte sous « Autre » le temps d'être identifié
  assert.equal(t.parType.autre, 1);
  assert.deepEqual(sourceOuverture(donnees.documents.at(-1)), { bucket: 'documents-communs', chemin: 'md5_6.pdf' });
});
