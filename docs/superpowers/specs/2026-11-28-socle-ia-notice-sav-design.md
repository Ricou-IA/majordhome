# Socle IA et premier usage : la notice lue en entier en SAV

> Cadrage du 2026-11-28, issu de la discussion avec Eric. Aucun code écrit. Le moteur RAG d'Arpet
> (dépôt `C:\Dev\Frontend-Baikal`) a été lu, et 8 notices Invicta mesurées en local.

## 1. Intention

L'IA n'est pas un module à part : c'est une **amélioration de chaque outil existant**. Elle n'est
utile que si **chaque réponse débouche sur un geste qui existe déjà** dans l'application : une pièce
posée sur la carte SAV puis dans le devis, une notice ouverte à la bonne page. L'Assistant pièces
actuel « marche mais fait gadget » (7 recherches abouties du 12 au 25/11, 2 min chacune) : sa réponse
se lit à côté de l'outil et ne mène à rien.

Le premier service rendu est celui qu'Eric cite en premier : **la pièce détachée et la panne en SAV**.
Sur une carte SAV, on sait déjà de quel appareil il s'agit (carte → appareil → modèle fabricant → ses
1 à 3 documents). Il n'y a donc pas besoin de chercher dans tout le corpus : on donne au modèle les
documents de CET appareil et sa nomenclature, et il répond en citant la page.

## 2. Décisions déjà prises (Eric, 2026-11-28)

- Majord'home sera rebaptisé **Arpet** (arpet.ai). L'Arpet actuel devient la partie IA. **Le
  changement de nom est hors de ce cadrage** (chantier mécanique à part).
- Le module Réunion d'Arpet est abandonné.
- **Version simple et version IA**, un seul code. La version IA, c'est ce qui appelle un modèle.
  Les fonctions IA sont **visibles partout**. **Crédits gratuits en version simple, beaucoup plus en
  version IA, remis à zéro chaque mois.** Pas d'achat de crédits à l'unité : à épuisement, on passe
  à la version IA. **Deux paliers seulement** : en version IA, à épuisement, les outils continuent
  sans IA jusqu'au mois suivant.
- Le moteur RAG est **repris dans le projet Supabase de Majord'home** (pgvector 0.8.2 déjà installé),
  pas appelé chez Baikal. On reprend d'Arpet la logique et les enseignements, pas la base.
- Approche retenue pour ce premier usage : **la notice lue en entier** (§ 5, approche A).

## 3. Buts, non-buts, anti-buts

**Buts de cette tranche**
1. Un **socle IA commun** : palier de l'entreprise, compte de crédits, journal, garde-fous. Toute
   fonction IA future passe par lui.
2. Un **texte vérifié** pour chaque document de fabricant, préparé une fois et réutilisé.
3. L'usage **« Trouver la pièce ou la panne »** sur la fiche SAV et la carte d'un appareil, dans
   l'ordre : nomenclature et catalogues relevés (sans IA), puis la notice lue en entier (IA), puis
   le web par Hermes (IA, sur clic).
4. Un **banc d'évaluation** de questions SAV réelles, pour mesurer avant d'ouvrir.

**Non-buts (tranches suivantes)**
- L'index RAG sur tout le corpus et la GED d'entreprise ++.
- Les questions sur les données (langage naturel vers SQL) : devis en cours, statistiques.
- Le changement de nom.
- Le rebranchement des autres fonctions IA existantes sur le socle (rédaction des mails, lecture des
  offres fournisseurs, « Enrichir », lecture des documents de l'entreprise, import des clients),
  **sauf Hermes** (§ 6.6), le plus coûteux.
- La facturation de l'abonnement (Stripe) et le plafond par personne.

**Anti-buts : ce qui ferait échouer la tranche même si elle « marche »**
- Une réponse qui ne mène à aucun geste.
- Du texte illisible indexé ou envoyé au modèle sans que personne le sache.
- Une pièce proposée comme sûre alors qu'elle n'est pas dans la nomenclature de l'appareil.
- Une donnée d'un client envoyée au modèle.
- Un outil bloqué parce que les crédits sont épuisés.
- Une coupure ou un changement de comportement chez Mayer avant que l'interrupteur soit allumé.

## 4. Contraintes

- **Multi-tenant** : toutes les règles de `CLAUDE.md` (org_id explicite, RLS dès la création,
  `REVOKE … FROM PUBLIC, anon` sur toute RPC SECURITY DEFINER, garde positive, `service_role` seul
  pour une RPC qui reçoit `org_id`, edges sous `requireOrgMembership` + `user_can`).
- **Continuité de service** : tout s'ajoute, rien n'est remplacé avant que la nouvelle version soit
  recettée. Migrations répétées sur `scripts/migration-rehearsal/`. Rien de visible tant que
  l'interrupteur est éteint pour l'entreprise. L'Assistant pièces actuel continue de marcher.
- **Documents** : 1 944 documents de fabricant rattachés aux modèles (486 notices pour 474 modèles,
  216 fiches techniques, 1 242 procédures), **598 PDF distincts, 1,3 Go**, tous issus du relevé
  Invicta, rangés dans `product-documents/${org}/equipment-models/site/` (un objet par contenu,
  partagé entre modèles). Aucun document déposé à la main sur un appareil client à ce jour.
- **Lisibilité mesurée** (8 notices) : 3 illisibles (Datura, Idol 7, Lodi 10 : 52 à 56 pages, les
  notices récentes de poêles à granulés, celles qui portent alarmes et entretien). Leurs polices
  décalent les lettres (`*OUSPEVDUJPO` = « Introduction »). Un décalage de +31 récupère l'essentiel,
  sans accents ni espaces. Les 5 lisibles sont surtout des vues éclatées et leur nomenclature.
- **Repères** : les repères d'une notice ne sont pas ceux du site (Antaya : 16 dans la notice, 17
  sur le site) ; une pièce se retrouve par sa **référence**, jamais par son repère.
- **Le site du fabricant coupe la connexion si on insiste** : on lit toujours NOTRE copie dans
  Storage, jamais le site.
- **Données client** : rien d'une fiche client ne part au modèle. Seuls partent l'appareil (marque,
  modèle, référence fabricant), ses documents, sa nomenclature, et le texte saisi, contrôlé par
  `controlerDemande` (`src/lib/assistantPieces.js` : refus si le texte contient le nom, le téléphone
  ou l'e-mail du client).
- **Place** : offre Pro, base à 402 Mo sur 8 Go inclus, fichiers à 1,6 Go sur 100 Go. Non limitant.

## 5. Approches considérées

- **A. La notice lue en entier (retenue).** Pour une question posée depuis une carte SAV ou un
  appareil, le modèle reçoit le texte vérifié des documents de CE modèle et sa nomenclature. Utile
  vite, sans index ni découpage. Limite : ne répond pas aux questions transverses, et envoie plus de
  texte par question (une notice de 56 pages ≈ 25 000 jetons) — coût à mesurer, atténué par la mise
  en cache du texte côté fournisseur.
- **B. L'index RAG d'abord.** Reprendre l'ingestion et la recherche d'Arpet pour tout le corpus.
  Une seule mécanique, mais le gros morceau (ingestion à reconstruire, n8n à quitter, banc à refaire)
  avant le premier service, et le problème des PDF illisibles affronté d'emblée sur 598 fichiers.
  **Écartée pour démarrer, elle vient ensuite** pour la GED et les questions transverses, sur le même
  socle et le même texte vérifié (§ 6.2), qui lui servira d'entrée.
- **Écartée : envoyer le PDF lui-même à chaque question.** L'API Claude lit un PDF (texte + image de
  chaque page), mais une notice de 56 pages coûterait à chaque question ce qu'on peut payer une fois.

## 6. Conception

### 6.1 Socle : palier, crédits, journal

**Palier de l'entreprise.** Une entrée `ia` dans le `CATALOGUE` de `src/lib/modules.js`
(`parDefaut: false`), écrite comme les autres par l'edge `baikal-admin` → `org_set_modules`.
`moduleActif(settings, 'ia')` vrai = version IA, faux = version simple. *Choix du cadrage* : on
réutilise le chemin d'activation existant plutôt que d'inventer un champ d'abonnement. Toute modif
de `modules.js` ⇒ `sync:tournee-engine` + redéployer `baikal-admin`.

**Interrupteur de mise en service.** Distinct du palier : tant qu'il n'est pas allumé pour une
entreprise, aucune fonction IA nouvelle n'apparaît, ni en simple ni en IA, et l'Assistant pièces
garde son comportement d'aujourd'hui (plafond de 10 par jour). *Choix du cadrage* : une seconde
entrée du `CATALOGUE`, `ia_service` (« Fonctions IA, mise en service », `parDefaut: false`), écrite
par `baikal-admin` comme le palier. On ne réutilise pas le module `assistant` : Mayer l'a déjà, la
nouveauté apparaîtrait chez elle dès le déploiement. Quand le service est ouvert à tous, `ia_service`
passe `parDefaut: true` puis disparaît, et `assistant` est retiré (Hermes devient l'étage 3 de la
fenêtre, § 6.3).

**Palier et interrupteur ne s'écrivent que par Baikal.** Constaté le 2026-11-28 : `public.
org_update_settings` (seule écriture des réglages depuis l'écran, migration `20260522`) fusionne
n'importe quelle clé de premier niveau, **y compris `modules`** : aujourd'hui, tout org_admin peut
s'ouvrir lui-même un module en appelant la RPC. Aucun écran n'écrit `modules` (recherche faite dans
`src/`). *Choix du cadrage* : la migration de cette tranche redéfinit `org_update_settings` pour
**refuser** (`RAISE … 'cle_reservee'`) tout patch qui CHANGE la valeur de `modules` ; une valeur
identique passe (au cas où un écran renverrait l'objet entier). Le correctif protège tous les
modules, pas seulement l'IA, et se vérifie en se mettant à la place d'un org_admin.

**Crédits.** Règles pures dans `src/lib/ia/credits.js` (testé, copié pour Deno par
`sync:tournee-engine`) :
- **Valeur** : 1 crédit = 0,01 $ de coût réel d'appel au modèle, arrondi au crédit supérieur.
  *Choix du cadrage*, pour que le crédit suive le coût réel (une recherche web Hermes ≈ 120 crédits (≈ 45 à l'origine, corrigé le 2026-11-29 : réglée aux jetons du relais au prix de `claude-opus-4-8`),
  une question à une notice ≈ quelques crédits).
- **Dotation mensuelle par palier** : constantes du module. **Valeurs provisoires à fixer par Eric**
  (§ 9) : simple 300 crédits (≈ 3 $), IA 5 000 crédits (≈ 50 $).
- **Mois** = mois civil à l'heure de Paris. Pas de remise à zéro écrite : le solde est la dotation
  moins la somme du mois en cours.
- **Prix affiché avant de lancer** : une estimation par usage (« ≈ 3 crédits »), tirée du module.
- **Épuisement** : l'outil retombe sur son chemin sans IA, avec un message qui le dit. En version
  simple, le message propose la version IA ; seul l'administrateur peut changer de palier.

**Écriture des crédits = deux RPC `service_role` seulement** (aucune écriture depuis le front) :
- `ia_credit_reserver(p_org_id, p_user_id, p_usage, p_credits_max)` : sous verrou par organisation
  (`pg_advisory_xact_lock`), vérifie que `consommé du mois + réservations ouvertes + p_credits_max ≤
  dotation`, crée une ligne `reservee`, rend son id ; sinon rend `{ ok: false, code:
  'credits_epuises', solde }` (pas de RAISE, pour que l'appelant affiche le repli). Garde positive.
- `ia_credit_regler(p_reservation_id, p_credits_reels, p_details jsonb)` : passe la ligne en
  `reglee` avec le coût réel (≤ la réserve, sinon plafonné à la réserve), ou en `annulee` si l'appel
  a échoué (rien n'est débité pour un échec du fournisseur). Une réservation non réglée au bout de
  15 minutes est considérée annulée par le calcul du solde.
- La dotation est lue par la RPC dans une table de paramètres de plateforme ou passée par l'edge
  depuis `credits.js` : **laissé au constructeur**, à condition qu'une seule définition existe.

**Journal = la même table**, `majordhome.ia_usages` : org_id, user_id, usage (clé du registre),
statut, crédits réservés et réels, coût en $, fournisseur, modèle, jetons entrée / sortie / cache,
durée, objet (`intervention_id`, `equipment_id`, `equipment_model_id`), code d'erreur, created_at.
**Jamais le texte de la question ni la réponse** (le texte peut citer un client malgré le contrôle).
RLS : lecture org_admin de l'organisation ; aucune policy d'écriture. Vue
`public.majordhome_ia_usages` en `security_invoker`, `REVOKE ALL … FROM PUBLIC, anon`,
`GRANT SELECT … TO service_role` sur la table.

**Écran de consommation** : tuile de Réglages « Utilisation de l'IA », org_admin : palier, crédits
restants ce mois, consommation par usage et par personne, 50 derniers appels. Règles d'affichage
dans un module pur.

**Garde-fous communs** (`supabase/functions/_shared/ia.ts`) : appartenance + module + droit
(`user_can`), contrôle du texte saisi, réservation de crédits avant l'appel, règlement après,
erreurs rendues en `{ data, error: code }` avec la table codes ↔ messages dans un module pur partagé
(comme `RAPPORT_SAV_CODES`). Une seule clé de fournisseur par edge, lue dans les secrets.

### 6.2 Texte vérifié des documents

Préparé **une fois par fichier** (par contenu, pas par modèle), réutilisé par toutes les questions
et plus tard par l'index RAG.

- **Table `majordhome.document_textes`**, rangée par **empreinte du contenu** (sha256 du fichier) :
  empreinte, portée (`commun` | `organisation`), org_id (NULL si commun), nombre de pages, méthode
  (`texte` | `decalage` | `lecture_image`), qualité (part de mots français, nombre de pages sans
  texte), texte par page (`jsonb` : `[{ page, texte }]`), statut (`pret` | `echec` | `en_cours`),
  erreur, préparé le. *Choix du cadrage* : un document **relevé sur le site du fabricant**
  (`equipment_documents.source` renseigné) est public et identique d'une entreprise à l'autre ; son
  texte est **commun** (comme la « couche app » d'Arpet) et préparé une seule fois pour toute la
  plateforme. Un document déposé à la main reste à son organisation. Unique (empreinte, portée,
  org_id). RLS : lecture d'un texte commun par tout membre authentifié, d'un texte d'organisation par
  ses membres ; écriture par RPC `service_role`. Le texte d'un document commun ne contient aucune
  donnée d'entreprise.
- **Contrôle de lisibilité** : module pur `src/lib/ia/lisibilite.js` (testé sur les notices
  mesurées, copié pour Deno) — part de mots français d'un petit lexique, seuil de 8 % mesuré
  (lisibles 16 à 30 %, illisibles 0 %). Un document sous le seuil n'est **jamais** envoyé tel quel.
- **Ordre des méthodes** : 1) couche texte du PDF ; 2) si illisible, décodage par décalage puis
  nouveau contrôle (seuil plus exigeant, accents absents assumés) ; 3) sinon **lecture par l'image** :
  le PDF est donné au modèle, qui transcrit page par page en gardant les numéros de page. *Choix du
  cadrage* : le décalage n'est gardé que s'il passe le contrôle ; il n'est pas une fin en soi.
- **Quand** : à la demande, à la première question posée sur un appareil dont un document n'a pas de
  texte prêt. L'écran le dit (« Préparation de la notice, une seule fois »). *Choix du cadrage* : pas
  de traitement de masse des 598 PDF pour cette tranche (coût proportionnel à l'usage, aucune charge
  sur la base). Un traitement de fond par lots pourra venir avec l'index RAG.
- **Coût de préparation** : **non débité** des crédits de l'entreprise pour un document commun
  (payé une fois par la plateforme, puisqu'il sert à toutes), mais journalisé dans `ia_usages` (usage
  `preparation_document`, crédits réels 0, coût réel renseigné). Un document d'organisation déposé à
  la main est débité comme une question, prix annoncé avant. *Choix du cadrage.* Garde-fou : au plus
  une préparation en cours par empreinte (la seconde demande attend la première).
- **Extraction du texte côté Deno** : bibliothèque laissée au constructeur (pdf.js / unpdf), à
  vérifier sur les 3 notices illisibles et les 5 lisibles avant de l'adopter.
- Lecture du fichier dans **notre** Storage, jamais sur le site du fabricant.

### 6.3 L'usage « Trouver la pièce ou la panne »

**Où** : à la place du bouton actuel « Trouver une pièce » (`TrouverPieceButton` /
`TrouverPieceModal`, `components/assistant/`), sur la fiche SAV (`SAVModelPartsSection`) et la carte
d'un appareil (`EquipmentPartsSection`). Même fenêtre, trois étages dans l'ordre :

1. **Dans la nomenclature et les catalogues** (existant, sans IA, sans crédit) : la saisie filtre la
   nomenclature du modèle (`chercherDansNomenclature`) et le bloc des catalogues relevés
   (`PiecesCatalogueBloc`).
2. **Demander à la notice** (nouveau, IA) : un bouton, avec le prix estimé en crédits.
3. **Chercher sur le web** (Hermes, existant, IA) : seulement sur clic, avec son prix estimé
   (≈ 120 crédits, corrigé le 2026-11-29 : ≈ 45 à l'origine). *Choix du cadrage* : le bouton n'apparaît qu'une fois l'étage 2 répondu (ou
   impossible : appareil sans modèle ni document), pour que l'on cherche dans le bon ordre. On ne
   paie donc jamais une question à la notice « pour rien » : elle aurait été posée de toute façon.

**Visibilité** : la fenêtre « Trouver la pièce ou la panne » apparaît là où `ia_service` est allumé.
Ailleurs, l'écran d'aujourd'hui ne change pas (bouton « Trouver une pièce » si `assistant`).

**Conditions de l'étage 2** : l'appareil est rattaché à un modèle fabricant
(`equipments.equipment_model_id`) qui a au moins un document. Sinon la fenêtre le dit et propose
« Choisir le modèle fabricant » (`EquipmentModelPicker`, existant) ou l'étage 3.

**Ce qui part au modèle** : marque, nom et référence fabricant du modèle ; texte vérifié de ses
documents (notices, procédures, fiches techniques ; ordre et plafond de longueur laissés au
constructeur, la notice d'abord) ; les lignes de sa nomenclature (repère, référence, désignation,
sans prix) ; le texte saisi, contrôlé. **Rien d'autre.** Le texte des documents est mis en cache côté
fournisseur pour que les questions suivantes sur le même modèle coûtent moins.

**Ce qui revient (format strict, sans type union)** : réponse courte en français ; citations
`[{ document, page }]` ; pièces `[{ reference, designation, pourquoi }]` ; étapes de diagnostic ou de
procédure si la question en appelle ; « rien trouvé dans les documents » quand c'est le cas.
**Vérification à la réception** (module pur `src/lib/ia/reponseNotice.js`, testé, copié pour Deno) :
- une pièce dont la référence est dans la nomenclature du modèle est **« trouvée »** et se pose sur
  la carte d'un clic ;
- une pièce absente de la nomenclature est montrée **« à vérifier, absente de la nomenclature »**, et
  ne se pose pas d'un clic ;
- une citation vers une page hors du document est retirée ;
- une réponse illisible (format non respecté) s'affiche en texte brut, jamais avalée.

**Gestes** :
- **« Mettre sur la carte SAV »** : écriture existante dans `sav_part_selections` (même écrivain que
  la sélection dans la nomenclature, mêmes gardes `selectionModifiable`, `peutIdentifierPieces`). Le
  devis se fait ensuite par le chemin existant (`PartsToSavQuote`, prix relu dans la nomenclature
  actuelle).
- **« Ouvrir la notice à la page »** : `LecteurEnLigne` / `LecteurDocument` existants, à la page
  citée.
- Depuis la carte d'un appareil sans demande SAV : « Mettre sur la demande SAV » existant
  (`PartsToSavDemand`).

**Réponses gardées** : *choix du cadrage* — comme les recherches Hermes (`assistant_recherches`,
rangées par appareil), chaque question à la notice et sa réponse vérifiée sont gardées, rattachées à
l'appareil et, s'il y en a une, à la carte SAV. Le technicien qui rouvre la carte retrouve la réponse
et peut poser la pièce plus tard sans repayer. Table propre ou extension d'`assistant_recherches` :
laissé au constructeur, avec RLS lecture membre de l'organisation, écriture par RPC `service_role`,
et la même règle que pour Hermes : le texte saisi a passé `controlerDemande`. Pas de purge dans
cette tranche (même règle qu'`assistant_recherches`).

**Droits** : la ressource existante `assistant_pieces` (action `use`, tous les rôles par défaut) est
reprise et rebaptisée « Recherche de pièces et pannes » dans le registre. Le technicien garde ses
limites existantes (lecture seule en Réalisé / facturé, `peutIdentifierPieces`).

**Modèles** : *choix du cadrage, à confirmer par la mesure* — Claude Haiku 5.5 pour la question,
Claude Sonnet 5.5 pour la lecture par l'image. Le modèle de chaque usage est une constante du
registre, pas un secret.

### 6.4 Banc d'évaluation

Repris de `Frontend-Baikal/eval/` (script Deno, appel de l'edge déployée en `service_role`, rapport
JSON + markdown), questions refaites :
- 15 à 20 questions SAV réelles sur des appareils Invicta qui ont une notice : les 7 recherches déjà
  faites, plus des questions de panne (alarmes, codes) et d'entretien ;
- pour chacune, l'attendu : référence(s) de la pièce, document et page, ou « absent de la notice » ;
- mesures : bonne pièce, page à ±1, refus juste, latence p50 / p95, coût par question, coût de
  préparation par document ;
- **les attendus sont validés par Eric** avant le premier passage.

Le banc tourne avant d'allumer l'interrupteur pour Mayer, puis à chaque changement de modèle ou de
consigne.

### 6.5 Mise en service

1. Migrations (tables, RPC, vue) répétées sur le harnais, appliquées sur le oui d'Eric ; rien de
   visible (interrupteur éteint).
2. Edges déployées sur le oui d'Eric.
3. Banc d'évaluation passé et lu avec Eric.
4. Interrupteur allumé pour Mayer, recette dans son navigateur.
5. L'ancien bouton « Trouver une pièce » est retiré **seulement après** la recette.

### 6.6 Hermes sur le socle

La recherche web garde son chemin (`assistant-pieces`, relais, cron). Pour une entreprise où
`ia_service` est allumé, son plafond de 10 par jour (`increment_assistant_quota`) est remplacé par
une réservation de crédits (120 crédits estimés — ≈ 45 à l'origine, corrigé le 2026-11-29 —, réglés aux jetons du relais au prix de `claude-opus-4-8`) ; ailleurs
le plafond reste. Les deux chemins coexistent le temps de la mise en service, puis le plafond est
retiré. Une seule mesure de consommation pour l'entreprise.

## 7. Continuité de service (rappel)

Tout est additif ; l'interrupteur éteint ramène exactement à l'outil d'aujourd'hui ; l'Assistant
pièces actuel continue de marcher jusqu'à son remplacement recetté ; la préparation des textes se
fait à la demande, sans traitement de masse ; aucune table existante modifiée, sauf l'ajout éventuel
d'une colonne de rattachement si le constructeur en démontre le besoin.

## 8. Laissé au constructeur

- Bibliothèque d'extraction de texte en Deno, et seuil exact du décalage.
- Ordre et plafond de longueur des documents envoyés quand un modèle en a plusieurs.
- Emplacement de la dotation mensuelle (table de plateforme ou constante passée par l'edge), à
  condition d'une seule définition.
- Découpage exact des edges (une edge `ia-notice` + réutilisation de `assistant-pieces`, ou autre).
- Libellés exacts de l'écran, dans le respect des règles de `CLAUDE.md` (messages courts, boutons
  `primary`, blocs gris au chargement).

## 9. Questions pour Eric (en attente)

1. ~~Palier de Mayer à la mise en service~~ — **tranché (Eric 2026-11-28)** : Mayer sert de banc
   d'essai en production. Elle est mise en **version IA**. Le palier se change dans Baikal à tout
   moment, ce qui permet de la passer en version simple le temps d'éprouver le parcours simple et
   l'épuisement des crédits, puis de la remettre en IA.
2. **Dotations mensuelles** — **arbitrage reporté (Eric 2026-11-28)**. Le constructeur pose les
   valeurs provisoires (simple 300 crédits ≈ 3 $, IA 5 000 crédits ≈ 50 $) en **une seule
   définition**, facile à changer, et l'écran de consommation sert à les recaler sur l'usage réel de
   Mayer. Rien d'autre n'en dépend.
