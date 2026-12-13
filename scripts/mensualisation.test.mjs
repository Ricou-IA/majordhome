// scripts/mensualisation.test.mjs — règles pures de la mensualisation (module pur).
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 0 et § 6)
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  transitionEcheancePermise,
  soldeDuCentimes,
  formatEcheancierTexte,
  validerReglagesMensualisation,
  vueDeLaPage,
  MESSAGE_MISE_EN_PLACE,
  urlParcoursSure,
} from '../src/lib/mensualisation.js';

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
  });
  assert.equal(reglagesMensualisation(undefined, new Date('2027-06-01T10:00:00Z')).annee, 2027);
  const m = (o) => reglagesMensualisation({ mensualisation: o }, new Date('2027-01-05T10:00:00Z'));
  assert.equal(m({ jour_prelevement: 40 }).jourPrelevement, 28);
  assert.equal(m({ jour_prelevement: 0 }).jourPrelevement, 1);
  assert.equal(m({ jour_prelevement: 'abc' }).jourPrelevement, 10);
  const plein = m({
    enabled: true, annee: 2028, jour_prelevement: 15, delai_premier_prelevement_jours: 5,
    montant_annuel_minimum: 100, texte_engagement: 'Texte', date_limite_adhesion: '2028-10-31',
  });
  assert.deepEqual(plein, {
    enabled: true, annee: 2028, jourPrelevement: 15, delaiPremierPrelevementJours: 5,
    montantAnnuelMinimumCentimes: 10000, texteEngagement: 'Texte', dateLimiteAdhesion: '2028-10-31',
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
    gocardlessActif: true,
    contrat: { status: 'active', amount: 213 },
    mensualisationVivante: false,
    entretienFactureCetteAnnee: false,
    clientEmail: 'client@example.fr',
    aujourdhui: '2027-01-15',
  };
  const code = (o) => offreOuverte({ ...ok, ...o });
  assert.deepEqual(code({}), { ok: true });
  assert.deepEqual(code({ gocardlessActif: false }), { ok: false, code: 'non_ouvert' });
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
  const tout = { gocardlessActif: false, aujourdhui: '2027-12-01', contrat: { status: 'cancelled', amount: 0 },
    entretienFactureCetteAnnee: true, clientEmail: '', mensualisationVivante: true };
  const ordre = ['non_ouvert', 'offre_fermee', 'contrat_inactif', 'montant_absent', 'deja_facture', 'email_manquant', 'deja_mensualise'];
  const etat = { ...tout };
  const levees = [
    { gocardlessActif: true }, { aujourdhui: '2027-01-15' }, { contrat: { status: 'active', amount: 0 } },
    { contrat: { status: 'active', amount: 213 } }, { entretienFactureCetteAnnee: false }, { clientEmail: 'a@b.fr' },
  ];
  ordre.forEach((attendu, i) => {
    assert.equal(code(etat).code, attendu);
    if (levees[i]) Object.assign(etat, levees[i]);
  });
  assert.equal(code(etat).code, 'deja_mensualise');
});

test('effetEvenement : chaque ligne du tableau du cahier ; inconnu → aucun', () => {
  const e = (resource_type, action) => effetEvenement({ resource_type, action });
  assert.deepEqual(e('billing_requests', 'fulfilled'), { cible: 'finaliser' });
  assert.deepEqual(e('payments', 'submitted'), { cible: 'echeance', etat: 'soumise' });
  assert.deepEqual(e('payments', 'confirmed'), { cible: 'echeance', etat: 'confirmee' });
  assert.deepEqual(e('payments', 'paid_out'), { cible: 'echeance', etat: 'versee' });
  assert.deepEqual(e('payments', 'failed'), { cible: 'echeance', etat: 'echouee' });
  assert.deepEqual(e('payments', 'charged_back'), { cible: 'echeance', etat: 'rejetee' });
  assert.deepEqual(e('payments', 'cancelled'), { cible: 'echeance', etat: 'annulee' });
  for (const action of ['cancelled', 'failed', 'expired']) {
    assert.deepEqual(e('mandates', action), { cible: 'mensualisation', etat: 'resiliee' });
  }
  assert.deepEqual(e('subscriptions', 'cancelled'), { cible: 'aucun' });
  assert.deepEqual(e('subscriptions', 'finished'), { cible: 'aucun' });
  assert.deepEqual(e('instalment_schedules', 'created'), { cible: 'rattacher' });
  assert.deepEqual(e('instalment_schedules', 'creation_failed'), { cible: 'mensualisation', etat: 'en_defaut' });
  assert.deepEqual(e('instalment_schedules', 'errored'), { cible: 'mensualisation', etat: 'en_defaut' });
  assert.deepEqual(e('instalment_schedules', 'cancelled'), { cible: 'mensualisation', etat: 'resiliee' });
  assert.deepEqual(e('payments', 'created'), { cible: 'aucun' });
  assert.deepEqual(e('refunds', 'created'), { cible: 'aucun' });
  assert.deepEqual(effetEvenement({}), { cible: 'aucun' });
  assert.deepEqual(effetEvenement(undefined), { cible: 'aucun' });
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
  // Échec tardif signalé par GoCardless après confirmation, voire après versement : jamais perdu.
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
    'nom_requis', 'accord_requis', 'offre_modifiee', 'gocardless_indisponible', 'mandat_incomplet', 'erreur_interne',
  ];
  for (const code of [...codesOffre, ...codesCalcul, ...codesEdge]) {
    const m = MESSAGES_MENSUALISATION[code];
    assert.equal(typeof m, 'string', code);
    assert.ok(m.length > 15, code);
    assert.ok(/[.!]$/.test(m), `${code} : phrase terminée`);
    assert.ok(!/majord|mayer|gocardless/i.test(m), `${code} : aucune société nommée`);
  }
  // Les codes réellement renvoyés par les règles ont un message.
  for (const r of [
    echeancier({ totalCentimes: 0, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }),
    echeancier({ totalCentimes: 5, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22' }),
    echeancier({ totalCentimes: 500, dateAdhesion: '2026-01-15', premiereDatePossible: '2026-01-22' }),
  ]) {
    assert.ok(MESSAGES_MENSUALISATION[r.code], r.code);
  }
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

test('urlParcoursSure : https et gocardless.com (ou sous-domaine) seulement', () => {
  for (const ok of ['https://pay.gocardless.com/flow/BRF123', 'https://pay-sandbox.gocardless.com/x?y=1', 'https://gocardless.com/']) {
    assert.equal(urlParcoursSure(ok), true, ok);
  }
  for (const ko of ['javascript:alert(1)', 'http://pay.gocardless.com/x', 'https://gocardless.com.evil.tld/x', 'https://evilgocardless.com/x',
    'https://evil.tld/?https://pay.gocardless.com', 'https://pay.gocardless.com@evil.tld/x', '/flow/x', '', null, undefined, 42, {}]) {
    assert.equal(urlParcoursSure(ko), false, String(ko));
  }
});
