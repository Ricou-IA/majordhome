// Client HTTP GoCardless (API 2015-07-06) pour la mensualisation : prélèvements SEPA mensuels d'un contrat d'entretien.
// Petit client typé, sans dépendance : le fetch est injectable pour les tests. Aucune méthode ne lève : tout échec
// (HTTP, réseau, délai, réponse inattendue) revient sous la forme { ok: false, status, code, message }.
// Le jeton d'accès ne figure jamais dans un message d'erreur.
import { timingSafeEqual } from "./auth.ts";

export type GcEnv = "sandbox" | "live";
export type GcResultat<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; message: string };

const BASES: Record<GcEnv, string> = {
  sandbox: "https://api-sandbox.gocardless.com",
  live: "https://api.gocardless.com",
};
const VERSION_API = "2015-07-06";
const DELAI_MS = 20_000;
const METADATA_MAX = 3;
const NOM_MAX = 100;
const CONFLIT = "idempotent_creation_conflict";

// deno-lint-ignore no-explicit-any
type Json = any;

const texte = (v: Json): string | null => (typeof v === "string" && v !== "" ? v : null);

/**
 * `prefilled_customer` du parcours : seules les valeurs non vides (après suppression des espaces) ; aucune ⇒ pas de
 * clé du tout (GoCardless refuserait ou afficherait un champ pré-rempli à blanc).
 */
function prefilled(c: { given_name: string; family_name: string; email: string }): { prefilled_customer?: Record<string, string> } {
  const champs = Object.entries({ given_name: c?.given_name, family_name: c?.family_name, email: c?.email })
    .map(([k, v]) => [k, typeof v === "string" ? v.trim() : ""] as const)
    .filter(([, v]) => v !== "");
  return champs.length ? { prefilled_customer: Object.fromEntries(champs) } : {};
}

function echec(status: number, code: string, message: string): GcResultat<never> {
  return { ok: false, status, code, message };
}

/** Retire toute occurrence du jeton d'un texte. */
function purger(texte: string, jeton: string): string {
  return jeton ? texte.split(jeton).join("[jeton]") : texte;
}

function metadataValide(metadata: Record<string, string>): boolean {
  const cles = Object.keys(metadata ?? {});
  return cles.length <= METADATA_MAX && cles.every((k) => typeof metadata[k] === "string");
}

/** Identifiant de la ressource en conflit et présence du motif d'idempotence, au niveau error ou error.errors[0]. */
function lireConflit(corps: Json): { conflit: boolean; id: string | null } {
  const err = corps?.error;
  const premiere = Array.isArray(err?.errors) ? err.errors[0] : undefined;
  const conflit = [err?.reason, err?.code, premiere?.reason, premiere?.code].some((v) => v === CONFLIT);
  const idBrut = err?.links?.conflicting_resource_id ?? premiere?.links?.conflicting_resource_id;
  return { conflit, id: typeof idBrut === "string" && idBrut ? idBrut : null };
}

export function creerGocardless(opts: { accessToken: string; environment: GcEnv; fetchImpl?: typeof fetch; timeoutMs?: number }) {
  const base = BASES[opts.environment];
  const jeton = opts.accessToken;
  const delaiMs = opts.timeoutMs ?? DELAI_MS;
  const f: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a));

  /** Appel brut : renvoie le statut et le corps JSON (ou null), ou un échec réseau. Ne lève jamais. */
  async function appeler(
    method: "GET" | "POST",
    chemin: string,
    corps?: unknown,
    idempotencyKey?: string,
  ): Promise<{ status: number; json: Json } | { reseau: string }> {
    const entetes: Record<string, string> = {
      Authorization: `Bearer ${jeton}`,
      "GoCardless-Version": VERSION_API,
      "Content-Type": "application/json",
    };
    if (method === "POST") entetes["Idempotency-Key"] = idempotencyKey ?? crypto.randomUUID();
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), delaiMs);
    try {
      const rep = await f(base + chemin, {
        method,
        headers: entetes,
        body: corps === undefined ? undefined : JSON.stringify(corps),
        signal: ctrl.signal,
      });
      let texte: string;
      try {
        texte = await rep.text();
      } catch (e) {
        // Lecture du corps interrompue (délai, coupure) : sur un 2xx l'effet a pu avoir lieu côté serveur,
        // l'échec doit rester réessayable (reseau), pas définitif.
        if (rep.status >= 200 && rep.status < 300) throw e;
        texte = "";
      }
      let json: Json = null;
      try {
        json = texte ? JSON.parse(texte) : null;
      } catch {
        json = null;
      }
      return { status: rep.status, json };
    } catch (e) {
      const brut = e instanceof Error ? e.message : String(e);
      const delai = ctrl.signal.aborted ? "délai dépassé" : brut;
      return { reseau: purger(`Appel GoCardless impossible : ${delai}`, jeton) };
    } finally {
      clearTimeout(minuteur);
    }
  }

  /** Transforme une réponse non 2xx en échec typé. */
  function erreurHttp(status: number, json: Json): GcResultat<never> {
    const e = json?.error;
    const premiere = Array.isArray(e?.errors) ? e.errors[0] : undefined;
    const code = String(premiere?.reason ?? e?.type ?? e?.code ?? `http_${status}`);
    const msg = String(premiere?.message ?? e?.message ?? `Réponse HTTP ${status}`);
    return echec(status, code, purger(msg, jeton));
  }

  /**
   * Exécute un appel et extrait la ressource enveloppée sous `enveloppe`.
   * Sur un 409 d'idempotence, relit la ressource en conflit (GET relire(id)) quand `relire` est fourni.
   */
  async function executer<T>(
    method: "GET" | "POST",
    chemin: string,
    enveloppe: string,
    corps: unknown,
    idempotencyKey: string | undefined,
    lire: (ressource: Json) => T | null,
    relire?: (id: string) => string,
  ): Promise<GcResultat<T>> {
    const rep = await appeler(method, chemin, corps, idempotencyKey);
    if ("reseau" in rep) return echec(0, "reseau", rep.reseau);
    if (rep.status >= 200 && rep.status < 300) {
      const ressource = rep.json?.[enveloppe];
      if (!ressource || typeof ressource !== "object") {
        return echec(rep.status, "reponse_invalide", `Réponse GoCardless sans « ${enveloppe} »`);
      }
      const data = lire(ressource);
      if (data === null) return echec(rep.status, "reponse_invalide", `Réponse GoCardless incomplète (« ${enveloppe} »)`);
      return { ok: true, data };
    }
    if (rep.status === 409) {
      const { conflit, id } = lireConflit(rep.json);
      if (conflit && id && relire) {
        const rel = await appeler("GET", relire(id));
        if ("reseau" in rel) return echec(0, "reseau", rel.reseau);
        const ressource = rel.json?.[enveloppe];
        if (rel.status >= 200 && rel.status < 300 && ressource && typeof ressource === "object") {
          const data = lire(ressource);
          if (data === null) return echec(rel.status, "reponse_invalide", `Réponse GoCardless incomplète (« ${enveloppe} »)`);
          return { ok: true, data };
        }
        return rel.status >= 200 && rel.status < 300
          ? echec(rel.status, "reponse_invalide", `Réponse GoCardless sans « ${enveloppe} »`)
          : erreurHttp(rel.status, rel.json);
      }
      if (conflit) return echec(409, CONFLIT, "Création déjà effectuée avec cette clé d'idempotence");
    }
    return erreurHttp(rep.status, rep.json);
  }

  return {
    creerDemandeMandat(p: { metadata: Record<string, string>; idempotencyKey: string }): Promise<GcResultat<{ id: string }>> {
      if (!metadataValide(p.metadata)) {
        return Promise.resolve(echec(0, "metadata_invalide", `metadata : ${METADATA_MAX} clés de texte au plus`));
      }
      return executer(
        "POST",
        "/billing_requests",
        "billing_requests",
        {
          billing_requests: {
            mandate_request: { scheme: "sepa_core", currency: "EUR" },
            metadata: p.metadata,
          },
        },
        p.idempotencyKey,
        (r) => (texte(r.id) ? { id: r.id as string } : null),
        (id) => `/billing_requests/${encodeURIComponent(id)}`,
      );
    },

    // Pas de relecture sur 409 pour cette méthode : aucun GET documenté ne relit un billing_request_flow
    // dans cette version de l'API. On rend { ok: false, status: 409, code: 'idempotent_creation_conflict' } ;
    // l'appelant a déjà stocké l'URL du parcours après le premier succès.
    creerParcours(p: {
      billingRequestId: string;
      redirectUri: string;
      exitUri: string;
      client: { given_name: string; family_name: string; email: string };
      idempotencyKey: string;
    }): Promise<GcResultat<{ id: string; authorisation_url: string; expires_at: string }>> {
      return executer(
        "POST",
        "/billing_request_flows",
        "billing_request_flows",
        {
          billing_request_flows: {
            redirect_uri: p.redirectUri,
            exit_uri: p.exitUri,
            lock_currency: true,
            language: "fr",
            ...prefilled(p.client),
            links: { billing_request: p.billingRequestId },
          },
        },
        p.idempotencyKey,
        (r) =>
          texte(r.id) && texte(r.authorisation_url)
            ? { id: r.id as string, authorisation_url: r.authorisation_url as string, expires_at: String(r.expires_at ?? "") }
            : null,
      );
    },

    lireDemande(id: string): Promise<GcResultat<{ status: string; mandateId: string | null; customerId: string | null }>> {
      return executer(
        "GET",
        `/billing_requests/${encodeURIComponent(id)}`,
        "billing_requests",
        undefined,
        undefined,
        (r) =>
          texte(r.status)
            ? {
              status: r.status as string,
              mandateId: texte(r.links?.mandate_request_mandate),
              customerId: texte(r.links?.customer),
            }
            : null,
      );
    },

    lireMandat(id: string): Promise<GcResultat<{ status: string; next_possible_charge_date: string | null }>> {
      return executer(
        "GET",
        `/mandates/${encodeURIComponent(id)}`,
        "mandates",
        undefined,
        undefined,
        (r) =>
          texte(r.status)
            ? { status: r.status as string, next_possible_charge_date: texte(r.next_possible_charge_date) }
            : null,
      );
    },

    creerEcheancier(p: {
      mandateId: string;
      name: string;
      totalCentimes: number;
      echeances: Array<{ date: string; montantCentimes: number }>;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }): Promise<GcResultat<{ id: string; status: string }>> {
      if (!metadataValide(p.metadata)) {
        return Promise.resolve(echec(0, "metadata_invalide", `metadata : ${METADATA_MAX} clés de texte au plus`));
      }
      const entier = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
      if (
        !entier(p.totalCentimes) || !Array.isArray(p.echeances) || p.echeances.length === 0 ||
        !p.echeances.every((e) => entier(e?.montantCentimes)) ||
        p.echeances.reduce((s, e) => s + e.montantCentimes, 0) !== p.totalCentimes
      ) {
        return Promise.resolve(
          echec(0, "echeancier_invalide", "Échéancier : montants entiers positifs dont la somme égale le total"),
        );
      }
      return executer(
        "POST",
        "/instalment_schedules/create_with_dates",
        "instalment_schedules",
        {
          instalment_schedules: {
            name: p.name.slice(0, NOM_MAX),
            total_amount: p.totalCentimes,
            currency: "EUR",
            instalments: p.echeances.map((e) => ({ charge_date: e.date, amount: e.montantCentimes })),
            retry_if_possible: false,
            metadata: p.metadata,
            links: { mandate: p.mandateId },
          },
        },
        p.idempotencyKey,
        (r) => (texte(r.id) && texte(r.status) ? { id: r.id as string, status: r.status as string } : null),
        (id) => `/instalment_schedules/${encodeURIComponent(id)}`,
      );
    },

    // `metadata` : les seules valeurs texte (posées à la création : mensualisation_id, contract_id, org_id) ; {} sinon.
    lireEcheancier(
      id: string,
    ): Promise<GcResultat<{ status: string; paymentIds: string[]; metadata: Record<string, string> }>> {
      return executer(
        "GET",
        `/instalment_schedules/${encodeURIComponent(id)}`,
        "instalment_schedules",
        undefined,
        undefined,
        (r) =>
          texte(r.status)
            ? {
              status: r.status as string,
              paymentIds: Array.isArray(r.links?.payments) ? r.links.payments.map(String) : [],
              metadata: r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata)
                ? Object.fromEntries(Object.entries(r.metadata).filter(([, v]) => typeof v === "string")) as Record<string, string>
                : {},
            }
            : null,
      );
    },

    lirePaiement(id: string): Promise<GcResultat<{ status: string; charge_date: string; amount: number; instalmentScheduleId: string | null }>> {
      return executer(
        "GET",
        `/payments/${encodeURIComponent(id)}`,
        "payments",
        undefined,
        undefined,
        (r) =>
          texte(r.status) && texte(r.charge_date) && Number.isInteger(r.amount)
            ? {
              status: r.status as string,
              charge_date: r.charge_date as string,
              amount: r.amount as number,
              instalmentScheduleId: texte(r.links?.instalment_schedule),
            }
            : null,
      );
    },
  };
}

/** Contrôle de la signature du webhook : HMAC-SHA256 hexadécimal du corps brut. Ne lève jamais. */
export async function signatureWebhookValide(corpsBrut: string, signatureRecue: string, secret: string): Promise<boolean> {
  try {
    if (!secret || !signatureRecue) return false;
    const recue = signatureRecue.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(recue)) return false;
    const cle = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(corpsBrut)));
    const attendue = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
    return timingSafeEqual(attendue, recue);
  } catch {
    return false;
  }
}
