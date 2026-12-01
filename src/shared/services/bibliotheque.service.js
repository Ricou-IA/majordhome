/**
 * bibliotheque.service.js — Bibliothèque des documents d'appareil
 * ============================================================================
 * Une seule lecture : la RPC `bibliotheque_lire` (migration 20261203_3, droit `documents.view`) rend en un objet
 * les documents partagés entre les entreprises et ceux de l'entreprise, leurs liens aux modèles et les modèles du
 * référentiel. Le tableau croisé se bâtit dans `src/lib/documents/bibliotheque.js`. Aucune écriture ici :
 * l'administration de la bibliothèque commune se fait depuis Baikal.
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';
import { storageService } from '@services/storage.service';
import { sourceOuverture } from '@/lib/documents/bibliotheque';

export const bibliothequeService = {
  /** `{ documents, liens, modeles }` pour l'entreprise. */
  async lire(orgId) {
    return withErrorHandling(async () => {
      if (!orgId) throw new Error('[bibliothequeService] orgId est requis');
      const { data, error } = await supabase.rpc('bibliotheque_lire', { p_org_id: orgId });
      if (error) throw error;
      return data;
    }, 'bibliotheque.lire');
  },

  /**
   * URL signée (1 h) d'un document : le fichier de l'entreprise, sinon la copie de l'espace commun. `data` nul sans
   * erreur = le document n'a encore aucun fichier lisible par cette entreprise (partagé, pas encore préparé).
   */
  async urlDocument(doc) {
    const source = sourceOuverture(doc);
    if (!source) return { data: null, error: null };
    const { url, error } = await storageService.getSignedUrl(source.bucket, source.chemin, 3600);
    return { data: url, error };
  },
};
