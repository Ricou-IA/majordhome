// supabase/functions/gocardless-webhook/index.ts
// ============================================================================
// gocardless-webhook — événements GoCardless (paiements, mandats, échéanciers) de la mensualisation de l'entretien
// ============================================================================
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 6, § 8)
// verify_jwt:false (webhook tiers) — authentifié par Webhook-Signature (HMAC-SHA256 du corps brut, un secret par
// organisation). Point de réception : …/functions/v1/gocardless-webhook?org=<uuid core>.
//   requete.ts : méthode, organisation, corps brut, secret, signature, statut de la réponse ;
//   traiter.ts : application du lot (RPC gocardless_apply_event dédoublonnée, finaliser, rattachement des paiements).
// Ce fichier ne fait que brancher les vraies dépendances (base service_role, coffre de l'organisation).
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY (confirmation envoyée par finaliser).
// Coffre : gocardless:webhook_secret, gocardless:access_token ; settings.gocardless = { enabled, environment }.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getAdminClient } from "../_shared/auth.ts";
import { clientGocardlessOrg, finaliser } from "../_shared/mensualisationFinaliser.ts";
import { type DepsLot, traiterLot } from "./traiter.ts";
import { type DepsRequete, traiterRequete } from "./requete.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

function dependances(): DepsRequete {
  // Début de la requête : le lot entier (base comprise) est borné à DELAI_LOT_MS à partir d'ici.
  const debut = Date.now();
  const admin = getAdminClient();
  // Réglages de l'organisation, lus une fois par requête (activation, puis environnement GoCardless).
  const reglages = new Map<string, Promise<{ settings: Record<string, unknown> | null; erreur: boolean }>>();
  const lireReglages = (org: string) => {
    if (!reglages.has(org)) {
      reglages.set(org, (async () => {
        const { data, error } = await admin.schema("core").from("organizations").select("settings").eq("id", org).maybeSingle();
        if (error) return { settings: null, erreur: true };
        return { settings: ((data as Json)?.settings ?? null) as Record<string, unknown> | null, erreur: false };
      })());
    }
    return reglages.get(org)!;
  };

  const depsLot = (org: string): DepsLot => ({
    appliquer: async (o, event, effet) =>
      await admin.rpc("gocardless_apply_event", { p_org_id: o, p_event: event, p_effet: effet }),
    classer: async (o, eventId, effet) =>
      await admin.rpc("gocardless_event_classer", { p_org_id: o, p_event_id: eventId, p_effet: effet }),
    evenementConsigne: async (o, eventId) => {
      const { data, error } = await admin.schema("majordhome").from("gocardless_events").select("id")
        .eq("org_id", o).eq("event_id", eventId).limit(1);
      return { data: Array.isArray(data) && data.length > 0, error };
    },
    echeanceDuPaiement: async (o, paymentId) =>
      await admin.from("majordhome_mensualisation_echeances").select("mensualisation_id")
        .eq("org_id", o).eq("gc_payment_id", paymentId).limit(1).maybeSingle(),
    rattacher: async (id, paires) => await admin.rpc("mensualisation_rattacher_paiements", { p_id: id, p_paires: paires }),
    trouverMensualisation: async (o, champ, valeur) =>
      await admin.from("majordhome_contract_mensualisations").select("id, etat")
        .eq("org_id", o).eq(champ, valeur).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    lireEcheances: async (o, id) =>
      await admin.from("majordhome_mensualisation_echeances").select("rang, date_prevue, montant_centimes, gc_payment_id")
        .eq("org_id", o).eq("mensualisation_id", id).order("rang", { ascending: true }),
    finaliser: (id, gc) => finaliser(admin, id, { gocardless: gc }),
    gocardless: async () => {
      const r = await lireReglages(org);
      return r.erreur ? null : await clientGocardlessOrg(admin, org, r.settings);
    },
    debut,
  });

  return {
    lireSecret: async (org) => {
      const { data, error } = await admin.rpc("org_secret_read", { p_org_id: org, p_key: "gocardless:webhook_secret" });
      if (error) return { secret: null, erreur: true };
      return { secret: typeof data === "string" && data ? data : null, erreur: false };
    },
    orgActive: async (org) => {
      const r = await lireReglages(org);
      return { active: (r.settings?.gocardless as Json)?.enabled === true, erreur: r.erreur };
    },
    traiterLot: (org, events) => traiterLot(depsLot(org), org, events),
  };
}

Deno.serve((req: Request) => traiterRequete(dependances(), req));
