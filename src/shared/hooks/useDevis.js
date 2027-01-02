/**
 * useDevis.js - Arpet
 * ============================================================================
 * Hooks React Query pour la gestion des devis (quotes).
 *
 * Contrat unique des mutations : `mutateAsync` résout avec la donnée et REJETTE
 * sur refus (unwrapResult) — l'appelant fait try/catch + toast, jamais de
 * lecture de { error }.
 * ============================================================================
 */

import { useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { devisService, hasUnpricedLines, UNPRICED_LINES_MESSAGE } from '@services/devis.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { pennylaneService } from '@services/pennylane.service';
import { leadsService } from '@services/leads.service';
import { clientsService } from '@services/clients.service';
import { poserCompteAide } from '@/lib/pennylaneQuotePayload.js';
import { estLigneAide } from '@/lib/devisAides.js';
import { devisKeys, leadKeys, kanbanCardKeys, clientKeys, chantierKeys, pennylaneKeys } from '@hooks/cacheKeys';
import { useAuth } from '@contexts/AuthContext';
import { useDroits } from '@hooks/useDroits';
import { devisEstLeMien, filtrerParPortee } from '@/lib/perimetre';
import { aujourdhuiIso } from '@/lib/datesFr';

// Re-export for backward compatibility
export { devisKeys } from '@hooks/cacheKeys';

// ============================================================================
// LECTURE
// ============================================================================

/**
 * Garde d'une liste ce que « Devis : voir » laisse voir (tous, les siens, aucun). `undefined` (liste
 * pas encore connue) reste `undefined`, et tant que les droits ne sont pas lus la liste n'est pas connue.
 */
function useDevisVisibles(rows) {
  const { voir, moi, enAttente } = useDroits('devis');
  const visibles = useMemo(
    () => (rows && !enAttente ? filtrerParPortee(rows, voir, (d) => devisEstLeMien(d, moi)) : undefined),
    [rows, voir, moi, enAttente],
  );
  return { visibles, enAttente };
}

/**
 * Tous les devis de l'organisation (page Devis). `devis` reste `undefined` tant que la
 * liste n'est pas connue (chargement ou échec) : l'écran ne dit jamais « aucun devis » à tort.
 */
export function useDevisListe({ enabled = true } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: devisKeys.list(orgId, 'tous'),
    queryFn: async () => {
      const { data: rows, error: err } = await devisService.getAllQuotes(orgId);
      if (err) throw err;
      return rows;
    },
    enabled: !!orgId && enabled,
    staleTime: 30_000,
  });
  const { visibles, enAttente } = useDevisVisibles(data);
  return { devis: visibles, isLoading: isLoading || enAttente, error, refetch };
}

/**
 * Devis liés à un lead
 */
export function useDevisByLead(leadId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: quotes,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: devisKeys.byLead(orgId, leadId),
    queryFn: async () => {
      const { data, error } = await devisService.getQuotesByLead(leadId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!leadId,
    staleTime: 30_000,
  });

  const { visibles, enAttente } = useDevisVisibles(quotes);
  return { quotes: visibles || [], isLoading: isLoading || enAttente, error, refetch };
}

/**
 * Devis liés à un client
 */
export function useDevisByClient(clientId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: quotes,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: devisKeys.byClient(orgId, clientId),
    queryFn: async () => {
      const { data, error } = await devisService.getQuotesByClient(clientId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!clientId,
    staleTime: 30_000,
  });

  const { visibles, enAttente } = useDevisVisibles(quotes);
  return { quotes: visibles || [], isLoading: isLoading || enAttente, error, refetch };
}

/**
 * Devis fléchés vers une carte SAV (quotes.intervention_id)
 */
export function useDevisByIntervention(interventionId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: quotes,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: devisKeys.byIntervention(orgId, interventionId),
    queryFn: async () => {
      const { data, error } = await devisService.getQuotesByIntervention(interventionId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!interventionId,
    staleTime: 30_000,
  });

  const { visibles, enAttente } = useDevisVisibles(quotes);
  return { quotes: visibles || [], isLoading: isLoading || enAttente, error, refetch };
}

/**
 * Détail d'un devis (header)
 */
export function useDevisDetail(quoteId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: quote,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: devisKeys.detail(orgId, quoteId),
    queryFn: async () => {
      const { data, error } = await devisService.getQuoteById(quoteId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!quoteId,
    staleTime: 30_000,
  });

  return { quote, isLoading, error, refetch };
}

/**
 * Lignes d'un devis
 */
export function useDevisLines(quoteId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: lines,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: devisKeys.lines(orgId, quoteId),
    queryFn: async () => {
      const { data, error } = await devisService.getQuoteLines(quoteId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!quoteId,
    staleTime: 30_000,
  });

  return { lines: lines || [], isLoading, error, refetch };
}

// ============================================================================
// MUTATIONS
// ============================================================================

/**
 * Mutations CRUD devis + transitions statut
 */
export function useDevisMutations(leadId) {
  const queryClient = useQueryClient();
  const { organization, user } = useAuth();
  const orgId = organization?.id;

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: devisKeys.all(orgId) });
    if (leadId) {
      queryClient.invalidateQueries({ queryKey: devisKeys.byLead(orgId, leadId) });
      queryClient.invalidateQueries({ queryKey: leadKeys.detail(orgId, leadId) });
    }
  };

  // Créer un devis
  const createMutation = useMutation({
    mutationFn: (data) => unwrapResult(devisService.createQuote(data)),
    onSuccess: invalidateAll,
  });

  // Mettre à jour un devis
  const updateMutation = useMutation({
    mutationFn: ({ quoteId, updates }) => unwrapResult(devisService.updateQuote(quoteId, updates)),
    onSuccess: (_, { quoteId }) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quoteId) });
      invalidateAll();
    },
  });

  // Mettre à jour les lignes
  const upsertLinesMutation = useMutation({
    mutationFn: ({ quoteId, lines, globalDiscountPercent }) =>
      unwrapResult(devisService.upsertQuoteLines(quoteId, lines, globalDiscountPercent)),
    onSuccess: (_, { quoteId }) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.lines(orgId, quoteId) });
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quoteId) });
      invalidateAll();
    },
  });

  // Supprimer un devis
  const deleteMutation = useMutation({
    mutationFn: (quoteId) => unwrapResult(devisService.deleteQuote(quoteId)),
    onSuccess: invalidateAll,
  });

  // Envoyer
  const sendMutation = useMutation({
    mutationFn: (quoteId) => unwrapResult(devisService.sendQuote(quoteId)),
    onSuccess: (_, quoteId) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quoteId) });
      invalidateAll();
    },
  });

  // Accepter
  const acceptMutation = useMutation({
    mutationFn: (quoteId) => unwrapResult(devisService.acceptQuote(quoteId)),
    onSuccess: (_, quoteId) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quoteId) });
      // un devis accepté compte sur le chantier du lead
      queryClient.invalidateQueries({ queryKey: chantierKeys.all(orgId) });
      invalidateAll();
    },
  });

  // Refuser
  const refuseMutation = useMutation({
    mutationFn: (quoteId) => unwrapResult(devisService.refuseQuote(quoteId)),
    onSuccess: (_, quoteId) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quoteId) });
      queryClient.invalidateQueries({ queryKey: chantierKeys.all(orgId) });
      invalidateAll();
    },
  });

  // Dupliquer
  const duplicateMutation = useMutation({
    mutationFn: ({ quoteId, orgId }) => unwrapResult(devisService.duplicateQuote(quoteId, orgId)),
    onSuccess: invalidateAll,
  });

  // Envoyer dans Pennylane : push du devis (brouillon PL) → rattachement au lead
  // (carte pipeline « Devis envoyé ») → devis MDH passé « envoyé ».
  // Chaque étape rejette sur refus : le devis MDH reste « brouillon » tant que
  // les trois n'ont pas réussi. Un push réussi suivi d'un attach en échec se
  // rejoue sans doublon : pushQuote relit le mapping pennylane_sync et fait un
  // PUT sur le devis PL existant au lieu d'un second POST.
  // Client du devis avant l'envoi Pennylane (qui a besoin d'un customer). Devis d'un lead sans
  // fiche client : la fiche est créée depuis le lead, comme le fait déjà le rattachement d'un
  // devis PL (ensureClientForLeadFromPennylane), et le devis reprend le client_id. Un lead
  // rattaché à un client après la création du devis est relu plutôt que converti une seconde
  // fois. Résout avec { client, clientCree } ; l'appelant vérifie ensuite que la fiche est assez
  // complète pour Pennylane (champsClientManquantsPourPennylane) et la fait compléter si besoin.
  const ensureClientMutation = useMutation({
    mutationFn: async ({ quote, client }) => {
      if (client) return { client, clientCree: false };
      if (!quote.lead_id) throw new Error('Le devis doit être lié à un client pour partir dans Pennylane');
      const conv = await unwrapResult(leadsService.convertLeadToClient(quote.lead_id, orgId, user?.id));
      let clientFinal = null;
      let clientCree = false;
      if (conv?.client) { clientFinal = conv.client; clientCree = true; }
      else if (conv?.lead?.client_id) clientFinal = await unwrapResult(clientsService.getClientById(conv.lead.client_id));
      if (!clientFinal) throw new Error('Impossible de créer la fiche client depuis le lead');
      await unwrapResult(devisService.updateQuote(quote.id, { clientId: clientFinal.id }));
      return { client: clientFinal, clientCree };
    },
    onSuccess: (res, { quote }) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quote.id) });
      if (res?.clientCree) {
        queryClient.invalidateQueries({ queryKey: clientKeys.all(orgId) });
        if (quote.lead_id) queryClient.invalidateQueries({ queryKey: leadKeys.all(orgId) });
      }
    },
  });

  const pushMutation = useMutation({
    mutationFn: async ({ quote, lines, client, compteAide = null }) => {
      if (!client) throw new Error('Le devis doit être lié à un client pour partir dans Pennylane');
      if (hasUnpricedLines(lines)) throw new Error(UNPRICED_LINES_MESSAGE);
      // Prime CEE : son compte de vente (réglage de l'entreprise) se cherche dans les comptes Pennylane, même cache que
      // `useLedgerAccounts`. Liste illisible = envoi refusé avant toute écriture, plutôt qu'une prime mal classée.
      const catalog = compteAide && lines.some(estLigneAide) ? await queryClient.fetchQuery({
        queryKey: pennylaneKeys.ledgerAccounts(orgId),
        queryFn: () => unwrapResult(pennylaneService.getLedgerAccounts()),
        staleTime: 24 * 60 * 60_000,
      }) : [];
      const { lignes, introuvable: compteAideIntrouvable } = poserCompteAide(lines, { numero: compteAide, catalog });
      const pushed = { ...await unwrapResult(pennylaneService.pushQuote(quote, lignes, client, orgId)), compteAideIntrouvable };
      if (!pushed.pennylane_id) throw new Error('Pennylane n\'a pas renvoyé d\'identifiant de devis');

      // Renvoi d'un devis déjà envoyé et rattaché : le devis Pennylane est modifié en place (même numéro) ; le
      // rattachement au lead existe déjà et le montant se resynchronise depuis Pennylane (miroir, PL fait foi).
      if (pushed.renvoi && quote.status === 'envoye') return { ...pushed, attached: 0 };

      let attached = 0;
      if (quote.lead_id) {
        const res = await unwrapResult(pennylaneService.attachQuotesAndSendLead(orgId, quote.lead_id, [{
          quote_pl_id: pushed.pennylane_id,
          // Sans lui, le cron de synchro d'identité Pennylane → lead saute ce devis
          customer_id: pushed.pennylane_customer_id,
          amount_ht: Number(quote.total_ht) || null,
          label: pushed.pennylane_number || quote.quote_number,
          date: aujourdhuiIso(),
          status: 'draft',
          pdf_url: pushed.url || null,
        }]));
        attached = res?.attached ?? 0;
        // Rattachement refusé en silence (0 ligne) : le devis MDH reste brouillon, un nouvel
        // essai rejoue le PUT sur le même devis PL puis le rattachement.
        if (!attached || !res?.results?.length) throw new Error('Devis créé dans Pennylane mais non rattaché au lead — réessayez');
      }

      await unwrapResult(devisService.markPushedToPennylane(quote.id, orgId, {
        pennylaneQuoteId: pushed.pennylane_id,
        pennylaneNumber: pushed.pennylane_number,
      }));
      return { ...pushed, attached };
    },
    onSuccess: (_, { quote }) => {
      queryClient.invalidateQueries({ queryKey: devisKeys.detail(orgId, quote.id) });
      if (quote.lead_id) queryClient.invalidateQueries({ queryKey: leadKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: kanbanCardKeys.all(orgId) });
      invalidateAll();
    },
  });

  return {
    ensureQuoteClient: ensureClientMutation.mutateAsync,
    pushToPennylane: pushMutation.mutateAsync,
    isPushing: pushMutation.isPending || ensureClientMutation.isPending,
    createQuote: createMutation.mutateAsync,
    updateQuote: useCallback((quoteId, updates) => updateMutation.mutateAsync({ quoteId, updates }), [updateMutation]),
    upsertLines: useCallback((quoteId, lines, globalDiscountPercent) => upsertLinesMutation.mutateAsync({ quoteId, lines, globalDiscountPercent }), [upsertLinesMutation]),
    deleteQuote: deleteMutation.mutateAsync,
    sendQuote: sendMutation.mutateAsync,
    acceptQuote: acceptMutation.mutateAsync,
    refuseQuote: refuseMutation.mutateAsync,
    duplicateQuote: useCallback((quoteId, orgId) => duplicateMutation.mutateAsync({ quoteId, orgId }), [duplicateMutation]),
    isCreating: createMutation.isPending,
    isUpdating: updateMutation.isPending,
    isSending: sendMutation.isPending,
    isDeleting: deleteMutation.isPending,
  };
}
