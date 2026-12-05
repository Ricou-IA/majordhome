// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/assistant/carte.js — ne pas éditer.
// src/lib/assistant/carte.js — carte de la base et inventaire de la dette. Module PUR, copié pour Deno (l'edge en tire
// le texte remis au modèle). Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md § 5.5.
// La carte est produite par scripts/assistant/carte-base.mjs (lecture seule de la production) puis RELUE par une
// personne avant d'être commitée. Elle ne porte aucune ligne : structure, taux de remplissage, et les valeurs
// possibles des seules colonnes de classement.

/** Au-delà de ce nombre de valeurs distinctes, une colonne n'est plus une colonne de classement. */
export const SEUIL_VALEURS = 20;

// Un morceau du nom (entre deux « _ ») qui commence par l'une de ces racines désigne une personne, une coordonnée,
// un texte libre ou un secret : jamais de valeurs dans la carte.
const RACINES_SENSIBLES = [
  'name', 'nom', 'prenom', 'email', 'mail', 'phone', 'tel', 'mobile', 'address', 'adresse', 'street', 'rue', 'city', 'ville',
  'commune', 'postal', 'zip', 'note', 'comment', 'description', 'message', 'subject', 'sujet', 'objet', 'title', 'titre',
  'raison', 'reason', 'content', 'contenu', 'body', 'texte', 'text', 'instructions', 'signature', 'question', 'requete',
  'siret', 'siren', 'iban', 'bic', 'token', 'secret', 'password', 'hash', 'url', 'path', 'lat', 'lng', 'longitude',
  'contact', 'recommand', 'reserve', 'travaux', 'demande', 'observ', 'number', 'numero',
];
// Morceaux qui ne comptent qu'entiers (« par » dans validee_par, pas dans parts_order_status ; « work » pas dans workflow).
const MORCEAUX_SENSIBLES = new Set(['par', 'by', 'work', 'auteur', 'author']);
// Colonnes de texte libre que ni les racines ni les morceaux n'attrapent.
const NOMS_SENSIBLES = new Set(['next_action']);
// Vues du socle qui nomment les autres entreprises de la plateforme.
const VUES_ECARTEES = new Set(['organizations', 'majordhome_organizations', 'apps', 'admin_users_stats']);
// Vues en « _all » qui ne sont pas des doublons : les devis de toutes origines (Majord'home et Pennylane).
const VUES_ALL_RETENUES = new Set(['majordhome_quotes_all', 'majordhome_quote_lines_all']);
// Noms de classement que les racines ci-dessus attrapent à tort.
const NOMS_DE_CLASSEMENT = new Set(['source_name', 'status_name', 'type_name', 'category_name']);
const TYPES_COMPOSES = new Set(['json', 'jsonb', 'array', 'bytea']);
const TYPES_A_VALEURS = new Set(['text', 'character varying', 'user-defined', 'boolean']);
const TYPES_COURTS = {
  'timestamp with time zone': 'timestamptz', 'timestamp without time zone': 'timestamp', 'character varying': 'text',
  'USER-DEFINED': 'enum', 'double precision': 'float', 'time without time zone': 'time',
};

/**
 * @param {string} nom nom de la colonne
 * @param {string} type type SQL (information_schema.columns.data_type)
 * @returns {boolean} vrai quand la colonne ne doit jamais livrer de valeurs
 */
export function colonneSensible(nom, type) {
  if (TYPES_COMPOSES.has(String(type || '').toLowerCase())) return true;
  const n = String(nom || '').toLowerCase();
  if (NOMS_DE_CLASSEMENT.has(n)) return false;
  if (NOMS_SENSIBLES.has(n)) return true;
  return n.split('_').some((morceau) => MORCEAUX_SENSIBLES.has(morceau) || RACINES_SENSIBLES.some((r) => morceau.startsWith(r)));
}

/**
 * @param {string} nom nom d'une vue du schéma public
 * @returns {boolean} faux pour une vue d'écriture, un doublon, le module provisoire, la mémoire de l'assistant ou une
 *   vue qui nomme les autres entreprises
 */
export function vueRetenue(nom) {
  const n = String(nom || '');
  if (VUES_ECARTEES.has(n)) return false;
  if (n.endsWith('_write') || (n.endsWith('_all') && !VUES_ALL_RETENUES.has(n))) return false;
  if (n.startsWith('majordhome_chantier_gaillac') || n.startsWith('majordhome_assistant_')) return false;
  if (n === 'majordhome_documents_questions') return false; // questions et réponses du POC documentaire
  return true;
}

/**
 * @typedef {{ nom: string, type: string, description: string, remplissage: number|null, jamaisRemplie: boolean,
 *   valeurUnique: boolean, valeur: string|null, valeurs: string[]|null, vers: string|null }} ColonneCarte
 * @typedef {{ nom: string, description: string, portee: 'entreprise'|'toute_la_base', org: 'core'|'majordhome'|null,
 *   lignes: number|null, colonnes: ColonneCarte[] }} VueCarte
 * @typedef {{ date: string, vues: VueCarte[] }} Carte
 */

/** @param {unknown} v @returns {boolean} une valeur qui ressemble à une donnée de personne ou à un texte libre */
function valeurDouteuse(v) {
  const s = String(v);
  return s.length > 60 || s.includes('@') || /(?:\+33|0)[1-9](?:[ .-]?\d{2}){4}/.test(s) || /\d{5}/.test(s);
}

/**
 * Assemble la carte à partir des mesures du script. `lignes` nul = vue non mesurée (lecture refusée).
 * @param {{ date: string,
 *   vues: Array<{ nom: string, description?: string, portee: 'entreprise'|'toute_la_base', org: 'core'|'majordhome'|null, lignes: number|null }>,
 *   colonnes: Array<{ vue: string, nom: string, type: string, description?: string }>,
 *   remplissage: Record<string, { remplies: number, distinctes: number|null }>,
 *   valeurs: Record<string, Array<string|boolean|number>>,
 *   liens: Record<string, string> }} mesures clés de `remplissage`, `valeurs`, `liens` : « vue.colonne »
 * @returns {Carte}
 */
export function construireCarte({ date, vues, colonnes, remplissage, valeurs, liens }) {
  return {
    date,
    vues: (vues || []).map((v) => {
      const lignes = Number.isInteger(v.lignes) ? /** @type {number} */ (v.lignes) : null;
      return {
        nom: v.nom,
        description: v.description || '',
        portee: v.portee,
        org: v.org ?? null,
        lignes,
        colonnes: (colonnes || []).filter((c) => c.vue === v.nom).map((c) => {
          const cle = `${v.nom}.${c.nom}`;
          const m = remplissage?.[cle];
          const mesuree = lignes !== null && lignes > 0 && !!m;
          const sensible = colonneSensible(c.nom, c.type);
          const identifiant = String(c.type).toLowerCase() === 'uuid' || c.nom === 'id' || c.nom.endsWith('_id');
          const liste = !sensible && !identifiant && TYPES_A_VALEURS.has(String(c.type).toLowerCase()) && Array.isArray(valeurs?.[cle])
            ? valeurs[cle].map((x) => String(x)) : null;
          const propre = liste && !liste.some(valeurDouteuse) ? liste : null;
          const valeurUnique = mesuree && !sensible && !identifiant && m.distinctes === 1 && /** @type {number} */ (lignes) > 1;
          return {
            nom: c.nom,
            type: c.type,
            description: c.description || '',
            remplissage: mesuree ? Math.round((m.remplies / /** @type {number} */ (lignes)) * 100) / 100 : null,
            jamaisRemplie: mesuree && m.remplies === 0,
            valeurUnique,
            valeur: valeurUnique && propre && propre.length === 1 ? propre[0] : null,
            valeurs: propre && propre.length >= 2 && propre.length <= SEUIL_VALEURS ? propre : null,
            vers: liens?.[cle] ?? null,
          };
        }),
      };
    }),
  };
}

/** @param {number|null} n @returns {string} */
function compte(n) {
  if (n === null) return 'non mesurée';
  return n <= 1 ? `${n} ligne` : `${n} lignes`;
}

/**
 * Texte de la carte remis au modèle : une ligne par vue, une ligne par colonne. Les vues sans aucune ligne sont
 * seulement nommées à la fin (rien à y chercher).
 * @param {Carte} carte
 * @returns {string}
 */
export function texteDeLaCarte(carte) {
  const blocs = [];
  const vides = [];
  for (const v of carte?.vues || []) {
    if (v.lignes === 0) { vides.push(v.nom); continue; }
    const org = v.org
      ? `[org_id = identifiant « ${v.org} »]`
      : '[sans identifiant d’entreprise : mesuré sur toute la base]';
    const entete = `public.${v.nom}${v.description ? ` — ${v.description}` : ''} (${compte(v.lignes)}) ${org}`;
    const lignes = v.colonnes.map((c) => {
      const mentions = [];
      if (c.jamaisRemplie) mentions.push('jamais remplie');
      else if (c.remplissage !== null && c.remplissage < 0.99) {
        mentions.push(c.remplissage < 0.01 ? 'rempli à moins de 1 %' : `rempli à ${Math.round(c.remplissage * 100)} %`);
      }
      if (c.valeurUnique) mentions.push(c.valeur !== null ? `toujours « ${c.valeur} »` : 'toujours la même valeur');
      if (c.valeurs) mentions.push(`valeurs : ${c.valeurs.join(', ')}`);
      if (c.vers) mentions.push(`→ ${c.vers}`);
      const type = TYPES_COURTS[c.type] || c.type;
      return `  ${c.nom} ${type}${c.description ? ` (${c.description})` : ''}${mentions.length ? ` [${mentions.join('] [')}]` : ''}`;
    });
    blocs.push([entete, ...lignes].join('\n'));
  }
  if (vides.length > 0) blocs.push(`Vues sans aucune ligne pour cette entreprise (rien à y chercher) : ${vides.join(', ')}`);
  return blocs.join('\n\n');
}

/**
 * @param {Carte} carte
 * @returns {{ jamaisRemplies: Array<{ vue: string, colonne: string }>,
 *   valeurUnique: Array<{ vue: string, colonne: string, valeur: string }>, vuesVides: string[] }}
 */
export function inventaireDette(carte) {
  const jamaisRemplies = [];
  const valeurUnique = [];
  const vuesVides = [];
  for (const v of carte?.vues || []) {
    if (v.lignes === 0) { vuesVides.push(v.nom); continue; }
    for (const c of v.colonnes) {
      if (c.jamaisRemplie) jamaisRemplies.push({ vue: v.nom, colonne: c.nom });
      else if (c.valeurUnique) valeurUnique.push({ vue: v.nom, colonne: c.nom, valeur: c.valeur ?? '' });
    }
  }
  return { jamaisRemplies, valeurUnique, vuesVides };
}

/**
 * Inventaire de la dette, en Markdown, pour une personne.
 * @param {ReturnType<typeof inventaireDette>} inventaire
 * @param {string} date date de la carte (aaaa-mm-jj)
 * @returns {string}
 */
export function texteDette(inventaire, date) {
  /** @param {Array<{ vue: string }>} liste @returns {Map<string, any[]>} */
  const parVue = (liste) => {
    const m = new Map();
    for (const l of liste) m.set(l.vue, [...(m.get(l.vue) || []), l]);
    return m;
  };
  const sections = [
    '# Dette du modèle de données, vue par l’assistant',
    '',
    `Fichier produit par \`scripts/assistant/carte-base.mjs\` le ${date}, à partir des vues du schéma \`public\` et des données de l’entreprise pilote. Ne pas l’éditer : le régénérer avec la carte.`,
    '',
    `## Colonnes jamais remplies (${inventaire.jamaisRemplies.length})`,
    '',
    'Une question qui en dépend reçoit « cette information n’est pas saisie ». À remplir, ou à retirer de la vue.',
    '',
    ...[...parVue(inventaire.jamaisRemplies)].map(([vue, cols]) => `- \`${vue}\` : ${cols.map((c) => `\`${c.colonne}\``).join(', ')}`),
    '',
    `## Colonnes à valeur unique (${inventaire.valeurUnique.length})`,
    '',
    'La colonne porte la même valeur sur toutes les lignes : elle ne distingue rien.',
    '',
    ...[...parVue(inventaire.valeurUnique)].map(([vue, cols]) => `- \`${vue}\` : ${cols.map((c) => `\`${c.colonne}\`${c.valeur ? ` (« ${c.valeur} »)` : ''}`).join(', ')}`),
    '',
    `## Vues sans aucune ligne (${inventaire.vuesVides.length})`,
    '',
    ...inventaire.vuesVides.map((v) => `- \`${v}\``),
    '',
  ];
  return sections.join('\n');
}

/**
 * Ce qui a changé de structure entre la carte commitée et une carte fraîche : c'est le signe qu'elle est périmée.
 * @param {Carte|null|undefined} ancienne
 * @param {Carte} nouvelle
 * @returns {{ vuesApparues: string[], vuesDisparues: string[], colonnesApparues: string[], colonnesDisparues: string[] }}
 */
export function ecartsDeCarte(ancienne, nouvelle) {
  /** @param {Carte|null|undefined} c */
  const vues = (c) => new Map((c?.vues || []).map((v) => [v.nom, new Set(v.colonnes.map((x) => x.nom))]));
  const a = vues(ancienne);
  const n = vues(nouvelle);
  const colonnesApparues = [];
  const colonnesDisparues = [];
  for (const [nom, cols] of n) {
    if (!a.has(nom)) continue;
    for (const c of cols) if (!a.get(nom).has(c)) colonnesApparues.push(`${nom}.${c}`);
    for (const c of a.get(nom)) if (!cols.has(c)) colonnesDisparues.push(`${nom}.${c}`);
  }
  return {
    vuesApparues: [...n.keys()].filter((v) => !a.has(v)),
    vuesDisparues: [...a.keys()].filter((v) => !n.has(v)),
    colonnesApparues,
    colonnesDisparues,
  };
}
