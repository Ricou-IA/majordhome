/**
 * devisAccord.service.js - Majord'home Artisan
 * ============================================================================
 * Envoi d'un devis au client et accord en ligne (edge `devis-accord`, table
 * `majordhome.quote_accords`). Le bureau envoie le devis, copie le lien ou note un accord
 * reçu autrement ; il LIT l'enregistrement mais ne l'écrit jamais : seule l'edge le fait.
 * Spec : docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';
import { messageAccord, ACCORD_PDF_MAX_OCTETS } from '@/lib/devisAccord';
import { pdfDeLAccord } from '@/lib/savDevis';

const BUCKET = 'quotes';

/**
 * Appelle l'edge. Une réponse non-2xx porte un CODE (`error`) : il devient `err.code`,
 * et `err.message` est le texte à afficher (`messageAccord`).
 */
async function invoquer(body) {
  const { data, error } = await supabase.functions.invoke('devis-accord', { body });
  if (!error) return data?.data ?? null;
  let code = null;
  let detail = null;
  try {
    const corps = await error.context?.json?.();
    code = corps?.error || null;
    detail = corps?.detail || null;
  } catch {
    // Corps non JSON : on garde le message brut.
  }
  const err = new Error(messageAccord(code, detail || error.message || 'Le serveur n’a pas répondu'));
  err.code = code;
  throw err;
}

export const devisAccordService = {
  /** Envoi et réponse d'un devis, sans la signature ni les détails techniques. `null` si jamais envoyé. */
  getAccord: (orgId, quoteId) => withErrorHandling(async () => {
    const { data, error } = await supabase
      .from('majordhome_quote_accords')
      .select('*')
      .eq('org_id', orgId)
      .eq('quote_id', quoteId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }, 'devisAccord.getAccord'),

  /** Tout l'enregistrement (photo envoyée, signature, adresse IP) : pour la fenêtre du devis. */
  getDetail: (orgId, quoteId) => withErrorHandling(async () => {
    const { data, error } = await supabase
      .from('majordhome_quote_accord_detail')
      .select('*')
      .eq('org_id', orgId)
      .eq('quote_id', quoteId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }, 'devisAccord.getDetail'),

  /**
   * Dépose le PDF d'un envoi sous son chemin propre (jamais remplacé : un envoi = un fichier).
   * L'edge dérive le même chemin de son côté et relit le fichier.
   */
  deposerPdfEnvoi: (orgId, quoteId, envoiId, blob) => withErrorHandling(async () => {
    const chemin = `${orgId}/envois/${quoteId}/${envoiId}.pdf`.toLowerCase();
    // Le compartiment refuse au-delà : le dire en clair avant le dépôt (le stockage ne rend qu'un message technique).
    if (blob.size > ACCORD_PDF_MAX_OCTETS) throw new Error(messageAccord('pdf_trop_lourd'));
    const { error } = await supabase.storage.from(BUCKET).upload(chemin, blob, { contentType: 'application/pdf', upsert: false });
    if (error) throw error;
    return chemin;
  }, 'devisAccord.deposerPdfEnvoi'),

  /** E-mail au client avec le lien et le PDF joint. → `{ sent_to, lien }` */
  envoyer: ({ orgId, quoteId, envoiId, photo }) =>
    withErrorHandling(() => invoquer({ action: 'envoyer', org_id: orgId, quote_id: quoteId, envoi_id: envoiId, photo }), 'devisAccord.envoyer'),

  /** Rend le lien sans rien envoyer (SMS, WhatsApp à la main) ; l'envoi est noté. → `{ lien }` */
  lien: ({ orgId, quoteId, envoiId, photo }) =>
    withErrorHandling(() => invoquer({ action: 'lien', org_id: orgId, quote_id: quoteId, envoi_id: envoiId, photo }), 'devisAccord.lien'),

  /** Accord ou refus reçu autrement qu'en ligne. `note` = `{ reponse, motif, commentaire }` */
  noter: ({ orgId, quoteId, note }) =>
    withErrorHandling(() => invoquer({ action: 'noter', org_id: orgId, quote_id: quoteId, note }), 'devisAccord.noter'),

  /**
   * Lien d'une heure vers le PDF à montrer pour un devis envoyé (`pdfDeLAccord`) : le devis signé après
   * un accord en ligne (fabriqué par l'edge s'il manque encore), sinon le PDF tel qu'envoyé.
   * `repli` : le devis signé était attendu mais n'a pas pu être préparé, c'est le PDF envoyé qui est rendu.
   * @returns {Promise<{ data: { url: string, repli: boolean, fabrique: boolean } | null, error: object | null }>}
   */
  urlPdfDeLAccord: ({ orgId, quoteId, accord }) => withErrorHandling(async () => {
    const pdf = pdfDeLAccord(accord);
    if (!pdf) return null;
    let chemin = pdf.chemin;
    let repli = false;
    let fabrique = false;
    // Toujours demandé à l'edge : elle rend le devis signé courant, et refait celui d'une mise en page antérieure.
    if (pdf.signe) {
      try {
        const res = await invoquer({ action: 'pdf_signe', org_id: orgId, quote_id: quoteId });
        if (res?.pdf_path) { chemin = res.pdf_path; fabrique = res.pdf_path !== accord.accord_pdf_path; } else repli = !accord.accord_pdf_path;
      } catch {
        repli = !accord.accord_pdf_path; // un devis signé déjà archivé reste servi
      }
    }
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(chemin, 3600);
    if (error) throw error;
    return data?.signedUrl ? { url: data.signedUrl, repli, fabrique } : null;
  }, 'devisAccord.urlPdfDeLAccord'),

};

export default devisAccordService;
