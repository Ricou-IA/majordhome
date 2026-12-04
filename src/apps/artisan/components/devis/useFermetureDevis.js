/**
 * useFermetureDevis — fermer la fenêtre de saisie d'un devis sans perdre une saisie (sorti de CreateDevisModal,
 * 2026-12-04) : Échap, fond, croix et « Annuler » passent par `demanderFermeture`, qui demande « Abandonner le devis ? »
 * quand il y a quelque chose à perdre (règle pure devisFermeture.js).
 */

import { useCallback, useState } from 'react';
import { saisieDevisAPerdre } from '@/lib/devisFermeture.js';

/**
 * @param {object} p
 * @param {boolean} p.toucheAuDepart des lignes reçues d'un dimensionnement comptent comme une saisie
 * @param {Array} p.lines
 * @param {string} p.subject
 * @param {() => void} p.onClose
 */
export function useFermetureDevis({ toucheAuDepart, lines, subject, onClose }) {
  // `touche` = l'utilisateur a modifié quelque chose
  const [touche, setTouche] = useState(toucheAuDepart);
  const [confirmerAbandon, setConfirmerAbandon] = useState(false);
  const marquerTouche = useCallback(() => setTouche(true), []);
  const aPerdre = saisieDevisAPerdre({ touche, lines, subject });
  const demanderFermeture = () => { if (aPerdre) setConfirmerAbandon(true); else onClose(); };
  return { marquerTouche, demanderFermeture, confirmerAbandon, setConfirmerAbandon };
}
