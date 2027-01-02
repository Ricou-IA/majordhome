// scripts/historique-droits.test.mjs — le journal des droits, en phrases
// node --test scripts/historique-droits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { historiqueParJour } from '../src/lib/historiqueDroits.js';

let n = 1000;
const ligne = (genre, p = {}) => ({ id: (n -= 1), genre, fait_at: '2027-01-02T10:12:00Z', fait_par: 'k', fait_par_nom: 'Kevin', ...p });
const dit = (...lignes) => historiqueParJour(lignes).flatMap((j) => j.changements)
  .map((c) => [c.sujet, c.quoi, ...(c.avant !== undefined ? [`${c.avant} → ${c.apres}`] : []), ...c.precisions].join(' | '));

test('un droit : le profil, le droit, avant et après dans les mots de la grille', () => {
  assert.deepEqual(dit(
    ligne('droit', { profil: 'commercial', ressource: 'pipeline', action: 'view', avant: 'siens', apres: 'tous' }),
    ligne('droit', { profil: 'stagiaire', profil_nom: 'Stagiaire', ressource: 'clients', action: 'create', avant: 'tous', apres: 'aucun' }),
  ), ['Commercial | Leads : voir | Les siens → Tous', 'Stagiaire | Clients : créer | Oui → Non']);
});

test('profils : créé, renommé, désactivé, supprimé, droits d’origine', () => {
  assert.deepEqual(dit(
    ligne('profil_supprime', { profil: 'x', profil_nom: 'Alternant', avant: 'Alternant', apres: null, details: { modele: 'commercial', membres: ['Arthur', 'Zoé'] } }),
    ligne('profil_actif', { profil: 'x', profil_nom: 'Alternant', avant: 'oui', apres: 'non', details: { modele: 'commercial', membres: [] } }),
    ligne('profil_actif', { profil: 'x', profil_nom: 'Alternant', avant: 'non', apres: 'oui', details: { modele: 'commercial', membres: ['Arthur'] } }),
    ligne('profil_renomme', { profil: 'x', profil_nom: 'Alternant', avant: 'Apprenti', apres: 'Alternant' }),
    ligne('profil_cree', { profil: 'x', profil_nom: 'Apprenti', apres: 'commercial' }),
    ligne('origine', { profil: 'technicien', details: { reglages: [{ ressource: 'chantiers', action: 'view', avant: 'siens', apres: 'tous' }] } }),
  ), [
    'Alternant | Profil supprimé : les droits de « Commercial » s’appliquent | Membres concernés : Arthur, Zoé',
    'Alternant | Profil désactivé : les droits de « Commercial » s’appliquent',
    'Alternant | Profil réactivé | Membres concernés : Arthur',
    'Alternant | Profil renommé | Apprenti → Alternant',
    'Apprenti | Profil créé à partir de « Commercial »',
    'Technicien | Retour aux droits d’origine | Chantiers : voir, de « Les siens » à « Tous »',
  ]);
});

test('membres : rôle, leads, arrivée', () => {
  assert.deepEqual(dit(
    ligne('membre_profil', { membre_id: 'a', membre_nom: 'Arthur', avant: 'Stagiaire', apres: 'team_leader' }),
    ligne('membre_leads', { membre_id: 'a', membre_nom: 'Arthur', avant: 'non', apres: 'oui' }),
    ligne('membre_ajoute', { membre_id: 'a', membre_nom: 'Arthur', apres: 'commercial' }),
  ), ['Arthur | Rôle | Stagiaire → Responsable', 'Arthur | Suit des leads', 'Arthur | Ajouté à l’équipe : Commercial']);
});

test('quitter un profil maison s’écrit en deux temps et se lit en un', () => {
  const deux = (ecart, p = {}) => [
    ligne('membre_profil', { membre_id: 'a', membre_nom: 'Arthur', avant: 'commercial', apres: 'team_leader', fait_at: `2027-01-02T10:12:${ecart}Z` }),
    ligne('membre_profil', { membre_id: 'a', membre_nom: 'Arthur', avant: 'Stagiaire', apres: 'commercial', ...p }),
  ];
  assert.deepEqual(dit(...deux('02')), ['Arthur | Rôle | Stagiaire → Responsable']);
  assert.equal(dit(...deux('30')).length, 2, 'trente secondes : deux gestes');
  assert.equal(dit(...deux('02', { membre_id: 'b' })).length, 2, 'deux personnes');
  assert.equal(dit(...deux('02', { fait_par: 'z' })).length, 2, 'deux auteurs');
  // invité avec un profil maison : le compte naît commercial, puis reçoit son profil
  assert.deepEqual(dit(
    ligne('membre_profil', { membre_id: 'a', membre_nom: 'Arthur', avant: 'commercial', apres: 'Stagiaire', fait_at: '2027-01-02T10:12:03Z' }),
    ligne('membre_ajoute', { membre_id: 'a', membre_nom: 'Arthur', apres: 'commercial' }),
  ), ['Arthur | Ajouté à l’équipe : Stagiaire']);
});

test('jours à l’heure de Paris, auteur ou genre inconnu jamais masqué', () => {
  const jours = historiqueParJour([
    ligne('membre_leads', { membre_id: 'a', membre_nom: 'A', apres: 'oui', fait_at: '2027-01-02T23:30:00Z' }),
    ligne('nouveau_genre', { profil: 'commercial', fait_at: '2027-01-02T22:30:00Z', fait_par_nom: null }),
  ]);
  assert.deepEqual(jours.map((j) => j.jour), ['dimanche 3 janvier 2027', 'samedi 2 janvier 2027']);
  assert.equal(jours[0].changements[0].heure, '00:30');
  assert.deepEqual([jours[1].changements[0].auteur, jours[1].changements[0].quoi], ['Auteur inconnu', 'nouveau_genre']);
  assert.deepEqual(historiqueParJour(null), []);
});

test('chaque genre écrit par la base a sa phrase', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20270112_1_droits_historique.sql', import.meta.url), 'utf8');
  const genres = sql.match(/CHECK \(genre IN \(([^)]+)\)/)[1].match(/'([a-z_]+)'/g).map((g) => g.slice(1, -1));
  assert.equal(genres.length, 9);
  for (const g of genres) assert.notEqual(historiqueParJour([ligne(g, { profil: 'commercial', membre_id: 'a', ressource: 'pipeline', action: 'view', apres: 'tous' })])[0].changements[0].quoi, g, g);
});
