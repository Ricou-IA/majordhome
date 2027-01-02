import { ListeChoix } from '@/components/ui/liste-choix';
import { useState, useCallback } from 'react';
import { toast } from 'sonner';
import { FileText, Loader2, Save, Plus, X, Settings, ClipboardList, Ban } from 'lucide-react';
import { logger } from '@/lib/logger';
import { useClientContract } from '@hooks/useContracts';
import { CONTRACT_STATUSES, MAINTENANCE_MONTHS } from '@services/contracts.service';
import { formatEuro } from '@/lib/utils';
import { formatDateForInput, formatDateFR } from '@/lib/utils';
import { FormField, TextInput, SelectInput, TextArea } from '@/apps/artisan/components/FormFields';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateInput } from '@/components/ui/date-input';
import { CreateContractModal } from '@/apps/artisan/components/entretiens/CreateContractModal';
import { ContractPricingSection } from './ContractPricingSection';
import { MensualisationLienBouton } from './MensualisationLienBouton';
import { ContractPdfSection } from './ContractPdfSection';
import { useDevisByClient } from '@hooks/useDevis';
import { useCanAccess } from '@hooks/usePermissions';
import DevisStatusBadge from '@/apps/artisan/components/devis/DevisStatusBadge';
import DevisModal from '@/apps/artisan/components/devis/DevisModal';
import { ContractEquipmentsSection } from './ContractEquipmentsSection';
import { ContractVisitsSection } from './ContractVisitsSection';

// ============================================================================
// SOUS-COMPOSANTS
// ============================================================================

const ContractStatusBadge = ({ status }) => {
  const found = CONTRACT_STATUSES.find((s) => s.value === status);
  if (!found) return null;
  return (
    <span className={`inline-flex items-center px-2.5 py-1 text-xs font-medium rounded-full border ${found.color}`}>
      {found.label}
    </span>
  );
};

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

const CANCELLATION_REASONS = [
  { value: 'demenagement', label: 'Déménagement' },
  { value: 'concurrent', label: 'Parti chez un concurrent' },
  { value: 'prix', label: 'Raison tarifaire' },
  { value: 'insatisfaction', label: 'Insatisfaction service' },
  { value: 'plus_equipement', label: "N'a plus l'équipement" },
  { value: 'deces', label: 'Décès' },
  { value: 'archivage_client', label: 'Client archivé' },
  { value: 'autre', label: 'Autre' },
];

export const TabContrat = ({ clientId, orgId, userId, client }) => {
  const {
    contract,
    isLoading,
    updateContract,
    isUpdating,
    closeContract,
    isClosing,
    deleteContract,
    isDeleting,
  } = useClientContract(clientId);

  const { can } = useCanAccess();
  const peutModifier = can('contrats', 'edit');
  const [isEditing, setIsEditing] = useState(false);
  const [contractForm, setContractForm] = useState({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [closeReasonDetail, setCloseReasonDetail] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [openDevisId, setOpenDevisId] = useState(null);
  const { quotes: clientQuotes } = useDevisByClient(clientId);

  const initForm = useCallback((c) => {
    setContractForm({
      status: c?.status || 'active',
      startDate: formatDateForInput(c?.start_date) || '',
      endDate: formatDateForInput(c?.end_date) || '',
      maintenanceMonth: c?.maintenance_month || '',
      amount: c?.amount || '',
      estimatedTime: c?.estimated_time || '',
      notes: c?.notes || '',
    });
  }, []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 text-primary-600 animate-spin" />
      </div>
    );
  }

  if (!contract) {
    return (
      <div className="text-center py-12">
        <FileText className="w-12 h-12 text-secondary-300 mx-auto" />
        <p className="mt-4 text-secondary-700 font-medium">Aucun contrat d&apos;entretien</p>
        <p className="mt-1 text-sm text-secondary-500">Ce client n&apos;a pas encore de contrat.</p>
        {peutModifier && (
          <button
            onClick={() => setShowCreateModal(true)}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Créer un contrat
          </button>
        )}
        <CreateContractModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          preSelectedClient={client ? {
            id: client.id,
            last_name: client.last_name,
            first_name: client.first_name,
            address: client.address,
            postal_code: client.postal_code,
            city: client.city,
            display_name: client.display_name,
            has_active_contract: false,
          } : null}
        />
      </div>
    );
  }

  const handleSaveContract = async () => {
    try {
      await updateContract(contract.id, {
        status: contractForm.status,
        startDate: contractForm.startDate || null,
        endDate: contractForm.endDate || null,
        maintenanceMonth: contractForm.maintenanceMonth || null,
        amount: contractForm.amount || null,
        estimatedTime: contractForm.estimatedTime || null,
        notes: contractForm.notes || null,
      });
      toast.success('Contrat mis à jour');
      setIsEditing(false);
    } catch (err) {
      logger.error('[TabContrat] updateContract error:', err);
      toast.error('Erreur lors de la mise à jour');
    }
  };

  const handleDeleteContract = async () => {
    try {
      await deleteContract(contract.id);
      toast.success('Contrat supprimé');
    } catch (err) {
      logger.error('[TabContrat] deleteContract error:', err);
      toast.error('Erreur lors de la suppression');
    }
    setShowDeleteConfirm(false);
  };

  return (
    <div className="space-y-6">
      {/* Header contrat */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ContractStatusBadge status={contract.status} />
          {contract.contract_number && (
            <span className="text-sm font-mono text-secondary-500">{contract.contract_number}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isEditing ? peutModifier && (
            <button
              onClick={() => { initForm(contract); setIsEditing(true); }}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
            >
              <Settings className="w-4 h-4" />
              Modifier
            </button>
          ) : (
            <>
              <button
                onClick={() => setIsEditing(false)}
                className="px-3 py-1.5 text-sm text-secondary-600 hover:bg-secondary-100 rounded-lg transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={handleSaveContract}
                disabled={isUpdating}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
              >
                {isUpdating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Enregistrer
              </button>
            </>
          )}
        </div>
      </div>

      {/* Détails contrat */}
      {isEditing ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FormField label="Statut">
            <SelectInput value={contractForm.status} onChange={(v) => setContractForm((p) => ({ ...p, status: v }))} options={CONTRACT_STATUSES} />
          </FormField>
          <FormField label="Montant (€)">
            <TextInput value={contractForm.amount} onChange={(v) => setContractForm((p) => ({ ...p, amount: v }))} placeholder="0.00" type="number" />
          </FormField>
          <FormField label="Date début">
            <DateInput libelle="Date début" value={contractForm.startDate} onChange={(v) => setContractForm((p) => ({ ...p, startDate: v }))} />
          </FormField>
          <FormField label="Date fin">
            <DateInput libelle="Date fin" value={contractForm.endDate} onChange={(v) => setContractForm((p) => ({ ...p, endDate: v }))} />
          </FormField>
          <FormField label="Mois d'entretien">
            <ListeChoix
              libelle="Mois d'entretien"
              value={contractForm.maintenanceMonth || ''}
              onChange={(v) => setContractForm((p) => ({ ...p, maintenanceMonth: v ? parseInt(v) : '' }))}
              options={[{ value: '', label: 'Non défini' }, ...MAINTENANCE_MONTHS.map((m) => ({ value: m.value, label: m.label }))]}
            />
          </FormField>
          <FormField label="Tps estimé (heures)">
            <TextInput value={contractForm.estimatedTime} onChange={(v) => setContractForm((p) => ({ ...p, estimatedTime: v }))} placeholder="Ex: 1.5" type="number" />
          </FormField>
          <div className="md:col-span-2">
            <FormField label="Notes">
              <TextArea value={contractForm.notes} onChange={(v) => setContractForm((p) => ({ ...p, notes: v }))} placeholder="Notes sur le contrat..." rows={2} />
            </FormField>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Montant</p>
            <p className="mt-1 text-sm text-secondary-900">
              {contract.amount ? formatEuro(contract.amount) : '-'}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Mois d&apos;entretien</p>
            <p className="mt-1 text-sm text-secondary-900">
              {contract.maintenance_month ? MAINTENANCE_MONTHS.find((m) => m.value === contract.maintenance_month)?.label : '-'}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Tps estimé</p>
            <p className="mt-1 text-sm text-secondary-900">
              {contract.estimated_time ? `${Number(contract.estimated_time)}h` : '-'}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Date historique</p>
            <p className="mt-1 text-sm text-secondary-900">{formatDateFR(contract.start_date)}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Date signature contrat</p>
            <p className="mt-1 text-sm text-secondary-900">{contract.signed_at ? formatDateFR(contract.signed_at) : '-'}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Date fin</p>
            <p className="mt-1 text-sm text-secondary-900">{formatDateFR(contract.end_date)}</p>
          </div>
          {contract.notes && (
            <div className="md:col-span-3">
              <p className="text-xs font-medium text-secondary-500 uppercase tracking-wider">Notes</p>
              <p className="mt-1 text-sm text-secondary-600">{contract.notes}</p>
            </div>
          )}
          {contract.status === 'cancelled' && contract.cancellation_reason && (
            <div className="md:col-span-3">
              <p className="text-xs font-medium text-red-500 uppercase tracking-wider">Raison de clôture</p>
              <p className="mt-1 text-sm text-red-700">
                {CANCELLATION_REASONS.find((r) => r.value === contract.cancellation_reason)?.label || contract.cancellation_reason}
                {contract.cancelled_at && (
                  <span className="text-secondary-500 ml-2">— le {formatDateFR(contract.cancelled_at)}</span>
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {!isEditing && <ContractEquipmentsSection contractId={contract.id} />}
      {!isEditing && <ContractPricingSection contractId={contract.id} contract={contract} client={client} />}
      {!isEditing && <MensualisationLienBouton contract={contract} client={client} />}
      {!isEditing && <ContractPdfSection contract={contract} clientId={clientId} client={client} orgId={orgId} lectureSeule={!peutModifier} />}
      {!isEditing && <ContractVisitsSection contract={contract} orgId={orgId} userId={userId} />}

      {!isEditing && peutModifier && (
        <div className="pt-4 border-t border-secondary-200 flex items-center gap-3">
          {contract.status !== 'cancelled' && (
            <button
              onClick={() => { setCloseReason(''); setCloseReasonDetail(''); setShowCloseModal(true); }}
              disabled={isClosing}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-amber-700 hover:bg-amber-50 rounded-lg transition-colors disabled:opacity-50"
            >
              {isClosing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ban className="w-4 h-4" />}
              Clore le contrat
            </button>
          )}
          {/* La base refusait déjà : le bouton ne s'affiche plus qu'à l'administrateur */}
          {can('contrats', 'delete') && (
            <button
              onClick={() => setShowDeleteConfirm(true)}
              disabled={isDeleting}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
            >
              {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              Supprimer le contrat
            </button>
          )}
        </div>
      )}

      {/* Section Devis */}
      {clientQuotes.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-secondary-500 uppercase tracking-wider mb-3 flex items-center gap-2">
            <ClipboardList className="w-4 h-4" />
            Devis ({clientQuotes.length})
          </h3>
          <div className="space-y-2">
            {clientQuotes.map((quote) => (
              <button
                key={quote.id}
                onClick={() => setOpenDevisId(quote.id)}
                className="w-full flex items-center justify-between px-4 py-3 rounded-lg border border-secondary-200 bg-white hover:border-primary-300 hover:bg-primary-50/50 transition-colors text-left"
              >
                <div className="flex items-center gap-3">
                  <FileText className="w-4 h-4 text-primary-500" />
                  <div>
                    <span className="text-sm font-medium text-secondary-900">{quote.quote_number}</span>
                    {quote.subject && <p className="text-xs text-secondary-500 truncate max-w-[200px]">{quote.subject}</p>}
                  </div>
                  <DevisStatusBadge status={quote.status} />
                </div>
                <span className="text-sm font-medium text-secondary-900">{formatEuro(quote.total_ttc)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Modal détail devis */}
      {openDevisId && (
        <DevisModal
          quoteId={openDevisId}
          onClose={() => setOpenDevisId(null)}
          onStatusChange={() => {}}
        />
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title="Supprimer le contrat"
        description="Voulez-vous vraiment supprimer ce contrat ? Cette action est irréversible."
        confirmLabel="Supprimer"
        variant="destructive"
        onConfirm={handleDeleteContract}
        loading={isDeleting}
      />

      {/* Modale clôture contrat */}
      <ConfirmDialog
        open={showCloseModal}
        onOpenChange={setShowCloseModal}
        title="Clore le contrat"
        description=""
        confirmLabel="Clore le contrat"
        variant="destructive"
        onConfirm={async () => {
          const reason = closeReason === 'autre' && closeReasonDetail
            ? closeReasonDetail
            : closeReason;
          if (!reason) {
            toast.error('Veuillez sélectionner une raison de clôture');
            return;
          }
          try {
            await closeContract(contract.id, reason);
            toast.success('Contrat clos');
            setShowCloseModal(false);
          } catch (err) {
            logger.error('[TabContrat] closeContract error:', err);
            toast.error('Erreur lors de la clôture');
          }
        }}
        loading={isClosing}
      >
        <div className="space-y-3 mt-2">
          <p className="text-sm text-secondary-600">
            Le contrat sera marqué comme clos. Sélectionnez la raison :
          </p>
          <div className="space-y-2">
            {CANCELLATION_REASONS.map((r) => (
              <label key={r.value} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="close-reason"
                  checked={closeReason === r.value}
                  onChange={() => setCloseReason(r.value)}
                  className="w-4 h-4 text-primary-600 border-secondary-300 focus:ring-primary-500"
                />
                <span className="text-sm text-secondary-700">{r.label}</span>
              </label>
            ))}
          </div>
          {closeReason === 'autre' && (
            <TextInput
              value={closeReasonDetail}
              onChange={(v) => setCloseReasonDetail(v)}
              placeholder="Précisez la raison..."
            />
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
};
