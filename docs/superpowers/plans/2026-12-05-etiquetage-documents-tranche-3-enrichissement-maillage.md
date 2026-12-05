# Étiquetage des documents, tranche 3 : enrichissement des passages et maillage — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** chaque passage de la couche commune reçoit ses accroches (cibles resserrées, alarmes, concepts, références imprimées, questions types), et « Demander à la documentation » s'en sert pour ramener les passages des autres documents rattachés à la même alarme ou au même concept.

**Architecture :**
- **Règles pures** dans `src/lib/documents/enrichissement.js` et `accrochesQuestion.js`, copiées pour Deno.
- **Une étape « enrichir »** dans `documents-ingestion`, sur le modèle de l'étape « identifier » : accès injectés, testée par node.
- **Deux migrations :**
  - `20261210_1` : tables sans vecteur, état de l'étape, RPC ; rejouable sur le harnais ;
  - `20261210_2` : vecteurs des questions, branche des questions types dans `rag_rechercher`, `rag_passages_mailles` ; répétée en production seulement, dans une transaction annulée, car pgvector est absent du harnais.
- **Le maillage** se branche dans `documents-repondre`, après la recherche et avant `elargirPassages`.

**Tech Stack :** PostgreSQL 17 (Supabase), PL/pgSQL, pgvector, harnais `scripts/migration-rehearsal/run.mjs`, essai `scripts/documents/essai-en-prod.mjs`, edges Deno, `node --test`, `claude-haiku-5-5`.

**Spec :** `docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md` (approuvée le 2026-12-05). Elle suppose les tranches 1 et 2 de l'étiquetage :
- `docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-1.md` ;
- `docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-2-recherche-par-cibles.md`.

**Exécution :** un sous-agent par tâche, relu avant la suivante (Eric, 2026-12-05 : « Une tâche, un relecteur »). Ne démarre qu'une fois la tranche 2 et la migration `20261209_3` des préalables livrées.

## Préalables portés par la session de l'étiquetage (à livrer AVANT ce plan)

Ce plan **consomme** ces objets sans les écrire (spec § 8, frontière convenue le 2026-12-05). Une tâche qui les trouve absents s'arrête et le signale.
- Tables `majordhome.ref_alarmes` (`cle`, `electronique`, `code`, `code_cle`, `libelle`, `actif`), `ref_concepts` (`cle`, `metier`, `famille_concept` ∈ sujet · geste · symptome, `libelle`, `parent`, `mots text[]`), `ref_metier_heritages(metier, herite_de)`. La nature `alarme` est dans `ref_alias`, `rag_document_cibles`, `ref_cible_existe` et les propositions. Le chargeur `ref_reference_charger` connaît alarmes, concepts et héritages.
- `cleCode(texte) → string` exporté par `src/lib/documents/identification.js`, et son jumeau SQL `majordhome.ref_cle_code(text)` : normalisation des codes d'alarme (spec § 5.1).
- `accorder(p, { pluralite: true })` (spec § 5.4).
- `public.ref_candidats_document(p_document_id uuid) RETURNS jsonb`, service_role. Forme attendue : `{ metier: text|null, cibles_document: [{nature, cible, serie_min, serie_max}], candidats: [{nature, cle, libelle, alias[], electronique?, code_cle?}], liens_cartes: [{modele, electronique, serie_min, serie_max}], concepts: [{cle, famille_concept, libelle, mots[]}] }`. Les concepts sont ceux du métier, héritage compris.
- `rag_passage_cibles` (`passage_id`, `generation`, `nature`, `cible`, `statut`, `origine`, `confiance`, `raison`). Son écrivain : `public.rag_passage_cibles_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_lignes jsonb)`, service_role. Il REMPLACE les cibles des passages cités, sous le jeton d'enrichissement (`rag_documents.enrichissement_jeton`, tâche 2).
- **Toutes** les remises à `a_faire` de l'enrichissement, par une seule fonction interne `majordhome.rag_enrichissement_remettre(p_document_id, p_raison)` (jeton à NULL, essais à 0, `enrichissement_reprendre_apres` à NULL) : cible posée changée (`rag_identification_ecrire`), validation dans Baikal (`reference_validation_agir`), nouvelle génération (déclencheur sur `generation_active`). Cette tranche n'a aucun déclencheur à elle.
- **Les colonnes d'état de l'étape sur `rag_documents`** (migration `20261209_3` de la session de l'étiquetage, convenu le 2026-12-05) : `enrichissement` (a_faire · en_cours · faite · echec ; **NULL = jamais tenté**, traité comme `a_faire`), `enrichissement_version int`, `enrichissement_jeton uuid`, `enrichissement_bail_jusqua timestamptz`, `enrichissement_essais int`, `enrichissement_reprendre_apres timestamptz`.
- Précisions de sa relecture : `cleCode` met en majuscules, retire espaces, points et tirets et les zéros de tête de la partie chiffrée (« a 05 », « A.5 » → `A5` ; « AL 04 » → `AL4`), et rend `''` pour tout ce qui n'est pas lettres puis chiffres ; jeu de tests partagé JS ↔ SQL fourni par elle. `cibles_document` ne contient que les cibles **posées**. `rag_passage_cibles_ecrire` refuse sans rien écrire : jeton différent d'`enrichissement_jeton`, document pas `en_cours`, bail expiré, `p_generation` ≠ `generation_active`, passage d'un autre document ou d'une autre génération.
- Tranche 2 : `majordhome.rag_cibles_appareil(p_ref, p_serie)`, `majordhome.ref_modele_de_texte`, `majordhome.serie_numerique`, et `rag_rechercher` recréée par `20261209_2`.

## Global Constraints

- **Charte multi-tenant de `CLAUDE.md`** :
  - REVOKE FROM PUBLIC, anon (et authenticated pour l'interne) à toute fonction SECURITY DEFINER ;
  - gardes en positif (`IF (autorisé) IS NOT TRUE`), `auth.uid()` NULL refusé d'abord ;
  - aucune écriture hors RPC service_role ;
  - toute lecture bornée à `p_org_id`.
- **Seule la couche commune est enrichie** (`COUCHES_TRAITEES`). Rien d'un client ne part au modèle.
- **L'enrichissement ne rend jamais un passage introuvable** : sans enrichissement, il reste cherchable comme aujourd'hui.
- **Une cible ou une alarme de passage n'est posée** que par `accorder(…, { pluralite: true })`, avec l'origine `depot`, sans rattachement ni plage de fichier. Elle doit être un candidat du document. Une alarme n'est posée qu'avec sa carte (spec § 5.4). Ces règles ne sont jamais recopiées.
- **Les mots des concepts ne recopient aucun groupe de `SYNONYMES_METIER`.** `motsCles.js` est inchangé.
- **Questions types** : 2 à 4 par passage, 120 caractères au plus, texte simple. Elles servent à retrouver, jamais à répondre.
- **Coût** : payé par la plateforme, journalisé dans `ia_usages` à 0 crédit (usage `enrichissement_passages`).
- **Production** : rien sans le oui d'Eric, un geste à la fois. On ne lance jamais `snapshot.mjs`. On ne lit jamais une table entière d'un coup.
- **Langue et commits** : interface et messages en français, courts. Commits en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Migrations à partir de `20261210_1`.

## Review Focus

1. **Tableau d'alarmes d'un document à deux cartes possibles** (notice Bild : The Mind ou Phoenix, série inconnue). Aucune alarme n'est posée : toutes sont `a_valider` (`carte_ambigue`). Avec une seule carte possible (LODI → Micronova), elles sont posées. → tâche 1.
2. **Code court hors contexte** (« 5.A5 », « format A4 », « E1 » dans une adresse). Rien n'est posé sans être une alarme candidate du document ET confirmé par une lecture haute. → tâche 1.
3. **Réponse du modèle qui déborde** :
   - un `ordre` hors du lot ;
   - une clé hors des candidats ;
   - plus de 4 questions, une question de 300 caractères, du HTML.
   Tout est filtré, rien de faux n'est écrit. → tâche 1.
4. **Ré-indexation pendant un enrichissement** (nouvelle génération, bail expiré, jeton perdu). L'écriture d'un lot est refusée, rien n'est mélangé entre générations. → tâche 2.
5. **Question sans appareil reconnu, ou membre d'une autre organisation.** Aucun maillage, aucune erreur, aucune fuite : `rag_accroches_appareils` refuse, `rag_passages_mailles` rend vide. → tâches 2 et 3.

---

### Task 1 : Règles pures de l'enrichissement

**Files:**
- Create: `src/lib/documents/enrichissement.js`
- Modify: `scripts/sync-tournee-engine.mjs` (ajouter `'enrichissement'` et `'accrochesQuestion'` à `DOCUMENTS`)
- Modify: `src/lib/ia/credits.js` (usage `enrichissement_passages`)
- Test: `scripts/documents/enrichissement.test.mjs`

**Interfaces:**
- Consumes : `accorder`, `trouverCibles`, `cleNom`, `cleCode` de `./identification.js`.
- Produces (tous exportés de `enrichissement.js`) :
  - `ENRICHISSEMENT = { version: 1, passages_par_lot: 5, caracteres_lot_max: 9000, questions_min: 2, questions_max: 4, question_caracteres_max: 120, modele: 'claude-haiku-5-5', max_tokens: 3000, delai_appel_ms: 40_000, budget_depart_ms: 100_000, plafond_usd_par_passage: 0.10 }` (gelé ; le plafond borne le coût d'un passage du cron, spec § 5.5 « plafond de coût du rattrapage ») ;
  - `lotsDePassages(passages: Array<{ id, ordre, contenu }>) → Array<Array<…>>` : passages dans l'ordre, au plus 5 par lot, un nouveau lot dès que la somme des `contenu` dépasse 9 000 caractères. Un passage seul plus long fait un lot à lui ;
  - `indicesDuPassage(texte, ref) → { indices: Array<{nature, cible, exact, texte}>, ambigus: Array<{nature, texte}>, codes: string[] }`. `ref` est la sortie de `ref_candidats_document` (candidats non bornés ; alias SANS `texte_cle` : la fonction recalcule `cleNom` de chaque alias et ajoute le libellé de chaque candidat comme alias). Les alias passent par `trouverCibles`. Les codes sont ceux des alarmes candidates dont le `code_cle` est trouvé par `cleCode` sur chaque mot du texte ;
  - `OUTIL_ENRICHISSEMENT` : outil strict `enrichir`, champ `passages` (tableau de `{ ordre: int, cibles: [{nature, cle, confiance: 'haute'|'basse'}], concepts: [cle], references: [string], questions: [string], justification: string }`) ;
  - `SYSTEME_ENRICHISSEMENT` (texte) ;
  - `blocsEnrichissement(ref, lot) → Array<{type:'text', text, cache_control?}>` : candidats en premier bloc, avec `cache_control: { type: 'ephemeral' }` ; un bloc par passage, préfixé `[ordre N]` ;
  - `lireReponseEnrichissement(entree, { ref, ordres: number[] }) → { ok: boolean, parPassage: Map<number, {cibles, concepts, references, questions, noms_inconnus}> }`. Il retire :
    - un ordre absent du lot ;
    - une clé de cible hors des candidats (elle va dans `noms_inconnus` si c'est du texte) ;
    - un concept hors de `ref.concepts`.

    Les questions sont nettoyées (balises retirées, espaces réduits), coupées à 120 caractères, au plus 4, et les doublons de `cleNom` retirés ;
  - `accordPassage({ indices, ambigus, lecture, ref }) → Array<{nature, cible, statut, origine, confiance, raison}>`. Il appelle `accorder({ origine: 'depot', indices, ambigus, lecture: { cibles: lecture } }, { pluralite: true })`, puis applique la règle des alarmes. Une alarme est posée seulement si sa carte (`electronique` du candidat) est :
    - une électronique posée du document, ou posée par ce même accord ;
    - OU la carte unique de `ref.liens_cartes` pour les modèles et familles posés du document.

    Sinon elle passe `a_valider` raison `carte_ambigue`. Toute autre ligne posée hors des candidats est retirée.
- `USAGES.enrichissement_passages = { libelle: 'Enrichissement des passages', estimation: 0, modele: 'claude-haiku-5-5' }`.

- [ ] **Step 1 : écrire les tests**, avec une fixture `ref` : carte `micronova` liée au modèle `lodi`, alarmes `micronova_a5` (code « A05 », `code_cle` `A5`) et `micronova_a1`, concepts `allumage` et `alarmes`, document ciblant `modele lodi`. Tests :
  - `lotsDePassages` : 12 passages courts → lots de 5, 5, 2 ; un passage de 10 000 caractères → seul dans son lot ;
  - `indicesDuPassage('A05 : défaut d'allumage. Voir 5.A5', ref)` : un seul code `A5` (dédoublonné), parce que c'est un candidat ; `'format A4'` → aucun code ;
  - `lireReponseEnrichissement` : ordre 99 retiré ; cible `the_mind` (hors candidats) retirée ; 6 questions → 4 ; question de 300 caractères → 120 ; `<b>x</b>` → `x` ; deux questions de même `cleNom` → une ;
  - `accordPassage`, LODI : `A05` dans le texte + lecture haute `micronova_a5` → posée (carte déduite de `liens_cartes`) ;
  - `accordPassage`, deux cartes possibles (variante de fixture : modèle `bild` lié à `the_mind` et `phoenix`, alarme `the_mind_e1`) → `a_valider`, raison `carte_ambigue` ;
  - `accordPassage`, tableau de trois alarmes de la même carte, toutes lues en haute → trois posées (pluralité) ;
  - `accordPassage`, lecture basse seule → `a_valider`, jamais posée.
- [ ] **Step 2 :** `node --test scripts/documents/enrichissement.test.mjs` → échec (module absent).
- [ ] **Step 3 : implémenter.** `SYSTEME_ENRICHISSEMENT` dit au modèle :
  - choisir uniquement dans la liste ;
  - les questions types sont celles d'un technicien de SAV, sans nom de personne ;
  - un passage qui ne dit rien de plus que le document ne reçoit pas de cible.
- [ ] **Step 4 :** tests verts ; `npm run sync:tournee-engine` ; `node --test scripts/tournee/sync-engine.test.mjs` vert.
- [ ] **Step 5 : commit** `feat(documents): règles de l'enrichissement des passages`.

### Task 2 : Tables, état de l'étape et accroches d'un appareil (migration `20261210_1`)

**Files:**
- Create: `supabase/migrations/20261210_1_rag_enrichissement.sql`
- Create: `scripts/migration-rehearsal/assert-rag-enrichissement.sql`

**Interfaces:**
- Consumes : préalables (en tête de plan), `majordhome.rag_peut_lire`, `rag_passages.generation`, `rag_documents.generation_active`.
- Produces :
  - **aucune colonne d'état** (elles naissent en `20261209_3`, préalables) ; un index partiel sur `couche = 'commune' AND (enrichissement IS NULL OR enrichissement IN ('a_faire','en_cours'))` s'il n'existe pas ;
  - tables, chacune avec `generation int NOT NULL`, la RLS `rag_peut_lire` par jointure sur le passage, et SELECT pour authenticated et service_role seulement :
    - `rag_passage_concepts(passage_id, generation, concept)` ;
    - `rag_passage_references(passage_id, generation, texte, texte_cle)` ;
    - `rag_passage_questions(id uuid PK, passage_id, generation, ordre smallint, texte)`, CHECK `char_length(texte) BETWEEN 3 AND 120` ;
  - table de marquage INTERNE `rag_passage_enrichis(passage_id uuid PK → rag_passages ON DELETE CASCADE, document_id, generation int, jeton uuid, enrichi_le timestamptz)` : RLS sans règle, aucun droit pour authenticated ni anon. Écrite (upsert) par `ecrire_lot` pour CHAQUE passage cité, avec ou sans accroche (une question n'est pas la preuve qu'un passage est traité) ; effacée à la première prise d'un tour avec les accroches ;
  - `majordhome.rag_enrichissement_prenable(d majordhome.rag_documents) → boolean`, seule définition. Elle est vraie si :
    - la couche est commune et le statut est `pret` ;
    - `identification = 'faite'` ;
    - `enrichissement` NULL ou `a_faire`, ou `en_cours` avec `enrichissement_bail_jusqua` passé, ou `echec` avec `enrichissement_reprendre_apres` passé et moins de 6 essais (au-delà, seul `relancer` le remet) ; `en_cours` au bail passé reste prenable sans plafond (le plafond est tenu par la prise) ;
    - la référence n'est pas vide ;
  - `majordhome.rag_enrichissement_a_reveiller() → boolean` ; la commande du cron `documents-ingestion` est reprise à l'identique, plus `OR majordhome.rag_enrichissement_a_reveiller()` ;
  - `public.rag_enrichissement_prendre(p_limite int) → TABLE(id uuid, jeton uuid, generation int, empreinte text, marque text, essais int, apporte_par_org uuid)` : passe le document `en_cours`, bail de 3 minutes, essais + 1, rend `generation_active` (que l'écrivain revérifie à chaque lot), les essais après la prise et l'organisation qui a apporté le document (journal de l'edge, ajoutée par la tâche 4). Un document `en_cours` au bail expiré dont `enrichissement_essais >= 3` n'est PAS pris : il passe `echec` (`reprendre_apres = now() + 24 h`, jeton et bail à NULL), comme `rag_document_prendre` (« traitement interrompu ») ; À la première prise d'un tour (`essais` = 1 après incrément : document neuf, remis ou relancé), elle efface dans la même transaction les concepts, références, questions et le marquage (`rag_passage_enrichis`) de tous les passages du document, toutes générations confondues (pas `rag_passage_cibles`, que chaque lot remplace en citant tous ses passages ; limite acceptée : un tour interrompu laisse aux passages non cités leurs cibles du tour précédent) : en reprise, « marqué » veut dire « traité dans CE tour ». Un document en cours de nouvel enrichissement perd ses questions types jusqu'à ce que ses lots repassent (accepté) ;
  - `public.rag_enrichissement_passages(p_document_id uuid, p_jeton uuid) → TABLE(id uuid, ordre int, contenu text)` : à la première prise (`enrichissement_essais = 1` après la prise : document neuf, remis ou relancé), TOUS les passages de la génération active ; en reprise (`essais > 1`), sans ceux déjà marqués dans `rag_passage_enrichis` (reprise d'un document coupé) ; le consommateur cite chaque passage du lot dans `rag_passage_cibles_ecrire`, avec ou sans cible (ligne `{ passage_id }` seule = « traité, zéro cible », qui vide ses cibles périmées) ;
  - `public.rag_enrichissement_ecrire_lot(p_document_id uuid, p_jeton uuid, p_generation int, p_lignes jsonb, p_noms_inconnus jsonb DEFAULT '[]') → jsonb` `{ lignes, propositions, alarmes_sans_carte, questions }` (`questions` = `[{ id, passage_id, ordre }]` écrites, ajoutées par la tâche 4 pour attacher leurs vecteurs). Elle REMPLACE concepts, références et questions des passages cités, MARQUE chacun dans `rag_passage_enrichis` sous ce jeton, puis passe `p_noms_inconnus` à `majordhome.ref_propositions_noter(p_document_id, p_noms_inconnus)` (interne, `20261209_3` ; une alarme sans carte y est ignorée et comptée `alarmes_sans_carte`), dont elle rend les deux compteurs à côté du nombre de lignes écrites. Elle refuse, sans rien écrire :
    - un jeton faux, ou un document pas `en_cours` : `jeton_invalide` ; un bail expiré : `bail_expire` ;
    - une génération qui n'est plus active : `generation_changee` ;
    - un passage d'un autre document, d'une autre génération, ou de niveau 0 : `passage_etranger` ;
    - un concept hors de `ref_concepts` : `concept_inconnu` ;
    - un nom inconnu qui n'est pas un objet, sans nature, ou de nature hors de la contrainte de `ref_propositions` (marque, modele, famille, electronique, composant, alarme) : `ligne_invalide`.

    Bornes : 5 passages, 4 questions et 30 références par passage ;
  - `public.rag_enrichissement_terminer(p_document_id uuid, p_jeton uuid, p_issue text, p_raison text, p_version int) → void`, avec `p_issue` ∈ faite · echec ; pose `enrichissement_version = p_version` ; un échec pose `enrichissement_reprendre_apres = now() + 24 h` ; `p_raison` n'est pas stockée (l'edge la journalise dans `rag_ingestion_runs`) ;
  - `public.rag_enrichissement_rendre(p_document_id uuid, p_jeton uuid, p_compte boolean) → void` :
    - `p_compte = false` (budget de temps épuisé, rien de raté) : SI au moins un lot a été écrit sous ce jeton (garde de progrès : une ligne de `rag_passage_enrichis` porte ce jeton), rend l'essai (essais − 1, jamais sous 1 : la prise suivante reste une reprise et saute les passages déjà traités) et libère le bail tout de suite (jeton et bail à NULL, `a_faire`) ; sans aucun lot écrit sous ce jeton, rien ne change : l'essai reste compté et le bail court à son terme (un document qui n'avance jamais finit en échec par le plafond de 3 essais de la prise) ;
    - `p_compte = true` (panne passagère ou réponse illisible) : l'essai reste compté, le bail court jusqu'à son terme ;
  - `public.rag_enrichissement_relancer(p_limite int, p_marque text DEFAULT NULL) → int` : remet à `a_faire` les documents `faite` ou `echec` (de cette marque, si elle est donnée, écrite comme on l'écrit : « Edilkamin » retrouve la cible marque `edilkamin` par sa clé `ref_cle_nom`, espaces en `_`), essais à 0 ;
  - `public.rag_accroches_appareils(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid) → jsonb` (SECURITY DEFINER, authenticated). Gardes de `rag_cibles_question` (tranche 2). Rend `{ alarmes: [{cle, electronique, code_cle, alias[]}], concepts: [{cle, mots[]}], composants: [{cle, alias[]}] }` :
    - alarmes actives des cartes que `rag_cibles_appareil` rend pour les appareils (réunion pour un client) ;
    - concepts des métiers de ces appareils, héritage compris ;
    - composants de ces appareils.
  - Toutes les RPC `public.rag_enrichissement_*` sont service_role seul (REVOKE FROM PUBLIC, anon, authenticated).

- [ ] **Step 1 : écrire les assertions** (fixture de la tranche 2 étendue : carte `tm_micro`, alarmes `tm_micro_a5`, `tm_micro_a1`, concepts `tm_allumage` et `tm_alarmes` du métier `poele_granules`, héritage `thermo_poele_granules` → `poele_granules`, document commun identifié avec 3 passages de génération 1) :
  1. `prenable` vrai pour le document ; faux s'il n'est pas identifié ; faux en couche entreprise ;
  2. `prendre` puis `ecrire_lot` avec le bon jeton → lignes écrites ; écrire deux fois remplace sans dupliquer ; `rag_enrichissement_passages` à la première prise rend tous les passages de la génération active ; en reprise (`essais > 1`) il écarte ceux déjà traités dans ce tour, y compris un passage cité sans question ; une reprise sans aucun lot écrit puis `rendre(false)` garde l'essai ; remise `cible_posee` (écriture d'identification qui ajoute une cible posée) puis prise → `essais = 1` et TOUS les passages rendus, questions existantes comprises ;
  3. mauvais jeton → `jeton_invalide` ; bail expiré → `bail_expire` ; génération 1 alors que l'active est 2 → `generation_changee` ; passage d'un autre document → `passage_etranger` ; concept inconnu → `concept_inconnu` (mêmes noms d'exception que `rag_passage_cibles_ecrire` des préalables) ;
  4. passer `generation_active` à 2 (déclencheur des préalables) remet `enrichissement` à `a_faire`, et un `ecrire_lot` avec l'ancien jeton est refusé ;
  5. `terminer('echec')` → non prenable avant 24 h ; `relancer` → prenable ; `rendre(false)` après un lot → essai rendu, prenable de suite, la prise suivante est une reprise ; `rendre(false)` sans lot → sans effet ; `rendre(true)` → essai gardé, non prenable avant la fin du bail ; échec repris à 24 h avec essais < 6, pas à 6 ; bail expiré à 3 essais → échec au lieu d'être pris ;
  6. `rag_accroches_appareils` au jeton d'un membre (client avec un appareil « Lodi » et un appareil d'un modèle hérité `thermo_poele_granules`) : rend `tm_micro_a5` et les concepts du poêle à granulés pour les deux, plus un concept propre au thermo-poêle (résolu par le texte marque + modèle). Membre d'une autre organisation avec l'organisation de Mayer → `42501` ; avec SA propre organisation et un client ou une fiche de Mayer → listes vides ;
  7. un membre lit les questions d'un passage commun ; `anon` ne lit rien ; aucune écriture directe pour `authenticated` ;
  8. droits : `has_function_privilege('anon', …)` et `('authenticated', …)` faux pour toutes les `rag_enrichissement_*`.
- [ ] **Step 2 : jouer sur le harnais** (chaîne de la tranche 2, puis les migrations des préalables, puis `--migration supabase/migrations/20261210_1_rag_enrichissement.sql --assert scripts/migration-rehearsal/assert-rag-enrichissement.sql`) → échec attendu.
- [ ] **Step 3 : écrire la migration**, avec sa note de retour arrière (les DROP dans l'ordre inverse, et la commande du cron remise telle que `20261207_3` l'a posée).
- [ ] **Step 4 : rejouer** : vert. Rejouer aussi `assert-rag-identification.sql`, `assert-ref-candidats.sql` et `assert-recherche-par-cibles.sql` : ils restent verts.
- [ ] **Step 5 : commit** `feat(documents): tables et file de l'enrichissement des passages (20261210_1)`.

### Task 3 : Vecteurs des questions, `rag_rechercher` et passages maillés (migration `20261210_2`)

**Files:**
- Create: `supabase/migrations/20261210_2_rag_questions_maillage.sql`
- Create: `scripts/documents/assert-rag-maillage.sql` (forme de `assert-rag-recherche.sql` : sans `BEGIN` / `ROLLBACK`, se termine par `RAISE EXCEPTION 'ESSAI_OK'`)

**Interfaces:**
- Consumes : tâche 2, `rag_rechercher` de `20261209_2`, `rag_vecteurs` (forme et index de `20261201_2`).
- Produces :
  - `majordhome.rag_question_vecteurs(question_id, modele, dimension, embedding)` : même forme que `rag_vecteurs`, index HNSW partiel `openai/text-embedding-3-small`, RLS par jointure, SELECT service_role ;
  - `public.rag_question_vecteurs_ecrire(p_document_id uuid, p_jeton uuid, p_modele text, p_dimension int, p_lignes jsonb) → int` : sous le jeton d'enrichissement ;
  - `public.rag_rechercher`, recréée à partir de **sa définition de `20261209_2`**, avec un seul changement : la branche vecteurs prend aussi les questions du modèle actif (`rag_question_vecteurs` → `rag_passage_questions` → passage de la génération active). Pour un passage, elle retient la meilleure similarité des deux, et la provenance `question_type` quand c'est la question qui l'emporte. Réserve et seuil inchangés ;
  - `public.rag_passages_mailles(p_org_id uuid, p_alarmes text[], p_concepts text[], p_document_ids uuid[], p_vecteur public.vector, p_modele text, p_par_alarme int DEFAULT 6, p_total int DEFAULT 12) → TABLE(passage_id, document_id, page_debut, page_fin, titre_section, contenu, similarite, accroche text, accroche_nature text, couche text, titre text, document_type text, bucket text, storage_path text)` (SECURITY INVOKER, au jeton de la personne, bornée à `p_org_id` comme `rag_rechercher` : couche commune ou `org_id = p_org_id`). Elle rend :
    - les passages de génération active qui portent une alarme de `p_alarmes` au statut `posee`, tous documents confondus, au plus `p_par_alarme` par alarme ;
    - puis ceux qui portent un concept de `p_concepts` dans `p_document_ids` (les documents de l'appareil, tranche 2) ;
    - triés par similarité avec `p_vecteur` (NULL : par ordre du passage), au plus `p_total`, avec `accroche` = la clé qui l'a fait venir et `accroche_nature` = `'alarme'` | `'concept'` ;
    - et elle rend vide sans `auth.uid()`, ou si `p_org_id` n'est pas une entreprise de Majord'home dont l'appelant est membre ACTIF (`majordhome.rag_membre_actif_majordhome`, jointure `majordhome.organizations`).
  - Présélection AVANT la proximité, écrite en tête de la fonction : 8 alarmes, 20 concepts, 50 documents ; 200 passages par alarme (document, ordre), 400 passages de concepts au total ; ces 2 000 candidats au plus vont à `majordhome.rag_similarites` (proximités des passages lisibles, plafond 2 000, SECURITY DEFINER car `authenticated` ne lit pas les vecteurs) dans un ordre fixe (alarmes, puis concepts, doublon à sa première place) ; seul ensuite le classement par proximité garde les `p_par_alarme` plus proches.
  - Champs de source en fin de ligne (correction de la relecture de la tâche 5 : sans eux, un passage maillé d'un document non trouvé s'affichait « Document », sans lien) : `couche, titre, document_type, bucket, storage_path`, ceux que `rag_rechercher` rend pour un passage, calculés comme elle (couche commune : `documents-communs` et la copie `storage_path`, jamais le chemin d'origine ; autres couches : `source_bucket`, `source_path`), lus pour les seuls passages gardés par `majordhome.rag_sources_passages(p_org_id, p_passage_ids)` : SECURITY DEFINER comme `rag_rechercher` (authenticated ne lit ni `source_bucket` ni `source_path`), REVOKE PUBLIC/anon, GRANT authenticated/service_role ; règle d'accès pas plus large que `rag_rechercher` (membre actif de `p_org_id` entreprise de Majord'home, passages de niveau 1 de génération active lisibles par `rag_peut_lire`, bornés à `p_org_id`), 30 passages au plus. Assertion : (a) titre et chemin attendus d'un passage commun et d'un passage d'entreprise, (b)/(b2)/(b3) mêmes bornes que les passages, (c) mêmes champs que `rag_rechercher` passage par passage.

- [ ] **Step 1 : écrire `assert-rag-maillage.sql`** (production, données créées dans la transaction : deux documents communs d'essai avec passages, vecteurs, une alarme posée sur un passage de chacun, un concept, une question type dont le vecteur est le plus proche de la question d'essai) :
  - (a) `rag_passages_mailles` rend les deux passages de l'alarme, dans deux documents ;
  - (b) un membre d'une autre organisation n'obtient que ce que `rag_peut_lire` permet (couche commune) ; sans `auth.uid()` → vide ; un compte membre de deux organisations qui demande pour l'une ne reçoit jamais un passage d'entreprise de l'autre ; `p_org_id` hors Majord'home → vide ;
  - (c) `rag_rechercher` rend le passage dont seule la question type est proche, provenance `question_type` ;
  - (d) sur un client réel de Mayer (lecture seule, borné), `rag_rechercher` rend les mêmes passages qu'avant la migration quand aucune question type n'existe.
- [ ] **Step 2 : écrire la migration**, puis faire le `diff` des corps de `rag_rechercher` entre `20261209_2` et `20261210_2` dans le rapport de tâche : seule la branche vecteurs change.
- [ ] **Step 3 : pas de preuve locale** (pgvector absent) ; la preuve est l'essai annulé de la mise en service.
- [ ] **Step 4 : commit** `feat(documents): questions types cherchées et passages maillés (20261210_2)`.

### Task 4 : Étape « enrichir » de `documents-ingestion`

**Files:**
- Create: `supabase/functions/documents-ingestion/enrichissement.js`
- Modify: `supabase/functions/documents-ingestion/index.ts`
- Modify: `supabase/functions/_shared/ia.ts` (option `delaiMs`)
- Test: `scripts/documents/enrichissement-etape.test.mjs`

**Interfaces:**
- Consumes : tâche 1 (règles), tâches 2 et 3 (RPC), `vectoriser` et `MODELE_VECTEURS_ACTIF`, `appelerClaude`.
- Produces :
  - `appelerClaude(opts & { delaiMs?: number })` : délai par appel, `DELAI_IA_MS` par défaut. Les appels existants sont inchangés ;
  - `enrichirDocuments(dep, { debutEdge, maintenant }) → Promise<BilanEnrichissement>`, avec des dépendances injectées :
    - `prendre(1)`, `candidats(documentId)`, `passages(documentId, jeton)`, `appeler(blocs)` ;
    - `vectoriser(textes)`, `ecrireLot(...)`, `ecrireCibles(...)`, `ecrireVecteursQuestions(...)` ;
    - `terminer(id, jeton, issue, raison, version)` (version = `ENRICHISSEMENT.version`), `rendre(id, jeton, compte)`, `journaliser(usage)` ;
  - `BilanEnrichissement = { documents, lots, passages, cout_usd, posees: Record<nature, n>, a_valider: Record<raison, n>, propositions, alarmes_sans_carte, echecs, rendus }` (le comptage que la spec § 5.4 demande dans `rag_ingestion_runs`) ;
  - action `enrichir_relancer` de l'edge : corps `{ limite, marque? }` → `rag_enrichissement_relancer`, secrets de `identifier_relancer`.

Règles de l'étape :
- elle part après l'identification ; aucun lot n'est commencé au-delà de `budget_depart_ms` depuis le début de l'edge (100 s + 40 s de délai < 150 s), ni une fois le coût cumulé du passage au-delà de `plafond_usd_par_passage` ;
- les lots d'un document s'enchaînent tant que le budget le permet ;
- un document dont tous les passages sont faits → `terminer('faite')` ;
- un document coupé par le budget garde ses lots écrits et est rendu par `rendre(false)` (essai rendu et bail libéré si au moins un lot a été écrit sous ce jeton ; sinon l'essai reste compté et le bail court) ; à la prise suivante, une reprise, seuls les passages pas encore traités dans ce tour (non marqués) sont relus ;
- par lot : indices, lecture, accord, puis `ecrireCibles` (`rag_passage_cibles_ecrire`), `ecrireLot` et `ecrireVecteursQuestions`, dans cet ordre ;
- une réponse illisible ou une panne du modèle → `rendre(true)`, l'essai reste compté ; au troisième essai (`essais` rendu par `prendre` ≥ 3 au moment de l'échec), `terminer('echec', raison)` ;
- une panne du service de vecteurs : le lot est écrit sans vecteurs de questions, et le bilan le compte (`questions_sans_vecteur`) ; délai de la vectorisation = `min(60 s, 145 s − temps écoulé depuis le début de l'edge)`, rien sous 3 s (questions comptées sans vecteur) ;
- **limite connue** : une panne du service de vecteurs laisse définitivement sans vecteur les questions des documents enrichis pendant la panne ; seul `enrichir_relancer` les rattrape, en repayant le modèle ;
- seuls les passages rendus par le modèle sont écrits (`ecrireCibles`, `ecrireLot`) ; s'il en manque un, le document n'est pas fini : `rendre(false)` à la fin (la reprise relit les manquants). Aucun passage rendu, ou réponse coupée (`stopReason = 'max_tokens'`) = réponse illisible ;
- `MDH_EDITEUR_ORG_ID` absent : l'étape ne prend aucun document (on ne sait qu'après la prise si un document vient de l'éditeur), le bilan le dit (`sans_org_editeur`) ;
- aucun document n'est pris au-delà de `budget_depart_ms − 5 s` ; un appel au coût inconnu (délai atteint) compte son coût maximal dans le plafond (jetons de sortie maximaux + entrée estimée, tarif de `claude-haiku-5-5`), le journal porte un coût NULL ; les noms inconnus au-delà de 200 par lot sont comptés (`noms_ecartes`) ;
- chaque appel est journalisé (`ia_usages`, usage `enrichissement_passages`, 0 crédit), au nom de l'organisation qui a apporté le document, sinon `MDH_EDITEUR_ORG_ID` (`orgDeJournal`, comme l'identification) ;
- `noms_inconnus` → propositions : elles passent par `majordhome.ref_propositions_noter(document, noms)` (interne, `20261209_3`), appelée par l'écrivain de l'enrichissement de `20261210_1` sous son jeton ;
- `ecrireLot` lit le retour de `rag_enrichissement_ecrire_lot` (`{ lignes, propositions, alarmes_sans_carte, questions }`) et l'ajoute au bilan (`propositions`, `alarmes_sans_carte`) ; `questions` donne les identifiants auxquels attacher les vecteurs ;
- le bilan part dans `p_detail.enrichissement` de `rag_ingestion_noter`.

- [ ] **Step 1 : tests de l'étape** (fausses dépendances) :
  - un document de 7 passages → deux lots, `terminer('faite')` ;
  - le budget atteint après le premier lot → un lot écrit, `rendre(false)`, pas de `terminer` ; le plafond de coût atteint → idem ;
  - une réponse illisible → `rendre(true)`, rien d'écrit ; la même au troisième essai → `terminer('echec')` ;
  - une panne de vecteurs → lot écrit, `questions_sans_vecteur` = nombre de questions ;
  - un bilan compte posées et à valider par nature et par raison ;
  - l'ordre d'écriture est cibles, puis lot, puis vecteurs.
- [ ] **Step 2 :** constater l'échec, implémenter, constater le succès (`node --test scripts/documents/enrichissement-etape.test.mjs`).
- [ ] **Step 3 : brancher** dans `actionTraiter`, après `identifierLesDocuments`, et ajouter l'action `enrichir_relancer`.
- [ ] **Step 4 :** `deno check --node-modules-dir=none supabase/functions/documents-ingestion/index.ts` et `supabase/functions/documents-repondre/index.ts` (qui partage `ia.ts`) ; `npm run audit:documents`.
- [ ] **Step 5 : commit** `feat(documents): étape « enrichir » de l'ingestion`.

### Task 5 : Le maillage dans « Demander à la documentation »

**Files:**
- Create: `src/lib/documents/accrochesQuestion.js`
- Modify: `supabase/functions/_shared/documents/recherche.ts` (rendre `vecteur`)
- Modify: `supabase/functions/documents-repondre/index.ts`
- Test: `scripts/documents/accroches-question.test.mjs`

**Interfaces:**
- Consumes : `cleCode`, `cleNom` ; `rag_accroches_appareils` (tâche 2) ; `rag_passages_mailles` (tâche 3) ; les documents de l'appareil de la tranche 2 (`rag_documents_par_cibles`, lus par la même voie qu'elle).
- Produces :
  - `accrochesDeLaQuestion(question: string, a: { alarmes, concepts, composants }) → { alarmes: string[], concepts: string[], composants: string[] }`. Une alarme est reconnue si un mot de la question a son `code_cle` (`cleCode`) ou si l'un de ses alias (`cleNom`) est dans la question. Un concept l'est si l'un de ses `mots` est dans la question (racine sans accent, comme `motsCles.js`) ;
  - `fusionnerMaillage(trouves: LigneRecherche[], mailles: Array<…>, bornes = { total: 12 }) → LigneRecherche[]` : les trouvés d'abord, puis les maillés absents des trouvés, provenance `maillage`, au plus `total` ajoutés. Un maillé porte `accroche` et `accroche_nature` (`'alarme'` | `'concept'`, rendu par `rag_passages_mailles`) : c'est `accroche_nature` qui dit si la clé est une alarme ou un concept (les deux ont le même format de clé), jamais une déduction depuis la clé ;
  - `rechercherPassages(...)` rend en plus `vecteur: number[] | null`.

Dans `documents-repondre`, entre l'étape 2 (recherche) et 2 bis (`elargirPassages`) :
- seulement si la demande a un client ou un modèle ;
- `user.rpc('rag_accroches_appareils', …)` puis `accrochesDeLaQuestion` ;
- si une alarme ou un concept est reconnu : `user.rpc('rag_passages_mailles', { p_alarmes, p_concepts, p_document_ids, p_vecteur, p_modele, … })` ;
- **limite (relecture de la tâche 5)** : `p_document_ids` = documents des passages TROUVÉS. Aucune fonction ne rend à la personne, à son jeton, la liste des documents des appareils d'un client ou d'une fiche modèle : le filtre est calculé dans `rag_rechercher` (`rag_documents_par_cibles` est interne, service_role) ; `rag_documents_appareils` part d'une liste de documents qu'on lui donne, `documents_question_etat_client` rend des comptes par appareil, toutes deux service_role. La recherche bornée à un client ou un modèle ne rend que des documents de ses appareils : les trouvés en sont un sous-ensemble, mais un concept n'attire de passages que des documents déjà touchés par la recherche (les alarmes, elles, viennent de tous les documents) ;
- puis `fusionnerMaillage` ;
- toute erreur est journalisée (code seul), et la réponse continue sans maillage, jamais avec une erreur rendue.

- [ ] **Step 1 : tests :**
  - « A05 sur mon LODI » → `micronova_a5` ;
  - « alarme 5 » (alias) → `micronova_a5` ;
  - « format A4 » → rien ;
  - « le poêle ne s'allume pas » → concept `ne_s_allume_pas` si ses mots le contiennent ;
  - `fusionnerMaillage` : sans doublon ; trouvés en tête ; au plus 12 ajoutés ;
  - sans maillé → identique aux trouvés.
- [ ] **Step 2 :** constater l'échec, implémenter, constater le succès ; `npm run sync:tournee-engine`.
- [ ] **Step 3 : brancher dans l'edge** ; `deno check` ; `npm run audit:documents`.
- [ ] **Step 4 : commit** `feat(documents): la réponse suit les alarmes et les concepts d'un appareil`.

### Task 6 : Amorçage des alarmes et brouillon des concepts

**Files:**
- Create: `scripts/documents/extraire-guides-alarmes.mjs`
- Create: `scripts/documents/data/reference-alarmes-invicta.json`
- Create: `scripts/documents/data/reference-concepts-poele.json`
- Test: `scripts/documents/reference-alarmes.test.mjs`

**Interfaces:**
- Consumes : la forme du lot de `ref_reference_charger` étendu (préalable), `cleCode`, `SYNONYMES_METIER`.
- Produces : deux fichiers JSON chargeables par `reference-charger` (Baikal), **jamais chargés par ce plan**.

Contenu des fichiers :
- **`extraire-guides-alarmes.mjs --env .env.local --titre "<titre>"`** : lecture seule par l'API de management, un document à la fois. Il rend les passages du guide (génération active, bornés à 60) dans `scripts/documents/out/` (gitignoré).
- **`reference-alarmes-invicta.json`** : écrit à la main à partir de ces extraits, pour les guides déjà prêts (guide des alarmes, Micronova alarme 4, dépannage Micronova N100, menu installateur Hottoh). Forme : `{ alarmes: [{ cle, electronique, code, libelle, alias[] }] }`.
- **`reference-concepts-poele.json`** : le brouillon de la spec § 5.2 (sujets, gestes, symptômes du poêle à granulés), « hydraulique » pour `thermo_poele_granules` et `thermo_poele_bois`, et les héritages `thermo_poele_granules → poele_granules` et `thermo_poele_bois → poele_bois`. Chaque concept porte `mots[]`. Le fichier porte `"valide_par_eric": false`.

- [ ] **Step 1 : tests du format** :
  - chaque alarme a une `electronique` non vide et un `code` dont `cleCode` n'est pas vide ;
  - `(electronique, cleCode(code))` est unique ;
  - les clés respectent `^[a-z0-9_]+$` ;
  - chaque concept a une `famille_concept` ∈ sujet · geste · symptome ;
  - aucun concept ne contient tous les mots d'un groupe de `SYNONYMES_METIER` ;
  - l'héritage n'a pas de cycle ;
  - `valide_par_eric` est présent.
- [ ] **Step 2 : écrire le script**, et vérifier qu'il refuse de tourner sans jeton. **Le lancer en production** (lecture seule, bornée) seulement sur les quatre guides, pour écrire le fichier des alarmes ; les clés `electronique` sont reprises de la référence Invicta chargée.
- [ ] **Step 3 : écrire les deux JSON** ; tests verts.
- [ ] **Step 4 : commit** `feat(documents): amorçage des alarmes Invicta et brouillon des concepts (à relire par Eric)`.

### Task 7 : Bancs et échantillon

**Files:**
- Create: `scripts/documents/banc-maillage.mjs`, `scripts/documents/data/banc-maillage.json`
- Create: `scripts/documents/echantillon-enrichissement.mjs`
- Modify: `scripts/documents/banc-recherche.test.mjs` (ajouter les tests du banc de maillage, ou un fichier de test à part `banc-maillage.test.mjs`)

**Interfaces:**
- Consumes : `accrochesDeLaQuestion`, `fusionnerMaillage` (tâche 5), `sqlRecherche` et la résolution d'appareil du banc de recherche (tranche 2).
- Produces :
  - `banc-maillage.mjs [--dry-run]` : pour chaque question (`{ id, question, appareil, documents_attendus[] }`), recherche puis maillage, rejoués par l'API de management dans une transaction en lecture seule. Le rapport donne le rappel documentaire (documents attendus présents ÷ attendus), avec et sans maillage ;
  - `echantillon-enrichissement.mjs --taille 50` : tire 50 passages enrichis au hasard (lecture seule, bornée) et écrit pour chacun le texte, ses cibles posées et à valider, ses concepts, ses références et ses questions, dans `scripts/documents/out/echantillon-enrichissement.md`, pour la relecture à la main.

Jeu `banc-maillage.json` : une dizaine de questions dont la réponse est dans plusieurs documents. Elles ne portent que sur des documents d'Invicta déjà prêts :
- « A05 sur un LODI » ;
- « codes erreur du CDC LP9 » ;
- « le poêle fume au démarrage, que vérifier ? » ;
- « bougie d'allumage de la DATURA » ;
- etc.

Les attendus sont vides, avec `valide_par_eric: false`.

- [ ] **Step 1 : tests** :
  - le jeu se valide ;
  - `--dry-run` liste les questions sans appel ;
  - le calcul du rappel : 2 attendus dont 1 rendu → 0,5.
- [ ] **Step 2 : implémenter** ; tests verts. **Ne lancer ni le banc ni l'échantillon en production** : ils dépendent de la mise en service.
- [ ] **Step 3 : commit** `feat(documents): banc du maillage et échantillon d'enrichissement`.

### Task 8 : Documentation et contrôle d'ensemble

**Files:**
- Modify: `CLAUDE.md` (section « Étiquetage des documents et référence commune » : sous-section « Tranche 3 »)

- [ ] **Step 1 :** écrire ce qui mord :
  - l'accord en pluralité ;
  - l'alarme posée seulement avec sa carte ;
  - le budget de l'étape (100 s + 40 s) ;
  - la relance qui est un geste (`enrichir_relancer`) ;
  - le maillage borné, au jeton de la personne ;
  - les mots des concepts sans `SYNONYMES_METIER` ;
  - l'état : « codé, rien en production ».
- [ ] **Step 2 :** `npm run audit:quality` et `npm run build` : sortie 0.
- [ ] **Step 3 : commit** `docs(documents): tranche 3 de l'étiquetage dans CLAUDE.md`.

---

## Mise en service (gestes d'Eric, un oui par geste — hors exécution du plan)

Préalable : tranches 1 et 2 en production, préalables de la session de l'étiquetage appliqués, référence Invicta chargée, documents identifiés.

1. **Eric relit et valide** `reference-concepts-poele.json` (concept par concept) et `reference-alarmes-invicta.json`, puis les charge par Baikal (`reference-charger`).
2. **Essai annulé de `20261210_1` puis `_2`** :
   `node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_passage_questions supabase/migrations/20261210_1_rag_enrichissement.sql supabase/migrations/20261210_2_rag_questions_maillage.sql scripts/documents/assert-rag-maillage.sql`.
3. **Poser le secret `MDH_EDITEUR_ORG_ID` s'il manque** (sans lui l'étape ne prend rien, mais le cron réveille l'edge chaque minute), puis **appliquer `20261210_1` puis `_2`**, les inscrire au registre, et ajouter leurs fonctions à `FUNCTIONS` de `snapshot.mjs`.
4. **Déployer** `documents-ingestion` puis `documents-repondre` (`npm run sync:tournee-engine` d'abord).
5. **Le premier enrichissement part seul dès le déploiement** (état NULL = prenable : tous les documents communs prêts et identifiés, Edilkamin compris ; `enrichir_relancer` ne sert qu'aux documents déjà faits ou en échec). Surveiller `rag_ingestion_runs` et le coût dans `ia_usages` (≈ 0,40 $ attendu).
6. **Échantillon de 50 passages** relu avec Eric : aucune cible ni alarme posée fausse.
7. **Bancs** : `banc-recherche.mjs` (avec et sans `--sans-filtre`) au moins aussi bon que le 2026-11-30, « bougie d'allumage » trouvée ; `banc-maillage.mjs` avec les attendus posés par Eric, rappel avant / après.
8. **Recette dans le navigateur** (skill `recette-navigateur`) : « Demander à la documentation » sur la fiche d'un client avec un LODI, question « A05 ».
9. **Le stock** (258 documents, 19,51 $ de préparation, plus ≈ 1 à 3 $ d'enrichissement) reste une décision d'Eric à part.
