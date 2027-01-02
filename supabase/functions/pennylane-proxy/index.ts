// ============================================================================
// pennylane-proxy — Edge Function proxy sécurisé vers API Pennylane V2
// ============================================================================
//
// Toutes les requêtes frontend vers Pennylane passent par ce proxy.
// Le token API Pennylane ne transite JAMAIS côté client.
//
// Interface :
//   POST /functions/v1/pennylane-proxy
//   Authorization: Bearer <supabase_jwt>
//   Body: { method: "GET"|"POST"|"PUT", path: "/quotes", body?: {...} }
//
// Sécurité (P0.3 — 2026-05-21, refactor helper P0.25 — 2026-05-21) :
//   - verify_jwt: true (JWT Supabase requis)
//   - requireOrgMembership({ orgSettingsFilter: settings.pennylane.enabled })
//     → user doit être membre d'au moins une org Pennylane-enabled (sinon 403)
//   - Droits de la personne (lot 4, 2027-01-02, regles.js) : un devis n'est rendu qu'à qui peut
//     le voir ; créer un client, un devis ou une facture suit la grille. Demande la RPC
//     `user_portees` (migration 20270111_1) : la migration passe AVANT cette edge.
//   - Allowlist paths : /customers, /customer_invoices, /quotes, /ledger_accounts
//   - Allowlist méthodes par path (GET partout, POST/PUT restreints)
//   - DELETE et PATCH bloqués partout
//   - Retry automatique sur 429 (rate limit Pennylane : 25 req / 5s)
// ============================================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  corsHeaders,
  jsonResponse,
  requireOrgMembership,
} from "../_shared/auth.ts";
import {
  adresseDirecte,
  demandePermise,
  devisDeLaListe,
  devisVise,
  droitsUtiles,
  lectureDeDevis,
  listeReduite,
} from "./regles.js";

const PENNYLANE_API_TOKEN = Deno.env.get("PENNYLANE_API_TOKEN") || "";
const PENNYLANE_BASE_URL =
  Deno.env.get("PENNYLANE_BASE_URL") ||
  "https://app.pennylane.com/api/external/v2";

const MAX_RETRIES = 3;

// ---------------------------------------------------------------------------
// Allowlist paths × méthodes
// ---------------------------------------------------------------------------
// Chaque entrée : { prefix, methods, exactMethods? }. Un path est autorisé si :
//   - son chemin (avant le `?`) commence par `prefix`
//   - la méthode est dans `methods`
//   - OU le chemin est EXACTEMENT `prefix` et la méthode est dans `exactMethods`
//     (création d'une facture : `POST /customer_invoices` — les sous-routes
//     `/{id}/finalize`, `/{id}/send_by_email`… restent bloquées, spec 2026-09-21)
// DELETE et PATCH ne sont autorisés nulle part.
// ---------------------------------------------------------------------------
// `/journals` et `PUT /ledger_entries/{id}` retirés le 2026-09-28 : le déplacement
// d'une facture vers un journal dédié est refusé par Pennylane (422), voie close.
const ALLOWED_ROUTES: { prefix: string; methods: string[]; exactMethods?: string[] }[] = [
  { prefix: "/customers", methods: ["GET", "POST"] },
  { prefix: "/customer_invoices", methods: ["GET"], exactMethods: ["POST"] },
  { prefix: "/quotes", methods: ["GET", "POST", "PUT"] },
  { prefix: "/ledger_accounts", methods: ["GET"] },
];

function isRouteAllowed(method: string, path: string): boolean {
  const cleanPath = path.split("?")[0];
  for (const route of ALLOWED_ROUTES) {
    if (cleanPath === route.prefix || cleanPath.startsWith(route.prefix + "/")) {
      if (route.methods.includes(method)) return true;
      return cleanPath === route.prefix && (route.exactMethods ?? []).includes(method);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Appel Pennylane avec retry sur 429
// ---------------------------------------------------------------------------

async function callPennylane(
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; data: unknown }> {
  const url = `${PENNYLANE_BASE_URL}${path}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const init: RequestInit = {
      method,
      headers: {
        Authorization: `Bearer ${PENNYLANE_API_TOKEN}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    };

    if (body && method !== "GET") {
      init.body = JSON.stringify(body);
    }

    const res = await fetch(url, init);

    // Rate limit — retry after delay
    if (res.status === 429 && attempt < MAX_RETRIES) {
      const retryAfter = parseInt(res.headers.get("retry-after") || "2", 10);
      console.log(
        `[pennylane-proxy] 429 rate limited, retry in ${retryAfter}s (attempt ${attempt + 1}/${MAX_RETRIES})`,
      );
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }

    const data = res.status === 204 ? null : await res.json();
    return { status: res.status, data };
  }

  return { status: 429, data: { error: "Rate limit exceeded after retries" } };
}

// ---------------------------------------------------------------------------
// Droits de la personne (regles.js), lus avec SON jeton
// ---------------------------------------------------------------------------

function clientDeLaPersonne(req: Request) {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Parmi ces devis, ceux que la personne peut voir : la vue porte déjà sa portée (20270110_2). */
async function devisVisibles(
  user: ReturnType<typeof clientDeLaPersonne>,
  orgId: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await user.from("majordhome_pennylane_quotes")
    .select("pennylane_quote_id").eq("org_id", orgId).in("pennylane_quote_id", ids);
  if (error) throw new Error("droits_illisibles");
  return new Set((data ?? []).map((q: { pennylane_quote_id: number }) => String(q.pennylane_quote_id)));
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed — use POST" }, 405);
  }

  try {
    // Auth + membership user × org Pennylane-enabled via helper partagé (P0.25).
    const auth = await requireOrgMembership(req, {
      orgSettingsFilter: (s) => {
        const pl = s.pennylane as { enabled?: boolean } | undefined;
        return pl?.enabled === true;
      },
    });
    if (!auth.ok) return auth.response;
    const { userId, orgId } = auth;

    // Parser le body de la requête proxy
    const { method, path, body } = await req.json();

    if (!method || !path) {
      return jsonResponse(
        { error: "Missing required fields: method, path" },
        400,
      );
    }

    const upperMethod = String(method).toUpperCase();

    // Bloquer explicitement DELETE et PATCH
    if (upperMethod === "DELETE" || upperMethod === "PATCH") {
      console.warn(
        `[pennylane-proxy] user ${userId} (org ${orgId}) attempted ${upperMethod} ${path} — blocked`,
      );
      return jsonResponse(
        { error: `Method ${upperMethod} not allowed via proxy` },
        405,
      );
    }

    // Le path commence par / et ne cache pas une autre adresse (regles.js)
    if (!adresseDirecte(path)) {
      return jsonResponse({ error: "Path must start with / and contain no detour" }, 400);
    }

    // Allowlist check
    if (!isRouteAllowed(upperMethod, path)) {
      console.warn(
        `[pennylane-proxy] user ${userId} (org ${orgId}) attempted ${upperMethod} ${path} — not in allowlist`,
      );
      return jsonResponse(
        { error: `Route not allowed: ${upperMethod} ${path}` },
        403,
      );
    }

    // Droits de la personne. Qui voit tous les devis passe sans tri ; les autres, devis par devis.
    const user = clientDeLaPersonne(req);
    const { data: portees, error: porteesError } = await user.rpc("user_portees", {
      p_org_id: orgId,
      p_droits: droitsUtiles(upperMethod, path),
    });
    if (porteesError) {
      console.error("[pennylane-proxy] droits illisibles:", porteesError.message);
      return jsonResponse({ error: "droits_illisibles" }, 500);
    }
    const trier = lectureDeDevis(upperMethod, path) && portees?.["devis.view"] !== "tous";
    const vise = trier ? devisVise(path) : null;
    const permis = trier
      ? vise === null || (vise !== undefined && (await devisVisibles(user, orgId, [vise])).has(vise))
      : demandePermise(upperMethod, path, portees);
    if (!permis) {
      console.warn(`[pennylane-proxy] user ${userId} (org ${orgId}) ${upperMethod} ${path} — droit_requis`);
      return jsonResponse({ error: "droit_requis" }, 403);
    }

    // Vérifier que le token Pennylane est configuré
    if (!PENNYLANE_API_TOKEN) {
      return jsonResponse(
        { error: "Pennylane API token not configured" },
        500,
      );
    }

    console.log(
      `[pennylane-proxy] ${upperMethod} ${path} by user ${userId} (org ${orgId})`,
    );

    const result = await callPennylane(upperMethod, path, body);

    // Diagnostic (2026-09-22) : sur un refus Pennylane d'une ÉCRITURE, journaliser la
    // charge utile exacte et la réponse complète — la doc PL et l'API réelle divergent
    // (codes TVA, types des champs) et le message d'erreur seul ne dit pas quel champ.
    // Pas de secret dans le corps (le token est dans l'en-tête) ; tronqué à 6 Ko.
    if (result.status >= 400 && upperMethod !== "GET") {
      const dump = JSON.stringify({ path, body, pennylane_status: result.status, response: result.data });
      console.error(`[pennylane-proxy] PL ${result.status} on ${upperMethod} ${path}: ${dump.slice(0, 6000)}`);
    }

    if (trier && vise === null && result.status < 400) {
      const ids = devisDeLaListe(result.data).map((q: { id: number }) => String(q.id));
      result.data = listeReduite(result.data, await devisVisibles(user, orgId, ids));
    }

    return jsonResponse(
      { data: result.data, pennylane_status: result.status },
      result.status >= 200 && result.status < 300 ? 200 : result.status,
    );
  } catch (err) {
    console.error("[pennylane-proxy] Error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Internal error" },
      500,
    );
  }
});
