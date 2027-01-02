/**
 * cacheKeys.js — Factories de clés de cache React Query centralisées
 * ============================================================================
 * Source unique pour toutes les clés de cache TanStack React Query.
 * Élimine les imports croisés entre hooks et garantit la cohérence.
 *
 * Convention (P0.11 — 2026-05-21) : toutes les familles utilisent
 * `all: (orgId) => [<domain>, orgId]` en racine, et toutes les sous-keys
 * prennent `orgId` en 1ᵉʳ paramètre. Pattern défini par `pricingKeys`
 * (P0.0.6) et généralisé à toutes les familles.
 *
 *   Avantages :
 *     - Le cache est scopé par org à TOUS les niveaux → un user qui
 *       changerait d'org (multi-tenant futur) ne voit jamais le cache
 *       d'une autre org via partial match.
 *     - `invalidateQueries({ queryKey: clientKeys.all(orgId) })` invalide
 *       tout le cache clients d'une org spécifique sans toucher aux autres.
 *     - `invalidateQueries({ queryKey: ['clients'] })` reste possible
 *       (préfixe match TanStack v5) si on veut tout invalider toutes orgs.
 *
 *   Bénéfice net aujourd'hui : nul tant qu'aucun user n'est dans 2 orgs
 *   simultanément. `queryClient.clear()` au logout (P0.12) couvre déjà le
 *   switch d'org. Mais c'est de la défense en profondeur indispensable
 *   avant l'onboarding 2ᵉ entreprise.
 *
 * Usage côté hook (pattern standard) :
 *
 *   const { organization } = useAuth();
 *   const orgId = organization?.id;
 *   useQuery({
 *     queryKey: clientKeys.detail(orgId, clientId),
 *     queryFn: () => clientsService.getById(clientId),
 *     enabled: !!orgId && !!clientId,  // évite fire avant que orgId soit résolu
 *   });
 * ============================================================================
 */

// --- Clients ---
export const clientKeys = {
  all: (orgId) => ['clients', orgId],
  lists: (orgId) => [...clientKeys.all(orgId), 'list'],
  list: (orgId, filters) => [...clientKeys.lists(orgId), filters],
  details: (orgId) => [...clientKeys.all(orgId), 'detail'],
  detail: (orgId, id) => [...clientKeys.details(orgId), id],
  stats: (orgId) => [...clientKeys.all(orgId), 'stats'],
  search: (orgId, query) => [...clientKeys.all(orgId), 'search', query],
  activities: (orgId, clientId) => [...clientKeys.all(orgId), 'activities', clientId],
  audit: (orgId, clientId) => [...clientKeys.all(orgId), 'audit', clientId],
  equipments: (orgId, clientId) => [...clientKeys.all(orgId), 'equipments', clientId],
  equipmentKinds: (orgId) => [...clientKeys.all(orgId), 'equipment-kinds'],
  brands: (orgId) => [...clientKeys.all(orgId), 'brands'],
  pricingTypes: (orgId) => [...clientKeys.all(orgId), 'pricing-types'],
  duplicates: (orgId, probe) => [...clientKeys.all(orgId), 'duplicates', probe],
  linked: (orgId, clientId) => [...clientKeys.all(orgId), 'linked', clientId],
  mergePreview: (orgId, survivorId, absorbedId) => [...clientKeys.all(orgId), 'merge-preview', survivorId, absorbedId],
  absorbees: (orgId, clientId) => [...clientKeys.all(orgId), 'absorbees', clientId],
};

// --- Contracts ---
export const contractKeys = {
  all: (orgId) => ['contracts', orgId],
  lists: (orgId) => [...contractKeys.all(orgId), 'list'],
  detail: (orgId, contractId) => [...contractKeys.all(orgId), 'detail', contractId],
  byClient: (orgId, clientId) => [...contractKeys.all(orgId), 'byClient', clientId],
  equipments: (orgId, contractId) => [...contractKeys.all(orgId), 'equipments', contractId],
  stats: (orgId, year) => [...contractKeys.all(orgId), 'stats', year],
  parc: (orgId) => [...contractKeys.all(orgId), 'parc'],
};

// --- Leads ---
export const leadKeys = {
  all: (orgId) => ['leads', orgId],
  lists: (orgId) => [...leadKeys.all(orgId), 'list'],
  list: (orgId, filters) => [...leadKeys.lists(orgId), filters],
  detail: (orgId, id) => [...leadKeys.all(orgId), 'detail', id],
  activities: (orgId, leadId) => [...leadKeys.all(orgId), 'activities', leadId],
  audit: (orgId, leadId) => [...leadKeys.all(orgId), 'audit', leadId],
  sources: (orgId) => [...leadKeys.all(orgId), 'sources'],
  statuses: (orgId) => [...leadKeys.all(orgId), 'statuses'],
  commercials: (orgId) => [...leadKeys.all(orgId), 'commercials'],
  search: (orgId, query, statusIds = null) => [...leadKeys.all(orgId), 'search', query, statusIds],
  recentCards: (orgId) => [...leadKeys.all(orgId), 'recent-cards'],
  longTerm: (orgId, filters) => [...leadKeys.all(orgId), 'longTerm', filters],
};

// --- Lead Interactions (timeline MT-LT) ---
export const leadInteractionKeys = {
  all: (orgId) => ['lead-interactions', orgId],
  byLead: (orgId, leadId) => [...leadInteractionKeys.all(orgId), 'byLead', leadId],
};

// --- Kanban Cards (Phase 1 pipeline multi-devis) ---
export const kanbanCardKeys = {
  all: (orgId) => ['kanban-cards', orgId],
};

// --- Dashboard du pipeline (leads + cartes + RDV commerciaux + devis, depuis une date) ---
export const pipelineDashboardKeys = {
  all: (orgId) => ['pipeline-dashboard', orgId],
  data: (orgId, depuis) => [...pipelineDashboardKeys.all(orgId), depuis],
};

// --- Appointments ---
export const appointmentKeys = {
  all: (orgId) => ['appointments', orgId],
  lists: (orgId) => [...appointmentKeys.all(orgId), 'list'],
  list: (orgId, dateRange, filters) => [...appointmentKeys.lists(orgId), dateRange, filters],
  detail: (orgId, id) => [...appointmentKeys.all(orgId), 'detail', id],
  clients: (orgId) => [...appointmentKeys.all(orgId), 'client'],
  byClient: (orgId, clientId) => [...appointmentKeys.clients(orgId), clientId],
  teamMembers: (orgId) => ['team-members', orgId],
  technicians: (orgId, appointmentIds) => [...appointmentKeys.all(orgId), 'technicians', appointmentIds],
  dayAvailability: (orgId, date) => [...appointmentKeys.all(orgId), 'day-availability', date],
  // Feuille de route : RDV du jour avec coordonnées, puis trajets d'un itinéraire
  dayRoute: (orgId, date) => [...appointmentKeys.all(orgId), 'day-route', date],
  routeLegs: (orgId, itineraryKey) => [...appointmentKeys.all(orgId), 'route-legs', itineraryKey],
  // Coordonnées du lieu d'un RDV en cours de pose (client géocodé, sinon adresse saisie)
  rdvCoords: (orgId, cle) => [...appointmentKeys.all(orgId), 'rdv-coords', cle],
  chantier: (orgId, chantierId) => [...appointmentKeys.all(orgId), 'chantier', chantierId],
  // Jours de pose de tous les chantiers d'un lead (bloc « Jours de pose » de la fenêtre du RDV)
  posesDuLead: (orgId, leadId) => [...appointmentKeys.all(orgId), 'poses-lead', leadId],
  // RDV d'une même carte Entretien / SAV (bloc « Jours d'intervention » de la fenêtre du RDV)
  rdvsDeLaCarte: (orgId, interventionId) => [...appointmentKeys.all(orgId), 'rdvs-carte', interventionId],
  // Appros des chantiers des RDV d'installation affichés (pose provisoire hachurée)
  chantierOrders: (orgId, chantierIds) => [...appointmentKeys.all(orgId), 'chantier-orders', chantierIds],
  quotedLeads: (orgId, leadIds) => [...appointmentKeys.all(orgId), 'quoted-leads', leadIds],
  // CA HT programmé : journées et montants des affaires de la plage affichée (usePlanningCa).
  // Sous `all` : toute écriture d'un RDV recalcule la répartition par journée.
  caAffaires: (orgId, startDate, endDate) => [...appointmentKeys.all(orgId), 'ca-affaires', startDate, endDate],
  audit: (orgId, id) => [...appointmentKeys.all(orgId), 'audit', id],
};

// --- Départ / retour d'une journée de technicien (exception du jour) ---
export const dayEndpointKeys = {
  all: (orgId) => ['day-endpoints', orgId],
  byDay: (orgId, teamMemberId, date) => [...dayEndpointKeys.all(orgId), teamMemberId, date],
};

// --- Interventions ---
export const interventionKeys = {
  all: (orgId) => ['interventions', orgId],
  detail: (orgId, id) => [...interventionKeys.all(orgId), 'detail', id],
  fileUrls: (orgId, id) => [...interventionKeys.all(orgId), 'files', id],
  byProject: (orgId, projectId) => [...interventionKeys.all(orgId), 'project', projectId],
  // Rapport d'intervention SAV : RDV de la carte et leurs techniciens (date et intervenants proposés)
  rapportSav: (orgId, id) => [...interventionKeys.all(orgId), 'rapport-sav', id],
};

// --- Chantiers ---
export const chantierKeys = {
  all: (orgId) => ['chantiers', orgId],
  lists: (orgId) => [...chantierKeys.all(orgId), 'list'],
  list: (orgId) => [...chantierKeys.lists(orgId)],
  byClient: (orgId, clientId) => [...chantierKeys.all(orgId), 'client', clientId],
  apresVente: (orgId) => [...chantierKeys.all(orgId), 'apres-vente'],
  pv: (orgId, chantierId) => [...chantierKeys.all(orgId), 'pv', chantierId],
};

// --- Prospects ---
export const prospectKeys = {
  all: (orgId) => ['prospects', orgId],
  lists: (orgId) => [...prospectKeys.all(orgId), 'list'],
  list: (orgId, module, filters) => [...prospectKeys.lists(orgId), module, filters],
  details: (orgId) => [...prospectKeys.all(orgId), 'detail'],
  detail: (orgId, id) => [...prospectKeys.details(orgId), id],
  interactions: (orgId, id) => [...prospectKeys.all(orgId), 'interactions', id],
  stats: (orgId, module) => [...prospectKeys.all(orgId), 'stats', module],
  sirens: (orgId, module) => [...prospectKeys.all(orgId), 'sirens', module],
};

// --- Mailing (logs) ---
export const mailingKeys = {
  all: (orgId) => ['mailing', orgId],
  byClient: (orgId, clientId) => [...mailingKeys.all(orgId), 'client', clientId],
  byLead: (orgId, leadId) => [...mailingKeys.all(orgId), 'lead', leadId],
};

// --- Mail Campaigns (templates paramétrables) ---
export const mailCampaignKeys = {
  all: (orgId) => ['mail-campaigns', orgId],
  lists: (orgId) => [...mailCampaignKeys.all(orgId), 'list'],
  list: (orgId) => [...mailCampaignKeys.lists(orgId)],
  detail: (orgId, id) => [...mailCampaignKeys.all(orgId), 'detail', id],
  // Gabarit transactionnel par clé (ex. `facture_entretien`) — Settings → Communication →
  // Emails (2026-09-23) : invalider via `mailCampaignKeys.all(orgId)` comme le reste de la famille.
  byKey: (orgId, key) => [...mailCampaignKeys.all(orgId), 'by-key', key],
  // Détection d'un gabarit ARCHIVÉ par clé (M5, 2026-09-24) : distingue « jamais créé » (bouton de
  // création) de « archivé » (lien de restauration) — évite de refaire buter la contrainte
  // unique `(org_id, key)` sur un create.
  archivedByKey: (orgId, key) => [...mailCampaignKeys.all(orgId), 'archived-by-key', key],
  // Nombre d'envois au journal d'une campagne, par son nom (page du mail : le nom se fige au premier envoi).
  envois: (orgId, libelle) => [...mailCampaignKeys.all(orgId), 'envois', libelle],
};

// --- Mail Segments (catalogue de ciblages réutilisables) ---
export const mailSegmentKeys = {
  all: (orgId) => ['mail-segments', orgId],
  lists: (orgId) => [...mailSegmentKeys.all(orgId), 'list'],
  list: (orgId) => [...mailSegmentKeys.lists(orgId)],
  detail: (orgId, id) => [...mailSegmentKeys.all(orgId), 'detail', id],
  count: (orgId, filters, campaignName) => [...mailSegmentKeys.all(orgId), 'count', campaignName, filters],
  preview: (orgId, filters, campaignName) => [...mailSegmentKeys.all(orgId), 'preview', campaignName, filters],
};

// --- Mail Campaign Stats (KPIs agrégés par campagne) ---
export const mailCampaignStatsKeys = {
  all: (orgId) => ['mail-campaign-stats', orgId],
  list: (orgId) => [...mailCampaignStatsKeys.all(orgId), 'list'],
  recipients: (orgId, campaignName, mode) => [
    ...mailCampaignStatsKeys.all(orgId),
    'recipients',
    campaignName,
    mode,
  ],
};

// --- SMS ---
export const smsKeys = {
  all: (orgId) => ['sms', orgId],
  byClient: (orgId, clientId) => [...smsKeys.all(orgId), 'client', clientId],
  byIntervention: (orgId, interventionId) => [...smsKeys.all(orgId), 'intervention', interventionId],
  remindedClients: (orgId, year) => [...smsKeys.all(orgId), 'reminded-clients', year],
};

// --- Aides CEE (devis) : le catalogue des travaux seulement, jamais une demande ni un résultat ---
export const aidesKeys = {
  all: (orgId) => ['aides', orgId],
  gestes: (orgId) => [...aidesKeys.all(orgId), 'gestes'],
  communes: (orgId, codePostal) => [...aidesKeys.all(orgId), 'communes', codePostal],
  saisie: (orgId, quoteId) => [...aidesKeys.all(orgId), 'saisie', quoteId],
};

// --- Lien MonsieurDPE (fiche client) ---
export const dpeLienKeys = {
  all: (orgId) => ['dpe-lien', orgId],
  acces: (orgId, dpeNumber) => [...dpeLienKeys.all(orgId), 'acces', dpeNumber],
  verification: (orgId, dpeNumber) => [...dpeLienKeys.all(orgId), 'verification', dpeNumber],
  client: (orgId, clientId) => [...dpeLienKeys.all(orgId), 'client', clientId],
};

// --- Pricing per-org (P0.0.6 — pattern de référence pour P0.11) ---
export const pricingKeys = {
  all: (orgId) => ['pricing', orgId],
  zones: (orgId) => [...pricingKeys.all(orgId), 'zones'],
  equipmentTypes: (orgId) => [...pricingKeys.all(orgId), 'equipmentTypes'],
  rates: (orgId) => [...pricingKeys.all(orgId), 'rates'],
  ratesByZone: (orgId, zoneId) => [...pricingKeys.all(orgId), 'rates', zoneId],
  discounts: (orgId) => [...pricingKeys.all(orgId), 'discounts'],
  extras: (orgId) => [...pricingKeys.all(orgId), 'extras'],
  allData: (orgId) => [...pricingKeys.all(orgId), 'allData'],
  // Catégories d'équipement (référentiel 2026-09). activeOnly dans la clé : la liste
  // admin (toutes) et la liste des sélecteurs (actives) ne partagent pas une entrée.
  categories: (orgId, activeOnly = true) => [...pricingKeys.all(orgId), 'categories', activeOnly],
  contractItems: (orgId, contractId) => [...pricingKeys.all(orgId), 'contractItems', contractId],
  contractOverrides: (orgId, contractId) => [...pricingKeys.all(orgId), 'contractOverrides', contractId],
};

// --- Compétences techniciens (team_member_skills, type × rôle) ---
export const teamSkillKeys = {
  all: (orgId) => ['teamSkills', orgId],
  byMembers: (orgId, memberIds) => [...teamSkillKeys.all(orgId), 'members', [...(memberIds || [])].sort().join(',')],
};

// --- Permissions ---
export const permissionKeys = {
  all: (orgId) => ['permissions', orgId],
  org: (orgId) => [...permissionKeys.all(orgId)],
  members: (orgId) => [...permissionKeys.all(orgId), 'members'],
  historique: (orgId, limite) => [...permissionKeys.all(orgId), 'historique', limite],
};

// « Moi » : mes fiches commerciales et mes poses au planning (mon_perimetre) — 20270108_1
export const perimetreKeys = {
  all: (orgId) => ['perimetre', orgId],
  moi: (orgId, userId) => [...perimetreKeys.all(orgId), userId],
  leads: (orgId, userId) => [...perimetreKeys.all(orgId), userId, 'leads'],
};

// Profils maison (org_roles / member_org_roles) — 20261006_1
export const orgRoleKeys = {
  all: (orgId) => ['orgRoles', orgId],
  list: (orgId) => [...orgRoleKeys.all(orgId), 'list'],
  members: (orgId) => [...orgRoleKeys.all(orgId), 'members'],
};

// --- Entretien SAV ---
export const entretienSavKeys = {
  all: (orgId) => ['entretien-sav', orgId],
  lists: (orgId) => [...entretienSavKeys.all(orgId), 'list'],
  list: (orgId) => [...entretienSavKeys.lists(orgId)],
  stats: (orgId) => [...entretienSavKeys.all(orgId), 'stats'],
  children: (orgId, parentId) => [...entretienSavKeys.all(orgId), 'children', parentId],
  // Une carte lue seule (demande SAV affichée dans la fenêtre de son RDV)
  card: (orgId, interventionId) => [...entretienSavKeys.all(orgId), 'card', interventionId],
  // État du pipeline des leads reliés à des cartes SAV (devis de remplacement) ; `leadIds` triés
  projets: (orgId, leadIds) => [...entretienSavKeys.all(orgId), 'projets', (leadIds || []).join(',')],
};

// --- Technical Visit ---
export const technicalVisitKeys = {
  all: (orgId) => ['technical-visits', orgId],
  byLead: (orgId, leadId) => [...technicalVisitKeys.all(orgId), 'lead', leadId],
  photos: (orgId, visitId) => [...technicalVisitKeys.all(orgId), 'photos', visitId],
};

// --- Certificats ---
export const certificatKeys = {
  all: (orgId) => ['certificats', orgId],
  byIntervention: (orgId, interventionId) => [...certificatKeys.all(orgId), 'intervention', interventionId],
  tree: (orgId, interventionId) => [...certificatKeys.all(orgId), 'tree', interventionId],
  // Certificats d'une liste d'interventions (documents de l'onglet Interventions d'une fiche client).
  documents: (orgId, projectId) => [...certificatKeys.all(orgId), 'documents', projectId],
  attestation: (orgId, interventionId) => [...certificatKeys.all(orgId), 'attestation', interventionId],
  rdvTechniciens: (orgId, interventionId) => [...certificatKeys.all(orgId), 'rdv-techniciens', interventionId],
};

// --- Aspirateur de sites fournisseurs ---
export const aspirateurKeys = {
  all: (orgId) => ['aspirateur', orgId],
  etat: (orgId, supplierId, siteUrl) => [...aspirateurKeys.all(orgId), 'etat', supplierId, siteUrl || null],
  travail: (orgId, supplierId) => [...aspirateurKeys.all(orgId), 'travail', supplierId],
  propositions: (orgId, supplierId) => [...aspirateurKeys.all(orgId), 'propositions', supplierId],
};

// --- Suppliers ---
export const supplierKeys = {
  all: (orgId) => ['suppliers', orgId],
  lists: (orgId) => [...supplierKeys.all(orgId), 'list'],
  list: (orgId) => [...supplierKeys.lists(orgId)],
  detail: (orgId, id) => [...supplierKeys.all(orgId), 'detail', id],
  products: (orgId, supplierId) => [...supplierKeys.all(orgId), 'products', supplierId],
  productDetail: (orgId, productId) => [...supplierKeys.all(orgId), 'product', productId],
  productVariants: (orgId, parentId) => [...supplierKeys.all(orgId), 'variants', parentId],
  // Connexion catalogue d'un fournisseur (statut des identifiants Vault — jamais la valeur)
  connector: (orgId, supplierId) => [...supplierKeys.all(orgId), 'connector', supplierId],
  // Marques distinctes d'un fournisseur (filtre Marque de la liste produits)
  brands: (orgId, supplierId) => [...supplierKeys.all(orgId), 'brands', supplierId],
  // Famille « catalogue par catégorie » (page /clim Dimensionnement, etc.) : toute mutation
  // produit (CRUD, image, variante) l'invalide en bloc — une catégorie ne sait pas quel
  // fournisseur vient de bouger.
  productsByCategories: (orgId) => [...supplierKeys.all(orgId), 'products-by-category'],
  productsByCategory: (orgId, category) => [...supplierKeys.productsByCategories(orgId), category],
  searchProducts: (orgId, query) => [...supplierKeys.all(orgId), 'search-products', query],
  productDocuments: (orgId, productId) => [...supplierKeys.all(orgId), 'product-documents', productId],
  productDocumentsByIds: (orgId, ids) => [...supplierKeys.all(orgId), 'product-documents-batch', ...(ids || [])],
};

// --- Articles Arpet (base du devis, matrice fournisseurs, harmonisation) ---
// Toute mutation d'article invalide aussi supplierKeys.all(orgId) (les lignes fournisseur changent d'article).
/**
 * Bibliothèque des documents (RPC bibliotheque_lire) : documents partagés et de l'entreprise, liens, modèles.
 */
export const bibliothequeKeys = {
  all: (orgId) => ['bibliotheque', orgId],
};

/**
 * « Demander à la documentation » (edge documents-repondre) : état de la documentation d'un client (clientId nul =
 * barre libre) et questions posées (`cle` = portée et client).
 */
export const questionsDocumentsKeys = {
  all: (orgId) => ['questions-documents', orgId],
  etat: (orgId, clientId) => [...questionsDocumentsKeys.all(orgId), 'etat', clientId],
  historiques: (orgId) => [...questionsDocumentsKeys.all(orgId), 'historique'],
  historique: (orgId, cle) => [...questionsDocumentsKeys.historiques(orgId), cle],
};

/**
 * Documents d'un équipement (majordhome.equipment_documents) — portée appareil, modèle ou marque,
 * lus par equipment_id via la vue majordhome_equipment_model_documents.
 */
export const equipmentDocumentKeys = {
  all: (orgId) => ['equipment-documents', orgId],
  byEquipments: (orgId, idsKey) => [...equipmentDocumentKeys.all(orgId), 'by-equipments', idsKey || ''],
};

/**
 * Modèles fabricant d'appareil (relevé du site du fabricant) : fiche, nomenclature (pièces détachées), images
 * signées, liste proposée pour une marque.
 */
export const equipmentModelKeys = {
  all: (orgId) => ['equipment-models', orgId],
  detail: (orgId, modelId) => [...equipmentModelKeys.all(orgId), 'detail', modelId],
  parts: (orgId, modelId) => [...equipmentModelKeys.all(orgId), 'parts', modelId],
  images: (orgId, modelId) => [...equipmentModelKeys.all(orgId), 'images', modelId],
  forBrand: (orgId, brandKey) => [...equipmentModelKeys.all(orgId), 'for-brand', brandKey || ''],
  brandRefs: (orgId) => [...equipmentModelKeys.all(orgId), 'brand-refs'],
  articles: (orgId, brandKey, modelKey) => [...equipmentModelKeys.all(orgId), 'articles', brandKey || '', modelKey || ''],
  toReview: (orgId) => [...equipmentModelKeys.all(orgId), 'to-review'],
  files: (orgId, modelId) => [...equipmentModelKeys.all(orgId), 'files', modelId],
};

export const catalogItemKeys = {
  all: (orgId) => ['catalog-items', orgId],
  lists: (orgId) => [...catalogItemKeys.all(orgId), 'list'],
  list: (orgId, filtres) => [...catalogItemKeys.lists(orgId), filtres || {}],
  detail: (orgId, id) => [...catalogItemKeys.all(orgId), 'detail', id],
  offers: (orgId, idsKey) => [...catalogItemKeys.all(orgId), 'offers', idsKey],
  resume: (orgId, idsKey) => [...catalogItemKeys.all(orgId), 'resume', idsKey],
  specs: (orgId, idsKey) => [...catalogItemKeys.all(orgId), 'specs', idsKey],
  documents: (orgId, itemId, idsKey) => [...catalogItemKeys.all(orgId), 'documents', itemId, idsKey || ''],
  proposals: (orgId, statut) => [...catalogItemKeys.all(orgId), 'proposals', statut ?? 'tous'],
  stats: (orgId) => [...catalogItemKeys.all(orgId), 'stats'],
  brands: (orgId) => [...catalogItemKeys.all(orgId), 'brands'],
  gammes: (orgId, categoriesKey) => [...catalogItemKeys.all(orgId), 'gammes', categoriesKey || ''],
  diametres: (orgId, categoriesKey, brand, gamme) => [...catalogItemKeys.all(orgId), 'diametres', categoriesKey || '', brand || '', gamme || ''],
  // Rapprochement d'une offre fournisseur importée (lignes du fournisseur + articles candidats), par jeu de références
  offre: (orgId, supplierId, refsKey) => [...catalogItemKeys.all(orgId), 'offre', supplierId || '', refsKey],
};

// --- GeoGrid ---
export const geogridKeys = {
  all: (orgId) => ['geogrid', orgId],
  lists: (orgId) => [...geogridKeys.all(orgId), 'list'],
  list: (orgId) => [...geogridKeys.lists(orgId)],
  detail: (orgId, scanId) => [...geogridKeys.all(orgId), 'detail', scanId],
  results: (orgId, scanId) => [...geogridKeys.all(orgId), 'results', scanId],
  quota: (orgId) => [...geogridKeys.all(orgId), 'quota'],
  keywordLists: (orgId) => [...geogridKeys.all(orgId), 'keyword-lists'],
  benchmarks: (orgId) => [...geogridKeys.all(orgId), 'benchmarks'],
  benchmarkScans: (orgId, benchmarkId) => [...geogridKeys.all(orgId), 'benchmark-scans', benchmarkId],
};

// --- GSC (Google Search Console) ---
export const gscKeys = {
  all: (orgId) => ['gsc', orgId],
  status: (orgId) => [...gscKeys.all(orgId), 'status'],
  metrics: (orgId, range, queries) => [...gscKeys.all(orgId), 'metrics', range, queries],
};

// --- Google Calendar ---
export const googleCalendarKeys = {
  all: (orgId) => ['google-calendar', orgId],
  status: (orgId) => [...googleCalendarKeys.all(orgId), 'status'],
};

// --- Pennylane ---
export const pennylaneKeys = {
  all: (orgId) => ['pennylane', orgId],
  sync: (orgId, entityType, localId) => [...pennylaneKeys.all(orgId), 'sync', entityType, localId],
  syncByClient: (orgId, clientId) => [...pennylaneKeys.all(orgId), 'sync', 'client', clientId],
  ledgerAccounts: (orgId) => [...pennylaneKeys.all(orgId), 'ledger-accounts'],
  invoicesByClient: (orgId, clientId) => [...pennylaneKeys.all(orgId), 'invoices', clientId],
  quotesByClient: (orgId, clientId) => [...pennylaneKeys.all(orgId), 'quotes', clientId],
  quoteLines: (orgId, pennylaneQuoteId) => [...pennylaneKeys.all(orgId), 'quote-lines', pennylaneQuoteId],
  linkedQuotes: (orgId) => [...pennylaneKeys.all(orgId), 'linked-quotes'],
  linkedQuotesByLead: (orgId, leadId) => [...pennylaneKeys.linkedQuotes(orgId), leadId],
  linkedQuotesByChantier: (orgId, chantierId) => [...pennylaneKeys.linkedQuotes(orgId), 'chantier', chantierId],
  // PR 4 bridge : candidats fuzzy + devis PL non rattachés (exploration + compteur)
  candidatesByLead: (orgId, leadId) => [...pennylaneKeys.all(orgId), 'candidates', leadId],
  unlinkedQuotes: (orgId, sinceDays) => [...pennylaneKeys.all(orgId), 'unlinked-quotes', sinceDays],
  // Explorateur : plus de fenêtre temporelle, la table jumelle porte tout
  // l'historique. Compteur KPI Dashboard ET page /devis partagent CETTE key —
  // deux sources divergeraient sur les filtres.
  quotesExplorer: (orgId) => [...pennylaneKeys.all(orgId), 'quotes-explorer'],
  // Customers Pennylane pontés à un client Arpet (devis de remplacement d'une carte SAV)
  clientCustomers: (orgId, clientId) => [...pennylaneKeys.all(orgId), 'client-customers', clientId],
  quoteDismissals: (orgId) => [...pennylaneKeys.all(orgId), 'quote-dismissals'],
  // Échéances de devis repoussées par l'edge pennylane-quotes-sweep (bilan de l'écran de réglages)
  prolongations: (orgId) => [...pennylaneKeys.all(orgId), 'prolongations'],
  // Fiches customer PL en double (écrites par le cron pennylane-sync-cron, lues par le tableau de bord admin)
  customerDuplicates: (orgId) => [...pennylaneKeys.all(orgId), 'customer-duplicates'],
  // Leads dont les devis actifs couvrent ≥ 2 customers PL (vue live, tableau de bord admin)
  leadMultiCustomers: (orgId) => [...pennylaneKeys.all(orgId), 'lead-multi-customers'],
  // Bug #5 ROGERO : recherche customer PL (cache D.5 + live)
  customerSearch: (orgId, query) => [...pennylaneKeys.all(orgId), 'customer-search', query],
};

// Factures émises par Arpet (hub de facturation, phase 1)
export const invoiceKeys = {
  all: (orgId) => ['invoices', orgId],
  detail: (orgId, invoiceId) => [...invoiceKeys.all(orgId), 'detail', invoiceId],
};

// --- Module Maintenance (tâches récurrentes, borne d'atelier) ---
export const maintenanceKeys = {
  all: (orgId) => ['maintenance', orgId],
  referentiel: (orgId) => [...maintenanceKeys.all(orgId), 'referentiel'],
  derniersLogs: (orgId) => [...maintenanceKeys.all(orgId), 'derniers-logs'],
  logs: (orgId, filtres) => [...maintenanceKeys.all(orgId), 'logs', filtres],
  clientsCount: (orgId) => [...maintenanceKeys.all(orgId), 'clients-count'],
};

// --- Meta Ads ---
export const metaAdsKeys = {
  all: (orgId) => ['meta-ads', orgId],
  stats: (orgId, range, level) => [...metaAdsKeys.all(orgId), 'stats', range, level],
  attribution: (orgId, range, commercialId) => [...metaAdsKeys.all(orgId), 'attribution', range, commercialId || 'all'],
  accounts: (orgId) => [...metaAdsKeys.all(orgId), 'accounts'],
  commercials: (orgId) => [...metaAdsKeys.all(orgId), 'commercials'],
};

// --- Devis (Quotes) ---
export const devisKeys = {
  all: (orgId) => ['devis', orgId],
  lists: (orgId) => [...devisKeys.all(orgId), 'list'],
  list: (orgId, filters) => [...devisKeys.lists(orgId), filters],
  detail: (orgId, id) => [...devisKeys.all(orgId), 'detail', id],
  lines: (orgId, quoteId) => [...devisKeys.all(orgId), 'lines', quoteId],
  byLead: (orgId, leadId) => [...devisKeys.all(orgId), 'byLead', leadId],
  byClient: (orgId, clientId) => [...devisKeys.all(orgId), 'byClient', clientId],
  byIntervention: (orgId, interventionId) => [...devisKeys.all(orgId), 'byIntervention', interventionId],
  // envoi au client et accord en ligne (majordhome_quote_accords) ; `accordDetail` porte signature et photo
  accord: (orgId, quoteId) => [...devisKeys.all(orgId), 'accord', quoteId],
  accordDetail: (orgId, quoteId) => [...devisKeys.all(orgId), 'accord-detail', quoteId],
};

// --- Mensualisation du contrat d'entretien (vues majordhome_contract_mensualisations / _echeances) ---
// `orgId` = org CORE, comme `org_id` dans ces vues.
export const mensualisationKeys = {
  all: (orgId) => ['mensualisation', orgId],
  contrat: (orgId, contractId, annee) => [...mensualisationKeys.all(orgId), 'contrat', contractId, annee],
  adhesionsEssai: (orgId) => [...mensualisationKeys.all(orgId), 'adhesions-essai'],
};

// --- Fumisterie (assistant devis fumisterie) ---
export const fumisterieKeys = {
  all: (orgId) => ['fumisterie', orgId],
  configurations: (orgId) => [...fumisterieKeys.all(orgId), 'configurations'],
  bundle: (orgId, configurationId) => [...fumisterieKeys.all(orgId), 'bundle', configurationId],
  articles: (orgId, supplierId, gammes, diametre) => [...fumisterieKeys.all(orgId), 'articles', supplierId, [...(gammes || [])].sort().join('|'), diametre],
  metreByQuote: (orgId, quoteId) => [...fumisterieKeys.all(orgId), 'metre', quoteId],
  fabricants: (orgId) => [...fumisterieKeys.all(orgId), 'fabricants'],
  mapping: (orgId, supplierId, codes) => [...fumisterieKeys.all(orgId), 'mapping', supplierId, [...(codes || [])].sort().join('|')],
  equivalences: (orgId, configurationCode) => [...fumisterieKeys.all(orgId), 'equivalences', configurationCode],
};

// Settings de l'organisation — convention P0.11 (orgId scoped)
export const orgSettingsKeys = {
  all: (orgId) => ['orgSettings', orgId],
  byOrg: (orgId) => [...orgSettingsKeys.all(orgId)],
};

// --- Démarrage d'une entreprise (faits de public.org_demarrage_etat) ---
export const demarrageKeys = {
  all: (orgId) => ['demarrage', orgId],
  etat: (orgId) => [...demarrageKeys.all(orgId), 'etat'],
};

// --- Abonnement de l'entreprise à Arpet ---
export const abonnementKeys = {
  all: (orgId) => ['abonnement', orgId],
  etat: (orgId) => [...abonnementKeys.all(orgId), 'etat'],
  prix: (orgId) => [...abonnementKeys.all(orgId), 'prix'],
};

// Conditions de vente d'Arpet : les mêmes pour tous, lues avant d'avoir une organisation.
export const conditionsKeys = {
  enVigueur: () => ['conditions-arpet'],
};

// --- Appels sortants (campagnes) ---
export const callAttemptKeys = {
  all: (orgId) => ['call-attempts', orgId],
  stats: (orgId) => [...callAttemptKeys.all(orgId), 'stats'],
};

// --- PV / Solaire (simulations photovoltaïques) ---
export const pvKeys = {
  all: (orgId) => ['pv', orgId],
  simulations: (orgId) => [...pvKeys.all(orgId), 'simulations'],
  list: (orgId, filters) => [...pvKeys.simulations(orgId), filters],
  detail: (orgId, id) => [...pvKeys.simulations(orgId), 'detail', id],
};

// --- Dossiers PV (chaînage administratif) ---
export const pvDossierKeys = {
  all: (orgId) => ['pvDossier', orgId],
  bySimulation: (orgId, simulationId) => [...pvDossierKeys.all(orgId), 'bySimulation', simulationId],
  bySimulations: (orgId, simulationIds) => [...pvDossierKeys.all(orgId), 'bySimulations', simulationIds],
  detail: (orgId, id) => [...pvDossierKeys.all(orgId), 'detail', id],
};

// --- Thermique (études de déperditions) ---
export const thermalKeys = {
  all: (orgId) => ['thermal', orgId],
  studies: (orgId) => [...thermalKeys.all(orgId), 'studies'],
  list: (orgId, filters) => [...thermalKeys.studies(orgId), filters],
  detail: (orgId, id) => [...thermalKeys.studies(orgId), 'detail', id],
};

// --- Investigation bâtiment (donnée publique DPE, lecture seule) ---
// La donnée interrogée est nationale et publique, donc identique d'une org à
// l'autre : `orgId` n'est ici que la convention P0.11 (isolation du cache au
// switch d'org), pas un filtre métier.
export const investigationKeys = {
  all: (orgId) => ['investigation', orgId],
  // `scope` fait partie de la clé ('exact' ou 'nearby:<rayon>') : la recherche
  // élargie est un AUTRE résultat (les DPE des voisins), pas un rafraîchissement
  // du précédent — et changer de rayon change encore le jeu de résultats.
  byAddress: (orgId, addressKey, scope = 'exact') => [
    ...investigationKeys.all(orgId), 'address', addressKey, scope,
  ],
};

// --- Tournées d'entretien (optimisation de remplissage) ---
// ⚠️ La valeur passée en 1ᵉʳ paramètre (`orgId`, convention P0.11) est en
// pratique le `coreOrgId` — cf. src/shared/services/tournees.service.js
// (asymétrie core/majordhome). La clé ne fait que scoper le cache par org,
// peu importe l'espace réel de la donnée.
export const tourneeKeys = {
  all: (orgId) => ['tournees', orgId],
  contratsDus: (orgId) => [...tourneeKeys.all(orgId), 'contratsDus'],
  journees: (orgId, joursApres) => [...tourneeKeys.all(orgId), 'journees', joursApres],
  // La proposition dépend de la journée ET de son contenu : la clé inclut la
  // charge, sinon poser un RDV n'invaliderait pas le classement des candidats
  // (amendement task-12 point 3).
  //
  // ⚠️ `chargeMinutes` NE SUFFIT PAS : elle ne bouge pas quand un RDV change
  // d'HEURE à durée constante — décalage manuel dans le panneau, ou RDV
  // déplacé depuis le Planning. Le classement, lui, dépend entièrement des
  // créneaux occupés (détour, faisabilité, heure de passage proposée). Sans
  // `empreinteCreneaux`, React Query resservait le classement calculé sur le
  // planning d'AVANT le déplacement — un cache périmé qui a l'air d'un
  // résultat frais. D'où l'empreinte `id@heure` de tous les RDV du jour.
  propositions: (orgId, date, technicienId, chargeMinutes, empreinteCreneaux) => [
    ...tourneeKeys.all(orgId), 'propositions', date, technicienId, chargeMinutes,
    empreinteCreneaux,
  ],
  // Créneaux optimisés pour UN contrat (edge slots-propose). Sous tourneeKeys.all :
  // poser un RDV invalide tout (le classement dépend du planning).
  creneauxContrat: (orgId, contractId, constraints) => [
    ...tourneeKeys.all(orgId), 'creneauxContrat', contractId, JSON.stringify(constraints || {}),
  ],
  // Étiquettes de secteur + trace de figeage (majordhome_journees_secteur) sur une plage.
  journeesSecteur: (orgId, from, to) => [...tourneeKeys.all(orgId), 'journeesSecteur', from, to],
  // Journal des crons de planification (majordhome_planification_runs), par job.
  runs: (orgId, job) => [...tourneeKeys.all(orgId), 'runs', job],
  // Invitations auto-RDV d'un mois (majordhome_auto_rdv_invitations), `mois` = YYYY-MM-01.
  invitations: (orgId, mois) => [...tourneeKeys.all(orgId), 'invitations', mois],
};

// --- Webshop : tournées de livraison palettes (onglet Webshop → Tournées) ---
export const webshopTourKeys = {
  all: (orgId) => ['webshopTours', orgId],
  sectors: (orgId) => [...webshopTourKeys.all(orgId), 'sectors'],
  slots: (orgId, from, to) => [...webshopTourKeys.all(orgId), 'slots', from, to],
  slotOrders: (orgId, slotId) => [...webshopTourKeys.all(orgId), 'slotOrders', slotId],
  unplanned: (orgId) => [...webshopTourKeys.all(orgId), 'unplanned'],
  sendResult: (orgId, slotId) => [...webshopTourKeys.all(orgId), 'sendResult', slotId],
};

// --- Webshop : catalogue boutique + commandes (onglets Webshop → Produits / Commandes) ---
export const webshopKeys = {
  all: (orgId) => ['webshop', orgId],
  products: (orgId) => [...webshopKeys.all(orgId), 'products'],
  categories: (orgId) => [...webshopKeys.all(orgId), 'categories'],
  orders: (orgId) => [...webshopKeys.all(orgId), 'orders'],
  // Journal des envois (vue majordhome_webshop_order_actions) ; sans orderIds = préfixe d'invalidation.
  actions: (orgId, orderIds) => [...webshopKeys.all(orgId), 'actions', ...(orderIds ? [orderIds] : [])],
};

// --- Webshop : paramétrage des listes de livraison (Settings → Webshop) ---
export const webshopSettingsKeys = {
  all: (orgId) => ['webshopSettings', orgId],
  sectors: (orgId) => [...webshopSettingsKeys.all(orgId), 'sectors'],
  sectorPostcodes: (orgId, sectorId) => [...webshopSettingsKeys.all(orgId), 'sectorPostcodes', sectorId],
  shippingRates: (orgId) => [...webshopSettingsKeys.all(orgId), 'shippingRates'],
  pickupPoints: (orgId) => [...webshopSettingsKeys.all(orgId), 'pickupPoints'],
};

// --- Assistant « Trouver une pièce » : pièces des catalogues, puis recherches web par appareil (module `assistant`) ---
/** Pièces des catalogues de marchands (vue majordhome_pieces_catalogue), lues par marque de l'appareil. */
export const piecesCatalogueKeys = {
  all: (orgId) => ['pieces-catalogue', orgId],
  parMarque: (orgId, marque, motModele) => [...piecesCatalogueKeys.all(orgId), 'marque', marque || '', motModele || ''],
};

export const assistantPiecesKeys = {
  all: (orgId) => ['assistant-pieces', orgId],
  parEquipement: (orgId, equipmentId) => [...assistantPiecesKeys.all(orgId), 'equipement', equipmentId],
  detail: (orgId, id) => [...assistantPiecesKeys.all(orgId), 'detail', id],
};

// --- IA : « Demander à la notice » et consommation de crédits ---
export const iaKeys = {
  all: (orgId) => ['ia', orgId],
  etat: (orgId, equipmentId) => [...iaKeys.all(orgId), 'etat', equipmentId],
  historique: (orgId, equipmentId) => [...iaKeys.all(orgId), 'historique', equipmentId],
  consommation: (orgId, mois) => [...iaKeys.all(orgId), 'consommation', mois],
  solde: (orgId) => [...iaKeys.all(orgId), 'solde'],
};

/** Assistant IA, bêta « explorer la base » : questions gardées et signalements de l'organisation. */
export const assistantKeys = {
  all: (orgId) => ['assistant', orgId],
  historique: (orgId) => [...assistantKeys.all(orgId), 'historique'],
  signalements: (orgId) => [...assistantKeys.all(orgId), 'signalements'],
};

export const savPieceKeys = {
  all: (orgId) => ['sav-pieces', orgId],
  byCard: (orgId, interventionId) => [...savPieceKeys.all(orgId), 'card', interventionId],
};

// --- Imports de clients (fichier d'un autre logiciel) ---
export const clientImportKeys = {
  all: (orgId) => ['client-imports', orgId],
  list: (orgId) => [...clientImportKeys.all(orgId), 'list'],
  existants: (orgId) => [...clientImportKeys.all(orgId), 'existants'],
  apercuRetrait: (orgId, importId) => [...clientImportKeys.all(orgId), 'retrait', importId],
};

// --- Imports d'articles (fichier d'un autre logiciel) ---
export const catalogImportKeys = {
  all: (orgId) => ['catalog-imports', orgId],
  list: (orgId) => [...catalogImportKeys.all(orgId), 'list'],
  // supplierIds : triés par l'appelant, la clé ne dépend pas de l'ordre de choix
  existant: (orgId, supplierIds) => [...catalogImportKeys.all(orgId), 'existant', ...(supplierIds || [])],
  fournisseurs: (orgId) => [...catalogImportKeys.all(orgId), 'fournisseurs'],
  apercuRetrait: (orgId, importId) => [...catalogImportKeys.all(orgId), 'retrait', importId],
};
