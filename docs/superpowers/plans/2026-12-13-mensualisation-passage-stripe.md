# Mensualisation — passage de GoCardless à Stripe — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** la mensualisation du contrat d'entretien (tranche 1, adhésion) fonctionne avec Stripe : mandat SEPA signé sur une session Checkout en mode enregistrement, puis un prélèvement par échéance déclenché par Majord'home à sa date ; tout le code GoCardless est retiré.

**Architecture:** le module pur garde l'échéancier et les états, et apprend les événements Stripe et les jours ouvrés. Un client Stripe sans SDK (`fetch`, form-encodé) remplace le client GoCardless. Trois edges : `mensualisation` (offre, accord, session Checkout, finalisation), `mensualisation-echeances` (tâche planifiée : prend une échéance due, crée le paiement hors session), `stripe-mensualisation-webhook` (signature, dédoublonnage, effets). Toutes les écritures passent par des RPC `public` réservées à `service_role` ; le webhook fait foi, la page de retour rejoue la même finalisation idempotente.

**Tech Stack:** React 18 + Vite, Supabase (Postgres, RLS, Vault, pg_cron), edges Deno, API Stripe `2026-09-30.endive` (Customers, Checkout Sessions, SetupIntents, PaymentIntents, PaymentMethods, Mandates), Resend.

**Spec:** `docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md` (avenant, fait autorité ; ses § sont cités « avenant § n ») et `docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md` (cahier d'origine, valable pour tout ce que l'avenant ne change pas : D1 à D3, C1 à C15). À lire en entier avant la première tâche.

## Questions ouvertes

Trous ou contradictions de l'avenant qui changent ce qui est construit. Le plan a tranché pour ne pas s'arrêter ; chaque point est à relire par Eric.

1. **La clé d'idempotence ne suffit pas à empêcher un double prélèvement.** L'avenant § 5 dit « un rejeu ne prélève jamais deux fois » grâce à `mens-echeance-<id>`. Stripe ne garde une clé que 24 h au moins : une reprise après un week-end créerait un second paiement. Le plan ajoute trois gardes : prise atomique avec bail (tâche 3), relecture des paiements du client chez Stripe avant toute nouvelle tentative (tâche 5), pose de l'identifiant du paiement par le webhook à partir de la métadonnée `echeance_id` (tâches 3 et 6).
2. **Le paiement hors session a besoin de la configuration dédiée.** L'avenant § 5 liste les paramètres du `PaymentIntent` sans `payment_method_configuration`, alors que le SEPA n'est pas activé dans la configuration par défaut (§ 6). Le plan envoie `payment_method_configuration` et `automatic_payment_methods[enabled]=true`, `automatic_payment_methods[allow_redirects]=never`. À constater au bac à sable.
3. **Rien ne retient qu'une alerte est partie, et une échéance bloquée n'a pas de sortie.** L'avenant demande une alerte à 3 jours de retard et une autre au-delà de 10 jours, sans colonne pour ne l'envoyer qu'une fois. Le plan ajoute `alerte_retard_at`, `alerte_blocage_at` et la RPC `mensualisation_echeances_a_signaler`. Une échéance bloquée reste `prevue` : aucun geste du bureau n'existe avant la tranche 2 (résilier, relancer). D'ici là : SQL à la main, sur accord.
4. **« Chaque jour ouvré à 7 h » ne tient pas le volume.** 499 contrats : un 10 du mois peut porter plusieurs centaines d'échéances, une edge ne tient pas ce temps. Le plan fait un passage toutes les 10 minutes de 7 h à 8 h 50 (Paris), 100 échéances au plus par passage.
5. **Essai et réel partagent la base de production.** L'avenant § 6 prévoit la recette en bac à sable puis le réel, sans marque du mode sur les lignes. Le plan ajoute `contract_mensualisations.stripe_livemode` : une ligne d'essai n'est jamais prise en réel. Les lignes d'essai doivent quand même être retirées avant le réel (elles occupent l'index « une vivante par contrat »).
6. **« Mêmes colonnes » pour `stripe_events`, mais la charge utile de Stripe porte l'e-mail, le nom du client et la référence du mandat.** Le plan ne consigne qu'un extrait fermé (`evenementReduit`).
7. **« Refus immédiat (mandat inactif, compte clos) ⇒ `echouee` »** : les codes d'erreur de Stripe pour ces cas ne sont pas connus. Le plan classe `echouee` quand Stripe a créé le paiement puis l'a refusé (l'erreur porte un `payment_intent`, ou le statut rendu n'est ni `processing` ni `succeeded`) ; toute erreur sans paiement créé est une panne (retentée, alerte à 3 jours). Un client n'est jamais mis en défaut par une erreur de paramètre.
8. **Échéance en échec : personne n'est prévenu en tranche 1.** C6 dit « le bureau est prévenu » ; l'avis d'incident est en tranche 2 et l'avenant ne le ramène pas. Le plan n'envoie d'alerte que pour le retard et le blocage. À décider avant la première adhésion réelle : avancer l'avis d'échec.

## Global Constraints

- **Rien n'est appliqué, déployé ni poussé par ce plan.** Voir « Mise en service » en fin de document.
- Travailler uniquement dans le worktree `C:\Dev\Frontend-Majordhome-mensualisation-stripe`, branche `feat/mensualisation-stripe`. Ne jamais écrire dans `C:\Dev\Frontend-Majordhome`.
- Version d'API Stripe : en-tête `Stripe-Version: 2026-09-30.endive`, fixée dans le code.
- Appels Stripe par `fetch` vers `https://api.stripe.com`, corps `application/x-www-form-urlencoded`. Pas de SDK.
- Jamais `payment_method_types`. Toujours `payment_method_configuration` = `settings.stripe.payment_method_configuration` (`pmc_…`).
- Clé restreinte `rk_test_…` ou `rk_live_…`, jamais `sk_…`. Coffre par organisation : `stripe:restricted_key`, `stripe:webhook_secret` (`org_secret_set` / `org_secret_read`). Jamais dans `settings`, jamais dans un journal, jamais renvoyée à l'écran.
- `settings.stripe = { enabled, mode: 'test' | 'live', payment_method_configuration }`. `settings.mensualisation` ne change pas. `org_update_settings` fusionne au niveau 1 : toujours enregistrer le sous-objet entier.
- `Idempotency-Key` sur toute création : `mens-client-<id mensualisation>`, `mens-session-<id mensualisation>`, `mens-echeance-<id échéance>`. E-mails : `mens-confirmation-<id mensualisation>`.
- Session Checkout : `mode=setup`, `currency=eur`, `success_url` = `<APP_URL>/mensualisation/<jeton>?retour=1`, `cancel_url` = la même page sans paramètre. Elle expire au bout de 24 h.
- Une adresse de session n'est suivie que si elle est en `https` sur `stripe.com` ou un de ses sous-domaines.
- Première date de prélèvement = jour de Paris de l'activation + `delai_premier_prelevement_jours`. L'estimé et le définitif sortent de `calculerEcheancier`, inchangé.
- Paiement d'une échéance : `off_session=true`, `confirm=true`, `currency=eur`, description `Entretien <année> — échéance <rang>/<N> — contrat <numéro>`, métadonnées `org_id`, `mensualisation_id`, `echeance_id`.
- Tâche planifiée : jours ouvrés seulement (samedi, dimanche, férié ⇒ jour ouvré suivant) ; alerte au bureau à 3 jours de retard ; au-delà de 10 jours l'échéance n'est jamais prélevée toute seule ; protégée par `MDH_CRON_SECRET`.
- Webhook : corps brut lu avant tout parse ; `Stripe-Signature` = HMAC-SHA256 hexadécimal de `<t>.<corps brut>` ; tolérance 300 s ; comparaison en temps constant ; réponse 500 si l'écriture qui acte échoue. L'organisation vient de l'adresse (`?org=<uuid core>`), jamais du contenu.
- Le webhook fait foi ; la page de retour ne fait que rejouer `finaliser`, idempotente.
- Tout appel externe est attendu avec `await` (pas de promesse lancée sans attente, pas de `waitUntil`).
- Schéma `majordhome` non exposé par PostgREST : les edges passent par des RPC `public` `LANGUAGE plpgsql SECURITY DEFINER SET search_path = majordhome, public`, `REVOKE ALL … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role`. Gardes en `IS NOT TRUE`. Une edge relit `{ error }` de chaque écriture.
- Migration unique `supabase/migrations/20261219_1_mensualisation_stripe.sql`, **sans `DROP TABLE`**. Une vue se recrée dans la migration qui change ses colonnes, avec ses `GRANT`.
- Montants en centimes entiers partout. Aucun IBAN, nom de banque ni détail de mandat stocké ou affiché : identifiants Stripe et états seulement.
- `src/lib/*.js` est la source ; les copies de `supabase/functions/_shared/` se régénèrent par `npm run sync:tournee-engine` et ne s'éditent jamais.
- Textes à l'écran et e-mails : français, accents corrects, aucune entreprise nommée.
- Commits : `type(mensualisation): phrase en français`, terminés par `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Le hook pre-commit lance ESLint : chaque commit laisse `npm run lint` vert.
- Pas de preview navigateur : tests Node, `deno test`, `deno check`, harnais de répétition, `npx vite build`, `npm run lint:errors`.
- `npm run audit:quality` ne se lance pas sous Windows avant la tâche 8 (ligne trop longue) : d'ici là, lancer les tests nommés dans chaque tâche. Aucune tâche avant la 8 n'ajoute de fichier de test Node ; elles complètent les fichiers existants.
- Tests Deno : `deno test --node-modules-dir=none --allow-env <fichier>`.

## Review Focus

1. **Double prélèvement au rejeu** : edge relancée après un arrêt brutal, deux passages en même temps, reprise après plus de 24 h (clé d'idempotence oubliée par Stripe). → Tâche 3 (prise atomique, bail, `paiement_different`), Tâche 5 (relecture des paiements du client avant toute nouvelle tentative).
2. **Événement qui n'est pas à nous** : paiement du webshop ou de Pennylane sans métadonnée, échéance d'une autre organisation, événement d'essai reçu en réel. → Tâche 1 (`effetEvenement`), Tâche 3 (`stripe_apply_event` cherche dans l'organisation du point de réception), Tâche 6.
3. **Rattrapage en rafale après une longue panne** : une échéance de plus de 10 jours n'est jamais prise, l'alerte part une seule fois. → Tâche 3, Tâche 5.
4. **Webhook rejoué, arrivé avant le retour de la page, avant que la tâche ait noté le paiement, ou dont l'écriture échoue** : une seule série d'échéances, un seul e-mail, un état qui ne recule jamais, 500 pour que Stripe rejoue. → Tâche 3, Tâche 4 (`finaliser`), Tâche 6.
5. **Signature fausse, rejouée ou calculée sur un corps reparsé** : horodatage hors tolérance, plusieurs `v1`, corps reformaté. → Tâche 2, Tâche 6.

## Décisions du plan

| Sujet | Décision | Pourquoi |
|---|---|---|
| Retrait de GoCardless | Au fil des tâches (le client et l'edge du webhook en tâche 4, l'écran en tâche 7), balayage final et test « plus aucune mention » en tâche 8 | `mensualisationFinaliser.ts` importe le client : le garder jusqu'à la fin laisserait des commits qui ne compilent pas |
| Jours fériés | `joursFeries` de `src/lib/datesFr.js`, ajouté à `PARTAGES` | L'avenant § 11 demande de réutiliser la liste du dépôt |
| Horaire de la tâche | pg_cron `*/10 5-7 * * 1-5` (UTC) ; l'edge n'agit que si l'heure de Paris est 7 ou 8 | pg_cron vit en UTC ; question ouverte 4 |
| Retard | Jours calendaires depuis `date_prevue`, comptés en SQL | Une seule règle, testée dans le harnais ; un pont de trois jours suivi d'une panne peut alerter un jour trop tôt, sans autre effet |
| Bail d'une prise | 30 minutes (`prise_at`) ; une panne laisse le bail courir | Empêche de reprendre la même échéance dans le passage ; elle revient au plus tard le lendemain |
| Coupe-circuit | 3 pannes de suite arrêtent le passage | Ne pas marteler Stripe pendant une panne |
| État `mise_en_place` | Session complète mais SetupIntent encore `processing` : `stripe_setup_intent_id` est noté, la page affiche « mise en place », le webhook répond 500 pour être rejoué | L'avenant § 5 veut cet écran ; il faut le déduire de la base |
| Client Stripe | Retrouvé par `stripe_customer_connu` (dernier client du même client Majord'home, même mode), sinon créé | « Créer ou retrouver » (avenant § 5) sans droit de recherche sur la clé |
| Signature invalide | 400 (498 avec GoCardless) ; organisation inactive : 503 | Stripe rejoue tout ce qui n'est pas 2xx ; un événement d'échec ne doit pas être perdu pendant une coupure |
| Alerte au bureau | Texte du registre `mensualisation_incident`, un e-mail par organisation et par passage, à l'adresse de réponse | Le cahier d'origine § 7 prévoyait ce texte ; un digest évite dix e-mails le même matin |
| 4 derniers caractères de la clé | Non affichés | L'avenant les permet sans les exiger ; il faudrait écrire un fragment de la clé dans `settings` |
| Champ rendu par `accept` | `mandat_url` (était `authorisation_url`) | Nom propre à GoCardless |
| Échéancier hors de l'année à l'activation | `erreur_interne`, journalisé, la ligne reste en attente puis est abandonnée | Cas limite (accord le dernier jour ouvert, signature le lendemain) ; les colonnes d'incident disparaissent avec l'avenant |
| `audit:quality` | `scripts/run-tests.mjs` lit `scripts/tests-audit-quality.txt` | La ligne dépasse 8191 caractères sous Windows |

---

## Fichiers

| Action | Fichier | Tâche |
|---|---|---|
| Modifier | `src/lib/mensualisation.js`, `scripts/mensualisation.test.mjs` | 1, 4, 7 |
| Modifier | `scripts/sync-tournee-engine.mjs` (`PARTAGES` += `datesFr`) ; copies régénérées de `_shared/` | 1 |
| Créer | `supabase/functions/_shared/stripe.ts`, `stripe.test.ts` | 2 |
| Créer | `supabase/migrations/20261219_1_mensualisation_stripe.sql` | 3 |
| Modifier | `scripts/migration-rehearsal/assert-mensualisation.sql` | 3 |
| Modifier | `supabase/functions/_shared/mensualisationFinaliser.ts`, `.test.ts` | 4 |
| Modifier | `supabase/functions/mensualisation/{index.ts,accepter.ts,commun.ts,gardes.js}`, `scripts/mensualisation-edge.test.mjs`, `src/pages/Mensualisation.jsx` | 4 |
| Supprimer | `supabase/functions/_shared/gocardless.ts`, `gocardless.test.ts`, `supabase/functions/gocardless-webhook/` | 4 |
| Créer | `supabase/functions/mensualisation-echeances/{index.ts,passage.ts,passage.test.ts}` | 5 |
| Modifier | `src/lib/mensualisationEmailTemplates.js`, `src/lib/emailsAutomatiques.js`, `scripts/emails-automatiques.test.mjs` | 5 |
| Créer | `supabase/functions/stripe-mensualisation-webhook/{index.ts,requete.ts,traiter.ts,index.test.ts}` | 6 |
| Modifier | `supabase/config.toml` | 4, 5, 6 |
| Créer | `src/shared/services/stripeSecrets.service.js`, `src/shared/hooks/useStripeSecrets.js`, `src/apps/artisan/pages/settings/entretiens/mensualisation/ConnexionStripe.jsx` | 7 |
| Modifier | `MensualisationTab.jsx`, `MensualisationSettings.jsx`, `mensualisation/OffreMensualisation.jsx`, `mensualisation/ChampSecret.jsx`, `mensualisation.service.js`, `src/lib/mensualisationLien.js`, `scripts/mensualisation-lien.test.mjs`, `MensualisationLienBouton.jsx`, `src/App.jsx` | 7 |
| Supprimer | `gocardlessSecrets.service.js`, `useGocardlessSecrets.js`, `mensualisation/ConnexionGoCardless.jsx` | 7 |
| Créer | `scripts/run-tests.mjs`, `scripts/run-tests.test.mjs`, `scripts/tests-audit-quality.txt` | 8 |
| Modifier | `package.json`, `docs/MODULE_MENSUALISATION.md`, `CLAUDE.md` | 8 |

---

### Task 1 : règles pures (`src/lib/mensualisation.js`)

**Files:** modifier `src/lib/mensualisation.js`, `scripts/mensualisation.test.mjs`, `scripts/sync-tournee-engine.mjs` ; régénérés : `supabase/functions/_shared/mensualisation.js`, `supabase/functions/_shared/datesFr.js` (nouveau).

Cette tâche **ajoute** ; elle ne retire rien de ce que l'edge `mensualisation` consomme encore (`urlParcoursSure`, `offreOuverte({ gocardlessActif })`, messages `gocardless_indisponible` et `echeancier_refuse` : tâche 4). Seule `effetEvenement` change de sens ; l'edge `gocardless-webhook`, qui l'appelle, est supprimée en tâche 4 et ses tests Deno ne sont plus lancés à partir d'ici.

**Interfaces (Consumes):** `joursFeries(annee: number) → string[]` de `src/lib/datesFr.js` (11 dates `AAAA-MM-JJ`, module pur sans import). Import relatif `./datesFr.js` : le seul import admis dans `mensualisation.js` (corriger l'en-tête qui dit « aucun import »).

**Interfaces (Produces):**
- `ETATS_MENSUALISATION`, `ETATS_ECHEANCE`, `ETATS_PAYES`, `transitionEcheancePermise` : **inchangés** (`versee` reste dans la liste, sans événement qui y mène).
- `RETARD_ALERTE_JOURS = 3`, `RETARD_BLOCAGE_JOURS = 10`, `HEURES_PRELEVEMENT = [7, 8]`.
- `estJourOuvre(date: 'AAAA-MM-JJ') → boolean` : lundi à vendredi, hors `joursFeries(année)`.
- `passageOuvert(instant = new Date()) → boolean` : `estJourOuvre(jourDeParis(instant))` et heure de Paris dans `HEURES_PRELEVEMENT`.
- `descriptionEcheance({ annee, rang, nbEcheances, numeroContrat }) → string`.
- `issuePrelevement({ ok, status, code, statutPaiement, paymentIntentId }) → { issue: 'soumise' | 'echouee' | 'panne', cause: string | null }` :
  - `ok` et `statutPaiement` ∈ `processing`, `succeeded` ⇒ `soumise`, cause `null` ;
  - `ok`, autre statut ⇒ `echouee`, cause `statut_<statutPaiement>` ;
  - pas `ok` et `paymentIntentId` présent ⇒ `echouee`, cause `code` ;
  - pas `ok`, sans paiement ⇒ `panne`, cause `code` ou `http_<status>` si le code est vide.
- `effetEvenement(evenement) → objet` où `evenement` est l'événement Stripe `{ id, type, livemode, data: { object } }`. « uuid » = `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`.

  | `type` (et condition) | Rendu |
  |---|---|
  | `checkout.session.completed`, `object.mode === 'setup'`, `metadata.mensualisation_id` uuid | `{ cible: 'finaliser', mensualisation_id, session_id }` |
  | `checkout.session.expired`, mêmes conditions | `{ cible: 'mensualisation', etat: 'abandonnee', mensualisation_id, session_id }` |
  | `payment_intent.processing`, `metadata.mensualisation_id` et `metadata.echeance_id` uuid | `{ cible: 'echeance', etat: 'soumise', payment_intent_id, echeance_id, mensualisation_id, cause: null }` |
  | `payment_intent.succeeded`, idem | `etat: 'confirmee'` |
  | `payment_intent.payment_failed`, idem | `etat: 'echouee'`, `cause` = `last_payment_error.code` ?? `last_payment_error.decline_code` ?? `null` |
  | `payment_intent.canceled`, idem | `etat: 'annulee'`, `cause` = `cancellation_reason` ?? `null` |
  | `charge.dispute.created`, `object.payment_intent` texte non vide | `{ cible: 'echeance', etat: 'rejetee', payment_intent_id, echeance_id: null, mensualisation_id: null, cause: object.reason ?? null }` |
  | `mandate.updated`, `object.status === 'inactive'` | `{ cible: 'mensualisation', etat: 'resiliee', mandate_id: object.id }` |
  | tout le reste | `{ cible: 'aucun' }` |

  `cause` tronquée à 200 caractères.
- `evenementReduit(evenement) → { id, type, created, livemode, objet: { id, object, status, mode, payment_intent, metadata: { org_id, mensualisation_id, echeance_id, contract_id } } }` : liste fermée, `null` pour ce qui manque. C'est la seule forme consignée en base.
- `MESSAGES_MENSUALISATION.stripe_indisponible` = « Le service de prélèvement ne répond pas pour le moment. Réessayez dans quelques minutes. » (ajouté ; l'ancien code reste jusqu'à la tâche 4).

- [ ] **Tests qui échouent** dans `scripts/mensualisation.test.mjs` (remplacer le test `effetEvenement` existant, ajouter les autres) :

```js
const M = '11111111-1111-4111-8111-111111111111';
const E = '22222222-2222-4222-8222-222222222222';
const evt = (type, object, livemode = false) => ({ id: 'evt_1', type, created: 1800000000, livemode, data: { object } });
const pi = (extra = {}) => ({ id: 'pi_1', object: 'payment_intent', status: 'processing', metadata: { org_id: 'o', mensualisation_id: M, echeance_id: E }, ...extra });

test('effetEvenement : chaque ligne du tableau de l’avenant § 5', () => {
  const base = { cible: 'echeance', payment_intent_id: 'pi_1', echeance_id: E, mensualisation_id: M };
  assert.deepEqual(effetEvenement(evt('payment_intent.processing', pi())), { ...base, etat: 'soumise', cause: null });
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi())), { ...base, etat: 'confirmee', cause: null });
  assert.deepEqual(effetEvenement(evt('payment_intent.payment_failed', pi({ last_payment_error: { code: 'debit_not_authorized' } }))), { ...base, etat: 'echouee', cause: 'debit_not_authorized' });
  assert.deepEqual(effetEvenement(evt('payment_intent.canceled', pi({ cancellation_reason: 'abandoned' }))), { ...base, etat: 'annulee', cause: 'abandoned' });
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_1', object: 'dispute', payment_intent: 'pi_1', reason: 'general' })),
    { cible: 'echeance', etat: 'rejetee', payment_intent_id: 'pi_1', echeance_id: null, mensualisation_id: null, cause: 'general' });
  assert.deepEqual(effetEvenement(evt('mandate.updated', { id: 'mandate_1', object: 'mandate', status: 'inactive' })), { cible: 'mensualisation', etat: 'resiliee', mandate_id: 'mandate_1' });
  const session = { id: 'cs_1', object: 'checkout.session', mode: 'setup', metadata: { mensualisation_id: M } };
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', session)), { cible: 'finaliser', mensualisation_id: M, session_id: 'cs_1' });
  assert.deepEqual(effetEvenement(evt('checkout.session.expired', session)), { cible: 'mensualisation', etat: 'abandonnee', mensualisation_id: M, session_id: 'cs_1' });
});

test('effetEvenement : rien pour ce qui n’est pas à la mensualisation (Review Focus 2)', () => {
  const aucun = { cible: 'aucun' };
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: {} }))), aucun); // webshop, Pennylane
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: { mensualisation_id: M } }))), aucun);
  assert.deepEqual(effetEvenement(evt('payment_intent.succeeded', pi({ metadata: { mensualisation_id: 'x', echeance_id: E } }))), aucun);
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', { id: 'cs_2', mode: 'payment', metadata: { mensualisation_id: M } })), aucun);
  assert.deepEqual(effetEvenement(evt('checkout.session.completed', { id: 'cs_3', mode: 'setup', metadata: {} })), aucun);
  assert.deepEqual(effetEvenement(evt('mandate.updated', { id: 'mandate_1', status: 'active' })), aucun);
  assert.deepEqual(effetEvenement(evt('charge.dispute.created', { id: 'dp_2', reason: 'general' })), aucun);
  assert.deepEqual(effetEvenement(evt('invoice.paid', {})), aucun);
  assert.deepEqual(effetEvenement(null), aucun);
});

test('evenementReduit : liste fermée, aucune donnée du client', () => {
  const brut = evt('checkout.session.completed', { id: 'cs_1', object: 'checkout.session', mode: 'setup', status: 'complete',
    customer_details: { email: 'jeanne@exemple.fr', name: 'Jeanne Martin' }, metadata: { mensualisation_id: M, autre: 'x' } });
  assert.deepEqual(evenementReduit(brut), { id: 'evt_1', type: 'checkout.session.completed', created: 1800000000, livemode: false,
    objet: { id: 'cs_1', object: 'checkout.session', status: 'complete', mode: 'setup', payment_intent: null,
      metadata: { org_id: null, mensualisation_id: M, echeance_id: null, contract_id: null } } });
  assert.ok(!JSON.stringify(evenementReduit(brut)).includes('jeanne'));
});

test('passageOuvert : jours ouvrés, 7 h et 8 h de Paris seulement', () => {
  assert.equal(passageOuvert(new Date('2027-03-10T06:00:00Z')), true);  // mercredi 7 h, heure d'hiver
  assert.equal(passageOuvert(new Date('2027-03-10T07:50:00Z')), true);  // 8 h 50
  assert.equal(passageOuvert(new Date('2027-03-10T08:00:00Z')), false); // 9 h
  assert.equal(passageOuvert(new Date('2027-07-12T05:00:00Z')), true);  // lundi 7 h, heure d'été
  assert.equal(passageOuvert(new Date('2027-07-12T04:59:00Z')), false); // 6 h 59
  assert.equal(passageOuvert(new Date('2027-07-10T05:00:00Z')), false); // samedi
  assert.equal(passageOuvert(new Date('2027-07-11T05:00:00Z')), false); // dimanche
  assert.equal(passageOuvert(new Date('2027-07-14T05:00:00Z')), false); // 14 juillet
  assert.equal(passageOuvert(new Date('2027-03-29T05:00:00Z')), false); // lundi de Pâques 2027
  assert.equal(passageOuvert(new Date('2027-05-06T05:00:00Z')), false); // Ascension 2027
});

test('estJourOuvre', () => {
  assert.equal(estJourOuvre('2027-02-10'), true);
  assert.equal(estJourOuvre('2027-05-17'), false); // lundi de Pentecôte
  assert.equal(estJourOuvre('2027-12-25'), false); // samedi et férié
});

test('issuePrelevement : soumise, échouée, panne', () => {
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'processing', paymentIntentId: 'pi_1' }), { issue: 'soumise', cause: null });
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'succeeded', paymentIntentId: 'pi_1' }), { issue: 'soumise', cause: null });
  assert.deepEqual(issuePrelevement({ ok: true, statutPaiement: 'requires_payment_method', paymentIntentId: 'pi_1' }), { issue: 'echouee', cause: 'statut_requires_payment_method' });
  assert.deepEqual(issuePrelevement({ ok: false, status: 402, code: 'debit_not_authorized', paymentIntentId: 'pi_1' }), { issue: 'echouee', cause: 'debit_not_authorized' });
  for (const r of [{ status: 0, code: 'reseau' }, { status: 500, code: 'api_error' }, { status: 429, code: 'rate_limit' },
    { status: 401, code: 'invalid_api_key' }, { status: 400, code: 'parameter_unknown' }, { status: 409, code: 'idempotency_key_in_use' }]) {
    assert.deepEqual(issuePrelevement({ ok: false, ...r, paymentIntentId: null }), { issue: 'panne', cause: r.code });
  }
  assert.deepEqual(issuePrelevement({ ok: false, status: 503, code: '', paymentIntentId: null }), { issue: 'panne', cause: 'http_503' });
});

test('descriptionEcheance et seuils', () => {
  assert.equal(descriptionEcheance({ annee: 2027, rang: 3, nbEcheances: 12, numeroContrat: 'CTR-00457' }), 'Entretien 2027 — échéance 3/12 — contrat CTR-00457');
  assert.equal(descriptionEcheance({ annee: 2027, rang: 1, nbEcheances: 1, numeroContrat: '' }), 'Entretien 2027 — échéance 1/1');
  assert.equal(RETARD_ALERTE_JOURS, 3);
  assert.equal(RETARD_BLOCAGE_JOURS, 10);
  assert.deepEqual(HEURES_PRELEVEMENT, [7, 8]);
});
```

Le test « constantes d'états » existant reste tel quel (il prouve que les listes n'ont pas bougé). Le test « chaque code a son message » reçoit `stripe_indisponible`.

- [ ] Lancer : `node --test scripts/mensualisation.test.mjs` → échec (exports absents).
- [ ] Implémenter. `scripts/sync-tournee-engine.mjs` : ajouter `'datesFr'` à `PARTAGES`. `npm run sync:tournee-engine`.
- [ ] Vérifier : `node --test scripts/mensualisation.test.mjs scripts/dates-fr.test.mjs scripts/tournee/sync-engine.test.mjs` → vert ; `npm run lint:errors` → 0 erreur.
- [ ] Commit : `feat(mensualisation): événements Stripe, jours ouvrés et issue d'un prélèvement`.

---

### Task 2 : client Stripe et signature (`supabase/functions/_shared/stripe.ts`)

**Files:** créer `supabase/functions/_shared/stripe.ts`, `supabase/functions/_shared/stripe.test.ts`.

**Interfaces (Consumes):** `timingSafeEqual(a: string, b: string): boolean` de `_shared/auth.ts` ; RPC existante `org_secret_read(p_org_id uuid, p_key text) → text | null`.

**Interfaces (Produces):**

```ts
export const STRIPE_API_VERSION = "2026-09-30.endive";
export type StripeMode = "test" | "live";
export type StripeResultat<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; type: string | null; message: string; paymentIntentId: string | null };

/** 'test' pour rk_test_…, 'live' pour rk_live_…, null pour tout le reste (sk_, pk_, vide). */
export function modeDeLaCle(cle: string): StripeMode | null;

export function creerStripe(opts: { cleRestreinte: string; fetchImpl?: typeof fetch; timeoutMs?: number }): {
  creerClient(p: { email: string; nom: string; metadata: Record<string, string>; idempotencyKey: string }): Promise<StripeResultat<{ id: string }>>;
  creerSessionMandat(p: { customerId: string; paymentMethodConfiguration: string; successUrl: string; cancelUrl: string;
    metadata: Record<string, string>; idempotencyKey: string }): Promise<StripeResultat<{ id: string; url: string; expiresAt: number; livemode: boolean }>>;
  lireSession(id: string): Promise<StripeResultat<{ id: string; status: string; mode: string; setupIntentId: string | null; customerId: string | null; mensualisationId: string | null; livemode: boolean }>>;
  lireSetupIntent(id: string): Promise<StripeResultat<{ status: string; customerId: string | null; paymentMethodId: string | null; mandateId: string | null }>>;
  lireMoyenPaiement(id: string): Promise<StripeResultat<{ type: string }>>;
  lireMandat(id: string): Promise<StripeResultat<{ status: string }>>;
  creerPaiement(p: { customerId: string; paymentMethodId: string; mandateId: string; paymentMethodConfiguration: string;
    montantCentimes: number; description: string; metadata: Record<string, string>; idempotencyKey: string }): Promise<StripeResultat<{ id: string; status: string }>>;
  listerPaiementsClient(customerId: string): Promise<StripeResultat<{ paiements: Array<{ id: string; status: string; echeanceId: string | null }>; complet: boolean }>>;
};
export type StripeClient = ReturnType<typeof creerStripe>;

/** Client de l'organisation. null si settings.stripe.mode n'est ni test ni live, si payment_method_configuration ne
 *  suit pas /^pmc_[A-Za-z0-9]+$/, si la clé manque au coffre, ou si modeDeLaCle(clé) ≠ mode. */
export async function clientStripeOrg(admin: SupabaseClient, orgId: string, settings: Record<string, unknown> | null | undefined):
  Promise<{ client: StripeClient; mode: StripeMode; paymentMethodConfiguration: string } | null>;

/** Stripe-Signature : `t=<secondes>,v1=<hex>[,v1=<hex>…]`. Ne lève jamais. */
export async function signatureStripeValide(corpsBrut: string, entete: string, secret: string,
  opts?: { maintenant?: () => number /* ms */; toleranceS?: number /* défaut 300 */ }): Promise<boolean>;
```

Valeurs imposées :
- Base `https://api.stripe.com`. En-têtes de tout appel : `Authorization: Bearer <clé>`, `Stripe-Version: 2026-09-30.endive` ; de tout `POST` en plus : `Content-Type: application/x-www-form-urlencoded`, `Idempotency-Key` (toujours celle reçue : le client n'en invente jamais).
- Corps encodé par un encodeur à crochets (`metadata[org_id]=…`, `setup_intent_data[metadata][mensualisation_id]=…`), valeurs passées par `encodeURIComponent`.
- `POST /v1/customers` : `email`, `name`, `preferred_locales[0]=fr`, `metadata[…]`.
- `POST /v1/checkout/sessions` : `mode=setup`, `currency=eur`, `customer`, `payment_method_configuration`, `success_url`, `cancel_url`, `locale=fr`, `metadata[…]`, `setup_intent_data[metadata][…]` (les mêmes). Rend `url`, `expires_at`, `livemode`.
- `GET /v1/checkout/sessions/<id>`, `GET /v1/setup_intents/<id>`, `GET /v1/payment_methods/<id>`, `GET /v1/mandates/<id>`. `mensualisationId` = `metadata.mensualisation_id`.
- `POST /v1/payment_intents` : `amount`, `currency=eur`, `customer`, `payment_method`, `mandate`, `off_session=true`, `confirm=true`, `payment_method_configuration`, `automatic_payment_methods[enabled]=true`, `automatic_payment_methods[allow_redirects]=never`, `description`, `metadata[…]`. Montant non entier ou ≤ 0 : `{ ok: false, status: 0, code: 'montant_invalide' }` sans réseau.
- `GET /v1/payment_intents?customer=<id>&limit=100` : `echeanceId` = `metadata.echeance_id`, `complet` = `has_more !== true`.
- Aucune méthode n'envoie `payment_method_types`.
- Erreur HTTP : `code` = `error.code` ?? `error.type` ?? `http_<status>` ; `type` = `error.type` ; `paymentIntentId` = `error.payment_intent.id` ?? `null`. Réseau, délai (20 s par défaut), corps illisible sur un 2xx : `status: 0`, `code: 'reseau'`. Réponse 2xx sans les champs attendus : `code: 'reponse_invalide'`. Aucune méthode ne lève. La clé est retirée de tout message d'erreur.
- `signatureStripeValide` : charge signée `` `${t}.${corpsBrut}` `` ; HMAC-SHA256 hexadécimal avec le secret tel quel (`whsec_…`, en UTF-8) ; vrai si `|maintenant − t| ≤ toleranceS` et si **un** des `v1` égale l'attendu par `timingSafeEqual` ; `v0` ignoré ; secret vide, en-tête sans `t` ou sans `v1`, `t` non entier ⇒ faux.

- [ ] **Tests qui échouent** `supabase/functions/_shared/stripe.test.ts`, avec un `fetchImpl` simulé qui note `url`, `method`, `headers`, `body` :

```ts
Deno.test("creerPaiement : hors session, configuration dédiée, jamais payment_method_types", async () => {
  const { appels, fetchImpl } = fauxFetch(200, { id: "pi_1", status: "processing" });
  const s = creerStripe({ cleRestreinte: "rk_test_abcdefghij", fetchImpl });
  const r = await s.creerPaiement({ customerId: "cus_1", paymentMethodId: "pm_1", mandateId: "mandate_1", paymentMethodConfiguration: "pmc_1",
    montantCentimes: 1775, description: "Entretien 2027 — échéance 3/12 — contrat CTR-00457",
    metadata: { org_id: ORG, mensualisation_id: M, echeance_id: E }, idempotencyKey: `mens-echeance-${E}` });
  assertEquals(r, { ok: true, data: { id: "pi_1", status: "processing" } });
  const a = appels[0];
  assertEquals(a.url, "https://api.stripe.com/v1/payment_intents");
  assertEquals(a.method, "POST");
  assertEquals(a.headers["Authorization"], "Bearer rk_test_abcdefghij");
  assertEquals(a.headers["Stripe-Version"], "2026-09-30.endive");
  assertEquals(a.headers["Content-Type"], "application/x-www-form-urlencoded");
  assertEquals(a.headers["Idempotency-Key"], `mens-echeance-${E}`);
  assertEquals(Object.fromEntries(new URLSearchParams(a.body)), {
    amount: "1775", currency: "eur", customer: "cus_1", payment_method: "pm_1", mandate: "mandate_1",
    off_session: "true", confirm: "true", payment_method_configuration: "pmc_1",
    "automatic_payment_methods[enabled]": "true", "automatic_payment_methods[allow_redirects]": "never",
    description: "Entretien 2027 — échéance 3/12 — contrat CTR-00457",
    "metadata[org_id]": ORG, "metadata[mensualisation_id]": M, "metadata[echeance_id]": E });
  assert(!a.body.includes("payment_method_types"));
});

Deno.test("signatureStripeValide (Review Focus 5)", async () => {
  const secret = "whsec_test_123", corps = '{ "id":"evt_1",  "type":"x" }', t = 1_800_000_000;
  const v1 = await hmacHex(secret, `${t}.${corps}`); // aide du test : HMAC-SHA256 hexadécimal
  const a = { maintenant: () => t * 1000 };
  assert(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, a));
  assert(await signatureStripeValide(corps, `t=${t},v1=${"0".repeat(64)},v1=${v1}`, secret, a)); // secret en rotation
  assert(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t + 300) * 1000 }));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t + 301) * 1000 })));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, secret, { maintenant: () => (t - 301) * 1000 })));
  assert(!(await signatureStripeValide(corps.replace("  ", " "), `t=${t},v1=${v1}`, secret, a))); // corps reformaté
  assert(!(await signatureStripeValide(corps, `t=${t + 1},v1=${v1}`, secret, a)));
  assert(!(await signatureStripeValide(corps, `t=${t},v0=${v1}`, secret, a)));
  assert(!(await signatureStripeValide(corps, `t=${t},v1=${v1}`, "", a)));
  assert(!(await signatureStripeValide(corps, "", secret, a)));
  assert(!(await signatureStripeValide(corps, `v1=${v1}`, secret, a)));
});
```

  Et, sur le même modèle (URL, méthode, en-têtes, corps décodé, valeur rendue) :
  - `creerSessionMandat` : corps = `mode=setup`, `currency=eur`, `customer=cus_1`, `payment_method_configuration=pmc_1`, `success_url`, `cancel_url`, `locale=fr`, `metadata[mensualisation_id]`, `setup_intent_data[metadata][mensualisation_id]` ; clé `mens-session-<M>` ; rend `{ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expiresAt: 1800086400, livemode: false }` ; pas de `payment_method_types` ;
  - `creerClient` : clé `mens-client-<M>` ; `lireSession`, `lireSetupIntent`, `lireMoyenPaiement`, `lireMandat` : `GET`, pas d'`Idempotency-Key`, champs rendus ;
  - `listerPaiementsClient` : URL exacte, `echeanceId` lu, `complet: false` quand `has_more` est vrai ;
  - 402 `{ error: { type: "card_error", code: "debit_not_authorized", payment_intent: { id: "pi_9" } } }` ⇒ `{ ok: false, status: 402, code: "debit_not_authorized", type: "card_error", paymentIntentId: "pi_9" }` ;
  - 500 ⇒ `ok: false` sans exception ; `fetch` qui rejette avec un message contenant la clé ⇒ `code: "reseau"`, la clé absente de `message` ; délai dépassé ⇒ `reseau` ; 200 sans `id` ⇒ `reponse_invalide` ;
  - `creerPaiement` avec `montantCentimes: 17.5` ou `0` ⇒ `montant_invalide`, aucun appel ;
  - `modeDeLaCle("rk_test_x") === "test"`, `"rk_live_x"` ⇒ `"live"`, `"sk_live_x"`, `"pk_test_x"`, `""` ⇒ `null` ;
  - `clientStripeOrg` (faux `admin.rpc`) : `null` pour un mode absent, un `pmc` mal formé, une clé absente, une clé `rk_live_` avec `mode: "test"`, une clé `sk_test_` ; sinon `{ mode: "test", paymentMethodConfiguration: "pmc_1" }` et un client.

- [ ] Lancer : `deno test --node-modules-dir=none --allow-env supabase/functions/_shared/stripe.test.ts` → échec (module absent).
- [ ] Implémenter (même structure que `_shared/gocardless.ts` : `appeler` qui ne lève jamais, `executer` qui extrait les champs).
- [ ] Vérifier : même commande → vert ; `deno check supabase/functions/_shared/stripe.ts`.
- [ ] Commit : `feat(mensualisation): client Stripe et contrôle de la signature du webhook`.

---

### Task 3 : migration `20261219_1_mensualisation_stripe.sql` et harnais

**Files:** créer `supabase/migrations/20261219_1_mensualisation_stripe.sql` ; modifier `scripts/migration-rehearsal/assert-mensualisation.sql` (réécrit pour l'état final).

Lire d'abord `supabase/migrations/20261217_1_mensualisation.sql` (état de départ, appliquée en production, tables vides) : son idiome est à garder. La migration d'origine ne se modifie pas.

**Interfaces (Consumes):** tables et fonctions de `20261217_1` ; `majordhome.mensualisation_transition_permise(text, text)` et `majordhome.mensualisation_recalculer_etat(uuid)` (**inchangées**) ; `core.organizations.settings` ; stubs `cron.schedule` et `vault.decrypted_secrets` du harnais.

**Interfaces (Produces):**

*Colonnes.*
- `majordhome.contract_mensualisations` : `gc_customer_id` → `stripe_customer_id`, `gc_billing_request_id` → `stripe_session_id`, `gc_flow_url` → `stripe_session_url`, `gc_flow_expires_at` → `stripe_session_expires_at`, `gc_mandate_id` → `stripe_mandate_id` (renommées) ; ajoutées `stripe_setup_intent_id text`, `stripe_payment_method_id text`, `stripe_livemode boolean` ; supprimées `gc_flow_id`, `gc_instalment_schedule_id`, `incident_code`, `incident_at`, `incident_notifie_at`. Index : `contract_mensualisations_billing_request_idx` → `contract_mensualisations_session_idx`.
- `majordhome.mensualisation_echeances` : `gc_payment_id` → `stripe_payment_intent_id` (index unique partiel renommé `mensualisation_echeances_payment_intent_uniq`) ; ajoutées `prise_at timestamptz`, `tentatives integer NOT NULL DEFAULT 0 CHECK (tentatives >= 0)`, `alerte_retard_at timestamptz`, `alerte_blocage_at timestamptz` ; index partiel `mensualisation_echeances_dues_idx (date_prevue) WHERE etat = 'prevue' AND stripe_payment_intent_id IS NULL`.
- `majordhome.gocardless_events` → `majordhome.stripe_events` (mêmes colonnes ; index, trigger et policy renommés ; toujours aucun `GRANT` à `authenticated`). `resource_type` = le type sans son dernier segment (`payment_intent`, `checkout.session`, `charge.dispute`), `action` = le dernier segment.

*Vues* (supprimées en tête de migration, recréées `WITH (security_invoker = true)`, `REVOKE ALL … FROM PUBLIC, anon, authenticated` puis `GRANT SELECT … TO authenticated, service_role`) :
- `public.majordhome_contract_mensualisations` : `id, org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement, accord_nom, accord_at, accord_email, accord_empreinte, accord_texte, stripe_customer_id, stripe_session_id, stripe_session_expires_at, stripe_setup_intent_id, stripe_payment_method_id, stripe_mandate_id, stripe_livemode, confirmation_sent_at, resiliee_at, resiliee_par, resiliation_motif, created_at, updated_at`. Sans `accord_ip`, `accord_navigateur`, `stripe_session_url`.
- `public.majordhome_mensualisation_echeances` : `id, org_id, mensualisation_id, rang, date_prevue, montant_centimes, stripe_payment_intent_id, etat, prise_at, tentatives, alerte_retard_at, alerte_blocage_at, dernier_evenement_at, derniere_cause, created_at, updated_at`.

*Fonctions supprimées* : `public.gocardless_apply_event(uuid, jsonb, jsonb)`, `public.gocardless_event_classer(uuid, text, text)`, `public.mensualisation_lier_demande(uuid, jsonb)`, `public.mensualisation_rattacher_paiements(uuid, jsonb)`.

*RPC* (toutes : `SECURITY DEFINER`, `SET search_path = majordhome, public`, retour `jsonb`, `REVOKE ALL … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role`) :

| RPC | Paramètres | Retour |
|---|---|---|
| `mensualisation_contexte(p_contract_id uuid)` | — | comme aujourd'hui, avec : `mensualisation` aux clés `stripe_customer_id, stripe_session_id, stripe_session_url, stripe_session_expires_at, stripe_setup_intent_id, stripe_payment_method_id, stripe_mandate_id, stripe_livemode` (plus aucune clé `gc_*`) ; ses `echeances` portent `stripe_payment_intent_id` ; nouvelle clé racine `stripe_customer_connu` (texte ou `null`) ; `settings` : sous-objet `stripe` à la place de `gocardless` |
| `mensualisation_accord_enregistrer(p_contract_id uuid, p_payload jsonb)` | charge utile inchangée | `{ ok: true, id, reprise: false }`, `{ ok: true, id, reprise: true, session_url }`, ou `{ ok: false, code }` ; codes inchangés (`parametres_invalides`, `nom_requis`, `contrat_inconnu`, `deja_mensualise`, `contrat_inactif`, `offre_modifiee`) |
| `mensualisation_lier_session(p_id uuid, p_payload jsonb)` | `{ customer_id, session_id, session_url, session_expires_at, livemode }` | `{ ok: true }` ; codes `parametres_invalides`, `mensualisation_inconnue`, `etat_invalide`, `deja_liee` |
| `mensualisation_activer(p_id uuid, p_payload jsonb)` | `{ customer_id, setup_intent_id, payment_method_id, mandate_id, echeances: [{ rang, date, montant_centimes }] }` | `{ ok: true, deja: false }`, `{ ok: true, deja: true, confirmation_envoyee }` ; codes `parametres_invalides`, `mensualisation_inconnue`, `etat_invalide`, `echeancier_incoherent`, `client_different` |
| `mensualisation_noter(p_id uuid, p_patch jsonb)` | clés admises : `confirmation_sent_at`, `stripe_setup_intent_id` | `{ ok: true }` ; codes `parametres_invalides`, `mensualisation_inconnue`, `setup_intent_deja_pose` |
| `mensualisation_echeances_prendre(p_aujourdhui date, p_retard_max_jours int)` | — | `{ ok: true, echeance: null }` ou `{ ok: true, echeance: { id, org_id, mensualisation_id, contract_id, contract_number, annee, rang, nb_echeances, date_prevue, montant_centimes, tentatives, stripe_customer_id, stripe_payment_method_id, stripe_mandate_id, stripe_livemode, payment_method_configuration } }` ; code `parametres_invalides` |
| `mensualisation_echeance_noter(p_id uuid, p_payload jsonb)` | `{ issue: 'soumise' \| 'echouee' \| 'panne' \| 'alerte_retard' \| 'alerte_blocage', payment_intent_id?, cause? }` | `{ ok: true, effet, mensualisation_id, mensualisation_etat }` avec `effet` ∈ `echeance_soumise`, `echeance_echouee`, `panne_notee`, `alerte_notee`, `sans_changement` ; codes `parametres_invalides`, `echeance_inconnue`, `paiement_different` |
| `mensualisation_echeances_a_signaler(p_aujourdhui date, p_retard_alerte_jours int, p_retard_blocage_jours int)` | — | `{ ok: true, echeances: [{ id, org_id, motif: 'retard' \| 'blocage', retard_jours, rang, nb_echeances, date_prevue, montant_centimes, contract_number, client_nom, tentatives, derniere_cause }] }` |
| `stripe_apply_event(p_org_id uuid, p_event jsonb, p_effet jsonb)` | `p_event` = sortie de `evenementReduit` (`{ id, type, created, livemode, objet }`) ; `p_effet` = sortie de `effetEvenement` | `{ ok: true, nouveau, effet, mensualisation_id }` ; codes `parametres_invalides`, `organisation_inconnue` ; `effet` consigné ∈ `finaliser`, `echeance_soumise`, `echeance_confirmee`, `echeance_echouee`, `echeance_annulee`, `echeance_rejetee`, `transition_refusee`, `mensualisation_resiliee`, `mensualisation_abandonnee`, `sans_changement`, `etranger`, `paiement_different`, `effet_invalide` |

*Règles imposées.*
- **En tête de migration** : garde `DO $$ … RAISE EXCEPTION` si l'une des trois tables porte une ligne (la migration suppose des tables vides) ; puis `DROP VIEW` des deux vues, `DROP FUNCTION` des fonctions supprimées, puis les `ALTER`.
- `mensualisation_accord_enregistrer` : même corps qu'aujourd'hui ; l'abandon d'une attente porte sur `stripe_session_expires_at < now()` ou (`stripe_session_expires_at IS NULL` et `accord_at < now() - interval '1 hour'`) ; la reprise rend `session_url`.
- `mensualisation_lier_session` : ligne `en_attente_mandat` seulement ; `session_url` en `https://`, 1000 caractères au plus ; `livemode` booléen obligatoire ; une autre session que celle déjà liée ⇒ `deja_liee`. Pose `stripe_customer_id`, `stripe_session_id`, `stripe_session_url`, `stripe_session_expires_at`, `stripe_livemode`.
- `mensualisation_activer` : mêmes contrôles d'échéancier qu'aujourd'hui (N rangs 1..N, somme = montant annuel, dates dans l'année, strictement croissantes) ; `customer_id` différent de `stripe_customer_id` de la ligne ⇒ `client_different` ; pose `stripe_setup_intent_id`, `stripe_payment_method_id`, `stripe_mandate_id`, passe `active`. Déjà `active`, `en_defaut` ou `terminee` ⇒ `deja: true`, rien n'est écrit.
- `mensualisation_noter` : `confirmation_sent_at`, la première date reste ; `stripe_setup_intent_id` posé une fois (même valeur sans effet, autre valeur ⇒ `setup_intent_deja_pose`).
- `mensualisation_contexte.stripe_customer_connu` : le `stripe_customer_id` non nul le plus récent des mensualisations de la même organisation et du même `client_id` dont `stripe_livemode = ((settings #>> '{stripe,mode}') = 'live')`.
- `mensualisation_echeances_prendre` prend **une** échéance, atomiquement :

```sql
WITH cible AS (
  SELECT e.id
    FROM majordhome.mensualisation_echeances e
    JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id
    JOIN core.organizations o ON o.id = m.org_id
   WHERE e.etat = 'prevue' AND e.stripe_payment_intent_id IS NULL
     AND e.date_prevue <= p_aujourdhui AND p_aujourdhui - e.date_prevue <= p_retard_max_jours
     AND (e.prise_at IS NULL OR e.prise_at < now() - interval '30 minutes')
     AND m.etat IN ('active', 'en_defaut')
     AND m.stripe_customer_id IS NOT NULL AND m.stripe_payment_method_id IS NOT NULL AND m.stripe_mandate_id IS NOT NULL
     AND (o.settings #>> '{stripe,enabled}') = 'true'
     AND m.stripe_livemode = ((o.settings #>> '{stripe,mode}') = 'live')
   ORDER BY e.date_prevue, e.id
   LIMIT 1
   FOR UPDATE OF e SKIP LOCKED)
UPDATE majordhome.mensualisation_echeances e
   SET prise_at = now(), tentatives = e.tentatives + 1
  FROM cible WHERE e.id = cible.id
RETURNING e.*;
```

  `payment_method_configuration` rendu = `settings #>> '{stripe,payment_method_configuration}'` de l'organisation.
- `mensualisation_echeance_noter`, sous verrou de la ligne : un `payment_intent_id` reçu alors que l'échéance en porte un autre ⇒ `paiement_different`, rien n'est écrit. `soumise` exige `payment_intent_id`, le pose, passe `prevue` → `soumise`. `echouee` pose le paiement s'il est donné, applique la transition si `mensualisation_transition_permise` l'admet, note `derniere_cause`, appelle `mensualisation_recalculer_etat`. `panne` note `derniere_cause` et ne touche ni l'état ni `prise_at`. `alerte_retard` / `alerte_blocage` : `COALESCE(colonne, now())`. Un état déjà plus avancé (le webhook est passé avant) ⇒ `sans_changement`, jamais de recul.
- `mensualisation_echeances_a_signaler` : échéances `prevue`, sans paiement, d'une mensualisation `active` ou `en_defaut` d'une organisation où Stripe est activé ; `blocage` si `p_aujourdhui - date_prevue > p_retard_blocage_jours` et `alerte_blocage_at IS NULL` ; sinon `retard` si `p_aujourdhui - date_prevue >= p_retard_alerte_jours` et `alerte_retard_at IS NULL`. `client_nom` = prénom et nom du client.
- `stripe_apply_event` : consigne une fois par `(org_id, event_id)` ; rejoué ⇒ `{ nouveau: false, effet, mensualisation_id }` déjà consignés, rien n'est réappliqué. Tout se cherche **dans `p_org_id`**.
  - cible `echeance`, état ∈ `soumise`, `confirmee`, `echouee`, `annulee`, `rejetee` : l'échéance dont `stripe_payment_intent_id = p_effet.payment_intent_id` ; à défaut, celle dont `id = p_effet.echeance_id` — si elle ne porte aucun paiement, il est posé ; si elle en porte un autre ⇒ `paiement_different`, sans effet. Introuvable ⇒ `etranger`. Transition permise ⇒ état, `dernier_evenement_at = to_timestamp(created)`, `derniere_cause`, puis `mensualisation_recalculer_etat` ; sinon `transition_refusee`.
  - cible `mensualisation`, état `resiliee` : par `stripe_mandate_id = p_effet.mandate_id` ; `active` ou `en_defaut` ⇒ `resiliee`, `resiliee_at = now()`, `resiliation_motif = 'mandat'`, échéances `prevue` ⇒ `annulee` (une `soumise` suit ses propres événements).
  - cible `mensualisation`, état `abandonnee` : `id = p_effet.mensualisation_id` et `stripe_session_id = p_effet.session_id` ; `en_attente_mandat` ⇒ `abandonnee`.
  - cible `finaliser` : `id = p_effet.mensualisation_id` et `stripe_session_id = p_effet.session_id` ⇒ consigné `finaliser`, `mensualisation_id` rendu ; introuvable ⇒ `etranger`.
  - cible `aucun` ⇒ `etranger`. Tout autre couple ⇒ `effet_invalide`. Ligne trouvée sans changement ⇒ `sans_changement`.
- **Tâche pg_cron**, en fin de migration, sur le modèle de `20261113_2_assistant_pieces_cron.sql` (même adresse de projet, même lecture de `mdh_cron_secret` au coffre) : `cron.unschedule('mensualisation-echeances')` dans un `DO` qui avale l'erreur, puis `cron.schedule('mensualisation-echeances', '*/10 5-7 * * 1-5', …)` vers `/functions/v1/mensualisation-echeances`, `body := '{}'::jsonb`, `timeout_milliseconds := 150000`, appel seulement `WHERE EXISTS` une échéance `prevue`, sans paiement, `date_prevue <= (now() AT TIME ZONE 'Europe/Paris')::date`, `alerte_blocage_at IS NULL`.
- En-tête de la migration : ce qu'elle fait, renvoi à l'avenant, bloc « RETOUR ARRIÈRE ».

- [ ] **Assertions qui échouent** : réécrire `scripts/migration-rehearsal/assert-mensualisation.sql` (blocs `DO $$ … RAISE EXCEPTION`, partie fonctionnelle annulée à la fin, comme aujourd'hui). `now()` est figé dans la transaction : pour faire expirer un bail, reculer `prise_at` à la main.
  - **A. Structure et droits** : `majordhome.gocardless_events` absente, `majordhome.stripe_events` présente ; aucune colonne `gc_%` ni `incident_%` dans les deux tables ni dans les deux vues ; les colonnes ajoutées présentes ; aucune fonction `public.gocardless_%`, `mensualisation_lier_demande`, `mensualisation_rattacher_paiements` ; RLS active, une seule policy de lecture par table, trigger `updated_at` ; `anon` : aucun droit sur les 3 tables et les 2 vues ; `authenticated` : lecture des 2 tables et des 2 vues, rien sur `stripe_events`, aucune écriture ; `has_function_privilege('anon' | 'authenticated', oid, 'EXECUTE')` faux et `service_role` vrai sur les **9** RPC ; la vue des mensualisations n'expose ni `accord_ip`, ni `accord_navigateur`, ni `stripe_session_url` ; `cron.job` porte `mensualisation-echeances` au rythme `*/10 5-7 * * 1-5`, sa commande contient `mensualisation-echeances` et `mdh_cron_secret`.
  - **B. Transitions** : bloc existant, inchangé (table SQL = `TRANSITIONS` du module).
  - **C. Accord et session** (contrat actif à 213,00 €, organisation avec `settings.stripe = { enabled: true, mode: 'test', payment_method_configuration: 'pmc_test' }`) : accord ⇒ `ok` ; rejeu même empreinte ⇒ `reprise: true`, une seule ligne ; `lier_session` (`cus_A`, `cs_A`, `https://checkout.stripe.com/c/pay/cs_A`, `livemode: false`) ⇒ `ok` ; rejeu ⇒ `reprise: true, session_url` ; une autre session ⇒ `deja_liee` ; session expirée (`stripe_session_expires_at` passé) ⇒ `abandonnee` au nouvel accord ; charge utile à 21400 ⇒ `offre_modifiee` ; `stripe_customer_connu` vaut `cus_A` pour un nouveau contrat du même client, `null` quand le mode de l'organisation passe à `live`.
  - **D. Activation (Review Focus 4)** : 12 échéances de somme 21300 ⇒ `deja: false`, 12 lignes, `stripe_mandate_id` posé ; rejeu ⇒ `deja: true`, toujours 12 lignes ; somme fausse ⇒ `echeancier_incoherent` ; `customer_id` autre ⇒ `client_different` ; `noter` : `stripe_setup_intent_id` posé une fois, autre valeur ⇒ `setup_intent_deja_pose`.
  - **E. Prise (Review Focus 1 et 3)**, échéances du `2027-01-22` (rang 1), `2027-02-10` (rang 2), puis le 10 de chaque mois : `prendre('2027-02-10', 10)` rend le **rang 2** (le rang 1 a 19 jours de retard, il n'est pas pris) ; `tentatives = 1`, `prise_at` posé ; second appel ⇒ `echeance: null` ; bail reculé de 31 minutes ⇒ le rang 2 revient, `tentatives = 2` ; `noter soumise` avec `pi_A` ⇒ `echeance_soumise` ; `prendre` ⇒ `null` ; `noter soumise` avec `pi_B` ⇒ `paiement_different`, la ligne garde `pi_A` (comparer `ctid`) ; `settings.stripe.enabled = false` ⇒ rien n'est pris ; mensualisation `resiliee` ⇒ rien ; `stripe_livemode = true` avec `mode: 'test'` ⇒ rien ; mensualisation `en_defaut` ⇒ prise (C14) ; `noter echouee` ⇒ échéance `echouee`, mensualisation `en_defaut`, cause notée ; `noter panne` ⇒ état `prevue`, cause notée, `prise_at` inchangé.
  - **F. À signaler (Review Focus 3)** : `a_signaler('2027-02-10', 3, 10)` rend le rang 1, `motif: 'blocage'`, `retard_jours: 19` ; `noter alerte_blocage` ⇒ il n'est plus rendu ; une échéance du `2027-02-05` non prise ⇒ `motif: 'retard'`, `retard_jours: 5`, puis plus rendue après `alerte_retard`, et rendue de nouveau en `blocage` le `2027-02-16`.
  - **G. Événements (Review Focus 2 et 4)** : `payment_intent.processing` sur une échéance **sans** paiement noté, trouvée par `echeance_id` ⇒ `echeance_soumise`, `stripe_payment_intent_id` posé ; même `event_id` rejoué ⇒ `nouveau: false`, rien ne bouge ; `succeeded` puis `processing` ⇒ reste `confirmee` (`transition_refusee`) ; `payment_failed` ⇒ `echouee`, mensualisation `en_defaut`, cause ; `charge.dispute.created` sur une `confirmee` ⇒ `rejetee`, `en_defaut` ; paiement inconnu ⇒ `etranger`, aucune ligne modifiée (`ctid`) ; échéance d'une **autre organisation** visée par `echeance_id` et par `payment_intent_id` ⇒ `etranger`, la ligne voisine intacte ; `echeance_id` connu portant déjà `pi_A`, événement de `pi_Z` ⇒ `paiement_different` ; `mandate.updated` inactif ⇒ `resiliee`, motif `mandat`, les `prevue` annulées, une `soumise` et les payées intactes ; `checkout.session.expired` ⇒ `abandonnee` ; cible `finaliser` ⇒ consigné, `mensualisation_id` rendu, puis rendu de nouveau au rejeu ; cible `aucun` ⇒ `etranger` ; état hors liste ⇒ `effet_invalide` ; toutes les échéances `confirmee` ⇒ mensualisation `terminee`.
  - **H. Lecture** : un membre d'une autre organisation lit 0 ligne dans les deux vues ; `mensualisation_contexte` ne rend ni IP ni navigateur, et `settings` ne porte que `mensualisation`, `stripe` et les clés de marque.
- [ ] Le dossier `scripts/migration-rehearsal/scratch/` n'est pas versionné. S'il manque dans ce worktree, y copier `schema-generated.sql` et `data.json` depuis le `scratch/` du worktree principal (lecture seule, rien n'y est modifié). **Ne pas reprendre de photo de la production** (`snapshot.mjs`) sans l'accord d'Eric.
- [ ] Lancer (les tables de `20261217_1` ne sont pas dans la photo : la chaîne rejoue les deux migrations) :

```bash
node scripts/migration-rehearsal/run.mjs \
  --migration supabase/migrations/20261217_1_mensualisation.sql \
  --migration supabase/migrations/20261219_1_mensualisation_stripe.sql \
  --assert scripts/migration-rehearsal/assert-mensualisation.sql
```

  → échec (seconde migration absente).
- [ ] Écrire la migration.
- [ ] Vérifier : même commande → toutes les assertions passent ; `grep -c "DROP TABLE" supabase/migrations/20261219_1_mensualisation_stripe.sql` → `0`.
- [ ] Commit : `feat(mensualisation): colonnes, RPC et tâche planifiée pour Stripe (migration non appliquée)`.

---

### Task 4 : `finaliser`, edge `mensualisation`, page publique ; retrait du client GoCardless

**Files:**
- Modifier : `supabase/functions/_shared/mensualisationFinaliser.ts`, `supabase/functions/_shared/mensualisationFinaliser.test.ts`, `supabase/functions/mensualisation/index.ts`, `accepter.ts`, `commun.ts`, `gardes.js`, `scripts/mensualisation-edge.test.mjs`, `src/lib/mensualisation.js` (+ `npm run sync:tournee-engine`), `scripts/mensualisation.test.mjs`, `src/pages/Mensualisation.jsx`, `supabase/config.toml`.
- Supprimer : `supabase/functions/_shared/gocardless.ts`, `supabase/functions/_shared/gocardless.test.ts`, le dossier `supabase/functions/gocardless-webhook/` ; dans `supabase/config.toml`, l'entrée `[functions.gocardless-webhook]` et ses deux lignes de commentaire.

**Interfaces (Consumes):**
- Tâche 1 : `jourDeParis`, `premiereDateEstimee(dateAdhesion, delaiJours)`, `calculerEcheancier({ totalCentimes, dateAdhesion, premiereDatePossible, jour, annee })`, `reglagesMensualisation(settings)`, `formatEcheancierTexte`, `MESSAGES_MENSUALISATION`.
- Tâche 2 (`_shared/stripe.ts`) : `clientStripeOrg(admin, orgId, settings) → { client, mode, paymentMethodConfiguration } | null` ; méthodes `creerClient({ email, nom, metadata, idempotencyKey }) → { id }`, `creerSessionMandat({ customerId, paymentMethodConfiguration, successUrl, cancelUrl, metadata, idempotencyKey }) → { id, url, expiresAt, livemode }`, `lireSession(id) → { id, status, mode, setupIntentId, customerId, mensualisationId, livemode }`, `lireSetupIntent(id) → { status, customerId, paymentMethodId, mandateId }`, `lireMoyenPaiement(id) → { type }`, `lireMandat(id) → { status }` ; résultat `{ ok: true, data } | { ok: false, status, code, type, message, paymentIntentId }`, jamais d'exception.
- Tâche 3 (RPC, `service_role`) : `mensualisation_contexte(p_contract_id)` (clés `stripe_*` de `mensualisation`, `stripe_customer_connu`, `settings.stripe`) ; `mensualisation_accord_enregistrer` (rend `session_url` à la reprise) ; `mensualisation_lier_session(p_id, { customer_id, session_id, session_url, session_expires_at, livemode })` ; `mensualisation_activer(p_id, { customer_id, setup_intent_id, payment_method_id, mandate_id, echeances })` → `{ ok, deja, confirmation_envoyee }` ; `mensualisation_noter(p_id, { confirmation_sent_at } | { stripe_setup_intent_id })`. Vues `majordhome_contract_mensualisations` et `majordhome_mensualisation_echeances` (colonnes `stripe_*`).
- Existants, inchangés : `_shared/jetonLien.ts`, `_shared/limiteDebit.ts`, `_shared/mail.ts`, `_shared/texteEmail.ts`, `_shared/auth.ts`, `ipDuClient` de `supabase/functions/devis-accord/gardes.js`.

**Interfaces (Produces):**
- `finaliser(admin: SupabaseClient, mensualisationId: string, deps?: { stripe?: StripeClient | null; envoyerConfirmation?: (e: EnvoiConfirmation) => Promise<boolean>; maintenant?: () => Date }) → Promise<{ ok: boolean; etat: string; code?: 'mandat_incomplet' | 'mandat_en_cours' | 'stripe_indisponible' | 'erreur_interne' }>`. `EnvoiConfirmation` et `cleConfirmation(id)` (`mens-confirmation-<id>`) inchangés. Disparaissent : `clientGocardlessOrg`, `GcClient`, `refusDefinitif`, `cleIncident`, `contenuAlerteIncident`, `AlerteIncident`.
- Edge `mensualisation`, enveloppe `{ data, error }` inchangée :
  - `POST { action: "sign", org_id, contract_id }` + JWT : `orgSettingsFilter: (s) => s.stripe?.enabled === true` ; reste inchangé.
  - `GET ?token=` : même liste fermée de champs qu'aujourd'hui.
  - `POST { action: "accept", token, nom, accord, empreinte }` → `{ mandat_url }`.
  - `POST { action: "retour", token }` → `finaliser`, puis la forme du `GET`.
- Codes d'erreur de l'edge : `stripe_indisponible` (502) remplace `gocardless_indisponible` ; `echeancier_refuse` disparaît ; les autres sont inchangés.
- Module pur : `urlParcoursSure(url)` vrai seulement pour `https:` et un hôte `stripe.com` ou `*.stripe.com` ; `offreOuverte({ reglages, stripeActif, contrat, mensualisationVivante, entretienFactureCetteAnnee, clientEmail, aujourdhui })` (le paramètre `gocardlessActif` devient `stripeActif`, même règle) ; `MESSAGES_MENSUALISATION` perd `gocardless_indisponible` et `echeancier_refuse`.
- `gardes.js` : `etatPublic(contexte, maintenant)` ; `reponsePublique(contexte, calcul)` (inchangée, sauf la lecture des clés `stripe_*`) ; `statutDuRefus('stripe_indisponible') === 502`.

*`etatPublic`* : pas de mensualisation ou `abandonnee` ⇒ `offre` ; `en_attente_mandat` avec `stripe_setup_intent_id` posé ⇒ `mise_en_place` ; `en_attente_mandat` avec `stripe_session_url` sûre et `stripe_session_expires_at` à venir ⇒ `en_attente_mandat` + `reprise_url` ; sinon `offre` ; `active`, `en_defaut`, `terminee`, `resiliee` ⇒ l'état. Sur `mise_en_place`, le `GET` retente `finaliser` une fois puis relit (comportement actuel, gardé).

*Déroulé d'`accept`* (jusqu'à l'enregistrement de l'accord : inchangé) :
1. Reprise avec `session_url` : la rendre si `urlParcoursSure`, sinon `stripe_indisponible`.
2. `clientStripeOrg` ; `null` ⇒ `stripe_indisponible` (journal : identifiant de l'organisation seulement).
3. Client Stripe : `ctx.stripe_customer_connu`, sinon `creerClient` (e-mail et nom du client relus en base, `metadata = { org_id, contract_id, client_id }`, clé `` `mens-client-${id}` ``).
4. `creerSessionMandat` : `successUrl` = `` `${APP_URL}/mensualisation/${token}?retour=1` ``, `cancelUrl` = la page sans paramètre, `metadata = { mensualisation_id, contract_id, org_id }`, clé `` `mens-session-${id}` ``. Refus `resource_missing` alors que le client était repris : créer un client neuf et refaire **une** fois avec la clé `` `mens-session-${id}-b` ``.
5. Refuser (`stripe_indisponible`) une adresse qui n'est pas `urlParcoursSure`, ou une session dont `livemode !== (mode === 'live')`.
6. `mensualisation_lier_session` (`session_expires_at` = `expiresAt` en ISO, à défaut maintenant + 24 h) ; puis `{ mandat_url }`.

*`finaliser`*, idempotente, chaque étape relisant la base :
1. Ligne `terminee` ⇒ `{ ok: true }`. Ni `en_attente_mandat`, ni `active`, ni `en_defaut` ⇒ `erreur_interne`.
2. `en_attente_mandat` : sans `stripe_session_id` ⇒ `mandat_incomplet`. `lireSession` (échec ⇒ `stripe_indisponible`) ; `status !== 'complete'` ou pas de SetupIntent ⇒ `mandat_incomplet`, **aucune écriture** ; `mensualisationId !== l.id` ou `customerId !== l.stripe_customer_id` ⇒ `erreur_interne`, aucune écriture. `lireSetupIntent` : `processing` ⇒ `mensualisation_noter({ stripe_setup_intent_id })` puis `mandat_en_cours` ; autre que `succeeded`, ou sans moyen de paiement, ou sans mandat ⇒ `mandat_incomplet`. `lireMoyenPaiement` : `type !== 'sepa_debit'` ⇒ `erreur_interne`. `lireMandat` : `inactive` ⇒ `mandat_incomplet`.
3. Échéancier définitif : `dateAdhesion` = jour de Paris de `accord_at` ; `premiereDatePossible` = `premiereDateEstimee(jourDeParis(maintenant()), reglagesMensualisation(ctx.settings).delaiPremierPrelevementJours)` ; `calculerEcheancier` ; `mensualisation_activer`. Refus de la base ⇒ `erreur_interne` (journal : le code). Relire la ligne : un appel concurrent a pu activer avant.
4. Confirmation au client, une fois : inchangée (texte du registre, clé `mens-confirmation-<id>`, notée seulement si l'envoi a réussi).

Le journal ne porte que des identifiants et des codes : jamais la clé, une adresse, un nom ni une IP.

- [ ] **Tests qui échouent**, `scripts/mensualisation.test.mjs` :

```js
test('urlParcoursSure : https et stripe.com (ou sous-domaine) seulement', () => {
  assert.equal(urlParcoursSure('https://checkout.stripe.com/c/pay/cs_test_1'), true);
  assert.equal(urlParcoursSure('https://stripe.com/x'), true);
  assert.equal(urlParcoursSure('http://checkout.stripe.com/c/pay/cs_test_1'), false);
  assert.equal(urlParcoursSure('https://checkout.stripe.com.exemple.fr/x'), false);
  assert.equal(urlParcoursSure('https://fauxstripe.com/x'), false);
  assert.equal(urlParcoursSure('https://pay.gocardless.com/flow/x'), false);
  assert.equal(urlParcoursSure(null), false);
});
```

  Le test `offreOuverte` passe `stripeActif` ; « chaque code a son message » : `gocardless_indisponible` et `echeancier_refuse` n'existent plus (`assert.equal(MESSAGES_MENSUALISATION.gocardless_indisponible, undefined)`).
- [ ] **Tests qui échouent**, `scripts/mensualisation-edge.test.mjs` (fixtures aux clés `stripe_*`) :
  - `etatPublic` : session `https://checkout.stripe.com/c/pay/cs_test_1` non expirée ⇒ `{ etat: 'en_attente_mandat', reprise_url }` ; expirée, absente, ou `https://checkout.stripe.com.exemple.fr/x` ⇒ `{ etat: 'offre' }` ; `stripe_setup_intent_id: 'seti_1'` ⇒ `{ etat: 'mise_en_place' }` ; `active` sans rien d'autre ⇒ `{ etat: 'active' }` (plus d'échéancier externe à attendre) ;
  - `reponsePublique` : comparaison stricte des clés à chaque niveau ; un contexte portant `stripe_customer_id`, `stripe_mandate_id`, `stripe_payment_intent_id`, `accord_ip`, `client.email` n'en laisse sortir aucun (`!JSON.stringify(sortie).includes('stripe_')`, ni `cus_`, ni `pm_`, ni `mandate_`) ;
  - `statutDuRefus('stripe_indisponible') === 502` ;
  - test par expression régulière des codes (`refuser(req, "…")`, `code: "…"`, `echec(…, "…")`) : inchangé, il doit passer avec les nouveaux codes ;
  - sources de l'edge : contiennent `` `mens-client-${ `` et `` `mens-session-${ `` ; ne contiennent plus `` `br-${ ``, `` `flow-${ `` ; le finaliser ne contient plus `` `is-${ `` ; retirer l'assertion sur `refuser(req, "echeancier_refuse")` ; garder celles sur `body.(montant|amount|…)`, `select("*")`, `reponsePublique(`, `urlParcoursSure(`.
- [ ] **Tests qui échouent**, `supabase/functions/_shared/mensualisationFinaliser.test.ts` (client Stripe et base simulés ; remplacer les tests GoCardless) :
  - deux appels de suite ⇒ `mensualisation_activer` écrit une seule série de 12 échéances, un seul e-mail, les deux envois éventuels portent la clé `mens-confirmation-<id>` (Review Focus 4) ;
  - `accord_at` le 15 janvier 2027, `maintenant` = `2027-01-16T10:00:00Z`, délai 7, total 21300, jour 10 ⇒ charge utile d'`activer` : échéance 1 `{ rang: 1, date: '2027-01-23', montant_centimes: 1775 }`, échéance 2 au `2027-02-10`, 12 échéances, somme 21300 ; `customer_id`, `setup_intent_id`, `payment_method_id`, `mandate_id` transmis ;
  - session `open` ⇒ `mandat_incomplet`, aucune RPC d'écriture ; sans `stripe_session_id` ⇒ `mandat_incomplet`, aucun appel à Stripe ;
  - SetupIntent `processing` ⇒ `mensualisation_noter({ stripe_setup_intent_id: 'seti_1' })` puis `{ ok: false, code: 'mandat_en_cours' }`, pas d'`activer` ;
  - session dont la métadonnée désigne une autre mensualisation, ou un autre client Stripe ⇒ `erreur_interne`, aucune écriture ;
  - moyen de paiement `card` ⇒ `erreur_interne` ; mandat `inactive` ⇒ `mandat_incomplet` ;
  - Stripe injoignable à chacune des quatre lectures ⇒ `stripe_indisponible`, aucune écriture ;
  - e-mail en échec ⇒ non noté, renvoyé au prochain appel, la mensualisation reste `active` ;
  - ligne `abandonnee` ou `resiliee` ⇒ rien n'est fait.
- [ ] Lancer : `node --test scripts/mensualisation.test.mjs scripts/mensualisation-edge.test.mjs` et `deno test --node-modules-dir=none --allow-env supabase/functions/_shared/mensualisationFinaliser.test.ts` → échecs.
- [ ] Implémenter, dans cet ordre : module pur (puis `npm run sync:tournee-engine`), `gardes.js`, `mensualisationFinaliser.ts`, `commun.ts` (`stripeActif: settings.stripe?.enabled === true`), `accepter.ts`, `index.ts` ; suppressions ; `config.toml` (commentaire de `[functions.mensualisation]` : « prélèvements Stripe »).
- [ ] `src/pages/Mensualisation.jsx` : lire `json?.data?.mandat_url` ; commentaires « Stripe » ; aucun texte visible ne change (la page dit déjà « notre partenaire de paiement »).
- [ ] Vérifier : les trois commandes de test → vert ; `deno check supabase/functions/mensualisation/index.ts` ; `node --test scripts/tournee/sync-engine.test.mjs` ; `npm run lint:errors` ; `npx vite build`.
- [ ] Commit : `feat(mensualisation): mandat par session Checkout Stripe, retrait du client GoCardless (non déployé)`.

---

### Task 5 : edge `mensualisation-echeances` (prélèvement des échéances) et alerte au bureau

**Files:** créer `supabase/functions/mensualisation-echeances/index.ts`, `passage.ts`, `passage.test.ts` ; modifier `supabase/config.toml`, `src/lib/mensualisationEmailTemplates.js`, `src/lib/emailsAutomatiques.js` (+ `npm run sync:tournee-engine`), `scripts/emails-automatiques.test.mjs`.

La tâche pg_cron qui appelle cette edge est écrite dans la migration de la tâche 3 (`*/10 5-7 * * 1-5`, UTC). Modèle d'edge protégée par secret : `supabase/functions/tournees-figer/index.ts`.

**Interfaces (Consumes):**
- `requireSharedSecret(req, secret) → Response | null`, `getAdminClient()`, `jsonResponse`, `sanitizeError` de `_shared/auth.ts` ; secret d'edge `MDH_CRON_SECRET`.
- Tâche 1 : `passageOuvert(instant) → boolean`, `jourDeParis(instant) → 'AAAA-MM-JJ'`, `issuePrelevement({ ok, status, code, statutPaiement, paymentIntentId }) → { issue, cause }`, `descriptionEcheance({ annee, rang, nbEcheances, numeroContrat })`, `RETARD_ALERTE_JOURS` (3), `RETARD_BLOCAGE_JOURS` (10).
- Tâche 2 : `clientStripeOrg(admin, orgId, settings) → { client, mode, paymentMethodConfiguration } | null` ; `client.creerPaiement({ customerId, paymentMethodId, mandateId, paymentMethodConfiguration, montantCentimes, description, metadata, idempotencyKey }) → { id, status }` ; `client.listerPaiementsClient(customerId) → { paiements: [{ id, status, echeanceId }], complet }` ; échec `{ ok: false, status, code, paymentIntentId }`.
- Tâche 3 : `mensualisation_echeances_prendre(p_aujourdhui, p_retard_max_jours) → { ok, echeance | null }` (une échéance par appel ; clés : `id, org_id, mensualisation_id, contract_id, contract_number, annee, rang, nb_echeances, date_prevue, montant_centimes, tentatives, stripe_customer_id, stripe_payment_method_id, stripe_mandate_id, stripe_livemode, payment_method_configuration`) ; `mensualisation_echeance_noter(p_id, { issue, payment_intent_id?, cause? })` ; `mensualisation_echeances_a_signaler(p_aujourdhui, 3, 10) → { ok, echeances: [{ id, org_id, motif, retard_jours, rang, nb_echeances, date_prevue, montant_centimes, contract_number, client_nom, tentatives, derniere_cause }] }`.
- `_shared/mail.ts` (`orgBranding`, `brandingReplacements`, `wrapWithSkeleton`, `applyPlaceholders`, `escapeHtml`, `sendResendEmail` avec `idempotencyKey`), `_shared/texteEmail.ts` (`chargerTexteEmail(admin, orgId, cle)`), registre `src/lib/emailsAutomatiques.js` (`entree(gabarit, titre, description, exemple, { module })`).

**Interfaces (Produces):**
- `POST /functions/v1/mensualisation-echeances`, en-tête `Authorization: Bearer <MDH_CRON_SECRET>`, corps `{}` ou `{ "force": true }` (ignore l'horaire : recette à la main). Réponse 200 `{ ok: true, ouvert, prises, soumises, echouees, pannes, signalees, arret }` ; 500 si une RPC a échoué ; 401 sans le secret.
- `passage.ts` :

```ts
export interface DepsPassage {
  prendre(aujourdhui: string, retardMaxJours: number): Promise<Rep<{ ok: boolean; echeance: EcheancePrise | null }>>;
  noter(echeanceId: string, payload: { issue: string; payment_intent_id?: string; cause?: string | null }): Promise<Rep<Json>>;
  aSignaler(aujourdhui: string, retardAlerte: number, retardBlocage: number): Promise<Rep<{ ok: boolean; echeances: EcheanceASignaler[] }>>;
  stripe(orgId: string): Promise<{ client: StripeClient; mode: StripeMode } | null>; // lu une fois par organisation
  envoyerAlerte(orgId: string, echeances: EcheanceASignaler[], idempotencyKey: string): Promise<boolean>;
  maintenant?: () => Date;
  budgetMs?: number; // défaut 100_000
  lotMax?: number;   // défaut 100
}
export interface Bilan { ouvert: boolean; erreur: boolean; prises: number; soumises: number; echouees: number; pannes: number; signalees: number;
  arret: "ferme" | "fini" | "budget" | "lot" | "pannes" }
export async function executerPassage(deps: DepsPassage, opts?: { force?: boolean }): Promise<Bilan>;
```

- Registre : `MENSUALISATION_INCIDENT_TEMPLATE_KEY = 'mensualisation_incident'`, `DEFAULT_MENSUALISATION_INCIDENT_EMAIL` (`{ key, label, subject, html_body, is_transactional: true }`, gelé). Objet : « Mensualisation : prélèvements en retard ». Variables : `{{NOMBRE}}`, `{{LIGNES}}` (HTML, une ligne par échéance), plus celles de marque.

*Algorithme d'`executerPassage`.*
1. `passageOuvert(maintenant())` faux et pas `force` ⇒ `{ ouvert: false, arret: 'ferme' }`, **aucune** RPC.
2. Boucle, tant que le budget, `lotMax` et le coupe-circuit (3 pannes de suite) le permettent :
   - `prendre(jourDeParis(maintenant()), RETARD_BLOCAGE_JOURS)` ; erreur de RPC ⇒ `erreur: true`, sortie ; `echeance: null` ⇒ `arret: 'fini'`.
   - `stripe(e.org_id)` `null` ⇒ `noter(e.id, { issue: 'panne', cause: 'stripe_non_configure' })`, panne. `e.stripe_livemode !== (mode === 'live')` ⇒ idem, cause `mode_different`.
   - **Si `e.tentatives > 1`** : `listerPaiementsClient(e.stripe_customer_id)` ; échec ou `complet: false` ⇒ `noter panne` (jamais de création à l'aveugle) ; un paiement dont `echeanceId === e.id` ⇒ c'est lui : `r = { ok: true, statutPaiement: p.status, paymentIntentId: p.id }`, **aucune création**.
   - Sinon `creerPaiement` avec `montantCentimes: e.montant_centimes`, `description: descriptionEcheance({ annee: e.annee, rang: e.rang, nbEcheances: e.nb_echeances, numeroContrat: e.contract_number })`, `metadata: { org_id: e.org_id, mensualisation_id: e.mensualisation_id, echeance_id: e.id }`, `idempotencyKey: `` `mens-echeance-${e.id}` ``. Rien d'autre que la ligne prise n'entre dans l'appel.
   - `issuePrelevement(r)` ⇒ `noter(e.id, { issue, payment_intent_id, cause })`. `noter` en erreur ⇒ `erreur: true`, on continue (le webhook posera le paiement ; la prochaine prise le retrouvera par la liste).
3. `aSignaler(aujourd'hui, RETARD_ALERTE_JOURS, RETARD_BLOCAGE_JOURS)`, groupé par organisation : `envoyerAlerte(org, liste, cle)` avec `cle` = `` `mens-alerte-${org}-${empreinte}` `` où `empreinte` = 16 premiers caractères du SHA-256 hexadécimal des identifiants triés et joints par une virgule ; envoi réussi ⇒ `noter(id, { issue: 'alerte_retard' | 'alerte_blocage' })` pour chacune ; échec ⇒ rien n'est noté, l'alerte repart au passage suivant.

`index.ts` : `requireSharedSecret` d'abord ; branche les vraies dépendances (`admin.rpc(…)`, `clientStripeOrg` avec les réglages lus dans `core.organizations` par `admin.schema("core")`, mis en cache par organisation) ; l'alerte part à `replyTo || contactEmail` de l'organisation, habillée par `wrapWithSkeleton(b, corps, { usage: 'individuel' })` ; une ligne de `{{LIGNES}}` = « CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 19 jours de retard, non prélevée » pour un blocage, « … — 5 jours de retard, nouvelle tentative au prochain passage » pour un retard, échappée par `escapeHtml`. Tout est attendu par `await`.

- [ ] **Tests qui échouent** `supabase/functions/mensualisation-echeances/passage.test.ts` (dépendances simulées, `maintenant` = `2027-02-10T06:00:00Z`, mercredi 7 h) :
  - samedi `2027-07-10T05:00:00Z` ⇒ `{ ouvert: false, arret: 'ferme' }`, `prendre` jamais appelée ; avec `{ force: true }` ⇒ `prendre` appelée ;
  - deux échéances (`tentatives: 1`) ⇒ deux `creerPaiement`, clés `mens-echeance-<id>`, `montantCentimes` 1775, description `Entretien 2027 — échéance 2/12 — contrat CTR-00457`, métadonnées exactes ; `noter` reçoit `{ issue: 'soumise', payment_intent_id: 'pi_1', cause: null }` ; bilan `{ prises: 2, soumises: 2, echouees: 0, pannes: 0, arret: 'fini' }` ;
  - **Review Focus 1** : échéance reprise (`tentatives: 2`), la liste rend `{ id: 'pi_deja', status: 'processing', echeanceId: <id> }` ⇒ `creerPaiement` **jamais appelée**, `noter` reçoit `pi_deja` ;
  - **Review Focus 1** : reprise, liste en échec ou `complet: false` ⇒ `creerPaiement` jamais appelée, `noter` reçoit `{ issue: 'panne' }` ;
  - reprise, liste complète sans ce paiement ⇒ `creerPaiement` appelée avec la même clé `mens-echeance-<id>` ;
  - refus 402 portant `paymentIntentId: 'pi_9'`, code `debit_not_authorized` ⇒ `noter { issue: 'echouee', payment_intent_id: 'pi_9', cause: 'debit_not_authorized' }` ;
  - 500 ⇒ `noter { issue: 'panne', cause: 'api_error' }` ; trois pannes de suite ⇒ `arret: 'pannes'`, `prendre` appelée 3 fois, pas 4 ;
  - clé absente (`stripe()` rend `null`) ⇒ panne `stripe_non_configure`, aucun appel à Stripe ;
  - `budgetMs` épuisé (horloge simulée) ⇒ `arret: 'budget'` ; `lotMax: 2` avec 3 échéances ⇒ `arret: 'lot'`, 2 prises ;
  - `prendre` en erreur ⇒ `erreur: true` ;
  - **Review Focus 3** : `aSignaler` rend une échéance `blocage` et une `retard` de la même organisation ⇒ **un** `envoyerAlerte`, puis `noter` `alerte_blocage` et `alerte_retard` ; `envoyerAlerte` rend `false` ⇒ `noter` n'est pas appelée ; deux passages sur les mêmes échéances ⇒ même clé d'idempotence.
- [ ] **Test qui échoue** `scripts/emails-automatiques.test.mjs` : l'entrée `mensualisation_incident` existe, est transactionnelle, son gabarit porte `{{NOMBRE}}` et `{{LIGNES}}`, module `entretiens`.
- [ ] Lancer : `deno test --node-modules-dir=none --allow-env supabase/functions/mensualisation-echeances/passage.test.ts` ; `node --test scripts/emails-automatiques.test.mjs` → échecs.
- [ ] Implémenter. Registre : `entree(DEFAULT_MENSUALISATION_INCIDENT_EMAIL, 'Prévenir le bureau d’un prélèvement en retard', 'Envoyé à l’adresse de réponse de l’entreprise quand une échéance n’a pas pu être prélevée à sa date.', { '{{NOMBRE}}': '1', '{{LIGNES}}': 'CTR-00457 — Jeanne Martin — échéance 1/12 du 22 janvier, 17,75 € — 5 jours de retard' }, { module: 'entretiens' })`. `npm run sync:tournee-engine`.
- [ ] `supabase/config.toml` : `[functions.mensualisation-echeances]` `verify_jwt = false`, précédé du commentaire « mensualisation-echeances : prélèvement des échéances dues, passage toutes les 10 minutes de 7 h à 8 h 50 (Paris) les jours ouvrés — protégée par MDH_CRON_SECRET. »
- [ ] Vérifier : les deux commandes → vert ; `deno check supabase/functions/mensualisation-echeances/index.ts` ; `node --test scripts/tournee/sync-engine.test.mjs` ; `npm run lint:errors`.
- [ ] Commit : `feat(mensualisation): prélèvement des échéances à leur date et alerte de retard (non déployé)`.

---

### Task 6 : edge `stripe-mensualisation-webhook`

**Files:** créer `supabase/functions/stripe-mensualisation-webhook/index.ts`, `requete.ts`, `traiter.ts`, `index.test.ts` ; modifier `supabase/config.toml`.

**Interfaces (Consumes):**
- Tâche 1 : `effetEvenement(evenement)` (rend `{ cible: 'aucun' }` pour tout ce qui n'est pas à la mensualisation), `evenementReduit(evenement)`.
- Tâche 2 : `signatureStripeValide(corpsBrut, entete, secret, opts?) → Promise<boolean>` (tolérance 300 s).
- Tâche 3 : `stripe_apply_event(p_org_id, p_event, p_effet) → { ok, nouveau, effet, mensualisation_id }` ; rejoué, elle rend l'effet déjà consigné avec `nouveau: false`.
- Tâche 4 : `finaliser(admin, mensualisationId) → { ok, etat, code? }`, codes `mandat_incomplet`, `mandat_en_cours`, `stripe_indisponible`, `erreur_interne`.
- Existants : `org_secret_read(p_org_id, 'stripe:webhook_secret')`, `UUID_RE` de `_shared/jetonLien.ts`, `getAdminClient()`.

**Interfaces (Produces):**
- Point de réception : `…/functions/v1/stripe-mensualisation-webhook?org=<uuid core>`.
- `requete.ts` :

```ts
export interface DepsRequete {
  lireSecret(org: string): Promise<{ secret: string | null; erreur: boolean }>;
  /** settings.stripe : enabled === true, et son mode. */
  orgActive(org: string): Promise<{ active: boolean; mode: "test" | "live" | null; erreur: boolean }>;
  traiterEvenement(org: string, evenement: Json, mode: "test" | "live"): Promise<{ echec: boolean; effet: string }>;
  maintenant?: () => number;
}
export async function traiterRequete(deps: DepsRequete, req: Request): Promise<Response>;
```

- `traiter.ts` :

```ts
export interface DepsEvenement {
  appliquer(org: string, evenement: Json, effet: Json): Promise<Rep<{ ok: boolean; nouveau: boolean; effet: string; mensualisation_id: string | null; code?: string }>>;
  finaliser(mensualisationId: string): Promise<{ ok: boolean; etat: string; code?: string }>;
}
export async function traiterEvenement(deps: DepsEvenement, org: string, evenement: Json, mode: "test" | "live"): Promise<{ echec: boolean; effet: string }>;
```

*Réponses de `traiterRequete`, dans cet ordre.*

| Cas | Réponse |
|---|---|
| `GET`, `HEAD` | 200 `{ ok: true }` |
| autre que `POST` | 405 |
| `POST` : **le corps brut est lu en premier** (`await req.text()`) | |
| `?org=` absent ou mal formé | 400 `org_invalide` |
| coffre illisible | 500 `erreur_interne` |
| secret absent | 500 `secret_non_configure` |
| signature invalide | 400 `signature_invalide` — rien d'autre n'est lu, ni l'organisation ni le contenu |
| organisation illisible | 500 |
| `settings.stripe.enabled` pas vrai, ou mode absent | 503 `non_active` |
| corps illisible, ou sans `id` et `type` texte | 400 `corps_invalide` |
| `traiterEvenement` en échec | 500 `echec` |
| sinon | 200 `{ ok: true, effet }` |

`JSON.parse` s'applique au corps brut **après** la signature ; le corps n'est jamais relu ni resérialisé. Pas de CORS.

*`traiterEvenement`.*
1. `effet` = `effetEvenement(evenement)` si `evenement.livemode === (mode === 'live')`, sinon `{ cible: 'aucun' }` (journal : identifiant de l'événement).
2. `appliquer(org, evenementReduit(evenement), effet)`. Erreur de RPC ⇒ échec (500 : Stripe rejoue, le dédoublonnage rend le rejeu sans effet). `ok !== true` : `parametres_invalides` ⇒ ignoré (200) ; autre code ⇒ échec.
3. Effet consigné `finaliser` (au premier passage **comme au rejeu**) : `await finaliser(mensualisation_id)` ; `ok` ou `mandat_incomplet` ⇒ réussi ; `mandat_en_cours`, `stripe_indisponible`, `erreur_interne` ⇒ échec (500, Stripe rejoue).
4. Effet `paiement_different` ⇒ `console.error` explicite (deux paiements pour une échéance), 200.
5. Tout autre effet ⇒ 200.

Journal : identifiants et codes seulement ; jamais le corps, la signature ni un secret. Chaque appel est attendu par `await`.

- [ ] **Tests qui échouent** `supabase/functions/stripe-mensualisation-webhook/index.test.ts` (base et `finaliser` simulés ; aide `signer(secret, t, corps)`) :
  - **Review Focus 5** : signature fausse ⇒ 400, `orgActive` et `traiterEvenement` jamais appelées ; signature d'un autre secret ⇒ 400 ; en-tête absent ⇒ 400 ; horodatage de 301 s ⇒ 400 ; corps `'{ "id":"evt_1",  "type":"invoice.paid", "livemode":false, "data":{"object":{}} }'` (espaces irréguliers) signé tel quel ⇒ 200 ;
  - santé `GET` 200 ; `PUT` 405 ; `?org=` absent 400 ; `?org=` en majuscules ⇒ même traitement, organisation en minuscules ; secret absent 500 ; organisation inactive 503 ; corps non JSON 400 ;
  - **Review Focus 2** : `payment_intent.succeeded` sans métadonnée (webshop) ⇒ `appliquer` reçoit l'effet `{ cible: 'aucun' }`, 200 ; événement `livemode: true` reçu par une organisation en mode `test` ⇒ `{ cible: 'aucun' }`, 200 ;
  - la charge utile passée à `appliquer` est l'extrait réduit : pour un `checkout.session.completed` portant `customer_details.email`, `!JSON.stringify(arg).includes('@')` ;
  - **Review Focus 4** : `appliquer` en erreur ⇒ 500 ; `checkout.session.completed` ⇒ `finaliser` appelée avec l'identifiant rendu par la base ; rejeu (`nouveau: false`, effet `finaliser`) ⇒ `finaliser` rappelée ; `finaliser` rend `mandat_en_cours` ou `stripe_indisponible` ⇒ 500 ; `mandat_incomplet` ⇒ 200 ; événement déjà consigné sans effet externe ⇒ 200, `finaliser` non appelée ;
  - `payment_intent.payment_failed` avec métadonnées ⇒ `appliquer` reçoit `{ cible: 'echeance', etat: 'echouee', … }`, 200.
- [ ] Lancer : `deno test --node-modules-dir=none --allow-env supabase/functions/stripe-mensualisation-webhook/index.test.ts` → échec.
- [ ] Implémenter. `index.ts` ne fait que brancher : coffre (`stripe:webhook_secret`), réglages de l'organisation lus une fois par requête (`admin.schema("core").from("organizations")`), `admin.rpc("stripe_apply_event", { p_org_id, p_event, p_effet })`, `finaliser(admin, id)`.
- [ ] `supabase/config.toml` : `[functions.stripe-mensualisation-webhook]` `verify_jwt = false`, précédé du commentaire « Webhook Stripe de la mensualisation (webhook tiers) : pas de JWT, signature Stripe-Signature vérifiée avec le secret de l'organisation (coffre, stripe:webhook_secret), organisation lue dans l'adresse (?org=). »
- [ ] Vérifier : même commande → vert ; `deno check supabase/functions/stripe-mensualisation-webhook/index.ts`.
- [ ] Commit : `feat(mensualisation): webhook Stripe (non déployé)`.

---

### Task 7 : réglages et services du bureau

**Files:**
- Créer : `src/shared/services/stripeSecrets.service.js`, `src/shared/hooks/useStripeSecrets.js`, `src/apps/artisan/pages/settings/entretiens/mensualisation/ConnexionStripe.jsx`.
- Modifier : `src/apps/artisan/pages/settings/entretiens/MensualisationTab.jsx`, `src/apps/artisan/pages/settings/MensualisationSettings.jsx` (commentaire), `mensualisation/OffreMensualisation.jsx` (aide du délai), `mensualisation/ChampSecret.jsx`, `src/shared/services/mensualisation.service.js`, `src/lib/mensualisationLien.js`, `scripts/mensualisation-lien.test.mjs`, `src/apps/artisan/pages/client-detail/MensualisationLienBouton.jsx`, `src/App.jsx` (commentaire), `src/lib/mensualisation.js` (+ `npm run sync:tournee-engine`), `scripts/mensualisation.test.mjs`.
- Supprimer : `src/shared/services/gocardlessSecrets.service.js`, `src/shared/hooks/useGocardlessSecrets.js`, `mensualisation/ConnexionGoCardless.jsx`.

**Interfaces (Consumes):** `useOrgSettings()` (`settings`, `save(objet)`), RPC existantes `org_secret_set(p_org_id, p_key, p_value)` (administrateur) et `org_secret_status(p_org_id, p_key) → { exists, updated_at }`, `reglagesMensualisation`, `validerReglagesMensualisation` (inchangées). Vue `majordhome_contract_mensualisations` : colonnes `stripe_session_expires_at`, plus aucune colonne `gc_*` ni `incident_*` (tâche 3). Adresse du webhook : `` `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-mensualisation-webhook?org=${orgId}` `` (tâche 6).

**Interfaces (Produces):**
- Module pur :
  - `cleRestreinteAdmise(cle, mode) → { ok: true } | { ok: false, message }` : attend `/^rk_(test|live)_[A-Za-z0-9]{10,}$/` ; une clé `sk_…` ⇒ « Collez une clé restreinte (rk_…), jamais la clé secrète du compte. » ; clé d'essai en mode réel ⇒ « Cette clé est une clé d'essai : choisissez le mode Essai ou collez la clé du compte réel. » ; clé réelle en mode essai ⇒ « Cette clé est une clé du compte réel : choisissez le mode Réel ou collez la clé d'essai. » ; autre ⇒ « Cette valeur n'est pas une clé restreinte Stripe (elle commence par rk_test_ ou rk_live_). »
  - `secretWebhookAdmis(valeur) → { ok: true } | { ok: false, message }` : `/^whsec_[A-Za-z0-9]{10,}$/`, sinon « Le secret du webhook commence par whsec_. »
  - `validerConnexionStripe({ mode, payment_method_configuration, enabled, secretsPresents }) → { ok, erreurs }` : `mode` ∈ `test`, `live` ; `payment_method_configuration` vide admis seulement si `enabled` est faux, sinon `/^pmc_[A-Za-z0-9]+$/` (« L'identifiant de la configuration commence par pmc_. ») ; `enabled` vrai sans `secretsPresents` ⇒ `erreurs.enabled` = « Enregistrez d'abord la clé restreinte et le secret du webhook. »
- `stripeSecretsService` : `definir(orgId, cle, valeur)`, `etat(orgId, cle)` ; `CLES_STRIPE = { restrictedKey: 'stripe:restricted_key', webhookSecret: 'stripe:webhook_secret' }` (gelé).
- `useStripeSecrets() → { orgId, etat: { restrictedKey, webhookSecret } | null, isLoadingEtat, etatError, definir, isDefinissant }`, clé de cache `['stripe-secrets', orgId, 'etat']`.
- `ChampSecret` : nouvelle prop `valider?: (valeur) => { ok: true } | { ok: false, message }` ; un refus s'affiche sous le champ et ferme « Enregistrer » ; rien n'est envoyé au coffre.
- `etatLienAdhesion({ contrat, clientEmail, mensualisation, echeances })` : plus d'`incident_code`, plus de clé `alerte` ; le reste est inchangé.
- `mensualisationService.lirePourContrat` : colonnes lues = `id, org_id, contract_id, client_id, annee, etat, montant_annuel_centimes, nb_echeances, jour_prelevement, accord_nom, accord_at, accord_email, stripe_session_expires_at, confirmation_sent_at, resiliee_at, resiliation_motif, created_at, updated_at`.

*Écran « Connexion Stripe »* (remplace « Connexion GoCardless », même mise en page) :
- Mode : `SegmentedControl` Essai (`test`) / Réel (`live`). Aide : « Essai ne prélève personne. Changer de mode demande de ressaisir la clé et le secret du webhook. »
- « Identifiant de la configuration de moyens de paiement » (`pmc_…`). Aide : « Dans Stripe : Réglages, Moyens de paiement, configuration « Mensualisation », où seul le prélèvement SEPA est activé. »
- Interrupteur « Prélèvements activés » : fermé avec sa raison tant que les deux secrets ne sont pas enregistrés ; on peut toujours couper.
- `ChampSecret` « Clé restreinte » (`valider = (v) => cleRestreinteAdmise(v, form.stripe_mode)`). Aide : « Droits de la clé : Clients (écriture), Sessions Checkout (écriture), SetupIntents (lecture), PaymentIntents (écriture), Moyens de paiement (lecture), Mandats (lecture). »
- `ChampSecret` « Secret du webhook » (`valider = secretWebhookAdmis`).
- Adresse du webhook à recopier (lecture seule, bouton Copier) et la liste des événements à cocher : `checkout.session.completed`, `checkout.session.expired`, `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.dispute.created`, `mandate.updated`.
- La valeur d'un secret n'est jamais réaffichée, même en partie.

`MensualisationTab.jsx` : champs de formulaire `stripe_enabled`, `stripe_mode`, `stripe_pmc` lus dans `settings.stripe` ; enregistrement `save({ mensualisation, stripe: { ...(settings?.stripe || {}), enabled, mode, payment_method_configuration } })` ; « Enregistrer » fermé si `validerConnexionStripe` refuse. `MensualisationLienBouton.jsx` : visible si `settings?.stripe?.enabled && settings?.mensualisation?.enabled`. `OffreMensualisation.jsx`, aide du délai : « Délai entre la signature du mandat et le premier prélèvement. »

- [ ] **Tests qui échouent**, `scripts/mensualisation.test.mjs` :

```js
test('cleRestreinteAdmise : rk_ du bon mode seulement', () => {
  assert.deepEqual(cleRestreinteAdmise('rk_test_abcdefghij1234', 'test'), { ok: true });
  assert.deepEqual(cleRestreinteAdmise('rk_live_abcdefghij1234', 'live'), { ok: true });
  assert.equal(cleRestreinteAdmise('rk_test_abcdefghij1234', 'live').ok, false);
  assert.equal(cleRestreinteAdmise('rk_live_abcdefghij1234', 'test').ok, false);
  assert.match(cleRestreinteAdmise('sk_live_abcdefghij1234', 'live').message, /jamais la clé secrète/);
  assert.equal(cleRestreinteAdmise('pk_test_abcdefghij1234', 'test').ok, false);
  assert.equal(cleRestreinteAdmise('', 'test').ok, false);
  assert.equal(cleRestreinteAdmise(' rk_test_abcdefghij1234', 'test').ok, false);
});
test('secretWebhookAdmis', () => {
  assert.deepEqual(secretWebhookAdmis('whsec_abcdefghij1234'), { ok: true });
  assert.equal(secretWebhookAdmis('rk_test_abcdefghij1234').ok, false);
});
test('validerConnexionStripe', () => {
  assert.equal(validerConnexionStripe({ mode: 'test', payment_method_configuration: 'pmc_1AbC', enabled: true, secretsPresents: true }).ok, true);
  assert.equal(validerConnexionStripe({ mode: 'test', payment_method_configuration: '', enabled: false, secretsPresents: false }).ok, true);
  assert.ok(validerConnexionStripe({ mode: 'test', payment_method_configuration: '', enabled: true, secretsPresents: true }).erreurs.payment_method_configuration);
  assert.ok(validerConnexionStripe({ mode: 'test', payment_method_configuration: 'card', enabled: false, secretsPresents: true }).erreurs.payment_method_configuration);
  assert.ok(validerConnexionStripe({ mode: 'test', payment_method_configuration: 'pmc_1', enabled: true, secretsPresents: false }).erreurs.enabled);
  assert.ok(validerConnexionStripe({ mode: 'sandbox', payment_method_configuration: 'pmc_1', enabled: false, secretsPresents: true }).erreurs.mode);
});
```

  `scripts/mensualisation-lien.test.mjs` : retirer le test « incident » ; ajouter : une mensualisation portant `incident_code: 'x'` rend le même résultat que sans (`assert.equal(r.alerte, undefined)`).
- [ ] Lancer : `node --test scripts/mensualisation.test.mjs scripts/mensualisation-lien.test.mjs` → échec.
- [ ] Implémenter (module pur puis `npm run sync:tournee-engine`, services, hook, écran) ; supprimer les trois fichiers GoCardless.
- [ ] Vérifier : les deux tests → vert ; `node --test scripts/tournee/sync-engine.test.mjs scripts/modules.test.mjs` ; `npm run lint:errors` ; `npx vite build`.
- [ ] Commit : `feat(mensualisation): réglages de la connexion Stripe, retrait de l'écran GoCardless`.

---

### Task 8 : balayage final, lanceur de tests, fiche du module, `CLAUDE.md`

**Files:** créer `scripts/run-tests.mjs`, `scripts/run-tests.test.mjs`, `scripts/tests-audit-quality.txt` ; modifier `package.json`, `scripts/mensualisation-edge.test.mjs`, `docs/MODULE_MENSUALISATION.md`, `CLAUDE.md`, et tout fichier que le balayage désigne.

**Interfaces (Consumes):** tout ce que les tâches 1 à 7 ont livré (noms d'edges, de RPC, de colonnes, de réglages et de secrets : ceux de ce plan).

**Interfaces (Produces):**
- `scripts/run-tests.mjs` : `export function lireListe(texte: string) → string[]` (une entrée par ligne, lignes vides et lignes commençant par `#` ignorées, espaces retirés, doublon ⇒ exception qui le nomme) ; lancé en ligne de commande (`node scripts/run-tests.mjs <fichier-liste>`) : chaque fichier doit exister (sinon sortie 1 en le nommant), puis `spawnSync(process.execPath, ['--test', ...fichiers], { stdio: 'inherit' })` **sans shell**, code de sortie transmis. Le corps principal ne s'exécute que si le fichier est le point d'entrée.
- `scripts/tests-audit-quality.txt` : les 221 fichiers de test de la ligne actuelle, un par ligne, dans le même ordre, plus `scripts/run-tests.test.mjs`.
- `package.json`, `audit:quality` : `npm run lint:errors && node scripts/run-tests.mjs scripts/tests-audit-quality.txt && npm run audit:clients && npm run audit:socle-ia && npm run audit:dead-code && node scripts/verify-permissions-registry.mjs && node scripts/audit-ui.mjs`. Les six autres segments ne changent pas.

- [ ] **Test qui échoue** `scripts/run-tests.test.mjs` :

```js
test('lireListe : une entrée par ligne, commentaires et vides ignorés', () => {
  assert.deepEqual(lireListe('# tests\nscripts/a.test.mjs\n\n  scripts/b.test.mjs  \r\n'), ['scripts/a.test.mjs', 'scripts/b.test.mjs']);
  assert.throws(() => lireListe('scripts/a.test.mjs\nscripts/a.test.mjs\n'), /scripts\/a\.test\.mjs/);
});
test('la liste de audit:quality : chaque fichier existe, la commande tient sous 8191 caractères', () => {
  const liste = lireListe(readFileSync(new URL('./tests-audit-quality.txt', import.meta.url), 'utf8'));
  assert.ok(liste.length >= 222);
  for (const f of liste) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.scripts['audit:quality'].length < 1000);
  assert.ok(pkg.scripts['audit:quality'].includes('node scripts/run-tests.mjs scripts/tests-audit-quality.txt'));
});
```

- [ ] **Test qui échoue**, ajouté à `scripts/mensualisation-edge.test.mjs` : plus aucune mention de l'ancien prestataire dans le code livré. Parcourir `src/`, `supabase/functions/`, `supabase/config.toml` et `scripts/` (hors `scripts/migration-rehearsal/`) ; l'expression se construit sans écrire le mot (`new RegExp('go' + 'cardless', 'i')`) ; la liste des fichiers fautifs doit être vide. Restent permis, hors du champ du test : la migration `20261217_1`, la migration `20261219_1` (elle supprime ces objets), les deux cahiers, le plan d'origine, ce plan.
- [ ] Lancer : `node --test scripts/run-tests.test.mjs scripts/mensualisation-edge.test.mjs` → échec.
- [ ] Écrire `scripts/tests-audit-quality.txt` à partir de la ligne actuelle, puis `scripts/run-tests.mjs`, puis `package.json`. Contrôle que la liste n'a pas changé :

```bash
node -e "const {execSync}=require('child_process');const avant=JSON.parse(execSync('git show HEAD:package.json')).scripts['audit:quality'].match(/scripts\/[\w\/.-]+\.test\.mjs/g);const apres=require('fs').readFileSync('scripts/tests-audit-quality.txt','utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));const manquants=avant.filter(f=>!apres.includes(f)),ajoutes=apres.filter(f=>!avant.includes(f));console.log({avant:avant.length,apres:apres.length,manquants,ajoutes});process.exit(manquants.length?1:0)"
```

  Attendu : `{ avant: 221, apres: 222, manquants: [], ajoutes: [ 'scripts/run-tests.test.mjs' ] }`.
- [ ] Balayage : corriger chaque fichier que le test désigne (commentaires compris). Vérifier aussi `docs/DATABASE.md` et `docs/COMPONENTS.md` s'ils citent les tables ou les composants renommés.
- [ ] Réécrire `docs/MODULE_MENSUALISATION.md` pour Stripe, sur la structure actuelle : titre et spec (l'avenant fait autorité), état (« rien n'est appliqué ni déployé »), à quoi ça sert, code, modèle de données (colonnes `stripe_*`, `stripe_events`, les 9 RPC), états (table des transitions inchangée ; `versee` sans événement entrant ; `mise_en_place` = session complète, SetupIntent en cours), edges (les trois, avec leurs réponses), prélèvement d'une échéance (prise, bail de 30 minutes, relecture avant nouvelle tentative, pannes, alertes à 3 et 10 jours), réglages et secrets, codes d'erreur, ce que la tranche 1 ne fait pas (ajouter : aucun geste du bureau sur une échéance bloquée, aucun avis d'échec), la section « Mise en service » de ce plan, la liste « À vérifier en bac à sable Stripe » (avenant § 10 et les points de ce plan).
- [ ] `CLAUDE.md` : remplacer la section « Module Mensualisation » (titre et quatre puces) par l'équivalent Stripe, même longueur : titre « prélèvements Stripe » ; rien n'est appliqué ni déployé (migration `20261219_1`, edges `mensualisation`, `mensualisation-echeances`, `stripe-mensualisation-webhook`) ; module pur copié pour Deno avec `datesFr.js`, transitions à modifier des deux côtés ; toute écriture par RPC `service_role`, clés au coffre (`stripe:restricted_key`, `stripe:webhook_secret`), clé `rk_` seulement, jamais `payment_method_types` ; seule la tâche planifiée crée un prélèvement (prise atomique, clé `mens-echeance-<id>`, relecture des paiements du client avant toute nouvelle tentative) ; le webhook fait foi, lit le corps brut, répond 500 si l'écriture échoue ; déploiement par le MCP : joindre `supabase/functions/devis-accord/gardes.js` à l'edge `mensualisation`. Ajouter, près de `npm run audit:quality` : la liste des tests vit dans `scripts/tests-audit-quality.txt`.
- [ ] Vérification finale, tout doit être vert :

```bash
npm run audit:quality
deno test --node-modules-dir=none --allow-env supabase/functions/_shared/stripe.test.ts supabase/functions/_shared/mensualisationFinaliser.test.ts supabase/functions/mensualisation-echeances/passage.test.ts supabase/functions/stripe-mensualisation-webhook/index.test.ts
deno check supabase/functions/mensualisation/index.ts supabase/functions/mensualisation-echeances/index.ts supabase/functions/stripe-mensualisation-webhook/index.ts
node scripts/migration-rehearsal/run.mjs --migration supabase/migrations/20261217_1_mensualisation.sql --migration supabase/migrations/20261219_1_mensualisation_stripe.sql --assert scripts/migration-rehearsal/assert-mensualisation.sql
npx vite build
```

- [ ] Commit : `chore(mensualisation): retrait des restes de GoCardless, lanceur de tests, fiche du module`.

---

## Mise en service (hors plan, sur accord d'Eric)

Rien ci-dessous n'est fait par les tâches. Un geste à la fois, chacun sur le oui d'Eric.

1. **Stripe, bac à sable du compte existant** (Eric, dans le tableau de bord) : activer le prélèvement SEPA ; créer la configuration de moyens de paiement « Mensualisation » où seul le SEPA est actif, relever son identifiant `pmc_…` ; vérifier que le SEPA reste désactivé dans la configuration par défaut ; créer une clé restreinte `rk_test_…` aux droits de l'avenant § 6.
2. **Appliquer la migration** `20261219_1_mensualisation_stripe.sql` en production, après avoir vérifié que les trois tables sont vides. Contrôler les droits par `has_function_privilege` / `has_table_privilege`, et la tâche par `SELECT jobname, schedule FROM cron.job WHERE jobname = 'mensualisation-echeances'`. **Cette étape crée la tâche pg_cron réelle** ; elle n'appelle l'edge que s'il existe une échéance due.
3. **Déployer les trois edges** avec leurs fichiers `_shared/` : `mensualisation` (joindre aussi `supabase/functions/devis-accord/gardes.js`), `mensualisation-echeances`, `stripe-mensualisation-webhook`. Secrets d'edge déjà posés : `MDH_MENSUALISATION_SECRET`, `MDH_CRON_SECRET`, `MDH_APP_URL`, `RESEND_API_KEY`.
4. **Mettre en ligne le front** (fusion et poussée).
5. **Stripe** : créer le point de réception du webhook avec l'adresse affichée dans Réglages → Mensualisation, limité aux huit événements listés à l'écran ; relever son secret `whsec_…`.
6. **Réglages → Entretiens → Mensualisation** : mode Essai, identifiant de la configuration, clé restreinte, secret du webhook, puis activer.
7. **Recette en bac à sable** sur un contrat de test : offre, accord, session Checkout (IBAN d'essai), retour, e-mail, échéances en base ; appel manuel de `mensualisation-echeances` avec `{ "force": true }` ; paiement réussi, paiement en échec, contestation, mandat révoqué, session expirée ; chaque effet lu en base. Points à constater : ceux de l'avenant § 10, et ceux de ce plan (configuration acceptée sur le paiement hors session, codes d'erreur d'un mandat inactif ou d'un compte clos, SetupIntent `processing` ou non au retour, hôte de l'adresse de la session).
8. **Supprimer l'edge `gocardless-webhook`** en production.
9. **Retirer les lignes d'essai** (mensualisations `stripe_livemode = false` et leurs échéances) avant le réel : elles ne seraient jamais prélevées, mais elles occupent l'index « une mensualisation vivante par contrat et par année ».
10. **Réponse du comptable** sur la facture (cahier d'origine § 0) et décision sur la question ouverte 8, avant la première adhésion réelle.
11. **Passage en réel** : SEPA activé sur le compte réel, configuration « Mensualisation » réelle, clé `rk_live_…`, point de réception réel et son secret, mode Réel ; puis une adhésion réelle, celle d'Eric.
