// deno test --node-modules-dir=none --allow-env supabase/functions/abonnement-rappels/traiter.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { type Deps, passer, type Rappel } from "./traiter.ts";

const rappel = (org_id: string, o: Partial<Rappel> = {}): Rappel => ({
  org_id, type: "essai_j7", jour_vise: "2027-01-14", fermeture_le: null, destinataires: ["a@b.fr"], ...o,
});

function monde(liste: Rappel[], o: { refuse?: string } = {}) {
  const pris = new Set<string>();
  const envois: string[] = [];
  const deps: Deps = {
    appUrl: "https://app.test",
    lister: () => Promise.resolve(liste),
    reserver: (r) => Promise.resolve(pris.has(r.org_id) ? false : (pris.add(r.org_id), true)),
    liberer: (r) => (pris.delete(r.org_id), Promise.resolve()),
    envoyer: ({ cle }) => (envois.push(cle), Promise.resolve({ ok: !o.refuse || !cle.includes(o.refuse), status: 500 })),
  };
  return { deps, envois, pris };
}

Deno.test("deux passages : un seul e-mail", async () => {
  const m = monde([rappel("o1")]);
  assertEquals((await passer(m.deps, false))[0].issue, "envoye");
  assertEquals((await passer(m.deps, false))[0].issue, "deja_pris");
  assertEquals(m.envois, ["abo:o1:essai_j7:2027-01-14"]);
});

Deno.test("envoi refusé : libéré pour le lendemain, les autres partent", async () => {
  const m = monde([rappel("o1"), rappel("o2")], { refuse: "o1" });
  assertEquals((await passer(m.deps, false)).map((r) => r.issue), ["echec", "envoye"]);
  assertEquals([...m.pris], ["o2"]);
});

Deno.test("à blanc ou sans destinataire : rien de réservé ni d'envoyé", async () => {
  const m = monde([rappel("o1"), rappel("o2", { destinataires: [] })]);
  assertEquals((await passer(m.deps, true)).map((r) => r.issue), ["a_envoyer", "sans_destinataire"]);
  assertEquals([m.envois.length, m.pris.size], [0, 0]);
});
