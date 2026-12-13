# Arpet — Lot 1 : créer l'entreprise d'un bloc — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un compte confirmé et sans profil obtient, par un seul appel, une entreprise complète (deux lignes d'organisation, profil administrateur, adhésion, ressource planning), et la base sait dire ce qu'il lui reste à régler.

**Architecture:** Cinq migrations additives dans le dépôt de l'application, chacune avec son essai sur le banc local (`scripts/migration-rehearsal/`). Aucun écran dans ce lot : la page et l'encadré sont le lot 2. Aucun trigger sur `auth.users`. Rien n'est copié d'une autre entreprise.

**Tech Stack:** PostgreSQL (Supabase), plpgsql `SECURITY DEFINER`, banc `snapshot.mjs` / `run.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-13-arpet-creer-mon-compte-design.md` (dépôt de l'application), §6 « Lot 1 ».

**Lieu:** worktree `C:\Dev\Frontend-Majordhome-creer-mon-compte`, branche `feat/creer-mon-compte-lot1` (créée le 13/12 depuis `origin/main` `cc64232e`). Ne jamais toucher `C:\Dev\Frontend-Majordhome` (modifications d'autres sessions).

## Global Constraints

- Base de production partagée avec des entreprises réelles : migrations additives, `CREATE OR REPLACE`, aucun `DROP` de fonction, aucune suppression de ligne.
- Rien n'est appliqué en production sans le oui explicite d'Eric. Les lectures en base réelle se limitent au catalogue et à des comptages.
- Dépôt public : aucun identifiant, e-mail ni nom de client réel dans un commit. « Démonstration » est le seul nom d'entreprise cité.
- Toute fonction `SECURITY DEFINER` : `SET search_path` fixé, `REVOKE EXECUTE … FROM PUBLIC, anon` (`PUBLIC` obligatoire), `GRANT` explicites ensuite, contrôle final `DO $controle$` par NOM qui annule la migration si un droit inattendu reste (forme de `20261220_1`).
- Garde en autorisation positive : `IF (autorisé) IS NOT TRUE THEN RAISE … USING ERRCODE = '42501'`. `auth.uid()` NULL traité en première instruction. Un compte connecté SANS profil est un appelant à essayer à part.
- Une fonction qui prend `org_id` en paramètre sans le dériver d'`auth.uid()` est fermée à `authenticated`.
- Numérotation : `20261221_1` à `20261221_5`. Un essai `assert-<sujet>.sql` par migration, vu échouer avant d'écrire la migration.
- Banc : un relevé frais ne se charge qu'avec `PGOPTIONS="-c check_function_bodies=off"` (défaut connu, ne pas le réparer ici).
- Commande d'essai : `node scripts/migration-rehearsal/run.mjs --port 55433 --migration <fichiers dans l'ordre> --assert scripts/migration-rehearsal/assert-<sujet>.sql`.

## Faits établis le 13/12 (catalogue de production et lecture du code)

- `majordhome.organizations` : `name` et `slug` obligatoires, `slug` unique, `core_org_id` SANS unicité. `core.organizations.slug` : index unique partiel `idx_organizations_slug` (`WHERE slug IS NOT NULL`), relevé après l'écriture du plan qui disait « sans unicité ». 4 entreprises `app_id = 'majordhome'`, dont 1 sans ligne `majordhome.organizations`.
- Seule dépendance dure d'une entreprise neuve : la ligne `majordhome.organizations` (`src/lib/serviceHelpers.js:139-161` lève sans elle ; planning, pipeline, SAV, tournées). Tout le reste a un repli dans le code ou se crée depuis `/settings/*`. `org_provisionner` ne pose donc que cette ligne.
- Trigger `trg_sync_profile_org_membership` (sur `core.profiles`) : à l'insertion d'un profil avec `org_id`, insère l'adhésion `role = app_role`, `status = 'active'`, `ON CONFLICT (org_id, user_id) DO NOTHING`.
- `public.team_member_ensure_for_user(p_core_org_id, p_user_id, p_color)` (dernière version : `20261120_1`) : exige que l'appelant soit `org_admin` par son ADHÉSION, que la cible soit membre active, que la ligne `majordhome.organizations` existe ; idempotente ; rôle planning `admin` pour un `org_admin`.
- `core.create_organization` est réservée au serveur et aux super administrateurs depuis `20261220_1` : `inscription_finaliser` insère elle-même.
- `settings` : une seule clé réservée aujourd'hui, `modules`, écrite en dur dans `public.org_update_settings` ET dans le trigger `core.organizations_garde_modules` (`BEFORE UPDATE OF settings` ; laisse passer `service_role` et un contexte sans jeton ; ne se déclenche pas à l'INSERT). `authenticated` a `UPDATE` direct sur la colonne `settings`.
- Client du portail : ligne de `majordhome.clients` dont `auth_user_id` = le compte.
- Un encadré « Pour démarrer » existe déjà : `src/lib/organisation/demarrage.js` (`etapesDeDemarrage(settings)`, module pur, règles de `identite.js`).
- `auth.role()` et `auth.uid()` ont un stub dans le banc ; `auth.users` n'y existe pas ; les triggers de `core.profiles` et `core.organizations` et `team_member_ensure_for_user` n'y sont pas reproduits.

## Décisions prises en écrivant ce plan

1. **L'état « Pour bien démarrer » reste calculé à un seul endroit, mais c'est le module existant `demarrage.js`, pas la base.** La spec demandait un calcul complet en SQL ; il doublerait les règles de validation d'`identite.js` (deux calculs = deux réponses possibles, ce que la spec interdit). `org_demarrage_etat()` rend donc seulement les quatre faits que le navigateur ne peut pas lire dans `settings` (types d'équipement, tarifs, équipe, clients) ; le lot 2 les branchera dans `etapesDeDemarrage`.
2. **Client du portail : test plus strict que l'écran** — toute ligne `majordhome.clients` portant ce compte, brouillon web compris.
3. **Un compte qui a déjà une adhésion** (invité, sans profil) est refusé : il ne devient pas une entreprise.
4. **La logique de `org_provisionner` vit dans `majordhome.org_provisionner`** (schéma non servi par l'API, fermé à tous sauf serveur) ; `public.org_provisionner` en est l'enveloppe réservée à `service_role`. `inscription_finaliser` appelle la première.

## Review Focus

- Deux appels simultanés de `inscription_finaliser` par le même compte (double clic, deux onglets) : une seule entreprise.
- Nom d'entreprise sans aucun caractère alphanumérique (« ★★★ », emoji) : slug de repli, pas d'erreur de contrainte.
- Compte d'un autre produit de la base, confirmé, sans profil et sans le nom d'entreprise en métadonnées : refusé, rien n'est écrit.
- Un refus ou une erreur au milieu ne laisse rien : ni organisation, ni profil, ni adhésion.
- Les entreprises existantes ne changent pas : aucune colonne de leur ligne `majordhome.organizations` modifiée par le rattrapage, `settings.modules` intact.

---

### Task 1 : Le banc reproduit l'inscription

**Files:**
- Modify: `scripts/migration-rehearsal/bootstrap-pre.sql`, `scripts/migration-rehearsal/snapshot.mjs`, `scripts/migration-rehearsal/README.md`

**Interfaces:**
- Produces: table `auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}')` dans le banc ; triggers de `core.profiles` et `core.organizations` rejoués ; fonctions `core.sync_profile_org_membership`, `core.organizations_garde_modules`, `public.team_member_ensure_for_user`, index unique `(org_id, user_id)` de `core.organization_members`.

- [ ] **Step 1:** Ajouter le stub `auth.users` à `bootstrap-pre.sql`. Les FK réelles vers `auth.users` ne sont pas reproduites : le banc n'en a pas besoin.
- [ ] **Step 2:** Dans `snapshot.mjs` : `core.profiles` et `core.organizations` dans `TRIGGER_TABLES` ; les trois fonctions dans `FUNCTIONS` ; les index uniques de `core.organization_members` et `majordhome.team_members`. Si un index ne peut pas être photographié par le script, le poser dans `bootstrap-pre.sql` avec la définition lue au catalogue.
- [ ] **Step 3:** Refaire le relevé (`node scripts/migration-rehearsal/snapshot.mjs --schema-only`, lecture seule) puis rejouer les deux essais existants.
  Run: `run.mjs` avec `assert-gardes-socle-organisation.sql` (migration `20261220_1`), puis avec `assert-org-settings-cle-reservee.sql` (sa migration `20261130_1`).
  Expected: `[rehearsal] OK` deux fois. Si `assert-gardes-socle` échoue parce que le trigger d'adhésion pose maintenant des lignes qu'il insérait à la main : rendre ses insertions `ON CONFLICT DO NOTHING`, rien d'autre.
- [ ] **Step 4:** Commit `chore(banc) : auth.users, triggers du socle, ressource planning`.

### Task 2 : `org_provisionner`

**Files:**
- Create: `supabase/migrations/20261221_1_org_provisionner.sql`, `scripts/migration-rehearsal/assert-org-provisionner.sql`

**Interfaces:**
- Produces: `majordhome.org_provisionner(p_core_org_id uuid) RETURNS uuid` (identifiant `majordhome.organizations`) ; `public.org_provisionner(p_core_org_id uuid) RETURNS uuid` ; index unique `organizations_core_org_id_key` sur `majordhome.organizations(core_org_id)`.

- [ ] **Step 1: Essai.** Assertions :
  - droits : `public.org_provisionner` — `anon` false, `authenticated` false, `service_role` true ; `majordhome.org_provisionner` — `anon` false, `authenticated` false ;
  - `service_role`, entreprise `app_id = 'majordhome'` sans ligne : rend un uuid ; la ligne existe avec `name` = nom de l'entreprise, `core_org_id` = l'entreprise ;
  - second appel : même uuid, une seule ligne ;
  - entreprise qui a déjà sa ligne : même uuid, `to_jsonb(ligne)` identique avant et après ;
  - slug déjà pris par une autre ligne `majordhome.organizations` : la nouvelle ligne existe, slug différent ;
  - entreprise sans `slug` (NULL) et au nom sans caractère alphanumérique : ligne créée, slug non vide ;
  - identifiant inconnu, ou entreprise d'un autre `app_id` : exception `P0002`, rien d'écrit ;
  - compte connecté `org_admin` appelant `public.org_provisionner` sur sa propre entreprise : `REFUS` ;
  - l'index unique existe (`pg_indexes`).
- [ ] **Step 2:** Jouer sans migration. Expected : échec listant les écarts (fonction absente).
- [ ] **Step 3: Migration.**
  - Bloc `DO` : lever une exception si deux lignes `majordhome.organizations` partagent un `core_org_id` non NULL ; puis `CREATE UNIQUE INDEX IF NOT EXISTS organizations_core_org_id_key ON majordhome.organizations (core_org_id) WHERE core_org_id IS NOT NULL`.
  - `majordhome.org_provisionner` : `SECURITY DEFINER`, `search_path = majordhome, core, public`. Lit l'entreprise `FOR UPDATE` (`P0002` si absente ou `app_id IS DISTINCT FROM 'majordhome'`) ; rend l'`id` existant s'il y en a un ; sinon slug = `COALESCE(NULLIF(slug de l'entreprise, ''), NULLIF(core.generate_slug(name), ''), 'entreprise')`, suffixé de `'-' || left(p_core_org_id::text, 8)` s'il est pris ; insère `(name, slug, core_org_id)` ; rend l'`id`. Aucune autre colonne, aucune autre table.
  - `public.org_provisionner` : garde `IF (auth.role() = 'service_role') IS NOT TRUE THEN RAISE … '42501'`, puis `RETURN majordhome.org_provisionner(p_core_org_id)`.
  - Droits : les deux `REVOKE … FROM PUBLIC, anon, authenticated` ; `GRANT … TO service_role`. Contrôle final par nom.
- [ ] **Step 4:** Rejouer avec la migration, deux fois de suite. Expected : `[rehearsal] OK`.
- [ ] **Step 5:** Commit `feat(socle) : org_provisionner`.

### Task 3 : Marqueurs d'essai réservés

**Files:**
- Create: `supabase/migrations/20261221_2_org_settings_marqueurs_reserves.sql`, `scripts/migration-rehearsal/assert-org-settings-marqueurs.sql`

**Interfaces:**
- Produces: clés réservées de `core.organizations.settings` = `modules`, `statut_commercial`, `essai_depuis`, `est_test`. Signatures de `public.org_update_settings(uuid, jsonb)` et du trigger inchangées.

- [ ] **Step 1: Essai.** Pour chacune des trois nouvelles clés, sur une entreprise fabriquée qui porte `{"statut_commercial":"essai","essai_depuis":"2026-12-13"}` :
  - `org_admin` par `org_update_settings` avec une valeur différente → `42501 cle_reservee`, `settings` inchangé ;
  - avec la valeur identique → passe ;
  - avec une clé libre (`legal_name`) → passe, les marqueurs intacts ;
  - `UPDATE` direct de `settings` par `authenticated` (rôle du jeton) qui change, ajoute ou retire une clé réservée (`settings - 'essai_depuis'`) → `42501` ;
  - `service_role` → passe ; contexte sans jeton (migration) → passe.
- [ ] **Step 2:** Jouer avec `20261130_1` seule. Expected : échec (les trois clés se réécrivent).
- [ ] **Step 3: Migration.** `CREATE OR REPLACE` des deux fonctions à partir de leur définition VIVANTE (`pg_get_functiondef`, pas le fichier), la comparaison sur `modules` étendue aux quatre clés par une boucle sur `ARRAY['modules','statut_commercial','essai_depuis','est_test']`. Rien d'autre ne change. Droits réaffirmés à l'identique. Contrôle final.
- [ ] **Step 4:** Rejouer ; rejouer aussi `assert-org-settings-cle-reservee.sql`. Expected : `OK` deux fois.
- [ ] **Step 5:** Commit `feat(socle) : marqueurs d'essai réservés dans settings`.

### Task 4 : `inscription_finaliser`

**Files:**
- Create: `supabase/migrations/20261221_3_inscription_finaliser.sql`, `scripts/migration-rehearsal/assert-inscription-finaliser.sql`

**Interfaces:**
- Consumes: `majordhome.org_provisionner(uuid)`, `public.team_member_ensure_for_user(uuid, uuid, text)`, trigger d'adhésion.
- Produces: `public.inscription_finaliser() RETURNS jsonb` = `{"org_id": "<uuid core>", "cree": true|false}`. Métadonnées lues dans `auth.users.raw_user_meta_data` : `entreprise_nom` (obligatoire, 2 à 120 caractères après `trim`), `full_name` (facultatif). Codes d'erreur (message de l'exception) : `non_authentifie`, `email_non_confirme`, `profil_existant`, `deja_membre`, `compte_client` (tous `42501`), `nom_entreprise_manquant` (`22023`).

- [ ] **Step 1: Essai.** Comptes fabriqués dans `auth.users`. Assertions :
  - droits : `anon` false, `authenticated` true ;
  - sans jeton (`auth.uid()` NULL, appel en propriétaire) → `42501` ;
  - e-mail non confirmé → `42501`, aucune ligne créée ;
  - confirmé sans `entreprise_nom`, puis avec `'  '`, puis avec un seul caractère → `22023`, aucune ligne créée ;
  - confirmé avec `entreprise_nom = 'Chauffage Essai'` → `cree = true` ; et alors exactement : 1 `core.organizations` (`app_id = 'majordhome'`, `is_active`, `settings` = exactement `{"statut_commercial":"essai","essai_depuis":"<date du jour>"}`, aucune clé `modules`), 1 `majordhome.organizations` liée, 1 profil (`app_role = 'org_admin'`, `org_id`, `app_id = 'majordhome'`, e-mail du compte), 1 adhésion (`org_admin`, `active`), 1 `majordhome.team_members` (`user_id` = le compte, `role = 'admin'`) ;
  - second appel du même compte → même `org_id`, `cree = false`, tous les comptages inchangés ;
  - ce nouvel administrateur appelle `org_update_settings(org, '{"legal_name":"X"}')` → passe ; avec `{"statut_commercial":"client"}` → `42501` ;
  - deux comptes, même nom d'entreprise → deux entreprises, deux slugs différents dans `majordhome.organizations` ;
  - nom « ★★★ » → entreprise créée, slug non vide ;
  - compte avec profil SANS entreprise → `42501 profil_existant`, profil inchangé ;
  - compte avec profil d'une entreprise existante → rend cette entreprise, `cree = false`, aucune ligne créée ;
  - compte sans profil mais avec une adhésion → `42501 deja_membre` ;
  - compte lié à une ligne `majordhome.clients` (`auth_user_id`), brouillon web compris → `42501 compte_client` ;
  - après chaque refus : nombre de lignes de `core.organizations`, `majordhome.organizations`, `core.profiles`, `core.organization_members`, `majordhome.team_members` identique à avant.
- [ ] **Step 2:** Jouer sans la migration. Expected : échec (fonction absente).
- [ ] **Step 3: Migration.** `SECURITY DEFINER`, `search_path = core, majordhome, public`. Dans l'ordre :
  1. `auth.uid()` NULL → refus ;
  2. `PERFORM pg_advisory_xact_lock(hashtextextended('inscription:' || uid, 0))` ;
  3. lire `auth.users` (absent ou `email_confirmed_at IS NULL` → refus) ;
  4. profil présent : `org_id` d'une entreprise `app_id = 'majordhome'` → `RETURN {org_id, cree:false}` ; sinon refus ;
  5. adhésion présente → refus ; client du portail → refus ; nom invalide → refus ;
  6. `INSERT core.organizations (name, slug, app_id, settings)` — slug `COALESCE(NULLIF(core.generate_slug(nom), ''), 'entreprise')`, suffixé de `'-' || left(<nouvel id>::text, 8)` s'il existe déjà dans `core.organizations` ou `majordhome.organizations` (générer l'id avant l'insertion) ;
  7. `PERFORM majordhome.org_provisionner(<id>)` ;
  8. `INSERT core.profiles (id, org_id, email, full_name, app_role, app_id)` ; puis s'assurer de l'adhésion : `UPDATE … SET role = 'org_admin', status = 'active'`, et `INSERT` si aucune ligne touchée ;
  9. `PERFORM public.team_member_ensure_for_user(<id>, uid, NULL)` ;
  10. `RETURN {org_id, cree:true}`.
  Droits : `REVOKE … FROM PUBLIC, anon` ; `GRANT … TO authenticated`. Contrôle final.
- [ ] **Step 4:** Rejouer avec `20261130_1`, `20261220_1`, `20261221_1`, `_2`, `_3`. Expected : `OK`. Rejouer les essais des tâches 2 et 3.
- [ ] **Step 5:** Commit `feat(socle) : inscription_finaliser`.

### Task 5 : `org_demarrage_etat`

**Files:**
- Create: `supabase/migrations/20261221_4_org_demarrage_etat.sql`, `scripts/migration-rehearsal/assert-org-demarrage-etat.sql`

**Interfaces:**
- Produces: `public.org_demarrage_etat() RETURNS jsonb` = `{"types_equipement": bool, "tarifs": bool, "equipe": bool, "clients": bool}`, pour l'entreprise dont l'appelant est `org_admin` actif. Lecture seule (`STABLE`).

- [ ] **Step 1:** Avant d'écrire, lire au catalogue de quelle table d'organisation dépend `org_id` dans `majordhome.pricing_equipment_types`, `pricing_zones`, `pricing_rates`, `clients` (FK → `core.organizations` ou `majordhome.organizations`) et le noter en tête de la migration. Une requête qui filtre sur le mauvais identifiant rend toujours faux sans erreur.
- [ ] **Step 2: Essai.** Entreprise créée par `inscription_finaliser` dans l'essai : les quatre valeurs `false`. Puis une à une : un type d'équipement → `types_equipement` ; une zone seule → `tarifs` reste `false` ; zone + tarif → `true` ; un second membre actif → `equipe` ; un client non brouillon → `clients` (un brouillon web seul → `false`). Les lignes d'une AUTRE entreprise ne comptent pas. Refus `42501` : sans jeton, compte sans profil, membre non administrateur. Droits : `anon` false, `authenticated` true.
- [ ] **Step 3:** Jouer sans la migration (échec), écrire la migration (garde : adhésion `org_admin` active de `auth.uid()`, sinon `42501`), rejouer (`OK`).
- [ ] **Step 4:** Commit `feat(socle) : org_demarrage_etat`.

### Task 6 : Rattrapage des entreprises existantes

**Files:**
- Create: `supabase/migrations/20261221_5_rattrapage_entreprises.sql`, `scripts/migration-rehearsal/assert-rattrapage-entreprises.sql`

- [ ] **Step 1: Essai** (sur les données du banc) : après la migration, aucune entreprise `app_id = 'majordhome'` sans ligne `majordhome.organizations` (c'est la mesure `core_orgs_sans_ligne_mdh`) ; toutes portent `statut_commercial` ; exactement une porte `est_test = true` et c'est « Démonstration » ; pour chaque entreprise, `settings` avant ⊆ `settings` après (aucune clé perdue ni changée, `modules` compris) ; les lignes `majordhome.organizations` qui existaient sont identiques.
- [ ] **Step 2:** Jouer sans la migration : échec.
- [ ] **Step 3: Migration.** Pour chaque entreprise sans ligne : `PERFORM majordhome.org_provisionner(id)`. « Démonstration » désignée par `name ILIKE 'Démonstration%'` : exception si le nombre de lignes trouvées n'est pas 1 ; lui poser `est_test = true` et `statut_commercial = 'essai'`. Les autres : `statut_commercial = 'client'` là où la clé est absente. Écritures par `settings = settings || '{…}'`. Bloc final : exception si une entreprise reste sans ligne ou sans statut.
- [ ] **Step 4:** Rejouer deux fois (rejouable : le second passage ne change rien). Expected : `OK`.
- [ ] **Step 5:** Commit `chore(socle) : rattrapage des entreprises existantes`.

### Task 7 : Documenter, puis la production

- [ ] **Step 1:** `CLAUDE.md` de l'application : une puce « Création d'entreprise » (les trois fonctions, qui peut les appeler, les quatre clés réservées, « ne rien écrire dans `settings.modules` à la création », l'état de démarrage assemblé dans `demarrage.js`). `scripts/migration-rehearsal/README.md` : ce que le banc reproduit désormais. Recopier ce plan dans `docs/superpowers/plans/2026-12-13-arpet-lot1-creer-entreprise.md`. Commit.
- [ ] **Step 2:** Rejouer la chaîne complète (toutes les migrations du lot, tous les essais du lot, plus les deux essais existants) ; `npm run lint` ; `node scripts/permissions-coherence.mjs` (0 erreur attendue).
- [ ] **Step 3: ARRÊT — demander à Eric le oui pour la production.** Lui dire ce qui change pour lui : rien de visible ; l'entreprise sans planning reçoit sa ligne ; les entreprises reçoivent leur statut (cliente, ou essai pour « Démonstration »).
- [ ] **Step 4:** Sur son oui : appliquer les cinq migrations dans l'ordre (`apply_migration`, nom = nom du fichier). Preuves : droits au catalogue ; empreinte (`md5(prosrc)`) des fonctions = celle des fichiers ; appel anonyme réel par l'API de `inscription_finaliser`, `org_provisionner`, `org_demarrage_etat` → refusé ; `core_orgs_sans_ligne_mdh` = 0 ; nombre d'organisations, de profils et d'adhésions inchangé ; `permissions-coherence.mjs`.
- [ ] **Step 5:** Relire `git diff origin/main..HEAD`, pousser, ouvrir la PR.

**Ce que ce lot ne prouve pas en production :** qu'un vrai compte confirmé obtient son entreprise. Cet essai demande de créer un compte réel ; il se fait avec la page, au lot 2 (« parcours complet joué sur app.arpet.ai »). D'ici là la preuve est celle du banc.
