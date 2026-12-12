// supabase/functions/_shared/jetonLien.ts
// ============================================================================
// Jeton d'un lien envoyé à un client sans compte — pièce commune.
// Format : <prefixe>.<id>.<exp>.<sig>, HMAC-SHA256 sur "<prefixe>.<id>.<exp>", base64url.
// Sans état : l'organisation est TOUJOURS dérivée de l'objet porté par le jeton, jamais de
// la requête. Le préfixe signé sépare les usages : un lien de PV (« pv. ») ou de prise de RDV
// (« rdv. ») ne vaut jamais lien de devis (« devis. »), même signé avec le même secret.
//
// Même construction que _shared/pvToken.ts et _shared/autoRdvToken.ts, qui gardent leur propre
// copie tant que leurs edges n'ont pas été redéployées sur celle-ci (passage dédié).
// ============================================================================

import { timingSafeEqual } from "./auth.ts";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VerifJeton = { ok: true; id: string; exp: number } | { ok: false; status: number; error: string };

export interface Jeton {
  /** Un secret d'au moins 32 caractères est posé. */
  configure(): boolean;
  signer(id: string, exp: number): Promise<string>;
  verifier(token: string): Promise<VerifJeton>;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * @param prefixe usage du lien (lettres minuscules), signé avec le jeton
 * @param secrets candidats dans l'ordre de préférence : le premier non vide est retenu
 */
export function creerJeton(prefixe: string, secrets: Array<string | undefined | null>): Jeton {
  if (!/^[a-z]{2,12}$/.test(prefixe)) throw new Error("jetonLien : préfixe invalide");
  const secret = secrets.find((s) => typeof s === "string" && s.length > 0) || "";

  async function hmac(message: string): Promise<string> {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
    return base64UrlEncode(new Uint8Array(sig));
  }

  const configure = () => secret.length >= 32;

  return {
    configure,
    async signer(id: string, exp: number): Promise<string> {
      const base = `${prefixe}.${id}.${exp}`;
      return `${base}.${await hmac(base)}`;
    },
    async verifier(token: string): Promise<VerifJeton> {
      if (!configure()) return { ok: false, status: 500, error: "secret_non_configure" };
      if (!token) return { ok: false, status: 400, error: "invalid_token" };
      const parts = token.split(".");
      if (parts.length !== 4 || parts[0] !== prefixe) return { ok: false, status: 400, error: "invalid_token" };
      const [, id, expStr, sig] = parts;
      if (!UUID_RE.test(id) || !/^\d{9,11}$/.test(expStr)) return { ok: false, status: 400, error: "invalid_token" };
      const attendu = await hmac(`${prefixe}.${id}.${expStr}`);
      if (!timingSafeEqual(sig, attendu)) return { ok: false, status: 401, error: "signature_mismatch" };
      const exp = Number.parseInt(expStr, 10);
      if (exp < Math.floor(Date.now() / 1000)) return { ok: false, status: 410, error: "token_expired" };
      return { ok: true, id, exp };
    },
  };
}
