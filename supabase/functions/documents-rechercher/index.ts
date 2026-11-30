// ============================================================================
// documents-rechercher — recherche hybride dans les documents (outil Documents, RAG)
// ============================================================================
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.5. C'est l'outil que l'assistant
// appellera ; le banc de recherche en est le premier consommateur.
// verify_jwt = true + requireOrgMembership + module `ia_service`.
//
// Corps : { org_id, question, couches?, client_id?, equipment_model_id?, nombre? }
// Réponse (HTTP 200) : { data: { passages, termes, par_mots_seulement }, error: null } ou { data: null, error: code }
// (codes ↔ messages : CODES_RECHERCHE de reponseRecherche.js).
//
// L'ACCÈS n'est jamais décidé ici : la fonction SQL rag_rechercher est appelée AU JETON DE L'UTILISATEUR et dérive
// d'auth.uid() les couches permises. Cette edge calcule le vecteur de la question (modèle actif, le même que celui
// des passages) et la requête par mots (reprise d'Arpet), puis met la réponse en forme.
// Service de vecteurs en panne : la recherche continue par les mots seuls (`par_mots_seulement`), jamais d'erreur.
// Rien de la question n'est journalisé (ia_usages ne porte que le modèle, les jetons, le coût et la durée).
// La question part chez le service de vecteurs : quand la recherche porte sur un client, elle est d'abord contrôlée
// (controlerDemande, comme l'assistant pièces et la notice) — nom de famille, société, téléphone ou e-mail du client
// refusés. Sans client nommé, rien ne permet ce contrôle : la question est celle d'un document de produit.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders, sanitizeError } from "../_shared/auth.ts";
import { moduleActif } from "../_shared/modules.js";
import { controlerDemande } from "../_shared/assistantPieces.js";
import { extraireTermes, requeteMots } from "../_shared/documents/motsCles.js";
import { poidsCoucheCommune } from "../_shared/documents/poidsCouche.js";
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from "../_shared/documents/reglages.js";
import { mettreEnForme, validerParametres } from "../_shared/documents/reponseRecherche.js";
import { vectoriser } from "../_shared/documents/vecteurs.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const cors = buildCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405, req);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { body = {}; }
  const orgId = typeof body.org_id === "string" ? body.org_id : "";
  if (!UUID.test(orgId)) return jsonResponse({ error: "org_id requis" }, 400, req);

  const auth = await requireOrgMembership(req, { orgId });
  if (!auth.ok) return auth.response;
  const admin = auth.supabase;

  const ok = (data: unknown) => jsonResponse({ data, error: null }, 200, req);
  const refus = (code: string) => jsonResponse({ data: null, error: code }, 200, req);

  try {
    const valide = validerParametres(body);
    if (!valide.ok) return refus(valide.code);
    const p = valide.params;

    // Module de l'offre (Baikal), fermé par défaut.
    const { data: org, error: errOrg } = await admin.schema("core").from("organizations").select("settings").eq("id", orgId).maybeSingle();
    if (errOrg) throw errOrg;
    if (moduleActif(((org?.settings as Record<string, unknown> | null) ?? {}), "ia_service") !== true) return refus("module_ferme");

    // Le reste se fait au jeton de l'utilisateur : la base dérive ses droits d'auth.uid().
    const user = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Recherche sur un client : il faut le droit de voir les clients (sinon le refus « donnee_client » dirait à
    // quelqu'un qui n'a pas ce droit si sa question contient le nom du client), le client doit être de cette
    // entreprise, et la question ne doit rien porter de lui.
    if (p.clientId) {
      const { data: peutVoir, error: errDroit } = await user.rpc("user_can", { p_org_id: orgId, p_resource: "clients", p_action: "view" });
      if (errDroit) throw errDroit;
      if (peutVoir !== true) return refus("non_autorise");
      const { data: c, error: errClient } = await admin.from("majordhome_clients")
        .select("first_name, last_name, company_name, phone, phone_secondary, email").eq("id", p.clientId).eq("org_id", orgId).maybeSingle();
      if (errClient) throw errClient;
      if (!c) return refus("non_autorise");
      const cl = c as { first_name: string | null; last_name: string | null; company_name: string | null; phone: string | null; phone_secondary: string | null; email: string | null };
      if (controlerDemande(p.question, {
        nom: cl.last_name, prenom: cl.first_name, societe: cl.company_name, telephone: cl.phone, telephone2: cl.phone_secondary, email: cl.email,
      }) === "donnee_client") return refus("donnee_client");
    }

    const termes: string[] = extraireTermes(p.question);
    const requete: string = requeteMots(termes);

    // Vecteur de la question, au modèle actif. En panne : mots seuls.
    const debut = performance.now();
    let vecteur: number[] | null = null;
    let jetons = 0;
    let coutUsd: number | null = null;
    let codeErreur: string | null = null;
    try {
      const calcul = await vectoriser([p.question], MODELE_VECTEURS_ACTIF);
      vecteur = calcul.vecteurs[0] ?? null;
      jetons = calcul.jetons;
      coutUsd = calcul.coutUsd;
    } catch (e) {
      codeErreur = "vecteurs_indisponibles";
      console.error(`[documents-rechercher] vecteurs indisponibles : ${e instanceof Error ? e.message : "erreur"}`);
    }
    if (!vecteur && !requete) return ok({ passages: [], termes, par_mots_seulement: true });

    // La recherche elle-même, au jeton de l'utilisateur : la fonction dérive ses couches d'auth.uid().
    const { data: lignes, error: errRecherche } = await user.rpc("rag_rechercher", {
      p_org_id: orgId,
      p_modele: MODELE_VECTEURS_ACTIF.cle,
      p_vecteur: vecteur ? JSON.stringify(vecteur) : null,
      p_requete_mots: requete,
      p_nombre: p.nombre,
      p_couches: p.couches,
      p_client_id: p.clientId,
      p_equipment_model_id: p.equipmentModelId,
      p_poids_commune: poidsCoucheCommune({ clientId: p.clientId, termesNormatifs: [], question: p.question, poidsRegle: RECHERCHE.poids_commune }),
      p_seuil: RECHERCHE.seuil,
    });
    if (errRecherche) {
      if (errRecherche.code === "42501") return refus("non_autorise");
      console.error(`[documents-rechercher] recherche impossible (code ${errRecherche.code ?? "inconnu"})`);
      return refus("recherche_indisponible");
    }

    // Journal (0 crédit) : modèle, jetons, coût, durée — jamais la question.
    const { error: errJournal } = await admin.rpc("ia_usage_journaliser", {
      p_org_id: orgId, p_user_id: auth.userId, p_usage: "recherche_documents",
      p_details: {
        cout_usd: coutUsd, fournisseur: MODELE_VECTEURS_ACTIF.fournisseur, modele: MODELE_VECTEURS_ACTIF.cle,
        jetons: { entree: jetons, sortie: 0, cache_ecriture: 0, cache_lecture: 0 },
        duree_ms: Math.round(performance.now() - debut), code_erreur: codeErreur,
      },
    });
    if (errJournal) console.error(`[documents-rechercher] journal impossible (code ${errJournal.code ?? "inconnu"})`);

    return ok({ passages: mettreEnForme((lignes ?? []) as Array<Record<string, unknown>>), termes, par_mots_seulement: !vecteur });
  } catch (e) {
    console.error(`[documents-rechercher] ${sanitizeError(e, "erreur inattendue")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur inattendue") }, 500, req);
  }
});
