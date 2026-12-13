/**
 * usePlanningFenetreRdv.js - Majord'home Artisan
 * ============================================================================
 * Fenêtre de RDV du Planning (EventModal) : ouverte en création sur un créneau,
 * ou en édition sur un RDV ; enregistrer, supprimer, annuler. Chaque geste dit
 * son résultat (toast) et ne ferme la fenêtre que s'il a réussi.
 * ============================================================================
 */

import { messageErreurRdv } from '@/lib/deplacementRdv';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { logger } from '@lib/logger';
import { conflitsAuRetablissement } from '@/lib/imprevus';

const FERMEE = Object.freeze({
  open: false, mode: 'create', appointment: null, defaultDate: null, defaultTime: null,
  // Clic dans le couloir d'une personne / clic-glissé : la personne et la durée voulues.
  defaultMemberId: null, defaultDuration: null,
});

/**
 * @param {object} p  mutations de useAppointments (elles rejettent sur un refus)
 * @param {(data: object) => Promise<unknown>} p.createAppointment
 * @param {(id: string, data: object) => Promise<unknown>} p.updateAppointment
 * @param {(id: string) => Promise<unknown>} p.deleteAppointment
 * @param {(id: string) => Promise<unknown>} p.restoreAppointment  rétablir un RDV annulé
 * @param {object[]} [p.appointments]  RDV de la plage affichée (créneau devenu occupé au rétablissement)
 * @param {(id: string, saisie: { motif: string, commentaire?: string|null }) => Promise<unknown>} p.cancelAppointment  annulation avec motif (src/lib/imprevus.js)
 * @returns {{ fenetre: { open: boolean, mode: 'create'|'edit', appointment: object|null, defaultDate: string|null, defaultTime: string|null },
 *   ouvrirCreation: (creneau: { defaultDate: string, defaultTime: string, defaultMemberId?: string|null, defaultDuration?: number|null }) => void, ouvrirEdition: (rdv: object) => void,
 *   fermer: () => void, enregistrer: (formData: object) => Promise<boolean>, supprimer: () => Promise<void>,
 *   annuler: (saisie: { motif: string, commentaire?: string|null }) => Promise<void>,
 *   retablir: (o?: { force?: boolean }) => Promise<{ ok: boolean, conflits?: object[] }> }}
 */
export function usePlanningFenetreRdv({ createAppointment, updateAppointment, deleteAppointment, cancelAppointment, restoreAppointment, appointments = [] }) {
  const [fenetre, setFenetre] = useState(FERMEE);

  const ouvrirCreation = useCallback((creneau) => {
    setFenetre({
      ...FERMEE, open: true, mode: 'create', defaultDate: creneau.defaultDate, defaultTime: creneau.defaultTime,
      defaultMemberId: creneau.defaultMemberId || null, defaultDuration: creneau.defaultDuration || null,
    });
  }, []);
  const ouvrirEdition = useCallback((rdv) => {
    setFenetre({ ...FERMEE, open: true, mode: 'edit', appointment: rdv });
  }, []);
  const fermer = useCallback(() => setFenetre(FERMEE), []);

  const enregistrer = useCallback(async (formData) => {
    const creation = fenetre.mode === 'create';
    try {
      if (creation) {
        await createAppointment(formData);
        toast.success('RDV créé avec succès');
      } else {
        await updateAppointment(fenetre.appointment.id, formData);
        toast.success('RDV modifié avec succès');
      }
      fermer();
      return true;
    } catch (err) {
      logger.error('[Planning] save appointment error:', err);
      toast.error(messageErreurRdv(err, creation ? 'Erreur lors de la création du RDV' : 'Erreur lors de la modification du RDV'));
      return false;
    }
  }, [fenetre, createAppointment, updateAppointment, fermer]);

  const supprimer = useCallback(async () => {
    if (!fenetre.appointment?.id) return;
    try {
      await deleteAppointment(fenetre.appointment.id);
      toast.success('RDV supprimé');
      fermer();
    } catch (err) {
      logger.error('[Planning] deleteAppointment error:', err);
      toast.error(messageErreurRdv(err, 'Erreur lors de la suppression'));
    }
  }, [fenetre, deleteAppointment, fermer]);

  const annuler = useCallback(async (saisie) => {
    if (!fenetre.appointment?.id) return;
    try {
      const rdv = await cancelAppointment(fenetre.appointment.id, saisie);
      toast.success('RDV annulé');
      if (rdv?.imprevuNonNote) toast.warning('Le RDV est annulé, mais le motif n’a pas été enregistré au journal.');
      fermer();
    } catch (err) {
      logger.error('[Planning] cancelAppointment error:', err);
      toast.error(messageErreurRdv(err, 'Erreur lors de l\'annulation'));
    }
  }, [fenetre, cancelAppointment, fermer]);

  // Rétablir un RDV annulé : si le créneau est désormais occupé pour l'une de ses personnes, on
  // le dit d'abord (la fenêtre propose « Rétablir quand même »).
  const retablir = useCallback(async ({ force = false } = {}) => {
    const rdv = fenetre.appointment;
    if (!rdv?.id) return { ok: false };
    const conflits = conflitsAuRetablissement(rdv, appointments);
    if (conflits.length > 0 && !force) return { ok: false, conflits };
    try {
      await restoreAppointment(rdv.id);
      toast.success('RDV rétabli');
      fermer();
      return { ok: true };
    } catch (err) {
      logger.error('[Planning] restoreAppointment error:', err);
      toast.error('Le RDV n’a pas pu être rétabli');
      return { ok: false };
    }
  }, [fenetre, appointments, restoreAppointment, fermer]);

  return { fenetre, ouvrirCreation, ouvrirEdition, fermer, enregistrer, supprimer, annuler, retablir };
}
