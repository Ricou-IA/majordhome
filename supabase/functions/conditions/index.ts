// supabase/functions/conditions/index.ts
// ============================================================================
// conditions — conditions générales de vente d'Arpet en vigueur (inscription et souscription)
// ============================================================================
// verify_jwt:false : on les lit AVANT d'avoir un compte. Lecture seule, aucun paramètre.
//   POST → { data: { version, url } } ; { data: null } si aucune version n'est publiée.
// `url` : lien temporaire vers le PDF du bucket privé `conditions`. Pas de page publique : le PDF porte
// l'adresse du siège, qui ne figure pas sur les pages du site (Eric 2026-12-22).
// Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// ============================================================================
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { buildCorsHeaders, getAdminClient, jsonResponse } from "../_shared/auth.ts";
import { creerLimite } from "../_shared/limiteDebit.ts";
import { ipDuClient } from "../devis-accord/gardes.js";

/** Une page laissée ouverte garde un lien valable toute la journée. */
const DUREE_LIEN_S = 24 * 3600;
const tropDeRequetes = creerLimite(120);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return jsonResponse({ error: "methode_non_permise" }, 405, req);
  if (tropDeRequetes(ipDuClient(req.headers) || "inconnue")) return jsonResponse({ error: "trop_de_requetes" }, 429, req);
  try {
    const admin = getAdminClient();
    const { data, error } = await admin.rpc("conditions_en_vigueur");
    if (error) throw error;
    if (!data) return jsonResponse({ data: null }, 200, req);

    const lien = await admin.storage.from("conditions").createSignedUrl(data.fichier, DUREE_LIEN_S);
    if (lien.error) throw lien.error;
    return jsonResponse({ data: { version: data.version, url: lien.data.signedUrl } }, 200, req);
  } catch (e) {
    console.error("[conditions]", e instanceof Error ? e.message : (e as { code?: string })?.code ?? "erreur");
    return jsonResponse({ error: "erreur_interne" }, 500, req);
  }
});
