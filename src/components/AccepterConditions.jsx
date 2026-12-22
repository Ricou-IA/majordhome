import { useState } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Squelette } from '@/components/ui/squelette';
import CaseConditions from '@/components/CaseConditions';
import { useConditions } from '@hooks/useConditions';
import { authService } from '@services/auth.service';
import { ERREUR_CONDITIONS, codeRefus, conditionsAcceptees, messageRefus } from '@lib/inscription';

/**
 * Reprise d'une inscription sans conditions acceptées (texte changé entre-temps, case non affichée) :
 * la case, puis la création de l'entreprise avec la version acceptée.
 */
export default function AccepterConditions() {
  const { reessayerInscription } = useAuth();
  const { conditions, isLoading, refetch } = useConditions();
  const [acceptee, setAcceptee] = useState(null); // version cochée
  const [erreur, setErreur] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const coche = conditionsAcceptees(acceptee, conditions);

  const ouvrir = async () => {
    if (!coche) {
      setErreur(ERREUR_CONDITIONS);
      return;
    }
    setEnCours(true);
    setErreur(null);
    try {
      const { error } = await authService.finaliserInscription(conditions.version);
      if (!error) {
        await reessayerInscription();
        return;
      }
      const code = codeRefus(error);
      // Texte publié entre-temps : on relit, la case se décoche.
      if (code === 'conditions_a_accepter') await refetch();
      setErreur(messageRefus(code).texte);
    } finally {
      setEnCours(false);
    }
  };

  if (isLoading) return <Squelette className="h-5 w-full" />;
  return (
    <div className="flex flex-col gap-4">
      <CaseConditions
        conditions={conditions} coche={coche} erreur={erreur} disabled={enCours}
        onChange={(v) => { setAcceptee(v ? conditions.version : null); setErreur(null); }}
      />
      {!conditions && (
        <p role="alert" className="text-sm text-red-700">Les conditions n’ont pas pu être affichées.</p>
      )}
      <Button onClick={conditions ? ouvrir : () => refetch()} disabled={enCours}>
        {conditions ? 'Ouvrir mon espace' : 'Réessayer'}
      </Button>
    </div>
  );
}
