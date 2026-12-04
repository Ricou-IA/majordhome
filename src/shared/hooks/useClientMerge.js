/**
 * useClientMerge.js - Majord'home Artisan
 * ============================================================================
 * Fusion de deux fiches client : aperçu, fusion, fiches absorbées, doublons probables.
 * Contrat des mutations : `fusionner` résout avec le retour de la base et REJETTE sur refus
 * (`unwrapResult`) ; côté appelant try/catch + toast.
 * ============================================================================
 */

import { useCallback } from 'react';
import { useQuery, useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { clientMergeService } from '@services/clientMerge.service';
import { clientsService } from '@services/clients.service';
import { pennylaneService } from '@services/pennylane.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import {
  clientKeys,
  contractKeys,
  interventionKeys,
  appointmentKeys,
  leadKeys,
  chantierKeys,
  kanbanCardKeys,
  pennylaneKeys,
} from '@hooks/cacheKeys';
import { changedPushableColumns } from '../../../supabase/functions/_shared/pennylaneIdentity.js';

/** Une fusion qui laisse un client Pennylane rattaché à la fiche qui reste. */
const PENNYLANE_A_ALIGNER = ['garde', 'repris', 'meme_client'];

const lireApercu = (survivorId, absorbedId) => () =>
  unwrapResult(clientMergeService.preview(survivorId, absorbedId));

/**
 * Aperçu d'une fusion (relu à chaque ouverture : la fiche a pu changer).
 * @param {string | null | undefined} survivorId
 * @param {string | null | undefined} absorbedId
 */
export function useClientMergePreview(survivorId, absorbedId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: clientKeys.mergePreview(orgId, survivorId, absorbedId),
    queryFn: lireApercu(survivorId, absorbedId),
    enabled: !!orgId && !!survivorId && !!absorbedId && survivorId !== absorbedId,
    staleTime: 0,
    retry: false,
  });
  return { apercu: data, isLoading, error: error || null };
}

/**
 * Aperçus de plusieurs fusions vers la même fiche (résumé de chaque doublon probable).
 * @param {string | null | undefined} survivorId
 * @param {string[]} absorbedIds
 * @returns {Map<string, { apercu: object | undefined, isLoading: boolean, error: Error | null }>}
 */
export function useClientMergePreviews(survivorId, absorbedIds) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const ids = absorbedIds ?? [];
  const results = useQueries({
    queries: ids.map((absorbedId) => ({
      queryKey: clientKeys.mergePreview(orgId, survivorId, absorbedId),
      queryFn: lireApercu(survivorId, absorbedId),
      enabled: !!orgId && !!survivorId && !!absorbedId && survivorId !== absorbedId,
      staleTime: 0,
      retry: false,
    })),
  });
  const map = new Map();
  ids.forEach((id, i) => {
    const r = results[i];
    map.set(id, { apercu: r?.data, isLoading: !!r?.isLoading, error: r?.error || null });
  });
  return map;
}

/**
 * Fusion : invalide tout ce que la fiche porte, puis aligne Pennylane sur l'identité héritée.
 * Un échec d'envoi à Pennylane ne rejette jamais la fusion.
 */
export function useClientMerge() {
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { settings } = useOrgSettings();
  const pennylaneEnabled = settings?.pennylane?.enabled === true;

  const mutation = useMutation({
    onMutate: () => ({ editedAt: new Date().toISOString() }),
    mutationFn: ({ survivorId, absorbedId }) => unwrapResult(clientMergeService.merge(survivorId, absorbedId)),
    onSuccess: (resultat, { survivorId, apercu }, context) => {
      [
        clientKeys.all(orgId),
        contractKeys.all(orgId),
        interventionKeys.all(orgId),
        appointmentKeys.all(orgId),
        leadKeys.all(orgId),
        chantierKeys.all(orgId),
        kanbanCardKeys.all(orgId),
        pennylaneKeys.all(orgId),
      ].forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));

      if (!pennylaneEnabled || !PENNYLANE_A_ALIGNER.includes(resultat?.pennylane) || !apercu?.survivor) return;
      const apres = { ...apercu.survivor, ...(apercu.calcul?.patch ?? {}) };
      const colonnes = changedPushableColumns(apercu.survivor, apres);
      if (colonnes.length === 0) return;
      pennylaneService
        .pushClientIdentity(orgId, survivorId, colonnes, context?.editedAt ?? new Date().toISOString())
        .then(({ error }) => {
          if (error) toast.warning('Fusion faite, Pennylane non mis à jour', { description: error.message });
        })
        .catch(() => toast.warning('Fusion faite, Pennylane non mis à jour'));
    },
  });

  const fusionner = useCallback(
    (survivorId, absorbedId, apercu) => mutation.mutateAsync({ survivorId, absorbedId, apercu }),
    [mutation],
  );

  return { fusionner, isMerging: mutation.isPending };
}

/**
 * Fiches absorbées par une fiche. Liste inconnue (chargement, erreur) : `fiches` vaut undefined.
 * @param {string | null | undefined} clientId
 */
export function useFichesAbsorbees(clientId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: clientKeys.absorbees(orgId, clientId),
    queryFn: () => unwrapResult(clientMergeService.absorbees(orgId, clientId)),
    enabled: !!orgId && !!clientId,
    staleTime: 30_000,
  });
  return { fiches: data, isLoading, error: error || null };
}

/**
 * Marqueur de fusion d'une fiche archivée (une fiche fusionnée est toujours archivée).
 * @param {object | null | undefined} client fiche ouverte
 * @returns {{ fusion: { mergedInto: string, mergedAt: string, survivant: object | null } | null | undefined, isLoading: boolean }}
 */
export function useEtatFusion(client) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading } = useQuery({
    queryKey: [...clientKeys.detail(orgId, client?.id), 'fusion'],
    queryFn: () => unwrapResult(clientMergeService.etatFusion(orgId, client.id)),
    enabled: !!orgId && !!client?.id && client.is_archived === true,
    staleTime: 30_000,
  });
  return { fusion: data, isLoading };
}

/**
 * Doublons probables d'une fiche (téléphones, e-mail, nom), sans attente de saisie.
 * Une lecture en échec est rendue comme telle : jamais une liste vide à la place.
 * @param {object | null | undefined} client fiche ouverte
 */
export function useCandidatsFusion(client) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: clientKeys.duplicates(orgId, ['fusion', client?.id]),
    queryFn: async () => {
      const lignes = await unwrapResult(
        clientsService.findPotentialDuplicates({
          orgId,
          phone: client.phone,
          phoneSecondary: client.phone_secondary,
          email: client.email,
          firstName: client.first_name,
          lastName: client.last_name,
          postalCode: client.postal_code,
        }),
      );
      return (lignes || []).filter((c) => c.id !== client.id);
    },
    enabled: !!orgId && !!client?.id,
    staleTime: 0,
  });
  return { candidats: data, isLoading, error: error || null };
}
