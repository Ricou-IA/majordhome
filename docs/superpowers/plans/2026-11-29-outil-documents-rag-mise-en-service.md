# Outil Documents (RAG) — mise en service

> Construit du 2026-11-29 au 2026-11-30 (commits `222e538` → dernier commit `docs(rag)`), relu tâche par tâche pour
> les migrations A et B et pour les edges, puis en entier. **Rien n'est appliqué, déployé ni poussé.**
> **Chaque geste ci-dessous se fait sur le oui d'Eric, un geste à la fois.**
> Plan : `2026-11-29-outil-documents-rag.md`. Spec : `../specs/2026-11-29-outil-documents-rag-design.md`.

## Ce qui est prouvé, ce qui ne l'est pas

| Pièce | Preuve aujourd'hui |
|---|---|
| Règles pures (`src/lib/documents/*`) | 54 tests (`node --test "scripts/documents/*.test.mjs"`) |
| Migration A `20261201_1` (tables, file, couches, déclencheurs) | harnais local, `assert-rag-documents.sql` (a) à (k) |
| Migration C `20261201_3` (mesure, état de la file, cron) | harnais local, `assert-rag-ingestion.sql` (a) à (d) ; `cron.schedule` et le coffre y sont des bouchons |
| Migration B `20261201_2` (vecteurs, `rag_rechercher`) | essai annulé en production réussi le 2026-11-30 (`assert-rag-recherche.sql`, index HNSW compris) ; pgvector est absent du harnais local |
| Edges `documents-ingestion`, `documents-rechercher`, `ia-notice` (refactor) | typage Deno (`deno check`) ; **jamais exécutées** |
| Écran (plus de bouton « Préparer la notice », mention de partage) | build ; **jamais vu dans un navigateur** |

## Fait le 2026-11-30

- Relecture finale par deux relecteurs indépendants, corrections commitées (`201815fd`).
- **Étape 1 — essai annulé en production, sur le oui d'Eric, 08 h 36** : pgvector 0.8.2 ; transaction unique prouvée
  sur une table témoin ; `ESSAI_OK assert-rag-recherche (a)-(h)` en 1,9 s, du premier coup — migrations `20261201_1`,
  `_2` et `_3` jouées à la suite, recherche vectorielle passée par l'index HNSW, accès par couche, filtres, droits.
  Annulation constatée deux fois : par le script (3 objets absents) et par une lecture indépendante (aucune table ni
  fonction `rag_*`, aucun déclencheur, pas de cron, pas de compartiment, pas de règle de stockage, pas de table
  témoin, aucune fixture, aucune migration inscrite).
- **Étape 3 — secrets** : `OPENAI_API_KEY`, `MDH_CRON_SECRET` et `MDH_IMPORT_SECRET` sont présents (constat par leur
  nom). La clé OpenAI date du 2026-08-10 : sa validité et son crédit ne seront connus qu'au premier appel.
- **Étape 4 — migrations en production, sur le oui d'Eric, 09 h 19 UTC** : `20261201_1` (2,0 s), `_2` (0,4 s), `_3`
  (1,2 s), chacune dans une transaction avec son inscription au registre (`20261130091934`, `…36`, `…38`), délai de
  verrou de 3 s. Constaté ensuite :
  - 20 fonctions `rag_*` : aucune ouverte à `anon` ; ouvertes à `authenticated` : `public.rag_rechercher` et
    `majordhome.rag_peut_lire` seulement ; les autres à `service_role` (les cinq fonctions de déclencheur à personne) ;
  - 6 tables `rag_*`, toutes sous RLS, aucune lisible par `anon`, aucune écriture pour `authenticated` ; lecture de
    `rag_passages` et `rag_sources` sous leurs règles, `rag_documents` par colonne ;
  - **299 documents communs en file, priorité 0, en attente** (1 944 sources = les 1 944 documents d'appareil, types
    notice, fiche technique et procédure) ; 0 passage ; **aucun document en priorité 1 : rien ne part** ;
  - cron `documents-ingestion` actif chaque minute, premier passage réussi sans appel (aucun travail) ;
  - compartiment `documents-communs` privé et sa règle de lecture ; index `rag_vecteurs_openai_3_small_idx` ;
  - `permissions-coherence.mjs` : 0 erreur ; la vue `majordhome_ia_usages` se lit toujours.
- **Étape 6 — edges déployées, sur le oui d'Eric, 11 h 12 UTC** : `ia-notice`, puis `documents-ingestion`, puis
  `documents-rechercher` (`--use-api`, copies Deno à jour). Contrôles : appel sans jeton → 401 sur les trois ;
  `documents-ingestion` action `etat` avec le secret d'import → 200 et la file (299 documents communs en attente,
  priorité 0, aucun mesuré) ; mauvais secret → 401 ; action `traiter` avec le secret d'import → 401 (réservée au
  cron) ; journaux : démarrages seuls, aucune erreur. Après déploiement : file inchangée, aucun passage noté, aucun
  usage IA, cron 114 passages réussis sans appel. **Non éprouvé : un vrai traitement** (copie, découpage, vecteurs)
  et `ia-notice` / `documents-rechercher` appelées par un utilisateur connecté.
  À partir de maintenant, ouvrir « Trouver la pièce ou la panne » sur un appareil met ses notices en priorité 2 :
  le cron les prépare (appels payés par la plateforme).
  Sept documents de la file ont déjà leur texte préparé (recette du socle IA) : pour eux, seuls les vecteurs sont à
  payer — dont « RACCORDEMENT THERMOSTAT EXTERNE N100 » (1 page), « datasheet » (2 pages) et la notice
  « NUOVA NOLA-LODI 7-10 » (56 pages).
- **Premier vrai traitement, sur le oui d'Eric, 11 h 38 UTC** : « RACCORDEMENT THERMOSTAT EXTERNE N100 » (procédure
  d'une page, texte déjà prêt) passé en priorité 1 par une écriture ciblée. Pris par le cron à la minute suivante,
  **prêt en 5 s** : copie dans `documents-communs` (81 600 octets), 2 passages (génération 1), 2 vecteurs de 1 536
  composantes, bail rendu, passage noté dans `rag_ingestion_runs` (1 traité, 0 erreur), réponse du cron 200,
  usage `vecteurs_document` journalisé (395 jetons, 0,00001 $, 0 crédit). **La clé OpenAI fonctionne.**
- **Première recherche réelle** (`node scripts/documents/essai-question.mjs "<question>"`, lecture seule, au nom d'un
  administrateur de Mayer) : « comment raccorder un thermostat externe » → les 2 passages du document, trouvés par
  les vecteurs ET par les mots (similarité 0,70 et 0,63), 2 s vecteur compris ; « stand by » en mots seuls → le bon
  passage, 0,4 s ; « quelle est la capitale de l'Australie » → aucun passage (le seuil écarte le hors-sujet).
  **Non éprouvé** : l'edge `documents-rechercher` et `ia-notice` appelées par un utilisateur connecté (recette).
- **Constat de qualité** : ce document est écrit tout en capitales, et le découpage a pris une ligne en capitales pour
  un titre de section — la page est coupée en deux au milieu d'une phrase (« ACTIVER LA FONCTION STAND BY EN » /
  « APPUYANT 4 SECONDES SUR TOUCHE 3 »). La recherche le retrouve quand même ; à corriger dans `decoupage.js` (une
  ligne n'est pas un titre quand toute la page est en capitales), puis ré-indexer (`DECOUPAGE.version`).
- **Étape 8 — notices du banc, sur le oui d'Eric, 11 h 55 à 12 h 05 UTC**, une par une :
  - prêtes, chacune en 3 à 5 s de traitement : NUOVA NOLA-LODI 7-10 (87 passages, 0,0008 $ — texte déjà prêt),
    Antaya (12), Astana (9), ELO L (16), FOYER EOS 700 (13) — texte lisible directement, aucune lecture par
    l'image, 0,0001 $ de vecteurs chacune ;
  - **Notice DATURA 6-9 : mise en PAUSE (priorité 0) à 12 h 05**, traitement non terminé. Elle a 56 pages dont 18
    décodées (police décalée) et **38 à lire par l'image** (j'en attendais une dizaine, par analogie avec la Lodi).
    Le chemin payant fonctionne : un lot de 4 pages par passage du cron (20 à 26 s l'appel, `claude-sonnet-5-5`),
    rendu « budget » puis repris à la minute suivante, 5 lots écrits et journalisés, aucune erreur. Coût : 0,336 $
    pour 20 pages, soit **≈ 0,017 $ la page lue par l'image** ; il reste 18 pages (≈ 0,30 $).
    **`COUT_LECTURE_PAGE_USD` (0,0095 $) sous-estime donc de près de moitié** : à corriger avant la mesure du stock.
  - IDOL 7-10 : pas commencée (police décalée elle aussi, coût inconnu tant qu'elle n'est pas mesurée).
  - Dépense du jour : 0,337 $ (lecture par l'image 0,336 $, vecteurs 0,001 $). J'avais annoncé moins de 0,50 $ pour
    les sept notices : l'estimation était fausse, d'où la pause.
- **Étape 9 — banc partiel** (11 questions dont la notice est prête ; Datura et Idol 7 exclues), rapports dans
  `scripts/ia/out/banc-recherche-2026-11-30-1305*.md` :
  - vecteurs + mots : **9 trouvées sur 10 notées**, rang réciproque moyen 0,80 (7 au rang 1, 2 au rang 2), 0,6 à
    2,4 s par question, vecteur de la question compris ;
  - mots seuls : 9 sur 10, rang réciproque moyen 0,57, 0,3 à 0,8 s ;
  - seule question manquée : « 1251114300 » seule → aucun passage. Vérifié : la référence n'est imprimée dans aucun
    passage (elle vient de la nomenclature du modèle, pas de la notice). La question échoue à juste titre ; elle
    doit sortir du banc de recherche, ou la recherche doit aussi lire la nomenclature (à trancher avec l'assistant) ;
  - « Lodi 10 vitre », sans filtre d'appareil : la notice Lodi au rang 1 ;
  - attendus toujours non validés par Eric.
- **Étape 8, suite — Datura et Idol 7 terminées, sur le oui d'Eric, 12 h 48 à 13 h 07 UTC** :
  - Notice DATURA 6-9 : prête, 96 passages, 56 pages dont 38 lues par l'image, **0,71 $** ;
  - IDOL 7-10 : prête, 90 passages, 52 pages dont 40 lues par l'image, **0,70 $** ;
  - lecture par l'image : 22 appels à `claude-sonnet-5-5`, 0 erreur, 24 s en moyenne (50 s au plus), 1,40 $ pour
    78 pages, soit **0,018 $ la page** ; un lot de 4 pages par passage du cron, donc environ 10 minutes par notice ;
  - aucune page non transcrite sur les 8 documents ; 26 passages du cron, 0 erreur, aucune réponse hors 200 ;
  - **dépense totale de la journée : 1,41 $** (vecteurs : 0,0025 $ pour les 8 documents), aucun crédit débité à Mayer ;
  - file : 8 documents prêts, 291 en attente en priorité 0.
- **Étape 9 — banc complet (22 questions, 20 notées)**, rapports `scripts/ia/out/banc-recherche-2026-11-30-140*.md` :

  | Mode | Trouvées | Rang réciproque moyen | Durée |
  |---|---|---|---|
  | vecteurs + mots, borné à l'appareil | **18 / 20 (90 %)** | 0,79 (14 au rang 1) | médiane 0,6 s, 95ᵉ centile 1,6 s |
  | mots seuls, borné à l'appareil | 17 / 20 (85 %) | 0,54 | ≈ 0,3 s |
  | vecteurs + mots, toute la couche commune | 15 / 20 (75 %) | 0,49 | ≈ 0,5 s |

  - Les deux manquées du premier mode : « 1251114300 » seule (la référence n'est dans aucune notice) et « Quelle est
    la bougie d'allumage de ce poêle ? » sur la Datura — le mot « bougie » n'y figure que dans la légende d'un schéma
    (pages 52-53), et la référence de la pièce n'est pas dans la notice. Ce sont des questions de NOMENCLATURE : la
    lecture de la notice en entier y répondait (18 / 20 au banc de la notice) parce qu'elle recevait aussi la
    nomenclature du modèle. **L'assistant devra chercher dans les documents ET dans la nomenclature.**
  - Sans filtre d'appareil, les notices des poêles à granulés se ressemblent (Datura, Idol, Lodi) : le bon passage
    sort plus bas ou pas du tout. **Borner la recherche à l'appareil quand on le connaît compte pour 15 points.**
  - Les vecteurs apportent le classement (0,79 contre 0,54) plus que le rappel (18 contre 17).
  - Attendus toujours non validés par Eric.
- Les 17 premiers commits sont partis sur `origin/main` à 08 h 21 dans le push d'une autre session : la mention de
  partage au dépôt d'une notice est visible en production avant que le partage existe.

## Ordre des gestes

1. **Essai annulé en production** (rien n'est conservé ; quelques secondes de verrous sur `equipment_documents` et
   `storage.objects`, hors des passages des crons lourds) :

   ```
   node scripts/documents/essai-en-prod.mjs --absent majordhome.rag_documents,majordhome.rag_vecteurs,public.rag_rechercher supabase/migrations/20261201_1_rag_documents.sql supabase/migrations/20261201_2_rag_vecteurs_recherche.sql supabase/migrations/20261201_3_rag_ingestion_cron.sql scripts/documents/assert-rag-recherche.sql
   ```

   Le script vérifie d'abord la version de pgvector (0.8.2 lue en production le 2026-11-30 ; il en faut 0.8.0), puis
   **prouve sur une table témoin** que l'API joue plusieurs instructions en une seule transaction (table créée,
   exception, table absente) — sans cette preuve rien n'est envoyé. L'envoi pose un délai de verrou de 3 s.
   Attendu : `ESSAI_OK assert-rag-recherche (a)-(h)`, puis le constat que les trois objets n'existent plus. Toute
   autre erreur = défaut à corriger avant d'aller plus loin (la migration B n'a jamais tourné : en attendre un).
   L'essai force le passage par l'index HNSW (`(a bis)`) : un échec à cet endroit dit que la recherche balaierait
   toute la table en production.
2. **Harnais local** rejoué sur une photo du jour : `20261130_2`, `20261130_3`, `20261201_1`, `20261201_3` avec
   `assert-rag-documents.sql` et `assert-rag-ingestion.sql`.
3. **Secret du service de vecteurs** : `OPENAI_API_KEY` présent dans les secrets des edges (vérifié par son NOM,
   jamais par sa valeur). S'il manque, Eric crée la clé chez le fournisseur et la pose lui-même. Sans lui,
   l'ingestion rend les documents à la file (`vecteurs_indisponibles`) et la recherche tourne par mots seuls.
4. **Migrations en production**, dans l'ordre `20261201_1`, `_2`, `_3`, inscrites au registre. Puis constater :
   - `has_function_privilege('anon' | 'authenticated', …)` faux pour toutes les RPC `rag_*`, sauf
     `public.rag_rechercher` et `majordhome.rag_peut_lire` (ouvertes à `authenticated`, fermées à `anon`) ;
   - `has_table_privilege('anon', …)` faux sur `rag_documents`, `rag_sources`, `rag_passages`, `rag_vecteurs`,
     `rag_ingestion_runs`, `rag_copies_a_purger` ;
   - `node scripts/permissions-coherence.mjs --env .env.local` § 6 ;
   - `SELECT priorite, statut, count(*) FROM majordhome.rag_documents GROUP BY 1, 2` : le stock est en priorité 0,
     en attente — **rien ne part tout seul** ;
   - `SELECT jobname, schedule FROM cron.job WHERE jobname = 'documents-ingestion'`.
5. `npm run sync:tournee-engine` (diff vide attendu, hors fins de ligne), `npm run audit:quality`.
6. **Déployer** `ia-notice`, puis `documents-ingestion`, puis `documents-rechercher` (`--use-api`). Contrôle :
   appel sans jeton → 401 ; `documents-ingestion` action `etat` (secret d'import) rend la file ; journaux sans erreur.
   `ia-notice` ne se déploie jamais avant les migrations (elle appelle `rag_document_prioriser`).
7. **Pousser `main`** ; déploiement Vercel `READY`. Rien de visible hors d'un appareil dont le module `ia_service` est
   ouvert (Mayer).
8. **Les 8 notices du banc en priorité 1**, une par une (requête d'écriture ciblée, montrée à Eric avant envoi ;
   moins de 10 Mo chacune, une seule à lire par l'image pour commencer) → le cron les prépare. Suivre, chaque minute :
   la ligne de `rag_ingestion_runs` (une par passage ; `pages_non_transcrites` dans son détail), `rag_documents`
   (`statut`, `erreur`, `rendus`), les codes de `net._http_response` (546 ou 504 = edge tuée), `ia_usages` (usages
   `preparation_document` et `vecteurs_document` : c'est LUI le coût, `rag_documents.cout_usd` n'est qu'un plancher),
   `document_textes.qualite` de chaque document dit prêt. **Retirer le cron** (`cron.unschedule('documents-ingestion')`)
   si un document reste `en_cours` plus de 10 minutes.
   Coût attendu : nul pour les notices déjà préparées par la recette (leur texte existe), environ 0,01 $ par page à
   lire par l'image sinon, plus les vecteurs (≈ 0,02 $ le million de jetons).
9. **Banc de recherche** : `node scripts/documents/banc-recherche.mjs`, puis `--mots-seuls` et `--sans-filtre`.
   Rapport dans `scripts/ia/out/`. C'est le premier passage réel de `rag_rechercher` : relire les passages rendus
   avant de regarder le taux.
10. **Choix du modèle de vecteurs** (Eric : « repartir sur autre chose c'est compliqué après ») : le changement est
    prévu (vecteurs rangés par modèle), mais l'action qui calcule un second modèle à côté n'est pas écrite. Si la
    comparaison est voulue avant de traiter le stock : écrire cette action (index du modèle par migration, calcul par
    `rag_passages_a_vectoriser`), clé d'un fournisseur hébergé en Europe créée par Eric, banc sur les 8 notices avec
    chaque modèle. Sinon : départ sur `openai/text-embedding-3-small`, bascule possible plus tard au prix d'un
    recalcul des vecteurs (pas des textes ni des passages).
11. **Mesure du stock** : `documents-ingestion` action `mesurer` (aucun appel payant) jusqu'à ce que `etat` n'annonce
    plus de document à mesurer ; présenter à Eric le nombre de documents, de pages à lire par l'image et le montant
    estimé. **Sur son oui seulement**, le stock passe en priorité 1 (par tranches : un document scanné avance
    d'environ 8 pages par minute).
12. **Recette dans le navigateur** (skill `recette-navigateur`) : déposer une notice sur un appareil (mention de
    partage affichée, type « Autre » sans mention), ouvrir « Trouver la pièce ou la panne » (pas de bouton
    « Préparer la notice », « en préparation » puis prête sans recharger), poser une question, vérifier en base
    `rag_documents`, `rag_passages`, `rag_vecteurs`, `rag_ingestion_runs`.

## À trancher par Eric

- **Texte de la mention de dépôt** : « Document de produit : son contenu sera consultable par toutes les entreprises.
  Pour un document propre à ce client, choisissez « Autre ». »
- **Type par défaut du formulaire de dépôt = « notice »**, donc partagé par défaut : le garder, ou partir de « Autre ».
- **Couche dossier** (documents propres à un client) : construite, rien n'y est ingéré.
- **Un document commun déposé à la main part avec sa dernière source** (le cadrage disait « reste ») : un document mal
  classé ne doit pas rester partagé, mais un document déposé par A et retiré par A disparaît pour B.
- **Question d'une recherche sans client nommé** : elle part au service de vecteurs sans contrôle du nom d'un client.
- **Module `ia_service`** : contrôlé par l'edge de recherche seulement. La fonction `rag_rechercher` s'appelle aussi
  en direct par un membre connecté d'une entreprise sans le module (il n'y lit que la couche commune et ses propres
  couches, rien d'une autre entreprise). Le contrôler aussi en base, ou l'assumer.
- **Le même PDF relevé chez le fabricant puis déposé à la main** fait deux documents communs (deux empreintes), donc
  des passages en double dans la recherche : à dédoublonner par le contenu si le cas se présente.
- **Accents faux du texte « décalage »** (« G²N²RALES » sur la notice Lodi 10) : à corriger dans `lisibilite.js`,
  puis re-préparer les notices concernées — sans quoi la recherche par mots ne retrouve pas ces mots.

## Après la mise en service

- Retirer de `CLAUDE.md` la mention « rien d'appliqué » de la section « Outil Documents (RAG) » et y noter ce qui a été
  mesuré (banc, coût du stock).
- Suite du découpage accepté : l'assistant lui-même, puis l'outil Base (question → SQL) et le choix de l'outil Web
  (Hermes : à trancher par la mesure).
