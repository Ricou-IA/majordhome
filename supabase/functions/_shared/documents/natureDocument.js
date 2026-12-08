// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/natureDocument.js — ne pas éditer.
// src/lib/documents/natureDocument.js — nature d'un document de la bibliothèque de métier (module PUR, copié pour
// Deno) : métiers qu'il concerne, niveau d'autorité, référence et édition d'une norme ou d'un avis technique.
// Seule définition, lue :
//   - au dépôt d'une bibliothèque et par le rattrapage (`natureDeBibliotheque` → rag_document_nature_poser) ;
//   - par la recherche (`metiersDuTexte` sur la question et sur les types d'appareil du client, `fusionnerAvecPart`) ;
//   - par la consigne de la réponse (`libelleAutorite`).
// Tout se lit dans le VOCABULAIRE (sortes de textes, appareils, combustibles), jamais par document ni par norme
// nommée (R803, R805, R810, R811). Les clés de métier sont celles de la taxonomie de l'application
// (src/lib/activite/metiers.js), de niveau app, jamais par organisation.

/** Niveaux d'autorité (R805) : 1 réglementation et normes, 2 règles de l'art et guides, 3 avis techniques, 4 fabricant. */
export const AUTORITE = Object.freeze({ REGLE: 1, GUIDE: 2, AVIS_TECHNIQUE: 3, FABRICANT: 4 });

const LIBELLES_AUTORITE = Object.freeze({
  1: 'réglementation ou norme',
  2: 'règles de l’art ou guide',
  3: 'avis technique',
  4: 'documentation du fabricant',
});

/** @param {number|null|undefined} n @returns {string|null} */
export function libelleAutorite(n) {
  return LIBELLES_AUTORITE[/** @type {1|2|3|4} */ (n)] ?? null;
}

/** Métiers des appareils à combustion : repli d'un document de fumisterie qui ne nomme aucun appareil. */
export const METIERS_COMBUSTION = Object.freeze(['chaudiere_bois', 'chaudiere_fossile', 'poele_bois', 'poele_granules']);

/** Passages garantis à la bibliothèque de métier sur une question posée sur un client ou un modèle (R803). */
export const PART_BIBLIOTHEQUE = 3;

const MOIS = Object.freeze({
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
});

/**
 * Titre sans l'identifiant de classement de tête que portent les fichiers d'une bibliothèque (« AAU-1 - Arrêté du… ») :
 * un seul mot, sans minuscule, avec un chiffre, suivi de « - ».
 * @param {string|null|undefined} titre
 * @returns {string}
 */
export function sansIdentifiantDeTete(titre) {
  return String(titre ?? '').trim().replace(/^(?=[^\s]*\d)[A-Z0-9][A-Z0-9._-]{0,19}\s+-\s+/, '');
}

/** Minuscules, sans accents ni ligatures, apostrophes droites, blancs réduits. */
function norm(texte) {
  return String(texte ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .replace(/[’`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Métiers nommés par un texte (titre de document, question, libellé d'un type d'appareil), triés.
 * Un poêle nommé « à bois » ou un insert sans granulés est un poêle à bois ; un poêle sans combustible, un appareil
 * de chauffage « au bois » ou « à combustible solide » vaut pour les deux poêles. Une chaudière prend son combustible,
 * sinon les deux chaudières. Un combustible sans appareil nommé vaut pour les appareils qui le brûlent (granulés :
 * poêle à granulés et chaudière bois ; bûches, bois, biomasse : poêle à bois et chaudière bois ; gaz, fioul :
 * chaudière gaz ou fioul).
 * `repliCombustion` (documents seulement) : un texte de fumisterie (conduits, produits de combustion, ramonage…) qui ne
 * nomme aucun appareil concerne tous les appareils à combustion ; sans lui, il ne concerne aucun métier en propre.
 * @param {string|null|undefined} texte
 * @param {{ repliCombustion?: boolean }} [options]
 * @returns {string[]}
 */
export function metiersDuTexte(texte, { repliCombustion = false } = {}) {
  const t = norm(texte);
  if (!t) return [];
  const granules = /\b(granules?|pellets?)\b/.test(t);
  const buches = /\bbuches?\b/.test(t);
  const bois = /\b(bois|biomass(e|es)?)\b/.test(t);
  const solide = /\bcombustibles? solides?\b/.test(t);
  const fossile = /\b(fioul|fuel|gaz|fossiles?)\b/.test(t);
  const poeleNomme = /\b(poeles?|inserts?|foyers?|atres?|atrerie)\b/.test(t);
  const poeleGenerique = /\bchauffage divise\b|\bappareils? (independants?|de chauffage)\b/.test(t);
  const chaudiere = /\b(chaudieres?|chaufferies?)\b/.test(t);
  const out = new Set();

  if (poeleNomme || poeleGenerique) {
    if (granules) out.add('poele_granules');
    if (buches) out.add('poele_bois');
    if (!granules && !buches) {
      if (bois && poeleNomme && !solide) out.add('poele_bois');
      else { out.add('poele_bois'); out.add('poele_granules'); }
    }
  }
  if (chaudiere) {
    const combustibleBois = granules || buches || bois || solide;
    if (combustibleBois) out.add('chaudiere_bois');
    if (fossile) out.add('chaudiere_fossile');
    if (!combustibleBois && !fossile) { out.add('chaudiere_bois'); out.add('chaudiere_fossile'); }
  }
  // combustible sans appareil nommé (conduit « pellets », système « biomasse ») : les appareils qui le brûlent
  if (!out.size && granules) { out.add('poele_granules'); out.add('chaudiere_bois'); }
  if (!out.size && (buches || bois)) { out.add('poele_bois'); out.add('chaudiere_bois'); }
  if (!out.size && fossile) out.add('chaudiere_fossile');

  if (/\bpompes? a chaleur\b|\bpac\b/.test(t)) {
    if (/\bair ?\/? ?eau\b|\bair-eau\b/.test(t)) out.add('pac_air_eau');
    else if (/\bair ?\/? ?air\b|\bair-air\b/.test(t)) out.add('climatisation');
    else out.add('pac_air_eau');
  }
  if (/\bclimatis(ation|eurs?)\b|\bgainables?\b/.test(t)) out.add('climatisation');
  if (/\bchauffe-eau thermodynamiques?\b|\bballons? thermodynamiques?\b/.test(t)) out.add('chauffe_eau_thermo');
  if (/\bvmc\b|\bventilation mecanique\b/.test(t)) out.add('vmc');
  if (/\bphotovoltai/.test(t)) out.add('photovoltaique');

  if (!out.size && repliCombustion
    && /\bconduits? de fumee\b|\bcheminees?\b|\bfumisterie\b|\bproduits de combustion\b|\bair comburant\b|\btubages?\b|\bramonages?\b|\bbistrage\b|\bmonoxyde de carbone\b/.test(t)) {
    for (const m of METIERS_COMBUSTION) out.add(m);
  }
  return [...out].sort();
}

/**
 * Niveau d'autorité lu dans le titre d'un document de bibliothèque : texte réglementaire ou norme (1), avis technique
 * (3), sinon règles de l'art ou guide (2). Une notice de fabricant (4) ne se lit pas dans un titre : c'est son type.
 * @param {string|null|undefined} titre
 * @returns {1|2|3}
 */
export function autoriteDuTitre(titre) {
  const t = norm(sansIdentifiantDeTete(titre));
  if (/^(arrete|decret|circulaire|avis du|loi|ordonnance|code (de|du|des))\b/.test(t)) return 1;
  if (/^(nf |en |iso |xp |fd |regles dtu |dtu )/.test(t)) return 1;
  if (/^(dta|atec|avis techniques?|document technique d'application)\b/.test(t)) return 3;
  return 2;
}

/**
 * Référence et clé d'édition d'une norme ou d'un avis technique, lues dans le titre (R811). La clé d'édition se trie
 * comme du texte : `D2023-04` pour une norme datée, `V0010` pour la 10ᵉ version d'un avis technique. Deux documents de
 * même référence : le plus récent remplace l'autre (règle tenue en base, rag_document_nature_poser). Un amendement
 * (« +A1 ») fait partie de l'édition, pas de la référence. Un DTA et un ATec du même numéro sont le même avis.
 * @param {string|null|undefined} titre
 * @returns {{ reference: string, edition: string|null }|null}
 */
export function referenceDuTitre(titre) {
  const brut = sansIdentifiantDeTete(titre);
  const avis = brut.match(/^(?:DTA|ATec)\s+(\d+(?:\.\d+)?-\d+-\d+)(?:_V(\d+))?/i);
  if (avis) {
    return { reference: `AT ${avis[1]}`, edition: avis[2] ? `V${avis[2].padStart(4, '0')}` : null };
  }
  const norme = brut.match(/^((?:NF\s+)?(?:EN|DTU|ISO|P)\s*[\w.\-+ ]*?|R[eè]gles DTU\s+[\w.\-+ ]*?)\s*\(([^\s()]+)\s+(\d{4})\)/i);
  if (!norme) return null;
  const reference = norme[1].replace(/\+\s*A\d+/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
  const mois = MOIS[/** @type {keyof typeof MOIS} */ (norm(norme[2]))];
  if (!reference || !mois) return null;
  return { reference, edition: `D${norme[3]}-${String(mois).padStart(2, '0')}` };
}

/**
 * Nature d'un document de bibliothèque de métier, posée au dépôt et par le rattrapage. `metiers` vide = document
 * transversal (code, incendie, ventilation…), qui ne recule ni n'avance pour un métier.
 * @param {string|null|undefined} titre
 * @returns {{ metiers: string[], autorite: 1|2|3, reference: string|null, edition: string|null }}
 */
export function natureDeBibliotheque(titre) {
  const ref = referenceDuTitre(titre);
  return {
    metiers: metiersDuTexte(titre, { repliCombustion: true }),
    autorite: autoriteDuTitre(titre),
    reference: ref?.reference ?? null,
    edition: ref?.edition ?? null,
  };
}

/**
 * Passages d'une question sur un client ou un modèle : ceux de ses documents (`appareil`) et ceux de la bibliothèque des
 * métiers de l'appareil (`bibliotheque`), avec une part garantie à chacun pour que la notice ne noie pas la règle ni
 * l'inverse (R803). Un passage présent des deux côtés compte une fois. Rangés par score, sans doublon.
 * @template {{ passage_id: string, score: number }} L
 * @param {L[]} appareil
 * @param {L[]} bibliotheque
 * @param {{ nombre: number, part?: number }} p
 * @returns {L[]}
 */
export function fusionnerAvecPart(appareil, bibliotheque, { nombre, part = PART_BIBLIOTHEQUE }) {
  const a = Array.isArray(appareil) ? appareil : [];
  const idsA = new Set(a.map((l) => l.passage_id));
  const b = (Array.isArray(bibliotheque) ? bibliotheque : []).filter((l) => !idsA.has(l.passage_id));
  const garantis = b.slice(0, Math.max(0, Math.min(part, nombre)));
  const retenus = [...a.slice(0, Math.max(0, nombre - garantis.length)), ...garantis];
  const vus = new Set(retenus.map((l) => l.passage_id));
  for (const l of [...a, ...b]) {
    if (retenus.length >= nombre) break;
    if (!vus.has(l.passage_id)) { vus.add(l.passage_id); retenus.push(l); }
  }
  return retenus.map((l, i) => ({ l, i }))
    .sort((x, y) => (Number(y.l.score) || 0) - (Number(x.l.score) || 0) || x.i - y.i)
    .map((x) => x.l);
}
