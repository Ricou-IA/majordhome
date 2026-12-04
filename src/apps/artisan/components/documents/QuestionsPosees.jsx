/**
 * QuestionsPosees.jsx — les questions posées à la documentation dans l'entreprise (administrateur)
 * ============================================================================
 * Panneau latéral ouvert depuis la Bibliothèque : date, auteur, question, et « Signalée » quand quelqu'un a dit
 * « Ce n'est pas juste » (ces questions-là viennent en premier). Un clic déplie la réponse, en lecture, et le
 * commentaire du signalement. La lecture ne part que panneau ouvert ; en échec : un bandeau, jamais une liste vide.
 * ============================================================================
 */

import { useState } from 'react';
import { ChevronDown, ChevronRight, MessageCircleQuestion, RefreshCw } from 'lucide-react';
import { SidePanel } from '@/components/ui/side-panel';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LignesSquelette } from '@/components/ui/squelette';
import { StatusPill } from '@/components/ui/status-pill';
import { useHistoriqueQuestions } from '@hooks/useQuestionsDocuments';
import { formatDateTimeFR } from '@/lib/utils';
import { ReponseDocumentation } from './ReponseDocumentation';

function LigneQuestion({ q, ouverte, onBasculer }) {
  return (
    <li className="py-3">
      <button
        type="button"
        onClick={onBasculer}
        aria-expanded={ouverte}
        className="flex w-full items-start gap-2 rounded-lg px-1 py-1 text-left hover:bg-secondary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      >
        {ouverte
          ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-secondary-400" aria-hidden="true" />
          : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-secondary-400" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-secondary-900">{q.question}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary-500">
            <span>{formatDateTimeFR(q.created_at)}</span>
            {q.created_by_name && <span>{q.created_by_name}</span>}
            {q.signalee_at && <StatusPill tone="attente" taille="compacte">Signalée</StatusPill>}
          </span>
        </span>
      </button>
      {ouverte && (
        <div className="mt-2 space-y-3 pl-7">
          {q.signalee_at && (
            <p className="rounded-lg bg-st-attente-bg px-3 py-2 text-sm text-secondary-900">
              {q.signalement ? `Signalement : ${q.signalement}` : 'Signalée sans commentaire.'}
            </p>
          )}
          <ReponseDocumentation question={q.question} reponse={q.reponse} lectureSeule />
        </div>
      )}
    </li>
  );
}

/**
 * @param {object} props
 * @param {boolean} props.ouvert
 * @param {() => void} props.onFermer
 * @param {string} [props.retourFocus] - sélecteur du bouton qui a ouvert le panneau
 */
export function QuestionsPosees({ ouvert, onFermer, retourFocus }) {
  const { questions, isLoading, error, refetch } = useHistoriqueQuestions({ portee: 'toutes', enabled: ouvert });
  const [depliee, setDepliee] = useState(null);

  return (
    <SidePanel
      ouvert={ouvert}
      onFermer={onFermer}
      titre="Questions posées"
      description="Les trente dernières, les réponses signalées en premier."
      largeur="lg"
      retourFocus={retourFocus}
    >
      {isLoading ? (
        <LignesSquelette nombre={6} libelle="Chargement des questions posées" />
      ) : error || !questions ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-st-alerte bg-st-alerte-bg px-4 py-3">
          <p className="text-sm text-secondary-900">Les questions posées n’ont pas pu être lues.</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()}>
            <RefreshCw aria-hidden="true" />
            Réessayer
          </Button>
        </div>
      ) : questions.length === 0 ? (
        <EmptyState icon={MessageCircleQuestion} message="Aucune question pour l’instant" />
      ) : (
        <ul className="divide-y divide-secondary-100">
          {questions.map((q) => (
            <LigneQuestion key={q.id} q={q} ouverte={depliee === q.id} onBasculer={() => setDepliee(depliee === q.id ? null : q.id)} />
          ))}
        </ul>
      )}
    </SidePanel>
  );
}

export default QuestionsPosees;
