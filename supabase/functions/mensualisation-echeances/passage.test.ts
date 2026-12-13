// deno test --node-modules-dir=none --allow-env supabase/functions/mensualisation-echeances/passage.test.ts
// (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// executerPassage() et traiterRequete() avec des dépendances simulées : jamais de réseau, jamais de base réelle,
// jamais de Stripe réel.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import {
  type Bilan, cleAlerte, type DepsPassage, type EcheanceASignaler, type EcheancePrise, executerPassage, ligneAlerte,
  traiterRequete,
} from "./passage.ts";
import type { StripeClient, StripeMode } from "../_shared/stripe.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const ORG2 = "cccccccc-dddd-4eee-8fff-000000000000";
const MENS = "11111111-2222-4333-8444-555555555555";
const E1 = "aaaaaaaa-0000-4000-8000-000000000001";
const E2 = "aaaaaaaa-0000-4000-8000-000000000002";
const E3 = "aaaaaaaa-0000-4000-8000-000000000003";
const MERCREDI_7H = "2027-02-10T06:00:00Z"; // mercredi 10 février 2027, 7 h à Paris

function echeance(id: string, extra: Partial<EcheancePrise> = {}): EcheancePrise {
  return {
    id, org_id: ORG, mensualisation_id: MENS, contract_id: "66666666-7777-4888-8999-aaaaaaaaaaaa",
    contract_number: "CTR-00457", annee: 2027, rang: 2, nb_echeances: 12, date_prevue: "2027-02-10",
    montant_centimes: 1775, tentatives: 1, stripe_customer_id: "cus_1", stripe_payment_method_id: "pm_1",
    stripe_mandate_id: "mandate_1", stripe_livemode: false, payment_method_configuration: "pmc_1",
    ...extra,
  };
}

type Res = Json;
interface Simu {
  deps: DepsPassage;
  appels: {
    prendre: Array<[string, number, string[]]>;
    noter: Array<[string, Json]>;
    aSignaler: Array<[string, number, number]>;
    stripe: string[];
    creer: Json[];
    lister: string[];
    listerOpts: Json[];
    verifier: string[];
    journal: Array<[string, Json]>;
    alertes: Array<[string, EcheanceASignaler[], string]>;
  };
}

/**
 * Base et Stripe simulés. `file` : échéances rendues une à une par prendre ; `creer` : réponse (ou fonction) du
 * paiement ; `lister` : réponse de la liste des paiements du client.
 */
function simu(o: {
  file?: EcheancePrise[];
  maintenant?: string | (() => Date);
  creer?: Res | ((p: Json, n: number) => Res);
  lister?: Res;
  stripe?: null;
  /** Organisations sans Stripe (stripe() rend null). */
  sansStripe?: string[];
  mode?: StripeMode;
  /** Mode de la clé par organisation. */
  modes?: Record<string, StripeMode>;
  /** Réponse de verifier ; défaut { prelevable: true }. */
  verifier?: { prelevable: boolean } | null | "leve";
  /** Réponse de noter selon l'appel ; défaut { ok: true, effet: "x" }. */
  noterRep?: (id: string, payload: Json) => Json;
  noterAlerteErreur?: boolean;
  envoyer?: (orgId: string) => boolean | "sans_destinataire";
  prendreErreur?: boolean;
  noterErreur?: boolean;
  signaler?: EcheanceASignaler[];
  signalerErreur?: boolean;
  alerteOk?: boolean;
  budgetMs?: number;
  lotMax?: number;
} = {}): Simu {
  const file = [...(o.file ?? [])];
  const appels: Simu["appels"] = {
    prendre: [], noter: [], aSignaler: [], stripe: [], creer: [], lister: [], listerOpts: [], verifier: [], journal: [], alertes: [],
  };
  let n = 0;
  const client = {
    creerPaiement(p: Json) {
      appels.creer.push(structuredClone(p));
      n += 1;
      const r = typeof o.creer === "function" ? o.creer(p, n) : o.creer;
      return Promise.resolve(r ?? { ok: true, data: { id: `pi_${n}`, status: "processing" } });
    },
    listerPaiementsClient(c: string, opts?: Json) {
      appels.lister.push(c);
      appels.listerOpts.push(opts);
      return Promise.resolve(o.lister ?? { ok: true, data: { paiements: [], complet: true } });
    },
  } as unknown as StripeClient;
  const horloge = typeof o.maintenant === "function"
    ? o.maintenant
    : () => new Date((o.maintenant as string | undefined) ?? MERCREDI_7H);
  const deps: DepsPassage = {
    prendre(aujourdhui, retardMax, exclues) {
      appels.prendre.push([aujourdhui, retardMax, [...exclues]]);
      if (o.prendreErreur) return Promise.resolve({ data: null, error: { message: "base" } });
      // Comme la RPC : les organisations exclues ne sont jamais prises.
      const i = file.findIndex((e) => !exclues.includes(e.org_id));
      const e = i >= 0 ? file.splice(i, 1)[0] : null;
      return Promise.resolve({ data: { ok: true, echeance: e }, error: null });
    },
    noter(id, payload) {
      appels.noter.push([id, structuredClone(payload)]);
      if (o.noterErreur) return Promise.resolve({ data: null, error: { message: "base" } });
      if (o.noterAlerteErreur && String(payload.issue).startsWith("alerte_")) {
        return Promise.resolve({ data: { ok: false, code: "x" }, error: null });
      }
      return Promise.resolve({ data: o.noterRep ? o.noterRep(id, payload) : { ok: true, effet: "x" }, error: null });
    },
    verifier(id) {
      appels.verifier.push(id);
      if (o.verifier === "leve") return Promise.reject(new Error("base"));
      return Promise.resolve(o.verifier === undefined ? { prelevable: true } : o.verifier);
    },
    journal(code, details) {
      appels.journal.push([code, details]);
    },
    aSignaler(aujourdhui, a, b) {
      appels.aSignaler.push([aujourdhui, a, b]);
      if (o.signalerErreur) return Promise.resolve({ data: null, error: { message: "base" } });
      return Promise.resolve({ data: { ok: true, echeances: o.signaler ?? [] }, error: null });
    },
    stripe(orgId) {
      appels.stripe.push(orgId);
      if (o.stripe === null || o.sansStripe?.includes(orgId)) return Promise.resolve(null);
      return Promise.resolve({ client, mode: o.modes?.[orgId] ?? o.mode ?? "test" });
    },
    envoyerAlerte(orgId, liste, cle) {
      appels.alertes.push([orgId, structuredClone(liste), cle]);
      return Promise.resolve(o.envoyer ? o.envoyer(orgId) : (o.alerteOk ?? true));
    },
    maintenant: horloge,
  };
  if (o.budgetMs !== undefined) deps.budgetMs = o.budgetMs;
  if (o.lotMax !== undefined) deps.lotMax = o.lotMax;
  return { deps, appels };
}

const sansSignaler = (b: Bilan) => ({ ...b, signalees: undefined });

// ── Horaire ──────────────────────────────────────────────────────────────────

Deno.test("samedi : passage fermé, aucune RPC ; avec force, prendre est appelée", async () => {
  const s = simu({ maintenant: "2027-07-10T05:00:00Z" });
  const b = await executerPassage(s.deps);
  assertEquals(b.ouvert, false);
  assertEquals(b.arret, "ferme");
  assertEquals(s.appels.prendre.length, 0);
  assertEquals(s.appels.aSignaler.length, 0);
  assertEquals(s.appels.noter.length, 0);

  const f = simu({ maintenant: "2027-07-10T05:00:00Z" });
  const bf = await executerPassage(f.deps, { force: true });
  assertEquals(f.appels.prendre.length, 1);
  assertEquals(bf.arret, "fini");
});

Deno.test("jour férié (14 juillet, un mercredi) et heure hors plage : fermé, aucune RPC", async () => {
  for (const instant of ["2027-07-14T06:00:00Z", "2027-02-10T09:00:00Z", "2027-02-10T04:59:00Z"]) {
    const s = simu({ maintenant: instant, file: [echeance(E1)] });
    const b = await executerPassage(s.deps);
    assertEquals([b.ouvert, b.arret], [false, "ferme"], instant);
    assertEquals(s.appels.prendre.length + s.appels.aSignaler.length + s.appels.creer.length, 0, instant);
  }
});

// ── Prélèvement ─────────────────────────────────────────────────────────────

Deno.test("deux échéances neuves : deux paiements, clé, montant, description et métadonnées exacts", async () => {
  const s = simu({ file: [echeance(E1), echeance(E2)] });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.prendre, [["2027-02-10", 10, []], ["2027-02-10", 10, []], ["2027-02-10", 10, []]]);
  assertEquals(s.appels.creer.length, 2);
  assertEquals(s.appels.lister.length, 0);
  assertEquals(s.appels.creer[0], {
    customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
    montantCentimes: 1775, description: "Entretien 2027 — échéance 2/12 — contrat CTR-00457",
    metadata: { org_id: ORG, mensualisation_id: MENS, echeance_id: E1 }, idempotencyKey: `mens-echeance-${E1}`,
  });
  assertEquals(s.appels.creer[1].idempotencyKey, `mens-echeance-${E2}`);
  assertEquals(s.appels.creer[1].metadata.echeance_id, E2);
  assertEquals(s.appels.noter, [
    [E1, { issue: "soumise", payment_intent_id: "pi_1", cause: null }],
    [E2, { issue: "soumise", payment_intent_id: "pi_2", cause: null }],
  ]);
  assertEquals(sansSignaler(b), sansSignaler({
    ouvert: true, erreur: false, prises: 2, soumises: 2, echouees: 0, pannes: 0, signalees: 0, sans_destinataire: 0, ecartees: 0, arret: "fini",
  }));
  // Stripe lu une fois par organisation.
  assertEquals(s.appels.stripe, [ORG]);
});

Deno.test("Review Focus 1 : reprise (tentatives 2), le paiement existe déjà chez Stripe ⇒ rattaché, aucune création", async () => {
  const s = simu({
    file: [echeance(E1, { tentatives: 2 })],
    lister: { ok: true, data: { paiements: [{ id: "pi_autre", status: "succeeded", echeanceId: E2 }, { id: "pi_deja", status: "processing", echeanceId: E1 }], complet: true } },
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.lister, ["cus_1"]);
  // Paiements créés depuis 5 jours avant la date prévue (10 février 2027) : created[gte].
  assertEquals(s.appels.listerOpts, [{ creeDepuis: Date.UTC(2027, 1, 5) / 1000 }]);
  assertEquals(s.appels.creer.length, 0);
  assertEquals(s.appels.verifier.length, 0);
  assertEquals(s.appels.noter, [[E1, { issue: "soumise", payment_intent_id: "pi_deja", cause: null }]]);
  assertEquals([b.soumises, b.pannes], [1, 0]);
});

Deno.test("Review Focus 1 : reprise, le paiement rattaché est refusé ⇒ échouée avec ce paiement, aucune création", async () => {
  const s = simu({
    file: [echeance(E1, { tentatives: 3 })],
    lister: { ok: true, data: { paiements: [{ id: "pi_deja", status: "requires_payment_method", echeanceId: E1 }], complet: true } },
  });
  await executerPassage(s.deps);
  assertEquals(s.appels.creer.length, 0);
  assertEquals(s.appels.noter, [[E1, { issue: "echouee", payment_intent_id: "pi_deja", cause: "statut_requires_payment_method" }]]);
});

Deno.test("Review Focus 1 : reprise, liste en échec, incomplète ou ambiguë ⇒ panne, jamais de création à l'aveugle", async () => {
  const cas: Array<[Res, string]> = [
    [{ ok: false, status: 0, code: "reseau", type: null, message: "x", paymentIntentId: null }, "reseau"],
    [{ ok: false, status: 500, code: "api_error", type: "api_error", message: "x", paymentIntentId: null }, "api_error"],
    [{ ok: true, data: { paiements: [], complet: false } }, "liste_incomplete"],
    [{
      ok: true,
      data: { paiements: [{ id: "pi_a", status: "processing", echeanceId: E1 }, { id: "pi_b", status: "processing", echeanceId: E1 }], complet: true },
    }, "paiements_multiples"],
  ];
  for (const [lister, cause] of cas) {
    const s = simu({ file: [echeance(E1, { tentatives: 2 })], lister });
    const b = await executerPassage(s.deps);
    assertEquals(s.appels.creer.length, 0, cause);
    assertEquals(s.appels.noter, [[E1, { issue: "panne", cause }]], cause);
    assertEquals(b.pannes, 1, cause);
  }
});

Deno.test("Review Focus 1 : tentatives absente ou nulle ⇒ traitée comme une reprise (liste d'abord)", async () => {
  for (const t of [0, null, undefined]) {
    const s = simu({ file: [echeance(E1, { tentatives: t as unknown as number })], lister: { ok: true, data: { paiements: [], complet: false } } });
    await executerPassage(s.deps);
    assertEquals(s.appels.lister.length, 1, String(t));
    assertEquals(s.appels.creer.length, 0, String(t));
  }
});

Deno.test("reprise, liste complète sans ce paiement ⇒ création avec la même clé mens-echeance-<id>", async () => {
  const s = simu({
    file: [echeance(E1, { tentatives: 2 })],
    lister: { ok: true, data: { paiements: [{ id: "pi_x", status: "succeeded", echeanceId: null }], complet: true } },
  });
  await executerPassage(s.deps);
  assertEquals(s.appels.lister.length, 1);
  assertEquals(s.appels.creer.length, 1);
  assertEquals(s.appels.creer[0].idempotencyKey, `mens-echeance-${E1}`);
});

Deno.test("refus 402 portant un paiement ⇒ échouée, paiement et cause notés", async () => {
  const s = simu({
    file: [echeance(E1)],
    creer: { ok: false, status: 402, code: "debit_not_authorized", type: "card_error", message: "x", paymentIntentId: "pi_9" },
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.noter, [[E1, { issue: "echouee", payment_intent_id: "pi_9", cause: "debit_not_authorized" }]]);
  assertEquals([b.echouees, b.pannes], [1, 0]);
});

Deno.test("réponse incertaine (5xx, 429, réseau, réponse invalide, 409, 400 portant un paiement) ⇒ panne, jamais un refus", async () => {
  const cas: Array<[Res, string]> = [
    [{ ok: false, status: 500, code: "api_error", type: "api_error", message: "x", paymentIntentId: null }, "api_error"],
    [{ ok: false, status: 503, code: "api_error", type: "api_error", message: "x", paymentIntentId: "pi_5" }, "api_error"],
    [{ ok: false, status: 429, code: "rate_limit", type: "invalid_request_error", message: "x", paymentIntentId: null }, "rate_limit"],
    [{ ok: false, status: 0, code: "reseau", type: null, message: "délai dépassé", paymentIntentId: null }, "reseau"],
    [{ ok: false, status: 200, code: "reponse_invalide", type: null, message: "x", paymentIntentId: "pi_7" }, "reponse_invalide"],
    [{ ok: false, status: 409, code: "idempotency_key_in_use", type: "idempotency_error", message: "x", paymentIntentId: null }, "idempotency_key_in_use"],
    [{ ok: false, status: 400, code: "payment_intent_unexpected_state", type: "invalid_request_error", message: "x", paymentIntentId: "pi_8" }, "payment_intent_unexpected_state"],
    [{ ok: false, status: 502, code: "", type: null, message: "x", paymentIntentId: null }, "http_502"],
  ];
  for (const [creer, cause] of cas) {
    const s = simu({ file: [echeance(E1)], creer });
    const b = await executerPassage(s.deps);
    assertEquals(s.appels.noter, [[E1, { issue: "panne", cause }]], cause);
    assertEquals([b.pannes, b.echouees], [1, 0], cause);
  }
});

Deno.test("un appel Stripe qui lève ⇒ panne (incertaine), le passage continue", async () => {
  const s = simu({
    file: [echeance(E1), echeance(E2)],
    creer: (_p: Json, n: number) => {
      if (n === 1) throw new Error("boum");
      return { ok: true, data: { id: "pi_2", status: "processing" } };
    },
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.noter[0], [E1, { issue: "panne", cause: "exception" }]);
  assertEquals([b.pannes, b.soumises], [1, 1]);
});

Deno.test("Stripe non configuré ou désactivé (stripe() rend null) ⇒ panne stripe_non_configure, aucun appel à Stripe", async () => {
  const s = simu({ file: [echeance(E1), echeance(E2)], stripe: null });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.creer.length + s.appels.lister.length + s.appels.verifier.length, 0);
  assertEquals(s.appels.noter, [[E1, { issue: "panne", cause: "stripe_non_configure" }]]);
  assertEquals([b.pannes, b.prises, b.ecartees], [1, 1, 1]);
  assertEquals(s.appels.prendre.map((p) => p[2]), [[], [ORG]]);
});

Deno.test("mode de la mensualisation différent de celui de la clé ⇒ panne mode_different, aucun appel à Stripe", async () => {
  const s = simu({ file: [echeance(E1, { stripe_livemode: true })], mode: "test" });
  await executerPassage(s.deps);
  assertEquals(s.appels.creer.length + s.appels.lister.length, 0);
  assertEquals(s.appels.noter, [[E1, { issue: "panne", cause: "mode_different" }]]);
});

Deno.test("Review Focus 3 : échéance de plus de 10 jours rendue par erreur ⇒ jamais prélevée (garde de l'edge)", async () => {
  for (const date of ["2027-01-30", "2027-01-01"]) {
    const s = simu({ file: [echeance(E1, { date_prevue: date })] });
    await executerPassage(s.deps);
    assertEquals(s.appels.creer.length + s.appels.lister.length, 0, date);
    assertEquals(s.appels.noter, [[E1, { issue: "panne", cause: "hors_fenetre" }]], date);
  }
  // 10 jours pile : prélevée.
  const s = simu({ file: [echeance(E1, { date_prevue: "2027-01-31" })] });
  await executerPassage(s.deps);
  assertEquals(s.appels.creer.length, 1);
});

Deno.test("échéance pas encore due ou mal formée ⇒ panne, aucun appel à Stripe", async () => {
  const cas: Array<[Partial<EcheancePrise>, string]> = [
    [{ date_prevue: "2027-02-11" }, "hors_fenetre"],
    [{ montant_centimes: 0 }, "echeance_invalide"],
    [{ montant_centimes: 17.5 }, "echeance_invalide"],
    [{ stripe_mandate_id: null as unknown as string }, "echeance_invalide"],
    [{ payment_method_configuration: null }, "echeance_invalide"],
    [{ org_id: "" }, "echeance_invalide"],
    [{ stripe_livemode: null as unknown as boolean }, "echeance_invalide"],
  ];
  for (const [extra, cause] of cas) {
    const s = simu({ file: [echeance(E1, extra)] });
    await executerPassage(s.deps);
    assertEquals(s.appels.creer.length + s.appels.lister.length, 0, JSON.stringify(extra));
    assertEquals(s.appels.noter, [[E1, { issue: "panne", cause }]], JSON.stringify(extra));
  }
});

Deno.test("statut inattendu d'un paiement créé ⇒ échouée avec le paiement (issuePrelevement)", async () => {
  const s = simu({ file: [echeance(E1)], creer: { ok: true, data: { id: "pi_1", status: "requires_action" } } });
  await executerPassage(s.deps);
  assertEquals(s.appels.noter, [[E1, { issue: "echouee", payment_intent_id: "pi_1", cause: "statut_requires_action" }]]);
});

// ── Bornes du passage ────────────────────────────────────────────────────────

Deno.test("budget épuisé (horloge simulée) ⇒ arret budget", async () => {
  let t = Date.parse(MERCREDI_7H);
  const s = simu({
    file: [echeance(E1), echeance(E2), echeance(E3)],
    maintenant: () => {
      const d = new Date(t);
      t += 30_000;
      return d;
    },
  });
  const b = await executerPassage(s.deps); // budget par défaut : 80 s
  assertEquals(b.arret, "budget");
  assert(b.prises < 3, `prises ${b.prises}`);
});

Deno.test("lotMax 2 avec 3 échéances ⇒ arret lot, 2 prises", async () => {
  const s = simu({ file: [echeance(E1), echeance(E2), echeance(E3)], lotMax: 2 });
  const b = await executerPassage(s.deps);
  assertEquals(b.arret, "lot");
  assertEquals(b.prises, 2);
  assertEquals(s.appels.prendre.length, 2);
});

Deno.test("prendre en erreur (ou ok: false) ⇒ erreur, aucune création ; les alertes sont quand même tentées", async () => {
  const s = simu({ prendreErreur: true });
  const b = await executerPassage(s.deps);
  assertEquals(b.erreur, true);
  assertEquals(s.appels.creer.length, 0);
  assertEquals(s.appels.aSignaler.length, 1);

  const s2 = simu();
  s2.deps.prendre = () => Promise.resolve({ data: { ok: false, echeance: null }, error: null });
  const b2 = await executerPassage(s2.deps);
  assertEquals(b2.erreur, true);
});

Deno.test("noter en erreur ⇒ erreur, le passage continue (le webhook ou la prochaine prise rattachera)", async () => {
  const s = simu({ file: [echeance(E1), echeance(E2)], noterErreur: true });
  const b = await executerPassage(s.deps);
  assertEquals(b.erreur, true);
  assertEquals(s.appels.creer.length, 2);
  assertEquals(b.soumises, 2);
});

// ── Rejeu (Review Focus 1, de bout en bout sur une base simulée avec bail) ──

/**
 * Base simulée qui applique les règles de mensualisation_echeances_prendre (bail de 30 minutes, tentatives + 1, une
 * ligne n'est prise qu'une fois à la fois) et un Stripe simulé qui garde ses paiements, et sa mémoire d'idempotence
 * pendant 24 h seulement.
 */
function monde() {
  let horloge = Date.parse(MERCREDI_7H);
  const lignes = new Map<string, { e: EcheancePrise; etat: string; pi: string | null; priseAt: number | null; tentatives: number }>();
  const paiements: Array<{ id: string; status: string; echeanceId: string; creeA: number }> = [];
  const idem = new Map<string, { id: string; at: number }>();
  let crash = false;
  const stripeClient = {
    creerPaiement(p: Json) {
      const deja = idem.get(p.idempotencyKey);
      if (deja && horloge - deja.at < 24 * 3600_000) {
        if (crash) throw new Error("arrêt brutal");
        return Promise.resolve({ ok: true, data: { id: deja.id, status: "processing" } });
      }
      const id = `pi_${paiements.length + 1}`;
      paiements.push({ id, status: "processing", echeanceId: p.metadata.echeance_id, creeA: horloge });
      idem.set(p.idempotencyKey, { id, at: horloge });
      if (crash) throw new Error("arrêt brutal");
      return Promise.resolve({ ok: true, data: { id, status: "processing" } });
    },
    listerPaiementsClient() {
      return Promise.resolve({ ok: true, data: { paiements: paiements.map((p) => ({ id: p.id, status: p.status, echeanceId: p.echeanceId })), complet: true } });
    },
  } as unknown as StripeClient;
  const deps = (): DepsPassage => ({
    prendre() {
      for (const l of lignes.values()) {
        if (l.etat === "prevue" && l.pi === null && (l.priseAt === null || l.priseAt < horloge - 30 * 60_000)) {
          l.priseAt = horloge;
          l.tentatives += 1;
          return Promise.resolve({ data: { ok: true, echeance: { ...l.e, tentatives: l.tentatives } }, error: null });
        }
      }
      return Promise.resolve({ data: { ok: true, echeance: null }, error: null });
    },
    noter(id, p) {
      const l = lignes.get(id)!;
      if (p.issue === "soumise" && l.etat === "prevue") {
        l.etat = "soumise";
        l.pi = p.payment_intent_id ?? null;
      }
      return Promise.resolve({ data: { ok: true }, error: null });
    },
    aSignaler: () => Promise.resolve({ data: { ok: true, echeances: [] }, error: null }),
    verifier: (id) => Promise.resolve({ prelevable: lignes.get(id)!.etat === "prevue" && lignes.get(id)!.pi === null }),
    stripe: () => Promise.resolve({ client: stripeClient, mode: "test" }),
    envoyerAlerte: () => Promise.resolve(true),
    maintenant: () => new Date(horloge),
  });
  return {
    lignes, paiements, deps,
    ajouter(e: EcheancePrise) {
      lignes.set(e.id, { e, etat: "prevue", pi: null, priseAt: null, tentatives: 0 });
    },
    avancer(ms: number) {
      horloge += ms;
    },
    set crash(v: boolean) {
      crash = v;
    },
  };
}

Deno.test("Review Focus 1 : arrêt brutal après la création chez Stripe, puis rejeu ⇒ un seul paiement", async () => {
  const m = monde();
  m.ajouter(echeance(E1, { tentatives: 0 }));
  m.crash = true;
  const b1 = await executerPassage(m.deps());
  assertEquals(b1.pannes, 1); // la réponse n'est jamais arrivée
  m.crash = false;
  // Rejeu immédiat : le bail empêche la reprise.
  await executerPassage(m.deps());
  assertEquals(m.paiements.length, 1);
  // 40 minutes plus tard : reprise, la liste retrouve le paiement.
  m.avancer(40 * 60_000);
  await executerPassage(m.deps());
  assertEquals(m.paiements.length, 1);
  assertEquals(m.lignes.get(E1)!.pi, "pi_1");
});

Deno.test("Review Focus 1 : reprise plus de 24 h après (Stripe a oublié la clé) ⇒ rattachement, pas de second paiement", async () => {
  const m = monde();
  m.ajouter(echeance(E1, { tentatives: 0 }));
  m.crash = true;
  await executerPassage(m.deps());
  m.crash = false;
  m.avancer(25 * 3600_000); // jeudi 11 février, 8 h à Paris
  const b = await executerPassage(m.deps());
  assertEquals(m.paiements.length, 1);
  assertEquals(b.soumises, 1);
  assertEquals(m.lignes.get(E1)!.pi, "pi_1");
});

Deno.test("Review Focus 1 : deux passages en même temps ⇒ chaque échéance prise une fois, un paiement chacune", async () => {
  const m = monde();
  m.ajouter(echeance(E1, { tentatives: 0 }));
  m.ajouter(echeance(E2, { tentatives: 0 }));
  m.ajouter(echeance(E3, { tentatives: 0 }));
  const [a, b] = await Promise.all([executerPassage(m.deps()), executerPassage(m.deps())]);
  assertEquals(a.prises + b.prises, 3);
  assertEquals(m.paiements.length, 3);
  assertEquals(new Set(m.paiements.map((p) => p.echeanceId)).size, 3);
});

// ── Alertes au bureau (Review Focus 3) ──────────────────────────────────────

function aSignaler(id: string, motif: EcheanceASignaler["motif"], extra: Partial<EcheanceASignaler> = {}): EcheanceASignaler {
  return {
    id, org_id: ORG, motif, retard_jours: motif === "blocage" ? 19 : 5, rang: 1, nb_echeances: 12, date_prevue: "2027-01-22",
    montant_centimes: 1775, contract_number: "CTR-00457", client_nom: "Jeanne Martin", tentatives: 3, derniere_cause: null,
    ...extra,
  };
}

Deno.test("Review Focus 3 : un blocage et un retard de la même organisation ⇒ un seul e-mail, puis deux notes", async () => {
  const s = simu({ signaler: [aSignaler(E2, "blocage"), aSignaler(E1, "retard")] });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.aSignaler, [["2027-02-10", 3, 10]]);
  assertEquals(s.appels.alertes.length, 1);
  assertEquals(s.appels.alertes[0][0], ORG);
  assertEquals(s.appels.alertes[0][1].map((e) => e.id), [E2, E1]);
  assertMatch(s.appels.alertes[0][2], new RegExp(`^mens-alerte-${ORG}-[0-9a-f]{16}$`));
  assertEquals(s.appels.noter, [[E2, { issue: "alerte_blocage" }], [E1, { issue: "alerte_retard" }]]);
  assertEquals(b.signalees, 2);
});

Deno.test("Review Focus 3 : envoi en échec ⇒ rien n'est noté, l'alerte repart au passage suivant avec la même clé", async () => {
  const s = simu({ signaler: [aSignaler(E1, "retard")], alerteOk: false });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.alertes.length, 1);
  assertEquals(s.appels.noter.length, 0);
  assertEquals(b.signalees, 0);

  const s2 = simu({ signaler: [aSignaler(E1, "retard")] });
  await executerPassage(s2.deps);
  assertEquals(s2.appels.alertes[0][2], s.appels.alertes[0][2]);
});

Deno.test("Review Focus 3 : deux passages sur les mêmes échéances (dans un autre ordre) ⇒ même clé ; autre liste ⇒ autre clé", async () => {
  const a = await cleAlerte(ORG, [aSignaler(E1, "retard"), aSignaler(E2, "blocage")]);
  const b = await cleAlerte(ORG, [aSignaler(E2, "blocage"), aSignaler(E1, "retard")]);
  const c = await cleAlerte(ORG, [aSignaler(E1, "retard")]);
  assertEquals(a, b);
  assert(a !== c);
  // 16 premiers caractères du SHA-256 hexadécimal des identifiants triés, joints par une virgule.
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode([E1, E2].sort().join(","))));
  const hex = Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("").slice(0, 16);
  assertEquals(a, `mens-alerte-${ORG}-${hex}`);
});

Deno.test("alertes groupées par organisation : un e-mail par organisation", async () => {
  const s = simu({ signaler: [aSignaler(E1, "retard"), aSignaler(E2, "retard", { org_id: ORG2 }), aSignaler(E3, "blocage")] });
  await executerPassage(s.deps);
  assertEquals(s.appels.alertes.map((a) => [a[0], a[1].map((e) => e.id)]), [[ORG, [E1, E3]], [ORG2, [E2]]]);
  assertEquals(s.appels.noter.length, 3);
});

Deno.test("aSignaler en erreur ⇒ erreur, aucun e-mail", async () => {
  const s = simu({ signalerErreur: true });
  const b = await executerPassage(s.deps);
  assertEquals(b.erreur, true);
  assertEquals(s.appels.alertes.length, 0);
});

Deno.test("ligne de l'alerte : blocage et retard, échappée, sans nom ni numéro", () => {
  assertEquals(
    ligneAlerte(aSignaler(E1, "blocage")),
    "CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 19 jours de retard, non prélevée",
  );
  assertEquals(
    ligneAlerte(aSignaler(E1, "retard")),
    "CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 5 jours de retard, nouvelle tentative au prochain passage",
  );
  assertEquals(
    ligneAlerte(aSignaler(E1, "retard", { client_nom: null, contract_number: null, date_prevue: "2027-03-01", montant_centimes: 123456, retard_jours: 1 })),
    "échéance 1/12 du 1er mars, 1 234,56 € — 1 jour de retard, nouvelle tentative au prochain passage",
  );
});

// ── Requête HTTP : secret ────────────────────────────────────────────────────

function requete(auth: string | null, corps = "{}", method = "POST") {
  const h = new Headers({ "Content-Type": "application/json" });
  if (auth !== null) h.set("Authorization", auth);
  return new Request("http://localhost/functions/v1/mensualisation-echeances", { method, headers: h, body: method === "POST" ? corps : undefined });
}

const BILAN: Bilan = {
  ouvert: true, erreur: false, prises: 1, soumises: 1, echouees: 0, pannes: 0, signalees: 0, sans_destinataire: 0, ecartees: 0, arret: "fini",
};

Deno.test("secret absent de l'environnement ⇒ refus, aucun passage", async () => {
  let lance = 0;
  const r = await traiterRequete(requete("Bearer "), { secret: "", lancer: () => (lance++, Promise.resolve(BILAN)) });
  assert(r.status >= 400);
  const r2 = await traiterRequete(requete(null), { secret: "", lancer: () => (lance++, Promise.resolve(BILAN)) });
  assert(r2.status >= 400);
  assertEquals(lance, 0);
});

Deno.test("secret faux ou absent de la requête ⇒ 401, aucun passage", async () => {
  let lance = 0;
  const lancer = () => (lance++, Promise.resolve(BILAN));
  for (const auth of [null, "Bearer faux", "Bearer s3cret-", "s3cret", "Bearer "]) {
    const r = await traiterRequete(requete(auth), { secret: "s3cret", lancer });
    assertEquals(r.status, 401, String(auth));
  }
  assertEquals(lance, 0);
});

Deno.test("bon secret ⇒ 200 et le bilan ; force transmise seulement si true ; erreur ⇒ 500", async () => {
  const forces: boolean[] = [];
  const lancer = (force: boolean) => (forces.push(force), Promise.resolve(BILAN));
  const r = await traiterRequete(requete("Bearer s3cret"), { secret: "s3cret", lancer });
  assertEquals(r.status, 200);
  assertEquals(await r.json(), {
    ok: true, ouvert: true, prises: 1, soumises: 1, echouees: 0, pannes: 0, signalees: 0, sans_destinataire: 0, ecartees: 0, arret: "fini",
  });
  await traiterRequete(requete("Bearer s3cret", '{"force":true}'), { secret: "s3cret", lancer });
  await traiterRequete(requete("Bearer s3cret", '{"force":"oui"}'), { secret: "s3cret", lancer });
  await traiterRequete(requete("Bearer s3cret", "pas du json"), { secret: "s3cret", lancer });
  assertEquals(forces, [false, true, false, false]);

  const r500 = await traiterRequete(requete("Bearer s3cret"), { secret: "s3cret", lancer: () => Promise.resolve({ ...BILAN, erreur: true }) });
  assertEquals(r500.status, 500);
  const rLeve = await traiterRequete(requete("Bearer s3cret"), { secret: "s3cret", lancer: () => Promise.reject(new Error("x")) });
  assertEquals(rLeve.status, 500);
});

Deno.test("méthode autre que POST ⇒ refus, aucun passage", async () => {
  let lance = 0;
  const r = await traiterRequete(requete("Bearer s3cret", "", "GET"), { secret: "s3cret", lancer: () => (lance++, Promise.resolve(BILAN)) });
  assertEquals(r.status, 405);
  assertEquals(lance, 0);
});

// ── Corrections après relecture ─────────────────────────────────────────────

const ERR500 = { ok: false, status: 500, code: "api_error", type: "api_error", message: "x", paymentIntentId: null };
const B1 = "bbbbbbbb-0000-4000-8000-000000000001";
const A = (k: number, extra: Partial<EcheancePrise> = {}) => echeance(`aaaaaaaa-0000-4000-8000-00000000000${k}`, extra);
const echecPourA = (p: Json) => (p.metadata.org_id === ORG ? ERR500 : { ok: true, data: { id: `pi_${p.metadata.echeance_id}`, status: "processing" } });

Deno.test("I1 : trois pannes incertaines de A ⇒ A sautée pour le passage, B soumise", async () => {
  const s = simu({ file: [A(1), A(2), A(3), A(4), echeance(B1, { org_id: ORG2 })], creer: echecPourA });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.creer.filter((p) => p.metadata.org_id === ORG).length, 3);
  assertEquals(s.appels.creer.filter((p) => p.metadata.org_id === ORG2).length, 1);
  assertEquals([b.prises, b.pannes, b.soumises, b.ecartees, b.arret], [4, 3, 1, 1, "fini"]);
  // La quatrième échéance de A n'est jamais prise : A est exclue de la prise à partir de la troisième panne.
  assertEquals(s.appels.prendre.map((p) => p[2]), [[], [], [], [ORG], [ORG]]);
  assertEquals(s.appels.journal.map((j) => j[0]), ["organisation_ecartee"]);
});

Deno.test("I1 : trois pannes de configuration de A puis une échéance de B ⇒ B soumise (A écartée dès la première)", async () => {
  for (const cas of [{ sansStripe: [ORG] }, { modes: { [ORG]: "live" as StripeMode } }]) {
    const s = simu({ file: [A(1), A(2), A(3), echeance(B1, { org_id: ORG2 })], ...cas });
    const b = await executerPassage(s.deps);
    assertEquals(s.appels.creer.map((p) => p.metadata.echeance_id), [B1], JSON.stringify(cas));
    assertEquals(s.appels.noter.length, 2, JSON.stringify(cas));
    assertEquals(s.appels.noter[1], [B1, { issue: "soumise", payment_intent_id: "pi_1", cause: null }]);
    assertEquals([b.prises, b.pannes, b.soumises, b.ecartees], [2, 1, 1, 1], JSON.stringify(cas));
  }
});

Deno.test("I1 : pannes définitives (4xx, échéance invalide, hors fenêtre, liste incomplète) ⇒ pas de coupe-circuit", async () => {
  const s400 = simu({
    file: [A(1), A(2), A(3), A(4)],
    creer: { ok: false, status: 400, code: "parameter_invalid", type: "invalid_request_error", message: "x", paymentIntentId: null },
  });
  const b = await executerPassage(s400.deps);
  assertEquals([b.prises, b.pannes, b.ecartees, b.arret], [4, 4, 0, "fini"]);

  const sMix = simu({
    file: [A(1, { montant_centimes: 0 }), A(2, { date_prevue: "2027-01-01" }), A(3, { tentatives: 2 }), A(4, { tentatives: 2 }), A(5)],
    lister: { ok: true, data: { paiements: [], complet: false } },
  });
  const b2 = await executerPassage(sMix.deps);
  assertEquals([b2.prises, b2.pannes, b2.soumises, b2.ecartees], [5, 4, 1, 0]);
});

Deno.test("I1 : une réussite remet le compteur de A à zéro ; les pannes de B ne comptent pas pour A", async () => {
  const s = simu({
    file: [A(1), A(2), echeance(B1, { org_id: ORG2 }), A(3), A(4), A(5)],
    creer: (p: Json, n: number) => (p.metadata.org_id === ORG2 || n === 4 ? { ok: true, data: { id: `pi_${n}`, status: "processing" } } : ERR500),
  });
  const b = await executerPassage(s.deps);
  // A : panne, panne, (B ok), réussite, panne, panne : jamais trois d'affilée.
  assertEquals([b.prises, b.pannes, b.soumises, b.ecartees], [6, 4, 2, 0]);
});

Deno.test("I1 : panne incertaine de la liste (réseau) compte aussi", async () => {
  const s = simu({
    file: [A(1, { tentatives: 2 }), A(2, { tentatives: 2 }), A(3, { tentatives: 2 }), A(4)],
    lister: { ok: false, status: 0, code: "reseau", type: null, message: "x", paymentIntentId: null },
  });
  const b = await executerPassage(s.deps);
  assertEquals([b.prises, b.ecartees], [3, 1]);
  assertEquals(s.appels.creer.length, 0);
});

Deno.test("M2 : juste avant la création, échéance ou mensualisation plus prélevable ⇒ aucune création", async () => {
  const s = simu({ file: [echeance(E1)], verifier: { prelevable: false } });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.verifier, [E1]);
  assertEquals(s.appels.creer.length, 0);
  assertEquals(s.appels.noter, [[E1, { issue: "panne", cause: "plus_prelevable" }]]);
  assertEquals([b.pannes, b.ecartees], [1, 0]);
  for (const v of [null, "leve" as const]) {
    const s2 = simu({ file: [echeance(E1)], verifier: v });
    await executerPassage(s2.deps);
    assertEquals(s2.appels.creer.length, 0, String(v));
    assertEquals(s2.appels.noter, [[E1, { issue: "panne", cause: "verification_impossible" }]], String(v));
  }
});

Deno.test("M2 : la vérification a lieu après Stripe et la liste, jamais pour un paiement rattaché", async () => {
  const s = simu({ file: [echeance(E1)] });
  await executerPassage(s.deps);
  assertEquals(s.appels.verifier, [E1]);
  assertEquals(s.appels.creer.length, 1);
});

Deno.test("M2 : paiement soumis sur une échéance close entre-temps ⇒ journalisé et ajouté à l'alerte du bureau", async () => {
  for (const rep of [
    { ok: true, effet: "echeance_plus_prevue", mensualisation_etat: "resiliee" },
    { ok: true, effet: "echeance_soumise", mensualisation_etat: "resiliee" },
  ]) {
    const s = simu({
      file: [echeance(E1)],
      noterRep: (_id, p) => (p.issue === "soumise" ? rep : { ok: true, effet: "x" }),
      signaler: [aSignaler(E2, "retard")],
    });
    const b = await executerPassage(s.deps);
    assertEquals(s.appels.journal.map((j) => j[0]), ["paiement_sur_echeance_close"], JSON.stringify(rep));
    assertEquals(s.appels.alertes.length, 1);
    const liste = s.appels.alertes[0][1];
    assertEquals(liste.map((e) => [e.id, e.motif]), [[E2, "retard"], [E1, "paiement_inattendu"]]);
    // Seule l'alerte de retard est notée ; le paiement inattendu n'a pas de note.
    assertEquals(s.appels.noter.slice(1), [[E2, { issue: "alerte_retard" }]]);
    assertEquals(b.signalees, 2);
    assertMatch(ligneAlerte(liste[1]), /^CTR-00457 — échéance 2\/12 du 10 février, 17,75 € — prélèvement envoyé alors que l’échéance ou la mensualisation venait d’être close : à vérifier, et à rembourser si besoin$/);
  }
});

Deno.test("M2 : soumise notée normalement ⇒ aucune alerte de paiement inattendu", async () => {
  const s = simu({ file: [echeance(E1)], noterRep: () => ({ ok: true, effet: "echeance_soumise", mensualisation_etat: "active" }) });
  await executerPassage(s.deps);
  assertEquals(s.appels.journal.length, 0);
  assertEquals(s.appels.alertes.length, 0);
});

Deno.test("M3 : budget par défaut 80 s ; au-delà, ni prise ni alerte", async () => {
  let t = Date.parse(MERCREDI_7H);
  const s = simu({
    file: [echeance(E1), echeance(E2)],
    maintenant: () => new Date(t),
    creer: (p: Json) => {
      t += 79_000;
      return { ok: true, data: { id: `pi_${p.metadata.echeance_id}`, status: "processing" } };
    },
    signaler: [aSignaler(E3, "retard")],
  });
  const b = await executerPassage(s.deps);
  assertEquals([b.prises, b.arret], [2, "budget"]);
  assertEquals(s.appels.aSignaler.length, 0);
  assertEquals(s.appels.alertes.length, 0);
});

Deno.test("M3 : les alertes s'arrêtent aussi au budget (organisation suivante non servie)", async () => {
  let t = Date.parse(MERCREDI_7H);
  const s = simu({
    maintenant: () => new Date(t),
    signaler: [aSignaler(E1, "retard"), aSignaler(E2, "retard", { org_id: ORG2 })],
    envoyer: () => {
      t += 90_000;
      return true;
    },
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.alertes.map((a) => a[0]), [ORG]);
  assertEquals(b.arret, "budget");
});

Deno.test("M4 : signalees n'augmente que si la note de l'alerte a réussi", async () => {
  const s = simu({ signaler: [aSignaler(E1, "retard"), aSignaler(E2, "blocage")], noterAlerteErreur: true });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.alertes.length, 1);
  assertEquals([b.signalees, b.erreur], [0, true]);
});

Deno.test("M6 : force un jour non ouvré : prélève en mode essai, jamais en mode réel (organisation écartée)", async () => {
  const s = simu({
    maintenant: "2027-07-10T05:00:00Z",
    file: [echeance(E1, { date_prevue: "2027-07-09" }), echeance(E2, { date_prevue: "2027-07-09", org_id: ORG2, stripe_livemode: true }),
      echeance(E3, { date_prevue: "2027-07-09", org_id: ORG2, stripe_livemode: true })],
    modes: { [ORG2]: "live" },
  });
  const b = await executerPassage(s.deps, { force: true });
  assertEquals(s.appels.creer.map((p) => p.metadata.echeance_id), [E1]);
  assertEquals(s.appels.noter[1], [E2, { issue: "panne", cause: "hors_jour_ouvre" }]);
  assertEquals([b.prises, b.ecartees], [2, 1]);
});

Deno.test("M6 : force un jour ouvré hors horaire : mode réel prélevé (seul l'horaire est ignoré)", async () => {
  const s = simu({ maintenant: "2027-02-10T14:00:00Z", file: [echeance(E1, { stripe_livemode: true })], mode: "live" });
  await executerPassage(s.deps, { force: true });
  assertEquals(s.appels.creer.length, 1);
  const ferme = simu({ maintenant: "2027-02-10T14:00:00Z", file: [echeance(E1, { stripe_livemode: true })], mode: "live" });
  assertEquals((await executerPassage(ferme.deps)).arret, "ferme");
});

Deno.test("M1 : la ligne d'alerte porte la cause, en clair pour les causes connues", () => {
  const ligne = (c: string | null) => ligneAlerte(aSignaler(E1, "retard", { derniere_cause: c }));
  const debut = "CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 5 jours de retard, nouvelle tentative au prochain passage";
  assertEquals(ligne(null), debut);
  assertEquals(ligne("api_error"), `${debut} — cause : erreur chez le prestataire de paiement`);
  assertEquals(ligne("http_503"), `${debut} — cause : erreur chez le prestataire de paiement`);
  assertEquals(ligne("reseau"), `${debut} — cause : prestataire de paiement injoignable`);
  assertEquals(ligne("rate_limit"), `${debut} — cause : trop de demandes envoyées au prestataire de paiement`);
  assertEquals(ligne("stripe_non_configure"), `${debut} — cause : paiement en ligne désactivé ou non configuré`);
  assertEquals(ligne("mode_different"), `${debut} — cause : mandat signé dans un autre mode (essai ou réel) que celui réglé`);
  assertEquals(ligne("code_bizarre"), `${debut} — cause : code technique code_bizarre`);
  assertEquals(
    ligne("paiements_multiples"),
    `${debut} — ATTENTION : deux prélèvements trouvés chez le prestataire de paiement pour cette même échéance, à vérifier et à rembourser`,
  );
  for (const c of ["exception", "reponse_invalide", "liste_incomplete", "liste_indisponible", "echeance_invalide", "hors_fenetre",
    "plus_prelevable", "verification_impossible", "hors_jour_ouvre", "idempotency_key_in_use", "http_429"]) {
    assert(!ligne(c).includes("code technique"), c);
  }
  // Rien ne nomme d'entreprise.
  assert(!/stripe/i.test(ligne("stripe_non_configure")));
});

// ── Revue finale : I5 (alertes sans destinataire, soumise sans nouvelle), I6 (contrat clos), paiement inattendu ──

Deno.test("I5 : organisation sans adresse d'alerte ⇒ journal alerte_sans_destinataire, compté dans le bilan, rien noté", async () => {
  const s = simu({
    signaler: [aSignaler(E1, "retard"), aSignaler(E2, "blocage"), aSignaler(E3, "retard", { org_id: ORG2 })],
    envoyer: (org) => (org === ORG ? "sans_destinataire" : true),
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.journal, [["alerte_sans_destinataire", { org_id: ORG, echeances: "2" }]]);
  assertEquals(b.sans_destinataire, 2);
  assertEquals(b.signalees, 1);
  assertEquals(s.appels.noter, [[E3, { issue: "alerte_retard" }]]);
  // Un simple échec d'envoi n'est pas compté « sans destinataire ».
  const e = simu({ signaler: [aSignaler(E1, "retard")], alerteOk: false });
  assertEquals((await executerPassage(e.deps)).sans_destinataire, 0);
});

Deno.test("I5/I6 : soumise sans nouvelle et contrat clos ⇒ dans l'e-mail du bureau, puis notées une fois chacune", async () => {
  const s = simu({
    signaler: [
      aSignaler(E1, "contrat_clos", { retard_jours: 2 }),
      aSignaler(E2, "soumise_sans_issue", { retard_jours: 16 }),
      aSignaler(E3, "inconnu" as EcheanceASignaler["motif"]),
    ],
  });
  const b = await executerPassage(s.deps);
  assertEquals(s.appels.alertes[0][1].map((e) => [e.id, e.motif]), [[E1, "contrat_clos"], [E2, "soumise_sans_issue"]]);
  assertEquals(s.appels.noter, [[E1, { issue: "alerte_contrat_clos" }], [E2, { issue: "alerte_soumise" }]]);
  assertEquals(b.signalees, 2);
});

Deno.test("I5/I6 : lignes de l'alerte « contrat clos » et « prélèvement sans nouvelle », en clair", () => {
  assertEquals(
    ligneAlerte(aSignaler(E1, "contrat_clos", { retard_jours: 2 })),
    "CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — contrat clos : prélèvement suspendu, à régler avec le client",
  );
  assertEquals(
    ligneAlerte(aSignaler(E1, "soumise_sans_issue", { retard_jours: 16 })),
    "CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — prélèvement envoyé, sans nouvelle du prestataire de paiement depuis 16 jours : à vérifier dans son tableau de bord",
  );
});

Deno.test("paiement de la dernière échéance (mensualisation terminée) ⇒ pas de « paiement inattendu »", async () => {
  const s = simu({ file: [echeance(E1)], noterRep: () => ({ ok: true, effet: "echeance_soumise", mensualisation_etat: "terminee" }) });
  await executerPassage(s.deps);
  assertEquals(s.appels.journal.length, 0);
  assertEquals(s.appels.alertes.length, 0);
});
