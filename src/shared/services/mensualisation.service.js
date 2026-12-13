/**
 * mensualisation.service.js — Majord'home Artisan
 * ============================================================================
 * Paiement de l'entretien en plusieurs fois (prélèvement SEPA mensuel, Stripe).
 * Côté bureau : obtenir le lien d'adhésion signé d'un contrat (edge `mensualisation`,
 * action `sign`) et LIRE l'état de la mensualisation (vues `org_id` = org CORE). Seule
 * l'edge écrit.
 * ============================================================================
 */

import { supabase } from '@lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';
import { MESSAGES_MENSUALISATION } from '@/lib/mensualisation';

/**
 * États d'une mensualisation qu'on montre : les vivantes, la terminée et la résiliée (l'edge refuse un nouveau lien pour
 * une résiliée de l'année : le bouton le dit au lieu de proposer un lien voué au refus).
 */
const ETATS_AFFICHES = ['en_attente_mandat', 'active', 'en_defaut', 'terminee', 'resiliee'];

/** États d'une adhésion en cours (une ligne d'essai dans l'un d'eux bloque le passage en réel). */
const ETATS_EN_COURS = ['en_attente_mandat', 'active', 'en_defaut'];

export const mensualisationService = {
  /**
   * Lien d'adhésion d'un contrat, signé par l'edge. Une réponse en erreur porte un CODE
   * (`email_manquant`, `contrat_inactif`, `non_ouvert`, `erreur_interne`…) : `err.code`,
   * et `err.message` est le texte à afficher.
   * @param {string} orgId org CORE
   * @param {string} contractId
   * @returns {Promise<{ data: { url: string, expires_at: string }|null, error: Error|null }>}
   */
  signerLien: (orgId, contractId) => withErrorHandling(async () => {
    const { data, error } = await supabase.functions.invoke('mensualisation', {
      body: { action: 'sign', org_id: orgId, contract_id: contractId },
    });
    let code = null;
    let detail = null;
    if (error) {
      try {
        const corps = await error.context?.json?.();
        code = corps?.error || null;
        detail = corps?.detail || null;
      } catch {
        // Corps non JSON : on garde le message brut.
      }
    } else if (data?.error || !data?.data?.url) {
      code = data?.error || 'erreur_interne';
    } else {
      return data.data;
    }
    const err = new Error(MESSAGES_MENSUALISATION[code] || detail || error?.message || MESSAGES_MENSUALISATION.erreur_interne);
    err.code = code;
    throw err;
  }, 'mensualisation.signerLien'),

  /**
   * Mensualisation de l'année d'un contrat (vivante, terminée ou résiliée) et ses échéances.
   * `null` si le contrat n'a pas de mensualisation cette année.
   * @param {string} orgId org CORE
   * @param {string} contractId
   * @param {number} annee
   * @returns {Promise<{ data: { mensualisation: object, echeances: Array<object> }|null, error: Error|null }>}
   */
  lirePourContrat: (orgId, contractId, annee) => withErrorHandling(async () => {
    const { data: m, error } = await supabase
      .from('majordhome_contract_mensualisations')
      .select('id, org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement, accord_nom, accord_at, accord_email, stripe_session_expires_at, confirmation_sent_at, resiliee_at, resiliation_motif, created_at, updated_at')
      .eq('org_id', orgId)
      .eq('contract_id', contractId)
      .eq('annee', annee)
      .in('etat', ETATS_AFFICHES)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!m) return null;
    const { data: echeances, error: errEch } = await supabase
      .from('majordhome_mensualisation_echeances')
      .select('id, org_id, mensualisation_id, rang, date_prevue, montant_centimes, etat, dernier_evenement_at, derniere_cause')
      .eq('org_id', orgId)
      .eq('mensualisation_id', m.id)
      .order('rang', { ascending: true });
    if (errEch) throw errEch;
    return { mensualisation: m, echeances: echeances || [] };
  }, 'mensualisation.lirePourContrat'),

  /**
   * Nombre d'adhésions d'essai (session du mode Essai) encore en cours dans l'organisation : en attente de mandat,
   * actives ou en défaut. Les réglages refusent d'activer le mode réel tant qu'il en reste.
   * @param {string} orgId org CORE
   * @returns {Promise<{ data: number|null, error: Error|null }>}
   */
  compterAdhesionsEssai: (orgId) => withErrorHandling(async () => {
    const { count, error } = await supabase
      .from('majordhome_contract_mensualisations')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .eq('stripe_livemode', false)
      .in('etat', ETATS_EN_COURS);
    if (error) throw error;
    if (!Number.isInteger(count)) throw new Error('Compte des adhésions d’essai illisible');
    return count;
  }, 'mensualisation.compterAdhesionsEssai'),
};

export default mensualisationService;
