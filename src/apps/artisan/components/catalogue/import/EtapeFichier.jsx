/**
 * EtapeFichier.jsx - Import d'articles, étape 1
 */

import { DepotFichier } from '@apps/artisan/components/shared/DepotFichier';

export default function EtapeFichier(props) {
  return (
    <DepotFichier
      {...props}
      titre="Votre fichier d'articles"
      introduction="Déposez l'export de votre ancien logiciel ou votre tarif, au format Excel (.xlsx) ou CSV. Les prix du fichier sont lus hors taxe. Le fichier est lu dans votre navigateur : rien n'est envoyé avant que vous ne lanciez l'import."
    />
  );
}
