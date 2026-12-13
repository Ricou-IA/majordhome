# Mensualisation du contrat d'entretien : passage de GoCardless à Stripe

Avenant au cahier `2026-12-12-mensualisation-entretien-gocardless-design.md`. Tout ce que cet avenant ne
change pas reste valable : décisions D1 à D3, choix C1 à C15, ce que voient le client, le bureau et le
technicien (§ 4, § 5), calcul de l'échéancier, états, tranches 2 et 3, questions au comptable et au conseil.

## 1. Pourquoi

Décision d'Eric du 2026-12-13 (« go stripe »). Mayer Energie n'a pas d'accès direct à son compte GoCardless
(ouvert par Pennylane) ; elle a un compte Stripe à son nom, utilisé par le webshop, auquel Pennylane est
déjà relié. Eric ne veut pas d'un prestataire de plus à gérer.

Constaté le 2026-12-13 dans le tableau de bord Stripe (lecture seule) : compte « Mayer Energie — Confer » ;
prélèvement SEPA **désactivé** mais activable ; une configuration de moyens de paiement « Pennylane compte »
existe à côté de la configuration par défaut (celle du webshop).

## 2. Ce qui existe au moment du passage

- Tranche 1 codée pour GoCardless, fusionnée et poussée (`c5bad4f9`), site en ligne.
- En production : migration `20261217_1_mensualisation.sql` appliquée (trois tables **vides**, deux vues,
  dix fonctions) ; edges `mensualisation` et `gocardless-webhook` déployées ; secret
  `MDH_MENSUALISATION_SECRET` posé. Rien n'est activé (`settings.gocardless` absent) : aucun lien ne peut
  être produit, aucun client n'a rien vu.

## 3. Approches

| | Approche | Pour | Contre |
|---|---|---|---|
| A | **Mandat par Checkout (mode enregistrement), puis un prélèvement par échéance déclenché par Majord'home à sa date** | Aucun frais d'abonnement ; l'échéancier reste celui calculé par Majord'home (dates et montants libres, C2 à C4) ; un rejet n'entraîne aucune représentation automatique (C6) | Une tâche planifiée à nous, à surveiller |
| B | Abonnement Stripe (Billing) à durée fixe | Stripe déclenche lui-même | Commission Billing ; première échéance et reste des centimes difficiles à faire entrer dans un abonnement mensuel ; relances automatiques à désactiver ; factures Stripe en double de Pennylane |
| C | Facture Stripe à échéances (Invoicing) | Document tout fait | Même doublon avec Pennylane ; frais Invoicing |

**Retenue : A** (choix laissé à Claude par Eric, annoncé à Eric le 2026-12-13).

## 4. Ce qui change pour le client

- Après l'accord, il est envoyé sur une page Stripe (au lieu de GoCardless) où il saisit son IBAN et accepte
  le mandat SEPA. Retour sur la page de Majord'home, qui affiche l'échéancier définitif.
- Les avis de prélèvement sont ceux de Stripe (e-mail au client avant chaque débit) : à constater en essai,
  et à garder activés, ils valent pré-notification.
- Rien d'autre : même offre, même texte d'engagement, même e-mail de confirmation.

## 5. Mécanique

### Mandat

1. `accepter` (inchangé jusqu'à l'enregistrement de l'accord) crée ou retrouve le client Stripe
   (métadonnées : organisation, contrat, client Majord'home), puis une **session Checkout en mode
   enregistrement** (`mode: setup`, devise `eur`, `payment_method_configuration` = la configuration dédiée
   du § 6, jamais `payment_method_types`), avec `success_url` et `cancel_url` vers la page de l'offre, et en
   métadonnées l'identifiant de la mensualisation. Clé d'idempotence `mens-session-<id mensualisation>`.
2. L'adresse de la session n'est suivie que si elle est en `https` sur `stripe.com` ou un de ses
   sous-domaines (même garde que `urlParcoursSure`). Une session expire au bout de 24 h : passé ce délai la
   ligne en attente est abandonnée et le client peut recommencer (remplace les 7 jours de GoCardless).
3. **Le webhook fait foi** : `checkout.session.completed` (mode enregistrement) ⇒ lecture du SetupIntent,
   du moyen de paiement (`sepa_debit`) et du mandat ⇒ `mensualisation_activer` écrit l'échéancier définitif
   et passe la ligne `active`. Le retour du client sur la page appelle la même finalisation (rejouable,
   idempotente) pour ne pas attendre le webhook ; s'il arrive avant, la page affiche « mise en place ».
4. Première date possible : date du jour de l'activation + `delai_premier_prelevement_jours` (Stripe ne
   donne pas de « première date possible » comme GoCardless). L'échéancier estimé et le définitif sont donc
   calculés par la même règle.

Il n'y a plus d'échéancier créé chez le prestataire : l'incident « mandat signé, échéancier refusé »
disparaît, avec `incident_code`, `incident_at`, `incident_notifie_at` et `mensualisation_rattacher_paiements`.

### Prélèvement d'une échéance (nouveau)

Edge `mensualisation-echeances`, appelée chaque jour ouvré à 7 h (Paris) par `pg_cron` (tâche créée par
migration), protégée par `MDH_CRON_SECRET`.

- Elle prend, une par une et **atomiquement** (`UPDATE … WHERE etat = 'prevue' AND gc… IS NULL AND
  date_prevue <= aujourd'hui RETURNING`), les échéances dues des mensualisations `active` ou `en_defaut`
  (C14) des organisations où `settings.stripe.enabled` est vrai.
- Pour chacune : `PaymentIntent` hors session (`customer`, `payment_method`, `mandate`, `off_session`,
  `confirm`, montant, `eur`, description « Entretien <année> — échéance <rang>/<N> — contrat <numéro> »,
  métadonnées organisation / mensualisation / échéance). Clé d'idempotence `mens-echeance-<id échéance>` :
  un rejeu ne prélève jamais deux fois.
- Réponse acceptée ⇒ échéance `soumise`, identifiant du paiement noté. Refus immédiat (mandat inactif,
  compte clos) ⇒ `echouee` avec la cause. Panne (réseau, 5xx, 429) ⇒ l'échéance est remise `prevue` et
  reprise au passage suivant ; au bout de 3 jours de retard, alerte au bureau (e-mail du registre).
- Une échéance dont la date est passée de plus de 10 jours sans avoir été prise n'est **pas** prélevée
  toute seule : alerte au bureau. (Évite un rattrapage en rafale après une longue panne.)
- Une date tombant un samedi, un dimanche ou un jour férié est prise au jour ouvré suivant.
- La première échéance n'attend pas la tâche du lendemain si sa date est le jour même : elle est prise au
  passage suivant, comme les autres (pas de prélèvement dans la requête du client).

### Événements Stripe (edge `stripe-mensualisation-webhook`, `verify_jwt = false`)

Corps lu brut, signature vérifiée (`Stripe-Signature`, tolérance 5 min) avec le secret de l'organisation,
désignée par un identifiant dans l'adresse du point de réception (comme aujourd'hui). Chaque événement est
consigné une fois par (organisation, identifiant) ; une écriture qui échoue répond 500 pour que Stripe rejoue.

| Événement | Effet |
|---|---|
| `checkout.session.completed` (mode enregistrement, métadonnée mensualisation) | finaliser le mandat |
| `checkout.session.expired` | ligne en attente ⇒ `abandonnee` |
| `payment_intent.processing` | échéance `soumise` (si pas déjà) |
| `payment_intent.succeeded` | échéance `confirmee` |
| `payment_intent.payment_failed` | échéance `echouee`, cause notée ⇒ mensualisation `en_defaut` |
| `payment_intent.canceled` | échéance `annulee` |
| `charge.dispute.created` (contestation SEPA) | échéance `rejetee` ⇒ `en_defaut` |
| `mandate.updated` avec statut `inactive` | mensualisation `resiliee`, motif « mandat », échéances `prevue` annulées |
| tout autre, ou sans métadonnée de mensualisation (webshop, Pennylane) | consigné « étranger », sans effet |

L'état `versee` n'est plus alimenté (Stripe ne rattache pas un versement à une échéance sans lecture des
virements) ; il reste dans la liste, sans transition entrante. Les transitions permises restent celles du
module pur.

### Données

Les trois tables sont vides : une migration `20261219_1_mensualisation_stripe.sql` les ajuste **sans
`DROP TABLE`** :
- `contract_mensualisations` : colonnes `gc_*` renommées `stripe_customer_id`, `stripe_session_id`,
  `stripe_session_url`, `stripe_session_expires_at`, `stripe_setup_intent_id`, `stripe_payment_method_id`,
  `stripe_mandate_id` ; `gc_instalment_schedule_id`, `gc_flow_id` et les trois colonnes d'incident supprimées.
- `mensualisation_echeances` : `gc_payment_id` ⇒ `stripe_payment_intent_id` (unicité gardée) ; ajout de
  `prise_at` (prise par la tâche) et `tentatives`.
- `gocardless_events` ⇒ `stripe_events` (mêmes colonnes).
- Vues recréées dans la même migration, avec leurs `GRANT` ; fonctions `gocardless_*` et
  `mensualisation_lier_demande` / `_rattacher_paiements` supprimées ; `mensualisation_activer`,
  `mensualisation_noter`, `mensualisation_contexte`, `mensualisation_accord_enregistrer` réécrites ;
  nouvelles : `mensualisation_lier_session`, `mensualisation_echeances_prendre`, `mensualisation_echeance_noter`,
  `stripe_apply_event`. Mêmes droits (service_role seul, `REVOKE … FROM PUBLIC, anon, authenticated`).
- Tâche `pg_cron` créée dans la même migration.
- Harnais de répétition et assertions mis à jour.

## 6. Réglages et secrets

- `settings.stripe = { enabled, mode: 'test' | 'live', payment_method_configuration }` remplace
  `settings.gocardless`. `settings.mensualisation` ne change pas.
- Coffre par organisation : `stripe:restricted_key`, `stripe:webhook_secret` (remplacent `gocardless:*`).
- **Clé restreinte** (`rk_…`), jamais la clé secrète du webshop. Droits : Clients (écriture), Sessions
  Checkout (écriture), SetupIntents (lecture), PaymentIntents (écriture), Moyens de paiement (lecture),
  Mandats (lecture). L'écran refuse une clé qui ne commence pas par `rk_` et contrôle le mode (`rk_test_` /
  `rk_live_`) contre le réglage.
- **Configuration de moyens de paiement dédiée** « Mensualisation » où seul le prélèvement SEPA est actif.
  Le SEPA n'est **pas** activé dans la configuration par défaut : il n'apparaît donc pas dans le paiement
  du webshop (un prélèvement, confirmé plusieurs jours après, ne doit jamais payer une commande livrée tout
  de suite) ni chez Pennylane.
- Point de réception du webhook dédié, limité aux événements du tableau du § 5.
- Essai : un bac à sable du compte existant (aucun nouveau compte), avec ses propres clé, configuration et
  point de réception.
- Version d'API fixée dans le code (`2026-09-30.endive`), appels par `fetch` comme le client actuel.

## 7. Retrait de GoCardless

Dans le même lot : code (`_shared/gocardless.ts`, edge `gocardless-webhook`, écran), tests, fiche du module.
En production, sur accord d'Eric et après la mise en ligne de la version Stripe : suppression de l'edge
`gocardless-webhook`. Les secrets `gocardless:*` du coffre n'ont jamais été posés.

## 8. Sécurité (ce qui s'ajoute au § 8 du cahier)

- Aucun montant, client ni moyen de paiement ne vient du navigateur : tout est relu en base par l'edge.
- La tâche planifiée est la seule à créer un prélèvement ; elle n'agit que sur des échéances qu'elle a
  prises atomiquement, avec une clé d'idempotence par échéance.
- Un événement n'agit que sur une mensualisation de l'organisation du point de réception.
- La clé restreinte n'est jamais journalisée ni renvoyée à l'écran (seuls ses 4 derniers caractères).

## 9. Non-objectifs

Carte bancaire, abonnement Stripe, facture Stripe, remboursement depuis Majord'home, lecture des versements.

## 10. À vérifier en bac à sable Stripe

- Le prélèvement SEPA s'active sans pièce supplémentaire et la configuration dédiée ne montre que lui.
- Hôte de l'adresse de la session ; nom affiché sur le mandat et sur le relevé (« Mayer Energie »).
- E-mails de pré-notification envoyés par Stripe (réglage du compte) et leur délai.
- Délai réel entre la création du paiement et `payment_intent.succeeded` ; échec tardif après succès
  (contestation) et son événement.
- `mandate.updated` bien émis à la révocation du mandat.
- Frais par prélèvement et par contestation dans la grille du compte.
- Ce que Pennylane fait remonter de ces paiements (question du comptable, inchangée).

## 11. Laissé au constructeur

Découpage des fichiers, forme du client Stripe, noms internes, textes d'erreur nouveaux (dans
`MESSAGES_MENSUALISATION`, avec leur test), liste des jours fériés (réutiliser celle du dépôt s'il y en a une).
