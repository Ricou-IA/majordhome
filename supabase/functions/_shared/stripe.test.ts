// deno test --node-modules-dir=none --allow-env supabase/functions/_shared/stripe.test.ts  (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// Client Stripe avec un fetch simulé : jamais de réseau réel.
import { assert, assertEquals } from "jsr:@std/assert@1";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { clientStripeOrg, creerStripe, modeDeLaCle, signatureStripeValide, STRIPE_API_VERSION } from "./stripe.ts";

const CLE = "rk_test_abcdefghij";
const ORG = "11111111-1111-4111-8111-111111111111";
const M = "22222222-2222-4222-8222-222222222222";
const E = "33333333-3333-4333-8333-333333333333";

type Appel = { url: string; method: string; headers: Record<string, string>; body: string };

function fauxFetch(status: number, corps?: unknown, opts: { brut?: string } = {}) {
  const appels: Appel[] = [];
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    appels.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string>) },
      body: init?.body === undefined || init?.body === null ? "" : String(init.body),
    });
    const texte = opts.brut ?? (corps === undefined ? null : JSON.stringify(corps));
    return Promise.resolve(new Response(texte, { status }));
  }) as typeof fetch;
  return { appels, fetchImpl };
}

async function hmacHex(secret: string, charge: string): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(charge)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function entetesGet(a: Appel) {
  assertEquals(a.method, "GET");
  assertEquals(a.headers["Authorization"], `Bearer ${CLE}`);
  assertEquals(a.headers["Stripe-Version"], "2026-09-30.endive");
  assertEquals(a.headers["Idempotency-Key"], undefined);
  assertEquals(a.headers["Content-Type"], undefined);
  assertEquals(a.body, "");
}

function entetesPost(a: Appel, cle: string) {
  assertEquals(a.method, "POST");
  assertEquals(a.headers["Authorization"], `Bearer ${CLE}`);
  assertEquals(a.headers["Stripe-Version"], "2026-09-30.endive");
  assertEquals(a.headers["Content-Type"], "application/x-www-form-urlencoded");
  assertEquals(a.headers["Idempotency-Key"], cle);
}

Deno.test("version d'API fixée", () => {
  assertEquals(STRIPE_API_VERSION, "2026-09-30.endive");
});

Deno.test("creerPaiement : hors session, configuration dédiée, jamais payment_method_types", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "pi_1", status: "processing" });
  const s = creerStripe({ cleRestreinte: "rk_test_abcdefghij", fetchImpl });
  const r = await s.creerPaiement({
    customerId: "cus_1",
    paymentMethodId: "pm_1",
    mandateId: "mandate_1",
    paymentMethodConfiguration: "pmc_1",
    montantCentimes: 1775,
    description: "Entretien 2027 — échéance 3/12 — contrat CTR-00457",
    metadata: { org_id: ORG, mensualisation_id: M, echeance_id: E },
    idempotencyKey: `mens-echeance-${E}`,
  });
  assertEquals(r, { ok: true, data: { id: "pi_1", status: "processing" } });
  const a = appels[0];
  assertEquals(a.url, "https://api.stripe.com/v1/payment_intents");
  assertEquals(a.method, "POST");
  assertEquals(a.headers["Authorization"], "Bearer rk_test_abcdefghij");
  assertEquals(a.headers["Stripe-Version"], "2026-09-30.endive");
  assertEquals(a.headers["Content-Type"], "application/x-www-form-urlencoded");
  assertEquals(a.headers["Idempotency-Key"], `mens-echeance-${E}`);
  assertEquals(Object.fromEntries(new URLSearchParams(a.body)), {
    amount: "1775",
    currency: "eur",
    customer: "cus_1",
    payment_method: "pm_1",
    mandate: "mandate_1",
    off_session: "true",
    confirm: "true",
    payment_method_configuration: "pmc_1",
    "automatic_payment_methods[enabled]": "true",
    "automatic_payment_methods[allow_redirects]": "never",
    description: "Entretien 2027 — échéance 3/12 — contrat CTR-00457",
    "metadata[org_id]": ORG,
    "metadata[mensualisation_id]": M,
    "metadata[echeance_id]": E,
  });
  assert(!a.body.includes("payment_method_types"));
});

Deno.test("creerPaiement : corps encodé par encodeURIComponent (crochets et accents)", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "pi_1", status: "processing" });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  await s.creerPaiement({
    customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
    montantCentimes: 1775, description: "a b&c=é", metadata: { org_id: ORG }, idempotencyKey: "k",
  });
  assert(appels[0].body.includes(`metadata%5Borg_id%5D=${ORG}`));
  assert(appels[0].body.includes(`description=${encodeURIComponent("a b&c=é")}`));
});

Deno.test("creerPaiement : montant non entier ou nul ⇒ montant_invalide, aucun appel", async () => {
  for (const montant of [17.5, 0, -100]) {
    const { appels, fetchImpl } = fauxFetch(200, { id: "pi_1", status: "processing" });
    const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
    const r = await s.creerPaiement({
      customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
      montantCentimes: montant, description: "x", metadata: {}, idempotencyKey: "k",
    });
    assert(!r.ok);
    assertEquals(r.status, 0);
    assertEquals(r.code, "montant_invalide");
    assertEquals(appels.length, 0);
  }
});

Deno.test("creerSessionMandat : mode setup, configuration dédiée, jamais payment_method_types", async () => {
  const { appels, fetchImpl } = fauxFetch(200, {
    id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expires_at: 1800086400, livemode: false,
  });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  const r = await s.creerSessionMandat({
    customerId: "cus_1",
    paymentMethodConfiguration: "pmc_1",
    successUrl: "https://app.exemple.fr/mensualisation/jeton?retour=1",
    cancelUrl: "https://app.exemple.fr/mensualisation/jeton",
    metadata: { mensualisation_id: M },
    idempotencyKey: `mens-session-${M}`,
  });
  assertEquals(r, {
    ok: true,
    data: { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expiresAt: 1800086400, livemode: false },
  });
  const a = appels[0];
  assertEquals(a.url, "https://api.stripe.com/v1/checkout/sessions");
  entetesPost(a, `mens-session-${M}`);
  assertEquals(Object.fromEntries(new URLSearchParams(a.body)), {
    mode: "setup",
    currency: "eur",
    customer: "cus_1",
    payment_method_configuration: "pmc_1",
    success_url: "https://app.exemple.fr/mensualisation/jeton?retour=1",
    cancel_url: "https://app.exemple.fr/mensualisation/jeton",
    locale: "fr",
    "metadata[mensualisation_id]": M,
    "setup_intent_data[metadata][mensualisation_id]": M,
  });
  assert(!a.body.includes("payment_method_types"));
});

Deno.test("creerSessionMandat : réponse sans url ⇒ reponse_invalide", async () => {
  const { fetchImpl } = fauxFetch(200, { id: "cs_1", expires_at: 1800086400, livemode: false });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  const r = await s.creerSessionMandat({
    customerId: "cus_1", paymentMethodConfiguration: "pmc_1", successUrl: "https://a/x?retour=1", cancelUrl: "https://a/x",
    metadata: { mensualisation_id: M }, idempotencyKey: "k",
  });
  assert(!r.ok);
  assertEquals(r.code, "reponse_invalide");
});

Deno.test("creerClient : e-mail, nom, langue fr, métadonnées, clé reçue", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "cus_1" });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  const r = await s.creerClient({
    email: "client@exemple.fr", nom: "Jeanne Dupont", metadata: { org_id: ORG, mensualisation_id: M },
    idempotencyKey: `mens-client-${M}`,
  });
  assertEquals(r, { ok: true, data: { id: "cus_1" } });
  const a = appels[0];
  assertEquals(a.url, "https://api.stripe.com/v1/customers");
  entetesPost(a, `mens-client-${M}`);
  assertEquals(Object.fromEntries(new URLSearchParams(a.body)), {
    email: "client@exemple.fr",
    name: "Jeanne Dupont",
    "preferred_locales[0]": "fr",
    "metadata[org_id]": ORG,
    "metadata[mensualisation_id]": M,
  });
  assert(!a.body.includes("payment_method_types"));
});

Deno.test("lireSession : GET, champs rendus", async () => {
  const { appels, fetchImpl } = fauxFetch(200, {
    id: "cs_1", status: "complete", mode: "setup", setup_intent: "seti_1", customer: "cus_1",
    metadata: { mensualisation_id: M }, livemode: false,
  });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  const r = await s.lireSession("cs_1");
  assertEquals(r, {
    ok: true,
    data: { id: "cs_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: M, livemode: false },
  });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/checkout/sessions/cs_1");
  entetesGet(appels[0]);
});

Deno.test("lireSession : champs facultatifs absents ⇒ null", async () => {
  const { fetchImpl } = fauxFetch(200, { id: "cs_1", status: "open", mode: "setup", livemode: true });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireSession("cs_1");
  assertEquals(r, {
    ok: true,
    data: { id: "cs_1", status: "open", mode: "setup", setupIntentId: null, customerId: null, mensualisationId: null, livemode: true },
  });
});

Deno.test("lireSetupIntent : GET, champs rendus", async () => {
  const { appels, fetchImpl } = fauxFetch(200, {
    id: "seti_1", status: "succeeded", customer: "cus_1", payment_method: "pm_1", mandate: "mandate_1",
  });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireSetupIntent("seti_1");
  assertEquals(r, { ok: true, data: { status: "succeeded", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/setup_intents/seti_1");
  entetesGet(appels[0]);
});

Deno.test("lireMoyenPaiement : GET, type rendu", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "pm_1", type: "sepa_debit" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireMoyenPaiement("pm_1");
  assertEquals(r, { ok: true, data: { type: "sepa_debit" } });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/payment_methods/pm_1");
  entetesGet(appels[0]);
});

Deno.test("lireMandat : GET, statut rendu", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "mandate_1", status: "active" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireMandat("mandate_1");
  assertEquals(r, { ok: true, data: { status: "active" } });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/mandates/mandate_1");
  entetesGet(appels[0]);
});

Deno.test("listerPaiementsClient : URL exacte, echeanceId lu, complet selon has_more", async () => {
  const { appels, fetchImpl } = fauxFetch(200, {
    object: "list",
    has_more: true,
    data: [
      { id: "pi_1", status: "succeeded", metadata: { echeance_id: E } },
      { id: "pi_2", status: "processing", metadata: {} },
    ],
  });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).listerPaiementsClient("cus_1");
  assertEquals(r, {
    ok: true,
    data: {
      paiements: [
        { id: "pi_1", status: "succeeded", echeanceId: E },
        { id: "pi_2", status: "processing", echeanceId: null },
      ],
      complet: false,
    },
  });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/payment_intents?customer=cus_1&limit=100");
  entetesGet(appels[0]);

  const { fetchImpl: f2 } = fauxFetch(200, { object: "list", has_more: false, data: [] });
  const r2 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f2 }).listerPaiementsClient("cus_1");
  assertEquals(r2, { ok: true, data: { paiements: [], complet: true } });
});

Deno.test("listerPaiementsClient : creeDepuis ⇒ filtre created[gte] (secondes entières) ; valeur invalide ignorée", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { object: "list", has_more: false, data: [] });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  await s.listerPaiementsClient("cus_1", { creeDepuis: 1_801_008_000 });
  assertEquals(appels[0].url, "https://api.stripe.com/v1/payment_intents?customer=cus_1&limit=100&created%5Bgte%5D=1801008000");
  await s.listerPaiementsClient("cus_1", { creeDepuis: -5 });
  await s.listerPaiementsClient("cus_1", { creeDepuis: 1.5 });
  assertEquals(appels[1].url, "https://api.stripe.com/v1/payment_intents?customer=cus_1&limit=100");
  assertEquals(appels[2].url, "https://api.stripe.com/v1/payment_intents?customer=cus_1&limit=100");
});

Deno.test("listerPaiementsClient : data absent ⇒ reponse_invalide", async () => {
  const { fetchImpl } = fauxFetch(200, { object: "list", has_more: false });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).listerPaiementsClient("cus_1");
  assert(!r.ok);
  assertEquals(r.code, "reponse_invalide");
});

Deno.test("erreur 402 : code, type et paymentIntentId", async () => {
  const { fetchImpl } = fauxFetch(402, {
    error: { type: "card_error", code: "debit_not_authorized", message: "Refusé", payment_intent: { id: "pi_9" } },
  });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerPaiement({
    customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
    montantCentimes: 1775, description: "x", metadata: {}, idempotencyKey: "k",
  });
  assert(!r.ok);
  assertEquals(
    { status: r.status, code: r.code, type: r.type, paymentIntentId: r.paymentIntentId },
    { status: 402, code: "debit_not_authorized", type: "card_error", paymentIntentId: "pi_9" },
  );
});

Deno.test("erreur HTTP sans code : type puis http_<status>", async () => {
  const { fetchImpl } = fauxFetch(400, { error: { type: "invalid_request_error", message: `clé ${CLE} refusée` } });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireMandat("mandate_1");
  assert(!r.ok);
  assertEquals(r.code, "invalid_request_error");
  assertEquals(r.type, "invalid_request_error");
  assertEquals(r.paymentIntentId, null);
  assert(!r.message.includes(CLE));

  const { fetchImpl: f2 } = fauxFetch(500, undefined, { brut: "<html>panne</html>" });
  const r2 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f2 }).lireMandat("mandate_1");
  assert(!r2.ok);
  assertEquals(r2.status, 500);
  assertEquals(r2.code, "http_500");
  assertEquals(r2.type, null);
});

Deno.test("fetch qui rejette avec la clé dans le message ⇒ reseau, clé absente", async () => {
  const fetchImpl = (() => Promise.reject(new Error(`connexion refusée pour ${CLE}`))) as unknown as typeof fetch;
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerClient({
    email: "a@b.fr", nom: "A", metadata: {}, idempotencyKey: "k",
  });
  assert(!r.ok);
  assertEquals(r.status, 0);
  assertEquals(r.code, "reseau");
  assert(!r.message.includes(CLE));
});

Deno.test("délai dépassé ⇒ reseau", async () => {
  const fetchImpl = ((_u: string, init?: RequestInit) =>
    new Promise((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl, timeoutMs: 10 }).lireMandat("mandate_1");
  assert(!r.ok);
  assertEquals(r.status, 0);
  assertEquals(r.code, "reseau");
});

Deno.test("2xx au corps illisible ⇒ reseau", async () => {
  const { fetchImpl } = fauxFetch(200, undefined, { brut: "{pas du json" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireMandat("mandate_1");
  assert(!r.ok);
  assertEquals(r.status, 0);
  assertEquals(r.code, "reseau");
});

Deno.test("200 sans id ⇒ reponse_invalide", async () => {
  const { fetchImpl } = fauxFetch(200, { object: "customer" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerClient({
    email: "a@b.fr", nom: "A", metadata: {}, idempotencyKey: "k",
  });
  assert(!r.ok);
  assertEquals(r.code, "reponse_invalide");
});

Deno.test("modeDeLaCle", () => {
  assertEquals(modeDeLaCle("rk_test_x"), "test");
  assertEquals(modeDeLaCle("rk_live_x"), "live");
  assertEquals(modeDeLaCle("sk_live_x"), null);
  assertEquals(modeDeLaCle("pk_test_x"), null);
  assertEquals(modeDeLaCle(""), null);
  assertEquals(modeDeLaCle("rk_test_"), null);
});

function fauxAdmin(cle: string | null, erreur = false) {
  const appels: Array<{ fn: string; args: unknown }> = [];
  const admin = {
    rpc: (fn: string, args: unknown) => {
      appels.push({ fn, args });
      return Promise.resolve(erreur ? { data: null, error: { message: "x" } } : { data: cle, error: null });
    },
  } as unknown as SupabaseClient;
  return { admin, appels };
}

Deno.test("clientStripeOrg : cas refusés ⇒ null", async () => {
  const ok = { stripe: { enabled: true, mode: "test", payment_method_configuration: "pmc_1" } };
  const cas: Array<[string, unknown, string | null, boolean?]> = [
    ["mode absent", { stripe: { payment_method_configuration: "pmc_1" } }, "rk_test_x"],
    ["settings nuls", null, "rk_test_x"],
    ["pmc mal formé", { stripe: { mode: "test", payment_method_configuration: "pmc-1" } }, "rk_test_x"],
    ["pmc absent", { stripe: { mode: "test" } }, "rk_test_x"],
    ["clé absente", ok, null],
    ["erreur coffre", ok, "rk_test_x", true],
    ["clé live pour mode test", ok, "rk_live_x"],
    ["clé secrète", ok, "sk_test_x"],
  ];
  for (const [nom, settings, cle, erreur] of cas) {
    const { admin } = fauxAdmin(cle, erreur);
    assertEquals(await clientStripeOrg(admin, ORG, settings as Record<string, unknown> | null), null, nom);
  }
});

Deno.test("clientStripeOrg : clé au coffre, mode et configuration ⇒ client", async () => {
  const { admin, appels } = fauxAdmin("rk_test_x");
  const r = await clientStripeOrg(admin, ORG, { stripe: { enabled: true, mode: "test", payment_method_configuration: "pmc_1" } });
  assert(r);
  assertEquals(r.mode, "test");
  assertEquals(r.paymentMethodConfiguration, "pmc_1");
  assertEquals(typeof r.client.creerPaiement, "function");
  assertEquals(appels, [{ fn: "org_secret_read", args: { p_org_id: ORG, p_key: "stripe:restricted_key" } }]);
});

Deno.test("signatureStripeValide (Review Focus 5)", async () => {
  const secret = "whsec_test_123", corps = '{ "id":"evt_1",  "type":"x" }', t = 1_800_000_000;
  const v1 = await hmacHex(secret, `${t}.${corps}`);
  const a = { maintenant: () => t * 1000 };
  assert(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, a));
  assert(await signatureStripeValide(corps, `t=${t},v1=${"0".repeat(64)},v1=${v1}`, secret, a)); // secret en rotation
  assert(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t + 300) * 1000 }));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t + 301) * 1000 })));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t - 301) * 1000 })));
  assert(!(await signatureStripeValide(corps.replace("  ", " "), `t=${t},v1=${v1}`, secret, a))); // corps reformaté
  assert(!(await signatureStripeValide(corps, `t=${t + 1},v1=${v1}`, secret, a)));
  assert(!(await signatureStripeValide(corps, `t=${t},v0=${v1}`, secret, a)));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, "", a)));
  assert(!(await signatureStripeValide(corps, "", secret, a)));
  assert(!(await signatureStripeValide(corps, `v1=${v1}`, secret, a)));
});

// ---- Corrections après relecture ----

const PAIEMENT = {
  customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
  montantCentimes: 1775, description: "x", metadata: {},
};
const SESSION = {
  customerId: "cus_1", paymentMethodConfiguration: "pmc_1", successUrl: "https://a/x?retour=1", cancelUrl: "https://a/x",
  metadata: { mensualisation_id: M },
};

Deno.test("I1 : POST sans clé d'idempotence (absente, vide, espaces) ⇒ idempotence_manquante, aucun appel", async () => {
  for (const k of [undefined, "", "   "]) {
    const { appels, fetchImpl } = fauxFetch(200, { id: "x", status: "processing", url: "https://checkout.stripe.com/c", expires_at: 1, livemode: false });
    const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
    const resultats = [
      await s.creerPaiement({ ...PAIEMENT, idempotencyKey: k as string }),
      await s.creerClient({ email: "a@b.fr", nom: "A", metadata: {}, idempotencyKey: k as string }),
      await s.creerSessionMandat({ ...SESSION, idempotencyKey: k as string }),
    ];
    for (const r of resultats) {
      assert(!r.ok);
      assertEquals(r.status, 0);
      assertEquals(r.code, "idempotence_manquante");
    }
    assertEquals(appels.length, 0);
  }
});

Deno.test("I2 : modeDeLaCle refuse une clé suivie d'un espace ou d'un retour à la ligne, ou mal formée", () => {
  assertEquals(modeDeLaCle("rk_test_abc\n"), null);
  assertEquals(modeDeLaCle("rk_live_abc "), null);
  assertEquals(modeDeLaCle(" rk_live_abc"), null);
  assertEquals(modeDeLaCle("rk_test_ab-c"), null);
  assertEquals(modeDeLaCle("rk_live_Abc123"), "live");
});

Deno.test("I2 : clientStripeOrg refuse une clé au coffre suivie de \\n", async () => {
  const { admin } = fauxAdmin("rk_test_abc\n");
  assertEquals(await clientStripeOrg(admin, ORG, { stripe: { mode: "test", payment_method_configuration: "pmc_1" } }), null);
});

Deno.test("I2 : purge des motifs de clé, y compris sous forme échappée", async () => {
  const cleSale = "rk_test_abcdefghij\n";
  const fetchImpl = (() => Promise.reject(new Error(`clé invalide : ${JSON.stringify(cleSale)} / autre sk_live_Zz9 / rk_live_Q1`))) as unknown as typeof fetch;
  const r = await creerStripe({ cleRestreinte: cleSale, fetchImpl }).lireMandat("mandate_1");
  assert(!r.ok);
  assertEquals(r.code, "reseau");
  assert(!/[rs]k_(test|live)_[A-Za-z0-9]/.test(r.message), r.message);

  const { fetchImpl: f2 } = fauxFetch(401, { error: { type: "invalid_request_error", message: "Invalid API Key provided: sk_test_AbC123" } });
  const r2 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f2 }).lireMandat("mandate_1");
  assert(!r2.ok);
  assert(!r2.message.includes("sk_test_AbC123"), r2.message);
});

Deno.test("I3 : creerSessionMandat n'accepte qu'une adresse https sur stripe.com ou un sous-domaine", async () => {
  const valides = ["https://checkout.stripe.com/c/pay/cs_1", "https://stripe.com/x"];
  const invalides = ["http://checkout.stripe.com/c/pay/cs_1", "https://checkout.exemple.fr/c", "https://evilstripe.com/c",
    "https://stripe.com.evil.fr/c", "pas une adresse", "javascript:alert(1)"];
  for (const url of [...valides, ...invalides]) {
    const { fetchImpl } = fauxFetch(200, { id: "cs_1", url, expires_at: 1800086400, livemode: false });
    const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerSessionMandat({ ...SESSION, idempotencyKey: "k" });
    if (valides.includes(url)) assert(r.ok, url);
    else {
      assert(!r.ok, url);
      assertEquals(r.code, "reponse_invalide", url);
    }
  }
});

Deno.test("2xx au corps vide ⇒ reseau (résultat incertain, réessayable)", async () => {
  const { fetchImpl } = fauxFetch(200);
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerPaiement({ ...PAIEMENT, idempotencyKey: "k" });
  assert(!r.ok);
  assertEquals(r.status, 0);
  assertEquals(r.code, "reseau");
});

Deno.test("creerPaiement : 2xx avec id sans status ⇒ reponse_invalide avec paymentIntentId", async () => {
  const { fetchImpl } = fauxFetch(200, { id: "pi_7" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerPaiement({ ...PAIEMENT, idempotencyKey: "k" });
  assert(!r.ok);
  assertEquals(r.code, "reponse_invalide");
  assertEquals(r.paymentIntentId, "pi_7");
});

Deno.test("creerPaiement : montant au-delà de l'entier sûr ⇒ montant_invalide", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "pi_1", status: "processing" });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerPaiement({
    ...PAIEMENT, montantCentimes: 2 ** 53, idempotencyKey: "k",
  });
  assert(!r.ok);
  assertEquals(r.code, "montant_invalide");
  assertEquals(appels.length, 0);
});

Deno.test("erreurs 409 (idempotency_error) et 429", async () => {
  const { fetchImpl } = fauxFetch(409, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters" } });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).creerPaiement({ ...PAIEMENT, idempotencyKey: "k" });
  assert(!r.ok);
  assertEquals({ status: r.status, code: r.code, type: r.type, paymentIntentId: r.paymentIntentId },
    { status: 409, code: "idempotency_error", type: "idempotency_error", paymentIntentId: null });

  const { fetchImpl: f2 } = fauxFetch(429, { error: { type: "invalid_request_error", code: "rate_limit", message: "Too many requests" } });
  const r2 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f2 }).lireMandat("mandate_1");
  assert(!r2.ok);
  assertEquals({ status: r2.status, code: r2.code, type: r2.type }, { status: 429, code: "rate_limit", type: "invalid_request_error" });

  const { fetchImpl: f3 } = fauxFetch(429);
  const r3 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f3 }).lireMandat("mandate_1");
  assert(!r3.ok);
  assertEquals({ status: r3.status, code: r3.code, type: r3.type }, { status: 429, code: "http_429", type: null });
});

Deno.test("signatureStripeValide : toleranceS non fini ou négatif ⇒ refusée", async () => {
  const secret = "whsec_test_123", corps = "{}", t = 1_800_000_000;
  const v1 = await hmacHex(secret, `${t}.${corps}`);
  for (const toleranceS of [NaN, Infinity, -Infinity, -1]) {
    assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => t * 1000, toleranceS })), String(toleranceS));
  }
});

Deno.test("signatureStripeValide : t non entier, tolérance réglable, v0 ignoré à côté d'un v1 valide", async () => {
  const secret = "whsec_test_123", corps = "{}", t = 1_800_000_000;
  const v1 = await hmacHex(secret, `${t}.${corps}`);
  const a = { maintenant: () => t * 1000 };
  assert(!(await signatureStripeValide(corps, `t=${t}.5,v1=${v1}`, secret, a)));
  assert(!(await signatureStripeValide(corps, `t=abc,v1=${v1}`, secret, a)));
  assert(await signatureStripeValide(corps, `t=${t},v0=abc,v1=${v1}`, secret, a));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t + 11) * 1000, toleranceS: 10 })));
  // Horloge par défaut : un horodatage ancien est refusé.
  assert(!(await signatureStripeValide(corps, `t=${t - 10_000_000},v1=${await hmacHex(secret, `${t - 10_000_000}.${corps}`)}`, secret)));
});

Deno.test("erreur : le paramètre en cause (param) est rendu, null s'il est absent", async () => {
  const { fetchImpl } = fauxFetch(400, {
    error: { type: "invalid_request_error", code: "resource_missing", param: "payment_method_configuration", message: "No such pmc" },
  });
  const r = await creerStripe({ cleRestreinte: CLE, fetchImpl }).lireMandat("mandate_1");
  assert(!r.ok);
  assertEquals([r.code, r.param], ["resource_missing", "payment_method_configuration"]);
  const { fetchImpl: f2 } = fauxFetch(400, { error: { type: "invalid_request_error", code: "resource_missing", message: "x" } });
  const r2 = await creerStripe({ cleRestreinte: CLE, fetchImpl: f2 }).lireMandat("mandate_1");
  assert(!r2.ok);
  assertEquals(r2.param, null);
});

// ── Abonnement à Arpet ──

Deno.test("lirePrix : un seul prix actif, sinon null", async () => {
  const prix = { id: "price_1", unit_amount: 4900, currency: "eur", recurring: { interval: "month", interval_count: 1 }, metadata: { taux_tva: "txr_1" } };
  const un = fauxFetch(200, { data: [prix] });
  assertEquals(await creerStripe({ cleRestreinte: CLE, fetchImpl: un.fetchImpl }).lirePrix("arpet_socle_mensuel"), {
    ok: true,
    data: { id: "price_1", montantCentimes: 4900, devise: "eur", intervalle: "month", nombre: 1, tauxTva: "txr_1" },
  });
  entetesGet(un.appels[0]);
  for (const data of [[], [prix, prix], [{ ...prix, unit_amount: null }]]) {
    const { fetchImpl } = fauxFetch(200, { data });
    assertEquals(await creerStripe({ cleRestreinte: CLE, fetchImpl }).lirePrix("x"), { ok: true, data: null });
  }
});

Deno.test("creerSessionAbonnement : jours offerts gardés, TVA, aucun moyen de paiement listé", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { url: "https://checkout.stripe.com/c/1" });
  const s = creerStripe({ cleRestreinte: CLE, fetchImpl });
  const p = {
    customerId: "cus_1", prixId: "price_1", tauxTva: "txr_1", finEssai: 1800000000 as number | null,
    successUrl: "https://a.fr/ok", cancelUrl: "https://a.fr/non", metadata: { org_id: ORG }, idempotencyKey: "k1",
  };
  assertEquals(await s.creerSessionAbonnement(p), { ok: true, data: { url: "https://checkout.stripe.com/c/1" } });
  await s.creerSessionAbonnement({ ...p, finEssai: null });
  entetesPost(appels[0], "k1");
  const c = new URLSearchParams(appels[0].body);
  assertEquals(c.get("mode"), "subscription");
  assertEquals(c.get("subscription_data[trial_end]"), "1800000000");
  assertEquals(c.get("line_items[0][tax_rates][0]"), "txr_1");
  assertEquals(c.get("subscription_data[metadata][org_id]"), ORG);
  assert(!appels[0].body.includes("payment_method_types"));
  assert(!appels[1].body.includes("trial_end"));
});

Deno.test("lireAbonnement : période portée par les lignes, résiliation programmée", async () => {
  const base = { id: "sub_1", status: "active", customer: "cus_1", items: { data: [{ current_period_end: 1800000000 }] } };
  const lire = (corps: unknown) => creerStripe({ cleRestreinte: CLE, fetchImpl: fauxFetch(200, corps).fetchImpl }).lireAbonnement("sub_1");
  assertEquals(await lire(base), {
    ok: true,
    data: { id: "sub_1", statut: "active", customerId: "cus_1", periodeFin: "2027-01-15T08:00:00.000Z", resiliationPrevue: false },
  });
  const arret = await lire({ ...base, cancel_at: 1800003600 });
  assert(arret.ok && arret.data.resiliationPrevue && arret.data.periodeFin === "2027-01-15T09:00:00.000Z");
  const fin = await lire({ ...base, cancel_at_period_end: true });
  assert(fin.ok && fin.data.resiliationPrevue);
  const sans = await lire({ ...base, customer: null });
  assert(!sans.ok && sans.code === "reponse_invalide");
});
