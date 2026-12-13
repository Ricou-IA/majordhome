// supabase/functions/gocardless-webhook/traiter.ts
// ============================================================================
// traiterLot(deps, org, events) : applique, dans l'ordre, les événements d'un lot GoCardless DÉJÀ authentifié
// (signature vérifiée par requete.ts). Toutes les dépendances sont injectées (tests sans réseau ni base).
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 6, § 8)
//
// Pour chaque événement : effet = effetEvenement(e) → gocardless_apply_event(org, e, effet) (dédoublonné en base),
// puis, selon l'effet CONSIGNÉ (rendu aussi au rejeu) :
//   finaliser        → mensualisation de l'organisation par gc_billing_request_id, finaliser() ;
//   rattacher        → mensualisation de l'organisation par gc_instalment_schedule_id, paiements rattachés ;
//   paiement_inconnu → lirePaiement ; s'il appartient à un échéancier d'une mensualisation de l'organisation,
//                      paiements rattachés puis événement rejoué sous l'identifiant `<id>:rejeu` ;
//   autre            → rien (déjà appliqué en base ; au rejeu : sauté).
// Les deux effets externes sont idempotents : refaits au rejeu, pour qu'un échec de l'edge après le commit de la RPC
// ne perde rien quand GoCardless représente le lot.
// Échec (RPC en erreur, GoCardless indisponible, délai épuisé) ⇒ { echec: true } ⇒ 500, GoCardless représente le lot.
// Les appels GoCardless du lot sont bornés à `budgetMs` (8 s) au total : au-delà, ils échouent aussitôt.
// Journal : identifiants et codes seulement (jamais le corps, la signature, un secret ni un jeton).
// ============================================================================

import { effetEvenement } from "../_shared/mensualisation.js";
import type { GcClient, ResultatFinaliser } from "../_shared/mensualisationFinaliser.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

/** Réponse d'un appel à la base (forme de supabase-js) : `error` non nul ⇒ échec. */
export type Rep<T> = { data: T | null; error: { code?: string; message?: string } | null };

export type ChampGc = "gc_billing_request_id" | "gc_instalment_schedule_id";
export interface EcheanceLue { rang: number; date_prevue: string; montant_centimes: number; gc_payment_id: string | null }
export interface PaiementLu { id: string; charge_date: string; amount: number }
export interface Paire { rang: number; payment_id: string }

export interface DepsLot {
  /** RPC gocardless_apply_event(p_org_id, p_event, p_effet). */
  appliquer(org: string, event: Json, effet: Json): Promise<Rep<Json>>;
  /** RPC mensualisation_rattacher_paiements(p_id, p_paires). */
  rattacher(mensualisationId: string, paires: Paire[]): Promise<Rep<Json>>;
  /** Mensualisation de l'organisation `org` (et d'elle seule) portant cet identifiant GoCardless. */
  trouverMensualisation(org: string, champ: ChampGc, valeur: string): Promise<Rep<{ id: string; etat: string }>>;
  /** Échéances de la mensualisation, dans l'organisation `org`. */
  lireEcheances(org: string, mensualisationId: string): Promise<Rep<EcheanceLue[]>>;
  /** finaliser() du module partagé, avec le client GoCardless (borné) du lot. */
  finaliser(mensualisationId: string, gc: GcClient): Promise<ResultatFinaliser>;
  /** Client GoCardless de l'organisation (coffre) ; null s'il n'est pas configuré. Lu une fois, à la demande. */
  gocardless(): Promise<GcClient | null>;
  /** Horloge en millisecondes (tests). */
  maintenant?: () => number;
  /** Délai total des appels GoCardless du lot (défaut 8 s). */
  budgetMs?: number;
}

export interface ResultatLot { echec: boolean; traites: number; ignores: number }

export const BUDGET_GOCARDLESS_MS = 8_000;
const ETATS_A_FINALISER = ["en_attente_mandat", "active", "en_defaut"];

const journal = (quoi: string, ...ids: unknown[]) => console.error(`[gocardless-webhook] ${quoi}`, ...ids.map((x) => String(x ?? "")));
const codeDe = (error: Rep<unknown>["error"]) => error?.code ?? "erreur";
const texte = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

// ── Délai du lot ──────────────────────────────────────────────────────────

const DELAI_EPUISE = { ok: false as const, status: 0, code: "delai_lot", message: "Délai GoCardless du lot épuisé" };

/** Promesse bornée au temps restant ; le minuteur est toujours libéré. */
function course<T>(p: Promise<T>, resteMs: number): Promise<T | typeof DELAI_EPUISE> {
  if (resteMs <= 0) return Promise.resolve(DELAI_EPUISE);
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<typeof DELAI_EPUISE>((r) => (minuteur = setTimeout(() => r(DELAI_EPUISE), resteMs)));
  return Promise.race([p, delai]).finally(() => clearTimeout(minuteur));
}

/** Même client, chaque méthode bornée au temps restant du lot (un échec typé, jamais une exception). */
function borner(gc: GcClient, reste: () => number): GcClient {
  const sortie: Record<string, unknown> = {};
  for (const [nom, f] of Object.entries(gc as Record<string, unknown>)) {
    sortie[nom] = typeof f === "function" ? (...a: unknown[]) => course(Promise.resolve(f.apply(gc, a)), reste()) : f;
  }
  return sortie as GcClient;
}

// ── Appariement des paiements aux échéances (pur) ─────────────────────────

/**
 * Paiements GoCardless d'un échéancier → échéances. Jamais un montant différent ; une échéance déjà rattachée et un
 * paiement déjà rattaché sont laissés. 1) date de prélèvement = date prévue, montant égal, sans autre candidat ;
 * 2) le reste par rang : paiements triés par date (dates toutes distinctes), échéances par rang, même nombre,
 * montants égaux deux à deux. Sinon le reste est `ambigus` (rien n'est rattaché pour eux).
 */
export function apparier(echeances: EcheanceLue[], paiements: PaiementLu[]): { paires: Paire[]; ambigus: string[] } {
  const dejaRattaches = new Set(echeances.map((e) => e.gc_payment_id).filter(Boolean));
  let restP = paiements.filter((p) => !dejaRattaches.has(p.id));
  let restE = echeances.filter((e) => !e.gc_payment_id).sort((a, b) => a.rang - b.rang);
  const paires: Paire[] = [];

  const exacts = restP.flatMap((p) => {
    const memes = (q: PaiementLu) => q.charge_date === p.charge_date && q.amount === p.amount;
    const candidats = restE.filter((e) => e.date_prevue === p.charge_date && e.montant_centimes === p.amount);
    return candidats.length === 1 && restP.filter(memes).length === 1 ? [{ rang: candidats[0].rang, payment_id: p.id }] : [];
  });
  paires.push(...exacts);
  const pris = new Set(exacts.map((x) => x.payment_id));
  const rangsPris = new Set(exacts.map((x) => x.rang));
  restP = restP.filter((p) => !pris.has(p.id)).sort((a, b) => a.charge_date.localeCompare(b.charge_date));
  restE = restE.filter((e) => !rangsPris.has(e.rang));
  if (restP.length === 0) return { paires: paires.sort((a, b) => a.rang - b.rang), ambigus: [] };

  const datesDistinctes = new Set(restP.map((p) => p.charge_date)).size === restP.length;
  const parRang = datesDistinctes && restP.length === restE.length &&
    restP.every((p, i) => p.amount === restE[i].montant_centimes);
  if (parRang) {
    restP.forEach((p, i) => paires.push({ rang: restE[i].rang, payment_id: p.id }));
    return { paires: paires.sort((a, b) => a.rang - b.rang), ambigus: [] };
  }
  return { paires: paires.sort((a, b) => a.rang - b.rang), ambigus: restP.map((p) => p.id) };
}

// ── Lot ───────────────────────────────────────────────────────────────────

type Issue = "traite" | "ignore" | "echec";

export async function traiterLot(deps: DepsLot, org: string, events: Json[]): Promise<ResultatLot> {
  const maintenant = deps.maintenant ?? (() => Date.now());
  const fin = maintenant() + (deps.budgetMs ?? BUDGET_GOCARDLESS_MS);
  const reste = () => fin - maintenant();
  let ignoresEnPlus = 0;

  let client: GcClient | null | undefined;
  const gocardless = async (): Promise<GcClient | null> => {
    if (client === undefined) {
      const brut = await deps.gocardless();
      client = brut ? borner(brut, reste) : null;
      if (!client) journal("client GoCardless non configuré", org);
    }
    return client;
  };

  /**
   * Rattache les paiements de l'échéancier `scheduleId` aux échéances de la mensualisation. Rend les paiements
   * effectivement rattachés (nouveaux ou déjà posés), ou null en cas d'échec.
   */
  async function rattacherEcheancier(mensualisationId: string, scheduleId: string): Promise<Set<string> | null> {
    const gc = await gocardless();
    if (!gc) return null;
    const ech = await gc.lireEcheancier(scheduleId);
    if (!ech.ok) {
      journal("lireEcheancier", scheduleId, ech.code);
      return null;
    }
    const lus = await Promise.all(ech.data.paymentIds.map(async (id) => ({ id, r: await gc.lirePaiement(id) })));
    const paiements: PaiementLu[] = [];
    for (const { id, r } of lus) {
      if (!r.ok) {
        journal("lirePaiement", id, r.code);
        return null;
      }
      if (r.data.instalmentScheduleId !== scheduleId) {
        journal("paiement hors de l'échéancier", id, scheduleId);
        ignoresEnPlus += 1;
        continue;
      }
      paiements.push({ id, charge_date: r.data.charge_date, amount: r.data.amount });
    }
    const echeances = await deps.lireEcheances(org, mensualisationId);
    if (echeances.error || !Array.isArray(echeances.data)) {
      journal("échéances illisibles", mensualisationId, codeDe(echeances.error));
      return null;
    }
    const { paires, ambigus } = apparier(echeances.data, paiements);
    if (ambigus.length) {
      journal("appariement ambigu, non rattachés", mensualisationId, ambigus.join(","));
      ignoresEnPlus += ambigus.length;
    }
    const rattaches = new Set(echeances.data.map((e) => e.gc_payment_id).filter((x): x is string => !!x));
    if (paires.length === 0) return rattaches;
    const r = await deps.rattacher(mensualisationId, paires);
    if (r.error || r.data?.ok !== true) {
      journal("mensualisation_rattacher_paiements", mensualisationId, r.error ? codeDe(r.error) : r.data?.code);
      return null;
    }
    const conflits = new Set<number>(Array.isArray(r.data.conflits) ? r.data.conflits.map(Number) : []);
    if (conflits.size) {
      journal("rattachement en conflit, rangs", mensualisationId, [...conflits].join(","));
      ignoresEnPlus += conflits.size;
    }
    for (const p of paires) if (!conflits.has(p.rang)) rattaches.add(p.payment_id);
    return rattaches;
  }

  async function trouver(champ: ChampGc, valeur: string): Promise<{ id: string; etat: string } | null | "echec"> {
    const r = await deps.trouverMensualisation(org, champ, valeur);
    if (r.error) {
      journal("mensualisation illisible", champ, valeur, codeDe(r.error));
      return "echec";
    }
    return r.data ?? null;
  }

  async function effetFinaliser(e: Json): Promise<Issue> {
    const demande = texte(e.links?.billing_request);
    if (!demande) return "ignore";
    const m = await trouver("gc_billing_request_id", demande);
    if (m === "echec") return "echec";
    if (!m) {
      journal("demande de mandat sans mensualisation dans l'organisation", e.id, demande);
      return "ignore";
    }
    if (!ETATS_A_FINALISER.includes(m.etat) && m.etat !== "terminee") return "ignore";
    const gc = await gocardless();
    if (!gc) return "echec";
    const r = await deps.finaliser(m.id, gc);
    if (r.ok || r.code === "mandat_incomplet") return "traite";
    journal("finaliser", m.id, r.code);
    return "echec";
  }

  async function effetRattacher(e: Json): Promise<Issue> {
    const schedule = texte(e.links?.instalment_schedule);
    if (!schedule) return "ignore";
    const m = await trouver("gc_instalment_schedule_id", schedule);
    if (m === "echec") return "echec";
    // Échéancier pas encore noté (finaliser en cours) : ses paiements seront rattachés à leur premier événement.
    if (!m) return "ignore";
    return (await rattacherEcheancier(m.id, schedule)) ? "traite" : "echec";
  }

  async function effetPaiementInconnu(e: Json, effet: Json): Promise<Issue> {
    const paiement = texte(e.links?.payment);
    if (!paiement) return "ignore";
    const gc = await gocardless();
    if (!gc) return "echec";
    const p = await gc.lirePaiement(paiement);
    if (!p.ok) {
      journal("lirePaiement", paiement, p.code);
      return p.status === 404 ? "ignore" : "echec";
    }
    const schedule = p.data.instalmentScheduleId;
    if (!schedule) return "ignore";
    const m = await trouver("gc_instalment_schedule_id", schedule);
    if (m === "echec") return "echec";
    if (!m) return "ignore";
    const rattaches = await rattacherEcheancier(m.id, schedule);
    if (!rattaches) return "echec";
    // Pas rattaché (ambigu, conflit) : pas de rejeu, qui consommerait l'identifiant `:rejeu` pour rien.
    if (!rattaches.has(paiement)) return "ignore";
    const rejeu = await deps.appliquer(org, { ...e, id: `${e.id}:rejeu` }, effet);
    if (rejeu.error || rejeu.data?.ok !== true) {
      journal("gocardless_apply_event (rejeu)", e.id, rejeu.error ? codeDe(rejeu.error) : rejeu.data?.code);
      return "echec";
    }
    return "traite";
  }

  async function traiterUn(e: Json): Promise<Issue> {
    if (!e || typeof e !== "object" || Array.isArray(e) || !texte(e.id)) {
      journal("événement sans identifiant, ignoré");
      return "ignore";
    }
    const effet = effetEvenement(e);
    const r = await deps.appliquer(org, e, effet);
    if (r.error) {
      journal("gocardless_apply_event", e.id, codeDe(r.error));
      return "echec";
    }
    if (r.data?.ok !== true) {
      journal("gocardless_apply_event refusé", e.id, r.data?.code);
      return r.data?.code === "parametres_invalides" ? "ignore" : "echec";
    }
    const consigne = String(r.data.effet ?? "");
    switch (consigne) {
      case "finaliser": return await effetFinaliser(e);
      case "rattacher": return await effetRattacher(e);
      case "paiement_inconnu": return await effetPaiementInconnu(e, effet);
      default: return r.data.nouveau === false ? "ignore" : "traite";
    }
  }

  const resultat: ResultatLot = { echec: false, traites: 0, ignores: 0 };
  for (const e of Array.isArray(events) ? events : []) {
    let issue: Issue;
    try {
      issue = await traiterUn(e);
    } catch (err) {
      journal("erreur inattendue", e?.id, err instanceof Error ? err.name : "erreur");
      issue = "echec";
    }
    if (issue === "echec") resultat.echec = true;
    else if (issue === "traite") resultat.traites += 1;
    else resultat.ignores += 1;
  }
  resultat.ignores += ignoresEnPlus;
  return resultat;
}
