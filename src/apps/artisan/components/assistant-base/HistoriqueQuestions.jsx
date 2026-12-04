/**
 * HistoriqueQuestions.jsx — les vingt dernières questions de l'entreprise, à rejouer (ni modèle ni crédit).
 * Lecture en échec ⇒ bandeau, jamais une liste vide.
 */
import { History, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LignesSquelette } from '@/components/ui/squelette';
import { formatDateTimeFR } from '@/lib/utils';
import { messageAssistant } from '@/lib/assistant/codes';
import { resumeDeQuestion } from '@/lib/assistant/ecran';

/**
 * @param {Object} props
 * @param {{ data: { questions?: Array<Record<string, any>> }|null, isLoading: boolean, error: any }} props.etat
 * @param {(questionId: string) => void} props.onRejouer
 * @param {string|null} props.rejeuEnCours  identifiant de la question en cours de rejeu
 */
export function HistoriqueQuestions({ etat, onRejouer, rejeuEnCours }) {
  if (etat.isLoading) return <LignesSquelette nombre={5} libelle="Chargement de l’historique" />;
  if (etat.error || !etat.data) {
    return (
      <p role="alert" className="rounded-lg border border-st-alerte bg-st-alerte-bg px-3 py-2 text-body-sm text-secondary-900">
        L’historique n’a pas pu être lu. {messageAssistant(etat.error?.code)}
      </p>
    );
  }
  const questions = etat.data.questions || [];
  if (questions.length === 0) return <EmptyState icon={History} message="Aucune question posée" />;

  return (
    <ul className="divide-y divide-secondary-100">
      {questions.map((q) => {
        const resume = resumeDeQuestion(q);
        return (
          <li key={q.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-body-sm font-medium text-secondary-900" title={q.question}>{q.question}</p>
              <p className="mt-0.5 text-caption text-secondary-500">
                {formatDateTimeFR(q.created_at)}
                {q.user_name ? ` · ${q.user_name}` : ''}
                {resume ? ` · ${resume}` : ''}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => onRejouer(q.id)} disabled={rejeuEnCours !== null}>
              <RotateCcw aria-hidden="true" />
              Rejouer
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export default HistoriqueQuestions;
