# Recette du 4 décembre 2026 — Imprévus d'un rendez-vous — consignes pour Grok

## Ta mission

Tu vérifies, dans un navigateur, ce qui vient d'être livré dans le Planning de Majord'home (logiciel de gestion d'un artisan du chauffage) : la zone « Un imprévu ? » de la fenêtre d'un rendez-vous (décaler ou annuler avec un motif), l'aspect d'un rendez-vous annulé, son rétablissement, et la nouvelle présentation de la fenêtre. Personne ne l'a encore regardé à l'écran : ton rapport est la première vérification visuelle.

- **Adresse** : https://majordhome.vercel.app
- **Compte** : Eric t'ouvre une session administrateur de l'entreprise Mayer Énergie. Tu ne saisis jamais de mot de passe toi-même.
- **Version attendue** : commit `ec4e706e` ou plus récent (déploiement de production prêt, vérifié le 2026-12-04). Si un bandeau « Nouvelle version disponible » apparaît, clique « Mettre à jour ». Sinon, recharge sans le cache (Ctrl + Maj + R) avant de commencer.
- **Écran** : fenêtre d'ordinateur d'environ 1440 px de large.
- **Ordre** : fais les tests dans l'ordre, C501 à C511. Chacun part de l'état laissé par le précédent.

## Règles absolues : c'est la base réelle de l'entreprise

Tu travailles sur les vraies données d'une entreprise en activité. Pour cette recette, tu vas **créer un client d'essai et un rendez-vous d'essai, et n'agir que sur eux**.

Tu peux, **uniquement sur le client d'essai et sur son rendez-vous** :

- créer le client (C501), créer la demande SAV et le rendez-vous (C502) ;
- cocher « Confirmé au client », décaler, modifier, glisser, annuler, rétablir et supprimer ce rendez-vous, comme le décrivent les tests.

Ne fais jamais :

- toucher à un autre client ou à un autre rendez-vous que ceux d'essai : ni les ouvrir pour les modifier, ni les glisser, ni les annuler ;
- cliquer « Envoyer un rappel (SMS) », ni rien qui envoie un e-mail, un SMS ou un lien ;
- modifier un réglage, ni dans le Planning ni dans Paramètres ;
- supprimer le client d'essai : c'est Eric qui le fait à la fin (C511 te dit où t'arrêter) ;
- toucher aux deux fiches « PUDEBAT ERIC » qui existent déjà (numéros CLI-02403 et CLI-03801).

Avant chaque geste sur un rendez-vous, vérifie dans sa fenêtre que le client est bien « PUDEBAT Eric (essai imprévus) ». Si ce n'est pas le cas, tu fermes sans rien faire et tu le notes. Si un test semble demander autre chose que ce qui est écrit, tu t'arrêtes et tu le notes `ÉRIC`. Si tu as un doute, tu t'abstiens et tu le dis. N'inscris dans ton rapport aucune donnée d'un autre client.

**Dates** : les tests posent le rendez-vous les mardi 8, mercredi 9 et jeudi 10 décembre 2026. Si ces jours sont passés quand tu fais la recette, prends les mardi, mercredi et jeudi de la semaine suivante et dis-le dans ton rapport.

## Ce qui a changé, en bref

- **Imprévu** : dans la fenêtre d'un rendez-vous, une zone « Un imprévu ? » propose « Décaler le RDV… » et « Annuler le RDV… ». Les deux demandent un motif pris dans une liste (Client absent, Météo, Matériel non livré, Panne, Personne malade, Demande du client, Autre) ; « Autre » exige un commentaire. « Modifier le RDV » reste la correction d'une erreur de saisie, sans motif.
- **Client prévenu** : si le client avait eu l'heure (« Confirmé au client »), un avertissement le rappelle avant de décaler ou d'annuler. Glisser un rendez-vous confirmé dans le planning demande aussi un motif.
- **Rendez-vous annulé** : il reste sur le planning dans la couleur de la personne, texte barré, avec un repère « interdit » ; le motif s'affiche au survol. Il ne se déplace plus. Un interrupteur « Annulés » dans les filtres le masque. La fenêtre propose « Rétablir le RDV ».
- **Fenêtre du rendez-vous** : un bandeau d'état en haut, la durée écrite en heures (« 1 h 30 »), « Type et objet » et « Historique » repliés, « Supprimer le RDV » visible au pied à la place du menu « … ».

## Ton rapport

Pour chaque test, une ligne :

| Test | Verdict | Ce que tu as vu | Capture |
|---|---|---|---|
| C501 | OK / KO / À VOIR / ÉRIC / NT | une phrase, factuelle | nom du fichier si KO ou À VOIR |

- **OK** : conforme à « Attendu ».
- **KO** : écart net. Décris ce que tu vois, où, et ce qui était attendu. Joins une capture.
- **À VOIR** : tu doutes, ou c'est conforme mais te semble mal fini (alignement, texte coupé, contraste faible).
- **ÉRIC** : le test demande un geste hors de ce qui t'est permis, un autre compte ou un autre appareil.
- **NT** : non testable, avec la raison.

Note aussi, à C501, le **numéro du client d'essai** affiché sur sa fiche.

Termine par :

1. la liste des KO, du plus gênant au moins gênant ;
2. tes remarques d'ergonomie sur la fenêtre du rendez-vous et la zone « Un imprévu ? », cinq au plus.

---

## Tests

- **C501. Créer le client d'essai.**
  Où : menu Clients → bouton « Nouveau client ».
  Saisir : nom `PUDEBAT`, prénom `Eric (essai imprévus)`, téléphone `06 86 26 98 09`, e-mail `e.pudebat@hotmail.fr`, adresse `Place de la Libération, 81600 Gaillac` (choisis la proposition d'adresse correspondante si une liste apparaît). Enregistre. Si l'outil signale un doublon avec une fiche existante, choisis de créer quand même ; ne fusionne rien, n'ouvre pas la fiche existante.
  Attendu : la fiche du nouveau client s'ouvre, avec un numéro de client. Note ce numéro.

- **C502. Poser un rendez-vous SAV d'essai.**
  Où : menu Planning → bouton « Nouveau RDV ».
  Saisir : client : cherche `essai imprévus` et choisis le client d'essai ; type : SAV. Une fenêtre de demande SAV s'ouvre : description `Essai recette imprévus`, urgence normale, puis « Créer la demande SAV » (pas « Créer et planifier » s'il est proposé). La fenêtre du rendez-vous reprend. Puis créneau mardi 8 décembre à 10 h 00, durée 1 h 30, personne : Eric Pudebat. Enregistre.
  Attendu : sur le planning, un bloc au 8 décembre de 10 h 00 à 11 h 30, dans la couleur d'Eric Pudebat (vert). Aucune erreur affichée.

- **C503. La fenêtre du rendez-vous.**
  Où : Planning, clic sur le rendez-vous d'essai.
  Saisir : rien. Déplie puis replie « Type et objet » et « Historique ».
  Attendu :
  - en haut, un bandeau d'état (type SAV, statut) ;
  - sous la date, une zone « Un imprévu ? » avec deux boutons, « Décaler le RDV… » et « Annuler le RDV… » ;
  - la durée écrite « 1 h 30 », jamais « 90 min » ;
  - « Type et objet » et « Historique » repliés à l'ouverture, qui s'ouvrent au clic ; « Historique » montre un nombre entre parenthèses ;
  - au pied de la fenêtre, un bouton « Supprimer le RDV » visible (ne clique pas), et plus de menu « … ».
  Ferme avec « Fermer ».

- **C504. Confirmer le rendez-vous au client.**
  Où : fenêtre du rendez-vous d'essai, section de confirmation.
  Saisir : clique « Confirmé au client ». **Ne clique pas** « Envoyer un rappel (SMS) ».
  Attendu : la section dit « Confirmé au client le … par Eric » ; le bandeau d'état le montre. Ferme : sur le planning, la vignette porte une petite coche.

- **C505. Décaler pour un imprévu, avec motif.**
  Où : fenêtre du rendez-vous d'essai → zone « Un imprévu ? » → « Décaler le RDV… ».
  Saisir : d'abord, sans choisir de motif, essaie de poser un nouveau créneau dans la grille. Puis choisis le motif « Météo », écris `pluie forte` en commentaire, et pose le rendez-vous le mercredi 9 décembre à 14 h 00, même personne. Valide.
  Attendu :
  - un avertissement dit que le client avait eu cette heure et qu'il faudra le rappeler puis reconfirmer ;
  - sans motif, la pose est refusée ou le bouton reste inactif, avec une phrase qui demande le motif ;
  - après validation, le bloc est au 9 décembre de 14 h 00 à 15 h 30 ;
  - en rouvrant la fenêtre, le rendez-vous n'est plus « Confirmé au client ».

- **C506. Corriger une saisie, sans motif.**
  Où : fenêtre du rendez-vous d'essai → « Modifier le RDV ».
  Saisir : passe l'heure de 14 h 00 à 15 h 00, même jour, même durée. Enregistre.
  Attendu : aucun motif n'est demandé ; le bloc est au 9 décembre de 15 h 00 à 16 h 30.

- **C507. Glisser un rendez-vous confirmé demande un motif.**
  Où : fenêtre du rendez-vous d'essai → « Confirmé au client » ; ferme ; puis, dans le planning, glisse le bloc d'essai au jeudi 10 décembre à 9 h 00.
  Saisir : dans la fenêtre qui s'ouvre, essaie de valider sans motif ; puis choisis « Demande du client » et valide.
  Attendu : une fenêtre d'accord s'ouvre au lâcher, avec la liste des motifs ; le bouton de validation reste inactif sans motif ; après validation, le bloc est au 10 décembre de 9 h 00 à 10 h 30.

- **C508. Annuler avec motif.**
  Où : fenêtre du rendez-vous d'essai → « Confirmé au client » ; puis zone « Un imprévu ? » → « Annuler le RDV… ».
  Saisir : choisis « Autre » sans commentaire et clique le bouton d'annulation ; puis écris `essai recette` en commentaire et confirme.
  Attendu :
  - l'avertissement « Le client avait été prévenu : pensez à l'appeler » ;
  - avec « Autre » sans commentaire, le bouton n'annule pas et explique qu'il faut préciser le motif ;
  - après confirmation, sur le planning, le bloc reste vert (couleur d'Eric), son texte est barré, avec un petit repère « interdit » ;
  - au survol du bloc : « Annulé — Autre — essai recette ».
  Capture le bloc annulé, même si tout est OK.

- **C509. Un rendez-vous annulé ne bouge plus et se masque.**
  Où : Planning, semaine du 7 décembre.
  Saisir : essaie de glisser le bloc annulé vers un autre créneau, puis d'étirer son bord bas ; ensuite, dans les filtres du planning, décoche « Annulés », puis recoche.
  Attendu : le bloc ne bouge pas et ne s'étire pas ; il disparaît quand « Annulés » est décoché et revient quand il est recoché.

- **C510. Rétablir le rendez-vous.**
  Où : clic sur le bloc annulé.
  Saisir : dans le bandeau d'état, clique « Rétablir le RDV ».
  Attendu : le bandeau ne dit plus « Annulé » ; sur le planning, le bloc redevient normal (vert, non barré, sans repère « interdit »), au 10 décembre 9 h 00.

- **C511. Supprimer le rendez-vous d'essai.**
  Où : fenêtre du rendez-vous d'essai (vérifie le nom du client) → bouton « Supprimer le RDV » au pied.
  Saisir : confirme la suppression.
  Attendu : le bloc disparaît du planning. **Arrête-toi là** : ne supprime pas le client d'essai, Eric s'en charge.
