import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { Button } from '@/components/ui/button';

/**
 * Écran affiché quand l'organisation du compte n'a pas pu être lue (réseau coupé,
 * requête interrompue). Jamais « Rejoindre une organisation » : le membre en a une.
 * Le compte est relu tout seul au retour du réseau ou de l'onglet ; « Réessayer » force.
 */
export default function CompteIndisponible() {
  const { refreshUserData, signOut, user } = useAuth();
  const [enCours, setEnCours] = useState(false);

  const reessayer = async () => {
    setEnCours(true);
    try {
      await refreshUserData();
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-secondary-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100">
          <WifiOff className="h-6 w-6 text-secondary-600" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-secondary-900">Votre compte n&apos;a pas pu être chargé</h1>
        <p className="mt-2 text-sm text-secondary-600">
          La connexion au serveur a échoué. Vérifiez votre réseau puis réessayez.
        </p>
        {user?.email && <p className="mt-1 text-xs text-secondary-500">{user.email}</p>}
        <div className="mt-6 flex flex-col gap-2">
          <Button onClick={reessayer} disabled={enCours}>
            {enCours ? 'Nouvel essai…' : 'Réessayer'}
          </Button>
          <Button variant="ghost" onClick={() => signOut()} disabled={enCours}>
            Se déconnecter
          </Button>
        </div>
      </div>
    </div>
  );
}
