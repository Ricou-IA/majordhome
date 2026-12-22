// src/lib/devisConfig.js
// Paramétrage des devis par org — module PUR. Valeurs org : core.organizations.settings.devis
// (Settings → Socle → Devis). ⚠ org_update_settings merge niveau 1 → toujours sauver l'objet `devis` COMPLET.
// Spec : docs/superpowers/specs/2026-10-06-parametrage-devis-modele-document-design.md.
//
// TYPES DE PROJET (Eric 2026-11-21) — la liste « Projet » du lead et « Famille » du devis est la même :
//   - types PROPOSÉS (`DEFAULT_FAMILLES`, le catalogue) : définis ici, l'entreprise les ACTIVE. Leur clé est fixe,
//     c'est sur elle que s'appuient les outils (métré de fumisterie, dimensionnement de climatisation) et la piste
//     d'audit ; ils ne se suppriment pas. N'importe quelle entreprise peut les activer : c'est l'OUTIL qui dépend
//     d'un module, pas le type (`outilDeFamille`) — sinon elle recréerait « Climatisation » à la main ;
//   - types LIBRES : ajoutés par l'entreprise, sans outil, pour le simple suivi.
// Une entreprise sans réglage part du catalogue avec le seul type « Autre » actif (plus les 13 types de Mayer).

import { estLigneAide } from './devisAides.js';

export const DEFAULT_CONDITIONS = `- Devis valable pour la durée indiquée ci-dessus.
- Acompte de 30% à la commande, solde à la réception des travaux.
- TVA applicable selon la nature des travaux (art. 278-0 bis du CGI).
- Garantie matériel selon les conditions du fabricant.`;

/** Catégories produit du picker (valeurs de PRODUCT_CATEGORIES de suppliers.service) ; null = tous les fournisseurs. */
export const CATEGORIES_PRODUIT = Object.freeze(['poele', 'climatisation', 'chauffage', 'fumisterie', 'batterie', 'photovoltaique', 'borne_recharge', 'piece_detachee']);

/**
 * Type d'un chapitre de devis (2026-10-25, décisions d'Eric) — ce que le « + » du chapitre propose :
 *   equipement  : articles « équipement principal » des catégories de la famille (la borne, le poêle) ;
 *   option      : articles « accessoire » des catégories de la famille (l'abri, le câble long) ;
 *   stock       : matériel stocké, articles Mayer « par type », toutes familles (câble, disjoncteur) ;
 *   main_oeuvre : articles internes de main d'œuvre (pose, mise en service) ;
 *   libre       : saisie libre + tout le catalogue ;
 *   fumisterie  : métré assisté + articles de la catégorie fumisterie.
 */
export const TYPES_CHAPITRE = Object.freeze(['equipement', 'option', 'stock', 'main_oeuvre', 'libre', 'fumisterie']);

/** Taux de TVA proposés (la famille porte le sien, le devis peut le changer). */
export const TAUX_TVA = Object.freeze([20, 10, 5.5, 0]);

/** TVA par défaut d'une famille sans réglage : 5,5 % rénovation énergétique (poêles, PAC), 10 % sinon (à vérifier par org). */
const TVA_DEFAUT_PAR_FAMILLE = Object.freeze({ poele_granules: 5.5, poele_bois: 5.5, chauffage_pac: 5.5 });
const TVA_DEFAUT = 10;

const CHAPITRES_EQUIPEMENT = Object.freeze([
  ['Équipement', 'equipement'], ['Options', 'option'], ['Sécurité et accessoires', 'stock'], ['Pose et mise en service', 'main_oeuvre'],
]);
const CHAPITRES_POELE = Object.freeze([
  ['Poêle', 'equipement'], ['Options', 'option'], ['Fumisterie', 'fumisterie'], ['Sécurité et accessoires', 'stock'], ['Pose et mise en service', 'main_oeuvre'],
]);

/** Famille par défaut figée : `chapitres` typés, `sections` = leurs titres (lecteurs historiques). */
function familleDefaut(key, label, categories, chapitres) {
  const ch = chapitres.map(([titre, type]) => Object.freeze({ titre, type }));
  return Object.freeze({
    key, label, actif: true, categories: Object.freeze([...categories]),
    tva: TVA_DEFAUT_PAR_FAMILLE[key] ?? TVA_DEFAUT,
    chapitres: Object.freeze(ch), sections: Object.freeze(ch.map((c) => c.titre)),
  });
}

/**
 * Familles d'installation par défaut. Titres de chapitre en casse normale (Eric 2026-11-24) ; les réglages
 * déjà enregistrés par une entreprise gardent leurs titres. `categories` = catégories produit des chapitres Équipement / Option (vide =
 * tout le catalogue) ; une famille peut en avoir plusieurs (2026-10-24 : un devis Photovoltaïque pioche aussi des
 * batteries). Chapitres d'Eric (2026-10-25) : Équipement / Option / Sécurité et accessoire / Pose et mise en service ;
 * les poêles gardent la fumisterie, le Photovoltaïque ses titres (dictés par Eric le 2026-10-24), typés.
 * Réglages antérieurs : `categorie` (texte) ⇒ `categories` ; `sections` (titres seuls) ⇒ `chapitres` déduits.
 */
export const DEFAULT_FAMILLES = Object.freeze([
  familleDefaut('poele_granules', 'Poêle à Granulé', ['poele'], CHAPITRES_POELE),
  familleDefaut('poele_bois', 'Poêle à Bois', ['poele'], CHAPITRES_POELE),
  familleDefaut('climatisation', 'Climatisation', ['climatisation'], CHAPITRES_EQUIPEMENT),
  familleDefaut('chauffage_pac', 'Chauffage/PAC', ['chauffage'], CHAPITRES_EQUIPEMENT),
  familleDefaut('batterie', 'Batterie', ['batterie', 'photovoltaique'], CHAPITRES_EQUIPEMENT),
  familleDefaut('photovoltaique', 'Photovoltaïque', ['photovoltaique', 'batterie'], [
    ['Panneaux', 'equipement'], ['Onduleur et monitoring', 'equipement'], ['Fixation', 'equipement'],
    ['Coffrets et câblage', 'stock'], ['Main d\'œuvre', 'main_oeuvre'],
  ]),
  familleDefaut('borne_recharge', 'Borne de recharge', ['borne_recharge'], CHAPITRES_EQUIPEMENT),
  familleDefaut('electricite', 'Electricité', [], [['Matériel', 'stock'], ['Pose et mise en service', 'main_oeuvre']]),
  familleDefaut('vmc', 'VMC', [], CHAPITRES_EQUIPEMENT),
  // Devis hors pose (Eric 2026-11-11 : le devis est transversal) — pièces en saisie libre + tout le catalogue
  familleDefaut('sav', 'Dépannage / SAV', [], [['Pièces', 'libre'], ['Main d\'œuvre', 'main_oeuvre'], ['Déplacement', 'main_oeuvre']]),
  familleDefaut('entretien', 'Entretien / ramonage', [], [['Prestations', 'libre'], ['Pièces', 'libre']]),
  familleDefaut('pieces', 'Pièces détachées', [], [['Pièces', 'libre']]),
  familleDefaut('autre', 'Autre', [], [['Prestations', 'libre'], ['Main d\'œuvre', 'main_oeuvre']]),
]);

const CLES_CATALOGUE = new Set(DEFAULT_FAMILLES.map((f) => f.key));
/** Type toujours actif pour une entreprise qui n'a rien réglé : il faut au moins un type pour créer un devis. */
const CLE_TYPE_DE_BASE = 'autre';

/**
 * Le type est-il un type PROPOSÉ (catalogue) ? Sinon c'est un type libre, ajouté par l'entreprise.
 * @param {string} key
 * @returns {boolean}
 */
export function estFamilleCatalogue(key) {
  return CLES_CATALOGUE.has(key);
}

/**
 * Outils attachés à un type proposé, et module qui ouvre chacun (`null` = inclus dans la base). Le type reste
 * activable sans le module : seul l'outil se ferme.
 */
const OUTILS_PAR_FAMILLE = Object.freeze({
  poele_granules: Object.freeze({ libelle: 'Métré de fumisterie assisté', module: 'fumisterie' }),
  poele_bois: Object.freeze({ libelle: 'Métré de fumisterie assisté', module: 'fumisterie' }),
  climatisation: Object.freeze({ libelle: 'Dimensionnement de la climatisation', module: 'climatisation' }),
});

/**
 * Outil d'un type de projet, ou null (type libre, ou type proposé sans outil).
 * @param {string} key
 * @returns {{ libelle: string, module: string|null }|null}
 */
export function outilDeFamille(key) {
  return OUTILS_PAR_FAMILLE[key] || null;
}

const sansAccent = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/gi, 'oe').toLowerCase();

/**
 * Type d'un chapitre d'après son titre (familles enregistrées avant les types, chapitre ajouté à la main dans un devis).
 * Ordre : main d'œuvre, stock (« sécurité et accessoires » est du stock), fumisterie, option, libre, équipement.
 * @param {string} titre
 * @returns {string}
 */
export function typeChapitreDeduit(titre) {
  const t = sansAccent(titre);
  if (/main\s*d\W?\s*oeuvre|\bpose\b|mise en service/.test(t)) return 'main_oeuvre';
  if (/securite|materiel|cablage|coffret|raccord/.test(t)) return 'stock';
  if (/fumisterie/.test(t)) return 'fumisterie';
  if (/option|accessoire/.test(t)) return 'option';
  if (/^\s*(autre|aides)\b|prestation/.test(t)) return 'libre';
  return 'equipement';
}

/** TVA d'une famille saisie : un taux de la liste (nombre ou chaîne), sinon le défaut de la famille. */
function normaliserTva(v, key) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  return TAUX_TVA.includes(n) ? n : (TVA_DEFAUT_PAR_FAMILLE[key] ?? TVA_DEFAUT);
}

/** Chapitres d'une famille saisie : `chapitres` typés (type inconnu ⇒ déduit), sinon `sections` (titres) déduits. */
function normaliserChapitres(f) {
  const brut = Array.isArray(f.chapitres)
    ? f.chapitres.map((c) => (estObjet(c) ? { titre: texte(c.titre, ''), type: c.type } : { titre: String(c ?? ''), type: null }))
    : (Array.isArray(f.sections) ? f.sections.map((s) => ({ titre: String(s ?? ''), type: null })) : []);
  return brut
    .map((c) => ({ titre: c.titre.trim(), type: c.type }))
    .filter((c) => c.titre)
    .map((c) => ({ titre: c.titre, type: TYPES_CHAPITRE.includes(c.type) ? c.type : typeChapitreDeduit(c.titre) }));
}

export const DEFAULTS_DEVIS = Object.freeze({
  familles: DEFAULT_FAMILLES,
  document: Object.freeze({
    titre: 'DEVIS',
    intro: '',
    acompte: '',
    conditions: DEFAULT_CONDITIONS,
    mention_speciale: '',
    validite_jours: 30,
    pied_de_page: '',        // vide = ligne légale construite depuis l'entreprise (buildLegalFooter)
    signature: 'Bon pour accord',
  }),
  paiement: Object.freeze({
    afficher: false,         // IBAN / BIC viennent de settings.invoicing (Facturation)
    etablissement: '',
    texte: 'Merci d’indiquer le numéro du devis dans le libellé de votre virement.',
  }),
  affichage: Object.freeze({
    logo: true,
    references: true,
    prix_unitaires: true,
    tva_par_ligne: true,
    detail_lignes: true,     // false = seulement le sous-total de chaque chapitre
  }),
});

const estObjet = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const texte = (v, d) => (typeof v === 'string' ? v : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

/** Délégataires CEE de l'entreprise : une entrée sans nom est écartée (elle ne pourrait pas se choisir dans le devis). */
function normaliserDelegataires(cee) {
  const liste = estObjet(cee) && Array.isArray(cee.delegataires) ? cee.delegataires : [];
  return liste.filter((d) => estObjet(d) && texte(d.nom, '').trim()).map((d) => ({ nom: d.nom.trim(), texte: texte(d.texte, '') }));
}

/** Slug d'une clé de famille : minuscules, sans accents, `_` entre les mots. */
export function slugFamille(label) {
  return String(label || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function normaliserFamille(f, i) {
  if (!estObjet(f)) return null;
  const label = texte(f.label, '').trim();
  const key = texte(f.key, '').trim() || slugFamille(label) || `famille_${i + 1}`;
  if (!label) return null;
  const chapitres = normaliserChapitres(f);
  return {
    key, label, actif: bool(f.actif, true), categories: normaliserCategories(f), tva: normaliserTva(f.tva, key),
    chapitres, sections: chapitres.map((c) => c.titre), catalogue: CLES_CATALOGUE.has(key),
  };
}

/** `categories` d'une famille saisie : tableau filtré sur les catégories connues ; `categorie` (texte, legacy) accepté. */
function normaliserCategories(f) {
  const brutes = Array.isArray(f.categories) ? f.categories : (f.categorie != null ? [f.categorie] : []);
  const vues = new Set();
  return brutes.filter((c) => CATEGORIES_PRODUIT.includes(c) && !vues.has(c) && vues.add(c));
}

/**
 * Config Devis effective d'une org : défauts + surcharge `settings.devis`. Une liste de familles vide ou
 * malformée retombe sur les défauts ; les objets de niveau 2 sont fusionnés clé par clé.
 * @param {{ devis?: object } | null | undefined} settings
 * @returns {{ familles: Array<{ key: string, label: string, actif: boolean, categories: string[], sections: string[] }>,
 *   document: typeof DEFAULTS_DEVIS.document, paiement: typeof DEFAULTS_DEVIS.paiement, affichage: typeof DEFAULTS_DEVIS.affichage,
 *   cee: { delegataires: Array<{ nom: string, texte: string }> } }}
 */
export function buildDevisConfig(settings) {
  const s = estObjet(settings?.devis) ? settings.devis : {};
  const famillesBrutes = Array.isArray(s.familles) ? s.familles.map(normaliserFamille).filter(Boolean) : [];
  const vues = new Set();
  const familles = famillesBrutes.filter((f) => { if (vues.has(f.key)) return false; vues.add(f.key); return true; });
  const d = estObjet(s.document) ? s.document : {};
  const p = estObjet(s.paiement) ? s.paiement : {};
  const a = estObjet(s.affichage) ? s.affichage : {};
  const D = DEFAULTS_DEVIS;
  const validite = Number(d.validite_jours);
  return {
    // Types enregistrés par l'entreprise, puis les types proposés qu'elle n'a pas encore : inactifs, prêts à être
    // activés (un type ajouté au catalogue arrive ainsi chez tout le monde sans rien écraser). Sans aucun réglage :
    // le catalogue, « Autre » seul actif.
    familles: [
      ...familles,
      ...DEFAULT_FAMILLES.filter((f) => !vues.has(f.key)).map((f) => ({
        ...f, actif: familles.length === 0 && f.key === CLE_TYPE_DE_BASE, catalogue: true,
        categories: [...f.categories], chapitres: f.chapitres.map((c) => ({ ...c })), sections: [...f.sections],
      })),
    ],
    document: {
      titre: texte(d.titre, D.document.titre).trim() || D.document.titre,
      intro: texte(d.intro, D.document.intro),
      acompte: texte(d.acompte, D.document.acompte),
      conditions: texte(d.conditions, D.document.conditions),
      mention_speciale: texte(d.mention_speciale, D.document.mention_speciale),
      validite_jours: Number.isInteger(validite) && validite >= 1 && validite <= 365 ? validite : D.document.validite_jours,
      pied_de_page: texte(d.pied_de_page, D.document.pied_de_page),
      signature: texte(d.signature, D.document.signature),
    },
    paiement: { afficher: bool(p.afficher, D.paiement.afficher), etablissement: texte(p.etablissement, D.paiement.etablissement), texte: texte(p.texte, D.paiement.texte) },
    affichage: {
      logo: bool(a.logo, D.affichage.logo), references: bool(a.references, D.affichage.references),
      prix_unitaires: bool(a.prix_unitaires, D.affichage.prix_unitaires), tva_par_ligne: bool(a.tva_par_ligne, D.affichage.tva_par_ligne),
      detail_lignes: bool(a.detail_lignes, D.affichage.detail_lignes),
    },
    // brochure de l'entreprise jointe à la fin de chaque devis (Réglages → Devis) : { storage_path, file_name } ou null
    brochure: estObjet(s.brochure) && typeof s.brochure.storage_path === 'string' && s.brochure.storage_path
      ? { storage_path: s.brochure.storage_path, file_name: texte(s.brochure.file_name, 'Brochure.pdf') } : null,
    // texte imprimé sous la prime CEE, par délégataire (src/lib/devisAides.js) : fourni par l'entreprise, jamais par le code
    cee: { delegataires: normaliserDelegataires(s.cee) },
  };
}

/** Familles proposées dans la modale « Nouveau devis » (actives, dans l'ordre). */
export function famillesActives(config) {
  return (config?.familles || []).filter((f) => f.actif);
}

/**
 * Famille par key OU par label (les devis et devis types existants portent le label).
 * @returns {object|null}
 */
export function familleDe(config, keyOuLabel) {
  if (!keyOuLabel) return null;
  const v = String(keyOuLabel);
  return (config?.familles || []).find((f) => f.key === v || f.label === v) || null;
}

/** Titres de chapitre par défaut d'une famille (vide si famille inconnue). */
export function sectionsParDefaut(config, keyOuLabel) {
  return familleDe(config, keyOuLabel)?.sections?.slice() || [];
}

/**
 * Type d'un chapitre d'un devis : celui du chapitre de même titre dans la famille (casse et espaces ignorés), sinon
 * déduit du titre (chapitre ajouté ou renommé dans le devis).
 * @returns {string}
 */
export function typeChapitre(config, keyOuLabel, titre) {
  const t = String(titre || '').trim().toLowerCase();
  const c = (familleDe(config, keyOuLabel)?.chapitres || []).find((x) => x.titre.trim().toLowerCase() === t);
  return c?.type || typeChapitreDeduit(titre);
}

/** TVA par défaut d'une famille (celle du réglage, sinon 10 %). Le devis peut la changer. */
export function tvaFamille(config, keyOuLabel) {
  return familleDe(config, keyOuLabel)?.tva ?? TVA_DEFAUT;
}

// REPLI seulement (leads sans « Projet ») : libellé de l'équipement concerné (référentiel d'entretien) → clé de
// famille de devis. Le référentiel décrit l'entretien et le parc, pas le commercial (la borne est dans « energie ») :
// le lien commercial est `leads.project_family_key` (cf. familleDuLead), jamais une catégorie d'équipement.
const FAMILLE_PAR_EQUIPEMENT = Object.freeze([
  [/chaudi|pac air.?eau|pompe a chaleur|\bpac\b(?!.*air.?air)/, 'chauffage_pac'],
  [/pac air.?air|gainable|climati|split/, 'climatisation'],
  [/poele.*(bois|insert)|insert/, 'poele_bois'],
  [/poele|granul/, 'poele_granules'],
  [/borne/, 'borne_recharge'],
  [/photovolta|panneau solaire|panneau pv/, 'photovoltaique'],
  [/batterie/, 'batterie'],
  [/\bvmc\b|ventilation/, 'vmc'],
  [/electri/, 'electricite'],
]);

/**
 * Famille de devis présélectionnée depuis l'équipement concerné du lead : LIBELLÉ d'une famille ACTIVE de l'org, ou
 * null (pas d'équivalent, famille désactivée : on ne devine pas).
 * @param {object} config buildDevisConfig(settings)
 * @param {string | null | undefined} libelleEquipement equipment_type_label du lead
 * @returns {string | null}
 */
export function familleDepuisEquipement(config, libelleEquipement) {
  const l = String(libelleEquipement || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!l.trim()) return null;
  const regle = FAMILLE_PAR_EQUIPEMENT.find(([re]) => re.test(l));
  if (!regle) return null;
  const famille = famillesActives(config).find((f) => f.key === regle[1]);
  return famille ? famille.label : null;
}

/**
 * Famille de devis présélectionnée pour un lead : son « Projet » commercial (`project_family_key`, clé d'une famille
 * ACTIVE), sinon le repli sur le libellé de l'équipement concerné. Projet inconnu ou désactivé ⇒ repli, sans erreur.
 * @param {object} config buildDevisConfig(settings)
 * @param {{ project_family_key?: string | null, equipment_type_label?: string | null } | null | undefined} lead
 * @returns {string | null} LIBELLÉ de la famille, ou null
 */
export function familleDuLead(config, lead) {
  const cle = lead?.project_family_key;
  const projet = cle ? famillesActives(config).find((f) => f.key === cle) : null;
  return projet ? projet.label : familleDepuisEquipement(config, lead?.equipment_type_label);
}

/**
 * Taux de TVA d'une ligne à l'écriture : tout taux lisible et positif est gardé, **0 % compris** (autoliquidation) ;
 * illisible ⇒ 20 %. Remplace `parseFloat(x) || 20`, qui changeait un 0 % en 20 % sans rien dire.
 * @param {unknown} v
 * @returns {number}
 */
export function tauxTvaLigne(v) {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : 20;
}

/**
 * Taux le plus fréquent parmi les lignes chiffrées (titres de chapitre et prime CEE exclus), sinon null.
 * @param {Array<{ line_type?: string, tva_rate?: unknown }>} lines
 * @returns {number | null}
 */
export function tvaDesLignes(lines) {
  const compte = new Map();
  for (const l of lines || []) {
    if (l.line_type === 'section_title' || estLigneAide(l)) continue;
    const t = Number(l.tva_rate);
    if (TAUX_TVA.includes(t)) compte.set(t, (compte.get(t) || 0) + 1);
  }
  let meilleur = null;
  for (const [t, n] of compte) if (meilleur == null || n > compte.get(meilleur)) meilleur = t;
  return meilleur;
}

/**
 * TVA affichée par le devis, dérivée à chaque rendu : le taux majoritaire des lignes chiffrées (devis repris, devis
 * type chargé — choisir une TVA réécrit toutes les lignes, donc elles font foi), sinon le choix fait sur un devis encore
 * vide, sinon celui de la famille. Jamais figée au montage.
 * @param {{ forcee?: number | null, lines: any[], config: any, famille: string }} p
 * @returns {number}
 */
export function tvaDuDevis({ forcee = null, lines, config, famille }) {
  return tvaDesLignes(lines) ?? forcee ?? tvaFamille(config, famille);
}

/**
 * Famille ajoutée dans les Réglages : chapitres TYPÉS et TVA posés d'emblée (une famille sans `chapitres`
 * était sérialisée sans chapitre et refusée à l'enregistrement).
 * @param {number} n rang affiché dans le libellé
 * @returns {{ key: string, label: string, actif: boolean, categories: string[], tva: number, chapitres: Array<{ titre: string, type: string }>, sections: string[] }}
 */
export function nouvelleFamille(n) {
  const chapitres = [{ titre: 'PRESTATIONS', type: 'libre' }, { titre: 'MAIN D\'ŒUVRE', type: 'main_oeuvre' }];
  return {
    key: `famille_${Date.now().toString(36)}`, label: `Nouveau type ${n}`, actif: true, categories: [], tva: TVA_DEFAUT,
    chapitres, sections: chapitres.map((c) => c.titre), catalogue: false,
  };
}

const normaliserCategorie = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Catégories produit du picker pour une section : le nom de la section s'il est une catégorie (« POÊLE »,
 * « FUMISTERIE »), sinon celles de la famille (« PANNEAUX » d'un devis Photovoltaïque ⇒ photovoltaique +
 * batterie), sinon vide (tous les fournisseurs). Avant ce helper, « ÉQUIPEMENT » cherchait un fournisseur de
 * catégorie « equipement » : picker vide en silence.
 * @returns {string[]}
 */
export function categoriesPourSection(config, sectionName, keyOuLabel) {
  const n = normaliserCategorie(sectionName);
  if (CATEGORIES_PRODUIT.includes(n)) return [n];
  return familleDe(config, keyOuLabel)?.categories?.slice() || [];
}

/**
 * Contrôle d'un paramétrage saisi (avant sauvegarde). Erreurs nommées, jamais un défaut silencieux.
 * @returns {{ ok: boolean, erreurs: string[] }}
 */
export function validerDevisConfig(config) {
  const erreurs = [];
  const familles = Array.isArray(config?.familles) ? config.familles : [];
  if (!familles.some((f) => f?.actif)) erreurs.push('au moins un type de projet actif');
  const keys = new Set();
  const proposes = new Map(DEFAULT_FAMILLES.map((f) => [sansAccent(f.label).trim(), f]));
  familles.forEach((f, i) => {
    const nom = f?.label?.trim() || `famille ${i + 1}`;
    // Un type libre ne double pas un type proposé : il faut activer celui-ci (il porte l'outil et l'historique).
    const jumeau = f?.key && !CLES_CATALOGUE.has(f.key) ? proposes.get(sansAccent(f?.label).trim()) : null;
    if (jumeau) erreurs.push(`« ${jumeau.label} » existe déjà dans les types proposés : activez-le plutôt que de le recréer`);
    if (!f?.label?.trim()) erreurs.push(`famille ${i + 1} : libellé manquant`);
    if (!f?.key) erreurs.push(`${nom} : clé manquante`);
    if (f?.key && keys.has(f.key)) erreurs.push(`${nom} : clé en double`);
    if (f?.key) keys.add(f.key);
    const chapitres = Array.isArray(f?.chapitres) ? f.chapitres : (Array.isArray(f?.sections) ? f.sections.map((s) => ({ titre: s, type: typeChapitreDeduit(s) })) : []);
    if (chapitres.filter((c) => String(c?.titre ?? '').trim()).length === 0) erreurs.push(`${nom} : au moins un chapitre`);
    if (chapitres.some((c) => String(c?.titre ?? '').trim() && !TYPES_CHAPITRE.includes(c?.type))) erreurs.push(`${nom} : type de chapitre inconnu`);
    if (f?.tva !== undefined && !TAUX_TVA.includes(Number(f.tva))) erreurs.push(`${nom} : TVA hors des taux proposés (20, 10, 5,5 ou 0 %)`);
    const cats = Array.isArray(f?.categories) ? f.categories : (f?.categorie != null ? [f.categorie] : []);
    if (cats.some((c) => !CATEGORIES_PRODUIT.includes(c))) erreurs.push(`${nom} : catégorie produit inconnue`);
  });
  const noms = new Set();
  (config?.cee?.delegataires || []).forEach((d, i) => {
    const nom = sansAccent(d?.nom).trim();
    if (!nom) erreurs.push(`délégataire ${i + 1} : nom manquant`);
    else if (noms.has(nom)) erreurs.push(`délégataire « ${d.nom.trim()} » en double`);
    noms.add(nom);
  });
  const v = Number(config?.document?.validite_jours);
  if (!Number.isInteger(v) || v < 1 || v > 365) erreurs.push('validité entre 1 et 365 jours');
  if (!String(config?.document?.titre || '').trim()) erreurs.push('titre du document manquant');
  return { ok: erreurs.length === 0, erreurs };
}
