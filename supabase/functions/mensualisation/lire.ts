// supabase/functions/mensualisation/lire.ts
// Actions du client qui relisent l'état : `GET ?token=` et `POST { action: "retour", token }`. Le webhook Stripe fait
// foi ; ces actions ne font que rejouer finaliser (idempotente), une fois par requête, puis relire la base.
// Dépendances injectables (tests) : client admin, finaliser, horloge ; à défaut, les vrais.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { buildCorsHeaders, getAdminClient, sanitizeError } from "../_shared/auth.ts";
import { finaliser, type ResultatFinaliser } from "../_shared/mensualisationFinaliser.ts";
import { donneesContratDepuisContexte, type DonneesContratPdf, genererContratPdf, nomFichierContrat } from "../_shared/mensualisationContratPdf.ts";
import { chargerContexte, evaluer, jeton, journal, type Json, refuser, reussir, tropDeRequetes } from "./commun.ts";
import { finaliserARejouer, reponsePublique } from "./gardes.js";

export interface DepsLecture {
  admin?: SupabaseClient;
  finaliser?: (admin: SupabaseClient, mensualisationId: string) => Promise<ResultatFinaliser>;
  maintenant?: () => Date;
  /** Génération du PDF du contrat (tests) ; absent : genererContratPdf. */
  genererContrat?: (d: DonneesContratPdf) => Promise<Uint8Array>;
}

/** Ce que la page affiche pour un contrat déjà relu. */
export async function etatDeLaPage(req: Request, ctx: Json, maintenant: Date = new Date()): Promise<Response> {
  const ev = await evaluer(ctx, maintenant);
  return reussir(req, reponsePublique(ctx, ev));
}

export async function actionLire(req: Request, token: string, deps: DepsLecture = {}): Promise<Response> {
  const admin = deps.admin ?? getAdminClient();
  const fin = deps.finaliser ?? ((a, id) => finaliser(a, id));
  const maintenant = deps.maintenant ?? (() => new Date());
  const v = await jeton.verifier(token);
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`lire:${v.id}`)) return refuser(req, "too_many_requests");
  const { ctx, erreur } = await chargerContexte(v.id, admin);
  if (erreur) return refuser(req, "erreur_interne");
  if (!ctx) return refuser(req, "contrat_inactif");
  // Session liée à une ligne en attente (signée sans webhook, ou validation en cours), ou confirmation pas encore
  // partie : une nouvelle tentative (idempotente) avant de répondre ; son issue ne change pas la réponse, seul l'état
  // relu compte.
  if (finaliserARejouer(ctx)) {
    const id = String(ctx.mensualisation?.id ?? "");
    try {
      const r = await fin(admin, id);
      if (!r.ok) journal(`lecture : finaliser ${id}`, r.code);
    } catch (err) {
      journal(`lecture : finaliser ${id}`, sanitizeError(err, "erreur"));
    }
    const relu = await chargerContexte(v.id, admin);
    if (!relu.erreur && relu.ctx) return await etatDeLaPage(req, relu.ctx, maintenant());
  }
  return await etatDeLaPage(req, ctx, maintenant());
}

export async function actionRetour(req: Request, body: Record<string, unknown>, deps: DepsLecture = {}): Promise<Response> {
  const admin = deps.admin ?? getAdminClient();
  const fin = deps.finaliser ?? ((a, id) => finaliser(a, id));
  const maintenant = deps.maintenant ?? (() => new Date());
  const v = await jeton.verifier(String(body.token || ""));
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`retour:${v.id}`)) return refuser(req, "too_many_requests");
  const lu = await chargerContexte(v.id, admin);
  if (lu.erreur) return refuser(req, "erreur_interne");
  if (!lu.ctx) return refuser(req, "contrat_inactif");

  const m = lu.ctx.mensualisation as Json;
  if (!m || !["en_attente_mandat", "active", "en_defaut"].includes(m.etat)) return await etatDeLaPage(req, lu.ctx, maintenant());

  // Une fois par requête : active sans confirmation ⇒ l'e-mail repart (clé mens-confirmation-<id>).
  const r = await fin(admin, String(m.id));
  // mandat_en_cours : SetupIntent noté, la relecture montre `mise_en_place` (le webhook achèvera l'activation).
  if (!r.ok && r.code !== "mandat_en_cours") {
    if (r.code === "mandat_incomplet") return refuser(req, "mandat_incomplet");
    if (r.code === "stripe_indisponible") return refuser(req, "stripe_indisponible");
    journal(`retour : finaliser ${m.id}`, r.code);
    return refuser(req, "erreur_interne");
  }
  // Relu après finaliser : la page montre l'échéancier définitif (ou la mise en place).
  const relu = await chargerContexte(v.id, admin);
  if (relu.erreur || !relu.ctx) return refuser(req, "erreur_interne");
  return await etatDeLaPage(req, relu.ctx, maintenant());
}

/**
 * `POST { action: "contrat_pdf", token }` : le contrat de mensualisation en PDF. Seul le jeton du lien autorise ; le
 * contrat est celui du contexte relu en base (jamais un corps de la page). Pas de mensualisation active ⇒ refus 409
 * `contrat_indisponible`, jamais un PDF vide.
 */
export async function actionContratPdf(req: Request, body: Record<string, unknown>, deps: DepsLecture = {}): Promise<Response> {
  const admin = deps.admin ?? getAdminClient();
  const generer = deps.genererContrat ?? genererContratPdf;
  const v = await jeton.verifier(String(body.token || ""));
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`pdf:${v.id}`)) return refuser(req, "too_many_requests");
  const { ctx, erreur } = await chargerContexte(v.id, admin);
  if (erreur) return refuser(req, "erreur_interne");
  if (!ctx) return refuser(req, "contrat_inactif");
  const donnees = donneesContratDepuisContexte(ctx);
  if (!donnees) return refuser(req, "contrat_indisponible");
  let pdf: Uint8Array;
  try {
    pdf = await generer(donnees);
  } catch (err) {
    journal(`contrat_pdf : génération ${v.id}`, sanitizeError(err, "erreur"));
    return refuser(req, "erreur_interne");
  }
  return new Response(pdf as BodyInit, {
    status: 200,
    headers: {
      ...buildCorsHeaders(req),
      "Access-Control-Expose-Headers": "Content-Disposition",
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomFichierContrat(donnees.contrat.numero)}"`,
      "Cache-Control": "no-store",
    },
  });
}
