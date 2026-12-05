// src/lib/documents/bibliotheque.js — tableau croisé de la bibliothèque des documents (module PUR).
// Spec : docs/superpowers/specs/2026-12-01-depot-par-profil-type-ia-bibliotheque-design.md § 5.3.
// Entrée : l'objet rendu par la RPC `bibliotheque_lire` — { documents, liens, modeles }. Sortie : marques en lignes
// (dépliables en modèles), types en colonnes, nombres de documents DISTINCTS dans les cases : un document qui sert
// trois modèles compte une fois dans sa marque et dans le total. L'écran ne calcule rien.

/** Libellés des types (colonnes du tableau, dans cet ordre ; « À classer » n'est affichée que s'il y en a). */
export const LIBELLES_TYPE = Object.freeze({
  notice: 'Notice', fiche_technique: 'Fiche technique', procedure: 'Procédure', vue_eclatee: 'Vue éclatée', bulletin: 'Bulletin', autre: 'Autre',
  a_classer: 'À classer',
});
/** Libellés des états d'un document (« Non indexé » = propre à l'entreprise, hors recherche partagée). */
export const LIBELLES_ETAT = Object.freeze({
  pret: 'Prêt', en_attente: 'En attente', en_cours: 'En cours', echec: 'En échec', non_indexe: 'Non indexé',
});
/** Libellés des origines (« editeur » = déposé par l'éditeur de la plateforme pour toutes les entreprises). */
export const LIBELLES_ORIGINE = Object.freeze({ releve: 'Fabricant', depot: 'Déposé', web: 'Trouvé sur le web', editeur: 'Éditeur' });

/** Filtres par défaut : rien n'est filtré. `partage` ∈ tous | partage | entreprise. */
export const FILTRES_VIDES = Object.freeze({ marque: '', type: '', etat: '', origine: '', partage: 'tous', q: '' });

const TYPES_FIXES = ['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin', 'autre'];
const PARTAGES = ['tous', 'partage', 'entreprise'];
const LIGNE_MARQUE = '@marque';
const LIGNE_AUTRES = '@autres';
const SANS_MARQUE = 'Sans marque';

const texte = (v) => (typeof v === 'string' ? v.trim() : '');
/** Clé de comparaison d'une marque ou d'un nom : sans accent, en minuscules, blancs réduits. */
const cle = (v) => texte(v).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
const typeDe = (doc) => (Object.hasOwn(LIBELLES_TYPE, doc.type) ? doc.type : 'autre');
const parNom = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });

/**
 * Filtres lus dans l'URL ; une valeur inconnue retombe sur le défaut.
 * @param {URLSearchParams|null|undefined} params
 * @returns {{ marque: string, type: string, etat: string, origine: string, partage: string, q: string }}
 */
export function filtresDepuisUrl(params) {
  const lire = (nom) => (params && typeof params.get === 'function' ? texte(params.get(nom)) : '');
  const parmi = (valeur, connus) => (Object.hasOwn(connus, valeur) ? valeur : '');
  const partage = lire('partage');
  return {
    marque: cle(lire('marque')),
    type: parmi(lire('type'), LIBELLES_TYPE),
    etat: parmi(lire('etat'), LIBELLES_ETAT),
    origine: parmi(lire('origine'), LIBELLES_ORIGINE),
    partage: PARTAGES.includes(partage) ? partage : 'tous',
    q: lire('q'),
  };
}

/**
 * Filtres écrits dans l'URL (sans « ? ») ; une valeur par défaut n'écrit rien.
 * @param {{ marque?: string, type?: string, etat?: string, origine?: string, partage?: string, q?: string }|null|undefined} filtres
 * @returns {string}
 */
export function urlDepuisFiltres(filtres) {
  const f = { ...FILTRES_VIDES, ...(filtres || {}) };
  const params = new URLSearchParams();
  for (const nom of ['marque', 'type', 'etat', 'origine', 'partage', 'q']) {
    const valeur = texte(f[nom]);
    if (valeur && valeur !== FILTRES_VIDES[nom]) params.set(nom, valeur);
  }
  return params.toString();
}

/**
 * Un filtre au moins est-il posé ? (Pour distinguer « aucun document » de « aucun document ne correspond ».)
 * @param {object|null|undefined} filtres
 * @returns {boolean}
 */
export function filtresActifs(filtres) {
  return urlDepuisFiltres(filtres) !== '';
}

/** Lecture tolérante des données : rien n'est supposé présent, un identifiant en double ne compte qu'une fois. */
function lireDonnees(donnees) {
  const documents = new Map();
  for (const d of Array.isArray(donnees?.documents) ? donnees.documents : []) {
    if (d && typeof d === 'object' && d.id != null && !documents.has(String(d.id))) documents.set(String(d.id), d);
  }
  const modeles = new Map();
  for (const m of Array.isArray(donnees?.modeles) ? donnees.modeles : []) {
    if (m && typeof m === 'object' && m.id != null && !modeles.has(String(m.id))) modeles.set(String(m.id), m);
  }
  const liens = new Map(); // document → ses liens
  for (const l of Array.isArray(donnees?.liens) ? donnees.liens : []) {
    if (!l || typeof l !== 'object' || l.document_id == null) continue;
    const id = String(l.document_id);
    if (!liens.has(id)) liens.set(id, []);
    liens.get(id).push(l);
  }
  return { documents, modeles, liens };
}

const passeFiltresDocument = (doc, f) => (!f.type || typeDe(doc) === f.type)
  && (!f.etat || doc.etat === f.etat)
  && (!f.origine || doc.origine === f.origine)
  && (f.partage === 'tous' || (f.partage === 'partage') === (doc.partage === true));

/**
 * Range chaque document retenu dans ses lignes : Map cléDeMarque → { marque, lignes: Map cléDeLigne → { nom, genre,
 * installe, docs: Set<id> } }. Une ligne est celle d'un modèle du référentiel (sous la marque DU MODÈLE), « Toute la
 * marque » (document de portée marque) ou « Autres modèles » (aucun modèle connu), sous la marque du document.
 */
function ranger(donnees, filtres) {
  const f = { ...FILTRES_VIDES, ...(filtres || {}) };
  const { documents, modeles, liens } = lireDonnees(donnees);
  const marques = new Map();
  const ligneDe = (marqueBrute, cleLigne, creer) => {
    const k = cle(marqueBrute);
    if (!marques.has(k)) marques.set(k, { marque: k ? texte(marqueBrute).toUpperCase() : SANS_MARQUE, lignes: new Map() });
    const lignes = marques.get(k).lignes;
    if (!lignes.has(cleLigne)) lignes.set(cleLigne, { ...creer(), docs: new Set() });
    return lignes.get(cleLigne);
  };
  const ligneModele = (m) => ligneDe(m.marque, String(m.id), () => ({ nom: texte(m.nom) || 'Modèle sans nom', genre: 'modele', installe: m.installe === true }));

  for (const [id, doc] of documents) {
    if (!passeFiltresDocument(doc, f)) continue;
    const sesLiens = liens.get(id) || [];
    const connus = sesLiens.map((l) => (l.portee !== 'marque' && l.modele_id != null ? modeles.get(String(l.modele_id)) : null)).filter(Boolean);
    // marque du document ; à défaut, celle de son premier modèle connu
    const marqueDoc = texte(doc.marque) || texte(connus[0]?.marque);
    let place = false;
    for (const l of sesLiens) {
      if (l.portee === 'marque') {
        ligneDe(marqueDoc, LIGNE_MARQUE, () => ({ nom: 'Toute la marque', genre: 'marque', installe: false })).docs.add(id);
        place = true;
      } else {
        const m = l.modele_id != null ? modeles.get(String(l.modele_id)) : null;
        if (m) { ligneModele(m).docs.add(id); place = true; }
      }
    }
    // aucun lien, ou seulement vers des modèles inconnus de l'entreprise : « Autres modèles »
    if (!place || sesLiens.some((l) => l.portee !== 'marque' && !(l.modele_id != null && modeles.has(String(l.modele_id))))) {
      ligneDe(marqueDoc, LIGNE_AUTRES, () => ({ nom: 'Autres modèles', genre: 'autres', installe: false })).docs.add(id);
    }
  }

  // Un modèle installé chez un client a sa ligne même sans document (c'est le manque à voir), sauf quand un filtre
  // de DOCUMENT est posé : la ligne à zéro ne dirait plus « aucun document » mais « aucun document de ce filtre ».
  const filtreDeDocument = !!(f.type || f.etat || f.origine) || f.partage !== 'tous';
  if (!filtreDeDocument) for (const m of modeles.values()) if (m.installe === true) ligneModele(m);

  const q = cle(f.q);
  for (const [k, marque] of [...marques]) {
    if (f.marque && k !== f.marque) { marques.delete(k); continue; }
    if (q) for (const [cleLigne, l] of [...marque.lignes]) if (l.genre !== 'modele' || !cle(l.nom).includes(q)) marque.lignes.delete(cleLigne);
    if (marque.lignes.size === 0) marques.delete(k);
  }
  return { marques, documents };
}

const compterParType = (ids, documents) => {
  const parType = {};
  for (const id of ids) { const t = typeDe(documents.get(id)); parType[t] = (parType[t] || 0) + 1; }
  return parType;
};
const ORDRE_GENRE = { marque: 0, modele: 1, autres: 2 };

/**
 * Tableau croisé : colonnes (types), total et totaux par type de documents DISTINCTS, et une entrée par marque avec
 * ses lignes. Marques triées par nom (« Sans marque » en dernier) ; lignes : « Toute la marque », les modèles par
 * nom, « Autres modèles ». Données absentes ou abîmées : un tableau vide, jamais une erreur.
 * @param {{ documents?: object[], liens?: object[], modeles?: object[] }|null|undefined} donnees
 * @param {object|null|undefined} filtres
 * @returns {{ colonnes: string[], total: number, parType: Record<string, number>, marques: Array<{ cle: string, marque: string, total: number, parType: Record<string, number>, lignes: Array<{ cle: string, nom: string, genre: 'modele'|'marque'|'autres', installe: boolean, total: number, parType: Record<string, number> }> }> }}
 */
export function construireTableau(donnees, filtres) {
  const { marques, documents } = ranger(donnees, filtres);
  const tous = new Set();
  const lignesMarques = [...marques].map(([k, marque]) => {
    const deLaMarque = new Set();
    const lignes = [...marque.lignes].map(([cleLigne, l]) => {
      for (const id of l.docs) { deLaMarque.add(id); tous.add(id); }
      return { cle: cleLigne, nom: l.nom, genre: l.genre, installe: l.installe, total: l.docs.size, parType: compterParType(l.docs, documents) };
    }).sort((a, b) => ORDRE_GENRE[a.genre] - ORDRE_GENRE[b.genre] || parNom(a.nom, b.nom) || parNom(a.cle, b.cle));
    return { cle: k, marque: marque.marque, total: deLaMarque.size, parType: compterParType(deLaMarque, documents), lignes };
  }).sort((a, b) => (a.cle === '') - (b.cle === '') || parNom(a.marque, b.marque));
  const parType = compterParType(tous, documents);
  return { colonnes: parType.a_classer ? [...TYPES_FIXES, 'a_classer'] : [...TYPES_FIXES], total: tous.size, parType, marques: lignesMarques };
}

/**
 * Documents d'une case du tableau, sans doublon, triés par titre. `ligne` absente = toute la marque ; `type` absent
 * = tous les types (colonne « Total »).
 * @param {object|null|undefined} donnees
 * @param {object|null|undefined} filtres
 * @param {{ marque: string, ligne?: string, type?: string }} cellule `marque` = clé de la marque, `ligne` = clé de la ligne
 * @returns {object[]}
 */
export function documentsDeCase(donnees, filtres, cellule) {
  const { marques, documents } = ranger(donnees, filtres);
  const marque = marques.get(cellule?.marque ?? '');
  if (!marque) return [];
  const ids = new Set();
  for (const [cleLigne, l] of marque.lignes) if (!cellule.ligne || cleLigne === cellule.ligne) for (const id of l.docs) ids.add(id);
  return [...ids].map((id) => documents.get(id))
    .filter((d) => !cellule.type || typeDe(d) === cellule.type)
    .sort((a, b) => parNom(texte(a.titre), texte(b.titre)) || parNom(String(a.id), String(b.id)));
}

/**
 * Identifiant d'une case du tableau (attribut `data-case` de son bouton, pour lui rendre le focus à la fermeture du
 * panneau) : marque, ligne et type, vides pour « toute la marque » et la colonne « Total ».
 * @param {{ marque?: string, ligne?: string, type?: string }|null|undefined} cellule
 * @returns {string}
 */
export function idDeCase(cellule) {
  return [cellule?.marque ?? '', cellule?.ligne ?? '', cellule?.type ?? ''].join('|');
}

/**
 * Où ouvrir un document : le fichier de l'entreprise s'il existe, sinon la copie de l'espace commun (posée quand le
 * document est prêt), sinon rien — un document partagé pas encore préparé, apporté par une autre entreprise.
 * @param {{ fichier?: string|null, copie?: string|null }|null|undefined} doc
 * @returns {{ bucket: 'product-documents'|'documents-communs', chemin: string } | null}
 */
export function sourceOuverture(doc) {
  if (texte(doc?.fichier)) return { bucket: 'product-documents', chemin: doc.fichier };
  if (texte(doc?.copie)) return { bucket: 'documents-communs', chemin: doc.copie };
  return null;
}

/**
 * Valeurs proposées par les filtres : ce que les données contiennent, dans l'ordre des libellés.
 * @param {object|null|undefined} donnees
 * @returns {{ marques: Array<{ value: string, label: string }>, types: string[], etats: string[], origines: string[] }}
 */
export function optionsDeFiltre(donnees) {
  const { documents, modeles } = lireDonnees(donnees);
  const marques = new Map();
  for (const x of [...documents.values(), ...modeles.values()]) {
    const k = cle(x.marque);
    if (k && !marques.has(k)) marques.set(k, texte(x.marque).toUpperCase());
  }
  const presents = (champ, connus, lire = (d) => d[champ]) => {
    const vus = new Set([...documents.values()].map(lire));
    return Object.keys(connus).filter((k) => vus.has(k));
  };
  return {
    marques: [...marques].map(([value, label]) => ({ value, label })).sort((a, b) => parNom(a.label, b.label)),
    types: presents('type', LIBELLES_TYPE, typeDe),
    etats: presents('etat', LIBELLES_ETAT),
    origines: presents('origine', LIBELLES_ORIGINE),
  };
}

/**
 * Nombre de documents de la bibliothèque, sans filtre : total et partagés (ligne de chiffre de l'en-tête).
 * @param {object|null|undefined} donnees
 * @returns {{ total: number, partages: number }}
 */
export function compterDocuments(donnees) {
  const { documents } = lireDonnees(donnees);
  let partages = 0;
  for (const d of documents.values()) if (d.partage === true) partages += 1;
  return { total: documents.size, partages };
}

/**
 * Pliage des marques du tableau croisé. Deux souvenirs séparés : les marques dépliées à la main (mode normal, tout replié
 * par défaut) et les marques repliées à la main (mode « tout ouvert » : une seule marque ou une recherche de modèle).
 * Dans les deux modes, un clic bascule la marque (R701 : avant, une marque dépliée d'office ne se repliait pas).
 * @typedef {{ ouvertes: ReadonlySet<string>, fermees: ReadonlySet<string> }} Pliage
 */
/** @type {Pliage} */
export const PLIAGE_VIDE = Object.freeze({ ouvertes: new Set(), fermees: new Set() });

/**
 * @param {Pliage} pliage
 * @param {string} cle - clé de la marque
 * @param {boolean} toutOuvert - marques dépliées d'office
 * @returns {boolean}
 */
export function marqueOuverte(pliage, cle, toutOuvert) {
  return toutOuvert ? !pliage.fermees.has(cle) : pliage.ouvertes.has(cle);
}

/**
 * @param {Pliage} pliage
 * @param {string} cle
 * @param {boolean} toutOuvert
 * @returns {Pliage} un nouveau pliage (l'ancien n'est jamais modifié)
 */
export function basculerMarque(pliage, cle, toutOuvert) {
  const champ = toutOuvert ? 'fermees' : 'ouvertes';
  const suivant = new Set(pliage[champ]);
  if (suivant.has(cle)) suivant.delete(cle); else suivant.add(cle);
  return { ...pliage, [champ]: suivant };
}
