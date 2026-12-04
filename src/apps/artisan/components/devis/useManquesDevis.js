/**
 * useManquesDevis — ce qui manque pour créer le devis (sorti de CreateDevisModal, 2026-12-04).
 * Créer n'est ouvert qu'avec un objet et une ligne chiffrée (règle pure devisValidation.js). L'erreur sous l'objet
 * n'apparaît qu'une fois le champ quitté, ou quand c'est le seul manque. « Créer le devis » reste actif (Eric
 * 2026-11-24 : un bouton grisé ne se comprenait pas, l'objet étant hors de vue après un import d'offre) : un clic avec
 * un manque ouvre une fenêtre qui le dit, et la fermer mène au champ. La raison écrite à côté du bouton y mène aussi.
 */

import { useState } from 'react';
import { manquesDevis, RAISONS_DEVIS } from '@/lib/devisValidation.js';

export function useManquesDevis({ subject, lines }) {
  const manques = manquesDevis({ subject, lines });
  const [objetQuitte, setObjetQuitte] = useState(false);
  const [manqueOuvert, setManqueOuvert] = useState(false);
  const erreurObjet = manques.objet && (objetQuitte || !manques.ligne) ? RAISONS_DEVIS.objet : null;

  const allerAuManque = () => {
    if (manques.objet) {
      setObjetQuitte(true);
      const champ = document.getElementById('devis-objet');
      champ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      champ?.focus({ preventScroll: true });
    } else if (manques.ligne) {
      document.getElementById('devis-lignes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  /** Clic sur « Créer » : vrai si un manque bloque (la fenêtre qui le dit est alors ouverte). */
  const signalerManque = () => {
    if (!manques.raison) return false;
    if (manques.objet) setObjetQuitte(true);
    setManqueOuvert(true);
    return true;
  };

  return { manques, erreurObjet, objetQuitte: () => setObjetQuitte(true), manqueOuvert, setManqueOuvert, allerAuManque, signalerManque };
}
