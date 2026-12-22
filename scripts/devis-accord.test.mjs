// Tests du module pur src/lib/devisAccord.js — `node --test scripts/devis-accord.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVIS_ENVOI_TEMPLATE_KEY, DEFAULT_DEVIS_ENVOI_EMAIL, ACCORD_LIEN_MAX_JOURS, ACCORD_MOTIF_MAX, ACCORD_CODES,
  MOTIFS_ACCORD_BUREAU, messageAccord, validerReponseAccord, validerNoteBureau, photoDuDevis, totalTtcCentimes,
  photosIdentiques, expirationDuLien, etatAccord, disponibiliteEnvoi, lignesAChiffrer, normaliserPhoto,
} from '../src/lib/devisAccord.js';
import { PV_SIGNATURE_MAX } from '../src/lib/pvReception.js';
import { emailAutomatique, variablesDe, VARIABLES_MARQUE } from '../src/lib/emailsAutomatiques.js';

const UUID = '11111111-2222-4333-8444-555555555555';
const SIGNATURE = `data:image/png;base64,${'A'.repeat(400)}`;

const modele = () => ({
  zones: [{ id: 'entete' }],
  entete: { id: 'entete', titre: 'DEVIS', numero: 'N° D-2026-0123', date: 'Date : 12 décembre 2026' },
  logo: { id: 'logo', url: 'https://exemple.fr/logo.png', visible: true },
  emetteur: { id: 'emetteur', nom: 'Chauffage Dupont', lignes: ['1 rue du Four 81600 Gaillac'], couleur: '#C2532B' },
  client: { id: 'client', lignes: ['Marie DURAND', '3 rue des Lilas', '81000 Albi', 'Tél. 06 11 22 33 44', 'marie@exemple.fr'] },
  objet: { id: 'objet', texte: 'Remplacement de la bougie' },
  intro: { id: 'intro', lignes: ['Suite à notre passage.'] },
  acompte: { id: 'acompte', lignes: [] },
  tableau: {
    id: 'tableau',
    colonnes: { reference: true, prix_unitaire: true, remise: false, tva: false, detail: true },
    chapitres: [
      { titre: 'PIÈCES', sous_total: '120,00 €', prix_masques: false, purchase_price_ht: 61, lignes: [
        { designation: 'Bougie', description: '', reference: 'B-12', quantite: '1', unite: 'u', prix_unitaire: '120,00 €', remise: '', tva: '', total: '120,00 €', caracteristiques: ['300 W'], purchase_price_ht: 61, marge: 59, supplier: 'SECRET-FOURNISSEUR', notes_internes: 'NOTE-SECRETE' },
      ] },
      { titre: 'MAIN D’ŒUVRE', sous_total: '80,00 €', prix_masques: true, lignes: [
        { designation: 'Pose', description: '', reference: '', quantite: '1', unite: 'h', prix_unitaire: '80,00 €', remise: '', tva: '', total: '80,00 €', caracteristiques: [] },
      ] },
    ],
  },
  totaux: { id: 'totaux', lignes: [{ libelle: 'Total HT', valeur: '200,00 €', gras: true }, { libelle: 'Total TTC', valeur: '1 234,56 €', gras: true }] },
  commentaire: { id: 'commentaire', titre: 'Commentaire', lignes: [] },
  validite: { id: 'validite', texte: 'Ce devis est valable 30 jours.' },
  conditions: { id: 'conditions', titre: 'Conditions de vente', lignes: ['Paiement à réception.'] },
  mention_speciale: { id: 'mention_speciale', lignes: [] },
  paiement: { id: 'paiement', visible: true, iban: 'FR76 SECRET-IBAN' },
  signature: { id: 'signature', libelle: 'Bon pour accord', sous_libelle: 'Date et signature du client' },
  pied_de_page: { id: 'pied_de_page', texte: 'Chauffage Dupont' },
  notes_internes: 'NOTE-SECRETE',
});
const devis = (extra = {}) => ({
  id: UUID, intervention_id: UUID, status: 'brouillon', validity_date: null,
  client_display_name: 'Marie DURAND', client_address: '3 rue des Lilas', client_postal_code: '81000', client_city: 'Albi',
  client_phone: '06 11 22 33 44', client_email: 'marie@exemple.fr', notes_internes: 'NOTE-SECRETE', ...extra,
});

test('photo : liste fermée, rien d\'interne ni de personnel au-delà du nom et de l\'adresse', () => {
  const photo = photoDuDevis(modele(), devis());
  const texte = JSON.stringify(photo);
  for (const interdit of ['SECRET-FOURNISSEUR', 'NOTE-SECRETE', 'purchase_price_ht', 'marge', 'supplier', 'notes_internes', '06 11 22 33 44', 'marie@exemple.fr', 'SECRET-IBAN', 'zones']) {
    assert.ok(!texte.includes(interdit), `la photo contient « ${interdit} »`);
  }
  assert.deepEqual(photo.client, { nom: 'Marie DURAND', adresse: '3 rue des Lilas, 81000 Albi' });
  assert.equal(photo.entete.numero, 'N° D-2026-0123');
  assert.equal(photo.tableau.chapitres[0].lignes[0].caracteristiques[0], '300 W');
});

test('photo : un chapitre à prix masqués ne porte ni prix unitaire ni total de ligne', () => {
  const chapitre = photoDuDevis(modele(), devis()).tableau.chapitres[1];
  assert.equal(chapitre.prix_masques, true);
  assert.equal(chapitre.sous_total, '80,00 €');
  assert.equal(chapitre.lignes[0].prix_unitaire, '');
  assert.equal(chapitre.lignes[0].total, '');
});

test('photo : un modèle absent ou mal formé rend une photo vide, jamais une exception', () => {
  assert.equal(photoDuDevis(null, null).tableau.chapitres.length, 0);
  assert.equal(totalTtcCentimes(photoDuDevis(null, null)), null);
});

test('total TTC lu en centimes', () => {
  assert.equal(totalTtcCentimes(photoDuDevis(modele(), devis())), 123456);
  assert.equal(totalTtcCentimes({ totaux: [{ libelle: 'Total TTC', valeur: '480,00 €' }] }), 48000);
  assert.equal(totalTtcCentimes({ totaux: [{ libelle: 'Total TTC', valeur: '12 €' }] }), 1200);
  assert.equal(totalTtcCentimes({ totaux: [{ libelle: 'Total HT', valeur: '12 €' }] }), null);
  assert.equal(totalTtcCentimes(null), null);
});

test('photos identiques : l\'ordre des clés ne compte pas, une valeur changée si', () => {
  const a = photoDuDevis(modele(), devis());
  const b = JSON.parse(JSON.stringify(a));
  assert.equal(photosIdentiques(a, { tableau: b.tableau, ...b }), true);
  b.tableau.chapitres[0].lignes[0].quantite = '2';
  assert.equal(photosIdentiques(a, b), false);
  assert.equal(photosIdentiques(a, null), false);
});

const accord = (extra = {}) => ({ envoi_id: UUID, reponse: 'accepte', signataire_nom: 'Marie DURAND', bon_pour_accord: true, signature_png: SIGNATURE, motif: '', ...extra });

test('réponse du client : chaque manque a son code', () => {
  assert.equal(validerReponseAccord(accord()).ok, true);
  assert.deepEqual(validerReponseAccord(null), { ok: false, code: 'reponse_requise' });
  assert.deepEqual(validerReponseAccord(accord({ reponse: 'peut-etre' })), { ok: false, code: 'reponse_requise' });
  assert.deepEqual(validerReponseAccord(accord({ envoi_id: 'x' })), { ok: false, code: 'devis_modifie' });
  assert.deepEqual(validerReponseAccord(accord({ signataire_nom: '  ' })), { ok: false, code: 'nom_requis' });
  assert.deepEqual(validerReponseAccord(accord({ signataire_nom: 'x'.repeat(121) })), { ok: false, code: 'nom_requis' });
  assert.deepEqual(validerReponseAccord(accord({ bon_pour_accord: false })), { ok: false, code: 'accord_requis' });
  assert.deepEqual(validerReponseAccord(accord({ bon_pour_accord: 'true' })), { ok: false, code: 'accord_requis' });
  assert.deepEqual(validerReponseAccord(accord({ signature_png: '' })), { ok: false, code: 'signature_requise' });
  assert.deepEqual(validerReponseAccord(accord({ signature_png: `data:image/png;base64,${'A'.repeat(PV_SIGNATURE_MAX)}` })), { ok: false, code: 'signature_requise' });
  assert.deepEqual(validerReponseAccord(accord({ signature_png: 'data:image/jpeg;base64,AAAA' })), { ok: false, code: 'signature_requise' });
});

test('réponse du client : un refus nu passe, son motif est coupé, sa signature écartée', () => {
  const r = validerReponseAccord({ envoi_id: UUID, reponse: 'refuse', motif: 'x'.repeat(ACCORD_MOTIF_MAX + 50), signature_png: SIGNATURE });
  assert.equal(r.ok, true);
  assert.equal(r.valeur.motif.length, ACCORD_MOTIF_MAX);
  assert.equal(r.valeur.signature_png, null);
  assert.equal(r.valeur.signataire_nom, null);
  assert.equal(validerReponseAccord(accord()).valeur.signataire_nom, 'Marie DURAND');
});

test('accord noté par le bureau : motif obligatoire, commentaire pour « Autre »', () => {
  assert.equal(validerNoteBureau({ reponse: 'accepte', motif: 'telephone', commentaire: '' }).ok, true);
  assert.deepEqual(validerNoteBureau({ reponse: 'accepte', motif: '' }), { ok: false, code: 'motif_requis' });
  assert.deepEqual(validerNoteBureau({ reponse: 'accepte', motif: 'pigeon' }), { ok: false, code: 'motif_requis' });
  assert.deepEqual(validerNoteBureau({ reponse: 'accepte', motif: 'autre', commentaire: ' ' }), { ok: false, code: 'motif_requis' });
  assert.equal(validerNoteBureau({ reponse: 'refuse', motif: 'autre', commentaire: 'Vu au dépôt' }).ok, true);
  assert.deepEqual(validerNoteBureau({ reponse: '', motif: 'telephone' }), { ok: false, code: 'reponse_requise' });
  assert.deepEqual(MOTIFS_ACCORD_BUREAU.map((m) => m.value), ['telephone', 'papier', 'email', 'autre']);
});

test('expiration du lien : fin du jour de validité, 90 jours au plus, refus si passée', () => {
  const maintenant = new Date('2026-12-12T10:00:00Z');
  const jour = 86400;
  const t0 = Math.floor(maintenant.getTime() / 1000);
  const dans10 = expirationDuLien({ validityDate: '2026-12-22', maintenant });
  // fin du 22 décembre à Paris (UTC+1) = 22:59:59 UTC
  assert.equal(dans10.exp, Math.floor(Date.parse('2026-12-22T22:59:59Z') / 1000));
  assert.equal(expirationDuLien({ validityDate: '2027-06-30', maintenant }).exp, t0 + ACCORD_LIEN_MAX_JOURS * jour);
  assert.equal(expirationDuLien({ validityDate: null, maintenant }).exp, t0 + ACCORD_LIEN_MAX_JOURS * jour);
  assert.deepEqual(expirationDuLien({ validityDate: '2026-12-11', maintenant }), { code: 'devis_expire' });
  // le jour même reste valable jusqu'au soir
  assert.ok(expirationDuLien({ validityDate: '2026-12-12', maintenant }).exp > t0);
  // été : UTC+2
  assert.equal(expirationDuLien({ validityDate: '2026-07-10', maintenant: new Date('2026-07-01T08:00:00Z') }).exp, Math.floor(Date.parse('2026-07-10T21:59:59Z') / 1000));
});

test('état pour l\'écran : les cinq états', () => {
  const photo = photoDuDevis(modele(), devis());
  const autre = { ...photo, objet: 'Autre objet' };
  assert.equal(etatAccord({ quote: devis(), accord: null }), 'non_envoye');
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: null } }), 'non_envoye');
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: '2026-12-12', photo }, photoCourante: photo }), 'envoye');
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: '2026-12-12', photo }, photoCourante: autre }), 'a_renvoyer');
  // sans photo courante ou sans photo gardée, on ne devine pas
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: '2026-12-12', photo } }), 'envoye');
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: '2026-12-12' }, photoCourante: photo }), 'envoye');
  assert.equal(etatAccord({ quote: devis(), accord: { envoi_at: '2026-12-12', photo, reponse: 'accepte' }, photoCourante: autre }), 'accepte');
  assert.equal(etatAccord({ quote: devis(), accord: { reponse: 'refuse' } }), 'refuse');
});

test('disponibilité de l\'envoi : e-mail et lien, chacun sa raison', () => {
  const lignes = [{ line_type: 'product', unit_price_ht: 120 }, { line_type: 'labor', unit_price_ht: 0 }];
  const client = { id: UUID, email: 'marie@exemple.fr' };
  const maintenant = new Date('2026-12-12T10:00:00Z');
  const tout = disponibiliteEnvoi({ quote: devis(), lines: lignes, client, moduleCommunication: true, maintenant });
  assert.deepEqual(tout, { email: { ouvert: true, raison: null }, lien: { ouvert: true, raison: null } });

  const sansEmail = disponibiliteEnvoi({ quote: devis(), lines: lignes, client: { id: UUID, email: ' ' }, moduleCommunication: true, maintenant });
  assert.deepEqual(sansEmail, { email: { ouvert: false, raison: 'sans_email' }, lien: { ouvert: true, raison: null } });

  const moduleFerme = disponibiliteEnvoi({ quote: devis(), lines: lignes, client, moduleCommunication: false, maintenant });
  assert.deepEqual(moduleFerme, { email: { ouvert: false, raison: 'module_ferme' }, lien: { ouvert: true, raison: null } });

  const horsSav = disponibiliteEnvoi({ quote: devis({ intervention_id: null }), lines: lignes, client, moduleCommunication: true, maintenant });
  assert.equal(horsSav.email.raison, 'devis_hors_perimetre');
  assert.equal(horsSav.lien.ouvert, false);

  const aChiffrer = disponibiliteEnvoi({ quote: devis(), lines: [{ line_type: 'product', unit_price_ht: 0 }], client, moduleCommunication: true, maintenant });
  assert.equal(aChiffrer.email.raison, 'lignes_a_chiffrer');
  assert.equal(aChiffrer.lien.raison, 'lignes_a_chiffrer');

  const expire = disponibiliteEnvoi({ quote: devis({ validity_date: '2026-12-01' }), lines: lignes, client, moduleCommunication: true, maintenant });
  assert.equal(expire.lien.raison, 'devis_expire');

  const repondu = disponibiliteEnvoi({ quote: devis(), lines: lignes, client, moduleCommunication: true, maintenant, accord: { reponse: 'accepte' } });
  assert.equal(repondu.lien.raison, 'deja_repondu');

  // Devis accepté à la main avant ce parcours (aucun enregistrement d'accord) : on ne le renvoie pas au client.
  const dejaAccepte = disponibiliteEnvoi({ quote: devis({ status: 'accepte' }), lines: lignes, client, moduleCommunication: true, maintenant });
  assert.equal(dejaAccepte.email.raison, 'deja_repondu');

  const sansLigne = disponibiliteEnvoi({ quote: devis(), lines: [], client, moduleCommunication: true, maintenant });
  assert.equal(sansLigne.lien.raison, 'devis_vide');
});

test('lignes à chiffrer : seul un produit à 0 € bloque', () => {
  assert.equal(lignesAChiffrer([{ line_type: 'labor', unit_price_ht: 0 }, { line_type: 'section_title' }]), false);
  assert.equal(lignesAChiffrer([{ line_type: 'product', unit_price_ht: '0' }]), true);
  assert.equal(lignesAChiffrer(null), false);
  // une ligne négative (prime CEE) est chiffrée ; elle ne cache pas une autre ligne sans prix
  const prime = { line_type: 'product', unit_price_ht: -3545 };
  assert.equal(lignesAChiffrer([prime]), false);
  for (const vide of [0, null, '']) assert.equal(lignesAChiffrer([prime, { line_type: 'product', unit_price_ht: vide }]), true);
});

test('chaque code a un message, un code inconnu a le repli', () => {
  for (const code of ['deja_repondu', 'devis_modifie', 'devis_expire', 'sans_email', 'lignes_a_chiffrer', 'pdf_absent', 'pdf_invalide',
    'pdf_trop_lourd', 'photo_incoherente', 'module_ferme', 'devis_hors_perimetre', 'nom_requis', 'accord_requis',
    'signature_requise', 'motif_requis', 'invalid_token', 'token_expired', 'too_many_requests', 'secret_non_configure', 'not_authorized',
    'devis_avec_reponse', 'devis_inconnu', 'devis_vide', 'reponse_requise', 'signature_mismatch', 'action_inconnue', 'envoi_echoue',
    'expediteur_absent', 'resend_non_configure']) {
    assert.ok(ACCORD_CODES.includes(code), `${code} sans message`);
    assert.ok(messageAccord(code).length > 10);
  }
  assert.equal(messageAccord('inconnu', 'repli'), 'repli');
});

test('gabarit d\'e-mail : au registre, neutre, prénom jamais seul', () => {
  assert.equal(DEFAULT_DEVIS_ENVOI_EMAIL.key, DEVIS_ENVOI_TEMPLATE_KEY);
  assert.equal(DEFAULT_DEVIS_ENVOI_EMAIL.is_transactional, true);
  const entree = emailAutomatique(DEVIS_ENVOI_TEMPLATE_KEY);
  assert.ok(entree, 'devis_envoi absent du registre');
  assert.equal(entree.module, null);
  const variables = variablesDe(`${DEFAULT_DEVIS_ENVOI_EMAIL.subject} ${DEFAULT_DEVIS_ENVOI_EMAIL.html_body}`);
  for (const v of variables) assert.ok(v in entree.exemple || VARIABLES_MARQUE.includes(v), `${v} sans valeur d'essai`);
  for (const v of ['{{CLIENT_NAME}}', '{{QUOTE_NUMBER}}', '{{QUOTE_AMOUNT}}', '{{LIEN}}']) assert.ok(variables.includes(v), `${v} absente du texte`);
  assert.ok(!/Mayer/i.test(DEFAULT_DEVIS_ENVOI_EMAIL.html_body));
  assert.ok(!DEFAULT_DEVIS_ENVOI_EMAIL.html_body.includes('{{PRENOM}}'));
});

test('photo reçue : repassée par la liste fermée, identique si elle est propre', () => {
  const photo = photoDuDevis(modele(), devis());
  assert.deepEqual(normaliserPhoto(JSON.parse(JSON.stringify(photo))), photo);
  const salie = { ...photo, marge: 'SECRET', client: { ...photo.client, email: 'marie@exemple.fr' }, tableau: { ...photo.tableau, chapitres: photo.tableau.chapitres.map((c) => ({ ...c, purchase_price_ht: 61 })) } };
  const texte = JSON.stringify(normaliserPhoto(salie));
  assert.ok(!texte.includes('SECRET') && !texte.includes('marie@exemple.fr') && !texte.includes('purchase_price_ht'));
  assert.equal(normaliserPhoto(null), null);
  assert.equal(normaliserPhoto([]), null);
  assert.equal(normaliserPhoto({ objet: 'x'.repeat(300001) }), null);
  assert.equal(totalTtcCentimes(normaliserPhoto(photo)), 123456);
});

test('texteAccordPdf : la page d\'accord dit qui, quand, sur quel document, en caractères imprimables', async () => {
  const { texteAccordPdf, pdfSur } = await import('../src/lib/devisAccord.js');
  const t = texteAccordPdf({
    numero: 'DEV-2026-0106', entreprise: 'Mayer Énergie', signataire: 'Zoé  Müller → 你好', reponduAt: '2026-12-12T21:21:20Z',
    mention: 'Bon pour accord', sha256: 'a'.repeat(64),
  });
  assert.equal(t.titre, 'Bon pour accord');
  const texte = t.lignes.join('\n');
  assert.match(texte, /Devis DEV-2026-0106/);
  assert.match(texte, /12 décembre 2026 à 22:21/); // heure de Paris
  assert.match(texte, /Zoé Müller/);
  assert.match(texte, /Mayer Énergie/);
  assert.match(texte, new RegExp('a'.repeat(64)));
  // Rien que la police standard d'un PDF ne sache écrire (sinon la page ne se fabrique pas)
  for (const c of t.titre + texte) assert.ok(c === '\n' || c.codePointAt(0) <= 0xff || '€’‘“”–—…œŒ'.includes(c), `caractère ${c}`);
  // Dans la zone « Bon pour accord » du devis : la date et le nom, en court
  assert.deepEqual(t.zone, ['Le 12/12/2026 à 22:21', 'Zoé Müller ? ??']);
  assert.equal(pdfSur('a\u202fb\u00a0c → d'), 'a b c ? d');
  // Sans date lisible ni nom : pas de page (on ne signe pas un document sans signataire)
  assert.equal(texteAccordPdf({ numero: 'D', signataire: ' ', reponduAt: '2026-12-12T21:21:20Z' }), null);
  assert.equal(texteAccordPdf({ numero: 'D', signataire: 'Paul', reponduAt: 'x' }), null);
});
