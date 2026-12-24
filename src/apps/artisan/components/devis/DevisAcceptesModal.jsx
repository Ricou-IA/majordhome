/**
 * DevisAcceptesModal.jsx — Arpet
 * ============================================================================
 * Quel devis le client a-t-il accepté ? Ouverte au passage du lead en « Gagné » quand
 * plusieurs devis sont possibles, et depuis la fiche chantier pour rattacher ou changer.
 * ============================================================================
 */
import { useState } from 'react';
import { FileSignature } from 'lucide-react';
import { devisAcceptes } from '@/lib/devisAuGain';
import { formatEuro } from '@/lib/utils';
import { FenetreQualification } from '../shared/FenetreQualification';
import DevisStatusBadge from './DevisStatusBadge';

/**
 * @param {object} p
 * @param {object[]} p.devis             devis proposés (`devisAcceptables`)
 * @param {string} [p.clientName]
 * @param {string} p.libelleValider
 * @param {boolean} [p.loading]
 * @param {() => void} p.onClose
 * @param {(ids: string[]) => void} p.onValider
 */
export function DevisAcceptesModal({ devis, clientName, libelleValider, loading = false, onClose, onValider }) {
  const dejaAcceptes = devisAcceptes(devis).map((q) => q.id);
  const [choisis, setChoisis] = useState(dejaAcceptes);
  const basculer = (id) => setChoisis((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <FenetreQualification
      icon={FileSignature}
      ton="blue"
      titre="Quel devis est accepté ?"
      sousTitre={clientName}
      libelleValider={libelleValider}
      loading={loading}
      // tout décocher n'a de sens que pour retirer un devis accepté par erreur
      disabled={!choisis.length && !dejaAcceptes.length}
      onClose={onClose}
      onValider={() => onValider(choisis)}
    >
      <ul className="max-h-72 space-y-2 overflow-y-auto">
        {devis.map((q) => (
          <li key={q.id}>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-secondary-200 px-3 py-2 hover:bg-secondary-50">
              <input
                type="checkbox"
                checked={choisis.includes(q.id)}
                onChange={() => basculer(q.id)}
                disabled={loading}
                className="mt-0.5 h-4 w-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2 text-sm font-medium text-secondary-900">
                  <span className="truncate">{q.quote_number}</span>
                  <span className="shrink-0 tabular-nums">{formatEuro(Number(q.total_ht) || 0)} HT</span>
                </span>
                <span className="mt-1 flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-secondary-500">{q.subject}</span>
                  <DevisStatusBadge status={q.status} />
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </FenetreQualification>
  );
}
