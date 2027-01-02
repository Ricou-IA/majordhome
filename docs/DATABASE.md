# DATABASE.md - Schéma Supabase Arpet

> **Dernière MàJ** : 2026-09-30 — Chantiers = entité `majordhome.chantiers` (colonnes chantier de `leads` legacy) ; précédemment 2026-03-10 Sprint 6 Chantiers (colonnes leads, vues, intervention_technicians)
> Ce fichier documente toutes les tables du schéma `majordhome` et les tables clés de `core`.

## Organisation cible
- **Mayer Energie** : `org_id = 3c68193e-783b-4aa9-bc0d-fb2ce21e99b1`

## Schémas

| Schéma | Rôle |
|--------|------|
| `core` | Auth multi-tenant (profiles, organizations, organization_members, projects) |
| `majordhome` | Tables métier artisan |
| `public` | Vues proxy vers core/majordhome (accès frontend simplifié) |

## Vues publiques

| Vue publique | Table source | Usage frontend |
|---|---|---|
| `public.majordhome_clients` | `majordhome.clients` | `supabase.from('majordhome_clients')` — inclut `has_active_contract` (calculé) et `client_number` |
| `public.majordhome_client_activities` | `majordhome.client_activities` | `supabase.from('majordhome_client_activities')` |
| `public.majordhome_equipments` | `majordhome.equipments` | `supabase.from('majordhome_equipments')` |
| `public.majordhome_interventions` | `majordhome.interventions` | `supabase.from('majordhome_interventions')` |
| `public.majordhome_contracts` | `majordhome.contracts` JOIN `majordhome.clients` | `supabase.from('majordhome_contracts')` — vue enrichie avec client_name, client_address, client_postal_code, client_city, client_phone, client_email, client_project_id |
| `public.majordhome_contract_equipments` | `majordhome.contract_equipments` | `supabase.from('majordhome_contract_equipments')` — pivot contrat↔équipement |
| `public.majordhome_chantiers` | `majordhome.chantiers` JOIN `majordhome.leads` | `supabase.from('majordhome_chantiers')` — 1 ligne par chantier (`id` = chantier, `lead_id`, `label`, `quotes_count`, `is_invoiced`, `lead_chantiers_count`) ; écriture via `majordhome_chantiers_write` (2026-09-30) ; planning et SAV : `majordhome_chantiers_rdv` (étape et commandes seules, `20270111_1`) |
| `public.majordhome_intervention_technicians` | `majordhome.intervention_technicians` | `supabase.from('majordhome_intervention_technicians')` — junction intervention↔team_members |
| `public.majordhome_maintenance_visits` | `majordhome.maintenance_visits` | `supabase.from('majordhome_maintenance_visits')` — visites de maintenance |
| `public.projects` | `core.projects` | Legacy — ne plus utiliser pour les clients |
| `public.profiles` | `core.profiles` | Profils utilisateurs |
| `public.organizations` | `core.organizations` | Organisations |

---

## Tables core

### core.profiles
Source de vérité pour les rôles utilisateurs.
- `id` (uuid, PK) — match auth.users.id
- `app_role` (text) — org_admin, team_leader, user
- `business_role` (text) — Commercial, Technicien, etc.
- `first_name`, `last_name`, `avatar_url`

### core.organizations
- `id` (uuid, PK)
- `name`, `slug` (unique)
- `owner_id` (uuid → auth.users)

### core.organization_members
Liaison users ↔ organizations.
- `org_id` (uuid → organizations) — ⚠️ PAS `organization_id`
- `user_id` (uuid → auth.users) — ⚠️ PAS `profile_id`
- `role` (text) — owner, admin, member

### core.projects
Legacy clients. Conservé pour les FK existantes (equipments, interventions, etc.).
- `id` (uuid, PK)
- `org_id` (uuid → organizations)
- `name` (text) — display_name du client
- `identity` (jsonb) — ancien stockage client (first_name, last_name, address, etc.)

---

## Tables majordhome — Clients (Sprint 1)

### majordhome.clients ⭐
Table principale des clients CRM. 3393 rows. RLS activé (4 policies).

| Colonne | Type | Nullable | Default | Notes |
|---------|------|----------|---------|-------|
| `id` | uuid | NO | gen_random_uuid() | PK |
| `project_id` | uuid | NO | — | FK → core.projects (UNIQUE, lien 1:1) |
| `org_id` | uuid | NO | — | FK → core.organizations |
| `first_name` | text | YES | — | |
| `last_name` | text | YES | — | |
| `display_name` | text | NO | — | Toujours rempli |
| `company_name` | text | YES | — | |
| `email` | text | YES | — | |
| `phone` | text | YES | — | |
| `phone_secondary` | text | YES | — | |
| `address` | text | YES | — | |
| `address_complement` | text | YES | — | |
| `postal_code` | text | YES | — | |
| `city` | text | YES | — | |
| `country` | text | YES | 'France' | |
| `housing_type` | ENUM housing_type | YES | — | maison, appartement, local_commercial, immeuble, autre |
| `surface` | numeric | YES | — | m² |
| `floor_count` | integer | YES | — | |
| `construction_year` | integer | YES | — | |
| `dpe_number` | text | YES | — | N° ADEME DPE |
| `dpe_rating` | char(1) | YES | — | A-G |
| `access_instructions` | text | YES | — | Instructions d'accès pour technicien |
| `client_category` | ENUM client_category | NO | 'particulier' | particulier, entreprise |
| `client_number` | varchar(20) | NO | `majordhome.client_number_suivant()` | Numéro séquentiel unique, auto-généré : CLI- + cinq chiffres jusqu'à 99 999, le nombre entier au-delà (migration `20261122_2`). Ne jamais le fournir à l'insertion |
| `lead_source` | text | YES | — | website, phone, walk_in, etc. |
| `tags` | text[] | YES | '{}' | Tags libres |
| `is_reliable` | boolean | YES | — | Client fiable |
| `import_source` | text | YES | — | Source d'import (ex: migration_projects) |
| `notes` | text | YES | — | Notes client visibles |
| `internal_notes` | text | YES | — | Notes internes (non client) |
| `siren` | varchar(20) | YES | — | Numéro SIREN (entreprises) |
| `created_by` | uuid | YES | — | FK → core.profiles |
| `created_at` | timestamptz | NO | now() | |
| `updated_at` | timestamptz | NO | now() | Trigger auto |
| `is_archived` | boolean | NO | false | |
| `archived_at` | timestamptz | YES | — | |
| `import_id` | uuid | YES | — | FK → `majordhome.client_imports` (ON DELETE SET NULL) : import de fichier qui a créé la fiche (20261121_13) |
| `import_line` | integer | YES | — | Ligne du fichier importé ; `(import_id, import_line)` unique (index partiel) : un lot renvoyé ne recrée rien |
| `external_ref` | text | YES | — | Référence du client dans l'ancien logiciel ; index `(org_id, external_ref)` ; dernière colonne de `majordhome_clients` / `majordhome_clients_all` |

**Index** : org_id, project_id (unique), client_category, postal_code, city, client_number (unique), email, phone, **GIN full-text search** (french: display_name + email + phone + city)

**FK sortantes** : project_id → core.projects, org_id → core.organizations, created_by → core.profiles
**FK entrantes** : client_activities.client_id → clients.id

### majordhome.client_imports (2026-11-21, migrations `20261121_13` et `20261122_1`)
Un import de fichier clients venu d'un autre logiciel. RLS : une seule policy, SELECT pour un org_admin ACTIF de `org_id` ;
aucune policy d'écriture, `authenticated` n'a que SELECT, `anon` rien ; `service_role` SELECT. Vue
`public.majordhome_client_imports` (`security_invoker`, `created_by_name` = `core.profiles.full_name`).

| Colonne | Type | Notes |
|---------|------|-------|
| `id` | uuid PK | |
| `org_id` | uuid NOT NULL | FK → core.organizations |
| `created_by` | uuid | auteur de l'import |
| `created_at` | timestamptz | now() |
| `file_name` | text NOT NULL | nom du fichier (255 car. max) |
| `source_label` | text | logiciel d'origine ; recopié dans `clients.import_source` |
| `mapping` | jsonb (tableau) | correspondance colonnes → champs validée à l'écran |
| `counts` | jsonb (objet) | bilan : au départ `lues`, `prevues`, `doublons_ecartes`, `ecartees` ; à la fin `importees` (créées + déjà écrites) ; après un retrait `retirees` (cumul des appels) et `conservees` (fiches présentes et non retirables) |
| `status` | text | `en_cours` → `termine` ; `retire` seulement quand l'import n'a plus AUCUNE fiche (un import sans fiche y passe au premier retrait) |
| `removed_at` / `removed_by` | timestamptz / uuid | posés avec `retire` (plus aucune fiche) |

**Écriture = cinq RPC SECURITY DEFINER** (`authenticated` + `service_role`, jamais anon ni PUBLIC) :
`clients_import_start(p_org_id, p_file_name, p_source_label, p_mapping, p_counts) → uuid` (org_admin actif de `p_org_id`) ;
`clients_import_batch(p_import_id, p_rows) → { created, skipped }` (1 à 500 lignes, tout ou rien, liste fermée des
colonnes, une ligne déjà écrite est comptée `skipped`, un projet `core.projects` par fiche, `identity.created_from =
'import_clients'`) ; `clients_import_finish(p_import_id, p_counts)` ; `clients_import_removal_preview(p_import_id) →
{ retirables, conservees }` ; `clients_import_remove(p_import_id, p_limit = 200) → { retirees, conservees, restantes }`
(au plus `p_limit` fiches par appel, à rappeler tant que `restantes > 0` ; `retirees` = cet appel ; `restantes` =
retirables d'avant − fiches supprimées, recompté seulement quand il vaut 0 — une fiche libérée par celle qui vient de
partir est alors comptée ; `counts` reçoit `retirees` cumulé et `conservees` ; `retire` n'est posé que si l'import n'a
plus aucune fiche ; ne passe pas par `client_hard_delete`). Les quatre dernières dérivent l'organisation de l'import. Codes : `unauthenticated`,
`org_admin_required` (42501), `import_not_found` (P0002), `import_closed`, `rows_invalid` (pas un tableau de 1 à 500
objets, ou deux lignes du même `import_line`), `row_invalid` (contenu d'une ligne ; détail « ligne N : colonne »), `file_name_required`,
`removal_incomplete` (moins de fiches ou de projets supprimés que visé : tout est annulé).
**Retirable** = fiche de l'import que rien ne référence : toute clé étrangère vers `majordhome.clients` ou vers son
projet `core.projects`, lue dans `pg_constraint` à l'exécution (`majordhome.clients_import_retirables`, interne), sauf
`clients.project_id` et `majordhome.client_dpe` (supprimée en cascade). Une fiche qui a un contrat, un lead, un RDV, une
intervention… est conservée.

### majordhome.catalog_imports (2026-11-28, migration `20261129_2`, répétée par `assert-catalog-import.sql`)
Un import de fichier d'articles venu d'un autre logiciel (spec `2026-11-28-import-articles-fichier-design.md`). Même
posture que `client_imports` : une seule policy, SELECT pour un org_admin ACTIF de `org_id` ; aucune policy d'écriture,
`authenticated` SELECT seul, `anon` rien, `service_role` SELECT. Vue `public.majordhome_catalog_imports`
(`security_invoker`) : `id, org_id, created_by, created_by_name, created_at, file_name, counts, status, removed_at`.

| Colonne | Type | Notes |
|---------|------|-------|
| `id` | uuid PK | |
| `org_id` | uuid NOT NULL | FK → core.organizations |
| `created_by` / `created_at` | uuid / timestamptz | auteur, date |
| `file_name` | text NOT NULL | 255 car. max |
| `mapping` | jsonb (objet ou tableau) | correspondance des colonnes et des valeurs validée à l'écran |
| `counts` | jsonb (objet) | bilan écrit au départ puis par `finish` |
| `status` | text | `en_cours` → `termine` ; `retire` (retrait, migration à venir) |
| `fournisseurs_crees` | uuid[] NOT NULL | fournisseurs créés à l'ouverture (jamais supprimés par un retrait) |
| `removed_at` / `removed_by` | timestamptz / uuid | retrait |

**`catalog_items`** reçoit `import_id` (FK → `catalog_imports`, ON DELETE SET NULL) et `import_line` ; index unique
partiel `catalog_items_import_line_key (import_id, import_line) WHERE import_id IS NOT NULL` (un lot renvoyé ne recrée
rien ; un 23505 sur cet index = deux envois simultanés). La vue `majordhome_catalog_items` n'est pas modifiée ;
`authenticated` n'a aucun droit UPDATE sur ces colonnes (droits par colonne de `20261028_4`).

**Écriture = trois RPC SECURITY DEFINER** (`authenticated`, jamais anon ni PUBLIC ; org_admin actif, garde
`majordhome.catalog_import_org_admin(import)`) :
`catalog_items_import_start(p_org_id, p_file_name, p_mapping, p_counts, p_fournisseurs) → { import_id, fournisseurs:
[{ nom, supplier_id, cree }] }` (`p_fournisseurs = [{ nom, supplier_id | null }]` : un id doit être un fournisseur de
l'org, `supplier_not_in_org` sinon ; null crée le fournisseur au nom écrit, actif — un fournisseur qui porte déjà
exactement ce nom est repris, `cree = false`) ; `catalog_items_import_batch(p_import_id, p_rows) → { created, skipped,
lignes_fournisseur }` (1 à 500 lignes au format `CLES_ROW_ARTICLE`, tout ou rien, liste fermée de colonnes, aucune clé
`org_id` lue ; contrôles miroir de `verifierLigneArticle` ; rejeu ⇒ `skipped` ; `code_pris` (référence interne déjà prise,
casse ignorée, y compris dans le lot) ; pour une ligne avec `fournisseur` : `supplier_not_in_org`,
`ligne_fournisseur_existante` si (fournisseur, référence) existe déjà, active ou non — jamais envoyée à l'écrivain ;
article `origin = 'manuel'`, `specs.canonical = { modele_import, ancien_numero }` non vides ; puis un appel à
`supplier_catalog_upsert` par fournisseur, `source_version = 'import-articles_<import_id>'`, `desactiver_absents =
false`, `prix_sans_date = true`, chaque ligne insérée et rattachée à SON article, contrôlé) ; `catalog_items_import_finish
(p_import_id, p_counts)`. Une ligne fournisseur d'un article `stock` / `main_oeuvre` prend la nature `main`.
Codes : `unauthenticated`, `org_admin_required` (42501), `import_not_found` (P0002), `import_closed` (55000),
`rows_invalid`, `row_invalid` (« ligne N : colonne »), `code_pris` et `ligne_fournisseur_existante` (23505, « ligne N »),
`supplier_not_in_org` (42501), `file_name_required`, `rattachement_incomplet` (P0001, filet). Mesuré sur le harnais
(27 000 articles, 31 000 lignes) : lot de 200 dont 100 avec fournisseur 141 à 212 ms.

**`supplier_catalog_upsert` — deux clés facultatives** (sans effet quand elles manquent : relevés inchangés) :
clé de ligne `catalog_item_id` (posée À L'INSERTION seulement, si l'article est de la même org, actif et non fusionné ;
`catalog_item_link_source = 'import'`, valeur ajoutée au CHECK ; sinon ignorée et la ligne suit `catalog_items_ensure`) ;
`p_meta.prix_sans_date` (vraie ⇒ une `purchase_price_at` absente reste NULL à l'insertion au lieu de `now()` ; la mise à
jour d'une ligne existante garde `now()`, donc le relevé suivant date la ligne importée).

### majordhome.client_activities ⭐
Timeline auto-alimentée. 3393 rows (1 event `client_created` par client migré). RLS activé (3 policies).

| Colonne | Type | Nullable | Default | Notes |
|---------|------|----------|---------|-------|
| `id` | uuid | NO | gen_random_uuid() | PK |
| `client_id` | uuid | NO | — | FK → clients |
| `org_id` | uuid | NO | — | FK → organizations |
| `activity_type` | ENUM activity_type | NO | — | 20 valeurs (note, phone_call, email_sent, intervention_completed, etc.) |
| `title` | text | NO | — | |
| `description` | text | YES | — | |
| `reference_type` | text | YES | — | intervention, appointment, equipment, invoice, quote |
| `reference_id` | uuid | YES | — | UUID de l'entité liée |
| `metadata` | jsonb | YES | '{}' | Données complémentaires |
| `created_by` | uuid | YES | — | FK → core.profiles |
| `is_system` | boolean | NO | false | Événement auto vs manuel |
| `is_pinned` | boolean | NO | false | Épinglé en haut |
| `created_at` | timestamptz | NO | now() | |

**Index** : client_id, org_id, activity_type, created_at DESC, reference (type + id)

### majordhome.contracts ⭐
Table contrats d'entretien (1 client = max 1 contrat). RLS activé.

| Colonne | Type | Nullable | Default | Notes |
|---------|------|----------|---------|-------|
| `id` | uuid | NO | gen_random_uuid() | PK |
| `org_id` | uuid | NO | — | FK → core.organizations |
| `client_id` | uuid | NO | — | FK → majordhome.clients (UNIQUE, 1:1) |
| `contract_number` | text | NO | auto (CTR-XXXXX) | Numéro séquentiel unique |
| `status` | ENUM contract_status | NO | 'active' | active, pending, expired, cancelled |
| `frequency` | ENUM contract_frequency | YES | 'annuel' | mensuel, trimestriel, semestriel, annuel, biannuel |
| `start_date` | date | YES | — | |
| `end_date` | date | YES | — | |
| `renewal_date` | date | YES | — | |
| `next_maintenance_date` | date | YES | — | |
| `amount` | numeric(10,2) | YES | — | Montant du contrat |
| `notes` | text | YES | — | |
| `created_at` | timestamptz | NO | now() | |
| `updated_at` | timestamptz | NO | now() | |

**Index** : org_id, client_id (unique), status
**Séquence** : `majordhome.contract_number_seq` → format CTR-XXXXX (trigger `set_contract_number`)

### majordhome.contract_equipments
Table pivot contrats ↔ équipements. Un contrat couvre N équipements.

| Colonne | Type | Nullable | Default | Notes |
|---------|------|----------|---------|-------|
| `id` | uuid | NO | gen_random_uuid() | PK |
| `contract_id` | uuid | NO | — | FK → contracts (ON DELETE CASCADE) |
| `equipment_id` | uuid | NO | — | FK → equipments (ON DELETE CASCADE) |
| `created_at` | timestamptz | NO | now() | |

**Contrainte unique** : (contract_id, equipment_id)

### majordhome.maintenance_visits
Table visites de maintenance annuelles. 493 rows. Upsert sur (contract_id, visit_year).

| Colonne | Type | Nullable | Default | Notes |
|---------|------|----------|---------|-------|
| `id` | uuid | NO | gen_random_uuid() | PK |
| `contract_id` | uuid | YES | — | FK → contracts (ON DELETE CASCADE). Nouvelles visites utilisent cette colonne. |
| `legacy_contract_id_int` | integer | YES | — | Ancien FK integer vers pending_contracts (conservé pour audit, 493 rows legacy) |
| `org_id` | uuid | YES | — | FK → core.organizations |
| `visit_year` | integer | NO | — | Année de la visite |
| `visit_date` | date | YES | — | Date effective |
| `status` | text | YES | 'pending' | completed, pending, skipped, cancelled |
| `technician_id` | uuid | YES | — | FK → auth.users |
| `technician_name` | text | YES | — | |
| `notes` | text | YES | — | |
| `created_by` | uuid | YES | — | FK → auth.users |
| `created_at` | timestamptz | NO | now() | |
| `updated_at` | timestamptz | NO | now() | |

**Contrainte unique** : (contract_id, visit_year)
**Index** : contract_id, org_id

### Vue majordhome_contracts — Colonnes enrichies (JOIN clients)
La vue `public.majordhome_contracts` inclut toutes les colonnes de `contracts` plus des colonnes client JOINées :
```sql
-- Colonnes ajoutées par le JOIN
cl.display_name AS client_name,
cl.address AS client_address,
cl.postal_code AS client_postal_code,
cl.city AS client_city,
cl.phone AS client_phone,
cl.email AS client_email,
cl.project_id AS client_project_id
```

### Vue majordhome_clients — Colonne calculée has_active_contract
La vue `public.majordhome_clients` inclut une colonne calculée :
```sql
EXISTS (SELECT 1 FROM majordhome.contracts c WHERE c.client_id = clients.id AND c.status = 'active') AS has_active_contract
```

---

## Tables majordhome — Équipements & Interventions

### majordhome.equipments
897 rows. RLS activé. Parc équipements CVC des clients.

| Colonne clé | Type | Notes |
|-------------|------|-------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → core.projects (⚠️ pas clients.id) |
| `category_id` | uuid → equipment_categories | Catégorie du **référentiel de l'org** (2026-09). Dérivée du type par le trigger `equipments_sync_category` quand `equipment_type_id` est renseigné ; portée directement sinon ; NULL = non catégorisé. Invariant : typé ⇒ catégorie du type |
| `equipment_type_id` | uuid → pricing_equipment_types | Type précis (prix, durée d'entretien, compétence requise). 353 équipements Mayer sans type au 2026-09-12 |
| ~~`category`~~ | ~~ENUM equipment_category~~ | **Supprimé par M2 (20260920_1)** — enum figé remplacé par `equipment_categories` (M1 20260913_1 l'alimentait encore par trigger pendant la transition) |
| `brand`, `model`, `serial_number` | text | Identité équipement |
| `install_date` | date | |
| `warranty_end_date` | date | |
| `maintenance_frequency_months` | int | Default 12 |
| `last_maintenance_date` | date | |
| `next_maintenance_due` | date | |
| `contract_type`, `contract_tarif`, `contract_start_date`, `contract_status` | mixed | Contrat entretien |
| `status` | ENUM equipment_status | active, maintenance_due, under_repair, decommissioned |
| `notes` | text | |

### majordhome.equipment_documents
Documents du **modèle** d'appareil (notice technique, vue éclatée, autre), partagés par tous les équipements de l'org de même marque + modèle (migration `20261028_5`, 2026-10-28). Déposés depuis la carte équipement de la fiche client, visibles sur toutes les fiches qui ont le même appareil.

| Colonne clé | Type | Notes |
|-------------|------|-------|
| `org_id` | uuid → core.organizations | Org CORE |
| `brand`, `model` | text | Tels que saisis sur l'équipement d'origine |
| `brand_key`, `model_key` | text | Dérivées par trigger de `majordhome.equipment_model_key(text)` (minuscules, sans accents, `[a-z0-9]`, placeholders « À renseigner » / « Inconnu » / « NC » ⇒ NULL ⇒ dépôt refusé `22023`). **Source unique** de la normalisation : le front ne calcule jamais de clé |
| `document_type` | text | `notice` \| `vue_eclatee` \| `autre` |
| `label`, `file_name`, `storage_path` | text | Bucket `product-documents`, chemin `${orgId}/equipment-models/…` (CHECK) |

RLS : lecture tout membre ; INSERT/UPDATE `role_can(org, 'clients', 'edit')` ; DELETE `role_can(org, 'clients', 'delete')` (org_admin seul). Vues : `majordhome_equipment_documents` (miroir updatable, écriture front) et `majordhome_equipment_model_documents` (lecture par `equipment_id`, jointure par clés + `project_org_id`). Service `equipmentDocuments.service.js`, hook `useEquipmentDocuments.js`, UI `EquipmentDocumentsSection` (carte équipement).

### majordhome.equipment_models — référentiel des appareils installés (2026-11-11 → 12)
Modèles d'appareil : relevés chez le fabricant (470 Invicta), trouvés par la recherche web et validés sur le terrain, ou créés depuis un article (migrations `20261111_1`, `20261112_4/_5`). Aucune écriture `authenticated` : RPC seulement.

| Colonne clé | Type | Notes |
|-------------|------|-------|
| `org_id` | uuid → core.organizations | Org CORE |
| `brand`, `reference`, `model_name`, `name` | text | `brand_key` / `reference_key` / `model_name_key` dérivées par trigger (`equipment_model_key`) |
| `source_id` | text | Identité : id du site fabricant, `web:<uuid>` ou `catalogue:<id article>` ; unique `(org_id, brand_key, source_id)` |
| `origin` | text | `releve_fabricant` \| `web` \| `catalogue` |
| `review_status` | text | `controle` \| `a_controler` (file de contrôle org_admin) |
| `catalog_item_id` | uuid → catalog_items | Facultatif, même org (trigger) |
| `equipment_type_id` | uuid → pricing_equipment_types | Facultatif, même org |
| `specs`, `source_urls` | jsonb | Caractéristiques lues ; pages sources de la recherche web |
| `created_by`, `reviewed_by`, `reviewed_at` | | Traçabilité création / contrôle |
| `merged_into` | uuid → equipment_models | Fiche absorbée par une fusion (inactive, hors recherches) |

Vues : `majordhome_equipment_models` (+ `catalog_source_product_id`), `majordhome_equipment_models_a_controler` (+ `nb_equipements`, `clients`, `created_by_name`). Tables liées : `equipment_model_parts` (nomenclature), `equipment_brand_refs` (marques de référence par org, MAJUSCULES), `equipment_enrich_quotas` (recherches web par utilisateur et par jour). `equipments.metadata.saisie_origine` garde la saisie d'avant rattachement.

### majordhome.interventions
2411 rows. RLS activé. Historique interventions techniciens + interventions chantier (Sprint 6).

| Colonne clé | Type | Notes |
|-------------|------|-------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → core.projects |
| `equipment_id` | uuid | FK → equipments (nullable) |
| `lead_id` | uuid | FK → leads (nullable, Sprint 6) — lien chantier |
| `parent_id` | uuid | FK → interventions self (nullable, Sprint 6) — slots enfants |
| `intervention_type` | ENUM | maintenance, repair, installation, diagnostic, urgent |
| `scheduled_date` | date | |
| `slot_date` | date | Date du slot (Sprint 6) |
| `slot_start_time` | time | Heure début slot (Sprint 6) |
| `slot_end_time` | time | Heure fin slot (Sprint 6) |
| `slot_notes` | text | Notes du slot (Sprint 6) |
| `technician_id` | uuid | FK → auth.users |
| `technician_name` | text | |
| `status` | ENUM | scheduled, in_progress, completed, cancelled, no_show |
| `report_notes`, `work_performed` | text | Rapport |
| `parts_replaced` | jsonb | [] |
| `photo_before_url`, `photo_after_url` | text | |
| `signature_url` | text | Signature client |
| `duration_minutes` | int | |

**Index Sprint 6** : `idx_interventions_parent_id` (parent_id), `idx_interventions_lead_id` (lead_id)

---

## Tables majordhome — Planning

### majordhome.appointments
0 rows. RLS activé avec 4 policies (SELECT/INSERT/UPDATE/DELETE org_member). 51 colonnes.

| Colonne clé | Type | Notes |
|-------------|------|-------|
| `id` | uuid | PK |
| `org_id` | uuid | FK → majordhome.organizations |
| `lead_id` | uuid | FK nullable → majordhome.leads (lien pipeline → planning) |
| `client_id` | uuid | FK nullable → majordhome.clients (lien direct client) |
| `client_name`, `client_phone`, `client_email` | text | Coordonnées dénormalisées |
| `address`, `postal_code`, `city` | text | Lieu |
| `scheduled_date` | date | |
| `scheduled_start`, `scheduled_end` | time | |
| `duration_minutes` | int | Default 60 |
| `appointment_type` | text | Default 'intervention' |
| `status` | text | Default 'scheduled' |
| `google_event_id`, `google_calendar_id`, `google_synced_at` | text/timestamptz | Sync Google Calendar |
| `slack_message_ts`, `slack_channel_id` | text | Notifications Slack |
| `is_recurring`, `recurrence_rule`, `parent_appointment_id` | mixed | Récurrence |

### majordhome.appointment_technicians
Table pivot appointments ↔ team_members.
- `appointment_id` → appointments, `technician_id` → team_members
- `google_event_id`, `notified`, `confirmed`, `actual_start/end_time`

### majordhome.intervention_technicians
Table pivot interventions ↔ team_members (Sprint 6 Chantiers).
- `id` (uuid, PK)
- `intervention_id` (uuid, FK → interventions ON DELETE CASCADE)
- `technician_id` (uuid, FK → team_members ON DELETE CASCADE)
- `created_at` (timestamptz)
- Contrainte UNIQUE (intervention_id, technician_id)
- RLS activé, 1 policy (`allow_authenticated`)

### majordhome.team_members
7 rows (2026-09). Membres de l'organisation côté planning (⚠️ org **majordhome**, pas l'org core).
- `org_id`, `first_name`, `last_name`, `display_name` (generated)
- `role` (default 'technician') ; ~~`specialties`~~ (text[]) **supprimée par M2 (20260920_1)** → compétences dans `team_member_skills`
- `daily_work_minutes`, `include_in_routing` (tournées, 2026-08-29)
- `calendar_color`, `google_calendar_id`, `google_calendar_email`
- `default_availability` (jsonb) — horaires par jour
- `slack_user_id`

---

## Tables majordhome — Pipeline

### majordhome.leads
27 rows. Pipeline CRM + Chantiers post-vente.
- 30+ colonnes : identité, contact, adresse, source_id, status_id, assigned_user_id, project_id, client_id
- `order_amount_ht`, `estimated_revenue`, `probability` (0-100)
- `next_action`, `next_action_date`, `lost_reason`
- `appointment_id` uuid FK nullable → majordhome.appointments (lien retour RDV planifié)
- `appointment_date`, `quote_sent_date`, `won_date` (dates pipeline)
- `external_id/source/data` (intégrations N8N)
- **Chantiers (2026-09-30)** : un chantier n'est plus une colonne du lead mais une ligne de `majordhome.chantiers` (1 lead → N chantiers, 1 devis validé → 1 chantier) — cf. § majordhome.chantiers ci-dessous. Les colonnes chantier de `leads` (`chantier_status`, `equipment_order_status`, `materials_order_status`, `estimated_date`, `planification_date`, `chantier_notes`, `pv_reception_path`, `planned_team_size`, `planned_days`) sont **legacy : plus écrites par le front ni lues par la vue, contraction (DROP) à venir**.

### majordhome.chantiers (2026-09-30)
Migrations `20260930_16` (entité, vues, trigger), `_17` (RPC), `_18` (`lead_merge`). Spec : `docs/superpowers/specs/2026-09-30-chantier-entite-par-devis-design.md`.
- Colonnes : `id`, `org_id` (FK `core.organizations`), `lead_id` NOT NULL (FK `leads` ON DELETE CASCADE), `client_id` (FK SET NULL), `label` (objet du devis fondateur, éditable), `chantier_status` NOT NULL (CHECK gagne, commande_a_faire, commande_recue, planification, realise, facture), `equipment_order_status` / `materials_order_status` (na, commande, recu), `estimated_date`, `planification_date`, `won_date`, `chantier_notes`, `pv_reception_path`, `planned_team_size` (1-20), `planned_days` (1-60), `equipment_type_id` (FK `pricing_equipment_types`), `sort_order`, `created_at`, `updated_at`.
- RLS : SELECT membres de l'org ; UPDATE via `role_can(org_id, 'chantiers', 'edit_own')` ou `role_can(org_id, 'planning', 'create')`, puis le déclencheur `aa_chantiers_garde_droits` juge la ligne (les siens, colonnes permises, `20270108_2`) ; aucune policy INSERT / DELETE pour `authenticated` (création par trigger ou RPC, suppression par RPC). `GRANT SELECT` à `service_role`. Mouchard : `trg_audit_chantiers`.
- Colonnes de rattachement : `lead_pennylane_quotes.chantier_id` (NULL = devis rattaché au lead mais à aucun chantier), `appointments.chantier_id` (RDV `installation` ; `lead_id` reste renseigné), `chantier_line_receptions.chantier_id` (FK CASCADE, réécrit depuis l'id du lead).
- Vues : `majordhome.chantier_quote_stats` (par chantier, via `quote_status_bucket()`, jamais d'allowlist recopiée ; devis Pennylane rattachés, et depuis `20270105_1` le devis Arpet accepté d'un lead sans devis Pennylane) ; `public.majordhome_chantiers` (lecture, **`id` = id du chantier**, + `lead_id`, `label`, `quotes_count`, `is_invoiced`, `lead_chantiers_count`) ; `public.majordhome_chantiers_write` (miroir simple updatable, seule voie d'écriture front) ; `majordhome_appointments.target_invoiced` (branche installation) calculé par chantier.
- Trigger `majordhome.chantier_ensure_for_quote()` : un devis qui devient validé sans chantier en crée un et lui rattache le devis (`realise` s'il est déjà facturé — décision Eric 2026-10-01, `20261001_1` —, sinon `gagne`). Même règle pour `chantier_detach` quand tous les devis déplacés sont facturés.
- RPC (SECURITY DEFINER, REVOKE PUBLIC/anon, GRANT authenticated, garde positive `auth.uid()` + `role_can`) : `chantier_ensure_for_lead(p_lead_id)`, `chantier_group(p_target_id, p_source_ids)`, `chantier_detach(p_chantier_id, p_quote_ids, p_appointment_ids, p_move_planned_order, p_label)`, `chantier_delete(p_chantier_id)` (refuse si devis validé, RDV actif ou PV).
- `lead_merge` re-parente les chantiers du lead absorbé ; `lead_hard_delete` les purge par cascade FK.

### majordhome.sources (8 rows)
id, name, description, color, is_active

### majordhome.statuses (8 rows)
id, label (unique), display_order, color, is_final, is_won

### majordhome.lead_activities
Historique activités leads (status_change, note, etc.) — **déclaratif** : écrit par le front, `user_id` fourni dans le payload. Pour prouver un auteur, voir `audit_log`.

### majordhome.audit_log ⭐ (2026-09-16, mouchard)
Journal **append-only** des écritures sur `leads` et `appointments`, alimenté par le trigger générique `majordhome.audit_row_change()` (SECURITY DEFINER, seul écrivain). Colonnes : `org_id` (org CORE normalisée), `table_name`, `record_id`, `lead_id`, `action` (INSERT/UPDATE/DELETE), `changed_fields[]`, `old_values` / `new_values` (champs modifiés seulement), `changed_by` (= `auth.uid()` serveur, NULL = automatisation), `changed_by_role`, `source` (RPC / vue racine extraite de `current_query()`), `changed_at`. Pas de FK vers l'entité (survit au hard delete). RLS SELECT membres org ; aucun droit d'écriture. Vue : `public.majordhome_audit_log` (security_invoker, + `changed_by_name`). Spec : `docs/superpowers/specs/2026-09-16-mouchard-audit-log-design.md`.

### majordhome.monthly_source_costs
Coûts pub mensuels par source (ROI)

---

## Tables majordhome — Autres

### majordhome.service_requests (0 rows)
Tickets SAV. `project_id`, `equipment_id`, `request_type` (ENUM), `status` (ENUM), `priority` (ENUM)

### majordhome.pending_contracts — ❌ SUPPRIMÉE
Ancienne table contrats legacy importés. Remplacée par `majordhome.contracts` + `majordhome.contract_equipments`.
Les 789 clients qui avaient `has_contract=true` ont été migrés vers la table `contracts`.

### majordhome.home_details (3393 rows)
Details logement. `project_id` (PK), `property_type`, `qr_code_id` (unique), `qr_status`

---

## Tables majordhome — Mailing

### majordhome.mailing_logs
Historique des emails envoyés par campagne. Enrichi par les events Resend webhook.
Colonnes : `id`, `org_id`, `client_id` (nullable), `lead_id` (nullable), `campaign_name`, `subject`, `email_to`, `sent_at`, `status` (sent/failed/delivered/opened/clicked/bounced/complained), `provider_id` (Resend), `error_message`, `delivered_at`, `opened_at`, `clicked_at`, `bounced_at`, `complained_at`, `last_event_at`, `open_count`, `click_count`.
Contrainte `mailing_logs_target_check` : un client ou un prospect est obligatoire, sauf pour la campagne `mensualisation_incident` (récapitulatif envoyé au bureau ; migration `20261225_1`).
Vue : `public.majordhome_mailing_logs`.

### majordhome.mailing_events
Audit log complet des events webhook Resend (1 ligne par event reçu, déduplication via `svix_id` UNIQUE).
Vue : `public.majordhome_mailing_events`.

### majordhome.mail_campaigns ⭐ (2026-04-19)
Campagnes mailing paramétrables — remplace les TEMPLATES en dur dans `Mailing.jsx`.
Colonnes :
- **Identité** : `id` (UUID), `org_id`, `key` (TEXT, UNIQUE per org), `label`, `subject`, `preheader`, `html_body`
- **Ciblage** : `tracking_type_value`, `default_segment`, `allowed_segments[]`
- **Carte d'identité éditoriale** : `purpose`, `audience`, `tone`, `trigger_description`, `notes`
- **Structure** : `blocks` JSONB (contient `{ brief: "..." }` pour regénération IA)
- **Gestion** : `is_archived`, `created_at`, `created_by`, `updated_at`
- Trigger `trg_mail_campaigns_updated_at` met à jour `updated_at` automatiquement
- RLS : 4 policies (select/insert/update/delete) via `core.organization_members` + service_role bypass

Vue : `public.majordhome_mail_campaigns`.
Seed initial : 9 campagnes (mail_a à mail_i_newsletter) appliqué le 2026-04-19.

---

## Migrations appliquées (Arpet)

| Version | Nom | Date |
|---------|-----|------|
| 20260220034135 | create_clients_table | 2026-02-20 |
| 20260220034204 | create_client_activities_table | 2026-02-20 |
| 20260220034224 | migrate_clients_from_projects | 2026-02-20 |
| 20260220034238 | create_clients_public_view | 2026-02-20 |
| ... | client_category + is_archived | 2026-02-22 |
| ... | prepare_contracts_drop_view_and_columns | 2026-02-23 |
| ... | create_contracts_views_rls_and_client_view | 2026-02-23 |
| ... | enrich_contracts_view_with_client_info | 2026-02-23 |
| ... | fix_maintenance_visits_contract_id_to_uuid | 2026-02-23 |
| ... | create_maintenance_visits_view | 2026-02-23 |
| ... | add_chantier_columns_to_leads | 2026-03-10 |
| ... | add_intervention_chantier_columns | 2026-03-10 |
| ... | create_chantier_views | 2026-03-10 |
| ... | add_planification_date_to_leads | 2026-03-10 |
| ... | mail_campaigns_schema | 2026-04-19 |

## Notes RLS

### Tables avec RLS + policies ✅
- `majordhome.clients` (4 policies : select, insert, update, delete via org_members)
- `majordhome.client_activities` (3 policies : select, insert, update via org_members)
- `majordhome.equipments`, `majordhome.interventions`
- `majordhome.leads`, `majordhome.sources`, `majordhome.statuses`

### Tables avec RLS SANS policies ⚠️
- `majordhome.appointments` — à traiter Sprint 2
- `majordhome.team_members` — à traiter Sprint 2
- `majordhome.organizations`

### Tables SANS RLS ❌
- `majordhome.service_requests`, `majordhome.conversations`, `majordhome.messages`
- `majordhome.home_details`, `majordhome.dpe_data`, `majordhome.project_access`
- `majordhome.appointment_technicians`, `majordhome.user_profiles`

## Référentiel équipements par organisation (2026-09-12)

Spec : `docs/superpowers/specs/2026-09-12-referentiel-equipements-tarifs-competences-design.md`. Deux niveaux : **catégorie → type**. Migrations `20260913_1` (expansion) puis `20260920_1` (contraction), répétées sur cluster local (`scripts/migration-rehearsal/`).

### majordhome.equipment_categories
Par org (org core). RLS : SELECT membre, écriture org_admin (vue updatable `majordhome_equipment_categories`).

| Colonne | Type | Notes |
|---|---|---|
| `id` | uuid | PK ; `UNIQUE (id, org_id)` cible de la FK composite des types |
| `org_id` | uuid | FK → core.organizations CASCADE |
| `code` | text | `^[a-z0-9_]+$`, UNIQUE (org_id, code), **immuable** (trigger) : `certificats.equipement_type` désigne par code |
| `label`, `sort_order`, `is_active` | | libellé et ordre libres par org |
| `certificate_profile` | text | liste fermée : combustion_bois · combustion_fossile · pac · ecs_thermo · ecs · aeraulique · generique — gabarit du wizard certificat (`SECTIONS_PAR_PROFIL`) |
| `default_vat_rate` | numeric(4,2) | TVA par défaut du certificat |

Semis Mayer (M1, dérivé des données) : poele · chaudiere_bois · pac_air_air · pac_air_eau · climatisation · chauffe_eau_thermo · energie (7).

### majordhome.pricing_equipment_types (= référentiel des types, nom conservé)
- `category_id uuid NOT NULL`, FK **composite** `(category_id, org_id) → equipment_categories(id, org_id)` (même org garanti).
- `category` (text NOT NULL) = **code de catégorie dénormalisé** par trigger `pricing_equipment_types_sync_category_code`, jamais écrit par l'app (ex-famille tarifaire ; 4 vues l'exposent en `equipment_type_category`, zéro lecteur).
- ~~`equipment_category`~~ supprimée par M2.

### majordhome.team_member_skills
Compétences cochées comme des droits : 1 ligne = ce membre couvre ce type pour ce rôle. **Aucune ligne pour un rôle = jamais proposé** (fin du « vide = polyvalent »).

| Colonne | Type | Notes |
|---|---|---|
| `team_member_id` | uuid | FK → team_members CASCADE (org majordhome) |
| `equipment_type_id` | uuid | FK → pricing_equipment_types CASCADE (org core) — cohérence d'org vérifiée par la RPC |
| `role` | text | CHECK ∈ {entretien, pose} (`SKILL_ROLES`, `src/lib/tournee/competences.js`) |

PK (team_member_id, equipment_type_id, role). RLS SELECT membre de l'org ; **aucune policy d'écriture** : RPC `public.team_member_set_skills(p_team_member_id, p_role, p_equipment_type_ids uuid[])` (SECURITY DEFINER, org_admin, remplacement atomique, type hors org → 23514). Vue `majordhome_team_member_skills`. Semis M1 : techniciens actifs × types actifs × 2 rôles (Mayer 84).

## Lien MonsieurDPE (2026-11-11)

Migration `20261112_1_dpe_report_accesses.sql`, assertions `scripts/migration-rehearsal/assert-dpe-report-accesses.sql`.

### majordhome.dpe_report_accesses
Accès au rapport complet MonsieurDPE émis depuis la fiche client. Une ligne par `(org_id, dpe_number)` ; `org_id` = organisation **CORE** (comme `clients.org_id`).

| Colonne | Type | Note |
|---|---|---|
| id | uuid PK | |
| org_id | uuid NOT NULL | FK `core.organizations` |
| client_id | uuid | FK `majordhome.clients` ON DELETE SET NULL |
| dpe_number | text NOT NULL | 13 caractères alphanumériques (CHECK) |
| token | text NOT NULL | jeton rendu par la porte partenaire MonsieurDPE |
| report_url | text NOT NULL | lien du rapport complet, transmissible au client |
| issued_by | uuid | utilisateur qui a déclenché l'émission |
| issued_at | timestamptz | |

- RLS : SELECT = membre de l'organisation. **Aucune policy d'écriture** ; `authenticated` n'a que SELECT.
- Vue `public.majordhome_dpe_report_accesses` (`security_invoker=true`, lecture seule).
- Écriture : `public.dpe_report_access_record(p_org_id, p_client_id, p_dpe_number, p_token, p_report_url, p_issued_by)` — SECURITY DEFINER, **service_role seul** (elle prend `org_id` en paramètre), appelée par l'edge function `dpe-lien`. Refuse un client d'une autre organisation.
- Côté MonsieurDPE (projet `odspcxgafcqxjzrarsqf`, dépôt `C:\Dev\DPE`) : la trace jumelle est `dpe.acces_partenaire`.

### majordhome.client_dpe (2026-11-12)
Le DPE rattaché à chaque client (corpus MonsieurDPE) et la carte du logement. Migration `20261112_2_client_dpe.sql`, assertions `assert-client-dpe.sql`. Une ligne par client (`UNIQUE(client_id)`), `org_id` = org CORE.

- `dpe_number`, `origine` (`auto` | `choisi` | `saisi`), `etat` (`rattache` | `candidats` | `aucun_dpe` | `adresse_non_trouvee` | `detache` | `erreur`), `adresse_tentee` (normalisée par `adresseNormalisee`), `tente_le`, `candidats` jsonb, `ecartes` text[] (« Ce n'est pas le bon »), `voisinage`.
- Colonnes filtrables (prospection) : `etiquette_dpe`, `etiquette_ges`, `energie_chauffage`, `generateur_chauffage`, `surface`, `periode_construction`, `date_dpe`, `rapport_complet` ; carte complète `carte` jsonb (`src/lib/dpeCorpus.js::mapCorpusDossier`) + `version_carte`, `lu_le`.
- RLS : SELECT membre ; aucune écriture `authenticated`. Vue `public.majordhome_client_dpe` (`security_invoker`, lecture seule).
- Écriture : `public.client_dpe_record(p_org_id, p_client_id, p_action, p_patch, p_user)` (service_role seul) — actions `tentative` | `choisir` | `actualiser` | `detacher` ; tient `clients.dpe_number` dans la même transaction ; refuse `client_dpe_saisi_protege` (un numéro humain n'est jamais remplacé par l'auto) et `client_dpe_numero_ecarte`.
