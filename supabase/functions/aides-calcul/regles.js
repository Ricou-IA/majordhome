// aides-calcul — règles pures : ce que l'écran a le droit de demander, la situation envoyée au moteur MonsieurDPE, et
// la lecture de sa réponse. Testé par scripts/aides-calcul-edge.test.mjs. Aucun barème ici : le moteur est seul à calculer.

/** Les six travaux qu'un devis d'Arpet peut porter (clés exactes du catalogue du moteur). */
export const GESTES_AUTORISES = Object.freeze([
  'gestes.chauffage.PAC.air-eau',
  'gestes.chauffage.PAC.géo',
  'gestes.chauffage.PAC.air-air',
  'gestes.chauffage.bois.poêle.à granulés',
  'gestes.chauffage.bois.poêle.à bûches',
  'gestes.chauffage.bois.foyer et insert',
]);

const CODE_INSEE = /^(\d{5}|2[AB]\d{3})$/;
const SANS_MOTIF = 'Le moteur n’a pas rendu cette aide pour ces travaux.';

const estNombre = (v) => typeof v === 'number' && Number.isFinite(v);

/** Le catalogue du moteur (`GET /gestes`), réduit aux travaux d'Arpet et remis dans leur ordre. */
export function gestesExposes(tous) {
  const liste = Array.isArray(tous) ? tous : [];
  return GESTES_AUTORISES.map((cle) => liste.find((g) => g?.cle === cle)).filter(Boolean);
}

/**
 * Contrôle la demande de l'écran. `erreur` nomme le champ, jamais sa valeur (un revenu ne doit pas ressortir).
 * @param {any} body
 * @param {number} anneeCourante
 * @returns {{ demande: object | null, erreur: string | null }}
 */
export function lireDemande(body, anneeCourante) {
  const b = body && typeof body === 'object' ? body : {};
  const refus = (erreur) => ({ demande: null, erreur });
  if (!GESTES_AUTORISES.includes(b.geste)) return refus('Travaux non pris en charge.');
  if (!b.reponses || typeof b.reponses !== 'object' || Array.isArray(b.reponses)) return refus('Performance de l’appareil manquante.');
  // Seules les questions du geste demandé passent : une autre clé écraserait la situation du ménage ou du logement.
  const reponses = Object.entries(b.reponses);
  if (reponses.some(([cle, valeur]) => !cle.startsWith(`${b.geste}.CEE.`) || typeof valeur !== 'string')) return refus('Performance de l’appareil invalide.');
  if (typeof b.code_insee !== 'string' || !CODE_INSEE.test(b.code_insee)) return refus('Commune invalide.');
  if (b.type_logement !== 'maison' && b.type_logement !== 'appartement') return refus('Type de logement invalide.');
  if (!estNombre(b.surface) || b.surface <= 0) return refus('Surface invalide.');
  // Obligatoire : le moteur refuse un logement sans période de construction.
  if (!Number.isInteger(b.annee_construction) || b.annee_construction <= 0 || b.annee_construction > anneeCourante) return refus('Année de construction invalide.');
  if (typeof b.residence_principale !== 'boolean') return refus('Résidence principale non précisée.');
  if (!Number.isInteger(b.personnes) || b.personnes < 1) return refus('Nombre de personnes invalide.');
  if (!estNombre(b.revenu) || b.revenu < 0) return refus('Revenu fiscal de référence invalide.');
  if (typeof b.remplace_chaudiere_fossile !== 'boolean') return refus('Chauffage remplacé non précisé.');
  if (b.cout_ttc != null && (!estNombre(b.cout_ttc) || b.cout_ttc < 0)) return refus('Coût des travaux invalide.');
  return {
    demande: {
      geste: b.geste, reponses: Object.fromEntries(reponses), code_insee: b.code_insee, type_logement: b.type_logement, surface: b.surface,
      annee_construction: b.annee_construction, residence_principale: b.residence_principale, personnes: b.personnes, revenu: b.revenu,
      remplace_chaudiere_fossile: b.remplace_chaudiere_fossile, cout_ttc: b.cout_ttc ?? null,
    },
    erreur: null,
  };
}

function periodeConstruction(annee, anneeCourante) {
  const age = anneeCourante - annee;
  if (age < 2) return 'moins de 2 ans';
  if (age < 10) return 'de 2 à 10 ans';
  if (age < 15) return 'de 10 à 15 ans';
  return 'au moins 15 ans';
}

/**
 * La situation au format du moteur : codes géographiques entre guillemets doubles, énumérations entre quotes simples,
 * oui / non et nombres nus. Les réponses aux questions du geste sont recopiées telles quelles : requoter le SCOP « 4 »
 * viderait le montant sans erreur.
 * @param {any} demande sortie de `lireDemande`
 * @param {{ code: string, codeDepartement: string, codeRegion: string }} commune
 * @param {number} anneeCourante
 * @returns {Record<string, string | number>}
 */
export function construireSituation(demande, commune, anneeCourante) {
  const ouiNon = (v) => (v ? 'oui' : 'non');
  const principale = ouiNon(demande.residence_principale);
  return {
    // Sans ces deux clés, le calcul d'une pompe à chaleur est refusé.
    "parcours d'aide": "'rénovation énergétique'",
    'vous.propriétaire.statut': "'propriétaire'",
    'ménage.commune': `"${commune.code}"`,
    'ménage.code département': `"${commune.codeDepartement}"`,
    'ménage.code région': `"${commune.codeRegion}"`,
    'ménage.personnes': demande.personnes,
    'ménage.revenu': demande.revenu,
    'logement.commune': `"${commune.code}"`,
    'logement.code département': `"${commune.codeDepartement}"`,
    'logement.code région': `"${commune.codeRegion}"`,
    'logement.surface': demande.surface,
    'logement.type': `'${demande.type_logement}'`,
    'logement.période de construction': `'${periodeConstruction(demande.annee_construction, anneeCourante)}'`,
    'logement.propriétaire occupant': principale,
    'logement.résidence principale propriétaire': principale,
    'logement.résidence principale locataire': principale,
    'CEE.projet.remplacement chaudière thermique': ouiNon(demande.remplace_chaudiere_fossile),
    ...demande.reponses,
  };
}

/**
 * Ce que l'écran montre. Le Coup de pouce EST le CEE, bonifié : quand il joue, il prend sa place. `null` veut dire
 * « pas d'aide ou pas de calcul », avec son motif ; il ne devient jamais 0.
 * @param {any} aides
 * @param {string} classe
 */
export function resultatDepuisAides(aides, classe) {
  const liste = Array.isArray(aides) ? aides : [];
  const trouver = (suffixe) => liste.find((a) => String(a?.cle ?? '').endsWith(`.${suffixe}`)) ?? null;
  const [mpr, coupDePouce, cee] = [trouver('MPR'), trouver('Coup de pouce'), trouver('CEE')];
  const bonifie = estNombre(coupDePouce?.montant);
  const retenue = bonifie ? coupDePouce : cee;
  const montant = estNombre(retenue?.montant) ? retenue.montant : null;
  return {
    cee: {
      montant,
      motif: montant === null ? retenue?.reserve || SANS_MOTIF : null,
      coup_de_pouce: bonifie,
      // La référence du Coup de pouce est un arrêté : la fiche se lit toujours sur l'aide CEE.
      fiche: String(cee?.reference ?? '').match(/BAR-[A-Z]{2}-\d+/)?.[0] ?? null,
      date_bareme: retenue?.dateBareme ?? null,
      conditions: montant === null ? null : retenue.reserve ?? null,
    },
    maprimerenov: { montant: estNombre(mpr?.montant) ? mpr.montant : null, motif: mpr?.reserve ?? null },
    classe,
  };
}

/**
 * Réponse HTTP du moteur. 422 = refus motivé, que l'utilisateur doit lire ; tout autre échec (secret, panne, corps
 * illisible) est une indisponibilité, sans détail.
 * @param {number} status
 * @param {any} corps
 * @returns {{ data: any, code: string | null, detail: string | null }}
 */
export function lireReponseMoteur(status, corps) {
  if (status === 422 && typeof corps?.error === 'string' && corps.error) return { data: null, code: 'moteur_refus', detail: corps.error };
  if (status !== 200 || corps?.error || corps?.data == null) return { data: null, code: 'moteur_indisponible', detail: null };
  return { data: corps.data, code: null, detail: null };
}
