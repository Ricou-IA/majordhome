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
import { USAGES } from "./ia/credits.js";
import { reglerCredits } from "./iaCredits.ts";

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

/**
 * Règle (jetons rangés par le relais, valorisés au tarif du modèle d'Hermes) ou annule (`codeErreur`) la réservation de
 * crédits d'une recherche, par `reglerCredits` (iaCredits.ts, seule voie). Sans `idUsage` (recherche hors crédits) : rien.
 * `deja_reglee` (l'autre voie — écran ou cron — a réglé en premier) est un succès ; P0002 (réservation disparue) est
 * traité comme réglé. Toute autre erreur est LEVÉE : l'appelant ne clôt pas la ligne, le passage suivant réessaie.
 * Jetons absents ou modèle hors tarif : la réserve entière est débitée (règle de reglerCredits).
 */
async function regler(
  admin: SupabaseClient, idUsage: string | null, opts: { usage?: unknown; dureeMs: number; codeErreur?: string | null },
): Promise<void> {
  if (!idUsage) return;
  const u = opts.usage && typeof opts.usage === "object" ? opts.usage as Record<string, unknown> : null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  try {
    await reglerCredits(admin, idUsage, {
      modele: USAGES.recherche_web.modele ?? "", dureeMs: opts.dureeMs, codeErreur: opts.codeErreur ?? null, fournisseur: "hermes",
      // Le relais rend le détail du cache quand il le connaît (recette R304) : relu en cache = un dixième du prix.
      usage: u && (n(u.input_tokens) > 0 || n(u.output_tokens) > 0 || n(u.cache_read_input_tokens) > 0)
        ? {
          input_tokens: n(u.input_tokens), output_tokens: n(u.output_tokens),
          cache_read_input_tokens: n(u.cache_read_input_tokens), cache_creation_input_tokens: n(u.cache_creation_input_tokens),
        } : null,
    });
  } catch (e) {
    if ((e as { code?: string })?.code === "P0002") return;
    throw e;
  }
}

/** Signalé une fois par instance : la RPC du lien recherche ↔ journal IA n'existe pas encore en base. */
let lienAbsentSignale = false;

/** La RPC appelée n'existe pas (migration pas encore appliquée) : PostgREST PGRST202, ou Postgres 42883. */
function fonctionAbsente(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

/**
 * Ligne de journal IA d'une recherche (RPC service_role), null si elle n'est pas sur les crédits. Lève si la lecture
 * échoue. RPC absente (edge déployée avant la migration 20261130_4) : null, comme une recherche hors crédits — aucune
 * réservation n'a pu être liée sans elle — et signalé une fois ; sinon plus aucune recherche ne se clôturerait.
 */
async function usageDe(admin: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await admin.rpc("assistant_recherche_usage_lire", { p_id: id });
  if (error) {
    if (fonctionAbsente(error)) {
      if (!lienAbsentSignale) {
        lienAbsentSignale = true;
        console.error("[assistant-pieces] assistant_recherche_usage_lire absente (migration 20261130_4 non appliquée) : clôture sans règlement de crédits");
      }
      return null;
    }
    throw error;
  }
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
  // échoue puis repasse ne débite pas deux fois. Une lecture du lien OU un règlement en échec lève : la ligne reste `en_cours`, le passage suivant (cron) réessaie.
  const delaiDepasse = async () => {
    await regler(admin, await usageDe(admin, r.id), { dureeMs, codeErreur: "delai_depasse" });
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
    await regler(admin, await usageDe(admin, r.id), { usage, dureeMs });
    await clore(admin, r.id, "terminee", { reponse: lireReponse(texte).structure, texte, usage, erreur: null });
    return "terminee";
  }
  await regler(admin, await usageDe(admin, r.id), { dureeMs, codeErreur: "recherche_echouee" });
  await clore(admin, r.id, "echec", { texte, usage, erreur: "recherche_echouee" });
  return "echec";
}
