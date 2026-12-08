// src/lib/catalogue/tarifFichier.js
// Import d'un tarif fournisseur depuis un fichier (bouton « Importer » de la fiche fournisseur).
// Module PUR, testé scripts/catalogue/tarif-fichier.test.mjs.
//
// Depuis le 2026-12-08 (Cimaj : 20 988 lignes Viessmann invisibles dans les devis), l'import passe par
// l'écrivain unique (`supplier_tarif_import_lot` → `supplier_catalog_upsert`), qui crée les articles
// Majord'home. Ce module prépare les lignes, découpe les lots, enchaîne l'envoi et traduit les refus.
// Règle : rien n'est avalé — toute ligne écartée est comptée et dite.

/** Taille d'un lot : un lot de première importation (création des articles) doit tenir sous les 8 s de PostgREST. */
export const TAILLE_LOT_TARIF = 300;

/** Catégories acceptées par la base (`supplier_tarif_import_lot`). */
export const CATEGORIES_TARIF = Object.freeze([
  'poele', 'climatisation', 'chauffage', 'fumisterie', 'batterie', 'photovoltaique', 'borne_recharge', 'piece_detachee',
]);

/** Libellés reconnus dans la colonne « Catégorie » (texte normalisé : minuscules, sans accent). */
const SYNONYMES_CATEGORIE = Object.freeze({
  poele: 'poele', poeles: 'poele',
  climatisation: 'climatisation', clim: 'climatisation',
  chauffage: 'chauffage', pac: 'chauffage', 'pompe a chaleur': 'chauffage', 'pompes a chaleur': 'chauffage',
  chaudiere: 'chauffage', chaudieres: 'chauffage',
  fumisterie: 'fumisterie',
  batterie: 'batterie', batteries: 'batterie',
  photovoltaique: 'photovoltaique', pv: 'photovoltaique', solaire: 'photovoltaique',
  'borne de recharge': 'borne_recharge', borne: 'borne_recharge', 'borne recharge': 'borne_recharge',
  'piece detachee': 'piece_detachee', 'pieces detachees': 'piece_detachee',
  'piece de rechange': 'piece_detachee', 'pieces de rechange': 'piece_detachee',
});

/** Minuscules, sans accent, tout non-alphanumérique en espace simple. */
export function normaliserTexte(str) {
  return (str ?? '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Catégorie Majord'home d'une valeur de la colonne « Catégorie ».
 * @returns {{ categorie: string|null, reconnue: boolean }} vide ⇒ { null, true } ; inconnue ⇒ { null, false }
 */
export function categorieDuTarif(brut) {
  const n = normaliserTexte(brut);
  if (!n) return { categorie: null, reconnue: true };
  const c = SYNONYMES_CATEGORIE[n] ?? (CATEGORIES_TARIF.includes(n.replace(/ /g, '_')) ? n.replace(/ /g, '_') : null);
  return { categorie: c, reconnue: c !== null };
}

/** Nombre d'un tableur : « 1 234,50 », « 12.5 », « 68 % ». NaN si illisible. */
export function nombreDuTarif(brut) {
  if (brut == null) return NaN;
  const s = brut.toString().replace(/[\s\u00a0\u202f\u20ac%]/g, '').replace(',', '.');
  if (!s) return NaN;
  return Number(s);
}

const arrondi = (n) => Math.round(n * 100) / 100;

/**
 * Prépare les lignes lues dans le fichier (champs de `EXCEL_COLUMN_MAP` de la fiche fournisseur).
 * Prix : achat = tarif public × (1 − remise) ; sans tarif public, achat 0 (pas d'article : ligne sans prix).
 * Vente par défaut = prix de vente du fichier, sinon tarif public.
 * @param {Array<Record<string, string>>} produits
 * @returns {{ lignes: object[], ecartees: { sansReference: number, enDouble: number },
 *             categoriesInconnues: string[], sansPrix: number }}
 */
export function preparerTarif(produits) {
  const lignes = [];
  const vues = new Set();
  const inconnues = new Set();
  let sansReference = 0;
  let enDouble = 0;
  let sansPrix = 0;

  for (const p of produits ?? []) {
    const name = (p.name ?? '').toString().trim();
    if (!name) continue; // ligne vide du tableur : pas une ligne du tarif
    const reference = (p.reference ?? '').toString().trim();
    if (!reference) { sansReference += 1; continue; }
    if (vues.has(reference)) { enDouble += 1; continue; }
    vues.add(reference);

    const tarifPublic = nombreDuTarif(p.tarifPublic);
    let remise = nombreDuTarif(p.tauxRemise);
    if (!Number.isFinite(remise) || remise < 0) remise = 0;
    // un tableur peut donner 0.68 au lieu de 68
    if (remise > 0 && remise < 1) remise = arrondi(remise * 100);
    if (remise > 100) remise = 100;
    const tp = Number.isFinite(tarifPublic) && tarifPublic > 0 ? tarifPublic : null;
    const achat = tp ? arrondi(tp * (1 - remise / 100)) : 0;
    const venteFichier = nombreDuTarif(p.sellingPriceHt);
    const vente = Number.isFinite(venteFichier) && venteFichier > 0 ? venteFichier : (tp ?? 0);
    const tva = nombreDuTarif(p.defaultTvaRate);
    if (achat <= 0) sansPrix += 1;

    const { categorie, reconnue } = categorieDuTarif(p.category);
    if (!reconnue) inconnues.add(p.category.toString().trim());

    lignes.push({
      reference,
      name,
      brand: (p.brand ?? '').toString().trim() || null,
      gamme: (p.gamme ?? '').toString().trim() || null,
      category: categorie,
      purchase_price_ht: achat,
      selling_price_ht_defaut: vente > 0 ? arrondi(vente) : null,
      tarif_public: tp,
      taux_remise: remise,
      default_tva_rate: Number.isFinite(tva) && tva >= 0 ? tva : null,
      code_ean: (p.codeEan ?? '').toString().trim() || null,
      code_famille: (p.codeFamille ?? '').toString().trim() || null,
      diametre: (p.diametre ?? '').toString().trim() || null,
    });
  }

  return { lignes, ecartees: { sansReference, enDouble }, categoriesInconnues: [...inconnues], sansPrix };
}

/** Découpe en lots de `taille`. */
export function decouperEnLots(lignes, taille = TAILLE_LOT_TARIF) {
  const lots = [];
  for (let i = 0; i < lignes.length; i += taille) lots.push(lignes.slice(i, i + taille));
  return lots;
}

/**
 * Enchaîne l'import : lots un par un, puis la fin (désactivation des absentes). S'arrête au premier refus :
 * rien n'est désactivé tant que tous les lots ne sont pas passés.
 * @param {{ lignes: object[], envoyerLot: (lot: object[]) => Promise<any>,
 *           terminer: (nbReferences: number) => Promise<any>, onProgression?: (faites: number, total: number) => void }} o
 * @returns {Promise<{ ok: boolean, envoyees: number, articlesCrees: number, articlesRattaches: number,
 *                     desactivees: number|null, erreur?: any }>}
 */
export async function importerTarif({ lignes, envoyerLot, terminer, onProgression }) {
  const bilan = { ok: false, envoyees: 0, articlesCrees: 0, articlesRattaches: 0, desactivees: null };
  for (const lot of decouperEnLots(lignes)) {
    try {
      const res = await envoyerLot(lot);
      bilan.envoyees += lot.length;
      bilan.articlesCrees += Number(res?.articles?.crees) || 0;
      bilan.articlesRattaches += Number(res?.articles?.rattaches) || 0;
      onProgression?.(bilan.envoyees, lignes.length);
    } catch (erreur) {
      return { ...bilan, erreur };
    }
  }
  try {
    const fin = await terminer(lignes.length);
    return { ...bilan, ok: true, desactivees: Number(fin?.desactives) || 0 };
  } catch (erreur) {
    return { ...bilan, erreur };
  }
}

const MESSAGES = Object.freeze({
  articles_edit_required: 'Importer un tarif crée des articles : ce droit est réservé (Droits d’accès → Articles, créer).',
  not_authenticated: 'Session expirée : reconnectez-vous.',
  fournisseur_inconnu: 'Fournisseur introuvable.',
  categorie_inconnue: 'Une catégorie du fichier n’est pas reconnue.',
  lot_trop_grand: 'Lot trop grand (erreur interne).',
  import_invalide: 'Import invalide (erreur interne).',
  import_incomplet: 'Toutes les lignes ne sont pas arrivées : rien n’a été désactivé. Relancez l’import.',
  row_invalid: 'Une ligne n’a ni référence, ni libellé, ni prix.',
  reference_en_double: 'Une référence apparaît deux fois dans un lot.',
});

/** Phrase pour un refus de la base (code dans `message`). */
export function messageErreurTarif(error) {
  const brut = `${error?.message ?? ''}`;
  const code = Object.keys(MESSAGES).find((c) => brut.includes(c));
  if (code) return MESSAGES[code];
  if (/timeout|canceling statement/i.test(brut)) return 'La base a mis trop de temps à répondre sur un lot. Relancez l’import : les lignes déjà passées ne sont pas recréées.';
  return brut || 'Erreur lors de l’import.';
}

/** Phrase de fin d'import (succès ou arrêt). */
export function bilanTarif(prep, resultat) {
  const morceaux = [];
  const total = prep.lignes.length;
  if (resultat.ok) {
    morceaux.push(`${total} ligne${total > 1 ? 's' : ''} importée${total > 1 ? 's' : ''}`);
  } else {
    morceaux.push(`Import arrêté après ${resultat.envoyees} ligne${resultat.envoyees > 1 ? 's' : ''} sur ${total}`);
  }
  if (resultat.articlesCrees) morceaux.push(`${resultat.articlesCrees} article${resultat.articlesCrees > 1 ? 's' : ''} créé${resultat.articlesCrees > 1 ? 's' : ''}`);
  if (resultat.articlesRattaches) morceaux.push(`${resultat.articlesRattaches} rattaché${resultat.articlesRattaches > 1 ? 's' : ''} à un article existant`);
  if (resultat.desactivees) morceaux.push(`${resultat.desactivees} absente${resultat.desactivees > 1 ? 's' : ''} du fichier désactivée${resultat.desactivees > 1 ? 's' : ''}`);
  const { sansReference, enDouble } = prep.ecartees;
  if (sansReference) morceaux.push(`${sansReference} sans référence écartée${sansReference > 1 ? 's' : ''}`);
  if (enDouble) morceaux.push(`${enDouble} référence${enDouble > 1 ? 's' : ''} en double écartée${enDouble > 1 ? 's' : ''}`);
  if (prep.sansPrix) morceaux.push(`${prep.sansPrix} sans prix (pas d’article tant qu’elles n’ont pas de prix)`);
  return morceaux.join(' · ');
}
