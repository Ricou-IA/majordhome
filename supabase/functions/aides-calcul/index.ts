// aides-calcul — prime CEE d'un devis, calculée par le moteur d'aides MonsieurDPE.
// Spec : docs/superpowers/specs/2026-12-22-aides-cee-devis-design.md
//
// verify_jwt:true + requireOrgMembership + module `aides` + user_can(devis, create ou edit). Deux actions FERMÉES,
// aucun relais générique :
//   - gestes   {}                              les six travaux d'Arpet et leurs questions (GET /gestes)
//   - calculer { …demande, cf. regles.js }     commune relue sur geo.api.gouv.fr, puis /menage et /aides
//
// Le revenu et la composition du foyer ne font que passer : jamais enregistrés, jamais journalisés, envoyés au moteur
// sans nom ni adresse. Un journal ne porte que la route et le statut.
//
// Réponses : HTTP 200 { data, error, detail } où `error` est un CODE (src/lib/aides/demande.js::MESSAGES_AIDES) et
// `detail` le motif du moteur. Les refus d'authentification gardent leurs 401/403.
//
// Secrets : MDH_AIDES_URL, MDH_AIDES_SECRET.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders } from "../_shared/auth.ts";
import { moduleActif } from "../_shared/modules.js";
import { gestesExposes, lireDemande, construireSituation, resultatDepuisAides, lireReponseMoteur } from "./regles.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const AIDES_URL = (Deno.env.get("MDH_AIDES_URL") || "").replace(/\/+$/, "");
const AIDES_SECRET = Deno.env.get("MDH_AIDES_SECRET") || "";
const COMMUNES_URL = "https://geo.api.gouv.fr/communes";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELAI_MS = 10_000;

type Commune = { code: string; codeDepartement: string; codeRegion: string };
type Lecture = { data: unknown; code: string | null; detail: string | null };
const PANNE: Lecture = { data: null, code: "moteur_indisponible", detail: null };

/** Appel du moteur. Ne lève jamais. */
async function moteur(route: "/gestes" | "/menage" | "/aides", envoi?: unknown): Promise<Lecture> {
  if (!AIDES_URL || !AIDES_SECRET) {
    console.error("[aides-calcul] MDH_AIDES_URL ou MDH_AIDES_SECRET absent");
    return PANNE;
  }
  try {
    const r = await fetch(`${AIDES_URL}${route}`, {
      method: envoi === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", "x-aides-secret": AIDES_SECRET },
      ...(envoi === undefined ? {} : { body: JSON.stringify(envoi) }),
      signal: AbortSignal.timeout(DELAI_MS),
    });
    const lecture = lireReponseMoteur(r.status, await r.json().catch(() => null)) as Lecture;
    if (lecture.code) console.error(`[aides-calcul] ${route} HTTP ${r.status} : ${lecture.code}`);
    return lecture;
  } catch {
    console.error(`[aides-calcul] ${route} injoignable`);
    return PANNE;
  }
}

/** Département et région de la commune : ils ne se déduisent pas du code. `null` = inconnue, `undefined` = panne. */
async function lireCommune(codeInsee: string): Promise<Commune | null | undefined> {
  try {
    const r = await fetch(`${COMMUNES_URL}/${codeInsee}?fields=nom,code,codeDepartement,codeRegion`, { signal: AbortSignal.timeout(DELAI_MS) });
    if (r.status === 404) return null;
    if (!r.ok) {
      console.error(`[aides-calcul] communes HTTP ${r.status}`);
      return undefined;
    }
    const c = await r.json();
    return c?.code && c?.codeDepartement && c?.codeRegion ? c as Commune : null;
  } catch {
    console.error("[aides-calcul] communes injoignables");
    return undefined;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405, req);

  let body: Record<string, unknown> = {};
  try { body = (await req.json()) ?? {}; } catch { body = {}; }
  const orgId = typeof body.org_id === "string" ? body.org_id : "";
  if (!UUID.test(orgId)) return jsonResponse({ error: "org_id requis" }, 400, req);

  const auth = await requireOrgMembership(req, { orgId });
  if (!auth.ok) return auth.response;

  const ok = (data: unknown) => jsonResponse({ data, error: null, detail: null }, 200, req);
  const refus = (code: string, detail: string | null = null) => jsonResponse({ data: null, error: code, detail }, 200, req);

  const { data: org, error: errOrg } = await auth.supabase.schema("core").from("organizations")
    .select("settings").eq("id", orgId).maybeSingle();
  if (errOrg) {
    console.error("[aides-calcul] lecture de l'organisation impossible");
    return jsonResponse({ error: "Lecture de l'organisation impossible" }, 500, req);
  }
  if (!moduleActif(org?.settings, "aides")) return refus("module_ferme");

  const user = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const droits = await Promise.all(["create", "edit"].map((p_action) => user.rpc("user_can", { p_org_id: orgId, p_resource: "devis", p_action })));
  if (!droits.some((d) => !d.error && d.data === true)) return refus("droit_requis");

  if (body.action === "gestes") {
    const r = await moteur("/gestes");
    return r.code ? refus(r.code, r.detail) : ok(gestesExposes(r.data));
  }
  if (body.action !== "calculer") return refus("demande_invalide");

  const annee = new Date().getFullYear();
  const { demande, erreur } = lireDemande(body.demande, annee);
  if (!demande) return refus("demande_invalide", erreur);
  const { geste, code_insee, cout_ttc } = demande as { geste: string; code_insee: string; cout_ttc: number | null };

  const commune = await lireCommune(code_insee);
  if (commune === undefined) return refus("moteur_indisponible");
  if (commune === null) return refus("commune_inconnue");

  const situation = construireSituation(demande, commune, annee);
  const [menage, aides] = await Promise.all([
    moteur("/menage", { situation }),
    moteur("/aides", { geste, situation, ...(cout_ttc ? { coutTravaux: cout_ttc } : {}) }),
  ]);
  // Le refus du calcul passe avant celui du classement : c'est lui qui dit ce qui manque.
  const echec = aides.code ? aides : menage.code ? menage : null;
  if (echec) return refus(echec.code as string, echec.detail);
  return ok(resultatDepuisAides(aides.data, String((menage.data as { classe?: string }).classe ?? "")));
});
