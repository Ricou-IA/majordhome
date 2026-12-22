import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@contexts/AuthContext';
import { ChargementApp } from '@/components/ui/chargement-app';
import CompteIndisponible from '@/components/CompteIndisponible';
import PreparationEspace from '@/components/PreparationEspace';
import InscriptionRefusee from '@/components/InscriptionRefusee';
import AccesFerme from '@/components/AccesFerme';
import { useAbonnement } from '@hooks/useAbonnement';
import { accesFerme } from '@/lib/abonnement';

// =============================================================================
// PROTECTED ROUTE
// =============================================================================

/**
 * Composant de route protégée
 * Redirige vers /login si l'utilisateur n'est pas connecté
 * 
 * @param {Object} props
 * @param {React.ReactNode} props.children - Contenu à afficher si autorisé
 * @param {string[]} props.allowedRoles - Rôles autorisés (optionnel)
 * @param {boolean} props.requireOrganization - Nécessite une organisation (défaut: true)
 */
export default function ProtectedRoute({ 
  children, 
  allowedRoles = null,
  requireOrganization = true,
}) {
  const location = useLocation();
  const {
    user,
    profile,
    membership,
    organization,
    loading,
    initialized,
    isClient,
    chargementEchoue,
    inscription,
  } = useAuth();
  const { etat: abonnement } = useAbonnement({ actif: requireOrganization && !isClient });

  // ===========================================================================
  // LOADING STATE
  // ===========================================================================

  // Gérant qui vient de confirmer son adresse : son entreprise est en cours de création.
  if (inscription.etat === 'preparation') {
    return <PreparationEspace />;
  }

  if (!initialized || loading) {
    return (
      <ChargementApp />
    );
  }

  // ===========================================================================
  // AUTH CHECK
  // ===========================================================================

  // Non connecté → redirection vers login
  if (!user) {
    return (
      <Navigate 
        to="/login" 
        state={{ from: location.pathname }} 
        replace 
      />
    );
  }

  // ===========================================================================
  // CLIENT REDIRECT — un client ne doit pas accéder aux routes artisan
  // ===========================================================================

  if (isClient) {
    return <Navigate to="/client" replace />;
  }

  // Entreprise non créée (refus de la base, appel en échec) : on dit pourquoi, sur toute route
  // protégée, « Rejoindre une organisation » comprise.
  if (inscription.etat === 'refus' && !organization) {
    return <InscriptionRefusee />;
  }

  // ===========================================================================
  // ORGANIZATION CHECK
  // ===========================================================================
  // User authentifié sans org membership → redirect vers la page Join.
  // Garde-fou multi-tenant : empêche un user orphelin de charger AppLayout
  // et déclencher des requêtes (la RLS protège déjà côté DB, mais on évite
  // une page blanche + des erreurs en chaîne dans le shell).

  // Organisation illisible (panne réseau) : on le dit, on n'envoie pas sur « Rejoindre ».
  if (requireOrganization && !organization && chargementEchoue) {
    return <CompteIndisponible />;
  }

  if (requireOrganization && !organization) {
    return (
      <Navigate
        to="/join-organization"
        state={{ from: location.pathname }}
        replace
      />
    );
  }

  // Mois offert terminé, paiement refusé, résiliation : la base ferme l'accès. État inconnu ⇒ ouvert.
  if (requireOrganization && accesFerme(abonnement)) {
    return <AccesFerme etat={abonnement} />;
  }

  // ===========================================================================
  // ROLE CHECK
  // ===========================================================================

  // Vérification des rôles si spécifiés
  if (allowedRoles && allowedRoles.length > 0) {
    // Priorité au rôle applicatif venant de core.profiles (app_role)
    const appRole = profile?.app_role;
    const membershipRole = membership?.role;
    const userRole = appRole || membershipRole;
    
    if (!userRole || !allowedRoles.includes(userRole)) {
      // Pas le bon rôle → redirection vers page d'accès refusé ou dashboard
      return (
        <Navigate 
          to="/unauthorized" 
          state={{ from: location.pathname, requiredRoles: allowedRoles }} 
          replace 
        />
      );
    }
  }

  // ===========================================================================
  // AUTHORIZED
  // ===========================================================================

  return children;
}

// =============================================================================
// VARIANTES PRÉCONFIGURÉES
// =============================================================================

/**
 * Route réservée aux clients du portail
 */
export function ClientRoute({ children }) {
  const { user, isClient, initialized, loading } = useAuth();
  const location = useLocation();

  if (!initialized || loading) {
    return (
      <ChargementApp sansMenu />
    );
  }

  if (!user) {
    return <Navigate to="/login?from=portal" state={{ from: location.pathname }} replace />;
  }

  if (!isClient) {
    return <Navigate to="/" replace />;
  }

  return children;
}

/**
 * Route publique qui redirige vers le dashboard si déjà connecté
 */
export function PublicOnlyRoute({ children }) {
  const { user, isClient, initialized, loading, inscription } = useAuth();
  const location = useLocation();

  // Première connexion d'un gérant dont l'adresse a été confirmée sur un autre appareil.
  if (inscription.etat === 'preparation') {
    return <PreparationEspace />;
  }

  // Pendant une tentative de connexion (`loading` sans utilisateur), la page reste
  // montée : la remplacer par l'attente la recréait vide, et le message d'erreur
  // d'une connexion refusée ne s'affichait jamais.
  if (!initialized || (loading && user)) {
    return (
      <ChargementApp sansMenu />
    );
  }

  // Déjà connecté → rediriger vers le portail client ou le dashboard artisan
  if (user) {
    if (isClient) return <Navigate to="/client" replace />;
    const from = location.state?.from || '/';
    return <Navigate to={from} replace />;
  }

  return children;
}
