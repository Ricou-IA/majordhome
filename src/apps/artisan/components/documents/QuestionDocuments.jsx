/**
 * QuestionDocuments.jsx — barre « Demander à la documentation »
 * ============================================================================
 * Un seul composant pour les deux entrées : la fiche d'un client (`clientId` : la réponse peut s'appuyer sur ce que
 * l'application sait de lui) et la Bibliothèque (question libre, ou bornée à un modèle par `equipmentModel`).
 * Rien n'est rendu si le module n'est pas ouvert pour l'entreprise ou si la personne n'a pas le droit de voir les
 * documents. Un seul envoi à la fois (verrou : un double clic ne paie pas deux questions). Toutes les règles sont
 * dans src/lib/documents/questionEcran.js.
 * ============================================================================
 */

import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Squelette } from '@/components/ui/squelette';
import { inputClass } from '@/apps/artisan/components/FormFields';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { useDemanderDocumentation, useEtatQuestion, usePreparerDocumentation } from '@hooks/useQuestionsDocuments';
import { moduleActif } from '@/lib/modules';
import { QUESTION_MAX } from '@/lib/documents/reponseRecherche';
import {
  CHOIX_GENRE, creerVerrou, documentsEnPreparation, etatBarre, genreAEnvoyer, messageErreurQuestion, phraseCouverture,
} from '@/lib/documents/questionEcran';
import { ReponseDocumentation } from './ReponseDocumentation';

/**
 * @param {object} props
 * @param {string} [props.clientId] - fiche client : question sur ce client
 * @param {{ id: string, libelle: string }|null} [props.equipmentModel] - Bibliothèque : question bornée à ce modèle
 * @param {() => void} [props.onRetirerModele] - retire la borne du modèle
 * @param {string} [props.className]
 */
export function QuestionDocuments({ clientId = null, equipmentModel = null, onRetirerModele = null, className }) {
  const { settings } = useOrgSettings();
  const { can } = useCanAccess();
  const moduleOuvert = moduleActif(settings, 'ia_service');
  const droit = can('documents', 'view');

  const idChamp = useId();
  const [question, setQuestion] = useState('');
  const [choixGenre, setChoixGenre] = useState('tout');
  const [resultat, setResultat] = useState(null);
  const [erreur, setErreur] = useState('');
  const verrou = useRef(null);
  if (!verrou.current) verrou.current = creerVerrou();
  const demander = useDemanderDocumentation();
  const barre = etatBarre({ moduleOuvert, droit, enCours: demander.isPending, question });

  const { etat } = useEtatQuestion({ clientId, enabled: barre.visible });
  const appareils = clientId ? etat?.appareils : undefined;

  // Les documents des appareils du client qui attendent sont mis en préparation à l'ouverture, une fois par client.
  const { mutate: lancerPreparation } = usePreparerDocumentation();
  const prepare = useRef(null);
  useEffect(() => {
    if (!clientId || prepare.current === clientId) return;
    if (documentsEnPreparation(appareils) > 0) {
      prepare.current = clientId;
      lancerPreparation(clientId);
    }
  }, [clientId, appareils, lancerPreparation]);

  if (!barre.visible) return null;

  const envoyer = async (e) => {
    e.preventDefault();
    if (!barre.peutEnvoyer || !verrou.current.prendre()) return;
    const posee = question.trim();
    setErreur('');
    try {
      const equipmentModelId = clientId ? null : equipmentModel?.id || null;
      const genre = genreAEnvoyer({ choix: choixGenre, clientId, equipmentModelId });
      const rendu = await demander.mutateAsync({ question: posee, clientId, equipmentModelId, genre });
      setResultat({ question: posee, ...rendu });
      setQuestion('');
    } catch (err) {
      setErreur(messageErreurQuestion(err));
    } finally {
      verrou.current.rendre();
    }
  };

  const couverture = phraseCouverture(appareils);
  const estimation = Number.isInteger(etat?.estimation) && etat.estimation > 0 ? etat.estimation : null;

  return (
    <Card as="section" className={className}>
      <CardHeader title="Demander à la documentation" subtitle="Notices et fiches techniques des appareils" />
      <div className="space-y-3 px-5 pb-5">
        {!clientId && !equipmentModel && (
          <SegmentedControl label="Chercher dans" options={CHOIX_GENRE} value={choixGenre} onChange={setChoixGenre} />
        )}
        <form onSubmit={envoyer} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={idChamp} className="sr-only">Votre question</label>
          <input
            id={idChamp}
            type="text"
            value={question}
            maxLength={QUESTION_MAX}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={clientId ? 'Ex. : quel diamètre de conduit pour son poêle ?' : 'Ex. : comment régler la vis sans fin du Lodi 10 ?'}
            autoComplete="off"
            className={`${inputClass} min-w-0 flex-1`}
          />
          <Button type="submit" disabled={!barre.peutEnvoyer}>Demander</Button>
        </form>

        {!clientId && equipmentModel && (
          <p className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary-100 py-0.5 pl-2 pr-1 text-xs text-secondary-700">
            <span className="min-w-0 truncate">Sur : {equipmentModel.libelle}</span>
            {onRetirerModele && (
              <button type="button" onClick={onRetirerModele} aria-label="Ne plus borner la question à ce modèle" className="rounded p-0.5 hover:bg-secondary-200">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </p>
        )}
        {(couverture || estimation) && (
          <p className="text-xs text-secondary-500">
            {couverture}{couverture && estimation ? ' ' : ''}{estimation ? `Environ ${estimation} crédit${estimation > 1 ? 's' : ''} par question.` : ''}
          </p>
        )}

        {erreur && <p role="alert" className="rounded-lg bg-st-alerte-bg px-3 py-2 text-sm text-st-alerte">{erreur}</p>}

        {demander.isPending && (
          <div role="status" aria-label="Recherche dans la documentation" className="space-y-2">
            <Squelette className="h-4 w-2/3" />
            <Squelette className="h-4 w-full" />
            <Squelette className="h-4 w-5/6" />
          </div>
        )}

        {!demander.isPending && resultat && (
          <div className="border-t border-secondary-100 pt-3">
            <ReponseDocumentation
              question={resultat.question}
              reponse={resultat.reponse}
              questionId={resultat.question_id || null}
              parMotsSeulement={resultat.par_mots_seulement === true}
            />
          </div>
        )}
      </div>
    </Card>
  );
}

export default QuestionDocuments;
