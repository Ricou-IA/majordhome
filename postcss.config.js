import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { echelleEcranPostcss, tailleEcranPostcss } from './src/lib/echelleEcran.js';

export default {
  // echelleEcranPostcss passe APRÈS Tailwind : il compense les `vh` / `vw` des classes générées.
  // tailleEcranPostcss réduit les px de toutes les feuilles (taille d'affichage sur ordinateur).
  plugins: [tailwindcss(), echelleEcranPostcss(), tailleEcranPostcss(), autoprefixer()],
};
