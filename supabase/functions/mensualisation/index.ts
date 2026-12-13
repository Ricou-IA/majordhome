// supabase/functions/mensualisation/index.ts
// ============================================================================
// mensualisation — le client règle son contrat d'entretien par prélèvements SEPA mensuels (Stripe)
// ============================================================================
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 4, § 6, § 8)
// Passage à Stripe : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md
// verify_jwt:false (le client n'a pas de compte) — actions FERMÉES, enveloppe { data, error } :
//
// Bureau (JWT, responsable d'équipe ou administrateur, organisation avec settings.stripe.enabled) :
//   POST { action: "sign", org_id, contract_id } → { url, expires_at }
//        Le contrat doit être de l'organisation et l'offre ouverte (e-mail du client exigé, C13).
//        Le lien expire à la fin du jour de Paris de la date limite d'adhésion.
//
// Client (jeton du lien, `mens.<contract_id>.<exp>.<sig>`, secret MDH_MENSUALISATION_SECRET) :
//   GET  ?token=                → l'offre ou l'état (gardes.js::reponsePublique, liste fermée). Mandat signé mais
//                                 pas encore validé (`mise_en_place`) : finaliser() est retenté une fois, puis relu.
//   POST { action: "accept", token, nom, accord, empreinte } → { mandat_url }   (accepter.ts, session Checkout)
//   POST { action: "retour", token } → finaliser(), puis la même forme que GET. Le webhook Stripe fait foi : le
//                                      retour ne fait que rejouer finaliser (idempotente).
//
// L'organisation, le contrat, le montant et l'adresse du client sont TOUJOURS relus en base à partir du
// jeton ; la page ne fournit que son nom, sa case et l'empreinte de l'offre qu'elle a montrée.
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_MENSUALISATION_SECRET, MDH_APP_URL, RESEND_API_KEY.
// Clé Stripe restreinte : coffre de l'organisation (stripe:restricted_key), jamais dans settings.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { buildCorsHeaders, getAdminClient, requireOrgMembership, sanitizeError } from "../_shared/auth.ts";
import { UUID_RE } from "../_shared/jetonLien.ts";
import { jourDeParis, offreOuverte, reglagesMensualisation } from "../_shared/mensualisation.js";
import { finaliser } from "../_shared/mensualisationFinaliser.ts";
import { etatPublic, finDuJourParis, MISE_EN_PLACE, reponsePublique } from "./gardes.js";
import { actionAccepter } from "./accepter.ts";
import { APP_URL, chargerContexte, evaluer, jeton, journal, type Json, refuser, reussir, tropDeRequetes } from "./commun.ts";

/**
 * États où un lien n'a plus d'offre à montrer : déjà mensualisé, ou résilié (une nouvelle adhésion sur le solde
 * dû, C11, n'est pas de la tranche 1 ; `accept` la refuse aussi).
 */
const DEJA_MENSUALISE = ["active", "en_defaut", "terminee", "resiliee"];

// ── Bureau ────────────────────────────────────────────────────────────────

async function actionSign(req: Request, body: Record<string, unknown>): Promise<Response> {
  const orgId = String(body.org_id || "");
  const contractId = String(body.contract_id || "");
  if (!UUID_RE.test(orgId) || !UUID_RE.test(contractId)) return refuser(req, "action_inconnue", 400);
  const auth = await requireOrgMembership(req, {
    orgId, requiredRole: "team_leader", orgSettingsFilter: (s) => (s.stripe as Json)?.enabled === true,
  });
  if (!auth.ok) return auth.response;
  if (!jeton.configure()) return refuser(req, "secret_non_configure");

  const { ctx, erreur } = await chargerContexte(contractId);
  if (erreur) return refuser(req, "erreur_interne");
  // Le contrat doit appartenir à l'organisation dont l'appelant est membre (jamais l'org du corps seule).
  if (!ctx || ctx.contrat?.org_id !== orgId) return refuser(req, "action_inconnue", 404);

  const settings = (ctx.settings ?? {}) as Json;
  const reglages = reglagesMensualisation(settings);
  const ouverte = offreOuverte({
    reglages, stripeActif: settings.stripe?.enabled === true, contrat: ctx.contrat,
    mensualisationVivante: DEJA_MENSUALISE.includes(ctx.mensualisation?.etat),
    entretienFactureCetteAnnee: ctx.entretien_facture_cette_annee === true, clientEmail: ctx.client?.email,
    aujourdhui: jourDeParis(),
  }) as { ok: boolean; code?: string };
  if (!ouverte.ok) return refuser(req, String(ouverte.code));

  const exp = finDuJourParis(reglages.dateLimiteAdhesion);
  if (exp === null || exp <= Math.floor(Date.now() / 1000)) return refuser(req, "offre_fermee");
  const token = await jeton.signer(contractId, exp);
  return reussir(req, { url: `${APP_URL}/mensualisation/${token}`, expires_at: new Date(exp * 1000).toISOString() });
}

// ── Client ────────────────────────────────────────────────────────────────

/** Ce que la page affiche pour un contrat déjà relu. */
async function etatDeLaPage(req: Request, ctx: Json): Promise<Response> {
  const ev = await evaluer(ctx);
  return reussir(req, reponsePublique(ctx, ev));
}

async function actionLire(req: Request, token: string): Promise<Response> {
  const v = await jeton.verifier(token);
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`lire:${v.id}`)) return refuser(req, "too_many_requests");
  const { ctx, erreur } = await chargerContexte(v.id);
  if (erreur) return refuser(req, "erreur_interne");
  if (!ctx) return refuser(req, "contrat_inactif");
  // Mandat signé, pas encore validé : une nouvelle tentative (idempotente) avant de répondre ; son issue ne change
  // pas la réponse, seul l'état relu compte (`mise_en_place` tant que la ligne n'est pas active).
  if ((etatPublic(ctx) as { etat: string }).etat === MISE_EN_PLACE) {
    const id = String(ctx.mensualisation?.id ?? "");
    try {
      const r = await finaliser(getAdminClient(), id);
      if (!r.ok) journal(`lecture : finaliser ${id}`, r.code);
    } catch (err) {
      journal(`lecture : finaliser ${id}`, sanitizeError(err, "erreur"));
    }
    const relu = await chargerContexte(v.id);
    if (!relu.erreur && relu.ctx) return await etatDeLaPage(req, relu.ctx);
  }
  return await etatDeLaPage(req, ctx);
}

async function actionRetour(req: Request, body: Record<string, unknown>): Promise<Response> {
  const v = await jeton.verifier(String(body.token || ""));
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`retour:${v.id}`)) return refuser(req, "too_many_requests");
  const lu = await chargerContexte(v.id);
  if (lu.erreur) return refuser(req, "erreur_interne");
  if (!lu.ctx) return refuser(req, "contrat_inactif");

  const m = lu.ctx.mensualisation as Json;
  if (!m || !["en_attente_mandat", "active", "en_defaut"].includes(m.etat)) return await etatDeLaPage(req, lu.ctx);

  const r = await finaliser(getAdminClient(), String(m.id));
  // mandat_en_cours : SetupIntent noté, la relecture montre `mise_en_place` (le webhook achèvera l'activation).
  if (!r.ok && r.code !== "mandat_en_cours") {
    if (r.code === "mandat_incomplet") return refuser(req, "mandat_incomplet");
    if (r.code === "stripe_indisponible") return refuser(req, "stripe_indisponible");
    journal(`retour : finaliser ${m.id}`, r.code);
    return refuser(req, "erreur_interne");
  }
  // Relu après finaliser : la page montre l'échéancier définitif (ou la mise en place).
  const relu = await chargerContexte(v.id);
  if (relu.erreur || !relu.ctx) return refuser(req, "erreur_interne");
  return await etatDeLaPage(req, relu.ctx);
}

// ── Routage ───────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  try {
    if (req.method === "GET") return await actionLire(req, new URL(req.url).searchParams.get("token") || "");
    if (req.method !== "POST") return refuser(req, "action_inconnue", 405);
    const brut: unknown = await req.json().catch(() => ({}));
    // Corps non objet (null, tableau, nombre…) ⇒ {} ⇒ action_inconnue, jamais un 500.
    const body = (brut && typeof brut === "object" && !Array.isArray(brut) ? brut : {}) as Record<string, unknown>;
    switch (body.action) {
      case "sign": return await actionSign(req, body);
      case "accept": return await actionAccepter(req, body);
      case "retour": return await actionRetour(req, body);
      default: return refuser(req, "action_inconnue", 400);
    }
  } catch (err) {
    // Jamais le message brut au client : un code seulement.
    journal("erreur interne", sanitizeError(err, "erreur"));
    return refuser(req, "erreur_interne");
  }
});
