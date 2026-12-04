/**
 * MotifImprevuField.jsx — motif d'un imprévu (liste fermée) + commentaire.
 * Présentation seule : les motifs et la validation sont dans src/lib/imprevus.js.
 */
import { MOTIFS_IMPREVU } from '@/lib/imprevus';
import { TextArea } from '@/apps/artisan/components/FormFields';
import { cn } from '@lib/utils';

/**
 * @param {object} props
 * @param {{ motif: string|null, commentaire: string }} props.valeur
 * @param {(v: { motif: string|null, commentaire: string }) => void} props.onChange
 * @param {string|null} [props.erreur]
 * @param {string} [props.question]
 */
export function MotifImprevuField({ valeur, onChange, erreur = null, question = 'Pourquoi ?' }) {
  const motif = valeur?.motif || null;
  const commentaire = valeur?.commentaire || '';
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-secondary-900 mb-2">
        {question} <span className="text-st-alerte">*</span>
      </legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Motif">
        {MOTIFS_IMPREVU.map((m) => {
          const actif = motif === m.value;
          return (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={actif}
              onClick={() => onChange({ motif: m.value, commentaire })}
              className={cn(
                'mdh-tactile inline-flex items-center rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
                actif
                  ? 'border-primary-600 bg-primary-50 text-primary-800'
                  : 'border-secondary-300 bg-white text-secondary-700 hover:bg-secondary-50',
              )}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      <div>
        <label className="block text-xs font-medium text-secondary-600 mb-1">
          Commentaire{motif === 'autre' ? ' (obligatoire)' : ' (facultatif)'}
        </label>
        <TextArea
          value={commentaire}
          onChange={(v) => onChange({ motif, commentaire: v })}
          placeholder="Ex. : pluie forte, client rappelé à 8 h…"
          rows={2}
        />
      </div>
      {erreur && <p className="text-sm text-st-alerte">{erreur}</p>}
    </fieldset>
  );
}

export default MotifImprevuField;
