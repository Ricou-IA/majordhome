# Lecture unique des devis (Majord'home + Pennylane) — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une vue des devis et une vue des lignes de devis communes aux deux origines, avec les lignes des devis Pennylane recopiées en lecture seule par le balayage existant.

**Architecture:** table miroir `majordhome.pennylane_quote_lines` écrite par une seule RPC `service_role` ; deux vues `security_invoker` (`majordhome_quotes_all`, `majordhome_quote_lines_all`) qui réunissent `quotes` / `quote_lines` et le miroir, sans doublon ; une étape « lignes » ajoutée à la fin de `pennylane-quotes-sweep`, gouvernée par un secret (`off` / `mesure` / `ecrire`), dont la lecture des réponses Pennylane vit dans un module pur copié pour Deno.

**Tech Stack:** PostgreSQL (Supabase), edge function Deno, module JS pur testé par `node --test`, harnais `scripts/migration-rehearsal/`.

**Spec:** `docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md` (approuvée le 2026-12-04, six décisions du § 11).

## Global Constraints

- Production = projet `ejqqqwudmizqisdkxohw`. Migration en production, déploiement d'edge, pose d'un secret, push : **seulement sur le oui d'Eric, un geste à la fois**. Ce plan s'arrête au commit local ; les gestes de production sont la tâche 6, listés, pas exécutés.
- Toute fonction SECURITY DEFINER : `SET search_path = majordhome, public`, `REVOKE ALL … FROM PUBLIC, anon, authenticated` (le corps porte `org_id`), `GRANT EXECUTE … TO service_role`. Mesure par `has_function_privilege`, jamais en relisant le texte.
- Toute vue `public.majordhome_*` : `WITH (security_invoker = true)`, `REVOKE ALL … FROM PUBLIC, anon`, `GRANT SELECT … TO authenticated, service_role`.
- Table neuve : RLS activée dès la création, `GRANT SELECT … TO service_role`, droits d'écriture de `authenticated` (ACL par défaut du schéma) retirés.
- Une garde autorise positivement (`IS NOT TRUE THEN` refuser), jamais `IF NOT …`.
- Aucune liste de statuts Pennylane recopiée : tout passe par `majordhome.quote_status_bucket(text)`.
- Le module pur s'édite dans `src/lib/`, jamais sa copie `_shared/` (régénérée par `npm run sync:tournee-engine`).
- Ne pas committer les fichiers modifiés par d'autres sessions (au 2026-12-04 : `supabase/functions/_shared/{assistant/notesBase,mailCorps,mailRedaction,smsCampaigns}.js`, `_shared/webshop/emailTemplates.js`) : `git add` fichier par fichier.
- Lectures de production : connecteur à identifiant avec `project_id = ejqqqwudmizqisdkxohw`, lecture seule, jamais une table entière d'un coup.

## Review Focus

1. **Devis lié deux fois** (lien présent dans `quotes.pennylane_quote_id` OU `pennylane_sync` type `quote`, pas les deux) — la copie Pennylane doit quand même être écartée. Test : tâche 2, assertion (d).
2. **Code TVA inconnu** (`FR_09`, `FR_21`, futur code) — `tva_rate` NULL, jamais 0, et compté dans la mesure. Test : tâche 1.
3. **Devis de plus de 100 lignes** — la pagination de `invoice_lines` doit être suivie jusqu'au bout, sinon un devis partiel est enregistré comme complet. Test : tâche 3 (`lireToutesLesPages`).
4. **Échec Pennylane sur un devis au milieu d'un lot** — les autres devis du lot sont écrits, celui-là reçoit `lines_error`, ses anciennes lignes restent. Test : tâche 2, assertion (f) + tâche 3.
5. **Lecture par un membre sans `devis.view`** (technicien) — aucune ligne Pennylane visible. Test : tâche 2, assertion (b).

---

### Task 1: Module pur de lecture des lignes Pennylane

**Files:**
- Create: `src/lib/pennylaneLignesDevis.js`
- Create: `scripts/pennylane-lignes-devis.test.mjs`
- Modify: `scripts/sync-tournee-engine.mjs` (ajouter `'pennylaneLignesDevis'` à `PARTAGES`)
- Modify: `package.json` (ajouter le test à `audit:quality`)
- Modify: `src/shared/services/pennylane.service.js:71-83` (supprimer `VAT_RATE_REVERSE` / `parseVatRate`, importer `tauxTva` du module)

**Interfaces:**
- Produces (exportées, JSDoc complète — Deno type-check lit les JSDoc) :
  - `tauxTva(code: string|number|null): number|null` — `FR_200`→20, `FR_100`→10, `FR_55`/`FR_055`→5.5, `FR_21`→2.1, `exempt`→0, autre code `FR_<n>` → `n/10` seulement si `n` est entier 0..300, sinon `null` ; nombre → lui-même ; `null` → `null`.
  - `nombre(v: string|number|null|undefined): number|null` — chaîne Pennylane → nombre ; vide / non numérique → `null`.
  - `lignesDuDevis(lignes: object[], sections: object[]): LigneMiroir[]` — rend les lignes au format de la table (§ 5.1 de la spec) dans l'ordre du PDF, `sort_order` 0, 1, 2… : lignes sans `section_rank` d'abord (par `rank`, puis `id`), puis chaque section par `rank` suivie de ses lignes par `rank`, puis `id`. Une section devient `{ line_type: 'section_title', pennylane_line_id: section.id, designation: section.title ?? '', description: section.description ?? null, section_rank: section.rank, … montants null }`. Une ligne devient `line_type: 'product'`. Une ligne dont le `section_rank` n'a pas de section reste à sa place de rang, sans titre (pas d'erreur).
  - `typeLigneMiroir` (JSDoc `@typedef LigneMiroir`) : `pennylane_line_id, line_type, sort_order, section_rank, designation, description, unit, quantity, unit_price_ht, discount_type, discount_value, vat_code, tva_rate, total_ht, total_tva, total_ttc, pennylane_product_id, pl_updated_at`.
  - `ecartTotal(lignes: LigneMiroir[], totalHtDevis: number|null): number|null` — `|somme(total_ht des product) − totalHtDevis|` arrondi au centime ; `null` si le total du devis est inconnu.
  - `besoinDesSections(lignes: object[]): boolean` — vrai si une ligne brute porte un `section_rank` non nul.

- [ ] **Step 1: Écrire les tests** dans `scripts/pennylane-lignes-devis.test.mjs` (`node:test`, `assert/strict`, import relatif `../src/lib/pennylaneLignesDevis.js`) :
  - `tauxTva` : `('FR_200')===20`, `('FR_055')===5.5`, `('FR_55')===5.5`, `('FR_21')===2.1`, `('exempt')===0`, `('FR_999')===null`, `('DE_190')===null`, `('')===null`, `(null)===null`, `(5.5)===5.5`.
  - `nombre` : `('12')===12`, `('12.50')===12.5`, `('')===null`, `('abc')===null`, `(undefined)===null`.
  - `lignesDuDevis` avec 2 sections (`rank` 1 « POÊLE », `rank` 0 « FUMISTERIE ») et 4 lignes (une sans section, deux en section 0 aux `rank` 2 et 1, une en section 1) : ordre attendu = ligne sans section, titre FUMISTERIE, ligne rank 1, ligne rank 2, titre POÊLE, sa ligne ; `sort_order` = 0..5 ; les titres ont `line_type === 'section_title'` et `total_ht === null`.
  - une ligne brute complète (`quantity:'2'`, `raw_currency_unit_price:'100.00'`, `discount:{type:'relative',value:'10'}`, `vat_rate:'FR_55'`, `currency_amount_before_tax:'180.00'`, `currency_tax:'9.90'`, `currency_amount:'189.90'`, `product:{id:42}`, `unit:null`) → `quantity 2`, `unit_price_ht 100`, `discount_type 'relative'`, `discount_value 10`, `vat_code 'FR_55'`, `tva_rate 5.5`, `total_ht 180`, `total_tva 9.9`, `total_ttc 189.9`, `pennylane_product_id 42`, `unit null`.
  - code TVA inconnu `'FR_999'` → `vat_code 'FR_999'`, `tva_rate null`.
  - `ecartTotal` : lignes HT 180 + 20 et devis 200 → `0` ; devis 250 → `50` ; devis `null` → `null`.
  - `besoinDesSections([{section_rank:null}])===false`, `([{section_rank:0}])===true`.

- [ ] **Step 2: Lancer** `node --test scripts/pennylane-lignes-devis.test.mjs` — attendu : échec (module absent).

- [ ] **Step 3: Écrire `src/lib/pennylaneLignesDevis.js`** (aucun import, en-tête « module PUR, copié pour Deno — toute modif : sync + redéployer pennylane-quotes-sweep »).

- [ ] **Step 4: Relancer** le test — attendu : tout passe.

- [ ] **Step 5: Brancher** : `'pennylaneLignesDevis'` dans `PARTAGES` ; `npm run sync:tournee-engine` crée `supabase/functions/_shared/pennylaneLignesDevis.js` ; ajouter `scripts/pennylane-lignes-devis.test.mjs` à la liste `node --test` d'`audit:quality` ; dans `pennylane.service.js`, `import { tauxTva } from '@lib/pennylaneLignesDevis'` et `formatQuoteLine` utilise `tauxTva(l.vat_rate)` (même comportement pour `FR_200/100/55/055/exempt`).

- [ ] **Step 6: Vérifier** `node --test scripts/pennylane-lignes-devis.test.mjs`, le test de synchro des copies (`node --test scripts/tournee/sync-engine.test.mjs`), `npm run lint:errors`, `npx vite build` — tout passe.

- [ ] **Step 7: Commit** `feat(devis): lecture des lignes de devis Pennylane, module pur` (les fichiers de la tâche seulement).

---

### Task 2: Migration — miroir des lignes, vues communes, droits

**Files:**
- Create: `supabase/migrations/20261206_1_devis_lecture_unique.sql`
- Create: `scripts/migration-rehearsal/assert-devis-lecture-unique.sql`
- Modify: `scripts/migration-rehearsal/snapshot.mjs` (FUNCTIONS / VIEWS : les nouveaux objets, pour les photos prises après la mise en production)

**Interfaces:**
- Consumes: `majordhome.quote_status_bucket(text)`, `majordhome.role_can(uuid,text,text)`, tables `quotes`, `quote_lines`, `pennylane_quotes`, `pennylane_sync`, `lead_pennylane_quotes`, `leads`.
- Produces:
  - table `majordhome.pennylane_quote_lines` (colonnes de la spec § 5.1), PK `(org_id, pennylane_quote_id, line_type, pennylane_line_id)`, FK `(org_id, pennylane_quote_id)` → `pennylane_quotes` ON DELETE CASCADE, index `(org_id, pennylane_quote_id, sort_order)` ;
  - colonnes ajoutées à `majordhome.pennylane_quotes` : `lines_synced_at timestamptz`, `lines_pl_updated_at timestamptz`, `lines_error text`, `lines_tried_at timestamptz` — la vue `majordhome_pennylane_quotes` n'est PAS recréée (miroir simple, colonnes inutiles à l'écran) ;
  - `public.pennylane_quote_lines_replace(p_org_id uuid, p_rows jsonb) RETURNS integer` (nombre de devis écrits) — `p_rows = [{ pennylane_quote_id, pl_updated_at, lignes: LigneMiroir[] }]` ; par devis : refus `devis_inconnu` (RAISE) si absent de `pennylane_quotes` pour cette org ; DELETE puis INSERT ; `lines_synced_at = now()`, `lines_pl_updated_at = pl_updated_at reçu`, `lines_error = NULL`, `lines_tried_at = now()` ;
  - `public.pennylane_quote_lines_mark_error(p_org_id uuid, p_pennylane_quote_id bigint, p_code text) RETURNS void` — `lines_error = left(p_code, 80)`, `lines_tried_at = now()`, lignes intactes ;
  - `public.pennylane_quotes_lines_due(p_org_id uuid, p_limit integer) RETURNS TABLE (pennylane_quote_id bigint, pl_updated_at timestamptz, amount_ht numeric)` — devis sans devis natif lié (voir `majordhome.devis_natif_lie` ci-dessous), `missing_since IS NULL`, et (`lines_synced_at IS NULL` OU `lines_pl_updated_at IS DISTINCT FROM pl_updated_at` OU filet : `status IN ('pending','expired') AND lines_synced_at < now() - interval '7 days'`), sauf `lines_error IS NOT NULL AND lines_tried_at > now() - interval '1 hour'` ; ordre : jamais relevés et modifiés d'abord par `pl_updated_at DESC`, filet ensuite ; `LIMIT p_limit` (borné à 100) ;
  - `majordhome.devis_natif_lie(p_org_id uuid, p_pennylane_quote_id bigint) RETURNS boolean` (SQL STABLE, SECURITY INVOKER) — vrai si un `quotes` de l'org porte `pennylane_quote_id = p_pennylane_quote_id::text` OU une ligne `pennylane_sync` `entity_type='quote'`, même org, `pennylane_id = p_pennylane_quote_id` ;
  - `majordhome.devis_statut_commun(p_statut_natif text, p_statut_pennylane text) RETURNS text` (SQL IMMUTABLE) — si `p_statut_pennylane` non NULL : `quote_status_bucket` → `pending`=`en_attente`, `validated`=`valide`, `refused`=`refuse`, `other`=`autre` ; sinon natif : `brouillon`→`brouillon`, `envoye`→`en_attente`, `accepte`→`valide`, `refuse`→`refuse`, autre→`autre`. Seule définition du statut natif.
  - vues `public.majordhome_quotes_all` et `public.majordhome_quote_lines_all`, colonnes et règles exactes des § 5.2 et 5.3 de la spec. Précisions du constructeur : `client_id` d'un devis Pennylane = `leads.client_id` du lead (non éjecté, `leads.is_deleted` faux), sinon le `local_id` de `pennylane_sync` type `client` quand il est seul pour ce `customer_id` dans l'org, sinon NULL ; `lead_id` ignore un lead supprimé ; `chapitre` d'une ligne native = `designation` de la dernière `section_title` du même devis de `sort_order` ≤ au sien (une ligne `section_title` a son propre titre) ; `chapitre` d'une ligne Pennylane = `designation` de la ligne `section_title` du même devis et même `section_rank`.
  - RLS de `pennylane_quote_lines` : une seule policy `SELECT` `USING (majordhome.role_can(org_id, 'devis', 'view') IS TRUE)` ; `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON majordhome.pennylane_quote_lines FROM authenticated` ; `GRANT SELECT … TO authenticated, service_role`.

- [ ] **Step 1: Écrire `assert-devis-lecture-unique.sql`** (blocs `DO $$ … RAISE EXCEPTION … $$`). Les assertions fabriquent leurs propres devis (Mayer `3c68193e-…` et Cimaj `62cd2073-…` existent dans la photo) puis vérifient :
  - (a) `has_function_privilege` : `anon` et `authenticated` n'ont pas `EXECUTE` sur les trois RPC `public.pennylane_*` ; `service_role` l'a. `has_table_privilege('anon', 'public.majordhome_quotes_all', 'SELECT')` et `…_lines_all` faux ; `authenticated` et `service_role` vrais. `has_table_privilege('authenticated','majordhome.pennylane_quote_lines','INSERT')` faux. `relrowsecurity` vrai. `reloptions` des deux vues contient `security_invoker=true`.
  - (b) sous `SET LOCAL ROLE authenticated` + `request.jwt.claims` d'un membre org_admin de Mayer : les lignes Pennylane du devis d'essai de Mayer sont visibles ; d'un membre de Cimaj : 0 ligne de Mayer dans les deux vues ; d'un technicien de Mayer (rôle sans `devis.view` dans les défauts) : 0 ligne dans `majordhome_quote_lines_all` d'origine `pennylane`.
  - (c) `pennylane_quote_lines_replace` sur un devis inconnu lève `devis_inconnu` ; rejouée deux fois sur le même devis avec 3 puis 2 lignes, il reste 2 lignes et `lines_synced_at` non NULL.
  - (d) anti-doublon : un devis Pennylane lié par `quotes.pennylane_quote_id` seul, un autre par `pennylane_sync` seul → aucun des deux n'apparaît en origine `pennylane` ; chacun une fois en `majordhome` ; `pennylane_quotes_lines_due` ne les rend pas.
  - (e) statut : devis natif `envoye` lié à un devis Pennylane `accepted` → `statut = 'valide'` ; natif `brouillon` non lié → `brouillon` ; `devis_statut_commun(NULL, 'scheduled') = 'autre'`.
  - (f) `pennylane_quote_lines_mark_error` laisse les lignes en place et pose `lines_error` ; le devis n'est pas rendu par `lines_due` dans l'heure.
  - (g) une organisation sans devis Pennylane (Cimaj) : `majordhome_quotes_all` rend ses devis natifs avec `lignes_connues = true`.
  - (h) `chapitre` : ligne native après un titre « FUMISTERIE » → `chapitre = 'FUMISTERIE'` ; ligne Pennylane de `section_rank` 0 → titre de la section 0.

- [ ] **Step 2: Lancer** `node scripts/migration-rehearsal/run.mjs --assert scripts/migration-rehearsal/assert-devis-lecture-unique.sql` sans la migration — attendu : échec (objets absents). Pas de nouvelle photo de la production (incident du 2026-12-04) : la photo du jour (`scratch/schema-generated.sql`, 14:01) suffit, les assertions fabriquent leurs devis.

- [ ] **Step 3: Écrire la migration** `20261206_1_devis_lecture_unique.sql` (en-tête : pourquoi, spec, règles qui mordent ; bloc de retour arrière en commentaire : DROP des deux vues, des cinq fonctions, de la table, des quatre colonnes).

- [ ] **Step 4: Répéter** `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261206_1_devis_lecture_unique.sql --assert scripts/migration-rehearsal/assert-devis-lecture-unique.sql` — attendu : toutes les assertions passent. Relancer aussi `--assert scripts/migration-rehearsal/assert-baseline.sql` avec la migration — attendu : passe.

- [ ] **Step 5: `snapshot.mjs`** : ajouter les cinq fonctions à `FUNCTIONS`, les deux vues à `VIEWS`, `majordhome.pennylane_quote_lines` à `TABLES` avec `data: false`.

- [ ] **Step 6: Commit** `feat(devis): miroir des lignes Pennylane et vues communes des devis (migration répétée)`.

---

### Task 3: Relevé des lignes dans `pennylane-quotes-sweep`

**Files:**
- Create: `supabase/functions/pennylane-quotes-sweep/lignes.ts`
- Modify: `supabase/functions/pennylane-quotes-sweep/index.ts` (appel à la fin de `sweepOrg`, lecture du secret, champ `lignes` dans le résultat)
- Test: `scripts/pennylane-lignes-releve.test.mjs` (règles de pagination et de lot, extraites dans le module pur de la tâche 1 si elles ne dépendent pas du réseau)

**Interfaces:**
- Consumes: `lignesDuDevis`, `besoinDesSections`, `ecartTotal`, `tauxTva` (`../_shared/pennylaneLignesDevis.js`) ; RPC `pennylane_quotes_lines_due`, `pennylane_quote_lines_replace`, `pennylane_quote_lines_mark_error` ; `callPennylane(path, token)` existant d'`index.ts` (à exporter ou passer en paramètre).
- Produces: `releverLignes(supabase, orgId, apiToken, mode: 'mesure'|'ecrire', callPennylane): Promise<ResultatLignes>` où `ResultatLignes = { mode, devis_lus, devis_ecrits, echecs: {id, code}[], lignes, sections, codes_tva_inconnus: string[], unites: string[], remises: {relative, absolute}, ecarts_total: {id, ecart}[], devis_sans_ligne, plus_de_100_lignes, duree_ms, budget_atteint }`.
- Ajout au module pur (tâche 1, même fichier, même test) : `pagesSuivantes(reponse): string|null` (curseur suivant si `has_more` et `next_cursor`, sinon `null`) et `MODE_LIGNES(valeur: string|undefined): 'off'|'mesure'|'ecrire'` (toute autre valeur que `mesure` / `ecrire` = `off`).

- [ ] **Step 1: Tests** (`scripts/pennylane-lignes-devis.test.mjs`, à la suite) : `pagesSuivantes({has_more:true,next_cursor:'x'})==='x'`, `({has_more:false,next_cursor:'x'})===null`, `({has_more:true,next_cursor:null})===null` ; `MODE_LIGNES(undefined)==='off'`, `('mesure')==='mesure'`, `('ecrire')==='ecrire'`, `('ECRIRE')==='off'`.

- [ ] **Step 2:** lancer — échec ; écrire les deux fonctions ; relancer — passe ; `npm run sync:tournee-engine`.

- [ ] **Step 3: Écrire `lignes.ts`** — constantes `DEVIS_PAR_PASSAGE = 30`, `BUDGET_MS = 45_000`, `EN_PARALLELE = 2`, `LOT_ECRITURE = 10`. Pour chaque devis rendu par `lines_due(orgId, 30)` : `GET /quotes/{id}/invoice_lines?limit=100&sort=rank` en suivant `pagesSuivantes` jusqu'au bout (garde : 20 pages) ; `invoice_line_sections?limit=100` seulement si `besoinDesSections` ; aucun nouveau devis entamé après `BUDGET_MS` (`budget_atteint = true`). Une réponse non 200 ou une pagination interrompue ⇒ échec du devis (code `http_<statut>` ou `pagination`), jamais un devis partiel écrit. En mode `ecrire` : lots de 10 vers `pennylane_quote_lines_replace` ; un lot refusé ⇒ chaque devis du lot rejoué seul, et un devis refusé seul ⇒ `mark_error` ; un devis en échec Pennylane ⇒ `mark_error`. En mode `mesure` : rien n'est écrit, ni lignes ni `mark_error`. Chaque erreur passe par `sanitizeError`.

- [ ] **Step 4: Brancher dans `index.ts`** : `const modeLignes = MODE_LIGNES(Deno.env.get("MDH_PL_QUOTE_LINES"))` ; à la fin de `sweepOrg`, après `mark_missing`, si `modeLignes !== 'off'` : `try { lignes = await releverLignes(…) } catch (e) { lignes = { erreur: sanitizeError(e, "lines failed") } }` ; le résultat de l'org porte `lignes`. Rien d'autre ne change dans le balayage. Commenter le secret (préfixe `MDH_`, instance partagée).

- [ ] **Step 5: Vérifier** `deno check --node-modules-dir=none supabase/functions/pennylane-quotes-sweep/index.ts` (supprimer le `deno.lock` créé à la racine), `npm run audit:quality` — passent. Contrôle de dérive avant tout futur déploiement : `npx --yes supabase functions download pennylane-quotes-sweep --use-api --remote=ejqqqwudmizqisdkxohw` depuis un dossier du scratchpad avec un `supabase/config.toml` minimal, `diff` avec la version de `main` d'avant la tâche — attendu : identiques (sinon s'arrêter et le dire).

- [ ] **Step 6: Commit** `feat(devis): relevé des lignes des devis Pennylane dans le balayage (off par défaut)`.

---

### Task 4: Assistant — note et lien

**Files:**
- Modify: `src/lib/assistant/notesBase.js`
- Modify: `scripts/assistant/*.test.mjs` seulement si un test fige le nombre de notes

**Interfaces:**
- Consumes: noms des vues et colonnes de la tâche 2.

- [ ] **Step 1:** Ajouter la note (une phrase, sans identifiant d'entreprise) : « Les devis de toutes origines (faits dans Majord'home ou dans Pennylane) se lisent dans public.majordhome_quotes_all et leurs lignes dans public.majordhome_quote_lines_all (jointure par cle, colonne origine) ; public.majordhome_quotes et public.majordhome_quote_lines ne portent que les devis faits dans Majord'home ; une marque se cherche dans brand, designation, description et l'objet (subject) du devis, avec ILIKE ; lignes_connues faux = contenu pas encore relevé, à dire. » Remplacer dans la note des identifiants « quote_id pour un devis de public.majordhome_quotes » par « quote_id pour un devis d'origine majordhome ».

- [ ] **Step 2:** `npm run audit:assistant` — passe. **Ne pas lancer `sync:tournee-engine` dans cette tâche si `_shared/assistant/notesBase.js` porte encore la modification d'une autre session** : vérifier `git diff supabase/functions/_shared/assistant/notesBase.js` ; si elle n'est pas la copie de `src/lib/assistant/notesBase.js` d'avant cette tâche, s'arrêter et le signaler. La copie Deno et le redéploiement d'`assistant-base` viennent après la migration en production (tâche 6) : avant, le modèle citerait des vues absentes.

- [ ] **Step 3: Commit** `docs(assistant): les devis de toutes origines se lisent dans les vues communes`.

---

### Task 5: Vérification d'ensemble et documentation

**Files:**
- Modify: `CLAUDE.md` (section « Module Pennylane » : une règle « Lecture des devis = `majordhome_quotes_all` / `majordhome_quote_lines_all` », écrivain unique, relevé gouverné par `MDH_PL_QUOTE_LINES`, sync + redéployer `pennylane-quotes-sweep` à toute modif du module pur)
- Modify: `docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md` § 6.4 (le mode par défaut est `off`, `mesure` est posé pour une mesure)

- [ ] **Step 1:** `npm run audit:quality`, `npm run audit:socle-ia`, `npx vite build` — tout passe ; noter les sorties.
- [ ] **Step 2: Commit** `docs(devis): règles de la lecture unique des devis`.

---

### Task 6: Gestes de production (chacun sur le oui d'Eric, dans cet ordre)

Non exécutés par ce plan ; chaque geste est demandé, fait, vérifié, puis on passe au suivant.

0. **Contrôle en lecture seule avant la migration** : liens contradictoires entre `quotes.pennylane_quote_id` et `pennylane_sync` type `quote` (attendu 0, mesuré 0 le 2026-12-04) — s'il y en a, les traiter avant : la vue prendrait le lien de la colonne et masquerait l'autre devis.
1. **Essai annulé** de la migration en production (bloc `DO … RAISE EXCEPTION` par `apply_migration`, ou script d'essai de `scripts/documents/essai-en-prod.mjs`), puis **application** (`POST /v1/projects/ejqqqwudmizqisdkxohw/database/migrations` avec le fichier tel quel). Vérifier : `has_function_privilege`, `relrowsecurity`, `security_invoker`, `select origine, count(*) from public.majordhome_quotes_all group by origine` (≈ 76 natifs + 657 Pennylane) ; `node scripts/permissions-coherence.mjs --env .env.local` (§ 6 : aucune vue `majordhome_*` ouverte à `anon`). La table n'est pas déclarée dans `permissionsRegistry.js` (choix du constructeur : sa seule policy est la lecture `devis.view`, elle n'a aucune écriture à gouverner).
2. **Déployer** `pennylane-quotes-sweep` (`npx --yes supabase functions deploy pennylane-quotes-sweep --use-api --remote=ejqqqwudmizqisdkxohw`) — secret absent ⇒ `off`, rien ne change ; vérifier un passage réussi dans `cron.job_run_details`.
3. **Mesure** : secret `MDH_PL_QUOTE_LINES=mesure` ; lire le champ `lignes` de la réponse dans `net._http_response` au passage suivant ; relire les chiffres avec Eric (codes TVA inconnus, unités, écarts de total, devis de plus de 100 lignes) ; retirer le secret ou passer à 4.
4. **Écriture** : `MDH_PL_QUOTE_LINES=ecrire` ; suivre `select count(*) filter (where lines_synced_at is null), count(*) filter (where lines_error is not null) from majordhome.pennylane_quotes` jusqu'à la fin de la reprise (≈ 2 h).
4 bis. **`snapshot.mjs`** : ajouter les cinq fonctions (`FUNCTIONS`), les deux vues (`VIEWS`) et `majordhome.pennylane_quote_lines` (`TABLES`, `data: false`) — seulement après l'application en production (une fonction absente ferait échouer toute photo). Mesurer `EXPLAIN ANALYZE` d'une requête type de l'assistant (ILIKE sur `designation` / `description`, jointure par `cle`) sous `authenticated` : elle doit tenir sous les 5 s d'`assistant_base_lire`.
5. **Assistant** (⚠ la copie `_shared/assistant/notesBase.js` est déjà commitée avec la note : ne pas redéployer `assistant-base` pour une autre raison avant la migration en production) : `node scripts/assistant/carte-base.mjs --env .env.local`, relire le diff de `carteBase.js` (aucune valeur listée pour les lignes), `npm run sync:tournee-engine`, redéployer `assistant-base` ; rejouer la question « clients qui ont reçu un devis avec des clims Hitachi » en lecture seule.
6. **Essai d'Eric** (décision 2 du § 11) : modifier une ligne d'un devis d'essai dans Pennylane, puis lire `pl_updated_at` du miroir au passage suivant ; si la date bouge, le filet de 7 jours peut être retiré.
7. **Push** de la branche (`main`) sur le oui d'Eric.
