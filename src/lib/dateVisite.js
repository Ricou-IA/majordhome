// Date d'une visite d'entretien : celle du rendez-vous, jamais dans le futur.
import { aujourdhuiIso } from './datesFr.js';

/**
 * Date de visite acceptable par la base : la date du certificat ou, sans elle, celle du
 * rendez-vous. Absente ou future, elle est ramenée à aujourd'hui : le garde-fou
 * `maintenance_visits` refuse une date future (migration 20260928_1).
 * @param {string|null|undefined} d
 * @returns {string} YYYY-MM-DD
 */
export function visitDateBornee(d, maintenant = new Date()) {
  const aujourdhui = aujourdhuiIso(maintenant);
  if (!d) return aujourdhui;
  const iso = String(d).slice(0, 10);
  return iso > aujourdhui ? aujourdhui : iso;
}
