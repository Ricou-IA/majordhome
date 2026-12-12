/**
 * kanbanEntretienSav.js — zones et colonnes des kanbans SAV et Entretiens
 * ============================================================================
 * Module PUR, testé `scripts/kanban-entretien-sav.test.mjs`.
 *
 * Deux écrans, deux kanbans (Eric 2026-11-25 : « ça devient trop fouillis ») :
 *   - SAV (`/sav`) : la demande entre ici — Demande · Devis envoyé · À planifier ·
 *     Planifié · Réalisé · Encaissé ;
 *   - Entretiens (`/entretiens`) : À planifier · Planifié · Réalisé · Encaissé.
 * Une carte SAV à laquelle on ajoute l'entretien (`includes_entretien`) quitte le SAV et
 * se suit côté Entretiens : un seul passage, une seule carte.
 *
 * Le statut d'une carte (`workflow_status`) ne change pas ; seul son AFFICHAGE change :
 *   - « Demande de contrat » n'a pas de colonne : une proposition de contrat se suit dans
 *     l'espace Contrats, pas dans le suivi des interventions ;
 *   - « Pièces commandées » n'a pas de colonne : la carte SAV va dans « À planifier »
 *     avec sa bande de date HACHURÉE tant que les pièces ne sont pas reçues — comme la
 *     pose provisoire d'un chantier (bande hachurée tant que les appros manquent) ;
 *   - côté Entretiens, une carte SAV encore en « Demande » ou « Devis envoyé » est rangée
 *     dans « À planifier » (ces colonnes n'existent que dans le SAV).
 * ============================================================================
 */

/** Les deux kanbans. */
export const ZONES = ['sav', 'entretien'];

/** Colonnes de chaque kanban, dans l'ordre d'affichage (valeurs de `KANBAN_COLUMNS`). */
export const COLONNES_PAR_ZONE = {
  sav: ['demande', 'devis_envoye', 'a_planifier', 'planifie', 'realise', 'facture'],
  entretien: ['a_planifier', 'planifie', 'realise', 'facture'],
};

/**
 * Kanban où se suit une carte : un SAV dans le SAV, sauf si l'entretien lui a été ajouté ;
 * un entretien dans Entretiens.
 * @param {{ intervention_type?: string, includes_entretien?: (boolean|null) } | null | undefined} item
 * @returns {'sav' | 'entretien' | null}
 */
export function zoneDeCarte(item) {
  if (!item) return null;
  if (item.intervention_type === 'sav' && !item.includes_entretien) return 'sav';
  return 'entretien';
}

/**
 * Colonne affichée d'une carte ; null = la carte n'est pas montrée dans le kanban.
 * Une demande SAV reliée à un projet (devis de remplacement, `item.projet` posé par
 * `etatProjet` de savProjet.js) suit ce projet : devis en attente ou chantier créé → hors
 * kanban, même planifiée (le projet se suit dans Leads et Chantiers, Eric 2026-11-25/26),
 * sauf réalisée ou facturée ; devis refusé → « Demande » si elle n'était pas planifiée ;
 * projet pas encore lu → « Devis envoyé » (jamais masquée sur une lecture inconnue).
 *
 * @param {{ workflow_status?: (string|null), projet?: ({ etat?: string } | null) } | null | undefined} item
 * @param {'sav' | 'entretien' | null} [zone] kanban affiché (défaut : colonnes du SAV)
 * @returns {string | null}
 */
export function colonneDeCarte(item, zone = null) {
  const statut = item?.workflow_status;
  if (!statut || statut === 'demande_contrat') return null;
  if (statut === 'pieces_commandees') return 'a_planifier';
  const avantPlanification = ['demande', 'devis_envoye'].includes(statut);
  if (zone === 'entretien') return avantPlanification ? 'a_planifier' : statut;
  const projet = item.projet?.etat;
  // Passée en projet (devis en attente ou chantier) : suivie dans Leads / Chantiers, même
  // planifiée (BOYER, Eric 2026-11-26). Seule une carte réalisée ou facturée reste ici.
  if ((projet === 'chantier' || projet === 'en_cours') && !['realise', 'facture'].includes(statut)) return null;
  if (avantPlanification) {
    if (projet === 'perdu') return 'demande';
    if (projet === 'inconnu') return 'devis_envoye';
  }
  return statut;
}

/** Colonnes du registre qui n'ont plus de colonne à l'écran. */
export const COLONNES_SANS_COLONNE = ['demande_contrat', 'pieces_commandees'];

/**
 * SAV en attente de pièces : commandées (ou devis accepté, pièces à commander) et pas
 * encore reçues. La carte reste planifiable ; sa bande est hachurée.
 * @param {{ intervention_type?: string, workflow_status?: string, parts_order_status?: (string|null) } | null | undefined} item
 * @returns {boolean}
 */
export function piecesEnAttente(item) {
  if (!item || item.intervention_type !== 'sav') return false;
  if (['realise', 'facture'].includes(item.workflow_status)) return false;
  if (item.parts_order_status === 'recu') return false;
  return item.parts_order_status === 'commande' || item.workflow_status === 'pieces_commandees';
}

/**
 * Statut visé quand une carte est déposée dans une colonne. Un SAV « Devis envoyé » déposé
 * dans « À planifier » passe par l'acceptation du devis (statut `pieces_commandees`,
 * affiché dans « À planifier »).
 * @param {{ workflow_status?: string }} item
 * @param {string} colonne  colonne de dépôt
 * @returns {string}
 */
export function statutViseParDepot(item, colonne) {
  if (colonne === 'a_planifier' && item?.workflow_status === 'devis_envoye') return 'pieces_commandees';
  return colonne;
}

/**
 * Statut d'une carte SAV quand ses pièces sont notées « Reçu » : une carte qui attendait
 * (demande, devis envoyé, pièces commandées) devient « À planifier ». Une carte déjà planifiée,
 * réalisée ou encaissée ne bouge pas — sinon le RDV posé resterait au planning avec une carte
 * revenue « À planifier » (vécu LENDRIN, 2026-11-25).
 * @param {{ workflow_status?: (string|null) } | null | undefined} item
 * @returns {string | null} statut à écrire, null = rien à changer
 */
export function statutApresPiecesRecues(item) {
  return ['demande', 'devis_envoye', 'pieces_commandees'].includes(item?.workflow_status) ? 'a_planifier' : null;
}

/**
 * Statut d'une carte SAV au moment où on lui ajoute l'entretien : une demande pas encore
 * traitée devient « À planifier » (le passage est décidé) ; tout autre statut est gardé.
 * @param {{ workflow_status?: (string|null) } | null | undefined} item
 * @returns {string | null} statut à écrire, null = rien à changer
 */
export function statutApresAjoutEntretien(item) {
  return item?.workflow_status === 'demande' ? 'a_planifier' : null;
}

/**
 * Carte SAV avec entretien dont le devis n'est pas tranché : côté Entretiens elle est dans
 * « À planifier » et doit pouvoir se planifier, ce que les transitions du SAV ne prévoient pas.
 * @param {{ intervention_type?: string, includes_entretien?: (boolean|null), workflow_status?: string } | null | undefined} item
 * @returns {boolean}
 */
export function planifiableAvecEntretien(item) {
  return !!item && item.intervention_type === 'sav' && !!item.includes_entretien
    && ['demande', 'devis_envoye'].includes(item.workflow_status);
}

/** Avancées d'un SAV qui ne sont pas des gestes : le statut y suit les pièces et le devis. */
const AVANCEES_AU_MENU_SAV = ['a_planifier', 'pieces_commandees'];

/**
 * Pied de la fiche : ce qui reste un bouton, ce qui va au menu « … » (Eric 2026-12-12 :
 * « toutes les étapes sont un peu lourdes »). Boutons = les gestes qui font avancer le
 * travail (Planifier, Réalisé, Encaissé) ; menu = les retours en arrière et, pour un SAV,
 * les changements de statut que les pièces et le devis font déjà tout seuls.
 * Écartés comme avant : « Réalisé » d'un entretien (le certificat le fait), l'avancée
 * « Devis envoyé » d'un SAV (le devis le fait).
 * @param {object} p
 * @param {'sav'|'entretien'} p.type
 * @param {string} p.statut  statut réel de la carte
 * @param {string[]} p.transitions  statuts atteignables (`getTransitions`)
 * @param {string[]} p.ordre  statuts dans l'ordre du registre des colonnes
 * Une carte « Pièces commandées » est DÉJÀ affichée dans « À planifier » : on ne propose pas
 * d'y « passer » (recette 2026-12-12, D11). Le même changement de statut se dit pour ce qu'il
 * fait : `sansPieces` = aucune pièce à attendre, la bande n'est plus hachurée.
 * @returns {{ boutons: string[], menu: Array<{ statut: string, retour: boolean, sansPieces?: boolean }> }}
 */
export function gestesDeFiche({ type, statut, transitions = [], ordre = [] }) {
  const rang = (s) => ordre.indexOf(s);
  const ici = Math.max(0, rang(statut));
  const boutons = [];
  const menu = [];
  for (const t of transitions) {
    const r = rang(t);
    if (r !== -1 && r < ici) { menu.push({ statut: t, retour: true }); continue; }
    if (type === 'entretien' && t === 'realise') continue;
    if (type === 'sav' && t === 'devis_envoye') continue;
    if (r === ici) continue;
    if (type === 'sav' && statut === 'pieces_commandees' && t === 'a_planifier') {
      menu.push({ statut: t, retour: false, sansPieces: true });
      continue;
    }
    if (type === 'sav' && AVANCEES_AU_MENU_SAV.includes(t)) menu.push({ statut: t, retour: false });
    else boutons.push(t);
  }
  return { boutons, menu };
}

const ETATS_FICHE = {
  demande: { libelle: 'Demande à traiter', ton: 'attente' },
  devis_envoye: { libelle: 'Devis envoyé', ton: 'attente', motif: 'accord du client attendu' },
  pieces_commandees: { libelle: 'À planifier', ton: 'info' },
  demande_contrat: { libelle: 'Demande de contrat', ton: 'attente', motif: 'contrat à signer' },
  a_planifier: { libelle: 'À planifier', ton: 'info' },
  planifie: { libelle: 'Planifié', ton: 'info' },
  realise: { libelle: 'Réalisé', ton: 'ok' },
  facture: { libelle: 'Encaissé', ton: 'neutre' },
};

/**
 * État d'une carte écrit en toutes lettres pour l'en-tête de la fiche (recette 2026-12-12, D1 :
 * un point de couleur seul, rouge pour une carte « À planifier »). Le libellé est celui de la
 * colonne où la carte est affichée ; le motif dit ce qu'on attend.
 * @param {{ intervention_type?: string, workflow_status?: (string|null), parts_order_status?: (string|null) } | null | undefined} item
 * @returns {{ libelle: string, ton: 'neutre'|'info'|'ok'|'attente'|'alerte', motif: string | null } | null}
 */
export function etatDeFiche(item) {
  const base = ETATS_FICHE[item?.workflow_status];
  if (!base) return null;
  let motif = base.motif || null;
  let { ton } = base;
  if (piecesEnAttente(item)) {
    motif = item.parts_order_status === 'commande' ? 'pièces commandées, pas encore reçues' : 'pièces à commander';
    ton = 'attente';
  }
  return { libelle: base.libelle, ton, motif };
}

/**
 * Ce qui attend dans le SAV, pour le sous-titre de la page : cartes du kanban SAV seulement.
 * @param {Array<object> | null | undefined} items  toutes les cartes (entretiens compris)
 * @returns {{ demandes: number, devis: number, aPlanifier: number, planifies: number }}
 */
export function resumeSav(items) {
  const resume = { demandes: 0, devis: 0, aPlanifier: 0, planifies: 0 };
  const cle = { demande: 'demandes', devis_envoye: 'devis', a_planifier: 'aPlanifier', planifie: 'planifies' };
  (items || []).forEach((item) => {
    if (zoneDeCarte(item) !== 'sav') return;
    const compteur = cle[colonneDeCarte(item, 'sav')];
    if (compteur) resume[compteur] += 1;
  });
  return resume;
}

/**
 * Ce qu'on attend sur la carte, en mots (pièces, accord du devis) ; null = rien.
 * @param {object | null | undefined} item
 * @returns {string | null}
 */
export function motifAttente(item) {
  return etatDeFiche(item)?.motif ?? null;
}

/** Devis fléché de référence : le plus récent non refusé (même règle que `devisDeReference`). */
function devisFleche(item) {
  const quotes = Array.isArray(item?.sav_quotes) ? item.sav_quotes : [];
  const tries = [...quotes].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return tries.find((q) => q.status !== 'refuse') || null;
}

/**
 * Prochaine action d'une demande SAV, lue par la fiche (bandeau) et la carte (ligne du bas).
 * `geste` = le seul bouton principal de la fiche : `planifier`, `pieces` (noter la commande, ou
 * dire qu'il n'y a rien à commander), `pieces_recues`, `realise`, `facture`, `envoyer_devis` (ouvre
 * la fenêtre du devis `devisId`, où il s'envoie au client) ; null = rien à
 * cliquer ici (on attend, ou le geste se fait ailleurs : ligne du devis, carte).
 * @param {object | null | undefined} item
 * `court` = la même chose en un ou deux mots, pour la carte (Eric 2026-12-12 : « Devis, RDV… pas de blabla »).
 * @returns {{ cle: string, libelle: string, court: string, geste: string | null, attente: boolean, devisId?: string } | null}
 */
export function prochaineAction(item) {
  if (!item || item.intervention_type !== 'sav') return null;
  const statut = item.workflow_status;
  const projet = item.projet?.etat;
  if ((projet === 'chantier' || projet === 'en_cours') && !['realise', 'facture'].includes(statut)) {
    return { cle: 'projet', libelle: 'Suivre le projet dans Leads', court: 'Leads', geste: null, attente: true };
  }
  const pieces = item.parts_order_status || null;
  const planifier = { cle: 'planifier', libelle: 'Poser un RDV', court: 'RDV', geste: 'planifier', attente: false };
  const attendrePieces = { cle: 'attendre_pieces', libelle: 'Attendre les pièces', court: 'Attente pièces', geste: 'pieces_recues', attente: true };
  switch (statut) {
    case 'demande': {
      const devis = devisFleche(item);
      if (devis && (!devis.status || devis.status === 'brouillon')) {
        return { cle: 'envoyer_devis', libelle: 'Envoyer le devis au client', court: 'Envoyer devis', geste: 'envoyer_devis', attente: false, devisId: devis.id };
      }
      if (pieces === 'commande') return attendrePieces;
      return { cle: 'traiter', libelle: 'Faire un devis, ou poser un RDV', court: 'Devis ou RDV', geste: 'planifier', attente: false };
    }
    case 'devis_envoye':
      return { cle: 'attendre_accord', libelle: 'Attendre l’accord du client', court: 'Attente accord', geste: null, attente: true };
    case 'pieces_commandees':
      if (pieces === 'commande') return attendrePieces;
      if (pieces === 'recu') return planifier;
      return { cle: 'commander_pieces', libelle: 'Commander les pièces', court: 'Commander pièces', geste: 'pieces', attente: false };
    case 'a_planifier':
      return pieces === 'commande' ? attendrePieces : planifier;
    case 'planifie':
      return { cle: 'intervenir', libelle: 'Noter l’intervention une fois faite', court: 'Intervention', geste: 'realise', attente: false };
    case 'realise':
      return item.invoice_id || item.invoiced_at
        ? { cle: 'encaisser', libelle: 'Encaisser', court: 'Encaisser', geste: 'facture', attente: false }
        : { cle: 'facturer', libelle: 'Facturer', court: 'Facturer', geste: null, attente: false };
    default:
      return null;
  }
}

const STATUTS_EN_ATTENTE = ['demande', 'devis_envoye', 'pieces_commandees', 'a_planifier'];

/**
 * Depuis combien de jours une demande pas encore planifiée attend (depuis sa création) ;
 * null = sans objet (planifiée, réalisée) ou date inconnue.
 * @param {{ workflow_status?: (string|null), created_at?: (string|null) } | null | undefined} item
 * @param {Date} [maintenant]
 * @returns {number | null}
 */
export function joursDAttente(item, maintenant = new Date()) {
  if (!item?.created_at || !STATUTS_EN_ATTENTE.includes(item.workflow_status)) return null;
  const debut = new Date(item.created_at);
  if (Number.isNaN(debut.getTime())) return null;
  const jour = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.max(0, Math.round((jour(maintenant) - jour(debut)) / 86400000));
}

/** « depuis 17 j », « depuis hier », « aujourd'hui » ; null si sans objet. */
export function libelleAttente(jours) {
  if (jours == null) return null;
  if (jours === 0) return 'aujourd’hui';
  if (jours === 1) return 'depuis hier';
  return `depuis ${jours} j`;
}

const ETAPES_SAV = [
  { cle: 'demande', libelle: 'Demande' },
  { cle: 'devis_envoye', libelle: 'Devis' },
  { cle: 'a_planifier', libelle: 'À planifier' },
  { cle: 'planifie', libelle: 'Planifié' },
  { cle: 'realise', libelle: 'Réalisé' },
];

/**
 * Étapes d'une demande SAV pour l'en-tête de la fiche (mêmes mots que les colonnes).
 * @param {{ intervention_type?: string, workflow_status?: (string|null) } | null | undefined} item
 * @returns {Array<{ cle: string, numero: number, libelle: string, etat: 'passee'|'en_cours'|'a_venir' }>}
 */
export function etapesDeFiche(item) {
  if (!item || item.intervention_type !== 'sav') return [];
  const statut = item.workflow_status === 'pieces_commandees' ? 'a_planifier' : item.workflow_status;
  const ici = statut === 'facture' ? ETAPES_SAV.length : ETAPES_SAV.findIndex((e) => e.cle === statut);
  if (ici === -1) return [];
  return ETAPES_SAV.map((e, i) => ({
    ...e, numero: i + 1, etat: i < ici ? 'passee' : i === ici ? 'en_cours' : 'a_venir',
  }));
}

/**
 * Bloc « Chiffrage » de la fiche SAV : quelles sections sont ouvertes à l'arrivée, selon
 * l'étape (les autres sont repliées sur leur résumé d'une ligne).
 * @param {object | null | undefined} item
 * @returns {{ pieces: boolean, devis: boolean, commande: boolean }}
 */
export function sectionsChiffrage(item) {
  const statut = item?.workflow_status;
  return {
    pieces: false, // repliée sur son résumé : la fiche tient sans ascenseur (Eric 2026-12-12)
    devis: statut === 'demande' || statut === 'devis_envoye',
    commande: piecesEnAttente(item),
  };
}

const LIBELLES_DEVIS = {
  brouillon: 'brouillon', envoye: 'envoyé', accepte: 'accepté', refuse: 'refusé', expire: 'expiré',
};

/**
 * Résumé d'une ligne de chaque section du bloc « Chiffrage ». `nbPieces` inconnu (null) ⇒ pas
 * de résumé des pièces, jamais « aucune ».
 * @param {object | null | undefined} item
 * @param {{ nbPieces?: (number|null) }} [contexte]
 * @returns {{ pieces: string | null, devis: string, commande: string }}
 */
export function resumesChiffrage(item, { nbPieces = null } = {}) {
  const pieces = nbPieces == null ? null
    : nbPieces === 0 ? 'Aucune pièce identifiée'
      : `${nbPieces} pièce${nbPieces > 1 ? 's' : ''} identifiée${nbPieces > 1 ? 's' : ''}`;
  const fleche = devisFleche(item);
  const nbDevis = Array.isArray(item?.sav_quotes) ? item.sav_quotes.length : 0;
  let devis = 'Aucun devis';
  if (fleche) devis = `${fleche.quote_number || 'Devis'} · ${LIBELLES_DEVIS[fleche.status] || fleche.status || 'brouillon'}`;
  else if (nbDevis > 0) devis = nbDevis > 1 ? 'Devis refusés' : 'Devis refusé';
  else if (item?.devis_status) devis = `Devis hors de l’outil · ${LIBELLES_DEVIS[item.devis_status] || item.devis_status}`;
  else if (Number(item?.devis_amount) > 0) devis = 'Devis hors de l’outil';
  const commande = item?.parts_order_status === 'recu' ? 'Pièces reçues'
    : item?.parts_order_status === 'commande' ? 'Pièces commandées, pas encore reçues'
      : item?.workflow_status === 'pieces_commandees' ? 'Pièces à commander' : 'Rien de noté';
  return { pieces, devis, commande };
}

/** Origines d'une demande SAV (`interventions.sav_origin`, texte libre en base). */
export const ORIGINES_SAV = [
  { value: 'appel_client', label: 'Appel du client' },
  { value: 'entretien', label: 'Constaté en entretien' },
  { value: 'autre', label: 'Autre' },
];

/** Libellé d'une origine ; null quand elle n'est pas renseignée (jamais une origine supposée). */
export function libelleOrigine(valeur) {
  if (!valeur) return null;
  return ORIGINES_SAV.find((o) => o.value === valeur)?.label || valeur;
}
