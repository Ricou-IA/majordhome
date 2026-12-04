// ============================================================================
// assistant-base — assistant IA, bêta « explorer la base »
// ============================================================================
// Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md §§ 5.3 à 5.8.
// verify_jwt = true + requireOrgMembership (org_admin) + adhésion ACTIVE relue + modules `ia_service` ET
// `exploration_base` (ouverts par Baikal seulement).
//
// Corps : { org_id, action, … }. Actions fermées :
//   demander     { question, precedents?: string[] }  → une question, traduite en requête par le modèle puis exécutée
//   rejouer      { question_id }                      → la requête d'une question gardée, sans modèle ni crédit
//   historique   {}                                   → les 20 dernières questions, la date de la carte, le prix
//   signaler     { question_id, commentaire? }        → « Ce n'est pas juste »
//   signalements {}                                   → les signalements et ce qui en a été fait
// Réponse (HTTP 200) : { data, error } où `error` est un code de CODES_ASSISTANT (src/lib/assistant/codes.js).
//
// CE QUI NE SE NÉGOCIE PAS
// - La requête écrite par le modèle est exécutée AU JETON DE L'UTILISATEUR (public.assistant_base_lire, SECURITY
//   INVOKER, lecture seule) : jamais par le client de service, qui passerait outre les règles d'accès.
// - Le modèle ne voit jamais une ligne de résultat. Après un refus de la base il ne reçoit que le code de l'erreur
//   et son message SANS aucune valeur (nettoyerErreurSql).
// - Les échanges précédents sont relus en base (identifiant, organisation, auteur) : rien n'est pris de l'écran.
// - Rien de la question, de la requête ni d'un message de la base n'est journalisé (ia_usages : modèle, jetons,
//   coût, durée). La question est gardée dans majordhome.assistant_questions, avec son auteur.
// - Crédits réservés AVANT l'appel au modèle, réglés au coût réel après (deux appels au plus : la question, puis une
//   seule correction si la base refuse la requête).

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders } from "../_shared/auth.ts";
import { moduleActif } from "../_shared/modules.js";
import { appelerClaude, annulerCredits, iaConfiguree, reglerCredits, reserverCredits, type Jetons } from "../_shared/ia.ts";
import { USAGES } from "../_shared/ia/credits.js";
import {
  ECHANGES_MAX, MAX_TOKENS, OUTIL_REPONSE, RESERVE_CREDITS, codeDeRefus, construireDemande, lireReponseModele,
  messageErreurBase, natureErreurLecture, nettoyerErreurSql, validerQuestion,
} from "../_shared/assistant/question.js";
import { formeAttendue, mettreEnForme } from "../_shared/assistant/resultat.js";
import { NOTES_BASE } from "../_shared/assistant/notesBase.js";
import { texteDeLaCarte } from "../_shared/assistant/carte.js";
import { CARTE_BASE } from "./carteBase.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE = "question_base";
const MODELE: string = USAGES[USAGE].modele;
const ACTIONS = ["demander", "rejouer", "historique", "signaler", "signalements"];
/** Au-delà, pas de second appel au modèle : un appel peut durer 120 s et l'edge est coupée à 150 s. */
const CORRECTION_AVANT_MS = 12_000;
// La carte est la même pour toutes les questions : son texte est calculé une fois, au démarrage.
// deno-lint-ignore no-explicit-any
const CARTE_TEXTE: string = texteDeLaCarte(CARTE_BASE as any);

type Contexte = {
  req: Request; admin: SupabaseClient; user: SupabaseClient; orgId: string; userId: string;
  settings: Record<string, unknown>;
  ok: (data: unknown) => Response;
  refus: (code: string, data?: unknown) => Response;
};
type ErreurBase = { code?: string; message?: string; details?: string | null; hint?: string | null };

/** Ce qu'on journalise d'une erreur : son code s'il en a un, sinon son type. Jamais son texte (il peut citer une valeur). */
function codeErreur(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[0-9A-Za-z_]{1,20}$/.test(code)) return code;
  return e instanceof Error ? e.name : "inconnu";
}

/** Corps de la requête : un objet JSON, sinon un objet vide (jamais une exception). */
async function lireCorps(req: Request): Promise<Record<string, unknown>> {
  try {
    const lu = await req.json();
    return lu && typeof lu === "object" && !Array.isArray(lu) ? lu as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Date du jour à Paris, aaaa-mm-jj. */
function aujourdhuiParis(): string {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

/** Somme des jetons de plusieurs appels ; null dès qu'un appel n'a pas rendu les siens (coût inconnu). */
function sommeJetons(liste: Array<Jetons | null>): Jetons | null {
  if (liste.length === 0 || liste.some((j) => j === null)) return null;
  const total: Jetons = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  for (const j of liste as Jetons[]) {
    total.input_tokens = (total.input_tokens ?? 0) + (j.input_tokens ?? 0);
    total.output_tokens = (total.output_tokens ?? 0) + (j.output_tokens ?? 0);
    total.cache_creation_input_tokens = (total.cache_creation_input_tokens ?? 0) + (j.cache_creation_input_tokens ?? 0);
    total.cache_read_input_tokens = (total.cache_read_input_tokens ?? 0) + (j.cache_read_input_tokens ?? 0);
  }
  return total;
}

/** Exécute la requête AU JETON DE L'UTILISATEUR : la base applique ses règles d'accès, en lecture seule. */
async function executer(user: SupabaseClient, orgId: string, sql: string) {
  return await user.rpc("assistant_base_lire", { p_org_id: orgId, p_sql: sql });
}

/**
 * Le compte peut-il lire ? Sonde sans coût, AVANT toute réservation : un compte que la base refuse (plusieurs
 * organisations, super-administrateur), un jeton expiré ou une fonction absente se disent avant de payer un appel.
 * @returns null si la lecture est ouverte, sinon le code à rendre
 */
async function sonder(user: SupabaseClient, orgId: string): Promise<string | null> {
  const { error } = await executer(user, orgId, "select 1");
  if (!error) return null;
  const code = codeDeRefus(error);
  return code && code !== "requete_refusee" && code !== "delai_depasse" ? code : "service_injoignable";
}

/** Garde une question (RPC service_role). Une écriture en échec est levée à l'appelant, qui la lit. */
async function rangerQuestion(admin: SupabaseClient, orgId: string, userId: string, ligne: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.rpc("assistant_question_ranger", { p_org_id: orgId, p_user_id: userId, p_ligne: ligne });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("rangement_sans_identifiant");
  return data;
}

async function demander(ctx: Contexte, body: Record<string, unknown>): Promise<Response> {
  const { admin, user, orgId, userId, settings, ok, refus } = ctx;
  const valide = validerQuestion(body.question);
  if (!valide.ok) return refus(valide.code);
  const question = valide.question;
  if (!iaConfiguree()) return refus("ia_indisponible");
  const ferme = await sonder(user, orgId);
  if (ferme) return refus(ferme);

  const debut = performance.now();
  const reservation = await reserverCredits(admin, { orgId, userId, usage: USAGE, creditsMax: RESERVE_CREDITS, settings });
  if (!reservation.ok) return refus("credits_epuises");

  const jetons: Array<Jetons | null> = []; // un élément par appel au modèle qui a abouti
  let solde = false; // la réservation est-elle déjà réglée ou annulée ?
  const regler = async () => {
    if (solde) return;
    solde = true;
    await reglerCredits(admin, reservation.id, { modele: MODELE, usage: sommeJetons(jetons), dureeMs: performance.now() - debut });
  };
  // Annulation : rien n'est débité à l'entreprise ; les jetons consommés restent journalisés (coût de la plateforme).
  const annuler = async (code: string, usage: Jetons | null = sommeJetons(jetons)) => {
    if (solde) return;
    solde = true;
    await annulerCredits(admin, reservation.id, MODELE, performance.now() - debut, code, usage);
  };

  try {
    // Échanges précédents de la page : relus en base, par identifiant ET organisation ET auteur ; un échange en échec
    // n'est pas rappelé au modèle (il bâtirait dessus).
    const precedents = [...new Set((Array.isArray(body.precedents) ? body.precedents : [])
      .filter((x): x is string => typeof x === "string" && UUID.test(x)).map((x) => x.toLowerCase()))].slice(-ECHANGES_MAX);
    let echanges: Array<{ question: string; comprehension: string; requete: string; nb_lignes: number | null }> = [];
    if (precedents.length > 0) {
      const { data, error } = await admin.from("majordhome_assistant_questions")
        .select("id, question, comprehension, requete, nb_lignes")
        .in("id", precedents).eq("org_id", orgId).eq("created_by", userId).is("erreur", null);
      if (error) throw error;
      const parId = new Map(((data ?? []) as Array<Record<string, unknown>>).map((q) => [String(q.id).toLowerCase(), q]));
      echanges = precedents.map((id) => parId.get(id)).filter((q): q is Record<string, unknown> => Boolean(q)).map((q) => ({
        question: String(q.question ?? ""), comprehension: String(q.comprehension ?? ""), requete: String(q.requete ?? ""),
        nb_lignes: typeof q.nb_lignes === "number" ? q.nb_lignes : null,
      }));
    }
    // Sans cet identifiant, les vues à identifiant majordhome (RDV) rendraient 0 ligne, présentée comme une réponse.
    const { data: mdh, error: errMdh } = await admin.from("majordhome_organizations").select("id").eq("core_org_id", orgId).maybeSingle();
    if (errMdh) throw errMdh;
    if (typeof mdh?.id !== "string") throw new Error("organisation_majordhome_absente");
    const orgMajordhome: string = mdh.id;
    const aujourdhui = aujourdhuiParis();

    const interroger = async (correction: { requete: string; erreur: string } | null) => {
      const { system, blocs } = construireDemande({
        carteTexte: CARTE_TEXTE, notes: [...NOTES_BASE], orgCore: orgId, orgMajordhome, aujourdhui, echanges, question, correction,
      });
      const r = await appelerClaude({ modele: MODELE, system, blocs, outil: OUTIL_REPONSE, maxTokens: MAX_TOKENS });
      if (r.ok) jetons.push(r.usage);
      return r;
    };
    const duree = () => Math.round(performance.now() - debut);

    // 1. La question
    const premier = await interroger(null);
    if (!premier.ok) {
      const code = premier.refus ? "refus_modele" : "ia_indisponible";
      await annuler(code, premier.usage);
      return refus(code);
    }
    let reponse = lireReponseModele(premier.entree);
    if (!reponse.ok) { await annuler("reponse_illisible"); return refus("reponse_illisible"); } // format non respecté : rien débité

    // 2. La requête, exécutée au jeton de l'utilisateur ; une seule correction, pour une erreur de la requête seulement
    let lecture: { data: unknown; error: ErreurBase | null } = { data: null, error: null };
    // Première requête refusée par la base, quand la correction a conclu « impossible » : gardée et montrée quand même.
    let rejetee: { requete: string; erreur: string } | null = null;
    if (!reponse.impossible) {
      lecture = await executer(user, orgId, reponse.sql);
      if (lecture.error && natureErreurLecture(lecture.error) === "sql" && performance.now() - debut < CORRECTION_AVANT_MS) {
        const pourAdministrateur = messageErreurBase(lecture.error);
        const second = await interroger({ requete: reponse.sql, erreur: nettoyerErreurSql(lecture.error) });
        const corrige = second.ok ? lireReponseModele(second.entree) : null;
        if (corrige && corrige.ok) {
          if (corrige.impossible) rejetee = { requete: reponse.sql, erreur: pourAdministrateur };
          reponse = corrige;
          lecture = corrige.impossible ? { data: null, error: null } : await executer(user, orgId, corrige.sql);
        }
      }
    }

    // Ce qui n'est pas une réponse : la lecture en panne (jeton expiré pendant l'appel, réseau, forme inattendue) ou un
    // compte que la base n'admet plus. Rien n'est débité, rien n'est gardé, et ce n'est pas « votre requête est fausse ».
    if (!reponse.impossible) {
      const enPanne = lecture.error ? natureErreurLecture(lecture.error) === "panne" : !formeAttendue(lecture.data);
      if (enPanne) { await annuler("lecture_en_panne"); return refus("service_injoignable"); }
    }
    const codeRefus = lecture.error ? codeDeRefus(lecture.error) : null;
    if (codeRefus && codeRefus !== "requete_refusee" && codeRefus !== "delai_depasse") { await annuler(codeRefus); return refus(codeRefus); }
    await regler();

    // À partir d'ici la question est réglée. Si son rangement échoue, la réponse est rendue quand même (l'administrateur
    // l'a payée) avec `non_gardee` : l'écran le dit, et le journal dit que les crédits sont réglés.
    const garder = async (ligne: Record<string, unknown>): Promise<string | null> => {
      try {
        return await rangerQuestion(admin, orgId, userId, { question, duree_ms: duree(), ...ligne });
      } catch (e) {
        console.error(`[assistant-base] échange non gardé, crédits réglés (réservation ${reservation.id}, code ${codeErreur(e)})`);
        return null;
      }
    };

    // 3. « La base ne permet pas de répondre » : une réponse comme une autre, gardée et signalable
    if (reponse.impossible) {
      const id = await garder({
        comprehension: reponse.comprehension, impossible: true, raison: reponse.raison,
        ...(rejetee ? { requete: rejetee.requete, erreur: rejetee.erreur } : {}),
      });
      return ok({
        question_id: id, non_gardee: id === null, question, comprehension: reponse.comprehension,
        requete: rejetee?.requete ?? "", erreur: rejetee?.erreur ?? null, impossible: true, raison: reponse.raison,
        colonnes: [], lignes: [], total: 0, plus: false,
      });
    }

    // 4. La base a refusé la requête. Son message entier est rendu à l'administrateur seul (« rien n'est avalé ») ;
    // il n'est pas journalisé.
    if (lecture.error) {
      const message = codeRefus ? null : messageErreurBase(lecture.error);
      const id = await garder({ comprehension: reponse.comprehension, requete: reponse.sql, erreur: codeRefus ?? message });
      return refus(codeRefus ?? "requete_en_erreur", {
        question_id: id, non_gardee: id === null, question, comprehension: reponse.comprehension, requete: reponse.sql, erreur: message,
      });
    }

    // 5. Le résultat
    const forme = mettreEnForme(lecture.data);
    const id = await garder({ comprehension: reponse.comprehension, requete: reponse.sql, nb_lignes: forme.total, plus: forme.plus });
    return ok({
      question_id: id, non_gardee: id === null, question, comprehension: reponse.comprehension, requete: reponse.sql,
      impossible: false, raison: "", ...forme,
    });
  } catch (e) {
    await annuler("erreur_interne"); // sans effet si la réservation est déjà réglée
    throw e;
  }
}

async function rejouer(ctx: Contexte, body: Record<string, unknown>): Promise<Response> {
  const { admin, user, orgId, ok, refus } = ctx;
  const id = typeof body.question_id === "string" && UUID.test(body.question_id) ? body.question_id : "";
  if (!id) return refus("question_inconnue");
  // La requête rejouée est celle qui est gardée en base pour cette organisation : jamais un texte reçu de l'écran.
  const { data: q, error } = await admin.from("majordhome_assistant_questions")
    .select("id, question, comprehension, requete, impossible, raison, erreur").eq("id", id).eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  if (!q) return refus("question_inconnue");
  const garde = q as {
    id: string; question: string; comprehension: string; requete: string | null; impossible: boolean; raison: string; erreur: string | null;
  };
  const tete = { question_id: garde.id, question: garde.question, comprehension: garde.comprehension, requete: garde.requete ?? "" };
  if (garde.impossible || !garde.requete) {
    return ok({ ...tete, erreur: garde.erreur ?? null, impossible: true, raison: garde.raison, colonnes: [], lignes: [], total: 0, plus: false });
  }
  const lecture = await executer(user, orgId, garde.requete);
  if (lecture.error) {
    if (natureErreurLecture(lecture.error) === "panne") return refus("service_injoignable");
    const code = codeDeRefus(lecture.error);
    if (code && code !== "requete_refusee" && code !== "delai_depasse") return refus(code);
    return refus(code ?? "requete_en_erreur", { ...tete, erreur: code ? null : messageErreurBase(lecture.error) });
  }
  if (!formeAttendue(lecture.data)) return refus("service_injoignable");
  return ok({ ...tete, impossible: false, raison: "", ...mettreEnForme(lecture.data) });
}

async function historique(ctx: Contexte): Promise<Response> {
  const { admin, orgId, ok } = ctx;
  const { data, error } = await admin.from("majordhome_assistant_questions")
    .select("id, question, comprehension, requete, impossible, raison, nb_lignes, plus, erreur, created_at, user_name")
    .eq("org_id", orgId).order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  return ok({ questions: data ?? [], carte_du: CARTE_BASE.date, estimation: USAGES[USAGE].estimation });
}

async function signaler(ctx: Contexte, body: Record<string, unknown>): Promise<Response> {
  const { admin, orgId, userId, ok, refus } = ctx;
  const id = typeof body.question_id === "string" && UUID.test(body.question_id) ? body.question_id : "";
  if (!id) return refus("question_inconnue");
  const { data, error } = await admin.rpc("assistant_signalement_creer", {
    p_org_id: orgId, p_user_id: userId, p_question_id: id, p_commentaire: typeof body.commentaire === "string" ? body.commentaire : "",
  });
  if (error) {
    if (String(error.message ?? "").includes("question_inconnue")) return refus("question_inconnue");
    throw error;
  }
  return ok({ id: data });
}

async function signalements(ctx: Contexte): Promise<Response> {
  const { admin, orgId, ok } = ctx;
  const { data, error } = await admin.from("majordhome_assistant_signalements")
    .select("id, question_id, question, comprehension, requete, commentaire, statut, traitement, created_at, traite_at, user_name")
    .eq("org_id", orgId).order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  return ok({ signalements: data ?? [] });
}

Deno.serve(async (req) => {
  const cors = buildCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405, req);

  const body = await lireCorps(req);
  const orgId = typeof body.org_id === "string" ? body.org_id : "";
  const action = typeof body.action === "string" ? body.action : "";
  if (!UUID.test(orgId)) return jsonResponse({ error: "org_id requis" }, 400, req);

  const auth = await requireOrgMembership(req, { orgId, requiredRole: "org_admin" });
  if (!auth.ok) return auth.response;
  const admin = auth.supabase;

  const ok = (data: unknown) => jsonResponse({ data, error: null }, 200, req);
  const refus = (code: string, data: unknown = null) => jsonResponse({ data, error: code }, 200, req);

  try {
    // requireOrgMembership ne regarde pas l'état de l'adhésion : un administrateur suspendu est refusé ici.
    const { data: adhesions, error: errAdhesion } = await admin.schema("core").from("organization_members")
      .select("id").eq("org_id", orgId).eq("user_id", auth.userId).eq("role", "org_admin").eq("status", "active").limit(1);
    if (errAdhesion) throw errAdhesion;
    if (!adhesions || adhesions.length === 0) return refus("non_autorise");

    // Modules de l'offre (Baikal), relus en base, fermés par défaut.
    const { data: org, error: errOrg } = await admin.schema("core").from("organizations").select("settings").eq("id", orgId).maybeSingle();
    if (errOrg) throw errOrg;
    const settings = ((org?.settings as Record<string, unknown> | null) ?? {});
    if (moduleActif(settings, "ia_service") !== true || moduleActif(settings, "exploration_base") !== true) return refus("module_ferme");

    // La lecture de la base se fait au jeton de l'utilisateur : la base dérive ses droits d'auth.uid().
    const user = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ctx: Contexte = { req, admin, user, orgId, userId: auth.userId, settings, ok, refus };

    switch (action) {
      case "demander": return await demander(ctx, body);
      case "rejouer": return await rejouer(ctx, body);
      case "historique": return await historique(ctx);
      case "signaler": return await signaler(ctx, body);
      case "signalements": return await signalements(ctx);
      default: return jsonResponse({ error: "action inconnue" }, 400, req);
    }
  } catch (e) {
    // Jamais le texte de l'erreur : un message de la base peut citer une valeur.
    console.error(`[assistant-base] ${ACTIONS.includes(action) ? action : "?"} : erreur inattendue (code ${codeErreur(e)})`);
    return jsonResponse({ error: "erreur inattendue" }, 500, req);
  }
});
