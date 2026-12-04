# Assistant IA (bêta « explorer la base ») — mise en service

> Construit le 2026-12-04 (commits `56fa5a16` → dernier commit `docs(assistant)`), la migration et l'edge relues
> chacune par un relecteur indépendant, puis l'ensemble relu en entier. **Rien n'est appliqué, déployé ni poussé.**
> **Chaque geste ci-dessous se fait sur le oui d'Eric, un geste à la fois.**
> Plan : `2026-12-04-assistant-ia.md`. Cadrage : `../specs/2026-12-04-assistant-ia-design.md` (§ 7).

## Ce qui est prouvé, ce qui ne l'est pas

| Pièce | Preuve aujourd'hui |
|---|---|
| Règles pures (`src/lib/assistant/*`, `scripts/assistant/banc-regles.mjs`) | 100 tests (`npm run audit:assistant`) |
| Migration `20261204_2` (tables, vues, garde, lecture, écritures) | harnais local, `assert-assistant-base.sql` ; rejouable deux fois ; sans la lecture seule, l'assertion (5) échoue |
| Étanchéité entre entreprises d'une requête libre | **pas prouvée** : le harnais n'a ni la RLS de `core` ni les droits par objet. `scripts/assistant/essai-etancheite.sql` la mesure en production (geste 1) ; sur le harnais il s'arrête à (e), comme attendu, et passe (g) à (j) |
| Edge `assistant-base` | typage Deno (`deno check --no-lock --node-modules-dir=none supabase/functions/assistant-base/index.ts`), 21 contrôles du source (`scripts/assistant/edge.test.mjs`) ; **jamais exécutée** |
| Carte de la base (146 vues, 2 585 colonnes, ≈ 34 700 jetons) | relevée en lecture seule le 2026-12-04 ; aucune valeur de personne (test + relecture) |
| Page « Assistant » | lint, build ; **jamais vue dans un navigateur** |
| Banc (18 questions) | attendus relevés en lecture seule le 2026-12-04, **non validés par Eric** ; **jamais joué** (payant) |
| Le modèle (`claude-sonnet-5-5`, outil strict forcé) | **jamais appelé** : ni la qualité des requêtes, ni le coût réel, ni l'acceptation du schéma d'outil ne sont connus |

## Ce que la relecture laisse à faire avant d'ouvrir plus large

- **Six fonctions SECURITY DEFINER de `public` à EXECUTE dynamique**, exécutables par `authenticated`
  (`find_or_create_client`, `mail_fetch_recipients`, `mail_segment_count`, `mail_segment_preview`, `rag_rechercher`,
  `update_majordhome_technical_visit`) : une requête libre peut les appeler. Ce n'est pas un risque nouveau (elles sont
  déjà appelables par PostgREST par tout compte connecté), mais elles sont à relire une à une avant toute ouverture à
  une autre entreprise ou à un autre rôle (cadrage § 5.4 et § 8).
- **Le filtre de noms est LA barrière contre le changement d'identité** : sous PostgREST la session peut prendre le
  rôle de service. Toute modification de la liste de refus de `assistant_base_lire` se répète sur le harnais.

## Ordre des gestes

1. **Essai annulé en production** : la migration et l'essai d'étanchéité, en une transaction annulée (rien n'est
   conservé ; quelques secondes ; le module de Mayer n'est ouvert que dans cette transaction) :

   ```
   node scripts/documents/essai-en-prod.mjs --absent majordhome.assistant_questions,majordhome.assistant_signalements,public.assistant_base_lire supabase/migrations/20261204_2_assistant_base.sql scripts/assistant/essai-etancheite.sql
   ```

   Attendu : `ESSAI_OK assistant, étanchéité (a)-(j)`, puis le constat que les trois objets n'existent plus.
   Ce que l'essai mesure : (a) module fermé ⇒ même l'administrateur de Mayer est refusé ; (b) (c) (g) l'administrateur
   de Cimaj est refusé sur Mayer (`non_autorise`) et sur sa propre entreprise ; (d) (e) (f) à la place de
   l'administrateur de Mayer, six vues témoins (cinq à identifiant « core », les RDV à identifiant « majordhome ») ne
   rendent que l'entreprise de Mayer, une seule organisation et les profils d'une seule organisation sont visibles —
   un sondage, pas les 146 vues : l'étanchéité vue par vue est celle de la RLS, que l'assistant ne change pas ; (h) attente, changement d'identité, schéma interne, deux
   instructions : refusés ; (i) une écriture par une vue de `public` est arrêtée par la lecture seule (25006) ;
   (j) rien pour `anon`, les écritures au serveur seul.
   Toute autre issue = défaut à corriger avant d'aller plus loin. Un `ESSAI_KO (e)` ou `(f)` serait une fuite entre
   entreprises par les vues elles-mêmes (elle existerait déjà sans l'assistant) : s'arrêter et la traiter d'abord.

2. **Migration en production** `20261204_2_assistant_base.sql`, inscrite au registre. Puis constater (lecture seule) :
   - `has_function_privilege('anon', …, 'EXECUTE')` faux sur `public.assistant_base_lire(uuid, text)`,
     `public.assistant_question_ranger(uuid, uuid, jsonb)`, `public.assistant_signalement_creer(uuid, uuid, uuid, text)` ;
     `authenticated` : vrai sur la première seulement ;
   - `to_regclass('majordhome.assistant_questions')` et `to_regclass('majordhome.assistant_signalements')` non nuls,
     RLS active, aucune écriture pour `authenticated` ;
   - `node scripts/permissions-coherence.mjs --env .env.local` : 0 erreur (§ 6 : rien d'ouvert à `anon`).
   Ensuite seulement : ajouter les quatre fonctions (`majordhome.assistant_base_garde` et les trois de `public`) à `FUNCTIONS` de `scripts/migration-rehearsal/snapshot.mjs` (une
   photo prise après l'application les exige).

3. `npm run sync:tournee-engine` (diff vide attendu), puis **déployer** `assistant-base` et `baikal-admin`
   (`--use-api`). `baikal-admin` : le catalogue des modules a changé, sans lui Baikal refuse la clé
   `exploration_base` (`unknown_module`). Contrôles : `assistant-base` sans jeton → 401 ; `baikal-admin` sans clé →
   refus ; journaux : démarrages seuls. `assistant-base` ne se déploie jamais avant la migration.

4. **Pousser `main`** ; déploiement Vercel prêt. Rien de visible : le module est fermé partout, l'entrée « Assistant »
   n'apparaît dans aucun menu, `/assistant` renvoie à l'accueil.

5. **Banc** (payant, coût annoncé avant). Eric relit les 18 questions et leurs attendus
   (`scripts/assistant/data/banc-base.json`, chaque question porte sa requête de référence) et corrige la liste ;
   `valide_par_eric` passe à vrai. Puis, le jour même :

   ```
   node scripts/assistant/banc-base.mjs --env .env.local --releve
   node scripts/assistant/banc-base.mjs --dry-run
   node scripts/assistant/banc-base.mjs --env .env.local --modele claude-sonnet-5-5
   node scripts/assistant/banc-base.mjs --env .env.local --modele claude-haiku-5-5
   ```

   Essai à sec du 2026-12-04 : consigne de 104 450 caractères (≈ 34 800 jetons). Avec `claude-sonnet-5-5`, **une
   question isolée coûte ≈ 0,09 $, soit ≈ 10 crédits** (écriture du cache) ; enchaînées dans les cinq minutes, les
   suivantes relisent le cache (≈ 0,0075 $), d'où ≈ 0,22 $ le banc entier sans correction, au plus le double.
   `--releve` remet `valide_par_eric` à faux : Eric confirme le relevé du jour avant le banc.
   Ensuite : le modèle retenu est écrit dans `USAGES.question_base` (`src/lib/ia/credits.js`), avec pour
   **estimation le coût À FROID** (`cout_froid_usd` du rapport, première question du banc) — jamais la moyenne du
   banc, mesurée cache chaud et environ dix fois plus basse : le prix affiché serait faux ;
   `RESERVE_CREDITS` (`src/lib/assistant/question.js`) = deux fois le pire coût mesuré (question à froid + une
   correction) ; sync ; edge redéployée ; site repoussé.
   Le banc exécute les requêtes du modèle par l'API de management, dans une transaction en lecture seule et après le
   même filtre que la production.
   La clé du modèle n'est jamais lue ni affichée : elle vient de l'environnement, ou l'appel passe par `--relais`.

6. **Module `exploration_base` ouvert pour Mayer dans Baikal** (jamais par un `UPDATE`). Constat : une ligne dans
   `majordhome.org_modules_journal` ; l'entrée « Assistant » apparaît dans le menu d'Eric (groupe Outils), pas dans
   celui d'un autre rôle.

7. **Recette dans le navigateur d'Eric** : `docs/recette-2026-12-assistant.md`. Le délai de 5 s de la lecture ne se
   prouve que là (une fonction appelée au milieu d'un essai SQL ne l'applique pas). Les questions 1 et 3 du § 11 du
   cadrage lui sont reposées à cette occasion.

## Retour en arrière

- Fermer le module `exploration_base` pour Mayer dans Baikal : l'entrée de menu disparaît, la page renvoie à
  l'accueil, l'edge et la fonction de lecture refusent (`module_ferme`). C'est le geste d'arrêt.
- Les tables gardent les questions et les signalements : ne rien supprimer.

## Journal des gestes

- **Geste 1 — essai annulé en production, sur le oui d'Eric, 2026-12-04, 11 h 24 UTC** : transaction unique prouvée sur
  la table témoin ; `ESSAI_OK assistant, étanchéité (a)-(j)` en 1,5 s, du premier coup (migration `20261204_2` puis
  `scripts/assistant/essai-etancheite.sql`). Mesuré sur les vraies règles d'accès : module fermé ⇒ l'administrateur de
  Mayer est refusé ; l'administrateur de Cimaj est refusé sur Mayer et sur sa propre entreprise ; module ouvert dans la
  transaction, l'administrateur de Mayer lit, et les six vues témoins, les organisations et les profils ne rendent que
  Mayer ; attente, changement d'identité, schéma interne et double instruction refusés ; écriture par une vue arrêtée
  (25006) ; rien pour `anon`. **Le compte administrateur de Mayer est donc admis par la garde.**
  Annulation constatée deux fois : par le script (3 objets absents) et par une lecture indépendante (ni table, ni vue,
  ni fonction de l'assistant ; module `exploration_base` de Mayer absent des réglages ; aucune ligne d'essai au
  journal des modules ; aucune migration inscrite ; aucune table témoin).
  Non mesuré par cet essai : le délai de 5 s (recette), les 140 autres vues (sondage de six).

- **Geste 2 — migration en production, sur le oui d'Eric, 2026-12-04, 11 h 28 UTC** : `20261204_2_assistant_base`
  appliquée en 0,6 s, en une transaction avec son inscription au registre (version `20261204112740`), délai de verrou
  de 3 s, fichier du commit `0d174457` envoyé tel quel. Constaté ensuite, en lecture seule :
  - `anon` n'exécute aucune des quatre fonctions ; `authenticated` : `public.assistant_base_lire` et sa garde
    `majordhome.assistant_base_garde` seulement ; `assistant_question_ranger` et `assistant_signalement_creer` au
    serveur seul ;
  - tables `assistant_questions` et `assistant_signalements` : RLS active, une seule règle chacune (lecture), aucune
    écriture pour `authenticated`, rien pour `anon` ni pour `baikal_reader`, 0 ligne ; les deux vues en
    `security_invoker`, fermées à `anon` ;
  - `node scripts/permissions-coherence.mjs --env .env.local` : 0 erreur ;
  - le module `exploration_base` n'est ouvert pour aucune organisation : la lecture refuse tout le monde.
  Les quatre fonctions sont ajoutées à `FUNCTIONS` de `snapshot.mjs` (non éprouvé sur une photo neuve).

- **Geste 3 — edges déployées, sur le oui d'Eric, 2026-12-04, 11 h 32 UTC** : `npm run sync:tournee-engine` sans
  aucun écart, puis `assistant-base` (version 1, `verify_jwt` vrai, active) et `baikal-admin` (version 25,
  `verify_jwt` faux, active, connaît `exploration_base`). Aucun des quatre fichiers `_shared` modifiés par d'autres
  sessions n'est embarqué par ces deux edges. Constaté ensuite :
  - `assistant-base` sans jeton → 401 ; avec la clé publique seule → 401 (pas d'utilisateur), réponse en 1 s : la
    fonction démarre, ses imports et la carte de la base se chargent ; corps sans organisation ou qui n'est pas un
    objet → 400 `org_id requis` ;
  - `baikal-admin` sans clé et avec une fausse clé → 401 ;
  - journaux des deux edges sur la fenêtre du déploiement : ces six appels seulement (401 et 400), aucune erreur 5xx.
  Non éprouvé : un appel d'`assistant-base` par un administrateur connecté (module fermé partout, il serait refusé
  `module_ferme` — recette, après le geste 6) ; l'action `modules` de `baikal-admin` avec la vraie clé (geste 6) ;
  le modèle n'a jamais été appelé (geste 5).

- **Constaté le 2026-12-04 après le geste 3 : les deux premiers commits sont déjà sur `origin/main`**, emportés par
  le push d'une autre session (`83ec84b0`, planning) : `56fa5a16` (module `exploration_base` déclaré, fermé par
  défaut ; usage `question_base` ; route `/assistant` avec une page vide derrière le module) et `ccc82932` (règles
  pures et leurs tests). Rien de visible : le module est fermé partout et l'entrée de menu n'est pas dans ces
  commits. Les dix commits suivants (migration, carte, edge, page, banc, corrections, journal) restent locaux : le
  geste 4 les pousse.

- **Geste 4 — `main` poussé, sur le oui d'Eric, 2026-12-04** : avant le push, `npx vite build`, `npm run lint` et
  `npm run audit:quality` au vert, `origin/main` sans avance ; push `83ec84b0..acf1df00` (onze commits). Déploiement
  de production Vercel `dpl_6us1Eqyzce83KS9USBEdjpQrj8Jf` prêt pour le commit `acf1df00` (build en 46 s), alias
  `majordhome.vercel.app`. Constaté sur le domaine : `/` et `/assistant` répondent 200, le script d'entrée a changé
  (`index-BMQzkWGa.js`), il connaît le module `exploration_base` et charge à la demande le morceau de la page
  Assistant, servi lui aussi (200). Rien n'est visible pour personne : le module est fermé partout (entrée de menu
  masquée, adresse `/assistant` renvoyée à l'accueil par la garde du module).
  Non éprouvé : la page dans un navigateur connecté (recette, après le geste 6).

- **Geste 5 — banc passé, sur le oui d'Eric, 2026-12-04 (première partie : mesure)**. Attendus relus et validés par
  Eric (lecture à 38 projets pour la question 1). Le poste n'a pas la clé du modèle : relais temporaire
  `ia-banc-relais` déployé sur son oui, puis supprimé après les deux passages (404 constaté).
  - **Premier passage nul, sans rien coûter** : Sonnet 5.5 refuse le choix d'outil forcé (400 « tool_choice: type
    "tool" and "any" are not supported for this model »). L'edge s'y replie déjà (`appelerClaude` rejoue en choix
    libre) ; le script du banc ne le faisait pas : aligné (`refuseLeChoixForce`, testé). En production, chaque question
    paie donc un aller-retour refusé d'environ 0,5 s avant le vrai appel : à retirer (mémoriser le refus par modèle).
  - **Sonnet 5.5 : 15 justes sur 18**, durée médiane 5,6 s (p95 15,7 s), 0,012 $ la question quand elles
    s'enchaînent. **Question isolée (cache froid) : 0,13 $, soit 14 crédits** — mesuré une fois, sur l'essai de deux
    questions qui a précédé (le `cout_froid_usd` du rapport complet, 0,015 $, n'est pas à froid : le cache était
    encore chaud). L'essai à sec annonçait 0,09 $.
  - **Haiku 5.5 : 13 justes sur 18**, médiane 2,9 s, 0,0007 $ la question enchaînée, 0,006 $ à froid (1 crédit).
  - Aucune réponse illisible, aucune requête refusée par le filtre ni par la base, aucune correction, les trois
    « impossible » justes, chez les deux modèles. En choix libre, le modèle a appelé l'outil 36 fois sur 36.
  - **Les trois erreurs de Sonnet** : « n'ont pas reçu leur devis » lu comme les devis en brouillon jamais envoyés
    (18 lignes, lecture défendable, annoncée dans « J'ai compris ») ; « gagnés en novembre » daté par la validation
    du devis avant `won_date` (28 au lieu de 16 : l'ordre inverse du Dashboard) ; « chantiers à planifier » lu sur le
    statut `planification`, qui est l'étape « Planifié » (48 au lieu de 4 : l'étape « À planifier » s'appelle
    `commande_recue`). Les deux dernières sont des pièges du modèle de données : une note chacune.
  - Haiku se trompe en plus sur les RDV d'entretien (type `service`, qui est le SAV), les devis en attente (devis
    Majord'home au lieu de Pennylane) et les pompes à chaleur air/eau (33 au lieu de 27).
  - Dépensé : environ 0,39 $ (essai 0,14 ; Sonnet 0,22 ; Haiku 0,02).
- **Geste 5, suite — trois notes et second passage, sur le oui d'Eric, 2026-12-04**. Trois notes ajoutées à
  `src/lib/assistant/notesBase.js` (test d'abord, copie Deno synchronisée), chacune vérifiée par une lecture de la
  production : les noms d'étape d'un chantier (`commande_recue` = « À planifier », 4 chantiers ; `planification` =
  « Planifié », 48) ; la date de gain (`won_date`, à défaut la validation du devis : 16 projets en novembre, 28 dans
  l'ordre inverse) ; « n'a pas reçu son devis » = carte en colonne `rdv_planifie` dont le RDV est passé (38).
  Relais redéployé puis supprimé (401 sans secret, 404 après suppression).
  - **Sonnet 5.5 : 18 justes sur 18**, médiane 5,2 s (p95 12,2 s), aucune correction, aucune réponse illisible.
  - **Question isolée : 0,129 $ (13 crédits)** — second relevé à froid, après 0,1315 $ (14 crédits) au premier.
    Question enchaînée : 0,011 $ en moyenne. Coût du passage : 0,32 $ ; dépensé depuis le début du geste : 0,71 $.
  - **Limite** : les trois notes ont été écrites en connaissant les questions du banc. Le 18 sur 18 dit qu'elles
    corrigent sans rien casser, pas que l'assistant répondra juste à des questions nouvelles : c'est la recette, puis
    les signalements, qui le diront.
  Reste du geste 5 : estimation dans `USAGES.question_base` (14 crédits, le plus haut des deux relevés à froid),
  `RESERVE_CREDITS` (20 : suffit pour une question à froid et sa correction), sync, redéploiement
  d'`assistant-base`, push.

- **Geste 5, fin — estimation, redéploiement et push, sur le oui d'Eric, 2026-12-04** : `USAGES.question_base.estimation`
  = 14 crédits (test d'abord), copies Deno synchronisées, `npx vite build`, `npm run lint` et `npm run audit:quality`
  au vert. `assistant-base` redéployée : **version 2**, `verify_jwt` vrai, active ; sans jeton → 401, clé publique
  seule → 401 en 0,65 s (la fonction démarre), corps sans organisation → 400. `ia-banc-relais` absente de la liste des
  fonctions. Push `e0bb99d4..995664cd` ; déploiement Vercel `dpl_63woW4WcsdJzjZuekdJXHpJTQ69E` prêt pour ce commit ;
  `/` et `/assistant` répondent 200, le morceau de la page Assistant est servi.
  Les autres edges qui embarquent `credits.js` (`ia-notice`, `assistant-pieces`, `assistant-pieces-cron`,
  `documents-ingestion`) ne sont pas redéployées : seule l'estimation de `question_base` y diffère, et elles ne la
  lisent pas ; elles la prendront à leur prochain déploiement.
  Non éprouvé : un appel par un administrateur connecté, le prix affiché sous le champ (recette, après le geste 6).

- **Geste 6 — module `exploration_base` ouvert pour Mayer, à la demande d'Eric, 2026-12-04, 12 h 21 UTC** (« ouvre-le,
  tu as accès à tout »). La clé de Baikal (`MDH_BAIKAL_KEY`) n'est pas sur le poste : l'ouverture ne passe donc ni par
  l'écran de Baikal ni par l'edge `baikal-admin`, mais par la fonction que celle-ci appelle, `public.org_set_modules`
  (seul écrivain : fusionne et journalise), envoyée par l'API de management avec `{"exploration_base": true}` seul.
  Aucun `UPDATE` à la main. Constaté ensuite, en lecture seule : Mayer Energie est la seule organisation où le module
  est ouvert ; `ia_service` y est ouvert ; une ligne au journal des modules (16 lignes, auteur « Eric Pudebat
  (ouverture demandée à Claude Code, hors écran Baikal, 2026-12-04) », la clé absente avant).
  Avant la recette : 0 question gardée, 0 signalement, 0 usage `question_base` ; 4 crédits consommés par Mayer en
  décembre (10 lignes d'usage).
  Non éprouvé : l'action `modules` de `baikal-admin` avec la vraie clé (Baikal n'a pas servi).

_Geste 7 (recette) : en cours._
