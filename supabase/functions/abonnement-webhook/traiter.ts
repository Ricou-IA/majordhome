// supabase/functions/abonnement-webhook/traiter.ts
// Un appel de Stripe : signature vérifiée sur le corps brut, puis l'abonnement est RELU chez Stripe et enregistré tel
// quel. Le contenu de l'événement ne sert qu'à savoir quel abonnement relire : l'ordre d'arrivée ne compte pas.
// 500 ⇒ Stripe rejoue. Journal : identifiants et codes seulement.
import { signatureStripeValide, type StripeClient, type StripeMode } from "../_shared/stripe.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

export interface Enregistrement {
  customer: string;
  evenement: string;
  type: string;
  etat: { abonnement: string; statut: string; periode_fin: string | null; resiliation_prevue: boolean };
  luLe: string;
  payeLe: string | null;
}
export interface Deps {
  secret: string;
  mode: StripeMode | null;
  stripe: Pick<StripeClient, "lireAbonnement"> | null;
  /** Rend l'issue de la base ; lève si l'écriture échoue. */
  enregistrer(e: Enregistrement): Promise<string>;
  maintenant?: () => number;
}

const TYPES = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
]);
const TAILLE_MAX = 256 * 1024;
const journal = (m: string) => console.error(`[abonnement-webhook] ${m}`);
const repondre = (status: number, corps: Record<string, unknown>) =>
  new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
const idDe = (v: Json): string | null => (typeof v === "string" && v ? v : typeof v?.id === "string" ? v.id : null);

export async function traiterRequete(deps: Deps, req: Request): Promise<Response> {
  if (req.method !== "POST") return repondre(405, { error: "methode_non_permise" });
  if (!deps.secret || !deps.stripe || !deps.mode) {
    journal("clé Stripe ou secret du webhook absent");
    return repondre(500, { error: "non_configure" });
  }
  if (Number(req.headers.get("content-length") ?? 0) > TAILLE_MAX) return repondre(413, { error: "corps_trop_gros" });
  const brut = await req.text();
  const maintenant = deps.maintenant ?? Date.now;
  if (!(await signatureStripeValide(brut, req.headers.get("stripe-signature") ?? "", deps.secret, { maintenant }))) {
    journal("signature invalide");
    return repondre(400, { error: "signature_invalide" });
  }
  let evt: Json;
  try {
    evt = JSON.parse(brut);
  } catch {
    return repondre(400, { error: "corps_invalide" });
  }
  if (typeof evt?.id !== "string" || typeof evt?.type !== "string") return repondre(400, { error: "corps_invalide" });

  const objet = evt.data?.object;
  const facture = evt.type.startsWith("invoice.");
  const abonnementId = facture ? idDe(objet?.parent?.subscription_details?.subscription) ?? idDe(objet?.subscription) : idDe(objet);
  if (!TYPES.has(evt.type) || !abonnementId) return repondre(200, { ok: true, issue: "ignore" });
  if (evt.livemode !== (deps.mode === "live")) {
    journal(`${evt.id} : mode différent de la clé, ignoré`);
    return repondre(200, { ok: true, issue: "ignore" });
  }

  const luLe = new Date(maintenant()).toISOString(); // avant la lecture, jamais après
  const lu = await deps.stripe.lireAbonnement(abonnementId);
  if (!lu.ok) {
    journal(`${evt.id} : abonnement ${abonnementId} illisible (${lu.code})`);
    // Introuvable chez Stripe : rejouer n'y changerait rien.
    return lu.status === 404 ? repondre(200, { ok: true, issue: "introuvable" }) : repondre(500, { error: "stripe_indisponible" });
  }

  // Une facture à 0 € (mois offert) n'est pas un paiement.
  const paye = evt.type === "invoice.paid" && Number(objet?.amount_paid) > 0;
  const quand = Number(objet?.status_transitions?.paid_at ?? evt.created);
  let issue: string;
  try {
    issue = await deps.enregistrer({
      customer: lu.data.customerId,
      evenement: evt.id,
      type: evt.type,
      etat: {
        abonnement: lu.data.id,
        statut: lu.data.statut,
        periode_fin: lu.data.periodeFin,
        resiliation_prevue: lu.data.resiliationPrevue,
      },
      luLe,
      payeLe: paye && Number.isFinite(quand) ? new Date(quand * 1000).toISOString() : null,
    });
  } catch (e) {
    journal(`${evt.id} : écriture impossible (${(e as { code?: string })?.code ?? "erreur"})`);
    return repondre(500, { error: "ecriture_impossible" });
  }
  if (issue === "autre_abonnement") journal(`${evt.id} : ${abonnementId} n'est pas l'abonnement suivi du client ${lu.data.customerId}, à vérifier`);
  if (issue === "inconnu") journal(`${evt.id} : client ${lu.data.customerId} inconnu d'Arpet, ignoré`);
  return repondre(200, { ok: true, issue });
}
