// _shared/iaCredits.ts — crédits IA (réservation avant l'appel, règlement ou annulation après) et détails du journal.
// Module LÉGER (aucun SDK, aucun PDF) : importé par assistant-pieces et assistantHermes.ts sans alourdir leur démarrage ;
// _shared/ia.ts le réexporte. Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md §§ 6.1 et 6.6.
// Ne pas ranger ce fichier sous _shared/ia/ (dossier de copies synchronisées).

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { DOTATIONS, coutUsd, creditsDepuisCout, palierDe } from "./ia/credits.js";

/** Crédits passés à ia_credit_regler quand le coût est inconnu : plafonné à la réserve par la RPC. */
const CREDITS_RESERVE_ENTIERE = 2147483647;

export type Jetons = {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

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
export function detailsAppel(
  modele: string, usage: Jetons | null, dureeMs: number, codeErreur?: string | null, fournisseur = "anthropic",
) {
  const cout = usage ? coutUsd(modele, usage) : null;
  return {
    cout_usd: cout,
    fournisseur,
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
  modele: string; usage: Jetons | null; dureeMs: number; codeErreur?: string | null; fournisseur?: string;
}): Promise<{ ok: boolean; statut?: string; credits_reels?: number | null; code?: string }> {
  let credits: number | null = null;
  if (!opts.codeErreur) {
    const cout = opts.usage ? coutUsd(opts.modele, opts.usage) : null;
    if (cout == null) console.error(`[ia] coût inconnu pour ${opts.modele} : réserve entière débitée`);
    credits = cout == null ? CREDITS_RESERVE_ENTIERE : creditsDepuisCout(cout);
  }
  const { data, error } = await admin.rpc("ia_credit_regler", {
    p_id: id, p_credits_reels: credits, p_details: detailsAppel(opts.modele, opts.usage, opts.dureeMs, opts.codeErreur, opts.fournisseur),
  });
  if (error) throw error;
  return (data ?? { ok: false }) as { ok: boolean };
}

/** Annule une réservation sans jamais masquer l'erreur d'origine (un échec d'annulation est seulement journalisé). */
export async function annulerCredits(
  admin: SupabaseClient, id: string, modele: string, dureeMs: number, codeErreur: string, usage: Jetons | null = null,
  fournisseur = "anthropic",
) {
  try {
    await reglerCredits(admin, id, { modele, usage, dureeMs, codeErreur, fournisseur });
  } catch (e) {
    const code = (e as { code?: string })?.code ?? "inconnu";
    console.error(`[ia] annulation de la réservation ${id} impossible (code ${code}) : elle expirera dans 15 minutes`);
  }
}
