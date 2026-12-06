# Référence qui apprend — tranche 1 — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que la référence et la base documentaire restent justes dans le temps sans geste manuel : relance après
chargement, liens modèle → carte posés par les guides du fabricant, même texte ingéré une seule fois, contrôle de
santé lisible.

**Architecture:** tout passe par des fonctions SQL `service_role` d'une seule migration (`20261211_1`), appelées par
deux edges existantes (`baikal-admin`, `documents-ingestion`). Une seule règle nouvelle côté code, pure et testée :
la signature du texte (`src/lib/documents/signature.js`, copiée pour Deno). Rien n'est automatique sans preuve ;
tout ce qu'une règle pose porte sa provenance.

**Tech Stack:** PostgreSQL (Supabase), edges Deno, modules purs JS testés par `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-06-reference-qui-apprend-tranche-1-design.md`

## Global Constraints

- Production = projet Supabase `ejqqqwudmizqisdkxohw`. Migration, déploiement, chargement : **chacun sur le oui
  d'Eric**. Lectures bornées, jamais une table entière.
- Toute fonction SECURITY DEFINER : `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` puis `GRANT … TO service_role`.
  Garde positive (`IF (…) IS NOT TRUE THEN RAISE`).
- Toute nouvelle table `majordhome.*` : RLS activée, aucune policy (écriture par RPC seulement), `GRANT SELECT … TO
  service_role`.
- Ne jamais éditer `supabase/functions/_shared/documents/*` à la main : `npm run sync:tournee-engine`.
- Ne jamais toucher ni committer `supabase/functions/_shared/{mailCorps,mailRedaction,smsCampaigns}.js`,
  `_shared/webshop/emailTemplates.js`, les `.xlsx` de `docs/recette-fichiers/`,
  `docs/superpowers/specs/2026-11-28-fumisterie-plan-dtu-dinak-design.md`.
- Plafond de relance : **100 documents** par chargement ; au-delà, rien n'est relancé, code `relance_trop_large`.
- Seuil de signature : **500 caractères** de texte normalisé ; préfixe `sha256:`.
- Provenance d'un lien : `manuel` (défaut) ou `guide_fabricant`. La règle des guides ne modifie ni ne supprime jamais
  un lien.
- Pas de règle au cas par cas (Eric, 2026-12-06).

## Review Focus

1. **Doublon arrivé par une nouvelle source** (relevé suivant, dépôt de l'éditeur) : la source doit aller au document
   existant, jamais au `doublon` (sinon le doublon garde une source et revient dans la Bibliothèque). Test : Task 1,
   assertion (f).
2. **Deux copies du même texte traitées en même temps** : une seule passe, l'autre devient `doublon`. Test : Task 1,
   assertion (e) — index unique, second `rag_document_signer` rend `doublon`.
3. **Le bail du document** : `rag_document_signer` avec un jeton faux ne fait rien. Après un `doublon`, l'edge ne doit
   plus appeler `terminer` / `rendre`, qui écraseraient l'état. Test : Task 1 (d) et Task 3, étape de relecture du flux.
4. **Lot sans lien ni alarme** (un alias seul, une marque seule) : les marques touchées restent bornées, pas de
   relance « toutes marques » par erreur. Test : Task 1, assertion (c).
5. **Guide déclaré pour un document inconnu ou une carte inconnue** : refus nommé, rien de chargé (tout ou rien).
   Test : Task 1, assertion (b).

---

### Task 1: Migration `20261211_1_reference_qui_apprend.sql` et son essai

**Files:**
- Create: `supabase/migrations/20261211_1_reference_qui_apprend.sql`
- Create: `scripts/documents/essai-20261211-reference-apprend.sql` (assertions, jouées dans une transaction annulée
  par `node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_guides_carte,public.ref_charger_et_relancer <migration> <assertions>`, même usage que `essai-20261209-3-prealables.sql`)

**Interfaces:**
- Produces (toutes `service_role` seul) :
  - colonne `majordhome.ref_modele_electroniques.origine text NOT NULL DEFAULT 'manuel'`
    `CHECK (origine IN ('manuel','guide_fabricant'))` ;
  - table `majordhome.ref_guides_carte (empreinte text, electronique text REFERENCES majordhome.ref_electroniques(cle),
    created_at timestamptz DEFAULT now(), PRIMARY KEY (empreinte, electronique))` ;
  - colonnes `majordhome.rag_documents.signature text NULL`, `doublon_de uuid NULL REFERENCES
    majordhome.rag_documents(id)` ; contrainte de statut élargie à `'doublon'` ; index unique partiel
    `(signature) WHERE couche = 'commune' AND signature IS NOT NULL AND statut <> 'doublon'` ;
  - `public.ref_charger_et_relancer(p_lot jsonb, p_plafond int DEFAULT 100) RETURNS jsonb` :
    dans UNE transaction : `ref_reference_charger(p_lot - 'guides_carte')`, upsert de `p_lot->'guides_carte'`
    (`[{empreinte, electronique}]`), `majordhome.ref_liens_depuis_guides()`, marques touchées, relance plafonnée.
    Rend `{ compteurs, guides, liens_guides, marques: text[], toutes: bool, relances: int, a_relancer: int,
    relance_refusee: 'relance_trop_large' | null }`. Refus (tout annulé) : `document_inconnu` (P0002) si une
    empreinte de guide n'est pas celle d'un `rag_documents` commun ; 23503 si la carte est inconnue ; les refus de
    `ref_reference_charger` passent tels quels.
  - `majordhome.ref_liens_depuis_guides() RETURNS jsonb` (interne, sans GRANT) : `{ crees: int, modeles: text[] }`,
    insère `(modele, electronique, origine='guide_fabricant')` pour chaque `equipment_models.ref_modele` qui porte un
    `equipment_documents` → `rag_sources` (`source_type='equipment_document'`) → `rag_documents.empreinte` déclarée,
    `ON CONFLICT DO NOTHING`.
  - Marques touchées (dans `ref_charger_et_relancer`, sans fonction à part) : `modeles[].marque`, marque du modèle
    d'un lien ou d'un modèle créé par les guides, marques des modèles liés à la carte d'une `electroniques[]` /
    `alarmes[]` / d'un guide, marque de la cible d'un alias de nature modèle / famille / marque ;
    `concepts` ou `metier_heritages` non vides ⇒ `toutes = true`.
  - Relance : compte les documents que `rag_enrichissement_relancer` reprendrait pour ces marques (ou tous si
    `toutes`) ; > plafond ⇒ rien, `relance_refusee` ; sinon appelle `rag_enrichissement_relancer(p_plafond, marque)`
    pour chacune (ou `(p_plafond, NULL)` si `toutes`).
  - `public.rag_document_signer(p_document_id uuid, p_jeton uuid, p_signature text) RETURNS jsonb` :
    garde = bail du document (même contrôle que `rag_passages_ecrire`) ; signature NULL ⇒ `{etat:'sans_signature'}` ;
    signature portée par un autre document commun non doublon ⇒ déplace les `rag_sources` vers lui, passe ce document
    en `statut='doublon'`, `doublon_de`, bail et jeton vidés, rend `{etat:'doublon', document_id: <existant>}` ;
    sinon pose la signature, rend `{etat:'nouveau'}`.
  - `public.rag_document_signature_poser(p_document_id uuid, p_signature text) RETURNS boolean` (rattrapage : pose
    seulement si NULL et document `pret`, ne fusionne jamais ; rend faux si la signature est déjà prise).
  - déclencheur `BEFORE INSERT OR UPDATE OF rag_document_id ON majordhome.rag_sources` : si le document visé est
    `doublon`, `NEW.rag_document_id := doublon_de`.
  - `public.rag_sante() RETURNS jsonb` : `{ sans_source, textes_identiques, doublons_evites, echecs_preparation,
    echecs_identification, echecs_enrichissement, propositions_en_attente, liens_guides_30j,
    marques_alarmes_sans_lien }` (couche commune ; `textes_identiques` = requête de la spec § 4).

- [ ] **Step 1: Écrire les assertions** dans `essai-20261211-reference-apprend.sql`, chacune `RAISE EXCEPTION` si fausse :
  (a) amorçage des quatre guides du 2026-12-06 (empreintes relues en base par titre dans l'essai) ⇒ `liens_guides.crees = 0`
  et les 75 liens Invicta inchangés ;
  (b) guide d'empreinte inconnue ⇒ `document_inconnu`, `ref_guides_carte` inchangée ;
  (c) lot `{alias:[…]}` sur un modèle Invicta ⇒ `marques = {invicta}`, `toutes = false` ; lot `{concepts:[…]}` ⇒ `toutes = true` ;
  plafond 1 sur Invicta ⇒ `relance_refusee = 'relance_trop_large'`, aucun document remis en file ;
  (d) `rag_document_signer` avec un jeton faux ⇒ refus, rien d'écrit ;
  (e) deux documents communs témoins avec la même signature : le premier ⇒ `nouveau`, le second ⇒ `doublon`, ses
  sources passées au premier, `doublon_de` posé ;
  (f) insertion d'une `rag_sources` sur le doublon ⇒ elle pointe le document existant ;
  (g) `rag_sante()` rend toutes ses clés, `doublons_evites >= 1` dans l'essai ;
  (h) `has_function_privilege('anon'|'authenticated', …, 'EXECUTE')` faux pour les quatre fonctions publiques.
- [ ] **Step 2: Vérifier que les assertions échouent sans la migration** : jouer le seul fichier d'assertions,
  `node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_guides_carte,public.ref_charger_et_relancer scripts/documents/essai-20261211-reference-apprend.sql`
  (sur le oui d'Eric). Expected: échec, fonctions inconnues.
- [ ] **Step 3: Écrire la migration** (interfaces ci-dessus). Relire avant : `ref_reference_charger` (20261209_3),
  `rag_enrichissement_relancer` (20261210_1, même critère de document « repris »), `rag_passages_ecrire`
  (20261201_1, contrôle du bail à recopier dans `rag_document_signer`).
- [ ] **Step 4: Jouer l'essai complet** : `node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_guides_carte,public.ref_charger_et_relancer supabase/migrations/20261211_1_reference_qui_apprend.sql scripts/documents/essai-20261211-reference-apprend.sql` (sur le oui d'Eric : la production, en transaction annulée).
  Expected: `ok`, transaction annulée, aucune ligne restée (le script le vérifie).
- [ ] **Step 5: Commit** : `git add supabase/migrations/20261211_1_reference_qui_apprend.sql scripts/documents/essai-20261211-reference-apprend.sql` puis `git commit -m "feat(documents): référence qui apprend — guides, relance plafonnée, signature, santé (migration)"`.

### Task 2: `baikal-admin` — chargement relancé et santé

**Files:**
- Modify: `supabase/functions/baikal-admin/reference.js` (`CLES_LOT` + `guides_carte`, validation de forme dans `lireCharger`)
- Modify: `supabase/functions/baikal-admin/index.ts` (case `reference-charger` → RPC `ref_charger_et_relancer` ; nouvelle action `documents-sante` → RPC `rag_sante` ; `ACTIONS` et commentaire d'en-tête)
- Test: `scripts/documents/baikal-reference.test.mjs`

**Interfaces:**
- Consumes: `ref_charger_et_relancer(p_lot, p_plafond)`, `rag_sante()` (Task 1).
- Produces: réponse `reference-charger` = `{ compteurs, guides, liens_guides, marques, toutes, relances, a_relancer, relance_refusee }` (le champ `compteurs` garde sa forme d'avant pour Baikal) ; réponse `documents-sante` = `{ sante: <jsonb de rag_sante> }`.

- [ ] **Step 1: Tests qui échouent** dans `baikal-reference.test.mjs` :
  `lireCharger accepte guides_carte` (`{lot:{guides_carte:[{empreinte:'etag:x', electronique:'micronova'}]}}` ⇒ `ok`) ;
  `lireCharger refuse un guide sans empreinte ou sans carte` (detail `lot.guides_carte : empreinte et electronique obligatoires`) ;
  `ACTIONS contient documents-sante`.
- [ ] **Step 2:** `node --test scripts/documents/baikal-reference.test.mjs` — Expected: FAIL sur les trois.
- [ ] **Step 3: Implémenter** dans `reference.js` et `index.ts`. `reponseErreurReference` traduit `document_inconnu` en 400 `document_inconnu`.
- [ ] **Step 4:** `npm run audit:documents` — Expected: tout vert.
- [ ] **Step 5: Commit** (`reference.js`, `index.ts`, le test).

### Task 3: Signature du texte et branchement dans `documents-ingestion`

**Files:**
- Create: `src/lib/documents/signature.js`
- Create: `scripts/documents/signature.test.mjs`
- Modify: `scripts/sync-tournee-engine.mjs` (liste `DOCUMENTS` : ajouter `signature.js`)
- Modify: `supabase/functions/documents-ingestion/index.ts` (entre la lecture de `ligne.pages` et `decouperDocument`)

**Interfaces:**
- Produces:
  - `export const SIGNATURE = Object.freeze({ minCaracteres: 500, prefixe: 'sha256:' })`
  - `export function texteNormalise(pages: Array<{page:number, texte:string}>): string` — pages triées par numéro,
    texte en minuscules, caractères de contrôle retirés, toute suite d'espaces (U+00A0, U+202F compris) réduite à
    une espace, `trim`, pages jointes par `\n`.
  - `export async function signatureTexte(pages): Promise<string|null>` — `null` sous `minCaracteres`, sinon
    `prefixe` + SHA-256 hexadécimal de `texteNormalise` (`globalThis.crypto.subtle`, même code sous Node et Deno).
- Consumes: `rag_document_signer` (Task 1).

- [ ] **Step 1: Tests qui échouent** (`signature.test.mjs`) :
  `même texte, casse et espaces différents ⇒ même signature` ;
  `ordre des pages indifférent à l'entrée` ;
  `texte sous 500 caractères ⇒ null` ;
  `une page de plus ⇒ signature différente` ;
  `forme : /^sha256:[0-9a-f]{64}$/`.
- [ ] **Step 2:** `node --test scripts/documents/signature.test.mjs` — Expected: FAIL (module absent).
- [ ] **Step 3: Implémenter `signature.js`**, l'ajouter à `DOCUMENTS`, `npm run sync:tournee-engine`.
- [ ] **Step 4: Brancher dans `documents-ingestion`** : après `const pages = …`, `const signature = await signatureTexte(pages)` puis RPC `rag_document_signer({ p_document_id: doc.id, p_jeton: doc.jeton, p_signature: signature })`. Erreur ⇒ `throw`. `etat === 'doublon'` ⇒ journal `[documents-ingestion] <id> : doublon de <document_id>` et **retour immédiat** avec une issue comptée au bilan du passage (`doublons`), **sans** appeler `terminer` ni `rendre`. Relire le flux pour vérifier qu'aucun chemin n'écrase le statut après ce retour.
- [ ] **Step 5:** `npm run audit:documents` — Expected: tout vert.
- [ ] **Step 6: Commit** (`signature.js`, son test, `sync-tournee-engine.mjs`, la copie `_shared/documents/signature.js`, `documents-ingestion/index.ts`).

### Task 4: Rattrapage des signatures et script de santé

**Files:**
- Create: `scripts/documents/signatures-rattrapage.mjs` (lit par l'API de management, par lots de 20 documents, les pages des documents communs `pret` sans signature ; calcule `signatureTexte` ; pose par `rag_document_signature_poser` ; `--essai` n'écrit rien ; affiche posées / déjà prises / sans signature)
- Create: `scripts/documents/sante.mjs` (affiche `select public.rag_sante()` par l'API de management, un compteur par ligne, `⚠` au-dessus de 0 pour les anomalies)

**Interfaces:**
- Consumes: `signatureTexte` (Task 3), `rag_document_signature_poser`, `rag_sante` (Task 1).

- [ ] **Step 1:** `node scripts/documents/signatures-rattrapage.mjs --essai` — Expected: 41 documents lus, 0 « déjà prise » (mesure du 2026-12-06 : aucun texte identique).
- [ ] **Step 2:** `node scripts/documents/sante.mjs` (après la migration) — Expected: `sans_source 0`, `textes_identiques 0`.
- [ ] **Step 3: Commit** des deux scripts.

### Task 5: Mise en service (chaque geste sur le oui d'Eric)

- [ ] Appliquer `20261211_1` (API de management, une migration seule), vérifier `has_function_privilege` (assertion h) en production.
- [ ] `npm run sync:tournee-engine`, déployer `baikal-admin` puis `documents-ingestion` ; chacune refuse un appel sans secret.
- [ ] Rattrapage réel des signatures (`signatures-rattrapage.mjs` sans `--essai`).
- [ ] Amorçage des quatre guides par Baikal (`reference-charger` avec `guides_carte` seul) — Expected: `liens_guides.crees = 0`, `relances = 0`.
- [ ] Banc de maillage (`node scripts/documents/banc-maillage.mjs`) — Expected: 6 questions accrochées sur 8 comme le 2026-12-06.
- [ ] `node scripts/documents/sante.mjs` ; CLAUDE.md (section étiquetage : critère des guides, relance automatique et plafond, signature et `doublon`, `rag_sante`) ; commit.
