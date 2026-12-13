// node --test scripts/mensualisation-edge.test.mjs — edge `mensualisation` : règles pures et alignement des codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  reponsePublique, validerAccept, etatPublic, statutDuRefus, codePublicRpc, finDuJourParis, NOM_MAX,
} from '../supabase/functions/mensualisation/gardes.js';
import { MESSAGES_MENSUALISATION } from '../src/lib/mensualisation.js';

const DOSSIER_EDGE = new URL('../supabase/functions/mensualisation/', import.meta.url);
const SOURCES_EDGE = readdirSync(DOSSIER_EDGE).filter((f) => f.endsWith('.ts'))
  .map((f) => readFileSync(new URL(f, DOSSIER_EDGE), 'utf8'));
const FINALISER = readFileSync(new URL('../supabase/functions/_shared/mensualisationFinaliser.ts', import.meta.url), 'utf8');
const EMPREINTE = 'a'.repeat(64);
const MAINTENANT = new Date('2027-01-15T10:00:00Z');

const cles = (o) => Object.keys(o).sort();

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
      gocardless: { enabled: true, environment: 'sandbox' }, mensualisation: { enabled: true },
    },
    ...extra,
  };
}

function mensualisation(extra = {}) {
  return {
    id: 'm1', etat: 'active', annee: 2027, montant_annuel_centimes: 21300, nb_echeances: 12, jour_prelevement: 10,
    accord_nom: 'Jeanne Martin', accord_at: '2027-01-10T09:00:00Z', accord_email: 'jeanne@exemple.fr', accord_ip: '1.2.3.4',
    accord_empreinte: EMPREINTE, gc_customer_id: 'CU1', gc_billing_request_id: 'BRQ1', gc_flow_id: 'BRF1',
    gc_flow_url: 'https://pay-sandbox.gocardless.com/billing/static/flow?id=BRF1', gc_flow_expires_at: '2027-01-17T09:00:00Z',
    gc_mandate_id: 'MD1', gc_instalment_schedule_id: 'IS1', confirmation_sent_at: null,
    echeances: [
      { rang: 1, date_prevue: '2027-01-22', montant_centimes: 1775, etat: 'confirmee', gc_payment_id: 'PM1', dernier_evenement_at: null },
      { rang: 2, date_prevue: '2027-02-10', montant_centimes: 1775, etat: 'prevue', gc_payment_id: 'PM2', dernier_evenement_at: null },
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
  assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'offre', 'prenom']);
  assert.deepEqual(cles(r.marque), ['couleur', 'logo', 'nom', 'telephone']);
  assert.deepEqual(cles(r.contrat), ['equipements', 'numero']);
  assert.deepEqual(cles(r.offre), ['annee', 'echeances', 'empreinte', 'estimee', 'montant_annuel_centimes', 'texte_engagement']);
  for (const e of r.offre.echeances) assert.deepEqual(cles(e), ['date', 'montant_centimes', 'rang']);
  assert.equal(r.offre.estimee, true);
  assert.equal(r.offre.montant_annuel_centimes, 21300);
  assert.deepEqual(r.offre.echeances[0], { rang: 1, date: '2027-01-22', montant_centimes: 1775 });
  assert.deepEqual(r.marque, { nom: 'Chauffage Dupont', logo: 'https://x/logo.png', couleur: '#123456', telephone: '05 00 00 00 00' });
  assert.equal(r.prenom, 'Jeanne');
  assert.deepEqual(r.contrat, { numero: 'CTR-00457', equipements: ['Poêle à granulés', 'Ramonage'] });
});

test('reponsePublique (suivi) : échéances à liste fermée, aucune donnée du client ni identifiant GoCardless', () => {
  const ctx = contexte({ mensualisation: mensualisation() });
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) {
    const r = reponsePublique(ctx, { etat });
    assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'mensualisation', 'prenom']);
    assert.deepEqual(cles(r.mensualisation), ['echeances', 'montant_annuel_centimes']);
    for (const e of r.mensualisation.echeances) assert.deepEqual(cles(e), ['date', 'etat', 'montant_centimes', 'rang']);
    assert.deepEqual(r.mensualisation.echeances[0], { rang: 1, date: '2027-01-22', montant_centimes: 1775, etat: 'confirmee' });
    const texte = JSON.stringify(r);
    for (const interdit of ['jeanne@exemple.fr', '0600000000', 'Martin', '1.2.3.4', 'MD1', 'PM1', 'BRQ1', 'IS1', 'CU1', 'accord', 'gc_', 'resend', 'from_email']) {
      assert.ok(!texte.includes(interdit), `la réponse contient « ${interdit} »`);
    }
  }
});

test('reponsePublique (reprise, fermé) : reprise_url seulement en attente de mandat, code_fermeture seulement fermé', () => {
  const ctx = contexte({ mensualisation: mensualisation({ etat: 'en_attente_mandat' }) });
  const url = 'https://pay-sandbox.gocardless.com/flow/BRF1';
  const reprise = reponsePublique(ctx, { etat: 'en_attente_mandat', reprise_url: url, offre: OFFRE });
  assert.deepEqual(cles(reprise), ['contrat', 'etat', 'marque', 'prenom', 'reprise_url']);
  assert.equal(reprise.reprise_url, url);

  const ferme = reponsePublique(contexte(), { etat: 'ferme', code_fermeture: 'deja_facture', reprise_url: url, offre: OFFRE });
  assert.deepEqual(cles(ferme), ['code_fermeture', 'contrat', 'etat', 'marque', 'prenom']);
  assert.equal(ferme.code_fermeture, 'deja_facture');

  // Un état inconnu n'est jamais relayé tel quel.
  const inconnu = reponsePublique(contexte(), { etat: 'abandonnee' });
  assert.equal(inconnu.etat, 'ferme');
  assert.ok(MESSAGES_MENSUALISATION[inconnu.code_fermeture]);
});

test('reponsePublique : réglages et contexte vides ne cassent rien', () => {
  const r = reponsePublique({ settings: null, contrat: null, client: null, equipements: 'x' }, { etat: 'ferme', code_fermeture: 'non_ouvert' });
  assert.deepEqual(r.marque, { nom: null, logo: null, couleur: null, telephone: null });
  assert.equal(r.prenom, null);
  assert.deepEqual(r.contrat, { numero: null, equipements: [] });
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

test('etatPublic : en attente de mandat, parcours valable ⇒ reprise ; expiré, absent ou douteux ⇒ offre (Review Focus 5)', () => {
  const m = mensualisation({ etat: 'en_attente_mandat', gc_mandate_id: null, gc_instalment_schedule_id: null });
  assert.deepEqual(etatPublic(contexte({ mensualisation: m }), MAINTENANT), { etat: 'en_attente_mandat', reprise_url: m.gc_flow_url });
  const expire = { ...m, gc_flow_expires_at: '2027-01-15T09:59:59Z' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: expire }), MAINTENANT), { etat: 'offre' });
  const sansParcours = { ...m, gc_flow_url: null, gc_flow_expires_at: null };
  assert.deepEqual(etatPublic(contexte({ mensualisation: sansParcours }), MAINTENANT), { etat: 'offre' });
  const douteux = { ...m, gc_flow_url: 'https://gocardless.com.evil.fr/flow' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: douteux }), MAINTENANT), { etat: 'offre' });
  const sansDate = { ...m, gc_flow_expires_at: 'n/a' };
  assert.deepEqual(etatPublic(contexte({ mensualisation: sansDate }), MAINTENANT), { etat: 'offre' });
});

test('etatPublic : active, en défaut, terminée, résiliée ⇒ l\'état', () => {
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) {
    assert.deepEqual(etatPublic(contexte({ mensualisation: mensualisation({ etat }) }), MAINTENANT), { etat });
  }
});

test('etatPublic : active ou en défaut SANS échéancier GoCardless ⇒ mise_en_place (jamais présentée comme programmée)', () => {
  for (const etat of ['active', 'en_defaut']) {
    for (const schedule of [null, undefined, '']) {
      const m = mensualisation({ etat, gc_instalment_schedule_id: schedule });
      assert.deepEqual(etatPublic(contexte({ mensualisation: m }), MAINTENANT), { etat: 'mise_en_place' }, `${etat}/${schedule}`);
    }
  }
  // Terminée ou résiliée sans échéancier : leur propre état (rien à programmer).
  for (const etat of ['terminee', 'resiliee']) {
    assert.deepEqual(etatPublic(contexte({ mensualisation: mensualisation({ etat, gc_instalment_schedule_id: null }) }), MAINTENANT), { etat });
  }
});

test('reponsePublique (mise_en_place) : ni échéancier ni montant présentés comme programmés', () => {
  const ctx = contexte({ mensualisation: mensualisation({ gc_instalment_schedule_id: null }) });
  const r = reponsePublique(ctx, { etat: 'mise_en_place' });
  assert.equal(r.etat, 'mise_en_place');
  assert.deepEqual(cles(r), ['contrat', 'etat', 'marque', 'prenom']);
  // Sans mensualisation lue : fermé, comme les autres états de suivi.
  assert.equal(reponsePublique(contexte(), { etat: 'mise_en_place' }).etat, 'ferme');
});

// ── Codes, statuts, expiration ─────────────────────────────────────────────

test('codes des RPC : internes masqués, ceux du client relayés', () => {
  for (const c of ['parametres_invalides', 'contrat_inconnu', 'mensualisation_inconnue', 'etat_invalide', 'deja_liee', 'schedule_deja_pose', 'echeancier_incoherent', undefined, 'autre']) {
    assert.equal(codePublicRpc(c), 'erreur_interne');
  }
  for (const c of ['nom_requis', 'deja_mensualise', 'contrat_inactif', 'offre_modifiee']) assert.equal(codePublicRpc(c), c);
});

test('statut HTTP d\'un refus', () => {
  assert.equal(statutDuRefus('offre_modifiee'), 409);
  assert.equal(statutDuRefus('deja_mensualise'), 409);
  assert.equal(statutDuRefus('mandat_incomplet'), 409);
  assert.equal(statutDuRefus('gocardless_indisponible'), 502);
  assert.equal(statutDuRefus('echeancier_refuse'), 502);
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
  assert.ok(source.includes('`br-${'), 'clé br-<id>');
  assert.ok(source.includes('`flow-${'), 'clé flow-<id>');
  assert.ok(FINALISER.includes('`is-${'), 'clé is-<id>');
});

test('le lien du bureau est refusé pour une mensualisation de l\'année résiliée, comme l\'accord', () => {
  const source = SOURCES_EDGE.join('\n');
  const deja = source.match(/const DEJA_MENSUALISE = \[([^\]]*)\]/);
  assert.ok(deja, 'DEJA_MENSUALISE introuvable');
  for (const etat of ['active', 'en_defaut', 'terminee', 'resiliee']) assert.ok(deja[1].includes(`"${etat}"`), etat);
  assert.ok(source.includes('refuser(req, "echeancier_refuse")'));
});
