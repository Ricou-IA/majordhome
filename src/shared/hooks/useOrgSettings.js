// src/shared/hooks/useOrgSettings.js
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { orgSettingsService } from '@services/orgSettings.service';
import { orgSettingsKeys } from './cacheKeys';
import { invoiceTemplatesFromSettings } from '@/lib/entretienInvoiceModel';
import { PIPELINE_MIN_AMOUNT_HT } from '@/lib/constants';

const NO_SETTINGS = Object.freeze({});

/**
 * Hook React Query pour les settings de l'org courante.
 * - settings : objet (vide {} si rien configuré)
 * - save(patch) : merge le patch côté DB, retourne le nouveau settings ; se résout une fois les settings relus
 *   (invalidation attendue), pour qu'un formulaire reparte de la valeur fraîche
 * - relire() : relit les settings en base (refetch attendu) et les retourne ; lève en cas d'échec
 * - isDirty est calculé localement par chaque consumer (form values vs initial)
 *
 * AuthContext utilise useState local (pas React Query) pour l'organization,
 * on appelle donc refreshUserData() après save pour que les deux copies restent alignées.
 */
export function useOrgSettings() {
  const { organization, refreshUserData } = useAuth();
  const orgId = organization?.id;
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: orgSettingsKeys.byOrg(orgId),
    queryFn: async () => {
      const { data, error } = await orgSettingsService.getSettings(orgId);
      if (error) throw error;
      return data ?? {};
    },
    enabled: !!orgId,
    staleTime: 60 * 1000,
  });

  const mutation = useMutation({
    mutationFn: async (patch) => {
      const { data, error } = await orgSettingsService.updateSettings(orgId, patch);
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: orgSettingsKeys.byOrg(orgId) });
      // AuthContext gère organization en useState local — refresh manuel
      // pour que la copie de session (repli pendant le chargement) suive
      await refreshUserData();
    },
  });

  return {
    // Pendant le chargement : les settings déjà chargés par AuthContext (même colonne), jamais {} —
    // un PDF ou une carte initialisés à ce moment sortiraient neutres. isLoading garde son sens
    // (les onglets de Réglages attendent la base avant d'initialiser leur formulaire).
    // Repli figé : un {} neuf à chaque rendu relancerait les useMemo / useEffect qui en dépendent.
    settings: query.data ?? organization?.settings ?? NO_SETTINGS,
    isLoading: query.isLoading,
    error: query.error,
    save: mutation.mutateAsync,
    isSaving: mutation.isPending,
    relire: async () => (await query.refetch({ throwOnError: true })).data ?? {},
  };
}

/**
 * Sélecteur : l'org courante a-t-elle l'intégration Pennylane activée ?
 *
 * Source : `core.organizations.settings.pennylane.enabled`, éditable dans
 * Settings → Socle → Facturation Pennylane (/settings/pennylane, 2026-09-21).
 *
 * Consommé par QuoteCandidatesModal (PR 4) et MarkWonQuoteModal (PR 5) pour
 * brancher conditionnellement les nouvelles modales du bridge Pipeline ↔ PL.
 * Si false (ou absent) : flow MDH actuel intégral, pas de bridge.
 */
export function usePennylaneEnabled() {
  const { settings } = useOrgSettings();
  return Boolean(settings?.pennylane?.enabled);
}

/**
 * Seuil pipeline (€ HT) : sous ce montant un devis Pennylane n'est PAS rattaché
 * automatiquement à une carte (rattachement manuel dans /devis) et sort du sélecteur
 * de rattachement. Réglage d'org `settings.pennylane.pipeline_min_amount_ht`
 * (Settings → Facturation Pennylane, décision Eric 2026-10-12), défaut
 * `PIPELINE_MIN_AMOUNT_HT`. Même lecture côté base : `majordhome.pl_pipeline_min_amount_ht`
 * (migration 20261012_5), consommée par le cron 15 min — une seule valeur, deux lecteurs.
 * Fonction pure (pas de hook) : appelable depuis un modèle ou un test.
 * @param {object} settings
 * @returns {number}
 */
export function pennylanePipelineMinAmountHt(settings) {
  const raw = settings?.pennylane?.pipeline_min_amount_ht;
  if (raw === null || raw === undefined || raw === '') return PIPELINE_MIN_AMOUNT_HT;
  const n = Number(String(raw).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : PIPELINE_MIN_AMOUNT_HT;
}

/**
 * Échéance des devis : Arpet repousse-t-il celle des devis restés ouverts ? Réglage d'org
 * `settings.pennylane.devis_sans_expiration` (Settings → Pennylane), éteint par défaut.
 * Vrai booléen exigé, comme dans la base (`pennylane_devis_prolonger_reserver`, migration 20270109_1) :
 * l'écran ne montre jamais « activé » sur une valeur que la base ignore.
 * @param {object} settings
 * @returns {boolean}
 */
export function pennylaneDevisSansExpiration(settings) {
  return settings?.pennylane?.devis_sans_expiration === true;
}

const PENNYLANE_INVOICE_DEFAULTS = Object.freeze({ deadlineDays: 30, mode: 'draft' });

/**
 * Réglages des factures créées depuis les cartes entretien (push MDH → PL,
 * spec 2026-09-21). Source `settings.pennylane.invoice = { deadline_days, mode,
 * ledger_accounts: { by_category: { [categoryId]: ledgerAccountId }, parts, aide },
 * templates: { by_category } }`, `mode` ∈ `draft` (brouillon à finaliser dans PL) |
 * `final` | `hub` (Arpet émet). Défauts si absent.
 *
 * Comptes comptables (Eric, 2026-09-21) : la famille d'une ligne pour les stats
 * = son compte de vente Pennylane (706xxx), paramétré PAR CATÉGORIE d'équipement
 * (Settings → Facturation Pennylane) + un compte pour les pièces, et un pour la
 * prime CEE (`aide`, devis envoyés et factures SAV, Eric 2026-12-24). Une ligne sans
 * compte part en ligne libre sur le compte par défaut de PL, avec avertissement.
 * Fonction pure (pas de hook) pour être appelable depuis un modèle ou un test.
 */
/**
 * Contextes d'usage d'un compte du plan comptable de gestion (Eric, 2026-09-21 :
 * « en colonnes Contrat / Devis, ça permet d'utiliser le même plan pour X types »).
 * Ajouter un contexte = une entrée ici + un consommateur qui appelle
 * `pennylaneChart(settings, key)`. `contrat` = contrats d'entretien (livré) ;
 * `devis` = articles du catalogue (à câbler avec les devis natifs).
 */
export const PENNYLANE_CHART_CONTEXTS = Object.freeze([
  Object.freeze({ key: 'contrat', label: 'Contrat', hint: 'Contrats d’entretien : compte par catégorie d’équipement, pièces' }),
  Object.freeze({ key: 'devis', label: 'Devis', hint: 'Articles du catalogue (devis natifs, à venir)' }),
]);

/**
 * Plan comptable de GESTION : le sous-ensemble des comptes de vente Pennylane que
 * Arpet a le droit d'utiliser, PAR CONTEXTE. Pennylane est canonique (numéro ET
 * libellé) : on coche, on ne renomme pas. Source unique de tous les sélecteurs de
 * compte. `settings.pennylane.chart = [{ number: '70601', contexts: ['contrat'] }]`
 * (entrée sans `contexts` = anciens réglages → tous les contextes).
 * Vide → les sélecteurs retombent sur toute la classe 7 de Pennylane.
 *
 * @param {object} settings
 * @param {string} [context]  clé de `PENNYLANE_CHART_CONTEXTS` ; absent = toutes entrées
 * @returns {Array<{ number: string, contexts: string[] }>}
 */
export function pennylaneChart(settings, context) {
  const chart = settings?.pennylane?.chart;
  if (!Array.isArray(chart)) return [];
  const all = PENNYLANE_CHART_CONTEXTS.map((c) => c.key);
  return chart
    .filter((c) => c && c.number)
    .map((c) => ({
      number: String(c.number),
      contexts: Array.isArray(c.contexts) ? c.contexts.filter((k) => all.includes(k)) : all,
    }))
    .filter((c) => c.contexts.length > 0 && (!context || c.contexts.includes(context)));
}

export function pennylaneInvoiceSettings(settings) {
  const inv = settings?.pennylane?.invoice || {};
  const days = Number(inv.deadline_days);
  const la = inv.ledger_accounts || {};
  return {
    deadlineDays: Number.isInteger(days) && days >= 0 ? days : PENNYLANE_INVOICE_DEFAULTS.deadlineDays,
    // 'draft' | 'final' = Pennylane crée la facture ; 'hub' = Arpet émet, numérote et
    // archive (phases 1 émission + 2 import Pennylane livrées, spec 2026-09-22).
    mode: inv.mode === 'final' || inv.mode === 'hub' ? inv.mode : PENNYLANE_INVOICE_DEFAULTS.mode,
    ledgerAccounts: {
      byCategory: la.by_category && typeof la.by_category === 'object' ? la.by_category : {},
      parts: la.parts ?? null,
      aide: la.aide ?? null,
    },
    // Gabarits par catégorie (libellé de ligne, objet, ligne offerte) — Settings → Facturation,
    // consommés par buildEntretienInvoice dans les DEUX modes (brouillon PL et hub).
    templates: invoiceTemplatesFromSettings(inv),
    // Pas de réglage de journal : l'API Pennylane ne permet pas de choisir ni de
    // déplacer le journal d'une facture (422, 2026-09-22) → journal de ventes par défaut.
  };
}
