import { Checkbox } from '@/components/ui/checkbox';

/**
 * Case d'acceptation des conditions générales de vente, jamais cochée d'avance. Rien si aucune version n'est publiée.
 * @param {{ conditions: { version: string, url: string }|null, coche: boolean, onChange: (coche: boolean) => void, erreur?: string|null, disabled?: boolean }} props
 */
export default function CaseConditions({ conditions, coche, onChange, erreur, disabled }) {
  if (!conditions) return null;
  return (
    <div className="text-left">
      <div className="flex items-start gap-3">
        <Checkbox
          id="conditions" checked={coche} disabled={disabled} onCheckedChange={(v) => onChange(v === true)}
          aria-required="true" aria-invalid={Boolean(erreur)} aria-describedby={erreur ? 'conditions-erreur' : undefined}
          className="mt-0.5 h-5 w-5"
        />
        <label htmlFor="conditions" className="text-sm text-secondary-700">
          J’accepte les{' '}
          <a href={conditions.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-600 underline hover:text-primary-700">
            conditions générales de vente
          </a>{' '}
          (PDF).
        </label>
      </div>
      {erreur && <p id="conditions-erreur" role="alert" className="mt-1 text-sm text-red-700">{erreur}</p>}
    </div>
  );
}
