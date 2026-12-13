import { useCallback, useEffect, useState } from 'react';
import { authService } from '@services/auth.service';
import { issueInscription } from '@lib/inscription';

const DELAI_S = 60;

/**
 * Renvoi de l'e-mail de confirmation, un envoi par minute au plus.
 * @param {string} email
 * @returns {{ renvoyer: () => Promise<void>, enCours: boolean, attente: number, message: string|null, erreur: string|null }}
 */
export function useRenvoiConfirmation(email) {
  const [enCours, setEnCours] = useState(false);
  const [attente, setAttente] = useState(0);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState(null);

  useEffect(() => {
    if (attente <= 0) return undefined;
    const minuteur = setTimeout(() => setAttente((s) => s - 1), 1000);
    return () => clearTimeout(minuteur);
  }, [attente]);

  const renvoyer = useCallback(async () => {
    if (enCours || attente > 0 || !email) return;
    setEnCours(true);
    setMessage(null);
    setErreur(null);
    const { error } = await authService.renvoyerConfirmation(email);
    setEnCours(false);
    if (error) {
      setErreur(issueInscription({ data: null, error }).message);
      return;
    }
    setMessage('E-mail renvoyé.');
    setAttente(DELAI_S);
  }, [email, enCours, attente]);

  return { renvoyer, enCours, attente, message, erreur };
}
