// supabase/functions/baikal-admin/index.ts
// ============================================================================
// baikal-admin — canal d'administration de Majord'home par Baikal (console d'admin)
// ============================================================================
// Contrat : docs/superpowers/specs/2026-09-26-baikal-admin-modules-majordhome-design.md § 4.
// verify_jwt:false : Baikal envoie l'anon key PUBLIQUE (gateway) ; l'autorisation réelle
// est le secret partagé `X-Baikal-Key` = MDH_BAIKAL_KEY (requireHeaderSecret, temps constant).
//
// Actions (POST { action, ... }) :
//   manifeste      → { app, version, actions }
//   catalogue      → { modules: [{ key, label, description, parDefaut }] } (registre _shared/modules.js)
//   organisations  → { organisations: [{ id, nom, modules }] } (état EFFECTIF, défauts appliqués)
//   modules        → { org_id, modules: { [key]: boolean }, auteur } ⇒ RPC org_set_modules
//                    (service_role only, journal majordhome.org_modules_journal)
// Les clés de modules sont validées contre le catalogue (validerModules) AVANT d'écrire.
//   documents                 → { documents: [...] } : la bibliothèque commune (RPC bibliotheque_admin_lister), avec ce
//                               qu'une entreprise ne voit pas (erreur, essais, coût, qui a apporté le document)
//   document-preparer | document-relancer | document-retirer-partage → { document_id, auteur } ⇒ RPC
//                               bibliotheque_admin_agir (journal majordhome.bibliotheque_journal) ; règles dans ./documents.js
//   reference-a-valider       → { limite?, apres? } ⇒ { validation } : file de validation de la référence commune et des
//                               étiquettes (RPC reference_validation_lister)
//   reference-agir            → { geste, id, correction?, auteur? } ⇒ RPC reference_validation_agir
//   reference-charger         → { lot } (2 000 éléments au plus, `guides_carte` compris) ⇒ RPC ref_charger_et_relancer ;
//                               réponse { compteurs, guides, liens_guides, marques, toutes, relances, a_relancer,
//                               relance_refusee } ; règles dans ./reference.js
//   documents-sante           → {} ⇒ { sante } : état de santé du RAG (RPC rag_sante, lecture seule)
//
// Contrat Membres v1 de Baikal (membres, membre-creer, membre-mot-de-passe, membre-bloquer) :
// le manifeste porte un bloc `membres` (actions publiées + rôles), le relais
// _shared/membres-relais-v1.ts valide et distribue, ./membres.ts porte le métier.
// Migration 20261120_1 (RPC baikal_membres, ressource planning en service_role).
// Env requis : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MDH_BAIKAL_KEY.
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  requireHeaderSecret,
  jsonResponse,
  buildCorsHeaders,
  getAdminClient,
  sanitizeError,
} from "../_shared/auth.ts";
import { CATALOGUE, modulesEffectifs, validerModules } from "../_shared/modules.js";
import { blocManifeste, estActionMembres, traiterMembres } from "../_shared/membres-relais-v1.ts";
import { siteMembres } from "./membres.ts";
import { ACTIONS_DOCUMENTS, gesteDe, lireDemande, reponseErreur } from "./documents.js";
import { ACTIONS_REFERENCE, lireListe, lireAgir, lireCharger, reponseErreurReference } from "./reference.js";

const MDH_BAIKAL_KEY = Deno.env.get("MDH_BAIKAL_KEY") || "";
const ACTIONS = ["manifeste", "catalogue", "organisations", "modules", ...ACTIONS_DOCUMENTS, ...ACTIONS_REFERENCE];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, req);

  const authError = requireHeaderSecret(req, "X-Baikal-Key", MDH_BAIKAL_KEY, "MDH_BAIKAL_KEY");
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_body", detail: "JSON attendu" }, 400, req);
  }
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (estActionMembres(action)) {
      // Le journal ne reçoit jamais le corps (il peut porter un mot de passe).
      const r = await traiterMembres(body, siteMembres(getAdminClient()), (l) => console.log(`[baikal-admin] ${l}`));
      return jsonResponse(r.corps, r.statut, req);
    }

    switch (action) {
      case "manifeste":
        return jsonResponse({
          app: "majordhome",
          version: 1,
          actions: ACTIONS,
          membres: blocManifeste(siteMembres(getAdminClient())),
        }, 200, req);

      case "catalogue":
        return jsonResponse({
          modules: CATALOGUE.map(({ key, label, description, parDefaut }) => ({ key, label, description, parDefaut })),
        }, 200, req);

      case "organisations": {
        const admin = getAdminClient();
        const { data, error } = await admin.schema("core").from("organizations")
          .select("id, name, settings").order("name");
        if (error) return jsonResponse({ error: sanitizeError(error, "organisations illisibles") }, 500, req);
        return jsonResponse({
          organisations: (data || []).map((o: { id: string; name: string | null; settings: Record<string, unknown> | null }) => ({
            id: o.id,
            nom: o.name,
            modules: modulesEffectifs(o.settings || {}),
          })),
        }, 200, req);
      }

      case "modules": {
        const orgId = typeof body.org_id === "string" ? body.org_id : "";
        if (!UUID.test(orgId)) return jsonResponse({ error: "invalid_body", detail: "org_id : uuid attendu" }, 400, req);
        const v = validerModules(body.modules);
        if (!v.ok) {
          return v.erreur === "unknown_module"
            ? jsonResponse({ error: "unknown_module", detail: v.inconnues }, 400, req)
            : jsonResponse({ error: "invalid_body", detail: "modules : objet non vide de booléens" }, 400, req);
        }
        const auteur = typeof body.auteur === "string" ? body.auteur.slice(0, 200) : null;

        const admin = getAdminClient();
        const { data, error } = await admin.rpc("org_set_modules", {
          p_org_id: orgId, p_modules: v.modules, p_auteur: auteur,
        });
        if (error) {
          if (error.code === "P0002") return jsonResponse({ error: "org_not_found" }, 404, req);
          if (error.code === "22023") return jsonResponse({ error: "invalid_body", detail: error.message }, 400, req);
          return jsonResponse({ error: sanitizeError(error, "écriture impossible") }, 500, req);
        }
        const res = data as { id: string; nom: string | null; modules: Record<string, boolean> };
        return jsonResponse({
          organisation: { id: res.id, nom: res.nom, modules: modulesEffectifs({ modules: res.modules }) },
        }, 200, req);
      }

      case "documents": {
        const { data, error } = await getAdminClient().rpc("bibliotheque_admin_lister");
        if (error) {
          console.error(`[baikal-admin] documents : ${sanitizeError(error, "liste illisible")}`);
          return jsonResponse({ error: "documents_illisibles" }, 500, req);
        }
        return jsonResponse({ documents: Array.isArray(data) ? data : [] }, 200, req);
      }

      case "document-preparer":
      case "document-relancer":
      case "document-retirer-partage": {
        const demande = lireDemande(body);
        if (!demande.ok) return jsonResponse({ error: "invalid_body", detail: demande.detail }, 400, req);
        const { data, error } = await getAdminClient().rpc("bibliotheque_admin_agir", {
          p_document_id: demande.documentId, p_geste: gesteDe(action), p_auteur: demande.auteur,
        });
        if (error) {
          const r = reponseErreur(error);
          if (r.statut === 500) console.error(`[baikal-admin] ${action} : ${sanitizeError(error, "écriture impossible")}`);
          return jsonResponse(r.corps, r.statut, req);
        }
        return jsonResponse({ document: data }, 200, req);
      }

      case "reference-a-valider": {
        const demande = lireListe(body);
        if (!demande.ok) return jsonResponse({ error: "invalid_body", detail: demande.detail }, 400, req);
        const { data, error } = await getAdminClient().rpc("reference_validation_lister", {
          p_limite: demande.limite, p_apres: demande.apres,
        });
        if (error) {
          console.error(`[baikal-admin] ${action} : ${sanitizeError(error, "liste illisible")}`);
          return jsonResponse({ error: "validation_illisible" }, 500, req);
        }
        return jsonResponse({ validation: data }, 200, req);
      }

      case "reference-agir": {
        const demande = lireAgir(body);
        if (!demande.ok) return jsonResponse({ error: "invalid_body", detail: demande.detail }, 400, req);
        const { data, error } = await getAdminClient().rpc("reference_validation_agir", {
          p_geste: demande.geste, p_id: demande.id, p_correction: demande.correction, p_auteur: demande.auteur,
        });
        if (error) {
          const r = reponseErreurReference(error);
          if (r.statut === 500) console.error(`[baikal-admin] ${action} : ${sanitizeError(error, "écriture impossible")}`);
          return jsonResponse(r.corps, r.statut, req);
        }
        return jsonResponse({ resultat: data }, 200, req);
      }

      case "reference-charger": {
        const demande = lireCharger(body);
        if (!demande.ok) return jsonResponse({ error: "invalid_body", detail: demande.detail }, 400, req);
        const { data, error } = await getAdminClient().rpc("ref_charger_et_relancer", { p_lot: demande.lot });
        if (error) {
          const r = reponseErreurReference(error);
          if (r.statut === 500) console.error(`[baikal-admin] ${action} : ${sanitizeError(error, "écriture impossible")}`);
          return jsonResponse(r.corps, r.statut, req);
        }
        // `compteurs` garde la forme d'avant (compteurs du chargeur) ; le reste vient à côté.
        const r = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
        return jsonResponse({
          compteurs: r.compteurs ?? null, guides: r.guides ?? null, liens_guides: r.liens_guides ?? null,
          marques: r.marques ?? null, toutes: r.toutes ?? null, relances: r.relances ?? null,
          a_relancer: r.a_relancer ?? null, relance_refusee: r.relance_refusee ?? null,
        }, 200, req);
      }

      case "documents-sante": {
        const { data, error } = await getAdminClient().rpc("rag_sante");
        if (error) {
          console.error(`[baikal-admin] ${action} : ${sanitizeError(error, "santé illisible")}`);
          return jsonResponse({ error: "sante_illisible" }, 500, req);
        }
        return jsonResponse({ sante: data }, 200, req);
      }

      default:
        return jsonResponse({ error: "unknown_action", detail: ACTIONS }, 400, req);
    }
  } catch (err) {
    return jsonResponse({ error: sanitizeError(err, "baikal-admin failed") }, 500, req);
  }
});
