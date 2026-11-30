# Import des articles — optimisations et V2 en attente

Module en production depuis le 2026-11-28 (spec `docs/superpowers/specs/2026-11-28-import-articles-fichier-design.md`, recette `docs/recette-2026-11-import-articles.md`, section « Module Import des articles » de `CLAUDE.md`).
Ce fichier liste ce qui a été volontairement laissé de côté : rien ici n'est un défaut bloquant, tout a été vu en revue ou décidé avec Eric. À reprendre sur décision d'Eric, un point à la fois.

## 1. Fonctions V2 (hors du périmètre de la V1, décidé dans la spec)

- **Correspondance des colonnes assistée par un modèle d'IA** : préremplir l'étape Colonnes à partir du contenu du fichier, pas seulement des en-têtes. Même besoin que la tranche 2 de l'import des clients (`docs/superpowers/plans/2026-11-21-import-clients-tranche-2-agent.md`, jamais commencée) : les faire ensemble.
- **Mise à jour en masse d'articles existants** : aujourd'hui un second import écarte les articles déjà présents ; il ne met à jour ni prix ni libellés.
- **Ouvrages / articles composés** : une ligne de nature « Ouvrage » est écartée avec sa raison ; pas de nomenclature d'ouvrage en sous-articles.
- **Photos et fiches techniques depuis le fichier** : une adresse d'image ou de PDF dans une colonne n'est pas téléchargée.
- **« Import Excel » de la fiche fournisseur** (`suppliersService.bulkCreateProducts`) : il supprime toutes les lignes du fournisseur puis réinsère sans passer par `supplier_catalog_upsert` ni créer d'articles. À faire passer par l'écrivain unique, ou à retirer.

## 2. À mesurer après le premier vrai usage

- **Premier relevé fournisseur réel chez Cimaj** : compter rattachés / créés / proposés. La migration `20261129_4` rend environ 7 000 articles Cimaj rattachables (lignes DINAK / Invicta à 0 €) et 41 chez Mayer ; mesure du 2026-11-28 : aucune fusion d'office nouvelle, aucun rattachement immédiat. Requêtes en lecture seule : `scripts/catalogue/mesure-rattachement-sans-offre.sql`, `scripts/catalogue/mesure-effet-rattachement-sans-offre.sql`.
- **Rattachement sans contrôle de prix quand le prix de vente de l'article vaut 0** : seul garde-fou = un candidat unique de même nature. À surveiller : EAN valide mais générique partagé par plusieurs références.
- **Coût du rattachement** : `catalog_items_ensure` coûte environ deux fois plus par ligne nouvelle (mesure sur jeu synthétique : 0,64 → 1,37 s pour 1 000 lignes ; relevé complet 23,9 → 28,8 s). Sous la limite de 8 s de PostgREST, cela fait environ 5 800 lignes nouvelles par appel : à suivre au premier gros relevé d'un fournisseur connecté.

## 3. Limites connues, assumées

- Un ancien prix d'achat importé bas peut rester le plus bas face à un prix récent plus élevé d'un autre fournisseur (la marge prend le prix le plus bas ; l'âge du prix est affiché « date inconnue »).
- Un relevé partiel (factures, offre PDF, prix publics) dont le prix dépasse 2 × celui de l'article importé crée un second article, proposé à la fusion.
- Un écrivain qui ne pose pas `specs.source_version` (import des prix publics, tarif Invicta) laisse une ligne d'import reprise « retirable » : le retrait d'un import peut la supprimer.
- Retrait : une ligne tolérée qui en cite une autre par `variant_of`, dans un autre lot, peut être touchée (cas quasi impossible, l'import ne pose pas `variant_of`) ; la trace `merged_into` d'un article importé absorbé par une fusion disparaît au retrait.

## 4. Lecture du fichier et aperçu

- **Prix** : « 1.234 » sans virgule est lu 1,234 et « 1,234 » est lu 1,234 (convention française). À écrire dans l'aide du champ prix du fichier type.
- **Synonymes d'en-tête à surveiller** : « Détail » (description), « Prix HT » (prix de vente), « Réf » (référence interne, alors que la seule colonne « Réf » d'un fichier peut être la référence fournisseur). Ce sont des propositions modifiables, mais elles peuvent tromper.
- **Valeurs de nature proposées à relire avec Eric** : « service » et « prestation » → main d'œuvre, « materiel » → équipement, synonymes d'unité très courts (« f », « u », « m »).
- « Sans catégorie » choisi exprès est encore compté comme une correction dans le bilan.
- Une ligne valide restée doublon d'une ligne ensuite refusée au contrôle d'envoi reste écartée, sans avertissement.
- Deux fournisseurs de l'entreprise au nom identique une fois normalisé : le premier est pris, sans signal.
- Changer une nature recalcule le classement : 0,5 à 0,7 s sur 50 000 lignes (accepté, geste rare). Les autres choix restent sous 0,15 s.

## 5. Écran et code

- Pendant un envoi, chaque lot fait relire la liste des imports, des articles et des fournisseurs (jusqu'à 250 relectures sur 50 000 lignes, seulement pour les écrans montés) : invalider tous les N lots.
- Conflit simultané (référence interne ou ligne fournisseur créées entre l'aperçu et l'écriture) : le message affiché est le texte PostgreSQL brut. Rare, sans perte de données.
- Les requêtes de la page partent avant la redirection d'un non-administrateur (sans fuite : même organisation).
- Textes encore calculés dans les composants (`phrasesSansLigne`, `texteArretArticles`, `texteRetraitFait`) : à ranger dans `src/lib/importArticles/libelles.js` avec un test.
- Le paramètre `depuis` de `lancer()` dans `useCatalogImports.js` est trompeur (la reprise passe par `reprendre()`) : à retirer.

## 6. Tests et harnais

- Les assertions d'import (`assert-catalog-import.sql`, `assert-catalog-import-retrait.sql`) laissent des articles derrière elles : `assert-rattachement-articles-sans-offre.sql` et `assert-proposition-seule-doublon-importe.sql` doivent passer AVANT, ou les rendre étanches.
- Les index de production sont recréés en tête des assertions au lieu d'être photographiés : étendre `scripts/migration-rehearsal/snapshot.mjs` (index, clés étrangères vers `catalog_items`).
- `fixture-catalog-harmonisation-prod.sql` recopie trois fonctions de production : elle dérivera si l'une d'elles change.
- Trous de tests : branches 3-4 du rattachement (article absorbé porté par une ligne active), origine `fichier_type` de la correspondance, EAN de plus de 14 chiffres, contrat « liste existante inconnue ⇒ `undefined` » du hook, photo de l'organisation B possiblement vide dans l'assertion d'isolation ; assertion « perdue » quasi triviale ; nombre de lignes du fichier type codé en dur dans son test.
- `majordhome.catalogue_propositions.catalog_item_id` (aspirateur, autre session) n'a ni clé étrangère ni index : le retrait la lit à part.
