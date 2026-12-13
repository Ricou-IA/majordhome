// deno test --node-modules-dir=none --allow-env supabase/functions/_shared/gocardless.test.ts  (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// Client GoCardless avec un fetch simulé : jamais de réseau réel.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { creerGocardless, signatureWebhookValide } from "./gocardless.ts";

const TOKEN = "sandbox_SECRET_TOKEN_123";

type Appel = { url: string; method: string; headers: Record<string, string>; body: unknown };

function faux(reponses: Array<{ status: number; body?: unknown } | Error>) {
  const appels: Appel[] = [];
  let i = 0;
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    h.forEach((v, k) => (headers[k.toLowerCase()] = v));
    appels.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const r = reponses[Math.min(i++, reponses.length - 1)];
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status }));
  }) as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl });
  return { gc, appels };
}

function verifierEntetes(a: Appel, post: boolean) {
  assertEquals(a.headers["authorization"], `Bearer ${TOKEN}`);
  assertEquals(a.headers["gocardless-version"], "2015-07-06");
  assertEquals(a.headers["content-type"], "application/json");
  if (post) assert(a.headers["idempotency-key"], "Idempotency-Key attendu sur un POST");
  else assertEquals(a.headers["idempotency-key"], undefined);
}

Deno.test("environnement : base live", async () => {
  const appels: string[] = [];
  const gc = creerGocardless({
    accessToken: TOKEN,
    environment: "live",
    fetchImpl: ((u: string) => {
      appels.push(String(u));
      return Promise.resolve(new Response(JSON.stringify({ mandates: { status: "active" } }), { status: 200 }));
    }) as unknown as typeof fetch,
  });
  await gc.lireMandat("MD1");
  assertEquals(appels[0], "https://api.gocardless.com/mandates/MD1");
});

Deno.test("creerDemandeMandat", async () => {
  const { gc, appels } = faux([{ status: 201, body: { billing_requests: { id: "BRQ1" } } }]);
  const r = await gc.creerDemandeMandat({ metadata: { contrat: "c1" }, idempotencyKey: "k1" });
  assertEquals(r, { ok: true, data: { id: "BRQ1" } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/billing_requests");
  assertEquals(appels[0].method, "POST");
  verifierEntetes(appels[0], true);
  assertEquals(appels[0].headers["idempotency-key"], "k1");
  assertEquals(appels[0].body, {
    billing_requests: { mandate_request: { scheme: "sepa_core", currency: "EUR" }, metadata: { contrat: "c1" } },
  });
});

Deno.test("metadata de plus de 3 clés : refusé sans réseau", async () => {
  const { gc, appels } = faux([{ status: 201, body: {} }]);
  const r = await gc.creerDemandeMandat({ metadata: { a: "1", b: "2", c: "3", d: "4" }, idempotencyKey: "k" });
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 0);
    assertEquals(r.code, "metadata_invalide");
  }
  assertEquals(appels.length, 0);
});

Deno.test("creerParcours", async () => {
  const { gc, appels } = faux([{
    status: 201,
    body: { billing_request_flows: { id: "BRF1", authorisation_url: "https://pay.gocardless.com/flow/BRF1", expires_at: "2026-12-20T10:00:00Z" } },
  }]);
  const r = await gc.creerParcours({
    billingRequestId: "BRQ1",
    redirectUri: "https://x/ok",
    exitUri: "https://x/ko",
    client: { given_name: "Anne", family_name: "Durand", email: "a@d.fr" },
    idempotencyKey: "k2",
  });
  assertEquals(r, {
    ok: true,
    data: { id: "BRF1", authorisation_url: "https://pay.gocardless.com/flow/BRF1", expires_at: "2026-12-20T10:00:00Z" },
  });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/billing_request_flows");
  assertEquals(appels[0].method, "POST");
  verifierEntetes(appels[0], true);
  assertEquals(appels[0].body, {
    billing_request_flows: {
      redirect_uri: "https://x/ok",
      exit_uri: "https://x/ko",
      lock_currency: true,
      language: "fr",
      prefilled_customer: { given_name: "Anne", family_name: "Durand", email: "a@d.fr" },
      links: { billing_request: "BRQ1" },
    },
  });
});

Deno.test("creerParcours : un nom ou une adresse vide n'est pas pré-rempli ; tout vide ⇒ pas de prefilled_customer", async () => {
  const corps = async (client: { given_name: string; family_name: string; email: string }) => {
    const { gc, appels } = faux([{
      status: 201,
      body: { billing_request_flows: { id: "BRF1", authorisation_url: "https://pay.gocardless.com/flow/BRF1", expires_at: "" } },
    }]);
    await gc.creerParcours({ billingRequestId: "BRQ1", redirectUri: "a", exitUri: "b", client, idempotencyKey: "k" });
    return (appels[0].body as Record<string, Record<string, unknown>>).billing_request_flows;
  };
  assertEquals((await corps({ given_name: "", family_name: "  Durand ", email: "a@d.fr" })).prefilled_customer, {
    family_name: "Durand", email: "a@d.fr",
  });
  assertEquals((await corps({ given_name: "Anne", family_name: "   ", email: "" })).prefilled_customer, { given_name: "Anne" });
  const sansRien = await corps({ given_name: " ", family_name: "", email: "  " });
  assertEquals("prefilled_customer" in sansRien, false);
});

Deno.test("creerParcours : 409 d'idempotence rendu tel quel (pas de relecture documentée)", async () => {
  const { gc, appels } = faux([{
    status: 409,
    body: { error: { type: "invalid_api_usage", code: 409, message: "conflit", errors: [{ reason: "idempotent_creation_conflict", message: "m", links: { conflicting_resource_id: "BRF9" } }] } },
  }]);
  const r = await gc.creerParcours({
    billingRequestId: "BRQ1", redirectUri: "a", exitUri: "b",
    client: { given_name: "A", family_name: "B", email: "c@d.fr" }, idempotencyKey: "k",
  });
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 409);
    assertEquals(r.code, "idempotent_creation_conflict");
  }
  assertEquals(appels.length, 1);
});

Deno.test("lireDemande", async () => {
  const { gc, appels } = faux([{
    status: 200,
    body: { billing_requests: { status: "fulfilled", links: { customer: "CU1", mandate_request_mandate: "MD1" } } },
  }]);
  const r = await gc.lireDemande("BRQ1");
  assertEquals(r, { ok: true, data: { status: "fulfilled", mandateId: "MD1", customerId: "CU1" } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/billing_requests/BRQ1");
  assertEquals(appels[0].method, "GET");
  assertEquals(appels[0].body, undefined);
  verifierEntetes(appels[0], false);
});

Deno.test("lireDemande : liens absents => null", async () => {
  const { gc } = faux([{ status: 200, body: { billing_requests: { status: "pending" } } }]);
  const r = await gc.lireDemande("BRQ1");
  assertEquals(r, { ok: true, data: { status: "pending", mandateId: null, customerId: null } });
});

Deno.test("lireMandat", async () => {
  const { gc, appels } = faux([{ status: 200, body: { mandates: { status: "active", next_possible_charge_date: "2026-12-22" } } }]);
  const r = await gc.lireMandat("MD1");
  assertEquals(r, { ok: true, data: { status: "active", next_possible_charge_date: "2026-12-22" } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/mandates/MD1");
  assertEquals(appels[0].method, "GET");
  verifierEntetes(appels[0], false);
});

Deno.test("creerEcheancier", async () => {
  const { gc, appels } = faux([{ status: 201, body: { instalment_schedules: { id: "IS1", status: "creation_pending" } } }]);
  const longNom = "N".repeat(150);
  const r = await gc.creerEcheancier({
    mandateId: "MD1",
    name: longNom,
    totalCentimes: 12000,
    echeances: [{ date: "2027-01-05", montantCentimes: 6000 }, { date: "2027-02-05", montantCentimes: 6000 }],
    metadata: { contrat: "c1", annee: "2027" },
    idempotencyKey: "k3",
  });
  assertEquals(r, { ok: true, data: { id: "IS1", status: "creation_pending" } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/instalment_schedules/create_with_dates");
  assertEquals(appels[0].method, "POST");
  verifierEntetes(appels[0], true);
  assertEquals(appels[0].body, {
    instalment_schedules: {
      name: "N".repeat(100),
      total_amount: 12000,
      currency: "EUR",
      instalments: [{ charge_date: "2027-01-05", amount: 6000 }, { charge_date: "2027-02-05", amount: 6000 }],
      retry_if_possible: false,
      metadata: { contrat: "c1", annee: "2027" },
      links: { mandate: "MD1" },
    },
  });
});

Deno.test("creerEcheancier : 409 => relit la ressource en conflit (error.links)", async () => {
  const { gc, appels } = faux([
    { status: 409, body: { error: { code: 409, message: "x", links: { conflicting_resource_id: "IS7" }, errors: [{ reason: "idempotent_creation_conflict", message: "x" }] } } },
    { status: 200, body: { instalment_schedules: { id: "IS7", status: "active" } } },
  ]);
  const r = await gc.creerEcheancier({
    mandateId: "MD1", name: "n", totalCentimes: 100, echeances: [{ date: "2027-01-05", montantCentimes: 100 }],
    metadata: {}, idempotencyKey: "k",
  });
  assertEquals(r, { ok: true, data: { id: "IS7", status: "active" } });
  assertEquals(appels.length, 2);
  assertEquals(appels[1].url, "https://api-sandbox.gocardless.com/instalment_schedules/IS7");
  assertEquals(appels[1].method, "GET");
});

Deno.test("creerEcheancier : 409 avec conflicting_resource_id dans errors[0].links", async () => {
  const { gc, appels } = faux([
    { status: 409, body: { error: { errors: [{ reason: "idempotent_creation_conflict", links: { conflicting_resource_id: "IS8" } }] } } },
    { status: 200, body: { instalment_schedules: { id: "IS8", status: "active" } } },
  ]);
  const r = await gc.creerEcheancier({
    mandateId: "MD1", name: "n", totalCentimes: 100, echeances: [{ date: "2027-01-05", montantCentimes: 100 }],
    metadata: {}, idempotencyKey: "k",
  });
  assertEquals(r, { ok: true, data: { id: "IS8", status: "active" } });
  assertEquals(appels[1].url, "https://api-sandbox.gocardless.com/instalment_schedules/IS8");
});

Deno.test("creerDemandeMandat : 409 => relit la demande en conflit", async () => {
  const { gc, appels } = faux([
    { status: 409, body: { error: { code: "idempotent_creation_conflict", links: { conflicting_resource_id: "BRQ5" } } } },
    { status: 200, body: { billing_requests: { id: "BRQ5", status: "pending" } } },
  ]);
  const r = await gc.creerDemandeMandat({ metadata: {}, idempotencyKey: "k" });
  assertEquals(r, { ok: true, data: { id: "BRQ5" } });
  assertEquals(appels[1].url, "https://api-sandbox.gocardless.com/billing_requests/BRQ5");
});

Deno.test("409 d'un autre type : échec", async () => {
  const { gc } = faux([{ status: 409, body: { error: { message: "autre", errors: [{ reason: "mandate_is_inactive" }] } } }]);
  const r = await gc.creerDemandeMandat({ metadata: {}, idempotencyKey: "k" });
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.status, 409);
});

Deno.test("lireEcheancier", async () => {
  const { gc, appels } = faux([{
    status: 200,
    body: { instalment_schedules: { status: "active", links: { payments: ["PM1", "PM2"] } } },
  }]);
  const r = await gc.lireEcheancier("IS1");
  assertEquals(r, { ok: true, data: { status: "active", paymentIds: ["PM1", "PM2"], metadata: {} } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/instalment_schedules/IS1");
  assertEquals(appels[0].method, "GET");
  verifierEntetes(appels[0], false);
});

Deno.test("lireEcheancier : pas de paiements => liste vide", async () => {
  const { gc } = faux([{ status: 200, body: { instalment_schedules: { status: "creation_pending", links: {} } } }]);
  const r = await gc.lireEcheancier("IS1");
  assertEquals(r, { ok: true, data: { status: "creation_pending", paymentIds: [], metadata: {} } });
});

Deno.test("lireEcheancier : metadata rendue, valeurs texte seulement", async () => {
  const { gc } = faux([{
    status: 200,
    body: { instalment_schedules: { status: "active", links: {}, metadata: { mensualisation_id: "m1", org_id: "o1", n: 3, x: null } } },
  }]);
  const r = await gc.lireEcheancier("IS1");
  assertEquals(r, { ok: true, data: { status: "active", paymentIds: [], metadata: { mensualisation_id: "m1", org_id: "o1" } } });
  const { gc: gc2 } = faux([{ status: 200, body: { instalment_schedules: { status: "active", metadata: ["x"] } } }]);
  assertEquals(await gc2.lireEcheancier("IS1"), { ok: true, data: { status: "active", paymentIds: [], metadata: {} } });
});

Deno.test("lirePaiement", async () => {
  const { gc, appels } = faux([{
    status: 200,
    body: { payments: { status: "confirmed", charge_date: "2027-01-05", amount: 6000, links: { instalment_schedule: "IS1" } } },
  }]);
  const r = await gc.lirePaiement("PM1");
  assertEquals(r, { ok: true, data: { status: "confirmed", charge_date: "2027-01-05", amount: 6000, instalmentScheduleId: "IS1" } });
  assertEquals(appels[0].url, "https://api-sandbox.gocardless.com/payments/PM1");
  assertEquals(appels[0].method, "GET");
  verifierEntetes(appels[0], false);
});

Deno.test("500 : échec sans exception, jeton absent du message", async () => {
  const { gc } = faux([{ status: 500, body: { error: { message: "boom", code: 500 } } }]);
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 500);
    assert(!r.message.includes(TOKEN));
  }
});

Deno.test("500 avec corps non JSON : échec sans exception", async () => {
  const fetchImpl = (() => Promise.resolve(new Response("<html>oups</html>", { status: 502 }))) as unknown as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl });
  const r = await gc.lirePaiement("PM1");
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.status, 502);
});

Deno.test("erreur réseau : code reseau, jeton absent du message", async () => {
  const { gc } = faux([new Error(`connexion refusée avec Bearer ${TOKEN}`)]);
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 0);
    assertEquals(r.code, "reseau");
    assert(!r.message.includes(TOKEN));
  }
});

Deno.test("réponse 200 sans enveloppe : échec propre, sans exception", async () => {
  const { gc } = faux([{ status: 200, body: { autre: 1 } }]);
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
});

Deno.test("délai : l'abandon à l'échéance rend reseau / délai dépassé", async () => {
  const fetchImpl = ((_u: string, init?: RequestInit) =>
    new Promise((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl, timeoutMs: 20 });
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 0);
    assertEquals(r.code, "reseau");
    assertStringIncludes(r.message, "délai dépassé");
  }
});

Deno.test("lecture du corps interrompue sur un 2xx : reseau (réessayable)", async () => {
  const fetchImpl = (() =>
    Promise.resolve({ status: 201, text: () => Promise.reject(new Error(`coupure ${TOKEN}`)) } as unknown as Response)) as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl });
  const r = await gc.creerDemandeMandat({ metadata: {}, idempotencyKey: "k" });
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 0);
    assertEquals(r.code, "reseau");
    assert(!r.message.includes(TOKEN));
  }
});

Deno.test("corps abandonné par le délai pendant la lecture : reseau", async () => {
  const fetchImpl = ((_u: string, init?: RequestInit) =>
    Promise.resolve({
      status: 200,
      text: () =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
        }),
    } as unknown as Response)) as unknown as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl, timeoutMs: 20 });
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.code, "reseau");
    assertStringIncludes(r.message, "délai dépassé");
  }
});

async function code2xx(body: unknown, appel: (gc: ReturnType<typeof creerGocardless>) => Promise<{ ok: boolean }>) {
  const { gc } = faux([{ status: 200, body }]);
  const r = await appel(gc) as { ok: boolean; code?: string; status?: number };
  assertEquals(r.ok, false);
  assertEquals(r.code, "reponse_invalide");
  assert(r.status === 200);
}

Deno.test("2xx incomplet : reponse_invalide, jamais « undefined » ni NaN", async () => {
  const flux = { client: { given_name: "A", family_name: "B", email: "c@d.fr" } };
  await code2xx({ billing_requests: {} }, (gc) => gc.creerDemandeMandat({ metadata: {}, idempotencyKey: "k" }));
  await code2xx({ billing_request_flows: { id: "F1" } }, (gc) =>
    gc.creerParcours({ billingRequestId: "B", redirectUri: "a", exitUri: "b", idempotencyKey: "k", ...flux }));
  await code2xx({ billing_request_flows: { authorisation_url: "u" } }, (gc) =>
    gc.creerParcours({ billingRequestId: "B", redirectUri: "a", exitUri: "b", idempotencyKey: "k", ...flux }));
  await code2xx({ instalment_schedules: { status: "active" } }, (gc) =>
    gc.creerEcheancier({ mandateId: "M", name: "n", totalCentimes: 100, echeances: [{ date: "2027-01-05", montantCentimes: 100 }], metadata: {}, idempotencyKey: "k" }));
  await code2xx({ instalment_schedules: { id: "I" } }, (gc) =>
    gc.creerEcheancier({ mandateId: "M", name: "n", totalCentimes: 100, echeances: [{ date: "2027-01-05", montantCentimes: 100 }], metadata: {}, idempotencyKey: "k" }));
  await code2xx({ billing_requests: { links: {} } }, (gc) => gc.lireDemande("B"));
  await code2xx({ mandates: {} }, (gc) => gc.lireMandat("M"));
  await code2xx({ instalment_schedules: {} }, (gc) => gc.lireEcheancier("I"));
  await code2xx({ payments: { charge_date: "2027-01-05", amount: 100 } }, (gc) => gc.lirePaiement("P"));
  await code2xx({ payments: { status: "s", amount: 100 } }, (gc) => gc.lirePaiement("P"));
  await code2xx({ payments: { status: "s", charge_date: "2027-01-05" } }, (gc) => gc.lirePaiement("P"));
  await code2xx({ payments: { status: "s", charge_date: "2027-01-05", amount: "12.5" } }, (gc) => gc.lirePaiement("P"));
});

Deno.test("2xx sans corps JSON : reponse_invalide", async () => {
  const fetchImpl = (() => Promise.resolve(new Response("pas du json", { status: 200 }))) as unknown as typeof fetch;
  const gc = creerGocardless({ accessToken: TOKEN, environment: "sandbox", fetchImpl });
  const r = await gc.lireMandat("MD1");
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.code, "reponse_invalide");
});

Deno.test("creerEcheancier : montants invalides refusés sans réseau", async () => {
  const cas: Array<[number, number[]]> = [
    [0, [0]],
    [-100, [-100]],
    [100.5, [100.5]],
    [100, [50, 49]],
    [100, [50, 60]],
    [100, [100, 0]],
    [100, [150, -50]],
    [100, []],
  ];
  for (const [total, montants] of cas) {
    const { gc, appels } = faux([{ status: 201, body: {} }]);
    const r = await gc.creerEcheancier({
      mandateId: "M", name: "n", totalCentimes: total,
      echeances: montants.map((m, i) => ({ date: `2027-0${i + 1}-05`, montantCentimes: m })),
      metadata: {}, idempotencyKey: "k",
    });
    assertEquals(r.ok, false);
    if (!r.ok) {
      assertEquals(r.status, 0);
      assertEquals(r.code, "echeancier_invalide");
    }
    assertEquals(appels.length, 0);
  }
});

async function hmacHex(corps: string, secret: string): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(corps)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.test("signatureWebhookValide", async () => {
  const corps = '{"events":[{"id":"EV1"}]}';
  const secret = "whsec";
  const bonne = await hmacHex(corps, secret);
  assertEquals(await signatureWebhookValide(corps, bonne, secret), true);
  assertEquals(await signatureWebhookValide(corps, bonne.toUpperCase(), secret), true);
  const alteree = (bonne[0] === "a" ? "b" : "a") + bonne.slice(1);
  assertEquals(await signatureWebhookValide(corps, alteree, secret), false);
  assertEquals(await signatureWebhookValide(corps + " ", bonne, secret), false);
  assertEquals(await signatureWebhookValide(corps, bonne, ""), false);
  assertEquals(await signatureWebhookValide(corps, "", secret), false);
  assertEquals(await signatureWebhookValide(corps, "zz", secret), false);
  assertEquals(await signatureWebhookValide(corps, "x".repeat(64), secret), false);
  assertEquals(await signatureWebhookValide(corps, bonne.slice(0, 62), secret), false);
});
