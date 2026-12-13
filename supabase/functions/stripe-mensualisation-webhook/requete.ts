// supabase/functions/stripe-mensualisation-webhook/requete.ts
// Réception d'un événement Stripe pour l'organisation de l'adresse (?org=<uuid core>), jamais celle du contenu.
// Ordre : corps brut lu en premier ; organisation de l'adresse ; secret du coffre ; signature (rien d'autre n'est lu
// avant qu'elle soit bonne) ; réglages Stripe de l'organisation ; JSON.parse du corps brut (jamais resérialisé) ;
// traitement. Journal : identifiants et codes seulement, jamais le corps, la signature ni un secret. Pas de CORS.
import { UUID_RE } from "../_shared/jetonLien.ts";
import { signatureStripeValide } from "../_shared/stripe.ts";

// deno-lint-ignore no-explicit-any
export type Json = any;

export interface DepsRequete {
  lireSecret(org: string): Promise<{ secret: string | null; erreur: boolean }>;
  /** settings.stripe : enabled === true, et son mode. */
  orgActive(org: string): Promise<{ active: boolean; mode: "test" | "live" | null; erreur: boolean }>;
  traiterEvenement(org: string, evenement: Json, mode: "test" | "live"): Promise<{ echec: boolean; effet: string }>;
  maintenant?: () => number;
}

/** Plafond du corps : bien au-delà d'un événement Stripe, en deçà d'un envoi abusif. */
export const TAILLE_MAX_CORPS = 256 * 1024;

const journal = (message: string) => console.error(`[stripe-mensualisation-webhook] ${message}`);

function repondre(status: number, corps: Record<string, unknown>): Response {
  return new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
}
const refuser = (status: number, error: string) => repondre(status, { ok: false, error });

/**
 * Corps brut, décodé en UTF-8 comme req.text(), lu par morceaux et abandonné dès qu'il dépasse TAILLE_MAX_CORPS
 * (null). Lève si la lecture échoue.
 */
async function lireCorps(req: Request): Promise<string | null> {
  if (!req.body) return "";
  const lecteur = req.body.getReader();
  const morceaux: Uint8Array[] = [];
  let taille = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    taille += value.byteLength;
    if (taille > TAILLE_MAX_CORPS) {
      await lecteur.cancel().catch(() => {});
      return null;
    }
    morceaux.push(value);
  }
  const tout = new Uint8Array(taille);
  let i = 0;
  for (const m of morceaux) {
    tout.set(m, i);
    i += m.byteLength;
  }
  return new TextDecoder().decode(tout);
}

export async function traiterRequete(deps: DepsRequete, req: Request): Promise<Response> {
  if (req.method === "GET" || req.method === "HEAD") return repondre(200, { ok: true });
  if (req.method !== "POST") return refuser(405, "methode_non_permise");

  // Corps brut lu en premier : c'est lui, octet pour octet, que Stripe a signé. Taille plafonnée.
  const annonce = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(annonce) && annonce > TAILLE_MAX_CORPS) return refuser(413, "corps_trop_gros");
  let lu: string | null;
  try {
    lu = await lireCorps(req);
  } catch {
    return refuser(400, "corps_invalide");
  }
  if (lu === null) return refuser(413, "corps_trop_gros");
  const corps = lu;

  let brut: string | null = null;
  try {
    brut = new URL(req.url).searchParams.get("org");
  } catch {
    brut = null;
  }
  if (!brut || !UUID_RE.test(brut)) return refuser(400, "org_invalide");
  const org = brut.toLowerCase();

  let coffre: { secret: string | null; erreur: boolean };
  try {
    coffre = await deps.lireSecret(org);
  } catch {
    coffre = { secret: null, erreur: true };
  }
  if (coffre.erreur) {
    journal(`${org} : coffre illisible`);
    return refuser(500, "erreur_interne");
  }
  if (!coffre.secret) {
    journal(`${org} : secret du webhook absent (organisation inconnue ou non configurée)`);
    return refuser(500, "secret_non_configure");
  }

  const entete = req.headers.get("stripe-signature") ?? "";
  const valide = await signatureStripeValide(corps, entete, coffre.secret, { maintenant: deps.maintenant });
  if (!valide) {
    journal(`${org} : signature invalide`);
    return refuser(400, "signature_invalide");
  }

  let reglages: { active: boolean; mode: "test" | "live" | null; erreur: boolean };
  try {
    reglages = await deps.orgActive(org);
  } catch {
    reglages = { active: false, mode: null, erreur: true };
  }
  if (reglages.erreur) {
    journal(`${org} : réglages de l'organisation illisibles`);
    return refuser(500, "erreur_interne");
  }
  if (reglages.active !== true || (reglages.mode !== "test" && reglages.mode !== "live")) {
    // 503 : Stripe rejoue ; un événement reçu pendant une coupure n'est pas perdu.
    journal(`${org} : Stripe non activé pour l'organisation`);
    return refuser(503, "non_active");
  }

  let evenement: Json;
  try {
    evenement = JSON.parse(corps);
  } catch {
    return refuser(400, "corps_invalide");
  }
  if (
    !evenement || typeof evenement !== "object" || Array.isArray(evenement) ||
    typeof evenement.id !== "string" || evenement.id === "" || typeof evenement.type !== "string" || evenement.type === ""
  ) {
    return refuser(400, "corps_invalide");
  }

  let resultat: { echec: boolean; effet: string };
  try {
    resultat = await deps.traiterEvenement(org, evenement, reglages.mode);
  } catch (e) {
    journal(`${org} ${evenement.id} : traitement interrompu (${e instanceof Error ? e.name : "erreur"})`);
    resultat = { echec: true, effet: "erreur" };
  }
  if (resultat.echec) return refuser(500, "echec");
  return repondre(200, { ok: true, effet: resultat.effet });
}
