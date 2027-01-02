/**
 * EntretienSAVModal.jsx - Arpet
 * ============================================================================
 * Modale détail pour un item Entretien ou SAV.
 *
 * Features :
 * - Header avec tag type + statut + lien fiche client
 * - Infos client + date dernier entretien
 * - « Ajouter l'entretien » (SAV) : enregistré au clic, la carte passe du kanban SAV au kanban Entretiens
 * - Description SAV (SAV uniquement)
 * - Commande pièces : Commandé / Reçu (Reçu → auto-transition a_planifier)
 * - Devis : Envoyé → devis_envoye, Accepté → pieces_commandees, Refusé → stocké
 * - Notes
 * - Bouton "Enregistrer" unique pour sauvegarder tous les champs modifiés
 * - Footer : boutons transition back/forward
 * - Transition "Planifié" → ouvre la fenêtre « Nouveau RDV » rattachée à la carte
 *
 * @version 4.0.0 - Sprint 8 Entretien & SAV
 * ============================================================================
 */

import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  X, Loader2, ArrowLeft, ArrowRight, Save,
  Phone, ClipboardCheck, Wrench, Mail, FileText,
  ExternalLink, Calendar, Check, UserPlus, Archive, Link2, AlertTriangle, CheckCircle2, Trash2, Send,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { MenuActions } from '@/components/ui/menu-actions';
import { CalqueModal } from '@/components/ui/calque-modal';
import { StatusPill } from '@/components/ui/status-pill';
import { Button } from '@/components/ui/button';
import { anomaliesDeCarte } from '@/lib/certificatAnomalies';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { formatEuro, formatDateShortFR } from '@/lib/utils';
import { supabase } from '@/lib/supabaseClient';
import { entretienSavKeys } from '@hooks/cacheKeys';
import { AdresseItineraire } from '@/apps/artisan/components/shared/AdresseItineraire';
import { formaterAdresse } from '@/lib/itineraire';
import {
  savService,
  getStatusConfig,
  getTransitions,
  KANBAN_COLUMNS,
} from '@services/sav.service';
import { autoRdvService } from '@services/autoRdv.service';
import { clientsService } from '@services/clients.service';
import { equipmentsService } from '@services/equipments.service';
import { contractsService } from '@services/contracts.service';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { libelleEquipement } from '@/lib/equipmentReferential';
import { EntretienPartsSection } from './EntretienPartsSection';
import { useEntretienSAVMutations } from '@hooks/useEntretienSAV';
import { useTeamMembers } from '@hooks/useAppointments';
import { FormField, TextArea } from '@apps/artisan/components/FormFields';
import { PoserRdvModal } from '@apps/artisan/components/planning/PoserRdvModal';
import { clientDepuisCarte } from '@/lib/eventForm';
import { MODAL_PANEL_PHONE, MODAL_FOOTER_PHONE } from '@/lib/modalClasses';
import { SAVPartsSection } from './SAVPartsSection';
import { SAVDevisSection } from './SAVDevisSection';
import { SAVUrgencySelect, SAVUrgencyBadge } from './SAVUrgency';
import { urgenceDe } from '@/lib/savUrgency';
import { peutCloturerSansPlanifier, limiteALaCloture, peutIdentifierPieces } from '@/lib/savCloture';
import { lireDroits, peutModifierCarte, peutPasserEn, peutRendreCompte } from '@/lib/droitsIntervention';
import { SAVInterventionFaiteModal } from './SAVInterventionFaiteModal';
import { RapportSavDialog } from './RapportSavDialog';
import { peutFaireRapportSav } from '@/lib/rapportSav';
import { SAVLinkedQuotes } from './SAVLinkedQuotes';
import { SAVProjet } from './SAVProjet';
import { SAVModelPartsSection } from './SAVModelPartsSection';
import { SectionChiffrage } from './SectionChiffrage';
import { useSavPieces } from '@hooks/useSavPieces';
import { CertificatsSection } from './CertificatsSection';
import { PhotoPlaqueAnomalie } from './PhotoPlaqueAnomalie';
import { logger } from '@lib/logger';
import {
  statutApresAjoutEntretien, statutApresPiecesRecues, gestesDeFiche, etatDeFiche,
  prochaineAction, joursDAttente, libelleAttente, etapesDeFiche, sectionsChiffrage, resumesChiffrage, libelleOrigine,
} from '@/lib/kanbanEntretienSav';
import { effetDevisSurCarte, devisManuelPermis } from '@/lib/savDevis';

// ============================================================================
// CONSTANTES
// ============================================================================

const TYPE_LABELS = {
  entretien: { label: 'Entretien', bgClass: 'bg-blue-100 text-blue-700', Icon: ClipboardCheck },
  sav:       { label: 'SAV',       bgClass: 'bg-orange-100 text-orange-700', Icon: Wrench },
};

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

export function EntretienSAVModal({ item: carte, onClose, onUpdated, initialScheduling = false, onCreateSAV = null }) {
  // La fiche reste ouverte après un changement de statut (Eric 2026-12-12 : chaque étape la
  // fermait). Certains écrans passent une carte lue une fois : le statut qu'on vient d'écrire
  // prime jusqu'à ce que la carte reçue change.
  const [statutEcrit, setStatutEcrit] = useState(null);
  const [piecesEcrites, setPiecesEcrites] = useState(undefined); // idem pour la commande de pièces notée depuis le bandeau
  useEffect(() => { setStatutEcrit(null); }, [carte?.id, carte?.workflow_status]);
  useEffect(() => { setPiecesEcrites(undefined); }, [carte?.id, carte?.parts_order_status]);
  const item = useMemo(() => {
    if (!carte || (!statutEcrit && piecesEcrites === undefined)) return carte;
    return {
      ...carte,
      ...(statutEcrit ? { workflow_status: statutEcrit } : null),
      ...(piecesEcrites !== undefined ? { parts_order_status: piecesEcrites } : null),
    };
  }, [carte, statutEcrit, piecesEcrites]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const { can, portee, effectiveRole } = useCanAccess();
  const orgId = organization?.id;
  const [lienBusy, setLienBusy] = useState(false); // copie du lien de prise de RDV (auto-RDV)
  const [atelierOuvert, setAtelierOuvert] = useState(false); // mode atelier des pièces : la fiche s'élargit

  const {
    updateWorkflowStatus,
    unscheduleEntretien,
    updateFields,
    isUpdatingStatus: isUpdatingWorkflow,
    isUnscheduling,
    isSavingFields,
  } = useEntretienSAVMutations();
  // Les boutons de transition se figent pendant une transition OU une déplanification
  const isUpdatingStatus = isUpdatingWorkflow || isUnscheduling;

  // Techniciens pour le SchedulingAssistant (mode SAV-Entretien)
  const { members: teamMembers } = useTeamMembers(orgId);

  // État local — tous les champs éditables
  const [notes, setNotes] = useState(item?.report_notes || '');
  const [savDesc, setSavDesc] = useState(item?.sav_description || '');
  const [partsOrder, setPartsOrder] = useState(item?.parts_order_status || null);
  const [devisAmount] = useState(item?.devis_amount || null); // plus saisi (Eric 2026-12-12), lu pour le résumé
  const [devisStatus, setDevisStatus] = useState(item?.devis_status || null);
  const [includesEntretien, setIncludesEntretien] = useState(item?.includes_entretien || false);
  const [urgence, setUrgence] = useState(() => urgenceDe(item)); // SAV uniquement (null sinon)
  const [lastEntretienDate, setLastEntretienDate] = useState(null);

  // État planification
  const [showScheduling, setShowScheduling] = useState(initialScheduling); // ouverte sur l'assistant après « Créer et planifier »
  const [showCloture, setShowCloture] = useState(false); // fenêtre « Intervention faite » (SAV sans planification)
  const [devisAOuvrir, setDevisAOuvrir] = useState(null); // « Envoyer le devis » : ouvre la fenêtre du devis
  const [showRapport, setShowRapport] = useState(false); // fenêtre « Rapport d'intervention » (SAV réalisé)
  const [confirmAnnuler, setConfirmAnnuler] = useState(false); // « Annuler la demande » (SAV, org_admin)
  const [annulation, setAnnulation] = useState(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false); // fermeture avec une saisie non enregistrée

  // Bloc « Chiffrage » (SAV) : sections ouvertes selon l'étape, repliées sur leur résumé sinon.
  // Une étape qui avance ouvre ce qui devient utile, sans refermer ce que la personne a ouvert.
  const [sectionsOuvertes, setSectionsOuvertes] = useState(() => sectionsChiffrage(item));
  useEffect(() => {
    const utiles = sectionsChiffrage(item);
    setSectionsOuvertes((prev) => ({
      pieces: prev.pieces || utiles.pieces, devis: prev.devis || utiles.devis, commande: prev.commande || utiles.commande,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.workflow_status, item?.parts_order_status]);
  const basculerSection = (cle) => setSectionsOuvertes((prev) => ({ ...prev, [cle]: !prev[cle] }));
  const piecesIdentifiees = useSavPieces(item?.intervention_type === 'sav' ? item.id : null);

  // --- Certificats multi-équipements ---
  const isEntretien = item?.intervention_type === 'entretien';

  // Contrat EFFECTIF (vue `majordhome_entretien_sav`, migration 20260728_1) :
  // `interventions.contract_id` n'est qu'une photo prise à la création de la carte.
  // Elle est vide quand le contrat a été saisi APRÈS le RDV — la vue retombe alors
  // sur le contrat actif du client. Tout ce qui suit doit consommer CETTE valeur,
  // jamais `item.contract_id` brut, sinon la section certificats reste muette.
  const contractId = item?.effective_contract_id || item?.contract_id || null;


  // Certificats : seulement une fois le RDV planifié (déclencheur de la suite),
  // pas en "Demande de contrat" ni "À planifier"
  const showCertificatsSection = isEntretien && contractId
    && !['demande_contrat', 'a_planifier'].includes(item?.workflow_status);

  // Charger la date du dernier entretien réalisé via maintenance_visits (source de vérité)
  useEffect(() => {
    if (!contractId) return;

    supabase
      .from('majordhome_maintenance_visits')
      .select('visit_date')
      .eq('contract_id', contractId)
      .eq('status', 'completed')
      .order('visit_date', { ascending: false })
      .limit(1)
      .then(({ data }) => {
        if (data && data.length > 0 && data[0].visit_date) {
          setLastEntretienDate(data[0].visit_date);
        }
      });
  }, [contractId]);

  // Équipements du client (marque, modèle) et ceux sous contrat (recette Eric 2026-10-10 :
  // « indiquer la marque et le modèle ; sous contrat d'une couleur, hors contrat d'une autre »).
  // Sans `contract_equipments` (contrat legacy) on ne peut pas distinguer : chips neutres.
  const [equipementsClient, setEquipementsClient] = useState([]);
  const [idsSousContrat, setIdsSousContrat] = useState(null);
  const { index: referentiel } = useEquipmentReferential();
  useEffect(() => {
    if (!item?.client_id) return;
    let actif = true;
    Promise.all([
      equipmentsService.getClientEquipments(item.client_id),
      contractId ? contractsService.getContractEquipments(contractId) : Promise.resolve({ data: [] }),
    ]).then(([client, contrat]) => {
      if (!actif) return;
      setEquipementsClient(client?.data || []);
      const liens = contrat?.data || [];
      setIdsSousContrat(liens.length ? new Set(liens.map((eq) => eq.id)) : null);
    });
    return () => { actif = false; };
  }, [item?.client_id, contractId]);

  // --- Dirty check : savoir si quelque chose a changé ---
  // (déclaré AVANT early return — règle React Hooks : ordre stable)
  const isDirty = useMemo(() => {
    if (!item) return false;
    if (notes !== (item.report_notes || '')) return true;
    if (savDesc !== (item.sav_description || '')) return true;
    if (partsOrder !== (item.parts_order_status || null)) return true;
    // Devis fléché sur la carte : montant et statut ne se notent plus à la main
    if (devisManuelPermis(item)) {
      if (devisAmount !== (item.devis_amount || null)) return true;
      if (devisStatus !== (item.devis_status || null)) return true;
    }
    if (urgence !== urgenceDe(item)) return true;
    return false;
  }, [notes, savDesc, partsOrder, devisAmount, devisStatus, urgence, item]);


  if (!item) return null;

  const type = item.intervention_type;
  const typeConfig = TYPE_LABELS[type] || TYPE_LABELS.entretien;
  const etat = etatDeFiche(item);
  // Devis fléché sur la carte : son statut fait foi, plus de statut noté à la main (D9)
  const devisManuel = devisManuelPermis(item);
  // Même règle que la base (droitsIntervention.js) : modifier la carte, ou seulement en rendre compte.
  const droits = lireDroits(can, portee);
  const canEditSAV = peutModifierCarte(item, droits);
  const peutNoter = peutRendreCompte(item, droits);
  // « Ouvrir un SAV » depuis une carte d'entretien (constaté pendant le passage) : seulement là où
  // l'écran sait ouvrir la création (kanban), client et contrat repris de la carte.
  const peutOuvrirSav = isEntretien && !!onCreateSAV && !!item.client_id && can('sav', 'create');
  const ouvrirSav = (complement = {}) => onCreateSAV({ client: clientDepuisCarte(item), contractId, ...complement });
  // Anomalies relevées sur les certificats de la carte (source = certificat, agrégé par la vue)
  const anomalies = anomaliesDeCarte(item);

  const name = item.client_name || `${item.client_last_name || ''} ${item.client_first_name || ''}`.trim() || 'Sans nom';

  // Équipements rangés sous le contrat ou à part (sans liens contrat ↔ équipements : tous à part)
  const equipementsSousContrat = idsSousContrat ? equipementsClient.filter((eq) => idsSousContrat.has(eq.id)) : [];
  const autresEquipements = idsSousContrat ? equipementsClient.filter((eq) => !idsSousContrat.has(eq.id)) : equipementsClient;
  // SAV : colonnes flex (gap, pas space-y) pour que `mt-auto` cale description et notes en bas
  const colonneClass = item.intervention_type === 'sav' ? 'flex flex-col gap-4' : 'space-y-6';

  // --- Handlers ---
  const handleTransition = async (newStatus) => {
    // Intercepter "planifie" → ouvrir le panneau de planification
    if (newStatus === 'planifie') {
      setShowScheduling(true);
      return;
    }

    // Retour Planifié → À planifier = déplanifier : les RDV liés sont supprimés
    // du planning avec la carte (sinon créneaux fantômes — vécu 2026-09-18).
    if (newStatus === 'a_planifier' && item.workflow_status === 'planifie') {
      try {
        const { deleted } = await unscheduleEntretien(item);
        toast.success(
          deleted > 0
            ? `Carte remise à planifier · ${deleted} RDV supprimé${deleted > 1 ? 's' : ''} du planning`
            : 'Carte remise à planifier',
        );
        setStatutEcrit(newStatus);
        onUpdated?.();
      } catch {
        // Toast d'erreur déjà émis par la mutation (useEntretienSAVMutations)
      }
      return;
    }

    try {
      await updateWorkflowStatus(item.id, newStatus);
      setStatutEcrit(newStatus);
      toast.success('Statut mis à jour');
      onUpdated?.();
    } catch {
      toast.error('Erreur de transition');
    }
  };

  // Commande « personnes × jours » du SAV (spec 2026-09-21) : l'entretien est
  // dimensionné par le barème, le SAV « peut être 3 jours ou 1 h ». Persistée sur
  // l'intervention (allowlist savService.updateFields), l'assistant en dérive.
  const isSav = type === 'sav';
  const plannedTeamSize = isSav ? (item?.planned_team_size ?? null) : null;
  const plannedDays = isSav ? (item?.planned_days ?? null) : null;
  const handlePlannedOrderChange = async ({ teamSize, days }) => {
    try {
      await updateFields(item.id, { planned_team_size: teamSize, planned_days: days });
      onUpdated?.();
    } catch {
      toast.error('Impossible d\'enregistrer la commande');
    }
  };

  // RDV posés depuis la fenêtre « Nouveau RDV » (fenêtre unique, rattachée à la carte) :
  // elle crée les RDV (createAppointmentBatch, carte avancée en Planifié par le service) ;
  // ici, ce qui est propre à la carte : sa date, la fiche client web confirmée.
  const handleRdvPoses = async (slots) => {
    if (!slots?.length) return;
    try {
      await updateWorkflowStatus(item.id, 'planifie');
      await updateFields(item.id, { scheduled_date: slots[0].date });
    } catch {
      toast.warning('RDV posé, mais la carte n’a pas pu être mise à jour : vérifiez-la dans le kanban');
    }
    // Le service ne throw pas (`{ data, error }`) : un refus laisserait la fiche masquée en silence.
    if (item.client_id && item.tags?.includes('Web')) {
      const { error: draftError } = await clientsService.confirmWebDraft(item.client_id);
      if (draftError) {
        logger.error('[EntretienSAVModal] confirmWebDraft refusé:', draftError);
        toast.warning('RDV planifié, mais la fiche client web n’a pas pu être confirmée — elle reste masquée dans la liste clients');
      }
    }
    onUpdated?.();
    onClose();
  };

  // Bouton Enregistrer — sauvegarde groupée de tous les champs
  const handleSave = async () => {
    try {
      const fields = {};

      // Collecter les champs modifiés
      if (notes !== (item.report_notes || '')) {
        fields.report_notes = notes;
      }
      if (type === 'sav') {
        if (savDesc !== (item.sav_description || '')) {
          fields.sav_description = savDesc;
        }
        if (partsOrder !== (item.parts_order_status || null)) {
          fields.parts_order_status = partsOrder;
        }
        if (devisManuel && devisAmount !== (item.devis_amount || null)) {
          fields.devis_amount = devisAmount;
        }
        if (devisManuel && devisStatus !== (item.devis_status || null)) {
          fields.devis_status = devisStatus;
        }
        if (urgence !== urgenceDe(item)) {
          fields.sav_urgency = urgence;
        }
      }

      // Sauvegarder les champs (rejette sur refus → catch ci-dessous)
      await updateFields(item.id, fields);

      // Auto-transitions basées sur le devis/pièces. La carte n'avance que depuis un statut
      // d'attente : jamais de retour en arrière d'une carte déjà planifiée ou réalisée
      // (vécu LENDRIN 2026-11-25 : « Reçu » renvoyait une carte planifiée en « À planifier »).
      let workflowChanged = false;

      // Pièces "Reçu" → a_planifier (règle : statutApresPiecesRecues)
      const apresPieces = fields.parts_order_status === 'recu' && item.parts_order_status !== 'recu'
        ? statutApresPiecesRecues(item) : null;
      if (apresPieces) {
        await updateWorkflowStatus(item.id, apresPieces);
        toast.success('Enregistré — pièces reçues, carte en À planifier');
        workflowChanged = true;
      }

      // Devis "Envoyé" → devis_envoye, "Accepté" → pieces_commandees (règle : effetDevisSurCarte)
      const apresDevis = fields.devis_status && fields.devis_status !== item.devis_status
        ? effetDevisSurCarte(item, { status: fields.devis_status }).workflow : null;
      if (apresDevis && !apresPieces) {
        await updateWorkflowStatus(item.id, apresDevis);
        toast.success(apresDevis === 'devis_envoye'
          ? 'Enregistré — devis noté envoyé'
          : 'Enregistré — devis noté accepté : la carte attend les pièces');
        workflowChanged = true;
      }

      if (!workflowChanged) {
        toast.success('Enregistré');
      }

      onUpdated?.();
      onClose();
    } catch {
      toast.error('Erreur lors de la sauvegarde');
    }
  };

  // Bandeau « Prochaine action » : la commande de pièces se note d'un clic, sans passer par Enregistrer.
  const handlePieces = async (valeur) => {
    try {
      await updateFields(item.id, { parts_order_status: valeur });
      setPartsOrder(valeur);
      setPiecesEcrites(valeur);
      const statut = valeur === 'recu' ? statutApresPiecesRecues(item) : null;
      if (statut) {
        await updateWorkflowStatus(item.id, statut);
        setStatutEcrit(statut);
      }
      toast.success(valeur === 'recu' ? 'Pièces reçues : la demande est à planifier' : 'Pièces notées commandées');
      onUpdated?.();
    } catch {
      toast.error('Impossible d’enregistrer la commande de pièces');
    }
  };

  // « Ajouter l'entretien » : enregistré tout de suite. La carte quitte le kanban du SAV et se
  // suit côté Entretiens (Eric 2026-11-25) ; une demande pas encore traitée y arrive « À planifier ».
  // Le montant du contrat n'est plus ajouté au devis : la carte l'additionne déjà à l'affichage.
  const handleToggleEntretien = async () => {
    const ajoute = !includesEntretien;
    try {
      await updateFields(item.id, { includes_entretien: ajoute });
      const statut = ajoute ? statutApresAjoutEntretien(item) : null;
      if (statut) await updateWorkflowStatus(item.id, statut);
      setIncludesEntretien(ajoute);
      onUpdated?.();
      // En haut de l'écran : en bas à droite, ce message (large, avec un bouton) recouvrait
      // les boutons du pied de la fiche restée ouverte (recette 2026-12-12, D13).
      const position = 'top-center';
      if (!ajoute) {
        toast.success('Entretien retiré : la carte revient dans le SAV', { position });
      } else if (!contractId && item.client_id) {
        toast.success('Entretien ajouté : la carte est passée dans Entretiens', {
          position,
          description: 'Ce client n’a pas de contrat d’entretien.',
          action: { label: 'Créer le contrat', onClick: () => navigate(`/clients/${item.client_id}?onglet=contrat`) },
        });
      } else {
        toast.success('Entretien ajouté : la carte est passée dans Entretiens', {
          position,
          action: { label: 'Voir', onClick: () => navigate('/entretiens') },
        });
      }
    } catch {
      // Toast d'erreur déjà émis par la mutation (useEntretienSAVMutations)
    }
  };

  // Ouvrir fiche client — confirme le draft si besoin puis navigue
  const handleOpenClient = async () => {
    if (item.client_id) {
      // Confirmer le client draft (le rend visible dans la liste clients). La fiche
      // se lit via majordhome_clients_all (drafts inclus) : on y va quand même,
      // mais un refus se dit — sinon la fiche reste masquée en silence.
      if (item.tags?.includes('Web')) {
        const { error: draftError } = await clientsService.confirmWebDraft(item.client_id);
        if (draftError) {
          logger.error('[EntretienSAVModal] confirmWebDraft refusé:', draftError);
          toast.warning('La fiche client web n’a pas pu être confirmée — elle reste masquée dans la liste clients');
        }
      }
      onClose();
      navigate(`/clients/${item.client_id}`);
    }
  };

  // Lien de prise de rendez-vous (auto-RDV) : la page que le client verra depuis
  // son mail. Miroir du maillon de EntretienSAVCard, ici lisible en clair.
  const handleCopierLien = async () => {
    if (lienBusy || !contractId) return;
    setLienBusy(true);
    try {
      const { data, error } = await autoRdvService.signerLien({ orgId, contractId });
      if (error || !data?.url) throw error || new Error('lien indisponible');
      await navigator.clipboard.writeText(data.url);
      const fin = data.expires_at ? new Date(data.expires_at).toLocaleDateString('fr-FR') : null;
      toast.success(fin ? `Lien de prise de rendez-vous copié — valable jusqu'au ${fin}` : 'Lien de prise de rendez-vous copié');
    } catch (err) {
      toast.error(`Lien non copié : ${err?.message || 'erreur'}`);
    } finally {
      setLienBusy(false);
    }
  };

  // "Ranger" une carte d'ENTRETIEN (À planifier) depuis la fiche : suppression + undo toast.
  // Jamais une demande SAV : elle s'annule, avec confirmation (menu « … »).
  // Miroir du bouton Archive de EntretienSAVCard — le contrat redevient
  // planifiable dans l'outil secteur (il sort de plannedContractIds).
  const handleRanger = async () => {
    const snapshot = {
      orgId,
      clientId: item.client_id,
      contractId,
      projectId: item.project_id || item.client_project_id,
      scheduledDate: item.scheduled_date || null,
    };
    const { error } = await savService.deleteEntretienCard(item.id);
    if (error) {
      toast.error('Impossible de ranger la carte');
      return;
    }
    queryClient.invalidateQueries({ queryKey: entretienSavKeys.all(orgId) });
    onUpdated?.();
    onClose?.();
    toast('Carte rangée', {
      description: name,
      action: {
        label: 'Annuler',
        onClick: async () => {
          const { error: rErr } = await savService.createEntretien(snapshot);
          if (rErr) toast.error('Annulation impossible');
          queryClient.invalidateQueries({ queryKey: entretienSavKeys.all(orgId) });
          onUpdated?.();
        },
      },
    });
  };

  // « Annuler la demande » : suppression de la carte SAV (org_admin seul, comme toute suppression)
  const peutAnnulerDemande = type === 'sav' && effectiveRole === 'org_admin'
    && !['realise', 'facture'].includes(item.workflow_status);
  const handleAnnulerDemande = async () => {
    setAnnulation(true);
    const { error } = await savService.annulerDemandeSav(item.id);
    setAnnulation(false);
    if (error) {
      const messages = {
        rdv_actif: 'Un RDV est posé pour cette demande : supprimez-le du planning (ou remettez la carte « À planifier ») avant d’annuler.',
        lie: 'Cette demande est liée à un SMS ou une demande client : elle ne peut pas être supprimée.',
        non_autorise: 'Suppression refusée : réservée à l’administrateur.',
      };
      toast.error(messages[error.code] || 'Impossible d’annuler la demande');
      return;
    }
    setConfirmAnnuler(false);
    queryClient.invalidateQueries({ queryKey: entretienSavKeys.all(orgId) });
    toast.success('Demande SAV annulée');
    onUpdated?.();
    onClose?.();
  };

  // --- Transitions ---
  // Technicien sur une demande SAV en attente : un seul geste, « Intervention faite ».
  // Planifier, envoyer un devis, ranger ou déplacer la carte restent au bureau.
  const clotureSeule = limiteALaCloture(item, { canEditSav: can('sav', 'edit'), peutCloturer: can('sav', 'cloturer') });
  const allTransitions = clotureSeule ? [] : getTransitions(type, item.workflow_status).filter((s) => peutPasserEn(item, s, droits));

  // Boutons = les gestes qui font avancer ; retours et statuts automatiques = menu « … ».
  const { boutons: forwardTransitions, menu: transitionsAuMenu } = gestesDeFiche({
    type, statut: item.workflow_status, transitions: allTransitions, ordre: KANBAN_COLUMNS.map((c) => c.value),
  });
  const libelleDe = (statut) => (KANBAN_COLUMNS.find((c) => c.value === statut) || getStatusConfig(type, statut))?.label || statut;
  const actionsDuMenu = [
    ...transitionsAuMenu.map(({ statut, retour, sansPieces }) => ({
      label: retour && statut === 'a_planifier' && item.workflow_status === 'planifie'
        ? 'Déplanifier (retire le RDV du planning)'
        : sansPieces ? 'Aucune pièce à attendre'
          : `${retour ? 'Revenir à' : 'Passer en'} « ${libelleDe(statut)} »`,
      icon: retour ? ArrowLeft : ArrowRight,
      disabled: isUpdatingStatus,
      onClick: () => handleTransition(statut),
    })),
    !clotureSeule && canEditSAV && peutCloturerSansPlanifier(item) && {
      label: 'Intervention déjà faite', icon: CheckCircle2,
      disabled: isUpdatingStatus,
      onClick: () => setShowCloture(true),
    },
    { separateur: true },
    peutAnnulerDemande && {
      label: 'Annuler la demande', icon: Trash2, danger: true,
      disabled: isUpdatingStatus || annulation,
      onClick: () => setConfirmAnnuler(true),
    },
  ];

  // Prochaine action (SAV) : un seul bouton principal, dans le bandeau sous l'en-tête.
  const action = prochaineAction(item);
  const etapes = etapesDeFiche(item);
  const attente = libelleAttente(joursDAttente(item));
  const STATUT_DU_GESTE = { planifier: 'planifie', realise: 'realise', facture: 'facture' };
  const statutDuGeste = STATUT_DU_GESTE[action?.geste] || null;
  const gestePermis = statutDuGeste ? allTransitions.includes(statutDuGeste) : true;
  const boutonsDuPied = isSav ? forwardTransitions.filter((t) => t !== statutDuGeste) : forwardTransitions;
  const resumes = resumesChiffrage(
    { ...item, parts_order_status: partsOrder, devis_status: devisManuel ? devisStatus : item.devis_status, devis_amount: devisManuel ? devisAmount : item.devis_amount },
    { nbPieces: piecesIdentifiees.isLoading || piecesIdentifiees.error ? null : piecesIdentifiees.selections.length },
  );
  const varianteAction = isDirty ? 'secondary' : 'primary'; // une saisie en cours : « Enregistrer » passe devant
  const effacerDevisAOuvrir = () => setDevisAOuvrir(null);
  const boutonEnvoiDevis = canEditSAV && !clotureSeule && action?.geste === 'envoyer_devis' && !!action.devisId && can('devis', 'view');
  // L'action s'écrit en mots quand il n'y a rien à cliquer (pas de geste, ou bouton d'envoi fermé à cette personne)
  const actionEnMots = !!action && !action.attente && (!action.geste || (action.geste === 'envoyer_devis' && !boutonEnvoiDevis));

  // Fermer (✕, Échap, clic sur le fond) : jamais une saisie perdue sans le dire (D6)
  const demanderFermeture = () => {
    if (isDirty) setConfirmAbandon(true);
    else onClose();
  };

  // Planifier = la fenêtre unique « Nouveau RDV », rattachée à cette carte (type figé)
  if (showScheduling) {
    return (
      <PoserRdvModal
        client={item.client_id ? clientDepuisCarte(item) : null}
        members={teamMembers}
        orgId={orgId}
        attachContext={{
          interventionId: item.id,
          lockedType: isSav ? 'service' : 'maintenance',
          // La demande décrite sur la fiche reste visible dans la fenêtre RDV
          demandeSav: isSav ? { description: savDesc, urgence } : null,
          subjectLabel: isSav ? (includesEntretien ? 'SAV + Entretien' : 'SAV') : 'Entretien',
          multi: true,
          mergeOverlapping: isSav,
          plannedOrder: isSav ? {
            teamSize: plannedTeamSize, days: plannedDays, onChange: handlePlannedOrderChange, disabled: isSavingFields,
          } : null,
        }}
        onCreated={handleRdvPoses}
        onClose={() => setShowScheduling(false)}
      />
    );
  }

  return (
    <CalqueModal onClose={demanderFermeture} titreId="fiche-sav-titre" className="flex items-start justify-center pt-8 pb-8 bg-black/50">
      {/* Contenu */}
      <div className={`relative bg-white rounded-xl shadow-2xl w-full max-h-[calc(100vh-4rem)] flex flex-col ${isSav ? (atelierOuvert ? 'max-w-[calc(100vw-2rem)]' : 'max-w-4xl') : 'max-w-lg'} ${MODAL_PANEL_PHONE}`}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-3 min-w-0">
            <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="fiche-sav-titre" className="text-base font-semibold text-secondary-900 truncate">{name}</h2>
              {/* État écrit en toutes lettres, avec ce qu'on attend (D1) */}
              {etat && (
                <StatusPill tone={etat.ton}>
                  {etat.libelle}{etat.motif ? ` · ${etat.motif}` : ''}
                </StatusPill>
              )}
              {/* Le type ne s'écrit que pour un entretien : une fiche SAV le dit par ses étapes */}
              {!isSav && (
                <span className={`text-xs font-semibold px-2 py-0.5 rounded ${typeConfig.bgClass}`}>
                  {typeConfig.label}
                </span>
              )}
              <SAVUrgencyBadge item={{ ...item, sav_urgency: urgence }} taille="fiche" />
              {type === 'sav' && includesEntretien && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                  Entretien à faire
                </span>
              )}
            </div>
          </div>
          {item.client_id && (
            <button
              type="button"
              onClick={handleOpenClient}
              className="ml-auto mr-1 inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary-700 hover:bg-secondary-100 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Fiche client
            </button>
          )}
          <button
            type="button"
            onClick={demanderFermeture}
            aria-label="Fermer"
            title="Fermer"
            className="p-2 text-secondary-400 hover:text-secondary-600 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Une ligne (SAV) : les étapes en mots, depuis quand la demande attend, et le seul bouton principal.
            Sans bouton à cliquer, l'action s'écrit (« Envoyer le devis au client ») ; l'attente est déjà dans l'en-tête. */}
        {etapes.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 pt-3">
            <ol className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {etapes.map((e) => (
                <li
                  key={e.cle}
                  aria-current={e.etat === 'en_cours' ? 'step' : undefined}
                  className={`inline-flex items-center gap-1 pb-0.5 border-b-2 ${
                    e.etat === 'en_cours' ? 'border-secondary-900 font-semibold text-secondary-900'
                      : e.etat === 'passee' ? 'border-transparent text-secondary-600' : 'border-transparent text-secondary-400'
                  }`}
                >
                  {e.etat === 'passee' ? <Check className="w-3 h-3" aria-label="fait" /> : <span>{e.numero}</span>}
                  {e.libelle}
                </li>
              ))}
            </ol>
            {action && (
              <span className="text-xs text-secondary-600">
                {[actionEnMots ? action.libelle : null, attente].filter(Boolean).join(' · ')}
              </span>
            )}
            {action && (
              <>
          {clotureSeule && (
            <Button size="sm" variant={varianteAction} onClick={() => setShowCloture(true)} disabled={isUpdatingStatus}>
              <CheckCircle2 /> Intervention faite
            </Button>
          )}
          {canEditSAV && !clotureSeule && action.geste === 'pieces' && (
            <>
              <Button size="sm" variant="secondary" onClick={() => handleTransition('a_planifier')} disabled={isUpdatingStatus || isSavingFields}>
                Aucune pièce à commander
              </Button>
              <Button size="sm" variant={varianteAction} onClick={() => handlePieces('commande')} disabled={isUpdatingStatus || isSavingFields}>
                <Check /> Pièces commandées
              </Button>
            </>
          )}
          {canEditSAV && !clotureSeule && action.geste === 'pieces_recues' && (
            <Button size="sm" variant={varianteAction} onClick={() => handlePieces('recu')} disabled={isUpdatingStatus || isSavingFields}>
              <Check /> Pièces reçues
            </Button>
          )}
          {boutonEnvoiDevis && (
            <Button size="sm" variant={varianteAction} onClick={() => setDevisAOuvrir(action.devisId)}>
              <Send /> Envoyer le devis
            </Button>
          )}
          {!clotureSeule && statutDuGeste && gestePermis && (
            <Button size="sm" variant={varianteAction} onClick={() => handleTransition(statutDuGeste)} disabled={isUpdatingStatus}>
              {action.geste === 'planifier' ? <><Calendar /> Planifier</>
                : action.geste === 'realise' ? <><CheckCircle2 /> Intervention faite</>
                  : <><Check /> Encaissé</>}
            </Button>
          )}
              </>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <>
              {/* SAV : deux colonnes (client, urgence, problème | devis, pièces, notes) — pas d'ascenseur sur un écran de bureau */}
              <div className={isSav ? 'space-y-6 md:space-y-0 md:grid md:grid-cols-2 md:gap-x-8' : 'space-y-6'}>
              {/* Colonnes en flex : description (gauche) et notes (droite) calées en bas, zones de saisie alignées */}
              <div className={colonneClass}>
              {/* Infos client */}
              <div className="space-y-2">
                {(item.client_postal_code || item.client_city) && (
                  <AdresseItineraire
                    adresse={formaterAdresse({ address: item.client_address, postalCode: item.client_postal_code, city: item.client_city })}
                    lat={item.client_latitude}
                    lng={item.client_longitude}
                    className="text-sm text-secondary-500 [&>svg]:text-secondary-400 [&>svg]:h-4 [&>svg]:w-4"
                  />
                )}
                {isSav && libelleOrigine(item.sav_origin) && (
                  <p className="text-sm text-secondary-500">
                    Origine : <span className="font-medium text-secondary-700">{libelleOrigine(item.sav_origin)}</span>
                  </p>
                )}
                {/* Téléphone et e-mail cliquables (appel / messagerie depuis le téléphone) */}
                {item.client_phone && (
                  <a href={`tel:${item.client_phone.replace(/[^\d+]/g, '')}`} className="flex min-h-6 items-center gap-2 text-sm text-blue-600 hover:text-blue-700 w-fit tabular-nums">
                    <Phone className="w-4 h-4 text-secondary-400" />
                    <span>{item.client_phone}</span>
                  </a>
                )}
                {item.client_email && (
                  <a href={`mailto:${item.client_email}`} className="flex min-h-6 items-center gap-2 text-sm text-blue-600 hover:text-blue-700 w-fit break-all">
                    <Mail className="w-4 h-4 text-secondary-400" />
                    <span>{item.client_email}</span>
                  </a>
                )}

                {/* Contrat : ses équipements et le dernier entretien, puis les autres équipements à part
                    (recette Eric 2026-11-11 : plus de code couleur à décoder). Contrat legacy sans liens
                    d'équipement : impossible de distinguer, tout part dans « Équipements ». */}
                {item.contract_number && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm text-secondary-500">
                      <FileText className="w-4 h-4 text-secondary-400" />
                      <span>Contrat {item.contract_number}</span>
                      {item.contract_amount > 0 && (
                        <span className="ml-auto text-sm font-semibold tabular-nums text-emerald-700">
                          {formatEuro(item.contract_amount)}
                        </span>
                      )}
                    </div>
                    <div className="pl-6 space-y-1.5">
                      {equipementsSousContrat.length > 0 && (
                        <ChipsEquipements equipements={equipementsSousContrat} referentiel={referentiel} />
                      )}
                      <DernierEntretien date={lastEntretienDate} />
                    </div>
                  </div>
                )}
                {!item.contract_number && <DernierEntretien date={lastEntretienDate} icone />}

                {autresEquipements.length > 0 && (
                  <div className="flex items-start gap-2 text-sm text-secondary-500">
                    <Wrench className="w-4 h-4 text-secondary-400 mt-0.5 shrink-0" />
                    <div className="space-y-1">
                      <span>{idsSousContrat && item.contract_number ? 'Autres équipements' : 'Équipements'}</span>
                      <ChipsEquipements equipements={autresEquipements} referentiel={referentiel} />
                    </div>
                  </div>
                )}

                {/* Pièces de rechange : détail + toggle « Offert » (team_leader+) */}
                <EntretienPartsSection item={item} orgId={item.org_id} />

                {/* CTA Compléter fiche client (contacts Web) */}
                {item.tags?.includes('Web') && item.client_id && (
                  <button
                    type="button"
                    onClick={handleOpenClient}
                    className="mt-1 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium rounded-lg bg-primary-600 text-white hover:bg-primary-700 transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    Compléter la fiche client
                  </button>
                )}
              </div>

              {/* Degré d'urgence (SAV uniquement) */}
              {type === 'sav' && (
                <div role="group" aria-label="Degré d'urgence">
                  <SAVUrgencySelect value={urgence} onChange={setUrgence} disabled={!canEditSAV || clotureSeule} />
                </div>
              )}

              {/* Description SAV */}
              {type === 'sav' && (
                <div className="space-y-2 md:mt-auto">
                  <h3 className="text-sm font-semibold text-secondary-500 uppercase tracking-wider flex items-center gap-2">
                    <Wrench className="w-4 h-4" />
                    Problème
                  </h3>
                  <FormField>
                    <TextArea
                      value={savDesc}
                      onChange={peutNoter ? setSavDesc : undefined}
                      placeholder="Ce que le client signale"
                      rows={3}
                      disabled={!peutNoter}
                    />
                  </FormField>
                </div>
              )}

              </div>

              {/* Colonne droite (SAV) : devis d'abord, la commande de pièces en découle */}
              <div className={colonneClass}>
              {/* Chiffrage (SAV) : pièces identifiées, devis et accord, commande et réception — un seul bloc, dans l'ordre */}
              {type === 'sav' && (
                <div className="space-y-2">
                  <div aria-label="Chiffrage" className="rounded-lg border border-secondary-200 divide-y divide-secondary-200">
                    {equipementsClient.length > 0 && (
                      <SectionChiffrage
                        id="pieces" numero={1} titre="Pièces de l’appareil" resume={resumes.pieces}
                        ouvert={sectionsOuvertes.pieces} onToggle={() => basculerSection('pieces')}
                      >
                    <SAVModelPartsSection
                      item={item}
                      equipements={equipementsClient}
                      referentiel={referentiel}
                      canEdit={canEditSAV && !clotureSeule}
                      peutIdentifier={peutIdentifierPieces(item, { peutCloturer: can('sav', 'cloturer'), canEditSAV, canEditClient: can('clients', 'edit') })}
                      membres={teamMembers}
                      onUpdated={onUpdated}
                      onAtelierChange={setAtelierOuvert}
                      sansTitre
                    />
                      </SectionChiffrage>
                    )}
                    <SectionChiffrage
                      id="devis" numero={equipementsClient.length > 0 ? 2 : 1} titre="Devis et accord" resume={resumes.devis}
                      ouvert={sectionsOuvertes.devis} onToggle={() => basculerSection('devis')}
                    >
                    <SAVDevisSection
                      devisStatus={devisStatus}
                      onStatusChange={setDevisStatus}
                      disabled={!canEditSAV || clotureSeule}
                      manuel={devisManuel}
                      sansTitre
                    >
                      {/* Devis créés depuis la fiche, fléchés vers la carte (jamais dans le pipeline) */}
                      <SAVLinkedQuotes
                        item={item}
                        canEdit={canEditSAV && !clotureSeule}
                        onUpdated={onUpdated}
                        onCardSynced={setDevisStatus}
                        devisAOuvrir={devisAOuvrir}
                        onDevisOuvert={effacerDevisAOuvrir}
                      />
                    </SAVDevisSection>
                    </SectionChiffrage>
                    <SectionChiffrage
                      id="commande" numero={equipementsClient.length > 0 ? 3 : 2} titre="Commande et réception" resume={resumes.commande}
                      ouvert={sectionsOuvertes.commande} onToggle={() => basculerSection('commande')}
                    >
                    <SAVPartsSection
                      partsOrderStatus={partsOrder}
                      onChange={setPartsOrder}
                      disabled={!canEditSAV || clotureSeule}
                      sansTitre
                    />
                    </SectionChiffrage>
                  </div>
                  {/* Autres suites de la demande, hors du bloc : jamais cachées par un repli */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canEditSAV && !clotureSeule ? (
                    <>
                    {/* Entretien fait pendant le passage SAV (début de saison) : la carte passe côté Entretiens */}
                    <button
                      type="button"
                      onClick={handleToggleEntretien}
                      disabled={isSavingFields || isUpdatingStatus}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border transition-all disabled:opacity-50 ${
                        includesEntretien
                          ? 'text-blue-700 bg-blue-100 border-blue-300'
                          : 'text-blue-700 bg-white border-blue-200 hover:bg-blue-50'
                      }`}
                      title={includesEntretien
                        ? 'Entretien inclus : la carte se suit dans Entretiens — cliquer pour la remettre dans le SAV'
                        : 'Faire l’entretien pendant le même passage : la carte passe dans Entretiens'}
                    >
                      {includesEntretien ? <Check className="w-4 h-4" /> : <ClipboardCheck className="w-4 h-4" />}
                      {includesEntretien ? 'Entretien inclus' : 'Ajouter l’entretien'}
                    </button>
                    {/* Le SAV débouche sur un remplacement : la demande devient un projet (lead), puis un chantier */}
                    <SAVProjet item={item} canEdit onUpdated={onUpdated} />
                    </>
                  ) : <SAVProjet item={item} canEdit={false} onUpdated={onUpdated} />}
                  </div>
                </div>
              )}

              {/* Anomalie constatée sur un certificat (lecture seule : la source reste le certificat) */}
              {anomalies.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-amber-700 uppercase tracking-wider flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" />
                    Anomalie constatée
                  </h3>
                  {/* Lecture seule : le bouton « Voir certificat » vit dans la section Certificats (recette Eric 2026-10-10, pas de doublon) */}
                  <p className="text-xs text-secondary-400">Relevée par le technicien sur le certificat d&apos;entretien (section Certificats ci-dessous). Se corrige dans le certificat.</p>
                  {anomalies.map((a) => (
                    <div key={a.certificatId} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                      {a.equipement && <div className="text-xs font-medium text-amber-800">{a.equipement}</div>}
                      <div className="text-sm text-amber-900 whitespace-pre-line">{a.detail || a.bilanLabel}</div>
                      <div className="text-xs text-amber-700 mt-0.5">
                        {[a.bilanLabel, a.actionLabel].filter(Boolean).join(' · ')}
                        {a.savId ? ' · Demande SAV créée' : ''}
                      </div>
                      {peutOuvrirSav && !a.savId && (
                        <button
                          type="button"
                          onClick={() => ouvrirSav({ equipmentId: a.equipmentId, description: a.detail || a.bilanLabel || '', certificatId: a.certificatId })}
                          className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 text-secondary-800 bg-white hover:bg-secondary-50 transition-colors"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          Ouvrir un SAV
                        </button>
                      )}
                      {/* La photo de la plaque suit la carte (lue sur le certificat) */}
                      {(a.photoPlaquePath || a.action === 'devis') && (
                        <div className="mt-2">
                          <PhotoPlaqueAnomalie anomalie={a} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Notes */}
              <div className={`space-y-2 ${isSav ? 'md:mt-auto' : ''}`}>
                <h3
                  className="text-sm font-semibold text-secondary-500 uppercase tracking-wider flex items-center gap-2"
                  title="Visibles dans la fiche client, jamais par le client"
                >
                  <FileText className="w-4 h-4" />
                  Notes internes
                </h3>
                <FormField>
                  <TextArea
                    value={notes}
                    onChange={peutNoter ? setNotes : undefined}
                    placeholder="Notes internes..."
                    rows={3}
                    disabled={!peutNoter}
                  />
                </FormField>
              </div>
              </div>
              </div>

              {/* Section certificats multi-équipements (entretien uniquement) */}
              {showCertificatsSection && (
                <CertificatsSection item={item} onCloseModal={onClose} />
              )}
          </>
        </div>

        {/* Footer : Enregistrer + transitions */}
          <div className={`px-5 py-3 border-t bg-secondary-50 rounded-b-xl space-y-2 ${MODAL_FOOTER_PHONE}`}>
            {/* CTA Envoyer par mail (entretien réalisé avec email client) */}
            {isEntretien && item.workflow_status === 'realise' && item.client_email && (
              <div className="flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => toast.info('Envoi par mail — fonctionnalité à connecter avec N8N')}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-primary-600 text-white hover:bg-primary-700 shadow-sm transition-colors"
                >
                  <Mail className="w-4 h-4" />
                  Envoyer par mail
                </button>
              </div>
            )}

            {/* Une seule ligne : retours et rangement à gauche, Enregistrer puis les avancées à droite */}
            {(peutNoter || allTransitions.length > 0) && (
              <div className="flex items-center gap-2 flex-wrap">
                {/* Retours en arrière, statuts automatiques et annulation : menu « … » */}
                <MenuActions actions={actionsDuMenu} align="start" />

                {/* Ranger (entretien À planifier uniquement) : supprime la carte, donc administrateur ; undo via toast */}
                {item.workflow_status === 'a_planifier' && !isSav && effectiveRole === 'org_admin' && (
                  <button
                    type="button"
                    onClick={handleRanger}
                    disabled={isUpdatingStatus}
                    title="Ranger la carte (la retirer de « À planifier »)"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 text-secondary-500 bg-white transition-colors hover:shadow-sm hover:bg-secondary-100 disabled:opacity-50"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Ranger
                  </button>
                )}

                {/* Lien de prise de RDV (À planifier, contrat requis) : page client de l'auto-RDV d'ENTRETIEN — pas sur un SAV seul */}
                {item.workflow_status === 'a_planifier' && contractId && (!isSav || includesEntretien) && !clotureSeule && (
                  <button
                    type="button"
                    onClick={handleCopierLien}
                    disabled={lienBusy}
                    title="Copier le lien de la page où le client choisit sa demi-journée"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 text-secondary-600 bg-white transition-colors hover:shadow-sm hover:bg-secondary-100 disabled:opacity-50"
                  >
                    {lienBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    Lien de RDV client
                  </button>
                )}

                {peutOuvrirSav && (
                  <button
                    type="button"
                    onClick={() => ouvrirSav()}
                    title="Un problème constaté pendant l'entretien : ouvrir une demande SAV pour ce client"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 text-secondary-800 bg-white transition-colors hover:shadow-sm hover:bg-secondary-50"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Ouvrir un SAV
                  </button>
                )}

                <div className="flex-1" />

                {peutNoter && <button
                  type="button"
                  onClick={handleSave}
                  disabled={!isDirty || isSavingFields}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-lg border transition-all ${
                    isDirty
                      ? 'bg-primary-600 border-primary-600 text-white hover:bg-primary-700 shadow-sm'
                      : 'bg-secondary-100 border-secondary-200 text-secondary-400 cursor-not-allowed'
                  }`}
                >
                  {isSavingFields ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {isSavingFields ? 'Enregistrement...' : 'Enregistrer'}
                </button>}

                {/* SAV réalisé : rapport d'une page remis au client (édition, archive, e-mail) */}
                {peutFaireRapportSav(item) && (
                  <button
                    type="button"
                    onClick={() => setShowRapport(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 text-secondary-800 bg-white transition-colors hover:shadow-sm hover:bg-secondary-50"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Rapport d&apos;intervention
                  </button>
                )}

                {/* Avancer à droite */}
                {boutonsDuPied.map((targetStatus) => {
                  const col = KANBAN_COLUMNS.find(c => c.value === targetStatus)
                    || getStatusConfig(type, targetStatus);
                  if (!col) return null;
                  return (
                    <button
                      key={targetStatus}
                      type="button"
                      onClick={() => handleTransition(targetStatus)}
                      disabled={isUpdatingStatus}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border transition-colors hover:shadow-sm disabled:opacity-50 ${isSav ? 'border-secondary-300 text-secondary-800 bg-white hover:bg-secondary-50' : ''}`}
                      style={isSav ? undefined : {
                        borderColor: col.color,
                        color: col.color,
                        backgroundColor: `${col.color}08`,
                      }}
                    >
                      {targetStatus === 'planifie' ? 'Planifier' : col.label}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
      </div>

      <ConfirmDialog
        open={confirmAbandon}
        onOpenChange={(o) => { if (!o) setConfirmAbandon(false); }}
        title="Abandonner les modifications ?"
        description="Ce que vous avez saisi sur cette fiche n’est pas enregistré."
        confirmLabel="Abandonner"
        cancelLabel="Continuer la saisie"
        variant="default"
        onConfirm={() => { setConfirmAbandon(false); onClose(); }}
      />

      <ConfirmDialog
        open={confirmAnnuler}
        onOpenChange={(o) => { if (!o) setConfirmAnnuler(false); }}
        title="Annuler la demande SAV"
        description={`La carte SAV de ${name} sera définitivement supprimée.${(item.sav_quotes?.length || 0) > 0 ? ' Ses devis restent sur la fiche client, détachés de la carte.' : ''}`}
        confirmLabel="Annuler la demande"
        cancelLabel="Garder la demande"
        variant="destructive"
        onConfirm={handleAnnulerDemande}
        loading={annulation}
      />

      {showRapport && (
        <RapportSavDialog
          item={item}
          equipements={equipementsClient}
          referentiel={referentiel}
          membres={teamMembers}
          onClose={() => setShowRapport(false)}
        />
      )}

      {showCloture && (
        <SAVInterventionFaiteModal
          item={item}
          onClose={() => setShowCloture(false)}
          onDone={() => { onUpdated?.(); onClose(); }}
        />
      )}
    </CalqueModal>
  );
}

/** Pastilles d'équipements : type · marque modèle. */
function ChipsEquipements({ equipements, referentiel }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {equipements.map((eq) => {
        const marqueModele = [eq.brand, eq.model].filter(Boolean).join(' ');
        return (
          <span key={eq.id} className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-secondary-100 text-secondary-700">
            {libelleEquipement(eq, referentiel)}
            {marqueModele && <span className="font-normal">&nbsp;· {marqueModele}</span>}
          </span>
        );
      })}
    </div>
  );
}

/** « Dernier entretien : date » (icône calendrier hors bloc contrat). */
function DernierEntretien({ date, icone = false }) {
  return (
    <div className="flex items-center gap-2 text-sm text-secondary-500">
      {icone && <Calendar className="w-4 h-4 text-secondary-400" />}
      <span>
        Dernier entretien :{' '}
        {date
          ? <span className="font-medium text-secondary-700">{formatDateShortFR(date)}</span>
          : <span className="italic text-secondary-400">Aucun</span>}
      </span>
    </div>
  );
}

export default EntretienSAVModal;
