import { useState, useMemo, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { useClientEquipments, usePricingEquipmentTypes, clientKeys } from '@hooks/useClients';
import { useClientContract, useContractEquipments, contractKeys } from '@hooks/useContracts';
import { useProductDocumentsByProductIds } from '@hooks/useSuppliers';
import { useEquipmentModelDocuments, useEquipmentDocumentMutations } from '@hooks/useEquipmentDocuments';
import { useCanAccess } from '@hooks/usePermissions';
import { contractsService } from '@services/contracts.service';
import { equipmentsService } from '@services/equipments.service';
import { savService } from '@services/sav.service';
import { reduireImage } from '@/lib/imageResize';
import { EquipmentList } from '@/apps/artisan/components/clients/EquipmentList';
import { EquipmentFormModal } from '@/apps/artisan/components/clients/EquipmentFormModal';
import { PartsToSavQuote } from '@/apps/artisan/components/equipements/PartsToSavQuote';
import { PartsToSavDemand } from '@/apps/artisan/components/equipements/PartsToSavDemand';
import { peutRangerSurDemandeSav } from '@/lib/savCloture';
import { moduleActif } from '@/lib/modules';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { logger } from '@lib/logger';

export const TabEquipments = ({ clientId, client = null, prefillDraft = null, onPrefillConsumed }) => {
  const { organization, effectiveRole } = useAuth();
  const orgId = organization?.id;
  const { can } = useCanAccess();
  const { settings } = useOrgSettings();
  // Pièces détachées choisies sur une carte équipement → demande SAV → devis (PartsToSavQuote)
  const [partsFlow, setPartsFlow] = useState(null); // { equipment, choix, carte }
  // Pièces choisies → demande SAV ouverte du client, créée au besoin (PartsToSavDemand) — ouvert au technicien
  const [partsDemand, setPartsDemand] = useState(null); // { equipment, choix }
  // Par équipement : changer la valeur vide SA sélection de pièces (devis créé, pièces rangées)
  const [partsSelectionVersions, setPartsSelectionVersions] = useState({});
  const viderSelection = (equipmentId) => setPartsSelectionVersions((v) => ({ ...v, [equipmentId]: (v[equipmentId] || 0) + 1 }));
  const [showModal, setShowModal] = useState(false);
  const [editingEquipment, setEditingEquipment] = useState(null);
  const [isUploadingNameplate, setIsUploadingNameplate] = useState(false);
  const [prefillEquipment, setPrefillEquipment] = useState(null);
  const [deletingEquipment, setDeletingEquipment] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const {
    equipments, isLoading,
    addEquipment, isAdding,
    updateEquipment, isUpdating,
    deleteEquipment,
  } = useClientEquipments(clientId);
  const { equipmentTypes } = usePricingEquipmentTypes();
  const { contract } = useClientContract(clientId);
  // Mutations du hook (mutateAsync rejette sur refus) : un appel direct au service
  // renverrait `{ error }` sans throw et le catch ne verrait jamais le refus.
  const {
    equipments: contractEquipments,
    error: contractEquipmentsError,
    addEquipment: addEquipmentToContract,
    removeEquipment: removeEquipmentFromContract,
  } = useContractEquipments(contract?.id);
  const queryClient = useQueryClient();

  // Si la liste des liens ne charge pas, tout apparaît « Hors contrat » : le dire,
  // sinon l'écran invite à rattacher des équipements qui le sont déjà.
  useEffect(() => {
    if (!contractEquipmentsError) return;
    logger.error('[TabEquipments] Liens contrat illisibles:', contractEquipmentsError);
    toast.error('Les équipements liés au contrat n\'ont pas pu être chargés — le statut affiché n\'est pas fiable.');
  }, [contractEquipmentsError]);

  const hasContract = !!contract?.id;
  const contractEquipmentIds = useMemo(() => {
    return new Set((contractEquipments || []).map(e => e.id));
  }, [contractEquipments]);

  // Récupérer les docs des produits liés aux équipements
  const linkedProductIds = useMemo(() => {
    return [...new Set(equipments.filter(e => e.supplier_product_id).map(e => e.supplier_product_id))];
  }, [equipments]);
  const { documents: allProductDocs } = useProductDocumentsByProductIds(linkedProductIds);

  // Map productId → documents[]
  const productDocumentsMap = useMemo(() => {
    const map = {};
    for (const doc of allProductDocs) {
      if (!map[doc.supplier_product_id]) map[doc.supplier_product_id] = [];
      map[doc.supplier_product_id].push(doc);
    }
    return map;
  }, [allProductDocs]);

  // Documents du modèle (notice, vue éclatée) : partagés par marque + modèle, lus par equipment_id.
  // Dépôt = droit clients.edit (le technicien peut) ; retrait = org_admin seul (comme toute suppression).
  const equipmentIds = useMemo(() => equipments.map((e) => e.id), [equipments]);
  const { documentsByEquipmentId: modelDocumentsMap } = useEquipmentModelDocuments(equipmentIds);
  const { upload: uploadModelDocument, remove: removeModelDocument, changerType: changerTypeDocument } = useEquipmentDocumentMutations();
  const handleUploadDocument = (equipment, payload) => uploadModelDocument({ equipment, ...payload });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: contractKeys.all(orgId) });
    queryClient.invalidateQueries({ queryKey: clientKeys.equipments(orgId, clientId) });
    if (contract?.id) {
      queryClient.invalidateQueries({ queryKey: contractKeys.equipments(orgId, contract.id) });
    }
  };

  // Une demande SAV déjà ouverte pour le client reçoit le devis (même anti-doublon que le RDV SAV du planning) ;
  // sinon la demande est d'abord créée. Les services renvoient { error } sans throw : on le lit.
  const peutDevisSav = !!client?.id && can('devis', 'create') && can('sav', 'create');
  const peutRanger = !!client?.id && moduleActif(settings, 'entretiens') && peutRangerSurDemandeSav({ canEditClient: can('clients', 'edit') });
  const handlePartsToSav = (equipment, choix) => {
    if (partsDemand || !choix?.length) return; // un enchaînement à la fois
    setPartsDemand({ equipment, choix });
  };
  const handlePartsToQuote = async (equipment, choix) => {
    const { data: openId, error } = await savService.getOpenSavCardId(clientId);
    if (error) {
      logger.error('[TabEquipments] demande SAV ouverte illisible:', error);
      toast.error('Les demandes SAV du client n\'ont pas pu être lues. Réessayez.');
      return;
    }
    let carte = null;
    if (openId) {
      const lue = await savService.getCardById(openId);
      if (lue.error || !lue.data) {
        logger.error('[TabEquipments] carte SAV illisible:', lue.error);
        toast.error('La demande SAV ouverte de ce client n\'a pas pu être lue. Réessayez.');
        return;
      }
      carte = lue.data;
      toast.info('Une demande SAV est déjà ouverte pour ce client : le devis s\'y rattache.');
    }
    setPartsFlow({ equipment, choix, carte });
  };

  const handleOpenAdd = () => { setEditingEquipment(null); setShowModal(true); };
  const handleOpenEdit = (equipment) => { setEditingEquipment(equipment); setShowModal(true); };
  const handleCloseModal = () => {
    setShowModal(false);
    setEditingEquipment(null);
    setPrefillEquipment(null);
  };

  // Pré-remplissage venu de l'investigation bâtiment (panneau DPE de la fiche).
  // La catégorie deduite du DPE est resolue vers un type de LA grille de l'org :
  // `equipment_type_id` lui est propre, on ne peut pas le deviner en dur.
  // Aucun type correspondant → on ouvre quand même la modale, l'utilisateur
  // choisit ; mieux vaut un formulaire à compléter qu'un bouton sans effet.
  useEffect(() => {
    if (!prefillDraft) return;
    const match = equipmentTypes.find((t) => t.equipment_category === prefillDraft.category);
    setPrefillEquipment({
      equipment_type_id: match?.id || '',
      installation_year: prefillDraft.installationYear || '',
      notes: prefillDraft.notes || '',
    });
    setEditingEquipment(null); // reste en mode AJOUT → onSubmit = handleAdd
    setShowModal(true);
    onPrefillConsumed?.();
  }, [prefillDraft, equipmentTypes, onPrefillConsumed]);

  const handleAdd = async (formData) => {
    try {
      const payload = {
        equipmentTypeId: formData.equipmentTypeId,
        brand: formData.brand,
        model: formData.model,
        serialNumber: formData.serialNumber,
        installationYear: formData.installationYear,
        installationType: formData.installationType,
        supplierProductId: formData.supplierProductId,
        unitCount: formData.quantity || 1,
        notes: formData.notes,
        equipmentModelId: formData.equipmentModelId || null,
        saisieOrigine: formData.saisieOrigine || null,
      };

      const result = await addEquipment(payload);
      const eqId = result?.data?.id || result?.id;

      if (hasContract && eqId) {
        try {
          await addEquipmentToContract(eqId);
          await resetSignatureIfNeeded();
          invalidateAll();
          toast.success('Équipement ajouté et lié au contrat');
        } catch (linkError) {
          // L'équipement existe, seule la liaison a été refusée : le dire tel quel
          logger.error('[TabEquipments] Erreur liaison contrat:', linkError);
          toast.warning('Équipement ajouté, mais la liaison au contrat a échoué');
        }
      } else {
        toast.success('Équipement ajouté');
      }
      handleCloseModal();
    } catch (error) {
      logger.error('[TabEquipments] Erreur ajout équipement:', error);
      toast.error('Erreur lors de l\'ajout de l\'équipement');
    }
  };

  // Photo de la plaque signalétique depuis la fiche équipement (réduite à 1600 px, bucket certificats).
  // Le service renvoie { error } sans throw : on le lit, sinon un refus Storage passerait pour un succès.
  const handleNameplateUpload = async (file) => {
    if (!editingEquipment?.id || !orgId) return;
    setIsUploadingNameplate(true);
    try {
      const blob = await reduireImage(file);
      const { data, error } = await equipmentsService.uploadNameplatePhoto(orgId, clientId, editingEquipment.id, blob);
      if (error) throw error;
      await updateEquipment(editingEquipment.id, { nameplatePhotoPath: data.storagePath });
      setEditingEquipment((prev) => (prev ? { ...prev, nameplate_photo_path: data.storagePath } : prev));
      invalidateAll();
      toast.success('Photo de la plaque enregistrée');
    } catch (error) {
      logger.error('[TabEquipments] photo plaque:', error);
      toast.error(`Photo non enregistrée : ${error?.message || 'erreur inconnue'}`);
      throw error;
    } finally {
      setIsUploadingNameplate(false);
    }
  };

  const handleNameplateDelete = async (storagePath) => {
    if (!editingEquipment?.id) return;
    setIsUploadingNameplate(true);
    try {
      const { error } = await equipmentsService.deleteNameplatePhoto(storagePath);
      if (error) throw error;
      await updateEquipment(editingEquipment.id, { nameplatePhotoPath: null });
      setEditingEquipment((prev) => (prev ? { ...prev, nameplate_photo_path: null } : prev));
      invalidateAll();
    } catch (error) {
      logger.error('[TabEquipments] suppression photo plaque:', error);
      toast.error(`Photo non supprimée : ${error?.message || 'erreur inconnue'}`);
      throw error;
    } finally {
      setIsUploadingNameplate(false);
    }
  };

  const handleEdit = async (formData) => {
    try {
      await updateEquipment(editingEquipment.id, {
        equipmentTypeId: formData.equipmentTypeId,
        brand: formData.brand,
        model: formData.model,
        serialNumber: formData.serialNumber,
        installationYear: formData.installationYear,
        installationType: formData.installationType,
        supplierProductId: formData.supplierProductId,
        unitCount: formData.quantity || 1,
        notes: formData.notes,
        equipmentModelId: formData.equipmentModelId || null,
        saisieOrigine: formData.saisieOrigine || null,
      });
      toast.success('Équipement mis à jour');
      invalidateAll();
      handleCloseModal();
    } catch (error) {
      logger.error('[TabEquipments] Erreur modification équipement:', error);
      toast.error('Erreur lors de la modification');
    }
  };

  const handleDelete = (equipment) => { setDeletingEquipment(equipment); };

  const confirmDelete = async () => {
    if (!deletingEquipment) return;
    setIsDeleting(true);
    try {
      // Si l’équipement supprimé était lié au contrat, invalider la signature.
      // Refus de la base → on ne supprime pas : un contrat signé ne doit pas
      // perdre un équipement en restant « signé ».
      if (hasContract && contractEquipmentIds.has(deletingEquipment.id)) {
        const ok = await resetSignatureIfNeeded();
        if (!ok) return;
      }
      await deleteEquipment(deletingEquipment.id);
      invalidateAll();
      toast.success('Équipement supprimé');
      setDeletingEquipment(null);
    } catch (error) {
      logger.error('[TabEquipments] Erreur suppression:', error);
      // 23503 = la base refuse : une autre ligne pointe encore vers cet équipement
      toast.error(
        error?.code === '23503'
          ? 'Suppression refusée : cet équipement est encore référencé par un autre enregistrement.'
          : 'Erreur lors de la suppression'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  // Si le contrat est signé et qu’on modifie les équipements, invalider la signature.
  // Le service ne throw jamais (`{ data, error }`) : on lit `error` et on le dit,
  // sinon le contrat resterait signé en silence. Retourne false sur refus.
  const resetSignatureIfNeeded = async () => {
    if (!contract?.signed_at) return true;
    const { error } = await contractsService.resetContractSignature(contract.id);
    if (error) {
      logger.error('[TabEquipments] Erreur invalidation signature:', error);
      toast.error('Le contrat signé n’a pas pu être remis en attente de signature.');
      return false;
    }
    toast.info('Le contrat doit être re-signé car les équipements ont changé.');
    return true;
  };

  const handleAddToContract = async (equipment) => {
    if (!hasContract) return;
    try {
      const link = await addEquipmentToContract(equipment.id);
      // Déjà lié : rien n'a changé, donc pas de re-signature à demander.
      if (link?.alreadyLinked) {
        invalidateAll();
        toast.info('Cet équipement était déjà lié au contrat');
        return;
      }
      await resetSignatureIfNeeded();
      invalidateAll();
      toast.success('Équipement ajouté au contrat');
    } catch (error) {
      logger.error('[TabEquipments] Erreur liaison contrat:', error);
      toast.error('Erreur lors de la liaison au contrat');
    }
  };

  const handleRemoveFromContract = async (equipment) => {
    if (!hasContract) return;
    try {
      await removeEquipmentFromContract(equipment.id);
      await resetSignatureIfNeeded();
      invalidateAll();
      toast.success('Équipement retiré du contrat');
    } catch (error) {
      logger.error('[TabEquipments] Erreur retrait contrat:', error);
      toast.error('Erreur lors du retrait du contrat');
    }
  };

  return (
    <>
      <EquipmentList
        equipments={equipments}
        loading={isLoading}
        onAdd={handleOpenAdd}
        onEdit={handleOpenEdit}
        onDelete={handleDelete}
        onAddToContract={hasContract && can('contrats', 'edit') ? handleAddToContract : undefined}
        onRemoveFromContract={hasContract && can('contrats', 'edit') ? handleRemoveFromContract : undefined}
        hasContract={hasContract}
        contractEquipmentIds={contractEquipmentIds}
        productDocumentsMap={productDocumentsMap}
        modelDocumentsMap={modelDocumentsMap}
        canUploadDocument={can('clients', 'edit')}
        canDeleteDocument={effectiveRole === 'org_admin'}
        canDeposerLarge={can('documents', 'deposer_large')}
        estAdminDocuments={effectiveRole === 'org_admin'}
        onChangerTypeDocument={changerTypeDocument}
        onUploadDocument={handleUploadDocument}
        onDeleteDocument={removeModelDocument}
        onPartsToQuote={peutDevisSav ? handlePartsToQuote : undefined}
        onPartsToSav={peutRanger ? handlePartsToSav : undefined}
        partsSelectionVersions={partsSelectionVersions}
      />
      {partsFlow && (
        <PartsToSavQuote
          client={client}
          equipment={partsFlow.equipment}
          choix={partsFlow.choix}
          carteOuverte={partsFlow.carte}
          onClose={() => setPartsFlow(null)}
          onQuoteCreated={() => viderSelection(partsFlow.equipment.id)}
        />
      )}
      {partsDemand && (
        <PartsToSavDemand
          client={client}
          equipment={partsDemand.equipment}
          choix={partsDemand.choix}
          onClose={() => setPartsDemand(null)}
          onRanged={() => viderSelection(partsDemand.equipment.id)}
        />
      )}
      <EquipmentFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSubmit={editingEquipment ? handleEdit : handleAdd}
        isSubmitting={editingEquipment ? isUpdating : isAdding}
        orgId={orgId}
        equipment={editingEquipment || prefillEquipment}
        onNameplateUpload={editingEquipment ? handleNameplateUpload : null}
        onNameplateDelete={editingEquipment ? handleNameplateDelete : null}
        isUploadingNameplate={isUploadingNameplate}
      />
      <ConfirmDialog
        open={!!deletingEquipment}
        onOpenChange={(open) => { if (!open) setDeletingEquipment(null); }}
        title="Supprimer l'équipement"
        description={
          deletingEquipment
            ? `Voulez-vous vraiment supprimer l'équipement "${[deletingEquipment.brand, deletingEquipment.model].filter(Boolean).join(' ')}" ? Cette action est irréversible.`
            : ''
        }
        confirmLabel="Supprimer"
        variant="destructive"
        onConfirm={confirmDelete}
        loading={isDeleting}
      />
    </>
  );
};
