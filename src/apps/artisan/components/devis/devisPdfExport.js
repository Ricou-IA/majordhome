/**
 * devisPdfExport.js — seule définition de « devis → PDF avec ses annexes ».
 * Utilisée par « Générer PDF » de la fenêtre du devis et par l'envoi au client (useDevisAccord) :
 * le PDF que le client reçoit est celui que le bureau génère, pas un second rendu.
 *
 * Tout est chargé à la demande (react-pdf est lourd). La fonction ne montre rien : elle rend ses
 * avertissements, que l'appelant affiche.
 */

/**
 * @param {object} p
 * @param {string} p.orgId
 * @param {object} p.quote devis (ligne de `majordhome_quotes`)
 * @param {Array<object>} p.lines lignes du devis
 * @param {object} p.totals `computeQuoteTotals(lines, remise)`
 * @param {object} p.settings réglages de l'organisation
 * @param {object} p.devisConfig `buildDevisConfig(settings)`
 * @returns {Promise<{ blob: Blob, model: object, avertissements: string[] }>} `model` : modèle de document
 *   (source de la photo envoyée au client) ; `avertissements` : phrases prêtes à afficher.
 */
export async function genererPdfDevis({ orgId, quote, lines, totals, settings, devisConfig }) {
  const avertissements = [];
  const { generateDevisPdfBlob } = await import('./DevisPDF');
  const { buildCompanyInfo } = await import('@/lib/orgBranding');
  const { buildDevisDocumentModel } = await import('@/lib/devisDocumentModel.js');
  const { invoicingSettings } = await import('@/lib/invoiceDocumentModel.js');
  // Une seule source : le modèle de document (même rendu que l'aperçu de Settings → Devis)
  const model = buildDevisDocumentModel({
    quote, lines, totals, company: buildCompanyInfo(settings),
    config: devisConfig, invoicing: invoicingSettings(settings),
  });

  // annexes : fiche technique de chaque équipement puis brochure de l'entreprise (devisAnnexes.js)
  const { annexesDevis, articlesEquipement } = await import('@/lib/devisAnnexes.js');
  const { typeChapitre } = await import('@/lib/devisConfig.js');
  const { catalogItemsService } = await import('@services/catalogItems.service');
  const { joindreAnnexes } = await import('./devisAnnexesExport');
  const typeDe = (titre) => typeChapitre(devisConfig, null, titre);
  const { data: documents, error: errDocs } = await catalogItemsService.getDocumentsArticles(orgId, articlesEquipement(lines, typeDe));
  if (errDocs) avertissements.push('Fiches techniques introuvables : le devis part sans elles');
  const annexes = annexesDevis({ lines, typeDe, documents: documents || [], brochure: devisConfig.brochure });
  // plan du conduit (métré de fumisterie enregistré) : juste après le devis, avant les fiches techniques
  const { genererPlanConduit } = await import('./metre/planConduitExport');
  const plan = await genererPlanConduit({ orgId, quote, settings, variante: 'offre' });
  if (plan.raison === 'erreur') avertissements.push(`Plan du conduit non joint : ${plan.message}`);
  if (plan.logoManquant) avertissements.push('Logo de l’entreprise illisible : le plan du conduit part sans logo');
  const insertions = plan.blob ? [{ label: 'Plan du conduit', blob: plan.blob }] : [];
  const { blob, ignorees } = await joindreAnnexes(await generateDevisPdfBlob(model), annexes, insertions);
  if (ignorees.length) avertissements.push(`Annexe${ignorees.length > 1 ? 's' : ''} non jointe${ignorees.length > 1 ? 's' : ''} : ${ignorees.join(', ')}`);
  return { blob, model, avertissements };
}
