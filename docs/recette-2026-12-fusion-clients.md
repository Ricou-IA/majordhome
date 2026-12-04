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

- [ ] **C701. Un doublon dont une fiche est vide.**
  Où : une fiche client qui a un doublon (même téléphone ou même e-mail), menu « … » en haut à droite.
  Saisir : « Fusionner un doublon… », choisir la fiche vide dans « Doublons probables ».
  Attendu : la ligne du doublon dit pourquoi (« même téléphone »…) et « Vide ». L'aperçu montre les deux fiches côte à côte, le sort de chaque champ en toutes lettres, « La fiche absorbée ne porte rien. » Après « Fusionner dans cette fiche » : « Fusion faite. », la fiche ouverte se recharge.
  Vérification : la fiche absorbée est archivée, `merged_into` = la fiche ouverte ; une ligne dans `dedup_merge_history`.

- [ ] **C702. Un doublon qui porte des choses.**
  Saisir : choisir un doublon dont le résumé n'est pas « Vide » (RDV, appareils…).
  Attendu : « Suit la fiche qui reste » liste les comptes ; après la fusion, le message les reprend ; les onglets de la fiche ouverte les montrent.
  Vérification : les lignes déplacées portent la fiche qui reste.

- [ ] **C703. Deux fiches avec un contrat chacune.**
  Attendu : dans la liste, le doublon affiche « Les deux fiches ont un contrat… » à la place du résumé ; dans l'aperçu, le refus en tête et « Fusionner » grisé.
  Vérification : rien n'a changé en base.

- [ ] **C704. « Inverser ».**
  Saisir : dans l'aperçu, « Inverser » puis « Fusionner dans l'autre fiche ».
  Attendu : l'aperçu se relit (colonnes échangées) ; après la fusion, l'adresse passe à l'autre fiche, qui s'ouvre avec ses propres valeurs (« Modifier » montre bien cette fiche, pas l'ancienne).

- [ ] **C705. La fiche absorbée ouverte par son ancienne adresse.**
  Où : l'adresse de la fiche absorbée (historique du navigateur, ou lien gardé).
  Attendu : bandeau « Cette fiche a été fusionnée dans … (n°) le … » et « Ouvrir la fiche » ; pas de « Désarchiver ».

- [ ] **C706. La Timeline de la fiche qui reste.**
  Où : onglet Échanges de la fiche qui reste.
  Attendu : une ligne « … via fusion de fiches » sur la fiche elle-même, pas une ligne par RDV ou appareil déplacé ; l'historique de la fiche absorbée apparaît aussi.

- [ ] **C708. Un doublon rattaché au même client Pennylane** (si Eric en trouve un).
  Attendu : la fusion passe ; dans Pennylane, la fiche du client garde son identité ; aucun message « Pennylane non mis à jour ».
  Vérification : un seul lien `pennylane_sync` restant, sur la fiche qui reste.

### Compte responsable

- [ ] **C707. Pas d'entrée de menu.**
  Où : une fiche client.
  Attendu : le menu « … » ne propose pas « Fusionner un doublon… ».
