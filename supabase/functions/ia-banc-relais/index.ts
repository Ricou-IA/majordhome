// ============================================================================
// ia-banc-relais — relais TEMPORAIRE du banc « Demander à la notice » (scripts/ia/banc-notice.mjs --relais)
// ============================================================================
//
// Le banc tourne sur un poste et n'a pas la clé Anthropic : ce relais fait l'appel avec le secret ANTHROPIC_API_KEY
// des edges, sans jamais le renvoyer. Garde : Authorization: Bearer <MDH_IMPORT_SECRET> (secret des jobs lancés
// depuis un poste), verify_jwt = false. Corps relayé tel quel vers POST /v1/messages, avec trois bornes : modèles du
// socle IA seulement, pas de flux, max_tokens ≤ 8 000. Rien n'est journalisé du corps ni de la réponse.
//
// À SUPPRIMER après le banc (supabase functions delete ia-banc-relais).

import { requireSharedSecret, jsonResponse } from "../_shared/auth.ts";

const MODELES = new Set(["claude-haiku-5-5", "claude-sonnet-5-5"]);
const MAX_TOKENS = 8000;

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const refus = requireSharedSecret(req, Deno.env.get("MDH_IMPORT_SECRET") || "", "MDH_IMPORT_SECRET");
  if (refus) return refus;

  const cle = Deno.env.get("ANTHROPIC_API_KEY") || "";
  if (!cle) return jsonResponse({ error: "ANTHROPIC_API_KEY not configured" }, 500);

  let corps: Record<string, unknown>;
  try {
    corps = await req.json();
  } catch {
    return jsonResponse({ error: "corps_invalide" }, 400);
  }
  if (!corps || typeof corps !== "object" || Array.isArray(corps)) return jsonResponse({ error: "corps_invalide" }, 400);
  if (!MODELES.has(String(corps.model))) return jsonResponse({ error: "modele_refuse" }, 400);
  if (corps.stream) return jsonResponse({ error: "flux_refuse" }, 400);
  const max = Number(corps.max_tokens);
  if (!Number.isInteger(max) || max < 1 || max > MAX_TOKENS) return jsonResponse({ error: "max_tokens_refuse" }, 400);

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": cle, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(corps),
  });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
});
