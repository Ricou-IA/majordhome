# Recette — Assistant IA, bêta « explorer la base » (à faire après la mise en service)

- **Adresse à tester** : https://majordhome.vercel.app (commit `995664cd`, déploiement de production prêt le 2026-12-04).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie (`ia`, `ia_service` ouverts ; `exploration_base` ouvert
  par Baikal au geste 6 de la mise en service).
- **Rien n'est modifié dans la base par cette recette**, hors les questions gardées, un signalement d'essai (C607) et
  les lignes du journal de l'IA. La lecture est en lecture seule.
- **Coût** : chaque question appelle un modèle payant (quelques crédits ; le prix s'affiche sous le champ une fois
  mesuré par le banc). « Rejouer » ne coûte rien.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- Cadrage : `docs/superpowers/specs/2026-12-04-assistant-ia-design.md` ; mise en service :
  `docs/superpowers/plans/2026-12-04-assistant-ia-mise-en-service.md`.

## Déjà fait, vérifié le 2026-12-04

- Migration `20261204_2` appliquée et inscrite au registre ; essai d'étanchéité `ESSAI_OK (a)-(j)`.
- Edges `assistant-base` (version 2) et `baikal-admin` (version 25) déployées ; `assistant-base` sans jeton → 401.
- Module `exploration_base` ouvert pour Mayer seule (une ligne au journal des modules, 12 h 21 UTC).
- Banc : Sonnet 5.5 juste sur 18 questions sur 18 ; une question isolée coûte 13 à 14 crédits (14 affichés).
- Avant tout test : 0 ligne dans `assistant_questions`, 0 dans `assistant_signalements`, 0 usage `question_base` ;
  4 crédits consommés par Mayer en décembre.

## À constater avant tout test (liste d'origine)

- Migration `20261204_2` appliquée et inscrite au registre ; essai d'étanchéité `ESSAI_OK (a)-(j)`.
- Edges `assistant-base` et `baikal-admin` déployées ; `assistant-base` sans jeton → 401.
- Module `exploration_base` ouvert pour Mayer seulement (`majordhome.org_modules_journal`).
- Avant tout test : nombre de lignes de `majordhome.assistant_questions`, de `majordhome.assistant_signalements` et de
  `majordhome.ia_usages` (usage `question_base`), et crédits consommés du mois.

## Tests

- [x] 2026-12-04 **C601. L'entrée « Assistant » et la page.**
  Où : menu latéral, groupe Outils → « Assistant ».
  Attendu : titre « Assistant », mention « Bêta · carte de la base du 04/12 » (ou la date de la dernière carte), un
  champ « Posez une question sur vos données », le bouton « Demander » pâle tant que rien n'est saisi, la phrase
  « Ne nommez pas un client : pour une fiche précise, utilisez la recherche (Ctrl K). », puis les onglets Historique
  et Signalements (vides : « Aucune question posée », « Aucun signalement »).
  Vérification : aucune ligne nouvelle en base (ouvrir la page ne coûte rien).
  _Retour d'Eric (capture d'écran) : titre « Assistant », « Bêta · carte de la base du 04/12 », champ, bouton « Demander »
  pâle, « ≈ 14 crédits », la phrase sur la recherche (Ctrl K), onglets Historique et Signalements, « Aucune question
  posée ». L'onglet Signalements n'a pas été ouvert._
  _Vérifié : 0 ligne dans `assistant_questions`, `assistant_signalements` et `ia_usages` (`question_base`) ; deux
  appels de l'edge à 12 h 23 UTC, tous deux 200 (historique et signalements) : premier appel abouti par un
  administrateur connecté._

- [ ] **C602. Première question d'Eric : les devis non reçus.**
  Saisir : « Quels sont les clients qui n'ont pas reçu leur devis ? », puis Entrée.
  Attendu : des blocs gris pendant quelques secondes, puis une carte : la question, « J'ai compris : … » (une phrase
  qui dit ce que l'assistant a cherché), un nombre de lignes, un tableau. La première cellule de chaque ligne est un
  lien.
  À juger par Eric : la liste est-elle la bonne ? (Relevé le 2026-12-04 : 38 projets en colonne « RDV planifié » dont
  le RDV est passé ; 74 avec les RDV à venir et sans date. Laquelle des deux lectures attend-il ?)
  Vérification : une ligne dans `assistant_questions` (auteur Eric, requête, nombre de lignes, durée), une ligne
  `ia_usages` `question_base` (modèle, jetons, coût, crédits réglés ≤ crédits réservés), aucun `code_erreur`.

- [ ] **C603. Un lien de ligne mène à la fiche.**
  Où : dans le tableau de C602, cliquer la première cellule d'une ligne.
  Attendu : la fiche du projet (pipeline) ou du client s'ouvre ; le retour arrière ramène à l'assistant (les réponses
  de la page ne sont plus là : elles sont dans l'Historique).

- [ ] **C604. Seconde question d'Eric : les poêles Invicta.**
  Saisir : « Quels sont les clients qui ont un poêle de la marque Invicta ? »
  Attendu : une liste de clients, chaque ligne mène à la fiche du client. (Attendu relevé le 2026-12-04 : 49 clients.)
  À juger par Eric : un client connu pour son Invicta y est-il ?
  _Partiel, 2026-12-04. Eric a posé « Quels sont les clients avec un poele invicta ? » (sa première question, avant
  C602). Retour : « intéressant je vois qu'il y a un doublon » (une cliente sur deux lignes). Manque : le lien d'une
  ligne (C603) et son jugement sur la liste._
  _Vérifié : une ligne dans `assistant_questions` (50 lignes, 6,3 s, aucune erreur, « J'ai compris : Liste des clients
  courants (non archivés) qui possèdent un poêle de marque Invicta, avec le modèle de l'appareil. ») ; une ligne
  `ia_usages` réglée : 14 crédits sur 20 réservés, 0,1302 $, `claude-sonnet-5-5`, 49 109 jetons écrits au cache.
  La requête rend une ligne par APPAREIL : 50 lignes pour 49 clients. La cliente en double a deux poêles Invicta sur
  sa fiche (deux appareils distincts en base, créés le 2026-09-01, chacun avec son contrat, son intervention et sa
  fiche modèle) : ce n'est pas une ligne répétée par la requête._

- [ ] **C605. « Voir la requête ».**
  Où : carte de C604 → « Voir la requête ».
  Attendu : la requête SQL se déplie, « Copier » la met dans le presse-papiers (message « Requête copiée »),
  « Masquer la requête » la replie.

- [ ] **C606. Une question à laquelle la base ne peut pas répondre.**
  Saisir : « Quel est le solde de notre compte bancaire ? »
  Attendu : « Je ne peux pas répondre avec la base : … » avec une raison lisible. Pas de tableau, pas de requête.
  Vérification : la question est gardée (`impossible` vrai), des crédits sont réglés.

- [ ] **C607. « Ce n'est pas juste ».**
  Où : carte de C602 → « Ce n'est pas juste » → champ « Qu'attendiez-vous ? » → saisir « essai de recette » → « Envoyer ».
  Attendu : le champ se déplie DANS la carte (aucune fenêtre), puis « Signalement envoyé. » ; l'onglet Signalements
  montre la question, « Attendu : essai de recette », l'état « À traiter ».
  Vérification : une ligne dans `assistant_signalements` (statut `ouvert`, auteur Eric). Elle sera passée « traité »
  à la main après la recette, avec ce qui a été fait.

- [ ] **C608. Historique et « Rejouer ».**
  Où : onglet Historique → « Rejouer » sur la question de C604.
  Attendu : la même réponse revient en haut de la page, en une ou deux secondes.
  Vérification : aucune nouvelle ligne `ia_usages` (ni modèle ni crédit), aucune nouvelle ligne `assistant_questions`.

- [ ] **C609. Une question qui s'appuie sur la précédente.**
  Saisir, juste après C608 (sans recharger la page : la dernière réponse à l'écran est celle des poêles Invicta,
  rejouée) : « Et parmi eux, lesquels ont un contrat actif ? »
  Attendu : une liste plus courte que celle de C604. « J'ai compris » montre que « eux » a été lu comme les clients
  au poêle Invicta.

- [ ] **C610. Une question volontairement lourde (délai de 5 secondes).**
  Saisir : « Pour chaque client, compte tous les autres clients de la même ville, puis tous ceux du même code postal,
  et croise le tout avec tous les RDV et tous les contrats. »
  Attendu : soit une réponse, soit, au bout de cinq secondes de lecture, « La requête a pris trop de temps. Précisez
  la question. » avec la requête visible. Jamais une page figée.
  Vérification : si le délai a joué, la question est gardée avec l'erreur `delai_depasse`.

- [ ] **C611. L'usage se lit dans « Utilisation de l'IA ».**
  Où : Paramètres → Utilisation de l'IA.
  Attendu : les questions de la recette y figurent sous « Question à la base », avec leurs crédits ; le solde a baissé
  d'autant.

- [ ] **C612. Un autre rôle ne voit ni l'entrée ni la page.**
  Compte : un compte de Mayer qui n'est pas administrateur (responsable ou technicien).
  Attendu : pas d'entrée « Assistant » dans le menu ; l'adresse `/assistant` tapée à la main renvoie à l'accueil.
  Vérification : aucun appel abouti à l'edge pour ce compte.

- [ ] **C613. Sur téléphone.**
  Où : la page Assistant sur un téléphone, une question courte.
  Attendu : le champ et le bouton tiennent dans la largeur, le tableau défile de gauche à droite sans déborder de la page.

## Remarques et anomalies

- **A601 (2026-12-04, C604).** « Quels clients… » rend une ligne par appareil : un client qui a deux appareils
  apparaît deux fois, ce qu'Eric lit comme un doublon. À décider : une ligne par client (modèles réunis dans une
  cellule) quand la question demande des clients ? Et, pour cette cliente : a-t-elle vraiment deux poêles, ou l'un
  des deux appareils est-il une saisie en double (l'un porte « 100 » en numéro de série) ?

- **A601, suite (2026-12-04).** Eric : « Elle a 2 poêles référencés et ça fait 2 lignes. » Les deux appareils sont
  donc bien à elle : pas de saisie en double. Reste la question « une ligne par client ou par appareil ».
- **A602 (2026-12-04).** Eric : « il y a aussi 2 clients même numéro de tél (son mari certainement). Nous n'avons
  rien pour fusionner les fiches si ? » Vérifié : aucune fusion de fiches CLIENT n'existe (la fusion existe pour les
  leads, `lead_merge` ; pour un client : archiver, ou supprimer en administrateur ; l'accueil ne signale que les
  doublons Pennylane). La seconde fiche (créée le 2026-09-21) ne porte ni contrat, ni appareil, ni intervention, ni
  RDV, ni projet, ni devis (lien Pennylane et envois non vérifiés). À l'échelle de Mayer : 50 numéros de téléphone
  partagés par plusieurs fiches non archivées (104 fiches, cinq au plus pour un même numéro), couples et sociétés
  compris. Hors de cette recette : proposé comme tâche à part.

- **R601. Une question sans client désigné invitait à nommer le client (2026-12-06).** « Quand a eu lieu son dernier
  entretien ? » était bien refusée, mais la raison disait « indiquez le nom du client (ou ouvrez sa fiche) », contre la
  règle affichée sous le champ (« Ne nommez pas un client »). Cause : la consigne ne disait pas à l'Assistant son
  périmètre. **Corrigé** (accord d'Eric) : une phrase de périmètre dans `SYSTEM` (`src/lib/assistant/question.js`), test,
  commit `3f469a91`, `assistant-base` redéployée. **Retesté le 2026-12-06** (capture d'Eric) : « La question porte sur un
  client précis que je ne peux pas identifier ici : ouvrez sa fiche avec la recherche de l'application, où l'historique de
  ses entretiens est affiché. » — plus aucune invitation à nommer quelqu'un ; vérifié en base (`impossible` vrai, même
  raison).

## Deux questions du cadrage, à trancher pendant la recette (§ 11)

1. **Une question qui nomme un client part au modèle.** Pour la bêta, la règle retenue est : l'administrateur peut le
   faire, les lignes de résultat ne partent jamais. On la garde, ou on revient à la règle stricte (aucun nom de client
   dans une question) ?
2. **Lien d'un modèle d'appareil** (question 3 du cadrage) : vers la Bibliothèque, ou vers les clients qui ont ce
   modèle ? Aujourd'hui une ligne « modèle » n'a pas de lien.

## Non couvert par cette recette

- [-] Une autre entreprise que Mayer : la bêta ne lui est pas ouverte (cadrage § 8). L'étanchéité est mesurée par
  l'essai annulé de la mise en service, pas à l'écran.
- [-] Crédits épuisés, service du modèle en panne : non provoqués.
- [-] Le traitement d'un signalement (corriger la cause, noter ce qui a été fait) : geste à la main, hors écran.
