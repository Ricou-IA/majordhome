// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/signature.js — ne pas éditer.
// src/lib/documents/signature.js — signature du texte d'un document (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-12-06-reference-qui-apprend-tranche-1-design.md § 2.4.
// Le même texte (casse, espaces, ordre des pages d'entrée indifférents) donne la même signature : l'ingestion ne le
// traite qu'une fois (RPC `rag_document_signer`). Sous `minCaracteres`, pas de signature : trop court pour identifier.
// Toute modification : `npm run sync:tournee-engine` puis redéployer `documents-ingestion`.

/** Seuil de texte sous lequel on ne signe pas, et préfixe de la signature rangée en base. */
export const SIGNATURE = Object.freeze({ minCaracteres: 500, prefixe: 'sha256:' });

/**
 * Texte normalisé d'un document : pages triées par numéro, minuscules, espaces de toute sorte (U+00A0 et U+202F compris)
 * réduites à une seule, autres caractères de contrôle traités comme des espaces (une seule passe), NFC ; pages jointes par un saut de ligne.
 * @param {Array<{page: number, texte: string}>} pages
 * @returns {string}
 */
export function texteNormalise(pages) {
  return [...(pages ?? [])]
    .sort((a, b) => a.page - b.page)
    .map((p) => String(p.texte ?? '')
      .normalize('NFC')
      .toLowerCase()
      .replace(/[\s\p{Cc}\u00a0\u202f]+/gu, ' ')
      .trim())
    .join('\n');
}

/**
 * Signature du texte : `sha256:` + empreinte hexadécimale du texte normalisé, ou null sous `minCaracteres`.
 * @param {Array<{page: number, texte: string}>} pages
 * @returns {Promise<string|null>}
 */
export async function signatureTexte(pages) {
  const texte = texteNormalise(pages);
  if (texte.length < SIGNATURE.minCaracteres) return null;
  const octets = new TextEncoder().encode(texte);
  const condense = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', octets));
  return SIGNATURE.prefixe + Array.from(condense, (o) => o.toString(16).padStart(2, '0')).join('');
}
