/**
 * ContractVisitsSection.jsx — visites annuelles du contrat.
 */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, ClipboardList, CalendarCheck, CalendarX2, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import { logger } from '@/lib/logger';
import { useContractVisits, useContractMutations } from '@hooks/useContracts';
import { clientKeys } from '@hooks/useClients';
import { formatDateForInput, formatDateFR } from '@/lib/utils';
import { FormField, TextInput } from '@/apps/artisan/components/FormFields';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useCanAccess } from '@hooks/usePermissions';
import { DateInput } from '@/components/ui/date-input';
import { aujourdhuiIso } from '@/lib/datesFr';

export const ContractVisitsSection = ({ contract, orgId, userId }) => {
  const queryClient = useQueryClient();
  const { can } = useCanAccess();
  const { visits, isLoading, refresh: refreshVisits } = useContractVisits(contract.id);
  const { recordVisit, isRecordingVisit, clearVisit, isClearingVisit } = useContractMutations();
  const [editingYear, setEditingYear] = useState(null);
  const [visitForm, setVisitForm] = useState({ date: '', notes: '', status: 'completed' });
  const [clearingVisit, setClearingVisit] = useState(null); // visite à effacer (confirmation ouverte)

  const currentYear = new Date().getFullYear();
  const startYear = contract.start_date
    ? new Date(contract.start_date).getFullYear()
    : currentYear;
  const endYear = contract.end_date
    ? new Date(contract.end_date).getFullYear()
    : currentYear;
  const maxYear = Math.min(endYear, currentYear);
  const years = [];
  for (let y = maxYear; y >= startYear; y--) {
    years.push(y);
  }

  const visitsByYear = {};
  (visits || []).forEach((v) => {
    visitsByYear[v.visit_year] = v;
  });

  const handleRecordVisit = async (year) => {
    const isRefusal = visitForm.status === 'cancelled';
    // Campagne en cours : le passage se valide par le certificat signé sur la carte Entretien.
    // Une date saisie ici bascule (ou crée) une carte « Réalisé » sans certificat — vécu
    // VERMONT 2026-10-19 : date de prise de RDV saisie comme date de passage, RDV en novembre,
    // carte fantôme facturée. Seul le refus reste saisissable pour l'année en cours.
    if (!isRefusal && year === currentYear) {
      toast.error(`Le passage ${currentYear} se valide par le certificat d’entretien, depuis la carte Entretien.`);
      return;
    }
    if (!isRefusal && !visitForm.date) {
      toast.error('La date de passage est requise');
      return;
    }
    // Une visite consigne un passage déjà fait : programmer = planifier un RDV (garde DB 20260928_1).
    if (!isRefusal && visitForm.date > formatDateForInput(new Date())) {
      toast.error('La date de passage ne peut pas être dans le futur. Pour programmer un entretien, planifiez un RDV.');
      return;
    }
    try {
      await recordVisit({
        contractId: contract.id,
        orgId,
        year,
        visitDate: isRefusal ? null : visitForm.date,
        status: visitForm.status || 'completed',
        notes: visitForm.notes || null,
        userId,
      });
      toast.success(`Visite ${year} enregistrée`);
      setEditingYear(null);
      setVisitForm({ date: '', notes: '', status: 'completed' });
      refreshVisits();
      if (contract.client_id) {
        queryClient.invalidateQueries({ queryKey: clientKeys.detail(contract.client_id) });
      }
    } catch (err) {
      logger.error('[ContractVisits] recordVisit error:', err);
      toast.error(err?.message || "Erreur lors de l'enregistrement");
    }
  };

  // Saisie par erreur (date ou refus) : la ligne repasse « En attente ». La RPC remet aussi la
  // carte Kanban à sa place si la visite l'avait basculée en Réalisé (cf. entretiensService.clearVisit).
  const handleClearVisit = async () => {
    const visit = clearingVisit;
    if (!visit) return;
    try {
      const result = await clearVisit({ visitId: visit.id, contractId: contract.id, year: visit.visit_year });
      const revertedTo = result?.card_reverted_to;
      toast.success(
        revertedTo
          ? `Visite ${visit.visit_year} effacée — la carte entretien est remise ${revertedTo === 'planifie' ? 'en « Planifié »' : 'en « À planifier »'}`
          : `Visite ${visit.visit_year} effacée`
      );
      setClearingVisit(null);
      setEditingYear(null);
      setVisitForm({ date: '', notes: '', status: 'completed' });
      refreshVisits();
      if (contract.client_id) {
        queryClient.invalidateQueries({ queryKey: clientKeys.detail(contract.client_id) });
      }
    } catch (err) {
      logger.error('[ContractVisits] clearVisit error:', err);
      toast.error(err?.message || "Erreur lors de l'effacement");
    }
  };

  const openForm = (year) => {
    const existing = visitsByYear[year];
    setVisitForm({
      date: existing?.visit_date || aujourdhuiIso(),
      notes: existing?.notes || '',
      status: year === currentYear ? 'cancelled' : (existing?.status || 'completed'),
    });
    setEditingYear(year);
  };

  return (
    <div className="pt-6 border-t border-secondary-200">
      <h4 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
        <ClipboardList className="w-4 h-4 text-secondary-500" />
        Visites d&apos;entretien
      </h4>
      {isLoading ? (
        <div className="flex items-center justify-center py-4">
          <Loader2 className="w-5 h-5 text-primary-600 animate-spin" />
        </div>
      ) : years.length === 0 ? (
        <p className="text-sm text-secondary-500 italic py-2">
          Renseignez la date de début du contrat pour voir l&apos;historique des visites.
        </p>
      ) : (
        <div className="space-y-1">
          {years.map((year) => {
            const visit = visitsByYear[year];
            const isCompleted = visit?.status === 'completed';
            const isRefused = visit?.status === 'cancelled';
            const isEditingThis = editingYear === year;

            return (
              <div key={year}>
                <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                  isCompleted ? 'bg-green-50' : isRefused ? 'bg-red-50' : 'bg-secondary-50'
                }`}>
                  <span className="text-sm font-semibold text-secondary-900 w-12">{year}</span>

                  {isCompleted ? (
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
                      <span className="text-sm text-green-700">
                        Réalisé le {formatDateFR(visit.visit_date)}
                      </span>
                      {visit.technician_name && (
                        <span className="text-xs text-green-600">• {visit.technician_name}</span>
                      )}
                      {visit.notes && (
                        <span className="text-xs text-secondary-500 truncate" title={visit.notes}>
                          — {visit.notes}
                        </span>
                      )}
                    </div>
                  ) : isRefused ? (
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <XCircle className="w-4 h-4 text-red-500 flex-shrink-0" />
                      <span className="text-sm text-red-700">Refusé par le client</span>
                      {visit.notes && (
                        <span className="text-xs text-red-600 truncate" title={visit.notes}>
                          — {visit.notes}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <CalendarX2 className="w-4 h-4 text-amber-500 flex-shrink-0" />
                      <span className="text-sm text-amber-700">
                        {year < currentYear ? 'Non réalisé' : 'En attente'}
                      </span>
                    </div>
                  )}

                  {!isEditingThis && can('entretiens', 'edit') && (
                    <button
                      onClick={() => openForm(year)}
                      className="flex-shrink-0 text-xs px-2.5 py-1 text-primary-600 hover:bg-primary-50 rounded-md transition-colors"
                    >
                      {isCompleted || isRefused ? 'Modifier' : 'Enregistrer'}
                    </button>
                  )}
                </div>

                {isEditingThis && (
                  <div className="ml-12 mt-1 p-3 bg-primary-50 border border-primary-200 rounded-lg space-y-3">
                    {year === currentYear && (
                      <p className="text-xs text-secondary-600">
                        Le passage {currentYear} se valide par le certificat d’entretien, depuis la carte Entretien : seul un refus du client se saisit ici.
                      </p>
                    )}
                    <div className="flex items-center gap-4">
                      <label className={`flex items-center gap-2 ${year === currentYear ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                        <input
                          type="radio"
                          name={`visit-status-${year}`}
                          checked={visitForm.status === 'completed'}
                          disabled={year === currentYear}
                          onChange={() => setVisitForm((p) => ({ ...p, status: 'completed' }))}
                          className="w-4 h-4 text-green-600 border-secondary-300 focus:ring-green-500"
                        />
                        <CheckCircle2 className="w-4 h-4 text-green-600" />
                        <span className="text-sm text-secondary-700">Passage réalisé</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name={`visit-status-${year}`}
                          checked={visitForm.status === 'cancelled'}
                          onChange={() => setVisitForm((p) => ({ ...p, status: 'cancelled' }))}
                          className="w-4 h-4 text-red-600 border-secondary-300 focus:ring-red-500"
                        />
                        <XCircle className="w-4 h-4 text-red-500" />
                        <span className="text-sm text-secondary-700">Proposé mais refusé par le client</span>
                      </label>
                    </div>
                    {visitForm.status === 'cancelled' ? (
                      <div>
                        <FormField label="Motif du refus">
                          <TextInput
                            value={visitForm.notes}
                            onChange={(v) => setVisitForm((p) => ({ ...p, notes: v }))}
                            placeholder="Ex: Client absent, ne souhaite pas l'entretien cette année..."
                          />
                        </FormField>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <FormField label="Date de passage" required>
                          <DateInput
                            libelle="Date de passage"
                            value={visitForm.date}
                            onChange={(v) => setVisitForm((p) => ({ ...p, date: v }))}
                            max={formatDateForInput(new Date())}
                          />
                        </FormField>
                        <FormField label="Note (optionnel)">
                          <TextInput
                            value={visitForm.notes}
                            onChange={(v) => setVisitForm((p) => ({ ...p, notes: v }))}
                            placeholder="Ex: RAS, remplacement filtre..."
                          />
                        </FormField>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleRecordVisit(year)}
                        disabled={isRecordingVisit}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                      >
                        {isRecordingVisit ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
                        Valider
                      </button>
                      <button
                        onClick={() => { setEditingYear(null); setVisitForm({ date: '', notes: '', status: 'completed' }); }}
                        className="px-3 py-1.5 text-sm text-secondary-600 hover:bg-secondary-100 rounded-lg transition-colors"
                      >
                        Annuler
                      </button>
                      {visit && (
                        <button
                          type="button"
                          onClick={() => setClearingVisit(visit)}
                          disabled={isClearingVisit}
                          title="Saisie par erreur : la ligne repasse « En attente »"
                          className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          Effacer la saisie
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!clearingVisit}
        onOpenChange={(open) => { if (!open) setClearingVisit(null); }}
        title={`Effacer la visite ${clearingVisit?.visit_year ?? ''}`}
        description={
          clearingVisit?.status === 'completed' && clearingVisit?.visit_year === currentYear
            ? "La ligne repasse « En attente » et la carte entretien du Kanban est remise à sa place (Planifié si un RDV est posé, sinon À planifier). Refusé si l'entretien est facturé ou porte un certificat signé."
            : 'La ligne repasse « En attente ». Rien d\'autre n\'est touché.'
        }
        confirmLabel="Effacer"
        variant="destructive"
        onConfirm={handleClearVisit}
        loading={isClearingVisit}
      />
    </div>
  );
};
