// supabase/functions/mensualisation/accepter.ts
// Action `accept` : le client donne son nom et son accord sur l'offre qu'il a vue ; l'edge enregistre l'accord
// et l'envoie sur le parcours de mandat hébergé par GoCardless.
//
// Rien du montant ni de l'échéancier ne vient de la requête : l'offre est recalculée ici, son empreinte comparée
// à celle que la page a reçue (différente ⇒ offre_modifiee), et la base revérifie le montant sous verrou.
// Rejouée (double clic, retour arrière) : la base rend la même ligne (`reprise`) ; les clés d'idempotence
// GoCardless dérivent de cette ligne (`br-<id>`, `flow-<id>`) : jamais une seconde demande de mandat.
import { getAdminClient } from "../_shared/auth.ts";
import { urlParcoursSure } from "../_shared/mensualisation.js";
import { clientGocardlessOrg } from "../_shared/mensualisationFinaliser.ts";
import { ipDuClient } from "../devis-accord/gardes.js";
import { chargerContexte, evaluer, jeton, journal, type Json, refuser, reussir, tropDeRequetes, APP_URL } from "./commun.ts";
import { codePublicRpc, validerAccept } from "./gardes.js";

const SEPT_JOURS_MS = 7 * 24 * 3600 * 1000;

/** Adresse du parcours relue en base après un conflit d'idempotence (parcours déjà créé pour cette ligne). */
async function parcoursEnregistre(contractId: string, mensualisationId: string): Promise<string | null> {
  const { ctx } = await chargerContexte(contractId);
  const m = ctx?.mensualisation;
  if (!m || m.id !== mensualisationId || m.etat !== "en_attente_mandat") return null;
  return urlParcoursSure(m.gc_flow_url) ? String(m.gc_flow_url) : null;
}

export async function actionAccepter(req: Request, body: Record<string, unknown>): Promise<Response> {
  const token = String(body.token || "");
  const v = await jeton.verifier(token);
  if (!v.ok) return refuser(req, v.error, v.status);
  if (tropDeRequetes(`accept:${v.id}`)) return refuser(req, "too_many_requests");
  const saisie = validerAccept(body) as { ok: true; valeur: { nom: string; empreinte: string } } | { ok: false; code: string };
  if (!saisie.ok) return refuser(req, saisie.code);

  const { ctx, erreur } = await chargerContexte(v.id);
  if (erreur) return refuser(req, "erreur_interne");
  if (!ctx) return refuser(req, "contrat_inactif");

  const ev = await evaluer(ctx);
  if (ev.etat === "ferme") return refuser(req, ev.code_fermeture);
  if (ev.etat !== "offre" && ev.etat !== "en_attente_mandat") return refuser(req, "deja_mensualise");
  const offre = ev.offre;
  // Jamais un prélèvement d'un montant ou à des dates que le client n'a pas vus (Review Focus 3).
  if (offre.empreinte !== saisie.valeur.empreinte) return refuser(req, "offre_modifiee");

  const admin = getAdminClient();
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
    journal(`accord_enregistrer (contrat ${contrat.id})`, error.message);
    return refuser(req, "erreur_interne");
  }
  const accord = (data ?? {}) as Json;
  if (accord.ok !== true || typeof accord.id !== "string") {
    journal(`accord_enregistrer refusé (contrat ${contrat.id})`, accord.code);
    return refuser(req, codePublicRpc(accord.code));
  }
  const id = accord.id as string;

  // Même accord, parcours déjà ouvert : on le rend.
  if (accord.reprise === true && accord.flow_url) {
    if (!urlParcoursSure(accord.flow_url)) {
      journal(`parcours enregistré hors de GoCardless (mensualisation ${id})`);
      return refuser(req, "gocardless_indisponible");
    }
    return reussir(req, { authorisation_url: accord.flow_url });
  }

  const gc = await clientGocardlessOrg(admin, contrat.org_id, ctx.settings);
  if (!gc) {
    journal(`client GoCardless non configuré (organisation ${contrat.org_id})`);
    return refuser(req, "gocardless_indisponible");
  }
  const demande = await gc.creerDemandeMandat({
    metadata: { mensualisation_id: id, contract_id: String(contrat.id), org_id: String(contrat.org_id) },
    idempotencyKey: `br-${id}`,
  });
  if (!demande.ok) {
    journal(`creerDemandeMandat (mensualisation ${id})`, demande.code);
    return refuser(req, "gocardless_indisponible");
  }
  const page = `${APP_URL}/mensualisation/${token}`;
  const parcours = await gc.creerParcours({
    billingRequestId: demande.data.id,
    redirectUri: `${page}?retour=1`,
    exitUri: page,
    client: { given_name: String(client.first_name ?? "").trim(), family_name: String(client.last_name ?? "").trim(), email: String(client.email ?? "") },
    idempotencyKey: `flow-${id}`,
  });
  if (!parcours.ok) {
    // Parcours déjà créé pour cette ligne (rejeu concurrent) : son adresse a été enregistrée au premier succès.
    if (parcours.code === "idempotent_creation_conflict") {
      const url = await parcoursEnregistre(String(contrat.id), id);
      if (url) return reussir(req, { authorisation_url: url });
    }
    journal(`creerParcours (mensualisation ${id})`, parcours.code);
    return refuser(req, "gocardless_indisponible");
  }
  if (!urlParcoursSure(parcours.data.authorisation_url)) {
    journal(`parcours hors de GoCardless (mensualisation ${id})`);
    return refuser(req, "gocardless_indisponible");
  }
  const expire = Date.parse(parcours.data.expires_at);
  const expiresAt = new Date(Number.isFinite(expire) ? expire : Date.now() + SEPT_JOURS_MS).toISOString();

  const lien = await admin.rpc("mensualisation_lier_demande", {
    p_id: id,
    p_payload: {
      billing_request_id: demande.data.id, flow_id: parcours.data.id, flow_url: parcours.data.authorisation_url, flow_expires_at: expiresAt,
    },
  });
  if (lien.error || (lien.data as Json)?.ok !== true) {
    journal(`lier_demande (mensualisation ${id})`, lien.error ? lien.error.message : (lien.data as Json)?.code);
    return refuser(req, codePublicRpc(lien.error ? null : (lien.data as Json)?.code));
  }
  return reussir(req, { authorisation_url: parcours.data.authorisation_url });
}
