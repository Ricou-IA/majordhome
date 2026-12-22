/**
 * MontantAide.jsx — montant d'une ligne de prime CEE, saisi en positif derrière un signe « − ».
 * La ligne n'est modifiée qu'à la sortie du champ : le montant écrit dans le texte du délégataire suit alors le
 * montant complet, jamais une saisie à moitié tapée (changerMontantAide, src/lib/devisAides.js). Entrée valide,
 * Échap annule la saisie sans fermer le devis (CalqueModal ignore un Échap déjà traité).
 */

import { useState } from 'react';
import { changerMontantAide } from '@/lib/devisAides.js';

/** @param {{ line: object, onChange: (line: object) => void }} p */
export default function MontantAide({ line, onChange }) {
  const [saisie, setSaisie] = useState(null); // null = rien en cours, le montant de la ligne s'affiche
  const montant = Math.abs(Number(line.unit_price_ht)).toFixed(2).replace('.', ',');

  const valider = () => {
    if (saisie === null) return;
    const suivante = changerMontantAide(line, saisie);
    if (suivante !== line) onChange(suivante);
    setSaisie(null);
  };

  const auClavier = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === 'Escape' && saisie !== null) { e.preventDefault(); setSaisie(null); }
  };

  return (
    <div className="flex w-[4.5rem] flex-shrink-0 items-center rounded border border-secondary-200 bg-secondary-50 px-0.5 text-xs">
      <span aria-hidden="true">−</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label="Montant de la prime CEE"
        value={saisie ?? montant}
        onChange={(e) => setSaisie(e.target.value)}
        onBlur={valider}
        onKeyDown={auClavier}
        className="w-full min-w-0 border-none bg-transparent px-0 py-1 text-right outline-none"
      />
    </div>
  );
}
