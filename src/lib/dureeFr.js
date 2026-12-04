/**
 * dureeFr.js — durée lisible en français (module PUR, testé `scripts/duree-fr.test.mjs`).
 * « 45 min », « 1 h », « 8 h 30 », jamais « 510 min ». Seule définition : la fenêtre du RDV,
 * les tournées (tourneesPanelUtils la ré-exporte) et toute durée affichée.
 */

/**
 * @param {number|null|undefined} minutes
 * @returns {string}  '—' si la valeur n'est pas un nombre
 */
export function formatDuree(minutes) {
  const total = Math.round(minutes ?? 0);
  if (!Number.isFinite(total)) return '—';
  const signe = total < 0 ? '-' : '';
  const abs = Math.abs(total);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${signe}${m} min`;
  if (m === 0) return `${signe}${h} h`;
  return `${signe}${h} h ${String(m).padStart(2, '0')}`;
}
