# Étiquetage des documents — tranche 1 : référence commune, fiche d'identité, dépôt de l'éditeur — plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** chaque document de la couche commune du RAG reçoit une fiche d'identité (type + cibles prises dans une
référence commune de marques, modèles, électroniques, composants), posée par la machine à partir des indices de la
source et d'une lecture, avec une file de validation pilotée depuis Baikal et une porte de dépôt réservée à l'éditeur.

**Architecture :** la référence et les cibles vivent dans le schéma `majordhome` (tables sans `org_id`, écrites par
des RPC `service_role`). Les règles (indices d'un chemin, alias, lecture, accord) sont un module PUR
`src/lib/documents/identification.js`, copié pour Deno. L'edge `documents-ingestion` gagne une passe « identifier »,
découplée de la préparation : elle prend les documents dont le texte est prêt et dont l'identification reste à faire
(nouveaux comme anciens, ce qui fait aussi le rattrapage). Baikal pilote la validation par `baikal-admin`. Le dépôt
de l'éditeur passe par un script par lot (le Drive Edilkamin téléchargé).

**Tech Stack :** PostgreSQL (Supabase), Deno (edges), Node 22 (`node --test`, scripts), `claude-haiku-5-5` (outil
strict).

**Spec :** `docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md` (lire § 5.1, 5.2,
5.4, 5.6, 5.7, 5.9). **Hors de ce plan :** recherche par cibles (§ 5.5, tranche 2), concepts par passage (§ 5.3,
tranche 3), couche entreprise et promotion par l'éditeur (§ 5.9, plan suivant), écran de validation (dépôt de
Baikal), import du Drive en production (geste d'Eric, § Mise en service), rattachement à la référence des modèles
d'entreprise qui ne viennent pas d'un relevé fabricant (web, catalogue, saisie : tranche 2, avec la recherche qui
s'en sert), photos des modèles (`ref_modeles.photo_path` est posé, rien ne le remplit encore).
**Écart assumé avec la spec § 5.4 :** l'identification n'est pas une étape entre préparation et découpage, mais une
passe à part sur les documents dont le texte est prêt ; la tranche 1 ne s'en sert pas pour chercher, et une seule
passe couvre ainsi les nouveaux documents et le rattrapage.

## Global Constraints

- Toute RPC `SECURITY DEFINER` : `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` puis `GRANT … TO service_role`
  (sauf mention contraire) ; `SET search_path = majordhome, core, public` ; garde **positive** (`IF (…) IS NOT TRUE
  THEN RAISE`), jamais `IF NOT (…)`.
- Toute nouvelle table `majordhome.*` : RLS activée dès la création ; lecture de la référence = membre actif d'une
  organisation **Majord'home** (même jointure que `majordhome.rag_peut_lire(…'commune'…)`) ; aucun droit pour `anon`.
- Toute nouvelle table lue par une edge : `GRANT SELECT … TO service_role`.
- Clés de la référence immuables, format `^[a-z0-9_]+$` ; une clé de modèle commence par la clé de sa marque
  (`edilkamin_blade`).
- Rien d'un client ne part au modèle ; le texte d'un document est une donnée, jamais une consigne.
- Une cible posée par une personne (`origine = 'humain'`) n'est jamais réécrite par la machine.
- Modules de `src/lib/documents/` : purs, imports relatifs, JSDoc sur tout export (Deno type-check) ; après
  modification : `npm run sync:tournee-engine` (ne jamais éditer `supabase/functions/_shared/documents/`).
- Production : **rien** d'appliqué, déployé, chargé ou importé sans le oui d'Eric, geste par geste. Lecture de
  production en nombre = par pages de 2 000 lignes au plus, jamais un `json_agg` d'une table entière
  (incident du 2026-12-04). Ne pas reprendre la photo du harnais : `schema-generated.sql` neuf + `data.json`
  existant suffisent si besoin.
- Commits : messages en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Nom ambigu** : « VUE ECLATEE _ VYDA 2.pdf » et un alias « vyda » porté par une famille → la cible posée est la
   famille, jamais un modèle choisi au hasard ; un texte porté par deux cibles de même nature → aucune posée, toutes
   `a_valider` (test dans la tâche 3).
2. **Lecture qui invente** : le modèle rend une clé absente de la liste des candidats → rangée dans
   `noms_inconnus`, jamais dans les cibles (tâche 3).
3. **Indice et lecture en désaccord** : chemin « BLADE », lecture « Blade H 15 » → la cible de l'indice reste ce que la
   règle dit, celle de la lecture part `a_valider` avec la raison `contradiction` (tâche 3).
4. **Éditeur sans organisation de journal** : `MDH_EDITEUR_ORG_ID` absent → le document éditeur n'est pas identifié,
   reste à faire, et le passage le dit une fois dans son journal ; pas de boucle d'échec (tâche 5).
5. **Plages de série** : « TINY inf à 3917474 » → `serie_max = 3917473` ; « TINY sup 3917473 » →
   `serie_min = 3917474` ; un nombre hors de ces tournures n'est pas une plage (tâche 3).

---

### Task 1 : Référence commune (migration + harnais)

**Files :**
- Create : `supabase/migrations/20261207_1_reference_commune.sql`
- Create : `scripts/migration-rehearsal/assert-reference-commune.sql`

**Interfaces :**
- Produces (tables `majordhome`) :
  - `ref_marques(cle text PK, libelle text NOT NULL, metiers text[] NOT NULL DEFAULT '{}', created_at, updated_at)`
  - `ref_modeles(cle text PK, marque text NOT NULL REFERENCES ref_marques, libelle text NOT NULL, metier text NOT NULL,
    famille text NULL REFERENCES ref_modeles(cle), est_famille boolean NOT NULL DEFAULT false, actif boolean NOT NULL
    DEFAULT true, annees int4range NULL, releve_cle text NULL UNIQUE, photo_path text NULL, created_at, updated_at)`
    — `releve_cle` = `<brand_key>:<source_id>` d'un modèle relevé chez un fabricant ; une famille est une ligne
    `est_famille = true` (« edilkamin_vyda »), ses variantes la citent dans `famille`.
  - `ref_electroniques(cle text PK, libelle text NOT NULL, fabricant text NOT NULL, …)`
  - `ref_composants(cle text PK, nature text NOT NULL CHECK (nature IN ('radiocommande','motoreducteur','module_wifi','allumeur','autre')), libelle text NOT NULL, fabricant text NULL, …)`
  - `ref_modele_electroniques(modele text REFERENCES ref_modeles, electronique text REFERENCES ref_electroniques,
    serie_min bigint NULL, serie_max bigint NULL, annee_min int NULL, annee_max int NULL, source text NOT NULL)` —
    clé technique `id uuid PK`, unicité `(modele, electronique, serie_min, serie_max)` NULLS NOT DISTINCT.
  - `ref_modele_composants` : même forme avec `composant`.
  - `ref_alias(id uuid PK, nature text CHECK (nature IN ('marque','modele','electronique','composant')), cible text
    NOT NULL, texte text NOT NULL, texte_cle text NOT NULL, UNIQUE (nature, texte_cle, cible))` — `texte_cle` posé
    par trigger avec `majordhome.ref_cle_nom(texte)` (même règle que `cleNom` de la tâche 3 : minuscules, sans
    accent, `+` → ` plus`, tout autre signe → espace, espaces réduits).
  - `equipment_models.ref_modele text NULL REFERENCES ref_modeles(cle)` ; trigger `BEFORE INSERT OR UPDATE OF
    source_id, brand_key` : si `origin = 'releve_fabricant'` et `ref_modele IS NULL`, pose la clé du `ref_modeles`
    dont `releve_cle = brand_key || ':' || source_id`.
  - RPC `public.ref_reference_charger(p_lot jsonb) RETURNS jsonb` (service_role) : upsert par clé des cinq tables et
    des alias (`{ marques: [], modeles: [], electroniques: [], composants: [], liens_electroniques: [],
    liens_composants: [], alias: [] }`), puis rattache les `equipment_models` relevés dont `ref_modele` est nul ;
    rend les compteurs `{ marques, modeles, …, equipment_models_rattaches }`. N'efface jamais rien.

- [ ] **Step 1 : Écrire les assertions** (`assert-reference-commune.sql`, blocs `DO … RAISE EXCEPTION`) :
  RLS active sur les sept tables ; `has_table_privilege('anon', 'majordhome.ref_modeles', 'SELECT')` faux ;
  `has_function_privilege('anon'|'authenticated', 'public.ref_reference_charger(jsonb)', 'EXECUTE')` faux ;
  un membre actif d'une org Majord'home (`set_config('request.jwt.claims', …)` + `SET LOCAL ROLE authenticated`)
  lit `ref_modeles`, un utilisateur sans adhésion Majord'home lit 0 ligne ; un chargement de deux fois le même lot
  rend les mêmes compteurs et ne duplique rien ; `ref_cle_nom('IRIS+')` = `'iris plus'` ; un `equipment_models`
  inséré avec `origin = 'releve_fabricant'` et un `releve_cle` connu reçoit son `ref_modele`.
- [ ] **Step 2 : Lancer, constater l'échec**
  Run : `node scripts/migration-rehearsal/run.mjs --assert scripts/migration-rehearsal/assert-reference-commune.sql`
  Expected : FAIL (`relation "majordhome.ref_modeles" does not exist`).
- [ ] **Step 3 : Écrire la migration** (en tête : objet, retour arrière en `DROP`, rappel « appliquée sur le oui d'Eric »).
- [ ] **Step 4 : Rejouer**
  Run : `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261207_1_reference_commune.sql --assert scripts/migration-rehearsal/assert-reference-commune.sql`
  Expected : toutes les assertions passent. (`equipment_models` est photographiée ; si le harnais refuse une table
  absente de la photo, étendre `snapshot.mjs` sans reprendre les données.)
- [ ] **Step 5 : Commit** `feat(documents): référence commune des appareils`

### Task 2 : Fiche d'identité, porte de l'éditeur, file de validation (migration + harnais)

**Files :**
- Create : `supabase/migrations/20261207_2_rag_identification.sql`
- Create : `scripts/migration-rehearsal/assert-rag-identification.sql`

**Interfaces :**
- Consumes : tables de la tâche 1.
- Produces :
  - Mesure préalable (step 0) : `SELECT document_type, count(*) FROM majordhome.rag_documents GROUP BY 1` en
    production (lecture agrégée) ; la contrainte ci-dessous liste toutes les valeurs constatées.
  - `rag_documents` : `document_type` CHECK `IN ('notice','vue_eclatee','fiche_technique','procedure','bulletin',
    'autre','a_classer','a_identifier')` ; `origine` CHECK étendu à `'editeur'` ; nouvelles colonnes
    `identification text NOT NULL DEFAULT 'a_faire' CHECK (IN ('a_faire','en_cours','faite','echec'))`,
    `identification_jeton uuid NULL`, `identification_bail timestamptz NULL`, `identification_essais int NOT NULL
    DEFAULT 0`, `indice jsonb NULL` (`{ chemin, nom_fichier, marque }` pour un dépôt de l'éditeur).
  - `equipment_documents.document_type` CHECK étendu à `'bulletin'`.
  - `rag_sources.source_type` CHECK `IN ('equipment_document','editeur')` ; `org_id` nullable avec
    `CHECK ((source_type = 'editeur') = (org_id IS NULL))`.
  - `majordhome.rag_document_cibles(id uuid PK, document_id uuid NOT NULL REFERENCES rag_documents ON DELETE CASCADE,
    nature text CHECK (IN ('marque','modele','famille','electronique','composant')), cible text NOT NULL,
    serie_min bigint NULL, serie_max bigint NULL, origine text CHECK (IN ('indice','lecture','humain')),
    statut text CHECK (IN ('posee','a_valider','rejetee')), confiance text NULL CHECK (IN ('haute','basse')),
    raison text NULL, created_at, updated_at, decide_par text NULL, decide_at timestamptz NULL)`, unicité
    `(document_id, nature, cible, serie_min, serie_max)` NULLS NOT DISTINCT. RLS : lecture si
    `majordhome.rag_peut_lire(d.couche, d.org_id, d.created_by)` du document ; aucune écriture hors RPC.
  - `majordhome.ref_propositions(id uuid PK, nature text, texte text, texte_cle text, marque text NULL,
    nb_documents int NOT NULL DEFAULT 1, statut text CHECK (IN ('ouverte','ajoutee','rattachee','ecartee')),
    UNIQUE (nature, texte_cle, marque) NULLS NOT DISTINCT)` — jamais d'id de document ni d'organisation.
  - `majordhome.reference_journal(id bigint identity PK, geste text, objet jsonb, avant jsonb, apres jsonb,
    auteur text NULL, at timestamptz DEFAULT now())` — ajout seul (aucune policy d'écriture, trigger anti UPDATE/DELETE).
  - RPC (toutes service_role) :
    - `public.rag_editeur_deposer(p_empreinte text, p_titre text, p_storage_path text, p_document_type text,
      p_indice jsonb, p_marque text) RETURNS jsonb` : crée (ou retrouve par empreinte) le document en couche
      `commune`, `origine = 'editeur'`, `apporte_par_org` NULL, `source_bucket = 'documents-communs'`,
      `source_path = storage_path = p_storage_path`, priorité 1, et une source `editeur` (`source_id` =
      `md5(p_empreinte)::uuid`) ; rend `{ document_id, cree: boolean }`. Un document existant d'une autre origine
      garde son origine et reçoit seulement la source.
    - `public.rag_identification_prendre(p_limite int) RETURNS TABLE (id, empreinte, couche, apporte_par_org,
      titre, document_type, marque, indice, origine, jeton, rattachements jsonb)` : documents de couche commune,
      `identification = 'a_faire'` (ou `en_cours` au bail expiré), dont le texte commun est prêt
      (`document_textes` portée commun, statut prêt) ; pose bail 3 min et jeton ; `identification_essais + 1` ;
      au 3ᵉ essai sans issue → `echec`. `rattachements` = `ref_modele` des `equipment_models` liés par les sources
      `equipment_document` (lus sans rendre d'organisation).
    - `public.rag_identification_ecrire(p_document_id uuid, p_jeton uuid, p_type text, p_cibles jsonb,
      p_noms_inconnus jsonb) RETURNS jsonb` : sous bail (refus `55000` sinon) ; remplace les cibles
      `origine IN ('indice','lecture')` du document par `p_cibles` sans toucher aux cibles `humain` ; pose
      `document_type = p_type` seulement si le type actuel est `a_identifier` ; incrémente / crée les
      `ref_propositions` ; `identification = 'faite'`.
    - `public.rag_identification_relancer(p_limite int) RETURNS int` : repasse `a_faire` des documents `faite`
      ou `echec` (rattrapage après un chargement de la référence), plus anciens d'abord.
    - `public.reference_validation_lister(p_limite int, p_apres uuid) RETURNS jsonb` : cibles `a_valider` des
      documents **communs** seulement (titre, type, marque, cible, raison, chemin de la copie commune) et
      propositions `ouverte`.
    - `public.reference_validation_agir(p_geste text, p_id uuid, p_correction jsonb, p_auteur text) RETURNS jsonb` :
      gestes `accepter` | `rejeter` | `corriger` (cible) et `ajouter` | `rattacher` | `ecarter` (proposition ;
      `ajouter` crée l'élément de référence et l'alias depuis `p_correction`, `rattacher` crée seulement l'alias) ;
      une cible acceptée ou corrigée passe `origine = 'humain'`, `statut = 'posee'` ; journal `reference_journal`
      avant / après ; refus `P0001` avec message `deja_traitee` | `cible_inconnue` | `geste_inconnu`, `P0002` si
      l'id n'existe pas.

- [ ] **Step 0 : Mesure en production** (lecture agrégée, sans le oui d'Eric car en lecture seule et en une ligne
  par valeur) : la requête ci-dessus ; noter les valeurs dans l'en-tête de la migration.
- [ ] **Step 1 : Écrire les assertions** : droits (`anon` et `authenticated` n'exécutent aucune des RPC) ; un dépôt
  de l'éditeur crée un document commun sans organisation et une source `editeur`, le même dépôt rejoué ne crée
  rien ; `rag_identification_ecrire` sans le bon jeton → `55000` ; une cible `humain` survit à une nouvelle écriture
  de la machine ; un membre d'une org lit les cibles d'un document commun, un non-membre Majord'home 0 ligne ;
  `reference_validation_lister` ne rend aucune cible d'un document de couche `entreprise` ; une proposition ne porte
  aucune colonne d'organisation ni de document ; `reference_journal` refuse UPDATE et DELETE ;
  `rag_detacher_source` ne supprime pas un document dont il reste une source `editeur`.
- [ ] **Step 2 : Lancer, constater l'échec** (même commande que la tâche 1 avec ce fichier ; chaîner
  `20261207_1` en `--migration` d'abord).
- [ ] **Step 3 : Écrire la migration.**
- [ ] **Step 4 : Rejouer** : `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261207_1_reference_commune.sql --migration supabase/migrations/20261207_2_rag_identification.sql --assert scripts/migration-rehearsal/assert-rag-identification.sql` — PASS.
  Si `rag_documents` / `rag_sources` ne sont pas reproduites par le harnais avec leurs règles, l'essai se fait par
  `scripts/documents/essai-en-prod.mjs` (transaction annulée) **au moment de la mise en service**, pas ici.
- [ ] **Step 5 : Commit** `feat(documents): fiche d'identité, dépôt de l'éditeur, file de validation`

### Task 3 : Règles d'identification (module pur)

**Files :**
- Create : `src/lib/documents/identification.js`
- Create : `scripts/documents/identification.test.mjs`
- Modify : `scripts/sync-tournee-engine.mjs` (ajouter `'identification'` à `DOCUMENTS`)

**Interfaces :**
- Produces :
  - `cleNom(texte: unknown): string` — même règle que `majordhome.ref_cle_nom`.
  - `TYPES_IDENTIFIES` = `['notice','vue_eclatee','fiche_technique','procedure','bulletin','autre']`.
  - `DOSSIERS_TYPES` (premier segment ou segment parent connu → type) :
    `NOTICES`→`notice`, `NOTICES SIMPLIFIEES ENTRETIEN`→`notice`, `VUES ECLATEES`→`vue_eclatee`,
    `ECODESIGN`|`FICHES DOP`|`DTA`→`fiche_technique`, `CIRCULAIRES`→`bulletin`,
    `MANUEL TECHNICIEN`|`DOCUMENTATIONS TECHNIQUES`|`PROCEDURES SAV`|`RADIOCOMMANDES`|`CARTES LX`|`CARTES HOTTOH`|
    `_ELECTRONIQUE THE MIND`|`ENTRETIEN RAMONAGE`|`MOTOREDUCTEURS`|`INFORMATIONS DIVERSES`→`procedure`.
  - `indicesDuChemin(chemin: string): { type: string|null, textes: string[], plage: { serie_min: number|null, serie_max: number|null }|null }`
    — retire extension, préfixes de fichier connus (`VUE ECLATEE`, `VUE ECLATTE`, `NOTICE`, `ECODESIGN`, `DoP`,
    `sk_multi`, codes `cod. NNN`), garde les segments de dossier non génériques comme textes candidats.
  - `trouverCibles(textes: string[], alias: Array<{nature, cible, texte_cle}>): Array<{ nature, cible, exact: boolean }>`
    — un alias trouvé comme suite de mots entière ; le plus long l'emporte à l'intérieur d'un même texte ;
    `exact` quand le texte normalisé égale l'alias.
  - `extraitPourIdentification(pages: Array<{page:number, texte:string}>): string` — 4 premières pages non vides
    (pages lues par l'image comprises), 8 000 caractères.
  - `OUTIL_IDENTIFICATION` (strict, sans type union) : `{ type: enum TYPES_IDENTIFIES, cibles: [{ nature: enum,
    cle: string, confiance: enum ['haute','basse'], serie_min: integer, serie_max: integer }], noms_inconnus:
    [{ nature: enum, texte: string }], raison: string }` — série absente = 0.
  - `SYSTEME_IDENTIFICATION` (consigne), `blocsIdentification(extrait: string, candidats: Array<{nature, cle, libelle, alias: string[]}>): object[]`.
  - `lireReponseIdentification(input: unknown, candidats): { type: string|null, cibles: Array<{nature, cible, confiance, serie_min, serie_max}>, noms_inconnus: Array<{nature, texte}> }`
    — toute clé hors candidats passe dans `noms_inconnus` ; 0 → `null` pour la série.
  - `accorder({ origine: 'editeur'|'releve'|'depot', rattachements: string[], indices: Array<{nature,cible,exact}>, lecture: {cibles} , ambigus: Array<{nature, texte}> }): Array<{ nature, cible, serie_min, serie_max, origine: 'indice'|'lecture', statut: 'posee'|'a_valider', confiance, raison }>`
    — règles de la spec § 5.4 et § 5.9 :
    1. `rattachements` (modèles de référence des `equipment_models` liés) → `posee`, origine `indice`, raison `rattachement`.
    2. Indice ET lecture sur la même cible → `posee`, origine `indice`, raison `accord`.
    3. `origine = 'editeur'` et indice `exact` non ambigu → `posee`, raison `depot_editeur`.
    4. Lecture seule (confiance `haute`) ou indice seul non exact → `a_valider` ; lecture `basse` → `a_valider`.
    5. Lecture donnant, pour une nature déjà posée par l'indice, une autre cible → cette cible `a_valider`, raison
       `contradiction`.
    6. Texte qui mène à deux cibles de même nature → aucune posée, toutes `a_valider`, raison `ambigu`.
    7. La plage de série de l'indice prime sur celle de la lecture.

- [ ] **Step 1 : Écrire les tests** (`node:test`, valeurs du Drive) :
  - `indicesDuChemin('VUES ECLATEES/VUE ECLATEE _ TINY inf à 3917474.pdf')` → type `vue_eclatee`, textes contient
    `'tiny'`, plage `{ serie_min: null, serie_max: 3917473 }` ;
  - `…'VUE ECLATEE _TINY sup 3917473.pdf'` → plage `{ serie_min: 3917474, serie_max: null }` ;
  - `…'ECODESIGN/ECODESIGN Edilkamin/CELIA AIR TIGHT C_ ECODESIGN.pdf'` → `fiche_technique`, textes contient
    `'celia air tight c'` ; `'CIRCULAIRES/Edilkamin Circulaire REVASS 3-23 - Retrait de la grille perforée CHERIE EVO AT e ATC.pdf'` → `bulletin` ;
  - `trouverCibles(['vyda 2'], alias)` avec alias `vyda`→famille et `vyda 2`→modèle → modèle `exact` (plus long) ;
    `trouverCibles(['vyda'], …)` → famille ;
  - `cleNom('IRIS+')` → `'iris plus'` ; `cleNom('  Celia  AIR-TIGHT ')` → `'celia air tight'` ;
  - `lireReponseIdentification` : une clé inventée `edilkamin_blade_x` → `noms_inconnus`, pas dans `cibles` ;
  - `accorder` : les sept règles, dont (Review Focus 1, 3) ambigu → aucune `posee` ; chemin « BLADE » posé par
    dépôt éditeur + lecture « edilkamin_blade_h_15 » → la seconde `a_valider` raison `contradiction` ;
  - aucune sortie d'`accorder` n'a d'origine `humain`.
- [ ] **Step 2 : Lancer** `node --test scripts/documents/identification.test.mjs` — FAIL (module absent).
- [ ] **Step 3 : Écrire `identification.js`.**
- [ ] **Step 4 : Relancer** — PASS ; puis `npm run sync:tournee-engine` et `npm run audit:documents` — PASS.
- [ ] **Step 5 : Commit** `feat(documents): règles d'identification des documents`

### Task 4 : Sélection des documents de l'éditeur (module pur + script de dépôt par lot)

**Files :**
- Create : `src/lib/documents/depotEditeur.js` (non copié pour Deno)
- Create : `scripts/documents/depot-editeur.test.mjs`
- Create : `scripts/documents/depot-editeur.mjs`

**Interfaces :**
- Consumes : `rag_editeur_deposer` (tâche 2), `indicesDuChemin` (tâche 3), `cheminCopieCommune` d'`ingestion.js`.
- Produces :
  - `DOSSIERS_RETENUS` (spec § 5.8 : NOTICES, VUES ECLATEES, DOCUMENTATIONS TECHNIQUES, SAV/MANUEL TECHNICIEN,
    SAV/RADIOCOMMANDES, SAV/CARTES LX, SAV/CARTES HOTTOH, SAV/_ELECTRONIQUE THE MIND, SAV/NOTICES SIMPLIFIEES ENTRETIEN,
    SAV/ENTRETIEN RAMONAGE, SAV/MOTOREDUCTEURS, SAV/INFORMATIONS DIVERSES, FICHES DOP, DTA, ECODESIGN, CIRCULAIRES,
    VIS SANS FIN) et `EXCLUS` (`CIRCULAIRES/RETOUR PIECES SAV`, `SAV/_FIRMWARES`, `SAV/PROCEDURES SAV`,
    `SAV/NOTE PRO`, `PHOTOS HD`, `CATALOGUES`, `TARIF`, `FORMATION*`, `NOUVEAUTES*`, `AIR KARE`, `LOGO*`).
  - `retenir({ chemin: string, mimeType: string }): { garde: boolean, conversion: boolean, raison: string }` —
    PDF gardé ; Office (`docx`, `pptx`, `ppsx`, `xlsx`) gardé avec `conversion: true` sauf `xlsx`/`xls` (écartés :
    tableaux, raison `tableur`) ; tout autre type écarté avec sa raison.
  - Script `node scripts/documents/depot-editeur.mjs --dossier <racine locale> --inventaire <csv> [--marque edilkamin] [--essai] [--env .env.local]` :
    lit l'inventaire (`;`, UTF-8), garde les lignes `retenir`, convertit l'Office par
    `soffice --headless --convert-to pdf` (absent → fichier listé « non converti », jamais bloquant), calcule le md5
    du PDF, empreinte `md5:<hex>`, envoie dans `documents-communs` au chemin `cheminCopieCommune` (sans écraser un
    objet existant), appelle `rag_editeur_deposer` avec `indice = { chemin, nom_fichier, marque }` et le type de
    `indicesDuChemin` (ou `a_identifier`). `--essai` : n'envoie rien, écrit le récapitulatif. Récapitulatif
    final (fichier `scripts/documents/out/depot-<date>.json`, gitignoré) : lus = déposés + déjà présents + écartés
    (par raison) + en échec ; l'invariant est vérifié et le script sort en erreur s'il ne tient pas.
- [ ] **Step 1 : Tests de `retenir`** avec des lignes réelles de l'inventaire : vue éclatée PDF gardée ;
  `SAV/_FIRMWARES/…/x.bin` écarté `micrologiciel` ; `CIRCULAIRES/RETOUR PIECES SAV/FORMULAIRE SAV EDILKAMIN.pdf`
  écarté `formulaire_distributeur` ; `SAV/NOTICES SIMPLIFIEES ENTRETIEN/NOTICE LOGO 2023.pptx` gardé avec
  conversion ; `SAV/LISTE PIECES DETACHEES/….xlsx` écarté `tableur` ; `PHOTOS HD/…jpg` écarté `photo` ; sur
  l'inventaire complet (`docs/references-documentaires/drive-edilkamin-inventaire.csv`), le nombre de PDF gardés
  est figé dans le test (valeur constatée au premier passage, ≈ 510).
- [ ] **Step 2 : Lancer** `node --test scripts/documents/depot-editeur.test.mjs` — FAIL.
- [ ] **Step 3 : Écrire `depotEditeur.js` puis le script.**
- [ ] **Step 4 : Relancer les tests** — PASS ; `node scripts/documents/depot-editeur.mjs --essai --dossier <dossier vide> --inventaire docs/references-documentaires/drive-edilkamin-inventaire.csv` sort un récapitulatif sans rien envoyer (tous « fichier absent localement »).
- [ ] **Step 5 : Commit** `feat(documents): dépôt de l'éditeur par lot`

### Task 5 : Passe « identifier » de l'ingestion

**Files :**
- Create : `supabase/functions/documents-ingestion/identification.js` (orchestration à dépendances injectées,
  comme `classement.js` de la même edge)
- Create : `scripts/documents/identification-etape.test.mjs`
- Modify : `supabase/functions/documents-ingestion/index.ts` (action `traiter` : appeler la passe après la
  boucle des documents ; organisation de journal ; action `identifier_relancer`)

**Interfaces :**
- Consumes : RPC de la tâche 2, règles de la tâche 3, `document_textes_lire`, `appelerClaude`, `ia_usage_journaliser`.
- Produces :
  - `identifierDocuments(deps, { budgetMs }): Promise<{ faits: number, a_valider: number, echecs: number, sans_organisation: number }>`
    avec `deps = { prendre(limite), lireTexte(empreinte, org), alias(marque), candidats(marque), appeler(blocs), ecrire(id, jeton, resultat), journaliser(org, details), orgDeJournal(doc) }`.
  - Pour chaque document pris (10 au plus par passage, aucun commencé après `budgetMs`, 20 000 ms par défaut,
    même raison que `BUDGET_CLASSEMENT_MS`) : indices (`indicesDuChemin(doc.indice?.chemin ?? doc.titre)`), alias
    de la marque (`doc.marque` sinon `doc.indice.marque`, sinon tous les alias de marque pour la deviner), lecture
    (un appel `claude-haiku-5-5`, outil forcé `OUTIL_IDENTIFICATION`), `accorder`, écriture ; type posé seulement
    pour un document `a_identifier`.
  - `orgDeJournal(doc)` = `doc.apporte_par_org ?? Deno.env.get('MDH_EDITEUR_ORG_ID') ?? null` ; `null` → le
    document n'est pas lu (ni appel, ni écriture), compté `sans_organisation`, bail rendu, et un seul message au
    journal du passage (`rag_ingestion_runs.detail.identification`).
  - Réponse illisible du modèle ou panne → bail rendu sans écriture (l'essai est compté par `prendre`).
  - Journal : usage `identification_document`, 0 crédit (ajouter l'usage à `USAGES` de `src/lib/ia/credits.js`
    avec `estimation: 0`, modèle `claude-haiku-5-5`).
  - Action `identifier_relancer` (`MDH_CRON_SECRET` ou `MDH_IMPORT_SECRET`, corps `{ limite }`) → `rag_identification_relancer`.
- [ ] **Step 1 : Tests node à dépendances factices** : document de l'éditeur « VUES ECLATEES/VUE ECLATEE _ BLADE.pdf »
  + lecture d'accord → une cible `posee` écrite ; organisation absente → aucun appel, `sans_organisation = 1` ;
  modèle qui renvoie une clé inconnue → `noms_inconnus` transmis à `ecrire`, aucune cible ; panne de l'appel →
  aucune écriture ; budget épuisé → aucun document commencé ; type posé seulement quand le document est
  `a_identifier`.
- [ ] **Step 2 : Lancer** `node --test scripts/documents/identification-etape.test.mjs` — FAIL.
- [ ] **Step 3 : Écrire `identification.js`, brancher dans `index.ts`, ajouter l'usage dans `credits.js`.**
- [ ] **Step 4 : Relancer** les tests — PASS ; `npm run sync:tournee-engine` ; `deno check supabase/functions/documents-ingestion/index.ts` — sans erreur ; `npm run audit:socle-ia` — PASS.
- [ ] **Step 5 : Commit** `feat(documents): passe d'identification dans l'ingestion`

### Task 6 : Validation par Baikal (`baikal-admin`)

**Files :**
- Create : `supabase/functions/baikal-admin/reference.js`
- Create : `scripts/documents/baikal-reference.test.mjs`
- Modify : `supabase/functions/baikal-admin/index.ts` (actions et manifeste)

**Interfaces :**
- Consumes : `reference_validation_lister`, `reference_validation_agir`, `ref_reference_charger` (tâches 1-2).
- Produces :
  - `ACTIONS_REFERENCE = ['reference-a-valider', 'reference-agir', 'reference-charger']`.
  - `lireAgir(body): { ok: true, geste, id, correction, auteur } | { ok: false, detail }` — gestes de la tâche 2
    seulement ; `id` uuid ; `correction` objet ou null ; `auteur` texte ≤ 200.
  - `lireCharger(body): { ok: true, lot } | { ok: false, detail }` — clés du lot connues seulement, 2 000 éléments
    au plus par appel.
  - `reponseErreurReference(error)` : `P0002` → 404 `introuvable` ; `P0001` avec message connu → 409 tel quel ;
    `22023` → 400 `invalid_body` ; reste → 500 `ecriture_impossible` (jamais de message brut).
- [ ] **Step 1 : Tests** des trois lecteurs et de la traduction d'erreurs (geste inconnu, id non uuid, lot trop
  gros, clé de lot inconnue, message de base inconnu → 500).
- [ ] **Step 2 : Lancer** `node --test scripts/documents/baikal-reference.test.mjs` — FAIL.
- [ ] **Step 3 : Écrire `reference.js` et brancher les trois actions dans `index.ts`** (même garde
  `X-Baikal-Key` que les actions de documents ; le manifeste les publie).
- [ ] **Step 4 : Relancer** — PASS ; `deno check supabase/functions/baikal-admin/index.ts` — sans erreur.
- [ ] **Step 5 : Commit** `feat(baikal): validation de la référence et des étiquettes`

### Task 7 : Amorçage de la référence (Invicta, Edilkamin)

**Files :**
- Create : `scripts/documents/data/reference-edilkamin.json`
- Create : `scripts/documents/reference-lot.js` (pur : validation et construction du lot)
- Create : `scripts/documents/reference-lot.test.mjs`
- Create : `scripts/documents/amorcer-reference.mjs`

**Interfaces :**
- Consumes : forme du lot de `ref_reference_charger` (tâche 1), `cleNom` (tâche 3).
- Produces :
  - `reference-edilkamin.json` : marque `edilkamin` (métiers `poele_granules`, `poele_bois`) ; modèles tirés des
    noms de l'inventaire (vues éclatées, notices, Ecodesign, DoP), familles quand plusieurs variantes (`vyda`,
    `blade`, `cherie`, `laguna`, `windo`…) ; électroniques `micronova`, `linx_lx`, `hottoh`, `the_mind`, `phoenix` ;
    composants radiocommandes (`radiocommande_display`, `radiocommande_phoenix`, `radiocommande_asola`,
    `radiocommande_the_mind`) ; liens modèle ↔ électronique attestés par un nom de fichier (`BILD MIND`,
    `BILD PHX`…) avec `source` = le chemin qui l'atteste ; liens modèle ↔ radiocommande tirés de
    « radiocommande Nea Lou Dame Ania » et « radiocommande Tiny Inpellet Mya » ; alias = graphies rencontrées.
    **Relu par Eric avant tout chargement.**
  - `construireLotInvicta(lignes: Array<{ brand, brand_key, source_id, model_name, model_name_key, category }>)` →
    lot (marque `invicta`, modèles `invicta_<model_name_key>`, `releve_cle`, alias = `model_name`).
  - `verifierLot(lot): string[]` — erreurs : clé hors format, modèle sans marque connue, lien vers une cible
    absente du lot ou de la référence, alias en double sur deux cibles de même nature.
  - Script `node scripts/documents/amorcer-reference.mjs --marque invicta|edilkamin [--envoyer] [--env .env.local]` :
    Invicta lu en production dans `equipment_models` (`origin = 'releve_fabricant'`, `brand_key = 'invicta'`,
    par pages de 1 000, sans `json_agg`) ; Edilkamin lu dans le fichier ; `verifierLot` doit être vide ;
    sans `--envoyer`, écrit le lot dans `scripts/documents/out/` et s'arrête ; avec, appelle `baikal-admin`
    `reference-charger` par tranches (sur le oui d'Eric).
- [ ] **Step 1 : Tests** : `verifierLot` sur un lot vicié (clé `Edilkamin Blade`, lien vers `edilkamin_inconnu`,
  alias `vyda` sur deux familles) → trois erreurs ; `reference-edilkamin.json` vérifié → aucune erreur ; chaque
  modèle saisi au parc Edilkamin de Mayer (mesuré en production le 2026-12-05 : « Kelly », « KELLY 9kW », « Tiny »,
  « ANIA », « ANIA  2023 », « Aris UP + », « Bild AT », « Blade », « BLADE », « Blade 2 H 18 up », « BLADE h 18 »,
  « Celia air tight c », « Evia », « IRIS+ », « Laguna p 18 », « Laguna p12 », « Logo », « LOU », « Pellkamin 10 »,
  « Sirena », « Rada air tight c », « VYDA », « Story ») trouve une cible par `trouverCibles([cleNom(nom)], alias)`
  (famille acceptée pour « VYDA », « Blade », « Kelly ») ; « Idroflexa » n'a aucun document dans le Drive : il est
  attendu sans cible ;
  `construireLotInvicta` sur trois lignes factices → trois modèles avec `releve_cle`.
- [ ] **Step 2 : Lancer** `node --test scripts/documents/reference-lot.test.mjs` — FAIL.
- [ ] **Step 3 : Écrire `reference-lot.js`, le fichier Edilkamin, le script.**
- [ ] **Step 4 : Relancer** — PASS ; `node scripts/documents/amorcer-reference.mjs --marque edilkamin` écrit le lot sans rien envoyer.
- [ ] **Step 5 : Commit** `feat(documents): amorçage de la référence Invicta et Edilkamin`

### Task 8 : Documentation et contrôle d'ensemble

**Files :**
- Modify : `CLAUDE.md` (section « Outil Documents (RAG) » : un paragraphe « Étiquetage et référence commune » —
  tables, RPC, règle d'accord, porte de l'éditeur, `MDH_EDITEUR_ORG_ID`, ce qui n'est pas encore livré)
- Modify : `scripts/migration-rehearsal/snapshot.mjs` (`FUNCTIONS` : les nouvelles RPC, pour les photos futures)

- [ ] **Step 1 : Contrôle d'ensemble** : `npm run audit:quality` — PASS ; `npm run build` — sans erreur.
- [ ] **Step 2 : Commit** `docs(documents): étiquetage et référence commune`

---

## Mise en service (gestes d'Eric, un oui par geste — hors exécution du plan)

**Ordre imposé** : migrations → `baikal-admin` → chargement COMPLET de la référence → `documents-ingestion`. La garde
« référence non vide » de l'identification est globale (`EXISTS ref_marques`, `rag_identification_texte_pret`) : si
l'edge d'identification tournait pendant le chargement par lots, des documents seraient identifiés contre une
référence à moitié chargée (cibles manquées, propositions de noms que le lot suivant apporte). L'identification
n'existe que dans la NOUVELLE `documents-ingestion` : tant qu'elle n'est pas déployée, rien n'est identifié.

1. **Essai annulé en production des trois migrations**, dans l'ordre `20261207_1_reference_commune.sql`,
   `20261207_2_rag_identification.sql`, `20261207_3_ref_candidats.sql`, suivies de leurs assertions
   `assert-reference-commune.sql`, `assert-rag-identification.sql` et `assert-ref-candidats.sql` (versions sans
   `BEGIN` / `ROLLBACK`, la dernière terminée par `RAISE EXCEPTION 'ESSAI_OK …'`, à la manière de
   `scripts/documents/essai-20261203-documents.sql`) :
   `node scripts/documents/essai-en-prod.mjs --absent majordhome.ref_modeles,majordhome.rag_document_cibles,public.ref_candidats <les 3 migrations> <les assertions>`,
   hors 04:00 UTC et minute 20. Rejouer d'abord la chaîne complète sur le harnais local (même chaîne que
   `assert-rag-identification.sql`, `--migration … 20261207_3_ref_candidats.sql`, assertions `assert-reference-commune`,
   `assert-rag-identification`, `assert-ref-candidats`, `assert-bibliotheque`, `assert-documents-classement`).
2. **Application des trois migrations** (`_1`, `_2`, `_3`, dans cet ordre) et inscription au registre ;
   `node scripts/permissions-coherence.mjs --env .env.local`. La migration `_3` recrée la tâche cron
   `documents-ingestion` : elle réveille désormais l'edge aussi quand un document est identifiable, ce qui ne sera
   vrai qu'après le chargement de la référence (étape 4). Puis, **pas avant** (une fonction absente de la production
   fait échouer toute photo du harnais, cast `::regprocedure`), ajouter à `FUNCTIONS` de
   `scripts/migration-rehearsal/snapshot.mjs` :
   ```
   'majordhome.ref_cle_nom(text)', 'majordhome.ref_alias_poser_cle()', 'majordhome.equipment_models_poser_ref_modele()',
   'public.ref_reference_charger(jsonb)', 'majordhome.ref_cible_existe(text, text)', 'majordhome.reference_journal_ajout_seul()',
   'public.rag_editeur_deposer(text, text, text, text, jsonb, text)', 'public.rag_identification_prendre(integer)',
   'public.rag_identification_ecrire(uuid, uuid, text, jsonb, jsonb)', 'public.rag_identification_relancer(integer)',
   'public.rag_identification_rendre(uuid, uuid)', 'public.reference_validation_lister(integer, uuid)',
   'public.reference_validation_agir(text, uuid, jsonb, text)', 'public.ref_candidats(text)',
   'majordhome.rag_identification_etat_prenable(majordhome.rag_documents)', 'majordhome.rag_identification_texte_pret(text)',
   'majordhome.rag_identification_prenable(majordhome.rag_documents)', 'majordhome.rag_identification_a_reveiller()',
   'majordhome.ref_proposition_couverte(text, text, text)'
   ```
   (liste de la tâche 8, plus `ref_proposition_couverte` ajoutée par la vague de correction). **À vérifier à la
   première photo** : `equipment_models` (photographiée) porte désormais `ref_modele` avec une clé étrangère vers
   `ref_modeles`, et le déclencheur `equipment_models_ref_modele` ; les tables `ref_*` et `rag_*` ne sont pas dans
   `TABLES`, et une fonction `LANGUAGE sql` ou typée `majordhome.rag_documents` ne se crée pas sans ses tables. Si le
   chargement de la photo échoue, ajouter les tables `ref_*` à `TABLES` ou retirer de la liste les fonctions `rag_*`
   (la chaîne de migrations du RAG les recrée, comme aujourd'hui) — jamais contourner.
3. **Secret `MDH_EDITEUR_ORG_ID`** (organisation au nom de laquelle les dépôts de l'éditeur sont journalisés, à
   choisir par Eric), puis **déploiement de `baikal-admin` seul** (actions `reference-a-valider`, `reference-agir`,
   `reference-charger`). Ne PAS déployer `documents-ingestion` à cette étape.
4. **Chargement de la référence**, après relecture par Eric de `reference-edilkamin.json` (clés permanentes) :
   Invicta puis Edilkamin, **tous les lots** (`amorcer-reference.mjs --envoyer`), compteurs relus à chaque lot. Le
   chargeur clôt de lui-même (`rattachee`, journal `rattachee_au_chargement`) toute proposition qu'un lot couvre ; la
   file de validation ne montre jamais une proposition couverte. Entre la fin de cette étape et l'étape 5, le cron
   réveille l'ancienne edge chaque minute sans effet (elle ne connaît pas l'identification) : enchaîner.
5. **Déploiement de `documents-ingestion`** (passe « identifier ») — seulement maintenant que la référence est
   complète. Les documents existants sont `a_faire` depuis la migration `_2` et seront pris d'eux-mêmes ;
   `identifier_relancer` ne sert qu'après un nouveau chargement de la référence (documents déjà `faite` / `echec`).
6. Téléchargement du Drive par l'éditeur, essai de dépôt (`--essai`), dépôt d'un échantillon de 20 documents,
   mesure du coût réel de lecture et d'identification, puis le lot.
7. Écran de validation dans le dépôt de Baikal (hors de ce dépôt).

## Reporté (relecture finale, 2026-12-05)

Laissé hors de la tranche 1, à reprendre avant ou pendant le plan du lot Drive :
- **Avant l'essai en production (étape 1)** : écrire les versions sans `BEGIN` / `ROLLBACK` de `assert-reference-commune.sql`, `assert-rag-identification.sql` et `assert-ref-candidats.sql` (`essai-en-prod.mjs` refuse sinon : échec bruyant).
- **Liste pour `snapshot.mjs`** : à la première photo après application, retirer d'abord les fonctions typées `majordhome.rag_documents` et les fonctions `LANGUAGE sql` qui citent des tables non photographiées (`ref_cible_existe`, `ref_proposition_couverte`, `rag_identification_etat_prenable`, `rag_identification_prenable`), comme pour les autres fonctions du RAG.
- **Troncature à 200 cibles** (`documents-ingestion/identification.js`) : la compter dans le bilan du passage plutôt que de la taire.
- **`ref_proposition_couverte` sans marque** : une proposition de modèle ou de famille sans marque est couverte par l'alias d'une marque quelconque — la restreindre (ne rien fermer d'office sans marque).
- **Famille + modèle de la même marque cités ensemble → ambigu**, et **`retirer_partage` sur un document de source `editeur`** (lève `retrait_incomplet`) : plan suivant (promotion, couche entreprise).
