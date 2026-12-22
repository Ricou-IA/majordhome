// supabase/functions/abonnement-rappels/index.ts
// ============================================================================
// abonnement-rappels — fin du mois offert (J-7, veille) et paiement refusé, aux administrateurs
// ============================================================================
// pg_cron une fois par jour (migration 20270101_2). verify_jwt:false, MDH_CRON_SECRET. La base dit qui prévenir
// (public.abonnement_rappels) ; tant que l'abonnement n'est pas en service, elle ne rend rien.
// E-mails de service : ils partent de l'adresse d'Arpet, jamais de celle de l'entreprise.
// Body optionnel : { dry_run: true } liste sans envoyer ni réserver.
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_CRON_SECRET, RESEND_API_KEY, MDH_PLATFORM_FROM_EMAIL ; optionnel MDH_APP_URL.
// ============================================================================
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getAdminClient, jsonResponse, requireSharedSecret } from "../_shared/auth.ts";
import { sendResendEmail } from "../_shared/mail.ts";
import { passer, type Rappel } from "./traiter.ts";

const CRON_SECRET = Deno.env.get("MDH_CRON_SECRET") || "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const EXPEDITEUR = (Deno.env.get("MDH_PLATFORM_FROM_EMAIL") || "").trim();
const APP_URL = (Deno.env.get("MDH_APP_URL") || "https://app.arpet.ai").replace(/\/+$/, "");
const REPONSE_A = "contact@arpet.ai";

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ error: "methode_non_permise" }, 405, req);
  const refus = requireSharedSecret(req, CRON_SECRET);
  if (refus) return refus;
  const body = await req.json().catch(() => ({}));
  if (!RESEND_API_KEY || !EXPEDITEUR) {
    console.error("[abonnement-rappels] RESEND_API_KEY ou MDH_PLATFORM_FROM_EMAIL absent");
    return jsonResponse({ error: "envoi_non_configure" }, 500, req);
  }
  try {
    const admin = getAdminClient();
    const cle = (r: Rappel) => ({ p_org_id: r.org_id, p_type: r.type, p_jour: r.jour_vise });
    const rapports = await passer({
      appUrl: APP_URL,
      async lister() {
        const { data, error } = await admin.rpc("abonnement_rappels");
        if (error) throw error;
        return (data ?? []) as Rappel[];
      },
      async reserver(r) {
        const { data, error } = await admin.rpc("abonnement_envoi_reserver", cle(r));
        if (error) throw new Error(`réservation : ${error.code}`);
        return data === true;
      },
      async liberer(r) {
        const { error } = await admin.rpc("abonnement_envoi_liberer", cle(r));
        if (error) throw error;
      },
      envoyer: ({ to, subject, html, cle: idempotencyKey }) =>
        sendResendEmail(RESEND_API_KEY, { from: EXPEDITEUR, to, replyTo: REPONSE_A, subject, html, idempotencyKey }),
    }, body?.dry_run === true);
    const echecs = rapports.filter((r) => r.issue === "echec").length;
    return jsonResponse({ ok: echecs === 0, rapports }, echecs ? 500 : 200, req);
  } catch (e) {
    console.error("[abonnement-rappels]", (e as { code?: string })?.code ?? (e instanceof Error ? e.message : "erreur"));
    return jsonResponse({ error: "erreur_interne" }, 500, req);
  }
});
