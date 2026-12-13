> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : DPE publics de l'ADEME (repli du bloc Logement).

## Module Investigation bâtiment (fiche client → BAN + DPE ADEME)

**Depuis le 2026-11-12, c'est le REPLI du bloc Logement MonsieurDPE** (« Chercher dans les DPE publics ») : le bouton « Investiguer » et la synthèse PDF Mayer n'existent plus, et « C'est ce logement » rattache à la main par l'edge `dpe-lien` (`choisir`, mention voisinage). Le panneau interroge la BAN
(`api-adresse.data.gouv.fr`) puis le fichier DPE de l'ADEME (dataset `meg-83tjwtg8dyz4vv7h1dqe`,
~15,3 M de diagnostics) pour l'adresse du client. Deux APIs publiques, sans clé, CORS ouvert —
appels directs navigateur, pas d'edge function. Spec :
`docs/superpowers/specs/2026-08-12-investigation-batiment-client-design.md`.

Règles qui mordent :
- **Zéro écriture en base.** Lecture seule, à la demande (`enabled` = panneau ouvert), résultat
  en cache React Query. Abandonner la piste = supprimer les fichiers, aucune migration à défaire.
- **La recherche par voisinage ne se déclenche JAMAIS toute seule** (`includeNearby`, faux par
  défaut). Un DPE à 51 m est celui du voisin ; la version initiale y repliait automatiquement et
  l'affichait comme « le » résultat avec un bandeau — personne ne lit le bandeau. Rayon au choix
  (`NEARBY_RADII_M` = 150/300/600 m), carte interactive, un repère par diagnostic.
- **Aucun `sort` sur une requête `geo_distance`** : data-fair ordonne alors par distance
  croissante. Trier par date faisait rater les voisins immédiats (DPE à 79 m absent des 6
  premiers résultats). `_geo_distance` n'est pas triable explicitement (400).
- **Toute troncature s'affiche.** `total` ≠ `records.length` doit être écrit à l'écran, sinon
  « 40 sur 75 » se lit « le secteur est vide ».
- **Le schéma ADEME ne documente AUCUN de ses 230 champs** (`description` vide partout) : toute
  sémantique se vérifie statistiquement, jamais depuis le nom de la colonne. Pièges mesurés :
  `isolation_toiture` est un **booléen 0/1** (utiliser les `qualite_isolation_plancher_haut_*`) ;
  le champ générateur passe de 7,3 % de remplissage (DPE 2021) à 98,7 % (DPE 2026), donc l'âge
  d'équipement n'est exploitable que sur les diagnostics récents ; `cout_total_5_usages` ≠ somme
  des 5 usages sur ~2 % des cas. `deperditions_enveloppe` **est** la somme des 7 postes (vérifié,
  écart médian 0,000 %).
- **Pas de parcelle cadastrale.** Les coordonnées d'un DPE viennent de la BAN, donc de l'axe de la
  voie : `fetchParcelleAtPoint` renvoie souvent la parcelle de la VOIRIE (vérifié — « AM 0078 ·
  2056 m² » dessinait la rue). Pour identifier le bâti il faudrait une emprise de BÂTIMENT
  (BDNB `batiment_groupe`, BD TOPO), pas une parcelle.
- **Fiabilité du rattachement** : `adresse_brut` (ce que le diagnostiqueur a écrit) est toujours
  affichée — c'est le seul élément qu'un humain compare d'un coup d'œil. `assessMatch` avertit
  quand le géocodage ADEME est approximatif : 23 % des DPE du Tarn ont un `score_ban` sous 0,5,
  avec de vraies erreurs de rue (« Impasse de Laborie » → « Impasse de la Borie »).
- **⚠️ Marqueurs Mapbox** : ne JAMAIS écrire dans `style.transform` de l'élément racine d'un
  `mapboxgl.Marker` — Mapbox y place son `translate()` de positionnement. Styler une pastille
  interne (cf. `markerElement` de `DpeNeighbourhoodMap`).
- Module PUR testé (`node --test scripts/dpe-api.test.mjs`) : `src/lib/dpeApi.js` (accès + mapping, et les
  fonctions de carte reprises par le bloc MonsieurDPE). La carte est rendue par `DpeLogementCard.jsx`, seule carte
  partagée. `assessMatch` compare l'adresse brute du DPE à la fiche (`memeAdresseQueLaFiche` : numéro, voie, code
  postal, abréviations et accents neutralisés) avant de regarder le score ADEME — une abréviation (« Chem. ») faisait
  tomber le score sous 0,5 sur le bon logement (MONTOYA, 2026-11-12).
- **DPE → équipements** (2026-09-17) : `buildEquipmentDrafts` (`dpeApi.js`, testé) propose les
  équipements à recenser (boutons « Chauffage · 2015 » dans la carte DPE → modale d'ajout
  pré-remplie via `onCreateEquipment`, **rien n'est créé sans validation**). N'émet une entrée que si
  la catégorie est certaine ; année = borne haute de la période. ⚠️ Écrit encore
  `equipments.category` (ENUM) : à basculer sur `category_id` du référentiel **avant** la
  migration M2 (drop de l'enum), sinon le bouton cassera en silence.
