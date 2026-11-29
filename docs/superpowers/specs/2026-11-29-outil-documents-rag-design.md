# Outil Documents — RAG de Majord'home, première pièce (ingestion à l'arrivée)

> Cadrage du 2026-11-29 avec Eric, après la recette du socle IA (`docs/recette-2026-11-socle-ia.md`, amélioration
> A301). Suite de `2026-11-28-socle-ia-notice-sav-design.md`. Approche choisie : « socle fixe, enrichi plus tard » (B).

## 1. Intention

Eric veut un **assistant IA pour simplifier la vie des artisans** : on lui pose une question, il trouve la réponse là où
elle est, sans que l'artisan cherche partout. L'assistant (Claude) choisira entre plusieurs **outils** :

```
                    Assistant (Claude)
        comprend la question, choisit l'outil, répond
        avec la source et un geste (carte SAV, devis…)
       ┌──────────────┬───────────────┬──────────────┐
   Documents (RAG)   Base Majord'home   Web
   4 couches         question → SQL     Hermes, ou la recherche
                     sous les droits    web de l'API Claude
```

Ce document cadre **le premier projet : l'outil Documents**. Les deux suivants (l'assistant lui-même, puis l'outil Base
et le choix de l'outil Web) auront leur propre cadrage. « Demander à la notice » (livré le 2026-11-29) est un premier
assistant très étroit, qui lit les documents d'un appareil en entier ; il n'est **pas** modifié ici, sauf la disparition
du bouton « Préparer la notice ».

**Arpet sert d'expérience, pas de code à recopier** (Eric : « éviter de tout refaire », « adapter à la techno
actuelle ») : on reprend ses couches, l'en-tête de contexte de chaque passage, la recherche mixte mots + vecteurs, la
fusion des résultats et le banc d'évaluation ; on ne reprend ni n8n, ni LlamaParse, ni le découpage par un modèle.
Modèles, lecture des PDF et vecteurs restent **interchangeables** (Eric : « on peut changer et optimiser ») : chacun est
un réglage du code, pas une décision gravée.

## 2. Objectifs

1. **Tout document arrive préparé, sans geste.** Un document d'appareil déposé ou relevé est mis en file à son arrivée,
   puis lu, découpé et indexé en tâche de fond. Le bouton « Préparer la notice » disparaît (A301, voulu par Eric : « les
   documents doivent être ingérés dès l'upload »).
2. **Quatre couches, comme Arpet**, avec leurs règles d'accès dès la création :

   | Couche | Qui la voit | Contenu dans ce projet |
   |---|---|---|
   | `commune` | toute entreprise | tout ce qui décrit un produit : notices, fiches techniques, procédures et vues éclatées d'un fabricant, **qu'ils soient relevés sur son site, trouvés sur le web ou déposés à la main** |
   | `entreprise` | les membres de l'entreprise | ce qui n'appartient qu'à elle (procédures maison, documents d'entreprise) : rien de branché dans ce projet |
   | `dossier` | les membres de l'entreprise qui voient les clients | ce qui concerne un client (photo de plaque, facture, PV) : structure et accès construits, **rien n'est ingéré** (§ 3) |
   | `personnel` | son auteur seul | rien de branché : la place existe dans la structure |

   **On classe un document selon ce qu'il est, pas selon qui l'a envoyé** (Eric, 2026-11-29 : « tout ce qui est
   mutualisable est au niveau de l'app », « une fiche technique d'un poêle n'est pas propre à un client, il faut
   mutualiser »). **Le dossier, c'est le client** (Eric, 2026-11-29).
3. **Une recherche** qui rend les passages les plus pertinents d'une question, filtrable par couches, par client et par
   modèle d'appareil, avec leur document et leur page — prête à servir d'outil à l'assistant du projet 2.
4. **Mesurée** : un banc rejoue des questions à réponse connue et dit si la bonne page remonte.
5. **Le stock existant** (≈ 614 fichiers de fabricant, au 2026-11-29) est ingéré par la même file, après mesure de son
   coût et sur le oui d'Eric.

## 3. Non-objectifs

- L'assistant et sa conversation (projet 2). Aucun écran de recherche dans ce projet (voir § 8).
- Les autres sources de documents (devis, PV, certificats, documents d'entreprise, fiches d'articles, images) : la
  structure les accueille (§ 5.1, `source_type`), elles se brancheront une par une ensuite.
- Le niveau « résumé de section » (L0 d'Arpet) et l'enrichissement des passages par un modèle (qui, quoi, où…) : les
  colonnes existent, rien ne les remplit.
- Modifier « Demander à la notice » (elle continue de lire `document_textes` en entier).
- **Ingérer un document de couche `dossier`** (décision d'Eric du 2026-11-29) : il partirait chez OpenAI (vecteurs) et,
  scanné, chez Anthropic (lecture par l'image), alors que la règle du socle IA est « rien d'un client ne sort ». La
  couche, ses règles d'accès et sa mise en file existent ; le traitement l'ignore tant qu'Eric n'a pas tranché.
  Aucun document de ce type n'existe au 2026-11-29.
- Les normes et DTU : Eric les veut en couche commune, mais leur licence s'achète par entreprise (les mutualiser,
  c'est les redistribuer) ; à vérifier avant d'en ingérer un. Rien de tel dans ce projet.
- Le changement de nom en Arpet.

**Anti-objectifs** (ce qui ferait échouer le projet même s'il « marche ») : un passage d'une entreprise ou d'un client
visible d'une autre entreprise ; un document qui reste « en préparation » sans fin sans que personne le voie ; un texte
réécrit ou résumé par un modèle présenté comme le texte du fabricant ; une citation dont la page est fausse.

## 4. Approches considérées

- **A. Recopier Arpet** : découpage et enrichissement par un modèle (Gemini chez Arpet), ≈ 1 centime par page
  (≈ 180 $ pour le stock), résultat variable d'un passage à l'autre, pannes documentées (modèle qui boucle, réponses
  tronquées) ; réécrit un texte que Majord'home a déjà, vérifié. Écartée.
- **B. Socle fixe, enrichi plus tard — retenue.** Le texte déjà préparé et vérifié page par page (`document_textes`) est
  découpé par une règle fixe, indexé par mots (français) et par vecteurs. Coût des vecteurs ≈ 0,20 $ pour le stock.
  Le niveau résumé et l'enrichissement viendront ensuite, sans rien refaire.
- **C. Préparer seulement le texte à l'arrivée** : retire le bouton mais ne pose rien du RAG. Écartée.

Eric a laissé le choix technique (« idem » pour modèles, vecteurs, lecture) : B est mon choix, accepté le 2026-11-29.

## 5. Conception

### 5.1 Tables (schéma `majordhome`, RLS dès la création)

- **`rag_documents`** — un document indexé dans une couche :
  `id`, `couche` (`commune` | `entreprise` | `dossier` | `personnel`), `org_id` (NULL ssi `commune`), `client_id`
  (obligatoire ssi `dossier`, client de la même entreprise), `created_by` (obligatoire ssi `personnel`),
  `source_type` (`equipment_document` seul aujourd'hui), `source_id` (ligne d'origine ; NULL en `commune`, qui ne
  dépend d'aucune ligne d'entreprise), `origine` (`releve` | `web` | `depot`) et `apporte_par_org` (première
  entreprise qui l'a apporté, pour la traçabilité, jamais pour l'accès), `empreinte` (clé de `document_textes`, par
  le contenu : un même PDF apporté deux fois n'est indexé qu'une fois), `storage_path` (en `commune` : l'espace
  commun, voir § 5.3), `titre`, `document_type`, `marque`, `statut` (`en_attente` | `en_cours` | `pret` | `echec`),
  `erreur`, `essais`, `priorite`, `nb_passages`, `decoupage_version`, `vecteurs_modele`, `cout_usd`, horodatages.
  Pas de modèle d'appareil sur une ligne commune : un même fichier sert plusieurs modèles, et chaque entreprise a ses
  propres fiches de modèle (`equipment_models.org_id`) ; le filtre par modèle passe par les `equipment_documents` de
  l'entreprise qui cherche (§ 5.5).
  Unicité : une ligne par (`couche`, `empreinte`) en `commune` ; par (`couche`, `org_id`, `client_id`, `empreinte`)
  ailleurs.
- **`rag_passages`** — un passage :
  `id`, `document_id` (cascade), `couche`, `org_id`, `client_id`, `created_by` (recopiés du document pour la RLS et les
  filtres), `niveau` (1 = détail ; 0 = résumé, réservé), `parent_id` (réservé), `ordre`, `page_debut`, `page_fin`,
  `titre_section`, `contenu` (texte tel quel, montré et cité), `contenu_indexe` (en-tête
  « [Document : …] [Page N] [Section : …] » + contenu, c'est lui qui est vectorisé et indexé), `fts` (tsvector
  `french`, généré, sur `contenu_indexe`), `created_at`. Index GIN sur `fts`.
- **`rag_vecteurs`** — **les vecteurs sont rangés à part**, une ligne par passage **et par modèle** :
  `passage_id` (cascade), `modele` (ex. `openai/text-embedding-3-small`), `dimension`, `embedding` (vector sans
  dimension fixe), `created_at` ; clé (`passage_id`, `modele`). Un index HNSW cosinus **par modèle** (index partiel
  `WHERE modele = '…'` sur l'expression `embedding::vector(N)`), créé par la migration qui introduit ce modèle.
  Raison (Eric, 2026-11-29 : « repartir sur autre chose c'est compliqué après ») : la taille d'un vecteur est figée
  par modèle (1 536, 1 024, 3 072…) ; rangés à part, deux modèles coexistent. Changer de modèle = calculer les
  vecteurs du nouveau à côté (le texte et les passages ne bougent pas : c'est la lecture des PDF qui coûte, pas les
  vecteurs), basculer la recherche d'un réglage, puis supprimer l'ancien. Aucune interruption.
- **Le modèle actif** est un réglage unique (module pur `src/lib/documents/reglages.js`, copié pour Deno) lu à
  l'ingestion ET à la recherche : la question est toujours vectorisée **avec le même modèle** que les passages
  cherchés (sinon les résultats sont faux sans erreur). La recherche ne lit que les vecteurs du modèle actif.
- Pas d'écriture pour `authenticated` sur ces tables : seules des RPC `service_role` écrivent (même règle que
  `document_textes`). Toute table temporaire jointe dans une fonction reçoit index + `ANALYZE` (gotcha du 2026-10-25).

### 5.2 Accès en lecture (RLS, vérifiée par impersonation comme le 2026-11-21)

- `commune` : tout utilisateur authentifié membre actif d'une entreprise.
- `entreprise` : membre actif de `org_id`.
- `dossier` : membre actif de `org_id` **et** `role_can(org_id, 'clients', 'view')` (même droit que la fiche client).
- `personnel` : `created_by = auth.uid()`.
- Une garde écrite en positif (`IS NOT TRUE THEN refuser`), jamais de policy « tout membre » sur `dossier`.
- `anon` : rien (REVOKE à la création). Vues éventuelles en `security_invoker`, `REVOKE ALL … FROM PUBLIC, anon`.

### 5.3 Mise en file (à l'arrivée)

- **Classement par la nature du document** (`equipment_documents.document_type`) : `notice`, `fiche_technique`,
  `procedure`, `vue_eclatee` → `commune`, quelles que soient la portée et l'origine (relevé du site, trouvé sur le
  web, déposé à la main) ; `autre` → `dossier` pour une portée `appareil` (client = celui de l'équipement), sinon
  `entreprise` (non traité dans ce projet). Une procédure maison n'est pas un `equipment_documents` : elle viendra avec
  la source « documents d'entreprise ».
- Un **déclencheur** sur `majordhome.equipment_documents` (INSERT) crée ou réveille la ligne `rag_documents` en
  `en_attente`. Toutes les voies d'arrivée sont couvertes (écran, relevé `equipment_models_set_files`, recherche web
  `equipment_model_create_from_web`), sans dépendre de l'appelant. Une empreinte commune déjà présente n'est pas
  reprise.
- **Espace commun du fichier.** Aujourd'hui un fichier relevé est rangé dans le dossier d'une entreprise
  (`${org}/equipment-models/site/…`) : une autre entreprise lirait son texte mais ne pourrait pas ouvrir le PDF à la
  page citée. Un document `commune` est donc **copié une fois** dans un espace de la plateforme (lecture : tout membre
  authentifié ; écriture : `service_role` seul ; dédoublonné par contenu) et c'est cette copie que l'on cite et ouvre.
  Le fichier d'origine et la ligne de l'entreprise ne bougent pas.
- **Au dépôt**, l'écran prévient : « Ce document sera partagé avec toutes les entreprises » pour un type mutualisé
  (un document mal classé, par exemple une notice annotée du nom d'un client, serait sinon partagé sans le savoir).
- **Retirer un document de la couche commune** : geste de la plateforme seule (super-administrateur ou `service_role`),
  qui supprime ses passages et sa copie commune ; jamais un geste d'entreprise, puisqu'il touche les autres.
- Un **retrait** (DELETE de `equipment_documents`) supprime la ligne `rag_documents` d'`entreprise` ou de `dossier` (et
  ses passages) ; un document commun reste (partagé).
- Le stock est mis en file par une migration (INSERT … SELECT depuis `equipment_documents`), **sans** traitement :
  le traitement du stock part sur le oui d'Eric après mesure (§ 6).

### 5.4 Traitement (en tâche de fond)

- Edge **`documents-ingestion`** (`verify_jwt = false`, `requireSharedSecret(MDH_CRON_SECRET)`), appelée chaque minute
  par pg_cron (migration versionnée, entrée `cron.job` réelle, appel seulement s'il reste une ligne `en_attente` ou
  `en_cours` reprenable), journal dans `planification_runs` ou équivalent (« un cron sans ligne dans le journal ne
  tourne pas »).
- Le traitement ne prend que les lignes `commune` dans ce projet (`dossier` : décision d'Eric à venir ; `entreprise` et
  `personnel` : aucune source branchée). La couche commune est traitée pour toutes les entreprises, quels que soient
  leurs modules : c'est un bien de la plateforme.
- Pour une ligne prise (bail, comme `document_texte_prendre`) :
  1. **Texte** : réutiliser la préparation existante (`document_textes` : texte, police décalée, pages lues par l'image
     par lots de 4, langue étrangère écartée, bail rendu entre lots). Le code de l'action `preparer` d'`ia-notice` est
     déplacé dans un module partagé appelé par les deux edges ; aucune règle de lecture n'est réécrite.
  2. **Découpage** : module PUR `src/lib/documents/decoupage.js` (copié pour Deno par `sync:tournee-engine`, testé) :
     par page, puis par paragraphes, en coupant aux titres détectés quand il y en a ; cible 1 500 à 2 000 caractères,
     un passage ne chevauche jamais deux documents ; une page plus courte que le minimum est jointe à la suivante en
     gardant `page_debut` / `page_fin` exacts ; tableaux gardés entiers quand ils tiennent. Version `decoupage_version`
     (changer la règle = ré-indexer).
  3. **Vecteurs** : un appel groupé par lot de passages, au modèle actif (§ 5.1). Chaque fournisseur est un petit
     adaptateur (appel, découpage en lots, lecture de l'usage) derrière une même signature. Le modèle actif est **choisi
     par la mesure** avant le stock (§ 6) ; d'ici là, le modèle d'Arpet (OpenAI `text-embedding-3-small`, 1 536
     dimensions, clé `OPENAI_API_KEY` déjà sur le serveur) sert de départ.
  4. **Écriture** : une RPC `service_role` remplace les passages du document en une transaction (pas de passages
     mélangés de deux versions), puis passe la ligne `pret`.
- Durée bornée par appel (sous les 150 s d'une edge) ; un gros document avance lot par lot sur plusieurs passages.
- Échecs : même contrat que `document_textes` — panne passagère = rien de marqué, repris au passage suivant ; échec
  définitif (PDF illisible) = `echec` + `erreur`, repris après 24 h ; au 3ᵉ échec, plus de reprise automatique.
  Une ligne `en_cours` dont le bail a expiré est reprise.
- Les écritures en base respectent la limite de 8 s de PostgREST (lots d'insertion de passages ; mesurer, Arpet a buté
  à ~500 lignes avec un index HNSW).

### 5.5 Recherche

- Edge **`documents-rechercher`** (`verify_jwt = true`, `requireOrgMembership`) : reçoit une question, des couches, un
  client facultatif, un modèle d'appareil facultatif ; calcule le vecteur de la question (modèle actif) et la requête
  par mots (`motsCles.js`) ; appelle **au jeton de l'utilisateur** la fonction de recherche reprise d'Arpet (§ 5.6),
  qui dérive les couches permises d'`auth.uid()` (jamais d'un paramètre) — filtres d'accès dans la requête elle-même,
  comme Arpet, pour que l'index vectoriel reste utilisable ; `anon` n'exécute rien. Rend les passages avec document,
  page, couche, score et provenance (`vector`, `fulltext`, `intersection`).
- Recherche mixte comme Arpet : vecteurs (cosinus) + mots français, **la requête par mots en « ou »** sur les mots
  utiles (leçon d'Arpet : en « et », la recherche par mots ne trouve presque rien ; les références et numéros ne passent
  que par les mots), fusion par rang réciproque (k = 60), bonus quand un passage sort des deux côtés, poids réglable de
  la couche `commune` (Arpet : 0,5). Les réglages sont des constantes du code.
- Le client ou le modèle filtrent : pour un modèle, les documents communs dont l'entreprise qui cherche a une ligne
  `equipment_documents` de même empreinte rattachée à ce modèle (ou à sa marque) ; pour un client, ses documents de
  dossier plus ceux de ses appareils. Sans filtre, toute la base visible de l'utilisateur.
- Coût : le vecteur de la question est négligeable ; il est journalisé (`ia_usages`, usage `recherche_documents`,
  0 crédit) pour la mesure.

### 5.6 Reprise du mécanisme d'Arpet

Eric (2026-11-29) : « garder la logique d'Arpet dans le mécanisme, il y a eu beaucoup de travail dessus, je ne veux pas
tout refaire ». Le code d'Arpet est dans le dépôt `C:\Dev\Frontend-Baikal` ; on le **reprend et on l'adapte**, on ne le
réécrit pas de mémoire. Chaque module repris garde en tête de fichier sa provenance (fichier et version d'Arpet).

| Pièce d'Arpet | Fichier source | Reprise dans Majord'home |
|---|---|---|
| Mots-clés de la question, requête en « ou » | `supabase/functions/baikal-retrieval/search/keywords.ts` (+ `keywords.test.ts`) | module pur `src/lib/documents/motsCles.js`, tests repris. Adaptations : codes du métier en plus des normes (références de pièces : `1251114300`, `AT610136A`, `P641974` ; modèles « Lodi 10 »), mots-outils du SAV (« commander », « changer »…), ceux d'Arpet gardés |
| Poids de la couche commune | `search/layer-weight.ts` (+ test) | `src/lib/documents/poidsCouche.js` : poids réduit de la couche commune quand la recherche porte sur un client et que la question n'est pas normative ; 1,0 sinon. Motif « normatif » repris et complété (notice, fiche technique sont commune par nature) |
| Recherche hybride | migration `20260914100000_rag_match_documents_v15.sql` | une fonction SQL de même structure : vecteurs (réserve = 4 × le nombre voulu, au moins 8 ; seuil de similarité 0,35), mots (`websearch_to_tsquery('french', …)` sur la requête déjà en « ou », `ts_rank_cd`), fusion RRF k = 60, bonus × 1,5 pour un passage sorti des deux côtés, pondération de couche, provenance (`vector` / `fulltext` / `intersection`), enfants de niveau 1 rendus hors limite (dormant tant qu'il n'y a pas de niveau 0). **Retirés** : expansion par concepts (GraphRAG), `target_apps`, `filter_filenames`. **Changé** : l'accès n'est jamais un paramètre — la fonction le dérive d'`auth.uid()` (membre actif, `role_can` pour `dossier`), garde écrite en positif |
| En-tête de contexte vectorisé | spec Arpet `docs/SPEC_RAG_OPTIM_V1.md` (« [Document: …] [Page N] [Chemin: …] [Type: …] ») | même en-tête, en français, dans `contenu_indexe` |
| Écriture par lots | `supabase/functions/ingest-documents/chunk-rows.ts` (`UPSERT_BATCH_SIZE = 100`, v8.2.0) | même découpage en lots de 100 pour l'écriture des passages et des vecteurs (limite de 8 s de PostgREST, vécue par Arpet avec un index HNSW) |
| Banc d'évaluation | `eval/run-eval.ts`, `eval/golden-set.json`, métriques de `SPEC_RAG_OPTIM_V1.md` § 4 | même forme de jeu (question, documents et pages attendus, classe), mêmes mesures de recherche : rappel documentaire, page retrouvée, rang (MRR), coût, durée |

Ce qui n'est **pas** repris : n8n, LlamaParse (la lecture de Majord'home est déjà éprouvée), le découpage et
l'enrichissement par un modèle (Gemini), la mémoire de questions, le reranker. Ils pourront venir plus tard, un par un.

### 5.7 Fenêtre « Trouver la pièce ou la panne »

- Le bouton « Préparer la notice » disparaît. Tant que les documents de l'appareil ne sont pas prêts, l'étage notice
  dit « Documents en cours de préparation, prêts dans quelques minutes » (avec l'avancement si on le connaît) ; un
  document en `echec` le dit. Ouvrir la fenêtre sur un appareil dont un document attend **relève sa priorité** dans la
  file.
- « Demander à la notice » continue de lire `document_textes` en entier (inchangé).

### 5.8 Coût et crédits

- **La plateforme paie l'ingestion de la couche commune** (Eric, 2026-11-29), une seule fois par document, lecture
  par l'image comprise, journalisée. C'est la seule couche traitée dans ce projet ; le jour où `dossier` ou
  `entreprise` seront traitées, leur paiement se décidera avec elles.
- Coût suivi par document (`cout_usd`) et au journal.

## 6. Le stock

1. Mesure sans appel payant : compter les pages à lire par l'image sur les ≈ 614 fichiers (même règle `choisirMethode`)
   et estimer lecture + vecteurs.
2. **Choix du modèle de vecteurs par la mesure** (quelques centimes) : sur les documents du banc (8 notices déjà
   préparées), calculer les vecteurs avec 2 ou 3 modèles et rejouer le banc avec chacun. Candidats : OpenAI
   `text-embedding-3-small` (celui d'Arpet), OpenAI `text-embedding-3-large` (plus précis, ≈ 6 fois plus cher, reste
   négligeable), un modèle **hébergé en Europe** (Mistral). Le critère : la page attendue remonte ; à égalité, le moins
   cher, puis l'hébergement en Europe (il comptera pour la couche `dossier`, décision d'Eric en attente). Une clé d'un
   nouveau fournisseur se pose sur le oui d'Eric.
3. Eric dit oui au montant et au modèle.
4. Ouverture de la file du stock (la priorité des documents ouverts par un technicien passe devant).

## 7. Mesure du succès

- **Banc** `scripts/documents/banc-recherche.mjs` : rejoue les 20 questions de `scripts/ia/data/banc-notice.json` contre
  la recherche (sans appeler de modèle de réponse) et mesure si la page attendue (± 1) remonte dans les 8 premiers
  passages. Cible de départ : 18 / 20 ; les 2 attendus incertains (bougies du Datura) comptés à part. Rejouable après
  tout changement de découpage, de vecteurs ou de poids. Ces attendus ne sont pas encore validés par Eric : on mesure,
  on ne règle pas finement dessus (réglage fin après sa relecture).
- En production : aucune ligne `en_attente` de plus d'une heure hors stock ; aucune ligne `en_cours` à bail expiré non
  reprise ; étanchéité vérifiée par impersonation (membre d'une autre entreprise : 0 passage `entreprise` / `dossier`
  hors de son org).

## 8. Laissé au constructeur

- Noms exacts des RPC, des colonnes secondaires et des modules ; découpage des migrations.
- Détails du découpage (seuils exacts, détection des titres) dans les bornes du § 5.4, fixés par les tests et le banc.
- Le format de réponse de `documents-rechercher` (il sera consommé par l'assistant du projet 2 ; le banc en est le
  premier consommateur).
- Comment relever la priorité à l'ouverture de la fenêtre (action d'`ia-notice` ou RPC dédiée).
- Le calcul de l'empreinte de contenu (dans le déclencheur ou dans l'edge) et la forme de l'espace commun (dossier de
  `product-documents` ou compartiment dédié), dans les règles du § 5.3.

## 9. Règles du projet qui s'appliquent

Charte multi-tenant de `CLAUDE.md` (RLS dès la création, `REVOKE … FROM PUBLIC, anon`, RPC `service_role` pour toute
écriture, gardes en positif, `security_invoker`, `GRANT SELECT … TO service_role` si une vue publique lit ces tables),
migrations répétées sur `scripts/migration-rehearsal/` avec assertions, modules purs testés et copiés pour Deno,
edges `requireOrgMembership` / `requireSharedSecret`, cron par migration versionnée. Mise en service sur le oui
d'Eric à chaque geste (migrations, edges, secrets, stock, push).
