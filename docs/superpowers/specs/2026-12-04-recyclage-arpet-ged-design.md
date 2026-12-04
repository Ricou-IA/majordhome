# Recycler Arpet dans Majord'home : une base documentaire technique qu'on interroge (POC)

> Cadrage du 2026-12-04 avec Eric. Suite de `2026-11-29-outil-documents-rag-design.md` (outil Documents),
> `2026-12-01-depot-par-profil-type-ia-bibliotheque-design.md` (Bibliothèque) et `2026-12-04-assistant-ia-design.md`
> (assistant sur la base). Rien n'est codé, rien n'est appliqué. Approche choisie : « POC sur l'Invicta, puis le
> contenu » (C, § 5). **Validé par Eric le 2026-12-04**, choix du § 12.2 compris.

## 1. Intention

Eric a demandé si « la GED intelligente avec l'accès des pièces pour les utilisateurs » était en place, puis de
« recycler Arpet.ai dans Majord'home ». Précisé le 2026-12-04, dans ses mots :

- « L'idée c'est d'avoir une base documentaire notamment pour les fiches techniques etc. qu'on peut interroger. »
- « Dans un premier temps la base installée, et ensuite la base article. »
- « J'imagine 2 points d'entrée : on est sur la fiche client (on a donc les infos le concernant), le RAG répond sur la
  base des documents dispo. On est sur l'application et on a accès à "tout". »
- Sur la fiche client, les devis font partie de ce qui est disponible (« tu peux avoir accès aux devis »).
- « Oui ça part au modèle, on est sur un POC, on verra la sécu après. »
- « POC sur l'Invicta. »

Ce n'est donc **pas** un classeur des pièces de chaque client (devis, contrats, PV rangés par dossier). C'est une
base de documentation technique à laquelle on pose une question en français et qui répond avec ses sources, depuis
deux endroits. Le but du POC : juger, sur de vrais cas de Mayer, si les réponses valent qu'on investisse dans le
contenu des autres marques.

## 2. Où on en est (mesuré le 2026-12-04, production, lecture seule)

### 2.1 Ce qu'Arpet fait

Dépôts lus : `C:\Dev\Frontend-ARPET` (écrans) et `C:\Dev\Frontend-Baikal` (moteur `baikal-retrieval` v2.5.1,
`ingest-documents` v8.2.0).

- **Quatre couches** : Métier (commune à toutes les organisations), Organisation, Équipe / chantier, Personnel.
- **Écran Documents** : un onglet par couche, catégories, import (PDF, Word, Excel, images, 50 Mo) en Personnel ou en
  Chantier, « proposer à l'équipe » validé par le chef d'équipe.
- **Conversation** : réponse rédigée diffusée au fil de l'eau, citations cliquables qui ouvrent le PDF à la page dans
  un panneau à côté, questions de suivi réécrites, documents nommés (« le CCTP du gros œuvre »), « Approfondir »
  (lecture intégrale du document, 20 s), recherche en plusieurs étapes quand la première ne trouve pas, historique,
  pouces haut / bas qui alimentent une mémoire des bonnes réponses.
- **Mesure** (banc du 2026-09-27, 35 questions réelles) : 86 % de réponses justes, bon document retrouvé 97 %, bonne
  page 71 %, 4,35 s en médiane, 0,018 $ la question en moyenne (0,008 $ hors lecture intégrale).
- **Ingestion** : n8n, LlamaParse, puis Gemini qui redécoupe et réécrit le texte ; environ 1 centime la page, pannes
  documentées.
- **Usage** : aucun client. Le corpus est un marché de travaux (CCTP, CCAP, CCAG, une norme).

### 2.2 Ce que Majord'home en a déjà repris

- Les quatre couches (commune, entreprise, dossier = le client, personnel), avec un accès décidé en base à partir de
  la personne connectée (chez Arpet l'edge passe l'organisation et le projet en paramètres à une fonction réservée
  au serveur).
- La recherche mixte mots + vecteurs (`rag_rechercher`, portage de `match_documents_v15`), les mots-clés, le poids de
  la couche commune, l'écriture par lots, le banc de recherche (18 / 20 borné à l'appareil).
- En plus d'Arpet : ingestion automatique à l'arrivée sans n8n ni LlamaParse, texte du fabricant gardé tel quel, type
  posé par l'IA, Bibliothèque en tableau croisé, « Demander à la notice » (lecture entière des documents d'un
  appareil, citations et pièces vérifiées), crédits et journal.

### 2.3 Ce qui manque

1. **Aucun endroit où poser une question à la base.** `documents-rechercher` rend des passages, aucun écran ne
   l'appelle (seul le banc) ; l'assistant du 2026-12-04 n'interroge que la base de données.
2. **Aucune réponse rédigée à partir des passages** : pas de consigne, pas de citations vérifiées, pas de lecteur
   ouvert à la page depuis une réponse.
3. **Le contenu.** C'est le plus gros manque, et la reprise d'Arpet n'y change rien :

   | Parc installé (1 025 appareils, toutes entreprises) | Appareils | Documents dans la base |
   |---|---|---|
   | Sans marque renseignée | 716 | aucun |
   | Invicta | 50, dont 43 avec un modèle saisi et 30 rattachés à leur fiche de modèle | 599 fichiers (1 945 lignes) |
   | Edilkamin | 36 | aucun |
   | Jolly Mec | 27 | aucun |
   | Cadel 17, MCZ 14, Atlantic 14, Daikin 10, Mitsubishi 9, Cola 8… | 6 à 17 chacun | aucun |

   Sur les 299 documents communs, **36** servent un appareil réellement installé (25 modèles, 31 appareils
   rattachés), dont **4 prêts**. 9 documents sont prêts en tout (350 passages), 290 attendent. Une question posée
   depuis une fiche client ne trouverait de la documentation que pour environ 5 % du parc.
4. **La base articles** : 27 fiches techniques rattachées à des articles (`product_documents`), hors de la base
   interrogeable (seule source branchée : `equipment_document`).

### 2.4 Les « pièces » d'un client, pour mémoire

Certificats : 213 PDF archivés. Contrats : 124 PDF. Devis : 8 PDF archivés, 73 devis natifs avec leurs lignes en
base, 711 devis Pennylane dont la base ne garde que l'en-tête (numéro, objet, statut, date, montants, lien du PDF),
**pas les lignes**. PV de réception : 2 PDF. Factures : chez Pennylane. Fichiers déposés à la main sur un client : 1.
Presque tout est produit par Majord'home à partir de données que l'assistant sur la base lit déjà : ces pièces ne sont
pas l'objet de ce cadrage.

## 3. Objectifs du POC (tranche 1)

1. **Poser une question à la documentation depuis la fiche d'un client.** La recherche est bornée aux documents de
   ses appareils ; la réponse peut s'appuyer sur ce que l'application sait de lui (appareils, contrat, interventions,
   devis).
2. **Poser une question à toute la base depuis l'application** (Bibliothèque), sur tout ce que la personne a le droit
   de voir.
3. **Une réponse rédigée, courte, avec ses sources** : chaque source ouvre le PDF à la page citée. « Rien dans la
   documentation » quand c'est le cas, jamais une réponse inventée.
4. **Préparer les 36 documents utiles au parc** (et non les 299), après mesure du coût et sur le oui d'Eric.
5. **Pouvoir juger** : chaque question et sa réponse sont gardées, avec un geste « Ce n'est pas juste » ; un banc de
   réponses rejouable dit si la bonne page est citée.

## 4. Non-objectifs, et ce qui ferait échouer le POC

**Hors de la tranche 1** : les autres marques du parc et les 716 appareils sans marque (tranche 2) ; la base articles
(tranche 3) ; les questions de suivi, « Approfondir », la recherche en plusieurs étapes, la mémoire des bonnes
réponses ; les documents propres à l'entreprise et les fichiers déposés sur un client (couches `entreprise` et
`dossier`, toujours non traitées) ; la lecture des lignes d'un devis Pennylane ; le branchement dans l'assistant
(`/assistant`) ; tout changement de comportement de « Demander à la notice », de `documents-rechercher`, de
l'ingestion ou de la Bibliothèque en dehors de la barre de question (deux retouches sans changement de comportement
sont prévues : le module de recherche partagé du § 6.3 et la constante de coût du § 6.8) ; le changement de nom en
Arpet ; les normes et DTU.

**Ce qui ferait échouer le POC même s'il « marche »** : un passage ou une donnée d'une entreprise visible d'une
autre ; une réponse qui cite une page que le modèle n'a pas reçue ; une affirmation technique sans source présentée
comme tirée de la notice ; « rien trouvé » affiché alors que la recherche a échoué ; une question payée deux fois sur
un double clic ; un prix d'achat ou une marge dans ce qui part au modèle ou dans la réponse.

## 5. Approches considérées

- **A. POC sur ce qui existe.** Préparer les 36 documents, brancher la question aux deux entrées, juger sur des cas
  Invicta. Peu coûteux, visible vite ; ne couvre que 5 % du parc.
- **B. Le contenu d'abord.** Documenter les marques du parc (Edilkamin, Jolly Mec, Cadel, MCZ…) et compléter marque et
  modèle sur les fiches, puis brancher la question. Long, rien de visible avant la fin, et on investit sans savoir si
  les réponses sont bonnes.
- **C. A, puis B dans l'ordre du parc — retenue par Eric** (« POC sur l'Invicta »). On prouve d'abord que ça répond
  bien.
- **Écartée : brancher Arpet tel quel** (appeler `baikal-retrieval` et ingérer chez lui). Autre projet Supabase (les
  comptes de Majord'home n'y existent pas), ingestion par n8n + LlamaParse + réécriture par Gemini (1 centime la page,
  fragile), et décision d'Eric du 2026-11-28 : le moteur vit dans le projet de Majord'home.
- **Écartée pour l'entrée « tout » : lire les documents en entier** comme « Demander à la notice ». Cela tient pour un
  appareil (quelques documents), pas pour toute la base.

## 6. Conception de la tranche 1

### 6.1 Vue d'ensemble

```
Fiche client ─┐                         ┌─ rag_rechercher (au jeton de la personne)
              ├─ barre de question ─► edge de réponse ─┼─ contexte du client (au jeton, entrée client seulement)
Bibliothèque ─┘                         └─ modèle (Claude) ─► réponse + passages cités ─► écran, lecteur à la page
```

Un seul moteur, un seul composant d'écran, deux points d'entrée. La seule différence entre les deux : l'entrée client
passe `client_id`, ce qui borne la recherche et ajoute le contexte du client.

### 6.2 Module et droits

- Module de l'offre nouveau, **fermé par défaut**, ouvert pour Mayer seule (par Baikal ou `org_set_modules`, jamais un
  `UPDATE`), et qui exige `ia_service`. Nom au choix du constructeur (proposé : `questions_documents`).
- Entrée Bibliothèque : droit `documents.view` (tous les rôles par défaut). Entrée client : `clients.view` en plus.
- Tout ce qui est lu l'est **avec les droits de la personne** : passages par `rag_rechercher` (qui dérive les couches
  d'`auth.uid()`), contexte du client par des lectures au jeton de l'utilisateur. La séparation entre entreprises
  n'est pas relâchée par le POC.
- Garde d'écran : barre absente si le module est fermé ou le droit manquant. La garde qui compte est dans l'edge.

### 6.3 Edge de réponse

Nouvelle edge (proposée : `documents-repondre`), `verify_jwt = true`, `requireOrgMembership`, actions fermées :

- `demander` — corps `{ org_id, question, client_id?, equipment_model_id? }` (l'un ou l'autre, jamais les deux).
  Dans l'ordre :
  1. appartenance, module ouvert, droit (`user_can`) ; question validée (`validerParametres`, 500 caractères) ;
  2. **recherche** : mêmes étapes que `documents-rechercher` (mots-clés, vecteur de la question au modèle actif,
     `rag_rechercher` au jeton de la personne, 8 passages), par un module **partagé** entre les deux edges — la
     recherche n'est pas recopiée, et `documents-rechercher` garde exactement son comportement (elle est redéployée).
     Le module partagé rend le **texte entier** de chaque passage pour la consigne (`mettreEnForme` le coupe à
     600 caractères pour l'affichage : cette coupe ne doit pas atteindre le modèle). Couches demandées : `commune`,
     `entreprise`, `dossier`. Avec `client_id`, la fonction borne déjà aux documents du dossier et des appareils du
     client ; avec `equipment_model_id`, aux documents de ce modèle et de sa marque ;
  3. **à quel appareil appartient chaque passage** : `rag_rechercher` ne rend ni marque ni modèle, et le titre d'un
     document relevé est souvent son nom de fichier (« Notice.pdf »). L'edge lit donc, pour les documents trouvés,
     les modèles qu'ils servent **dans l'entreprise de la personne** (liens document → lignes `equipment_documents`
     → fiches de modèle), et les écrit dans la consigne et dans les sources (« Notice · Lodi 10 · p. 12 »). Sur
     l'entrée client, seuls les appareils de ce client sont nommés ; ailleurs, la marque et cinq modèles au plus ;
  4. **aucun passage** : sur l'entrée Bibliothèque ⇒ « Rien dans la documentation », **sans appel au modèle ni
     crédit**. Sur l'entrée client ⇒ le modèle est quand même appelé avec le contexte du client (une question comme
     « que disait son dernier devis ? » n'a pas besoin de la documentation), et la consigne lui interdit alors toute
     affirmation technique. Service de vecteurs en panne ⇒ recherche par les mots seuls, signalée ; recherche en
     échec ⇒ erreur dite, jamais « rien trouvé » ;
  5. **contexte du client** (entrée client seulement, § 6.4) ;
  6. crédits réservés (`ia_credit_reserver`, usage nouveau `question_documents`) ; refus dit si le solde est épuisé ;
  7. **modèle** par `appelerClaude` (`_shared/ia.ts`), outil strict forcé (§ 6.5) ; un seul appel, pas de boucle ;
  8. **vérification** de la réponse (§ 6.5) ; réponse illisible, refus du modèle ou panne ⇒ réservation annulée, rien
     gardé, erreur dite ;
  9. règlement au coût réel (`ia_credit_regler`), journal `ia_usages` **sans la question ni la réponse** ;
  10. rangement de la question et de la réponse (§ 6.6) ; un rangement en échec ne retire pas la réponse à l'écran.
- `historique` — les dernières questions de la personne ; avec `client_id`, celles posées sur ce client par les
  membres qui voient les clients ; avec `portee: 'toutes'`, toutes celles de l'entreprise, pour son administrateur
  seul (c'est par là qu'Eric lit les questions signalées).
- `signaler` — « Ce n'est pas juste », avec un commentaire facultatif.
- `preparer` — entrée client seulement : relève la priorité des documents des appareils de ce client qui attendent
  encore (§ 6.8), comme le fait déjà l'ouverture de « Trouver la pièce ou la panne ».

Modèle de départ : `claude-haiku-5-5` (celui de « Demander à la notice »), à confirmer ou remplacer par
`claude-sonnet-5-5` au banc (§ 8). Le modèle est une ligne de `USAGES`, pas une constante de l'edge.

**Le contrôle `controlerDemande` (refus d'une question qui nomme le client) n'est pas appliqué par cette edge** :
décision d'Eric pour le POC (§ 7). `documents-rechercher`, « Demander à la notice » et l'assistant pièces gardent le
leur. À savoir : la **question** part aussi au service de vecteurs (OpenAI) ; le **contexte du client**, lui, ne part
qu'au modèle (Anthropic).

### 6.4 Contexte du client (entrée fiche client)

Lu au jeton de la personne, donc sous la RLS et la grille des droits : ce qu'elle n'a pas le droit de voir n'est pas
envoyé.

| Donnée | Ce qui part au modèle | Source |
|---|---|---|
| Appareils | type, marque, modèle, année, numéro de série, fiche de modèle rattachée | `majordhome_equipments` |
| Contrat | statut, mois d'entretien | `majordhome_contracts` |
| Interventions | les 10 dernières : nature, date, état, description du SAV, travaux réalisés | `majordhome_interventions` / cartes |
| Devis Pennylane | en-tête seulement : numéro, objet, statut, date, montants | miroir |
| Devis Majord'home | en-tête et lignes : désignation, référence, quantité, prix de vente | `majordhome_quotes`, si `devis.view` |

Mes choix, à corriger par Eric :

- **L'identité du client reste dehors** (nom, adresse, téléphone, e-mail) : elle ne sert à aucune réponse technique.
  Les champs libres (description d'un SAV, travaux) partent tels quels et peuvent contenir un nom : accepté par la
  décision du POC.
- **Jamais de prix d'achat ni de marge**, quel que soit le rôle.
- **Les lignes d'un devis Pennylane ne sont pas lues** dans le POC (elles ne sont pas en base ; l'API ou le PDF
  seraient à brancher). Si la recette montre que le contenu d'un devis sert à répondre, ce sera une suite.
- Contexte borné (taille maximale à fixer par le constructeur, coupé proprement et signalé dans la consigne).

La consigne dit au modèle que la documentation fait foi pour toute affirmation technique, et que le contexte du client
sert à savoir de quel appareil et de quel historique on parle.

### 6.5 Réponse et vérification

Règles pures dans `src/lib/documents/reponseQuestion.js` (testées, copiées pour Deno), sur le modèle de
`reponseNotice.js` :

- **Consigne** : la question, les passages **numérotés** (titre du document, pages, section, texte), le contexte du
  client s'il y en a un. Reprise d'Arpet : répondre seulement à partir des passages, citer chaque affirmation, dire
  quand la documentation ne répond pas, ne jamais inventer une page.
- **Outil strict** (aucun type union) : `reponse` (texte court), `rien_trouve` (booléen), `citations` (numéros de
  passages), `d_apres_la_fiche` (booléen : la réponse s'appuie sur le contexte du client), `etapes` (liste, vide si
  sans objet).
- **Une citation désigne un passage par son numéro** ; le document et la page affichés viennent du passage, jamais
  d'une recopie par le modèle (leçon R401 de la notice). Une citation hors des passages envoyés est retirée.
- **Deux provenances, toujours dites à l'écran** : « d'après la documentation » (avec ses sources) et « d'après la
  fiche du client » (sans page, puisqu'il n'y a pas de document). Une réponse non vide sans aucune citation valable
  et sans `d_apres_la_fiche` est rendue avec la mention « sans source vérifiée ».
- Sonnet 5.5 refuse le choix d'outil forcé : `appelerClaude` rejoue déjà en choix libre.

### 6.6 Ce qui est gardé

Table nouvelle (proposée : `majordhome.documents_questions`), RLS dès la création, **aucune écriture hors RPC
`service_role`**, `anon` sans droit, vue publique en `security_invoker` :

`org_id`, `user_id`, `client_id` (facultatif), `question`, `reponse` (jsonb : texte, étapes, citations résolues en
document + pages), `rien_trouve`, `modele`, `cout_usd`, `credits`, `duree_ms`, `signalee_at`, `signalement`,
`created_at`.

Lecture : son auteur ; pour une question posée sur un client, les membres de l'entreprise qui voient les clients ;
l'administrateur de l'entreprise pour toutes (il juge le POC). Une question signalée est le matériau de la recette et
du banc.

### 6.7 Écran

Un composant partagé (proposé : `QuestionDocuments`), règles dans un module pur, présentation avec la boîte
`src/components/ui` :

```
┌──────────────────────────────────────────────────────────────┐
│ Demander à la documentation                                   │
│ [ Quel diamètre de conduit pour ce poêle ?            ] [↵]   │
│                                                               │
│ Le Lodi 10 se raccorde en 80 mm ; prévoir …                   │
│ 1. Vérifier …                                                 │
│ Sources :  Notice Lodi 10 · p. 12     Fiche technique · p. 2  │
│ Ce n'est pas juste                                            │
└──────────────────────────────────────────────────────────────┘
```

- **Fiche client** : dans l'onglet Résumé. Sous la barre, ce que la question couvre : « Documentation : 2 appareils
  sur 3 » ; un document encore en préparation le dit, et l'ouverture de la barre demande sa préparation (action
  `preparer`). **Aucun appareil documenté** ⇒ la barre reste, avec la phrase « Aucune documentation pour les appareils
  de ce client : la réponse ne s'appuiera que sur sa fiche ».
- **Bibliothèque** : barre en haut de la page, sur toute la base visible. Depuis la ligne d'un modèle, « Demander sur
  ce modèle » pose une étiquette retirable dans la barre et borne la question à ce modèle (`equipment_model_id`) :
  « la vitre du poêle » ne dit pas de quel poêle on parle.
- Clic sur une source ⇒ `LecteurDocument` ouvert à `pageInitiale`, dans la page, sans plein écran. **Le lecteur est à
  étendre** : il ne signe aujourd'hui que des fichiers de `product-documents`, alors qu'un passage commun renvoie à
  la copie du compartiment `documents-communs` ; même règle d'ouverture que la Bibliothèque (fichier de l'entreprise
  quand elle en a un, sinon la copie commune, sinon « pas encore disponible »).
- **Administrateur** : dans la Bibliothèque, un lien « Questions posées » ouvre la liste de toutes les questions de
  l'entreprise, les signalées d'abord.
- Chargement en blocs gris ; un seul envoi à la fois (verrou comme `creerVerrou` de l'assistant : un double clic ne
  paie pas deux fois) ; crédits épuisés, module fermé, recherche indisponible : une phrase chacun.
- Sur téléphone : barre et réponse en pleine largeur, lecteur en dessous.
- Rien de « Demander à la notice » ne change. Les deux coexistent : la notice lit tout un document pour un appareil
  (plus précise, 2 à 9 crédits) ; la documentation cherche dans toute la base.

### 6.8 Contenu : préparer les 36 documents

1. **D'abord, à la main chez Mayer, sans code** : rattacher à leur fiche de modèle les 13 appareils Invicta qui ont un
   modèle saisi et pas de rattachement (« Choisir le modèle fabricant »). La liste des documents utiles en dépend
   (36 aujourd'hui, davantage après).
2. **Mesure sans appel payant** : l'action `mesurer` de `documents-ingestion` mesure tout le stock commun pas encore
   mesuré (elle ne sait pas viser une liste) et note les pages à lire par l'image de chaque document. Le montant des
   documents utiles se calcule sur ces pages à **0,018 $ la page** (mesuré le 2026-11-30). La constante de l'ingestion
   (`COUT_LECTURE_PAGE_USD`, 0,0095 $ dans `src/lib/documents/ingestion.js`) est corrigée à cette valeur avant la
   mesure, sinon le montant affiché serait divisé par deux ; `documents-ingestion` est redéployée.
3. Montant annoncé à Eric ; la même mesure donne aussi le montant du stock entier, pour plus tard.
4. Sur son oui : priorité relevée pour les documents utiles (`rag_document_prioriser`, qui prend des lignes
   `equipment_documents`, organisation par organisation) ; la file fait le reste. Les autres restent en priorité 0.
5. **Ensuite, au fil de l'eau** : un appareil rattaché plus tard, ou une question posée sur un client dont un
   document attend, relève la priorité de ces documents sans nouveau oui (action `preparer`). C'est déjà ce que fait
   l'ouverture de « Trouver la pièce ou la panne », payé par la plateforme.

## 7. Droits, étanchéité, et ce que le POC relâche

**Tenu comme partout** : accès décidé en base à partir de la personne connectée ; RLS dès la création ; `REVOKE …
FROM PUBLIC, anon` ; écritures par RPC `service_role` ; gardes écrites en positif ; module fermé par défaut ; aucune
donnée d'une entreprise lisible d'une autre ; prix d'achat et marges jamais envoyés ; journal des coûts sans le texte
des questions.

**Relâché par la décision d'Eric du 2026-12-04 (« on est sur un POC, on verra la sécu après »)**, pour cette edge et
pour Mayer seulement :

- des données d'un client (appareils, historique, devis) partent au modèle ;
- la question n'est pas contrôlée contre le nom, le téléphone ou l'e-mail du client ;
- le texte de la question et de la réponse est gardé en base (§ 6.6).

**À rejouer avant toute ouverture à une autre entreprise** : essai d'étanchéité en se mettant à la place d'un membre
de l'autre entreprise (0 passage, 0 question, 0 contexte hors de son organisation) ; décision d'Eric sur la règle
« rien d'un client ne sort » ; information des entreprises sur ce qui part chez un fournisseur.

## 8. Mesure du succès

- **Banc de réponses** (`scripts/documents/banc-reponse.mjs`), sur le modèle du banc d'Arpet : pour chaque question
  du jeu existant (22 questions sur des notices Invicta), la bonne page (± 1) est-elle citée, les éléments attendus
  sont-ils dans la réponse, le modèle refuse-t-il quand la documentation ne répond pas ; durée et coût par question.
  Il passe **deux fois** : borné au modèle de l'appareil (ce que font l'entrée client et « Demander sur ce modèle »)
  et sans borne (la barre libre de la Bibliothèque). Le choix du modèle se fait sur le passage borné.
  Appel payant : sur le oui d'Eric, par le relais temporaire habituel (le poste n'a pas la clé du modèle). Les
  attendus restent à valider par Eric.
- **Recette dans le navigateur d'Eric** : dix vraies questions de SAV sur des clients Invicta de Mayer, depuis les
  deux entrées. Le POC est concluant si Eric juge que la réponse lui fait gagner du temps sur au moins la moitié.
- En production : aucune question réglée sans réponse rangée ou rendue ; aucun document des 36 resté en attente plus
  d'un jour après le lancement.

## 9. Coûts

| Poste | Montant | D'où vient le chiffre |
|---|---|---|
| Préparer les 36 documents | à mesurer (§ 6.8) | repère : les 9 documents déjà prêts (219 pages) ont coûté 1,41 $, soit 0,16 $ le document en moyenne ; même moyenne ⇒ ≈ 6 $, ordre de grandeur seulement |
| Préparer les 299 documents | à mesurer, hors POC | même repère ⇒ ≈ 47 $, ordre de grandeur seulement |
| Vecteurs des passages | négligeable | ≈ 0,20 $ estimés pour tout le stock (cadrage du 2026-11-29) |
| Une question, Haiku 5.5 | ≈ 0,001 $, moins d'un crédit | calcul : ≈ 6 000 jetons lus et 500 écrits au tarif de `credits.js` ; à confirmer au banc |
| Une question, Sonnet 5.5 | ≈ 0,017 $, 2 crédits | même calcul |
| Vecteur d'une question | négligeable | journalisé à 0 crédit aujourd'hui |

L'estimation réservée (`USAGES.question_documents.estimation`) est fixée par la mesure d'une question isolée au banc,
pas par ce tableau. Une question sans passage ne coûte rien.

## 10. Ce qui est repris d'Arpet

| Pièce d'Arpet | Sort |
|---|---|
| Couches, recherche mixte, mots-clés, poids de couche, écriture par lots, banc de recherche | **déjà repris** (2026-11-29) |
| Consigne « zéro hallucination », citation de chaque affirmation, « pas trouvé » explicite | **repris** dans la consigne (§ 6.5) |
| Sources cliquables qui ouvrent le PDF à la page | **repris** ; le lecteur de Majord'home existe déjà |
| Banc de réponses (critères, page, refus, coût, durée) | **repris** (§ 8) |
| Pouces et mémoire des bonnes réponses | **adapté** : « Ce n'est pas juste » seulement ; pas de réponse resservie de mémoire |
| Conversation suivie, questions de suivi réécrites | **plus tard**, avec le branchement dans l'assistant |
| « Approfondir » (lecture intégrale) | **déjà couvert** par « Demander à la notice » |
| Écran Documents par couche, import personnel, promotion vers l'équipe | **plus tard**, avec les documents d'entreprise |
| Recherche en plusieurs étapes, documents nommés | **plus tard**, si le banc le demande |
| n8n, LlamaParse, réécriture et enrichissement par Gemini, concepts, croisement de normes, réunions | **non repris** |
| Code TypeScript des écrans, base et corpus d'Arpet | **non repris** : autre socle, autre métier |

## 11. Tranches suivantes (chacune aura son cadrage)

2. **Le contenu du parc**, dans l'ordre des marques installées (Edilkamin, Jolly Mec, Cadel, MCZ, Atlantic…), et la
   marque et le modèle des 716 appareils qui n'en ont pas. Moyens existants à choisir : recherche web d'une fiche de
   modèle (`equipment-model-enrich`), aspirateur de sites fournisseurs (codé, non déployé), dépôts à la main.
3. **La base articles** : fiches techniques des articles vendus (27 aujourd'hui) comme nouvelle source de la base
   interrogeable, avec un point d'entrée depuis le devis.
4. **Après le POC** : la sécurité (règle sur les données d'un client, ouverture à d'autres entreprises), la
   documentation comme second outil de l'assistant, les questions de suivi, les documents d'entreprise et les
   fichiers déposés sur un client.

## 12. Décisions qui restent à Eric

1. Le **montant** de la préparation des documents utiles, une fois mesuré.
2. Mes choix, pris sans lui : identité du client hors du contexte et lignes des devis Pennylane non lues (§ 6.4) ;
   sur la fiche client, une question sans passage est quand même posée au modèle avec la fiche (§ 6.3) ; les
   documents d'un appareil rattaché ou questionné plus tard se préparent sans nouveau oui (§ 6.8) ; « Demander sur ce
   modèle » dans la Bibliothèque (§ 6.7).
3. **Qui pose des questions pendant le POC** : proposé, tous les rôles de Mayer (droits du § 6.2).
4. Le **modèle**, au vu du banc (Haiku ou Sonnet), et l'estimation en crédits.
5. Le **sort d'Arpet.ai** tel qu'il tourne aujourd'hui (application, base, flux n8n, LlamaParse) : rien dans ce
   cadrage n'en dépend.
6. À la sortie du POC : la règle « rien d'un client ne sort », et le lancement du contenu (tranche 2).

## 13. Laissé au constructeur

Noms exacts du module, de l'edge, de la table, des RPC et du composant ; forme du module partagé de recherche entre
les deux edges ; texte de la consigne ; taille maximale du contexte du client et choix des colonnes exactes dans les
vues ; place précise de la barre dans le Résumé et dans la Bibliothèque ; découpage des migrations ; jeu de questions
du banc de réponses au-delà des 22 existantes.

## 14. Règles du projet qui s'appliquent

Charte multi-tenant de `CLAUDE.md` ; modules purs testés et copiés pour Deno (`sync:tournee-engine`) ; module déclaré
dans `src/lib/modules.js` (puis `baikal-admin` redéployée) ; ressource et droits dans le registre si un droit nouveau
est créé ; migrations répétées sur le harnais puis essai annulé en production ; une edge qui écrit lit `{ error }` de
chaque écriture ; mise en service geste par geste sur le oui d'Eric (migration, edges, module, préparation des
documents, banc payant, push) ; recette dans son navigateur. Ne pas toucher à `src/lib/assistant/`,
`supabase/functions/assistant-base/`, `scripts/assistant/` (mise en service de l'assistant en cours).
