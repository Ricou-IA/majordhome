// supabase/functions/abonnement/traiter.ts
// Trois actions de l'administrateur : `prix`, `souscrire`, `gerer`. Aucune n'enregistre un paiement : seul
// abonnement-webhook le fait. Dépendances injectées pour les essais (Stripe et base simulés).
import type { StripeClient } from "../_shared/stripe.ts";

export const CLE_PRIX = "arpet_socle_mensuel";
const VIVANTS = ["active", "trialing", "past_due", "unpaid"];
/** Stripe veut une fin d'essai à plus de 48 h : on se tient à 49 h, au bénéfice du client. */
const MARGE_ESSAI_S = 49 * 3600;

export interface Dossier {
  etat: string;
  nom: string;
  stripe_customer_id: string | null;
  fin_essai_le: string | null;
}

export interface Deps {
  stripe: Pick<
    StripeClient,
    "lirePrix" | "lireTauxTva" | "listerStatutsAbonnements" | "creerSessionAbonnement" | "creerSessionPortail" | "creerClient"
  > | null;
  lireDossier(orgId: string): Promise<Dossier | null>;
  poserClient(orgId: string, customerId: string): Promise<string>;
  /** Version des conditions de vente en vigueur ; null si aucune n'est publiée. */
  conditionsEnVigueur(): Promise<string | null>;
  /** Note l'acceptation ; faux si la version n'est plus celle en vigueur. */
  accepterConditions(orgId: string, userId: string, version: string): Promise<boolean>;
  appUrl: string;
  maintenant?: () => number;
}

export type Reponse = { status: number; corps: { data?: unknown; error?: string } };
const refus = (status: number, error: string): Reponse => ({ status, corps: { error } });

/** Secondes Unix du premier paiement ; null ⇒ tout de suite (mois offert terminé ou absent). */
export function finEssaiStripe(finEssaiLe: string | null, maintenantMs: number): number | null {
  const fin = finEssaiLe ? Date.parse(finEssaiLe) : NaN;
  if (!Number.isFinite(fin) || fin <= maintenantMs) return null;
  return Math.max(Math.floor(fin / 1000), Math.ceil(maintenantMs / 1000) + MARGE_ESSAI_S);
}

function stripeEnEchec(etape: string, r: { code: string }): Reponse {
  console.error(`[abonnement] ${etape} : ${r.code}`);
  return refus(502, "stripe_refus");
}

async function lireOffre(stripe: NonNullable<Deps["stripe"]>) {
  const prix = await stripe.lirePrix(CLE_PRIX);
  if (!prix.ok) return { echec: stripeEnEchec("prix", prix) };
  const p = prix.data;
  if (!p || p.devise !== "eur" || p.intervalle !== "month" || p.nombre !== 1 || p.montantCentimes <= 0 || !p.tauxTva) {
    console.error("[abonnement] prix absent, en double ou mal réglé dans Stripe");
    return { echec: refus(503, "prix_mal_configure") };
  }
  const taux = await stripe.lireTauxTva(p.tauxTva);
  if (!taux.ok) return { echec: stripeEnEchec("taux de TVA", taux) };
  if (!taux.data.actif || taux.data.inclus) {
    console.error("[abonnement] taux de TVA inactif ou inclus dans le prix");
    return { echec: refus(503, "prix_mal_configure") };
  }
  const ht = p.montantCentimes;
  return {
    offre: {
      prixId: p.id,
      tauxTva: p.tauxTva,
      affichage: { ht_centimes: ht, tva_pourcent: taux.data.pourcent, ttc_centimes: Math.round(ht * (1 + taux.data.pourcent / 100)) },
    },
  };
}

export async function traiter(
  deps: Deps,
  p: { action: unknown; orgId: string; userId: string; email: string | null; conditions?: string | null },
): Promise<Reponse> {
  const { stripe } = deps;
  if (!stripe) return refus(503, "non_configure");
  const retour = `${deps.appUrl}/settings/abonnement`;

  if (p.action === "prix") {
    const r = await lireOffre(stripe);
    return r.echec ?? { status: 200, corps: { data: r.offre!.affichage } };
  }

  if (p.action !== "souscrire" && p.action !== "gerer") return refus(400, "action_inconnue");
  const dossier = await deps.lireDossier(p.orgId);
  if (!dossier) return refus(404, "entreprise_introuvable");

  if (p.action === "gerer") {
    if (!dossier.stripe_customer_id) return refus(409, "sans_abonnement");
    const r = await stripe.creerSessionPortail({
      customerId: dossier.stripe_customer_id,
      returnUrl: retour,
      idempotencyKey: crypto.randomUUID(),
    });
    return r.ok ? { status: 200, corps: { data: { url: r.data.url } } } : stripeEnEchec("portail", r);
  }

  if (["client", "test", "ouvert"].includes(dossier.etat)) return refus(409, "non_concerne");
  if (dossier.etat === "abonne" || dossier.etat === "paiement_refuse") return refus(409, "deja_abonne");
  const { echec, offre } = await lireOffre(stripe);
  if (echec) return echec;

  // Pas de vente sans conditions acceptées : la trace précède toute création chez Stripe.
  const enVigueur = await deps.conditionsEnVigueur();
  if (!enVigueur) {
    console.error("[abonnement] aucune version des conditions de vente publiée");
    return refus(503, "conditions_non_publiees");
  }
  if (p.conditions !== enVigueur || !(await deps.accepterConditions(p.orgId, p.userId, enVigueur))) {
    return refus(409, "conditions_a_accepter");
  }

  let customerId = dossier.stripe_customer_id;
  if (customerId) {
    // Le webhook peut être en retard : Stripe a le dernier mot sur un abonnement déjà pris.
    const deja = await stripe.listerStatutsAbonnements(customerId);
    if (!deja.ok) return stripeEnEchec("abonnements existants", deja);
    if (deja.data.statuts.some((s) => VIVANTS.includes(s))) return refus(409, "deja_abonne");
  } else {
    if (!p.email) return refus(409, "email_manquant");
    const c = await stripe.creerClient({
      email: p.email,
      nom: dossier.nom,
      metadata: { application: "arpet", org_id: p.orgId },
      idempotencyKey: `arpet-client:${p.orgId}:${p.userId}`,
    });
    if (!c.ok) return stripeEnEchec("client", c);
    customerId = await deps.poserClient(p.orgId, c.data.id);
  }

  const session = await stripe.creerSessionAbonnement({
    customerId,
    prixId: offre!.prixId,
    tauxTva: offre!.tauxTva,
    finEssai: finEssaiStripe(dossier.fin_essai_le, (deps.maintenant ?? Date.now)()),
    successUrl: `${retour}?retour=succes`,
    cancelUrl: retour,
    metadata: { application: "arpet", org_id: p.orgId },
    idempotencyKey: crypto.randomUUID(),
  });
  return session.ok ? { status: 200, corps: { data: { url: session.data.url } } } : stripeEnEchec("page de paiement", session);
}
