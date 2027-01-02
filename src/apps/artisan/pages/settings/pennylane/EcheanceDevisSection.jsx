// src/apps/artisan/pages/settings/pennylane/EcheanceDevisSection.jsx
// ============================================================================
// Réglage « Prolonger les devis restés sans réponse » (settings.pennylane.devis_sans_expiration) et son bilan.
// Un devis expiré ne peut plus être accepté ni refusé dans Pennylane : Arpet repousse donc son échéance.
// La règle vit dans la base (migration 20270109_1), l'envoi dans l'edge pennylane-quotes-sweep.
// L'état du formulaire et l'enregistrement restent dans FacturationTab.
// ============================================================================
import { AlertTriangle } from 'lucide-react';
import { Squelette } from '@/components/ui/squelette';
import { usePennylaneProlongations } from '@hooks/usePennylane';
import { JOURS_BILAN } from '@/lib/prolongationDevis';

const ECHECS_AFFICHES = 10;

function Bilan({ enregistre }) {
  const { bilan, isLoading, error } = usePennylaneProlongations();

  if (isLoading) return <Squelette className="mt-3 h-4 w-72" />;
  if (error) return <p className="mt-3 text-xs text-st-alerte">Bilan des prolongations indisponible : {error.message || 'erreur inconnue'}</p>;
  if (!bilan) return null;

  const { prolongations, echecs, suspendu } = bilan;
  if (!enregistre && prolongations === 0 && echecs.length === 0) return null;

  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-secondary-700">
        {prolongations === 0
          ? 'Aucun devis prolongé pour l’instant. Arpet vérifie les échéances toutes les 5 minutes.'
          : `${prolongations} ${prolongations > 1 ? 'prolongations' : 'prolongation'} ces ${JOURS_BILAN} derniers jours.`}
      </p>

      {suspendu && (
        <div className="flex items-start gap-2 rounded-lg bg-st-alerte-bg p-3 text-sm text-st-alerte">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Les prolongations sont suspendues pendant 24 heures : Pennylane a renvoyé un autre montant HT pour le
            devis {suspendu}. Contrôlez-le dans Pennylane.
          </p>
        </div>
      )}

      {echecs.length > 0 && (
        <div className="text-xs text-secondary-700">
          <p className="font-medium text-st-alerte">
            {echecs.length > 1 ? `${echecs.length} devis n’ont pas pu être prolongés.` : 'Un devis n’a pas pu être prolongé.'}{' '}
            Nouvel essai sous 24 heures.
          </p>
          <ul className="mt-1 space-y-0.5">
            {echecs.slice(0, ECHECS_AFFICHES).map((e) => (
              <li key={e.id}><span className="font-medium text-secondary-900">{e.numero}</span> : {e.phrase}</li>
            ))}
          </ul>
          {echecs.length > ECHECS_AFFICHES && <p className="mt-1 text-secondary-500">et {echecs.length - ECHECS_AFFICHES} de plus</p>}
        </div>
      )}
    </div>
  );
}

/**
 * @param {object} p
 * @param {boolean} p.coche       valeur du formulaire
 * @param {boolean} p.enregistre  valeur en base
 * @param {boolean} p.actif       Pennylane est activé pour l'organisation
 * @param {(coche: boolean) => void} p.onChange
 */
export default function EcheanceDevisSection({ coche, enregistre, actif, onChange }) {
  return (
    <section className={actif ? '' : 'opacity-50 pointer-events-none'}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-secondary-500 mb-3">Échéance des devis</h3>
      <div className="flex items-start gap-3">
        <input
          id="devis-sans-expiration"
          type="checkbox"
          checked={coche}
          disabled={!actif}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
        />
        <div className="min-w-0 flex-1">
          <label htmlFor="devis-sans-expiration" className="block cursor-pointer">
            <span className="block text-sm font-medium text-secondary-900">Prolonger les devis restés sans réponse</span>
            <span className="block text-xs text-secondary-500">
              Quand un devis arrive à son échéance, Arpet la repousse dans Pennylane à la fin du mois, avec 15 jours au moins.
              Vous pouvez ainsi l&apos;accepter ou le refuser à tout moment. Les devis déjà expirés sont prolongés eux aussi.
            </span>
            <span className="mt-1 block text-xs text-secondary-500">
              Vos prix restent valables jusqu&apos;à la nouvelle date. Un devis accepté, refusé ou facturé n&apos;est jamais modifié.
            </span>
          </label>
          {actif && <Bilan enregistre={enregistre} />}
        </div>
      </div>
    </section>
  );
}
