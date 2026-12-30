# CLAUDE.md - Arpet

> Ce fichier est chargé à chaque session : il ne garde que ce qui sert à toute tâche. Le détail vit dans **`docs/regles/`** (une fiche par sujet, index en bas, à lire avant d'y toucher), le schéma dans `docs/DATABASE.md`, l'historique dans git.

## Projet
Logiciel métier en ligne pour les artisans du bâtiment (chauffage, climatisation, solaire) : clients, pipeline, devis, planning, chantiers, entretiens, SAV, tournées, territoire, e-mails, documentation technique et IA. **Le produit s'appelle Arpet, partout** : écrans, e-mails, commentaires, documents, noms nouveaux. « Majord'home » n'existe plus (Eric, 2026-12-22) : ne jamais le réécrire. `majordhome` ne subsiste que comme identifiant technique (schéma et vues de la base, `app_id`, `getMajordhomeOrgId`, clé de session, dossier du dépôt, ancienne adresse redirigée) : on l'emploie tel quel là où il existe, on ne crée rien de nouveau hors base avec ce nom.
- Pilote : **Mayer Énergie** (Gaillac, 81). D'autres entreprises sont sur la même instance : aucune valeur propre à Mayer dans le code.
- Cap : améliorer l'interface, puis commercialiser par modules (`docs/CADRE_UI_COMMERCIALISATION.md`).
- `main` = production : un push déploie le site par Vercel. Migrations et edges se déploient à part ; une edge, un secret ou une migration en production se fait sur le oui d'Eric.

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
React 18, Vite 5, React Router 6, TanStack React Query 5, Tailwind 3.4, Radix UI, Supabase (PostgreSQL, Auth, Storage, edges Deno), FullCalendar 6, Mapbox GL + Turf, Recharts, react-pdf, Sonner, Lucide. Quelques automatisations restent dans N8N, en sortie progressive vers des edges.

## Commandes
```bash
npm run dev               # serveur local (5173)
npm run build             # build de production
npm run lint              # ESLint, zéro avertissement admis
npm run audit:quality     # lint, tests, code mort, droits, interface : à lancer avant de livrer
npm run sync:tournee-engine   # recopie les modules purs pour les edges
```

- Un nouveau test Node s'ajoute à **`scripts/tests-audit-quality.txt`** (un fichier par ligne), jamais à la ligne de `package.json`. Les tests de `scripts/ia/`, `scripts/documents/` et `scripts/assistant/` sont pris d'office.
- Le crochet `.githooks/pre-commit` lance `lint:errors` (posé par `npm prepare`).
- Un push limité à `docs/`, `.claude/` ou aux `.md` racine ne construit pas le site (`ignoreCommand` de `vercel.json`).

## Conventions qualité

Détail : `docs/regles/conventions-qualite.md` (à lire avant de créer un composant, un écran ou un hook). L'essentiel :

- Composant ≤ 500 lignes et ≤ 10 `useState` ; aucune règle métier dans le JSX : module pur de `src/lib/` avec son test, ou hook. Tailwind seulement.
- Interface : pièces de `src/components/ui/` (`Button`, `PageHeader`, `Card`, `StatusPill`, `EmptyState`, `Combobox`, `DateInput`, `CalqueModal`, `SidePanel`, `ConfirmDialog`, `MenuActions`) ; petite fenêtre de qualification = `FenetreQualification`, dépôt d'un fichier = `DepotFichier` (`components/shared/`). Texte blanc sur `bg-primary-600` ; le cuivre n'est jamais un statut (`toneFor` + `StatusPill`) ; pas de texte sous 11 px ; action destructive dans le menu « … » ; jamais `window.confirm` ; chargement en blocs gris. `scripts/audit-ui.mjs` : un total ne peut que baisser.
- Service : `{ data, error }`, jamais de throw, `{ error }` lu sur chaque écriture, ≤ 700 lignes.
- Hook : clés de `cacheKeys.js` (orgId en premier), `enabled: !!orgId`, `mutationFn` déballée par `unwrapResult()`, `logger` et non `console`.
- Un warning ESLint se corrige tout de suite ; `npm run audit:quality` avant de livrer ; la dette voisine se signale, elle ne s'embarque pas.

## Architecture
```
src/
├── App.jsx, main.jsx, layouts/     routes publiques, coquille, menu
├── contexts/AuthContext.jsx        session, organisation, rôles
├── components/ui/                  boîte commune de l'interface (toute l'app)
├── apps/
│   ├── artisan/                    l'application : routes.jsx, pages/, components/<domaine>/, components/shared/
│   └── solaire, thermique, clim, prospection, maintenance, voice, client, chantier-gaillac
├── shared/services/                accès à Supabase, un service par domaine
├── shared/hooks/                   React Query au-dessus des services, cacheKeys.js
└── lib/                            règles métier pures, testées par scripts/*.test.mjs
supabase/functions/                 edges ; _shared/ contient des copies générées de src/lib
supabase/migrations/                migrations versionnées
```
Sens unique : page → composant → hook → service → Supabase ; la règle métier est dans `src/lib/`. Une page de réglages vit dans `pages/settings/`, ses morceaux dans le dossier du même nom. Le découpage de l'offre est `src/lib/modules.js`.

Alias (`vite.config.js`) : `@` → `src/`, `@components`, `@pages`, `@layouts`, `@contexts`, `@lib`, `@apps`, `@services` → `src/shared/services`, `@hooks` → `src/shared/hooks`, `@hooksPipeline` → `src/hooks/pipeline`. Un module testé par Node importe en relatif avec l'extension, jamais par alias.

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

- `org_admin` (tout), `team_leader`, commercial, technicien. Un droit a une portée : aucun, les siens, tous. Écran : `useCanAccess().can(ressource, action)`, `useDroits(ressource).peut(action, estLeMien)` pour un objet ; base : `majordhome.role_can`, `role_can_sur`, même verdict. Jamais un nom de rôle testé dans un écran (`audit-droits.mjs`).
- Source unique des défauts : `src/lib/permissionsRegistry.js` → défauts en base générés (`gen-app-role-permissions-sql.mjs`), surcharges par organisation, profils maison.
- Supprimer = `org_admin` seul (un devis : réglable). Nouvelle ressource : registre → défauts régénérés → policies `role_can`, jamais « tout membre ».
- Mesure : `node scripts/permissions-coherence.mjs --env .env.local`.

## Conventions de code

Détail : `docs/regles/conventions-code.md` (services, hooks, edges, utilitaires, pages publiques, affichage à 75 %). L'essentiel :

- Service : `export const xxxService = { async method() {…} }`, helpers de `src/lib/serviceHelpers.js`. Réglages d'org : `useOrgSettings()`, seul canal.
- Edge : helper `_shared/auth.ts` ; un cron annoncé a une entrée `cron.job` réelle ; secrets partagés préfixés `MDH_`.
- Modules purs copiés pour Deno : `npm run sync:tournee-engine`, jamais d'édition des copies de `supabase/functions/_shared/` ; puis redéployer les edges qui les embarquent, sur le oui d'Eric.
- Un jour se lit par `aujourdhuiIso()` / `versIso(date)` (`src/lib/datesFr.js`), jamais par `toISOString()` (en UTC, il donne la veille après minuit). PDF (react-pdf, Helvetica) : formatters PDF-safe, pas d'espace fine ni de flèche.
- Un artefact remis au client lit les valeurs enregistrées, jamais recalculées.
- Affichage à 75 % sur ordinateur sans zoom : un `px` écrit dans un style en ligne passe par `px(n)`.

## Règles par module → `docs/regles/`

**Avant de toucher à un module, lire sa fiche en entier.** Elle porte les règles qui mordent, les écrivains uniques, les limites connues et l'état de mise en service. **Une nouvelle règle de module s'écrit dans sa fiche, jamais ici** : ce fichier est chargé à chaque session et doit rester court.

- **Cadre de l'UI/UX et de la commercialisation** (ce qui est prêt, ce qui bloque, l'ordre) → `docs/CADRE_UI_COMMERCIALISATION.md`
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
- Abonnement à Arpet, fin du mois offert, accès fermé → `docs/regles/abonnement.md`
- Export des données d'une entreprise (toute table nouvelle s'y classe) → `docs/regles/export-donnees.md`
- Devis : familles, chapitres, modèle de document, lignes → `docs/regles/devis-parametrage.md`
- Référentiel des équipements, compétences des techniciens → `docs/regles/referentiel-equipements.md`
- Tarification (zones, tarifs, remises) → `docs/regles/tarification.md`
- Réglages de l'organisation, identité, liaison HésiaSun → `docs/regles/reglages-organisation.md`
- Mémos vocaux (PWA terrain) → `docs/regles/voice.md`
- GeoGrid (suivi SEO local) → `docs/regles/geogrid.md`
- Search Console → `docs/regles/search-console.md`
- Pennylane : devis, miroir local, lecture unique des devis, facture d'entretien → `docs/regles/pennylane.md`
- Facturation émise par Arpet (hub), avoir, envoi par e-mail → `docs/regles/facturation-hub.md`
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
