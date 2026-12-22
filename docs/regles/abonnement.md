# Abonnement à Arpet (fin du mois offert)

Conception : `docs/superpowers/specs/2026-12-22-fin-essai-abonnement-design.md`. Compte Stripe **d'Arpet**, à ne pas confondre avec la mensualisation de l'entretien (compte Stripe de chaque entreprise, coffre par organisation).

## Règles
- **La règle d'accès vit en base** : `majordhome.abonnement_calcul` (rendue par `public.abonnement_etat(org)`). L'écran l'affiche (`src/lib/abonnement.js`), il ne la recalcule jamais.
- **On ne ferme jamais sur un doute** : information manquante, date illisible, lecture en échec ⇒ ouvert.
- **Interrupteur** : `majordhome.abonnement_reglages.en_service_le`. Vide ⇒ rien ne ferme, ni bandeau, ni tuile, ni e-mail ; `/settings/abonnement` s'ouvre par son adresse pour essayer. Rempli ⇒ les essais en cours gardent au moins 14 jours.
- Ordre : `est_test` → abonnement vivant (`paiement_refuse` : 14 jours depuis le premier refus) → résilié (sauf mois offert en cours) → `statut_commercial = 'client'` (hors Stripe) → `essai` → ouvert.
- **Seul `abonnement-webhook` enregistre.** Il relit l'abonnement chez Stripe à chaque événement ; `lu_le` empêche une lecture ancienne d'écraser une plus récente. Le retour de paiement n'écrit rien.
- Seul un paiement réussi (montant > 0) efface `premier_refus_le` : se réabonner avec un compte vide ne redonne pas 14 jours.
- Une entreprise = un client Stripe, un abonnement vivant. Un second abonnement est journalisé (`autre_abonnement`), jamais suivi : à résilier à la main chez Stripe.
- `statut_commercial` n'est jamais modifié par l'abonnement.
- Aucun prix dans le code : prix Stripe `lookup_key = arpet_socle_mensuel`, HT, mensuel, en euros, métadonnée `taux_tva` = identifiant du taux (`txr_…`, non inclus). Sans lui, la vente est refusée.

## Où
Edges `abonnement` (admin connecté : `prix`, `souscrire`, `gerer`), `abonnement-webhook`, `abonnement-rappels` (cron quotidien). Écran : `AccesFerme` dans `ProtectedRoute`, `BandeauAbonnement` dans `AppLayout`, page `settings/abonnement`. Tables `majordhome.abonnements`, `abonnement_evenements` (journal), `abonnement_envois`, `abonnement_reglages` : aucun accès pour un compte connecté.

Prolonger un mois offert : `SELECT public.abonnement_prolonger('<org core>', '2027-02-28', 'Eric');`

## Essais
`scripts/abonnement.test.mjs`, `scripts/abonnement-rappels.test.mjs`, `deno test … supabase/functions/abonnement*`, banc `scripts/migration-rehearsal/assert-abonnements.sql`.

## Limites connues
- L'écran se ferme, pas la base : un appel direct à l'API reste possible pour un membre dont l'accès est fermé.
- Le compte Stripe doit activer « un seul abonnement par client », les relances SEPA et le portail (carte, factures, résiliation en fin de période).

## État
**En production depuis le 2026-12-22, dormant** : migrations 1 et 2, les trois edges et la tâche `abonnement-rappels` (7 h UTC). `en_service_le` est vide : aucun accès ne se ferme, aucun rappel ne part. Aucun secret Stripe n'est posé, aucun paiement réel n'a été essayé. Suite : « Mise en service » du plan `docs/superpowers/plans/2026-12-22-fin-essai-abonnement.md`.
