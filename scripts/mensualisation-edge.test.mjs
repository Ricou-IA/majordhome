// node --test scripts/mensualisation-edge.test.mjs — edge `mensualisation` : règles pures et alignement des codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import {
  reponsePublique, validerAccept, etatPublic, statutDuRefus, codePublicRpc, finDuJourParis, NOM_MAX, finaliserARejouer,
} from '../supabase/functions/mensualisation/gardes.js';
import { MESSAGES_MENSUALISATION } from '../src/lib/mensualisation.js';

const DOSSIER_EDGE = new URL('../supabase/functions/mensualisation/', import.meta.url);
// Sources de l'edge seulement : les tests Deno du dossier n'en font pas partie.
const SOURCES_EDGE = readdirSync(DOSSIER_EDGE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => readFileSync(new URL(f, DOSSIER_EDGE), 'utf8'));
const FINALISER = readFileSync(new URL('../supabase/functions/_shared/mensualisationFinaliser.ts', import.meta.url), 'utf8');
const EMPREINTE = 'a'.repeat(64);
const MAINTENANT = new Date('2027-01-15T10:00:00Z');

const cles = (o) => Object.keys(o).sort();
// Nom de l'ancien prestataire, construit sans l'écrire : le balayage plus bas le cherche dans tout le code livré.
const ANCIEN = 'go' + 'cardless';
const RE_ANCIEN = new RegExp(ANCIEN, 'i');

function contexte(extra = {}) {
  return {
    annee: 2027,
    contrat: { id: 'c1', org_id: 'o1', contract_number: 'CTR-00457', status: 'active', amount: 213, client_id: 'k1' },
    client: { first_name: 'Jeanne', last_name: 'Martin', email: 'jeanne@exemple.fr', phone: '0600000000' },
    equipements: ['Poêle à granulés', 'Ramonage'],
    entretien_facture_cette_annee: false,
    mensualisation_vivante: false,
    mensualisation: null,
    settings: {
      brand_name: 'Chauffage Dupont', logo_url: 'https://x/logo.png', accent_color: '#123456', phone: '05 00 00 00 00',
      from_email: 'contact@exemple.fr', reply_to: 'r@exemple.fr', resend: { api_key: 'k' },
      stripe: { enabled: true, mode: 'test', payment_method_configuration: 'pmc_1' }, mensualisation: { enabled: true },
    },
    ...extra,
  };
}

function mensualisation(extra = {}) {
  return {
    id: 'm1', etat: 'active', annee: 2027, montant_annuel_centimes: 21300, nb_echeances: 12, jour_prelevement: 10,
    accord_nom: 'Jeanne Martin', accord_at: '2027-01-10T09:00:00Z', accord_email: 'jeanne@exemple.fr', accord_ip: '1.2.3.4',
    accord_empreinte: EMPREINTE, accord_texte: 'Engagement secret-xyz accepté', stripe_customer_id: 'cus_1', stripe_session_id: 'cs_test_1',
    stripe_session_url: 'https://checkout.stripe.com/c/pay/cs_test_1', stripe_session_expires_at: '2027-01-16T09:00:00Z',
    stripe_setup_intent_id: 'seti_1', stripe_payment_method_id: 'pm_1', stripe_mandate_id: 'mandate_1', stripe_livemode: false,
    confirmation_sent_at: null,
    echeances: [
      { rang: 1, date_prevue: '2027-01-22', montant_centimes: 1775, etat: 'confirmee', stripe_payment_intent_id: 'pi_1', dernier_evenement_at: null },
      { rang: 2, date_prevue: '2027-02-10', montant_centimes: 1775, etat: 'prevue', stripe_payment_intent_id: null, dernier_evenement_at: null },
    ],
    ...extra,
  };
}

const OFFRE = {
  annee: 2027, totalCentimes: 21300, texteEngagement: "Vous vous engagez pour l'année 2027.", empreinte: EMPREINTE,
  echeances: [{ rang: 1, date: '2027-01-22', montantCentimes: 1775 }, { rang: 2, date: '2027-02-10', montantCentimes: 1775 }],
};

// ── reponsePublique : liste fermée ─────────────────────────────────────────

test('reponsePublique (offre) : seules les clés listées, à chaque niveau', () => {
  const r = reponsePublique(contexte(), { etat: 'offre', offre: OFFRE });
  assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'offre', 'prenom', 'prestations']);
  assert.deepEqual(cles(r.marque), ['couleur', 'logo', 'nom', 'telephone']);
  assert.deepEqual(cles(r.contrat), ['equipements', 'mois_visite', 'montant_annuel_centimes', 'numero']);
  assert.deepEqual(cles(r.offre), ['annee', 'echeances', 'empreinte', 'estimee', 'montant_annuel_centimes', 'texte_engagement']);
  for (const e of r.offre.echeances) assert.deepEqual(cles(e), ['date', 'montant_centimes', 'rang']);
  assert.equal(r.offre.estimee, true);
  assert.equal(r.offre.montant_annuel_centimes, 21300);
  assert.deepEqual(r.offre.echeances[0], { rang: 1, date: '2027-01-22', montant_centimes: 1775 });
  assert.deepEqual(r.marque, { nom: 'Chauffage Dupont', logo: 'https://x/logo.png', couleur: '#123456', telephone: '05 00 00 00 00' });
  assert.equal(r.prenom, 'Jeanne');
  assert.deepEqual(r.contrat, { numero: 'CTR-00457', equipements: ['Poêle à granulés', 'Ramonage'], mois_visite: null, montant_annuel_centimes: 21300 });
  assert.equal(r.prestations.length, 5);
});

test('reponsePublique : mois de visite borné, prestations de l’entreprise', () => {
  const ctx = (mois, prestations) => {
    const c = contexte();
    c.contrat.maintenance_month = mois;
    if (prestations) c.settings.mensualisation = { enabled: true, prestations };
    return c;
  };
  assert.equal(reponsePublique(ctx(10), { etat: 'offre', offre: OFFRE }).contrat.mois_visite, 10);
  assert.equal(reponsePublique(ctx(13), { etat: 'offre', offre: OFFRE }).contrat.mois_visite, null);
  assert.equal(reponsePublique(ctx('x'), { etat: 'offre', offre: OFFRE }).contrat.mois_visite, null);
  assert.deepEqual(reponsePublique(ctx(null, ['Ramonage']), { etat: 'offre', offre: OFFRE }).prestations, ['Ramonage']);
});

test('reponsePublique (suivi) : échéances à liste fermée, aucune donnée du client ni identifiant Stripe', () => {
  const ctx = contexte({ mensualisation: mensualisation() });
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) {
    const r = reponsePublique(ctx, { etat });
    assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'mensualisation', 'prenom', 'prestations']);
    assert.deepEqual(cles(r.mensualisation), ['annee', 'echeances', 'jour_prelevement', 'montant_annuel_centimes']);
    assert.equal(r.mensualisation.annee, 2027);
    assert.equal(r.mensualisation.jour_prelevement, 10);
    for (const e of r.mensualisation.echeances) assert.deepEqual(cles(e), ['date', 'etat', 'montant_centimes', 'rang']);
    assert.deepEqual(r.mensualisation.echeances[0], { rang: 1, date: '2027-01-22', montant_centimes: 1775, etat: 'confirmee' });
    const texte = JSON.stringify(r);
    for (const interdit of ['jeanne@exemple.fr', '0600000000', 'Martin', '1.2.3.4', 'stripe_', 'cus_', 'pm_', 'mandate_', 'pi_1', 'seti_',
      'cs_test', 'accord', 'secret-xyz', 'resend', 'from_email', 'pmc_']) {
      assert.ok(!texte.includes(interdit), `la réponse contient « ${interdit} »`);
    }
  }
});

test('reponsePublique (reprise, fermé) : reprise_url seulement en attente de mandat, code_fermeture seulement fermé', () => {
  const ctx = contexte({ mensualisation: mensualisation({ etat: 'en_attente_mandat' }) });
  const url = 'https://checkout.stripe.com/c/pay/cs_test_1';
  const reprise = reponsePublique(ctx, { etat: 'en_attente_mandat', reprise_url: url, offre: OFFRE });
  assert.deepEqual(cles(reprise), ['contrat', 'etat', 'marque', 'prenom', 'prestations', 'reprise_url']);
  assert.equal(reprise.reprise_url, url);

  const ferme = reponsePublique(contexte(), { etat: 'ferme', code_fermeture: 'deja_facture', reprise_url: url, offre: OFFRE });
  assert.deepEqual(cles(ferme), ['code_fermeture', 'contrat', 'etat', 'marque', 'prenom', 'prestations']);
  assert.equal(ferme.code_fermeture, 'deja_facture');

  // Un état inconnu n'est jamais relayé tel quel.
  const inconnu = reponsePublique(contexte(), { etat: 'abandonnee' });
  assert.equal(inconnu.etat, 'ferme');
  assert.ok(MESSAGES_MENSUALISATION[inconnu.code_fermeture]);
});

test('reponsePublique : aucun identifiant Stripe, aucune IP ni adresse ne sort, quel que soit l\'état', () => {
  const ctx = contexte({ mensualisation: mensualisation() });
  for (const calcul of [
    { etat: 'offre', offre: OFFRE }, { etat: 'en_attente_mandat', reprise_url: 'https://checkout.stripe.com/c/pay/cs_test_1', offre: OFFRE },
    { etat: 'mise_en_place' }, { etat: 'active' }, { etat: 'en_defaut' }, { etat: 'terminee' }, { etat: 'resiliee' },
    { etat: 'ferme', code_fermeture: 'non_ouvert' },
  ]) {
    const sortie = reponsePublique(ctx, calcul);
    const texte = JSON.stringify(sortie);
    for (const interdit of ['stripe_', 'cus_', 'pm_', 'mandate_', 'seti_', 'pi_1', '1.2.3.4', 'jeanne@exemple.fr']) {
      assert.ok(!texte.includes(interdit), `${calcul.etat} : la réponse contient « ${interdit} »`);
    }
  }
});

test('reponsePublique : réglages et contexte vides ne cassent rien', () => {
  const r = reponsePublique({ settings: null, contrat: null, client: null, equipements: 'x' }, { etat: 'ferme', code_fermeture: 'non_ouvert' });
  assert.deepEqual(r.marque, { nom: null, logo: null, couleur: null, telephone: null });
  assert.equal(r.prenom, null);
  assert.deepEqual(r.contrat, { numero: null, equipements: [], mois_visite: null, montant_annuel_centimes: 0 });
});

// ── validerAccept ──────────────────────────────────────────────────────────

test('validerAccept : chaque refus', () => {
  const bon = { nom: '  Jeanne Martin ', accord: true, empreinte: EMPREINTE };
  assert.deepEqual(validerAccept(bon), { ok: true, valeur: { nom: 'Jeanne Martin', empreinte: EMPREINTE } });
  assert.deepEqual(validerAccept({ ...bon, nom: '   ' }), { ok: false, code: 'nom_requis' });
  assert.deepEqual(validerAccept({ ...bon, nom: undefined }), { ok: false, code: 'nom_requis' });
  assert.deepEqual(validerAccept({ ...bon, nom: 42 }), { ok: false, code: 'nom_requis' });
  assert.deepEqual(validerAccept({ ...bon, nom: 'x'.repeat(NOM_MAX + 1) }), { ok: false, code: 'nom_requis' });
  assert.equal(validerAccept({ ...bon, nom: ` ${'x'.repeat(NOM_MAX)} ` }).ok, true);
  assert.deepEqual(validerAccept({ ...bon, accord: 'true' }), { ok: false, code: 'accord_requis' });
  assert.deepEqual(validerAccept({ ...bon, accord: 1 }), { ok: false, code: 'accord_requis' });
  assert.deepEqual(validerAccept({ ...bon, accord: undefined }), { ok: false, code: 'accord_requis' });
  assert.deepEqual(validerAccept({ ...bon, empreinte: 'A'.repeat(64) }), { ok: false, code: 'offre_modifiee' });
  assert.deepEqual(validerAccept({ ...bon, empreinte: undefined }), { ok: false, code: 'offre_modifiee' });
  assert.deepEqual(validerAccept(null), { ok: false, code: 'nom_requis' });
});

// ── etatPublic ─────────────────────────────────────────────────────────────

test('etatPublic : absence et abandonnée ⇒ offre', () => {
  assert.deepEqual(etatPublic(contexte(), MAINTENANT), { etat: 'offre' });
  assert.deepEqual(etatPublic(contexte({ mensualisation: mensualisation({ etat: 'abandonnee' }) }), MAINTENANT), { etat: 'offre' });
  assert.deepEqual(etatPublic(null, MAINTENANT), { etat: 'offre' });
});

test('etatPublic : en attente de mandat, session valable ⇒ reprise ; expirée, absente ou douteuse ⇒ offre', () => {
  const m = mensualisation({
    etat: 'en_attente_mandat', stripe_setup_intent_id: null, stripe_payment_method_id: null, stripe_mandate_id: null, echeances: [],
  });
  assert.deepEqual(etatPublic(contexte({ mensualisation: m }), MAINTENANT),
    { etat: 'en_attente_mandat', reprise_url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  const expiree = { ...m, stripe_session_expires_at: '2027-01-15T09:59:59Z' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: expiree }), MAINTENANT), { etat: 'offre' });
  const sansSession = { ...m, stripe_session_id: null, stripe_session_url: null, stripe_session_expires_at: null };
  assert.deepEqual(etatPublic(contexte({ mensualisation: sansSession }), MAINTENANT), { etat: 'offre' });
  const douteuse = { ...m, stripe_session_url: 'https://checkout.stripe.com.exemple.fr/x' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: douteuse }), MAINTENANT), { etat: 'offre' });
  const sansDate = { ...m, stripe_session_expires_at: 'n/a' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: sansDate }), MAINTENANT), { etat: 'offre' });
});

test('etatPublic : en attente de mandat avec SetupIntent noté ⇒ mise_en_place (prime sur la session)', () => {
  const m = mensualisation({ etat: 'en_attente_mandat', stripe_setup_intent_id: 'seti_1', stripe_mandate_id: null, echeances: [] });
  assert.deepEqual(etatPublic(contexte({ mensualisation: m }), MAINTENANT), { etat: 'mise_en_place' });
  // Session expirée : toujours mise_en_place, jamais une nouvelle offre (le mandat est en cours de validation).
  const expiree = { ...m, stripe_session_expires_at: '2027-01-01T00:00:00Z' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: expiree }), MAINTENANT), { etat: 'mise_en_place' });
  for (const vide of [null, undefined, '', '   ']) {
    const sans = { ...m, stripe_setup_intent_id: vide };
    assert.deepEqual(etatPublic(contexte({ mensualisation: sans }), MAINTENANT),
      { etat: 'en_attente_mandat', reprise_url: 'https://checkout.stripe.com/c/pay/cs_test_1' }, String(vide));
  }
});

test('etatPublic : active, en défaut, terminée, résiliée ⇒ l\'état (plus d\'échéancier externe à attendre)', () => {
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) {
    assert.deepEqual(etatPublic(contexte({ mensualisation: mensualisation({ etat }) }), MAINTENANT), { etat });
  }
  // Active sans rien d'autre (aucun identifiant Stripe lu) : active.
  assert.deepEqual(etatPublic(contexte({ mensualisation: { id: 'm1', etat: 'active' } }), MAINTENANT), { etat: 'active' });
});

test('reponsePublique (mise_en_place) : ni échéancier ni montant présentés comme programmés', () => {
  const ctx = contexte({ mensualisation: mensualisation({ etat: 'en_attente_mandat', stripe_mandate_id: null }) });
  const r = reponsePublique(ctx, { etat: 'mise_en_place' });
  assert.equal(r.etat, 'mise_en_place');
  assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'prenom', 'prestations']);
  // Sans mensualisation lue : fermé, comme les autres états de suivi.
  assert.equal(reponsePublique(contexte(), { etat: 'mise_en_place' }).etat, 'ferme');
});

// ── Codes, statuts, expiration ─────────────────────────────────────────────

test('codes des RPC : internes masqués, ceux du client relayés', () => {
  for (const c of ['parametres_invalides', 'contrat_inconnu', 'mensualisation_inconnue', 'etat_invalide', 'deja_liee', 'setup_intent_deja_pose',
    'client_different', 'echeancier_incoherent', undefined, 'autre']) {
    assert.equal(codePublicRpc(c), 'erreur_interne');
  }
  for (const c of ['nom_requis', 'deja_mensualise', 'contrat_inactif', 'offre_modifiee']) assert.equal(codePublicRpc(c), c);
  // Résiliée la même année (F1) : le client lit le message existant « déjà mensualisé ».
  assert.equal(codePublicRpc('deja_resiliee'), 'deja_mensualise');
});

test('statut HTTP d\'un refus', () => {
  assert.equal(statutDuRefus('offre_modifiee'), 409);
  assert.equal(statutDuRefus('deja_mensualise'), 409);
  assert.equal(statutDuRefus('mandat_incomplet'), 409);
  assert.equal(statutDuRefus('stripe_indisponible'), 502);
  // Codes de l'ancien prestataire retirés : plus de statut dédié.
  assert.equal(statutDuRefus(`${ANCIEN}_indisponible`), 400);
  assert.equal(statutDuRefus('echeancier_refuse'), 400);
  assert.equal(statutDuRefus('too_many_requests'), 429);
  assert.equal(statutDuRefus('erreur_interne'), 500);
  assert.equal(statutDuRefus('secret_non_configure'), 500);
  assert.equal(statutDuRefus('nom_requis'), 400);
  assert.equal(statutDuRefus('non_ouvert'), 400);
});

test('fin du jour de Paris : 23:59:59 heure de Paris, été comme hiver', () => {
  assert.equal(finDuJourParis('2027-11-30'), Date.parse('2027-11-30T22:59:59Z') / 1000);
  assert.equal(finDuJourParis('2027-07-14'), Date.parse('2027-07-14T21:59:59Z') / 1000);
  assert.equal(finDuJourParis('pas une date'), null);
});

test('chaque code de refus de l\'edge et de finaliser a son message', () => {
  const codes = new Set();
  for (const source of [...SOURCES_EDGE, FINALISER]) {
    for (const m of source.matchAll(/refuser\(req, "([a-z_]+)"/g)) codes.add(m[1]);
    for (const m of source.matchAll(/code: "([a-z_]+)"/g)) codes.add(m[1]);
    for (const m of source.matchAll(/echec\([^,()]+, "([a-z_]+)"\)/g)) codes.add(m[1]);
  }
  assert.ok(codes.size >= 8, `trop peu de codes lus (${codes.size}) : l'expression ne lit plus l'edge`);
  for (const code of codes) assert.ok(MESSAGES_MENSUALISATION[code], `code « ${code} » sans message dans MESSAGES_MENSUALISATION`);
});

test('l\'edge ne prend jamais le montant, l\'organisation ni l\'adresse dans la requête', () => {
  const source = SOURCES_EDGE.join('\n');
  assert.ok(!/body\.(montant|amount|total|org_id_client|email|echeances|annee)/.test(source));
  assert.ok(!source.includes('select("*")') && !source.includes("select('*')"));
  assert.ok(source.includes('reponsePublique('));
  assert.ok(source.includes('urlParcoursSure('));
  // Les clés d'idempotence dérivent de la ligne de mensualisation, rien d'autre.
  assert.ok(source.includes('`mens-client-${'), 'clé mens-client-<id>');
  assert.ok(source.includes('`mens-session-${'), 'clé mens-session-<id>');
  assert.ok(!source.includes('`br-${') && !source.includes('`flow-${'), 'clés de l\'ancien prestataire retirées');
  assert.ok(!FINALISER.includes('`is-${'), 'clé is-<id> retirée');
  // Aucun reste du client de l'ancien prestataire dans l'edge ni le finaliser.
  assert.ok(!RE_ANCIEN.test(source), 'ancien prestataire dans le code de l\'edge');
  assert.ok(!RE_ANCIEN.test(FINALISER), 'ancien prestataire dans le finaliser');
});

test('le lien du bureau est refusé pour une mensualisation de l\'année résiliée, comme l\'accord', () => {
  const source = SOURCES_EDGE.join('\n');
  const deja = source.match(/const DEJA_MENSUALISE = \[([^\]]*)\]/);
  assert.ok(deja, 'DEJA_MENSUALISE introuvable');
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) assert.ok(deja[1].includes(`"${etat}"`), etat);
});

test('l\'edge s\'appuie sur Stripe : réglage stripe.enabled, adresses de retour, aucune adresse non sûre suivie', () => {
  const source = SOURCES_EDGE.join('\n');
  assert.ok(source.includes('(s.stripe as Json)?.enabled === true'), 'sign : organisation avec settings.stripe.enabled');
  assert.ok(source.includes('stripeActif: settings.stripe?.enabled === true'), 'offre ouverte selon settings.stripe.enabled');
  assert.ok(!source.includes(`${ANCIEN}Actif`));
  assert.ok(source.includes('successUrl: `${page}?retour=1`') && source.includes('cancelUrl: page'), 'adresses de retour');
  assert.ok(source.includes('`mens-session-${id}-b`'), 'seconde tentative de session, une seule');
  assert.ok(source.includes('mandat_url'), 'accept rend mandat_url');
  assert.ok(!source.includes('authorisation_url'));
  assert.ok(source.includes('refuser(req, "stripe_indisponible")'));
});

test('finaliserARejouer : session liée à une ligne en attente, ou ligne active sans confirmation (I1, I2)', () => {
  const avec = (extra) => contexte({ mensualisation: mensualisation(extra) });
  // En attente avec une session liée (ouverte, expirée ou signée) : finaliser est rejoué.
  assert.equal(finaliserARejouer(avec({ etat: 'en_attente_mandat', stripe_setup_intent_id: null })), true);
  assert.equal(finaliserARejouer(avec({ etat: 'en_attente_mandat', stripe_session_expires_at: '2020-01-01T00:00:00Z' })), true);
  assert.equal(finaliserARejouer(avec({ etat: 'en_attente_mandat', stripe_setup_intent_id: 'seti_1' })), true);
  // En attente sans session liée : rien à demander à Stripe.
  assert.equal(finaliserARejouer(avec({ etat: 'en_attente_mandat', stripe_session_id: null })), false);
  assert.equal(finaliserARejouer(avec({ etat: 'en_attente_mandat', stripe_session_id: '  ' })), false);
  // Active ou en défaut : seulement si la confirmation n'est pas partie.
  for (const etat of ['active', 'en_defaut']) {
    assert.equal(finaliserARejouer(avec({ etat, confirmation_sent_at: null })), true, etat);
    assert.equal(finaliserARejouer(avec({ etat, confirmation_sent_at: '2027-01-16T10:00:00Z' })), false, etat);
  }
  for (const etat of ['terminee', 'resiliee', 'abandonnee']) assert.equal(finaliserARejouer(avec({ etat, confirmation_sent_at: null })), false, etat);
  assert.equal(finaliserARejouer(contexte()), false);
  assert.equal(finaliserARejouer(null), false);
});

test('plus aucune mention de l\'ancien prestataire dans le code livré (src, edges, config, scripts)', () => {
  // Hors champ : les migrations (20261217_1 appliquée, 20261219_1 qui supprime ses objets), le harnais de répétition
  // (il vérifie la suppression), les cahiers et les plans de docs/superpowers/.
  const racine = new URL('../', import.meta.url);
  const ignores = new Set(['node_modules', 'migration-rehearsal']);
  const fautifs = [];
  const parcourir = (rel) => {
    const chemin = new URL(rel, racine);
    if (statSync(chemin).isDirectory()) {
      for (const f of readdirSync(chemin)) if (!ignores.has(f)) parcourir(`${rel}/${f}`);
      return;
    }
    if (RE_ANCIEN.test(rel) || RE_ANCIEN.test(readFileSync(chemin, 'utf8'))) fautifs.push(rel);
  };
  for (const rel of ['src', 'supabase/functions', 'supabase/config.toml', 'scripts']) parcourir(rel);
  assert.deepEqual(fautifs, []);
});
