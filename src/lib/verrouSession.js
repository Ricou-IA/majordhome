/**
 * Verrou de la session Supabase, entre les onglets d'un même navigateur.
 *
 * supabase-js range la session dans le localStorage et la protège par un
 * verrou du navigateur (`navigator.locks`, nom `lock:<storageKey>`). Son verrou
 * par défaut ABANDONNE au bout de 10 s : `getSession()` lève une erreur, la page
 * se croit déconnectée, et chaque requête vers la base attend puis échoue.
 *
 * Vécu le 2026-12-04 : un onglet de Majord'home gardait ce verrou sans jamais
 * le rendre (opération restée en suspens, probablement pendant le redémarrage
 * de la base de 13 h 01 UTC). Toute nouvelle page du même navigateur restait
 * 10 s sur les blocs gris puis tombait sur la connexion, ou sur
 * « Rejoindre une organisation » — dans Edge comme dans Chrome.
 *
 * Ici, au bout du délai, on PREND le verrou (`steal`) : le navigateur le retire
 * à l'onglet bloqué et le donne à celui qui attend. Le pire cas est un
 * rafraîchissement du jeton fait deux fois de suite, que Supabase tolère
 * (fenêtre de réutilisation du jeton de rafraîchissement).
 *
 * Contrat de supabase-js : `lock(nom, délai, fn)`, délai 0 = « tout de suite ou
 * erreur » (tâche de rafraîchissement automatique, qui ignore une erreur
 * marquée `isAcquireTimeout`), délai négatif = attendre sans limite.
 *
 * `delaiMaxMs` plafonne l'attente : supabase-js passe toujours 10 s, et
 * `createClient` ne transmet pas son réglage `lockAcquireTimeout`.
 *
 * @param {{ locks?: LockManager, avertir?: (message: string) => void, delaiMaxMs?: number }} [options]
 * @returns {(nom: string, delai: number, fn: () => Promise<any>) => Promise<any>}
 */
export function creerVerrouSession({ locks = globalThis.navigator?.locks, avertir = () => {}, delaiMaxMs = Infinity } = {}) {
  return async function verrouSession(nom, delaiDemande, fn) {
    const delai = delaiDemande > 0 ? Math.min(delaiDemande, delaiMaxMs) : delaiDemande;
    // Navigateur sans verrous : un seul onglet à protéger, on exécute.
    if (!locks) return fn();

    if (delai === 0) {
      return locks.request(nom, { mode: 'exclusive', ifAvailable: true }, async (verrou) => {
        if (!verrou) {
          const erreur = new Error(`Verrou « ${nom} » occupé`);
          erreur.isAcquireTimeout = true;
          throw erreur;
        }
        return fn();
      });
    }

    if (delai < 0) {
      return locks.request(nom, { mode: 'exclusive' }, async () => fn());
    }

    const abandon = new AbortController();
    const minuteur = setTimeout(() => abandon.abort(), delai);
    try {
      return await locks.request(nom, { mode: 'exclusive', signal: abandon.signal }, async () => {
        clearTimeout(minuteur);
        return fn();
      });
    } catch (erreur) {
      // Seule l'attente expirée se rattrape ; une erreur de `fn` remonte telle quelle.
      if (!abandon.signal.aborted || erreur?.name !== 'AbortError') throw erreur;
      avertir(`Verrou « ${nom} » gardé par un autre onglet depuis ${delai} ms : repris.`);
      return locks.request(nom, { mode: 'exclusive', steal: true }, async () => fn());
    } finally {
      clearTimeout(minuteur);
    }
  };
}
