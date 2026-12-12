import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  colonneDeCarte, piecesEnAttente, statutViseParDepot, zoneDeCarte, COLONNES_PAR_ZONE,
  statutApresAjoutEntretien, statutApresPiecesRecues, planifiableAvecEntretien, resumeSav, gestesDeFiche, etatDeFiche,
} from '../src/lib/kanbanEntretienSav.js';

test('colonneDeCarte : demande de contrat hors kanban, pièces commandées dans « À planifier »', () => {
  assert.equal(colonneDeCarte({ workflow_status: 'demande_contrat' }), null);
  assert.equal(colonneDeCarte({ workflow_status: 'pieces_commandees' }), 'a_planifier');
  assert.equal(colonneDeCarte({ workflow_status: 'planifie' }), 'planifie');
  assert.equal(colonneDeCarte({ workflow_status: null }), null);
  assert.equal(colonneDeCarte(null), null);
});

test('piecesEnAttente : SAV commandé ou devis accepté, tant que rien n\'est reçu', () => {
  assert.equal(piecesEnAttente({ intervention_type: 'sav', workflow_status: 'pieces_commandees' }), true);
  assert.equal(piecesEnAttente({ intervention_type: 'sav', workflow_status: 'planifie', parts_order_status: 'commande' }), true);
  assert.equal(piecesEnAttente({ intervention_type: 'sav', workflow_status: 'pieces_commandees', parts_order_status: 'recu' }), false);
  assert.equal(piecesEnAttente({ intervention_type: 'sav', workflow_status: 'a_planifier' }), false);
  assert.equal(piecesEnAttente({ intervention_type: 'sav', workflow_status: 'realise', parts_order_status: 'commande' }), false);
  assert.equal(piecesEnAttente({ intervention_type: 'entretien', workflow_status: 'planifie', parts_order_status: 'commande' }), false);
});

test('statutViseParDepot : devis envoyé déposé en « À planifier » = acceptation du devis', () => {
  assert.equal(statutViseParDepot({ workflow_status: 'devis_envoye' }, 'a_planifier'), 'pieces_commandees');
  assert.equal(statutViseParDepot({ workflow_status: 'demande' }, 'a_planifier'), 'a_planifier');
  assert.equal(statutViseParDepot({ workflow_status: 'pieces_commandees' }, 'planifie'), 'planifie');
});

test('zoneDeCarte : un SAV dans le SAV, un entretien dans Entretiens, un SAV avec entretien côté Entretiens', () => {
  assert.equal(zoneDeCarte({ intervention_type: 'sav' }), 'sav');
  assert.equal(zoneDeCarte({ intervention_type: 'sav', includes_entretien: false }), 'sav');
  assert.equal(zoneDeCarte({ intervention_type: 'sav', includes_entretien: true }), 'entretien');
  assert.equal(zoneDeCarte({ intervention_type: 'entretien' }), 'entretien');
  assert.equal(zoneDeCarte(null), null);
});

test('colonnes : chaque statut affiché tombe dans une colonne de son kanban', () => {
  const statuts = ['demande', 'devis_envoye', 'pieces_commandees', 'a_planifier', 'planifie', 'realise', 'facture'];
  for (const zone of ['sav', 'entretien']) {
    for (const workflow_status of statuts) {
      const colonne = colonneDeCarte({ workflow_status }, zone);
      assert.ok(COLONNES_PAR_ZONE[zone].includes(colonne), `${zone} · ${workflow_status} → ${colonne}`);
    }
  }
  // Côté Entretiens, pas de colonne Demande ni Devis envoyé : la carte attend dans « À planifier ».
  assert.equal(colonneDeCarte({ workflow_status: 'demande' }, 'entretien'), 'a_planifier');
  assert.equal(colonneDeCarte({ workflow_status: 'devis_envoye' }, 'entretien'), 'a_planifier');
  assert.equal(colonneDeCarte({ workflow_status: 'demande' }, 'sav'), 'demande');
});

test('statutApresAjoutEntretien : une demande devient « À planifier », le reste ne bouge pas', () => {
  assert.equal(statutApresAjoutEntretien({ workflow_status: 'demande' }), 'a_planifier');
  assert.equal(statutApresAjoutEntretien({ workflow_status: 'devis_envoye' }), null);
  assert.equal(statutApresAjoutEntretien({ workflow_status: 'planifie' }), null);
  assert.equal(statutApresAjoutEntretien(null), null);
});

test('statutApresPiecesRecues : une carte planifiée ou réalisée ne revient jamais « À planifier »', () => {
  assert.equal(statutApresPiecesRecues({ workflow_status: 'pieces_commandees' }), 'a_planifier');
  assert.equal(statutApresPiecesRecues({ workflow_status: 'demande' }), 'a_planifier');
  assert.equal(statutApresPiecesRecues({ workflow_status: 'devis_envoye' }), 'a_planifier');
  assert.equal(statutApresPiecesRecues({ workflow_status: 'planifie' }), null);
  assert.equal(statutApresPiecesRecues({ workflow_status: 'realise' }), null);
  assert.equal(statutApresPiecesRecues({ workflow_status: 'facture' }), null);
  assert.equal(statutApresPiecesRecues({ workflow_status: 'a_planifier' }), null);
});

test('planifiableAvecEntretien : seulement un SAV avec entretien dont le devis n\'est pas tranché', () => {
  assert.equal(planifiableAvecEntretien({ intervention_type: 'sav', includes_entretien: true, workflow_status: 'devis_envoye' }), true);
  assert.equal(planifiableAvecEntretien({ intervention_type: 'sav', includes_entretien: true, workflow_status: 'demande' }), true);
  assert.equal(planifiableAvecEntretien({ intervention_type: 'sav', includes_entretien: false, workflow_status: 'devis_envoye' }), false);
  assert.equal(planifiableAvecEntretien({ intervention_type: 'sav', includes_entretien: true, workflow_status: 'planifie' }), false);
  assert.equal(planifiableAvecEntretien({ intervention_type: 'entretien', workflow_status: 'a_planifier' }), false);
});

test('resumeSav : ne compte que les cartes du kanban SAV, pièces commandées avec « à planifier »', () => {
  const items = [
    { intervention_type: 'sav', workflow_status: 'demande' },
    { intervention_type: 'sav', workflow_status: 'demande' },
    { intervention_type: 'sav', workflow_status: 'devis_envoye' },
    { intervention_type: 'sav', workflow_status: 'pieces_commandees' },
    { intervention_type: 'sav', workflow_status: 'a_planifier' },
    { intervention_type: 'sav', workflow_status: 'planifie' },
    { intervention_type: 'sav', workflow_status: 'realise' },
    { intervention_type: 'sav', workflow_status: 'demande', includes_entretien: true }, // passée côté Entretiens
    { intervention_type: 'entretien', workflow_status: 'a_planifier' },
    { intervention_type: 'entretien', workflow_status: 'planifie' },
  ];
  assert.deepEqual(resumeSav(items), { demandes: 2, devis: 1, aPlanifier: 2, planifies: 1 });
  assert.deepEqual(resumeSav(null), { demandes: 0, devis: 0, aPlanifier: 0, planifies: 0 });
});

test('gestesDeFiche : Planifier reste un bouton, retours et statuts automatiques au menu', () => {
  const ordre = ['demande', 'devis_envoye', 'pieces_commandees', 'demande_contrat', 'a_planifier', 'planifie', 'realise', 'facture'];
  const sav = (statut, transitions) => gestesDeFiche({ type: 'sav', statut, transitions, ordre });
  assert.deepEqual(sav('demande', ['devis_envoye', 'pieces_commandees', 'a_planifier', 'planifie']), {
    boutons: ['planifie'],
    menu: [{ statut: 'pieces_commandees', retour: false }, { statut: 'a_planifier', retour: false }],
  });
  assert.deepEqual(sav('devis_envoye', ['pieces_commandees', 'demande', 'planifie']), {
    boutons: ['planifie'],
    menu: [{ statut: 'pieces_commandees', retour: false }, { statut: 'demande', retour: true }],
  });
  assert.deepEqual(sav('planifie', ['realise', 'a_planifier']), {
    boutons: ['realise'], menu: [{ statut: 'a_planifier', retour: true }],
  });
  // Statut hors colonnes (aucun ici) et entretien : « Réalisé » passe par le certificat
  assert.deepEqual(gestesDeFiche({ type: 'entretien', statut: 'planifie', transitions: ['realise', 'a_planifier'], ordre }), {
    boutons: [], menu: [{ statut: 'a_planifier', retour: true }],
  });
  assert.deepEqual(gestesDeFiche({ type: 'entretien', statut: 'a_planifier', transitions: ['planifie'], ordre }), {
    boutons: ['planifie'], menu: [],
  });
});

test('gestesDeFiche : une carte « Pièces commandées » est déjà dans « À planifier », on ne propose pas d\'y passer', () => {
  const ordre = ['demande', 'devis_envoye', 'pieces_commandees', 'demande_contrat', 'a_planifier', 'planifie', 'realise', 'facture'];
  const { boutons, menu } = gestesDeFiche({
    type: 'sav', statut: 'pieces_commandees', transitions: ['a_planifier', 'planifie', 'devis_envoye'], ordre,
  });
  assert.deepEqual(boutons, ['planifie']);
  assert.deepEqual(menu, [{ statut: 'a_planifier', retour: false, sansPieces: true }, { statut: 'devis_envoye', retour: true }]);
  // Aucun geste ne vise le statut courant
  for (const statut of ordre) {
    const g = gestesDeFiche({ type: 'sav', statut, transitions: ordre, ordre });
    assert.ok(!g.boutons.includes(statut) && !g.menu.some((m) => m.statut === statut), statut);
  }
});

test('etatDeFiche : l\'état est écrit, avec ce qu\'on attend', () => {
  assert.equal(etatDeFiche(null), null);
  assert.equal(etatDeFiche({ workflow_status: null }), null);
  assert.deepEqual(etatDeFiche({ intervention_type: 'sav', workflow_status: 'demande' }), { libelle: 'Demande à traiter', ton: 'attente', motif: null });
  assert.equal(etatDeFiche({ intervention_type: 'sav', workflow_status: 'devis_envoye' }).motif, 'accord du client attendu');
  // Devis accepté : la carte est affichée « À planifier », jamais « Demande »
  assert.deepEqual(etatDeFiche({ intervention_type: 'sav', workflow_status: 'pieces_commandees' }), { libelle: 'À planifier', ton: 'attente', motif: 'pièces à commander' });
  assert.equal(etatDeFiche({ intervention_type: 'sav', workflow_status: 'planifie', parts_order_status: 'commande' }).motif, 'pièces commandées, pas encore reçues');
  assert.deepEqual(etatDeFiche({ intervention_type: 'sav', workflow_status: 'a_planifier', parts_order_status: 'recu' }), { libelle: 'À planifier', ton: 'info', motif: null });
  assert.equal(etatDeFiche({ intervention_type: 'entretien', workflow_status: 'facture' }).libelle, 'Encaissé');
});

// ── Lot 2 de la recette SAV du 2026-12-12 : prochaine action, attente, étapes ──
{
  const { prochaineAction, motifAttente, joursDAttente, libelleAttente, etapesDeFiche } = await import('../src/lib/kanbanEntretienSav.js');
  const sav = (o) => ({ intervention_type: 'sav', ...o });

  test('prochaineAction : rien pour un entretien', () => {
    assert.equal(prochaineAction({ intervention_type: 'entretien', workflow_status: 'a_planifier' }), null);
  });

  test('prochaineAction : une demande se chiffre ou se planifie ; devis en brouillon = à envoyer', () => {
    assert.equal(prochaineAction(sav({ workflow_status: 'demande' })).geste, 'planifier');
    const a = prochaineAction(sav({ workflow_status: 'demande', sav_quotes: [{ status: 'brouillon', created_at: '2026-12-01' }] }));
    assert.equal(a.cle, 'envoyer_devis');
    // Le bouton de la fiche ouvre la fenêtre du devis : l'envoi au client se fait là (une seule voie d'envoi).
    assert.equal(a.geste, 'envoyer_devis');
    assert.equal(a.devisId, undefined); // devis sans id connu : rien à ouvrir
    const b = prochaineAction(sav({ workflow_status: 'demande', sav_quotes: [
      { id: 'q-ancien', status: 'brouillon', created_at: '2026-11-01' }, { id: 'q-recent', status: 'brouillon', created_at: '2026-12-01' },
    ] }));
    assert.equal(b.devisId, 'q-recent');
    assert.ok(b.court.length <= 16);
    // Une carte déjà planifiée garde son action, même avec un devis en brouillon
    assert.equal(prochaineAction(sav({ workflow_status: 'planifie', sav_quotes: [{ id: 'q', status: 'brouillon', created_at: '2026-12-01' }] })).cle, 'intervenir');
  });

  test('prochaineAction : devis envoyé = on attend, aucun bouton', () => {
    const a = prochaineAction(sav({ workflow_status: 'devis_envoye' }));
    assert.deepEqual([a.cle, a.geste, a.attente], ['attendre_accord', null, true]);
  });

  test('prochaineAction : devis accepté = pièces à trancher, puis attente, puis RDV', () => {
    assert.equal(prochaineAction(sav({ workflow_status: 'pieces_commandees' })).geste, 'pieces');
    assert.equal(prochaineAction(sav({ workflow_status: 'pieces_commandees', parts_order_status: 'commande' })).geste, 'pieces_recues');
    assert.equal(prochaineAction(sav({ workflow_status: 'pieces_commandees', parts_order_status: 'recu' })).geste, 'planifier');
    assert.equal(prochaineAction(sav({ workflow_status: 'a_planifier' })).geste, 'planifier');
    assert.equal(prochaineAction(sav({ workflow_status: 'a_planifier', parts_order_status: 'commande' })).cle, 'attendre_pieces');
  });

  test('prochaineAction : planifié, réalisé, encaissé, projet', () => {
    assert.equal(prochaineAction(sav({ workflow_status: 'planifie' })).geste, 'realise');
    assert.deepEqual(
      [prochaineAction(sav({ workflow_status: 'realise' })).cle, prochaineAction(sav({ workflow_status: 'realise' })).geste],
      ['facturer', null],
    );
    assert.equal(prochaineAction(sav({ workflow_status: 'realise', invoiced_at: '2026-12-01' })).geste, 'facture');
    assert.equal(prochaineAction(sav({ workflow_status: 'facture' })), null);
    assert.equal(prochaineAction(sav({ workflow_status: 'devis_envoye', projet: { etat: 'en_cours' } })).cle, 'projet');
    assert.equal(prochaineAction(sav({ workflow_status: 'realise', projet: { etat: 'chantier' } })).cle, 'facturer');
  });

  test('prochaineAction : le libellé de la carte tient en 16 caractères', () => {
    const cas = [
      { workflow_status: 'demande' }, { workflow_status: 'demande', sav_quotes: [{ status: 'brouillon' }] },
      { workflow_status: 'devis_envoye' }, { workflow_status: 'pieces_commandees' },
      { workflow_status: 'a_planifier' }, { workflow_status: 'a_planifier', parts_order_status: 'commande' },
      { workflow_status: 'planifie' }, { workflow_status: 'realise' }, { workflow_status: 'realise', invoiced_at: 'x' },
      { workflow_status: 'demande', projet: { etat: 'en_cours' } },
    ];
    cas.forEach((c) => {
      const a = prochaineAction(sav(c));
      assert.ok(a.court && a.court.length <= 16, `${a.cle} : ${a.court}`);
    });
  });

  test('motifAttente : en mots, null quand rien n’attend', () => {
    assert.equal(motifAttente(sav({ workflow_status: 'devis_envoye' })), 'accord du client attendu');
    assert.equal(motifAttente(sav({ workflow_status: 'pieces_commandees' })), 'pièces à commander');
    assert.equal(motifAttente(sav({ workflow_status: 'a_planifier' })), null);
  });

  test('joursDAttente : jours pleins depuis la création, sans objet une fois planifiée', () => {
    const now = new Date(2026, 11, 12, 9, 0);
    assert.equal(joursDAttente(sav({ workflow_status: 'demande', created_at: new Date(2026, 10, 25, 18, 0).toISOString() }), now), 17);
    assert.equal(joursDAttente(sav({ workflow_status: 'demande', created_at: new Date(2026, 11, 12, 8, 0).toISOString() }), now), 0);
    assert.equal(joursDAttente(sav({ workflow_status: 'planifie', created_at: '2026-11-25' }), now), null);
    assert.equal(joursDAttente(sav({ workflow_status: 'demande' }), now), null);
    assert.deepEqual([libelleAttente(null), libelleAttente(0), libelleAttente(1), libelleAttente(17)], [null, 'aujourd’hui', 'depuis hier', 'depuis 17 j']);
  });

  test('etapesDeFiche : une seule étape en cours ; pièces commandées = À planifier', () => {
    const e = etapesDeFiche(sav({ workflow_status: 'pieces_commandees' }));
    assert.deepEqual(e.map((x) => x.etat), ['passee', 'passee', 'en_cours', 'a_venir', 'a_venir']);
    assert.equal(etapesDeFiche(sav({ workflow_status: 'facture' })).every((x) => x.etat === 'passee'), true);
    assert.deepEqual(etapesDeFiche({ intervention_type: 'entretien', workflow_status: 'planifie' }), []);
  });
}

// ── Bloc « Chiffrage » de la fiche SAV ──
{
  const { sectionsChiffrage, resumesChiffrage } = await import('../src/lib/kanbanEntretienSav.js');
  const sav = (o) => ({ intervention_type: 'sav', ...o });

  test('sectionsChiffrage : ouvertes selon l’étape', () => {
    assert.deepEqual(sectionsChiffrage(sav({ workflow_status: 'demande' })), { pieces: false, devis: true, commande: false });
    assert.deepEqual(sectionsChiffrage(sav({ workflow_status: 'devis_envoye' })), { pieces: false, devis: true, commande: false });
    assert.deepEqual(sectionsChiffrage(sav({ workflow_status: 'pieces_commandees' })), { pieces: false, devis: false, commande: true });
    assert.deepEqual(sectionsChiffrage(sav({ workflow_status: 'a_planifier', parts_order_status: 'commande' })).commande, true);
    assert.deepEqual(sectionsChiffrage(sav({ workflow_status: 'planifie' })), { pieces: false, devis: false, commande: false });
  });

  test('resumesChiffrage : une ligne par section, pièces inconnues = pas de résumé', () => {
    const r = resumesChiffrage(sav({ workflow_status: 'demande' }));
    assert.deepEqual(r, { pieces: null, devis: 'Aucun devis', commande: 'Rien de noté' });
    assert.equal(resumesChiffrage(sav({}), { nbPieces: 0 }).pieces, 'Aucune pièce identifiée');
    assert.equal(resumesChiffrage(sav({}), { nbPieces: 2 }).pieces, '2 pièces identifiées');
    assert.equal(
      resumesChiffrage(sav({ sav_quotes: [{ quote_number: 'DEV-2026-0105', status: 'brouillon', created_at: '2026-12-01' }] })).devis,
      'DEV-2026-0105 · brouillon',
    );
    assert.equal(resumesChiffrage(sav({ sav_quotes: [{ status: 'refuse' }] })).devis, 'Devis refusé');
    assert.equal(resumesChiffrage(sav({ devis_status: 'envoye', devis_amount: 300 })).devis, 'Devis hors de l’outil · envoyé');
    assert.equal(resumesChiffrage(sav({ workflow_status: 'pieces_commandees' })).commande, 'Pièces à commander');
    assert.equal(resumesChiffrage(sav({ parts_order_status: 'commande' })).commande, 'Pièces commandées, pas encore reçues');
    assert.equal(resumesChiffrage(sav({ parts_order_status: 'recu' })).commande, 'Pièces reçues');
  });
}

{
  const { ORIGINES_SAV, libelleOrigine } = await import('../src/lib/kanbanEntretienSav.js');
  test('libelleOrigine : en mots, null si non renseignée', () => {
    assert.deepEqual(ORIGINES_SAV.map((o) => o.value), ['appel_client', 'entretien', 'autre']);
    assert.equal(libelleOrigine('entretien'), 'Constaté en entretien');
    assert.equal(libelleOrigine(null), null);
    assert.equal(libelleOrigine('inconnue'), 'inconnue');
  });
}
