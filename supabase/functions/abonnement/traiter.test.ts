// deno test --node-modules-dir=none --allow-env supabase/functions/abonnement/traiter.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { type Deps, type Dossier, finEssaiStripe, traiter } from "./traiter.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2027-01-10T12:00:00Z");
const PRIX = { id: "price_1", montantCentimes: 4900, devise: "eur", intervalle: "month", nombre: 1, tauxTva: "txr_1" as string | null };

function monde(o: { dossier?: Partial<Dossier> | null; statuts?: string[]; prix?: unknown; inclus?: boolean; retenu?: string; version?: string | null; perimee?: boolean } = {}) {
  // deno-lint-ignore no-explicit-any
  const appels: Record<string, any[]> = { client: [], session: [], portail: [], poser: [], accepter: [] };
  const ok = <T>(data: T) => Promise.resolve({ ok: true as const, data });
  const deps = {
    appUrl: "https://app.test",
    maintenant: () => T0,
    lireDossier: () =>
      Promise.resolve(o.dossier === null ? null : { etat: "termine", nom: "Atelier", stripe_customer_id: null, fin_essai_le: null, ...o.dossier }),
    poserClient: (_: string, c: string) => (appels.poser.push(c), Promise.resolve(o.retenu ?? c)),
    conditionsEnVigueur: () => Promise.resolve(o.version === undefined ? "2027-01" : o.version),
    accepterConditions: (org: string, user: string, v: string) => (appels.accepter.push([org, user, v]), Promise.resolve(!o.perimee)),
    stripe: {
      lirePrix: () => ok(o.prix === undefined ? PRIX : o.prix),
      lireTauxTva: () => ok({ pourcent: 20, inclus: o.inclus ?? false, actif: true }),
      listerStatutsAbonnements: () => ok({ statuts: o.statuts ?? [] }),
      creerClient: (p: unknown) => (appels.client.push(p), ok({ id: "cus_1" })),
      creerSessionAbonnement: (p: unknown) => (appels.session.push(p), ok({ url: "https://checkout.stripe.com/1" })),
      creerSessionPortail: (p: unknown) => (appels.portail.push(p), ok({ url: "https://billing.stripe.com/1" })),
    },
  } as unknown as Deps;
  const lancer = (action: string, email: string | null = "a@b.fr", conditions: string | null = "2027-01") =>
    traiter(deps, { action, orgId: ORG, userId: "u1", email, conditions });
  return { deps, appels, lancer };
}

Deno.test("finEssaiStripe : jours gardés, 49 h au moins, null une fois terminé", () => {
  const s = (iso: string) => Date.parse(iso) / 1000;
  assertEquals(finEssaiStripe("2027-01-14T23:00:00Z", T0), s("2027-01-14T23:00:00Z"));
  assertEquals(finEssaiStripe("2027-01-11T23:00:00Z", T0), T0 / 1000 + 49 * 3600);
  assertEquals(finEssaiStripe("2027-01-10T11:00:00Z", T0), null);
  assertEquals(finEssaiStripe(null, T0), null);
});

Deno.test("prix : HT, TVA et TTC", async () => {
  assertEquals(await monde().lancer("prix"), { status: 200, corps: { data: { ht_centimes: 4900, tva_pourcent: 20, ttc_centimes: 5880 } } });
});

Deno.test("prix absent, sans TVA, annuel ou TTC : vente refusée", async () => {
  for (const o of [{ prix: null }, { prix: { ...PRIX, tauxTva: null } }, { prix: { ...PRIX, intervalle: "year" } }, { inclus: true }]) {
    const m = monde(o);
    assertEquals((await m.lancer("souscrire")).corps.error, "prix_mal_configure");
    assertEquals(m.appels.client.length + m.appels.session.length, 0);
  }
});

Deno.test("souscrire : premier passage crée le client, le client retenu par la base sert", async () => {
  const m = monde({ retenu: "cus_premier" });
  const r = await m.lancer("souscrire");
  assertEquals(r, { status: 200, corps: { data: { url: "https://checkout.stripe.com/1" } } });
  assertEquals(m.appels.poser, ["cus_1"]);
  assertEquals(m.appels.session[0].customerId, "cus_premier");
  assertEquals(m.appels.session[0].finEssai, null);
  assertEquals(m.appels.session[0].metadata.org_id, ORG);
});

Deno.test("souscrire : acceptation des conditions notée avant Stripe", async () => {
  const m = monde();
  await m.lancer("souscrire");
  assertEquals(m.appels.accepter, [[ORG, "u1", "2027-01"]]);
});

Deno.test("souscrire sans la version en vigueur : refusé, rien n'est créé chez Stripe", async () => {
  const cas: [ReturnType<typeof monde>, string | null, string][] = [
    [monde(), null, "conditions_a_accepter"],
    [monde(), "2026-12", "conditions_a_accepter"],
    [monde({ perimee: true }), "2027-01", "conditions_a_accepter"],
    [monde({ version: null }), "2027-01", "conditions_non_publiees"],
    [monde({ version: null }), null, "conditions_non_publiees"],
  ];
  for (const [m, version, code] of cas) {
    assertEquals((await m.lancer("souscrire", "a@b.fr", version)).corps.error, code);
    assertEquals(m.appels.client.length + m.appels.session.length, 0);
  }
  // Une version refusée d'avance n'est jamais notée.
  assertEquals(cas.map(([m]) => m.appels.accepter.length), [0, 0, 1, 0, 0]);
});

Deno.test("souscrire pendant le mois offert : premier paiement à la fin", async () => {
  const m = monde({ dossier: { etat: "essai", fin_essai_le: "2027-01-14T23:00:00Z" } });
  await m.lancer("souscrire");
  assertEquals(m.appels.session[0].finEssai, Date.parse("2027-01-14T23:00:00Z") / 1000);
});

Deno.test("souscrire : refusé si déjà abonné, dans Arpet ou seulement chez Stripe", async () => {
  for (const etat of ["abonne", "paiement_refuse"]) assertEquals((await monde({ dossier: { etat } }).lancer("souscrire")).corps.error, "deja_abonne");
  const retard = monde({ dossier: { stripe_customer_id: "cus_1" }, statuts: ["canceled", "active"] });
  assertEquals((await retard.lancer("souscrire")).corps.error, "deja_abonne");
  assertEquals(retard.appels.session.length, 0);
  const libre = monde({ dossier: { etat: "resilie", stripe_customer_id: "cus_1" }, statuts: ["canceled"] });
  assertEquals((await libre.lancer("souscrire")).status, 200);
  assertEquals(libre.appels.client.length, 0);
});

Deno.test("refus : entreprise hors abonnement, inconnue, sans adresse, action inconnue, Stripe non réglé", async () => {
  for (const etat of ["client", "test", "ouvert"]) assertEquals((await monde({ dossier: { etat } }).lancer("souscrire")).corps.error, "non_concerne");
  assertEquals((await monde({ dossier: null }).lancer("souscrire")).status, 404);
  assertEquals((await monde().lancer("souscrire", null)).corps.error, "email_manquant");
  assertEquals((await monde().lancer("autre")).status, 400);
  const m = monde();
  assertEquals((await traiter({ ...m.deps, stripe: null }, { action: "prix", orgId: ORG, userId: "u", email: null })).corps.error, "non_configure");
});

Deno.test("gerer : portail du client, refusé sans client", async () => {
  assertEquals((await monde().lancer("gerer")).corps.error, "sans_abonnement");
  const m = monde({ dossier: { etat: "abonne", stripe_customer_id: "cus_1" } });
  assertEquals((await m.lancer("gerer")).corps.data, { url: "https://billing.stripe.com/1" });
  assertEquals(m.appels.portail[0].returnUrl, "https://app.test/settings/abonnement");
});
