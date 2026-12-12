/**
 * useEnvoiDepuisSaisie — envoyer un devis SAV au client depuis la fenêtre de saisie (création ou modification),
 * sans repasser par la fiche du devis (Eric 2026-12-12 : « ça évite de cliquer une fois de plus »).
 * Le devis est d'abord ENREGISTRÉ par la fenêtre ; ce qui part est relu en base, jamais l'état de l'écran.
 * L'envoi lui-même reste `useDevisAccord` (seule voie d'envoi).
 */
import { useDevisAccord } from '@hooks/useDevisAccord';
import { devisService, computeQuoteTotals } from '@services/devis.service';

/**
 * @param {{ quoteId?: string | null, settings: object, devisConfig: object }} p `quoteId` : devis en cours de modification
 * @returns {{ envoyer: (quoteId: string, canal: 'email' | 'lien') => Promise<object | null>, enCours: string | null }}
 */
export function useEnvoiDepuisSaisie({ quoteId = null, settings, devisConfig }) {
  const envoi = useDevisAccord(quoteId);

  const envoyer = async (id, canal) => {
    const [{ data: quote, error: e1 }, { data: lines, error: e2 }] = await Promise.all([
      devisService.getQuoteById(id), devisService.getQuoteLines(id),
    ]);
    if (e1 || e2 || !quote) throw new Error('le devis enregistré n’a pas pu être relu');
    const devis = { quote, lines, totals: computeQuoteTotals(lines, quote.global_discount_percent), settings, devisConfig };
    return canal === 'lien' ? envoi.obtenirLien(devis) : envoi.envoyerAuClient(devis);
  };

  return { envoyer, enCours: envoi.enCours };
}

export default useEnvoiDepuisSaisie;
