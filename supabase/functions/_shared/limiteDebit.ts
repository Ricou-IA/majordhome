// supabase/functions/_shared/limiteDebit.ts
// ============================================================================
// Limite de débit en mémoire, par clé et par heure, pour une action ouverte à un client sans
// compte (signature, réponse). Par instance de l'edge : un frein contre l'acharnement, pas une
// garantie — la règle métier (une seule réponse, une seule signature) est tenue par la base.
// ============================================================================

/**
 * @param parHeure nombre d'appels admis par clé et par heure
 * @returns fonction `(cle) => boolean` : `true` = trop de requêtes, refuser
 */
export function creerLimite(parHeure: number): (cle: string) => boolean {
  const compteurs = new Map<string, { n: number; depuis: number }>();
  return (cle: string): boolean => {
    const now = Date.now();
    const c = compteurs.get(cle);
    if (!c || now - c.depuis > 3_600_000) {
      compteurs.set(cle, { n: 1, depuis: now });
      return false;
    }
    c.n += 1;
    return c.n > parHeure;
  };
}
