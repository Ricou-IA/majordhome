// deno test --node-modules-dir=none supabase/functions/pennylane-quotes-sweep/lignes.test.ts
// Relevé des lignes avec un faux Pennylane et une fausse base : pagination suivie, échec isolé, mode mesure muet.
import { assertEquals } from "jsr:@std/assert@1";
import { releverLignes } from "./lignes.ts";

const ligne = (id: number, extra: Record<string, unknown> = {}) => ({
  id, label: `L${id}`, description: "", section_rank: null, rank: id, quantity: "1",
  raw_currency_unit_price: "10", discount: { type: "relative", value: "0" }, vat_rate: "FR_200",
  currency_amount_before_tax: "10", currency_tax: "2", currency_amount: "12", product: null, unit: "piece",
  updated_at: "2026-12-01T10:00:00Z", ...extra,
});

function fauxPennylane() {
  const appels: string[] = [];
  const appel = (path: string) => {
    appels.push(path);
    if (path.startsWith("/quotes/1/invoice_lines")) {
      // 2 pages : 100 puis 1 ligne
      if (!path.includes("cursor=")) {
        return Promise.resolve({ status: 200, data: { items: Array.from({ length: 100 }, (_, i) => ligne(i + 1)), has_more: true, next_cursor: "p2" } });
      }
      return Promise.resolve({ status: 200, data: { items: [ligne(101, { vat_rate: "FR_999" })], has_more: false, next_cursor: null } });
    }
    if (path.startsWith("/quotes/2/invoice_lines")) return Promise.resolve({ status: 500, data: null });
    if (path.startsWith("/quotes/3/invoice_lines")) {
      return Promise.resolve({ status: 200, data: { items: [ligne(7, { section_rank: 0 })], has_more: false, next_cursor: null } });
    }
    if (path.startsWith("/quotes/3/invoice_line_sections")) {
      return Promise.resolve({ status: 200, data: { items: [{ id: 50, title: "POÊLE", description: null, rank: 0 }], has_more: false, next_cursor: null } });
    }
    if (path.startsWith("/quotes/4/invoice_lines")) {
      return Promise.resolve({ status: 200, data: { items: [], has_more: false, next_cursor: null } });
    }
    if (path.startsWith("/quotes/5/invoice_lines")) {
      return Promise.resolve({ status: 200, data: { items: [ligne(1)], has_more: true, next_cursor: null } });
    }
    return Promise.resolve({ status: 404, data: null });
  };
  return { appel, appels };
}

function fausseBase(refuserDevis: number | null = null, devis: number[] = [1, 2, 3]) {
  const rpc: { nom: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc(nom: string, args: Record<string, unknown>) {
      rpc.push({ nom, args });
      if (nom === "pennylane_quotes_lines_due") {
        const montants: Record<number, number> = { 1: 1010, 2: 10, 3: 99, 4: 0, 5: 10 };
        return Promise.resolve({ data: devis.map((id) => (
          { pennylane_quote_id: id, pl_updated_at: "2026-12-01T10:00:00Z", amount_ht: montants[id] }
        )), error: null });
      }
      if (nom === "pennylane_quote_lines_replace") {
        const lot = args.p_rows as { pennylane_quote_id: number }[];
        if (refuserDevis !== null && lot.some((d) => d.pennylane_quote_id === refuserDevis)) {
          return Promise.resolve({ data: null, error: { message: "refus" } });
        }
        return Promise.resolve({ data: lot.length, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  // deno-lint-ignore no-explicit-any
  return { client: client as any, rpc };
}

Deno.test("mode ecrire : pagination suivie, échec isolé noté, autres devis écrits", async () => {
  const p = fauxPennylane();
  const b = fausseBase();
  const r = await releverLignes(b.client, "org", "ecrire", p.appel);
  assertEquals(r.devis_lus, 2);
  assertEquals(r.devis_ecrits, 2);
  assertEquals(r.echecs, [{ id: 2, code: "http_500" }]);
  assertEquals(r.plus_de_100_lignes, 1);
  assertEquals(r.codes_tva_inconnus, ["FR_999"]);
  assertEquals(r.sections, 1);
  assertEquals(r.ecarts_total, [{ id: 3, ecart: 89 }]);
  const ecrits = b.rpc.filter((x) => x.nom === "pennylane_quote_lines_replace")
    .flatMap((x) => x.args.p_rows as { pennylane_quote_id: number; lignes: unknown[] }[]);
  assertEquals(ecrits.find((d) => d.pennylane_quote_id === 1)?.lignes.length, 101);
  assertEquals(ecrits.some((d) => d.pennylane_quote_id === 2), false);
  const erreurs = b.rpc.filter((x) => x.nom === "pennylane_quote_lines_mark_error").map((x) => x.args.p_pennylane_quote_id);
  assertEquals(erreurs, [2]);
  // les sections ne sont lues que pour le devis qui en cite une
  assertEquals(p.appels.filter((a) => a.includes("invoice_line_sections")), ["/quotes/3/invoice_line_sections?limit=100"]);
});

Deno.test("mode mesure : rien n'est écrit, ni lignes ni échec", async () => {
  const b = fausseBase();
  const r = await releverLignes(b.client, "org", "mesure", fauxPennylane().appel);
  assertEquals(r.devis_lus, 2);
  assertEquals(r.devis_ecrits, 0);
  assertEquals(b.rpc.map((x) => x.nom), ["pennylane_quotes_lines_due"]);
});

Deno.test("une réponse vide n'efface rien : échec sans_ligne, jamais écrit", async () => {
  const b = fausseBase(null, [4]);
  const r = await releverLignes(b.client, "org", "ecrire", fauxPennylane().appel);
  assertEquals(r.devis_ecrits, 0);
  assertEquals(r.echecs, [{ id: 4, code: "sans_ligne" }]);
  assertEquals(b.rpc.some((x) => x.nom === "pennylane_quote_lines_replace"), false);
});

Deno.test("has_more sans curseur : échec pagination, jamais un devis tronqué", async () => {
  const b = fausseBase(null, [5]);
  const r = await releverLignes(b.client, "org", "ecrire", fauxPennylane().appel);
  assertEquals(r.devis_ecrits, 0);
  assertEquals(r.echecs, [{ id: 5, code: "pagination" }]);
});

Deno.test("lot refusé : rejoué devis par devis, seul le devis refusé est noté", async () => {
  const b = fausseBase(3);
  const r = await releverLignes(b.client, "org", "ecrire", fauxPennylane().appel);
  assertEquals(r.devis_ecrits, 1);
  assertEquals(r.echecs.map((e) => e.code).sort(), ["ecriture_refusee", "http_500"]);
  const erreurs = b.rpc.filter((x) => x.nom === "pennylane_quote_lines_mark_error").map((x) => x.args.p_pennylane_quote_id).sort();
  assertEquals(erreurs, [2, 3]);
});

Deno.test("échéance globale dépassée : aucun devis entamé", async () => {
  const b = fausseBase();
  const r = await releverLignes(b.client, "org", "ecrire", fauxPennylane().appel, Date.now() - 1);
  assertEquals(r.devis_lus, 0);
  assertEquals(r.budget_atteint, true);
});
