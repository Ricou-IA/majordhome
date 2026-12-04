/**
 * CreateDevisModal.jsx — création d'un devis sur UN SEUL écran (décision Eric 2026-09-29, ex-wizard
 * 3 étapes) : en-tête compact (client, installation, devis type, objet), sections et lignes, bloc
 * repliable « Remise, validité, conditions », pied avec totaux + marge et « Créer le devis ».
 * Mode ÉDITION (`devisAModifier = { quote, lines }`, depuis la fiche du devis — demande d'Eric 2026-10-25) : même
 * écran pré-rempli ; « Enregistrer » met à jour le devis et remplace ses lignes. Un devis déjà dans Pennylane se
 * renvoie ensuite depuis la fiche (« Renvoyer dans Pennylane »).
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { buildDevisConfig, famillesActives, familleDuLead, familleDe, typeChapitre } from '@/lib/devisConfig.js';
import { useLeadMutations } from '@hooks/useLeads';
import { reclasserDansSections } from '@/lib/devisOrdre.js';
import { useDevisMutations } from '@hooks/useDevis';
import { useFumMetreMutations, useFumMetreByQuote } from '@hooks/useFumisterie';
import { effacerBrouillonMetre } from './metre/useMetreDraft';
import { useCatalogItemsSpecs } from '@hooks/useCatalogItems';
import { figerCaracteristiques, lignesNonResolues } from '@/lib/devisCaracteristiques.js';
import { canonicalFieldsForCategory } from '@/shared/specs';
import { devisService, buildDefaultSections, computeQuoteTotals, margeFournitures } from '@services/devis.service';
import { logger } from '@lib/logger';
import { formatEuro } from '@/lib/utils';
import DevisEntete from './DevisEntete';
import DevisStepLines from './DevisStepLines';
import DevisConditions from './DevisConditions';
import EnregistrerDevisType from './EnregistrerDevisType';
import { X, Loader2, Eye, BookmarkPlus } from 'lucide-react';
import ApercuDevis from '@/apps/artisan/pages/settings/devis/ApercuDevis';
import { buildDevisDocumentModel } from '@/lib/devisDocumentModel.js';
import { quoteApercu } from '@/lib/devisApercu.js';
import { buildCompanyInfo } from '@/lib/orgBranding';
import { invoicingSettings } from '@/lib/invoiceDocumentModel.js';
import { CalqueModal } from '@/components/ui/calque-modal';
import { MODAL_PANEL_PHONE, MODAL_FOOTER_PHONE } from '@/lib/modalClasses';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { saisieDevisAPerdre } from '@/lib/devisFermeture.js';
import { manquesDevis, RAISONS_DEVIS } from '@/lib/devisValidation.js';
import { useAfficherMarges } from '@hooks/useAfficherMarges';
import { toast } from 'sonner';

/**
 * @param {object} p
 * @param {object} p.lead
 * @param {Array<object>} [p.initialLines] lignes pré-remplies (ex. dimensionnement clim /clim) — sections comprises
 * @param {string} [p.initialFamily] famille d'installation pré-sélectionnée (QUOTE_TEMPLATE_FAMILIES)
 * @param {{ quote: object, lines: object[] }} [p.devisAModifier] devis existant à modifier (mode édition)
 * @param {string|null} [p.interventionId] carte SAV vers laquelle flécher le devis créé (fiche SAV) : pas de lead, le
 *   devis part sur le client et n'entre jamais dans le pipeline (src/lib/savDevis.js)
 */
export default function CreateDevisModal({ lead, onClose, onCreated, initialLines = null, initialFamily = '', devisAModifier = null, interventionId = null }) {
  const { organization, user } = useAuth();
  const orgId = organization?.id;
  const { createQuote, isCreating, updateQuote, upsertLines } = useDevisMutations(lead?.id);
  const edition = !!devisAModifier?.quote;
  const [enregistrement, setEnregistrement] = useState(false);
  const [importOffre, setImportOffre] = useState(false); // fenêtre « Importer une offre fournisseur » (bouton de l'en-tête)
  const { saveMetre, removeMetre } = useFumMetreMutations(orgId);
  const { updateLead } = useLeadMutations();
  // Familles, chapitres, conditions et validité par défaut : Settings → Socle → Devis
  const { settings, isLoading: settingsLoading } = useOrgSettings();
  const devisConfig = useMemo(() => buildDevisConfig(settings), [settings]);

  // en édition : lignes enregistrées ; une ligne produit sans article ni ligne fournisseur redevient « libre » (éditable)
  const [lines, setLines] = useState(() => (edition
    ? devisAModifier.lines.map((l) => ({ ...l, is_freeform: l.is_freeform ?? (l.line_type === 'product' && !l.catalog_item_id && !l.supplier_product_id) }))
    : (Array.isArray(initialLines) ? initialLines : [])));
  // Métré fumisterie validé (relevé + résultat figé), enregistré APRÈS création du devis
  const [metre, setMetre] = useState(null);
  // « Retirer le métré » : ses lignes sont retirées tout de suite, le métré enregistré l'est à l'enregistrement du devis.
  const [metreRetire, setMetreRetire] = useState(false);
  // Métré déjà enregistré (édition) : une réinjection remplace SES lignes au lieu de les doubler.
  const metreEnregistreQ = useFumMetreByQuote(orgId, edition ? devisAModifier.quote.id : null);
  const metrePrecedent = metre ? metre.resultat?.lignes ?? null
    : !edition || metreRetire ? null
    : metreEnregistreQ.isSuccess ? metreEnregistreQ.data?.resultat?.lignes ?? null
    : undefined; // pas encore lu, ou lecture en échec : on ne devine pas
  // Métré du devis à reprendre (« Reprendre le relevé ») : celui de la session, sinon celui qui est enregistré.
  const metreActuel = metre ? { configurationId: metre.configurationId, releve: metre.releve }
    : edition && !metreRetire && metreEnregistreQ.data ? { configurationId: metreEnregistreQ.data.configuration_id, releve: metreEnregistreQ.data.releve }
    : null;
  // Brouillon du métré rangé par dossier : devis modifié, sinon lead, sinon carte SAV ; aucun ⇒ pas de brouillon.
  // Le devis d'abord : un nouveau devis du même lead ne reprend pas le relevé d'un autre devis.
  const dossierMetre = (edition ? `devis-${devisAModifier.quote.id}` : null) || lead?.id || (interventionId ? `intervention-${interventionId}` : null);
  const enregistrerMetre = async (quoteId, message) => {
    try {
      await saveMetre({ ...metre, quoteId, createdBy: user?.id });
      effacerBrouillonMetre(user?.id, dossierMetre);
    } catch (err) { logger.error('[CreateDevisModal] saveMetre', err); toast.warning(message); }
  };
  const [form, setForm] = useState(() => (edition ? {
    subject: devisAModifier.quote.subject || '', validityDays: String(devisAModifier.quote.validity_days || 30),
    conditions: devisAModifier.quote.conditions || '', commentaire: devisAModifier.quote.commentaire || '',
    notesInternes: devisAModifier.quote.notes_internes || '', globalDiscountPercent: String(devisAModifier.quote.global_discount_percent || 0),
  } : { subject: '', validityDays: '30', conditions: '', commentaire: '', notesInternes: '', globalDiscountPercent: '0' }));
  // validité par défaut de l'org pour un NOUVEAU devis seulement (un devis modifié garde la sienne)
  useEffect(() => { if (!edition) setForm((prev) => ({ ...prev, validityDays: String(devisConfig.document.validite_jours) })); }, [devisConfig.document.validite_jours, edition]);

  // Templates
  const [templates, setTemplates] = useState([]);
  const [selectedFamily, setSelectedFamily] = useState(initialFamily || '');
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  // « Enregistrer en devis type » depuis la saisie, sans créer le devis (Eric 2026-12-04, ouvert aux commerciaux)
  const [devisTypeOuvert, setDevisTypeOuvert] = useState(false);

  // Installation présélectionnée depuis le « Projet » du lead, repli sur le libellé de son équipement (une seule fois, réglages chargés),
  // seulement pour un nouveau devis vide : ni en édition, ni par-dessus des lignes déjà là (clim, devis type).
  const familleAutoFaite = useRef(false);
  useEffect(() => {
    if (familleAutoFaite.current || settingsLoading || edition || initialFamily || lines.length > 0) return;
    familleAutoFaite.current = true;
    const f = familleDuLead(devisConfig, lead);
    if (f) { setSelectedFamily(f); setLines(buildDefaultSections(f, devisConfig)); }
  }, [settingsLoading, edition, initialFamily, lines.length, devisConfig, lead]);

  useEffect(() => {
    if (!orgId) return;
    devisService.getTemplates(orgId).then(({ data }) => setTemplates(data || []));
  }, [orgId]);

  const nbLignes = useMemo(() => lines.filter((l) => l.line_type !== 'section_title').length, [lines]);
  const totals = useMemo(() => computeQuoteTotals(lines, form.globalDiscountPercent), [lines, form.globalDiscountPercent]);
  const marge = useMemo(() => margeFournitures(lines), [lines]);
  const marges = useAfficherMarges();
  // Aperçu pendant la saisie : même modèle de document que le PDF (buildDevisDocumentModel), rien de recalculé ici.
  const [apercuOuvert, setApercuOuvert] = useState(false);
  const modeleApercu = useMemo(() => buildDevisDocumentModel({
    quote: quoteApercu({ lead, form, quote: edition ? devisAModifier.quote : null }),
    lines, totals, company: buildCompanyInfo(settings), config: devisConfig, invoicing: invoicingSettings(settings),
  }), [lead, form, edition, devisAModifier, lines, totals, settings, devisConfig]); // prix d'achat et marge masqués par défaut, affichables par l'administrateur

  // Caractéristiques des articles posés : lues à l'enregistrement pour être FIGÉES sur les lignes cochées
  const idsArticles = useMemo(() => lines.map((l) => l.catalog_item_id).filter(Boolean), [lines]);
  const { articles } = useCatalogItemsSpecs(orgId, idsArticles);

  const applyTemplate = useCallback((template) => {
    if (!template) return;
    const parsedLines = typeof template.lines === 'string' ? JSON.parse(template.lines) : template.lines;
    setLines(parsedLines || []);
    setMetre(null); // lignes remplacées → le métré injecté n'a plus de lignes
    if (template.global_discount_percent) setForm((prev) => ({ ...prev, globalDiscountPercent: String(template.global_discount_percent) }));
    setSelectedTemplateId(template.id);
    toast.success(`Devis type "${template.name}" chargé`);
  }, []);

  const clearTemplate = useCallback(() => {
    setLines([]);
    setMetre(null);
    setSelectedTemplateId(null);
    setForm((prev) => ({ ...prev, globalDiscountPercent: '0' }));
  }, []);

  const setField = useCallback((field, value) => setForm((prev) => ({ ...prev, [field]: value })), []);

  // Fermer sans perdre une saisie : Échap, fond, croix et « Annuler » passent par demanderFermeture.
  // `touche` = l'utilisateur a modifié quelque chose (des lignes reçues d'un dimensionnement comptent).
  const [touche, setTouche] = useState(() => !edition && Array.isArray(initialLines) && initialLines.length > 0);
  const [confirmerAbandon, setConfirmerAbandon] = useState(false);
  const setLinesSaisie = useCallback((maj) => { setTouche(true); setLines(maj); }, []);
  const setFieldSaisie = useCallback((field, value) => { setTouche(true); setField(field, value); }, [setField]);
  const aPerdre = saisieDevisAPerdre({ touche, lines, subject: form.subject });
  const demanderFermeture = () => { if (aPerdre) setConfirmerAbandon(true); else onClose(); };

  // Créer n'est ouvert qu'avec un objet et une ligne chiffrée (règle pure devisValidation.js).
  // L'erreur sous l'objet n'apparaît qu'une fois le champ quitté, ou quand c'est le seul manque.
  const manques = manquesDevis({ subject: form.subject, lines });
  const [objetQuitte, setObjetQuitte] = useState(false);
  const erreurObjet = manques.objet && (objetQuitte || !manques.ligne) ? RAISONS_DEVIS.objet : null;
  // « Créer le devis » reste actif (Eric 2026-11-24 : un bouton grisé ne se comprenait pas, l'objet étant hors de vue
  // après un import d'offre) : un clic avec un manque ouvre une fenêtre qui le dit, et la fermer mène au champ. La raison
  // écrite à côté du bouton y mène aussi.
  const [manqueOuvert, setManqueOuvert] = useState(false);
  const allerAuManque = () => {
    if (manques.objet) {
      setObjetQuitte(true);
      const champ = document.getElementById('devis-objet');
      champ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      champ?.focus({ preventScroll: true });
    } else if (manques.ligne) {
      document.getElementById('devis-lignes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Changer d'installation ne jette plus aucune ligne (retour d'Eric 2026-10-25 : après un import d'offre, on ne pouvait
  // plus changer d'installation sans tout perdre) : les chapitres de la nouvelle installation remplacent les anciens et
  // les lignes y sont reclassées (reclasserDansSections). Sans ligne : chapitres par défaut, comme avant.
  const handleSelectFamily = (f) => {
    const isDeselect = selectedFamily === f;
    const ancienne = selectedFamily;
    setSelectedFamily(isDeselect ? '' : f);
    setSelectedTemplateId(null);
    if (nbLignes === 0) {
      setMetre(null);
      setForm((prev) => ({ ...prev, globalDiscountPercent: '0' }));
      setLines(isDeselect ? [] : buildDefaultSections(f, devisConfig));
      return;
    }
    if (isDeselect) return; // les lignes restent, sous leurs chapitres actuels
    setLines((prev) => reclasserDansSections(prev, buildDefaultSections(f, devisConfig), {
      typeAvant: (titre) => typeChapitre(devisConfig, ancienne, titre),
      typeApres: (titre) => typeChapitre(devisConfig, f, titre),
    }));
  };

  const handleSelectTemplate = (templateId) => {
    const tpl = templates.find((t) => t.id === templateId);
    if (tpl) applyTemplate(tpl);
    else { clearTemplate(); if (selectedFamily) setLines(buildDefaultSections(selectedFamily, devisConfig)); }
  };

  const handleSaveEdition = async (lignes) => {
    const q = devisAModifier.quote;
    setEnregistrement(true);
    try {
      await updateQuote(q.id, {
        subject: form.subject || null, validityDays: parseInt(form.validityDays) || 30, conditions: form.conditions || null,
        commentaire: form.commentaire || null, notesInternes: form.notesInternes || null,
        globalDiscountPercent: parseFloat(form.globalDiscountPercent) || 0,
      });
      await upsertLines(q.id, lignes, parseFloat(form.globalDiscountPercent) || 0);
      if (metre) await enregistrerMetre(q.id, 'Devis enregistré, mais le relevé de métré n\x27a pas pu être enregistré');
      else if (metreRetire) {
        try { await removeMetre(q.id); } catch (err) { logger.error('[CreateDevisModal] removeMetre', err); toast.warning('Devis enregistré, mais le métré n\x27a pas pu être retiré'); }
      }
      toast.success('Devis modifié');
      if (q.pennylane_quote_id) toast.info('Le devis Pennylane n\x27est pas encore à jour : cliquez « Renvoyer dans Pennylane » sur la fiche du devis');
      onCreated?.(q);
      onClose();
    } catch (err) {
      logger.error('[CreateDevisModal] édition', err);
      toast.error(err?.message || 'Erreur lors de l\x27enregistrement du devis');
    } finally { setEnregistrement(false); }
  };

  const handleCreate = async () => {
    if (manques.raison) {
      if (manques.objet) setObjetQuitte(true);
      setManqueOuvert(true);
      return;
    }
    // Article non chargé / supprimé : la ligne garde ses caractéristiques déjà figées, on prévient sans bloquer le devis
    const nonResolues = lignesNonResolues(lines, articles);
    if (nonResolues > 0) toast.warning(`Caractéristiques non actualisées pour ${nonResolues} ligne${nonResolues > 1 ? 's' : ''}`);
    const figees = figerCaracteristiques(lines, articles, canonicalFieldsForCategory);
    if (edition) { await handleSaveEdition(figees); return; }
    try {
      const created = await createQuote({
        orgId,
        leadId: lead?.id || null,
        clientId: lead?.client_id || null,
        interventionId,
        subject: form.subject || null,
        validityDays: parseInt(form.validityDays) || 30,
        conditions: form.conditions || null,
        commentaire: form.commentaire || null,
        notesInternes: form.notesInternes || null,
        globalDiscountPercent: parseFloat(form.globalDiscountPercent) || 0,
        lines: figees,
        createdBy: user?.id,
      });
      // Le devis existe quoi qu'il arrive : l'échec du métré est signalé, jamais avalé
      if (metre) await enregistrerMetre(created.id, 'Devis créé, mais le relevé de métré n\'a pas pu être enregistré');
      // Lead sans « Projet » : la famille du devis le renseigne (les anciens leads se remplissent au fil des devis)
      const cleProjet = familleDe(devisConfig, selectedFamily)?.key;
      if (lead?.id && !lead.project_family_key && cleProjet) {
        try { await updateLead(lead.id, { project_family_key: cleProjet }); }
        catch (err) { logger.error('[CreateDevisModal] projet du lead', err); toast.warning('Devis créé, mais le projet du lead n\'a pas pu être renseigné'); }
      }
      toast.success('Devis créé');
      onCreated?.(created);
      onClose();
    } catch (err) {
      logger.error('[CreateDevisModal]', err);
      toast.error(err?.message || 'Erreur lors de la création du devis');
    }
  };

  return (
    <CalqueModal onClose={demanderFermeture} titreId="devis-titre" className="flex items-center justify-center bg-black/40">
      {/* Sous `sm`, plein écran (MODAL_PANEL_PHONE) : sans largeur bornée, le panneau suivait son contenu et dépassait l'écran (recette mobile 2026-12-04). */}
      <div className={`bg-white rounded-xl shadow-xl w-full min-w-0 max-w-5xl xl:max-w-[min(96vw,100rem)] max-h-[92vh] flex flex-col sm:m-4 ${MODAL_PANEL_PHONE}`}>
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b">
          <h2 id="devis-titre" className="text-lg font-semibold text-secondary-900">{edition ? `Modifier le devis ${devisAModifier.quote.quote_number || ''}` : 'Nouveau devis'}</h2>
          <button type="button" onClick={demanderFermeture} className="p-1 hover:bg-secondary-100 rounded" aria-label="Fermer"><X className="w-5 h-5 text-secondary-500" /></button>
        </div>

        <div className="flex-1 min-h-0 min-w-0 flex">
        <div className="flex-1 min-w-0 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          <DevisEntete lead={lead} form={form} setField={setFieldSaisie} selectedFamily={selectedFamily} onSelectFamily={(f) => { setTouche(true); handleSelectFamily(f); }}
            templates={templates} selectedTemplateId={selectedTemplateId} onSelectTemplate={(t) => { setTouche(true); handleSelectTemplate(t); }}
            erreurObjet={erreurObjet} onObjetQuitte={() => setObjetQuitte(true)} familles={famillesActives(devisConfig).map((f) => f.label)} onImportOffre={() => setImportOffre(true)} />
          <div id="devis-lignes" className="scroll-mt-4">
            <DevisStepLines orgId={orgId} lines={lines} setLines={setLinesSaisie} leadId={lead?.id} family={selectedFamily} onMetreValidated={(m) => { setMetre(m); setMetreRetire(false); }}
              metrePrecedent={metrePrecedent} metreActuel={metreActuel} onRetirerMetre={() => { setMetre(null); setMetreRetire(true); }} dossierMetre={dossierMetre} devisConfig={devisConfig} importOffreOuvert={importOffre} onFermerImportOffre={() => setImportOffre(false)} articles={articles} />
          </div>
          {nbLignes > 0 && <DevisConditions form={form} setField={setFieldSaisie} lines={lines} devisConfig={devisConfig} />}
        </div>
        {/* Aperçu du devis tel que le client le recevra (même modèle que le PDF) : à droite sur grand écran */}
        <aside aria-label="Aperçu du devis" className="hidden xl:block w-[32rem] shrink-0 overflow-y-auto border-l border-secondary-200 bg-secondary-100 p-4">
          <p className="mb-2 text-xs font-medium text-secondary-600">Aperçu</p>
          <div style={{ zoom: 0.66 }}><ApercuDevis model={modeleApercu} lecture /></div>
        </aside>
        </div>

        {devisTypeOuvert && (
          <EnregistrerDevisType
            orgId={orgId} userId={user?.id} lines={lines} globalDiscountPercent={form.globalDiscountPercent}
            familles={famillesActives(devisConfig).map((f) => f.label)} familleParDefaut={selectedFamily}
            onFermer={() => setDevisTypeOuvert(false)}
            onEnregistre={(t) => { if (t) setTemplates((prev) => [...prev, t].sort((a, b) => a.name.localeCompare(b.name, 'fr'))); }}
          />
        )}

        {/* Pied : totaux vivants + action unique */}
        <div className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-t bg-white min-w-0 ${MODAL_FOOTER_PHONE}`}>
          <div className="text-sm text-secondary-600 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Total HT <b className="text-secondary-900">{formatEuro(totals.total_ht)}</b></span>
            <span>TTC <b className="text-secondary-900 text-base">{formatEuro(totals.total_ttc)}</b></span>
            {marges.visibles && marge.nb > 0 && <span className="text-xs">marge fournitures {formatEuro(marge.marge)} HT · {marge.taux.toFixed(0)} %</span>}
            {marges.peut && (
              <label className="inline-flex items-center gap-1.5 text-xs text-secondary-600">
                <input type="checkbox" checked={marges.visibles} onChange={marges.basculer} className="rounded border-secondary-300" />
                Afficher les marges
              </label>
            )}
            {nbLignes === 0 && <span className="text-xs text-secondary-400">Aucune ligne</span>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {manques.raison && (
              <span role="status">
                <button type="button" onClick={allerAuManque}
                  className="text-xs text-st-attente underline underline-offset-2 hover:text-secondary-900"
                  title="Aller au champ à compléter">
                  {manques.raison}
                </button>
              </span>
            )}
            {nbLignes > 0 && !devisTypeOuvert && (
              <button type="button" onClick={() => setDevisTypeOuvert(true)} className="btn-secondary inline-flex items-center gap-1.5" title="Garder ces lignes comme modèle pour les prochains devis">
                <BookmarkPlus className="w-4 h-4" aria-hidden="true" />Enregistrer en devis type
              </button>
            )}
            <button type="button" onClick={() => setApercuOuvert(true)} className="btn-secondary xl:hidden inline-flex items-center gap-1.5"><Eye className="w-4 h-4" aria-hidden="true" />Aperçu</button>
            <button type="button" onClick={demanderFermeture} className="btn-secondary">Annuler</button>
            <button type="button" onClick={handleCreate} disabled={isCreating || enregistrement} className="btn-primary">
              {(isCreating || enregistrement) && <Loader2 className="w-4 h-4 animate-spin mr-2" />}{edition ? 'Enregistrer les modifications' : 'Créer le devis'}
            </button>
          </div>
        </div>
      </div>

      {apercuOuvert && (
        <CalqueModal onClose={() => setApercuOuvert(false)} z="z-[60]" titreId="apercu-devis-titre">
          <div className={`bg-secondary-100 rounded-xl shadow-xl w-full min-w-0 max-w-3xl max-h-[92vh] flex flex-col ${MODAL_PANEL_PHONE}`}>
            <div className="flex items-center justify-between px-5 py-3 border-b bg-white rounded-t-xl">
              <h3 id="apercu-devis-titre" className="text-base font-semibold text-secondary-900">Aperçu du devis</h3>
              <button type="button" onClick={() => setApercuOuvert(false)} className="btn-secondary btn-sm">Retour au devis</button>
            </div>
            <div className="flex-1 overflow-y-auto p-4"><ApercuDevis model={modeleApercu} lecture /></div>
          </div>
        </CalqueModal>
      )}

      <ConfirmDialog
        open={manqueOuvert}
        onOpenChange={setManqueOuvert}
        // Le curseur va au champ une fois la fenêtre fermée : posé avant, il était repris par la fenêtre (recette H17).
        onCloseAutoFocus={(e) => { e.preventDefault(); allerAuManque(); }}
        title={manques.raison || ''}
        description={null}
        confirmLabel="OK"
        cancelLabel={null}
        variant="default"
        onConfirm={() => setManqueOuvert(false)}
      />
      <ConfirmDialog
        open={confirmerAbandon}
        onOpenChange={setConfirmerAbandon}
        title={edition ? 'Abandonner les modifications ?' : 'Abandonner le devis ?'}
        description={edition ? 'Les modifications non enregistrées seront perdues.' : 'Les lignes saisies seront perdues : le devis n’est pas encore créé.'}
        confirmLabel="Abandonner"
        cancelLabel="Continuer la saisie"
        onConfirm={() => { setConfirmerAbandon(false); onClose(); }}
      />
    </CalqueModal>
  );
}
