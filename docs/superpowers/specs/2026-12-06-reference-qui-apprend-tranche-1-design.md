# Référence qui apprend — tranche 1 (2026-12-06)

Cadrage demandé par Eric : rendre la référence « auto-apprenante » sans la laisser partir en melting-pot, et sans
suringénierie — **surtout pour la maintenance dans le temps** : que la base reste juste au fil des relevés, des
nouvelles versions et des nouvelles marques, sans qu'on ait à penser à la vérifier. Point de départ : la soirée du 2026-12-06 (liens modèle → carte tranchés à la main, relance de
l'enrichissement faite à la main).

## 1. Règle de fond

**Le système apprend en proposant ; il n'écrit seul dans la référence que sur une preuve écrite par une règle.**
- Une seule porte d'entrée pour ce qui est déduit : la validation dans Baikal (file des propositions, déjà existante).
- Ce qu'une règle pose porte sa provenance : on sait pourquoi il existe, on peut le retrouver d'une requête.
- Pas de règle au cas par cas, ni dans les consignes ni dans le code (Eric, 2026-12-06).
- On ne construit que ce qu'une mesure justifie (section 4).

## 2. Ce que la tranche construit

### 2.1 Relance de l'enrichissement après un chargement

**Problème constaté** : charger un lien, une alarme ou un concept ne réétiquette aucun passage. Le 2026-12-06, les
15 liens DATURA / CDC ne servaient à rien avant la relance manuelle (`enrichir_relancer`, 41 documents, 0,17 $).

**Règle** : `ref_reference_charger` rend en plus les marques touchées par le lot :
- un modèle, une famille : sa marque ;
- un lien modèle → carte : la marque du modèle ;
- une carte ou une alarme : les marques des modèles liés à cette carte ;
- un alias : la marque de sa cible.

Un concept ou un héritage de métier touche toutes les marques.

L'action `reference-charger` de `baikal-admin` appelle `public.ref_charger_et_relancer`, qui charge le lot puis compte
les documents communs des marques touchées dont l'enrichissement est fait, en échec ou en cours (un en cours finirait
avec l'ancienne référence), jamais un doublon (§ 2.4). Sous le plafond, chacun est remis en file par
`rag_enrichissement_remettre` ; la réponse rend « N documents remis en file » : la relance est visible, jamais
silencieuse.

**Plafond** : au-delà de 100 documents à relancer pour un même chargement, rien n'est relancé et la réponse le dit
(`relance_trop_large`). La relance se fait alors par le geste existant, sur décision. Ordre de grandeur actuel :
0,004 $ par document ; 100 documents ≈ 0,40 $.

### 2.2 Liens modèle → carte par les guides du fabricant

**Critère** (vérifié le 2026-12-06 sur les 41 liens chargés à la main, aucune exception) : un modèle est relié à
une carte quand le fabricant rattache à ce modèle un document qui définit les alarmes de cette carte.

**Données** :
- Nouvelle table `majordhome.ref_guides_carte (empreinte, electronique)`. Elle déclare quels documents définissent
  une carte, par l'empreinte du document (`etag:…`) et jamais par son titre (« Guide des alarmes » n'est pas unique
  d'une marque à l'autre). Elle s'alimente par le chargeur (clé de lot `guides_carte`), donc par Baikal, après
  relecture humaine.
- Nouvelle colonne `ref_modele_electroniques.origine` : `manuel` (défaut, tous les liens existants) ou
  `guide_fabricant`.

**Fonction** `majordhome.ref_liens_depuis_guides()`, appelée en fin de `ref_reference_charger`. Elle crée les liens
manquants, avec `origine = 'guide_fabricant'`, pour chaque modèle qui porte un document déclaré. Le chemin est
`equipment_models.ref_modele` → `equipment_documents` → `rag_sources` → `rag_documents.empreinte`.

Elle ne modifie ni ne supprime jamais un lien existant. Les liens qu'elle crée entrent dans le calcul des marques
touchées (§ 2.1).

**Amorçage** : déclarer les quatre guides du 2026-12-06 :
- Micronova N100 Depannage → micronova ;
- MICRONOVA ALARME 4 → micronova ;
- Guide des alarmes → invicta_granules ;
- Menu Installateur Version AIR → invicta_granules.

Le premier passage doit créer 0 lien : les 75 liens existent déjà. C'est le test de non-régression en production.

**Ce que ça apporte** : au prochain relevé Invicta, un nouveau modèle auquel le fabricant rattache le guide
Micronova reçoit son lien au chargement suivant, sans tri à la main.

### 2.3 Contrôle de santé, visible sans y penser

La maintenance dans le temps ne repose pas sur une requête qu'on oublie de relancer.

**Fonction** `public.rag_sante()` (service_role, lecture seule). Elle rend des compteurs :
- documents communs sans aucune source ;
- groupes de documents au texte identique ;
- documents en échec (préparation, identification, enrichissement) ;
- propositions en attente de validation ;
- liens posés par les guides depuis 30 jours ;
- cartes qui portent au moins une alarme mais qu'aucun modèle ne relie (`cartes_alarmes_sans_modele` : alarmes
  qu'aucun appareil n'atteint).

**Affichage** : action `documents-sante` de `baikal-admin`, lue par l'écran de Baikal. Tant que cet écran n'existe
pas, le script `scripts/documents/sante.mjs` affiche la même chose. Chaque compteur porte un seuil : 0 pour les
anomalies. Un compteur au-dessus de son seuil est le signal qu'une règle de la section 4 devient nécessaire.

Ce contrôle remplace la construction anticipée des cas non mesurés : on surveille, puis on construit au premier cas
réel.

### 2.4 Test avant ingestion : le même texte n'est ingéré qu'une fois

**Ce qui existe déjà avant l'ingestion** :
- un fichier identique est reconnu par son empreinte et devient une source de plus du document existant ;
- un dépôt non classé n'entre pas dans la file ;
- un document qui porte une donnée de client n'est jamais partagé.

**Ce qui manque** : le même contenu dans un autre fichier (réexporté, renommé, déposé à la main après le relevé du
fabricant) a une autre empreinte. Il est donc payé deux fois (lecture par l'image, vecteurs, identification,
enrichissement) et ses passages sortent en double.

**Règle** : quand le texte vérifié d'un document commun est prêt, et avant le découpage en passages, on calcule une
**signature du texte**. C'est l'empreinte SHA-256 du texte de toutes ses pages, normalisé : casse, espaces et
caractères de contrôle neutralisés.

- **Signature déjà portée par un autre document commun** : le document n'est pas ingéré. Ses sources sont rattachées
  au document existant, et il passe à l'état `doublon` avec `doublon_de` renseigné. Il n'a ni passage, ni vecteur, ni
  identification, ni enrichissement.
- **Signature inconnue** : elle est rangée sur le document, et l'ingestion continue comme aujourd'hui.
- **Pas de signature** quand le texte normalisé fait moins de 500 caractères : on ne fusionne pas deux documents
  presque vides.
- **Une source qui arrive plus tard sur un document `doublon`** (nouveau relevé, dépôt de l'éditeur) est redirigée
  vers le document existant. Un seul déclencheur sur `rag_sources` couvre toutes les voies d'entrée. Un dépôt de
  l'éditeur sur l'empreinte d'un doublon travaille de même sur le document existant.
- **Rien de ce que la copie apportait n'est perdu** : son indice et sa marque complètent ceux du document existant,
  sans rien remplacer ; quand ils apportent quelque chose, l'identification du document existant est refaite.
- **Un document existant en échec ne capture pas les copies suivantes** (tout statut `echec`, échec passager
  compris) : sa signature passe à la nouvelle copie, qui devient la référence. Le document en échec garde ses sources
  jusqu'à sa reprise : repris, il devient le doublon de la nouvelle référence et ses sources la rejoignent.
- **Un doublon n'apparaît pas dans la Bibliothèque** (`bibliotheque_lire`).

**Où** : dans `documents-ingestion`, entre la lecture du texte prêt et `decouperDocument`. La règle de signature est
pure : nouveau module `src/lib/documents/signature.js`, testé et copié pour Deno. La comparaison et le rattachement
se font par une RPC `service_role`, sous le bail du document. L'index unique sur la signature empêche deux copies
traitées en même temps de passer toutes les deux. Les 41 documents déjà prêts reçoivent leur signature par un script
de rattrapage, en lecture de leur texte.

**Écart avec la première version de cette spec (décidé au plan, 2026-12-06)** : le contrôle se fait après la
préparation, et non pendant. Le placer dans `preparerUnLot` obligeait à donner un état « doublon » au texte vérifié
lui-même, et à le faire suivre par `ia-notice`. C'est trop de mécanique. Contrepartie : un document scanné en double
paie une fois sa lecture par l'image. En échange, il est désormais couvert, ce qui n'était pas le cas dans la
première version. On économise toujours le découpage, les vecteurs, l'identification, l'enrichissement, et surtout les
passages en double dans la recherche.

**Hors du test** : les textes seulement proches (nouvelle version d'une notice). Les détecter demanderait une
comparaison approchée et un seuil à régler. Ils sont surveillés, et construits au premier cas réel.

## 3. Mesure de non-régression

- Banc de maillage (`scripts/documents/banc-maillage.mjs`) avant et après : aucune question ne perd son accroche.
- Essai de la migration en transaction annulée en production (`scripts/documents/essai-en-prod.mjs`), avec
  l'assertion : 0 lien créé à l'amorçage, marques touchées correctes sur un lot témoin.

## 4. Volontairement non construit (mesuré le 2026-12-06)

| Sujet | Mesure | Décision |
|---|---|---|
| Doublon certain (texte identique, fichiers différents) | 0 sur les 41 documents prêts | Évité à l'entrée (§ 2.4) ; le contrôle de santé couvre les documents entièrement scannés. |
| Doublon probable / « remplace X ? » au dépôt | 0 document commun déposé à la main ou trouvé sur le web (les 299 viennent du relevé) | Non construit tant que le dépôt de l'éditeur (Drive) n'a pas commencé. |
| Document retiré par le fabricant encore cherchable (les documents relevés sans source restent, `rag_source_retirer`) | 0 document commun sans source | Non construit. Contrôle mensuel ci-dessous. |
| File d'apprentissage triée par fréquence (questions sans réponse, signalements, noms inconnus) | — | Tranche 2, avec l'écran de Baikal. |

Requêtes de référence de deux compteurs de `rag_sante()` (§ 2.3) :

```sql
-- Documents communs sans aucune source (retirés par le fabricant, encore cherchables)
SELECT count(*) FROM majordhome.rag_documents d
WHERE d.couche = 'commune' AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.rag_document_id = d.id);

-- Documents communs au texte identique
WITH h AS (SELECT d.id, md5(string_agg(p.contenu, '' ORDER BY p.ordre)) h
  FROM majordhome.rag_documents d JOIN majordhome.rag_passages p
    ON p.document_id = d.id AND p.generation = d.generation_active AND p.niveau = 1
  WHERE d.couche = 'commune' GROUP BY d.id)
SELECT h, count(*) FROM h GROUP BY h HAVING count(*) > 1;
```

Quand l'un de ces compteurs dépasse 0, la règle correspondante (fusion automatique d'un texte identique, ou document
sans source sorti de la recherche) est à construire. C'est une petite tranche à part.

## 5. Découpage

1. Migration : table `ref_guides_carte`, colonne `origine`, `ref_liens_depuis_guides()`, `ref_reference_charger`
   qui accepte `guides_carte` et rend `marques_touchees` et `liens_guides`. Harnais puis essai annulé en production.
2. `baikal-admin` : relance par marque après chargement, plafond, compteurs dans la réponse. Test pur de la règle du
   plafond.
3. `rag_sante()` + action `documents-sante` + `scripts/documents/sante.mjs`.
4. Test avant ingestion : `signature.js` (pur, testé), RPC de comparaison sous le bail, déclencheur de redirection
   des sources, branchement dans `documents-ingestion`, rattrapage des 41 signatures, sync et redéploiement de
   `documents-ingestion`. Essai : préparer deux fois le même
   PDF sous deux noms ⇒ un seul document prêt, l'autre `doublon`.
5. Amorçage des quatre guides par Baikal (0 lien attendu), banc de maillage, premier relevé de santé.

Gestes en production (migration, déploiement, amorçage) : chacun sur le oui d'Eric.
