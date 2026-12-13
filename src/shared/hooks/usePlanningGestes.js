/**
 * usePlanningGestes.js - Majord'home Artisan
 * ============================================================================
 * Gestes sur le calendrier du Planning (FullCalendar) :
 *   - clic dans le vide → fenêtre « Nouveau RDV » sur ce créneau ;
 *   - clic sur un RDV → sa fenêtre ;
 *   - RDV glissé ou étiré → nouvel horaire enregistré, bloc remis en place si
 *     l'écriture échoue ; un RDV CONFIRMÉ au client demande d'abord un accord
 *     (Eric 2026-11-23 : « éviter de déplacer un RDV confirmé ») — la base retire
 *     alors la confirmation (src/lib/confirmationRdv.js, migration 20261123_1).
 * Ce que chaque geste veut dire en données : src/lib/planningGestes.js (pur, testé).
 * ============================================================================
 */

import { messageErreurRdv } from '@/lib/deplacementRdv';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { logger } from '@lib/logger';
import { creneauDeSelection, idDuRdv, horaireDeBloc } from '@/lib/planningGestes';
import { deplacementDemandeAccord } from '@/lib/confirmationRdv';
import { validerImprevu, ligneImprevu } from '@/lib/imprevus';
import { imprevusService } from '@services/imprevus.service';

/**
 * @param {object} p
 * @param {{ current: { getApi: () => object }|null }} p.calendarRef  réf. du composant FullCalendar
 * @param {(id: string, horaire: object) => Promise<unknown>} p.moveAppointment  mutation de useAppointments (rejette sur un refus)
 * @param {(creneau: { defaultDate: string, defaultTime: string }) => void} p.ouvrirCreation  usePlanningFenetreRdv
 * @param {(rdv: object) => void} p.ouvrirEdition
 * @param {(jour: string, ratio: (number|null)) => (string|null)} [p.membreDuClic]  ressource planning visée par un clic dans le vide
 * @returns {{ surSelection: Function, surClic: Function, surDeplacement: Function, surEtirement: Function,
 *   deplacementEnAttente: (object|null), confirmerDeplacement: Function, annulerDeplacement: Function,
 *   motifDeplacement: { motif: string|null, commentaire: string }, setMotifDeplacement: Function,
 *   motifDeplacementValide: boolean }}
 *   `deplacementEnAttente` : geste sur un RDV confirmé au client, en attente d'accord et d'un motif
 *   (fenêtre de la page) ; le motif est noté au journal des imprévus. Les autres gestes à la souris
 *   ne demandent rien (réorganiser une tournée ne doit pas être ralenti) : audit_log les trace.
 */
/**
 * Position horizontale du clic dans son jour, de 0 à 1 (null hors grille horaire : vue Mois).
 * Mesurée sur la zone où FullCalendar pose les blocs, celle que découpent les couloirs.
 */
function ratioDansLeJour(jsEvent, jour) {
  if (!jsEvent || typeof document === 'undefined') return null;
  const colonne = document.querySelector(`.fc-timegrid-col[data-date="${jour}"]`);
  const zone = colonne?.querySelector('.fc-timegrid-col-events') || colonne;
  const cadre = zone?.getBoundingClientRect();
  if (!cadre?.width) return null;
  return (jsEvent.clientX - cadre.left) / cadre.width;
}

export function usePlanningGestes({ calendarRef, moveAppointment, ouvrirCreation, ouvrirEdition, membreDuClic = null }) {
  // Clic dans le vide → créer un RDV sur ce créneau, pour la personne du couloir cliqué.
  const surSelection = useCallback((selection) => {
    const creneau = creneauDeSelection(selection);
    const defaultMemberId = membreDuClic?.(creneau.defaultDate, ratioDansLeJour(selection.jsEvent, creneau.defaultDate)) || null;
    ouvrirCreation({ ...creneau, defaultMemberId });
    calendarRef.current?.getApi().unselect();
  }, [calendarRef, ouvrirCreation, membreDuClic]);

  // Clic sur un RDV → sa fenêtre.
  const surClic = useCallback((clic) => {
    ouvrirEdition(clic.event.extendedProps);
  }, [ouvrirEdition]);

  const enregistrer = useCallback(async (info, { etirement = false } = {}) => {
    try {
      await moveAppointment(idDuRdv(info.event), horaireDeBloc(info.event));
      if (!etirement) toast.success('RDV déplacé');
      return true;
    } catch (err) {
      logger.error('[Planning] moveAppointment error:', err);
      info.revert();
      toast.error(messageErreurRdv(err, etirement ? 'Erreur lors du redimensionnement' : 'Erreur lors du déplacement'));
      return false;
    }
  }, [moveAppointment]);

  // Geste sur un RDV confirmé au client : on attend l'accord (le bloc reste à sa nouvelle place
  // jusqu'à la réponse, « Annuler » le remet).
  const [deplacementEnAttente, setDeplacementEnAttente] = useState(null);
  const [motifDeplacement, setMotifDeplacement] = useState({ motif: null, commentaire: '' });

  const geste = useCallback((info, options) => {
    if (deplacementDemandeAccord(info.event.extendedProps)) {
      setMotifDeplacement({ motif: null, commentaire: '' });
      setDeplacementEnAttente({ info, options, rdv: info.event.extendedProps });
      return;
    }
    enregistrer(info, options);
  }, [enregistrer]);

  const surDeplacement = useCallback((info) => geste(info), [geste]);
  const surEtirement = useCallback((info) => geste(info, { etirement: true }), [geste]);

  const confirmerDeplacement = useCallback(async () => {
    const attente = deplacementEnAttente;
    setDeplacementEnAttente(null);
    if (!attente || !validerImprevu(motifDeplacement).ok) return;
    const ok = await enregistrer(attente.info, attente.options);
    if (!ok) return;
    const h = horaireDeBloc(attente.info.event);
    const { error } = await imprevusService.noter(ligneImprevu({
      kind: 'decalage',
      rdv: { ...attente.rdv, id: idDuRdv(attente.info.event) },
      motif: motifDeplacement.motif,
      commentaire: motifDeplacement.commentaire,
      nouveau: { date: h.scheduled_date, startTime: h.scheduled_start, endTime: h.scheduled_end },
    }));
    if (error) toast.warning('Le RDV est décalé, mais le motif n’a pas été enregistré.');
    toast.info('Le client avait eu cette heure : pensez à le prévenir, puis à reconfirmer le RDV.');
  }, [deplacementEnAttente, enregistrer, motifDeplacement]);

  const annulerDeplacement = useCallback(() => {
    deplacementEnAttente?.info.revert();
    setDeplacementEnAttente(null);
  }, [deplacementEnAttente]);

  return {
    surSelection, surClic, surDeplacement, surEtirement, deplacementEnAttente, confirmerDeplacement, annulerDeplacement,
    motifDeplacement, setMotifDeplacement, motifDeplacementValide: validerImprevu(motifDeplacement).ok,
  };
}
