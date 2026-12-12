# Envoi d'un devis et accord en ligne — tranche 1 (devis fléchés SAV) — plan de mise en œuvre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** depuis une fiche SAV, envoyer un devis Majord'home au client par e-mail (lien + PDF joint), recueillir son accord ou son refus sur une page sans compte, garder la preuve, et faire bouger la carte SAV sans geste du bureau.

**Architecture:** copie du PV signé en ligne. Une table `majordhome.quote_accords` écrite par des RPC `service_role` seulement, une edge `devis-accord` à actions fermées (bureau au jeton utilisateur, client au jeton HMAC du lien), une page publique `/accord/:token`. Le PDF est rendu dans le navigateur du bureau à l'envoi, déposé sous un chemin propre à l'envoi, et son empreinte SHA-256 est revérifiée à la réponse. Toutes les règles vivent dans le module pur `src/lib/devisAccord.js`, copié pour Deno.

**Tech Stack:** React 18, TanStack Query v5, Supabase (PostgreSQL, Edge Functions Deno, Storage), Resend, `@react-pdf/renderer`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md` (décisions D1 à D9 en tête). À lire avec `CLAUDE.md`.

## Global Constraints

- Tranche 1 = devis **fléchés SAV** (`quotes.intervention_id` non nul) : le bouton d'envoi n'apparaît que sur eux. Le mécanisme (table, RPC, edge, page) ne suppose jamais une carte SAV.
- Aucune migration appliquée, aucune edge déployée, aucun secret posé, aucun push sans le oui d'Eric (tâche 9). Les tâches 1 à 8 ne touchent que le dépôt.
- Jamais envoyé à la page publique : prix d'achat, marge, fournisseur, référence fournisseur, notes internes, compte comptable, téléphone et e-mail du client, rien de la carte SAV.
- RPC SECURITY DEFINER : `SET search_path = majordhome, public`, `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`, `GRANT … TO service_role`. Gardes positives (`IS NOT TRUE`), jamais `auth.uid()`.
- Vues `public.majordhome_*` : `WITH (security_invoker = true)` + `REVOKE ALL … FROM PUBLIC, anon`.
- Edge : réponses `jsonResponse({ data, error: code })`, une erreur de chaque écriture lue ; codes ↔ messages dans `devisAccord.js`.
- Service front : `{ data, error }`, jamais de throw ; hook : `unwrapResult()` ; clés de cache dans `cacheKeys.js`, `orgId` en premier.
- Interface en français, messages courts, pas de `window.confirm`, pas de texte sous 12 px, bouton d'action en `primary`, statut par `toneFor` / `StatusPill`, chargement en blocs gris.
- Bornes reprises de `pvReception.js` (importées, pas redéfinies) : `PV_NOM_MAX` 120, `PV_SIGNATURE_MAX` 400000. Motif de refus : 500 caractères. PDF : 35 Mo. Lien : 90 jours au plus. Limite de débit : 40 par heure et par devis.
- Commits en français, un par tâche, `git commit --only <fichiers de la tâche>` (dépôt partagé avec d'autres sessions) ; jamais de `git add -A`, de stash ni de changement de branche.
- Avant chaque commit : `node --test <tests de la tâche>` puis `npm run lint:errors` ; `npx vite build` aux tâches 5 à 8. Ne pas utiliser les outils de prévisualisation.

## Review Focus

1. **Client qui répond deux fois** (double toucher, deux onglets) : une seule réponse enregistrée, la seconde reçoit `deja_repondu` et la page affiche la réponse gardée → tâche 2 (assertion) et tâche 7.
2. **Devis modifié ou renvoyé pendant que le client lit** : la réponse est refusée `devis_modifie`, la page recharge la version courante → tâches 2, 4, 7.
3. **PDF de l'envoi remplacé ou supprimé dans le Storage** : réponse refusée `devis_modifie`, rien n'est écrit → tâche 4 (test de `empreinteConforme`).
4. **Carte SAV déjà planifiée, réalisée ou annulée au moment de l'accord** : l'accord est enregistré sur le devis, la colonne de la carte ne recule pas → tâches 2 et 8.
5. **Client sans e-mail, ou module Communication fermé** : « Envoyer au client » fermé avec sa raison, « Copier le lien » ouvert, la preuve fonctionne → tâches 1 et 6.

## Structure des fichiers

| Fichier | Rôle |
|---------|------|
| `src/lib/devisAccord.js` (créé) | Toutes les règles : codes et messages, validation des réponses, photo du devis, expiration du lien, état pour l'écran, gabarit d'e-mail par défaut |
| `scripts/devis-accord.test.mjs`, `scripts/devis-accord-edge.test.mjs` (créés) | Tests du module ; alignement des codes de l'edge |
| `supabase/migrations/20261216_1_quote_accords.sql` (créé) | Table, deux vues, triggers, six RPC |
| `scripts/migration-rehearsal/assert-quote-accords.sql` (créé) | Assertions du harnais |
| `supabase/functions/_shared/jetonLien.ts`, `limiteDebit.ts` (créés) | Jeton HMAC à préfixe, limite de débit en mémoire |
| `supabase/functions/devis-accord/index.ts`, `gardes.js` (créés) | Edge ; fonctions pures testées par node |
| `src/apps/artisan/components/devis/devisPdfExport.js` (créé) | Chaîne unique « devis → PDF avec annexes », extraite de `DevisModal` |
| `src/shared/services/devisAccord.service.js`, `src/shared/hooks/useDevisAccord.js` (créés) | Lecture de l'accord, appels de l'edge |
| `src/apps/artisan/components/devis/accord/` (créé) | `EnvoiClient.jsx`, `BlocAccord.jsx`, `NoterAccordDialog.jsx` |
| `src/pages/AccordDevis.jsx`, `src/pages/accord/*` (créés) | Page publique |
| `src/pages/public/appelEdge.js`, `src/pages/public/Signature.jsx` (créés par déplacement) | Pièces partagées avec le PV |
| Modifiés | `DevisModal.jsx`, `devis.service.js`, `useDevis.js`, `SAVLinkedQuotes.jsx`, `kanbanEntretienSav.js`, `emailsAutomatiques.js`, `sync-tournee-engine.mjs`, `cacheKeys.js`, `App.jsx`, `config.toml`, `package.json`, `snapshot.mjs`, `PvFormulaire.jsx` / `PvLevee.jsx` / `pvPageApi.js` (imports) |

---

### Task 1 : module pur `devisAccord.js` et gabarit d'e-mail

**Files:**
- Create: `src/lib/devisAccord.js`, `scripts/devis-accord.test.mjs`
- Modify: `src/lib/emailsAutomatiques.js`, `scripts/sync-tournee-engine.mjs` (ajouter `'devisAccord'` et `'savDevis'` à `PARTAGES`), `package.json` (`audit:quality`)

**Interfaces — Produces** (imports relatifs seulement, JSDoc sur chaque export : `deno check` les lit) :

```js
export const DEVIS_ENVOI_TEMPLATE_KEY = 'devis_envoi';
export const DEFAULT_DEVIS_ENVOI_EMAIL; // { key, label, subject, html_body, is_transactional: true }, gelé
export const ACCORD_LIEN_MAX_JOURS = 90;
export const ACCORD_MOTIF_MAX = 500;
export const ACCORD_PDF_MAX_OCTETS = 35 * 1024 * 1024;
export const MOTIFS_ACCORD_BUREAU; // [{ value: 'telephone'|'papier'|'email'|'autre', label }]
export const ACCORD_CODES;          // Object.keys des messages
export function messageAccord(code, defaut);                  // phrase FR
export function validerReponseAccord(reponse);                // → { ok: true, valeur } | { ok: false, code }
export function validerNoteBureau(saisie);                    // → idem ; 'autre' exige un commentaire
export function photoDuDevis(model, quote);                   // modèle de document + devis → photo à liste fermée
export function totalTtcCentimes(photo);                      // → number | null
export function photosIdentiques(a, b);                       // → boolean (ordre des clés indifférent)
export function expirationDuLien({ validityDate, maintenant }); // → { exp: number } | { code: 'devis_expire' }
export function etatAccord({ quote, accord, photoCourante }); // → 'non_envoye'|'envoye'|'a_renvoyer'|'accepte'|'refuse'
export function disponibiliteEnvoi({ quote, lines, client, moduleCommunication }); // → { email: { ouvert, raison }, lien: { ouvert, raison } }
```

Décisions :
- Codes : `deja_repondu`, `devis_modifie`, `devis_expire`, `sans_email`, `lignes_a_chiffrer`, `pdf_absent`, `pdf_invalide`, `pdf_trop_lourd`, `photo_incoherente`, `module_ferme`, `devis_hors_perimetre`, `envoi_non_note`, `nom_requis`, `accord_requis`, `signature_requise`, `motif_requis`, `invalid_token`, `token_expired`, `too_many_requests`, `secret_non_configure`, `not_authorized`.
- `validerReponseAccord` : `{ envoi_id (uuid), reponse: 'accepte'|'refuse', signataire_nom, bon_pour_accord, signature_png, motif }`. Accord : nom 1 à 120 caractères, `bon_pour_accord === true`, signature `data:image/png;base64,` ≤ 400000. Refus : rien d'obligatoire, motif coupé à 500.
- `photoDuDevis` reconstruit clé par clé : `entete { titre, numero, date }`, `emetteur { nom, lignes, couleur }`, `client { nom, adresse }` (jamais le téléphone ni l'e-mail que porte `model.client.lignes`), `objet`, `intro`, `acompte`, `tableau { colonnes, chapitres[{ titre, sous_total, prix_masques, lignes[{ designation, description, reference, quantite, unite, prix_unitaire, remise, tva, total, caracteristiques }] }] }`, `totaux`, `commentaire`, `validite`, `conditions`, `mention_speciale`, `signature`, `pied_de_page`. Nom et adresse viennent du second argument (`quote.client_display_name`, `client_address`, `client_postal_code`, `client_city`), jamais de `model.client.lignes`.
- `totalTtcCentimes` : ligne de `photo.totaux.lignes` au libellé `Total TTC`, chiffres et virgule lus en centimes.
- `expirationDuLien` : fin du jour de `validityDate` (heure de Paris, `jourDeParis` de `pvReception.js`), plafonnée à `maintenant + 90 jours` ; date passée ⇒ `devis_expire` ; pas de date ⇒ 90 jours.
- `etatAccord` : `accord.reponse` d'abord ; sinon pas d'`envoi_at` ⇒ `non_envoye` ; sinon `photosIdentiques(accord.photo, photoCourante)` faux ⇒ `a_renvoyer` ; sinon `envoye`. `photoCourante` absent ⇒ `envoye` (on ne devine pas).
- `disponibiliteEnvoi` : devis non fléché SAV ⇒ tout fermé `devis_hors_perimetre` ; ligne produit à 0 € (`hasUnpricedLines` recopié ici en version pure, le service importe celle-ci) ⇒ `lignes_a_chiffrer` ; validité passée ⇒ `devis_expire` ; e-mail : client sans e-mail ⇒ `sans_email`, module fermé ⇒ `module_ferme`.
- Gabarit : objet `Votre devis {{QUOTE_NUMBER}}` ; variables `{{CLIENT_NAME}} {{QUOTE_NUMBER}} {{QUOTE_SUBJECT}} {{QUOTE_AMOUNT}} {{VALIDITY_DATE}} {{LIEN}}` ; texte neutre, « Bonjour {{CLIENT_NAME}}, » (prénom et nom, jamais le prénom seul). Entrée du registre sans `module`, titre « Envoyer un devis au client », exemple `{{QUOTE_NUMBER}}: 'D-2026-0123'`, `{{QUOTE_AMOUNT}}: '480,00 € TTC'`.

- [ ] **Step 1 : écrire les tests** dans `scripts/devis-accord.test.mjs` : (a) `photoDuDevis` sur un modèle garni de clés interdites (`purchase_price_ht`, `marge`, `notes_internes`, `supplier`, téléphone et e-mail dans `client.lignes`) ⇒ `JSON.stringify(photo)` ne contient aucune de ces valeurs ; (b) chapitre `prix_masques` ⇒ `prix_unitaire` et `total` vides ; (c) `totalTtcCentimes` : `'1 234,56 €'` ⇒ `123456` ; (d) `validerReponseAccord` : accord sans case ⇒ `accord_requis`, sans nom ⇒ `nom_requis`, signature de 400001 caractères ⇒ `signature_requise`, refus nu ⇒ ok ; (e) `expirationDuLien` : validité dans 10 jours ⇒ fin de ce jour, dans 200 jours ⇒ 90 jours, hier ⇒ `devis_expire` ; (f) `etatAccord` : les cinq états ; (g) `disponibiliteEnvoi` : les cas du Review Focus 5 ; (h) chaque code de `ACCORD_CODES` a un message non vide.
- [ ] **Step 2 :** `node --test scripts/devis-accord.test.mjs` → échec (module absent).
- [ ] **Step 3 :** écrire `devisAccord.js`, l'entrée du registre, la liste `PARTAGES`, puis `npm run sync:tournee-engine`.
- [ ] **Step 4 :** `node --test scripts/devis-accord.test.mjs scripts/emails-automatiques.test.mjs scripts/tournee/sync-engine.test.mjs` → vert.
- [ ] **Step 5 :** ajouter `scripts/devis-accord.test.mjs` à `audit:quality` ; commit `feat(devis): règles de l'envoi et de l'accord en ligne, gabarit d'e-mail`.

### Task 2 : migration `quote_accords` et harnais

**Files:**
- Create: `supabase/migrations/20261216_1_quote_accords.sql`, `scripts/migration-rehearsal/assert-quote-accords.sql`
- Modify: `scripts/migration-rehearsal/snapshot.mjs` (TABLES : `quotes`, `quote_lines`, `interventions` si absentes ; FUNCTIONS : les six RPC après application)

**À lire d'abord :** `20261117_3` et `20261118_2` (table et RPC du PV), `20261109_2_sav_quotes.sql`, la skill `supabase-migrations-edge`.

**Interfaces — Produces :**

Table `majordhome.quote_accords` : `quote_id uuid PK REFERENCES majordhome.quotes(id) ON DELETE CASCADE`, `org_id uuid NOT NULL`, `envoi_id uuid`, `envoi_at timestamptz`, `envoi_par uuid`, `canal text CHECK (canal IN ('email','lien'))`, `sent_to text`, `sent_count int NOT NULL DEFAULT 0`, `opened_at timestamptz`, `pdf_path text`, `pdf_sha256 text`, `photo jsonb`, `total_ttc_centimes bigint`, `lien_exp bigint`, `reponse text CHECK (reponse IN ('accepte','refuse'))`, `repondu_at timestamptz`, `signataire_nom text`, `signature_png text`, `motif_refus text`, `origine text CHECK (origine IN ('client_en_ligne','bureau'))`, `origine_motif text`, `origine_commentaire text`, `repondu_par uuid`, `ip text`, `user_agent text`, `accord_pdf_path text`, `created_at`, `updated_at`.

- RLS activée ; une seule policy, SELECT pour `authenticated` : `majordhome.role_can(org_id, 'devis', 'view')` ; aucune policy d'écriture ; `REVOKE ALL … FROM PUBLIC, anon` ; `GRANT SELECT … TO authenticated, service_role`.
- Vues : `public.majordhome_quote_accords` (sans `signature_png`, `ip`, `user_agent`, `photo`) et `public.majordhome_quote_accord_detail` (toutes les colonnes). Les deux `security_invoker`, REVOKE PUBLIC et anon, SELECT pour `authenticated`.
- Trigger `quote_accords_fige` (BEFORE UPDATE OR DELETE) : si `OLD.reponse IS NOT NULL`, seule `accord_pdf_path` peut changer ; sinon `RAISE EXCEPTION 'accord_fige'`.
- Trigger `quotes_refus_suppression_repondu` (BEFORE DELETE sur `quotes`) : `RAISE EXCEPTION 'devis_avec_reponse'` si une ligne d'accord porte une réponse (il passe avant la cascade).

RPC (toutes rendent `jsonb`, refus = `{ "ok": false, "code": "…" }`, jamais un RAISE pour un refus métier) :

| Signature | Comportement |
|-----------|--------------|
| `quote_accord_contexte(p_quote_id uuid, p_marquer_ouverture boolean DEFAULT false)` | devis (colonnes utiles, **sans** `notes_internes`), client (`id, display_name, email`), carte (`id, workflow_status, devis_status` ou null), `settings` de l'org core, ligne d'accord. `p_marquer_ouverture` pose `opened_at` s'il est nul et qu'aucune réponse n'existe. Devis inconnu ⇒ `devis_inconnu`. |
| `quote_accord_envoyer(p_quote_id uuid, p_envoi jsonb, p_user_id uuid)` | `p_envoi = { envoi_id, canal, sent_to, pdf_path, pdf_sha256, photo, total_ttc_centimes, lien_exp, effet_carte }`. Sous verrou du devis. Refus `deja_repondu` si réponse ; `photo_incoherente` si `total_ttc_centimes <> round(quotes.total_ttc * 100)`. Upsert de la ligne (`sent_count + 1`, `opened_at` remis à NULL), `quotes.status = 'envoye'` et `sent_at = now()` **seulement si** le statut est `brouillon` ou `envoye`, puis effet sur la carte. |
| `quote_accord_repondre(p_quote_id uuid, p_reponse jsonb)` | `p_reponse = { envoi_id, reponse, signataire_nom, signature_png, motif, ip, user_agent, effet_carte }`. Sous verrou. Refus : `deja_repondu` ; `devis_modifie` si `envoi_id` différent **ou** si le total du devis a changé depuis la photo ; `devis_expire` si `lien_exp < now`. Écrit la réponse (`origine = 'client_en_ligne'`), `quotes.status` + `accepted_at` ou `refused_at`, puis effet sur la carte. |
| `quote_accord_noter(p_quote_id uuid, p_note jsonb, p_user_id uuid)` | `p_note = { reponse, motif, commentaire, effet_carte }`. Crée la ligne si elle manque. Refus `deja_repondu`. `origine = 'bureau'`, `repondu_par = p_user_id`. Mêmes écritures devis et carte. |
| `quote_accord_archiver(p_quote_id uuid, p_path text)` | pose `accord_pdf_path` (sert à la tranche 2, créée ici pour ne pas rouvrir la migration). Chemin exigé sous `<org_id>/accords/<quote_id>/`. |
| `majordhome.quote_accord_effet_carte(p_intervention_id uuid, p_effet jsonb)` (interne, sans GRANT) | `p_effet = { devisStatus, workflow }`. `devis_status` écrit s'il est fourni ; `workflow` écrit **seulement si** la carte est encore en `demande` (pour `devis_envoye`) ou en `demande` / `devis_envoye` (pour `pieces_commandees`). Toute autre valeur de `workflow` est ignorée. Carte absente ou nulle : rien, sans erreur. |

- [ ] **Step 1 : écrire `assert-quote-accords.sql`** (bloc `DO` qui lève à la première assertion fausse) : (1) `has_function_privilege('anon' | 'authenticated', …, 'EXECUTE')` faux pour les cinq RPC publiques ; (2) `anon` sans aucun privilège sur la table et les deux vues ; (3) envoi puis réponse `accepte` ⇒ `quotes.status = 'accepte'`, carte en `demande` passée en `pieces_commandees` ; (4) seconde réponse ⇒ `deja_repondu`, ligne inchangée ; (5) réponse avec un autre `envoi_id` ⇒ `devis_modifie` ; (6) total du devis changé après l'envoi ⇒ `devis_modifie` ; (7) carte en `planifie` ⇒ accord écrit, `workflow_status` toujours `planifie` ; (8) UPDATE de `signataire_nom` sur une ligne répondue ⇒ exception `accord_fige` ; (9) DELETE du devis répondu ⇒ `devis_avec_reponse`, DELETE d'un devis seulement envoyé ⇒ passe ; (10) sous `authenticated` membre d'une autre organisation : 0 ligne dans les deux vues ; (11) `quote_accord_noter` sur un devis jamais envoyé ⇒ ligne créée, `origine = 'bureau'` ; (12) `client_merge_fk_inconnues()` ne rend pas `quote_accords`.
- [ ] **Step 2 :** jouer le harnais sans la migration → échec (table absente).
- [ ] **Step 3 :** écrire la migration.
- [ ] **Step 4 :** rejouer le harnais (`scripts/migration-rehearsal/`, mode d'emploi dans son README) avec la migration → vert. Si (12) échoue, ajouter la table à `majordhome.client_merge_cibles()` en `laisser` dans la même migration.
- [ ] **Step 5 :** commit `feat(devis): table et RPC de l'accord en ligne (migration non appliquée)`.

### Task 3 : pièces partagées des edges

**Files:**
- Create: `supabase/functions/_shared/jetonLien.ts`, `supabase/functions/_shared/limiteDebit.ts`

**Interfaces — Produces :**

```ts
// jetonLien.ts — même construction que pvToken.ts, préfixe en paramètre
export const UUID_RE: RegExp;
export function creerJeton(prefixe: string, secrets: string[]): {
  configure(): boolean;                                   // premier secret non vide de 32 caractères au moins
  signer(id: string, exp: number): Promise<string>;       // `${prefixe}.${id}.${exp}.${sig}`
  verifier(token: string): Promise<{ ok: true; id: string; exp: number } | { ok: false; status: number; error: string }>;
};
// limiteDebit.ts
export function creerLimite(parHeure: number): (cle: string) => boolean; // true = trop de requêtes
```

Codes de `verifier` : ceux de `pvToken.ts` (`secret_non_configure` 500, `invalid_token` 400, `signature_mismatch` 401, `token_expired` 410). `pvToken.ts`, `autoRdvToken.ts` et `chantier-pv` ne sont **pas** modifiés (leur bascule imposerait un redéploiement : passage dédié).

- [ ] **Step 1 :** écrire les deux fichiers en reprenant `pvToken.ts` et le compteur de `chantier-pv/index.ts` (lignes « Limite de débit »).
- [ ] **Step 2 :** `deno check supabase/functions/_shared/jetonLien.ts supabase/functions/_shared/limiteDebit.ts` → sans erreur (si `deno` est absent du poste, le noter dans le compte rendu de la tâche).
- [ ] **Step 3 :** commit `feat(edges): jeton de lien à préfixe et limite de débit partagés`.

### Task 4 : edge `devis-accord`

**Files:**
- Create: `supabase/functions/devis-accord/index.ts`, `supabase/functions/devis-accord/gardes.js`, `scripts/devis-accord-edge.test.mjs`
- Modify: `supabase/config.toml` (`[functions.devis-accord]` `verify_jwt = false`), `package.json` (`audit:quality`)

**Interfaces — Consumes :** tâche 1 (`_shared/devisAccord.js`, `_shared/savDevis.js`), tâche 2 (RPC), tâche 3, `_shared/auth.ts`, `_shared/mail.ts`, `_shared/texteEmail.ts`, `_shared/modules.js`.

**Interfaces — Produces** (corps JSON, `org_id` = org core) :

| Appel | Corps | Réponse `data` |
|-------|-------|----------------|
| POST `envoyer` | `{ action, org_id, quote_id, envoi_id, photo }` | `{ sent_to, lien }` |
| POST `lien` | `{ action, org_id, quote_id, envoi_id, photo }` | `{ lien }` |
| POST `noter` | `{ action, org_id, quote_id, note: { reponse, motif, commentaire } }` | `{ reponse }` |
| GET `?token=` | — | `{ entreprise, photo, envoi_id, pdf_url, etat: 'a_repondre'|'accepte'|'refuse'|'expire', reponse?: { reponse, repondu_at, signataire_nom } }` |
| POST `repondre` | `{ action, token, reponse }` (forme de `validerReponseAccord`) | `{ reponse, repondu_at }` |

`gardes.js` (pur, testé par node) :

```js
export function cheminPdfEnvoi(orgId, quoteId, envoiId); // `${orgId}/envois/${quoteId}/${envoiId}.pdf`, null si un id n'est pas un uuid
export function estPdf(octets);                          // commence par %PDF-
export function empreinteConforme(attendue, calculee);   // deux hex de 64 caractères égaux
export function ipDuClient(headers);                     // première valeur de x-forwarded-for, 45 caractères au plus, sinon null
export function entreprisePourPage(settings);            // liste fermée CLES_ENTREPRISE de chantier-pv, sans signatory_*
```

Décisions :
- Jeton : `creerJeton('devis', [MDH_DEVIS_SECRET, MDH_AUTO_RDV_SECRET])`. Le jeton porte le devis ; la version tient à `envoi_id`. Un ancien lien ouvre donc **la dernière version envoyée** ; seule une page restée ouverte sur l'ancienne voit sa réponse refusée `devis_modifie`.
- Garde du bureau (une fonction, comme `gardeBureau` de `chantier-pv`) : `requireOrgMembership` → `user_can(org, 'devis', 'edit')` au jeton de l'utilisateur → contexte → `devis.org_id` égal à l'org de l'appelant (comparer à l'org **du devis**, résolue par la RPC) → `intervention_id` non nul sinon `devis_hors_perimetre`.
- `envoyer` et `lien`, dans l'ordre : garde ; `disponibiliteEnvoi` (lignes relues en base) ; chemin dérivé par `cheminPdfEnvoi` (jamais reçu) ; téléchargement par le client de service, `estPdf`, taille ≤ 35 Mo ; SHA-256 ; `photo` reçue repassée par une validation de forme (objet, ≤ 300 Ko sérialisé) et `totalTtcCentimes(photo)` égal au total du devis sinon `photo_incoherente` ; `expirationDuLien` ; `effetDevisSurCarte(carte, { status: 'envoye' })`. Pour `envoyer` seulement : module Communication, e-mail du client relu en base, e-mail envoyé (PDF joint, nom `Devis-<numéro>.pdf`), trace `mailing_logs` (`campaign_name = 'devis_envoi'`, `client_id`), **puis** `quote_accord_envoyer`. RPC en échec après un e-mail parti ⇒ 500 `envoi_non_note`.
- GET : `quote_accord_contexte(…, true)` ; pas de ligne d'accord ou pas d'`envoi_id` ⇒ 409 `devis_modifie` ; `pdf_url` = lien signé d'une heure sur `pdf_path`.
- `repondre` : jeton, limite `repondre:<quote_id>`, `validerReponseAccord`, PDF relu et `empreinteConforme` sinon `devis_modifie`, effet de carte calculé, `quote_accord_repondre`. `ip` par `ipDuClient`, `user_agent` coupé à 300.
- `noter` : garde du bureau (périmètre SAV compris), `validerNoteBureau`, `quote_accord_noter`.
- Aucun `console.*` ne porte un nom, une adresse ou la photo ; erreurs par `sanitizeError`.

- [ ] **Step 1 : écrire `scripts/devis-accord-edge.test.mjs`** : (a) tout `error: "<code>"` écrit dans `index.ts` (expression régulière sur le source, comme `dpe-lien-edge.test.mjs`) figure dans `ACCORD_CODES` ; (b) `cheminPdfEnvoi` refuse `../x` et un id non uuid ; (c) `estPdf` ; (d) `empreinteConforme('a'.repeat(64), 'b'.repeat(64))` faux, égalité vraie, chaîne courte fausse ; (e) `ipDuClient` : `'1.2.3.4, 10.0.0.1'` ⇒ `'1.2.3.4'`, en-tête absent ⇒ null ; (f) `entreprisePourPage` ne rend ni `signatory_signature_path` ni `resend`, ni aucune clé hors liste ; (g) le source de `index.ts` ne contient ni `notes_internes`, ni `purchase_price`, ni `select("*")`.
- [ ] **Step 2 :** `node --test scripts/devis-accord-edge.test.mjs` → échec.
- [ ] **Step 3 :** écrire `gardes.js` puis `index.ts` sur le plan de `chantier-pv/index.ts` (même découpage : contexte, garde, une fonction par action, `Deno.serve` avec `switch`).
- [ ] **Step 4 :** tests → vert ; `deno check supabase/functions/devis-accord/index.ts` si disponible.
- [ ] **Step 5 :** ajouter le test à `audit:quality`, la section à `config.toml` ; commit `feat(devis): edge devis-accord (non déployée)`.

### Task 5 : chaîne PDF unique, service et hook

**Files:**
- Create: `src/apps/artisan/components/devis/devisPdfExport.js`, `src/shared/services/devisAccord.service.js`, `src/shared/hooks/useDevisAccord.js`
- Modify: `src/apps/artisan/components/devis/DevisModal.jsx` (`handleGeneratePdf` appelle la chaîne extraite), `src/shared/hooks/cacheKeys.js`

**Interfaces — Produces :**

```js
// devisPdfExport.js — seule définition de « devis → PDF avec annexes »
export async function genererPdfDevis({ orgId, quote, lines, totals, settings, devisConfig });
// → { blob, model, avertissements: string[] }  (phrases que l'appelant affiche en toast.info)

// devisAccord.service.js
export const devisAccordService = {
  async getAccord(orgId, quoteId),          // vue majordhome_quote_accords, .maybeSingle()
  async getDetail(orgId, quoteId),          // vue majordhome_quote_accord_detail
  async deposerPdfEnvoi(orgId, quoteId, envoiId, blob), // bucket quotes, `${orgId}/envois/${quoteId}/${envoiId}.pdf`, upsert: false
  async envoyer({ orgId, quoteId, envoiId, photo }),
  async lien({ orgId, quoteId, envoiId, photo }),
  async noter({ orgId, quoteId, note }),
  async urlPdfEnvoi(pdfPath),               // lien signé d'une heure
};
// cacheKeys.js
export const devisAccordKeys = { all: (orgId) => ['devis-accord', orgId], byQuote: (orgId, quoteId) => [...], detail: (orgId, quoteId) => [...] };
// useDevisAccord.js
export function useDevisAccord(quoteId);    // { accord, isLoading, error, envoyerAuClient, copierLien, noter, enCours }
```

Décisions :
- Appels de l'edge par `supabase.functions.invoke('devis-accord', { body })` ; le corps d'erreur se lit par `error.context.json()` (même lecture que `apiCall` de `pennylane.service.js`) et rend `{ data: null, error: { code, message: messageAccord(code) } }`.
- `envoyerAuClient({ quote, lines, totals, settings, devisConfig })` enchaîne : `genererPdfDevis` → `photoDuDevis(model, quote)` → `envoiId = crypto.randomUUID()` → `deposerPdfEnvoi` → `envoyer`. `copierLien` fait de même avec `lien` puis `navigator.clipboard.writeText`. Un seul envoi à la fois (`enCours`).
- Invalidations au succès : `devisAccordKeys.all(orgId)`, les clés de devis de `useDevis`, et les clés du kanban Entretien / SAV (reprendre celles qu'invalide `useEntretienSAVMutations`).
- `enabled: !!orgId && !!quoteId`.

- [ ] **Step 1 :** extraire `genererPdfDevis` de `DevisModal.handleGeneratePdf` (le corps actuel, des imports dynamiques jusqu'à `joindreAnnexes`), sans changer ce qu'il produit ; `handleGeneratePdf` garde l'archivage (`uploadQuotePdf`) et le téléchargement.
- [ ] **Step 2 :** écrire le service, les clés, le hook.
- [ ] **Step 3 :** `npm run lint:errors` et `npx vite build` → sans erreur.
- [ ] **Step 4 :** commit `feat(devis): chaîne PDF unique, service et hook de l'accord en ligne`.

### Task 6 : fenêtre du devis — envoyer, suivre, noter

**Files:**
- Create: `src/apps/artisan/components/devis/accord/EnvoiClient.jsx`, `BlocAccord.jsx`, `NoterAccordDialog.jsx`
- Modify: `src/apps/artisan/components/devis/DevisModal.jsx`, `src/shared/services/devis.service.js` (retirer `acceptQuote`, `refuseQuote` ; `sendQuote` s'il n'a plus d'appelant), `src/shared/hooks/useDevis.js`

**Interfaces — Consumes :** `useDevisAccord`, `etatAccord`, `disponibiliteEnvoi`, `photoDuDevis`, `MOTIFS_ACCORD_BUREAU`, `messageAccord`.

Décisions d'écran (textes exacts) :
- `EnvoiClient` (pied de `DevisModal`, devis fléché SAV seulement) : bouton `primary` **« Envoyer au client »** ; bouton secondaire **« Copier le lien »**. Bouton fermé ⇒ `title` = la raison (`messageAccord`). Succès : `toast.success('Devis envoyé à <adresse>')` / `'Lien copié'`. État `a_renvoyer` : le bouton devient **« Renvoyer au client »** et une ligne dit « Modifié depuis l'envoi ».
- « Envoyer au client » devient le **seul** bouton `primary` du pied sur un devis fléché SAV ; « Envoyer dans Pennylane » y passe en secondaire.
- `BlocAccord` (corps de la fenêtre, sous l'en-tête) : état `envoye` ⇒ « Envoyé le <date> à <adresse> » et, si connu, « Ouvert le <date> » ; `accepte` ⇒ `StatusPill` ton `ok` « Accepté », nom, date, image de la signature (lue par `getDetail`), lien « Devis envoyé (PDF) », IP et navigateur dans un bloc replié « Détails techniques » ; `refuse` ⇒ ton `alerte`, motif ; origine `bureau` ⇒ « Noté par <nom> — <motif> », jamais d'image de signature. Lecture en échec ⇒ `PageAlerte`-équivalent maison « Suivi de l'envoi indisponible », jamais « non envoyé ».
- `NoterAccordDialog` (`CalqueModal`) ouvert depuis le menu « … » (`MenuActions`), entrée **« Noter un accord reçu autrement »** : choix Accepté / Refusé (`SegmentedControl`), motif (`Combobox` sur `MOTIFS_ACCORD_BUREAU`), commentaire (obligatoire pour « Autre »), bouton « Enregistrer ».
- Boutons « Accepter » et « Refuser » de `DevisModal` : retirés pour **tout** devis fléché SAV. Pour les autres devis (pipeline), ils restent en tranche 1 : `acceptQuote` / `refuseQuote` ne sont donc retirés du service que si plus aucun appelant ne reste — vérifier par `grep -rn "acceptQuote\|refuseQuote" src` et **garder** ce qui sert encore.
- Après une réponse (`accepte` ou `refuse`) : « Modifier » masqué, « Dupliquer » reste, suppression retirée du menu (la base la refuserait `devis_avec_reponse` : `messageAccord` la traduit si elle arrive quand même).
- `onStatusChange?.()` appelé après un envoi et après une note (la fiche SAV relit).

- [ ] **Step 1 :** écrire les trois composants (ils ne calculent rien : tout vient de `devisAccord.js`).
- [ ] **Step 2 :** brancher `DevisModal` ; si le fichier dépasse 500 lignes après l'ajout, ne rien y ajouter d'autre que les trois montages.
- [ ] **Step 3 :** `npm run lint:errors`, `npx vite build`, `node scripts/audit-ui.mjs` (aucun total en hausse), `npm run audit:dead-code`.
- [ ] **Step 4 :** commit `feat(devis): envoyer au client, suivi et accord dans la fenêtre du devis`.

### Task 7 : page publique `/accord/:token`

**Files:**
- Create: `src/pages/AccordDevis.jsx`, `src/pages/accord/AccordDevisLecture.jsx`, `AccordReponse.jsx`, `AccordConfirmation.jsx`, `src/pages/public/appelEdge.js`, `src/pages/public/Signature.jsx`
- Modify: `src/App.jsx` (route lazy, calquée sur `/pv/:token`), `src/pages/pv/pvPageApi.js` (`appelerEdge` devient `appelerEdge('chantier-pv', …)` importé de `public/appelEdge.js`), `src/pages/pv/PvFormulaire.jsx` et `PvLevee.jsx` (import de `public/Signature.jsx`) ; supprimer `src/pages/pv/PvSignature.jsx`

**Interfaces — Produces :**

```js
// public/appelEdge.js
export async function appelerEdge(nomEdge, { method = 'GET', token, body }); // → { data, error: code | null, status }
```

Décisions :
- `Signature.jsx` = `PvSignature.jsx` déplacé sans changement de comportement (`clearOnResize={false}` conservé).
- Page : `PageCoque` (nom, logo, couleur, téléphone de l'entreprise) → `PageTitre` « Votre devis » + numéro → `PageFiche` (objet, date, validité) → chapitres et lignes de `photo.tableau` (colonnes selon `photo.tableau.colonnes`, chapitre `prix_masques` : sous-total seul) → totaux → commentaire, conditions → `PageBoutonSecondaire` « Télécharger le devis (PDF) » (`pdf_url`) → `PageEtape` « Votre réponse ».
- Réponse : deux choix, aucun présélectionné. « J'accepte ce devis » ouvre nom, case **« Bon pour accord »**, signature, `PageBouton` « Valider mon accord ». « Je refuse » ouvre le motif facultatif et « Envoyer mon refus ».
- États : `expire` ⇒ `PageMessage` « Ce devis n'est plus valable. Contactez-nous. » ; `accepte` / `refuse` ⇒ `AccordConfirmation` (date, nom, PDF) ; erreur `devis_modifie` à l'envoi ⇒ `PageAlerte` « Ce devis a été mis à jour. » puis rechargement de la page ; `deja_repondu` ⇒ rechargement (la réponse gardée s'affiche) ; jeton invalide ou expiré ⇒ `PageMessage` avec `messageAccord`.
- La page n'importe rien de `@services`, `@hooks` ni du client Supabase authentifié.
- Titre de l'onglet : « Devis — <nom de l'entreprise> ».

- [ ] **Step 1 :** déplacer `Signature` et `appelerEdge`, mettre à jour les imports du PV ; `npx vite build` → sans erreur (le PV compile).
- [ ] **Step 2 :** écrire la page et ses trois pièces, la route.
- [ ] **Step 3 :** `npm run lint:errors`, `npx vite build`, `node --test scripts/page-publique.test.mjs`, `npm run audit:dead-code`.
- [ ] **Step 4 :** commit `feat(devis): page publique d'accord du devis, signature et appel d'edge partagés avec le PV`.

### Task 8 : fiche et carte SAV

**Files:**
- Modify: `src/lib/kanbanEntretienSav.js`, `scripts/kanban-entretien-sav.test.mjs`, `scripts/sav-devis.test.mjs`, `src/apps/artisan/components/entretiens/SAVLinkedQuotes.jsx`, et le composant qui dessine la ligne « prochaine action » de la fiche SAV (le trouver par `grep -rn "prochaineAction" src/apps`)

**À lire d'abord :** `prochaineAction`, `etapesDeFiche`, `sectionsChiffrage` de `kanbanEntretienSav.js` et leurs tests.

Décisions :
- `prochaineAction` gagne deux cas, dans la forme qu'elle rend déjà : devis de référence (`devisDeReference(item.sav_quotes)`) en `brouillon` sur une carte en `demande` ⇒ action `envoyer_devis`, libellé « Envoyer le devis », `court` **« Envoyer devis »** ; devis de référence `envoye` ⇒ pas de bouton, libellé « Attente de l'accord du client », `court` « Attente accord » (déjà existant s'il y est : ne pas le doubler). `court` ≤ 16 caractères (test existant).
- Le bouton principal « Envoyer le devis » de la fiche **ouvre la fenêtre du devis** (`setOpenQuoteId`) : l'envoi se fait là, pas depuis la fiche (une seule voie d'envoi).
- `SAVLinkedQuotes.reporterSurCarte` reste pour l'envoi à Pennylane ; après un envoi au client ou une note, la carte est déjà écrite par la base : `onStatusChange` ne fait que `onUpdated?.()`. Distinguer par relecture du devis : si `effetDevisSurCarte` ne rend rien à écrire, rien n'est écrit (c'est déjà le comportement).
- Sous la ligne d'un devis envoyé, dans `SAVLinkedQuotes` : « envoyé au client le <date> » (`quote.sent_at`), à la place de rien ; la mention « envoyé dans Pennylane » reste.
- Fiche d'un devis déjà poussé dans Pennylane et accepté en ligne : une ligne « À accepter aussi dans Pennylane » sous le devis (limite connue de la tranche 1).

- [ ] **Step 1 : tests d'abord.** `kanban-entretien-sav.test.mjs` : les deux cas ci-dessus + carte `planifie` avec devis `brouillon` ⇒ l'action reste celle d'avant. `sav-devis.test.mjs` : `effetDevisSurCarte({ workflow_status: 'planifie', devis_status: 'envoye' }, { status: 'accepte' })` ⇒ `{ devisStatus: 'accepte', workflow: null }` ; carte `realise` idem.
- [ ] **Step 2 :** `node --test scripts/kanban-entretien-sav.test.mjs scripts/sav-devis.test.mjs` → échec sur les nouveaux cas.
- [ ] **Step 3 :** écrire les règles puis les écrans.
- [ ] **Step 4 :** tests → vert ; `npm run lint:errors`, `npx vite build`.
- [ ] **Step 5 :** `npm run audit:quality` en entier → vert. Commit `feat(sav): la fiche suit l'envoi et l'accord du devis`.

### Task 9 : mise en service — chaque geste sur le oui d'Eric

Demander une fois s'il faut enchaîner ; s'arrêter au premier échec.

- [ ] **Step 1 : essai annulé en production** de `20261216_1` (bloc `DO` qui applique, joue les assertions (3) à (9) sur un devis fléché réel puis `RAISE EXCEPTION` ; envoi par `scripts/fumisterie/apply-sql.mjs`). Jamais de lecture d'une table entière.
- [ ] **Step 2 :** appliquer la migration ; vérifier l'inscription dans `supabase_migrations.schema_migrations`, `to_regclass('majordhome.quote_accords')`, puis `node scripts/permissions-coherence.mjs --env .env.local` (0 erreur, rien d'ouvert à `anon`). Ajouter les six fonctions à `FUNCTIONS` de `snapshot.mjs`.
- [ ] **Step 3 :** `npm run sync:tournee-engine`, puis déployer `devis-accord` et redéployer `email-essai` (registre modifié). Vérifier : GET sans jeton ⇒ 400 `invalid_token` ; POST `envoyer` sans jeton utilisateur ⇒ 401.
- [ ] **Step 4 :** `git fetch`, puis push du site ; suivre le déploiement Vercel jusqu'à « prêt ».
- [ ] **Step 5 : recette dans le navigateur d'Eric** (skill `recette-navigateur`, fichier `docs/recette-2026-12-devis-accord.md`) : envoi à sa propre adresse depuis une fiche SAV de Mayer ; accord sur téléphone ; carte passée seule en « À planifier » ; preuve dans le devis ; renvoi après modification avec une page restée ouverte ; refus ; lien copié sans e-mail ; « Noter un accord reçu autrement » ; un PV de réception signé de bout en bout (pièces partagées déplacées). Contrôle en SQL lecture seule de la ligne `quote_accords` et de `mailing_logs`.
- [ ] **Step 6 :** section « Envoi d'un devis et accord en ligne » dans `CLAUDE.md` (règles qui mordent : écrivains uniques, liste fermée de la photo, empreinte, effet de carte côté serveur, une seule voie d'envoi), et retrait de la phrase « Limites connues : l'acceptation faite dans Pennylane ne remonte pas seule » si elle n'est plus exacte. Commit `docs: envoi d'un devis et accord en ligne`.

## Hors de ce plan

Document « Devis accepté » archivé et avis au bureau par e-mail (tranche 2 ; la RPC d'archivage existe déjà) ; devis du pipeline (tranche 3) ; accord poussé dans Pennylane (tranche 4, après vérification de l'API) ; bascule de `pvToken.ts` et `autoRdvToken.ts` sur `jetonLien.ts` ; blocage en base de la modification d'un devis accepté (garde d'écran seulement) ; relances automatiques.

## Écart assumé par rapport au cahier

Le cahier (D6) dit que l'ancien lien affiche « devis mis à jour ». Ici le jeton désigne le devis, pas l'envoi : un ancien lien ouvre **la dernière version envoyée**. Seule une page restée ouverte sur l'ancienne version voit sa réponse refusée, puis se recharge. Le client ne peut donc jamais accepter une version périmée, et il n'a pas à retrouver le bon e-mail.

## Après la relecture d'ensemble (2026-12-12)

- **Contenu du devis** : `quote_accords.contenu_md5` (fonction `majordhome.quote_accord_empreinte`) est pris à l'envoi et recalculé à la réponse. Un devis modifié sans être renvoyé, même à total égal, est refusé `devis_modifie` (décision D6 du cahier ; le plan ne comparait que le total).
- **PDF d'un envoi** : règles Storage restrictives `quotes_envois_no_update` / `_no_delete` : il ne se remplace ni ne se supprime depuis l'application.
- **Devis déjà accepté ou refusé à la main** : ni note du bureau, ni réponse en ligne (`deja_repondu`), en base et dans l'edge.
- **Ordre de mise en ligne** : migration, puis edge, puis le site. Jamais le site d'abord.
- Laissé tel quel : e-mail parti mais envoi non noté lors d'un renvoi (`envoi_non_note`), compartiment `quotes` plafonné à 10 Mo, messages des erreurs 500 de l'edge, seconde écriture de la carte par l'écran (mêmes valeurs), adresse IP prise dans `x-forwarded-for`, auteur absent du journal d'audit pour ces écritures.

