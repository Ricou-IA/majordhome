/**
 * BandeauFusionnee.jsx - Majord'home Artisan
 * ============================================================================
 * Bandeau d'une fiche absorbée par une fusion : il remplace « Ce client est archivé ».
 * Pas de « Désarchiver » : la base refuse de rouvrir une fiche fusionnée.
 * ============================================================================
 */

import { Link } from 'react-router-dom';
import { GitMerge } from 'lucide-react';
import { formatDateFR } from '@/lib/utils';
import { casseTitre } from '@/lib/clientsAffichage';

/**
 * @param {object} props
 * @param {{ mergedInto: string, mergedAt: string | null, survivant: { id: string, display_name?: string, client_number?: string } | null }} props.fusion
 */
export function BandeauFusionnee({ fusion }) {
  const s = fusion.survivant;
  const date = fusion.mergedAt ? ` le ${formatDateFR(fusion.mergedAt)}` : '';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-st-attente bg-st-attente-bg px-4 py-3">
      <p className="flex items-center gap-2 text-sm font-medium text-st-attente">
        <GitMerge className="h-5 w-5 shrink-0" aria-hidden="true" />
        {s
          ? `Cette fiche a été fusionnée dans ${casseTitre(s.display_name || 'une autre fiche')}${s.client_number ? ` (${s.client_number})` : ''}${date}.`
          : `Cette fiche a été fusionnée${date}.`}
      </p>
      {s && (
        <Link to={`/clients/${s.id}`} className="text-sm font-medium text-primary-700 hover:underline">
          Ouvrir la fiche
        </Link>
      )}
    </div>
  );
}

export default BandeauFusionnee;
