// node --test scripts/aides-calcul-edge.test.mjs — edge `aides-calcul` : règles pures et garde des revenus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GESTES_AUTORISES, gestesExposes, lireDemande, construireSituation, resultatDepuisAides, lireReponseMoteur,
} from '../supabase/functions/aides-calcul/regles.js';
import { MESSAGES_AIDES } from '../src/lib/aides/demande.js';

const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8');
const PAC = 'gestes.chauffage.PAC.air-eau';
const corps = (extra = {}) => ({
  geste: PAC,
  reponses: { [`${PAC}.CEE.Etas`]: "'au moins 140 %'" },
  code_insee: '81099',
  type_logement: 'maison',
  surface: 110,
  annee_construction: 1980,
  residence_principale: true,
  personnes: 3,
  revenu: 24000,
  remplace_chaudiere_fossile: true,
  cout_ttc: 15000,
  ...extra,
});
const GAILLAC = { code: '81099', codeDepartement: '81', codeRegion: '76' };

test('lireDemande accepte une demande complète, revenu nul compris', () => {
  assert.equal(lireDemande(corps(), 2026).erreur, null);
  const { demande, erreur } = lireDemande(corps({ revenu: 0 }), 2026);
  assert.equal(erreur, null);
  assert.equal(demande.revenu, 0);
});

test('lireDemande refuse une demande incomplète ou hors des travaux autorisés', () => {
  const refuses = {
    'surface nulle': { surface: 0 },
    'surface négative': { surface: -10 },
    'surface en texte': { surface: '110' },
    'aucune personne': { personnes: 0 },
    'personnes non entières': { personnes: 2.5 },
    'revenu négatif': { revenu: -1 },
    'revenu absent': { revenu: undefined },
    'revenu nul au sens de null': { revenu: null },
    'année absente': { annee_construction: null },
    'année future': { annee_construction: 2027 },
    'geste hors liste': { geste: 'gestes.isolation.rampants' },
    'code INSEE faux': { code_insee: '8109' },
    'code INSEE avec chemin': { code_insee: '81099/../x' },
    'type de logement inconnu': { type_logement: 'bureau' },
    'coût négatif': { cout_ttc: -5 },
    'résidence principale non dite': { residence_principale: undefined },
    'chauffage remplacé non dit': { remplace_chaudiere_fossile: 'oui' },
    'réponse à un autre geste': { reponses: { 'gestes.chauffage.PAC.géo.CEE.Etas': "'au moins 170 %'" } },
    'réponse qui écrase le ménage': { reponses: { 'ménage.revenu': '0' } },
    'réponse non textuelle': { reponses: { [`${PAC}.CEE.Etas`]: 4 } },
    'réponses absentes': { reponses: null },
  };
  for (const [cas, extra] of Object.entries(refuses)) {
    const r = lireDemande(corps(extra), 2026);
    assert.equal(r.demande, null, cas);
    assert.equal(typeof r.erreur, 'string', cas);
  }
  assert.equal(lireDemande(null, 2026).demande, null);
});

test('lireDemande : codes INSEE corses et coût absent acceptés', () => {
  assert.equal(lireDemande(corps({ code_insee: '2A004' }), 2026).erreur, null);
  assert.equal(lireDemande(corps({ cout_ttc: null }), 2026).demande.cout_ttc, null);
});

test('construireSituation : maison de Gaillac, clés du moteur au format attendu', () => {
  const { demande } = lireDemande(corps(), 2026);
  assert.deepEqual(construireSituation(demande, GAILLAC, 2026), {
    "parcours d'aide": "'rénovation énergétique'",
    'vous.propriétaire.statut': "'propriétaire'",
    'ménage.commune': '"81099"',
    'ménage.code département': '"81"',
    'ménage.code région': '"76"',
    'ménage.personnes': 3,
    'ménage.revenu': 24000,
    'logement.commune': '"81099"',
    'logement.code département': '"81"',
    'logement.code région': '"76"',
    'logement.surface': 110,
    'logement.type': "'maison'",
    'logement.période de construction': "'au moins 15 ans'",
    'logement.propriétaire occupant': 'oui',
    'logement.résidence principale propriétaire': 'oui',
    'logement.résidence principale locataire': 'oui',
    'CEE.projet.remplacement chaudière thermique': 'oui',
    [`${PAC}.CEE.Etas`]: "'au moins 140 %'",
  });
});

test('construireSituation : réponses recopiées telles quelles, le SCOP « 4 » reste un nombre nu', () => {
  const geste = 'gestes.chauffage.PAC.air-air';
  const { demande } = lireDemande(corps({ geste, reponses: { [`${geste}.CEE.SCOP`]: '4' } }), 2026);
  assert.equal(construireSituation(demande, GAILLAC, 2026)[`${geste}.CEE.SCOP`], '4');
});

test('construireSituation : hors résidence principale, sans chaudière remplacée', () => {
  const { demande } = lireDemande(corps({ residence_principale: false, remplace_chaudiere_fossile: false }), 2026);
  const s = construireSituation(demande, GAILLAC, 2026);
  for (const cle of ['propriétaire occupant', 'résidence principale propriétaire', 'résidence principale locataire']) {
    assert.equal(s[`logement.${cle}`], 'non', cle);
  }
  assert.equal(s['CEE.projet.remplacement chaudière thermique'], 'non');
});

test('construireSituation : les quatre périodes de construction', () => {
  const periode = (annee) => construireSituation(lireDemande(corps({ annee_construction: annee }), 2026).demande, GAILLAC, 2026)['logement.période de construction'];
  assert.equal(periode(2026), "'moins de 2 ans'");
  assert.equal(periode(2025), "'moins de 2 ans'");
  assert.equal(periode(2024), "'de 2 à 10 ans'");
  assert.equal(periode(2016), "'de 10 à 15 ans'");
  assert.equal(periode(2011), "'au moins 15 ans'");
});

const aide = (suffixe, montant, extra = {}) => ({
  cle: `${PAC}.${suffixe}`, libelle: suffixe, montant, reference: 'BAR-TH-171 vA91-6', dateBareme: '2026-12-11', origine: 'cours', reserve: null, indetermine: false, ...extra,
});

test('resultatDepuisAides : le Coup de pouce remplace le CEE, avec sa réserve et la fiche du CEE', () => {
  const r = resultatDepuisAides([
    aide('MPR', null, { reserve: 'Fermée depuis le 10/12/2026.', reference: 'Décret' }),
    aide('Coup de pouce', 8227.2, { reserve: 'Appareil agréé.', reference: 'Arrêté du 8 décembre 2026' }),
    aide('CEE', null, { reserve: 'Le Coup de pouce se substitue.' }),
  ], 'modeste');
  assert.deepEqual(r.cee, { montant: 8227.2, motif: null, coup_de_pouce: true, fiche: 'BAR-TH-171', date_bareme: '2026-12-11', conditions: 'Appareil agréé.' });
  assert.deepEqual(r.maprimerenov, { montant: null, motif: 'Fermée depuis le 10/12/2026.' });
  assert.equal(r.classe, 'modeste');
});

test('resultatDepuisAides : CEE de droit commun quand le Coup de pouce ne joue pas', () => {
  const r = resultatDepuisAides([
    aide('MPR', null, { reserve: 'x' }), aide('Coup de pouce', null, { reserve: 'Pas de chaudière remplacée.' }), aide('CEE', 709.02, { reserve: 'Cours fixé.' }),
  ], 'supérieure');
  assert.equal(r.cee.montant, 709.02);
  assert.equal(r.cee.coup_de_pouce, false);
  assert.equal(r.cee.conditions, 'Cours fixé.');
});

test('resultatDepuisAides : aucun montant → null et le motif du CEE, jamais 0', () => {
  const r = resultatDepuisAides([
    aide('MPR', null, { reserve: 'x' }), aide('Coup de pouce', null, { reserve: 'cdp' }), aide('CEE', null, { reserve: 'Logement d’au moins 2 ans.' }),
  ], 'modeste');
  assert.equal(r.cee.montant, null);
  assert.equal(r.cee.motif, 'Logement d’au moins 2 ans.');
  assert.equal(r.cee.conditions, null);
  assert.equal(resultatDepuisAides([], 'modeste').cee.montant, null);
  assert.ok(resultatDepuisAides([], 'modeste').cee.motif, 'un montant vide a toujours un motif');
});

test('lireReponseMoteur : réussite, refus motivé, panne', () => {
  assert.deepEqual(lireReponseMoteur(200, { data: [1], error: null }), { data: [1], code: null, detail: null });
  assert.deepEqual(lireReponseMoteur(422, { data: null, error: 'Situation incomplète' }), { data: null, code: 'moteur_refus', detail: 'Situation incomplète' });
  const panne = { data: null, code: 'moteur_indisponible', detail: null };
  assert.deepEqual(lireReponseMoteur(401, { data: null, error: 'secret absent ou invalide' }), panne);
  assert.deepEqual(lireReponseMoteur(500, { data: null, error: 'x' }), panne);
  assert.deepEqual(lireReponseMoteur(200, null), panne);
  assert.deepEqual(lireReponseMoteur(200, { data: null, error: null }), panne);
});

test('gestesExposes : les six travaux du devis, dans l’ordre d’Arpet, rien d’autre', () => {
  const tous = [{ cle: 'gestes.isolation.rampants', questions: [] }, ...[...GESTES_AUTORISES].reverse().map((cle) => ({ cle, libelle: cle, questions: [] }))];
  assert.equal(GESTES_AUTORISES.length, 6);
  assert.deepEqual(gestesExposes(tous).map((g) => g.cle), [...GESTES_AUTORISES]);
  assert.deepEqual(gestesExposes(null), []);
});

test('edge : jeton exigé, codes traduits à l’écran, corps jamais journalisé', () => {
  const source = lire('supabase/functions/aides-calcul/index.ts');
  assert.match(lire('supabase/config.toml'), /\[functions\.aides-calcul\]\r?\nverify_jwt = true/);
  const codes = new Set([...source.matchAll(/refus\("([a-z_]+)"/g)].map((m) => m[1]));
  for (const code of ['module_ferme', 'droit_requis', 'demande_invalide', 'commune_inconnue']) assert.ok(codes.has(code), code);
  for (const code of [...codes, 'moteur_indisponible', 'moteur_refus']) assert.ok(code in MESSAGES_AIDES, `code « ${code} » sans message`);
  for (const [ligne] of source.matchAll(/console\.\w+\(.*/g)) {
    assert.doesNotMatch(ligne, /body|demande|situation|revenu|detail|erreur\b/, `journal à vérifier : ${ligne}`);
  }
});
