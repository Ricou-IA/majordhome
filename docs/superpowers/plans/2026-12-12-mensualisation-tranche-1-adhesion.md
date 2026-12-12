# Mensualisation — Tranche 1 « Adhésion » — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** un client sous contrat accepte, depuis un lien personnel, de payer son entretien annuel par prélèvements mensuels ; son mandat SEPA est signé chez GoCardless, ses échéances y sont créées, et chaque événement de paiement est consigné dans Majord'home.

**Architecture:** un module pur calcule l'échéancier et porte les règles (testé sous Node, copié pour Deno). Une edge publique `mensualisation` (jeton HMAC) sert l'offre, enregistre l'accord, ouvre le parcours de mandat hébergé par GoCardless et finalise ; une edge `gocardless-webhook` applique les événements par une RPC dédoublonnée. Toutes les écritures passent par des RPC `service_role` ; le front ne fait que lire.

**Tech Stack:** React 18 + Vite, Supabase (Postgres, RLS, Vault), edges Deno, API GoCardless `2015-07-06` (Billing Requests, Billing Request Flows, Instalment Schedules), Resend.

**Spec:** `docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md` (à lire en entier avant la première tâche ; les numéros C1…C15 et D1…D4 y renvoient).

## Global Constraints

- **Rien n'est appliqué, déployé ni poussé par ce plan.** Migration non appliquée, edges non déployées, aucun appel à l'API GoCardless réelle : tout cela est la « Mise en service », en fin de document, un geste à la fois sur le oui d'Eric.
- Travailler sur une branche `feat/mensualisation` créée depuis `main`. L'arbre de travail porte des fichiers modifiés sans rapport (`docs/recette-2026-12-rag-batipedia.md`, quatre copies de `supabase/functions/_shared/`) : ne pas les toucher, ne pas les committer.
- Montants en **centimes entiers** partout (base, module, API GoCardless). Jamais de flottant.
- Le montant prélevé ne vient jamais d'une requête : `contracts.amount` relu en base à l'accord, figé (C4).
- Aucun IBAN, nom de banque ni détail de mandat stocké ou affiché. Seuls les identifiants GoCardless et les états.
- `org_id` des nouvelles tables = l'organisation **core** (`core.organizations.id`), comme `auto_rdv_invitations`.
- Charte du dépôt (CLAUDE.md § Multi-tenant) : RLS à la création ; vues `WITH (security_invoker = true)` ; `REVOKE ALL … FROM PUBLIC, anon, authenticated` sur chaque table, vue et fonction puis GRANT explicites ; gardes en `IS NOT TRUE` ; RPC recevant une organisation = `service_role` seul ; une edge relit `{ error }` de chaque écriture.
- Clés GoCardless : **Vault par organisation**, clés `gocardless:access_token` et `gocardless:webhook_secret` (`org_secret_set` côté administrateur, `org_secret_read` côté edge). Jamais dans `settings`.
- Création chez GoCardless toujours avec `Idempotency-Key` ; `retry_if_possible: false` (C6).
- Jour de Paris pour toute date métier (`isoLocal` de `_shared/autoRdvToken.ts`).
- Textes à l'écran et e-mails : français, accents corrects, aucune entreprise nommée, valeurs de marque lues dans les réglages.
- Messages de commit : `type(scope): phrase en français` (ex. `feat(mensualisation): calcul de l'échéancier`).
- Pas de preview navigateur : tests Node, `deno check`, harnais de répétition, `npx vite build`, `npm run lint:errors`.
- Écart assumé avec le cahier § 6 : `lock_customer_details` reste `false` (GoCardless ne verrouille que des coordonnées complètes, adresse comprise) ; nom et e-mail sont pré-remplis.

## Review Focus

1. **Double clic ou rejeu sur « accept »** : un seul accord, un seul parcours GoCardless ; le second appel rend le parcours en cours. → Task 3 (RPC) et Task 5 (edge).
2. **Webhook reçu deux fois, ou avant le retour de la page, ou après** : une seule série d'échéances, un seul échéancier GoCardless, un seul e-mail. → Task 3 (`mensualisation_activer` idempotente), Task 5 (`finaliser`).
3. **Montant du contrat modifié entre l'affichage de l'offre et l'accord** : refus `offre_modifiee`, la page recharge l'offre ; jamais un prélèvement d'un montant non vu. → Task 1 (`empreinteOffre`), Task 5.
4. **Événement GoCardless qui ne nous concerne pas** (autre paiement du même compte, type inconnu) : ignoré sans erreur, consigné. → Task 3, Task 6.
5. **Client qui abandonne le parcours et revient après 7 jours** : l'ancienne demande est abandonnée, il peut recommencer ; s'il revient avant, il reprend. → Task 3, Task 5.

---

## Fichiers

| Action | Fichier | Responsabilité |
|---|---|---|
| Créer | `src/lib/mensualisation.js` | Règles pures : échéancier, empreinte de l'offre, réglages, effets des événements, messages |
| Créer | `scripts/mensualisation.test.mjs` | Tests du module |
| Créer | `src/lib/mensualisationEmailTemplates.js` | Texte par défaut de `mensualisation_confirmation` |
| Modifier | `src/lib/emailsAutomatiques.js` | Entrée du registre |
| Modifier | `scripts/sync-tournee-engine.mjs` | `PARTAGES` += `mensualisation`, `mensualisationEmailTemplates` |
| Modifier | `package.json` | `audit:quality` += les deux nouveaux tests |
| Créer | `supabase/migrations/20261217_1_mensualisation.sql` | Tables, vues, RPC |
| Créer | `scripts/migration-rehearsal/assert-mensualisation.sql` | Assertions du harnais |
| Créer | `supabase/functions/_shared/gocardless.ts` | Appels à l'API GoCardless, signature du webhook |
| Créer | `supabase/functions/mensualisation/index.ts`, `gardes.js` | Edge publique |
| Créer | `scripts/mensualisation-edge.test.mjs` | Gardes de l'edge, codes d'erreur couverts |
| Créer | `supabase/functions/gocardless-webhook/index.ts` | Webhook |
| Modifier | `supabase/config.toml` | `verify_jwt = false` pour les deux edges |
| Créer | `src/pages/Mensualisation.jsx` | Page publique |
| Modifier | `src/App.jsx` | Route `/mensualisation/:token` |
| Créer | `src/apps/artisan/pages/settings/MensualisationSettings.jsx`, `settings/entretiens/MensualisationTab.jsx` | Réglages |
| Modifier | `src/lib/modules.js`, `src/apps/artisan/routes.jsx` | Tuile et route des réglages |
| Créer | `src/shared/services/mensualisation.service.js`, `src/shared/hooks/useMensualisation.js` ; modifier `src/shared/hooks/cacheKeys.js` | Lecture, lien signé |
| Modifier | fiche du contrat (composant qui porte « Tarification », à localiser par `ContractPricingSection`) | Bouton « Copier le lien d'adhésion » |

---

### Task 1 : règles pures (`src/lib/mensualisation.js`)

**Interfaces (Produces):**
- `ETATS_MENSUALISATION = ['en_attente_mandat','active','en_defaut','resiliee','terminee','abandonnee']`
- `ETATS_ECHEANCE = ['prevue','soumise','confirmee','versee','echouee','annulee','rejetee','reglee_hors_prelevement']`
- `ETATS_PAYES = ['confirmee','versee','reglee_hors_prelevement']`
- `reglagesMensualisation(settings) → { enabled, annee, jourPrelevement, delaiPremierPrelevementJours, montantAnnuelMinimumCentimes, texteEngagement, dateLimiteAdhesion }` — défauts : `enabled false`, `annee` = année de Paris en cours, `jourPrelevement 10` (borné 1-28), `delai 7`, `minimum 0`, `texteEngagement` = `TEXTE_ENGAGEMENT_DEFAUT`, `dateLimiteAdhesion` = `${annee}-11-30`.
- `TEXTE_ENGAGEMENT_DEFAUT` : « Vous vous engagez pour l'année {{ANNEE}}. Si un prélèvement est annulé, le reste de l'année reste dû. »
- `enCentimes(montantEuros: number|string) → number` (arrondi au centime, `NaN`/négatif → 0)
- `calculerEcheancier({ totalCentimes, dateAdhesion, premiereDatePossible, jour, annee }) → { ok: true, echeances: [{ rang, date, montantCentimes }] } | { ok: false, code }` — dates `YYYY-MM-DD`.
- `premiereDateEstimee(dateAdhesion, delaiJours) → 'YYYY-MM-DD'`
- `empreinteOffre({ totalCentimes, annee, echeances, texteEngagement }) → string` — chaîne canonique déterministe (pas de hachage ici ; l'edge la hache en SHA-256).
- `offreOuverte({ reglages, gocardlessActif, contrat: { status, amount }, mensualisationVivante, entretienFactureCetteAnnee, clientEmail, aujourdhui }) → { ok: true } | { ok: false, code }` — codes, dans cet ordre de test : `non_ouvert`, `offre_fermee` (après la date limite), `contrat_inactif`, `montant_absent`, `sous_le_minimum`, `deja_facture` (C9), `email_manquant` (C13), `deja_mensualise`.
- `effetEvenement({ resource_type, action }) → { cible: 'echeance'|'mensualisation'|'finaliser'|'rattacher'|'aucun', etat?: string }` selon le tableau du cahier § 6, plus `instalment_schedules/created → { cible: 'rattacher' }`, `instalment_schedules/creation_failed|errored → { cible: 'mensualisation', etat: 'en_defaut' }` et `instalment_schedules/cancelled → { cible: 'mensualisation', etat: 'resiliee' }`. Pour la base, `rattacher` et `finaliser` se consignent sans autre effet.
- `validerReglagesMensualisation(form) → { ok, erreurs: { [champ]: message } }` (consommée par la Task 7, qui en écrit les tests).
- `vueDeLaPage(reponse) → { ecran, lignesEcheancier: [{ libelleDate, libelleMontant, libelleEtat }], boutonOuvert }` (consommée par la Task 8, qui en écrit les tests).
- `transitionEcheancePermise(de, vers) → boolean` — jamais de recul : `versee` et `reglee_hors_prelevement` sont finales ; `confirmee` n'accepte que `versee` ou `rejetee` ; `echouee` accepte `soumise`, `confirmee`, `reglee_hors_prelevement`.
- `soldeDuCentimes(totalCentimes, echeances) → number`
- `MESSAGES_MENSUALISATION` : un message français par code d'erreur de l'edge (Task 5) et de `offreOuverte`.
- `formatEcheancierTexte(echeances) → string` (une ligne par échéance, « 10 février : 17,75 € ») pour l'e-mail.

Règles de `calculerEcheancier` (cahier § 6) : N = mois civils du mois de `dateAdhesion` à décembre compris ; échéance 1 = `premiereDatePossible` ; échéance k≥2 = le `jour` du (k−1)ᵉ mois après le mois d'adhésion ; si une date n'est pas strictement postérieure à la précédente, elle devient le lendemain de la précédente ; montant = `floor(total / N)`, reste ajouté à l'échéance 1. Refus : `total_invalide` (≤ 0 ou non entier), `hors_annee` (`dateAdhesion` hors de `annee`), `montant_trop_faible` (`floor(total / N) < 1`).

- [ ] **Tests** `scripts/mensualisation.test.mjs` (`node --test`) :

```js
test('janvier : 12 échéances, la première dès que possible, les autres le 10', () => {
  const r = calculerEcheancier({ totalCentimes: 21300, dateAdhesion: '2027-01-15', premiereDatePossible: '2027-01-22', jour: 10, annee: 2027 });
  assert.equal(r.echeances.length, 12);
  assert.deepEqual(r.echeances[0], { rang: 1, date: '2027-01-22', montantCentimes: 1775 });
  assert.deepEqual(r.echeances[1], { rang: 2, date: '2027-02-10', montantCentimes: 1775 });
  assert.equal(r.echeances[11].date, '2027-12-10');
});
test('le reste des centimes va sur la première échéance, la somme est exacte', () => {
  const r = calculerEcheancier({ totalCentimes: 25000, dateAdhesion: '2027-01-04', premiereDatePossible: '2027-01-11', jour: 10, annee: 2027 });
  assert.equal(r.echeances[0].montantCentimes, 2087);
  assert.equal(r.echeances[1].montantCentimes, 2083);
  assert.equal(r.echeances.reduce((s, e) => s + e.montantCentimes, 0), 25000);
});
test('février : 11 échéances', () => { /* dateAdhesion 2027-02-03 → length 11, dernière 2027-12-10 */ });
test('adhésion fin janvier : première en février, la deuxième reste le 10 février', () => {
  /* dateAdhesion 2027-01-28, premiereDatePossible 2027-02-04 → 12 échéances, [0].date '2027-02-04', [1].date '2027-02-10' */ });
test('première date après le 10 du mois suivant : la deuxième passe au lendemain', () => {
  /* dateAdhesion 2027-01-31, premiereDatePossible 2027-02-11 → [1].date '2027-02-12', [2].date '2027-03-10' */ });
test('décembre : une seule échéance du total', () => { /* 2027-12-02 → length 1, montant = total */ });
test('refus', () => { /* total 0 → total_invalide ; dateAdhesion 2026-12-30, annee 2027 → hors_annee ; total 5, janvier → montant_trop_faible */ });
test('empreinteOffre change si un montant, une date ou le texte change, et pas sinon', () => {});
test('offreOuverte : chaque code, dans l’ordre', () => {});
test('effetEvenement : chaque ligne du tableau du cahier ; inconnu → aucun', () => {});
test('transitionEcheancePermise : versee ne recule jamais ; echouee → reglee_hors_prelevement permis', () => {});
test('soldeDuCentimes ne compte que les états payés', () => {});
test('chaque code a son message', () => {});
```

- [ ] Lancer : `node --test scripts/mensualisation.test.mjs` → échec (module absent).
- [ ] Implémenter le module (aucun import d'alias `@`, aucune dépendance).
- [ ] Ajouter `'mensualisation'` à `PARTAGES` dans `scripts/sync-tournee-engine.mjs` ; `npm run sync:tournee-engine` ; ajouter `scripts/mensualisation.test.mjs` à `audit:quality`.
- [ ] `node --test scripts/mensualisation.test.mjs scripts/tournee/sync-engine.test.mjs` → vert. Commit.

### Task 2 : e-mail de confirmation

**Interfaces (Produces):** `MENSUALISATION_CONFIRMATION_TEMPLATE_KEY = 'mensualisation_confirmation'`, `DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL` (`{ key, label, subject, html_body, is_transactional: true }`, gelé) dans `src/lib/mensualisationEmailTemplates.js`. Variables : `{{PRENOM}}`, `{{CONTRAT}}`, `{{MONTANT_ANNUEL}}`, `{{ECHEANCIER}}` (HTML : une ligne par échéance), `{{ANNEE}}`, plus les variables de marque.

- [ ] Écrire le texte sur le modèle de `src/lib/autoRdvEmailTemplates.js` : objet « Votre entretien {{ANNEE}} sera réglé par prélèvements », trois phrases, l'échéancier, la phrase d'engagement, « les pièces éventuelles restent réglées lors de l'entretien » (C5).
- [ ] Ajouter l'entrée au registre `src/lib/emailsAutomatiques.js` : `entree(DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL, 'Confirmer la mensualisation du contrat', 'Envoyé quand le client a signé son mandat de prélèvement.', { '{{PRENOM}}': 'Jean', '{{CONTRAT}}': 'CTR-00457', '{{MONTANT_ANNUEL}}': '213,00 €', '{{ECHEANCIER}}': '22 janvier : 17,75 €', '{{ANNEE}}': '2027' }, { module: 'entretiens' })`.
- [ ] `PARTAGES` += `'mensualisationEmailTemplates'` ; sync.
- [ ] `node --test scripts/emails-automatiques.test.mjs scripts/tournee/sync-engine.test.mjs` → vert. Commit.

### Task 3 : migration `20261217_1_mensualisation.sql` et assertions

Copier l'idiome de `supabase/migrations/20261216_1_quote_accords.sql` (REVOKE avec `PUBLIC`, RPC `LANGUAGE plpgsql SECURITY DEFINER SET search_path = majordhome, public`, retours `jsonb { ok, code }`).

**Tables** (toutes : `id uuid PK`, `org_id uuid NOT NULL REFERENCES core.organizations ON DELETE CASCADE`, `created_at`, `updated_at` + trigger `majordhome.handle_updated_at`, RLS, policy SELECT « membre de l'organisation », aucune policy d'écriture, `GRANT SELECT … TO authenticated`, `GRANT SELECT, INSERT, UPDATE … TO service_role`) :

- `majordhome.contract_mensualisations` : `contract_id` (FK contracts, CASCADE), `client_id`, `annee int`, `etat text CHECK (IN ETATS_MENSUALISATION)`, `montant_annuel_centimes int CHECK (> 0)`, `nb_echeances int`, `jour_prelevement int`, `accord_nom text`, `accord_at timestamptz`, `accord_ip text`, `accord_navigateur text`, `accord_email text`, `accord_empreinte text` (SHA-256 hex de `empreinteOffre`), `accord_texte text`, `gc_customer_id`, `gc_billing_request_id`, `gc_flow_id`, `gc_flow_url text`, `gc_flow_expires_at timestamptz`, `gc_mandate_id`, `gc_instalment_schedule_id`, `confirmation_sent_at`, `resiliee_at`, `resiliee_par uuid`, `resiliation_motif text`. Index unique partiel `(contract_id, annee) WHERE etat IN ('en_attente_mandat','active','en_defaut')`. Index `(org_id, annee, etat)`, `(gc_billing_request_id)`, `(gc_instalment_schedule_id)`, `(gc_mandate_id)`.
- `majordhome.mensualisation_echeances` : `mensualisation_id` (FK, CASCADE), `rang int`, `date_prevue date`, `montant_centimes int CHECK (> 0)`, `gc_payment_id text`, `etat text CHECK (IN ETATS_ECHEANCE) DEFAULT 'prevue'`, `dernier_evenement_at`, `derniere_cause text`. `UNIQUE (mensualisation_id, rang)` ; index unique partiel sur `gc_payment_id WHERE gc_payment_id IS NOT NULL`.
- `majordhome.gocardless_events` : `event_id text NOT NULL`, `resource_type`, `action`, `payload jsonb`, `effet text`, `mensualisation_id uuid NULL`, `received_at`. `UNIQUE (org_id, event_id)`. Lisible par l'organisation, écrite par `service_role`.

**Vues** `public.majordhome_contract_mensualisations`, `public.majordhome_mensualisation_echeances` (`security_invoker`, colonnes explicites ; **sans** `accord_ip`, `accord_navigateur` dans la première : ces deux colonnes ne se lisent que sur la table, côté bureau, en tranche 2). Pas de vue pour `gocardless_events`.

**RPC** (toutes `REVOKE ALL … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role`) :

- `public.mensualisation_accord_enregistrer(p_contract_id uuid, p_payload jsonb) → jsonb` — `p_payload` : `annee, montant_annuel_centimes, nb_echeances, jour_prelevement, nom, ip, navigateur, email, empreinte, texte`. Sous `pg_advisory_xact_lock(hashtext(p_contract_id::text))` : passe `abandonnee` toute ligne `en_attente_mandat` du contrat et de l'année dont `gc_flow_expires_at < now()` ou (`gc_flow_expires_at IS NULL` et `accord_at < now() − interval '1 hour'`) ; s'il reste une ligne `en_attente_mandat` → `{ ok: true, id, reprise: true, flow_url }` **si** son `accord_empreinte` = celle du payload, sinon l'abandonne et continue ; s'il reste une ligne `active`/`en_defaut` → `{ ok: false, code: 'deja_mensualise' }` ; relit le contrat : `status = 'active'` et `round(amount * 100) = montant_annuel_centimes`, sinon `contrat_inactif` / `offre_modifiee` ; insère → `{ ok: true, id, reprise: false }`. `org_id` et `client_id` viennent du contrat, jamais du payload.
- `public.mensualisation_lier_demande(p_id uuid, p_payload jsonb) → jsonb` — pose `gc_billing_request_id, gc_flow_id, gc_flow_url, gc_flow_expires_at` sur une ligne `en_attente_mandat`.
- `public.mensualisation_activer(p_id uuid, p_payload jsonb) → jsonb` — `p_payload` : `mandate_id, customer_id, echeances [{ rang, date, montant_centimes }]`. Verrou de ligne. Si déjà `active`/`en_defaut`/`terminee` → `{ ok: true, deja: true, schedule_id, confirmation_envoyee }`. Sinon exige `en_attente_mandat`, `Σ montant = montant_annuel_centimes` et `count = nb_echeances` (sinon `echeancier_incoherent`), insère les échéances, passe `active` → `{ ok: true, deja: false }`.
- `public.mensualisation_noter(p_id uuid, p_patch jsonb) → jsonb` — n'accepte que `gc_instalment_schedule_id` (une seule fois : refuse d'écraser une valeur différente) et `confirmation_sent_at`.
- `public.mensualisation_rattacher_paiements(p_id uuid, p_paires jsonb) → jsonb` — `[{ rang, payment_id }]` ; ne remplace jamais un `gc_payment_id` déjà posé par un autre.
- `public.gocardless_apply_event(p_org_id uuid, p_event jsonb, p_effet jsonb) → jsonb` — `p_effet` = sortie de `effetEvenement` (le module pur décide, la base applique). Insère dans `gocardless_events` (`ON CONFLICT DO NOTHING` ; conflit → `{ ok: true, nouveau: false }`). Cible `echeance` : cherche par `gc_payment_id = p_event->'links'->>'payment'` **dans l'organisation** ; introuvable → `{ ok: true, nouveau: true, effet: 'paiement_inconnu' }` ; applique la transition si elle est permise (même table que `transitionEcheancePermise`, recopiée dans une fonction SQL `majordhome.mensualisation_transition_permise(text, text)`), pose `dernier_evenement_at`, `derniere_cause` (`details.cause`) ; recalcule l'état de la mensualisation : une échéance `echouee`/`rejetee` ⇒ `en_defaut` ; plus aucune et état `en_defaut` ⇒ `active` ; toutes payées ⇒ `terminee`. Cible `mensualisation` : cherche par `gc_mandate_id` ou `gc_instalment_schedule_id` ; `resiliee` ⇒ `resiliee_at = now()`, `resiliation_motif = 'mandat:' || cause`, échéances `prevue`/`soumise` → `annulee`. Retour `{ ok, nouveau, effet, mensualisation_id }`.
- `public.mensualisation_contexte(p_contract_id uuid) → jsonb` — tout ce que l'edge lit, en un appel : contrat (`id, org_id, contract_number, status, amount, client_id`), client (`first_name, last_name, email`), libellés des équipements du contrat (`contract_equipments → equipments → pricing_equipment_types.label`), `entretien_facture_cette_annee` (une ligne `majordhome.interventions` du contrat, `intervention_type = 'entretien'`, `parent_id IS NULL`, `scheduled_date` dans l'année de Paris, `invoice_id IS NOT NULL OR invoiced_at IS NOT NULL`), la mensualisation vivante de l'année avec ses échéances, `settings` de l'organisation (sous-objets `mensualisation`, `gocardless`, marque).

- [ ] Écrire `scripts/migration-rehearsal/assert-mensualisation.sql` (blocs `DO $$ … RAISE EXCEPTION`), sur le modèle d'`assert-auto-rdv-invitations.sql` :
  - tables, vues, fonctions présentes ; RLS active ;
  - `has_table_privilege('anon', …, 'SELECT')` faux sur les 3 tables et les 2 vues ; `has_function_privilege('anon' | 'authenticated', oid, 'EXECUTE')` faux sur les 7 fonctions ;
  - la vue des mensualisations n'expose ni `accord_ip` ni `accord_navigateur` ;
  - scénario (un contrat actif à 213,00 € créé dans le bloc) : `accord_enregistrer` → `ok` ; rejeu même empreinte → `reprise: true`, **une seule ligne** (Review Focus 1) ; rejeu autre empreinte → l'ancienne `abandonnee`, une nouvelle ; payload à 21400 → `offre_modifiee` (Review Focus 3) ;
  - `activer` avec 12 échéances de somme 21300 → `deja: false`, 12 lignes ; rejeu → `deja: true`, toujours 12 lignes (Review Focus 2) ; somme fausse → `echeancier_incoherent` ;
  - `gocardless_apply_event` : `payments/failed` sur une échéance rattachée → échéance `echouee`, mensualisation `en_defaut` ; même `event_id` rejoué → `nouveau: false`, rien ne bouge ; `payments/confirmed` puis `payments/paid_out` puis `payments/confirmed` → reste `versee` ; paiement d'un identifiant inconnu → `paiement_inconnu`, aucune ligne modifiée (Review Focus 4) ; `mandates/cancelled` → `resiliee`, échéances à venir `annulee`, échéances payées intactes ;
  - une ligne `en_attente_mandat` dont `gc_flow_expires_at` est passé est `abandonnee` au nouvel accord (Review Focus 5) ;
  - un membre d'une autre organisation (`set_config('request.jwt.claims', …)` + `SET LOCAL ROLE authenticated`) lit 0 ligne.
- [ ] Écrire la migration.
- [ ] `node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261217_1_mensualisation.sql --assert scripts/migration-rehearsal/assert-mensualisation.sql` → toutes les assertions passent. Si le harnais manque d'un objet (`org_secret_read`, `pricing_equipment_types`), le dire dans le commit et l'ajouter au snapshot selon le README du dossier, sans toucher la production.
- [ ] Commit : `feat(mensualisation): tables et RPC (migration non appliquée)`.

### Task 4 : client GoCardless (`supabase/functions/_shared/gocardless.ts`)

**Interfaces (Produces):**
```ts
export type GcEnv = "sandbox" | "live";
export type GcResultat<T> = { ok: true; data: T } | { ok: false; status: number; code: string; message: string };
export function creerGocardless(opts: { accessToken: string; environment: GcEnv; fetchImpl?: typeof fetch }): {
  creerDemandeMandat(p: { metadata: Record<string, string>; idempotencyKey: string }): Promise<GcResultat<{ id: string }>>;
  creerParcours(p: { billingRequestId: string; redirectUri: string; exitUri: string; client: { given_name: string; family_name: string; email: string }; idempotencyKey: string }): Promise<GcResultat<{ id: string; authorisation_url: string; expires_at: string }>>;
  lireDemande(id: string): Promise<GcResultat<{ status: string; mandateId: string | null; customerId: string | null }>>;
  lireMandat(id: string): Promise<GcResultat<{ status: string; next_possible_charge_date: string | null }>>;
  creerEcheancier(p: { mandateId: string; name: string; totalCentimes: number; echeances: Array<{ date: string; montantCentimes: number }>; metadata: Record<string, string>; idempotencyKey: string }): Promise<GcResultat<{ id: string; status: string }>>;
  lireEcheancier(id: string): Promise<GcResultat<{ status: string; paymentIds: string[] }>>;
  lirePaiement(id: string): Promise<GcResultat<{ status: string; charge_date: string; amount: number; instalmentScheduleId: string | null }>>;
};
export async function signatureWebhookValide(corpsBrut: string, signatureRecue: string, secret: string): Promise<boolean>;
```
Valeurs fixées : base `https://api-sandbox.gocardless.com` / `https://api.gocardless.com` ; en-têtes `Authorization: Bearer`, `GoCardless-Version: 2015-07-06`, `Content-Type: application/json`, `Idempotency-Key` sur chaque POST ; corps enveloppé dans le nom de la ressource. `POST /billing_requests` avec `mandate_request: { scheme: "sepa_core", currency: "EUR" }` ; `POST /billing_request_flows` avec `links.billing_request`, `redirect_uri`, `exit_uri`, `prefilled_customer`, `lock_currency: true`, `language: "fr"` ; identifiant du mandat = `links.mandate_request_mandate` ; `POST /instalment_schedules/create_with_dates` avec `name` (≤ 100 caractères), `total_amount`, `currency: "EUR"`, `instalments: [{ charge_date, amount }]`, `retry_if_possible: false`, `metadata` (3 clés au plus), `links.mandate` ; paiements = `links.payments`. Réponse 409 `idempotent_creation_conflict` ⇒ relire la ressource `error.links.conflicting_resource_id` et rendre `ok: true`. Délai de 20 s par appel ; jamais d'exception vers l'appelant ; jamais le jeton dans un message d'erreur. `signatureWebhookValide` : HMAC-SHA256 hexadécimal du corps brut, comparaison par `timingSafeEqual` de `_shared/auth.ts`.

- [ ] Test `scripts/gocardless-client.test.mjs` impossible sous Node (fichier `.ts` Deno) : écrire à la place `supabase/functions/_shared/gocardless.test.ts` (`deno test`), avec un `fetchImpl` simulé : chaque méthode envoie l'URL, la méthode HTTP, l'enveloppe et les en-têtes ci-dessus ; un 409 d'idempotence rend la ressource en conflit ; un 500 rend `{ ok: false }` sans lever ; `signatureWebhookValide` vraie pour la signature calculée, fausse pour une signature altérée, fausse pour un secret vide.
- [ ] `deno test supabase/functions/_shared/gocardless.test.ts` → échec, implémenter, → vert ; `deno check`. Commit.

### Task 5 : edge `mensualisation`

**Interfaces (Consumes):** Task 1 (copie `_shared/mensualisation.js`), Task 2, RPC de la Task 3, Task 4, `_shared/jetonLien.ts` (`creerJeton("mens", [MDH_MENSUALISATION_SECRET])`), `_shared/limiteDebit.ts` (`creerLimite(40)`), `_shared/mail.ts`, `_shared/texteEmail.ts`, `_shared/auth.ts`.

**Interfaces (Produces)** — enveloppe `{ data, error }` comme `devis-accord` (`refuser(req, code, status)`, `reussir(req, data)`) :
- `POST { action: "sign", org_id, contract_id }` + JWT → `requireOrgMembership(req, { orgId, requiredRole: 'team_leader', orgSettingsFilter: s => s.gocardless?.enabled === true })` (lire dans `_shared/auth.ts` si `requiredRole` vaut « ce rôle ou plus » ; sinon accepter explicitement `team_leader` et `org_admin`) ; contrat de l'organisation ; refuse `email_manquant` (C13) ; → `{ url: `${APP_URL}/mensualisation/${token}`, expires_at }`. Expiration du jeton = fin du jour de `dateLimiteAdhesion`.
- `GET ?token=` → `{ marque: { nom, logo, couleur, telephone }, prenom, contrat: { numero, equipements: string[] }, etat: 'offre'|'en_attente_mandat'|'active'|'en_defaut'|'resiliee'|'terminee'|'ferme', code_fermeture?, offre?: { annee, montant_annuel_centimes, echeances, texte_engagement, empreinte, estimee: true }, mensualisation?: { echeances: [{ rang, date, montant_centimes, etat }], montant_annuel_centimes }, reprise_url? }`. **Liste fermée**, construite champ par champ par `gardes.js::reponsePublique(contexte, calcul)`.
- `POST { action: "accept", token, nom, accord, empreinte }` → `{ authorisation_url }`.
- `POST { action: "retour", token }` → même forme que GET, après `finaliser`.
- Fonction exportée du module de l'edge, réutilisée par le webhook : `finaliser(admin, mensualisationId) → Promise<{ ok: boolean; etat: string; code?: string }>` — la placer dans `supabase/functions/_shared/mensualisationFinaliser.ts`.

Codes d'erreur (chacun a son message dans `MESSAGES_MENSUALISATION`) : ceux du jeton (`invalid_token`, `signature_mismatch`, `token_expired`, `secret_non_configure`), `too_many_requests`, `action_inconnue`, les codes d'`offreOuverte`, `nom_requis` (nom vide ou > 120 caractères après `trim`), `accord_requis` (`accord !== true`), `offre_modifiee` (409), `gocardless_indisponible` (502), `mandat_incomplet`, `erreur_interne`.

Déroulé d'`accept` : jeton → limite de débit → `mensualisation_contexte` → `offreOuverte` → recalcul de l'offre (`premiereDateEstimee`, `calculerEcheancier`) → SHA-256 de `empreinteOffre` comparé à `empreinte` reçu (différent ⇒ `offre_modifiee`) → `mensualisation_accord_enregistrer` (IP = premier élément de `x-forwarded-for`, navigateur = `user-agent` tronqué à 300) → si `reprise` avec `flow_url` : la rendre → sinon `creerDemandeMandat` (`idempotencyKey = "br-" + id`) → `creerParcours` (`"flow-" + id`, `redirectUri = `${APP_URL}/mensualisation/${token}?retour=1``, `exitUri` = la page sans paramètre) → `mensualisation_lier_demande` → `{ authorisation_url }`.

`finaliser` : relit la ligne ; pas de `gc_billing_request_id` ⇒ `mandat_incomplet` ; `lireDemande` : statut ≠ `fulfilled` ou pas de mandat ⇒ `{ ok: false, code: 'mandat_incomplet' }` (pas une erreur : le client n'a pas fini) ; `lireMandat` → `next_possible_charge_date` ; `calculerEcheancier` avec `dateAdhesion` = jour de Paris de `accord_at` et `premiereDatePossible` = cette date ; `mensualisation_activer` ; si `schedule_id` absent : `creerEcheancier` (`idempotencyKey = "is-" + id`, `name = "Entretien " + annee + " " + contract_number`, `metadata = { mensualisation_id, contract_id, org_id }`) puis `mensualisation_noter` ; si `confirmation_envoyee` est faux : e-mail (`chargerTexteEmail`, `wrapWithSkeleton(b, corps, { usage: 'individuel' })`, `sendResendEmail`, `insertMailingLog` `campaign_name = 'mensualisation_confirmation'`) puis `mensualisation_noter({ confirmation_sent_at })` **seulement si l'envoi a réussi**. Chaque étape relit `{ error }` ; un échec GoCardless rend `gocardless_indisponible` et laisse l'état rejouable.

- [ ] Tests `scripts/mensualisation-edge.test.mjs` (Node, sur `supabase/functions/mensualisation/gardes.js`, pur) :
  - `reponsePublique` ne contient **que** les clés listées ci-dessus (comparaison stricte des clés à chaque niveau) ; un contexte portant `client.email`, `client.phone`, `gc_mandate_id`, `accord_ip` n'en laisse sortir aucun ;
  - `validerAccept({ nom, accord, empreinte })` : chaque refus ;
  - `etatPublic(contexte)` : `abandonnee` et absence ⇒ `offre` ; `en_attente_mandat` avec parcours valable ⇒ `reprise_url` présente ; parcours expiré ⇒ `offre` (Review Focus 5) ;
  - test par expression régulière : tout `refuser(req, "code"` de `index.ts` et de `mensualisationFinaliser.ts` a une entrée dans `MESSAGES_MENSUALISATION` (modèle : `scripts/devis-accord-edge.test.mjs`).
- [ ] Test Deno `supabase/functions/_shared/mensualisationFinaliser.test.ts` avec client GoCardless et client Supabase simulés : deux appels de `finaliser` de suite ⇒ `creerEcheancier` appelé avec la **même** clé d'idempotence et un seul e-mail (Review Focus 2) ; demande non remplie ⇒ `mandat_incomplet`, aucune écriture ; échec de `creerEcheancier` ⇒ `gocardless_indisponible`, puis un nouvel appel reprend à la création de l'échéancier sans réinsérer les échéances.
- [ ] Implémenter `gardes.js`, `mensualisationFinaliser.ts`, `index.ts` (structure de `devis-accord/index.ts` : OPTIONS, GET, POST à corps forcé en objet, `try/catch` → `erreur_interne`).
- [ ] `supabase/config.toml` : `[functions.mensualisation]` `verify_jwt = false`, avec la ligne de commentaire d'usage.
- [ ] `node --test scripts/mensualisation-edge.test.mjs` ; `deno test` ; `deno check supabase/functions/mensualisation/index.ts` ; ajouter le test Node à `audit:quality`. Commit : `feat(mensualisation): edge publique (non déployée)`.

### Task 6 : edge `gocardless-webhook`

**Interfaces (Consumes):** `signatureWebhookValide`, `creerGocardless` (Task 4), `effetEvenement` (Task 1), `gocardless_apply_event`, `mensualisation_rattacher_paiements` (Task 3), `finaliser` (Task 5), `org_secret_read`.

Comportement fixé :
- URL du point de réception : `…/functions/v1/gocardless-webhook?org=<uuid core>`. `org` absent ou mal formé ⇒ 400. L'organisation doit porter `settings.gocardless.enabled = true`, sinon 404.
- Lire le corps **brut** (`await req.text()`) avant tout ; secret = `org_secret_read(org, 'gocardless:webhook_secret')` ; secret absent ⇒ 500 `secret_non_configure` ; signature invalide ⇒ **498**, rien d'autre n'est lu.
- Pour chaque élément de `events` (dans l'ordre) : `effet = effetEvenement(e)` → `gocardless_apply_event(org, e, effet)`.
  - `nouveau: false` ⇒ suivant.
  - `effet: 'paiement_inconnu'` ⇒ `lirePaiement(e.links.payment)` ; s'il porte un `instalmentScheduleId` d'une mensualisation de l'organisation : `lireEcheancier`, lire chaque paiement, apparier par `charge_date` puis par montant aux échéances, `mensualisation_rattacher_paiements`, puis **rejouer** l'effet par un second appel `gocardless_apply_event` avec `event_id` suffixé `:rejeu` ; sinon rien (Review Focus 4).
  - cible `finaliser` ⇒ retrouver la mensualisation par `gc_billing_request_id = e.links.billing_request`, appeler `finaliser`.
  - cible `rattacher` (`instalment_schedules/created`) ⇒ retrouver la mensualisation par `gc_instalment_schedule_id = e.links.instalment_schedule`, rattacher les paiements comme ci-dessus.
- Réponse : 200 `{ ok: true, traites, ignores }` si tout est appliqué ; 500 si une RPC a échoué (GoCardless représente le lot ; le dédoublonnage rend le rejeu sans effet) ; GET ⇒ 200 `{ ok: true }` (santé) ; autre méthode ⇒ 405. Délai : répondre en moins de 10 s — les appels GoCardless du lot sont bornés à 8 s au total, le reste est laissé au rejeu.

- [ ] Test Deno `supabase/functions/gocardless-webhook/index.test.ts` (logique extraite dans `traiterLot(deps, org, events)`, dépendances simulées) : signature fausse ⇒ 498 sans appel RPC ; lot de deux événements dont un doublon ⇒ une seule application ; paiement inconnu sans échéancier ⇒ ignoré, 200 ; paiement inconnu d'un échéancier connu ⇒ rattachement puis rejeu ; RPC en erreur ⇒ 500.
- [ ] Implémenter ; `supabase/config.toml` : `[functions.gocardless-webhook]` `verify_jwt = false` ; `deno test` ; `deno check`. Commit : `feat(mensualisation): webhook GoCardless (non déployé)`.

### Task 7 : réglages (Réglages → Entretiens → Mensualisation)

**Interfaces (Consumes):** `reglagesMensualisation`, `TEXTE_ENGAGEMENT_DEFAUT` (Task 1), `useOrgSettings` (`save({ mensualisation: complet })`, `save({ gocardless: complet })` — toujours le sous-objet **entier**), `org_secret_set` / `org_secret_status` (existants, administrateur).

- [ ] `src/lib/modules.js` : tuile `{ key: 'mensualisation', title: 'Mensualisation', description: 'Paiement du contrat par prélèvements mensuels', icon: 'CalendarClock', href: '/settings/mensualisation', adminOnly: true }` dans le groupe `entretiens` ; `'settings/mensualisation'` dans `ROUTES_PAR_MODULE.entretiens`. `node --test scripts/modules.test.mjs` → vert.
- [ ] `src/apps/artisan/routes.jsx` : route `settings/mensualisation` sur le modèle de `settings/tournees` (`RouteGuard resource="settings"`).
- [ ] `MensualisationSettings.jsx` (coque `SettingsPage`) + `MensualisationTab.jsx`, sur le modèle de `TourneesTab.jsx`. Trois blocs :
  1. **Connexion GoCardless** : environnement (Essai / Réel), interrupteur « Prélèvements activés » (`gocardless.enabled`), deux champs à écriture seule « Clé d'accès » et « Secret du webhook » (`org_secret_set`, état lu par `org_secret_status` : « enregistrée » / « absente », jamais la valeur), et l'adresse du webhook à recopier dans GoCardless (`${VITE_SUPABASE_URL}/functions/v1/gocardless-webhook?org=${orgId}`, bouton Copier). L'interrupteur est fermé, avec sa raison, tant que les deux secrets ne sont pas enregistrés.
  2. **Offre** : interrupteur « Offre ouverte aux clients » (`mensualisation.enabled`), année, jour de prélèvement (1-28), délai estimé du premier prélèvement, montant annuel minimum (€), date limite d'adhésion.
  3. **Texte de l'engagement** : zone de texte, bouton « Remettre le texte proposé », variable `{{ANNEE}}` seule admise (autre variable ⇒ enregistrement fermé avec sa raison).
- [ ] Écrire dans `scripts/mensualisation.test.mjs` les tests de `validerReglagesMensualisation` puis l'implémenter dans `src/lib/mensualisation.js` (sync ensuite) (jour 0 et 29 refusés, date limite hors de l'année refusée, texte vide refusé, variable inconnue refusée).
- [ ] `npm run lint:errors` ; `npx vite build`. Commit.

### Task 8 : page publique `/mensualisation/:token`

**Interfaces (Consumes):** edge de la Task 5 par `appelerEdge('mensualisation', …)` (`src/pages/public/appelEdge.js`), `pageUi.jsx` (`PageCoque`, `PageTitre`, `PageFiche`, `PageBouton`, `PageAlerte`, `PageMessage`, `PageAttente`), `MESSAGES_MENSUALISATION`, `prenomLisible`.

- [ ] `src/App.jsx` : `const Mensualisation = lazy(() => import('@pages/Mensualisation'));` et la route dans le bloc des routes publiques, sur le modèle de `/accord/:token`.
- [ ] `src/pages/Mensualisation.jsx`, selon l'écran du cahier § 4 :
  - au chargement : `?retour=1` ⇒ `POST retour` (puis retirer le paramètre de l'adresse par `history.replaceState`), sinon `GET` ;
  - `etat = 'offre'` : titre « Payer votre entretien en plusieurs fois », contrat et équipements, « 213,00 € par an, soit 12 prélèvements », l'échéancier (la première date précédée de « vers le » puisque `estimee`), le texte d'engagement, champ nom, case, bouton « Continuer vers la signature du mandat » (fermé tant que nom vide ou case non cochée), la phrase sur les coordonnées bancaires ; au clic : `POST accept` avec `empreinte` reçue, puis `window.location.assign(authorisation_url)` ; `offre_modifiee` ⇒ recharger l'offre et dire « Le montant de votre contrat a changé, voici l'offre à jour » ;
  - `en_attente_mandat` : « Il reste à signer votre mandat » + bouton « Reprendre » (`reprise_url`) ; après un `retour` qui rend encore cet état : même écran, avec « La signature n'est pas terminée » ;
  - `active`, `en_defaut`, `terminee` : « C'est noté », l'échéancier définitif avec l'état de chaque échéance en clair (à venir, prélevée, en échec) ; aucun bouton ;
  - `resiliee` et `ferme` : `PageMessage` avec le message du code et le bouton d'appel de la coque ;
  - erreurs de jeton : messages de `MESSAGES_MENSUALISATION`.
  - Montants formatés par `Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })` à partir des centimes ; dates par `toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })`.
- [ ] Écrire d'abord les tests de `vueDeLaPage` dans `scripts/mensualisation.test.mjs`, puis l'implémenter dans `src/lib/mensualisation.js` (sync ensuite) (première ligne « vers le 22 janvier » si `estimee`, « 22 janvier » sinon ; libellés d'état ; 12 lignes).
- [ ] `node --test scripts/mensualisation.test.mjs` ; `npm run lint:errors` ; `npx vite build`. Commit.

### Task 9 : lien d'adhésion depuis la fiche du contrat

**Interfaces (Produces):** `mensualisationService.signerLien(orgId, contractId) → { url, expires_at }` (appel `supabase.functions.invoke('mensualisation', { body: { action: 'sign', org_id, contract_id } })`), `mensualisationService.lirePourContrat(orgId, contractId, annee)` (vue `majordhome_contract_mensualisations`, filtre `org_id`), hooks `useMensualisationContrat`, `useSignerLienMensualisation`, clés `mensualisationKeys.all(orgId)` dans `cacheKeys.js`.

- [ ] Bouton « Copier le lien d'adhésion » dans la fiche du contrat, à côté de la tarification : visible si `settings.gocardless?.enabled && settings.mensualisation?.enabled`, pour le responsable d'équipe et l'administrateur ; fermé avec sa raison si le contrat n'est pas actif, sans montant, sans e-mail client (C13), ou déjà mensualisé (afficher alors l'état en une ligne : « Mensualisé, 3 échéances sur 12 prélevées »). Au clic : `signerLien`, copie dans le presse-papiers, toast « Lien copié ». Le bloc complet de suivi est la tranche 2.
- [ ] `npm run lint:errors` ; `npx vite build` ; `npm run audit:quality` → vert. Commit.

---

## Mise en service (hors exécution du plan — un geste à la fois, sur le oui d'Eric)

Rien ci-dessous n'est fait par les tâches. Ordre :

1. Eric crée (ou ouvre) son accès à l'**environnement d'essai** GoCardless et y génère une clé d'accès en lecture-écriture.
2. Appliquer la migration `20261217_1_mensualisation.sql` ; vérifier les droits par `has_function_privilege` / `has_table_privilege`, pas en relisant le texte.
3. Poser le secret d'edge `MDH_MENSUALISATION_SECRET` (32 caractères au moins) ; déployer `mensualisation` et `gocardless-webhook` (avec leurs fichiers `../_shared/…`).
4. Dans Réglages → Mensualisation : environnement « Essai », clé d'accès ; créer le point de réception du webhook dans GoCardless avec l'adresse affichée, recopier son secret ; activer.
5. Recette en essai, sur un contrat de test : offre, accord, mandat (IBAN d'essai de GoCardless), retour, e-mail, échéances en base ; puis, depuis le tableau de bord d'essai, simuler un paiement confirmé, un paiement rejeté, un mandat annulé, et lire chaque effet en base.
6. Réponse du comptable sur la facture (cahier § 0) **avant** la première adhésion réelle.
7. Passage en réel : clé et webhook réels, puis une adhésion réelle, celle d'Eric.

À la fin de la tranche : mettre à jour `CLAUDE.md` (pointeur de module) et créer `docs/MODULE_MENSUALISATION.md` avec ce qui est livré et ce qui ne l'est pas.
