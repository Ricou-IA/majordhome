# Socle IA et notice lue en entier en SAV — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** un socle IA commun (palier, interrupteur, crédits, journal) et la fenêtre « Trouver la pièce ou la panne » qui interroge la notice de l'appareil en entier et pose la pièce trouvée sur la carte SAV.

**Architecture :** règles pures dans `src/lib/ia/` (testées par `node --test`, copiées pour Deno par `sync:tournee-engine`) ; écritures par RPC `service_role` seulement ; une edge `ia-notice` (préparation du texte d'un document, question) ; écran React qui réutilise la nomenclature, les pièces identifiées et le lecteur de documents existants. Tout est additif et invisible tant que le module `ia_service` est éteint.

**Tech Stack :** React 18 + Vite, TanStack Query v5, Supabase (Postgres 17, RLS, pgvector inutilisé ici), edges Deno, API Anthropic (Messages, outil à schéma strict, mise en cache), `unpdf` (texte des PDF en Deno).

**Spec :** `docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md` (lire en entier avant toute tâche).

## Global Constraints

- Toute RPC SECURITY DEFINER : `REVOKE EXECUTE … FROM PUBLIC, anon` (et `authenticated` si elle reçoit `org_id`) ; garde positive `IF (autorisé) IS NOT TRUE THEN RAISE` ; `SET search_path = majordhome, public`.
- Toute table `majordhome.*` : RLS dès la création ; vue `public.majordhome_*` en `WITH (security_invoker=true)`, `REVOKE ALL … FROM PUBLIC, anon`, `GRANT SELECT ON majordhome.<table> TO service_role`.
- Toute migration se répète sur `scripts/migration-rehearsal/` avec un `assert-*.sql` avant application ; application, déploiement d'edge et `sync` + redéploiement de `baikal-admin` **seulement sur le oui d'Eric**.
- Module pur = aucun import React, Supabase ou alias `@` ; imports relatifs ; JSDoc sur tout export (Deno type-check lit les JSDoc).
- Hooks : clés de cache `iaKeys` dans `cacheKeys.js` avec `orgId` en premier ; `mutationFn` passe par `unwrapResult()` ; `enabled: !!orgId && …`.
- Rien d'une fiche client vers le modèle ; le texte saisi passe `controlerDemande(texte, client)` de `src/lib/assistantPieces.js`.
- Le journal `ia_usages` ne contient jamais le texte de la question ni la réponse.
- 1 crédit = 0,01 $ de coût réel, arrondi au crédit supérieur. Dotations provisoires : simple **300**, IA **5 000** par mois civil (heure de Paris), **une seule définition**.
- Lecture des fichiers dans NOTRE Storage (`product-documents`), jamais sur le site du fabricant.
- Interface en français, messages courts, une seule action `primary`, chargement en blocs gris (`ui/squelette.jsx`), pas de `window.confirm`.

## Review Focus

1. **Notice entièrement illisible et lecture par l'image en échec** : la question n'est jamais envoyée avec du charabia, aucun crédit n'est débité, la fenêtre propose la recherche web — test dans la Tâche 5 (`choisirMethode`) et la Tâche 8 (`etatPreparation`).
2. **Deux personnes posent une question au même moment sur un modèle jamais préparé** : une seule préparation par empreinte, la seconde attend — assertion SQL dans la Tâche 4 (`document_texte_prendre` refuse un second bail actif).
3. **Crédits épuisés entre l'affichage et le clic, ou réservation abandonnée** : refus propre `credits_epuises` sans RAISE, réservation de plus de 15 min ignorée du solde — assertions SQL de la Tâche 4.
4. **Référence proposée qui ne diffère de la nomenclature que par la casse, les espaces ou les tirets** : la pièce est « trouvée » — test de `verifierReponse` dans la Tâche 6 (normalisation par `cle()` de `src/lib/catalogue/nomenclature.js`).
5. **Question qui cite le nom ou le téléphone du client** : refus `donnee_client` avant toute réservation — test du garde dans la Tâche 7 (`ordreDesGardes`).

---

### Task 1 : Fermer l'écriture de `settings.modules` par `org_update_settings`

**Files :**
- Create : `supabase/migrations/20261130_1_org_settings_cle_reservee.sql`
- Create : `scripts/migration-rehearsal/assert-org-settings-cle-reservee.sql`

**Interfaces :**
- Produces : `public.org_update_settings(p_org_id uuid, p_patch jsonb) RETURNS jsonb` inchangée en signature ; nouveau refus `RAISE EXCEPTION 'cle_reservee' USING ERRCODE = '42501'` quand `p_patch ? 'modules'` ET `p_patch->'modules' IS DISTINCT FROM settings->'modules'`.

- [ ] **Step 1 : écrire l'assertion** — `assert-org-settings-cle-reservee.sql` : sous `set_config('request.jwt.claims', '{"sub":"<org_admin de la fixture>"}', true)` + `SET LOCAL ROLE authenticated`, (a) un patch `{"brand_name":"X"}` passe ; (b) un patch `{"modules": {...modules actuels}}` identique passe ; (c) un patch `{"modules": {"ia": true}}` lève `cle_reservee` ; (d) `has_function_privilege('anon', 'public.org_update_settings(uuid,jsonb)', 'EXECUTE')` est faux.
- [ ] **Step 2 : lancer l'assertion sur le harnais** (README de `scripts/migration-rehearsal/`) — attendu : échec en (c).
- [ ] **Step 3 : écrire la migration** — `CREATE OR REPLACE FUNCTION` qui reprend le corps actuel (lu en prod le 2026-11-28 : contrôle membre, contrôle org_admin, fusion `||`, `P0002`) et ajoute le refus avant l'`UPDATE` ; `REVOKE EXECUTE … FROM PUBLIC, anon` ; `GRANT EXECUTE … TO authenticated`.
- [ ] **Step 4 : relancer l'assertion** — attendu : PASS (a) à (d).
- [ ] **Step 5 : commit** — `git commit -m "fix(securite): org_update_settings refuse de changer settings.modules" -- <les deux fichiers>`.

### Task 2 : Palier, interrupteur et droit dans les registres

**Files :**
- Modify : `src/lib/modules.js` (groupe de tuiles + `CATALOGUE`)
- Modify : `src/lib/permissionsRegistry.js:104-108` (libellé de `assistant_pieces`)
- Modify : `scripts/modules.test.mjs`

**Interfaces :**
- Produces : clés de module `ia` (« Version IA », `parDefaut: false`, `sansReglage: true`) et `ia_service` (« Fonctions IA, mise en service », `parDefaut: false`, `accueil: null`) ; groupe de tuiles `ia_service` avec la tuile `{ key: 'ia', title: "Utilisation de l'IA", description: 'Crédits du mois, consommation par usage et par personne', icon: 'Sparkles', href: '/settings/ia', adminOnly: true }` ; route `settings/ia` dans `ROUTES_PAR_MODULE.ia_service`. Libellé de `assistant_pieces` : « Recherche de pièces et pannes ».

- [ ] **Step 1 : test** — dans `modules.test.mjs` : `moduleActif({}, 'ia') === false`, `moduleActif({}, 'ia_service') === false`, `moduleActif({ modules: { ia_service: true } }, 'ia_service') === true`, la tuile `ia` existe et son `href` est dans `ROUTES_PAR_MODULE.ia_service`, l'icône `Sparkles` figure dans `ICONS` de `pages/Settings.jsx`.
- [ ] **Step 2 : lancer** `node --test scripts/modules.test.mjs` — attendu : FAIL.
- [ ] **Step 3 : modifier** les deux registres et ajouter `Sparkles` à `ICONS` de `src/apps/artisan/pages/Settings.jsx`.
- [ ] **Step 4 : lancer** `node --test scripts/modules.test.mjs` puis `node scripts/verify-permissions-registry.mjs` — attendu : PASS.
- [ ] **Step 5 : commit.** Noter dans le message : « sync:tournee-engine + redéploiement de baikal-admin à faire sur le oui d'Eric ».

### Task 3 : Règles des crédits

**Files :**
- Create : `src/lib/ia/credits.js`
- Create : `scripts/ia/credits.test.mjs`
- Modify : `scripts/sync-tournee-engine.mjs` (liste `IA = ['credits', 'lisibilite', 'reponseNotice', 'codes']`, cible `supabase/functions/_shared/ia/`)
- Modify : `package.json` (`audit:quality` : ajouter `scripts/ia/*.test.mjs` un par un)

**Interfaces :**
- Produces :
  - `VALEUR_CREDIT_USD = 0.01`, `DOTATIONS = Object.freeze({ simple: 300, ia: 5000 })`, `DUREE_RESERVATION_MIN = 15`
  - `USAGES = Object.freeze({ question_notice: { libelle: 'Question à la notice', estimation: 3, modele: 'claude-haiku-5-5' }, recherche_web: { libelle: 'Recherche sur le web', estimation: 45, modele: null }, preparation_document: { libelle: 'Préparation d’un document', estimation: 0, modele: 'claude-sonnet-5-5' } })`
  - `TARIFS_MODELES` : `{ [modele]: { entree, sortie, cacheEcriture, cacheLecture } }` en $ par million de jetons
  - `palierDe(settings) -> 'simple' | 'ia'` (via `moduleActif(settings, 'ia')`, import relatif de `../modules.js`)
  - `creditsDepuisCout(usd: number) -> number` (`Math.ceil(usd / VALEUR_CREDIT_USD - 1e-9)`, jamais négatif, `NaN` → 0)
  - `coutUsd(modele: string, usage: { input_tokens, output_tokens, cache_creation_input_tokens?, cache_read_input_tokens? }) -> number | null` (`null` si le modèle n'est pas dans `TARIFS_MODELES`)
  - `moisParis(date: Date) -> { debut: string, fin: string }` (ISO UTC des bornes du mois civil à l'heure de Paris)
  - `soldeAffiche(dotation, consomme) -> { restant, part }` (`restant` jamais négatif, `part` entre 0 et 1)

- [ ] **Step 1 : tests** — `creditsDepuisCout(0.0249) === 3`, `creditsDepuisCout(0.03) === 3`, `creditsDepuisCout(0) === 0`, `creditsDepuisCout(-1) === 0` ; `palierDe({})` = `'simple'`, `palierDe({ modules: { ia: true } })` = `'ia'` ; `moisParis(new Date('2026-03-31T22:30:00Z'))` donne le mois d'avril (`debut` = `'2026-03-31T22:00:00.000Z'`) ; `moisParis(new Date('2026-11-28T12:00:00Z')).debut === '2026-10-31T23:00:00.000Z'` ; `coutUsd('inconnu', {...}) === null` ; chaque clé de `USAGES` dont `modele` n'est pas nul a son entrée dans `TARIFS_MODELES` ; `soldeAffiche(300, 320).restant === 0`.
- [ ] **Step 2 : lancer** `node --test scripts/ia/credits.test.mjs` — attendu : FAIL.
- [ ] **Step 3 : relever les tarifs** de `claude-haiku-5-5` et `claude-sonnet-5-5` sur la page de tarifs officielle d'Anthropic (charger le skill `claude-api`) et les écrire dans `TARIFS_MODELES` avec la date du relevé en commentaire. Ne pas deviner.
- [ ] **Step 4 : implémenter** `src/lib/ia/credits.js` (`moisParis` par `Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' })`, pas de bibliothèque).
- [ ] **Step 5 : lancer** le test, `npm run sync:tournee-engine`, `node --test scripts/tournee/sync-engine.test.mjs` — attendu : PASS.
- [ ] **Step 6 : commit.**

### Task 4 : Tables et RPC du socle

**Files :**
- Create : `supabase/migrations/20261130_2_socle_ia.sql`
- Create : `scripts/migration-rehearsal/assert-socle-ia.sql`
- Modify : `scripts/migration-rehearsal/snapshot.mjs` (ajouter les nouvelles fonctions à `FUNCTIONS` seulement si le harnais l'exige)

**Interfaces :**
- Produces (tables) :
  - `majordhome.ia_usages` (id uuid, org_id uuid NOT NULL → `core.organizations`, user_id uuid, usage text NOT NULL, statut text CHECK IN (`reservee`,`reglee`,`annulee`), credits_reserves int NOT NULL, credits_reels int, cout_usd numeric(10,5), fournisseur text, modele text, jetons jsonb, duree_ms int, intervention_id uuid, equipment_id uuid, equipment_model_id uuid, code_erreur text, created_at timestamptz DEFAULT now(), regle_at timestamptz). Index (org_id, created_at). RLS : SELECT org_admin de l'org ; aucune policy d'écriture.
  - `majordhome.document_textes` (id uuid, empreinte text NOT NULL, portee text CHECK IN (`commun`,`organisation`), org_id uuid NULL, nb_pages int, methode text CHECK IN (`texte`,`decalage`,`lecture_image`), qualite jsonb, pages jsonb NOT NULL DEFAULT '[]', statut text CHECK IN (`en_cours`,`pret`,`echec`), erreur text, bail_jusqu_a timestamptz, prepare_at timestamptz). Unique (empreinte, portee, coalesce(org_id, '00000000-0000-0000-0000-000000000000')). CHECK `(portee = 'commun') = (org_id IS NULL)`. RLS : SELECT par tout `authenticated` si commun, par les membres sinon.
  - `majordhome.notice_questions` (id uuid, org_id uuid NOT NULL, equipment_id uuid NOT NULL, equipment_model_id uuid NOT NULL, intervention_id uuid NULL, demande text NOT NULL, reponse jsonb NOT NULL, ia_usage_id uuid, created_by uuid, created_at timestamptz). RLS : SELECT membres de l'org.
  - Colonne `ia_usage_id uuid NULL` sur `majordhome.assistant_recherches`.
- Produces (RPC, toutes `service_role` seul) :
  - `ia_credit_reserver(p_org_id uuid, p_user_id uuid, p_usage text, p_credits_max int, p_dotation int, p_objet jsonb) RETURNS jsonb` → `{ ok: true, id, solde }` ou `{ ok: false, code: 'credits_epuises', solde }` ; `pg_advisory_xact_lock(hashtext('ia:' || p_org_id))` ; solde = `p_dotation − Σ credits_reels (reglee du mois de Paris) − Σ credits_reserves (reservee de moins de 15 min)`.
  - `ia_credit_regler(p_id uuid, p_credits_reels int, p_details jsonb) RETURNS jsonb` → règle (crédits plafonnés à la réserve), ou `p_credits_reels IS NULL` → `annulee` ; `p_details` porte `cout_usd`, `fournisseur`, `modele`, `jetons`, `duree_ms`, `code_erreur`. Refus `deja_reglee` si la ligne n'est plus `reservee`.
  - `ia_usage_journaliser(p_org_id, p_user_id, p_usage, p_details jsonb) RETURNS uuid` (ligne directement `reglee` à 0 crédit, pour la préparation d'un document commun).
  - `document_texte_prendre(p_empreinte text, p_portee text, p_org_id uuid) RETURNS jsonb` → `{ etat: 'pret', id }` | `{ etat: 'pris', id, pages_faites }` (bail de 3 min posé) | `{ etat: 'occupe' }` (bail actif d'un autre) | `{ etat: 'echec', erreur }`.
  - `document_texte_avancer(p_id uuid, p_pages jsonb, p_methode text, p_qualite jsonb, p_nb_pages int, p_statut text, p_erreur text) RETURNS void` (ajoute les pages reçues, prolonge le bail tant que `en_cours`, le libère sinon).
  - `notice_question_ranger(p_org_id, p_equipment_id, p_equipment_model_id, p_intervention_id, p_demande, p_reponse jsonb, p_ia_usage_id, p_user_id) RETURNS uuid`.
- Produces (vues) : `public.majordhome_ia_usages`, `public.majordhome_notice_questions` (`security_invoker`).

- [ ] **Step 1 : assertions** — `assert-socle-ia.sql` : (a) réserver 250 sur une dotation de 300 → ok ; réserver 100 → `credits_epuises`, solde 50 ; (b) une réservation antidatée de 16 min ne compte plus ; (c) régler à 400 une réserve de 250 → `credits_reels = 250` ; (d) régler deux fois → `deja_reglee` ; (e) une ligne `reglee` du mois précédent (heure de Paris) ne compte pas ; (f) `document_texte_prendre` deux fois de suite sur la même empreinte → `pris` puis `occupe` ; après expiration du bail → `pris` ; (g) `has_function_privilege('anon'|'authenticated', …, 'EXECUTE')` faux pour les six RPC ; (h) sous le rôle d'un membre d'une autre org, 0 ligne de `ia_usages` et `notice_questions` de la fixture, mais les `document_textes` communs sont lisibles ; (i) un technicien de l'org ne lit pas `ia_usages`.
- [ ] **Step 2 : lancer sur le harnais** — attendu : FAIL (objets absents).
- [ ] **Step 3 : écrire la migration.**
- [ ] **Step 4 : relancer** — attendu : PASS (a) à (i).
- [ ] **Step 5 : commit.**

### Task 5 : Lisibilité d'un document

**Files :**
- Create : `src/lib/ia/lisibilite.js`
- Create : `scripts/ia/lisibilite.test.mjs`
- Create : `scripts/ia/data/pages-notices.json` (extraits courts relevés le 2026-11-28 : 3 pages de Datura et de Lodi 10 telles qu'extraites, 3 pages d'Antaya et d'Astana ; 500 caractères au plus par page)

**Interfaces :**
- Produces :
  - `SEUIL_LISIBLE = 0.08`, `SEUIL_DECALAGE = 0.15`
  - `partMotsFrancais(texte: string) -> number`
  - `decaler(texte: string) -> string` (+31 sur les points de code 0x21–0x5F, le reste inchangé)
  - `choisirMethode(pages: string[]) -> { methode: 'texte' | 'decalage' | 'lecture_image', pages: string[], qualite: { part: number, pagesVides: number } }`

- [ ] **Step 1 : tests** — `partMotsFrancais` des pages d'Antaya > 0.15 ; des pages de Datura === 0 ; `decaler('*OUSPEVDUJPO')` === `'Introduction'` ; `choisirMethode` d'Antaya → `texte` ; de Lodi 10 → `decalage` si la part décalée ≥ `SEUIL_DECALAGE`, sinon `lecture_image` (asserter la valeur effectivement obtenue sur l'extrait et la noter) ; des pages vides → `lecture_image` ; `choisirMethode([])` → `lecture_image`.
- [ ] **Step 2 : lancer** — attendu : FAIL.
- [ ] **Step 3 : implémenter** (lexique court de mots français fréquents et du métier, comme le script de mesure du 2026-11-28 ; découpage en mots sur les lettres accentuées comprises).
- [ ] **Step 4 : lancer** — attendu : PASS ; `npm run sync:tournee-engine`.
- [ ] **Step 5 : commit.**

### Task 6 : Consigne et vérification de la réponse

**Files :**
- Create : `src/lib/ia/codes.js` (codes d'erreur ↔ messages)
- Create : `src/lib/ia/reponseNotice.js`
- Create : `scripts/ia/reponse-notice.test.mjs`

**Interfaces :**
- Consumes : `cle(texte)` de `src/lib/catalogue/nomenclature.js`, importé par `../catalogue/nomenclature.js`. Ce module n'est pas encore copié pour Deno : ajouter `'nomenclature'` à la liste `CATALOGUE` de `scripts/sync-tournee-engine.mjs` après avoir vérifié qu'il est pur (aucun import d'alias) ; s'il ne l'est pas, recopier la seule normalisation dans `reponseNotice.js` et le noter.
- Produces :
  - `IA_CODES` (au moins `module_ferme`, `droit_requis`, `equipement_introuvable`, `sans_modele`, `sans_document`, `document_illisible`, `preparation_en_cours`, `demande_vide`, `demande_trop_longue`, `donnee_client`, `credits_epuises`, `ia_indisponible`, `reponse_illisible`, `action_inconnue`) et `messageIa(code) -> string` (une phrase courte à l'impératif ou au constat, aucun code brut affiché).
  - `OUTIL_REPONSE` : définition d'outil Anthropic (`name: 'repondre'`, `input_schema` strict, SANS type union) : `{ reponse: string, rien_trouve: boolean, citations: [{ document: integer, page: integer }], pieces: [{ reference: string, designation: string, pourquoi: string }], etapes: [string] }` — `document` = index (à partir de 1) du document dans la consigne.
  - `construireConsigneNotice({ appareil: { marque, nom, reference }, documents: [{ titre, pages: [{ page, texte }] }], nomenclature: [{ repere, reference, designation }], demande }) -> { system: string, blocs: Array }` — les documents dans un bloc marqué `cache_control: { type: 'ephemeral' }`, la nomenclature puis la demande après ; la consigne interdit d'inventer une référence et demande la page de chaque affirmation.
  - `verifierReponse(entree: unknown, { documents, nomenclature }) -> { ok: true, reponse, rienTrouve, citations, pieces: [{ reference, designation, pourquoi, statut: 'trouvee' | 'a_verifier', ligne: object | null }], etapes } | { ok: false, code: 'reponse_illisible', brut: string }`

- [ ] **Step 1 : tests** — une référence `'4 10 23 52'` face à la nomenclature `'41-02352'` → `trouvee` avec la `ligne` ; une référence absente → `a_verifier`, `ligne: null` ; une citation `{ document: 1, page: 99 }` pour un document de 10 pages → retirée ; `{ document: 3 }` alors qu'il y a 2 documents → retirée ; une entrée sans `reponse` → `{ ok: false, code: 'reponse_illisible' }` avec `brut` = le JSON reçu ; `construireConsigneNotice` ne contient aucun prix et place `cache_control` sur le bloc des documents ; chaque code de `IA_CODES` a un message non vide.
- [ ] **Step 2 : lancer** — attendu : FAIL.
- [ ] **Step 3 : implémenter** les deux modules.
- [ ] **Step 4 : lancer** — attendu : PASS ; `npm run sync:tournee-engine`.
- [ ] **Step 5 : commit.**

### Task 7 : Edge `ia-notice`

**Files :**
- Create : `supabase/functions/ia-notice/index.ts`
- Create : `supabase/functions/_shared/ia.ts`
- Create : `supabase/functions/ia-notice/gardes.js` (pur, testé) + `scripts/ia/gardes.test.mjs`
- Modify : `supabase/config.toml` (`[functions.ia-notice] verify_jwt = true`)

**Interfaces :**
- Consumes : Tâches 3 à 6 (`_shared/ia/*.js`), `requireOrgMembership`, `jsonResponse`, `buildCorsHeaders`, `sanitizeError` de `_shared/auth.ts`, `moduleActif` de `_shared/modules.js`, `controlerDemande` de `_shared/assistantPieces.js`.
- Produces :
  - `_shared/ia.ts` : `reserverCredits(admin, { orgId, userId, usage, creditsMax, settings, objet }) -> { ok, id?, code?, solde }`, `reglerCredits(admin, id, { modele, usage, dureeMs, codeErreur? })` (calcule `coutUsd` puis `creditsDepuisCout`, ou annule si `codeErreur`), `appelerClaude({ modele, system, blocs, outil, maxTokens }) -> { entree, usage, dureeMs }` (fetch `https://api.anthropic.com/v1/messages`, `tool_choice` forcé sur l'outil, délai 120 s, secret `ANTHROPIC_API_KEY`), `lirePdfTexte(octets) -> string[]` (via `unpdf`, une chaîne par page).
  - `gardes.js` : `ordreDesGardes({ moduleOuvert, droit, appareil, demande, client }) -> null | code` (ordre : `module_ferme`, `droit_requis`, `equipement_introuvable`, `sans_modele`, puis `controlerDemande`), `etatPreparation(documents) -> 'pret' | 'a_preparer' | 'en_cours' | 'echec'`.
  - Edge `ia-notice`, POST `{ org_id, action, … }`, réponses HTTP 200 `{ data, error: code | null }` :
    - `etat` `{ equipment_id }` → `{ palier, solde, estimation: USAGES.question_notice.estimation, documents: [{ id, titre, statut }], peutDemander }`
    - `preparer` `{ equipment_id, document_id }` → prépare ou poursuit UN document (jusqu'à 10 pages lues par l'image par appel) et rend `{ statut, pages_faites, nb_pages }` ; journalise par `ia_usage_journaliser` (commun) ou réserve / règle (organisation)
    - `demander` `{ equipment_id, intervention_id?, demande }` → exige tous les documents `pret` (sinon `preparation_en_cours`), réserve, appelle, vérifie, règle, range par `notice_question_ranger`, rend `{ question_id, reponse }`
    - `historique` `{ equipment_id }` → les 20 dernières questions de cet appareil
  - Préparation : lire l'objet dans `product-documents` (`storage_path` de `majordhome_equipment_model_documents`), sha256, `document_texte_prendre` (`commun` si `from_site`), `lirePdfTexte`, `choisirMethode` ; si `lecture_image`, envoyer le PDF à Claude (`USAGES.preparation_document.modele`, bloc `document` base64) en demandant la transcription des pages N à N+9 avec leurs numéros ; `document_texte_avancer`.

- [ ] **Step 1 : tests de `gardes.js`** — module fermé → `module_ferme` avant tout ; demande contenant le nom de famille du client → `donnee_client` ; appareil sans `equipment_model_id` → `sans_modele` ; `etatPreparation([{ statut: 'pret' }, { statut: 'en_cours' }])` = `'en_cours'` ; `etatPreparation([])` = `'a_preparer'`.
- [ ] **Step 2 : lancer** `node --test scripts/ia/gardes.test.mjs` — attendu : FAIL, puis implémenter `gardes.js`, puis PASS.
- [ ] **Step 3 : implémenter** `_shared/ia.ts` et `ia-notice/index.ts` : ordre dans `demander` = appartenance → module `ia_service` → `user_can(assistant_pieces, use)` au jeton de l'utilisateur → appareil de l'org → `ordreDesGardes` → documents prêts → réservation → appel → vérification → règlement (annulation si l'appel échoue ou si `reponse_illisible`) → rangement. Toute écriture lit son `{ error }`.
- [ ] **Step 4 : vérifier** `deno check supabase/functions/ia-notice/index.ts` — attendu : 0 erreur.
- [ ] **Step 5 : vérifier l'extraction** — script jetable hors dépôt qui appelle `lirePdfTexte` sur les 8 notices de la mesure du 2026-11-28 et compare `choisirMethode` aux résultats de PyMuPDF (3 illisibles, 5 lisibles) ; noter l'écart dans le message de commit.
- [ ] **Step 6 : commit** (déploiement plus tard, Tâche 12).

### Task 8 : Recherche web sur les crédits

**Files :**
- Modify : `supabase/functions/assistant-pieces/index.ts:150-160` (plafond) et le règlement à la clôture
- Modify : `supabase/functions/assistant-pieces-cron/index.ts` (règlement à la clôture par le cron)

**Interfaces :**
- Consumes : `reserverCredits`, `reglerCredits` (Tâche 7), `USAGES.recherche_web.estimation`.
- Produces : quand `moduleActif(settings, 'ia_service')`, `lancer` réserve à la place d'`increment_assistant_quota` et écrit `ia_usage_id` sur la ligne `assistant_recherches` ; la clôture (`suivre` ou cron) règle avec `creditsDepuisCout(usage.cost_usd)` et annule en échec. Sinon, comportement inchangé.

- [ ] **Step 1 : relire** les deux edges et repérer chaque point de clôture (terminée, échec, délai dépassé).
- [ ] **Step 2 : implémenter** les deux branches ; refus `credits_epuises` traduit par `messageErreurAssistant` (ajouter le code à `CODES` de `src/lib/assistantPieces.js` et son message, test dans `scripts/assistant-pieces.test.mjs`).
- [ ] **Step 3 : lancer** `node --test scripts/assistant-pieces.test.mjs`, `npm run sync:tournee-engine`, `deno check` des deux edges — attendu : PASS, 0 erreur.
- [ ] **Step 4 : commit.**

### Task 9 : Service, hooks et clés de cache

**Files :**
- Create : `src/shared/services/iaNotice.service.js`
- Create : `src/shared/hooks/useIaNotice.js`
- Modify : `src/shared/hooks/cacheKeys.js` (`iaKeys`)

**Interfaces :**
- Produces :
  - `iaKeys = { all: (orgId) => ['ia', orgId], etat: (orgId, equipmentId) => […], historique: (orgId, equipmentId) => […], consommation: (orgId, mois) => […] }`
  - `iaNoticeService.etat(orgId, equipmentId)`, `.preparer(orgId, equipmentId, documentId)`, `.demander(orgId, { equipmentId, interventionId, demande })`, `.historique(orgId, equipmentId)`, `.consommation(orgId, { debut, fin })` (lecture de `majordhome_ia_usages`, `.eq('org_id', orgId)`, `fetchAllPages`) — tous `{ data, error }` via `withErrorHandling`.
  - `useEtatNotice(equipmentId)`, `usePreparerNotice(equipmentId)` (boucle `preparer` document par document jusqu'à `pret` ou `echec`, expose `{ preparer, enCours, progression, erreur }`), `useDemanderNotice(equipmentId)`, `useHistoriqueNotice(equipmentId)`, `useConsommationIa(mois)`.

- [ ] **Step 1 : implémenter** (mêmes conventions que `assistantPieces.service.js` / `useAssistantPieces.js`).
- [ ] **Step 2 : vérifier** `npx vite build` et `npm run lint:errors` — attendu : succès.
- [ ] **Step 3 : vérifier la mesure de régression des mutations** de `CLAUDE.md` (aucune `mutationFn` sans `unwrap`) — attendu : seule `useGoogleCalendar` remonte.
- [ ] **Step 4 : commit.**

### Task 10 : Fenêtre « Trouver la pièce ou la panne »

**Files :**
- Create : `src/apps/artisan/components/assistant/TrouverPieceOuPanne.jsx` (bouton + fenêtre, `CalqueModal`)
- Create : `src/apps/artisan/components/assistant/EtageNotice.jsx`, `ReponseNotice.jsx`
- Create : `src/lib/ia/fenetrePieces.js` + `scripts/ia/fenetre-pieces.test.mjs`
- Modify : `src/apps/artisan/components/entretiens/SAVModelPartsSection.jsx`, `src/apps/artisan/components/equipements/EquipmentPartsSection.jsx` (afficher `TrouverPieceOuPanne` si `moduleActif(settings, 'ia_service')`, sinon `TrouverPieceButton` comme aujourd'hui)
- Modify : `src/apps/artisan/components/equipements/LecteurEnLigne.jsx` (prop `pageInitiale = 1`, transmise à `LecteurDocument`)

**Interfaces :**
- Consumes : hooks de la Tâche 9 ; `useEquipmentModelParts(modelId)` ; `chercherDansNomenclature` ; `PiecesCatalogueBloc` ; `useSavPieces(interventionId)` (`setQuantity` avec `photoPiece(ligne, { equipmentId, equipmentModelId }, 1)`) ; `selectionModifiable`, `peutIdentifierPieces` ; `PartsToSavDemand` ; `TrouverPieceModal` existant pour l'étage web ; `messageIa`.
- Produces : `fenetrePieces.js` — `etagesVisibles({ etatNotice, aRepondu }) -> { notice: boolean, web: boolean }` (web seulement si la notice a répondu ou est impossible : `sans_modele`, `sans_document`, `document_illisible`) ; `libellePrix(credits) -> string` (« ≈ 3 crédits ») ; `messageEpuise(palier) -> string` (simple : propose la version IA ; IA : « jusqu'au mois prochain »).

- [ ] **Step 1 : tests de `fenetrePieces.js`** — `etagesVisibles({ etatNotice: 'pret', aRepondu: false }).web === false` ; `aRepondu: true` → `web: true` ; `etatNotice: 'sans_modele'` → `notice: false, web: true` ; `libellePrix(1)` = « ≈ 1 crédit » ; `messageEpuise('simple')` mentionne la version IA.
- [ ] **Step 2 : lancer**, implémenter, relancer — attendu : PASS.
- [ ] **Step 3 : écrire les composants** : étage 1 = saisie qui filtre la nomenclature + `PiecesCatalogueBloc` ; étage 2 = bouton « Demander à la notice » avec le prix, préparation affichée (« Préparation de la notice, une seule fois » + progression), réponse : texte, étapes, pièces « trouvée » avec « Mettre sur la carte SAV » (ou « Mettre sur la demande SAV » sans carte), pièces « à vérifier, absente de la nomenclature » sans bouton, citations cliquables qui ouvrent `LecteurEnLigne` à la page ; historique des questions de l'appareil ; étage 3 = bouton qui ouvre le parcours web existant. Aucun calcul dans les composants.
- [ ] **Step 4 : vérifier** `npx vite build`, `npm run lint`, `node scripts/audit-ui.mjs` (aucun total en hausse) — attendu : succès.
- [ ] **Step 5 : commit.**

### Task 11 : Écran « Utilisation de l'IA »

**Files :**
- Create : `src/apps/artisan/pages/settings/IaSettings.jsx` (gabarit `SettingsPage`)
- Create : `src/lib/ia/consommation.js` + `scripts/ia/consommation.test.mjs`
- Modify : `src/apps/artisan/routes.jsx` (route `settings/ia`, garde org_admin)

**Interfaces :**
- Consumes : `useConsommationIa(mois)`, `palierDe`, `DOTATIONS`, `moisParis`, `soldeAffiche`, `USAGES`.
- Produces : `consommation.js` — `regrouper(lignes) -> { parUsage: [{ usage, libelle, credits, appels }], parPersonne: [{ userId, credits, appels }], total }` (seules les lignes `reglee` comptent, `annulee` affichée à part).

- [ ] **Step 1 : tests** — deux lignes `reglee` d'un même usage s'additionnent ; une `annulee` ne compte pas dans `total` ; un usage inconnu garde sa clé comme libellé.
- [ ] **Step 2 : lancer**, implémenter, relancer — attendu : PASS.
- [ ] **Step 3 : écrire l'écran** : palier, crédits restants du mois (`KpiCard`, « — » si inconnu), tableau par usage, par personne (noms par les profils de l'org), 50 derniers appels.
- [ ] **Step 4 : vérifier** `npx vite build`, `npm run audit:quality` — attendu : succès.
- [ ] **Step 5 : commit.**

### Task 12 : Banc d'évaluation, documentation, mise en service

**Files :**
- Create : `scripts/ia/banc-notice.mjs`, `scripts/ia/data/banc-notice.json`
- Modify : `CLAUDE.md` (section « Socle IA et notice en SAV »)

**Interfaces :**
- Consumes : `construireConsigneNotice`, `verifierReponse`, `coutUsd`, `TARIFS_MODELES` ; textes de `majordhome.document_textes` lus en lecture seule par l'API de management (`SUPABASE_ACCESS_TOKEN` de `.env.local`) ; `ANTHROPIC_API_KEY` à fournir par Eric dans `.env.local`.
- Produces : `node scripts/ia/banc-notice.mjs [--limit N]` → `scripts/ia/out/banc-<date>.json` + `.md` (gitignorés) : par question, pièce attendue trouvée, page à ±1, refus juste, durée, coût ; p50 / p95 ; coût moyen.

- [ ] **Step 1 : écrire `banc-notice.json`** : 15 à 20 questions sur des modèles Invicta qui ont une notice (bougie d'allumage A6-A9, vitre Antaya 611444, alarmes et entretien Lodi / Idol / Datura, nettoyage du creuset…), avec un attendu `{ references: [], document_contient, page, absent: boolean }`. Les attendus sont **marqués « à valider par Eric »** jusqu'à sa relecture.
- [ ] **Step 2 : écrire le script**, le lancer sur `--limit 2` — attendu : un rapport lisible.
- [ ] **Step 3 : ajouter la section à `CLAUDE.md`** : règles qui mordent (palier `ia` et interrupteur `ia_service` par Baikal seulement, `org_update_settings` refuse `modules`, crédits par RPC seulement, journal sans texte, texte commun des documents relevés, vérification de la nomenclature, ordre des étages, liste des edges à redéployer après une modif de `src/lib/ia/`).
- [ ] **Step 4 : commit.**
- [ ] **Step 5 : mise en service, chaque geste sur le oui d'Eric** : appliquer `20261130_1` puis `20261130_2` ; `npm run sync:tournee-engine` ; déployer `baikal-admin`, `ia-notice`, `assistant-pieces`, `assistant-pieces-cron` ; Eric relit les attendus du banc ; passer le banc complet ; Eric pose `ia` puis `ia_service` pour Mayer dans Baikal ; recette dans son navigateur (skill `recette-navigateur`) ; l'ancien `TrouverPieceButton` n'est retiré qu'après la recette.
