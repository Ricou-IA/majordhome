# Étiquetage des documents, tranche 2 : la recherche suit les étiquettes — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une question posée sur un appareil (fiche client, « Demander sur ce modèle ») ramène les documents communs dont la fiche d'identité vise cet appareil, sa famille, ses cartes ou ses composants, et seulement eux.

**Architecture :** la logique est en SQL, découpée en deux migrations :
- `20261209_1` : fonctions internes testables sur le harnais local. Elles résolvent l'appareil vers sa référence, en déduisent l'ensemble des cibles, puis les documents qui en portent une.
- `20261209_2` : `rag_rechercher` recréée à l'identique, à un ajout près : elle unit ces documents à son filtre actuel. Elle ne se répète qu'en production, dans une transaction annulée, car pgvector est absent du harnais.

L'edge `documents-repondre` reçoit en plus un court état des appareils (référence reconnue ou non, carte incertaine), qu'elle passe au modèle. `documents-rechercher` ne change pas : elle profite de la nouvelle `rag_rechercher`.

**Tech Stack :** PostgreSQL 17 (Supabase), PL/pgSQL, harnais `scripts/migration-rehearsal/run.mjs`, essai en production `scripts/documents/essai-en-prod.mjs`, edges Deno, `node --test`.

**Spec :** `docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md` (§ 5.5, § 7 tranche 2, § 8). Elle suppose la tranche 1 en production (`docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-1.md`).

## Global Constraints

- Charte multi-tenant de `CLAUDE.md` :
  - toute fonction SECURITY DEFINER reçoit `REVOKE EXECUTE … FROM PUBLIC, anon` (et `authenticated` pour les fonctions internes) ;
  - les gardes autorisent en positif (`IF (autorisé) IS NOT TRUE THEN refuser`) ;
  - `auth.uid()` NULL est refusé d'abord ;
  - toute lecture d'appareil ou de client est bornée à `p_org_id`.
- Seule la couche **commune** porte des cibles (tranche 1). La recherche par cibles ne lit que `rag_documents.couche = 'commune'`.
- Pas de régression : les documents trouvés aujourd'hui par le filtre d'appareil (`public.majordhome_equipment_model_documents`, dossier du client) le restent. Les cibles ne font qu'ajouter.
- `rag_rechercher` garde sa signature (dix paramètres) et ses droits (`REVOKE … FROM PUBLIC, anon` ; `GRANT … TO authenticated, service_role`). Elle est recréée à partir de sa définition ACTUELLE (`20261201_2`), en ne changeant que ce que dit la tâche 2.
- Rien en production sans le oui d'Eric, un geste à la fois. On ne lance jamais `snapshot.mjs`. On ne lit jamais une table entière en production d'un coup.
- Clé de nom : `majordhome.ref_cle_nom` (SQL) ≡ `cleNom` (JS). On ne recopie jamais une normalisation.
- Interface et messages en français, messages courts ; commits en français terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Document de marque seule** (« manuel technicien Edilkamin », cible `marque` seulement). Il ne doit ressortir que s'il n'a aucune cible plus précise. Sinon toute question Edilkamin ramènerait tous les documents de la marque.
2. **Document d'un autre modèle qui partage une carte** (notice LODI : cible `modele lodi` + `electronique micronova`). Il ne doit PAS ressortir pour un poêle Micronova d'un autre modèle. C'est l'échec actuel du banc (une autre notice remonte).
3. **Numéro de série inconnu ou illisible** (« SN 3917474 », « 3 917 474 », « N° 12/45 », vide). Lisible : les plages filtrent. Inconnu : toutes les cartes possibles, et le modèle l'apprend.
4. **Appareil saisi en texte libre non reconnu** (« KELLY 9kW », « ANIA  2023 », marque « Edilkamin  » avec espace). Rien de faux ne doit être rattaché, et le comportement d'aujourd'hui doit être inchangé.
5. **Étanchéité** : un client ou un modèle d'une autre organisation passé à `rag_rechercher` ou à `rag_cibles_question` ne rend rien et ne révèle rien (refus `non_autorise` ou ensemble vide).

## Décisions prises en écrivant ce plan (à confirmer par Eric)

- **Le pont appareil → référence se lit sur la fiche modèle, sinon sur le texte de l'appareil.** Aucun des 36 appareils Edilkamin de Mayer n'a de fiche modèle (`equipments.equipment_model_id` vide, mesuré le 2026-12-05) : marque et modèle n'y sont que du texte (« Blade », « IRIS+ », « Bild AT »). On prend donc `equipment_models.ref_modele` s'il existe. À défaut, on résout `equipments.brand` + `equipments.model` par les alias de la référence, **au moment de la lecture, sans rien stocker**. Une résolution ambiguë (deux cibles) ne rattache rien. La spec § 5.1 posait la fiche modèle comme « seul pont ». Ici le second pont n'écrit rien et reste une liste fermée.
- **Le plus précis l'emporte** dans l'appariement d'un document (Review Focus 1 et 2, règle de la tâche 1).
- **Une cible « à valider » élargit seulement quand rien n'est trouvé** : `rag_rechercher` fait un second passage, si le premier ne rend rien, avec les documents dont la cible est à valider.
- Hors de cette tranche :
  - la fenêtre « Trouver la pièce ou la panne » (`ia-notice` ne passe pas par `rag_rechercher`) ;
  - le choix manuel d'une référence pour un appareil (RPC et écran) ;
  - « Demander sur ce modèle » pour un modèle sans fiche ;
  - les concepts (tranche 3).

---

### Task 1 : Résolution de l'appareil et documents par cibles (migration `20261209_1`)

**Files:**
- Create: `supabase/migrations/20261209_1_recherche_par_cibles.sql`
- Create: `scripts/migration-rehearsal/assert-recherche-par-cibles.sql`
- Create: `scripts/documents/essai-20261209-cibles.sql` (mêmes blocs `DO`, sans `BEGIN` / `ROLLBACK`, terminés par `RAISE EXCEPTION 'ESSAI_OK'` : la forme qu'attend `essai-en-prod.mjs`)

**Interfaces:**
- Consumes (tranche 1) :
  - tables `ref_marques`, `ref_modeles` (`famille`, `est_famille`), `ref_modele_electroniques`, `ref_modele_composants`, `ref_alias`, `rag_document_cibles` (`statut`, `serie_min`, `serie_max`) ;
  - colonne `equipment_models.ref_modele` ;
  - fonction `majordhome.ref_cle_nom(text)`.
- Produces :
  - `majordhome.serie_numerique(p_texte text) RETURNS bigint` (IMMUTABLE) ;
  - `majordhome.ref_modele_de_texte(p_marque text, p_modele text) RETURNS text` (STABLE) ;
  - `majordhome.rag_cibles_appareil(p_ref text, p_serie bigint) RETURNS TABLE (nature text, cible text)` (STABLE) ;
  - `majordhome.rag_documents_par_cibles(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid, p_statuts text[]) RETURNS uuid[]` (SECURITY DEFINER, interne) ;
  - `public.rag_cibles_question(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid) RETURNS jsonb` (SECURITY DEFINER, `authenticated`).

Règles de chaque fonction :
- `serie_numerique` retire espaces, points et tirets. Elle rend le nombre si ce qui reste est fait de lettres facultatives, puis 1 à 18 chiffres, puis de lettres facultatives. Sinon elle rend NULL.
- `ref_modele_de_texte` :
  - marque : unique `ref_marques.cle` égale à `replace(ref_cle_nom(p_marque), ' ', '_')`, ou cible d'un alias de nature `marque` dont `texte_cle = ref_cle_nom(p_marque)` ;
  - modèle : union des cibles d'alias de nature `modele` ou `famille` de `texte_cle = ref_cle_nom(p_modele)` dont le `ref_modeles.marque` est cette marque, et des `ref_modeles` de cette marque dont `ref_cle_nom(libelle) = ref_cle_nom(p_modele)` ;
  - elle rend la cible si l'union en compte exactement une, sinon NULL.
- `rag_cibles_appareil` rend :
  - la référence elle-même (`modele` ou `famille` selon `est_famille`) ;
  - sa famille si c'est un modèle ;
  - ses modèles si c'est une famille ;
  - la marque ;
  - les électroniques et composants liés à ces modèles. Une plage de série ne les écarte que si `p_serie` est connu et hors de la plage.
- `rag_documents_par_cibles` rend les documents de la couche commune qui ont au moins une cible de statut dans `p_statuts` et dont le niveau le plus précis porté répond à l'appareil :
  - le document a une cible `modele` ou `famille` (de ces statuts) : il répond si l'une d'elles est dans l'ensemble ;
  - sinon, il a une cible `electronique` ou `composant` : il répond si l'une est dans l'ensemble ;
  - sinon : il répond si sa marque est dans l'ensemble.

  À chaque niveau, une cible avec plage de série ne répond que si la série de l'appareil est inconnue ou dans la plage. Les appareils lus sont ceux de `p_equipment_model_id` (fiche de `p_org_id`, série inconnue) ou de `p_client_id` (appareils du client de `p_org_id`) : `coalesce(fiche.ref_modele, ref_modele_de_texte(e.brand, e.model))`, `serie_numerique(e.serial_number)`.
- `rag_cibles_question` :
  - gardes de `rag_rechercher` (uid, membre actif, droit `dossier` si client) ;
  - rend `{ "appareils": [ { "libelle", "ref_modele", "ref_libelle", "reconnu", "serie_connue", "cartes": [libellés], "cartes_incertaines" } ] }` ;
  - `cartes_incertaines` = plus d'une carte possible pour l'appareil, après filtre de série ;
  - un appareil sans marque ni modèle n'est pas rendu.

- [ ] **Step 1 : écrire les assertions** `assert-recherche-par-cibles.sql` (`BEGIN` … `ROLLBACK`, un `DO` par groupe, `RAISE EXCEPTION` sur écart). Fixture :
  - une marque `tm` ;
  - une famille `tm_bild` et ses modèles `tm_bild_at`, `tm_bild_phx` ;
  - un modèle `tm_lodi` ;
  - des cartes `tm_mind`, `tm_phx`, `tm_micro`, avec les liens `tm_bild_at` ↔ `tm_mind` (série 1 à 1000), `tm_bild_at` ↔ `tm_phx` (série 1001 et plus), `tm_lodi` ↔ `tm_micro` ;
  - des alias « BILD AT » → modèle `tm_bild_at` et « BILD » → famille `tm_bild` ;
  - des documents communs D1 (`modele tm_bild_at`), D2 (`electronique tm_mind`), D3 (`marque tm` seule), D4 (`modele tm_lodi` + `electronique tm_micro`), D5 (`famille tm_bild`), D6 (`electronique tm_phx`, statut `a_valider`) ;
  - deux organisations, chacune avec un client et un appareil.

  Assertions (chacune nommée) :
  1. `serie_numerique('SN 3 917.474')` = 3917474 ; `('12/45')` NULL ; `('')` NULL.
  2. `ref_modele_de_texte('TM ', 'Bild AT')` → `tm_bild_at` (espace de fin et casse ignorés) ; texte ambigu → NULL ; marque inconnue → NULL.
  3. Appareil « Bild AT » série 500 : documents D1, D2, D5, D3 (marque seule) ; jamais D4 (Review Focus 2) ; jamais D6 avec `ARRAY['posee']`.
  4. Même appareil, série 1500 : D2 absent. Série inconnue : D2 présent.
  5. Appareil « Lodi » : D4 et D3 ; jamais D1 ni D2.
  6. `ARRAY['posee','a_valider']` : D6 apparaît pour « Bild AT » sans série.
  7. Client de l'autre organisation passé avec `p_org_id` Mayer → tableau vide.
  8. `rag_cibles_question` au jeton d'un membre (`set_config('request.jwt.claims', …)` + `SET LOCAL ROLE authenticated`) : appareil « Bild AT » sans série → `cartes_incertaines` vrai, deux cartes. Membre de l'autre org → refus `42501`.
  9. Droits : `has_function_privilege('anon', …)` faux pour les cinq fonctions ; `authenticated` n'exécute ni `rag_documents_par_cibles` ni `ref_modele_de_texte`.

- [ ] **Step 2 : jouer les assertions sur le harnais et constater l'échec** (fonctions absentes).
  Run : `node scripts/migration-rehearsal/run.mjs` avec la chaîne RAG de la tranche 1 (`20261130_2` → `20261207_3`, voir le rapport de la tâche 2 de la tranche 1 dans le plan), puis `--migration supabase/migrations/20261209_1_recherche_par_cibles.sql --assert scripts/migration-rehearsal/assert-recherche-par-cibles.sql`.
  Expected : FAIL sur la première fonction absente.

- [ ] **Step 3 : écrire la migration** avec :
  - les cinq fonctions ;
  - `SET search_path = majordhome, core, public` sur les fonctions DEFINER ;
  - les REVOKE et GRANT ;
  - les commentaires ;
  - une note de retour arrière (les `DROP FUNCTION` dans l'ordre inverse).

- [ ] **Step 4 : rejouer** : toutes les assertions passent. Rejouer aussi `assert-reference-commune.sql`, `assert-rag-identification.sql` et `assert-ref-candidats.sql` : ils restent verts.

- [ ] **Step 5 : écrire `essai-20261209-cibles.sql`** (copie des blocs `DO` des assertions, terminée par `ESSAI_OK`) et vérifier par `diff` que seuls `BEGIN`, `ROLLBACK` et la ligne finale diffèrent.

- [ ] **Step 6 : commit** `feat(documents): documents d'un appareil par ses cibles (20261209_1)`.

### Task 2 : `rag_rechercher` suit les cibles (migration `20261209_2`)

**Files:**
- Create: `supabase/migrations/20261209_2_rag_rechercher_par_cibles.sql`
- Create: `scripts/documents/assert-rag-recherche-cibles.sql` (sans `BEGIN` / `ROLLBACK` : `essai-en-prod.mjs` enveloppe ; se termine par `RAISE EXCEPTION 'ESSAI_OK'`, comme `assert-rag-recherche.sql`)

**Interfaces:**
- Consumes : `majordhome.rag_documents_par_cibles` (tâche 1).
- Produces : `public.rag_rechercher`, même signature, mêmes colonnes, même provenance.

Les changements, et rien d'autre, par rapport à la définition de `20261201_2` :
- dans le bloc `IF v_filtre`, `v_docs` reçoit en plus `majordhome.rag_documents_par_cibles(p_org_id, p_client_id, p_equipment_model_id, ARRAY['posee'])` (union, sans doublon) ;
- après le `RETURN QUERY EXECUTE`, `IF v_filtre AND NOT FOUND`, `v_docs` reçoit en plus les documents de `ARRAY['a_valider']`. Si cela ajoute au moins un document, la même requête est rejouée une fois ;
- le commentaire de la fonction le dit.

- [ ] **Step 1 : écrire `assert-rag-recherche-cibles.sql`** (en production, données créées dans la transaction : marque et modèles d'essai, deux documents communs avec passages et vecteurs, appareil d'un client de Mayer). Il vérifie :
  - (a) un document d'essai visé par cible sort pour le client et pas sans filtre d'appareil ;
  - (b) le document d'un autre modèle partageant la carte ne sort pas ;
  - (c) le second passage `a_valider` ne joue que si le premier est vide ;
  - (d) les documents rendus aujourd'hui pour le client restent rendus (comparaison avant / après sur un client réel de Mayer, en lecture seule, borné) ;
  - (e) un membre d'une autre organisation reste refusé.

- [ ] **Step 2 : écrire la migration**, puis relire le diff contre `20261201_2` : seules les lignes listées ci-dessus changent (`diff` des deux corps dans le rapport de tâche).

- [ ] **Step 3 : pas de preuve locale possible** (pgvector absent du harnais) : le rapport de tâche contient le `diff` des deux corps de fonction ; la preuve d'exécution est l'essai annulé en production (mise en service, étape 2).

- [ ] **Step 4 : commit** `feat(documents): rag_rechercher suit les cibles d'un appareil (20261209_2)`.

### Task 3 : Le modèle apprend l'état des appareils (`documents-repondre`)

**Files:**
- Modify: `src/lib/documents/reponseQuestion.js`
- Modify: `supabase/functions/documents-repondre/index.ts`
- Test: `scripts/documents/reponse-question.test.mjs`

**Interfaces:**
- Consumes : `public.rag_cibles_question` (tâche 1).
- Produces :
  - `phraseAppareils(etat: { appareils: Array<{ libelle: string, reconnu: boolean, ref_libelle: string|null, serie_connue: boolean, cartes: string[], cartes_incertaines: boolean }> } | null) → string`. Elle rend une ligne par appareil, et une chaîne vide si rien n'est à dire.
  - `construireConsigneQuestion({ …, appareils? })`. Le paramètre `appareils` est cette chaîne, ajoutée en bloc « Appareils » juste avant la question quand elle n'est pas vide.

Lignes rendues :
- appareil reconnu, carte sûre : `« <libelle> » = <ref_libelle>, carte <carte>.` ;
- carte incertaine : `« <libelle> » = <ref_libelle> : carte <a> ou <b>, numéro de série inconnu. Si la réponse dépend de la carte, dis-le.` (« numéro de série inconnu » seulement si `serie_connue` est faux) ;
- non reconnu : `« <libelle> » : modèle non reconnu dans la référence, ses documents peuvent manquer.`

- [ ] **Step 1 : tests** (`node --test scripts/documents/reponse-question.test.mjs`) :
  - les trois formes de ligne ;
  - `phraseAppareils(null)` et `{ appareils: [] }` rendent `''` ;
  - `construireConsigneQuestion` sans `appareils` rend exactement les mêmes blocs qu'avant (comparaison profonde avec la sortie actuelle) ;
  - avec : un bloc « Appareils » avant « Question : ».
- [ ] **Step 2 : constater l'échec, implémenter, constater le succès.**
- [ ] **Step 3 : edge** : dans l'action `demander`, après la recherche, `user.rpc('rag_cibles_question', { p_org_id, p_client_id, p_equipment_model_id })` est appelée au jeton de la personne. Une erreur est journalisée (`code` seul) et la réponse continue sans bloc, jamais avec une erreur rendue.
- [ ] **Step 4 :** `npm run sync:tournee-engine` ; `deno check --node-modules-dir=none supabase/functions/documents-repondre/index.ts` ; `npm run audit:documents`.
- [ ] **Step 5 : commit** `feat(documents): la réponse sait si la carte d'un appareil est incertaine`.

### Task 4 : Banc et mesure sur le parc

**Files:**
- Modify: `scripts/documents/banc-recherche.mjs`, `scripts/documents/banc-recherche-regles.mjs`, `scripts/documents/banc-recherche.test.mjs`
- Modify: `scripts/documents/data/banc-recherche.json`
- Create: `scripts/documents/mesure-cibles-parc.mjs`

**Interfaces:**
- Produces :
  - `sqlRecherche({ …, clientId })`, qui passe `p_client_id` (identifiant contrôlé comme les autres) ;
  - une question du banc peut porter `"appareil": { "marque": "EDILKAMIN", "modele": "Blade" }` au lieu de `equipment_model_id`.

Règles :
- **Résolution de `appareil` par le banc**, en lecture seule, une requête bornée par question : premier client de l'organisation (ordre par `id`) qui a un appareil de cette marque et de ce modèle (`ref_cle_nom` des deux côtés). Aucun identifiant de client n'entre dans le dépôt.
- **Nouvelles questions**, attendus vides et `valide_par_eric: false` : à poser par Eric après le chargement d'Edilkamin.
  - « Blade, alarme A03 » ;
  - « codes erreur du Tiny » ;
  - « appairer la radiocommande d'une Lou » ;
  - « nettoyage du brasier d'une Kelly » ;
  - « vue éclatée Iris+ ».
- **`mesure-cibles-parc.mjs --env .env.local [--org <core>] [--marque edilkamin]`** passe par l'API de management, en lecture seule, par pages de 500 appareils au plus. Pour chaque couple marque / modèle saisi : nombre d'appareils, référence résolue (ou « non reconnu »), nombre de documents par cibles posées. Le rapport va dans `scripts/documents/out/` (dossier gitignoré).

- [ ] **Step 1 : tests du banc** :
  - `sqlRecherche` avec `clientId` invalide refusé, valide présent dans la requête ;
  - une question à `appareil` sans `equipment_model_id` passe la validation du jeu ;
  - le jeu actuel est inchangé.
- [ ] **Step 2 : implémenter**, puis `node --test scripts/documents/banc-recherche.test.mjs` et `node scripts/documents/banc-recherche.mjs --dry-run` (liste les nouvelles questions, aucun appel).
- [ ] **Step 3 : écrire `mesure-cibles-parc.mjs`** et vérifier `--help` / l'absence de jeton refusée proprement. **Ne pas le lancer en production** : il dépend des migrations (mise en service).
- [ ] **Step 4 : commit** `feat(documents): banc et mesure de la recherche par cibles`.

### Task 5 : Documentation et contrôle d'ensemble

**Files:**
- Modify: `CLAUDE.md` (section « Étiquetage des documents et référence commune » : sous-section « Tranche 2 »)

- [ ] **Step 1 :** écrire la règle d'appariement (le plus précis l'emporte), le pont appareil → référence (fiche, sinon texte, rien de stocké), le second passage « à valider », ce qui est hors tranche, et l'état (« codé, rien en production »).
- [ ] **Step 2 :** `npm run audit:quality` et `npm run build` : sortie 0.
- [ ] **Step 3 : commit** `docs(documents): tranche 2 de l'étiquetage dans CLAUDE.md`.

---

## Mise en service (gestes d'Eric, un oui par geste — hors exécution du plan)

Préalable : la tranche 1 en production (migrations `20261207_1` à `_3`, edges, référence Invicta puis Edilkamin chargée, documents identifiés).

0. **Avant les deux essais**, noter `md5(prosrc)` de `public.documents_question_etat_client` et `public.rag_documents_appareils` (et de `public.rag_rechercher`) : `20261209_1` recrée les deux premières dans la transaction de l'essai ; après chaque essai, les mêmes empreintes prouvent l'annulation.
1. **Essai annulé de `20261209_1` en production** :
   `node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents_par_cibles,public.rag_cibles_question supabase/migrations/20261209_1_recherche_par_cibles.sql scripts/documents/essai-20261209-cibles.sql`.
2. **Essai annulé de `20261209_2`**, avec `_1` dans la même requête :
   `node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents_par_cibles supabase/migrations/20261209_1_recherche_par_cibles.sql supabase/migrations/20261209_2_rag_rechercher_par_cibles.sql scripts/documents/assert-rag-recherche-cibles.sql`.
3. **Appliquer `20261209_1` puis `_2`** et les inscrire au registre. Ajouter ensuite `serie_numerique`, `ref_modele_de_texte`, `rag_cibles_appareil`, `rag_cible_niveau`, `rag_documents_cibles_par_appareil`, `rag_documents_par_cibles` et `rag_cibles_question` à `FUNCTIONS` de `snapshot.mjs`, avec les mêmes réserves que la tranche 1 (section « Reporté » de son plan).
4. **Déployer `documents-repondre`** (`documents-rechercher` n'a rien à redéployer).
5. **Lancer `mesure-cibles-parc.mjs`** sur Mayer, puis relire avec Eric les appareils « non reconnus » : chacun devient un alias à ajouter à la référence, rechargée par Baikal. **Lire d'abord la section « Documents communs de marque seule » du rapport, avant d'aller plus loin** : seuls une procédure, un bulletin ou une fiche technique y répondent par la marque (liste d'admission de `20261209_1`, décision d'Eric du 2026-12-05) ; toute notice ou vue éclatée qui y figure c'est que son modèle manque à la référence, il faut des alias (ou le modèle) avant le banc et la recette.
6. **Banc** : Eric pose les attendus des nouvelles questions. Le banc complet (`banc-recherche.mjs`, avec et sans `--sans-filtre`) doit faire au moins 18 / 20 avec filtre, comme le 2026-11-30, et mieux sur les questions d'électronique.
7. **Recette dans le navigateur** (skill `recette-navigateur`) : « Demander à la documentation » sur la fiche d'un client Edilkamin de Mayer.
