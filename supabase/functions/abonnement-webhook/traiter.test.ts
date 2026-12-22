// deno test --node-modules-dir=none --allow-env supabase/functions/abonnement-webhook/traiter.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { type Deps, type Enregistrement, traiterRequete } from "./traiter.ts";

const SECRET = "whsec_essai";
const T0 = Date.parse("2027-01-10T12:00:00Z");

async function requete(evt: unknown, o: { secret?: string } = {}) {
  const corps = JSON.stringify(evt);
  const t = T0 / 1000;
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(o.secret ?? SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(`${t}.${corps}`)));
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  return new Request("https://x.test", { method: "POST", body: corps, headers: { "stripe-signature": `t=${t},v1=${hex}` } });
}
const evt = (type: string, object: unknown, o = {}) => ({ id: "evt_1", type, livemode: false, created: T0 / 1000, data: { object }, ...o });

function monde(o: { lecture?: unknown; base?: () => Promise<string> } = {}) {
  const ecrits: Enregistrement[] = [];
  const lus: string[] = [];
  const deps = {
    secret: SECRET,
    mode: "test",
    maintenant: () => T0,
    stripe: {
      lireAbonnement: (id: string) => {
        lus.push(id);
        return Promise.resolve(o.lecture ?? { ok: true, data: { id, statut: "active", customerId: "cus_1", periodeFin: null, resiliationPrevue: false } });
      },
    },
    enregistrer: (e: Enregistrement) => (ecrits.push(e), o.base ? o.base() : Promise.resolve("enregistre")),
  } as unknown as Deps;
  return { deps, ecrits, lus };
}

Deno.test("l'état enregistré est celui relu chez Stripe, pas celui de l'événement", async () => {
  const m = monde();
  const r = await traiterRequete(m.deps, await requete(evt("customer.subscription.updated", { id: "sub_1", status: "canceled" })));
  assertEquals([r.status, m.lus, m.ecrits[0].etat.statut, m.ecrits[0].payeLe], [200, ["sub_1"], "active", null]);
  assertEquals(m.ecrits[0].luLe, "2027-01-10T12:00:00.000Z");
});

Deno.test("facture payée : abonnement trouvé, date de paiement ; facture à 0 € : pas un paiement", async () => {
  const facture = (amount_paid: number) => ({ amount_paid, status_transitions: { paid_at: T0 / 1000 }, parent: { subscription_details: { subscription: "sub_1" } } });
  const m = monde();
  await traiterRequete(m.deps, await requete(evt("invoice.paid", facture(5880))));
  await traiterRequete(m.deps, await requete(evt("invoice.paid", facture(0))));
  assertEquals(m.lus, ["sub_1", "sub_1"]);
  assertEquals(m.ecrits.map((e) => e.payeLe), ["2027-01-10T12:00:00.000Z", null]);
});

Deno.test("signature fausse : 400, rien lu", async () => {
  const m = monde();
  const r = await traiterRequete(m.deps, await requete(evt("customer.subscription.updated", { id: "sub_1" }), { secret: "whsec_autre" }));
  assertEquals([r.status, m.lus.length], [400, 0]);
});

Deno.test("autre événement, facture sans abonnement, autre mode : 200 sans écriture", async () => {
  const m = monde();
  for (const e of [evt("charge.succeeded", { id: "ch_1" }), evt("invoice.paid", { amount_paid: 10 }), evt("customer.subscription.updated", { id: "sub_1" }, { livemode: true })]) {
    assertEquals((await traiterRequete(m.deps, await requete(e))).status, 200);
  }
  assertEquals(m.ecrits.length, 0);
});

Deno.test("base ou Stripe en panne : 500 ; abonnement introuvable ou client inconnu : 200", async () => {
  const e = evt("customer.subscription.updated", { id: "sub_1" });
  const statut = async (o: Parameters<typeof monde>[0]) => (await traiterRequete(monde(o).deps, await requete(e))).status;
  assertEquals(await statut({ base: () => Promise.reject({ code: "08006" }) }), 500);
  assertEquals(await statut({ lecture: { ok: false, status: 0, code: "reseau" } }), 500);
  assertEquals(await statut({ lecture: { ok: false, status: 404, code: "resource_missing" } }), 200);
  assertEquals(await statut({ base: () => Promise.resolve("inconnu") }), 200);
  assertEquals((await traiterRequete({ ...monde().deps, secret: "" }, await requete(e))).status, 500);
});
