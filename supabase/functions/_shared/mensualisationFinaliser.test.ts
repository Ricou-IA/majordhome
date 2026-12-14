// deno test --node-modules-dir=none --allow-env supabase/functions/_shared/mensualisationFinaliser.test.ts
// (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// finaliser() avec un client Stripe et un client Supabase simulés : jamais de réseau, jamais de base réelle.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { cleConfirmation, echeancierHtml, type EnvoiConfirmation, finaliser, htmlConfirmation } from "./mensualisationFinaliser.ts";
import { DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL } from "./mensualisationEmailTemplates.js";
import { orgBranding } from "./mail.ts";
import type { StripeClient } from "./stripe.ts";

const ID = "11111111-2222-4333-8444-555555555555";
const CONTRAT = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

// deno-lint-ignore no-explicit-any
type Json = any;

interface Etat {
  ligne: Json;
  echeances: Json[];
  rpcs: Array<{ nom: string; args: Json }>;
  insertions: number;
  settings: Json;
  /** Code forcé de mensualisation_activer (ex. setup_intent_deja_pose). */
  codeActiver: string | null;
  /** Adresse du client sur sa fiche (contexte). */
  emailClient: string | null;
}

/** Base simulée : la ligne de mensualisation, ses échéances, et les RPC telles que la migration 20261219_1 les décrit. */
function fauxAdmin(ligne: Json): { admin: Json; etat: Etat } {
  const etat: Etat = {
    ligne: { ...ligne }, echeances: [], rpcs: [], insertions: 0, codeActiver: null, emailClient: "jeanne@exemple.fr",
    settings: {
      brand_name: "Chauffage Dupont",
      stripe: { enabled: true, mode: "test", payment_method_configuration: "pmc_1" },
      mensualisation: { enabled: true, annee: 2027, jour_prelevement: 10, delai_premier_prelevement_jours: 7 },
    },
  };
  const ok = (data: Json) => Promise.resolve({ data, error: null });
  const admin = {
    rpc(nom: string, args: Json) {
      etat.rpcs.push({ nom, args: structuredClone(args) });
      const l = etat.ligne;
      if (nom === "mensualisation_contexte") {
        return ok({
          annee: 2027,
          contrat: { id: CONTRAT, org_id: ORG, contract_number: "CTR-00457", status: "active", amount: 213, client_id: "k1" },
          client: { first_name: "Jeanne", last_name: "Martin", email: etat.emailClient },
          equipements: ["Poêle à granulés"],
          mensualisation: { ...l, accord_nom: "Jeanne Martin", echeances: etat.echeances.map((e) => ({ ...e })) },
          settings: etat.settings,
        });
      }
      if (nom === "mensualisation_activer") {
        if (["active", "en_defaut", "terminee"].includes(l.etat)) {
          return ok({ ok: true, deja: true, confirmation_envoyee: !!l.confirmation_sent_at });
        }
        if (l.etat !== "en_attente_mandat") return ok({ ok: false, code: "etat_invalide" });
        if (etat.codeActiver) return ok({ ok: false, code: etat.codeActiver });
        const p = args.p_payload;
        if (l.stripe_customer_id !== p.customer_id) return ok({ ok: false, code: "client_different" });
        const e = p.echeances as Json[];
        const somme = e.reduce((s: number, x: Json) => s + x.montant_centimes, 0);
        if (e.length !== l.nb_echeances || somme !== l.montant_annuel_centimes) return ok({ ok: false, code: "echeancier_incoherent" });
        etat.echeances = e.map((x: Json) => ({ rang: x.rang, date_prevue: x.date, montant_centimes: x.montant_centimes }));
        etat.insertions += 1;
        Object.assign(l, {
          etat: "active", stripe_setup_intent_id: p.setup_intent_id, stripe_payment_method_id: p.payment_method_id,
          stripe_mandate_id: p.mandate_id,
        });
        return ok({ ok: true, deja: false });
      }
      if (nom === "mensualisation_noter") {
        const p = args.p_patch;
        if (p.stripe_setup_intent_id && l.stripe_setup_intent_id && l.stripe_setup_intent_id !== p.stripe_setup_intent_id) {
          return ok({ ok: false, code: "setup_intent_deja_pose" });
        }
        l.stripe_setup_intent_id ??= p.stripe_setup_intent_id ?? null;
        l.confirmation_sent_at ??= p.confirmation_sent_at ?? null;
        return ok({ ok: true });
      }
      return Promise.resolve({ data: null, error: { message: `rpc inconnue ${nom}` } });
    },
    from(table: string) {
      const filtres: Record<string, unknown> = {};
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          filtres[c] = v;
          return b;
        },
        maybeSingle: () => {
          if (table !== "majordhome_contract_mensualisations") return Promise.resolve({ data: null, error: { message: table } });
          return ok(filtres.id === etat.ligne.id ? { ...etat.ligne } : null);
        },
        order: () => {
          if (table !== "majordhome_mensualisation_echeances") return Promise.resolve({ data: null, error: { message: table } });
          return ok(filtres.mensualisation_id === etat.ligne.id ? etat.echeances.map((e) => ({ ...e })).sort((a, z) => a.rang - z.rang) : []);
        },
      };
      return b;
    },
  };
  return { admin, etat };
}

function ligneEnAttente(extra: Json = {}): Json {
  return {
    id: ID, org_id: ORG, contract_id: CONTRAT, annee: 2027, etat: "en_attente_mandat", montant_annuel_centimes: 21300,
    nb_echeances: 12, jour_prelevement: 10, accord_at: "2027-01-15T09:00:00Z", accord_email: "jeanne@exemple.fr",
    stripe_customer_id: "cus_1", stripe_session_id: "cs_test_1", stripe_setup_intent_id: null, stripe_payment_method_id: null,
    stripe_mandate_id: null, confirmation_sent_at: null,
    ...extra,
  };
}

type Reponse = { ok: true; data: Json } | { ok: false; status: number; code: string; type: string | null; message: string; paymentIntentId: null };
const PANNE: Reponse = { ok: false, status: 0, code: "reseau", type: null, message: "délai dépassé", paymentIntentId: null };

/** Client Stripe simulé : chaque lecture prend sa prochaine réponse dans une file (la dernière se répète). */
function fauxStripe(files: { session?: Reponse[]; setupIntent?: Reponse[]; moyen?: Reponse[]; mandat?: Reponse[] } = {}) {
  const appels: Array<{ methode: string; args: Json }> = [];
  const lire = (file: Reponse[] | undefined, defaut: Reponse) => {
    if (!file || file.length === 0) return defaut;
    return file.length > 1 ? file.shift()! : file[0];
  };
  const refus = (methode: string) => () => {
    appels.push({ methode, args: null });
    return Promise.resolve({ ok: false, status: 0, code: "interdit_en_test", type: null, message: methode, paymentIntentId: null });
  };
  const stripe = {
    lireSession: (id: string) => {
      appels.push({ methode: "lireSession", args: id });
      return Promise.resolve(lire(files.session, {
        ok: true,
        data: { id, status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ID, livemode: false },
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
      return Promise.resolve(lire(files.moyen, { ok: true, data: { type: "sepa_debit" } }));
    },
    lireMandat: (id: string) => {
      appels.push({ methode: "lireMandat", args: id });
      return Promise.resolve(lire(files.mandat, { ok: true, data: { status: "active" } }));
    },
    creerClient: refus("creerClient"),
    creerSessionMandat: refus("creerSessionMandat"),
    creerPaiement: refus("creerPaiement"),
    listerPaiementsClient: refus("listerPaiementsClient"),
  };
  return { stripe: stripe as unknown as StripeClient, appels };
}

function fauxEnvoi(resultats: boolean[] = [true]) {
  const envois: EnvoiConfirmation[] = [];
  const envoyer = (e: EnvoiConfirmation) => {
    envois.push(e);
    return Promise.resolve(resultats.length > 1 ? resultats.shift()! : resultats[0]);
  };
  return { envoyer, envois };
}

/** Journal capturé (console.error) le temps de `f`. */
async function journalDe(f: () => Promise<unknown>): Promise<string[]> {
  const lignes: string[] = [];
  const avant = console.error;
  console.error = (...a: unknown[]) => lignes.push(a.map(String).join(" "));
  try {
    await f();
  } finally {
    console.error = avant;
  }
  return lignes;
}

const MAINTENANT = () => new Date("2027-01-16T10:00:00Z");
const ecritures = (e: Etat) => e.rpcs.filter((r) => r.nom !== "mensualisation_contexte");

Deno.test("deux appels de suite : une série de 12 échéances, un seul e-mail, clé mens-confirmation-<id> (Review Focus 4)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe, appels } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  const deps = { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: true });

  assertEquals(etat.insertions, 1);
  assertEquals(etat.echeances.length, 12);
  assertEquals(etat.rpcs.filter((r) => r.nom === "mensualisation_activer").length, 1);
  assertEquals(envois.length, 1);
  assertEquals(envois[0].idempotencyKey, `mens-confirmation-${ID}`);
  assertEquals(envois[0].idempotencyKey, cleConfirmation(ID));
  assertEquals(envois[0].echeances.length, 12);
  assertEquals(envois[0].email, "jeanne@exemple.fr");
  assertEquals(etat.ligne.confirmation_sent_at, "2027-01-16T10:00:00.000Z");
  // Le second appel ne relit pas Stripe : la ligne est active.
  assertEquals(appels.filter((a) => a.methode === "lireSession").length, 1);
  assertEquals(appels.filter((a) => a.methode.startsWith("creer")), []);
});

Deno.test("échéancier définitif : jour de Paris de l'activation + délai, puis le jour réglé ; identifiants Stripe transmis", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe, appels } = fauxStripe();
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: true, etat: "active", confirmation_envoyee: true });

  const activer = etat.rpcs.find((x) => x.nom === "mensualisation_activer")!;
  assertEquals(activer.args.p_id, ID);
  const p = activer.args.p_payload;
  assertEquals(p.customer_id, "cus_1");
  assertEquals(p.setup_intent_id, "seti_1");
  assertEquals(p.payment_method_id, "pm_1");
  assertEquals(p.mandate_id, "mandate_1");
  assertEquals(p.echeances.length, 12);
  assertEquals(p.echeances[0], { rang: 1, date: "2027-01-23", montant_centimes: 1775 });
  assertEquals(p.echeances[1], { rang: 2, date: "2027-02-10", montant_centimes: 1775 });
  assertEquals(p.echeances[11].date, "2027-12-10");
  assertEquals(p.echeances.reduce((s: number, e: Json) => s + e.montant_centimes, 0), 21300);
  // Les quatre lectures, sur les identifiants relus.
  assertEquals(appels.map((a) => [a.methode, a.args]), [
    ["lireSession", "cs_test_1"], ["lireSetupIntent", "seti_1"], ["lireMoyenPaiement", "pm_1"], ["lireMandat", "mandate_1"],
  ]);
});

Deno.test("échéancier définitif : activation au soir de Paris, le jour de Paris compte (pas le jour UTC)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe();
  // 23 h 30 UTC le 16 = 00 h 30 le 17 à Paris ⇒ 17 + 7 = 24 janvier.
  await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: () => new Date("2027-01-16T23:30:00Z") });
  const p = etat.rpcs.find((x) => x.nom === "mensualisation_activer")!.args.p_payload;
  assertEquals(p.echeances[0].date, "2027-01-24");
});

Deno.test("session ouverte ou sans SetupIntent ⇒ mandat_incomplet, aucune écriture", async () => {
  for (const session of [
    { ok: true, data: { id: "cs_test_1", status: "open", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ID, livemode: false } },
    { ok: true, data: { id: "cs_test_1", status: "expired", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ID, livemode: false } },
    { ok: true, data: { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: null, customerId: "cus_1", mensualisationId: ID, livemode: false } },
  ] as Reponse[]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe, appels } = fauxStripe({ session: [session] });
    const { envoyer, envois } = fauxEnvoi();
    // Le statut de la session est rendu : l'edge ne rouvre une adhésion que sur une session ouverte ou expirée.
    assertEquals(await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT }), {
      ok: false, etat: "en_attente_mandat", code: "mandat_incomplet", session_statut: (session as Json).data.status,
    });
    assertEquals(ecritures(etat), []);
    assertEquals(envois.length, 0);
    assertEquals(appels.map((a) => a.methode), ["lireSession"]);
  }
});

Deno.test("aucune session liée ⇒ mandat_incomplet, rien n'est demandé à Stripe", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ stripe_session_id: null }));
  const { stripe, appels } = fauxStripe();
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" });
  assertEquals(appels, []);
  assertEquals(ecritures(etat), []);
});

Deno.test("SetupIntent en cours (processing) ⇒ SetupIntent noté, mandat_en_cours, pas d'activation ; rejoué une fois réussi ⇒ active", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe({
    setupIntent: [
      { ok: true, data: { status: "processing", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } },
      { ok: true, data: { status: "succeeded", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } },
    ],
  });
  const { envoyer, envois } = fauxEnvoi();
  const deps = { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "en_attente_mandat", code: "mandat_en_cours" });
  assertEquals(ecritures(etat).map((r) => [r.nom, r.args]), [
    ["mensualisation_noter", { p_id: ID, p_patch: { stripe_setup_intent_id: "seti_1" } }],
  ]);
  assertEquals(etat.ligne.stripe_setup_intent_id, "seti_1");
  assertEquals(etat.ligne.etat, "en_attente_mandat");
  assertEquals(envois.length, 0);

  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(etat.insertions, 1);
  assertEquals(envois.length, 1);
});

Deno.test("SetupIntent en cours mais la note échoue ⇒ erreur_interne (jamais mandat_en_cours sans trace)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ stripe_setup_intent_id: "seti_autre" }));
  const { stripe } = fauxStripe({
    setupIntent: [{ ok: true, data: { status: "processing", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" } }],
  });
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne" });
  assertEquals(etat.rpcs.filter((x) => x.nom === "mensualisation_activer"), []);
});

Deno.test("SetupIntent non abouti, sans moyen de paiement ou sans mandat ⇒ mandat_incomplet, aucune écriture", async () => {
  for (const si of [
    { status: "requires_payment_method", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" },
    { status: "canceled", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1" },
    { status: "succeeded", customerId: "cus_1", paymentMethodId: null, mandateId: "mandate_1" },
    { status: "succeeded", customerId: "cus_1", paymentMethodId: "pm_1", mandateId: null },
  ]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe } = fauxStripe({ setupIntent: [{ ok: true, data: si }] });
    const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" }, JSON.stringify(si));
    assertEquals(ecritures(etat), []);
  }
});

Deno.test("session d'une autre mensualisation ou d'un autre client Stripe ⇒ erreur_interne, aucune écriture", async () => {
  for (const data of [
    { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: "autre", livemode: false },
    { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: null, livemode: false },
    { id: "cs_test_1", status: "complete", mode: "setup", setupIntentId: "seti_1", customerId: "cus_2", mensualisationId: ID, livemode: false },
  ]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe, appels } = fauxStripe({ session: [{ ok: true, data }] });
    const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne", durable: true }, JSON.stringify(data));
    assertEquals(ecritures(etat), []);
    assertEquals(appels.map((a) => a.methode), ["lireSession"]);
  }
});

Deno.test("moyen de paiement autre que SEPA ⇒ erreur_interne ; mandat inactif ⇒ mandat_incomplet ; aucune écriture", async () => {
  const cas: Array<[Json, Json]> = [
    [{ moyen: [{ ok: true, data: { type: "card" } }] }, { code: "erreur_interne", durable: true }],
    [{ mandat: [{ ok: true, data: { status: "inactive" } }] }, { code: "mandat_incomplet" }],
  ];
  for (const [files, attendu] of cas) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe } = fauxStripe(files);
    const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    assertEquals(r as unknown, { ok: false, etat: "en_attente_mandat", ...attendu }, JSON.stringify(files));
    assertEquals(ecritures(etat), []);
  }
  // Mandat en attente de la banque (pending) : activé, Stripe tranchera au premier prélèvement.
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe({ mandat: [{ ok: true, data: { status: "pending" } }] });
  assertEquals(await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT }), { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(etat.insertions, 1);
});

Deno.test("Stripe injoignable à chacune des quatre lectures ⇒ stripe_indisponible, aucune écriture", async () => {
  for (const files of [{ session: [PANNE] }, { setupIntent: [PANNE] }, { moyen: [PANNE] }, { mandat: [PANNE] }]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe } = fauxStripe(files);
    const { envoyer, envois } = fauxEnvoi();
    const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT });
    assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" }, Object.keys(files)[0]);
    assertEquals(ecritures(etat), []);
    assertEquals(envois.length, 0);
  }
});

Deno.test("Stripe désactivé pour l'organisation ⇒ stripe_indisponible, rien demandé à Stripe, aucune écriture", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  etat.settings = { ...etat.settings, stripe: { ...etat.settings.stripe, enabled: false } };
  const { stripe, appels } = fauxStripe();
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" });
  assertEquals(appels, []);
  assertEquals(ecritures(etat), []);
});

Deno.test("client Stripe non configuré (coffre vide) ⇒ stripe_indisponible ; le journal ne porte que des identifiants", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  // Pas de client injecté : clientStripeOrg lit le coffre, qui ne répond rien (rpc inconnue dans la base simulée).
  let r: unknown;
  const lignes = await journalDe(async () => {
    r = await finaliser(admin, ID, { envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" });
  assertEquals(etat.rpcs.filter((x) => x.nom === "mensualisation_activer"), []);
  const texte = lignes.join(" ");
  for (const interdit of ["jeanne", "Martin", "rk_", "@"]) assert(!texte.includes(interdit), interdit);
});

Deno.test("activation refusée par la base ⇒ erreur_interne, code journalisé, aucun e-mail", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ nb_echeances: 11 }));
  const { stripe } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  let r: unknown;
  const lignes = await journalDe(async () => {
    r = await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT });
  });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne" });
  assert(lignes.some((l) => l.includes("echeancier_incoherent")), lignes.join(" / "));
  assertEquals(etat.insertions, 0);
  assertEquals(envois.length, 0);
});

Deno.test("e-mail en échec : non noté, renvoyé au prochain appel ; la mensualisation reste active", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe, appels } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi([false, true]);
  const deps = { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  // Confirmation non partie : signalée, pour que le webhook réponde 500 et soit rejoué.
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: false });
  assertEquals(etat.ligne.confirmation_sent_at, null);
  assertEquals(etat.ligne.etat, "active");
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(envois.length, 2);
  assertEquals(envois.map((e) => e.idempotencyKey), [`mens-confirmation-${ID}`, `mens-confirmation-${ID}`]);
  assertEquals(etat.ligne.confirmation_sent_at, "2027-01-16T10:00:00.000Z");
  assertEquals(etat.insertions, 1);
  assertEquals(appels.filter((a) => a.methode === "lireSession").length, 1);
});

Deno.test("webhook et retour simultanés : une seule série d'échéances, les deux envois portent la MÊME clé", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe();
  const cles: string[] = [];
  let ouvrir = () => {};
  const porte = new Promise<void>((r) => (ouvrir = r));
  const envoyer = async (e: EnvoiConfirmation) => {
    cles.push(e.idempotencyKey);
    if (cles.length === 2) ouvrir();
    await porte; // aucun des deux n'a noté l'envoi quand l'autre envoie
    return true;
  };
  const deps = { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT };
  const [a, b] = await Promise.all([finaliser(admin, ID, deps), finaliser(admin, ID, deps)]);
  assertEquals(a, { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(b, { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(cles, [`mens-confirmation-${ID}`, `mens-confirmation-${ID}`]);
  assertEquals(etat.insertions, 1);
  assertEquals(etat.echeances.length, 12);
});

Deno.test("mensualisation inconnue, abandonnée ou résiliée : rien n'est fait ; terminée : ok sans rien faire", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe, appels } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  const deps = { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT };
  assertEquals(await finaliser(admin, "99999999-2222-4333-8444-555555555555", deps), { ok: false, etat: "inconnue", code: "erreur_interne", durable: true });
  for (const e of ["abandonnee", "resiliee", "annulee"]) {
    etat.ligne.etat = e;
    assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: e, code: "erreur_interne", durable: true });
  }
  etat.ligne.etat = "terminee";
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "terminee" });
  assertEquals(appels, []);
  assertEquals(ecritures(etat), []);
  assertEquals(envois.length, 0);
});

Deno.test("ligne déjà active (webhook arrivé avant) : rien n'est relu chez Stripe, seule la confirmation part", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ etat: "active", stripe_setup_intent_id: "seti_1", stripe_mandate_id: "mandate_1" }));
  etat.echeances = Array.from({ length: 12 }, (_, i) => ({ rang: i + 1, date_prevue: `2027-${String(i + 1).padStart(2, "0")}-10`, montant_centimes: 1775 }));
  const { stripe, appels } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  assertEquals(await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, maintenant: MAINTENANT }), { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(appels, []);
  assertEquals(envois.length, 1);
  assertEquals(etat.rpcs.filter((x) => x.nom === "mensualisation_activer"), []);
});

Deno.test("échéancier de l'e-mail : une ligne par échéance, échappée, jointe par <br>", () => {
  assertEquals(
    echeancierHtml([{ date: "2027-01-22", montantCentimes: 1775 }, { date: "2027-02-01", montantCentimes: 123456 }]),
    "22 janvier : 17,75 €<br>1er février : 1 234,56 €",
  );
  assertEquals(echeancierHtml([]), "");
});

Deno.test("e-mail de confirmation : la phrase « contrat joint » n'y est que si le PDF est en pièce jointe", () => {
  const b = orgBranding({ brand_name: "Chauffage Dupont" });
  const echeances = [{ rang: 1, date: "2027-01-22", montantCentimes: 1775 }];
  const corps = DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL.html_body;
  const avec = htmlConfirmation(b, corps, { echeances, pieceJointe: { filename: "c.pdf", content: "QQ==" } }, {});
  const sans = htmlConfirmation(b, corps, { echeances }, {});
  assert(avec.includes("Votre contrat de mensualisation est joint à cet e-mail."));
  assert(!sans.includes("est joint"));
  assert(!sans.includes("{{PHRASE_CONTRAT}}") && !avec.includes("{{PHRASE_CONTRAT}}"));
  assert(!/<p>\s*<\/p>/.test(sans));
  // Un texte enregistré avant le repère : sa phrase suit la pièce jointe.
  const ancien = "<p>Bonjour</p><p>Votre contrat de mensualisation est joint à cet e-mail.</p>{{ECHEANCIER}}";
  assert(htmlConfirmation(b, ancien, { echeances, pieceJointe: { filename: "c.pdf", content: "QQ==" } }, {}).includes("est joint"));
  assert(!htmlConfirmation(b, ancien, { echeances }, {}).includes("est joint"));
});

Deno.test("session d'un autre mode (setup exigé) ou d'un autre environnement (livemode ≠ mode) ⇒ erreur_interne, aucune écriture", async () => {
  const base = { id: "cs_test_1", status: "complete", setupIntentId: "seti_1", customerId: "cus_1", mensualisationId: ID };
  for (const data of [{ ...base, mode: "payment", livemode: false }, { ...base, mode: "setup", livemode: true }]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { stripe, appels } = fauxStripe({ session: [{ ok: true, data }] });
    const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne", durable: true }, JSON.stringify(data));
    assertEquals(ecritures(etat), []);
    assertEquals(appels.map((a) => a.methode), ["lireSession"]);
  }
  // Organisation en mode réel : une session réelle passe.
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  etat.settings = { ...etat.settings, stripe: { ...etat.settings.stripe, mode: "live" } };
  const { stripe } = fauxStripe({ session: [{ ok: true, data: { ...base, mode: "setup", livemode: true } }] });
  assertEquals(await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT }),
    { ok: true, etat: "active", confirmation_envoyee: true });
});

Deno.test("activation refusée car un autre SetupIntent est déjà posé (setup_intent_deja_pose) ⇒ erreur_interne journalisée par son code", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  etat.codeActiver = "setup_intent_deja_pose";
  const { stripe } = fauxStripe();
  let r: unknown;
  const lignes = await journalDe(async () => {
    r = await finaliser(admin, ID, { stripe, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne" });
  assert(lignes.some((l) => l.includes("setup_intent_deja_pose")), lignes.join(" / "));
  assertEquals(etat.insertions, 0);
});

Deno.test("ligne active, confirmation absente et adresse manquante : confirmation_envoyee false à chaque appel", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe();
  const deps = { stripe, envoyerConfirmation: () => Promise.resolve(false), maintenant: MAINTENANT };
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: false });
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: false });
  assertEquals(etat.insertions, 1);
});

Deno.test("client sans aucune adresse (ni à l'accord ni sur la fiche) : confirmation_possible false, le webhook ne rejoue pas pour rien", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ accord_email: null }));
  etat.emailClient = null;
  const { stripe } = fauxStripe();
  const deps = { stripe, envoyerConfirmation: () => Promise.resolve(false), maintenant: MAINTENANT };
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: false, confirmation_possible: false });
  // Adresse présente (sur la fiche) mais envoi en échec : le champ n'apparaît pas (rejouable).
  const b = fauxAdmin(ligneEnAttente({ accord_email: null }));
  assertEquals(await finaliser(b.admin, ID, deps), { ok: true, etat: "active", confirmation_envoyee: false });
});

Deno.test("ligne illisible : erreur_interne sans durable (rejouable)", async () => {
  const { admin } = fauxAdmin(ligneEnAttente());
  const casse = { ...admin, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { code: "XX000" } }) }) }) }) };
  assertEquals(await finaliser(casse as Json, ID, { maintenant: MAINTENANT }), { ok: false, etat: "inconnue", code: "erreur_interne" });
});

// ── Contrat joint à la confirmation ──

const PDF_FAUX = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // « %PDF », en base64 : JVBERg==

Deno.test("contrat joint : l'e-mail reçoit le PDF en pièce jointe (nom du fichier, contenu en base64), l'activation n'attend pas", async () => {
  const { admin } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  const donnees: Json[] = [];
  const genererContrat = (d: Json) => {
    donnees.push(d);
    return Promise.resolve(PDF_FAUX);
  };
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, genererContrat, maintenant: MAINTENANT });
  assertEquals(r, { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(envois[0].pieceJointe, { filename: "Contrat-mensualisation-CTR-00457.pdf", content: "JVBERg==" });
  // Le contrat est celui de la ligne ACTIVÉE (relue après activation), avec ses 12 échéances.
  assertEquals(donnees.length, 1);
  assertEquals(donnees[0].echeances.length, 12);
});

Deno.test("contrat joint : génération en échec ⇒ e-mail sans pièce jointe, résultat ok, erreur journalisée (confirmation_sans_contrat)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { stripe } = fauxStripe();
  const { envoyer, envois } = fauxEnvoi();
  const genererContrat = () => Promise.reject(new Error("pdf cassé"));
  let r: Json;
  const journal = await journalDe(async () => {
    r = await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, genererContrat, maintenant: MAINTENANT });
  });
  assertEquals(r, { ok: true, etat: "active", confirmation_envoyee: true });
  assertEquals(envois.length, 1);
  assertEquals("pieceJointe" in envois[0] && envois[0].pieceJointe !== undefined, false);
  assertEquals(etat.ligne.etat, "active");
  assert(journal.some((l) => l.includes("confirmation_sans_contrat")), journal.join("\n"));
});

Deno.test("contrat joint : client sans adresse ⇒ le PDF n'est pas généré", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ accord_email: null }));
  etat.emailClient = null as unknown as string;
  const { stripe } = fauxStripe();
  const { envoyer } = fauxEnvoi([false]);
  let appels = 0;
  const genererContrat = () => (appels++, Promise.resolve(PDF_FAUX));
  const r = await finaliser(admin, ID, { stripe, envoyerConfirmation: envoyer, genererContrat, maintenant: MAINTENANT });
  assertEquals(r.ok, true);
  assertEquals(appels, 0);
});
