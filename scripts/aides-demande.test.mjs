// node --test scripts/aides-demande.test.mjs — formulaire « Calculer les aides » (src/lib/aides/demande.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAUFFAGES_REMPLACES, gestesDeFamille, demandeInitiale, manqueDemande, corpsDeDemande, communesDuCodePostal, messageAides,
  communeConnue, lireMontant, reduireAides, etatInitialAides, reprendreSaisie, saisieAEcrire,
} from '../src/lib/aides/demande.js';
import { GESTES_AUTORISES } from '../supabase/functions/aides-calcul/regles.js';

const PAC = 'gestes.chauffage.PAC.air-eau';
const QUESTIONS = [{ cle: `${PAC}.CEE.Etas`, libelle: 'Efficacité', possibilites: [] }];
const rempli = (extra = {}) => ({
  geste: PAC, reponses: { [`${PAC}.CEE.Etas`]: "'au moins 140 %'" }, code_postal: '81600', code_insee: '81099', type_logement: 'maison',
  surface: '110', annee_construction: '1980', residence_principale: true, personnes: '3', revenu: '24 000', chauffage_remplace: 'fioul', ...extra,
});

test('gestesDeFamille : les travaux proposés suivent le type de devis', () => {
  const insert = 'gestes.chauffage.bois.foyer et insert';
  assert.deepEqual(gestesDeFamille('chauffage_pac'), [PAC, 'gestes.chauffage.PAC.géo']);
  assert.deepEqual(gestesDeFamille('climatisation'), ['gestes.chauffage.PAC.air-air']);
  assert.deepEqual(gestesDeFamille('poele_granules'), ['gestes.chauffage.bois.poêle.à granulés', insert]);
  assert.deepEqual(gestesDeFamille('poele_bois'), ['gestes.chauffage.bois.poêle.à bûches', insert]);
  assert.deepEqual([...gestesDeFamille('autre')].sort(), [...GESTES_AUTORISES].sort(), 'mêmes six travaux que l’edge');
  assert.equal(gestesDeFamille(undefined).length, 6);
});

test('demandeInitiale : le client avant le lead, le foyer et la performance restent à saisir', () => {
  const client = { postal_code: '81600', city: 'Gaillac', housing_type: 'appartement', surface: 62, construction_year: 1975 };
  const lead = { postal_code: '31000', city: 'Toulouse', housing_type: 'maison', surface: 200 };
  const d = demandeInitiale({ client, lead, famille: 'climatisation' });
  assert.equal(d.geste, 'gestes.chauffage.PAC.air-air');
  assert.equal(d.code_postal, '81600');
  assert.equal(d.ville, 'Gaillac');
  assert.equal(d.type_logement, 'appartement');
  assert.equal(d.surface, '62');
  assert.equal(d.annee_construction, '1975');
  assert.equal(d.revenu, '');
  assert.equal(d.personnes, '');
  assert.equal(d.chauffage_remplace, '');
  assert.deepEqual(d.reponses, {});
});

test('demandeInitiale : sans client, le lead ; sans rien, des champs vides', () => {
  assert.equal(demandeInitiale({ client: null, lead: { postal_code: '31000', city: 'Toulouse' }, famille: 'poele_bois' }).code_postal, '31000');
  const vide = demandeInitiale({ client: null, lead: null, famille: 'chauffage_pac' });
  assert.equal(vide.code_postal, '');
  assert.equal(vide.surface, '');
  assert.equal(vide.type_logement, '');
  assert.equal(vide.geste, PAC);
  assert.equal(demandeInitiale({ famille: undefined }).geste, '', 'type de devis inconnu : on ne choisit pas une pompe à chaleur d’office');
});

test('manqueDemande : nomme le premier champ manquant, dans l’ordre de l’écran', () => {
  assert.equal(manqueDemande(rempli(), QUESTIONS), null);
  assert.equal(manqueDemande(rempli({ revenu: '0' }), QUESTIONS), null, 'un revenu de 0 est une réponse');
  const cas = [
    [{ geste: '' }, /travaux/], [{ code_insee: '' }, /commune/], [{ type_logement: '' }, /logement/], [{ surface: '' }, /surface/],
    [{ surface: '0' }, /surface/], [{ annee_construction: '' }, /année/], [{ personnes: '' }, /personnes/], [{ personnes: '2,5' }, /personnes/],
    [{ revenu: '' }, /revenu/], [{ revenu: 'abc' }, /revenu/], [{ chauffage_remplace: '' }, /chauffage remplacé/], [{ reponses: {} }, /performance/],
  ];
  for (const [extra, attendu] of cas) assert.match(manqueDemande(rempli(extra), QUESTIONS) ?? '', attendu, JSON.stringify(extra));
  assert.match(manqueDemande(rempli({ code_insee: '', revenu: '' }), QUESTIONS), /commune/);
});

test('corpsDeDemande : nombres, chaudière individuelle fossile, réponses du seul geste choisi, aucune identité', () => {
  const form = rempli({ ville: 'Gaillac', reponses: { [`${PAC}.CEE.Etas`]: "'au moins 140 %'", 'gestes.chauffage.PAC.géo.CEE.Etas': 'x' } });
  assert.deepEqual(corpsDeDemande(form, QUESTIONS, 15000), {
    geste: PAC, reponses: { [`${PAC}.CEE.Etas`]: "'au moins 140 %'" }, code_insee: '81099', type_logement: 'maison', surface: 110,
    annee_construction: 1980, residence_principale: true, personnes: 3, revenu: 24000, remplace_chaudiere_fossile: true, cout_ttc: 15000,
  });
  const fossiles = CHAUFFAGES_REMPLACES.filter((c) => corpsDeDemande(rempli({ chauffage_remplace: c.valeur }), QUESTIONS, 1).remplace_chaudiere_fossile);
  assert.deepEqual(fossiles.map((c) => c.valeur), ['fioul', 'gaz', 'charbon'], 'le chauffage collectif n’ouvre pas le Coup de pouce');
  assert.equal(CHAUFFAGES_REMPLACES.length, 5);
});

test('communesDuCodePostal : toutes les communes, sans choisir à la place de l’utilisateur', async () => {
  let url = '';
  const faux = async (u) => { url = u; return { ok: true, json: async () => [{ nom: 'Gaillac', code: '81099' }, { nom: 'Rivières', code: '81225' }] }; };
  const r = await communesDuCodePostal('81600', faux);
  assert.match(url, /codePostal=81600/);
  assert.deepEqual(r, { data: [{ nom: 'Gaillac', code: '81099' }, { nom: 'Rivières', code: '81225' }], error: null });
});

test('communesDuCodePostal : code postal faux, aucune commune, panne', async () => {
  let appels = 0;
  const vide = async () => { appels += 1; return { ok: true, json: async () => [] }; };
  assert.deepEqual(await communesDuCodePostal('816', vide), { data: [], error: null });
  assert.equal(appels, 0, 'un code postal incomplet n’appelle personne');
  assert.deepEqual(await communesDuCodePostal('99999', vide), { data: [], error: null });
  for (const panne of [async () => { throw new Error('réseau'); }, async () => ({ ok: false, status: 503 })]) {
    const r = await communesDuCodePostal('81600', panne);
    assert.equal(r.data, null);
    assert.ok(r.error);
  }
});

test('messageAides : le motif du moteur est montré, une panne ne se confond pas avec un refus', () => {
  assert.equal(messageAides({ message: 'moteur_refus', detail: 'Situation incomplète.' }), 'Situation incomplète.');
  assert.equal(messageAides({ message: 'moteur_indisponible' }), 'Le calcul des aides ne répond pas. Réessayez dans un instant.');
  assert.equal(messageAides({ message: 'commune_inconnue' }), 'Commune introuvable : choisissez-la dans la liste.');
  assert.ok(messageAides({ message: 'inattendu' }));
});

test('communeConnue : la seule du code postal, sinon celle dont Arpet connaît le nom, sinon rien', () => {
  const [gaillac, senouillac, saint] = [{ nom: 'Gaillac', code: '81099' }, { nom: 'Senouillac', code: '81283' }, { nom: 'Saint-Étienne-de-Vionan', code: '81254' }];
  assert.equal(communeConnue([gaillac], ''), '81099');
  assert.equal(communeConnue([gaillac, senouillac], 'GAILLAC'), '81099');
  assert.equal(communeConnue([gaillac, saint], 'saint etienne de vionan'), '81254');
  assert.equal(communeConnue([gaillac, senouillac], 'Gail'), '', 'un nom approchant ne suffit pas');
  assert.equal(communeConnue([gaillac, senouillac], ''), '');
  assert.equal(communeConnue([], 'Gaillac'), '');
});

test('lireMontant : montant corrigé à la main', () => {
  assert.equal(lireMontant('3 545,50 €'), 3545.5);
  assert.equal(lireMontant('8227.2'), 8227.2);
  for (const vide of ['', '0', 'abc', '-20', null]) assert.equal(lireMontant(vide), null, String(vide));
});

test('reduireAides : le résultat propose son montant, changer un champ l’efface', () => {
  const resultat = { cee: { montant: 8227.2, fiche: 'BAR-TH-171' } };
  let e = etatInitialAides(rempli());
  e = reduireAides(e, { type: 'resultat', resultat });
  assert.equal(e.montant, '8227,20');
  e = reduireAides(e, { type: 'montant', montant: '8000' });
  assert.equal(e.montant, '8000');
  assert.equal(e.resultat, resultat, 'corriger le montant garde le résultat');
  e = reduireAides(e, { type: 'champ', patch: { surface: '90' } });
  assert.equal(e.form.surface, '90');
  assert.equal(e.resultat, null);
  assert.equal(e.montant, '');
  assert.equal(reduireAides(e, { type: 'resultat', resultat: { cee: { montant: null } } }).montant, '');
});

test('reduireAides : une erreur garde la saisie, un autre code postal oublie la commune', () => {
  let e = reduireAides(etatInitialAides(rempli({ ville: 'Gaillac' })), { type: 'erreur', erreur: 'Panne' });
  assert.equal(e.erreur, 'Panne');
  assert.equal(e.form.revenu, '24 000');
  e = reduireAides(e, { type: 'champ', patch: { code_postal: '31000' } });
  assert.deepEqual([e.erreur, e.form.code_insee, e.form.ville], [null, '', '']);
});

test('point de milliers : « 32.000 » vaut trente-deux mille, un point décimal reste décimal', () => {
  const revenu = (saisie) => corpsDeDemande(rempli({ revenu: saisie }), [], 1000).revenu;
  assert.equal(revenu('32.000'), 32000);
  assert.equal(revenu('1.250.000 €'), 1250000);
  assert.equal(revenu('32 000,50'), 32000.5);
  assert.equal(corpsDeDemande(rempli({ surface: '110.5' }), [], 1000).surface, 110.5);
  assert.equal(lireMontant('3.545'), 3545);
  assert.equal(lireMontant('3.545,00'), 3545);
  assert.equal(lireMontant('8227.2'), 8227.2);
});

test('code postal écrit « 81 600 » : lu sans l’espace, de la fiche comme à la saisie', () => {
  assert.equal(demandeInitiale({ client: { postal_code: '81 600' } }).code_postal, '81600');
  assert.equal(reduireAides(etatInitialAides(rempli()), { type: 'champ', patch: { code_postal: '31 000' } }).form.code_postal, '31000');
});

test('reprendreSaisie : la saisie gardée avec le devis revient entière, revenu compris', () => {
  const initiale = demandeInitiale({ client: { postal_code: '82440', city: 'Réalville' }, famille: 'chauffage_pac' });
  const gardee = rempli({ ville: 'Gaillac', revenu: '32000' });
  assert.deepEqual(reprendreSaisie(JSON.parse(JSON.stringify(gardee)), initiale), gardee);
  assert.deepEqual(reprendreSaisie(null, initiale), initiale);
  assert.deepEqual(reprendreSaisie(undefined, initiale), initiale);
});

test('reprendreSaisie : une saisie abîmée ne casse pas la fenêtre', () => {
  const initiale = demandeInitiale({ famille: 'chauffage_pac' });
  const r = reprendreSaisie({ revenu: 32000, surface: '110', reponses: null, residence_principale: 'non', inconnu: 'x' }, initiale);
  assert.equal(r.surface, '110');
  assert.deepEqual([r.revenu, r.reponses, r.residence_principale], ['', {}, true], 'un type inattendu garde la valeur de départ');
  assert.equal('inconnu' in r, false);
  assert.deepEqual(reprendreSaisie([1], initiale), initiale);
});

test('saisieAEcrire : gardée avec la prime, effacée quand la prime est retirée', () => {
  const travaux = { line_type: 'product', reference: 'X', unit_price_ht: 14000, tva_rate: 5.5 };
  const prime = { line_type: 'product', reference: 'BAR-TH-171', unit_price_ht: -6000, tva_rate: 0 };
  const ajoutee = rempli();
  assert.equal(saisieAEcrire({ lines: [travaux, prime], ajoutee, peutExister: true }), ajoutee);
  assert.equal(saisieAEcrire({ lines: [travaux, prime], ajoutee: null, peutExister: true }), undefined, 'rien de nouveau : la saisie en base reste');
  assert.equal(saisieAEcrire({ lines: [travaux], ajoutee, peutExister: true }), null, 'prime retirée : le revenu ne reste pas');
  assert.equal(saisieAEcrire({ lines: [travaux], ajoutee, peutExister: false }), undefined, 'devis jamais enregistré : rien à effacer');
});
