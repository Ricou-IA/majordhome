/**
 * joursIntervention.js — jours de pose d'un client, rangés par chantier (module PUR).
 *
 * La fenêtre d'un RDV d'installation ne montrait que son propre jour : un chantier posé sur
 * plusieurs jours, ou un client à deux chantiers (deux devis validés), laissait des jours
 * invisibles depuis le RDV ouvert (vécu CONDOM 2026-11-25 : 16/12 et 24/12, deux cartes
 * « Devis »). Cette règle regroupe les RDV d'installation du lead par chantier, celui du
 * RDV ouvert en premier.
 * Même besoin pour un SAV ou un entretien posé sur plusieurs jours (« Programmer une suite ») :
 * `joursDeLaCarte` liste les RDV actifs d'une même carte.
 */

const INACTIFS = new Set(['cancelled', 'no_show']);

const parDate = (a, b) => (a.scheduled_date || '').localeCompare(b.scheduled_date || '')
  || (a.scheduled_start || '').localeCompare(b.scheduled_start || '');

/**
 * @param {object[]} rdvs - RDV du lead (tous types ; seuls les `installation` actifs comptent)
 * @param {object[]} chantiers - lignes `majordhome_chantiers` du lead
 * @param {string|null} chantierCourantId - chantier du RDV ouvert
 * @returns {{ chantier: object|null, chantierId: string|null, courant: boolean, jours: object[], annules: object[] }[]}
 *   Chantier du RDV ouvert d'abord, puis les autres par premier jour. Un chantier sans jour
 *   n'apparaît que s'il est le chantier courant. `annules` : jours annulés du groupe, à part
 *   (affichés barrés, ils ne comptent pas dans « J1/N »).
 */
export function joursParChantier(rdvs, chantiers, chantierCourantId) {
  const groupes = new Map();
  const groupe = (id) => {
    if (!groupes.has(id)) {
      groupes.set(id, {
        chantier: (chantiers || []).find((c) => c.id === id) || null,
        chantierId: id,
        courant: id === (chantierCourantId || null),
        jours: [],
        annules: [],
      });
    }
    return groupes.get(id);
  };
  if (chantierCourantId) groupe(chantierCourantId);
  (rdvs || [])
    .filter((r) => r.appointment_type === 'installation' && !INACTIFS.has(r.status))
    .forEach((r) => groupe(r.chantier_id || null).jours.push(r));
  (rdvs || [])
    .filter((r) => r.appointment_type === 'installation' && r.status === 'cancelled')
    .forEach((r) => groupes.get(r.chantier_id || null)?.annules.push(r));
  const liste = [...groupes.values()];
  liste.forEach((g) => { g.jours.sort(parDate); g.annules.sort(parDate); });
  return liste.sort((a, b) => {
    if (a.courant !== b.courant) return a.courant ? -1 : 1;
    return (a.jours[0]?.scheduled_date || '').localeCompare(b.jours[0]?.scheduled_date || '');
  });
}

/**
 * RDV actifs d'une carte Entretien / SAV (même `intervention_id`), dans l'ordre chronologique.
 * @param {object[]} rdvs
 * @returns {object[]}
 */
export function joursDeLaCarte(rdvs) {
  return (rdvs || []).filter((r) => !INACTIFS.has(r.status)).sort(parDate);
}

/**
 * RDV annulés d'une carte Entretien / SAV, dans l'ordre chronologique (affichés barrés).
 * @param {object[]} rdvs
 * @returns {object[]}
 */
export function annulesDeLaCarte(rdvs) {
  return (rdvs || []).filter((r) => r.status === 'cancelled').sort(parDate);
}

/**
 * Place d'un RDV parmi les jours actifs de son chantier ou de sa carte : « J2/3 » et jours
 * suivants (un décalage ne les touche pas, l'écran le rappelle).
 * @param {object[]} jours - jours actifs, dans l'ordre (cf. joursParChantier / joursDeLaCarte)
 * @param {string} rdvId
 * @returns {{ rang: number, total: number, suivants: { rang: number, rdv: object }[] } | null}
 *   null si le RDV n'est pas parmi les jours actifs (annulé, ou jours pas encore lus)
 */
export function positionDuJour(jours, rdvId) {
  const liste = jours || [];
  const i = liste.findIndex((r) => r.id === rdvId);
  if (i < 0) return null;
  return {
    rang: i + 1,
    total: liste.length,
    suivants: liste.slice(i + 1).map((rdv, k) => ({ rang: i + 2 + k, rdv })),
  };
}
