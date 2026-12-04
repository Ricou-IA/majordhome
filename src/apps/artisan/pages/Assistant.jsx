/**
 * Assistant.jsx — Page « Assistant », bêta « explorer la base »
 * ============================================================================
 * L'administrateur pose une question en français ; l'edge `assistant-base` la fait traduire en requête, exécutée en
 * lecture seule avec ses droits. La page assemble : questions et réponses par `useAssistantBase`, règles dans
 * `src/lib/assistant/` (ecran, liens, resultat, codes). Aucune règle ici.
 *
 * Garde d'écran : administrateur ET module `exploration_base` ouvert, sinon retour à l'accueil. La garde qui compte
 * est en base (`assistant_base_lire`) et dans l'edge.
 * ============================================================================
 */

import { useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useAssistantBase } from '@hooks/useAssistantBase';
import { PageHeader } from '@/components/ui/page-header';
import { Card } from '@/components/ui/card';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { LignesSquelette } from '@/components/ui/squelette';
import { SaisieQuestion } from '@apps/artisan/components/assistant-base/SaisieQuestion';
import { ReponseBase } from '@apps/artisan/components/assistant-base/ReponseBase';
import { HistoriqueQuestions } from '@apps/artisan/components/assistant-base/HistoriqueQuestions';
import { SignalementsListe } from '@apps/artisan/components/assistant-base/SignalementsListe';
import { messageAssistant } from '@/lib/assistant/codes';
import {
  ONGLETS, creerVerrou, iaFermee, libelleCarte, libellePrixQuestion, ongletActif, peutOuvrirAssistant, precedentsDeLaPage,
  reponseDepuisErreur,
} from '@/lib/assistant/ecran';
import { messageEpuise } from '@/lib/ia/fenetrePieces';
import { palierDe } from '@/lib/ia/credits';

const OPTIONS_ONGLETS = ONGLETS.map((o) => ({ value: o.id, label: o.label }));

export default function Assistant() {
  const { isOrgAdmin, loading: authLoading } = useAuth();
  const { settings, isLoading: reglagesEnChargement } = useOrgSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const pret = !authLoading && !reglagesEnChargement;
  const admis = pret && peutOuvrirAssistant({ isOrgAdmin, settings });
  const ferme = iaFermee(settings);
  const { historique, signalements, demander, isAsking, rejouer, signaler, isReporting } = useAssistantBase({ ouvert: admis && !ferme });

  // Réponses de la page, la plus ancienne d'abord (affichées à l'envers) ; `cle` distingue un rejeu de l'original.
  const [reponses, setReponses] = useState([]);
  const [rejeuEnCours, setRejeuEnCours] = useState(null);
  const rang = useRef(0);
  // Un envoi à la fois (question ou rejeu) : l'état « en cours » n'arrive qu'au rendu suivant.
  const verrou = useRef(creerVerrou()).current;
  const recevoir = (reponse) => {
    rang.current += 1;
    setReponses((liste) => [...liste, { ...reponse, cle: `reponse-${rang.current}` }]);
    if (reponse.non_gardee) toast.warning('Cette question n’a pas pu être gardée dans l’historique.');
  };
  const direErreur = (err) => toast.error(
    err?.code === 'credits_epuises' ? messageEpuise(palierDe(settings)) : messageAssistant(err?.code),
  );
  // Une requête que la base a refusée est encore une réponse (question gardée) : elle s'affiche et se signale.
  const recevoirOuDire = (err) => {
    const reponse = reponseDepuisErreur(err);
    if (reponse) recevoir(reponse);
    else direErreur(err);
    return Boolean(reponse);
  };

  const handleDemander = async (question) => {
    if (!verrou.prendre()) return false;
    try {
      recevoir(await demander({ question, precedents: precedentsDeLaPage(reponses) }));
      return true;
    } catch (err) {
      return recevoirOuDire(err);
    } finally {
      verrou.rendre();
    }
  };
  const handleRejouer = async (questionId) => {
    if (!verrou.prendre()) return;
    setRejeuEnCours(questionId);
    try {
      recevoir(await rejouer(questionId));
    } catch (err) {
      recevoirOuDire(err);
    } finally {
      setRejeuEnCours(null);
      verrou.rendre();
    }
  };
  const handleSignaler = async (questionId, commentaire) => {
    try {
      await signaler({ questionId, commentaire });
      toast.success('Signalement envoyé');
      return true;
    } catch (err) {
      direErreur(err);
      return false;
    }
  };

  const onglet = ongletActif(searchParams.get('onglet'));
  const choisirOnglet = (valeur) => {
    const suivant = new URLSearchParams(searchParams);
    suivant.set('onglet', valeur);
    setSearchParams(suivant, { replace: true });
  };

  if (!pret) return <LignesSquelette nombre={4} libelle="Chargement de l’assistant" className="p-6" />;
  if (!admis) return <Navigate to="/" replace />;

  if (ferme) {
    return (
      <div className="space-y-5">
        <PageHeader title="Assistant" subtitle={libelleCarte(null)} />
        <Card className="p-5 text-body-sm text-secondary-700">{messageAssistant('module_ferme')}</Card>
      </div>
    );
  }

  const enAttente = isAsking || rejeuEnCours !== null;
  return (
    <div className="space-y-5">
      <PageHeader title="Assistant" subtitle={libelleCarte(historique.data?.carte_du)} />
      <SaisieQuestion
        onDemander={handleDemander}
        enCours={enAttente}
        prix={libellePrixQuestion(historique.data?.estimation)}
      />

      {enAttente && (
        <Card className="p-5">
          <LignesSquelette nombre={4} libelle="Réponse en cours" />
        </Card>
      )}
      {[...reponses].reverse().map((reponse) => (
        <ReponseBase key={reponse.cle} reponse={reponse} onSignaler={handleSignaler} envoiEnCours={isReporting} />
      ))}

      <Card as="section" className="p-5">
        <SegmentedControl value={onglet} onChange={choisirOnglet} options={OPTIONS_ONGLETS} label="Questions passées" />
        <div className="mt-3">
          {onglet === 'historique' ? (
            <HistoriqueQuestions etat={historique} onRejouer={handleRejouer} occupe={enAttente} />
          ) : (
            <SignalementsListe etat={signalements} />
          )}
        </div>
      </Card>
    </div>
  );
}
