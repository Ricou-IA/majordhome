# Recette — fusion de deux fiches client (décembre 2026)

- **Adresse testée** : https://majordhome.vercel.app
- **Commit déployé** : `cb4707b9` (déploiement de production prêt le 2026-12-04, servi sur majordhome.vercel.app).
- **Comptes** : celui d'Eric sur **Mayer Énergie** (administrateur) ; un compte **responsable** pour C707.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté, avec la raison
- **Règle** : un test à la fois. Un point est coché après le retour d'Eric et la vérification en base (lecture seule).
- **Numéros** : cette recette commence à C701.
- **Pas de nom de client dans ce document** : les paires sont choisies par Eric dans la fenêtre, et désignées ici par leur numéro de fiche seulement au moment du test.
- **Attention** : une fusion ne s'annule pas d'un clic. Ne fusionner que de vrais doublons.

## Déjà fait, vérifié le 2026-12-04

- **Essai annulé en production** (20:14 UTC) : deux fiches de test garnies dans 28 tables, fusion en 0,3 s, tout déplacé, rejeu refusé, désarchivage et e-mail refusés sur la fiche absorbée, historique lisible par l'administrateur seul ; tout annulé, rien n'est resté.
- **Migration `20261204_3_client_merge` appliquée** (20:17 UTC), inscrite au registre. Contrôlé en lecture seule : la fusion et l'aperçu ne s'appellent pas sans compte ; les fonctions internes sont fermées ; la vue garde `security_invoker` et aucun droit sans compte ; aucune table rattachée aux fiches n'est oubliée ; contrôle des droits sans erreur ; aucune fiche marquée fusionnée.
- **Dépôt** : `npm run audit:quality`, compilation et lint au vert. Écrans jamais vus dans un navigateur.

## Tests

### Compte Mayer Énergie (administrateur)

- [x] **C701. Un doublon dont une fiche est vide.** 2026-12-04 — Recette passée par Grok dans le navigateur d'Eric le 2026-12-04 (22 h 15 – 22 h 35), sur des fiches d'essai à son nom (CLI-20544 à CLI-20547), chaque fusion validée par Eric sur l'aperçu. Vu : « CLI-20545 · même téléphone, même nom — Vide », sorts « identique » / « gardé », « La fiche absorbée ne porte rien. », puis « Fusion faite. ». Vérifié en base : CLI-20545 archivée, `merged_into` = CLI-20544, `merged_at` 21:22:33 UTC, téléphone et e-mail vidés, une ligne d'historique ; note interne de CLI-20544 = « [Fiche CLI-20545 fusionnée le 04/12/2026] ».
  Où : une fiche client qui a un doublon (même téléphone ou même e-mail), menu « … » en haut à droite.
  Saisir : « Fusionner un doublon… », choisir la fiche vide dans « Doublons probables ».
  Attendu : la ligne du doublon dit pourquoi (« même téléphone »…) et « Vide ». L'aperçu montre les deux fiches côte à côte, le sort de chaque champ en toutes lettres, « La fiche absorbée ne porte rien. » Après « Fusionner dans cette fiche » : « Fusion faite. », la fiche ouverte se recharge.
  Vérification : la fiche absorbée est archivée, `merged_into` = la fiche ouverte ; une ligne dans `dedup_merge_history`.

- [x] **C702. Un doublon qui porte des choses.** 2026-12-04 — Grok. Vu : ligne « Albi · … — 1 appareil », ville « non repris, gardé en note interne », avertissement « Les adresses diffèrent… », « Fusion faite : 1 appareil repris. », la PAC dans l'onglet Équipements. Vérifié en base : CLI-20546 fusionnée dans CLI-20544 (21:26:00 UTC), son appareil porte désormais le projet de CLI-20544 (journal : `equipments` UPDATE `project_id`, source `client_merge`), note « … Adresse : Albi » ajoutée.
  Saisir : choisir un doublon dont le résumé n'est pas « Vide » (RDV, appareils…).
  Attendu : « Suit la fiche qui reste » liste les comptes ; après la fusion, le message les reprend ; les onglets de la fiche ouverte les montrent.
  Vérification : les lignes déplacées portent la fiche qui reste.

- [ ] **C703. Deux fiches avec un contrat chacune.** _Non testé_ : aucune paire de fiches d'essai à deux contrats (en créer sortait du cadre). Couvert par le harnais et l'essai annulé en production (refus `deux_contrats`).
  Attendu : dans la liste, le doublon affiche « Les deux fiches ont un contrat… » à la place du résumé ; dans l'aperçu, le refus en tête et « Fusionner » grisé.
  Vérification : rien n'a changé en base.

- [x] **C704. « Inverser ».** 2026-12-04 — Grok. Vu : depuis CLI-20547, Reste = CLI-20547 puis, après « Inverser », Reste = CLI-20544 et « Fusionner dans l'autre fiche » ; l'adresse passe à CLI-20544 ; « Modifier » montre Gaillac et l'e-mail de CLI-20544, pas Castres. Vérifié en base : CLI-20547 fusionnée dans CLI-20544 (21:35:06 UTC), note « … Adresse : Castres ».
  Saisir : dans l'aperçu, « Inverser » puis « Fusionner dans l'autre fiche ».
  Attendu : l'aperçu se relit (colonnes échangées) ; après la fusion, l'adresse passe à l'autre fiche, qui s'ouvre avec ses propres valeurs (« Modifier » montre bien cette fiche, pas l'ancienne).

- [x] **C705. La fiche absorbée ouverte par son ancienne adresse.** 2026-12-04 — Grok. Vu sur CLI-20545 et CLI-20547 : « Cette fiche a été fusionnée dans Pudebat Eric (CLI-20544) le 4 décembre 2026. », « Ouvrir la fiche » mène à CLI-20544, pas de « Désarchiver ». Deux remarques ouvertes : R701, A701.
  Où : l'adresse de la fiche absorbée (historique du navigateur, ou lien gardé).
  Attendu : bandeau « Cette fiche a été fusionnée dans … (n°) le … » et « Ouvrir la fiche » ; pas de « Désarchiver ».

- [x] **C706. La Timeline de la fiche qui reste.** 2026-12-04 — Grok. Vu : une ligne « Modifiée par Eric Pudebat via fusion de fiches — Notes internes : … », aucune ligne par appareil déplacé, l'historique de CLI-20546 remonte. Vérifié en base : toutes les écritures de la fusion portent la source `client_merge` (appel depuis l'application) ; la ligne d'appareil est bien masquée. Le « double » signalé dans la note n'en est pas un (A702).
  Où : onglet Échanges de la fiche qui reste.
  Attendu : une ligne « … via fusion de fiches » sur la fiche elle-même, pas une ligne par RDV ou appareil déplacé ; l'historique de la fiche absorbée apparaît aussi.

- [ ] **C708. Un doublon rattaché au même client Pennylane** (si Eric en trouve un). _Non testé_ : pas de paire connue.
  Attendu : la fusion passe ; dans Pennylane, la fiche du client garde son identité ; aucun message « Pennylane non mis à jour ».
  Vérification : un seul lien `pennylane_sync` restant, sur la fiche qui reste.

### Compte responsable

- [ ] **C707. Pas d'entrée de menu.** _Non testé_ : aucun compte responsable disponible.
  Où : une fiche client.
  Attendu : le menu « … » ne propose pas « Fusionner un doublon… ».

## Anomalies et remarques

- [x] **R701. Historique d'une fiche absorbée : noms techniques.** (C705) La Timeline de la fiche absorbée affiche « merged_at » et « merged_into », une date au format technique et un identifiant tronqué. Correctif proposé : libellés « Fusionnée le » (date lisible) et « Fusionnée dans » (nom de la fiche qui reste), dans `src/lib/auditTrail.js`. Corrigé par `a056efcd` (accord d'Eric le 2026-12-04), test `R701` de `scripts/audit-trail.test.mjs` vu échouer puis passer. Retest : R701-bis.
- [x] **A701. « Supprimer définitivement » reste proposé sur une fiche fusionnée.** Tranché par Eric le 2026-12-06 : on garde. (C705) Sans danger : la fiche absorbée ne porte plus rien et l'historique de la fusion n'a pas de lien vers elle (il est gardé). C'est même le geste pour retirer les fiches d'essai. À trancher par Eric : garder ou masquer.
- [x] **A702. Note interne « en double » dans la ligne de fusion.** (C706) Vérifié dans le journal : la ligne montre l'ancienne note (« [Fiche CLI-20545 …] ») puis la nouvelle, qui la contient et y ajoute « [Fiche CLI-20546 …] Adresse : Albi ». Les données sont justes ; c'est l'affichage d'un texte long modifié, comme pour toute note.
- [ ] **A703. Création d'une fiche en doublon** (hors fusion, remarques de Grok) : l'avertissement ne signale pas une ville différente ; il affiche le téléphone sous deux formats ; deux confirmations à la suite (« Créer quand même », puis « Oui, c'est une autre personne ») ; nom saisi « Eric Pudebat » affiché en capitales. À trier dans un passage dédié.

## Retest des corrections

- [x] **R701-bis. Historique d'une fiche absorbée.** 2026-12-04 — retour : « l'historique affiche maintenant « Fusionnée le » et « Fusionnée dans » » (Grok, sur le déploiement de `51a4c927`). Affichage seul.
  Où : la fiche absorbée CLI-20545 (ou CLI-20547), onglet Échanges, après mise à jour de l'application.
  Attendu : « Fusionnée le » suivi d'une date lisible, « Fusionnée dans » suivi de « Pudebat Eric (CLI-20544) » ; plus de « merged_at » ni « merged_into ».
  Vérification : rien (affichage seul).

## Fiches d'essai à retirer

CLI-20544 (fiche active, avec l'appareil « PAC Air/Eau » d'essai), CLI-20545, CLI-20546, CLI-20547 (fusionnées). À supprimer par Eric depuis chaque fiche, menu « … » → « Supprimer définitivement » (administrateur). CLI-20542 ne vient pas de cette recette. Au 2026-12-04 au soir, les quatre fiches sont toujours en base (suppression non faite, en attente de la confirmation d'Eric).
