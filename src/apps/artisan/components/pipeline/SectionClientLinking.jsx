/**
 * SectionClientLinking.jsx — rattachement du lead à un client.
 */

import { LinkedClientCard } from '@/apps/artisan/components/shared/LinkedClientCard';
import { Search, PenLine, Unlink, Link2, X, Loader2, Plus } from 'lucide-react';
import { SectionTitle, inputClass } from '@/apps/artisan/components/FormFields';

// ============================================================================
// CLIENT LINKING
// ============================================================================

export const SectionClientLinking = ({
  linkedClient,
  editClientMode,
  setEditClientMode,
  handleUnlinkClient,
  isEditing,
  showLinkSearch,
  setShowLinkSearch,
  clientSearchQuery,
  searchClient,
  showClientDropdown,
  setShowClientDropdown,
  clientSearching,
  clientResults,
  handleSelectClient,
  clearClientSearch,
  // Bug #5 ROGERO : recherche customer Pennylane (cache D.5 + live)
  pennylaneResults = [],
  pennylaneSearching = false,
  handleImportPennylane,
  isImportingPennylane = false,
  // faux : la fenêtre appelante ne répercute pas les coordonnées sur la fiche client (Nouveau devis)
  allowEdit = true,
}) => (
  <div className="mb-2">
    {linkedClient ? (
      <>
        <div className="flex items-center gap-2">
          <SectionTitle>Client lié</SectionTitle>
          <button
            type="button"
            onClick={handleUnlinkClient}
            className="flex items-center gap-1 text-xs text-secondary-400 hover:text-red-500 transition-colors -mt-1"
            title="Délier le client"
          >
            <Unlink className="h-3.5 w-3.5" />
          </button>
        </div>
        <LinkedClientCard
          name={linkedClient.display_name}
          clientNumber={linkedClient.client_number}
          city={linkedClient.city}
        >
          {allowEdit && <button
            type="button"
            onClick={() => setEditClientMode(!editClientMode)}
            className={`flex items-center gap-1 text-xs px-2 py-1 rounded-md transition-colors shrink-0 ${
              editClientMode
                ? 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                : 'bg-blue-100 text-blue-600 hover:bg-blue-200'
            }`}
            title={editClientMode ? 'Désactiver la modification' : 'Modifier les infos client'}
          >
            <PenLine className="h-3 w-3" />
            {editClientMode ? 'Modification' : 'Modifier'}
          </button>}
        </LinkedClientCard>
        {editClientMode && (
          <div className="mt-1.5 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-700">
            Les modifications des champs contact seront répercutées sur la fiche client à l&apos;enregistrement
          </div>
        )}
      </>
    ) : (
      <>
        {isEditing && !showLinkSearch ? (
          <button
            type="button"
            onClick={() => setShowLinkSearch(true)}
            className="flex items-center gap-2 w-full px-3 py-2.5 border border-dashed border-secondary-300 rounded-lg text-sm text-secondary-500 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50/50 transition-colors"
          >
            <Link2 className="h-4 w-4" />
            Lier à un client existant
          </button>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <SectionTitle>Client existant</SectionTitle>
              {isEditing && (
                <button
                  type="button"
                  onClick={() => { setShowLinkSearch(false); clearClientSearch(); }}
                  className="flex items-center text-xs text-secondary-400 hover:text-secondary-600 transition-colors -mt-1"
                  title="Fermer la recherche"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="relative">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
                <input
                  type="text"
                  value={clientSearchQuery}
                  onChange={(e) => {
                    searchClient(e.target.value);
                    setShowClientDropdown(true);
                  }}
                  onFocus={() => {
                    if (clientSearchQuery.length >= 2) setShowClientDropdown(true);
                  }}
                  onBlur={() => setTimeout(() => setShowClientDropdown(false), 200)}
                  className={`${inputClass} pl-9`}
                  placeholder="Rechercher un client existant..."
                />
                {(clientSearching || pennylaneSearching) && (
                  <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-secondary-400" />
                )}
              </div>
              {showClientDropdown && (clientResults.length > 0 || pennylaneResults.length > 0) && (
                <div className="absolute z-50 w-full mt-1 bg-white border border-secondary-200 rounded-lg shadow-lg max-h-72 overflow-y-auto">
                  {/* Résultats Majord'home */}
                  {clientResults.map((client) => (
                    <button
                      key={`mdh-${client.id}`}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectClient(client)}
                      className="w-full text-left px-3 py-2.5 hover:bg-blue-50 transition-colors border-b border-secondary-100 last:border-b-0"
                    >
                      <span className="text-sm font-medium text-secondary-900 block truncate">
                        {client.display_name}
                      </span>
                      <span className="text-xs text-secondary-500">
                        {client.client_number}{client.city ? ` — ${client.city}` : ''}{client.phone ? ` — ${client.phone}` : ''}
                      </span>
                    </button>
                  ))}
                  {/* Résultats Pennylane (bug #5 ROGERO) */}
                  {pennylaneResults.length > 0 && (
                    <>
                      <div className="px-3 py-1.5 bg-indigo-50 text-xs font-semibold text-indigo-700 uppercase tracking-wide border-y border-indigo-100">
                        Dans Pennylane (à importer)
                      </div>
                      {pennylaneResults.map((plCust) => (
                        <div
                          key={`pl-${plCust.pennylane_id}`}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-indigo-50/50 transition-colors border-b border-secondary-100 last:border-b-0"
                        >
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium text-secondary-900 block truncate">
                              {plCust.name || `${plCust.first_name || ''} ${plCust.last_name || ''}`.trim() || `Customer ${plCust.pennylane_id}`}
                            </span>
                            <span className="text-xs text-secondary-500">
                              {plCust.external_reference ? `${plCust.external_reference} — ` : ''}
                              {plCust.city || ''}
                              {plCust.phone ? ` — ${plCust.phone}` : ''}
                              {plCust.email ? ` — ${plCust.email}` : ''}
                            </span>
                          </div>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleImportPennylane?.(plCust)}
                            disabled={isImportingPennylane}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-primary-600 text-white hover:bg-primary-700 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Importer ce client depuis Pennylane"
                          >
                            {isImportingPennylane ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Plus className="h-3 w-3" />
                            )}
                            Importer
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
              {showClientDropdown && clientSearchQuery.length >= 2
                && !clientSearching && !pennylaneSearching
                && clientResults.length === 0 && pennylaneResults.length === 0 && (
                <div className="absolute z-50 w-full mt-1 bg-white border border-secondary-200 rounded-lg shadow-lg px-3 py-3 text-sm text-secondary-500 italic">
                  Aucun client trouvé (Arpet + Pennylane)
                </div>
              )}
            </div>
          </>
        )}
      </>
    )}
  </div>
);
