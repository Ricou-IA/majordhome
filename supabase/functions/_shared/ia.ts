// _shared/ia.ts — garde-fous communs des edges IA : crédits (réservation avant l'appel, règlement après), appel au
// modèle (SDK officiel, délai 120 s, sans nouvel essai automatique), lecture du texte d'un PDF, extraction de pages.
// Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md §§ 6.1 et 6.2.
//
// Règles : une seule clé de fournisseur (secret ANTHROPIC_API_KEY) ; jamais de `temperature` ; un refus du modèle
// (stop_reason « refusal ») est une indisponibilité, ses crédits sont annulés ; rien du texte envoyé n'est journalisé.
// Le coût réel = coutUsd(modèle, jetons) du registre src/lib/ia/credits.js (copie Deno), crédits = creditsDepuisCout.

import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { extractText, getDocumentProxy } from "npm:unpdf@2.1.0";
import { PDFDocument } from "npm:@cantoo/pdf-lib@2.11.1";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { DOTATIONS, coutUsd, creditsDepuisCout, palierDe } from "./ia/credits.js";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") || "";

/** Délai maximal d'un appel au modèle. */
export const DELAI_IA_MS = 120_000;

/** Crédits passés à ia_credit_regler quand le coût est inconnu : plafonné à la réserve par la RPC. */
const CREDITS_RESERVE_ENTIERE = 2147483647;

export type Jetons = {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

/** La clé du fournisseur est-elle posée ? */
export function iaConfiguree(): boolean {
  return Boolean(ANTHROPIC_API_KEY);
}

// ---------------------------------------------------------------------------------------------------------------
// Crédits
// ---------------------------------------------------------------------------------------------------------------

export type Reservation = { ok: true; id: string; solde: number } | { ok: false; code: "credits_epuises"; solde: number };

/**
 * Réserve des crédits avant un appel (RPC ia_credit_reserver, service_role). Dotation = celle du palier de l'org
 * (credits.js, seule définition). Un refus n'est pas une erreur : { ok: false, code: 'credits_epuises', solde }.
 * Une erreur de la RPC (organisation, membre, objet hors org…) est levée telle quelle (code Postgres conservé).
 */
export async function reserverCredits(admin: SupabaseClient, opts: {
  orgId: string; userId: string | null; usage: string; creditsMax: number;
  settings: Record<string, unknown> | null; objet?: Record<string, string | null>;
}): Promise<Reservation> {
  const dotation = DOTATIONS[palierDe(opts.settings ?? {})];
  const { data, error } = await admin.rpc("ia_credit_reserver", {
    p_org_id: opts.orgId, p_user_id: opts.userId, p_usage: opts.usage,
    p_credits_max: Math.max(1, Math.ceil(opts.creditsMax)), p_dotation: dotation, p_objet: opts.objet ?? {},
  });
  if (error) throw error;
  const r = (data ?? {}) as { ok?: boolean; id?: string; solde?: number };
  if (r.ok === true && typeof r.id === "string") return { ok: true, id: r.id, solde: Number(r.solde ?? 0) };
  return { ok: false, code: "credits_epuises", solde: Number(r.solde ?? 0) };
}

/** Détails d'un appel pour le journal (ia_usages) : jamais le texte envoyé ni la réponse. */
export function detailsAppel(modele: string, usage: Jetons | null, dureeMs: number, codeErreur?: string | null) {
  const cout = usage ? coutUsd(modele, usage) : null;
  return {
    cout_usd: cout,
    fournisseur: "anthropic",
    modele,
    jetons: usage
      ? {
        entree: usage.input_tokens ?? 0, sortie: usage.output_tokens ?? 0,
        cache_ecriture: usage.cache_creation_input_tokens ?? 0, cache_lecture: usage.cache_read_input_tokens ?? 0,
      }
      : null,
    duree_ms: Math.round(dureeMs),
    code_erreur: codeErreur ?? null,
  };
}

/**
 * Règle une réservation (RPC ia_credit_regler). Avec `codeErreur` : annulée, rien débité. Sinon crédits réels =
 * creditsDepuisCout(coutUsd(modèle, jetons)) ; coût inconnu (modèle hors tarif) : la réserve entière est débitée.
 * Déjà réglée : { ok: false, code: 'deja_reglee' } rendu sans erreur. Une erreur de la RPC est levée.
 */
export async function reglerCredits(admin: SupabaseClient, id: string, opts: {
  modele: string; usage: Jetons | null; dureeMs: number; codeErreur?: string | null;
}): Promise<{ ok: boolean; statut?: string; credits_reels?: number | null; code?: string }> {
  let credits: number | null = null;
  if (!opts.codeErreur) {
    const cout = opts.usage ? coutUsd(opts.modele, opts.usage) : null;
    if (cout == null) console.error(`[ia] coût inconnu pour ${opts.modele} : réserve entière débitée`);
    credits = cout == null ? CREDITS_RESERVE_ENTIERE : creditsDepuisCout(cout);
  }
  const { data, error } = await admin.rpc("ia_credit_regler", {
    p_id: id, p_credits_reels: credits, p_details: detailsAppel(opts.modele, opts.usage, opts.dureeMs, opts.codeErreur),
  });
  if (error) throw error;
  return (data ?? { ok: false }) as { ok: boolean };
}

/** Annule une réservation sans jamais masquer l'erreur d'origine (un échec d'annulation est seulement journalisé). */
export async function annulerCredits(
  admin: SupabaseClient, id: string, modele: string, dureeMs: number, codeErreur: string, usage: Jetons | null = null,
) {
  try {
    await reglerCredits(admin, id, { modele, usage, dureeMs, codeErreur });
  } catch (e) {
    const code = (e as { code?: string })?.code ?? "inconnu";
    console.error(`[ia] annulation de la réservation ${id} impossible (code ${code}) : elle expirera dans 15 minutes`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Appel au modèle
// ---------------------------------------------------------------------------------------------------------------

export type Outil = { name: string; description: string; input_schema: Record<string, unknown>; strict?: boolean };
// deno-lint-ignore no-explicit-any
export type Bloc = Record<string, any>;

export type ResultatClaude =
  | {
    ok: true; entree: unknown; texte: string; usage: Jetons | null; dureeMs: number;
    /** stop_reason de l'API, ou « delai » quand l'appel a été abandonné et que le texte arrivé est rendu (garderPartiel). */
    stopReason: string | null;
    /** Identifiant rendu par l'API (peut être daté) : à ranger, jamais à tarifer (tarif = modèle demandé). */
    modele: string;
  }
  | {
    ok: false; code: "ia_indisponible";
    /** Vrai : réseau, délai, 408, 429, 5xx — réessayer plus tard. */
    transitoire: boolean;
    /** Vrai : le modèle a refusé de répondre (stop_reason « refusal »). */
    refus: boolean;
    /** Vrai : abandon par délai sans AUCUN texte reçu (le même lot repartirait tel quel : à compter). */
    delaiSansTexte: boolean;
    statut: number | null; usage: Jetons | null; dureeMs: number; modele: string;
  };

/** Jetons d'un message (ou d'un instantané de flux), null si inconnus. */
// deno-lint-ignore no-explicit-any
function jetonsDe(message: any): Jetons | null {
  const u = message?.usage;
  if (!u) return null;
  return {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
  };
}

/**
 * Appelle le modèle (SDK officiel, en flux, délai DELAI_IA_MS, aucun nouvel essai automatique). Le texte du flux est
 * accumulé au fil de l'eau.
 * Avec `outil` : l'outil est FORCÉ (tool_choice) et `entree` = son entrée (ou, à défaut, le texte rendu) ; si l'API
 * refuse le choix forcé (400 citant tool_choice), un second appel laisse le choix au modèle (`auto`). Sans outil : texte libre.
 * Délai dépassé : avec `garderPartiel` et du texte arrivé, { ok: true, stopReason: 'delai', texte partiel, usage null } ;
 * sinon échec transitoire (`delaiSansTexte` si rien n'est arrivé), usage null. Refus du modèle : { ok: false, refus: true, transitoire: false }.
 * Erreur d'API ou réseau : { ok: false, transitoire } (réseau, 408, 429, 5xx = transitoire ; clé absente = statut null,
 * non transitoire).
 */
export async function appelerClaude(opts: {
  modele: string; system: string; blocs: Bloc[]; outil?: Outil; maxTokens: number; garderPartiel?: boolean;
}): Promise<ResultatClaude> {
  const debut = performance.now();
  const echec = (
    transitoire: boolean, statut: number | null, usage: Jetons | null = null, refus = false, delaiSansTexte = false,
  ): ResultatClaude => ({
    ok: false, code: "ia_indisponible", transitoire, refus, delaiSansTexte, statut, usage, dureeMs: performance.now() - debut,
    modele: opts.modele,
  });
  if (!ANTHROPIC_API_KEY) {
    console.error("[ia] ANTHROPIC_API_KEY absent");
    return echec(false, null);
  }
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY, maxRetries: 0 });
  let texteFlux = "";
  // deno-lint-ignore no-explicit-any
  let instantane: any = null;
  let delaiDepasse = false;
  const lancer = async (choix: "force" | "auto") => {
    // deno-lint-ignore no-explicit-any
    const params: any = {
      model: opts.modele, max_tokens: opts.maxTokens, system: opts.system,
      messages: [{ role: "user", content: opts.blocs }],
    };
    if (opts.outil) {
      params.tools = [opts.outil];
      params.tool_choice = choix === "force" ? { type: "tool", name: opts.outil.name } : { type: "auto" };
    }
    texteFlux = "";
    instantane = null;
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => { delaiDepasse = true; ctrl.abort(); }, DELAI_IA_MS);
    try {
      const flux = client.messages.stream(params, { signal: ctrl.signal });
      flux.on("text", (delta: string) => { texteFlux += delta; });
      flux.on("streamEvent", (_e: unknown, snapshot: unknown) => { instantane = snapshot; });
      return await flux.finalMessage();
    } finally {
      clearTimeout(minuterie);
    }
  };

  // deno-lint-ignore no-explicit-any
  let reponse: any;
  try {
    try {
      reponse = await lancer("force");
    } catch (e) {
      const statut = (e as { status?: number })?.status;
      if (opts.outil && statut === 400 && /tool_choice/i.test(String((e as { message?: string })?.message ?? ""))) {
        console.warn(`[ia] ${opts.modele} refuse le tool_choice forcé : second appel en tool_choice auto`);
        reponse = await lancer("auto");
      } else {
        throw e;
      }
    }
  } catch (e) {
    if (delaiDepasse) {
      // Jetons inconnus : l'instantané n'a pas reçu le message_delta final (sortie ≈ 1). usage null ⇒ le règlement
      // prend la réserve entière et le journal porte un coût NULL plutôt qu'un coût faux.
      const usage = null;
      if (opts.garderPartiel && texteFlux.trim()) {
        console.error(`[ia] appel ${opts.modele} abandonné après ${DELAI_IA_MS} ms : texte partiel gardé`);
        return {
          ok: true, entree: texteFlux, texte: texteFlux, usage, dureeMs: performance.now() - debut, stopReason: "delai",
          modele: typeof instantane?.model === "string" ? instantane.model : opts.modele,
        };
      }
      console.error(`[ia] appel ${opts.modele} abandonné après ${DELAI_IA_MS} ms`);
      return echec(true, null, usage, false, !texteFlux.trim());
    }
    const statut = typeof (e as { status?: number })?.status === "number" ? (e as { status: number }).status : null;
    const transitoire = statut == null || statut === 408 || statut === 429 || statut >= 500;
    console.error(`[ia] appel ${opts.modele} en échec (${statut ?? "réseau"})`);
    return echec(transitoire, statut);
  }

  const usage = jetonsDe(reponse) ?? { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const stopReason = typeof reponse?.stop_reason === "string" ? reponse.stop_reason : null;
  if (stopReason === "refusal") {
    console.error(`[ia] ${opts.modele} a refusé de répondre (refusal)`);
    return echec(false, null, usage, true);
  }
  // deno-lint-ignore no-explicit-any
  const contenu: any[] = Array.isArray(reponse?.content) ? reponse.content : [];
  const texte = contenu.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n");
  const outil = opts.outil ? contenu.find((b) => b?.type === "tool_use" && b?.name === opts.outil?.name) : null;
  return {
    ok: true, entree: outil ? outil.input : texte, texte, usage, dureeMs: performance.now() - debut, stopReason,
    modele: typeof reponse?.model === "string" ? reponse.model : opts.modele,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------------------------

/** Texte de la couche texte d'un PDF, une chaîne par page (unpdf / pdf.js). Lève si le PDF ne se lit pas. */
export async function lirePdfTexte(octets: Uint8Array): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(octets));
  const { text } = await extractText(pdf, { mergePages: false });
  return (Array.isArray(text) ? text : [text]).map((t) => String(t ?? ""));
}

/**
 * PDF ne contenant que ces pages (numéros à partir de 1), dans cet ordre, NON chiffré. Lève si le PDF ne se lit pas.
 * `@cantoo/pdf-lib` (et non pdf-lib) : il déchiffre un PDF protégé par un simple mot de passe propriétaire (RC4 128
 * des notices Invicta décalées, mesuré le 2026-11-29 sur datura, idol7, lodi10), que pdf-lib 1.17 ne sait pas relire et
 * que le fournisseur refuserait (PDF chiffré).
 */
export async function extrairePages(octets: Uint8Array, numeros: number[]): Promise<Uint8Array> {
  const source = await PDFDocument.load(octets, { password: "" });
  const cible = await PDFDocument.create();
  const copies = await cible.copyPages(source, numeros.map((n) => n - 1));
  for (const p of copies) cible.addPage(p);
  return await cible.save();
}

/** Base64 d'octets, par tranches (pas de dépassement de pile sur un gros fichier). */
export function versBase64(octets: Uint8Array): string {
  let bin = "";
  const tranche = 0x8000;
  for (let i = 0; i < octets.length; i += tranche) bin += String.fromCharCode(...octets.subarray(i, i + tranche));
  return btoa(bin);
}

/** Empreinte sha256 (hexadécimal) d'octets. */
export async function sha256Hex(octets: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(octets)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}
