/**
 * SectionRepliee.jsx — section repliable de la fenêtre d'un RDV (type et objet, souplesse,
 * notes, historique). Repliée à l'ouverture ; l'état ouvert / fermé tient tant que la fenêtre
 * est ouverte (`<details>` natif). Le titre de la section repliée remplace celui de la section
 * enveloppée (son premier `h3` est masqué).
 */
import { ChevronRight } from 'lucide-react';
import { useAppointmentAuditTrail } from '@hooks/useAppointments';
import { AppointmentHistorySection } from './AppointmentHistorySection';

/**
 * @param {object} props
 * @param {string} props.titre
 * @param {string|null} [props.resume]  ce que la section contient, lu sans la déplier
 * @param {boolean} [props.ouverte]     dépliée à l'ouverture (une erreur à corriger dedans)
 * @param {import('react').ReactNode} props.children
 */
export function SectionRepliee({ titre, resume = null, ouverte = false, children }) {
  return (
    <details open={ouverte || undefined} className="group rounded-lg border border-secondary-200">
      <summary className="mdh-tactile flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 shrink-0 text-secondary-500 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="font-semibold text-secondary-900">{titre}</span>
        {resume && <span className="min-w-0 truncate text-secondary-500">{resume}</span>}
      </summary>
      <div className="border-t border-secondary-200 p-3 [&>div>h3:first-child]:hidden">{children}</div>
    </details>
  );
}

/** Historique du RDV replié, avec son nombre d'écritures (même cache que la section). */
export function HistoriqueReplie({ appointmentId }) {
  const { rows, isLoading } = useAppointmentAuditTrail(appointmentId);
  return (
    <SectionRepliee titre="Historique" resume={isLoading ? null : `(${rows.length})`}>
      <AppointmentHistorySection appointmentId={appointmentId} />
    </SectionRepliee>
  );
}

export default SectionRepliee;
