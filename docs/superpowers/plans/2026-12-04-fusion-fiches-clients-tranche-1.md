# Fusion de deux fiches client, tranche 1 : plan

> **Pour les agents qui exécutent :** SOUS-MÉTHODE REQUISE : `superpowers:subagent-driven-development` (recommandé) ou `superpowers:executing-plans`, tâche par tâche. Les étapes sont des cases à cocher (`- [ ]`).

**But :** depuis une fiche client, un administrateur absorbe une autre fiche de la même entreprise : la fiche ouverte garde ses valeurs, hérite de ce qui lui manque, reçoit contrat, appareils, interventions, RDV, projets et historique ; l'autre est archivée et marquée « fusionnée dans… ».

**Architecture :** tout se décide en base. Une fonction d'aperçu et une fonction de fusion partagent les mêmes fonctions internes (refus, sort de chaque champ, liste des tables à déplacer) : l'aperçu montre exactement ce que la fusion fera, sans miroir côté écran. Le navigateur n'écrit rien d'autre que l'appel de la fonction ; un module pur porte les phrases et les avertissements.

**Outils :** PostgreSQL (fonctions `SECURITY DEFINER`, trigger de garde), React 18, TanStack Query, Tailwind, `node --test`, harnais `scripts/migration-rehearsal/`, essai annulé en production `scripts/documents/essai-en-prod.mjs`.

**Cadrage :** `docs/superpowers/specs/2026-12-04-fusion-fiches-clients-design.md` (à lire avant toute tâche : mesures, cas qui mordent, refus).

## Contraintes générales

- Aucune migration appliquée, aucun déploiement, aucun `git push` sans le oui explicite d'Eric. L'essai annulé en production (tâche 3) aussi demande son oui.
- SQL de production en lecture seule pendant le développement. Le connecteur sans `project_id` lit une ancienne base figée : la production est le projet `ejqqqwudmizqisdkxohw`.
- D'autres sessions écrivent sur `main` : commit par chemin (`git add <fichiers>` puis `git commit --only <fichiers>`), jamais de stash, de reset ni de changement de branche. Ne pas toucher à `src/lib/assistant/`, `supabase/functions/assistant-base/`, `scripts/assistant/`, `docs/recette-2026-12-assistant.md`.
- Pas d'outils d'aperçu ni de serveur de dev : la preuve d'un écran est `npx vite build` et `npm run lint`.
- Garde d'autorisation POSITIVE (`IF (…) IS NOT TRUE THEN refuser`), `auth.uid()` nul refusé en première instruction, `REVOKE EXECUTE … FROM PUBLIC, anon` sur toute fonction créée, contrôlé par `has_function_privilege('anon', …)`.
- L'organisation est dérivée des deux fiches, jamais reçue en paramètre.
- Aucun texte d'interface ne contient d'accolade, de tiret cadratin ni de « … » seul pour un chargement (blocs gris `ui/squelette.jsx`). Phrases courtes à l'impératif.
- Fenêtre maison = `CalqueModal` ; liste = `Combobox` / `ListeChoix`, jamais `<select>` ; bouton = `Button` de `components/ui` ; jamais `window.confirm`.
- Tout hook de mutation déballe le service par `unwrapResult()` ; toute clé de cache vient de `cacheKeys.js`, organisation en premier.
- `clients.service.js` (972 lignes) et `ClientDetail.jsx` (569 lignes) dépassent déjà les plafonds : le code nouveau va dans des fichiers à part, on n'y ajoute que le branchement.
- Aucune donnée de client réel dans un test, une assertion ou un message de commit.

## Points de relecture

Ce que le cadrage implique sans le dire, du plus probable au moins probable. Chaque ligne a son test dans la tâche citée.

1. **Double clic, ou deux administrateurs sur la même paire.** Le second appel doit répondre `deja_fusionnee` et ne rien déplacer deux fois (tâche 2, assertion « rejeu »).
2. **Le même téléphone écrit autrement** (« 06 12 34 56 78 », « +33 6 12 34 56 78 », « 612345678 »). Il ne doit devenir ni second téléphone ni « non repris » (tâche 1, assertion « téléphones »).
3. **Champ vide contre champ nul.** Une chaîne vide ou faite d'espaces sur la fiche qui reste vaut « manquant » : elle hérite (tâche 1, assertion « vides »).
4. **La fiche a changé entre l'aperçu et la confirmation** (un contrat créé entre-temps). La fusion rejuge ses refus elle-même et n'écrit rien (tâche 2, assertion « refus rejugés »).
5. **Un membre écrit `merged_into` ou désarchive une fiche fusionnée par la vue.** La vue est modifiable par tout membre : la base doit refuser (tâche 1, assertion « garde de la colonne »).

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `supabase/migrations/20261204_3_client_merge.sql` (créer) | colonnes, garde, historique, fonctions, vue |
| `scripts/migration-rehearsal/assert-client-merge.sql` (créer) | assertions du harnais |
| `scripts/migration-rehearsal/snapshot.mjs` (modifier) | tables et fonctions photographiées |
| `scripts/clients/essai-client-merge.sql` (créer) | essai annulé en production |
| `src/lib/clientMerge.js` (créer) | phrases, libellés, avertissements (pur) |
| `scripts/client-merge.test.mjs` (créer) | tests du module pur |
| `src/shared/services/clientMerge.service.js` (créer) | appels des deux fonctions, fiches absorbées |
| `src/shared/hooks/useClientMerge.js` (créer) | aperçu, fusion, fiches absorbées |
| `src/shared/hooks/cacheKeys.js` (modifier) | deux clés sous `clientKeys` |
| `src/apps/artisan/components/clients/fusion/FusionClientModal.jsx` (créer) | fenêtre, deux temps |
| `src/apps/artisan/components/clients/fusion/ChoixFicheAAbsorber.jsx` (créer) | doublons probables et recherche |
| `src/apps/artisan/components/clients/fusion/ApercuFusion.jsx` (créer) | deux colonnes, transferts, avertissements |
| `src/apps/artisan/pages/client-detail/BandeauFusionnee.jsx` (créer) | bandeau de la fiche absorbée |
| `src/apps/artisan/pages/client-detail/EnTeteFicheClient.jsx` (modifier) | entrée de menu |
| `src/apps/artisan/pages/ClientDetail.jsx` (modifier) | branchement de la fenêtre et du bandeau |
| `src/shared/services/audit.service.js`, `src/shared/hooks/useClients.js`, `src/lib/auditTrail.js`, `src/apps/artisan/pages/client-detail/useHistoriqueClient.js` (modifier) | Timeline |
| `package.json` (modifier) | test ajouté à `audit:quality` |
| `CLAUDE.md`, `docs/recette-2026-12-fusion-clients.md` | règles et recette |

---

### Tâche 1 : structure, garde de la colonne, sort des champs

**Fichiers :**
- Créer : `supabase/migrations/20261204_3_client_merge.sql` (première moitié)
- Créer : `scripts/migration-rehearsal/assert-client-merge.sql` (première moitié)
- Modifier : `scripts/migration-rehearsal/snapshot.mjs` (`TABLES` : `clients` passe à `columns: null` ; ajouter `dedup_merge_history` en structure seule)

**Interfaces :**
- Produit : colonnes `majordhome.clients.merged_into uuid` (clé vers `majordhome.clients(id)`, `ON DELETE SET NULL`) et `merged_at timestamptz` ; vue `public.majordhome_clients` avec `merged_into`, `merged_at` en fin de liste.
- Produit : `majordhome.client_merge_cibles() RETURNS TABLE(tbl text, col text, cle text, mode text)`, `cle` ∈ `client` | `project`, `mode` ∈ `deplacer` | `laisser`.
- Produit : `majordhome.client_merge_calcul(s majordhome.clients, a majordhome.clients) RETURNS jsonb` = `{ "patch": { colonne: valeur }, "non_repris": [ { "champ": text, "valeur": text } ], "note": text }`.

- [ ] **Étape 1 : écrire les assertions qui échouent** dans `assert-client-merge.sql` (blocs `DO $$ … RAISE EXCEPTION … $$`, fiches fabriquées dans le bloc, aucune donnée réelle) :

  - « garde de la colonne » : sous `SET LOCAL ROLE authenticated` et les `request.jwt.claims` d'un membre de l'organisation, `UPDATE public.majordhome_clients SET merged_into = <autre fiche>` est refusé (`fiche_fusionnee_garde`) ; sur une fiche dont `merged_into` est posé, `UPDATE … SET is_archived = false` est refusé (même code) ; les mêmes écritures en `postgres` passent.
  - « cibles » : toute clé étrangère de `pg_constraint` vers `majordhome.clients`, et toute clé d'une table `majordhome.*` vers `core.projects`, figure dans `client_merge_cibles()` ; aucune ligne de la liste ne cite deux fois le même couple (table, colonne).
  - « vides » : `s.email = '  '`, `a.email = 'a@exemple.fr'` ⇒ `patch.email = 'a@exemple.fr'` ; `s.email = 's@exemple.fr'` ⇒ pas de clé `email` dans `patch`, et `non_repris` contient `{champ: 'email', valeur: 'a@exemple.fr'}`.
  - « téléphones » : `s.phone = '06 12 34 56 78'`, `a.phone = '+33 6 12 34 56 78'`, `a.phone_secondary = '612345678'` ⇒ ni `phone_secondary` dans `patch`, ni téléphone dans `non_repris`. `s.phone = '0612345678'`, `s.phone_secondary` nul, `a.phone = '0700000001'`, `a.phone_secondary = '0700000002'` ⇒ `patch.phone_secondary = '0700000001'` et `non_repris` contient `0700000002`.
  - « prénom » : noms différents, `s.first_name` vide ⇒ pas de `first_name` dans `patch`, nom et prénom de l'absorbée dans `non_repris` ; mêmes noms (casse et accents ignorés) ⇒ `patch.first_name` = prénom de l'absorbée.
  - « désinscription » : `s.mail_optin = true`, `a.mail_optin = false` ⇒ `patch.mail_optin = false` ; `a.email_unsubscribed_at` plus ancien que celui de `s` ⇒ repris ; `s.sms_optin` nul, `a.sms_optin = false` ⇒ `patch.sms_optin = false`.
  - « note » : `note` commence par `[Fiche <client_number de a> fusionnée le JJ/MM/AAAA]` même quand `non_repris` est vide, et cite ensuite chaque valeur non reprise sous la forme `Libellé : valeur`, séparées par ` · `.
  - « jamais hérités » : `patch` ne contient jamais `id`, `org_id`, `project_id`, `client_number`, `display_name`, `client_category`, `dpe_number`, `dpe_rating`, `import_id`, `import_line`, `latitude`, `longitude`, `created_at`, `merged_into`.

- [ ] **Étape 2 : lancer, constater l'échec**

  ```bash
  node scripts/migration-rehearsal/snapshot.mjs --env .env.local
  node scripts/migration-rehearsal/run.mjs --assert scripts/migration-rehearsal/assert-client-merge.sql
  ```
  Attendu : échec, « function majordhome.client_merge_cibles() does not exist ».

- [ ] **Étape 3 : écrire la première moitié de la migration**

  En tête : `SET lock_timeout = '3s';` (base partagée, même raison que `20261121_13`).

  1. Colonnes `merged_into`, `merged_at` ; index partiel `clients_merged_into_idx ON majordhome.clients (merged_into) WHERE merged_into IS NOT NULL`.
  2. Fonction de trigger `majordhome.clients_garde_fusion()` (**pas** `SECURITY DEFINER`, pour lire le vrai `current_user`) et trigger `trg_clients_garde_fusion BEFORE UPDATE ON majordhome.clients` : quand `current_user` n'est ni `postgres` ni `service_role`, refuser (`RAISE EXCEPTION 'fiche_fusionnee_garde' USING ERRCODE = '42501'`) si `merged_into` ou `merged_at` change, ou si `OLD.merged_into IS NOT NULL` et `NEW.is_archived IS NOT TRUE`.
  3. `CREATE OR REPLACE VIEW public.majordhome_clients WITH (security_invoker = true)` : définition actuelle de la production recopiée telle quelle (la relire par `pg_get_viewdef`), `merged_into`, `merged_at` ajoutées **après** `recherche` (`CREATE OR REPLACE VIEW` n'accepte un ajout qu'en fin de liste). Puis `REVOKE ALL ON public.majordhome_clients FROM PUBLIC, anon`. Ne réémettre aucun autre `GRANT`.
  4. `majordhome.dedup_merge_history` : ajouter `canonical_before jsonb` ; remplacer la règle `dedup_merge_history_org_members` (toutes écritures ouvertes à tout membre) par une lecture réservée à l'administrateur actif (même forme que `client_imports_select_org_admin` de `20261121_13`) ; `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON majordhome.dedup_merge_history FROM authenticated`. La règle `baikal_read` reste.
  5. `client_merge_cibles()`, `IMMUTABLE`, `REVOKE … FROM PUBLIC, anon, authenticated`. Contenu :
     - `cle = 'client'`, `mode = 'deplacer'` : `appointments.client_id`, `leads.client_id`, `chantiers.client_id`, `quotes.client_id`, `invoices.client_id`, `interventions.client_id`, `certificats.client_id`, `contracts.client_id`, `client_activities.client_id`, `mailing_logs.client_id`, `sms_logs.client_id`, `pellets_orders.client_id`, `agent_verifications.client_id`, `rag_documents.client_id`, `rag_passages.client_id`, `pv_dossiers.client_id`, `pv_simulations.client_id`, `thermal_studies.client_id`, `voice_memos.client_id`, `webshop_orders.client_id`, `campaign_inscriptions.client_id`, `parrainage_leads.parrain_id`, `prospects.converted_client_id`, `clients.owner_client_id`, `clients.parrain_id`, `clients.merged_into`.
     - `cle = 'client'`, `mode = 'laisser'` : `client_dpe.client_id`, `dpe_report_accesses.client_id`, `dedup_candidates.canonical_client_id`, `dedup_candidates.duplicate_client_id`.
     - `cle = 'project'`, `mode = 'deplacer'` : `equipments.project_id`, `interventions.project_id`, `leads.project_id`, `conversations.project_id`, `home_details.project_id`, `service_requests.project_id`, `project_access.project_id`.
     - `cle = 'project'`, `mode = 'laisser'` : `clients.project_id`.
  6. `client_merge_calcul(s, a)`, `STABLE`, même `REVOKE`. Règles :
     - « manquant » = nul ou vide après `trim`.
     - hérités si manquants chez `s` : `company_name`, `email`, `phone`, `address`, `address_complement`, `postal_code`, `city`, `housing_type`, `surface`, `floor_count`, `construction_year`, `access_instructions`, `siren`, `external_ref`, `lead_source`, `last_name` ; `first_name` seulement si les deux noms sont égaux (`lower(unaccent(trim(…)))`) ;
     - téléphones : clé = 9 derniers chiffres ; principal = celui de `s`, sinon celui de `a` ; candidats au second, dans l'ordre `s.phone_secondary`, `a.phone`, `a.phone_secondary`, sans doublon de clé ni clé du principal ; le premier devient `phone_secondary`, les suivants vont dans `non_repris` (champ `phone`) ;
     - `tags` : réunion sans doublon ni vide ; `notes` : concaténées, séparateur `E'\n\n[fusion ' || a.client_number || E']\n'`, rien si identiques ; `internal_notes` : idem, puis `note` ajoutée à la fin ;
     - `mail_optin = coalesce(s, true) AND coalesce(a, true)`, `sms_optin` de même ; `email_unsubscribed_at` = le plus ancien des deux non nuls, `email_unsubscribe_reason` du même côté ;
     - `auth_user_id`, `parrainage_code`, `pellets_total_token`, `pellets_total_token_used_at`, `pellets_total_inscrit_at` : repris si nuls chez `s` ;
     - `non_repris` : pour `last_name`, `first_name`, `company_name`, `email`, `siren`, `external_ref`, `parrainage_code` et l'adresse (une seule entrée `adresse` = adresse, code postal, ville réunis), toute valeur de `a` non vide qui diffère (`lower(unaccent(trim))`) de la valeur finale de la fiche qui reste ;
     - libellés de la note : `Nom`, `Prénom`, `Société`, `E-mail`, `Tél.`, `Adresse`, `SIREN`, `Ancien n°`, `Code de parrainage` ;
     - `patch` ne contient que les colonnes dont la valeur change.

- [ ] **Étape 4 : relancer avec la migration, constater le succès**

  ```bash
  node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261204_3_client_merge.sql --assert scripts/migration-rehearsal/assert-client-merge.sql
  ```
  Attendu : toutes les assertions de la tâche 1 passent. Si une table de `client_merge_cibles()` manque au harnais, l'assertion « cibles » ne juge que les clés présentes : c'est attendu, la liste entière est jugée à la tâche 3.

- [ ] **Étape 5 : commit**

  ```bash
  git add supabase/migrations/20261204_3_client_merge.sql scripts/migration-rehearsal/assert-client-merge.sql scripts/migration-rehearsal/snapshot.mjs
  git commit --only supabase/migrations/20261204_3_client_merge.sql scripts/migration-rehearsal/assert-client-merge.sql scripts/migration-rehearsal/snapshot.mjs -m "feat(clients): fusion de fiches, structure et sort des champs (non appliquée)"
  ```

---

### Tâche 2 : refus, aperçu, fusion

**Fichiers :**
- Modifier : `supabase/migrations/20261204_3_client_merge.sql` (seconde moitié)
- Modifier : `scripts/migration-rehearsal/assert-client-merge.sql` (seconde moitié)
- Modifier : `scripts/migration-rehearsal/snapshot.mjs` (`FUNCTIONS` : les fonctions lues par les assertions, si le harnais les réclame)

**Interfaces :**
- Consomme : `client_merge_cibles()`, `client_merge_calcul(s, a)` (tâche 1).
- Produit : `majordhome.client_merge_comptes(c majordhome.clients) RETURNS jsonb` = `{ contrats, contrat_actif, equipements, interventions, rdv, rdv_a_venir, projets, chantiers, devis, factures, certificats, emails, sms }` (entiers, `contrat_actif` booléen).
- Produit : `majordhome.client_merge_refus(s majordhome.clients, a majordhome.clients) RETURNS text[]`, codes dans cet ordre : `survivant_archive`, `deja_fusionnee`, `deux_contrats`, `pennylane_deux_clients`, `deux_comptes_portail`, `rapport_sav_archive`, `fk_inconnue`.
- Produit : `public.client_merge_preview(p_survivor_id uuid, p_absorbed_id uuid) RETURNS jsonb` = `{ survivor, absorbed, comptes_survivant, comptes_absorbee, calcul, refus, pennylane: { survivant, absorbee } }` ; `survivor` et `absorbed` = `{ id, client_number, display_name, first_name, last_name, company_name, email, phone, phone_secondary, address, postal_code, city, is_archived }`.
- Produit : `public.client_merge(p_survivor_id uuid, p_absorbed_id uuid) RETURNS jsonb` = `{ survivor_id, absorbed_id, deplacees: { "table.colonne": n }, herites: text[], pennylane }`, `pennylane` ∈ `aucun` | `garde` | `repris` | `meme_client`.
- Erreurs levées par les deux fonctions publiques (message de l'exception) : `unauthenticated`, `org_admin_required` (42501) ; `paire_invalide` (22023) ; `fiche_introuvable` (P0002) ; `autre_organisation` (42501). `client_merge` lève en plus le premier code de `client_merge_refus` (P0001).

- [ ] **Étape 1 : écrire les assertions qui échouent** (suite de `assert-client-merge.sql` ; chaque bloc fabrique ses fiches, se place sous les `request.jwt.claims` d'un administrateur actif de l'organisation, et finit par un `RAISE` d'annulation ou nettoie) :

  - « droits » : `has_function_privilege('anon', …, 'EXECUTE')` faux pour les six fonctions ; `authenticated` n'exécute que `client_merge_preview` et `client_merge` ; un responsable (`team_leader`) reçoit `org_admin_required` ; un administrateur d'une AUTRE organisation reçoit `org_admin_required` ; deux fiches de deux organisations ⇒ `autre_organisation` ; `auth.uid()` nul ⇒ `unauthenticated`.
  - « cas simple » : l'absorbée porte un contrat, un appareil (par `project_id`), une intervention sans `client_id` (par `project_id`), un RDV, un lead, un chantier, un certificat. Après `client_merge` : aucune ligne ne cite plus l'absorbée ni son projet dans les tables `deplacer` ; le contrat est sur la fiche qui reste et n'est **pas** archivé ; l'absorbée a `is_archived = true`, `merged_into` = la fiche qui reste, `merged_at` posé, `email`, `phone`, `phone_secondary` nuls, `auth_user_id`, `parrainage_code`, `pellets_total_token` nuls ; une ligne de `dedup_merge_history` porte `duplicate_snapshot` (fiche absorbée d'avant, e-mail compris), `canonical_before`, `fk_migration` (identifiants déplacés par table), `merged_by` = l'appelant, `merge_strategy = 'manuel'` ; `deplacees` du retour égale les comptes constatés.
  - « aperçu = fusion » : `client_merge_preview(…)->'calcul'->'patch'` appliqué à la main donne la fiche que `client_merge` produit (comparer colonne par colonne) ; `refus` vide.
  - « rejeu » : un second `client_merge` de la même paire lève `deja_fusionnee` ; les comptes n'ont pas bougé.
  - « refus rejugés » : `client_merge_preview` sans refus, puis un contrat créé sur la fiche qui reste alors que l'absorbée en a un ⇒ `client_merge` lève `deux_contrats`, rien n'est écrit (aucune ligne d'historique, `merged_into` nul).
  - « refus un par un » : fiche qui reste archivée ⇒ `survivant_archive` ; absorbée déjà fusionnée ⇒ `deja_fusionnee` ; deux lignes `pennylane_sync` (`entity_type = 'client'`) aux `pennylane_id` différents ⇒ `pennylane_deux_clients` ; deux `auth_user_id` ⇒ `deux_comptes_portail` ; une intervention de l'absorbée dont `metadata ? 'rapport_sav'` ⇒ `rapport_sav_archive` ; une table de test créée dans le bloc avec une clé vers `majordhome.clients` ⇒ `fk_inconnue`.
  - « Pennylane » : même `pennylane_id` des deux côtés ⇒ la ligne de l'absorbée est supprimée, retour `meme_client` ; lien du seul côté absorbé ⇒ `local_id` passe à la fiche qui reste, `pennylane_account_number` aussi, retour `repris` ; lien du seul côté qui reste ⇒ `garde` ; aucun ⇒ `aucun`.
  - « absorbée archivée » : une absorbée déjà archivée se fusionne ; son `archived_at` d'origine est gardé.
  - « chaîne » : A absorbe B, puis C absorbe A ⇒ `B.merged_into = C`.
  - « paire en attente » : une ligne `dedup_candidates` de la paire passe `decision = 'merge'`, `decided_by` = l'appelant.

- [ ] **Étape 2 : lancer, constater l'échec** (même commande que la tâche 1, étape 4). Attendu : « function public.client_merge(uuid, uuid) does not exist ».

- [ ] **Étape 3 : écrire la seconde moitié de la migration**

  Fonctions internes `STABLE`, sans droit pour `PUBLIC`, `anon`, `authenticated`. Fonctions publiques `SECURITY DEFINER`, `SET search_path TO 'majordhome', 'public', 'core'`, `REVOKE EXECUTE … FROM PUBLIC, anon`, `GRANT EXECUTE … TO authenticated`.

  Garde commune aux deux fonctions publiques, dans cet ordre : `auth.uid()` nul ⇒ `unauthenticated` ; identifiants nuls ou égaux ⇒ `paire_invalide` ; lecture des deux fiches (`FOR UPDATE` dans `client_merge`, **verrouillées dans l'ordre de leur identifiant** pour que deux fusions croisées ne se bloquent pas) ; introuvable ⇒ `fiche_introuvable` ; organisations différentes ⇒ `autre_organisation` ; l'appelant est administrateur actif de cette organisation (`core.organization_members`, `status = 'active'`, `role = 'org_admin'`, garde positive) sinon `org_admin_required`.

  `client_merge_refus` : `fk_inconnue` = une clé étrangère de `pg_constraint` vers `majordhome.clients`, ou d'une table `majordhome.*` vers `core.projects`, absente de `client_merge_cibles()`. `deux_contrats` = une ligne `contracts` de chaque côté, quel que soit le statut.

  `client_merge`, dans cet ordre (l'ordre compte, cf. cadrage § 4) :
  1. garde commune, puis `client_merge_refus` : premier code levé ;
  2. `calcul := client_merge_calcul(s, a)` ;
  3. identifiants à déplacer relevés table par table (pour `fk_migration`) ;
  4. `INSERT` dans `dedup_merge_history` (`duplicate_snapshot = to_jsonb(a)`, `canonical_before = to_jsonb(s)`, `duplicate_project_id`, `merge_strategy = 'manuel'`, `merged_by`) ;
  5. sur l'absorbée : `auth_user_id`, `parrainage_code`, `pellets_total_token` mis à nul (valeurs uniques libérées avant d'être données) ;
  6. déplacement : boucle sur `client_merge_cibles()` en `mode = 'deplacer'`, `EXECUTE format('UPDATE majordhome.%I SET %I = $1 WHERE %I = $2', tbl, col, col)` avec la fiche (ou le projet) qui reste et l'absorbée ; table absente (`to_regclass` nul) ⇒ passée ; compte par `GET DIAGNOSTICS` rangé dans `deplacees` ; `clients.merged_into` déplace les fiches déjà fusionnées dans l'absorbée ;
  7. Pennylane selon les quatre cas ; `pennylane_account_number` de l'absorbée mis à nul ;
  8. `UPDATE` de la fiche qui reste avec `calcul->'patch'` (liste fermée de colonnes, jamais un nom de colonne lu dans le JSON), `updated_at = now()` ;
  9. absorbée : `is_archived = true`, `archived_at = coalesce(archived_at, now())`, `merged_into`, `merged_at = now()`, `email`, `phone`, `phone_secondary` nuls, `internal_notes` complétées par `[Fusionnée dans <client_number de s> le JJ/MM/AAAA]` ;
  10. `dedup_candidates` de la paire (dans les deux sens) : `decision = 'merge'`, `decided_at`, `decided_by`, `decision_reason = 'Fusion depuis la fiche client'` ;
  11. retour.

  En fin de migration : `DROP FUNCTION IF EXISTS majordhome.merge_dedup_pair(uuid);` (fonction de mai sans garde, décision 7 du cadrage). Commentaire `COMMENT ON FUNCTION` sur les deux fonctions publiques.

- [ ] **Étape 4 : relancer, constater le succès** (commande de la tâche 1, étape 4). Attendu : toutes les assertions passent. Relever dans la sortie la durée de `client_merge` sur le cas simple : elle doit rester sous 2 s (plafond PostgREST : 8 s).

- [ ] **Étape 5 : commit** (mêmes fichiers, même forme que la tâche 1) : `feat(clients): fusion de fiches, aperçu et fusion (non appliquée)`.

---

**Écarts au plan, tâche 2 faite (2026-12-04), à reprendre par les tâches suivantes :**
- huitième refus `facture_emise` (entre `rapport_sav_archive` et `fk_inconnue`) ; `pennylane_deux_clients` couvre aussi deux comptes 411 différents ;
- retour de `client_merge` = `{ survivor_id, absorbed_id, deplacees, laissees, herites, pennylane }` : `laissees` = `{ "table.colonne": n }` des lignes restées sur la fiche absorbée faute de place (clé unique) ; l'écran les dit par un avertissement après la fusion ;
- `pennylane_account_number` est un champ du patch (hérité s'il manque) : `herites` peut le citer, libellé « Compte Pennylane » dans la note ;
- ordre de la garde : fiche introuvable → administrateur de l'organisation de la fiche qui reste → autre organisation ;
- trigger : une fiche fusionnée ne reçoit plus ni e-mail ni téléphone d'un membre (`fiche_fusionnee_garde`) ;
- essai en production (tâche 3) : contrôler que CHAQUE table de `client_merge_cibles()` existe, fabriquer une ligne dans chacune des 16 tables absentes du harnais (dont `home_details` et `project_access` des deux côtés pour éprouver `laissees`), et vérifier qu'aucune règle de `dedup_merge_history` ne laisse écrire ou lire un membre.

### Tâche 3 : essai annulé en production

Demande le oui d'Eric avant l'étape 2. Rien n'est conservé.

**Fichiers :**
- Créer : `scripts/clients/essai-client-merge.sql`

**Interfaces :**
- Consomme : la migration entière, `scripts/documents/essai-en-prod.mjs`.

- [ ] **Étape 1 : écrire l'essai.** Un seul bloc `DO`, sans `BEGIN` ni `COMMIT`. Il fabrique dans l'organisation Mayer (`3c68193e-783b-4aa9-bc0d-fb2ce21e99b1`) deux fiches de test et leurs projets `core.projects`, une ligne dans chaque table `deplacer` qui existe, puis :
  - contrôle « cibles » sur le schéma réel : aucune clé étrangère hors liste (c'est ici que les 28 clés sont jugées) ;
  - sous les `request.jwt.claims` d'un administrateur actif de Mayer (identifiant lu en base par requête, jamais écrit dans le fichier) et `SET LOCAL ROLE authenticated` : `client_merge_preview` puis `client_merge` ; retour en `postgres` ; contrôles du « cas simple » de la tâche 2 sur toutes les tables ;
  - étanchéité : sous les claims d'un administrateur actif de Cimaj (`62cd2073-96e0-4300-adae-4c1bb8934546`), `client_merge` sur deux fiches de Mayer ⇒ `org_admin_required` ; une fiche de chaque organisation ⇒ `autre_organisation` ; lecture de `dedup_merge_history` ⇒ 0 ligne de Mayer ;
  - journal : `majordhome.audit_log` a reçu des lignes `source = 'client_merge'` pour la fiche qui reste ;
  - durée de `client_merge` relevée (`clock_timestamp()`), écrite dans le message final ;
  - dernière instruction : `RAISE EXCEPTION 'ESSAI_OK %', <bilan jsonb>`.

- [ ] **Étape 2 : lancer (oui d'Eric), hors 04:00 UTC et minute 20**

  ```bash
  node scripts/documents/essai-en-prod.mjs --absent public.client_merge,public.client_merge_preview \
    supabase/migrations/20261204_3_client_merge.sql scripts/clients/essai-client-merge.sql
  ```
  Attendu : `ESSAI_OK` avec le bilan ; le script constate que les deux fonctions n'existent plus après l'essai. Toute autre erreur : corriger la migration, rejouer les tâches 1 et 2 sur le harnais, relancer.

- [ ] **Étape 3 : commit** de `scripts/clients/essai-client-merge.sql` : `test(clients): essai annulé en production de la fusion de fiches`.

---

### Tâche 4 : module pur

**Fichiers :**
- Créer : `src/lib/clientMerge.js` (aucun import React, Supabase ni alias ; JSDoc sur chaque export)
- Créer : `scripts/client-merge.test.mjs`
- Modifier : `package.json` (ajouter `scripts/client-merge.test.mjs` à `audit:quality`, à côté de `scripts/client-duplicate-match.test.mjs`)

**Interfaces :**
- Consomme : la forme de `client_merge_preview` (tâche 2).
- Produit :
  - `messageRefus(code: string): string`
  - `messageErreurFusion(error: { message?: string } | null): string`
  - `resumeComptes(comptes: object): string`
  - `lignesTransfert(comptes: object): Array<{ cle: string, libelle: string, n: number }>`
  - `lignesChamps(apercu: object): Array<{ champ: string, libelle: string, survivant: string, absorbee: string, sort: 'garde' | 'herite' | 'non_repris' | 'identique' | 'vide' }>`
  - `avertissements(apercu: object): Array<{ code: string, texte: string }>`
  - `peutFusionner(apercu: object | undefined): boolean`
  - `messageSucces(resultat: object): string`

- [ ] **Étape 1 : écrire les tests qui échouent** (`node:test`, `assert/strict`) :

  ```js
  test('chaque refus de la base a sa phrase', () => {
    const attendus = {
      survivant_archive: 'Désarchivez cette fiche avant de fusionner.',
      deja_fusionnee: 'Cette fiche a déjà été fusionnée.',
      deux_contrats: 'Les deux fiches ont un contrat. Gardez-en un seul avant de fusionner.',
      pennylane_deux_clients: 'Fusionnez d’abord les deux clients dans Pennylane.',
      deux_comptes_portail: 'Les deux fiches ont un accès au portail.',
      rapport_sav_archive: 'Un rapport d’intervention est archivé sur la fiche absorbée. Fusion impossible pour l’instant.',
      facture_emise: 'La fiche absorbée porte une facture émise. Fusion impossible pour l’instant.',
      fk_inconnue: 'Fusion impossible : mise à jour nécessaire.',
    };
    for (const [code, phrase] of Object.entries(attendus)) assert.equal(messageRefus(code), phrase);
    assert.equal(messageRefus('inconnu'), 'Fusion impossible.');
  });

  test('une erreur de la base devient une phrase', () => {
    assert.equal(messageErreurFusion({ message: 'org_admin_required' }), 'Action réservée aux administrateurs.');
    assert.equal(messageErreurFusion({ message: 'deux_contrats' }), messageRefus('deux_contrats'));
    assert.equal(messageErreurFusion({ message: 'autre_organisation' }), 'Fusion impossible.');
    assert.equal(messageErreurFusion(null), 'Fusion impossible.');
  });

  test('une fiche vide se dit vide', () => {
    assert.equal(resumeComptes({ contrats: 0, equipements: 0, interventions: 0, rdv: 0, projets: 0, chantiers: 0, devis: 0, factures: 0, certificats: 0 }), 'Vide');
    assert.equal(resumeComptes({ contrats: 1, equipements: 2, rdv: 1 }), '1 contrat, 2 appareils, 1 RDV');
  });

  test('seuls les comptes non nuls sont listés, dans un ordre fixe', () => {
    const l = lignesTransfert({ sms: 3, contrats: 1, equipements: 0, rdv: 2, rdv_a_venir: 1, emails: 0 });
    assert.deepEqual(l.map((x) => x.cle), ['contrats', 'rdv', 'sms']);
    assert.equal(l[1].libelle, '2 RDV, dont 1 à venir');
  });

  test('le sort d’un champ se lit dans le calcul de la base, jamais recalculé', () => {
    const apercu = {
      survivor: { email: '', city: 'Albi', last_name: 'A' },
      absorbed: { email: 'a@exemple.fr', city: 'Albi', last_name: 'B' },
      calcul: { patch: { email: 'a@exemple.fr' }, non_repris: [{ champ: 'last_name', valeur: 'B' }] },
    };
    const sorts = Object.fromEntries(lignesChamps(apercu).map((l) => [l.champ, l.sort]));
    assert.equal(sorts.email, 'herite');
    assert.equal(sorts.city, 'identique');
    assert.equal(sorts.last_name, 'non_repris');
  });

  test('avertissements', () => {
    const base = { survivor: { last_name: 'Durand', address: '1 rue A', postal_code: '81000' }, absorbed: { last_name: 'DURAND', address: '1 rue a', postal_code: '81000' },
      comptes_survivant: { equipements: 0, projets: 0 }, comptes_absorbee: { equipements: 0, projets: 0, rdv_a_venir: 0 }, calcul: { patch: {}, non_repris: [] }, refus: [] };
    assert.deepEqual(avertissements(base), []);
    const codes = avertissements({ ...base, absorbed: { last_name: 'Martin', address: '9 rue Z', postal_code: '31000' },
      comptes_survivant: { equipements: 1, projets: 1 }, comptes_absorbee: { equipements: 2, projets: 1, rdv_a_venir: 1 } }).map((a) => a.code);
    assert.deepEqual(codes, ['noms_differents', 'adresses_differentes', 'appareils_des_deux_cotes', 'projets_des_deux_cotes', 'rdv_a_venir']);
  });

  test('pas de fusion sans aperçu complet ni avec un refus', () => {
    assert.equal(peutFusionner(undefined), false);
    assert.equal(peutFusionner({ refus: ['deux_contrats'] }), false);
    assert.equal(peutFusionner({ refus: [], calcul: { patch: {} } }), true);
  });
  ```

- [ ] **Étape 2 : lancer, constater l'échec.** `node --test scripts/client-merge.test.mjs` ⇒ échec, module introuvable.

- [ ] **Étape 3 : écrire `src/lib/clientMerge.js`.** Textes des avertissements :
  - `noms_differents` : « Les deux fiches ne portent pas le même nom. Le nom de la fiche absorbée ne sera gardé que dans les notes internes. »
  - `adresses_differentes` : « Les adresses diffèrent. Celle de la fiche absorbée ne sera gardée que dans les notes internes. »
  - `appareils_des_deux_cotes` : « Les deux fiches ont des appareils. Vérifiez ensuite qu'aucun n'est en double. »
  - `projets_des_deux_cotes` : « Les deux fiches ont des projets. Ils ne sont pas fusionnés entre eux. »
  - `rdv_a_venir` : « Des RDV à venir suivent la fiche. Leur adresse reste celle de la fiche absorbée. »

  Noms comparés sans casse ni accent (NFD, comme `normaliser` de `src/lib/catalogue/recherchePieces.js`, à importer par chemin relatif). `messageSucces` : « Fusion faite : 1 contrat, 2 appareils, 3 RDV repris. » ou « Fusion faite. » quand rien n'a été déplacé. Libellés de `lignesTransfert` : contrat, appareils, interventions, RDV, projets, chantiers, devis, factures, certificats, e-mails envoyés, SMS envoyés.

- [ ] **Étape 4 : relancer, constater le succès.** `node --test scripts/client-merge.test.mjs` ⇒ tous verts.

- [ ] **Étape 5 : commit** de `src/lib/clientMerge.js`, `scripts/client-merge.test.mjs`, `package.json` : `feat(clients): phrases et avertissements de la fusion de fiches`.

---

### Tâche 5 : service et hooks

**Fichiers :**
- Créer : `src/shared/services/clientMerge.service.js`
- Créer : `src/shared/hooks/useClientMerge.js`
- Modifier : `src/shared/hooks/cacheKeys.js` (`clientKeys.mergePreview`, `clientKeys.absorbees`)

**Interfaces :**
- Consomme : les deux fonctions publiques (tâche 2) ; `withErrorHandling`, `unwrapResult` (`src/lib/serviceHelpers.js`) ; `changedPushableColumns` et `pennylaneService.pushClientIdentity` comme dans `useClient` (`src/shared/hooks/useClients.js:136-162`).
- Produit :
  - `clientMergeService.preview(survivorId, absorbedId): Promise<{ data, error }>`
  - `clientMergeService.merge(survivorId, absorbedId): Promise<{ data, error }>`
  - `clientMergeService.absorbees(orgId, clientId): Promise<{ data: Array<{ id, client_number, display_name, merged_at }>, error }>` (lecture de `majordhome_clients`, `.eq('org_id', orgId).eq('merged_into', clientId)`)
  - `clientKeys.mergePreview(orgId, survivorId, absorbedId)`, `clientKeys.absorbees(orgId, clientId)`
  - `useClientMergePreview(survivorId, absorbedId): { apercu, isLoading, error }` (`enabled` seulement avec les deux identifiants et l'organisation ; `staleTime: 0`)
  - `useClientMergePreviews(survivorId, absorbedIds: string[]): Map<string, { apercu, isLoading, error }>` (`useQueries`, mêmes clés que le hook précédent)
  - `useClientMerge(): { fusionner(survivorId, absorbedId, apercu): Promise<object>, isMerging: boolean }`
  - `useFichesAbsorbees(clientId): { fiches, isLoading, error }`
  - `useCandidatsFusion(client): { candidats, isLoading, error }` : appelle `clientsService.findPotentialDuplicates({ orgId, phone, phoneSecondary, email, firstName, lastName, postalCode })` sans attente de saisie, retire la fiche elle-même, clé `clientKeys.duplicates(orgId, ['fusion', client.id])`. Ne pas passer par `useDuplicateCheck` : il ignore le second téléphone et rend une liste vide sur une lecture en échec.

- [ ] **Étape 1 : écrire le service** sur le modèle de `leadsService.mergeLeads` (`src/shared/services/leads.service.js:460`) : `supabase.rpc('client_merge_preview', { p_survivor_id, p_absorbed_id })`, `supabase.rpc('client_merge', …)`.

- [ ] **Étape 2 : écrire les hooks.** `fusionner` : `mutationFn` déballée par `unwrapResult` ; `onSuccess` invalide `clientKeys.all(orgId)`, `contractKeys.all(orgId)`, `interventionKeys.all(orgId)`, `appointmentKeys.all(orgId)`, `leadKeys.all(orgId)`, `chantierKeys.all(orgId)`, `kanbanCardKeys.all(orgId)`, `['pennylane', orgId]`. Puis, si Pennylane est activé pour l'organisation et que le retour porte `pennylane` ∈ `garde` | `repris` | `meme_client` : envoyer les colonnes d'identité héritées par `pennylaneService.pushClientIdentity(orgId, survivorId, colonnes, dateIso)`, où `colonnes = changedPushableColumns(apercu.survivor, { ...apercu.survivor, ...apercu.calcul.patch })` ; un échec d'envoi se dit par `toast.warning('Fusion faite, Pennylane non mis à jour')` et ne rejette jamais la fusion.

- [ ] **Étape 3 : vérifier.** `npm run lint` ⇒ aucun avertissement nouveau ; `npm run audit:dead-code` signalera les deux fichiers tant que la tâche 6 ne les consomme pas : c'est attendu, ne pas commiter avant la tâche 6 si l'audit est bloquant, sinon commit `feat(clients): service et hooks de la fusion de fiches`.

---

### Tâche 6 : la fenêtre et l'entrée de menu

**Fichiers :**
- Créer : `src/apps/artisan/components/clients/fusion/FusionClientModal.jsx`
- Créer : `src/apps/artisan/components/clients/fusion/ChoixFicheAAbsorber.jsx`
- Créer : `src/apps/artisan/components/clients/fusion/ApercuFusion.jsx`
- Modifier : `src/apps/artisan/pages/client-detail/EnTeteFicheClient.jsx:77-85` (tableau `actionsMenu`)
- Modifier : `src/apps/artisan/pages/ClientDetail.jsx` (état d'ouverture, rendu de la fenêtre, suite d'une fusion)

**Interfaces :**
- Consomme : tâches 4 et 5 ; `useClientSearch` (`src/shared/hooks/useClients.js`) ; `CalqueModal`, `Button`, `StatusPill`, `EmptyState`, blocs de `ui/squelette.jsx`.
- Produit : `<FusionClientModal open onClose client onFusionnee={(resultat) => void} />` ; prop `onFusionner` d'`EnTeteFicheClient`.

- [ ] **Étape 1 : entrée de menu.** Dans `actionsMenu`, avant « Archiver » : `isAdmin && !isArchived && { label: 'Fusionner un doublon…', icon: GitMerge, onClick: onFusionner }` (Lucide `GitMerge`). Pas d'entrée sur une fiche archivée ni pour un autre rôle.

- [ ] **Étape 2 : `ChoixFicheAAbsorber`.** Props `{ client, onChoisir(candidat) }`. Deux blocs :
  - « Doublons probables » : `useCandidatsFusion(client)`. Chaque ligne : nom, numéro de client, ville, raisons en clair (`même téléphone`, `même e-mail`, `même nom`, `même nom, même code postal`), et `resumeComptes(apercu.comptes_absorbee)` lu par `useClientMergePreviews` (bloc gris tant qu'il charge ; refus de la base affiché par `messageRefus` à la place du résumé). Liste vide : « Aucune autre fiche ne partage le téléphone, l'e-mail ou le nom de celle-ci. »
  - « Chercher une autre fiche » : champ de recherche (`useClientSearch`), résultats sans la fiche ouverte.

  Liste des doublons en échec de lecture : bandeau « Doublons indisponibles », la recherche reste utilisable ; jamais « aucun doublon » sur une erreur.

- [ ] **Étape 3 : `ApercuFusion`.** Props `{ apercu, isLoading, error }`. Blocs gris pendant le chargement. Contenu, de haut en bas :
  - refus (`messageRefus` de chaque code), en ton `st-alerte` ;
  - deux colonnes « Reste » et « Absorbée » : `lignesChamps(apercu)`, le sort écrit en toutes lettres à côté de la valeur (« gardé », « repris », « non repris, gardé en note interne »), jamais la couleur seule ;
  - « Suit la fiche » : `lignesTransfert(apercu.comptes_absorbee)` ; rien à transférer : « La fiche absorbée ne porte rien. » ;
  - `avertissements(apercu)`, en ton `st-attente` ;
  - phrase fixe : « La fusion ne s'annule pas d'un clic. »

  Aperçu en erreur : `messageErreurFusion(error)`.

- [ ] **Étape 4 : `FusionClientModal`.** État local `{ etape: 'choix' | 'apercu', survivant, absorbee }` (deux `useState` au plus, ou un `useReducer`). Titre : « Fusionner un doublon dans cette fiche ». Étape `apercu` : bouton secondaire « Retour », bouton secondaire « Inverser » (échange `survivant` et `absorbee`, l'aperçu se relit), bouton principal « Fusionner dans cette fiche », actif seulement si `peutFusionner(apercu)` et hors envoi ; pendant l'envoi le libellé reste, le bouton est inactif. Succès : `toast.success(messageSucces(resultat))`, fermeture, `onFusionnee(resultat)`. Échec : `toast.error(messageErreurFusion(err))`, la fenêtre reste ouverte et l'aperçu se relit. Échap et clic sur le fond ferment, sauf pendant l'envoi.

- [ ] **Étape 5 : `ClientDetail`.** Un état `showFusion`, `onFusionner={() => setShowFusion(true)}`, et `onFusionnee` : si `resultat.survivor_id !== id` (l'utilisateur a inversé), `navigate('/clients/' + resultat.survivor_id)` ; sinon `refresh()`.

- [ ] **Étape 6 : vérifier.** `npx vite build` ⇒ construit ; `npm run lint` ⇒ compte d'avertissements inchangé ; `npm run audit:dead-code` ⇒ aucun fichier de la fusion ; `node scripts/audit-ui.mjs` ⇒ totaux inchangés ; `wc -l` des trois composants ⇒ moins de 500 lignes chacun.

- [ ] **Étape 7 : commit** des cinq fichiers (et de ceux de la tâche 5 s'ils attendaient) : `feat(clients): fenêtre de fusion d'un doublon depuis la fiche`.

---

### Tâche 7 : la fiche absorbée et la Timeline

**Fichiers :**
- Créer : `src/apps/artisan/pages/client-detail/BandeauFusionnee.jsx`
- Modifier : `src/apps/artisan/pages/ClientDetail.jsx:333-355` (bandeau « Ce client est archivé »)
- Modifier : `src/lib/auditTrail.js:291` (`AUDIT_SOURCE_LABELS`) et `:593` (`estEcritureMecanique`)
- Modifier : `scripts/audit-trail.test.mjs`
- Modifier : `src/shared/services/audit.service.js:54` (`getForClient`)
- Modifier : `src/shared/hooks/useClients.js:402` (`useClientAuditTrail`)
- Modifier : `src/apps/artisan/pages/client-detail/useHistoriqueClient.js:40`

**Interfaces :**
- Consomme : `useFichesAbsorbees` (tâche 5), `client.merged_into`, `client.merged_at` (vue, tâche 1).
- Produit : `estEcritureMecanique(row, ficheId?)` ; `auditService.getForClient(orgId, clientIds: string | string[], options)` ; `useClientAuditTrail(clientId, autresIds = [])`.

- [ ] **Étape 1 : tests qui échouent** dans `scripts/audit-trail.test.mjs` :

  ```js
  test('les déplacements d’une fusion ne font pas de ligne, la fiche qui reste en fait une', () => {
    const deplacement = { table_name: 'equipments', action: 'UPDATE', source: 'client_merge', record_id: 'e1' };
    const fiche = { table_name: 'clients', action: 'UPDATE', source: 'client_merge', record_id: 'c-reste' };
    const absorbee = { table_name: 'clients', action: 'UPDATE', source: 'client_merge', record_id: 'c-absorbee' };
    assert.equal(estEcritureMecanique(deplacement, 'c-reste'), true);
    assert.equal(estEcritureMecanique(fiche, 'c-reste'), false);
    assert.equal(estEcritureMecanique(absorbee, 'c-reste'), true);
    assert.equal(estEcritureMecanique({ table_name: 'clients', action: 'UPDATE', source: 'majordhome_clients', record_id: 'c-absorbee' }, 'c-reste'), false);
  });

  test('la source d’une fusion a son libellé', () => {
    const e = buildAuditEntry({ table_name: 'clients', action: 'UPDATE', source: 'client_merge', changed_fields: ['internal_notes'], old_values: {}, new_values: { internal_notes: 'x' }, changed_at: '2026-12-04T10:00:00Z' });
    assert.equal(e.sourceLabel, 'fusion de fiches');
  });
  ```
  (Adapter le nom du champ `sourceLabel` à ce que rend `buildAuditEntry` aujourd'hui.) `node --test scripts/audit-trail.test.mjs` ⇒ échec.

- [ ] **Étape 2 : `auditTrail.js`.** Ajouter `client_merge: 'fusion de fiches'` ; retirer `merge_dedup_pair` (la fonction disparaît). `estEcritureMecanique(row, ficheId)` : en plus de la règle existante, vrai si `row.source === 'client_merge'` sauf pour la ligne `clients` dont `record_id === ficheId`. Relancer le test ⇒ vert.

- [ ] **Étape 3 : lecture du journal.** `getForClient` accepte un identifiant ou une liste (`.in('client_id', ids)`). `useClientAuditTrail(clientId, autresIds)` : la clé de cache porte la liste triée. `useHistoriqueClient` passe les identifiants de `useFichesAbsorbees(clientId)` et `clientId` à `estEcritureMecanique`. Liste des fiches absorbées inconnue (chargement, erreur) : la Timeline lit la fiche seule et l'erreur s'affiche dans le bandeau d'erreur existant de l'historique, jamais en silence.

- [ ] **Étape 4 : `BandeauFusionnee`.** Props `{ client }`. Lit le survivant par `useClient(client.merged_into)` (nom, numéro). Texte : « Cette fiche a été fusionnée dans <nom> (<numéro>) le <date>. » et un lien « Ouvrir la fiche ». Survivant illisible : « Cette fiche a été fusionnée. » sans lien. Dans `ClientDetail`, quand `client.merged_into` est posé, ce bandeau **remplace** le bandeau « Ce client est archivé » : pas de bouton « Désarchiver » (la base le refuse, tâche 1).

- [ ] **Étape 5 : vérifier.** `node --test scripts/audit-trail.test.mjs`, `npx vite build`, `npm run lint`, `npm run audit:quality` ⇒ verts.

- [ ] **Étape 6 : commit** : `feat(clients): fiche fusionnée, bandeau et Timeline`.

---

### Tâche 8 : règles écrites, recette, mise en service

**Fichiers :**
- Modifier : `CLAUDE.md` (nouvelle section « Fusion de deux fiches client » après « God mode org_admin » ; ligne de la vue `majordhome_clients` : `recherche` n'est plus la dernière colonne, `merged_into` et `merged_at` la suivent ; « Module Mouchard » : source `client_merge`)
- Modifier : `scripts/migration-rehearsal/snapshot.mjs` (`FUNCTIONS` : `client_merge`, `client_merge_preview` et les quatre fonctions internes, à ajouter **après** l'application en production)
- Créer : `docs/recette-2026-12-fusion-clients.md`

- [ ] **Étape 1 : section de `CLAUDE.md`**, en règles qui mordent : écrivain unique `client_merge` ; une seule définition (aperçu = fusion) ; toute nouvelle table qui référence `clients` ou un projet s'ajoute à `client_merge_cibles()`, sinon toute fusion est refusée `fk_inconnue` ; `merged_into` ne s'écrit que par la fonction ; une fiche fusionnée ne se désarchive pas ; refus de la V1 ; limites connues (pas de bouton défaire, appareils non dédoublonnés, second e-mail d'un foyer perdu pour les rapprochements automatiques, retrait d'un import en deux passes quand les deux fiches en viennent).

- [ ] **Étape 2 : recette** (skill `recette-navigateur`), cas numérotés C7xx : la paire vue par Eric (une fiche vide) ; une paire au même client Pennylane ; une paire à deux contrats (refus lisible) ; « Inverser » ; la fiche absorbée ouverte par son ancienne adresse ; la Timeline de la fiche qui reste ; un compte responsable (pas d'entrée de menu).

- [ ] **Étape 3 : `npm run audit:quality`** ⇒ vert. Commit : `docs(clients): fusion de fiches, règles et recette`.

- [ ] **Étape 4 : mise en service, un oui d'Eric par geste, dans cet ordre :**
  1. appliquer `20261204_3_client_merge.sql` (inscrite au registre) ; contrôler `has_function_privilege('anon', …)` faux et `node scripts/permissions-coherence.mjs --env .env.local` ;
  2. ajouter les fonctions à `FUNCTIONS` de `snapshot.mjs`, commit ;
  3. `git push` (le site lit `merged_into` dans la vue : jamais avant l'étape 1) ; suivre le déploiement ;
  4. recette dans le navigateur d'Eric.

---

## Hors de ce plan

Liste « Fiches en double » dans « À corriger » (tranche 2), fusion de deux contrats, dédoublonnage des appareils, bouton « défaire », fusion en masse, fusion de clients dans Pennylane.
