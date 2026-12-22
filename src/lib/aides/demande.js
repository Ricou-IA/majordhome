// src/lib/aides/demande.js
// Formulaire « Calculer les aides » du devis — module PUR, testé (scripts/aides-demande.test.mjs) : travaux proposés,
// préremplissage, contrôle de saisie, corps envoyé à l'edge `aides-calcul`. Aucun barème : le moteur est seul à calculer.
// Spec : docs/superpowers/specs/2026-12-22-aides-cee-devis-design.md.
import { estLigneAide, nombreSaisi } from '../devisAides.js';

const PAC_AIR_EAU = 'gestes.chauffage.PAC.air-eau';
const PAC_GEO = 'gestes.chauffage.PAC.géo';
const PAC_AIR_AIR = 'gestes.chauffage.PAC.air-air';
const POELE_GRANULES = 'gestes.chauffage.bois.poêle.à granulés';
const POELE_BUCHES = 'gestes.chauffage.bois.poêle.à bûches';
const INSERT = 'gestes.chauffage.bois.foyer et insert';

const GESTES_PAR_FAMILLE = {
  chauffage_pac: [PAC_AIR_EAU, PAC_GEO],
  climatisation: [PAC_AIR_AIR],
  poele_granules: [POELE_GRANULES, INSERT],
  poele_bois: [POELE_BUCHES, INSERT],
};
const TOUS = [PAC_AIR_EAU, PAC_GEO, PAC_AIR_AIR, POELE_GRANULES, POELE_BUCHES, INSERT];

/** Le Coup de pouce exige une chaudière INDIVIDUELLE fossile : le chauffage collectif a donc sa propre réponse. */
export const CHAUFFAGES_REMPLACES = Object.freeze([
  { valeur: 'fioul', libelle: 'Chaudière individuelle fioul', fossile: true },
  { valeur: 'gaz', libelle: 'Chaudière individuelle gaz', fossile: true },
  { valeur: 'charbon', libelle: 'Chaudière individuelle charbon', fossile: true },
  { valeur: 'collectif', libelle: 'Chauffage collectif', fossile: false },
  { valeur: 'autre', libelle: 'Autre chauffage ou aucun', fossile: false },
]);

/** Message de chaque code d'erreur de l'edge ; `moteur_refus` et `demande_invalide` montrent d'abord leur détail. */
export const MESSAGES_AIDES = Object.freeze({
  module_ferme: 'Le calcul des aides n’est pas ouvert pour votre entreprise.',
  droit_requis: 'Vous n’avez pas le droit de modifier les devis.',
  demande_invalide: 'La demande est incomplète : vérifiez les champs.',
  commune_inconnue: 'Commune introuvable : choisissez-la dans la liste.',
  moteur_indisponible: 'Le calcul des aides ne répond pas. Réessayez dans un instant.',
  moteur_refus: 'Le calcul n’est pas possible avec ces informations.',
});

/**
 * @param {{ message?: string, detail?: string | null } | null} erreur
 * @returns {string}
 */
export function messageAides(erreur) {
  const code = erreur?.message ?? '';
  if ((code === 'moteur_refus' || code === 'demande_invalide') && erreur?.detail) return erreur.detail;
  return MESSAGES_AIDES[code] ?? MESSAGES_AIDES.moteur_indisponible;
}

/**
 * Travaux proposés pour un type de devis ; un type sans correspondance les propose tous.
 * @param {string | undefined} cle clé de la famille de devis
 * @returns {string[]}
 */
export function gestesDeFamille(cle) {
  return [...(GESTES_PAR_FAMILLE[cle] ?? TOUS)];
}

const texte = (v) => (v == null ? '' : String(v));
const sansEspace = (v) => texte(v).replace(/\s/g, '');

/**
 * Formulaire prérempli de ce qu'Arpet connaît : la fiche client d'abord, le lead sinon. Le foyer, le chauffage remplacé
 * et la performance restent toujours à saisir ; les travaux aussi quand le type de devis ne les dit pas.
 * @param {{ client?: any, lead?: any, famille?: string }} p `famille` = clé de la famille de devis
 */
export function demandeInitiale({ client, lead, famille }) {
  const lire = (champ) => texte(client?.[champ] || lead?.[champ]);
  const type = lire('housing_type');
  return {
    geste: GESTES_PAR_FAMILLE[famille]?.[0] ?? '', reponses: {}, code_postal: sansEspace(lire('postal_code')), ville: lire('city').trim(), code_insee: '',
    type_logement: type === 'maison' || type === 'appartement' ? type : '', surface: lire('surface'), annee_construction: lire('construction_year'),
    residence_principale: true, personnes: '', revenu: '', chauffage_remplace: '',
  };
}

const memeType = (a, b) => typeof a === typeof b && (a === null) === (b === null) && Array.isArray(a) === Array.isArray(b);

/**
 * Formulaire de départ : la saisie gardée avec le devis par-dessus ce qu'Arpet connaît. Champ inconnu ou d'un type
 * inattendu ⇒ valeur de départ.
 * @param {any} saisie
 * @param {ReturnType<typeof demandeInitiale>} initiale
 * @returns {ReturnType<typeof demandeInitiale>}
 */
export function reprendreSaisie(saisie, initiale) {
  return /** @type {any} */ (Object.fromEntries(Object.entries(initiale)
    .map(([cle, depart]) => [cle, memeType(saisie?.[cle], depart) ? saisie[cle] : depart])));
}

/**
 * Ce qu'il faut écrire après l'enregistrement du devis : la saisie de la prime ajoutée, `null` pour effacer (la prime a
 * été retirée, le revenu du foyer ne reste pas), `undefined` s'il n'y a rien à faire.
 * @param {{ lines: any[], ajoutee: any, peutExister: boolean }} p `peutExister` = une saisie est peut-être déjà en base
 */
export function saisieAEcrire({ lines, ajoutee, peutExister }) {
  if ((lines || []).some(estLigneAide)) return ajoutee ?? undefined;
  return peutExister ? null : undefined;
}

/**
 * Premier champ à compléter, dans l'ordre de l'écran, ou `null` si la demande est prête.
 * @param {any} form
 * @param {Array<{ cle: string }>} questions questions du geste choisi
 * @returns {string | null}
 */
export function manqueDemande(form, questions) {
  const annee = nombreSaisi(form.annee_construction);
  const personnes = nombreSaisi(form.personnes);
  if (!form.geste) return 'Choisissez les travaux.';
  if (!form.code_insee) return 'Choisissez la commune.';
  if (!form.type_logement) return 'Précisez le logement : maison ou appartement.';
  if (!(nombreSaisi(form.surface) > 0)) return 'Indiquez la surface chauffée.';
  if (!Number.isInteger(annee) || annee < 1000 || annee > new Date().getFullYear()) return 'Indiquez l’année de construction.';
  if (!Number.isInteger(personnes) || personnes < 1) return 'Indiquez le nombre de personnes du foyer.';
  if (!(nombreSaisi(form.revenu) >= 0)) return 'Indiquez le revenu fiscal de référence.';
  if (!form.chauffage_remplace) return 'Indiquez le chauffage remplacé.';
  if ((questions || []).some((q) => !form.reponses?.[q.cle])) return 'Indiquez la performance de l’appareil.';
  return null;
}

/**
 * Corps envoyé à l'edge : ni nom, ni adresse, seulement la commune. Les réponses d'un autre geste, gardées si
 * l'utilisateur a changé de travaux, ne partent pas.
 * @param {any} form formulaire contrôlé par `manqueDemande`
 * @param {Array<{ cle: string }>} questions
 * @param {number} coutTtc coût des travaux, prime exclue
 */
export function corpsDeDemande(form, questions, coutTtc) {
  return {
    geste: form.geste,
    reponses: Object.fromEntries((questions || []).map((q) => [q.cle, form.reponses[q.cle]])),
    code_insee: form.code_insee, type_logement: form.type_logement, surface: nombreSaisi(form.surface),
    annee_construction: nombreSaisi(form.annee_construction), residence_principale: form.residence_principale,
    personnes: nombreSaisi(form.personnes), revenu: nombreSaisi(form.revenu),
    remplace_chaudiere_fossile: CHAUFFAGES_REMPLACES.some((c) => c.valeur === form.chauffage_remplace && c.fossile),
    cout_ttc: coutTtc,
  };
}

/**
 * Communes d'un code postal (geo.api.gouv.fr, service public). Il en couvre souvent plusieurs : l'utilisateur choisit.
 * @param {string} codePostal
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ data: Array<{ nom: string, code: string }> | null, error: Error | null }>}
 */
export async function communesDuCodePostal(codePostal, fetchImpl = fetch) {
  if (!/^\d{5}$/.test(texte(codePostal))) return { data: [], error: null };
  try {
    const r = await fetchImpl(`https://geo.api.gouv.fr/communes?codePostal=${codePostal}&fields=nom,code`);
    if (!r.ok) return { data: null, error: new Error(`communes HTTP ${r.status}`) };
    const lignes = await r.json();
    return { data: (Array.isArray(lignes) ? lignes : []).map(({ nom, code }) => ({ nom, code })), error: null };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e : new Error('communes injoignables') };
  }
}

const nomSimple = (s) => texte(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Commune à présélectionner : la seule du code postal, ou celle qui porte exactement le nom connu d'Arpet. Sinon rien :
 * l'utilisateur choisit.
 * @param {Array<{ nom: string, code: string }>} communes
 * @param {string} ville
 * @returns {string} code INSEE, ou ''
 */
export function communeConnue(communes, ville) {
  const liste = communes || [];
  if (liste.length === 1) return liste[0].code;
  return liste.find((c) => nomSimple(ville) && nomSimple(c.nom) === nomSimple(ville))?.code ?? '';
}

/**
 * Montant de prime saisi : positif, sinon `null`.
 * @param {unknown} saisie
 * @returns {number | null}
 */
export function lireMontant(saisie) {
  const n = Math.round(nombreSaisi(saisie) * 100) / 100;
  return n > 0 ? n : null;
}

/** État de la fenêtre : la demande, puis ce que le calcul en a dit. */
export const etatInitialAides = (form) => ({ form, resultat: null, montant: '', erreur: null });

/**
 * @param {ReturnType<typeof etatInitialAides>} etat
 * @param {any} action
 */
export function reduireAides(etat, action) {
  switch (action.type) {
    case 'champ': {
      // un résultat ne vaut que pour la demande qui l'a produit
      const { code_postal: cp } = action.patch;
      const commune = cp === undefined ? {} : { code_insee: '', ville: '', code_postal: sansEspace(cp) };
      return etatInitialAides({ ...etat.form, ...action.patch, ...commune });
    }
    case 'resultat': {
      const { montant } = action.resultat.cee;
      return { ...etat, resultat: action.resultat, erreur: null, montant: montant === null ? '' : montant.toFixed(2).replace('.', ',') };
    }
    case 'montant': return { ...etat, montant: action.montant };
    case 'erreur': return { ...etat, erreur: action.erreur };
    default: return etat;
  }
}
