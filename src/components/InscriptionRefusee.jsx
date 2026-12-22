import { useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { Button } from '@/components/ui/button';
import AccepterConditions from '@/components/AccepterConditions';
import { messageRefus } from '@lib/inscription';

/**
 * L'entreprise d'un gérant n'a pas pu être créée : la base a refusé (compte déjà invité, espace
 * client…) ou l'appel a échoué. On dit pourquoi, jamais « Rejoindre une organisation ».
 * Phrases : `messageRefus` de src/lib/inscription.js.
 */
export default function InscriptionRefusee() {
  const { inscription, reessayerInscription, signOut, user } = useAuth();
  const [enCours, setEnCours] = useState(false);
  const { titre, texte, reessayer } = messageRefus(inscription?.code);

  const relancer = async () => {
    setEnCours(true);
    try {
      await reessayerInscription();
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-secondary-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-secondary-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100">
          <CircleAlert className="h-6 w-6 text-secondary-600" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-secondary-900">{titre}</h1>
        <p className="mt-2 text-sm text-secondary-600" role="alert">{texte}</p>
        {user?.email && <p className="mt-1 text-xs text-secondary-500">{user.email}</p>}
        <div className="mt-6 flex flex-col gap-2">
          {inscription?.code === 'conditions_a_accepter' && <AccepterConditions />}
          {reessayer && (
            <Button onClick={relancer} disabled={enCours}>
              {enCours ? 'Nouvel essai…' : 'Réessayer'}
            </Button>
          )}
          <Button variant={reessayer ? 'ghost' : 'secondary'} onClick={() => signOut()} disabled={enCours}>
            Se déconnecter
          </Button>
        </div>
      </div>
    </div>
  );
}
