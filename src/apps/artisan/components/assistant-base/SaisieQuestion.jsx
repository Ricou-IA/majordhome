/**
 * SaisieQuestion.jsx — champ de question de la page « Assistant ».
 * Présentation seule : la validité vient de `validerQuestion`, le compteur de `compteurQuestion`.
 */
import { useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@lib/utils';
import { validerQuestion } from '@/lib/assistant/question';
import { compteurQuestion } from '@/lib/assistant/ecran';

/**
 * @param {Object} props
 * @param {(question: string) => Promise<boolean>} props.onDemander  rend vrai quand la question a reçu une réponse
 * @param {boolean} props.enCours
 * @param {string} [props.prix]  prix estimé d'une question (vide tant qu'il n'est pas mesuré)
 */
export function SaisieQuestion({ onDemander, enCours, prix = '' }) {
  const [texte, setTexte] = useState('');
  const saisie = validerQuestion(texte);
  const compteur = compteurQuestion(texte);

  const envoyer = async () => {
    if (!saisie.ok || enCours) return;
    const envoye = texte;
    const repondu = await onDemander(saisie.question);
    // Ce qui a été tapé pendant l'attente est gardé : on n'efface que le texte envoyé.
    if (repondu) setTexte((actuel) => (actuel === envoye ? '' : actuel));
  };
  const onKeyDown = (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    envoyer();
  };

  return (
    <form
      onSubmit={(event) => { event.preventDefault(); envoyer(); }}
      className="rounded-2xl border border-secondary-200 bg-white p-4 shadow-sm"
    >
      <label htmlFor="assistant-question" className="sr-only">Votre question</label>
      <div className="flex flex-wrap items-end gap-3">
        <Textarea
          id="assistant-question"
          value={texte}
          onChange={(event) => setTexte(event.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder="Posez une question sur vos données"
          className="min-h-[56px] min-w-[16rem] flex-1 resize-y text-body-sm"
        />
        <Button type="submit" variant="primary" disabled={!saisie.ok || enCours}>
          <Send aria-hidden="true" />
          Demander
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-secondary-500">
        {prix && <span>{prix}</span>}
        <span>Ne nommez pas un client : pour une fiche précise, utilisez la recherche (la loupe, ou Ctrl K sur ordinateur).</span>
        {compteur && (
          <span className={cn('ml-auto tabular-nums', compteur.depasse && 'font-semibold text-st-alerte')}>
            {compteur.texte}
          </span>
        )}
      </div>
    </form>
  );
}

export default SaisieQuestion;
