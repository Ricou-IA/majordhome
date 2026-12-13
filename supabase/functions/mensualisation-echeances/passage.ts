// supabase/functions/mensualisation-echeances/passage.ts
// ============================================================================
// Un passage de la tâche planifiée des prélèvements de la mensualisation (Stripe), sans dépendance réelle : la base,
// Stripe et l'e-mail sont injectés (tests : passage.test.ts ; branchement réel : index.ts).
// Passage à Stripe : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md
//
// C'est la SEULE partie du système qui crée un prélèvement. Règle : ne jamais prélever deux fois une échéance, ni
// prélever une échéance qui ne devrait pas l'être. Dans le doute, l'échéance est rendue (« panne ») pour un passage
// suivant, avec la même clé d'idempotence.
//
//   1. Hors d'un jour ouvré de Paris à 7 h ou 8 h (passageOuvert) et sans `force` ⇒ rien, aucune RPC. `force` ignore
//      l'horaire ; un jour non ouvré, il ne vaut que pour le mode essai (une organisation en mode réel est écartée).
//   2. Échéances prises une à une (mensualisation_echeances_prendre : bail de 30 minutes, tentatives + 1, organisations
//      écartées exclues), tant que le budget de temps et le lot le permettent :
//      - Stripe de l'organisation (lu une fois par organisation ; null = non configuré ou désactivé) et mode de la
//        mensualisation égal à celui de la clé ; sinon panne et l'organisation est écartée pour le passage ;
//      - échéance bien formée, due et en retard de 10 jours au plus (la base le garantit déjà) ; sinon panne ;
//      - échéance déjà prise une fois (tentatives ≠ 1) : les paiements du client (créés depuis 5 jours avant la date
//        prévue) sont relus chez Stripe AVANT toute création (Stripe oublie la clé d'idempotence au bout d'environ
//        24 h). Celui qui porte la métadonnée de l'échéance est rattaché ; liste en échec, incomplète ou ambiguë ⇒
//        panne, jamais de création à l'aveugle ;
//      - sinon, l'échéance et sa mensualisation sont relues juste avant l'appel (toujours prévue, mensualisation
//        active ou en défaut), puis un paiement hors session, clé `mens-echeance-<id>` ;
//      - issue notée (mensualisation_echeance_noter). Réponse incertaine (réseau, délai, 5xx, 429, 409, réponse
//        invalide, erreur hors 402) ⇒ panne, jamais un refus : seul un 402 portant un paiement est un refus. Si la note
//        révèle que l'échéance ou la mensualisation était close entre-temps, le paiement est journalisé et signalé au
//        bureau dans l'alerte de ce passage ;
//      - coupe-circuit PAR ORGANISATION : 3 pannes INCERTAINES de Stripe d'affilée ⇒ organisation écartée pour le passage
//        (les autres continuent).
//   3. Dans le budget : échéances à signaler (3 jours de retard ; plus de 10 jours ⇒ blocage ; contrat clos ; prélèvement
//      soumis sans nouvelle depuis plus de 14 jours) et paiements inattendus,
//      un e-mail par organisation, clé d'idempotence tirée des identifiants ; notées seulement si l'envoi a réussi.
// ============================================================================

import {
  descriptionEcheance, estJourOuvre, issuePrelevement, jourDeParis, passageOuvert, RETARD_ALERTE_JOURS,
  RETARD_BLOCAGE_JOURS,
} from "../_shared/mensualisation.js";
import { jsonResponse, requireSharedSecret } from "../_shared/auth.ts";
import type { StripeClient, StripeMode } from "../_shared/stripe.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

/** Réponse d'une RPC (forme de supabase-js). */
export type Rep<T> = { data: T | null; error: unknown };

/** Ligne rendue par mensualisation_echeances_prendre. */
export interface EcheancePrise {
  id: string;
  org_id: string;
  mensualisation_id: string;
  contract_id: string;
  contract_number: string | null;
  annee: number;
  rang: number;
  nb_echeances: number;
  date_prevue: string;
  montant_centimes: number;
  tentatives: number;
  stripe_customer_id: string;
  stripe_payment_method_id: string;
  stripe_mandate_id: string;
  stripe_livemode: boolean;
  payment_method_configuration: string | null;
}

/**
 * Ligne rendue par mensualisation_echeances_a_signaler (motif retard, blocage, contrat_clos ou soumise_sans_issue), ou
 * paiement parti pour une échéance close entre la prise et la note (motif paiement_inattendu, construit par le passage).
 */
export interface EcheanceASignaler {
  id: string;
  org_id: string;
  motif: "retard" | "blocage" | "contrat_clos" | "soumise_sans_issue" | "paiement_inattendu";
  retard_jours: number;
  rang: number;
  nb_echeances: number;
  date_prevue: string;
  montant_centimes: number;
  contract_number: string | null;
  client_nom: string | null;
  tentatives: number;
  derniere_cause: string | null;
}

export interface DepsPassage {
  /** `exclureOrgs` : organisations écartées pour ce passage (p_exclure_orgs). */
  prendre(
    aujourdhui: string,
    retardMaxJours: number,
    exclureOrgs: string[],
  ): Promise<Rep<{ ok: boolean; echeance: EcheancePrise | null }>>;
  noter(echeanceId: string, payload: { issue: string; payment_intent_id?: string; cause?: string | null }): Promise<Rep<Json>>;
  aSignaler(aujourdhui: string, retardAlerte: number, retardBlocage: number): Promise<Rep<{ ok: boolean; echeances: EcheanceASignaler[] }>>;
  /**
   * Relecture juste avant la création : l'échéance est-elle toujours `prevue`, sans paiement, d'une mensualisation
   * active ou en défaut ? null (ou exception) si la lecture échoue.
   */
  verifier(echeanceId: string): Promise<{ prelevable: boolean } | null>;
  /** Client Stripe de l'organisation ; null si Stripe est désactivé ou mal configuré. Lu une fois par organisation. */
  stripe(orgId: string): Promise<{ client: StripeClient; mode: StripeMode } | null>;
  /**
   * Rend vrai si l'e-mail est parti ; "sans_destinataire" si l'organisation n'a ni adresse de réponse ni contact
   * (journalisé et compté à part : personne ne peut être prévenu tant qu'on ne la règle pas).
   */
  envoyerAlerte(orgId: string, echeances: EcheanceASignaler[], idempotencyKey: string): Promise<boolean | "sans_destinataire">;
  /** Journal : des codes et des identifiants seulement. */
  journal?: (code: string, details: Record<string, string>) => void;
  maintenant?: () => Date;
  /** Durée au-delà de laquelle plus rien n'est entrepris (prise ou alerte). Défaut 80 000 ms. */
  budgetMs?: number;
  /** Nombre maximal d'échéances prises par passage. Défaut 100. */
  lotMax?: number;
}

export interface Bilan {
  ouvert: boolean;
  erreur: boolean;
  prises: number;
  soumises: number;
  echouees: number;
  pannes: number;
  signalees: number;
  /** Échéances à signaler restées sans e-mail faute d'adresse d'alerte dans l'organisation (I5). */
  sans_destinataire: number;
  /** Organisations écartées pendant le passage (configuration, coupe-circuit, mode réel un jour non ouvré). */
  ecartees: number;
  arret: "ferme" | "fini" | "budget" | "lot";
}

const BUDGET_MS = 80_000;
const LOT_MAX = 100;
const PANNES_INCERTAINES_MAX = 3;
const JOUR_MS = 86_400_000;
/** Marge de la relecture des paiements du client : créés depuis 5 jours avant la date prévue. */
const MARGE_LISTE_JOURS = 5;

/** Pannes de réglage de l'organisation : elle est écartée pour le reste du passage dès la première. */
const CAUSES_CONFIGURATION = new Set(["stripe_non_configure", "mode_different", "hors_jour_ouvre"]);

type Issue =
  | { issue: "soumise" | "echouee"; payment_intent_id: string; cause: string | null }
  | { issue: "panne"; cause: string; incertaine?: boolean };

const panne = (cause: string, incertaine = false): Issue => ({ issue: "panne", cause, incertaine });

const texte = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Jours entre deux dates 'AAAA-MM-JJ' (b − a). */
function joursEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / JOUR_MS);
}

/** Échéance utilisable telle quelle pour un appel à Stripe. */
function echeanceBienFormee(e: EcheancePrise): boolean {
  return texte(e.org_id) && texte(e.mensualisation_id) && texte(e.stripe_customer_id) && texte(e.stripe_payment_method_id) &&
    texte(e.stripe_mandate_id) && typeof e.stripe_livemode === "boolean" &&
    typeof e.payment_method_configuration === "string" && /^pmc_[A-Za-z0-9]+$/.test(e.payment_method_configuration) &&
    Number.isSafeInteger(e.montant_centimes) && e.montant_centimes > 0 &&
    Number.isInteger(e.annee) && Number.isInteger(e.rang) && Number.isInteger(e.nb_echeances) &&
    typeof e.date_prevue === "string" && DATE.test(e.date_prevue);
}

/** Échec Stripe dont l'issue est inconnue ou passagère (réseau, délai, 5xx, 429, réponse invalide). */
function echecIncertain(r: Json): boolean {
  const status = Number.isInteger(r?.status) ? r.status : 0;
  const code = r?.code;
  return code === "reseau" || code === "reponse_invalide" || code === "api_error" || code === "rate_limit" ||
    status >= 500 || status === 429;
}

/**
 * Seul un 402 portant un paiement est un refus certain. Tout le reste (réseau, délai, 5xx, 429, 409, réponse
 * invalide, erreur de requête) est incertain ou sans paiement : panne, l'échéance revient au passage suivant.
 */
function issueDeLaReponse(r: Json): Issue {
  if (r?.ok === true) {
    const id = r.data?.id;
    const statut = r.data?.status;
    if (!texte(id) || !texte(statut)) return panne("reponse_invalide", true);
    const { issue, cause } = issuePrelevement({ ok: true, status: 200, code: null, statutPaiement: statut, paymentIntentId: id });
    return { issue, payment_intent_id: id, cause } as Issue;
  }
  if (r?.ok === false && r.status === 402 && texte(r.paymentIntentId)) {
    const { cause } = issuePrelevement({
      ok: false, status: 402, code: r.code, statutPaiement: null, paymentIntentId: r.paymentIntentId,
    });
    return { issue: "echouee", payment_intent_id: r.paymentIntentId, cause: cause ?? null };
  }
  const status = Number.isInteger(r?.status) ? r.status : 0;
  return panne(texte(r?.code) ? r.code : `http_${status}`, echecIncertain(r));
}

/** Exécute une dépendance ; une exception devient `null` (jamais propagée hors du passage). */
async function sur<T>(f: () => Promise<T>): Promise<T | null> {
  try {
    return await f();
  } catch {
    return null;
  }
}

/** Clé d'idempotence de l'alerte : `mens-alerte-<org>-<16 premiers caractères du SHA-256 des identifiants triés>`. */
export async function cleAlerte(orgId: string, echeances: Array<{ id: string }>): Promise<string> {
  const ids = echeances.map((e) => e.id).sort().join(",");
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ids)));
  const hex = Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
  return `mens-alerte-${orgId}-${hex.slice(0, 16)}`;
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function montant(centimes: number): string {
  const c = Math.max(0, Math.round(Number(centimes) || 0));
  const euros = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${euros},${String(c % 100).padStart(2, "0")} €`;
}

function dateCourte(date: string): string {
  const [, m, j] = String(date).split("-").map(Number);
  if (!m || !j || m < 1 || m > 12) return String(date);
  return `${j === 1 ? "1er" : j} ${MOIS[m - 1]}`;
}

/** Causes notées (derniere_cause) dites au bureau, en clair, sans nommer d'entreprise. */
const CAUSES_EN_CLAIR: Record<string, string> = {
  reseau: "prestataire de paiement injoignable",
  exception: "pas de réponse du prestataire de paiement",
  api_error: "erreur chez le prestataire de paiement",
  rate_limit: "trop de demandes envoyées au prestataire de paiement",
  reponse_invalide: "réponse incomplète du prestataire de paiement",
  idempotency_key_in_use: "demande déjà en cours chez le prestataire de paiement",
  stripe_non_configure: "paiement en ligne désactivé ou non configuré",
  mode_different: "mandat signé dans un autre mode (essai ou réel) que celui réglé",
  hors_jour_ouvre: "lancement manuel un jour non ouvré",
  liste_indisponible: "vérification des prélèvements déjà faits impossible",
  liste_incomplete: "vérification des prélèvements déjà faits impossible",
  echeance_invalide: "échéance incomplète (mandat ou réglage manquant)",
  hors_fenetre: "hors de la période de prélèvement",
  plus_prelevable: "échéance ou mensualisation close",
  verification_impossible: "état de l’échéance illisible",
};

function causeEnClair(cause: string | null): string | null {
  if (!texte(cause)) return null;
  const c = cause.trim();
  if (c === "paiements_multiples") {
    return "ATTENTION : deux prélèvements trouvés chez le prestataire de paiement pour cette même échéance, à vérifier et à rembourser";
  }
  if (CAUSES_EN_CLAIR[c]) return `cause : ${CAUSES_EN_CLAIR[c]}`;
  if (/^http_5\d\d$/.test(c)) return `cause : ${CAUSES_EN_CLAIR.api_error}`;
  if (c === "http_429") return `cause : ${CAUSES_EN_CLAIR.rate_limit}`;
  return `cause : code technique ${c}`;
}

/**
 * Une ligne de {{LIGNES}} (texte brut : l'appelant l'échappe) :
 * « CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 19 jours de retard, non prélevée », suivie de la
 * cause en clair si elle est notée.
 */
export function ligneAlerte(e: EcheanceASignaler): string {
  const tete = [
    texte(e.contract_number) ? e.contract_number.trim() : null,
    texte(e.client_nom) ? e.client_nom.trim() : null,
    `échéance ${e.rang}/${e.nb_echeances} du ${dateCourte(e.date_prevue)}, ${montant(e.montant_centimes)}`,
  ];
  if (e.motif === "paiement_inattendu") {
    return [...tete, "prélèvement envoyé alors que l’échéance ou la mensualisation venait d’être close : à vérifier, et à rembourser si besoin"]
      .filter(Boolean).join(" — ");
  }
  if (e.motif === "contrat_clos") {
    return [...tete, "contrat clos : prélèvement suspendu, à régler avec le client"].filter(Boolean).join(" — ");
  }
  const n = Number(e.retard_jours);
  if (e.motif === "soumise_sans_issue") {
    return [
      ...tete,
      `prélèvement envoyé, sans nouvelle du prestataire de paiement depuis ${n} jour${Math.abs(n) > 1 ? "s" : ""} : à vérifier dans son tableau de bord`,
    ].filter(Boolean).join(" — ");
  }
  const retard = `${n} jour${Math.abs(n) > 1 ? "s" : ""} de retard`;
  const suite = e.motif === "blocage" ? "non prélevée" : "nouvelle tentative au prochain passage";
  return [...tete, `${retard}, ${suite}`, causeEnClair(e.derniere_cause)].filter(Boolean).join(" — ");
}

/** Motif rendu par la base ⇒ issue notée une fois l'e-mail parti (chaque alerte n'est envoyée qu'une fois). */
const NOTE_ALERTE = {
  retard: "alerte_retard",
  blocage: "alerte_blocage",
  contrat_clos: "alerte_contrat_clos",
  soumise_sans_issue: "alerte_soumise",
} as const;

const repOk = (r: Rep<Json> | null): boolean => !!r && !r.error && r.data?.ok === true;

export async function executerPassage(deps: DepsPassage, opts: { force?: boolean } = {}): Promise<Bilan> {
  const maintenant = deps.maintenant ?? (() => new Date());
  const budgetMs = deps.budgetMs ?? BUDGET_MS;
  const lotMax = deps.lotMax ?? LOT_MAX;
  const journal = (code: string, details: Record<string, string>) => {
    try {
      deps.journal?.(code, details);
    } catch { /* le journal ne bloque jamais */ }
  };
  const debut = maintenant().getTime();
  const horsBudget = () => maintenant().getTime() - debut >= budgetMs;
  const bilan: Bilan = {
    ouvert: true, erreur: false, prises: 0, soumises: 0, echouees: 0, pannes: 0, signalees: 0, sans_destinataire: 0, ecartees: 0, arret: "fini",
  };

  const instant = maintenant();
  if (!passageOuvert(instant)) {
    if (opts.force !== true) return { ...bilan, ouvert: false, arret: "ferme" };
  }
  // Forcé un jour non ouvré : mode essai seulement.
  const essaiSeulement = !passageOuvert(instant) && !estJourOuvre(jourDeParis(instant));

  // Stripe lu une fois par organisation (la promesse est gardée : deux échéances de la même organisation partagent la lecture).
  const clients = new Map<string, Promise<{ client: StripeClient; mode: StripeMode } | null>>();
  const stripeDe = (orgId: string) => {
    if (!clients.has(orgId)) clients.set(orgId, sur(() => deps.stripe(orgId)));
    return clients.get(orgId)!;
  };
  const ecartees = new Set<string>();
  const incertainesDeSuite = new Map<string, number>();
  const inattendus: EcheanceASignaler[] = [];

  async function prelever(e: EcheancePrise, aujourdhui: string): Promise<Issue> {
    if (!echeanceBienFormee(e)) return panne("echeance_invalide");
    const retard = joursEntre(e.date_prevue, aujourdhui);
    // Pas encore due, ou plus de 10 jours de retard : jamais prélevée toute seule (la base le garantit déjà).
    if (!(retard >= 0 && retard <= RETARD_BLOCAGE_JOURS)) return panne("hors_fenetre");

    const s = await stripeDe(e.org_id);
    if (!s) return panne("stripe_non_configure");
    if (e.stripe_livemode !== (s.mode === "live")) return panne("mode_different");
    if (essaiSeulement && s.mode === "live") return panne("hors_jour_ouvre");

    // Déjà prise une fois (tentatives ≠ 1, y compris absente) : relire les paiements du client avant toute création.
    if (e.tentatives !== 1) {
      const creeDepuis = Date.parse(`${e.date_prevue}T00:00:00Z`) / 1000 - MARGE_LISTE_JOURS * 86_400;
      const l: Json = await sur(() => s.client.listerPaiementsClient(e.stripe_customer_id, { creeDepuis }));
      if (!l) return panne("exception", true);
      if (l.ok !== true) return panne(texte(l.code) ? l.code : "liste_indisponible", echecIncertain(l));
      if (l.data?.complet !== true || !Array.isArray(l.data?.paiements)) return panne("liste_incomplete");
      const trouves = l.data.paiements.filter((p: Json) => p?.echeanceId === e.id);
      if (trouves.length > 1) return panne("paiements_multiples");
      if (trouves.length === 1) return issueDeLaReponse({ ok: true, data: { id: trouves[0].id, status: trouves[0].status } });
    }

    // Juste avant la création : l'échéance et sa mensualisation sont-elles toujours prélevables (résiliation) ?
    const v = await sur(() => deps.verifier(e.id));
    if (!v || typeof v.prelevable !== "boolean") return panne("verification_impossible");
    if (!v.prelevable) return panne("plus_prelevable");

    // Rien d'autre que la ligne prise n'entre dans l'appel.
    const r = await sur(() =>
      s.client.creerPaiement({
        customerId: e.stripe_customer_id,
        paymentMethodId: e.stripe_payment_method_id,
        mandateId: e.stripe_mandate_id,
        paymentMethodConfiguration: e.payment_method_configuration as string,
        montantCentimes: e.montant_centimes,
        description: descriptionEcheance({ annee: e.annee, rang: e.rang, nbEcheances: e.nb_echeances, numeroContrat: e.contract_number }),
        metadata: { org_id: e.org_id, mensualisation_id: e.mensualisation_id, echeance_id: e.id },
        idempotencyKey: `mens-echeance-${e.id}`,
      })
    );
    // Une exception : la requête a pu partir, résultat inconnu ⇒ panne (la prochaine prise relira la liste).
    if (!r) return panne("exception", true);
    return issueDeLaReponse(r);
  }

  const ecarter = (orgId: string, cause: string) => {
    if (ecartees.has(orgId)) return;
    ecartees.add(orgId);
    bilan.ecartees += 1;
    journal("organisation_ecartee", { org_id: orgId, cause });
  };

  for (;;) {
    if (bilan.prises >= lotMax) {
      bilan.arret = "lot";
      break;
    }
    if (horsBudget()) {
      bilan.arret = "budget";
      break;
    }
    const aujourdhui = jourDeParis(maintenant()) as string;
    const rep = await sur(() => deps.prendre(aujourdhui, RETARD_BLOCAGE_JOURS, [...ecartees]));
    if (!repOk(rep)) {
      bilan.erreur = true;
      bilan.arret = "fini";
      break;
    }
    const e = rep!.data!.echeance;
    if (!e) {
      bilan.arret = "fini";
      break;
    }
    if (!texte(e.id)) {
      // Ligne prise mais inidentifiable : rien ne peut être noté, on s'arrête.
      bilan.erreur = true;
      bilan.arret = "fini";
      break;
    }
    bilan.prises += 1;

    const issue = await prelever(e, aujourdhui);
    const org = texte(e.org_id) ? e.org_id : "";
    if (issue.issue === "soumise") bilan.soumises += 1;
    else if (issue.issue === "echouee") bilan.echouees += 1;
    else bilan.pannes += 1;

    // Coupe-circuit par organisation.
    if (org) {
      if (issue.issue === "panne" && CAUSES_CONFIGURATION.has(issue.cause)) {
        ecarter(org, issue.cause);
      } else if (issue.issue === "panne" && issue.incertaine) {
        const n = (incertainesDeSuite.get(org) ?? 0) + 1;
        incertainesDeSuite.set(org, n);
        if (n >= PANNES_INCERTAINES_MAX) ecarter(org, "pannes_incertaines");
      } else if (issue.issue !== "panne") {
        incertainesDeSuite.set(org, 0);
      }
    }

    // Note en échec : on continue (le webhook posera le paiement ; la prochaine prise le retrouvera par la liste).
    const payload = issue.issue === "panne" ? { issue: "panne", cause: issue.cause } : issue;
    const note = await sur(() => deps.noter(e.id, payload));
    if (!repOk(note)) bilan.erreur = true;

    // Paiement parti alors que l'échéance ou la mensualisation venait d'être close : journal et alerte du bureau.
    if (issue.issue === "soumise" && repOk(note)) {
      const d = note!.data;
      const close = d.effet === "echeance_plus_prevue" ||
        (texte(d.mensualisation_etat) && !["active", "en_defaut", "terminee"].includes(d.mensualisation_etat));
      if (close) {
        journal("paiement_sur_echeance_close", { echeance_id: e.id, org_id: org, payment_intent_id: issue.payment_intent_id });
        inattendus.push({
          id: e.id, org_id: org, motif: "paiement_inattendu", retard_jours: joursEntre(e.date_prevue, aujourdhui), rang: e.rang,
          nb_echeances: e.nb_echeances, date_prevue: e.date_prevue, montant_centimes: e.montant_centimes,
          contract_number: e.contract_number, client_nom: null, tentatives: e.tentatives, derniere_cause: null,
        });
      }
    }
  }

  // Alertes au bureau : un e-mail par organisation, dans le budget.
  if (horsBudget()) {
    bilan.arret = "budget";
    for (const x of inattendus) journal("alerte_non_envoyee", { echeance_id: x.id, org_id: x.org_id });
    return bilan;
  }
  const aujourdhui = jourDeParis(maintenant()) as string;
  const rep = await sur(() => deps.aSignaler(aujourdhui, RETARD_ALERTE_JOURS, RETARD_BLOCAGE_JOURS));
  const aSignaler: EcheanceASignaler[] = [];
  if (!repOk(rep) || !Array.isArray(rep!.data!.echeances)) {
    bilan.erreur = true;
  } else {
    for (const e of rep!.data!.echeances) {
      if (texte(e?.id) && texte(e?.org_id) && Object.hasOwn(NOTE_ALERTE, e.motif)) aSignaler.push(e);
    }
  }
  const parOrg = new Map<string, EcheanceASignaler[]>();
  for (const e of [...aSignaler, ...inattendus]) {
    if (!parOrg.has(e.org_id)) parOrg.set(e.org_id, []);
    parOrg.get(e.org_id)!.push(e);
  }
  for (const [orgId, liste] of parOrg) {
    if (horsBudget()) {
      bilan.arret = "budget";
      for (const x of liste) if (x.motif === "paiement_inattendu") journal("alerte_non_envoyee", { echeance_id: x.id, org_id: orgId });
      continue;
    }
    const cle = await cleAlerte(orgId, liste);
    const envoye = await sur(() => deps.envoyerAlerte(orgId, liste, cle));
    if (envoye === "sans_destinataire") {
      // Personne à prévenir : code explicite au journal et compte au bilan (rien n'est noté, l'alerte repartira dès
      // qu'une adresse de réponse ou de contact sera réglée).
      journal("alerte_sans_destinataire", { org_id: orgId, echeances: String(liste.length) });
      bilan.sans_destinataire += liste.length;
    }
    if (envoye !== true) {
      // Rien n'est noté : les alertes de retard et de blocage repartent au passage suivant. Un paiement inattendu,
      // lui, n'est relevé qu'une fois : son alerte n'est PAS renvoyée, seule la ligne du journal en garde la trace.
      for (const x of liste) if (x.motif === "paiement_inattendu") journal("alerte_non_envoyee", { echeance_id: x.id, org_id: orgId });
      continue;
    }
    for (const e of liste) {
      if (e.motif === "paiement_inattendu") {
        bilan.signalees += 1;
        continue;
      }
      const note = await sur(() => deps.noter(e.id, { issue: NOTE_ALERTE[e.motif as keyof typeof NOTE_ALERTE] }));
      if (repOk(note)) bilan.signalees += 1;
      else bilan.erreur = true;
    }
  }
  return bilan;
}

/**
 * Requête HTTP : secret partagé d'abord (comparaison en temps constant ; secret absent de l'environnement ⇒ refus),
 * puis POST seulement. Corps `{}` ou `{ "force": true }` (force : ignore l'horaire, pour la recette à la main ; un jour
 * non ouvré, mode essai seulement). 200 `{ ok: true, …bilan }` ; 500 si une RPC a échoué.
 */
export async function traiterRequete(
  req: Request,
  o: { secret: string; lancer: (force: boolean) => Promise<Bilan> },
): Promise<Response> {
  const refus = requireSharedSecret(req, o.secret, "MDH_CRON_SECRET");
  if (refus) return refus;
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  let force = false;
  try {
    const corps = await req.json();
    force = corps?.force === true;
  } catch {
    force = false;
  }
  try {
    const b = await o.lancer(force);
    const corps = {
      ok: !b.erreur, ouvert: b.ouvert, prises: b.prises, soumises: b.soumises, echouees: b.echouees, pannes: b.pannes,
      signalees: b.signalees, sans_destinataire: b.sans_destinataire, ecartees: b.ecartees, arret: b.arret,
    };
    return jsonResponse(corps, b.erreur ? 500 : 200);
  } catch {
    return jsonResponse({ ok: false, error: "erreur_interne" }, 500);
  }
}
