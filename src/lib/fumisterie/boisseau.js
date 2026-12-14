// src/lib/fumisterie/boisseau.js
// Section intérieure du boisseau d'un conduit existant — module PUR, seule définition.
// Le relevé porte soit un indice de section standard (1..6, numérotation MODINOX), soit « sur mesure » avec
// ses deux cotes (Eric 2026-12-14 : un boisseau de 70 × 70 n'a pas de fermeture standard, la plus grande est
// celle du 40 × 40). Le gabarit en base ne connaît que les six sections : le choix « sur mesure » et ses deux
// cotes lui sont ajoutés ici, à la lecture, pour l'écran, la validation, le calcul et le plan.

/** Valeur de `releve.boisseau` quand la section n'est pas une des six standard. */
export const BOISSEAU_SUR_MESURE = 'sur_mesure';

/** Section intérieure (cm) par indice du relevé : 1 = 20 × 20 … 6 = 30 × 50. */
export const BOISSEAU_COTES_CM = Object.freeze({ 1: [20, 20], 2: [25, 25], 3: [30, 30], 4: [20, 40], 5: [40, 40], 6: [30, 50] });

const PARAMETRES_SUR_MESURE = Object.freeze([
  { cle: 'boisseauA', libelle: 'Boisseau sur mesure : côté a', unite: 'cm', min: 10, max: 150, pas: 1, si: { boisseau: BOISSEAU_SUR_MESURE } },
  { cle: 'boisseauB', libelle: 'Boisseau sur mesure : côté b', unite: 'cm', min: 10, max: 150, pas: 1, si: { boisseau: BOISSEAU_SUR_MESURE } },
]);

/** @param {{ boisseau?: unknown }|null|undefined} releve */
export function boisseauSurMesure(releve) {
  return releve?.boisseau === BOISSEAU_SUR_MESURE;
}

/**
 * Cotes intérieures du boisseau (cm) : celles de la section standard, ou les deux cotes saisies en sur mesure.
 * null quand la section est inconnue ou que les cotes manquent (règle non vérifiée, jamais une cote supposée).
 * @param {{ boisseau?: unknown, boisseauA?: unknown, boisseauB?: unknown }|null|undefined} releve
 * @returns {[number, number]|null}
 */
export function cotesBoisseau(releve) {
  if (boisseauSurMesure(releve)) {
    const a = Number(releve.boisseauA); const b = Number(releve.boisseauB);
    return a > 0 && b > 0 ? [a, b] : null;
  }
  return BOISSEAU_COTES_CM[Number(releve?.boisseau)] || null;
}

/** « 70 × 70 cm », ou null sans cotes. */
export function texteSectionBoisseau(releve) {
  const c = cotesBoisseau(releve);
  return c ? `${String(c[0]).replace('.', ',')} × ${String(c[1]).replace('.', ',')} cm` : null;
}

/**
 * Désignation d'une pièce sur mesure, lisible par le client : le tarif écrit « BOISSEAU XX x XX » et d'autres cotes
 * en « XXX » (cote extérieure, diamètre du flexible) que le fabricant fixe à la commande. La section saisie remplace
 * « XX x XX » ; une mention encore en « XXX » est retirée, jamais devinée. Sans cotes : le nom du tarif, tel quel.
 * @param {string} nom désignation de l'article au tarif
 * @param {object} releve
 */
export function designationSurMesure(nom, releve) {
  const c = boisseauSurMesure(releve) ? cotesBoisseau(releve) : null;
  if (!c || typeof nom !== 'string') return nom;
  const cote = (v) => String(v).replace('.', ',');
  return nom
    .replace(/BOISSEAU\s+X+\s*x\s*X+/i, `BOISSEAU ${cote(c[0])} x ${cote(c[1])}`)
    .replace(/\s*COTE EXT X{2,}(?![A-Za-z0-9])/i, '')
    .split(' - ').filter((segment) => !/(^|[^A-Za-z0-9])X{2,}(?![A-Za-z0-9])/.test(segment)).join(' - ');
}

/**
 * Gabarit dont le paramètre `boisseau` propose aussi « Autre (sur mesure) », suivi de ses deux cotes (affichées et
 * exigées seulement dans ce cas). Sans paramètre `boisseau`, ou déjà complété : le gabarit reçu, tel quel.
 * @param {{ troncons?: Array<{ parametres?: object[] }> }|null|undefined} gabarit
 */
export function avecBoisseauSurMesure(gabarit) {
  const aCompleter = (p) => p.cle === 'boisseau' && Array.isArray(p.choix) && !p.choix.includes(BOISSEAU_SUR_MESURE);
  if (!gabarit?.troncons?.some((t) => (t.parametres || []).some(aCompleter))) return gabarit;
  const troncons = gabarit.troncons.map((t) => ({
    ...t,
    parametres: (t.parametres || []).flatMap((p) => (aCompleter(p)
      ? [{ ...p, choix: [...p.choix, BOISSEAU_SUR_MESURE], libelles: { ...p.libelles, [BOISSEAU_SUR_MESURE]: 'Autre (sur mesure)' } }, ...PARAMETRES_SUR_MESURE]
      : [p])),
  }));
  return { ...gabarit, troncons };
}
