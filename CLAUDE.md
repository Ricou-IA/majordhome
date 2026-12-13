# CLAUDE.md - Majord'home Module Artisan

> **Consolidation multi-tenant** (onboarding d'une 2ᵉ entreprise sur la même instance Supabase) — hardening Sem 0 quasi terminé. Détails : `docs/AUDIT_PRE_ONBOARDING_2026-05-20.md`.
> **Référence par domaine** : `docs/DATABASE.md`, `docs/COMPONENTS.md`, `docs/SPRINT_LOG.md`, `docs/MODULE_*.md`, et **`docs/regles/`** : les règles de chaque module, à lire avant d'y toucher (index en bas de ce fichier). Historique des modifs : git.

## Posture de travail (à chaque tâche)
1. **Réfléchir avant de coder** — énoncer les hypothèses, ne pas deviner. Si le code peut répondre (caller, export, convention existante), le lire d'abord.
2. **Simplicité d'abord** — minimum de code, zéro abstraction spéculative.
3. **Chirurgical** — toucher seulement ce qui sert l'objectif. Le nettoyage adjacent se **signale** (spawn_task / note de fin), il ne s'embarque pas dans le commit.
4. **Objectif défini puis vérifié** — critère de succès AVANT de commencer ; boucler jusqu'à preuve (build / lint / test), pas avant, pas après.
5. **Surfacer les conflits, jamais les moyenner** — 2 patterns dans le code ? on en choisit un et on le dit.
6. **Échouer fort** — « terminé » avec 14% sauté en silence = le pire bug. Surfacer l'incertitude et ce qui a été ignoré (cf. nos gotchas « échec silencieux »).
7. **Checkpoint à chaque étape** — ne pas empiler sur un état cassé ; repartir d'un contexte frais quand ça tourne en rond, ne pas re-litiger une approche rejetée.

## Lancer un /loop
Avant de démarrer un loop auto-rythmé, TOUJOURS définir :
- Critère de succès vérifiable + la commande/check qui le prouve
- Checkpoint : rapport après chaque étape (fait / reste / diff), stop si l'arbitrage appartient à Eric
- Conditions d'arrêt : fini OU bloqué OU ambigu

Pas d'objectif d'output défini → on ne lance pas (le loop s'arrête trop tôt ou tourne sans fin). Objectif gros/multi-étapes → l'écrire dans un plan `docs/superpowers/plans/` et y pointer le loop.
## Projet
Plateforme SaaS métier pour artisans du bâtiment (CVC). CRM, planning, pipeline commercial, outil terrain tablette, carte territoire. Pilote : **Mayer Énergie** (Gaillac, 81). Préparation onboarding 2ème entreprise sur la même instance Supabase.

## Multi-tenant & sécurité

Instance Supabase partagée avec d'autres applications : toute fuite entre organisations est critique. **Avant toute migration, RPC, vue, bucket ou edge : lire `docs/regles/multi-tenant-securite.md`.** L'essentiel :

- Toute mutation filtre par `org_id` explicitement, même sous RLS.
- RPC SECURITY DEFINER : `REVOKE EXECUTE … FROM PUBLIC, anon` aussitôt (`PUBLIC` obligatoire, sinon rien n'est retiré) ; contrôler par `has_function_privilege`, jamais en relisant la migration. `org_id` dans le payload ⇒ `service_role` seul. Une RPC qui prend un `user_id` vérifie que la cible est de l'organisation de l'appelant.
- Une garde autorise positivement : `IF (autorisé) IS NOT TRUE THEN refuser` ; traiter `auth.uid()` NULL.
- Table `majordhome.*` : RLS et policies par org dès la création, `GRANT SELECT … TO service_role` si une vue publique la lit. Vue de `public` : `security_invoker=true` et `REVOKE ALL … FROM PUBLIC, anon`. `anon` n'a aucun droit.
- Storage sous `${orgId}/…` ; clés `localStorage`, caches en mémoire et clés React Query par organisation (ou par utilisateur).
- Jamais `exec_sql` ni de SQL construit côté front ; `.or()` / `.ilike()` avec une saisie ⇒ `escapePostgrestSearchTerm()`.
- Edge : `requireOrgMembership` (`verify_jwt: true`) ou `requireSharedSecret` (`false`) ; lire `{ error }` de chaque écriture.
- Identité, logo, réglages : `core.organizations.settings` par `useOrgSettings()` et `buildCompanyInfo`, repli neutre, jamais une valeur de Mayer ; tout réglage a son écran dans `/settings`.
- Org Mayer : `3c68193e-783b-4aa9-bc0d-fb2ce21e99b1` (core) ≠ org majordhome (`getMajordhomeOrgId()`).

## Stack
- React 18 + Vite 5 + React Router 6
- Supabase (PostgreSQL + Auth + Storage)
- Tailwind CSS 3.4 + Radix UI
- TanStack React Query v5
- FullCalendar 6 (planning)
- Recharts (graphiques)
- Mapbox GL JS + @turf/turf (carte territoire)
- Sonner (toasts), Lucide React (icons)
- N8N (webhooks, automatisations)

## Commandes
```bash
npm run dev               # Dev server (port 5173)
npm run build             # Build production
npm run lint              # ESLint (max-warnings = count actuel, regression guard CI)
npm run lint:errors       # ESLint errors uniquement (--quiet)
npm run audit:dead-code   # Détecte les fichiers sources jamais importés
npm run audit:quality     # lint:errors + audit:dead-code (à lancer avant PR)
```

Tests Node de `audit:quality` : la liste vit dans **`scripts/tests-audit-quality.txt`** (un fichier par ligne, lancée par `scripts/run-tests.mjs`, sans shell) ; un nouveau fichier de test s'y ajoute, jamais sur la ligne de `package.json` (elle dépassait 8191 caractères sous Windows).

**Pre-commit hook actif** (`.githooks/pre-commit`) : lance `npm run lint:errors` avant chaque commit, bloque si une error apparaît. Setup automatique via `npm prepare` (`git config core.hooksPath .githooks`). Bypass d'urgence : `git commit --no-verify`.

**Build Vercel** : un push qui ne touche que `docs/`, `.claude/` ou les `.md` racine ne déclenche pas de build Vercel (`ignoreCommand` dans `vercel.json`). Un fichier `.md` publié sur le site doit rester hors de ces exclusions.

## Conventions qualité

Détail : `docs/regles/conventions-qualite.md` (à lire avant de créer un composant, un écran ou un hook). L'essentiel :

- Composant ≤ 500 lignes et ≤ 10 `useState` ; aucune règle métier dans le JSX : module pur de `src/lib/` avec son test, ou hook. Tailwind seulement.
- Interface : pièces de `src/components/ui/` (`Button`, `PageHeader`, `Card`, `StatusPill`, `EmptyState`, `Combobox`, `DateInput`, `CalqueModal`, `ConfirmDialog`, `MenuActions`). Texte blanc sur `bg-primary-600` ; le cuivre n'est jamais un statut (`toneFor` + `StatusPill`) ; pas de texte sous 11 px ; action destructive dans le menu « … » ; jamais `window.confirm` ; chargement en blocs gris. `scripts/audit-ui.mjs` : un total ne peut que baisser.
- Service : `{ data, error }`, jamais de throw, `{ error }` lu sur chaque écriture, ≤ 700 lignes.
- Hook : clés de `cacheKeys.js` (orgId en premier), `enabled: !!orgId`, `mutationFn` déballée par `unwrapResult()`, `logger` et non `console`.
- Un warning ESLint se corrige tout de suite ; `npm run audit:quality` avant de livrer ; la dette voisine se signale, elle ne s'embarque pas.

## Architecture
```
src/
├── main.jsx                    # Point d'entrée
├── App.jsx                     # Routes
├── lib/                        # supabaseClient, mapbox, territoire-config, serviceHelpers, phoneUtils, constants, deviceViewport
├── contexts/AuthContext.jsx     # Auth + org + rôles
├── pages/                      # Pages publiques (Login, Reset)
├── components/
│   ├── ProtectedRoute.jsx
│   └── ui/                     # Radix UI (button, card, input, tabs, confirm-dialog...)
├── layouts/AppLayout.jsx       # Sidebar + header
├── hooks/pipeline/             # useDashboardFilters (période + sources du Dashboard du pipeline)
├── apps/artisan/
│   ├── routes.jsx              # Routes lazy-loaded (16 routes)
│   ├── pages/                  # Dashboard, Clients, ClientDetail (+ client-detail/Tab*.jsx), Pipeline, Planning, Chantiers, Entretiens, Territoire, InterventionDetail, Settings, Profile, Mailing, GeoGrid
│   └── components/
│       ├── FormFields.jsx      # Composants formulaire partagés (FormField, TextInput, etc.)
│       ├── shared/             # KanbanBoard, SearchBar, LinkedClientCard (composants génériques)
│       ├── clients/            # ClientModal+Tabs (4 onglets: Info/Contrat/Équipements/Historique), ClientCard, EquipmentList, EquipmentFormModal
│       # Note : ClientDetail a 6 onglets : Info/Contrat/Équipements/Interventions/Timeline/Mailings
│       ├── chantiers/          # ChantierKanban, ChantierCard, ChantierModal, ChantierInterventionSection
│       ├── entretiens/         # CreateContractModal+Steps, ContractModal, ContractsList, EntretiensDashboard
│       ├── pipeline/           # LeadModal+FormSections+StatusConfig, LeadKanban
│       │   └── longTerm/       # LongTermTab, LongTermLeadDrawer, MoveToLongTermModal (suivi projets MT-LT, ⚠️ WIP)
│       ├── planning/           # EventModal+FormSections+Confirmations, TechnicianSelect, scheduling/SchedulingAssistant
│       ├── territoire/         # TerritoireMap, MapControls, MapPopup, MapSearch, useMapZones, useTerritoireData
│       └── geogrid/            # ScanTab, KeywordListsPanel, BenchmarksPanel, BenchmarkLauncher, BenchmarkResultTable, ScanConfigPanel, ScanHistory, GeoGridMap, communesService
├── apps/prospection/
│   ├── _shared/
│   │   ├── lib/               # sireneApi, scoringCedants, scoringCommercial
│   │   ├── hooks/             # useSireneSearch
│   │   └── components/        # SearchSireneModal, ProspectTable, ProspectKPIs, ProspectFilters, ProspectDrawer
│   ├── cedants/               # config, CedantsPipeline
│   └── commercial/            # config, CommercialPipeline
└── shared/
    ├── services/               # auth, clients, contracts, chantiers, entretiens, geocoding, territoire, prospects, storage
    └── hooks/                  # cacheKeys, usePaginatedList, useDebounce + useClients, useContracts, useChantiers, useLeads, useAppointments, useProspects, etc.
```

## Aliases (vite.config.js)
`@` → `src/`, `@components`, `@pages`, `@layouts`, `@contexts`, `@lib`, `@services` → `src/shared/services`, `@hooks` → `src/shared/hooks`, `@hooksPipeline` → `src/hooks/pipeline`, `@apps`

## Base de données (Supabase)

Détail et pièges : `docs/regles/base-de-donnees.md` (à lire avant toute migration ou nouvelle lecture), schéma dans `docs/DATABASE.md`. L'essentiel :

- Schémas `core` (profils, organisations), `majordhome` (métier), `public` (vues). Le front lit et écrit par les vues `public.majordhome_*` ; `.schema('majordhome')` renvoie 406. Toujours `.eq('org_id', orgId)` ; `.maybeSingle()` quand zéro ligne est normal.
- Écriture sans vue : RPC SECURITY DEFINER de `public` avec `SET search_path = majordhome, public`. Un lead se modifie par `update_majordhome_lead` (liste de colonnes explicite : une colonne nouvelle s'y ajoute).
- Jamais `MAX() + 1` : la séquence. Lire `{ error }` sur chaque écriture.
- `majordhome_appointments` est un miroir simple : jamais de LATERAL ni d'agrégat, colonne ajoutée en fin de liste.
- Toute table part d'une migration versionnée (`supabase/migrations/`), répétée sur `scripts/migration-rehearsal/` ; un fichier SQL ou une doc ne prouve pas qu'un objet existe (`to_regclass`).
- PostgREST plafonne à 1 000 lignes sans le dire : `fetchAllPages`. Jamais lire une table entière de production d'un coup.
- Jamais `DROP SCHEMA` d'un schéma exposé.

## Rôles & permissions

Détail : `docs/regles/roles-permissions.md` (à lire avant d'ajouter une ressource, une policy ou un rôle). L'essentiel :

- `org_admin` (tout), `team_leader`, commercial, technicien. Écran : `useCanAccess().can(ressource, action)` ; base : `majordhome.role_can(org, ressource, action)`, même verdict.
- Source unique des défauts : `src/lib/permissionsRegistry.js` → défauts en base générés (`gen-app-role-permissions-sql.mjs`), surcharges par organisation, profils maison.
- Supprimer = `org_admin` seul. Nouvelle ressource : registre → défauts régénérés → policies `role_can`, jamais « tout membre ».
- Mesure : `node scripts/permissions-coherence.mjs --env .env.local`.

## Conventions de code

Détail : `docs/regles/conventions-code.md` (services, hooks, edges, utilitaires, pages publiques, affichage à 75 %). L'essentiel :

- Service : `export const xxxService = { async method() {…} }`, helpers de `src/lib/serviceHelpers.js`. Réglages d'org : `useOrgSettings()`, seul canal.
- Edge : helper `_shared/auth.ts` ; un cron annoncé a une entrée `cron.job` réelle ; secrets partagés préfixés `MDH_`.
- Modules purs copiés pour Deno : `npm run sync:tournee-engine`, jamais d'édition des copies de `supabase/functions/_shared/` ; puis redéployer les edges qui les embarquent, sur le oui d'Eric.
- Dates locales, jamais `toISOString()` pour un jour. PDF (react-pdf, Helvetica) : formatters PDF-safe, pas d'espace fine ni de flèche.
- Un artefact remis au client lit les valeurs enregistrées, jamais recalculées.
- Affichage à 75 % sur ordinateur sans zoom : un `px` écrit dans un style en ligne passe par `px(n)`.

## Règles par module → `docs/regles/`

**Avant de toucher à un module, lire sa fiche en entier.** Elle porte les règles qui mordent, les écrivains uniques, les limites connues et l'état de mise en service. **Une nouvelle règle de module s'écrit dans sa fiche, jamais ici** : ce fichier est chargé à chaque session et doit rester court.

- Mailing, e-mails automatiques, séquences, habillage, SMS → `docs/regles/mailing.md`
- Planning, RDV, vignettes, charge, confirmation, imprévus → `docs/regles/planning.md`
- Journal d'audit (qui a modifié quoi), Timeline de la fiche client → `docs/regles/mouchard.md`
- Entretiens : programmation, grands secteurs, certificats, anomalies → `docs/regles/entretiens.md`
- Mensualisation (prélèvements) → `docs/regles/mensualisation.md`
- SAV (kanban, fiche, devis fléché, rapport) et fiche client (onglets, interventions) → `docs/regles/sav.md`
- Tournées, moteur d'entretien, souplesse, auto-RDV → `docs/regles/tournees.md`
- Import des clients depuis un fichier, recherche de clients → `docs/regles/import-clients.md`
- Import des articles depuis un fichier → `docs/regles/import-articles.md`
- Contrats d'entretien : prix, forçage, PDF, signature → `docs/regles/contrats.md`
- Chantiers, pose provisoire, après-vente, PV de réception en ligne → `docs/regles/chantiers.md`
- Fumisterie : métré, plan, DTU, fabricants → `docs/regles/fumisterie.md`
- Catalogue fournisseur, articles, pièces détachées, référentiel des appareils, documents d'équipement → `docs/regles/catalogue-fournisseur.md`
- Climatisation (dimensionnement) → `docs/regles/climatisation.md`
- Devis envoyé au client et accord en ligne → `docs/regles/devis-accord-en-ligne.md`
- Modules de l'offre, activation par entreprise, pages de réglages → `docs/regles/modules-offre.md`
- Devis : familles, chapitres, modèle de document, lignes → `docs/regles/devis-parametrage.md`
- Référentiel des équipements, compétences des techniciens → `docs/regles/referentiel-equipements.md`
- Tarification (zones, tarifs, remises) → `docs/regles/tarification.md`
- Réglages de l'organisation, identité, liaison HésiaSun → `docs/regles/reglages-organisation.md`
- Mémos vocaux (PWA terrain) → `docs/regles/voice.md`
- GeoGrid (suivi SEO local) → `docs/regles/geogrid.md`
- Search Console → `docs/regles/search-console.md`
- Pennylane : devis, miroir local, lecture unique des devis, facture d'entretien → `docs/regles/pennylane.md`
- Facturation émise par Majord'home (hub), avoir, envoi par e-mail → `docs/regles/facturation-hub.md`
- Dashboard du pipeline → `docs/regles/pipeline-dashboard.md`
- Page d'accueil, menu, barre du bas, recherche globale, kanbans sur téléphone → `docs/regles/accueil-navigation.md`
- Appels sortants → `docs/regles/appels-sortants.md`
- Solaire (calculateur photovoltaïque) → `docs/regles/solaire.md`
- Thermique (déperditions, PAC) → `docs/regles/thermique.md`
- MonsieurDPE (bloc Logement de la fiche client) → `docs/regles/monsieurdpe.md`
- DPE publics de l'ADEME (repli du bloc Logement) → `docs/regles/investigation-batiment.md`
- Meta Ads → `docs/regles/meta-ads.md`
- Maintenance (tâches récurrentes, borne d'atelier) → `docs/regles/maintenance.md`
- Webshop → `docs/regles/webshop.md`
- Assistant pièces (Hermes, « Trouver une pièce ») → `docs/regles/assistant-pieces.md`
- Base de pièces (catalogues des marchands relevés) → `docs/regles/base-pieces.md`
- Socle IA, crédits, « Demander à la notice » → `docs/regles/socle-ia-notice.md`
- Documents (RAG) : ingestion, recherche, dépôt, bibliothèque, Batipedia → `docs/regles/documents-rag.md`
- Étiquetage des documents, référence commune des appareils, enrichissement, maillage → `docs/regles/etiquetage-reference-commune.md`
- « Demander à la documentation » → `docs/regles/interroger-documentation.md`
- Assistant IA (explorer la base) → `docs/regles/assistant-ia.md`
- Aspirateur de sites fournisseurs → `docs/regles/aspirateur-fournisseurs.md`
- Chantier Gaillac (provisoire) → `docs/regles/chantier-gaillac.md`
- Ouverture à une 2ᵉ entité (Cimaj) : fait, reste à faire → `docs/regles/ouverture-cimaj.md`

## Plan de Développement
| Sprint | Titre | Statut |
|--------|-------|--------|
| 0-5b | Auth, CRM, Planning, Terrain, Pipeline, Entretiens, Territoire | ✅ FAIT |
| 6 | Chantiers (Kanban post-vente, commandes, planification) + Dashboard réel + Planning multi-select | ✅ FAIT |
| 7 | Droits & Accès (permissions granulaires par rôle) | ✅ FAIT |
| P | Prospection (Cédants + Commercial, Screener SIRENE, Pipeline, Drawer) | ✅ FAIT |
| M | Mailing (Configurateur campagnes, mailing_logs, onglet Mailings fiche client) | ✅ FAIT |
| **Sem 0** | **Hardening DB pré-onboarding 2ème entreprise (cf. `docs/AUDIT_PRE_ONBOARDING_2026-05-20.md`)** | **✅ ~97% (2026-05-21)** |
| **Sem 3** | **Branding multi-tenant (P0.13-P0.20 — settings org, PDFs paramétrés, edges multi-tenant)** | **✅ FAIT (2026-05-21)** |
| 8 | Portail Client | ⬜ À FAIRE |
| 9 | Intégration Pennylane (devis/factures) | 🔧 EN COURS (proxy hardened P0.3, lignes libres + ledger_account livrés) |
| 10 | N8N Avancé (Facebook Ads, Slack bidirectionnel) | ⬜ À FAIRE |
