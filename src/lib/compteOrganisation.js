/**
 * compteOrganisation.js — que sait-on de l'organisation de l'utilisateur connecté ?
 * ============================================================================
 * Une lecture en ÉCHEC (réseau coupé au réveil de l'ordinateur, onglet mis en veille,
 * requête interrompue) n'est jamais « aucune organisation » : sans cette règle, l'écran
 * envoyait un membre sur « Rejoindre une organisation » à chaque panne passagère.
 *
 * - `connue`   : l'adhésion est lue, ou le profil porte l'organisation (repli).
 * - `aucune`   : l'adhésion a été lue sans erreur et il n'y en a pas — seul cas qui
 *                mène à « Rejoindre une organisation ».
 * - `inconnue` : la lecture de l'adhésion a échoué et le profil ne dit rien → on
 *                réessaie, puis on dit que le compte n'a pas pu être lu.
 *
 * Pur, sans import : testé par `node --test scripts/compte-organisation.test.mjs`.
 * ============================================================================
 */

/** Délais (ms) avant chaque nouvel essai de lecture quand l'organisation est inconnue. */
export const DELAIS_NOUVEL_ESSAI_MS = [500, 1500, 3000];

/**
 * @param {{ profil?: { org_id?: string|null }|null, adhesion?: { organization?: object|null, error?: unknown }|null }} lecture
 * @returns {'connue'|'aucune'|'inconnue'}
 */
export function issueOrganisation({ profil, adhesion } = {}) {
  if (adhesion?.organization) return 'connue';
  if (profil?.org_id) return 'connue';
  if (!adhesion || adhesion.error) return 'inconnue';
  return 'aucune';
}

/**
 * La session vient-elle de passer à un AUTRE utilisateur que celui dont l'écran affiche le compte ?
 * (lien de confirmation ouvert dans un navigateur déjà connecté, connexion d'un autre compte dans un
 * second onglet). L'écran ne se met alors pas à jour par morceaux : la page est rechargée, pour que
 * rien du compte précédent (profil, entreprise, caches en mémoire) ne reste affiché.
 * Première session ou même utilisateur : non.
 * @param {string|null|undefined} affiche  utilisateur dont le compte est à l'écran
 * @param {string|null|undefined} session  utilisateur de la session qui arrive
 */
export function identiteChange(affiche, session) {
  return Boolean(affiche) && Boolean(session) && affiche !== session;
}
