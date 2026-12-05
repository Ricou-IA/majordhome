# Enrichissement des passages et maillage des documents — conception

Date : 2026-12-05. Statut : relue par la session de l'étiquetage, approuvée par Eric le 2026-12-05 (« Spec approuvée »).
Place : **tranche 3 de l'étiquetage** (`2026-12-05-etiquetage-documents-reference-commune-design.md`, § 5.3 et § 7),
élargie aux décisions du 2026-12-05. Elle suppose les tranches 1 et 2 de l'étiquetage livrées (§ 8).
Décisions d'Eric citées entre guillemets.

## 1. Pourquoi

Eric (2026-12-05) : « il faut donner du contexte à chaque document pour lui permettre de mailler avec le reste de la
base et pouvoir recouper les documents ».

Aujourd'hui un passage du RAG ne porte que son texte et un en-tête (`[Document : …] [Page N] [Section : …]`,
`decoupage.js`). Deux documents qui parlent de la même chose ne sont reliés que si la recherche tombe sur chacun.
Exemple : le guide des alarmes Micronova dit « A05 : défaut d'allumage », la procédure de dépannage Micronova N100
décrit le contrôle de la bougie, la notice LODI dit que ce poêle a une carte Micronova, sa nomenclature donne la
référence de la bougie. Une question « A05 sur un LODI » devrait suivre ce fil.

Le banc de recherche du 2026-11-30 montre les deux défauts que ce fil corrige :
- **sans filtre d'appareil, 15 questions sur 20** : trois échecs remontent la notice d'un autre poêle (IDOL ou
  NOLA-LODI au lieu d'ANTAYA ou DATURA) ;
- **le vocabulaire** : « bougie d'allumage » ne trouve pas la page 52 de la notice DATURA, même avec le filtre.

Le pont vers les données des entreprises (appareils installés, SAV, nomenclature, articles) **n'est pas posé
ici** : Eric, 2026-12-05 : le rattachement d'un équipement « se fera par rapport à une liste » fermée, la référence
commune. Les passages pointent vers les mêmes éléments de cette liste ; le lien avec le parc d'une entreprise
passe par elle (`equipment_models.ref_modele`, tranche 1).

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
1. Chaque passage de la couche commune reçoit des **accroches** prises dans des listes fermées de niveau
   application :
   - ses **cibles** (modèle, famille, électronique, composant), qui **resserrent** celles du document ;
   - ses **alarmes**, entrées d'une nouvelle liste rattachée à leur carte (Eric : « 1 ok », une liste tenue
     comme celle des modèles) ;
   - ses **concepts** (sujets, gestes, symptômes), la taxonomie par métier décidée le 2026-12-04.
2. Chaque passage reçoit aussi, en texte, ce qui sert à le **retrouver** sans le relier : les **références de
   pièces imprimées** et deux à quatre **questions types** formulées comme un technicien.
3. **Les accroches servent tout de suite** dans « Demander à la documentation » (Eric : « 2 ») : une question
   sur un appareil ramène aussi les passages des autres documents rattachés à la même alarme ou au même concept.
4. **Mesuré** : un banc dit si le maillage ramène les documents attendus, sans perdre sur le banc actuel.

**Non-objectifs**
- Les couches entreprise, dossier et personnel : seule la couche commune est enrichie (`COUCHES_TRAITEES`). La
  couche entreprise suivra quand l'étiquetage l'ouvrira (tranche 1, seconde partie), avec débit des crédits.
- Le lien vers les données d'une entreprise (voir § 1).
- La recherche par cibles du document (tranche 2 de l'étiquetage) : elle est un préalable, pas une partie.
- Une question qui ne donne qu'une référence de pièce (« 1251114300 », échec actuel du banc) : la référence est
  dans la nomenclature, pas dans les passages ; hors de cette tranche.
- Un écran : rien dans l'application. La validation se fait dans Baikal (tranche 1).

**Anti-objectifs (échec même si « ça marche »)**
- **Une seconde taxonomie** à côté de la référence commune et de `ref_concepts` (mots-clés libres, liste propre
  à ce module) : la taxonomie a une seule source, l'étiquetage.
- **Un passage qui contredit le document** : une cible de passage hors des cibles du document n'est jamais
  posée.
- **Une alarme posée sans sa carte** : « A05 » n'existe pas seul ; une mauvaise carte donne un mauvais code au
  technicien.
- **Un texte de l'enrichissement présenté comme le texte du fabricant** : les questions types servent à
  retrouver un passage, jamais à répondre ; la réponse cite toujours le passage et sa page.
- **Un passage non enrichi qui disparaît** : sans enrichissement, il reste cherchable comme aujourd'hui.

## 3. Approches considérées

- **A. Une lecture par lot de passages, croisée avec ce que le texte dit en toutes lettres (retenue par Eric,
  2026-12-05).** Le programme cherche d'abord les noms de la référence dans le texte (alias, codes d'alarme), puis
  le modèle léger lit les passages et choisit parmi une liste fermée de candidats propres au document. Accord sur
  le modèle de l'étiquetage (`accorder`). Coût ≈ 1 à 3 $ pour tout le stock.
- **B. Une lecture par document entier, tous ses passages d'un coup.** Moins d'appels, mais une notice fait
  jusqu'à cent passages : réponses tronquées et boucles vécues par Arpet. Écartée.
- **C. Sans modèle, seulement les mots du texte.** Gratuit et stable, mais ni questions types ni rattachement
  d'un passage qui dit « cette alarme » ou « l'appareil ». Écartée.

Arpet (dépôt `Frontend-Baikal`) posait un QQOQCCP par passage (Gemini dans n8n, colonne `qqoqccp`). On n'en reprend
pas la forme : ses champs (lots, phases, localisations) sont ceux d'un chantier ; les nôtres sont ceux d'un
appareil. Aucune question type n'a été trouvée dans Arpet : c'est un ajout.

## 4. Ce qui existe et sur quoi on s'appuie

- **Référence commune** (`20261207_1`) : `ref_marques`, `ref_modeles` (`famille`, `metier`), `ref_electroniques`,
  `ref_composants`, `ref_modele_electroniques`, `ref_modele_composants` (plages de série), `ref_alias` (clé
  `ref_cle_nom` ≡ `cleNom`). Chargée par `ref_reference_charger` (upsert, n'efface rien).
- **Fiche d'identité d'un document** (`20261207_2`) : `rag_document_cibles` (`nature`, `cible`, `serie_*`, `origine`,
  `statut`), `ref_propositions`, journal, validation dans Baikal. Passe « identifier » de `documents-ingestion`,
  règles `src/lib/documents/identification.js` (`cleNom`, `trouverCibles`, `accorder`).
- **Passages** : `rag_passages` (par génération ; `niveau` vaut 1 par défaut, `parent_id` vide), `rag_vecteurs` (par modèle de
  vecteurs), `rag_rechercher` (hybride, RRF), `rag_passages_des_documents`, réponse de `documents-repondre`
  (`elargirPassages` lit en entier un document court trouvé).
- **Vocabulaire** : `SYNONYMES_METIER` de `motsCles.js` (dix groupes), premier brouillon des concepts.
- **Métiers** : `src/lib/activite/metiers.js` (clés `poele_granules`, `poele_bois`, `chaudiere_bois`…).
  `thermo_poele` existe dans la référence Edilkamin, pas encore dans ce catalogue.
- **Production au 2026-12-05** : 41 documents communs prêts (1 008 passages), 258 en attente (priorité 0, coût de
  préparation mesuré à 19,51 $). Rien de l'étiquetage n'est en production.

## 5. Conception

### 5.1 La liste des alarmes (référence commune)

Nouvelle table `majordhome.ref_alarmes`, même régime que les autres `ref_*` (sans `org_id`, lecture membre actif
d'une organisation Majord'home, écriture `service_role`, clé immuable `^[a-z0-9_]+$`) :

| Champ | Sens |
|---|---|
| `cle` | `micronova_a05`, `the_mind_e108` |
| `electronique` | clé `ref_electroniques`, obligatoire : une alarme n'existe que sous sa carte |
| `code` | tel qu'affiché (« A05 », « E108 », « AL 4 ») |
| `code_cle` | code normalisé par une fonction propre aux codes (`cleCode`, pure et testée, jumelle SQL) : majuscules, sans espace ni point, sans zéro de tête dans la partie chiffrée (« AL 04 », « Al.4 » → `AL4` ; « A05 » → `A5`). `cleNom` ne convient pas : il garde les zéros. Les passages et les questions sont lus avec la même fonction |
| `libelle` | sens donné par le fabricant (« Défaut d'allumage ») |
| `actif` | une alarme abandonnée par une version de carte reste, inactive |

Unicité `(electronique, code_cle)`. Les alias d'une alarme en toutes lettres (« alarme 5 », « défaut allumage ») vont dans
`ref_alias`, nature `alarme`. La nature `alarme` s'ajoute aux contrôles existants : CHECK de `ref_alias.nature`, de
`rag_document_cibles.nature`, et `majordhome.ref_cible_existe`. Les concepts n'y entrent pas : ils ont leur propre
table (`rag_passage_concepts`) et ne passent pas par les cibles. Une proposition d'alarme porte sa **carte**
(`ref_propositions` reçoit l'électronique, pas seulement la marque) ; la validation de Baikal
(`reference_validation_lister` / `_agir`, « créer depuis une proposition ») sait créer une alarme sous sa carte. `ref_reference_charger` charge aussi les alarmes ; une alarme inconnue lue
dans un passage devient une proposition (`ref_propositions`, nature `alarme`, avec la clé de la carte).

**Amorçage** : un script lit les guides des alarmes déjà prêts (Invicta : guide des alarmes, Micronova alarme 4,
dépannage Micronova N100, menu installateur Hottoh ; Edilkamin : alarmes Linx / Micronova, banque The Mind) et
produit `scripts/documents/data/reference-alarmes-<marque>.json`. **Eric relit ce fichier avant chargement**,
comme la référence Edilkamin.

### 5.2 Les concepts (repris de l'étiquetage § 5.3)

`ref_concepts` (`cle`, `metier`, `famille_concept`, `libelle`, `parent`, `mots text[]`) et
`rag_passage_concepts`, tels que l'étiquetage les a décrits. Trois familles de concepts, pour un métier :

- **sujet** (ce dont parle le passage) ;
- **geste** (ce que fait le technicien) ;
- **symptôme** (ce que dit le client).

**Brouillon pour le poêle à granulés, à valider concept par concept avec Eric** (décision du 2026-12-04) :

| Famille | Concepts |
|---|---|
| sujet | alarmes et codes d'erreur · allumage · combustion et tirage · alimentation en granulés (vis, motoréducteur, réservoir) · entretien et nettoyage · électronique et paramètres · radiocommande et Wi-Fi · installation et raccordement · sécurités (pressostat, thermostat de sécurité) · pièces détachées |
| geste | diagnostic · réglage · entretien · remplacement d'une pièce · mise en service · installation |
| symptôme | ne s'allume pas · s'éteint en cours de fonctionnement · fume ou sent la fumée · fait du bruit · ne chauffe pas assez · granulés non brûlés ou bourrage · écran ou télécommande sans réponse |

`SYNONYMES_METIER` **reste dans `motsCles.js`, inchangé** dans cette tranche : ses groupes sont surtout des
synonymes de pièces (bougie / résistance, extracteur / ventilateur), pas des concepts ; les déplacer risquerait de
faire régresser le banc. Les concepts ont leurs propres `mots`, **qui ne recopient jamais ces groupes** (pas deux
listes pour un même sens). Les groupes de pièces deviendront des alias de
composants quand la référence les portera. *(Choix du rédacteur, écart à l'étiquetage § 5.3, qui prévoyait la
migration.)*

**Héritage entre métiers** (Eric, 2026-12-05 : « oui, héritage ») : une liste de concepts peut hériter de celle d'un
autre métier. Table `ref_metier_heritages(metier, herite_de)` (niveau application, même régime que les `ref_*`) ;
les concepts d'un métier sont les siens plus ceux de la chaîne dont il hérite (sans cycle, refusé à l'écriture).
Un concept garde le métier qui le définit : une question sur un thermo-poêle reconnaît « allumage » du poêle à
granulés. Le métier `thermo_poele` de la référence **se sépare en deux** (Eric, 2026-12-05 : « oui, séparer ») :
`thermo_poele_granules` (les « H », Idropellbox) hérite de `poele_granules`, `thermo_poele_bois` (thermo-cheminées
Acquatondo, H2Oceano, Widro) hérite de `poele_bois` ; chacun ajoute « hydraulique » (circulateur, pression du
circuit, vase d'expansion, échangeur, soupape), brouillon **à valider avec Eric**. La séparation est faite dans la
référence Edilkamin par la session de l'étiquetage (38 modèles à granulés, 10 à bois ; `thermo_poele` n'existe
plus). Les clés de métier de `ref_concepts` et `ref_metier_heritages` ne sont pas contrôlées contre le catalogue
`metiers.js`, comme `ref_modeles.metier` : y ajouter les deux métiers change l'écran Mon activité de toutes les
entreprises, c'est une tâche à part, hors de cette tranche. Les autres listes (poêle à bois, chaudière bois) se décideront avec leurs concepts.

Métier d'un passage, dans l'ordre : celui de la cible `modele` ou `famille` posée du document ; sinon, pour un
document qui ne cible qu'une électronique (guide des alarmes), le métier des modèles liés à cette carte s'ils en
ont un seul ; sinon celui de la marque si `ref_marques.metiers` n'en a qu'un. Sans métier connu, le passage ne
reçoit pas de concept. *(Choix du rédacteur : les guides des alarmes portent le recoupement, ils doivent avoir
leurs concepts.)* Un document d'un métier dont la liste n'existe pas encore (poêle à bois, thermo-poêle, chaudière)
attend sa liste ; ses autres accroches sont posées. *(Choix du rédacteur.)*

### 5.3 Ce qu'un passage reçoit

| Accroche | Rangée dans | Statut |
|---|---|---|
| cibles (modèle, famille, électronique, composant) | `rag_passage_cibles` (schéma de l'étiquetage, même vocabulaire que `rag_document_cibles`, plus `generation`) | `posee` / `a_valider` |
| alarmes | `rag_passage_cibles`, nature `alarme` | `posee` / `a_valider` |
| concepts | `rag_passage_concepts` (`generation`, `famille_concept`) | posé (concepts : pas de validation) |
| références imprimées | `rag_passage_references` (`texte` tel qu'imprimé, `texte_cle` par `cleNom`) | texte, rapproché plus tard |
| questions types | `rag_passage_questions` (`ordre`, `texte`, 120 caractères au plus) + leurs vecteurs | texte |

Tout est rangé **par génération** de passages : une ré-indexation du document repose l'enrichissement avec les
passages ; la recherche ne lit que la génération active. Écritures par RPC `service_role` seulement, sous le bail
et le jeton de l'étape (§ 5.5). Lecture : même règle que le passage (`rag_peut_lire`).

Répartition convenue avec la session de l'étiquetage (2026-12-05) : `rag_passage_cibles` est porté par son schéma
et écrit par une RPC `service_role` ; les composants de la référence sont posés comme cibles, le texte brut d'une
référence imprimée va dans `rag_passage_references` et se rapproche ensuite des composants par `cleNom`.

### 5.4 La règle d'accord d'un passage

Entrée, par document : ses cibles **posées**, et les **candidats** qui en découlent, lus par une RPC bornée de
l'étiquetage (`ref_candidats_document(p_document_id)`, à ajouter par elle) :
- les cibles posées du document ;
- pour une famille posée : ses modèles ; pour un modèle posé : sa famille ;
- les électroniques et composants liés à ces modèles (`ref_modele_*`) ;
- les alarmes de ces électroniques ;
- les concepts du métier ;
- tous avec leurs alias.

Pour chaque passage :
1. **Indices sans appel payant** : `trouverCibles` sur le texte du passage avec les alias des candidats ;
   recherche des `code_cle` des alarmes candidates.
2. **Lecture** par le modèle léger (§ 5.5), qui choisit uniquement parmi les candidats.
3. **Accord**, par la fonction `accorder` de `identification.js` (importée, jamais recopiée), appelée au niveau du
   passage sous la forme **`accorder(…, { pluralite: true })`**, **avec l'origine `depot`, sans rattachement ni plage
   de nom de fichier**, quelle que soit l'origine du document : les règles propres à un document (l'éditeur fait foi,
   le rattachement fait foi, la série lue dans le nom du fichier) ne s'appliquent pas à une mention dans un passage.
   Une cible n'est donc posée que si le texte la nomme ET la lecture la confirme avec une confiance haute.
   **Pourquoi l'option** : sans elle, deux indices de même nature vers deux cibles rendent toute la nature
   ambiguë (règle juste pour un document, « de quel appareil parle-t-il ? ») ; or un tableau d'alarmes cite A01 à
   A15, une nomenclature dix composants, une notice commune quatre modèles. Avec `pluralite`, une nature n'est
   ambiguë que si UN MÊME texte mène à deux cibles (`ambigus` rendu par `trouverCibles`) ; une lecture seule d'une
   nature déjà posée devient `a_valider` raison `lecture` (pas `contradiction`). Option absente = comportement
   d'aujourd'hui, testé. L'option est portée par la session de l'étiquetage. Trois règles en plus :
   - **resserrer seulement** : une cible de passage hors des candidats n'est jamais posée ; un nom hors liste lu
     par le modèle part en proposition (`ref_propositions`), jamais en cible ;
   - **un code n'est cherché que parmi les alarmes candidates** (celles des cartes du document) : un code court
     (« A5 », « E1 ») se trouve aussi dans un numéro de section ou un format de papier ; la lecture haute reste
     exigée ;
   - **une alarme n'est posée qu'avec sa carte** : la carte est une électronique posée du document ou du passage,
     **ou la carte unique que la référence lie aux modèles et familles posés** (`ref_modele_electroniques`, filtrée
     par la plage de série posée quand il y en a une). C'est le cas de la notice LODI, qui ne cible que son modèle.
     Si plusieurs cartes restent possibles (Bild Mind et Bild PHX) et que le passage ne tranche pas, l'alarme est
     `a_valider` (raison `carte_ambigue`) ;
   - **un passage qui ne dit rien de plus** ne reçoit pas de cible : il hérite à la lecture de celles du document
     (aucune copie).
4. Une cible ou une alarme `a_valider` d'un passage **n'entre pas dans la file de Baikal** dans cette tranche : elle
   n'élargit la recherche que quand rien de posé ne répond. Seules les propositions d'ajout remontent à
   l'éditeur. *(Choix du rédacteur : le volume par passage noierait la file.)* Elles sont **comptées** dans
   `rag_ingestion_runs` (posées / à valider, par nature et par raison), pour voir si l'accord est trop strict.

### 5.5 L'étape « enrichir » de `documents-ingestion`

- **Quand** : après l'étape « identifier », sur un document de la couche commune, prêt, **identifié**, et dont la
  référence est chargée. Même forme que l'identification : état sur `rag_documents` (`enrichissement` :
  `a_faire` · `en_cours` · `faite` · `echec`, version d'enrichissement, bail de 3 minutes, jeton, essais), une seule
  définition de « prenable », budget de temps borné dans le passage de l'edge.
- **Relance** : un changement des cibles posées du document (validation dans Baikal, nouvelle identification) ou
  de `ENRICHISSEMENT.version` remet le document à `a_faire`. Une ré-indexation (nouvelle génération) aussi. Un
  ajout à la référence (alarmes, concepts, alias) **ne relance rien d'office** : une action `enrichir_relancer` de
  l'edge (corps `{ limite, marque? }`, comme `identifier_relancer`) remet en file les documents concernés, après un
  chargement, sur décision. *(Choix du rédacteur : le coût reste un geste.)*
- **Appel** : `claude-haiku-5-5`, outil strict `enrichir`, **par lots de cinq passages au plus** (moins si le lot
  dépasse ≈ 9 000 caractères) ; la liste des candidats et la consigne forment un préfixe commun mis en cache pour
  tous les lots d'un document. Réponse par passage, désigné par son `ordre` : cibles et alarmes (clés de la liste),
  concepts (clés), références imprimées (texte lu), deux à quatre questions types, phrase de justification.
- **Vérification** par une fonction pure (`src/lib/documents/enrichissement.js`, copiée pour Deno) : clé inconnue
  retirée, passage inconnu ignoré, question type tronquée à 120 caractères et nettoyée (texte simple, sans
  balise). Réponse illisible ⇒ lot compté en essai, rien d'écrit.
- **Vecteurs des questions types** : calculés avec le modèle actif (`MODELE_VECTEURS_ACTIF`), rangés à part
  (`rag_question_vecteurs`, une ligne par question et par modèle, index HNSW partiel comme `rag_vecteurs`). Le
  vecteur du passage n'est pas recalculé.
- **Échec** : trois essais ratés sur un lot ⇒ document `echec` (raison au journal), repris après 24 h ; il reste
  cherchable comme aujourd'hui. Chaque passage du cron écrit le nombre de lots, de passages enrichis et le coût
  dans `rag_ingestion_runs`.
- **Coût** : payé par la plateforme (couche commune), journalisé dans `ia_usages` à 0 crédit, usage
  `enrichissement_passages` (nouvelle entrée de `USAGES`). Estimation : ≈ 1 400 appels pour ≈ 7 000 passages,
  ≈ 1 à 3 $. **Rattrapage** des documents prêts : file à part, priorité basse, plafond de coût réglé dans le code.

### 5.6 Le maillage dans « Demander à la documentation »

S'ajoute à la recherche par cibles de la tranche 2 (plan `2026-12-05-etiquetage-documents-tranche-2-recherche-par-cibles.md`),
dans `documents-repondre`. Les cibles d'un appareil (référence, famille ou modèles, marque, cartes et composants
filtrés par la série) viennent de `majordhome.rag_cibles_appareil(p_ref, p_serie)` ; le pont appareil → référence
se lit sur la fiche modèle si elle existe, sinon sur le texte marque + modèle de l'appareil, par les alias, à la
lecture, sans rien stocker (aucun des 36 appareils Edilkamin de Mayer n'a de fiche modèle). Les « électroniques
de l'appareil » ci-dessous sont celles que rend cette fonction. Migrations de cette tranche : `20261210_x` et
suivantes.

1. **Accroches de la question**, sans appel payant (`src/lib/documents/accrochesQuestion.js`, pur) : alarmes des
   électroniques de l'appareil reconnues par leur `code_cle` ou leurs alias (« A05 », « alarme 5 ») ; concepts
   reconnus par leurs `mots` ; composants par leurs alias. Sur la fiche d'un client qui a plusieurs appareils, les
   électroniques sont la réunion de celles de ses appareils, comme la recherche lit déjà les documents de tous ses
   appareils ; un même code qui existe sur deux de ces cartes ramène les passages des deux, bornés pareil. Sans
   appareil (question libre de la Bibliothèque), une alarme n'est reconnue que si la question nomme aussi une carte
   ou un modèle.
2. **Passages maillés** : passages de la génération active, lisibles par la personne (`rag_peut_lire`), qui
   portent une **alarme posée** de la question, **tous documents confondus** (c'est le recoupement), puis ceux qui
   portent un **concept** de la question dans les documents de l'appareil. Bornés : 6 passages par alarme,
   12 au total, triés par proximité vectorielle avec la question. Une nouvelle fonction SQL
   (`rag_passages_mailles`, SECURITY INVOKER, au jeton de la personne, comme `rag_passages_des_documents`).
3. **Questions types** : la branche vecteurs de `rag_rechercher` cherche aussi dans `rag_question_vecteurs` et
   retient, pour un passage, la meilleure des deux proximités (passage ou l'une de ses questions). Provenance
   `question_type`. Seuil et réserve inchangés.
4. **Fusion** : les passages maillés s'ajoutent après les passages trouvés (sans doublon), provenance `maillage`,
   puis `elargirPassages` s'applique comme aujourd'hui. Le modèle de réponse les cite comme les autres ;
   `verifierReponseQuestion` est inchangé.
5. Les cibles et alarmes `a_valider` ne mènent à un passage que si la recherche et le maillage posé ne rendent
   rien.

`documents-rechercher` (recherche brute) reçoit les points 3 seulement. *(Choix du rédacteur.)*

## 6. Sécurité et multi-tenant

- `ref_alarmes`, `ref_concepts` : niveau application, aucun `org_id`, aucun droit pour `anon`, écriture
  `service_role` (REVOKE FROM PUBLIC, anon, authenticated). Mesurer par `has_function_privilege` / `pg_class.relacl`,
  jamais en relisant la migration.
- Tables par passage : RLS par `rag_peut_lire` (couche, organisation, auteur), écriture par RPC `service_role`
  sous bail et jeton.
- La recherche maillée s'exécute **au jeton de la personne** : un passage d'une couche qu'elle ne lit pas n'est
  jamais rendu, même s'il porte la bonne alarme.
- Rien d'un client ne part au modèle : l'enrichissement ne lit que des passages de la couche commune et des
  listes de la référence.
- Une proposition d'ajout ne porte ni document ni organisation (règle de l'étiquetage).

## 7. Comment on saura que ça marche

- **Banc de recherche actuel** (22 questions) : pas moins bien qu'au 2026-11-30 (18 sur 20 avec filtre, 15 sur 20
  sans). « bougie d'allumage » (DATURA p. 52) doit être trouvée.
- **Banc du maillage** (nouveau, `scripts/documents/data/banc-maillage.json`, attendus validés par Eric) : une
  dizaine de questions dont la réponse est dans plusieurs documents (« A05 sur un LODI », « codes erreur du CDC
  LP9 », « le poêle fume au démarrage, que vérifier ? »). Mesure : part des documents attendus rendus dans les
  passages (rappel documentaire), avant et après.
- **Échantillon de 50 passages** enrichis, relu à la main : **aucune** cible ou alarme posée fausse ; part des
  passages avec au moins une accroche posée publiée.
- **Coût réel** du rattrapage relevé dans `ia_usages`, comparé à l'estimation.

## 8. Ordre et dépendances

1. Étiquetage, tranche 1 en production (migrations `20261207_1` à `_3`, edges, référence Invicta puis Edilkamin
   chargée, documents identifiés), chaque geste sur le oui d'Eric.
2. Étiquetage, tranche 2 (recherche par cibles) livrée.
3. Liste des concepts du poêle à granulés validée avec Eric ; amorçage des alarmes relu par Eric.
4. Cette tranche : migrations (alarmes, concepts, tables par passage, vecteurs des questions, état de l'étape),
   RPC de candidats par document (session de l'étiquetage), étape « enrichir », maillage, bancs.
5. Rattrapage des 41 documents prêts, puis traitement du stock (19,51 $ de préparation, décision d'Eric à part).

**Frontière avec la session de l'étiquetage (convenue le 2026-12-05)** : elle porte **tout ce qui commence par
`ref_`** et ce qui touche à l'accord : les tables `ref_alarmes`, `ref_concepts`, `ref_metier_heritages` (leurs
CHECK, leur RLS, leurs droits), le chargeur `ref_reference_charger` étendu (refus de cycle à l'écriture des
héritages), la nature `alarme` dans ses contrôles et dans les propositions, `ref_candidats_document`,
`rag_passage_cibles` (avec `generation`), la remise à `a_faire` de l'enrichissement (dans
`rag_identification_ecrire` ET `reference_validation_agir`, quand une cible posée change) et l'option `pluralite`
d'`accorder`. Elle écrit aussi la tranche 2 (recherche par cibles).

**Cette tranche porte** : les tables par passage (`rag_passage_concepts`, `rag_passage_references`,
`rag_passage_questions`, `rag_question_vecteurs`), l'état et l'étape « enrichir » de `documents-ingestion`, la
règle pure `enrichissement.js`, le maillage (`accrochesQuestion.js`, `rag_passages_mailles`, branche des questions
types dans `rag_rechercher`) et les bancs. Son plan se fait contre celui de la tranche 2.

## 9. Laissé au constructeur

**À trancher à l'amorçage des alarmes, sur les vrais guides** : le sens d'un code peut changer d'une version de
carte à l'autre (The Mind rev 3.0). Soit la clé de l'électronique est versionnée (`the_mind_v3`), soit
`ref_alarmes` porte une plage de version.

Noms exacts des colonnes et des RPC, découpage des lots au-delà de la règle des cinq passages, consigne du modèle,
bornes exactes du maillage (mesurées sur le banc), forme de l'index des vecteurs de questions, plafond de coût du
rattrapage, normalisation exacte de `code_cle` (testée sur les codes amorcés).

## 10. Décisions du 2026-12-05

- Le but : relier les documents entre eux par des accroches communes, pas mieux classer une réponse.
- Le lien avec les données des entreprises passe par la référence commune, liste fermée : pas ici.
- Les alarmes sont une liste tenue, rattachée à leur carte (« 1 ok »).
- Les liens servent tout de suite dans « Demander à la documentation » (« 2 »).
- Approche A : lecture par lot de passages, croisée avec le texte, accord de l'étiquetage.
- Opérations et symptômes sont des concepts de la liste commune, pas une liste propre au module (correction de la
  proposition initiale, acceptée par Eric : « ok »).
- Cette conception est la tranche 3 de l'étiquetage, livrée après la tranche 2.
- Une liste de concepts peut hériter de celle d'un autre métier (« oui, héritage ») : thermo-poêle = poêle à
  granulés + hydraulique.
- Le thermo-poêle se sépare en deux métiers, granulés et bois, chacun héritant du bon (« oui, séparer »).
