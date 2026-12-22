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

---

# Étape 2 : types de RDV en clair, consigne de pose visible

- **Correction testée** : commit `af2381a9` sur `main`, *fix(planning): types de RDV en clair et consigne de pose au-dessus de la grille*. Fichiers : `src/shared/services/appointments.service.js` (libellés), `components/planning/scheduling/DayResourceGrid.jsx` (consigne et légende).
- **Adresse** : https://app.arpet.ai, une fois `af2381a9` poussé (sur accord d'Eric). **Avant le push**, la production montre encore l'ancien écran : C10 se fait à ce moment-là.
- **Comptes** : administrateur de **« Recette Eric Pudebat »** (une ressource de planning : le compte de Grok ; aucun RDV) pour C10 à C13 ; administrateur de **Mayer Energie** pour C14 et C15, **sans capture qui montre un nom de client**.
- **Interdits** : n'enregistrer aucun RDV (fermer chaque fenêtre sans valider), ne rien modifier sur Mayer.

## Ce que la correction change

- Libellés des types : « Visite Technique R1 » → **« Visite technique (1er RDV) »** ; « RDV Bouclage R2 » → **« 2e RDV commercial (sur un lead existant) »**. Libellés courts des vignettes du planning : « VT R1 » → **« Visite »**, « R2 » → **« 2e RDV »**. Les valeurs en base (`rdv_technical`, `rdv_closing`) ne changent pas ; la recherche limitée aux leads existants pour le 2e RDV non plus.
- Grille de pose de la fenêtre « Nouveau RDV » : la consigne quitte la fin de la légende (petit italique gris) et devient une phrase en texte normal **au-dessus de la grille**. Elle dépend du type :
  - Visite technique : « Cliquez dans la colonne d'une personne, à l'heure du début : le créneau de 1 h est posé. »
  - Congés : « Cliquez sur une personne pour poser sa journée, ou glissez dans sa colonne pour une partie de journée. »
  - 2e RDV, SAV, Autre (et Entretien sans contrat) : « Cliquez et glissez vers le bas dans la colonne d'une personne pour poser le créneau. »
  - Suivie de « Glissez un RDV existant pour le déplacer. » quand la grille le permet.
- La légende, sous la grille, ne garde que les trois couleurs avec leur libellé : « Créneau à planifier », « Occupé », « Chevauchement (bande à droite d'un RDV) ».
- Effet de bord voulu : l'objet automatique d'un **nouveau** RDV reprend le nouveau libellé (« Visite technique (1er RDV) — Nom Prénom »). Les RDV existants gardent leur objet et leur type.

## Déjà fait, vérifié le 2026-12-20

- `npm run lint:errors`, `npm run build`, `npm run audit:quality` : au vert (2 606 tests et suites suivantes, 0 échec) ; compteurs d'interface inchangés.
- Base, lecture seule : « Recette Eric Pudebat » = 1 ressource de planning, 0 RDV. Mayer : 35 visites techniques entre J-14 et J+14, **aucun 2e RDV commercial** entre J-30 et J+30 (la vignette « 2e RDV » ne pourra probablement pas être vue sur des RDV existants).
- Push de `af2381a9` : fait le 2026-12-20, emporté sur `main` par `91f2b1d5` (11 h 39).

## Tests

- [x] **C10. Captures « avant », sur la production non encore mise à jour.**
  Où : compte de « Recette Eric Pudebat », menu « Planning », bouton « Nouveau RDV » (ou menu « Créer » › RDV).
  Saisir : ouvrir la liste « Type de RDV », capture ; choisir « Visite Technique R1 », capture de la grille et de sa légende. Fermer sans enregistrer.
  Attendu : les anciens libellés « Visite Technique R1 » et « RDV Bouclage R2 » ; la consigne en petit italique en fin de légende.
  Vérification : rien (affichage seul). Si les nouveaux libellés sont déjà là, le push a eu lieu : le noter, passer à C11.
  _2026-12-20 (Grok, sur « Recette Eric Pudebat ») : avant le push, la liste montrait « Visite Technique R1 » et « RDV Bouclage R2 », avec la petite légende sous la grille. Fermé sans enregistrer. Captures `c10-avant-types.webp`, `c10-avant-grille.webp`._

- [x] **C11. Types de RDV en clair dans « Nouveau RDV ».**
  Où : après le push et un rechargement forcé (Ctrl+Maj+R), même compte, Planning › « Nouveau RDV ».
  Saisir : ouvrir la liste « Type de RDV », capture « après ». Fermer sans enregistrer.
  Attendu : « Visite technique (1er RDV) », « 2e RDV commercial (sur un lead existant) », « Entretien », « SAV », « Congés », « Autre ». Ni « R1 », ni « R2 », ni « Bouclage » nulle part dans la fenêtre.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : après rechargement forcé, les 6 libellés attendus ; aucun « R1 », « R2 » ni « Bouclage ». Capture `c11-apres-types.webp`._

- [x] **C12. Consigne de pose au-dessus de la grille, selon le type.**
  Où : Planning › « Nouveau RDV », même compte.
  Saisir : choisir successivement « Visite technique (1er RDV) », « Congés », « SAV » ; à chaque fois, lire la phrase au-dessus de la grille (sous le jour affiché, au-dessus des colonnes de personnes). Capture pour « Visite technique ». **Ne poser aucun créneau, ou fermer sans enregistrer si un créneau a été posé.**
  Attendu : les trois phrases de « Ce que la correction change », en texte normal (ni italique, ni gris pâle), lisibles sans zoom. Sous la grille, la légende ne montre plus que les trois couleurs avec leur libellé, sans consigne.
  Vérification : `select count(*) from majordhome.appointments where org_id = (select id from majordhome.organizations where core_org_id = (select id from core.organizations where name = 'Recette Eric Pudebat'))` = 0.
  _2026-12-20 (Grok) : consigne en texte normal au-dessus de la grille pour « Visite technique (1er RDV) », « Congés » et « 2e RDV commercial » ; légende réduite aux 3 couleurs. Sur « Recette Eric Pudebat », « SAV » n'affiche pas de grille (« Aucun membre assignable », « Choisissez la fiche du client pour ouvrir la demande SAV ») : la 3e consigne a été vue sur « 2e RDV commercial », qui porte la même phrase. Capture `c12-apres-visite.webp`. Vérifié en base (production, lecture seule) : 0 RDV dans « Recette Eric Pudebat »._

- [x] **C13. 2e RDV : le comportement de la recherche n'a pas changé.**
  Où : Planning › « Nouveau RDV », même compte.
  Saisir : choisir « 2e RDV commercial (sur un lead existant) ». Regarder le champ de recherche du client. Fermer sans enregistrer.
  Attendu : comme avant la correction, la recherche ne propose que des leads existants (texte d'aide « Rechercher une carte du pipeline… ») ; l'organisation n'ayant aucun lead, aucune carte proposée, et pas de saisie libre d'un client.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : placeholder « Rechercher une carte du pipeline… », aucune carte proposée (organisation vide), pas de saisie libre._

- [x] **C14. Les RDV existants gardent leur type et affichent le nouveau libellé.**
  Où : compte administrateur de Mayer Energie, Planning, vue Semaine, semaine en cours ou précédente (35 visites techniques entre J-14 et J+14).
  Saisir : repérer une visite technique sur le calendrier ; lire sa vignette ; l'ouvrir et lire son type ; fermer sans rien changer. **Pas de capture de la vignette ni de la fenêtre** (nom du client visible).
  Attendu : vignette courte « Visite » (au lieu de « VT R1 ») ou libellé complet « Visite technique (1er RDV) » selon la place ; dans la fenêtre, type « Visite technique (1er RDV) ». L'objet du RDV, écrit à sa création, peut encore porter « Visite Technique R1 — … » : c'est attendu (texte enregistré, pas recalculé).
  Vérification : lecture seule après le retour — le RDV ouvert garde `appointment_type = 'rdv_technical'` et son `updated_at` n'a pas bougé.
  _2026-12-20 (Grok, Mayer Energie, semaine du 21 au 25 décembre) : vignettes « Visite » ou « Visite technique (1er RDV) » selon la largeur ; infobulle et fenêtre « Modifier le RDV » sur « Visite technique (1er RDV) » ; ancien objet « Visite Technique R1 — … » conservé. Fermé sans enregistrer, sans capture. Vérifié en base (production, lecture seule) : les 8 visites techniques de la semaine sont toujours `rdv_technical`, dernière modification le 2026-12-18 ; aucun RDV de Mayer modifié depuis le push._

- [x] **C15. Filtre « Type » du planning.**
  Où : compte Mayer, Planning, barre des filtres : bouton de nature « Commercial », puis liste « Type ».
  Saisir : ouvrir la liste des types ; capture de la liste seule (pas de nom de client). Ne pas laisser de filtre posé.
  Attendu : « Visite technique (1er RDV) » et « 2e RDV commercial (sur un lead existant) » dans la liste ; plus de « R1 » / « R2 ». « RDV Commercial » (ancien type, plus proposé à la création) peut encore y figurer : voir A2.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok, Mayer) : « Tous les types », « RDV Commercial », « Visite technique (1er RDV) », « 2e RDV commercial (sur un lead existant) », « Congés », « Autre » ; ni « R1 » ni « R2 ». « RDV Commercial » encore présent : voir A2. Filtres remis sur « Tout »._

- [x] **C16. Niveaux de gris et simulation deutéranope.**
  Où : l'écran de C12 (type « Visite technique »), outils de Chrome › Rendering › « Emulate vision deficiencies ».
  Saisir : « Achromatopsia » puis « Deuteranopia », capture à chaque fois ; revenir à « No emulation ».
  Attendu : la consigne et les trois libellés de la légende restent lisibles ; les trois couleurs de la légende se comprennent par leur libellé.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : en Achromatopsia et Deuteranopia, la consigne et les 3 libellés de la légende restent lisibles ; émulation remise à « No emulation ». Captures `c16-achromatopsia.webp`, `c16-deuteranopia.webp`._

## Remarques connues avant la recette

- **A2. « RDV Commercial » reste à côté de « 2e RDV commercial ».** L'ancien type `rdv_agency` (« RDV Commercial », un 1er RDV en agence) n'est plus proposé à la création mais s'affiche encore pour les anciens RDV et dans le filtre des types. Libellé non touché (hors brief) ; à renommer si Eric le veut, par exemple « RDV en agence (1er RDV) ».
- **A3. Changer le type d'un ancien RDV ne recalcule plus son objet.** Quand l'administrateur change le type d'un RDV en édition, l'objet automatique n'est recalculé que s'il commence par le libellé du type actuel. Un RDV créé avant la correction porte « Visite Technique R1 — … » : son objet restera tel quel s'il est retypé. Cas rare (administrateur seul), aucun RDV modifié par la correction.
- **A4. La légende de la grille reste en texte de 10 px**, sous le minimum de 11 px des conventions (dette déjà comptée par `audit-ui`) ; non changé ici pour rester dans le périmètre.

## Retour attendu de Grok

Pour chaque test : le numéro, `[x]`, `[!]` ou `[-]`, ce qu'il a vu en une ou deux phrases, et le nom des captures (C1 avant, C2 après, C8 niveaux de gris et deutéranope). Une anomalie se décrit par ce qui était attendu, ce qui s'est affiché, et l'adresse de la page. Les numéros d'anomalie (R…) et de remarque (A…) sont attribués par Claude à la relecture.

# Étape 3 : le catalogue dans le menu, un seul nom

- **Correction testée** : commit `f1b5b9bc` sur `main`, *feat(catalogue): entrée « Catalogue » au menu, tuiles doublons retirées des Paramètres*. Fichiers principaux : `src/layouts/AppLayout.jsx` (menu), `src/lib/modules.js` (tuiles), `src/apps/artisan/routes.jsx` (adresse `/catalogue`), `pages/settings/catalogue/ArticlesPage.jsx` (page), `pages/settings/SupplierManagement.jsx` (fil d'Ariane), `components/devis/CreateDevisModal.jsx` (panneau du devis).
- **Adresse** : https://app.arpet.ai, une fois `f1b5b9bc` poussé (sur accord d'Eric). **Avant le push**, la production montre encore l'ancien écran : C17 se fait à ce moment-là. ⚠️ Si une autre session pousse `main` entre-temps, `f1b5b9bc` part avec elle (vécu à l'étape 1) : le noter et passer à C18.
- **Comptes** : administrateur de **« Recette Eric Pudebat »** (aucun article, aucun fournisseur, aucun devis) pour C17 à C24 ; administrateur de **Mayer Energie** pour C25 et C26, **sans capture qui montre un nom de client**.
- **Format** : ordinateur, fenêtre de 1440 px de large, zoom à 100 % (le panneau de droite du devis n'existe qu'à partir de 1280 px).
- **Interdits** : ne créer aucun article, aucun fournisseur, aucun devis, n'importer aucun fichier ; fermer chaque fenêtre sans enregistrer ; ne rien modifier sur Mayer.

## Ce que la correction change

- **Menu latéral** : nouvelle entrée **« Catalogue »** (icône de cartons), dans le groupe « Clients & ventes », juste sous « Devis ». Elle ouvre la liste des articles (la base du devis) à l'adresse `/catalogue`. Elle n'apparaît que pour un rôle qui peut modifier les articles (administrateur et responsable d'équipe par défaut ; ni commercial, ni technicien). La recherche (Ctrl K ou bouton « Rechercher ») la trouve par « catalogue » et par son ancien nom « articles ».
- **Paramètres** : les tuiles **« Fournisseurs & catalogue »** et **« Base articles »** disparaissent (une seule entrée pour un même usage). Le responsable d'équipe, qui n'avait que ces deux tuiles, n'a plus de lien « Paramètres » en pied de menu.
- **Page Catalogue** : titre « Catalogue » (au lieu d'« Articles »), plus de fil d'Ariane « Paramètres / … ». Le lien « ← Fournisseurs » devient un bouton **« Fournisseurs »**. « Importer » (administrateur seul) ouvre `/catalogue/import`, dont le lien de retour s'appelle « Retour au catalogue ».
- **Catalogue vide, sans filtre** : au lieu de « Aucun article pour ces filtres », la page dit **« Aucun article dans le catalogue »**, « Importez votre base d'articles ou créez votre premier article. », avec **« Importer »** (secondaire, administrateur seul) et **« Nouvel article »** (principal). Une recherche ou un filtre sans résultat garde « Aucun article pour ces filtres ».
- **Fournisseurs** : fil d'Ariane « Catalogue / Fournisseurs » (au lieu de « Paramètres / Fournisseurs ») ; le lien « Voir les articles » devient « Voir le catalogue ».
- **Anciennes adresses** : `/settings/suppliers/articles` renvoie vers `/catalogue` (avec `?item=` gardé) et `/settings/suppliers/articles/import` vers `/catalogue/import`.
- **Devis** : dans la saisie d'un devis, le choix du panneau de droite « Aperçu / Bibliothèque » devient **« Aperçu / Catalogue »**. La Bibliothèque (documents techniques) garde son nom dans le menu.

## Déjà fait, vérifié le 2026-12-20

- `npm run lint:errors`, `npm run build`, `npm run audit:quality` : au vert (2 606 + 167 + 148 + 469 + 102 tests, 0 échec ; aucun fichier orphelin ; registre des droits OK) ; compteurs d'interface inchangés (97 textes trop petits, 649 couleurs en dur, 65 emojis).
- Base de production, lecture seule (2026-12-20, 14 h 47) : « Recette Eric Pudebat » = 0 article, 0 fournisseur, 0 devis. Mayer = 34 521 articles (dernière modification le 2026-12-19 à 5 h, tâche de nuit), 13 fournisseurs (dernière modification le 2026-12-20 à 5 h, tâche de nuit), 94 devis (dernière modification le 2026-12-16).
- Push de `f1b5b9bc` : fait le 2026-12-20 sur accord d'Eric (`origin/main` = `f1b5b9bc`).

## Tests

- [x] **C17. Captures « avant », sur la production non encore mise à jour.**
  Où : compte de « Recette Eric Pudebat ».
  Saisir : (a) menu latéral entier, capture ; (b) « Paramètres », capture du groupe « Socle » ; (c) tuile « Base articles », capture de la page vide ; (d) sur Mayer, un devis existant ouvert en modification, capture du **seul panneau de droite** avec le choix « Aperçu / Bibliothèque », puis fermer sans enregistrer.
  Attendu : pas d'entrée « Catalogue » au menu ; tuiles « Fournisseurs & catalogue » et « Base articles » dans le Socle ; page « Articles » avec « Paramètres / Articles » et « Aucun article pour ces filtres » ; panneau « Aperçu / Bibliothèque ».
  Vérification : rien (affichage seul). Si « Catalogue » est déjà au menu, le push a eu lieu : le noter, passer à C18.
  _2026-12-20 (Grok, « Recette Eric Pudebat », avant le push) : menu sans « Catalogue » ; Socle avec « Fournisseurs & catalogue » et « Base articles » ; `/settings/suppliers/articles` affichait « Aucun article pour ces filtres ». Captures `c17-avant-menu.webp`, `c17-avant-parametres.webp`, `c17-avant-articles-vide.webp` (la capture d du panneau du devis n'a pas été prise ; C25 a vérifié l'« après »)._

- [x] **C18. Entrée « Catalogue » au menu latéral.**
  Où : après le push et un rechargement forcé (Ctrl+Maj+R), même compte.
  Saisir : regarder le groupe « Clients & ventes » ; cliquer sur « Catalogue » ; replier le menu (icônes seules) et survoler l'icône ; redéplier.
  Attendu : « Catalogue » sous « Devis » ; le clic ouvre `/catalogue` ; seule l'entrée « Catalogue » est surlignée (pas « Paramètres ») ; menu replié : l'icône porte l'infobulle « Catalogue ». Capture `c18-menu.webp`.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : « Catalogue » sous « Devis » dans « Clients & ventes », ouvre `/catalogue`, seul « Catalogue » surligné ; menu replié : infobulle « Catalogue ». Capture `c18-apres-menu-catalogue.webp`._

- [x] **C19. La recherche trouve le catalogue.**
  Où : même compte, bouton « Rechercher » du menu (ou Ctrl K).
  Saisir : « catalogue », puis « articles ». Choisir le résultat la seconde fois.
  Attendu : « Catalogue » proposé dans les pages pour les deux saisies ; le choix ouvre `/catalogue`.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : « catalogue » et « articles » donnent Pages › « Catalogue »._

- [x] **C20. Page Catalogue vide : titre, boutons, état vide.**
  Où : `/catalogue`, même compte.
  Saisir : lire l'en-tête et la liste, capture. Cliquer « Importer » de l'état vide, lire la page, revenir par « Retour au catalogue ». Cliquer « Nouvel article » de l'état vide, regarder le formulaire, **l'annuler sans enregistrer**.
  Attendu : titre « Catalogue », pas de fil d'Ariane « Paramètres / … » ; en haut, bouton « Fournisseurs » à gauche, « Importer », « Article de stock depuis mes achats » et « Nouvel article » à droite ; dans la liste, « Aucun article dans le catalogue », la phrase « Importez votre base d'articles ou créez votre premier article. », « Importer » (secondaire) à gauche et « Nouvel article » (principal, orange) à droite. « Importer » ouvre `/catalogue/import`. Capture `c20-catalogue-vide.webp`.
  Vérification : 0 article et 0 import d'articles dans « Recette Eric Pudebat » (Claude, lecture seule).
  _2026-12-20 (Grok) : titre « Catalogue » sans fil d'Ariane, les 4 boutons attendus ; état vide « Aucun article dans le catalogue » ; « Importer » ouvre `/catalogue/import`, « ← Retour au catalogue » ramène ; « Nouvel article » ouvre le formulaire, annulé. Le pied du formulaire cite encore « (Paramètres → Fournisseurs → Articles) » : voir R1. Capture `c20-apres-catalogue-vide.webp`. En plus : Achromatopsia et Deuteranopia lisibles, émulation remise à « No emulation » (captures `c20-achromatopsia.webp`, `c20-deuteranopia.webp`). Vérifié en base (production, lecture seule) : 0 article dans « Recette Eric Pudebat »._

- [x] **C21. Une recherche sans résultat ne propose rien.**
  Où : `/catalogue`, même compte.
  Saisir : « zzz » dans la recherche ; puis effacer, choisir une catégorie (par ex. « Poêle »), puis la remettre sur « Toutes les catégories ».
  Attendu : avec « zzz » ou la catégorie, « Aucun article pour ces filtres », sans bouton ; une fois les filtres retirés, l'état vide de C20 revient.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : « zzz » → « Aucun article pour ces filtres », sans bouton ; effacer rétablit l'état vide de C20._

- [x] **C22. Fournisseurs atteints depuis le Catalogue, et retour.**
  Où : `/catalogue`, même compte.
  Saisir : cliquer « Fournisseurs » ; lire le fil d'Ariane et les liens sous le titre ; cliquer « Voir le catalogue ». Ne créer aucun fournisseur.
  Attendu : page « Fournisseurs » (`/settings/suppliers`), fil d'Ariane « Catalogue / Fournisseurs » (« Catalogue » cliquable) ; lien « Voir le catalogue » (au lieu de « Voir les articles ») qui ramène sur `/catalogue`. Capture `c22-fournisseurs.webp`.
  Vérification : 0 fournisseur dans « Recette Eric Pudebat » (Claude, lecture seule).
  _2026-12-20 (Grok) : `/settings/suppliers`, fil d'Ariane « Catalogue / Fournisseurs », « Voir le catalogue » ramène sur `/catalogue` ; « Paramètres » surligné, conforme à A6. Vérifié en base : 0 fournisseur dans « Recette Eric Pudebat »._

- [x] **C23. Paramètres sans les deux tuiles.**
  Où : « Paramètres » (pied du menu), même compte.
  Saisir : lire le groupe « Socle », capture ; taper « fournisseur » puis « articles » dans la recherche des réglages.
  Attendu : plus de « Fournisseurs & catalogue » ni de « Base articles » ; les autres tuiles du Socle inchangées (Entreprise, Administration utilisateurs, Mon activité, Pennylane, Devis…). La recherche des réglages ne trouve plus ces deux tuiles : c'est attendu, le catalogue est au menu. Capture `c23-parametres.webp`.
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : Socle sans les 2 tuiles ; restent Entreprise, Administration utilisateurs, Mon activité, Pennylane, Devis. Capture `c23-apres-parametres.webp`._

- [x] **C24. Anciennes adresses renvoyées vers le Catalogue.**
  Où : barre d'adresse, même compte.
  Saisir : https://app.arpet.ai/settings/suppliers/articles, puis https://app.arpet.ai/settings/suppliers/articles/import.
  Attendu : arrivée sur `/catalogue`, puis sur `/catalogue/import` (l'adresse affichée change).
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : les deux anciennes adresses mènent à `/catalogue` et `/catalogue/import`._

- [x] **C25. Devis : le panneau s'appelle « Catalogue ».**
  Où : compte Mayer, « Devis », un devis existant ouvert en modification (comme en C17 d).
  Saisir : dans le panneau de droite, choisir « Catalogue » ; lire le titre du panneau ; revenir sur « Aperçu ». Capture du **seul panneau de droite** (articles, pas de nom de client). **Fermer sans enregistrer.**
  Attendu : choix « Aperçu / Catalogue » ; « Catalogue » affiche les articles du chapitre actif (« Ajouter à « … » »), comme l'ancien « Bibliothèque ». Si aucun chapitre n'a de famille, le message dit « Choisissez d'abord une famille : le catalogue ajoute dans un chapitre. ». Dans le menu, « Bibliothèque » (documents) garde son nom. Capture `c25-devis-catalogue.webp`.
  Vérification : aucun devis de Mayer modifié pendant la recette (Claude, lecture seule ; dernière modification connue le 2026-12-16).
  _2026-12-20 (Grok, Mayer) : panneau de droite « Aperçu / Catalogue », « Bibliothèque » n'apparaît plus ; fermé sans enregistrer, sans capture. Vérifié en base : 94 devis, dernière modification le 2026-12-16 (inchangé) ; 0 devis dans « Recette Eric Pudebat »._

- [x] **C26. Mayer : le Catalogue plein s'affiche comme avant.**
  Où : compte Mayer, menu « Catalogue ».
  Saisir : lire le compteur d'articles et la première page ; ouvrir une fiche article puis la fermer sans rien changer. Pas de capture nécessaire (aucun nom de client, mais inutile).
  Attendu : titre « Catalogue », environ 34 500 articles moins les pièces détachées masquées, la liste et la fiche comme avant ; pas d'état vide.
  Vérification : aucun article ni fournisseur de Mayer modifié pendant la recette, hors tâches de nuit (Claude, lecture seule).
  _2026-12-20 (Grok, Mayer) : « 22 352 articles », page 1 / 448, pièces détachées masquées, liste normale ; sans capture. Vérifié en base : 34 521 articles, dont 11 fusionnés et 11 inactifs (non listés) ; parmi les 34 499 listables, 12 147 pièces détachées et **22 352 hors pièces : le compteur affiché est exact**. Aucun article modifié depuis le début de la recette (dernière modification le 2026-12-19, tâche de nuit) ; 13 fournisseurs, dernière modification le 2026-12-20 à 5 h (tâche de nuit, avant la recette)._

## Remarques connues avant la recette

- **A5. Le responsable d'équipe perd le lien « Paramètres ».** Il n'y avait que les deux tuiles retirées ; il garde le catalogue et les fournisseurs par le menu. Taper `/settings` le renvoie à l'accueil (garde de la route ramenée à `settings.view`). Non testable sur « Recette Eric Pudebat » (un seul membre, administrateur).
- **A6. « Fournisseurs » et « Associer les catalogues » restent sous `/settings/...`.** Sur ces pages, c'est « Paramètres » qui est surligné au menu, pas « Catalogue ». Les déplacer sous `/catalogue` est possible plus tard ; hors périmètre ici.
- **A7. Un catalogue fait seulement de pièces détachées** afficherait l'état vide « Aucun article dans le catalogue » (les pièces sont masquées par défaut). Cas théorique : aucune organisation dans ce cas.
- **R1. Trois textes visibles citent encore l'ancien chemin « Paramètres → Fournisseurs → Articles »** (relevé par Grok en C20) : pied du formulaire « Nouvel article » (`components/devis/DevisCreateArticleForm.jsx:58`), aide du catalogue du devis quand il est vide (`components/devis/DevisProductPicker.jsx:222`), avertissement de la climatisation (`apps/clim/components/ResultatPanel.jsx:81`, « Paramètres → Fournisseurs »). Mineur, non bloquant ; correction proposée : « depuis le Catalogue ». Pas encore corrigé.
- **A8. La copie `supabase/functions/_shared/modules.js`** est régénérée (tuiles retirées). Une dizaine d'edges l'embarquent (`baikal-admin`, `assistant-base`, `ia-notice`…) pour savoir si un module est ouvert ; aucune ne lit les tuiles : pas de redéploiement nécessaire.

## Retour attendu de Grok (étape 3)

Pour chaque test : le numéro, `[x]`, `[!]` ou `[-]`, ce qu'il a vu en une ou deux phrases, et le nom des captures (C17 « avant » : `c17-avant-menu.webp`, `c17-avant-parametres.webp`, `c17-avant-articles.webp`, `c17-avant-devis.webp` ; puis celles nommées dans chaque test). Une anomalie se décrit par ce qui était attendu, ce qui s'est affiché, et l'adresse de la page.

# R1 et étape 4 : aides du Catalogue, « Nouveau devis » sans jargon de lead

- **Corrections testées** (sur `main`) :
  - `b958e3bf`, *fix(catalogue): les aides renvoient au Catalogue, plus à « Paramètres → Fournisseurs »* (R1) : `components/devis/DevisCreateArticleForm.jsx`, `components/devis/DevisProductPicker.jsx`, `apps/clim/components/ResultatPanel.jsx` ;
  - `24b9cf1b`, *fix(devis): « Nouveau devis » parle du client, plus du lead technique* (étape 4) : `components/devis/NouveauDevisRapideModal.jsx`, `components/shared/DuplicateLeadDialog.jsx`, et les libellés du bouton de l'alerte dans `devis/CreateLeadFromQuoteModal.jsx`, `pipeline/LeadModal.jsx`, `planning/EventModal.jsx`.
- **Adresse** : https://app.arpet.ai, une fois les deux commits poussés (sur accord d'Eric). **Avant le push** : C27 (captures « avant »). ⚠️ Si une autre session pousse `main` entre-temps, les commits partent avec elle : le noter et passer à C28.
- **Comptes** : administrateur de **« Recette Eric Pudebat »** (0 client, 0 lead, 0 devis) pour C27 à C30 ; administrateur de **Mayer Energie** pour C31 et C32, **uniquement avec le client d'essai `CLI-20544`**. On ne choisit, on n'ouvre et on ne capture jamais un vrai client de Mayer.
- **Format** : ordinateur, fenêtre de 1440 px de large, zoom à 100 %.
- **Interdits** : **ne jamais cliquer « Continuer vers le devis »** (il crée le lead) ; fermer par « Annuler » ou la croix ; aucun article, client, lead ni devis créé ; ne rien modifier sur Mayer.

## Ce que les corrections changent

- **R1** : trois aides citaient encore l'ancien chemin. Elles disent maintenant :
  - formulaire « Nouvel article » (Catalogue et devis) : « Les références fournisseur se rattachent ensuite depuis la fiche article, dans le Catalogue. » ;
  - catalogue du devis, filtre du matériel stocké vide : « Regroupez vos achats par type depuis le Catalogue (« Article de stock depuis mes achats »). » ;
  - écran Climatisation, articles sans prix : « … sans prix de vente : à renseigner depuis le Catalogue, ou directement sur le devis. »
- **Étape 4, fenêtre « Nouveau devis »** (même parcours : le client, puis la fenêtre du devis ; le lead naît toujours en « Nouveau » au pipeline) :
  - sous-titre : « Choisissez le client du devis, ou saisissez-le s'il est nouveau. » (plus de « Le lead est créé en « Nouveau », puis le devis s'ouvre. ») ;
  - confirmation après « Continuer vers le devis » : « Client noté, le devis s'ouvre » (au lieu de « Lead créé en « Nouveau » ») ;
  - **client existant choisi** : les champs Nom, Prénom, Téléphone, E-mail, Adresse, Code postal, Ville (avant : grisés) disparaissent ; restent la fiche choisie (« Client lié », nom, numéro, ville) et une ligne avec ses coordonnées (adresse · code postal ville · téléphone · e-mail). « Délier » fait revenir les champs vides ;
  - Commercial, Source, Projet : inchangés.
- **Alerte de doublon** (Nouveau devis, fiche lead, RDV du planning, devis à rattacher) : titre « Ce lead existe déjà » / « Ces leads existent déjà » (avant : « prospect ») ; texte « Un lead correspond aux informations saisies : en créer un second éclate le suivi (RDV et devis répartis sur deux leads). » (avant : « carte du pipeline ») ; boutons « Faire le devis sur ce lead », « Ouvrir ce lead », « Lier le RDV à ce lead », « Rattacher le devis à ce lead » (avant : « … cette carte »). « Retour » et « Créer quand même » inchangés.

## Déjà fait, vérifié le 2026-12-20

- `npm run lint:errors`, `npm run build`, `npm run audit:quality` : au vert (2 606 + 167 + 148 + 469 + 102 tests, 0 échec ; aucun fichier orphelin ; registre des droits OK) ; compteurs d'interface inchangés (97 · 649 · 0 · 65).
- Base de production, lecture seule (2026-12-20, 15 h 22) : « Recette Eric Pudebat » = 0 client, 0 lead, 0 devis. Client d'essai `CLI-20544` (Mayer, Gaillac) : nom, téléphone et e-mail renseignés, **0 lead, 0 devis**, fiche modifiée pour la dernière fois le 2026-12-12. Mayer : 757 leads, dernier créé le 2026-12-18.
- Push de `b958e3bf` et `24b9cf1b` : fait le 2026-12-20 sur accord d'Eric (`origin/main` = `24b9cf1b`).

## Tests

- [x] **C27. Captures « avant », sur la production non encore mise à jour.**
  Où : compte de « Recette Eric Pudebat », menu « Devis », bouton « Nouveau devis » (ou menu « Créer » › Nouveau devis).
  Saisir : capture de la fenêtre vide (sous-titre lisible) ; puis menu « Catalogue », « Nouvel article » de l'état vide, capture du pied du formulaire ; annuler, fermer.
  Attendu : sous-titre « Le client d'abord : cherchez-le, ou saisissez-le s'il est nouveau. Le lead est créé en « Nouveau », puis le devis s'ouvre. » ; pied du formulaire « (Paramètres → Fournisseurs → Articles) ». Captures `c27-avant-nouveau-devis.webp`, `c27-avant-nouvel-article.webp`.
  Vérification : rien (affichage seul). Si le nouveau sous-titre est déjà là, le push a eu lieu : le noter, passer à C28.
  _2026-12-20 (Grok, « Recette Eric Pudebat », avant le push) : ancien sous-titre « Le client d'abord… Le lead est créé en « Nouveau », puis le devis s'ouvre. » et pied « Nouvel article » avec « (Paramètres → Fournisseurs → Articles) » ; fermés par « Annuler ». Captures `c27-avant-nouveau-devis.webp`, `c27-avant-nouvel-article.webp`._

- [x] **C28. « Nouveau devis » : sous-titre et champs d'un nouveau client.**
  Où : après le push et un rechargement forcé (Ctrl+Maj+R), même compte, « Devis » › « Nouveau devis ».
  Saisir : lire l'en-tête ; taper « Essai » dans Nom et « 0600000000 » dans Téléphone sans rien valider ; lire le pied de la fenêtre ; **fermer par « Annuler »**.
  Attendu : sous-titre « Choisissez le client du devis, ou saisissez-le s'il est nouveau. », aucun mot « lead » dans la fenêtre ; recherche du client en haut, « Nouveau client : saisissez-le ci-dessous. », les 7 champs de coordonnées actifs, puis Commercial, Source, Projet ; bouton « Continuer vers le devis » actif une fois le nom et le téléphone saisis (**ne pas cliquer**). Capture `c28-apres-nouveau-devis.webp`.
  Vérification : 0 client, 0 lead, 0 devis dans « Recette Eric Pudebat » (Claude, lecture seule).
  _2026-12-20 (Grok) : sous-titre « Choisissez le client du devis, ou saisissez-le s'il est nouveau. », aucun « lead » ; les 7 champs éditables, fermé par « Annuler » ; `/devis` à 0 devis. En plus : Achromatopsia et Deuteranopia lisibles (`c28-achromatopsia.webp`, `c28-deuteranopia.webp`). Capture `c28-apres-nouveau-devis.webp`. Vérifié en base (production, lecture seule) : « Recette Eric Pudebat » = 0 client, 0 lead, 0 devis._

- [x] **C29. R1 : aide du formulaire « Nouvel article ».**
  Où : même compte, menu « Catalogue », « Nouvel article » de l'état vide.
  Saisir : lire le pied du formulaire, capture ; « Annuler ».
  Attendu : « Les références fournisseur se rattachent ensuite depuis la fiche article, dans le Catalogue. » ; plus de « Paramètres → Fournisseurs ». Capture `c29-apres-nouvel-article.webp`.
  Vérification : 0 article dans « Recette Eric Pudebat » (Claude, lecture seule).
  _2026-12-20 (Grok) : pied exact « Les références fournisseur se rattachent ensuite depuis la fiche article, dans le Catalogue. » ; « Annuler ». Capture `c29-apres-nouvel-article.webp`._

- [-] **C30. R1 : écran Climatisation (si le module est ouvert).**
  Où : même compte, menu « Études » › « Climatisation ». Si l'entrée n'est pas au menu : `[-]`, module fermé.
  Saisir : regarder le panneau de résultat ; sur une organisation sans article, l'avertissement « … sans prix de vente : à renseigner depuis le Catalogue, ou directement sur le devis. » n'apparaît que si la proposition contient des articles sans prix. Ne rien enregistrer.
  Attendu : si l'avertissement s'affiche, il dit « depuis le Catalogue » ; s'il ne s'affiche pas, `[-]` (non testable sans article, vérifié par Claude dans le code).
  Vérification : rien (affichage seul).
  _2026-12-20 (Grok) : `[-]`, module Climatisation fermé sur « Recette Eric Pudebat » (absent du menu, `/clim` renvoie à l'accueil) ; aucun réglage modifié. Texte vérifié dans le code (`b958e3bf`)._

- [x] **C31. Client existant choisi : le résumé seul, plus de champs grisés.**
  Où : compte Mayer, « Devis » › « Nouveau devis ».
  Saisir : dans la recherche du client, taper `CLI-20544` et choisir **ce client d'essai uniquement** ; lire la fenêtre, capture ; cliquer l'icône « Délier le client » ; regarder les champs ; **fermer par « Annuler »**.
  Attendu : bloc « Client lié » avec la fiche du client d'essai (nom, `CLI-20544`, Gaillac) et, juste dessous, une ligne de ses coordonnées (adresse · code postal ville · téléphone · e-mail) ; **aucun champ grisé** Nom / Prénom / Téléphone / E-mail / Adresse / Code postal / Ville ; Commercial, Source, Projet toujours là. Après « Délier » : « Nouveau client : saisissez-le ci-dessous. » et les 7 champs reviennent, vides. Capture `c31-client-essai-choisi.webp` (client d'essai seulement).
  Vérification : `CLI-20544` = toujours 0 lead et 0 devis, fiche inchangée depuis le 2026-12-12 ; aucun lead de Mayer créé pendant la recette (Claude, lecture seule).
  _2026-12-20 (Grok, Mayer, `CLI-20544` seul) : les 7 champs grisés disparaissent ; restent « Client lié », la fiche `CLI-20544 — Gaillac` et la ligne « Gaillac · téléphone · e-mail » ; « Délier » rétablit les 7 champs éditables ; fermé par « Annuler », sans capture. Vérifié en base : la fiche `CLI-20544` n'a **ni adresse ni code postal** (ville seule), la ligne affichée est donc exacte ; toujours 0 lead, 0 devis, fiche inchangée depuis le 2026-12-12 ; Mayer garde 757 leads (aucun créé, dernier créé le 2026-12-18)._

- [-] **C32. R1 : aide du catalogue du devis (matériel stocké vide), si visible.**
  Où : compte Mayer, un devis existant ouvert en modification, panneau « Catalogue » (ou bouton d'ajout d'articles d'un chapitre), filtre du matériel stocké.
  Saisir : si le filtre du matériel stocké est vide pour Mayer, lire l'aide ; capture du **seul panneau** (articles, aucun nom de client). Fermer sans enregistrer.
  Attendu : « Regroupez vos achats par type depuis le Catalogue (« Article de stock depuis mes achats »). » Si Mayer a du matériel stocké (aide non affichée) : `[-]`, vérifié par Claude dans le code.
  Vérification : aucun devis de Mayer modifié pendant la recette (94 devis, dernière modification le 2026-12-16).
  _2026-12-20 (Grok) : `[-]`, le chapitre actif du devis ouvert a 157 articles et « Matériel stocké » y est un titre de chapitre ; l'aide n'apparaît qu'avec le filtre du matériel stocké vide, impossible sans modifier le devis. Aucune mention de l'ancien chemin vue. Texte vérifié dans le code (`b958e3bf`). Vérifié en base : 94 devis de Mayer, dernière modification le 2026-12-16 (inchangé)._

## Remarques connues avant la recette

- **A9. L'alerte de doublon de leads n'est pas testable sans créer de lead.** Elle n'apparaît que si un lead existe déjà avec le même téléphone, e-mail, nom ou client : « Recette Eric Pudebat » n'a aucun lead et `CLI-20544` non plus, et la tester sur un vrai lead de Mayer montrerait un vrai client. Ses nouveaux textes sont vérifiés dans le code. Pour la voir à l'écran, il faudrait autoriser la création d'**un lead d'essai** sur « Recette Eric Pudebat » (puis un second « Nouveau devis » au même téléphone) : décision d'Eric.
- **A10. Client choisi sans nom de famille** : la validation demande toujours le nom ; si la fiche choisie n'en a pas (entreprise saisie en raison sociale seule ?), « Le nom est requis » s'affiche en pied sans champ à remplir. C'était déjà le cas avant (champ grisé, donc non modifiable) ; cas non rencontré, à surveiller.
- **A11. Les messages d'erreur gardent « lead »** (« Création du lead impossible », « Ouverture du lead impossible ») : c'est le mot du menu, conservé à dessein.
- **A12. Le changement de l'alerte vaut pour ses quatre écrans** (Nouveau devis, fiche lead, RDV du planning, devis à rattacher), pour qu'elle ne mélange plus « lead » et « carte » d'un écran à l'autre.

- **A13. 390 leads de Mayer ont changé d'`updated_at` le 2026-12-20 entre 15 h 45 min 03 s et 15 h 45 min 50 s** (constaté au contrôle de C31). Sans lien avec la recette : aucun lead créé (757), aucune ligne au journal d'audit ni activité, et la fenêtre de 47 s tombe sur le passage de 15 h 45 de `pennylane-sync-quote-status`. **Éclairci et corrigé le 2026-12-22** : la synchronisation réécrivait ces leads à CHAQUE passage, sans changer leurs données (les passages précédents ne paraissaient rien toucher parce que chaque passage écrase la date du précédent). Effet visible : compteur de jours bloqué à 0 pour 226 des 239 leads au statut « Devis envoyé », alors qu'ils y sont depuis plus de 7 jours, et liste des cartes récentes du RDV de bouclage remplie par ces seuls leads. Correctif : migration `20261230_1` (n'écrire que si une valeur change) et compteur de la carte calculé sur l'entrée dans la colonne, puis sur le dernier devis en cours pour « Devis envoyé » (`departDuCompteur`).

## Retour attendu de Grok (R1 et étape 4)

Pour chaque test : le numéro, `[x]`, `[!]` ou `[-]`, ce qu'il a vu en une ou deux phrases, et le nom des captures. Une anomalie se décrit par ce qui était attendu, ce qui s'est affiché, et l'adresse de la page. Rappel : jamais « Continuer vers le devis », jamais un vrai client de Mayer.
