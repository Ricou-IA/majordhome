# Documents d'appareil : dépôt selon le profil, type reconnu par l'IA, bibliothèque

Date : 2026-12-01. Origine : recette de l'outil Documents (`docs/recette-2026-11-outil-documents.md`, A403, A404, A405).
Suite de `docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md` et de la règle R403 (migration `20261202_1`).

## 1. Pourquoi

Trois remarques d'Eric pendant la recette, sur la même fenêtre et la même donnée :

1. « Le type de dépôt doit dépendre du profil de l'utilisateur qui dépose. » Aujourd'hui tout rôle qui peut modifier un
   client, technicien compris, dépose pour un appareil, pour tout un modèle ou pour toute une marque. Or déposer pour un
   modèle ou une marque peut partager le contenu avec toutes les entreprises.
2. « Le type de document devrait être vu par l'IA. » Le déposant choisit à la main entre Notice, Vue éclatée, Fiche
   technique, Procédure et Autre, avec « Notice technique » présélectionnée. Ce choix décide pourtant du partage et de
   ce que lit « Demander à la notice ».
3. « Il faudrait un accès ailleurs pour voir les documents partagés, comme le ferait un tableau croisé, et ça facilite
   l'administration. » Un document partagé ne se voit aujourd'hui que depuis la carte d'un appareil, chez un client.

## 2. But, hors champ, à éviter

**But.** Déposer un document = choisir un fichier, rien d'autre pour un technicien. Le type est posé par l'IA. Seul un
profil habilité choisit une portée large. Une page montre les documents partagés et ceux de l'entreprise, en tableau
croisé, et sert à les administrer.

**Hors champ.** La couche « dossier » (documents d'un client) reste non traitée par l'ingestion. Le traitement du stock
(290 documents en attente) reste une décision à part. Brancher « Demander à la notice » sur la recherche. L'assistant.
Reclasser les 1 944 documents relevés chez le fabricant : leur type vient du site du fabricant, on n'y touche pas.

**À éviter absolument.** Un document propre à un client dont le contenu part chez les autres entreprises. Un dépôt qui
attend une réponse de l'IA. Un document qui reste indéfiniment « en cours de classement ». Une page qui affiche « aucun
document » quand la lecture a échoué.

## 3. Ce qui existe

- `majordhome.equipment_documents` : `document_type` (contrôle : `notice`, `vue_eclatee`, `fiche_technique`,
  `procedure`, `autre`), `scope` (`appareil`, `modele`, `marque`), `source` (non nul = relevé chez le fabricant).
  Insertion sous `role_can(org, 'clients', 'edit')`, quelle que soit la portée. Un utilisateur ne modifie que `label`
  et `document_type` (droits par colonne).
- Couche d'un document : `coucheDuDocument(type, portée)` et, en base, `majordhome.rag_enfiler_equipment_document` :
  portée « appareil » → dossier ; sinon type de produit → commune ; sinon entreprise. Un changement de type remet le
  document en file avec sa nouvelle couche (`trg_rag_maj_equipment_document`).
- Fenêtre de dépôt : `EquipmentDocumentUploadModal.jsx`, portées par `porteesProposees`
  (`src/lib/catalogue/documentsAppareil.js`).
- Ingestion : edge `documents-ingestion` (cron chaque minute, `MDH_CRON_SECRET`), texte par `lirePdfTexte` puis
  `choisirMethode`, appels au modèle par `appelerClaude` (`_shared/ia.ts`), coût journalisé dans `ia_usages`.
- Bibliothèque commune au 2026-12-01 : 299 documents, tous Invicta, tous relevés (173 notices, 82 procédures,
  44 fiches techniques), 9 prêts, 290 en attente ; un document sert de 2 à 176 modèles ; deux entreprises (Mayer,
  Cimaj) en portent les sources. Seuls les 9 documents préparés ont une copie dans le compartiment `documents-communs`.
- Aucune notion d'administrateur de la plateforme dans l'application : `core.is_super_admin()` existe en base, l'écran
  ne s'en sert nulle part.

## 4. Approches

**Type reconnu par l'IA : quand ?**

- *Avant le dépôt* : l'IA lit le fichier, propose un type, l'utilisateur confirme. Écarté : le dépôt attend l'IA, et la
  fenêtre garde une étape que le geste ne demande pas.
- *Après le dépôt, en tâche de fond* (retenu) : le document est déposé « à classer », le passage suivant du cron le
  classe. Le dépôt ne dépend jamais de l'IA. Coût : une minute sans type à l'écran.
- *Règles sans IA* (nom du fichier, mots du texte) : écarté comme voie principale, trop fragile ; gardé pour l'image,
  classée « autre » sans appel.

**Portée selon le profil : où tenir la règle ?**

- *À l'écran seulement* : écarté, la base accepterait encore le dépôt (un écran ancien en cache suffirait).
- *Dans la grille des droits, tenue en base* (retenu) : un droit de plus, réglable par profil, profils maison compris,
  et la règle d'insertion le vérifie.

**Bibliothèque : où ?**

- *Tout dans Baikal* (console de la plateforme) : écarté, la lecture doit servir aux techniciens dans leur outil.
- *Lecture dans Majord'home, administration dans Baikal* (retenu, Eric 2026-12-01) : la page de Majord'home se lit par
  tous les rôles et ne porte aucun geste d'administration ; les gestes sont à l'administrateur de la plateforme
  (« pour l'instant c'est moi, on ouvrira plus tard les droits »), qui agit depuis Baikal.
- *Administration dans Majord'home par une liste de comptes* : écarté par Eric au profit de Baikal.

## 5. Conception

### 5.1 Dépôt selon le profil

- Registre des droits : ressource `documents`, libellé « Documents d'appareil », deux actions.
  - `view` : ouvrir la bibliothèque. Défaut : responsable, commercial et technicien oui.
  - `deposer_large` : « Déposer pour un modèle ou une marque ». Défaut : responsable oui, commercial non, technicien non
    (l'administrateur de l'entreprise a tout, comme partout).
  Défauts en base générés du registre, comme pour toute ressource.
- Règle d'insertion de `equipment_documents` : la portée « appareil » reste sous `clients.edit` ; les portées « modèle »
  et « marque » exigent en plus `role_can(org, 'documents', 'deposer_large')`.
- Fenêtre : `porteesProposees` reçoit le droit. Sans lui, la section « Pour qui ? » n'est pas affichée et le document
  est déposé pour l'appareil. Avec lui, les trois choix, « Cet appareil » présélectionné.
- Retrait : inchangé (`peutRetirerDocument`).
- **Changer le type est tenu de la même façon** (relecture du 2026-12-01 : aujourd'hui tout rôle qui a `clients.edit`
  peut modifier `document_type`, donc passer un document de modèle d'« autre » à « notice » et le faire partager).
  En base : changer le type d'un document de portée « modèle » ou « marque » exige `documents.deposer_large` ; un
  document de portée « appareil » reste sous `clients.edit` (il n'est jamais partagé).

### 5.2 Type reconnu par l'IA

- La fenêtre n'a plus de choix de type. Un PDF est déposé avec le type `a_classer` (valeur ajoutée au contrôle de la
  colonne) ; une image est déposée `autre`, sans appel à l'IA.
- `a_classer` n'est pas un type de produit : jusqu'au classement, le document n'est ni partagé ni lu par « Demander à la
  notice ». À l'écran il porte « Classement en cours ». **Il n'entre pas dans la file de l'ingestion** tant qu'il est à
  classer (la mise en file ne fait rien pour ce type) : c'est le changement de type qui l'y met, avec sa vraie couche.
- La commande du cron réveille l'edge aussi quand un document est à classer (aujourd'hui elle ne le fait que pour la
  couche commune, une copie à purger ou un rattrapage) : sans cela le classement n'aurait jamais lieu.
- Classement, dans `documents-ingestion`, à chaque passage, avant l'ingestion :
  - liste des documents `a_classer` (toutes entreprises, toutes portées), les plus anciens d'abord, dix au plus ;
  - texte par `lirePdfTexte` puis `choisirMethode` ; on garde les trois premières pages retenues, 6 000 caractères au
    plus ; aucune page lisible ⇒ `autre`, raison `illisible`, sans appel ;
  - un appel à `claude-haiku-5-5`, réponse forcée par un outil strict : `type` (l'un des cinq), `donnees_client`
    (vrai si le document nomme une personne, une adresse de particulier, ou est un devis, une facture, un courrier),
    `raison` (une phrase) ;
  - `donnees_client` vrai ⇒ le type écrit est `autre`, quel que soit le type lu, et la trace porte `partage_bloque` :
    tant qu'elle le porte, la base refuse de redonner à ce document un type de produit si sa portée est « modèle » ou
    « marque ». L'entreprise ne lève pas ce blocage ; pour partager, on redépose un fichier sans donnée de client ;
  - écriture par une RPC du serveur qui ne touche que les lignes encore `a_classer` : un type corrigé à la main entre
    temps n'est jamais écrasé ;
  - trois échecs, ou 24 heures sans classement ⇒ `autre`, raison `non_classe`.
- Trace : nouvelle colonne `equipment_documents.classement` (jsonb : type lu, données de client, raison, modèle, date),
  écrite par le serveur seul. Elle dit à l'écran pourquoi un document est « autre ».
- Coût : de l'ordre de 0,001 $ par document, payé par la plateforme, journalisé dans `ia_usages` (usage
  `classement_document`, 0 crédit pour l'entreprise).
- Le partage découle sans code nouveau : le type écrit remet le document en file avec sa couche. Un contenu n'est donc
  partagé que si un profil habilité a choisi une portée large, que l'IA a reconnu un document de produit et qu'elle n'y a
  vu aucune donnée de client. Dans le doute, il reste à l'entreprise.
- Correction : l'administrateur de l'entreprise change le type d'un document déposé par son entreprise, depuis la ligne
  du document sur la carte de l'appareil (menu « … », « Changer le type »). Le droit par colonne existe déjà.
- **Ce qui part au modèle** : le début du texte de chaque PDF déposé, y compris un document propre à un client (une
  facture porte son nom). C'est le même fournisseur, et la même nature de donnée, que « Demander à la notice », qui lui
  envoie déjà le texte entier des documents d'un appareil. Rien d'autre n'est envoyé : ni le nom du client de la fiche,
  ni l'appareil, ni le nom du fichier.

### 5.3 Bibliothèque

- Page « Bibliothèque », route `/bibliotheque`, entrée de menu du groupe « outils », droit `documents.view`.
- Contenu : les documents de la couche commune et ceux de la couche entreprise de l'organisation. Jamais ceux d'un
  dossier de client.
- Tableau croisé : une ligne par marque, dépliable en modèles ; une colonne par type ; dans chaque case le nombre de
  documents. Modèles affichés : ceux du référentiel de l'entreprise qui ont au moins un document, ou qui sont installés
  chez un de ses clients (un modèle installé sans notice se voit donc : case vide). Les documents sans modèle connu de
  l'entreprise vont sous « Autres modèles » de leur marque.
- Ce qu'on compte : des documents DISTINCTS. Un document qui sert 176 modèles apparaît sous chacun, mais compte une
  fois dans le total de sa marque, de sa colonne et de la bibliothèque (le total général retombe sur 299 aujourd'hui).
- Clic sur une case : la liste de ses documents (titre, type, état pour la recherche, origine : fabricant, déposé,
  trouvé sur le web), ouverture du PDF. État d'un document partagé : prêt, en attente, en cours, en échec. Un document
  propre à l'entreprise porte « non indexé » (sa couche n'est pas traitée), jamais « en attente ».
- Filtres : marque, type, état, origine, « partagé » ou « propre à l'entreprise ». Recherche par nom de modèle.
- Ouverture d'un PDF : par le fichier de l'entreprise quand elle en a un, sinon par la copie commune, sinon « pas
  encore disponible ».
- Une entreprise ne voit jamais qui a apporté un document partagé.
- Lecture en échec ⇒ un bandeau d'erreur, jamais un tableau vide.
- Règles du tableau (regroupement, totaux, filtres) dans un module pur testé ; la page ne calcule rien.
- **Administration : dans Baikal, pas dans cette page** (Eric 2026-12-01 : son compte est administrateur de Baikal,
  « je pense que c'est le plus adapté »). Majord'home expose les gestes comme des actions de l'edge
  `baikal-admin` (même garde que l'activation des modules : en-tête `X-Baikal-Key`, `MDH_BAIKAL_KEY`), sur un document
  commun :
  - lister les documents communs avec ce que la page ne montre pas (raison d'un échec, coût, entreprise qui a apporté
    un document déposé) ;
  - « Préparer maintenant » : le fait passer devant la file ;
  - « Relancer » : après un échec ;
  - « Retirer du partage » : seulement pour un document DÉPOSÉ par une entreprise ou trouvé sur le web, jamais pour un
    document relevé chez le fabricant (il est public, et le relevé suivant le remettrait). Le document repasse « autre »
    avec `partage_bloque` : il quitte la couche commune, son fichier reste chez l'entreprise qui l'a déposé.
  Chaque geste est journalisé (qui, quand, quel document), comme les changements de modules.
- L'écran de Baikal qui appelle ces actions se construit dans le dépôt de Baikal : hors de ce cadrage. Tant qu'il
  n'existe pas, les actions sont appelables par leur adresse.
- Aucun compte de Majord'home n'a de rôle particulier pour cela : dans cette base, ni le compte de test de Mayer ni
  l'adresse d'Eric ne sont « super administrateur », et c'est sans conséquence puisque Baikal s'authentifie par sa clé.
- L'ouverture de gestes à des profils d'entreprise se fera plus tard par la grille des droits.

## 6. Ordre de livraison

1. **Dépôt selon le profil** (droit, règle en base, fenêtre). Petit, utile seul.
2. **Type reconnu par l'IA** (valeur `a_classer`, colonne `classement`, étape de classement, fenêtre sans type,
   « Changer le type »). Dépend du 1 pour la fenêtre.
3. **Bibliothèque** (lecture, puis administration). Indépendante des deux autres.

Chaque pièce se met en service à part : migration répétée sur le harnais puis essai annulé en production, edge
redéployée, site poussé, chacun sur le oui d'Eric, puis recette dans son navigateur.

## 7. Laissé au constructeur

Le nom exact des RPC et de la vue de lecture ; la forme du texte de la consigne de classement ; la place de l'entrée de
menu dans son groupe ; le dessin du tableau croisé (composants de `src/components/ui`).

## 8. Choix faits sans Eric, à relire

- Défaut de `deposer_large` : responsable seulement.
- Une image est classée « autre » sans IA.
- Un PDF sans page lisible est classé « autre » sans lecture par l'image (0,018 $ la page évités).
- Le début du texte de tout PDF déposé part au modèle, documents de client compris.
- La correction du type par l'administrateur de l'entreprise se fait depuis la carte de l'appareil.
- Changer le type d'un document de modèle ou de marque exige le même droit que le déposer ainsi.
- Un document où l'IA a vu une donnée de client ne peut plus être partagé par l'entreprise.
- « Retirer du partage » ne s'applique pas aux documents relevés chez un fabricant.
- Le tableau compte des documents distincts ; il montre aussi les modèles installés sans document.

## 9. Tranché par Eric avant le plan

1. **L'IA lit-elle aussi un document déposé pour un seul client ?** **Tranché par Eric le 2026-12-01 : oui, elle les
   lit.** Le début du texte de tout PDF déposé part donc au modèle, facture ou devis compris ; ce document reste au
   dossier du client et n'est jamais partagé. (Voie écartée : pas d'IA pour « cet appareil », une coche « C'est la
   notice de cet appareil ».)
2. **Comment reconnaître l'administrateur de la plateforme ?** **Tranché par Eric le 2026-12-01 : dans Baikal.** Les
   gestes passent par l'edge `baikal-admin` ; la page de Majord'home reste en lecture. (Voie écartée : une liste de
   comptes de Majord'home tenue côté serveur.)
