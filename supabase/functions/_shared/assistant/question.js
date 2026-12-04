// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/assistant/question.js — ne pas éditer.
// src/lib/assistant/question.js — la question, la demande au modèle et la lecture de sa réponse. Module PUR, copié
// pour Deno. Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md §§ 5.3, 5.5.
// Règle qui ne se négocie pas : rien de ce module n'envoie au modèle une ligne de résultat ni une valeur citée par
// une erreur de la base.

/** Longueur maximale d'une question, en caractères. */
export const QUESTION_MAX = 500;
/** Nombre d'échanges précédents de la page rappelés au modèle. */
export const ECHANGES_MAX = 6;
/** Crédits réservés avant l'appel (deux appels au plus : la question, puis une correction). Ajusté par le banc. */
export const RESERVE_CREDITS = 20;
/** Plafond de jetons de sortie d'un appel. */
export const MAX_TOKENS = 2000;

/**
 * @param {unknown} texte la question telle que tapée
 * @returns {{ ok: true, question: string } | { ok: false, code: 'question_requise' | 'question_trop_longue' }}
 */
export function validerQuestion(texte) {
  // Caractères de contrôle retirés (sauf saut de ligne et tabulation) : un caractère nul ferait refuser le rangement.
  // eslint-disable-next-line no-control-regex
  const question = typeof texte === 'string' ? texte.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim() : '';
  if (!question) return { ok: false, code: 'question_requise' };
  if (question.length > QUESTION_MAX) return { ok: false, code: 'question_trop_longue' };
  return { ok: true, question };
}

/** Outil forcé et strict : quatre champs toujours présents, aucun type union (absent = chaîne vide). */
export const OUTIL_REPONSE = Object.freeze({
  name: 'repondre',
  description: 'Rend la requête SQL qui répond à la question, ou dit pourquoi la base ne permet pas d’y répondre.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['comprehension', 'sql', 'impossible', 'raison'],
    properties: {
      comprehension: { type: 'string', description: 'Une phrase en français qui dit ce qui est cherché, sans aucun mot de base de données.' },
      sql: { type: 'string', description: 'Une seule instruction SELECT ou WITH. Chaîne vide quand impossible vaut true.' },
      impossible: { type: 'boolean', description: 'true quand la base ne permet pas de répondre.' },
      raison: { type: 'string', description: 'Quand impossible vaut true : la raison, en une phrase en français. Sinon chaîne vide.' },
    },
  },
});

const SYSTEM = `Tu traduis une question posée en français par le dirigeant d'une entreprise d'installation et d'entretien (chauffage, climatisation) en UNE requête SQL PostgreSQL sur la base de son logiciel de gestion. Tu réponds toujours par l'outil « repondre ».

Tu ne vois jamais les données : seulement la carte de la base (vues, colonnes, taux de remplissage, valeurs possibles, liens) et des notes. Tu ne devines donc aucune valeur : pour un nom ou un texte libre, compare sans tenir compte de la casse (ILIKE).

Règles de la requête :
- Une seule instruction, qui commence par SELECT ou WITH. Pas de point-virgule, pas de commentaire, aucune écriture.
- Uniquement les vues de la carte, toujours préfixées « public. ». Aucun autre schéma (pas de auth.uid()), aucune fonction de réglage ou de système (set_config, current_setting, pg_…), pas de fonction xml, repeat ni normalize, pas de conversion en regclass.
- Alias de table courts (c, l, q, a…) ; jamais un alias qui porte le nom d'un schéma (core, auth, config, net, storage, catalog, sources…).
- Filtre toujours l'entreprise, avec l'identifiant indiqué sur la vue (« core » ou « majordhome »). Une vue sans identifiant d'entreprise se joint à une vue qui en porte un.
- Quand une ligne désigne un client, un projet ou un devis, rends son identifiant dans une colonne nommée exactement client_id, lead_id ou quote_id. Ces colonnes ne sont pas affichées : elles servent de lien vers la fiche.
- Les autres colonnes portent un nom français lisible, entre guillemets doubles (AS "Commercial", AS "Date du RDV"). Jamais plus de 12 colonnes, identifiants compris.
- Trie le résultat de façon utile (le plus récent ou le plus urgent d'abord). Pas de LIMIT, sauf si la question en demande un.
- Les dates se comparent à la date du jour qui t'est donnée.

Quand la base ne permet pas de répondre — la colonne nécessaire est marquée « jamais remplie », l'information n'existe dans aucune vue, ou la question ne porte pas sur les données de l'entreprise — rends impossible = true, sql vide et la raison en une phrase claire pour un non-informaticien. Ne rends jamais une requête dont tu sais qu'elle sortira vide ou fausse.

Si la question est ambiguë, choisis la lecture la plus probable et dis-la dans « comprehension » : c'est ce que le dirigeant lit pour vérifier que tu l'as compris. « comprehension » ne contient aucun nom de vue ni de colonne.`;

/**
 * @typedef {{ question?: string, comprehension?: string, requete?: string, nb_lignes?: number|null }} Echange
 */

/**
 * Consigne et blocs du message envoyé au modèle. Le premier bloc (carte et notes) est le même à chaque question :
 * il est mis en cache chez le fournisseur.
 * @param {{ carteTexte: string, notes: string[], orgCore: string, orgMajordhome: string, aujourdhui: string,
 *   echanges?: Echange[], question: string, correction?: { requete: string, erreur: string } | null }} entree
 * @returns {{ system: string, blocs: Array<{ type: 'text', text: string, cache_control?: { type: 'ephemeral' } }> }}
 */
export function construireDemande({ carteTexte, notes, orgCore, orgMajordhome, aujourdhui, echanges, question, correction }) {
  const lignesNotes = (notes || []).map((n) => `- ${n}`).join('\n');
  /** @type {Array<{ type: 'text', text: string, cache_control?: { type: 'ephemeral' } }>} */
  const blocs = [
    { type: 'text', text: `CARTE DE LA BASE\n${carteTexte}\n\nNOTES\n${lignesNotes}`, cache_control: { type: 'ephemeral' } },
    {
      type: 'text',
      text: `Entreprise : identifiant « core » = '${orgCore}' ; identifiant « majordhome » = '${orgMajordhome}'.\nDate du jour : ${aujourdhui}.`,
    },
  ];
  const precedents = (echanges || []).slice(-ECHANGES_MAX);
  if (precedents.length > 0) {
    const texte = precedents.map((e, i) => [
      `${i + 1}. Question : ${e.question ?? ''}`,
      `   Compris : ${e.comprehension ?? ''}`,
      `   Requête : ${e.requete ?? ''}`,
      `   Lignes rendues : ${Number.isInteger(e.nb_lignes) ? e.nb_lignes : 'inconnu'}`,
    ].join('\n')).join('\n');
    blocs.push({ type: 'text', text: `Échanges précédents de cette page (la question peut s'y référer) :\n${texte}` });
  }
  blocs.push({ type: 'text', text: `Question : ${question}` });
  if (correction) {
    blocs.push({
      type: 'text',
      text: `La base a refusé cette requête :\n${correction.requete}\nErreur : ${correction.erreur}\nCorrige-la.`,
    });
  }
  return { system: SYSTEM, blocs };
}

/**
 * Lit l'entrée de l'outil « repondre ». Un point-virgule final est retiré (la base refuse tout point-virgule).
 * @param {unknown} entree
 * @returns {{ ok: true, comprehension: string, sql: string, impossible: boolean, raison: string } | { ok: false, code: 'reponse_illisible' }}
 */
export function lireReponseModele(entree) {
  const illisible = /** @type {const} */ ({ ok: false, code: 'reponse_illisible' });
  if (!entree || typeof entree !== 'object' || Array.isArray(entree)) return illisible;
  const e = /** @type {Record<string, unknown>} */ (entree);
  if (typeof e.comprehension !== 'string' || typeof e.sql !== 'string' || typeof e.impossible !== 'boolean' || typeof e.raison !== 'string') {
    return illisible;
  }
  const comprehension = e.comprehension.trim();
  const raison = e.raison.trim();
  if (e.impossible) {
    if (!raison) return illisible;
    return { ok: true, comprehension, sql: '', impossible: true, raison };
  }
  const sql = e.sql.trim().replace(/;\s*$/, '').trim();
  if (!sql) return illisible;
  return { ok: true, comprehension, sql, impossible: false, raison };
}

/**
 * Message d'erreur de la base tel qu'il peut partir au modèle : son code et son texte, SANS aucune valeur. Tout ce
 * qui va du premier au dernier guillemet (une valeur citée peut contenir elle-même des guillemets), toute adresse
 * e-mail et toute longue suite sans espace sont masqués. Un nom de colonne entre guillemets est masqué aussi : on ne
 * sait pas le distinguer d'une valeur. Hors erreurs de valeur (classe 22) et de requête (classe 42), le code seul
 * part : le message d'un RAISE peut citer une valeur sans guillemets.
 * @param {{ code?: string, message?: string } | null | undefined} erreur
 * @returns {string}
 */
export function nettoyerErreurSql(erreur) {
  const code = typeof erreur?.code === 'string' ? erreur.code.slice(0, 10) : '';
  let message = /^(22|42)/.test(code) && typeof erreur?.message === 'string' ? erreur.message : '';
  message = message
    .replace(/["'«»].*["'«»]/s, '…') // du premier au dernier guillemet
    .replace(/["'«»].*$/s, '…') // guillemet resté seul : tout ce qui suit est masqué
    .replace(/\S*@\S*/g, '…')
    .replace(/\S{41,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
  return `${code || 'erreur'} : ${message || 'requête refusée'}`.slice(0, 300);
}

/** Codes que lève `public.assistant_base_lire` (42501, message = le code). */
export const REFUS_DE_LA_LECTURE = ['non_autorise', 'module_ferme', 'plusieurs_organisations', 'compte_non_admis', 'requete_refusee'];

/**
 * Refus levé par `public.assistant_base_lire` (42501, message = le code) ou délai dépassé. `null` pour une erreur SQL
 * ordinaire : celle-là part en correction.
 * @param {{ code?: string, message?: string } | null | undefined} erreur
 * @returns {string | null}
 */
export function codeDeRefus(erreur) {
  if (!erreur) return null;
  if (erreur.code === '57014') return 'delai_depasse';
  const message = typeof erreur.message === 'string' ? erreur.message.trim() : '';
  if (erreur.code === '42501' && REFUS_DE_LA_LECTURE.includes(message)) return message;
  return null;
}

/** Classes SQLSTATE d'une panne (connexion, authentification, ressources, intervention, système, interne) : rien à corriger. */
const CLASSES_DE_PANNE = ['08', '28', '53', '57', '58', 'F0', 'HV', 'XX'];

/**
 * Ce qu'est une erreur rendue par la lecture : un refus connu (garde de la fonction, délai), une erreur de la requête
 * (le modèle peut la corriger, l'administrateur la lit), ou une panne (jeton expiré, fonction absente du cache,
 * réseau, base indisponible) — celle-là ne part ni en correction ni dans l'historique.
 * @param {{ code?: string, message?: string } | null | undefined} erreur
 * @returns {'refus' | 'sql' | 'panne'}
 */
export function natureErreurLecture(erreur) {
  if (!erreur) return 'panne';
  if (codeDeRefus(erreur)) return 'refus';
  const code = typeof erreur.code === 'string' ? erreur.code : '';
  if (!/^[0-9A-Z]{5}$/.test(code) || code.startsWith('PGRST')) return 'panne';
  if (CLASSES_DE_PANNE.includes(code.slice(0, 2))) return 'panne';
  // Le droit d'exécuter la fonction de lecture manque : ce n'est pas la requête qui est en cause.
  if (code === '42501' && /permission denied for function/i.test(String(erreur.message ?? ''))) return 'panne';
  return 'sql';
}

/**
 * Message de la base rendu à l'ADMINISTRATEUR SEUL (jamais au modèle, jamais au journal) : code, message, détail et
 * indication (« rien n'est avalé »).
 * @param {{ code?: string, message?: string, details?: string|null, hint?: string|null } | null | undefined} erreur
 * @returns {string}
 */
export function messageErreurBase(erreur) {
  const lignes = [`${erreur?.code || 'erreur'} : ${erreur?.message ?? ''}`];
  if (erreur?.details) lignes.push(`Détail : ${erreur.details}`);
  if (erreur?.hint) lignes.push(`Indication : ${erreur.hint}`);
  return lignes.join('\n').slice(0, 2000);
}
