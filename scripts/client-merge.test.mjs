// Fusion de deux fiches client : phrases, libellés et avertissements (module pur src/lib/clientMerge.js).
// node --test scripts/client-merge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  messageRefus,
  messageErreurFusion,
  resumeComptes,
  lignesTransfert,
  lignesChamps,
  avertissements,
  peutFusionner,
  messageSucces,
  libelleSort,
  raisonsDoublon,
  colonnesPennylane,
  estPanne,
  MESSAGE_PANNE,
} from '../src/lib/clientMerge.js';

test('les raisons d’un doublon probable se disent en clair', () => {
  assert.equal(raisonsDoublon(['phone', 'email']), 'même téléphone, même e-mail');
  assert.equal(raisonsDoublon(['name_cp']), 'même nom, même code postal');
  assert.equal(raisonsDoublon(['name', 'inconnue']), 'même nom');
  assert.equal(raisonsDoublon(undefined), '');
});

test('chaque refus de la base a sa phrase', () => {
  const attendus = {
    survivant_archive: 'Désarchivez cette fiche avant de fusionner.',
    deja_fusionnee: 'Cette fiche a déjà été fusionnée.',
    deux_contrats: 'Les deux fiches ont un contrat. Gardez-en un seul avant de fusionner.',
    pennylane_deux_clients: 'Fusionnez d’abord les deux clients dans Pennylane.',
    deux_comptes_portail: 'Les deux fiches ont un accès au portail.',
    rapport_sav_archive: 'Un rapport d’intervention est archivé sur la fiche absorbée. Fusion impossible pour l’instant.',
    facture_emise: 'La fiche absorbée porte une facture émise. Fusion impossible pour l’instant.',
    fk_inconnue: 'Fusion impossible : mise à jour nécessaire.',
  };
  for (const [code, phrase] of Object.entries(attendus)) assert.equal(messageRefus(code), phrase);
  assert.equal(messageRefus('inconnu'), 'Fusion impossible.');
  assert.equal(messageRefus(undefined), 'Fusion impossible.');
});

test('une erreur de la base devient une phrase', () => {
  assert.equal(messageErreurFusion({ message: 'org_admin_required' }), 'Action réservée aux administrateurs.');
  assert.equal(messageErreurFusion({ message: 'deux_contrats' }), messageRefus('deux_contrats'));
  assert.equal(messageErreurFusion({ message: 'autre_organisation' }), 'Fusion impossible.');
  assert.equal(messageErreurFusion({ message: 'unauthenticated' }), 'Session expirée. Reconnectez-vous.');
  assert.equal(messageErreurFusion({ message: 'paire_invalide' }), 'Choisissez deux fiches différentes.');
  assert.equal(messageErreurFusion({ message: 'fiche_introuvable' }), 'Fiche introuvable.');
  assert.equal(messageErreurFusion({ message: 'fiche_fusionnee_garde' }), messageRefus('deja_fusionnee'));
  // Une panne (réseau, délai) n'est pas un refus : la fusion a pu se faire.
  assert.equal(messageErreurFusion(new Error('TypeError: Failed to fetch')), MESSAGE_PANNE);
  assert.equal(messageErreurFusion(null), MESSAGE_PANNE);
  assert.equal(estPanne(new Error('TypeError: Failed to fetch')), true);
  assert.equal(estPanne({ message: 'deux_contrats' }), false);
});

test('une fiche vide se dit vide', () => {
  assert.equal(resumeComptes({ contrats: 0, equipements: 0, interventions: 0, rdv: 0, projets: 0, chantiers: 0, devis: 0, factures: 0, certificats: 0 }), 'Vide');
  assert.equal(resumeComptes({ contrats: 1, equipements: 2, rdv: 1 }), '1 contrat, 2 appareils, 1 RDV');
  assert.equal(resumeComptes(undefined), 'Vide');
});

test('seuls les comptes non nuls sont listés, dans un ordre fixe', () => {
  const l = lignesTransfert({ sms: 3, contrats: 1, equipements: 0, rdv: 2, rdv_a_venir: 1, emails: 0 });
  assert.deepEqual(l.map((x) => x.cle), ['contrats', 'rdv', 'sms']);
  assert.equal(l[0].libelle, '1 contrat');
  assert.equal(l[1].libelle, '2 RDV, dont 1 à venir');
  assert.equal(l[2].libelle, '3 SMS envoyés');
  assert.equal(l[2].n, 3);
  assert.deepEqual(lignesTransfert(null), []);
});

test('le sort d’un champ se lit dans le calcul de la base, jamais recalculé', () => {
  const apercu = {
    survivor: { email: '', city: 'Albi', last_name: 'A' },
    absorbed: { email: 'a@exemple.fr', city: 'Albi', last_name: 'B' },
    calcul: { patch: { email: 'a@exemple.fr' }, non_repris: [{ champ: 'last_name', valeur: 'B' }] },
  };
  const sorts = Object.fromEntries(lignesChamps(apercu).map((l) => [l.champ, l.sort]));
  assert.equal(sorts.email, 'herite');
  assert.equal(sorts.city, 'identique');
  assert.equal(sorts.last_name, 'non_repris');
  assert.equal(sorts.first_name, 'vide');
});

test('une adresse non reprise marque ses trois champs, un téléphone non repris le sien', () => {
  const apercu = {
    survivor: { address: '1 rue A', postal_code: '81000', city: 'Albi', phone: '0612345678', phone_secondary: '0511111111' },
    absorbed: { address: '9 rue Z', postal_code: '31000', city: 'Toulouse', phone: '0699999999', phone_secondary: '' },
    calcul: { patch: {}, non_repris: [{ champ: 'phone', valeur: '0699999999' }, { champ: 'adresse', valeur: '9 rue Z 31000 Toulouse' }] },
  };
  const sorts = Object.fromEntries(lignesChamps(apercu).map((l) => [l.champ, l.sort]));
  assert.equal(sorts.address, 'non_repris');
  assert.equal(sorts.postal_code, 'non_repris');
  assert.equal(sorts.city, 'non_repris');
  assert.equal(sorts.phone, 'non_repris');
  assert.equal(sorts.phone_secondary, 'garde');
});

test('un même téléphone écrit autrement est identique', () => {
  const apercu = {
    survivor: { phone: '06 12 34 56 78' },
    absorbed: { phone: '+33 6 12 34 56 78' },
    calcul: { patch: {}, non_repris: [] },
  };
  const sorts = Object.fromEntries(lignesChamps(apercu).map((l) => [l.champ, l.sort]));
  assert.equal(sorts.phone, 'identique');
});

test('un champ repris hors de la liste affichée a sa ligne (SIREN, ancien numéro)', () => {
  const apercu = {
    survivor: {}, absorbed: {},
    calcul: { patch: { siren: '123456789', internal_notes: 'x', tags: ['a'] }, non_repris: [] },
  };
  const l = lignesChamps(apercu).find((x) => x.champ === 'siren');
  assert.equal(l.sort, 'herite');
  assert.equal(l.absorbee, '123456789');
  assert.equal(lignesChamps(apercu).some((x) => x.champ === 'internal_notes' || x.champ === 'tags'), false);
});

test('chaque sort se dit en toutes lettres', () => {
  assert.equal(libelleSort('garde'), 'gardé');
  assert.equal(libelleSort('herite'), 'repris');
  assert.equal(libelleSort('non_repris'), 'non repris, gardé en note interne');
  assert.equal(libelleSort('identique'), 'identique');
  assert.equal(libelleSort('vide'), '');
});

test('avertissements', () => {
  const base = { survivor: { last_name: 'Durand', address: '1 rue A', postal_code: '81000' }, absorbed: { last_name: 'DURAND', address: '1 rue a', postal_code: '81000' },
    comptes_survivant: { equipements: 0, projets: 0 }, comptes_absorbee: { equipements: 0, projets: 0, rdv_a_venir: 0 }, calcul: { patch: {}, non_repris: [] }, refus: [] };
  assert.deepEqual(avertissements(base), []);
  const codes = avertissements({ ...base, absorbed: { last_name: 'Martin', address: '9 rue Z', postal_code: '31000' },
    comptes_survivant: { equipements: 1, projets: 1 }, comptes_absorbee: { equipements: 2, projets: 1, rdv_a_venir: 1 } }).map((a) => a.code);
  assert.deepEqual(codes, ['noms_differents', 'adresses_differentes', 'appareils_des_deux_cotes', 'projets_des_deux_cotes', 'rdv_a_venir']);
});

test('noms comparés sans accent, un nom absent n’avertit pas', () => {
  const a = (s, b) => avertissements({ survivor: { last_name: s }, absorbed: { last_name: b }, comptes_survivant: {}, comptes_absorbee: {} }).map((x) => x.code);
  assert.deepEqual(a('Hélène', 'HELENE'), []);
  assert.deepEqual(a('', 'Martin'), []);
  assert.deepEqual(a('Durand', 'Martin'), ['noms_differents']);
});

test('pas de fusion sans aperçu complet ni avec un refus', () => {
  assert.equal(peutFusionner(undefined), false);
  assert.equal(peutFusionner({ refus: ['deux_contrats'] }), false);
  assert.equal(peutFusionner({ refus: [] }), false);
  assert.equal(peutFusionner({ refus: [], calcul: { patch: {} } }), true);
});

test('le message de succès compte une fois chaque table', () => {
  assert.equal(messageSucces({ deplacees: {} }), 'Fusion faite.');
  assert.equal(messageSucces(null), 'Fusion faite.');
  assert.equal(messageSucces({ deplacees: {
    'contracts.client_id': 1, 'equipments.project_id': 2,
    'appointments.client_id': 3, 'leads.client_id': 1, 'leads.project_id': 1,
    'interventions.project_id': 2, 'clients.parrain_id': 1,
  } }), 'Fusion faite : 1 contrat, 2 appareils, 2 interventions, 3 RDV, 1 projet repris.');
});

test('un second téléphone repris se montre dans sa ligne', () => {
  const apercu = {
    survivor: { phone: '0612345678', phone_secondary: '' },
    absorbed: { phone: '0699999999', phone_secondary: '' },
    calcul: { patch: { phone_secondary: '0699999999' }, non_repris: [] },
  };
  const l = lignesChamps(apercu).find((x) => x.champ === 'phone_secondary');
  assert.equal(l.sort, 'herite');
  assert.equal(l.absorbee, '0699999999');
});

test('Pennylane reçoit ce qui diffère de la fiche qu’il connaît', () => {
  const apercu = {
    survivor: { last_name: 'DURAND', email: '', city: 'Albi', display_name: 'DURAND Jean' },
    absorbed: { last_name: 'DURANT', email: 'j@exemple.fr', city: 'Gaillac', display_name: 'DURANT Jean' },
    calcul: { patch: { email: 'j@exemple.fr' }, non_repris: [] },
  };
  // Le client Pennylane était celui de la fiche qui reste : seul l'e-mail hérité change.
  assert.deepEqual(colonnesPennylane(apercu, { pennylane: 'garde' }), ['email']);
  assert.deepEqual(colonnesPennylane(apercu, { pennylane: 'meme_client' }), ['email']);
  // Il était celui de la fiche absorbée : tout ce que la fiche qui reste a gardé de différent part aussi.
  assert.deepEqual(colonnesPennylane(apercu, { pennylane: 'repris' }), ['last_name', 'display_name', 'city']);
  assert.deepEqual(colonnesPennylane(apercu, { pennylane: 'aucun' }), []);
  assert.deepEqual(colonnesPennylane(undefined, { pennylane: 'garde' }), []);
});
