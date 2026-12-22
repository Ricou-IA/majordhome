// Settings → Socle → Abonnement (/settings/abonnement) : état, prix, souscription ou gestion chez Stripe.
// Retour de paiement : ?retour=succes. Règles : docs/regles/abonnement.md.
import SettingsPage from './SettingsPage';
import { Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { LignesSquelette } from '@/components/ui/squelette';
import CaseConditions from '@/components/CaseConditions';
import PrixAbonnement from '@/components/PrixAbonnement';
import { useAbonnement, useOuvrirStripe, useRetourPaiement, useSouscription } from '@hooks/useAbonnement';
import { actionAbonnement, resumeAbonnement } from '@/lib/abonnement';

function Souscrire({ essai }) {
  const { souscrire, enCours, caseConditions } = useSouscription();
  return (
    <>
      <PrixAbonnement />
      {essai && <p className="text-body-sm text-secondary-500">Vous gardez vos jours offerts : le premier paiement vient après.</p>}
      <CaseConditions {...caseConditions} />
      <Button onClick={souscrire} disabled={enCours}>S’abonner</Button>
    </>
  );
}

function Contenu() {
  const { etat, isLoading } = useAbonnement();
  const { ouvrir, enCours } = useOuvrirStripe();
  const retour = useRetourPaiement(etat);

  if (isLoading) return <LignesSquelette nombre={2} libelle="Chargement de l’abonnement" />;
  if (!etat) return <p className="text-body-sm text-secondary-600">Votre abonnement n’a pas pu être lu. Rechargez la page.</p>;
  if (retour) return <p role="status" className="text-body-sm text-secondary-700">Votre abonnement est en cours d’activation.</p>;

  const { texte } = resumeAbonnement(etat);
  const action = actionAbonnement(etat);
  return (
    <div className="space-y-5">
      <p className="text-body-sm text-secondary-700">{texte}</p>
      {action === 'souscrire' && <Souscrire essai={etat.etat === 'essai'} />}
      {action === 'gerer' && (
        <>
          <p className="text-body-sm text-secondary-500">Moyen de paiement, factures et résiliation.</p>
          <Button variant="secondary" onClick={() => ouvrir('gerer')} disabled={enCours}>Gérer mon abonnement</Button>
        </>
      )}
    </div>
  );
}

export default function AbonnementSettings() {
  const { etat } = useAbonnement();
  const resume = etat && resumeAbonnement(etat);
  return (
    <SettingsPage title="Abonnement" description="Votre abonnement à Arpet.">
      <Card as="section" className="max-w-xl">
        <CardHeader title="Arpet" actions={resume && <StatusPill tone={resume.ton}>{resume.statut}</StatusPill>} />
        <div className="px-5 pb-5"><Contenu /></div>
      </Card>
    </SettingsPage>
  );
}
