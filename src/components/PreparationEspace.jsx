import { Loader2 } from 'lucide-react';

/**
 * Écran bref pendant la création de l'entreprise d'un gérant qui vient de confirmer son adresse
 * (`inscription.etat === 'preparation'` du contexte d'authentification).
 */
export default function PreparationEspace() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-secondary-50 px-4" role="status" aria-live="polite">
      <div className="text-center">
        <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary-600" aria-hidden="true" />
        <h1 className="mt-4 text-lg font-semibold text-secondary-900">Nous préparons votre espace</h1>
        <p className="mt-1 text-sm text-secondary-600">Quelques secondes.</p>
      </div>
    </div>
  );
}
