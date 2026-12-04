/**
 * Bibliotheque.jsx — Page « Bibliothèque »
 * ============================================================================
 * Les documents d'appareil en tableau croisé (Eric 2026-12-01 : « comme le ferait un TCD ») : marques en lignes,
 * dépliables en modèles ; types en colonnes ; documents distincts dans les cases. On y voit ce qui est partagé entre
 * les entreprises, ce qui reste à l'entreprise, et ce qui manque (un modèle installé sans notice).
 *
 * La page assemble : lecture `useBibliotheque` (RPC `bibliotheque_lire`), règles `src/lib/documents/bibliotheque.js`,
 * filtres dans l'URL. Lecture seule : l'administration de la bibliothèque commune se fait depuis Baikal.
 * Quand le module est ouvert : la barre « Demander à la documentation » (question libre, ou bornée à un modèle par
 * « Demander sur ce modèle ») et, pour l'administrateur, le panneau « Questions posées ».
 * ============================================================================
 */

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Library, RefreshCw } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { useBibliotheque } from '@hooks/useBibliotheque';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { moduleActif } from '@/lib/modules';
import { bibliothequeService } from '@services/bibliotheque.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { Squelette, LignesSquelette } from '@/components/ui/squelette';
import { FiltresBibliotheque } from '@apps/artisan/components/bibliotheque/FiltresBibliotheque';
import { TableauCroise } from '@apps/artisan/components/bibliotheque/TableauCroise';
import { PanneauDocuments } from '@apps/artisan/components/bibliotheque/PanneauDocuments';
import { QuestionDocuments } from '@apps/artisan/components/documents/QuestionDocuments';
import { QuestionsPosees } from '@apps/artisan/components/documents/QuestionsPosees';
import {
  FILTRES_VIDES, LIBELLES_TYPE, compterDocuments, construireTableau, documentsDeCase, filtresActifs, filtresDepuisUrl,
  idDeCase, optionsDeFiltre, urlDepuisFiltres,
} from '@/lib/documents/bibliotheque';

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

export default function Bibliotheque() {
  const { organization, loading: authLoading, isOrgAdmin } = useAuth();
  const { settings } = useOrgSettings();
  const questionsOuvertes = moduleActif(settings, 'ia_service') && moduleActif(settings, 'questions_documents');
  // Modèle sur lequel la question est bornée (« Demander sur ce modèle ») ; nul = question libre.
  const [modeleQuestion, setModeleQuestion] = useState(null);
  const [questionsPosees, setQuestionsPosees] = useState(false);
  const { donnees, isLoading, error, refetch } = useBibliotheque();
  const [searchParams, setSearchParams] = useSearchParams();
  // La case reste connue après la fermeture du panneau : c'est elle qui reprend le focus (R405, recette 2026-12-02).
  const [cellule, setCellule] = useState(null);
  const [panneauOuvert, setPanneauOuvert] = useState(false);
  const ouvrirCase = (c) => { setCellule(c); setPanneauOuvert(true); };

  const filtres = useMemo(() => filtresDepuisUrl(searchParams), [searchParams]);
  const poserFiltres = (f) => setSearchParams(new URLSearchParams(urlDepuisFiltres(f)), { replace: true });

  const tableau = useMemo(() => construireTableau(donnees, filtres), [donnees, filtres]);
  const options = useMemo(() => optionsDeFiltre(donnees), [donnees]);
  const documentsCase = useMemo(() => (cellule ? documentsDeCase(donnees, filtres, cellule) : []), [donnees, filtres, cellule]);

  // Ligne de chiffre : seulement quand la lecture a réussi (inconnu ⇒ rien, jamais 0).
  const sousTitre = useMemo(() => {
    if (!donnees) return null;
    const { total, partages } = compterDocuments(donnees);
    return `${pluriel(total, 'document', 'documents')}, dont ${pluriel(partages, 'partagé', 'partagés')}`;
  }, [donnees]);

  const titreCase = useMemo(() => {
    if (!cellule) return '';
    const marque = tableau.marques.find((m) => m.cle === cellule.marque);
    const ligne = cellule.ligne ? marque?.lignes.find((l) => l.cle === cellule.ligne) : null;
    return [marque?.marque, ligne?.nom, cellule.type ? LIBELLES_TYPE[cellule.type] : null].filter(Boolean).join(' · ');
  }, [cellule, tableau]);

  const ouvrirDocument = (doc) => unwrapResult(bibliothequeService.urlDocument(doc));

  if (authLoading || !organization?.id || isLoading) {
    return (
      <div className="p-4 md:p-8 space-y-6">
        <Squelette className="h-8 w-48" />
        <Squelette className="h-10 w-full" />
        <LignesSquelette nombre={8} libelle="Chargement de la bibliothèque" />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 space-y-6">
      <PageHeader title="Bibliothèque" subtitle={sousTitre} />

      {questionsOuvertes && (
        <div id="demander-documentation" className="scroll-mt-4 space-y-2">
          <QuestionDocuments equipmentModel={modeleQuestion} onRetirerModele={() => setModeleQuestion(null)} />
          {isOrgAdmin && (
            <div className="flex justify-end">
              <Button type="button" variant="link" size="sm" data-questions-posees onClick={() => setQuestionsPosees(true)}>
                Questions posées
              </Button>
            </div>
          )}
        </div>
      )}

      {error || !donnees ? (
        // Lecture en échec : un bandeau, jamais un tableau vide (« aucun document » serait faux).
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-st-alerte bg-st-alerte-bg px-4 py-3">
          <p className="text-sm text-secondary-900">La bibliothèque n’a pas pu être lue.</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Réessayer
          </Button>
        </div>
      ) : (
        <>
          <FiltresBibliotheque filtres={filtres} options={options} onChange={poserFiltres} />

          {tableau.marques.length > 0 ? (
            <TableauCroise
              tableau={tableau}
              onCase={ouvrirCase}
              toutOuvert={!!filtres.q || tableau.marques.length === 1}
              onDemanderSurModele={questionsOuvertes ? (modele) => {
                setModeleQuestion(modele);
                document.getElementById('demander-documentation')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              } : null}
            />
          ) : filtresActifs(filtres) ? (
            <EmptyState
              icon={Library}
              message="Aucun document ne correspond"
              action={{ label: 'Effacer les filtres', onClick: () => poserFiltres(FILTRES_VIDES) }}
            />
          ) : (
            <EmptyState icon={Library} message="Aucun document pour l’instant" />
          )}
        </>
      )}

      <PanneauDocuments
        ouvert={panneauOuvert && !!cellule}
        onFermer={() => setPanneauOuvert(false)}
        titre={titreCase || 'Documents'}
        documents={documentsCase}
        onOuvrir={ouvrirDocument}
        retourFocus={cellule ? `[data-case="${CSS.escape(idDeCase(cellule))}"]` : undefined}
      />
      {questionsOuvertes && isOrgAdmin && (
        <QuestionsPosees ouvert={questionsPosees} onFermer={() => setQuestionsPosees(false)} retourFocus="[data-questions-posees]" />
      )}
    </div>
  );
}
