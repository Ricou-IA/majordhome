/**
 * inscription.js — règles de la page « Créer mon compte » et de la création de l'entreprise.
 * ============================================================================
 * Un gérant s'inscrit (nom de l'entreprise, son nom, adresse, mot de passe), confirme son
 * adresse, et son entreprise est créée à sa première session par `public.inscription_finaliser()`
 * (migration 20261221_3), qui lit `entreprise_nom` et `full_name` dans les métadonnées du compte.
 * Ici : ce que le formulaire accepte, ce qu'il range, quand on appelle la fonction, et la phrase
 * de chaque refus. Les écrans ne décident rien.
 *
 * Pur, sans import : testé par `node --test scripts/inscription.test.mjs`.
 * ============================================================================
 */

/** Longueur minimale du mot de passe demandée par la page (le serveur en demande 6). */
export const MOT_DE_PASSE_MIN = 8;

export const ERREUR_CONDITIONS = 'Cochez la case pour continuer.';

const texte = (v) => (typeof v === 'string' ? v.trim() : '');
const FORME_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * La case vaut pour la version lue : un texte publié entre-temps la décoche.
 * @param {string|null|undefined} acceptee version dont la case a été cochée
 * @param {{ version: string }|null} conditions conditions de vente en vigueur
 */
export const conditionsAcceptees = (acceptee, conditions) => !!conditions && acceptee === conditions.version;

/**
 * Erreurs du formulaire, par champ. Objet vide = formulaire valide.
 * Le nom de l'entreprise suit la règle du serveur : 2 à 120 caractères une fois les blancs retirés.
 * @param {{ entreprise?: string, nom?: string, email?: string, motDePasse?: string, conditions?: string|null }} [saisie] conditions : version cochée
 * @param {{ version: string }|null} [conditions] conditions de vente en vigueur ; null : rien à accepter
 * @returns {{ entreprise?: string, nom?: string, email?: string, motDePasse?: string, conditions?: string }}
 */
export function validerInscription(saisie = {}, conditions = null) {
  const erreurs = {};
  const entreprise = texte(saisie.entreprise);
  if (entreprise.length < 2) erreurs.entreprise = 'Indiquez le nom de votre entreprise.';
  else if (entreprise.length > 120) erreurs.entreprise = '120 caractères au plus.';
  if (texte(saisie.nom).length < 2) erreurs.nom = 'Indiquez votre nom.';
  if (!FORME_EMAIL.test(texte(saisie.email))) erreurs.email = 'Cette adresse e-mail n’est pas valide.';
  if (typeof saisie.motDePasse !== 'string' || saisie.motDePasse.length < MOT_DE_PASSE_MIN) {
    erreurs.motDePasse = `Au moins ${MOT_DE_PASSE_MIN} caractères.`;
  }
  if (conditions && !conditionsAcceptees(saisie.conditions, conditions)) erreurs.conditions = ERREUR_CONDITIONS;
  return erreurs;
}

/**
 * Métadonnées d'inscription lues par `inscription_finaliser`.
 * `conditions_version` : la version dont la case a été cochée, contrôlée par la base.
 * @param {{ entreprise?: string, nom?: string, conditions?: string|null }} [saisie]
 * @param {{ version: string }|null} [conditions]
 * @returns {{ entreprise_nom: string, full_name: string, conditions_version?: string }}
 */
export function metadonneesInscription(saisie = {}, conditions = null) {
  return {
    entreprise_nom: texte(saisie.entreprise),
    full_name: texte(saisie.nom),
    ...(conditionsAcceptees(saisie.conditions, conditions) ? { conditions_version: conditions.version } : {}),
  };
}

const ERREURS_INSCRIPTION = {
  over_email_send_rate_limit: 'Trop de demandes en ce moment. Réessayez dans une heure.',
  over_request_rate_limit: 'Trop d’essais à la suite. Patientez une minute puis réessayez.',
  weak_password: 'Ce mot de passe est trop simple. Choisissez-en un plus long.',
  email_address_invalid: 'Cette adresse e-mail est refusée. Vérifiez-la.',
  validation_failed: 'Vérifiez l’adresse e-mail et le mot de passe.',
  signup_disabled: 'La création de compte est fermée pour le moment.',
  user_already_exists: 'Cette adresse a déjà un compte. Connectez-vous, ou écrivez-nous.',
  email_exists: 'Cette adresse a déjà un compte. Connectez-vous, ou écrivez-nous.',
};
const ERREUR_RESEAU = 'La connexion au serveur a échoué. Vérifiez votre réseau puis réessayez.';
const ERREUR_INCONNUE = 'Votre compte n’a pas pu être créé. Réessayez dans un instant.';

function estPanneReseau(error) {
  const message = String(error?.message || '');
  return error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message);
}

/**
 * Ce qu'a donné `signUp`. Une adresse déjà inscrite répond SANS erreur et sans identité
 * (le serveur ne dit pas qu'elle existe) : aucun e-mail ne partira.
 * @param {{ data?: { user?: { identities?: unknown[] }|null, session?: object|null }|null, error?: unknown }} [resultat]
 * @returns {{ issue: 'a_confirmer'|'connecte'|'deja_inscrit'|'erreur', message?: string }}
 */
export function issueInscription(resultat) {
  const { data, error } = resultat || {};
  if (error) {
    if (estPanneReseau(error)) return { issue: 'erreur', message: ERREUR_RESEAU };
    return { issue: 'erreur', message: ERREURS_INSCRIPTION[error.code] || ERREUR_INCONNUE };
  }
  if (!data?.user) return { issue: 'erreur', message: ERREUR_INCONNUE };
  if (data.session) return { issue: 'connecte' };
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { issue: 'deja_inscrit', message: ERREURS_INSCRIPTION.user_already_exists };
  }
  return { issue: 'a_confirmer' };
}

/**
 * Faut-il appeler `inscription_finaliser` ? Seulement pour un compte confirmé, dont on SAIT qu'il
 * n'a ni profil ni entreprise, qui n'est pas un client du portail et qui porte le nom d'entreprise.
 * Une lecture en échec n'est pas « pas de profil » : `profilAbsent` doit être vrai, pas seulement non faux.
 * @param {{ user?: object|null, profilAbsent?: boolean, issue?: 'connue'|'aucune'|'inconnue', estClient?: boolean }} [compte]
 * @returns {boolean}
 */
export function doitFinaliser({ user, profilAbsent, issue, estClient } = {}) {
  if (!user?.email_confirmed_at) return false;
  if (texte(user.user_metadata?.entreprise_nom) === '') return false;
  return profilAbsent === true && issue === 'aucune' && estClient === false;
}

/** Refus de `inscription_finaliser` : le code est le message de l'exception. */
export const CODES_REFUS = [
  'non_authentifie', 'email_non_confirme', 'profil_existant', 'deja_membre', 'compte_client', 'nom_entreprise_manquant',
  'conditions_a_accepter',
];

/**
 * @param {unknown} error erreur rendue par l'appel
 * @returns {string} un des CODES_REFUS, sinon 'panne' (réseau, session, erreur inattendue)
 */
export function codeRefus(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  return CODES_REFUS.find((code) => message.includes(code)) || 'panne';
}

const MESSAGES_REFUS = {
  deja_membre: {
    titre: 'Vous êtes déjà invité dans une entreprise',
    texte: 'Cette adresse a été invitée par une entreprise qui utilise Arpet. Demandez-lui votre accès, ou créez votre entreprise avec une autre adresse.',
    reessayer: false,
  },
  compte_client: {
    titre: 'Cette adresse est celle d’un espace client',
    texte: 'Elle sert déjà à un espace client. Créez votre entreprise avec une autre adresse.',
    reessayer: false,
  },
  profil_existant: {
    titre: 'Ce compte existe déjà',
    texte: 'Il ne peut pas ouvrir une nouvelle entreprise. Écrivez-nous si c’est une erreur.',
    reessayer: false,
  },
  nom_entreprise_manquant: {
    titre: 'Il manque le nom de votre entreprise',
    texte: 'Écrivez-nous : nous ouvrirons votre espace.',
    reessayer: false,
  },
  conditions_a_accepter: {
    titre: 'Une dernière étape',
    texte: 'Acceptez les conditions générales de vente pour ouvrir votre espace.',
    reessayer: false,
  },
  email_non_confirme: {
    titre: 'Votre adresse n’est pas encore confirmée',
    texte: 'Ouvrez l’e-mail que nous vous avons envoyé et cliquez sur le lien.',
    reessayer: true,
  },
  non_authentifie: {
    titre: 'Votre session a expiré',
    texte: 'Reconnectez-vous pour ouvrir votre espace.',
    reessayer: true,
  },
  panne: {
    titre: 'Votre espace n’a pas pu être préparé',
    texte: 'La connexion au serveur a échoué. Vérifiez votre réseau puis réessayez.',
    reessayer: true,
  },
};

/**
 * @param {string} code
 * @returns {{ titre: string, texte: string, reessayer: boolean }}
 */
export function messageRefus(code) {
  return MESSAGES_REFUS[code] || MESSAGES_REFUS.panne;
}

/**
 * Que dire au retour du lien de confirmation (`/auth/callback`) ?
 * Le lien ne rend une session que dans le navigateur qui a rempli le formulaire : ouvert ailleurs,
 * l'adresse est confirmée (le lien porte `code`) mais personne n'est connecté.
 * @param {{ search?: string, hash?: string, session?: object|null }} [retour]
 * @returns {'connecte'|'confirme_ailleurs'|'lien_expire'|'lien_invalide'}
 */
export function retourDuLien({ search = '', hash = '', session = null } = {}) {
  if (session) return 'connecte';
  const parametres = new URLSearchParams(`${String(search).replace(/^\?/, '')}&${String(hash).replace(/^#/, '')}`);
  if (parametres.get('error_code') === 'otp_expired') return 'lien_expire';
  if (parametres.get('error') || parametres.get('error_code')) return 'lien_invalide';
  if (parametres.get('code')) return 'confirme_ailleurs';
  return 'lien_invalide';
}

/** Types de jeton qu'une confirmation d'adresse peut porter (`verifyOtp`). */
const TYPES_DE_JETON = ['email', 'signup'];

/**
 * Le lien de l'e-mail porte-t-il un jeton que la page vérifie elle-même ?
 * Ce lien (`/auth/callback?token_hash=…&type=email`, écrit par le modèle d'e-mail du projet) ouvre la
 * session dans N'IMPORTE QUEL navigateur, à la différence de l'ancien lien (`code`), qui ne connecte que
 * dans celui qui a rempli le formulaire. Un jeton ne sert qu'une fois et expire au bout d'une heure.
 * @param {{ search?: string }} [retour]
 * @returns {{ token_hash: string, type: 'email'|'signup' }|null}
 */
export function jetonDuLien({ search = '' } = {}) {
  const parametres = new URLSearchParams(String(search).replace(/^\?/, ''));
  const token_hash = texte(parametres.get('token_hash'));
  const type = parametres.get('type');
  if (token_hash === '' || !TYPES_DE_JETON.includes(type)) return null;
  return { token_hash, type };
}

/**
 * Ce qu'a donné la vérification du jeton (`supabase.auth.verifyOtp`).
 * Un jeton déjà utilisé ou trop vieux répond « expiré » : l'adresse est peut-être confirmée, on propose
 * de se connecter. Sans session rendue, on ne dit jamais « connecté ».
 * @param {{ data?: { session?: object|null }|null, error?: { code?: string, message?: string }|null }} [resultat]
 * @returns {'connecte'|'lien_expire'|'lien_invalide'}
 */
export function issueDuJeton(resultat) {
  const { data, error } = resultat || {};
  if (error) {
    const expire = error.code === 'otp_expired' || /expired|invalid or has expired/i.test(String(error.message || ''));
    return expire ? 'lien_expire' : 'lien_invalide';
  }
  return data?.session ? 'connecte' : 'lien_invalide';
}
