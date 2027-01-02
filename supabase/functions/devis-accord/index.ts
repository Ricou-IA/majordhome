// supabase/functions/devis-accord/index.ts
// ============================================================================
// devis-accord — envoi d'un devis au client et accord en ligne (page sans compte)
// ============================================================================
// Spec : docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md
// verify_jwt:false (le client n'a pas de compte) — actions FERMÉES :
//
// Bureau (JWT utilisateur ; membre de l'org + droit de modifier les devis ; le devis doit
// appartenir à l'org de l'appelant et être fléché sur une demande SAV — tranche 1) :
//   POST { action: "envoyer", org_id, quote_id, envoi_id, photo }
//        → + module Communication. E-mail au client (gabarit devis_envoi) avec le lien et le
//          PDF joint, trace mailing_logs, envoi noté. L'adresse est relue EN BASE.
//   POST { action: "lien", org_id, quote_id, envoi_id, photo }
//        → rend le lien sans rien envoyer (SMS, WhatsApp à la main) ; l'envoi est noté.
//   POST { action: "noter", org_id, quote_id, note: { reponse, motif, commentaire } }
//        → accord ou refus reçu autrement qu'en ligne (téléphone, papier, e-mail).
//
// Client (jeton du lien) :
//   GET  ?token=<jeton>
//        → ce que la page affiche (photo prise à l'envoi) ; note la première ouverture.
//   POST { action: "repondre", token, reponse }
//        → enregistre l'accord ou le refus (RPC quote_accord_repondre) ; le devis et la carte
//          SAV sont mis à jour dans la même transaction.
//
// Le PDF de l'envoi est déposé par le navigateur du bureau sous un chemin DÉRIVÉ ici
// (jamais reçu) ; son empreinte SHA-256 est prise à l'envoi et revérifiée à la réponse.
// Jeton : _shared/jetonLien.ts, préfixe « devis », secret MDH_DEVIS_SECRET sinon
// MDH_AUTO_RDV_SECRET. Le jeton porte le devis ; la version acceptée tient à `envoi_id`.
// La page publique ne reçoit que la photo à liste fermée (devisAccord.js) : ni prix de
// revient, ni note du bureau, ni téléphone ou e-mail du client.
// Env : SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, MDH_DEVIS_SECRET,
//       MDH_AUTO_RDV_SECRET, MDH_APP_URL, RESEND_API_KEY.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  requireOrgMembership, jsonResponse, buildCorsHeaders, getAdminClient, sanitizeError,
} from "../_shared/auth.ts";
import { creerJeton, UUID_RE } from "../_shared/jetonLien.ts";
import { creerLimite } from "../_shared/limiteDebit.ts";
import {
  orgBranding, brandingReplacements, wrapWithSkeleton, applyPlaceholders, escapeHtml, sendResendEmail,
  insertMailingLog, arrayBufferToBase64, sanitizeFilename,
} from "../_shared/mail.ts";
import { chargerTexteEmail } from "../_shared/texteEmail.ts";
import { moduleActif } from "../_shared/modules.js";
import { dateLongue } from "../_shared/pvReception.js";
import { effetDevisSurCarte } from "../_shared/savDevis.js";
import {
  DEVIS_ENVOI_TEMPLATE_KEY, ACCORD_PDF_MAX_OCTETS, validerReponseAccord, validerNoteBureau, normaliserPhoto, texteAccordPdf,
  totalTtcCentimes, expirationDuLien, disponibiliteEnvoi,
} from "../_shared/devisAccord.js";
import {
  cheminPdfEnvoi, cheminPdfAccord, estPdf, empreinteConforme, ipDuClient, entreprisePourPage, statutDuRefus,
} from "./gardes.js";
import { apposerAccord } from "./accordPdf.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const APP_URL = (Deno.env.get("MDH_APP_URL") || "https://app.arpet.ai").replace(/\/+$/, "");
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const BUCKET = "quotes";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const jeton = creerJeton("devis", [Deno.env.get("MDH_DEVIS_SECRET"), Deno.env.get("MDH_AUTO_RDV_SECRET")]);
const tropDeRequetes = creerLimite(40);

type Json = Record<string, unknown>;

interface LigneAccord {
  envoi_id: string | null; envoi_at: string | null; pdf_path: string | null; pdf_sha256: string | null;
  photo: Json | null; lien_exp: number | null; reponse: string | null; repondu_at: string | null;
  signataire_nom: string | null; origine: string | null;
  signature_png: string | null; accord_pdf_path: string | null;
}

interface Contexte {
  devis: {
    id: string; org_id: string; quote_number: string; status: string; subject: string | null;
    validity_date: string | null; total_ttc: number | null; intervention_id: string | null;
    client_id: string | null; lead_id: string | null; pennylane_quote_id: string | null;
  };
  lignes: Array<{ line_type: string; unit_price_ht: number | null }>;
  client: { id: string; nom: string | null; email: string | null } | null;
  carte: { id: string; workflow_status: string | null; devis_status: string | null } | null;
  settings: Json;
  accord: LigneAccord | null;
  /** Tous les devis de la même carte SAV (id, statut, date). */
  devis_carte?: Array<{ id: string; status: string; created_at: string }>;
  /** Le devis en base est encore celui qui a été envoyé ; null = jamais envoyé. */
  contenu_a_jour?: boolean | null;
}

// ── Outils ────────────────────────────────────────────────────────────────

/** Réponse d'erreur : un code que `messageAccord` (devisAccord.js) sait dire. */
function refuser(req: Request, code: string, status?: number, extra: Json = {}): Response {
  return jsonResponse({ data: null, error: code, ...extra }, status ?? statutDuRefus(code), req);
}

function reussir(req: Request, data: Json): Response {
  return jsonResponse({ data, error: null }, 200, req);
}

async function contexte(quoteId: string, marquerOuverture = false): Promise<{ ctx: Contexte | null; erreur: unknown }> {
  const { data, error } = await getAdminClient().rpc("quote_accord_contexte", {
    p_quote_id: quoteId, p_marquer_ouverture: marquerOuverture,
  });
  if (error) return { ctx: null, erreur: error };
  return { ctx: (data as Contexte | null) ?? null, erreur: null };
}

/** Lit le retour `{ ok, code }` d'une RPC ; rend la réponse d'erreur, ou null si ok. */
function refusRpc(req: Request, data: unknown, error: unknown, quoi: string): Response | null {
  if (error) {
    console.error(`[devis-accord] ${quoi} :`, sanitizeError(error, quoi));
    return jsonResponse({ data: null, error: sanitizeError(error, `${quoi} impossible`) }, 500, req);
  }
  const r = (data || {}) as Json;
  if (r.ok !== true) return refuser(req, String(r.code || "refus"));
  return null;
}

async function sha256Hex(octets: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", octets as unknown as BufferSource));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Relit le PDF d'un envoi dans le Storage. `null` si absent ou illisible. */
async function lirePdf(chemin: string): Promise<Uint8Array | null> {
  const { data, error } = await getAdminClient().storage.from(BUCKET).download(chemin);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

function centimes(total: number | null): number {
  return Math.round((Number(total) || 0) * 100);
}

async function lienPour(quoteId: string, exp: number): Promise<string> {
  return `${APP_URL}/accord/${await jeton.signer(quoteId, exp)}`;
}

/** Effet d'un statut de devis sur la carte SAV fléchée (règle unique : savDevis.js). */
function effetSurCarte(ctx: Contexte, status: string): Json | null {
  if (!ctx.carte) return null;
  const carte = { devis_status: ctx.carte.devis_status, workflow_status: ctx.carte.workflow_status ?? undefined };
  // Carte à plusieurs devis : l'effet suit le devis de référence après ce changement.
  return effetDevisSurCarte(carte, { id: ctx.devis.id, status }, Array.isArray(ctx.devis_carte) ? ctx.devis_carte : null) as Json;
}

// ── Garde des actions du bureau ───────────────────────────────────────────

type Garde = { ok: true; ctx: Contexte; userId: string } | { ok: false; response: Response };

/** Seule garde du bureau : membre de l'org, droit de modifier les devis, devis SAV de cette org. */
async function gardeBureau(req: Request, body: Json, droitRequis: "edit" | "view" = "edit"): Promise<Garde> {
  const orgId = String(body.org_id || "");
  const quoteId = String(body.quote_id || "");
  if (!UUID_RE.test(orgId) || !UUID_RE.test(quoteId)) return { ok: false, response: refuser(req, "devis_inconnu", 400) };
  const auth = await requireOrgMembership(req, { orgId });
  if (!auth.ok) return { ok: false, response: auth.response };
  if (!jeton.configure()) return { ok: false, response: refuser(req, "secret_non_configure", 500) };

  // Droit de modifier les devis, au jeton de l'utilisateur (même arbitre que la base).
  const user = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Sur CE devis : « les siens » compris (devis_can, 20270109_2).
  const droit = await user.rpc("devis_can", { p_quote_id: quoteId, p_action: droitRequis });
  if (droit.error) {
    return { ok: false, response: jsonResponse({ data: null, error: sanitizeError(droit.error, "droits illisibles") }, 500, req) };
  }
  if (droit.data !== true) return { ok: false, response: refuser(req, "not_authorized") };

  const { ctx, erreur } = await contexte(quoteId);
  if (erreur) {
    return { ok: false, response: jsonResponse({ data: null, error: sanitizeError(erreur, "devis illisible") }, 500, req) };
  }
  // Le devis doit appartenir à l'org dont l'appelant est membre (jamais l'org du corps seule).
  if (!ctx || ctx.devis.org_id !== orgId) return { ok: false, response: refuser(req, "devis_inconnu") };
  if (!ctx.devis.intervention_id) return { ok: false, response: refuser(req, "devis_hors_perimetre") };
  return { ok: true, ctx, userId: auth.userId };
}

// ── Préparation d'un envoi (e-mail ou lien) ───────────────────────────────

type Envoi =
  | { ok: true; envoiId: string; chemin: string; octets: Uint8Array; sha: string; photo: Json; total: number; exp: number; lien: string }
  | { ok: false; response: Response };

/**
 * Tout ce qui se vérifie avant de noter un envoi : état du devis, PDF déposé, photo, validité.
 * Rien n'est écrit ici.
 */
async function preparerEnvoi(req: Request, body: Json, ctx: Contexte, canal: "email" | "lien"): Promise<Envoi> {
  const non = (code: string, status?: number): Envoi => ({ ok: false, response: refuser(req, code, status) });
  const envoiId = String(body.envoi_id || "").toLowerCase();
  if (!UUID_RE.test(envoiId)) return non("pdf_absent", 400);

  const dispo = disponibiliteEnvoi({
    quote: ctx.devis, lines: ctx.lignes, client: ctx.client, accord: ctx.accord,
    moduleCommunication: moduleActif(ctx.settings, "communication"),
  });
  const voie = dispo[canal];
  if (!voie.ouvert) return non(String(voie.raison || "devis_hors_perimetre"));

  const chemin = cheminPdfEnvoi(ctx.devis.org_id, ctx.devis.id, envoiId);
  if (!chemin) return non("pdf_absent", 400);
  const octets = await lirePdf(chemin);
  if (!octets) return non("pdf_absent", 400);
  if (!estPdf(octets)) return non("pdf_invalide", 400);
  if (octets.length > ACCORD_PDF_MAX_OCTETS) return non("pdf_trop_lourd", 400);

  // La photo vient du navigateur du bureau : repassée par la liste fermée, et son total doit
  // être celui du devis en base.
  const photo = normaliserPhoto(body.photo);
  const total = centimes(ctx.devis.total_ttc);
  if (!photo || totalTtcCentimes(photo) !== total) return non("photo_incoherente", 409);

  const validite = expirationDuLien({ validityDate: ctx.devis.validity_date });
  if ("code" in validite) return non("devis_expire");

  return {
    ok: true, envoiId, chemin, octets, sha: await sha256Hex(octets), photo: photo as unknown as Json, total,
    exp: validite.exp, lien: await lienPour(ctx.devis.id, validite.exp),
  };
}

async function noterEnvoi(
  req: Request, ctx: Contexte, e: Extract<Envoi, { ok: true }>, canal: "email" | "lien", sentTo: string | null, userId: string,
): Promise<Response | null> {
  const { data, error } = await getAdminClient().rpc("quote_accord_envoyer", {
    p_quote_id: ctx.devis.id,
    p_envoi: {
      envoi_id: e.envoiId, canal, sent_to: sentTo, pdf_path: e.chemin, pdf_sha256: e.sha, photo: e.photo,
      total_ttc_centimes: e.total, lien_exp: e.exp, effet_carte: effetSurCarte(ctx, "envoye"),
    },
    p_user_id: userId,
  });
  return refusRpc(req, data, error, "note de l'envoi");
}

// ── Actions du bureau ─────────────────────────────────────────────────────

async function actionLien(req: Request, body: Json): Promise<Response> {
  const g = await gardeBureau(req, body);
  if (!g.ok) return g.response;
  const e = await preparerEnvoi(req, body, g.ctx, "lien");
  if (!e.ok) return e.response;
  const refus = await noterEnvoi(req, g.ctx, e, "lien", null, g.userId);
  if (refus) return refus;
  return reussir(req, { lien: e.lien });
}

async function actionEnvoyer(req: Request, body: Json): Promise<Response> {
  const g = await gardeBureau(req, body);
  if (!g.ok) return g.response;
  const ctx = g.ctx;
  const e = await preparerEnvoi(req, body, ctx, "email");
  if (!e.ok) return e.response;

  const admin = getAdminClient();
  const email = String(ctx.client?.email || "").trim();
  if (!EMAIL_RE.test(email)) return refuser(req, "sans_email");
  if (!RESEND_API_KEY) return refuser(req, "resend_non_configure", 500);
  const b = orgBranding(ctx.settings as never);
  if (!b.fromEmail) return refuser(req, "expediteur_absent");

  const lecture = await chargerTexteEmail(admin, ctx.devis.org_id, DEVIS_ENVOI_TEMPLATE_KEY);
  if (lecture.erreur || !lecture.texte) {
    return jsonResponse({ data: null, error: sanitizeError(lecture.erreur, "texte de l'e-mail illisible") }, 500, req);
  }
  const tpl = lecture.texte;

  const ligneTtc = (e.photo.totaux as Array<{ libelle: string; valeur: string }>).find((t) => t.libelle === "Total TTC");
  const valeurs: Record<string, string> = {
    "{{CLIENT_NAME}}": String(ctx.client?.nom || "").trim(),
    "{{QUOTE_NUMBER}}": ctx.devis.quote_number,
    "{{QUOTE_SUBJECT}}": String(ctx.devis.subject || "").trim() || "votre demande",
    "{{QUOTE_AMOUNT}}": `${ligneTtc?.valeur || ""} TTC`.trim(),
    "{{VALIDITY_DATE}}": dateLongue(new Date(e.exp * 1000).toISOString()),
  };
  const valeursHtml = Object.fromEntries(Object.entries(valeurs).map(([k, v]) => [k, escapeHtml(v)]));
  const subject = applyPlaceholders(String(tpl.subject || ""), { ...brandingReplacements(b), ...valeurs });
  const html = applyPlaceholders(
    wrapWithSkeleton(b, String(tpl.html_body || "")),
    { ...brandingReplacements(b), ...valeursHtml, "{{LIEN}}": e.lien },
  );

  // L'envoi est noté AVANT que l'e-mail parte : le lien que reçoit le client ouvre toujours la version qu'il a en
  // pièce jointe. Si l'e-mail ne part pas ensuite, le bureau le lit (le lien, lui, est valable : il peut le copier).
  const refusNote = await noterEnvoi(req, ctx, e, "email", email, g.userId);
  if (refusNote) return refusNote;

  const res = await sendResendEmail(RESEND_API_KEY, {
    from: b.fromName ? `${b.fromName} <${b.fromEmail}>` : b.fromEmail,
    to: [email], replyTo: b.replyTo || undefined, subject, html,
    attachments: [{
      filename: `${sanitizeFilename(`Devis-${ctx.devis.quote_number}`)}.pdf`,
      content: arrayBufferToBase64(e.octets.buffer as ArrayBuffer),
    }],
  });
  const logErr = await insertMailingLog(admin, {
    client_id: ctx.client?.id ?? null, lead_id: ctx.devis.lead_id, org_id: ctx.devis.org_id,
    campaign_name: DEVIS_ENVOI_TEMPLATE_KEY, subject, email_to: email,
    status: res.ok ? "sent" : "failed", provider_id: res.id ?? null,
    error_message: res.ok ? null : (res.message || `resend_${res.status}`),
  });
  if (logErr) console.error("[devis-accord] mailing_logs :", logErr);
  if (!res.ok) {
    console.error("[devis-accord] e-mail non parti pour le devis", ctx.devis.id, res.message || `resend_${res.status}`);
    return refuser(req, "envoi_echoue", 502);
  }
  return reussir(req, { sent_to: email, lien: e.lien });
}

async function actionNoter(req: Request, body: Json): Promise<Response> {
  const g = await gardeBureau(req, body);
  if (!g.ok) return g.response;
  const v = validerNoteBureau(body.note);
  if (!v.ok) return refuser(req, v.code);
  if (g.ctx.accord?.reponse || ["accepte", "refuse"].includes(String(g.ctx.devis.status))) return refuser(req, "deja_repondu");
  const { data, error } = await getAdminClient().rpc("quote_accord_noter", {
    p_quote_id: g.ctx.devis.id,
    p_note: { ...v.valeur, effet_carte: effetSurCarte(g.ctx, v.valeur.reponse) },
    p_user_id: g.userId,
  });
  const refus = refusRpc(req, data, error, "note de l'accord");
  if (refus) return refus;
  return reussir(req, { reponse: v.valeur.reponse });
}

/**
 * Devis signé : le PDF envoyé, suivi d'une page d'accord (mention, date, nom, signature).
 * Fabriqué une fois, après un accord donné en ligne ; rejoué à la lecture s'il manque.
 * Ne fait jamais échouer la réponse du client : en cas d'échec, le PDF envoyé reste servi.
 * @returns le chemin du devis signé, ou null
 */
async function archiverAccord(ctx: Contexte, accord: LigneAccord): Promise<string | null> {
  try {
    if (accord.reponse !== "accepte" || accord.origine !== "client_en_ligne") return null;
    if (!accord.pdf_path || !accord.envoi_id || !accord.signature_png) return accord.accord_pdf_path;
    const chemin = cheminPdfAccord(ctx.devis.org_id, ctx.devis.id, accord.envoi_id);
    // Déjà fabriqué dans la mise en page courante : rien à refaire (une version antérieure est refaite).
    if (chemin && accord.accord_pdf_path === chemin) return chemin;
    const texte = texteAccordPdf({
      numero: ctx.devis.quote_number, entreprise: String(ctx.settings.brand_name || ""),
      signataire: accord.signataire_nom ?? "", reponduAt: accord.repondu_at ?? "",
      mention: String((accord.photo as Json | null)?.signature || ""), sha256: accord.pdf_sha256 ?? "",
    });
    const envoye = await lirePdf(accord.pdf_path);
    if (!chemin || !texte || !envoye || !empreinteConforme(accord.pdf_sha256, await sha256Hex(envoye))) return accord.accord_pdf_path;
    const signe = await apposerAccord(envoye, texte, accord.signature_png, String((accord.photo as Json | null)?.signature || ""));
    if (!signe) return accord.accord_pdf_path;
    const admin = getAdminClient();
    const depot = await admin.storage.from(BUCKET).upload(chemin, signe, { contentType: "application/pdf", upsert: true });
    if (depot.error) { console.error("[devis-accord] dépôt du devis signé", depot.error.message); return null; }
    const { data, error } = await admin.rpc("quote_accord_archiver", { p_quote_id: ctx.devis.id, p_path: chemin });
    if (error || (data as Json | null)?.ok !== true) { console.error("[devis-accord] archivage du devis signé", error?.message ?? data); return null; }
    return chemin;
  } catch (err) {
    console.error("[devis-accord] devis signé", sanitizeError(err, "erreur"));
    return null;
  }
}

/** Devis signé demandé par le bureau (droit de voir les devis) : fabriqué s'il manque encore. */
async function actionPdfSigne(req: Request, body: Json): Promise<Response> {
  const g = await gardeBureau(req, body, "view");
  if (!g.ok) return g.response;
  const chemin = g.ctx.accord ? await archiverAccord(g.ctx, g.ctx.accord) : null;
  if (!chemin) return refuser(req, "pdf_signe_indisponible");
  return reussir(req, { pdf_path: chemin });
}

// ── Actions du client ─────────────────────────────────────────────────────

/** Où en est le devis pour le client. */
function etatPourPage(accord: LigneAccord, aJour: boolean | null | undefined): "a_repondre" | "accepte" | "refuse" | "expire" | "en_revision" {
  if (accord.reponse === "accepte") return "accepte";
  if (accord.reponse === "refuse") return "refuse";
  if ((Number(accord.lien_exp) || 0) < Math.floor(Date.now() / 1000)) return "expire";
  // Modifié par le bureau depuis l'envoi, pas encore renvoyé : on ne montre pas une version qui ne s'accepte plus.
  if (aJour === false) return "en_revision";
  return "a_repondre";
}

async function actionLire(req: Request, token: string): Promise<Response> {
  const v = await jeton.verifier(token);
  if (!v.ok) return refuser(req, v.error, v.status);
  const { ctx, erreur } = await contexte(v.id, true);
  if (erreur) return jsonResponse({ data: null, error: sanitizeError(erreur, "devis illisible") }, 500, req);
  if (!ctx) return refuser(req, "devis_inconnu");
  const accord = ctx.accord;
  // Jamais envoyé (ou envoi disparu) : rien à montrer.
  if (!accord || (!accord.envoi_id && !accord.reponse)) return refuser(req, "devis_modifie");

  const etat = etatPourPage(accord, ctx.contenu_a_jour);
  if (etat === "en_revision") {
    return reussir(req, {
      entreprise: entreprisePourPage(ctx.settings), numero: ctx.devis.quote_number, photo: null,
      envoi_id: accord.envoi_id, pdf_url: null, pdf_signe: false, etat, reponse: null,
    });
  }
  // Devis accepté en ligne : c'est le devis signé qui se télécharge (fabriqué ici s'il manque encore).
  const signe = await archiverAccord(ctx, accord);
  const cheminPdf = signe ?? accord.pdf_path;
  let pdfUrl: string | null = null;
  if (cheminPdf) {
    const { data } = await getAdminClient().storage.from(BUCKET).createSignedUrl(cheminPdf, 3600);
    pdfUrl = data?.signedUrl ?? null;
  }
  return reussir(req, {
    entreprise: entreprisePourPage(ctx.settings),
    numero: ctx.devis.quote_number,
    photo: accord.photo ? normaliserPhoto(accord.photo) : null,
    envoi_id: accord.envoi_id,
    pdf_url: pdfUrl,
    pdf_signe: !!signe && !!pdfUrl,
    etat,
    reponse: accord.reponse ? {
      reponse: accord.reponse,
      repondu_at: accord.repondu_at,
      // Le nom n'est rendu que pour une réponse donnée en ligne (celle du client lui-même).
      signataire_nom: accord.origine === "client_en_ligne" ? accord.signataire_nom : null,
    } : null,
  });
}

async function actionRepondre(req: Request, body: Json): Promise<Response> {
  const v = await jeton.verifier(String(body.token || ""));
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`repondre:${v.id}`)) return refuser(req, "too_many_requests", 429);
  const saisie = validerReponseAccord(body.reponse);
  if (!saisie.ok) return refuser(req, saisie.code);

  const { ctx, erreur } = await contexte(v.id);
  if (erreur) return jsonResponse({ data: null, error: sanitizeError(erreur, "devis illisible") }, 500, req);
  if (!ctx) return refuser(req, "devis_inconnu");
  const accord = ctx.accord;
  if (accord?.reponse) return refuser(req, "deja_repondu");
  if (!accord?.envoi_id || !accord.pdf_path || accord.envoi_id !== saisie.valeur.envoi_id.toLowerCase()) {
    return refuser(req, "devis_modifie");
  }
  // Le document accepté est bien celui qui a été envoyé : fichier remplacé ou disparu ⇒ refus.
  const octets = await lirePdf(accord.pdf_path);
  if (!octets || !empreinteConforme(accord.pdf_sha256, await sha256Hex(octets))) return refuser(req, "devis_modifie");

  const { data, error } = await getAdminClient().rpc("quote_accord_repondre", {
    p_quote_id: ctx.devis.id,
    p_reponse: {
      ...saisie.valeur, envoi_id: accord.envoi_id,
      ip: ipDuClient(req.headers), user_agent: String(req.headers.get("user-agent") || "").slice(0, 300),
      effet_carte: effetSurCarte(ctx, saisie.valeur.reponse),
    },
  });
  const refus = refusRpc(req, data, error, "réponse au devis");
  if (refus) return refus;
  const r = data as Json;
  // Devis signé : fabriqué tout de suite, sur la ligne telle que la base vient de l'écrire.
  let pdfSigne: string | null = null;
  if (r.reponse === "accepte") {
    const relu = await contexte(ctx.devis.id);
    const chemin = relu.ctx?.accord ? await archiverAccord(relu.ctx, relu.ctx.accord) : null;
    if (chemin) {
      const lien = await getAdminClient().storage.from(BUCKET).createSignedUrl(chemin, 3600);
      pdfSigne = lien.data?.signedUrl ?? null;
    }
  }
  return reussir(req, { reponse: r.reponse, repondu_at: r.repondu_at, pdf_url: pdfSigne, pdf_signe: !!pdfSigne });
}

// ── Routage ───────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  try {
    if (req.method === "GET") {
      return await actionLire(req, new URL(req.url).searchParams.get("token") || "");
    }
    if (req.method !== "POST") return jsonResponse({ data: null, error: "Method not allowed" }, 405, req);
    const brut: unknown = await req.json().catch(() => ({}));
    // Corps non objet (null, tableau, nombre…) ⇒ {} ⇒ action_inconnue, jamais un 500.
    const body = (brut && typeof brut === "object" && !Array.isArray(brut) ? brut : {}) as Json;
    switch (body.action) {
      case "envoyer": return await actionEnvoyer(req, body);
      case "lien": return await actionLien(req, body);
      case "noter": return await actionNoter(req, body);
      case "pdf_signe": return await actionPdfSigne(req, body);
      case "repondre": return await actionRepondre(req, body);
      default: return refuser(req, "action_inconnue", 400);
    }
  } catch (err) {
    console.error("[devis-accord]", sanitizeError(err, "erreur interne"));
    return jsonResponse({ data: null, error: sanitizeError(err, "erreur interne") }, 500, req);
  }
});
