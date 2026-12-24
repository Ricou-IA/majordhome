// node --test scripts/ia/fenetre-pieces.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boutonRecherche, rechercheWebOuverte, etatDeLaNotice, etagesVisibles, noticeARepondu, actionNotice, libellePrix, prixQuestion, prixWeb,
  messageEpuise, messageErreurNotice, refusDemande, libelleProgression, lignesNomenclature, designationPiece,
  estSurLaCarte, gestePiece, libelleAttente, relectureAutomatique, documentCite, webPayable, etapeFermeture, etatNomenclature, MESSAGE_NOMENCLATURE_INDISPONIBLE, libelleCitation, lireReponse, NOMENCLATURE_MAX,
} from '../../src/lib/ia/fenetrePieces.js';

const iaOn = { modules: { ia_service: true, entretiens: true } };
const iaSansEntretiens = { modules: { ia_service: true } };

test('boutonRecherche : la fenêtre avec le module IA, sinon rien ; jamais sans le droit', () => {
  assert.equal(boutonRecherche(iaOn, true), 'notice');
  assert.equal(boutonRecherche(iaSansEntretiens, true), null, 'le dépannage améliore Entretiens');
  assert.equal(boutonRecherche({ modules: { assistant: true } }, true), null);
  assert.equal(boutonRecherche({ modules: {} }, true), null);
  assert.equal(boutonRecherche(iaOn, false), null);
  assert.equal(boutonRecherche(null, true), null);
});

test('rechercheWebOuverte : module IA', () => {
  assert.equal(rechercheWebOuverte(iaOn), true);
  assert.equal(rechercheWebOuverte(iaSansEntretiens), false);
  assert.equal(rechercheWebOuverte({ modules: { assistant: true } }), false);
  assert.equal(rechercheWebOuverte(null), false);
});

test('etatDeLaNotice : chargement, erreur, prêt, sinon la raison de l’edge', () => {
  assert.equal(etatDeLaNotice(null, { isLoading: true }), 'chargement');
  assert.equal(etatDeLaNotice(null, { error: new Error('x') }), 'erreur');
  assert.equal(etatDeLaNotice(null, {}), 'chargement');
  assert.equal(etatDeLaNotice({ peutDemander: true, raison: null }, {}), 'pret');
  assert.equal(etatDeLaNotice({ peutDemander: false, raison: 'sans_modele' }, {}), 'sans_modele');
  assert.equal(etatDeLaNotice({ peutDemander: false, raison: null }, {}), 'erreur');
});

test('etagesVisibles : le web seulement après la notice, ou quand elle est impossible', () => {
  assert.deepEqual(etagesVisibles({ etatNotice: 'pret', aRepondu: false }), { notice: true, web: false });
  assert.deepEqual(etagesVisibles({ etatNotice: 'pret', aRepondu: true }), { notice: true, web: true });
  assert.deepEqual(etagesVisibles({ etatNotice: 'sans_modele', aRepondu: false }), { notice: false, web: true });
  assert.deepEqual(etagesVisibles({ etatNotice: 'sans_document', aRepondu: false }), { notice: false, web: true });
  assert.deepEqual(etagesVisibles({ etatNotice: 'document_illisible', aRepondu: false }), { notice: false, web: true });
  assert.deepEqual(etagesVisibles({ etatNotice: 'preparation_en_cours', aRepondu: false }), { notice: true, web: false });
  assert.deepEqual(etagesVisibles({ etatNotice: 'credits_epuises', aRepondu: false }), { notice: true, web: false });
  assert.deepEqual(etagesVisibles({ etatNotice: 'chargement', aRepondu: false }), { notice: true, web: false });
  // recherche web fermée : elle serait refusée par son edge
  assert.deepEqual(etagesVisibles({ etatNotice: 'sans_modele', aRepondu: false, webOuvert: false }), { notice: false, web: false });
});

test('noticeARepondu : une réponse affichée ou une question gardée', () => {
  assert.equal(noticeARepondu({ reponseCourante: null, questions: [] }), false);
  assert.equal(noticeARepondu({ reponseCourante: { reponse: {} }, questions: [] }), true);
  assert.equal(noticeARepondu({ reponseCourante: null, questions: [{ id: 'q' }] }), true);
  assert.equal(noticeARepondu({}), false);
});

test('actionNotice : préparer, demander, ou rien', () => {
  assert.equal(actionNotice('pret'), 'demander');
  assert.equal(actionNotice('preparation_en_cours'), 'preparer');
  assert.equal(actionNotice('credits_epuises'), null);
  assert.equal(actionNotice('chargement'), null);
});

test('actionNotice : préparation automatique → attendre (plus de bouton), sinon préparer', () => {
  assert.equal(actionNotice('preparation_en_cours', { preparation: 'automatique' }), 'attendre');
  assert.equal(actionNotice('preparation_en_cours', { preparation: 'manuelle' }), 'preparer');
  assert.equal(actionNotice('preparation_en_cours', null), 'preparer');
  assert.equal(actionNotice('pret', { preparation: 'automatique' }), 'demander');
});

test('libelleAttente : où en est la préparation automatique', () => {
  assert.equal(libelleAttente(null), 'Documents en cours de préparation, prêts dans quelques minutes.');
  assert.equal(libelleAttente({ documents: [{ statut: 'pret' }, { statut: 'a_preparer' }, { statut: 'en_cours' }] }),
    'Documents en cours de préparation, prêts dans quelques minutes. 1 document sur 3 est prêt.');
  assert.equal(libelleAttente({ documents: [{ statut: 'pret' }, { statut: 'pret' }, { statut: 'a_preparer' }] }),
    'Documents en cours de préparation, prêts dans quelques minutes. 2 documents sur 3 sont prêts.');
  assert.equal(libelleAttente({ documents: [{ statut: 'echec' }, { statut: 'a_preparer' }] }),
    'Documents en cours de préparation, prêts dans quelques minutes. Un document n’a pas pu être lu.');
});

test('relectureAutomatique : on relit l’état toutes les 10 s seulement pendant une préparation automatique', () => {
  assert.equal(relectureAutomatique({ raison: 'preparation_en_cours', preparation: 'automatique' }), 10000);
  assert.equal(relectureAutomatique({ raison: 'preparation_en_cours', preparation: 'manuelle' }), false);
  assert.equal(relectureAutomatique({ peutDemander: true, raison: null, preparation: 'automatique' }), false);
  assert.equal(relectureAutomatique(null), false);
});

test('libellePrix', () => {
  assert.equal(libellePrix(1), '≈ 1 crédit');
  assert.equal(libellePrix(3), '≈ 3 crédits');
  assert.equal(libellePrix(0), '≈ 0 crédit');
  assert.equal(libellePrix(null), '');
  assert.equal(libellePrix(Number.NaN), '');
  assert.equal(prixQuestion({ estimation: 3 }), '≈ 3 crédits');
  assert.equal(prixQuestion(null), '');
  assert.equal(prixWeb(), '≈ 120 crédits');
});

test('messageEpuise selon le palier', () => {
  assert.match(messageEpuise('simple'), /version IA/);
  assert.match(messageEpuise('simple'), /mois prochain/);
  assert.match(messageEpuise('ia'), /mois prochain/);
  assert.doesNotMatch(messageEpuise('ia'), /version IA/);
});

test('messageErreurNotice : crédits épuisés selon le palier, sinon messageIa, jamais le code brut', () => {
  assert.match(messageErreurNotice({ code: 'credits_epuises' }, 'simple'), /version IA/);
  assert.match(messageErreurNotice({ code: 'donnee_client' }, 'ia'), /donnée du client/);
  assert.doesNotMatch(messageErreurNotice({ code: 'service_injoignable' }, 'ia'), /service_injoignable/);
  assert.doesNotMatch(messageErreurNotice(null, 'ia'), /null|undefined/);
});

test('refusDemande : vide, trop longue, sinon null', () => {
  assert.equal(refusDemande('  '), 'demande_vide');
  assert.equal(refusDemande('x'.repeat(501)), 'demande_trop_longue');
  assert.equal(refusDemande('le poêle s’éteint'), null);
});

test('libelleProgression', () => {
  assert.equal(libelleProgression(null), 'Préparation de la notice, une seule fois.');
  assert.equal(
    libelleProgression({ document: 'Notice', pagesFaites: 4, nbPages: 12 }),
    'Préparation de la notice, une seule fois. Notice : 4 pages sur 12.',
  );
  assert.equal(
    libelleProgression({ document: 'Notice', pagesFaites: null, nbPages: null }),
    'Préparation de la notice, une seule fois. Notice.',
  );
  assert.equal(
    libelleProgression({ document: 'Notice', pagesFaites: 1, nbPages: 3 }),
    'Préparation de la notice, une seule fois. Notice : 1 page sur 3.',
  );
});

const parts = [
  { id: 'l1', repere: '12', piece_reference: 'RA-100', piece_name: 'Résistance d’allumage' },
  { id: 'l2', repere: '30', piece_reference: 'MO-7', piece_name: 'Motoréducteur' },
];

test('lignesNomenclature : rien sans saisie, filtre sinon, plafonné', () => {
  assert.deepEqual(lignesNomenclature(parts, ''), { lignes: [], total: 0 });
  const r = lignesNomenclature(parts, 'résistance');
  assert.equal(r.total, 1);
  assert.equal(r.lignes[0].id, 'l1');
  assert.equal(lignesNomenclature(parts, '30').lignes[0].id, 'l2');
  const beaucoup = Array.from({ length: NOMENCLATURE_MAX + 5 }, (_, i) => ({ id: `x${i}`, repere: '1', piece_reference: `R${i}`, piece_name: 'vis' }));
  const p = lignesNomenclature(beaucoup, 'vis');
  assert.equal(p.total, NOMENCLATURE_MAX + 5);
  assert.equal(p.lignes.length, NOMENCLATURE_MAX);
});

test('lignesNomenclature : une phrase se cherche mot par mot (recette R302)', () => {
  const lodi = [
    { id: 'v', repere: 'ACC', piece_reference: '1251114300', piece_name: 'VITRE' },
    { id: 'c', repere: '51', piece_reference: 'AT610136A', piece_name: 'CENDRIER POELE' },
    { id: 'j1', repere: 'ACC', piece_reference: '1090300100', piece_name: 'JOINT EXTRACTEUR AU METRE' },
    { id: 'jp', repere: 'ACC', piece_reference: '1090001110', piece_name: 'JOINT D11 PORTE ACIER' },
    { id: 'j2', repere: 'ACC', piece_reference: '1090811709', piece_name: 'JOINT TRAPPE FUMEE RIGIDE' },
  ];
  const ids = (saisie) => lignesNomenclature(lodi, saisie).lignes.map((l) => l.id);
  // La phrase entière ne figure dans aucune désignation : chaque mot utile est cherché.
  assert.deepEqual(ids('La vitre est fêlée, quelle pièce commander ?'), ['v']);
  assert.deepEqual(ids('ma vitre est cassée que faire ?'), ['v']);
  // Le plus de mots trouvés d'abord ; « poêle » (l'appareil lui-même) n'est pas un mot de recherche.
  assert.deepEqual(ids('joint de porte du poêle'), ['jp', 'j1', 'j2']);
  // Une saisie qui trouve déjà quelque chose telle quelle garde le comportement d'avant (repères, mot seul).
  assert.deepEqual(ids('joint'), ['j1', 'jp', 'j2']);
  assert.deepEqual(ids('51'), ['c']);
  // Rien d'utile dans la phrase : rien.
  assert.deepEqual(ids('comment faire pour le poêle ?'), []);
  assert.deepEqual(ids('Comment remplacer le ballon d\'eau chaude ?'), []);
});

test('designationPiece : pièce trouvée = désignation de la nomenclature', () => {
  assert.equal(designationPiece({ statut: 'trouvee', designation: 'résistance', ligne: { piece_name: 'Résistance d’allumage' } }), 'Résistance d’allumage');
  assert.equal(designationPiece({ statut: 'a_verifier', designation: 'Joint de porte', ligne: null }), 'Joint de porte');
  assert.equal(designationPiece({ statut: 'trouvee', designation: 'x', ligne: {} }), 'x');
});

test('estSurLaCarte : même appareil, même référence, même repère', () => {
  const selections = [{ equipment_id: 'e1', piece_reference: 'RA-100', repere: '12', quantity: 2 }];
  assert.equal(estSurLaCarte(selections, 'e1', parts[0]), true);
  assert.equal(estSurLaCarte(selections, 'e2', parts[0]), false);
  assert.equal(estSurLaCarte(selections, 'e1', parts[1]), false);
  assert.equal(estSurLaCarte([{ equipment_id: 'e1', piece_reference: 'X', repere: '' }], 'e1', { piece_reference: 'X', repere: null }), true);
  assert.equal(estSurLaCarte(undefined, 'e1', parts[0]), false);
});

test('gestePiece : à vérifier = aucun geste ; carte SAV, déjà posée, verrouillée ; demande SAV sans carte', () => {
  const trouvee = { statut: 'trouvee', ligne: parts[0] };
  const aVerifier = { statut: 'a_verifier', ligne: null };
  const surCarte = [{ equipment_id: 'e1', piece_reference: 'RA-100', repere: '12' }];
  const base = { interventionId: 'i', equipmentId: 'e1', modeleActuel: 'm1' };
  assert.equal(gestePiece({ ...base, piece: aVerifier, modifiable: true }), null);
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: true, selections: [] }), 'carte');
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: true, selections: surCarte }), 'deja');
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: false, selections: surCarte }), 'deja');
  // même pièce posée sur un AUTRE appareil de la carte : pas « déjà sur la carte »
  assert.equal(gestePiece({ ...base, equipmentId: 'e2', piece: trouvee, modifiable: true, selections: surCarte }), 'carte');
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: false, selections: [] }), null);
  assert.equal(gestePiece({ piece: trouvee, interventionId: null, peutRanger: true }), 'demande');
  assert.equal(gestePiece({ piece: trouvee, interventionId: null, peutRanger: false }), null);
  assert.equal(gestePiece({ ...base, piece: { statut: 'trouvee', ligne: null }, modifiable: true }), null);
  // réponse gardée : même modèle = geste ; autre modèle (ou modèle inconnu) = aucun geste
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: true, selections: [], modeleDeLaReponse: 'm1' }), 'carte');
  assert.equal(gestePiece({ ...base, piece: trouvee, modifiable: true, selections: [], modeleDeLaReponse: 'm0' }), null);
  assert.equal(gestePiece({ piece: trouvee, interventionId: null, peutRanger: true, modeleActuel: 'm1', modeleDeLaReponse: 'm0' }), null);
  assert.equal(gestePiece({ piece: trouvee, interventionId: null, peutRanger: true, modeleActuel: 'm1', modeleDeLaReponse: null }), null);
});

test('webPayable : crédits épuisés ou solde sous l’estimation du web = pas d’action', () => {
  assert.equal(webPayable({ raison: 'credits_epuises', solde: 500 }), false);
  assert.equal(webPayable({ raison: null, solde: 119 }), false);
  assert.equal(webPayable({ raison: null, solde: 120 }), true);
  assert.equal(webPayable({ raison: 'sans_modele', solde: 4000 }), true);
  assert.equal(webPayable(null), true);
});

test('etapeFermeture : sous-calque, puis lecteur, puis fenêtre', () => {
  assert.equal(etapeFermeture({ sousCalque: 'web', lecture: { doc: {} } }), 'sous_calque');
  assert.equal(etapeFermeture({ sousCalque: null, lecture: { doc: {} } }), 'lecteur');
  assert.equal(etapeFermeture({}), 'fenetre');
});

test('etatNomenclature : une erreur de lecture n’est jamais « rien trouvé »', () => {
  assert.equal(etatNomenclature({ modelId: null, saisie: 'x' }), 'masque');
  assert.equal(etatNomenclature({ modelId: 'm', saisie: ' ' }), 'masque');
  assert.equal(etatNomenclature({ modelId: 'm', saisie: 'x', erreur: new Error('e'), total: 0 }), 'erreur');
  assert.equal(etatNomenclature({ modelId: 'm', saisie: 'x', chargement: true, total: 0 }), 'chargement');
  assert.equal(etatNomenclature({ modelId: 'm', saisie: 'x', total: 0 }), 'vide');
  assert.equal(etatNomenclature({ modelId: 'm', saisie: 'x', total: 2 }), 'liste');
  assert.doesNotMatch(MESSAGE_NOMENCLATURE_INDISPONIBLE, /rien/i);
});

test('documentCite : rang de la réponse → id → document de l’appareil', () => {
  const reponse = { documents: [{ rang: 1, id: 'd-a', titre: 'Notice' }, { rang: 2, id: 'd-b', titre: 'Procédure' }] };
  const docs = [{ id: 'd-b', storage_path: 'b.pdf' }, { id: 'd-a', storage_path: 'a.pdf' }];
  assert.equal(documentCite({ document: 1, page: 3 }, reponse, docs).storage_path, 'a.pdf');
  assert.equal(documentCite({ document: 2, page: 1 }, reponse, docs).storage_path, 'b.pdf');
  assert.equal(documentCite({ document: 3, page: 1 }, reponse, docs), null);
  assert.equal(documentCite({ document: 1, page: 1 }, reponse, undefined), null);
  assert.equal(documentCite({ document: 1, page: 1 }, {}, docs), null);
});

test('libelleCitation', () => {
  const reponse = { documents: [{ rang: 1, id: 'd-a', titre: 'Notice' }] };
  assert.equal(libelleCitation({ document: 1, page: 12 }, reponse), 'Notice, page 12');
  assert.equal(libelleCitation({ document: 4, page: 2 }, reponse), 'Document 4, page 2');
});

test('lireReponse : réponse gardée lue sans planter', () => {
  const r = lireReponse({ reponse: 'Vérifiez la résistance.', rien_trouve: false, citations: [{ document: 1, page: 3 }], pieces: [{ reference: 'RA-100' }], etapes: ['a'], documents: [], tronque: true });
  assert.equal(r.texte, 'Vérifiez la résistance.');
  assert.equal(r.rienTrouve, false);
  assert.equal(r.citations.length, 1);
  assert.equal(r.pieces.length, 1);
  assert.deepEqual(r.etapes, ['a']);
  assert.equal(r.tronque, true);
  const vide = lireReponse(null);
  assert.equal(vide.texte, '');
  assert.deepEqual(vide.pieces, []);
  assert.equal(lireReponse({ rien_trouve: true, reponse: 'Rien.' }).rienTrouve, true);
});
