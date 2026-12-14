// supabase/functions/mensualisation-echeances/recap.ts
// ============================================================================
// Récapitulatif hebdomadaire des incidents de la mensualisation : un e-mail par organisation, le lundi à 7 h de Paris
// (corps `{ "action": "recap" }` de l'edge mensualisation-echeances). Il REMPLACE l'ancienne alerte envoyée par le
// passage quotidien : le bureau reçoit une fois par semaine ce qui demande une action (prélèvement refusé, contesté,
// en retard, mandat retiré avec un reste dû), au lieu d'un message à chaque passage.
//
// Sans dépendance réelle : la base et l'e-mail sont injectés (tests : recap.test.ts ; branchement : index.ts).
//   - Organisations : celles dont Stripe est activé (lecture injectée) ; incidents : RPC mensualisation_incidents (une
//     ligne par incident, mode réglé de l'organisation seulement).
//   - La tâche planifiée tire à 5 h et à 6 h UTC le lundi ; l'edge n'envoie que s'il est 7 h à Paris (heureRecapOuverte),
//     donc une seule fois en hiver comme en été. `force` ignore l'heure (recette à la main).
//   - Clé d'idempotence Resend `mens-recap-<org>-<semaine ISO>` : un second appel de la même semaine ne renvoie rien.
//     Avec `force`, la clé reçoit le suffixe `-force-<minute ISO>` : un essai forcé peut repartir (autre minute), sans
//     jamais doubler le récapitulatif normal de la semaine.
//   - Trois sections, dans cet ordre : « À vérifier » (prélèvement en double, sans nouvelle de la banque, paiement à
//     vérifier : une vérification chez le prestataire de paiement), « Nouveaux cette semaine », « Toujours ouverts ».
//     Elles reprennent tous les signaux de l'ancienne alerte du passage (retard, blocage, contrat clos, soumise sans
//     nouvelle, paiement inattendu). L'e-mail part dès qu'une des trois est non vide.
//   - Aucun code du prestataire de paiement dans l'e-mail : huit motifs en clair (motifIncident). Tout texte venu de
//     la base est échappé. Au plus 50 lignes par section, puis « et N autres ».
// ============================================================================

import {
  classerIncidents, heureRecapOuverte, JOURS_PAIEMENT_A_VERIFIER, jourDeParis, MOTIFS_A_VERIFIER, motifIncident, objetRecap,
  RETARD_ALERTE_JOURS, RETARD_BLOCAGE_JOURS, semaineIso,
} from "../_shared/mensualisation.js";
import { escapeHtml } from "../_shared/mail.ts";

/** Réponse d'une lecture (forme de supabase-js). */
export type Rep<T> = { data: T | null; error: unknown };

/**
 * Une ligne de public.mensualisation_incidents. Les dates sont des jours de Paris ('AAAA-MM-JJ'). `depuis` : le jour où
 * la ligne est devenue un incident. Les trois booleens disent le signal de la ligne (jamais un code du prestataire).
 */
export interface IncidentLigne {
  client: string | null;
  contrat: string | null;
  rang: number | null;
  date_prevue: string | null;
  montant_centimes: number | null;
  etat_echeance: string | null;
  etat_mensualisation: string | null;
  depuis: string;
  reste_du_centimes: number | null;
  contrat_clos?: boolean;
  double_prelevement?: boolean;
  paiement_a_verifier?: boolean;
}

/** Ce que l'e-mail contient, avant habillage. `*Html` : déjà échappé, vide si la section l'est. */
export interface MailRecap {
  objet: string;
  aVerifierHtml: string;
  nouveauxHtml: string;
  ouvertsHtml: string;
  /** Toutes les lignes (à vérifier, nouveaux, ouverts), sans titre de section (ancien repère {{LIGNES}}). */
  lignesHtml: string;
  /** Nombre total d'incidents. */
  nombre: number;
}

export interface DepsRecap {
  /** Identifiants des organisations qui ont au moins une mensualisation, interrupteur Stripe coupé ou non. */
  organisations(): Promise<Rep<string[]>>;
  incidents(orgId: string): Promise<Rep<IncidentLigne[]>>;
  /** Vrai si l'e-mail est parti ; "sans_destinataire" si l'organisation n'a ni adresse de réponse ni contact. */
  envoyer(orgId: string, mail: MailRecap, idempotencyKey: string): Promise<boolean | "sans_destinataire">;
  /** Journal : des codes et des identifiants seulement. */
  journal?: (code: string, details: Record<string, string>) => void;
  maintenant?: () => Date;
}

export interface BilanRecap {
  ok: boolean;
  /** Faux : pas 7 h à Paris (et pas de `force`), rien n'a été lu. */
  ouvert: boolean;
  organisations: number;
  envoyes: number;
  sans_incident: number;
  sans_destinataire: number;
  /** Lectures ou envois en échec (ok: false). */
  erreurs: number;
}

/** Lignes affichées par section ; au-delà, « et N autres ». */
export const LIGNES_MAX = 50;

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const EURO = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const JOUR_MS = 86_400_000;

const euros = (centimes: number) => EURO.format(centimes / 100);

function joursEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / JOUR_MS);
}

function moisDe(date: string): string {
  const m = Number(String(date).split("-")[1]);
  return m >= 1 && m <= 12 ? MOIS[m - 1] : String(date);
}

/** Texte qui suit le motif de certaines lignes (échappé avec le reste de la ligne). */
const DETAIL: Record<string, string> = {
  "Prélèvement en double": "deux prélèvements ont été trouvés pour cette échéance : à vérifier, et à rembourser l’un des deux si cela se confirme",
  "Sans nouvelle de la banque": "prélèvement envoyé il y a plus de 14 jours, à vérifier dans le tableau de bord du prestataire de paiement",
  "Contrat clos": "prélèvement suspendu, à régler avec le client",
  "Paiement à vérifier": "un prélèvement est parti sur une échéance close : à vérifier et à rembourser si besoin",
};

function ajouterJours(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * JOUR_MS).toISOString().slice(0, 10);
}

interface Retenu {
  ligne: IncidentLigne;
  motif: string;
  /** Jours de retard d'une échéance prévue (0 sinon). */
  retard: number;
  /** Jour où la ligne est devenue un incident : sert à la ranger en « nouveau » ou « toujours ouvert ». */
  depuis: string;
}

/** Le motif de la ligne, ou null si ce n'est pas (ou plus) un incident. `aujourdhui` : jour de Paris. */
function retenir(ligne: IncidentLigne, aujourdhui: string): Retenu | null {
  if (typeof ligne.depuis !== "string") return null;
  const retard = ligne.etat_echeance === "prevue" && typeof ligne.date_prevue === "string"
    ? joursEntre(ligne.date_prevue, aujourdhui)
    : 0;
  // Un paiement à vérifier n'est listé que 35 jours après le jour où il a été relevé.
  const pav = ligne.paiement_a_verifier === true && joursEntre(ligne.depuis.slice(0, 10), aujourdhui) <= JOURS_PAIEMENT_A_VERIFIER;
  const motif = motifIncident({
    etatEcheance: ligne.etat_echeance, etatMensualisation: ligne.etat_mensualisation, enRetard: retard >= RETARD_ALERTE_JOURS,
    resteDuCentimes: ligne.reste_du_centimes, contratClos: ligne.contrat_clos === true,
    cause: ligne.double_prelevement === true ? "paiements_multiples" : null,
    sansNouvelle: ligne.etat_echeance === "soumise", paiementAVerifier: pav,
  });
  if (!motif) return null;
  // Une échéance en retard devient un incident le jour de ses RETARD_ALERTE_JOURS jours : « nouveau » le premier lundi où elle figure.
  const depuis = motif === "En retard" && typeof ligne.date_prevue === "string"
    ? ajouterJours(ligne.date_prevue, RETARD_ALERTE_JOURS)
    : ligne.depuis.slice(0, 10);
  return { ligne, motif, retard, depuis };
}

/** « Jeanne Martin · CTR-00457, échéance de janvier (17,75 €), Prélèvement refusé » (échappé). */
export function ligneIncident({ ligne, motif, retard }: Retenu): string {
  const qui = [ligne.client, ligne.contrat].map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean).join(" · ");
  const quoi = motif === "Mandat retiré"
    ? `Reste dû : ${euros(Number(ligne.reste_du_centimes) || 0)}`
    : typeof ligne.date_prevue === "string" && typeof ligne.montant_centimes === "number"
    ? `échéance de ${moisDe(ligne.date_prevue)} (${euros(ligne.montant_centimes)})`
    : null;
  // En retard : au-delà de RETARD_BLOCAGE_JOURS, l'échéance n'est plus prélevée toute seule.
  const fin = motif === "En retard" && retard > RETARD_BLOCAGE_JOURS
    ? `${motif}, n’est plus prélevée automatiquement`
    : DETAIL[motif] ? `${motif} : ${DETAIL[motif]}` : motif;
  return escapeHtml([qui || "Client inconnu", quoi, fin].filter(Boolean).join(", "));
}

function section(titre: string, retenus: Retenu[]): string {
  if (retenus.length === 0) return "";
  const items = retenus.slice(0, LIGNES_MAX).map((r) => `<li style="margin:0 0 4px 0">${ligneIncident(r)}</li>`).join("");
  const reste = retenus.length - LIGNES_MAX;
  const suite = reste > 0 ? `<p style="margin:0 0 16px 0">et ${reste} autre${reste > 1 ? "s" : ""}</p>` : "";
  return `<p style="margin:0 0 8px 0"><strong>${escapeHtml(titre)} (${retenus.length})</strong></p>` +
    `<ul style="margin:0 0 16px 0;padding-left:20px">${items}</ul>${suite}`;
}

/** Le plus ancien d'abord, puis par client : l'ordre ne dépend pas de celui de la base. */
const parAnciennete = (a: Retenu, b: Retenu) =>
  a.depuis.localeCompare(b.depuis) ||
  String(a.ligne.client ?? "").localeCompare(String(b.ligne.client ?? ""), "fr") ||
  String(a.ligne.contrat ?? "").localeCompare(String(b.ligne.contrat ?? ""), "fr");

/** Compose le récapitulatif d'une organisation ; null s'il n'y a rien à dire. `aujourdhui` : jour de Paris. */
export function composerRecap(lignes: IncidentLigne[], aujourdhui: string): MailRecap | null {
  const retenus = lignes.map((l) => retenir(l, aujourdhui)).filter((r): r is Retenu => r !== null);
  if (retenus.length === 0) return null;
  const aVerifier = retenus.filter((r) => (MOTIFS_A_VERIFIER as readonly string[]).includes(r.motif));
  const autres = retenus.filter((r) => !aVerifier.includes(r));
  const { nouveaux, ouverts } = classerIncidents(autres, aujourdhui) as { nouveaux: Retenu[]; ouverts: Retenu[] };
  const tri = (l: Retenu[]) => [...l].sort(parAnciennete);
  const v = tri(aVerifier), n = tri(nouveaux), o = tri(ouverts);
  return {
    objet: objetRecap({ aVerifier: v, nouveaux: n, ouverts: o }),
    aVerifierHtml: section("À vérifier", v),
    nouveauxHtml: section("Nouveaux cette semaine", n),
    ouvertsHtml: section("Toujours ouverts", o),
    lignesHtml: [...v, ...n, ...o].slice(0, LIGNES_MAX * 3).map(ligneIncident).join("<br>"),
    nombre: retenus.length,
  };
}

/**
 * Un texte enregistré avant la section « À vérifier » n'a pas de {{A_VERIFIER}} : la section est alors placée avant
 * {{NOUVEAUX}} (ou en tête), sauf si le texte utilise l'ancien {{LIGNES}} qui contient déjà toutes les lignes.
 */
export function corpsAvecAVerifier(corps: string): string {
  if (corps.includes("{{A_VERIFIER}}") || corps.includes("{{LIGNES}}")) return corps;
  return corps.includes("{{NOUVEAUX}}") ? corps.replace("{{NOUVEAUX}}", "{{A_VERIFIER}}{{NOUVEAUX}}") : `{{A_VERIFIER}}${corps}`;
}

/**
 * Valeurs des repères du gabarit `mensualisation_incident`. {{NOMBRE}} et {{LIGNES}} sont les repères de l'ancienne alerte :
 * un texte enregistré par l'entreprise avant le récapitulatif les contient encore, il ne doit jamais partir avec un repère brut.
 */
export function valeursRecap(m: MailRecap): Record<string, string> {
  return {
    "{{OBJET}}": m.objet,
    "{{A_VERIFIER}}": m.aVerifierHtml,
    "{{NOUVEAUX}}": m.nouveauxHtml,
    "{{OUVERTS}}": m.ouvertsHtml,
    "{{NOMBRE}}": String(m.nombre),
    "{{LIGNES}}": m.lignesHtml,
  };
}

/**
 * Clé d'idempotence Resend : `mens-recap-<org>-<semaine ISO>`. `force` : suffixe `-force-<minute ISO>` pour qu'un essai
 * à la main puisse repartir (autre minute), sans masquer ni doubler l'envoi normal de la semaine.
 */
/**
 * Identifiants d'organisations lus dans la réponse de `mensualisation_organisations` (un tableau de chaînes) : sans doublon,
 * sans valeur vide ; null si la réponse n'est pas un tableau (lecture à traiter comme une erreur, jamais comme « aucune »).
 * Les organisations dont Stripe est coupé en font partie : des prélèvements déjà partis y restent à suivre.
 */
export function identifiantsOrganisations(donnees: unknown): string[] | null {
  if (!Array.isArray(donnees)) return null;
  return [...new Set(donnees.filter((x): x is string => typeof x === "string" && x.trim() !== ""))];
}

export function cleRecap(orgId: string, jour: string, instant: Date, force: boolean): string {
  const base = `mens-recap-${orgId}-${semaineIso(jour)}`;
  return force ? `${base}-force-${instant.toISOString().slice(0, 16)}` : base;
}

export async function recapHebdo(deps: DepsRecap, opts: { force?: boolean } = {}): Promise<BilanRecap> {
  const maintenant = deps.maintenant ?? (() => new Date());
  const journal = (code: string, details: Record<string, string>) => {
    try {
      deps.journal?.(code, details);
    } catch { /* le journal ne bloque jamais */ }
  };
  const bilan: BilanRecap = {
    ok: true, ouvert: true, organisations: 0, envoyes: 0, sans_incident: 0, sans_destinataire: 0, erreurs: 0,
  };
  const instant = maintenant();
  const force = opts.force === true;
  if (!force && !heureRecapOuverte(instant)) return { ...bilan, ouvert: false };
  const jour = jourDeParis(instant) as string;

  let orgs: Rep<string[]>;
  try {
    orgs = await deps.organisations();
  } catch {
    orgs = { data: null, error: true };
  }
  if (orgs.error || !Array.isArray(orgs.data)) {
    journal("recap_organisations_illisibles", {});
    return { ...bilan, ok: false, erreurs: 1 };
  }

  for (const orgId of orgs.data) {
    bilan.organisations += 1;
    let rep: Rep<IncidentLigne[]>;
    try {
      rep = await deps.incidents(orgId);
    } catch {
      rep = { data: null, error: true };
    }
    if (rep.error || !Array.isArray(rep.data)) {
      journal("recap_incidents_illisibles", { org_id: orgId });
      bilan.erreurs += 1;
      continue;
    }
    const mail = composerRecap(rep.data, jour);
    if (!mail) {
      bilan.sans_incident += 1;
      continue;
    }
    let envoye: boolean | "sans_destinataire";
    try {
      envoye = await deps.envoyer(orgId, mail, cleRecap(orgId, jour, instant, force));
    } catch {
      envoye = false;
    }
    if (envoye === "sans_destinataire") {
      journal("recap_sans_destinataire", { org_id: orgId });
      bilan.sans_destinataire += 1;
    } else if (envoye === true) {
      bilan.envoyes += 1;
    } else {
      journal("recap_non_envoye", { org_id: orgId });
      bilan.erreurs += 1;
    }
  }
  bilan.ok = bilan.erreurs === 0;
  return bilan;
}
