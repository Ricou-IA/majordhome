# Aides CEE dans le devis Arpet

Date : 2026-12-22. Présentation choisie par Eric : la prime CEE est une **ligne négative** du devis.
Statut : validée par Eric le 2026-12-22 (« Oui, fais le plan »), construite, mise en service sur son accord le même jour. Recette : `docs/recette-2026-12-aides-cee-devis.md`.

## Pourquoi

La prime CEE se calcule aujourd'hui hors d'Arpet, puis se saisit à la main dans Pennylane. Arpet doit calculer le montant
selon la fiche BAR des travaux et le poser dans le devis. Il se décide au cas par cas : la proposition reste modifiable.

## Ce que voit l'utilisateur

1. Dans la saisie du devis, sous les chapitres, un bouton **« Calculer les aides »**, affiché si le module est ouvert.
2. Une fenêtre demande : travaux, commune, maison ou appartement, surface chauffée, année de construction, résidence
   principale, personnes du foyer, revenu fiscal de référence, chauffage remplacé, performance de l'appareil. Elle
   préremplit ce qu'Arpet connaît (famille du devis, commune, type, surface, année). Le coût TTC vient du devis, hors prime.
3. Le résultat montre la prime CEE (Coup de pouce compris s'il s'applique), la fiche, la date du barème et les conditions
   données par le moteur. Un refus ou un calcul impossible donne son motif.
4. Le montant CEE se corrige, le délégataire se choisit, puis « Ajouter au devis » pose un chapitre **« Aides »** :

```
AIDES
Prime CEE, fiche BAR-TH-171            1    -3 545,00 €   TVA 0 %   -3 545,00 €
  (texte du délégataire, avec le montant)
```

Recalculer remplace la ligne au lieu d'en ajouter une seconde. MaPrimeRénov' n'est jamais déduite.

**Ajusté après validation (2026-12-22)** : MaPrimeRénov' par geste n'est plus ouverte pour aucun des six travaux du devis
(pompes à chaleur depuis le 10/12/2026). L'estimation et sa case à cocher sont retirées, seul le motif s'affiche. Le Coup de
pouce suppose qu'aucune demande MaPrimeRénov' n'a été déposée pour la pompe à chaleur : la fenêtre le rappelle.

## Ce qu'une ligne négative casse aujourd'hui, à corriger

Une ligne « produit » négative est traitée comme une ligne sans prix. Constaté dans le code :

- **Envoi bloqué** : « À chiffrer » s'affiche, l'envoi au client et vers Pennylane se ferme (`devisAccord.js`,
  `DevisModal`, `DevisLecture`, `DevisLineRow`). Règle corrigée : seule une ligne produit à 0 € ou sans prix est à
  chiffrer, un montant négatif ne l'est pas. L'edge `devis-accord` ne reçoit que le type et le prix des lignes : la règle
  ne peut donc pas s'y appuyer sur la référence.
- **TVA** : changer la TVA du devis passerait aussi la prime de 0 % à 5,5 % (`DevisStepLines`), et le taux du devis
  compterait la ligne de prime (`tvaDesLignes`).
- **Base d'articles** : la prime serait proposée comme article à créer (`lignesSansArticle`).
- **Devis type** : la prime d'un client serait enregistrée dans le modèle. Elle en est retirée.
- **Changement de famille** : la ligne serait reclassée dans un autre chapitre. Le chapitre « Aides » reste à part.

Hors blocage d'envoi, une règle pure unique, `estLigneAide(line)` dans `src/lib/devisAides.js`, sert à tous ces endroits.

## Décisions

- **Reconnaissance de la ligne** : `reference` commence par `BAR-`, montant négatif et TVA 0 %. Pas de migration.
- **Calcul** : le moteur MonsieurDPE, par HTTP. Aucun barème dans Arpet. Une edge `aides-calcul` (`verify_jwt`,
  `requireOrgMembership`, droit de modifier les devis, module ouvert) offre deux actions fermées, `gestes` et `calculer`.
  Secrets `MDH_AIDES_URL` et `MDH_AIDES_SECRET`.
- **Revenus** : envoyés au moteur sans nom ni adresse, jamais imprimés ni journalisés. Gardés avec le devis dans une
  table à part (décision d'Eric pendant la recette, 2026-12-22 : « revenu compris »), voir `docs/regles/devis-parametrage.md`.
- **Familles** : Chauffage/PAC donne PAC air/eau et géothermique ; Climatisation, PAC air/air ; Poêles, poêle et insert.
  Les questions viennent du moteur et leurs valeurs sont renvoyées telles quelles.
- **Délégataires** : `settings.devis.cee.delegataires` (nom, texte avec étiquettes montant, fiche et date), réglés dans
  Paramètres → Devis. Aucun texte ni nom de délégataire dans le code. Sans délégataire, la ligne part sans texte.
- **Prix du CEE** : celui du moteur, le même pour toutes les entreprises. Le montant reste modifiable.
- **Module** : `aides`, fermé par défaut, ouvert pour Mayer.
- **Dates** : le devis garde le montant enregistré. Dupliquer un devis garde la prime et demande de la recalculer.

## Limites acceptées avec la ligne négative

- Le total HT du devis baisse du montant de la prime.
- Une remise globale réduit aussi la prime. La saisie le signale et conseille une remise par ligne.

## Approches

- **Ligne négative (retenue)** : conforme aux devis actuels et à Pennylane, sans migration.
- **Déduction après le Total TTC** : total HT intact, mais migration, PDF et accord en ligne à reprendre. Écartée par Eric.
- **Recopier les barèmes dans Arpet** : écartée, deux calculs finiraient par diverger.

## Hors périmètre

Dossier CEE et attestation, dépôt chez le délégataire, demande MaPrimeRénov', devis créés directement dans Pennylane.

## Preuve attendue

- Tests purs : ligne d'aide, remplacement, TVA, devis type, changement de famille, envoi permis avec une prime, toujours
  bloqué avec une vraie ligne à 0 €. Test de la charge utile Pennylane (négative, `exempt`).
- `npm run audit:quality` et `npx vite build`.
- Recette : un devis PAC et un devis poêle, du calcul jusqu'au PDF, à l'accord en ligne et à Pennylane.

## Ordre

1. Mise à jour du moteur MonsieurDPE validée et en ligne (Coup de pouce confirmé par le tableau du ministère).
2. Règles de la ligne négative et leurs tests.
3. Edge, fenêtre de calcul, réglage des délégataires.
4. Mise en service sur le oui d'Eric : secrets, edge `aides-calcul`, redéploiement de `devis-accord`, module ouvert.
