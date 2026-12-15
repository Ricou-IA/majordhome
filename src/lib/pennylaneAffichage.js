// src/lib/pennylaneAffichage.js — dates et montants Pennylane tels qu'affichés sur la fiche client.
import { formatEuro } from '@/lib/utils';

/** « 5 janv. 2026 », tiret si la date manque. */
export function datePL(dateStr) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Montant (texte chez Pennylane) en euros, tiret s'il manque, texte d'origine s'il n'est pas un nombre. */
export function montantPL(montant) {
  if (!montant) return '—';
  const nombre = parseFloat(montant);
  return Number.isNaN(nombre) ? montant : formatEuro(nombre);
}
