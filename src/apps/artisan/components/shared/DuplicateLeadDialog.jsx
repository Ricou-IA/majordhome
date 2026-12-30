/**
 * DuplicateLeadDialog.jsx — « Ce lead existe déjà » (un seul mot, celui du menu : ni « prospect » ni « carte », 2026-12-20)
 * ============================================================================
 * Dialogue partagé du filet anti-doublon de leads. Affiché au moment de créer
 * un lead (kanban « Nouveau lead ») ou un prospect walk-in (Planning) quand
 * findPotentialDuplicates trouve des leads actifs partageant téléphone / email
 * / nom+prénom.
 *
 * Les doublons se cherchent dans toute l'entreprise : un lead que la personne ne voit pas dit
 * seulement qui le suit, et `ouvreLaFiche` (l'action principale ouvre le lead) ne lui est pas proposé.
 *
 * Les décisions remontent via callbacks :
 *   - onPrimaryAction(candidate) : lier/ouvrir la carte existante (CTA principal)
 *   - onCreateAnyway()           : créer malgré tout (jamais bloquant)
 *   - onCancel()                 : revenir au formulaire
 * ============================================================================
 */

import { AlertTriangle, ExternalLink } from 'lucide-react';
import { formatDateShortFR } from '@/lib/utils';
import { useAuth } from '@contexts/AuthContext';
import { useDroits } from '@hooks/useDroits';
import { useLeadCommercials } from '@hooks/useLeads';
import { leadEstLeMien } from '@/lib/perimetre';

const REASON_LABELS = {
  client: 'même client',
  phone: 'même téléphone',
  email: 'même email',
  name: 'même nom',
};

export function DuplicateLeadDialog({
  open,
  candidates = [],
  primaryActionLabel = null,
  onPrimaryAction = null,
  ouvreLaFiche = false,
  onCreateAnyway,
  onCancel,
}) {
  const { organization } = useAuth();
  const { peut, moi } = useDroits('pipeline');
  const { commercials } = useLeadCommercials(open ? organization?.id : null);
  if (!open) return null;

  const visible = (c) => peut('view', leadEstLeMien(c, moi));
  const suiviPar = (c) => c.suivi_par || commercials.find((x) => x.id === c.assigned_user_id)?.full_name || null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4">
      <div className="w-full min-w-0 max-w-md max-sm:max-w-[calc(100vw-2rem)] bg-white rounded-xl shadow-xl overflow-hidden">
        {/* En-tête avertissement */}
        <div className="flex items-start gap-3 px-5 py-4 bg-amber-50 border-b border-amber-200">
          <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-amber-800">
              {candidates.length > 1 ? 'Ces leads existent déjà' : 'Ce lead existe déjà'}
            </p>
            <p className="text-sm text-amber-700">
              Un lead correspond aux informations saisies : en créer un second
              éclate le suivi (RDV et devis répartis sur deux leads).
            </p>
          </div>
        </div>

        {/* Candidats */}
        <div className="max-h-72 overflow-y-auto divide-y divide-secondary-100">
          {candidates.map((c) => (
            <div key={c.id} className="px-5 py-3 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-secondary-900 truncate">
                  {c.display_name || `${c.last_name || ''} ${c.first_name || ''}`.trim() || 'Sans nom'}
                </p>
                <p className="text-xs text-secondary-500 truncate">
                  {[
                    visible(c) ? c.status_label : `déjà suivi par ${suiviPar(c) || 'l’entreprise'}`,
                    c.city,
                    c.created_at ? `créé le ${formatDateShortFR(c.created_at)}` : null,
                  ].filter(Boolean).join(' · ')}
                </p>
                <p className="text-xs text-amber-700">
                  {(c.matchReasons || []).map((r) => REASON_LABELS[r] || r).join(', ')}
                </p>
              </div>
              {primaryActionLabel && onPrimaryAction && (visible(c) || !ouvreLaFiche) && (
                <button
                  type="button"
                  onClick={() => onPrimaryAction(c)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors flex-shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {primaryActionLabel}
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Footer : créer quand même reste possible (homonymes légitimes) */}
        <div className="flex items-center justify-end gap-3 px-5 py-3 border-t border-secondary-200 bg-secondary-50">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm text-secondary-700 hover:bg-secondary-200 rounded-lg transition-colors"
          >
            Retour
          </button>
          <button
            type="button"
            onClick={onCreateAnyway}
            className="px-4 py-2 text-sm text-amber-700 border border-amber-300 hover:bg-amber-50 rounded-lg transition-colors"
          >
            Créer quand même
          </button>
        </div>
      </div>
    </div>
  );
}

export default DuplicateLeadDialog;
