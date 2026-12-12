import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devisDeReference, montantDevisSav, effetDevisSurCarte, leadDepuisCarteSav, devisManuelPermis, refusStatutManuel } from '../src/lib/savDevis.js';

const q = (extra = {}) => ({ id: 'q', status: 'brouillon', total_ht: 100, created_at: '2026-11-09T10:00:00Z', ...extra });

test('devisDeReference : le plus récent non refusé, quel que soit l’ordre reçu', () => {
  assert.equal(devisDeReference(null), null);
  assert.equal(devisDeReference([]), null);
  const quotes = [
    q({ id: 'ancien', created_at: '2026-11-01T10:00:00Z', status: 'envoye' }),
    q({ id: 'refuse-recent', created_at: '2026-11-09T10:00:00Z', status: 'refuse' }),
    q({ id: 'milieu', created_at: '2026-11-05T10:00:00Z' }),
  ];
  assert.equal(devisDeReference(quotes).id, 'milieu');
  assert.equal(devisDeReference([q({ status: 'refuse' })]), null);
});

test('montantDevisSav : le devis fléché prime sur la saisie manuelle', () => {
  assert.equal(montantDevisSav({ sav_quotes: [q({ total_ht: '180.50' })], devis_amount: 999 }), 180.5);
  assert.equal(montantDevisSav({ sav_quotes: [], devis_amount: '250' }), 250);
  assert.equal(montantDevisSav({ devis_amount: null }), 0);
  assert.equal(montantDevisSav(null), 0);
});

test('montantDevisSav : un devis fléché à 0 € vaut 0, tous refusés ⇒ retour à la saisie manuelle', () => {
  assert.equal(montantDevisSav({ sav_quotes: [q({ total_ht: 0 })], devis_amount: 300 }), 0);
  assert.equal(montantDevisSav({ sav_quotes: [q({ status: 'refuse', total_ht: 500 })], devis_amount: 300 }), 300);
});

test('effetDevisSurCarte : envoyé ⇒ Devis envoyé depuis Demande seulement', () => {
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande', devis_status: null }, q({ status: 'envoye' })),
    { devisStatus: 'envoye', workflow: 'devis_envoye' });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'a_planifier', devis_status: null }, q({ status: 'envoye' })),
    { devisStatus: 'envoye', workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, q({ status: 'envoye' })),
    { devisStatus: null, workflow: null });
});

test('effetDevisSurCarte : accepté ⇒ Pièces commandées, jamais de retour en arrière', () => {
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, q({ status: 'accepte' })),
    { devisStatus: 'accepte', workflow: 'pieces_commandees' });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande', devis_status: null }, q({ status: 'accepte' })),
    { devisStatus: 'accepte', workflow: 'pieces_commandees' });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'planifie', devis_status: 'envoye' }, q({ status: 'accepte' })),
    { devisStatus: 'accepte', workflow: null });
});

test('effetDevisSurCarte : refusé ne déplace pas la carte, brouillon et expiré ne changent rien', () => {
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, q({ status: 'refuse' })),
    { devisStatus: 'refuse', workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande', devis_status: null }, q()), { devisStatus: null, workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande', devis_status: null }, q({ status: 'expire' })), { devisStatus: null, workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande' }, null), { devisStatus: null, workflow: null });
});

test('leadDepuisCarteSav : pas d’id (aucun lead), identité et adresse du client', () => {
  const lead = leadDepuisCarteSav({
    client_id: 'cli-1', client_name: 'GRAHOVAC SYLVIE', client_first_name: 'SYLVIE', client_last_name: 'GRAHOVAC',
    client_address: '1497F CHEMIN DE L’EVEQUE', client_postal_code: '82290', client_city: 'MONTBETON',
    client_phone: '0611719929', client_email: 'a@b.fr',
  });
  assert.equal(lead.id, null);
  assert.equal(lead.client_id, 'cli-1');
  assert.equal(lead.first_name, 'SYLVIE');
  assert.equal(lead.last_name, 'GRAHOVAC');
  assert.equal(lead.postal_code, '82290');
  assert.equal(lead.email, 'a@b.fr');
});

test('leadDepuisCarteSav : sans prénom / nom séparés, le nom complet sert de nom', () => {
  const lead = leadDepuisCarteSav({ client_id: 'cli-2', client_name: 'SCI DES TILLEULS' });
  assert.equal(lead.last_name, 'SCI DES TILLEULS');
  assert.equal(lead.first_name, '');
});

test('devisManuelPermis : le statut se note à la main seulement sans devis fléché', () => {
  assert.equal(devisManuelPermis(null), true);
  assert.equal(devisManuelPermis({ sav_quotes: [] }), true);
  assert.equal(devisManuelPermis({ sav_quotes: [q()] }), false);
});

test('refusStatutManuel : pas de carte « Devis envoyé » avec un devis fléché en brouillon', () => {
  assert.equal(refusStatutManuel({ sav_quotes: null }, 'envoye'), null);
  assert.deepEqual(refusStatutManuel({ sav_quotes: [q({ quote_number: 'DEV-2026-0105' })] }, 'envoye'), { numero: 'DEV-2026-0105', statut: 'brouillon' });
  assert.equal(refusStatutManuel({ sav_quotes: [q({ status: 'envoye' })] }, 'envoye'), null);
  assert.deepEqual(refusStatutManuel({ sav_quotes: [q({ status: 'envoye' })] }, 'accepte'), { numero: 'Devis', statut: 'envoye' });
  assert.equal(refusStatutManuel({ sav_quotes: [q({ status: 'accepte' })] }, 'envoye'), null);
  // Tous refusés : plus de devis de référence, la carte se traite à la main
  assert.equal(refusStatutManuel({ sav_quotes: [q({ status: 'refuse' })] }, 'envoye'), null);
});

test('effetDevisSurCarte : une carte planifiée ou réalisée ne change jamais de colonne (accord en ligne)', () => {
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'planifie', devis_status: 'envoye' }, q({ status: 'accepte' })),
    { devisStatus: 'accepte', workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'realise', devis_status: 'envoye' }, q({ status: 'accepte' })),
    { devisStatus: 'accepte', workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'pieces_commandees', devis_status: 'accepte' }, q({ status: 'envoye' })),
    { devisStatus: 'envoye', workflow: null });
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, q({ status: 'refuse' })),
    { devisStatus: 'refuse', workflow: null });
});

test('gestesLigneDevis : ce que la ligne du devis offre sur la fiche SAV', async () => {
  const { gestesLigneDevis } = await import('../src/lib/savDevis.js');
  // Brouillon : envoyer et modifier, pas encore de PDF archivé
  assert.deepEqual(gestesLigneDevis({ quote: q(), accord: null, peutModifier: true }),
    { envoyer: 'Envoyer', modifier: true, noter: true, pdf: null });
  // Envoyé, sans réponse : renvoyer, modifier, PDF tel qu'envoyé
  assert.deepEqual(gestesLigneDevis({ quote: q({ status: 'envoye' }), accord: { pdf_path: 'a/envois/b/c.pdf' }, peutModifier: true }),
    { envoyer: 'Renvoyer', modifier: true, noter: true, pdf: { chemin: 'a/envois/b/c.pdf', libelle: 'Devis envoyé', signe: false } });
  // Accepté en ligne : figé, le devis signé prime
  assert.deepEqual(gestesLigneDevis({ quote: q({ status: 'accepte' }), accord: { reponse: 'accepte', origine: 'client_en_ligne', pdf_path: 'p', accord_pdf_path: 's' }, peutModifier: true }),
    { envoyer: null, modifier: false, noter: false, pdf: { chemin: 's', libelle: 'Devis accepté', signe: true } });
  // Accepté en ligne, devis signé pas encore fabriqué : même libellé, il se fabrique à la demande (chemin de l'envoi en repli)
  assert.deepEqual(gestesLigneDevis({ quote: q({ status: 'accepte' }), accord: { reponse: 'accepte', origine: 'client_en_ligne', pdf_path: 'p' }, peutModifier: false }).pdf,
    { chemin: 'p', libelle: 'Devis accepté', signe: true });
  // Accord noté par le bureau, ou refus : il n'existe pas de devis signé, on montre ce qui a été envoyé
  assert.deepEqual(gestesLigneDevis({ quote: q({ status: 'accepte' }), accord: { reponse: 'accepte', origine: 'bureau', pdf_path: 'p' }, peutModifier: true }).pdf,
    { chemin: 'p', libelle: 'Devis envoyé', signe: false });
  assert.deepEqual(gestesLigneDevis({ quote: q({ status: 'refuse' }), accord: { reponse: 'refuse', origine: 'client_en_ligne', pdf_path: 'p' }, peutModifier: true }).pdf,
    { chemin: 'p', libelle: 'Devis envoyé', signe: false });
  // Sans droit de modifier : lecture seule
  assert.deepEqual(gestesLigneDevis({ quote: q(), accord: null, peutModifier: false }), { envoyer: null, modifier: false, noter: false, pdf: null });
  // Suivi de l'envoi inconnu (chargement, échec) : aucun geste d'envoi, on ne devine pas
  assert.deepEqual(gestesLigneDevis({ quote: q(), accord: undefined, peutModifier: true }), { envoyer: null, modifier: false, noter: false, pdf: null });
});

test('effetDevisSurCarte : sur une carte à plusieurs devis, c’est le devis de référence qui parle', () => {
  const accepte = q({ id: 'a', status: 'accepte', created_at: '2026-12-10T10:00:00Z' });
  const envoye = q({ id: 'b', status: 'envoye', created_at: '2026-12-12T10:00:00Z' });
  const carte = { workflow_status: 'pieces_commandees', devis_status: 'accepte' };
  // Un autre devis, plus récent, est refusé : le devis accepté reste la référence, la carte ne dit pas « refusé »
  assert.deepEqual(effetDevisSurCarte(carte, { id: 'b', status: 'refuse' }, [accepte, envoye]), { devisStatus: null, workflow: null });
  // Le seul devis non refusé est refusé à son tour : tous refusés ⇒ la carte le dit
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, { id: 'b', status: 'refuse' },
    [q({ id: 'a', status: 'refuse', created_at: '2026-12-10T10:00:00Z' }), envoye]), { devisStatus: 'refuse', workflow: null });
  // Le plus récent est accepté : il devient la référence et fait avancer la carte
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, { id: 'b', status: 'accepte' }, [accepte, envoye]),
    { devisStatus: 'accepte', workflow: 'pieces_commandees' });
  // Un devis plus ancien est accepté alors qu'un plus récent est seulement envoyé : la référence reste le plus récent
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'devis_envoye', devis_status: 'envoye' }, { id: 'a', status: 'accepte' },
    [q({ id: 'a', status: 'envoye', created_at: '2026-12-10T10:00:00Z' }), envoye]), { devisStatus: null, workflow: null });
  // Devis absent de la liste connue (liste pas encore relue) : il y est ajouté
  assert.deepEqual(effetDevisSurCarte({ workflow_status: 'demande', devis_status: null }, { id: 'n', status: 'envoye', created_at: '2026-12-13T10:00:00Z' }, []),
    { devisStatus: 'envoye', workflow: 'devis_envoye' });
  // Sans liste (appelants historiques) : comportement d'avant
  assert.deepEqual(effetDevisSurCarte(carte, { status: 'refuse' }), { devisStatus: 'refuse', workflow: null });
});
