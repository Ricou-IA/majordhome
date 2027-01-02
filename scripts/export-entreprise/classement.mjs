// scripts/export-entreprise/classement.mjs
// ============================================================================
// Ce qu'une entreprise récupère quand elle demande ses données (conditions de vente, article 12 et annexe 2).
// CHAQUE table de `core` et `majordhome` est ici : exportée, ou exclue avec son motif. Une table nouvelle et non
// classée arrête l'export (`controlerClassement`) : une donnée oubliée ne passe jamais en silence.
// ============================================================================

export const DOSSIERS = {
  clients: '01-clients',
  appareils: '02-appareils',
  commercial: '03-suivi-commercial',
  devis: '04-devis',
  planning: '05-planning',
  chantiers: '06-chantiers-et-interventions',
  articles: '07-articles-et-fournisseurs',
  equipe: '08-equipe-et-reglages',
  journal: '09-journal',
  modules: '10-modules-en-option',
};

// Portée d'une table : par défaut, sa colonne `org_id` ou `core_org_id`. Sinon :
//   par: [[colonne, table parente], …]   la ligne suit l'une de ces lignes de l'entreprise
//   communes: true                       plus les lignes sans entreprise (libellés communs dont ses fiches se servent)
//   toutes: true                         liste commune de libellés, sans aucune donnée d'entreprise
const m = (t) => `majordhome.${t}`;
const T = (dossier, fichier, contenu, portee = {}) => ({ dossier, fichier, contenu, ...portee });

export const TABLES = {
  [m('clients')]: T('clients', 'clients', 'Fiches des clients'),
  'core.projects': T('clients', 'dossiers', 'Dossier de chaque client : relie une fiche à ses appareils et interventions'),
  [m('client_activities')]: T('clients', 'historique-clients', 'Notes et historique des clients'),
  [m('client_dpe')]: T('clients', 'dpe-clients', 'Diagnostics de performance énergétique'),
  [m('client_imports')]: T('clients', 'imports-clients', 'Imports de fichiers clients'),
  [m('home_details')]: T('clients', 'logements', 'Détails des logements', { par: [['project_id', 'core.projects']] }),
  [m('parrainage_leads')]: T('clients', 'parrainages', 'Personnes parrainées'),

  [m('equipments')]: T('appareils', 'appareils', 'Appareils installés chez les clients', { par: [['project_id', 'core.projects']] }),
  [m('equipment_models')]: T('appareils', 'modeles', 'Modèles d’appareils'),
  [m('equipment_model_parts')]: T('appareils', 'pieces-par-modele', 'Pièces de chaque modèle'),
  [m('equipment_documents')]: T('appareils', 'documents-appareils', 'Documents rattachés aux appareils et modèles'),
  [m('equipment_categories')]: T('appareils', 'categories-appareils', 'Catégories d’appareils'),
  [m('equipment_brand_refs')]: T('appareils', 'marques', 'Marques et références'),

  [m('leads')]: T('commercial', 'demandes', 'Demandes et leur suivi'),
  [m('lead_activities')]: T('commercial', 'activites-demandes', 'Activités des demandes'),
  [m('lead_interactions')]: T('commercial', 'echanges-demandes', 'Appels et échanges des demandes'),
  [m('sources')]: T('commercial', 'origines', 'Origines des demandes', { communes: true }),
  [m('statuses')]: T('commercial', 'etapes', 'Étapes du suivi commercial', { toutes: true }),
  [m('commercials')]: T('commercial', 'commerciaux', 'Commerciaux'),
  [m('technical_visits')]: T('commercial', 'visites-techniques', 'Visites techniques'),
  [m('technical_visit_photos')]: T('commercial', 'photos-visites', 'Photos des visites techniques'),
  [m('service_requests')]: T('commercial', 'demandes-service', 'Demandes de service', { par: [['project_id', 'core.projects']] }),
  [m('aide_requests')]: T('commercial', 'demandes-aides', 'Demandes d’aides'),

  [m('quotes')]: T('devis', 'devis', 'Devis'),
  [m('quote_lines')]: T('devis', 'lignes-devis', 'Lignes des devis', { par: [['quote_id', m('quotes')]] }),
  [m('quote_accords')]: T('devis', 'accords-devis', 'Envois et accords des devis'),
  [m('quote_aides_saisies')]: T('devis', 'aides-devis', 'Aides saisies dans les devis'),
  [m('quote_templates')]: T('devis', 'modeles-devis', 'Modèles de devis'),
  [m('lead_quote_revisions')]: T('devis', 'revisions-devis', 'Versions successives des devis'),
  [m('lead_pennylane_quotes')]: T('devis', 'devis-pennylane-demandes', 'Devis Pennylane rattachés aux demandes'),
  [m('pennylane_quotes')]: T('devis', 'devis-pennylane', 'Devis lus dans Pennylane'),
  [m('pennylane_quote_lines')]: T('devis', 'lignes-devis-pennylane', 'Lignes des devis lus dans Pennylane'),
  [m('pennylane_devis_prolongations')]: T('devis', 'prolongations-pennylane', 'Échéances de devis Pennylane repoussées, avec l’ancienne date'),
  [m('invoices')]: T('devis', 'factures', 'Factures'),
  [m('invoice_lines')]: T('devis', 'lignes-factures', 'Lignes des factures'),

  [m('appointments')]: T('planning', 'rendez-vous', 'Rendez-vous'),
  [m('appointment_technicians')]: T('planning', 'participants', 'Participants des rendez-vous', { par: [['appointment_id', m('appointments')]] }),
  [m('appointment_imprevus')]: T('planning', 'imprevus', 'Imprévus des rendez-vous'),
  [m('team_member_day_endpoints')]: T('planning', 'departs-retours', 'Lieux de départ et de retour par jour'),

  [m('chantiers')]: T('chantiers', 'chantiers', 'Chantiers'),
  [m('chantier_pv')]: T('chantiers', 'pv-reception', 'Procès-verbaux de réception, réserves et signatures'),
  [m('chantier_line_receptions')]: T('chantiers', 'receptions-materiel', 'Matériel reçu par ligne de devis'),
  [m('interventions')]: T('chantiers', 'interventions', 'Interventions', { par: [['project_id', 'core.projects']] }),
  [m('intervention_technicians')]: T('chantiers', 'techniciens-interventions', 'Techniciens des interventions', { par: [['intervention_id', m('interventions')]] }),
  'core.intervenants': T('chantiers', 'intervenants', 'Intervenants extérieurs'),
  'core.projet_intervenants': T('chantiers', 'intervenants-par-dossier', 'Intervenants de chaque dossier', { par: [['project_id', 'core.projects']] }),
  [m('chantier_gaillac_planning')]: T('chantiers', 'chantier-gaillac-planning', 'Chantier Gaillac : planning'),
  [m('chantier_gaillac_taches')]: T('chantiers', 'chantier-gaillac-taches', 'Chantier Gaillac : tâches'),

  [m('catalog_items')]: T('articles', 'articles', 'Articles et prix de vente'),
  [m('suppliers')]: T('articles', 'fournisseurs', 'Fournisseurs'),
  [m('supplier_products')]: T('articles', 'references-fournisseurs', 'Références et prix d’achat des fournisseurs'),
  [m('catalog_imports')]: T('articles', 'imports-articles', 'Imports de fichiers d’articles'),
  [m('product_documents')]: T('articles', 'documents-articles', 'Documents rattachés aux articles'),

  'core.organizations': T('equipe', 'entreprise', 'Informations et réglages de l’entreprise'),
  [m('organizations')]: T('equipe', 'entreprise-lien', 'Second identifiant de l’entreprise, utilisé par le planning et l’équipe'),
  'core.profiles': T('equipe', 'comptes', 'Comptes des utilisateurs'),
  'core.organization_members': T('equipe', 'membres', 'Membres et leur accès'),
  [m('team_members')]: T('equipe', 'equipe', 'Équipe'),
  [m('team_member_skills')]: T('equipe', 'competences', 'Compétences des techniciens', { par: [['team_member_id', m('team_members')]] }),
  [m('org_roles')]: T('equipe', 'profils', 'Profils de droits de l’entreprise'),
  [m('member_org_roles')]: T('equipe', 'profils-membres', 'Profil de chaque membre'),
  [m('role_permissions')]: T('equipe', 'droits', 'Droits réglés par l’entreprise'),
  [m('droits_historique')]: T('equipe', 'droits-historique', 'Changements de droits : qui, quand, avant, après'),

  [m('audit_log')]: T('journal', 'modifications', 'Modifications des fiches'),
  [m('hard_delete_archive')]: T('journal', 'suppressions', 'Fiches supprimées'),
  [m('dedup_merge_history')]: T('journal', 'fusions-clients', 'Fiches clients fusionnées'),

  [m('contracts')]: T('modules', 'contrats', 'Entretiens : contrats'),
  [m('contract_equipments')]: T('modules', 'contrats-appareils', 'Entretiens : appareils des contrats', { par: [['contract_id', m('contracts')]] }),
  [m('contract_pricing_items')]: T('modules', 'contrats-lignes', 'Entretiens : lignes de prix des contrats', { par: [['contract_id', m('contracts')]] }),
  [m('contract_mensualisations')]: T('modules', 'mensualisations', 'Entretiens : paiements mensuels'),
  [m('mensualisation_echeances')]: T('modules', 'mensualisations-echeances', 'Entretiens : échéances des paiements mensuels'),
  [m('maintenance_visits')]: T('modules', 'visites-entretien', 'Entretiens : visites'),
  [m('certificats')]: T('modules', 'certificats', 'Entretiens : certificats'),
  [m('auto_rdv_invitations')]: T('modules', 'invitations-rdv', 'Entretiens : invitations à prendre rendez-vous'),
  [m('journees_secteur')]: T('modules', 'journees-secteur', 'Entretiens : journées par secteur'),
  [m('sav_part_selections')]: T('modules', 'pieces-sav', 'SAV : pièces retenues'),
  [m('pricing_equipment_types')]: T('modules', 'tarifs-types-appareil', 'Tarification : types d’appareil'),
  [m('pricing_zones')]: T('modules', 'tarifs-zones', 'Tarification : zones'),
  [m('pricing_rates')]: T('modules', 'tarifs-prix', 'Tarification : prix'),
  [m('pricing_extras')]: T('modules', 'tarifs-options', 'Tarification : options'),
  [m('pricing_discounts')]: T('modules', 'tarifs-remises', 'Tarification : remises'),
  [m('mail_campaigns')]: T('modules', 'emails-modeles', 'Communication : e-mails et campagnes'),
  [m('mail_segments')]: T('modules', 'emails-segments', 'Communication : segments'),
  [m('mailing_logs')]: T('modules', 'emails-envoyes', 'Communication : e-mails envoyés'),
  [m('sms_logs')]: T('modules', 'sms-envoyes', 'Communication : SMS envoyés'),
  [m('campaign_inscriptions')]: T('modules', 'inscriptions-campagnes', 'Communication : inscriptions aux campagnes'),
  [m('google_reviews')]: T('modules', 'avis-google', 'Communication : avis Google'),
  [m('fum_metres')]: T('modules', 'metres-fumisterie', 'Fumisterie : métrés'),
  [m('pv_simulations')]: T('modules', 'solaire-simulations', 'Solaire : simulations'),
  [m('pv_dossiers')]: T('modules', 'solaire-dossiers', 'Solaire : dossiers'),
  [m('thermal_studies')]: T('modules', 'thermique-etudes', 'Thermique : études'),
  [m('webshop_products')]: T('modules', 'boutique-produits', 'Boutique : produits'),
  [m('webshop_categories')]: T('modules', 'boutique-categories', 'Boutique : catégories'),
  [m('webshop_orders')]: T('modules', 'boutique-commandes', 'Boutique : commandes'),
  [m('webshop_order_items')]: T('modules', 'boutique-lignes', 'Boutique : lignes des commandes'),
  [m('webshop_order_actions')]: T('modules', 'boutique-messages', 'Boutique : messages liés aux commandes'),
  [m('webshop_delivery_slots')]: T('modules', 'boutique-livraisons', 'Boutique : créneaux de livraison'),
  [m('webshop_pickup_points')]: T('modules', 'boutique-points-retrait', 'Boutique : points de retrait'),
  [m('webshop_sectors')]: T('modules', 'boutique-secteurs', 'Boutique : secteurs'),
  [m('webshop_sector_postcodes')]: T('modules', 'boutique-codes-postaux', 'Boutique : codes postaux des secteurs'),
  [m('webshop_shipping_rates')]: T('modules', 'boutique-frais-port', 'Boutique : frais de port'),
  [m('pellets_orders')]: T('modules', 'commandes-pellets', 'Boutique : commandes de granulés', { par: [['client_id', m('clients')], ['lead_id', m('leads')]] }),
  [m('prospects')]: T('modules', 'prospects', 'Prospection et cédants : entreprises suivies'),
  [m('prospect_interactions')]: T('modules', 'prospects-echanges', 'Prospection et cédants : échanges', { par: [['prospect_id', m('prospects')]] }),
  [m('geogrid_keyword_lists')]: T('modules', 'geogrid-mots-cles', 'GeoGrid : listes de mots-clés'),
  [m('geogrid_benchmarks')]: T('modules', 'geogrid-comparatifs', 'GeoGrid : comparatifs'),
  [m('geogrid_scans')]: T('modules', 'geogrid-releves', 'GeoGrid : relevés'),
  [m('geogrid_results')]: T('modules', 'geogrid-resultats', 'GeoGrid : résultats', { par: [['scan_id', m('geogrid_scans')]] }),
  [m('gsc_keyword_metrics')]: T('modules', 'search-console', 'Search Console : mots-clés'),
  [m('meta_ads_daily_stats')]: T('modules', 'meta-ads', 'Meta Ads : résultats par jour'),
  [m('maint_units')]: T('modules', 'taches-unites', 'Tâches récurrentes : unités'),
  [m('maint_tasks')]: T('modules', 'taches', 'Tâches récurrentes : tâches'),
  [m('maint_task_logs')]: T('modules', 'taches-realisees', 'Tâches récurrentes : réalisations'),
  [m('maint_operators')]: T('modules', 'taches-operateurs', 'Tâches récurrentes : opérateurs'),
  [m('call_sessions')]: T('modules', 'appels-campagnes', 'Appels : campagnes'),
  [m('call_attempts')]: T('modules', 'appels', 'Appels : tentatives'),
  [m('voice_memos')]: T('modules', 'memos-vocaux', 'Mémos vocaux'),
  [m('assistant_questions')]: T('modules', 'ia-questions-assistant', 'IA : questions à l’Assistant'),
  [m('notice_questions')]: T('modules', 'ia-questions-notices', 'IA : questions aux notices'),
  [m('documents_questions')]: T('modules', 'ia-questions-documentation', 'IA : questions à la documentation'),
  [m('conversations')]: T('modules', 'conversations', 'Conversations', { par: [['project_id', 'core.projects']] }),
  [m('messages')]: T('modules', 'conversations-messages', 'Messages des conversations', { par: [['conversation_id', m('conversations')]] }),
};

const exclure = (motif, noms, schema = 'majordhome') => noms.trim().split(/\s+/).map((t) => [`${schema}.${t}`, motif]);

export const MOTIFS = {
  technique: 'Trace de fonctionnement, sans saisie de l’entreprise',
  commun: 'Référentiel ou bibliothèque commune mise à disposition par Confer',
  regles: 'Règles de calcul du logiciel',
  acces: 'Clé, jeton ou droit d’accès',
  contrat: 'Gestion de l’abonnement par Confer',
};

export const EXCLUES = Object.fromEntries([
  ...exclure('technique', `agent_accueils agent_propositions agent_verifications aspirations assistant_quotas assistant_recherches
    assistant_signalements catalog_item_proposals catalogue_propositions client_creation_audit dedup_candidates equipment_enrich_quotas
    google_calendar_sync ia_usages invoice_sequences mailing_events mailing_redaction_quotas maint_digest_runs
    pennylane_customer_delta_state pennylane_customer_duplicates pennylane_customer_lookup pennylane_quote_dismissals pennylane_sync
    planification_runs stripe_events travel_cache user_profiles voice_quotas`),
  ...exclure('technique', 'role_changes_log', 'core'),
  ...exclure('commun', `bibliotheque_journal document_textes equipment_brands rag_copies_a_purger rag_document_cibles rag_documents
    rag_ingestion_runs rag_mentions_source rag_passage_cibles rag_passage_concepts rag_passage_enrichis rag_passage_questions
    rag_passage_references rag_passages rag_question_vecteurs rag_sources rag_vecteurs ref_alarmes ref_alias ref_composants ref_concepts
    ref_electroniques ref_guides_carte ref_marques ref_metier_heritages ref_modele_composants ref_modele_electroniques ref_modeles
    ref_propositions reference_journal site_recettes`),
  ...exclure('regles', `app_role_permissions fum_appareils_valides fum_article_attrs fum_composant_mapping fum_config_composants
    fum_config_regles fum_configurations fum_gabarits fum_gamme_equivalences fum_guide_choix fum_regles`),
  ...exclure('acces', 'chantier_gaillac_partage dpe_report_accesses google_calendar_tokens project_access'),
  ...exclure('acces', 'invitation_uses org_invitations project_members', 'core'),
  ...exclure('contrat', `abonnement_envois abonnement_evenements abonnement_reglages abonnements conditions_acceptations conditions_versions
    org_modules_journal`),
]);
