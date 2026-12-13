import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@lib/supabaseClient';
import { CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { logger } from '@lib/logger';
import { issueDuJeton, jetonDuLien, retourDuLien } from '@lib/inscription';

// =============================================================================
// RETOUR D'UN LIEN (confirmation d'adresse, connexion par un tiers)
// Le lien de l'e-mail porte un jeton (`token_hash`) que cette page vérifie : la session s'ouvre dans
// n'importe quel navigateur, et l'entreprise se crée aussitôt (AuthContext). L'ancien lien (`code`) ne
// connecte que dans le navigateur qui a rempli le formulaire : ouvert ailleurs, l'adresse est confirmée
// mais il faut se connecter. Quoi dire : `jetonDuLien`, `issueDuJeton`, `retourDuLien`
// (src/lib/inscription.js). Jamais de redirection muette ni de message brut du serveur.
// =============================================================================

const MESSAGES = {
  confirme_ailleurs: {
    Icone: CircleCheck,
    titre: 'Votre adresse est confirmée',
    texte: 'Connectez-vous pour ouvrir votre espace.',
  },
  lien_expire: {
    Icone: CircleAlert,
    titre: 'Ce lien n’est plus valable',
    texte: 'Connectez-vous : nous vous proposerons d’en recevoir un nouveau.',
  },
  lien_invalide: {
    Icone: CircleAlert,
    titre: 'Ce lien n’a pas fonctionné',
    texte: 'Connectez-vous pour continuer.',
  },
};

export default function AuthCallback() {
  const navigate = useNavigate();
  // L'adresse d'arrivée est lue au premier rendu : le client d'authentification la nettoie ensuite.
  const [arrivee] = useState(() => ({ search: window.location.search, hash: window.location.hash }));
  const [issue, setIssue] = useState(null);
  // Promesse de la vérification du jeton : il ne sert qu'une fois, alors que l'effet peut être rejoué.
  const verification = useRef(null);

  useEffect(() => {
    let actif = true;
    (async () => {
      // Lien à jeton : la page l'échange elle-même contre une session.
      const jeton = jetonDuLien(arrivee);
      if (jeton) {
        if (verification.current === null) {
          verification.current = supabase.auth.verifyOtp(jeton).catch((error) => ({ data: null, error }));
        }
        const issueJeton = issueDuJeton(await verification.current);
        if (!actif) return;
        if (issueJeton === 'connecte') navigate('/', { replace: true });
        else setIssue(issueJeton);
        return;
      }
      let session = null;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        session = data.session;
      } catch (err) {
        logger.error('[AuthCallback] Erreur:', err);
      }
      if (!actif) return;
      const retour = retourDuLien({ ...arrivee, session });
      if (retour === 'connecte') navigate('/', { replace: true });
      else setIssue(retour);
    })();
    return () => { actif = false; };
  }, [navigate, arrivee]);

  if (!issue) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-secondary-50" role="status">
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-primary-600 animate-spin mx-auto" aria-hidden="true" />
          <p className="mt-4 text-secondary-600">Un instant…</p>
        </div>
      </div>
    );
  }

  const { Icone, titre, texte } = MESSAGES[issue];
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-secondary-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-secondary-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100">
          <Icone className="h-6 w-6 text-secondary-600" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-secondary-900">{titre}</h1>
        <p className="mt-2 text-sm text-secondary-600">{texte}</p>
        <div className="mt-6 flex flex-col">
          <Button onClick={() => navigate('/login', { replace: true })}>Se connecter</Button>
        </div>
      </div>
    </div>
  );
}
