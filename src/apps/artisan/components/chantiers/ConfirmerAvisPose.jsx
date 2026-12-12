/**
 * ConfirmerAvisPose.jsx - Majord'home Artisan
 * Confirmation avant le SMS de demande d'avis après une pose (Eric 2026-12-12) :
 * même fenêtre que sur la carte d'un entretien ou d'un SAV. Carte du board et fiche du chantier.
 */

import { ConfirmDialog } from '@/components/ui/confirm-dialog';

/**
 * @param {Object} props
 * @param {Object|null} props.chantier  chantier dont l'avis est demandé ; null = fenêtre fermée
 * @param {Function} props.onClose
 * @param {Function} props.onConfirm    reçoit le chantier
 */
export function ConfirmerAvisPose({ chantier, onClose, onConfirm }) {
  if (!chantier) return null;
  const nom = [chantier.first_name, chantier.last_name].filter(Boolean).join(' ') || 'ce client';
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="Demander un avis par SMS ?"
      description={chantier.phone
        ? `Un SMS part tout de suite à ${nom} (${chantier.phone}).`
        : `Un SMS part tout de suite à ${nom}.`}
      confirmLabel="Envoyer le SMS"
      cancelLabel="Ne pas envoyer"
      variant="default"
      onConfirm={() => { onClose(); onConfirm(chantier); }}
    />
  );
}

export default ConfirmerAvisPose;
