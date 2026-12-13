// Échelle d'affichage sur ordinateur (src/lib/echelleEcran.js) : règles pures et cohérence avec index.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ECHELLE_ORDINATEUR, ECHELLE_ACTIVE, compenserFenetre, seuilsTailwind, echelleDeLaPage, styleGlisse,
} from '../src/lib/echelleEcran.js';

test('les longueurs relatives à la fenêtre sont divisées par l\'échelle, le reste est intact', () => {
  assert.equal(compenserFenetre('100vh'), 'calc(100vh / var(--mdh-echelle, 1))');
  assert.equal(compenserFenetre('calc(100vh - 4rem)'), 'calc(calc(100vh / var(--mdh-echelle, 1)) - 4rem)');
  assert.equal(compenserFenetre('min(96vw,100rem)'), 'min(calc(96vw / var(--mdh-echelle, 1)),100rem)');
  assert.equal(compenserFenetre('100dvh'), 'calc(100dvh / var(--mdh-echelle, 1))');
  assert.equal(compenserFenetre('1rem 2px'), '1rem 2px');
  assert.equal(compenserFenetre('var(--largeur-vw)'), 'var(--largeur-vw)');
});

test('une valeur déjà compensée ne l\'est pas deux fois', () => {
  const une = compenserFenetre('90vh');
  assert.equal(compenserFenetre(une), une);
});

test('seuils de largeur : seuil ordinaire, ou réduit pour un pointeur précis', () => {
  const s = seuilsTailwind(ECHELLE_ORDINATEUR);
  assert.equal(s.lg.raw, '(min-width: 1024px), (min-width: 768px) and (pointer: fine)');
  assert.equal(s['2xl'].raw, '(min-width: 1536px), (min-width: 1152px) and (pointer: fine)');
  assert.equal(s['max-sm'].raw, '(max-width: 479.98px), (max-width: 639.98px) and (not (pointer: fine))');
  assert.deepEqual(Object.keys(s), ['sm', 'md', 'lg', 'xl', '2xl', '3xl', 'max-sm', 'max-md']);
});

test('toute variante max-* employée dans le code est déclarée', () => {
  const declarees = Object.keys(seuilsTailwind()).filter((k) => k.startsWith('max-'));
  // Relevé du 2026-12-12 : seules max-sm: et max-md: sont employées. Une autre exige son seuil.
  assert.deepEqual(declarees, ['max-sm', 'max-md']);
});

test('échelle d\'une page : ordinateur seulement, jamais les pages ouvertes aux clients', () => {
  assert.equal(echelleDeLaPage('/planning', true), ECHELLE_ACTIVE ? ECHELLE_ORDINATEUR : 1);
  assert.equal(echelleDeLaPage('/login', true), ECHELLE_ACTIVE ? ECHELLE_ORDINATEUR : 1);
  assert.equal(echelleDeLaPage('/clients/123', true), ECHELLE_ACTIVE ? ECHELLE_ORDINATEUR : 1);
  assert.equal(echelleDeLaPage('/planning', false), 1);
  for (const chemin of ['/pv/abc', '/rdv/abc', '/accord/abc', '/gaillac/abc', '/client', '/client/factures']) {
    assert.equal(echelleDeLaPage(chemin, true), 1, chemin);
  }
});

test('carte glissée : positions, tailles et déplacement ramenés dans l\'échelle', () => {
  const s = styleGlisse({ position: 'fixed', top: 75, left: 150, width: 180, height: 45, transform: 'translate(30px, -15px)', zIndex: 5000 }, 0.75);
  assert.deepEqual(s, { position: 'fixed', top: 100, left: 200, width: 240, height: 60, transform: 'translate(40px, -20px)', zIndex: 5000 });
  const tel = { top: 75, transform: 'translate(30px, 0px)' };
  assert.equal(styleGlisse(tel, 1), tel);
  assert.equal(styleGlisse(undefined, 0.75), undefined);
});

test('index.css porte la même échelle que le module, sous le repère data-echelle', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const bloc = css.match(/html\[data-echelle="ordinateur"\]\s*\{([^}]*)\}/);
  assert.ok(bloc, 'règle html[data-echelle="ordinateur"] absente');
  assert.match(bloc[1], new RegExp(`--mdh-echelle:\\s*${ECHELLE_ORDINATEUR};`));
  assert.match(bloc[1], new RegExp(`zoom:\\s*${ECHELLE_ORDINATEUR};`));
});

test('aucun seuil libre (min-[…]: / max-[…]:) dans le code : Tailwind ne les produit plus', async () => {
  const { execSync } = await import('node:child_process');
  let sortie = '';
  try { sortie = execSync('git grep -n -E "(^|[ \\"\'`:])(min|max)-\\[[^\\]]+\\]:" -- src', { encoding: 'utf8' }); } catch { sortie = ''; }
  assert.equal(sortie.trim(), '', `seuil libre trouvé :\n${sortie}`);
});

test('échelle coupée : seuils ordinaires, aucune page à l\'échelle', () => {
  if (ECHELLE_ACTIVE) return;
  assert.equal(seuilsTailwind().lg.raw, '(min-width: 1024px), (min-width: 1024px) and (pointer: fine)');
  assert.equal(echelleDeLaPage('/planning', true), 1);
});
