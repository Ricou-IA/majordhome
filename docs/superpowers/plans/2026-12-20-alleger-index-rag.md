# Alléger l'index du RAG (2026-12-20)

## Pourquoi

Supabase a prévenu le 2026-12-20 que le projet `ejqqqwudmizqisdkxohw` épuise son budget d'entrées-sorties disque
(« Disk IO Budget »). L'instance Micro a 1 Go de mémoire ; les deux index HNSW des vecteurs pèsent 1,2 Go
(`rag_question_vecteurs` 827 Mo, `rag_vecteurs` 348 Mo) et ne tiennent plus en mémoire : chaque écriture de vecteur et
chaque recherche lisent le disque au hasard. Base de 3,3 Go, dont 2,5 Go de vecteurs.

Inventaire du même jour :

| Marque | Passages | Questions types | Documents prêts | Usage |
|---|---|---|---|---|
| Palazzetti | 25 233 (64 %) | 64 735 (64 %) | 398 | 7 appareils au parc, aucune question posée |
| Éditeur (règles et guides) | 13 357 (34 %) | — | 179 | l'essentiel des questions |
| Invicta | 1 035 (3 %) | — | 41 | 52 appareils au parc |

Les notices Palazzetti relevées sont multilingues (« FR, ES, SV », « FR, ES, CS ») : environ la moitié de leurs pages ne
sont pas en français, et le détecteur de langue d'alors n'en écartait aucune.

## Décisions d'Eric (2026-12-20)

1. Retirer les notices Palazzetti de l'index (« Oui, prépare-le »).
2. La bibliothèque des modèles est en français : « les autres langues c'est inutile ».

## Ce que contient le dépôt

- **Migration `20261229_1_rag_documents_retirer_index.sql`** : `public.rag_documents_retirer_index(uuid[])`,
  `service_role` seul. Supprime les passages (et en cascade vecteurs, questions types et leurs vecteurs, cibles,
  concepts, références, enrichis) et remet le document en stock (`en_attente`, priorité 0, `erreur =
  'retire_de_l_index'`). Garde la ligne, ses sources, ses cibles, sa signature et son texte préparé : le réindexer ne
  repaie pas la lecture du PDF. Refuse tout si un document est au bail vivant. Au plus 50 documents par appel.
  Répétition autonome réussie : `scripts/migration-rehearsal/assert-rag-retirer-index.sql` (commande en tête du fichier).
- **Script `scripts/documents/alleger-index.mjs`**, une étape par appel : `bilan`, `index-retirer`, `retirer`,
  `compacter`, `index-refaire`. Chaque étape exige le cron d'ingestion en pause et aucun bail vivant. L'API de gestion
  coupe une requête à 125 s (mesuré) : `compacter` et `index-refaire` passent par une tâche pg_cron programmée pour une
  seule exécution, suivie puis retirée.
- **Filtre « français seulement »** : `pageEtrangere` (alphabet + mots-outils propres au français) et
  `pagesFrancaises` dans `src/lib/ia/lisibilite.js`, appliqués à la préparation (`choisirMethode` : une page étrangère
  n'est pas lue par l'image) et au découpage (`decouperDocument`, `DECOUPAGE.version` 4 : une page étrangère ne fait
  aucun passage). Un document sans aucune page française reste entier. Mesuré sur 824 pages françaises (guides de
  l'éditeur, Invicta, autres marques) : aucune écartée ; notices Palazzetti trilingues : 83 → 48 et 94 → 54 pages.

## Mise en service (sur le oui d'Eric, enchaînée, arrêt au premier écart)

De jour :

1. Appliquer `20261229_1` ; contrôle : `has_function_privilege` anon / authenticated / service_role = f / f / t.
2. `npm run sync:tournee-engine` est fait dans le commit ; déployer `documents-ingestion` (préparation, découpage v4)
   et `ia-notice` (« Demander à la notice » lit le PDF par `choisirMethode`). `documents-rechercher` et
   `documents-repondre` ne lisent de `reglages.js` que le modèle de vecteurs, inchangé : rien à redéployer.

Fait le 2026-12-20 vers 11 h 30 : étapes 1 et 2 (edges `documents-ingestion` v25, `ia-notice` v22, qui embarquent aussi
`8ac85dae`, transcription à 16 000 jetons) ; `--etape essai-tache` réussi (tâche 37 exécutée une fois, retirée).

De nuit (usage mesuré : 3 personnes de Mayer, en journée ; la recherche sera lente ou en erreur pendant la fenêtre) :

3. `node scripts/documents/alleger-index.mjs --etape bilan --marque PALAZZETTI` — chiffres de départ
   (`--etape essai-tache` d'abord sur une base où la tâche unique n'a jamais servi).
4. `--etape index-retirer` — supprime les deux index HNSW (sinon chaque suppression les ferait nettoyer, très cher).
5. `--etape retirer --marque PALAZZETTI` — environ 494 documents par lots de 10 ; s'arrête sur deux lots de plus de
   60 s ; rejouable.
6. `--etape compacter` — `CLUSTER` de `rag_question_vecteurs` puis de `rag_vecteurs` (place rendue au disque).
7. `--etape index-refaire` — recrée les deux index à l'identique (`m = 16`, `ef_construction = 64`, partiels sur
   `openai/text-embedding-3-small`).
8. Contrôles : tailles (attendu : index des questions ≈ 300 Mo, des passages ≈ 125 Mo ; tables de vecteurs ≈ 350 et
   135 Mo), une recherche réelle (`node scripts/documents/essai-question.mjs "<question>"`) sur une notice Invicta et
   sur une règle, aucune tâche `rag-alleger-*` restée dans `cron.job`.

**Exécuté le 2026-12-20 entre 11 h 45 et 12 h 05 (Eric : « Libère maintenant », dimanche, aucun usage humain du
jour)** : index retirés (1 s) ; 493 documents retirés, 25 233 passages, 50 lots de 10, 10,4 s au plus ; compactage
28 s + 13 s (tâches pg_cron 38, 39) ; index refaits 15 s + 56 s (tâches 40, 41), valides, définitions identiques ;
aucune tâche `rag-alleger-*` restée.

| Objet | Avant | Après |
|---|---|---|
| Base | 3 292 Mo | 1 595 Mo |
| `rag_question_vecteurs` (avec index) | 1 778 Mo | 573 Mo |
| index des questions | 827 Mo | 277 Mo |
| `rag_vecteurs` (avec index) | 721 Mo | 230 Mo |
| index des passages | 348 Mo | 112 Mo |

Recherches réelles : « hauteur minimale du conduit de fumée au-dessus du faîtage » → NF EN 15287-2 tableau D.2 et
15287-1 tableau D.1 (3,4 s) ; « comment nettoyer la vitre du poêle Invicta Datura » → Notice DATURA p. 42 (1,8 s).
`rag_passages` (177 Mo, 64 % de lignes mortes) n'est pas compacté : l'autovacuum rend la place réutilisable.

La reprise du cron `documents-ingestion` (en pause depuis le 2026-12-20) reste une décision d'Eric.

## Après

- Une notice Palazzetti revient d'elle-même quand quelqu'un ouvre un appareil Palazzetti (`rag_document_prioriser`,
  priorité 2), avec ses seules pages françaises, sans relire le PDF.
- Les notices Invicta en attente (priorité 0) passeront avec le filtre de langue quand Eric les fera indexer.
- Levier suivant si la base regrossit : vecteurs en demi-précision (`halfvec`), index deux fois plus petits.

## Retour arrière

- Index : `--etape index-refaire` (idempotent, `IF NOT EXISTS`).
- Documents retirés : remonter leur priorité à 1 ; ils repassent par la file depuis leur texte préparé (coût : vecteurs
  et enrichissement).
- Fonction : `DROP FUNCTION public.rag_documents_retirer_index(uuid[])`.
