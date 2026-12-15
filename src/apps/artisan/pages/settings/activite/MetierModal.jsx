// Mon activité → fenêtre « Nouveau métier » (un nom, deux coches) et « Renommer le métier » (le nom seul).
// CalqueModal : la grille s'ouvre aussi dans la fenêtre « Pour bien démarrer », Échap ne ferme que celle du dessus.
import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { CalqueModal } from '@/components/ui/calque-modal';
import { FormField, TextInput } from '@apps/artisan/components/FormFields';

const COLONNES = [
  { cle: 'projet', titre: 'Projets et devis', detail: 'Proposé dans les leads et les devis.' },
  { cle: 'parc', titre: 'Parc client', detail: 'Vous le recensez chez vos clients et vous l’entretenez.' },
];

/**
 * @param {object} p
 * @param {{ label: string }|null} p.metier  métier à renommer, ou null pour en créer un
 * @param {boolean} p.enCours
 * @param {() => void} p.onClose
 * @param {(saisie: { nom: string, projet: boolean, parc: boolean }) => void} p.onValider
 */
export default function MetierModal({ metier, enCours, onClose, onValider }) {
  const [saisie, setSaisie] = useState({ nom: metier?.label || '', projet: false, parc: true });
  const fermer = () => { if (!enCours) onClose(); };

  return (
    <CalqueModal onClose={fermer} titreId="metier-titre">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4">
          <h2 id="metier-titre" className="text-lg font-semibold text-secondary-900">{metier ? 'Renommer le métier' : 'Nouveau métier'}</h2>
          <button type="button" onClick={fermer} aria-label="Fermer" className="p-1 hover:bg-secondary-100 rounded">
            <X className="w-5 h-5 text-secondary-500" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (!enCours) onValider(saisie); }} className="space-y-4">
          <FormField label="Nom" required>
            <TextInput value={saisie.nom} onChange={(nom) => setSaisie((s) => ({ ...s, nom }))} placeholder="Conduit inox" maxLength={60} autoFocus />
          </FormField>
          {!metier && COLONNES.map((c) => (
            <label key={c.cle} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={saisie[c.cle]}
                onChange={(e) => setSaisie((s) => ({ ...s, [c.cle]: e.target.checked }))}
                className="mt-0.5 w-4 h-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
              />
              <span>{c.titre}<span className="block text-xs text-secondary-500">{c.detail}</span></span>
            </label>
          ))}
          {!metier && saisie.parc && (
            <p className="text-xs text-secondary-500">
              Certificat générique et TVA de 10 % au départ : ils se règlent dans l&apos;onglet Catégories d&apos;équipement.
            </p>
          )}
          <div className="flex justify-end gap-3 pt-4 border-t">
            <button type="button" onClick={fermer} className="btn-secondary">Annuler</button>
            <button type="submit" disabled={enCours || !saisie.nom.trim()} className="btn-primary">
              {enCours && <Loader2 className="w-4 h-4 animate-spin mr-2" aria-hidden="true" />}
              {metier ? 'Enregistrer' : 'Créer'}
            </button>
          </div>
        </form>
      </div>
    </CalqueModal>
  );
}
