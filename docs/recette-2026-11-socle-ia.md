# Recette — Socle IA et « Trouver la pièce ou la panne » (2026-11-29)

- **Adresse testée** : https://majordhome.vercel.app (front `758c6acc`, déploiement de production prêt ; les commits
  suivants ne touchent que la doc et les scripts).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie (`ia` et `ia_service` ouverts le 2026-11-29).
- **Appareil de test** : fiche client **BOYER SYLVIE (CLI-00398)**, poêle **LODI 10 NOIR - P641974** (7 documents du
  fabricant, dont la notice Nuova Nola-Lodi 7-10 : 56 pages, dont 9 à lire par l'image).
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- Spec : `docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md` ; mise en service :
  `docs/superpowers/plans/2026-11-28-socle-ia-notice-sav-mise-en-service.md`.

## Déjà fait, vérifié le 2026-11-29

- Migrations `20261130_1` → `_4` appliquées et inscrites au registre ; aucune RPC ni table nouvelle ouverte à `anon`.
- Edges `baikal-admin`, `assistant-pieces`, `assistant-pieces-cron`, `ia-notice` déployées ; `ia-notice` en
  `verify_jwt = true`. Secret `ANTHROPIC_API_KEY` présent (nom vérifié).
- Banc : 18/20 (Haiku 5.5). Préparation d'une notice éprouvée hors base sur Lodi 10 (Sonnet 5.5, 0,08 $).
- Baikal : `ia_service` puis `ia` posés pour Mayer (journal `org_modules_journal` n° 14 et 15, 13 h 29 et 13 h 30 UTC) ;
  H&E ouvert puis refermé à 5 s d'écart (n° 12 et 13), donc fermé. Cimaj : rien.
- Avant tout test : solde de Mayer = 5 000 crédits, `ia_usages` = 0 ligne, `document_textes` = 0 ligne.

## Tests

- [x] **C301. Le bouton apparaît sur l'appareil.** 2026-11-29
  Où : Clients → BOYER SYLVIE → onglet Équipements → carte du poêle LODI 10.
  Saisir : rien.
  Attendu : un bouton « Trouver la pièce ou la panne » (et plus « Trouver une pièce »).
  Vérification : rien (affichage seul).
  Retour d'Eric : « oui je le vois ».

- [x] **C302. Préparer la notice.** 2026-11-29, après correction de R301
  Où : clic sur « Trouver la pièce ou la panne » → étage « Demander à la notice ».
  Saisir : « Préparer la notice », puis attendre (la fenêtre avance seule, lot par lot).
  Attendu : une progression, puis la notice prête sans message d'erreur. Compter environ 1 minute.
  Vérification : `document_textes` (statut `pret`, `nb_pages`, `qualite.pagesNonTranscrites`), `ia_usages`
  (usage `preparation_document`, coût réel, aucun `code_erreur`), solde inchangé (texte commun payé par la plateforme).
  Premier essai : arrêt à 2 lots sur 3 (R301). Après correction, Eric : bouton « Demander à la notice » ouvert.

- [x] **C303. Une question dont la réponse est dans la notice.** 2026-11-29
  Où : même fenêtre, champ « Pièce ou panne recherchée ».
  Saisir : « La vitre est fêlée, quelle pièce commander ? », puis « Demander à la notice ».
  Attendu : en quelques secondes, une réponse qui cite la notice avec une page cliquable et une référence de pièce
  reconnue dans la nomenclature. Cliquer la page ouvre le lecteur à cette page.
  Vérification : `ia_usages` (usage `question_notice` réglé, coût réel), `notice_questions` (question gardée, auteur),
  solde = 5 000 moins le coût, référence présente dans `equipment_model_parts` du modèle.
  _Partiel (2026-11-29)_ : réponse juste — vitre 1251114300, repère ACC, « Dans la nomenclature », geste « Mettre sur la
  demande SAV » ; avertissement « ne pas utiliser l'appareil vitre cassée (page 17) ». Lu en base : `question_notice`
  réglé, Haiku 5.5, 3,8 s, 0,0096 $ (73 339 jetons des 7 documents mis en cache), 3 crédits réservés, 1 réglé, solde
  4 999 ; question gardée dans `notice_questions` avec son auteur ; nomenclature du modèle : ACC · 1251114300 · VITRE.
  Clic sur « NUOVA NOLA-LODI 7-10, page 52 » : le lecteur s'ouvre dans la fenêtre à 52 / 56 (éclaté des pièces de
  rechange). Pages citées titrées par le nom du document. Voir R302 et A302.

- [x] **C304. Une question hors de la notice.** 2026-11-29
  Saisir : ~~« Comment connecter le poêle au wifi ? »~~ « Comment remplacer le ballon d'eau chaude ? », puis
  « Demander à la notice ».
  _2026-11-29, premier essai (wifi)_ : réponse détaillée sur le kit Winet+ — juste : le Lodi 10 a 7 documents, dont
  « Procédure Kit Wifi Winet+ » (30 pages, Winet aux pages 1, 3, 4, 8…) et « Micronova N100 Dépannage » (REG CODE
  page 31). Attendu mal choisi (repris du banc, où le Datura n'avait que sa notice). Question remplacée par une
  question vraiment absente : « ballon », « eau chaude », « circulateur » ne figurent dans aucun des 7 documents.
  _Deuxième essai (ballon)_ : pastille « Rien trouvé dans les documents », explication juste (poêle à air chaud
  ventilé), aucune pièce inventée ; « Chercher sur le web » proposé. Lu en base : 3 questions réglées, aucun
  `code_erreur`, 1 crédit chacune, solde 4 997. Troisième question à 0,001 $ (73 339 jetons relus en cache, posée
  90 s après la deuxième) ; la deuxième, 7 min après la première, a tout relu (cache de 5 min) : 0,0097 $.
  Attendu : la réponse dit que la notice n'en parle pas, sans inventer de pièce ; le bouton « Chercher sur le web »
  apparaît alors.
  Vérification : `ia_usages` (une ligne de plus), `notice_questions` (réponse `rien_trouve`).

- [x] **C305. L'historique de l'appareil.** 2026-11-29
  Où : fermer la fenêtre, la rouvrir sur le même poêle.
  Attendu : les deux questions précédentes et leurs réponses, sans nouvel appel ni nouveau crédit.
  Vérification : `ia_usages` inchangé.
  Fenêtre rouverte : les 5 questions avec date et auteur ; clic sur « Comment remplacer le ballon d'eau chaude ? »,
  Eric : « oui elle s'affiche ». Lu en base : toujours 5 appels, dernier à 21:43:19 UTC, solde 4 995. Voir A303.

- [x] **C306. Utilisation de l'IA.** 2026-11-29
  Où : Paramètres → Fonctions IA → Utilisation de l'IA.
  Attendu : le solde du mois (5 000 moins ce qui a été consommé), la consommation par usage et par personne, la liste
  des derniers appels avec ton nom.
  Vérification : refaire le calcul depuis `ia_usages` et le comparer aux chiffres affichés.
  _Partiel (2026-11-29)_ : « Par usage » Question à la notice 5 appels / 5 crédits, Préparation d'un document 6 / 0 ;
  « Par personne » Eric Pudebat 11 / 5 ; 11 derniers appels de 22:16 à 22:43, tous « Réglée » — identique à
  `ia_usages` (5 questions à 1 crédit, 6 préparations à 0). En-tête : « Crédits restants ce mois 4 995, sur 5 000 ·
  palier Version IA », « Crédits utilisés 5, 11 appels », « Appels annulés 0 » — `ia_solde` = 4 995.

- [ ] **C307. Recherche sur le web, payée en crédits (facultatif : ≈ 0,60 $).**
  Où : depuis C304, « Chercher sur le web ».
  Saisir : lancer la recherche proposée, attendre la réponse (1 à 3 minutes).
  Attendu : la recherche aboutit comme avant ; le solde baisse du coût réel (≈ 60 crédits), pas des 120 réservés.
  Vérification : `assistant_recherches` (statut final, `ia_usage_id` renseigné), `ia_usages` (usage `recherche_web`
  réglé, coût aux jetons du relais), solde.
  _En passant (2026-11-29, 21:48 UTC)_ : « joint de porte du poêle » posé à la notice — réponse prudente et juste :
  « JOINT D11 PORTE ACIER » 1090001110 (seul joint de la nomenclature qui cite la porte, sur six), à confirmer ; pages
  47 et 48 de la notice (contrôle et remplacement des joints). 0,0012 $, 1 crédit. Toujours « doc 1 », « doc 7 » (A302).
  _Partiel (2026-11-29)_ : la recherche aboutit (21:50 → 21:52 UTC, 2 min 34) — joint D11 1090001110 confirmé dans la
  rubrique Lodi 7 / 10 de Négostock (5,70 € le mètre) et en kit chez La Centrale du Poêle (18 €), prix lus sur les
  pages, un faux ami écarté (« Borea 8 »), vérifications utiles. `assistant_recherches` : `terminee`, `ia_usage_id`
  renseigné. Mais le débit est faux : voir R304. Le champ vide est R303.

- [x] **C308. Le même bouton dans la fiche SAV.** 2026-11-29
  Où : SAV → carte **LODDO GERARD** (colonne Demande, poêle ANTAYA - P611444, seule demande SAV ouverte dont l'appareil
  a un modèle fabricant) → fiche SAV → bloc des pièces du modèle.
  Attendu : « Trouver la pièce ou la panne » à la place de « Trouver une pièce ».
  Vérification : rien (affichage seul).
  Capture d'Eric : bouton « Trouver la pièce ou la panne » sous la nomenclature du poêle Antaya, dans la fiche SAV.

- [-] **C309. Une entreprise sans `ia_service` garde l'ancien bouton.**
  Non testable par Eric sans compte Cimaj ou H&E. Vérifié en base : `ia_service` absent ou faux pour Cimaj et H&E.

## Bilan au 2026-11-29 (fin de recette)

- **Validés** : C301, C302 (après R301), C302bis, C303, C304, C305, C306, C308.
- **Partiel** : C307 — la recherche web aboutit, le débit est faux (R304).
- **Non testable** : C309 (pas de compte Cimaj ni H&E ; vérifié en base).
- **Anomalies** : R301 corrigée (`6329eb5e`) ; R302, R303, R304 corrigées le même soir (`411e5936`), retests C303bis et C307bis validés.
- **Améliorations** : A301 (préparation dès l'envoi d'un document, demandée par Eric), A302, A303, A304.
- Consommation du test : 6 préparations (0,12 $, plateforme), 6 questions (6 crédits), 1 recherche web (120 crédits
  débités, 0,67 $ réels, ramenés à 67 crédits par la correction de R304) ; solde de Mayer 4 927.

## Anomalies

- [x] **R301. La préparation s'arrête en « prend plus de temps que prévu » (C302).**
  Constaté le 2026-11-29 sur la notice Lodi 10 : 2 lots sur 3 faits (21:16:30 et 21:19:49 UTC, 0,038 $ + 0,036 $,
  aucune erreur), 55 pages sur 56 écrites, il reste la page 54. Cause : à la fin d'un lot, l'edge écrit l'avancement
  en `en_cours` et `document_texte_avancer` prolonge alors le bail de 3 minutes ; l'appel suivant de la même fenêtre
  reçoit `occupe` et attend que le bail expire. Chaque lot coûte donc 3 minutes d'attente, et la fenêtre abandonne au
  bout de 40 appels (≈ 200 s). Correctif proposé : libérer le bail à la fin d'un lot (paramètre `p_liberer` de
  `document_texte_avancer`, migration + redéploiement d'`ia-notice`). A301 (préparation en tâche de fond) rencontrerait
  le même défaut.
  **Corrigé le 2026-11-29** : fonction `document_texte_liberer` (migration `20261130_5`, appliquée et inscrite au
  registre, `service_role` seul, harnais `assert-document-texte-liberer.sql` vert avec `assert-socle-ia.sql`) appelée par
  `ia-notice` après un lot qui laisse des pages à lire ; `ia-notice` redéployée. À refaire : C302bis.

- [x] **R302. L'étage « nomenclature » ne trouve rien sur une phrase (C303).**
  Saisie « La vitre est fêlée, quelle pièce commander ? » : « Rien dans la liste des pièces du modèle pour cette
  saisie », alors que la nomenclature a « VITRE » (et que la notice l'a trouvée). `chercherDansNomenclature` prend la
  saisie entière comme un seul terme (découpe sur `,` et `;` seulement). Correctif proposé : chercher mot par mot, mots
  vides écartés (« la », « est », « quelle », « pièce », « commander »…), dans `src/lib/catalogue/nomenclature.js` avec
  son test.
  **Corrigé le 2026-11-29** : `lignesNomenclature` (`src/lib/ia/fenetrePieces.js`) garde la recherche d'avant et, quand
  elle ne trouve rien, cherche chaque mot utile (liste `MOTS_VIDES`, dont « poêle »), les lignes qui en contiennent le
  plus d'abord ; `chercherDansNomenclature` (filtre de la fiche équipement) n'est pas touché. Test « une phrase se
  cherche mot par mot ». À refaire : C303bis.

- [x] **R303. « Chercher sur le web » repart d'un champ vide (C307).**
  Eric : « rechercher sur le web demande une nouvelle question, ça n'enrichit pas la question actuelle ». Le sous-calque
  est l'ancienne fenêtre « Trouver une pièce » (`TrouverPieceModal`), montée sans la saisie de la fenêtre
  (`TrouverPieceOuPanne.jsx`, `sousCalque === 'web'`) ; son champ démarre à `''`. Correctif proposé : passer la saisie
  courante (`demandeInitiale`) et l'afficher préremplie. Enrichir la recherche de ce que la notice a déjà trouvé : A304.
  **Corrigé le 2026-11-29** : `TrouverPieceModal demandeInitiale`, passée par `TrouverPieceOuPanne`. À refaire : C307bis.

- [x] **R304. Une recherche web est débitée 120 crédits au lieu d'environ 67 (C307).**
  `ia_usages` : 458 541 jetons d'entrée tarifés plein pot (5 $ / M, `claude-opus-4-8`) = 2,43 $, ramenés à la réserve
  par `ia_credit_regler` (`LEAST(réels, réservés)`) : 120 crédits, solde 4 874. Coût réel lu dans Hermes
  (`state.db`, `session_model_usage`, session = id de la recherche) : 32 jetons d'entrée, **406 445 relus en cache**,
  52 064 écrits en cache, 5 485 en sortie = **0,666 $**, soit 67 crédits. Cause : le relais ne transmet que
  `input_tokens` (somme des trois) et `output_tokens` ; `_shared/assistantHermes.ts` ne peut donc pas distinguer le
  cache. Correctif proposé : le relais lit le détail (cache lu / écrit) de la session dans `state.db` (lecture seule)
  et le rend dans `usage` ; l'edge le passe en `cache_lecture` / `cache_ecriture`. Le plafond à la réserve a masqué
  l'écart : sans lui, 243 crédits. 53 crédits de trop sur le solde de Mayer pour ce test.
  **Corrigé le 2026-11-29** : le relais (`ops/hermes-relais/relais.py`, `usage_detaille` / `lire_usage_session`, 47
  tests verts en local et sur le serveur) lit le détail de la session dans `state.db` et le rend sous les noms de l'API,
  seulement s'il retombe exactement sur les totaux d'Hermes ; installé sur le VPS (ancien fichier gardé en
  `relais.py.bak.20261129`), service actif, `/health` 200 ; lu par le relais pour la recherche du test : 32 / 406 445 /
  52 064 / 5 485. `_shared/assistantHermes.ts` transmet le cache au règlement ; `assistant-pieces` et
  `assistant-pieces-cron` redéployées (avant le relais). Calcul : 0,6659 $ = 67 crédits, comme Hermes. Ligne du test
  corrigée par la migration `20261130_6` (120 → 67 crédits) : solde de Mayer 4 927. À refaire : C307bis.

## Améliorations

- **A301. Plus de bouton « Préparer la notice » : notice préparée dès son arrivée** (Eric 2026-11-29 : « on ne peut
  pas imaginer que les notices soient ingérées dès l'upload plutôt ? »). Préparation en tâche de fond, sur les mêmes
  RPC (`document_texte_prendre` / `_avancer`) : après un dépôt manuel, après un relevé du fabricant, et un passage
  régulier qui rattrape tout document sans texte. Coût du stock à mesurer avant de lancer. Eric confirme : « les
  documents doivent être ingérés dès l'upload » — chantier à faire après la recette.
- **A302. Les documents s'appellent « Document 1 », « Document 7 » dans la réponse** (C303) : numéros internes de la
  consigne repris par le modèle. Il faudrait le titre du document (« Notice Nuova Nola-Lodi, page 52 »), ou retirer ces
  numéros du texte et ne garder que les citations cliquables. Même réponse : deux citations sans rapport avec la vitre
  (« Raccordement thermostat externe N100, page 1 », pages 3 et 7) — à resserrer dans la consigne.

## Retest des corrections

- [x] **C303bis. La nomenclature retrouve une pièce dans une phrase (R302).** 2026-11-29
  Où : BOYER SYLVIE → Équipements → Lodi 10 → « Trouver la pièce ou la panne ».
  Saisir : « La vitre est fêlée, quelle pièce commander ? » (sans demander à la notice).
  Attendu : sous « Dans la nomenclature et les catalogues », la ligne VITRE 1251114300 avec son geste, sans crédit.
  Puis « joint de porte du poêle » : JOINT D11 PORTE ACIER en tête, puis les autres joints.
  Vérification : `ia_usages` inchangé (aucun appel).
  Captures d'Eric : VITRE 1251114300 seule pour la phrase ; pour « joint de porte du poêle », JOINT D11 PORTE ACIER en
  tête, puis les cinq autres joints et « SNAP IN ALIMENTATION PORTE FUSIBLE » (le mot « porte » de « porte-fusible »).
  Limites dites à Eric : pas de synonymes (« verre », « hublot »), pas d'abréviations, pluriel non reconnu (« joints »
  ne trouve pas « JOINT ») — correction du pluriel proposée.

- [x] **C307bis. Recherche web : saisie reprise, débit au coût réel (R303, R304).** 2026-11-29
  Où : même fenêtre, après une question à la notice, « Chercher sur le web ».
  Attendu : la fenêtre de recherche s'ouvre avec la saisie déjà remplie ; une fois la recherche finie, le solde baisse
  du coût réel (≈ 40 à 90 crédits selon la recherche), pas de 120.
  Vérification : `ia_usages` (usage `recherche_web`, `jetons.cache_lecture` renseigné, `credits_reels` < 120 sauf
  recherche réellement plus chère), comparé au coût de la session dans `state.db` d'Hermes.
  Capture d'Eric : « joint de porte du poêle » prérempli. Recherche relancée (22:13 UTC, 1 min 28) : joint D11
  1090001110, trois vendeurs, et une piste utile — la fiche porte P641974 (Lodi 10 Noir non-Wifi) alors que l'appareil
  est saisi « lodi 10 wifi » (P941974). Lu en base : usage rendu par le relais avec le détail (12 en entrée, 71 537
  relus en cache, 29 457 écrits, 3 103 en sortie), 0,2975 $ = **30 crédits** réglés sur 120 réservés, solde 4 896.

- [x] **C302bis. Préparer une notice d'un seul tenant (R301).** 2026-11-29
  Où : BOYER SYLVIE → Équipements → poêle LODI 10 → « Trouver la pièce ou la panne ».
  Saisir : « Continuer » (la notice Lodi 10 a encore une page à lire).
  Attendu : la notice devient prête en une quinzaine de secondes, sans message « prend plus de temps que prévu ».
  Vérification : `document_textes` (statut `pret`, 56 pages), une 3ᵉ ligne `preparation_document` dans `ia_usages`.
  Lu en base : les 7 documents du modèle prêts entre 21:30:16 et 21:30:37 UTC (56, 76, 30, 2, 2, 1 et 1 pages), aucune
  page non transcrite, aucun `code_erreur`. Le document de 76 pages a enchaîné deux lots à 6 s d'écart (21:30:23 et
  21:30:29) : le bail est bien rendu entre deux lots. 6 appels de préparation au total, 0,122 $, payés par la
  plateforme (`credits_reels` = 0), solde de Mayer inchangé.
