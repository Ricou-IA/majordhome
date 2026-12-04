// Tests des règles du lecteur de documents d'appareil (src/lib/catalogue/documentsAppareil.js).
// node --test scripts/catalogue/documents-appareil.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { natureDocument, ongletsAtelier, ongletActif, vuesDeclarees, PART_DOCUMENT, bornerPartDocument,
  MAX_PIXELS_CANVAS, echelleRendu, texteDePagePdf, normaliserRecherchePdf,
  PORTEES_DOCUMENT, porteesProposees, porteeDocument, rangerEnTiroirs, peutRetirerDocument, messageRetraitDocument,
  titreTiroir, typeAuDepot, typeAffiche, peutChangerType, messageErreurChangementType, documentsAClasser,
  destinatairesPortee, messageDepotDocument, messageErreurDepotDocument, cibleDeSignature } from '../../src/lib/catalogue/documentsAppareil.js';

test('natureDocument', () => {
  assert.equal(natureDocument({ mime_type: 'application/pdf' }), 'pdf');
  assert.equal(natureDocument({ storage_path: 'a/b/doc-1.PDF' }), 'pdf');
  assert.equal(natureDocument({ file_name: 'vue.webp' }), 'image');
  assert.equal(natureDocument({ file_name: 'cablage.docx' }), 'autre');
});
test('ongletsAtelier : vues d\'abord, procédures en dernier, rien d\'absent', () => {
  const o = ongletsAtelier({ vues: [{ url: 'u1' }, { url: 'u2' }], documents: [{ id: 'p', document_type: 'procedure', label: 'Mise en service' }, { id: 'n', document_type: 'notice', label: 'Notice' }] });
  assert.deepEqual(o.map((x) => x.id), ['vue:0', 'vue:1', 'doc:n', 'doc:p']);
  assert.equal(o[0].libelle, 'Vue éclatée 1/2');
  assert.deepEqual(ongletsAtelier({ vues: [], documents: [] }), []);
});
test('ongletsAtelier : une seule vue, libellés et types', () => {
  const o = ongletsAtelier({ vues: [{ url: 'u', width: 10, height: 5 }], documents: [{ id: 'n', document_type: 'notice', label: 'Notice' }, { id: 'x', document_type: 'autre', label: 'Schéma' }] });
  assert.equal(o[0].libelle, 'Vue éclatée');
  assert.deepEqual(o[0].source, { kind: 'vue', url: 'u', width: 10, height: 5 });
  assert.equal(o[1].libelle, 'Notice technique');
  assert.equal(o[1].type, 'notice');
  assert.equal(o[2].type, 'autre');
});
test('ongletsAtelier : vue tirée de la notice signalée', () => {
  const o = ongletsAtelier({ vues: [{ url: 'a', origine: 'site' }, { url: 'b', origine: 'notice', page: 12 }] });
  assert.deepEqual(o.map((x) => x.vueDeNotice), [false, true]);
});
test('ongletActif : demandé s\'il existe, sinon le premier, sinon rien', () => {
  const o = [{ id: 'vue:0' }, { id: 'doc:n' }];
  assert.equal(ongletActif(o, 'doc:n').id, 'doc:n');
  assert.equal(ongletActif(o, 'doc:disparu').id, 'vue:0');
  assert.equal(ongletActif(o, null).id, 'vue:0');
  assert.equal(ongletActif([], 'vue:0'), null);
  assert.equal(ongletActif(undefined, null), null);
});
test('vuesDeclarees : vues avec chemin seulement', () => {
  assert.equal(vuesDeclarees({ exploded_views: [{ path: 'a' }, { url: 'x' }, null, { path: 'b' }] }), 2);
  assert.equal(vuesDeclarees({}), 0);
  assert.equal(vuesDeclarees(null), 0);
});
test('bornerPartDocument : bornes 30 % – 75 %, départ 60 %', () => {
  assert.equal(PART_DOCUMENT.defaut, 0.6);
  assert.equal(bornerPartDocument(0.5), 0.5);
  assert.equal(bornerPartDocument(0.1), 0.3);
  assert.equal(bornerPartDocument(0.9), 0.75);
  assert.equal(bornerPartDocument(Number.NaN), 0.6);
  assert.equal(bornerPartDocument(undefined), 0.6);
});

test('echelleRendu : densité d’écran tant que le canvas tient sous 16 Mpx', () => {
  assert.equal(MAX_PIXELS_CANVAS, 16777216);
  assert.equal(echelleRendu({ largeur: 800, hauteur: 1131, zoom: 1, dpr: 2 }), 2);
  assert.equal(echelleRendu({ largeur: 800, hauteur: 1131, dpr: undefined }), 1);
});
test('echelleRendu : zoom 4 sur tablette plafonné à 16 Mpx, taille CSS inchangée', () => {
  // ~1000 px CSS de large × 4 × densité 2 = 31 Mpx sans plafond
  const p = { largeur: 1000, hauteur: 1414, zoom: 4, dpr: 2 };
  const e = echelleRendu(p);
  assert.ok(e < 2);
  const w = Math.floor(p.largeur * p.zoom * e);
  const h = Math.floor(p.hauteur * p.zoom * e);
  assert.ok(w * h <= MAX_PIXELS_CANVAS, `${w}×${h} = ${w * h}`);
  assert.ok(w * h > MAX_PIXELS_CANVAS * 0.99);
  assert.ok(echelleRendu({ ...p, maxPixels: 1e6 }) < e);
});
test('echelleRendu : valeurs absurdes → densité d’écran', () => {
  assert.equal(echelleRendu({ largeur: 0, hauteur: 0, zoom: 1, dpr: 2 }), 2);
  assert.equal(echelleRendu({ largeur: Number.NaN, hauteur: 10, dpr: 1.5 }), 1.5);
});
const el = (str, x, y = 100, width = str.length * 5) => ({ str, transform: [1, 0, 0, 1, x, y], width });
test('texteDePagePdf : jamais deux espaces de suite', () => {
  const { texte } = texteDePagePdf([el('Joint ', 0), el(' ', 40), el('  de   porte', 60), el('', 200), el('Écrou', 0, 80)]);
  assert.equal(texte, 'joint de porte ecrou');
  assert.ok(!/ {2}/.test(texte));
});
test('texteDePagePdf : éléments collés sur la même ligne, segments sur les indices d’origine', () => {
  const { texte, segments } = texteDePagePdf([el('Ré', 0, 100, 10), el('f', 10, 100, 5), el('   ', 15), el('42', 30)]);
  assert.equal(texte, 'ref 42');
  assert.deepEqual(segments.map((s) => s.item), [0, 1, 3]);
  assert.deepEqual(segments[2], { item: 3, debut: 4, fin: 6 });
});
test('normaliserRecherchePdf : même normalisation que le texte', () => {
  assert.equal(normaliserRecherchePdf('  Joint  de  PORTE '), 'joint de porte');
  assert.equal(normaliserRecherchePdf(undefined), '');
  const { texte } = texteDePagePdf([el('Joint  de porte', 0)]);
  assert.ok(texte.includes(normaliserRecherchePdf('joint de  porte')));
});

test('PORTEES_DOCUMENT : trois portées', () => {
  assert.deepEqual(PORTEES_DOCUMENT, ['appareil', 'modele', 'marque']);
});
test('porteesProposees : appareil toujours, modèle et marque selon ce qui existe', () => {
  assert.deepEqual(porteesProposees({ aMarque: false, aModele: false }).map((p) => p.value), ['appareil']);
  assert.equal(porteesProposees({}).length, 1);
  const p = porteesProposees({ marque: 'Invicta', modele: 'Lp9', aMarque: true, aModele: true, peutDeposerLarge: true });
  assert.deepEqual(p, [
    { value: 'appareil', label: 'Cet appareil (ce client seulement)' },
    { value: 'modele', label: 'Tous les Lp9' },
    { value: 'marque', label: 'Toute la marque INVICTA' },
  ]);
  assert.deepEqual(porteesProposees({ marque: 'x', modele: 'y', aMarque: true, aModele: false, peutDeposerLarge: true }).map((q) => q.value), ['appareil', 'marque']);
});
test('sans le droit de dépôt large, seule la portée « appareil » est proposée', () => {
  const p = porteesProposees({ marque: 'Invicta', modele: 'Altea', aMarque: true, aModele: true, peutDeposerLarge: false });
  assert.deepEqual(p.map((x) => x.value), ['appareil']);
});
test('avec le droit, les trois portées, « appareil » en premier', () => {
  const p = porteesProposees({ marque: 'Invicta', modele: 'Altea', aMarque: true, aModele: true, peutDeposerLarge: true });
  assert.deepEqual(p.map((x) => x.value), ['appareil', 'modele', 'marque']);
});
test('droit absent du paramètre = pas de portée large (écran ancien, appel oublié)', () => {
  assert.equal(porteesProposees({ aMarque: true, aModele: true }).length, 1);
  assert.equal(porteesProposees({ aMarque: true, aModele: true, peutDeposerLarge: 'oui' }).length, 1);
});
test('un dépôt refusé par la règle d’accès dit quoi faire', () => {
  assert.equal(messageErreurDepotDocument({ message: 'new row violates row-level security policy for table "equipment_documents"' }),
    'Vous ne pouvez déposer que pour cet appareil');
});
test('porteeDocument : absente ou inconnue = modèle', () => {
  assert.equal(porteeDocument({}), 'modele');
  assert.equal(porteeDocument(null), 'modele');
  assert.equal(porteeDocument({ scope: 'bidon' }), 'modele');
  assert.equal(porteeDocument({ scope: 'appareil' }), 'appareil');
  assert.equal(porteeDocument({ scope: 'marque' }), 'marque');
});
test('rangerEnTiroirs : documents fournisseur dans le modèle, après, ordre gardé', () => {
  const docs = [{ id: 'a', scope: 'marque' }, { id: 'b', scope: 'modele' }, { id: 'c' }, { id: 'd', scope: 'appareil' }, { id: 'e', scope: 'marque' }];
  const t = rangerEnTiroirs(docs, [{ id: 'p1' }, { id: 'p2' }]);
  assert.deepEqual(t.appareil.map((d) => d.id), ['d']);
  assert.deepEqual(t.modele.map((d) => d.id), ['b', 'c', 'p1', 'p2']);
  assert.deepEqual(t.marque.map((d) => d.id), ['a', 'e']);
  assert.deepEqual(rangerEnTiroirs(undefined), { appareil: [], modele: [], marque: [] });
});
test('peutRetirerDocument : relevé jamais, appareil = modifier, sinon supprimer', () => {
  assert.equal(peutRetirerDocument({ scope: 'modele' }, { peutModifier: true, peutSupprimer: false }), false);
  assert.equal(peutRetirerDocument({ scope: 'modele' }, { peutSupprimer: true }), true);
  assert.equal(peutRetirerDocument({ scope: 'marque' }, { peutModifier: true }), false);
  assert.equal(peutRetirerDocument({ scope: 'appareil' }, { peutModifier: true }), true);
  assert.equal(peutRetirerDocument({ scope: 'appareil' }, { peutSupprimer: true }), false);
  assert.equal(peutRetirerDocument({ scope: 'appareil', from_site: true }, { peutModifier: true, peutSupprimer: true }), false);
  assert.equal(peutRetirerDocument({ scope: 'modele', equipment_model_id: 'm' }, { peutSupprimer: true }), false);
  assert.equal(peutRetirerDocument({}, {}), false);
  assert.equal(peutRetirerDocument({ scope: 'appareil' }), false);
});
test('messageRetraitDocument : une phrase par portée', () => {
  assert.equal(messageRetraitDocument({ scope: 'appareil', label: 'Notice' }), '« Notice » sera retiré de cet appareil.');
  assert.equal(messageRetraitDocument({ scope: 'modele', label: 'Notice', brand: 'Invicta', model: 'Lp9' }),
    "« Notice » sera retiré pour tous les équipements Invicta Lp9 de l'entreprise.");
  assert.equal(messageRetraitDocument({ scope: 'marque', brand: 'Invicta' }),
    '« ce document » sera retiré pour tous les équipements de la marque Invicta.');
});
test('titreTiroir : modèle tel que saisi, marque en majuscules, mot seul sans nom utile', () => {
  const utile = { aMarque: true, aModele: true };
  assert.equal(titreTiroir('appareil', { marque: 'Invicta', modele: 'Lp9', ...utile }), 'Cet appareil');
  assert.equal(titreTiroir('modele', { marque: 'Invicta', modele: ' Lp9 ', ...utile }), 'Modèle Lp9');
  assert.equal(titreTiroir('marque', { marque: 'Invicta', modele: 'Lp9', ...utile }), 'Marque INVICTA');
  assert.equal(titreTiroir('modele'), 'Modèle');
  assert.equal(titreTiroir('marque', {}), 'Marque');
  // texte de remplissage : nom non utile, mot seul
  assert.equal(titreTiroir('modele', { marque: 'Invicta', modele: 'À renseigner', aMarque: true, aModele: false }), 'Modèle');
  assert.equal(titreTiroir('marque', { marque: 'Inconnu', aMarque: false }), 'Marque');
});
test('type au dépôt : un PDF est à classer, une image est « autre »', () => {
  assert.equal(typeAuDepot({ type: 'application/pdf', name: 'a.pdf' }), 'a_classer');
  assert.equal(typeAuDepot({ type: '', name: 'NOTICE.PDF' }), 'a_classer');
  assert.equal(typeAuDepot({ type: 'image/jpeg', name: 'plaque.jpg' }), 'autre');
  assert.equal(typeAuDepot({ type: '', name: 'sans-extension' }), 'autre');
  assert.equal(typeAuDepot(null), 'autre');
});
test('changer le type : l’administrateur, jamais sur un document du fabricant', () => {
  assert.equal(peutChangerType({ id: '1', scope: 'modele' }, { estAdmin: true }), true);
  assert.equal(peutChangerType({ id: '1', scope: 'appareil' }, { estAdmin: true }), true);
  assert.equal(peutChangerType({ id: '1', scope: 'modele' }, { estAdmin: false }), false);
  assert.equal(peutChangerType({ id: '1', scope: 'modele' }, {}), false);
  assert.equal(peutChangerType({ id: '1', from_site: true }, { estAdmin: true }), false);
  assert.equal(peutChangerType({ id: '1', equipment_model_id: 'm' }, { estAdmin: true }), false);
  // ligne fournisseur (product_documents) : pas de portée, pas un document d'appareil
  assert.equal(peutChangerType({ id: '1' }, { estAdmin: true }), false);
  assert.equal(peutChangerType(null, { estAdmin: true }), false);
});
test('erreurs du changement de type', () => {
  assert.equal(messageErreurChangementType({ message: 'partage_bloque' }), 'Ce document contient des données de client : il ne peut pas être partagé');
  assert.equal(messageErreurChangementType({ message: 'equipment_document_type_refused' }), 'Vous ne pouvez pas changer le type de ce document');
  assert.equal(messageErreurChangementType({ message: 'type_reserve' }), 'Vous ne pouvez pas changer le type de ce document');
  assert.equal(messageErreurChangementType({}), "Le type n'a pas pu être changé");
  assert.equal(messageErreurChangementType(null), "Le type n'a pas pu être changé");
});
test('un document à classer demande de relire la liste', () => {
  assert.equal(documentsAClasser({ e1: [{ document_type: 'notice' }], e2: [{ document_type: 'a_classer' }] }), true);
  assert.equal(documentsAClasser({ e1: [{ document_type: 'notice' }] }), false);
  assert.equal(documentsAClasser({ e1: null }), false);
  assert.equal(documentsAClasser(undefined), false);
});
test('destinatairesPortee : dit à qui le document s’applique', () => {
  assert.equal(destinatairesPortee('appareil', { marque: 'Invicta', modele: 'Lp9' }), 'Visible seulement sur cet appareil, chez ce client.');
  assert.equal(destinatairesPortee('modele', { marque: 'Invicta', modele: 'Lp9' }), "Visible sur tous les équipements Invicta Lp9 de l'entreprise.");
  assert.equal(destinatairesPortee('marque', { marque: 'Invicta' }), "Visible sur tous les équipements de la marque INVICTA de l'entreprise.");
});
test('messageDepotDocument : un message par portée', () => {
  assert.match(messageDepotDocument('appareil'), /cet appareil seulement/);
  assert.match(messageDepotDocument('modele'), /ce modèle/);
  assert.match(messageDepotDocument('marque'), /cette marque/);
});
test('messageErreurDepotDocument : codes traduits, sinon message générique', () => {
  assert.match(messageErreurDepotDocument(new Error('equipment_document_brand_required')), /^Renseignez la marque de l'équipement/);
  assert.match(messageErreurDepotDocument({ message: 'x equipment_document_model_required y' }), /marque et le modèle/);
  assert.match(messageErreurDepotDocument(new Error('equipment_document_equipment_required')), /Enregistrez l'équipement/);
  assert.equal(messageErreurDepotDocument(null), "Le document n'a pas pu être déposé");
  assert.equal(messageErreurDepotDocument(new Error('boom')), "Le document n'a pas pu être déposé");
});

// R404 (recette 2026-12-02) : le type posé par l'IA ne se lisait que par l'icône de la ligne.
const libelleType = (t) => ({ notice: 'Notice technique', vue_eclatee: 'Vue éclatée', fiche_technique: 'Fiche technique', procedure: 'Procédure', autre: 'Autre' })[t] || 'Document';
test('typeAffiche : le type d’un dépôt à la main se lit à côté de son titre', () => {
  assert.equal(typeAffiche({ document_type: 'notice', label: '', file_name: 'NOTICE.pdf', scope: 'appareil' }, libelleType), 'Notice technique');
  assert.equal(typeAffiche({ document_type: 'fiche_technique', label: 'Réglage usine', scope: 'modele' }, libelleType), 'Fiche technique');
});
test('typeAffiche : rien quand le titre dit déjà le type', () => {
  assert.equal(typeAffiche({ document_type: 'notice', label: 'Notice', file_name: 'x.pdf' }, libelleType), null);
  assert.equal(typeAffiche({ document_type: 'notice', label: 'notice TECHNIQUE', file_name: 'x.pdf' }, libelleType), null);
  assert.equal(typeAffiche({ document_type: 'procedure', label: '', file_name: 'Procédure.pdf' }, libelleType), null);
});
test('typeAffiche : rien pour « Autre », pour un document à classer, ni pour un document relevé', () => {
  assert.equal(typeAffiche({ document_type: 'autre', label: '', file_name: 'photo.jpg' }, libelleType), null);
  assert.equal(typeAffiche({ document_type: 'a_classer', label: '', file_name: 'NOTICE.pdf' }, libelleType), null);
  assert.equal(typeAffiche({ document_type: 'procedure', label: 'Remplacement de la bougie', from_site: true }, libelleType), null);
  assert.equal(typeAffiche({ document_type: 'notice', label: 'NOLA 8', equipment_model_id: 'm1' }, libelleType), null);
  assert.equal(typeAffiche(null, libelleType), null);
  assert.equal(typeAffiche({ label: 'Sans type' }, libelleType), null);
});

test('cibleDeSignature', () => {
  assert.deepEqual(cibleDeSignature({ storage_path: 'o/x.pdf' }), { bucket: 'product-documents', chemin: 'o/x.pdf' });
  assert.deepEqual(cibleDeSignature({ storage_path: 'etag_a.pdf', bucket: 'documents-communs' }), { bucket: 'documents-communs', chemin: 'etag_a.pdf' });
  assert.equal(cibleDeSignature({ storage_path: 'x.pdf', bucket: 'invoices' }), null);
  assert.equal(cibleDeSignature({ bucket: 'documents-communs' }), null);
  assert.equal(cibleDeSignature(null), null);
  assert.deepEqual(cibleDeSignature({ storage_path: 'o/x.pdf', bucket: null }), { bucket: 'product-documents', chemin: 'o/x.pdf' });
  assert.equal(cibleDeSignature({ storage_path: '   ' }), null);
});
