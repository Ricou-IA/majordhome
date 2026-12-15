import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Search, ExternalLink, Loader2 } from 'lucide-react';
import { useGscStatus, useGscConnect, useGscSync } from '@hooks/useGsc';
import { ConnectedView } from './GscConnectedView';

// ----------------------------------------------------------------------------
// Etat non-connecte
// ----------------------------------------------------------------------------
function NotConnectedView({ orgId, onConnect, isConnecting }) {
  return (
    <div className="bg-white border border-secondary-200 rounded-lg p-8 text-center max-w-2xl mx-auto">
      <div className="inline-flex p-3 bg-primary-50 rounded-full mb-4">
        <Search className="w-8 h-8 text-primary-600" />
      </div>
      <h2 className="text-lg font-semibold text-secondary-900 mb-2">
        Connecte ton compte Google Search Console
      </h2>
      <p className="text-sm text-secondary-600 mb-6 max-w-md mx-auto">
        Recupere automatiquement les positions, impressions et clics de
        <span className="font-medium"> votre site</span> dans Google Search.
        Complementaire au scan GeoGrid (positions Maps).
      </p>

      <ul className="text-left text-sm text-secondary-600 space-y-2 mb-6 max-w-md mx-auto">
        <li className="flex gap-2">
          <span className="text-primary-600">•</span>
          <span>Authentification OAuth Google securisee</span>
        </li>
        <li className="flex gap-2">
          <span className="text-primary-600">•</span>
          <span>16 mois d&apos;historique synchronises a la premiere connexion</span>
        </li>
        <li className="flex gap-2">
          <span className="text-primary-600">•</span>
          <span>Croisement avec ta liste de mots-cles pour suivi cible</span>
        </li>
      </ul>

      <button
        type="button"
        disabled={!orgId || isConnecting}
        onClick={() => onConnect({ orgId, returnTo: window.location.origin })}
        className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
      >
        {isConnecting ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <ExternalLink className="w-4 h-4" />
        )}
        Se connecter a Google Search Console
      </button>

      <p className="text-xs text-secondary-400 mt-4">
        Tu seras redirige vers Google pour autoriser l&apos;acces en lecture
        seule. Aucun acces en ecriture sur ton site.
      </p>
    </div>
  );
}

// ----------------------------------------------------------------------------
// Composant principal
// ----------------------------------------------------------------------------
export default function GscPanel({ orgId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: status, isLoading: statusLoading } = useGscStatus(orgId);
  const connectMutation = useGscConnect();
  const syncMutation = useGscSync();
  const [pendingAutoSync, setPendingAutoSync] = useState(false);

  // 1) Detection retour OAuth ?gsc=connected : nettoie l'URL et leve le flag
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('gsc') === 'connected') {
      params.delete('gsc');
      const newSearch = params.toString();
      navigate({ pathname: location.pathname, search: newSearch }, { replace: true });
      toast.success('Search Console connecte. Synchronisation initiale 16 mois en cours...');
      setPendingAutoSync(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  // 2) Quand le flag est leve ET orgId disponible, declenche la sync 16 mois.
  //    Decouple en 2 useEffect pour gerer la race condition au mount (orgId
  //    arrive parfois apres la detection de l'URL).
  useEffect(() => {
    if (pendingAutoSync && orgId) {
      setPendingAutoSync(false);
      syncMutation.mutate({ orgId, monthsBack: 16 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoSync, orgId]);

  if (statusLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-primary-600" />
      </div>
    );
  }

  if (!status?.connected) {
    return (
      <NotConnectedView
        orgId={orgId}
        onConnect={connectMutation.mutate}
        isConnecting={connectMutation.isPending}
      />
    );
  }

  return <ConnectedView orgId={orgId} status={status} />;
}
