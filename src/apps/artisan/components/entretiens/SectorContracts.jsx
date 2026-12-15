/**
 * SectorContracts.jsx — contrats d'un secteur.
 */

import { useState } from 'react';
import { CheckCircle2, Check, Calendar, Loader2, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { statutVisiteAnnee } from '@/lib/entretienVisitStatus';
import { VisitBadge } from './VisitBadge';
import { EquipmentKindIcons } from '../shared/EquipmentKindIcons';
import { MAINTENANCE_MONTHS } from '@services/contracts.service';

// ============================================================================
// CONSTANTES
// ============================================================================

// Statut de visite de l'année (statutVisiteAnnee) → clé du VisitBadge.
const BADGE_PAR_STATUT = { realise: 'completed', refuse: 'refuse', a_faire: 'pending' };

function ContractRow({
  contract,
  onContractClick,
  canPlan,
  onPlanContract,
  isPlanningDisabled,
  isAlreadyPlanned,
  remindedClientIds,
  onSendReminder,
  canSendReminder,
}) {
  // Statut visite de l'année : réalisé, refusé par le client, ou à faire.
  const statut = statutVisiteAnnee(contract);
  const aFaire = statut === 'a_faire';
  const visitStatus = BADGE_PAR_STATUT[statut];

  // Traité pour l'année = entretien en cours, visite effectuée OU refusée par le client
  const isDone = isAlreadyPlanned || !aFaire;

  // Mois de référence
  const monthLabel = contract.maintenance_month
    ? MAINTENANCE_MONTHS.find((m) => m.value === contract.maintenance_month)?.label
    : null;

  // Bulle SMS : visible uniquement quand le contrat est « à planifier »
  // (même condition que le bouton « Planifier » — jamais sur une ligne grisée,
  // donc jamais sur un refus : on ne relance pas un client qui a dit non).
  const canShowReminder = canSendReminder && !isAlreadyPlanned && aFaire;
  const [smsLoading, setSmsLoading] = useState(false);
  // « Déjà relancé » = DÉRIVÉ de la liste à chaque rendu, jamais figé dans un useState : la ligne
  // peut se monter avant que la requête `remindedClients` ait répondu (les deux requêtes sont
  // indépendantes), et un initialiseur de useState ne se réévalue pas à l'arrivée des données —
  // la bulle serait restée cliquable sur un client déjà relancé.
  const [justSent, setJustSent] = useState(false); // envoi de CETTE session, avant refetch
  // remindedClientIds null/undefined = liste indisponible (chargement ou échec) : on ne SAIT PAS
  // qui a déjà été relancé → on verrouille la bulle plutôt que de risquer un doublon (échouer
  // fort, pas en silence). Un Set vide, lui, est une réponse valide (personne relancé).
  const remindedInconnu = remindedClientIds == null;
  const smsSent = justSent || (remindedClientIds?.has(contract.client_id) ?? false);

  const handleReminderClick = async (e) => {
    e.stopPropagation();
    if (smsLoading || smsSent) return;
    setSmsLoading(true);
    const { error } = await onSendReminder(contract);
    setSmsLoading(false);
    if (error) {
      toast.error(error.message || 'Échec de l\'envoi du SMS');
    } else {
      setJustSent(true);
      toast.success('Rappel envoyé par SMS');
    }
  };

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 pl-11 transition-colors group ${
        isDone ? 'opacity-70' : 'hover:bg-secondary-100'
      }`}
    >
      {/* Nom (cliquable) */}
      <span
        onClick={() => onContractClick?.(contract)}
        className="font-medium text-secondary-900 truncate min-w-0 cursor-pointer hover:text-blue-600 transition-colors"
      >
        {contract.client_name || 'Sans nom'}
      </span>

      {/* Icônes équipements (bûche/flamme/flocon) */}
      <EquipmentKindIcons clientId={contract.client_id} />

      {/* Spacer : pousse le reste à droite (le nom garde son truncate) */}
      <span className="flex-1 min-w-0" />

      {/* Commune réelle du client */}
      {contract.client_city && (
        <span className="text-xs text-secondary-400 flex-shrink-0 hidden sm:inline">
          {contract.client_city}
        </span>
      )}

      {/* Mois de référence */}
      {monthLabel && (
        <span className="text-xs text-secondary-400 flex-shrink-0 hidden sm:inline">
          {monthLabel}
        </span>
      )}

      {/* Tarif */}
      {contract.amount ? (
        <span className="text-xs font-medium text-blue-700 flex-shrink-0">
          {new Intl.NumberFormat('fr-FR', {
            style: 'currency',
            currency: 'EUR',
            maximumFractionDigits: 0,
          }).format(contract.amount)}
        </span>
      ) : null}

      {/* Badge visite */}
      <VisitBadge status={visitStatus} />

      {/* Bulle SMS rappel — uniquement « à planifier » */}
      {canShowReminder && (
        <button
          onClick={handleReminderClick}
          disabled={smsLoading || smsSent || remindedInconnu}
          title={
            remindedInconnu
              ? 'Historique des rappels indisponible — envoi bloqué pour éviter un doublon'
              : smsSent
                ? 'Rappel déjà envoyé cette année'
                : 'Envoyer un rappel d\'entretien par SMS'
          }
          className={`inline-flex items-center justify-center p-1.5 rounded border transition-colors flex-shrink-0 ${
            smsSent
              ? 'border-green-300 text-green-600 bg-green-50'
              : 'border-secondary-300 text-secondary-600 bg-white hover:bg-teal-50 hover:border-teal-400 hover:text-teal-700'
          } disabled:opacity-60`}
        >
          {smsLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : smsSent ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <MessageSquare className="h-3.5 w-3.5" />
          )}
        </button>
      )}

      {/* CTA Planifier / badge Planifié / rien (visite déjà effectuée, ou refusée par le client) */}
      {canPlan &&
        (isAlreadyPlanned ? (
          <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-green-600 bg-green-50 border border-green-200 rounded flex-shrink-0">
            <CheckCircle2 className="h-3 w-3" />
            Planifié
          </span>
        ) : !aFaire ? null : (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onPlanContract?.(contract);
            }}
            disabled={isPlanningDisabled}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-600 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 transition-all disabled:opacity-50 flex-shrink-0"
            title="Programmer un entretien"
          >
            <Calendar className="h-3 w-3" />
            Planifier
          </button>
        ))}
    </div>
  );
}

export function SectorContracts({
  contracts,
  onContractClick,
  canPlan,
  onPlanContract,
  isPlanningDisabled,
  plannedContractIds,
  remindedClientIds,
  onSendReminder,
  canSendReminder,
}) {
  return (
    <div className="bg-white border-t border-secondary-100">
      <div className="divide-y divide-secondary-100">
        {contracts.map((contract) => (
          <ContractRow
            key={contract.id}
            contract={contract}
            onContractClick={onContractClick}
            canPlan={canPlan}
            onPlanContract={onPlanContract}
            isPlanningDisabled={isPlanningDisabled}
            isAlreadyPlanned={plannedContractIds?.has(contract.id) ?? false}
            remindedClientIds={remindedClientIds}
            onSendReminder={onSendReminder}
            canSendReminder={canSendReminder}
          />
        ))}
      </div>
    </div>
  );
}
