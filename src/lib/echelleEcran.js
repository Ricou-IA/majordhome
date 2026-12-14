/**
 * echelleEcran.js — Échelle d'affichage de l'application sur ordinateur.
 *
 * Tous les écrans ont été réglés dans un navigateur à 75 % de zoom (Eric 2026-12-12) :
 * c'est la taille de référence. Sur un appareil à pointeur précis (souris, pavé tactile),
 * l'application se réduit donc elle-même à 75 % (`zoom` sur <html>, src/index.css), et le
 * navigateur reste à 100 %. Tablette et téléphone (pointeur grossier) ne sont pas concernés,
 * les pages ouvertes aux clients non plus (`echelleDeLaPage`).
 *
 * Une réduction interne n'est pas un zoom du navigateur : la fenêtre garde sa taille en
 * pixels. Deux compensations la rendent équivalente, et elles n'ont qu'une définition, ici :
 *   - les longueurs en `vh` / `vw` sont divisées par l'échelle (plugin PostCSS, à la
 *     compilation), sinon « toute la hauteur » n'en ferait que les trois quarts ;
 *   - les seuils de largeur de Tailwind sont multipliés par l'échelle pour un pointeur
 *     précis (`seuilsTailwind`), sinon une fenêtre de 1 536 px perdrait les mises en page
 *     qu'elle avait à 75 % (2 048 px).
 *
 * Module sans dépendance, lu par tailwind.config.js, postcss.config.js, les kanbans (styleGlisse) et son test.
 */

export const ECHELLE_ORDINATEUR = 0.75;

/**
 * Interrupteur. COUPÉ le 2026-12-13 : sous le zoom CSS, FullCalendar mesure sa grille à l'écran
 * et la redessine réduite une seconde fois — au planning les RDV n'étaient plus en face de leurs
 * heures (un chantier 8 h – 17 h s'arrêtait vers 14 h 30). Ne pas rallumer sans avoir vu le planning,
 * les kanbans et les cartes sur une adresse de prévisualisation. Coupé : ni zoom, ni seuils réduits.
 */
export const ECHELLE_ACTIVE = false;

/** Média qui désigne « ordinateur » : pointeur principal précis. Même condition dans index.css. */
export const MEDIA_ORDINATEUR = '(pointer: fine)';

// `3xl` remplace l'ancien `min-[1800px]:` : avec des seuils composés, Tailwind n'accepte plus de seuil libre.
const SEUILS = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536, '3xl': 1800 };

/** Variantes `max-*` employées dans le code : à déclarer à la main dès que les seuils sont composés. */
const SEUILS_MAX = ['sm', 'md'];

const UNITE_FENETRE = /(?<![\w.-])(\d*\.?\d+)([dsl]?v[hw])\b/g;

/**
 * Divise par l'échelle toute longueur relative à la fenêtre d'une valeur CSS.
 * `100vh` → `calc(100vh / var(--mdh-echelle, 1))` ; le reste de la valeur est inchangé.
 * @param {string} valeur
 * @returns {string}
 */
export function compenserFenetre(valeur) {
  if (typeof valeur !== 'string' || !/v[hw]\b/.test(valeur)) return valeur;
  if (valeur.includes('--mdh-echelle')) return valeur; // déjà compensée
  return valeur.replace(UNITE_FENETRE, (longueur) => `calc(${longueur} / var(--mdh-echelle, 1))`);
}

/**
 * Seuils de Tailwind : le seuil ordinaire, ou le seuil réduit pour un pointeur précis.
 * @param {number} [echelle]
 * @returns {Record<string, { raw: string }>}
 */
export function seuilsTailwind(echelle = ECHELLE_ACTIVE ? ECHELLE_ORDINATEUR : 1) {
  const reduit = (px) => Math.round(px * echelle);
  const seuils = {};
  for (const [nom, px] of Object.entries(SEUILS)) {
    seuils[nom] = { raw: `(min-width: ${px}px), (min-width: ${reduit(px)}px) and ${MEDIA_ORDINATEUR}` };
  }
  for (const nom of SEUILS_MAX) {
    const px = SEUILS[nom];
    seuils[`max-${nom}`] = {
      raw: `(max-width: ${reduit(px) - 0.02}px), (max-width: ${px - 0.02}px) and (not ${MEDIA_ORDINATEUR})`,
    };
  }
  return seuils;
}

/** Plugin PostCSS : compense les `vh` / `vw` de toutes les déclarations de la feuille compilée. */
export function echelleEcranPostcss() {
  return {
    postcssPlugin: 'mdh-echelle-ecran',
    Declaration(decl) {
      if (decl.prop === '--mdh-echelle') return;
      const compensee = compenserFenetre(decl.value);
      if (compensee !== decl.value) decl.value = compensee;
    },
  };
}
echelleEcranPostcss.postcss = true;

/**
 * Pages ouvertes à un client sans compte, et portail client : elles gardent la taille du
 * navigateur du client (rien ne change pour lui, la signature à la souris comprise).
 */
const CHEMINS_SANS_ECHELLE = ['/gaillac/', '/pv/', '/accord/', '/rdv/', '/mensualisation/', '/client'];

/**
 * Échelle d'une page d'après son chemin et le pointeur de l'appareil — fonction pure.
 * @param {string} chemin - `location.pathname`
 * @param {boolean} pointeurPrecis
 * @returns {number}
 */
export function echelleDeLaPage(chemin, pointeurPrecis) {
  if (!ECHELLE_ACTIVE || !pointeurPrecis) return 1;
  const c = String(chemin || '/');
  if (CHEMINS_SANS_ECHELLE.some((prefixe) => c === prefixe || c.startsWith(prefixe.endsWith('/') ? prefixe : `${prefixe}/`))) return 1;
  return ECHELLE_ORDINATEUR;
}

/**
 * Pose `data-echelle="ordinateur"` sur <html> quand la page est à l'échelle : c'est ce repère
 * que lit index.css. À appeler une fois au démarrage, avant le premier rendu.
 */
export function initEchelleEcran() {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const echelle = echelleDeLaPage(window.location.pathname, window.matchMedia(MEDIA_ORDINATEUR).matches);
  if (echelle === 1) delete document.documentElement.dataset.echelle;
  else document.documentElement.dataset.echelle = 'ordinateur';
}

/** Échelle en vigueur sur la page affichée (1 hors ordinateur et sur les pages des clients). */
export function echelleCourante() {
  if (typeof document === 'undefined') return 1;
  return document.documentElement.dataset.echelle === 'ordinateur' ? ECHELLE_ORDINATEUR : 1;
}

const POSITIONS = ['top', 'left', 'width', 'height'];

/**
 * Style d'une carte glissée (@hello-pangea/dnd) ramené dans l'échelle de la page. La
 * bibliothèque mesure l'écran tel qu'il est affiché et écrit ces mesures dans un style qui,
 * lui, est réduit par l'échelle : sans cette division la carte se décale du curseur.
 * @param {object | undefined} style - `provided.draggableProps.style`
 * @param {number} [echelle]
 */
export function styleGlisse(style, echelle = echelleCourante()) {
  if (!style || echelle === 1) return style;
  const sortie = { ...style };
  for (const cle of POSITIONS) {
    if (typeof sortie[cle] === 'number') sortie[cle] = sortie[cle] / echelle;
  }
  if (typeof sortie.transform === 'string') {
    sortie.transform = sortie.transform.replace(/(-?\d*\.?\d+)px/g, (_, n) => `${Number(n) / echelle}px`);
  }
  return sortie;
}

/* ───────────────────────── Taille d'affichage (sans zoom) ─────────────────────────
 *
 * Remplace l'échelle par `zoom` ci-dessus (coupée, cf. ECHELLE_ACTIVE). Même but : sur
 * ordinateur, l'application a d'elle-même la taille sur laquelle ses écrans ont été réglés
 * (navigateur à 75 %). Moyen : la taille de base de la page passe à 75 % (tout ce qui est en
 * `rem` suit) et chaque longueur en `px` d'une feuille de style est multipliée par
 * `--mdh-taille`. Rien n'est zoomé : ce que mesure une bibliothèque (calendrier, carte, menus,
 * glisser-déposer) est ce qui est dessiné.
 *
 * Reste hors de portée : les `px` écrits dans le code d'un écran (style en ligne, constante).
 * Un tel écran s'affiche plus gros, il ne se casse pas ; pour le réduire, passer par `px()`.
 */

/** Facteur de taille sur ordinateur. Même valeur dans index.css (`--mdh-taille`). */
export const TAILLE_ORDINATEUR = 0.75;

/** Interrupteur de la taille d'affichage. */
export const TAILLE_ACTIVE = true;

const RE_PX = /url\([^)]*\)|"[^"]*"|'[^']*'|(?<![\w.#-])(-?\d*\.?\d+)px\b/g;

/**
 * Multiplie par `--mdh-taille` chaque longueur en px d'une valeur CSS. Zéro, adresses et
 * chaînes sont laissés tels quels ; une valeur déjà réduite ne l'est pas deux fois.
 * @param {string} valeur
 * @returns {string}
 */
export function reduirePx(valeur) {
  const v = String(valeur ?? '');
  if (!v.includes('px') || v.includes('var(--mdh-taille')) return v;
  return v.replace(RE_PX, (tout, n) => {
    if (n === undefined || Number(n) === 0) return tout;
    return `calc(${n}px * var(--mdh-taille, 1))`;
  });
}

/**
 * Longueur en px pour un style en ligne, réduite avec la page : `style={{ height: px(28) }}`.
 * @param {number} n
 * @returns {string}
 */
export function px(n) {
  return `calc(${n}px * var(--mdh-taille, 1))`;
}

/** Plugin PostCSS : réduit les px de toutes les feuilles de style (les nôtres et celles des bibliothèques). */
export function tailleEcranPostcss() {
  return {
    postcssPlugin: 'mdh-taille-ecran',
    Declaration(decl) {
      if (decl.prop.startsWith('--mdh-')) return;
      const reduit = reduirePx(decl.value);
      if (reduit !== decl.value) decl.value = reduit;
    },
  };
}
tailleEcranPostcss.postcss = true;

/**
 * Facteur de taille d'une page : ordinateur seulement, jamais les pages ouvertes aux clients.
 * @param {string} chemin
 * @param {boolean} pointeurPrecis
 * @returns {number}
 */
export function tailleDeLaPage(chemin, pointeurPrecis) {
  if (!TAILLE_ACTIVE || !pointeurPrecis) return 1;
  const c = String(chemin || '/');
  if (CHEMINS_SANS_ECHELLE.some((prefixe) => c === prefixe || c.startsWith(prefixe.endsWith('/') ? prefixe : `${prefixe}/`))) return 1;
  return TAILLE_ORDINATEUR;
}

/** Pose `data-taille="ordinateur"` sur <html> : c'est ce repère que lit index.css. Avant le premier rendu. */
export function initTailleEcran() {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const taille = tailleDeLaPage(window.location.pathname, window.matchMedia(MEDIA_ORDINATEUR).matches);
  if (taille === 1) delete document.documentElement.dataset.taille;
  else document.documentElement.dataset.taille = 'ordinateur';
}

/** Facteur de taille de la page courante : pour comparer une mesure réelle à une constante en px. */
export function tailleCourante() {
  if (typeof document === 'undefined') return 1;
  return document.documentElement.dataset.taille === 'ordinateur' ? TAILLE_ORDINATEUR : 1;
}
