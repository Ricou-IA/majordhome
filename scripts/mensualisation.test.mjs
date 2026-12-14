// scripts/mensualisation.test.mjs — règles pures de la mensualisation (module pur).
// Spec : cahier d'origine du 2026-12-12 (docs/superpowers/specs/2026-12-12-mensualisation-entretien-*-design.md, § 0 et § 6) et avenant Stripe du 2026-12-13
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ETATS_MENSUALISATION,
  ETATS_ECHEANCE,
  ETATS_PAYES,
  TEXTE_ENGAGEMENT_DEFAUT,
  MESSAGES_MENSUALISATION,
  reglagesMensualisation,
  enCentimes,
  calculerEcheancier,
  premiereDateEstimee,
  empreinteOffre,
  offreOuverte,
  effetEvenement,
  evenementReduit,
  estJourOuvre,
  passageOuvert,
  issuePrelevement,
  descriptionEcheance,
  RETARD_ALERTE_JOURS,
  RETARD_BLOCAGE_JOURS,
  HEURES_PRELEVEMENT,
  transitionEcheancePermise,
  soldeDuCentimes,
  formatEcheancierTexte,
  validerReglagesMensualisation,
  libelleNombrePrelevements,
  vueDeLaPage,
  MESSAGE_MISE_EN_PLACE,
  urlParcoursSure,
  cleRestreinteAdmise,
  secretWebhookAdmis,
  validerConnexionStripe,
  modeDeLaCle,
  changerModeStripe,
  MESSAGE_ADHESIONS_ESSAI,
  PRESTATIONS_DEFAUT,
  resumeMontants,
  phraseMontant,
  libelleMois,
  resumeEcheancier,
  phraseAccord,
  motifIncident,
  semaineIso,
  classerIncidents,
  objetRecap,
  heureRecapOuverte,
  MOTIFS_INCIDENT,
  MOTIFS_A_VERIFIER,
  JOURS_PAIEMENT_A_VERIFIER,
} from '../src/lib/mensualisation.js';
import {
  DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL, DEFAULT_MENSUALISATION_INCIDENT_EMAIL, PHRASE_CONTRAT_JOINT, corpsConfirmation,
} from '../src/lib/mensualisationEmailTemplates.js';
import { EMAILS_AUTOMATIQUES } from '../src/lib/emailsAutomatiques.js';

// Aucune société nommée dans ce que le client voit : ni l'entreprise, ni le logiciel, ni le prestataire de paiement
// (l'ancien est écrit sans son nom, que le balayage de mensualisation-edge.test.mjs cherche partout).
const ANCIEN = 'go' + 'cardless';
const SOCIETE_NOMMEE = new RegExp(`majord|mayer|${ANCIEN}|stripe`, 'i');

const echeancier = (o) => calculerEcheancier({ jour: 10, annee: 2027, ...o });

test('constantes d’états', () => {
  assert.deepEqual(ETATS_MENSUALISATION, ['en_attente_mandat', 'active', 'en_defaut', 'resiliee', 'terminee', 'abandonnee']);
  assert.deepEqual(ETATS_ECHEANCE, ['prevue', 'soumise', 'confirmee', 'versee', 'echouee', 'annulee', 'rejetee', 'reglee_hors_prelevement']);
  assert.deepEqual(ETATS_PAYES, ['confirmee', 'versee', 'reglee_hors_prelevement']);
  assert.equal(TEXTE_ENGAGEMENT_DEFAUT, "Vous vous engagez pour l'année {{ANNEE}}. Si un prélèvement est annulé, le reste de l'année reste dû.");
});

test('reglagesMensualisation : défauts, année de Paris, bornes', () => {
  // 31 décembre 2026, 23h30 UTC = 1er janvier 2027 à Paris
  const r = reglagesMensualisation({}, new Date('2026-12-31T23:30:00Z'));
  assert.deepEqual(r, {
    enabled: false,
    annee: 2027,
    jourPrelevement: 10,
    delaiPremierPrelevementJours: 7,
    montantAnnuelMinimumCentimes: 0,
    texteEngagement: TEXTE_ENGAGEMENT_DEFAUT,
    dateLimiteAdhesion: '2027-11-30',
    prestations: PRESTATIONS_DEFAUT,
  });
  assert.equal(reglagesMensualisation(undefined, new Date('2027-06-01T10:00:00Z')).annee, 2027);
  const m = (o) => reglagesMensualisation({ mensualisation: o }, new Date('2027-01-05T10:00:00Z'));
  assert.equal(m({ jour_prelevement: 40 }).jourPrelevement, 28);
  assert.equal(m({ jour_prelevement: 0 }).jourPrelevement, 1);
  assert.equal(m({ jour_prelevement: 'abc' }).jourPrelevement, 10);
  // Délai du premier prélèvement borné à 14 jours (revue finale) : une valeur hors bornes écrite à la main ne repousse
  // jamais le premier prélèvement au-delà.
  assert.equal(m({ delai_premier_prelevement_jours: 40 }).delaiPremierPrelevementJours, 14);
  assert.equal(m({ delai_premier_prelevement_jours: 14 }).delaiPremierPrelevementJours, 14);
  assert.equal(m({ delai_premier_prelevement_jours: 0 }).delaiPremierPrelevementJours, 0);
  const plein = m({
    enabled: true, annee: 2028, jour_prelevement: 15, delai_premier_prelevement_jours: 5,
    montant_annuel_minimum: 100, texte_engagement: 'Texte', date_limite_adhesion: '2028-10-31',
  });
  assert.deepEqual(plein, {
    enabled: true, annee: 2028, jourPrelevement: 15, delaiPremierPrelevementJours: 5,
    montantAnnuelMinimumCentimes: 10000, texteEngagement: 'Texte', dateLimiteAdhesion: '2028-10-31', prestations: PRESTATIONS_DEFAUT,
  });
  assert.equal(m({ annee: 2028 }).dateLimiteAdhesion, '2028-11-30');
  assert.equal(m({ enabled: 'oui' }).enabled, false);
});

test('enCentimes : arrondi au centime, invalide → 0', () => {
  assert.equal(enCentimes(213), 21300);
  assert.equal(enCentimes('213,50'), 21350);
  assert.equal(enCentimes('17.755'), 1776);
  assert.equal(enCentimes(1.005), 101);
  assert.equal(enCentimes(NaN), 0);
  assert.equal(enCentimes('abc'), 0);
  assert.equal(enCentimes(-5), 0);
  assert.equal(enCentimes(undefined), 0);
});

test('janvier : 12 échéances, la première dès que possible, les autres le 10', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' });
  assert.equal(r.ok, true);
  assert.equal(r.echeances.length, 12);
  assert.deepEqual(r.echeances[0], { rang: 1, date: '2027-01-22', montantCentimes: 1775 });
  assert.deepEqual(r.echeances[1], { rang: 2, date: '2027-02-10', montantCentimes: 1775 });
  assert.equal(r.echeances[11].date, '2027-12-10');
});

test('le reste des centimes va sur la première échéance, la somme est exacte', () => {
  const r = echeancier({ totalCentimes: 25000, dateAdhesion: '2027-01-04', premiereDatePossible: '2027-01-11' });
  assert.equal(r.echeances[0].montantCentimes, 2087);
  assert.equal(r.echeances[1].montantCentimes, 2083);
  assert.equal(r.echeances.reduce((s, e) => s + e.montantCentimes, 0), 25000);
});

test('février : 11 échéances', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-02-03', premiereDatePossible: '2027-02-10' });
  assert.equal(r.echeances.length, 11);
  assert.equal(r.echeances[10].date, '2027-12-10');
  assert.deepEqual(r.echeances.map((e) => e.rang), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('adhésion fin janvier : première en février, la deuxième reste le 10 février', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-28', premiereDatePossible: '2027-02-04' });
  assert.equal(r.echeances.length, 12);
  assert.equal(r.echeances[0].date, '2027-02-04');
  assert.equal(r.echeances[1].date, '2027-02-10');
});

test('première date après le 10 du mois suivant : la deuxième passe au lendemain', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-31', premiereDatePossible: '2027-02-11' });
  assert.equal(r.echeances[0].date, '2027-02-11');
  assert.equal(r.echeances[1].date, '2027-02-12');
  assert.equal(r.echeances[2].date, '2027-03-10');
});

test('première date égale au jour réglé : la deuxième passe au lendemain (jamais deux le même jour)', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-31', premiereDatePossible: '2027-02-10' });
  assert.equal(r.echeances[1].date, '2027-02-11');
});

test('décalage en fin de mois : le lendemain peut changer de mois', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-31', premiereDatePossible: '2027-02-28', jour: 28 });
  assert.equal(r.echeances[1].date, '2027-03-01');
  assert.equal(r.echeances[2].date, '2027-03-28');
});

test('décembre : une seule échéance du total', () => {
  const r = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-12-02', premiereDatePossible: '2027-12-09' });
  assert.equal(r.echeances.length, 1);
  assert.deepEqual(r.echeances[0], { rang: 1, date: '2027-12-09', montantCentimes: 21300 });
});

test('refus', () => {
  const base = { totalCentimes: 21300, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' };
  assert.deepEqual(echeancier({ ...base, totalCentimes: 0 }), { ok: false, code: 'total_invalide' });
  assert.deepEqual(echeancier({ ...base, totalCentimes: -100 }), { ok: false, code: 'total_invalide' });
  assert.deepEqual(echeancier({ ...base, totalCentimes: 100.5 }), { ok: false, code: 'total_invalide' });
  assert.deepEqual(echeancier({ ...base, totalCentimes: '21300' }), { ok: false, code: 'total_invalide' });
  const invalide = { ok: false, code: 'date_invalide' };
  assert.deepEqual(echeancier({ ...base, dateAdhesion: '2027-02-30' }), invalide);
  assert.deepEqual(echeancier({ ...base, dateAdhesion: '15/01/2027' }), invalide);
  assert.deepEqual(echeancier({ ...base, dateAdhesion: undefined }), invalide);
  assert.deepEqual(echeancier({ ...base, premiereDatePossible: '2027-13-01' }), invalide);
  assert.deepEqual(echeancier({ ...base, premiereDatePossible: '2027-1-22' }), invalide);
  assert.deepEqual(echeancier({ ...base, premiereDatePossible: '2027-01-14' }), invalide);
  assert.deepEqual(echeancier({ ...base, jour: 0 }), invalide);
  assert.deepEqual(echeancier({ ...base, jour: 29 }), invalide);
  assert.deepEqual(echeancier({ ...base, jour: 10.5 }), invalide);
  assert.deepEqual(echeancier({ ...base, jour: '10' }), invalide);
  assert.equal(echeancier({ ...base, jour: 28 }).ok, true);
  assert.equal(echeancier({ ...base, premiereDatePossible: '2027-01-15' }).ok, true);
  assert.deepEqual(
    echeancier({ ...base, dateAdhesion: '2026-12-30', premiereDatePossible: '2027-01-06' }),
    { ok: false, code: 'hors_annee' },
  );
  assert.deepEqual(echeancier({ ...base, totalCentimes: 5 }), { ok: false, code: 'montant_trop_faible' });
  // 12 centimes sur 12 échéances : 1 centime chacune, accepté
  assert.equal(echeancier({ ...base, totalCentimes: 12 }).ok, true);
});

test('empreinteOffre change si un montant, une date ou le texte change, et pas sinon', () => {
  const ech = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }).echeances;
  const base = { totalCentimes: 21300, annee: 2027, echeances: ech, texteEngagement: 'Texte A' };
  const e0 = empreinteOffre(base);
  assert.equal(typeof e0, 'string');
  assert.equal(empreinteOffre({ ...base, echeances: ech.map((e) => ({ ...e })) }), e0);
  assert.notEqual(empreinteOffre({ ...base, texteEngagement: 'Texte B' }), e0);
  assert.notEqual(empreinteOffre({ ...base, totalCentimes: 21301 }), e0);
  assert.notEqual(empreinteOffre({ ...base, annee: 2028 }), e0);
  const autreMontant = ech.map((e, i) => (i === 3 ? { ...e, montantCentimes: e.montantCentimes + 1 } : e));
  assert.notEqual(empreinteOffre({ ...base, echeances: autreMontant }), e0);
  const autreDate = ech.map((e, i) => (i === 5 ? { ...e, date: '2027-07-11' } : e));
  assert.notEqual(empreinteOffre({ ...base, echeances: autreDate }), e0);
});

test('premiereDateEstimee : date d’adhésion + délai, au format AAAA-MM-JJ', () => {
  assert.equal(premiereDateEstimee('2027-01-15', 7), '2027-01-22');
  assert.equal(premiereDateEstimee('2027-01-28', 7), '2027-02-04');
  assert.equal(premiereDateEstimee('2027-12-28', 7), '2028-01-04');
  assert.equal(premiereDateEstimee('2027-03-01', 0), '2027-03-01');
});

test('offreOuverte : chaque code, dans l’ordre', () => {
  const reglages = reglagesMensualisation(
    { mensualisation: { enabled: true, annee: 2027, montant_annuel_minimum: 100 } },
    new Date('2027-01-05T10:00:00Z'),
  );
  const ok = {
    reglages,
    stripeActif: true,
    contrat: { status: 'active', amount: 213 },
    mensualisationVivante: false,
    entretienFactureCetteAnnee: false,
    clientEmail: 'client@example.fr',
    aujourdhui: '2027-01-15',
  };
  const code = (o) => offreOuverte({ ...ok, ...o });
  assert.deepEqual(code({}), { ok: true });
  assert.deepEqual(code({ stripeActif: false }), { ok: false, code: 'non_ouvert' });
  assert.deepEqual(code({ reglages: { ...reglages, enabled: false } }), { ok: false, code: 'non_ouvert' });
  assert.deepEqual(code({ aujourdhui: '2027-12-01' }), { ok: false, code: 'offre_fermee' });
  assert.deepEqual(code({ aujourdhui: '2027-11-30' }), { ok: true });
  assert.deepEqual(code({ contrat: { status: 'cancelled', amount: 213 } }), { ok: false, code: 'contrat_inactif' });
  assert.deepEqual(code({ contrat: { status: 'active', amount: 0 } }), { ok: false, code: 'montant_absent' });
  assert.deepEqual(code({ contrat: { status: 'active', amount: null } }), { ok: false, code: 'montant_absent' });
  assert.deepEqual(code({ contrat: { status: 'active', amount: 50 } }), { ok: false, code: 'sous_le_minimum' });
  assert.deepEqual(code({ entretienFactureCetteAnnee: true }), { ok: false, code: 'deja_facture' });
  assert.deepEqual(code({ clientEmail: '  ' }), { ok: false, code: 'email_manquant' });
  assert.deepEqual(code({ clientEmail: null }), { ok: false, code: 'email_manquant' });
  assert.deepEqual(code({ mensualisationVivante: true }), { ok: false, code: 'deja_mensualise' });
  // ordre : tout en défaut, le premier code gagne, puis on lève un à un
  const tout = { stripeActif: false, aujourdhui: '2027-12-01', contrat: { status: 'cancelled', amount: 0 },
    entretienFactureCetteAnnee: true, clientEmail: '', mensualisationVivante: true };
  const ordre = ['non_ouvert', 'offre_fermee', 'contrat_inactif', 'montant_absent', 'deja_facture', 'email_manquant', 'deja_mensualise'];
  const etat = { ...tout };
  const levees = [
    { stripeActif: true }, { aujourdhui: '2027-01-15' }, { contrat: { status: 'active', amount: 0 } },
    { contrat: { status: 'active', amount: 213 } }, { entretienFactureCetteAnnee: false }, { clientEmail: 'a@b.fr' },
  ];
  ordre.forEach((attendu, i) => {
    assert.equal(code(etat).code, attendu);
    if (levees[i]) Object.assign(etat, levees[i]);
  });
  assert.equal(code(etat).code, 'deja_mensualise');
});

// ── Événements Stripe, jours ouvrés, issue d'un prélèvement ──

const M = '11111111-1111-4111-8111-111111111111';
const E = '22222222-2222-4222-8222-222222222222';
const evt = (type, object, livemode = false) => ({ id: 'evt_1', type, created: 1800000000, livemode, data: { object } });
const pi = (extra = {}) => ({ id: 'pi_1', object: 'payment_intent', status: 'processing', metadata: { org_id: 'o', mensualisation_id: M, echeance_id: E }, ...extra });

test('effetEvenement : chaque ligne du tableau de l’avenant § 5', () => {
  const base = { cible: 'echeance', payment_intent_id: 'pi_1', echeance_id: E, mensualisation_id: M };
  assert.deepEqual(effetEvenement(evt('payment_intent.processing', pi())), { ...base, etat: 'soumise', cause: null });
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi())), { ...base, etat: 'confirmee', cause: null });
  assert.deepEqual(effetEvenement(evt('payment_intent.payment_failed', pi({ last_payment_error: { code: 'debit_not_authorized' } }))), { ...base, etat: 'echouee', cause: 'debit_not_authorized' });
  assert.deepEqual(effetEvenement(evt('payment_intent.canceled', pi({ cancellation_reason: 'abandoned' }))), { ...base, etat: 'annulee', cause: 'abandoned' });
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_1', object: 'dispute', payment_intent: 'pi_1', reason: 'general' })),
    { cible: 'echeance', etat: 'rejetee', payment_intent_id: 'pi_1', echeance_id: null, mensualisation_id: null, cause: 'general' });
  assert.deepEqual(effetEvenement(evt('mandate.updated', { id: 'mandate_1', object: 'mandate', status: 'inactive' })), { cible: 'mensualisation', etat: 'resiliee', mandate_id: 'mandate_1' });
  const session = { id: 'cs_1', object: 'checkout.session', mode: 'setup', metadata: { mensualisation_id: M } };
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', session)), { cible: 'finaliser', mensualisation_id: M, session_id: 'cs_1' });
  assert.deepEqual(effetEvenement(evt('checkout.session.expired', session)), { cible: 'mensualisation', etat: 'abandonnee', mensualisation_id: M, session_id: 'cs_1' });
});

test('effetEvenement : rien pour ce qui n’est pas à la mensualisation (Review Focus 2)', () => {
  const aucun = { cible: 'aucun' };
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: {} }))), aucun); // webshop, Pennylane
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: { mensualisation_id: M } }))), aucun);
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: { mensualisation_id: 'x', echeance_id: E } }))), aucun);
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', { id: 'cs_2', mode: 'payment', metadata: { mensualisation_id: M } })), aucun);
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', { id: 'cs_3', mode: 'setup', metadata: {} })), aucun);
  assert.deepEqual(effetEvenement(evt('mandate.updated', { id: 'mandate_1', status: 'active' })), aucun);
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_2', reason: 'general' })), aucun);
  assert.deepEqual(effetEvenement(evt('invoice.paid', {})), aucun);
  assert.deepEqual(effetEvenement(null), aucun);
});

test('effetEvenement : causes de repli et cause tronquée à 200 caractères', () => {
  const base = { cible: 'echeance', payment_intent_id: 'pi_1', echeance_id: E, mensualisation_id: M, etat: 'echouee' };
  assert.deepEqual(effetEvenement(evt('payment_intent.payment_failed', pi({ last_payment_error: { decline_code: 'insufficient_funds' } }))), { ...base, cause: 'insufficient_funds' });
  assert.deepEqual(effetEvenement(evt('payment_intent.payment_failed', pi())), { ...base, cause: null });
  assert.deepEqual(effetEvenement(evt('payment_intent.canceled', pi())), { ...base, etat: 'annulee', cause: null });
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_3', payment_intent: 'pi_1' })),
    { cible: 'echeance', etat: 'rejetee', payment_intent_id: 'pi_1', echeance_id: null, mensualisation_id: null, cause: null });
  const longue = 'x'.repeat(250);
  assert.equal(effetEvenement(evt('payment_intent.payment_failed', pi({ last_payment_error: { code: longue } }))).cause, 'x'.repeat(200));
  assert.equal(effetEvenement(evt('charge.dispute.created', { id: 'dp_4', payment_intent: 'pi_1', reason: longue })).cause.length, 200);
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_5', payment_intent: '', reason: 'general' })), { cible: 'aucun' });
});

test('evenementReduit : liste fermée, aucune donnée du client', () => {
  const brut = evt('checkout.session.completed', { id: 'cs_1', object: 'checkout.session', mode: 'setup', status: 'complete',
    customer_details: { email: 'jeanne@exemple.fr', name: 'Jeanne Martin' }, metadata: { mensualisation_id: M, autre: 'x' } });
  assert.deepEqual(evenementReduit(brut), { id: 'evt_1', type: 'checkout.session.completed', created: 1800000000, livemode: false,
    objet: { id: 'cs_1', object: 'checkout.session', status: 'complete', mode: 'setup', payment_intent: null,
      metadata: { org_id: null, mensualisation_id: M, echeance_id: null, contract_id: null } } });
  assert.ok(!JSON.stringify(evenementReduit(brut)).includes('jeanne'));
});

test('passageOuvert : jours ouvrés, 7 h et 8 h de Paris seulement', () => {
  assert.equal(passageOuvert(new Date('2027-03-10T06:00:00Z')), true);  // mercredi 7 h, heure d'hiver
  assert.equal(passageOuvert(new Date('2027-03-10T07:50:00Z')), true);  // 8 h 50
  assert.equal(passageOuvert(new Date('2027-03-10T08:00:00Z')), false); // 9 h
  assert.equal(passageOuvert(new Date('2027-07-12T05:00:00Z')), true);  // lundi 7 h, heure d'été
  assert.equal(passageOuvert(new Date('2027-07-12T04:59:00Z')), false); // 6 h 59
  assert.equal(passageOuvert(new Date('2027-07-10T05:00:00Z')), false); // samedi
  assert.equal(passageOuvert(new Date('2027-07-11T05:00:00Z')), false); // dimanche
  assert.equal(passageOuvert(new Date('2027-07-14T05:00:00Z')), false); // 14 juillet
  assert.equal(passageOuvert(new Date('2027-03-29T05:00:00Z')), false); // lundi de Pâques 2027
  assert.equal(passageOuvert(new Date('2027-05-06T05:00:00Z')), false); // Ascension 2027
});

test('estJourOuvre', () => {
  assert.equal(estJourOuvre('2027-02-10'), true);
  assert.equal(estJourOuvre('2027-05-17'), false); // lundi de Pentecôte
  assert.equal(estJourOuvre('2027-12-25'), false); // samedi et férié
});

test('issuePrelevement : soumise, échouée, panne', () => {
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'processing', paymentIntentId: 'pi_1' }), { issue: 'soumise', cause: null });
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'succeeded', paymentIntentId: 'pi_1' }), { issue: 'soumise', cause: null });
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'requires_payment_method', paymentIntentId: 'pi_1' }), { issue: 'echouee', cause: 'statut_requires_payment_method' });
  assert.deepEqual(issuePrelevement({ ok: false, status: 402, code: 'debit_not_authorized', paymentIntentId: 'pi_1' }), { issue: 'echouee', cause: 'debit_not_authorized' });
  for (const r of [{ status: 0, code: 'reseau' }, { status: 500, code: 'api_error' }, { status: 429, code: 'rate_limit' },
    { status: 401, code: 'invalid_api_key' }, { status: 400, code: 'parameter_unknown' }, { status: 409, code: 'idempotency_key_in_use' }]) {
    assert.deepEqual(issuePrelevement({ ok: false, ...r, paymentIntentId: null }), { issue: 'panne', cause: r.code });
  }
  assert.deepEqual(issuePrelevement({ ok: false, status: 503, code: '', paymentIntentId: null }), { issue: 'panne', cause: 'http_503' });
});

test('descriptionEcheance et seuils', () => {
  assert.equal(descriptionEcheance({ annee: 2027, rang: 3, nbEcheances: 12, numeroContrat: 'CTR-00457' }), 'Entretien 2027 — échéance 3/12 — contrat CTR-00457');
  assert.equal(descriptionEcheance({ annee: 2027, rang: 1, nbEcheances: 1, numeroContrat: '' }), 'Entretien 2027 — échéance 1/1');
  assert.equal(RETARD_ALERTE_JOURS, 3);
  assert.equal(RETARD_BLOCAGE_JOURS, 10);
  assert.deepEqual(HEURES_PRELEVEMENT, [7, 8]);
});

test('transitionEcheancePermise : versee ne recule jamais ; echouee → reglee_hors_prelevement permis', () => {
  const t = transitionEcheancePermise;
  for (const vers of ETATS_ECHEANCE) {
    assert.equal(t('versee', vers), vers === 'rejetee' || vers === 'echouee', `versee → ${vers}`);
    assert.equal(t('reglee_hors_prelevement', vers), false, `reglee_hors_prelevement → ${vers}`);
  }
  assert.equal(t('versee', 'confirmee'), false);
  assert.equal(t('versee', 'rejetee'), true);
  assert.equal(t('confirmee', 'versee'), true);
  assert.equal(t('confirmee', 'rejetee'), true);
  // Échec tardif signalé par Stripe après confirmation, voire après versement : jamais perdu.
  assert.equal(t('confirmee', 'echouee'), true);
  assert.equal(t('versee', 'echouee'), true);
  for (const vers of ['prevue', 'soumise', 'annulee', 'reglee_hors_prelevement']) {
    assert.equal(t('confirmee', vers), false, `confirmee → ${vers}`);
  }
  assert.equal(t('echouee', 'soumise'), true);
  assert.equal(t('echouee', 'confirmee'), true);
  assert.equal(t('echouee', 'reglee_hors_prelevement'), true);
  assert.equal(t('echouee', 'versee'), false);
  assert.equal(t('prevue', 'soumise'), true);
  assert.equal(t('prevue', 'annulee'), true);
  assert.equal(t('soumise', 'confirmee'), true);
  assert.equal(t('soumise', 'echouee'), true);
  assert.equal(t('soumise', 'prevue'), false);
  assert.equal(t('rejetee', 'reglee_hors_prelevement'), true);
  assert.equal(t('annulee', 'soumise'), false);
  assert.equal(t('prevue', 'prevue'), false);
  assert.equal(t('inconnu', 'versee'), false);
});

test('soldeDuCentimes ne compte que les états payés', () => {
  const echeances = [
    { montantCentimes: 1775, etat: 'confirmee' },
    { montantCentimes: 1775, etat: 'versee' },
    { montantCentimes: 1775, etat: 'reglee_hors_prelevement' },
    { montantCentimes: 1775, etat: 'echouee' },
    { montantCentimes: 1775, etat: 'rejetee' },
    { montantCentimes: 1775, etat: 'annulee' },
    { montantCentimes: 1775, etat: 'soumise' },
    { montantCentimes: 1775, etat: 'prevue' },
  ];
  assert.equal(soldeDuCentimes(21300, echeances), 21300 - 3 * 1775);
  assert.equal(soldeDuCentimes(21300, []), 21300);
  assert.equal(soldeDuCentimes(1000, [{ montantCentimes: 1500, etat: 'versee' }]), 0);
});

test('formatEcheancierTexte : une ligne par échéance', () => {
  const ech = echeancier({ totalCentimes: 21300, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }).echeances;
  const lignes = formatEcheancierTexte(ech).split('\n');
  assert.equal(lignes.length, 12);
  assert.equal(lignes[0], '22 janvier : 17,75 €');
  assert.equal(lignes[1], '10 février : 17,75 €');
  assert.equal(lignes[11], '10 décembre : 17,75 €');
  assert.equal(formatEcheancierTexte([{ rang: 1, date: '2027-03-01', montantCentimes: 123456 }]), '1er mars : 1 234,56 €');
  assert.equal(formatEcheancierTexte([]), '');
});

test('chaque code a son message', () => {
  const codesOffre = ['non_ouvert', 'offre_fermee', 'contrat_inactif', 'montant_absent', 'sous_le_minimum', 'deja_facture', 'email_manquant', 'deja_mensualise'];
  const codesCalcul = ['total_invalide', 'date_invalide', 'hors_annee', 'montant_trop_faible'];
  const codesEdge = [
    'invalid_token', 'signature_mismatch', 'token_expired', 'secret_non_configure', 'too_many_requests', 'action_inconnue',
    'nom_requis', 'accord_requis', 'offre_modifiee', 'stripe_indisponible', 'mandat_incomplet', 'mandat_en_cours', 'erreur_interne',
  ];
  for (const code of [...codesOffre, ...codesCalcul, ...codesEdge]) {
    const m = MESSAGES_MENSUALISATION[code];
    assert.equal(typeof m, 'string', code);
    assert.ok(m.length > 15, code);
    assert.ok(/[.!]$/.test(m), `${code} : phrase terminée`);
    assert.ok(!SOCIETE_NOMMEE.test(m), `${code} : aucune société nommée`);
  }
  // Codes du parcours de l'ancien prestataire retirés (passage à Stripe).
  assert.equal(MESSAGES_MENSUALISATION[`${ANCIEN}_indisponible`], undefined);
  assert.equal(MESSAGES_MENSUALISATION.echeancier_refuse, undefined);
  // Les codes réellement renvoyés par les règles ont un message.
  for (const r of [
    echeancier({ totalCentimes: 0, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }),
    echeancier({ totalCentimes: 5, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }),
    echeancier({ totalCentimes: 500, dateAdhesion: '2026-01-15', premiereDatePossible: '2026-01-22' }),
  ]) {
    assert.ok(MESSAGES_MENSUALISATION[r.code], r.code);
  }
});

test('textes vus par le client : aucune société nommée (messages, engagement, e-mail de confirmation, page publique)', () => {
  for (const [code, m] of Object.entries(MESSAGES_MENSUALISATION)) assert.ok(!SOCIETE_NOMMEE.test(m), `message ${code}`);
  assert.ok(!SOCIETE_NOMMEE.test(JSON.stringify(MESSAGE_MISE_EN_PLACE)), 'MESSAGE_MISE_EN_PLACE');
  assert.ok(!SOCIETE_NOMMEE.test(TEXTE_ENGAGEMENT_DEFAUT), 'TEXTE_ENGAGEMENT_DEFAUT');
  const { subject, html_body: corps } = DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL;
  assert.ok(!SOCIETE_NOMMEE.test(`${subject} ${corps}`), 'e-mail de confirmation');
  // Page publique, commentaires retirés : seuls restent le code et les textes affichés.
  const page = readFileSync(new URL('../src/pages/Mensualisation.jsx', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  assert.ok(page.includes('partenaire de paiement'), 'la page parle du partenaire sans le nommer');
  assert.ok(!SOCIETE_NOMMEE.test(page), 'page publique Mensualisation.jsx');
});

test('validerReglagesMensualisation : formulaire correct accepté, champs en erreur nommés', () => {
  const bon = {
    jour_prelevement: 10, annee: 2027, delai_premier_prelevement_jours: 7, montant_annuel_minimum: '60,5',
    date_limite_adhesion: '2027-11-30', texte_engagement: TEXTE_ENGAGEMENT_DEFAUT,
  };
  assert.deepEqual(validerReglagesMensualisation(bon), { ok: true, erreurs: {} });
  assert.equal(validerReglagesMensualisation({ ...bon, jour_prelevement: '28', delai_premier_prelevement_jours: 0, montant_annuel_minimum: 0 }).ok, true);
  assert.equal(validerReglagesMensualisation({ ...bon, jour_prelevement: 0 }).erreurs.jour_prelevement.length > 5, true);
  assert.ok(validerReglagesMensualisation({ ...bon, jour_prelevement: 29 }).erreurs.jour_prelevement);
  assert.ok(validerReglagesMensualisation({ ...bon, jour_prelevement: 10.5 }).erreurs.jour_prelevement);
  assert.ok(validerReglagesMensualisation({ ...bon, jour_prelevement: '' }).erreurs.jour_prelevement);
  assert.ok(validerReglagesMensualisation({ ...bon, annee: 27 }).erreurs.annee);
  assert.ok(validerReglagesMensualisation({ ...bon, annee: 2027.5 }).erreurs.annee);
  // Mêmes bornes que la base (contract_mensualisations.annee BETWEEN 2000 AND 2100).
  for (const annee of [1999, 2101, 1000, 9999]) {
    assert.equal(validerReglagesMensualisation({ ...bon, annee, date_limite_adhesion: `${annee}-11-30` }).erreurs.annee,
      'Une année entre 2000 et 2100, par exemple 2027.', `annee=${annee}`);
  }
  for (const annee of [2000, 2100]) {
    assert.equal(validerReglagesMensualisation({ ...bon, annee, date_limite_adhesion: `${annee}-11-30` }).ok, true, `annee=${annee}`);
  }
  assert.ok(validerReglagesMensualisation({ ...bon, delai_premier_prelevement_jours: -1 }).erreurs.delai_premier_prelevement_jours);
  assert.ok(validerReglagesMensualisation({ ...bon, delai_premier_prelevement_jours: 2.5 }).erreurs.delai_premier_prelevement_jours);
  assert.equal(validerReglagesMensualisation({ ...bon, delai_premier_prelevement_jours: 15 }).erreurs.delai_premier_prelevement_jours,
    'Un nombre entier de jours, de 0 à 14.');
  assert.equal(validerReglagesMensualisation({ ...bon, delai_premier_prelevement_jours: 14 }).erreurs.delai_premier_prelevement_jours, undefined);
  assert.ok(validerReglagesMensualisation({ ...bon, montant_annuel_minimum: -5 }).erreurs.montant_annuel_minimum);
  assert.ok(validerReglagesMensualisation({ ...bon, montant_annuel_minimum: 'abc' }).erreurs.montant_annuel_minimum);
});

test('validerReglagesMensualisation : date limite réelle et dans l’année', () => {
  const bon = { jour_prelevement: 10, annee: 2027, delai_premier_prelevement_jours: 7, montant_annuel_minimum: 0, texte_engagement: 'Année {{ANNEE}}.' };
  assert.equal(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '2027-12-10' }).ok, true);
  // Au-delà du 10 décembre, le premier prélèvement tomberait l'année suivante.
  for (const date of ['2027-12-11', '2027-12-31']) {
    assert.equal(validerReglagesMensualisation({ ...bon, date_limite_adhesion: date }).erreurs.date_limite_adhesion,
      "La date limite d'adhésion ne peut pas dépasser le 10 décembre : le premier prélèvement tomberait l'année suivante.", date);
  }
  assert.ok(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '2028-01-05' }).erreurs.date_limite_adhesion);
  assert.ok(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '2026-12-31' }).erreurs.date_limite_adhesion);
  assert.ok(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '2027-02-30' }).erreurs.date_limite_adhesion);
  assert.ok(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '30/11/2027' }).erreurs.date_limite_adhesion);
  assert.ok(validerReglagesMensualisation({ ...bon, date_limite_adhesion: '' }).erreurs.date_limite_adhesion);
});

test('validerReglagesMensualisation : texte non vide, seule la variable {{ANNEE}} admise', () => {
  const bon = { jour_prelevement: 10, annee: 2027, delai_premier_prelevement_jours: 7, montant_annuel_minimum: 0, date_limite_adhesion: '2027-11-30' };
  assert.ok(validerReglagesMensualisation({ ...bon, texte_engagement: '   ' }).erreurs.texte_engagement);
  assert.ok(validerReglagesMensualisation({ ...bon, texte_engagement: undefined }).erreurs.texte_engagement);
  const inconnue = validerReglagesMensualisation({ ...bon, texte_engagement: 'Bonjour {{PRENOM}}, année {{ANNEE}}' });
  assert.ok(inconnue.erreurs.texte_engagement.includes('{{PRENOM}}'));
  assert.ok(validerReglagesMensualisation({ ...bon, texte_engagement: 'Bonjour {{ annee }}' }).erreurs.texte_engagement);
  assert.equal(validerReglagesMensualisation({ ...bon, texte_engagement: 'Sans variable.' }).ok, true);
  assert.equal(validerReglagesMensualisation({ ...bon, texte_engagement: '{{ANNEE}} et {{ANNEE}}' }).ok, true);
});

// ── vueDeLaPage : ce que la page publique montre selon la réponse de l'edge ──

// Les espaces insécables de Intl (avant « € », séparateur de milliers) deviennent des espaces simples.
const plat = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
const echeancesOffre = Array.from({ length: 12 }, (_, i) => ({
  rang: i + 1, date: i === 0 ? '2027-01-22' : `2027-${String(i + 1).padStart(2, '0')}-10`, montant_centimes: 1775,
}));
const offre = (patch = {}) => ({ annee: 2027, montant_annuel_centimes: 21300, echeances: echeancesOffre, texte_engagement: 'x', empreinte: 'e', estimee: true, ...patch });
const suivi = (etats) => ({
  montant_annuel_centimes: 21300,
  echeances: etats.map((etat, i) => ({ rang: i + 1, date: `2027-${String(i + 1).padStart(2, '0')}-10`, montant_centimes: 1775, etat })),
});

test('vueDeLaPage : offre, 12 lignes, la première « vers le 22 janvier », sans état, bouton ouvert', () => {
  const v = vueDeLaPage({ etat: 'offre', offre: offre() });
  assert.equal(v.ecran, 'offre');
  assert.equal(v.boutonOuvert, true);
  assert.equal(v.lignesEcheancier.length, 12);
  assert.equal(v.lignesEcheancier[0].libelleDate, 'vers le 22 janvier');
  assert.equal(v.lignesEcheancier[1].libelleDate, '10 février');
  assert.equal(plat(v.lignesEcheancier[0].libelleMontant), '17,75 €');
  assert.ok(v.lignesEcheancier.every((l) => l.libelleEtat === ''));
});

test('vueDeLaPage : offre non estimée, « 22 janvier » sans « vers le » ; le 1er du mois s’écrit « 1 mars », montant à milliers', () => {
  const v = vueDeLaPage({ etat: 'offre', offre: offre({ estimee: false, echeances: [{ rang: 1, date: '2027-03-01', montant_centimes: 100050 }] }) });
  assert.equal(v.lignesEcheancier[0].libelleDate, '1 mars');
  assert.equal(plat(v.lignesEcheancier[0].libelleMontant), '1 000,50 €');
  assert.equal(vueDeLaPage({ etat: 'offre', offre: offre({ estimee: false }) }).lignesEcheancier[0].libelleDate, '22 janvier');
});

test('vueDeLaPage : en attente de mandat, écran dédié, aucune ligne, bouton fermé', () => {
  const v = vueDeLaPage({ etat: 'en_attente_mandat', reprise_url: 'https://pay.example/x' });
  assert.deepEqual(v, { ecran: 'en_attente_mandat', lignesEcheancier: [], boutonOuvert: false });
});

test('vueDeLaPage : mandat signé, prélèvements pas encore programmés → écran dédié, jamais « C\'est noté » ni échéancier', () => {
  for (const r of [{ etat: 'mise_en_place' }, { etat: 'mise_en_place', mensualisation: suivi(['prevue']) }]) {
    const v = vueDeLaPage(r);
    assert.deepEqual(v, { ecran: 'mise_en_place', lignesEcheancier: [], boutonOuvert: false });
  }
  assert.equal(`${MESSAGE_MISE_EN_PLACE.titre} ${MESSAGE_MISE_EN_PLACE.texte}`,
    "Votre mandat est bien signé. La programmation de vos prélèvements est en cours ; vous recevrez un e-mail de confirmation dès qu'elle est faite. Si vous ne recevez rien sous 48 h, contactez-nous.");
});

test('vueDeLaPage : active, en défaut, terminée → suivi, état de chaque échéance en clair', () => {
  const etats = ['versee', 'confirmee', 'echouee', 'rejetee', 'annulee', 'reglee_hors_prelevement', 'prevue', 'soumise'];
  for (const etat of ['active', 'en_defaut', 'terminee']) {
    const v = vueDeLaPage({ etat, mensualisation: suivi(etats) });
    assert.equal(v.ecran, 'suivi');
    assert.equal(v.boutonOuvert, false);
    assert.deepEqual(v.lignesEcheancier.map((l) => l.libelleEtat), [
      'prélevée', 'prélevée', 'en échec', 'en échec', 'annulée', 'réglée autrement', 'à venir', 'à venir',
    ]);
  }
  const v = vueDeLaPage({ etat: 'active', mensualisation: suivi(['prevue']) });
  assert.equal(v.lignesEcheancier[0].libelleDate, '10 janvier');
  assert.equal(plat(v.lignesEcheancier[0].libelleMontant), '17,75 €');
});

test('vueDeLaPage : suivi, l’année est celle de la mensualisation, pas celle de la première échéance (adhésion fin décembre)', () => {
  const m = { ...suivi(['prevue']), annee: 2026 };
  m.echeances[0].date = '2027-01-10';
  assert.equal(vueDeLaPage({ etat: 'active', mensualisation: m }).annee, 2026);
  // Ancienne réponse de l'edge, sans l'année : repli sur la première échéance, sans erreur.
  const ancienne = suivi(['prevue']);
  assert.equal(vueDeLaPage({ etat: 'active', mensualisation: ancienne }).annee, 2027);
  assert.equal(vueDeLaPage({ etat: 'active', mensualisation: { ...ancienne, annee: 'x' } }).annee, 2027);
});

test('vueDeLaPage : résiliée et fermé → message, sans ligne ni bouton', () => {
  for (const etat of ['resiliee', 'ferme']) {
    assert.deepEqual(vueDeLaPage({ etat, code_fermeture: 'offre_fermee' }), { ecran: 'message', lignesEcheancier: [], boutonOuvert: false });
  }
});

test('vueDeLaPage : réponse absente ou état inconnu → message, rien d’ouvert', () => {
  assert.equal(vueDeLaPage(null).ecran, 'message');
  assert.equal(vueDeLaPage({ etat: 'autre' }).ecran, 'message');
  assert.equal(vueDeLaPage({ etat: 'autre' }).boutonOuvert, false);
  assert.equal(vueDeLaPage({ etat: 'offre' }).ecran, 'message');
  assert.equal(vueDeLaPage({ etat: 'active' }).ecran, 'message');
});

// ── Présentation de l'offre et du suivi ──

test('phraseMontant : douze échéances', () => {
  const e = [{ montant_centimes: 1587 }, ...Array(11).fill({ montant_centimes: 1583 })];
  const p = phraseMontant({ totalCentimes: 19000, echeances: e });
  assert.deepEqual({ titre: plat(p.titre), sousTitre: plat(p.sousTitre) },
    { titre: '15,83 € par mois', sousTitre: '190,00 € par an · 12 prélèvements · sans frais' });
});
test('phraseMontant : une seule échéance, pas de « par mois » ni de pluriel', () => {
  const p = phraseMontant({ totalCentimes: 1200, echeances: [{ montant_centimes: 1200 }] });
  assert.deepEqual({ titre: plat(p.titre), sousTitre: plat(p.sousTitre) },
    { titre: '12,00 €', sousTitre: 'en 1 prélèvement · sans frais' });
});
test('resumeMontants : la première diffère', () => {
  const r = resumeMontants([{ montant_centimes: 1587 }, { montant_centimes: 1583 }]);
  assert.equal(r.premiereDiffere, true); assert.equal(r.courantCentimes, 1583);
  assert.equal(r.nombre, 2); assert.equal(r.premiereCentimes, 1587);
  const seule = resumeMontants([{ montant_centimes: 1200 }]);
  assert.equal(seule.courantCentimes, 1200); assert.equal(seule.premiereDiffere, false);
});
test('libelleMois : 1 à 12, sinon null', () => {
  assert.equal(libelleMois(1), 'janvier'); assert.equal(libelleMois(8), 'août'); assert.equal(libelleMois(12), 'décembre');
  assert.equal(libelleMois(0), null); assert.equal(libelleMois(13), null); assert.equal(libelleMois(null), null);
});
test('reglagesMensualisation : prestations de départ si jamais enregistrées, sinon celles de l’entreprise, même vides', () => {
  assert.deepEqual(reglagesMensualisation({}).prestations, PRESTATIONS_DEFAUT);
  assert.deepEqual(reglagesMensualisation({ mensualisation: { prestations: [' A ', '', 3] } }).prestations, ['A']);
  assert.deepEqual(reglagesMensualisation({ mensualisation: {} }).prestations, PRESTATIONS_DEFAUT);
  assert.deepEqual(reglagesMensualisation({ mensualisation: { prestations: [] } }).prestations, []);
  assert.deepEqual(reglagesMensualisation({ mensualisation: { prestations: ['', '  '] } }).prestations, []);
  const longues = reglagesMensualisation({ mensualisation: { prestations: Array(12).fill('x'.repeat(130)) } }).prestations;
  assert.equal(longues.length, 10); assert.equal(longues[0].length, 120);
});
test('validerReglagesMensualisation : prestations bornées', () => {
  const bon = { jour_prelevement: 10, annee: 2027, delai_premier_prelevement_jours: 5, montant_annuel_minimum: 0, date_limite_adhesion: '2027-11-30', texte_engagement: 'x' };
  assert.equal(validerReglagesMensualisation({ ...bon, prestations: ['A', 'B'] }).ok, true);
  assert.equal(validerReglagesMensualisation({ ...bon, prestations: Array(11).fill('A') }).ok, false);
  assert.equal(validerReglagesMensualisation({ ...bon, prestations: ['x'.repeat(121)] }).ok, false);
  assert.ok(validerReglagesMensualisation({ ...bon, prestations: 'A' }).erreurs.prestations);
});
test('vueDeLaPage : contrat sans équipement ni mois', () => {
  const v = vueDeLaPage({ etat: 'offre', contrat: { numero: 'CTR-00930', equipements: [], mois_visite: null, montant_annuel_centimes: 1200 },
    prestations: PRESTATIONS_DEFAUT, offre: { annee: 2026, montant_annuel_centimes: 1200, estimee: true, echeances: [{ rang: 1, date: '2026-12-14', montant_centimes: 1200 }] } });
  assert.deepEqual(v.lignesContrat.map((l) => l.libelle), ['Contrat', 'Montant annuel']);
  assert.deepEqual(v.prestations, PRESTATIONS_DEFAUT);
  assert.equal(plat(v.montant.titre), '12,00 €');
  assert.equal(v.contratTelechargeable, false);
});
test('vueDeLaPage : suivi, étapes et téléchargement', () => {
  const v = vueDeLaPage({ etat: 'active', contrat: { numero: 'CTR-1', equipements: ['Poêle à granulés'], mois_visite: 10, montant_annuel_centimes: 19000 },
    mensualisation: { montant_annuel_centimes: 19000, jour_prelevement: 10, echeances: [
      { rang: 1, date: '2027-01-12', montant_centimes: 1587, etat: 'prevue' }, { rang: 2, date: '2027-02-10', montant_centimes: 1583, etat: 'prevue' }] } });
  assert.equal(v.contratTelechargeable, true);
  assert.deepEqual(v.lignesContrat.map((l) => l.libelle), ['Contrat', 'Équipements', 'Visite annuelle', 'Montant annuel']);
  assert.equal(v.etapes[0], 'Vous recevez un e-mail avec votre contrat de mensualisation.');
  assert.equal(v.etapes[1], 'Premier prélèvement le 12 janvier, puis le 10 de chaque mois.');
  assert.equal(v.etapes[2], 'Nous vous contactons pour fixer la date de votre visite d’octobre.');
  assert.equal(plat(v.montant.titre), '15,83 € par mois');
});
test('vueDeLaPage : suivi à une échéance, élisions, mois absent, états de téléchargement', () => {
  const base = (mois, etat = 'active') => vueDeLaPage({ etat, contrat: { numero: 'C', equipements: [], mois_visite: mois },
    mensualisation: { montant_annuel_centimes: 1200, jour_prelevement: 10, echeances: [{ rang: 1, date: '2027-01-12', montant_centimes: 1200, etat: 'prevue' }] } });
  assert.equal(base(null).etapes[1], 'Prélèvement le 12 janvier.');
  assert.equal(base(null).etapes[2], 'Nous vous contactons pour fixer la date de votre visite.');
  assert.equal(base(8).etapes[2], 'Nous vous contactons pour fixer la date de votre visite d’août.');
  assert.equal(base(4).etapes[2], 'Nous vous contactons pour fixer la date de votre visite d’avril.');
  assert.equal(base(3).etapes[2], 'Nous vous contactons pour fixer la date de votre visite de mars.');
  assert.deepEqual(['active', 'en_defaut', 'terminee'].map((e) => base(3, e).contratTelechargeable), [true, true, true]);
});

test('vueDeLaPage : suivi, « Montant annuel » = montant convenu de la mensualisation, pas celui du contrat', () => {
  const v = vueDeLaPage({ etat: 'active', contrat: { numero: 'CTR-1', equipements: [], montant_annuel_centimes: 25000 },
    mensualisation: { montant_annuel_centimes: 19000, jour_prelevement: 10, echeances: [
      { rang: 1, date: '2027-01-12', montant_centimes: 19000, etat: 'prevue' }] } });
  assert.equal(plat(v.lignesContrat.find((l) => l.libelle === 'Montant annuel').valeur), '190,00 €');
  // Sur l'offre, le montant reste celui du contrat (c'est lui qui est proposé).
  const o = vueDeLaPage({ etat: 'offre', contrat: { numero: 'CTR-1', montant_annuel_centimes: 25000 }, offre: offre() });
  assert.equal(plat(o.lignesContrat.find((l) => l.libelle === 'Montant annuel').valeur), '250,00 €');
});

const douze = (premiere = '2027-01-12') => [
  { rang: 1, date: premiere, montant_centimes: 1587 },
  ...Array.from({ length: 11 }, (_, i) => ({ rang: i + 2, date: `2027-${String(i + 2).padStart(2, '0')}-10`, montant_centimes: 1583 })),
];

test('resumeEcheancier : deux lignes au-delà de 3 échéances, « Vers le » si la première est estimée', () => {
  const r = resumeEcheancier(douze(), { estimee: true });
  assert.deepEqual(r.map((l) => ({ libelle: l.libelle, valeur: plat(l.valeur) })), [
    { libelle: 'Vers le 12 janvier', valeur: '15,87 €' },
    { libelle: 'Le 10 de chaque mois, de février à décembre', valeur: '15,83 €' },
  ]);
  assert.equal(resumeEcheancier(douze())[0].libelle, 'Le 12 janvier');
  // Élision, 1er du mois.
  const avril = [{ rang: 1, date: '2027-03-20', montant_centimes: 500 },
    ...[4, 5, 6].map((m, i) => ({ rang: i + 2, date: `2027-0${m}-01`, montant_centimes: 500 }))];
  assert.equal(resumeEcheancier(avril)[1].libelle, 'Le 1er de chaque mois, d’avril à juin');
});

test('resumeEcheancier : rien à résumer (3 échéances ou moins, jours, mois ou montants irréguliers) → null', () => {
  assert.equal(resumeEcheancier(douze().slice(0, 3)), null);
  assert.equal(resumeEcheancier([{ rang: 1, date: '2027-12-14', montant_centimes: 1200 }]), null);
  assert.equal(resumeEcheancier([]), null);
  assert.equal(resumeEcheancier(undefined), null);
  // Deuxième échéance repoussée au lendemain de la première : le jour n'est plus le même partout.
  const decalee = douze('2027-02-10').map((e) => (e.rang === 2 ? { ...e, date: '2027-02-11' } : e));
  assert.equal(resumeEcheancier(decalee), null);
  const trou = douze().filter((e) => e.rang !== 5);
  assert.equal(resumeEcheancier(trou), null);
  const montants = douze().map((e) => (e.rang === 7 ? { ...e, montant_centimes: 1600 } : e));
  assert.equal(resumeEcheancier(montants), null);
});

test('vueDeLaPage : titre, année, résumé de l’échéancier et dépliage', () => {
  const o = vueDeLaPage({ etat: 'offre', offre: offre() });
  assert.equal(o.titre, 'Votre entretien 2027, réglé en plusieurs fois');
  assert.equal(o.annee, 2027);
  assert.equal(o.resumeEcheancier[0].libelle, 'Vers le 22 janvier');
  assert.equal(o.echeancierDeplie, false);
  const une = vueDeLaPage({ etat: 'offre', offre: offre({ annee: 2026, echeances: [{ rang: 1, date: '2026-12-14', montant_centimes: 1200 }] }) });
  assert.equal(une.titre, 'Votre entretien 2026, réglé par prélèvement');
  assert.equal(une.resumeEcheancier, null);
  const avant = vueDeLaPage({ etat: 'active', mensualisation: suivi(Array(12).fill('prevue')) });
  assert.equal(avant.annee, 2027);
  assert.equal(avant.resumeEcheancier[0].libelle, 'Le 10 janvier');
  assert.equal(avant.echeancierDeplie, false);
  // Dès qu'une échéance a bougé (prélevée, en échec…), la liste complète se montre dépliée.
  const apres = vueDeLaPage({ etat: 'active', mensualisation: suivi(['versee', ...Array(11).fill('prevue')]) });
  assert.equal(apres.echeancierDeplie, true);
  assert.equal(vueDeLaPage({ etat: 'active', mensualisation: suivi(['soumise', 'prevue', 'prevue', 'prevue']) }).echeancierDeplie, false);
});

test('phraseAccord : pluriel pour plusieurs échéances, singulier pour une seule', () => {
  assert.equal(phraseAccord(2027, 12), 'J’accepte de régler mon entretien 2027 par prélèvements, selon l’échéancier ci-dessus.');
  assert.equal(phraseAccord(2026, 1), 'J’accepte de régler mon entretien 2026 par prélèvement, selon l’échéance ci-dessus.');
});

test('urlParcoursSure : https et stripe.com (ou sous-domaine) seulement', () => {
  assert.equal(urlParcoursSure('https://checkout.stripe.com/c/pay/cs_test_1'), true);
  assert.equal(urlParcoursSure('https://stripe.com/x'), true);
  assert.equal(urlParcoursSure('http://checkout.stripe.com/c/pay/cs_test_1'), false);
  assert.equal(urlParcoursSure('https://checkout.stripe.com.exemple.fr/x'), false);
  assert.equal(urlParcoursSure('https://fauxstripe.com/x'), false);
  assert.equal(urlParcoursSure(`https://pay.${ANCIEN}.com/flow/x`), false);
  assert.equal(urlParcoursSure(null), false);
  for (const ko of ['javascript:alert(1)', 'https://evil.tld/?https://checkout.stripe.com', 'https://checkout.stripe.com@evil.tld/x',
    '/c/pay/x', '', undefined, 42, {}]) {
    assert.equal(urlParcoursSure(ko), false, String(ko));
  }
});

// ── Connexion Stripe (réglages du bureau) ──
// Textes affichés tels quels à l'écran : apostrophes typographiques (’).

test('cleRestreinteAdmise : rk_ du bon mode seulement', () => {
  assert.deepEqual(cleRestreinteAdmise('rk_test_abcdefghij1234', 'test'), { ok: true });
  assert.deepEqual(cleRestreinteAdmise('rk_live_abcdefghij1234', 'live'), { ok: true });
  assert.equal(cleRestreinteAdmise('rk_test_abcdefghij1234', 'live').ok, false);
  assert.equal(cleRestreinteAdmise('rk_live_abcdefghij1234', 'test').ok, false);
  assert.match(cleRestreinteAdmise('sk_live_abcdefghij1234', 'live').message, /jamais la clé secrète/);
  assert.equal(cleRestreinteAdmise('pk_test_abcdefghij1234', 'test').ok, false);
  assert.equal(cleRestreinteAdmise('', 'test').ok, false);
  assert.equal(cleRestreinteAdmise(' rk_test_abcdefghij1234', 'test').ok, false);
});

test('cleRestreinteAdmise : chaque refus a son message', () => {
  assert.equal(cleRestreinteAdmise('sk_test_abcdefghij1234', 'test').message, 'Collez une clé restreinte (rk_…), jamais la clé secrète du compte.');
  assert.equal(cleRestreinteAdmise('rk_test_abcdefghij1234', 'live').message,
    'Cette clé est une clé d’essai : choisissez le mode Essai ou collez la clé du compte réel.');
  assert.equal(cleRestreinteAdmise('rk_live_abcdefghij1234', 'test').message,
    'Cette clé est une clé du compte réel : choisissez le mode Réel ou collez la clé d’essai.');
  for (const ko of ['pk_test_abcdefghij1234', 'rk_test_court', 'rk_test_abc-defghij1234', undefined, null, 42]) {
    assert.equal(cleRestreinteAdmise(ko, 'test').message,
      'Cette valeur n’est pas une clé restreinte Stripe (elle commence par rk_test_ ou rk_live_).', String(ko));
  }
});

test('modeDeLaCle : le mode se déduit du préfixe d’une clé restreinte valide', () => {
  assert.equal(modeDeLaCle('rk_test_abcdefghij1234'), 'test');
  assert.equal(modeDeLaCle('rk_live_abcdefghij1234'), 'live');
  for (const ko of ['sk_live_abcdefghij1234', 'rk_live_court', ' rk_test_abcdefghij1234', '', undefined, null]) {
    assert.equal(modeDeLaCle(ko), null, String(ko));
  }
});

test('secretWebhookAdmis', () => {
  assert.deepEqual(secretWebhookAdmis('whsec_abcdefghij1234'), { ok: true });
  assert.equal(secretWebhookAdmis('rk_test_abcdefghij1234').ok, false);
  assert.equal(secretWebhookAdmis('whsec_court').message, 'Le secret du webhook commence par whsec_.');
  assert.equal(secretWebhookAdmis(undefined).ok, false);
});

test('validerConnexionStripe', () => {
  const pret = {
    mode: 'test', payment_method_configuration: 'pmc_1AbC', enabled: true, secretsPresents: true, secrets_mode: 'test', webhook_secret_mode: 'test',
  };
  assert.equal(validerConnexionStripe(pret).ok, true);
  assert.equal(validerConnexionStripe({ mode: 'test', payment_method_configuration: '', enabled: false, secretsPresents: false }).ok, true);
  assert.ok(validerConnexionStripe({ ...pret, payment_method_configuration: '' }).erreurs.payment_method_configuration);
  assert.ok(validerConnexionStripe({ mode: 'test', payment_method_configuration: 'card', enabled: false, secretsPresents: true }).erreurs.payment_method_configuration);
  assert.ok(validerConnexionStripe({ ...pret, payment_method_configuration: 'pmc_1', secretsPresents: false }).erreurs.enabled);
  assert.ok(validerConnexionStripe({ mode: 'sandbox', payment_method_configuration: 'pmc_1', enabled: false, secretsPresents: true }).erreurs.mode);
  const r = validerConnexionStripe({ mode: 'live', payment_method_configuration: 'pmc_1', enabled: true, secretsPresents: false });
  assert.equal(r.erreurs.enabled, 'Enregistrez d’abord la clé restreinte et le secret du webhook.');
  assert.equal(validerConnexionStripe({ mode: 'test', payment_method_configuration: 'card', enabled: false }).erreurs.payment_method_configuration,
    'L’identifiant de la configuration commence par pmc_.');
});

test('validerConnexionStripe : activation refusée tant que les clés enregistrées ne sont pas du mode choisi', () => {
  const base = { payment_method_configuration: 'pmc_1AbC', enabled: true, secretsPresents: true, adhesionsEssai: 0 };
  assert.equal(validerConnexionStripe({ ...base, mode: 'live', secrets_mode: 'test' }).erreurs.enabled,
    'Les clés enregistrées sont celles du mode essai : enregistrez les clés du mode choisi.');
  assert.equal(validerConnexionStripe({ ...base, mode: 'test', secrets_mode: 'live' }).erreurs.enabled,
    'Les clés enregistrées sont celles du mode réel : enregistrez les clés du mode choisi.');
  assert.equal(validerConnexionStripe({ ...base, mode: 'live', secrets_mode: 'live', webhook_secret_mode: 'live' }).ok, true);
  // Mode des clés inconnu (champ absent) : refusé aussi.
  assert.equal(validerConnexionStripe({ ...base, mode: 'test' }).erreurs.enabled,
    'Le mode des clés enregistrées est inconnu : enregistrez à nouveau la clé restreinte du mode choisi.');
  // Couper reste toujours possible.
  assert.equal(validerConnexionStripe({ ...base, enabled: false, mode: 'live', secrets_mode: 'test' }).ok, true);
});

test('validerConnexionStripe (I4) : clé, secret du webhook et mode doivent concorder ; configuration exigée', () => {
  const base = {
    mode: 'live', payment_method_configuration: 'pmc_1AbC', enabled: true, secretsPresents: true, secrets_mode: 'live',
    webhook_secret_mode: 'live', adhesionsEssai: 0,
  };
  assert.equal(validerConnexionStripe(base).ok, true);
  // Secret du webhook enregistré en essai, clé et mode réels : refusé.
  assert.equal(validerConnexionStripe({ ...base, webhook_secret_mode: 'test' }).erreurs.enabled,
    'Le secret du webhook enregistré est celui du mode essai : enregistrez le secret du webhook du mode choisi.');
  // Mode du secret inconnu (enregistré avant cette règle) : refusé aussi.
  assert.equal(validerConnexionStripe({ ...base, webhook_secret_mode: undefined }).erreurs.enabled,
    'Le mode du secret du webhook est inconnu : enregistrez à nouveau le secret du webhook du mode choisi.');
  // La clé passe avant le secret : un seul message à la fois.
  assert.equal(validerConnexionStripe({ ...base, secrets_mode: 'test', webhook_secret_mode: 'test' }).erreurs.enabled,
    'Les clés enregistrées sont celles du mode essai : enregistrez les clés du mode choisi.');
  // Configuration de moyens de paiement vide : jamais d'activation.
  assert.ok(validerConnexionStripe({ ...base, payment_method_configuration: '' }).erreurs.payment_method_configuration);
  assert.equal(validerConnexionStripe({ ...base, payment_method_configuration: '' }).ok, false);
  // Couper reste toujours possible, quels que soient les modes.
  assert.equal(validerConnexionStripe({ ...base, enabled: false, webhook_secret_mode: 'test', secrets_mode: 'test' }).ok, true);
});

test('validerConnexionStripe (I8) : pas de mode réel activé tant que des adhésions d’essai sont en cours', () => {
  const base = {
    mode: 'live', payment_method_configuration: 'pmc_1AbC', enabled: true, secretsPresents: true, secrets_mode: 'live',
    webhook_secret_mode: 'live',
  };
  assert.equal(MESSAGE_ADHESIONS_ESSAI, 'Des adhésions d’essai existent encore : retirez-les avant de passer en mode réel.');
  assert.equal(validerConnexionStripe({ ...base, adhesionsEssai: 2 }).erreurs.enabled, MESSAGE_ADHESIONS_ESSAI);
  assert.equal(validerConnexionStripe({ ...base, adhesionsEssai: 0 }).ok, true);
  // Compte inconnu (en chargement ou illisible) : dans le doute, refusé.
  for (const n of [null, undefined, NaN, -1]) {
    assert.equal(validerConnexionStripe({ ...base, adhesionsEssai: n }).erreurs.enabled,
      'Adhésions d’essai non vérifiées : réessayez dans un instant.', String(n));
  }
  // Mode essai, ou coupé : le compte n'entre pas en jeu.
  const essai = { ...base, mode: 'test', secrets_mode: 'test', webhook_secret_mode: 'test' };
  assert.equal(validerConnexionStripe({ ...essai, adhesionsEssai: 3 }).ok, true);
  assert.equal(validerConnexionStripe({ ...base, enabled: false, adhesionsEssai: 3 }).ok, true);
});

test('changerModeStripe (I4) : changer de mode coupe les prélèvements et efface la configuration', () => {
  const f = { stripe_mode: 'test', stripe_enabled: true, stripe_pmc: 'pmc_essai', enabled: true };
  assert.deepEqual(changerModeStripe(f, 'live'), { stripe_mode: 'live', stripe_enabled: false, stripe_pmc: '', enabled: true });
  assert.equal(changerModeStripe(f, 'test'), f);
});

test('libelleNombrePrelevements : « 12 prélèvements » / « 1 prélèvement »', () => {
  assert.equal(libelleNombrePrelevements(12), '12 prélèvements');
  assert.equal(libelleNombrePrelevements(2), '2 prélèvements');
  assert.equal(libelleNombrePrelevements(1), '1 prélèvement');
});

test('contrat_indisponible : message du brief, refus 409 côté edge', () => {
  assert.equal(MESSAGES_MENSUALISATION.contrat_indisponible, 'Le contrat de mensualisation n’est pas encore disponible.');
});

test('gabarit de confirmation : objet et corps du brief, placeholder déclaré, aucun point d’exclamation', () => {
  const { subject, html_body: corps } = DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL;
  assert.equal(subject, 'Votre entretien {{ANNEE}} en {{NOMBRE_PRELEVEMENTS}} : confirmation');
  for (const t of ['Votre mandat de prélèvement est signé.', '{{PHRASE_CONTRAT}}', '{{ECHEANCIER}}', '{{NOMBRE_PRELEVEMENTS}}']) {
    assert.ok(corps.includes(t), t);
  }
  assert.ok(!`${subject}${corps}`.includes('!'));
  const ordre = ['signé', '{{CONTRAT}}', '{{ECHEANCIER}}', '{{PHRASE_CONTRAT}}', '{{BRAND_NAME}}'].map((t) => corps.indexOf(t));
  assert.deepEqual([...ordre].sort((a, b) => a - b), ordre);
  const entree = EMAILS_AUTOMATIQUES.find((e) => e.gabarit === DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL);
  assert.equal(entree.exemple['{{NOMBRE_PRELEVEMENTS}}'], '12 prélèvements');
  assert.equal(entree.exemple['{{PHRASE_CONTRAT}}'], PHRASE_CONTRAT_JOINT);
});

test('corpsConfirmation : avec contrat joint, la phrase prend la place du repère', () => {
  const html = corpsConfirmation(DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL.html_body, true);
  assert.ok(html.includes(`<p>${PHRASE_CONTRAT_JOINT}</p>`));
  assert.ok(!html.includes('{{PHRASE_CONTRAT}}'));
});

test('corpsConfirmation : sans contrat joint, ni phrase ni paragraphe vide', () => {
  const html = corpsConfirmation(DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL.html_body, false);
  assert.ok(!html.includes('joint'));
  assert.ok(!html.includes('{{PHRASE_CONTRAT}}'));
  assert.ok(!/<p>\s*<\/p>/.test(html));
  assert.ok(html.includes('{{ECHEANCIER}}') && html.includes('Vous vous engagez pour l’année {{ANNEE}}'));
});

test('corpsConfirmation : repère au milieu d’un paragraphe, sans contrat ⇒ remplacé par du vide', () => {
  assert.equal(corpsConfirmation('<p>A {{PHRASE_CONTRAT}} B</p>', false), '<p>A  B</p>');
  assert.equal(corpsConfirmation('<p>A {{PHRASE_CONTRAT}} B</p>', true), `<p>A ${PHRASE_CONTRAT_JOINT} B</p>`);
});

test('corpsConfirmation : un texte enregistré avant le repère garde sa phrase avec le contrat, la perd sans', () => {
  const ancien = '<p>Bonjour</p><p>Votre contrat de mensualisation est joint à cet e-mail.</p><p>À bientôt</p>';
  assert.equal(corpsConfirmation(ancien, true), ancien);
  assert.equal(corpsConfirmation(ancien, false), '<p>Bonjour</p><p>À bientôt</p>');
  assert.equal(corpsConfirmation('<p>Texte libre</p>', false), '<p>Texte libre</p>');
});

// ── Récapitulatif hebdomadaire des incidents ──

test('motifIncident : liste fermée de huit motifs, jamais un code Stripe', () => {
  assert.equal(motifIncident({ etatEcheance: 'rejetee' }), 'Contesté par le client');
  assert.equal(motifIncident({ etatEcheance: 'echouee' }), 'Prélèvement refusé');
  assert.equal(motifIncident({ etatEcheance: 'annulee', etatMensualisation: 'resiliee' }), 'Mandat retiré');
  assert.equal(motifIncident({ etatEcheance: 'prevue', enRetard: true }), 'En retard');
  assert.equal(motifIncident({ etatEcheance: 'prevue', enRetard: false }), null);
  assert.equal(motifIncident({ etatEcheance: 'confirmee' }), null);
  assert.equal(motifIncident({ etatEcheance: 'annulee', etatMensualisation: 'active' }), null);
  assert.equal(motifIncident({}), null);
  // Mandat retiré seulement s'il reste quelque chose à payer.
  assert.equal(motifIncident({ etatEcheance: null, etatMensualisation: 'resiliee', resteDuCentimes: 15000 }), 'Mandat retiré');
  assert.equal(motifIncident({ etatEcheance: null, etatMensualisation: 'resiliee', resteDuCentimes: 0 }), null);
  // Un refus ou une contestation passe avant le mandat.
  assert.equal(motifIncident({ etatEcheance: 'echouee', etatMensualisation: 'resiliee', resteDuCentimes: 10 }), 'Prélèvement refusé');
});

test('motifIncident : les signaux de l’ancienne alerte (double, sans nouvelle, contrat clos, paiement à vérifier)', () => {
  assert.deepEqual([...MOTIFS_INCIDENT], [
    'Prélèvement refusé', 'Contesté par le client', 'Mandat retiré', 'En retard', 'Contrat clos',
    'Prélèvement en double', 'Sans nouvelle de la banque', 'Paiement à vérifier',
  ]);
  assert.deepEqual([...MOTIFS_A_VERIFIER], ['Prélèvement en double', 'Sans nouvelle de la banque', 'Paiement à vérifier']);
  assert.equal(JOURS_PAIEMENT_A_VERIFIER, 35);
  // Double : jamais aussi « En retard » ni « Contrat clos ».
  assert.equal(motifIncident({ etatEcheance: 'prevue', cause: 'paiements_multiples', enRetard: true }), 'Prélèvement en double');
  assert.equal(motifIncident({ etatEcheance: 'prevue', cause: 'paiements_multiples', contratClos: true, enRetard: true }), 'Prélèvement en double');
  assert.equal(motifIncident({ etatEcheance: 'prevue', cause: 'api_error', enRetard: true }), 'En retard');
  // Sans nouvelle : seulement une échéance soumise.
  assert.equal(motifIncident({ etatEcheance: 'soumise', sansNouvelle: true }), 'Sans nouvelle de la banque');
  assert.equal(motifIncident({ etatEcheance: 'soumise', sansNouvelle: false }), null);
  assert.equal(motifIncident({ etatEcheance: 'soumise' }), null);
  // Contrat clos : dès le premier jour, à la place de « En retard ».
  assert.equal(motifIncident({ etatEcheance: 'prevue', contratClos: true, enRetard: false }), 'Contrat clos');
  assert.equal(motifIncident({ etatEcheance: 'prevue', contratClos: true, enRetard: true }), 'Contrat clos');
  // Paiement à vérifier passe avant tout, quel que soit l’état de l’échéance.
  assert.equal(motifIncident({ etatEcheance: 'annulee', etatMensualisation: 'resiliee', paiementAVerifier: true, resteDuCentimes: 0 }), 'Paiement à vérifier');
  assert.equal(motifIncident({ etatEcheance: 'soumise', paiementAVerifier: true, sansNouvelle: true }), 'Paiement à vérifier');
  assert.equal(motifIncident({ etatEcheance: 'prevue', paiementAVerifier: false }), null);
});

test('semaineIso : semaine ISO 8601, bornes d’année comprises', () => {
  assert.equal(semaineIso('2027-03-08'), '2027-W10');
  assert.equal(semaineIso('2027-01-03'), '2026-W53'); // dimanche : encore la semaine 53 de 2026
  assert.equal(semaineIso('2027-01-04'), '2027-W01');
  assert.equal(semaineIso('2024-12-30'), '2025-W01'); // lundi rattaché à l'année suivante
  assert.equal(semaineIso('2026-12-14'), '2026-W51');
  assert.equal(semaineIso('2027-03-14'), '2027-W10');
  assert.equal(semaineIso('2027-03-15'), '2027-W11');
});

test('classerIncidents : nouveau = depuis dans les 7 derniers jours (inclus), sinon toujours ouvert', () => {
  const l = (depuis) => ({ depuis });
  const { nouveaux, ouverts } = classerIncidents(
    [l('2027-03-08'), l('2027-03-01'), l('2027-02-28'), l('2027-03-05T22:30:00Z'), l('2027-03-09')], '2027-03-08',
  );
  assert.deepEqual(nouveaux.map((x) => x.depuis), ['2027-03-08', '2027-03-01', '2027-03-05T22:30:00Z', '2027-03-09']);
  assert.deepEqual(ouverts.map((x) => x.depuis), ['2027-02-28']);
  assert.deepEqual(classerIncidents([], '2027-03-08'), { nouveaux: [], ouverts: [] });
});

test('objetRecap : accords au singulier et au pluriel', () => {
  assert.equal(objetRecap({ nouveaux: [1, 2], ouverts: [1] }), 'Mensualisation : 2 incidents cette semaine, 1 toujours ouvert');
  assert.equal(objetRecap({ nouveaux: [], ouverts: [1, 2] }), 'Mensualisation : aucun nouvel incident, 2 toujours ouverts');
  assert.equal(objetRecap({ nouveaux: [1], ouverts: [] }), 'Mensualisation : 1 incident cette semaine');
  assert.equal(objetRecap({ nouveaux: [1, 2, 3], ouverts: [] }), 'Mensualisation : 3 incidents cette semaine');
  // Troisième compte : points à vérifier, en premier, omis à zéro.
  assert.equal(objetRecap({ aVerifier: [1], nouveaux: [1, 2], ouverts: [1] }), 'Mensualisation : 1 point à vérifier, 2 incidents cette semaine, 1 toujours ouvert');
  assert.equal(objetRecap({ aVerifier: [1, 2], nouveaux: [1], ouverts: [] }), 'Mensualisation : 2 points à vérifier, 1 incident cette semaine');
  assert.equal(objetRecap({ aVerifier: [], nouveaux: [1], ouverts: [1] }), 'Mensualisation : 1 incident cette semaine, 1 toujours ouvert');
  assert.equal(objetRecap({ aVerifier: [1], nouveaux: [], ouverts: [1] }), 'Mensualisation : 1 point à vérifier, aucun nouvel incident, 1 toujours ouvert');
  assert.equal(objetRecap({ aVerifier: [1], nouveaux: [], ouverts: [] }), 'Mensualisation : 1 point à vérifier');
});

test('heureRecapOuverte : lundi 7 h à Paris, en hiver comme en été (le cron tire à 5 h et 6 h UTC)', () => {
  assert.equal(heureRecapOuverte(new Date('2027-01-11T06:00:00Z')), true); // hiver : 7 h
  assert.equal(heureRecapOuverte(new Date('2027-01-11T05:00:00Z')), false); // hiver : 6 h
  assert.equal(heureRecapOuverte(new Date('2027-07-12T05:00:00Z')), true); // été : 7 h
  assert.equal(heureRecapOuverte(new Date('2027-07-12T06:00:00Z')), false); // été : 8 h
  // Lundis qui suivent les changements d'heure de 2027 (31 octobre, 28 mars : été du 28 mars au 31 octobre)
  assert.equal(heureRecapOuverte(new Date('2027-03-29T05:00:00Z')), true); // 1er lundi d'été
  assert.equal(heureRecapOuverte(new Date('2027-03-29T06:00:00Z')), false);
  assert.equal(heureRecapOuverte(new Date('2027-10-25T05:00:00Z')), true); // dernier lundi d'été
  assert.equal(heureRecapOuverte(new Date('2027-11-01T06:00:00Z')), true); // 1er lundi d'hiver
  assert.equal(heureRecapOuverte(new Date('2027-11-01T05:00:00Z')), false);
  // Un autre jour à 7 h de Paris : rien (mardi, dimanche).
  assert.equal(heureRecapOuverte(new Date('2027-01-12T06:00:00Z')), false);
  assert.equal(heureRecapOuverte(new Date('2027-01-10T06:00:00Z')), false);
  // Lundi 7 h de Paris mais encore dimanche en UTC : impossible ici ; dimanche 23 h UTC = lundi 0 h Paris (hiver), pas 7 h.
  assert.equal(heureRecapOuverte(new Date('2027-01-10T23:00:00Z')), false);
});

test('gabarit des incidents : {{OBJET}}, {{A_VERIFIER}} en premier, {{NOUVEAUX}}, {{OUVERTS}}, aucun point d’exclamation, plus d’ancien placeholder', () => {
  const { subject, html_body: corps } = DEFAULT_MENSUALISATION_INCIDENT_EMAIL;
  assert.equal(subject, '{{OBJET}}');
  assert.equal(corps, '<p>Bonjour,</p>{{A_VERIFIER}}{{NOUVEAUX}}{{OUVERTS}}<p>Ouvrez la fiche du client dans Majord’home pour voir le détail.</p><p>{{BRAND_NAME}}</p>');
  assert.ok(!`${subject}${corps}`.includes('!'));
  assert.ok(!corps.includes('{{NOMBRE}}') && !corps.includes('{{LIGNES}}'));
});
