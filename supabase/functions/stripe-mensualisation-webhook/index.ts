// supabase/functions/stripe-mensualisation-webhook/index.ts
// ============================================================================
// stripe-mensualisation-webhook — événements Stripe de la mensualisation (mandat SEPA, prélèvements des échéances)
// ============================================================================
// Passage à Stripe : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md (§ 5)
// Adresse : …/functions/v1/stripe-mensualisation-webhook?org=<uuid core> — une par organisation ; l'organisation vient
// TOUJOURS de l'adresse, jamais du contenu (les métadonnées ne servent qu'à retrouver la ligne DANS cette organisation).
// verify_jwt:false (webhook tiers) : signature Stripe-Signature vérifiée avec le secret de l'organisation (coffre,
// stripe:webhook_secret), sur le corps brut, tolérance 300 s. Le webhook fait foi ; dédoublonnage par la base
// (stripe_apply_event, par organisation et identifiant d'événement). 500 ⇒ Stripe rejoue.
// Ce fichier ne fait que brancher : requete.ts (HTTP, signature), traiter.ts (effets).
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY (confirmation envoyée par finaliser).
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getAdminClient } from "../_shared/auth.ts";
import { finaliser } from "../_shared/mensualisationFinaliser.ts";
import { type Json, traiterRequete } from "./requete.ts";
import { traiterEvenement } from "./traiter.ts";

const CLE_SECRET = "stripe:webhook_secret";

Deno.serve((req) => {
  const admin = getAdminClient();

  async function lireReglages(org: string): Promise<{ active: boolean; mode: "test" | "live" | null; erreur: boolean }> {
    const { data, error } = await admin.schema("core").from("organizations").select("settings").eq("id", org).maybeSingle();
    if (error) return { active: false, mode: null, erreur: true };
    const stripe = (data as Json)?.settings?.stripe;
    const mode = stripe?.mode === "test" || stripe?.mode === "live" ? stripe.mode : null;
    return { active: stripe?.enabled === true, mode, erreur: false };
  }

  return traiterRequete({
    async lireSecret(org) {
      const { data, error } = await admin.rpc("org_secret_read", { p_org_id: org, p_key: CLE_SECRET });
      if (error) return { secret: null, erreur: true };
      return { secret: typeof data === "string" && data ? data : null, erreur: false };
    },
    // Réglages lus une fois par requête ; relus seulement si finaliser rend stripe_indisponible (coupure entre-temps ?).
    orgActive: lireReglages,
    traiterEvenement: (org, evenement, mode) =>
      traiterEvenement({
        appliquer: async (orgId, evenementReduit, effet) => {
          const { data, error } = await admin.rpc("stripe_apply_event", { p_org_id: orgId, p_event: evenementReduit, p_effet: effet });
          return { data, error: error ? { code: error.code } : null };
        },
        finaliser: (mensualisationId) => finaliser(admin, mensualisationId),
        stripeActive: lireReglages,
      }, org, evenement, mode),
  }, req);
});
