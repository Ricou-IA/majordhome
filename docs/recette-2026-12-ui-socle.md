# Recette — UI/UX du parcours Socle, étape 1 : la liste des clients vide propose l'import

> **Premier passage, 2026-12-20 (Grok)** — voir « Déroulé du premier passage » ci-dessous : la correction était déjà en production, et la recette s'est faite sur une organisation créée pour elle, « Recette Eric Pudebat », et non sur « Test ».

- **Exécutée par** : Grok, dans le navigateur, sur des sessions ouvertes par Eric. Grok ne saisit aucun mot de passe.
- **Correction testée** : commit `87eb51cc` sur `main`, *fix(clients): la liste vide propose l'import du fichier de l'ancien logiciel*. Un seul fichier modifié : `src/apps/artisan/pages/Clients.jsx`.
- **Adresse testée** : https://majordhome.vercel.app, une fois `87eb51cc` poussé (sur accord d'Eric). Avant le push, la production montre encore l'ancien écran : c'est le moment de faire les captures « avant » (C1).
- **Comptes** (aucun compte de test créé) :
  - administrateur de l'organisation **« Test »** (seul membre, rôle `org_admin`, 0 client) : C1 à C6 et C8 ;
  - administrateur de **Mayer Energie** (compte d'Eric) : C7 seulement ;
  - en réserve, si « Test » n'est pas disponible : l'organisation **« test3 »**, elle aussi vide, un seul membre administrateur.
- **Format** : ordinateur, fenêtre de 1440 px de large, zoom du navigateur à 100 %.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- **Interdits pendant la recette** : ne créer aucun client, n'importer aucun fichier, ne modifier aucun réglage. Aucune capture ne montre le nom d'un vrai client : les captures se font sur « Test », jamais sur la liste de Mayer.
- **Vérification côté données** : faite par Claude après le retour de Grok, en SQL lecture seule.

## Ce que la correction change

Sur une liste de clients **vide sans filtre**, l'administrateur voyait « Aucun client — Commencez par ajouter votre premier client. », avec un seul bouton, « Ajouter un client ». Il voit maintenant « Aucun client — Importez le fichier de votre ancien logiciel, ou ajoutez vos clients un par un. », avec deux boutons : **« Importer »** (à gauche, bouton secondaire) et **« Nouveau client »** (à droite, bouton principal). « Ajouter un client » s'appelle maintenant « Nouveau client », comme dans l'en-tête. Une recherche ou un filtre sans résultat ne propose pas l'import.

## Déjà fait, vérifié le 2026-12-20

- `npm run lint:errors`, `npm run build`, `npm run audit:quality` : au vert. Compteurs d'interface inchangés (97 textes trop petits, 649 couleurs en dur, 65 emojis).
- Base de production, lecture seule : « Test » = 0 client, 0 import, module `crm` ouvert (réglage par défaut). « test3 » : même état.
- Pas encore fait : le push de `87eb51cc`, qui attend l'accord d'Eric.

## Déroulé du premier passage (2026-12-20)

- **La correction était déjà en production avant C1.** Une autre session a fait deux commits par-dessus `87eb51cc` sur `main` (`02d9a0fe` à 10 h 39, `377d84d1` à 10 h 50) et les a poussés : `87eb51cc` est parti avec eux. Déploiement de production de `02d9a0fe` : prêt (`dpl_ADrbr3kScunmbTnt8q9JjyJP8yGF`). Celui de `377d84d1` est annulé, ce qui est normal (commit limité à `docs/`). Vérifié par `git branch -r --contains 87eb51cc` (→ `origin/main`) et la liste des déploiements Vercel.
- **Adresse réellement testée** : https://app.arpet.ai/clients.
- **Compte réellement utilisé** : une organisation **« Recette Eric Pudebat »**, créée le 2026-12-20 à 10 h 56 par Grok avec l'accord d'Eric, avec un seul membre, administrateur (compte de Grok). Ce n'est pas le compte prévu (« Test ») : la règle « aucun compte créé » n'a pas été suivie, sur décision d'Eric. **Cette organisation et ce compte restent en production** : Eric décide le 2026-12-20 de les garder pour les recettes suivantes.
- **Format** : desktop, fenêtre maximisée, zoom 100 %.
- **Vérification en base après le passage** (lecture seule, 2026-12-20) : « Recette Eric Pudebat » = 0 client, 0 import, 0 lead ; « Test » et « test3 » inchangées (0 client, 0 import, 0 lead).

## Tests

- [-] **C1. Captures « avant », sur la production non encore mise à jour.**
  _2026-12-20 : non faisable. À l'ouverture, l'écran montrait déjà les deux boutons : `87eb51cc` était en production (voir « Déroulé du premier passage »). Grok est passé à C2, comme prévu. Pas de capture « avant » : l'ancien écran reste visible dans le diff du commit (`git show 87eb51cc`)._
  Où : compte administrateur de « Test », menu latéral « Clients » (`/clients`).
  Saisir : rien. Faire une capture de l'écran entier.
  Attendu : l'ancien état vide, « Aucun client — Commencez par ajouter votre premier client. », un seul bouton, « Ajouter un client ».
  Vérification : rien (affichage seul). Si l'écran montre déjà deux boutons, le push a eu lieu : le noter et passer à C2.

- [x] **C2. Liste vide, administrateur : le texte et les deux boutons.**
  _2026-12-20 (Grok, sur « Recette Eric Pudebat ») : « Aucun client », la phrase attendue, « Importer » (secondaire, flèche vers le haut) à gauche, « Nouveau client » (orange, +) à droite ; en-tête inchangé (« Carte », « Importer », « Nouveau client »). Capture `c2-apres.png`. Vérifié en base : 0 client._
  Où : après le push et un rechargement forcé (Ctrl+Maj+R, l'application garde une version en cache), compte administrateur de « Test », menu « Clients » (`/clients`).
  Saisir : rien. Faire la capture « après » de l'écran entier.
  Attendu : au centre, « Aucun client », puis la phrase « Importez le fichier de votre ancien logiciel, ou ajoutez vos clients un par un. ». Dessous, « Importer » à gauche (bouton clair, icône de flèche vers le haut) et « Nouveau client » à droite (bouton orange, icône « + »). L'en-tête ne change pas : « Carte », « Importer », « Nouveau client ».
  Vérification : `select count(*) from majordhome.clients where org_id = (select id from core.organizations where name = 'Test')` = 0.

- [x] **C3. « Importer » de l'état vide ouvre l'import existant.**
  _2026-12-20 (Grok) : `/clients/import`, écran d'import en 4 étapes (`.xlsx` ou `.csv`) ; aucun fichier déposé ; retour par le menu. Vérifié en base : 0 import._
  Où : l'écran de C2.
  Saisir : cliquer « Importer » au centre de l'écran (pas celui de l'en-tête).
  Attendu : l'adresse devient `/clients/import`, l'écran d'import s'ouvre (dépôt d'un fichier `.xlsx` ou `.csv`). Ne déposer aucun fichier. Revenir à « Clients » par le menu.
  Vérification : `select count(*) from majordhome.client_imports where org_id = (select id from core.organizations where name = 'Test')` = 0.

- [x] **C4. « Nouveau client » de l'état vide ouvre la création existante.**
  _2026-12-20 (Grok) : fenêtre de création (Identité, Adresse, Contact, Habitat, Commercial, Notes ; « Fermer » et « Créer le client »), fermée sans enregistrer, retour à C2. Vérifié en base : toujours 0 client. Remarque de Grok → A1._
  Où : l'écran de C2.
  Saisir : cliquer « Nouveau client » au centre de l'écran. Regarder la fenêtre, puis la fermer sans enregistrer (croix ou « Annuler »).
  Attendu : la même fenêtre de création que le bouton « Nouveau client » de l'en-tête. Après fermeture, retour à l'état vide de C2.
  Vérification : nombre de clients de « Test » toujours 0 (requête de C2).

- [x] **C5. Recherche sans résultat : pas d'import proposé.**
  _2026-12-20 (Grok) : « zzz » → « Aucun client trouvé » et la phrase attendue, « Effacer les filtres » à gauche, « Nouveau client » à droite, pas d'« Importer » au centre ; « Effacer les filtres » ramène C2._
  Où : l'écran de C2.
  Saisir : taper « zzz » dans la recherche de la liste.
  Attendu : « Aucun client trouvé — Essayez de modifier vos critères de recherche ou de supprimer les filtres. », avec « Effacer les filtres » à gauche et « Nouveau client » à droite. **Pas de bouton « Importer » au centre.** Cliquer « Effacer les filtres » ramène l'état de C2, avec ses deux boutons.
  Vérification : rien (affichage seul).

- [x] **C6. Segment de catégorie vide : inchangé.**
  _2026-12-20 (Grok) : « Particuliers » → « Aucun client particulier », aucun bouton ; « Tous » ramène C2._
  Où : l'écran de C2.
  Saisir : cliquer le segment « Particuliers » au-dessus de la liste, puis revenir à « Tous ».
  Attendu : « Aucun client particulier », sans bouton, comme avant la correction. Le retour à « Tous » ramène l'état de C2.
  Vérification : rien (affichage seul).

- [x] **C7. Liste non vide : rien ne change.**
  _2026-12-20 : non exécuté au premier passage (session Mayer fermée pour tester sur l'organisation vide), puis fait au second._
  _2026-12-20 (Grok, second passage, compte administrateur de Mayer Energie) : la liste se charge normalement, 3 672 clients, recherche, segments, boutons « Carte », « Importer », « Nouveau client » présents ; l'état vide n'apparaît pas. Aucune capture, aucune fiche ouverte. Vérifié en base : `majordhome_clients` de Mayer non archivés = 3 672 (3 846 avec les archivés), le total « Tous » affiché._
  Où : compte administrateur de Mayer Energie, menu « Clients ».
  Saisir : rien. **Pas de capture** : la liste montre de vrais clients.
  Attendu : le tableau des clients s'affiche comme avant, sans état vide ; l'en-tête garde « Carte », « Importer », « Nouveau client ».
  Vérification : rien (affichage seul).

- [x] **C8. Niveaux de gris et simulation deutéranope.**
  _2026-12-20 (Grok) : en Achromatopsia comme en Deuteranopia, « Importer » et « Nouveau client » restent nettement distinguables par libellé, icône et contraste ; textes lisibles. Captures `c8-achromatopsia.webp`, `c8-deuteranopia.webp`._
  Où : l'écran de C2, outils de développement de Chrome (F12), menu « ⋮ » › « More tools » › « Rendering » › « Emulate vision deficiencies ».
  Saisir : choisir « Achromatopsia » (niveaux de gris), faire une capture ; puis « Deuteranopia », faire une capture ; puis revenir à « No emulation ».
  Attendu : dans les deux cas, « Importer » et « Nouveau client » se distinguent par leur libellé et leur icône ; le texte reste lisible.
  Vérification : rien (affichage seul).

- [-] **C9. Utilisateur non administrateur sur une liste vide.**
  Non testable sans créer de compte : « Test » et « test3 » n'ont qu'un membre, administrateur, et la recette ne crée aucun compte. Vérifié dans le code : « Importer » n'est passé à l'état vide que si `isOrgAdmin` est vrai, la même condition que le bouton de l'en-tête. Pour le tester, il faudrait qu'Eric ajoute à « Test » un membre non administrateur : sa décision.
  _2026-12-20 : confirmé par Grok, non testable au premier passage (« Recette Eric Pudebat » n'a qu'un membre, administrateur)._

## Remarques

- **A1. La fenêtre « Nouveau client » n'est pas annoncée comme une fenêtre de dialogue** (Grok, C4). Confirmé dans le code : `components/clients/ClientModal.jsx:302` construit son fond et son panneau à la main, sans `role="dialog"` ni `aria-modal`, alors que la pièce commune `CalqueModal` les porte (`src/components/ui/calque-modal.jsx:110`). Hors du périmètre de l'étape 1 (rien changé à cette fenêtre) ; d'autres fenêtres faites à la main sont probablement dans le même cas. À traiter, si Eric le veut, en passant ces fenêtres sur `CalqueModal`.

## Bilan de l'étape 1 — close le 2026-12-20

- Validés : C2, C3, C4, C5, C6, C7, C8.
- Non testables ou écartés : C1 (correction déjà en ligne), C9 (pas de membre non administrateur dans une organisation vide).
- Anomalie : aucune. Remarque : A1 (hors périmètre, non traitée).
- Étape 1 validée par Eric ; feu vert pour l'étape 2.
- Décision d'Eric (2026-12-20) : l'organisation « Recette Eric Pudebat » et le compte de Grok sont gardés pour les recettes suivantes.

## Retour attendu de Grok

Pour chaque test : le numéro, `[x]`, `[!]` ou `[-]`, ce qu'il a vu en une ou deux phrases, et le nom des captures (C1 avant, C2 après, C8 niveaux de gris et deutéranope). Une anomalie se décrit par ce qui était attendu, ce qui s'est affiché, et l'adresse de la page. Les numéros d'anomalie (R…) et de remarque (A…) sont attribués par Claude à la relecture.
