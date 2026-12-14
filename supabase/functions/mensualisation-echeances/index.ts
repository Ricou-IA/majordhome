// supabase/functions/mensualisation-echeances/index.ts
// ============================================================================
// mensualisation-echeances — prélèvement des échéances dues de la mensualisation (Stripe, PaymentIntent hors
// session) et récapitulatif hebdomadaire des incidents au bureau. Deux appels de pg_cron, même secret :
//   - le passage (`*/10 5-7 * * 1-5` UTC, migration 20261219_1) : n'agit qu'un jour ouvré de Paris, à 7 h ou 8 h de Paris
//     (passage.ts) ; il ne rédige plus aucun e-mail ;
//   - le récapitulatif (`0 5,6 * * 1` UTC, migration 20261223_2, corps `{"action":"recap"}`) : n'envoie qu'à 7 h de Paris
//     (recap.ts).
// verify_jwt = false : protégée par MDH_CRON_SECRET (`Authorization: Bearer <secret>`, comparaison en temps constant ;
// secret absent ⇒ refus).
// Corps : `{}` ou `{ "force": true }` (ignore l'horaire, pour la recette à la main ; un jour non ouvré, il ne vaut que
// pour le mode essai) ; `{ "action": "recap" }` ou `{ "action": "recap", "force": true }` (ignore l'heure ; clé d'idempotence
// distincte, pour qu'un essai puisse repartir) ; toute autre action ⇒ 400.
// Réponse du passage : 200 { ok: true, ouvert, prises, soumises, echouees, pannes, signalees, ecartees, arret } ; 500 si une RPC a échoué.
// Réponse du récapitulatif : 200 { ok: true, ouvert, organisations, envoyes, sans_incident, sans_destinataire, erreurs } ; 500 sinon.
// 401 sans le secret.
// Toute la logique est dans passage.ts et recap.ts ; ce fichier ne fait que brancher la base, Stripe et l'e-mail.
// Jamais journalisés : la clé restreinte, une adresse, un nom, un montant ; seulement des identifiants et des codes.
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_CRON_SECRET, RESEND_API_KEY.
// ============================================================================

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { getAdminClient } from "../_shared/auth.ts";
import { clientStripeOrg } from "../_shared/stripe.ts";
import {
  applyPlaceholders, brandingReplacements, insertMailingLog, orgBranding, sendResendEmail, wrapWithSkeleton,
} from "../_shared/mail.ts";
import { chargerTexteEmail } from "../_shared/texteEmail.ts";
import { MENSUALISATION_INCIDENT_TEMPLATE_KEY } from "../_shared/mensualisationEmailTemplates.js";
import { type DepsPassage, executerPassage, traiterRequete } from "./passage.ts";
import {
  corpsAvecAVerifier, type DepsRecap, identifiantsOrganisations, type MailRecap, recapHebdo, type Rep, valeursRecap,
} from "./recap.ts";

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

/**
 * Récapitulatif hebdomadaire : texte du registre (`mensualisation_incident`), à l'adresse de réponse de l'organisation
 * (à défaut son adresse de contact). Un texte enregistré avec les anciens repères {{NOMBRE}} et {{LIGNES}} est rempli
 * aussi (valeursRecap) : aucun repère brut ne part.
 */
async function envoyerRecapReel(
  admin: SupabaseClient,
  orgId: string,
  settings: Record<string, unknown>,
  mail: MailRecap,
  idempotencyKey: string,
): Promise<boolean | "sans_destinataire"> {
  const b = orgBranding(settings);
  const destinataire = b.replyTo || b.contactEmail;
  // Aucune adresse à prévenir : recapHebdo le journalise (recap_sans_destinataire) et le compte au bilan.
  if (!destinataire) return "sans_destinataire";
  const cle = Deno.env.get("RESEND_API_KEY") || "";
  if (!cle) {
    console.error(`[mensualisation-echeances] recap_non_configure org=${orgId} cause=resend_api_key`);
    return false;
  }
  if (!b.fromEmail) {
    console.error(`[mensualisation-echeances] recap_non_configure org=${orgId} cause=expediteur`);
    return false;
  }
  const lecture = await chargerTexteEmail(admin, orgId, MENSUALISATION_INCIDENT_TEMPLATE_KEY);
  if (lecture.erreur || !lecture.texte) {
    console.error(`[mensualisation-echeances] recap_non_configure org=${orgId} cause=gabarit`);
    return false;
  }
  const tpl = lecture.texte;

  const valeurs = { ...brandingReplacements(b), ...valeursRecap(mail) };
  // L'objet est du texte brut : les valeurs HTML (sections, lignes) n'y ont pas leur place.
  const subject = applyPlaceholders(String(tpl.subject || ""), {
    ...brandingReplacements(b), "{{OBJET}}": mail.objet, "{{NOMBRE}}": String(mail.nombre), "{{A_VERIFIER}}": "", "{{NOUVEAUX}}": "",
    "{{OUVERTS}}": "", "{{LIGNES}}": "",
  });
  // Un texte enregistré avant la section « À vérifier » la reçoit quand même (corpsAvecAVerifier).
  const html = applyPlaceholders(
    wrapWithSkeleton(b, corpsAvecAVerifier(String(tpl.html_body || "")), { usage: "individuel" }), valeurs,
  );
  const res = await sendResendEmail(cle, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [destinataire], subject, html, idempotencyKey,
  });
  // Un envoi rejoué (même clé d'idempotence) rend le même identifiant Resend : s'il est déjà au journal, pas de seconde ligne « sent ».
  if (res.ok && res.id) {
    const { data: deja } = await admin.from("majordhome_mailing_logs").select("id").eq("provider_id", res.id).limit(1);
    if (Array.isArray(deja) && deja.length > 0) return true;
  }
  const logErr = await insertMailingLog(admin, {
    client_id: null, org_id: orgId, campaign_name: MENSUALISATION_INCIDENT_TEMPLATE_KEY, subject, email_to: destinataire,
    status: res.ok ? "sent" : "failed", provider_id: res.id ?? null, error_message: res.ok ? null : `resend_${res.status}`,
  });
  if (logErr) console.error("[mensualisation-echeances] recap : mailing_logs non écrit");
  if (!res.ok) console.error(`[mensualisation-echeances] recap non envoyé org=${orgId} statut=${res.status}`);
  return res.ok;
}

/**
 * Organisations à parcourir pour le récapitulatif : celles qui ont au moins une mensualisation, interrupteur Stripe coupé
 * ou non (des prélèvements déjà partis peuvent encore être refusés, contestés ou rester sans nouvelle). Sans incident,
 * `mensualisation_incidents` rend [] : aucun e-mail.
 */
async function organisationsAvecMensualisations(admin: SupabaseClient): Promise<Rep<string[]>> {
  const { data, error } = await admin.rpc("mensualisation_organisations");
  const ids = identifiantsOrganisations(data);
  return ids && !error ? { data: ids, error: null } : { data: null, error: error ?? true };
}

function depsRecapReelles(admin: SupabaseClient): DepsRecap {
  const reglages = lecteurReglages(admin);
  return {
    organisations: () => organisationsAvecMensualisations(admin),
    incidents: async (orgId) => {
      const { data, error } = await admin.rpc("mensualisation_incidents", { p_org_id: orgId });
      return { data: Array.isArray(data) ? data : null, error: error ?? (Array.isArray(data) ? null : true) };
    },
    envoyer: async (orgId, mail, idempotencyKey) => {
      const settings = await reglages(orgId);
      if (!settings) return false;
      return await envoyerRecapReel(admin, orgId, settings, mail, idempotencyKey);
    },
    journal: (code, details) => {
      const champs = Object.entries(details).map(([k, v]) => `${k}=${v}`).join(" ");
      console.error(`[mensualisation-echeances] ${code} ${champs}`);
    },
  };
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
    // Relue juste avant la création : toujours prévue, sans paiement, d'une mensualisation active ou en défaut, d'un
    // contrat toujours actif (I6 : un contrat clos entre la prise et la création n'est pas prélevé).
    verifier: async (echeanceId) => {
      const { data: e, error } = await admin.from("majordhome_mensualisation_echeances")
        .select("etat, stripe_payment_intent_id, mensualisation_id").eq("id", echeanceId).maybeSingle();
      if (error || !e) return null;
      const { data: m, error: errM } = await admin.from("majordhome_contract_mensualisations")
        .select("etat, contract_id").eq("id", (e as Json).mensualisation_id).maybeSingle();
      if (errM || !m) return null;
      const { data: c, error: errC } = await admin.from("majordhome_contracts")
        .select("status").eq("id", (m as Json).contract_id).maybeSingle();
      if (errC || !c) return null;
      return {
        prelevable: (e as Json).etat === "prevue" && (e as Json).stripe_payment_intent_id === null &&
          ["active", "en_defaut"].includes((m as Json).etat) && (c as Json).status === "active",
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
    paiementAVerifier: async (echeanceId, ref) => {
      const { data, error } = await admin.rpc("mensualisation_echeance_paiement_a_verifier", { p_echeance_id: echeanceId, p_ref: ref });
      return { data, error };
    },
    // clientStripeOrg ne regarde pas settings.stripe.enabled : vérifié ici, avant tout appel à Stripe.
    stripe: async (orgId) => {
      const settings = await reglages(orgId);
      if (!settings || (settings.stripe as Json)?.enabled !== true) return null;
      const c = await clientStripeOrg(admin, orgId, settings);
      return c ? { client: c.client, mode: c.mode } : null;
    },
  };
}

Deno.serve((req: Request) =>
  traiterRequete(req, {
    secret: MDH_CRON_SECRET,
    recap: async (force) => {
      const bilan = await recapHebdo(depsRecapReelles(getAdminClient()), { force });
      console.log(
        `[mensualisation-echeances] recap ouvert=${bilan.ouvert} organisations=${bilan.organisations} envoyes=${bilan.envoyes} ` +
          `sans_incident=${bilan.sans_incident} sans_destinataire=${bilan.sans_destinataire} erreurs=${bilan.erreurs}`,
      );
      return bilan;
    },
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
