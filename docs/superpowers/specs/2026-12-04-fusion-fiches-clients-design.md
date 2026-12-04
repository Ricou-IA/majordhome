# Fusion de deux fiches client : cadrage

Date : 2026-12-04. Statut : choix proposés retenus par Eric le 2026-12-04 (§ 7) ; rien n'est codé, aucune migration, aucune écriture en base. Plan de la tranche 1 : `docs/superpowers/plans/2026-12-04-fusion-fiches-clients-tranche-1.md`.

Origine : pendant la recette de l'assistant « explorer la base », Eric a vu deux fiches au même numéro de téléphone (une cliente et, sans doute, son mari ; la seconde fiche est vide) et a demandé de quoi les fusionner (remarque A602 de la recette).

## 1. Ce qui existe aujourd'hui

| Geste | Où | Ce qu'il fait |
|---|---|---|
| Fusion de deux **leads** | bouton « Fusionner » de la fiche lead, RPC `public.lead_merge` (`20260930_18`) | additive : le survivant garde ses valeurs, hérite des champs vides, enfants re-parentés, absorbé en suppression douce, instantané dans une activité. Administrateur seul. |
| Filet anti-doublon à la création d'un client | `clientDuplicateMatch.js`, `clientsService.findPotentialDuplicates`, `DuplicateClientPanel` | prévient, ne répare pas. |
| Archivage d'un client | menu « … » de la fiche | réversible ; archive aussi le contrat (trigger `trigger_cascade_client_archive`). |
| Suppression définitive | menu « … », RPC `client_hard_delete`, administrateur | purge tout, instantané dans `hard_delete_archive`. |
| « Clients en double dans Pennylane » | accueil, bloc « À corriger » | dit quelle fiche fusionner **dans Pennylane**, ne touche à rien ici. |

Trois restes d'une campagne de dédoublonnage de mai 2026, **sans écran** :

- `majordhome.dedup_candidates` (105 paires, toutes chez Mayer : 99 « garder séparées », 1 fusionnée à la main le 05/11, 5 en attente). Elle reçoit encore des paires : `find_or_create_client` (site vitrine, cron Pennylane) y inscrit ses rapprochements douteux. Personne ne les lit.
- `majordhome.dedup_merge_history` (29 fusions du 01/05/2026, instantané complet de la fiche absorbée).
- `majordhome.merge_dedup_pair(pair_id)` : la fonction qui a fait ces 29 fusions. **À ne pas réutiliser** : aucune garde (ni utilisateur, ni organisation, ni rôle), elle **supprime** la fiche absorbée, ignore les tables nées depuis (chantiers, DPE, factures, documents) et échoue si les deux fiches ont un contrat. Elle n'est pas appelable depuis le navigateur (schéma non exposé). À retirer dans la migration de la fusion.

Une fusion a déjà été faite à la main, par une migration écrite pour un seul foyer (`20261105_1`) : c'est exactement le geste à outiller.

## 2. Ce que la base dit (production, lecture seule, 2026-12-04)

### 2.1 Tout ce qui pointe sur une fiche client

28 clés étrangères vers `majordhome.clients` (lues dans `pg_constraint`), plus des rattachements sans clé. Entre parenthèses, le nombre de lignes concernées, toutes entreprises confondues.

**Suivent le survivant (re-parentage simple)** : `appointments` (576), `leads` (425), `chantiers` (129), `quotes` (61), `interventions.client_id` (751), `certificats` (194), `client_activities` (896), `mailing_logs` (9 193), `sms_logs` (304), `pellets_orders` (7), `agent_verifications` (3), `rag_documents` (1), `invoices`, `pv_dossiers`, `pv_simulations`, `thermal_studies`, `voice_memos`, `webshop_orders`, `campaign_inscriptions`, `parrainage_leads`, `prospects.converted_client_id` (0 partout pour ces neuf dernières), `clients.owner_client_id` et `clients.parrain_id` (0).

**Rattachés par `project_id`, pas par `client_id`** : chaque fiche a son projet (`clients.project_id`, unique). Les **équipements** (1 025) n'ont pas de `client_id` du tout ; 401 interventions (contre 751 qui portent un `client_id`) ne tiennent à leur fiche que par là ; 160 leads portent aussi un `project_id`. La fiche client lit ses appareils et ses interventions par ce projet : ils doivent passer sur le projet du survivant. Le projet de la fiche absorbée reste, vide.

**Cas à règle propre** (détail en § 4) : `contracts` (**`client_id` unique : une fiche = un contrat au plus**, 876 contrats), `pennylane_sync` (lien vers Pennylane, sans clé étrangère, unique par fiche), `client_dpe` (unique par fiche, 146 lignes dont 22 DPE rattachés), `audit_log.client_id` (18 630 lignes, journal).

**Ne bougent pas** : `dedup_candidates`, `dedup_merge_history`, `client_creation_audit`, `hard_delete_archive`, `dpe_report_accesses`, `auto_rdv_invitations` (traces), `pennylane_customer_duplicates` (réécrite par le cron).

À l'exécution, la fonction relit `pg_constraint` et **refuse** s'il existe une clé étrangère vers `clients` qu'elle ne connaît pas : une table ajoutée plus tard ne sera jamais oubliée en silence (même idée que le retrait d'un import).

### 2.2 Ampleur chez Mayer (3 640 fiches non archivées)

| Fiches qui partagent… | Groupes | Fiches | Au plus |
|---|---|---|---|
| un téléphone (principal ou secondaire, 9 derniers chiffres) | 58 | 120 | 5 |
| un e-mail | 42 | 85 | 3 |
| nom et prénom | 25 | 54 | 5 |
| nom et code postal | 55 | 115 | 5 |

(La mesure du matin, 50 numéros pour 104 fiches, ne comptait que le téléphone principal.)

En paires : **147 paires** se touchent par au moins un axe, dont **87 « fortes »** (téléphone ou e-mail).

Ce que sont ces 87 paires fortes :

- 13 portent le même nom et le même prénom : **vrais doublons, presque sûrement** ;
- 12 portent le même nom et deux prénoms : un foyer (couple, parent et enfant) ;
- 8 ont un nom contenu dans l'autre : une société et son gérant, une SCI et son propriétaire ;
- **43 portent deux noms sans rapport** : conjoints de noms différents, propriétaire et locataire, artisan qui a laissé son numéro pour plusieurs clients, syndic. Rien ne dit que ce sont des doublons ;
- le reste : prénom manquant d'un côté.

Autres repères sur ces 87 paires :

- **dans 68, l'une des deux fiches est vide** (ni contrat, ni appareil, ni intervention, ni RDV, ni projet, ni devis) ; dans 37, les deux le sont ;
- 51 viennent toutes deux de l'import initial de février ; 13 comptent une fiche créée depuis septembre, 3 depuis novembre : le filet à la création tient, le stock est ancien ;
- 5 ont un contrat de chaque côté (deux contrats actifs dans 3 d'entre elles ; même nom et prénom dans 2) ;
- 5 ont des appareils de chaque côté ;
- aucune n'a un DPE rattaché de chaque côté.

Hors paires fortes : 23 paires au même nom et prénom sans téléphone ni e-mail commun, dont 16 à la même adresse (doublons probables). Fortes ou au même nom et prénom, cela fait **110 paires** ; 7 d'entre elles ont un projet (lead) de chaque côté.

**Pennylane** : 1 146 fiches sont liées à un client Pennylane, pour 1 125 clients Pennylane distincts. **16 clients Pennylane sont liés à plusieurs fiches** (37 fiches, dont 26 vides ; 2 seulement ont deux fiches chargées) : ce sont des doublons que Pennylane confirme. Sur les 110 paires : 27 pointent vers le **même** client Pennylane, **17 vers deux clients Pennylane différents** (dont 4 au même nom et prénom), 24 n'ont un lien que d'un côté.

**Ordre de grandeur du besoin chez Mayer** : 30 à 50 fusions utiles, la plupart sans aucun conflit (une fiche vide). Le reste des rapprochements est légitime et doit rester séparé.

### 2.3 Chez Cimaj (16 445 fiches, toutes importées)

30 numéros partagés (60 fiches), 79 e-mails partagés (158 fiches), 103 groupes au même nom et prénom (212 fiches). Les fiches n'ont encore ni contrat ni appareil : chaque fusion y est le cas simple.

## 3. Ce que ferait la fusion

Même principe que la fusion de leads, à une différence près (la trace, § 3.4).

### 3.1 Le geste

On est sur une fiche : c'est elle qui **reste** (le survivant). On choisit la fiche à **absorber**. On lit l'aperçu, on confirme. Une paire à la fois, jamais de fusion en masse, jamais de fusion décidée par la machine.

### 3.2 La fiche qui reste

- **Elle garde toutes ses valeurs.** Elle n'hérite que de ce qui lui manque : e-mail, téléphone, adresse, code postal, ville, société, SIREN, logement, consignes d'accès, ancien numéro (`external_ref`). Le prénom n'est hérité que si les deux fiches portent le même nom. Si l'adresse est héritée, le géocodage repart de lui-même (trigger existant).
- Le téléphone de l'absorbée, s'il diffère, va en second téléphone si la place est libre. Deux numéros écrits autrement mais identiques (9 derniers chiffres) ne font qu'un : c'est le défaut de `lead_merge`, corrigé à la main en novembre.
- **Rien de l'absorbée n'est perdu en silence** : chaque valeur d'identité qui n'a pas trouvé de place (autre nom, autre prénom, troisième téléphone, autre e-mail, autre adresse) est écrite dans les **notes internes** du survivant, sous une ligne « Fiche CLI-0xxxx fusionnée le jj/mm/aaaa ». Jamais dans les notes visibles par le client.
- Notes et notes internes concaténées ; étiquettes réunies.
- **Désinscriptions : le plus protecteur gagne.** Si l'une des deux fiches a refusé les e-mails ou les SMS, la fiche qui reste les refuse. (La fonction de mai faisait l'inverse.)
- Son numéro de client ne change pas. Celui de l'absorbée n'est pas réattribué.

### 3.3 Ce qui la suit

Contrat (s'il n'y en a qu'un), appareils, interventions et certificats, RDV passés et à venir, projets, chantiers, devis, factures, historique des e-mails et SMS, commandes, documents du dossier. Les fichiers ne bougent pas : leurs chemins sont enregistrés sur les lignes (certificats, photos de plaque).

Les **projets (leads)** des deux fiches se retrouvent sur la même fiche mais ne sont **pas** fusionnés entre eux : un client peut porter un projet perdu et un projet gagné. Si deux projets sont en double, le bouton « Fusionner » de la fiche lead les proposera (il cherche déjà par client).

Les **RDV à venir** de l'absorbée gardent leur date ; le nom et l'adresse copiés sur le RDV restent ceux de l'absorbée (ils disent où aller). Point à trancher, § 7.

### 3.4 La fiche absorbée

Elle n'est **pas supprimée**. Elle est archivée et marquée « fusionnée dans CLI-0xxxx » (nouvelle colonne `clients.merged_into`, écrite par la seule fonction de fusion ; une fiche fusionnée ne se désarchive pas). Son e-mail et ses téléphones sont retirés de la fiche (ils restent dans l'instantané et, s'ils n'ont pas été repris, dans les notes internes du survivant) : aucun rapprochement automatique ne doit retomber sur elle. Elle sort ainsi du filet anti-doublon, qui ignore déjà les fiches archivées (`findPotentialDuplicates`). À vérifier au plan, appelant par appelant : la liste, la recherche rapide et `find_or_create_client` (site vitrine, cron Pennylane), qui ne doivent plus jamais retomber sur une fiche fusionnée. Ouvrir son adresse mène à un bandeau « Fusionnée dans … » avec le lien.

**Trace** : deux façons existent dans le code (instantané dans une activité pour les leads, table d'historique pour la campagne de mai). On en garde une : **la table d'historique `dedup_merge_history`**, complétée (fiche survivante avant fusion, liste des lignes déplacées table par table, auteur). Raison : une fiche importée absorbée peut être supprimée plus tard par le retrait de son import ; l'instantané ne doit pas partir avec elle.

**Défaire** : pas de bouton « annuler » en V1. L'historique contient tout ce qu'il faut pour défaire à la main (quelles lignes sont venues d'où, valeurs d'avant). À dire tel quel dans la fenêtre : « La fusion ne s'annule pas d'un clic. »

### 3.5 Le journal (mouchard)

Le journal n'est jamais réécrit. Les écritures passées de l'absorbée restent à son nom ; la Timeline du survivant lit aussi les fiches fusionnées en lui. Les re-parentages de la fusion sont tracés par les triggers existants sous une source « fusion de fiches » ; l'écran en fait **une** ligne (« Fiche CLI-0xxxx fusionnée dans celle-ci par … »), pas cinquante.

## 4. Les cas qui mordent

**Deux contrats.** Une fiche ne peut porter qu'un contrat (contrainte en base). 5 paires chez Mayer. V1 : **refusé**, avec la raison. Fusionner deux contrats (réunir leurs appareils, choisir le prix, le mois) est un autre geste, à cadrer à part s'il le faut.

**Pennylane, même client des deux côtés** (27 paires). Le lien de l'absorbée est retiré, celui du survivant reste. Sans risque.

**Compte client 411.** Il suit la règle des autres champs : le survivant garde le sien, hérite de celui de l'absorbée s'il n'en a pas (l'aperçu l'annonce). Deux comptes 411 différents sont deux clients Pennylane, même sans lien enregistré : refusé comme le cas « deux clients différents ». Mesuré le 2026-12-04 : aucune fiche active n'a de compte 411 sans lien Pennylane.

**Pennylane, un seul côté lié** (24 paires). Si c'est l'absorbée qui est liée, le lien passe au survivant, et son compte 411 avec lui si le survivant n'en a pas. Les champs dont le survivant vient d'hériter (un e-mail, par exemple) partent vers Pennylane par la voie normale, comme après un enregistrement de la fiche.

**Pennylane, deux clients différents** (17 paires, dont 4 au même nom). Majord'home ne sait pas fusionner deux clients dans Pennylane, et garder un seul lien couperait la fiche des devis et factures de l'autre. V1 : **refusé**, message « Fusionnez d'abord les deux clients dans Pennylane » ; après la fusion côté Pennylane, les deux fiches pointent vers le même client et le cas devient le précédent (c'est ce qui s'est passé en septembre pour le foyer traité à la main).

**Synchronisation par deltas.** La fusion écrit sur la fiche sans passer par l'écran : rien ne part vers Pennylane tout seul, d'où l'envoi explicite ci-dessus. Une saisie en attente d'envoi sur l'absorbée (`pending_push`) est abandonnée avec son lien. Dans l'autre sens, Pennylane ne réécrit que ce qu'il a changé : pas de risque d'écrasement.

**Appareils et `project_id`.** Appareils, interventions et leads de l'absorbée passent sur le projet du survivant. Le trigger des équipements contrôle l'organisation du modèle : même organisation, il passe. Deux fiches d'un même foyer peuvent décrire le **même poêle** deux fois : la fusion ne dédoublonne pas les appareils, l'aperçu le signale quand les deux fiches en ont (5 paires).

**Rapport d'intervention SAV.** Son chemin est recalculé à partir du projet de la carte : une carte déplacée ne retrouverait plus son PDF. Aucun rapport n'est archivé à ce jour (0 en production). V1 : **refusé** tant qu'une carte de la fiche absorbée porte un rapport archivé.

**Facture émise par Majord'home.** Une facture émise est figée en base : son client ne se change pas. V1 : **refusé** tant que la fiche absorbée en porte une (un brouillon, lui, suit). Aucune facture en production à ce jour.

**Adresse et logement.** Ils se reprennent en bloc, et seulement quand rien ne contredit : code postal et ville égaux ou absents d'un côté, rue absente du survivant ou identique. Sinon rien n'est repris (ni rue, ni code postal, ni surface, ni consignes d'accès) et l'adresse de l'absorbée est écrite dans les notes internes. Constat de la relecture du 2026-12-04 : la première version accolait la rue d'une ville à la ville d'une autre.

**Après la fusion.** La fiche absorbée ne retrouve ni e-mail ni téléphone par la main d'un membre (la base le refuse) : aucun rapprochement automatique ne retombe sur elle. En revanche rien n'empêche encore d'y rattacher une ligne après coup (un RDV créé au même instant, un contrat créé sur la fiche archivée) et une seconde fusion de la même paire est refusée : pas de rattrapage en V1. À mesurer de temps en temps : lignes portées par une fiche fusionnée.

**Clés uniques du portail client** (`home_details`, `project_access`, vides à ce jour). Une ligne de l'absorbée qui heurterait une clé unique du survivant ne le suit pas : elle reste sur la fiche absorbée et la fusion le dit dans son retour (`laissees`) et dans l'instantané.

**DPE.** Le DPE tient à l'**adresse** de la fiche. Il ne se transfère pas : le survivant garde le sien ; s'il n'en a pas, le bloc Logement le cherchera à son adresse à la prochaine ouverture. Les candidats écartés de l'absorbée ne sont pas repris.

**Fiches venues d'un import** (toutes celles de Cimaj). La ligne d'import reste sur chaque fiche. Après fusion, le retrait de l'import supprimera l'absorbée (plus rien ne la référence) et gardera le survivant s'il a reçu des enfants : c'est le comportement voulu, et c'est pourquoi l'instantané vit hors de la fiche.

**Ordre des écritures.** Archiver l'absorbée archive son contrat (trigger) : le contrat doit être déplacé **avant**. Les valeurs uniques (code de parrainage, jeton pellets, compte du portail) sont libérées sur l'absorbée avant d'être données au survivant.

**Compte du portail client.** 2 fiches en ont un. Si les deux fiches en ont un : refusé.

**Deux personnes, une fiche.** Fusionner un couple fait une fiche de foyer au nom du survivant ; le second nom ne vit plus que dans les notes internes. C'est un choix de l'utilisateur, l'aperçu le dit en toutes lettres quand les noms diffèrent.

**Multi-entreprise.** L'organisation est dérivée des deux fiches, jamais reçue ; les deux doivent être de la même, et l'appelant en être administrateur actif. Garde positive, `auth.uid()` nul refusé en première ligne, `REVOKE … FROM PUBLIC, anon`.

## 5. Ce qui est refusé (V1)

Chaque refus est un code, traduit en une phrase, et **visible dans l'aperçu avant de confirmer** (bouton fermé, raison écrite).

| Refus | Phrase |
|---|---|
| même fiche, fiche introuvable, autre entreprise | « Fusion impossible. » |
| la fiche qui reste est archivée | « Désarchivez cette fiche avant de fusionner. » |
| l'une des deux est déjà fusionnée | « Cette fiche a déjà été fusionnée. » |
| un contrat de chaque côté | « Les deux fiches ont un contrat. Gardez-en un seul avant de fusionner. » |
| deux clients Pennylane différents, ou deux comptes 411 différents | « Fusionnez d'abord les deux clients dans Pennylane. » |
| un compte du portail de chaque côté | « Les deux fiches ont un accès au portail. » |
| un rapport d'intervention archivé sur la fiche absorbée | « Un rapport d'intervention est archivé sur la fiche absorbée. Fusion impossible pour l'instant. » |
| une facture émise par Majord'home sur la fiche absorbée | « La fiche absorbée porte une facture émise. Fusion impossible pour l'instant. » |
| une table inconnue référence la fiche | « Fusion impossible : mise à jour nécessaire. » (alerte pour nous) |
| pas administrateur | « Action réservée aux administrateurs. » |

L'absorbée peut être archivée (un vieux doublon archivé se range ainsi).

## 6. Écran

**Qui.** Administrateur seul en V1, comme la fusion de leads et la suppression. Garde en base, pas seulement à l'écran.

**Où.** Menu « … » de la fiche client, entrée « Fusionner un doublon… », au-dessus d'Archiver (ce n'est pas une suppression, mais ça ne s'annule pas d'un clic). Pas de bouton à côté de « Modifier ».

**Fenêtre** (`CalqueModal`), en deux temps dans la même fenêtre :

1. **Choisir la fiche à absorber.** Les doublons probables d'abord (même filet que la création : téléphone, e-mail, nom et prénom, nom et code postal), chacun avec sa raison et ce qu'il porte (« vide », « 1 contrat, 2 appareils »). En dessous, une recherche libre de client : un vrai doublon peut ne rien partager de détectable (faute dans le nom, autre numéro).
2. **Aperçu.** Deux colonnes, « Reste » et « Absorbée ». Par champ : gardé, hérité, ou « non repris → notes internes ». Puis ce qui suit la fiche, compté : contrat, appareils, interventions, RDV (dont à venir), projets, devis, chantiers, certificats, factures, e-mails et SMS. Avertissements : noms différents, adresses différentes, appareils des deux côtés, projets des deux côtés. Refus éventuel. Bouton « Fusionner dans cette fiche », fermé tant que l'aperçu n'est pas chargé en entier (un compte inconnu n'est jamais lu « zéro »).

Bouton « Inverser » : échanger survivant et absorbée sans refermer (on ouvre souvent la mauvaise des deux).

Après : message « Fusion faite : … », la fiche se relit.

**Règles : une seule définition, en base.** L'aperçu est rendu par la fonction qui fera la fusion (mêmes refus, même sort de chaque champ, même texte de note) : pas de miroir à tenir aligné. Le module pur `src/lib/clientMerge.js` (testé) ne porte que les phrases, les libellés et les avertissements. La fenêtre ne calcule rien.

## 7. Décisions pour Eric

**Tranché le 2026-12-04 : les choix proposés sont retenus pour les sept points.** La liste « Fiches en double » (point 6) reste une tranche 2, non planifiée.

1. **Qui a le droit ?** Proposé : administrateur seul. L'ouvrir au responsable plus tard, par le registre des droits, si l'usage le demande.
2. **Deux contrats : refuser (proposé) ou construire la fusion de contrats ?** 5 paires chez Mayer, dont 2 qui ressemblent à de vrais doublons.
3. **Deux clients Pennylane différents : refuser et renvoyer à Pennylane (proposé) ?** 17 paires, dont 4 au même nom.
4. **Le second nom d'un foyer** : notes internes seulement (proposé), ou un vrai champ « autre contact » sur la fiche ? Le champ est un autre chantier.
5. **RDV à venir de l'absorbée** : laisser le nom et l'adresse copiés (proposé), ou les réaligner sur la fiche qui reste quand l'adresse est la même ?
6. **Une liste « Fiches en double » dans « À corriger »** (tranche 2) : elle lirait les paires probables, avec « Ce ne sont pas des doublons » pour ne plus les revoir (la table `dedup_candidates` sait déjà le noter). Utile pour vider le stock (30 à 50 chez Mayer), inutile si Eric préfère fusionner au fil de l'eau depuis les fiches.
7. **Retirer `merge_dedup_pair`** (la fonction de mai, sans garde) dans la même migration : proposé oui.

## 8. Ce que ça coûte

**Tranche 1, le geste depuis la fiche** :

- une migration : colonne `clients.merged_into`, historique complété, fonction `public.client_merge(p_survivor_id, p_absorbed_id)` et sa lecture d'aperçu, retrait de `merge_dedup_pair`, vue `majordhome_clients` (la colonne en fin de liste) ; assertions sur le harnais (re-parentage table par table, refus, étanchéité entre entreprises), puis essai annulé en production sur une vraie paire ;
- le module pur et ses tests ;
- la fenêtre, l'entrée de menu, le bandeau « Fusionnée dans … », la Timeline qui lit les fiches fusionnées, la ligne unique au journal ;
- la recette dans le navigateur d'Eric, sur la paire qu'il a vue (cas simple) puis sur une paire avec Pennylane des deux côtés.

Ordre de grandeur : trois séances de travail, dont une pour la fonction en base et sa répétition. C'est du code qui déplace des contrats et des liens comptables : relecture dédiée de la fonction avant toute application.

**Tranche 2, la liste des doublons probables** (décision 6) : une séance.

**Hors périmètre** : fusion de contrats, dédoublonnage des appareils, bouton « défaire », fusion en masse, fusion des clients dans Pennylane.
