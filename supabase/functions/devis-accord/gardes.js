// supabase/functions/devis-accord/gardes.js
// Règles pures de l'edge `devis-accord` (aucun import : testées par node,
// scripts/devis-accord-edge.test.mjs). Les règles partagées avec l'écran sont dans
// _shared/devisAccord.js.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Chemin du PDF d'un envoi dans le compartiment `quotes`. Toujours DÉRIVÉ, jamais reçu.
 * @param {string} orgId organisation du devis
 * @param {string} quoteId
 * @param {string} envoiId
 * @returns {string | null} null si l'un des trois n'est pas un uuid
 */
export function cheminPdfEnvoi(orgId, quoteId, envoiId) {
  if (![orgId, quoteId, envoiId].every((v) => typeof v === 'string' && UUID_RE.test(v))) return null;
  return `${orgId}/envois/${quoteId}/${envoiId}.pdf`.toLowerCase();
}

/** Version de la mise en page du devis signé (2 : accord posé dans la zone « Bon pour accord » du devis). */
export const VERSION_PDF_ACCORD = 2;

/**
 * Chemin du PDF du devis signé (PDF envoyé + page d'accord). Toujours DÉRIVÉ, jamais reçu.
 * @param {string} orgId organisation du devis
 * @param {string} quoteId
 * @param {string} envoiId
 * @returns {string | null} null si l'un des trois n'est pas un uuid
 */
export function cheminPdfAccord(orgId, quoteId, envoiId) {
  if (![orgId, quoteId, envoiId].every((v) => typeof v === 'string' && UUID_RE.test(v))) return null;
  return `${orgId}/accords/${quoteId}/${envoiId}-v${VERSION_PDF_ACCORD}.pdf`.toLowerCase();
}

/**
 * @param {Uint8Array | null | undefined} octets
 * @returns {boolean} le fichier commence par `%PDF-`
 */
export function estPdf(octets) {
  if (!octets || octets.length < 5) return false;
  return octets[0] === 0x25 && octets[1] === 0x50 && octets[2] === 0x44 && octets[3] === 0x46 && octets[4] === 0x2d;
}

/**
 * @param {unknown} attendue empreinte enregistrée à l'envoi
 * @param {unknown} calculee empreinte du fichier relu
 * @returns {boolean} deux SHA-256 en hexadécimal, égales
 */
export function empreinteConforme(attendue, calculee) {
  const hex = /^[0-9a-f]{64}$/;
  return typeof attendue === 'string' && typeof calculee === 'string'
    && hex.test(attendue) && hex.test(calculee) && attendue === calculee;
}

/**
 * Adresse IP du client : première valeur de `x-forwarded-for`.
 * @param {{ get(nom: string): string | null }} headers
 * @returns {string | null}
 */
export function ipDuClient(headers) {
  const brut = String(headers?.get?.('x-forwarded-for') || '').split(',')[0].trim();
  if (!brut || brut.length > 45 || !/^[0-9a-fA-F:.]+$/.test(brut)) return null;
  return brut;
}

/** Ce que la page publique reçoit de l'entreprise : ce qui figure déjà sur ses documents. */
export const CLES_ENTREPRISE = Object.freeze([
  'brand_name', 'legal_name', 'address', 'postal_code', 'city', 'phone', 'website_url', 'logo_url', 'accent_color',
]);

/**
 * @param {Record<string, unknown> | null | undefined} settings réglages de l'organisation
 * @returns {Record<string, string>} liste fermée, valeurs en texte
 */
export function entreprisePourPage(settings) {
  /** @type {Record<string, string>} */
  const sortie = {};
  for (const cle of CLES_ENTREPRISE) {
    const v = settings?.[cle];
    if (typeof v === 'string' && v.trim()) sortie[cle] = v.trim();
  }
  return sortie;
}

/**
 * Code de refus d'une RPC ou d'une garde → statut HTTP.
 * @param {string} code
 * @returns {number}
 */
export function statutDuRefus(code) {
  if (code === 'deja_repondu' || code === 'devis_modifie') return 409;
  if (code === 'devis_inconnu') return 404;
  if (code === 'devis_expire') return 410;
  if (code === 'not_authorized' || code === 'module_ferme') return 403;
  return 400;
}
