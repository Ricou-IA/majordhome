// deno test --node-modules-dir=none --allow-env supabase/functions/gocardless-webhook/index.test.ts
// (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import, via gocardless.ts)
// Webhook GoCardless avec une base et un client GoCardless simulés : jamais de réseau, jamais de base réelle.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { apparier, type DepsLot, traiterLot } from "./traiter.ts";
import { type DepsRequete, traiterRequete } from "./requete.ts";
import type { GcClient } from "../_shared/mensualisationFinaliser.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const AUTRE_ORG = "99999999-cccc-4ddd-8eee-ffffffffffff";
const M1 = "11111111-2222-4333-8444-555555555555";
const SCHEDULE = "IS0001";
const SECRET = "whsec_test_123";

// ── Base simulée : gocardless_events, mensualisations, échéances, telles que la migration les décrit ──

interface Mens { id: string; org_id: string; etat: string; gc_billing_request_id: string | null; gc_instalment_schedule_id: string | null }
interface Ech { mensualisation_id: string; org_id: string; rang: number; date_prevue: string; montant_centimes: number; gc_payment_id: string | null; etat: string }

function fausseBase() {
  const evenements = new Map<string, { effet: string; mensualisation_id: string | null }>();
  const mensualisations: Mens[] = [];
  const echeances: Ech[] = [];
  const appels: Array<{ nom: string; args: Json }> = [];
  const pannes = { appliquer: 0, rattacher: 0 };

  const appliquer: DepsLot["appliquer"] = (org, event, effet) => {
    appels.push({ nom: "appliquer", args: { org, id: event.id, effet } });
    if (pannes.appliquer > 0) {
      pannes.appliquer -= 1;
      return Promise.resolve({ data: null, error: { code: "08006", message: "connexion perdue" } });
    }
    const cle = `${org}/${event.id}`;
    const deja = evenements.get(cle);
    if (deja) return Promise.resolve({ data: { ok: true, nouveau: false, ...deja }, error: null });
    let resultat: { effet: string; mensualisation_id: string | null };
    if (effet.cible === "echeance") {
      const e = echeances.find((x) => x.gc_payment_id === event.links?.payment && x.org_id === org);
      if (!e) resultat = { effet: "paiement_inconnu", mensualisation_id: null };
      else {
        e.etat = effet.etat;
        resultat = { effet: `echeance_${effet.etat}`, mensualisation_id: e.mensualisation_id };
      }
    } else if (["finaliser", "rattacher", "aucun"].includes(effet.cible)) {
      resultat = { effet: effet.cible, mensualisation_id: null };
    } else {
      resultat = { effet: "sans_changement", mensualisation_id: null };
    }
    evenements.set(cle, resultat);
    return Promise.resolve({ data: { ok: true, nouveau: true, ...resultat }, error: null });
  };

  const rattacher: DepsLot["rattacher"] = (id, paires) => {
    appels.push({ nom: "rattacher", args: { id, paires: structuredClone(paires) } });
    if (pannes.rattacher > 0) {
      pannes.rattacher -= 1;
      return Promise.resolve({ data: null, error: { code: "08006", message: "connexion perdue" } });
    }
    let rattachees = 0, inchangees = 0;
    const conflits: number[] = [];
    for (const p of paires) {
      const e = echeances.find((x) => x.mensualisation_id === id && x.rang === p.rang);
      if (!e) conflits.push(p.rang);
      else if (e.gc_payment_id === p.payment_id) inchangees += 1;
      else if (e.gc_payment_id || echeances.some((x) => x.gc_payment_id === p.payment_id)) conflits.push(p.rang);
      else {
        e.gc_payment_id = p.payment_id;
        rattachees += 1;
      }
    }
    return Promise.resolve({ data: { ok: true, rattachees, inchangees, conflits }, error: null });
  };

  const classer: DepsLot["classer"] = (org, eventId, effet) => {
    appels.push({ nom: "classer", args: { org, eventId, effet } });
    const ev = evenements.get(`${org}/${eventId}`);
    if (!ev) return Promise.resolve({ data: { ok: false, code: "evenement_inconnu" }, error: null });
    if (ev.effet === "paiement_etranger") return Promise.resolve({ data: { ok: true, deja: true }, error: null });
    if (ev.effet !== "paiement_inconnu") return Promise.resolve({ data: { ok: false, code: "transition_refusee" }, error: null });
    ev.effet = "paiement_etranger";
    return Promise.resolve({ data: { ok: true, deja: false }, error: null });
  };

  const echeanceDuPaiement: DepsLot["echeanceDuPaiement"] = (org, paymentId) => {
    appels.push({ nom: "echeanceDuPaiement", args: { org, paymentId } });
    const e = echeances.find((x) => x.org_id === org && x.gc_payment_id === paymentId);
    return Promise.resolve({ data: e ? { mensualisation_id: e.mensualisation_id } : null, error: null });
  };

  const trouverMensualisation: DepsLot["trouverMensualisation"] = (org, champ, valeur) => {
    appels.push({ nom: "trouver", args: { org, champ, valeur } });
    const m = mensualisations.find((x) => x.org_id === org && x[champ] === valeur);
    return Promise.resolve({ data: m ? { id: m.id, etat: m.etat } : null, error: null });
  };

  const lireEcheances: DepsLot["lireEcheances"] = (org, id) => {
    appels.push({ nom: "lireEcheances", args: { org, id } });
    const l = echeances.filter((x) => x.org_id === org && x.mensualisation_id === id)
      .map(({ rang, date_prevue, montant_centimes, gc_payment_id }) => ({ rang, date_prevue, montant_centimes, gc_payment_id }));
    return Promise.resolve({ data: l, error: null });
  };

  return {
    evenements, mensualisations, echeances, appels, pannes, appliquer, classer, echeanceDuPaiement, rattacher,
    trouverMensualisation, lireEcheances,
  };
}

type Paiement = { id: string; charge_date: string; amount: number; instalmentScheduleId: string | null };

/**
 * Client GoCardless simulé : des échéanciers (metadata par défaut : ORG, M1) et leurs paiements. `panne` : lirePaiement
 * échoue ; `bloque` : ne répond jamais ; `avance` : chaque appel fait avancer l'horloge simulée.
 */
function fauxGc(
  paiements: Paiement[],
  opts: { panne?: boolean; bloque?: boolean; metadata?: Record<string, Record<string, string>>; avance?: () => void } = {},
) {
  const appels: string[] = [];
  const nonTrouve = { ok: false as const, status: 404, code: "resource_not_found", message: "introuvable" };
  const gc = {
    lireEcheancier(id: string) {
      appels.push(`lireEcheancier:${id}`);
      opts.avance?.();
      const ps = paiements.filter((p) => p.instalmentScheduleId === id).map((p) => p.id);
      const metadata = opts.metadata?.[id] ?? { org_id: ORG, mensualisation_id: M1 };
      return Promise.resolve(ps.length ? { ok: true as const, data: { status: "active", paymentIds: ps, metadata } } : nonTrouve);
    },
    lirePaiement(id: string) {
      appels.push(`lirePaiement:${id}`);
      opts.avance?.();
      if (opts.bloque) return new Promise(() => {});
      if (opts.panne) return Promise.resolve({ ok: false as const, status: 503, code: "http_503", message: "indisponible" });
      const p = paiements.find((x) => x.id === id);
      return Promise.resolve(p
        ? { ok: true as const, data: { status: "pending_submission", charge_date: p.charge_date, amount: p.amount, instalmentScheduleId: p.instalmentScheduleId } }
        : nonTrouve);
    },
  };
  return { gc: gc as unknown as GcClient, appels };
}

function deps(b: ReturnType<typeof fausseBase>, gc: GcClient | null, extra: Partial<DepsLot> = {}): DepsLot & { finalises: string[] } {
  const finalises: string[] = [];
  return {
    appliquer: b.appliquer,
    classer: b.classer,
    echeanceDuPaiement: b.echeanceDuPaiement,
    rattacher: b.rattacher,
    trouverMensualisation: b.trouverMensualisation,
    lireEcheances: b.lireEcheances,
    finaliser: (id) => {
      finalises.push(id);
      return Promise.resolve({ ok: true, etat: "active" });
    },
    gocardless: () => Promise.resolve(gc),
    finalises,
    ...extra,
  };
}

/** Mensualisation de 3 échéances (rangs 1..3) sur l'échéancier SCHEDULE, sans paiement rattaché. */
function avecMensualisation(b: ReturnType<typeof fausseBase>, org = ORG) {
  b.mensualisations.push({ id: M1, org_id: org, etat: "active", gc_billing_request_id: "BRQ1", gc_instalment_schedule_id: SCHEDULE });
  const dates = ["2027-01-22", "2027-02-10", "2027-03-10"];
  const montants = [1777, 1775, 1775];
  dates.forEach((d, i) =>
    b.echeances.push({ mensualisation_id: M1, org_id: org, rang: i + 1, date_prevue: d, montant_centimes: montants[i], gc_payment_id: null, etat: "prevue" })
  );
}

const PAIEMENTS: Paiement[] = [
  { id: "PM1", charge_date: "2027-01-22", amount: 1777, instalmentScheduleId: SCHEDULE },
  { id: "PM2", charge_date: "2027-02-10", amount: 1775, instalmentScheduleId: SCHEDULE },
  { id: "PM3", charge_date: "2027-03-10", amount: 1775, instalmentScheduleId: SCHEDULE },
];

const evt = (id: string, resource_type: string, action: string, links: Record<string, string> = {}) => ({ id, resource_type, action, links });

// ── Requête HTTP : méthode, organisation, signature ──

async function signer(corps: string, secret = SECRET): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(corps)));
  return Array.from(sig, (x) => x.toString(16).padStart(2, "0")).join("");
}

function depsRequete(over: Partial<DepsRequete> = {}) {
  const appels: string[] = [];
  const d: DepsRequete = {
    lireSecret: (org) => {
      appels.push(`secret:${org}`);
      return Promise.resolve({ secret: SECRET, erreur: false });
    },
    orgActive: (org) => {
      appels.push(`active:${org}`);
      return Promise.resolve({ active: true, erreur: false });
    },
    traiterLot: (org, events) => {
      appels.push(`lot:${org}:${events.length}`);
      return Promise.resolve({ echec: false, traites: events.length, ignores: 0 });
    },
    ...over,
  };
  return { d, appels };
}

const URL_OK = `https://x.supabase.co/functions/v1/gocardless-webhook?org=${ORG}`;

Deno.test("requête : signature fausse ⇒ 498, ni organisation ni lot lus", async () => {
  const { d, appels } = depsRequete();
  const corps = JSON.stringify({ events: [evt("EV1", "payments", "confirmed", { payment: "PM1" })] });
  const rep = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": "0".repeat(64) } }));
  assertEquals(rep.status, 498);
  assertEquals(appels, [`secret:${ORG}`]);
});

Deno.test("requête : signature d'un autre secret ⇒ 498 ; signature absente ⇒ 498", async () => {
  const { d, appels } = depsRequete();
  const corps = JSON.stringify({ events: [] });
  const r1 = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": await signer(corps, "autre") } }));
  const r2 = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: corps }));
  assertEquals([r1.status, r2.status], [498, 498]);
  assert(!appels.some((a) => a.startsWith("lot") || a.startsWith("active")));
});

Deno.test("requête : signature juste ⇒ lot traité, 200 { ok, traites, ignores }", async () => {
  const { d, appels } = depsRequete();
  const corps = JSON.stringify({ events: [evt("EV1", "payments", "confirmed"), evt("EV2", "payments", "paid_out")] });
  const rep = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": await signer(corps) } }));
  assertEquals(rep.status, 200);
  assertEquals(await rep.json(), { ok: true, traites: 2, ignores: 0 });
  assertEquals(appels, [`secret:${ORG}`, `active:${ORG}`, `lot:${ORG}:2`]);
});

Deno.test("requête : ?org= en majuscules ⇒ même traitement, organisation canonique en minuscules", async () => {
  const { d, appels } = depsRequete();
  const corps = JSON.stringify({ events: [evt("EV1", "payments", "confirmed")] });
  const url = `https://x.supabase.co/functions/v1/gocardless-webhook?org=${ORG.toUpperCase()}`;
  const rep = await traiterRequete(d, new Request(url, { method: "POST", body: corps, headers: { "Webhook-Signature": await signer(corps) } }));
  assertEquals(rep.status, 200);
  assertEquals(await rep.json(), { ok: true, traites: 1, ignores: 0 });
  assertEquals(appels, [`secret:${ORG}`, `active:${ORG}`, `lot:${ORG}:1`]);
});

Deno.test("requête : lot en échec ⇒ 500", async () => {
  const { d } = depsRequete({ traiterLot: () => Promise.resolve({ echec: true, traites: 1, ignores: 0 }) });
  const corps = JSON.stringify({ events: [evt("EV1", "payments", "confirmed")] });
  const rep = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": await signer(corps) } }));
  assertEquals(rep.status, 500);
  await rep.body?.cancel();
});

Deno.test("requête : GET santé, autre méthode 405, org absente ou mal formée 400, secret absent 500, org inactive 404, corps illisible 400", async () => {
  const { d } = depsRequete();
  const get = await traiterRequete(d, new Request(URL_OK));
  assertEquals([get.status, await get.json()], [200, { ok: true }]);
  const put = await traiterRequete(d, new Request(URL_OK, { method: "PUT", body: "x" }));
  assertEquals(put.status, 405);
  await put.body?.cancel();
  for (const u of ["https://x/functions/v1/gocardless-webhook", "https://x/functions/v1/gocardless-webhook?org=pas-un-uuid"]) {
    const r = await traiterRequete(d, new Request(u, { method: "POST", body: "{}" }));
    assertEquals(r.status, 400);
    await r.body?.cancel();
  }
  const corps = JSON.stringify({ events: [] });
  const sig = await signer(corps);
  const sansSecret = depsRequete({ lireSecret: () => Promise.resolve({ secret: null, erreur: false }) });
  const r500 = await traiterRequete(sansSecret.d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": sig } }));
  assertEquals([r500.status, (await r500.json()).error], [500, "secret_non_configure"]);
  const inactive = depsRequete({ orgActive: () => Promise.resolve({ active: false, erreur: false }) });
  const r404 = await traiterRequete(inactive.d, new Request(URL_OK, { method: "POST", body: corps, headers: { "Webhook-Signature": sig } }));
  assertEquals(r404.status, 404);
  await r404.body?.cancel();
  assert(!inactive.appels.some((a) => a.startsWith("lot")));
  for (const brut of ["pas du json", JSON.stringify({ events: "x" })]) {
    const r = await traiterRequete(d, new Request(URL_OK, { method: "POST", body: brut, headers: { "Webhook-Signature": await signer(brut) } }));
    assertEquals(r.status, 400);
    await r.body?.cancel();
  }
});

// ── Lot ──

Deno.test("lot : deux événements dont un doublon ⇒ une seule application", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.echeances[0].gc_payment_id = "PM1";
  const e = evt("EV1", "payments", "confirmed", { payment: "PM1" });
  const r = await traiterLot(deps(b, null), ORG, [e, { ...e }]);
  assertEquals(r, { echec: false, traites: 1, ignores: 1 });
  assertEquals(b.evenements.size, 1);
  assertEquals(b.echeances[0].etat, "confirmee");
});

Deno.test("lot : paiement inconnu sans échéancier ⇒ ignoré, classé paiement_etranger, sans rejeu", async () => {
  const b = fausseBase();
  const { gc } = fauxGc([{ id: "PMX", charge_date: "2027-01-22", amount: 1000, instalmentScheduleId: null }]);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PMX" })]);
  assertEquals(r, { echec: false, traites: 0, ignores: 1 });
  assert(!b.appels.some((a) => a.nom === "rattacher"));
  assertEquals([...b.evenements.keys()], [`${ORG}/EV1`]);
  assertEquals(b.evenements.get(`${ORG}/EV1`)?.effet, "paiement_etranger");
  assertEquals(b.appels.find((a) => a.nom === "classer")?.args, { org: ORG, eventId: "EV1", effet: "paiement_etranger" });
});

Deno.test("lot : paiement inconnu d'un échéancier connu ⇒ rattachement puis rejeu (:rejeu)", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  const { gc } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  const ratt = b.appels.find((a) => a.nom === "rattacher");
  assertEquals(ratt?.args, { id: M1, paires: [{ rang: 1, payment_id: "PM1" }, { rang: 2, payment_id: "PM2" }, { rang: 3, payment_id: "PM3" }] });
  assertEquals(b.evenements.get(`${ORG}/EV1:rejeu`)?.effet, "echeance_confirmee");
  assertEquals(b.echeances[1].etat, "confirmee");
  // Recherche par échéancier contrainte à l'organisation de l'URL.
  assertEquals(b.appels.find((a) => a.nom === "trouver")?.args, { org: ORG, champ: "gc_instalment_schedule_id", valeur: SCHEDULE });
});

Deno.test("lot : échéancier d'une AUTRE organisation ⇒ rien n'est rattaché", async () => {
  const b = fausseBase();
  avecMensualisation(b, AUTRE_ORG);
  const { gc } = fauxGc(PAIEMENTS, { metadata: { [SCHEDULE]: { org_id: AUTRE_ORG, mensualisation_id: M1 } } });
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 0, ignores: 1 });
  assert(!b.appels.some((a) => a.nom === "rattacher" || a.nom === "lireEcheances"));
  assert(b.echeances.every((e) => e.gc_payment_id === null));
  assertEquals(b.evenements.get(`${ORG}/EV1`)?.effet, "paiement_etranger");
});

Deno.test("lot : RPC en erreur ⇒ échec (500)", async () => {
  const b = fausseBase();
  b.pannes.appliquer = 1;
  const r = await traiterLot(deps(b, null), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM1" })]);
  assertEquals(r.echec, true);
});

Deno.test("lot : rattachement en erreur (RPC) ⇒ échec, pas de rejeu consommé", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.pannes.rattacher = 1;
  const { gc } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r.echec, true);
  assert(!b.evenements.has(`${ORG}/EV1:rejeu`));
});

Deno.test("lot : billing_requests/fulfilled ⇒ finaliser la mensualisation de l'organisation", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.mensualisations[0].etat = "en_attente_mandat";
  const d = deps(b, fauxGc([]).gc);
  const r = await traiterLot(d, ORG, [evt("EV1", "billing_requests", "fulfilled", { billing_request: "BRQ1" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(d.finalises, [M1]);
  assertEquals(b.appels.find((a) => a.nom === "trouver")?.args, { org: ORG, champ: "gc_billing_request_id", valeur: "BRQ1" });
});

Deno.test("lot : finaliser rejoué (nouveau:false, effet finaliser) ⇒ refait", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.evenements.set(`${ORG}/EV1`, { effet: "finaliser", mensualisation_id: M1 });
  const d = deps(b, fauxGc([]).gc);
  const r = await traiterLot(d, ORG, [evt("EV1", "billing_requests", "fulfilled", { billing_request: "BRQ1" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(d.finalises, [M1]);
});

Deno.test("lot : finaliser mandat_incomplet ⇒ pas un échec ; gocardless_indisponible ⇒ échec", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.mensualisations[0].etat = "en_attente_mandat";
  const incomplet = deps(b, fauxGc([]).gc, { finaliser: () => Promise.resolve({ ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" }) });
  assertEquals((await traiterLot(incomplet, ORG, [evt("EV1", "billing_requests", "fulfilled", { billing_request: "BRQ1" })])).echec, false);
  const indispo = deps(b, fauxGc([]).gc, { finaliser: () => Promise.resolve({ ok: false, etat: "en_attente_mandat", code: "gocardless_indisponible" }) });
  assertEquals((await traiterLot(indispo, ORG, [evt("EV2", "billing_requests", "fulfilled", { billing_request: "BRQ1" })])).echec, true);
  const interne = deps(b, fauxGc([]).gc, { finaliser: () => Promise.resolve({ ok: false, etat: "active", code: "erreur_interne" }) });
  assertEquals((await traiterLot(interne, ORG, [evt("EV3", "billing_requests", "fulfilled", { billing_request: "BRQ1" })])).echec, true);
});

Deno.test("lot : finaliser echeancier_refuse (refus définitif) ⇒ ignoré, 200", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  const refuse = deps(b, fauxGc([]).gc, { finaliser: () => Promise.resolve({ ok: false, etat: "active", code: "echeancier_refuse" }) });
  const r = await traiterLot(refuse, ORG, [evt("EV1", "billing_requests", "fulfilled", { billing_request: "BRQ1" })]);
  assertEquals(r, { echec: false, traites: 0, ignores: 1 });
});

Deno.test("lot : événement rejoué sans effet externe ⇒ sauté", async () => {
  const b = fausseBase();
  b.evenements.set(`${ORG}/EV1`, { effet: "echeance_confirmee", mensualisation_id: M1 });
  const { gc, appels } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM1" })]);
  assertEquals(r, { echec: false, traites: 0, ignores: 1 });
  assertEquals(appels, []);
  assertEquals(b.appels.map((a) => a.nom), ["appliquer"]);
});

Deno.test("lot : paiement_inconnu rejoué ⇒ rattachement et rejeu refaits", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.evenements.set(`${ORG}/EV1`, { effet: "paiement_inconnu", mensualisation_id: null });
  const { gc } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(b.echeances[1].gc_payment_id, "PM2");
  assertEquals(b.evenements.get(`${ORG}/EV1:rejeu`)?.effet, "echeance_confirmee");
});

Deno.test("lot : instalment_schedules/created ⇒ paiements rattachés", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  const { gc } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "instalment_schedules", "created", { instalment_schedule: SCHEDULE })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(b.echeances.map((e) => e.gc_payment_id), ["PM1", "PM2", "PM3"]);
});

Deno.test("lot : GoCardless en panne pendant le rattachement ⇒ échec (500)", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  const { gc } = fauxGc(PAIEMENTS, { panne: true });
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "instalment_schedules", "created", { instalment_schedule: SCHEDULE })]);
  assertEquals(r.echec, true);
  assert(!b.appels.some((a) => a.nom === "rattacher"));
});

Deno.test("lot : délai GoCardless du lot épuisé ⇒ échec rapide (500)", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  const { gc } = fauxGc(PAIEMENTS, { bloque: true });
  const debut = Date.now();
  const r = await traiterLot(deps(b, gc, { budgetMs: 50 }), ORG, [
    evt("EV1", "instalment_schedules", "created", { instalment_schedule: SCHEDULE }),
    evt("EV2", "payments", "confirmed", { payment: "PM9" }),
  ]);
  assertEquals(r.echec, true);
  assert(Date.now() - debut < 1000, "le lot doit rendre la main dès le délai épuisé");
  // Le second événement est consigné ; son effet externe échoue aussitôt, sans attendre.
  assert(b.evenements.has(`${ORG}/EV2`));
});

Deno.test("lot : type d'événement inconnu ⇒ consigné, compté, 200", async () => {
  const b = fausseBase();
  const r = await traiterLot(deps(b, null), ORG, [evt("EV1", "creditors", "updated")]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(b.evenements.get(`${ORG}/EV1`)?.effet, "aucun");
  assertEquals(b.appels.find((a) => a.nom === "appliquer")?.args.effet, { cible: "aucun" });
});

Deno.test("lot : appariement ambigu ⇒ rien n'est rattaché, compté dans ignores", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  // Deux paiements le même jour, du même montant, aucun à la date prévue : impossible de les ordonner.
  const { gc } = fauxGc([
    { id: "PM1", charge_date: "2027-01-22", amount: 1777, instalmentScheduleId: SCHEDULE },
    { id: "PM2", charge_date: "2027-02-12", amount: 1775, instalmentScheduleId: SCHEDULE },
    { id: "PM3", charge_date: "2027-02-12", amount: 1775, instalmentScheduleId: SCHEDULE },
  ]);
  const r = await traiterLot(deps(b, gc), ORG, [evt("EV1", "instalment_schedules", "created", { instalment_schedule: SCHEDULE })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 2 });
  assertEquals(b.echeances.map((e) => e.gc_payment_id), ["PM1", null, null]);
});

Deno.test("lot : événement mal formé (sans id) ⇒ ignoré, pas de RPC", async () => {
  const b = fausseBase();
  const r = await traiterLot(deps(b, null), ORG, [null, { resource_type: "payments" }] as Json[]);
  assertEquals(r, { echec: false, traites: 0, ignores: 2 });
  assertEquals(b.appels.length, 0);
});

Deno.test("lot : échéancier de l'organisation pas encore noté ⇒ finaliser le note, puis rattachement et :rejeu", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.mensualisations[0].gc_instalment_schedule_id = null;
  const { gc } = fauxGc(PAIEMENTS);
  const d = deps(b, gc, {
    finaliser: (id) => {
      d.finalises.push(id);
      b.mensualisations[0].gc_instalment_schedule_id = SCHEDULE;
      return Promise.resolve({ ok: true, etat: "active" });
    },
  });
  const r = await traiterLot(d, ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(d.finalises, [M1]);
  assertEquals(b.appels.find((a) => a.nom === "trouver" && a.args.champ === "id")?.args, { org: ORG, champ: "id", valeur: M1 });
  assertEquals(b.echeances[1].gc_payment_id, "PM2");
  assertEquals(b.evenements.get(`${ORG}/EV1:rejeu`)?.effet, "echeance_confirmee");
});

Deno.test("lot : échéancier de l'organisation sans mensualisation retrouvée ⇒ échec (500), jamais classé étranger", async () => {
  const b = fausseBase();
  const { gc } = fauxGc(PAIEMENTS, { metadata: { [SCHEDULE]: { org_id: ORG, mensualisation_id: "00000000-0000-4000-8000-000000000000" } } });
  const d = deps(b, gc);
  const r = await traiterLot(d, ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r.echec, true);
  assertEquals(b.evenements.get(`${ORG}/EV1`)?.effet, "paiement_inconnu");
  assertEquals(d.finalises, []);
});

Deno.test("lot : lot représenté fait d'événements déjà classés ou rattachés ⇒ aucun appel GoCardless", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.echeances.forEach((e, i) => (e.gc_payment_id = `PM${i + 1}`));
  b.evenements.set(`${ORG}/EV1`, { effet: "paiement_etranger", mensualisation_id: null });
  b.evenements.set(`${ORG}/EV2`, { effet: "paiement_inconnu", mensualisation_id: null });
  b.evenements.set(`${ORG}/EV2:rejeu`, { effet: "echeance_confirmee", mensualisation_id: M1 });
  b.evenements.set(`${ORG}/EV3`, { effet: "paiement_inconnu", mensualisation_id: null });
  b.evenements.set(`${ORG}/EV4`, { effet: "rattacher", mensualisation_id: M1 });
  const { gc, appels } = fauxGc(PAIEMENTS);
  const r = await traiterLot(deps(b, gc), ORG, [
    evt("EV1", "payments", "failed", { payment: "PMX" }),
    evt("EV2", "payments", "confirmed", { payment: "PM1" }),
    evt("EV3", "payments", "confirmed", { payment: "PM3" }),
    evt("EV4", "instalment_schedules", "created", { instalment_schedule: SCHEDULE }),
  ]);
  assertEquals(appels, []);
  // EV2 : :rejeu redemandé, dédoublonné en base (nouveau:false) ; EV3 : paiement déjà rattaché, :rejeu appliqué.
  assertEquals(r, { echec: false, traites: 3, ignores: 1 });
  assertEquals(b.appels.filter((a) => a.nom === "appliquer" && a.args.id === "EV2:rejeu").length, 1);
  assertEquals(b.evenements.get(`${ORG}/EV2:rejeu`)?.effet, "echeance_confirmee");
  assertEquals(b.evenements.get(`${ORG}/EV3:rejeu`)?.effet, "echeance_confirmee");
  assertEquals(b.echeances[2].etat, "confirmee");
});

Deno.test("lot : plus long que le délai du lot ⇒ 500, et la représentation va plus loin", async () => {
  const b = fausseBase();
  let t = 0;
  const etrangers: Paiement[] = [1, 2, 3, 4, 5].map((i) => ({ id: `PX${i}`, charge_date: "2027-01-22", amount: 100, instalmentScheduleId: null }));
  const { gc, appels } = fauxGc(etrangers, { avance: () => (t += 400) });
  const lot = etrangers.map((p, i) => evt(`EV${i + 1}`, "payments", "failed", { payment: p.id }));
  const options = () => ({ maintenant: () => t, debut: t, delaiLotMs: 1000, budgetMs: 1000 });

  const r1 = await traiterLot(deps(b, gc, options()), ORG, lot);
  assertEquals(r1.echec, true);
  const classes1 = [...b.evenements.values()].filter((e) => e.effet === "paiement_etranger").length;
  assert(classes1 > 0 && classes1 < 5, `premier envoi : ${classes1} classés`);
  assertEquals(b.evenements.size, classes1);

  const avant = appels.length;
  const r2 = await traiterLot(deps(b, gc, options()), ORG, lot);
  const classes2 = [...b.evenements.values()].filter((e) => e.effet === "paiement_etranger").length;
  assert(classes2 > classes1, `représentation : ${classes2} classés, pas plus que ${classes1}`);
  // Les événements déjà classés ne coûtent aucun appel GoCardless.
  assertEquals(appels.length - avant, classes2 - classes1);
  assertEquals(r2, { echec: false, traites: 0, ignores: 5 });
});

Deno.test("lot : délai du lot borne aussi la base (appel qui ne répond pas)", async () => {
  const b = fausseBase();
  const debut = Date.now();
  const d = deps(b, null, { appliquer: () => new Promise(() => {}), delaiLotMs: 50 });
  const r = await traiterLot(d, ORG, [evt("EV1", "payments", "confirmed", { payment: "PM1" }), evt("EV2", "payments", "confirmed")]);
  assertEquals(r.echec, true);
  assert(Date.now() - debut < 1000);
});

Deno.test("lot : metadata d'échéancier à l'organisation, identifiant de mensualisation mal formé ⇒ ignoré, ni 500 ni étranger", async () => {
  const b = fausseBase();
  const { gc } = fauxGc(PAIEMENTS, { metadata: { [SCHEDULE]: { org_id: ORG.toUpperCase(), mensualisation_id: "pas-un-uuid" } } });
  const d = deps(b, gc);
  const r = await traiterLot(d, ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 0, ignores: 1 });
  assertEquals(b.evenements.get(`${ORG}/EV1`)?.effet, "paiement_inconnu");
  assert(!b.appels.some((a) => a.nom === "classer" || (a.nom === "trouver" && a.args.champ === "id")));
  assertEquals(d.finalises, []);
});

Deno.test("lot : metadata.org_id en majuscules reconnue comme l'organisation", async () => {
  const b = fausseBase();
  avecMensualisation(b);
  b.mensualisations[0].gc_instalment_schedule_id = null;
  const { gc } = fauxGc(PAIEMENTS, { metadata: { [SCHEDULE]: { org_id: ORG.toUpperCase(), mensualisation_id: M1 } } });
  const d = deps(b, gc, {
    finaliser: (id) => {
      d.finalises.push(id);
      b.mensualisations[0].gc_instalment_schedule_id = SCHEDULE;
      return Promise.resolve({ ok: true, etat: "active" });
    },
  });
  const r = await traiterLot(d, ORG, [evt("EV1", "payments", "confirmed", { payment: "PM2" })]);
  assertEquals(r, { echec: false, traites: 1, ignores: 0 });
  assertEquals(d.finalises, [M1]);
});

// ── Appariement (module pur) ──

const ECH = [
  { rang: 1, date_prevue: "2027-01-22", montant_centimes: 1777, gc_payment_id: null },
  { rang: 2, date_prevue: "2027-02-10", montant_centimes: 1775, gc_payment_id: null },
  { rang: 3, date_prevue: "2027-03-10", montant_centimes: 1775, gc_payment_id: null },
];

Deno.test("apparier : date décalée par GoCardless ⇒ par rang, montants égaux", () => {
  const r = apparier(ECH, [
    { id: "PM3", charge_date: "2027-03-11", amount: 1775 },
    { id: "PM1", charge_date: "2027-01-22", amount: 1777 },
    { id: "PM2", charge_date: "2027-02-11", amount: 1775 },
  ]);
  assertEquals(r, { paires: [{ rang: 1, payment_id: "PM1" }, { rang: 2, payment_id: "PM2" }, { rang: 3, payment_id: "PM3" }], ambigus: [] });
});

Deno.test("apparier : jamais un montant différent", () => {
  const r = apparier(ECH, [
    { id: "PM1", charge_date: "2027-01-22", amount: 1777 },
    { id: "PM2", charge_date: "2027-02-11", amount: 9999 },
    { id: "PM3", charge_date: "2027-03-11", amount: 1775 },
  ]);
  assertEquals(r, { paires: [{ rang: 1, payment_id: "PM1" }], ambigus: ["PM2", "PM3"] });
});

Deno.test("apparier : échéances déjà rattachées laissées, paiement déjà rattaché non réutilisé", () => {
  const r = apparier(
    [{ ...ECH[0], gc_payment_id: "PM1" }, ECH[1], ECH[2]],
    [
      { id: "PM1", charge_date: "2027-01-22", amount: 1777 },
      { id: "PM2", charge_date: "2027-02-10", amount: 1775 },
      { id: "PM3", charge_date: "2027-03-10", amount: 1775 },
    ],
  );
  assertEquals(r, { paires: [{ rang: 2, payment_id: "PM2" }, { rang: 3, payment_id: "PM3" }], ambigus: [] });
});
