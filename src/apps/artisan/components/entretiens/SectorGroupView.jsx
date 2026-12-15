/**
 * SectorGroupView.jsx - Vue contrats groupés par grand secteur (Programmation)
 * ============================================================================
 * Affiche les contrats groupés par grand secteur géographique (regroupement de
 * codes postaux proches, nommé par sa ville principale), dépliables, avec la
 * commune réelle de chaque client sur sa ligne.
 *
 * Sprint 8 — Enrichissements :
 *   - Filtre par mois de référence (maintenance_month)
 *   - CTA « Planifier » par contrat → crée un entretien à planifier
 *   - CTA « Planifier le grand secteur » bulk → crée pour tous les contrats
 *
 * @version 4.0.0 - Grands secteurs géographiques (2 niveaux)
 * ============================================================================
 */

import { ListeChoix } from '@/components/ui/liste-choix';
import { useState, useMemo } from 'react';
import { MapPin, ChevronDown, ChevronRight, CheckCircle2, Clock, Calendar, Map as MapIcon, Ban } from 'lucide-react';
import { statutVisiteAnnee, compterVisitesAnnee, statutProgrammation, compterProgrammation } from '@/lib/entretienVisitStatus';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SearchBar } from '../shared/SearchBar';
import { MAINTENANCE_MONTHS } from '@services/contracts.service';
import { SectorContracts } from './SectorContracts';

// ============================================================================
// SOUS-COMPOSANTS
// ============================================================================

function GrandSecteurHeader({ group, isExpanded, onToggle, canPlan, onPlanGroup, isPlanningDisabled, plannableCount }) {
  // Avancement sur ce qui est à faire cette année : un refus sort du dénominateur.
  const attendus = group.visitsDone + group.visitsPending;
  const completionPct = attendus > 0 ? Math.round((group.visitsDone / attendus) * 100) : 0;
  const isNonLocalise = group.id === 'non-localise';

  return (
    <div className="flex items-center gap-1 bg-secondary-50">
      <button onClick={onToggle} className="flex-1 flex items-center gap-3 px-4 py-3 text-left min-w-0">
        <div className="flex-shrink-0 text-secondary-400">
          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </div>
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <MapPin className={`h-4 w-4 flex-shrink-0 ${isNonLocalise ? 'text-secondary-400' : 'text-indigo-500'}`} />
          <span className="font-semibold text-secondary-900 truncate uppercase">{group.name}</span>
          <span className="text-xs text-secondary-400 flex-shrink-0">
            {group.totalContracts} contrat{group.totalContracts > 1 ? 's' : ''}
          </span>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="hidden sm:flex items-center gap-2">
            <div className="w-20 h-2 bg-secondary-200 rounded-full overflow-hidden">
              <div className="h-full bg-green-500 rounded-full transition-all" style={{ width: `${completionPct}%` }} />
            </div>
            <span className="text-xs text-secondary-500 w-8 text-right">{completionPct}%</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1 text-green-600">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {group.visitsDone}
            </span>
            <span className="text-secondary-300">|</span>
            <span className="inline-flex items-center gap-1 text-amber-600">
              <Clock className="h-3.5 w-3.5" />
              {group.visitsPending}
            </span>
            {group.visitsRefused > 0 && (
              <>
                <span className="text-secondary-300">|</span>
                <span className="inline-flex items-center gap-1 text-secondary-500" title="Refusés par le client cette année">
                  <Ban className="h-3.5 w-3.5" />
                  {group.visitsRefused}
                </span>
              </>
            )}
          </div>
        </div>
      </button>

      {canPlan && plannableCount > 0 && (
        <button
          onClick={(e) => { e.stopPropagation(); onPlanGroup?.(group); }}
          disabled={isPlanningDisabled}
          className="mr-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors disabled:opacity-50 flex-shrink-0"
          title={`Programmer ${plannableCount} entretien${plannableCount > 1 ? 's' : ''} sur ce grand secteur`}
        >
          <Calendar className="h-3.5 w-3.5" />
          Planifier le grand secteur ({plannableCount})
        </button>
      )}
    </div>
  );
}

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

export function SectorGroupView({
  sectors,
  isLoading,
  onContractClick,
  onPlanContract,
  onPlanSector,
  isPlanningDisabled = false,
  canPlan = false,
  plannedContractIds,
  remindedClientIds,
  onSendReminder,
  canSendReminder = false,
}) {
  // Ouvre sur le mois civil en cours (brief UX P1-14) : voir les entretiens du mois = un clic d'onglet.
  // « Tous les mois » reste au choix dans la liste.
  const [selectedMonth, setSelectedMonth] = useState(() => String(new Date().getMonth() + 1));
  const [searchQuery, setSearchQuery] = useState('');
  // Filtre sur l'avancement de l'année civile (Eric 2026-11-23) : tous, reste à faire
  // (planifiés + à planifier), à planifier seulement, faits.
  const [avancement, setAvancement] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState(new Set());

  // Filtrer par mois de référence + recherche full-text
  const filteredSectors = useMemo(() => {
    if (!sectors) return [];

    const monthValue = selectedMonth ? parseInt(selectedMonth, 10) : null;
    const query = searchQuery.trim().toLowerCase();

    return sectors
      .map((sector) => {
        let filtered = sector.contracts;

        if (monthValue) {
          filtered = filtered.filter((c) => c.maintenance_month === monthValue);
        }

        if (query) {
          filtered = filtered.filter((c) => {
            const haystack = [
              c.client_name,
              c.client_first_name,
              c.client_phone,
              c.client_email,
              c.client_address,
              c.contract_number,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            return haystack.includes(query);
          });
        }

        // Décompte AVANT le filtre d'avancement : les chiffres du filtre restent lisibles.
        const programmation = compterProgrammation(filtered, plannedContractIds);

        if (avancement) {
          filtered = filtered.filter((c) => {
            const st = statutProgrammation(c, plannedContractIds);
            if (avancement === 'reste') return st === 'planifie' || st === 'a_planifier' || (st === null && statutVisiteAnnee(c) === 'a_faire');
            if (avancement === 'a_planifier') return st === 'a_planifier';
            return st === 'realise';
          });
        }

        // Un refus n'est ni fait ni à faire : compté à part (compterVisitesAnnee).
        const compte = compterVisitesAnnee(filtered);

        return {
          ...sector,
          programmation,
          contracts: filtered,
          totalContracts: filtered.length,
          visitsDone: compte.realises,
          visitsRefused: compte.refuses,
          visitsPending: compte.aFaire,
        };
      })
      ;
  }, [sectors, selectedMonth, searchQuery, avancement, plannedContractIds]);
  // Résumé : tous les secteurs (même ceux que le filtre d'avancement vide) ; liste : ceux qui restent.
  const secteursAffiches = useMemo(() => filteredSectors.filter((s) => s.contracts.length > 0), [filteredSectors]);

  // Regrouper les contrats filtrés sous leur grand secteur (2 niveaux : grand
  // secteur → clients). Le code postal n'est plus un niveau de l'arborescence ;
  // la commune réelle est portée par chaque ligne client.
  const grandSecteurs = useMemo(() => {
    const map = new Map();
    for (const s of secteursAffiches) {
      const key = s.grandSecteurId || 'non-localise';
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          name: s.grandSecteurName || 'Non localisé',
          order: s.grandSecteurOrder ?? 9999,
          contracts: [],
          totalContracts: 0,
          visitsDone: 0,
          visitsRefused: 0,
          visitsPending: 0,
        });
      }
      const g = map.get(key);
      g.contracts.push(...s.contracts);
      g.totalContracts += s.totalContracts;
      g.visitsDone += s.visitsDone;
      g.visitsRefused += s.visitsRefused;
      g.visitsPending += s.visitsPending;
    }
    const groups = [...map.values()];
    // Tri des clients par commune puis nom → les clients d'une même ville restent groupés
    for (const g of groups) {
      g.contracts.sort(
        (a, b) =>
          (a.client_city || '').localeCompare(b.client_city || '') ||
          (a.client_name || '').localeCompare(b.client_name || ''),
      );
    }
    return groups.sort(
      (a, b) =>
        (a.id === 'non-localise' ? 1 : 0) - (b.id === 'non-localise' ? 1 : 0) ||
        a.order - b.order ||
        b.visitsPending - a.visitsPending ||
        a.name.localeCompare(b.name),
    );
  }, [secteursAffiches]);

  const toggleGroup = (id) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => setCollapsedGroups(new Set());
  const collapseAll = () => setCollapsedGroups(new Set(grandSecteurs.map((g) => g.id)));

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="h-12 bg-white rounded-lg animate-pulse" />
        ))}
      </div>
    );
  }

  if (!sectors || sectors.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-secondary-200 p-12 text-center">
        <MapIcon className="h-10 w-10 text-secondary-300 mx-auto mb-3" />
        <p className="text-secondary-700 font-medium">Aucun secteur trouvé</p>
        <p className="text-sm text-secondary-500 mt-1">
          Les contrats seront groupés par grand secteur géographique ici.
        </p>
      </div>
    );
  }

  // Stats globales : partition unique (compterProgrammation), mêmes chiffres que l'en-tête
  // de la page — sur les contrats du mois et de la recherche, avant le filtre d'avancement.
  const totalContracts = filteredSectors.reduce((s, sec) => s + sec.programmation.realises + sec.programmation.refuses + sec.programmation.resteAFaire, 0);
  const totalDone = filteredSectors.reduce((s, sec) => s + sec.programmation.realises, 0);
  const totalRefused = filteredSectors.reduce((s, sec) => s + sec.programmation.refuses, 0);
  const totalReste = filteredSectors.reduce((s, sec) => s + sec.programmation.resteAFaire, 0);
  const totalPlanifies = filteredSectors.reduce((s, sec) => s + sec.programmation.planifies, 0);
  const totalAPlanifier = filteredSectors.reduce((s, sec) => s + sec.programmation.aPlanifier, 0);
  const planifiesConnus = !!plannedContractIds;

  return (
    <div className="space-y-4">
      {/* Barre de recherche */}
      <SearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Rechercher par nom, prénom, téléphone, email, adresse..."
        className="max-w-xl"
      />

      {/* Header stats + filtre mois + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-sm text-secondary-600">
          <span>
            <strong>{grandSecteurs.length}</strong> secteur
            {grandSecteurs.length > 1 ? 's' : ''}
          </span>
          <span className="text-secondary-300">|</span>
          <span>
            <strong>{totalContracts}</strong> contrat{totalContracts > 1 ? 's' : ''}
          </span>
          <span className="text-secondary-300">|</span>
          <span className="text-green-600">
            <strong>{totalDone}</strong> fait{totalDone > 1 ? 's' : ''}
          </span>
          <span className="text-secondary-300">|</span>
          <span className="text-amber-600" title="Reste à faire cette année : déjà planifiés + à planifier">
            <strong>{totalReste}</strong> à faire
            {planifiesConnus && (
              <span className="text-secondary-500"> (dont <strong>{totalPlanifies}</strong> planifié{totalPlanifies > 1 ? 's' : ''}, <strong>{totalAPlanifier}</strong> à planifier)</span>
            )}
          </span>
          {totalRefused > 0 && (
            <>
              <span className="text-secondary-300">|</span>
              <span className="text-secondary-500" title="Entretien de l'année refusé par le client : ni à planifier, ni à relancer">
                <strong>{totalRefused}</strong> refusé{totalRefused > 1 ? 's' : ''}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Filtre d'avancement de l'année civile */}
          <SegmentedControl
            value={avancement}
            onChange={setAvancement}
            label="Avancement de l'année"
            options={[
              { value: '', label: 'Tous' },
              { value: 'reste', label: 'Reste à faire', count: totalReste },
              ...(planifiesConnus ? [{ value: 'a_planifier', label: 'À planifier', count: totalAPlanifier }] : []),
              { value: 'faits', label: 'Faits', count: totalDone },
            ]}
          />
          {/* Filtre mois de référence */}
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-secondary-400" />
            <div className="w-44">
              <ListeChoix
                libelle="Mois de référence"
                value={selectedMonth}
                onChange={setSelectedMonth}
                options={[{ value: '', label: 'Tous les mois' }, ...MAINTENANCE_MONTHS.map((m) => ({ value: m.value, label: m.label }))]}
              />
            </div>
          </div>

          {/* Expand/collapse */}
          <div className="flex gap-2">
            <button
              onClick={expandAll}
              className="text-xs text-blue-600 hover:underline"
            >
              Tout déplier
            </button>
            <span className="text-secondary-300">|</span>
            <button
              onClick={collapseAll}
              className="text-xs text-blue-600 hover:underline"
            >
              Tout replier
            </button>
          </div>
        </div>
      </div>

      {/* Message si filtre actif et aucun résultat */}
      {(selectedMonth || searchQuery.trim() || avancement) && secteursAffiches.length === 0 && (
        <div className="bg-white rounded-xl border border-secondary-200 p-8 text-center">
          <Calendar className="h-8 w-8 text-secondary-300 mx-auto mb-2" />
          <p className="text-secondary-500 text-sm">
            Aucun contrat trouvé
            {selectedMonth && (
              <> pour le mois <strong>{MAINTENANCE_MONTHS.find((m) => m.value === parseInt(selectedMonth))?.label}</strong></>
            )}
            {searchQuery.trim() && (
              <> correspondant à « <strong>{searchQuery.trim()}</strong> »</>
            )}
          </p>
        </div>
      )}

      {/* Liste des grands secteurs → clients */}
      {grandSecteurs.length > 0 && (
        <div className="space-y-3">
          {grandSecteurs.map((group) => {
            const isGroupExpanded = searchQuery.trim() ? true : !collapsedGroups.has(group.id);
            // À planifier = ni déjà planifié, ni réalisé, ni refusé par le client.
            const plannable = group.contracts.filter(
              (c) => !plannedContractIds?.has(c.id) && statutVisiteAnnee(c) === 'a_faire',
            );
            const groupPlannable = plannable.length;
            return (
              <div key={group.id} className="bg-white rounded-xl border border-secondary-200 overflow-hidden">
                <GrandSecteurHeader
                  group={group}
                  isExpanded={isGroupExpanded}
                  onToggle={() => toggleGroup(group.id)}
                  canPlan={canPlan}
                  onPlanGroup={(g) => onPlanSector?.({ codePostal: g.name, contracts: plannable })}
                  isPlanningDisabled={isPlanningDisabled}
                  plannableCount={groupPlannable}
                />
                {isGroupExpanded && (
                  <SectorContracts
                    contracts={group.contracts}
                    onContractClick={onContractClick}
                    canPlan={canPlan}
                    onPlanContract={onPlanContract}
                    isPlanningDisabled={isPlanningDisabled}
                    plannedContractIds={plannedContractIds}
                    remindedClientIds={remindedClientIds}
                    onSendReminder={onSendReminder}
                    canSendReminder={canSendReminder}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default SectorGroupView;
