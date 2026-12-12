/**
 * NoterAccordDialog.jsx — noter un accord (ou un refus) reçu autrement qu'en ligne : téléphone,
 * devis papier signé, e-mail. Le motif est obligatoire ; ce n'est jamais présenté comme une
 * signature du client. Règles : `validerNoteBureau` (src/lib/devisAccord.js).
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { CalqueModal } from '@/components/ui/calque-modal';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Combobox } from '@/components/ui/combobox';
import { MOTIFS_ACCORD_BUREAU, ACCORD_MOTIF_MAX, validerNoteBureau, messageAccord } from '@/lib/devisAccord';

const REPONSES = [{ value: 'accepte', label: 'Accepté' }, { value: 'refuse', label: 'Refusé' }];

/**
 * @param {object} props
 * @param {string} props.numero numéro du devis
 * @param {() => void} props.onClose
 * @param {(note: { reponse: string, motif: string, commentaire: string }) => Promise<unknown>} props.onNoter
 * @param {() => void} [props.onNote] après l'enregistrement
 */
export function NoterAccordDialog({ numero, onClose, onNoter, onNote }) {
  const [reponse, setReponse] = useState('accepte');
  const [motif, setMotif] = useState('');
  const [commentaire, setCommentaire] = useState('');
  const [envoi, setEnvoi] = useState(false);

  const saisie = { reponse, motif, commentaire };
  const valide = validerNoteBureau(saisie).ok;

  const enregistrer = async () => {
    const v = validerNoteBureau(saisie);
    if (!v.ok) { toast.error(messageAccord(v.code)); return; }
    setEnvoi(true);
    try {
      await onNoter(v.valeur);
      toast.success(v.valeur.reponse === 'accepte' ? 'Accord noté' : 'Refus noté');
      onNote?.();
      onClose();
    } catch (err) {
      toast.error(err?.message || messageAccord(null));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <CalqueModal onClose={onClose} titreId="noter-accord-titre" z="z-[60]">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
        <div>
          <h2 id="noter-accord-titre" className="text-lg font-semibold text-secondary-900">Réponse reçue autrement</h2>
          <p className="text-sm text-secondary-600">Devis {numero}</p>
        </div>

        <SegmentedControl value={reponse} onChange={setReponse} options={REPONSES} label="Réponse du client" />

        <div className="space-y-1">
          <label htmlFor="noter-accord-motif" className="text-sm font-medium text-secondary-700">Comment a-t-elle été reçue ?</label>
          <Combobox id="noter-accord-motif" value={motif} onChange={setMotif} options={MOTIFS_ACCORD_BUREAU} placeholder="Choisir" required />
        </div>

        <div className="space-y-1">
          <label htmlFor="noter-accord-commentaire" className="text-sm font-medium text-secondary-700">
            Précision{motif === 'autre' ? '' : ' (facultatif)'}
          </label>
          <textarea
            id="noter-accord-commentaire"
            value={commentaire}
            onChange={(e) => setCommentaire(e.target.value.slice(0, ACCORD_MOTIF_MAX))}
            rows={3}
            className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary btn-sm">Annuler</button>
          <button type="button" onClick={enregistrer} disabled={!valide || envoi} className="btn-primary btn-sm">
            {envoi && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
            Enregistrer
          </button>
        </div>
      </div>
    </CalqueModal>
  );
}

export default NoterAccordDialog;
