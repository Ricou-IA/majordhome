# Étiquetage des documents et référence commune des appareils — conception

Date : 2026-12-05. Statut : à valider par Eric.
Origine : conversation du 2026-12-04/05 (collecte de la documentation technique, Drive Edilkamin du distributeur
Bottarel, inventaire de Grok dans `docs/references-documentaires/`). Décisions d'Eric citées entre guillemets.

## 1. Pourquoi

Le scénario qui fonde tout : « un client appelle, donne la marque et le nom de son poêle, il faut qu'on puisse
uploader tous les docs nécessaires pour permettre ensuite au technicien d'avoir la base ». L'assistant doit aussi
répondre juste (« Blade, alarme A03 », « donne-moi tous les codes erreur »).

Aujourd'hui un document du RAG ne sait de lui-même que son type (texte libre dans `rag_documents`, cinq valeurs
tenues seulement sur `equipment_documents`), sa marque (texte libre) et, par
ses lignes `equipment_documents`, le modèle d'UNE entreprise auquel il a été déposé. Ça ne suffit pas :

- **un document sert souvent plusieurs cibles** : le guide « Alarmes Linx / Micronova » sert tous les poêles
  équipés de ces cartes, quelle que soit leur marque (Micronova équipe plusieurs fabricants) ;
- **le modèle seul ne suffit pas** : « NOTICE BILD MIND » et « NOTICE BILD PHX » (Phoenix) sont deux électroniques
  pour un même poêle, et un code d'alarme ne se lit qu'avec la bonne carte ; la vue éclatée du Tiny change selon le
  numéro de série (inférieur ou supérieur à 3917474) ;
- **les noms sont approximatifs** : « VYDA » recouvre six vues éclatées (1, 2, 14, AT, ATC, H UP), « BLADE »,
  « BLADE2 », « Blade H » sont trois choses.

« Le classement par dossier est utile pour un humain mais pour un robot il faut une méthode. » La méthode retenue
(approche A, Eric 2026-12-05) : chaque document reçoit une **fiche d'identité faite d'étiquettes prises dans des
référentiels fermés, communs à l'application** ; chaque passage reçoit les **concepts du métier** dont il parle.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
1. Une **référence commune** (niveau application, jamais par entreprise) des marques, modèles, électroniques et
   composants, avec les liens modèle ↔ électronique et modèle ↔ composant. Le schéma porte le métier de chaque
   modèle ; la tranche 1 charge Invicta (surtout poêles à bois, foyers, inserts) et Edilkamin (surtout granulés).
   Les concepts (§ 5.3) commencent par le poêle à granulés.
2. Une **fiche d'identité** par document du RAG : type + cibles (marque, modèle, électronique, composant), posée
   par la machine à partir d'indices et d'une lecture, validée par une personne quand la machine doute.
3. Des **concepts par passage** (taxonomie par métier, déjà décidée le 2026-12-04, mémoire
   `project_rag_taxonomie_metier_niveau_app`) pour que « tous les codes erreur » ramène tous les passages du sujet.
4. Une **recherche qui suit les étiquettes** : appareil → modèle de référence → ses électroniques, composants,
   marque → documents étiquetés → passages du concept demandé.
5. **Deux portes d'entrée** (Eric 2026-12-05) :
   - **la base commune est déposée par l'éditeur** (Eric, pour la plateforme) : « c'est l'éditeur (moi) qui dépose
     et ça suffira comme preuve, on va analyser les dépôts ». Le dépôt de l'éditeur fait foi ; la machine l'analyse
     pour l'étiqueter ;
   - **chaque entreprise est libre** de déposer ses documents ; ils sont ingérés avec **les règles d'ingestion que
     nous fixons**, que l'utilisateur ne peut pas modifier, « ça permet de récupérer la taxonomie » : mêmes
     étiquettes, mêmes concepts, dans la couche de l'entreprise.
6. Une méthode qui accepte toutes les sources (relevé de site, Drive d'un distributeur, web, dépôt manuel, demain
   l'accès direct d'une marque) : la source ne fournit que des **indices**.

**Non-objectifs (pour cette conception)**
- Le site public par métier et la place de marché (chantiers suivants, mémoire
  `project_sites_metier_reference_commune`).
- La lecture des vidéos, des micrologiciels, des catalogues et des tarifs.
- La nomenclature de pièces tirée de la liste Excel d'Edilkamin (à examiner une fois le fichier ouvert).
- Les autres métiers que le poêle (granulés et bois) : la méthode les prévoit, leurs référentiels viendront ensuite.
- Les couches dossier (client) et personnel : elles restent non ingérées (`COUCHES_TRAITEES`), en attente de la
  décision d'Eric sur les données de client. La couche **entreprise** entre, elle, dans cette conception (§ 5.9).

**Anti-objectifs (échec même si « ça marche »)**
- Des étiquettes en texte libre (« Blade », « BLADE2 » sans lien) : on aurait reproduit le désordre des fichiers.
- Une étiquette posée par la machine sur un nom qu'elle a inventé ou deviné : une mauvaise carte donne un mauvais
  code d'alarme au technicien, c'est pire que rien.
- Un référentiel par entreprise : la notice d'une Blade est la même pour tout le monde.
- Un document dont on ignore les cibles qui disparaît de la recherche : sans étiquette, il reste cherchable comme
  aujourd'hui.
- Un tarif, une photo de catalogue ou un formulaire propre à la relation d'une entreprise avec son distributeur
  dans la base commune.

## 3. Approches considérées

- **A. Étiquettes prises dans des référentiels fermés (retenue).** Plus de travail au départ (construire les
  listes), mais la machine raisonne : Blade → The Mind → alarmes de The Mind ; un document Micronova sert à toutes
  les marques. Généralise ce qui existe (portée et type des documents, `rag_documents.marque`).
- **B. Mots-clés libres posés par l'IA.** Immédiat, mais aucun lien entre variantes de noms ni entre un modèle et
  sa carte. Écartée.
- **C. Arborescence en métadonnée (comme les dossiers).** Un document n'a qu'une place ; l'électronique partagée
  entre marques n'y entre pas. Écartée.

## 4. Ce qui existe et sur quoi on s'appuie

- RAG : `majordhome.rag_documents` (un contenu = un document, couche, `document_type` en texte libre, `marque`,
  `origine` ∈ releve · web · depot), `rag_sources` (seulement des lignes `equipment_documents`, `org_id`
  obligatoire ; un document commun `depot` ou `web` disparaît avec sa dernière source), `rag_passages` (par génération), `rag_vecteurs`,
  `public.rag_rechercher` (filtre `p_equipment_model_id` qui passe par les lignes de l'entreprise),
  `public.rag_passages_des_documents`, `public.rag_documents_appareils`.
- Préparation : `document_textes` (texte vérifié, commun par contenu), `preparerUnLot`, edge `documents-ingestion`
  (classement du type par `claude-haiku-5-5`, `src/lib/documents/classement.js`, puis passages et vecteurs). Le
  classement ne joue que pour un dépôt à la main (`equipment_documents` « à classer »), avant la mise en file du
  RAG : un document relevé chez un fabricant n'y passe jamais.
- Appareils : `majordhome.equipment_models` est **par entreprise** (`org_id NOT NULL`, origine relevé fabricant,
  web, catalogue), `equipments.equipment_model_id`, `equipment_documents.scope` (appareil, modèle, marque),
  `equipment_brand_refs` (marques par entreprise).
- Taxonomie : `METIERS` (`src/lib/activite/metiers.js`), premier brouillon de vocabulaire `SYNONYMES_METIER`
  (`src/lib/documents/motsCles.js`).
- Modèle à suivre pour une référence publiée et copiée : Conseil Solaire (`leads.materiel_reference`, lue par
  HésiaSun sans y écrire).

## 5. Conception

### 5.1 La référence commune

Schéma `majordhome`, tables sans `org_id`, lues par tout membre actif d'une organisation Majord'home, écrites
seulement par des RPC `service_role` (et l'administration de la plateforme, § 5.6). Aucune entreprise ne les
modifie. Clés immuables `^[a-z0-9_]+$`.

| Table | Rôle | Champs essentiels |
|---|---|---|
| `ref_marques` | fabricant d'appareils | `cle` (`edilkamin`), `libelle`, `metiers text[]` |
| `ref_modeles` | modèle d'une marque, y compris arrêté | `cle`, `marque`, `libelle`, `metier`, `famille` (ex. « Blade » pour Blade, Blade H, Blade2 12 Up), `actif`, `annees` (facultatif) |
| `ref_electroniques` | carte ou plateforme de commande | `cle` (`micronova`, `linx_lx`, `hottoh`, `the_mind`, `phoenix`), `libelle`, `fabricant` (Micronova, Edilkamin…) — **pas de marque de poêle** |
| `ref_composants` | organe qui a sa propre documentation | `cle`, `nature` (radiocommande, motoréducteur, module Wi-Fi, allumeur…), `libelle`, `fabricant` |
| `ref_modele_electroniques` | quelles cartes équipent quel modèle | `modele`, `electronique`, `serie_min`, `serie_max`, `annee_min`, `annee_max` (tous facultatifs), `source` |
| `ref_modele_composants` | idem pour les composants | mêmes champs |
| `ref_alias` | noms rencontrés dans la nature | `nature` (marque, modèle, électronique, composant), `cible`, `texte`, `texte_cle` normalisé |

Règles :
- **Variantes et famille** : chaque variante qui a sa propre documentation est un modèle (Blade, Blade H 15,
  Blade2 12 Up) ; `famille` les regroupe pour l'affichage et pour une question qui ne précise pas.
- **Numéro de série** : une plage ne vit que sur un **lien** (modèle ↔ électronique, ou cible d'un document,
  § 5.2), jamais sur le modèle.
- **Alias** : « IRIS+ », « Iris plus », « IRIS PLUS » mènent au même modèle. Un alias appartient à une seule
  cible ; un texte ambigu (« VYDA ») est l'alias d'une **famille**, pas d'un modèle.
- **Lien avec les entreprises** : `equipment_models` gagne une colonne `ref_modele` (nullable). C'est le seul pont
  entre le parc d'une entreprise et la référence ; posé par la machine quand l'alias est sans ambiguïté, sinon
  proposé (même logique « rien d'office douteux » que le référentiel des appareils installés). Un modèle relevé
  chez un fabricant se rattache par l'identifiant du site (`source_id`), pour TOUTES les entreprises qui relèvent
  ce site, et le lien est entretenu à chaque relevé (`equipment_models_upsert`). *(Choix du rédacteur.)* Que la
  référence remplace un jour le relevé par entreprise est hors de cette conception.

### 5.2 La fiche d'identité d'un document

**Type** : liste fermée, celle d'aujourd'hui plus une valeur : `notice`, `vue_eclatee`, `fiche_technique`,
`procedure`, `bulletin` (circulaire du fabricant : modification, rappel, évolution datée), `autre`. Les alarmes,
l'entretien, le paramétrage sont des **concepts** (§ 5.3), pas des types. *(Choix du rédacteur : un type
« alarmes » ferait double emploi avec le concept.)* `bulletin` est un **type de produit** (partagé en couche
commune comme une notice) : il s'ajoute à la seule liste (`classement.js`, CHECK d'`equipment_documents`,
`coucheDuDocument`), et `rag_documents.document_type` reçoit le même CHECK. *(Choix du rédacteur.)*
L'étape « identifier » ne change jamais le type d'une ligne `equipment_documents` (il reste celui du déposant ou
du classement) ; elle pose le type d'un document qui n'en a pas (Drive, relevé sans type) à partir de l'indice
(dossier « VUES ECLATEES ») et de sa lecture.

**Cibles** : nouvelle table `majordhome.rag_document_cibles`, plusieurs lignes par document :

| Champ | Sens |
|---|---|
| `document_id` | le document du RAG |
| `nature` | `marque` · `modele` · `famille` · `electronique` · `composant` |
| `cible` | clé dans le référentiel de cette nature |
| `serie_min`, `serie_max` | plage de numéros de série, facultative |
| `origine` | `indice` (source) · `lecture` (machine) · `humain` |
| `statut` | `posee` · `a_valider` · `rejetee` |
| `confiance`, `raison` | pourquoi la machine l'a posée ou proposée |

Exemples :

```
8-ALARMES LINX MICRONOVA.pdf      type procedure   cibles : electronique linx_lx, electronique micronova
NOTICE BILD PHX 2023              type notice      cibles : modele bild, electronique phoenix
VUE ECLATEE _ TINY inf à 3917474  type vue_eclatee cibles : modele tiny (série < 3917474)
Circulaire REVASS 3-23 CHERIE EVO type bulletin    cibles : modele cherie_evo_at, modele cherie_evo_atc
Manuel technicien « 3-Nettoyage » type procedure   cibles : marque edilkamin
```

Toutes les cibles, d'un document commun comme d'un document d'entreprise, sont prises dans la référence
commune : c'est ce qui donne la même taxonomie partout. Lecture des cibles : même RLS que `rag_documents` (les
cibles d'un document d'entreprise ne sont lisibles que par ses membres). Un même fichier peut servir plusieurs
modèles (Invicta : 299 fichiers pour 972 lignes) : il reçoit autant de cibles de modèle.

### 5.3 Les concepts par passage

- `ref_concepts` : `cle` immuable, `metier`, `libelle`, `parent` (facultatif), `mots text[]` (vocabulaire qui le
  reconnaît dans une question et dans un passage). Niveau application, la même pour toutes les entreprises.
- `rag_passage_concepts(passage_id, concept)`, posé à l'ingestion, par génération (une ré-indexation repose les
  concepts avec les passages).
- Premier jeu, poêle à granulés, **brouillon à valider concept par concept avec Eric** (décision du 2026-12-04) :
  alarmes et codes d'erreur · allumage · combustion et tirage · alimentation en granulés (vis, motoréducteur,
  réservoir) · entretien et nettoyage · électronique et paramètres · radiocommande et Wi-Fi · installation et
  raccordement · sécurités (pressostat, thermostat de sécurité) · pièces détachées. `SYNONYMES_METIER` y migre.

### 5.4 Qui pose les étiquettes : la chaîne

Une étape **« identifier »** s'ajoute à `documents-ingestion`, **sur `rag_documents`**, après la préparation du
texte et avant le découpage (le classement existant ne voit que les dépôts à la main). Elle a son propre extrait :
le début du texte vérifié, **pages lues par l'image comprises** (ce texte est déjà payé à ce stade ; l'extrait du
classement les écarte, ce qui laisserait une vue éclatée presque vide). Pour chaque document :

1. **Indices de la source**, sans appel payant : chemin et nom de fichier (« VUES ECLATEES/VUE ECLATEE _ BLADE.pdf »),
   rattachement existant (`equipment_documents` vers un modèle d'entreprise relié à un `ref_modele`, modèle d'un
   relevé fabricant), marque déclarée par la source. Les alias de la référence transforment ces textes en
   cibles candidates.
2. **Lecture** : le modèle reçoit cet extrait (pas de nom de client, document traité comme une donnée) **et la liste fermée des candidats** de la marque (modèles,
   familles, électroniques, composants avec leurs alias). Il répond par un outil strict : cibles choisies dans
   cette liste, plages de série lues, phrase de justification. Un nom hors liste est rendu à part
   (`noms_inconnus`), jamais comme cible.
3. **Accord** : une cible est `posee` quand l'indice et la lecture la donnent toutes les deux, ou quand la source
   est un relevé fabricant déjà rattaché, ou **un dépôt de l'éditeur** dont l'indice (chemin, nom de fichier)
   désigne une cible par un alias exact et sans ambiguïté : son dépôt fait foi, la lecture ne sert alors qu'à
   compléter (électronique, plage de série) et à signaler une contradiction. Elle est `a_valider` quand une seule des deux la donne, ou quand la
   lecture la donne avec une confiance basse. Un `noms_inconnus` crée une **proposition d'ajout** au référentiel.
4. **Rien n'est bloqué** : un document sans cible posée est découpé, vectorisé et cherchable comme aujourd'hui ;
   il apparaît dans la file à valider.

Concepts des passages : posés par la même étape ou juste après le découpage, par les `mots` des concepts d'abord,
puis par un appel au modèle par lot de passages pour ce que les mots ne tranchent pas. *(Laissé au constructeur :
le partage exact entre règle et modèle, mesuré sur le banc.)*

Coût : l'identification lit le même extrait que le classement ; un appel `claude-haiku-5-5` de plus par document
(≈ 0,0002 $ mesuré pour le classement). Les concepts coûtent un appel par lot de passages. Payé par la plateforme
pour la couche commune, journalisé à 0 crédit comme le classement.

### 5.5 La recherche qui suit les étiquettes

Une question liée à un appareil (fiche client, fenêtre « Trouver la pièce ou la panne », Bibliothèque « sur ce
modèle ») :

1. appareil → `equipment_models.ref_modele` ; s'il manque, recherche sans cible (comportement actuel) ;
2. modèle de référence → sa famille, sa marque, ses électroniques et composants (filtrés par le numéro de série de
   l'appareil quand il est connu ; inconnu ⇒ toutes les électroniques possibles, et la réponse le dit) ;
3. documents dont une cible `posee` est dans cet ensemble, **plus** les documents de la couche entreprise rattachés
   comme aujourd'hui (pas de régression) ;
4. si la question nomme un concept (mots du concept), on lit tous les passages de ce concept dans ces documents
   (borné), sinon la recherche hybride actuelle restreinte à ces documents.

`rag_rechercher` gagne un paramètre (ensemble de cibles) ou une sœur ; l'ancien filtre `p_equipment_model_id`
reste tant qu'un appelant s'en sert. Les cibles `a_valider` ne filtrent pas : elles élargissent seulement quand la
recherche par cibles posées ne trouve rien.

### 5.6 La validation humaine

Les référentiels et les étiquettes communs n'appartiennent à aucune entreprise : leur validation se fait **dans
Baikal**, comme l'administration de la Bibliothèque (`baikal-admin`, journal). File unique :
- étiquettes `a_valider` (accepter, rejeter, corriger la cible ou la plage de série) ;
- propositions d'ajout au référentiel (créer le modèle, l'électronique, l'alias, ou rattacher à l'existant) ;
- liens `equipment_models` ↔ `ref_modele` proposés.

Les étiquettes douteuses d'un document **d'entreprise** ne vont pas dans cette file : l'éditeur ne lit pas les
documents d'une entreprise hors des candidats à la promotion. Elles restent `a_valider` (elles élargissent la recherche sans la filtrer, § 5.5) ; un
nom inconnu y produit seulement une proposition d'ajout au référentiel, sans le document ni l'entreprise.
*(Choix du rédacteur.)*

Chaque décision est journalisée (qui, quand, avant / après). Côté Majord'home, rien à valider pour une entreprise
dans cette tranche ; corriger le rattachement de son propre parc viendra plus tard. *(Choix du rédacteur,
cohérent avec la Bibliothèque.)*

### 5.7 Amorçage

- **Référence Edilkamin** : tirée de l'inventaire du Drive (noms de modèles des vues éclatées, notices,
  Ecodesign, DoP ; électroniques et radiocommandes du dossier SAV), relue avant chargement. Liens modèle ↔
  électronique : ce que disent les notices simplifiées (« BILD MIND », « BILD PHX »), les radiocommandes
  (« radiocommande Nea Lou Dame Ania ») et la Banque de données The Mind ; le reste se complète à la lecture.
- **Référence Invicta** : depuis les 470 modèles relevés (`equipment_models` d'origine `releve_fabricant`), qui
  deviennent des `ref_modeles` ; leurs 299 documents communs reçoivent leurs cibles par indice (rattachement sûr).
- **Rattrapage** : les documents déjà prêts passent par l'étape « identifier » une fois (file à part, priorité
  basse, plafond de coût).

### 5.8 L'import du Drive Edilkamin (première source « distributeur »)

À partir de l'inventaire (`drive-edilkamin-inventaire.csv`) :
- **retenu** : NOTICES, VUES ECLATEES, DOCUMENTATIONS TECHNIQUES, SAV/MANUEL TECHNICIEN, SAV/RADIOCOMMANDES,
  SAV/CARTES *, SAV/_ELECTRONIQUE THE MIND, SAV/NOTICES SIMPLIFIEES ENTRETIEN, SAV/ENTRETIEN RAMONAGE,
  SAV/MOTOREDUCTEURS, SAV/INFORMATIONS DIVERSES (techniques), FICHES DOP, DTA, ECODESIGN, CIRCULAIRES (hors
  RETOUR PIECES SAV), VIS SANS FIN — ≈ 510 PDF (730 Mo) et ≈ 60 fichiers Office ;
- **une photo par modèle** (PHOTOS HD), pour identifier l'appareil avec le client, rangée sur le `ref_modele` ;
- **jamais** : micrologiciels, vidéos, catalogues, tarif, logos, formations ; les formulaires SAV, de garantie et
  de retour de Bottarel ne sont pas importés (la couche entreprise n'est pas ingérée, et ils ne sont pas communs) ;
- les fichiers Office sont convertis en PDF avant préparation (la préparation ne lit que le PDF) ;
- le chemin Drive et le nom de fichier sont l'**indice** de l'étape « identifier » ; un doublon (même contenu)
  ne fait qu'un document ;
- import rejouable : relire l'inventaire, n'ajouter que les fichiers nouveaux ou modifiés (date et taille Drive),
  jamais supprimer un document parce qu'il a disparu du Drive.

Estimation de lecture : 20 à 60 $ pour les ≈ 510 PDF (≈ 3 300 pages, les vues éclatées lues par l'image à
0,018 $ la page), à mesurer sur un échantillon avant le lot complet.

### 5.9 Les deux portes d'entrée

**Dépôt de l'éditeur → couche commune.**
- Une porte réservée à la plateforme (administration dans Baikal, et un import par lot pour un dossier entier
  comme le Drive Edilkamin téléchargé, chaque fichier accompagné de son chemin d'origine comme indice).
- Nouveau genre de source : `rag_sources.source_type = 'editeur'`, **sans entreprise** (`org_id` nul pour ce
  genre), et `rag_documents.origine = 'editeur'`. Aucune entreprise ne le retire ni ne le voit « apporté par »
  quelqu'un ; seul l'éditeur le retire. Il n'est pas supprimé quand une source d'entreprise disparaît.
- Fichiers rangés dans le compartiment privé `documents-communs` (celui de la couche commune).
- Coût de préparation et d'étiquetage payé par la plateforme, journalisé à 0 crédit (comme aujourd'hui).
- Le téléchargement du Drive devient un geste de l'éditeur : il dépose les fichiers, que Grok les ait récupérés
  pour lui ou non.

**Dépôt d'une entreprise → couche entreprise.**
- L'entreprise dépose ce qu'elle veut (fenêtre de dépôt actuelle). Le contenu reste **dans sa couche** : il
  n'alimente plus la couche commune.
- La couche `entreprise` s'ajoute à `COUCHES_TRAITEES` : ses documents sont préparés, étiquetés (§ 5.4), découpés,
  vectorisés et lus par la recherche avec la même chaîne et les mêmes réglages ; aucun réglage n'est exposé à
  l'entreprise.
- Coût : débité des crédits IA de l'entreprise (usage `preparation_document`, aujourd'hui à 0 crédit estimé, à
  régler au coût réel comme la préparation d'un document déposé à la main par « Demander à la notice »). Sans le
  module `ia_service`, ses documents ne sont pas ingérés et la fiche le dit. *(Choix du rédacteur.)*
- Rien d'un document d'entreprise ne passe **de lui-même** dans la couche commune ; une proposition d'ajout au
  référentiel (un nom, sans document) peut remonter à l'éditeur.

**Promotion par l'éditeur** (Eric 2026-12-05 : « l'éditeur peut promouvoir »).
- Candidats : les documents de la couche entreprise d'un **type de produit** (notice, vue éclatée, fiche
  technique, procédure, bulletin), déposés pour un **modèle ou une marque** (jamais « cet appareil »), sans
  `partage_bloque` (aucune donnée de client lue). Rien d'autre d'une entreprise n'est montré à l'éditeur.
- Dans Baikal, l'éditeur voit ces candidats (titre, type, marque, cibles proposées), ouvre le fichier et décide :
  « Promouvoir » ou « Laisser ». Une promotion copie le fichier dans `documents-communs`, fait passer le document
  en couche commune avec une source `editeur` (l'entreprise d'origine n'est jamais affichée aux autres, comme
  aujourd'hui) ; l'entreprise garde son document et son accès. Les étiquettes du document passent alors par la
  file de validation de l'éditeur.
- Le dépôt d'une entreprise le dit : mention « Un document de produit peut être repris dans la base commune par
  l'éditeur de Majord'home », à la place de la mention de partage actuelle.
- Une promotion est journalisée et se défait par l'action « retirer du partage » existante.

**Ce qui change par rapport à aujourd'hui.** Depuis le 2026-12-01, un document de produit déposé par une
entreprise pour un modèle ou une marque part en couche commune (`coucheDuDocument`, mention « son contenu sera
consultable par toutes les entreprises »). Avec cette conception, il reste dans la couche de l'entreprise ; la
mention de partage du dépôt devient celle de la promotion possible. Les documents communs déjà apportés par une entreprise restent communs ;
l'éditeur peut en retirer un par l'action existante de Baikal. *(Choix du rédacteur ; voir question 1.)*

## 6. Sécurité et multi-tenant

- Référentiels sans `org_id`, RLS lecture = membre actif d'une organisation **Majord'home** (même règle que la
  couche commune, `rag_peut_lire`) ; aucun droit pour `anon` ; écritures par RPC `service_role` (REVOKE FROM PUBLIC,
  anon, authenticated).
- `ref_modele` sur `equipment_models` : seule écriture côté entreprise, par une RPC qui vérifie l'appartenance du
  modèle à l'organisation de l'appelant (garde positive).
- La couche entreprise passe par `rag_peut_lire` existant : un membre ne lit que les documents de son entreprise ;
  la recherche d'une entreprise lit la couche commune et la sienne, jamais celle d'une autre.
- Rien d'un client ne part au modèle (extraits du document seulement, comme le classement) ; un document qui porte
  une donnée de client reste hors de la couche commune (`partage_bloque` existant).
- Une proposition d'ajout au référentiel ne révèle pas l'entreprise d'où vient le document (même règle que
  « qui a apporté un document partagé » de la Bibliothèque).

## 7. Tranches

1. **Référence et fiche d'identité** : tables § 5.1 et § 5.2, alias, pont `equipment_models.ref_modele`, étape
   « identifier » (indices + lecture + accord), porte de l'éditeur (§ 5.9), file de validation dans Baikal,
   amorçage Invicta et Edilkamin (référence seule), rattrapage des documents prêts.
   Puis la **couche entreprise** : ingestion et étiquetage des dépôts d'une entreprise dans sa couche, débit des
   crédits, fin du partage d'office vers la couche commune.
2. **Recherche par cibles** : § 5.5 dans `rag_rechercher` et les edges qui l'appellent ; banc de questions.
3. **Concepts par passage** : jeu du poêle à granulés validé avec Eric, étiquetage, lecture « tout le concept ».
4. **Import du Drive Edilkamin** : § 5.8, sur un échantillon mesuré puis le lot.
5. Autres marques et métiers, au fil des sources.

## 8. Comment on saura que ça marche

- Banc (dans la lignée de `banc-recherche.mjs` et `banc-reponse.mjs`) : questions liées à un appareil réel
  (« Blade, alarme A03 », « codes erreur du Tiny », « appairer la radiocommande d'une Lou »…) avec le document et la
  page attendus ; la recherche par cibles doit faire au moins aussi bien que l'actuelle sur le banc existant, et
  mieux sur les questions d'électronique.
- Sur un échantillon validé à la main : **aucune** cible `posee` fausse ; part des cibles posées sans intervention
  humaine mesurée et publiée.
- Pour les 13 Edilkamin de Mayer qui ont un modèle : chacun relié à un `ref_modele` et ses documents (vue éclatée
  au moins) retrouvés depuis la fiche client.

## 9. Laissé au constructeur

Noms exacts des tables et colonnes, forme des RPC, partage règle / modèle pour les concepts, seuils de confiance
(mesurés sur le banc), ordre des requêtes, outil de conversion des fichiers Office, écran de validation dans Baikal
(dans le dépôt de Baikal), plafond de coût du rattrapage.

## 10. Questions réglées le 2026-12-05

- Sources sûres : le dépôt de l'éditeur fait foi.
- Documents du Drive : déposés par l'éditeur pour la plateforme ; le téléchargement est son geste.
- Dépôts d'entreprise : libres, ingérés avec nos règles dans sa couche, et l'éditeur peut promouvoir un document
  de produit en couche commune.
