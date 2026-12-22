// supabase/functions/abonnement-webhook/index.ts
// ============================================================================
// abonnement-webhook — seule source qui enregistre l'abonnement d'une entreprise à Arpet
// ============================================================================
// Conception : docs/superpowers/specs/2026-12-22-fin-essai-abonnement-design.md (§ 7). verify_jwt:false (webhook
// tiers) : signature Stripe-Signature vérifiée. Compte Stripe d'ARPET ; à ne pas confondre avec
// stripe-mensualisation-webhook (compte de chaque entreprise).
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_ABO_STRIPE_KEY, MDH_ABO_STRIPE_WEBHOOK_SECRET.
// ============================================================================
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getAdminClient } from "../_shared/auth.ts";
import { creerStripe, modeDeLaCle } from "../_shared/stripe.ts";
import { traiterRequete } from "./traiter.ts";

const CLE = (Deno.env.get("MDH_ABO_STRIPE_KEY") || "").trim();
const SECRET = (Deno.env.get("MDH_ABO_STRIPE_WEBHOOK_SECRET") || "").trim();

Deno.serve((req) =>
  traiterRequete({
    secret: SECRET,
    mode: CLE ? modeDeLaCle(CLE) : null,
    stripe: CLE ? creerStripe({ cleRestreinte: CLE }) : null,
    async enregistrer(e) {
      const { data, error } = await getAdminClient().rpc("abonnement_enregistrer", {
        p_customer: e.customer,
        p_evenement: e.evenement,
        p_type: e.type,
        p_etat: e.etat,
        p_lu_le: e.luLe,
        p_paye_le: e.payeLe,
      });
      if (error) throw error;
      return String(data);
    },
  }, req)
);
