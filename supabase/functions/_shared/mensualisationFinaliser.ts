// supabase/functions/_shared/mensualisationFinaliser.ts
// ============================================================================
// finaliser(admin, mensualisationId) : le client a signé (ou non) son mandat SEPA sur la session Checkout Stripe
// (mode setup). Appelée par le retour de la page (edge `mensualisation`, action `retour`, et la lecture en
// `mise_en_place`) ET par le webhook Stripe (`checkout.session.completed` seulement ; aucun autre événement ne
// l'appelle : un SetupIntent encore en cours fait répondre 500 pour que Stripe rejoue cet événement) : l'un peut
// arriver avant l'autre, l'un ou l'autre peut être rejoué. Le webhook fait foi ; la page ne fait que rejouer.
// Passage à Stripe : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md
//
// IDEMPOTENTE, étape par étape, chacune relisant la base :
//   1. terminée ⇒ ok ; ni en attente de mandat, ni active, ni en défaut ⇒ erreur_interne.
//   2. en attente de mandat : session relue chez Stripe (non complète ⇒ mandat_incomplet, rien n'est écrit ;
//      métadonnée ou client Stripe d'une autre ligne ⇒ erreur_interne, rien n'est écrit) ; SetupIntent relu
//      (`processing` ⇒ noté, mandat_en_cours ; non abouti ⇒ mandat_incomplet) ; moyen de paiement SEPA exigé ;
//      mandat inactif ⇒ mandat_incomplet.
//   3. échéancier définitif : adhésion = jour de Paris de l'accord, première date = jour de Paris de l'activation +
//      délai réglé (calculerEcheancier, inchangé) ; mensualisation_activer (déjà active ⇒ rien de réécrit) ; relue.
//   4. confirmation non notée : e-mail (clé d'idempotence Resend `mens-confirmation-<id>` : deux appels
//      simultanés n'envoient qu'un e-mail) ; noté seulement si l'envoi a réussi.
// Résultat ok d'une ligne active ou en défaut : `confirmation_envoyee` (false ⇒ l'e-mail repartira au prochain appel).
// mandat_incomplet lu sur la session : `session_statut` (l'edge ne rouvre une adhésion que sur open ou expired).
// Codes rendus : mandat_incomplet, mandat_en_cours (mandat signé, validation SEPA en cours, rejouable),
// stripe_indisponible (Stripe injoignable, désactivé ou non configuré, rejouable), erreur_interne (le vrai motif est
// journalisé : des identifiants et des codes seulement, jamais une clé, une adresse, un nom ni une IP).
// ============================================================================

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { clientStripeOrg, type StripeClient } from "./stripe.ts";
import {
  calculerEcheancier, formatEcheancierTexte, jourDeParis, libelleNombrePrelevements, premiereDateEstimee, reglagesMensualisation,
} from "./mensualisation.js";
import { donneesContratDepuisContexte, type DonneesContratPdf, genererContratPdf, nomFichierContrat } from "./mensualisationContratPdf.ts";
import { corpsConfirmation, MENSUALISATION_CONFIRMATION_TEMPLATE_KEY } from "./mensualisationEmailTemplates.js";
import {
  applyPlaceholders, brandingReplacements, escapeHtml, insertMailingLog, orgBranding, sendResendEmail, wrapWithSkeleton,
} from "./mail.ts";
import { chargerTexteEmail } from "./texteEmail.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

export type CodeFinaliser = "mandat_incomplet" | "mandat_en_cours" | "stripe_indisponible" | "erreur_interne";
export type ResultatFinaliser = {
  ok: boolean;
  etat: string;
  code?: CodeFinaliser;
  /**
   * Ligne active ou en défaut (ok) : la confirmation au client est-elle partie (maintenant ou avant) ? false ⇒ elle
   * sera renvoyée au prochain appel ; le webhook répond 500 pour être rejoué.
   */
  confirmation_envoyee?: boolean;
  /**
   * Présent (false) seulement si la confirmation n'est pas partie parce que le client n'a aucune adresse (ni à l'accord
   * ni sur sa fiche) : rejouer n'y changerait rien, le webhook répond 200.
   */
  confirmation_possible?: false;
  /**
   * Refus qui ne changera jamais (ligne inconnue ou dans un état sans suite, session d'un autre mode, d'un autre
   * environnement, d'une autre mensualisation ou d'un autre client, moyen de paiement autre que SEPA) : présent (true)
   * seulement dans ces cas, à côté du code inchangé. Le webhook répond alors 200 au lieu de faire rejouer Stripe.
   */
  durable?: true;
  /** mandat_incomplet lu sur la session : son statut chez Stripe (open, expired, complete). */
  session_statut?: string;
};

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
  /** Contrat de mensualisation en PDF (base64) ; absent si sa génération a échoué : l'e-mail part sans. */
  pieceJointe?: { filename: string; content: string };
}

export interface DepsFinaliser {
  /** Client Stripe (tests) ; absent : construit depuis le coffre de l'organisation (clientStripeOrg). */
  stripe?: StripeClient | null;
  /** Envoi de la confirmation (tests) ; rend vrai si l'e-mail est parti. */
  envoyerConfirmation?: (e: EnvoiConfirmation) => Promise<boolean>;
  /** Génération du PDF du contrat (tests) ; absent : genererContratPdf. */
  genererContrat?: (d: DonneesContratPdf) => Promise<Uint8Array>;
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
  stripe_customer_id: string | null;
  stripe_session_id: string | null;
  stripe_setup_intent_id: string | null;
  confirmation_sent_at: string | null;
}

// Liste fermée : ni l'IP ni le navigateur de l'accord (absents de la vue de toute façon).
const COLONNES = "id, org_id, contract_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement, accord_at, " +
  "accord_email, stripe_customer_id, stripe_session_id, stripe_setup_intent_id, confirmation_sent_at";

const formatEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

/** {{ECHEANCIER}} de l'e-mail : une ligne par échéance (« 22 janvier : 17,75 € »), échappée, jointe par <br>. */
export function echeancierHtml(echeances: Array<{ date: string; montantCentimes: number }>): string {
  const texte = formatEcheancierTexte(echeances) as string;
  return texte ? texte.split("\n").map((l) => escapeHtml(l)).join("<br>") : "";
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

function enBase64(octets: Uint8Array): string {
  let s = "";
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Le contrat en pièce jointe, d'après un contexte relu APRÈS l'activation (celui d'avant dit encore « en attente »).
 * Ne lève pas : null (journalisé `confirmation_sans_contrat`) et l'e-mail part sans pièce jointe ; l'activation n'attend
 * jamais le PDF.
 */
async function contratEnPieceJointe(
  admin: SupabaseClient,
  contractId: string,
  generer: (d: DonneesContratPdf) => Promise<Uint8Array>,
  journal: (etape: string, motif?: unknown) => void,
): Promise<EnvoiConfirmation["pieceJointe"] | null> {
  try {
    const r = await rpcContexte(admin, contractId);
    const donnees = r.ctx ? donneesContratDepuisContexte(r.ctx) : null;
    if (!donnees) {
      journal("confirmation_sans_contrat", r.ctx ? "contrat_indisponible" : r.code);
      return null;
    }
    return { filename: nomFichierContrat(donnees.contrat.numero), content: enBase64(await generer(donnees)) };
  } catch (err) {
    journal("confirmation_sans_contrat", err instanceof Error ? err.name : "erreur");
    return null;
  }
}

/**
 * Corps HTML de l'e-mail de confirmation. La phrase « contrat joint » n'y figure que si le PDF est bel et bien en pièce
 * jointe (corpsConfirmation) : jamais d'annonce d'un contrat absent.
 */
export function htmlConfirmation(
  b: ReturnType<typeof orgBranding>,
  htmlBody: string,
  e: Pick<EnvoiConfirmation, "echeances" | "pieceJointe">,
  valeursHtml: Record<string, string>,
): string {
  return applyPlaceholders(
    wrapWithSkeleton(b, corpsConfirmation(htmlBody, Boolean(e.pieceJointe)), { usage: "individuel" }),
    { ...brandingReplacements(b), ...valeursHtml, "{{ECHEANCIER}}": echeancierHtml(e.echeances) },
  );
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
    "{{NOMBRE_PRELEVEMENTS}}": libelleNombrePrelevements(e.echeances.length),
  };
  const valeursHtml = Object.fromEntries(Object.entries(valeurs).map(([k, v]) => [k, escapeHtml(v)]));
  const subject = applyPlaceholders(String(tpl.subject || ""), { ...brandingReplacements(b), ...valeurs });
  const html = htmlConfirmation(b, String(tpl.html_body || ""), e, valeursHtml);
  const res = await sendResendEmail(cle, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [e.email], replyTo: b.replyTo || undefined, subject, html, idempotencyKey: e.idempotencyKey,
    attachments: e.pieceJointe ? [e.pieceJointe] : undefined,
  });
  const logErr = await insertMailingLog(e.admin, {
    client_id: e.clientId, org_id: e.orgId, campaign_name: MENSUALISATION_CONFIRMATION_TEMPLATE_KEY, subject, email_to: e.email,
    status: res.ok ? "sent" : "failed", provider_id: res.id ?? null, error_message: res.ok ? null : (res.message || `resend_${res.status}`),
  });
  // Le message d'erreur de la base peut citer la ligne refusée (adresse) : il n'est pas journalisé.
  if (logErr) console.error("[mensualisation] confirmation : mailing_logs non écrit");
  return res.ok;
}


// ── RPC (migration 20261219_1) : isolées ici, un ajustement de signature reste local ──

type RetourRpc = { ok: boolean; code: string | null };

/** Code journalisable d'une erreur de la base : jamais son message (il peut citer une valeur de la ligne). */
const codeErreur = (error: { code?: string } | null | undefined): string => String(error?.code || "erreur_base");

async function rpcContexte(admin: SupabaseClient, contractId: string): Promise<{ ctx: Json; code: string | null }> {
  const { data, error } = await admin.rpc("mensualisation_contexte", { p_contract_id: contractId });
  if (error || !data) return { ctx: null, code: error ? codeErreur(error) : "contexte_vide" };
  return { ctx: data, code: null };
}

async function rpcActiver(
  admin: SupabaseClient,
  id: string,
  p: { customerId: string; setupIntentId: string; paymentMethodId: string; mandateId: string; echeances: EcheanceEnregistree[] },
): Promise<RetourRpc> {
  const { data, error } = await admin.rpc("mensualisation_activer", {
    p_id: id,
    p_payload: {
      customer_id: p.customerId, setup_intent_id: p.setupIntentId, payment_method_id: p.paymentMethodId, mandate_id: p.mandateId,
      echeances: p.echeances.map((e) => ({ rang: e.rang, date: e.date, montant_centimes: e.montantCentimes })),
    },
  });
  if (error) return { ok: false, code: codeErreur(error) };
  return (data as Json)?.ok === true ? { ok: true, code: null } : { ok: false, code: String((data as Json)?.code ?? "reponse_invalide") };
}

async function rpcNoter(
  admin: SupabaseClient,
  id: string,
  patch: { confirmation_sent_at: string } | { stripe_setup_intent_id: string },
): Promise<RetourRpc> {
  const { data, error } = await admin.rpc("mensualisation_noter", { p_id: id, p_patch: patch });
  if (error) return { ok: false, code: codeErreur(error) };
  return (data as Json)?.ok === true ? { ok: true, code: null } : { ok: false, code: String((data as Json)?.code ?? "reponse_invalide") };
}

/**
 * @param admin client service_role
 * @param mensualisationId ligne de contract_mensualisations
 * @param deps injection pour les tests ; absent : Stripe depuis le coffre de l'organisation, e-mail réel
 */
export async function finaliser(
  admin: SupabaseClient,
  mensualisationId: string,
  deps: DepsFinaliser = {},
): Promise<ResultatFinaliser> {
  const maintenant = deps.maintenant ?? (() => new Date());
  const journal = (etape: string, motif?: unknown) =>
    console.error(`[mensualisation] finaliser ${mensualisationId} : ${etape}`, motif === undefined ? "" : String(motif));
  const echec = (etat: string, code: CodeFinaliser): ResultatFinaliser => ({ ok: false, etat, code });
  const echecDurable = (etat: string): ResultatFinaliser => ({ ok: false, etat, code: "erreur_interne", durable: true });

  // ── 1. État de la ligne ──
  const lu = await lireLigne(admin, mensualisationId);
  if (lu.erreur || !lu.ligne) {
    journal(lu.erreur ? "ligne illisible" : "ligne inconnue");
    return lu.erreur ? { ok: false, etat: "inconnue", code: "erreur_interne" } : echecDurable("inconnue");
  }
  let l = lu.ligne;
  if (l.etat === "terminee") return { ok: true, etat: l.etat };
  if (!["en_attente_mandat", "active", "en_defaut"].includes(l.etat)) {
    journal("état sans suite", l.etat);
    return echecDurable(l.etat);
  }

  // Lu à la demande, une fois.
  let ctx: Json = null;
  const contexte = async (): Promise<Json> => {
    if (ctx) return ctx;
    const r = await rpcContexte(admin, l.contract_id);
    if (!r.ctx) journal("contexte illisible", r.code);
    else ctx = r.ctx;
    return ctx;
  };

  // ── 2. Mandat signé sur la session ? ──
  if (l.etat === "en_attente_mandat") {
    if (!l.stripe_session_id) return echec(l.etat, "mandat_incomplet");
    const c = await contexte();
    if (!c) return echec(l.etat, "erreur_interne");
    // clientStripeOrg ne regarde pas l'interrupteur : Stripe coupé pour l'organisation ⇒ rien n'est activé.
    if ((c.settings as Json)?.stripe?.enabled !== true) {
      journal("Stripe désactivé pour l'organisation", l.org_id);
      return echec(l.etat, "stripe_indisponible");
    }
    let stripe: StripeClient | null = deps.stripe ?? null;
    if (!stripe && deps.stripe === undefined) stripe = (await clientStripeOrg(admin, l.org_id, c.settings))?.client ?? null;
    if (!stripe) {
      journal("client Stripe non configuré (organisation)", l.org_id);
      return echec(l.etat, "stripe_indisponible");
    }

    const session = await stripe.lireSession(l.stripe_session_id);
    if (!session.ok) {
      journal("lireSession", session.code);
      return echec(l.etat, "stripe_indisponible");
    }
    // Une session qui n'est pas d'enregistrement, ou d'un autre environnement que le mode de l'organisation : anomalie.
    if (session.data.mode !== "setup" || session.data.livemode !== ((c.settings as Json)?.stripe?.mode === "live")) {
      journal("session d'un autre mode ou d'un autre environnement", session.data.id);
      return echecDurable(l.etat);
    }
    if (session.data.status !== "complete" || !session.data.setupIntentId) {
      return { ok: false, etat: l.etat, code: "mandat_incomplet", session_statut: session.data.status };
    }
    if (session.data.mensualisationId !== l.id || !l.stripe_customer_id || session.data.customerId !== l.stripe_customer_id) {
      journal("session d'une autre mensualisation ou d'un autre client Stripe", session.data.id);
      return echecDurable(l.etat);
    }

    const si = await stripe.lireSetupIntent(session.data.setupIntentId);
    if (!si.ok) {
      journal("lireSetupIntent", si.code);
      return echec(l.etat, "stripe_indisponible");
    }
    if (si.data.status === "processing") {
      // Mandat signé, validation SEPA en cours : noté (la page montre « mise en place »), le webhook achèvera.
      const note = await rpcNoter(admin, l.id, { stripe_setup_intent_id: session.data.setupIntentId });
      if (!note.ok) {
        journal("mensualisation_noter (SetupIntent)", note.code);
        return echec(l.etat, "erreur_interne");
      }
      return echec(l.etat, "mandat_en_cours");
    }
    const paymentMethodId = si.data.paymentMethodId;
    const mandateId = si.data.mandateId;
    if (si.data.status !== "succeeded" || !paymentMethodId || !mandateId) return echec(l.etat, "mandat_incomplet");

    const moyen = await stripe.lireMoyenPaiement(paymentMethodId);
    if (!moyen.ok) {
      journal("lireMoyenPaiement", moyen.code);
      return echec(l.etat, "stripe_indisponible");
    }
    if (moyen.data.type !== "sepa_debit") {
      journal("moyen de paiement autre que le prélèvement SEPA", moyen.data.type);
      return echecDurable(l.etat);
    }
    const mandat = await stripe.lireMandat(mandateId);
    if (!mandat.ok) {
      journal("lireMandat", mandat.code);
      return echec(l.etat, "stripe_indisponible");
    }
    if (mandat.data.status === "inactive") return echec(l.etat, "mandat_incomplet");

    // ── 3. Échéancier définitif ──
    const adhesion = jourDeParis(new Date(l.accord_at)) as string;
    const reglages = reglagesMensualisation(c.settings, maintenant()) as { delaiPremierPrelevementJours: number };
    const possible = premiereDateEstimee(jourDeParis(maintenant()), reglages.delaiPremierPrelevementJours) as string;
    const calcul = calculerEcheancier({
      totalCentimes: l.montant_annuel_centimes, dateAdhesion: adhesion,
      premiereDatePossible: possible > adhesion ? possible : adhesion, jour: l.jour_prelevement, annee: l.annee,
    }) as { ok: true; echeances: EcheanceEnregistree[] } | { ok: false; code: string };
    if (!calcul.ok) {
      journal("calcul de l'échéancier", calcul.code);
      return echec(l.etat, "erreur_interne");
    }
    const active = await rpcActiver(admin, l.id, {
      customerId: l.stripe_customer_id, setupIntentId: session.data.setupIntentId, paymentMethodId, mandateId,
      echeances: calcul.echeances,
    });
    if (!active.ok) {
      journal("mensualisation_activer", active.code);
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

  // ── 4. Confirmation au client, une fois ──
  let confirmationEnvoyee = Boolean(l.confirmation_sent_at);
  let sansAdresse = false;
  if (!l.confirmation_sent_at) {
    const e = await lireEcheances(admin, l.id);
    const c = await contexte();
    if (!e || !echeancesCoherentes(l, e)) journal("échéances illisibles ou incohérentes");
    else if (c) {
      sansAdresse = !(l.accord_email || c.client?.email);
      let envoye = false;
      // Sans destinataire, aucun e-mail ne part : le PDF n'est pas généré pour rien.
      const pieceJointe = sansAdresse ? null : await contratEnPieceJointe(admin, l.contract_id, deps.genererContrat ?? genererContratPdf, journal);
      try {
        envoye = await (deps.envoyerConfirmation ?? envoyerConfirmationReelle)({
          admin, orgId: l.org_id, clientId: c.contrat?.client_id ?? null,
          email: l.accord_email || c.client?.email || null, prenom: String(c.client?.first_name ?? "").trim(),
          contractNumber: String(c.contrat?.contract_number ?? "").trim(), annee: l.annee,
          totalCentimes: l.montant_annuel_centimes, echeances: e, settings: (c.settings ?? {}) as Record<string, unknown>,
          idempotencyKey: cleConfirmation(l.id),
          ...(pieceJointe ? { pieceJointe } : {}),
        });
      } catch (err) {
        journal("confirmation", err instanceof Error ? err.name : "erreur");
      }
      if (envoye) {
        confirmationEnvoyee = true;
        const note = await rpcNoter(admin, l.id, { confirmation_sent_at: maintenant().toISOString() });
        // L'e-mail est parti : la mensualisation reste bonne pour le client ; on le signe au journal.
        if (!note.ok) journal("mensualisation_noter (confirmation)", note.code);
      } else {
        journal("confirmation non envoyée (rejouée au prochain appel)");
      }
    }
  }

  return confirmationEnvoyee || !sansAdresse
    ? { ok: true, etat: l.etat, confirmation_envoyee: confirmationEnvoyee }
    : { ok: true, etat: l.etat, confirmation_envoyee: false, confirmation_possible: false };
}
