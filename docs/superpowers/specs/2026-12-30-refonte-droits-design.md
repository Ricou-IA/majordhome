# Refonte des droits d'accès — conception

> **Statut** : validée par Eric le 2026-12-30, avec les trois recommandations du § 11. Lots 1 et 2 écrits ; migrations `20270108_1` et `20270108_2` **appliquées en production le 2027-01-01**, site en ligne le même jour. Écarts au § 14. Lot 3 : migrations `20270109_1` et `_2` **appliquées en production le 2027-01-02**, cinq edges redéployées le même jour ; écarts au § 15. Lot 4, leads et devis : **en production le 2027-01-02** ; écarts au § 16. Chantiers et modules : **en production le même jour** ; écarts au § 17. Lot 5 : **en production le même jour** ; écarts au § 18. **Refonte terminée.**
> **Date** : 2026-12-30
> **Déclencheur** : chez Cimaj, un commercial arrivé la veille ne voit aucun lead. La grille l'y autorise, l'écran l'en empêche. Eric : « je veux qu'on repense l'ensemble du système de droit, pas juste le problème décrit ».
> **Remplace en partie** : `2026-06-02-permissions-app-level-canonical-design.md` (lecture ouverte à toute l'entreprise) et `2026-10-06-profils-maison-par-org-design.md` (le profil suit son « modèle » hors de la grille).

## 1. But

**Ce que l'administrateur coche est exactement ce qui se passe, à l'écran comme dans la base.** Rien n'est décidé ailleurs, et un refus se dit.

On y est quand :
1. aucun écran, aucune fonction de la base et aucune edge ne teste un nom de rôle, hors administrateur ;
2. chaque case de la grille a un effet, prouvé par un test ;
3. le jour de la mise en ligne, personne ne gagne ni ne perd un geste sans que ce soit écrit au § 6.

## 2. État mesuré (production et code, 2026-12-30)

### Ce qui tient, et qu'on garde
- **Étanchéité entre entreprises** : placé dans la peau d'un technicien Cimaj, 0 lead, 0 client, 0 devis d'une autre entreprise.
- **Un membre ne peut pas changer son propre rôle** : colonnes de rôle de `core.profiles` fermées en écriture, aucune règle d'écriture sur `core.organization_members`.
- **Refus par défaut**, registre unique des défauts (`src/lib/permissionsRegistry.js`), même calcul côté écran et côté base (`resolvePermission` / `role_can`), profils maison par entreprise.

### Ce qui ne tient pas

| # | Constat | Mesure |
|---|---|---|
| 1 | Des règles vivent hors de la grille | Rôle testé (administrateur compris) dans 62 fichiers de l'application, 44 fonctions et 68 règles de la base, 15 edges |
| 2 | Oui / non ne suffit pas | « Voir les leads » ne distingue pas « les siens » de « tous ». Cinq écrans ont donc chacun leur filtre : Leads, Moyen et long terme, Statistiques, Chantiers, Entretiens et SAV |
| 3 | Ces filtres se contredisent | Commercial sans fiche commerciale : le tableau des leads charge sans fin, le moyen-long terme montre tout, les statistiques ne montrent rien |
| 4 | Ils ne protègent rien | La recherche globale rend tous les leads de l'entreprise ; la fiche s'ouvre et s'enregistre sans contrôle du droit de modifier |
| 5 | Des cases n'ont pas d'effet à l'écran | Leads « Modifier » et « Supprimer », Clients « Supprimer ». Cimaj a coché la première le 8 décembre |
| 6 | Des modules ne s'ouvrent à personne | Cédants et Prospection sont absents de la grille : administrateur seul, sans moyen d'en décider autrement |
| 7 | Des modules dépendent d'un autre droit | Boutique suit « Voir les leads », Climatisation « Voir les devis », Contrats « Voir les entretiens », Mailing et Visibilité locale « Voir les paramètres » |
| 8 | La base ne suit pas la grille en écriture | `update_majordhome_lead`, passage de presque toutes les modifications d'un lead, ne vérifie que l'appartenance à l'entreprise. Environ 25 fonctions d'écriture sont dans ce cas (relevé automatique, à relire une par une) |
| 9 | La base ne suit pas la grille en lecture | Le compte « Pose 1 » (technicien, ni leads ni devis dans la grille) peut lire 25 leads et 29 devis en interrogeant l'API |
| 10 | « Les siens » n'est tenu que par l'écran | La base accepte `edit_own` sur n'importe quelle ligne de l'entreprise |
| 11 | Une adhésion suspendue garde ses droits | `user_effective_role` ne lit pas le statut ; 231 des 269 règles fondées sur l'adhésion non plus. Aucun membre suspendu aujourd'hui |
| 12 | Le rôle décide de trop de choses | Il fixe à la fois les droits, la place au planning et les colonnes affichées. Recevoir des leads est une case à part, qu'on oublie |

**Cause commune** : la grille ne sait pas exprimer ce dont on a besoin (constats 2, 6 et 7). Chaque besoin a donc été codé en dur à côté. Corriger les écrans un à un ferait revenir le problème au module suivant.

## 3. Les cinq règles de la cible

1. **Un profil = un jeu de droits complet.** Plus de « modèle » qui emporte des gestes cachés. Responsable, Commercial et Technicien sont trois profils livrés ; une entreprise en ajoute en partant d'une copie.
2. **Chaque droit a une portée** : **Aucun**, **Les siens** ou **Tous** pour voir et modifier ; oui ou non pour le reste.
3. **Un geste = une ligne de la grille.** Ce que le code réserve aux responsables descend dans la grille. Ce qui reste à l'administrateur y figure avec un cadenas, jamais avec une case sans effet.
4. **La base décide, l'écran reflète.** L'écran cache un bouton par confort ; la base refuse.
5. **Un écran réduit le dit.** « Vous voyez les leads qui vous sont attribués », jamais un tableau vide sans explication.

## 4. Trois réglages séparés sur la fiche d'un membre

| Réglage | Répond à | Aujourd'hui |
|---|---|---|
| **Profil** | Que peut-il voir et faire ? | Le rôle |
| **Au planning** : commercial, technicien ou bureau | Quels RDV peut-on lui poser ? | Déduit du rôle (`planning_role_for`) |
| **Suit des leads** : oui / non | Peut-on lui en attribuer ? | Case « Commercial », à cocher après coup |

- À la création d'un membre, les deux derniers sont **proposés** d'après le profil choisi, et modifiables. Un membre au profil Commercial suit des leads d'office : sa fiche commerciale naît avec lui.
- Changer de profil ne change plus la place au planning en silence.
- Un profil peut avoir « Les siens » sur les leads alors que la personne n'en suit aucun : la fiche le signale.

## 5. Ce que veut dire « les siens »

Une seule définition par objet, dans un module pur testé (`src/lib/perimetre.js`) et son équivalent en base.

| Objet | C'est le mien si |
|---|---|
| Lead | il est attribué à ma fiche commerciale |
| Chantier | son lead m'est attribué, ou je suis posé dessus au planning |
| Devis | je l'ai créé, ou son lead m'est attribué |
| Entretien, SAV | je l'ai créé, ou je suis posé dessus au planning |
| RDV | j'y suis affecté, ou je l'ai créé |
| Client, contrat | pas de propriétaire : Aucun ou Tous |

- **Lead sans commercial** (3 chez Mayer, 7 chez H&E) : visible avec « Tous » seulement, comme aujourd'hui.
- **Fiche commerciale désactivée** : la personne garde la vue sur ses leads passés.
- **Doublons** : le contrôle à la création d'un lead continue de chercher dans toute l'entreprise. Hors portée, il dit seulement « déjà suivi par Philippe », sans ouvrir la fiche.

## 6. La grille cible

Défauts des trois profils livrés. **Ils reprennent le comportement réel d'aujourd'hui** ; les écarts sont marqués ▲ et listés dessous. 🔒 = administrateur seul.

| Module | Droit | Responsable | Commercial | Technicien |
|---|---|---|---|---|
| **Leads** | Voir | Tous | Les siens ▲ | Aucun |
| | Créer | Oui | Oui | Non |
| | Modifier | Tous | Les siens ▲ | Aucun ▲ |
| | Attribuer à un commercial | Oui | Non | Non |
| | Supprimer | 🔒 | 🔒 | 🔒 |
| **Clients** | Voir | Oui | Oui | Oui |
| | Créer | Oui | Oui | Non |
| | Modifier | Oui | Oui | Oui |
| | Importer, fusionner, supprimer | 🔒 | 🔒 | 🔒 |
| **Contrats** *(nouveau)* | Voir | Oui | Oui | Oui |
| | Créer, modifier | Oui | Oui | Oui |
| | Forcer un prix, accorder une remise | 🔒 | 🔒 | 🔒 |
| **Devis** | Voir | Tous | Tous | Aucun |
| | Créer | Oui | Oui | Non |
| | Modifier | Tous | Tous | Aucun |
| | Voir les marges | Oui | Non | Non |
| | Supprimer | Non | Non | Non |
| **Chantiers** | Voir | Tous | Les siens | Tous (posés et réceptionnés) |
| | Modifier | Tous | Les siens | Aucun |
| | Passer en « Réceptionné » *(nouveau)* | Tous | Les siens | Tous |
| **Planning** | Voir | Tous | Tous | Tous |
| | Poser et déplacer | Oui | Oui | Non |
| | Voir le chiffre programmé *(nouveau)* | Oui | Non | Non |
| **Entretiens** | Voir | Tous | Les siens ▲ | Tous |
| | Créer | Oui | Oui | Oui |
| | Modifier | Tous | Aucun | Tous |
| | Certificats : poser et retirer « conforme », pièces *(nouveau)* | Oui | Non | Non |
| **SAV** | Voir | Tous | Les siens ▲ | Tous |
| | Créer | Oui | Non | Non |
| | Modifier | Tous | Aucun | Aucun |
| | Clôturer une intervention faite *(nouveau)* | Tous | Aucun | Tous |
| **Facturation** *(nouveau)* | Émettre, envoyer, faire un avoir | Oui | Non | Non |
| | Mensualisation | Oui | Non | Non |
| **Catalogue** | Voir | Oui | Oui | Oui |
| | Créer, modifier | Oui | Non | Non |
| | Importer, harmoniser | 🔒 | 🔒 | 🔒 |
| **Boutique** *(nouveau)* | Voir | Oui | Oui | Non |
| | Gérer les tournées | Oui | Non | Non |
| **Campagnes** *(nouveau)* | Voir et envoyer | Non | Non | Non |
| | Créer, automatiser | 🔒 | 🔒 | 🔒 |
| **Cédants, Prospection, Publicité, Visibilité locale** *(3 nouveaux)* | Voir et utiliser | Non | Non | Non |
| **Études** : solaire, thermique, climatisation | Utiliser | Oui | Oui | Non |
| **Carte, Bibliothèque, Pièces, Maintenance** | Voir ou utiliser | Oui | Oui | Oui |
| | Déposer un document pour un modèle ou une marque | Oui | Non | Non |
| **Compte-rendu vocal** | Utiliser | Oui | Non | Non |
| **Équipe, droits, réglages, abonnement** | Tout | 🔒 | 🔒 | 🔒 |

**Écarts voulus avec aujourd'hui (▲)**
1. Un commercial en « Les siens » ne trouve plus les leads de ses collègues par Ctrl K et ne peut plus les modifier. Chez Mayer, cela concerne Michel Rieutord (236 leads à lui, 461 à Philippe Mazel).
2. La base refuse à un technicien de modifier un lead. Aucun écran ne le propose. Les gestes du terrain qui touchent un lead par ricochet (RDV posé, chantier avancé) sont à relever avant de fermer.
3. Un commercial voit aussi les entretiens et SAV où il est posé au planning, et plus seulement ceux qu'il a créés. L'écran cherchait déjà à le faire, sur un champ (`technician_id`) vide sur les 1 226 interventions.

**Pièges relevés, à ne pas casser** : la case « Modifier les siens » du technicien sur les chantiers, sans effet sur la fiche, est ce qui lui permet aujourd'hui de passer une pose en « Réceptionné ». Elle devient la ligne à part ci-dessus, posée AVANT de retirer l'ancienne.

Les réglages déjà faits sont repris : chez Cimaj, « Modifier les leads » coché pour les commerciaux devient **Modifier : Tous**. « Voir » restera sur « Les siens » tant que Cimaj ne le change pas.

**Cohérence imposée par l'éditeur** : on ne modifie pas plus large que ce qu'on voit. Régler « Modifier : Tous » monte « Voir » à « Tous ». À la reprise, le cas Cimaj est donc **signalé à l'administrateur**, jamais élargi tout seul.

## 7. L'écran « Droits d'accès »

- **Un profil à la fois**, au lieu d'une grande matrice : liste des profils à gauche, droits du profil à droite, rangés par module. Les modules fermés à l'entreprise n'apparaissent pas.
- Portée = sélecteur à trois positions. Cadenas = expliqué au survol.
- En tête de chaque profil, un résumé en phrases : « Voit ses leads, crée des devis, ne voit pas les marges ».
- **« Voir comme »** : sur la fiche d'un membre, la liste de ce qu'il voit et peut faire, avec la raison (profil, module fermé, ne suit pas de leads). C'est l'outil qui aurait répondu à Kevin en dix secondes.
- « Revenir aux droits d'origine » par profil. Chaque changement est tracé (qui, quand, avant, après).

## 8. Technique

### 8.1 Une seule question, posée partout
- **Base** : `majordhome.portee(org, ressource, action) → 'aucun' | 'siens' | 'tous'`. Même chaîne qu'aujourd'hui (profil → défaut → refus) et **adhésion active exigée**.
- `role_can(org, ressource, action)` reste, et vaut « portée = tous » : les appels existants ne s'élargissent pas. `role_can_ligne(org, ressource, action, est_le_mien)` sert aux objets qui ont un propriétaire.
- **Écran** : `useCanAccess()` rend `portee(ressource, action)` et `peut(ressource, action, objet)`. `can()` reste pendant la bascule. `effectiveRole`, `isTeamLeaderOrAbove` et `canAccessPipeline` disparaissent des écrans.
- **Edges** : `user_can` au jeton de l'utilisateur remplace `requiredRole: "team_leader"` (`invoice-send`, `mensualisation`, `pennylane-invoice-import`). Les douze edges réservées à l'administrateur ne bougent pas.

### 8.2 Données
- `role_permissions` et `app_role_permissions` gagnent `portee`, remplie depuis `allowed` : `edit` → tous ; `edit_own` seul → les siens. `allowed` est gardé et synchronisé jusqu'au dernier lot (retour arrière possible).
- `org_roles.base_role` ne sert plus qu'à copier les droits à la création. **Un profil existant est figé avant la bascule** : ses droits effectifs du jour, gestes hors grille compris, sont écrits en clair (« Assistante » chez Cimaj, modèle Responsable).
- Les champs de rôle de `core`, partagés avec d'autres applications, restent alimentés comme aujourd'hui.

### 8.3 Écriture
Toute fonction qui écrit dans une table gouvernée commence par la garde de la grille. Règle par ligne dans les policies pour « les siens ». Les flux sans utilisateur (crons, Pennylane, formulaires du site) passent par `service_role` et ne sont pas concernés.

### 8.4 Lecture : la grille se tient dans les vues, pas dans les tables
Le schéma `majordhome` n'est pas exposé (`pgrst.db_schemas` vérifié) : l'application ne lit que par les vues `public.majordhome_*`. C'est là que la portée se pose.

- **Pourquoi pas sur les tables** : la vue des chantiers joint la table des leads. Fermer la table `leads` aux techniciens viderait leurs chantiers.
- Forme : `org_id IN (SELECT majordhome.orgs_ou('pipeline','view','tous')) OR (… 'siens' … AND assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales()))`. Calculé une fois par requête et non par ligne : c'était l'objection de performance de juin.
- `service_role` passe, sinon les edges lisent du vide.
- **Lectures à traiter avant de fermer** : `majordhome_leads` est lu à 17 endroits de l'application et 5 des edges, dont le planning, la feuille de route, la carte et les tournées. Ces écrans ont besoin du nom, de l'adresse et de la position, pas de l'affaire : une vue réduite `majordhome_leads_rdv`, gouvernée par « Voir le planning », les sert.
- Les fonctions qui lisent les tables directement (`lead_search`…) passent par la vue ou portent la garde.

### 8.5 Quatre vues à supprimer
`majordhome.v_leads_pipeline`, `v_pipeline_stats`, `v_planning`, `v_equipments_maintenance` ignorent les règles d'accès et mélangent toutes les entreprises. Non lisibles par l'application (schéma non exposé) et sans lecteur dans le code. `v_homes` est du même type, à vérifier avec les autres applications.

## 9. Garde-fous pour que ça ne revienne pas

1. **`scripts/audit-droits.mjs`**, dans `audit:quality` : compte les tests de rôle en dur. Le total ne peut que baisser, comme `audit-ui.mjs`. À la fin, une liste blanche courte et commentée.
2. **Toute ligne de la grille a un lecteur** à l'écran et une garde en base ; une ligne orpheline fait échouer le contrôle.
3. **Toute fonction d'écriture ouverte aux membres** cite la grille ou figure dans une liste d'exceptions motivées.
4. **Avant / après** : `scripts/droits-avant-apres.mjs` calcule les droits effectifs de chaque membre réel, dans toutes les entreprises. À chaque lot, la différence doit se réduire aux écarts du § 6.
5. **Essais dans la peau de** chaque profil sur le banc de répétition, puis en production en lecture seule.

## 10. Lots

Chacun se livre seul et laisse l'application en état de marche.

| Lot | Contenu | Ce que l'utilisateur voit | Terminé quand |
|---|---|---|---|
| **1. Socle** | Portée en base et à l'écran, module « les siens », adhésion active, garde-fous 1 et 4 | Rien | Différence avant / après vide |
| **2. Leads, devis, chantiers, SAV** | Les cinq filtres en dur remplacés par la portée, recherche globale et fiches comprises ; écritures gardées par la base ; nouvel écran des droits ; fiche commerciale créée avec le membre ; message « vous voyez vos leads » | **Cimaj débloqué** : Kevin passe « Voir les leads » sur Tous | Le stagiaire voit les 25 leads ; Michel voit toujours les siens ; un technicien est refusé par la base |
| **3. Gestes des responsables** | Facturation, contrats, boutique, campagnes, certificats, chiffre du planning, Cédants et Prospection dans la grille ; planning séparé du profil ; fin du « modèle » | Des profils réglables jusqu'au bout | Plus aucun « responsable » testé en dur |
| **4. Lecture tenue par la base** | Portée dans les vues, vue réduite pour le planning | Rien, sauf « Aucun » qui devient étanche | « Pose 1 » lit 0 lead et 0 devis ; planning, tournées et chantiers inchangés |
| **5. Finitions** | « Voir comme », historique des changements, suppression de `allowed`, des quatre vues et de l'ancien code | Un écran qui explique les refus | Contrôles verts, documentation à jour |

Le lot 4 est le plus délicat : une vue mal fermée vide un écran sans erreur. Il vient après les autres, module par module, leads d'abord.

**Déploiement** : chaque migration et chaque edge en production attend le oui d'Eric.

## 11. À trancher par Eric

1. **Fermer aussi la lecture dans la base (lot 4) ?** En juin, la décision était de laisser tout membre lire toute l'entreprise. *Recommandé : oui.* À vendre à d'autres entreprises, « Aucun » doit vouloir dire aucun.
2. **Qui supprime ?** En juin : l'administrateur seul, partout. Or la case « Supprimer un devis » fonctionne et Cimaj l'a cochée pour ses commerciaux. *Recommandé : cadenas pour les clients et les leads, réglable pour les devis.*
3. **La recherche suit-elle la portée ?** Michel ne trouverait plus les leads de Philippe par Ctrl K. *Recommandé : oui, avec « déjà suivi par… » à la création d'un doublon.*

## 12. Hors champ

- Droits par champ (cacher un téléphone, un montant), hors marges.
- Équipes ou agences dans une entreprise : la portée laisse la place à un « Son équipe », non construit.
- Une personne membre de plusieurs entreprises : aucun cas aujourd'hui.
- Départ d'un salarié et sous-traitants : spec `2026-10-11`, dont le lot 1 prépare le terrain (adhésion inactive = plus aucun droit d'écriture).
- Fonctions encore exécutables sans compte (dette connue, `docs/regles/ouverture-cimaj.md`) : à traiter à part.

## 13. En attendant, chez Cimaj

Sans code : créer un profil « Stagiaire » sur le modèle Responsable et y retirer ce qu'on ne veut pas ouvrir (marges, suppression…). Il verra tous les leads. Il gardera les gestes de responsable absents de la grille : factures, avoirs, certificats.

## 14. Lots 1 et 2 tels que livrés : écarts à la conception

- **Devis** : oui ou non, pas encore « les siens ». La liste des devis ne connaît pas la personne à qui le lead est attribué ; à faire avec le lot 3.
- **`allowed` n'est pas une copie à synchroniser** : c'est le oui / non, `portee` le précise. Rien à supprimer au lot 5.
- **Écritures de `interventions`** (entretiens, SAV) : toujours sous « Clients : modifier » en base. Lot 3.
- **Gestes du technicien et du responsable** sans ligne dans la grille : 31 tests de rôle restent en dur (`node scripts/audit-droits.mjs --liste`). Lot 3.
- **Garde d'écriture par déclencheur**, et non par policy seule : `update_majordhome_lead` écrit en propriétaire et ne passe pas par les policies. Le déclencheur voit la ligne avant et après, donc aussi les ricochets permis.
- **`role_can_ligne` s'appelle `role_can_sur`** ; `peut` vient de `useDroits(ressource)`, pas de `useCanAccess()`.
- **Avant / après** sur les 25 membres réels, 1 000 droits comparés : aucun écart le 2026-12-30.

## 15. Lot 3 tel que livré : écarts à la conception

**Ce qui change pour quelqu'un, le jour de la mise en ligne.** La comparaison des 25 membres réels (1 525 droits) ne montre aucun écart de droit ; ces gestes étaient jusque-là ouverts sans qu'aucun droit ne les couvre :
- un commercial qui voit la boutique ne fait plus avancer une commande (`boutique.traiter`, réglable) ;
- un technicien ne change plus le devis, les pièces ou l'urgence d'un SAV ; il garde la clôture, le compte rendu et les notes ;
- « Ranger » une carte et « Supprimer le contrat » ne s'affichent plus qu'à l'administrateur : la base refusait déjà aux autres ;
- un prix forcé et une remise exceptionnelle sont tenus par la base, plus seulement par l'écran ;
- « Figer la journée » est caché à qui la base le refusait.

Vérifié sur le journal d'audit des 60 jours précédents : les gestes réellement faits par les techniciens (valider un entretien, clôturer un SAV, marquer encaissé, signer un contrat, ouvrir un SAV depuis un certificat) passent toujours.

**Autres écarts**
- **Une policy large et un déclencheur** pour `interventions`, au lieu de deux policies : entretien, SAV et chantier partagent la table, et un même enregistrement touche des colonnes de plusieurs droits.
- **`reprise` au registre** : une ligne née d'un droit existant recopie les réglages de l'entreprise, pour que personne ne perde ni ne gagne rien.
- **Place au planning** : elle garde sa valeur actuelle pour chacun ; elle ne bouge plus avec le rôle.
- **Edges** : redéployées après le site, sans coupure (les anciennes testaient le responsable, compatible avec la nouvelle grille).

## 16. Lot 4, leads et devis : écarts à la conception

- **Deux migrations au lieu d'une** : la vue réduite d'abord, la fermeture après le site. Entre les deux, aucun écran ne change.
- **Vue réduite plus étroite que prévu** : ni nom ni adresse. Le planning les tient déjà du rendez-vous ; il ne lui manquait que la position, l'étape et le commercial.
- **La carte suit le droit sur les leads** et ne passe pas par la vue réduite : qui ne voit aucun lead n'en voit plus les points. C'est le seul changement visible pour un technicien.
- **Portes trouvées en chemin**, absentes de la conception : la modification vide d'un lead rendait sa fiche, l'aperçu d'un segment rendait des noms et des e-mails, le journal d'audit gardait les fiches entières, les PDF de devis étaient lisibles dans le stockage.
- **Un doublon évité** : sans la vue réduite, poser un rendez-vous chez un client déjà suivi par un collègue aurait créé un second lead.
- **Mesure sur les 25 membres réels** (2027-01-02) : un commercial de Mayer passe de 768 leads lisibles par l'API à 240, ceux de son écran ; les techniciens de 768 à 0 ; responsables et administrateurs inchangés.
- **Vitesse** : 20 000 leads et autant de devis sur le banc, moins de 50 ms par lecture ; 96 ms pour les lignes d'un devis, dont 60 dues à la règle de table déjà en place.
- **Retour arrière** : les définitions de production sont relevées avant l'application, essayées sur le banc.

## 17. Lot 4, chantiers et modules : écarts à la conception

- **Une vue réduite de plus** (`majordhome_chantiers_rdv`), absente de la conception : poser un rendez-vous fait avancer le chantier, même celui d'un collègue. Sans elle, l'étape n'aurait plus bougé, sans erreur. L'essai de garde l'a montré.
- **« Voir avant la pose » est tenu par la base**, pas seulement par l'écran : l'accueil ne compte donc plus les commandes à passer pour qui n'a pas ce droit.
- **Deux endroits pour la règle** : dans la vue quand un autre écran lit la table (chantiers), sur la table quand personne d'autre ne la lit (boutique, visibilité, prospects, segments). Moins de vues à refaire, et rien à oublier.
- **Le dossier du client ne se découpe pas** : tout ou rien, selon qu'on a au moins un écran qui le lit. « Les siens » sur les entretiens et le SAV reste un tri d'écran.
- **Factures** : lecture fermée avec le dossier, aucun développement (tout passe par Pennylane).
- **Le relais Pennylane laissait lire tous les devis** à tout membre, et une adresse à détour contournait sa liste d'adresses permises. Les deux sont fermés.
- **Mesure sur les 25 membres réels** (avant et après la mise en production du 2027-01-02, conforme à la prévision) : chantiers, commercial de Mayer de 133 à 30, techniciens de 133 à 124 ; responsables et administrateurs inchangés. Le dossier du client reste ouvert à tous les membres en place.
- **Retour arrière** : définitions de production relevées, rejouées sur le banc, empreinte identique à l'origine.

## 18. Lot 5 : écarts à la conception

- **« Voir comme » est une liste expliquée**, comme prévu au § 7, pas une simulation de l'écran. Elle nomme ce qui s'écarte du droit d'origine et se tait sur le reste : la raison répétée à chaque ligne noyait celle qui compte.
- **Nombre de leads attribués** ajouté : « suit des leads, mais aucun ne lui est attribué » est l'autre cause d'un écran vide.
- **Un journal à part**, pas le mouchard : celui-ci compare des lignes, alors qu'un réglage posé pour la première fois n'a pas de ligne « avant ». Il fallait le droit effectif.
- **Au-delà de la grille** : rôle d'un membre, « suit des leads » et membre ajouté sont tracés aussi. Ce sont eux qui ont posé problème chez Cimaj.
- **`edit_own` tenait encore deux règles d'écriture** (leads et chantiers) : réécrites à l'identique avant de retirer le nom. Sans elles, plus aucun commercial n'aurait modifié ses leads.
- **Cinq vues au lieu de quatre** : `v_homes` ne rend aucune ligne et n'a pas de lecteur non plus.
- **`allowed` n'est pas supprimé** (§ 14).
- **En production le 2027-01-02** : les cinq lots sont livrés. 61 droits comparés pour chacun des 25 membres réels, aucun écart.
