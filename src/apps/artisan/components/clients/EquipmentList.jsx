/**
 * EquipmentList.jsx - Majord'home Artisan
 * ============================================================================
 * Liste des équipements d'un client.
 * Affiche : type, marque/modèle, statut contrat, dates, actions.
 * 
 * @example
 * <EquipmentList 
 *   equipments={equipments}
 *   onAdd={() => setShowAddModal(true)}
 *   onEdit={(eq) => openEditModal(eq)}
 *   onDelete={(eq) => confirmDelete(eq)}
 * />
 * ============================================================================
 */

import { useState } from 'react';
import { Wrench, Plus } from 'lucide-react';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { EquipmentCard } from './EquipmentCard';

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

/**
 * Liste des équipements d'un client
 * 
 * @param {Object} props
 * @param {Array} props.equipments - Liste des équipements
 * @param {boolean} [props.loading] - Chargement en cours
 * @param {Function} [props.onAdd] - Callback ajout
 * @param {Function} [props.onEdit] - Callback édition
 * @param {Function} [props.onDelete] - Callback suppression
 * @param {Function} [props.onPartsToQuote] - (equipment, choix) : pièces détachées choisies → devis SAV (fiche client)
 * @param {Function} [props.onPartsToSav] - (equipment, choix) : pièces détachées choisies → demande SAV du client
 * @param {Object<string, number>} [props.partsSelectionVersions] - par équipement : change quand sa sélection doit être vidée
 * @param {Object<string, Array>|null} [props.modelDocumentsMap] - documents du modèle par équipement ; absent ⇒ lus par le bloc pièces
 * @param {boolean} [props.readOnly] - Mode lecture seule
 */
export function EquipmentList({
  equipments = [],
  loading = false,
  onAdd,
  onEdit,
  onDelete,
  onAddToContract,
  onRemoveFromContract,
  hasContract = false,
  contractEquipmentIds = new Set(),
  productDocumentsMap = {},
  modelDocumentsMap = null,
  canUploadDocument = false,
  canDeleteDocument = false,
  canDeposerLarge = false,
  estAdminDocuments = false,
  onUploadDocument,
  onDeleteDocument,
  onChangerTypeDocument,
  onPartsToQuote,
  onPartsToSav,
  partsSelectionVersions = {},
  readOnly = false,
}) {
  const [expandedId, setExpandedId] = useState(null);
  const { index: referentiel } = useEquipmentReferential();

  const toggleExpand = (id) => {
    setExpandedId(prev => prev === id ? null : id);
  };

  // État vide
  if (!loading && equipments.length === 0) {
    return (
      <div className="text-center py-8">
        <div className="w-12 h-12 bg-secondary-100 rounded-full flex items-center justify-center mx-auto mb-3">
          <Wrench className="w-6 h-6 text-secondary-400" />
        </div>
        <p className="text-secondary-500 mb-4">Aucun équipement enregistré</p>
        {!readOnly && onAdd && (
          <button
            onClick={onAdd}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Ajouter un équipement
          </button>
        )}
      </div>
    );
  }

  // Chargement
  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map(i => (
          <div key={i} className="bg-white border border-secondary-200 rounded-lg p-4 animate-pulse">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-secondary-200 rounded-lg" />
              <div className="flex-1">
                <div className="h-5 w-32 bg-secondary-200 rounded mb-2" />
                <div className="h-4 w-48 bg-secondary-200 rounded" />
              </div>
              <div className="h-6 w-24 bg-secondary-200 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* En-tête avec bouton ajouter */}
      {!readOnly && onAdd && (
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-medium text-secondary-700">
            {equipments.length} équipement{equipments.length !== 1 ? 's' : ''}
          </h3>
          <button
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Ajouter
          </button>
        </div>
      )}

      {/* Liste des équipements */}
      {equipments.map(equipment => (
        <EquipmentCard
          key={equipment.id}
          equipment={equipment}
          onEdit={readOnly ? undefined : onEdit}
          onDelete={readOnly ? undefined : onDelete}
          onAddToContract={readOnly ? undefined : onAddToContract}
          onRemoveFromContract={readOnly ? undefined : onRemoveFromContract}
          hasContract={hasContract}
          isLinkedToContract={contractEquipmentIds.has(equipment.id)}
          expanded={expandedId === equipment.id}
          onToggleExpand={() => toggleExpand(equipment.id)}
          referentiel={referentiel}
          productDocuments={productDocumentsMap[equipment.supplier_product_id] || []}
          modelDocuments={modelDocumentsMap ? modelDocumentsMap[equipment.id] || [] : undefined}
          canUploadDocument={!readOnly && canUploadDocument}
          canDeleteDocument={!readOnly && canDeleteDocument}
          canDeposerLarge={!readOnly && canDeposerLarge}
          estAdminDocuments={!readOnly && estAdminDocuments}
          onUploadDocument={readOnly ? undefined : onUploadDocument}
          onDeleteDocument={readOnly ? undefined : onDeleteDocument}
          onChangerTypeDocument={readOnly ? undefined : onChangerTypeDocument}
          onPartsToQuote={readOnly ? undefined : onPartsToQuote}
          onPartsToSav={readOnly ? undefined : onPartsToSav}
          partsSelectionVersion={partsSelectionVersions[equipment.id] || 0}
        />
      ))}
    </div>
  );
}

// ============================================================================
// EXPORTS
// ============================================================================

export default EquipmentList;
