// deno test --node-modules-dir=none --allow-env supabase/functions/stripe-mensualisation-webhook/index.test.ts
// (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// Webhook Stripe de la mensualisation : traiterRequete branché sur le vrai traiterEvenement, base et finaliser simulés.
// Jamais de réseau, jamais de base réelle.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type DepsRequete, traiterRequete } from "./requete.ts";
import { type DepsEvenement, traiterEvenement } from "./traiter.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const MENS = "11111111-2222-4333-8444-555555555555";
const ECH = "22222222-3333-4444-8555-666666666666";
const SECRET = "whsec_test_secret";
const T0 = 1_800_000_000; // secondes
const MAINTENANT = () => T0 * 1000;
const URL_ORG = `https://exemple.supabase.co/functions/v1/stripe-mensualisation-webhook?org=${ORG}`;

/** Stripe-Signature : t=<t>,v1=HMAC-SHA256 hexadécimal de `<t>.<corps>`. */
async function signer(secret: string, t: number, corps: string): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(`${t}.${corps}`)));
  return `t=${t},v1=${Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

interface Simu {
  appels: Array<{ nom: string; args: Json }>;
  /** Réponse de stripe_apply_event ; par défaut l'effet attendu de la base pour l'effet reçu. */
  appliquer?: (evenement: Json, effet: Json) => { data: Json; error: Json };
  finaliser?: Array<{ ok: boolean; etat: string; code?: string; confirmation_envoyee?: boolean; confirmation_possible?: boolean; durable?: boolean }>;
  secret?: { secret: string | null; erreur: boolean };
  org?: { active: boolean; mode: "test" | "live" | null; erreur: boolean };
}

/** Effet tel que stripe_apply_event le décide pour une ligne trouvée dans l'organisation. */
function effetBase(effet: Json): string {
  if (effet?.cible === "finaliser") return "finaliser";
  if (effet?.cible === "echeance") return `echeance_${effet.etat}`;
  if (effet?.cible === "mensualisation") return `mensualisation_${effet.etat}`;
  return "etranger";
}

function simu(s: Partial<Simu> = {}): { deps: DepsRequete; s: Simu } {
  const etat: Simu = { appels: [], ...s };
  const lireOrg = (org: string) => {
    etat.appels.push({ nom: "orgActive", args: org });
    const r = etat.org ?? { active: true, mode: "test" as const, erreur: false };
    return Promise.resolve(r);
  };
  const depsEvenement: DepsEvenement = {
    appliquer(org, evenement, effet) {
      etat.appels.push({ nom: "appliquer", args: { org, evenement: structuredClone(evenement), effet: structuredClone(effet) } });
      if (etat.appliquer) return Promise.resolve(etat.appliquer(evenement, effet));
      return Promise.resolve({
        data: { ok: true, nouveau: true, effet: effetBase(effet), mensualisation_id: effet?.mensualisation_id ?? null },
        error: null,
      });
    },
    finaliser(id) {
      etat.appels.push({ nom: "finaliser", args: id });
      const file = etat.finaliser ?? [{ ok: true, etat: "active", confirmation_envoyee: true }];
      return Promise.resolve(file.length > 1 ? file.shift()! : file[0]);
    },
    stripeActive: (org) => lireOrg(org),
  };
  const deps: DepsRequete = {
    lireSecret(org) {
      etat.appels.push({ nom: "lireSecret", args: org });
      return Promise.resolve(etat.secret ?? { secret: SECRET, erreur: false });
    },
    traiterEvenement(org, evenement) {
      etat.appels.push({ nom: "traiterEvenement", args: { org } });
      return traiterEvenement(depsEvenement, org, evenement);
    },
    maintenant: MAINTENANT,
  };
  return { deps, s: etat };
}

async function poster(corps: string, opts: { url?: string; signature?: string | null; t?: number; secret?: string } = {}): Promise<Request> {
  const entetes: Record<string, string> = { "Content-Type": "application/json" };
  const signature = opts.signature === undefined ? await signer(opts.secret ?? SECRET, opts.t ?? T0, corps) : opts.signature;
  if (signature !== null) entetes["Stripe-Signature"] = signature;
  return new Request(opts.url ?? URL_ORG, { method: "POST", headers: entetes, body: corps });
}

async function corpsDe(r: Response): Promise<Json> {
  return JSON.parse(await r.text());
}

const noms = (s: Simu) => s.appels.map((a) => a.nom);
const appelsDe = (s: Simu, nom: string) => s.appels.filter((a) => a.nom === nom);

function evenement(type: string, objet: Json, extra: Json = {}): string {
  return JSON.stringify({ id: "evt_1", object: "event", type, created: T0 - 10, livemode: false, data: { object: objet }, ...extra });
}

const SESSION_COMPLETE = (extra: Json = {}) =>
  evenement("checkout.session.completed", {
    id: "cs_test_1", object: "checkout.session", mode: "setup", status: "complete",
    customer_details: { email: "jeanne@exemple.fr", name: "Jeanne Martin" },
    metadata: { org_id: ORG, mensualisation_id: MENS, contract_id: "c1" },
    ...extra,
  });

/** Journal capturé (console.error, console.warn, console.log) le temps de `f`. */
async function journalDe(f: () => Promise<unknown>): Promise<string[]> {
  const lignes: string[] = [];
  const avant = { e: console.error, w: console.warn, l: console.log };
  const capter = (...a: unknown[]) => lignes.push(a.map(String).join(" "));
  console.error = capter;
  console.warn = capter;
  console.log = capter;
  try {
    await f();
  } finally {
    console.error = avant.e;
    console.warn = avant.w;
    console.log = avant.l;
  }
  return lignes;
}

// ── Review Focus 5 : signature ──────────────────────────────────────────────

Deno.test("signature fausse ⇒ 400, ni l'organisation ni le contenu ne sont lus", async () => {
  const { deps, s } = simu();
  const corps = SESSION_COMPLETE();
  const r = await traiterRequete(deps, await poster(corps, { signature: `t=${T0},v1=${"0".repeat(64)}` }));
  assertEquals(r.status, 400);
  assertEquals((await corpsDe(r)).error, "signature_invalide");
  assertEquals(noms(s), ["lireSecret"]);
});

Deno.test("signature calculée avec un autre secret ⇒ 400", async () => {
  const { deps, s } = simu();
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE(), { secret: "whsec_autre" }));
  assertEquals(r.status, 400);
  assertEquals(noms(s), ["lireSecret"]);
});

Deno.test("en-tête Stripe-Signature absent ⇒ 400", async () => {
  const { deps, s } = simu();
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE(), { signature: null }));
  assertEquals(r.status, 400);
  assertEquals((await corpsDe(r)).error, "signature_invalide");
  assertEquals(noms(s), ["lireSecret"]);
});

Deno.test("horodatage de 301 s ⇒ 400 ; 300 s ⇒ accepté", async () => {
  const a = simu();
  const r1 = await traiterRequete(a.deps, await poster(SESSION_COMPLETE(), { t: T0 - 301 }));
  assertEquals(r1.status, 400);
  assertEquals(noms(a.s), ["lireSecret"]);
  const b = simu();
  const r2 = await traiterRequete(b.deps, await poster(SESSION_COMPLETE(), { t: T0 - 300 }));
  assertEquals(r2.status, 200);
});

Deno.test("corps modifié après signature ⇒ 400", async () => {
  const { deps, s } = simu();
  const corps = SESSION_COMPLETE();
  const signature = await signer(SECRET, T0, corps);
  const r = await traiterRequete(deps, await poster(corps.replace("cs_test_1", "cs_test_2"), { signature }));
  assertEquals(r.status, 400);
  assertEquals(noms(s), ["lireSecret"]);
});

Deno.test("corps aux espaces irréguliers signé tel quel ⇒ 200 (le corps brut est vérifié, jamais resérialisé)", async () => {
  const { deps, s } = simu();
  const corps = '{ "id":"evt_1",  "type":"invoice.paid", "livemode":false, "data":{"object":{}} }';
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals(await corpsDe(r), { ok: true, effet: "etranger" });
  assertEquals(appelsDe(s, "appliquer")[0].args.effet, { cible: "aucun" });
});

// ── Requête ─────────────────────────────────────────────────────────────────

Deno.test("santé : GET et HEAD ⇒ 200 ; PUT ⇒ 405 ; rien n'est lu", async () => {
  const { deps, s } = simu();
  const g = await traiterRequete(deps, new Request(URL_ORG));
  assertEquals(g.status, 200);
  assertEquals(await corpsDe(g), { ok: true });
  assertEquals((await traiterRequete(deps, new Request(URL_ORG, { method: "HEAD" }))).status, 200);
  assertEquals((await traiterRequete(deps, new Request(URL_ORG, { method: "PUT", body: "x" }))).status, 405);
  assertEquals(s.appels.length, 0);
});

Deno.test("?org= absent ou mal formé ⇒ 400 org_invalide, le coffre n'est pas lu", async () => {
  for (const url of ["https://exemple.supabase.co/functions/v1/stripe-mensualisation-webhook", URL_ORG.replace(ORG, "pas-un-uuid")]) {
    const { deps, s } = simu();
    const r = await traiterRequete(deps, await poster(SESSION_COMPLETE(), { url }));
    assertEquals(r.status, 400);
    assertEquals((await corpsDe(r)).error, "org_invalide");
    assertEquals(s.appels.length, 0);
  }
});

Deno.test("?org= en majuscules ⇒ même traitement, organisation en minuscules partout", async () => {
  const { deps, s } = simu();
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE(), { url: URL_ORG.replace(ORG, ORG.toUpperCase()) }));
  assertEquals(r.status, 200);
  assertEquals(appelsDe(s, "lireSecret")[0].args, ORG);
  assertEquals(appelsDe(s, "appliquer")[0].args.org, ORG);
});

Deno.test("organisation inconnue ou sans secret ⇒ 500 secret_non_configure ; coffre illisible ⇒ 500 erreur_interne", async () => {
  const a = simu({ secret: { secret: null, erreur: false } });
  const r1 = await traiterRequete(a.deps, await poster(SESSION_COMPLETE()));
  assertEquals(r1.status, 500);
  assertEquals((await corpsDe(r1)).error, "secret_non_configure");
  assertEquals(noms(a.s), ["lireSecret"]);
  const b = simu({ secret: { secret: null, erreur: true } });
  const r2 = await traiterRequete(b.deps, await poster(SESSION_COMPLETE()));
  assertEquals(r2.status, 500);
  assertEquals((await corpsDe(r2)).error, "erreur_interne");
});

Deno.test("I2 : Stripe coupé (enabled faux, ou sans mode) ⇒ signature vérifiée, événement d'échéance appliqué, 200 ; réglages non lus", async () => {
  for (const org of [{ active: false, mode: "test" as const, erreur: false }, { active: true, mode: null, erreur: false }, { active: false, mode: null, erreur: true }]) {
    const { deps, s } = simu({ org });
    const corps = evenement("payment_intent.succeeded", {
      id: "pi_1", object: "payment_intent", status: "succeeded", metadata: { org_id: ORG, mensualisation_id: MENS, echeance_id: ECH },
    });
    const r = await traiterRequete(deps, await poster(corps));
    assertEquals(r.status, 200);
    assertEquals((await corpsDe(r)).effet, "echeance_confirmee");
    assertEquals(appelsDe(s, "appliquer").length, 1);
    assertEquals(appelsDe(s, "orgActive").length, 0);
    // Signature fausse : toujours refusée, rien n'est appliqué.
    const f = simu({ org });
    const faux = await traiterRequete(f.deps, await poster(corps, { secret: "whsec_autre" }));
    assertEquals(faux.status, 400);
    assertEquals(appelsDe(f.s, "appliquer").length, 0);
  }
});

Deno.test("I2 : Stripe coupé ⇒ mandat résilié et litige appliqués (200)", async () => {
  const { deps, s } = simu({ org: { active: false, mode: "live", erreur: false } });
  const mandat = evenement("mandate.updated", { id: "mandate_1", object: "mandate", status: "inactive" }, { id: "evt_m" });
  assertEquals((await traiterRequete(deps, await poster(mandat))).status, 200);
  const litige = evenement("charge.dispute.created", { id: "dp_1", object: "dispute", payment_intent: "pi_1", reason: "fraudulent" }, { id: "evt_d" });
  assertEquals((await traiterRequete(deps, await poster(litige))).status, 200);
  assertEquals(appelsDe(s, "appliquer").map((a) => a.args.effet.cible), ["mensualisation", "echeance"]);
});

Deno.test("I2 : Stripe coupé ⇒ la finalisation d'un mandat reste refusée (finaliser rend stripe_indisponible), 200 journalisé", async () => {
  const { deps, s } = simu({
    org: { active: false, mode: "test", erreur: false },
    finaliser: [{ ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" }],
  });
  const lignes = await journalDe(async () => {
    assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200);
  });
  assertEquals(appelsDe(s, "finaliser").length, 1);
  assertEquals(appelsDe(s, "orgActive").length, 1);
  assert(lignes.some((l) => l.includes("stripe_desactive")), lignes.join(" / "));
});
Deno.test("corps non JSON, ou sans id / type texte ⇒ 400 corps_invalide", async () => {
  for (const corps of ["pas du json", "[]", '{"id":"evt_1"}', '{"id":1,"type":"x"}', "null"]) {
    const { deps, s } = simu();
    const r = await traiterRequete(deps, await poster(corps));
    assertEquals(r.status, 400, corps);
    assertEquals((await corpsDe(r)).error, "corps_invalide");
    assertEquals(appelsDe(s, "traiterEvenement").length, 0);
  }
});

// ── Review Focus 2 : événement qui n'est pas à nous ────────────────────────

Deno.test("payment_intent.succeeded sans métadonnée (webshop) ⇒ effet { cible: 'aucun' }, 200, finaliser jamais appelée", async () => {
  const { deps, s } = simu();
  const corps = evenement("payment_intent.succeeded", { id: "pi_shop", object: "payment_intent", status: "succeeded", metadata: { order: "42" } });
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals(appelsDe(s, "appliquer")[0].args.effet, { cible: "aucun" });
  assertEquals(appelsDe(s, "finaliser").length, 0);
});

Deno.test("I1 : événement livemode: true reçu par une organisation en mode test ⇒ effet transmis à la base (elle compare au mode de la LIGNE), finaliser appelée si la base le dit", async () => {
  const { deps, s } = simu();
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE().replace('"livemode":false', '"livemode":true')));
  assertEquals(r.status, 200);
  assertEquals(appelsDe(s, "appliquer")[0].args.effet, { cible: "finaliser", mensualisation_id: MENS, session_id: "cs_test_1" });
  assertEquals(appelsDe(s, "appliquer")[0].args.evenement.livemode, true);
  assertEquals(appelsDe(s, "finaliser").length, 1);
});

Deno.test("I1 : échec d'un vrai prélèvement reçu alors que l'organisation est repassée en essai ⇒ appliqué (effet échéance), 200", async () => {
  const { deps, s } = simu({ org: { active: true, mode: "test", erreur: false } });
  const corps = evenement("payment_intent.payment_failed", {
    id: "pi_reel", object: "payment_intent", status: "requires_payment_method", last_payment_error: { code: "insufficient_funds" },
    metadata: { org_id: ORG, mensualisation_id: MENS, echeance_id: ECH },
  }, { livemode: true });
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals((await corpsDe(r)).effet, "echeance_echouee");
  assertEquals(appelsDe(s, "appliquer")[0].args.effet.cible, "echeance");
});

Deno.test("I1 : la base ne trouve aucune ligne de ce mode ⇒ etranger, 200 (consigné une fois)", async () => {
  const { deps } = simu({
    org: { active: true, mode: "live", erreur: false },
    appliquer: () => ({ data: { ok: true, nouveau: true, effet: "etranger", mensualisation_id: null }, error: null }),
  });
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE()));
  assertEquals(r.status, 200);
  assertEquals((await corpsDe(r)).effet, "etranger");
});

Deno.test("la charge utile passée à appliquer est l'extrait réduit : ni e-mail ni nom du client", async () => {
  const { deps, s } = simu();
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE()));
  assertEquals(r.status, 200);
  const arg = appelsDe(s, "appliquer")[0].args.evenement;
  assert(!JSON.stringify(arg).includes("@"));
  assert(!JSON.stringify(arg).includes("Jeanne"));
  assertEquals(arg.id, "evt_1");
  assertEquals(arg.objet.metadata.mensualisation_id, MENS);
});

// ── Review Focus 4 : écriture, rejeu, finaliser ────────────────────────────

Deno.test("appliquer en erreur (RPC) ⇒ 500, finaliser non appelée", async () => {
  const { deps, s } = simu({ appliquer: () => ({ data: null, error: { code: "40001", message: "jeanne@exemple.fr" } }) });
  const lignes = await journalDe(async () => {
    const r = await traiterRequete(deps, await poster(SESSION_COMPLETE()));
    assertEquals(r.status, 500);
    assertEquals((await corpsDe(r)).error, "echec");
  });
  assertEquals(appelsDe(s, "finaliser").length, 0);
  assert(!lignes.join(" ").includes("@"), lignes.join(" / "));
});

Deno.test("appliquer : parametres_invalides ⇒ ignoré (200) ; organisation_inconnue ou réponse vide ⇒ 500", async () => {
  const a = simu({ appliquer: () => ({ data: { ok: false, code: "parametres_invalides" }, error: null }) });
  assertEquals((await traiterRequete(a.deps, await poster(SESSION_COMPLETE()))).status, 200);
  assertEquals(appelsDe(a.s, "finaliser").length, 0);
  const b = simu({ appliquer: () => ({ data: { ok: false, code: "organisation_inconnue" }, error: null }) });
  assertEquals((await traiterRequete(b.deps, await poster(SESSION_COMPLETE()))).status, 500);
  const c = simu({ appliquer: () => ({ data: null, error: null }) });
  assertEquals((await traiterRequete(c.deps, await poster(SESSION_COMPLETE()))).status, 500);
});

Deno.test("appliquer qui lève ⇒ 500", async () => {
  const { deps } = simu({
    appliquer: () => {
      throw new Error("réseau");
    },
  });
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 500);
});

Deno.test("checkout.session.completed ⇒ effet finaliser transmis, finaliser appelée avec l'identifiant rendu par la base", async () => {
  const AUTRE = "99999999-8888-4777-8666-555555555555";
  const { deps, s } = simu({
    appliquer: () => ({ data: { ok: true, nouveau: true, effet: "finaliser", mensualisation_id: AUTRE }, error: null }),
  });
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE()));
  assertEquals(r.status, 200);
  assertEquals(await corpsDe(r), { ok: true, effet: "finaliser" });
  assertEquals(appelsDe(s, "appliquer")[0].args.effet, { cible: "finaliser", mensualisation_id: MENS, session_id: "cs_test_1" });
  assertEquals(appelsDe(s, "finaliser").map((a) => a.args), [AUTRE]);
});

Deno.test("rejeu (nouveau: false, effet finaliser) ⇒ finaliser rappelée", async () => {
  const { deps, s } = simu({
    appliquer: () => ({ data: { ok: true, nouveau: false, effet: "finaliser", mensualisation_id: MENS }, error: null }),
  });
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200);
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200);
  assertEquals(appelsDe(s, "finaliser").length, 2);
});

Deno.test("effet finaliser sans identifiant de mensualisation ⇒ 500", async () => {
  const { deps, s } = simu({
    appliquer: () => ({ data: { ok: true, nouveau: true, effet: "finaliser", mensualisation_id: null }, error: null }),
  });
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 500);
  assertEquals(appelsDe(s, "finaliser").length, 0);
});

Deno.test("finaliser : stripe_indisponible (panne) ou erreur_interne ⇒ 500 ; mandat_incomplet ⇒ 200", async () => {
  for (const [res, statut] of [
    [{ ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" }, 500],
    [{ ok: false, etat: "en_attente_mandat", code: "erreur_interne" }, 500],
    [{ ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" }, 200],
  ] as const) {
    const { deps } = simu({ finaliser: [res] });
    assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, statut, res.code);
  }
});

Deno.test("finaliser : mandat_en_cours ⇒ 500 (Stripe rejoue jusqu'à ce que le mandat aboutisse)", async () => {
  const { deps } = simu({ finaliser: [{ ok: false, etat: "en_attente_mandat", code: "mandat_en_cours" }] });
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 500);
});

Deno.test("finaliser : stripe_indisponible parce que l'organisation a coupé Stripe ⇒ 200 journalisé ; relecture illisible ⇒ 500", async () => {
  const a = simu({
    finaliser: [{ ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" }],
    org: { active: false, mode: "test", erreur: false },
  });
  const lignes = await journalDe(async () => {
    assertEquals((await traiterRequete(a.deps, await poster(SESSION_COMPLETE()))).status, 200);
  });
  assertEquals(appelsDe(a.s, "orgActive").length, 1);
  assert(lignes.some((l) => l.includes("stripe_desactive")), lignes.join(" / "));
  const b = simu({
    finaliser: [{ ok: false, etat: "en_attente_mandat", code: "stripe_indisponible" }],
    org: { active: false, mode: null, erreur: true },
  });
  assertEquals((await traiterRequete(b.deps, await poster(SESSION_COMPLETE()))).status, 500);
});
Deno.test("finaliser ok mais confirmation non partie ⇒ 500 (Stripe rejoue) ; partie ⇒ 200", async () => {
  const a = simu({ finaliser: [{ ok: true, etat: "active", confirmation_envoyee: false }] });
  assertEquals((await traiterRequete(a.deps, await poster(SESSION_COMPLETE()))).status, 500);
  const b = simu({ finaliser: [{ ok: true, etat: "active", confirmation_envoyee: true }] });
  assertEquals((await traiterRequete(b.deps, await poster(SESSION_COMPLETE()))).status, 200);
  const c = simu({ finaliser: [{ ok: true, etat: "terminee" }] });
  assertEquals((await traiterRequete(c.deps, await poster(SESSION_COMPLETE()))).status, 200);
});

Deno.test("finaliser ok, confirmation impossible (client sans adresse) ⇒ 200 journalisé", async () => {
  const { deps } = simu({ finaliser: [{ ok: true, etat: "active", confirmation_envoyee: false, confirmation_possible: false }] });
  const lignes = await journalDe(async () => {
    assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200);
  });
  assert(lignes.some((l) => l.includes(MENS)), lignes.join(" / "));
});

Deno.test("finaliser qui lève ⇒ 500", async () => {
  const { deps } = simu();
  const depsCassees: DepsRequete = {
    ...deps,
    traiterEvenement: (org, ev) =>
      traiterEvenement({
        appliquer: () => Promise.resolve({ data: { ok: true, nouveau: true, effet: "finaliser", mensualisation_id: MENS }, error: null }),
        finaliser: () => Promise.reject(new Error("panne")),
        stripeActive: () => Promise.resolve({ active: true, mode: "test", erreur: false }),
      }, org, ev),
  };
  assertEquals((await traiterRequete(depsCassees, await poster(SESSION_COMPLETE()))).status, 500);
});

Deno.test("événement déjà consigné sans effet externe ⇒ 200, finaliser non appelée", async () => {
  for (const effet of ["echeance_confirmee", "sans_changement", "transition_refusee", "etranger"]) {
    const { deps, s } = simu({
      appliquer: () => ({ data: { ok: true, nouveau: false, effet, mensualisation_id: MENS }, error: null }),
    });
    const corps = evenement("payment_intent.succeeded", {
      id: "pi_1", object: "payment_intent", status: "succeeded", metadata: { mensualisation_id: MENS, echeance_id: ECH },
    });
    const r = await traiterRequete(deps, await poster(corps));
    assertEquals(r.status, 200, effet);
    assertEquals(await corpsDe(r), { ok: true, effet });
    assertEquals(appelsDe(s, "finaliser").length, 0);
  }
});

Deno.test("paiement_different ⇒ console.error explicite (deux paiements pour une échéance), 200", async () => {
  const { deps } = simu({
    appliquer: () => ({ data: { ok: true, nouveau: true, effet: "paiement_different", mensualisation_id: MENS }, error: null }),
  });
  const corps = evenement("payment_intent.succeeded", {
    id: "pi_2", object: "payment_intent", status: "succeeded", metadata: { mensualisation_id: MENS, echeance_id: ECH },
  });
  const lignes = await journalDe(async () => {
    assertEquals((await traiterRequete(deps, await poster(corps))).status, 200);
  });
  assert(lignes.some((l) => l.includes("paiement_different") && l.includes("evt_1") && l.includes(MENS)), lignes.join(" / "));
});

Deno.test("payment_intent.payment_failed avec métadonnées ⇒ effet échéance échouée, 200", async () => {
  const { deps, s } = simu();
  const corps = evenement("payment_intent.payment_failed", {
    id: "pi_1", object: "payment_intent", status: "requires_payment_method",
    last_payment_error: { code: "insufficient_funds" },
    metadata: { org_id: ORG, mensualisation_id: MENS, echeance_id: ECH },
  });
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals(appelsDe(s, "appliquer")[0].args.effet, {
    cible: "echeance", etat: "echouee", payment_intent_id: "pi_1", echeance_id: ECH, mensualisation_id: MENS, cause: "insufficient_funds",
  });
  assertEquals(await corpsDe(r), { ok: true, effet: "echeance_echouee" });
});

Deno.test("journal : jamais le corps, la signature ni le secret", async () => {
  const { deps } = simu({ appliquer: () => ({ data: null, error: { code: "XX000" } }) });
  const corps = SESSION_COMPLETE();
  const signature = await signer(SECRET, T0, corps);
  const lignes = await journalDe(async () => {
    await traiterRequete(deps, await poster(corps, { signature }));
    await traiterRequete(deps, await poster(corps, { signature: `t=${T0},v1=${"a".repeat(64)}` }));
  });
  const tout = lignes.join(" / ");
  assert(!tout.includes(SECRET));
  assert(!tout.includes(signature.slice(-20)));
  assert(!tout.includes("jeanne"));
  assert(!tout.includes("customer_details"));
});

// ── Corrections après relecture ─────────────────────────────────────────────

Deno.test("finaliser : refus durable (ok: false, durable) ⇒ 200 journalisé par code ; le même code sans durable ⇒ 500", async () => {
  for (const etat of ["resiliee", "abandonnee", "en_attente_mandat"]) {
    const { deps } = simu({ finaliser: [{ ok: false, etat, code: "erreur_interne", durable: true }] });
    const lignes = await journalDe(async () => {
      assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200, etat);
    });
    assert(lignes.some((l) => l.includes("erreur_interne") && l.includes("durable") && l.includes(MENS)), lignes.join(" / "));
  }
  const { deps } = simu({ finaliser: [{ ok: false, etat: "en_attente_mandat", code: "erreur_interne" }] });
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 500);
});

Deno.test("corps trop gros : Content-Length > 256 Ko ⇒ 413 ; corps lu > 256 Ko ⇒ 413 ; rien n'est lu", async () => {
  const a = simu();
  const corps = SESSION_COMPLETE();
  const req = new Request(URL_ORG, {
    method: "POST", body: corps,
    headers: { "Content-Length": String(256 * 1024 + 1), "Stripe-Signature": await signer(SECRET, T0, corps) },
  });
  const r1 = await traiterRequete(a.deps, req);
  assertEquals(r1.status, 413);
  assertEquals((await corpsDe(r1)).error, "corps_trop_gros");
  assertEquals(a.s.appels.length, 0);

  const b = simu();
  const gros = evenement("invoice.paid", { id: "in_1", note: "x".repeat(256 * 1024) });
  const r2 = await traiterRequete(b.deps, await poster(gros));
  assertEquals(r2.status, 413);
  assertEquals(b.s.appels.length, 0);

  // Juste sous la limite : traité.
  const c = simu();
  const base = evenement("invoice.paid", { id: "in_1", note: "" });
  const juste = evenement("invoice.paid", { id: "in_1", note: "x".repeat(256 * 1024 - new TextEncoder().encode(base).length) });
  assertEquals(new TextEncoder().encode(juste).length, 256 * 1024);
  assertEquals((await traiterRequete(c.deps, await poster(juste))).status, 200);
});

Deno.test("effet_invalide rendu par la base ⇒ 200 journalisé", async () => {
  const { deps } = simu({ appliquer: () => ({ data: { ok: true, nouveau: true, effet: "effet_invalide", mensualisation_id: null }, error: null }) });
  const lignes = await journalDe(async () => {
    assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE()))).status, 200);
  });
  assert(lignes.some((l) => l.includes("effet_invalide") && l.includes("evt_1")), lignes.join(" / "));
});

Deno.test("plusieurs v1 dont un seul bon ⇒ 200", async () => {
  const { deps } = simu();
  const corps = SESSION_COMPLETE();
  const bonne = (await signer(SECRET, T0, corps)).split(",")[1];
  const signature = `t=${T0},v1=${"0".repeat(64)},${bonne},v1=${"f".repeat(64)}`;
  assertEquals((await traiterRequete(deps, await poster(corps, { signature }))).status, 200);
});

Deno.test("horodatage dans le futur au-delà de 300 s ⇒ 400", async () => {
  const { deps, s } = simu();
  assertEquals((await traiterRequete(deps, await poster(SESSION_COMPLETE(), { t: T0 + 301 }))).status, 400);
  assertEquals(noms(s), ["lireSecret"]);
});

Deno.test("litige du webshop (paiement inconnu de l'organisation) ⇒ 200, seule la consignation, finaliser non appelée", async () => {
  const { deps, s } = simu({ appliquer: () => ({ data: { ok: true, nouveau: true, effet: "etranger", mensualisation_id: null }, error: null }) });
  const corps = evenement("charge.dispute.created", { id: "dp_1", object: "dispute", payment_intent: "pi_shop", reason: "fraudulent" });
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals(await corpsDe(r), { ok: true, effet: "etranger" });
  assertEquals(appelsDe(s, "appliquer").length, 1);
  assertEquals(appelsDe(s, "finaliser").length, 0);
});

Deno.test("session Checkout en mode paiement (webshop) ⇒ effet { cible: 'aucun' }, 200, finaliser non appelée", async () => {
  const { deps, s } = simu();
  const corps = evenement("checkout.session.completed", {
    id: "cs_shop", object: "checkout.session", mode: "payment", status: "complete", metadata: { mensualisation_id: MENS },
  });
  const r = await traiterRequete(deps, await poster(corps));
  assertEquals(r.status, 200);
  assertEquals(appelsDe(s, "appliquer").map((a) => a.args.effet), [{ cible: "aucun" }]);
  assertEquals(appelsDe(s, "finaliser").length, 0);
});

Deno.test("secret vide au coffre ⇒ traité comme absent (500 secret_non_configure), aucune signature acceptée", async () => {
  const { deps, s } = simu({ secret: { secret: "", erreur: false } });
  const r = await traiterRequete(deps, await poster(SESSION_COMPLETE()));
  assertEquals(r.status, 500);
  assertEquals((await corpsDe(r)).error, "secret_non_configure");
  assertEquals(noms(s), ["lireSecret"]);
});
