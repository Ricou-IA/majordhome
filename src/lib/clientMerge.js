/**
 * Fusion de deux fiches client : phrases, libellés et avertissements de l'écran.
 *
 * Module PUR (testé par scripts/client-merge.test.mjs). Tout se décide en base : le sort de chaque champ
 * (`calcul.patch`, `calcul.non_repris`), les refus et les comptes viennent de `client_merge_preview` et ne
 * sont jamais recalculés ici. Ce module ne fait que les dire.
 */
import { normaliser } from './catalogue/recherchePieces.js';
import { changedPushableColumns } from '../../supabase/functions/_shared/pennylaneIdentity.js';

const REFUS = {
  survivant_archive: 'Désarchivez cette fiche avant de fusionner.',
  deja_fusionnee: 'Cette fiche a déjà été fusionnée.',
  deux_contrats: 'Les deux fiches ont un contrat. Gardez-en un seul avant de fusionner.',
  pennylane_deux_clients: 'Fusionnez d’abord les deux clients dans Pennylane.',
  deux_comptes_portail: 'Les deux fiches ont un accès au portail.',
  rapport_sav_archive: 'Un rapport d’intervention est archivé sur la fiche absorbée. Fusion impossible pour l’instant.',
  facture_emise: 'La fiche absorbée porte une facture émise. Fusion impossible pour l’instant.',
  fk_inconnue: 'Fusion impossible : mise à jour nécessaire.',
};

const ERREURS = {
  org_admin_required: 'Action réservée aux administrateurs.',
  unauthenticated: 'Session expirée. Reconnectez-vous.',
  paire_invalide: 'Choisissez deux fiches différentes.',
  fiche_introuvable: 'Fiche introuvable.',
  fiche_fusionnee_garde: REFUS.deja_fusionnee,
};

const PAR_DEFAUT = 'Fusion impossible.';

/** Une erreur sans code de la base (réseau, délai) : la fusion a pu se faire, on ne la dit pas refusée. */
export const MESSAGE_PANNE = 'Pas de réponse de la base. Rechargez la fiche avant de réessayer : la fusion a peut-être été faite.';

const code = (error) => String(error?.message ?? '').trim();

/**
 * Vrai pour une erreur qui n'est pas un code de la base (réseau, délai, réponse illisible).
 * @param {{ message?: string } | null | undefined} error
 * @returns {boolean}
 */
export function estPanne(error) {
  const c = code(error);
  return !(c in ERREURS) && !(c in REFUS) && c !== 'autre_organisation';
}

/**
 * Phrase d'un refus rendu par la base.
 * @param {string} code
 * @returns {string}
 */
export function messageRefus(code) {
  return REFUS[code] ?? PAR_DEFAUT;
}

/**
 * Phrase d'une erreur de l'aperçu ou de la fusion. Le message de la base est un code.
 * @param {{ message?: string } | null | undefined} error
 * @returns {string}
 */
export function messageErreurFusion(error) {
  if (estPanne(error)) return MESSAGE_PANNE;
  const c = code(error);
  return ERREURS[c] ?? REFUS[c] ?? PAR_DEFAUT;
}

/** Comptes affichés, dans l'ordre. `singulier` / `pluriel` reçoivent le nombre. */
const COMPTES = [
  { cle: 'contrats', singulier: 'contrat', pluriel: 'contrats' },
  { cle: 'equipements', singulier: 'appareil', pluriel: 'appareils' },
  { cle: 'interventions', singulier: 'intervention', pluriel: 'interventions' },
  { cle: 'rdv', singulier: 'RDV', pluriel: 'RDV' },
  { cle: 'projets', singulier: 'projet', pluriel: 'projets' },
  { cle: 'chantiers', singulier: 'chantier', pluriel: 'chantiers' },
  { cle: 'devis', singulier: 'devis', pluriel: 'devis' },
  { cle: 'factures', singulier: 'facture', pluriel: 'factures' },
  { cle: 'certificats', singulier: 'certificat', pluriel: 'certificats' },
  { cle: 'emails', singulier: 'e-mail envoyé', pluriel: 'e-mails envoyés' },
  { cle: 'sms', singulier: 'SMS envoyé', pluriel: 'SMS envoyés' },
];

/** Table de la base → compte affiché (pour le retour de la fusion). */
const TABLE_VERS_COMPTE = {
  contracts: 'contrats',
  equipments: 'equipements',
  interventions: 'interventions',
  appointments: 'rdv',
  leads: 'projets',
  chantiers: 'chantiers',
  quotes: 'devis',
  invoices: 'factures',
  certificats: 'certificats',
  mailing_logs: 'emails',
  sms_logs: 'sms',
};

const nombre = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const libelleCompte = (c, n) => `${n} ${n > 1 ? c.pluriel : c.singulier}`;

/**
 * Ce qui suit la fiche absorbée, compte par compte (comptes nuls écartés, ordre fixe).
 * @param {object | null | undefined} comptes `comptes_absorbee` de l'aperçu
 * @returns {Array<{ cle: string, libelle: string, n: number }>}
 */
export function lignesTransfert(comptes) {
  const c = comptes ?? {};
  return COMPTES.filter((x) => nombre(c[x.cle]) > 0).map((x) => {
    const n = nombre(c[x.cle]);
    let libelle = libelleCompte(x, n);
    if (x.cle === 'rdv' && nombre(c.rdv_a_venir) > 0) libelle += `, dont ${nombre(c.rdv_a_venir)} à venir`;
    return { cle: x.cle, libelle, n };
  });
}

/**
 * Résumé d'une fiche en une ligne : « 1 contrat, 2 appareils, 1 RDV », ou « Vide ».
 * @param {object | null | undefined} comptes
 * @returns {string}
 */
export function resumeComptes(comptes) {
  const c = comptes ?? {};
  const parts = COMPTES.filter((x) => nombre(c[x.cle]) > 0).map((x) => libelleCompte(x, nombre(c[x.cle])));
  return parts.length ? parts.join(', ') : 'Vide';
}

/** Champs affichés côte à côte, dans l'ordre. */
const CHAMPS = [
  { champ: 'last_name', libelle: 'Nom' },
  { champ: 'first_name', libelle: 'Prénom' },
  { champ: 'company_name', libelle: 'Société' },
  { champ: 'email', libelle: 'E-mail' },
  { champ: 'phone', libelle: 'Téléphone', tel: true },
  { champ: 'phone_secondary', libelle: 'Second téléphone', tel: true },
  { champ: 'address', libelle: 'Adresse', lieu: true },
  { champ: 'postal_code', libelle: 'Code postal', lieu: true },
  { champ: 'city', libelle: 'Ville', lieu: true },
];

/** Champs repris possibles hors de la liste affichée (la fiche de l'aperçu ne les porte pas). */
const AUTRES_REPRIS = {
  siren: 'SIREN',
  external_ref: 'Ancien n°',
  lead_source: 'Origine',
  pennylane_account_number: 'Compte Pennylane',
  address_complement: 'Complément d’adresse',
  housing_type: 'Type de logement',
  surface: 'Surface',
  floor_count: 'Niveaux',
  construction_year: 'Année de construction',
  access_instructions: 'Accès',
};

const texte = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Même règle que `majordhome.client_merge_tel` : chiffres, les 9 derniers entre 9 et 13 chiffres. */
const cleTel = (v) => {
  const d = texte(v).replace(/\D/g, '');
  if (d.length >= 9 && d.length <= 13) return d.slice(-9);
  return d;
};

const memeValeur = (a, b, tel) => (tel ? cleTel(a) === cleTel(b) : normaliser(a) === normaliser(b));

/**
 * Les champs des deux fiches côte à côte, avec leur sort lu dans le calcul de la base.
 * @param {object} apercu retour de `client_merge_preview`
 * @returns {Array<{ champ: string, libelle: string, survivant: string, absorbee: string, sort: 'garde' | 'herite' | 'non_repris' | 'identique' | 'vide' }>}
 */
export function lignesChamps(apercu) {
  const s = apercu?.survivor ?? {};
  const a = apercu?.absorbed ?? {};
  const patch = apercu?.calcul?.patch ?? {};
  const nonRepris = Array.isArray(apercu?.calcul?.non_repris) ? apercu.calcul.non_repris : [];
  const adresseNonReprise = nonRepris.some((x) => x?.champ === 'adresse');

  const lignes = CHAMPS.map(({ champ, libelle, tel, lieu }) => {
    const survivant = texte(s[champ]);
    const herite = Object.prototype.hasOwnProperty.call(patch, champ);
    // Champ repris : la colonne montre la valeur reprise (un second téléphone vient du téléphone de l'absorbée).
    const absorbee = herite ? texte(patch[champ]) : texte(a[champ]);
    let sort;
    if (herite) sort = 'herite';
    else if (!absorbee) sort = survivant ? 'garde' : 'vide';
    else if (memeValeur(survivant, absorbee, tel)) sort = 'identique';
    else if (lieu && adresseNonReprise) sort = 'non_repris';
    else if (nonRepris.some((x) => x?.champ === champ || (tel && x?.champ === 'phone' && cleTel(x?.valeur) === cleTel(absorbee)))) sort = 'non_repris';
    else sort = 'garde';
    return { champ, libelle, survivant, absorbee, sort };
  });

  for (const [champ, libelle] of Object.entries(AUTRES_REPRIS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, champ)) continue;
    lignes.push({ champ, libelle, survivant: texte(s[champ]), absorbee: texte(patch[champ]), sort: 'herite' });
  }
  return lignes;
}

/**
 * Le sort d'un champ en toutes lettres (jamais la couleur seule).
 * @param {string} sort
 * @returns {string}
 */
export function libelleSort(sort) {
  switch (sort) {
    case 'garde': return 'gardé';
    case 'herite': return 'repris';
    case 'non_repris': return 'non repris, gardé en note interne';
    case 'identique': return 'identique';
    default: return '';
  }
}

const AVERTISSEMENTS = {
  noms_differents: 'Les deux fiches ne portent pas le même nom. Le nom de la fiche absorbée ne sera gardé que dans les notes internes.',
  adresses_differentes: 'Les adresses diffèrent. Celle de la fiche absorbée ne sera gardée que dans les notes internes.',
  appareils_des_deux_cotes: 'Les deux fiches ont des appareils. Vérifiez ensuite qu’aucun n’est en double.',
  projets_des_deux_cotes: 'Les deux fiches ont des projets. Ils ne sont pas fusionnés entre eux.',
  rdv_a_venir: 'Des RDV à venir suivent la fiche. Leur adresse reste celle de la fiche absorbée.',
};

const differents = (x, y) => {
  const nx = normaliser(texte(x));
  const ny = normaliser(texte(y));
  return nx !== '' && ny !== '' && nx !== ny;
};

/**
 * Ce qu'il faut savoir avant de fusionner, dans un ordre fixe.
 * @param {object} apercu
 * @returns {Array<{ code: string, texte: string }>}
 */
export function avertissements(apercu) {
  const s = apercu?.survivor ?? {};
  const a = apercu?.absorbed ?? {};
  const cs = apercu?.comptes_survivant ?? {};
  const ca = apercu?.comptes_absorbee ?? {};
  const codes = [];
  if (differents(s.last_name, a.last_name)) codes.push('noms_differents');
  if (['address', 'postal_code', 'city'].some((c) => differents(s[c], a[c]))) codes.push('adresses_differentes');
  if (nombre(cs.equipements) > 0 && nombre(ca.equipements) > 0) codes.push('appareils_des_deux_cotes');
  if (nombre(cs.projets) > 0 && nombre(ca.projets) > 0) codes.push('projets_des_deux_cotes');
  if (nombre(ca.rdv_a_venir) > 0) codes.push('rdv_a_venir');
  return codes.map((code) => ({ code, texte: AVERTISSEMENTS[code] }));
}

const RAISONS = {
  phone: 'même téléphone',
  email: 'même e-mail',
  name: 'même nom',
  name_cp: 'même nom, même code postal',
};

/**
 * Pourquoi une fiche est un doublon probable (`matchReasons` de `matchClientDuplicates`).
 * @param {string[] | undefined} raisons
 * @returns {string}
 */
export function raisonsDoublon(raisons) {
  return (raisons ?? []).map((r) => RAISONS[r]).filter(Boolean).join(', ');
}

/**
 * La fusion n'est proposée qu'avec un aperçu complet et sans refus.
 * @param {object | undefined} apercu
 * @returns {boolean}
 */
export function peutFusionner(apercu) {
  return Boolean(apercu && Array.isArray(apercu.refus) && apercu.refus.length === 0 && apercu.calcul);
}

/**
 * Message de succès, compté sur ce que la base a déplacé. Une table déplacée par deux colonnes
 * (projets par client et par projet) ne compte qu'une fois : le plus grand des deux.
 * @param {object | null | undefined} resultat retour de `client_merge`
 * @returns {string}
 */
export function messageSucces(resultat) {
  const parTable = {};
  for (const [cle, n] of Object.entries(resultat?.deplacees ?? {})) {
    const compte = TABLE_VERS_COMPTE[cle.split('.')[0]];
    if (!compte) continue;
    parTable[compte] = Math.max(parTable[compte] ?? 0, nombre(n));
  }
  const resume = resumeComptes(parTable);
  return resume === 'Vide' ? 'Fusion faite.' : `Fusion faite : ${resume} repris.`;
}

/**
 * Colonnes d'identité à envoyer à Pennylane après la fusion : ce qui diffère entre la fiche que
 * Pennylane connaît et la fiche qui reste. Lien gardé (`garde`, `meme_client`) : Pennylane connaît la
 * fiche qui reste, seuls les champs hérités changent. Lien repris (`repris`) : il connaît la fiche
 * absorbée, tout ce qui diffère part.
 * @param {object | undefined} apercu aperçu lu avant la fusion
 * @param {{ pennylane?: string } | null | undefined} resultat retour de `client_merge`
 * @returns {string[]}
 */
export function colonnesPennylane(apercu, resultat) {
  const lien = resultat?.pennylane;
  if (!apercu?.survivor || !['garde', 'meme_client', 'repris'].includes(lien)) return [];
  const apres = { ...apercu.survivor, ...(apercu.calcul?.patch ?? {}) };
  const avant = lien === 'repris' ? (apercu.absorbed ?? {}) : apercu.survivor;
  return changedPushableColumns(avant, apres);
}
