# Recette — Planning : imprévus d'un RDV, RDV annulé, fenêtre du RDV (2026-12-04)

- **Adresse testée** : https://majordhome.vercel.app (commit `ec4e706e`, déploiement de production prêt ; code du
  planning dans `fdb0c183` et `18b68a1e`).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie.
- **Données d'essai** : un client et un RDV créés pour la recette (C501, C502), supprimés à la fin (C511). Aucun client
  existant n'est modifié. Les deux fiches « PUDEBAT ERIC » déjà en base (CLI-02403, CLI-03801) ne sont pas touchées.
- **Ni e-mail ni SMS** : ne jamais cliquer « Envoyer un rappel (SMS) » pendant la recette.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- **Version pour Grok** : [recette-2026-12-imprevus-rdv-grok.md](recette-2026-12-imprevus-rdv-grok.md), mêmes numéros de tests
  (C501 à C511) ; la suppression du client d'essai reste à Eric.
- Brief : « Planning : modale Modifier le RDV, zone Imprévus, RDV annulé barré » (2026-12-04).

## Déjà fait, vérifié le 2026-12-04

- Migration `20261204_1` appliquée en production et inscrite au registre : RLS active, vue en `security_invoker`,
  `anon` et `baikal_reader` sans droit, un membre ajoute et lit sans pouvoir modifier ni supprimer, auteur posé par la
  base, RDV inconnu refusé (`imprevu_rdv_inconnu`). Essais annulés.
- Aucune edge à déployer pour ce lot.
- Déploiement de production prêt, site servi ; le texte « Annuler le RDV… » est bien dans les fichiers en ligne.
- Avant tout test : `appointment_imprevus` = 0 ligne.

## Tests

- [ ] **C501. Créer le client d'essai.**
  Où : Clients → « Nouveau client ».
  Saisir : nom `PUDEBAT`, prénom `Eric (essai imprévus)`, téléphone `06 86 26 98 09`, e-mail `e.pudebat@hotmail.fr`,
  adresse `Place de la Libération, 81600 Gaillac`. Si l'outil signale un doublon (les deux fiches existantes), créer
  quand même.
  Attendu : la fiche s'ouvre avec un nouveau numéro de client.
  Vérification : la fiche existe dans `majordhome.clients`, numéro relevé ici.

- [ ] **C502. Poser un RDV SAV d'essai, à Eric.**
  Où : Planning → « Nouveau RDV ».
  Saisir : client d'essai ; type SAV. La fenêtre de demande SAV s'ouvre : description `Essai recette imprévus`, urgence
  normale. Créneau mardi 8 décembre, 10 h 00, durée 1 h 30, personne : Eric Pudebat.
  Attendu : bloc dans la couleur d'Eric (vert), au 8 décembre 10 h 00 ; le RDV apparaît dans l'agenda Google d'Eric.
  Vérification : `appointments` (type `service`, `scheduled`, 2026-12-08 10:00–11:30, carte SAV rattachée).

- [ ] **C503. La fenêtre du RDV se lit d'un coup d'œil.**
  Où : clic sur le RDV d'essai.
  Saisir : rien.
  Attendu : en haut, un bandeau d'état (type, statut) ; sous la date, une zone « Un imprévu ? » avec « Décaler le RDV… »
  et « Annuler le RDV… » ; la durée écrite « 1 h 30 » (jamais « 90 min ») ; « Type et objet » et « Historique » repliés,
  qui s'ouvrent au clic ; au pied, « Supprimer le RDV » visible (ne pas cliquer), plus de menu « … ».
  Vérification : rien (affichage seul).

- [ ] **C504. Confirmer le RDV au client.**
  Où : fenêtre du RDV d'essai → section confirmation.
  Saisir : « Confirmé au client » (pas « Envoyer un rappel »).
  Attendu : le bandeau dit « Confirmé » ; une coche apparaît sur la vignette du planning.
  Vérification : `appointments.client_confirmed_at` renseigné, `client_confirmed_by` = Eric.

- [ ] **C505. Décaler le RDV pour un imprévu, avec motif.**
  Où : fenêtre du RDV → « Un imprévu ? » → « Décaler le RDV… ».
  Saisir : sans motif, essayer de poser un créneau (refusé, le motif est demandé). Puis motif « Météo », commentaire
  `pluie forte`, nouveau créneau mercredi 9 décembre, 14 h 00.
  Attendu : avant de poser, l'avertissement « Le client avait eu cette heure… reconfirmez le RDV » ; le RDV passe au
  9 décembre 14 h 00 ; il n'est plus « Confirmé ».
  Vérification : `appointment_imprevus` = 1 ligne `decalage`, motif `meteo`, commentaire « pluie forte », ancien
  2026-12-08 10:00–11:30, nouveau 2026-12-09 14:00, `client_etait_confirme` vrai, auteur Eric ;
  `appointments.client_confirmed_at` vide.

- [ ] **C506. Corriger une saisie sans motif.**
  Où : fenêtre du RDV → « Modifier le RDV ».
  Saisir : passer de 14 h 00 à 15 h 00 le même jour.
  Attendu : aucun motif demandé ; le RDV est à 15 h 00.
  Vérification : `appointment_imprevus` toujours 1 ligne.

- [ ] **C507. Glisser un RDV confirmé demande un motif.**
  Où : fenêtre du RDV → « Confirmé au client », puis fermer et glisser le bloc au jeudi 10 décembre, 9 h 00.
  Saisir : dans la fenêtre d'accord, essayer de valider sans motif (bouton inactif), puis motif « Demande du client ».
  Attendu : le RDV passe au 10 décembre 9 h 00.
  Vérification : `appointment_imprevus` = 2 lignes, la nouvelle `decalage`, motif `demande_client`, nouveau
  2026-12-10 09:00.

- [ ] **C508. Annuler le RDV avec motif.**
  Où : fenêtre du RDV → « Confirmé au client » une dernière fois, puis « Un imprévu ? » → « Annuler le RDV… ».
  Saisir : motif « Autre » sans commentaire et cliquer d'annuler (le bouton explique qu'il faut préciser le motif) ;
  puis commentaire `essai recette`, annuler.
  Attendu : avertissement « Le client avait été prévenu : pensez à l'appeler » ; sur le planning, le bloc garde le vert
  d'Eric, texte barré, repère « interdit » ; au survol « Annulé — Autre — essai recette » ; le RDV disparaît de l'agenda
  Google d'Eric.
  Vérification : `appointments.status` = `cancelled`, `cancellation_reason` = « Autre — essai recette » ;
  `appointment_imprevus` = 3 lignes, la nouvelle `annulation`, motif `autre`.

- [ ] **C509. Un RDV annulé ne bouge plus et se masque.**
  Où : Planning.
  Saisir : essayer de glisser et d'étirer le bloc annulé ; puis, dans les filtres, décocher « Annulés », puis recocher.
  Attendu : le bloc ne bouge ni ne s'étire ; il disparaît quand « Annulés » est décoché, revient ensuite.
  Vérification : `appointments` inchangé (10 décembre 9 h 00).

- [ ] **C510. Rétablir le RDV annulé.**
  Où : clic sur le bloc annulé → bandeau « Annulé » → « Rétablir le RDV ».
  Saisir : rien d'autre.
  Attendu : le bloc redevient normal (vert, non barré) ; le RDV revient dans l'agenda Google d'Eric.
  Vérification : `appointments.status` = `scheduled`, `cancelled_at` et `cancellation_reason` vides ;
  `appointment_imprevus` toujours 3 lignes (le rétablissement ne s'y écrit pas).

- [ ] **C511. Fin : supprimer le RDV puis le client d'essai.**
  Où : fenêtre du RDV → « Supprimer le RDV » ; puis fiche du client d'essai → menu « … » → Supprimer (saisir le nom).
  Attendu : le RDV quitte le planning et l'agenda Google ; la fiche disparaît de la liste des clients.
  Vérification : plus de RDV ni de carte SAV ni de fiche pour ce client. Ensuite, sur l'accord d'Eric, suppression
  des 3 lignes d'essai de `appointment_imprevus` et rapport de ce qui a été créé puis retiré.

## Non couvert par cette recette

- [-] Jours annulés barrés d'un chantier ou d'une carte à plusieurs jours, « Ouvrir ce jour » : demanderait un chantier
  d'essai, que l'on ne crée pas.
- [-] Écran de téléphone : à regarder à part si Eric le souhaite.
- [-] « Anciens créneaux » (fantômes d'un RDV décalé) : non livré.
