import { Lock } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { Button } from '@/components/ui/button';
import CaseConditions from '@/components/CaseConditions';
import PrixAbonnement from '@/components/PrixAbonnement';
import { useOuvrirStripe, useRetourPaiement, useSouscription } from '@hooks/useAbonnement';
import { ADRESSE_ARPET, ecranFerme } from '@/lib/abonnement';

function Souscrire() {
  const { souscrire, enCours, caseConditions } = useSouscription();
  return (
    <>
      <div className="mb-2"><CaseConditions {...caseConditions} /></div>
      <Button onClick={souscrire} disabled={enCours}>S’abonner</Button>
    </>
  );
}

/** Écran affiché à la place d'Arpet quand la base ferme l'accès (mois offert terminé, paiement refusé, résiliation). */
export default function AccesFerme({ etat }) {
  const { isOrgAdmin, organization, signOut } = useAuth();
  const { ouvrir, enCours } = useOuvrirStripe();
  const retour = useRetourPaiement(etat);
  const { titre, texte, action } = ecranFerme(etat, isOrgAdmin);

  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-secondary-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100">
          <Lock className="h-6 w-6 text-secondary-600" aria-hidden="true" />
        </div>
        {retour ? (
          <div role="status">
            <h1 className="mt-4 text-lg font-semibold text-secondary-900">Votre abonnement est en cours d’activation</h1>
            <p className="mt-2 text-sm text-secondary-600">
              {retour === 'attente' ? 'Quelques secondes suffisent.' : 'C’est plus long que prévu. Rechargez la page dans quelques minutes.'}
            </p>
          </div>
        ) : (
          <>
            <h1 className="mt-4 text-lg font-semibold text-secondary-900">{titre}</h1>
            <p className="mt-2 text-sm text-secondary-600">{texte}</p>
            {action === 'souscrire' && <div className="mt-5 flex justify-center"><PrixAbonnement /></div>}
          </>
        )}
        <p className="mt-4 text-xs text-secondary-500">{organization?.name}</p>
        <div className="mt-6 flex flex-col gap-2">
          {action === 'souscrire' && !retour && <Souscrire />}
          {action === 'gerer' && !retour && (
            <Button onClick={() => ouvrir('gerer')} disabled={enCours}>Mettre à jour mon paiement</Button>
          )}
          {isOrgAdmin && (
            <Button asChild variant="secondary">
              <a href={`mailto:${ADRESSE_ARPET}`}>Nous écrire</a>
            </Button>
          )}
          <Button variant="ghost" onClick={() => signOut()}>Se déconnecter</Button>
        </div>
      </div>
    </div>
  );
}
