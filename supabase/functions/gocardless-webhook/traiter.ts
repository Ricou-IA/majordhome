// supabase/functions/gocardless-webhook/traiter.ts
// ============================================================================
// traiterLot(deps, org, events) : applique, dans l'ordre, les événements d'un lot GoCardless DÉJÀ authentifié
// (signature vérifiée par requete.ts). Toutes les dépendances sont injectées (tests sans réseau ni base).
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 6, § 8)
//
// Pour chaque événement : effet = effetEvenement(e) → gocardless_apply_event(org, e, effet) (dédoublonné en base),
// puis, selon l'effet CONSIGNÉ (rendu aussi au rejeu) :
//   finaliser         → mensualisation de l'organisation par gc_billing_request_id, finaliser() ;
//   rattacher         → mensualisation de l'organisation par gc_instalment_schedule_id, paiements rattachés
//                       (rien chez GoCardless si toutes ses échéances portent déjà un paiement) ;
//   paiement_inconnu  → paiement déjà rattaché dans l'organisation ⇒ `<id>:rejeu` appliqué (dédoublonné en base) sans
//                       GoCardless ; sinon lirePaiement :
//                         - échéancier d'une mensualisation de l'organisation ⇒ rattachement puis `<id>:rejeu` ;
//                         - échéancier inconnu dont la metadata GoCardless porte CETTE organisation (échéancier pas encore
//                           noté) ⇒ finaliser(metadata.mensualisation_id) qui le note, puis rattachement et `<id>:rejeu` ;
//                           mensualisation introuvable ⇒ échec (représenté) ; identifiant de mensualisation qui n'est pas
//                           un uuid ⇒ ignoré (jamais rattachable, ni étranger) ;
//                         - pas d'échéancier, ou échéancier d'ailleurs ⇒ classé `paiement_etranger` (gocardless_event_classer),
//                           une fois : le rejeu le saute sans appeler GoCardless ;
//   paiement_etranger, autre → rien (déjà appliqué en base ; au rejeu : sauté).
// Les effets externes sont idempotents : refaits au rejeu, pour qu'un échec de l'edge après le commit de la RPC ne perde
// rien ; les vérifications en base ci-dessus rendent ces rejeux peu coûteux.
// Échec (RPC en erreur, GoCardless indisponible, délai épuisé) ⇒ { echec: true } ⇒ 500, GoCardless représente le lot.
// Délais : appels GoCardless du lot bornés à `budgetMs` (8 s) au total ; tout le lot (base comprise) borné à `delaiLotMs`
// (9 s) depuis le début de la requête : au-delà, plus aucun événement n'est entamé et le lot répond 500.
// Journal : identifiants et codes seulement (jamais le corps, la signature, un secret ni un jeton).
// ============================================================================

import { UUID_RE } from "../_shared/jetonLien.ts";
import { effetEvenement } from "../_shared/mensualisation.js";
import type { GcClient, ResultatFinaliser } from "../_shared/mensualisationFinaliser.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

/** Réponse d'un appel à la base (forme de supabase-js) : `error` non nul ⇒ échec. */
export type Rep<T> = { data: T | null; error: { code?: string; message?: string } | null };

export type ChampMensualisation = "id" | "gc_billing_request_id" | "gc_instalment_schedule_id";
export interface EcheanceLue { rang: number; date_prevue: string; montant_centimes: number; gc_payment_id: string | null }
export interface PaiementLu { id: string; charge_date: string; amount: number }
export interface Paire { rang: number; payment_id: string }

export interface DepsLot {
  /** RPC gocardless_apply_event(p_org_id, p_event, p_effet). */
  appliquer(org: string, event: Json, effet: Json): Promise<Rep<Json>>;
  /** RPC gocardless_event_classer(p_org_id, p_event_id, p_effet) : paiement_inconnu → paiement_etranger. */
  classer(org: string, eventId: string, effet: "paiement_etranger"): Promise<Rep<Json>>;
  /** Échéance de l'organisation qui porte déjà ce paiement GoCardless. */
  echeanceDuPaiement(org: string, paymentId: string): Promise<Rep<{ mensualisation_id: string }>>;
  /** RPC mensualisation_rattacher_paiements(p_id, p_paires). */
  rattacher(mensualisationId: string, paires: Paire[]): Promise<Rep<Json>>;
  /** Mensualisation de l'organisation `org` (et d'elle seule) dont `champ` vaut `valeur`. */
  trouverMensualisation(org: string, champ: ChampMensualisation, valeur: string): Promise<Rep<{ id: string; etat: string }>>;
  /** Échéances de la mensualisation, dans l'organisation `org`. */
  lireEcheances(org: string, mensualisationId: string): Promise<Rep<EcheanceLue[]>>;
  /** finaliser() du module partagé, avec le client GoCardless (borné) du lot. */
  finaliser(mensualisationId: string, gc: GcClient): Promise<ResultatFinaliser>;
  /** Client GoCardless de l'organisation (coffre) ; null s'il n'est pas configuré. Lu une fois, à la demande. */
  gocardless(): Promise<GcClient | null>;
  /** Horloge en millisecondes (tests). */
  maintenant?: () => number;
  /** Début de la requête (ms, même horloge) ; défaut : début du lot. */
  debut?: number;
  /** Délai total des appels GoCardless du lot (défaut 8 s). */
  budgetMs?: number;
  /** Délai de tout le lot depuis `debut` (défaut 9 s). */
  delaiLotMs?: number;
}

export interface ResultatLot { echec: boolean; traites: number; ignores: number }

export const BUDGET_GOCARDLESS_MS = 8_000;
export const DELAI_LOT_MS = 9_000;
const ETATS_A_FINALISER = ["en_attente_mandat", "active", "en_defaut", "terminee"];

const journal = (quoi: string, ...ids: unknown[]) => console.error(`[gocardless-webhook] ${quoi}`, ...ids.map((x) => String(x ?? "")));
const codeDe = (error: Rep<unknown>["error"]) => error?.code ?? "erreur";
const texte = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

// ── Délais ────────────────────────────────────────────────────────────────

const DELAI_GC = { ok: false as const, status: 0, code: "delai_lot", message: "Délai GoCardless du lot épuisé" };
const DELAI_BASE = { data: null, error: { code: "delai_lot" } };

/** Promesse bornée au temps restant (valeur `siDelai` au-delà) ; le minuteur est toujours libéré. */
function course<T, U>(p: Promise<T>, resteMs: number, siDelai: U): Promise<T | U> {
  if (resteMs <= 0) return Promise.resolve(siDelai);
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<U>((r) => (minuteur = setTimeout(() => r(siDelai), resteMs)));
  return Promise.race([p, delai]).finally(() => clearTimeout(minuteur));
}

/** Même client, chaque méthode bornée au temps restant (un échec typé, jamais une exception). */
function borner(gc: GcClient, reste: () => number): GcClient {
  const sortie: Record<string, unknown> = {};
  for (const [nom, f] of Object.entries(gc as Record<string, unknown>)) {
    // Temps restant mesuré AVANT l'appel : épuisé ⇒ GoCardless n'est pas appelé du tout.
    sortie[nom] = typeof f !== "function" ? f : (...a: unknown[]) => {
      const r = reste();
      return r <= 0 ? Promise.resolve(DELAI_GC) : course(Promise.resolve(f.apply(gc, a)), r, DELAI_GC);
    };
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
type Echeancier = { paymentIds: string[]; metadata?: Record<string, string> };

export async function traiterLot(deps: DepsLot, org: string, events: Json[]): Promise<ResultatLot> {
  const maintenant = deps.maintenant ?? (() => Date.now());
  const finLot = (deps.debut ?? maintenant()) + (deps.delaiLotMs ?? DELAI_LOT_MS);
  const finGc = maintenant() + (deps.budgetMs ?? BUDGET_GOCARDLESS_MS);
  const resteLot = () => finLot - maintenant();
  const resteGc = () => Math.min(finGc, finLot) - maintenant();
  /** Appel à la base borné au délai du lot. */
  const base = <T>(p: Promise<Rep<T>>): Promise<Rep<T>> => course(p, resteLot(), DELAI_BASE as Rep<T>);
  let ignoresEnPlus = 0;

  let client: GcClient | null | undefined;
  const gocardless = async (): Promise<GcClient | null> => {
    if (client === undefined) {
      const brut = await deps.gocardless();
      client = brut ? borner(brut, resteGc) : null;
      if (!client) journal("client GoCardless non configuré", org);
    }
    return client;
  };

  async function trouver(champ: ChampMensualisation, valeur: string): Promise<{ id: string; etat: string } | null | "echec"> {
    const r = await base(deps.trouverMensualisation(org, champ, valeur));
    if (r.error) {
      journal("mensualisation illisible", champ, valeur, codeDe(r.error));
      return "echec";
    }
    return r.data ?? null;
  }

  async function finaliserBorne(mensualisationId: string, gc: GcClient): Promise<ResultatFinaliser> {
    return await course(deps.finaliser(mensualisationId, gc), resteLot(), { ok: false, etat: "inconnu", code: "delai_lot" });
  }

  /**
   * Rattache les paiements de l'échéancier `scheduleId` aux échéances de la mensualisation. Rend les paiements
   * effectivement rattachés (nouveaux ou déjà posés), ou null en cas d'échec. Rien chez GoCardless si toutes les
   * échéances portent déjà un paiement. `lu` : échéancier déjà relu par l'appelant.
   */
  async function rattacherEcheancier(mensualisationId: string, scheduleId: string, lu?: Echeancier): Promise<Set<string> | null> {
    const echeances = await base(deps.lireEcheances(org, mensualisationId));
    if (echeances.error || !Array.isArray(echeances.data)) {
      journal("échéances illisibles", mensualisationId, codeDe(echeances.error));
      return null;
    }
    const rattaches = new Set(echeances.data.map((e) => e.gc_payment_id).filter((x): x is string => !!x));
    if (echeances.data.length > 0 && rattaches.size === echeances.data.length) return rattaches;

    const gc = await gocardless();
    if (!gc) return null;
    let ech = lu;
    if (!ech) {
      const r = await gc.lireEcheancier(scheduleId);
      if (!r.ok) {
        journal("lireEcheancier", scheduleId, r.code);
        return null;
      }
      ech = r.data;
    }
    const lus = await Promise.all(ech.paymentIds.map(async (id) => ({ id, r: await gc.lirePaiement(id) })));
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
    const { paires, ambigus } = apparier(echeances.data, paiements);
    if (ambigus.length) {
      journal("appariement ambigu, non rattachés", mensualisationId, ambigus.join(","));
      ignoresEnPlus += ambigus.length;
    }
    if (paires.length === 0) return rattaches;
    const r = await base(deps.rattacher(mensualisationId, paires));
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

  async function effetFinaliser(e: Json): Promise<Issue> {
    const demande = texte(e.links?.billing_request);
    if (!demande) return "ignore";
    const m = await trouver("gc_billing_request_id", demande);
    if (m === "echec") return "echec";
    if (!m) {
      journal("demande de mandat sans mensualisation dans l'organisation", e.id, demande);
      return "ignore";
    }
    if (!ETATS_A_FINALISER.includes(m.etat)) return "ignore";
    const gc = await gocardless();
    if (!gc) return "echec";
    const r = await finaliserBorne(m.id, gc);
    if (r.ok || r.code === "mandat_incomplet") return "traite";
    journal("finaliser", m.id, r.code);
    // Refus définitif de GoCardless : le représenter n'y changerait rien.
    return r.code === "echeancier_refuse" ? "ignore" : "echec";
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

  /** L'effet du paiement est rejoué sous `<id>:rejeu` (dédoublonné en base comme tout événement). */
  async function rejouer(e: Json, effet: Json): Promise<Issue> {
    const rejeu = await base(deps.appliquer(org, { ...e, id: `${e.id}:rejeu` }, effet));
    if (rejeu.error || rejeu.data?.ok !== true) {
      journal("gocardless_apply_event (rejeu)", e.id, rejeu.error ? codeDe(rejeu.error) : rejeu.data?.code);
      return "echec";
    }
    return "traite";
  }

  /** Paiement établi étranger à l'organisation : classé une fois, le rejeu le saute sans GoCardless. */
  async function classerEtranger(e: Json, paiement: string): Promise<Issue> {
    const r = await base(deps.classer(org, String(e.id), "paiement_etranger"));
    if (r.error) {
      journal("gocardless_event_classer", e.id, codeDe(r.error));
      return "echec";
    }
    if (r.data?.ok !== true) journal("gocardless_event_classer refusé", e.id, r.data?.code);
    else journal("paiement étranger à l'organisation", e.id, paiement);
    return "ignore";
  }

  async function effetPaiementInconnu(e: Json, effet: Json): Promise<Issue> {
    const paiement = texte(e.links?.payment);
    if (!paiement) return "ignore";
    // Déjà rattaché (par un événement précédent ou un envoi antérieur) : `<id>:rejeu`, dédoublonné en base, sans GoCardless.
    const deja = await base(deps.echeanceDuPaiement(org, paiement));
    if (deja.error) {
      journal("échéance du paiement illisible", e.id, codeDe(deja.error));
      return "echec";
    }
    if (deja.data) return await rejouer(e, effet);

    const gc = await gocardless();
    if (!gc) return "echec";
    const p = await gc.lirePaiement(paiement);
    if (!p.ok) {
      journal("lirePaiement", paiement, p.code);
      return p.status === 404 ? "ignore" : "echec";
    }
    const schedule = p.data.instalmentScheduleId;
    if (!schedule) return await classerEtranger(e, paiement);

    let m = await trouver("gc_instalment_schedule_id", schedule);
    if (m === "echec") return "echec";
    let lu: Echeancier | undefined;
    if (!m) {
      const s = await gc.lireEcheancier(schedule);
      if (!s.ok) {
        journal("lireEcheancier", schedule, s.code);
        return "echec";
      }
      lu = s.data;
      if (String(s.data.metadata?.org_id ?? "").toLowerCase() !== org) return await classerEtranger(e, paiement);
      // Échéancier de cette organisation, pas encore noté : finaliser le note (idempotente).
      const id = texte(s.data.metadata?.mensualisation_id);
      if (!id || !UUID_RE.test(id)) {
        // Jamais rattachable, même représenté : ni 500 sans fin, ni classé étranger (l'échéancier est à nous).
        journal("échéancier de l'organisation sans identifiant de mensualisation valable", e.id, schedule);
        return "ignore";
      }
      const cible = await trouver("id", id.toLowerCase());
      if (cible === "echec") return "echec";
      if (!cible) {
        journal("échéancier de l'organisation sans mensualisation retrouvée", e.id, schedule);
        return "echec";
      }
      const f = await finaliserBorne(cible.id, gc);
      if (!f.ok) {
        journal("finaliser (échéancier non noté)", cible.id, f.code);
        return "echec";
      }
      m = await trouver("gc_instalment_schedule_id", schedule);
      if (m === "echec") return "echec";
      if (!m) {
        journal("échéancier toujours non noté après finaliser", cible.id, schedule);
        return "echec";
      }
    }
    const rattaches = await rattacherEcheancier(m.id, schedule, lu);
    if (!rattaches) return "echec";
    // Pas rattaché (ambigu, conflit) : pas de rejeu, qui consommerait l'identifiant `:rejeu` pour rien.
    if (!rattaches.has(paiement)) return "ignore";
    return await rejouer(e, effet);
  }

  async function traiterUn(e: Json): Promise<Issue> {
    if (!e || typeof e !== "object" || Array.isArray(e) || !texte(e.id)) {
      journal("événement sans identifiant, ignoré");
      return "ignore";
    }
    const effet = effetEvenement(e);
    const r = await base(deps.appliquer(org, e, effet));
    if (r.error) {
      journal("gocardless_apply_event", e.id, codeDe(r.error));
      return "echec";
    }
    if (r.data?.ok !== true) {
      journal("gocardless_apply_event refusé", e.id, r.data?.code);
      return r.data?.code === "parametres_invalides" ? "ignore" : "echec";
    }
    switch (String(r.data.effet ?? "")) {
      case "finaliser": return await effetFinaliser(e);
      case "rattacher": return await effetRattacher(e);
      case "paiement_inconnu": return await effetPaiementInconnu(e, effet);
      default: return r.data.nouveau === false ? "ignore" : "traite";
    }
  }

  const resultat: ResultatLot = { echec: false, traites: 0, ignores: 0 };
  const liste = Array.isArray(events) ? events : [];
  for (let i = 0; i < liste.length; i++) {
    if (resteLot() <= 0) {
      journal("délai du lot dépassé, événements laissés au rejeu", org, `${liste.length - i}`);
      resultat.echec = true;
      break;
    }
    let issue: Issue;
    try {
      issue = await traiterUn(liste[i]);
    } catch (err) {
      journal("erreur inattendue", liste[i]?.id, err instanceof Error ? err.name : "erreur");
      issue = "echec";
    }
    if (issue === "echec") resultat.echec = true;
    else if (issue === "traite") resultat.traites += 1;
    else resultat.ignores += 1;
  }
  resultat.ignores += ignoresEnPlus;
  return resultat;
}
