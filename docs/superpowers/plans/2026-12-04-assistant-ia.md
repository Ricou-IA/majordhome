# Assistant IA, bêta « explorer la base » — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une page « Assistant » où l'administrateur de Mayer pose une question en français sur ses données, reçoit une liste avec liens vers les fiches, voit comment la question a été comprise, et signale une réponse fausse.

**Architecture:** un modèle Claude reçoit une carte de la base (produite par script) et des notes écrites à la main, et rend une requête SQL par un outil strict ; l'edge `assistant-base` l'exécute au jeton de l'utilisateur par une RPC en lecture seule ; le modèle ne voit jamais une ligne. Tout passe par le socle IA existant (crédits, journal, modules ouverts par Baikal).

**Tech Stack:** React 18 + Vite, TanStack Query v5, Tailwind ; Supabase (Postgres, RLS, edge functions Deno) ; SDK Anthropic déjà embarqué par `supabase/functions/_shared/ia.ts` ; tests `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-04-assistant-ia-design.md` (à lire avant toute tâche ; les numéros de § ci-dessous y renvoient).

## Global Constraints

- Français pour l'interface et les messages, anglais pour le code. Messages courts, une phrase.
- **Aucun geste de production sans le oui d'Eric pour ce geste** : appliquer une migration, déployer une edge, poser un secret, pousser sur `main`, ouvrir un module. Les tâches 1 à 8 ne font aucun de ces gestes ; la tâche 9 les liste.
- Jamais de preview tools ni de serveur de dev. Vérification : `npx vite build`, `npm run lint`, `npm run audit:quality`.
- Travail sur `main`, sans worktree. D'autres sessions écrivent sur le même `main` : commit **par chemin** (`git add -- <fichiers>` puis `git commit --only -m "…" -- <fichiers>`). `package.json` porte des modifications d'une autre session : n'y indexer que ses propres lignes (`git add -p package.json`, contrôle par `git diff --cached --stat`). Ne jamais toucher `supabase/functions/_shared/mailCorps.js`, `mailRedaction.js`, `smsCampaigns.js`, `webshop/emailTemplates.js` ni `docs/recette-fichiers/`.
- Les copies Deno ne s'éditent jamais à la main : `npm run sync:tournee-engine` après toute modif d'un module pur copié.
- Charte multi-tenant de `CLAUDE.md` : RLS dès la création, `REVOKE … FROM PUBLIC, anon`, garde positive (`IS NOT TRUE THEN refuser`), écritures par RPC `service_role`, `GRANT SELECT … TO service_role` sur toute table lue par une vue publique, vues en `security_invoker`.
- Composants ≤ 500 lignes, aucune règle dans un composant (elle va dans `src/lib/assistant/`), boîte commune `src/components/ui/`, chargement en blocs gris (`ui/squelette.jsx`), bouton principal `variant="primary"`.
- Valeurs fixées par le cadrage : question ≤ 500 caractères ; 200 lignes affichées ; total compté jusqu'à 500 ; délai 5 s ; 6 échanges précédents au plus ; une seule correction après une erreur SQL ; historique de 20 questions.
- Le modèle ne reçoit jamais une ligne de résultat, ni une valeur citée par une erreur SQL.

## Review Focus

1. **Requête qui cite un autre schéma ou une fonction de réglage** (`majordhome.clients`, `net.http_request_queue`, `set_config(…)`) : refusée avant exécution, message « requête refusée ». Test : tâche 2, assertions 6 et 7.
2. **Résultat vide parce que la colonne n'est jamais remplie** : le modèle doit répondre `impossible` avec sa raison ; l'écran l'affiche comme une réponse, signalable. Test : tâche 3 (`lireReponseModele`), tâche 7 (rendu).
3. **Erreur SQL qui cite une valeur** (`invalid input syntax for type integer: "Dupont"`) : la valeur n'atteint pas le modèle. Test : tâche 3 (`nettoyerErreurSql`).
4. **Question très longue, vide, ou faite de blancs** : refusée par l'écran et par l'edge avec le même code. Test : tâche 3 (`validerQuestion`).
5. **Résultat de 0 ligne, de 201 lignes, de 501 lignes, colonnes au nom en double ou valeur objet / tableau** : affichage sans plantage, libellé exact du compte. Test : tâche 3 (`mettreEnForme`, `libelleLignes`).

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `supabase/migrations/20261204_2_assistant_base.sql` | tables `assistant_questions`, `assistant_signalements`, vues, RPC |
| `scripts/migration-rehearsal/assert-assistant-base.sql` | assertions du harnais |
| `src/lib/assistant/codes.js` | codes ↔ messages (copié Deno) |
| `src/lib/assistant/question.js` | validation, outil du modèle, consigne, lecture de la réponse, nettoyage d'erreur (copié Deno) |
| `src/lib/assistant/resultat.js` | mise en forme du résultat (copié Deno) |
| `src/lib/assistant/notesBase.js` | notes écrites à la main (copié Deno) |
| `src/lib/assistant/carte.js` | construction de la carte et de l'inventaire de la dette (pur, utilisé par le script) |
| `src/lib/assistant/liens.js`, `src/lib/assistant/ecran.js` | liens vers les fiches, règles de la page (front) |
| `scripts/assistant/*.test.mjs` | tests des modules purs (`npm run audit:assistant`) |
| `scripts/assistant/carte-base.mjs` | génère la carte depuis la production (lecture seule) |
| `supabase/functions/assistant-base/carteBase.json` | la carte embarquée par l'edge (générée) |
| `docs/assistant/dette-base.md` | inventaire de la dette (généré) |
| `supabase/functions/assistant-base/index.ts` | l'edge |
| `src/shared/services/assistantBase.service.js`, `src/shared/hooks/useAssistantBase.js` | appels et cache |
| `src/apps/artisan/pages/Assistant.jsx`, `src/apps/artisan/components/assistant-base/*.jsx` | la page |
| `scripts/assistant/banc-base.mjs`, `scripts/assistant/data/banc-base.json` | le banc |

---

### Task 1: Module `exploration_base` et usage `question_base`

**Files:**
- Modify: `src/lib/modules.js` (`CATALOGUE`, `ROUTES_PAR_MODULE`), `src/lib/ia/credits.js` (`USAGES`)
- Test: `scripts/modules.test.mjs`, `scripts/ia/credits.test.mjs`

**Interfaces:**
- Produces: clé de module `'exploration_base'` (`{ key: 'exploration_base', label: 'Assistant, exploration de la base (bêta)', description: 'Questions en français sur les données de l’entreprise. Réservé à l’administrateur.', parDefaut: false, accueil: null, sansReglage: true }`) ; `ROUTES_PAR_MODULE.exploration_base = ['assistant']` ; `USAGES.question_base = { libelle: 'Question à la base', estimation: 0, modele: 'claude-sonnet-5-5' }` (estimation 0 = prix pas encore mesuré, rien n'est affiché ; la tâche 8 pose la valeur mesurée).

- [ ] **Step 1 : tests qui échouent.** Dans `scripts/modules.test.mjs` : `moduleActif({}, 'exploration_base') === false` ; `moduleActif({ modules: { exploration_base: true } }, 'exploration_base') === true` ; `moduleDeRoute('assistant') === 'exploration_base'`. Dans `scripts/ia/credits.test.mjs` : `USAGES.question_base.modele` est une clé de `TARIFS_MODELES`.
- [ ] **Step 2 :** `node --test scripts/modules.test.mjs scripts/ia/credits.test.mjs` → échec sur ces assertions.
- [ ] **Step 3 :** ajouter les trois entrées. Le test existant de `modules.test.mjs` qui vérifie chaque route de `ROUTES_PAR_MODULE` contre `routes.jsx` échouera tant que la route n'existe pas : la route `assistant` est créée en tâche 7 ; d'ici là, ajouter la route **dans cette tâche** comme une page vide gardée (`<RouteGuard resource="dashboard">` autour d'un composant `Assistant` qui rend `null`), remplacée en tâche 7.
- [ ] **Step 4 :** `node --test scripts/modules.test.mjs scripts/ia/credits.test.mjs` → vert ; `npm run sync:tournee-engine` ; `node --test scripts/tournee/sync-engine.test.mjs` → vert.
- [ ] **Step 5 :** commit `feat(assistant): module exploration_base et usage question_base`.

---

### Task 2: Migration — tables, vues, RPC de lecture

**Files:**
- Create: `supabase/migrations/20261204_2_assistant_base.sql`, `scripts/migration-rehearsal/assert-assistant-base.sql`

**Interfaces:**
- Produces:
  - `majordhome.assistant_questions(id uuid pk, org_id uuid not null → core.organizations, created_by uuid not null, question text not null, comprehension text not null default '', requete text not null default '', impossible boolean not null default false, raison text not null default '', nb_lignes int null, plus boolean not null default false, erreur text null, duree_ms int null, created_at timestamptz default now())` ; `org_id` = organisation CORE.
  - `majordhome.assistant_signalements(id uuid pk, org_id uuid not null, question_id uuid not null → assistant_questions on delete cascade, commentaire text not null default '', statut text not null default 'ouvert' check in ('ouvert','traite'), traitement text null, created_by uuid not null, created_at, traite_at timestamptz null)`.
  - Vues `public.majordhome_assistant_questions` et `public.majordhome_assistant_signalements` (`security_invoker`, la seconde joint question, compréhension et requête ; toutes deux portent `user_name` comme `majordhome_ia_usages`).
  - RLS des deux tables : `SELECT` pour l'`org_admin` actif de `org_id` (même policy que `ia_usages_select`, `supabase/migrations/20261130_2_socle_ia.sql:38-41`). Aucune policy d'écriture. `REVOKE ALL … FROM PUBLIC, anon, authenticated` puis `GRANT SELECT … TO authenticated, service_role`, sur les tables et sur les vues.
  - `public.assistant_base_lire(p_org_id uuid, p_sql text) RETURNS json` — `SECURITY INVOKER`, `VOLATILE`, `SET search_path = public`, `SET statement_timeout = '5s'`. Rend `{ "lignes": [ … ], "nombre": n }` où `lignes` porte au plus 501 objets, **clés dans l'ordre des colonnes** (type `json`, pas `jsonb`, qui les réordonne). `REVOKE … FROM PUBLIC, anon` ; `GRANT EXECUTE … TO authenticated`.
  - `public.assistant_question_ranger(p_org_id uuid, p_user_id uuid, p_ligne jsonb) RETURNS uuid` et `public.assistant_signalement_creer(p_org_id uuid, p_user_id uuid, p_question_id uuid, p_commentaire text) RETURNS uuid` — `SECURITY DEFINER`, `SET search_path = majordhome, public`, `REVOKE … FROM PUBLIC, anon, authenticated`, `GRANT … TO service_role`. La seconde lève `question_inconnue` si la question n'est pas de `p_org_id`. Commentaire tronqué à 1 000 caractères.

**Corps de `assistant_base_lire`, dans cet ordre (le seul point où l'ordre décide de la sécurité) :**

1. `auth.uid() IS NULL` → `RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501'`.
2. Appelant `org_admin` actif de `p_org_id` (`core.organization_members`, `role = 'org_admin' AND status = 'active'`), sinon `non_autorise`. Garde écrite `IF (…) IS NOT TRUE THEN`.
3. Appelant membre actif de plus d'une organisation → `plusieurs_organisations` (42501).
4. `core.organizations.settings->'modules'` : `ia_service` ET `exploration_base` valent `true` (booléens JSON stricts), sinon `module_ferme` (42501).
5. Texte : non vide, ≤ 8 000 caractères, commence par `select` ou `with` (après `btrim`, sans tenir compte de la casse), et **ne contient pas** (expression régulière sur le texte en minuscules) : `;`, et en début de mot (`\m`) `set_config`, `current_setting`, `pg_read`, `dblink`, `pg_sleep`, `lo_`, `copy`, ni un nom qualifié par un autre schéma que `public` (`\m(majordhome|core|auth|vault|net|storage|realtime|extensions|catalog|sources|config|cron|pg_catalog|information_schema|supabase_migrations)\s*\.`). Sinon `requete_refusee` (42501).
6. `PERFORM set_config('transaction_read_only', 'on', true);`
7. `EXECUTE format('SELECT json_build_object(''lignes'', coalesce(json_agg(t), ''[]''::json), ''nombre'', count(*)) FROM (SELECT * FROM (%s) q LIMIT 501) t', p_sql) INTO resultat;`

Notes pour l'implémenteur : `statement_timeout` posé par la clause `SET` de la fonction n'arme pas le délai de l'instruction en cours quand on appelle la fonction en SQL direct ; PostgREST, lui, le remonte au niveau de la transaction (réglages « hoisted »). La preuve du délai se fait donc en production à la tâche 9, pas sur le harnais ; le rôle `authenticated` garde de toute façon son plafond de 8 s. Envelopper la requête dans une sous-requête interdit de fait une seconde instruction et un `WITH` qui écrit.

- [ ] **Step 1 : écrire `assert-assistant-base.sql`** (blocs `DO $$ … RAISE EXCEPTION … $$`, impersonation par `set_config('request.jwt.claims', …)` + `SET LOCAL ROLE authenticated`, comme `assert-bibliotheque.sql`). Fixture : deux organisations, un `org_admin` actif de chacune, un membre non administrateur, un compte administrateur de deux organisations ; modules ouverts pour la première seulement. Assertions :
  1. `anon` n'exécute aucune des trois fonctions ; `authenticated` n'exécute ni `assistant_question_ranger` ni `assistant_signalement_creer` (`has_function_privilege`).
  2. Administrateur de l'org ouverte : `assistant_base_lire(org, 'select 1 as un, 2 as deux')` rend `nombre = 1` et le texte du résultat porte `"un"` avant `"deux"`.
  3. Membre non administrateur → `non_autorise`. Administrateur de l'org fermée, sur son org → `module_ferme`. Administrateur de l'org fermée, sur l'org ouverte → `non_autorise`. Compte de deux organisations → `plusieurs_organisations`. Sans jeton → `non_autorise`.
  4. `'insert into majordhome.assistant_signalements …'` → `requete_refusee` ; `'with x as (delete from public.majordhome_assistant_questions returning 1) select * from x'` → erreur (peu importe laquelle) et aucune ligne supprimée.
  5. Une fonction `public.essai_ecrit()` créée par la fixture (elle insère une ligne dans une table témoin, `GRANT EXECUTE … TO authenticated`) : `'select public.essai_ecrit()'` → erreur `25006` (transaction en lecture seule) et la table témoin reste vide.
  6. `'select * from majordhome.clients'`, `'select * from net.http_request_queue'`, `'select * from core.organizations'` → `requete_refusee`.
  7. `'select set_config(''request.jwt.claims'', ''{}'', true)'`, `'select 1; select 2'`, `'select current_setting(''request.jwt.claims'')'` → `requete_refusee`.
  8. `'select generate_series(1, 600) as n'` → `nombre = 501`.
  9. RLS : l'administrateur de l'org A ne lit aucune ligne de `majordhome_assistant_questions` de l'org B ; le membre non administrateur n'en lit aucune.
  10. `assistant_signalement_creer` avec une question de l'autre organisation → `question_inconnue`.
- [ ] **Step 2 :** `node scripts/migration-rehearsal/run.mjs --assert scripts/migration-rehearsal/assert-assistant-base.sql` → échec (objets absents). Si le cluster n'a pas de photographie récente : `node scripts/migration-rehearsal/snapshot.mjs --env C:/Dev/Frontend-Majordhome/.env.local` d'abord (lecture seule).
- [ ] **Step 3 :** écrire la migration (une seule transaction, idempotente : `CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP POLICY IF EXISTS`).
- [ ] **Step 4 :** `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261204_2_assistant_base.sql --assert scripts/migration-rehearsal/assert-assistant-base.sql` → toutes les assertions passent. Noter dans le § 5.4 du cadrage, en une ligne, ce que l'assertion 7 a montré et que l'étanchéité reste à mesurer en production.
- [ ] **Step 5 :** commit `feat(assistant): tables, vues et lecture seule de la base (migration non appliquée)`.

---

### Task 3: Modules purs — question, réponse du modèle, résultat, codes

**Files:**
- Create: `src/lib/assistant/codes.js`, `src/lib/assistant/question.js`, `src/lib/assistant/resultat.js`, `src/lib/assistant/notesBase.js`
- Modify: `scripts/sync-tournee-engine.mjs` (liste `ASSISTANT = ['codes', 'question', 'resultat', 'notesBase']` → `supabase/functions/_shared/assistant/`, sur le modèle de la liste `IA`), `package.json` (`"audit:assistant": "node --test \"scripts/assistant/*.test.mjs\""`, ajouté à `audit:quality` après `npm run audit:documents`)
- Test: `scripts/assistant/codes.test.mjs`, `question.test.mjs`, `resultat.test.mjs`, `notes-base.test.mjs`

**Interfaces (imports relatifs seulement, JSDoc sur tout export : `deno check` les lit) :**

- `codes.js` : `CODES_ASSISTANT` (objet gelé code → phrase) et `messageAssistant(code): string` (code inconnu → « L’assistant est indisponible pour le moment. »). Codes : `question_requise` « Écrivez une question. », `question_trop_longue` « La question dépasse 500 caractères. », `non_autorise` « Cette page est réservée à l’administrateur. », `module_ferme` « L’assistant n’est pas ouvert pour votre entreprise. », `plusieurs_organisations` « L’assistant n’est pas disponible pour un compte membre de plusieurs entreprises. », `credits_epuises` (message rendu par `messageEpuise` du socle, pas ici), `ia_indisponible` « L’assistant n’a pas répondu. Réessayez. », `reponse_illisible` « La réponse de l’assistant n’a pas pu être lue. », `requete_refusee` « La requête proposée a été refusée. », `requete_en_erreur` « La base a refusé la requête. », `delai_depasse` « La requête a pris trop de temps. Précisez la question. », `question_inconnue` « Cette question n’existe plus. », `service_injoignable` « Service injoignable. Réessayez. ».
- `question.js` :
  - `QUESTION_MAX = 500`, `ECHANGES_MAX = 6`, `RESERVE_CREDITS = 20`, `MAX_TOKENS = 2000`.
  - `validerQuestion(texte: unknown): { ok: true, question: string } | { ok: false, code: 'question_requise' | 'question_trop_longue' }` (trim).
  - `OUTIL_REPONSE` : `{ name: 'repondre', description, strict: true, input_schema }` avec quatre propriétés toutes requises, `additionalProperties: false` : `comprehension` (string : une phrase en français, sans mot de base de données), `sql` (string), `impossible` (boolean), `raison` (string). Pas de type union.
  - `construireDemande({ carteTexte, notes, orgCore, orgMajordhome, aujourdhui, echanges, question, correction }): { system: string, blocs: Array<object> }` — premier bloc = carte + notes avec `cache_control: { type: 'ephemeral' }` (comme `construireConsigneNotice`, `src/lib/ia/reponseNotice.js:89-95`) ; puis les identifiants d'entreprise et la date ; puis chaque échange (`question`, `comprehension`, `requete`, `nb_lignes`) ; puis la question ; puis, si `correction = { requete, erreur }`, « La base a refusé cette requête : … Corrige-la. ». La consigne `system` fixe : une seule instruction `SELECT` ou `WITH` ; uniquement les vues de la carte, préfixées `public.` ; toujours filtrer l'entreprise ; toujours rendre `client_id`, `lead_id` ou `quote_id` quand la ligne désigne un client, un projet ou un devis ; colonnes aux noms français lisibles (`AS "Commercial"`) sauf les identifiants ; une colonne marquée « jamais remplie » ⇒ `impossible: true` avec la raison ; jamais plus de 12 colonnes.
  - `lireReponseModele(entree: unknown): { ok: true, comprehension, sql, impossible, raison } | { ok: false, code: 'reponse_illisible' }` — `impossible === true` exige `raison` non vide et rend `sql: ''` ; sinon `sql` non vide exigé.
  - `nettoyerErreurSql({ code, message }: { code?: string, message?: string }): string` — rend « code : message » où tout ce qui est entre guillemets doubles ou simples, entre « » et toute suite de plus de 40 caractères sans espace est remplacé par `…`, tronqué à 300 caractères.
  - `codeDeRefus(erreur: { code?: string, message?: string }): string | null` — reconnaît `non_autorise`, `module_ferme`, `plusieurs_organisations`, `requete_refusee` dans le message d'une erreur `42501`, et `57014` → `delai_depasse` ; `null` pour une erreur SQL ordinaire (celle-là part en correction).
- `resultat.js` : `LIGNES_AFFICHEES = 200`, `LIGNES_COMPTEES = 500`, `mettreEnForme(json: unknown): { colonnes: string[], lignes: Array<Record<string, unknown>>, total: number, plus: boolean }` — `colonnes` = clés de la première ligne dans leur ordre ; `lignes` tronquées à 200 ; `total` = min(nombre, 500) ; `plus` = nombre > 500 ; une entrée qui n'est pas de la forme attendue rend `{ colonnes: [], lignes: [], total: 0, plus: false }`. `valeurAffichee(v: unknown): string` — `null` → « — », booléen → « oui » / « non », objet ou tableau → JSON tronqué à 120 caractères, date ISO → `jj/mm/aaaa` (et l'heure si elle n'est pas minuit).
- `notesBase.js` : `NOTES_BASE: string[]`, les huit notes du § 5.5 du cadrage, une phrase chacune, sans nom de client.

- [ ] **Step 1 : tests qui échouent**, un fichier par module. Cas obligatoires (Review Focus 2 à 5) : `validerQuestion('')`, `('   ')`, `('a'.repeat(501))`, `('  ok  ')` → `question: 'ok'` ; `lireReponseModele({ comprehension: 'x', sql: '', impossible: true, raison: '' })` → illisible ; `…impossible: true, raison: 'colonne jamais remplie'` → `ok`, `sql: ''` ; `lireReponseModele(null)`, `('texte')` → illisible ; `nettoyerErreurSql({ code: '22P02', message: 'invalid input syntax for type integer: "Dupont"' })` ne contient pas `Dupont` et contient `22P02` ; `mettreEnForme({ lignes: [], nombre: 0 })` ; 201 lignes → 200 rendues, `total: 201`, `plus: false` ; `nombre: 501` → `total: 500`, `plus: true` ; `mettreEnForme('x')` ; `valeurAffichee({ a: 1 })`, `(null)`, `(true)`, `('2026-11-12T00:00:00+00:00')` → `12/11/2026` ; `construireDemande` : le premier bloc porte `cache_control`, la question est le dernier bloc sans correction, aucun bloc ne contient de clé `lignes` ; chaque code de `CODES_ASSISTANT` a une phrase non vide qui finit par un point ; `NOTES_BASE` : huit entrées au moins, aucune ne contient `@` ni un chiffre de téléphone.
- [ ] **Step 2 :** `node --test "scripts/assistant/*.test.mjs"` → échec (modules absents).
- [ ] **Step 3 :** écrire les quatre modules.
- [ ] **Step 4 :** tests verts ; `npm run sync:tournee-engine` ; `node --test scripts/tournee/sync-engine.test.mjs` vert ; `npm run lint` vert.
- [ ] **Step 5 :** commit `feat(assistant): règles pures de la question, de la réponse et du résultat`.

---

### Task 4: Carte de la base et inventaire de la dette

**Files:**
- Create: `src/lib/assistant/carte.js`, `scripts/assistant/carte.test.mjs`, `scripts/assistant/carte-base.mjs`
- Generated (commités après relecture) : `supabase/functions/assistant-base/carteBase.json`, `docs/assistant/dette-base.md`

**Interfaces:**
- `carte.js` (pur, non copié pour Deno : l'edge n'embarque que le fichier produit) :
  - `SEUIL_VALEURS = 20` ; `colonneSensible(nom: string, type: string): boolean` — vrai pour tout nom qui contient `name`, `nom`, `prenom`, `email`, `mail`, `phone`, `tel`, `address`, `adresse`, `street`, `city`, `ville`, `postal`, `note`, `comment`, `description`, `message`, `subject`, `objet`, `siret`, `iban`, `token`, `secret`, `password`, `url`, `path`, `lat`, `lng`, et pour tout type `json`, `jsonb`, `ARRAY`, `bytea`.
  - `vueRetenue(nom: string): boolean` — faux pour un nom en `_write`, `_all`, ou qui commence par `majordhome_chantier_gaillac`.
  - `construireCarte({ date, vues, colonnes, remplissage, valeurs, liens }): Carte` où `Carte = { date: string, vues: Array<{ nom, description, portee: 'entreprise' | 'toute_la_base', lignes: number, colonnes: Array<{ nom, type, description, remplissage: number | null, jamaisRemplie: boolean, valeurUnique: boolean, valeurs: string[] | null, vers: string | null }> }> }`. Une colonne sensible n'a jamais de `valeurs`. `valeurs` n'est gardé que s'il y a de 2 à `SEUIL_VALEURS` valeurs distinctes.
  - `texteDeLaCarte(carte: Carte): string` — une ligne par vue (`public.<nom> — <description> (<lignes> lignes)`), une ligne par colonne (`  nom type [jamais remplie] [rempli à 12 %] [valeurs : a, b, c] [→ vue.colonne]`). Les colonnes remplies à 99 % et plus ne portent pas de taux.
  - `inventaireDette(carte: Carte): { jamaisRemplies: Array<{ vue, colonne }>, valeurUnique: Array<{ vue, colonne, valeur }>, vuesVides: string[] }` et `texteDette(inventaire, date): string` (Markdown, titres en français).
- `carte-base.mjs` : `node scripts/assistant/carte-base.mjs --env C:/Dev/Frontend-Majordhome/.env.local [--dry-run]`. Lecture seule par `rpc/exec_sql` avec `DST_URL` / `DST_KEY`, exactement comme `scripts/permissions-coherence.mjs:53-63`. Mesures **sur Mayer** quand la vue porte `org_id` (organisation core `3c68193e-783b-4aa9-bc0d-fb2ce21e99b1` OU organisation majordhome `7825fe43-…`, valeur complète lue dans `majordhome.organizations` par le script, jamais recopiée à la main), sur toute la base sinon (`portee: 'toute_la_base'`). Une requête par vue : `count(*)`, `count(col)` par colonne, `count(distinct col)` pour les colonnes non sensibles ; puis les valeurs distinctes des colonnes retenues. Liens : `pg_constraint` des tables sous-jacentes, rapportés aux vues par nom de colonne. `--dry-run` n'écrit aucun fichier et affiche le nombre de vues, de colonnes, de colonnes jamais remplies, le poids du texte en caractères, et **les vues et colonnes apparues ou disparues depuis la carte commitée** (c'est le moyen de savoir qu'elle est périmée : à lancer après toute migration qui touche une vue).

- [ ] **Step 1 : tests de `carte.js`** sur un petit jeu écrit à la main (3 vues, 12 colonnes) : `colonneSensible('client_name', 'text')`, `('email', 'text')`, `('settings', 'jsonb')` vrais, `('status', 'text')`, `('brand', 'text')` faux ; une colonne sensible à 3 valeurs distinctes n'a pas de `valeurs` ; une colonne à 25 valeurs n'en a pas ; `remplissage: 0` ⇒ `jamaisRemplie` et la mention dans le texte ; `vueRetenue('majordhome_pricing_rates_write')` faux ; `texteDeLaCarte` ne contient aucune des valeurs d'une colonne sensible du jeu ; `inventaireDette` rend la colonne vide du jeu.
- [ ] **Step 2 :** `node --test scripts/assistant/carte.test.mjs` → échec.
- [ ] **Step 3 :** écrire `carte.js`, puis `carte-base.mjs`.
- [ ] **Step 4 :** tests verts. `node scripts/assistant/carte-base.mjs --env C:/Dev/Frontend-Majordhome/.env.local --dry-run` → de l'ordre de 150 vues et 3 000 colonnes ; le poids du texte est noté dans le message de commit.
- [ ] **Step 5 :** lancer sans `--dry-run`. **Relire `carteBase.json` avant de le commiter** : chercher une valeur qui serait un nom de personne, une adresse, un téléphone, un e-mail (`grep -nE "@|0[1-9]( ?[0-9]{2}){4}" supabase/functions/assistant-base/carteBase.json` doit ne rien rendre) ; toute colonne fautive s'ajoute à `colonneSensible` avec son test, puis on régénère.
- [ ] **Step 6 :** commit `feat(assistant): carte de la base et inventaire de la dette` (module, test, script, les deux fichiers produits).

---

### Task 5: Edge `assistant-base`

**Files:**
- Create: `supabase/functions/assistant-base/index.ts`
- Modify: `supabase/config.toml` (`[functions.assistant-base]`, `verify_jwt = true`, commentaire d'une ligne comme `ia-notice`)
- Test: `scripts/assistant/edge.test.mjs` (lit le source de l'edge, sur le modèle de `scripts/aspirateur/edges.test.mjs`)

**Interfaces:**
- Consumes: tâche 1 (`USAGES.question_base`), tâche 2 (trois RPC, deux vues), tâche 3 (`_shared/assistant/*.js`), tâche 4 (`carteBase.json`), `_shared/auth.ts` (`requireOrgMembership(req, { orgId, requiredRole: 'org_admin' })`, `jsonResponse`, `buildCorsHeaders`, `sanitizeError`), `_shared/ia.ts` (`appelerClaude({ modele, system, blocs, outil, maxTokens })`, `reserverCredits(admin, { orgId, userId, usage, creditsMax, settings })`, `reglerCredits(admin, id, { modele, usage, dureeMs, codeErreur })`, `annulerCredits`, `iaConfiguree`).
- Produces: `POST { org_id, action, … }` → HTTP 200 `{ data, error }` où `error` est un code de `CODES_ASSISTANT` ; 401 / 403 de `requireOrgMembership` ; 500 sur panne inattendue. Actions fermées :
  - `demander { question, precedents?: string[] }` → `{ question_id, comprehension, requete, impossible, raison, colonnes, lignes, total, plus }` ; en cas de second refus de la base : `error: 'requete_en_erreur'` avec `data: { question_id, comprehension, requete, erreur }` (message entier de la base, pour l'administrateur seul).
  - `rejouer { question_id }` → même forme, sans appel au modèle ni crédit.
  - `historique {}` → `{ questions: [{ id, question, comprehension, requete, impossible, raison, nb_lignes, plus, erreur, created_at, user_name }], carte_du, estimation }` (20 dernières).
  - `signaler { question_id, commentaire? }` → `{ id }`.
  - `signalements {}` → `{ signalements: [{ id, question, comprehension, requete, commentaire, statut, traitement, created_at, traite_at, user_name }] }`.

**Ordre de `demander` (c'est lui que le test vérifie dans le source) :** `requireOrgMembership` → adhésion `status = 'active'` relue dans `core.organization_members` → modules `ia_service` et `exploration_base` (`moduleActif`, réglages relus) → `validerQuestion` → `iaConfiguree()` → `reserverCredits` (`creditsMax: RESERVE_CREDITS`) → lecture des `precedents` (au plus `ECHANGES_MAX`, relus par id **et** `org_id` **et** `created_by`, jamais pris de l'écran) → `appelerClaude` → `lireReponseModele` → si `impossible` : ranger et rendre → sinon `assistant_base_lire` **par un client créé avec le jeton de l'utilisateur** (comme `documents-rechercher/index.ts:63-66`) → erreur : `codeDeRefus` (rendre le code) ou, pour une erreur SQL, un second `appelerClaude` avec `correction` (`nettoyerErreurSql`), une fois → `reglerCredits` avec la somme des jetons des appels faits (ou `annulerCredits` si aucun appel n'a abouti) → `assistant_question_ranger` → réponse. Une écriture en échec (`{ error }` lu sur chaque RPC) rend 500 ; elle n'annule pas le règlement déjà fait.

Journal : `ia_usages` est écrit par la réservation et le règlement ; rien d'autre. `console.error` ne porte jamais la question, la requête ni un message d'erreur de la base.

- [ ] **Step 1 : `edge.test.mjs`** — sur le texte de `index.ts` : les cinq actions et pas d'autre ; `requiredRole: "org_admin"` présent ; l'appel à `assistant_base_lire` passe par le client au jeton de l'utilisateur (le nom de la variable du client service n'apparaît pas sur cette ligne) ; `reserverCredits` apparaît avant `appelerClaude` ; aucune occurrence de `console.log` ; aucun `console.error` ne cite `question`, `requete` ni `sql` ; tout code rendu par `refus("…")` est une clé de `CODES_ASSISTANT` ; `rejouer` ne contient pas `appelerClaude`.
- [ ] **Step 2 :** `node --test scripts/assistant/edge.test.mjs` → échec (fichier absent).
- [ ] **Step 3 :** écrire l'edge. Dans la limite de 150 s d'une edge : deux appels au modèle au plus.
- [ ] **Step 4 :** test vert ; `deno check --node-modules-dir=none supabase/functions/assistant-base/index.ts` sans erreur (supprimer le `deno.lock` créé à la racine s'il apparaît) ; `npm run lint` vert.
- [ ] **Step 5 :** commit `feat(assistant): edge assistant-base (non déployée)`.

---

### Task 6: Service, hook, règles de la page

**Files:**
- Create: `src/shared/services/assistantBase.service.js`, `src/shared/hooks/useAssistantBase.js`, `src/lib/assistant/liens.js`, `src/lib/assistant/ecran.js`, `scripts/assistant/liens.test.mjs`, `scripts/assistant/ecran.test.mjs`
- Modify: `src/shared/hooks/cacheKeys.js` (`assistantKeys`)

**Interfaces:**
- `assistantBase.service.js` : même fonction `appeler(action, orgId, extra)` que `src/shared/services/iaNotice.service.js:12-17` (edge `assistant-base`), enveloppée par `withErrorHandling`. Méthodes `demander(orgId, { question, precedents })`, `rejouer(orgId, questionId)`, `historique(orgId)`, `signaler(orgId, { questionId, commentaire })`, `signalements(orgId)`. `orgId` = organisation CORE (`useAuth().organization.id`).
- `assistantKeys = { all: (orgId) => ['assistant', orgId], historique: (orgId) => [...all, 'historique'], signalements: (orgId) => [...all, 'signalements'] }`.
- `useAssistantBase()` → `{ historique, signalements, demander, rejouer, signaler }` : deux `useQuery` (`enabled: !!orgId && ouvert`) et trois mutations dont la `mutationFn` passe par `unwrapResult` ; `demander` et `signaler` invalident `assistantKeys.all(orgId)` et `iaKeys.solde(orgId)`.
- `liens.js` : `COLONNES_LIENS = { client_id, lead_id, quote_id }` ; `lienDeLigne(ligne: Record<string, unknown>): string | null` — premier identifiant reconnu **et** au format uuid, dans l'ordre `client_id`, `lead_id`, `quote_id` → `/clients/<id>`, `/pipeline?tab=kanban&lead=<id>`, `/devis?devis=<id>` ; `colonnesAffichees(colonnes: string[]): string[]` — sans les trois colonnes de lien.
- `ecran.js` : `peutOuvrirAssistant({ isOrgAdmin, settings }): boolean` (administrateur ET module `exploration_base`) ; `iaFermee(settings): boolean` (`ia_service` fermé) ; `libelleLignes({ total, plus, affichees }): string` — « Aucune ligne », « 1 ligne », « 38 lignes », « 200 premières lignes sur 312 », « 200 premières lignes sur plus de 500 » ; `precedentsDeLaPage(echanges: Array<{ id: string }>): string[]` — les `ECHANGES_MAX` derniers identifiants ; `libellePrixQuestion(estimation: number): string` — chaîne vide pour 0 ou une valeur inconnue, sinon `libellePrix` de `src/lib/ia/fenetrePieces.js`.

- [ ] **Step 1 : tests** — `lienDeLigne({ client_id: '<uuid>', lead_id: '<uuid>' })` → lien client ; `({ client_id: 'pas-un-uuid' })` → `null` ; `({})` → `null` ; `colonnesAffichees(['Client', 'client_id', 'RDV'])` → `['Client', 'RDV']` ; les cinq libellés de `libelleLignes` au caractère près ; `peutOuvrirAssistant({ isOrgAdmin: false, settings: { modules: { exploration_base: true } } })` faux ; `libellePrixQuestion(0) === ''`.
- [ ] **Step 2 :** tests en échec, puis écrire les quatre fichiers, tests verts, `npm run lint` vert.
- [ ] **Step 3 :** `npm run audit:dead-code` signalera le service et le hook tant que la page ne les importe pas : les consommer en tâche 7 **dans le même commit** que la page (commiter les tâches 6 et 7 ensemble si l'audit l'exige).

---

### Task 7: Page « Assistant »

**Files:**
- Create: `src/apps/artisan/pages/Assistant.jsx`, `src/apps/artisan/components/assistant-base/SaisieQuestion.jsx`, `ReponseBase.jsx`, `TableauResultat.jsx`, `HistoriqueQuestions.jsx`, `SignalementsListe.jsx`
- Modify: `src/apps/artisan/routes.jsx` (remplacer la page vide de la tâche 1 par un import paresseux), `src/layouts/AppLayout.jsx` (entrée `{ name: 'Assistant', href: '/assistant', icon: Sparkles, visible: assistantVisible, module: 'exploration_base', groupe: 'outils' }`, prédicat sur le modèle de `chantierGaillacVisible`, appuyé sur `peutOuvrirAssistant`)
- Test: `scripts/menu-groupes.test.mjs` (l'entrée porte son groupe : test existant), `scripts/modules.test.mjs` (route ↔ module : test existant)

**Interfaces:**
- Consumes: tâche 6. `useAuth()` (`organization`, `isOrgAdmin`), `useOrgSettings()` (`settings`).
- Comportement, d'après le § 5.2 du cadrage (croquis à suivre) :
  - Non administrateur ou module fermé : `<Navigate to="/" replace />`. `ia_service` fermé : la page s'affiche avec `messageAssistant('module_ferme')` et aucun champ.
  - `PageHeader` titre « Assistant », mention « Bêta · carte de la base du jj/mm » (date rendue par `historique`).
  - Champ de question (500 caractères, compteur à partir de 400), bouton `primary` « Demander », Entrée envoie. Sous le champ : le prix s'il est connu, puis « Ne nommez pas un client : pour une fiche précise, utilisez la recherche (Ctrl K). ».
  - Les réponses de la page s'empilent, la plus récente en haut. Chacune : la question ; « J'ai compris : … » ; `libelleLignes` ; « Voir la requête » (bloc dépliable, `<pre>` copiable) ; « Ce n'est pas juste » (champ de commentaire qui se déplie **dans la carte**, « Qu'attendiez-vous ? », bouton « Envoyer » ; aucune fenêtre) ; le tableau.
  - `impossible` : « Je ne peux pas répondre avec la base : <raison> », signalable. `requete_en_erreur` : le message, la requête dépliée, le message de la base, signalable.
  - Tableau : colonnes de `colonnesAffichees`, cellules par `valeurAffichee`, la première cellule de chaque ligne est un lien (`<Link>`) quand `lienDeLigne` en rend un ; défilement horizontal ; `text-xs` au moins.
  - Envoi en cours : blocs gris (`ui/squelette.jsx`) à la place de la réponse, bouton inactif.
  - Deux onglets sous la zone de question, état dans l'URL (`?onglet=historique|signalements`) : Historique (20 questions, « Rejouer ») et Signalements (question, commentaire, état, ce qui a été fait). Lecture en échec ⇒ bandeau, jamais une liste vide.
  - Erreurs : `messageAssistant(code)` en `toast.error` ; `credits_epuises` → `messageEpuise(palierDe(settings))` (`src/lib/ia/fenetrePieces.js`, `src/lib/ia/credits.js`).

- [ ] **Step 1 :** écrire les composants (aucune règle dedans : tout vient de `src/lib/assistant/`).
- [ ] **Step 2 :** `npm run lint` (0 avertissement), `npm run audit:quality`, `npx vite build` → verts. `node scripts/audit-ui.mjs` : aucun total ne monte.
- [ ] **Step 3 :** commit `feat(assistant): page Assistant (module fermé partout)` — avec la tâche 6 si elle n'a pas été commitée.

---

### Task 8: Banc

**Files:**
- Create: `scripts/assistant/banc-base.mjs`, `scripts/assistant/data/banc-base.json`, `scripts/assistant/banc-regles.mjs`, `scripts/assistant/banc-regles.test.mjs`
- Output (gitignoré, comme `scripts/ia/out/`) : `scripts/assistant/out/`

**Interfaces:**
- `banc-base.json` : `{ "valide_par_eric": false, "releve_le": "2026-12-…", "questions": [{ "id", "question", "attendu": { "impossible": false, "nombre": 38, "tolerance": 3, "temoins": ["<uuid>", …], "colonne_temoin": "lead_id" }, "note" }] }`. 15 à 20 questions. Les deux premières sont celles d'Eric (§ 1 du cadrage). Les autres sont **proposées à Eric** (tâche 9, geste 5) ; chaque `attendu` est établi à la main, par une requête écrite et relue par l'implémenteur sur la production en lecture seule, datée.
- `banc-regles.mjs` (pur) : `jugerReponse(attendu, obtenu: { impossible, lignes, nombre, erreur }): { juste: boolean, raison: string }` — juste si `impossible` concorde ; sinon si `|nombre − attendu.nombre| ≤ tolerance` ET tous les `temoins` figurent dans la colonne témoin. `resumer(resultats): { justes, executables, impossibles_justes, duree_p50, duree_p95, cout_moyen_usd }`.
- `banc-base.mjs` : `node scripts/assistant/banc-base.mjs --env <.env.local> [--dry-run] [--modele claude-haiku-5-5] [--limit N] [--ids a,b]`. Rejoue `construireDemande` avec la carte commitée et les mêmes modules purs que l'edge ; appelle le modèle comme `scripts/ia/banc-notice.mjs` (même option `--relais` et même garde de clé : la clé `ANTHROPIC_API_KEY` n'est jamais affichée) ; exécute la requête en lecture seule par `exec_sql` (`DST_KEY`), qui voit toute la base : la requête doit donc filtrer l'entreprise elle-même, ce que la consigne exige. `--dry-run` n'appelle rien et affiche la taille de la consigne en caractères. Rapport JSON et Markdown dans `out/`.

- [ ] **Step 1 :** tests de `banc-regles.mjs` (juste, faux par le nombre, faux par un témoin absent, `impossible` attendu et obtenu, erreur SQL = faux) → échec → écrire → verts.
- [ ] **Step 2 :** écrire `banc-base.mjs` et le jeu de questions. `--dry-run` passe.
- [ ] **Step 3 :** commit `feat(assistant): banc des questions à la base (attendus non validés)`. **Ne pas lancer le banc pour de bon** : il appelle un modèle payant, c'est un geste de la tâche 9.

---

### Task 9: Mise en service (gestes d'Eric, un oui par geste)

**Files:**
- Create: `docs/superpowers/plans/2026-12-04-assistant-ia-mise-en-service.md` (la liste ci-dessous, avec la commande exacte et la vérification de chaque geste, sur le modèle de `2026-11-29-outil-documents-rag-mise-en-service.md`), `docs/recette-2026-12-assistant.md` (tests numérotés, skill `recette-navigateur`)
- Modify: `CLAUDE.md` (une section « Assistant IA (bêta, explorer la base) » : règles qui mordent seulement), `scripts/migration-rehearsal/snapshot.mjs` (nouvelles fonctions dans `FUNCTIONS`, après l'application)

Ordre, repris du § 7 du cadrage :

1. Migration `20261204_2` appliquée et inscrite au registre (essai annulé d'abord). Vérification : `has_function_privilege('anon', …)` faux sur les trois fonctions ; `to_regclass` des deux tables.
2. Edges `assistant-base` et `baikal-admin` déployées. Vérification : 401 sans jeton ; `baikal-admin` connaît `exploration_base`.
3. Site poussé. Vérification : déploiement prêt, entrée « Assistant » absente du menu (module fermé partout).
4. **Essai annulé en production** (cadrage § 5.4 et § 7 geste 6) : à la place d'un administrateur de Cimaj, `assistant_base_lire` sur l'organisation de Mayer → `non_autorise`, sur la sienne → `module_ferme` ; à la place de l'administrateur de Mayer, module ouvert **dans la transaction annulée seulement**, une requête témoin (`select org_id, count(*) from public.majordhome_clients group by 1`) ne rend que l'organisation de Mayer ; une requête `select pg_sleep(7)` est refusée (`requete_refusee`). Le délai de 5 s se vérifie au geste 7, par l'écran.
5. Questions du banc proposées à Eric, attendus validés, banc joué avec `claude-sonnet-5-5` puis `claude-haiku-5-5` (coût annoncé avant, à partir du `--dry-run` et du tarif du registre). Le modèle retenu et l'estimation mesurée sont écrits dans `USAGES.question_base` ; `RESERVE_CREDITS` ajusté à deux fois le pire coût mesuré ; sync ; edge redéployée ; site repoussé.
6. Module `exploration_base` ouvert pour Mayer dans Baikal.
7. Recette dans le navigateur d'Eric : ses deux questions ; une question « impossible » ; une question volontairement lourde (délai) ; « Voir la requête » ; « Ce n'est pas juste » ; « Rejouer » ; un lien de ligne ; la page vue par un compte non administrateur (redirigée) ; l'usage dans « Utilisation de l'IA ». Les questions 1 et 3 du § 11 du cadrage lui sont reposées à cette occasion.

- [ ] **Step 1 :** écrire les deux documents et la section de `CLAUDE.md` ; commit `docs(assistant): mise en service et recette`.
- [ ] **Step 2 :** dérouler les gestes un par un avec Eric ; chaque geste fait est noté dans le document de mise en service avec sa vérification.
