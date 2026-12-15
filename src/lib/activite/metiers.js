// Mon activité (Paramètres → Mon activité) : une grille métier par métier, deux colonnes à cocher.
//   - « Projets et devis » : le type de projet proposé dans les leads et « Nouveau devis » (settings.devis.familles).
//   - « Parc client » : la catégorie et le type d'équipement que l'on recense chez le client et que l'on entretient
//     (majordhome.equipment_categories / pricing_equipment_types).
// Module PUR : catalogue neutre des métiers (aucune valeur d'une entreprise) et règles de lecture et d'écriture.
// Rien n'est supprimé : décocher DÉSACTIVE (les équipements des clients gardent leur type).
// Un code connu d'un référentiel existant (alias) est reconnu sans être recréé.

/**
 * @typedef {{ code: string, label: string, alias?: string[], certificate_profile: string, default_vat_rate: number }} CategorieMetier
 * @typedef {{ code: string, label: string, alias?: string[], reception_profile: string }} TypeMetier
 * @typedef {{ key: string, label: string, groupe: 'pose'|'hors_pose', famille: string|null,
 *   categorie: CategorieMetier|null, type: TypeMetier|null }} Metier
 */

import { nouvelleFamille, slugFamille } from '../devisConfig.js';

const POELE = { code: 'poele', label: 'Poêle', certificate_profile: 'combustion_bois', default_vat_rate: 5.5 };
const ENERGIE = ['energie'];

/** @type {ReadonlyArray<Metier>} */
export const METIERS = Object.freeze([
  {
    key: 'poele_granules', label: 'Poêle à granulés', groupe: 'pose', famille: 'poele_granules',
    categorie: POELE,
    type: { code: 'poele_granules', label: 'Poêle à granulés', alias: ['poele_granules_elec'], reception_profile: 'poele_granules' },
  },
  {
    key: 'poele_bois', label: 'Poêle à bois ou insert', groupe: 'pose', famille: 'poele_bois',
    categorie: POELE,
    type: { code: 'poele_bois', label: 'Poêle à bois ou insert', alias: ['poele_bois_insert'], reception_profile: 'poele_buches' },
  },
  {
    key: 'cheminee_ouverte', label: 'Cheminée ouverte', groupe: 'pose', famille: null,
    categorie: { code: 'cheminee_ouverte', label: 'Cheminée ouverte', alias: ['cheminee'], certificate_profile: 'combustion_bois', default_vat_rate: 10 },
    type: { code: 'cheminee_ouverte', label: 'Cheminée ouverte', alias: ['cheminee'], reception_profile: 'generique' },
  },
  {
    key: 'chaudiere_bois', label: 'Chaudière bois ou granulés', groupe: 'pose', famille: null,
    categorie: { code: 'chaudiere_bois', label: 'Chaudière bois', certificate_profile: 'combustion_bois', default_vat_rate: 5.5 },
    type: { code: 'chaudiere_bois', label: 'Chaudière bois ou granulés', alias: ['chaudiere_granules'], reception_profile: 'generique' },
  },
  {
    key: 'chaudiere_fossile', label: 'Chaudière gaz ou fioul', groupe: 'pose', famille: null,
    categorie: { code: 'chaudiere_fossile', label: 'Chaudière gaz ou fioul', certificate_profile: 'combustion_fossile', default_vat_rate: 10 },
    type: { code: 'chaudiere_gaz_fioul', label: 'Chaudière gaz ou fioul', reception_profile: 'generique' },
  },
  {
    key: 'pac_air_eau', label: 'Pompe à chaleur air / eau', groupe: 'pose', famille: 'chauffage_pac',
    categorie: { code: 'pac_air_eau', label: 'PAC air / eau', certificate_profile: 'pac', default_vat_rate: 5.5 },
    type: { code: 'pac_air_eau', label: 'PAC air / eau', reception_profile: 'pac_air_eau' },
  },
  {
    key: 'climatisation', label: 'Climatisation, PAC air / air', groupe: 'pose', famille: 'climatisation',
    categorie: { code: 'climatisation', label: 'Climatisation', alias: ['pac_air_air'], certificate_profile: 'pac', default_vat_rate: 10 },
    type: { code: 'pac_air_air', label: 'Climatisation, PAC air / air', alias: ['gainable'], reception_profile: 'pac_air_air' },
  },
  {
    key: 'chauffe_eau_thermo', label: 'Chauffe-eau thermodynamique', groupe: 'pose', famille: null,
    categorie: { code: 'chauffe_eau_thermo', label: 'Chauffe-eau thermodynamique', certificate_profile: 'ecs_thermo', default_vat_rate: 10 },
    type: { code: 'ballon_thermo', label: 'Chauffe-eau thermodynamique', reception_profile: 'chauffe_eau' },
  },
  {
    key: 'vmc', label: 'VMC', groupe: 'pose', famille: 'vmc',
    categorie: { code: 'vmc', label: 'VMC', certificate_profile: 'aeraulique', default_vat_rate: 10 },
    type: { code: 'vmc', label: 'VMC', reception_profile: 'generique' },
  },
  {
    key: 'photovoltaique', label: 'Photovoltaïque', groupe: 'pose', famille: 'photovoltaique',
    categorie: { code: 'photovoltaique', label: 'Photovoltaïque', alias: ENERGIE, certificate_profile: 'generique', default_vat_rate: 10 },
    type: { code: 'panneau_photovoltaique', label: 'Installation photovoltaïque', reception_profile: 'generique' },
  },
  { key: 'batterie', label: 'Batterie', groupe: 'pose', famille: 'batterie', categorie: null, type: null },
  {
    key: 'borne_recharge', label: 'Borne de recharge', groupe: 'pose', famille: 'borne_recharge',
    categorie: { code: 'borne_recharge', label: 'Borne de recharge', alias: ENERGIE, certificate_profile: 'generique', default_vat_rate: 20 },
    type: { code: 'irve', label: 'Borne de recharge', reception_profile: 'generique' },
  },
  { key: 'electricite', label: 'Électricité', groupe: 'pose', famille: 'electricite', categorie: null, type: null },
  { key: 'sav', label: 'Dépannage / SAV', groupe: 'hors_pose', famille: 'sav', categorie: null, type: null },
  { key: 'entretien', label: 'Entretien / ramonage', groupe: 'hors_pose', famille: 'entretien', categorie: null, type: null },
  { key: 'pieces', label: 'Pièces détachées', groupe: 'hors_pose', famille: 'pieces', categorie: null, type: null },
  { key: 'autre', label: 'Autre', groupe: 'hors_pose', famille: 'autre', categorie: null, type: null },
]);

const codesDe = (def) => (def ? [def.code, ...(def.alias || [])] : []);

/** Catégorie existante de l'organisation pour ce métier (code puis alias, la plus ancienne d'abord). */
function categorieExistante(metier, categories) {
  for (const code of codesDe(metier.categorie)) {
    const c = categories.find((x) => x.code === code);
    if (c) return c;
  }
  return null;
}

/** Types existants de l'organisation reconnus pour ce métier. */
function typesExistants(metier, types) {
  const codes = new Set(codesDe(metier.type));
  return types.filter((t) => codes.has(t.code));
}

/**
 * État d'une ligne de la grille. `null` = la colonne ne concerne pas ce métier.
 * Parc client coché = au moins un type reconnu actif, dans une catégorie active.
 * @param {Metier} metier
 * @param {{ familles: Array<{ key: string, actif: boolean }>, categories: Array<object>, types: Array<object> }} r
 * @returns {{ projet: boolean|null, parc: boolean|null }}
 */
export function etatMetier(metier, { familles, categories, types }) {
  const projet = metier.famille ? Boolean(familles.find((f) => f.key === metier.famille)?.actif) : null;
  if (!metier.type) return { projet, parc: null };
  const actives = new Set(categories.filter((c) => c.is_active).map((c) => c.id));
  const parc = typesExistants(metier, types).some((t) => t.is_active && actives.has(t.category_id));
  return { projet, parc };
}

/**
 * Familles de devis avec ce type de projet activé ou non (les autres inchangées).
 * @param {Array<object>} familles
 * @param {string} key
 * @param {boolean} actif
 */
export function basculerFamille(familles, key, actif) {
  return familles.map((f) => (f.key === key ? { ...f, actif } : f));
}

const prochainOrdre = (liste) => liste.reduce((m, x) => Math.max(m, Number(x.sort_order) || 0), 0) + 1;

/**
 * Écritures pour mettre le métier au parc client. Réutilise ce qui existe (réactive), ne crée que ce qui manque.
 * `categorie.action` : 'creer' (payload) | 'reactiver' (id) | 'rien' (id) ; `type.action` : idem. Pour un type
 * à créer, `category_id` vaut `null` quand la catégorie est créée dans la même opération : l'appelant y met l'id rendu.
 * @param {Metier} metier
 * @param {{ categories: Array<object>, types: Array<object> }} r
 */
export function planMiseAuParc(metier, { categories, types }) {
  if (!metier.categorie || !metier.type) throw new Error(`metier_sans_parc:${metier.key}`);
  const cat = categorieExistante(metier, categories);
  const categorie = cat
    ? { action: cat.is_active ? 'rien' : 'reactiver', id: cat.id }
    : {
        action: 'creer',
        payload: {
          code: metier.categorie.code, label: metier.categorie.label, sort_order: prochainOrdre(categories), is_active: true,
          certificate_profile: metier.categorie.certificate_profile, default_vat_rate: metier.categorie.default_vat_rate,
        },
      };
  // Un type reconnu existe : on le garde (le plus actif d'abord), même s'il vit dans une autre catégorie.
  const existants = typesExistants(metier, types);
  const t = existants.find((x) => x.is_active) || existants[0];
  const type = t
    ? { action: t.is_active ? 'rien' : 'reactiver', id: t.id, category_id: t.category_id }
    : {
        action: 'creer',
        payload: {
          code: metier.type.code, label: metier.type.label, sort_order: prochainOrdre(types), is_active: true,
          reception_profile: metier.type.reception_profile, category_id: cat ? cat.id : null,
        },
      };
  // Type existant dans une catégorie inactive autre que celle du métier : la réactiver aussi.
  const categorieDuType = t && t.category_id !== cat?.id ? categories.find((c) => c.id === t.category_id) : null;
  return { categorie, type, categorieDuType: categorieDuType && !categorieDuType.is_active ? categorieDuType.id : null };
}

/**
 * Écritures pour retirer le métier du parc client : ses types reconnus actifs passent inactifs ; une catégorie
 * dont il ne reste plus aucun type actif passe inactive. Rien n'est supprimé.
 * @param {Metier} metier
 * @param {{ categories: Array<object>, types: Array<object> }} r
 * @returns {{ types: string[], categories: string[] }} ids à désactiver
 */
export function planRetraitDuParc(metier, { categories, types }) {
  const aRetirer = typesExistants(metier, types).filter((t) => t.is_active);
  const ids = new Set(aRetirer.map((t) => t.id));
  const touchees = new Set(aRetirer.map((t) => t.category_id));
  const videes = [...touchees].filter((catId) =>
    categories.some((c) => c.id === catId && c.is_active)
    && !types.some((t) => t.category_id === catId && t.is_active && !ids.has(t.id)));
  return { types: [...ids], categories: videes };
}

/**
 * Ce que l'entreprise a ajouté hors du catalogue des métiers (affiché à part, géré dans les onglets de détail).
 * @param {{ familles: Array<object>, types: Array<object> }} r
 * @returns {{ familles: Array<object>, types: Array<object> }}
 */
export function ajoutsHorsCatalogue({ familles, types }) {
  const cles = new Set(METIERS.map((m) => m.famille).filter(Boolean));
  const codes = new Set(METIERS.flatMap((m) => codesDe(m.type)));
  return {
    familles: familles.filter((f) => !cles.has(f.key)),
    types: types.filter((t) => !codes.has(t.code)),
  };
}

// ----------------------------------------------------------------------------
// Métiers ajoutés par l'entreprise : mêmes lignes, mêmes coches que le catalogue.
// L'artisan ne saisit qu'un nom ; les codes (immuables, lus par le site vitrine,
// les icônes et les certificats) se calculent ici.
// ----------------------------------------------------------------------------

/** Gabarits d'une catégorie ou d'un type créés d'un seul nom (réglables ensuite dans les onglets de détail). */
export const CATEGORIE_LIBRE = Object.freeze({ certificate_profile: 'generique', default_vat_rate: 10 });
export const TYPE_LIBRE = Object.freeze({ reception_profile: 'generique' });

/**
 * Code d'un libellé, libre parmi `pris` (« Cheminée ouverte » → `cheminee_ouverte`, puis `cheminee_ouverte_2`).
 * @param {string} libelle
 * @param {Iterable<string>} [pris]
 * @returns {string} '' quand le libellé ne contient ni lettre ni chiffre
 */
export function codeDepuisLibelle(libelle, pris = []) {
  const base = slugFamille(libelle);
  if (!base) return '';
  const occupes = new Set(pris);
  let code = base;
  for (let n = 2; occupes.has(code); n += 1) code = `${base}_${n}`;
  return code;
}

const CLES_FAMILLES = new Set(METIERS.map((m) => m.famille).filter(Boolean));
const CODES_TYPES = new Set(METIERS.flatMap((m) => codesDe(m.type)));
const defCategorie = (c) => ({ code: c.code, label: c.label, certificate_profile: c.certificate_profile, default_vat_rate: c.default_vat_rate });

/**
 * Lignes de la grille pour ce que l'entreprise a ajouté hors catalogue : un type d'équipement, un type de projet,
 * ou les deux quand ils portent le même nom. Même forme qu'un métier du catalogue : `etatMetier`, `planMiseAuParc`
 * et `planRetraitDuParc` s'y appliquent tels quels. `null` = la colonne ne peut pas concerner cette ligne.
 * @param {{ familles: Array<object>, categories: Array<object>, types: Array<object> }} r
 * @returns {Metier[]}
 */
export function metiersAjoutes({ familles, categories, types }) {
  const ajouts = ajoutsHorsCatalogue({ familles, types });
  const prises = new Set();
  const lignes = [];
  for (const t of ajouts.types) {
    const cat = categories.find((c) => c.id === t.category_id);
    if (!cat) continue;
    const slug = slugFamille(t.label);
    const f = ajouts.familles.find((x) => !prises.has(x.key) && (x.key === t.code || x.key === slug || slugFamille(x.label) === slug));
    if (f) prises.add(f.key);
    const libre = !CLES_FAMILLES.has(t.code) && !ajouts.familles.some((x) => x.key === t.code);
    lignes.push({
      key: `type:${t.code}`, label: t.label, groupe: 'ajoute', famille: f ? f.key : (libre ? t.code : null),
      categorie: defCategorie(cat), type: { code: t.code, label: t.label, reception_profile: t.reception_profile },
    });
  }
  const codesPris = new Set([...CODES_TYPES, ...types.map((t) => t.code)]);
  for (const f of ajouts.familles) {
    if (prises.has(f.key)) continue;
    const code = slugFamille(f.label);
    const cat = categories.find((c) => c.code === code);
    const parc = code && !codesPris.has(code);
    lignes.push({
      key: `famille:${f.key}`, label: f.label, groupe: 'ajoute', famille: f.key,
      categorie: parc ? (cat ? defCategorie(cat) : { code, label: f.label, ...CATEGORIE_LIBRE }) : null,
      type: parc ? { code, label: f.label, ...TYPE_LIBRE } : null,
    });
  }
  return lignes;
}

/**
 * Métier à créer d'un seul nom. Refusé quand le nom est vide ou qu'une ligne de la grille le porte déjà
 * (catalogue ou ajout) : on coche la ligne existante, on ne crée pas de doublon.
 * @param {string} libelle
 * @param {{ familles: Array<object>, categories: Array<object>, types: Array<object> }} r
 * @returns {{ metier: Metier, erreur: null } | { metier: null, erreur: string }}
 */
export function metierLibre(libelle, r) {
  const label = String(libelle || '').trim().replace(/\s+/g, ' ');
  const code = slugFamille(label);
  if (!code) return { metier: null, erreur: 'Donnez un nom au métier' };
  const existant = [...METIERS, ...metiersAjoutes(r)].find((m) =>
    slugFamille(m.label) === code || m.famille === code || codesDe(m.type).includes(code));
  if (existant) return { metier: null, erreur: `« ${existant.label} » est déjà dans la liste : cochez-le` };
  const cat = r.categories.find((c) => c.code === code);
  return {
    erreur: null,
    metier: {
      key: `nouveau:${code}`, label, groupe: 'ajoute', famille: code,
      categorie: cat ? defCategorie(cat) : { code, label, ...CATEGORIE_LIBRE },
      type: { code, label, ...TYPE_LIBRE },
    },
  };
}

/**
 * Familles avec ce type de projet activé ou non ; absent et à activer, il est ajouté en fin de liste
 * (chapitres par défaut d'un type libre, réglables dans Devis).
 * @param {Array<object>} familles
 * @param {{ famille: string, label: string }} metier
 * @param {boolean} actif
 */
export function avecFamille(familles, metier, actif) {
  if (familles.some((f) => f.key === metier.famille)) return basculerFamille(familles, metier.famille, actif);
  if (!actif) return familles;
  return [...familles, { ...nouvelleFamille(familles.length + 1), key: metier.famille, label: metier.label }];
}

/**
 * Ce qui existe derrière une ligne ajoutée : son type d'équipement, son type de projet, et sa catégorie seulement
 * quand elle n'existe que pour lui (même nom, aucun autre type) : une catégorie partagée n'est jamais touchée.
 * @param {Metier} metier
 * @param {{ familles: Array<object>, categories: Array<object>, types: Array<object> }} r
 * @returns {{ typeId: string|null, categorieId: string|null, famille: string|null }}
 */
export function elementsDuMetier(metier, { familles, categories, types }) {
  const type = types.find((t) => t.code === metier.type?.code) || null;
  const cat = type ? categories.find((c) => c.id === type.category_id) : null;
  const propre = cat && slugFamille(cat.label) === slugFamille(metier.label)
    && !types.some((t) => t.category_id === cat.id && t.id !== type.id);
  return {
    typeId: type ? type.id : null,
    categorieId: propre ? cat.id : null,
    famille: familles.some((f) => f.key === metier.famille) ? metier.famille : null,
  };
}

/**
 * Nouveau nom d'un métier ajouté : refusé s'il est vide ou porté par une AUTRE ligne (corriger un accent ou une
 * majuscule de la même ligne passe). Les codes ne changent jamais, seul le libellé.
 * @param {Metier} metier
 * @param {string} libelle
 * @param {{ familles: Array<object>, categories: Array<object>, types: Array<object> }} r
 * @returns {{ label: string|null, erreur: string|null }}
 */
export function nomDuMetier(metier, libelle, r) {
  const label = String(libelle || '').trim().replace(/\s+/g, ' ');
  const slug = slugFamille(label);
  if (!slug) return { label: null, erreur: 'Donnez un nom au métier' };
  const autre = [...METIERS, ...metiersAjoutes(r)].find((m) => m.key !== metier.key && slugFamille(m.label) === slug);
  return autre ? { label: null, erreur: `« ${autre.label} » est déjà dans la liste` } : { label, erreur: null };
}
