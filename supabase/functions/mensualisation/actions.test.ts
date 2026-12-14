// deno test --node-modules-dir=none --allow-env supabase/functions/mensualisation/actions.test.ts
// Actions publiques de l'edge `mensualisation` (accept, GET, retour) avec une base et un client Stripe simulés :
// jamais de réseau, jamais de base réelle. Le vrai finaliser() tourne sur la base simulée.
import { assert, assertEquals } from "jsr:@std/assert@1";
import type { StripeClient } from "../_shared/stripe.ts";
import type { EnvoiConfirmation, ResultatFinaliser } from "../_shared/mensualisationFinaliser.ts";

Deno.env.set("MDH_MENSUALISATION_SECRET", "s".repeat(40));
Deno.env.set("SUPABASE_URL", Deno.env.get("SUPABASE_URL") ?? "http://localhost:54321");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "cle-de-test");
const { actionAccepter } = await import("./accepter.ts");
const { actionLire, actionRetour, actionContratPdf } = await import("./lire.ts");
const { APP_URL, evaluer, jeton } = await import("./commun.ts");
const { finaliser } = await import("../_shared/mensualisationFinaliser.ts");

// deno-lint-ignore no-explicit-any
type Json = any;

const CONTRAT = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const ANCIENNE = "11111111-2222-4333-8444-555555555555";
const NOUVELLE = "22222222-2222-4333-8444-555555555555";
const MAINTENANT = new Date("2027-01-15T10:00:00Z");
const maintenant = () => MAINTENANT;
const URL_SESSION = "https://checkout.stripe.com/c/pay/cs_test_1";

// ── Base simulée ─────────────────────────────────────────────────────────────

interface Base {
  lignes: Json[];
  echeances: Record<string, Json[]>;
  settings: Json;
  customerConnu: string | null;
  codeLier: string | null;
  /** Refus forcé de mensualisation_accord_enregistrer (code de la base). */
  codeAccord?: string | null;
  rpcs: Array<{ nom: string; args: Json }>;
}

function fauxAdmin(lignes: Json[] = [], extra: Partial<Base> = {}): { admin: Json; base: Base } {
  const base: Base = {
    lignes: lignes.map((l) => ({ ...l })), echeances: {}, customerConnu: null, codeLier: null, rpcs: [],
    settings: {
      brand_name: "Chauffage Dupont",
      stripe: { enabled: true, mode: "test", payment_method_configuration: "pmc_1" },
      mensualisation: { enabled: true, annee: 2027, jour_prelevement: 10, delai_premier_prelevement_jours: 7 },
    },
    ...extra,
  };
  const ok = (data: Json) => Promise.resolve({ data, error: null });
  const ligne = (id: string) => base.lignes.find((l) => l.id === id);
  const vivante = () => base.lignes.find((l) => ["en_attente_mandat", "active", "en_defaut"].includes(l.etat));
  const admin = {
    rpc(nom: string, args: Json) {
      base.rpcs.push({ nom, args: structuredClone(args) });
      if (nom === "mensualisation_contexte") {
        if (args.p_contract_id !== CONTRAT) return ok(null);
        const m = vivante() ?? [...base.lignes].reverse().find((l) => ["terminee", "resiliee"].includes(l.etat)) ?? null;
        return ok({
          annee: 2027,
          contrat: { id: CONTRAT, org_id: ORG, contract_number: "CTR-00457", status: "active", amount: 213, client_id: "k1" },
          client: { first_name: "Jeanne", last_name: "Martin", email: "jeanne@exemple.fr" },
          equipements: ["Poêle à granulés"],
          entretien_facture_cette_annee: false,
          mensualisation_vivante: !!vivante(),
          stripe_customer_connu: base.customerConnu,
          mensualisation: m ? { ...m, echeances: (base.echeances[m.id] ?? []).map((e) => ({ ...e })) } : null,
          settings: base.settings,
        });
      }
      if (nom === "mensualisation_accord_enregistrer") {
        if (base.codeAccord) return ok({ ok: false, code: base.codeAccord });
        const p = args.p_payload;
        for (const l of base.lignes) {
          if (l.etat === "en_attente_mandat" && (!l.stripe_session_expires_at || Date.parse(l.stripe_session_expires_at) < MAINTENANT.getTime())) {
            l.etat = "abandonnee";
          }
        }
        const v = vivante();
        if (v && v.etat !== "en_attente_mandat") return ok({ ok: false, code: "deja_mensualise" });
        if (v && v.accord_empreinte === p.empreinte) return ok({ ok: true, id: v.id, reprise: true, session_url: v.stripe_session_url });
        if (v) v.etat = "abandonnee";
        base.lignes.push(ligneEnAttente({
          id: NOUVELLE, accord_empreinte: p.empreinte, stripe_customer_id: null, stripe_session_id: null, stripe_session_url: null,
          stripe_session_expires_at: null, stripe_livemode: null,
        }));
        return ok({ ok: true, id: NOUVELLE, reprise: false });
      }
      if (nom === "mensualisation_lier_session") {
        if (base.codeLier) return ok({ ok: false, code: base.codeLier });
        const l = ligne(args.p_id);
        const p = args.p_payload;
        Object.assign(l, {
          stripe_customer_id: p.customer_id, stripe_session_id: p.session_id, stripe_session_url: p.session_url,
          stripe_session_expires_at: p.session_expires_at, stripe_livemode: p.livemode,
        });
        return ok({ ok: true });
      }
      if (nom === "mensualisation_activer") {
        const l = ligne(args.p_id);
        if (["active", "en_defaut", "terminee"].includes(l.etat)) return ok({ ok: true, deja: true });
        const p = args.p_payload;
        if (l.stripe_customer_id !== p.customer_id) return ok({ ok: false, code: "client_different" });
        base.echeances[l.id] = p.echeances.map((x: Json) => ({ rang: x.rang, date_prevue: x.date, montant_centimes: x.montant_centimes, etat: "prevue" }));
        Object.assign(l, { etat: "active", stripe_setup_intent_id: p.setup_intent_id, stripe_payment_method_id: p.payment_method_id, stripe_mandate_id: p.mandate_id });
        return ok({ ok: true, deja: false });
      }
      if (nom === "mensualisation_noter") {
        const l = ligne(args.p_id);
        l.stripe_setup_intent_id ??= args.p_patch.stripe_setup_intent_id ?? null;
        l.confirmation_sent_at ??= args.p_patch.confirmation_sent_at ?? null;
        return ok({ ok: true });
      }
      return Promise.resolve({ data: null, error: { code: "PGRST", message: `rpc inconnue ${nom}` } });
    },
    from(table: string) {
      const filtres: Record<string, unknown> = {};
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          filtres[c] = v;
          return b;
        },
        maybeSingle: () => ok(table === "majordhome_contract_mensualisations" ? (ligne(String(filtres.id)) ? { ...ligne(String(filtres.id)) } : null) : null),
        order: () => ok((base.echeances[String(filtres.mensualisation_id)] ?? []).map((e) => ({ ...e }))),
      };
      return b;
    },
  };
  return { admin, base };
}

function ligneEnAttente(extra: Json = {}): Json {
  return {
    id: ANCIENNE, org_id: ORG, contract_id: CONTRAT, annee: 2027, etat: "en_attente_mandat", montant_annuel_centimes: 21300,
    nb_echeances: 12, jour_prelevement: 10, accord_nom: "Jeanne Martin", accord_at: "2027-01-14T09:00:00Z",
    accord_email: "jeanne@exemple.fr", accord_empreinte: "0".repeat(64),
    stripe_customer_id: "cus_1", stripe_session_id: "cs_test_1", stripe_session_url: URL_SESSION,
    stripe_session_expires_at: "2027-01-15T09:00:00Z", stripe_setup_intent_id: null, stripe_payment_method_id: null,
    stripe_mandate_id: null, stripe_livemode: false, confirmation_sent_at: null,
    ...extra,
  };
}

// ── Stripe simulé ────────────────────────────────────────────────────────────

type Reponse = { ok: true; data: Json } | { ok: false; status: number; code: string; type: string | null; message: string; paymentIntentId: null; param?: string | null };
const refus = (code: string, status = 400, param: string | null = null): Reponse =>
  ({ ok: false, status, code, type: null, message: code, paymentIntentId: null, param });

function fauxStripe(files: { session?: Reponse[]; setupIntent?: Reponse[]; creerSession?: Reponse[]; creerClient?: Reponse[] } = {}) {
  const appels: Array<{ methode: string; args: Json }> = [];
  const lire = (file: Reponse[] | undefined, defaut: Reponse) => (!file || file.length === 0 ? defaut : file.length > 1 ? file.shift()! : file[0]);
  const stripe = {
    lireSession: (id: string) => {
      appels.push({ methode: "lireSession", args: id });
      return Promise.resolve(lire(files.session, {
        ok: true,
        data: { id, status: "open", mode: "setup", setupIntentId: null, customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false },
      }));
    },
    lireSetupIntent: (id: string) => {
      appels.push({ methode: "lireSetupIntent", args: id });
      return Promise.resolve(lire(files.setupIntent, {
        ok: true, data: { status: "succeeded", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" },
      }));
    },
    lireMoyenPaiement: (id: string) => {
      appels.push({ methode: "lireMoyenPaiement", args: id });
      return Promise.resolve({ ok: true, data: { type: "sepa_debit" } });
    },
    lireMandat: (id: string) => {
      appels.push({ methode: "lireMandat", args: id });
      return Promise.resolve({ ok: true, data: { status: "active" } });
    },
    creerClient: (p: Json) => {
      appels.push({ methode: "creerClient", args: structuredClone(p) });
      return Promise.resolve(lire(files.creerClient, { ok: true, data: { id: "cus_neuf" } }));
    },
    creerSessionMandat: (p: Json) => {
      appels.push({ methode: "creerSessionMandat", args: structuredClone(p) });
      return Promise.resolve(lire(files.creerSession, {
        ok: true, data: { id: "cs_test_neuve", url: "https://checkout.stripe.com/c/pay/cs_test_neuve", expiresAt: 1800000000, livemode: false },
      }));
    },
  };
  return { stripe: stripe as unknown as StripeClient, appels };
}

// ── Outils ───────────────────────────────────────────────────────────────────

const TOKEN = await jeton.signer(CONTRAT, Math.floor(Date.now() / 1000) + 3600);
const PAGE = `${APP_URL}/mensualisation/${TOKEN}`;
const requete = () => new Request("http://localhost/functions/v1/mensualisation", { method: "POST" });

function fauxEnvoi(resultat = true) {
  const envois: EnvoiConfirmation[] = [];
  return { envois, envoyer: (e: EnvoiConfirmation) => (envois.push(e), Promise.resolve(resultat)) };
}

/** Dépendances des actions : la base et Stripe simulés, le vrai finaliser branché dessus (appels comptés). */
function deps(admin: Json, stripe: StripeClient, envoyer = fauxEnvoi().envoyer, mode: "test" | "live" = "test") {
  const finalisations: string[] = [];
  return {
    finalisations,
    d: {
      admin, maintenant,
      stripeOrg: { client: stripe, mode, paymentMethodConfiguration: "pmc_1" },
      finaliser: (a: Json, id: string): Promise<ResultatFinaliser> => {
        finalisations.push(id);
        return finaliser(a, id, { stripe, envoyerConfirmation: envoyer, maintenant });
      },
    },
  };
}

/** Empreinte de l'offre du jour, telle que la page l'a reçue. */
async function empreinte(): Promise<string> {
  const { admin } = fauxAdmin();
  const { data } = await admin.rpc("mensualisation_contexte", { p_contract_id: CONTRAT });
  const ev = await evaluer(data, MAINTENANT) as Json;
  return ev.offre.empreinte;
}

async function accepter(admin: Json, stripe: StripeClient, extra: Json = {}, mode: "test" | "live" = "test") {
  const { d, finalisations } = deps(admin, stripe, fauxEnvoi().envoyer, mode);
  const corps = { action: "accept", token: TOKEN, nom: "Jeanne Martin", accord: true, empreinte: await empreinte(), ...extra };
  const rep = await actionAccepter(requete(), corps, d);
  return { status: rep.status, json: await rep.json(), finalisations };
}

const silencieux = async <T>(f: () => Promise<T>): Promise<T> => {
  const avant = console.error;
  console.error = () => {};
  try {
    return await f();
  } finally {
    console.error = avant;
  }
};

const noms = (base: Base) => base.rpcs.map((r) => r.nom).filter((n) => n !== "mensualisation_contexte");

// ── accept ───────────────────────────────────────────────────────────────────

Deno.test("accept, nouvelle adhésion : client Stripe neuf (mens-client-<id>), session (mens-session-<id>, adresses de retour), liée puis rendue", async () => {
  const { admin, base } = fauxAdmin();
  const { stripe, appels } = fauxStripe();
  const r = await accepter(admin, stripe);
  assertEquals(r.status, 200);
  assertEquals(r.json, { data: { mandat_url: "https://checkout.stripe.com/c/pay/cs_test_neuve" }, error: null });
  assertEquals(r.finalisations, []);
  const client = appels.find((a) => a.methode === "creerClient")!.args;
  assertEquals(client.idempotencyKey, `mens-client-${NOUVELLE}`);
  assertEquals(client.email, "jeanne@exemple.fr");
  assertEquals(client.nom, "Jeanne Martin");
  assertEquals(client.metadata, { org_id: ORG, contract_id: CONTRAT, client_id: "k1" });
  const session = appels.find((a) => a.methode === "creerSessionMandat")!.args;
  assertEquals(session, {
    customerId: "cus_neuf", paymentMethodConfiguration: "pmc_1", successUrl: `${PAGE}?retour=1`, cancelUrl: PAGE,
    metadata: { mensualisation_id: NOUVELLE, contract_id: CONTRAT, org_id: ORG }, idempotencyKey: `mens-session-${NOUVELLE}`,
  });
  const lier = base.rpcs.find((x) => x.nom === "mensualisation_lier_session")!.args;
  assertEquals(lier.p_payload, {
    customer_id: "cus_neuf", session_id: "cs_test_neuve", session_url: "https://checkout.stripe.com/c/pay/cs_test_neuve",
    session_expires_at: new Date(1800000000 * 1000).toISOString(), livemode: false,
  });
});

Deno.test("accept (F1) : mensualisation résiliée dans l'année ⇒ deja_mensualise, aucun accord, rien chez Stripe", async () => {
  const { admin, base } = fauxAdmin([ligneEnAttente({ etat: "resiliee", stripe_mandate_id: "mandate_1", resiliee_at: "2027-01-10T08:00:00Z" })]);
  const { stripe, appels } = fauxStripe();
  const r = await accepter(admin, stripe);
  assertEquals([r.status, r.json.error], [409, "deja_mensualise"]);
  assertEquals(noms(base), []);
  assertEquals(appels, []);
});

Deno.test("accept (F1) : la base refuse deja_resiliee ⇒ deja_mensualise (409), rien chez Stripe", async () => {
  const { admin, base } = fauxAdmin([], { codeAccord: "deja_resiliee" });
  const { stripe, appels } = fauxStripe();
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals([r.status, r.json.error], [409, "deja_mensualise"]);
  assertEquals(noms(base), ["mensualisation_accord_enregistrer"]);
  assertEquals(appels, []);
});

Deno.test("accept : client Stripe déjà connu repris, aucun client créé", async () => {
  const { admin } = fauxAdmin([], { customerConnu: "cus_ancien" });
  const { stripe, appels } = fauxStripe();
  const r = await accepter(admin, stripe);
  assertEquals(r.status, 200);
  assertEquals(appels.map((a) => a.methode), ["creerSessionMandat"]);
  assertEquals(appels[0].args.customerId, "cus_ancien");
});

Deno.test("accept : client repris supprimé chez Stripe ⇒ client neuf et UNE seconde tentative avec la clé -b", async () => {
  const { admin } = fauxAdmin([], { customerConnu: "cus_supprime" });
  const { stripe, appels } = fauxStripe({ creerSession: [refus("resource_missing"), { ok: true, data: { id: "cs_test_b", url: "https://checkout.stripe.com/c/pay/cs_test_b", expiresAt: 1800000000, livemode: false } }] });
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals(r.json.data, { mandat_url: "https://checkout.stripe.com/c/pay/cs_test_b" });
  assertEquals(appels.map((a) => [a.methode, a.args.idempotencyKey, a.args.customerId]), [
    ["creerSessionMandat", `mens-session-${NOUVELLE}`, "cus_supprime"],
    ["creerClient", `mens-client-${NOUVELLE}`, undefined],
    ["creerSessionMandat", `mens-session-${NOUVELLE}-b`, "cus_neuf"],
  ]);

  // Seconde tentative refusée elle aussi : pas de troisième, stripe_indisponible.
  const f2 = fauxAdmin([], { customerConnu: "cus_supprime" });
  const s2 = fauxStripe({ creerSession: [refus("resource_missing")] });
  const r2 = await silencieux(() => accepter(f2.admin, s2.stripe));
  assertEquals([r2.status, r2.json.error], [502, "stripe_indisponible"]);
  assertEquals(s2.appels.filter((a) => a.methode === "creerSessionMandat").length, 2);
  // Client NON repris : resource_missing n'ouvre pas de seconde tentative.
  const f3 = fauxAdmin();
  const s3 = fauxStripe({ creerSession: [refus("resource_missing")] });
  const r3 = await silencieux(() => accepter(f3.admin, s3.stripe));
  assertEquals(r3.json.error, "stripe_indisponible");
  assertEquals(s3.appels.filter((a) => a.methode === "creerSessionMandat").length, 1);
});

Deno.test("accept : session d'essai pour une organisation en réel (ou l'inverse) ⇒ refus, rien de lié", async () => {
  for (const [mode, livemode] of [["test", true], ["live", false]] as const) {
    const { admin, base } = fauxAdmin();
    const { stripe } = fauxStripe({ creerSession: [{ ok: true, data: { id: "cs_x", url: "https://checkout.stripe.com/c/pay/cs_x", expiresAt: 1800000000, livemode } }] });
    const r = await silencieux(() => accepter(admin, stripe, {}, mode));
    assertEquals([r.status, r.json.error], [502, "stripe_indisponible"], mode);
    assert(!noms(base).includes("mensualisation_lier_session"));
  }
});

Deno.test("accept : adresse de session hors de Stripe ⇒ refus, rien de lié", async () => {
  const { admin, base } = fauxAdmin();
  const { stripe } = fauxStripe({ creerSession: [{ ok: true, data: { id: "cs_x", url: "https://checkout.stripe.com.exemple.fr/x", expiresAt: 1800000000, livemode: false } }] });
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals(r.json.error, "stripe_indisponible");
  assert(!noms(base).includes("mensualisation_lier_session"));
});

Deno.test("accept : liaison refusée par la base ⇒ erreur, aucune adresse rendue", async () => {
  const { admin } = fauxAdmin([], { codeLier: "deja_liee" });
  const { stripe } = fauxStripe();
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals([r.status, r.json], [500, { data: null, error: "erreur_interne" }]);
});

Deno.test("accept, reprise : session ouverte, liée, adresse sûre ⇒ même adresse, rien de créé", async () => {
  const e = await empreinte();
  const { admin, base } = fauxAdmin([ligneEnAttente({ accord_empreinte: e, stripe_session_expires_at: "2027-01-16T09:00:00Z" })]);
  const { stripe, appels } = fauxStripe();
  const r = await accepter(admin, stripe);
  assertEquals(r.json, { data: { mandat_url: URL_SESSION }, error: null });
  assertEquals(r.finalisations, [ANCIENNE]);
  assertEquals(appels.map((a) => a.methode), ["lireSession"]);
  assertEquals(noms(base), ["mensualisation_accord_enregistrer"]);
});

Deno.test("accept, reprise : session liée d'un autre environnement que le mode actuel ⇒ refus (M5)", async () => {
  const e = await empreinte();
  // Ligne liée en réel, organisation repassée en essai : la session n'est jamais rendue.
  const { admin } = fauxAdmin([ligneEnAttente({ accord_empreinte: e, stripe_session_expires_at: "2027-01-16T09:00:00Z", stripe_livemode: true })]);
  const { stripe } = fauxStripe({ session: [{ ok: true, data: { id: "cs_test_1", status: "open", mode: "setup", setupIntentId: null, customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } }] });
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals([r.status, r.json.error], [502, "stripe_indisponible"]);
});

Deno.test("accept (I1) : session expirée en base mais signée chez Stripe ⇒ activée, état rendu, aucune nouvelle adhésion", async () => {
  const { admin, base } = fauxAdmin([ligneEnAttente()]);
  const { stripe, appels } = fauxStripe({ session: [{ ok: true, data: { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } }] });
  const r = await accepter(admin, stripe);
  assertEquals(r.status, 200);
  assertEquals(r.json.data.etat, "active");
  assertEquals(r.json.data.mandat_url, undefined);
  assertEquals(r.json.data.mensualisation.echeances.length, 12);
  assertEquals(base.lignes.map((l) => [l.id, l.etat]), [[ANCIENNE, "active"]]);
  assert(!noms(base).includes("mensualisation_accord_enregistrer"));
  assertEquals(appels.filter((a) => a.methode.startsWith("creer")), []);
});

Deno.test("accept (I1) : session signée, SetupIntent en cours ⇒ mise_en_place, aucune nouvelle session", async () => {
  const { admin, base } = fauxAdmin([ligneEnAttente()]);
  const { stripe, appels } = fauxStripe({
    session: [{ ok: true, data: { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } }],
    setupIntent: [{ ok: true, data: { status: "processing", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } }],
  });
  const r = await accepter(admin, stripe);
  assertEquals([r.status, r.json.data.etat], [200, "mise_en_place"]);
  assertEquals(base.lignes[0].etat, "en_attente_mandat");
  assertEquals(base.lignes[0].stripe_setup_intent_id, "seti_1");
  assert(!noms(base).includes("mensualisation_accord_enregistrer"));
  assertEquals(appels.filter((a) => a.methode.startsWith("creer")), []);
});

Deno.test("accept (I1) : session expirée chez Stripe ⇒ nouvelle adhésion (ancienne abandonnée, nouvelle session)", async () => {
  const { admin, base } = fauxAdmin([ligneEnAttente()]);
  const { stripe, appels } = fauxStripe({ session: [{ ok: true, data: { id: "cs_test_1", status: "expired", mode: "setup", setupIntentId: null, customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } }] });
  const r = await accepter(admin, stripe);
  assertEquals(r.json.data, { mandat_url: "https://checkout.stripe.com/c/pay/cs_test_neuve" });
  assertEquals(base.lignes.map((l) => [l.id, l.etat]), [[ANCIENNE, "abandonnee"], [NOUVELLE, "en_attente_mandat"]]);
  assertEquals(appels.filter((a) => a.methode === "creerSessionMandat").length, 1);
});

Deno.test("accept (I1) : Stripe injoignable, ou session signée mais mandat non abouti ⇒ refus, aucune nouvelle adhésion", async () => {
  const cas: Array<[Json, number, string]> = [
    [{ session: [refus("reseau", 0)] }, 502, "stripe_indisponible"],
    [{
      session: [{ ok: true, data: { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } }],
      setupIntent: [{ ok: true, data: { status: "canceled", customerId: "cus_1", paymentMethodId: null, mandateId: null } }],
    }, 500, "erreur_interne"],
  ];
  for (const [files, status, code] of cas) {
    const { admin, base } = fauxAdmin([ligneEnAttente()]);
    const { stripe, appels } = fauxStripe(files);
    const r = await silencieux(() => accepter(admin, stripe));
    assertEquals([r.status, r.json.error], [status, code]);
    assert(!noms(base).includes("mensualisation_accord_enregistrer"));
    assertEquals(appels.filter((a) => a.methode.startsWith("creer")), []);
  }
});

// ── GET et retour ────────────────────────────────────────────────────────────

async function lire(admin: Json, stripe: StripeClient, envoyer = fauxEnvoi().envoyer) {
  const { d, finalisations } = deps(admin, stripe, envoyer);
  const rep = await actionLire(new Request(`http://localhost/?token=${TOKEN}`), TOKEN, d);
  return { status: rep.status, json: await rep.json(), finalisations };
}

async function retour(admin: Json, stripe: StripeClient, envoyer = fauxEnvoi().envoyer) {
  const { d, finalisations } = deps(admin, stripe, envoyer);
  const rep = await actionRetour(requete(), { action: "retour", token: TOKEN }, d);
  return { status: rep.status, json: await rep.json(), finalisations };
}

const SESSION_SIGNEE: Reponse = { ok: true, data: { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ANCIENNE, livemode: false } };

Deno.test("GET (I1) : session liée à une ligne en attente ⇒ finaliser rejoué une fois ; signée sans webhook ⇒ la page montre l'activation", async () => {
  const { admin } = fauxAdmin([ligneEnAttente()]);
  const { stripe } = fauxStripe({ session: [SESSION_SIGNEE] });
  const { envoyer, envois } = fauxEnvoi();
  const r = await lire(admin, stripe, envoyer);
  assertEquals(r.finalisations, [ANCIENNE]);
  assertEquals([r.status, r.json.data.etat], [200, "active"]);
  assertEquals(envois.length, 1);
});

Deno.test("GET : ligne en attente sans session liée ⇒ finaliser n'est pas appelé", async () => {
  const { admin } = fauxAdmin([ligneEnAttente({ stripe_session_id: null, stripe_session_url: null, stripe_session_expires_at: null })]);
  const { stripe, appels } = fauxStripe();
  const r = await lire(admin, stripe);
  assertEquals(r.finalisations, []);
  assertEquals(appels, []);
  assertEquals(r.json.data.etat, "offre");
});

Deno.test("GET et retour (I2) : ligne active sans confirmation ⇒ l'e-mail repart (clé mens-confirmation-<id>), une fois par requête", async () => {
  const active = ligneEnAttente({ etat: "active", stripe_setup_intent_id: "seti_1", stripe_mandate_id: "mandate_1" });
  const echeances = Array.from({ length: 12 }, (_, i) => ({ rang: i + 1, date_prevue: `2027-${String(i + 1).padStart(2, "0")}-10`, montant_centimes: 1775, etat: "prevue" }));
  for (const action of [lire, retour]) {
    const { admin, base } = fauxAdmin([active]);
    base.echeances[ANCIENNE] = echeances;
    const { stripe, appels } = fauxStripe();
    const { envoyer, envois } = fauxEnvoi();
    const r = await action(admin, stripe, envoyer);
    assertEquals([r.status, r.json.data.etat], [200, "active"], action.name);
    assertEquals(r.finalisations, [ANCIENNE], action.name);
    assertEquals(envois.map((e) => e.idempotencyKey), [`mens-confirmation-${ANCIENNE}`], action.name);
    assert(base.lignes[0].confirmation_sent_at, action.name);
    assertEquals(appels, [], action.name);
  }
  // Confirmation déjà partie : le GET ne rappelle pas finaliser.
  const { admin, base } = fauxAdmin([{ ...active, confirmation_sent_at: "2027-01-14T10:00:00Z" }]);
  base.echeances[ANCIENNE] = echeances;
  const r = await lire(admin, fauxStripe().stripe);
  assertEquals(r.finalisations, []);
});

Deno.test("retour : SetupIntent en cours ⇒ 200 et mise_en_place (jamais une erreur)", async () => {
  const { admin } = fauxAdmin([ligneEnAttente()]);
  const { stripe } = fauxStripe({
    session: [SESSION_SIGNEE],
    setupIntent: [{ ok: true, data: { status: "processing", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } }],
  });
  const r = await retour(admin, stripe);
  assertEquals([r.status, r.json.data.etat], [200, "mise_en_place"]);
});

Deno.test("accept : configuration de moyens de paiement introuvable (param pmc) ⇒ aucun client neuf, stripe_indisponible", async () => {
  const { admin } = fauxAdmin([], { customerConnu: "cus_ancien" });
  const { stripe, appels } = fauxStripe({ creerSession: [refus("resource_missing", 400, "payment_method_configuration")] });
  const r = await silencieux(() => accepter(admin, stripe));
  assertEquals([r.status, r.json.error], [502, "stripe_indisponible"]);
  assertEquals(appels.map((a) => a.methode), ["creerSessionMandat"]);
});

Deno.test("accept : client repris introuvable (param customer) ⇒ client neuf, seconde tentative", async () => {
  const { admin } = fauxAdmin([], { customerConnu: "cus_supprime" });
  const { stripe, appels } = fauxStripe({ creerSession: [refus("resource_missing", 400, "customer")] });
  await silencieux(() => accepter(admin, stripe));
  assertEquals(appels.map((a) => a.methode), ["creerSessionMandat", "creerClient", "creerSessionMandat"]);
});

// ── Téléchargement du contrat (contrat_pdf) ──────────────────────────────────

const PDF_FAUX = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // « %PDF- »

function ligneActive(extra: Json = {}): Json {
  return ligneEnAttente({ etat: "active", stripe_setup_intent_id: "seti_1", stripe_mandate_id: "mandate_1", ...extra });
}

async function telecharger(admin: Json, token = TOKEN, genererContrat = () => Promise.resolve(PDF_FAUX)) {
  return await actionContratPdf(requete(), { action: "contrat_pdf", token }, { admin, genererContrat });
}

Deno.test("contrat_pdf : jeton valide et mensualisation active ⇒ 200, application/pdf, pièce jointe nommée d'après le contrat", async () => {
  const { admin, base } = fauxAdmin([ligneActive()]);
  base.echeances[ANCIENNE] = Array.from({ length: 12 }, (_, i) => ({ rang: i + 1, date_prevue: `2027-${String(i + 1).padStart(2, "0")}-10`, montant_centimes: 1775, etat: "prevue" }));
  const rep = await telecharger(admin);
  assertEquals(rep.status, 200);
  assertEquals(rep.headers.get("Content-Type"), "application/pdf");
  assertEquals(rep.headers.get("Content-Disposition"), 'attachment; filename="Contrat-mensualisation-CTR-00457.pdf"');
  assertEquals(rep.headers.get("Access-Control-Allow-Origin") !== null, true);
  assertEquals(rep.headers.get("Access-Control-Expose-Headers"), "Content-Disposition");
  assertEquals(new Uint8Array(await rep.arrayBuffer()), PDF_FAUX);
});

Deno.test("contrat_pdf : en attente de mandat, ou aucune mensualisation ⇒ 409 contrat_indisponible, jamais un PDF vide", async () => {
  for (const lignes of [[ligneEnAttente()], []]) {
    const { admin } = fauxAdmin(lignes);
    const rep = await telecharger(admin);
    assertEquals(rep.status, 409);
    assertEquals(rep.headers.get("Content-Type")?.includes("application/json"), true);
    assertEquals(await rep.json(), { data: null, error: "contrat_indisponible" });
  }
});

Deno.test("contrat_pdf : jeton invalide ou absent ⇒ refus du jeton, la base n'est pas lue", async () => {
  const { admin, base } = fauxAdmin([ligneActive()]);
  const rep = await telecharger(admin, "mens.n.importe.quoi");
  assert(rep.status >= 400 && rep.status < 500 && rep.status !== 409);
  assertEquals((await rep.json()).data, null);
  assertEquals((await telecharger(admin, "")).status >= 400, true);
  assertEquals(base.rpcs, []);
});

Deno.test("contrat_pdf : génération en échec ⇒ erreur_interne (500), pas de PDF", async () => {
  const { admin } = fauxAdmin([ligneActive()]);
  const rep = await silencieux(() => telecharger(admin, TOKEN, () => Promise.reject(new Error("boum"))));
  assertEquals([rep.status, (await rep.json()).error], [500, "erreur_interne"]);
});

Deno.test("contrat_pdf : limite de débit par contrat (pdf:<id>) ⇒ 429 too_many_requests", async () => {
  const { admin } = fauxAdmin([ligneActive()]);
  let derniere = 200;
  for (let i = 0; i < 60 && derniere !== 429; i++) derniere = (await telecharger(admin)).status;
  assertEquals(derniere, 429);
});
