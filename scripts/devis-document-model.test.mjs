// scripts/devis-document-model.test.mjs
// Tests du paramétrage des devis (src/lib/devisConfig.js) et du modèle de document (src/lib/devisDocumentModel.js).
// Run : node --test scripts/devis-document-model.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS_DEVIS, DEFAULT_FAMILLES, DEFAULT_CONDITIONS, buildDevisConfig, famillesActives, familleDe, sectionsParDefaut,
  categoriesPourSection, validerDevisConfig, slugFamille,
} from '../src/lib/devisConfig.js';
import { computeQuoteTotals } from '../src/lib/devisCalculs.js';
import { fmtEur } from '../src/lib/invoiceDocumentModel.js';
import { buildDevisDocumentModel, exempleDevis, chapitres, fmtDateLongue, fmtQte, fmtTaux, ZONES, ligneInsecable } from '../src/lib/devisDocumentModel.js';
import { teintesDuDevis } from '../src/lib/devisTeintes.js';
import { contraste } from '../src/lib/pagePublique.js';
import { buildCompanyInfo } from '../src/lib/orgBranding.js';

const company = { name: 'Chauffage Test', address: '1 rue du Four', postalCode: '81000', city: 'Albi', phone: '05 00 00 00 00', email: 'contact@test.fr', siret: '123', tvaIntra: 'FR00', logoUrl: 'https://x/logo.png', accentColor: '#112233', rgeCertifications: [] };
const lines = [
  { line_type: 'section_title', designation: 'POÊLE' },
  { line_type: 'product', designation: 'Poêle X', reference: 'PX', quantity: 1, unit_price_ht: 2500, tva_rate: 5.5, total_ht: 2500 },
  { line_type: 'section_title', designation: 'MAIN D\'ŒUVRE' },
  { line_type: 'labor', designation: 'Pose', quantity: 1.5, unit_price_ht: 100, tva_rate: 10 },
];
const totals = { subtotal_ht: 2650, discount_amount: 0, total_ht: 2650, tva_breakdown: [{ rate: 5.5, tva_amount: 137.5 }, { rate: 10, tva_amount: 15 }], total_ttc: 2802.5 };
const quote = { quote_number: 'DEV-1', created_at: '2026-10-06T10:00:00Z', validity_date: '2026-11-05T10:00:00Z', subject: 'Poêle', client_display_name: 'Marie Curie', client_postal_code: '81600', client_city: 'Gaillac', global_discount_percent: 0 };

test('buildDevisConfig : défauts = comportement historique', () => {
  const c = buildDevisConfig(null);
  assert.deepEqual(c.familles.map((f) => f.label), DEFAULT_FAMILLES.map((f) => f.label));
  // chapitres d'Eric (2026-10-25) : Équipement / Option / Sécurité et accessoire / Pose et mise en service
  assert.deepEqual(sectionsParDefaut(c, 'Climatisation'), ['Équipement', 'Options', 'Sécurité et accessoires', 'Pose et mise en service']);
  assert.equal(c.document.conditions, DEFAULT_CONDITIONS);
  assert.equal(c.document.validite_jours, 30);
  assert.equal(c.paiement.afficher, false);
  assert.equal(c.affichage.detail_lignes, true);
});

test('buildDevisConfig : surcharge org, familles invalides ignorées, clés dédoublonnées, validité bornée', () => {
  const c = buildDevisConfig({ devis: {
    familles: [{ label: 'Pompe à chaleur', categorie: 'chauffage', sections: ['PAC', ' ', 'POSE'] }, { key: 'x', label: '' }, { key: 'pompe_a_chaleur', label: 'Doublon', sections: ['A'] }, 'n importe quoi'],
    document: { titre: ' ', validite_jours: 999, intro: 'Bonjour' },
    affichage: { references: false },
  } });
  assert.equal(c.familles.filter((f) => !f.catalogue).length, 1);
  assert.deepEqual(c.familles[0], {
    key: 'pompe_a_chaleur', label: 'Pompe à chaleur', actif: true, categories: ['chauffage'], tva: 10,
    chapitres: [{ titre: 'PAC', type: 'equipement' }, { titre: 'POSE', type: 'main_oeuvre' }], sections: ['PAC', 'POSE'], catalogue: false,
  });
  assert.equal(c.document.titre, 'DEVIS');
  assert.equal(c.document.validite_jours, 30);
  assert.equal(c.document.intro, 'Bonjour');
  assert.equal(c.affichage.references, false);
  assert.equal(c.affichage.logo, true);
  assert.equal(slugFamille('Poêle à Granulé'), 'poele_a_granule');
});

test('familleDe / famillesActives / categoriesPourSection', () => {
  const c = buildDevisConfig({ devis: { familles: [{ key: 'clim', label: 'Climatisation', categorie: 'climatisation', sections: ['ÉQUIPEMENT'] }, { key: 'vieux', label: 'Ancien', actif: false, sections: ['X'] }] } });
  assert.equal(familleDe(c, 'clim').label, 'Climatisation');
  assert.equal(familleDe(c, 'Climatisation').key, 'clim');
  assert.equal(familleDe(c, 'inconnue'), null);
  assert.deepEqual(famillesActives(c).map((f) => f.key), ['clim']);
  assert.deepEqual(categoriesPourSection(c, 'ÉQUIPEMENT', 'Climatisation'), ['climatisation']);
  assert.deepEqual(categoriesPourSection(c, 'FUMISTERIE', 'Climatisation'), ['fumisterie']);
  assert.deepEqual(categoriesPourSection(c, 'POÊLE', null), ['poele']);
  assert.deepEqual(categoriesPourSection(buildDevisConfig(null), 'MATÉRIEL', 'Electricité'), []);
});

test('validerDevisConfig nomme chaque défaut', () => {
  const ok = validerDevisConfig(buildDevisConfig(null));
  assert.equal(ok.ok, true);
  const ko = validerDevisConfig({ familles: [{ key: 'a', label: 'A', actif: true, sections: [] }, { key: 'a', label: 'B', actif: true, sections: ['X'], categorie: 'bidule' }], document: { titre: '', validite_jours: 0 } });
  assert.equal(ko.ok, false);
  assert.ok(ko.erreurs.some((e) => e.includes('A : au moins un chapitre')));
  assert.ok(ko.erreurs.some((e) => e.includes('B : clé en double')));
  assert.ok(ko.erreurs.some((e) => e.includes('B : catégorie produit inconnue')));
  assert.ok(ko.erreurs.some((e) => e.includes('validité')));
  assert.ok(ko.erreurs.some((e) => e.includes('titre')));
});

test('formatters PDF-safe', () => {
  assert.equal(fmtDateLongue('2026-10-06T10:00:00Z'), '6 octobre 2026');
  assert.equal(fmtDateLongue(null), '');
  assert.equal(fmtQte(1.5), '1,50');
  assert.equal(fmtQte(2), '2');
  assert.equal(fmtTaux(5.5), '5,5 %');
  assert.equal(fmtTaux(20), '20 %');
});

test('chapitres : lignes orphelines dans un chapitre sans titre, sous-totaux au centime', () => {
  const c = chapitres([{ line_type: 'product', quantity: 3, unit_price_ht: 10.333 }, ...lines]);
  assert.equal(c.length, 3);
  assert.equal(c[0].titre, '');
  assert.equal(c[0].sous_total_ht, 31);
  assert.equal(c[1].sous_total_ht, 2500);
  assert.equal(c[2].sous_total_ht, 150);
});

test('buildDevisDocumentModel : zones complètes, formats, défauts de conditions', () => {
  const m = buildDevisDocumentModel({ quote, lines, totals, company, config: buildDevisConfig(null), invoicing: { iban: '', bic: '' } });
  assert.equal(m.entete.titre, 'DEVIS');
  assert.equal(m.entete.numero, 'N° DEV-1');
  assert.equal(m.entete.date, 'Date : 6 octobre 2026');
  assert.equal(m.logo.url, 'https://x/logo.png');
  assert.equal(m.emetteur.nom, 'Chauffage Test');
  assert.ok(m.emetteur.lignes.some((l) => l.includes('SIRET : 123')));
  assert.deepEqual(m.client.lignes, ['Marie Curie', '81600 Gaillac']);
  assert.equal(m.tableau.chapitres.length, 2);
  assert.equal(m.tableau.chapitres[0].lignes[0].prix_unitaire, '2 500,00 €');
  assert.equal(m.tableau.chapitres[1].lignes[0].quantite, '1,50');
  assert.equal(m.tableau.chapitres[1].lignes[0].total, '150,00 €');
  assert.equal(m.totaux.lignes.at(-1).valeur, '2 802,50 €');
  assert.equal(m.validite.texte, "Ce devis est valable jusqu'au 5 novembre 2026.");
  assert.equal(m.conditions.lignes.length, 4); // conditions par défaut de la config quand le devis n'en porte pas
  assert.deepEqual(m.commentaire.lignes, []); // pas de commentaire sur ce devis ⇒ zone vide (rien d'imprimé)
  assert.equal(m.paiement.visible, false);
  assert.equal(m.signature.libelle, 'Bon pour accord');
  assert.ok(m.pied_de_page.texte.includes('Chauffage Test'));
  // Aucune espace fine insécable (Helvetica) dans les chaînes du modèle
  const json = JSON.stringify(m);
  assert.equal(json.includes(' '), false);
  assert.equal(json.includes(' '), false);
  for (const z of ZONES) assert.ok(m[z.id], `zone ${z.id} absente du modèle`);
});

test('buildDevisDocumentModel : options d\'affichage, paiement, remise, conditions du devis', () => {
  const config = buildDevisConfig({ devis: {
    document: { intro: 'Merci de votre confiance.\n\nVoici notre proposition.', acompte: 'Acompte de 30 % à la commande.', mention_speciale: 'Éligible MaPrimeRénov’', pied_de_page: 'Mon pied', signature: 'Lu et approuvé' },
    paiement: { afficher: true, etablissement: 'Crédit Mutuel' },
    affichage: { logo: false, references: false, prix_unitaires: false, tva_par_ligne: false, detail_lignes: false },
  } });
  const m = buildDevisDocumentModel({ quote: { ...quote, global_discount_percent: 10, conditions: 'Mes conditions', commentaire: 'Accès par le portail.\n\nLivraison sous 3 semaines.' }, lines, totals: { ...totals, discount_amount: 265 }, company, config, invoicing: { iban: 'FR76 1234', bic: 'CMCIFR2A' } });
  assert.deepEqual(m.intro.lignes, ['Merci de votre confiance.', 'Voici notre proposition.']);
  assert.deepEqual(m.acompte.lignes, ['Acompte de 30 % à la commande.']);
  assert.equal(m.logo.url, null);
  assert.equal(m.tableau.colonnes.detail, false);
  assert.equal(m.tableau.chapitres[0].lignes.length, 0);
  assert.equal(m.tableau.chapitres[0].sous_total, '2 500,00 €');
  assert.ok(m.totaux.lignes.some((l) => l.libelle === 'Remise (10 %)' && l.valeur === '-265,00 €'));
  assert.deepEqual(m.conditions.lignes, ['Mes conditions']);
  assert.deepEqual(m.commentaire.lignes, ['Accès par le portail.', 'Livraison sous 3 semaines.']); // commentaire du devis, visible par le client
  assert.deepEqual(m.mention_speciale.lignes, ['Éligible MaPrimeRénov’']);
  assert.equal(m.paiement.visible, true);
  assert.equal(m.paiement.etablissement, 'Crédit Mutuel');
  assert.equal(m.paiement.bic, 'CMCIFR2A');
  assert.equal(m.signature.libelle, 'Lu et approuvé');
  assert.equal(m.pied_de_page.texte, 'Mon pied');
  // Paiement demandé mais pas d'IBAN en Facturation : non visible, signalé
  const sans = buildDevisDocumentModel({ quote, lines, totals, company, config, invoicing: { iban: '' } });
  assert.equal(sans.paiement.visible, false);
  assert.equal(sans.paiement.sans_iban, true);
});

test('exempleDevis : chapitres de la première famille active, lignes d\'exemple', () => {
  const config = buildDevisConfig({ devis: { familles: [{ key: 'a', label: 'Inactive', actif: false, sections: ['X'] }, { key: 'b', label: 'Clim', sections: ['ÉQUIPEMENT', 'POSE'] }] } });
  const ex = exempleDevis(config, { aujourdhui: new Date('2026-10-06T00:00:00Z') });
  assert.deepEqual(ex.lines.filter((l) => l.line_type === 'section_title').map((l) => l.designation), ['ÉQUIPEMENT', 'POSE']);
  assert.equal(ex.lines.filter((l) => l.line_type !== 'section_title').length, 3);
  assert.equal(ex.quote.subject, 'Clim — exemple');
  assert.equal(fmtDateLongue(ex.quote.validity_date), '5 novembre 2026');
  const d = exempleDevis(DEFAULTS_DEVIS);
  assert.equal(d.lines[0].designation, 'Poêle');
});

test('buildDevisDocumentModel : un chapitre sans ligne n\'apparaît pas dans le document (constat Eric 2026-10-25, « OPTIONS » vide)', () => {
  const avecVide = [
    { line_type: 'section_title', designation: 'ÉQUIPEMENT' },
    { line_type: 'product', designation: 'Borne', quantity: 1, unit_price_ht: 640, tva_rate: 5.5 },
    { line_type: 'section_title', designation: 'OPTIONS' },
    { line_type: 'section_title', designation: 'POSE' },
    { line_type: 'labor', designation: 'Pose', quantity: 1, unit_price_ht: 225, tva_rate: 5.5 },
    { line_type: 'section_title', designation: 'FIN VIDE' },
  ];
  const m = buildDevisDocumentModel({ quote, lines: avecVide, totals, company, config: buildDevisConfig({}) });
  assert.deepEqual(m.tableau.chapitres.map((c) => c.titre), ['ÉQUIPEMENT', 'POSE']);
});

test('buildDevisDocumentModel : colonne remise affichée seulement si une ligne en porte une ; total de ligne après remise', () => {
  const avecRemise = [
    { line_type: 'section_title', designation: 'SECU' },
    { line_type: 'product', designation: 'Disjoncteur', quantity: 2, unit_price_ht: 50, tva_rate: 5.5, discount_percent: 10 },
    { line_type: 'product', designation: 'Câble', quantity: 1, unit_price_ht: 20, tva_rate: 5.5 },
  ];
  const m = buildDevisDocumentModel({ quote, lines: avecRemise, totals, company, config: buildDevisConfig({}) });
  assert.equal(m.tableau.colonnes.remise, true);
  assert.equal(m.tableau.chapitres[0].lignes[0].remise, '10 %');
  assert.equal(m.tableau.chapitres[0].lignes[0].total, '90,00 €');
  assert.equal(m.tableau.chapitres[0].lignes[1].remise, '');
  assert.equal(m.tableau.chapitres[0].sous_total, '110,00 €');
  const sans = buildDevisDocumentModel({ quote, lines, totals, company, config: buildDevisConfig({}) });
  assert.equal(sans.tableau.colonnes.remise, false);
});

const lignesChapitreMasque = () => [
  { line_type: 'section_title', designation: 'FUMISTERIE', hide_prices: true },
  { line_type: 'product', designation: 'Conduit', quantity: 2, unit: 'pièce', unit_price_ht: 100, tva_rate: 20, total_ht: 200 },
  { line_type: 'section_title', designation: 'POÊLE' },
  { line_type: 'product', designation: 'Poêle', quantity: 1, unit: 'pièce', unit_price_ht: 2500, tva_rate: 5.5, total_ht: 2500 },
];

test('chapitre à prix masqués : lignes sans prix, sous-total conservé, totaux du devis inchangés', () => {
  const ls = lignesChapitreMasque();
  const tot = computeQuoteTotals(ls, 0);
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: tot, company: {} });
  assert.equal(m.tableau.chapitres[0].prix_masques, true);
  assert.equal(m.tableau.chapitres[1].prix_masques, false);
  const l0 = m.tableau.chapitres[0].lignes[0];
  assert.deepEqual([l0.prix_unitaire, l0.remise, l0.total], ['', '', '']);
  assert.equal(l0.designation, 'Conduit');
  assert.equal(m.tableau.chapitres[0].sous_total, '200,00 €');
  assert.equal(m.tableau.chapitres[1].lignes[0].total, '2 500,00 €');
  assert.equal(m.totaux.lignes.at(-1).valeur, fmtEur(tot.total_ttc));
});

test('chapitre masqué + affichage.prix_unitaires faux : sous-total une seule fois, pas d\'exception', () => {
  const ls = lignesChapitreMasque();
  const config = buildDevisConfig({ devis: { affichage: { prix_unitaires: false } } });
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: computeQuoteTotals(ls, 0), company: {}, config });
  const c = m.tableau.chapitres[0];
  assert.equal(c.prix_masques, true);
  assert.equal(c.lignes.length, 1);
  assert.equal(c.lignes[0].prix_unitaire, '');
  assert.equal(c.lignes[0].total, '');
  assert.equal(c.sous_total, '200,00 €');
  // une seule occurrence du sous-total dans le chapitre (titre) : aucune ligne ne le porte
  assert.equal(c.lignes.filter((l) => l.total === c.sous_total).length, 0);
});

test('chapitres() : prix_masques porté par la ligne de titre, faux pour le chapitre sans titre', () => {
  const r = chapitres([
    { line_type: 'product', designation: 'Orpheline', quantity: 1, unit_price_ht: 10, tva_rate: 20 },
    { line_type: 'section_title', designation: 'A', hide_prices: true },
    { line_type: 'section_title', designation: 'B', hide_prices: false },
  ]);
  assert.deepEqual(r.map((c) => c.prix_masques), [false, true, false]);
});

test('caractéristiques figées de la ligne reprises dans le tableau, jamais recalculées', () => {
  const lines = [{ line_type: 'product', designation: 'Poêle', quantity: 1, unit_price_ht: 1, tva_rate: 5.5, total_ht: 1, caracteristiques: ['Puissance nominale : 8 kW', ''] }];
  const m = buildDevisDocumentModel({ quote: {}, lines, totals: computeQuoteTotals(lines, 0), company: {} });
  assert.deepEqual(m.tableau.chapitres[0].lignes[0].caracteristiques, ['Puissance nominale : 8 kW']);
});

test('caractéristiques : absentes ou non tableau => liste vide', () => {
  const l = [{ line_type: 'product', designation: 'A', quantity: 1, unit_price_ht: 1, tva_rate: 5.5, total_ht: 1 }, { line_type: 'product', designation: 'B', quantity: 1, unit_price_ht: 1, tva_rate: 5.5, total_ht: 1, caracteristiques: null }];
  const m = buildDevisDocumentModel({ quote: {}, lines: l, totals: computeQuoteTotals(l, 0), company: {} });
  assert.deepEqual(m.tableau.chapitres[0].lignes.map((x) => x.caracteristiques), [[], []]);
});

test('exempleDevis : la ligne d\'équipement porte deux caractéristiques', () => {
  const { lines } = exempleDevis(null);
  assert.equal(lines.find((x) => x.designation.startsWith('Équipement')).caracteristiques.length, 2);
});

// ---------------------------------------------------------------------------
// Chapitre affiché sous forme de kit (kit_label sur le titre, Eric 2026-12-14)
// ---------------------------------------------------------------------------
const lignesChapitreKit = () => [
  { line_type: 'section_title', designation: 'FUMISTERIE', kit_label: ' Kit Conduit PTR / Ø 150 ', hide_prices: true },
  { line_type: 'product', designation: 'Conduit', reference: 'R1', quantity: 2, unit: 'pièce', unit_price_ht: 100, tva_rate: 5.5, total_ht: 200, discount_percent: 0 },
  { line_type: 'product', designation: 'Coude', reference: 'R2', quantity: 1, unit: 'pièce', unit_price_ht: 50, tva_rate: 5.5, total_ht: 45, discount_percent: 10 },
  { line_type: 'section_title', designation: 'POÊLE' },
  { line_type: 'product', designation: 'Poêle', quantity: 1, unit: 'pièce', unit_price_ht: 2500, tva_rate: 5.5, total_ht: 2500 },
];

test('chapitre en kit : une seule ligne au libellé du kit, quantité 1, au total du chapitre', () => {
  const ls = lignesChapitreKit();
  const tot = computeQuoteTotals(ls, 0);
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: tot, company: {} });
  const c = m.tableau.chapitres[0];
  assert.equal(c.titre, 'FUMISTERIE');
  assert.equal(c.lignes.length, 1);
  assert.deepEqual(c.lignes[0], {
    designation: 'Kit Conduit PTR / Ø 150', description: '', reference: '', quantite: '1', unite: '',
    prix_unitaire: '245,00 €', remise: '', tva: '5,5 %', total: '245,00 €', caracteristiques: [],
  });
  // il ne reste qu'un prix : la coche « prix masqués » n'a plus d'objet, et les articles ne sortent nulle part
  assert.equal(c.prix_masques, false);
  assert.ok(!JSON.stringify(m.tableau).includes('Coude'));
  // la remise d'une ligne du kit n'ouvre pas la colonne Remise ; les totaux du devis ne bougent pas
  assert.equal(m.tableau.colonnes.remise, false);
  assert.equal(m.tableau.chapitres[1].lignes[0].designation, 'Poêle');
  assert.equal(m.totaux.lignes.at(-1).valeur, fmtEur(tot.total_ttc));
});

test('chapitre en kit à deux taux de TVA : la ligne du kit ne cite aucun taux', () => {
  const ls = lignesChapitreKit();
  ls[2].tva_rate = 20;
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: computeQuoteTotals(ls, 0), company: {} });
  assert.equal(m.tableau.chapitres[0].lignes[0].tva, '');
});

test('kit_label vide ou absent : le chapitre reste détaillé', () => {
  const ls = lignesChapitreKit();
  ls[0].kit_label = '   ';
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: computeQuoteTotals(ls, 0), company: {} });
  assert.equal(m.tableau.chapitres[0].lignes.length, 2);
  assert.equal(m.tableau.chapitres[0].prix_masques, true);
});

test('prime CEE : la ligne sort en négatif et le Total TTC la déduit', () => {
  const ls = [
    { line_type: 'product', designation: 'PAC', quantity: 1, unit_price_ht: 13270.14, tva_rate: 5.5 },
    { line_type: 'section_title', designation: 'Aides' },
    { line_type: 'product', designation: 'Prime CEE, fiche BAR-TH-171', reference: 'BAR-TH-171', quantity: 1, unit_price_ht: -3545, tva_rate: 0 },
  ];
  const m = buildDevisDocumentModel({ quote: {}, lines: ls, totals: computeQuoteTotals(ls, 0), company: {} });
  assert.equal(m.tableau.chapitres.at(-1).lignes[0].total, '-3 545,00 €');
  assert.equal(m.totaux.lignes.at(-1).valeur, '10 455,00 €');
});

// ---------------------------------------------------------------------------
// Direction artistique « papier à lettres » (Eric 2026-12-22) : teintes et mise en page
// ---------------------------------------------------------------------------
test('teintes : la principale fait les traits, la seconde fait les titres', () => {
  const t = teintesDuDevis('#F97316', '#1E4D8C');
  assert.equal(t.trait, '#f97316');
  assert.equal(t.titre, '#1e4d8c');
});

test('teintes : un titre se lit toujours sur le papier, quelle que soit la couleur', () => {
  for (const [a, b] of [['#facc15', ''], ['#ffffff', ''], ['#fff', '#ffff00'], ['#000000', ''], ['', ''], [null, undefined], ['orange', 'bleu'], ['#0f172a', '#e2e8f0']]) {
    const t = teintesDuDevis(a, b);
    assert.ok(contraste(t.titre, '#ffffff') >= 5, `titre illisible pour ${a} / ${b} : ${t.titre}`);
    assert.ok(contraste(t.trait, '#ffffff') >= 1.3, `trait invisible pour ${a} / ${b} : ${t.trait}`);
  }
});

test('teintes : sans seconde couleur, ou mal formée, les titres prennent la principale', () => {
  assert.equal(teintesDuDevis('#1e3a5f', '').titre, '#1e3a5f');
  assert.equal(teintesDuDevis('#1e3a5f', 'bleu').titre, '#1e3a5f');
});

test('teintes : aucun texte en gris clair', () => {
  const t = teintesDuDevis('#f97316', '#1e4d8c');
  for (const k of ['encre', 'detail', 'second']) assert.ok(contraste(t[k], '#ffffff') >= 7, k);
});

test('modèle : la seconde couleur vient de settings.secondary_color', () => {
  const comp = buildCompanyInfo({ accent_color: '#f97316', secondary_color: '#1e4d8c' });
  assert.equal(buildDevisDocumentModel({ quote, lines, totals, company: comp }).teintes.titre, '#1e4d8c');
  assert.equal(buildCompanyInfo({}).secondaryColor, '');
});

test('mise en page : un texte court se place à côté, un texte long passe en dessous', () => {
  const modele = (commentaire, conditions) => buildDevisDocumentModel({ quote: { ...quote, commentaire, conditions }, lines, totals, company, config: buildDevisConfig({ devis: { document: { conditions } } }) }).mise_en_page;
  const long = Array.from({ length: 30 }, (_, i) => `Article ${i}`).join('\n');
  assert.deepEqual([modele('Court', 'Courtes').commentaire_a_cote, modele('Court', 'Courtes').conditions_a_cote], [true, true]);
  assert.deepEqual([modele(long, long).commentaire_a_cote, modele(long, long).conditions_a_cote], [false, false]);
});

test('ligne du tableau : d\'un bloc, sauf quand sa description dépasse une page', () => {
  const l = { designation: 'Poêle', description: 'Texte', caracteristiques: [] };
  assert.equal(ligneInsecable(l), true);
  assert.equal(ligneInsecable({ ...l, description: 'mot '.repeat(1500) }), false);
});
