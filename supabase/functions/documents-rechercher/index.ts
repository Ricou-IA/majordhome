// ============================================================================
// documents-rechercher — recherche hybride dans les documents (outil Documents, RAG)
// ============================================================================
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.5. C'est l'outil que l'assistant
// appellera ; le banc de recherche en est le premier consommateur.
// verify_jwt = true + requireOrgMembership + Entretiens et option IA (fonction `documentation`).
//
// Corps : { org_id, question, couches?, client_id?, equipment_model_id?, nombre?, genre? }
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
import { iaOuverte } from "../_shared/modules.js";
import { controlerDemande } from "../_shared/assistantPieces.js";
import { MODELE_VECTEURS_ACTIF } from "../_shared/documents/reglages.js";
import { mettreEnForme, validerParametres } from "../_shared/documents/reponseRecherche.js";
import { rechercherPassages } from "../_shared/documents/recherche.ts";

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
    if (!iaOuverte((org?.settings as Record<string, unknown> | null) ?? {}, "documentation")) return refus("module_ferme");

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

    // La recherche n'a qu'une définition (_shared/documents/recherche.ts), partagée avec documents-repondre.
    const r = await rechercherPassages(user, {
      orgId, question: p.question, couches: p.couches, clientId: p.clientId, equipmentModelId: p.equipmentModelId, nombre: p.nombre, genre: p.genre,
    });
    if (!r.ok) return refus(r.code);
    if (!r.cherche) return ok({ passages: [], termes: r.termes, par_mots_seulement: true });

    // Journal (0 crédit) : modèle, jetons, coût, durée — jamais la question.
    const { error: errJournal } = await admin.rpc("ia_usage_journaliser", {
      p_org_id: orgId, p_user_id: auth.userId, p_usage: "recherche_documents",
      p_details: {
        cout_usd: r.coutUsd, fournisseur: MODELE_VECTEURS_ACTIF.fournisseur, modele: MODELE_VECTEURS_ACTIF.cle,
        jetons: { entree: r.jetons, sortie: 0, cache_ecriture: 0, cache_lecture: 0 },
        duree_ms: r.dureeMs, code_erreur: r.codeErreur,
      },
    });
    if (errJournal) console.error(`[documents-rechercher] journal impossible (code ${errJournal.code ?? "inconnu"})`);

    return ok({ passages: mettreEnForme(r.lignes as Array<Record<string, unknown>>), termes: r.termes, par_mots_seulement: r.parMotsSeulement });
  } catch (e) {
    console.error(`[documents-rechercher] ${sanitizeError(e, "erreur inattendue")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur inattendue") }, 500, req);
  }
});
