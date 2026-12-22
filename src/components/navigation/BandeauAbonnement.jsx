import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { useAbonnement, useOuvrirStripe } from '@hooks/useAbonnement';
import { bandeauAbonnement } from '@/lib/abonnement';

const PAGE = '/settings/abonnement';

/** Rappel à l'administrateur : fin du mois offert dans la semaine, ou paiement refusé. */
export default function BandeauAbonnement() {
  const { isOrgAdmin } = useAuth();
  const { etat } = useAbonnement();
  const { ouvrir, enCours } = useOuvrirStripe();
  const { pathname } = useLocation();
  const bandeau = bandeauAbonnement(etat, isOrgAdmin);
  if (!bandeau || pathname === PAGE) return null;

  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-secondary-200 bg-st-attente-bg px-4 py-3">
      <p className="text-body-sm font-medium text-st-attente">{bandeau.texte}</p>
      {bandeau.action === 'gerer' ? (
        <Button size="sm" variant="secondary" onClick={() => ouvrir('gerer')} disabled={enCours}>{bandeau.bouton}</Button>
      ) : (
        <Button asChild size="sm" variant="secondary"><Link to={PAGE}>{bandeau.bouton}</Link></Button>
      )}
    </div>
  );
}
