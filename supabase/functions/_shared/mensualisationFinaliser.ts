// supabase/functions/_shared/mensualisationFinaliser.ts
// ============================================================================
// finaliser(admin, mensualisationId) : le client a signé (ou non) son mandat SEPA chez GoCardless.
// Appelée par le retour de la page (edge `mensualisation`, action `retour`) ET par le webhook
// (`billing_requests/fulfilled`) : l'un peut arriver avant l'autre, l'un ou l'autre peut être rejoué.
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md (§ 6)
//
// IDEMPOTENTE, étape par étape, chacune relisant la base :
//   1. en attente de mandat : demande relue chez GoCardless (non remplie ⇒ mandat_incomplet, rien n'est
//      écrit) ; mandat relu (première date possible) ; échéancier définitif calculé sur le jour de Paris de
//      l'accord ; mensualisation_activer (déjà active ⇒ rien de réécrit).
//   2. pas d'échéancier GoCardless noté : créé à partir des échéances ENREGISTRÉES (jamais d'un nouveau
//      calcul, jamais une date décalée : première échéance antérieure à la première date possible du mandat ⇒
//      refus `date_depassee`), clé d'idempotence `is-<id>` ; puis noté (ce qui efface tout incident). Un échec
//      laisse l'état rejouable. Refus définitif : incident noté (mensualisation_noter) et UNE alerte au bureau
//      (adresse de réponse de l'organisation, clé Resend `mens-incident-<id>`) ; l'alerte ne change jamais le résultat.
//   3. confirmation non notée : e-mail (clé d'idempotence Resend `mens-confirmation-<id>` : deux appels
//      simultanés n'envoient qu'un e-mail) ; noté seulement si l'envoi a réussi.
// Codes rendus : mandat_incomplet, gocardless_indisponible (panne passagère ou jeton refusé 401 / 403, rejouable),
// echeancier_refuse (refus définitif de GoCardless ou date dépassée : mandat signé, échéancier à reprendre par le
// bureau), erreur_interne (le vrai motif est journalisé, jamais un jeton, une adresse ni un nom ; un échéancier
// incohérent à l'activation note l'incident `echeancier_incoherent`).
// ============================================================================

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { creerGocardless } from "./gocardless.ts";
import { calculerEcheancier, formatEcheancierTexte, jourDeParis } from "./mensualisation.js";
import { MENSUALISATION_CONFIRMATION_TEMPLATE_KEY } from "./mensualisationEmailTemplates.js";
import {
  applyPlaceholders, brandingReplacements, escapeHtml, insertMailingLog, orgBranding, sendResendEmail, wrapWithSkeleton,
} from "./mail.ts";
import { chargerTexteEmail } from "./texteEmail.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

export type GcClient = ReturnType<typeof creerGocardless>;
export type ResultatFinaliser = { ok: boolean; etat: string; code?: string };

export interface EcheanceEnregistree {
  rang: number;
  date: string;
  montantCentimes: number;
}

/** Ce que l'e-mail de confirmation reçoit : tout est relu en base. */
export interface EnvoiConfirmation {
  admin: SupabaseClient;
  orgId: string;
  clientId: string | null;
  email: string | null;
  prenom: string;
  contractNumber: string;
  annee: number;
  totalCentimes: number;
  echeances: EcheanceEnregistree[];
  settings: Record<string, unknown>;
  /** Clé d'idempotence Resend (`mens-confirmation-<id>`) : deux finaliser simultanés n'envoient qu'un e-mail. */
  idempotencyKey: string;
}

/** Alerte au bureau : mandat signé mais prélèvements non programmés. Aucune donnée bancaire. */
export interface AlerteIncident {
  admin: SupabaseClient;
  orgId: string;
  settings: Record<string, unknown>;
  contractNumber: string;
  nomClient: string;
  annee: number;
  code: string;
  /** Clé d'idempotence Resend (`mens-incident-<id>`). */
  idempotencyKey: string;
}

export interface DepsFinaliser {
  /** Client GoCardless (tests) ; absent : construit depuis le coffre de l'organisation. */
  gocardless?: GcClient | null;
  /** Envoi de la confirmation (tests) ; rend vrai si l'e-mail est parti. */
  envoyerConfirmation?: (e: EnvoiConfirmation) => Promise<boolean>;
  /** Envoi de l'alerte au bureau (tests) ; rend vrai si l'e-mail est parti. */
  envoyerAlerte?: (a: AlerteIncident) => Promise<boolean>;
  maintenant?: () => Date;
}

interface Ligne {
  id: string;
  org_id: string;
  contract_id: string;
  annee: number;
  etat: string;
  montant_annuel_centimes: number;
  nb_echeances: number;
  jour_prelevement: number;
  accord_at: string;
  accord_email: string | null;
  gc_billing_request_id: string | null;
  gc_mandate_id: string | null;
  gc_instalment_schedule_id: string | null;
  confirmation_sent_at: string | null;
}

// Liste fermée : ni l'IP ni le navigateur de l'accord (absents de la vue de toute façon).
const COLONNES = "id, org_id, contract_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement, accord_at, " +
  "accord_email, gc_billing_request_id, gc_mandate_id, gc_instalment_schedule_id, confirmation_sent_at";

const formatEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

/** {{ECHEANCIER}} de l'e-mail : une ligne par échéance (« 22 janvier : 17,75 € »), échappée, jointe par <br>. */
export function echeancierHtml(echeances: Array<{ date: string; montantCentimes: number }>): string {
  const texte = formatEcheancierTexte(echeances) as string;
  return texte ? texte.split("\n").map((l) => escapeHtml(l)).join("<br>") : "";
}

/**
 * Client GoCardless de l'organisation : environnement lu dans settings.gocardless.environment (sandbox | live, rien
 * d'autre), jeton d'accès lu au coffre (`gocardless:access_token`). null si l'un manque.
 */
export async function clientGocardlessOrg(
  admin: SupabaseClient,
  orgId: string,
  settings: Record<string, unknown> | null | undefined,
): Promise<GcClient | null> {
  const env = (settings?.gocardless as Json)?.environment;
  if (env !== "sandbox" && env !== "live") return null;
  const { data, error } = await admin.rpc("org_secret_read", { p_org_id: orgId, p_key: "gocardless:access_token" });
  if (error || typeof data !== "string" || !data) return null;
  return creerGocardless({ accessToken: data, environment: env });
}

async function lireLigne(admin: SupabaseClient, id: string): Promise<{ ligne: Ligne | null; erreur: boolean }> {
  const { data, error } = await admin.from("majordhome_contract_mensualisations").select(COLONNES).eq("id", id).maybeSingle();
  if (error) return { ligne: null, erreur: true };
  return { ligne: (data as Ligne | null) ?? null, erreur: false };
}

async function lireEcheances(admin: SupabaseClient, id: string): Promise<EcheanceEnregistree[] | null> {
  const { data, error } = await admin.from("majordhome_mensualisation_echeances")
    .select("rang, date_prevue, montant_centimes").eq("mensualisation_id", id).order("rang", { ascending: true });
  if (error || !Array.isArray(data)) return null;
  return data.map((e: Json) => ({ rang: Number(e.rang), date: String(e.date_prevue), montantCentimes: Number(e.montant_centimes) }));
}

/** Échéances enregistrées cohérentes avec la ligne : N rangs, somme = montant annuel. */
function echeancesCoherentes(l: Ligne, e: EcheanceEnregistree[]): boolean {
  return e.length === l.nb_echeances && e.length > 0 &&
    e.every((x) => Number.isInteger(x.montantCentimes) && x.montantCentimes > 0) &&
    e.reduce((s, x) => s + x.montantCentimes, 0) === l.montant_annuel_centimes;
}

/** Clé d'idempotence de l'e-mail de confirmation d'une mensualisation. */
export function cleConfirmation(mensualisationId: string): string {
  return `mens-confirmation-${mensualisationId}`;
}

/**
 * Refus DÉFINITIF de GoCardless à la création de l'échéancier (validation, 4xx), à distinguer d'une panne
 * passagère (réseau, délai, 5xx, 408 / 429, conflit d'idempotence) qu'un nouvel appel peut résoudre.
 */
export function refusDefinitif(r: { status: number; code: string }): boolean {
  if (r.code === "echeancier_invalide" || r.code === "metadata_invalide") return true;
  // 401 / 403 : jeton GoCardless refusé ou droits insuffisants — un réglage à corriger, pas un refus de l'échéancier.
  return r.status >= 400 && r.status < 500 && ![401, 403, 408, 409, 429].includes(r.status);
}

/** Clé d'idempotence de l'alerte d'incident d'une mensualisation. */
export function cleIncident(mensualisationId: string): string {
  return `mens-incident-${mensualisationId}`;
}

/** Objet et corps (texte court, valeurs échappées) de l'alerte au bureau. Aucune donnée bancaire. */
export function contenuAlerteIncident(a: { contractNumber: string; nomClient: string; annee: number; code: string }): {
  subject: string;
  html: string;
} {
  const lignes = [
    "Un client a signé son mandat de prélèvement, mais l'échéancier n'a pas pu être créé chez GoCardless : aucun prélèvement n'est programmé.",
    `Contrat : ${a.contractNumber || "(sans numéro)"}`,
    `Client : ${a.nomClient || "(sans nom)"}`,
    `Année : ${a.annee}`,
    `Code : ${a.code}`,
    "À reprendre depuis la fiche du contrat ou le tableau de bord GoCardless.",
  ];
  return {
    subject: "Mensualisation : prélèvements non programmés",
    html: lignes.map((l) => `<p>${escapeHtml(l)}</p>`).join(""),
  };
}

/** Alerte au bureau, à l'adresse de réponse de l'organisation (celle de l'e-mail de confirmation). Ne lève pas. */
async function envoyerAlerteReelle(a: AlerteIncident): Promise<boolean> {
  const cle = Deno.env.get("RESEND_API_KEY") || "";
  if (!cle) return false;
  const b = orgBranding(a.settings);
  const destinataire = b.replyTo || b.contactEmail;
  if (!b.fromEmail || !destinataire) return false;
  const { subject, html } = contenuAlerteIncident(a);
  const res = await sendResendEmail(cle, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [destinataire], subject, html, idempotencyKey: a.idempotencyKey,
  });
  return res.ok;
}

/** E-mail de confirmation, texte du registre (`mensualisation_confirmation`). Ne lève pas. */
async function envoyerConfirmationReelle(e: EnvoiConfirmation): Promise<boolean> {
  const cle = Deno.env.get("RESEND_API_KEY") || "";
  if (!cle || !e.email) return false;
  const lecture = await chargerTexteEmail(e.admin, e.orgId, MENSUALISATION_CONFIRMATION_TEMPLATE_KEY);
  if (lecture.erreur || !lecture.texte) return false;
  const tpl = lecture.texte;
  const b = orgBranding(e.settings);
  if (!b.fromEmail) return false;

  const valeurs: Record<string, string> = {
    "{{PRENOM}}": e.prenom,
    "{{MONTANT_ANNUEL}}": formatEuros.format(e.totalCentimes / 100),
    "{{CONTRAT}}": e.contractNumber,
    "{{ANNEE}}": String(e.annee),
  };
  const valeursHtml = Object.fromEntries(Object.entries(valeurs).map(([k, v]) => [k, escapeHtml(v)]));
  const subject = applyPlaceholders(String(tpl.subject || ""), { ...brandingReplacements(b), ...valeurs });
  const html = applyPlaceholders(
    wrapWithSkeleton(b, String(tpl.html_body || ""), { usage: "individuel" }),
    { ...brandingReplacements(b), ...valeursHtml, "{{ECHEANCIER}}": echeancierHtml(e.echeances) },
  );
  const res = await sendResendEmail(cle, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [e.email], replyTo: b.replyTo || undefined, subject, html, idempotencyKey: e.idempotencyKey,
  });
  const logErr = await insertMailingLog(e.admin, {
    client_id: e.clientId, org_id: e.orgId, campaign_name: MENSUALISATION_CONFIRMATION_TEMPLATE_KEY, subject, email_to: e.email,
    status: res.ok ? "sent" : "failed", provider_id: res.id ?? null, error_message: res.ok ? null : (res.message || `resend_${res.status}`),
  });
  // Le message d'erreur de la base peut citer la ligne refusée (adresse) : il n'est pas journalisé.
  if (logErr) console.error("[mensualisation] confirmation : mailing_logs non écrit");
  return res.ok;
}

/**
 * @param admin client service_role
 * @param mensualisationId ligne de contract_mensualisations
 * @param deps injection pour les tests ; absent : GoCardless depuis le coffre, e-mail réel
 */
export async function finaliser(
  admin: SupabaseClient,
  mensualisationId: string,
  deps: DepsFinaliser = {},
): Promise<ResultatFinaliser> {
  const maintenant = deps.maintenant ?? (() => new Date());
  const journal = (etape: string, motif?: unknown) =>
    console.error(`[mensualisation] finaliser ${mensualisationId} : ${etape}`, motif === undefined ? "" : String(motif));
  const echec = (
    etat: string,
    code: "mandat_incomplet" | "gocardless_indisponible" | "echeancier_refuse" | "erreur_interne",
  ): ResultatFinaliser =>
    ({ ok: false, etat, code });

  /**
   * Incident durable (mensualisation_noter) ; `alerter` : une alerte au bureau si elle n'est pas déjà partie, notée
   * seulement si l'envoi a réussi. Rien ici ne change le résultat de finaliser : tout échec est journalisé.
   */
  const incident = async (code: string, alerter: boolean): Promise<void> => {
    try {
      const { data, error } = await admin.rpc("mensualisation_noter", { p_id: mensualisationId, p_patch: { incident_code: code } });
      if (error || (data as Json)?.ok !== true) {
        journal("mensualisation_noter (incident)", error ? error.message : (data as Json)?.code);
        return;
      }
      if (!alerter || (data as Json)?.incident_notifie === true) return;
      const c = await contexte();
      if (!c) return;
      const nomClient = [c.client?.first_name, c.client?.last_name].map((x: unknown) => String(x ?? "").trim()).filter(Boolean).join(" ");
      const envoye = await (deps.envoyerAlerte ?? envoyerAlerteReelle)({
        admin, orgId: l.org_id, settings: (c.settings ?? {}) as Record<string, unknown>,
        contractNumber: String(c.contrat?.contract_number ?? "").trim(), nomClient, annee: l.annee, code,
        idempotencyKey: cleIncident(mensualisationId),
      });
      if (!envoye) {
        journal("alerte d'incident non envoyée (rejouée au prochain appel)");
        return;
      }
      const note = await admin.rpc("mensualisation_noter", { p_id: mensualisationId, p_patch: { incident_notifie: true } });
      if (note.error || (note.data as Json)?.ok !== true) {
        journal("mensualisation_noter (alerte)", note.error ? note.error.message : (note.data as Json)?.code);
      }
    } catch (err) {
      journal("incident", err instanceof Error ? err.name : "erreur");
    }
  };

  const lu = await lireLigne(admin, mensualisationId);
  if (lu.erreur || !lu.ligne) {
    journal(lu.erreur ? "ligne illisible" : "ligne inconnue");
    return { ok: false, etat: "inconnue", code: "erreur_interne" };
  }
  let l = lu.ligne;
  /** Première date de prélèvement possible du mandat, relue chez GoCardless (étape 1, ou avant de créer l'échéancier). */
  let premiereDatePossible: string | null = null;
  if (l.etat === "terminee") return { ok: true, etat: l.etat };
  if (!["en_attente_mandat", "active", "en_defaut"].includes(l.etat)) {
    journal("état sans suite", l.etat);
    return { ok: false, etat: l.etat, code: "erreur_interne" };
  }

  // Lus à la demande, une fois.
  let ctx: Json = null;
  const contexte = async (): Promise<Json> => {
    if (ctx) return ctx;
    const { data, error } = await admin.rpc("mensualisation_contexte", { p_contract_id: l.contract_id });
    if (error || !data) journal("contexte illisible", error?.message);
    else ctx = data;
    return ctx;
  };
  let gc: GcClient | null = deps.gocardless ?? null;
  const client = async (): Promise<GcClient | null> => {
    if (gc) return gc;
    const c = await contexte();
    gc = c ? await clientGocardlessOrg(admin, l.org_id, c.settings) : null;
    if (!gc) journal("client GoCardless non configuré (environnement ou jeton absent)");
    return gc;
  };

  // ── 1. Mandat signé ? Échéancier définitif ──
  if (l.etat === "en_attente_mandat") {
    if (!l.gc_billing_request_id) return echec(l.etat, "mandat_incomplet");
    const g = await client();
    if (!g) return echec(l.etat, "gocardless_indisponible");
    const demande = await g.lireDemande(l.gc_billing_request_id);
    if (!demande.ok) {
      journal("lireDemande", demande.code);
      return echec(l.etat, "gocardless_indisponible");
    }
    if (demande.data.status !== "fulfilled" || !demande.data.mandateId) return echec(l.etat, "mandat_incomplet");
    if (!demande.data.customerId) {
      journal("demande remplie sans client");
      return echec(l.etat, "gocardless_indisponible");
    }
    const mandat = await g.lireMandat(demande.data.mandateId);
    if (!mandat.ok) {
      journal("lireMandat", mandat.code);
      return echec(l.etat, "gocardless_indisponible");
    }
    // Mandat pas encore prélevable (GoCardless ne donne pas de date) : le client ou la banque n'a pas fini.
    if (!mandat.data.next_possible_charge_date) return echec(l.etat, "mandat_incomplet");
    const adhesion = jourDeParis(new Date(l.accord_at)) as string;
    const possible = mandat.data.next_possible_charge_date;
    premiereDatePossible = possible;
    const calcul = calculerEcheancier({
      totalCentimes: l.montant_annuel_centimes, dateAdhesion: adhesion,
      premiereDatePossible: possible > adhesion ? possible : adhesion, jour: l.jour_prelevement, annee: l.annee,
    }) as { ok: true; echeances: EcheanceEnregistree[] } | { ok: false; code: string };
    if (!calcul.ok) {
      journal("calcul de l'échéancier", calcul.code);
      return echec(l.etat, "erreur_interne");
    }
    const { data, error } = await admin.rpc("mensualisation_activer", {
      p_id: l.id,
      p_payload: {
        mandate_id: demande.data.mandateId, customer_id: demande.data.customerId,
        echeances: calcul.echeances.map((e) => ({ rang: e.rang, date: e.date, montant_centimes: e.montantCentimes })),
      },
    });
    if (error || (data as Json)?.ok !== true) {
      journal("mensualisation_activer", error ? error.message : (data as Json)?.code);
      // Échéancier refusé par la base (dates hors de l'année…) : le mandat est signé, le bureau doit le savoir.
      if (!error && (data as Json)?.code === "echeancier_incoherent") await incident("echeancier_incoherent", false);
      return echec(l.etat, "erreur_interne");
    }
    // Relue : un appel concurrent a pu activer avant nous ; on suit ce que la base a retenu.
    const relu = await lireLigne(admin, l.id);
    if (relu.erreur || !relu.ligne) {
      journal("ligne illisible après activation");
      return echec("active", "erreur_interne");
    }
    l = relu.ligne;
    if (l.etat === "terminee") return { ok: true, etat: l.etat };
    if (!["active", "en_defaut"].includes(l.etat)) {
      journal("état inattendu après activation", l.etat);
      return echec(l.etat, "erreur_interne");
    }
  }

  if (!l.gc_mandate_id) {
    journal("active sans mandat");
    return echec(l.etat, "erreur_interne");
  }

  let echeances: EcheanceEnregistree[] | null = null;
  const echeancesLues = async (): Promise<EcheanceEnregistree[] | null> => {
    if (echeances) return echeances;
    const e = await lireEcheances(admin, l.id);
    if (!e || !echeancesCoherentes(l, e)) journal("échéances illisibles ou incohérentes");
    else echeances = e;
    return echeances;
  };

  // ── 2. Échéancier chez GoCardless, depuis les échéances ENREGISTRÉES ──
  if (!l.gc_instalment_schedule_id) {
    const e = await echeancesLues();
    const c = await contexte();
    if (!e || !c) return echec(l.etat, "erreur_interne");
    const g = await client();
    if (!g) return echec(l.etat, "gocardless_indisponible");
    // Rejeu (mandat non relu à l'étape 1) : la première date possible a pu avancer. Jamais de date décalée : une
    // première échéance déjà dépassée est un refus, à reprendre par le bureau.
    if (premiereDatePossible === null) {
      const mandat = await g.lireMandat(l.gc_mandate_id);
      if (!mandat.ok) {
        journal("lireMandat (rejeu)", mandat.code);
        return echec(l.etat, "gocardless_indisponible");
      }
      premiereDatePossible = mandat.data.next_possible_charge_date ?? null;
    }
    if (premiereDatePossible && e[0].date < premiereDatePossible) {
      console.error(`[mensualisation] première échéance dépassée : mensualisation ${l.id}, ${e[0].date} < ${premiereDatePossible}`);
      await incident("date_depassee", true);
      return echec(l.etat, "echeancier_refuse");
    }
    const numero = String(c.contrat?.contract_number ?? "").trim();
    const cree = await g.creerEcheancier({
      mandateId: l.gc_mandate_id,
      name: `Entretien ${l.annee} ${numero}`.trim(),
      totalCentimes: l.montant_annuel_centimes,
      echeances: e.map((x) => ({ date: x.date, montantCentimes: x.montantCentimes })),
      metadata: { mensualisation_id: l.id, contract_id: l.contract_id, org_id: l.org_id },
      idempotencyKey: `is-${l.id}`,
    });
    if (!cree.ok) {
      // Seuls l'identifiant de la mensualisation, le statut HTTP et le code GoCardless sont journalisés.
      if (refusDefinitif(cree)) {
        console.error(`[mensualisation] échéancier refusé par GoCardless : mensualisation ${l.id}, HTTP ${cree.status}, ${cree.code}`);
        await incident("echeancier_refuse", true);
        return echec(l.etat, "echeancier_refuse");
      }
      if (cree.status === 401 || cree.status === 403) {
        console.error(`[mensualisation] jeton GoCardless refusé (HTTP ${cree.status}) : mensualisation ${l.id}, échéancier non créé, rejouable`);
      }
      journal("creerEcheancier", cree.code);
      return echec(l.etat, "gocardless_indisponible");
    }
    const { data, error } = await admin.rpc("mensualisation_noter", {
      p_id: l.id, p_patch: { gc_instalment_schedule_id: cree.data.id },
    });
    if (error || (data as Json)?.ok !== true) {
      journal("mensualisation_noter (échéancier)", error ? error.message : (data as Json)?.code);
      return echec(l.etat, "erreur_interne");
    }
  }

  // ── 3. Confirmation au client, une fois ──
  if (!l.confirmation_sent_at) {
    const e = await echeancesLues();
    const c = await contexte();
    if (e && c) {
      let envoye = false;
      try {
        envoye = await (deps.envoyerConfirmation ?? envoyerConfirmationReelle)({
          admin, orgId: l.org_id, clientId: c.contrat?.client_id ?? null,
          email: l.accord_email || c.client?.email || null, prenom: String(c.client?.first_name ?? "").trim(),
          contractNumber: String(c.contrat?.contract_number ?? "").trim(), annee: l.annee,
          totalCentimes: l.montant_annuel_centimes, echeances: e, settings: (c.settings ?? {}) as Record<string, unknown>,
          idempotencyKey: cleConfirmation(l.id),
        });
      } catch (err) {
        journal("confirmation", err instanceof Error ? err.name : "erreur");
      }
      if (envoye) {
        const { data, error } = await admin.rpc("mensualisation_noter", {
          p_id: l.id, p_patch: { confirmation_sent_at: maintenant().toISOString() },
        });
        // L'e-mail est parti : la mensualisation reste bonne pour le client ; on le signe au journal.
        if (error || (data as Json)?.ok !== true) journal("mensualisation_noter (confirmation)", error ? error.message : (data as Json)?.code);
      } else {
        journal("confirmation non envoyée (rejouée au prochain appel)");
      }
    }
  }

  return { ok: true, etat: l.etat };
}
