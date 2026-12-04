// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/motsCles.js — ne pas éditer.
// src/lib/documents/motsCles.js — termes de recherche par mots d'une question (module PUR, copié pour Deno).
// Repris d'Arpet : Frontend-Baikal supabase/functions/baikal-retrieval/search/keywords.ts (Sprint 1, S1.1).
// Transforme une question en termes pour la recherche plein texte :
//   - codes gardés tels quels (normes « NF EN 1154 », « DTU 25.41 », articles « 3.7 », lots « lot 06 ») ;
//   - codes du métier ajoutés pour Majord'home : références de pièces (« 1251114300 », « AT610136A », « P641974 ») et
//     « mot + nombre » (« Lodi 10 », « alarme 4 ») ;
//   - mots significatifs (3 lettres au moins — « vis », « clé » — hors mots vides) ;
//   - 8 termes au plus, codes d'abord.
// La requête produite part dans websearch_to_tsquery('french', …) en OU : un passage qui contient UN des termes est
// candidat, le classement fait le reste (leçon d'Arpet : en ET, la recherche par mots ne trouve presque rien).

const TERMES_MAX = 8;
const LONGUEUR_MIN = 3;

/**
 * Mots qui ne désignent pas une pièce (forme sans accent, minuscules) : articles, mots de la question, état de la
 * pièce, et l'appareil lui-même. Seule définition : la fenêtre « Trouver la pièce ou la panne » la lit aussi.
 */
export const MOTS_VIDES_SAV = Object.freeze([
  'les', 'des', 'une', 'est', 'son', 'sur', 'par', 'pour', 'dans', 'avec', 'sans', 'mon', 'mes', 'notre', 'votre',
  'que', 'qui', 'quoi', 'quel', 'quelle', 'quels', 'quelles', 'comment', 'pourquoi', 'faut', 'faire', 'besoin', 'pas',
  'plus', 'tres', 'peu', 'trop', 'elle', 'ils', 'cela', 'ceci', 'apres', 'avant', 'quand', 'aussi', 'encore', 'bien',
  'piece', 'pieces', 'reference', 'commander', 'commande', 'changer', 'remplacer', 'remplacement', 'trouver', 'acheter',
  'casse', 'cassee', 'casses', 'cassees', 'fele', 'felee', 'abime', 'abimee', 'use', 'usee', 'marche', 'fonctionne',
  'panne', 'probleme', 'defaut', 'poele', 'poeles', 'appareil', 'insert', 'foyer', 'chaudiere',
]);

// Mots-outils d'Arpet (questions de chantier) et mots-document présents dans presque tous les passages.
const MOTS_VIDES_ARPET = [
  'dans', 'pour', 'avec', 'sans', 'sous', 'vers', 'chez', 'entre', 'cette', 'cela',
  'quel', 'quelle', 'quels', 'quelles', 'comment', 'pourquoi', 'combien', 'quand',
  'sont', 'être', 'avoir', 'faut', 'peut', 'peux', 'doit', 'dois', 'fait', 'fais',
  'donne', 'donnez', 'cite', 'citez', 'dites', 'reprends', 'résume', 'résumez',
  'leur', 'leurs', 'nous', 'vous', 'elle', 'elles', 'mais', 'donc', 'ainsi', 'aussi',
  'tout', 'tous', 'toute', 'toutes', 'plus', 'moins', 'très', 'bien', 'même',
  'prévu', 'prévue', 'prévus', 'prévues', 'dont', 'quoi', 'est-ce', "c'est",
  'trouve', 'trouvent', 'trouver', 'situe', 'situé', 'située', 'existe',
  'article', 'articles', 'document', 'documents', 'cctp', 'ccap', 'ccag',
  'norme', 'normes', 'marché', 'projet', 'chantier', 'point', 'section',
];

// Ajouts de Majord'home : mots courts devenus visibles avec le seuil de 3 lettres, et mots-document du métier.
const MOTS_VIDES_AJOUTES = [
  'ont', 'dit', 'disent', 'ces', 'ses', 'aux', 'nos', 'vos', 'lui', 'moi', 'toi', 'soi', 'cet', 'ete', 'non', 'oui',
  'depuis', 'pendant', 'environ', 'notice', 'notices', 'manuel', 'fiche', 'page', 'pages',
];

const sansAccent = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const VIDES = new Set([...MOTS_VIDES_SAV, ...MOTS_VIDES_ARPET, ...MOTS_VIDES_AJOUTES].map(sansAccent));
const estVide = (mot) => VIDES.has(sansAccent(mot));

// Codes gardés comme phrases (minuscules, espaces normalisés). L'ordre compte : chaque motif s'applique au RESTE de
// la question, pour qu'un numéro déjà pris dans une norme (« DTU 25.41 ») ne ressorte pas seul (« 25.41 »).
const MOTIFS_CODES = [
  { re: /\b(?:nf|iso|dtu|bt)\s*(?:[a-z]{1,3}\s*)?\d+(?:[.-]\d+)*[a-z]?\b/gi },        // NF EN 1154, NF P 03-001, DTU 25.41
  { re: /\blots?\s*(?:n\s*°?\s*)?\d{1,2}\b/gi },                                      // lot 06, lot n°7
  { re: /\b[lrd]\.?\s?(\d{3,4}(?:-\d+)+)\b/gi },                                      // L. 8221-3 → « 8221-3 »
  { re: /\b[a-z]{0,3}\d{6,}[a-z]?\b/gi },                                             // 1251114300, AT610136A, P641974
  { re: /\b\d+(?:\.\d+)+\b/g },                                                       // 3.7, 2.3.9, 25.41
  { re: /\b([a-zà-ÿ]{3,})\s\d{1,3}\b/gi, motEnTete: true },                           // Lodi 10, alarme 4
];

const espacesNormalises = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Termes de recherche d'une question : codes d'abord, puis mots significatifs, 8 au plus, sans doublon.
 * @param {unknown} question
 * @returns {string[]}
 */
export function extraireTermes(question) {
  const vus = new Set();
  const codes = [];
  let reste = String(question ?? '');

  for (const { re, motEnTete } of MOTIFS_CODES) {
    re.lastIndex = 0;
    for (const m of [...reste.matchAll(re)]) {
      // « mot + nombre » : un mot vide devant un nombre (« après 10 ») n'est pas un modèle.
      if (motEnTete && estVide(m[1])) continue;
      const terme = espacesNormalises(motEnTete ? m[0] : (m[1] ?? m[0]));
      if (!vus.has(terme)) { vus.add(terme); codes.push(terme); }
      reste = reste.replace(m[0], ' ');
    }
  }

  const mots = reste
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .split(/[^a-zà-ÿ0-9-]+/i)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter((w) => w.length >= LONGUEUR_MIN && !estVide(w) && !/^\d+$/.test(w));

  const uniques = [];
  for (const w of mots) if (!vus.has(w)) { vus.add(w); uniques.push(w); }

  return [...codes, ...uniques].slice(0, TERMES_MAX);
}

/**
 * Requête pour websearch_to_tsquery : chaque terme entre guillemets, joints par OR.
 * @param {string[]} termes
 * @returns {string}
 */
export function requeteMots(termes) {
  return (termes || [])
    .map((t) => String(t).replace(/"/g, '').trim())
    .filter((t) => t.length > 0)
    .map((t) => `"${t}"`)
    .join(' OR ');
}

/**
 * Vocabulaire du métier : les mots de la question ne sont pas ceux des notices (2026-12-04 : « codes erreurs » quand
 * le guide dit « ALARME »). Un mot d'un groupe présent dans la question ajoute les autres mots du groupe à la
 * recherche par mots (en OU, comme le reste). Le mot déclencheur est lu dans la QUESTION, pas dans les termes : « panne »
 * est un mot vide pour la recherche de pièces mais doit pouvoir appeler « dépannage ». Groupes courts et sûrs : un
 * synonyme trop large ramènerait n'importe quel passage.
 */
export const SYNONYMES_METIER = Object.freeze([
  Object.freeze(['alarme', 'erreur']),
  Object.freeze(['dépannage', 'panne', 'inconvénient']),
  Object.freeze(['granulés', 'pellet']),
  Object.freeze(['extracteur', 'ventilateur']),
  Object.freeze(['bougie', 'résistance']),
  Object.freeze(['brûleur', 'creuset']),
  Object.freeze(['sonde', 'capteur']),
  Object.freeze(['dépression', 'tirage']),
  Object.freeze(['entretien', 'nettoyage']),
  Object.freeze(['wifi', 'wi-fi']),
]);

const TERMES_AVEC_SYNONYMES_MAX = 14;

/** Racine grossière d'un mot sans accent, pour reconnaître « alarmes », « erreurs », « granule ». */
const racine = (mot) => sansAccent(mot).replace(/(?:s|x)$/, '');

/**
 * Termes de la recherche par mots, complétés par le vocabulaire du métier (14 au plus, termes d'origine d'abord).
 * @param {unknown} question
 * @param {string[]} termes ceux d'extraireTermes(question)
 * @returns {string[]}
 */
export function termesAvecSynonymes(question, termes) {
  const base = Array.isArray(termes) ? termes.filter((t) => typeof t === 'string' && t) : [];
  const mots = new Set(
    sansAccent(String(question ?? '')).replace(/[’']/g, ' ').split(/[^a-z0-9-]+/).filter(Boolean).map(racine),
  );
  const presents = new Set(base.map(racine));
  const sortie = [...base];
  for (const groupe of SYNONYMES_METIER) {
    if (!groupe.some((m) => mots.has(racine(m)))) continue;
    for (const m of groupe) {
      if (sortie.length >= TERMES_AVEC_SYNONYMES_MAX) return sortie;
      if (!presents.has(racine(m))) { presents.add(racine(m)); sortie.push(m); }
    }
  }
  return sortie;
}
