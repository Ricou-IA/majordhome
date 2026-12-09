# RAG — découpage v3, tableaux en image, texte abîmé (R804, R807, R802)

Recette `docs/recette-2026-12-rag-batipedia.md`, étape 5 des corrections. Règle d'Eric : un système, jamais un cas.
Les trois correctifs imposent de refaire le texte et les passages des documents touchés : **une seule réindexation**,
un document à la fois, après mesure. Ce plan est le point d'arbitrage d'Eric (dépense et charge de la base).

## Mesures (2026-12-08, lecture seule)

Corpus : 179 documents Batipedia, 6 594 pages (48 réglementation / normes, 50 guides, 81 avis techniques).

| Défaut | Mesure | Pages | Coût de relecture par l'image (0,018 $ la page, mesuré le 2026-12-01) |
|---|---|---|---|
| R802 texte abîmé | règle `texteAbime` : exactement 4 documents sur 220 communs (AKYR-1, AKYT-1, AKYU-1, AKYV-1) | 321 | ≈ 5,8 $ |
| R807 tableaux / abaques en image | normes + guides (98 documents, PDF téléchargés) : pages dont les images couvrent ≥ 20 % | 1 146 (dont 486 avec une légende « Tableau / Figure / Abaque N ») | 8,7 $ (légendées) à 20,6 $ (toutes) ; avis techniques non mesurés (81 documents, 195 Mo) |
| R804 sommaires, pages de garde, bibliographies | repérage approché sur le texte stocké | ≈ 259 pages de sommaire, 21 de bibliographie, 179 pages de garde | aucun (découpage) |

Réindexation des 179 documents (passages + vecteurs + enrichissement) : vecteurs négligeables, enrichissement
≈ 2 $ (0,16 $ pour 41 documents le 2026-12-06), soit **≈ 8 à 30 $ au total selon le choix R807**.

Constats en passant (hors de ces trois correctifs) : les notices Invicta (LP9, LODI 7-10, DATURA 6-9, IDOL 7-10)
portent une autre police abîmée (« Lhappareil » pour « L'appareil », « Ðtre » pour « être ») ; les variables des normes
(« Wmax », « Tfumée ») ne sont pas un abîme. Un poêle « INVICTA LODI » de Mayer est typé « Poêle à bois ou insert »
(donnée à corriger sur la fiche).

## R802 — texte abîmé (CODÉ, non déployé)

`src/lib/ia/lisibilite.js` : `motsAttaqueImpossible` (majuscule consonne suivie d'une consonne qui ne peut pas ouvrir un
mot français, mots d'au moins 4 lettres) et `texteAbime` (au niveau du document : ≥ 100 attaques impossibles pour
1 000 mots ET ≥ 30 % des phrases commençant par une minuscule — mesuré 147-292 et 48-56 % dans les 4 guides, 89 et
14 % au plus ailleurs). `choisirMethode` envoie alors tout le document à la lecture par l'image (`qualite.pagesAbimees`).
Mise en service : sync + redéploiement de `documents-ingestion` et `ia-notice` (préparation partagée), puis reprise des
4 documents (`reprendre-document-commun.mjs`, un à la fois).

## R804 — découpage v3 (décision d'Eric : sommaire → chemin de sections, règle fixe)

1. **Sommaire repéré** par une règle fixe : page dont la moitié des lignes au moins finit par un numéro de page
   (points de conduite ou blancs) et dont les numéros croissent. Ses entrées (numéro, titre, page) forment l'arbre des
   sections du document ; la page de sommaire ne produit aucun passage.
2. **Chemin de sections** : chaque passage reçoit `[Chemin : A > B > C]` dans son en-tête indexé, déduit de la page de
   début et des titres du sommaire repérés dans le texte (sinon des numéros de section « 8.1. ») ; jamais un modèle.
3. **Page de garde** retirée : page 1 sans entrée de section et dont le texte est fait des mentions de diffusion
   répétées sur tous les documents d'une même source (mesuré par répétition, pas par liste).
4. **Bibliographie** : section titrée « Bibliographie / Références normatives » retirée des passages ; les références
   citées (`referenceDuTitre`) rangées dans les métadonnées du document (`normes_citees`).
5. `DECOUPAGE.version = 3`, tests sur des extraits fabriqués (pas de texte Batipedia dans le dépôt).

## R807 — tableaux et abaques en image

Option A (recommandée pour commencer) : pages légendées dont les images couvrent ≥ 20 % (486 pages, ≈ 8,7 $), lues par
l'image avec une consigne qui exige les tableaux ligne par ligne ; mesure sur ALUF-1 (tableaux 6 et 7, C802) avant
d'étendre. Option B : toutes les pages ≥ 20 % (≈ 20,6 $ + avis techniques). Option C : LlamaParse comme Arpet (compte
et coût à ouvrir).

## Ordre de mise en service (un oui d'Eric par lot, arrêt au premier échec)

1. R802 : déploiement + reprise des 4 guides (≈ 5,8 $), banc.
2. Découpage v3 : code + tests, essai sur 3 documents (un DTU, un guide, un avis technique), banc avant/après.
3. R807 option retenue : essai sur ALUF-1, puis le reste.
4. Réindexation du reste, **un document à la fois**, cron `*/2` pendant le lot, temps de lecture des clients surveillé,
   rattrapage des questions types sans vecteur à la fin (incident du 2026-12-07).

## État au 2026-12-08 (après-midi)

- **R802** : livré, les 4 guides relus par l'image (3,89 $). Les grosses préparations ne dépassent plus le temps de
  calcul de l'edge (décision de préparation enregistrée).
- **R804** : découpage v3 codé, migration `20261214_1` appliquée, mentions Batipedia mesurées (33 segments),
  `documents-ingestion` redéployée. Essai sur AGOE-1, ALUF-1, UHHC-2 (texte gardé). Écart au plan : `normes_citees`
  n'est pas fait (aucun lecteur) ; le seuil de répétition des mentions est 30 % des documents (le tampon Batipedia
  n'est que sur 97 documents sur 179).
- **R807** : consigne de transcription corrigée (tableaux en image avec leurs valeurs) et reprise d'une page omise ;
  essai sur ALUF-1 : 35 pages, 0 vide, 1,10 $. **Le seuil d'image doit être 10 %, pas 20 %** (p. 59, Tableau 5, est à
  17 %) : 754 pages légendées dans les normes et guides au lieu de 486.

## Réindexation des 176 autres documents Batipedia (faite le 2026-12-09)

**Fait** (bilan détaillé dans `docs/recette-2026-12-rag-batipedia.md`) : pilote `scripts/documents/reindexer-un-par-un.mjs`,
97 normes et guides (719 pages relues par l'image, 8,3 h, 10,95 $) puis 80 avis techniques (508 pages, 6,7 h,
4,51 $) ; les 179 documents en v3, prêts, enrichis, questions types toutes vectorisées. Le tableau ci-dessous est le
plan de charge d'origine.

| Lot | Documents | Lecture par l'image | Coût estimé |
|---|---|---|---|
| Découpage v3 seul (texte gardé) | 176 | aucune | ≈ 1 $ (enrichissement ; vecteurs négligeables) |
| R807 option A, normes et guides | 55 documents ayant des pages légendées à image ≥ 10 % | ≈ 720 pages (754 moins ALUF-1) | ≈ 11 $ (0,015 $ la page, reprises d'omission comprises) |
| R807 avis techniques | 81 | non mesuré | à mesurer d'abord (PDF à télécharger, PyMuPDF, gratuit) |

Charge et déroulement :
- **Un document à la fois** : remis en file (`reprendre-document-commun.mjs --relire-pages <pages>` s'il a des pages
  choisies, sinon `--garder-texte`), puis le suivant seulement quand le précédent est prêt ET enrichi. Il faut un petit
  pilote séquentiel qui fait exactement cela et s'arrête au premier échec (à écrire sur le oui : la règle « jamais de
  boucle sur un lot » du script de reprise vise une remise en file de masse, pas un enchaînement un par un).
- Durées mesurées : 2 à 6 min par document (passages, vecteurs, enrichissement), 4 pages lues par l'image par minute.
  Soit ≈ 9 h pour le découpage et ≈ 3 h de lecture par l'image : à lancer un soir, cron inchangé (`* * * * *`, un
  document en file à la fois, aucun chevauchement possible).
- Surveillance : `rag_ingestion_runs` (erreurs, durées) et `ia_usages` (coût) toutes les 30 min ; arrêt si une
  préparation échoue ou si un passage du cron dépasse 120 s.
- Après : bancs avant/après, questions de la recette à reposer (C801, C802, C804, C805, C807, C809), puis mesure des
  avis techniques pour R807.
