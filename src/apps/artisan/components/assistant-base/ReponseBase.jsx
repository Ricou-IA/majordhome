/**
 * ReponseBase.jsx — une réponse de l'assistant : la question, ce qu'il a compris, la requête (dépliable), le
 * résultat, et « Ce n'est pas juste » (commentaire déplié dans la carte, aucune fenêtre).
 * Présentation seule : nature par `natureDeReponse`, compte par `libelleLignes`, messages par `messageAssistant`.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Copy, Flag } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { messageAssistant } from '@/lib/assistant/codes';
import { COMMENTAIRE_MAX, libelleLignes, natureDeReponse, texteErreurBase } from '@/lib/assistant/ecran';
import { TableauResultat } from './TableauResultat';

/** Requête SQL dépliable, copiable. */
function RequeteDepliable({ requete, ouverteAuDepart }) {
  const [ouverte, setOuverte] = useState(ouverteAuDepart);
  if (!requete) return null;
  const Chevron = ouverte ? ChevronDown : ChevronRight;
  const copier = async () => {
    try {
      await navigator.clipboard.writeText(requete);
      toast.success('Requête copiée');
    } catch {
      toast.error('La copie a échoué. Sélectionnez le texte.');
    }
  };
  return (
    <div>
      <Button variant="link" size="sm" onClick={() => setOuverte((o) => !o)} aria-expanded={ouverte}>
        <Chevron aria-hidden="true" />
        {ouverte ? 'Masquer la requête' : 'Voir la requête'}
      </Button>
      {ouverte && (
        <div className="mt-2 rounded-lg border border-secondary-200 bg-secondary-50 p-3">
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-secondary-800">{requete}</pre>
          <div className="mt-2 flex justify-end">
            <Button variant="ghost" size="sm" onClick={copier}>
              <Copy aria-hidden="true" />
              Copier
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * @param {Object} props
 * @param {Record<string, any>} props.reponse  réponse de `demander` / `rejouer`, ou `reponseDepuisErreur`
 * @param {(questionId: string, commentaire: string) => Promise<boolean>} props.onSignaler  rend vrai une fois envoyé
 * @param {boolean} props.envoiEnCours
 */
export function ReponseBase({ reponse, onSignaler, envoiEnCours }) {
  const [signalementOuvert, setSignalementOuvert] = useState(false);
  const [commentaire, setCommentaire] = useState('');
  const [signale, setSignale] = useState(false);
  const nature = natureDeReponse(reponse);
  const lignes = reponse.lignes || [];
  const champId = `assistant-signalement-${reponse.cle}`;

  const envoyer = async () => {
    const fait = await onSignaler(reponse.question_id, commentaire);
    if (!fait) return;
    setSignale(true);
    setSignalementOuvert(false);
  };

  return (
    <Card as="article" className="space-y-3 p-5">
      <h2 className="font-display text-section text-secondary-900">{reponse.question}</h2>
      {reponse.comprehension && (
        <p className="text-body-sm text-secondary-700">
          <span className="font-semibold">J’ai compris : </span>
          {reponse.comprehension}
        </p>
      )}

      {nature === 'impossible' && (
        <div className="rounded-lg bg-st-attente-bg px-3 py-2 text-body-sm text-secondary-900">
          <p>Je ne peux pas répondre avec la base : {reponse.raison || 'raison non précisée'}</p>
          {reponse.erreur && (
            <>
              <p className="mt-2">La requête essayée a été refusée par la base :</p>
              <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-xs">{texteErreurBase(reponse.erreur)}</pre>
            </>
          )}
        </div>
      )}
      {nature === 'erreur' && (
        <div role="alert" className="rounded-lg border border-st-alerte bg-st-alerte-bg px-3 py-2 text-body-sm text-secondary-900">
          <p>{messageAssistant(reponse.code)}</p>
          {reponse.erreur && <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs">{reponse.erreur}</pre>}
        </div>
      )}
      {nature === 'resultat' && (
        <p className="text-label text-secondary-600">
          {libelleLignes({ total: reponse.total, plus: reponse.plus, affichees: lignes.length })}
        </p>
      )}

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <RequeteDepliable requete={reponse.requete} ouverteAuDepart={nature === 'erreur'} />
        {signale ? (
          <p className="text-body-sm text-secondary-600">Signalement envoyé.</p>
        ) : (
          reponse.question_id && !signalementOuvert && (
            <Button variant="ghost" size="sm" onClick={() => setSignalementOuvert(true)}>
              <Flag aria-hidden="true" />
              Ce n’est pas juste
            </Button>
          )
        )}
      </div>

      {signalementOuvert && (
        <div className="rounded-lg border border-secondary-200 p-3">
          <label htmlFor={champId} className="text-label text-secondary-700">Qu’attendiez-vous ?</label>
          <Textarea
            id={champId}
            value={commentaire}
            onChange={(event) => setCommentaire(event.target.value)}
            rows={2}
            maxLength={COMMENTAIRE_MAX}
            className="mt-1 text-body-sm"
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSignalementOuvert(false)} disabled={envoiEnCours}>
              Annuler
            </Button>
            <Button variant="secondary" size="sm" onClick={envoyer} disabled={envoiEnCours}>
              Envoyer
            </Button>
          </div>
        </div>
      )}

      {nature === 'resultat' && (
        <TableauResultat colonnes={reponse.colonnes} lignes={lignes} libelle={reponse.question} />
      )}
    </Card>
  );
}

export default ReponseBase;
