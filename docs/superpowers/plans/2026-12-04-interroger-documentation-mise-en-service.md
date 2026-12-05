# Interroger la documentation (POC sur l'Invicta) — mise en service

> Construit le 2026-12-04 (commits `b33a8ba2` → dernier commit `docs(documents)`), puis relu en entier par un relecteur
> indépendant. **Rien n'est appliqué, déployé ni poussé ; aucun appel au modèle n'a été fait.**
> **Chaque geste ci-dessous se fait sur le oui d'Eric, un geste à la fois.**
> Plan : `2026-12-04-interroger-documentation-tranche-1.md`. Cadrage : `../specs/2026-12-04-recyclage-arpet-ged-design.md`
> (§ 6.8 pour le contenu, § 7 pour ce que le POC relâche, § 8 pour la mesure du succès).

## Ce qui est prouvé, ce qui ne l'est pas

| Pièce | Preuve aujourd'hui |
|---|---|
| Règles pures (`src/lib/documents/reponseQuestion.js`, `contexteClient.js`, `questionEcran.js`, règles du banc) | 51 tests ; `npm run audit:documents` : 182 tests verts |
| Migration `20261205_1` (table, vue, quatre fonctions de service) | harnais local, `assert-documents-questions.sql`, chaîne complète rejouée ; un mutant (adhésion active retirée de la règle de lecture) est refusé. **Pas essayée en production** : la RLS de `core` et les droits par objet n'existent pas sur le harnais |
| Edge `documents-repondre` | typage Deno, 12 contrôles du source (`scripts/documents/edges-question.test.mjs`) ; **jamais exécutée** |
| Recherche partagée (`_shared/documents/recherche.ts`) | `documents-rechercher` rend la même réponse (typage, contrôles du source) ; **pas redéployée** |
| Barre « Demander à la documentation » (fiche client, Bibliothèque), « Questions posées », lecteur d'un document commun | lint, build ; **jamais vus dans un navigateur** |
| Banc de réponses (22 questions) | `--dry-run` liste le jeu ; **jamais joué** (payant). Attendus **non validés par Eric** |
| Le modèle (`claude-haiku-5-5`, outil strict forcé) | **jamais appelé** : ni la qualité des réponses, ni le coût réel d'une question ne sont connus. L'estimation de 2 crédits est un calcul |
| Contenu | 9 documents prêts sur 299 ; les documents des appareils Invicta installés ne sont pas préparés |

## Ce que le POC relâche (décision d'Eric du 2026-12-04, pour Mayer seulement)

Des données d'un client partent au modèle (appareils, contrat, interventions, devis — jamais son nom, son adresse, son
téléphone, son e-mail, ni un prix d'achat ou une marge) ; la question n'est pas contrôlée contre le nom du client ; le
texte de la question et de la réponse est gardé en base. **Avant d'ouvrir le module à une autre entreprise** : essai
d'étanchéité à la place d'un membre de cette entreprise, décision d'Eric sur « rien d'un client ne sort », information
des entreprises (cadrage § 7).

## Ordre des gestes

1. **Rattacher les 13 appareils Invicta sans fiche de modèle** (Eric, à la main, dans l'application : carte de
   l'équipement → « Choisir le modèle fabricant »). Aucun code. La liste des documents utiles en dépend. Contrôle en
   lecture seule, avant et après :

   ```sql
   SELECT count(*) FILTER (WHERE e.equipment_model_id IS NOT NULL) AS rattaches,
          count(*) FILTER (WHERE e.equipment_model_id IS NULL AND nullif(btrim(e.model), '') IS NOT NULL) AS a_rattacher
   FROM majordhome.equipments e JOIN majordhome.clients c ON c.project_id = e.project_id
   WHERE c.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' AND e.brand ILIKE 'invicta%';
   ```

2. **Migration `20261205_1`** : essai annulé en production, puis application.
   - Fichier de contrôles : `scripts/documents/essai-20261205-questions.sql` (écrit le 2026-12-04). Il joue avec de
     vrais membres de Mayer et de Cimaj et la RLS réelle de `core` : (1) droits réels (`anon`, `authenticated`,
     `baikal_reader`, les quatre fonctions) ; (2) personnes et données prises en production ; (3) rangement refusé pour
     un non-membre, un membre de Cimaj chez Mayer, un client, un modèle ou un usage IA de l'autre entreprise ; (4) un
     administrateur de Cimaj ne lit aucune question de Mayer et inversement, l'auteur lit les siennes, un collègue
     technicien lit celle sur un client (plus sans `clients.view`), pas une question libre, sans utilisateur rien,
     `anon` refusé, écriture par la vue refusée ; (5) Cimaj ne signale pas chez Mayer ; (6) état d'un vrai client :
     seulement ses appareils et des lignes de Mayer, rien pour l'autre entreprise ; (7) un document que seule Mayer
     rattache ne donne rien à Cimaj, un document partagé donne à Cimaj ses propres appareils, rien pour le client de
     l'autre. Le membre suspendu n'est prouvé que sur le harnais (aucun en production). Éprouvé sur le harnais le
     2026-12-04 avec `scripts/migration-rehearsal/fixture-essai-20261205.sql` (`ESSAI_OK questions (1)-(7)`), et un
     mutant qui retire le filtre d'organisation de `rag_documents_appareils` est arrêté en (7).
   - Essai :

     ```
     node scripts/documents/essai-en-prod.mjs --absent majordhome.documents_questions,public.majordhome_documents_questions,public.documents_question_ranger,public.rag_documents_appareils supabase/migrations/20261205_1_documents_questions.sql scripts/documents/essai-20261205-questions.sql
     ```

     Attendu : `ESSAI_OK questions`, puis le constat que les quatre objets n'existent plus.
   - Application (`scripts/fumisterie/apply-sql.mjs`), inscription au registre `supabase_migrations.schema_migrations`, puis contrôle :
     `to_regclass('majordhome.documents_questions')` non nul, RLS activée, et
     `has_function_privilege('anon' | 'authenticated', …, 'EXECUTE')` faux pour les quatre fonctions.

3. **Déployer quatre edges**, dans cet ordre, drapeau `verify_jwt` relu avant chaque déploiement
   (`npm run sync:tournee-engine` d'abord : les copies `_shared` doivent être à jour) :
   - `documents-ingestion` (`verify_jwt = false`) : constante de coût de lecture à 0,018 $ la page ;
   - `documents-rechercher` (`verify_jwt = true`) : passe par la recherche partagée, réponse inchangée ;
   - `documents-repondre` (`verify_jwt = true`) : nouvelle ;
   - `baikal-admin` (`verify_jwt = false`) : catalogue des modules avec `questions_documents`.

   Contrôle : chacune démarre ; `documents-repondre` et `documents-rechercher` refusent sans jeton (401) ;
   `documents-repondre` refuse `module_ferme` avec le jeton d'Eric tant que le geste 8 n'est pas fait.

4. **Mesure gratuite du montant de préparation.** Action `mesurer` de `documents-ingestion` (aucun appel payant ;
   cinq documents par appel, à répéter jusqu'à ce qu'il n'en reste plus à mesurer), puis lecture seule :

   ```sql
   WITH docs AS (
     SELECT DISTINCT rd.id, rd.statut, rd.qualite_estimee
     FROM majordhome.clients c
     JOIN majordhome.equipments e ON e.project_id = c.project_id
     JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = c.org_id
     JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = c.org_id
     JOIN majordhome.rag_documents rd ON rd.id = s.rag_document_id
     WHERE c.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' AND e.equipment_model_id IS NOT NULL
   )
   SELECT count(*) AS documents,
          count(*) FILTER (WHERE statut = 'pret') AS prets,
          count(*) FILTER (WHERE statut <> 'pret' AND qualite_estimee ? 'pages_a_lire') AS mesures,
          count(*) FILTER (WHERE statut <> 'pret' AND NOT COALESCE(qualite_estimee ? 'pages_a_lire', false)) AS non_mesures,
          COALESCE(sum((qualite_estimee ->> 'pages_a_lire')::int) FILTER (WHERE statut <> 'pret'), 0) AS pages_a_lire,
          round(COALESCE(sum((qualite_estimee ->> 'pages_a_lire')::int) FILTER (WHERE statut <> 'pret'), 0) * 0.018, 2) AS montant_usd
   FROM docs;
   ```

   Le montant (pages à lire par l'image × 0,018 $) est **annoncé à Eric** ; `non_mesures` doit être à 0, sinon le
   montant est un minimum et on le dit. Repère du cadrage : ≈ 6 $ pour 36 documents, ordre de grandeur seulement.

5. **Sur le oui d'Eric au montant : préparer ces documents.** `rag_document_prioriser(p_org_id, p_source_ids)` avec
   les lignes `equipment_documents` de la requête du geste 4 dont le document est en attente (colonne `vd.id`),
   pour l'organisation de Mayer. La file fait le reste (cron chaque minute ; un document à lire par l'image avance
   d'environ 4 à 8 pages par minute). Suivi : action `etat` de `documents-ingestion`, et la requête du geste 4 jusqu'à `prets = documents`.
   Un document passé en échec se regarde un par un (`rag_documents.erreur`). Les autres documents restent en priorité 0.

6. **Banc de réponses** (payant : un appel au modèle par question).
   - Déployer l'edge temporaire `ia-banc-relais` (le poste n'a pas la clé du modèle).
   - `node scripts/documents/banc-reponse.mjs --relais`, puis `--relais --sans-filtre`, avec Haiku 5.5.
   - Si le passage borné est sous 18 sur 22 : même chose avec `--model claude-sonnet-5-5`.
   - **Supprimer `ia-banc-relais`.**
   - Fixer le modèle et `USAGES.question_documents.estimation` (`src/lib/ia/credits.js`) sur le coût d'une question
     **isolée** (`--ids` d'une seule question, la plus chère du rapport), jamais sur la moyenne ; `sync:tournee-engine` ;
     redéployer `documents-repondre`.
   - Les attendus du jeu restent à valider par Eric : tant qu'ils ne le sont pas, le score est un repère.

7. **Pousser le site** (`git push`), suivre le déploiement Vercel jusqu'à « prêt ». La barre reste invisible tant que
   le module est fermé.

8. **Ouvrir `questions_documents` pour Mayer** : Baikal, ou `org_set_modules` (jamais un `UPDATE` de
   `settings.modules`). `ia_service` est déjà ouvert pour Mayer. Contrôle : ligne au journal `org_modules_journal`.

9. **Recette dans le navigateur d'Eric** : `docs/recette-2026-12-interroger-documentation.md` (skill
   `recette-navigateur`). Le POC est concluant si, sur dix vraies questions de SAV, la réponse fait gagner du temps à
   Eric sur au moins la moitié (cadrage § 8).

10. **Harnais** : ajouter `documents_question_ranger`, `documents_question_signaler`,
    `documents_question_etat_client` et `rag_documents_appareils` à `FUNCTIONS` de
    `scripts/migration-rehearsal/snapshot.mjs` **avant toute nouvelle photo** (une photo prise après la mise en
    production d'une migration exige ses fonctions dans la liste). Une nouvelle photo ne se prend que sur le oui
    d'Eric (incident du 2026-12-04).

## Si un geste échoue

- Essai du geste 2 en échec : rien n'est conservé, on corrige le fichier de contrôles ou la migration et on rejoue.
- Edge qui ne démarre pas : redéployer la version précédente (`documents-ingestion` et `documents-rechercher` servent
  déjà la fenêtre « Trouver la pièce ou la panne »).
- Banc sous le seuil avec les deux modèles : on n'ouvre pas le module ; le rapport dit quelles questions échouent
  (recherche qui ne sort pas la page, ou réponse qui ne la cite pas) et c'est ce qu'on corrige.
- Fermer le module (`org_set_modules`) retire la barre et fait refuser l'edge ; rien d'autre n'est à défaire.

## Journal

- 2026-12-04 — code écrit et relu, commits locaux, rien d'appliqué ni de déployé. Fichier d'essai du geste 2 écrit et éprouvé sur le harnais (`ESSAI_OK`, mutant arrêté).
- 2026-12-04, 16:09 UTC — geste 2, essai annulé en production (oui d'Eric) : `ESSAI_OK questions (1)-(7)` en 0,8 s ; annulation constatée par le script (4 objets absents) puis en lecture seule (table, vue, fonctions absentes, aucune surcharge de droits restée, rien au registre). **La migration n'est pas appliquée** : l'application est un geste à part.
- 2026-12-04, 16:25 UTC — geste 2, **migration `20261205_1` appliquée en production** (oui d'Eric ; `scripts/fumisterie/apply-sql.mjs`, 836 ms) et inscrite au registre (version `20261204162544`, nom `20261205_1_documents_questions`). Contrôlé en lecture seule : RLS activée, une seule règle (lecture), table vide ; `authenticated` SELECT seul, `anon` et `baikal_reader` rien ; vue `security_invoker` ; les quatre fonctions exécutables par `service_role` seul ; `permissions-coherence.mjs` : 0 erreur. Prochain geste : 3 (déployer les edges).
- 2026-12-04, 16:31 UTC — geste 3, **quatre edges déployées** (oui d'Eric ; CLI `--use-api --yes`, `verify_jwt` relu en production avant et reposé à l'identique) : `documents-ingestion` v4 (`false`), `documents-rechercher` v2 (`true`), `documents-repondre` v1 (`true`, nouvelle), `baikal-admin` v26 (`false`). Contrôle : sans jeton, 401 pour les quatre ; avec la clé publique, `documents-repondre` et `documents-rechercher` répondent par leur propre garde (« missing sub claim ») : elles démarrent. `ia-notice` n'est pas redéployée : elle n'importe ni `src/lib/documents` ni rien de modifié qu'elle utilise (seuls `modules.js` et `ia/credits.js` ont gagné une entrée qu'elle ne lit pas). Le module `questions_documents` reste fermé partout. Prochain geste : 4 (mesure gratuite).
- 2026-12-04 — geste 4, **mesure gratuite faite** (action `mesurer` de `documents-ingestion`, 25 appels, aucun appel payant) : 290 documents communs mesurés sur 290, 0 erreur de mesure (le seul document non mesuré est en couche « dossier », jamais traitée). **Documents utiles** (servent un appareil installé de Mayer rattaché à sa fiche) : 37, dont 4 déjà prêts et 32 à préparer — 521 pages, dont **101 à lire par l'image ⇒ ≈ 1,82 $** (+ ≈ 0,003 $ de vecteurs). **Stock entier**, pour plus tard : 290 documents à préparer, 5 822 pages, 1 183 à lire par l'image ⇒ ≈ 21,29 $ (+ ≈ 0,03 $ de vecteurs). Montant annoncé à Eric ; geste 5 (préparer les 32 documents utiles) sur son oui.
- 2026-12-04, 16:40 UTC — geste 5 lancé (oui d'Eric) : `rag_document_prioriser` sur les 43 lignes sources des 32 documents utiles, 32 en file. **Bloqué au calcul des vecteurs** : à 17:03 UTC, les 32 textes sont prêts (lecture par l'image faite, 58 lots réglés, payés par la plateforme), mais chaque appel au service de vecteurs d'OpenAI répond **HTTP 429** (journaux de `documents-ingestion`) ; dernier vecteur calculé le 2026-11-30. Les documents sont rendus à la file (« vecteurs_indisponibles », reprise à 5 min × rendus, 1 à 5 rendus à 17:03) ; ils ne passent en échec qu'au 12ᵉ rendu (≈ 5 h 30) et un échec est repris après 24 h. Rien d'autre n'est payé en attendant (le texte est gardé). À faire par Eric : vérifier le crédit ou la limite du compte OpenAI de la clé `OPENAI_API_KEY` ; la file reprend seule ensuite.
- 2026-12-04, 17:55 UTC — geste 5 **terminé** : après le crédit de 10 $ posé par Eric sur le compte OpenAI (vers 17:25, la clé n'a pas changé), les vecteurs ont repris à 17:26 ; les 32 documents utiles sont prêts (33 avec celui qui l'était déjà), 667 passages, 0 échec. Coût réel, payé par la plateforme : lecture par l'image 0,99 $ (30 lots, 101 pages annoncées, estimation 1,82 $) + vecteurs 0,004 $. Prochain geste : 6 (banc de réponses, payant).
- 2026-12-04, 19:07–19:14 UTC — geste 6, **banc de réponses joué** (oui d'Eric ; relais `ia-banc-relais` déployé puis **supprimé**, 404 constaté). Rapports dans `scripts/ia/out/` (non versionnés). Justes sur 22 = pages citées + refus justes + document cité pour les 2 questions sans page :
  - **Haiku 5.5 borné : 15/22** (pages 12/18, refus 1/2, documents 2/2), 0,0008 $ la question, ≈ 3,4 s ; sans borne : pages 10/18, refus 0/2.
  - **Sonnet 5.5 borné : 18/22** (pages 15/18, refus 1/2, documents 2/2), 0,016 $ la question en moyenne, ≈ 6 s ; sans borne : pages 9/18, refus 0/2. **Question isolée la plus chère : 0,0225 $** (datura-allumage-rate).
  - Échecs de Sonnet borné : bougie d'allumage du Datura A6 et de l'Idol 7 (« rien trouvé » : la recherche ne sort pas la page de nomenclature) ; creuset du Datura (bon document, page 45 au lieu de 43) ; Wi-Fi du Datura (l'attendu « absent » est faux dans la base : la « Procédure KIT WIFI ASTREL » y répond). Attendus toujours non validés par Eric.
  - Sans borne, les deux modèles décrochent comme la recherche seule (15/20 sans filtre au banc de recherche) : la question libre de la Bibliothèque est la faiblesse connue.
  - **Reste du geste 6 : choix du modèle par Eric** (le code dit encore Haiku, 2 crédits) ; avec Sonnet, `USAGES.question_documents` passerait à `claude-sonnet-5-5`, estimation 3 crédits, puis sync et redéploiement de `documents-repondre`.
- 2026-12-04 — geste 8, **module `questions_documents` ouvert pour Mayer** (oui d'Eric, depuis la session des questions sur le RAG), avant le choix du modèle : la carte répond donc avec Haiku 5.5 (2 crédits) tant que le geste 6 n'est pas tranché. Même voie que pour `exploration_base` : `public.org_set_modules` envoyée par l'API de management avec `{"questions_documents": true}` seul, aucun `UPDATE` à la main. Constaté en lecture seule : Mayer seule a le module, `ia_service` y est ouvert, une ligne au journal des modules (18 lignes, clé absente avant). Clients d'essai qui ont le plus de documents prêts : CLI-01053, CLI-00613 (CDC LP9, 12 documents), CLI-01906 (CDC LP6, 12), CLI-00398 (Lodi 10, 7). Prochain geste : 9 (recette).
- 2026-12-04 — geste 6 tranché : **Eric garde Haiku 5.5** pour la recette (`USAGES.question_documents` inchangé, 2 crédits, rien à redéployer). Sonnet reste l'option si la recette juge les réponses trop faibles.
- 2026-12-04, ~20:45 UTC — **correctif de recette** (oui d'Eric, commit `5ea5ac88`). Cas : « donne-moi la liste des codes erreurs » sur le CDC LP9 de CLI-01053 ; le guide des alarmes tient en 11 passages, la recherche n'en ramenait qu'un (p. 3), la réponse disait « pas de liste complète » (honnête, inutile). Deux corrections : (1) un passage trouvé dans un document de 15 passages au plus fait lire tout le document au modèle (`elargirPassages`, budget 24 000 caractères ajoutés), lu par la nouvelle fonction `public.rag_passages_des_documents` (SECURITY INVOKER, la RLS décide) ; (2) vocabulaire du métier dans la requête par mots (`termesAvecSynonymes` : « codes erreurs » → « alarme », « panne » → « dépannage »…). Essai annulé en production réussi (guide 11 passages, notice longue 0, seuil, inconnu 0, droits), puis **migration `20261205_2` appliquée** (418 ms) et inscrite au registre (version `20261204204658`) ; `anon` et `baikal_reader` n'exécutent pas la fonction, `authenticated` oui. **`documents-repondre` et `documents-rechercher` redéployées** (401 sans jeton). Pas encore éprouvé par une question réelle ; banc de réponses non rejoué. Suite décidée par Eric : une **taxonomie de concepts par métier, de niveau application** (jamais par organisation), chantier à part.
- 2026-12-05 — geste 6, **choix d'Eric : Haiku 5.5** (1 crédit la question, contre 3 pour Sonnet). `USAGES.question_documents.estimation` passe de 2 à 1, modèle inchangé (`claude-haiku-5-5`), copie Deno synchronisée. `documents-repondre` **redéployée** le même jour (oui d'Eric ; version 7, `verify_jwt = true` relu avant et reposé à l'identique) : sans jeton 401, avec la clé publique la fonction répond par sa propre garde (400 `org_id requis`), elle démarre. **Geste 6 terminé.** Prochain geste : 7 (pousser le site).
- 2026-12-05 — geste 7, **site poussé** (oui d'Eric ; `a3dca7e5`, build local vert, déploiement de production Vercel prêt). Le push a emporté aussi deux commits d'une autre session (`337d0250`, `1b698370` : fichier de migration `20261207_1_reference_commune.sql` et son assertion, non appliqués — un fichier poussé n'applique rien). La carte reste invisible tant que `questions_documents` est fermé. Prochain geste : 8 (ouvrir le module pour Mayer).
- 2026-12-05, 08:28 UTC — geste 8 (oui d'Eric) : `org_set_modules` avec `{"questions_documents": true}` pour Mayer, par l'API de management (clé de Baikal absente du poste). **Le module était DÉJÀ ouvert** depuis le 2026-12-04, 20:16 UTC (ligne 19 du journal `org_modules_journal`, autre session) : l'appel n'a rien changé, il a seulement ajouté la ligne 20 (avant = après). Mayer est la seule organisation où il est ouvert, `ia_service` aussi. 6 questions déjà gardées dans `documents_questions` (du 2026-12-04 20:24 au 2026-12-05 08:11 UTC) : la recette a de fait commencé. Prochain geste : 9 (recette, `docs/recette-2026-12-interroger-documentation.md`).
- 2026-12-05 — **toute l'IA en un seul module** (décision d'Eric pendant la recette : « regroupe toute l'IA dans le même module ») : `ia_service`, renommé « Intelligence artificielle », ouvre notice, documentation, Assistant et recherche web ; les clés `assistant`, `exploration_base`, `questions_documents` quittent le catalogue ; palier `ia` gardé à part. Commit `7a18e692`. Avant tout, `ia_service` refermé chez Cimaj (ouvert par Eric à 09:37 UTC pour essai ; journal ligne 22). Migration `20261208_1` (garde de l'Assistant sur `ia_service` seul, harnais `assert-ia-un-seul-module.sql` vu en échec puis vert) appliquée en production et inscrite (`20261205101224`) ; edges redéployées : `assistant-base` v6, `assistant-pieces` v13, `documents-repondre` v8, `baikal-admin` v29 (`verify_jwt` relus et reposés) ; site poussé, déploiement `dpl_9o5TQeMqCYLAjBA9WvFVXet1664L` prêt. Mayer seule a le module ouvert.
- 2026-12-05 — geste 9, **recette close** (`docs/recette-2026-12-interroger-documentation.md`) : C701 à C713 validés, R701 corrigée (retest C714 ouvert), A701 à A704 à trancher ; POC jugé concluant par Eric (« un bon use case pour notre RAG »). Geste 10 : `documents_question_ranger` et `documents_question_signaler` ajoutées à `FUNCTIONS` de `snapshot.mjs` (signatures relues en prod) ; **pas** `documents_question_etat_client` ni `rag_documents_appareils` : en `LANGUAGE sql`, elles lisent `rag_sources`, `rag_documents` et la vue `majordhome_equipment_model_documents`, non photographiées, et feraient échouer le chargement de la photo. Aucune photo n'a été prise.
