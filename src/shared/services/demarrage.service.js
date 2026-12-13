import { supabase } from '@lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';

/**
 * Ce que seule la base sait du démarrage d'une entreprise (public.org_demarrage_etat, migration
 * 20261221_4) : types d'équipement, tarifs, équipe, clients. Administrateur actif seulement ;
 * l'entreprise est dérivée du compte, aucun identifiant n'est envoyé.
 * L'encadré se calcule ailleurs, à un seul endroit : src/lib/organisation/demarrage.js.
 */
export const demarrageService = {
  /** @returns {Promise<{ data: { types_equipement: boolean, tarifs: boolean, equipe: boolean, clients: boolean }|null, error: Error|null }>} */
  async getEtat() {
    return withErrorHandling(async () => {
      const { data, error } = await supabase.rpc('org_demarrage_etat');
      if (error) throw error;
      return data;
    }, 'demarrageService.getEtat');
  },
};
