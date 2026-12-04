// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/contexteClient.js — ne pas éditer.
// src/lib/documents/contexteClient.js — ce que la question à la documentation envoie au modèle sur un client
// (module PUR, copié pour Deno). COLONNES_CONTEXTE est la SEULE liste des colonnes lues et écrites dans le texte :
// ni nom, ni adresse, ni téléphone, ni e-mail, ni prix d'achat, ni marge, ni note interne. L'edge lit ces colonnes
// au jeton de la personne ; ce module n'écrit que ces colonnes, même si les données en portent d'autres.

export const CONTEXTE_MAX = 6000; // caractères
export const CHAMP_MAX = 400; // par champ libre
export const INTERVENTIONS_MAX = 10;
export const DEVIS_MAX = 10;
export const LIGNES_DEVIS_MAX = 40;

const geler = (o) => Object.freeze(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Object.freeze(v)])));

export const COLONNES_CONTEXTE = geler({
  appareils: ['id', 'category', 'brand', 'model', 'serial_number', 'installation_year', 'install_date', 'equipment_model_id'],
  modeles: ['id', 'brand', 'name', 'reference'],
  contrat: ['status', 'frequency', 'maintenance_month', 'next_maintenance_date'],
  interventions: ['intervention_type', 'scheduled_date', 'report_date', 'status', 'workflow_status', 'sav_description', 'work_performed', 'created_at'],
  devisPennylane: ['quote_number', 'pdf_invoice_subject', 'status', 'quote_date', 'amount_ht', 'amount_ttc'],
  devisNatifs: ['id', 'quote_number', 'status', 'subject', 'total_ht', 'total_ttc', 'created_at'],
  lignesDevis: ['quote_id', 'sort_order', 'line_type', 'designation', 'reference', 'quantity', 'unit', 'unit_price_ht', 'total_ht'],
});

const MENTION_TRONQUEE = '(fiche tronquée)';
// Caractères de contrôle, sauf tabulation et retours à la ligne (ramenés à une espace ensuite).
// eslint-disable-next-line no-control-regex
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** @param {unknown} liste @returns {Array<Record<string, unknown>>} */
const lignesDe = (liste) => (Array.isArray(liste) ? liste.filter((x) => x && typeof x === 'object') : []);

/** Ne garde d'une ligne que les colonnes autorisées de sa partie. */
const filtrer = (ligne, colonnes) => Object.fromEntries(colonnes.filter((c) => Object.hasOwn(ligne, c)).map((c) => [c, ligne[c]]));

/** @param {unknown} v @returns {string} */
function propre(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(CONTROLE, '').replace(/\s+/g, ' ').trim();
}

/** Jour d'une date ISO, sinon la valeur telle quelle. @param {unknown} v @returns {string} */
function jour(v) {
  const s = propre(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

/**
 * Texte du contexte du client. Toute entrée absente ou nulle = partie non lue (droit manquant, lecture en échec) :
 * elle n'apparaît pas. `tronque` est vrai dès qu'un champ libre, une liste ou le texte entier a été coupé.
 * @param {{ appareils?: unknown, modeles?: unknown, contrat?: unknown, interventions?: unknown, devisPennylane?: unknown, devisNatifs?: unknown, lignesDevis?: unknown }} [parties]
 * @returns {{ texte: string, vide: boolean, tronque: boolean }}
 */
export function construireContexteClient(parties) {
  const p = parties && typeof parties === 'object' ? parties : {};
  let tronque = false;
  /** Champ libre : nettoyé, coupé à CHAMP_MAX. */
  const champ = (v) => {
    const s = propre(v);
    if (s.length <= CHAMP_MAX) return s;
    tronque = true;
    return `${s.slice(0, CHAMP_MAX - 1).trimEnd()}…`;
  };
  const borner = (liste, max) => {
    if (liste.length > max) tronque = true;
    return liste.slice(0, max);
  };
  /** @type {string[][]} */
  const sections = [];

  // Appareils, avec la fiche de modèle rattachée.
  const modeles = new Map(lignesDe(p.modeles).map((m) => filtrer(m, COLONNES_CONTEXTE.modeles)).map((m) => [m.id, m]));
  const appareils = lignesDe(p.appareils).map((a) => filtrer(a, COLONNES_CONTEXTE.appareils));
  if (appareils.length) {
    const lignes = ['Appareils'];
    for (const a of appareils) {
      const morceaux = [[champ(a.category), champ(a.brand), champ(a.model)].filter(Boolean).join(' ') || 'Appareil'];
      const m = a.equipment_model_id ? modeles.get(a.equipment_model_id) : null;
      if (m) {
        const nom = [champ(m.brand), champ(m.name)].filter(Boolean).join(' ');
        const ref = champ(m.reference);
        if (nom || ref) morceaux.push(`fiche du modèle : ${nom}${ref ? ` (réf. ${ref})` : ''}`.trim());
      }
      if (propre(a.serial_number)) morceaux.push(`n° de série ${champ(a.serial_number)}`);
      const pose = propre(a.installation_year) || jour(a.install_date);
      if (pose) morceaux.push(`installé en ${pose}`);
      lignes.push(`- ${morceaux.join(' ; ')}`);
    }
    sections.push(lignes);
  }

  // Contrat d'entretien.
  if (p.contrat && typeof p.contrat === 'object' && !Array.isArray(p.contrat)) {
    const c = filtrer(/** @type {Record<string, unknown>} */ (p.contrat), COLONNES_CONTEXTE.contrat);
    const morceaux = [];
    if (propre(c.status)) morceaux.push(`statut ${champ(c.status)}`);
    if (propre(c.frequency)) morceaux.push(`fréquence ${champ(c.frequency)}`);
    if (propre(c.maintenance_month)) morceaux.push(`mois d'entretien ${champ(c.maintenance_month)}`);
    if (propre(c.next_maintenance_date)) morceaux.push(`prochain entretien ${jour(c.next_maintenance_date)}`);
    if (morceaux.length) sections.push(['Contrat', `- ${morceaux.join(' ; ')}`]);
  }

  // Interventions, les plus récentes d'abord.
  const interventions = lignesDe(p.interventions)
    .map((i) => filtrer(i, COLONNES_CONTEXTE.interventions))
    .map((i) => ({ ...i, quand: jour(i.report_date) || jour(i.scheduled_date) || jour(i.created_at) }))
    .sort((a, b) => (a.quand < b.quand ? 1 : a.quand > b.quand ? -1 : 0));
  if (interventions.length) {
    const lignes = ['Interventions'];
    for (const i of borner(interventions, INTERVENTIONS_MAX)) {
      const tete = [i.quand, champ(i.intervention_type), champ(i.workflow_status) || champ(i.status)].filter(Boolean).join(' · ');
      const suite = [];
      if (propre(i.sav_description)) suite.push(`demande : ${champ(i.sav_description)}`);
      if (propre(i.work_performed)) suite.push(`travaux : ${champ(i.work_performed)}`);
      lignes.push(`- ${[tete, ...suite].filter(Boolean).join(' ; ')}`);
    }
    sections.push(lignes);
  }

  // Devis Pennylane : en-tête seulement (le miroir ne garde pas les lignes).
  const pennylane = lignesDe(p.devisPennylane)
    .map((d) => filtrer(d, COLONNES_CONTEXTE.devisPennylane))
    .sort((a, b) => (jour(a.quote_date) < jour(b.quote_date) ? 1 : jour(a.quote_date) > jour(b.quote_date) ? -1 : 0));
  if (pennylane.length) {
    const lignes = ['Devis Pennylane'];
    for (const d of borner(pennylane, DEVIS_MAX)) {
      const morceaux = [champ(d.quote_number), champ(d.pdf_invoice_subject), champ(d.status), jour(d.quote_date)].filter(Boolean);
      if (propre(d.amount_ht)) morceaux.push(`${propre(d.amount_ht)} € HT`);
      else if (propre(d.amount_ttc)) morceaux.push(`${propre(d.amount_ttc)} € TTC`);
      lignes.push(`- ${morceaux.join(' · ')}`);
    }
    sections.push(lignes);
  }

  // Devis Majord'home : en-tête puis lignes, hors titres de chapitre.
  const natifs = lignesDe(p.devisNatifs)
    .map((d) => filtrer(d, COLONNES_CONTEXTE.devisNatifs))
    .sort((a, b) => (propre(a.created_at) < propre(b.created_at) ? 1 : propre(a.created_at) > propre(b.created_at) ? -1 : 0));
  if (natifs.length) {
    const parDevis = new Map();
    for (const l of lignesDe(p.lignesDevis).map((x) => filtrer(x, COLONNES_CONTEXTE.lignesDevis))) {
      if (l.line_type === 'section_title' || !propre(l.designation)) continue;
      if (!parDevis.has(l.quote_id)) parDevis.set(l.quote_id, []);
      parDevis.get(l.quote_id).push(l);
    }
    let restantes = LIGNES_DEVIS_MAX;
    const lignes = ["Devis Majord'home"];
    for (const d of borner(natifs, DEVIS_MAX)) {
      const morceaux = [champ(d.quote_number), champ(d.subject), champ(d.status), jour(d.created_at)].filter(Boolean);
      if (propre(d.total_ht)) morceaux.push(`${propre(d.total_ht)} € HT`);
      else if (propre(d.total_ttc)) morceaux.push(`${propre(d.total_ttc)} € TTC`);
      lignes.push(`- ${morceaux.join(' · ')}`);
      const siennes = (parDevis.get(d.id) || []).sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
      if (siennes.length > restantes) tronque = true;
      for (const l of siennes.slice(0, restantes)) {
        const quantite = [propre(l.quantity), propre(l.unit)].filter(Boolean).join(' ');
        const ref = propre(l.reference) ? ` (réf. ${champ(l.reference)})` : '';
        const prix = propre(l.unit_price_ht) ? ` à ${propre(l.unit_price_ht)} € HT` : propre(l.total_ht) ? `, ${propre(l.total_ht)} € HT` : '';
        lignes.push(`  - ${quantite ? `${quantite} × ` : ''}${champ(l.designation)}${ref}${prix}`);
      }
      restantes -= Math.min(siennes.length, restantes);
    }
    sections.push(lignes);
  }

  if (!sections.length) return { texte: '', vide: true, tronque: false };

  let texte = sections.map((s) => s.join('\n')).join('\n\n');
  if (texte.length > CONTEXTE_MAX) {
    tronque = true;
    const place = CONTEXTE_MAX - MENTION_TRONQUEE.length - 1;
    const debut = texte.slice(0, place);
    const coupe = debut.lastIndexOf('\n');
    texte = `${(coupe > 0 ? debut.slice(0, coupe) : debut).trimEnd()}\n${MENTION_TRONQUEE}`;
  }
  return { texte, vide: false, tronque };
}
