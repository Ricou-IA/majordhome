# Fin du mois offert et abonnement : plan de réalisation

> Exécution directe dans la session (Eric juge l'exécution par agents trop longue). Étapes cochées au fil de l'eau.

**But :** prévenir une entreprise avant la fin de son mois offert, la laisser s'abonner seule par prélèvement ou carte, fermer son écran sinon.

**Architecture :** la base décide (`abonnement_etat`), l'écran affiche, Stripe encaisse, le webhook seul enregistre. Rien ne se ferme tant que l'interrupteur `en_service_le` est vide.

**Conception :** `docs/superpowers/specs/2026-12-22-fin-essai-abonnement-design.md`

## Précisions prises en écrivant le plan

- **Interrupteur.** Table à une ligne `majordhome.abonnement_reglages(en_service_le date)`. Vide : tout reste ouvert, ni bandeau, ni tuile, ni e-mail ; la page `/settings/abonnement` s'ouvre par son adresse, pour l'essai réel. Rempli : les essais en cours ont au moins `en_service_le + 14 jours`.
- **Événements dans le désordre.** Le webhook note l'heure à laquelle il commence à relire Stripe (`lu_le`) ; la base refuse une lecture plus ancienne que celle déjà enregistrée.
- **TVA.** Le prix Stripe porte dans ses métadonnées `taux_tva` l'identifiant du taux (`txr_…`). Sans lui, la vente est refusée : jamais une facture sans TVA.
- **Moyens de paiement.** Réglés dans le compte Stripe (carte et prélèvement SEPA), jamais listés dans le code.

## Contraintes

- Aucune écriture d'un membre sur ces tables ; fonctions serveur réservées à `service_role` ; garde `IS NOT TRUE`.
- Le webhook lit le corps brut, vérifie la signature, répond 500 si l'écriture échoue.
- Jamais fermer sur une information manquante ; lecture en échec : écran ouvert.
- Mayer, Cimaj, H&E (`client`) et Démonstration (`est_test`) restent ouvertes.
- Une migration, une edge, un secret en production : sur le oui d'Eric.

## Cas à surveiller

1. Refus, réabonnement avec un compte vide : pas 14 jours de plus.
2. Double clic ou deux onglets sur « S'abonner » : un seul abonnement.
3. Retour de Stripe avant le webhook : « en cours d'activation », pas « terminé ».
4. Inscription un 31 : dernier jour du mois suivant.
5. Rappel manqué un jour (panne) : rattrapé le lendemain, une seule fois.

## Tâche 1 : base

Fichiers : `supabase/migrations/20270101_1_abonnements.sql`, `scripts/migration-rehearsal/assert-abonnements.sql`.

Produit :
- `majordhome.abonnement_calcul(p_org_id uuid, p_maintenant timestamptz) → jsonb`, interne.
- `public.abonnement_etat(p_org_id uuid) → jsonb` (membre actif) : `{ etat, acces, en_service, dernier_jour, jours_restants, prochain_paiement, fermeture_le, resiliation_prevue, portail }`, `etat` parmi `test | client | ouvert | essai | termine | abonne | paiement_refuse | resilie`.
- `service_role` : `abonnement_dossier(org)`, `abonnement_client_poser(org, customer)`, `abonnement_enregistrer(customer, evenement, type, etat, lu_le, paye_le)`, `abonnement_prolonger(org, jour, auteur)`, `abonnement_rappels()`, `abonnement_envoi_reserver(org, type, jour)`, `abonnement_envoi_liberer(org, type, jour)`.

- [x] Assertions : tous les cas du § 5 de la conception, droits, ordre des événements, rappels.
- [x] Banc : `run.mjs --migration … --assert …` sans erreur.

## Tâche 2 : paiement

Fichiers : `_shared/stripe.ts` (+ test), `abonnement/{index,traiter}.ts` (+ test), `abonnement-webhook/{index,traiter}.ts` (+ test), `config.toml`.

- [x] `_shared/stripe.ts` : `lirePrix`, `lireTauxTva`, `listerAbonnements`, `creerSessionAbonnement`, `creerSessionPortail`, `lireAbonnement`.
- [x] `abonnement` : actions `prix`, `souscrire`, `gerer` ; codes `non_configure`, `prix_mal_configure`, `deja_abonne`, `non_concerne`, `sans_abonnement`, `stripe_refus`.
- [x] `abonnement-webhook` : signature, relecture chez Stripe, enregistrement ; essais : double réception, désordre, base en panne (500), événement étranger (200).

## Tâche 3 : écrans

Fichiers : `src/lib/abonnement.js` (+ `scripts/abonnement.test.mjs`), `src/shared/services/abonnement.service.js`, `src/shared/hooks/useAbonnement.js`, `src/components/{AccesFerme,BandeauAbonnement}.jsx`, `src/apps/artisan/pages/settings/AbonnementSettings.jsx`, et les branchements dans `ProtectedRoute`, `AppLayout`, `routes.jsx`, `modules.js`, `Settings.jsx`.

- [x] Test des textes et des dates, puis écrans.

## Tâche 4 : rappels

Fichiers : `abonnement-rappels/{index,traiter,textes}.ts` (+ test), `supabase/migrations/20270101_2_abonnement_rappels_cron.sql` (à passer après le déploiement de l'edge).

- [x] J-7, veille, paiement refusé ; deux passages le même jour n'envoient qu'un e-mail.

## Tâche 5 : contrôles et fiche

- [x] `docs/regles/abonnement.md`, ligne dans l'index de `CLAUDE.md`.
- [x] Tests, lint, build, code mort, interface.

## Mise en service (après, avec Eric)

1. (Fait le 2026-12-22) Migrations 1 et 2, edges `abonnement`, `abonnement-webhook`, `abonnement-rappels`, puis le site : rien de visible.
2. Compte Stripe Arpet : produit, prix `arpet_socle_mensuel`, taux de TVA, portail, « un seul abonnement par client », relances, webhook ; Eric saisit les deux secrets.
3. Vrai abonnement sur une entreprise d'essai, payé puis remboursé ; retirer sa ligne si la clé de test a servi.
4. Mettre en service : `UPDATE majordhome.abonnement_reglages SET en_service_le = (now() AT TIME ZONE 'Europe/Paris')::date;`.
