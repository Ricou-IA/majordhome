// src/components/ModuleGate.jsx
// Garde d'un module activable (catalogue src/lib/modules.js) : module fermé pour l'org ⇒
// retour à l'accueil, pour qu'une case décochée dans Baikal ne laisse pas l'URL ouverte.
// `fonctionIa` optionnel : l'écran est une fonction IA, il demande l'option IA et le module qu'elle améliore.
// `resource` optionnel : contrôle de permission en plus (ex. la borne, hors RouteGuard).
// Pendant le chargement des réglages : loader, jamais de redirection prématurée.
import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { iaOuverte, moduleActif } from '@/lib/modules';

export default function ModuleGate({ module, fonctionIa = null, resource, action = 'view', children }) {
  const { settings, isLoading } = useOrgSettings();
  const { can, permissionsLoading } = useCanAccess();

  if (isLoading || (resource && permissionsLoading)) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <Loader2 className="w-8 h-8 text-primary-600 animate-spin" />
      </div>
    );
  }
  const ouvert = fonctionIa ? iaOuverte(settings, fonctionIa) : moduleActif(settings, module);
  if (!ouvert || (resource && !can(resource, action))) {
    return <Navigate to="/" replace />;
  }
  return children;
}
