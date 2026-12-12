// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/savDevis.js — ne pas éditer.
/**
 * savDevis.js — devis d'une carte SAV (module PUR, testé scripts/sav-devis.test.mjs).
 *
 * Un devis créé depuis la fiche SAV est fléché vers la carte (`quotes.intervention_id`,
 * migration 20261109_2) : il reste au client, ne crée aucun lead et n'entre jamais dans le
 * pipeline commercial. La carte lit ses devis à la source (`majordhome_entretien_sav.sav_quotes`) ;
 * `devis_amount` saisi à la main ne sert plus que pour un devis fait hors de l'outil.
 */

/**
 * Devis qui fait foi sur la carte : le plus récent qui n'est pas refusé.
 * @param {Array<{ status?: string, created_at?: string }> | null | undefined} quotes
 * @returns {object | null}
 */
export function devisDeReference(quotes) {
  if (!Array.isArray(quotes) || quotes.length === 0) return null;
  const tries = [...quotes].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return tries.find((q) => q.status !== 'refuse') || null;
}

/**
 * Montant HT du devis affiché sur la carte SAV : devis de référence s'il existe, sinon le
 * montant saisi à la main. Un devis fléché à 0 € vaut 0 (il existe) — on ne retombe pas sur la
 * saisie manuelle, qui daterait d'avant le devis.
 * @param {{ sav_quotes?: Array<object> | null, devis_amount?: number | string | null } | null | undefined} item
 * @returns {number}
 */
export function montantDevisSav(item) {
  const reference = devisDeReference(item?.sav_quotes);
  if (reference) return Number(reference.total_ht) || 0;
  return Number(item?.devis_amount) || 0;
}

/**
 * Le statut de devis se note-t-il à la main sur la carte ? Seulement quand aucun devis
 * Majord'home n'y est fléché (devis fait hors de l'outil, dans Pennylane par exemple). Dès
 * qu'un devis fléché existe, SON statut fait foi : sinon la carte disait « Devis envoyé » avec
 * un devis encore en brouillon (recette 2026-12-12, D9).
 * @param {{ sav_quotes?: Array<object> | null } | null | undefined} item
 * @returns {boolean}
 */
export function devisManuelPermis(item) {
  return !(Array.isArray(item?.sav_quotes) && item.sav_quotes.length > 0);
}

const RANG_DEVIS = { envoye: 1, accepte: 2 };

/**
 * Refus de noter à la main « envoyé » ou « accepté » sur une carte dont le devis fléché n'en
 * est pas là (dépôt d'une carte dans « Devis envoyé » ou « À planifier »). null = rien à refuser.
 * @param {{ sav_quotes?: Array<object> | null } | null | undefined} item
 * @param {'envoye' | 'accepte'} cible
 * @returns {{ numero: string, statut: string } | null} devis qui s'y oppose
 */
export function refusStatutManuel(item, cible) {
  if (devisManuelPermis(item)) return null;
  const reference = devisDeReference(item.sav_quotes);
  if (!reference) return null; // tous refusés : la carte se traite à la main
  if ((RANG_DEVIS[reference.status] || 0) >= (RANG_DEVIS[cible] || 0)) return null;
  return { numero: reference.quote_number || 'Devis', statut: reference.status || 'brouillon' };
}

const STATUT_CARTE = { envoye: 'envoye', accepte: 'accepte', refuse: 'refuse' };

/**
 * Ce qu'un changement de statut du devis fait à la carte SAV — mêmes règles que les boutons
 * Envoyé / Accepté / Refusé de la fiche : envoyé ⇒ colonne « Devis envoyé » (depuis Demande),
 * accepté ⇒ « Pièces commandées » (depuis Demande ou Devis envoyé), refusé ⇒ la carte ne bouge pas.
 * Un brouillon ou un devis expiré ne change rien. Jamais de retour en arrière.
 * `devisDeLaCarte` (facultatif) : tous les devis de la carte `{ id, status, created_at }` ; fourni, l'effet suit
 * le devis de référence après ce changement.
 * @param {{ devis_status?: string | null, workflow_status?: string }} card
 * @param {{ id?: string, status?: string, created_at?: string } | null | undefined} quote
 * @param {Array<{ id?: string, status?: string, created_at?: string }> | null} [devisDeLaCarte]
 * @returns {{ devisStatus: string | null, workflow: string | null }} `null` = rien à écrire
 */
export function effetDevisSurCarte(card, quote, devisDeLaCarte = null) {
  // Carte à plusieurs devis : c'est le devis de RÉFÉRENCE (le plus récent non refusé) qui parle, pas le dernier
  // devis qui a bougé — un devis refusé à côté d'un devis accepté ne rend pas la carte « refusée ». Tous refusés ⇒ refusé.
  let statut = quote?.status;
  if (Array.isArray(devisDeLaCarte) && quote) {
    const liste = devisDeLaCarte.some((d) => d.id === quote.id)
      ? devisDeLaCarte.map((d) => (d.id === quote.id ? { ...d, status: quote.status } : d))
      : [...devisDeLaCarte, quote];
    const reference = devisDeReference(liste);
    statut = reference ? reference.status : 'refuse';
  }
  const cible = STATUT_CARTE[statut] || null;
  if (!cible || !card) return { devisStatus: null, workflow: null };
  let workflow = null;
  if (cible === 'envoye' && card.workflow_status === 'demande') workflow = 'devis_envoye';
  if (cible === 'accepte' && ['demande', 'devis_envoye'].includes(card.workflow_status)) workflow = 'pieces_commandees';
  return { devisStatus: card.devis_status === cible ? null : cible, workflow };
}

/**
 * Objet « lead » attendu par la fenêtre de devis, construit depuis la carte SAV. Pas d'`id` :
 * aucun lead n'existe ni n'est créé, le devis part sur le client.
 * @param {object} item carte SAV (ligne de `majordhome_entretien_sav`)
 * @returns {object}
 */
export function leadDepuisCarteSav(item) {
  const nomComplet = item?.client_name || '';
  return {
    id: null,
    client_id: item?.client_id || null,
    first_name: item?.client_first_name || '',
    last_name: item?.client_last_name || (item?.client_first_name ? '' : nomComplet),
    address: item?.client_address || '',
    postal_code: item?.client_postal_code || '',
    city: item?.client_city || '',
    phone: item?.client_phone || '',
    email: item?.client_email || '',
    project_family_key: 'sav', // famille « Dépannage / SAV » présélectionnée (familleDuLead), ignorée si désactivée
  };
}

/**
 * Gestes offerts sur la ligne d'un devis dans la fiche SAV : envoyer ou renvoyer, modifier, ouvrir le PDF
 * archivé. Un devis qui porte une réponse (ou déjà accepté / refusé) est figé. `accord` : l'enregistrement
 * de l'envoi, `null` = jamais envoyé, `undefined` = inconnu (chargement, échec) ⇒ aucun geste proposé.
 * @param {{ quote: { status?: string|null }, accord: object|null|undefined, peutModifier: boolean }} p
 * `pdf.signe` : c'est le devis signé (PDF envoyé + page d'accord) qui est attendu ; `chemin` est alors le
 * devis signé s'il est déjà archivé, sinon le PDF de l'envoi en repli (le devis signé se fabrique à la demande).
 * @returns {{ envoyer: 'Envoyer'|'Renvoyer'|null, modifier: boolean, noter: boolean, pdf: { chemin: string, libelle: string, signe: boolean } | null }}
 */
/**
 * Le PDF à proposer pour un devis envoyé : « Devis accepté » (signé) après un accord donné en ligne,
 * « Devis envoyé » sinon (en attente, refusé, ou accord noté par le bureau : rien n'a été signé).
 * @param {object | null | undefined} accord
 * @returns {{ chemin: string, libelle: string, signe: boolean } | null}
 */
export function pdfDeLAccord(accord) {
  const chemin = accord?.accord_pdf_path || accord?.pdf_path;
  if (!chemin) return null;
  const signe = accord.reponse === 'accepte' && accord.origine === 'client_en_ligne';
  return { chemin: signe ? chemin : accord.pdf_path || chemin, libelle: signe ? 'Devis accepté' : 'Devis envoyé', signe };
}

export function gestesLigneDevis({ quote, accord, peutModifier }) {
  if (accord === undefined) return { envoyer: null, modifier: false, noter: false, pdf: null };
  const statut = quote?.status || 'brouillon';
  const enCours = !accord?.reponse && (statut === 'brouillon' || statut === 'envoye');
  const pdf = pdfDeLAccord(accord);
  const ouvert = enCours && peutModifier === true;
  // `noter` : la réponse du client reçue autrement (téléphone, papier…), notée par le bureau avec son motif.
  return { envoyer: ouvert ? (accord?.pdf_path ? 'Renvoyer' : 'Envoyer') : null, modifier: ouvert, noter: ouvert, pdf };
}

