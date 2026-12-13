import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { echelleEcranPostcss } from './src/lib/echelleEcran.js';

export default {
  // echelleEcranPostcss passe APRÈS Tailwind : il compense les `vh` / `vw` des classes générées.
  plugins: [tailwindcss(), echelleEcranPostcss(), autoprefixer()],
};
