/**
 * useIaNotice.js — « Demander à la notice » : état d'un appareil, préparation des documents, question, historique,
 * consommation de crédits.
 * ============================================================================
 * Les mutations résolvent avec `data` et REJETTENT sur refus (unwrapResult) : l'erreur porte `code` (src/lib/ia/codes.js,
 * à traduire par messageIa) et, pour `credits_epuises` / `reponse_illisible`, `data` ({ solde } / { brut }).
 * ============================================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { iaNoticeService } from '@services/iaNotice.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { iaKeys } from '@hooks/cacheKeys';
import { messageIa } from '@/lib/ia/codes';
import { moisParis } from '@/lib/ia/credits';
import { prochaineEtape, PREPARER_APPELS_MAX, ATTENTE_OCCUPE_MS } from '@/lib/ia/preparation';
import { relectureAutomatique } from '@/lib/ia/fenetrePieces';

const lire = (promesse) => async () => {
  const { data, error } = await promesse();
  if (error) throw error;
  return data;
};

const attendre = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** État de l'appareil : solde, estimation, réserve, documents et leur statut, `peutDemander` / `raison`. */
export function useEtatNotice(equipmentId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: iaKeys.etat(orgId, equipmentId),
    queryFn: lire(() => iaNoticeService.etat(orgId, equipmentId)),
    enabled: !!orgId && !!equipmentId,
    // Préparation automatique des documents en cours : l'état est relu seul jusqu'à ce qu'ils soient prêts.
    refetchInterval: (query) => relectureAutomatique(query.state.data),
  });
  return { etat: data || null, isLoading, error, refetch };
}

/**
 * `{ preparer, enCours, progression, erreur }` — prépare les documents pas encore prêts, UN appel `preparer` à la fois,
 * document après document. Au plus PREPARER_APPELS_MAX appels par lancement ; `occupe` / sans progrès : attente de 5 s
 * puis nouvel essai (compté) ; arrêt immédiat sur tout code d'erreur (exposé dans `erreur`) ou au démontage.
 * `erreur` = `{ code, message }` ou null. Un document en `echec` est passé : l'écran le lit dans l'état rafraîchi.
 */
export function usePreparerNotice(equipmentId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  const [enCours, setEnCours] = useState(false);
  const [progression, setProgression] = useState(null);
  const [erreur, setErreur] = useState(null);
  const actif = useRef(true);
  const jeton = useRef(0); // change à chaque appareil : une boucle d'un autre appareil s'arrête
  const enVol = useRef(false);

  useEffect(() => {
    actif.current = true;
    return () => { actif.current = false; };
  }, []);

  useEffect(() => {
    jeton.current += 1;
    enVol.current = false;
    setEnCours(false);
    setProgression(null);
    setErreur(null);
  }, [equipmentId]);

  const preparer = useCallback(async () => {
    if (!orgId || !equipmentId || enVol.current) return;
    const monJeton = jeton.current;
    const vivant = () => actif.current && jeton.current === monJeton;
    enVol.current = true;
    setEnCours(true);
    setErreur(null);
    setProgression(null);
    let limite = false;
    try {
      const etat = await unwrapResult(iaNoticeService.etat(orgId, equipmentId));
      const aPreparer = (etat?.documents || []).filter((d) => d.statut !== 'pret' && d.statut !== 'echec');
      let appels = 0;
      for (const doc of aPreparer) {
        let pagesAvant = null;
        while (vivant() && !limite) {
          if (appels >= PREPARER_APPELS_MAX) { limite = true; break; }
          appels += 1;
          const res = await unwrapResult(iaNoticeService.preparer(orgId, equipmentId, doc.id));
          if (!vivant()) break;
          const etape = prochaineEtape(res, pagesAvant, PREPARER_APPELS_MAX - appels);
          pagesAvant = typeof res?.pages_faites === 'number' ? res.pages_faites : pagesAvant;
          setProgression({ document: doc.titre, pagesFaites: res?.pages_faites ?? null, nbPages: res?.nb_pages ?? null });
          if (etape === 'suivant') break;
          if (etape === 'limite') { limite = true; break; }
          if (etape === 'attendre') await attendre(ATTENTE_OCCUPE_MS);
        }
        if (!vivant() || limite) break;
      }
      if (limite && vivant()) setErreur({ code: 'preparation_limite', message: messageIa('preparation_limite') });
    } catch (e) {
      if (vivant()) setErreur({ code: e?.code || null, message: e?.message || '' });
    } finally {
      if (jeton.current === monJeton) {
        enVol.current = false;
        if (actif.current) setEnCours(false);
      }
      queryClient.invalidateQueries({ queryKey: iaKeys.etat(orgId, equipmentId) });
    }
  }, [orgId, equipmentId, queryClient]);

  return { preparer, enCours, progression, erreur };
}

/** `{ demander, isAsking }` — pose la question ; le solde a changé : état et historique sont rafraîchis. */
export function useDemanderNotice(equipmentId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ interventionId = null, demande }) =>
      unwrapResult(iaNoticeService.demander(orgId, { equipmentId, interventionId, demande })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: iaKeys.etat(orgId, equipmentId) });
      queryClient.invalidateQueries({ queryKey: iaKeys.historique(orgId, equipmentId) });
      queryClient.invalidateQueries({ queryKey: iaKeys.solde(orgId) });
    },
  });
  return { demander: mutation.mutateAsync, isAsking: mutation.isPending };
}

/** `{ questions, isLoading, error }` — les 20 dernières questions de l'appareil. */
export function useHistoriqueNotice(equipmentId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: iaKeys.historique(orgId, equipmentId),
    queryFn: lire(() => iaNoticeService.historique(orgId, equipmentId)),
    enabled: !!orgId && !!equipmentId,
  });
  return { questions: data || [], isLoading, error };
}

/**
 * `{ solde, isLoading, error }` — solde du mois `{ palier, dotation, solde }` lu par l'edge (`public.ia_solde`, seule
 * définition : réservations en cours déduites), org_admin. Inconnu (chargement, échec) : `solde` null.
 */
export function useSoldeIa() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: iaKeys.solde(orgId),
    queryFn: lire(() => iaNoticeService.solde(orgId)),
    enabled: !!orgId,
  });
  return { solde: data || null, isLoading, error };
}

/** `{ usages, isLoading, error }` — journal des usages IA du mois (Paris) de `date` (défaut : maintenant), org_admin. */
export function useConsommationIa(date) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { debut, fin } = moisParis(date || new Date());
  const { data, isLoading, error } = useQuery({
    queryKey: iaKeys.consommation(orgId, debut),
    queryFn: lire(() => iaNoticeService.consommation(orgId, { debut, fin })),
    enabled: !!orgId,
  });
  return { usages: data || [], isLoading, error };
}
