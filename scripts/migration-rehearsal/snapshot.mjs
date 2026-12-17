// scripts/migration-rehearsal/snapshot.mjs
// ============================================================================
// Photographie (LECTURE SEULE) du sous-ensemble de la base de prod nécessaire
// pour répéter une migration sur un cluster PostgreSQL local jetable.
//
//   node scripts/migration-rehearsal/snapshot.mjs --env C:/Dev/Frontend-Majordhome/.env.local
//
// Lit DST_URL / DST_KEY (clé service_role) dans le fichier --env, interroge
// `public.exec_sql` (SELECT uniquement — la fonction refuse tout le reste) et
// écrit dans scripts/migration-rehearsal/scratch/ :
//   - schema-generated.sql : types enum, tables (colonnes réelles, defaults,
//     NOT NULL, PK/UNIQUE/CHECK/FK internes au sous-ensemble), fonctions,
//     triggers, vues, policies — tels qu'en prod ;
//   - data.json : les lignes des tables du sous-ensemble.
// Aucune écriture en prod : la seule RPC appelée est exec_sql avec des SELECT.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRATCH = path.join(HERE, 'scratch');

// Sous-ensemble : ordre = ordre de création (FK) et d'insertion.
// columns: null = toutes ; sinon liste explicite (le DDL est restreint à ces colonnes).
const TABLES = [
  // 20261220_1 (gardes du socle) : slug, description, plan, is_active, app_id — écrits par create/update_organization
  { schema: 'core', table: 'organizations', columns: ['id', 'name', 'settings', 'created_at', 'updated_at', 'slug', 'description', 'plan', 'is_active', 'app_id'] },
  { schema: 'core', table: 'role_changes_log', columns: null, data: false }, // 20261220_1 : journal écrit par update_user_role
  { schema: 'core', table: 'org_invitations', columns: null, data: false }, // 20261220_1 : lue par get_invitations
  { schema: 'core', table: 'profiles', columns: null }, // toutes : public.profiles (vue regénérée) les référence toutes
  { schema: 'core', table: 'organization_members', columns: null },
  { schema: 'core', table: 'projects', columns: ['id', 'org_id', 'name', 'status', 'identity', 'slug', 'created_by'] }, // slug / created_by : 20261121_13 (clients_import_batch crée le projet)
  { schema: 'majordhome', table: 'organizations', columns: null },
  { schema: 'majordhome', table: 'suppliers', columns: null, data: false }, // 20260929_1 : FK fum_composant_mapping
  { schema: 'majordhome', table: 'supplier_products', columns: null, data: false }, // 20260929_1 : FK fum_article_attrs + vue majordhome_fum_articles
  { schema: 'majordhome', table: 'product_documents', columns: null, data: false }, // 20261025_2 : action `document` de l'edge supplier-catalog-sync (fiche technique rangée)
  { schema: 'majordhome', table: 'quotes', columns: null, data: false }, // 20260929_1 : FK fum_metres
  { schema: 'majordhome', table: 'quote_lines', columns: null, data: false }, // 20261026_1 : articles Majord'home (catalog_item_id, vues quote_lines en fin) ; 20261028_1 : hide_prices / show_specs / caracteristiques
  // catalog_matches : droppée en prod par 20261026_2 (2026-10-24) — retirée de la photo le 2026-10-25 ; la chaîne
  // 20261025_2 → 20261027_5 étant jouée en prod, la photo part désormais de l'état « articles »
  { schema: 'majordhome', table: 'catalog_items', columns: null, data: false }, // 20261027_6 : documents d'article (FK product_documents.catalog_item_id)
  { schema: 'majordhome', table: 'catalog_item_proposals', columns: null, data: false }, // 20261028_2 : catalog_item_merge_impl supprime les propositions de l'article absorbé
  { schema: 'majordhome', table: 'equipment_categories', columns: null }, // M1 (20260913_1) en prod : cible des FK pricing_equipment_types / equipments et de la vue client_equipment_kinds
  { schema: 'majordhome', table: 'pricing_zones', columns: null },
  { schema: 'majordhome', table: 'pricing_equipment_types', columns: null },
  { schema: 'majordhome', table: 'pricing_rates', columns: null },
  { schema: 'majordhome', table: 'team_members', columns: null },
  { schema: 'majordhome', table: 'commercials', columns: null }, // 20261005_1 : commercial_set_for_user (liste « Commercial assigné »)
  // auth_user_id : cité par les policies portail client (client_portal_select_own_*) des tables contracts/equipments/interventions
  // 20261204_3 (fusion de fiches) : toutes les colonnes — client_merge_calcul lit la fiche entière (%ROWTYPE)
  { schema: 'majordhome', table: 'clients', columns: null },
  { schema: 'majordhome', table: 'client_dpe', columns: null, data: false }, // 20261121_13 : une fiche importée qui n'a qu'une ligne client_dpe reste retirable (sa ligne client_dpe part en cascade)
  // 20261116_5 : lue par le trigger tr_equipments_check_model_org à CHAQUE écriture d'un équipement (PL/pgSQL
  // planifie toute la condition, même sans modèle) — sans elle, aucun INSERT d'équipement ne se répète
  { schema: 'majordhome', table: 'equipment_models', columns: null, data: false },
  { schema: 'majordhome', table: 'equipments', columns: null },
  { schema: 'majordhome', table: 'equipment_documents', columns: null, data: false }, // 20261201_1 : file du RAG (déclencheurs de mise en file sur les documents d'appareil)
  // contracts / interventions / leads : toutes les colonnes (DDL seul), les vues
  // majordhome_entretien_sav / majordhome_chantiers (20260922_1) en citent des dizaines.
  { schema: 'majordhome', table: 'contracts', columns: null, data: false },
  { schema: 'majordhome', table: 'contract_equipments', columns: null, data: false },
  { schema: 'majordhome', table: 'contract_pricing_items', columns: ['id', 'contract_id', 'equipment_type_id', 'zone_id', 'equipment_id', 'quantity', 'base_price', 'unit_price', 'line_total', 'created_at'], data: false },
  { schema: 'majordhome', table: 'interventions', columns: null, data: false },
  { schema: 'majordhome', table: 'assistant_recherches', columns: null, data: false }, // 20261130_2 : colonne ia_usage_id ajoutée par la migration du socle IA (table en prod depuis 20261113_1)
  { schema: 'majordhome', table: 'certificats', columns: null }, // 20261010_1 : anomalies agrégées par majordhome_entretien_sav, FK interventions.source_certificat_id ; 20261012_1 : toutes les colonnes (vue majordhome_certificats regénérée)
  { schema: 'majordhome', table: 'statuses', columns: null }, // 20261012_3 : lead_search_for_attach (status_label) ; petite table, données incluses
  { schema: 'majordhome', table: 'sources', columns: null }, // 20261012_4 : lead_search (source_name) ; petite table, données incluses
  { schema: 'majordhome', table: 'leads', columns: null, data: false },
  { schema: 'majordhome', table: 'lead_interactions', columns: null, data: false }, // 20261030_1 : lue par la vue majordhome_leads (last_interaction_at)
  { schema: 'majordhome', table: 'audit_log', columns: null, data: false }, // 20261030_2 : écrite par le trigger d'audit des leads
  { schema: 'majordhome', table: 'client_creation_audit', columns: null, data: false }, // 20261021_1 : find_or_create_client trace ses décisions (dont « ambiguous »)
  { schema: 'majordhome', table: 'dedup_candidates', columns: null, data: false }, // 20261021_1 : find_or_create_client y signale un e-mail partagé
  { schema: 'majordhome', table: 'dedup_merge_history', columns: null, data: false }, // 20261204_3 : instantané d'une fusion de fiches (écrit par client_merge)
  { schema: 'majordhome', table: 'lead_pennylane_quotes', columns: null, data: false }, // 20260930_16 : chantier_id + trigger chantier_ensure_for_quote
  { schema: 'majordhome', table: 'appointments', columns: null, data: false }, // toutes les colonnes : auto_rdv_poser en écrit une vingtaine
  { schema: 'majordhome', table: 'appointment_technicians', columns: null, data: false },
  { schema: 'majordhome', table: 'pennylane_quotes', columns: null, data: false }, // 20260930_16 : libellé du chantier ; 20261012_5 : toutes les colonnes (candidats du rattachement automatique)
  { schema: 'majordhome', table: 'pennylane_quote_lines', columns: null, data: false }, // 20261206_1 : lignes des devis Pennylane (miroir en lecture seule)
  { schema: 'majordhome', table: 'pennylane_quote_dismissals', columns: null, data: false }, // 20261012_5 : un devis écarté n'est jamais rattaché automatiquement
  { schema: 'majordhome', table: 'chantiers', columns: null, data: false }, // 20261001_2 : realized_date (entité en prod depuis 20260930_16)
  { schema: 'majordhome', table: 'chantier_pv', columns: null, data: false }, // 20261117_3 : lue par majordhome_chantiers (pv_sent_at, pv_signed_at, pv_avec_reserves)
  { schema: 'majordhome', table: 'chantier_line_receptions', columns: null, data: false }, // 20260930_16 : chantier_id → majordhome.chantiers
  { schema: 'majordhome', table: 'lead_activities', columns: null, data: false }, // 20260930_17 : activités chantier_*
  { schema: 'majordhome', table: 'sms_logs', columns: null, data: false }, // 20261204_3 : client_id déplacé par la fusion de fiches
  { schema: 'majordhome', table: 'invoices', columns: null, data: false }, // lue par la vue majordhome_entretien_sav (20260923_3) ; toutes les colonnes : la vue majordhome_invoices (i.*) est photographiée depuis 20261010_1
  { schema: 'majordhome', table: 'service_requests', columns: null, data: false }, // 20261019_2 : garde du retrait d'une carte entretien sans contrat ; 20261204_3 : project_id déplacé par la fusion de fiches
  { schema: 'majordhome', table: 'maintenance_visits', columns: null, data: false }, // 20260928_1 : garde-fou date de visite (triggers ci-dessous)
  // 20260930_12..15 (droits app-level phases 4-6) : défauts app + surcharges par org AVEC données
  // (la purge se vérifie sur les vraies lignes). `tasks` (policies role_can) a quitté la liste
  // avec la suppression du module Tâches (20261116_4).
  { schema: 'majordhome', table: 'app_role_permissions', columns: null },
  { schema: 'majordhome', table: 'role_permissions', columns: null },
  { schema: 'majordhome', table: 'org_roles', columns: null }, // 20261006_1 : profils maison
  { schema: 'majordhome', table: 'member_org_roles', columns: null },
  { schema: 'majordhome', table: 'journees_secteur', columns: null, data: false }, // 20261004_3 : auto_rdv_poser (journée figée, étiquette déduite)
  { schema: 'majordhome', table: 'pennylane_sync', columns: null }, // 20261011_1 : synchro identité client MDH ⇄ PL (saisies en attente)
  { schema: 'majordhome', table: 'pennylane_customer_lookup', columns: null }, // 20261011_1 : base de diff (identity_baseline_at)
  // 20261013_2 : tournées de livraison palettes (webshop) — petites tables, données incluses
  { schema: 'majordhome', table: 'webshop_sectors', columns: null },
  { schema: 'majordhome', table: 'webshop_sector_postcodes', columns: null }, // 20261017_1 : webshop_resolve_sector (consommé par le site) ; 20261017_2 : données (postcode_taken)
  { schema: 'majordhome', table: 'webshop_shipping_rates', columns: null }, // 20261017_2 : RPC d'édition de la grille colis
  { schema: 'majordhome', table: 'webshop_delivery_slots', columns: null },
  { schema: 'majordhome', table: 'webshop_products', columns: null }, // 20261013_3 : JOIN de la vue ; 20261014_1 : données pour l'assert droits
  { schema: 'majordhome', table: 'webshop_categories', columns: null }, // 20261014_1 : policies lecture membre / écriture admin
  { schema: 'majordhome', table: 'webshop_pickup_points', columns: null, data: false }, // 20261014_1 : JOIN de la vue majordhome_webshop_orders
  { schema: 'majordhome', table: 'webshop_orders', columns: null },
  { schema: 'majordhome', table: 'webshop_order_items', columns: null }, // 20261013_3 : cascade de webshop_order_hard_delete
];

const FUNCTIONS = [
  // 20261220_1 (gardes du socle) : fonctions d'organisation et de rôle relues de la prod, avec leurs ACL.
  // is_super_admin (SQL) en premier : les autres l'appellent. Enveloppes public après leur fonction core.
  'core.is_super_admin()',
  'core.is_org_admin(uuid)',
  'core.generate_slug(text)', // appelée par create_organization quand le slug n'est pas fourni
  'core.create_organization(text, text, text, text, jsonb, text)',
  'core.update_organization(uuid, text, text, text, jsonb, boolean, text)',
  'core.delete_organization(uuid, boolean)',
  'core.update_user_role(uuid, text, text, text)',
  'core.get_admin_stats(uuid)',
  'core.get_invitations(uuid, boolean, boolean)',
  'core.get_pending_users()',
  'core.get_users_for_admin(uuid, text, integer, integer)',
  'public.create_organization(text, text, text, text, jsonb, text)',
  'public.update_organization(uuid, text, text, text, jsonb, boolean, text)',
  'public.delete_organization(uuid, boolean)',
  'public.update_user_role(uuid, text, text, text)',
  'public.get_admin_stats(uuid)',
  'public.get_invitations(uuid, boolean, boolean)',
  'public.get_pending_users()',
  'public.get_users_for_admin(uuid, text, integer, integer)',
  // 20261130_1 : org_update_settings (corps de 20260522 relu de la prod) — répétée pour y refuser la clé réservée `modules`
  'public.org_update_settings(uuid, jsonb)',
  // 20261024_2 / 20261025_2 / 20261025_4 : catalogue fournisseur (écrivain unique) et secrets Vault par org — relus
  // de la prod pour répéter une migration qui ne fait que les remplacer (assert-catalogue-connexion.sql).
  'public.supplier_catalog_upsert(uuid, uuid, text, jsonb, jsonb)',
  'public.supplier_tarif_import_lot(uuid, text, jsonb)', // 20261215_1
  'public.supplier_tarif_import_terminer(uuid, text, integer)', // 20261215_1
  // 20261122_4 : plafond de la rédaction assistée des e-mails — un snapshot pris après sa mise en prod la rejoue avec ses ACL
  'public.increment_mailing_redaction_quota(uuid, uuid, integer)',
  // 20261122_5 : prochain envoi d'une campagne automatique à l'heure de Paris (relue pour répéter sa remplacement)
  'public.mail_campaign_mark_run(uuid)',
  // 20261111_1 : relevé de pièces détachées — supplier_pieces_upsert enveloppe l'écrivain (qui appelle
  // catalog_items_ensure), les modèles d'appareil dérivent leurs clés d'equipment_model_key
  'public.catalog_items_ensure(uuid, integer, uuid, text[])', // 20261227_1
  'majordhome.equipment_model_key(text)',
  // 20261113_3 : en prod depuis 20261111_1/_2 — l'assertion de la vue de recherche (assert-pieces-catalogue.sql)
  // appelle l'écrivain des pièces tel qu'en prod, sans rejouer la chaîne 20261111_x
  'public.supplier_pieces_upsert(uuid, uuid, text, text, jsonb)',
  // 20261026_1 : articles Majord'home — apply_mapping v3 remplace la v2, les RPC des rapprochements sont droppées par 20261026_2
  'public.supplier_catalog_apply_mapping(uuid)',
  'majordhome.catalog_item_merge_impl(uuid, uuid)', // 20261028_2 : recréée avec la reprise du code (dernière définition : 20261027_2)
  // 20261028_3 : garde des RPC d'article passée de catalog_item_require_admin à role_can(articles) — les trois RPC
  // sont recréées ; leurs dépendances (new_for_product, deactivate_if_empty) sont appelées par l'assertion.
  'public.catalog_item_create_for_product(uuid)',
  'public.catalog_item_attach(uuid, uuid)',
  'public.catalog_item_detach(uuid)',
  'majordhome.catalog_item_require_admin(uuid)',
  'majordhome.catalog_item_require_edit(uuid, text)', // 20261028_3 : garde role_can(articles) des trois RPC (prod depuis le 2026-10-26)
  'public.user_can(uuid, text, text)', // 20261028_3 : verdict de l'arbitre pour les edges, appelée par assert-articles-droits.sql
  'majordhome.catalog_item_new_for_product(uuid)',
  'majordhome.catalog_item_deactivate_if_empty(uuid)',
  'public.get_distinct_brands(uuid)',
  'public.catalog_items_chercher(uuid, text[], text[], text[], text, text, text, boolean, boolean, integer, integer)', // 20261224_2 : recherche d'articles classée par pertinence
  'public.catalog_items_valeurs(uuid, text, text[], text, text)', // 20261224_1 : marques, gammes, diamètres distincts de la bibliothèque du devis
  'public.org_secret_set(uuid, text, text)',
  'public.org_secret_delete(uuid, text)',
  'public.org_secret_status(uuid, text)',
  'public.org_secret_read(uuid, text)',
  'majordhome.handle_updated_at()',
  'majordhome.calculate_next_maintenance()',
  'majordhome.update_client_on_equipment_change()',
  'majordhome.equipments_check_model_org()', // trigger equipments posé par 20261111_x (pièces détachées), en prod depuis le 2026-11-11
  'majordhome.equipments_sync_category()', // trigger equipments posé par M1 (20260913_1), en prod depuis le 2026-09-12
  'majordhome.equipment_unlinked_purge_children()', // trigger equipments posé par 20260922_2, en prod depuis le 2026-09-22
  'majordhome.process_web_entretien(uuid, text, text, text, text, text, text, text, text, jsonb, numeric, numeric, integer, numeric, text, jsonb, text)',
  'public.process_web_entretien(uuid, text, text, text, text, text, text, text, text, jsonb, numeric, numeric, integer, numeric, text, jsonb, text)',
  'public.team_member_set_routing_settings(uuid, integer, boolean, text[], jsonb, jsonb, boolean, boolean)', // 20261014_2
  'public.invoice_create_draft(jsonb, jsonb)', // 20261010_1 : client_note dans l'INSERT
  'majordhome.invoices_guard_immutable()', // 20261010_1 : client_note figée à l'émission
  // 20260922_1 (commande personnes × jours) : vues chantiers / entretien_sav + RPC de patch lead
  'majordhome.project_org_id(uuid)',
  'majordhome.quote_status_bucket(text)',
  'public.update_majordhome_lead(uuid, jsonb)',
  'public.create_majordhome_lead(jsonb)', // 20261030_1 : project_family_key (liste de colonnes explicite)
  // 20261030_2 : fonctions des triggers de prod sur leads (TRIGGER_TABLES)
  'majordhome.audit_row_change()',
  'majordhome.enforce_devis_envoye_requires_quote()',
  'majordhome.fn_leads_status_changed()',
  'majordhome.reset_lead_geocode_on_address_change()',
  'majordhome.update_updated_at()',
  'majordhome.lead_rename_sync_appointments()', // trigger leads posé par 20261116_2, en prod depuis le 2026-11-16
  // 20260922_3 : REVOKE PUBLIC/anon/authenticated — l'ACL de départ (anon/authenticated/service_role
  // = EXECUTE) est reproduite par les privilèges par défaut de bootstrap-pre.sql, comme en prod.
  'public.exec_sql(text)',
  // 20260928_1 : triggers de majordhome.maintenance_visits
  'public.sync_intervention_from_visit()',
  'majordhome.update_client_on_visit()',
  'majordhome.maintenance_visit_date_guard()', // posé par 20260928_1
  // 20260928_3 : triggers de majordhome.contracts
  'majordhome.auto_expire_contract_on_end_date()',
  'majordhome.update_client_on_contract_change()',
  'majordhome.contract_activation_promote_cards()',
  // 20260930_12..15 : arbitre des droits (RLS role_can). org_seed_permissions a été
  // supprimée en prod par 20260930_15 — ne plus la lister (le cast ::regprocedure échouerait).
  'majordhome.user_effective_role(uuid)',
  'majordhome.role_can(uuid, text, text)',
  // 20261006_1..2 (profils maison) : appelées par member_set_org_role / org_role_delete,
  // et org_upsert_role_permission doit traverser le trigger role_permissions_check_role.
  'core.update_member_role(uuid, uuid, text, text, text)',
  'public.update_member_role(uuid, uuid, text, text, text)',
  'public.team_member_sync_role_for_user(uuid, uuid)',
  'majordhome.planning_role_for(text, text, text)',
  // 20261221_* (création d'entreprise) : la ressource planning de l'administrateur, et les fonctions des deux triggers du
  // socle que bootstrap-post.sql pose (adhésion à l'insertion d'un profil, clés réservées de settings).
  'public.team_member_ensure_for_user(uuid, uuid, text)',
  'core.sync_profile_org_membership()',
  'core.organizations_garde_modules()',
  'public.org_upsert_role_permission(uuid, text, text, text, boolean)',
  // 20261006_1..2 en prod : objets des profils maison
  'majordhome.role_permissions_check_role()',
  'majordhome.user_org_role_code(uuid)',
  'majordhome.org_roles_require_admin(uuid)',
  'public.org_role_create(uuid, text, text)',
  'public.org_role_update(uuid, text, boolean)',
  'public.org_role_delete(uuid)',
  'public.member_set_org_role(uuid, uuid, uuid)',
  // 20260930_16..18 : entité chantier
  'majordhome.lead_pennylane_quotes_invariant_winning()',
  'majordhome.chantier_ensure_for_quote()', // trigger de prod sur lead_pennylane_quotes (20260930_16) : sans elle le schéma ne charge plus
  'public.lead_merge(uuid, uuid)',
  'public.pennylane_sync_update_client_fields(uuid, uuid, jsonb)', // 20261011_1 : écriture PL → client par le journal // recréée sans ses 16 tables satellites : plpgsql ne résout les tables qu'à l'exécution
  // 20261012_5 : rattachement automatique des devis (seuil = réglage d'org)
  'public.upsert_pennylane_lead(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text)',
  'public.pennylane_sync_auto_attach_quote(uuid, uuid, bigint, bigint, numeric, text, date, text, text)',
  'public.pennylane_sync_update_quote_fields(uuid, text, text, numeric, text, date, numeric)',
  // 20261109_2 : pennylane_sync_auto_attach_pending remplacée (devis fléchés SAV exclus) — elle et ses deux
  // helpers sont en prod depuis 20261012_5, donc à photographier (un snapshot frais ne rejoue plus cette migration)
  'majordhome.pl_pipeline_min_amount_ht(uuid)',
  'majordhome.find_active_lead(uuid, uuid, text, text)',
  'public.pennylane_sync_auto_attach_pending(uuid, boolean)',
  'majordhome.webshop_slot_recount(uuid)', // 20261013_2 (en prod) : appelée par le trigger de 20261013_3
  // 20261017_1 : réglages webshop lus par la base — définitions LIVE des fonctions remplacées
  'public.webshop_easter_sunday(integer)',
  'public.webshop_is_french_holiday(date)',
  // 20261017_1 en prod depuis le 2026-10-18 : webshop_cycle_week(date) appelle la variante à ancre
  // (fonction SQL, corps validé au chargement) ; réglages lus par la base, cités par les RPC.
  'majordhome.webshop_reglages_defaut()',
  'majordhome.webshop_reglage_entier(jsonb, integer, integer, integer)',
  'majordhome.webshop_reglage_date(jsonb, text)',
  'majordhome.webshop_jsonb_fusion(jsonb, jsonb)',
  'majordhome.webshop_reglages(uuid)',
  'majordhome.webshop_should_send(uuid, timestamptz)',
  'majordhome.webshop_close_due_slots_org(uuid, date)',
  'majordhome.webshop_run_daily_tours_at(timestamptz, date)',
  'public.webshop_cycle_week(date, date)',
  'public.webshop_cycle_week(date)',
  'public.webshop_insert_slots(uuid, jsonb)',
  'public.webshop_generate_slots(uuid, integer, date)',
  'public.webshop_close_due_slots(date)',
  'public.webshop_resolve_sector(uuid, text, text)',
  'public.webshop_apply_paid_order(uuid)',
  'public.webshop_run_daily_tours(date)',
  'majordhome.webshop_slot_guard(uuid)',
  'public.webshop_slot_set_status(uuid, text, text)',
  'public.webshop_slot_cancel(uuid, text)',
  'public.webshop_order_move_slot(uuid, uuid)',
  'public.webshop_slot_send_now(uuid)',
  'public.webshop_slot_send_result(uuid)',
  'majordhome.phone_tail_key(text)', // 20261101_1 : helpers de find_or_create_client (20261021_1), absents du snapshot ⇒ la fonction échouait à l'exécution
  'majordhome.client_identity_tokens(text[])',
  'majordhome.client_names_compatible(text[], text[])',
  'public.find_or_create_client(uuid, text, text, text, text, text, text, text, text, text, text, text, text, boolean)', // 20261021_1 : remplacée (rapprochement fort) ; signature prod relue le 2026-10-24 (14ᵉ paramètre boolean)
  // 20261121_13 : fonctions des triggers de majordhome.clients (TRIGGER_TABLES) — l'écriture par lots passe par trg_audit_clients
  'majordhome.reset_geocode_on_address_change()',
  'majordhome.cascade_client_archive_to_contract()',
  'majordhome.update_clients_updated_at()',
  'majordhome.lead_commercial_meme_organisation()', // trigger leads posé par 20261121_9, en prod depuis le 2026-11-21 : sans elle le schéma ne charge plus
  'public.geocode_fetch_pending_clients(integer)', // 20260617_2, remplacée par 20261121_14 (file équitable) : le harnais part de la définition de prod
  // 20261204_2 : assistant IA « explorer la base », en prod depuis le 2026-12-04. Corps en plpgsql (rien n'est résolu au
  // chargement) ; la migration les remplace, ses tables et ses vues ne sont pas photographiées.
  'majordhome.assistant_base_garde(uuid)',
  'public.assistant_base_lire(uuid, text)',
  'public.assistant_question_ranger(uuid, uuid, jsonb)',
  'public.assistant_signalement_creer(uuid, uuid, uuid, text)',
  // 20261205_1 : questions à la documentation, en prod depuis le 2026-12-04. Les deux fonctions plpgsql seulement :
  // documents_question_etat_client et rag_documents_appareils sont en LANGUAGE sql et lisent rag_sources / rag_documents
  // et la vue majordhome_equipment_model_documents, non photographiées — leur corps serait refusé au chargement.
  'public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid)',
  'public.documents_question_signaler(uuid, uuid, uuid, text)',
  // 20261204_3 : fusion de deux fiches client, en prod depuis le 2026-12-04 (20:17 UTC). Le trigger de garde est posé
  // sur majordhome.clients (TRIGGER_TABLES) : sans sa fonction, le schéma ne charge plus.
  'majordhome.clients_garde_fusion()',
  'majordhome.client_merge_cibles()',
  'majordhome.client_merge_fk_inconnues()',
  'majordhome.client_merge_norm(text)',
  'majordhome.client_merge_tel(text)',
  'majordhome.client_merge_calcul(majordhome.clients, majordhome.clients)',
  'majordhome.client_merge_comptes(majordhome.clients)',
  'majordhome.client_merge_refus(majordhome.clients, majordhome.clients)',
  'majordhome.client_merge_lire(uuid, uuid, boolean)',
  'majordhome.client_merge_sauf(regclass, text)',
  'public.client_merge_preview(uuid, uuid)',
  'public.client_merge(uuid, uuid)',
  // 20261206_1 : lecture unique des devis (en production depuis le 2026-12-04)
  'majordhome.devis_natif_lie(uuid, bigint)',
  'majordhome.devis_statut_commun(text, text)',
  'public.pennylane_quote_lines_replace(uuid, jsonb)',
  'public.pennylane_quote_lines_mark_error(uuid, bigint, text)',
  'public.pennylane_quotes_lines_due(uuid, integer)',
  // 20261207_1..3 : référence commune et identification des documents, en production depuis le 2026-12-05 (22:26 UTC).
  // Fonctions plpgsql seulement (corps non résolu au chargement). Écartées, comme pour les autres fonctions du RAG :
  // les LANGUAGE sql qui lisent des tables non photographiées (ref_cle_nom, ref_cible_existe, ref_proposition_couverte,
  // reference_validation_lister, rag_identification_etat_prenable / _texte_pret / _prenable / _a_reveiller) — la
  // chaîne de migrations du RAG les recrée. Jamais vérifié par une photo : à la première, contrôler equipment_models
  // (colonne ref_modele, clé étrangère vers ref_modeles, déclencheur equipment_models_ref_modele).
  'majordhome.ref_alias_poser_cle()',
  'majordhome.equipment_models_poser_ref_modele()',
  'public.ref_reference_charger(jsonb)',
  'majordhome.reference_journal_ajout_seul()',
  'public.rag_editeur_deposer(text, text, text, text, jsonb, text)',
  'public.rag_identification_prendre(integer)',
  'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)',
  'public.rag_identification_relancer(integer)',
  'public.rag_identification_rendre(uuid, uuid)',
  'public.reference_validation_agir(text, uuid, jsonb, text)',
  'public.ref_candidats(text)',
  // 20261209_1 / _2 : recherche par cibles, en production depuis le 2026-12-06 (06:44 UTC). rag_cibles_question est en
  // plpgsql ; serie_numerique et rag_cible_niveau sont en SQL sans table. Écartées : ref_modele_de_texte,
  // rag_cibles_appareil, rag_documents_cibles_par_appareil, rag_documents_par_cibles (SQL sur des tables non
  // photographiées) et rag_rechercher (pgvector absent du harnais).
  'majordhome.serie_numerique(text)',
  'majordhome.rag_cible_niveau(text)',
  'public.rag_cibles_question(uuid, uuid, uuid)',
  // 20261209_3 : préalables de l'enrichissement, en production depuis le 2026-12-06 (09:03 UTC). plpgsql (dont celles
  // déjà listées plus haut et recréées par la migration) ; ref_cle_code en SQL sans table. Écartées : les SQL sur des
  // tables non photographiées (rag_cibles_posees_empreinte, ref_cible_existe, ref_proposition_couverte à 3 et 4
  // arguments, reference_validation_lister).
  'majordhome.ref_cle_code(text)',
  'majordhome.rag_enrichissement_remettre(uuid, text)',
  'majordhome.ref_propositions_noter(uuid, jsonb)',
  'majordhome.rag_documents_enrichissement_generation()',
  'public.rag_passage_cibles_ecrire(uuid, uuid, integer, jsonb)',
  'majordhome.ref_alarmes_poser_cle()',
  'majordhome.ref_alias_verifier_alarme()',
  'public.ref_candidats_document(uuid)',
  // 20261211_1 : référence qui apprend, en production depuis le 2026-12-06 (≈ 23:00 UTC). plpgsql (rag_editeur_deposer,
  // recréée, est listée plus haut). Écartées : rag_identification_etat_prenable et rag_sante (SQL sur des tables non
  // photographiées), bibliotheque_lire (jamais photographiée).
  'majordhome.ref_liens_depuis_guides()',
  'public.ref_charger_et_relancer(jsonb, integer)',
  'public.rag_document_signer(uuid, uuid, text)',
  'public.rag_document_signature_poser(uuid, text)',
  'majordhome.rag_sources_vers_existant()',
];

// Triggers utilisateur à reproduire (ceux qui interagissent avec la migration).
const TRIGGER_TABLES = ['majordhome.equipments', 'majordhome.maintenance_visits', 'majordhome.contracts', 'majordhome.lead_pennylane_quotes', 'majordhome.role_permissions',
  'majordhome.leads', // 20261030_2 : le rattrapage désactive trigger_leads_updated_at et passe par l'audit
  'majordhome.clients']; // 20261121_13 : l'import de clients écrit et supprime des fiches (journal d'audit compris)

const VIEWS = [
  'public.profiles', // cible des sous-requêtes « nom de l'auteur » des vues majordhome_* (interactions prospects…)
  'majordhome.v_planning',
  'majordhome.v_equipments_maintenance',
  'public.majordhome_equipments',
  'public.majordhome_pricing_equipment_types',
  'public.majordhome_team_members',
  'public.majordhome_client_equipment_kinds',
  'public.majordhome_pricing_zones',
  'public.majordhome_organizations',
  // 20260922_1 : cibles du CREATE OR REPLACE (l'ordre compte : lead_quote_stats avant chantiers)
  'majordhome.lead_quote_stats',
  'public.majordhome_interventions',
  'majordhome.chantier_quote_stats', // 20261001_2 : lue par majordhome_chantiers (entité en prod)
  'public.majordhome_chantiers',
  'public.majordhome_chantiers_write',
  'public.majordhome_entretien_sav',
  'public.majordhome_certificats', // 20261012_1 : photo_plaque_path / photo_plaque_absence (colonnes en fin)
  'public.majordhome_quotes', // 20261010_1 : commentaire (vue JOIN, colonne en fin)
  'public.majordhome_quotes_write',
  'public.majordhome_suppliers', // 20261024_2 : connector / catalog_sync_* en fin (miroirs updatable) ; 20261025_2 : site_url, mapping, auto_sync…
  'public.majordhome_suppliers_write',
  'public.majordhome_supplier_products', // 20261025_2 : model_key / model_key_source en fin
  'public.majordhome_supplier_products_write',
  'public.majordhome_quote_lines', // 20261026_1 : catalog_item_id en fin (vue JOIN supplier_name)
  'public.majordhome_quote_lines_write',
  'public.majordhome_product_documents', // 20261025_2 : cible de l'action `document`
  'public.majordhome_product_documents_write',
  'public.majordhome_catalog_items', // 20261028_2 : code (référence interne) en fin — miroir updatable
  'public.majordhome_catalog_items_list', // 20261028_2 : code en fin + dans `recherche`
  'public.majordhome_catalog_item_offers',
  'public.majordhome_catalog_item_proposals',
  'public.majordhome_invoices', // 20261010_1 : client_note (i.* ⇒ DROP + CREATE)
  // 20260930_16 : cibles du CREATE OR REPLACE
  'public.majordhome_lead_pennylane_quotes',
  'public.majordhome_appointments',
  'public.majordhome_org_roles', // 20261006_1 : profils maison
  'public.majordhome_member_org_roles',
  'public.majordhome_webshop_delivery_slots', // 20261013_2 : colonnes de suivi en fin
  'public.majordhome_webshop_orders', // 20261013_3 : delivery_instructions en fin
  'public.majordhome_webshop_orders_write',
  'public.majordhome_webshop_products', // 20261014_1 : vue d'écriture du catalogue (assert droits)
  // 20261018_1 : miroirs SELECT * (security_invoker) par lesquels un membre écrivait en direct
  'public.majordhome_webshop_sectors',
  'public.majordhome_webshop_sector_postcodes',
  'public.majordhome_webshop_shipping_rates',
  'public.majordhome_webshop_pickup_points',
  'public.majordhome_leads', // 20261030_1 : project_family_key en fin
  'public.majordhome_audit_log', // 20261116_5 : client_id en fin (CREATE OR REPLACE sur la vue telle qu'en prod)
  'public.majordhome_kanban_cards', // 20261117_2 : dates des devis en fin (après majordhome.lead_quote_stats, qu'elle lit)
  'public.majordhome_clients', // 20261121_13 : external_ref en fin (CREATE OR REPLACE sur la vue telle qu'en prod)
  'public.majordhome_clients_all',
  'public.majordhome_quotes_all', // 20261206_1 : devis de toutes origines
  'public.majordhome_quote_lines_all', // 20261206_1 : lignes de devis de toutes origines
];

// Policies reproduites : celles qui ne dépendent d'aucune fonction absente du
// sous-ensemble. role_can / project_org_id / user_can_read_project sont dans FUNCTIONS
// (equipments/interventions restent exclues : user_can_read_project non listée).
const POLICY_TABLES = [
  'pricing_zones', 'pricing_equipment_types', 'team_members',
  // 20260930_13 : bascule des écritures sur role_can
  'leads', 'contracts', 'quotes',
  // 20260930_14 : purge des surcharges (lecture org / écriture org_admin)
  'role_permissions', 'app_role_permissions',
  'org_roles', 'member_org_roles', // 20261006_1
  'product_documents', // 20261027_6 : documents d'article réservés à l'org_admin ; 20261028_3 : sous role_can(articles)
  'catalog_items', // 20261028_3 : écritures org_admin → role_can(articles)
  // 20261113_3 : la vue majordhome_pieces_catalogue (security_invoker) repose sur la RLS de ces deux tables — sans
  // elles, un membre lirait les pièces d'une autre org sur le cluster et l'assertion d'isolement ne prouverait rien
  'suppliers', 'supplier_products',
  'webshop_delivery_slots', 'webshop_orders', // 20261013_2
  'webshop_products', 'webshop_categories', // 20261014_1
  // 20261018_1 : écritures directes retirées (policy FOR ALL membres → SELECT membres)
  'webshop_sectors', 'webshop_sector_postcodes', 'webshop_shipping_rates', 'webshop_pickup_points',
  // 20261116_5 : le journal d'audit n'est lisible que par les membres de l'org — une ligne dont l'org est
  // dérivée de la fiche client (equipments, contract_equipments) doit rester invisible d'une autre org
  'audit_log',
  'dedup_merge_history', // 20261204_3 : la règle « tout membre écrit » est remplacée par une lecture d'administrateur
];

function lireEnv(fichier) {
  const txt = fs.readFileSync(fichier, 'utf8');
  return Object.fromEntries(txt.split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
}

const args = process.argv.slice(2);
const envIdx = args.indexOf('--env');
if (envIdx === -1 || !args[envIdx + 1]) {
  console.error('Usage : node scripts/migration-rehearsal/snapshot.mjs --env <fichier .env avec DST_URL/DST_KEY>');
  process.exit(2);
}
const env = lireEnv(args[envIdx + 1]);
const URL_ = env.DST_URL;
const KEY = env.DST_KEY;
if (!URL_ || !KEY) { console.error('DST_URL / DST_KEY absents du fichier env'); process.exit(2); }

async function sql(query) {
  const r = await fetch(`${URL_}/rest/v1/rpc/exec_sql`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query_text: query.trim() }),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`exec_sql ${r.status}: ${txt.slice(0, 400)}`);
  const parsed = JSON.parse(txt);
  if (parsed && !Array.isArray(parsed) && parsed.error) throw new Error(`exec_sql: ${parsed.error} (${parsed.detail || ''}) — ${query.slice(0, 120)}`);
  return parsed;
}
const one = async (query) => (await sql(query))[0]?.x ?? null;

const qid = (s) => `"${s.replace(/"/g, '""')}"`;
const rel = (t) => `${qid(t.schema)}.${qid(t.table)}`;

async function colonnes(t) {
  const rows = await one(`
    select json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
             'notnull', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid), 'typtype', ty.typtype,
             'typname', ty.typname, 'typschema', tn.nspname, 'generated', a.attgenerated, 'identity', a.attidentity) order by a.attnum) as x
    from pg_attribute a
    join pg_type ty on ty.oid = a.atttypid join pg_namespace tn on tn.oid = ty.typnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = '${t.schema}.${t.table}'::regclass and a.attnum > 0 and not a.attisdropped`);
  const list = rows || [];
  return t.columns ? t.columns.map((c) => { const col = list.find((x) => x.name === c); if (!col) throw new Error(`${t.schema}.${t.table}.${c} introuvable`); return col; }) : list;
}

async function contraintes(t) {
  return (await one(`
    select json_agg(json_build_object('name', conname, 'type', contype, 'def', pg_get_constraintdef(oid),
             'cols', (select array_agg(attname order by k) from unnest(conkey) with ordinality as u(attnum, k) join pg_attribute a on a.attrelid = conrelid and a.attnum = u.attnum),
             'reftable', case when contype = 'f' then confrelid::regclass::text end) order by contype, conname) as x
    from pg_constraint where conrelid = '${t.schema}.${t.table}'::regclass`)) || [];
}

async function main() {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const ddl = [];
  const enums = new Map();
  const tableSet = new Set(TABLES.map((t) => `${t.schema}.${t.table}`));
  const keptCols = new Map();

  ddl.push('-- schema-generated.sql — GÉNÉRÉ par scripts/migration-rehearsal/snapshot.mjs, ne pas éditer.');
  ddl.push(`-- Source : ${URL_} le ${new Date().toISOString()}`);

  // 1. Colonnes + enums
  const tablesDdl = [];
  for (const t of TABLES) {
    const cols = await colonnes(t);
    keptCols.set(`${t.schema}.${t.table}`, new Set(cols.map((c) => c.name)));
    for (const c of cols) if (c.typtype === 'e') enums.set(`${c.typschema}.${c.typname}`, null);
    const cons = await contraintes(t);
    const lignes = cols.map((c) => {
      let def = c.default ? ` DEFAULT ${c.default}` : '';
      if (c.generated === 's') def = ''; // GENERATED : recréé ci-dessous en expression simple si connu
      // colonne IDENTITY (ex. audit_log.id) : sans elle, tout INSERT qui l'omet viole NOT NULL
      if (c.identity === 'a') def = ' GENERATED ALWAYS AS IDENTITY';
      if (c.identity === 'd') def = ' GENERATED BY DEFAULT AS IDENTITY';
      return `  ${qid(c.name)} ${c.type}${c.notnull ? ' NOT NULL' : ''}${def}`;
    });
    const consLignes = [];
    for (const k of cons) {
      const colsOk = (k.cols || []).every((c) => keptCols.get(`${t.schema}.${t.table}`).has(c));
      if (!colsOk) continue;
      if (k.type === 'f') {
        const ref = k.reftable.includes('.') ? k.reftable : `public.${k.reftable}`;
        if (!tableSet.has(ref)) continue;
        // colonnes référencées présentes dans le sous-ensemble ?
        const m = k.def.match(/REFERENCES [^(]+\(([^)]+)\)/);
        const refCols = m ? m[1].split(',').map((s) => s.trim().replace(/"/g, '')) : [];
        if (!refCols.every((c) => keptCols.get(ref)?.has(c))) continue;
      }
      consLignes.push(`  CONSTRAINT ${qid(k.name)} ${k.def}`);
    }
    tablesDdl.push(`CREATE TABLE ${rel(t)} (\n${[...lignes, ...consLignes].join(',\n')}\n);`);
    // Colonne GENERATED connue : team_members.display_name
    if (t.table === 'team_members' && cols.some((c) => c.name === 'display_name' && c.generated === 's')) {
      tablesDdl.push(`ALTER TABLE ${rel(t)} DROP COLUMN display_name;`);
      tablesDdl.push(`ALTER TABLE ${rel(t)} ADD COLUMN display_name text GENERATED ALWAYS AS (first_name || ' ' || last_name) STORED;`);
    }
  }
  for (const key of enums.keys()) {
    const [s, n] = key.split('.');
    const labels = await one(`select json_agg(e.enumlabel order by e.enumsortorder) as x from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace ns on ns.oid = t.typnamespace where ns.nspname = '${s}' and t.typname = '${n}'`);
    ddl.push(`CREATE TYPE ${qid(s)}.${qid(n)} AS ENUM (${labels.map((l) => `'${l.replace(/'/g, "''")}'`).join(', ')});`);
  }
  // Séquences citées par les defaults
  const seqs = new Set();
  for (const d of tablesDdl) for (const m of d.matchAll(/nextval\('([^']+)'::regclass\)/g)) seqs.add(m[1]);
  for (const s of seqs) ddl.push(`CREATE SEQUENCE IF NOT EXISTS ${s};`);
  // 20261122_2 : le défaut de clients.client_number appelle majordhome.client_number_suivant() — la fonction (et la
  // séquence qu'elle lit) doivent exister AVANT le CREATE TABLE ; les autres fonctions sont rejouées plus bas.
  ddl.push('CREATE SEQUENCE IF NOT EXISTS majordhome.client_number_seq;');
  const defSuivant = await one(`select pg_get_functiondef('majordhome.client_number_suivant()'::regprocedure) as x`);
  if (defSuivant) ddl.push(`${defSuivant};`);
  ddl.push(...tablesDdl);

  // 2. Fonctions (+ privilèges EXECUTE tels qu'en prod : sans ce rejeu, une fonction relue garde le défaut
  //    « EXECUTE à PUBLIC » du cluster et une assertion de charte échoue à tort — vécu sur org_secret_read, 2026-10-24)
  const ROLES_ACL = new Set(['anon', 'authenticated', 'service_role', 'postgres', 'baikal_reader']);
  for (const f of FUNCTIONS) {
    const def = await one(`select pg_get_functiondef('${f}'::regprocedure) as x`);
    if (!def) continue;
    ddl.push(`${def};`);
    const acl = await one(`select array_to_json(proacl) as x from pg_proc where oid = '${f}'::regprocedure`);
    if (!Array.isArray(acl)) continue; // proacl NULL = défaut PostgreSQL (EXECUTE à PUBLIC), rien à rejouer
    // Les ALTER DEFAULT PRIVILEGES du bootstrap ont déjà accordé EXECUTE aux rôles applicatifs à la création : on
    // repart de zéro (PUBLIC et rôles) avant de rejouer les GRANT effectifs de la prod.
    ddl.push(`REVOKE ALL ON FUNCTION ${f} FROM PUBLIC, anon, authenticated, service_role, baikal_reader;`);
    for (const item of acl) {
      const m = String(item).match(/^(.*?)=([^/]*)\//);
      if (!m || !m[2].includes('X')) continue;
      const grantee = m[1] === '' ? 'PUBLIC' : m[1].replace(/^"|"$/g, '');
      if (grantee !== 'PUBLIC' && !ROLES_ACL.has(grantee)) continue;
      ddl.push(`GRANT EXECUTE ON FUNCTION ${f} TO ${grantee === 'PUBLIC' ? 'PUBLIC' : qid(grantee)};`);
    }
  }

  // 3. Triggers
  for (const tbl of TRIGGER_TABLES) {
    const trs = await one(`select json_agg(json_build_object('def', pg_get_triggerdef(oid), 'fn', tgfoid::regproc::text)) as x from pg_trigger where tgrelid = '${tbl}'::regclass and not tgisinternal`) || [];
    for (const tr of trs) ddl.push(`${tr.def};`);
  }

  // 4. Vues (+ security_invoker)
  for (const v of VIEWS) {
    const [s, n] = v.split('.');
    const def = await one(`select pg_get_viewdef('${v}'::regclass, true) as x`);
    const opts = await one(`select array_to_string(c.reloptions, ', ') as x from pg_class c join pg_namespace ns on ns.oid = c.relnamespace where ns.nspname = '${s}' and c.relname = '${n}'`);
    ddl.push(`CREATE VIEW ${qid(s)}.${qid(n)}${opts ? ` WITH (${opts})` : ''} AS\n${def}`);
  }

  // 5. Policies + RLS
  for (const tbl of POLICY_TABLES) {
    ddl.push(`ALTER TABLE majordhome.${tbl} ENABLE ROW LEVEL SECURITY;`);
    const pols = await one(`select json_agg(json_build_object('name', policyname, 'cmd', cmd, 'roles', roles, 'permissive', permissive, 'qual', qual, 'check', with_check) order by policyname) as x from pg_policies where schemaname = 'majordhome' and tablename = '${tbl}'`) || [];
    for (const p of pols) {
      const roles = (p.roles || []).map((r) => (r === 'public' ? 'PUBLIC' : qid(r))).join(', ');
      const using = p.qual ? ` USING (${p.qual})` : '';
      const check = p.check ? ` WITH CHECK (${p.check})` : '';
      ddl.push(`CREATE POLICY ${qid(p.name)} ON majordhome.${tbl} AS ${p.permissive === 'PERMISSIVE' ? 'PERMISSIVE' : 'RESTRICTIVE'} FOR ${p.cmd} TO ${roles}${using}${check};`);
    }
  }
  fs.writeFileSync(path.join(SCRATCH, 'schema-generated.sql'), ddl.join('\n\n') + '\n');

  // --schema-only : s'arrête ici. Le schéma seul = quelques centaines de lectures de catalogue ; les données
  // (20 000 fiches client lues par pages) ne sont pas relues. data.json reste celui d'avant, ou `{}` quand les
  // assertions fabriquent leurs propres lignes.
  if (args.includes('--schema-only')) { console.log(`Écrit : ${path.join(SCRATCH, 'schema-generated.sql')} (schéma seul)`); return; }

  // 6. Données
  const PAGE = 2000;
  const data = {};
  for (const t of TABLES) {
    if (t.data === false) { data[`${t.schema}.${t.table}`] = []; continue; }
    const cols = [...keptCols.get(`${t.schema}.${t.table}`)].map(qid).join(', ');
    // Lecture par pages : une table de 20 000 fiches ne tient plus dans une seule réponse (520 vécu le 2026-12-04,
    // après l'import de Cimaj). Tri sur la première colonne (la clé) pour des pages stables.
    const rows = [];
    for (let debut = 0; ; debut += PAGE) {
      const page = (await one(`select json_agg(t) as x from (select ${cols} from ${rel(t)} order by 1 offset ${debut} limit ${PAGE}) t`)) || [];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    data[`${t.schema}.${t.table}`] = rows;
    console.log(`${t.schema}.${t.table}: ${rows.length} lignes`);
  }
  fs.writeFileSync(path.join(SCRATCH, 'data.json'), JSON.stringify(data));
  console.log(`Écrit : ${path.join(SCRATCH, 'schema-generated.sql')}, data.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
