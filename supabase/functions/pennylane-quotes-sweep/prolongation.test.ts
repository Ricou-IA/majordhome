// deno test --node-modules-dir=none supabase/functions/pennylane-quotes-sweep/prolongation.test.ts
// Prolongation des devis avec un faux Pennylane et une fausse base : rien ne sort du poste.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { DEVIS_PAR_PASSAGE, juger, PAR_GROUPE, PAUSE_MS, prolongerDevis } from "./prolongation.ts";

const VISEE = "2027-01-31";
const reservation = (id: number, montant: number | string | null = 100) => ({
  prolongation_id: 1000 + id, devis_pl_id: id, echeance_avant: "2026-12-31", echeance_visee: VISEE, montant_ht: montant,
});
const devisRendu = (extra: Record<string, unknown> = {}) => ({
  id: 1, deadline: VISEE, status: "pending", currency_amount_before_tax: "100.0", amount: "120.0", ...extra,
});

type Note = { id: number; resultat: string; raison?: string; statut_apres?: string };

/** Fausse base : rend les réservations, garde chaque note, peut perdre ou refuser une écriture. */
function fausseBase(nombre: number, panne: { reserver?: boolean; noter?: "erreur" | "perdue" } = {}) {
  const appels: { nom: string; args: Record<string, unknown> }[] = [];
  const notes: Note[] = [];
  const client = {
    rpc(nom: string, args: Record<string, unknown>) {
      appels.push({ nom, args });
      if (nom === "pennylane_devis_prolonger_reserver") {
        if (panne.reserver) return Promise.resolve({ data: null, error: { message: "fonction absente" } });
        return Promise.resolve({ data: Array.from({ length: nombre }, (_, i) => reservation(i + 1)), error: null });
      }
      const lot = args.p_rows as Note[];
      if (panne.noter === "erreur") return Promise.resolve({ data: null, error: { message: "refus" } });
      notes.push(...lot);
      return Promise.resolve({ data: panne.noter === "perdue" ? lot.length - 1 : lot.length, error: null });
    },
  };
  // deno-lint-ignore no-explicit-any
  return { client: client as any, appels, notes };
}

/** Faux Pennylane : 200 par défaut, une réponse particulière par devis si besoin. */
function fauxPennylane(particulieres: Record<number, { status: number; data: unknown } | Error> = {}) {
  const envois: { id: number; echeance: string }[] = [];
  let enVol = 0;
  let enVolMax = 0;
  const envoyer = async (id: number, echeance: string) => {
    envois.push({ id, echeance });
    enVol++; enVolMax = Math.max(enVolMax, enVol);
    await Promise.resolve();
    enVol--;
    const p = particulieres[id];
    if (p instanceof Error) throw p;
    return p ?? { status: 200, data: devisRendu() };
  };
  return { envoyer, envois, enVolMax: () => enVolMax };
}

function fausseAttente() {
  const pauses: number[] = [];
  return { pauses, attendre: (ms: number) => { pauses.push(ms); return Promise.resolve(); } };
}

Deno.test("réglage éteint ou aucun devis : la base ne rend rien, rien ne part", async () => {
  const b = fausseBase(0);
  const p = fauxPennylane();
  const r = await prolongerDevis(b.client, "org", p.envoyer);
  assertEquals(p.envois, []);
  assertEquals({ ...r, duree_ms: 0 }, { reserves: 0, prolonges: 0, echecs: [], rendus: 0, sans_reponse: 0, arret: null, duree_ms: 0 });
  assertEquals(b.appels.map((a) => a.nom), ["pennylane_devis_prolonger_reserver"]);
  assertEquals(b.appels[0].args, { p_org_id: "org", p_limite: DEVIS_PAR_PASSAGE, p_essai: null });
});

Deno.test("passage normal : chaque devis part une fois avec la date de la base, puis est noté", async () => {
  const b = fausseBase(10);
  const p = fauxPennylane();
  const a = fausseAttente();
  const r = await prolongerDevis(b.client, "org", p.envoyer, { attendre: a.attendre });
  assertEquals(p.envois.map((e) => e.id).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assertEquals(new Set(p.envois.map((e) => e.echeance)), new Set([VISEE]));
  assertEquals([r.prolonges, r.echecs.length, r.rendus, r.arret], [10, 0, 0, null]);
  assertEquals(b.notes.length, 10);
  assertEquals(b.notes[0], { id: 1001, resultat: "prolonge", statut_apres: "pending" });
});

Deno.test("rythme : 3 envois à la fois, une seconde entre deux groupes, pas d'attente après le dernier", async () => {
  const p = fauxPennylane();
  const a = fausseAttente();
  await prolongerDevis(fausseBase(10).client, "org", p.envoyer, { attendre: a.attendre });
  assertEquals(p.enVolMax(), PAR_GROUPE);
  assertEquals(a.pauses.length, 3); // 4 groupes : 3, 3, 3, 1
  assertEquals(a.pauses.every((ms) => ms > PAUSE_MS - 200 && ms <= PAUSE_MS), true);
});

Deno.test("un devis refusé n'arrête pas les autres", async () => {
  const b = fausseBase(6);
  const p = fauxPennylane({
    2: { status: 422, data: { error: "Quote  cannot\nbe updated", status: 422 } },
    5: { status: 404, data: null },
  });
  const r = await prolongerDevis(b.client, "org", p.envoyer, { attendre: fausseAttente().attendre });
  assertEquals([r.prolonges, r.arret], [4, null]);
  assertEquals(r.echecs, [{ id: 2, raison: "http_422 : Quote cannot be updated" }, { id: 5, raison: "http_404" }]);
  assertEquals(b.notes.find((n) => n.id === 1002), { id: 1002, resultat: "echec", raison: "http_422 : Quote cannot be updated" });
});

Deno.test("limite de débit : arrêt, rien en échec, le reste est rendu", async () => {
  const b = fausseBase(12);
  const p = fauxPennylane({ 6: { status: 429, data: null } });
  const r = await prolongerDevis(b.client, "org", p.envoyer, { attendre: fausseAttente().attendre });
  assertEquals(p.envois.length, 6);
  assertEquals([r.prolonges, r.echecs.length, r.rendus, r.arret], [5, 0, 7, "limite_debit"]);
  assertEquals(b.notes.filter((n) => n.resultat === "rendu").map((n) => n.id).sort(), [1006, 1007, 1008, 1009, 1010, 1011, 1012]);
  assertEquals(b.notes.length, 12); // aucune réservation oubliée
});

Deno.test("clé refusée : arrêt, le devis en cours est noté en échec, le reste est rendu", async () => {
  for (const status of [401, 403]) {
    const b = fausseBase(8);
    const r = await prolongerDevis(b.client, "org", fauxPennylane({ 1: { status, data: null } }).envoyer, { attendre: fausseAttente().attendre });
    assertEquals([r.prolonges, r.echecs, r.rendus, r.arret], [2, [{ id: 1, raison: `http_${status}` }], 5, "cle_refusee"]);
  }
});

Deno.test("montant différent : arrêt, avec la raison que la base attend pour tout suspendre", async () => {
  const b = fausseBase(8);
  const p = fauxPennylane({
    3: { status: 200, data: devisRendu({ currency_amount_before_tax: "99.98" }) },
    2: { status: 429, data: null }, // deux motifs dans le même groupe : le plus grave est gardé
  });
  const r = await prolongerDevis(b.client, "org", p.envoyer, { attendre: fausseAttente().attendre });
  assertEquals(p.envois.length, 3);
  assertEquals([r.arret, r.echecs], ["montant_different", [{ id: 3, raison: "montant_different" }]]);
  assertEquals(b.notes.find((n) => n.id === 1003)?.raison, "montant_different");
  assertEquals(b.notes.length, 8);
});

Deno.test("sans réponse : la réservation reste ouverte, les autres devis continuent", async () => {
  const b = fausseBase(6);
  const p = fauxPennylane({ 2: new DOMException("Signal timed out.", "TimeoutError") });
  const r = await prolongerDevis(b.client, "org", p.envoyer, { attendre: fausseAttente().attendre });
  assertEquals([r.prolonges, r.sans_reponse, r.echecs.length, r.arret], [5, 1, 0, null]);
  assertEquals(b.notes.some((n) => n.id === 1002), false);
});

Deno.test("journal en panne : on n'envoie plus rien", async () => {
  for (const noter of ["erreur", "perdue"] as const) {
    const p = fauxPennylane();
    const r = await prolongerDevis(fausseBase(12, { noter }).client, "org", p.envoyer, { attendre: fausseAttente().attendre });
    assertEquals(p.envois.length, 3);
    assertEquals(r.arret, "journal_illisible");
  }
});

Deno.test("temps écoulé : rien n'est réservé", async () => {
  const b = fausseBase(5);
  const r = await prolongerDevis(b.client, "org", fauxPennylane().envoyer, { echeance: Date.now() - 1 });
  assertEquals(b.appels, []);
  assertEquals(r.arret, "temps_ecoule");
});

Deno.test("temps écoulé en route : le reste est rendu", async () => {
  const b = fausseBase(8);
  const fin = Date.now() + 60;
  const r = await prolongerDevis(b.client, "org", fauxPennylane().envoyer, {
    echeance: fin, attendre: () => new Promise((ok) => setTimeout(ok, 80)),
  });
  assertEquals([r.prolonges, r.rendus, r.arret], [3, 5, "temps_ecoule"]);
});

Deno.test("essai : le numéro du devis est transmis à la base", async () => {
  const b = fausseBase(1);
  await prolongerDevis(b.client, "org", fauxPennylane().envoyer, { essai: 42 });
  assertEquals(b.appels[0].args.p_essai, 42);
});

Deno.test("migration pas encore appliquée : l'erreur remonte, rien ne part", async () => {
  const p = fauxPennylane();
  await assertRejects(async () => { await prolongerDevis(fausseBase(3, { reserver: true }).client, "org", p.envoyer); });
  assertEquals(p.envois, []);
});

Deno.test("lecture de la réponse", () => {
  const ok = (data: unknown, montant: number | string | null = 100) => juger(reservation(1, montant), { status: 200, data });
  assertEquals(ok(devisRendu()).note?.resultat, "prolonge");
  // montants : texte ou nombre, demi-centime près ; montant inconnu de la copie locale = pas de comparaison possible
  assertEquals(ok(devisRendu({ currency_amount_before_tax: 100 }), "100.00").note?.resultat, "prolonge");
  assertEquals(ok(devisRendu({ currency_amount_before_tax: "100.01" })).arret, "montant_different");
  assertEquals(ok(devisRendu({ currency_amount_before_tax: "7" }), null).note?.resultat, "prolonge");
  assertEquals(ok(devisRendu({ currency_amount_before_tax: "0.0" }), 0).note?.resultat, "prolonge");
  // date renvoyée autre que celle demandée
  assertEquals(ok(devisRendu({ deadline: "2026-12-31" })).note?.raison, "echeance_non_prise");
  assertEquals(ok(devisRendu({ deadline: `${VISEE}T00:00:00Z` })).note?.resultat, "prolonge");
  // accepté entre-temps : la date est prise, le statut est gardé au journal
  assertEquals(ok(devisRendu({ status: "accepted" })).note, { resultat: "prolonge", statut_apres: "accepted" });
  // contrôle impossible = arrêt
  for (const data of [null, "<html>", {}, devisRendu({ deadline: null }), devisRendu({ currency_amount_before_tax: null }), devisRendu({ currency_amount_before_tax: "" }), { quote: devisRendu() }]) {
    assertEquals(ok(data).arret, "reponse_illisible");
  }
  assertEquals(juger(reservation(1), { status: 500, data: "Erreur" }).note?.raison, "http_500 : Erreur");
});
