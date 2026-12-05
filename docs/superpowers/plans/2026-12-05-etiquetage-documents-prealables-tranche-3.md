# Étiquetage des documents : préalables de la tranche 3 (alarmes, concepts, cibles par passage) — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** poser dans la référence commune et dans le RAG ce que l'enrichissement des passages (tranche 3, plan de la session « Documents ingérés en vecteurs ») consomme sans l'écrire : la liste des alarmes rattachées à leur carte, les concepts par métier avec héritage, les cibles par passage et leur écrivain, l'état de l'étape « enrichir » et ses remises à `a_faire`, la liste des candidats d'un document.

**Architecture :**
- Une migration `20261209_3_prealables_enrichissement.sql`, après les migrations `20261209_1` et `_2` de la tranche 2 et avant la `20261210_1` de la tranche 3. Elle est découpée en sections, une par tâche.
- Elle recrée depuis leur définition actuelle (`20261207_2`, pas encore en production) les fonctions de la tranche 1 qu'elle étend : `ref_cible_existe`, `ref_proposition_couverte`, `rag_identification_ecrire`, `reference_validation_lister`, `reference_validation_agir`, `ref_reference_charger`.
- Côté JS : `cleCode` et l'option `{ pluralite: true }` d'`accorder` dans `src/lib/documents/identification.js` (copié pour Deno) ; la nature `alarme` dans la validation de Baikal.
- Tout se répète sur le harnais local (aucun pgvector nécessaire).

**Tech Stack :** PostgreSQL 17 (Supabase), PL/pgSQL, harnais `scripts/migration-rehearsal/run.mjs`, `node --test`, edges Deno.

**Specs :**
- `docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md` (§ 5.1, § 5.2, § 5.4, § 8) ;
- `docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md` (§ 5.1, § 5.6) ;
- section « Préalables portés par la session de l'étiquetage » du plan `docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md`, qui fixe les noms et les formes consommés (interfaces à respecter à la lettre).

## Global Constraints

- **Charte multi-tenant de `CLAUDE.md`** :
  - `ref_*` = niveau application, sans `org_id`, lecture membre actif d'une organisation Majord'home, aucun droit pour `anon` ;
  - écritures par RPC `service_role` (`REVOKE … FROM PUBLIC, anon, authenticated`) ;
  - gardes en positif ;
  - une table par passage suit `rag_peut_lire` comme `rag_passages`.
- **Noms et formes figés par le plan de la tranche 3** : `ref_alarmes(cle, electronique, code, code_cle, libelle, actif)`, unique `(electronique, code_cle)` ; `ref_concepts(cle, metier, famille_concept ∈ sujet · geste · symptome, libelle, parent, mots text[])` ; `ref_metier_heritages(metier, herite_de)` ; `rag_passage_cibles(passage_id, generation, nature, cible, statut, origine, confiance, raison)` ; colonnes `rag_documents.enrichissement` (a_faire · en_cours · faite · echec, NULL = jamais tenté), `enrichissement_version int`, `enrichissement_jeton uuid`, `enrichissement_bail_jusqua timestamptz`, `enrichissement_essais int`, `enrichissement_reprendre_apres timestamptz` ; `public.ref_candidats_document(p_document_id uuid) RETURNS jsonb` ; `public.rag_passage_cibles_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_lignes jsonb)` ; `majordhome.rag_enrichissement_remettre(p_document_id uuid, p_raison text)`.
- **Clés** : `cleNom` ≡ `ref_cle_nom` (noms), `cleCode` ≡ `ref_cle_code` (codes d'alarme). Jamais une normalisation recopiée, jamais l'une pour l'autre (`cleNom` garde les zéros).
- **Une alarme n'existe que sous sa carte** : `ref_alarmes.electronique` est obligatoire, une proposition d'alarme porte sa carte, un alias d'alarme vise une alarme existante.
- **Ne jamais modifier une fonction de la tranche 1 au-delà de ce que dit la tâche** : chaque recréation part du corps courant de `20261207_2` / `_3`, et le diff du corps est joint au rapport.
- **Production** : rien sans le oui d'Eric, un geste à la fois ; jamais `snapshot.mjs`.
- **Langue et commits** : messages et commentaires en français ; commits en français terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Codes d'alarme écrits de travers** (« a 05 », « A.5 », « AL 04 », « E-108 », « 5.A5 », « A », « 05 », vide). `cleCode` et `ref_cle_code` rendent la même chose sur le même jeu, partagé par les deux tests. Tout ce qui n'est pas lettres puis chiffres rend `''`.
2. **Héritage de métiers mal formé** : soi-même, cycle A → B → A, cycle long, diamant (deux parents qui héritent d'un même grand-parent). Les cycles sont refusés au chargement, rien n'est écrit. Plusieurs parents sont acceptés. Un concept atteint par deux chemins n'apparaît qu'une fois dans `ref_candidats_document`.
3. **Lot d'enrichissement périmé** : jeton différent, document pas `en_cours`, bail expiré, génération changée entre la prise et l'écriture, passage d'un autre document ou d'une autre génération. L'écrivain refuse sans rien écrire, et le refus nomme sa cause.
4. **Remise à `a_faire` trop large ou trop étroite** :
   - elle se fait quand une cible POSÉE du document change ;
   - elle ne se fait pas pour une cible `a_valider` ajoutée ou retirée, ni pour une identification qui réécrit les mêmes cibles posées ;
   - elle se fait à tout changement de `generation_active`.
5. **Alarme sans carte ou en double** :
   - proposition d'alarme sans carte refusée ;
   - alias d'alarme vers une alarme inexistante refusé ;
   - même `code_cle` deux fois sous la même carte refusé ;
   - même code sous deux cartes accepté.

## Décisions prises en écrivant ce plan

- Une seule migration `20261209_3`, avec des sections dans l'ordre des tâches. Les tâches 2 à 4 l'écrivent l'une après l'autre ; une tâche ne réécrit jamais la section d'une autre.
- La remise à `a_faire` (tâche 2) passe avant les recréations de la validation (tâche 3), qui l'appellent. Une validation de Baikal qui change une cible posée appelle `rag_enrichissement_remettre`.
- `ref_propositions` gagne `electronique text NULL` (renseignée pour la nature `alarme`). L'unicité passe à `(nature, texte_cle, marque, electronique)`.
- Pour l'héritage de métiers, la table accepte plusieurs parents. Le refus de cycle se fait dans le chargeur (requête récursive sur l'état après chargement), pas par une contrainte. Le brouillon d'Eric : `thermo_poele_granules` hérite de `poele_granules` ; `thermo_poele_bois` de `poele_bois`.
- Le contrôle des métiers contre `src/lib/activite/metiers.js` est **hors de ce plan**, comme pour `ref_modeles.metier` aujourd'hui (tâche à part proposée à Eric).

---

### Task 1 : `cleCode` et accord en pluralité (règles pures)

**Files:**
- Modify: `src/lib/documents/identification.js`
- Create: `scripts/documents/data/codes-alarmes.json` (jeu partagé JS ↔ SQL : `[{ "texte": "a 05", "cle": "A5" }, …]`)
- Test: `scripts/documents/identification.test.mjs`

**Interfaces:**
- Produces:
  - `cleCode(texte: string) → string` (exporté) : met en majuscules, retire espaces, points et tirets, puis exige le motif `^[A-Z]+[0-9]+$` et retire les zéros de tête de la partie chiffrée. Rend `''` sinon. La partie chiffrée « 0 » seule reste « 0 » (« A00 » → « A0 »).
  - `accorder(p, options?: { pluralite?: boolean })`. Avec `pluralite: true` :
    - une nature n'est ambiguë que si UN MÊME texte mène à deux cibles (`p.ambigus`). Plusieurs cibles distinctes, chacune nommée par son propre texte, sont permises ;
    - une lecture seule d'une nature déjà posée passe `a_valider` avec la raison `lecture` (pas `contradiction`).

    Sans option, la sortie est identique à aujourd'hui.

- [ ] **Step 1 : jeu partagé** `codes-alarmes.json`, au moins : « A05 » → A5, « a 05 » → A5, « A.5 » → A5, « AL 04 » → AL4, « E108 » → E108, « E-108 » → E108, « A00 » → A0, « 5.A5 » → '', « A » → '', « 05 » → '', « » → '', « AB12C » → ''.
- [ ] **Step 2 : tests** :
  - `cleCode` sur tout le jeu ;
  - `accorder` avec `pluralite` : trois alarmes nommées chacune par son texte avec une lecture haute → trois posées ; un texte « Bild » qui mène à deux modèles → `a_valider` raison `ambigu` ; une lecture seule d'une nature déjà posée → `a_valider` raison `lecture` ;
  - sans option : les tests actuels d'`accorder` restent verts, inchangés.
- [ ] **Step 3 : constater l'échec, implémenter, constater le succès** : `node --test scripts/documents/identification.test.mjs`.
- [ ] **Step 4 :** `npm run sync:tournee-engine` ; `npm run audit:documents` ; `deno check --node-modules-dir=none supabase/functions/documents-ingestion/index.ts`.
- [ ] **Step 5 : commit** `feat(documents): cleCode et accord en pluralité`.

### Task 2 : État de l'étape, cibles par passage et remises à `a_faire` (migration, section 1)

**Files:**
- Create: `supabase/migrations/20261209_3_prealables_enrichissement.sql` (section 1)
- Create: `scripts/migration-rehearsal/assert-prealables-enrichissement.sql` (groupes de la section 1)

**Interfaces:**
- Consumes : `rag_documents`, `rag_passages` (`generation`, `document_id`), `rag_peut_lire`, `public.rag_identification_ecrire` (définition courante : `20261207_2`).
- Produces :
  - colonnes d'état de `rag_documents` (Global Constraints), avec un CHECK sur `enrichissement` ;
  - `majordhome.rag_passage_cibles` : PK `(passage_id, nature, cible)`. Les colonnes `nature`, `statut` et `origine` ont le même vocabulaire que `rag_document_cibles`, `alarme` compris (la nature est ajoutée en tâche 3 aux deux tables). La table a la RLS de lecture de `rag_passages` et n'est écrite que par la RPC ;
  - `public.rag_passage_cibles_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_lignes jsonb) RETURNS int` (lignes écrites ; service_role seul) ;
  - `majordhome.rag_enrichissement_remettre(p_document_id uuid, p_raison text) RETURNS void` (interne) ;
  - un déclencheur `AFTER UPDATE OF generation_active` sur `rag_documents`, qui appelle la remise ;
  - `rag_identification_ecrire`, recréée, qui appelle la remise quand l'ensemble des cibles posées du document a changé.

Règles :
- **Écrivain** :
  - `p_lignes` = `[{ passage_id, nature, cible, statut, origine, confiance, raison }]` ;
  - il refuse par une exception nommée, sans rien écrire, dans ces cas : `jeton_invalide` (jeton ≠ `enrichissement_jeton`, ou document pas `en_cours`), `bail_expire`, `generation_changee` (`p_generation` ≠ `generation_active`), `passage_etranger` (passage d'un autre document ou d'une autre génération), `cible_inconnue` (`ref_cible_existe` faux) ;
  - sinon il REMPLACE les lignes des passages cités, et seulement les leurs.
- **Remise** : `enrichissement = 'a_faire'`, `enrichissement_jeton = NULL`, `enrichissement_essais = 0`, `enrichissement_reprendre_apres = NULL` ; `p_raison` (`cible_posee`, `validation`, `generation`) est contrôlée contre cette liste mais pas stockée (l'interface la garde pour un journal futur). Sur un document jamais tenté (`enrichissement` NULL), elle est sans effet visible (NULL vaut déjà `a_faire`).
- **Cibles posées « changées »** : l'ensemble `(nature, cible, serie_min, serie_max)` des cibles `posee`, comparé avant / après l'écriture.

- [ ] **Step 1 : assertions** :
  1. colonnes et CHECK présents ;
  2. écriture sous un jeton valide → lignes écrites, puis remplacées au second appel ;
  3. chacune des cinq causes de refus, rien d'écrit ;
  4. une écriture d'identification qui ajoute une cible posée → `a_faire`, jeton NULL ; une qui n'ajoute qu'une `a_valider` → état inchangé ; une qui réécrit les mêmes cibles posées → inchangé ;
  5. nouvelle génération → `a_faire` ;
  6. RLS : un membre lit les cibles d'un passage commun, `anon` rien ; `authenticated` n'exécute ni l'écrivain ni la remise.
- [ ] **Step 2 : constater l'échec sur le harnais**. Chaîne : celle de la tranche 2 (rapport de sa tâche 1 : migrations RAG de `20261130_2` à `20261207_3` sauf `20261201_2`, puis `20261209_1`), plus `20261209_3`.
- [ ] **Step 3 : écrire la section 1**, avec l'en-tête de la migration (objet, ordre, note de retour arrière qui rétablit `rag_identification_ecrire` depuis `20261207_2`).
- [ ] **Step 4 : rejouer** : section 1 verte, `assert-rag-identification.sql` verte.
- [ ] **Step 5 : commit** `feat(documents): état de l'enrichissement et cibles par passage (20261209_3, section 1)`.

### Task 3 : Alarmes, concepts, héritages dans la référence (migration, section 2)

**Files:**
- Modify: `supabase/migrations/20261209_3_prealables_enrichissement.sql` (section 2)
- Modify: `scripts/migration-rehearsal/assert-prealables-enrichissement.sql` (groupes de la section 2)

**Interfaces:**
- Consumes : `rag_enrichissement_remettre` (tâche 2) ; définitions courantes de `ref_cible_existe`, `ref_proposition_couverte`, `reference_validation_lister`, `reference_validation_agir`, `ref_reference_charger` (`20261207_2`).
- Produces :
  - `majordhome.ref_cle_code(text) RETURNS text` (IMMUTABLE, même règle que `cleCode`) ;
  - tables `ref_alarmes`, `ref_concepts`, `ref_metier_heritages`, avec les droits des autres `ref_*` ;
  - nature `alarme` dans les CHECK de `ref_alias.nature`, `rag_document_cibles.nature`, `rag_passage_cibles.nature` et `ref_propositions.nature` ;
  - `ref_propositions.electronique` et la nouvelle unicité ;
  - `ref_cible_existe` (une alarme existe dans `ref_alarmes`) ;
  - `ref_proposition_couverte` (une proposition d'alarme est couverte par un alias d'alarme d'une alarme de SA carte) ;
  - `reference_validation_lister` / `_agir` : le geste `ajouter` d'une proposition d'alarme crée l'alarme sous sa carte (`p_correction` porte `cle`, `code`, `libelle`) ; une cible validée ou corrigée qui change une cible posée appelle `rag_enrichissement_remettre` ;
  - `ref_reference_charger` étendu : `alarmes [{cle, electronique, code, libelle, actif?}]` (`code_cle` calculé par `ref_cle_code`), `concepts [{cle, metier, famille_concept, libelle, parent?, mots[]}]`, `metier_heritages [{metier, herite_de}]`. Il refuse avec `heritage_cycle` si l'état après chargement contient un cycle. Les compteurs rendus gagnent ces trois tables.

- [ ] **Step 1 : assertions** :
  - `ref_cle_code` sur le jeu partagé (`codes-alarmes.json` recopié en `VALUES`, avec un commentaire qui renvoie au fichier) ;
  - alarme sans carte refusée ; doublon `(electronique, code_cle)` refusé ; même code sous deux cartes accepté ;
  - alias d'alarme vers une alarme inexistante refusé ;
  - proposition d'alarme sans carte refusée ; `ajouter` d'une proposition d'alarme crée l'alarme sous la carte ; proposition couverte fermée (`rattachee`) ;
  - héritages : soi, A → B → A, cycle à trois refusés sans rien écrire ; diamant accepté ; plusieurs parents acceptés ;
  - `famille_concept` hors liste refusé ;
  - chargeur rejoué = mêmes compteurs ;
  - validation dans Baikal qui pose une cible → le document passe `a_faire`.
- [ ] **Step 2 : constater l'échec, écrire la section 2, rejouer.** `assert-reference-commune.sql`, `assert-rag-identification.sql` et `assert-ref-candidats.sql` restent verts.
- [ ] **Step 3 : commit** `feat(documents): alarmes, concepts et héritages dans la référence (20261209_3, section 2)`.

### Task 4 : Candidats d'un document (migration, section 3)

**Files:**
- Modify: `supabase/migrations/20261209_3_prealables_enrichissement.sql` (section 3)
- Modify: `scripts/migration-rehearsal/assert-prealables-enrichissement.sql` (groupe de la section 3)

**Interfaces:**
- Consumes : tâches 2 et 3 ; `rag_document_cibles`, `ref_modeles`, `ref_modele_electroniques`, `ref_modele_composants`, `ref_alias`.
- Produces : `public.ref_candidats_document(p_document_id uuid) RETURNS jsonb` (service_role seul), à la forme du plan de la tranche 3 :
  - `metier`, résolu dans cet ordre :
    1. métier du modèle ou de la famille posé ;
    2. sinon, métier unique des modèles liés aux cartes posées ;
    3. sinon, métier unique de la marque posée ;
    4. sinon NULL ;
  - `cibles_document` : cibles `posee` seulement ;
  - `candidats` : cibles posées, plus pour une famille ses modèles, pour un modèle sa famille, plus cartes et composants liés à ces modèles et familles, plus alarmes de ces cartes, chacun avec ses alias (`electronique` et `code_cle` pour une alarme) ;
  - `liens_cartes` : liens modèle ↔ carte des modèles et familles posés, avec leurs plages ;
  - `concepts` : ceux du métier et de toute sa chaîne d'héritage, chacun une fois.

  Un document inconnu ou sans cible posée rend `{ metier: null, cibles_document: [], candidats: [], liens_cartes: [], concepts: [] }`, jamais une erreur.

- [ ] **Step 1 : assertions** :
  - document Bild AT posé (famille Bild, cartes Mind et Phoenix, alarmes de chacune) : forme complète ;
  - un document dont seule une carte est posée prend le métier unique de ses modèles ;
  - métier hérité : `thermo_poele_granules` → concepts propres plus ceux de `poele_granules` ; diamant → chaque concept une fois ;
  - cible `a_valider` absente de `cibles_document` ;
  - document inconnu → forme vide ;
  - droits (`anon` et `authenticated` n'exécutent pas).
- [ ] **Step 2 : constater l'échec, écrire la section 3, rejouer** (toute la chaîne verte).
- [ ] **Step 3 : commit** `feat(documents): candidats d'un document pour l'enrichissement (20261209_3, section 3)`.

### Task 5 : Baikal sait valider une alarme

**Files:**
- Modify: `supabase/functions/baikal-admin/reference.js`, `supabase/functions/baikal-admin/index.ts`
- Test: `scripts/documents/baikal-reference.test.mjs`

**Interfaces:**
- Consumes : gestes de `reference_validation_agir` (tâche 3).
- Produces :
  - `lireAgir` accepte la correction d'une proposition d'alarme (`cle`, `code`, `libelle`, `electronique` obligatoire pour la nature `alarme`) ;
  - `lireCharger` accepte `alarmes`, `concepts` et `metier_heritages` ;
  - `reponseErreurReference` traduit `heritage_cycle` (400 `heritage_cycle`) et les refus de la tâche 3 (alarme sans carte → 400 `valeur_refusee`).

- [ ] **Step 1 : tests** : les nouvelles formes acceptées, et une alarme sans carte refusée avant tout appel ; les traductions d'erreurs ; les tests actuels inchangés.
- [ ] **Step 2 : implémenter** ; `node --test scripts/documents/baikal-reference.test.mjs` ; `deno check --node-modules-dir=none supabase/functions/baikal-admin/index.ts`.
- [ ] **Step 3 : commit** `feat(documents): Baikal valide et charge alarmes, concepts et héritages`.

### Task 6 : Documentation et contrôle d'ensemble

**Files:**
- Modify: `CLAUDE.md` (section « Étiquetage des documents et référence commune » : sous-section « Préalables de la tranche 3 »)
- Modify: ce plan (section « Mise en service », si un geste a changé)

- [ ] **Step 1 :** décrire, sur le registre des sous-sections voisines :
  - les trois tables ;
  - `cleCode` ≡ `ref_cle_code` ;
  - la pluralité d'`accorder` ;
  - l'écrivain et ses refus ;
  - la remise unique à `a_faire` (trois déclencheurs) ;
  - `ref_candidats_document` ;
  - ce qui reste à la tranche 3 ;
  - l'état : « codé, rien en production ».
- [ ] **Step 2 :** `npm run audit:quality` et `npm run build` sortent à 0.
- [ ] **Step 3 : commit** `docs(documents): préalables de la tranche 3 dans CLAUDE.md`.

---

## Mise en service (gestes d'Eric, un oui par geste — hors exécution du plan)

Préalable : tranches 1 et 2 en production (`20261207_1` à `_3`, `20261209_1`, `20261209_2`).

1. **Essai annulé en production de `20261209_3`**, par `essai-en-prod.mjs` avec `--absent majordhome.rag_passage_cibles,majordhome.ref_alarmes` et une copie des assertions terminée par `ESSAI_OK`, à écrire au moment de l'essai comme pour la tranche 2. **L'essai pose aussi un passage de couche `entreprise` d'une autre organisation** (document, passage et cible) et vérifie, sous `authenticated` d'un membre de Mayer puis de Cimaj, que `rag_passage_cibles` n'en rend aucune ligne à l'autre organisation : l'étanchéité de la lecture (`rag_peut_lire`) ne se prouve pas sur le harnais (pas de RLS sur `core`).
2. **Appliquer `20261209_3`**, l'inscrire au registre, puis ajouter ses fonctions à `FUNCTIONS` de `snapshot.mjs`, avec les réserves de la tranche 1. Liste exacte (créées ou recréées par la migration ; au 2026-12-05 `snapshot.mjs` ne cite AUCUNE d'entre elles — vérifié par recherche de leurs noms — donc toutes s'ajoutent ; relire `FUNCTIONS` au moment du geste et ne pas doubler une ligne qui y serait entrée entre-temps) : `majordhome.rag_enrichissement_remettre(uuid, text)`, `majordhome.rag_cibles_posees_empreinte(uuid)`, `majordhome.ref_propositions_noter(uuid, jsonb)`, `majordhome.rag_documents_enrichissement_generation()` (fonction du déclencheur), `public.rag_passage_cibles_ecrire(uuid, uuid, int, jsonb)`, `public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)`, `majordhome.ref_cle_code(text)`, `majordhome.ref_alarmes_poser_cle()`, `majordhome.ref_alias_verifier_alarme()`, `majordhome.ref_cible_existe(text, text)`, `majordhome.ref_proposition_couverte(text, text, text, text)` ET sa surcharge `majordhome.ref_proposition_couverte(text, text, text)`, `public.reference_validation_lister(int, uuid)`, `public.reference_validation_agir(text, uuid, jsonb, text)`, `public.ref_reference_charger(jsonb)`, `public.ref_candidats_document(uuid)`.
3. **Redéployer `documents-ingestion`** après `npm run sync:tournee-engine` (copie d'`identification.js` : `cleCode`, `accorder` en pluralité) et **`baikal-admin`** (`reference.js`).
4. **Charger les héritages** (`thermo_poele_granules` → `poele_granules`, `thermo_poele_bois` → `poele_bois`), puis les concepts et les alarmes amorcés par la tranche 3, après relecture d'Eric.
5. La tranche 3 peut alors appliquer sa `20261210_1`.
