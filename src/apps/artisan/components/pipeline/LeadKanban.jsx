/**
 * LeadKanban.jsx - Arpet
 * ============================================================================
 * Vue kanban des leads par statut avec drag & drop.
 * Utilise le composant générique KanbanBoard.
 *
 * @version 2.1.0 - Phase 1 pipeline multi-devis : consomme useKanbanCards
 * ============================================================================
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Loader2, Plus, RefreshCw, FileText, Kanban, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useDroits } from '@hooks/useDroits';
import { leadEstLeMien, phrasePortee } from '@/lib/perimetre';
import { messageRefusDroit } from '@/lib/refusDroit';
import { useLeadStatuses, useLeadCommercials, useLeadSources, useLeadMutations } from '@hooks/useLeads';
import { useLongTermMutations } from '@hooks/useLeadInteractions';
import { useKanbanCards } from '@hooks/useKanbanCards';
import { leadsService } from '@services/leads.service';
import { KanbanBoard } from '@/apps/artisan/components/shared/KanbanBoard';
import { LeadCard } from './LeadCard';
import { CallModal } from './CallModal';
import { QuoteModal } from './QuoteModal';
import { usePennylaneEnabled } from '@hooks/useOrgSettings';
import { MoveToLongTermModal } from './longTerm/MoveToLongTermModal';
import { useGainAvecDevis } from './useGainAvecDevis';
import { ALLOWED_TRANSITIONS } from './LeadStatusConfig';
import { logger } from '@lib/logger';
import { MonthFilterDropdown, CommercialFilterDropdown, SourceFilterDropdown } from './LeadKanbanFilters';

// ============================================================================
// MAPPING status label (UI) ↔ column_key (vue majordhome_kanban_cards)
// ============================================================================

const STATUS_LABEL_TO_COLUMN_KEY = {
  'Nouveau': 'nouveau',
  'Contacté': 'contacte',
  'RDV planifié': 'rdv_planifie',
  'Devis envoyé': 'devis_envoye',
  'Gagné': 'gagne',
  'Perdu': 'perdu',
};

// Colonnes terminales : seules colonnes où un lead MT-LT apparaît sur le board.
// Le suivi MT-LT est une VUE des projets long terme, pas un statut : quand
// Pennylane classe la carte (devis accepté → Gagné, tous refusés → Perdu),
// elle sort du suivi (LongTermTab) et se montre ici (2026-09-16).
const TERMINAL_COLUMN_KEYS = new Set(['gagne', 'perdu']);

// Inverse mapping: column_key → status label (for DnD droppable ID lookup)
const COLUMN_KEY_TO_STATUS_LABEL = Object.fromEntries(
  Object.entries(STATUS_LABEL_TO_COLUMN_KEY).map(([label, key]) => [key, label]),
);

function monthToDateRange(monthValue) {
  if (!monthValue) return {};
  const [year, month] = monthValue.split('-');
  const dateFrom = `${year}-${month}-01`;
  const lastDay = new Date(parseInt(year), parseInt(month), 0).getDate();
  const dateTo = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;
  return { dateFrom, dateTo };
}

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

/**
 * @param {Object} props
 * @param {Function} props.onLeadClick - Callback clic sur un lead
 * @param {Function} props.onNewLead - Callback nouveau lead
 * @param {Function} [props.onNewQuote] - Callback « Nouveau devis » (fiche client courte puis devis)
 * @param {string} [props.initialCommercialId] - Filtre commercial posé à l'ouverture (venue du Dashboard)
 */
export function LeadKanban({ onLeadClick, onNewLead, onNewQuote, refreshTrigger, initialCommercialId = '' }) {
  const { organization, user } = useAuth();
  const orgId = organization?.id;
  const userId = user?.id;

  const { statuses } = useLeadStatuses();
  const { commercials } = useLeadCommercials(orgId);
  const { sources } = useLeadSources();
  const { updateLeadStatus } = useLeadMutations();
  const { choisirDevisDuGain, enregistrerGain, fenetreGain } = useGainAvecDevis();
  const { moveToLongTerm, isMoving: isMovingToLongTerm } = useLongTermMutations();

  // Phase 1 — cartes Kanban multi-devis (1 lead peut produire 1-2 cartes)
  const { cards, isLoading: cardsLoading, error: cardsError, refetch: refetchCards } = useKanbanCards();

  // Map { userId -> { initials, name, colorIndex } } pour les badges
  const commercialsMap = useMemo(() => {
    const map = {};
    commercials.forEach((c, i) => {
      const parts = (c.full_name || '').trim().split(/\s+/);
      const initials = parts.length >= 2
        ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
        : (parts[0] || '?').substring(0, 2).toUpperCase();
      map[c.id] = { initials, name: c.full_name, colorIndex: i };
    });
    return map;
  }, [commercials]);

  // Ce que la personne voit : tous les leads, ou les siens (droit « Leads : voir », src/lib/perimetre.js).
  const { voir, peut, moi, enAttente: droitsEnAttente, inconnu: perimetreInconnu } = useDroits('pipeline');
  const phraseDroits = phrasePortee('leads', { portee: voir, moi, inconnu: perimetreInconnu });

  const [allLeads, setAllLeads] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  // Lecture des leads en échec : le tableau ne dit jamais « aucun lead » sur une liste qu'il n'a pas pu lire.
  const [leadsError, setLeadsError] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedCommercialId, setSelectedCommercialId] = useState(initialCommercialId);
  const [selectedSourceId, setSelectedSourceId] = useState('');

  const canFilterCommercial = voir === 'tous';

  // Filtres de lecture. null = rien à lire (aucun droit, ou « les siens » sans fiche commerciale).
  const filtres = useMemo(() => {
    if (voir === 'aucun' || (voir === 'siens' && moi.fiches.length === 0)) return null;
    return {
      ...monthToDateRange(selectedMonth),
      ...(voir === 'siens' ? { assignedUserIds: moi.fiches } : {}),
      ...(canFilterCommercial && selectedCommercialId ? { assignedUserId: selectedCommercialId } : {}),
      ...(selectedSourceId ? { sourceId: selectedSourceId } : {}),
    };
  }, [voir, moi.fiches, selectedMonth, canFilterCommercial, selectedCommercialId, selectedSourceId]);

  // Charger les leads que la personne a le droit de voir
  const fetchLeads = useCallback(async () => {
    if (!orgId || droitsEnAttente) return;
    if (!filtres) {
      setAllLeads([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      // Les leads MT-LT restent dans la liste : ils sont masqués des colonnes
      // amont à la fusion cartes/leads (kanbanItems), mais s'affichent en
      // Gagné / Perdu dès que Pennylane les y place (2026-09-16).
      // Lecture complète : une liste coupée à N leads retire du board les cartes
      // des leads les plus anciens, sans rien signaler.
      const { data, error } = await leadsService.getAllLeads({ orgId, filters: filtres });
      if (error) throw error;
      setAllLeads(data || []);
      setLeadsError(false);
    } catch (err) {
      setLeadsError(true);
      logger.error('[LeadKanban] fetchLeads error:', err);
      toast.error('Erreur chargement des leads');
    } finally {
      setIsLoading(false);
    }
  }, [orgId, droitsEnAttente, filtres]);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  // Refetch dedie quand la modale sauvegarde un changement de statut
  useEffect(() => {
    if (refreshTrigger === 0) return;
    const refetch = async () => {
      if (!orgId || droitsEnAttente || !filtres) return;
      try {
        const { data, error } = await leadsService.getAllLeads({ orgId, filters: filtres });
        if (error) throw error;
        setAllLeads(data || []);
        setLeadsError(false);
      } catch (err) {
        setLeadsError(true);
        logger.error('[LeadKanban] refresh error:', err);
      }
    };
    refetch();
  }, [refreshTrigger, orgId, droitsEnAttente, filtres]);

  // Map leadId → lead (pour jointure rapide dans kanbanItems)
  const leadsById = useMemo(() => {
    const map = new Map();
    allLeads.forEach((l) => map.set(l.id, l));
    return map;
  }, [allLeads]);

  // Colonnes ordonnees par display_order, chaque colonne a un column_key canonique
  // (utilisé comme groupBy — différent de status_id qui est un UUID)
  const columns = useMemo(
    () => [...statuses]
      .sort((a, b) => a.display_order - b.display_order)
      .map((s) => ({
        id: STATUS_LABEL_TO_COLUMN_KEY[s.label] ?? s.id, // column_key comme id de colonne
        label: s.label,
        color: s.color,
        status_id: s.id, // conservé pour DnD (handleDragEnd cherche le status par id)
      })),
    [statuses],
  );

  // Map status_id (UUID) → column_key. Le fallback classique dérive sa colonne de
  // status_id (que les updates optimistes modifient) plutôt que de statuses.label
  // (qui n'est pas rafraîchi localement) → la carte bouge immédiatement au drag.
  const statusIdToColumnKey = useMemo(() => {
    const m = new Map();
    statuses.forEach((s) => {
      const ck = STATUS_LABEL_TO_COLUMN_KEY[s.label];
      if (ck) m.set(s.id, ck);
    });
    return m;
  }, [statuses]);

  // kanbanItems : 1 item par carte (pas par lead).
  // Un lead avec mix pending+accepted génère 2 items dans 2 colonnes différentes.
  // Fallback : si un lead n'a aucune carte dans la vue (mode classique sans PL),
  // on crée un item synthétique depuis le lead lui-même avec column_key dérivé du statut.
  const kanbanItems = useMemo(() => {
    const leadsWithCard = new Set();

    // Items issus des cartes de la vue majordhome_kanban_cards
    const items = cards
      .map((card) => {
        const lead = leadsById.get(card.lead_id);
        if (!lead) return null; // carte pour un lead hors du filtre courant
        // Lead MT-LT : visible seulement une fois classé par Pennylane (Gagné / Perdu)
        // Carte sans devis Pennylane : la vue la place d'après leads.status_id. On
        // relit ce statut sur le lead LOCAL (mis à jour en optimiste au drag / à la
        // validation des modales) pour que la carte change de colonne tout de suite,
        // sans attendre le rechargement de la vue — sinon elle restait dans son
        // ancienne colonne jusqu'au F5 (2026-10-11). Une carte portée par des devis
        // PL garde la colonne de la vue : c'est Pennylane qui la place.
        const columnKey = (Number(card.devis_count) || 0) === 0
          ? statusIdToColumnKey.get(lead.status_id) ?? card.column_key
          : card.column_key;
        if (lead.is_long_term_project && !TERMINAL_COLUMN_KEYS.has(columnKey)) return null;
        leadsWithCard.add(lead.id);
        return {
          id: card.card_key,          // clé React unique (card_key est unique par carte)
          column_key: columnKey,       // utilisé par groupBy
          lead,                        // objet lead complet pour LeadCard + DnD
          card,                        // objet carte pour le chip multi-devis
        };
      })
      .filter(Boolean);

    // Leads sans aucune carte dans la vue (mode classique — pas de devis PL)
    // → fallback synthétique basé sur leads.status_id
    allLeads.forEach((lead) => {
      if (leadsWithCard.has(lead.id)) return;
      const colKey = statusIdToColumnKey.get(lead.status_id);
      if (!colKey) return;
      if (lead.is_long_term_project && !TERMINAL_COLUMN_KEYS.has(colKey)) return;
      items.push({
        id: `classic:${lead.id}`,
        column_key: colKey,
        lead,
        card: null,
      });
    });

    // Trier : sort_order puis updated_at (ordre stable dans chaque colonne)
    // Exception : colonne "RDV planifié" → tri par date de RDV ASC (plus ancien en haut)
    // → permet de voir les RDV passés sans suite (devis ou positionnement perdu)
    // IMPORTANT : on primary-sort par column_key pour garantir la transitivité
    // du comparateur (sinon mélange inter-colonnes corrompt le sort intra-colonne).
    items.sort((a, b) => {
      if (a.column_key !== b.column_key) {
        return a.column_key < b.column_key ? -1 : 1;
      }
      if (a.column_key === 'rdv_planifie') {
        const dateA = a.lead.appointment_date;
        const dateB = b.lead.appointment_date;
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;  // cartes sans date → en bas
        if (!dateB) return -1;
        return new Date(dateA) - new Date(dateB);
      }
      const oa = a.lead.sort_order || 0;
      const ob = b.lead.sort_order || 0;
      if (oa !== ob) return oa - ob;
      return new Date(b.lead.updated_at) - new Date(a.lead.updated_at);
    });

    return items;
  }, [cards, allLeads, leadsById, statusIdToColumnKey]);

  // Search filter callback for KanbanBoard (opère sur les items, chaque item a .lead)
  const searchFilter = useCallback((item, query) => {
    const term = query.toLowerCase();
    const lead = item.lead;
    const fields = [
      lead.first_name,
      lead.last_name,
      lead.company_name,
      lead.email,
      lead.phone,
      lead.city,
    ];
    return fields.some((f) => f && f.toLowerCase().includes(term));
  }, []);

  // Column amount : somme des total_amount des cartes dans la colonne
  const columnAmount = useCallback((items) => {
    return items.reduce(
      (sum, item) => sum + (Number(item.card?.total_amount) || Number(item.lead?.order_amount_ht) || Number(item.lead?.estimated_revenue) || 0),
      0,
    );
  }, []);

  // Etat pour le prompt "Contacte" depuis le kanban
  const [pendingContact, setPendingContact] = useState(null); // { leadId, newStatusId, oldStatusId }
  const [contactLoading, setContactLoading] = useState(false);

  // Etat pour le prompt "Devis envoye" depuis le kanban
  const [pendingQuote, setPendingQuote] = useState(null); // { leadId, newStatusId, oldStatusId, defaultAmount }
  const pennylaneActive = usePennylaneEnabled();
  const [quoteLoading, setQuoteLoading] = useState(false);

  // Etat pour le bascule en Projet MT-LT
  const [pendingLongTerm, setPendingLongTerm] = useState(null); // lead complet

  const handleOpenLongTerm = useCallback((lead) => {
    setPendingLongTerm(lead);
  }, []);

  const handleConfirmLongTerm = useCallback(async (notes) => {
    if (!pendingLongTerm) return;
    const leadId = pendingLongTerm.id;
    // Optimistic : retirer immédiatement la carte du Kanban
    setAllLeads((prev) => prev.filter((l) => l.id !== leadId));
    try {
      await moveToLongTerm({ leadId, notes });
      fetchLeads();
    } catch (err) {
      logger.error('[LeadKanban] moveToLongTerm error:', err);
      toast.error(messageRefusDroit(err, 'Erreur lors du basculement'));
      fetchLeads();
      throw err;
    }
  }, [pendingLongTerm, moveToLongTerm, fetchLeads]);

  // Drag & drop handler avec validation des transitions.
  // Après le fix multi-cartes :
  //   draggableId = item.id (card_key, ex: "uuid:column_key" ou "classic:lead_id")
  //   droppableId = column_key (ex: "nouveau", "contacte", "gagne"…)
  // On extrait le leadId depuis kanbanItems, et on mappe column_key → status via `columns`.
  const handleDragEnd = useCallback(
    async (result) => {
      const { draggableId, source, destination } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) return;

      // draggableId = item.id (card_key), résoudre le lead correspondant
      const draggedItem = kanbanItems.find((it) => it.id === draggableId);
      if (!draggedItem) return;
      const leadId = draggedItem.lead.id;
      // La base refuserait : on le dit avant de bouger la carte.
      if (!peut('edit', leadEstLeMien(draggedItem.lead, moi))) {
        toast.error('Ce lead est suivi par un autre commercial : vous ne pouvez pas le déplacer.');
        return;
      }

      const oldColKey = source.droppableId;       // column_key source
      const newColKey = destination.droppableId;  // column_key destination

      // Retrouver les status_id (UUID) depuis les column_key via le tableau columns
      const oldColDef = columns.find((c) => c.id === oldColKey);
      const newColDef = columns.find((c) => c.id === newColKey);
      const oldStatusId = oldColDef?.status_id;
      const newStatusId = newColDef?.status_id;

      // Labels pour validation des transitions
      const oldStatusLabel = COLUMN_KEY_TO_STATUS_LABEL[oldColKey];
      const newStatusLabel = COLUMN_KEY_TO_STATUS_LABEL[newColKey];

      // Reorganisation dans la meme colonne — reordonner + persister
      if (oldColKey === newColKey) {
        setAllLeads((prev) => {
          const colLeads = prev.filter((l) => l.status_id === oldStatusId);
          const others = prev.filter((l) => l.status_id !== oldStatusId);
          const [moved] = colLeads.splice(source.index, 1);
          colLeads.splice(destination.index, 0, moved);
          const updated = colLeads.map((l, i) => ({ ...l, sort_order: i + 1 }));
          leadsService.reorderLeads(updated.map((l) => l.id)).catch((err) =>
            logger.error('[LeadKanban] reorder error:', err),
          );
          return [...others, ...updated];
        });
        return;
      }

      // Valider la transition inter-colonnes
      const allowed = ALLOWED_TRANSITIONS[oldStatusLabel] || [];
      if (!allowed.includes(newStatusLabel)) {
        toast.error(`Transition non autorisee : ${oldStatusLabel} → ${newStatusLabel}`);
        return;
      }

      // « Perdu » : sur une org Pennylane, si le lead a des devis attachés, le statut est
      // piloté par Pennylane — marquer les devis refusés dans Pennylane fait basculer la
      // carte en Perdu seulement quand 100% des devis sont refusés (via la vue
      // majordhome_kanban_cards). Perte directe (lead SANS devis : RDV non pertinent,
      // ghost…) reste autorisée. Org sans Pennylane → autonomie MDH conservée.
      const hasDevisPl = (draggedItem.card?.devis_count || 0) > 0;
      if (pennylaneActive && hasDevisPl && newStatusLabel === 'Perdu') {
        toast.error('Marquez le devis comme refusé dans Pennylane — la carte basculera automatiquement.');
        return;
      }
      // « Gagné » : sur une org Pennylane, le gain est piloté par Pennylane (marquer le
      // devis accepté → bascule auto via majordhome_kanban_cards). Le passage manuel par
      // drag est désactivé, qu'il y ait ou non un devis attaché. Org sans Pennylane →
      // autonomie MDH conservée (updateLeadStatus direct plus bas).
      if (pennylaneActive && newStatusLabel === 'Gagné') {
        toast.error(
          hasDevisPl
            ? 'Marquez le devis comme accepté dans Pennylane — la carte basculera automatiquement.'
            : 'Le passage en « Gagné » se gère depuis Pennylane. Rattachez d’abord un devis (colonne « Devis envoyé »).',
        );
        return;
      }

      // "Perdu" : passage direct (plus de motif à saisir, Eric 2026-11-17) → flux
      // commun plus bas (mise à jour optimiste + updateLeadStatus).

      // Si "Contacte", ouvrir la modale d'appel — sauf régression (ex. RDV planifié →
      // Contacté après annulation de RDV) qui se fait en retour direct (pas de modale).
      if (newStatusLabel === 'Contacté') {
        const isRegression = newColDef && oldColDef && newColDef.display_order < oldColDef.display_order;
        if (!isRegression) {
          setPendingContact({ leadId, newStatusId, oldStatusId });
          return;
        }
        // régression → on tombe dans l'optimistic update + updateLeadStatus ci-dessous
      }

      // Si "RDV planifie", ouvrir la modale lead avec auto-scheduling
      if (newStatusLabel === 'RDV planifié') {
        const lead = allLeads.find((l) => l.id === leadId);
        if (lead) onLeadClick(lead, { autoSchedule: true });
        return;
      }

      // Si "Devis envoye" : le rattachement d'un devis est OBLIGATOIRE.
      // Org Pennylane → ouvrir la fiche lead avec auto-ouverture de la modale
      // d'attache (QuoteCandidatesModal) ; pas de bascule de statut sans devis
      // rattaché (invariant garanti aussi côté DB par le trigger
      // enforce_devis_envoye_requires_quote). Org sans PL → QuoteModal MDH.
      if (newStatusLabel === 'Devis envoyé') {
        const lead = allLeads.find((l) => l.id === leadId);
        if (pennylaneActive) {
          if (lead) onLeadClick(lead, { autoQuote: true });
          return;
        }
        setPendingQuote({
          leadId,
          newStatusId,
          oldStatusId,
          defaultAmount: lead?.order_amount_ht || lead?.estimated_revenue || '',
        });
        return;
      }

      // « Gagné » sans Pennylane : le devis accepté se choisit avant de bouger la carte.
      let choixGain = null;
      if (newStatusLabel === 'Gagné') {
        try {
          choixGain = await choisirDevisDuGain({ leadId, clientName: draggedItem.lead.last_name });
        } catch (err) {
          logger.error('[LeadKanban] devis du lead gagné:', err);
          toast.error('Les devis du lead n’ont pas pu être lus');
          return;
        }
        if (!choixGain) return;
      }

      // Optimistic update
      setAllLeads((prev) =>
        prev.map((l) => (l.id === leadId ? { ...l, status_id: newStatusId } : l)),
      );

      try {
        const devisDuGain = await enregistrerGain(choixGain);
        await updateLeadStatus(leadId, newStatusId, userId);
        fetchLeads();
        if (devisDuGain) toast.success(`Lead passé en « Gagné », ${devisDuGain}`);
        // Perdu est terminal (aucune transition de sortie) : un dépôt malencontreux
        // doit pouvoir s'annuler, sans quoi la carte reste coincée.
        if (newStatusLabel === 'Perdu') {
          toast.success('Lead passé en « Perdu »', {
            duration: 8000,
            action: {
              label: 'Annuler',
              onClick: async () => {
                try {
                  await updateLeadStatus(leadId, oldStatusId, userId);
                  fetchLeads();
                } catch (err) {
                  logger.error('[LeadKanban] annulation Perdu:', err);
                  toast.error('Le passage en « Perdu » n’a pas pu être annulé');
                }
              },
            },
          });
        }
      } catch (err) {
        logger.error('[LeadKanban] drag status error:', err);
        toast.error(messageRefusDroit(err, 'Erreur lors du deplacement'));
        setAllLeads((prev) =>
          prev.map((l) => (l.id === leadId ? { ...l, status_id: oldStatusId } : l)),
        );
      }
    },
    [updateLeadStatus, userId, fetchLeads, columns, kanbanItems, allLeads, onLeadClick, pennylaneActive, choisirDevisDuGain, enregistrerGain, peut, moi],
  );

  // Confirmer le passage en Contacte avec donnees d'appel
  const handleConfirmContact = useCallback(async (callData) => {
    if (!pendingContact) return;

    const { leadId, newStatusId, oldStatusId } = pendingContact;
    setContactLoading(true);

    // Optimistic update — inclut les donnees d'appel pour affichage immediat
    setAllLeads((prev) =>
      prev.map((l) => (l.id === leadId ? {
        ...l,
        status_id: newStatusId,
        call_count: (l.call_count || 0) + 1,
        last_call_date: callData.date || new Date().toISOString(),
        last_call_result: callData.result,
      } : l)),
    );
    setPendingContact(null);

    try {
      await updateLeadStatus(leadId, newStatusId, userId, {
        callResult: callData.result,
        callDate: callData.date,
      });
      fetchLeads();
      toast.success('Lead passe en "Contacte"');
    } catch (err) {
      logger.error('[LeadKanban] contact status error:', err);
      toast.error(messageRefusDroit(err, 'Erreur lors du changement de statut'));
      setAllLeads((prev) =>
        prev.map((l) => (l.id === leadId ? { ...l, status_id: oldStatusId } : l)),
      );
    } finally {
      setContactLoading(false);
    }
  }, [pendingContact, updateLeadStatus, userId, fetchLeads]);

  // Confirmer le passage en Devis envoye avec montant + date
  const handleConfirmQuote = useCallback(async (quoteData) => {
    if (!pendingQuote) return;

    const { leadId, newStatusId, oldStatusId } = pendingQuote;
    setQuoteLoading(true);

    // Optimistic update — inclut le montant + date pour affichage immediat sur la carte
    setAllLeads((prev) =>
      prev.map((l) => (l.id === leadId ? {
        ...l,
        status_id: newStatusId,
        order_amount_ht: quoteData.amount || l.order_amount_ht,
        estimated_revenue: quoteData.amount || l.estimated_revenue,
        quote_sent_date: quoteData.date || l.quote_sent_date,
      } : l)),
    );
    setPendingQuote(null);

    try {
      await updateLeadStatus(leadId, newStatusId, userId, {
        quoteSentDate: quoteData.date,
        quoteAmount: quoteData.amount,
      });
      fetchLeads();
      toast.success('Lead passe en "Devis envoye"');
    } catch (err) {
      logger.error('[LeadKanban] quote status error:', err);
      toast.error(messageRefusDroit(err, 'Erreur lors du changement de statut'));
      setAllLeads((prev) =>
        prev.map((l) => (l.id === leadId ? { ...l, status_id: oldStatusId } : l)),
      );
    } finally {
      setQuoteLoading(false);
    }
  }, [pendingQuote, updateLeadStatus, userId, fetchLeads]);

  if (isLoading || cardsLoading || droitsEnAttente) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <KanbanBoard
      items={kanbanItems}
      columns={columns}
      groupBy="column_key"
      renderCard={(item) => (
        <LeadCard
          lead={item.lead}
          card={item.card}
          columnKey={item.column_key}
          onClick={onLeadClick}
          commercialsMap={commercialsMap}
          onMoveToLongTerm={peut('edit', leadEstLeMien(item.lead, moi)) ? handleOpenLongTerm : undefined}
        />
      )}
      onDragEnd={handleDragEnd}
      searchPlaceholder="Rechercher un lead..."
      searchFilter={searchFilter}
      columnAmount={columnAmount}
      colonnesRepliables={[...TERMINAL_COLUMN_KEYS]}
      emptyMessage="Aucun lead"
      vide={
        leadsError || cardsError
          ? { icon: AlertTriangle, message: 'Les leads n’ont pas pu être chargés.', action: { label: 'Réessayer', icon: RefreshCw, onClick: () => { fetchLeads(); refetchCards(); } } }
          : selectedMonth || selectedCommercialId || selectedSourceId
            ? { icon: Kanban, message: 'Aucun lead pour ces filtres.', detail: 'Changez le mois, le commercial ou la source.' }
            : phraseDroits
              ? { icon: Kanban, message: 'Aucun lead à votre nom.', detail: phraseDroits, action: onNewLead ? { label: 'Nouveau lead', icon: Plus, onClick: onNewLead } : undefined }
            : { icon: Kanban, message: 'Aucun lead dans le tableau.', action: onNewLead ? { label: 'Nouveau lead', icon: Plus, onClick: onNewLead } : undefined }
      }
      headerLeft={
        <p className="text-sm text-secondary-500">
          {allLeads.length} lead{allLeads.length !== 1 ? 's' : ''} actif{allLeads.length !== 1 ? 's' : ''}
        </p>
      }
      precision={phraseDroits}
      headerRight={
        <>
          {canFilterCommercial && (
            <CommercialFilterDropdown
              value={selectedCommercialId}
              onChange={setSelectedCommercialId}
              commercials={commercials}
            />
          )}
          <SourceFilterDropdown
            value={selectedSourceId}
            onChange={setSelectedSourceId}
            sources={sources}
          />
          <MonthFilterDropdown value={selectedMonth} onChange={setSelectedMonth} />
          <button
            onClick={fetchLeads}
            className="p-2 text-secondary-500 hover:text-secondary-700 hover:bg-secondary-100 rounded-lg transition-colors"
            title="Rafraichir"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          {onNewQuote && (
            <button
              onClick={onNewQuote}
              className="inline-flex items-center gap-2 px-3 py-2 bg-white text-blue-700 border border-blue-300 rounded-lg hover:bg-blue-50 transition-colors text-sm min-h-[40px]"
              title="Saisir le client puis faire son devis"
            >
              <FileText className="h-4 w-4" />
              Nouveau devis
            </button>
          )}
          {onNewLead && (
            <button
              onClick={onNewLead}
              className="inline-flex items-center gap-2 px-3 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors text-sm min-h-[40px]"
            >
              <Plus className="h-4 w-4" />
              Nouveau lead
            </button>
          )}
        </>
      }
    >
      {/* Modale d'appel pour transition vers Contacte */}
      <CallModal
        isOpen={!!pendingContact}
        onClose={() => setPendingContact(null)}
        onConfirm={handleConfirmContact}
        loading={contactLoading}
      />

      {/* Modale devis pour transition vers Devis envoye */}
      <QuoteModal
        isOpen={!!pendingQuote}
        onClose={() => setPendingQuote(null)}
        onConfirm={handleConfirmQuote}
        loading={quoteLoading}
        defaultAmount={pendingQuote?.defaultAmount}
      />

      {fenetreGain}

      {/* Modale Projet MT-LT */}
      <MoveToLongTermModal
        isOpen={!!pendingLongTerm}
        lead={pendingLongTerm}
        onClose={() => setPendingLongTerm(null)}
        onConfirm={handleConfirmLongTerm}
        loading={isMovingToLongTerm}
      />
    </KanbanBoard>
  );
}

export default LeadKanban;
