/**
 * ReponseDocumentation.jsx — une réponse de « Demander à la documentation »
 * ============================================================================
 * Présente le texte, les étapes, d'où vient la réponse (documentation, fiche du client, sans source vérifiée) et ses
 * sources. Une source s'ouvre sous la réponse, dans la page, à la page citée. « Ce n'est pas juste » signale la
 * réponse (commentaire facultatif). Aucune règle ici : `provenances` et `libelleSource` de
 * src/lib/documents/questionEcran.js.
 * ============================================================================
 */

import { useState } from 'react';
import { Check, FileText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { Textarea } from '@/components/ui/textarea';
import { useSignalerQuestion } from '@hooks/useQuestionsDocuments';
import { libelleSource, messageErreurQuestion, provenances } from '@/lib/documents/questionEcran';
import LecteurDocument from '@/apps/artisan/components/equipements/lecteur/LecteurDocument';

const COMMENTAIRE_MAX = 1000;

/** « Ce n'est pas juste » : commentaire facultatif, puis « Signalé ». */
function Signalement({ questionId }) {
  const signaler = useSignalerQuestion();
  const [ouvert, setOuvert] = useState(false);
  const [commentaire, setCommentaire] = useState('');
  const [fait, setFait] = useState(false);
  const [erreur, setErreur] = useState('');

  if (fait) {
    return <p className="inline-flex items-center gap-1.5 text-xs text-secondary-600"><Check className="h-3.5 w-3.5" aria-hidden="true" />Signalé</p>;
  }
  if (!ouvert) {
    return <Button type="button" variant="ghost" size="sm" onClick={() => setOuvert(true)}>Ce n&apos;est pas juste</Button>;
  }
  const envoyer = async () => {
    setErreur('');
    try {
      await signaler.mutateAsync({ questionId, commentaire: commentaire.trim() });
      setFait(true);
    } catch (err) {
      setErreur(messageErreurQuestion(err));
    }
  };
  return (
    <div className="space-y-2">
      <label htmlFor={`signalement-${questionId}`} className="block text-xs font-medium text-secondary-700">
        Qu&apos;est-ce qui est faux ? (facultatif)
      </label>
      <Textarea
        id={`signalement-${questionId}`}
        value={commentaire}
        maxLength={COMMENTAIRE_MAX}
        onChange={(e) => setCommentaire(e.target.value)}
        className="min-h-[64px]"
      />
      {erreur && <p role="alert" className="text-xs text-st-alerte">{erreur}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={signaler.isPending} onClick={envoyer}>Signaler</Button>
        <Button type="button" variant="ghost" size="sm" disabled={signaler.isPending} onClick={() => setOuvert(false)}>Annuler</Button>
      </div>
    </div>
  );
}

/**
 * @param {object} props
 * @param {string} props.question - la question posée
 * @param {{ texte?: string, etapes?: string[], rien_trouve?: boolean, d_apres_la_fiche?: boolean, sans_source?: boolean,
 *   sources?: Array<{ documentId: string, titre: string, appareils: string[], pages: string, pageDebut: number|null, bucket: string|null, chemin: string|null }> }} props.reponse
 * @param {string|null} [props.questionId] - nul : la question n'a pas été gardée, pas de signalement
 * @param {boolean} [props.parMotsSeulement] - la recherche s'est faite sans le service de vecteurs
 * @param {boolean} [props.lectureSeule] - relecture d'une question posée : pas de signalement
 */
export function ReponseDocumentation({ question, reponse, questionId = null, parMotsSeulement = false, lectureSeule = false }) {
  const [ouverte, setOuverte] = useState(null);
  const origines = provenances(reponse);
  const rien = origines.includes('rien');
  const sources = Array.isArray(reponse?.sources) ? reponse.sources : [];
  const etapes = Array.isArray(reponse?.etapes) ? reponse.etapes : [];
  const source = ouverte === null ? null : sources[ouverte] || null;

  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-secondary-500">{question}</p>
      <p className="whitespace-pre-line text-sm text-secondary-900">
        {rien ? (reponse?.texte || 'Rien trouvé dans les passages consultés.') : reponse?.texte}
      </p>
      {!rien && etapes.length > 0 && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-secondary-900">
          {etapes.map((etape, i) => <li key={i}>{etape}</li>)}
        </ol>
      )}

      {!rien && (
        <div className="space-y-1.5">
          {origines.includes('documentation') && (
            <div>
              <p className="text-xs font-medium text-secondary-600">D&apos;après la documentation</p>
              <ul className="mt-1 space-y-1">
                {sources.map((s, i) => (
                  <li key={`${s.documentId}-${s.pages}`} className="flex flex-wrap items-center gap-x-2 text-sm">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-secondary-400" aria-hidden="true" />
                    {s.chemin ? (
                      <Button type="button" variant="link" size="sm" className="h-auto whitespace-normal px-0 text-left" onClick={() => setOuverte(ouverte === i ? null : i)}>
                        {libelleSource(s)}
                      </Button>
                    ) : (
                      <span className="text-secondary-700">{libelleSource(s)} <span className="text-xs text-secondary-500">· Pas encore disponible</span></span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {origines.includes('fiche') && <p className="text-xs font-medium text-secondary-600">D&apos;après la fiche du client</p>}
          {origines.includes('sans_source') && <StatusPill tone="attente">Sans source vérifiée</StatusPill>}
        </div>
      )}
      {parMotsSeulement && <p className="text-xs text-secondary-500">Recherche par mots seulement.</p>}

      {source && (
        <div className="overflow-hidden rounded-lg border border-secondary-200">
          <div className="flex items-center justify-between gap-2 border-b border-secondary-100 px-3 py-1.5">
            <p className="min-w-0 truncate text-xs font-medium text-secondary-700">{libelleSource(source)}</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOuverte(null)}>
              <X aria-hidden="true" />Fermer
            </Button>
          </div>
          <div className="h-[70vh] min-h-[320px]">
            <LecteurDocument
              source={{ kind: 'doc', doc: { storage_path: source.chemin, bucket: source.bucket, file_name: 'document.pdf', label: source.titre } }}
              pageInitiale={source.pageDebut || 1}
            />
          </div>
        </div>
      )}

      {!lectureSeule && questionId && <Signalement key={questionId} questionId={questionId} />}
    </div>
  );
}

export default ReponseDocumentation;
