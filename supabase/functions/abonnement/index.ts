// supabase/functions/abonnement/index.ts
// ============================================================================
// abonnement — s'abonner à Arpet et gérer son abonnement (administrateur de l'entreprise)
// ============================================================================
// Conception : docs/superpowers/specs/2026-12-22-fin-essai-abonnement-design.md (§ 4 et 7). verify_jwt:true.
// Body : { action: 'prix' | 'souscrire' | 'gerer', org_id, conditions? }. `conditions` = version des conditions de
// vente acceptée à l'écran, exigée et notée par `souscrire`. Réponse : { data } ou { error: <code> }.
// Compte Stripe d'ARPET (secret MDH_ABO_STRIPE_KEY), jamais celui d'une entreprise cliente (coffre par organisation).
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_ABO_STRIPE_KEY ; optionnel MDH_APP_URL.
// ============================================================================
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { buildCorsHeaders, jsonResponse, requireOrgMembership } from "../_shared/auth.ts";
import { UUID_RE } from "../_shared/jetonLien.ts";
import { creerStripe } from "../_shared/stripe.ts";
import { type Dossier, traiter } from "./traiter.ts";

const APP_URL = (Deno.env.get("MDH_APP_URL") || "https://app.arpet.ai").replace(/\/+$/, "");
const CLE_STRIPE = (Deno.env.get("MDH_ABO_STRIPE_KEY") || "").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return jsonResponse({ error: "methode_non_permise" }, 405, req);
  try {
    const body = await req.json().catch(() => null);
    const orgId = typeof body?.org_id === "string" && UUID_RE.test(body.org_id) ? body.org_id : null;
    if (!orgId) return jsonResponse({ error: "org_invalide" }, 400, req);

    const auth = await requireOrgMembership(req, { orgId, requiredRole: "org_admin" });
    if (!auth.ok) return auth.response;
    const { supabase: admin, userId } = auth;

    // requireOrgMembership ne regarde pas le statut : un membre retiré ne souscrit pas.
    const { data: membre, error: errMembre } = await admin.schema("core").from("organization_members")
      .select("id").eq("org_id", orgId).eq("user_id", userId).eq("role", "org_admin").eq("status", "active").limit(1);
    if (errMembre) throw errMembre;
    if (!membre?.length) return jsonResponse({ error: "non_autorise" }, 403, req);

    const { data: compte, error: errCompte } = await admin.auth.admin.getUserById(userId);
    if (errCompte) throw errCompte;

    const r = await traiter({
      stripe: CLE_STRIPE ? creerStripe({ cleRestreinte: CLE_STRIPE }) : null,
      appUrl: APP_URL,
      async lireDossier(org) {
        const { data, error } = await admin.rpc("abonnement_dossier", { p_org_id: org });
        if (error) throw error;
        return data as Dossier | null;
      },
      async poserClient(org, customerId) {
        const { data, error } = await admin.rpc("abonnement_client_poser", { p_org_id: org, p_customer: customerId });
        if (error) throw error;
        if (typeof data !== "string" || !data) throw new Error("client non enregistré");
        return data;
      },
      async conditionsEnVigueur() {
        const { data, error } = await admin.rpc("conditions_en_vigueur");
        if (error) throw error;
        return typeof data?.version === "string" ? data.version : null;
      },
      async accepterConditions(org, user, version) {
        const { data, error } = await admin.rpc("conditions_accepter", { p_org_id: org, p_user_id: user, p_version: version });
        if (error) throw error;
        return data === true;
      },
    }, {
      action: body.action,
      orgId,
      userId,
      email: compte?.user?.email ?? null,
      conditions: typeof body.conditions === "string" ? body.conditions : null,
    });
    return jsonResponse(r.corps, r.status, req);
  } catch (e) {
    console.error("[abonnement]", e instanceof Error ? e.message : (e as { code?: string })?.code ?? "erreur");
    return jsonResponse({ error: "erreur_interne" }, 500, req);
  }
});
