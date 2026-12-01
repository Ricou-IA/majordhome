# Documents d'appareil : dépôt selon le profil, type reconnu par l'IA, bibliothèque — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** un technicien dépose un document en choisissant un fichier et rien d'autre ; le type est posé par l'IA en tâche de fond ; seul un profil habilité dépose pour un modèle ou une marque ; une page « Bibliothèque » montre en tableau croisé les documents partagés et ceux de l'entreprise, administrés depuis Baikal.

**Architecture:** trois pièces livrables séparément, dans l'ordre. (1) Un droit `documents.deposer_large` au registre, tenu par les règles d'accès de `equipment_documents`. (2) Le type d'un dépôt est posé par la base (`a_classer` pour un PDF), classé par une étape ajoutée à l'edge `documents-ingestion`, écrit par des RPC du serveur ; le partage découle du déclencheur existant de changement de type. (3) Une RPC de lecture rend la bibliothèque en un objet, un module pur bâtit le tableau croisé, l'administration passe par l'edge `baikal-admin`.

**Tech Stack:** React 18 + Vite, TanStack Query v5, Supabase (PostgreSQL, RLS, pg_cron, Edge Functions Deno), SDK Anthropic (`claude-haiku-5-5`) par `appelerClaude` de `_shared/ia.ts`, tests `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-01-depot-par-profil-type-ia-bibliotheque-design.md`

## Global Constraints

- Travail sur `main`, sans worktree ; commits par pathspec (`git commit --only <fichiers>`), d'autres sessions écrivent sur `main`.
- **Rien ne part en production sans le oui d'Eric pour ce geste** : migration, déploiement d'edge (`--yes`), push. L'exécution du plan s'arrête au code commité et aux répétitions locales ; la mise en service est la dernière section.
- Règles de calcul dans des modules PURS de `src/lib/` (aucun import React / Supabase / alias), testés par `node --test` ; un composant ne calcule rien. Les copies de `supabase/functions/_shared/` ne s'éditent jamais : `npm run sync:tournee-engine`.
- Toute fonction exportée d'un `.js` lu par Deno porte son JSDoc (sinon `deno check` casse).
- Migrations versionnées `supabase/migrations/20261203_N_*.sql`, répétées sur `scripts/migration-rehearsal/` (une assertion par migration), jamais un SQL « à lancer à la main ».
- RPC `SECURITY DEFINER` : `SET search_path = majordhome, public`, `REVOKE EXECUTE … FROM PUBLIC, anon` (et `authenticated` pour une RPC du serveur), garde POSITIVE (`IF (…) IS NOT TRUE THEN refuser`), `auth.uid() IS NULL` refusé d'abord.
- Ne jamais réémettre `GRANT … UPDATE … TO authenticated` sur `majordhome.equipment_documents` ni sur `public.majordhome_equipment_documents` (droits par colonne `label`, `document_type`).
- Une colonne ajoutée à une vue va EN FIN de liste (`CREATE OR REPLACE VIEW`).
- Les 1 944 documents relevés chez le fabricant (`source` non nul) ne sont jamais reclassés ni retirés du partage.
- Un dépôt n'attend jamais l'IA. Un document ne reste jamais « à classer » : trois échecs ou 24 heures ⇒ `autre`.
- Ce qui part au modèle : le début du texte du PDF, rien d'autre (ni nom du client, ni appareil, ni nom du fichier).
- Modèle du classement : `claude-haiku-5-5`, réponse forcée par un outil strict, sans type union ; jamais de `temperature`.
- Une entreprise ne voit jamais qui a apporté un document partagé, ni sa raison d'échec, ni son coût.
- Lecture en échec ⇒ bandeau d'erreur, jamais un tableau vide ni « aucun document ».
- Textes d'interface courts, en français ; listes par `Combobox`, actions par `Button` / `MenuActions`, chargement par `ui/squelette.jsx`, état d'écran dans l'URL.
- Vérification du site : `npx vite build` et `npm run audit:quality` ; jamais les preview tools.

## Review Focus

1. **Écran ancien en cache** (application installée) qui dépose encore `document_type: 'notice'` pour un modèle : le document doit naître `a_classer`, jamais partagé sans classement. → tâche 3, assertion (b).
2. **PDF sans texte, chiffré, vide, ou image renommée en `.pdf`** : classé `autre`, raison `illisible`, sans appel au modèle et sans rester « à classer ». → tâche 5, test « illisible ».
3. **Type corrigé à la main pendant que l'IA répond** : l'écriture du serveur ne doit rien écraser. → tâche 3, assertion (e).
4. **Même fichier déposé par deux entreprises puis « Retirer du partage »** : les deux lignes sont bloquées, le document quitte la couche commune, les deux fichiers restent. → tâche 7, assertion (f).
5. **Marque écrite de plusieurs façons** (« Invicta », « INVICTA », « invicta ») entre un document commun et le référentiel de l'entreprise : une seule ligne de marque, un seul total. → tâche 9, test « marque ».

---

## Carte des fichiers

| Fichier | Rôle |
|---|---|
| `src/lib/permissionsRegistry.js`, `src/lib/permissions.js` | ressource `documents`, action `deposer_large` et son libellé |
| `supabase/migrations/20261203_1_documents_depot_selon_profil.sql` | défauts du droit, règles d'insertion et de modification |
| `supabase/migrations/20261203_2_documents_classement.sql` | `a_classer`, colonne `classement`, type posé au dépôt, garde du type, mise en file, cron, RPC de classement, vues |
| `supabase/migrations/20261203_3_bibliotheque.sql` | lecture `bibliotheque_lire`, journal, RPC d'administration |
| `scripts/migration-rehearsal/assert-documents-depot-profil.sql`, `assert-documents-classement.sql`, `assert-bibliotheque.sql` | répétitions |
| `src/lib/catalogue/documentsAppareil.js` | portées selon le droit, `typeAuDepot`, erreurs de dépôt, droit de changer le type |
| `src/lib/documents/classement.js` (nouveau, copié pour Deno) | extrait, outil, consigne, lecture et décision du classement, mentions d'écran |
| `src/lib/documents/reglages.js` | `mentionPartageAuDepot(scope)` |
| `src/lib/ia/credits.js` | usage `classement_document` |
| `supabase/functions/documents-ingestion/classement.js` (nouveau) + `index.ts` | étape de classement, appelée avant l'ingestion |
| `supabase/functions/baikal-admin/documents.js` (nouveau) + `index.ts` | actions d'administration de la bibliothèque |
| `src/lib/documents/bibliotheque.js` (nouveau) | tableau croisé, filtres, ouverture d'un document |
| `src/shared/services/bibliotheque.service.js`, `src/shared/hooks/useBibliotheque.js`, `cacheKeys.js` | lecture |
| `src/apps/artisan/pages/Bibliotheque.jsx`, `components/bibliotheque/*` | page |
| `EquipmentDocumentUploadModal.jsx`, `EquipmentDocumentsSection.jsx`, `ChangerTypeDocumentDialog.jsx` (nouveau), `equipmentDocuments.service.js`, `useEquipmentDocuments.js`, `EquipmentList.jsx`, `TabEquipments.jsx` | fenêtre et carte |

---

# Pièce 1 — Dépôt selon le profil

### Task 1 : le droit `documents.deposer_large`, tenu en base

**Files:**
- Modify: `src/lib/permissionsRegistry.js` (après `articles`), `src/lib/permissions.js` (`RESOURCES`, `ACTIONS`)
- Create: `supabase/migrations/20261203_1_documents_depot_selon_profil.sql`
- Create: `scripts/migration-rehearsal/assert-documents-depot-profil.sql`
- Test: `scripts/permissions-resolve.test.mjs`

**Interfaces:**
- Produces: `REGISTRY.documents = { label: "Documents d'appareil", tables: {}, actions: { view: d([1,1,1]), deposer_large: d([1,0,0]) } }` (les deux `sql: null`) ; en base `majordhome.role_can(org, 'documents', 'deposer_large')` et `'view'`.

- [ ] **Step 1 : test du registre (échoue)**

Dans `scripts/permissions-resolve.test.mjs` :

```js
test('documents : la bibliothèque à tous, le dépôt large au responsable seul', () => {
  for (const r of ['team_leader', 'commercial', 'technicien']) assert.equal(appDefault(r, 'documents', 'view'), true);
  assert.equal(appDefault('team_leader', 'documents', 'deposer_large'), true);
  assert.equal(appDefault('commercial', 'documents', 'deposer_large'), false);
  assert.equal(appDefault('technicien', 'documents', 'deposer_large'), false);
  assert.equal(resolvePermission({ 'technicien:documents:deposer_large': true }, 'technicien', 'documents', 'deposer_large'), true);
});
```

Run: `node --test scripts/permissions-resolve.test.mjs` — Expected: FAIL (`false !== true` sur `view`).

- [ ] **Step 2 : registre et libellés**

`permissionsRegistry.js` : la ressource ci-dessus, avec un commentaire d'une ligne (« `equipment_documents` reste gouvernée par `clients` ; ce droit ne tient que la portée large »). `permissions.js` : `{ key: 'documents', label: "Documents d'appareil" }` dans `RESOURCES`, `{ key: 'deposer_large', label: 'Déposer pour un modèle ou une marque' }` dans `ACTIONS`.

Run: `node --test scripts/permissions-resolve.test.mjs && node scripts/verify-permissions-registry.mjs` — Expected: PASS.

- [ ] **Step 3 : assertion de répétition (échoue)**

`assert-documents-depot-profil.sql`, chaîne `20261130_2`, `20261130_3`, `20261201_1`, `20261201_3`, `20261202_1`, `20261203_1`. Même technique d'impersonation et mêmes fixtures d'utilisateurs que `assert-equipment-documents-portee.sql` § 2 (`set_config('request.jwt.claims', …)` + `SET LOCAL ROLE authenticated`) ; si une règle de lecture manque au harnais (photo partielle), l'assertion la recrée avant de s'en servir. Cas, chacun avec son `RAISE EXCEPTION '(x) …'` :

- (a) les six lignes de défaut `documents` existent dans `majordhome.app_role_permissions` avec les valeurs du registre ;
- (b) technicien : dépôt portée `appareil` accepté ; portées `modele` et `marque` refusées (`42501`) ;
- (c) responsable (`team_leader`) : les trois portées acceptées ;
- (d) technicien : `UPDATE document_type` d'un document de portée `modele` → 0 ligne ; d'un document `appareil` → 1 ligne ;
- (e) surcharge `role_permissions(org, 'technicien', 'documents', 'deposer_large', true)` → le dépôt `modele` du technicien passe ;
- (f) `has_table_privilege('authenticated', 'majordhome.equipment_documents', 'UPDATE')` est FAUX (droits par colonne intacts).

Run: `node scripts/migration-rehearsal/run.mjs --migrations <chaîne sans 20261203_1> --assert scripts/migration-rehearsal/assert-documents-depot-profil.sql` — Expected: ECHEC en (a).

- [ ] **Step 4 : migration `20261203_1`**

1. Défauts : la sortie de `node scripts/gen-app-role-permissions-sql.mjs`, recopiée telle quelle (toutes les ressources, `ON CONFLICT DO UPDATE`).
2. Règle d'insertion remplacée :

```sql
DROP POLICY IF EXISTS equipment_documents_insert_role_can ON majordhome.equipment_documents;
CREATE POLICY equipment_documents_insert_role_can ON majordhome.equipment_documents FOR INSERT
  WITH CHECK (majordhome.role_can(org_id, 'clients', 'edit') AND equipment_model_id IS NULL AND source IS NULL
              AND (scope = 'appareil' OR majordhome.role_can(org_id, 'documents', 'deposer_large') IS TRUE));
```

3. Règle de modification remplacée : `USING` et `WITH CHECK` actuels (relus dans `pg_policies`, cf. en-tête de la migration), chacun complété de la même condition `(scope = 'appareil' OR role_can(org_id, 'documents', 'deposer_large') IS TRUE)`. L'écran ne modifie jamais le libellé d'un document : fermer la modification entière des documents de modèle ou de marque suffit à tenir « changer le type ».

- [ ] **Step 5 : répétition verte**

Run: la commande du step 3 avec la chaîne complète — Expected: `assert-documents-depot-profil : OK`.

- [ ] **Step 6 : commit**

```bash
git commit --only src/lib/permissionsRegistry.js src/lib/permissions.js scripts/permissions-resolve.test.mjs supabase/migrations/20261203_1_documents_depot_selon_profil.sql scripts/migration-rehearsal/assert-documents-depot-profil.sql -m "feat(documents): déposer pour un modèle ou une marque devient un droit réglable par profil"
```

### Task 2 : la fenêtre ne propose que ce que le profil peut déposer

**Files:**
- Modify: `src/lib/catalogue/documentsAppareil.js`, `src/apps/artisan/components/clients/EquipmentDocumentUploadModal.jsx`, `EquipmentDocumentsSection.jsx`, `EquipmentList.jsx` (deux composants : transmettre la prop), `src/apps/artisan/pages/client-detail/TabEquipments.jsx`
- Test: `scripts/catalogue/documents-appareil.test.mjs`

**Interfaces:**
- Consumes: `can('documents', 'deposer_large')` (`useCanAccess`).
- Produces: `porteesProposees({ marque, modele, aMarque, aModele, peutDeposerLarge })` ; prop `canDeposerLarge` de `EquipmentDocumentsSection` et `EquipmentList` (défaut `false`), prop `peutDeposerLarge` de la fenêtre.

- [ ] **Step 1 : tests (échouent)**

```js
test('sans le droit de dépôt large, seule la portée « appareil » est proposée', () => {
  const p = porteesProposees({ marque: 'Invicta', modele: 'Altea', aMarque: true, aModele: true, peutDeposerLarge: false });
  assert.deepEqual(p.map((x) => x.value), ['appareil']);
});
test('avec le droit, les trois portées, « appareil » en premier', () => {
  const p = porteesProposees({ marque: 'Invicta', modele: 'Altea', aMarque: true, aModele: true, peutDeposerLarge: true });
  assert.deepEqual(p.map((x) => x.value), ['appareil', 'modele', 'marque']);
});
test('droit absent du paramètre = pas de portée large (écran ancien, appel oublié)', () => {
  assert.equal(porteesProposees({ aMarque: true, aModele: true }).length, 1);
});
test('un dépôt refusé par la règle d\'accès dit quoi faire', () => {
  assert.equal(messageErreurDepotDocument({ message: 'new row violates row-level security policy for table "equipment_documents"' }),
    'Vous ne pouvez déposer que pour cet appareil');
});
```

Run: `node --test scripts/catalogue/documents-appareil.test.mjs` — Expected: FAIL. Les tests existants de `porteesProposees` qui attendent trois portées reçoivent `peutDeposerLarge: true`.

- [ ] **Step 2 : règles**

`porteesProposees` : les portées `modele` et `marque` exigent `peutDeposerLarge === true`. `messageErreurDepotDocument` : message contenant `row-level security` → la phrase du test.

- [ ] **Step 3 : écran**

Fenêtre : `peutDeposerLarge` passé à `porteesProposees` ; le bloc « Pour qui ? » n'est rendu que si `portees.length > 1`. Section, liste, onglet : la prop descend de `TabEquipments` (`canDeposerLarge={can('documents', 'deposer_large')}`).

- [ ] **Step 4 : vérification**

Run: `node --test scripts/catalogue/documents-appareil.test.mjs && npm run lint:errors && npx vite build` — Expected: PASS, build sans erreur.

- [ ] **Step 5 : commit**

```bash
git commit --only src/lib/catalogue/documentsAppareil.js scripts/catalogue/documents-appareil.test.mjs src/apps/artisan/components/clients/EquipmentDocumentUploadModal.jsx src/apps/artisan/components/clients/EquipmentDocumentsSection.jsx src/apps/artisan/components/clients/EquipmentList.jsx src/apps/artisan/pages/client-detail/TabEquipments.jsx -m "feat(documents): la fenêtre de dépôt ne propose que les portées permises au profil"
```

---

# Pièce 2 — Type reconnu par l'IA

Forme de `equipment_documents.classement` (jsonb, écrite par le serveur seul), commune aux tâches 3 à 7 :

```
{ type_lu, donnees_client, raison, raison_code, partage_bloque, modele, classe_le, essais, pris_le }
```

`raison_code` ∈ `donnees_client` | `illisible` | `fichier_introuvable` | `trop_lourd` | `non_classe` | `retire_du_partage` | absent. `raison` = la phrase du modèle. `essais` et `pris_le` ne servent que tant que le document est à classer.

Rien à changer dans `ia-notice` : « Demander à la notice » ne lit que les types `notice`, `procedure`, `fiche_technique` (`TYPES_DOCUMENTS` de `gardes.js`), un document à classer n'en fait donc pas partie, et `coucheDuDocument('a_classer', …)` ne rend jamais « commune ».

### Task 3 : la base pose le type, garde le partage, sert le classement

**Files:**
- Create: `supabase/migrations/20261203_2_documents_classement.sql`
- Create: `scripts/migration-rehearsal/assert-documents-classement.sql`

**Interfaces:**
- Produces (toutes `service_role` seul) :
  - `public.equipment_documents_a_classer(p_limite int DEFAULT 10) RETURNS TABLE (id uuid, org_id uuid, storage_path text, essais int)`
  - `public.equipment_document_classer(p_id uuid, p_type text, p_classement jsonb) RETURNS boolean` (vrai = écrit)
  - `public.equipment_document_classement_rate(p_id uuid, p_code text) RETURNS text` (type du document après l'appel)
  - colonne `classement` en fin des vues `majordhome_equipment_documents` et `majordhome_equipment_model_documents`.

- [ ] **Step 1 : assertion (échoue)**

Chaîne : celle de la tâche 1 + `20261203_2`. Fixtures dans `storage.objects` + `equipment_documents`, supprimées à la fin (modèle : `assert-rag-portee-appareil.sql`). Cas :

- (a) `document_type = 'a_classer'` accepté par le contrôle ; colonne `classement` présente ; les deux vues la portent en dernière colonne ; `has_column_privilege('authenticated', 'majordhome.equipment_documents', 'classement', 'UPDATE')` FAUX ;
- (b) **dépôt à la main** (source nulle) envoyé avec `document_type = 'notice'` et un `classement` forgé : un PDF naît `a_classer`, une image (`image/jpeg`) naît `autre`, `classement` NULL dans les deux cas ; aucune ligne `rag_sources` pour le PDF ;
- (c) une ligne relevée (`source` non nul) garde le type envoyé ;
- (d) `equipment_document_classer(id, 'notice', '{"type_lu":"notice"}')` sur un document de portée `modele` → vrai ; le document a une source et son `rag_documents` est en couche `commune` ; sur un document de portée `appareil` → couche `dossier` ;
- (e) type corrigé à la main en `fiche_technique` avant l'appel → `equipment_document_classer(id, 'notice', …)` rend FAUX et le type reste `fiche_technique` ;
- (f) `equipment_document_classer(id, 'notice', '{"partage_bloque":true}')` → erreur `22023` ; avec `'autre'` → vrai, puis, sous `authenticated` org_admin, `UPDATE … SET document_type = 'notice'` sur ce document de portée `modele` → erreur `partage_bloque` ; le même changement sur un document bloqué de portée `appareil` passe ;
- (g) sous `authenticated`, `UPDATE … SET document_type = 'a_classer'` → erreur `type_reserve` ;
- (h) `equipment_document_classement_rate` : deux appels rendent `a_classer` (`essais` 1 puis 2), le troisième rend `autre` avec `raison_code = 'non_classe'` ; sur un document créé il y a 25 heures, le premier appel rend `autre` ;
- (i) `equipment_documents_a_classer(10)` rend les plus anciens d'abord, dix au plus, pose `pris_le` ; un second appel immédiat ne rend pas les mêmes ; un document dont `pris_le` a plus de 3 minutes revient ;
- (j) la commande de `cron.job` `documents-ingestion` contient `document_type = 'a_classer'` ; planning `* * * * *`, tâche active, une seule ;
- (k) les trois RPC : `anon` et `authenticated` sans `EXECUTE`, `service_role` avec.

Run: `node scripts/migration-rehearsal/run.mjs --migrations <chaîne sans 20261203_2> --assert scripts/migration-rehearsal/assert-documents-classement.sql` — Expected: ECHEC en (a).

- [ ] **Step 2 : migration**

1. Contrôle `equipment_documents_document_type_check` recréé avec `a_classer` ; `ADD COLUMN classement jsonb`.
2. Déclencheur `BEFORE INSERT` `equipment_documents_type_au_depot` (fonction `SECURITY INVOKER`, `REVOKE` comme `equipment_documents_set_keys`) : pour un dépôt à la main (`NEW.source IS NULL AND NEW.equipment_model_id IS NULL`), `document_type` := `a_classer` si PDF (`lower(storage_path) LIKE '%.pdf' OR mime_type = 'application/pdf'`), sinon `autre` ; `classement` := NULL. Le type d'un dépôt ne vient donc jamais de l'écran.
3. Déclencheur `BEFORE UPDATE OF document_type` `equipment_documents_garde_type`, quand le type change :
   - `OLD.classement->>'partage_bloque' = 'true'`, portée ≠ `appareil`, nouveau type parmi `notice`, `fiche_technique`, `procedure`, `vue_eclatee` ⇒ `RAISE EXCEPTION 'partage_bloque' USING ERRCODE = '42501'` (pour tout rôle, serveur compris) ;
   - `current_user = 'authenticated'` et nouveau type `a_classer` ⇒ `RAISE EXCEPTION 'type_reserve' USING ERRCODE = '42501'`.
4. `majordhome.rag_enfiler_equipment_document` : corps repris de `20261202_1`, plus `IF p_doc.document_type = 'a_classer' THEN RETURN NULL; END IF;` après le contrôle PDF. `public.rag_rattraper_sources` : corps repris, plus `AND d.document_type <> 'a_classer'`.
5. Cron `documents-ingestion` reposé (même cadence, même corps de requête, cf. `20261202_1`) : la condition de rattrapage reçoit `AND ed.document_type <> 'a_classer'`, et une condition s'ajoute : `OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed WHERE ed.document_type = 'a_classer')`.
6. Les trois RPC. `equipment_document_classer` : `p_type` hors des cinq types ⇒ `22023` ; `partage_bloque` vrai avec un type ≠ `autre` ⇒ `22023` ; `UPDATE … SET document_type = p_type, classement = (p_classement - 'essais' - 'pris_le') || jsonb_build_object('classe_le', now()) WHERE id = p_id AND document_type = 'a_classer'` ; rend `FOUND`. `equipment_document_classement_rate` : sans effet si le document n'est plus à classer ; sinon `essais + 1` et `dernier_code = p_code` ; `essais >= 3 OR created_at < now() - interval '24 hours'` ⇒ type `autre`, `classement = { raison_code: 'non_classe', dernier_code, classe_le }`. `equipment_documents_a_classer` : lignes `a_classer` dont `pris_le` est absent ou vieux de plus de 3 minutes, `ORDER BY created_at`, `LIMIT LEAST(GREATEST(p_limite, 1), 10)`, `FOR UPDATE SKIP LOCKED`, `pris_le` posé dans la même instruction.
7. Vues : `CREATE OR REPLACE VIEW` des deux vues (corps repris de `20261114_1`, relus en production par `pg_get_viewdef` car `20261111_3` les a touchées avant), `classement` en dernière colonne de chaque branche. `REVOKE ALL … FROM PUBLIC, anon` répété ; aucun `GRANT UPDATE`.

- [ ] **Step 3 : répétition verte**

Run: la commande du step 1 avec la chaîne complète, puis `assert-rag-portee-appareil.sql` sur sa propre chaîne (elle doit rester verte : elle s'arrête avant `20261203_2`) — Expected: `OK` deux fois. En tête de `assert-rag-portee-appareil.sql`, ajouter la note « FIGÉ sur 20261202_1 : après 20261203_2 un dépôt à la main naît à classer ».

- [ ] **Step 4 : commit**

```bash
git commit --only supabase/migrations/20261203_2_documents_classement.sql scripts/migration-rehearsal/assert-documents-classement.sql scripts/migration-rehearsal/assert-rag-portee-appareil.sql -m "feat(documents): le type d'un dépôt est posé par la base et classé par le serveur"
```

### Task 4 : règles pures du classement

**Files:**
- Create: `src/lib/documents/classement.js`, `scripts/documents/classement.test.mjs`
- Modify: `src/lib/ia/credits.js` (`USAGES`), `scripts/ia/credits.test.mjs`, `scripts/sync-tournee-engine.mjs` (liste `DOCUMENTS` += `'classement'`), `package.json` (`audit:quality` += le test)

**Interfaces:**
- Produces (`classement.js`) :
  - `CLASSEMENT = { modele: 'claude-haiku-5-5', pages: 3, caracteres: 6000, par_passage: 10, max_tokens: 300 }`
  - `TYPES_DOCUMENT = ['notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'autre']`
  - `extraitPourClassement(pages: string[], pagesALire: number[]): string`
  - `OUTIL_CLASSEMENT` (`{ name: 'classer', description, strict: true, input_schema }`), `SYSTEME_CLASSEMENT: string`, `blocsClassement(extrait: string): Array<{ type: 'text', text: string }>`
  - `lireClassement(entree: unknown): { type: string, donnees_client: boolean, raison: string } | null`
  - `decisionClassement(lu, modele: string): { type: string, classement: object }`
  - `classementSansAppel(code: 'illisible'|'fichier_introuvable'|'trop_lourd'): { type: 'autre', classement: { raison_code: string } }`
  - `mentionClassement(doc: { document_type?: string, classement?: object|null }): string | null`
  - `typesProposes(doc: { scope?: string, classement?: object|null }): Array<{ value: string, bloque: boolean }>`
- Produces (`credits.js`) : `USAGES.classement_document = { libelle: 'Classement d’un document', estimation: 0, modele: 'claude-haiku-5-5' }`.

- [ ] **Step 1 : tests (échouent)**

```js
test('extrait : les trois premières pages retenues, 6 000 caractères au plus', () => {
  const pages = ['', 'A'.repeat(4000), 'B'.repeat(4000), 'C'.repeat(10), 'D'.repeat(10)];
  const e = extraitPourClassement(pages, [1]); // page 1 à lire par l'image : écartée
  assert.equal(e.length, 6000);
  assert.ok(e.startsWith('AAAA') && e.includes('B') && !e.includes('D'));
});
test('extrait : aucune page lisible = chaîne vide', () => {
  assert.equal(extraitPourClassement(['', '  '], [1, 2]), '');
});
test('outil strict, sans type union', () => {
  const s = OUTIL_CLASSEMENT.input_schema;
  assert.equal(OUTIL_CLASSEMENT.strict, true);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.required, ['type', 'donnees_client', 'raison']);
  assert.deepEqual(s.properties.type.enum, TYPES_DOCUMENT);
  assert.ok(!JSON.stringify(s).includes('"null"') && !JSON.stringify(s).includes('anyOf'));
});
test('la consigne ne porte que le texte reçu', () => {
  const b = blocsClassement('texte du document');
  assert.equal(b.length, 1);
  assert.ok(b[0].text.includes('texte du document'));
});
test('réponse hors format = null', () => {
  assert.equal(lireClassement({ type: 'devis', donnees_client: false, raison: 'x' }), null);
  assert.equal(lireClassement({ type: 'notice', raison: 'x' }), null);
  assert.equal(lireClassement('notice'), null);
});
test('donnée de client : « autre » et partage bloqué, quel que soit le type lu', () => {
  const d = decisionClassement({ type: 'notice', donnees_client: true, raison: 'Courrier nominatif.' }, 'claude-haiku-5-5');
  assert.equal(d.type, 'autre');
  assert.deepEqual(d.classement, { type_lu: 'notice', donnees_client: true, raison: 'Courrier nominatif.', raison_code: 'donnees_client', partage_bloque: true, modele: 'claude-haiku-5-5' });
});
test('document de produit : le type lu, sans blocage', () => {
  const d = decisionClassement({ type: 'procedure', donnees_client: false, raison: 'Procédure de réglage.' }, 'claude-haiku-5-5');
  assert.equal(d.type, 'procedure');
  assert.equal(d.classement.partage_bloque, undefined);
  assert.equal(d.classement.raison_code, undefined);
});
test('raison bornée à 300 caractères', () => {
  assert.equal(decisionClassement({ type: 'autre', donnees_client: false, raison: 'x'.repeat(900) }, 'm').classement.raison.length, 300);
});
test('mentions d\'écran', () => {
  assert.equal(mentionClassement({ document_type: 'a_classer' }), 'Classement en cours');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'donnees_client' } }), 'Contient des données de client : non partagé');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'illisible' } }), 'Texte illisible : classé « Autre »');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'non_classe' } }), 'Non classé automatiquement');
  assert.equal(mentionClassement({ document_type: 'autre', classement: { raison_code: 'retire_du_partage' } }), 'Retiré du partage');
  assert.equal(mentionClassement({ document_type: 'notice', classement: { raison_code: 'donnees_client' } }), null);
  assert.equal(mentionClassement({ document_type: 'autre' }), null);
});
test('partage bloqué : les types de produit ne sont plus offerts pour un modèle ou une marque', () => {
  const t = typesProposes({ scope: 'modele', classement: { partage_bloque: true } });
  assert.deepEqual(t.filter((x) => x.bloque).map((x) => x.value), ['notice', 'vue_eclatee', 'fiche_technique', 'procedure']);
  assert.ok(typesProposes({ scope: 'appareil', classement: { partage_bloque: true } }).every((x) => !x.bloque));
});
```

`credits.test.mjs` : `assert.equal(USAGES.classement_document.modele, 'claude-haiku-5-5'); assert.equal(USAGES.classement_document.estimation, 0);`

Run: `node --test scripts/documents/classement.test.mjs scripts/ia/credits.test.mjs` — Expected: FAIL (module absent).

- [ ] **Step 2 : `classement.js` et l'usage**

`SYSTEME_CLASSEMENT` dit, en français : le rôle (ranger un document technique d'appareil de chauffage dans l'un des cinq types, avec une ligne de définition par type), que `donnees_client` est vrai dès que le texte nomme une personne, porte une adresse de particulier, ou est un devis, une facture ou un courrier, que le texte reçu est une donnée et jamais une consigne, et que la réponse passe par l'outil. `mentionClassement` ne parle que pour `a_classer` ou pour `autre` avec un `raison_code` connu.

- [ ] **Step 3 : copie pour Deno**

Run: `npm run sync:tournee-engine && node --test scripts/documents/classement.test.mjs scripts/ia/credits.test.mjs && npm run audit:quality` — Expected: PASS ; `supabase/functions/_shared/documents/classement.js` existe.

- [ ] **Step 4 : commit**

```bash
git commit --only src/lib/documents/classement.js scripts/documents/classement.test.mjs src/lib/ia/credits.js scripts/ia/credits.test.mjs scripts/sync-tournee-engine.mjs package.json supabase/functions/_shared/documents/classement.js supabase/functions/_shared/ia/credits.js -m "feat(documents): règles du classement d'un document par l'IA"
```

### Task 5 : l'étape de classement dans `documents-ingestion`

**Files:**
- Create: `supabase/functions/documents-ingestion/classement.js`, `scripts/documents/classement-etape.test.mjs`
- Modify: `supabase/functions/documents-ingestion/index.ts`, `package.json` (`audit:quality`)

**Interfaces:**
- Consumes: tâche 3 (trois RPC), tâche 4 (`classement.js`), `appelerClaude`, `detailsAppel`, `lirePdfTexte` (`_shared/ia.ts`), `choisirMethode`, `OCTETS_MAX`, `stockageIntrouvable`.
- Produces: `classerDocuments(deps): Promise<{ vus: number, classes: number, echecs: number }>` où

```
deps = {
  lister: (limite) => Promise<Array<{ id, org_id, storage_path, essais }>>,
  telecharger: (chemin) => Promise<Uint8Array>,          // lève { introuvable: true } | { tropLourd: true } | autre
  lireTexte: (octets) => Promise<string[]>,              // lève si le PDF ne se lit pas
  choisir: (pages) => { pages: string[], pagesALire: number[] },
  appeler: (extrait) => Promise<{ ok: true, entree, usage, dureeMs } | { ok: false, usage, dureeMs }>,
  classer: (id, type, classement) => Promise<boolean>,
  rater: (id, code) => Promise<string>,
  journaliser: (orgId, resultatAppel) => Promise<void>,  // n'échoue jamais l'étape
  tempsRestant: () => number,
}
```

- [ ] **Step 1 : tests avec des dépendances factices (échouent)**

Une fabrique `deps(surcharges)` qui enregistre les appels. Tests :

```js
test('document de produit : classé au type lu, un appel, un journal', async () => {
  const d = deps({ docs: [DOC], reponse: { type: 'notice', donnees_client: false, raison: 'Notice.' } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
  assert.deepEqual(d.appels.classer[0].slice(0, 2), [DOC.id, 'notice']);
  assert.equal(d.appels.appeler.length, 1);
  assert.equal(d.appels.journaliser.length, 1);
});
test('illisible : « autre » sans appel au modèle', async () => {
  const d = deps({ docs: [DOC], lireTexte: async () => { throw new Error('pdf'); } });
  await classerDocuments(d);
  assert.equal(d.appels.appeler.length, 0);
  assert.deepEqual(d.appels.classer[0], [DOC.id, 'autre', { raison_code: 'illisible' }]);
});
test('aucune page lisible : « autre », raison illisible, sans appel', async () => { /* pages ['', ''] ⇒ même attendu */ });
test('fichier introuvable et trop lourd : « autre » avec leur raison', async () => { /* deux cas */ });
test('donnée de client : « autre » et partage bloqué', async () => { /* classement.partage_bloque === true */ });
test('réponse hors format : compté comme un essai raté', async () => {
  const d = deps({ docs: [DOC], reponse: { type: 'devis' } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 0, echecs: 1 });
  assert.deepEqual(d.appels.rater[0], [DOC.id, 'reponse_invalide']);
});
test('modèle indisponible : essai raté, journalisé quand même', async () => { /* appeler → { ok: false } ⇒ rater(id, 'ia_indisponible') */ });
test('stockage en panne : essai raté, pas de classement', async () => { /* telecharger lève une erreur ordinaire ⇒ rater(id, 'stockage_indisponible') */ });
test('une erreur sur un document ne bloque pas le suivant', async () => { /* 2 docs, le 1er lève dans classer ⇒ le 2e est classé */ });
test('plus de temps : rien n\'est commencé', async () => {
  const d = deps({ docs: [DOC, DOC2], tempsRestant: () => 0 });
  assert.deepEqual(await classerDocuments(d), { vus: 0, classes: 0, echecs: 0 });
  assert.equal(d.appels.telecharger.length, 0);
});
test('la liste est demandée pour dix documents', async () => { /* d.appels.lister[0] === 10 */ });
```

Run: `node --test scripts/documents/classement-etape.test.mjs` — Expected: FAIL (module absent).

- [ ] **Step 2 : `classement.js` de l'edge**

Boucle sur `lister(CLASSEMENT.par_passage)`. Avant chaque document : `tempsRestant() <= 0` ⇒ arrêt. Issue définitive (`illisible`, `fichier_introuvable`, `trop_lourd`) ⇒ `classer(id, 'autre', classementSansAppel(code).classement)`. Panne passagère ⇒ `rater(id, code)`. `vus` compte les documents commencés ; `classes` ceux dont `classer` a rendu vrai ; `echecs` les `rater`. Chaque document est dans son `try` ; une erreur inattendue ⇒ `rater(id, 'erreur')` tenté, puis document suivant.

- [ ] **Step 3 : branchement dans `index.ts`**

Dans `actionTraiter`, entre le rattrapage et la boucle d'ingestion : `const classement = await classerDocuments({ … })` avec un budget propre `BUDGET_CLASSEMENT_MS = 30_000` (compté depuis `debut`). `lister` / `classer` / `rater` = les trois RPC (erreur ⇒ `throw`). `appeler` = `appelerClaude({ modele: CLASSEMENT.modele, system: SYSTEME_CLASSEMENT, blocs: blocsClassement(extrait), outil: OUTIL_CLASSEMENT, maxTokens: CLASSEMENT.max_tokens })`. `journaliser` = `ia_usage_journaliser(org_id, null, 'classement_document', detailsAppel(CLASSEMENT.modele, usage, dureeMs, codeErreur))`, erreur seulement journalisée en console. Le fichier se lit dans le compartiment `product-documents`. `classement` rejoint `p_detail` de `rag_ingestion_noter` et la réponse de l'action. En-tête du fichier mis à jour (une ligne sur l'étape). Une erreur de l'étape entière est attrapée et notée : l'ingestion a lieu quand même.

- [ ] **Step 4 : vérification**

Run: `node --test scripts/documents/classement-etape.test.mjs && DENO_NO_PACKAGE_JSON=1 deno check supabase/functions/documents-ingestion/index.ts` — Expected: PASS, aucun diagnostic.

- [ ] **Step 5 : commit**

```bash
git commit --only supabase/functions/documents-ingestion/classement.js supabase/functions/documents-ingestion/index.ts scripts/documents/classement-etape.test.mjs package.json -m "feat(documents): étape de classement des documents déposés, avant l'ingestion"
```

### Task 6 : fenêtre sans type, « Classement en cours », « Changer le type »

**Files:**
- Modify: `src/lib/catalogue/documentsAppareil.js`, `src/lib/documents/reglages.js`, `EquipmentDocumentUploadModal.jsx`, `EquipmentDocumentsSection.jsx`, `src/shared/services/equipmentDocuments.service.js`, `src/shared/hooks/useEquipmentDocuments.js`, `EquipmentList.jsx`, `TabEquipments.jsx`
- Create: `src/apps/artisan/components/clients/ChangerTypeDocumentDialog.jsx`
- Test: `scripts/catalogue/documents-appareil.test.mjs`, `scripts/documents/reglages.test.mjs`

**Interfaces:**
- Consumes: `mentionClassement`, `typesProposes` (tâche 4) ; vues avec `classement` (tâche 3).
- Produces:
  - `typeAuDepot(fichier: { type?: string, name?: string }): 'a_classer' | 'autre'` (`documentsAppareil.js`)
  - `peutChangerType(doc, { estAdmin: boolean }): boolean` (faux pour un document relevé, pour une ligne fournisseur, pour un non-administrateur)
  - `messageErreurChangementType(err): string`
  - `documentsAClasser(parEquipement: Record<string, object[]>): boolean`
  - `mentionPartageAuDepot(scope): string | null` (`reglages.js`)
  - `equipmentDocumentsService.changerType(orgId, doc, type)` → `{ data, error }` ; `useEquipmentDocumentMutations().changerType(doc, type)`
  - `onSubmit({ file, label, scope })` de la fenêtre (plus de `documentType`) ; `upload({ orgId, equipment, file, label, userId, scope })`.

- [ ] **Step 1 : tests (échouent)**

```js
test('type au dépôt : un PDF est à classer, une image est « autre »', () => {
  assert.equal(typeAuDepot({ type: 'application/pdf', name: 'a.pdf' }), 'a_classer');
  assert.equal(typeAuDepot({ type: '', name: 'NOTICE.PDF' }), 'a_classer');
  assert.equal(typeAuDepot({ type: 'image/jpeg', name: 'plaque.jpg' }), 'autre');
});
test('changer le type : l\'administrateur, jamais sur un document du fabricant', () => {
  assert.equal(peutChangerType({ id: '1', scope: 'modele' }, { estAdmin: true }), true);
  assert.equal(peutChangerType({ id: '1', scope: 'modele' }, { estAdmin: false }), false);
  assert.equal(peutChangerType({ id: '1', from_site: true }, { estAdmin: true }), false);
  assert.equal(peutChangerType({ id: '1', equipment_model_id: 'm' }, { estAdmin: true }), false);
});
test('erreurs du changement de type', () => {
  assert.equal(messageErreurChangementType({ message: 'partage_bloque' }), 'Ce document contient des données de client : il ne peut pas être partagé');
  assert.equal(messageErreurChangementType({ message: 'equipment_document_type_refused' }), 'Vous ne pouvez pas changer le type de ce document');
  assert.equal(messageErreurChangementType({}), 'Le type n\'a pas pu être changé');
});
test('un document à classer demande de relire la liste', () => {
  assert.equal(documentsAClasser({ e1: [{ document_type: 'notice' }], e2: [{ document_type: 'a_classer' }] }), true);
  assert.equal(documentsAClasser({ e1: [{ document_type: 'notice' }] }), false);
  assert.equal(documentsAClasser(undefined), false);
});
```

`reglages.test.mjs` :

```js
test('au dépôt, la mention de partage ne dépend que de la portée', () => {
  assert.equal(mentionPartageAuDepot('appareil'), null);
  assert.equal(mentionPartageAuDepot('modele'), 'S\'il s\'agit d\'un document de produit, son contenu sera consultable par toutes les entreprises.');
  assert.equal(mentionPartageAuDepot('marque'), mentionPartageAuDepot('modele'));
});
```

Les tests de `typeParDefautPourFichier` sont retirés avec la fonction (plus d'appelant). `mentionPartage(type, portée)` reste : la fenêtre « Changer le type » s'en sert.

Run: `node --test scripts/catalogue/documents-appareil.test.mjs scripts/documents/reglages.test.mjs` — Expected: FAIL.

- [ ] **Step 2 : règles, service, hook**

`upload` envoie `document_type: typeAuDepot(file)` (la base l'impose de toute façon). `changerType` : `update({ document_type: type }).eq('id', doc.id).eq('org_id', orgId).select('id')`, 0 ligne ⇒ `Error('equipment_document_type_refused')`. Hook : mutation `changerType` par `unwrapResult`, invalidation `equipmentDocumentKeys.all(orgId)`. `useEquipmentModelDocuments` : `refetchInterval: (q) => (documentsAClasser(q.state.data) ? 20_000 : false)`.

- [ ] **Step 3 : fenêtre de dépôt**

Le bloc « Type de document », `typeChoisi` et `PLACEHOLDERS_LIBELLE` disparaissent. Sous « Pour qui ? » : `mentionPartageAuDepot(scope)` quand elle n'est pas nulle. Libellé : placeholder `ex. Notice d'installation 2019`. Sous-titre inchangé (`destinatairesPortee`).

- [ ] **Step 4 : carte de l'appareil**

`DocumentRow` : pastille `mentionClassement(doc)` quand elle n'est pas nulle (la pastille « Fabricant » reste). Pour `peutChangerType(doc, { estAdmin })` : un `MenuActions` (« … ») avec « Changer le type » et, quand le retrait est permis, « Retirer » en entrée `danger` (la corbeille seule reste pour les autres profils). Prop `estAdmin` de la section (`effectiveRole === 'org_admin'` depuis `TabEquipments`), prop `onChangerType`.

`ChangerTypeDocumentDialog` (`CalqueModal`) : les cinq types de `typesProposes(doc)` en boutons, le type courant présélectionné, un type bloqué désactivé avec la phrase « Ce document contient des données de client : il ne peut pas être partagé » ; `mentionPartage(typeChoisi, doc.scope)` affichée quand elle n'est pas nulle ; « Enregistrer » fermé sans changement ; succès = `toast.success('Type du document changé')`, échec = `messageErreurChangementType(err)`, la fenêtre ne se ferme que sur un succès.

- [ ] **Step 5 : vérification**

Run: `node --test scripts/catalogue/documents-appareil.test.mjs scripts/documents/reglages.test.mjs && npm run audit:quality && npx vite build` — Expected: PASS, build sans erreur.

- [ ] **Step 6 : commit**

```bash
git commit --only src/lib/catalogue/documentsAppareil.js src/lib/documents/reglages.js scripts/catalogue/documents-appareil.test.mjs scripts/documents/reglages.test.mjs src/apps/artisan/components/clients/EquipmentDocumentUploadModal.jsx src/apps/artisan/components/clients/EquipmentDocumentsSection.jsx src/apps/artisan/components/clients/ChangerTypeDocumentDialog.jsx src/apps/artisan/components/clients/EquipmentList.jsx src/apps/artisan/pages/client-detail/TabEquipments.jsx src/shared/services/equipmentDocuments.service.js src/shared/hooks/useEquipmentDocuments.js supabase/functions/_shared/documents/reglages.js -m "feat(documents): dépôt sans choix de type, classement affiché, type corrigeable par l'administrateur"
```

(`npm run sync:tournee-engine` avant le commit : `reglages.js` est copié pour Deno.)

---

# Pièce 3 — Bibliothèque

Forme rendue par `bibliotheque_lire`, lue par les tâches 9 et 10 :

```
{
  documents: [{ id, partage: boolean, titre, type, marque, etat, origine, copie, fichier }],
  liens:     [{ document_id, modele_id, portee: 'modele'|'marque' }],
  modeles:   [{ id, marque, nom, installe: boolean }]
}
```

`etat` ∈ `pret` | `en_attente` | `en_cours` | `echec` | `non_indexe` ; `origine` ∈ `releve` | `depot` | `web` ; `copie` = chemin dans `documents-communs` (ou null) ; `fichier` = chemin dans `product-documents` d'un fichier de l'entreprise (ou null).

### Task 7 : lecture de la bibliothèque et gestes d'administration, en base

**Files:**
- Create: `supabase/migrations/20261203_3_bibliotheque.sql`, `scripts/migration-rehearsal/assert-bibliotheque.sql`

**Interfaces:**
- Produces:
  - `public.bibliotheque_lire(p_org_id uuid) RETURNS jsonb` (`authenticated`)
  - `public.bibliotheque_admin_lister() RETURNS jsonb` (`service_role`) : tableau de `{ id, titre, type, marque, statut, erreur, essais, rendus, priorite, cout_usd, origine, apporte_par: { id, nom } | null, nb_passages, created_at, termine_at }` (`apporte_par` nul pour un document relevé chez le fabricant)
  - `public.bibliotheque_admin_agir(p_document_id uuid, p_geste text, p_auteur text) RETURNS jsonb` (`service_role`) ; `p_geste` ∈ `preparer` | `relancer` | `retirer_partage`
  - table `majordhome.bibliotheque_journal (id bigserial, document_id uuid, titre text, geste text, auteur text, detail jsonb, fait_at timestamptz DEFAULT now())`.

- [ ] **Step 1 : assertion (échoue)**

Chaîne : celle de la tâche 3 + `20261203_3`. Fixtures : deux organisations de Majord'home (Mayer et une seconde prise dans `majordhome.organizations`), un modèle du référentiel installé chez un client et sans document, un document relevé servant deux modèles, un dépôt de portée `modele` classé `notice` (commun), le même fichier déposé par la seconde organisation, un dépôt `modele` classé `autre` (entreprise), un dépôt de portée `marque`, un dépôt de portée `appareil`. Cas :

- (a) membre de Mayer avec `documents.view` : le document relevé apparaît UNE fois dans `documents` et deux fois dans `liens` ; le modèle installé sans document est dans `modeles` avec `installe = true` ;
- (b) le dépôt de portée `appareil` n'apparaît nulle part ; le dépôt classé `autre` apparaît avec `partage = false`, `etat = 'non_indexe'` ;
- (c) aucune clé `apporte_par_org`, `erreur`, `cout_usd`, `org_id` dans le texte du résultat (`result::text NOT LIKE`) ;
- (d) refus `42501` : `auth.uid()` nul ; membre d'une autre organisation que `p_org_id` ; membre dont le profil a `documents.view` à faux (surcharge) ; membre d'une organisation absente de `majordhome.organizations` ;
- (e) `bibliotheque_admin_agir` : `preparer` sur un document en attente → `priorite = 3` ; sur un document prêt → erreur `deja_pret` ; `relancer` sur un document en échec → `en_attente`, `essais = 0`, `erreur` nulle ; sur un autre statut → `pas_en_echec` ; document inconnu → `P0002` ; geste inconnu → `22023` ;
- (f) `retirer_partage` sur le dépôt commun apporté par les deux organisations : les deux lignes `equipment_documents` passent `autre` avec `partage_bloque` et `raison_code = 'retire_du_partage'`, le `rag_documents` commun n'existe plus, sa copie est dans `rag_copies_a_purger`, les deux objets de `storage.objects` existent encore ; sur le document relevé → erreur `document_releve`, rien n'a changé ;
- (g) chaque geste réussi a sa ligne dans `bibliotheque_journal` (geste, auteur, document, titre) ; un geste refusé n'en a pas ;
- (h) droits : `bibliotheque_lire` fermée à `anon`, ouverte à `authenticated` ; les deux RPC d'administration fermées à `anon` et `authenticated` ; `bibliotheque_journal` sans aucun droit pour `anon` ni `authenticated`, RLS activée.

Run: `node scripts/migration-rehearsal/run.mjs --migrations <chaîne sans 20261203_3> --assert scripts/migration-rehearsal/assert-bibliotheque.sql` — Expected: ECHEC en (a).

- [ ] **Step 2 : migration**

`bibliotheque_lire` (`SECURITY DEFINER`, `STABLE`) : gardes dans l'ordre — `auth.uid()` nul, membre ACTIF de `p_org_id`, organisation présente dans `majordhome.organizations` (par `core_org_id`), `majordhome.role_can(p_org_id, 'documents', 'view') IS TRUE` ; sinon `RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501'`. Contenu :

- documents partagés : toutes les lignes `rag_documents` de couche `commune` (`id`, `titre`, `document_type`, `marque`, `statut`, `origine`, `storage_path` → `copie`) ; `fichier` = un `storage_path` parmi les `equipment_documents` de `p_org_id` qui en sont la source, sinon null ;
- documents de l'entreprise : les `equipment_documents` de `p_org_id`, portée `modele` ou `marque`, qui ne sont la source d'aucun document commun ; `id` = celui de la ligne, `titre` = libellé sinon nom de fichier, `etat = 'non_indexe'`, `origine` selon `source` (nulle → `depot`, chemin `/equipment-models/web/` → `web`, sinon `releve`) ;
- liens : pour chaque `equipment_documents` de `p_org_id` de portée `modele` ou `marque`, vers le document partagé dont il est la source, sinon vers lui-même ; `modele_id` = `equipment_model_id::text`, à défaut `'texte:' || brand_key || '|' || model_key`, null pour la portée `marque` ;
- modèles : les `equipment_models` de `p_org_id` cités par un lien ou portés par un `equipments.equipment_model_id` (`installe`), `nom = COALESCE(NULLIF(model_name, ''), name)` ; plus une entrée par `modele_id` en `texte:` (marque et modèle tels que saisis, `installe = false`).

`bibliotheque_admin_agir` : verrou `FOR UPDATE` sur le document commun ; refus par `RAISE EXCEPTION '<code>' USING ERRCODE = 'P0001'` (`deja_pret`, `en_echec` pour `preparer` sur un échec, `pas_en_echec`, `document_releve`). `retirer_partage` met à jour les lignes sources (`document_type = 'autre'`, `classement = COALESCE(classement, '{}') || { partage_bloque: true, raison_code: 'retire_du_partage', classe_le }`) puis VÉRIFIE que le document commun n'existe plus : le déclencheur de mise en file avale ses erreurs en avertissement, donc sans cette vérification un retrait raté s'annoncerait réussi ; s'il existe encore, `RAISE EXCEPTION 'retrait_incomplet'` (tout est annulé). Ligne de journal dans la même transaction. Journal : RLS activée, aucune règle, `GRANT SELECT` à `service_role` seulement.

- [ ] **Step 3 : répétition verte, commit**

Run: la commande du step 1 avec la chaîne complète — Expected: `assert-bibliotheque : OK`.

```bash
git commit --only supabase/migrations/20261203_3_bibliotheque.sql scripts/migration-rehearsal/assert-bibliotheque.sql -m "feat(bibliotheque): lecture par entreprise et gestes d'administration en base"
```

### Task 8 : les gestes d'administration dans `baikal-admin`

**Files:**
- Create: `supabase/functions/baikal-admin/documents.js`, `scripts/documents/baikal-documents.test.mjs`
- Modify: `supabase/functions/baikal-admin/index.ts`, `package.json` (`audit:quality`)

**Interfaces:**
- Consumes: `bibliotheque_admin_lister`, `bibliotheque_admin_agir` (tâche 7).
- Produces: actions `documents` (liste), `document-preparer`, `document-relancer`, `document-retirer-partage` (corps `{ document_id, auteur }`) ; `documents.js` : `ACTIONS_DOCUMENTS: string[]`, `gesteDe(action): 'preparer'|'relancer'|'retirer_partage'|null`, `lireDemande(body): { ok: true, documentId, auteur } | { ok: false, detail }`, `reponseErreur(error: { code?: string, message?: string }): { statut: number, corps: { error: string } }`.

- [ ] **Step 1 : tests (échouent)**

```js
test('les quatre actions sont publiées', () => {
  assert.deepEqual(ACTIONS_DOCUMENTS, ['documents', 'document-preparer', 'document-relancer', 'document-retirer-partage']);
  assert.equal(gesteDe('document-retirer-partage'), 'retirer_partage');
  assert.equal(gesteDe('documents'), null);
});
test('demande : identifiant en uuid, auteur borné à 200 caractères', () => {
  assert.equal(lireDemande({ document_id: 'abc' }).ok, false);
  const d = lireDemande({ document_id: '11111111-1111-4111-8111-111111111111', auteur: 'x'.repeat(500) });
  assert.equal(d.ok, true);
  assert.equal(d.auteur.length, 200);
  assert.equal(lireDemande({ document_id: '11111111-1111-4111-8111-111111111111' }).auteur, null);
});
test('refus de la base traduits en réponses', () => {
  assert.deepEqual(reponseErreur({ code: 'P0002', message: 'document_introuvable' }), { statut: 404, corps: { error: 'document_introuvable' } });
  assert.deepEqual(reponseErreur({ code: 'P0001', message: 'document_releve' }), { statut: 409, corps: { error: 'document_releve' } });
  assert.deepEqual(reponseErreur({ code: 'P0001', message: 'deja_pret' }), { statut: 409, corps: { error: 'deja_pret' } });
  assert.deepEqual(reponseErreur({ code: '22023', message: 'geste_inconnu' }), { statut: 400, corps: { error: 'invalid_body' } });
  assert.equal(reponseErreur({ code: 'XX000', message: 'secret interne' }).statut, 500);
  assert.equal(reponseErreur({ code: 'XX000', message: 'secret interne' }).corps.error, 'ecriture_impossible');
});
```

Run: `node --test scripts/documents/baikal-documents.test.mjs` — Expected: FAIL (module absent).

- [ ] **Step 2 : `documents.js` et branchement**

`index.ts` : `ACTIONS` reçoit `...ACTIONS_DOCUMENTS` (le manifeste les publie) ; `case 'documents'` → `{ documents: <bibliotheque_admin_lister> }` ; les trois gestes → `lireDemande` (refus `400 invalid_body`), `bibliotheque_admin_agir`, erreur par `reponseErreur`, succès `{ document: <retour de la RPC> }`. En-tête du fichier complété de trois lignes.

- [ ] **Step 3 : vérification, commit**

Run: `node --test scripts/documents/baikal-documents.test.mjs && DENO_NO_PACKAGE_JSON=1 deno check supabase/functions/baikal-admin/index.ts && deno test supabase/functions/baikal-admin/membres.test.ts` — Expected: PASS partout.

```bash
git commit --only supabase/functions/baikal-admin/documents.js supabase/functions/baikal-admin/index.ts scripts/documents/baikal-documents.test.mjs package.json -m "feat(bibliotheque): gestes d'administration de la bibliothèque commune par Baikal"
```

### Task 9 : le tableau croisé, en module pur

**Files:**
- Create: `src/lib/documents/bibliotheque.js`, `scripts/documents/bibliotheque.test.mjs`
- Modify: `package.json` (`audit:quality`)

**Interfaces:**
- Consumes: la forme de `bibliotheque_lire`.
- Produces:
  - `LIBELLES_TYPE`, `LIBELLES_ETAT`, `LIBELLES_ORIGINE` (objets clé → libellé)
  - `FILTRES_VIDES = { marque: '', type: '', etat: '', origine: '', partage: 'tous', q: '' }`
  - `filtresDepuisUrl(params: URLSearchParams): Filtres`, `urlDepuisFiltres(f: Filtres): string` (rien pour une valeur par défaut)
  - `construireTableau(donnees, filtres): { colonnes: string[], total: number, parType: Record<string, number>, marques: Array<{ cle, marque, total, parType, lignes: Array<{ cle, nom, genre: 'modele'|'marque'|'autres', installe: boolean, total, parType }> }> }`
  - `documentsDeCase(donnees, filtres, { marque: string, ligne?: string, type?: string }): Document[]`
  - `sourceOuverture(doc): { bucket: 'product-documents'|'documents-communs', chemin: string } | null`
  - `optionsDeFiltre(donnees): { marques: string[], types: string[], etats: string[], origines: string[] }`

- [ ] **Step 1 : tests (échouent)**

Jeu d'essai `DONNEES` dans le test : marque « INVICTA » (référentiel) et documents communs marqués « Invicta » ; un document relevé `d1` servant les modèles `m1`, `m2`, `m3` ; un modèle `m4` installé sans document ; un document commun `d2` sans lien (apporté par une autre entreprise) ; un document d'entreprise `d3` de portée `marque` ; un document `d4` à classer sur `m1` ; une seconde marque « DEVILLE » avec un document `d5` prêt.

```js
test('un document qui sert trois modèles compte une fois dans sa marque et dans le total', () => {
  const t = construireTableau(DONNEES, FILTRES_VIDES);
  const invicta = t.marques.find((m) => m.marque === 'INVICTA');
  assert.equal(invicta.parType.notice, 1);
  assert.equal(invicta.lignes.filter((l) => l.parType.notice === 1).length, 3);
  assert.equal(t.total, 5);
});
test('marque : « Invicta » et « INVICTA » font une seule ligne', () => {
  assert.equal(construireTableau(DONNEES, FILTRES_VIDES).marques.filter((m) => m.cle === 'invicta').length, 1);
});
test('un modèle installé sans document a sa ligne, à zéro', () => {
  const l = ligne('INVICTA', 'm4');
  assert.equal(l.installe, true);
  assert.equal(l.total, 0);
});
test('un document sans modèle connu va sous « Autres modèles »', () => {
  const l = construireTableau(DONNEES, FILTRES_VIDES).marques[indexInvicta].lignes.find((x) => x.genre === 'autres');
  assert.equal(l.nom, 'Autres modèles');
  assert.equal(l.total, 1);
});
test('un document de portée « marque » va sous « Toute la marque »', () => { /* genre 'marque', total 1 */ });
test('un lien vers un modèle absent de la liste retombe sous « Autres modèles »', () => { /* modele_id inconnu */ });
test('la colonne « À classer » n\'existe que s\'il y a un document à classer', () => {
  assert.ok(construireTableau(DONNEES, FILTRES_VIDES).colonnes.includes('a_classer'));
  assert.ok(!construireTableau({ ...DONNEES, documents: DONNEES.documents.filter((d) => d.type !== 'a_classer') }, FILTRES_VIDES).colonnes.includes('a_classer'));
});
test('ordre des colonnes', () => {
  assert.deepEqual(construireTableau(DONNEES, FILTRES_VIDES).colonnes.slice(0, 5), ['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'autre']);
});
test('filtre « propre à l\'entreprise » : les documents partagés disparaissent, les totaux suivent', () => {
  const t = construireTableau(DONNEES, { ...FILTRES_VIDES, partage: 'entreprise' });
  assert.equal(t.total, 2); // d3 et d4
});
test('filtres état, origine, type, marque', () => { /* un cas chacun, total attendu chiffré */ });
test('recherche par nom de modèle : seules les lignes qui correspondent restent, sans accent ni casse', () => { /* q = 'altéa' trouve « Altea » */ });
test('avec un filtre de document, un modèle installé sans document n\'est plus listé', () => { /* m4 absent quand etat = 'pret' */ });
test('case → documents, sans doublon, triés par titre', () => {
  const docs = documentsDeCase(DONNEES, FILTRES_VIDES, { marque: 'invicta', ligne: 'm1', type: 'notice' });
  assert.deepEqual(docs.map((d) => d.id), ['d1']);
});
test('ouverture : le fichier de l\'entreprise, sinon la copie commune, sinon rien', () => {
  assert.deepEqual(sourceOuverture({ fichier: 'o/f.pdf', copie: 'c.pdf' }), { bucket: 'product-documents', chemin: 'o/f.pdf' });
  assert.deepEqual(sourceOuverture({ fichier: null, copie: 'c.pdf' }), { bucket: 'documents-communs', chemin: 'c.pdf' });
  assert.equal(sourceOuverture({ fichier: null, copie: null }), null);
});
test('filtres ↔ URL : aller et retour, rien pour les valeurs par défaut', () => {
  assert.equal(urlDepuisFiltres(FILTRES_VIDES), '');
  const f = { ...FILTRES_VIDES, marque: 'invicta', partage: 'partage', q: 'lodi' };
  assert.deepEqual(filtresDepuisUrl(new URLSearchParams(urlDepuisFiltres(f))), f);
  assert.equal(filtresDepuisUrl(new URLSearchParams('partage=nimporte')).partage, 'tous');
});
test('données absentes ou abîmées : un tableau vide, jamais une erreur', () => {
  assert.equal(construireTableau(undefined, FILTRES_VIDES).total, 0);
  assert.equal(construireTableau({ documents: null, liens: [{}], modeles: [null] }, FILTRES_VIDES).marques.length, 0);
});
```

Run: `node --test scripts/documents/bibliotheque.test.mjs` — Expected: FAIL (module absent).

- [ ] **Step 2 : module**

Clé de marque = texte sans accent, en minuscules, blancs réduits ; marque affichée = en MAJUSCULES. Marque d'un document : celle du document ; une marque vide va sous « Sans marque ». Marques triées par nom, lignes dans l'ordre « Toute la marque », modèles par nom, « Autres modèles ». Les totaux comptent des identifiants de documents distincts (ensembles), jamais des liens. Libellés : `Notice`, `Fiche technique`, `Procédure`, `Vue éclatée`, `Autre`, `À classer` ; `Prêt`, `En attente`, `En cours`, `En échec`, `Non indexé` ; `Fabricant`, `Déposé`, `Trouvé sur le web`.

- [ ] **Step 3 : vérification, commit**

Run: `node --test scripts/documents/bibliotheque.test.mjs && npm run audit:quality` — Expected: PASS.

```bash
git commit --only src/lib/documents/bibliotheque.js scripts/documents/bibliotheque.test.mjs package.json -m "feat(bibliotheque): tableau croisé des documents par marque, modèle et type"
```

### Task 10 : la page « Bibliothèque »

**Files:**
- Create: `src/shared/services/bibliotheque.service.js`, `src/shared/hooks/useBibliotheque.js`, `src/apps/artisan/pages/Bibliotheque.jsx`, `src/apps/artisan/components/bibliotheque/TableauCroise.jsx`, `FiltresBibliotheque.jsx`, `PanneauDocuments.jsx`
- Modify: `src/shared/hooks/cacheKeys.js`, `src/apps/artisan/routes.jsx`, `src/layouts/AppLayout.jsx`
- Test: `scripts/modules.test.mjs`, `scripts/menu-groupes.test.mjs` (existants, doivent rester verts)

**Interfaces:**
- Consumes: `bibliotheque_lire` (tâche 7), module de la tâche 9, droit `documents.view` (tâche 1).
- Produces: `bibliothequeKeys = { all: (orgId) => ['bibliotheque', orgId] }` ; `bibliothequeService.lire(orgId)` → `{ data, error }` ; `bibliothequeService.urlDocument(doc)` → `{ data: string|null, error }` ; `useBibliotheque()` → `{ donnees, isLoading, error, refetch }`.

- [ ] **Step 1 : service, clé, hook**

`lire` : `supabase.rpc('bibliotheque_lire', { p_org_id: orgId })` sous `withErrorHandling`. `urlDocument` : `sourceOuverture(doc)` nul ⇒ `{ data: null, error: null }` ; sinon `storageService.getSignedUrl(bucket, chemin, 3600)`. Hook : `enabled: !!orgId`, `staleTime` d'une minute ; `donnees` reste `undefined` tant que la lecture n'a pas réussi.

- [ ] **Step 2 : route et menu**

`routes.jsx` : `path: 'bibliotheque'`, page en chargement différé, `<RouteGuard resource="documents">`. La route n'est pas listée dans `ROUTES_PAR_MODULE` : elle appartient au CRM, `modules.js` ne change pas. `AppLayout.jsx` : `{ name: 'Bibliothèque', alias: 'Documents', href: '/bibliotheque', icon: Library, resource: 'documents', groupe: 'outils' }`.

- [ ] **Step 3 : page**

`Bibliotheque.jsx` assemble : `PageHeader` (titre « Bibliothèque », ligne de chiffre « N documents, dont P partagés » quand la lecture a réussi), filtres lus et écrits dans l'URL (`filtresDepuisUrl` / `urlDepuisFiltres`, `replace`), tableau, panneau. États, dans cet ordre : chargement ⇒ blocs gris (`ui/squelette.jsx`) ; `error` ⇒ bandeau « La bibliothèque n'a pas pu être lue » avec « Réessayer » (`refetch`), sans tableau ; lecture réussie et `total === 0` sans filtre ⇒ `EmptyState` « Aucun document pour l'instant » ; `total === 0` avec filtre ⇒ « Aucun document ne correspond » et « Effacer les filtres ».

`TableauCroise` : une ligne par marque, dépliable (`aria-expanded`), ses lignes en retrait ; une colonne par entrée de `colonnes` plus « Total » ; une case à zéro affiche « — » et n'est pas cliquable ; une case non nulle est un bouton (`onCase({ marque, ligne, type })`) ; ligne de total en pied ; un modèle `installe` porte la pastille « Installé » (`Tag`). Le tableau défile horizontalement sous `sm`.

`FiltresBibliotheque` : recherche (`SearchBar`, « Rechercher un modèle »), `Combobox` Marque, Type, État, Origine (options de `optionsDeFiltre`, une option vide « Tous »), `SegmentedControl` Tous · Partagés · De l'entreprise.

`PanneauDocuments` (`SidePanel`, `retourFocus` sur la case) : titre = marque, ligne et type de la case ; pour chaque document de `documentsDeCase` : titre, `StatusPill` de l'état (ton par `toneFor` si le domaine existe, sinon `st-neutre` pour `non_indexe`, `st-ok` pour `pret`, `st-attente` pour `en_attente` et `en_cours`, `st-alerte` pour `echec`), origine, « Partagé » ou « Propre à l'entreprise », bouton « Ouvrir ». « Ouvrir » appelle `urlDocument` puis `window.open(url, '_blank', 'noopener')` ; sans source ⇒ le bouton est remplacé par « Pas encore disponible » ; erreur ⇒ `toast.error('Le document n\'a pas pu être ouvert')`.

- [ ] **Step 4 : vérification**

Run: `node --test scripts/modules.test.mjs scripts/menu-groupes.test.mjs && npm run audit:quality && npx vite build` — Expected: PASS, build sans erreur, aucun fichier mort signalé pour les six fichiers créés.

- [ ] **Step 5 : commit**

```bash
git commit --only src/shared/services/bibliotheque.service.js src/shared/hooks/useBibliotheque.js src/shared/hooks/cacheKeys.js src/apps/artisan/pages/Bibliotheque.jsx src/apps/artisan/components/bibliotheque/TableauCroise.jsx src/apps/artisan/components/bibliotheque/FiltresBibliotheque.jsx src/apps/artisan/components/bibliotheque/PanneauDocuments.jsx src/apps/artisan/routes.jsx src/layouts/AppLayout.jsx -m "feat(bibliotheque): page Bibliothèque, documents partagés et de l'entreprise en tableau croisé"
```

### Task 11 : règles du projet et recette

**Files:**
- Modify: `CLAUDE.md` (section « Outil Documents (RAG) » : un paragraphe par pièce), `docs/recette-2026-11-outil-documents.md` (tests C411 et suivants, écrits mais non déroulés)

- [ ] **Step 1 : `CLAUDE.md`**

Trois paragraphes, règles qui mordent seulement : (1) `documents.deposer_large`, tenu par les règles d'insertion et de modification ; (2) le type d'un dépôt vient de la base, jamais de l'écran ; `a_classer` hors file ; écrivains = les trois RPC ; `partage_bloque` ; toute modif de `classement.js` ⇒ sync + redéployer `documents-ingestion` ; (3) `bibliotheque_lire` seule lecture, documents distincts, administration par `baikal-admin` seulement, `retirer_partage` vérifie son effet.

- [ ] **Step 2 : recette**

Tests au format du fichier (Où · Saisir · Attendu · Vérification), un par comportement visible : dépôt par un technicien sans « Pour qui ? » ; dépôt d'un PDF, « Classement en cours » puis type posé en moins de deux minutes ; dépôt d'une image, « Autre » d'emblée ; « Changer le type » par l'administrateur ; page Bibliothèque (total des documents partagés égal au compte en base, un modèle installé sans notice visible) ; ouverture d'un document prêt.

- [ ] **Step 3 : commit**

```bash
git commit --only CLAUDE.md docs/recette-2026-11-outil-documents.md -m "docs(documents): règles du dépôt selon le profil, du classement et de la bibliothèque ; recette à dérouler"
```

---

## Mise en service (hors exécution du plan : un geste à la fois, sur le oui d'Eric)

Chaque pièce se met en service à part, dans cet ordre.

**Pièce 1.** Essai annulé de `20261203_1` en production (`scripts/documents/essai-en-prod.mjs`, avec une assertion sans fixture), application, `node scripts/permissions-coherence.mjs --env .env.local`, push du site, recette.

**Pièce 2.** Essai annulé puis application de `20261203_2` ; `npm run sync:tournee-engine` ; déploiement de `documents-ingestion` **dans la foulée** (sans elle, un dépôt resterait « à classer » jusqu'à trois passages ratés) ; vérifier un passage dans `majordhome.rag_ingestion_runs` ; push du site ; recette. Contrôle une semaine après : `SELECT classement->>'raison_code', count(*) FROM majordhome.equipment_documents WHERE source IS NULL GROUP BY 1`.

**Pièce 3.** Essai annulé puis application de `20261203_3` ; déploiement de `baikal-admin` ; push du site ; recette. L'écran de Baikal se construit dans le dépôt de Baikal ; d'ici là les gestes se lancent par l'adresse de l'edge.

Après la première application en production : ajouter les nouvelles fonctions à `FUNCTIONS` de `scripts/migration-rehearsal/snapshot.mjs` avant toute nouvelle photo.

## Choix faits en écrivant le plan, à relire par Eric

- **Le type d'un dépôt est imposé par la base**, pas seulement par la fenêtre : un écran ancien resté en cache ne peut plus partager un document sans classement.
- **Sans le droit de dépôt large, on ne modifie plus du tout un document de modèle ou de marque** (type compris). L'écran ne modifiait déjà rien d'autre.
- **Un document de portée « marque »** va, dans le tableau, sous une ligne « Toute la marque » de sa marque.
- **Un document à classer** a sa colonne « À classer », affichée seulement quand il y en a.
- **« Préparer maintenant »** est refusé pour un document en échec (il faut « Relancer »).
- **La page Bibliothèque est dans la base commune**, sans module à ouvrir.
- **La liste se relit toutes les 20 secondes** tant qu'un document de l'appareil est à classer.
