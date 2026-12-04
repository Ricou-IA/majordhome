// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/assistant/resultat.js — ne pas éditer.
// src/lib/assistant/resultat.js — mise en forme du résultat d'une requête de l'assistant. Module PUR, copié pour Deno.
// Entrée : ce que rend public.assistant_base_lire, `{ lignes: [objet…], nombre }` (501 lignes au plus).

/** Lignes rendues à l'écran. */
export const LIGNES_AFFICHEES = 200;
/** Au-delà, le total n'est plus compté : l'écran dit « plus de 500 ». */
export const LIGNES_COMPTEES = 500;

const VIDE = Object.freeze({ colonnes: [], lignes: [], total: 0, plus: false });

/**
 * @param {unknown} json
 * @returns {{ colonnes: string[], lignes: Array<Record<string, unknown>>, total: number, plus: boolean }}
 */
export function mettreEnForme(json) {
  const vide = () => ({ colonnes: [], lignes: [], total: VIDE.total, plus: VIDE.plus });
  if (!json || typeof json !== 'object' || Array.isArray(json)) return vide();
  const { lignes, nombre } = /** @type {{ lignes?: unknown, nombre?: unknown }} */ (json);
  if (!Array.isArray(lignes) || lignes.some((l) => !l || typeof l !== 'object' || Array.isArray(l))) return vide();
  const recues = /** @type {Array<Record<string, unknown>>} */ (lignes);
  const n = Number.isInteger(nombre) && /** @type {number} */ (nombre) >= recues.length ? /** @type {number} */ (nombre) : recues.length;
  return {
    colonnes: recues.length > 0 ? Object.keys(recues[0]) : [],
    lignes: recues.slice(0, LIGNES_AFFICHEES),
    total: Math.min(n, LIGNES_COMPTEES),
    plus: n > LIGNES_COMPTEES,
  };
}

const DATE_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/;
const PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** @param {string} texte @returns {string|null} date lisible, ou null si ce n'est pas une date */
function dateLisible(texte) {
  const m = DATE_ISO.exec(texte);
  if (!m) return null;
  const [, a, mo, j, h, mi, fuseau] = m;
  if (+mo < 1 || +mo > 12 || +j < 1 || +j > 31 || (h !== undefined && (+h > 23 || +mi > 59))) return null;
  if (h === undefined) return `${j}/${mo}/${a}`;
  if (!fuseau) return h === '00' && mi === '00' ? `${j}/${mo}/${a}` : `${j}/${mo}/${a} ${h}:${mi}`;
  // Instant daté avec son fuseau : rendu à l'heure de Paris (la base rend les instants en UTC).
  const d = new Date(texte.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(PARIS.formatToParts(d).map((x) => [x.type, x.value]));
  const jour = `${p.day}/${p.month}/${p.year}`;
  return p.hour === '00' && p.minute === '00' ? jour : `${jour} ${p.hour}:${p.minute}`;
}

/**
 * Valeur d'une cellule, en texte. Vide → « — » ; booléen → oui / non ; date → jj/mm/aaaa (avec l'heure si elle n'est
 * pas minuit, à l'heure de Paris pour un instant daté avec son fuseau) ; objet ou tableau → JSON tronqué.
 * @param {unknown} v
 * @returns {string}
 */
export function valeurAffichee(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  if (typeof v === 'number') return String(v).replace('.', ',');
  if (typeof v === 'string') return dateLisible(v) ?? v;
  let json;
  try { json = JSON.stringify(v); } catch { json = ''; }
  if (typeof json !== 'string' || json === '') return '—';
  return json.length > 120 ? `${json.slice(0, 120)}…` : json;
}
