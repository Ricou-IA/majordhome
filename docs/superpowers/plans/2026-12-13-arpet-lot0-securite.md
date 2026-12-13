# Arpet « Créer mon compte » — Lot 0 : fermer les gardes du socle — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plus aucun appelant anonyme ou sans profil ne peut créer ou modifier une entreprise ni changer un rôle, dans la base de l'application puis dans celle de Baikal.

**Architecture:** Une migration par base. Chacune réécrit la garde des fonctions fautives en autorisation positive (à partir de la définition VIVANTE de la base, jamais de celle de l'autre base : les corps diffèrent), puis retire `EXECUTE` à `PUBLIC` et `anon` et ré-accorde explicitement à qui en a besoin. La preuve est un essai annulé joué sous chaque rôle, pas une relecture.

**Tech Stack:** PostgreSQL 17 (Supabase), fonctions `SECURITY DEFINER` plpgsql, harnais `scripts/migration-rehearsal/` côté application, Supabase CLI côté Baikal.

**Spec:** `2026-12-13-arpet-creer-mon-compte-design.md` (même dossier), §6 lot 0.

Ce plan est le premier de cinq (un par lot). Les lots 1 à 4 auront chacun le leur, écrits après la mise en production de celui-ci.

## Global Constraints

- Base de l'application : projet `ejqqqwudmizqisdkxohw`. Base de Baikal : projet `odspcxgafcqxjzrarsqf`. Production dans les deux cas, partagée avec des entreprises réelles.
- Rien n'est appliqué en production sans le oui explicite d'Eric, base par base.
- Dépôts `Ricou-IA/majordhome` et `Ricou-IA/Frontend-Baikal` PUBLICS : la migration n'est poussée qu'APRÈS son application en production (un commit qui décrit une faille encore ouverte ne part pas). Aucune donnée de production dans un fichier.
- Application : travailler dans un worktree neuf de `C:\Dev\Frontend-Majordhome` (le checkout principal porte des modifications d'autres sessions ; il est 12 commits devant et 40 derrière `origin/main` — partir de `origin/main`).
- Migrations additives ; `CREATE OR REPLACE` uniquement ; aucune suppression de fonction.
- `REVOKE EXECUTE … FROM PUBLIC, anon` — `PUBLIC` n'est pas optionnel. Après un `REVOKE FROM PUBLIC`, `authenticated` et `service_role` perdent l'accès hérité : les ré-accorder explicitement là où le tableau ci-dessous le dit.
- Garde en autorisation positive : `IF auth.uid() IS NULL THEN RAISE` en première instruction, puis `IF (condition d'autorisation) IS NOT TRUE THEN RAISE EXCEPTION … USING ERRCODE = '42501'`. Un refus lève une exception, il ne rend plus `{success:false}`.
- Droits vérifiés par `has_function_privilege`, jamais en relisant la migration.
- Baikal : appliquer par `npx supabase db query --linked -f <fichier>` puis `npx supabase migration repair --linked --status applied <version>`, jamais `db push`.

### Constat lu au catalogue le 13/12/2026 (les deux bases, sauf mention)

| Fonction (`core`, enveloppe `public` de même nom) | Défaut | Effet réel |
|---|---|---|
| `create_organization(text,text,text,text,jsonb,text)` | `IF v_caller_role != 'super_admin'` sauté si pas de profil ; ouverte à `anon` | un anonyme crée une entreprise |
| `update_organization(uuid,text,text,text,jsonb,boolean,text)` | idem | un anonyme renomme, désactive, réécrit `settings` de n'importe quelle entreprise |
| `update_user_role(uuid,text,text,text)` | `auth.uid()` NULL refusé, mais un compte connecté SANS profil passe toutes les comparaisons (`NULL != …`) tant que le nouveau rôle n'est ni `org_admin` ni `team_leader` | un compte sans profil rétrograde n'importe qui (administrateur ou super admin) vers `user` ou vers une valeur arbitraire |
| `get_invitations(uuid,boolean,boolean)` | `IF NOT v_is_super_admin AND …` sauté (NULL) pour un anonyme | aucune fuite aujourd'hui (le filtre de la requête rend zéro ligne), garde à durcir |
| `delete_organization(uuid,boolean)` | garde correcte | ouverte à `anon` sans raison |
| `get_admin_stats(uuid)`, `get_pending_users(…)`, `get_users_for_admin(…)` | gardes correctes (`is_super_admin()` / `is_org_admin()` rendent `false`, jamais NULL) | ouvertes à `anon` sans raison |
| `update_member_role(uuid,uuid,text,text,text)` — base de Baikal seulement | garde correcte | ouverte à `anon` (déjà fermée côté application) |

Signatures de `get_pending_users` et `get_users_for_admin` : elles diffèrent entre les deux bases (Baikal a un `p_app_id` en plus). Lire `pg_get_function_identity_arguments` dans la base visée.

### Qui doit garder `EXECUTE` après la migration

| | Base de l'application | Base de Baikal |
|---|---|---|
| `create_organization`, `update_organization`, `delete_organization` | `service_role` seul (aucun appel dans `src/`, `supabase/functions/`, `scripts/` au 13/12) | `authenticated`, `service_role` (appelées par `src/services/organization.service.js`) |
| `update_user_role`, `get_admin_stats`, `get_invitations`, `get_pending_users`, `get_users_for_admin` | `authenticated`, `service_role` | `authenticated`, `service_role` (appelées par `users.service.js`, `admin.service.js`, `invitations.service.js`) |
| `update_member_role` | inchangé | `authenticated`, `service_role` |

Vaut pour la fonction `core` ET son enveloppe `public`.

## Review Focus

1. Compte connecté sans profil (il y en a 15 dans la base de l'application, et le lot 2 en créera à chaque inscription entre la confirmation et la finalisation) : chaque fonction écrivante doit le refuser → essais de la tâche 1, étape 1.
2. Super admin légitime dans Baikal : la page `/admin/organizations` et la page Utilisateurs doivent marcher après la migration → tâche 2, étapes 1 et 5.
3. `service_role` (Edge Functions) : `auth.uid()` y est NULL. `create_organization` doit rester utilisable en `service_role` pour le lot 1 → la garde autorise `auth.role() = 'service_role'` avant de tester `auth.uid()` ; essai dédié en tâche 1.
4. `team_leader` dans `update_user_role` : la borne « même organisation » ne vaut que pour `org_admin`. Un `team_leader` ne peut déjà modifier personne de niveau ≤ 3, mais peut toucher un `user` d'une AUTRE organisation → la garde réécrite impose la même organisation à tout appelant non super admin ; essai dédié.
5. Appelant d'une entreprise désactivée : hors périmètre de ce lot (lot 3), aucun essai ici — noté pour que le relecteur ne le cherche pas.

---

### Task 1: Base de l'application

**Files:**
- Create: `supabase/migrations/20261220_1_gardes_socle_organisation.sql` (vérifier le dernier numéro au moment d'écrire ; au 13/12 le dernier fichier est `20261219_1_…`)
- Create: `scripts/migration-rehearsal/assert-gardes-socle-organisation.sql`
- Modify: `scripts/migration-rehearsal/snapshot.mjs` — ajouter à `FUNCTIONS` les fonctions du tableau qui n'y sont pas, et `core.is_super_admin`, `core.is_org_admin`
- Modify: `CLAUDE.md` — une ligne dans le paragraphe multi-tenant (étape 6)

**Interfaces:**
- Consumes: rien.
- Produces: `core.create_organization(...)` appelable en `service_role` (rend `jsonb {success, org_id, slug}` inchangé en cas de succès) — le lot 1 s'appuie dessus. Tout refus = exception `42501`.

- [ ] **Step 1: Écrire l'essai qui échoue** — `assert-gardes-socle-organisation.sql`, dans le style des `assert-*.sql` voisins (bloc `DO`, `set_config('request.jwt.claims', …, true)` + `SET LOCAL ROLE`, tout dans une transaction annulée). Assertions, une par ligne :

```
-- Privilèges (pour chaque fonction du tableau, schémas core ET public)
has_function_privilege('anon', oid, 'EXECUTE') = false
has_function_privilege('authenticated', oid, 'EXECUTE') = false   -- create/update/delete_organization
has_function_privilege('authenticated', oid, 'EXECUTE') = true    -- les cinq autres
has_function_privilege('service_role', oid, 'EXECUTE') = true     -- toutes

-- Comportement
anon                      : public.create_organization('X')                    → exception 42501
anon                      : public.update_organization(<org A>, p_name => 'X') → exception 42501, nom de A inchangé
connecté sans profil      : public.update_user_role(<org_admin de A>, 'user')  → exception 42501, rôle inchangé
connecté sans profil      : public.update_user_role(<org_admin de A>, 'toto')  → exception 42501
team_leader de A          : public.update_user_role(<user de B>, 'user')       → exception 42501
org_admin de A            : public.update_user_role(<user de A>, 'team_leader')→ succès, rôle changé
org_admin de A            : public.update_user_role(<user de A>, 'super_admin')→ exception 42501
service_role              : core.create_organization('Essai', p_app_id => 'majordhome') → success = true
super_admin               : core.update_organization(<org A>, p_name => 'Y')   → success = true
anon                      : public.get_invitations()                            → exception 42501
```

Les comptes et organisations A et B sont créés par l'essai lui-même dans la transaction, jamais pris en production.

- [ ] **Step 2: Le jouer pour le voir échouer** — avec la commande du harnais décrite dans `scripts/migration-rehearsal/` (README ou en-tête de `snapshot.mjs`). Attendu : échec dès la première assertion de privilège (`anon` = true).

- [ ] **Step 3: Écrire la migration.** Pour chaque fonction dont la garde change (`core.create_organization`, `core.update_organization`, `core.update_user_role`, `core.get_invitations`) : partir de `pg_get_functiondef` de la base de l'application, ne changer QUE la garde.
  - `create_organization`, `update_organization` : autorisé si `auth.role() = 'service_role'`, sinon si `auth.uid()` non NULL et `core.is_super_admin()`.
  - `update_user_role` : après la lecture du profil de l'appelant, refuser si ce profil n'existe pas ; refuser si l'appelant n'est pas super admin et que la cible n'est pas de son organisation (quel que soit son rôle) ; refuser tout `p_new_app_role` hors de `('org_admin','team_leader','user')` ; remplacer chaque `!=` portant sur une variable par `IS DISTINCT FROM`. Les messages métier existants (« niveau égal ou supérieur »…) restent des retours `{success:false}` : seuls les refus d'AUTORISATION deviennent des exceptions.
  - `get_invitations` : `IF (coalesce(v_is_super_admin,false) OR core.is_org_admin(v_current_user_org_id)) IS NOT TRUE THEN RAISE`.
  - Puis, pour chaque fonction du tableau, `core` et `public` : `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` suivi des `GRANT` du tableau « Qui doit garder ».

- [ ] **Step 4: Rejouer l'essai** — attendu : toutes les assertions passent.

- [ ] **Step 5: Mesure de cohérence** — `node scripts/permissions-coherence.mjs --env .env.local` : aucun nouvel écart.

- [ ] **Step 6: Documenter et committer (sans pousser).** Dans `CLAUDE.md`, paragraphe multi-tenant, une ligne : « Fonctions du socle `create/update/delete_organization` : `service_role` seul ; `update_user_role` exige un profil et la même organisation (migration `20261220_1`, harnais `assert-gardes-socle-organisation.sql`). » Commit : `fix(socle) : gardes des fonctions d'organisation et de rôle`.

- [ ] **Step 7: ARRÊT — demander à Eric le oui pour appliquer en production.** Lui dire en une phrase ce qui change pour lui (rien de visible). Sur son oui : appliquer selon la procédure de migration du dépôt, vérifier l'inscription dans `supabase_migrations.schema_migrations`.

- [ ] **Step 8: Preuve en production.**
  - Catalogue : la requête de privilèges de l'étape 1 sur la base réelle → `anon` = false partout.
  - Appel réel anonyme : `POST https://ejqqqwudmizqisdkxohw.supabase.co/rest/v1/rpc/create_organization` et `…/update_organization` avec la seule clé publique (corps : un nom factice ; pour `update`, un uuid inexistant) → refus (401/403/404 ou `42501`), et `select count(*) from core.organizations` inchangé avant/après.
  - Puis seulement : pousser la branche et ouvrir la PR.

### Task 2: Base de Baikal

**Files:**
- Create: `supabase/migrations/20261220100000_gardes_socle_organisation.sql` (dépôt `Frontend-Baikal`)
- Create: `supabase/migrations/essais/20261220100000_gardes_socle_organisation.essai.sql` — même liste d'assertions que la tâche 1, étape 1, avec les différences ci-dessous (suivre l'emplacement des essais SQL existants du dépôt, ex. `supabase/functions/baikal-test/essai-ouvrir/`, s'il y a une convention plus proche)
- Modify: `CLAUDE.md` — une ligne sous « Comptes, droits, étages »

**Interfaces:**
- Consumes: rien de la tâche 1 (bases indépendantes).
- Produces: rien pour les lots suivants.

Différences avec la tâche 1 :
- `authenticated` GARDE `EXECUTE` sur `create/update/delete_organization` (la console les appelle en super admin).
- Assertions en plus : `anon` = false sur `update_member_role` (`core` et `public`) ; super admin : `public.create_organization('Essai')` → `success = true` ; `org_admin` : `public.create_organization('Essai')` → exception `42501`.
- `core.update_user_role` de Baikal porte déjà le refus `site_base_dediee` (`core.compte_sur_base_dediee`) : partir de SA définition vivante et conserver ce refus tel quel.
- Pas d'autorisation `service_role` à ajouter si la définition vivante n'en a pas besoin : vérifier d'abord si une Edge Function appelle ces RPC en `service_role` (`Grep rpc\('(create|update|delete)_organization'` dans `supabase/functions/`) ; au 13/12, aucune.

- [ ] **Step 1: Écrire l'essai** (fichier ci-dessus), le jouer sur la base liée par `npx supabase db query --linked -f` — c'est une transaction annulée, elle n'écrit rien. Attendu : échec sur `anon` = true.
- [ ] **Step 2: Écrire la migration** — mêmes règles que tâche 1 étape 3, à partir des définitions de la base de Baikal.
- [ ] **Step 3: Répétition sans écriture** — jouer migration + essai enchaînés dans UNE transaction terminée par `ROLLBACK` (fichier temporaire hors dépôt) sur la base liée. Attendu : toutes les assertions passent, rien n'est écrit.
- [ ] **Step 4: ARRÊT — oui d'Eric**, puis `db query --linked -f` de la migration et `migration repair --linked --status applied 20261220100000`.
- [ ] **Step 5: Preuve en production.** Privilèges au catalogue ; appel anonyme réel sur `…odspcxgafcqxjzrarsqf.supabase.co/rest/v1/rpc/create_organization` et `update_organization` → refus, compte d'organisations inchangé ; dans la console locale (`npm run dev`), connecté en super admin de recette : `/admin/organizations` liste, la page Utilisateurs d'ARPET liste, « En attente » charge — aucune erreur console ni réseau.
- [ ] **Step 6: Committer, relire `git diff origin/main..<branche>`, pousser, PR.** Ligne `CLAUDE.md` : « `create/update_organization`, `update_user_role` : garde positive, fermées à `anon` (migration `20261220100000`). »

### Task 3: Clore

- [ ] Recopier le document de conception dans `docs/superpowers/specs/2026-12-13-arpet-creer-mon-compte-design.md` du dépôt de l'application (il ne décrit plus de faille ouverte), le committer avec la PR de la tâche 1.
- [ ] Dans le même dépôt, ajouter en tête de `docs/superpowers/plans/2026-09-03-onboarding-habitat-energies.md` : « Lot 0.1 fait le <date> par `20261220_1`. »
- [ ] Rendre compte à Eric : ce qui est fermé, les deux preuves, ce qui reste (lots 1 à 4).
