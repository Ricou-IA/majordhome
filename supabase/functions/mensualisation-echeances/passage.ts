// supabase/functions/mensualisation-echeances/passage.ts
// ============================================================================
// Un passage de la tâche planifiée des prélèvements de la mensualisation (Stripe), sans dépendance réelle : la base
// et Stripe sont injectés (tests : passage.test.ts ; branchement réel : index.ts).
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
//        révèle que l'échéance ou la mensualisation était close entre-temps, le paiement est journalisé
//        (paiement_sur_echeance_close) et relevé en base (paiementAVerifier) pour le récapitulatif ;
//      - coupe-circuit PAR ORGANISATION : 3 pannes INCERTAINES de Stripe d'affilée ⇒ organisation écartée pour le passage
//        (les autres continuent).
//   3. Dans le budget : échéances à signaler (3 jours de retard ; plus de 10 jours ⇒ blocage ; contrat clos ; prélèvement
//      soumis sans nouvelle depuis plus de 14 jours) : leur colonne `alerte_*_at` est posée (la tâche planifiée s'en sert
//      pour ne plus appeler l'edge). AUCUN e-mail n'est envoyé ici : le bureau reçoit un récapitulatif par semaine
//      (recap.ts, action « recap » de l'edge).
// ============================================================================

import {
  descriptionEcheance, estJourOuvre, issuePrelevement, jourDeParis, passageOuvert, RETARD_ALERTE_JOURS,
  RETARD_BLOCAGE_JOURS,
} from "../_shared/mensualisation.js";
import { jsonResponse, requireSharedSecret } from "../_shared/auth.ts";
import type { StripeClient, StripeMode } from "../_shared/stripe.ts";
import type { BilanRecap } from "./recap.ts";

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
 * Ligne rendue par mensualisation_echeances_a_signaler (motif retard, blocage, contrat_clos ou soumise_sans_issue). Seuls
 * l'identifiant, l'organisation et le motif servent : la colonne `alerte_*_at` du motif est posée, rien n'est envoyé.
 */
export interface EcheanceASignaler {
  id: string;
  org_id: string;
  motif: "retard" | "blocage" | "contrat_clos" | "soumise_sans_issue";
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
  /**
   * Relève un paiement parti sur une échéance close (mensualisation_echeance_paiement_a_verifier : idempotent, pose la
   * date et la référence du paiement une seule fois). Le récapitulatif hebdomadaire le liste ensuite 35 jours.
   */
  paiementAVerifier(echeanceId: string, ref: string): Promise<Rep<Json>>;
  /** Client Stripe de l'organisation ; null si Stripe est désactivé ou mal configuré. Lu une fois par organisation. */
  stripe(orgId: string): Promise<{ client: StripeClient; mode: StripeMode } | null>;
  /** Journal : des codes et des identifiants seulement. */
  journal?: (code: string, details: Record<string, string>) => void;
  maintenant?: () => Date;
  /** Durée au-delà de laquelle plus rien n'est entrepris (prise ou pose des alertes). Défaut 80 000 ms. */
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
  /** Échéances dont la colonne `alerte_*_at` a été posée (plus aucun e-mail : voir recap.ts). */
  signalees: number;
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

/** Motif rendu par la base ⇒ issue notée (la colonne `alerte_*_at` est posée une fois, la tâche planifiée n'appelle plus l'edge pour elle). */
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
    ouvert: true, erreur: false, prises: 0, soumises: 0, echouees: 0, pannes: 0, signalees: 0, ecartees: 0, arret: "fini",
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

    // Paiement parti alors que l'échéance ou la mensualisation venait d'être close : journal, puis relevé en base pour le
    // récapitulatif (« Paiement à vérifier »). Un échec du relevé est journalisé, jamais bloquant.
    if (issue.issue === "soumise" && repOk(note)) {
      const d = note!.data;
      const close = d.effet === "echeance_plus_prevue" ||
        (texte(d.mensualisation_etat) && !["active", "en_defaut", "terminee"].includes(d.mensualisation_etat));
      if (close) {
        journal("paiement_sur_echeance_close", { echeance_id: e.id, org_id: org, payment_intent_id: issue.payment_intent_id });
        const releve = await sur(() => deps.paiementAVerifier(e.id, issue.payment_intent_id));
        if (!repOk(releve)) journal("paiement_a_verifier_non_releve", { echeance_id: e.id, org_id: org });
      }
    }
  }

  // Échéances à signaler, dans le budget : la colonne d'alerte est posée (sans e-mail).
  if (horsBudget()) {
    bilan.arret = "budget";
    return bilan;
  }
  const aujourdhui = jourDeParis(maintenant()) as string;
  const rep = await sur(() => deps.aSignaler(aujourdhui, RETARD_ALERTE_JOURS, RETARD_BLOCAGE_JOURS));
  if (!repOk(rep) || !Array.isArray(rep!.data!.echeances)) {
    bilan.erreur = true;
    return bilan;
  }
  for (const e of rep!.data!.echeances) {
    if (!(texte(e?.id) && texte(e?.org_id) && Object.hasOwn(NOTE_ALERTE, e.motif))) continue;
    if (horsBudget()) {
      bilan.arret = "budget";
      break;
    }
    const note = await sur(() => deps.noter(e.id, { issue: NOTE_ALERTE[e.motif] }));
    if (repOk(note)) bilan.signalees += 1;
    else bilan.erreur = true;
  }
  return bilan;
}

/**
 * Requête HTTP : secret partagé d'abord (comparaison en temps constant ; secret absent de l'environnement ⇒ refus),
 * puis POST seulement. Corps :
 * - `{}` ou `{ "force": true }` : le passage des prélèvements (force : ignore l'horaire, pour la recette à la main ; un
 *   jour non ouvré, mode essai seulement). 200 `{ ok: true, …bilan }` ; 500 si une RPC a échoué ;
 * - `{ "action": "recap" }` ou `{ "action": "recap", "force": true }` : le récapitulatif hebdomadaire (recap.ts ; force :
 *   ignore l'heure et change la clé d'idempotence). 200 `{ ok: true, …bilan }` ; 500 si une lecture ou un envoi a échoué ;
 * - toute autre `action` : 400, jamais un passage lancé par une faute de frappe.
 */
export async function traiterRequete(
  req: Request,
  o: { secret: string; lancer: (force: boolean) => Promise<Bilan>; recap?: (force: boolean) => Promise<BilanRecap> },
): Promise<Response> {
  const refus = requireSharedSecret(req, o.secret, "MDH_CRON_SECRET");
  if (refus) return refus;
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  let force = false;
  let action: unknown;
  try {
    const corps = await req.json();
    force = corps?.force === true;
    action = corps?.action;
  } catch {
    force = false;
  }
  try {
    if (action === "recap" && o.recap) {
      const b = await o.recap(force);
      return jsonResponse({
        ok: b.ok, ouvert: b.ouvert, organisations: b.organisations, envoyes: b.envoyes, sans_incident: b.sans_incident,
        sans_destinataire: b.sans_destinataire, erreurs: b.erreurs,
      }, b.ok ? 200 : 500);
    }
    if (action !== undefined && action !== null) return jsonResponse({ ok: false, error: "action_inconnue" }, 400);
    const b = await o.lancer(force);
    const corps = {
      ok: !b.erreur, ouvert: b.ouvert, prises: b.prises, soumises: b.soumises, echouees: b.echouees, pannes: b.pannes,
      signalees: b.signalees, ecartees: b.ecartees, arret: b.arret,
    };
    return jsonResponse(corps, b.erreur ? 500 : 200);
  } catch {
    return jsonResponse({ ok: false, error: "erreur_interne" }, 500);
  }
}
