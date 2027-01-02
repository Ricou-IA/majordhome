# Répétition locale des migrations

Cluster PostgreSQL **jetable** (binaires `initdb`/`postgres` du PATH, port 55432) alimenté par une
photographie **en lecture seule** de la prod, pour exécuter une migration et ses assertions **avant**
de la livrer. Rien n'est écrit en prod : `snapshot.mjs` n'appelle que `exec_sql` avec des `SELECT`.

```bash
# 1. Photographier la prod (DST_URL / DST_KEY = clé service_role du projet cible)
node scripts/migration-rehearsal/snapshot.mjs --env C:/Dev/Frontend-Majordhome/.env.local

# 2. Répéter une migration + vérifier
node scripts/migration-rehearsal/run.mjs \
  --migration supabase/migrations/20260913_1_referentiel_equipements_expansion.sql \
  --assert scripts/migration-rehearsal/assert-m1.sql

# Sans migration : contrôle que le cluster reflète bien la prod
node scripts/migration-rehearsal/run.mjs --assert scripts/migration-rehearsal/assert-baseline.sql
```

- `snapshot.mjs --schema-only` ne relit que le schéma (catalogue), pas les données : suffisant quand les assertions
  fabriquent leurs propres lignes (`scratch/data.json` = `{}`), et sans charge sur la prod.
- **Schéma frais qui ne se charge plus (2026-12-13)** : des fonctions PL/pgSQL listées dans `FUNCTIONS` déclarent en
  `%ROWTYPE` des tables absentes de `TABLES` (`rag_documents`, `rag_document_cibles`…), refusées à la création.
  Contournement : `PGOPTIONS="-c check_function_bodies=off" node scripts/migration-rehearsal/run.mjs …` (les corps
  sont alors compilés au premier appel, pas à la création). À réparer en ajoutant ces tables (`data: false`).
- `--keep` laisse le cluster démarré (`psql -h localhost -p 55432 -U postgres rehearsal`).
- Le sous-ensemble de tables/vues/fonctions/policies est déclaré en tête de `snapshot.mjs` ;
  le DDL est régénéré depuis les catalogues (`format_type`, `pg_get_constraintdef`,
  `pg_get_functiondef`, `pg_get_viewdef`, `pg_policies`) : ce qui est répété est ce qui est en prod.
- `bootstrap-pre.sql` reproduit rôles Supabase, `auth.uid()` (lit `request.jwt.claim.sub`) et les
  **ACL par défaut** observées (`majordhome` : `authenticated` = arwd, pas de `service_role`, plus d'`anon`
  depuis `20261029_1` ; `public` : tout à `anon`/`authenticated`/`service_role`, mais `bootstrap-post.sql` retire
  `anon` des vues `majordhome_*` comme en prod) — c'est ce qui rend testables les `REVOKE … FROM anon` et
  `GRANT … TO service_role` d'une migration. Les ACL **par objet** ne sont pas photographiées : une assertion qui
  dépend d'un GRANT/REVOKE d'une migration passée doit rejouer cette migration dans la chaîne.
- Les assertions sont des blocs `DO $$ … RAISE EXCEPTION … $$` : un écart fait échouer le run.
- `scratch/` (données, cluster, logs) est ignoré par git.

## `assert-baseline.sql` — quand le ré-aligner

Le contrôle « sans migration » ne code **aucun compte d'activité** (équipements, certificats,
clients…) : ces chiffres bougent chaque jour en prod et ne prouvent rien, `run.mjs` ayant déjà
chargé `data.json` ligne à ligne. Il vérifie la structure (fonctions, triggers, vues +
`security_invoker`, RLS/policies, enum, colonne GENERATED, ACL), les invariants tenus par les
triggers de prod (typé ⇒ catégorie du type, code de catégorie dénormalisé) et les seuls comptes
stables : 14 types d'équipement, 11 membres d'équipe, 11 valeurs d'enum. Le `NOTICE` final
affiche les volumes du snapshot à titre indicatif.

Il faut l'éditer quand, et seulement quand :
- un objet entre ou sort des listes `FUNCTIONS` / `TRIGGER_TABLES` / `VIEWS` / `POLICY_TABLES`
  de `snapshot.mjs` → même changement dans le §1 ;
- un type d'équipement ou un membre d'équipe est créé/supprimé en prod → §3 (le message d'erreur
  le dit) ;
- M2 (`20260920_1`, drop de l'enum `equipment_category`) est passée en prod → retirer le contrôle
  d'enum du §1 et du bilan.

Un simple snapshot plus récent ne doit **jamais** exiger de le toucher : si c'est le cas, c'est
un compte volumétrique qui s'est glissé dedans, à retirer. Les `assert-m*.sql` / `assert-<sujet>.sql`
restent, eux, figés sur la prod du jour où la migration a été répétée (chiffres de reprise).

## Pièges vécus (2026-10-26, migrations de droits `20261028_3` / `_4`)

- Le stub `storage.objects` de `bootstrap-pre.sql` a RLS et `foldername`, donc une policy Storage se
  répète ; mais les policies Storage existantes (`20260809_2`) ne sont **pas** photographiées : une
  assertion fonctionnelle doit recréer `product_documents_org_select` si elle manque — sans SELECT policy,
  un `DELETE … WHERE` touche 0 ligne pour tout le monde (faux positif vécu).
- Un snapshot pris **après** la mise en prod d'une migration exige que ses nouvelles fonctions soient
  listées dans `FUNCTIONS` (vécu : `user_can` absente ⇒ l'assertion `20261028_3` échouait sur un snapshot
  frais). Étendre la liste, ne pas contourner.

## Piège vécu (2026-12-04) : la photo a fait redémarrer la production

`snapshot.mjs` lisait chaque table en UN `json_agg`. Avec `majordhome.clients` passée à « toutes les colonnes »
(20 258 fiches depuis l'import de Cimaj), l'appel a rendu 520 et PostgreSQL a redémarré dans la foulée : deux
minutes d'API indisponible ou instable pour toutes les organisations. Depuis, les lignes sont lues **par pages de
2 000** (`PAGE`) : ne pas revenir à un appel par table, et compter les lignes avant d'ajouter une table avec ses
données. Après un échec de photo, vérifier `select pg_postmaster_start_time()` avant de relancer.

Quand les assertions fabriquent leurs propres fiches, il n'est pas nécessaire de reprendre les données :
`schema-generated.sql` neuf et `data.json` ancien se rejouent ensemble (la photo échoue après le schéma).

## Création d'entreprise (2026-12-13, migrations `20261221_1` à `_5`)

Ce que le banc reproduit depuis ce lot :

- `auth.users` (stub de `bootstrap-pre.sql` : `id`, `email`, `email_confirmed_at`, `raw_user_meta_data`) — les FK de la
  prod vers cette table ne sont pas reproduites ; un essai fabrique ses comptes par `INSERT INTO auth.users`.
- Les triggers `trg_sync_profile_org_membership` (`core.profiles`) et `organizations_garde_modules`
  (`core.organizations`), et les index uniques `core.organization_members(org_id, user_id)`,
  `core.organizations(slug)`, `majordhome.team_members(org_id, user_id)` (`bootstrap-post.sql`, définitions lues au
  catalogue). Les triggers `updated_at` de ces tables (`config.handle_updated_at`) ne le sont pas.
- `public.team_member_ensure_for_user`, `core.sync_profile_org_membership`, `core.organizations_garde_modules`
  (`FUNCTIONS` de `snapshot.mjs`).

La chaîne complète du lot (le banc n'a aucune donnée, chaque essai fabrique ses lignes) :

```bash
M=supabase/migrations; A=scripts/migration-rehearsal
PGOPTIONS="-c check_function_bodies=off" node $A/run.mjs --port 55433 \
  --migration $M/20261130_1_org_settings_cle_reservee.sql --migration $M/20261220_1_gardes_socle_organisation.sql \
  --migration $M/20261221_1_org_provisionner.sql --migration $M/20261221_2_org_settings_marqueurs_reserves.sql \
  --migration $M/20261221_3_inscription_finaliser.sql --migration $M/20261221_4_org_demarrage_etat.sql \
  --migration $A/fixture-rattrapage-entreprises.sql --migration $M/20261221_5_rattrapage_entreprises.sql \
  --assert $A/assert-rattrapage-entreprises.sql --assert $A/assert-org-provisionner.sql \
  --assert $A/assert-org-settings-marqueurs.sql --assert $A/assert-inscription-finaliser.sql \
  --assert $A/assert-org-demarrage-etat.sql --assert $A/assert-gardes-socle-organisation.sql
```

- `fixture-rattrapage-entreprises.sql` se joue en `--migration` juste AVANT le rattrapage : il fabrique les entreprises
  d'avant et en prend la photo ; `assert-rattrapage-entreprises.sql` passe en PREMIER (il compte les entreprises, que
  les essais suivants font grossir).
- Les essais partagent une base : deux essais ne doivent pas fabriquer le même `slug` (index unique de
  `core.organizations`).
- `assert-org-settings-cle-reservee.sql` (20261130_1) dépend de données photographiées (un administrateur réel) : il
  échoue sur un banc sans données, ce n'est pas une régression. Les clés réservées sont couvertes par
  `assert-org-settings-marqueurs.sql`.
- Deux appels simultanés ne se prouvent pas dans un fichier d'assertions (une seule session) : les jouer à la main
  sur un cluster gardé (`--keep`) avec deux `psql`.
- **Droits (20270108_1 et _2)** : `fixture-droits.sql` (schéma `droits_essai`, deux entreprises et leurs profils), puis
  `assert-droits-portee.sql` et `assert-droits-gardes.sql` ; lot 3 (`20270109_1` et `_2`, mêmes données d'essai) :
  `assert-droits-gestes.sql` et `assert-droits-interventions.sql` ; lot 4 (`20270110_1` et `_2`) : `assert-droits-lecture.sql`,
  puis `assert-droits-lecture-modules.sql` (`20270111_1` et `_2`) ; chacun doit échouer si l'on retire la seconde migration de
  son lot ; lot 5 : `assert-droits-historique.sql` (`20270112_1`), et toute la série rejouée avec `20270112_2` ; `parite-droits.mjs` compare ensuite l'écran et la base
  (1 200 verdicts). Joués le 2026-12-30 sur un cluster local bâti à la main sur le catalogue de la production, pas par
  `run.mjs` (clé absente du poste) : vérifier d'abord que `TABLES` et `FUNCTIONS` de `snapshot.mjs` couvrent ce que la fixture lit.
