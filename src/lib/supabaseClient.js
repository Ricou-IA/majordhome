import { createClient } from '@supabase/supabase-js';
import { logger } from '@lib/logger';
import { creerVerrouSession } from '@lib/verrouSession';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  logger.error('❌ Variables Supabase manquantes!');
}

// Clé localStorage de la session (voir le commentaire `storageKey` ci-dessous).
const AUTH_STORAGE_KEY = 'majordhome-auth-v2';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  realtime: { enabled: false },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
    storage: localStorage,
    // Suffixe -v2 posé le 2026-08-12 pour invalider les sessions d'AVANT la
    // migration Supabase du 10/08. Un jeton émis par l'ancien projet ne valide
    // plus sur le nouveau : son rafraîchissement échoue sans passer par
    // SIGNED_OUT, donc l'app reste affichée et enchaîne les 401 silencieux —
    // écrans vides, et même la déconnexion renvoie 403 puisqu'elle réutilise ce
    // jeton mort. Constaté en vrai sur un onglet ouvert avant la bascule.
    // Changer la clé rend toute session antérieure invisible : chacun retombe
    // proprement sur l'écran de connexion, une fois. Déterministe, là où une
    // gestion d'erreur demanderait de deviner l'événement émis par supabase-js.
    // ⚠️ Ne pas re-changer cette clé sans raison : chaque changement déconnecte
    // tout le monde.
    storageKey: AUTH_STORAGE_KEY,
    // Verrou entre onglets qui reprend la main au lieu d'abandonner quand un
    // autre onglet le garde trop longtemps (incident du 2026-12-04, voir
    // src/lib/verrouSession.js). 5 s : un rafraîchissement normal dure moins.
    lock: creerVerrouSession({
      delaiMaxMs: 5000,
      avertir: (message) => logger.warn('[auth]', message),
    }),
  },
  global: {
    headers: { 'x-app-name': 'majordhome-artisan' },
  },
});

/**
 * Efface la session locale SANS passer par le serveur.
 *
 * `supabase.auth.signOut()` ne vide le localStorage que si le serveur accepte
 * le logout. Quand la session a déjà été révoquée côté serveur (mot de passe
 * changé par un admin, session supprimée, jeton mort), GoTrue répond 403
 * `session_not_found`, qu'auth-js classe en `AuthSessionMissingError` — pas
 * une `AuthApiError`, donc hors de sa liste d'erreurs tolérées (401/403/404) :
 * il rend l'erreur et GARDE la session locale. L'utilisateur ne peut plus se
 * déconnecter (vécu le 2026-10-26 sur le compte de Lucas). Même liste de clés
 * que `GoTrueClient._removeSession`.
 */
export function purgeLocalAuthSession() {
  for (const suffix of ['', '-code-verifier', '-user']) {
    localStorage.removeItem(`${AUTH_STORAGE_KEY}${suffix}`);
  }
}

export default supabase;
