/**
 * useMetreDevis — métré fumisterie d'un devis en cours de saisie (sorti de CreateDevisModal, 2026-12-04).
 * Le métré validé est enregistré APRÈS le devis ; « Retirer le métré » retire ses lignes tout de suite et le métré
 * enregistré à l'enregistrement du devis. Un échec du métré est dit, jamais avalé : le devis existe quoi qu'il arrive.
 */

import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { useFumMetreMutations, useFumMetreByQuote } from '@hooks/useFumisterie';
import { logger } from '@lib/logger';
import { effacerBrouillonMetre } from './metre/useMetreDraft';

/**
 * @param {object} p
 * @param {string} p.orgId
 * @param {string} [p.userId]
 * @param {string|null} p.quoteId devis modifié (édition), sinon null
 * @param {string|null} [p.leadId]
 * @param {string|null} [p.interventionId]
 */
export function useMetreDevis({ orgId, userId, quoteId, leadId, interventionId }) {
  const edition = !!quoteId;
  const { saveMetre, removeMetre } = useFumMetreMutations(orgId);
  // Métré fumisterie validé (relevé + résultat figé), enregistré APRÈS création du devis
  const [metre, setMetre] = useState(null);
  // « Retirer le métré » : ses lignes sont retirées tout de suite, le métré enregistré l'est à l'enregistrement du devis.
  const [metreRetire, setMetreRetire] = useState(false);
  // Métré déjà enregistré (édition) : une réinjection remplace SES lignes au lieu de les doubler.
  const metreEnregistreQ = useFumMetreByQuote(orgId, quoteId || null);
  const metrePrecedent = metre ? metre.resultat?.lignes ?? null
    : !edition || metreRetire ? null
    : metreEnregistreQ.isSuccess ? metreEnregistreQ.data?.resultat?.lignes ?? null
    : undefined; // pas encore lu, ou lecture en échec : on ne devine pas
  // Métré du devis à reprendre (« Reprendre le relevé ») : celui de la session, sinon celui qui est enregistré.
  const metreActuel = metre ? { configurationId: metre.configurationId, releve: metre.releve }
    : edition && !metreRetire && metreEnregistreQ.data ? { configurationId: metreEnregistreQ.data.configuration_id, releve: metreEnregistreQ.data.releve }
    : null;
  // Brouillon du métré rangé par dossier : devis modifié, sinon lead, sinon carte SAV ; aucun ⇒ pas de brouillon.
  // Le devis d'abord : un nouveau devis du même lead ne reprend pas le relevé d'un autre devis.
  const dossierMetre = (edition ? `devis-${quoteId}` : null) || leadId || (interventionId ? `intervention-${interventionId}` : null);

  const enregistrerMetre = async (id, message) => {
    try {
      await saveMetre({ ...metre, quoteId: id, createdBy: userId });
      effacerBrouillonMetre(userId, dossierMetre);
    } catch (err) { logger.error('[useMetreDevis] saveMetre', err); toast.warning(message); }
  };

  /** Après l'enregistrement d'un devis modifié : enregistre le métré de la session, ou retire celui qu'on a retiré. */
  const appliquerSurDevisModifie = async (id) => {
    if (metre) await enregistrerMetre(id, 'Devis enregistré, mais le relevé de métré n\x27a pas pu être enregistré');
    else if (metreRetire) {
      try { await removeMetre(id); } catch (err) { logger.error('[useMetreDevis] removeMetre', err); toast.warning('Devis enregistré, mais le métré n\x27a pas pu être retiré'); }
    }
  };

  const valider = useCallback((m) => { setMetre(m); setMetreRetire(false); }, []);
  const retirer = useCallback(() => { setMetre(null); setMetreRetire(true); }, []);
  /** Lignes remplacées (devis type, famille) : le métré injecté n'a plus de lignes. */
  const oublier = useCallback(() => setMetre(null), []);

  return { metre, metrePrecedent, metreActuel, dossierMetre, enregistrerMetre, appliquerSurDevisModifie, valider, retirer, oublier };
}
