// Retour vers l'accueil pour qui arrive d'une étape de « Pour bien démarrer » restée une page (équipe,
// import des clients, tarifs) : sans lui, rien ne ramène à l'encadré (Eric 2026-12-13). Affiché seulement
// sur l'entrée d'historique ouverte depuis l'encadré (`state.depuisDemarrage`), jamais sur une visite normale.
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

export default function RetourDemarrage() {
  const { pathname, state } = useLocation();
  if (state?.depuisDemarrage !== true || pathname === '/') return null;
  return (
    <Link to="/" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 hover:text-primary-700">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Retour à « Pour bien démarrer »
    </Link>
  );
}
