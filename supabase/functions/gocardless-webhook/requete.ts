// supabase/functions/gocardless-webhook/requete.ts
// ============================================================================
// traiterRequete(deps, req) : la partie HTTP du webhook, dépendances injectées (testée sans serveur).
//   GET | HEAD           → 200 { ok: true } (santé)
//   autre que POST       → 405
//   POST ?org=<uuid>     → corps BRUT lu d'abord ; org absente ou mal formée ⇒ 400 ;
//                          secret du point de réception (coffre, gocardless:webhook_secret) absent ⇒ 500 secret_non_configure ;
//                          Webhook-Signature invalide ⇒ 498, rien d'autre n'est lu (ni l'organisation, ni le contenu) ;
//                          organisation sans settings.gocardless.enabled ⇒ 404 ; corps sans tableau `events` ⇒ 400 ;
//                          lot : 200 { ok: true, traites, ignores }, ou 500 si un effet a échoué (GoCardless représente le lot).
// L'organisation vient de l'URL (un secret par organisation), jamais du contenu. Pas de CORS : appel de serveur à serveur.
// ============================================================================

import { signatureWebhookValide } from "../_shared/gocardless.ts";
import { UUID_RE } from "../_shared/jetonLien.ts";
import type { ResultatLot } from "./traiter.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

export interface DepsRequete {
  /** Secret du webhook de l'organisation ; `erreur` : coffre illisible. */
  lireSecret(org: string): Promise<{ secret: string | null; erreur: boolean }>;
  /** settings.gocardless.enabled === true ; `erreur` : organisation illisible. */
  orgActive(org: string): Promise<{ active: boolean; erreur: boolean }>;
  traiterLot(org: string, events: Json[]): Promise<ResultatLot>;
}

function json(corps: unknown, status = 200): Response {
  return new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
}

const erreur = (code: string, status: number) => json({ ok: false, error: code }, status);

export async function traiterRequete(deps: DepsRequete, req: Request): Promise<Response> {
  if (req.method === "GET" || req.method === "HEAD") return json({ ok: true });
  if (req.method !== "POST") return erreur("methode_non_permise", 405);
  try {
    // Le corps brut, avant toute autre lecture : c'est lui que la signature couvre.
    const brut = await req.text();
    const brutOrg = new URL(req.url).searchParams.get("org") ?? "";
    if (!UUID_RE.test(brutOrg)) return erreur("org_invalide", 400);
    // Forme canonique (minuscules) pour toute la suite : coffre, base, comparaison à la metadata GoCardless.
    const org = brutOrg.toLowerCase();

    const s = await deps.lireSecret(org);
    if (s.erreur) {
      console.error("[gocardless-webhook] secret illisible", org);
      return erreur("erreur_interne", 500);
    }
    if (!s.secret) {
      console.error("[gocardless-webhook] secret_non_configure", org);
      return erreur("secret_non_configure", 500);
    }
    if (!(await signatureWebhookValide(brut, req.headers.get("Webhook-Signature") ?? "", s.secret))) {
      console.warn("[gocardless-webhook] signature invalide", org);
      return erreur("signature_invalide", 498);
    }

    const a = await deps.orgActive(org);
    if (a.erreur) {
      console.error("[gocardless-webhook] organisation illisible", org);
      return erreur("erreur_interne", 500);
    }
    if (!a.active) return erreur("non_active", 404);

    let corps: Json;
    try {
      corps = JSON.parse(brut);
    } catch {
      return erreur("corps_invalide", 400);
    }
    if (!corps || typeof corps !== "object" || !Array.isArray(corps.events)) return erreur("corps_invalide", 400);

    const r = await deps.traiterLot(org, corps.events);
    if (r.echec) {
      console.error("[gocardless-webhook] lot en échec, représenté par GoCardless", org, `traites=${r.traites}`, `ignores=${r.ignores}`);
      return erreur("echec_partiel", 500);
    }
    return json({ ok: true, traites: r.traites, ignores: r.ignores });
  } catch (err) {
    console.error("[gocardless-webhook] erreur interne", err instanceof Error ? err.name : "erreur");
    return erreur("erreur_interne", 500);
  }
}
