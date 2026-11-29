# Outil Documents (RAG, première pièce) — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** tout document de produit d'un appareil est, dès son arrivée et sans geste, lu, découpé en passages,
vectorisé et indexé dans la couche commune ; une recherche hybride reprise d'Arpet le retrouve, mesurée par un banc.

**Architecture :** une file (`rag_documents`) alimentée par un déclencheur sur `equipment_documents` ; une edge de tâche
de fond (`documents-ingestion`, pg_cron chaque minute) qui réutilise la préparation de texte existante
(`document_textes`), découpe par une règle fixe, calcule les vecteurs du modèle actif et écrit par générations ; une
edge de recherche (`documents-rechercher`) et une fonction SQL portées de `match_documents_v15` d'Arpet ; les vecteurs
rangés à part, par modèle.

**Tech Stack :** PostgreSQL (pgvector 0.8.2 et unaccent dans `public`, pg_cron, pg_net, vault), Supabase Edge Functions
(Deno), modules JS purs testés par `node --test` et copiés pour Deno, React (fenêtre « Trouver la pièce ou la panne »).

**Spec :** `docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md` (lire en entier avant toute tâche).
**Code d'Arpet à reprendre :** dépôt `C:\Dev\Frontend-Baikal` (chemins exacts dans chaque tâche).

## Global Constraints

- Quatre couches : `commune` | `entreprise` | `dossier` | `personnel`. Seule `commune` est traitée dans ce projet ;
  `dossier` et `entreprise` sont mises en file et ignorées par le traitement ; `personnel` n'a aucune source.
- Classement par `equipment_documents.document_type` : `notice`, `fiche_technique`, `procedure`, `vue_eclatee` →
  `commune` (toute portée, toute origine) ; `autre` → `dossier` si `scope = 'appareil'`, sinon `entreprise`.
- Empreinte d'un document commun : `etag:<etag>` pour un fichier relevé (`…/equipment-models/site/doc-<etag>.pdf`,
  règle d'`empreinteReleve`, en minuscules) — les textes de `document_textes` déjà préparés gardent cette clé ;
  `md5:<eTag de storage.objects.metadata, guillemets retirés, minuscules>` pour tout autre fichier.
- Espace commun : compartiment privé `documents-communs`, chemin `<empreinte où « : » devient « _ »>.pdf` ; lecture
  par tout membre actif authentifié, écriture `service_role` seul.
- Découpage : cible 1 500 à 2 000 caractères, minimum 400 (une page plus courte est jointe à la suivante), jamais à
  cheval sur deux documents ; en-tête de `contenu_indexe` : `[Document : <titre>] [Page <n>]` ou
  `[Pages <a>-<b>]`, puis ` [Section : <titre>]` s'il y en a un, puis un saut de ligne et le contenu.
- Recherche (valeurs d'Arpet `match_documents_v15`) : réserve = `GREATEST(nombre * 4, 8)`, seuil de similarité
  0,35, RRF k = 60, bonus intersection × 1,5, `websearch_to_tsquery('french', …)` sur une requête déjà en « ou »,
  `ts_rank_cd`, poids de la couche commune 0,5 par défaut (borné 0,1 à 1,0), nombre par défaut 8.
- Modèle de vecteurs de départ : `openai/text-embedding-3-small`, 1 536 dimensions (clé serveur `OPENAI_API_KEY`).
- Écriture par lots de 100 lignes (`UPSERT_BATCH_SIZE` d'Arpet, limite de 8 s de PostgREST).
- Échecs : panne passagère = rien de marqué ; définitif = `echec` + `erreur`, repris après 24 h, plus de reprise
  automatique au 3ᵉ échec ; ligne `en_cours` à bail expiré reprise.
- Charte de `CLAUDE.md` : RLS dès la création, `REVOKE … FROM PUBLIC, anon` (et `authenticated` pour les RPC
  `service_role`), gardes en positif (`IS NOT TRUE THEN`), accès dérivé d'`auth.uid()`, jamais d'un paramètre ;
  `escapePostgrestSearchTerm` si une saisie entre dans un filtre PostgREST ; edges `requireOrgMembership` /
  `requireSharedSecret` ; modules purs en imports relatifs, JSDoc, copiés par `npm run sync:tournee-engine`.
- Toute mise en production (migration, edge, cron, secret, traitement du stock, push) se fait sur le oui d'Eric ; les
  tâches 1 à 11 ne déploient rien.
- Les tests Node se lancent en premier plan (jamais un processus surveillé en arrière-plan).

## Review Focus

1. Un même PDF commun apporté par deux entreprises (ou deux lignes de Mayer, 972 lignes pour 299 fichiers) : un seul
   `rag_documents`, deux lignes `rag_sources`, aucun doublon de passages — test en tâche 3 (assertion c).
2. Un membre d'une autre entreprise ne voit aucun passage `entreprise` / `dossier` hors de son org, et `anon` rien —
   test en tâche 3 (assertion e) et tâche 4 (recherche sous un autre membre).
3. Une recherche pendant une ré-indexation ne mélange jamais deux générations de passages ni deux modèles de vecteurs
   — test en tâche 4 (assertion b).
4. Un PDF illisible ou sans page : la ligne finit `echec` avec une raison, ne bloque pas la file — test en tâche 7
   (`etapeSuivante` cas `echec`).
5. Une question faite seulement d'une référence (`1251114300`) ou d'un modèle (`Lodi 10`) trouve le passage par les
   mots — test en tâche 1 (`extraireTermes`) et tâche 10 (banc, question ajoutée).

---

### Task 1 : Modules purs repris d'Arpet (mots-clés, poids de couche, réglages)

**Files :**
- Create : `src/lib/documents/motsCles.js`, `src/lib/documents/poidsCouche.js`, `src/lib/documents/reglages.js`
- Create : `scripts/documents/mots-cles.test.mjs`, `scripts/documents/poids-couche.test.mjs`, `scripts/documents/reglages.test.mjs`
- Modify : `scripts/sync-tournee-engine.mjs` (liste `DOCUMENTS` → `_shared/documents/`), `package.json`
  (`"audit:documents": "node --test \"scripts/documents/*.test.mjs\""`, ajouté à `audit:quality` par
  `&& npm run audit:documents` ; `audit:quality` doit rester sous 8 191 caractères)

**Interfaces :**
- Produces : `extraireTermes(question: string): string[]` ; `requeteMots(termes: string[]): string` ;
  `poidsCoucheCommune({ clientId?: string|null, termesNormatifs: string[], question: string, poidsRegle?: number }): number` ;
  `MODELE_VECTEURS_ACTIF: { cle: 'openai/text-embedding-3-small', fournisseur: 'openai', nom: 'text-embedding-3-small', dimension: 1536 }` ;
  `DECOUPAGE: { cible_min: 1500, cible_max: 2000, minimum: 400, version: 1 }` ;
  `RECHERCHE: { nombre: 8, reserve_facteur: 4, reserve_min: 8, seuil: 0.35, k_rrf: 60, bonus_intersection: 1.5, poids_commune: 0.5 }` ;
  `coucheDuDocument(documentType: string, scope: string): 'commune'|'entreprise'|'dossier'` ;
  `TYPES_MUTUALISES: ['notice','fiche_technique','procedure','vue_eclatee']`

- [ ] **Step 1 : Porter les tests d'Arpet** — recopier `C:\Dev\Frontend-Baikal\supabase\functions\baikal-retrieval\search\keywords.test.ts`
  et `layer-weight.test.ts` en `node:test` (mêmes cas, noms en français), puis ajouter :

```js
test('extraireTermes : références et modèles du métier gardés entiers', () => {
  assert.deepEqual(extraireTermes('vitre réf 1251114300 cassée').slice(0, 1), ['1251114300']);
  assert.ok(extraireTermes('bougie AT610136A').includes('at610136a'));
  assert.ok(extraireTermes('notice du Lodi 10').includes('lodi 10'));
  assert.ok(!extraireTermes('quelle pièce commander pour changer la vitre').includes('commander'));
});
test('requeteMots : chaque terme entre guillemets, joints par OR', () => {
  assert.equal(requeteMots(['1251114300', 'vitre']), '"1251114300" OR "vitre"');
});
test('poidsCoucheCommune : 1 sans client, 1 si normatif, 0,5 par défaut, borné', () => {
  assert.equal(poidsCoucheCommune({ clientId: null, termesNormatifs: [], question: 'vitre' }), 1);
  assert.equal(poidsCoucheCommune({ clientId: 'c', termesNormatifs: ['dtu 24.1'], question: 'x' }), 1);
  assert.equal(poidsCoucheCommune({ clientId: 'c', termesNormatifs: [], question: 'vitre' }), 0.5);
  assert.equal(poidsCoucheCommune({ clientId: 'c', termesNormatifs: [], question: 'vitre', poidsRegle: 0 }), 0.1);
});
test('coucheDuDocument', () => {
  assert.equal(coucheDuDocument('notice', 'appareil'), 'commune');
  assert.equal(coucheDuDocument('autre', 'appareil'), 'dossier');
  assert.equal(coucheDuDocument('autre', 'modele'), 'entreprise');
});
```

- [ ] **Step 2 :** `node --test scripts/documents/` → FAIL (modules absents).
- [ ] **Step 3 : Implémenter** en portant `keywords.ts` (`STOPWORDS` gardés, `MAX_TERMS = 8`, codes d'abord) avec en plus
  deux motifs de codes du métier placés AVANT le motif numérique générique : référence de pièce
  `/\b[a-z]{0,3}\d{6,}[a-z]?\b/gi` et modèle « mot + nombre » `/\b[a-zà-ÿ]{3,}\s\d{1,3}\b/gi` (seulement si le mot n'est
  pas un mot-outil), et les mots-outils SAV de `MOTS_VIDES` de `src/lib/ia/fenetrePieces.js`. `poidsCouche.js` porte
  `layer-weight.ts` (`clientId` remplace `projectId`). En tête de chaque fichier : provenance (fichier et sprint d'Arpet).
- [ ] **Step 4 :** `node --test scripts/documents/` → PASS ; `npm run sync:tournee-engine` puis `git status` ne montre
  que les nouvelles copies `_shared/documents/` (restaurer par `git checkout --` toute autre copie qui ne change que
  ses fins de ligne).
- [ ] **Step 5 : Commit** `feat(rag): mots-clés, poids de couche et réglages repris d'Arpet`.

### Task 2 : Découpage en passages

**Files :** Create `src/lib/documents/decoupage.js`, `scripts/documents/decoupage.test.mjs` ; Modify
`scripts/sync-tournee-engine.mjs` (ajout à `DOCUMENTS`).

**Interfaces :**
- Consumes : `DECOUPAGE` (tâche 1).
- Produces : `decouperDocument({ titre: string, pages: Array<{ page: number, texte: string }> }): Array<{ ordre: number, pageDebut: number, pageFin: number, titreSection: string|null, contenu: string, contenuIndexe: string }>`

- [ ] **Step 1 : Tests**

```js
test('une page courte est jointe à la suivante, pages exactes', () => {
  const p = decouperDocument({ titre: 'Notice X', pages: [{ page: 1, texte: 'a'.repeat(100) }, { page: 2, texte: 'b'.repeat(900) }] });
  assert.equal(p.length, 1); assert.equal(p[0].pageDebut, 1); assert.equal(p[0].pageFin, 2);
});
test('une longue page est coupée aux paragraphes, sans dépasser 2 000 caractères sauf paragraphe insécable', () => { … });
test('un titre (ligne courte en majuscules ou numérotée « 3.2 Entretien ») ouvre une section', () => { … });
test('un tableau (lignes avec « | ») n'est jamais coupé s'il tient en 2 000 caractères', () => { … });
test('en-tête : « [Document : Notice X] [Pages 1-2] [Section : ENTRETIEN] » puis saut de ligne puis contenu', () => { … });
test('pages vides ignorées ; document sans texte → []', () => { … });
test('le contenu concaténé des passages = le texte des pages, sans perte ni réécriture (espaces normalisés)', () => { … });
```

  (Écrire chaque `…` avec des textes construits dans le test ; la dernière assertion est l'invariant à tenir.)
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter (algorithme : par page ; pages < `minimum` accumulées avec la suivante ;
  au-delà de `cible_max`, couper au dernier paragraphe vide avant `cible_max`, sinon au dernier saut de ligne, sinon à
  `cible_max` ; un bloc de lignes contenant « | » est insécable). **Step 4 :** PASS. **Step 5 :** commit
  `feat(rag): découpage fixe en passages`.

### Task 3 : Migration A — file, passages, accès, déclencheurs, compartiment commun (sans vecteurs)

**Files :**
- Create : `supabase/migrations/20261201_1_rag_documents.sql`
- Create : `scripts/migration-rehearsal/assert-rag-documents.sql`

**Interfaces :**
- Produces (SQL, schéma `majordhome` sauf RPC en `public`) :
  - tables `rag_documents` (colonnes du spec § 5.1 + `generation_active int`, `generation_en_cours int`,
    `bail_jusqu_a`, `bail_jeton`), `rag_sources(rag_document_id, source_type, source_id, org_id, created_at)`
    (unique `(source_type, source_id)`), `rag_passages` (colonnes du spec + `generation int`), `rag_ingestion_runs`
    (`id`, `debut`, `fin`, `traites int`, `erreurs int`, `detail jsonb`).
  - déclencheurs `trg_rag_sur_equipment_document` (AFTER INSERT : classe, calcule l'empreinte, crée/réveille
    `rag_documents`, ajoute `rag_sources`) et `trg_rag_retrait_equipment_document` (AFTER DELETE : retire la source ;
    supprime le `rag_documents` d'`entreprise`/`dossier` sans source ; un `commune` reste).
  - RPC `service_role` : `rag_document_prendre(p_couches text[], p_limite int) → setof (id, empreinte, couche, storage_path, titre, document_type, jeton, generation)`
    (priorité puis ancienneté, bail 3 min, ignore `echec` de moins de 24 h et `essais >= 3`) ;
    `rag_passages_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_passages jsonb) → int` (lot ≤ 100) ;
    `rag_document_terminer(p_document_id uuid, p_jeton uuid, p_statut text, p_generation int, p_erreur text, p_cout_usd numeric, p_storage_path text) → void`
    (sur `pret` : bascule `generation_active`, supprime les passages des autres générations, en une transaction) ;
    `rag_document_prioriser(p_org_id uuid, p_equipment_id uuid) → int` ; `rag_document_retirer_commun(p_document_id uuid) → void` ;
    `rag_ingestion_noter(p_debut timestamptz, p_traites int, p_erreurs int, p_detail jsonb) → void`.
  - compartiment `documents-communs` (privé) + policies (lecture : membre actif de toute org ; écriture : aucune policy).
  - mise en file du stock : `INSERT … SELECT` depuis `equipment_documents` existants (statut `en_attente`, priorité 0),
    **sans** cron (la tâche 7 l'ajoute dans une autre migration).

- [ ] **Step 1 : Assertions** (`assert-rag-documents.sql`, bloc `DO`, fixtures supprimées à la fin) :
  (a) un `equipment_documents` `notice` relevé crée un `rag_documents` `commune` d'empreinte `etag:<x>` ;
  (b) un `autre` en portée `appareil` crée un `dossier` avec le `client_id` de l'équipement ;
  (c) deux lignes `equipment_documents` de même fichier → un `rag_documents`, deux `rag_sources` ;
  (d) DELETE d'une source `commune` garde le document ; d'une source `dossier` unique supprime le document ;
  (e) sous `request.jwt.claims` d'un membre d'une autre org + `SET LOCAL ROLE authenticated` : 0 passage `entreprise`/`dossier`
  de Mayer, passages `commune` visibles ; `anon` : `has_table_privilege` faux partout ;
  (f) `rag_document_prendre` : bail posé, second appel ne reprend pas, bail expiré repris ; `echec` récent ignoré ;
  (g) `rag_document_terminer('pret')` ne laisse que la génération active ;
  (h) `has_function_privilege('anon'|'authenticated', …)` faux pour toutes les RPC ; `service_role` vrai.
- [ ] **Step 2 :** `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261201_1_rag_documents.sql --assert scripts/migration-rehearsal/assert-rag-documents.sql`
  → FAIL (fichier vide). Le harnais n'a ni pgvector ni le stockage réel : cette migration ne contient **aucun** type
  `vector` (tâche 4) ; `storage.buckets` / policies de `storage.objects` existent en stub (voir `bootstrap-pre.sql`,
  l'étendre si besoin plutôt que contourner).
- [ ] **Step 3 :** écrire la migration (empreinte `md5:` lue dans `storage.objects.metadata->>'eTag'` du
  `storage_path`, bucket `product-documents` ; si l'objet est introuvable → empreinte `chemin:<storage_path>` et
  `erreur = 'objet_introuvable'`, statut `echec`).
- [ ] **Step 4 :** même commande → `OK`. Ajouter les nouvelles tables/fonctions à `snapshot.mjs` si une assertion en dépend.
- [ ] **Step 5 :** commit `feat(rag): file des documents, passages, couches et accès (migration A)`.

### Task 4 : Migration B — vecteurs par modèle et fonction de recherche (portage de `match_documents_v15`)

**Files :**
- Create : `supabase/migrations/20261201_2_rag_vecteurs_recherche.sql`, `scripts/documents/assert-rag-recherche.sql`,
  `scripts/documents/essai-en-prod.mjs`

**Interfaces :**
- Consumes : tables de la tâche 3 ; `RECHERCHE` (tâche 1).
- Produces :
  - table `majordhome.rag_vecteurs(passage_id, modele, dimension, embedding vector, created_at)`, clé
    (`passage_id`, `modele`), index `CREATE INDEX … USING hnsw ((embedding::vector(1536)) vector_cosine_ops) WHERE modele = 'openai/text-embedding-3-small'`
    (m = 16, ef_construction = 64, valeurs d'Arpet) ; RPC `service_role` `rag_vecteurs_ecrire(p_modele text, p_dimension int, p_lignes jsonb) → int` (lot ≤ 100).
  - `public.rag_rechercher(p_org_id uuid, p_modele text, p_vecteur vector, p_requete_mots text, p_nombre int DEFAULT 8, p_couches text[] DEFAULT ARRAY['commune','entreprise','dossier'], p_client_id uuid DEFAULT NULL, p_equipment_model_id uuid DEFAULT NULL, p_poids_commune double precision DEFAULT 1.0, p_seuil double precision DEFAULT 0.35)
    RETURNS TABLE(passage_id uuid, document_id uuid, couche text, titre text, page_debut int, page_fin int, titre_section text, contenu text, similarite double precision, score double precision, provenance text, storage_path text)`
    — SECURITY DEFINER, `SET search_path = majordhome, public` ; première instruction : `auth.uid()` membre actif de
    `p_org_id` sinon `RAISE` (garde en positif) ; couches permises calculées dedans (`dossier` seulement si
    `role_can(p_org_id,'clients','view')`) ; seulement `generation = generation_active` et `rag_vecteurs.modele = p_modele` ;
    structure et constantes de v15 (étapes 1, 2, 6, 9, sans concepts ni `target_apps`). Filtre modèle : document
    `commune` dont une `rag_sources` de `p_org_id` pointe un `equipment_documents` de ce `equipment_model_id`.
    `REVOKE EXECUTE … FROM PUBLIC, anon` ; `GRANT … TO authenticated`.
  - `scripts/documents/essai-en-prod.mjs --env .env.local --ref ejqqqwudmizqisdkxohw <fichier.sql>…` : envoie
    `BEGIN; <fichiers>; ROLLBACK;` en UNE requête par l'API de management (rien n'est conservé) et affiche les
    `NOTICE` / l'erreur. Raison : le harnais local n'a pas pgvector.

- [ ] **Step 1 : Assertions** (`assert-rag-recherche.sql`, sur fixtures créées dans la transaction, vecteurs de 1 536
  composantes construits par `array_fill`) : (a) un passage proche du vecteur et un passage qui contient le mot
  `1251114300` sortent, le second avec provenance `fulltext`, un passage trouvé des deux côtés en `intersection` ;
  (b) passages d'une génération inactive et vecteurs d'un autre modèle jamais rendus ; (c) sous un membre d'une autre
  org : 0 passage `dossier` de Mayer ; (d) `p_poids_commune = 0.5` fait passer un passage `dossier` avant un
  `commune` de même rang ; (e) `anon` n'exécute pas.
- [ ] **Step 2 :** `node scripts/documents/essai-en-prod.mjs --env .env.local --ref ejqqqwudmizqisdkxohw supabase/migrations/20261201_1_rag_documents.sql supabase/migrations/20261201_2_rag_vecteurs_recherche.sql scripts/documents/assert-rag-recherche.sql`
  → erreur attendue avant écriture de la migration ; **cet essai écrit en production dans une transaction annulée :
  demander le oui d'Eric avant la première exécution**.
- [ ] **Step 3 :** écrire la migration. **Step 4 :** même commande → `NOTICE … OK` puis `ROLLBACK`.
- [ ] **Step 5 :** commit `feat(rag): vecteurs par modèle et recherche hybride portée d'Arpet (migration B)`.

### Task 5 : Préparation de texte partagée entre `ia-notice` et l'ingestion

**Files :** Create `supabase/functions/_shared/ia/preparationDocument.ts` ; Modify `supabase/functions/ia-notice/index.ts`
(l'action `preparer` appelle le module ; comportement identique).

**Interfaces :**
- Produces : `preparerUnLot(admin: SupabaseClient, p: { empreinte: string, portee: 'commun'|'organisation', orgId: string|null, userId: string|null, bucket: string, storagePath: string, objet: Record<string, unknown> }): Promise<{ statut: 'pret'|'en_cours'|'echec'|'occupe'|'indisponible', pagesFaites: number|null, nbPages: number|null, erreur?: string }>`
  — le corps actuel de l'action `preparer` (prise du bail, téléchargement, `choisirMethode`, lot de 4 pages, appel,
  `terminerLot`, libération du bail R301), sans `Request` ni réponse HTTP. Les crédits ne sont réservés que pour
  `portee = 'organisation'` (inchangé).
- [ ] **Step 1 :** `deno check` d'`ia-notice` et `node --test scripts/ia/` verts AVANT (référence).
- [ ] **Step 2 :** extraire ; l'action `preparer` traduit le résultat en sa réponse actuelle (`ok` / `refus`).
- [ ] **Step 3 :** `cd supabase/functions && DENO_NO_PACKAGE_JSON=1 deno check --node-modules-dir=none ia-notice/index.ts` → OK ;
  `node --test scripts/ia/` → PASS ; relire le diff : aucune règle changée (mêmes appels RPC, même ordre).
- [ ] **Step 4 :** commit `refactor(ia): préparation d'un document dans un module partagé`.

### Task 6 : Adaptateurs de vecteurs

**Files :** Create `supabase/functions/_shared/documents/vecteurs.ts`, `src/lib/documents/vecteursLots.js` (pur :
découpage en lots et lecture d'usage), `scripts/documents/vecteurs-lots.test.mjs` ; Modify `src/lib/ia/credits.js`
(tarif `openai/text-embedding-3-small` : 0,02 $ / M jetons ; usage `recherche_documents` : estimation 0) + sync.

**Interfaces :**
- Produces : `vectoriser(textes: string[], modele: typeof MODELE_VECTEURS_ACTIF): Promise<{ vecteurs: number[][], jetons: number }>`
  (lève une erreur typée `{ passagere: boolean }`) ; `lotsDeTextes(textes: string[], maxTextes = 100, maxCaracteres = 200000): string[][]`.
- [ ] **Step 1 : Tests** (`lotsDeTextes` : 250 textes → 3 lots ; un texte > `maxCaracteres` seul dans son lot ; ordre
  conservé ; `lireUsage({ usage: { prompt_tokens: 12 } })` → 12, absent → 0).
- [ ] **Step 2-4 :** FAIL → implémenter (OpenAI `POST https://api.openai.com/v1/embeddings`, `model`, `input`,
  `dimensions` seulement si le modèle l'accepte ; 429 / 5xx / réseau = passagère ; vérifier que chaque vecteur a la
  dimension attendue, sinon erreur définitive) → PASS ; `deno check` du fichier.
- [ ] **Step 5 :** commit `feat(rag): adaptateur de vecteurs (OpenAI) et lots`.

### Task 7 : Edge `documents-ingestion` et son cron

**Files :** Create `src/lib/documents/ingestion.js` (pur), `scripts/documents/ingestion.test.mjs`,
`supabase/functions/documents-ingestion/index.ts`, `supabase/migrations/20261201_3_rag_ingestion_cron.sql` ;
Modify `supabase/config.toml` (`[functions.documents-ingestion] verify_jwt = false`).

**Interfaces :**
- Consumes : tâches 2, 3, 4, 5, 6.
- Produces : `etapeSuivante(d: { couche: string, copieCommune: boolean, texte: 'absent'|'en_cours'|'pret'|'echec', passagesEcrits: boolean, vecteursEcrits: boolean }): 'ignorer'|'copier'|'preparer'|'decouper'|'vectoriser'|'terminer'|'echec'`
  (`ignorer` pour toute couche ≠ `commune`) ; edge `POST` actions `traiter` (cron), `mesurer` (comptage des pages à lire
  par l'image, sans appel payant, résultat dans `rag_documents.qualite_estimee jsonb` — colonne ajoutée par la migration C),
  `vectoriser_question` (pour le banc) — toutes sous `requireSharedSecret(req, MDH_CRON_SECRET)` ou `MDH_IMPORT_SECRET`
  pour `mesurer` / `vectoriser_question`.
- [ ] **Step 1 : Tests** d'`etapeSuivante` : chaîne complète `copier → preparer → decouper → vectoriser → terminer` ;
  `dossier` → `ignorer` ; texte `echec` → `echec` ; texte `en_cours` → `preparer`.
- [ ] **Step 2-3 :** FAIL → implémenter le module, puis l'edge : boucle jusqu'à 110 s de budget ; copie dans
  `documents-communs` (téléchargement `product-documents` service_role, `upload` sans écraser) ; `preparerUnLot` jusqu'à
  `pret` ; `decouperDocument` sur `document_textes.pages` ; écriture des passages puis des vecteurs par lots de 100
  (nouvelle `generation`) ; `rag_document_terminer` ; journal `rag_ingestion_noter`. Migration C : colonne
  `qualite_estimee`, cron `documents-ingestion` chaque minute, `net.http_post` avec `mdh_cron_secret` du vault,
  `timeout_milliseconds := 120000`, **seulement** `WHERE EXISTS` une ligne `commune` `en_attente` de priorité > 0 ou
  `en_cours` à bail expiré (le stock, priorité 0, ne part qu'après le oui d'Eric : il passera à 1 par une requête
  versionnée en mise en service).
- [ ] **Step 4 :** `node --test scripts/documents/` → PASS ; `deno check documents-ingestion/index.ts` → OK.
- [ ] **Step 5 :** commit `feat(rag): ingestion en tâche de fond (edge + cron)`.

### Task 8 : Edge `documents-rechercher`

**Files :** Create `supabase/functions/documents-rechercher/index.ts`, `src/lib/documents/reponseRecherche.js` (pur :
mise en forme et validation des paramètres), `scripts/documents/reponse-recherche.test.mjs` ; Modify `supabase/config.toml`
(`verify_jwt = true`).

**Interfaces :**
- Consumes : `extraireTermes`, `requeteMots`, `poidsCoucheCommune`, `RECHERCHE`, `MODELE_VECTEURS_ACTIF`, `vectoriser`, `rag_rechercher`.
- Produces : `POST { org_id, question, couches?, client_id?, equipment_model_id?, nombre? }` →
  `{ data: { passages: Array<{ passageId, documentId, couche, titre, pages: string, section, extrait, score, provenance }>, termes: string[] }, error: null }`
  ou `{ data: null, error: code }` ; `validerParametres(body)` (question 1 à 500 caractères, couches dans les quatre,
  `nombre` 1 à 20) ; usage journalisé `recherche_documents` (0 crédit).
- [ ] **Step 1 : Tests** de `validerParametres` et de la mise en forme (`pages` : « p. 52 » ou « p. 52-53 » ; `extrait`
  ≤ 600 caractères sans couper un mot).
- [ ] **Step 2-4 :** FAIL → implémenter (appel de `rag_rechercher` avec le client au jeton de l'utilisateur, comme
  `ia-notice` pour `user_can`) → PASS ; `deno check`.
- [ ] **Step 5 :** commit `feat(rag): edge de recherche hybride`.

### Task 9 : Fenêtre et dépôt — plus de « Préparer la notice »

**Files :** Modify `supabase/functions/ia-notice/index.ts` (actions `etat` / `demander` : l'empreinte d'un document
mutualisé se lit dans `rag_sources` → `rag_documents` ; `etat` appelle `rag_document_prioriser` ; l'action `preparer`
reste pour un document `autre` seulement), `src/lib/ia/fenetrePieces.js` (`actionNotice` : `preparation_en_cours` →
`'attendre'`), `src/apps/artisan/components/assistant/EtageNotice.jsx` (texte « Documents en cours de préparation,
prêts dans quelques minutes », plus de bouton ; `echec` dit), le formulaire de dépôt
`src/apps/artisan/components/equipements/EquipmentDocumentUploadModal.jsx` (mention « Ce document sera partagé avec
toutes les entreprises » pour un type de `TYPES_MUTUALISES`), `scripts/ia/fenetre-pieces.test.mjs`.

- [ ] **Step 1 : Test** : `actionNotice('preparation_en_cours') === 'attendre'`, `actionNotice('pret') === 'demander'`.
- [ ] **Step 2-4 :** FAIL → implémenter → `node --test scripts/ia/` PASS ; `deno check ia-notice/index.ts` ; `npm run lint:errors` ;
  `npx vite build`.
- [ ] **Step 5 :** commit `feat(rag): documents préparés à l'arrivée, mention de partage au dépôt`.

### Task 10 : Banc de recherche et comparaison des modèles

**Files :** Create `scripts/documents/banc-recherche.mjs`, `scripts/documents/data/banc-recherche.json` (les 20
questions de `scripts/ia/data/banc-notice.json` + 2 questions-référence : « 1251114300 », « Lodi 10 vitre »).

**Interfaces :**
- Consumes : action `vectoriser_question` (tâche 7, `MDH_IMPORT_SECRET`), `rag_rechercher` appelée par l'API de
  management sous `set_config('request.jwt.claims', …)` d'un administrateur de Mayer (lecture seule).
- Produces : `node scripts/documents/banc-recherche.mjs [--modele <cle>] [--nombre 8]` → rapport `scripts/ia/out/banc-recherche-<date>.md` :
  page attendue (± 1) dans les N premiers, rang (MRR), provenance, durée ; les attendus `valide_par_eric: false` signalés.
- [ ] **Step 1 :** `--dry-run` liste les questions et les documents attendus sans appel.
- [ ] **Step 2 :** implémenter ; exécution réelle seulement après mise en service (tâche 12).
- [ ] **Step 3 :** commit `feat(rag): banc de recherche (forme d'Arpet)`.

### Task 11 : Documentation

**Files :** Modify `CLAUDE.md` (section « Outil Documents (RAG) » : couches, classement, file, générations, vecteurs
par modèle, reprise d'Arpet, règles de mise en service), `docs/superpowers/plans/2026-11-29-outil-documents-rag-mise-en-service.md`
(liste ordonnée de la tâche 12).

- [ ] Commit `docs(rag): règles de l'outil Documents et liste de mise en service`.

### Task 12 : Mise en service (chaque geste sur le oui d'Eric, rien d'automatique)

1. Harnais vert (tâche 3) ; essai en prod annulé vert (tâche 4).
2. Migrations `20261201_1`, `_2`, `_3` appliquées et inscrites ; `has_function_privilege` / `has_table_privilege`
   constatés ; `permissions-coherence.mjs` § 6.
3. `npm run sync:tournee-engine` ; déployer `ia-notice`, `documents-ingestion`, `documents-rechercher`.
4. Push du front.
5. Les 8 notices du banc passées en priorité 1 → ingérées ; banc avec le modèle de départ.
6. Comparaison des modèles (clé d'un fournisseur européen sur le oui d'Eric) ; choix du modèle actif.
7. Action `mesurer` sur le stock ; montant présenté à Eric ; sur son oui, stock en priorité 1.
8. Recette navigateur (skill `recette-navigateur`) : dépôt d'une notice, fenêtre sans bouton, notice prête.
