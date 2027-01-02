// supabase/functions/mensualisation/index.ts
// ============================================================================
// mensualisation — le client règle son contrat d'entretien par prélèvements SEPA mensuels (Stripe)
// ============================================================================
// Spec : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md (avenant, fait autorité), et le
// cahier d'origine du 2026-12-12 qu'il cite (§ 4, § 6, § 8)
// verify_jwt:false (le client n'a pas de compte) — actions FERMÉES, enveloppe { data, error } :
//
// Bureau (JWT, responsable d'équipe ou administrateur, organisation avec settings.stripe.enabled) :
//   POST { action: "sign", org_id, contract_id } → { url, expires_at }
//        Le contrat doit être de l'organisation et l'offre ouverte (e-mail du client exigé, C13).
//        Le lien expire à la fin du jour de Paris de la date limite d'adhésion.
//
// Client (jeton du lien, `mens.<contract_id>.<exp>.<sig>`, secret MDH_MENSUALISATION_SECRET) :
//   GET  ?token=                → l'offre ou l'état (gardes.js::reponsePublique, liste fermée). Session liée à une
//                                 ligne en attente, ou confirmation pas encore partie (gardes.js::finaliserARejouer) :
//                                 finaliser() est retenté une fois, puis relu (lire.ts).
//   POST { action: "accept", token, nom, accord, empreinte } → { mandat_url }   (accepter.ts, session Checkout) ;
//        session déjà liée et signée chez Stripe : l'état (forme du GET), jamais une seconde session.
//   POST { action: "contrat_pdf", token } → le contrat de mensualisation en PDF (application/pdf, pièce jointe) ;
//                                 409 contrat_indisponible tant que le mandat n'est pas actif (lire.ts).
//   POST { action: "retour", token } → finaliser(), puis la même forme que GET. Le webhook Stripe fait foi : le
//                                      retour ne fait que rejouer finaliser (idempotente).
//
// L'organisation, le contrat, le montant et l'adresse du client sont TOUJOURS relus en base à partir du
// jeton ; la page ne fournit que son nom, sa case et l'empreinte de l'offre qu'elle a montrée.
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_MENSUALISATION_SECRET, MDH_APP_URL, RESEND_API_KEY.
// Clé Stripe restreinte : coffre de l'organisation (stripe:restricted_key), jamais dans settings.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { buildCorsHeaders, droitRefuse, requireOrgMembership, sanitizeError } from "../_shared/auth.ts";
import { UUID_RE } from "../_shared/jetonLien.ts";
import { jourDeParis, offreOuverte, reglagesMensualisation } from "../_shared/mensualisation.js";
import { finDuJourParis } from "./gardes.js";
import { actionAccepter } from "./accepter.ts";
import { actionContratPdf, actionLire, actionRetour } from "./lire.ts";
import { APP_URL, chargerContexte, jeton, journal, type Json, refuser, reussir } from "./commun.ts";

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
    orgId, orgSettingsFilter: (s) => (s.stripe as Json)?.enabled === true,
  });
  if (!auth.ok) return auth.response;
  const refus = await droitRefuse(req, orgId, "facturation", "mensualiser");
  if (refus) return refus;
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
      case "contrat_pdf": return await actionContratPdf(req, body);
      default: return refuser(req, "action_inconnue", 400);
    }
  } catch (err) {
    // Jamais le message brut au client : un code seulement.
    journal("erreur interne", sanitizeError(err, "erreur"));
    return refuser(req, "erreur_interne");
  }
});
