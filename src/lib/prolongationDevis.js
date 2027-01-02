/**
 * prolongationDevis.js - Arpet
 * ============================================================================
 * Bilan des échéances de devis repoussées dans Pennylane, pour l'écran de réglages. Module PUR (aucun import),
 * testé par scripts/prolongation-devis.test.mjs.
 * La règle elle-même (quels devis, quelle date) vit dans la base : migration 20270109_1. Rien n'en est recopié ici.
 * Les codes de raison sont écrits par l'edge pennylane-quotes-sweep (prolongation.ts).
 * ============================================================================
 */

/** Fenêtre du nombre de prolongations affiché. */
export const JOURS_BILAN = 30;
/** Un devis en échec est retenté après 24 heures : au-delà de 48 heures, son échec n'est plus d'actualité. */
export const HEURES_ECHEC = 48;

const HEURE_MS = 3_600_000;

const PHRASES = {
  montant_different: 'Pennylane a renvoyé un autre montant HT',
  echeance_non_prise: 'Pennylane n’a pas pris la nouvelle date',
  reponse_illisible: 'La réponse de Pennylane est illisible',
  http_401: 'Pennylane refuse la clé d’accès',
  http_403: 'Pennylane refuse la clé d’accès',
  http_404: 'Le devis est introuvable dans Pennylane',
};

/**
 * Raison d'un échec, en français. Un code inconnu est montré tel quel : jamais masqué.
 * @param {string|null|undefined} raison  `http_422 : message de Pennylane`, `montant_different`…
 * @returns {string}
 */
export function raisonLisible(raison) {
  const texte = String(raison ?? '').trim();
  if (!texte) return 'Raison inconnue';
  const [, code, message] = /^(\S+)(?: : (.*))?$/s.exec(texte) ?? [null, texte, ''];
  if (PHRASES[code]) return PHRASES[code];
  if (/^http_5\d\d$/.test(code)) return 'Pennylane était indisponible';
  if (/^http_4\d\d$/.test(code)) return message ? `Pennylane a refusé : ${message}` : 'Pennylane a refusé la modification';
  return texte;
}

const numeroDe = (e) => e.quote_number || `n° ${e.pennylane_quote_id}`;

/**
 * Devis encore en échec : le dernier échec de chacun, sauf s'il a été prolongé depuis.
 * @param {Array<{ pennylane_quote_id: number|string, quote_number?: string|null, raison?: string|null, termine_at: string }>} echecs
 * @param {Array<{ pennylane_quote_id: number|string, termine_at: string }>} [reussites]
 * @returns {Array<{ id: string, numero: string, phrase: string }>}  du plus récent au plus ancien
 */
export function echecsEnCours(echecs = [], reussites = []) {
  const prolongeLe = new Map();
  for (const r of reussites) {
    const id = String(r.pennylane_quote_id);
    prolongeLe.set(id, Math.max(prolongeLe.get(id) ?? 0, Date.parse(r.termine_at)));
  }
  const vus = new Set();
  const sortie = [];
  for (const e of [...echecs].sort((a, b) => Date.parse(b.termine_at) - Date.parse(a.termine_at))) {
    const id = String(e.pennylane_quote_id);
    if (vus.has(id)) continue;
    vus.add(id);
    if ((prolongeLe.get(id) ?? 0) >= Date.parse(e.termine_at)) continue;
    sortie.push({ id, numero: numeroDe(e), phrase: raisonLisible(e.raison) });
  }
  return sortie;
}

/**
 * Devis qui a fait tout suspendre : Pennylane a renvoyé un autre montant il y a moins de 24 heures.
 * @param {Array<{ pennylane_quote_id: number|string, quote_number?: string|null, raison?: string|null, termine_at: string }>} echecs
 * @param {Date} [maintenant]
 * @returns {string|null}  son numéro, null si rien n'est suspendu
 */
export function devisSuspensif(echecs = [], maintenant = new Date()) {
  const e = echecs.find((x) => x.raison === 'montant_different' && maintenant.getTime() - Date.parse(x.termine_at) < 24 * HEURE_MS);
  return e ? numeroDe(e) : null;
}
