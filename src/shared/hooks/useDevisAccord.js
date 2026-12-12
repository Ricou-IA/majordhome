/**
 * useDevisAccord.js — envoi d'un devis au client et suivi de son accord.
 *
 * `envoyerAuClient` et `copierLien` sont la SEULE voie d'envoi d'un devis depuis l'écran :
 * PDF généré (même chaîne que « Générer PDF ») → photo de ce que le client lira → dépôt du
 * PDF sous le chemin de l'envoi → edge `devis-accord`. Les mutations rejettent sur un refus
 * (unwrapResult) : l'appelant fait try/catch + toast.
 */
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { devisAccordService } from '@services/devisAccord.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { photoDuDevis } from '@/lib/devisAccord';
import { devisKeys, entretienSavKeys } from './cacheKeys';

/**
 * @param {string | null | undefined} quoteId
 * @param {{ detail?: boolean }} [options] `detail` : lire aussi signature, photo envoyée et détails techniques
 */
export function useDevisAccord(quoteId, { detail = false } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  const [enCours, setEnCours] = useState(null); // 'email' | 'lien' | 'note' | null
  const verrou = useRef(false); // l'état « en cours » n'arrive qu'au rendu suivant : un double clic enverrait deux fois

  const { data, isLoading, error } = useQuery({
    queryKey: detail ? devisKeys.accordDetail(orgId, quoteId) : devisKeys.accord(orgId, quoteId),
    queryFn: () => unwrapResult(detail ? devisAccordService.getDetail(orgId, quoteId) : devisAccordService.getAccord(orgId, quoteId)),
    enabled: !!orgId && !!quoteId,
    staleTime: 15_000,
  });

  const relire = () => {
    queryClient.invalidateQueries({ queryKey: devisKeys.all(orgId) });
    queryClient.invalidateQueries({ queryKey: entretienSavKeys.all(orgId) });
  };

  const sousVerrou = async (quoi, fn) => {
    if (verrou.current) return null;
    verrou.current = true;
    setEnCours(quoi);
    try {
      return await fn();
    } finally {
      verrou.current = false;
      setEnCours(null);
      relire();
    }
  };

  /** Génère le PDF, le dépose, et rend ce que l'edge attend. */
  const preparer = async ({ quote, lines, totals, settings, devisConfig }) => {
    const { genererPdfDevis } = await import('@/apps/artisan/components/devis/devisPdfExport');
    const { blob, model, avertissements } = await genererPdfDevis({ orgId, quote, lines, totals, settings, devisConfig });
    const envoiId = crypto.randomUUID();
    await unwrapResult(devisAccordService.deposerPdfEnvoi(orgId, quote.id, envoiId, blob));
    return { envoiId, photo: photoDuDevis(model, quote), avertissements };
  };

  /** @returns {Promise<{ sent_to: string, lien: string, avertissements: string[] } | null>} null = un envoi est déjà en cours */
  const envoyerAuClient = (devis) => sousVerrou('email', async () => {
    const { envoiId, photo, avertissements } = await preparer(devis);
    const res = await unwrapResult(devisAccordService.envoyer({ orgId, quoteId: devis.quote.id, envoiId, photo }));
    return { ...res, avertissements };
  });

  /** @returns {Promise<{ lien: string, avertissements: string[] } | null>} */
  const obtenirLien = (devis) => sousVerrou('lien', async () => {
    const { envoiId, photo, avertissements } = await preparer(devis);
    const res = await unwrapResult(devisAccordService.lien({ orgId, quoteId: devis.quote.id, envoiId, photo }));
    return { ...res, avertissements };
  });

  /** @param {{ reponse: 'accepte'|'refuse', motif: string, commentaire?: string }} note */
  const noter = (note) => sousVerrou('note', () => unwrapResult(devisAccordService.noter({ orgId, quoteId, note })));

  /**
   * Ouvre le PDF du devis envoyé : le devis signé après un accord en ligne, sinon le PDF tel qu'envoyé.
   * @returns {Promise<{ ok: boolean, repli?: boolean }>} `repli` : le devis signé n'a pas pu être préparé
   */
  const ouvrirPdf = async () => {
    const { data: lien, error: err } = await devisAccordService.urlPdfDeLAccord({ orgId, quoteId, accord: data });
    if (err || !lien?.url) return { ok: false };
    window.open(lien.url, '_blank', 'noopener');
    if (lien.fabrique) relire();
    return { ok: true, repli: lien.repli };
  };

  return { accord: data ?? null, isLoading, error, envoyerAuClient, obtenirLien, noter, ouvrirPdf, enCours };
}
