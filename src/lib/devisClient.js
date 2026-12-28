/**
 * devisClient.js — à qui le devis s'adresse : la société et son contact (module pur).
 * ============================================================================
 * Un devis fait à une société la nomme en premier, puis son contact (demande de Kevin, 2026-12-28 : un devis
 * à une SCI ne montrait que le nom de la gérante). Même règle que la fiche client (clientDisplayName.js) : la
 * société d'une fiche de particulier ne compte pas, ce champ y est souvent un nom recopié.
 * Devis enregistré : la vue `majordhome_quotes` décide et rend `client_company_name` (migration 20270107_1).
 * Devis en cours de saisie : `societeDuLead` applique la même règle au lead.
 * Testé : scripts/devis-client.test.mjs.
 * ============================================================================
 */

const texte = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const memeNom = (a, b) => texte(a).toLocaleLowerCase('fr-FR') === texte(b).toLocaleLowerCase('fr-FR');

/**
 * Société d'un lead, vide s'il s'adresse à un particulier. Un lead relié à une fiche suit son nom affiché : si
 * la fiche ne porte pas cette société, c'est une fiche de particulier (ou une autre société), elle fait foi.
 * @param {{ company_name?: string|null, client_display_name?: string|null }|null|undefined} lead
 * @returns {string}
 */
export function societeDuLead(lead) {
  const societe = texte(lead?.company_name);
  const fiche = texte(lead?.client_display_name);
  return fiche && !memeNom(fiche, societe) ? '' : societe;
}

/**
 * Contact à écrire sous la société. Vide pour un particulier (il est déjà le nom du client) et quand la fiche
 * répète la société à la place du nom.
 * @param {{ client_company_name?: string|null, client_first_name?: string|null, client_last_name?: string|null }|null|undefined} quote
 * @returns {string}
 */
export function contactDuDevis(quote) {
  const societe = texte(quote?.client_company_name);
  if (!societe) return '';
  const contact = [texte(quote?.client_first_name), texte(quote?.client_last_name)].filter(Boolean).join(' ');
  return memeNom(contact, societe) ? '' : contact;
}
