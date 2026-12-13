// supabase/functions/stripe-mensualisation-webhook/traiter.ts
// Un événement Stripe signé, pour l'organisation de l'adresse et son mode (test / live) :
//   1. effet = effetEvenement(événement) si livemode correspond au mode de l'organisation, sinon { cible: 'aucun' } ;
//      tout ce qui n'est pas à la mensualisation (webshop, Pennylane…) donne aussi { cible: 'aucun' } ;
//   2. stripe_apply_event(org, evenementReduit(événement), effet) : consigné une fois par (org, id), rejoué ⇒ l'effet déjà
//      décidé est rendu ; erreur de la base ⇒ échec (500 : Stripe rejoue) ;
//   3. effet `finaliser` (premier passage comme rejeu) ⇒ finaliser(mensualisation_id) ;
//   4. `paiement_different` ⇒ journal explicite ; 5. tout le reste ⇒ réussi.
// Journal : identifiants et codes seulement.
import { effetEvenement, evenementReduit } from "../_shared/mensualisation.js";
import type { Json } from "./requete.ts";

export type Rep<T> = { data: T | null; error: { code?: string } | null };

export interface ResultatFinaliserWebhook {
  ok: boolean;
  etat: string;
  code?: string;
  confirmation_envoyee?: boolean;
  confirmation_possible?: boolean;
  /** Refus qui ne changera jamais : rejouer est inutile. */
  durable?: boolean;
}

export interface DepsEvenement {
  appliquer(
    org: string,
    evenement: Json,
    effet: Json,
  ): Promise<Rep<{ ok: boolean; nouveau: boolean; effet: string; mensualisation_id: string | null; code?: string }>>;
  finaliser(mensualisationId: string): Promise<ResultatFinaliserWebhook>;
  /** Relecture de l'interrupteur de l'organisation, après un stripe_indisponible de finaliser. */
  stripeActive(org: string): Promise<{ active: boolean; erreur: boolean }>;
}

const journal = (message: string) => console.error(`[stripe-mensualisation-webhook] ${message}`);

export async function traiterEvenement(
  deps: DepsEvenement,
  org: string,
  evenement: Json,
  mode: "test" | "live",
): Promise<{ echec: boolean; effet: string }> {
  const evtId = String(evenement?.id ?? "");
  const ref = `${org} ${evtId}`;

  // ── 1. Effet ──
  let effet: Json;
  if (evenement?.livemode === (mode === "live")) {
    effet = effetEvenement(evenement);
  } else {
    journal(`${ref} : livemode différent du mode de l'organisation (${mode}), ignoré`);
    effet = { cible: "aucun" };
  }

  // ── 2. Consigné et appliqué par la base (dédoublonnage par organisation et identifiant) ──
  let rep: Awaited<ReturnType<DepsEvenement["appliquer"]>>;
  try {
    rep = await deps.appliquer(org, evenementReduit(evenement), effet);
  } catch (e) {
    journal(`${ref} : stripe_apply_event interrompue (${e instanceof Error ? e.name : "erreur"})`);
    return { echec: true, effet: "erreur_base" };
  }
  if (rep.error) {
    // Jamais le message de la base : il peut citer une valeur de la ligne.
    journal(`${ref} : stripe_apply_event en erreur (${String(rep.error.code || "erreur_base")})`);
    return { echec: true, effet: "erreur_base" };
  }
  const d = rep.data;
  if (!d || typeof d !== "object") {
    journal(`${ref} : stripe_apply_event sans réponse`);
    return { echec: true, effet: "erreur_base" };
  }
  if (d.ok !== true) {
    const code = String(d.code ?? "reponse_invalide");
    if (code === "parametres_invalides") {
      journal(`${ref} : événement ignoré (parametres_invalides)`);
      return { echec: false, effet: "ignore" };
    }
    journal(`${ref} : stripe_apply_event refusée (${code})`);
    return { echec: true, effet: code };
  }
  const effetBase = typeof d.effet === "string" ? d.effet : "inconnu";
  const mensId = typeof d.mensualisation_id === "string" && d.mensualisation_id ? d.mensualisation_id : null;

  // ── 3. Finalisation (premier passage comme rejeu : elle est idempotente) ──
  if (effetBase === "finaliser") {
    if (!mensId) {
      journal(`${ref} : effet finaliser sans mensualisation`);
      return { echec: true, effet: effetBase };
    }
    let r: ResultatFinaliserWebhook;
    try {
      r = await deps.finaliser(mensId);
    } catch (e) {
      journal(`${ref} : finaliser ${mensId} interrompue (${e instanceof Error ? e.name : "erreur"})`);
      return { echec: true, effet: effetBase };
    }
    if (r.ok) {
      if (r.confirmation_envoyee === false) {
        if (r.confirmation_possible === false) {
          // Le client n'a pas d'adresse : l'e-mail ne partira jamais, rejouer n'y changerait rien.
          journal(`${ref} : finaliser ${mensId} active, confirmation impossible (aucune adresse)`);
          return { echec: false, effet: effetBase };
        }
        journal(`${ref} : finaliser ${mensId} active, confirmation non partie (rejouée par Stripe)`);
        return { echec: true, effet: effetBase };
      }
      return { echec: false, effet: effetBase };
    }
    const code = String(r.code ?? "inconnu");
    if (code === "mandat_incomplet") return { echec: false, effet: effetBase };
    if (r.durable === true) {
      // Ligne sans suite, session ou moyen de paiement d'un autre genre : rejouer n'y changerait rien, et 500 pendant
      // trois jours ferait désactiver par Stripe le point de réception de toute l'organisation.
      journal(`${ref} : finaliser ${mensId} : ${code} durable (état ${r.etat}), ignoré — à examiner`);
      return { echec: false, effet: effetBase };
    }
    if (code === "stripe_indisponible") {
      // Coupé par l'organisation entre-temps : rien à rejouer. Sinon panne ou réponse incertaine : Stripe rejoue.
      let s: { active: boolean; erreur: boolean };
      try {
        s = await deps.stripeActive(org);
      } catch {
        s = { active: true, erreur: true };
      }
      if (!s.erreur && s.active !== true) {
        journal(`${ref} : finaliser ${mensId} : stripe_desactive pour l'organisation, ignoré`);
        return { echec: false, effet: effetBase };
      }
      journal(`${ref} : finaliser ${mensId} : stripe_indisponible (rejouée par Stripe)`);
      return { echec: true, effet: effetBase };
    }
    journal(`${ref} : finaliser ${mensId} : ${code} (rejouée par Stripe)`);
    return { echec: true, effet: effetBase };
  }

  // ── 4. Deux paiements pour une échéance ──
  if (effetBase === "paiement_different") {
    journal(
      `${ref} : paiement_different — l'échéance de la mensualisation ${mensId ?? "?"} porte déjà un autre paiement ` +
        `que ${String(effet?.payment_intent_id ?? "?")} : deux paiements pour une échéance, à vérifier`,
    );
  }

  if (effetBase === "effet_invalide") {
    journal(`${ref} : effet_invalide — effet refusé par la base (cible ${String(effet?.cible ?? "?")}), consigné sans effet`);
  }

  // ── 5. Tout le reste ──
  return { echec: false, effet: effetBase };
}
