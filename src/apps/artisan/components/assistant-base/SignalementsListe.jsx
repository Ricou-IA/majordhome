/**
 * SignalementsListe.jsx — les réponses signalées fausses : la question, ce qui était attendu, où en est le
 * signalement, ce qui a été fait. Lecture en échec ⇒ bandeau, jamais une liste vide.
 */
import { Flag } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { LignesSquelette } from '@/components/ui/squelette';
import { StatusPill } from '@/components/ui/status-pill';
import { formatDateTimeFR } from '@/lib/utils';
import { toneFor } from '@/lib/tonsStatut';
import { messageAssistant } from '@/lib/assistant/codes';
import { libelleSignalement } from '@/lib/assistant/ecran';

/**
 * @param {Object} props
 * @param {{ data: { signalements?: Array<Record<string, any>> }|null, isLoading: boolean, error: any }} props.etat
 */
export function SignalementsListe({ etat }) {
  if (etat.isLoading) return <LignesSquelette nombre={3} libelle="Chargement des signalements" />;
  if (etat.error || !etat.data) {
    return (
      <p role="alert" className="rounded-lg border border-st-alerte bg-st-alerte-bg px-3 py-2 text-body-sm text-secondary-900">
        Les signalements n’ont pas pu être lus. {messageAssistant(etat.error?.code)}
      </p>
    );
  }
  const signalements = etat.data.signalements || [];
  if (signalements.length === 0) return <EmptyState icon={Flag} message="Aucun signalement" />;

  return (
    <ul className="divide-y divide-secondary-100">
      {signalements.map((s) => (
        <li key={s.id} className="space-y-1 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="min-w-0 flex-1 truncate text-body-sm font-medium text-secondary-900" title={s.question}>{s.question}</p>
            <StatusPill tone={toneFor('signalement', s.statut)}>{libelleSignalement(s.statut)}</StatusPill>
          </div>
          <p className="text-caption text-secondary-500">
            {formatDateTimeFR(s.created_at)}
            {s.user_name ? ` · ${s.user_name}` : ''}
          </p>
          {s.commentaire && <p className="text-body-sm text-secondary-700">Attendu : {s.commentaire}</p>}
          {s.traitement && <p className="text-body-sm text-secondary-700">Ce qui a été fait : {s.traitement}</p>}
        </li>
      ))}
    </ul>
  );
}

export default SignalementsListe;
