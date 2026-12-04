// supabase/functions/pennylane-quotes-sweep/lignes.ts
// Relevé des lignes des devis Pennylane (copie en lecture seule, majordhome.pennylane_quote_lines).
// Appelé à la FIN du balayage, après les en-têtes : un échec ici n'empêche ni ne défait rien de ce qui précède.
// Mode = secret MDH_PL_QUOTE_LINES : off (rien), mesure (lit, n'écrit rien), ecrire.
// Règles de lecture : src/lib/pennylaneLignesDevis.js (copie _shared, ne pas éditer la copie).
// Spec : docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md § 6

import { getAdminClient, sanitizeError } from "../_shared/auth.ts";
import {
  besoinDesSections,
  ecartTotal,
  lignesDuDevis,
  pagesSuivantes,
} from "../_shared/pennylaneLignesDevis.js";

type LigneMiroir = ReturnType<typeof lignesDuDevis>[number];

export const DEVIS_PAR_PASSAGE = 30;
export const BUDGET_MS = 45_000; // par organisation ; borné aussi par l'échéance de l'appel entier (index.ts)
const EN_PARALLELE = 2;          // avec le 429 géré par callPennylane : sous 25 requêtes / 5 s
const LOT_ECRITURE = 10;
const PAGES_MAX = 20;            // 2 000 lignes : au-delà, on refuse plutôt que d'écrire un devis partiel

type AppelPennylane = (path: string) => Promise<{ status: number; data: unknown }>;

interface DevisDu { pennylane_quote_id: number; pl_updated_at: string | null; amount_ht: number | null }

interface Releve {
  pennylane_quote_id: number;
  pl_updated_at: string | null;
  lignes: LigneMiroir[];
}

export interface ResultatLignes {
  mode: "mesure" | "ecrire";
  devis_lus: number;
  devis_ecrits: number;
  echecs: { id: number; code: string }[];
  lignes: number;
  sections: number;
  codes_tva_inconnus: string[];
  unites: string[];
  remises: { relative: number; absolute: number };
  ecarts_total: { id: number; ecart: number }[];
  plus_de_100_lignes: number;
  duree_ms: number;
  budget_atteint: boolean;
}

class EchecLecture extends Error {
  constructor(public code: string) { super(code); }
}

/** Toutes les pages d'une sous-ressource ; une réponse non 200 ou une pagination sans fin = échec du devis. */
async function lireToutesLesPages(appel: AppelPennylane, chemin: string): Promise<unknown[]> {
  const tout: unknown[] = [];
  let curseur: string | null = null;
  for (let page = 0; page < PAGES_MAX; page++) {
    const sep = chemin.includes("?") ? "&" : "?";
    const { status, data } = await appel(curseur ? `${chemin}${sep}cursor=${encodeURIComponent(curseur)}` : chemin);
    if (status !== 200 || !data || typeof data !== "object") throw new EchecLecture(`http_${status}`);
    const items = (data as { items?: unknown }).items;
    if (!Array.isArray(items)) throw new EchecLecture("forme_inattendue");
    tout.push(...items);
    const suite = data as { has_more?: boolean; next_cursor?: string | null };
    curseur = pagesSuivantes(suite);
    // Pennylane annonce une suite sans curseur : on ne sait pas la lire, on n'écrit pas un devis tronqué.
    if (!curseur && suite.has_more === true) throw new EchecLecture("pagination");
    if (!curseur) return tout;
  }
  throw new EchecLecture("pagination");
}

async function lireDevis(appel: AppelPennylane, d: DevisDu): Promise<{ releve: Releve; bruts: number }> {
  const brutes = await lireToutesLesPages(appel, `/quotes/${d.pennylane_quote_id}/invoice_lines?limit=100&sort=rank`) as Record<string, unknown>[];
  // Un devis Pennylane a toujours au moins une ligne : une liste vide est une lecture ratée, jamais
  // « devis sans ligne » (sinon les lignes connues seraient effacées et le devis dit relevé).
  if (brutes.length === 0) throw new EchecLecture("sans_ligne");
  const sections = besoinDesSections(brutes)
    ? await lireToutesLesPages(appel, `/quotes/${d.pennylane_quote_id}/invoice_line_sections?limit=100`) as Record<string, unknown>[]
    : [];
  return {
    releve: { pennylane_quote_id: d.pennylane_quote_id, pl_updated_at: d.pl_updated_at, lignes: lignesDuDevis(brutes, sections) },
    bruts: brutes.length,
  };
}

export async function releverLignes(
  supabase: ReturnType<typeof getAdminClient>,
  orgId: string,
  mode: "mesure" | "ecrire",
  appel: AppelPennylane,
  echeance: number = Number.POSITIVE_INFINITY, // heure limite de l'appel de l'edge entier (toutes organisations)
): Promise<ResultatLignes> {
  const debut = Date.now();
  const fin = Math.min(debut + BUDGET_MS, echeance);
  const r: ResultatLignes = {
    mode, devis_lus: 0, devis_ecrits: 0, echecs: [], lignes: 0, sections: 0, codes_tva_inconnus: [], unites: [],
    remises: { relative: 0, absolute: 0 }, ecarts_total: [], plus_de_100_lignes: 0,
    duree_ms: 0, budget_atteint: false,
  };

  const { data: dus, error: dusErr } = await supabase.rpc("pennylane_quotes_lines_due", {
    p_org_id: orgId, p_limit: DEVIS_PAR_PASSAGE,
  });
  if (dusErr) throw dusErr;
  const file = [...((dus ?? []) as DevisDu[])];

  const codesInconnus = new Set<string>();
  const unites = new Set<string>();
  const lus: Releve[] = [];
  const echecsPennylane: { id: number; code: string }[] = [];

  const travailleur = async () => {
    while (file.length > 0) {
      if (Date.now() >= fin) { r.budget_atteint = true; return; }
      const d = file.shift()!;
      try {
        const { releve, bruts } = await lireDevis(appel, d);
        r.devis_lus++;
        if (bruts > 100) r.plus_de_100_lignes++;
        for (const l of releve.lignes) {
          if (l.line_type === "section_title") { r.sections++; continue; }
          r.lignes++;
          if (l.vat_code && l.tva_rate === null) codesInconnus.add(l.vat_code);
          if (l.unit) unites.add(l.unit);
          if (l.discount_value && l.discount_type === "relative") r.remises.relative++;
          if (l.discount_value && l.discount_type === "absolute") r.remises.absolute++;
        }
        const ecart = ecartTotal(releve.lignes, d.amount_ht);
        if (ecart !== null && ecart > 0.05) r.ecarts_total.push({ id: d.pennylane_quote_id, ecart });
        lus.push(releve);
      } catch (e) {
        const code = e instanceof EchecLecture ? e.code : "erreur_lecture";
        echecsPennylane.push({ id: d.pennylane_quote_id, code });
        if (!(e instanceof EchecLecture)) console.warn("[pennylane-quotes-sweep] lignes", sanitizeError(e, "lecture"));
      }
    }
  };
  await Promise.all(Array.from({ length: EN_PARALLELE }, travailleur));
  r.echecs.push(...echecsPennylane);

  if (mode === "ecrire") {
    for (const e of echecsPennylane) {
      const { error } = await supabase.rpc("pennylane_quote_lines_mark_error", {
        p_org_id: orgId, p_pennylane_quote_id: e.id, p_code: e.code,
      });
      if (error) console.warn("[pennylane-quotes-sweep] mark_error", sanitizeError(error, "mark_error"));
    }
    for (let i = 0; i < lus.length; i += LOT_ECRITURE) {
      const lot = lus.slice(i, i + LOT_ECRITURE);
      const { data, error } = await supabase.rpc("pennylane_quote_lines_replace", { p_org_id: orgId, p_rows: lot });
      if (!error) { r.devis_ecrits += Number(data ?? 0); continue; }
      // Lot refusé : chaque devis rejoué seul, un refus isolé est noté sur son devis.
      for (const devis of lot) {
        const seul = await supabase.rpc("pennylane_quote_lines_replace", { p_org_id: orgId, p_rows: [devis] });
        if (!seul.error) { r.devis_ecrits += Number(seul.data ?? 0); continue; }
        r.echecs.push({ id: devis.pennylane_quote_id, code: "ecriture_refusee" });
        const { error: errNote } = await supabase.rpc("pennylane_quote_lines_mark_error", {
          p_org_id: orgId, p_pennylane_quote_id: devis.pennylane_quote_id, p_code: "ecriture_refusee",
        });
        if (errNote) console.warn("[pennylane-quotes-sweep] mark_error", sanitizeError(errNote, "mark_error"));
      }
    }
  }

  r.codes_tva_inconnus = [...codesInconnus];
  r.unites = [...unites];
  r.duree_ms = Date.now() - debut;
  return r;
}
