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
 * pièce, et l'appareil lui-même. Lue par la fenêtre « Trouver la pièce ou la panne », et par la recherche dans les
 * documents quand la question porte sur un appareil connu (`extraireTermes(…, { appareilConnu: true })`).
 */
export const MOTS_VIDES_SAV = Object.freeze([
  'les', 'des', 'une', 'est', 'son', 'sur', 'par', 'pour', 'dans', 'avec', 'sans', 'mon', 'mes', 'notre', 'votre',
  'que', 'qui', 'quoi', 'quel', 'quelle', 'quels', 'quelles', 'comment', 'pourquoi', 'faut', 'faire', 'besoin', 'pas',
  'plus', 'tres', 'peu', 'trop', 'elle', 'ils', 'cela', 'ceci', 'apres', 'avant', 'quand', 'aussi', 'encore', 'bien',
  'piece', 'pieces', 'reference', 'commander', 'commande', 'changer', 'remplacer', 'remplacement', 'trouver', 'acheter',
  'casse', 'cassee', 'casses', 'cassees', 'fele', 'felee', 'abime', 'abimee', 'use', 'usee', 'marche', 'fonctionne',
  'panne', 'probleme', 'defaut', 'poele', 'poeles', 'appareil', 'insert', 'foyer', 'chaudiere',
]);

/**
 * Mots vides PAR USAGE (R808, recette du 2026-12-07) : un mot n'est jeté que s'il ne porte aucun sens POUR CET USAGE.
 *   - MOTS_OUTILS : mots-outils de la langue et mots de la question (« quel », « doit », « combien »…), communs à tous ;
 *   - MOTS_APPAREIL et MOTS_VIDES_SAV : l'appareil lui-même (« poêle », « foyer », « insert », « chaudière »), sa
 *     documentation (« notice », « fiche ») et l'intention d'une question sur l'une de ses pièces (« commander »,
 *     « changer », « panne »…) — jetés seulement quand la question porte sur un appareil CONNU (fiche client, « Demander
 *     sur ce modèle ») : ils sont alors dans tous les passages de ses documents. Dans une question de métier, ils portent
 *     le sens (« amenée d'air d'un foyer ouvert », « mise en service d'un poêle à granulés », « fiche d'autocontrôle ») ;
 *   - les mots-document d'Arpet (« CCTP », « article », « norme », « section », « point »…) ne sont plus jetés : ce sont
 *     des mots de pièces de marché, et dans une question de métier « section », « norme » ou « article 18 » portent le sens.
 * La fenêtre des pièces garde sa propre liste (MOTS_VIDES_SAV : intention d'achat, état de la pièce, appareil).
 */
export const MOTS_OUTILS = Object.freeze([
  'les', 'des', 'une', 'uns', 'unes', 'est', 'son', 'sa', 'ses', 'sur', 'par', 'pour', 'dans', 'avec', 'sans', 'sous',
  'vers', 'chez', 'entre', 'selon', 'lors', 'mon', 'mes', 'ton', 'tes', 'notre', 'nos', 'votre', 'vos', 'leur', 'leurs',
  'que', 'qui', 'quoi', 'quel', 'quelle', 'quels', 'quelles', 'lequel', 'laquelle', 'lesquels', 'lesquelles',
  'comment', 'pourquoi', 'combien', 'quand', 'est-ce', 'cette', 'cela', 'ceci', 'ces', 'cet', 'celui', 'celle', 'ceux',
  'aux', 'lui', 'moi', 'toi', 'soi', 'nous', 'vous', 'elle', 'elles', 'ils', 'eux', 'mais', 'donc', 'ainsi', 'aussi',
  'alors', 'car', 'comme', 'tout', 'tous', 'toute', 'toutes', 'plus', 'moins', 'tres', 'bien', 'meme', 'peu', 'trop',
  'encore', 'deja', 'dont', 'non', 'oui', 'avant', 'apres', 'depuis', 'pendant', 'environ', 'chaque', 'autre', 'autres',
  'quelque', 'quelques', 'etre', 'avoir', 'sont', 'ont', 'ete', 'etait', 'sera', 'seront', 'serait', 'faut', 'faudrait',
  'peut', 'peux', 'peuvent', 'pourrait', 'doit', 'dois', 'doivent', 'devrait', 'fait', 'fais', 'faire', 'font', 'dit',
  'dire', 'disent', 'dites', 'donne', 'donnez', 'cite', 'citez', 'reprends', 'resume', 'resumez', 'trouve', 'trouvent',
  'trouver', 'existe', 'prevu', 'prevue', 'prevus', 'prevues', 'situe', 'situee', 'besoin', 'pas', 'ici', 'voila',
]);

/** L'appareil connu et sa documentation : jetés seulement quand la question porte sur un appareil connu (voir MOTS_OUTILS). */
export const MOTS_APPAREIL = Object.freeze([
  'poele', 'poeles', 'appareil', 'appareils', 'insert', 'inserts', 'foyer', 'foyers', 'chaudiere', 'chaudieres',
  'notice', 'notices', 'manuel', 'fiche', 'page', 'pages', 'document', 'documents',
]);

/** Mots-outils de moins de 3 lettres : jamais des termes, sauf sigle (voir `extraireTermes`) ; servent aux mots à trait d'union. */
const MOTS_OUTILS_COURTS = ['a', 'y', 'en', 'on', 'il', 'je', 'tu', 't', 'ce', 'le', 'la', 'se', 'ne', 'de', 'du', 'un', 'et', 'ou', 'au', 'si', 'ma', 'ta'];

const sansAccent = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const OUTILS = new Set([...MOTS_OUTILS, ...MOTS_OUTILS_COURTS].map(sansAccent));
const OUTILS_ET_APPAREIL = new Set([...OUTILS, ...[...MOTS_APPAREIL, ...MOTS_VIDES_SAV].map(sansAccent)]);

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
 * Mots vides selon l'usage : `appareilConnu` (question sur un client ou un modèle) jette aussi les mots de l'appareil.
 * Un mot à trait d'union n'est jeté que si toutes ses parties sont des mots-outils (« doit-il », « est-ce », jamais
 * « wi-fi »). Un SIGLE de deux lettres écrit en majuscules dans une question qui a des minuscules est gardé (« CO »,
 * « DN ») : le seuil de 3 lettres le jetait (R811).
 * @param {unknown} question
 * @param {{ appareilConnu?: boolean }} [usage]
 * @returns {string[]}
 */
export function extraireTermes(question, { appareilConnu = false } = {}) {
  const vides = appareilConnu ? OUTILS_ET_APPAREIL : OUTILS;
  const estVide = (mot) => vides.has(sansAccent(mot));
  const vus = new Set();
  const codes = [];
  const texte = String(question ?? '');
  let reste = texte;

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

  const sigles = /[a-zà-ÿ]/.test(texte);
  const garde = (brut) => {
    const w = brut.toLowerCase();
    if (!w || /^\d+$/.test(w)) return false;
    if (w.includes('-')) return !w.split('-').filter(Boolean).every((p) => estVide(p));
    if (w.length >= LONGUEUR_MIN) return !estVide(w);
    return sigles && /^[A-Z]{2}$/.test(brut) && !OUTILS.has(w);
  };
  const mots = reste
    .replace(/[’']/g, ' ')
    .split(/[^a-zà-ÿ0-9-]+/i)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(garde)
    .map((w) => w.toLowerCase());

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

/**
 * Requête par mots d'une question : SEULE définition, lue par la recherche des edges (_shared/documents/recherche.ts)
 * et par les bancs. Termes de la question (rendus tels quels), requête complétée du vocabulaire du métier.
 * @param {unknown} question
 * @param {{ appareilConnu?: boolean }} [usage] vrai quand la question porte sur un client ou un modèle
 * @returns {{ termes: string[], requete: string }}
 */
export function requeteDeLaQuestion(question, usage = {}) {
  const termes = extraireTermes(question, usage);
  return { termes, requete: requeteMots(termesAvecSynonymes(question, termes)) };
}
