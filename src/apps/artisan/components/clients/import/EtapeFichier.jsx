/**
 * EtapeFichier.jsx - Import des clients, étape 1 : le fichier et le logiciel d'origine.
 */

import { DepotFichier } from '@apps/artisan/components/shared/DepotFichier';

export default function EtapeFichier({ sourceLabel, onSource, ...depot }) {
  return (
    <DepotFichier
      {...depot}
      titre="Votre fichier de clients"
      introduction="Déposez l'export de votre ancien logiciel, au format Excel (.xlsx) ou CSV. Le fichier est lu dans votre navigateur : rien n'est envoyé avant que vous ne lanciez l'import."
    >
      <div>
        <label htmlFor="import-source" className="block text-sm font-medium text-secondary-700 mb-1">
          Logiciel d&apos;origine (facultatif)
        </label>
        <input
          id="import-source"
          type="text"
          value={sourceLabel}
          onChange={(e) => onSource(e.target.value)}
          maxLength={120}
          className="w-full max-w-md px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
        <p className="text-xs text-secondary-500 mt-1">Il est noté avec l&apos;import pour le retrouver plus tard.</p>
      </div>
    </DepotFichier>
  );
}
