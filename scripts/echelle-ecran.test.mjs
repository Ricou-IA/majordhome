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
  for (const chemin of ['/pv/abc', '/rdv/abc', '/accord/abc', '/gaillac/abc', '/mensualisation/abc', '/client', '/client/factures']) {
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

// ── Taille d'affichage sans zoom ──
import { reduirePx, px, tailleDeLaPage, TAILLE_ORDINATEUR, TAILLE_ACTIVE } from '../src/lib/echelleEcran.js';

const R = (n) => `calc(${n}px * var(--mdh-taille, 1))`;

test('taille : chaque longueur en px est multipliée, le reste est intact', () => {
  assert.equal(reduirePx('13px'), R(13));
  assert.equal(reduirePx('1px solid #e5e7eb'), `${R(1)} solid #e5e7eb`);
  assert.equal(reduirePx('translate(10px,-5px)'), `translate(${R(10)},${R(-5)})`);
  assert.equal(reduirePx('calc(100% - 20px)'), `calc(100% - ${R(20)})`);
  assert.equal(reduirePx('0 1px 2px 0 rgb(0 0 0 / 0.05)'), `0 ${R(1)} ${R(2)} 0 rgb(0 0 0 / 0.05)`);
  assert.equal(reduirePx('.5px'), R('.5'));
  assert.equal(reduirePx('1.5rem'), '1.5rem');
  assert.equal(reduirePx('100vh'), '100vh');
  assert.equal(reduirePx('0px'), '0px');
});

test('taille : adresses, chaînes et valeurs déjà réduites ne sont pas touchées', () => {
  assert.equal(reduirePx('url(/img/a-12px.png) 4px'), `url(/img/a-12px.png) ${R(4)}`);
  assert.equal(reduirePx('"12px"'), '"12px"');
  assert.equal(reduirePx(R(8)), R(8));
  assert.equal(px(28), R(28));
});

test('taille d\'une page : ordinateur seulement, jamais les pages ouvertes aux clients', () => {
  assert.equal(tailleDeLaPage('/planning', true), TAILLE_ACTIVE ? TAILLE_ORDINATEUR : 1);
  assert.equal(tailleDeLaPage('/planning', false), 1);
  for (const chemin of ['/pv/abc', '/rdv/abc', '/accord/abc', '/gaillac/abc', '/mensualisation/abc', '/client']) {
    assert.equal(tailleDeLaPage(chemin, true), 1, chemin);
  }
});

test('index.css porte la même taille que le module', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const bloc = css.match(/html\[data-taille="ordinateur"\]\s*\{([^}]*)\}/);
  assert.ok(bloc, 'règle data-taille absente');
  assert.match(bloc[1], new RegExp(`--mdh-taille:\\s*${TAILLE_ORDINATEUR};`));
  assert.match(bloc[1], new RegExp(`font-size:\\s*${TAILLE_ORDINATEUR * 100}%;`));
});
