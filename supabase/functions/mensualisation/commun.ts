// supabase/functions/mensualisation/commun.ts
// Pièces communes aux actions de l'edge `mensualisation` : enveloppe { data, error }, jeton, limite de débit,
// lecture du contrat, et l'offre recalculée côté serveur (jamais reçue de la page).
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { getAdminClient, jsonResponse } from "../_shared/auth.ts";
import { creerJeton } from "../_shared/jetonLien.ts";
import { creerLimite } from "../_shared/limiteDebit.ts";
import {
  calculerEcheancier, empreinteOffre, enCentimes, jourDeParis, offreOuverte, premiereDateEstimee, reglagesMensualisation,
} from "../_shared/mensualisation.js";
import { ETATS_SUIVI, etatPublic, MISE_EN_PLACE, statutDuRefus } from "./gardes.js";

// deno-lint-ignore no-explicit-any
export type Json = any;

export const APP_URL = (Deno.env.get("MDH_APP_URL") || "https://majordhome.vercel.app").replace(/\/+$/, "");
export const jeton = creerJeton("mens", [Deno.env.get("MDH_MENSUALISATION_SECRET")]);
export const tropDeRequetes = creerLimite(40);

/** Réponse d'erreur : un code que MESSAGES_MENSUALISATION sait dire. */
export function refuser(req: Request, code: string, status?: number): Response {
  return jsonResponse({ data: null, error: code }, status ?? statutDuRefus(code), req);
}

export function reussir(req: Request, data: Record<string, unknown>): Response {
  return jsonResponse({ data, error: null }, 200, req);
}

/** Journal serveur : un code et un identifiant, jamais un jeton, une adresse, un nom ni une IP. */
export function journal(quoi: string, motif?: unknown): void {
  console.error(`[mensualisation] ${quoi}`, motif === undefined ? "" : String(motif));
}

/** Tout ce que l'edge lit pour un contrat (`mensualisation_contexte`). `ctx: null` = contrat inconnu. */
export async function chargerContexte(
  contractId: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<{ ctx: Json | null; erreur: boolean }> {
  const { data, error } = await admin.rpc("mensualisation_contexte", { p_contract_id: contractId });
  if (error) {
    journal(`contexte illisible (contrat ${contractId})`, error.code || "erreur_base");
    return { ctx: null, erreur: true };
  }
  return { ctx: data ?? null, erreur: false };
}

async function sha256Hex(texte: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Offre {
  annee: number;
  totalCentimes: number;
  echeances: Array<{ rang: number; date: string; montantCentimes: number }>;
  jourPrelevement: number;
  texteEngagement: string;
  empreinte: string;
}

export type Evaluation =
  | { etat: "offre"; offre: Offre }
  | { etat: "en_attente_mandat"; reprise_url: string; offre: Offre }
  | { etat: "ferme"; code_fermeture: string }
  | { etat: "active" | "en_defaut" | "terminee" | "resiliee" | "mise_en_place" };

/**
 * Où en est le contrat et, s'il y a lieu, l'offre du jour : montant relu sur le contrat, échéancier estimé
 * (premiereDateEstimee + calculerEcheancier), texte d'engagement de l'année, empreinte SHA-256.
 */
export async function evaluer(ctx: Json, maintenant = new Date()): Promise<Evaluation> {
  const ep = etatPublic(ctx, maintenant) as { etat: string; reprise_url?: string };
  if (ETATS_SUIVI.includes(ep.etat) || ep.etat === MISE_EN_PLACE) {
    return { etat: ep.etat as "active" | "en_defaut" | "terminee" | "resiliee" | "mise_en_place" };
  }

  const settings = (ctx.settings ?? {}) as Json;
  const reglages = reglagesMensualisation(settings, maintenant);
  const aujourdhui = jourDeParis(maintenant) as string;
  const ouverte = offreOuverte({
    reglages, stripeActif: settings.stripe?.enabled === true, contrat: ctx.contrat,
    mensualisationVivante: false, entretienFactureCetteAnnee: ctx.entretien_facture_cette_annee === true,
    clientEmail: ctx.client?.email, aujourdhui,
  }) as { ok: boolean; code?: string };
  if (!ouverte.ok) return { etat: "ferme", code_fermeture: String(ouverte.code) };
  if (reglages.annee !== ctx.annee) {
    journal(`année des réglages (${reglages.annee}) ≠ année lue en base (${ctx.annee})`);
    return { etat: "ferme", code_fermeture: "non_ouvert" };
  }

  const annee = reglages.annee as number;
  const totalCentimes = enCentimes(ctx.contrat?.amount) as number;
  const calcul = calculerEcheancier({
    totalCentimes, dateAdhesion: aujourdhui, premiereDatePossible: premiereDateEstimee(aujourdhui, reglages.delaiPremierPrelevementJours),
    jour: reglages.jourPrelevement, annee,
  }) as { ok: true; echeances: Offre["echeances"] } | { ok: false; code: string };
  if (!calcul.ok) return { etat: "ferme", code_fermeture: calcul.code };
  // Une échéance qui tomberait l'année suivante (adhésion trop tardive) : l'offre est fermée.
  if (calcul.echeances.some((e) => !e.date.startsWith(`${annee}-`))) return { etat: "ferme", code_fermeture: "offre_fermee" };

  const texteEngagement = String(reglages.texteEngagement).replaceAll("{{ANNEE}}", String(annee));
  const empreinte = await sha256Hex(empreinteOffre({ totalCentimes, annee, echeances: calcul.echeances, texteEngagement }));
  const offre: Offre = {
    annee, totalCentimes, echeances: calcul.echeances, jourPrelevement: reglages.jourPrelevement, texteEngagement, empreinte,
  };
  if (ep.etat === "en_attente_mandat" && ep.reprise_url) return { etat: "en_attente_mandat", reprise_url: ep.reprise_url, offre };
  return { etat: "offre", offre };
}
