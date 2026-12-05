// scripts/documents/reference-lot.js — amorçage de la référence commune : validation et construction d'un lot pour
// `public.ref_reference_charger` (migration 20261207_1), envoyé par l'action `reference-charger` de `baikal-admin`.
// Module PUR (aucun accès réseau ni fichier), testé par scripts/documents/reference-lot.test.mjs.
// Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.1 et § 5.7.

import { cleAlarme, cleNom } from '../../src/lib/documents/identification.js';

/** Clés du lot lues par le chargeur, dans l'ordre d'envoi. */
export const CLES_LOT = Object.freeze(['marques', 'modeles', 'electroniques', 'composants', 'liens_electroniques', 'liens_composants', 'alarmes', 'alias']);

/** Éléments au plus par appel de `reference-charger` (même borne que `MAX_ELEMENTS_LOT` de baikal-admin). */
export const MAX_ELEMENTS = 2000;

/** Source d'un alias qui ne vient pas du Drive mais des noms saisis au parc de Mayer (mesuré en production). */
export const SOURCE_PARC = 'parc Mayer 2026-12-05';

const FORMAT_CLE = /^[a-z0-9_]+$/;
const NATURES_ALIAS = Object.freeze(['marque', 'modele', 'electronique', 'composant', 'alarme']);
const NATURES_COMPOSANT = Object.freeze(['radiocommande', 'motoreducteur', 'module_wifi', 'allumeur', 'autre']);

/** Champs d'un élément que le chargeur lit, par clé du lot (le reste sert à la relecture et n'est pas envoyé). */
const CHAMPS = Object.freeze({
  marques: ['cle', 'libelle', 'metiers'],
  modeles: ['cle', 'marque', 'libelle', 'metier', 'famille', 'est_famille', 'actif', 'annees', 'releve_cle', 'photo_path'],
  electroniques: ['cle', 'libelle', 'fabricant'],
  composants: ['cle', 'nature', 'libelle', 'fabricant'],
  liens_electroniques: ['modele', 'electronique', 'serie_min', 'serie_max', 'annee_min', 'annee_max', 'source'],
  liens_composants: ['modele', 'composant', 'serie_min', 'serie_max', 'annee_min', 'annee_max', 'source'],
  alarmes: ['cle', 'electronique', 'code', 'libelle', 'actif'],
  alias: ['nature', 'cible', 'texte'],
});

const texte = (v) => (typeof v === 'string' ? v.trim() : '');
const liste = (v) => (Array.isArray(v) ? v : []);

/**
 * Erreurs d'un lot avant envoi : clé hors format, élément en double, modèle sans marque connue ou mal préfixé, famille
 * absente, lien ou alias vers une cible absente du lot ET de la référence, alias en double sur deux cibles de même nature
 * (pour une alarme : sous la même carte), alarme sous une carte absente, au code illisible (`cleAlarme` vide : ni code
 * ni message) ou en double sous sa carte (même `cleAlarme`).
 * @param {Record<string, any[]>} lot
 * @param {{ marques?: string[], modeles?: string[], electroniques?: string[], composants?: string[], alarmes?: string[] }} [connues] clés déjà en référence
 * @returns {string[]}
 */
export function verifierLot(lot, connues = {}) {
  const erreurs = [];
  const l = lot && typeof lot === 'object' ? lot : {};
  const cles = {};
  for (const t of ['marques', 'modeles', 'electroniques', 'composants', 'alarmes']) {
    cles[t] = new Set(liste(connues[t]));
    const vues = new Set();
    for (const x of liste(l[t])) {
      const cle = x?.cle;
      if (typeof cle !== 'string' || !FORMAT_CLE.test(cle)) { erreurs.push(`${t} : clé hors format « ${cle} »`); continue; }
      if (vues.has(cle)) erreurs.push(`${t} : clé en double « ${cle} »`);
      vues.add(cle);
      cles[t].add(cle);
      if (!texte(x.libelle)) erreurs.push(`${t} : ${cle} sans libellé`);
    }
  }

  const famillesDuLot = new Map(liste(l.modeles).filter((m) => typeof m?.cle === 'string').map((m) => [m.cle, m.est_famille === true]));
  for (const m of liste(l.modeles)) {
    if (typeof m?.cle !== 'string' || !FORMAT_CLE.test(m.cle)) continue;
    if (!cles.marques.has(m.marque)) erreurs.push(`modeles : ${m.cle} sans marque connue (« ${m.marque} »)`);
    else if (!m.cle.startsWith(`${m.marque}_`)) erreurs.push(`modeles : ${m.cle} ne commence pas par « ${m.marque}_ »`);
    if (!texte(m.metier)) erreurs.push(`modeles : ${m.cle} sans métier`);
    if (m.famille != null && m.famille !== '') {
      if (m.famille === m.cle) erreurs.push(`modeles : ${m.cle} est sa propre famille`);
      else if (!cles.modeles.has(m.famille)) erreurs.push(`modeles : ${m.cle} vers une famille absente « ${m.famille} »`);
      else if (famillesDuLot.has(m.famille) && famillesDuLot.get(m.famille) !== true) {
        erreurs.push(`modeles : ${m.cle} vers « ${m.famille} », qui n'est pas une famille`);
      }
    }
  }

  for (const c of liste(l.composants)) {
    if (typeof c?.cle === 'string' && FORMAT_CLE.test(c.cle) && !NATURES_COMPOSANT.includes(c.nature)) {
      erreurs.push(`composants : ${c.cle} de nature inconnue « ${c.nature} »`);
    }
  }

  for (const [t, cible, table] of [['liens_electroniques', 'electronique', 'electroniques'], ['liens_composants', 'composant', 'composants']]) {
    for (const x of liste(l[t])) {
      if (!cles.modeles.has(x?.modele)) erreurs.push(`${t} : modèle absent « ${x?.modele} »`);
      if (!cles[table].has(x?.[cible])) erreurs.push(`${t} : ${cible} absent « ${x?.[cible]} »`);
      if (!texte(x?.source)) erreurs.push(`${t} : ${x?.modele} ↔ ${x?.[cible]} sans source`);
    }
  }

  // Alarmes : sous une carte connue, code lisible (un code « A05 » ou un message « NO PELLET »), unique sous sa carte.
  const carteDAlarme = new Map();
  const vuesAlarmes = new Set();
  for (const a of liste(l.alarmes)) {
    if (typeof a?.cle !== 'string' || !FORMAT_CLE.test(a.cle)) continue;
    carteDAlarme.set(a.cle, a.electronique);
    if (!cles.electroniques.has(a.electronique)) erreurs.push(`alarmes : ${a.cle} sous une carte absente « ${a.electronique} »`);
    const cle = cleAlarme(a.code);
    if (!cle) { erreurs.push(`alarmes : ${a.cle} au code illisible « ${a.code} » (ni code ni message)`); continue; }
    const k = `${a.electronique}|${cle}`;
    if (vuesAlarmes.has(k)) erreurs.push(`alarmes : ${a.cle} en double sous ${a.electronique} (${cle})`);
    vuesAlarmes.add(k);
  }

  const tablesAlias = { marque: 'marques', modele: 'modeles', electronique: 'electroniques', composant: 'composants', alarme: 'alarmes' };
  const ciblesParTexte = new Map();
  for (const a of liste(l.alias)) {
    if (!NATURES_ALIAS.includes(a?.nature)) { erreurs.push(`alias : nature inconnue « ${a?.nature} »`); continue; }
    const k = cleNom(a.texte);
    if (!k) { erreurs.push(`alias : texte vide pour ${a.cible}`); continue; }
    if (!cles[tablesAlias[a.nature]].has(a.cible)) { erreurs.push(`alias « ${a.texte} » : cible absente « ${a.cible} »`); continue; }
    // un même texte peut nommer deux alarmes de cartes différentes (une alarme n'existe que sous sa carte)
    const cleTexte = a.nature === 'alarme' ? `${a.nature}|${k}|${carteDAlarme.get(a.cible) ?? a.cible}` : `${a.nature}|${k}`;
    if (!ciblesParTexte.has(cleTexte)) ciblesParTexte.set(cleTexte, new Set());
    ciblesParTexte.get(cleTexte).add(a.cible);
  }
  for (const [cleTexte, cibles] of ciblesParTexte) {
    if (cibles.size > 1) erreurs.push(`alias « ${cleTexte.split('|')[1]} » sur plusieurs cibles : ${[...cibles].join(', ')}`);
  }
  return erreurs;
}

/** Clé d'un nom de modèle : `cleNom`, espaces en « _ ». @param {unknown} nom @returns {string} */
const cleDeNom = (nom) => cleNom(nom).replace(/ /g, '_');

/**
 * Lot Invicta depuis les modèles relevés sur le site du fabricant (`equipment_models`, origine `releve_fabricant`).
 * Un relevé vu par plusieurs entreprises ne compte qu'une fois (`releve_cle`). Quand deux identifiants du site donnent la
 * même clé, le nom est ambigu : il devient une FAMILLE (qui porte l'alias) et chaque appareil prend la clé suffixée de
 * sa référence fabricant (identifiant du site si elle manque ou ne départage pas) ; rendu dans `_rapport.collisions`.
 * @param {Array<{ brand?: string, brand_key: string, source_id: string, model_name: string, model_name_key?: string, reference?: string|null, category?: string|null, lifecycle?: string|null }>} lignes
 * @returns {Record<string, any[]> & { _rapport: { lignes: number, doublons_releve: number, collisions: Array<{ cle: string, variantes: Array<{ source_id: string, reference: string|null, cle: string }> }>, ecartees: Array<{ source_id: string, raison: string }> } }}
 */
export function construireLotInvicta(lignes) {
  const rapport = { lignes: 0, doublons_releve: 0, collisions: [], ecartees: [] };
  const parReleve = new Map();
  for (const l of liste(lignes)) {
    rapport.lignes += 1;
    if (l?.brand_key !== 'invicta') { rapport.ecartees.push({ source_id: String(l?.source_id ?? ''), raison: `marque ${l?.brand_key}` }); continue; }
    const sid = texte(l.source_id);
    const cle = cleDeNom(l.model_name);
    if (!sid || !cle) { rapport.ecartees.push({ source_id: sid, raison: 'sans identifiant ou sans nom' }); continue; }
    const releve = `${l.brand_key}:${sid}`;
    if (parReleve.has(releve)) { rapport.doublons_releve += 1; continue; }
    parReleve.set(releve, { sid, releve, cle, nom: texte(l.model_name), ref: texte(l.reference), metier: metierInvicta(l.category), actif: l.lifecycle == null ? undefined : l.lifecycle !== 'arretee' });
  }

  const parCle = new Map();
  for (const r of parReleve.values()) {
    if (!parCle.has(r.cle)) parCle.set(r.cle, []);
    parCle.get(r.cle).push(r);
  }

  const modeles = [];
  const alias = [];
  const ajouterAlias = (cible, nom) => {
    if (!alias.some((a) => a.cible === cible && cleNom(a.texte) === cleNom(nom))) alias.push({ nature: 'modele', cible, texte: nom });
  };
  const avecActif = (m, actif) => (actif === undefined ? m : { ...m, actif });
  for (const [cle, groupe] of parCle) {
    const base = `invicta_${cle}`;
    if (groupe.length === 1) {
      const r = groupe[0];
      modeles.push(avecActif({ cle: base, marque: 'invicta', libelle: r.nom, metier: r.metier, releve_cle: r.releve }, r.actif));
      ajouterAlias(base, r.nom);
      continue;
    }
    // Variante distinguée par la référence fabricant (« BALHAM (P601584) », clé …_p601584) ; l'identifiant du site
    // seulement quand la référence manque ou ne départage pas le groupe (même référence sur deux appareils).
    const suffixesRef = groupe.map((r) => cleDeNom(r.ref));
    const suffixe = (r, i) => (suffixesRef[i] && suffixesRef.filter((s) => s === suffixesRef[i]).length === 1 ? suffixesRef[i] : cleDeNom(r.sid));
    rapport.collisions.push({ cle: base, variantes: groupe.map((r, i) => ({ source_id: r.sid, reference: r.ref || null, cle: `${base}_${suffixe(r, i)}` })) });
    modeles.push({ cle: base, marque: 'invicta', libelle: groupe[0].nom, metier: groupe[0].metier, est_famille: true });
    groupe.forEach((r, i) => {
      const parRef = suffixe(r, i) === suffixesRef[i];
      const libelle = parRef ? `${r.nom} (${r.ref})` : `${r.nom} (${r.ref ? `${r.ref}, ` : ''}${r.sid})`;
      modeles.push(avecActif({ cle: `${base}_${suffixe(r, i)}`, marque: 'invicta', libelle, metier: r.metier, famille: base, releve_cle: r.releve }, r.actif));
      ajouterAlias(base, r.nom);
    });
  }

  return {
    marques: [{ cle: 'invicta', libelle: 'Invicta', metiers: ['poele_bois', 'poele_granules'] }],
    modeles, electroniques: [], composants: [], liens_electroniques: [], liens_composants: [], alias,
    _rapport: rapport,
  };
}

/** Rubrique du site Invicta → métier : « Granulés » = poêle à granulés, le reste (poêles, foyers, inserts) = bois. */
function metierInvicta(categorie) {
  return cleNom(categorie).includes('granule') ? 'poele_granules' : 'poele_bois';
}

/**
 * Lot depuis un fichier de référence relu par une personne (`data/reference-<marque>.json`) : les clés du chargeur,
 * champs de relecture compris (`sources`, `metier_source`, `source` d'un alias) ; les clés qui commencent par « _ » sont
 * des notes de relecture et ne font pas partie du lot.
 * @param {Record<string, any>} fichier
 * @returns {Record<string, any[]>}
 */
export function lotDepuisFichier(fichier) {
  const f = fichier && typeof fichier === 'object' ? fichier : {};
  return Object.fromEntries(CLES_LOT.map((k) => [k, liste(f[k])]));
}

/**
 * Lot depuis un fichier d'alarmes relu par une personne (`data/reference-alarmes-<marque>.json`) : ses cartes
 * (`electroniques`, champs de relecture comme `a_verifier` compris, retirés par `lotPourEnvoi`), ses alarmes, et leurs
 * `alias[]` écrits en lignes `ref_alias` de nature « alarme ».
 * @param {Record<string, any>} fichier
 * @returns {Record<string, any[]>}
 */
export function lotDepuisFichierAlarmes(fichier) {
  const f = fichier && typeof fichier === 'object' ? fichier : {};
  const alarmes = liste(f.alarmes);
  const lot = Object.fromEntries(CLES_LOT.map((k) => [k, []]));
  lot.electroniques = liste(f.electroniques);
  lot.alarmes = alarmes;
  lot.alias = alarmes.flatMap((a) => liste(a?.alias).map((texte) => ({ nature: 'alarme', cible: a.cle, texte })));
  return lot;
}

/**
 * Le lot tel qu'il part au chargeur : les seules clés et les seuls champs qu'il lit.
 * @param {Record<string, any[]>} lot
 * @returns {Record<string, any[]>}
 */
export function lotPourEnvoi(lot) {
  return Object.fromEntries(CLES_LOT.map((k) => [k, liste(lot?.[k]).map((x) => {
    const garde = {};
    for (const c of CHAMPS[k]) if (x[c] !== undefined) garde[c] = x[c];
    return garde;
  })]));
}

/**
 * Découpe un lot en appels de `max` éléments au plus, dans l'ordre que le chargeur exige : marques, familles, variantes,
 * électroniques et composants, liens, alarmes, alias (une famille doit exister quand une variante la cite, une carte
 * quand une alarme la cite, une alarme quand un alias la vise).
 * @param {Record<string, any[]>} lot
 * @param {number} [max]
 * @returns {Array<Record<string, any[]>>}
 */
export function tranches(lot, max = MAX_ELEMENTS) {
  const envoi = lotPourEnvoi(lot);
  const modeles = [...envoi.modeles.filter((m) => m.est_famille === true), ...envoi.modeles.filter((m) => m.est_famille !== true)];
  const suite = [
    ...envoi.marques.map((x) => ['marques', x]),
    ...modeles.map((x) => ['modeles', x]),
    ...envoi.electroniques.map((x) => ['electroniques', x]),
    ...envoi.composants.map((x) => ['composants', x]),
    ...envoi.liens_electroniques.map((x) => ['liens_electroniques', x]),
    ...envoi.liens_composants.map((x) => ['liens_composants', x]),
    ...envoi.alarmes.map((x) => ['alarmes', x]),
    ...envoi.alias.map((x) => ['alias', x]),
  ];
  const sortie = [];
  for (let i = 0; i < suite.length; i += max) {
    const tr = {};
    for (const [k, x] of suite.slice(i, i + max)) (tr[k] ||= []).push(x);
    sortie.push(tr);
  }
  return sortie;
}
