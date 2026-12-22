/**
 * ChangerTypeDocumentDialog.jsx — Fenêtre « Changer le type » d'un document d'appareil
 * ============================================================================
 * L'IA pose le type d'un document déposé ; l'administrateur de l'entreprise le corrige ici. Les six types de
 * `typesProposes` : un type de produit est fermé quand le partage du document est bloqué (donnée de client lue, ou
 * document retiré du partage) et qu'il vaut pour un modèle ou une marque — la base tient la même règle. La mention de
 * partage (`mentionChangementType`) dit quand le nouveau type rend le contenu consultable par toutes les entreprises.
 * Présentationnel : `onSubmit(type)` rejette sur un refus ; la fenêtre ne se ferme que sur un succès.
 * ============================================================================
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2, X } from 'lucide-react';
import { CalqueModal } from '@/components/ui/calque-modal';
import { Button } from '@/components/ui/button';
import { equipmentDocumentTypeLabel } from '@services/equipmentDocuments.service';
import { typesProposes } from '@/lib/documents/classement';
import { mentionChangementType } from '@/lib/documents/sansModuleIa';
import { messageErreurChangementType } from '@/lib/catalogue/documentsAppareil';
import { logger } from '@lib/logger';

const choixClass = (actif, bloque) => `px-3 py-1.5 text-sm rounded-lg border transition-colors ${
  bloque ? 'bg-secondary-50 border-secondary-200 text-secondary-400 cursor-not-allowed'
    : actif ? 'bg-primary-600 border-primary-600 text-white'
      : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'}`;

/**
 * @param {Object} props
 * @param {Object} props.doc - document (ligne de la vue par équipement : `document_type`, `scope`, `classement`)
 * @param {string} props.titre - titre affiché du document
 * @param {Function} props.onClose
 * @param {Function} props.onSubmit - (type) => Promise, rejette sur un refus
 * @param {boolean} [props.moduleIa] - module IA ouvert : sans lui, rien n'est partagé
 */
export function ChangerTypeDocumentDialog({ doc, titre, onClose, onSubmit, moduleIa = false }) {
  const types = typesProposes(doc);
  const courant = types.some((t) => t.value === doc?.document_type) ? doc.document_type : null;
  const [type, setType] = useState(courant);
  const [enCours, setEnCours] = useState(false);
  const aBloque = types.some((t) => t.bloque);
  const mention = mentionChangementType(type, doc, moduleIa);
  const inchange = !type || type === courant;

  const fermer = () => { if (!enCours) onClose(); };

  const enregistrer = async (e) => {
    e.preventDefault();
    if (inchange) return;
    setEnCours(true);
    try {
      await onSubmit(type);
      toast.success('Type du document changé');
      onClose();
    } catch (err) {
      logger.error('[ChangerTypeDocumentDialog] changement de type :', err);
      toast.error(messageErreurChangementType(err));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <CalqueModal onClose={fermer} z="z-[80]" titreId="changer-type-titre">
      <form onSubmit={enregistrer} className="bg-white rounded-xl shadow-xl w-full max-w-md flex flex-col">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-secondary-200">
          <div className="min-w-0">
            <h3 id="changer-type-titre" className="font-semibold text-secondary-900">Changer le type</h3>
            <p className="text-xs text-secondary-500 mt-0.5 truncate">{titre}</p>
          </div>
          <button type="button" onClick={fermer} disabled={enCours} aria-label="Fermer" className="p-1.5 text-secondary-400 hover:text-secondary-600 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Type du document">
            {types.map((t) => (
              <button
                key={t.value}
                type="button"
                disabled={t.bloque}
                aria-pressed={type === t.value}
                onClick={() => setType(t.value)}
                className={choixClass(type === t.value, t.bloque)}
              >
                {equipmentDocumentTypeLabel(t.value)}
              </button>
            ))}
          </div>
          {aBloque && (
            <p className="text-xs text-secondary-600" role="note">Ce document contient des données de client : il ne peut pas être partagé.</p>
          )}
          {mention && <p className="text-xs text-secondary-600" role="note">{mention}</p>}
        </div>

        <div className="flex items-center justify-end gap-3 px-5 py-3 border-t border-secondary-200 bg-secondary-50 rounded-b-xl">
          <Button type="button" variant="ghost" onClick={fermer} disabled={enCours}>Annuler</Button>
          <Button type="submit" disabled={inchange || enCours}>
            {enCours && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            Enregistrer
          </Button>
        </div>
      </form>
    </CalqueModal>
  );
}

export default ChangerTypeDocumentDialog;
