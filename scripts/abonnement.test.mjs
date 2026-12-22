import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  jourMois, euros, accesFerme, actionAbonnement, bandeauAbonnement, ecranFerme, resumeAbonnement, messageAbonnement,
} from '../src/lib/abonnement.js';
import { modulesVisibles } from '../src/lib/modules.js';

const essai = (reste) => ({ etat: 'essai', acces: true, en_service: true, dernier_jour: '2027-01-14', jours_restants: reste });

test('dates et prix', () => {
  assert.equal(jourMois('2027-03-01'), '1er mars');
  assert.equal(jourMois('2027-01-14'), '14 janvier');
  assert.equal(jourMois(null), '');
  assert.match(euros(4900), /^49\s€$/);
  assert.match(euros(4950), /^49,50\s€$/);
});

test('jamais fermé sans refus explicite de la base', () => {
  for (const e of [undefined, null, {}, { acces: true }]) assert.equal(accesFerme(e), false);
  assert.equal(accesFerme({ acces: false }), true);
});

test('bandeau : sept derniers jours, administrateur, une fois en service', () => {
  assert.equal(bandeauAbonnement(essai(8), true), null);
  assert.equal(bandeauAbonnement(essai(7), true).texte, 'Votre mois offert se termine le 14 janvier.');
  assert.equal(bandeauAbonnement(essai(0), true).action, 'souscrire');
  assert.equal(bandeauAbonnement(essai(3), false), null);
  assert.equal(bandeauAbonnement({ ...essai(3), en_service: false }, true), null);
  assert.equal(bandeauAbonnement({ etat: 'paiement_refuse', acces: true, en_service: true }, true).action, 'gerer');
  assert.equal(bandeauAbonnement({ etat: 'abonne', acces: true, en_service: true }, true), null);
  assert.equal(bandeauAbonnement(undefined, true), null);
});

test('écran fermé : l’administrateur peut rouvrir, le membre demande', () => {
  assert.equal(ecranFerme({ etat: 'termine' }, true).action, 'souscrire');
  assert.equal(ecranFerme({ etat: 'resilie' }, true).titre, 'Votre abonnement est terminé');
  assert.equal(ecranFerme({ etat: 'paiement_refuse' }, true).action, 'gerer');
  assert.equal(ecranFerme({ etat: 'termine' }, false).action, null);
});

test('page : action et texte de chaque état', () => {
  const action = (etat) => actionAbonnement({ etat });
  assert.deepEqual(['essai', 'termine', 'resilie', 'abonne', 'paiement_refuse', 'client', 'test', 'ouvert'].map(action),
    ['souscrire', 'souscrire', 'souscrire', 'gerer', 'gerer', null, null, null]);
  assert.equal(resumeAbonnement({ etat: 'abonne', prochain_paiement: '2027-02-15' }).texte, 'Prochain paiement le 15 février.');
  assert.match(resumeAbonnement({ etat: 'abonne', fin_abonnement: '2027-04-06' }).texte, /jusqu’au 6 avril/);
  assert.match(resumeAbonnement({ etat: 'paiement_refuse', acces: true, fermeture_le: '2027-03-01' }).texte, /ferme le 1er mars/);
  assert.doesNotMatch(resumeAbonnement({ etat: 'paiement_refuse', acces: false, fermeture_le: '2027-03-01' }).texte, /ferme le/);
  assert.match(messageAbonnement('inconnu'), /Réessayez/);
});

test('tuile Abonnement : masquée tant que l’appelant ne la demande pas, et pour un non-admin', () => {
  const tuiles = (ctx) => modulesVisibles({}, ctx).flatMap((m) => m.tiles.map((t) => t.key));
  assert.ok(!tuiles({ isOrgAdmin: true }).includes('abonnement'));
  assert.ok(tuiles({ isOrgAdmin: true, abonnement: true }).includes('abonnement'));
  assert.ok(!tuiles({ isOrgAdmin: false, abonnement: true }).includes('abonnement'));
});
