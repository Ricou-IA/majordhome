/**
 * EntretienSAVKanban.jsx - Arpet
 * ============================================================================
 * Kanban du SAV (`zone="sav"`, page /sav) ou des entretiens (`zone="entretien"`,
 * page /entretiens) : même composant, mêmes cartes, mêmes gestes — seules les
 * colonnes et les cartes montrées changent (règles : src/lib/kanbanEntretienSav.js).
 * Utilise le composant générique KanbanBoard.
 *
 * @version 4.0.0 - Deux kanbans (Eric 2026-11-25)
 * ============================================================================
 */

import { useState, useMemo, useCallback } from 'react';
import { Loader2, RefreshCw, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { useDroits } from '@hooks/useDroits';
import { filtrerParPortee, interventionEstLaMienne, phrasePortee } from '@/lib/perimetre';
import { useEntretienSAV, useEntretienSAVMutations } from '@hooks/useEntretienSAV';
import { useInvitationsDuMois } from '@hooks/useTournees';
import { KANBAN_COLUMNS, ENCAISSEES_DEPUIS_JOURS, getTransitions, savService } from '@services/sav.service';
import { KanbanBoard } from '@/apps/artisan/components/shared/KanbanBoard';
import { Button } from '@/components/ui/button';
import { LancerAppelButton } from '../appels/LancerAppelButton';
import { EntretienSAVCard } from './EntretienSAVCard';
import { EntretienSAVModal } from './EntretienSAVModal';
import { CreateSAVModal } from './CreateSAVModal';
import { ClientModal } from '../clients/ClientModal';
import { QuoteModal } from '../pipeline/QuoteModal';
import { AcceptQuoteModal } from './AcceptQuoteModal';
import { SchedulingTransitionModal } from './SchedulingTransitionModal';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { construireReglages } from '@/lib/tournee/reglages.js';
import { trierCartes } from '@/lib/savUrgency';
import { peutCloturerSansPlanifier, colonnesDuTerrain, carteDuTerrain, limiteALaCloture } from '@/lib/savCloture';
import { lireDroits, peutPasserEn } from '@/lib/droitsIntervention';
import { SAVInterventionFaiteModal } from './SAVInterventionFaiteModal';
import {
  colonneDeCarte, statutViseParDepot, zoneDeCarte, planifiableAvecEntretien, COLONNES_PAR_ZONE,
} from '@/lib/kanbanEntretienSav';
import { refusStatutManuel } from '@/lib/savDevis';
import { QUOTE_STATUSES } from '@services/devis.service';
// CertificatsEntretienModal retiré — section certificats intégrée dans EntretienSAVModal

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

/**
 * @param {Object} props
 * @param {'sav' | 'entretien'} [props.zone] kanban affiché (défaut : le SAV)
 */
export function EntretienSAVKanban({ zone = 'sav' }) {
  const estSav = zone === 'sav';
  const { organization, isOrgAdmin } = useAuth();
  const orgId = organization?.id;
  const { can, portee } = useCanAccess();
  // Le bureau programme et suit ; sans ce droit, on voit ce qui est au planning, ce qui est fait et les SAV en attente.
  const programme = can('entretiens', 'programmer');
  // Droit de CE kanban : « SAV : voir » ou « Entretiens : voir » (tous, ou les siens).
  const { voir, moi, enAttente: droitsEnAttente, inconnu: perimetreInconnu } = useDroits(estSav ? 'sav' : 'entretiens');
  const phraseDroits = phrasePortee(estSav ? 'sav' : 'entretiens', { portee: voir, moi, inconnu: perimetreInconnu });
  const { settings: orgSettings } = useOrgSettings();
  const souplesseDefaut = construireReglages(orgSettings).souplesse_defaut_minutes;

  const { items, isLoading, refresh } = useEntretienSAV(orgId);
  const { updateWorkflowStatus, unscheduleEntretien, updateFields } = useEntretienSAVMutations();

  // --- State ---
  const [selectedItem, setSelectedItem] = useState(null);
  const [createSAVOpen, setCreateSAVOpen] = useState(false);
  const [createSAVPrefill, setCreateSAVPrefill] = useState(null);
  const [clientModalId, setClientModalId] = useState(null);
  const [pendingTransition, setPendingTransition] = useState(null);
  const [transitionLoading, setTransitionLoading] = useState(false);

  const canCreateSAV = can('sav', 'create');

  // La fiche ouverte suit la liste : un objet capturé au clic resterait figé alors que la carte
  // change sous la fiche (devis créé, statut reporté). Carte sortie de la liste ⇒ dernier état connu.
  const selectedLive = useMemo(
    () => (selectedItem ? (items.find((i) => i.id === selectedItem.id) || selectedItem) : null),
    [items, selectedItem],
  );

  // Colonnes visibles
  const visibleColumns = useMemo(() => {
    // Colonnes du kanban affiché (SAV ou Entretiens) : règles dans src/lib/kanbanEntretienSav.js.
    // « Demande de contrat » et « Pièces commandées » n'ont pas de colonne (Eric 2026-11-23).
    const affichees = COLONNES_PAR_ZONE[zone].map(valeur => KANBAN_COLUMNS.find(c => c.value === valeur));
    const cols = programme ? affichees : affichees.filter(c => colonnesDuTerrain().includes(c.value));
    const libelle = (c) => {
      // La colonne Encaissé ne montre que les cartes encaissées récemment : on le dit.
      if (c.value === 'facture') return `${c.label} · ${ENCAISSEES_DEPUIS_JOURS} j`;
      // Dans le SAV, tout est du SAV : « Demande » suffit.
      if (c.value === 'demande') return 'Demande';
      return c.label;
    };
    return cols.map(c => ({ id: c.value, label: libelle(c), color: c.color }));
  }, [programme, zone]);

  // Cartes de ce kanban que la personne voit, avant de passer au KanbanBoard
  const roleFilteredItems = useMemo(() => {
    // Un SAV se suit dans le SAV ; dès qu'on lui ajoute l'entretien, côté Entretiens.
    let result = filtrerParPortee(items.filter(i => zoneDeCarte(i) === zone), voir, i => interventionEstLaMienne(i, moi));
    // Jamais les entretiens « À planifier » sans ce droit : la programmation reste au bureau.
    if (!programme) result = result.filter(carteDuTerrain);
    // SAV urgents à traiter en tête de colonne, puis date ascendante — même date que celle
    // affichée sur la carte : next_rdv_date > scheduled_date > created_at (src/lib/savUrgency.js).
    // `colonne` = colonne affichée (une demande de contrat n'en a pas : hors kanban).
    return trierCartes(result)
      .map(i => ({ ...i, colonne: colonneDeCarte(i, zone) }))
      .filter(i => i.colonne);
  }, [items, programme, voir, moi, zone]);

  // =========================================================================
  // SEARCH FILTER
  // =========================================================================

  const searchFilter = useCallback((item, query) => {
    const term = query.toLowerCase();
    const fields = [
      item.client_name, item.client_first_name, item.client_last_name,
      item.client_postal_code, item.client_city, item.contract_number, item.sav_description,
    ];
    return fields.some(f => f && f.toLowerCase().includes(term));
  }, []);

  // =========================================================================
  // HANDLERS — CLICK
  // =========================================================================

  const handleCreateSAVFromEntretien = useCallback(({ client, contractId, equipmentId = null, description = '', certificatId = null }) => {
    setSelectedItem(null);
    setCreateSAVPrefill({ client, contractId, equipmentId, description, certificatId, origin: 'entretien' });
    setCreateSAVOpen(true);
  }, []);

  const handleOpenClient = useCallback((clientId) => {
    setSelectedItem(null);
    setClientModalId(clientId);
  }, []);

  // =========================================================================
  // HANDLERS — DRAG & DROP
  // =========================================================================

  const handleDirectTransition = useCallback(async (item, newStatus) => {
    try {
      await updateWorkflowStatus(item.id, newStatus);
      toast.success('Statut mis à jour');
      refresh();
    } catch {
      toast.error('Erreur de transition');
    }
  }, [updateWorkflowStatus, refresh]);

  // Planifié → À planifier = déplanifier : les RDV liés sont supprimés du planning
  // avec la carte (sinon créneaux fantômes — vécu 2026-09-18). Même geste que le
  // bouton « ← À planifier » de la modale (source unique savService.unscheduleEntretien).
  const handleUnschedule = useCallback(async (item) => {
    try {
      const { deleted } = await unscheduleEntretien(item);
      toast.success(
        deleted > 0
          ? `Carte remise à planifier · ${deleted} RDV supprimé${deleted > 1 ? 's' : ''} du planning`
          : 'Carte remise à planifier',
      );
      refresh();
    } catch {
      // Toast d'erreur déjà émis par la mutation (useEntretienSAVMutations)
    }
  }, [unscheduleEntretien, refresh]);

  const handleDragEnd = useCallback((result) => {
    const { draggableId, source, destination } = result;
    if (!destination || source.droppableId === destination.droppableId) return;

    const item = roleFilteredItems.find(i => i.id === draggableId);
    if (!item) return;
    // Statut réel de la carte (une carte « Pièces commandées » est rangée dans « À planifier »).
    const oldStatus = item.workflow_status;
    const newStatus = statutViseParDepot(item, destination.droppableId);

    // SAV déposé directement en Réalisé : le technicien est déjà intervenu → fenêtre
    // « Intervention faite » (clôture + inscription au planning après coup).
    if (newStatus === 'realise' && peutCloturerSansPlanifier(item) && (can('sav', 'edit') || can('sav', 'cloturer'))) {
      setPendingTransition({ item, oldStatus, newStatus, type: 'close' });
      return;
    }

    // Qui clôture sans modifier (le technicien) : un seul geste sur une demande en attente (ci-dessus).
    // Planifier, envoyer un devis ou déplacer la carte restent au bureau.
    if (limiteALaCloture(item, { canEditSav: can('sav', 'edit'), peutCloturer: can('sav', 'cloturer') })) {
      toast.error('Pour une demande SAV, utilisez « Intervention faite » : le reste se fait au bureau');
      return;
    }

    // Un geste que la base refuserait ne part pas (même règle : droitsIntervention.js).
    if (!peutPasserEn(item, newStatus, lireDroits(can, portee))) {
      toast.error('Vos droits ne permettent pas de déplacer cette carte');
      return;
    }

    // Vérifier transition autorisée (un SAV avec entretien se planifie même si son devis attend)
    const allowed = getTransitions(item.intervention_type, oldStatus);
    const planifiable = newStatus === 'planifie' && planifiableAvecEntretien(item);
    if (!allowed.includes(newStatus) && !planifiable) {
      toast.error('Transition non autorisée');
      return;
    }

    // Bloquer drag planifié → réalisé pour les entretiens (certificat obligatoire)
    // (sauf retour depuis « Encaissé » : le certificat est déjà fait)
    if (item.intervention_type === 'entretien' && newStatus === 'realise' && oldStatus !== 'facture') {
      toast.error('Veuillez remplir le certificat d\'entretien pour passer en réalisé');
      return;
    }

    // Devis fléché sur la carte : son statut fait foi. Pas de « Devis envoyé » ni d'« accepté »
    // noté à la main tant que le devis n'en est pas là (recette 2026-12-12, D9).
    const cibleDevis = newStatus === 'devis_envoye' ? 'envoye' : (newStatus === 'pieces_commandees' ? 'accepte' : null);
    const refus = cibleDevis ? refusStatutManuel(item, cibleDevis) : null;
    if (refus) {
      const libelle = QUOTE_STATUSES.find((s) => s.value === refus.statut)?.label || refus.statut;
      toast.error(`${refus.numero} est « ${libelle} » : changez son statut depuis la fiche, la carte suivra`);
      return;
    }

    // Dispatcher selon la transition cible
    if (newStatus === 'devis_envoye' && oldStatus === 'demande') {
      setPendingTransition({ item, oldStatus, newStatus, type: 'quote' });
    } else if (newStatus === 'pieces_commandees' && oldStatus === 'devis_envoye') {
      setPendingTransition({ item, oldStatus, newStatus, type: 'accept' });
    } else if (newStatus === 'planifie') {
      setPendingTransition({ item, oldStatus, newStatus, type: 'schedule' });
    } else if (newStatus === 'a_planifier' && oldStatus === 'planifie') {
      handleUnschedule(item);
    } else {
      handleDirectTransition(item, newStatus);
    }
  }, [roleFilteredItems, handleDirectTransition, handleUnschedule, can, portee]);

  const handleCancelTransition = useCallback(() => {
    setPendingTransition(null);
  }, []);

  // =========================================================================
  // HANDLERS — MODALES DE TRANSITION
  // =========================================================================

  const handleConfirmQuote = useCallback(async ({ amount, date: _date }) => {
    if (!pendingTransition) return;
    setTransitionLoading(true);
    try {
      const fields = { devis_status: 'envoye' };
      if (amount) fields.devis_amount = amount;
      await updateFields(pendingTransition.item.id, fields);
      await updateWorkflowStatus(pendingTransition.item.id, 'devis_envoye');
      toast.success('Devis envoyé');
      setPendingTransition(null);
      refresh();
    } catch {
      toast.error('Erreur lors de la mise à jour');
    } finally {
      setTransitionLoading(false);
    }
  }, [pendingTransition, updateFields, updateWorkflowStatus, refresh]);

  const handleConfirmAcceptQuote = useCallback(async ({ date: _date }) => {
    if (!pendingTransition) return;
    setTransitionLoading(true);
    try {
      await updateFields(pendingTransition.item.id, { devis_status: 'accepte' });
      await updateWorkflowStatus(pendingTransition.item.id, 'pieces_commandees');
      toast.success('Devis accepté — pièces à commander');
      setPendingTransition(null);
      refresh();
    } catch {
      toast.error('Erreur lors de la mise à jour');
    } finally {
      setTransitionLoading(false);
    }
  }, [pendingTransition, updateFields, updateWorkflowStatus, refresh]);

  const handleConfirmSchedule = useCallback(async (slots, includesEntretien, options = {}) => {
    if (!pendingTransition) return;
    if (!slots || slots.length === 0) return;
    const item = pendingTransition.item;
    try {
      const { error } = await savService.scheduleEntretien({
        card: item,
        slots,
        includesEntretien,
        coreOrgId: orgId,
        timeFlexMinutes: options.timeFlexMinutes ?? null,
      });
      if (error) {
        toast.error('Erreur lors de la planification');
        return;
      }
      // Entretien ajouté à la planification d'un SAV : la carte quitte ce kanban, on le dit.
      toast.success(estSav && includesEntretien
        ? 'RDV planifié : la carte est passée dans Entretiens'
        : 'RDV planifié avec succès');
      setPendingTransition(null);
      refresh();
    } catch {
      toast.error('Erreur lors de la planification');
    }
  }, [pendingTransition, orgId, refresh, estSav]);

  // =========================================================================
  // RENDER
  // =========================================================================

  // Invitations auto-RDV du mois : badge « invité / relancé / à appeler » sur les cartes À planifier.
  const { parContrat: invitationsParContrat } = useInvitationsDuMois(orgId);

  const renderCard = useCallback((item) => (
    <EntretienSAVCard
      item={item} onClick={setSelectedItem} onRefresh={refresh} orgId={orgId}
      invitation={invitationsParContrat.get(item.effective_contract_id || item.contract_id) || null}
      canRanger={isOrgAdmin} // ranger supprime la carte : administrateur, comme toute suppression
      zone={zone}
    />
  ), [refresh, orgId, invitationsParContrat, isOrgAdmin, zone]);

  if (isLoading || droitsEnAttente) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    );
  }

  const pendingClientName = pendingTransition
    ? (pendingTransition.item.client_name || `${pendingTransition.item.client_last_name || ''} ${pendingTransition.item.client_first_name || ''}`.trim() || '')
    : '';

  return (
    <KanbanBoard
      items={roleFilteredItems}
      columns={visibleColumns}
      groupBy="colonne"
      renderCard={renderCard}
      onCardClick={setSelectedItem}
      onDragEnd={handleDragEnd}
      searchPlaceholder="Rechercher..."
      searchFilter={searchFilter}
      emptyMessage="Aucun élément"
      precision={phraseDroits}
      // « Encaissé » = filet (cartes encaissées depuis 30 jours) : repliée par défaut,
      // une carte s'y ramène en « Réalisé » par glisser-déposer.
      colonnesRepliables={['facture']}
      headerRight={
        <>
          {/* Campagne d'appels = entretiens à planifier, au bureau */}
          {!estSav && programme && (
            <LancerAppelButton
              items={roleFilteredItems.filter((i) => i.workflow_status === 'a_planifier')}
              orgId={orgId}
            />
          )}
          {estSav && canCreateSAV && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => { setCreateSAVPrefill(null); setCreateSAVOpen(true); }}
            >
              <Wrench className="h-4 w-4" />
              Nouveau SAV
            </Button>
          )}
          <button
            onClick={refresh}
            className="p-2 text-secondary-500 hover:text-secondary-700 hover:bg-secondary-100 rounded-lg transition-colors"
            title="Rafraîchir"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </>
      }
    >
      {/* Modale détail */}
      {selectedLive && (
        <EntretienSAVModal
          item={selectedLive}
          onClose={() => setSelectedItem(null)}
          onUpdated={refresh}
          onCreateSAV={handleCreateSAVFromEntretien}
          onOpenClient={handleOpenClient}
        />
      )}

      {/* Modale fiche client */}
      <ClientModal
        clientId={clientModalId}
        isOpen={!!clientModalId}
        onClose={() => setClientModalId(null)}
      />

      {/* Modale création SAV */}
      <CreateSAVModal
        isOpen={createSAVOpen}
        onClose={() => { setCreateSAVOpen(false); setCreateSAVPrefill(null); }}
        onCreated={refresh}
        prefillClient={createSAVPrefill?.client || null}
        prefillContractId={createSAVPrefill?.contractId || null}
        savOrigin={createSAVPrefill?.origin || 'appel_client'}
        prefillEquipmentId={createSAVPrefill?.equipmentId || null}
        prefillDescription={createSAVPrefill?.description || ''}
        prefillCertificatId={createSAVPrefill?.certificatId || null}
      />

      {/* Modales de transition (drag & drop) */}
      <QuoteModal
        isOpen={pendingTransition?.type === 'quote'}
        onClose={handleCancelTransition}
        onConfirm={handleConfirmQuote}
        loading={transitionLoading}
        clientName={pendingClientName}
        placeholder="Ex : 350"
      />
      <AcceptQuoteModal
        isOpen={pendingTransition?.type === 'accept'}
        onClose={handleCancelTransition}
        onConfirm={handleConfirmAcceptQuote}
        loading={transitionLoading}
        clientName={pendingClientName}
        devisAmount={pendingTransition?.item?.devis_amount || null}
      />
      {pendingTransition?.type === 'close' && (
        <SAVInterventionFaiteModal
          item={pendingTransition.item}
          onClose={handleCancelTransition}
          onDone={refresh}
        />
      )}
      {pendingTransition?.type === 'schedule' && (
        <SchedulingTransitionModal
          item={pendingTransition.item}
          orgId={orgId}
          souplesseDefaut={souplesseDefaut}
          onConfirm={handleConfirmSchedule}
          onCancel={handleCancelTransition}
        />
      )}
    </KanbanBoard>
  );
}

export default EntretienSAVKanban;
