// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/accrochesQuestion.js — ne pas éditer.
// src/lib/documents/accrochesQuestion.js — maillage de « Demander à la documentation » (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md § 5.6.
// Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md (tâche 5).
//
// 1. `accrochesDeLaQuestion` : quelles alarmes, quels concepts, quels composants des appareils de la demande (rendus
//    par public.rag_accroches_appareils) la question nomme-t-elle ? Sans appel payant, sans rien deviner :
//    - alarme : un code écrit dans la question dont la clé (`cleCode`) est le `code_cle` de l'alarme (ou d'un alias
//      qui s'écrit comme un code : 1 à 3 lettres puis des chiffres), ou un autre alias écrit dans la question
//      (`cleNom`, « alarme 5 » ; le nombre se compare aussi sans ses zéros en tête : « alarme 05 ») ;
//    - RÈGLE DES CODES (relecture du 2026-12-05) : seuls comptent les codes des alarmes de l'appareil de la demande.
//      • code collé en un mot (« A5 », « A05 », « a-05 », « E1 ») : accepté, SAUF si un mot de format est à trois mots
//        au plus de lui (format, papier, feuille, taille, classe, case, section, page, paragraphe, chapitre, figure,
//        tableau, énergie / énergétique, imprimer) : « format A4 », « classe E1 », « section A5 » ne rendent rien,
//        « A5 sur mon LODI », « voyant A5 allumé », « panne A4 » rendent l'alarme ;
//      • code en deux mots (« E 101 ») : accepté seulement si les lettres sont écrites en MAJUSCULES et ne sont pas
//        un mot courant (a, y, de, le, la, un, en, et, ou, au, du) — « il y a 5 bips » ne donne pas « A5 » ; même
//        exception des mots de format ;
//      • jamais un code lu dans un numéro de section : un mot qui garde un point après retrait de la ponctuation de
//        bord (« 5.A5 », « 3.A4 ») n'est pas lu. Les mots se coupent sur les espaces et sur « : » (« Alarme:A5 »).
//    - MESSAGE d'afficheur sans code (alarme de clé « MSG:… », `cleAlarme`, décision d'Eric du 2026-12-05 : « NO
//      PELLET », « ALLUM. RATÉ ») : reconnu si un mot d'alarme (alarme, erreur, affiche, écran, message, clignote,
//      voyant, indique, marqué — PAS panne, défaut ni code) est à trois mots au plus, OU, pour un message de DEUX mots
//      ou plus, s'il est écrit en MAJUSCULES comme à l'afficheur dans une question qui a des minuscules. Un message d'un
//      mot (KCC, THERMOSTAT, PRESSOSTAT, DEBLOCAGE : aussi des pièces ou des mots courants) exige le mot d'alarme :
//      « comment étalonner le KCC ? », « le thermostat est en panne » ne rendent rien ; « l'écran affiche THERMOSTAT »
//      rend l'alarme.
//    - concept : l'un de ses `mots` figure dans la question, mots dans l'ordre et à la suite, comparés par leur racine
//      sans accent (minuscules, « s » ou « x » final retiré) ; un mot de moins de trois lettres n'accroche rien. La
//      racine est celle de motsCles.js, RECOPIÉE (une ligne) : motsCles.js ne l'exporte pas, et il doit rester
//      inchangé dans cette tranche (contrainte du plan) ; les deux définitions sont à garder égales ;
//    - composant : l'un de ses alias figure dans la question (`cleNom`).
// 2. `fusionnerMaillage` : les passages trouvés d'abord, tels quels ; puis les passages maillés absents des trouvés,
//    provenance « maillage », 12 au plus. La nature de l'accroche est celle que rend la base (`accroche_nature`),
//    jamais déduite de la clé (une clé d'alarme et une clé de concept ont la même forme). Les champs de source (couche,
//    titre, type, compartiment, chemin) sont ceux que rend rag_passages_mailles, calculés comme rag_rechercher.
//
// LIMITE (documents de l'appareil) : l'edge passe pour p_document_ids les documents des passages TROUVÉS. Aucune
// fonction ne rend, au jeton de la personne, la liste des documents des appareils d'un client ou d'une fiche modèle
// (le filtre est calculé dans rag_rechercher ; rag_documents_appareils et documents_question_etat_client sont
// service_role et ne rendent pas cette liste). La recherche bornée à un client ou un modèle ne rend que des documents
// de ses appareils, donc les trouvés en sont un sous-ensemble ; mais un concept n'attire de passages que des documents
// déjà touchés par la recherche. Les alarmes ne sont pas concernées (tous documents confondus).

import { cleCode, cleNom, messageDeCleAlarme } from './identification.js';

/** Bornes du maillage, passées telles quelles à public.rag_passages_mailles (p_par_alarme, p_total). */
export const MAILLAGE = Object.freeze({ parAlarme: 6, total: 12 });

/** Mots de format (début du mot, sans accent) : à trois mots au plus d'un code, il n'est pas lu comme une alarme. */
const MOTS_FORMAT = Object.freeze(['format', 'papier', 'feuille', 'taille', 'classe', 'case', 'section', 'page',
  'paragraphe', 'chapitre', 'figure', 'tableau', 'energ', 'imprim']);
/**
 * Mots d'alarme d'un MESSAGE (forme sans accent) : à trois mots au plus d'un message d'afficheur, ils le font lire comme
 * une alarme (« l'écran affiche thermostat », « erreur no pellet », « il est marqué no pellet »). Ni « panne », ni
 * « défaut », ni « code » (« le thermostat est en panne », « code de déblocage de la vis ») : la règle des codes, elle,
 * est inchangée (« panne A4 »).
 */
const MOT_ALARME = /^(?:alarmes?|erreurs?|affich[a-z]*|ecrans?|messages?|clignot[a-z]*|voyants?|indiqu[a-z]*|marqu[a-z]*)$/;
/** Mots courants qui ne sont jamais les lettres d'un code écrit en deux mots (« il y a 5 bips »). */
const MOTS_COURANTS = Object.freeze(['a', 'y', 'de', 'le', 'la', 'un', 'en', 'et', 'ou', 'au', 'du']);
const DISTANCE_CONTEXTE = 3;
const LONGUEUR_MOT_MIN = 3;

/** @param {unknown} s @returns {string} minuscules sans accent */
const sansAccent = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** @param {string} mot @returns {string} racine grossière (« s » ou « x » final retiré), comme motsCles.js */
const racine = (mot) => mot.replace(/(?:s|x)$/, '');

/**
 * Mots d'un texte, dans l'ordre : forme écrite (bords de ponctuation retirés) et forme sans accent.
 * @param {unknown} texte
 * @returns {Array<{ ecrit: string, norme: string }>}
 */
function motsEcrits(texte) {
  return String(texte ?? '')
    .replace(/[’']/g, ' ')
    .split(/[\s:]+/)
    .map((m) => m.replace(/^[.,;:!?()[\]{}"«»…/\\]+|[.,;:!?()[\]{}"«»…/\\]+$/g, ''))
    .filter(Boolean)
    .map((ecrit) => ({ ecrit, norme: sansAccent(ecrit) }));
}

/**
 * Racines des mots d'un texte (sans accent, découpe sur tout ce qui n'est ni lettre ni chiffre).
 * @param {unknown} texte
 * @returns {string[]}
 */
function racines(texte) {
  return sansAccent(texte).replace(/[’']/g, ' ').split(/[^a-z0-9]+/).filter(Boolean).map(racine);
}

/**
 * Codes écrits dans la question : un mot (« A05 », « a-05 ») ou deux (« E 101 » : 1 à 3 lettres MAJUSCULES qui ne
 * sont pas un mot courant, puis des chiffres). Rend la clé du code et la position de ses mots.
 * @param {Array<{ ecrit: string, norme: string }>} mots
 * @returns {Array<{ cle: string, position: number, fin: number }>}
 */
function codesEcrits(mots) {
  const codes = [];
  mots.forEach((m, i) => {
    if (m.ecrit.includes('.')) return; // numéro de section (« 5.A5 »), jamais un code
    const cle = cleCode(m.ecrit);
    if (cle) codes.push({ cle, position: i, fin: i });
    const suivant = mots[i + 1];
    if (suivant && /^[A-Z]{1,3}$/.test(m.ecrit) && !MOTS_COURANTS.includes(m.norme) && /^[0-9]{1,4}$/.test(suivant.ecrit)) {
      const cle2 = cleCode(`${m.ecrit} ${suivant.ecrit}`);
      if (cle2) codes.push({ cle: cle2, position: i, fin: i + 1 });
    }
  });
  return codes;
}

/**
 * Un mot de format est-il à DISTANCE_CONTEXTE mots au plus du code ? (« format A4 », « classe E1 »)
 * @param {Array<{ norme: string }>} mots
 * @param {{ position: number, fin: number }} code
 */
function procheDUnFormat(mots, code) {
  const debut = Math.max(0, code.position - DISTANCE_CONTEXTE);
  const fin = Math.min(mots.length - 1, code.fin + DISTANCE_CONTEXTE);
  for (let i = debut; i <= fin; i += 1) {
    if (i >= code.position && i <= code.fin) continue;
    if (MOTS_FORMAT.some((f) => mots[i].norme.startsWith(f))) return true;
  }
  return false;
}

/**
 * Le message d'une alarme sans code (`cleNom` du message, « no pellet ») est-il écrit dans la question près d'un mot
 * d'alarme (DISTANCE_CONTEXTE mots au plus), ou comme à l'afficheur (tous ses mots en MAJUSCULES) ? Les majuscules ne
 * valent que pour un message de deux mots ou plus, et dans une question qui a des minuscules (« LE POELE EST EN PANNE,
 * THERMOSTAT A CHANGER ? » ne rend rien). Le message se compare mot à mot par `cleNom`, à la suite et dans l'ordre.
 * @param {Array<{ ecrit: string, norme: string }>} mots
 * @param {string} message
 * @param {boolean} questionAMinuscules
 * @returns {boolean}
 */
function messageEcrit(mots, message, questionAMinuscules) {
  const attendus = message.split(' ').filter(Boolean);
  if (!attendus.length) return false;
  /** @type {Array<{ t: string, i: number }>} */
  const jetons = [];
  mots.forEach((m, i) => { for (const t of cleNom(m.ecrit).split(' ').filter(Boolean)) jetons.push({ t, i }); });
  for (let k = 0; k + attendus.length <= jetons.length; k += 1) {
    if (!attendus.every((x, j) => jetons[k + j].t === x)) continue;
    const debut = jetons[k].i;
    const fin = jetons[k + attendus.length - 1].i;
    const ecrits = mots.slice(debut, fin + 1).map((m) => m.ecrit);
    const enMajuscules = ecrits.every((e) => !/\p{Ll}/u.test(e)) && ecrits.some((e) => /\p{Lu}/u.test(e));
    if (enMajuscules && attendus.length >= 2 && questionAMinuscules) return true;
    for (let i = Math.max(0, debut - DISTANCE_CONTEXTE); i <= Math.min(mots.length - 1, fin + DISTANCE_CONTEXTE); i += 1) {
      if ((i < debut || i > fin) && MOT_ALARME.test(mots[i].norme)) return true;
    }
  }
  return false;
}

/**
 * Clé d'un alias qui s'écrit comme un code (1 à 3 lettres puis des chiffres : « A1 », « E 101 »), sinon '' : un tel
 * alias ne se lit que comme un code, règle des codes comprise ; « Alarme 5 » se lit comme un nom.
 * @param {string} alias
 * @returns {string}
 */
const cleAliasCode = (alias) => {
  const cle = cleCode(alias);
  return /^[A-Z]{1,3}[0-9]+$/.test(cle) ? cle : '';
};
/** @param {unknown} v @returns {string[]} les textes d'un tableau, rien sinon */
const textes = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
/** @param {unknown} v @returns {Array<Record<string, unknown>>} les objets d'un tableau, rien sinon */
const objets = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
/** @param {string} cle texte passé par `cleNom` @returns {string} les nombres sans leurs zéros en tête (« 05 » → « 5 ») */
const sansZeros = (cle) => cle.replace(/(^| )0+(?=[0-9])/g, '$1');
/** @param {string} phrase clé `cleNom` de la question, @param {string} alias — aussi comparés sans zéros en tête */
const contientNom = (phrase, alias) => {
  const a = cleNom(alias);
  if (a === '') return false;
  return ` ${phrase} `.includes(` ${a} `) || ` ${sansZeros(phrase)} `.includes(` ${sansZeros(a)} `);
};

/**
 * Accroches d'une question : les alarmes, concepts et composants des appareils de la demande qu'elle nomme.
 * Sans doublon, dans l'ordre de `a`. Entrée absente ou mal formée : listes vides, jamais une erreur.
 * @param {unknown} question
 * @param {{ alarmes?: unknown, concepts?: unknown, composants?: unknown } | null | undefined} a
 *   accroches des appareils (public.rag_accroches_appareils) : alarmes [{ cle, code_cle, alias[] }],
 *   concepts [{ cle, mots[] }], composants [{ cle, alias[] }]
 * @returns {{ alarmes: string[], concepts: string[], composants: string[] }}
 */
export function accrochesDeLaQuestion(question, a) {
  /** @type {{ alarmes: string[], concepts: string[], composants: string[] }} */
  const sortie = { alarmes: [], concepts: [], composants: [] };
  if (typeof question !== 'string' || !question.trim() || !a || typeof a !== 'object') return sortie;
  const ajouter = (liste, cle) => { if (!liste.includes(cle)) liste.push(cle); };

  const mots = motsEcrits(question);
  const codes = codesEcrits(mots);
  const phrase = cleNom(question);
  const racinesQuestion = racines(question);

  for (const al of objets(a.alarmes)) {
    if (typeof al.cle !== 'string' || !al.cle) continue;
    const alias = textes(al.alias);
    const clesCode = new Set([typeof al.code_cle === 'string' ? al.code_cle : '', ...alias.map(cleAliasCode)].filter(Boolean));
    const parCode = codes.some((c) => clesCode.has(c.cle) && !procheDUnFormat(mots, c));
    // un alias qui est un code ne se lit que comme un code (règle des codes comprise)
    const parAlias = alias.some((x) => cleAliasCode(x) === '' && contientNom(phrase, x));
    // alarme sans code (clé « MSG:… ») : son message, en majuscules ou près d'un mot d'alarme
    const message = messageDeCleAlarme(al.code_cle);
    const parMessage = message !== '' && messageEcrit(mots, message, /\p{Ll}/u.test(question));
    if (parCode || parAlias || parMessage) ajouter(sortie.alarmes, al.cle);
  }

  for (const co of objets(a.concepts)) {
    if (typeof co.cle !== 'string' || !co.cle) continue;
    const trouve = textes(co.mots).some((m) => {
      const r = racines(m);
      if (!r.length || r.join('').length < LONGUEUR_MOT_MIN) return false;
      for (let i = 0; i + r.length <= racinesQuestion.length; i += 1) {
        if (r.every((x, j) => racinesQuestion[i + j] === x)) return true;
      }
      return false;
    });
    if (trouve) ajouter(sortie.concepts, co.cle);
  }

  for (const k of objets(a.composants)) {
    if (typeof k.cle !== 'string' || !k.cle) continue;
    if (textes(k.alias).some((x) => contientNom(phrase, x))) ajouter(sortie.composants, k.cle);
  }
  return sortie;
}

/** @param {unknown} v @returns {number|null} */
const nombreOuNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** @param {unknown} v @returns {string|null} */
const texteOuNull = (v) => (typeof v === 'string' && v !== '' ? v : null);

/**
 * Passages donnés au modèle : les trouvés d'abord, tels quels, puis les maillés absents des trouvés, provenance
 * « maillage », `bornes.total` au plus (12 par défaut). Un maillé garde `accroche` et `accroche_nature` (« alarme » ou
 * « concept » seulement, tel que rendu par la base, sinon null). Les champs du document (titre, type, couche,
 * fichier) sont ceux que rend la base (rag_passages_mailles), sinon ceux d'un trouvé du même document, sinon null :
 * rien n'est inventé.
 * Un maillé sans identifiant, sans document ou sans contenu est écarté.
 * @template {{ passage_id: string, document_id: string }} L
 * @param {L[]} trouves passages trouvés, du meilleur au moins bon
 * @param {Array<Record<string, unknown>> | null | undefined} mailles lignes de public.rag_passages_mailles
 * @param {{ total?: number }} [bornes]
 * @returns {L[]}
 */
export function fusionnerMaillage(trouves, mailles, bornes = {}) {
  const total = Number.isInteger(bornes?.total) && /** @type {number} */ (bornes.total) >= 0
    ? /** @type {number} */ (bornes.total) : MAILLAGE.total;
  const base = Array.isArray(trouves) ? trouves.filter(Boolean) : [];
  /** @type {L[]} */
  const sortie = [...base];
  const vus = new Set(base.map((l) => l.passage_id));
  /** @type {Map<string, Record<string, unknown>>} */
  const parDocument = new Map();
  for (const l of base) if (!parDocument.has(l.document_id)) parDocument.set(l.document_id, /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (l)));

  let ajoutes = 0;
  for (const m of Array.isArray(mailles) ? mailles : []) {
    if (ajoutes >= total) break;
    if (!m || typeof m !== 'object') continue;
    const id = m.passage_id;
    const doc = m.document_id;
    if (typeof id !== 'string' || !id || typeof doc !== 'string' || !doc || vus.has(id)) continue;
    if (typeof m.contenu !== 'string' || !m.contenu) continue;
    const d = parDocument.get(doc) ?? {};
    const champ = (/** @type {string} */ cle) => texteOuNull(m[cle]) ?? texteOuNull(d[cle]);
    sortie.push(/** @type {L} */ (/** @type {unknown} */ ({
      passage_id: id, document_id: doc, couche: champ('couche'), titre: champ('titre'), document_type: champ('document_type'),
      page_debut: nombreOuNull(m.page_debut), page_fin: nombreOuNull(m.page_fin), titre_section: texteOuNull(m.titre_section),
      contenu: m.contenu, similarite: nombreOuNull(m.similarite), score: 0, provenance: 'maillage',
      bucket: champ('bucket'), storage_path: champ('storage_path'),
      accroche: texteOuNull(m.accroche),
      accroche_nature: m.accroche_nature === 'alarme' || m.accroche_nature === 'concept' ? m.accroche_nature : null,
    })));
    vus.add(id);
    ajoutes += 1;
  }
  return sortie;
}
