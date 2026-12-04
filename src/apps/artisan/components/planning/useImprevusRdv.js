/**
 * useImprevusRdv.js — ce que la fenêtre d'un RDV sait des imprévus (édition) :
 *   - place du RDV parmi les jours de son chantier ou de sa carte (« J2/3 », jours suivants) ;
 *   - avertissements avant d'annuler ou de décaler (client prévenu, chantier qui repasse à planifier) ;
 *   - motif du décalage « imprévu » et sa note au journal après enregistrement.
 * Règles : src/lib/imprevus.js, src/lib/joursIntervention.js (purs, testés).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { usePosesDuLead, useRdvsDeLaCarte } from '@hooks/useAppointments';
import { imprevusService } from '@services/imprevus.service';
import { joursParChantier, joursDeLaCarte, positionDuJour } from '@/lib/joursIntervention';
import {
  validerImprevu, avertissementConfirmation, effetAnnulation, ligneImprevu, messageJoursSuivants,
} from '@/lib/imprevus';

const VIDE = { motif: null, commentaire: '' };

/**
 * @param {object} p
 * @param {string} p.orgId  org CORE
 * @param {object|null} p.appointment  RDV ouvert (édition), null en création
 * @returns {{ estPose: boolean, position: object|null, avertAnnulation: string|null, avertDecalage: string|null,
 *   effetAnnulation: string|null, motifDecalage: { motif: string|null, commentaire: string },
 *   setMotifDecalage: Function, verdictDecalage: { ok: boolean, erreur: string|null },
 *   noterDecalage: (slot: { date: string, startTime?: string, endTime?: string }) => Promise<void> }}
 */
export function useImprevusRdv({ orgId, appointment }) {
  const type = appointment?.appointment_type;
  const estPose = type === 'installation' && !!appointment?.lead_id;
  const estCarte = ['service', 'maintenance'].includes(type) && !!appointment?.intervention_id;
  const poses = usePosesDuLead(orgId, estPose ? appointment.lead_id : null);
  const carte = useRdvsDeLaCarte(orgId, estCarte ? appointment.intervention_id : null);

  const jours = useMemo(() => {
    if (estPose) {
      if (!poses.rdvs) return null;
      return joursParChantier(poses.rdvs, poses.chantiers, appointment?.chantier_id || null)
        .find((g) => g.courant)?.jours || [];
    }
    if (estCarte) return carte.rdvs ? joursDeLaCarte(carte.rdvs) : null;
    return null;
  }, [estPose, estCarte, poses.rdvs, poses.chantiers, carte.rdvs, appointment?.chantier_id]);
  const position = useMemo(() => positionDuJour(jours, appointment?.id), [jours, appointment?.id]);

  const [motifDecalage, setMotifDecalage] = useState(VIDE);
  useEffect(() => { setMotifDecalage(VIDE); }, [appointment?.id]);
  const verdictDecalage = validerImprevu(motifDecalage);

  const noterDecalage = useCallback(async (slot) => {
    if (!appointment) return;
    const { error } = await imprevusService.noter(ligneImprevu({
      kind: 'decalage',
      rdv: appointment,
      motif: motifDecalage.motif,
      commentaire: motifDecalage.commentaire,
      nouveau: slot,
    }));
    if (error) toast.warning('Le RDV est décalé, mais le motif n’a pas été enregistré.');
    const rappel = messageJoursSuivants(position?.suivants);
    if (rappel) toast.info(rappel);
    setMotifDecalage(VIDE);
  }, [appointment, motifDecalage, position]);

  return {
    estPose,
    position,
    avertAnnulation: avertissementConfirmation(appointment, 'annulation'),
    avertDecalage: avertissementConfirmation(appointment, 'decalage'),
    effetAnnulation: effetAnnulation({ estPose, position }),
    motifDecalage,
    setMotifDecalage,
    verdictDecalage,
    noterDecalage,
  };
}
