/**
 * FiltresBibliotheque.jsx — filtres de la page Bibliothèque
 * ============================================================================
 * Recherche d'un modèle, marque, type, état, origine, et partagés / de l'entreprise. Présentationnel : l'état des
 * filtres vit dans l'URL (page), les valeurs proposées viennent de `optionsDeFiltre` (ce que les données contiennent).
 * ============================================================================
 */

import { SearchBar } from '@apps/artisan/components/shared/SearchBar';
import { Combobox } from '@/components/ui/combobox';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { LIBELLES_TYPE, LIBELLES_ETAT, LIBELLES_ORIGINE } from '@/lib/documents/bibliotheque';

const PARTAGES = [
  { value: 'tous', label: 'Tous' },
  { value: 'partage', label: 'Partagés' },
  { value: 'entreprise', label: 'De l’entreprise' },
];

const avecTous = (libelleTous, options) => [{ value: '', label: libelleTous }, ...options];

/**
 * @param {Object} props
 * @param {{ marque: string, type: string, etat: string, origine: string, partage: string, q: string }} props.filtres
 * @param {{ marques: Array<{ value: string, label: string }>, types: string[], etats: string[], origines: string[] }} props.options
 * @param {(filtres: object) => void} props.onChange
 */
export function FiltresBibliotheque({ filtres, options, onChange }) {
  const poser = (champ) => (valeur) => onChange({ ...filtres, [champ]: valeur });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <SearchBar
        value={filtres.q}
        onChange={poser('q')}
        placeholder="Rechercher un modèle"
        className="w-full sm:w-64"
      />
      <Combobox
        libelle="Marque"
        className="w-full sm:w-48"
        value={filtres.marque}
        onChange={poser('marque')}
        options={avecTous('Toutes les marques', options.marques)}
      />
      <Combobox
        libelle="Type"
        className="w-full sm:w-44"
        value={filtres.type}
        onChange={poser('type')}
        options={avecTous('Tous les types', options.types.map((t) => ({ value: t, label: LIBELLES_TYPE[t] })))}
      />
      <Combobox
        libelle="État"
        className="w-full sm:w-40"
        value={filtres.etat}
        onChange={poser('etat')}
        options={avecTous('Tous les états', options.etats.map((e) => ({ value: e, label: LIBELLES_ETAT[e] })))}
      />
      <Combobox
        libelle="Origine"
        className="w-full sm:w-48"
        value={filtres.origine}
        onChange={poser('origine')}
        options={avecTous('Toutes les origines', options.origines.map((o) => ({ value: o, label: LIBELLES_ORIGINE[o] })))}
      />
      <SegmentedControl label="Partage" value={filtres.partage} onChange={poser('partage')} options={PARTAGES} />
    </div>
  );
}

export default FiltresBibliotheque;
