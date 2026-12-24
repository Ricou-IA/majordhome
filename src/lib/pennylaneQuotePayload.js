// src/lib/pennylaneQuotePayload.js
// Corps du POST /quotes de l'API Pennylane v2 depuis un devis Arpet — module PUR, testé
// (scripts/pennylane-quote-payload.test.mjs). Le schéma Pennylane est STRICT (additionalProperties: false partout) :
// une propriété en trop refuse le devis entier (incident 2026-10-25 : sections envoyées en { label }).
//   - section : { title, rank } — rank entier unique, de 1 en 1 ; une ligne s'y range par section_rank = rank
//   - ligne standard : label, quantity (NOMBRE), raw_currency_unit_price (chaîne HT avant remise), unit, vat_rate,
//     ledger_account_id?, description? (= description libre + caractéristiques, une par ligne), section_rank?, discount? { type: 'relative' | 'absolute', value }
//   - remise globale : discount { type, value }. Pennylane l'applique à TOUTES les lignes : avec une prime CEE, que la
//     remise ne touche pas, elle est reportée sur chaque ligne de travaux (remiseSansPrime)
// Un chapitre sans ligne n'est pas envoyé (même règle que le PDF).
// Un chapitre à prix masqués (hide_prices sur son titre) part en UNE ligne : libellé = titre du chapitre, quantité 1,
// prix = total HT du chapitre (remises de ligne comprises), articles listés en description « désignation ·
// fournisseur · référence » (Eric, 2026-10-27 — Pennylane n'a pas de prix masqués par chapitre). Une ligne par taux
// de TVA si le chapitre en mélange plusieurs.
// Un chapitre en kit (kit_label sur son titre, Eric 2026-12-14) part de la même façon, au libellé du KIT et SANS la
// liste des articles : le client ne doit lire que le kit.

import { estLigneAide, remiseCumulee } from './devisCalculs.js';
import { resolveLedgerAccountId } from './entretienInvoiceModel.js';

/** Taux de TVA Arpet → code Pennylane. */
export const TVA_MAPPING = Object.freeze({ 20: 'FR_200', 10: 'FR_100', 5.5: 'FR_55', 0: 'exempt' });

/** Unité Arpet → unité Pennylane. */
export const UNIT_MAPPING = Object.freeze({ 'pièce': 'piece', h: 'hour', forfait: 'flat_rate', ml: 'meter', 'm²': 'square_meter' });

const montant = (v) => String((Number(v) || 0).toFixed(2));
// quatre décimales seulement si une remise cumulée en a besoin (même précision que les factures, entretienInvoiceModel.js)
const pourcentage = (v) => (Math.abs(v * 100 - Math.round(v * 100)) < 1e-9 ? montant(v) : v.toFixed(4).replace(/0+$/, ''));

/** Description Pennylane d'une ligne : texte libre puis caractéristiques figées, une par ligne ; '' si rien. */
function descriptionPennylane(line) {
  const caracs = Array.isArray(line.caracteristiques) ? line.caracteristiques : [];
  return [line.description, ...caracs].filter(Boolean).join('\n');
}

function dateIso(d) {
  return d.toISOString().split('T')[0];
}

const r2 = (v) => Math.round(v * 100) / 100;
const fmtQte = (q) => String(Number.isInteger(q) ? q : r2(q)).replace('.', ',');

/** Total HT d'une ligne après sa remise, même arrondi que computeLineTotals (devisCalculs). */
function ligneTotalHt(l) {
  const remise = Math.min(100, Math.max(0, Number(l.discount_percent) || 0));
  return r2((parseFloat(l.quantity) || 0) * (parseFloat(l.unit_price_ht) || 0) * (1 - remise / 100));
}

/** Une ligne d'article dans la description du chapitre regroupé : « 7 × DÉSIGNATION · fournisseur · référence ». */
function ligneDetail(l) {
  const qte = parseFloat(l.quantity) || 0;
  const unite = l.unit || 'pièce';
  const prefixe = qte === 1 ? '' : unite === 'pièce' ? `${fmtQte(qte)} × ` : `${fmtQte(qte)} ${unite} · `;
  return [prefixe + String(l.designation || '').trim(), l.supplier_name, l.reference].filter((x) => x && String(x).trim()).join(' · ');
}

/**
 * Regroupe chaque chapitre à prix masqués ou en kit en une ligne (par taux de TVA) ; les autres lignes sont rendues telles
 * quelles, dans l'ordre. Exportée pour les tests et pour l'écran (dire quels chapitres partent regroupés).
 * @param {Array<object>} lines lignes ordonnées, titres de chapitre compris
 * @returns {Array<object>}
 */
export function regrouperChapitresPrixMasques(lines) {
  const out = [];
  let groupe = null; // { titre, kit, lignes[] } du chapitre regroupé en cours (prix masqués ou kit)

  const fermer = () => {
    if (!groupe) return;
    const parTaux = new Map();
    for (const l of groupe.lignes) {
      const taux = Number(l.tva_rate) || 0;
      if (!parTaux.has(taux)) parTaux.set(taux, []);
      parTaux.get(taux).push(l);
    }
    for (const [taux, ls] of parTaux) {
      const comptes = new Set(ls.map((l) => l.ledger_account_pl_id || null));
      out.push({
        line_type: 'product',
        designation: parTaux.size > 1 ? `${groupe.titre} (TVA ${fmtQte(taux)} %)` : groupe.titre,
        description: groupe.kit ? '' : ls.map(ligneDetail).join('\n'),
        caracteristiques: [],
        quantity: 1,
        unit: 'pièce',
        unit_price_ht: r2(ls.reduce((acc, l) => acc + ligneTotalHt(l), 0)),
        tva_rate: taux,
        discount_percent: 0,
        ledger_account_pl_id: comptes.size === 1 ? [...comptes][0] : null,
      });
    }
    groupe = null;
  };

  for (const line of lines || []) {
    if (line.line_type === 'section_title') {
      fermer();
      out.push(line);
      const kit = String(line.kit_label ?? '').trim();
      if (kit) groupe = { titre: kit, kit: true, lignes: [] };
      else if (line.hide_prices === true) groupe = { titre: String(line.designation || '').trim(), kit: false, lignes: [] };
      continue;
    }
    if (groupe) groupe.lignes.push(line);
    else out.push(line);
  }
  fermer();
  return out;
}

/**
 * Pose sur la ligne de prime CEE le compte de vente réglé par l'entreprise (`ledger_accounts.aide`), dans sa déclinaison
 * sans TVA. Un compte déjà porté par la ligne est respecté. Compte absent de Pennylane : `introuvable`, la ligne part
 * sans compte et l'écran le dit (jamais le numéro à la place de l'identifiant).
 * @param {Array<any>} lines
 * @param {{ numero?: string|number|null, catalog?: Array<{ id: number|string, number: string, vatRate?: string }> }} p
 *   `catalog` = `getLedgerAccounts()`
 * @returns {{ lignes: Array<any>, introuvable: boolean }}
 */
export function poserCompteAide(lines, { numero, catalog } = {}) {
  const aPoser = (l) => estLigneAide(l) && !l.ledger_account_pl_id;
  if (!numero || !(lines || []).some(aPoser)) return { lignes: lines, introuvable: false };
  const id = catalog?.length ? resolveLedgerAccountId(catalog, numero, TVA_MAPPING[0]) : null;
  if (id == null) return { lignes: lines, introuvable: true };
  return { lignes: lines.map((l) => (aPoser(l) ? { ...l, ledger_account_pl_id: id } : l)), introuvable: false };
}

/**
 * Remise globale à envoyer, et lignes à envoyer avec elle. Un devis avec prime CEE part sans remise globale : elle est
 * réunie à la remise de chaque ligne de travaux, avant le regroupement des chapitres (la prime n'y serait plus reconnue).
 */
function remiseSansPrime(quote, lines) {
  const globale = Number(quote.global_discount_percent) || 0;
  if (!(globale > 0) || !(lines || []).some(estLigneAide)) return { globale, lignes: lines };
  return {
    globale: 0,
    lignes: lines.map((l) => (l.line_type === 'section_title' || estLigneAide(l) ? l : { ...l, discount_percent: remiseCumulee(l.discount_percent, globale) })),
  };
}

/**
 * @param {{ id: string, subject?: string, validity_days?: number, global_discount_percent?: number }} quote
 * @param {Array<{ line_type: string, designation: string, description?: string, caracteristiques?: string[], quantity: unknown, unit?: string,
 *   unit_price_ht: unknown, tva_rate: unknown, discount_percent?: unknown, ledger_account_pl_id?: number | null }>} lines
 *   lignes ordonnées (sort_order), titres de chapitre compris
 * @param {number} customerId id du client Pennylane
 * @param {Date} [now]
 * @returns {Record<string, any>}
 */
export function buildPennylaneQuotePayload(quote, lines, customerId, now = new Date()) {
  // chapitres non vides seulement, numérotés de 1 en 1 dans l'ordre du devis
  const sections = [];
  const invoiceLines = [];
  let titreEnAttente = null; // titre rencontré, pas encore de ligne dessous
  let rangCourant = null;
  const { globale, lignes } = remiseSansPrime(quote, lines);

  for (const line of regrouperChapitresPrixMasques(lignes)) {
    if (line.line_type === 'section_title') {
      titreEnAttente = String(line.designation || '').trim();
      rangCourant = null;
      continue;
    }
    if (titreEnAttente != null && rangCourant == null) {
      sections.push({ title: titreEnAttente, rank: sections.length + 1 });
      rangCourant = sections.length;
    }
    const l = {
      label: line.designation,
      quantity: Number(line.quantity) || 1,
      raw_currency_unit_price: montant(line.unit_price_ht),
      unit: UNIT_MAPPING[line.unit] || 'piece',
      vat_rate: TVA_MAPPING[Number(line.tva_rate)] || 'FR_200',
    };
    if (line.ledger_account_pl_id) l.ledger_account_id = Number(line.ledger_account_pl_id);
    const description = descriptionPennylane(line);
    if (description) l.description = description;
    if (rangCourant != null) l.section_rank = rangCourant;
    const remise = Number(line.discount_percent) || 0;
    if (remise > 0) l.discount = { type: 'relative', value: pourcentage(remise) };
    invoiceLines.push(l);
  }

  const echeance = new Date(now);
  echeance.setDate(echeance.getDate() + (Number(quote.validity_days) || 30));

  const result = {
    customer_id: customerId,
    date: dateIso(now),
    deadline: dateIso(echeance),
    currency: 'EUR',
    language: 'fr_FR',
    external_reference: quote.id,
    pdf_invoice_subject: quote.subject || 'Devis',
  };
  if (sections.length) result.invoice_line_sections = sections;
  if (invoiceLines.length) result.invoice_lines = invoiceLines;
  if (globale > 0) result.discount = { type: 'relative', value: montant(globale) };
  return result;
}

const cleTitre = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/**
 * Corps du PUT /quotes/{id} (renvoi d'un devis modifié). Schéma Pennylane : lignes en { create, update, delete },
 * AUCUN champ de sections (on ne peut ni créer ni renommer une section d'un devis existant). On supprime toutes les
 * anciennes lignes et on recrée les nouvelles dans l'ordre du devis ; chaque ligne se range dans la section existante
 * de même titre (casse et accents ignorés). Un chapitre sans section correspondante part sans section : il est
 * renvoyé dans `sansSection` pour que l'écran le dise. Remise globale toujours envoyée (0 pour la retirer).
 * @param {{ id: string, subject?: string, validity_days?: number, global_discount_percent?: number }} quote
 * @param {Array<object>} lines lignes ordonnées, titres de chapitre compris
 * @param {number} customerId
 * @param {{ lineIds: number[], sections: Array<{ rank: number, title?: string, label?: string }> }} existant
 * @param {Date} [now]
 * @returns {{ payload: Record<string, any>, sansSection: string[] }}
 */
export function buildPennylaneQuoteUpdatePayload(quote, lines, customerId, existant, now = new Date()) {
  const rangs = new Map((existant?.sections || []).map((s) => [cleTitre(s.title ?? s.label), Number(s.rank)]));
  const sansSection = [];
  const create = [];
  let titre = null;
  const { globale, lignes } = remiseSansPrime(quote, lines);
  for (const line of regrouperChapitresPrixMasques(lignes)) {
    if (line.line_type === 'section_title') { titre = String(line.designation || '').trim(); continue; }
    const l = {
      label: line.designation,
      quantity: Number(line.quantity) || 1,
      raw_currency_unit_price: montant(line.unit_price_ht),
      unit: UNIT_MAPPING[line.unit] || 'piece',
      vat_rate: TVA_MAPPING[Number(line.tva_rate)] || 'FR_200',
    };
    if (line.ledger_account_pl_id) l.ledger_account_id = Number(line.ledger_account_pl_id);
    const description = descriptionPennylane(line);
    if (description) l.description = description;
    if (titre != null) {
      const rang = rangs.get(cleTitre(titre));
      if (rang) l.section_rank = rang;
      else if (!sansSection.includes(titre)) sansSection.push(titre);
    }
    const remise = Number(line.discount_percent) || 0;
    if (remise > 0) l.discount = { type: 'relative', value: pourcentage(remise) };
    create.push(l);
  }
  const echeance = new Date(now);
  echeance.setDate(echeance.getDate() + (Number(quote.validity_days) || 30));
  return {
    payload: {
      customer_id: customerId,
      deadline: dateIso(echeance),
      pdf_invoice_subject: quote.subject || 'Devis',
      external_reference: quote.id,
      discount: { type: 'relative', value: montant(globale) },
      invoice_lines: { delete: (existant?.lineIds || []).map((id) => ({ id })), create },
    },
    sansSection,
  };
}
