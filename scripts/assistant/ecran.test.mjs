// Tests des règles de la page Assistant (src/lib/assistant/ecran.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  peutOuvrirAssistant, iaFermee, libelleLignes, precedentsDeLaPage, libellePrixQuestion, ongletActif, ONGLETS,
  reponseDepuisErreur, compteurQuestion, libelleCarte, natureDeReponse, resumeDeQuestion, libelleSignalement,
  COMMENTAIRE_MAX, creerVerrou, texteErreurBase,
} from '../../src/lib/assistant/ecran.js';

const OUVERT = { modules: { ia_service: true } };

test('peutOuvrirAssistant : administrateur ET module ouvert', () => {
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: true, settings: OUVERT }), true);
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: false, settings: OUVERT }), false);
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: true, settings: {} }), false);
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: true, settings: { modules: { ia_service: 'true' } } }), false);
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: true, settings: { modules: { exploration_base: true } } }), false);
  assert.equal(peutOuvrirAssistant({ isOrgAdmin: true, settings: null }), false);
  assert.equal(peutOuvrirAssistant({}), false);
});

test('iaFermee : le module ia_service', () => {
  assert.equal(iaFermee(OUVERT), false);
  assert.equal(iaFermee({ modules: { exploration_base: true } }), true);
  assert.equal(iaFermee(null), true);
});

test('libelleLignes : les cinq libellés, au caractère près', () => {
  assert.equal(libelleLignes({ total: 0, plus: false, affichees: 0 }), 'Aucune ligne');
  assert.equal(libelleLignes({ total: 1, plus: false, affichees: 1 }), '1 ligne');
  assert.equal(libelleLignes({ total: 38, plus: false, affichees: 38 }), '38 lignes');
  assert.equal(libelleLignes({ total: 312, plus: false, affichees: 200 }), '200 premières lignes sur 312');
  assert.equal(libelleLignes({ total: 500, plus: true, affichees: 200 }), '200 premières lignes sur plus de 500');
  assert.equal(libelleLignes({ total: 200, plus: false, affichees: 200 }), '200 lignes');
  assert.equal(libelleLignes({}), 'Aucune ligne');
});

test('precedentsDeLaPage : les six derniers identifiants, dans l’ordre des questions', () => {
  const page = Array.from({ length: 9 }, (_, i) => ({ question_id: `q${i}` }));
  assert.deepEqual(precedentsDeLaPage(page), ['q3', 'q4', 'q5', 'q6', 'q7', 'q8']);
  assert.deepEqual(precedentsDeLaPage([{ question_id: 'a' }, { question_id: null }, {}, { question_id: 'b' }]), ['a', 'b']);
  // un rejeu remet sa question en dernier : c'est sur elle que la suivante s'appuie
  assert.deepEqual(precedentsDeLaPage([{ question_id: 'a' }, { question_id: 'b' }, { question_id: 'c' }, { question_id: 'b' }]), ['a', 'c', 'b']);
  assert.deepEqual(precedentsDeLaPage(undefined), []);
});

test('libellePrixQuestion : rien tant que le prix n’est pas mesuré', () => {
  assert.equal(libellePrixQuestion(0), '');
  assert.equal(libellePrixQuestion(undefined), '');
  assert.equal(libellePrixQuestion(-3), '');
  assert.equal(libellePrixQuestion(4), '≈ 4 crédits');
});

test('ongletActif : historique par défaut', () => {
  assert.deepEqual(ONGLETS.map((o) => o.id), ['historique', 'signalements']);
  assert.equal(ongletActif('signalements'), 'signalements');
  assert.equal(ongletActif('historique'), 'historique');
  assert.equal(ongletActif('autre'), 'historique');
  assert.equal(ongletActif(null), 'historique');
});

test('reponseDepuisErreur : une requête refusée par la base reste une réponse, montrée et signalable', () => {
  const data = { question_id: 'q1', question: 'Q ?', comprehension: 'Compris', requete: 'select 1', erreur: '42703 : column … does not exist' };
  assert.deepEqual(reponseDepuisErreur({ code: 'requete_en_erreur', data }), { ...data, code: 'requete_en_erreur' });
  assert.deepEqual(reponseDepuisErreur({ code: 'delai_depasse', data: { ...data, erreur: null } }), { ...data, erreur: null, code: 'delai_depasse' });
  assert.equal(reponseDepuisErreur({ code: 'credits_epuises', data: null }), null);
  assert.equal(reponseDepuisErreur({ code: 'requete_en_erreur', data: {} }), null, 'sans question : un simple message');
  // rangement raté après règlement : la réponse est montrée quand même (question_id nul, non signalable)
  const nonGardee = { question_id: null, non_gardee: true, question: 'Q ?', comprehension: 'C', requete: 'select 1', erreur: 'x' };
  assert.deepEqual(reponseDepuisErreur({ code: 'requete_en_erreur', data: nonGardee }), { ...nonGardee, code: 'requete_en_erreur' });
  assert.equal(reponseDepuisErreur(null), null);
});

test('compteurQuestion : affiché à partir de 400 caractères', () => {
  assert.equal(compteurQuestion(''), null);
  assert.equal(compteurQuestion('a'.repeat(399)), null);
  assert.deepEqual(compteurQuestion('a'.repeat(400)), { texte: '400 / 500', depasse: false });
  assert.deepEqual(compteurQuestion('a'.repeat(501)), { texte: '501 / 500', depasse: true });
});

test('libelleCarte : « Bêta » et la date de la carte quand elle est connue', () => {
  assert.equal(libelleCarte('2026-12-04'), 'Bêta · carte de la base du 04/12');
  assert.equal(libelleCarte(undefined), 'Bêta');
  assert.equal(libelleCarte('n’importe quoi'), 'Bêta');
});

test('natureDeReponse : erreur de la base, impossible, résultat', () => {
  assert.equal(natureDeReponse({ code: 'requete_en_erreur', question_id: 'x' }), 'erreur');
  assert.equal(natureDeReponse({ impossible: true, raison: 'pas de donnée' }), 'impossible');
  assert.equal(natureDeReponse({ impossible: false, lignes: [] }), 'resultat');
  assert.equal(natureDeReponse(null), 'resultat');
});

test('resumeDeQuestion : ce que l’historique dit d’une question gardée', () => {
  assert.equal(resumeDeQuestion({ impossible: true }), 'Sans réponse');
  assert.equal(resumeDeQuestion({ erreur: '42703 : colonne inconnue' }), 'Requête en erreur');
  assert.equal(resumeDeQuestion({ nb_lignes: 0 }), 'Aucune ligne');
  assert.equal(resumeDeQuestion({ nb_lignes: 1 }), '1 ligne');
  assert.equal(resumeDeQuestion({ nb_lignes: 38 }), '38 lignes');
  assert.equal(resumeDeQuestion({ nb_lignes: 500, plus: true }), 'Plus de 500 lignes');
  // nombre inconnu (question gardée sans résultat compté) : rien, jamais « Aucune ligne »
  assert.equal(resumeDeQuestion({ nb_lignes: null }), '');
  assert.equal(resumeDeQuestion(null), '');
});

test('libelleSignalement : état d’un signalement, en clair', () => {
  assert.equal(libelleSignalement('ouvert'), 'À traiter');
  assert.equal(libelleSignalement('traite'), 'Traité');
  assert.equal(libelleSignalement('autre'), 'À traiter');
});

test('creerVerrou : un seul envoi à la fois, quel que soit le rendu', () => {
  const verrou = creerVerrou();
  assert.equal(verrou.prendre(), true);
  assert.equal(verrou.prendre(), false, 'second clic avant la réponse : refusé');
  verrou.rendre();
  assert.equal(verrou.prendre(), true);
});

test('COMMENTAIRE_MAX : ce que la base garde d’un signalement', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261204_2_assistant_base.sql', import.meta.url), 'utf8');
  assert.match(migration, new RegExp(`left\\(btrim\\(coalesce\\(p_commentaire, ''\\)\\), ${COMMENTAIRE_MAX}\\)`));
});

test('texteErreurBase : un code devient sa phrase, un message de la base reste tel quel', () => {
  assert.equal(texteErreurBase('requete_refusee'), 'La requête proposée a été refusée.');
  assert.equal(texteErreurBase('42703 : column x does not exist'), '42703 : column x does not exist');
  assert.equal(texteErreurBase(null), '');
});
