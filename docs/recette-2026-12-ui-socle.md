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
