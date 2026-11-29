// _shared/assistantHermes.ts — l'API d'Hermes (agent de recherche de pièces, VPS) vue des edge functions.
// Spec : docs/superpowers/specs/2026-11-11-assistant-pieces-sav-hermes-design.md § 4.
//
// Deux appels seulement, chacun borné à 15 s : démarrer un run (POST /v1/runs) et lire son état
// (GET /v1/runs/{run_id}). L'edge ne patiente jamais pendant la recherche (1 à 3 minutes) : l'écran revient
// demander, et `suivreRecherche` clôt la ligne quand le run est fini, échoué ou trop vieux.
// Ce module ne voit que la consigne (appareil + demande) : aucune donnée du client n'y entre, et rien de la
// consigne, de la réponse ni de la clé n'est journalisé.
//
// Secrets : MDH_HERMES_URL (adresse du serveur, jamais écrite dans le code), MDH_HERMES_KEY.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { lireReponse, lireReponseLancement, lireReponseSuivi, verdictRun } from "./assistantPieces.js";
import { creditsDepuisCout } from "./ia/credits.js";

const HERMES_URL = (Deno.env.get("MDH_HERMES_URL") || "").replace(/\/+$/, "");
const HERMES_KEY = Deno.env.get("MDH_HERMES_KEY") || "";
const DELAI_MS = 15_000;
/** Une ligne restée sans run_id plus longtemps que cela (lancement interrompu) est close en `delai_depasse`. */
const DELAI_SANS_RUN_MIN = 2;

/** Les deux secrets d'Hermes sont-ils posés ? Sinon l'assistant est indisponible, avant tout quota. */
export function hermesConfigure(): boolean {
  return HERMES_URL !== "" && HERMES_KEY !== "";
}

/**
 * Appel ENTIER borné à 15 s : connexion, en-têtes ET lecture du corps (la minuterie n'est levée qu'après le corps).
 * Ne lève jamais : `statut` null = réseau coupé ou délai dépassé avant les en-têtes ; `texte` null = corps
 * illisible, coupé ou hors délai.
 */
async function appeler(chemin: string, init: RequestInit): Promise<{ statut: number | null; texte: string | null }> {
  const ctrl = new AbortController();
  const minuterie = setTimeout(() => ctrl.abort(), DELAI_MS);
  try {
    let r: Response;
    try {
      r = await fetch(`${HERMES_URL}${chemin}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${HERMES_KEY}` },
        signal: ctrl.signal,
      });
    } catch {
      return { statut: null, texte: null };
    }
    try {
      return { statut: r.status, texte: await r.text() };
    } catch {
      return { statut: r.status, texte: null };
    }
  } finally {
    clearTimeout(minuterie);
  }
}

/**
 * Démarre un run. L'id de notre ligne sert de clé d'idempotence et de session : un second envoi de la même
 * recherche ne lance pas un second run. 401, 429, 5xx, réseau ou réponse sans run_id → indisponible.
 */
export async function demarrerRun(consigne: string, idRecherche: string): Promise<{ runId: string } | { indisponible: true }> {
  if (!hermesConfigure()) return { indisponible: true };
  const r = await appeler("/v1/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idRecherche },
    body: JSON.stringify({ input: consigne, session_id: idRecherche }),
  });
  const lu = lireReponseLancement(r.statut, r.texte);
  if (lu.runId) return { runId: lu.runId };
  // 429 = trop de runs simultanés (attendu sous charge) : pas journalisé. 401 = clé refusée (configuration).
  if (lu.motif === "injoignable") console.error("[assistant-pieces] Hermes injoignable au lancement (réseau ou délai)");
  else if (lu.motif === "refuse") console.error(`[assistant-pieces] Hermes a refusé le lancement : HTTP ${r.statut}`);
  else if (lu.motif === "illisible") console.error(`[assistant-pieces] réponse de lancement d'Hermes illisible (HTTP ${r.statut})`);
  else if (lu.motif === "sans_run_id") console.error("[assistant-pieces] réponse de lancement d'Hermes sans run_id");
  return { indisponible: true };
}

/** Crédits passés à ia_credit_regler quand le coût est inconnu : plafonné à la réserve par la RPC (comme _shared/ia.ts). */
const CREDITS_RESERVE_ENTIERE = 2147483647;

/**
 * Règle (coût réel) ou annule (`codeErreur`) la réservation de crédits d'une recherche. Sans `idUsage` (recherche hors
 * crédits) : rien. `deja_reglee` (l'autre voie — écran ou cron — a réglé en premier) est un succès. Coût réel = le
 * `cost_usd` en dollars du relais ; absent, non numérique ou nul : la réserve entière est débitée (un coût inconnu ne
 * se règle jamais à zéro). Ne lève jamais : un échec est journalisé (code seul) et la réservation expire seule après
 * 15 minutes, sans rien débiter.
 */
export async function reglerRecherche(
  admin: SupabaseClient, idUsage: string | null,
  opts: { usage?: unknown; dureeMs: number; codeErreur?: string | null },
): Promise<void> {
  if (!idUsage) return;
  try {
    let credits: number | null = null;
    let cout: number | null = null;
    if (!opts.codeErreur) {
      const brut = opts.usage && typeof opts.usage === "object" ? (opts.usage as { cost_usd?: unknown }).cost_usd : null;
      cout = typeof brut === "number" && Number.isFinite(brut) && brut > 0 ? brut : null;
      if (cout === null) console.error("[assistant-pieces] coût du relais inconnu : réserve entière débitée");
      credits = cout === null ? CREDITS_RESERVE_ENTIERE : creditsDepuisCout(cout);
    }
    const { error } = await admin.rpc("ia_credit_regler", {
      p_id: idUsage, p_credits_reels: credits,
      p_details: {
        cout_usd: cout, fournisseur: "hermes", modele: null, jetons: null,
        duree_ms: Math.max(0, Math.round(opts.dureeMs)), code_erreur: opts.codeErreur ?? null,
      },
    });
    if (error) throw error;
  } catch (e) {
    const code = (e as { code?: string })?.code ?? "inconnu";
    console.error(`[assistant-pieces] règlement des crédits impossible (usage ${idUsage}, code ${code}) : la réservation expirera`);
  }
}

/** Ligne de journal IA d'une recherche (RPC service_role), null si elle n'est pas sur les crédits. Lève si la lecture échoue. */
async function usageDe(admin: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await admin.rpc("assistant_recherche_usage_lire", { p_id: id });
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

/** Clôt la ligne par la RPC (une seule fois : `false` = déjà close par l'autre voie, ce n'est pas une erreur). */
async function clore(
  admin: SupabaseClient, id: string, statut: "terminee" | "echec",
  champs: { reponse?: unknown; texte?: string | null; usage?: unknown; erreur?: string | null },
): Promise<void> {
  const { error } = await admin.rpc("assistant_recherche_clore", {
    p_id: id, p_statut: statut, p_reponse: champs.reponse ?? null, p_texte: champs.texte ?? null,
    p_usage: champs.usage ?? null, p_erreur: champs.erreur ?? null,
  });
  if (error) throw error;
}

/**
 * Fait avancer une recherche `en_cours` : lit son run chez Hermes et clôt la ligne quand il y a lieu.
 * `r` doit avoir été relue EN BASE et dans l'organisation de l'appelant (la RPC de clôture ne contrôle pas l'org).
 * Hermes momentanément injoignable (réseau, 5xx, délai) sur une ligne de moins de 15 min : rien n'est écrit.
 */
export async function suivreRecherche(
  admin: SupabaseClient, r: { id: string; run_id: string | null; created_at: string },
): Promise<"en_cours" | "terminee" | "echec"> {
  const ageMin = (Date.now() - new Date(r.created_at).getTime()) / 60_000;
  const dureeMs = Number.isFinite(ageMin) ? ageMin * 60_000 : 0;
  // Crédits : réglés (ou annulés) AVANT la clôture de la ligne — rejouables (`deja_reglee`), donc une clôture qui
  // échoue puis repasse ne débite pas deux fois. Une lecture du lien en échec laisse la ligne ouverte (relevée au passage suivant).
  const delaiDepasse = async () => {
    await reglerRecherche(admin, await usageDe(admin, r.id), { dureeMs, codeErreur: "delai_depasse" });
    await clore(admin, r.id, "echec", { erreur: "delai_depasse" });
    return "echec" as const;
  };

  if (!r.run_id) {
    return Number.isFinite(ageMin) && ageMin < DELAI_SANS_RUN_MIN ? "en_cours" : await delaiDepasse();
  }
  if (!hermesConfigure()) {
    // Secrets retirés après le lancement : la ligne attend, la limite d'âge la clôt.
    return verdictRun(null, ageMin) === "en_cours" ? "en_cours" : await delaiDepasse();
  }

  const reponse = await appeler(`/v1/runs/${encodeURIComponent(r.run_id)}`, { method: "GET" });
  const lu = lireReponseSuivi(reponse.statut, reponse.texte);
  // Hermes ne connaît plus ce run (fini depuis plus d'une heure, ou redémarré) : 404 dont le corps est un objet JSON,
  // forme de toutes les réponses du relais. Un 404 d'ailleurs (page du reverse proxy) est une panne passagère.
  if (lu.issue === "inconnu") return await delaiDepasse();
  if (lu.issue === "passager" && reponse.statut !== null && reponse.statut >= 400 && reponse.statut < 500) {
    console.error(`[assistant-pieces] Hermes a refusé la lecture du run : HTTP ${reponse.statut}`);
  }
  // Pas d'état lisible (réseau, délai, 5xx, corps illisible) : comme un run encore en route, borné par l'âge.
  const verdict = verdictRun(lu.issue === "lu" ? lu.etat : null, ageMin);
  if (verdict === "en_cours") return "en_cours";
  if (verdict === "echec_delai") return await delaiDepasse();

  const texte = lu.issue === "lu" ? lu.texte : null;
  const usage = lu.issue === "lu" ? lu.usage : null;
  if (verdict === "terminee") {
    await reglerRecherche(admin, await usageDe(admin, r.id), { usage, dureeMs });
    await clore(admin, r.id, "terminee", { reponse: lireReponse(texte).structure, texte, usage, erreur: null });
    return "terminee";
  }
  await reglerRecherche(admin, await usageDe(admin, r.id), { dureeMs, codeErreur: "recherche_echouee" });
  await clore(admin, r.id, "echec", { texte, usage, erreur: "recherche_echouee" });
  return "echec";
}
