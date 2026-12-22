// supabase/functions/demande-demo/index.ts
// ============================================================================
// demande-demo — formulaire de démonstration de la vitrine www.arpet.ai
// ============================================================================
// verify_jwt:false (visiteur sans compte). Une seule action :
//   POST { nom, contact, metier, taille, complement } → e-mail à contact@arpet.ai.
// Le destinataire est fixe et rien n'est écrit au visiteur : l'edge ne peut pas servir à
// envoyer un message à un tiers. Aucune lecture ni écriture en base, aucune organisation.
// Aucune donnée saisie dans les journaux.
// Env : RESEND_API_KEY, MDH_PLATFORM_FROM_EMAIL.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { creerLimite } from "../_shared/limiteDebit.ts";
import { escapeHtml, sendResendEmail } from "../_shared/mail.ts";
import { ipDuClient } from "../devis-accord/gardes.js";
import { adresseReponse, composerMail, DESTINATAIRE, lireDemande, ORIGINES } from "./demande.js";

const TAILLE_MAX_CORPS = 4_000;
const tropPourCetteAdresse = creerLimite(5);
const tropEnTout = creerLimite(60);

function repondre(req: Request, status: number, error: string | null): Response {
  const origine = req.headers.get("Origin") || "";
  return new Response(status === 204 ? null : JSON.stringify({ ok: !error, error }), {
    status,
    headers: {
      "Access-Control-Allow-Origin": ORIGINES.includes(origine) ? origine : ORIGINES[0],
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
      "Content-Type": "application/json",
    },
  });
}

/** Même demande renvoyée le même jour (double clic, réseau coupé) : un seul e-mail. */
async function cleDuJour(demande: Record<string, string>): Promise<string> {
  const texte = JSON.stringify([demande, new Date().toISOString().slice(0, 10)]);
  const empreinte = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return "demande-demo-" + Array.from(new Uint8Array(empreinte), (o) => o.toString(16).padStart(2, "0")).join("");
}

export async function traiter(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return repondre(req, 204, null);
  if (req.method !== "POST") return repondre(req, 405, "methode_refusee");
  if (!ORIGINES.includes(req.headers.get("Origin") || "")) return repondre(req, 403, "origine_refusee");

  const brut = await req.text();
  if (brut.length > TAILLE_MAX_CORPS) return repondre(req, 413, "trop_long");
  let corps: unknown = null;
  try {
    corps = JSON.parse(brut);
  } catch {
    // Corps illisible : refusé par lireDemande.
  }
  const lecture = lireDemande(corps);
  if (!lecture.ok) return repondre(req, 400, lecture.code);

  if (tropPourCetteAdresse(ipDuClient(req.headers) || "inconnue") || tropEnTout("total")) {
    console.warn("[demande-demo] limite de débit atteinte");
    return repondre(req, 429, "trop_de_demandes");
  }

  const cle = Deno.env.get("RESEND_API_KEY") || "";
  const expediteur = Deno.env.get("MDH_PLATFORM_FROM_EMAIL") || "";
  if (!cle || !expediteur) {
    console.error("[demande-demo] RESEND_API_KEY ou MDH_PLATFORM_FROM_EMAIL absent");
    return repondre(req, 500, "envoi_non_configure");
  }

  const { subject, html } = composerMail(lecture.demande, escapeHtml);
  const envoi = await sendResendEmail(cle, {
    from: expediteur,
    to: [DESTINATAIRE],
    replyTo: adresseReponse(lecture.demande.contact),
    subject,
    html,
    idempotencyKey: await cleDuJour(lecture.demande),
  });
  if (!envoi.ok) {
    console.error("[demande-demo] envoi refusé", envoi.status);
    return repondre(req, 502, "envoi_refuse");
  }
  return repondre(req, 200, null);
}

if (import.meta.main) Deno.serve(traiter);
