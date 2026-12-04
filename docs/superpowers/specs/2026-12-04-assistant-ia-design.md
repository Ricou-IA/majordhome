# Assistant IA — bêta « explorer la base »

> Cadrage du 2026-12-04 avec Eric. Deuxième pièce de la version IA, après le socle IA
> (`2026-11-28-socle-ia-notice-sav-design.md`) et l'outil Documents (`2026-11-29-outil-documents-rag-design.md`).
> Aucun code écrit. Le modèle de données a été mesuré en production, en lecture seule, le 2026-12-04 (§ 2).

## 1. Intention

Eric veut « un assistant IA qui a à sa disposition un RAG » : on lui pose une question, il trouve la réponse là où elle
est. Le découpage prévu était Documents, puis l'assistant, puis la base. Le 2026-12-04 il change l'ordre :

- « Déjà je trouverais très bien un assistant qui puisse répondre sur le SQL de la base. »
- Ses deux questions d'exemple : « Quels sont les clients qui n'ont pas reçu leur devis » (la base doit sortir les RDV
  planifiés sans devis) ; « Quels sont les clients qui ont un poêle de la marque Invicta ».
- « On peut explorer la base, les réponses permettent d'avoir des liens vers les clients, les modèles par exemple. »
- « L'idée c'est de faire une bêta, et ça permet justement de voir ce qui dysfonctionne, plutôt que de construire une
  vue sur quelque chose de mauvais. »

Ce document cadre donc **une bêta de l'assistant qui explore la base réelle** : une question en français, une liste en
réponse, chaque ligne mène à sa fiche. La bêta a deux raisons d'être : rendre le service, et **faire apparaître la dette
du modèle de données** pour la corriger à la source (et non la cacher derrière des vues préparées).

La recherche dans les documents (déjà en production, `documents-rechercher`) devient le **second outil** du même
assistant, dans une tranche suivante (§ 9).

## 2. Ce qu'on sait du modèle de données (mesuré le 2026-12-04)

Mesures faites sur la production, en lecture seule, toutes entreprises confondues.

| Mesure | Valeur |
|---|---|
| Tables du schéma `majordhome` | 158 tables, 2 411 colonnes |
| Tables vides ou jamais assez remplies pour être mesurées | 85 |
| Vues `public` lisibles par l'application | 171 vues, 3 051 colonnes (dont 162 `majordhome_*`) |
| Vues qui ne servent qu'à écrire ou doublent une autre (`_write`, `_all`) | 18 |
| Colonnes toujours vides (tables de 50 lignes et plus) | 133 |
| Colonnes qui n'ont qu'une seule valeur | 108 |
| Colonnes « identifiant » (`…_id`) | 444, dont 136 sans lien déclaré vers leur table |
| Tables et vues qui portent une description | 98 ; colonnes décrites : 176 sur plus de 5 000 |
| Taille du schéma des vues, en texte | ≈ 64 000 caractères (de l'ordre de 20 000 jetons) |

Ce que ces chiffres veulent dire pour l'assistant :

- **La base ne se décrit pas elle-même.** Presque aucune colonne n'a de description : un modèle n'a que les noms.
- **Des colonnes existent et ne servent à rien.** Exemples vérifiés au compte exact : sur 1 150 interventions,
  `technician_name` et `duration_minutes` ne sont remplis sur aucune ligne, `work_performed` sur une seule ; sur
  1 025 appareils, `install_date` et `next_maintenance_due` sur aucun ; sur 1 016 RDV, `completed_at` sur aucun.
  Une question qui s'appuie dessus rend une liste vide, sans erreur.
- **Des colonnes existent et disent faux** (connu, `CLAUDE.md`) : `leads.status_id` n'est pas la colonne du pipeline
  dès qu'un devis est rattaché (source : `majordhome_kanban_cards`) ; `equipments.contract_status` est faux dans les deux
  sens (source : `contract_equipments`).
- **Deux identifiants d'entreprise.** 52 tables portent l'organisation « core », 2 portent l'organisation
  « majordhome » (`appointments`, `chantier_gaillac_taches`), 28 n'en portent aucune (`equipments` : l'entreprise se lit
  par le projet du client). Le mauvais identifiant rend une liste vide, sans erreur.
- **Des liens que rien ne déclare.** `leads.assigned_user_id` et `appointments.assigned_commercial_id` n'ont pas de
  clé étrangère ; le second porte deux référentiels (`commercials.id` ou `team_members.id`).
- **Du texte libre.** 78 écritures de marque pour 70 marques sur les appareils (« INVICTA », « INVICTA Insert ») ;
  31 appareils sur 1 025 sont rattachés à un modèle fabricant, 730 ont un type.
- **Les deux questions d'Eric ont une réponse dans la base** : 73 projets en colonne « RDV planifié », tous sans devis
  (38 au RDV passé, 16 au RDV à venir, 19 sans date) ; une cinquantaine d'appareils Invicta. La première montre le vrai
  sujet : « pas reçu leur devis » vaut 38 ou 73 selon la lecture. **La difficulté est le sens des mots, pas le SQL.**

## 3. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. Une page « Assistant » où l'administrateur pose une question sur les données de son entreprise et reçoit une liste.
2. Chaque ligne mène à sa fiche quand elle désigne un client, un projet (lead) ou un autre objet qui a une page.
3. L'assistant **dit comment il a compris** la question, et montre la requête sur demande.
4. Un geste **« Ce n'est pas juste »** sur chaque réponse, qui note la question, la requête et un commentaire :
   c'est le registre de ce qui dysfonctionne.
5. Chaque dysfonctionnement noté est traité **à la source** quand c'est une dette de la base (chantier à part, décidé
   par Eric), ou par une note ajoutée à ce que l'assistant sait de la base.
6. Une **carte de la base** produite automatiquement (structure, taux de remplissage) : elle sert de contexte au modèle
   et d'inventaire de la dette.
7. Tout passe par le socle IA existant : crédits, journal, palier, mise en service par Baikal.

**Non-objectifs** (pas dans cette bêta)

- Les autres rôles que l'administrateur, et les autres entreprises que Mayer (§ 8 : conditions de sortie de bêta).
- La recherche dans les documents comme outil de l'assistant (§ 9), l'outil Web.
- Des vues « métier » préparées pour l'assistant (approche 2 du § 4) : Eric préfère voir la base telle qu'elle est.
- Le nettoyage de la dette lui-même (suppression de colonnes, harmonisation des marques) : chaque chantier se décide
  à part, à partir du registre.
- Une réponse rédigée à partir des lignes, des graphiques, un export, des questions enregistrées en favoris.
- Toute écriture dans la base à partir d'une question.
- Le changement de nom en Arpet.

**Anti-objectifs** (ce qui ferait échouer la bêta même si elle « marche »)

- Une donnée d'une entreprise lue par une autre.
- Une écriture ou une suppression déclenchée par une question.
- Une ligne de client envoyée au modèle.
- Une réponse fausse que rien ne permet de repérer : sans la phrase « voici ce que j'ai compris » et la requête
  visible, la bêta n'apprend rien.
- Une liste vide présentée comme « aucun » alors que la colonne interrogée n'est jamais remplie.
- Une requête qui ralentit l'application pour les autres.

## 4. Approches considérées

1. **SQL libre sur la base réelle — retenue par Eric, sous forme de bêta.** Le modèle voit la structure des vues et
   écrit la requête. Aucune préparation, toutes les questions possibles, et les erreurs montrent la dette. Risques
   dits à Eric le 2026-12-04 : réponses fausses à cause des pièges de sens (§ 2) ; étanchéité entre entreprises (celui
   qui tape la question tient la plume) ; limites tenues par l'écran et pas par la base (marges, prix d'achat, leads
   des autres commerciaux) ; requête lourde. **Ces risques sont contenus par le périmètre de la bêta** (§ 5.1, § 5.4)
   et conditionnent toute ouverture plus large (§ 8).
2. **Vues « métier » préparées et requête décrite.** Une dizaine de vues larges aux définitions des écrans ; le modèle
   choisit vue, filtres, colonnes, tri, et notre code fabrique la requête (comme `mail_segment_compile` pour les
   segments). Sûr par construction, mais ne répond qu'à ce que les vues couvrent, et **cache la dette au lieu de la
   montrer**. C'était ma recommandation ; Eric l'écarte pour démarrer (« plutôt que de construire une vue sur quelque
   chose de mauvais »). Elle reste une issue possible pour l'ouverture aux autres rôles (§ 8).
3. **Les mêmes vues avec du SQL libre en cage** (rôle en lecture seule limité à ces vues, contrôle de chaque requête).
   Même objection, plus le coût de la cage. Elle reste l'autre issue possible du § 8.

## 5. Conception

### 5.1 Qui, où, sous quel interrupteur

- **Qui** : l'administrateur de l'entreprise (`org_admin`) seulement. *Mon choix* : j'avais proposé « administrateur et
  responsable » ; avec du SQL libre je resserre, parce que l'administrateur voit déjà tout à l'écran (marges
  comprises), ce qui vide le risque « limites tenues par l'écran ». Tenu à trois endroits : l'écran, l'edge, la base.
- **Où** : une page `/assistant`, entrée « Assistant » du menu latéral (groupe `outils`) et du « Plus » de la barre du
  bas sur téléphone. Pensée pour le poste du bureau ; lisible sur téléphone (tableau qui défile), sans travail
  particulier.
- **Interrupteur** : un nouveau module du `CATALOGUE` de `src/lib/modules.js`, `exploration_base` (« Assistant,
  exploration de la base (bêta) », `parDefaut: false`, `sansReglage`), ouvert par Baikal comme les autres
  (`baikal-admin` → `org_set_modules`). Ouvert pour Mayer seulement pendant la bêta. *Mon choix* : un module à part,
  et non `ia_service` seul, pour que l'ouverture de `ia_service` à une autre entreprise n'ouvre jamais la bêta par
  ricochet. Une route et une entrée de menu ne portent qu'un module (`moduleDeRoute`) : la route `assistant` et
  l'entrée du menu portent `exploration_base` ; l'edge et la RPC exigent en plus `ia_service` (crédits, journal), et
  la page le dit si `ia_service` est fermé.
- Le module `assistant` existant (« Assistant pièces », recherche web Hermes) n'est pas touché. Les libellés devront
  être démêlés le jour où il sera retiré (prévu par le socle IA).

### 5.2 Ce que l'administrateur voit

```
Assistant                                                    Bêta · carte de la base du 04/12
┌────────────────────────────────────────────────────────────────────────────────────┐
│ Quels sont les clients qui n'ont pas reçu leur devis ?                    [Demander] │
└────────────────────────────────────────────────────────────────────────────────────┘
  ≈ 2 crédits · Ne nommez pas un client : pour une fiche précise, utilisez la recherche (Ctrl K).

J'ai compris : projets dont le RDV commercial est passé et qui n'ont aucun devis rattaché.
38 lignes                                              [Voir la requête]  [Ce n'est pas juste]

  Client            RDV          Commercial    Projet
  NOM Prénom  →     12/11/2026   Philippe      Poêle à granulés
  NOM Prénom  →     14/11/2026   Michel        Climatisation
  …
```

- La phrase « J'ai compris » est écrite par le modèle, en français, sans jargon de base de données.
- « Voir la requête » déplie le SQL exécuté (lecture seule, copiable).
- Une question suivante affine la précédente (« et parmi eux, ceux de Gaillac ? ») : les échanges de la page sont
  envoyés au modèle sous la forme question + compréhension + requête + nombre de lignes, jamais les lignes.
- Au plus 200 lignes affichées ; au-delà, « 200 premières lignes sur N » (N compté jusqu'à 500, « plus de 500 »
  ensuite). Chargement en blocs gris (`ui/squelette.jsx`).
- **Quand il ne sait pas** : le modèle peut répondre « je ne peux pas répondre avec la base » et dire pourquoi (la
  donnée n'existe pas, ou la colonne qui la porterait n'est jamais remplie). C'est une réponse normale, pas une
  erreur, et elle se signale aussi.
- **Historique** : les 20 dernières questions de l'entreprise, avec « Rejouer » qui réexécute la requête gardée, sans
  appel au modèle ni crédit (une liste à traiter se repose chaque semaine).
- Crédits épuisés : message existant du socle (`messageEpuise`) ; « Rejouer » reste possible.

### 5.3 Parcours d'une question

1. L'écran appelle l'edge **`assistant-base`** (`verify_jwt = true`), action `demander`.
2. Gardes, dans l'ordre : `requireOrgMembership` avec rôle `org_admin` ; adhésion **active** relue par l'edge
   (`requireOrgMembership` ne filtre pas `status = 'active'`, et les actions `historique` et `signaler` ne passent pas
   par la RPC du § 5.4) ; modules `ia_service` et `exploration_base` relus en base ; question non vide et bornée
   (500 caractères, comme `documents-rechercher`) ; clé du fournisseur présente ; **puis** réservation de crédits
   (`ia_credit_reserver`, usage `question_base`).
3. Appel au modèle par `appelerClaude` (`_shared/ia.ts`) avec un outil forcé et strict, `repondre` :
   `{ comprehension: string, sql: string, impossible: boolean, raison: string }` (pas de type union : absent = chaîne
   vide, leçon de `supplier-offer-import`). Le modèle reçoit : la carte de la base et les notes (§ 5.5), en bloc mis
   en cache chez le fournisseur ; l'identifiant de l'entreprise (les deux, core et majordhome) ; la date du jour ;
   les échanges précédents de la page ; la question. `appelerClaude` n'envoie aujourd'hui qu'un message et une
   consigne en une chaîne : les échanges précédents et le tour de correction sont rangés dans les blocs de ce
   message (le bloc mis en cache aussi, comme `reponseNotice.js`), ou le helper est étendu — au constructeur.
4. L'edge exécute la requête par la RPC du § 5.4, **au jeton de l'utilisateur**.
5. Si la base refuse la requête (erreur SQL), l'erreur est renvoyée **une fois** au modèle pour correction : son
   code et son message **sans les valeurs entre guillemets** (une erreur de conversion peut citer la valeur d'une
   ligne). Un second refus est affiché à l'administrateur, message entier et requête (« rien n'est avalé »).
6. Règlement des crédits au coût réel (`ia_credit_regler`), journal `ia_usages` (jamais la question ni la requête).
7. La question, la compréhension, la requête, le nombre de lignes et la durée sont gardés dans
   `majordhome.assistant_questions` (avec leur auteur), par une RPC `service_role`. Les lignes du résultat ne sont
   gardées nulle part.
8. L'edge rend à l'écran : compréhension, requête, colonnes, lignes, total.

**Le modèle ne voit jamais une ligne de résultat** : seulement le nombre de lignes, les noms de colonnes et, en cas
de refus, le message d'erreur de la base.

Actions de l'edge (fermées) : `demander`, `rejouer` (requête d'une question gardée de la même entreprise, relue en
base, jamais reçue de l'écran), `historique`, `signaler` (§ 5.7), `signalements`. Réponses `{ data, error: code }`,
codes ↔ messages dans un module pur partagé (`src/lib/assistant/codes.js`), comme `CODES_RECHERCHE`.

### 5.4 Exécution de la requête

Une RPC neuve, **`public.assistant_base_lire(p_org_id uuid, p_sql text)`**. L'ancienne `public.exec_sql` n'est pas
réutilisée (chemin de recherche hérité d'autres applications, filtre par mots-clés) et reste fermée.

Exigences, chacune prouvée par une assertion du harnais `scripts/migration-rehearsal/` :

- **SECURITY INVOKER** : la requête s'exécute avec les droits de l'utilisateur, la RLS de chaque table s'applique.
  `REVOKE … FROM PUBLIC, anon` ; `GRANT EXECUTE … TO authenticated` (la garde est dans la fonction).
- **Garde positive en première instruction**, avant toute lecture du texte reçu : `auth.uid()` non nul ; appelant
  `org_admin` actif de `p_org_id` ; modules `ia_service` et `exploration_base` ouverts pour cette organisation, lus en
  base. Sinon refus (`IS NOT TRUE THEN refuser`). Un administrateur d'une autre entreprise qui appelle la fonction en
  direct est donc refusé avant que son texte soit exécuté.
- **Un appelant membre actif de plusieurs organisations est refusé** pendant la bêta : la RLS lui rendrait les lignes
  de toutes ses organisations, et seul le texte de la requête les départagerait. Mesuré le 2026-12-04 : Mayer a un
  seul administrateur actif, membre de Mayer seulement.
- **Lecture seule réelle** : la transaction est passée en lecture seule avant l'exécution (pas seulement un filtre
  de mots). Assertions : un `INSERT`, un `DELETE`, et un `SELECT` qui appelle une fonction qui écrit sont refusés.
- **Une seule instruction**, de type `SELECT` ou `WITH`.
- **Délai** de 5 s (sous les 8 s de PostgREST) et **plafond** de 501 lignes rendues (la 501ᵉ dit « plus de 500 »).
- **Chemin de recherche** limité à `public`.
- Résultat en `jsonb` (colonnes dans l'ordre, lignes).

**Ce que la requête libre atteint, accepté pour la bêta et pour elle seule.** Limiter le chemin de recherche à
`public` n'empêche pas un nom qualifié. La requête lit tout ce que le rôle `authenticated` peut lire dans la base,
pas seulement les vues de la carte. Mesuré le 2026-12-04 : 170 vues ou tables de `public`, 150 tables de `majordhome`
(toutes sous RLS : l'administrateur n'y lit que ce qu'il voit déjà), 6 de `core`, et une vingtaine d'objets
techniques que l'application n'atteint jamais aujourd'hui (`net`, `storage`, `realtime`, `catalog`, `sources`,
`config`, `extensions`), dont la file des appels sortants de la base (`net`). Deux conséquences :

- une requête libre peut, en théorie, chercher à modifier l'identité que lisent les règles d'accès (`set_config`
  sur les réglages de la requête) et lire ainsi hors de son entreprise. Je ne l'ai pas éprouvé ;
- elle peut lire des objets techniques hors de toute règle par entreprise.

Dans la bêta, **un seul compte** atteint la fonction (l'administrateur de Mayer) : le risque est celui de ce compte.
En défense de plus, jamais comme garantie, la fonction refuse une requête qui cite un autre schéma que `public`, ou
`set_config`, `current_setting`, `pg_read`, `dblink`, ou `;`. Le harnais prouve le mécanisme (lecture seule, gardes,
délai) mais pas l'étanchéité : il ne reproduit qu'une partie des règles d'accès. **L'étanchéité se mesure en
production**, par un essai annulé où l'on se met à la place d'un administrateur d'une autre entreprise (même méthode
que le 2026-11-21), sur le oui d'Eric, avant l'ouverture du module. **Aucune ouverture à une autre entreprise, ni à
un second compte hors de Mayer, sans la cage du § 8.**

**Ce que la répétition et une relecture indépendante ont montré (2026-12-04, migration `20261204_2`, non appliquée).**
Sur le harnais, `set_config`, `current_setting` et une seconde instruction sont refusés avant exécution (`requete_refusee`),
sous toutes les écritures essayées (guillemets, majuscules, échappement Unicode). Ce qui a changé par rapport au texte
ci-dessus :

- **le filtre de noms n'est pas qu'une défense de plus : c'est la barrière contre le changement d'identité.** Sous
  PostgREST la session appartient à un rôle qui peut prendre `service_role` ; `set_config('role', …)` rendrait les
  règles d'accès inopérantes (prouvé hors de la fonction). Le filtre refuse donc aussi toutes les fonctions du système
  qui exécutent un texte reçu, sans lesquelles un nom interdit ne se fabrique pas par concaténation. Reste à relire,
  avant toute ouverture plus large, les fonctions de `public` qui exécutent du SQL construit (six mesurées en
  production, toutes `SECURITY DEFINER`, où PostgreSQL interdit de changer de rôle) ;
- la garde vit dans une fonction à part (`majordhome.assistant_base_garde`, `SECURITY DEFINER`) : les règles d'accès
  de `core` ne montrent à un utilisateur que les adhésions de l'organisation de son profil, la fonction de lecture ne
  verrait donc jamais deux organisations. Elle refuse aussi un profil rangé dans une autre organisation, un profil
  absent et un `super_admin` (`compte_non_admis`) ;
- la requête est exécutée **seule**, par un curseur arrêté à la 501ᵉ ligne : enveloppée dans une sous-requête, elle
  se quittait par des parenthèses déséquilibrées (plafond et forme du résultat contournés, sans écriture) ;
- le résultat est en `json`, pas `jsonb` (qui range les colonnes par ordre alphabétique) ;
- tout schéma autre que `public` est refusé, la liste étant lue dans la base à chaque appel ; sont refusés aussi les
  calculs que le délai ne coupe pas (`xpath`, `normalize`, `repeat`) et les conversions qui lisent des noms d'objets ;
- le délai de 5 s ne se prouve pas sur le harnais (c'est PostgREST qui l'arme) et **l'étanchéité entre entreprises
  reste à mesurer en production** (§ 7, geste 6).

### 5.5 Ce que le modèle sait de la base

Deux pièces, toutes deux versionnées dans le dépôt, sans aucune ligne de client.

**La carte de la base** — produite par un script, `scripts/assistant/carte-base.mjs`, en lecture seule sur la
production (même voie que les autres scripts : API de management), rangée dans un fichier que l'edge embarque :

- pour chaque vue `public` lisible par un utilisateur (les vues d'écriture `_write` et les doublons écartés) : ses
  colonnes, leur type, la description quand elle existe, et le **taux de remplissage** de chaque colonne ;
- une colonne jamais remplie est marquée telle : le modèle doit dire « cette information n'est pas saisie » plutôt
  que rendre une liste vide ;
- les liens déclarés entre tables (clés étrangères), traduits au niveau des vues ;
- les **valeurs possibles** des colonnes de classement (statuts, types, colonnes du pipeline) : seulement pour une
  colonne à peu de valeurs distinctes, et jamais pour un nom, une adresse, un téléphone, un e-mail ou un texte
  libre. Le fichier produit est relu par une personne avant d'être commité ;
- la date de la carte, affichée sur la page.

**Périmètre de la carte pendant la bêta** : la structure est celle de la base (la même pour tous) ; les taux de
remplissage et les valeurs possibles sont mesurés **sur les données de Mayer** quand la vue porte un identifiant
d'entreprise (l'un ou l'autre des deux), et sur toute la base sinon, en le disant sur la colonne. Une colonne vide
chez Mayer et remplie ailleurs doit être marquée vide : c'est Mayer qui pose les questions. Une carte par entreprise
est un sujet de sortie de bêta (§ 8).

La carte se régénère après toute migration qui touche une vue. Une carte périmée produit des requêtes fausses : la
page affiche sa date, et le constructeur prévoit le moyen de savoir qu'elle est périmée (laissé à lui, § 10).

La même carte est **l'inventaire de la dette** : la liste des colonnes jamais remplies et des colonnes à valeur
unique sort du même script, en clair, pour Eric (un fichier dans `docs/`, régénéré avec la carte).

**Les notes de la base** — un fichier court, écrit à la main (`src/lib/assistant/notesBase.js`, module pur copié pour
Deno) : ce que la structure ne dit pas. Première version tirée de ce qu'on sait déjà (inutile de le faire redécouvrir
à Eric) :

- la colonne du pipeline d'un projet se lit dans `majordhome_kanban_cards`, pas dans `leads.status_id` ;
- les deux identifiants d'entreprise, et quelles vues portent lequel ;
- un appareil n'a pas d'entreprise : il se rattache au client par `project_id` ;
- « sous contrat » se lit dans `contract_equipments`, jamais dans `equipments.contract_status` ;
- qui est passé sur une intervention se lit sur ses RDV (`appointments.intervention_id`,
  `appointment_technicians`), jamais dans `interventions.technician_name` ;
- le commercial d'un RDV : `assigned_commercial_id` porte deux référentiels ;
- le montant d'un contrat est TTC ; une marque se compare sans tenir compte de la casse ni des espaces ;
- toute requête filtre l'entreprise explicitement et **rend l'identifiant de l'objet de chaque ligne** (§ 5.6).

Chaque signalement traité enrichit ces notes, ou les allège quand la dette est corrigée à la source.

### 5.6 Liens vers les fiches

Règle pure `src/lib/assistant/liens.js` (testée) : une colonne du résultat dont le nom est reconnu devient un lien
sur la ligne, et la colonne d'identifiant n'est pas affichée.

| Colonne | Mène à |
|---|---|
| `client_id` | `/clients/<id>` |
| `lead_id` | `/pipeline?tab=kanban&lead=<id>` |
| `quote_id` | `/devis?devis=<id>` |
| autres | aucun lien dans la bêta |

Le modèle de l'appareil n'a pas de page à lui aujourd'hui (la Bibliothèque range par marque et modèle) : pour un
modèle, le lien de la bêta mène à la Bibliothèque filtrée si c'est simple, sinon pas de lien (§ 11, question 3).
Un identifiant inconnu de la règle reste une colonne ordinaire. Le lien n'est qu'une navigation : c'est la page
d'arrivée qui applique ses propres droits.

### 5.7 « Ce n'est pas juste »

- Le geste ouvre un champ de commentaire facultatif (« Qu'attendiez-vous ? ») et enregistre : la question, la
  compréhension, la requête, le nombre de lignes, le commentaire, l'auteur, l'entreprise. Table
  `majordhome.assistant_signalements`, écrite par RPC `service_role` (appelée par l'edge), lecture `org_admin` de
  l'entreprise. RLS dès la création, `anon` sans droit.
- La page liste les signalements de l'entreprise avec leur état : `ouvert`, puis `traite` avec **ce qui a été fait**
  (« note ajoutée », « colonne retirée par la migration … », « question hors de ce que la base contient »).
- Passer un signalement à `traite` n'est pas un geste de l'application dans la bêta : c'est nous qui le faisons, par
  une migration ou un script, quand le correctif est livré. *Mon choix*, pour ne pas construire un écran
  d'administration avant de savoir combien il y aura de signalements.
- Un correctif à la source (retirer une colonne morte, harmoniser un texte libre, poser une clé étrangère) est un
  chantier à part, sur le oui d'Eric, avec sa migration répétée sur le harnais.

### 5.8 Crédits, modèle, coût

- Usage **`question_base`** ajouté au registre `USAGES` (`src/lib/ia/credits.js`) : libellé « Question à la base »,
  estimation et modèle fixés **par la mesure** sur le banc (§ 6). Point de départ : `claude-sonnet-5-5` (une requête
  juste sur 171 vues demande plus qu'une question à une notice) comparé à `claude-haiku-5-5` ; on garde le moins cher
  des deux qui tient le banc.
- Ordre de grandeur attendu, à vérifier : la carte pèse de l'ordre de 20 000 à 40 000 jetons, mise en cache chez le
  fournisseur ; une question coûterait de moins d'un crédit à une dizaine de crédits selon le modèle et l'état du
  cache. **Aucun prix n'est annoncé à l'écran avant d'avoir été mesuré.**
- C'est l'entreprise qui paie ses questions (crédits du mois, socle existant). « Rejouer » ne coûte rien.
- L'écran « Utilisation de l'IA » (`/settings/ia`) montre le nouvel usage sans autre travail (il lit le registre).

### 5.9 Données de client et modèle

- Les lignes ne partent jamais au modèle (§ 5.3).
- **La question part telle qu'elle est tapée.** `controlerDemande` ne peut rien ici : il compare la demande à UN
  client connu, et l'assistant n'en connaît aucun. Un administrateur qui tape « les devis de Dupont » envoie ce nom
  au modèle. La règle du socle (« rien d'un client ne part au modèle ») n'est donc tenue ici que par une consigne à
  l'écran. **À trancher par Eric** (§ 11, question 1).
- La question est gardée dans `assistant_questions` avec son auteur (comme `notice_questions`) ; le journal
  `ia_usages` ne porte ni question ni requête.

## 6. Mesure avant ouverture : le banc

`scripts/assistant/banc-base.mjs`, sur le modèle des bancs existants (`scripts/ia/banc-notice.mjs`,
`scripts/documents/banc-recherche.mjs`) :

- 15 à 20 questions réelles, à commencer par les deux d'Eric, chacune avec sa réponse attendue **établie à la main**
  (nombre de lignes et quelques identifiants témoins), datée (la base bouge) ;
- mesures : requête exécutable, réponse juste, « je ne peux pas » dit à bon escient, durée, coût ;
- joué avec chaque modèle candidat ; `--dry-run` n'appelle rien ;
- **les attendus sont validés par Eric** avant de servir de juge. Les questions viennent de lui : j'en propose une
  liste, il corrige.

Le banc n'a pas de seuil d'ouverture : c'est une bêta, elle ouvre pour Eric dès que la sécurité du § 5.4 est prouvée.
Le banc sert à choisir le modèle, à écrire les premières notes, et à mesurer le progrès d'une semaine sur l'autre.

## 7. Mise en service

Chaque geste sur le oui d'Eric, dans cet ordre :

1. Migration (tables `assistant_questions` et `assistant_signalements`, RPC, droits) répétée sur le harnais avec ses
   assertions, puis appliquée.
2. `sync:tournee-engine` (modules purs copiés pour Deno), déploiement de `assistant-base` et de `baikal-admin`
   (`modules.js` change : sans lui Baikal refuse la nouvelle clé).
3. Carte de la base générée, relue, commitée.
4. Banc joué, modèle choisi, estimation de crédits posée.
5. Site poussé (rien de visible : module fermé partout).
6. Essai annulé en production : à la place d'un administrateur d'une autre entreprise, la fonction du § 5.4 refuse ;
   à la place de l'administrateur de Mayer, elle ne rend aucune ligne d'une autre entreprise sur une requête témoin.
7. Module `exploration_base` ouvert pour Mayer dans Baikal ; recette dans le navigateur d'Eric (skill
   `recette-navigateur`).

## 8. Sortie de bêta : conditions

La bêta reste « Mayer, administrateur » tant que ces conditions ne sont pas remplies. Aucune n'est construite ici.

- **Une autre entreprise** : la requête libre au nom de l'utilisateur ne suffit plus. Il faut soit la cage (rôle de
  base en lecture seule limité à un ensemble de vues, contrôle de chaque requête par un vrai analyseur SQL), soit la
  requête décrite de l'approche 2. Choix à faire avec ce que la bêta aura appris.
- **Un autre rôle** : les limites tenues par l'écran (marges, prix d'achat, chiffre d'affaires du planning, leads
  des autres commerciaux) doivent d'abord être tenues par la base, ou les vues ouvertes à ce rôle choisies une à une.
- **La règle sur les données de client** tranchée pour de bon (§ 11, question 1).

## 9. Suite prévue (hors de ce cadrage)

- **Second outil : les documents.** L'edge de l'assistant propose alors au modèle deux outils (interroger la base,
  chercher dans les documents) et le laisse choisir. La recherche existe ; il reste à cadrer la réponse rédigée à
  partir de passages (là, le modèle lit du texte de fabricant, pas des lignes de client) et le traitement du stock de
  290 documents. Rien n'est construit ici pour s'y préparer, sauf le nom de la page (« Assistant »).
- Les questions sur une pièce relèvent de la nomenclature, qui est dans la base : la bêta les couvre déjà en partie.
- L'outil Web (Hermes ou la recherche web de l'API) reste à trancher par la mesure.

## 10. Laissé au constructeur

- Noms exacts des tables, colonnes, RPC et modules, découpage des migrations.
- Forme du fichier de la carte, façon de calculer les taux de remplissage (statistiques de la base ou comptes
  exacts), seuil « peu de valeurs distinctes », moyen de repérer une carte périmée.
- Consigne exacte du modèle, nombre d'échanges précédents envoyés, taille maximale de la requête.
- Mise en page de la page (dans la boîte commune `src/components/ui/` : `PageHeader`, `Card`, `EmptyState`, blocs
  gris), libellés courts, pas de fenêtre intermédiaire.
- La liste de refus de mots de la RPC (§ 5.4), qui n'est qu'une défense de plus.
- Le droit du registre : la page est réservée à `org_admin`, qui passe partout ; aucune ressource de
  `permissionsRegistry.js` n'est nécessaire tant qu'aucun autre rôle n'y entre.

## 11. Questions pour Eric

> **Cadrage approuvé par Eric le 2026-12-04**, sans réponse particulière à ces questions : les propositions du
> document valent donc pour la bêta. Question 1 : lecture (a). Question 2 : administrateur seul. Question 3 : non
> tranchée, donc pas de lien sur un modèle d'appareil dans la bêta (§ 5.6). Question 4 : je propose la liste du banc.
> Les questions 1 et 3 lui seront reposées à la recette.

1. **Une question qui nomme un client part au modèle.** Trois lectures possibles : (a) on l'accepte pour
   l'assistant (c'est l'administrateur qui tape le nom, les lignes ne partent jamais) et la règle du socle devient
   « aucune fiche ni ligne de client ne part au modèle » ; (b) on garde la règle stricte, tenue par la seule consigne
   à l'écran, en sachant qu'elle ne peut pas être contrôlée ; (c) on fait vérifier chaque question contre les noms
   des clients de l'entreprise avant l'envoi (3 500 fiches chez Mayer, 16 500 chez Cimaj : faisable en base, au
   prix d'une requête par question, et les noms courants comme « Petit » ou « Blanc » obligeraient à reformuler). Je propose (a) pour la bêta.
2. **Administrateur seul** pendant la bêta (et non administrateur et responsable) : d'accord ?
3. **Lien d'un modèle d'appareil** : vers la Bibliothèque, ou vers les clients qui ont ce modèle ?
4. Les 15 à 20 questions du banc : je propose une liste à partir de vos deux exemples, vous corrigez ?

## 12. Règles du projet qui s'appliquent

Charte multi-tenant de `CLAUDE.md` : RLS dès la création, `REVOKE … FROM PUBLIC, anon`, garde positive, toute RPC
qui prend un `org_id` vérifie l'appelant contre lui, écritures par RPC `service_role`, `GRANT SELECT … TO
service_role` sur une table lue par une vue publique, vues en `security_invoker`. Migrations répétées sur le harnais
avec assertions. Modules purs testés (`audit:quality`) et copiés pour Deno. Edge sous `requireOrgMembership`. Mise en
service sur le oui d'Eric à chaque geste. Vérification par `npx vite build`, `npm run lint`, `npm run audit:quality`,
jamais par un serveur de dev.
