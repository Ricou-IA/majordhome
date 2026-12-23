/**
 * EntreChapitres.jsx : la barre posée sous un chapitre du devis (Eric 2026-12-23), « € » pour un sous-total et « + »
 * pour un saut de page. Un clic pose, un second retire. Les deux marques sont portées par le titre du chapitre
 * (`subtotal_after`, `page_break_after`) : règle et montants dans src/lib/devisMiseEnPage.js.
 */
import { Euro, Plus, X } from 'lucide-react';
import { formatEuro } from '@/lib/utils';

function Marque({ icone: Icone, pose, libelle, titre, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pose}
      title={titre}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${pose
        ? 'border-primary-300 bg-primary-50 text-primary-800 hover:bg-primary-100'
        : 'border-secondary-200 bg-white text-secondary-500 hover:border-secondary-300 hover:text-secondary-800'}`}
    >
      <Icone className="w-3.5 h-3.5" aria-hidden="true" />
      {libelle}
      {pose && <X className="w-3.5 h-3.5" aria-hidden="true" />}
    </button>
  );
}

/**
 * @param {{ section: object, montant: number | null, dernier: boolean, onChange: (section: object) => void }} props
 *   `montant` : total HT du sous-total posé ici, null s'il n'y a rien à additionner. `dernier` : pas de saut de page
 *   après le dernier chapitre.
 */
export default function EntreChapitres({ section, montant, dernier, onChange }) {
  const sousTotal = section.subtotal_after === true;
  const saut = section.page_break_after === true;
  const trait = `flex-1 border-t ${saut && !dernier ? 'border-dashed border-primary-400' : 'border-secondary-200'}`;
  return (
    <div className="flex items-center gap-2 pt-3">
      <span className={trait} />
      <Marque
        icone={Euro}
        pose={sousTotal}
        libelle={sousTotal && montant !== null ? `Sous-total ${formatEuro(montant)} HT` : 'Sous-total'}
        titre={sousTotal ? 'Retirer le sous-total' : 'Ajouter un sous-total ici'}
        onClick={() => onChange({ ...section, subtotal_after: !sousTotal })}
      />
      {!dernier && (
        <Marque
          icone={Plus}
          pose={saut}
          libelle="Saut de page"
          titre={saut ? 'Retirer le saut de page' : 'Commencer la suite sur une nouvelle page'}
          onClick={() => onChange({ ...section, page_break_after: !saut })}
        />
      )}
      <span className={trait} />
    </div>
  );
}
