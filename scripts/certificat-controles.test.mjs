// scripts/certificat-controles.test.mjs — node --test
// Étape « Contrôles » du certificat d'entretien : la pression relevée et le verdict ne s'effacent pas
// l'un l'autre. Le vrai écran est compilé, puis on y clique et on y tape comme le technicien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(racine, 'src');

const { outputFiles } = await build({
  stdin: {
    contents: "export { StepControles } from '@apps/artisan/components/certificat/steps/StepControles.jsx';",
    resolveDir: racine,
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  // Éléments simples { type, props } : l'écran n'a ni état ni effet, React n'est pas nécessaire.
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  banner: { js: 'const Fragment = (p) => p.children; const h = (type, props, ...children) => ({ type, props: { ...props, children } });' },
  plugins: [{
    name: 'ecran-seul',
    setup(b) {
      b.onResolve({ filter: /FormFields$/ }, () => ({ path: 'FormFields', namespace: 'factice' }));
      b.onLoad({ filter: /.*/, namespace: 'factice' }, () => ({ contents: 'export const SectionTitle = (p) => p.children;', loader: 'js' }));
      b.onResolve({ filter: /^@apps\// }, (a) => ({ path: path.join(src, 'apps', a.path.slice('@apps/'.length)) }));
    },
  }],
});
const { StepControles } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

/** Balises rendues, à plat, composants dépliés. */
function balises(noeud) {
  if (Array.isArray(noeud)) return noeud.flatMap(balises);
  if (!noeud || typeof noeud !== 'object') return [];
  if (typeof noeud.type === 'function') return balises(noeud.type(noeud.props));
  return [noeud, ...balises(noeud.props.children)];
}
const texte = (n) => (Array.isArray(n) ? n.map(texte).join('')
  : n && typeof n === 'object' ? texte(typeof n.type === 'function' ? n.type(n.props) : n.props.children)
    : typeof n === 'string' || typeof n === 'number' ? String(n) : '');

/** Écran ouvert sur des contrôles enregistrés, avec les gestes du technicien. */
function ouvrir(controles = {}) {
  let formData = { donnees_entretien: { controles_securite: controles, nettoyage: { filtre_air: 'conforme' } } };
  const ligne = (libelle) => {
    const lignes = balises(StepControles({ formData, onChange: (champ, v) => { formData = { ...formData, [champ]: v }; } }))
      .filter((b) => /\brounded-lg p-3\b/.test(b.props.className || ''));
    const trouvee = lignes.find((l) => balises(l).some((b) => b.type !== 'div' && texte(b).trim() === libelle));
    assert.ok(trouvee, `ligne « ${libelle} » absente`);
    return balises(trouvee);
  };
  const boutons = (libelle) => ligne(libelle).filter((b) => b.type === 'button');
  const champ = (libelle) => ligne(libelle).find((b) => b.type === 'input');
  return {
    boutons, champ,
    cliquer: (libelle, etat) => boutons(libelle).find((b) => b.props.title === etat).props.onClick(),
    taper: (libelle, valeur) => champ(libelle).props.onChange({ target: { value: valeur } }),
    actif: (libelle) => boutons(libelle).find((b) => /border-transparent/.test(b.props.className))?.props.title,
    enregistre: () => formData.donnees_entretien,
  };
}

for (const [mesure, verdict, cle] of [
  ['Pression du circuit', 'Pression conforme', 'pression_circuit_bar'],
  ['Vase d\'expansion', 'Vase d\'expansion conforme', 'vase_expansion_bar'],
]) {
  test(`${mesure} : aucun bouton n'efface la valeur saisie`, () => {
    const ecran = ouvrir();
    ecran.taper(mesure, '1.5');
    for (const nom of [mesure, verdict]) {
      for (const { props } of ecran.boutons(nom)) {
        ecran.cliquer(nom, props.title);
        assert.equal(ecran.enregistre().controles_securite[cle], 1.5, `« ${props.title} » sur « ${nom} »`);
      }
    }
  });

  test(`${mesure} : saisir la valeur ne retire pas le verdict`, () => {
    const ecran = ouvrir();
    ecran.cliquer(verdict, 'Conforme');
    ecran.taper(mesure, '1.5');
    assert.equal(ecran.actif(verdict), 'Conforme');
    assert.equal(ecran.champ(mesure).props.value, 1.5);
    assert.deepEqual(ecran.enregistre().nettoyage, { filtre_air: 'conforme' }, 'le reste du certificat est gardé');
  });

  test(`${mesure} : un ancien certificat (« conforme » ou « na » dans la case) se rouvre, champ vide et verdict lisible`, () => {
    for (const [ancien, titre] of [['conforme', 'Conforme'], ['na', 'N/A']]) {
      const cleVerdict = cle.replace(/_circuit_bar$|_bar$/, '_conforme');
      const ecran = ouvrir({ [cle]: ancien, [cleVerdict]: ancien });
      assert.equal(ecran.champ(mesure).props.value, '');
      assert.equal(ecran.actif(verdict), titre);
      assert.equal(ecran.enregistre().controles_securite[cle], ancien, 'rouvrir ne réécrit rien');
    }
  });
}

test('une pression effacée ou nulle se distingue de zéro', () => {
  const ecran = ouvrir({ pression_circuit_bar: 1.2 });
  ecran.taper('Pression du circuit', '0');
  assert.equal(ecran.champ('Pression du circuit').props.value, 0);
  ecran.taper('Pression du circuit', '');
  assert.equal(ecran.champ('Pression du circuit').props.value, '');
});
