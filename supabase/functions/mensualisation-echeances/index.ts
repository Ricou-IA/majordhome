// supabase/functions/mensualisation-echeances/index.ts
// ============================================================================
// mensualisation-echeances — prélèvement des échéances dues de la mensualisation (Stripe, PaymentIntent hors
// session) et alerte au bureau des échéances en retard. Appelée par pg_cron (`*/10 5-7 * * 1-5` UTC, migration
// 20261219_1) ; n'agit qu'un jour ouvré de Paris, à 7 h ou 8 h de Paris (passage.ts). verify_jwt = false :
// protégée par MDH_CRON_SECRET (`Authorization: Bearer <secret>`, comparaison en temps constant ; secret absent ⇒
// refus).
// Corps : `{}` ou `{ "force": true }` (ignore l'horaire, pour la recette à la main ; un jour non ouvré, il ne vaut que
// pour le mode essai).
// Réponse : 200 { ok: true, ouvert, prises, soumises, echouees, pannes, signalees, ecartees, arret } ; 500 si une RPC a échoué ;
// 401 sans le secret.
// Toute la logique est dans passage.ts ; ce fichier ne fait que brancher la base, Stripe et l'e-mail.
// Jamais journalisés : la clé restreinte, une adresse, un nom, un montant ; seulement des identifiants et des codes.
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_CRON_SECRET, RESEND_API_KEY.
// ============================================================================

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { getAdminClient } from "../_shared/auth.ts";
import { clientStripeOrg } from "../_shared/stripe.ts";
import {
  applyPlaceholders, brandingReplacements, escapeHtml, insertMailingLog, orgBranding, sendResendEmail, wrapWithSkeleton,
} from "../_shared/mail.ts";
import { chargerTexteEmail } from "../_shared/texteEmail.ts";
import { MENSUALISATION_INCIDENT_TEMPLATE_KEY } from "../_shared/mensualisationEmailTemplates.js";
import { type DepsPassage, type EcheanceASignaler, executerPassage, ligneAlerte, traiterRequete } from "./passage.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

const MDH_CRON_SECRET = Deno.env.get("MDH_CRON_SECRET") || "";

/** Réglages d'une organisation (core.organizations), lus une fois par passage ; null si la lecture échoue. */
function lecteurReglages(admin: SupabaseClient) {
  const cache = new Map<string, Promise<Record<string, unknown> | null>>();
  return (orgId: string) => {
    if (!cache.has(orgId)) {
      cache.set(orgId, (async () => {
        const { data, error } = await admin.schema("core").from("organizations").select("settings").eq("id", orgId).maybeSingle();
        if (error || !data) return null;
        const s = (data as Json).settings;
        return s && typeof s === "object" ? (s as Record<string, unknown>) : {};
      })());
    }
    return cache.get(orgId)!;
  };
}

/** Alerte au bureau : texte du registre (`mensualisation_incident`), à l'adresse de réponse de l'organisation. */
async function envoyerAlerteReelle(
  admin: SupabaseClient,
  orgId: string,
  settings: Record<string, unknown>,
  echeances: EcheanceASignaler[],
  idempotencyKey: string,
): Promise<boolean> {
  const cle = Deno.env.get("RESEND_API_KEY") || "";
  if (!cle) return false;
  const b = orgBranding(settings);
  const destinataire = b.replyTo || b.contactEmail;
  if (!b.fromEmail || !destinataire) return false;
  const lecture = await chargerTexteEmail(admin, orgId, MENSUALISATION_INCIDENT_TEMPLATE_KEY);
  if (lecture.erreur || !lecture.texte) return false;
  const tpl = lecture.texte;

  const nombre = String(echeances.length);
  const lignes = echeances.map((e) => escapeHtml(ligneAlerte(e))).join("<br>");
  const subject = applyPlaceholders(String(tpl.subject || ""), { ...brandingReplacements(b), "{{NOMBRE}}": nombre });
  const html = applyPlaceholders(
    wrapWithSkeleton(b, String(tpl.html_body || ""), { usage: "individuel" }),
    { ...brandingReplacements(b), "{{NOMBRE}}": nombre, "{{LIGNES}}": lignes },
  );
  const res = await sendResendEmail(cle, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [destinataire], subject, html, idempotencyKey,
  });
  const logErr = await insertMailingLog(admin, {
    client_id: null, org_id: orgId, campaign_name: MENSUALISATION_INCIDENT_TEMPLATE_KEY, subject, email_to: destinataire,
    status: res.ok ? "sent" : "failed", provider_id: res.id ?? null, error_message: res.ok ? null : `resend_${res.status}`,
  });
  if (logErr) console.error("[mensualisation-echeances] alerte : mailing_logs non écrit");
  if (!res.ok) console.error(`[mensualisation-echeances] alerte non envoyée org=${orgId} statut=${res.status}`);
  return res.ok;
}

function depsReelles(admin: SupabaseClient): DepsPassage {
  const reglages = lecteurReglages(admin);
  return {
    prendre: async (aujourdhui, retardMaxJours, exclureOrgs) => {
      const { data, error } = await admin.rpc("mensualisation_echeances_prendre", {
        p_aujourdhui: aujourdhui, p_retard_max_jours: retardMaxJours, p_exclure_orgs: exclureOrgs.length ? exclureOrgs : null,
      });
      return { data, error };
    },
    // Relue juste avant la création : toujours prévue, sans paiement, d'une mensualisation active ou en défaut.
    verifier: async (echeanceId) => {
      const { data: e, error } = await admin.from("majordhome_mensualisation_echeances")
        .select("etat, stripe_payment_intent_id, mensualisation_id").eq("id", echeanceId).maybeSingle();
      if (error || !e) return null;
      const { data: m, error: errM } = await admin.from("majordhome_contract_mensualisations")
        .select("etat").eq("id", (e as Json).mensualisation_id).maybeSingle();
      if (errM || !m) return null;
      return {
        prelevable: (e as Json).etat === "prevue" && (e as Json).stripe_payment_intent_id === null &&
          ["active", "en_defaut"].includes((m as Json).etat),
      };
    },
    journal: (code, details) => {
      const champs = Object.entries(details).map(([k, v]) => `${k}=${v}`).join(" ");
      console.error(`[mensualisation-echeances] ${code} ${champs}`);
    },
    noter: async (echeanceId, payload) => {
      const { data, error } = await admin.rpc("mensualisation_echeance_noter", { p_id: echeanceId, p_payload: payload });
      if (error || (data as Json)?.ok !== true) {
        console.error(
          `[mensualisation-echeances] noter échec echeance=${echeanceId} issue=${payload.issue} code=${
            error ? String((error as Json).code || "erreur_base") : String((data as Json)?.code ?? "reponse_invalide")
          }`,
        );
      }
      return { data, error };
    },
    aSignaler: async (aujourdhui, retardAlerte, retardBlocage) => {
      const { data, error } = await admin.rpc("mensualisation_echeances_a_signaler", {
        p_aujourdhui: aujourdhui, p_retard_alerte_jours: retardAlerte, p_retard_blocage_jours: retardBlocage,
      });
      return { data, error };
    },
    // clientStripeOrg ne regarde pas settings.stripe.enabled : vérifié ici, avant tout appel à Stripe.
    stripe: async (orgId) => {
      const settings = await reglages(orgId);
      if (!settings || (settings.stripe as Json)?.enabled !== true) return null;
      const c = await clientStripeOrg(admin, orgId, settings);
      return c ? { client: c.client, mode: c.mode } : null;
    },
    envoyerAlerte: async (orgId, echeances, idempotencyKey) => {
      const settings = await reglages(orgId);
      if (!settings) return false;
      return await envoyerAlerteReelle(admin, orgId, settings, echeances, idempotencyKey);
    },
  };
}

Deno.serve((req: Request) =>
  traiterRequete(req, {
    secret: MDH_CRON_SECRET,
    lancer: async (force) => {
      const bilan = await executerPassage(depsReelles(getAdminClient()), { force });
      console.log(
        `[mensualisation-echeances] ouvert=${bilan.ouvert} prises=${bilan.prises} soumises=${bilan.soumises} ` +
          `echouees=${bilan.echouees} pannes=${bilan.pannes} signalees=${bilan.signalees} ecartees=${bilan.ecartees} ` +
          `arret=${bilan.arret} erreur=${bilan.erreur}`,
      );
      return bilan;
    },
  })
);
