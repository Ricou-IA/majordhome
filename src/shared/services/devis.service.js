/**
 * devis.service.js - Majord'home Artisan
 * ============================================================================
 * Service de gestion des devis (quotes).
 *
 * Lectures : vues majordhome_quotes (JOIN clients/leads), majordhome_quote_lines
 * Écritures : vues majordhome_quotes_write, majordhome_quote_lines_write
 * ============================================================================
 */

import { lignesAChiffrer } from '@/lib/devisAccord';
import { kitDe } from '@/lib/devisKit.js';
import { supabase } from '@/lib/supabaseClient';
import { DEFAULT_FAMILLES, buildDevisConfig, sectionsParDefaut, categoriesPourSection, tauxTvaLigne } from '@/lib/devisConfig.js';
import { logger } from '@lib/logger';
import { fetchAllPages } from '@/lib/postgrestUtils';

// ============================================================================
// CONSTANTES
// ============================================================================

export const QUOTE_STATUSES = [
  { value: 'brouillon', label: 'Brouillon', color: 'bg-secondary-100 text-secondary-700 border-secondary-200', icon: 'FileEdit' },
  { value: 'envoye', label: 'Envoyé', color: 'bg-blue-100 text-blue-700 border-blue-200', icon: 'Send' },
  { value: 'accepte', label: 'Accepté', color: 'bg-green-100 text-green-700 border-green-200', icon: 'CheckCircle' },
  { value: 'refuse', label: 'Refusé', color: 'bg-red-100 text-red-700 border-red-200', icon: 'XCircle' },
  { value: 'expire', label: 'Expiré', color: 'bg-amber-100 text-amber-700 border-amber-200', icon: 'Clock' },
];

export const TVA_RATES = [
  { value: 20, label: '20% (standard)', description: 'Équipement neuf' },
  { value: 10, label: '10% (intermédiaire)', description: 'Pose / main d\'œuvre rénovation' },
  { value: 5.5, label: '5,5% (réduit)', description: 'Matériel rénovation énergétique éligible' },
  { value: 0, label: '0% (autoliquidation)', description: 'Sous-traitance : TVA due par le donneur d’ordre' },
];

// Familles d'installation et chapitres : paramétrés par org dans settings.devis (src/lib/devisConfig.js,
// Settings → Socle → Devis). Les constantes ci-dessous sont les DÉFAUTS, gardées pour les lecteurs qui
// n'ont pas la config sous la main (metreModel, devis types) ; tout écran passe la config de l'org.
export const QUOTE_TEMPLATE_FAMILIES = DEFAULT_FAMILLES.map((f) => f.label);

/**
 * Lignes « titre de chapitre » d'une famille (config de l'org, sinon défauts).
 * @param {string} family  key ou label de la famille
 * @param {object} [config]  buildDevisConfig(settings)
 */
export function buildDefaultSections(family, config) {
  return sectionsParDefaut(config || buildDevisConfig(null), family).map((name) => ({
    line_type: 'section_title',
    designation: name,
    quantity: 0,
    unit_price_ht: 0,
    tva_rate: 0,
  }));
}

/**
 * Catégories produit du picker pour une section d'un devis (voir categoriesPourSection de devisConfig).
 * @param {string} sectionName
 * @param {string} [family]
 * @param {object} [config]  buildDevisConfig(settings)
 * @returns {string[]} vide = tous les fournisseurs
 */
export function productCategoriesForSection(sectionName, family, config) {
  return categoriesPourSection(config || buildDevisConfig(null), sectionName, family);
}

// Calculs (lignes, totaux, marge) : module pur src/lib/devisCalculs.js, ré-exporté pour les appelants historiques
import { computeLineTotals, computeQuoteTotals, margeFournitures, remiseLigne } from '@/lib/devisCalculs.js';
export { computeLineTotals, computeQuoteTotals, margeFournitures, remiseLigne };

// ============================================================================
// SERVICE PRINCIPAL
// ============================================================================

/** Message unique (hook + bouton) : une ligne produit à 0 € bloque l'envoi dans Pennylane. */
export const UNPRICED_LINES_MESSAGE = 'Des lignes produit sont encore à 0 € : chiffrez-les avant l’envoi dans Pennylane';

/**
 * Lignes produit non chiffrées (prix unitaire ≤ 0). Seul le PRIX compte : le marqueur
 * « À CHIFFRER » posé par le métré dans la description reste informatif (la description
 * n'est pas éditable dans le devis — une ligne chiffrée à la main doit pouvoir partir).
 * Main d'œuvre et titres de section ne bloquent jamais.
 * @param {Array<{line_type?: string, unit_price_ht?: number|string|null}>} lines
 * @returns {boolean}
 */
export function hasUnpricedLines(lines) {
  return lignesAChiffrer(lines); // seule définition : src/lib/devisAccord.js (partagée avec l'envoi au client)
}

export const devisService = {
  // ==========================================================================
  // LECTURE
  // ==========================================================================

  async getQuotes({ orgId, status, limit = 50, offset = 0 } = {}) {
    try {
      if (!orgId) throw new Error('[devisService] orgId requis');

      let query = supabase
        .from('majordhome_quotes')
        .select('*', { count: 'exact' })
        .eq('org_id', orgId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (status) query = query.eq('status', status);

      const { data, count, error } = await query;
      if (error) throw error;
      return { data: data || [], count: count || 0, error: null };
    } catch (error) {
      logger.error('[devisService] getQuotes:', error);
      return { data: [], count: 0, error };
    }
  },

  /**
   * Tous les devis de l'organisation (page Devis), lus en entier par pages de 1 000 :
   * PostgREST plafonne en silence, une liste tronquée ferait dire « aucun devis » à tort.
   * Tri stable : création décroissante puis id.
   */
  async getAllQuotes(orgId) {
    try {
      if (!orgId) throw new Error('[devisService] orgId requis');
      const data = await fetchAllPages((from, to) => supabase
        .from('majordhome_quotes')
        .select('id, org_id, quote_number, lead_id, client_id, intervention_id, status, subject, total_ht, total_ttc, created_at, sent_at, accepted_at, refused_at, validity_date, pennylane_quote_id, client_display_name, client_city')
        .eq('org_id', orgId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to));
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] getAllQuotes:', error);
      return { data: [], error };
    }
  },

  async getQuoteById(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes')
        .select('*')
        .eq('id', quoteId)
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] getQuoteById:', error);
      return { data: null, error };
    }
  },

  async getQuotesByLead(leadId) {
    try {
      if (!leadId) throw new Error('[devisService] leadId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes')
        .select('*')
        .eq('lead_id', leadId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[devisService] getQuotesByLead:', error);
      return { data: [], error };
    }
  },

  async getQuotesByClient(clientId) {
    try {
      if (!clientId) throw new Error('[devisService] clientId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes')
        .select('*')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[devisService] getQuotesByClient:', error);
      return { data: [], error };
    }
  },

  /** Devis fléchés vers une carte SAV (quotes.intervention_id), du plus récent au plus ancien. */
  async getQuotesByIntervention(interventionId) {
    try {
      if (!interventionId) throw new Error('[devisService] interventionId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes')
        .select('*')
        .eq('intervention_id', interventionId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[devisService] getQuotesByIntervention:', error);
      return { data: [], error };
    }
  },

  // ==========================================================================
  // LIGNES
  // ==========================================================================

  async getQuoteLines(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quote_lines')
        .select('*')
        .eq('quote_id', quoteId)
        .order('sort_order');

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[devisService] getQuoteLines:', error);
      return { data: [], error };
    }
  },

  // ==========================================================================
  // CRÉATION
  // ==========================================================================

  async createQuote({ orgId, leadId, clientId, interventionId = null, subject, validityDays = 30, conditions, notesInternes, commentaire, globalDiscountPercent = 0, lines = [], createdBy }) {
    try {
      if (!orgId) throw new Error('[devisService] orgId requis');

      // Calculer les totaux
      const totals = computeQuoteTotals(lines, globalDiscountPercent);

      // 1. Créer le devis
      const { data: quote, error: quoteError } = await supabase
        .from('majordhome_quotes_write')
        .insert({
          org_id: orgId,
          lead_id: leadId || null,
          client_id: clientId || null,
          // Devis fléché vers une carte SAV (src/lib/savDevis.js) : jamais dans le pipeline commercial
          intervention_id: interventionId || null,
          subject: subject || null,
          validity_days: validityDays,
          conditions: conditions || null,
          notes_internes: notesInternes || null,
          commentaire: commentaire || null, // visible par le client sur le PDF (≠ conditions, ≠ notes internes)
          global_discount_percent: globalDiscountPercent,
          total_ht: totals.total_ht,
          total_tva: totals.total_tva,
          total_ttc: totals.total_ttc,
          created_by: createdBy || null,
        })
        .select()
        .single();

      if (quoteError) throw quoteError;

      // 2. Créer les lignes
      if (lines.length > 0) {
        const lineRows = lines.map((line, index) => {
          const lineTotals = computeLineTotals(line);
          return {
            quote_id: quote.id,
            sort_order: index,
            line_type: line.line_type || 'product',
            catalog_item_id: line.catalog_item_id || null,
            brand: line.brand || null,
            discount_percent: remiseLigne(line),
            supplier_product_id: line.supplier_product_id || null,
            supplier_id: line.supplier_id || null,
            // masquer les prix = propriété du chapitre, portée par sa ligne de titre
            hide_prices: line.line_type === 'section_title' && line.hide_prices === true,
            // affichage en kit = propriété du chapitre aussi : libellé du kit, vide = chapitre détaillé
            kit_label: line.line_type === 'section_title' ? kitDe(line) : null,
            show_specs: line.show_specs === true,
            caracteristiques: Array.isArray(line.caracteristiques) ? line.caracteristiques : [],
            designation: line.designation,
            description: line.description || null,
            reference: line.reference || null,
            quantity: parseFloat(line.quantity) || 1,
            unit: line.unit || 'pièce',
            purchase_price_ht: line.purchase_price_ht ? parseFloat(line.purchase_price_ht) : null,
            unit_price_ht: parseFloat(line.unit_price_ht) || 0,
            tva_rate: tauxTvaLigne(line.tva_rate),
            total_ht: lineTotals.total_ht,
            total_tva: lineTotals.total_tva,
            total_ttc: lineTotals.total_ttc,
          };
        });

        const { error: linesError } = await supabase
          .from('majordhome_quote_lines_write')
          .insert(lineRows);

        if (linesError) throw linesError;
      }

      return { data: quote, error: null };
    } catch (error) {
      logger.error('[devisService] createQuote:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // MISE À JOUR
  // ==========================================================================

  async updateQuote(quoteId, updates = {}) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const updateData = {};
      if (updates.subject !== undefined) updateData.subject = updates.subject || null;
      if (updates.validityDays !== undefined) updateData.validity_days = parseInt(updates.validityDays) || 30;
      if (updates.conditions !== undefined) updateData.conditions = updates.conditions || null;
      if (updates.notesInternes !== undefined) updateData.notes_internes = updates.notesInternes || null;
      if (updates.commentaire !== undefined) updateData.commentaire = updates.commentaire || null;
      if (updates.globalDiscountPercent !== undefined) updateData.global_discount_percent = parseFloat(updates.globalDiscountPercent) || 0;
      if (updates.totalHt !== undefined) updateData.total_ht = parseFloat(updates.totalHt) || 0;
      if (updates.totalTva !== undefined) updateData.total_tva = parseFloat(updates.totalTva) || 0;
      if (updates.totalTtc !== undefined) updateData.total_ttc = parseFloat(updates.totalTtc) || 0;
      // client rattaché après coup (ex. fiche client créée depuis le lead à l'envoi Pennylane)
      if (updates.clientId !== undefined) updateData.client_id = updates.clientId || null;

      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update(updateData)
        .eq('id', quoteId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] updateQuote:', error);
      return { data: null, error };
    }
  },

  /**
   * Replace toutes les lignes d'un devis + recalcul totaux
   */
  async upsertQuoteLines(quoteId, lines = [], globalDiscountPercent = 0) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      // 1. Supprimer les anciennes lignes
      const { error: deleteError } = await supabase
        .from('majordhome_quote_lines_write')
        .delete()
        .eq('quote_id', quoteId);

      if (deleteError) throw deleteError;

      // 2. Insérer les nouvelles
      if (lines.length > 0) {
        const lineRows = lines.map((line, index) => {
          const lineTotals = computeLineTotals(line);
          return {
            quote_id: quoteId,
            sort_order: index,
            line_type: line.line_type || 'product',
            // porté par l'état de ligne du front : upsertQuoteLines supprime puis réinsère toutes les lignes
            catalog_item_id: line.catalog_item_id || null,
            brand: line.brand || null,
            discount_percent: remiseLigne(line),
            supplier_product_id: line.supplier_product_id || null,
            supplier_id: line.supplier_id || null,
            // masquer les prix = propriété du chapitre, portée par sa ligne de titre
            hide_prices: line.line_type === 'section_title' && line.hide_prices === true,
            // affichage en kit = propriété du chapitre aussi : libellé du kit, vide = chapitre détaillé
            kit_label: line.line_type === 'section_title' ? kitDe(line) : null,
            show_specs: line.show_specs === true,
            caracteristiques: Array.isArray(line.caracteristiques) ? line.caracteristiques : [],
            designation: line.designation,
            description: line.description || null,
            reference: line.reference || null,
            quantity: parseFloat(line.quantity) || 1,
            unit: line.unit || 'pièce',
            purchase_price_ht: line.purchase_price_ht ? parseFloat(line.purchase_price_ht) : null,
            unit_price_ht: parseFloat(line.unit_price_ht) || 0,
            tva_rate: tauxTvaLigne(line.tva_rate),
            total_ht: lineTotals.total_ht,
            total_tva: lineTotals.total_tva,
            total_ttc: lineTotals.total_ttc,
          };
        });

        const { error: insertError } = await supabase
          .from('majordhome_quote_lines_write')
          .insert(lineRows);

        if (insertError) throw insertError;
      }

      // 3. Recalculer les totaux du devis
      const totals = computeQuoteTotals(lines, globalDiscountPercent);
      const { error: updateError } = await supabase
        .from('majordhome_quotes_write')
        .update({
          total_ht: totals.total_ht,
          total_tva: totals.total_tva,
          total_ttc: totals.total_ttc,
          global_discount_percent: globalDiscountPercent,
        })
        .eq('id', quoteId);

      if (updateError) throw updateError;

      return { data: { lines: lines.length, totals }, error: null };
    } catch (error) {
      logger.error('[devisService] upsertQuoteLines:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // TRANSITIONS DE STATUT
  // ==========================================================================

  async sendQuote(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update({ status: 'envoye', sent_at: new Date().toISOString() })
        .eq('id', quoteId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] sendQuote:', error);
      return { data: null, error };
    }
  },

  /**
   * Après un push Pennylane réussi : le devis MDH est « envoyé » et porte l'id PL.
   * Ne touche QUE status / sent_at / pennylane_quote_id / pennylane_synced_at.
   */
  async markPushedToPennylane(quoteId, orgId, { pennylaneQuoteId, pennylaneNumber } = {}) {
    try {
      if (!quoteId || !orgId || !pennylaneQuoteId) throw new Error('[devisService] quoteId, orgId et pennylaneQuoteId requis');

      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update({
          status: 'envoye',
          sent_at: now,
          pennylane_quote_id: String(pennylaneQuoteId),
          pennylane_synced_at: now,
        })
        .eq('id', quoteId)
        .eq('org_id', orgId)
        .select()
        .single();

      if (error) throw error;
      return { data: { ...data, pennylane_number: pennylaneNumber || null }, error: null };
    } catch (error) {
      logger.error('[devisService] markPushedToPennylane:', error);
      return { data: null, error };
    }
  },

  async acceptQuote(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update({ status: 'accepte', accepted_at: new Date().toISOString() })
        .eq('id', quoteId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] acceptQuote:', error);
      return { data: null, error };
    }
  },

  async refuseQuote(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update({ status: 'refuse', refused_at: new Date().toISOString() })
        .eq('id', quoteId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] refuseQuote:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // SUPPRESSION
  // ==========================================================================

  async deleteQuote(quoteId) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { error } = await supabase
        .from('majordhome_quotes_write')
        .delete()
        .eq('id', quoteId);

      if (error) throw error;
      return { data: true, error: null };
    } catch (error) {
      logger.error('[devisService] deleteQuote:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // DUPLICATION
  // ==========================================================================

  async duplicateQuote(quoteId, orgId) {
    try {
      if (!quoteId || !orgId) throw new Error('[devisService] quoteId et orgId requis');

      // 1. Récupérer le devis original
      const { data: original, error: fetchError } = await supabase
        .from('majordhome_quotes')
        .select('*')
        .eq('id', quoteId)
        .single();

      if (fetchError) throw fetchError;

      // 2. Récupérer les lignes
      const { data: originalLines, error: linesError } = await supabase
        .from('majordhome_quote_lines')
        .select('*')
        .eq('quote_id', quoteId)
        .order('sort_order');

      if (linesError) throw linesError;

      // 3. Créer le nouveau devis (quote_number auto-généré)
      const { data: newQuote, error: createError } = await supabase
        .from('majordhome_quotes_write')
        .insert({
          org_id: orgId,
          lead_id: original.lead_id,
          client_id: original.client_id,
          intervention_id: original.intervention_id || null, // la copie d'un devis SAV reste sur sa carte
          status: 'brouillon',
          subject: original.subject ? `${original.subject} (copie)` : 'Copie',
          validity_days: original.validity_days,
          global_discount_percent: original.global_discount_percent,
          conditions: original.conditions,
          notes_internes: original.notes_internes,
          commentaire: original.commentaire,
          total_ht: original.total_ht,
          total_tva: original.total_tva,
          total_ttc: original.total_ttc,
          created_by: original.created_by,
        })
        .select()
        .single();

      if (createError) throw createError;

      // 4. Dupliquer les lignes
      if (originalLines && originalLines.length > 0) {
        const newLines = originalLines.map((line) => ({
          quote_id: newQuote.id,
          sort_order: line.sort_order,
          line_type: line.line_type,
          catalog_item_id: line.catalog_item_id || null,
          brand: line.brand || null,
          discount_percent: remiseLigne(line),
          supplier_product_id: line.supplier_product_id,
          supplier_id: line.supplier_id,
          hide_prices: line.hide_prices === true,
          kit_label: kitDe(line),
          show_specs: line.show_specs === true,
          caracteristiques: Array.isArray(line.caracteristiques) ? line.caracteristiques : [],
          designation: line.designation,
          description: line.description,
          reference: line.reference,
          quantity: line.quantity,
          unit: line.unit,
          purchase_price_ht: line.purchase_price_ht,
          unit_price_ht: line.unit_price_ht,
          tva_rate: line.tva_rate,
          total_ht: line.total_ht,
          total_tva: line.total_tva,
          total_ttc: line.total_ttc,
        }));

        const { error: dupLinesError } = await supabase
          .from('majordhome_quote_lines_write')
          .insert(newLines);

        if (dupLinesError) throw dupLinesError;
      }

      return { data: newQuote, error: null };
    } catch (error) {
      logger.error('[devisService] duplicateQuote:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // PDF
  // ==========================================================================

  async saveQuotePdfPath(quoteId, pdfPath) {
    try {
      if (!quoteId) throw new Error('[devisService] quoteId requis');

      const { data, error } = await supabase
        .from('majordhome_quotes_write')
        .update({ quote_pdf_path: pdfPath })
        .eq('id', quoteId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] saveQuotePdfPath:', error);
      return { data: null, error };
    }
  },

  async getQuotePdfUrl(pdfPath) {
    try {
      if (!pdfPath) throw new Error('[devisService] pdfPath requis');

      const { data, error } = await supabase
        .storage
        .from('quotes')
        .createSignedUrl(pdfPath, 3600);

      if (error) throw error;
      return { url: data?.signedUrl, error: null };
    } catch (error) {
      logger.error('[devisService] getQuotePdfUrl:', error);
      return { url: null, error };
    }
  },

  async uploadQuotePdf(quoteId, pdfBlob, orgId) {
    try {
      if (!quoteId || !pdfBlob) throw new Error('[devisService] quoteId et pdfBlob requis');

      const filePath = `${orgId}/${quoteId}.pdf`;

      const { error: uploadError } = await supabase
        .storage
        .from('quotes')
        .upload(filePath, pdfBlob, {
          contentType: 'application/pdf',
          upsert: true,
        });

      if (uploadError) throw uploadError;

      // Mettre à jour le chemin dans le devis
      await devisService.saveQuotePdfPath(quoteId, filePath);

      return { data: filePath, error: null };
    } catch (error) {
      logger.error('[devisService] uploadQuotePdf:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // TEMPLATES (Devis Types)
  // ==========================================================================

  async getTemplates(orgId) {
    try {
      if (!orgId) throw new Error('[devisService] orgId requis');
      const { data, error } = await supabase
        .from('majordhome_quote_templates')
        .select('*')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('name');

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[devisService] getTemplates:', error);
      return { data: [], error };
    }
  },

  async createTemplate({ orgId, userId, name, description, family, lines, globalDiscountPercent }) {
    try {
      if (!orgId || !name) throw new Error('[devisService] orgId et name requis');

      const { data, error } = await supabase
        .from('majordhome_quote_templates_write')
        .insert({
          org_id: orgId,
          created_by: userId,
          name,
          description: description || null,
          family: family || null,
          lines: JSON.stringify(lines),
          global_discount_percent: globalDiscountPercent || 0,
        })
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error('[devisService] createTemplate:', error);
      return { data: null, error };
    }
  },

  async deleteTemplate(templateId) {
    try {
      const { error } = await supabase
        .from('majordhome_quote_templates_write')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', templateId);

      if (error) throw error;
      return { error: null };
    } catch (error) {
      logger.error('[devisService] deleteTemplate:', error);
      return { error };
    }
  },
};
