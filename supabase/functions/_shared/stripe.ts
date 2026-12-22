// Client HTTP Stripe (version d'API fixée) pour la mensualisation : mandat SEPA par session Checkout en mode setup,
// puis un PaymentIntent hors session par échéance. Sans SDK : fetch vers https://api.stripe.com, corps
// application/x-www-form-urlencoded. Le fetch est injectable pour les tests. Aucune méthode ne lève : tout échec
// (HTTP, réseau, délai, réponse inattendue) revient sous la forme { ok: false, status, code, type, message, paymentIntentId }.
// La clé restreinte ne figure jamais dans un message d'erreur. Aucune méthode n'envoie payment_method_types : les moyens
// de paiement viennent toujours de la configuration dédiée (payment_method_configuration).
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { timingSafeEqual } from "./auth.ts";

export const STRIPE_API_VERSION = "2026-09-30.endive";
export type StripeMode = "test" | "live";
export type StripeResultat<T> =
  | { ok: true; data: T }
  | {
    ok: false;
    status: number;
    code: string;
    type: string | null;
    message: string;
    paymentIntentId: string | null;
    /** Paramètre en cause selon Stripe (error.param), ex. "customer" ou "payment_method_configuration". */
    param?: string | null;
  };

const BASE = "https://api.stripe.com";
const DELAI_MS = 20_000;
const TOLERANCE_S = 300;
const PMC_RE = /^pmc_[A-Za-z0-9]+$/;
const CLE_COFFRE = "stripe:restricted_key";

// deno-lint-ignore no-explicit-any
type Json = any;

const texte = (v: Json): string | null => (typeof v === "string" && v !== "" ? v : null);
/** Identifiant d'une ressource liée : chaîne, ou objet développé ({ id }). */
const idLie = (v: Json): string | null => texte(v) ?? (v && typeof v === "object" ? texte(v.id) : null);

/** 'test' pour rk_test_…, 'live' pour rk_live_…, null pour tout le reste (sk_, pk_, vide). */
export function modeDeLaCle(cle: string): StripeMode | null {
  const m = typeof cle === "string" ? /^rk_(test|live)_[A-Za-z0-9]+$/.exec(cle) : null;
  return m ? (m[1] as StripeMode) : null;
}

function echec(
  status: number,
  code: string,
  message: string,
  type: string | null = null,
  paymentIntentId: string | null = null,
  param: string | null = null,
): StripeResultat<never> {
  return { ok: false, status, code, type, message, paymentIntentId, param };
}

/** Retire du texte la clé exacte, puis tout motif de clé Stripe (y compris une clé reproduite sous forme échappée). */
function purger(t: string, cle: string): string {
  const sansCle = cle ? t.split(cle).join("[clé]") : t;
  return sansCle.replace(/\b[rs]k_(test|live)_[A-Za-z0-9]+/g, "[clé]");
}

/** Adresse de session suivie seulement en https sur stripe.com ou un de ses sous-domaines. */
function urlStripeSure(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "stripe.com" || u.hostname.endsWith(".stripe.com"));
  } catch {
    return false;
  }
}

/**
 * Encodeur à crochets : { metadata: { org_id: "x" }, preferred_locales: ["fr"] } ⇒
 * metadata%5Borg_id%5D=x&preferred_locales%5B0%5D=fr. Clés et valeurs passées par encodeURIComponent ; undefined et
 * null omis.
 */
export function encoderFormulaire(obj: Record<string, unknown>): string {
  const paires: string[] = [];
  const parcourir = (valeur: unknown, cle: string) => {
    if (valeur === undefined || valeur === null) return;
    if (Array.isArray(valeur)) {
      valeur.forEach((v, i) => parcourir(v, `${cle}[${i}]`));
    } else if (typeof valeur === "object") {
      for (const [k, v] of Object.entries(valeur as Record<string, unknown>)) parcourir(v, `${cle}[${k}]`);
    } else {
      paires.push(`${encodeURIComponent(cle)}=${encodeURIComponent(String(valeur))}`);
    }
  };
  for (const [k, v] of Object.entries(obj)) parcourir(v, k);
  return paires.join("&");
}

export function creerStripe(opts: { cleRestreinte: string; fetchImpl?: typeof fetch; timeoutMs?: number }) {
  const cle = opts.cleRestreinte;
  const delaiMs = opts.timeoutMs ?? DELAI_MS;
  const f: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a));

  /** Appel brut : statut et corps JSON (null si vide ou illisible hors 2xx), ou un échec réseau. Ne lève jamais. */
  async function appeler(
    method: "GET" | "POST",
    chemin: string,
    corps?: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<{ status: number; json: Json } | { reseau: string }> {
    const entetes: Record<string, string> = {
      Authorization: `Bearer ${cle}`,
      "Stripe-Version": STRIPE_API_VERSION,
    };
    if (method === "POST") {
      entetes["Content-Type"] = "application/x-www-form-urlencoded";
      // Toujours la clé reçue (contrôlée par executer) : le client n'en invente jamais.
      entetes["Idempotency-Key"] = idempotencyKey as string;
    }
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), delaiMs);
    try {
      const rep = await f(BASE + chemin, {
        method,
        headers: entetes,
        body: corps === undefined ? undefined : encoderFormulaire(corps),
        signal: ctrl.signal,
      });
      const succes = rep.status >= 200 && rep.status < 300;
      let brut: string;
      try {
        brut = await rep.text();
      } catch (e) {
        // Lecture interrompue sur un 2xx : l'effet a pu avoir lieu côté Stripe, l'échec doit rester réessayable.
        if (succes) throw e;
        brut = "";
      }
      // Sur un 2xx, corps vide ou illisible : l'effet a pu avoir lieu, résultat incertain ⇒ reseau (réessayable avec
      // la même clé d'idempotence).
      if (succes && !brut) throw new Error("corps de réponse vide");
      let json: Json = null;
      try {
        json = brut ? JSON.parse(brut) : null;
      } catch (e) {
        if (succes) throw e;
        json = null;
      }
      return { status: rep.status, json };
    } catch (e) {
      const detail = ctrl.signal.aborted ? "délai dépassé" : (e instanceof Error ? e.message : String(e));
      return { reseau: purger(`Appel Stripe impossible : ${detail}`, cle) };
    } finally {
      clearTimeout(minuteur);
    }
  }

  /** Réponse non 2xx ⇒ échec typé : code = error.code ?? error.type ?? http_<status>. */
  function erreurHttp(status: number, json: Json): StripeResultat<never> {
    const e = json?.error;
    const type = texte(e?.type);
    const code = texte(e?.code) ?? type ?? `http_${status}`;
    const message = purger(texte(e?.message) ?? `Réponse HTTP ${status}`, cle);
    return echec(status, code, message, type, idLie(e?.payment_intent), texte(e?.param));
  }

  /**
   * Exécute un appel et extrait les champs attendus ; lire rend null si la réponse est incomplète. Un POST sans clé
   * d'idempotence (absente, vide, espaces) est refusé sans appel réseau. idSurEchec : paymentIntentId rendu avec un
   * reponse_invalide (un PaymentIntent créé mais mal décrit reste ainsi retrouvable).
   */
  async function executer<T>(
    method: "GET" | "POST",
    chemin: string,
    corps: Record<string, unknown> | undefined,
    idempotencyKey: string | undefined,
    lire: (r: Json) => T | null,
    idSurEchec?: (r: Json) => string | null,
  ): Promise<StripeResultat<T>> {
    if (method === "POST" && (typeof idempotencyKey !== "string" || idempotencyKey.trim() === "")) {
      return echec(0, "idempotence_manquante", "Clé d'idempotence absente : création refusée");
    }
    const rep = await appeler(method, chemin, corps, idempotencyKey);
    if ("reseau" in rep) return echec(0, "reseau", rep.reseau);
    if (rep.status < 200 || rep.status >= 300) return erreurHttp(rep.status, rep.json);
    const r = rep.json;
    const objet = r && typeof r === "object" && !Array.isArray(r);
    const data = objet ? lire(r) : null;
    if (data === null) {
      return echec(
        rep.status,
        "reponse_invalide",
        `Réponse Stripe incomplète (${chemin.split("?")[0]})`,
        null,
        objet && idSurEchec ? idSurEchec(r) : null,
      );
    }
    return { ok: true, data };
  }

  const id = encodeURIComponent;

  return {
    creerClient(p: {
      email: string;
      nom: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }): Promise<StripeResultat<{ id: string }>> {
      return executer(
        "POST",
        "/v1/customers",
        { email: p.email, name: p.nom, preferred_locales: ["fr"], metadata: p.metadata },
        p.idempotencyKey,
        (r) => (texte(r.id) ? { id: r.id as string } : null),
      );
    },

    creerSessionMandat(p: {
      customerId: string;
      paymentMethodConfiguration: string;
      successUrl: string;
      cancelUrl: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }): Promise<StripeResultat<{ id: string; url: string; expiresAt: number; livemode: boolean }>> {
      return executer(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "setup",
          currency: "eur",
          customer: p.customerId,
          payment_method_configuration: p.paymentMethodConfiguration,
          success_url: p.successUrl,
          cancel_url: p.cancelUrl,
          locale: "fr",
          metadata: p.metadata,
          setup_intent_data: { metadata: p.metadata },
        },
        p.idempotencyKey,
        (r) =>
          texte(r.id) && urlStripeSure(r.url) && Number.isInteger(r.expires_at) && typeof r.livemode === "boolean"
            ? { id: r.id as string, url: r.url as string, expiresAt: r.expires_at as number, livemode: r.livemode as boolean }
            : null,
      );
    },

    lireSession(sessionId: string): Promise<
      StripeResultat<{
        id: string;
        status: string;
        mode: string;
        setupIntentId: string | null;
        customerId: string | null;
        mensualisationId: string | null;
        livemode: boolean;
      }>
    > {
      return executer(
        "GET",
        `/v1/checkout/sessions/${id(sessionId)}`,
        undefined,
        undefined,
        (r) =>
          texte(r.id) && texte(r.status) && texte(r.mode) && typeof r.livemode === "boolean"
            ? {
              id: r.id as string,
              status: r.status as string,
              mode: r.mode as string,
              setupIntentId: idLie(r.setup_intent),
              customerId: idLie(r.customer),
              mensualisationId: texte(r.metadata?.mensualisation_id),
              livemode: r.livemode as boolean,
            }
            : null,
      );
    },

    lireSetupIntent(setupIntentId: string): Promise<
      StripeResultat<{ status: string; customerId: string | null; paymentMethodId: string | null; mandateId: string | null }>
    > {
      return executer(
        "GET",
        `/v1/setup_intents/${id(setupIntentId)}`,
        undefined,
        undefined,
        (r) =>
          texte(r.status)
            ? {
              status: r.status as string,
              customerId: idLie(r.customer),
              paymentMethodId: idLie(r.payment_method),
              mandateId: idLie(r.mandate),
            }
            : null,
      );
    },

    lireMoyenPaiement(paymentMethodId: string): Promise<StripeResultat<{ type: string }>> {
      return executer(
        "GET",
        `/v1/payment_methods/${id(paymentMethodId)}`,
        undefined,
        undefined,
        (r) => (texte(r.type) ? { type: r.type as string } : null),
      );
    },

    lireMandat(mandateId: string): Promise<StripeResultat<{ status: string }>> {
      return executer(
        "GET",
        `/v1/mandates/${id(mandateId)}`,
        undefined,
        undefined,
        (r) => (texte(r.status) ? { status: r.status as string } : null),
      );
    },

    creerPaiement(p: {
      customerId: string;
      paymentMethodId: string;
      mandateId: string;
      paymentMethodConfiguration: string;
      montantCentimes: number;
      description: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }): Promise<StripeResultat<{ id: string; status: string }>> {
      if (!Number.isSafeInteger(p.montantCentimes) || p.montantCentimes <= 0) {
        return Promise.resolve(echec(0, "montant_invalide", "Montant : entier de centimes strictement positif"));
      }
      return executer(
        "POST",
        "/v1/payment_intents",
        {
          amount: p.montantCentimes,
          currency: "eur",
          customer: p.customerId,
          payment_method: p.paymentMethodId,
          mandate: p.mandateId,
          off_session: true,
          confirm: true,
          payment_method_configuration: p.paymentMethodConfiguration,
          automatic_payment_methods: { enabled: true, allow_redirects: "never" },
          description: p.description,
          metadata: p.metadata,
        },
        p.idempotencyKey,
        (r) => (texte(r.id) && texte(r.status) ? { id: r.id as string, status: r.status as string } : null),
        (r) => texte(r.id),
      );
    },

    /**
     * Une page de 100 au plus ; complet = false si Stripe signale d'autres paiements (has_more). `creeDepuis` (secondes
     * Unix, entier positif) : seulement les paiements créés depuis cet instant (`created[gte]`), pour ne pas buter sur la
     * limite de 100 ; une valeur invalide est ignorée (liste sans filtre).
     */
    listerPaiementsClient(customerId: string, opts: { creeDepuis?: number } = {}): Promise<
      StripeResultat<{ paiements: Array<{ id: string; status: string; echeanceId: string | null }>; complet: boolean }>
    > {
      const depuis = Number.isSafeInteger(opts.creeDepuis) && (opts.creeDepuis as number) > 0
        ? `&created%5Bgte%5D=${opts.creeDepuis}`
        : "";
      return executer(
        "GET",
        `/v1/payment_intents?customer=${id(customerId)}&limit=100${depuis}`,
        undefined,
        undefined,
        (r) => {
          if (!Array.isArray(r.data)) return null;
          const paiements: Array<{ id: string; status: string; echeanceId: string | null }> = [];
          for (const pi of r.data) {
            if (!texte(pi?.id) || !texte(pi?.status)) return null;
            paiements.push({ id: pi.id, status: pi.status, echeanceId: texte(pi.metadata?.echeance_id) });
          }
          return { paiements, complet: r.has_more !== true };
        },
      );
    },

    // ── Abonnement à Arpet (compte Stripe d'Arpet, jamais celui d'une entreprise cliente) ──

    /** Le prix actif de cette clé. Absent ou en double ⇒ data null : on ne vend pas au hasard. */
    lirePrix(lookupKey: string): Promise<StripeResultat<PrixStripe | null>> {
      return executer(
        "GET",
        `/v1/prices?lookup_keys%5B0%5D=${id(lookupKey)}&active=true&limit=2`,
        undefined,
        undefined,
        (r) => (Array.isArray(r.data) ? { liste: r.data as Json[] } : null),
      ).then((rep) => {
        if (!rep.ok) return rep;
        const p = rep.data.liste.length === 1 ? rep.data.liste[0] : null;
        return {
          ok: true as const,
          data: p && texte(p.id) && Number.isSafeInteger(p.unit_amount)
            ? {
              id: p.id as string,
              montantCentimes: p.unit_amount as number,
              devise: texte(p.currency),
              intervalle: texte(p.recurring?.interval),
              nombre: Number(p.recurring?.interval_count),
              tauxTva: texte(p.metadata?.taux_tva),
            }
            : null,
        };
      });
    },

    lireTauxTva(tauxId: string): Promise<StripeResultat<{ pourcent: number; inclus: boolean; actif: boolean }>> {
      return executer(
        "GET",
        `/v1/tax_rates/${id(tauxId)}`,
        undefined,
        undefined,
        (r) =>
          typeof r.percentage === "number" && typeof r.inclusive === "boolean"
            ? { pourcent: r.percentage as number, inclus: r.inclusive as boolean, actif: r.active === true }
            : null,
      );
    },

    /** Statuts de tous les abonnements du client, terminés compris. */
    listerStatutsAbonnements(customerId: string): Promise<StripeResultat<{ statuts: string[] }>> {
      return executer(
        "GET",
        `/v1/subscriptions?customer=${id(customerId)}&status=all&limit=100`,
        undefined,
        undefined,
        (r) => (Array.isArray(r.data) ? { statuts: r.data.map((a: Json) => String(a?.status ?? "")) } : null),
      );
    },

    /**
     * Page de paiement d'un abonnement. Moyens de paiement : ceux du compte Stripe (carte, prélèvement SEPA), jamais
     * listés ici. finEssai (secondes Unix) : premier paiement à cette date ; null ⇒ tout de suite.
     */
    creerSessionAbonnement(p: {
      customerId: string;
      prixId: string;
      tauxTva: string;
      finEssai: number | null;
      successUrl: string;
      cancelUrl: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }): Promise<StripeResultat<{ url: string }>> {
      return executer(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "subscription",
          customer: p.customerId,
          customer_update: { name: "auto", address: "auto" },
          billing_address_collection: "required",
          tax_id_collection: { enabled: true },
          line_items: [{ price: p.prixId, quantity: 1, tax_rates: [p.tauxTva] }],
          subscription_data: { metadata: p.metadata, trial_end: p.finEssai },
          branding_settings: { display_name: "Arpet" },
          success_url: p.successUrl,
          cancel_url: p.cancelUrl,
          locale: "fr",
          metadata: p.metadata,
        },
        p.idempotencyKey,
        (r) => (urlStripeSure(r.url) ? { url: r.url as string } : null),
      );
    },

    creerSessionPortail(p: { customerId: string; returnUrl: string; idempotencyKey: string }): Promise<StripeResultat<{ url: string }>> {
      return executer(
        "POST",
        "/v1/billing_portal/sessions",
        { customer: p.customerId, return_url: p.returnUrl, locale: "fr" },
        p.idempotencyKey,
        (r) => (urlStripeSure(r.url) ? { url: r.url as string } : null),
      );
    },

    /** periodeFin : fin de la période payée (ou offerte), ou date d'arrêt si une résiliation est programmée. */
    lireAbonnement(abonnementId: string): Promise<
      StripeResultat<{ id: string; statut: string; customerId: string; periodeFin: string | null; resiliationPrevue: boolean }>
    > {
      return executer("GET", `/v1/subscriptions/${id(abonnementId)}`, undefined, undefined, (r) => {
        const customerId = idLie(r.customer);
        if (!texte(r.id) || !texte(r.status) || !customerId) return null;
        // Depuis l'API 2025, la période est portée par les lignes de l'abonnement.
        const fins = (Array.isArray(r.items?.data) ? r.items.data : [])
          .map((l: Json) => l?.current_period_end)
          .filter((n: unknown) => Number.isSafeInteger(n)) as number[];
        const arret = Number.isSafeInteger(r.cancel_at) ? (r.cancel_at as number) : null;
        const fin = arret ?? (fins.length ? Math.max(...fins) : null);
        return {
          id: r.id as string,
          statut: r.status as string,
          customerId,
          periodeFin: fin === null ? null : new Date(fin * 1000).toISOString(),
          resiliationPrevue: r.cancel_at_period_end === true || arret !== null,
        };
      });
    },
  };
}

export type StripeClient = ReturnType<typeof creerStripe>;

export interface PrixStripe {
  id: string;
  montantCentimes: number;
  devise: string | null;
  intervalle: string | null;
  nombre: number;
  /** Identifiant du taux de TVA (txr_…), rangé dans les métadonnées du prix. */
  tauxTva: string | null;
}

/**
 * Client de l'organisation. null si settings.stripe.mode n'est ni test ni live, si payment_method_configuration ne
 * suit pas /^pmc_[A-Za-z0-9]+$/, si la clé manque au coffre (`stripe:restricted_key`), ou si modeDeLaCle(clé) ≠ mode.
 */
export async function clientStripeOrg(
  admin: SupabaseClient,
  orgId: string,
  settings: Record<string, unknown> | null | undefined,
): Promise<{ client: StripeClient; mode: StripeMode; paymentMethodConfiguration: string } | null> {
  const stripe = settings?.stripe as Json;
  const mode = stripe?.mode;
  if (mode !== "test" && mode !== "live") return null;
  const pmc = stripe?.payment_method_configuration;
  if (typeof pmc !== "string" || !PMC_RE.test(pmc)) return null;
  const { data, error } = await admin.rpc("org_secret_read", { p_org_id: orgId, p_key: CLE_COFFRE });
  if (error || typeof data !== "string" || !data) return null;
  if (modeDeLaCle(data) !== mode) return null;
  return { client: creerStripe({ cleRestreinte: data }), mode, paymentMethodConfiguration: pmc };
}

/**
 * Stripe-Signature : `t=<secondes>,v1=<hex>[,v1=<hex>…]`. Charge signée `${t}.${corpsBrut}`, HMAC-SHA256 hexadécimal avec
 * le secret tel quel (whsec_…, UTF-8). Vrai si |maintenant − t| ≤ toleranceS et si un des v1 égale l'attendu (temps
 * constant). v0 ignoré. Ne lève jamais.
 */
export async function signatureStripeValide(
  corpsBrut: string,
  entete: string,
  secret: string,
  opts: { maintenant?: () => number; toleranceS?: number } = {},
): Promise<boolean> {
  try {
    if (!secret || !entete) return false;
    let t: string | null = null;
    const v1: string[] = [];
    for (const morceau of entete.split(",")) {
      const i = morceau.indexOf("=");
      if (i < 0) continue;
      const k = morceau.slice(0, i).trim();
      const v = morceau.slice(i + 1).trim();
      if (k === "t" && t === null) t = v;
      else if (k === "v1" && v) v1.push(v.toLowerCase());
    }
    if (t === null || !/^\d+$/.test(t) || v1.length === 0) return false;
    const secondes = Number(t);
    const maintenantMs = (opts.maintenant ?? Date.now)();
    const tolerance = opts.toleranceS ?? TOLERANCE_S;
    if (!Number.isFinite(tolerance) || tolerance < 0) return false;
    if (!Number.isFinite(maintenantMs) || Math.abs(maintenantMs / 1000 - secondes) > tolerance) return false;
    const cleHmac = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cleHmac, new TextEncoder().encode(`${t}.${corpsBrut}`)));
    const attendue = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
    let valide = false;
    for (const s of v1) if (timingSafeEqual(attendue, s)) valide = true;
    return valide;
  } catch {
    return false;
  }
}
