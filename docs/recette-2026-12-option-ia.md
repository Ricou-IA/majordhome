# Recette : l'option IA améliore les modules pris

- Adresse : https://app.arpet.ai, commit déployé `ad535587`.
- Règle : une fonction IA s'ouvre avec l'option IA **et** le module qu'elle améliore (`docs/regles/modules-offre.md`).
- Comptes : celui d'Eric, administrateur de Mayer Énergie (tout est ouvert) ; celui de l'entreprise « Recette Eric Pudebat »
  (CRM seul). Les modules s'ouvrent et se ferment dans la console Baikal.
- Légende : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).

## Déjà fait, vérifié le 2026-12-24

- Migration `20270106_1` appliquée : `module_ia_ouvert` demande Entretiens et l'option IA ; ouverte chez Mayer seule, comme avant.
- 14 edges déployées (13 à garde et `baikal-admin`), `verify_jwt` conforme, refus 401 sans jeton. Code relu en production et
  identique au dépôt pour `ia-notice`, `mailing-rediger`, `documents-repondre` et `baikal-admin`.
- Site prêt et servi sur `app.arpet.ai`, aucune erreur d'exécution. Tâche `documents-ingestion` en succès après la migration.

## Chez Mayer : rien ne doit avoir changé

- [ ] **C1. La rédaction assistée est toujours là.**
  Où : Mailing, « Nouvelle campagne » (ne rien envoyer).
  Saisir : une phrase dans « Ce que vous voulez dire », puis « Rédiger ».
  Attendu : un texte est proposé.
  Vérification : `majordhome.mailing_redaction_quotas`, une rédaction de plus ce jour pour Mayer.

- [ ] **C2. La Bibliothèque et la fenêtre des pannes sont toujours là.**
  Où : menu Bibliothèque, puis une fiche client avec un appareil, onglet des équipements.
  Saisir : ouvrir la page, puis « Trouver la pièce ou la panne » sur l'appareil, sans poser de question.
  Attendu : la page s'affiche avec « Demander à la documentation » ; la fenêtre s'ouvre.
  Vérification : rien (affichage seul).

## Avec l'entreprise « Recette Eric Pudebat »

- [ ] **C3. Option IA sans Entretiens : l'Assistant s'ouvre, pas la Bibliothèque.**
  Où : Baikal, modules de « Recette Eric Pudebat », puis Arpet avec le compte de cette entreprise.
  Saisir : ouvrir « Intelligence artificielle », laisser Entretiens fermé, recharger Arpet ; taper aussi `/bibliotheque` dans
  la barre d'adresse.
  Attendu : « Assistant » au menu, pas « Bibliothèque » ; l'adresse directe ramène à l'accueil.
  Vérification : `majordhome.org_modules_journal`, puis `module_ia_ouvert` faux pour cette entreprise.

- [ ] **C4. Entretiens ouvert en plus : la Bibliothèque apparaît.**
  Où : Baikal, puis Arpet, mêmes comptes.
  Saisir : ouvrir « Entretiens & Contrats », recharger Arpet.
  Attendu : « Bibliothèque » arrive au menu, avec Contrats, Entretiens et SAV.
  Vérification : `module_ia_ouvert` vrai pour cette entreprise.

- [ ] **C5. Communication sans option IA : le mail s'écrit à la main.**
  Où : Baikal, puis Arpet, Mailing, « Nouvelle campagne ».
  Saisir : ouvrir « Communication », fermer « Intelligence artificielle », recharger Arpet.
  Attendu : l'objet et le texte se saisissent, sans « Ce que vous voulez dire » ni bouton « Proposer ».
  Vérification : `majordhome.org_modules_journal`. Ensuite, refermer les trois modules : l'entreprise revient au CRM seul.
