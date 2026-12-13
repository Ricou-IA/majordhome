// supabase/functions/mensualisation/accepter.ts
// Action `accept` : le client donne son nom et son accord sur l'offre qu'il a vue ; l'edge enregistre l'accord
// et l'envoie sur la session Checkout Stripe (mode setup) où il signe son mandat SEPA.
//
// Rien du montant ni de l'échéancier ne vient de la requête : l'offre est recalculée ici, son empreinte comparée
// à celle que la page a reçue (différente ⇒ offre_modifiee), et la base revérifie le montant sous verrou. Le client
// Stripe, son adresse et son nom sont relus en base ; la page ne fournit aucun moyen de paiement.
// Rejouée (double clic, retour arrière) : la base rend la même ligne (`reprise`) ; les clés d'idempotence Stripe
// dérivent de cette ligne (`mens-client-<id>`, `mens-session-<id>`) : jamais une seconde session pour le même accord.
// Jamais un second mandat : une ligne en attente dont la session est liée est d'abord finalisée (le client a pu signer
// puis fermer l'onglet, sans webhook) ; une nouvelle adhésion ne suit que si Stripe dit la session ouverte ou expirée.
// Dépendances injectables (tests) : client admin, client Stripe de l'organisation, finaliser, horloge.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { getAdminClient } from "../_shared/auth.ts";
import { urlParcoursSure } from "../_shared/mensualisation.js";
import { finaliser, type ResultatFinaliser } from "../_shared/mensualisationFinaliser.ts";
import { clientStripeOrg, type StripeClient, type StripeMode } from "../_shared/stripe.ts";
import { ipDuClient } from "../devis-accord/gardes.js";
import { APP_URL, chargerContexte, evaluer, jeton, journal, type Json, refuser, reussir, tropDeRequetes } from "./commun.ts";
import { codePublicRpc, reponsePublique, validerAccept } from "./gardes.js";

export interface DepsAccepter {
  admin?: SupabaseClient;
  /** Client Stripe de l'organisation ; absent : clientStripeOrg (coffre). null : non configuré. */
  stripeOrg?: { client: StripeClient; mode: StripeMode; paymentMethodConfiguration: string } | null;
  finaliser?: (admin: SupabaseClient, mensualisationId: string) => Promise<ResultatFinaliser>;
  maintenant?: () => Date;
}

const VINGT_QUATRE_HEURES_MS = 24 * 3600 * 1000;

/** Client Stripe neuf pour cette mensualisation : adresse et nom relus en base, clé `mens-client-<id>`. */
async function nouveauClient(stripe: StripeClient, id: string, contrat: Json, client: Json) {
  return await stripe.creerClient({
    email: String(client.email ?? ""),
    nom: [client.first_name, client.last_name].map((x: unknown) => String(x ?? "").trim()).filter(Boolean).join(" "),
    metadata: { org_id: String(contrat.org_id), contract_id: String(contrat.id), client_id: String(contrat.client_id ?? "") },
    idempotencyKey: `mens-client-${id}`,
  });
}

/** Session liée à la ligne (`mensualisation_lier_session`). Isolée : un ajustement de la RPC reste local. */
async function lierSession(
  admin: SupabaseClient,
  id: string,
  p: { customerId: string; sessionId: string; url: string; expiresAt: number; livemode: boolean },
): Promise<{ ok: true } | { ok: false; code: string | null }> {
  const expire = Number.isFinite(p.expiresAt) && p.expiresAt > 0 ? p.expiresAt * 1000 : Date.now() + VINGT_QUATRE_HEURES_MS;
  const { data, error } = await admin.rpc("mensualisation_lier_session", {
    p_id: id,
    p_payload: {
      customer_id: p.customerId, session_id: p.sessionId, session_url: p.url,
      session_expires_at: new Date(expire).toISOString(), livemode: p.livemode,
    },
  });
  if (error) {
    journal(`lier_session (mensualisation ${id})`, error.code || "erreur_base");
    return { ok: false, code: null };
  }
  if ((data as Json)?.ok !== true) {
    journal(`lier_session refusée (mensualisation ${id})`, (data as Json)?.code);
    return { ok: false, code: String((data as Json)?.code ?? "") };
  }
  return { ok: true };
}

export async function actionAccepter(req: Request, body: Record<string, unknown>, deps: DepsAccepter = {}): Promise<Response> {
  const admin = deps.admin ?? getAdminClient();
  const fin = deps.finaliser ?? ((a, id) => finaliser(a, id));
  const maintenant = deps.maintenant ?? (() => new Date());
  const token = String(body.token || "");
  const v = await jeton.verifier(token);
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`accept:${v.id}`)) return refuser(req, "too_many_requests");
  const saisie = validerAccept(body) as { ok: true; valeur: { nom: string; empreinte: string } } | { ok: false; code: string };
  if (!saisie.ok) return refuser(req, saisie.code);

  const { ctx, erreur } = await chargerContexte(v.id, admin);
  if (erreur) return refuser(req, "erreur_interne");
  if (!ctx) return refuser(req, "contrat_inactif");

  // 0. Session déjà liée à une ligne en attente : Stripe dit d'abord où elle en est (I1, jamais un second mandat).
  const enAttente = ctx.mensualisation as Json;
  if (enAttente?.etat === "en_attente_mandat" && typeof enAttente.stripe_session_id === "string" && enAttente.stripe_session_id.trim()) {
    const r = await fin(admin, String(enAttente.id));
    if (r.ok || r.code === "mandat_en_cours") {
      // Signée : activée (ou validation en cours) ; la page reçoit l'état, aucune nouvelle session.
      const relu = await chargerContexte(v.id, admin);
      if (relu.erreur || !relu.ctx) return refuser(req, "erreur_interne");
      return reussir(req, reponsePublique(relu.ctx, await evaluer(relu.ctx, maintenant())));
    }
    if (r.code === "stripe_indisponible") return refuser(req, "stripe_indisponible");
    if (r.code !== "mandat_incomplet" || (r.session_statut !== "open" && r.session_statut !== "expired")) {
      // Session signée mais mandat non abouti, ou anomalie : jamais une nouvelle adhésion sans le bureau.
      journal(`accept : session liée non reprise (mensualisation ${enAttente.id})`, r.session_statut ?? r.code);
      return refuser(req, "erreur_interne");
    }
  }

  const ev = await evaluer(ctx, maintenant());
  if (ev.etat === "ferme") return refuser(req, ev.code_fermeture);
  if (ev.etat !== "offre" && ev.etat !== "en_attente_mandat") return refuser(req, "deja_mensualise");
  const offre = ev.offre;
  // Jamais un prélèvement d'un montant ou à des dates que le client n'a pas vus (Review Focus 3).
  if (offre.empreinte !== saisie.valeur.empreinte) return refuser(req, "offre_modifiee");

  const contrat = ctx.contrat as Json;
  const client = (ctx.client ?? {}) as Json;
  const { data, error } = await admin.rpc("mensualisation_accord_enregistrer", {
    p_contract_id: contrat.id,
    p_payload: {
      annee: offre.annee, montant_annuel_centimes: offre.totalCentimes, nb_echeances: offre.echeances.length,
      jour_prelevement: offre.jourPrelevement, nom: saisie.valeur.nom, ip: ipDuClient(req.headers),
      navigateur: String(req.headers.get("user-agent") || "").slice(0, 300), email: client.email ?? null,
      empreinte: offre.empreinte, texte: offre.texteEngagement,
    },
  });
  if (error) {
    journal(`accord_enregistrer (contrat ${contrat.id})`, error.code || "erreur_base");
    return refuser(req, "erreur_interne");
  }
  const accord = (data ?? {}) as Json;
  if (accord.ok !== true || typeof accord.id !== "string") {
    journal(`accord_enregistrer refusé (contrat ${contrat.id})`, accord.code);
    return refuser(req, codePublicRpc(accord.code));
  }
  const id = accord.id as string;

  // 1. Même accord, session déjà ouverte : on la rend, si elle est sûre et du mode actuel de l'organisation.
  if (accord.reprise === true && accord.session_url) {
    if (!urlParcoursSure(accord.session_url)) {
      journal(`session enregistrée hors de Stripe (mensualisation ${id})`);
      return refuser(req, "stripe_indisponible");
    }
    const liee = ctx.mensualisation as Json;
    const live = (ctx.settings as Json)?.stripe?.mode === "live";
    if (liee?.id !== id || liee?.stripe_livemode !== live) {
      journal(`session enregistrée d'un autre environnement (mensualisation ${id})`);
      return refuser(req, "stripe_indisponible");
    }
    return reussir(req, { mandat_url: accord.session_url });
  }

  // 2. Client Stripe de l'organisation (clé restreinte du coffre).
  const org = deps.stripeOrg !== undefined ? deps.stripeOrg : await clientStripeOrg(admin, contrat.org_id, ctx.settings);
  if (!org) {
    journal(`client Stripe non configuré (organisation ${contrat.org_id})`);
    return refuser(req, "stripe_indisponible");
  }
  const stripe = org.client;

  // 3. Client Stripe : celui déjà connu pour ce client dans ce mode, sinon un nouveau.
  const connu = typeof ctx.stripe_customer_connu === "string" && ctx.stripe_customer_connu ? ctx.stripe_customer_connu as string : null;
  let customerId = connu;
  if (!customerId) {
    const cree = await nouveauClient(stripe, id, contrat, client);
    if (!cree.ok) {
      journal(`creerClient (mensualisation ${id})`, cree.code);
      return refuser(req, "stripe_indisponible");
    }
    customerId = cree.data.id;
  }

  // 4. Session Checkout en mode enregistrement.
  const page = `${APP_URL}/mensualisation/${token}`;
  const metadata = { mensualisation_id: id, contract_id: String(contrat.id), org_id: String(contrat.org_id) };
  const ouvrir = (customer: string, idempotencyKey: string) =>
    stripe.creerSessionMandat({
      customerId: customer, paymentMethodConfiguration: org.paymentMethodConfiguration,
      successUrl: `${page}?retour=1`, cancelUrl: page, metadata, idempotencyKey,
    });
  let session = await ouvrir(customerId, `mens-session-${id}`);
  if (!session.ok && session.code === "resource_missing" && session.param !== "payment_method_configuration" && connu) {
    // Client repris supprimé chez Stripe : un client neuf, et UNE seconde tentative avec une autre clé. Une
    // configuration de moyens de paiement introuvable (param payment_method_configuration) est un défaut de réglage :
    // un client neuf n'y changerait rien, refus direct.
    journal(`client Stripe repris introuvable (mensualisation ${id})`, session.code);
    const cree = await nouveauClient(stripe, id, contrat, client);
    if (!cree.ok) {
      journal(`creerClient (mensualisation ${id})`, cree.code);
      return refuser(req, "stripe_indisponible");
    }
    customerId = cree.data.id;
    session = await ouvrir(customerId, `mens-session-${id}-b`);
  }
  if (!session.ok) {
    journal(`creerSessionMandat (mensualisation ${id})`, session.code);
    return refuser(req, "stripe_indisponible");
  }

  // 5. Jamais une adresse hors de Stripe, jamais une session d'essai en réel (ni l'inverse).
  if (!urlParcoursSure(session.data.url)) {
    journal(`session hors de Stripe (mensualisation ${id})`);
    return refuser(req, "stripe_indisponible");
  }
  if (session.data.livemode !== (org.mode === "live")) {
    journal(`session ${session.data.livemode ? "réelle" : "d'essai"} en mode ${org.mode} (mensualisation ${id})`);
    return refuser(req, "stripe_indisponible");
  }

  // 6. Session liée à la ligne, puis l'adresse rendue à la page.
  const lien = await lierSession(admin, id, {
    customerId, sessionId: session.data.id, url: session.data.url, expiresAt: session.data.expiresAt, livemode: session.data.livemode,
  });
  if (!lien.ok) return refuser(req, codePublicRpc(lien.code));
  return reussir(req, { mandat_url: session.data.url });
}
