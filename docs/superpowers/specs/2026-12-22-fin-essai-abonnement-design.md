# Fin du mois offert et abonnement : conception

Statut : à valider par Eric (2026-12-22). Rien n'est codé.

## 1. But

Une entreprise crée son compte, utilise l'offre de base un mois sans rien payer, est prévenue avant la fin, puis s'abonne seule, par prélèvement ou par carte. Sans abonnement, l'accès se ferme et ses données restent en place. Eric n'a aucun geste à faire dans le cas normal.

**Décidé par Eric** : premier mois offert ; forfait par entreprise, sans limite d'utilisateurs ; accès immédiat à l'inscription, sans moyen de paiement ; paiement par prélèvement **et** par carte ; offre de base d'abord, Cimaj plus tard.

**Hors de cette version** : la vente des modules en ligne, l'abonnement annuel, les codes de réduction, le bouton dans Baikal, et le blocage complet demandé le 2026-12-13 (« bloquer arrête tout », § 9).

**Ce qui serait un échec** : fermer une entreprise qui paie, fermer Mayer, Cimaj ou H&E, encaisser deux fois, ou effacer des données.

## 2. Approches

- **Retenue : abonnement Stripe** (page de paiement et portail hébergés par Stripe). L'entreprise paie, change de moyen de paiement, lit ses reçus et résilie seule. MonsieurDPE et Conseil Solaire fonctionnent déjà ainsi.
- **Écartée : facture Pennylane chaque mois.** Moins de code, mais un suivi à la main de chaque paiement.
- **Écartée : réutiliser le prélèvement de la mensualisation.** Il sert aux entreprises pour prélever leurs propres clients, avec un échéancier fini. Un abonnement est un autre objet.

## 3. Ce que vit l'entreprise

| Moment | Ce qui se passe |
|---|---|
| Inscription | Accès immédiat, comme aujourd'hui |
| À partir de 7 jours avant la fin | Bandeau pour l'administrateur : « Votre mois offert se termine le 14 janvier. » et bouton « S'abonner » |
| 7 jours avant, puis la veille | Un e-mail aux administrateurs |
| Lendemain du dernier jour | Écran fermé |
| Abonnement souscrit | Accès rouvert aussitôt |

**Dernier jour offert** : même jour du mois suivant, inclus. Inscription le 14 décembre : dernier jour le 14 janvier, fermeture le 15 à 0 h (heure de Paris). Un 31 janvier donne le dernier jour de février.

**Écran fermé, administrateur** : « Votre mois offert est terminé. Vos données sont conservées. Abonnez-vous pour continuer. », prix, bouton « S'abonner », « Nous écrire », « Se déconnecter ».
**Écran fermé, autres membres** : « L'accès de votre entreprise est fermé. Demandez à votre administrateur de l'ouvrir. », « Se déconnecter ».

**Page Paramètres → Abonnement** (administrateur) : état, prix, date du prochain prélèvement, boutons « S'abonner » ou « Gérer mon abonnement » (portail Stripe : moyen de paiement, reçus, résiliation). Masquée pour une entreprise cliente hors Stripe (Mayer, Cimaj, H&E).

## 4. Paiement

- **S'abonner avant la fin** : les jours offerts restants sont conservés, le premier paiement part après. Stripe demande que cette date soit à plus de 48 h (à confirmer en mode test) ; s'il reste moins, on la repousse à 49 h, au bénéfice du client.
- **S'abonner après la fin** : le premier paiement part tout de suite.
- **Prélèvement** : l'argent arrive plusieurs jours après la signature du mandat. L'accès s'ouvre dès la signature, sans attendre l'encaissement. Risque accepté : si le prélèvement est rejeté, l'entreprise aura eu environ trois semaines d'accès (délai de la banque, puis les 14 jours ci-dessous).
- **Paiement refusé** : bandeau et e-mail « Votre paiement n'a pas abouti. Mettez à jour votre moyen de paiement. » L'accès se ferme 14 jours après le premier refus s'il n'est toujours pas réglé, et rouvre au paiement. Seul un paiement réussi efface la date du premier refus : se réabonner avec un compte vide ne redonne pas 14 jours.
- **Résiliation** : à la fin de la période payée, jamais au clic. Les données restent ; se réabonner rouvre tout.
- **Prix** : un prix mensuel HT dans Stripe, TVA 20 % ajoutée. Il vit à un seul endroit, le compte Stripe (`lookup_key` = `arpet_socle_mensuel`) ; l'écran le lit par l'edge, aucun montant dans le code.

## 5. Règle d'accès

Une seule fonction décide, en base : `public.abonnement_etat(p_org_id)`, réservée aux membres de l'entreprise. Elle rend `{ etat, acces, dernier_jour, prochain_paiement, fermeture_le }`. L'écran n'en recalcule rien.

Dans l'ordre :

1. `est_test` vrai (Démonstration) : ouvert.
2. Ligne d'abonnement présente :
   - `active` ou `trialing` : ouvert ;
   - `past_due` ou `unpaid` : ouvert jusqu'à 14 jours après le premier refus, fermé ensuite ;
   - `canceled` : fermé, sauf si le mois offert court encore ;
   - `incomplete` ou `incomplete_expired` : ignorée, on passe au point suivant.
3. `statut_commercial = 'client'` : ouvert (Mayer, Cimaj, H&E).
4. `statut_commercial = 'essai'` avec une date : ouvert jusqu'au dernier jour inclus.
5. Tout autre cas (statut ou date absents) : ouvert. On ne ferme jamais sur une information manquante.

Si la lecture échoue (réseau), l'écran reste ouvert : c'est une règle commerciale, pas une protection de données.

## 6. Données

Table `majordhome.abonnements`, une ligne par entreprise : `core_org_id` (unique), `essai_prolonge_jusqu_au`, `stripe_customer_id` (unique), `stripe_subscription_id` (unique), `statut`, `periode_fin`, `resiliation_prevue`, `premier_refus_le`, dates de création et de mise à jour. RLS active, aucune écriture pour les membres, écriture au `service_role`. Les identifiants Stripe ne vont pas dans `core.organizations`, qu'un administrateur peut en partie modifier.

Table `majordhome.abonnement_envois` : entreprise, type d'e-mail, date visée, unique sur les trois. L'envoi se réserve en base avant de partir : jamais deux fois le même rappel.

Table `majordhome.abonnement_evenements` : identifiant d'événement Stripe unique, type, reçu le, traité le.

Prolonger un essai : fonction `abonnement_prolonger(p_org_id, p_jusqu_au, p_auteur)`, `service_role` seul, journalisée. En V1 Claude la lance à la demande d'Eric.

## 7. Serveur

Trois edges, sur `_shared/stripe.ts` étendu (clients, sessions, abonnements, portail) :

- **`abonnement`** (`verify_jwt: true`, `requireOrgMembership`, administrateur seul) : `prix`, `souscrire`, `gerer`. L'appartenance et le rôle sont vérifiés à partir du jeton. Le client Stripe se crée une fois. `souscrire` refuse s'il existe déjà un abonnement vivant.
- **`abonnement-webhook`** (`verify_jwt: false`, signature vérifiée sur le corps brut) : seule source qui change un abonnement. À chaque événement utile, il **relit l'abonnement chez Stripe** et enregistre son état : l'ordre d'arrivée ne compte pas. Écriture en échec : 500, Stripe rejoue. L'entreprise est retrouvée par `stripe_customer_id`, jamais par le contenu seul.
- **`abonnement-rappels`** (`verify_jwt: false`, secret partagé, tâche `cron.job` quotidienne le matin) : e-mails de J-7, de la veille et de paiement refusé, depuis l'adresse d'Arpet (`MDH_PLATFORM_FROM_EMAIL`). E-mails de service, sans publicité.

Événements écoutés : `customer.subscription.created`, `.updated`, `.deleted`, `invoice.paid`, `invoice.payment_failed`.

Contre le double abonnement : refus dans `souscrire`, plus le réglage Stripe « un seul abonnement par client ». Si un second apparaît malgré tout, le webhook garde le premier et le signale dans les journaux.

Secrets : `MDH_ABO_STRIPE_KEY` (clé restreinte) et `MDH_ABO_STRIPE_WEBHOOK_SECRET`. Eric les saisit lui-même.

## 8. Écran

- `src/lib/abonnement.js` : règles pures d'affichage (bandeau, textes, dates), avec test.
- `src/components/AccesFerme.jsx`, posé dans `ProtectedRoute` après le contrôle de l'entreprise : couvre l'application, la borne et les mémos vocaux. Ne couvre pas l'espace des clients finaux.
- Bandeau dans `AppLayout`, administrateur seul.
- Page `settings/abonnement`, tuile du socle.
- Au retour de Stripe, l'écran relit l'état pendant quelques secondes, puis affiche « Votre abonnement est en cours d'activation ».

## 9. Limite connue

L'écran est fermé, pas la base : un membre qui sait appeler l'interface technique lirait encore les données **de sa propre entreprise**. Il n'y a aucun accès aux données d'une autre. Le blocage complet (membres, e-mails et SMS automatiques, synchronisations, pages publiques) reste à faire ensuite : 413 règles d'accès et 21 tâches automatiques à couvrir. `abonnement_etat` est écrite pour lui servir de base.

## 10. Lots

1. **Base** : tables, `abonnement_etat`, `abonnement_prolonger`, essais annulés sur le banc `scripts/migration-rehearsal/`.
2. **Paiement** : les edges `abonnement` et `abonnement-webhook`, en mode test Stripe.
3. **Écrans** : page Abonnement, bandeau, écran fermé.
4. **Rappels** : edge, tâche quotidienne, textes.
5. **Mise en service**, sur un seul oui d'Eric : clés réelles, un vrai abonnement payé puis remboursé, puis ouverture.

L'écran fermé n'est pas mis en ligne avant que le paiement fonctionne en réel. À ce moment, les essais déjà commencés reçoivent au moins 14 jours pour s'abonner.

## 11. Vérification

- Base : chaque cas du § 5, dont la veille, le dernier jour et le lendemain, les 31 du mois ; Mayer, Cimaj, H&E et Démonstration restent ouvertes ; un membre d'une autre entreprise et `anon` sont refusés.
- Paiement en mode test : carte acceptée, carte refusée, prélèvement accepté, prélèvement rejeté, souscription avec jours restants, souscription à moins de 48 h, résiliation, réabonnement, événement reçu deux fois ou dans le désordre.
- Rappels : deux passages le même jour n'envoient qu'un e-mail.

## 12. À fournir avant la mise en service

Par Eric : un **compte Stripe Arpet** (Confer a un compte par site, il n'y en a pas pour Arpet) avec carte et prélèvement SEPA activés ; le **prix mensuel HT** ; l'accord sur des **conditions générales de vente**, absentes d'arpet.ai, que Claude peut rédiger et qu'il fera relire.

À corriger au même moment : la page Tarifs d'arpet.ai dit « selon la taille de votre équipe », contraire au forfait. À brancher ensuite : les ventes Arpet dans Baikal, qui prépare déjà la facturation Pennylane des autres sites.
