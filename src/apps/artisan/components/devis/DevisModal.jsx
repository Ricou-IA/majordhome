/**
 * DevisModal.jsx — Modal détail/édition d'un devis existant
 * ============================================================================
 * Affiche le devis avec ses lignes, permet les transitions de statut,
 * la génération PDF, la duplication, et la suppression.
 * ============================================================================
 */

import { useState } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { useDevisDetail, useDevisLines, useDevisMutations } from '@hooks/useDevis';
import { computeQuoteTotals, hasUnpricedLines, UNPRICED_LINES_MESSAGE } from '@services/devis.service';
import DevisStatusBadge from './DevisStatusBadge';
import CreateDevisModal from './CreateDevisModal';
import EnregistrerDevisType from './EnregistrerDevisType';
import CompleterClientPennylaneModal from './CompleterClientPennylaneModal';
import { champsClientManquantsPourPennylane } from '@/lib/pennylaneCustomerRequirements.js';
import { formatEuro } from '@/lib/utils';
import {
  X, CheckCircle, XCircle, Copy, Trash2, Pencil,
  FileText, Download, Loader2, BookmarkPlus, Send, RefreshCw,
} from 'lucide-react';
import { rafraichirPrixLignes } from '@/lib/devisLigneArticle.js';
import { kitDe } from '@/lib/devisKit.js';
import { useClient } from '@hooks/useClients';
import { usePennylaneEnabled, useOrgSettings, pennylaneInvoiceSettings } from '@hooks/useOrgSettings';
import { buildDevisConfig, famillesActives } from '@/lib/devisConfig.js';
import { logger } from '@lib/logger';
import { toast } from 'sonner';
import { leadsService } from '@services/leads.service';
import { ConfirmDialog } from '@components/ui/confirm-dialog';
import { CalqueModal } from '@/components/ui/calque-modal';
import { MenuActions } from '@/components/ui/menu-actions';
import BoutonFicheChantier, { MentionPlanPennylane, MentionMoteurAnterieur } from './metre/BoutonFicheChantier';
import { useDevisAccord } from '@hooks/useDevisAccord';
import { useCanAccess } from '@hooks/usePermissions';
import { useDroits } from '@hooks/useDroits';
import { devisEstLeMien } from '@/lib/perimetre';
import { etatAccord, ligneAChiffrer, photoDuDevis } from '@/lib/devisAccord';
import { estLigneAide } from '@/lib/devisAides.js';
import { useSaisieAidesMutations } from '@hooks/useAides';
import { buildDevisDocumentModel } from '@/lib/devisDocumentModel.js';
import { buildCompanyInfo } from '@/lib/orgBranding';
import { invoicingSettings } from '@/lib/invoiceDocumentModel.js';
import { moduleActif } from '@/lib/modules.js';
import { EnvoiClient } from './accord/EnvoiClient';
import { BlocAccord } from './accord/BlocAccord';
import { NoterAccordDialog } from './accord/NoterAccordDialog';
import { DevisLecture } from './DevisLecture';

export default function DevisModal({ quoteId, leadId, onClose, onStatusChange, onEdit }) {
  const { organization, user } = useAuth();
  const orgId = organization?.id;
  const { settings } = useOrgSettings();
  const devisConfig = buildDevisConfig(settings);
  const { quote, isLoading: loadingQuote } = useDevisDetail(quoteId);
  const { lines, isLoading: loadingLines } = useDevisLines(quoteId);
  const {
    acceptQuote, refuseQuote, duplicateQuote, deleteQuote, ensureQuoteClient, pushToPennylane, upsertLines,
    isDeleting, isPushing,
  } = useDevisMutations(leadId);
  const { copierSaisie } = useSaisieAidesMutations();
  const { client } = useClient(quote?.client_id);
  const pennylaneEnabled = usePennylaneEnabled();
  // Envoi au client et accord en ligne (devis fléchés SAV) : enregistrement lu ici, écrit par l'edge seule.
  // Rien n'est lu pour un devis hors SAV : ce parcours ne le concerne pas.
  const envoi = useDevisAccord(quote?.intervention_id ? quoteId : null, { detail: true });
  const { can } = useCanAccess();
  const { peut: peutSurDevis, moi } = useDroits('devis');

  const [pdfLoading, setPdfLoading] = useState(false);
  const [confirmPdfAChiffrer, setConfirmPdfAChiffrer] = useState(false); // PDF client avec une ligne à 0 €
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [edition, setEdition] = useState(false); // fenêtre de devis en mode édition, ouverte par « Modifier »
  const [completion, setCompletion] = useState(null); // { client, champs } : fiche client à compléter avant l'envoi Pennylane
  const [rafraichissement, setRafraichissement] = useState(false); // « Rafraîchir les prix » en cours
  const [noterAccord, setNoterAccord] = useState(false); // « Noter un accord reçu autrement »

  if (loadingQuote || loadingLines) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
        <div className="bg-white rounded-xl p-12">
          <Loader2 className="w-8 h-8 text-primary-600 animate-spin mx-auto" />
        </div>
      </div>
    );
  }

  if (!quote) return null;

  const totals = computeQuoteTotals(lines, quote.global_discount_percent);
  const unpriced = hasUnpricedLines(lines);
  // lignes produit à 0 € : bloquent l'envoi Pennylane, à montrer en clair (le motif n'était que dans l'infobulle,
  // et un chapitre à prix masqués cachait le 0 € — « Support mural de départ », 2026-10-27)
  const lignesAChiffrer = (lines || []).filter(ligneAChiffrer);
  const isBrouillon = quote.status === 'brouillon';
  const isEnvoye = quote.status === 'envoye';
  // un devis de lead sans fiche client part quand même : la fiche est créée depuis le lead à l'envoi (useDevisMutations)
  const sansClient = !client && !quote.lead_id;
  // Tranche 1 : l'envoi au client et la preuve d'accord ne concernent que les devis fléchés sur une demande SAV.
  const estSav = !!quote.intervention_id;
  const devisPourEnvoi = { quote, lines, totals, settings, devisConfig };
  // Ce que le client lirait aujourd'hui, comparé à ce qu'il a reçu (« modifié depuis l'envoi »).
  const photoCourante = estSav && envoi.accord?.envoi_at && !envoi.accord?.reponse
    ? photoDuDevis(buildDevisDocumentModel({ quote, lines, totals, company: buildCompanyInfo(settings), config: devisConfig, invoicing: invoicingSettings(settings) }), quote)
    : null;
  const etatEnvoi = etatAccord({ accord: envoi.accord, photoCourante });
  const repondu = !!envoi.accord?.reponse;
  const peutModifierDevis = peutSurDevis('edit', devisEstLeMien(quote, moi));

  const handleAccept = async () => {
    try {
      await acceptQuote(quoteId);

      // Auto-conversion lead → client si pas déjà lié
      if (quote?.lead_id && !quote?.client_id) {
        try {
          const convResult = await leadsService.convertLeadToClient(
            quote.lead_id,
            orgId,
            user?.id,
          );
          if (convResult?.data?.client && !convResult.data.skipped) {
            toast.success('Client CRM créé automatiquement');
          }
        } catch (convErr) {
          logger.warn('[DevisModal] Auto-conversion lead→client:', convErr);
        }
      }

      toast.success('Devis accepté');
      onStatusChange?.();
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  const handleRefuse = async () => {
    try {
      await refuseQuote(quoteId);
      toast.success('Devis refusé');
      onStatusChange?.();
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  // Envoi dans Pennylane : (1) fiche client assurée (créée depuis le lead si besoin), (2) champs
  // exigés par Pennylane vérifiés — s'il en manque, la fenêtre de complétion les demande et
  // relance l'envoi avec la fiche à jour —, (3) push.
  const handlePush = async () => {
    try {
      const { client: clientDevis, clientCree } = await ensureQuoteClient({ quote, client });
      if (clientCree) toast.success('Fiche client créée depuis le lead');
      const manquants = champsClientManquantsPourPennylane(clientDevis);
      if (manquants.length > 0) { setCompletion({ client: clientDevis, champs: manquants }); return; }
      await envoyerDansPennylane(clientDevis);
    } catch (err) {
      logger.error('[DevisModal] push Pennylane', err);
      toast.error(err?.message || 'Envoi Pennylane impossible');
    }
  };

  const envoyerDansPennylane = async (clientDevis) => {
    // Pennylane n'a pas de « prix masqués » par chapitre : un tel chapitre part en UNE ligne au montant du chapitre,
    // articles en description (regrouperChapitresPrixMasques) — le dire, sans bloquer
    const titres = (lines || []).filter((l) => l.line_type === 'section_title');
    const regroupes = titres.filter((l) => !kitDe(l) && l.hide_prices === true).map((l) => l.designation).filter(Boolean);
    if (regroupes.length > 0) {
      toast.info(`Envoyé en une ligne dans Pennylane (articles en description) : ${regroupes.join(', ')}`);
    }
    // un chapitre en kit part lui aussi en une ligne, au libellé du kit et sans la liste des articles
    const kits = titres.map(kitDe).filter(Boolean);
    if (kits.length > 0) toast.info(`Envoyé en kit dans Pennylane : ${kits.join(', ')}`);
    try {
      const { aide: compteAide } = pennylaneInvoiceSettings(settings).ledgerAccounts;
      const res = await pushToPennylane({ quote, lines, client: clientDevis, compteAide });
      toast.success(res?.renvoi
        ? `Devis ${res?.pennylane_number || ''} mis à jour dans Pennylane`
        : `Devis ${res?.pennylane_number || ''} créé dans Pennylane${res?.attached ? ' et rattaché au lead' : ''}`);
      // Pennylane ne permet pas de créer une section sur un devis existant : le dire, jamais l'avaler
      if (res?.sansSection?.length) toast.info(`Sans section dans Pennylane (chapitre ajouté après le premier envoi) : ${res.sansSection.join(', ')}`);
      if (res?.compteAideIntrouvable) toast.warning(`Compte ${compteAide} introuvable dans Pennylane : la prime CEE part sur le compte par défaut`);
      onStatusChange?.();
    } catch (err) {
      logger.error('[DevisModal] push Pennylane', err);
      toast.error(err?.message || 'Envoi Pennylane impossible');
    }
  };

  // Brouillon : remettre sur les lignes le prix de vente courant de leur article (geste de l'opérateur, par exemple
  // après un relevé de prix publics — une ligne est figée à l'enregistrement, rien ne la suit tout seul)
  const handleRafraichirPrix = async () => {
    const ids = [...new Set((lines || []).filter((l) => l.line_type === 'product' && l.catalog_item_id).map((l) => l.catalog_item_id))];
    if (!ids.length) return toast.info('Aucune ligne de ce devis n\'est liée à un article de la base');
    setRafraichissement(true);
    try {
      const { catalogItemsService } = await import('@services/catalogItems.service');
      const { data: articles, error } = await catalogItemsService.getItemsSpecs(orgId, ids);
      if (error) throw error;
      const { lignes, modifiees, sansPrix } = rafraichirPrixLignes(lines, articles);
      if (!modifiees.length) {
        toast.info(sansPrix.length
          ? `Prix déjà à jour ; ${sansPrix.length > 1 ? `${sansPrix.length} lignes restent` : '1 ligne reste'} sans prix dans la base : ${sansPrix.map((l) => l.designation).join(', ')}`
          : 'Les prix du devis sont déjà ceux de la base');
        return;
      }
      await upsertLines(quoteId, lignes, quote.global_discount_percent);
      toast.success(`${modifiees.length > 1 ? `${modifiees.length} prix repris` : '1 prix repris'} de la base : ${modifiees.map((m) => `${m.designation} (${formatEuro(m.avant)} → ${formatEuro(m.apres)})`).join(', ')}`);
      if (sansPrix.length) toast.info(`${sansPrix.length > 1 ? `${sansPrix.length} lignes restent` : '1 ligne reste'} sans prix dans la base : ${sansPrix.map((l) => l.designation).join(', ')}`);
      onStatusChange?.();
    } catch (err) {
      logger.error('[DevisModal] rafraîchir les prix:', err);
      toast.error(err?.message || 'Rafraîchissement des prix impossible');
    } finally {
      setRafraichissement(false);
    }
  };

  const handleDuplicate = async () => {
    try {
      const copie = await duplicateQuote(quoteId, orgId);
      toast.success('Devis dupliqué');
      if ((lines || []).some(estLigneAide)) {
        toast.info('Prime CEE recopiée : recalculez-la avant l’envoi.');
        // la copie existe déjà : sans sa saisie, seul le calcul est à ressaisir
        await copierSaisie({ quoteId, copieId: copie?.id }).catch((err) => logger.error('[DevisModal] saisie des aides', err));
      }
      onClose();
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  const handleDelete = async () => {
    try {
      await deleteQuote(quoteId);
      toast.success('Devis supprimé');
      setShowDeleteConfirm(false);
      onClose();
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  const handleGeneratePdf = async () => {
    try {
      setPdfLoading(true);
      // Chaîne unique « devis → PDF avec annexes », partagée avec l'envoi au client (devisPdfExport.js)
      const { genererPdfDevis } = await import('./devisPdfExport');
      const { devisService } = await import('@services/devis.service');
      const { blob, avertissements } = await genererPdfDevis({ orgId, quote, lines, totals, settings, devisConfig });
      avertissements.forEach((a) => toast.info(a));
      const result = await devisService.uploadQuotePdf(quoteId, blob, orgId);
      if (result?.error) throw result.error;

      // Download
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${quote.quote_number}.pdf`;
      a.click();
      URL.revokeObjectURL(url);

      toast.success('PDF généré et sauvegardé');
    } catch (err) {
      logger.error('[DevisModal] PDF:', err);
      toast.error('Erreur lors de la génération du PDF');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!quote.quote_pdf_path) return;
    try {
      const { devisService } = await import('@services/devis.service');
      const { url, error } = await devisService.getQuotePdfUrl(quote.quote_pdf_path);
      if (error) throw error;
      window.open(url, '_blank');
    } catch (err) {
      toast.error('Erreur lors du téléchargement');
    }
  };

  // Échap et clic sur le fond ferment la fenêtre du dessus seulement (CalqueModal, recette 2026-11-24).
  return (
    <CalqueModal onClose={onClose} titreId="devis-fiche-titre" className="flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col m-4">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <div className="flex items-center gap-3">
            <FileText className="w-5 h-5 text-primary-600" />
            <div>
              <h2 id="devis-fiche-titre" className="text-lg font-semibold text-secondary-900">{quote.quote_number}</h2>
              {quote.subject && <p className="text-sm text-secondary-500">{quote.subject}</p>}
            </div>
            <DevisStatusBadge status={quote.status} />
          </div>
          <button onClick={onClose} className="p-1 hover:bg-secondary-100 rounded">
            <X className="w-5 h-5 text-secondary-500" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {estSav && (
            <BlocAccord etat={etatEnvoi} accord={envoi.accord} isLoading={envoi.isLoading} error={envoi.error} dansPennylane={pennylaneEnabled && !!quote.pennylane_quote_id} onOuvrirPdf={envoi.ouvrirPdf} />
          )}

          {/* Client, lignes, totaux, dates, commentaire, conditions */}
          <DevisLecture quote={quote} lines={lines} totals={totals} />
        </div>

        {/* Enregistrer en devis type (formulaire partagé avec la fenêtre « Nouveau devis ») */}
        {showTemplateForm && (
          <EnregistrerDevisType
            orgId={orgId} userId={user?.id} lines={lines} globalDiscountPercent={quote.global_discount_percent}
            familles={famillesActives(devisConfig).map((f) => f.label)} onFermer={() => setShowTemplateForm(false)}
          />
        )}

        {/* Motif d'un envoi Pennylane impossible, en clair (pas seulement dans l'infobulle du bouton grisé) */}
        {pennylaneEnabled && (isBrouillon || isEnvoye) && lignesAChiffrer.length > 0 && (
          <div className="px-6 py-2 border-t bg-amber-50 text-sm text-amber-800">
            {`${lignesAChiffrer.length > 1 ? `${lignesAChiffrer.length} lignes à chiffrer` : '1 ligne à chiffrer'} avant l'envoi dans Pennylane : ${lignesAChiffrer.map((l) => l.designation).join(', ')} — « Modifier » pour saisir le prix.`}
          </div>
        )}

        {pennylaneEnabled && <MentionPlanPennylane orgId={orgId} quoteId={quoteId} />}
        <MentionMoteurAnterieur orgId={orgId} quoteId={quoteId} />

        {/* Footer — Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-t bg-white">
          {/* Supprimer : menu « … », jamais à côté de « Générer PDF » (brief UX, règle 2). */}
          <MenuActions
            libelle="Autres actions sur le devis"
            align="start"
            actions={[
              { label: 'Dupliquer', icon: Copy, onClick: handleDuplicate },
              { label: 'Enregistrer en devis type', icon: BookmarkPlus, onClick: () => setShowTemplateForm(!showTemplateForm) },
              // Un devis qui porte la réponse du client ne se supprime plus ; sinon, droit de suppression (la base refuse aussi).
              ...(repondu || !can('devis', 'delete') ? [] : [
                { separateur: true },
                { label: 'Supprimer le devis', icon: Trash2, danger: true, disabled: isDeleting, onClick: () => setShowDeleteConfirm(true) },
              ]),
            ]}
          />

          <div className="flex flex-wrap justify-end gap-2 [&>button]:whitespace-nowrap">
            {/* PDF */}
            <button onClick={() => (lignesAChiffrer.length ? setConfirmPdfAChiffrer(true) : handleGeneratePdf())} disabled={pdfLoading} className="btn-secondary btn-sm">
              {pdfLoading ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <FileText className="w-4 h-4 mr-1" />}
              Générer PDF
            </button>
            <BoutonFicheChantier orgId={orgId} quote={quote} settings={settings} />
            {quote.quote_pdf_path && (
              <button onClick={handleDownloadPdf} className="btn-secondary btn-sm">
                <Download className="w-4 h-4 mr-1" /> PDF
              </button>
            )}

            {/* Pennylane */}
            {pennylaneEnabled && quote.pennylane_quote_id && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-secondary-100 text-secondary-700 text-xs font-medium whitespace-nowrap" title={`Devis créé dans Pennylane (identifiant ${quote.pennylane_quote_id})`}>
                <Send className="w-3.5 h-3.5" /> Dans Pennylane
              </span>
            )}
            {pennylaneEnabled && isBrouillon && !quote.pennylane_quote_id && (
              <button
                onClick={handlePush}
                disabled={isPushing || sansClient || unpriced}
                className={estSav ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'}
                title={sansClient ? 'Lier un client au devis avant l\'envoi' : unpriced ? UNPRICED_LINES_MESSAGE : client ? 'Créer le devis dans Pennylane et le rattacher au lead' : 'Créer la fiche client depuis le lead, puis le devis dans Pennylane'}
              >
                {isPushing ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}
                Envoyer dans Pennylane
              </button>
            )}

            {/* Renvoyer un devis modifié : le devis Pennylane est mis à jour en place (même numéro) */}
            {pennylaneEnabled && quote.pennylane_quote_id && (isBrouillon || isEnvoye) && (
              <button
                onClick={handlePush}
                disabled={isPushing || sansClient || unpriced}
                className="btn-secondary btn-sm"
                title={unpriced ? UNPRICED_LINES_MESSAGE : 'Mettre à jour le devis dans Pennylane avec les lignes actuelles'}
              >
                {isPushing ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}
                Renvoyer dans Pennylane
              </button>
            )}

            {/* Brouillon : reprendre les prix de vente courants des articles (un prix ajusté à la main est remplacé aussi) */}
            {isBrouillon && (
              <button
                onClick={handleRafraichirPrix}
                disabled={rafraichissement}
                className="btn-secondary btn-sm"
                title="Remettre sur chaque ligne liée à un article le prix de vente actuel de la base (un prix ajusté à la main est remplacé)"
              >
                {rafraichissement ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <RefreshCw className="w-4 h-4 mr-1" />}
                Rafraîchir les prix
              </button>
            )}
            {/* Modifier le devis (brouillon ou envoyé ; un devis accepté ou refusé est figé) */}
            {(isBrouillon || isEnvoye) && !repondu && (
              <button
                onClick={() => {
                  if (onEdit) onEdit(quoteId); else setEdition(true);
                }}
                className="btn-secondary btn-sm"
              >
                <Pencil className="w-4 h-4 mr-1" />
                Modifier
              </button>
            )}
            {/* Devis SAV : la réponse vient du client (lien), ou se note avec son motif quand elle est arrivée
                par téléphone ou sur papier — bouton visible (Eric 2026-12-13 : « les … ne sont pas intuitifs »),
                jamais présentée comme une signature du client. */}
            {estSav && !repondu && peutModifierDevis && !envoi.isLoading && !envoi.error && (
              <button type="button" onClick={() => setNoterAccord(true)} className="btn-secondary btn-sm" title="Le client a répondu par téléphone, sur papier ou par e-mail">
                <CheckCircle className="w-4 h-4 mr-1" /> Noter la réponse
              </button>
            )}
            {estSav && peutModifierDevis && (
              <EnvoiClient
                etat={etatEnvoi} devis={devisPourEnvoi} client={client} accord={envoi.accord}
                moduleCommunication={moduleActif(settings, 'communication')}
                envoyerAuClient={envoi.envoyerAuClient} obtenirLien={envoi.obtenirLien} enCours={envoi.enCours}
                onEnvoye={() => onStatusChange?.()}
              />
            )}
            {isEnvoye && !estSav && (
              <>
                <button onClick={handleRefuse} className="btn-secondary btn-sm text-red-600 hover:bg-red-50">
                  <XCircle className="w-4 h-4 mr-1" /> Refusé
                </button>
                <button onClick={handleAccept} className="btn-primary btn-sm">
                  <CheckCircle className="w-4 h-4 mr-1" /> Accepté
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {edition && !repondu && (
        <CreateDevisModal
          lead={{
            id: quote.lead_id || leadId || null, client_id: quote.client_id || null, first_name: quote.client_display_name || '',
            address: quote.client_address, postal_code: quote.client_postal_code, city: quote.client_city,
            phone: quote.client_phone, email: quote.client_email,
          }}
          devisAModifier={{ quote, lines }}
          onClose={() => setEdition(false)}
          onCreated={() => onStatusChange?.()}
        />
      )}

      {/* Fiche client incomplète pour Pennylane : on demande les champs manquants, puis l'envoi repart avec la fiche à jour */}
      {completion && (
        <CompleterClientPennylaneModal
          client={completion.client}
          champs={completion.champs}
          onClose={() => setCompletion(null)}
          onComplete={(clientComplet) => { setCompletion(null); envoyerDansPennylane(clientComplet); }}
        />
      )}

      {noterAccord && (
        <NoterAccordDialog
          numero={quote.quote_number}
          onClose={() => setNoterAccord(false)}
          onNoter={envoi.noter}
          onNote={() => onStatusChange?.()}
        />
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title="Supprimer le devis"
        description={`Le devis ${quote?.quote_number || ''} sera définitivement supprimé. Cette action est irréversible.`}
        confirmLabel="Supprimer"
        variant="destructive"
        onConfirm={handleDelete}
        loading={isDeleting}
      />
      <ConfirmDialog
        open={confirmPdfAChiffrer}
        onOpenChange={setConfirmPdfAChiffrer}
        variant="default"
        title={lignesAChiffrer.length > 1 ? `${lignesAChiffrer.length} lignes ne sont pas chiffrées` : 'Une ligne n’est pas chiffrée'}
        description={`${lignesAChiffrer.map((l) => l.designation).join(', ')} : à 0 € sur le PDF. Générer quand même ?`}
        confirmLabel="Générer quand même"
        cancelLabel="Revenir"
        onConfirm={() => { setConfirmPdfAChiffrer(false); handleGeneratePdf(); }}
      />
    </CalqueModal>
  );
}
