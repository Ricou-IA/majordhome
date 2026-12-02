# Recette — Outil Documents (RAG) : préparation automatique des notices (2026-11-30)

- **Adresse testée** : https://majordhome.vercel.app (commit `a6e11663`, déploiement de production prêt, site en 200).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie (`ia`, `ia_service` et `assistant` ouverts).
- **Appareils de test** :
  - **BOYER SYLVIE (CLI-00398)**, poêle **LODI 10 NOIR - P641974** : 7 documents lus par l'assistant, 7 textes prêts.
  - **MURATET JOSE (CLI-03756)**, poêle **INVICTA ALTEA** : 1 notice du fabricant (7 pages, 0,9 Mo), jamais préparée.
    Mesurée le 2026-11-30 sur le fichier du fabricant : 7 pages lisibles, 0 page à lire par l'image, donc aucun appel
    au modèle de lecture ; seuls les vecteurs sont payés (moins d'un centime, par la plateforme).
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- Spec : `docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md` ; mise en service :
  `docs/superpowers/plans/2026-11-29-outil-documents-rag-mise-en-service.md`.

## Déjà fait, vérifié le 2026-11-30

- Migrations `20261201_1` → `_3` appliquées et inscrites au registre ; aucune fonction `rag_*` ouverte à `anon`.
- Edges `ia-notice`, `documents-ingestion`, `documents-rechercher` déployées ; 401 sans jeton.
- Cron `documents-ingestion` actif, chaque minute (il n'appelle l'edge que s'il y a un document en priorité 1 ou plus).
- File avant tout test : 8 documents prêts, 291 en attente en priorité 0 (jamais traités d'office). 26 passages du cron,
  0 erreur. 1,41 $ dépensés par la plateforme, aucun crédit débité à Mayer par l'ingestion.
- Banc de recherche : 18 sur 20 borné à l'appareil.
- Avant tout test : `ia_usages` = 45 lignes, `notice_questions` = 7 lignes.

## Tests

- [x] 2026-11-30 **C401. Un appareil dont les documents sont prêts : la question est ouverte tout de suite.**
  _Retour d'Eric (capture d'écran)_ : champ « Pièce ou panne recherchée », bouton « Demander à la notice » ≈ 3 crédits
  (pâle tant que rien n'est saisi), historique des questions déjà posées, « Chercher sur le web » ≈ 120 crédits. Ni
  « Préparer la notice », ni message de préparation.
  _Vérifié en base_ : file inchangée (8 prêts, 291 en attente en priorité 0), toujours 26 passages du cron, le dernier
  à 13:07 UTC, 0 erreur.
  Où : Clients → BOYER SYLVIE → onglet Équipements → carte du poêle LODI 10 → « Trouver la pièce ou la panne ».
  Saisir : rien.
  Attendu : l'étage « Demander à la notice » montre le champ de question et le bouton « Demander à la notice ».
  Ni bouton « Préparer la notice », ni message « Documents en cours de préparation ».
  Vérification : la file n'a pas bougé (8 prêts, 291 en attente en priorité 0), aucun nouveau passage du cron.

- [x] 2026-11-30 **C402. Une question à la notice du Lodi 10 (edge `ia-notice` redéployée le 2026-11-30). Voir R401, A401.**
  _Retour d'Eric (capture d'écran)_ : réponse affichée, sept étapes, une pièce « Brûleur ».
  _Vérifié en base_ : `notice_questions` 7 → 8 (22:02 UTC, au nom d'Eric Pudebat, appareil Lodi 10 de BOYER SYLVIE),
  citations pages 42, 43 et 44 de la notice « NUOVA NOLA-LODI 7-10 » ; `ia_usages` 45 → 46, usage `question_notice`,
  `claude-haiku-5-5`, 6,4 s, 3 crédits réservés, 1 crédit réglé (0,0097 $), aucun `code_erreur` ; 105 crédits
  consommés par Mayer sur le mois.
  Où : même fenêtre.
  Saisir : « Quel est l'entretien courant à faire toutes les semaines ? », puis « Demander à la notice ».
  Attendu : une réponse en quelques secondes, avec au moins une citation de page de la notice Nuova Nola-Lodi 7-10.
  Coût affiché de l'ordre de 3 crédits.
  Vérification : `notice_questions` (+1 ligne, au nom d'Eric), `ia_usages` (usage `question_notice`, crédits réels,
  aucun `code_erreur`), solde de Mayer diminué d'autant.

- [x] 2026-12-01 **C403. Un appareil jamais préparé : la notice se prépare toute seule.**
  _Retour d'Eric_ : « c'est lancé, je ne comprends pas, tu indexes le document au lancement ? » (A402), puis, pour le
  champ de question : « il est apparu tout seul ».
  _Vérifié en base_ : document `ed2c1143…` passé en priorité 2, traité par le passage du cron de 23:49:01 UTC en 4 s,
  `pret`, 9 passages, 0,0001 $ de vecteurs à 0 crédit (plateforme) ; `document_textes` : `pret`, 7 pages, méthode
  `texte`, 0 page à lire par l'image, 0 page non transcrite ; aucun `preparation_document` ; file : 9 prêts, 290 en
  attente. Durée vue à l'écran non relevée : l'attente est celle du passage suivant du cron (une minute au plus),
  puis 4 s de traitement.
  Où : Clients → MURATET JOSE → onglet Équipements → carte du poêle ALTEA → « Trouver la pièce ou la panne ».
  Saisir : rien. Laisser la fenêtre ouverte, sans recharger la page.
  Attendu : pas de bouton « Préparer la notice ». Le message « Documents en cours de préparation, prêts dans quelques
  minutes. » puis, en 1 à 3 minutes, le champ de question et le bouton « Demander à la notice » à sa place.
  Vérification : `rag_documents` (document `ed2c1143…` : priorité 2, puis statut `pret`, passages et vecteurs écrits),
  `document_textes` (statut `pret`, 7 pages, 0 page non transcrite), `rag_ingestion_runs` (passage sans erreur),
  `ia_usages` (usage `vecteurs_document` à 0 crédit, pas de `preparation_document`), solde de Mayer inchangé.

- [x] 2026-12-01 **C404. Une question à la notice de l'Altea, une fois prête.**
  _Retour d'Eric (capture d'écran)_ : « La dépression dans le conduit de fumées doit être comprise entre 6 et 12
  Pascals, vérifiable en chauffe à l'aide d'un manomètre », page citée « Notice, page 5 », question rangée dans
  l'historique de l'appareil.
  _Vérifié en base_ : `notice_questions` 10 → 11 (23:50 UTC, appareil Altea de MURATET JOSE), citation page 5 du
  document 1, aucune pièce ; `ia_usages` : `question_notice`, 1,9 s, 3 crédits réservés, 1 réglé (0,0010 $), aucun
  `code_erreur`. La question est partie 85 secondes après la fin de la préparation (23:49:05).
  Où : même fenêtre que C403.
  Saisir : « Quelle dépression faut-il dans le conduit de fumées ? », puis « Demander à la notice ».
  Attendu : « entre 6 et 12 pascals », avec une citation de la page 5 de la notice.
  Vérification : `notice_questions` (+1), `ia_usages` (usage `question_notice`, crédits réels), solde.

- [!] 2026-12-01 **C405. Le dépôt d'un document annonce le partage (affichage seul, rien n'est déposé). Voir R403.**
  _Retour d'Eric (capture d'écran)_ : fenêtre « Déposer un document », « Notice technique » choisie, la phrase de
  partage est bien sous les types. « Autre » et « Procédure » non montrés (règle couverte par les tests de
  `mentionPartage`). Mais la même fenêtre écrit en tête « Visible seulement sur cet appareil, chez ce client. » : les
  deux phrases se contredisent (R403).
  _Vérifié en base_ : `equipment_documents` de l'appareil toujours à 0 ligne, aucun dépôt depuis 2 h, 299 documents
  dans la file.
  Où : Clients → MURATET JOSE → onglet Équipements → carte du poêle ALTEA → documents → « Déposer ».
  Saisir : regarder sous « Type de document » avec « Notice technique » choisie ; cliquer « Autre » ; revenir sur
  « Procédure » ; fermer la fenêtre sans déposer.
  Attendu : sous les types, la phrase « Document de produit : son contenu sera consultable par toutes les entreprises.
  Pour un document propre à ce client, choisissez « Autre ». » pour Notice technique, Vue éclatée, Fiche technique et
  Procédure ; rien pour « Autre ».
  Vérification : rien (affichage seul) ; `equipment_documents` de l'appareil toujours à 0 ligne.

- [ ] **C406. Un document de produit déposé à la main est préparé tout seul (facultatif, écrit en production).**
  Où : même fenêtre « Déposer » que C405.
  Saisir : un PDF de notice ou de procédure choisi par Eric (pas la notice Altea du fabricant, elle ferait un doublon),
  type « Procédure » ou « Notice technique », pour « Tous les ALTEA », puis déposer.
  Avant : placer le fichier dans `docs/recette-fichiers/` pour que son coût soit mesuré (0,018 $ par page à lire par
  l'image, rien pour une page lisible). Ce document rejoint la couche commune, visible des autres entreprises.
  Attendu : le document apparaît dans le tiroir « Modèle » ; quelques minutes après, il est prêt sans autre geste.
  Vérification : `rag_documents` (origine dépôt, couche `commune`, priorité 1 puis `pret`), copie dans le compartiment
  `documents-communs`, `rag_ingestion_runs`, coût dans `ia_usages`, et une question posée par
  `node scripts/documents/essai-question.mjs` qui retrouve un passage du document.

- [-] **C407. La recherche dans les documents appelée par un utilisateur connecté (`documents-rechercher`).**
  Non testable dans le navigateur : aucun écran ne l'appelle encore, elle servira à l'assistant. Vérifiée autrement :
  401 sans jeton, et la même fonction `rag_rechercher` appelée au nom d'un administrateur par le banc (18 sur 20).

## Retest des corrections

- [x] 2026-12-01 **C408. La pièce citée par la notice est reconnue dans la nomenclature (R401), après redéploiement d'`ia-notice`.**
  _Retour d'Eric (capture d'écran)_ : « BRULEUR · réf. 1121114601 · repère 11 », pastille « Dans la nomenclature »,
  bouton « Mettre sur la demande SAV ».
  _Vérifié en base_ : `notice_questions` 8 → 9 (23:22 UTC), pièce `statut = trouvee`, `reference = 1121114601`,
  `ligne` = la ligne du modèle (repère 11, prix public seul, aucun prix d'achat) ; `ia_usages` : `question_notice`,
  5,8 s, 1 crédit réglé, aucun `code_erreur`. La réponse dit cette fois « 2 fois par semaine » (« 3 » à C402) : R402.
  Où : Clients → BOYER SYLVIE → onglet Équipements → carte du poêle LODI 10 → « Trouver la pièce ou la panne ».
  Saisir : « Quel est l'entretien courant à faire toutes les semaines ? », puis « Demander à la notice ».
  Attendu : sous « Pièces », le brûleur avec « réf. 1121114601 · repère 11 », sans « À vérifier, absente de la
  nomenclature », et son bouton pour le mettre sur la carte ou la demande SAV.
  Vérification : `notice_questions` (dernière ligne : pièce `statut = trouvee`, `reference = 1121114601`, `ligne`
  renseignée, sans prix d'achat), `ia_usages` (aucun `code_erreur`).

- [x] 2026-12-01 **C409. La notice rend le bon chiffre, sans le deviner (R402), après réparation du texte.**
  _Retour d'Eric (capture d'écran)_ : « à effectuer au moins 2 fois par semaine ou quotidiennement », sans mention
  d'un chiffre illisible ; la réponse cite maintenant un numéro de paragraphe (« 4.1.2 ») ; brûleur « Dans la
  nomenclature » ; pages citées 43, 44 et 42.
  _Vérifié en base_ : `notice_questions` 9 → 10 (23:46 UTC), même texte, pièce `trouvee` 1121114601 ; `ia_usages` :
  `question_notice`, 4,0 s, 3 crédits réservés, 2 réglés (0,01004 $ : juste au-dessus d'un crédit, arrondi au
  supérieur), aucun `code_erreur`. Commit `c47329bc` poussé, déploiement Vercel prêt.
  Où : Clients → BOYER SYLVIE → onglet Équipements → carte du poêle LODI 10 → « Trouver la pièce ou la panne ».
  Saisir : « Quel est l'entretien courant à faire toutes les semaines ? », puis « Demander à la notice ».
  Attendu : « au moins 2 fois par semaine », sans la mention « le chiffre exact est illisible dans le texte extrait ».
  Vérification : `notice_questions` (texte de la réponse), `ia_usages` (aucun `code_erreur`, environ 1 crédit).

- [-] **C410. « Ce client seulement » ne partage plus rien (R403), après migration, edge et mise en ligne.** _Partiel_
  (2026-12-01). Écarté le 2026-12-02 : la fenêtre de dépôt ne propose plus le type, la suite du test n'a plus d'objet ;
  la phrase de partage se vérifie dans C414.
  _Retour d'Eric (capture d'écran)_ : avec « Cet appareil (ce client seulement) » et « Notice technique », plus aucune
  phrase de partage sous les types. Il ajoute : « Le type de document devrait être vu par l'IA » (A404).
  _Manque_ : la phrase avec « Tous les ALTEA », et sa disparition avec « Autre ».
  Où : Clients → MURATET JOSE → onglet Équipements → carte du poêle ALTEA → documents → « Déposer ».
  Saisir : laisser « Cet appareil (ce client seulement) » et « Notice technique » ; puis cliquer « Tous les ALTEA » ;
  puis « Autre » ; fermer sans déposer.
  Attendu : aucune phrase de partage avec « Cet appareil » ; avec « Tous les ALTEA » et « Notice technique », la
  phrase « … consultable par toutes les entreprises. Pour un document propre à ce client, choisissez « Cet
  appareil ». » ; plus rien avec « Autre ».
  Vérification : rien (affichage seul) ; `equipment_documents` de l'appareil toujours à 0 ligne.

## Dépôt selon le profil, type posé par l'IA, bibliothèque (A403, A404, A405)

Codé le 2026-12-01 (commits `cf81f034` à `e83df0dc`), **en production depuis le 2026-12-02** (commit `3f7753cb`).
La pièce 2 retire le choix du type de la fenêtre de dépôt : C410 est sans objet.

**Déjà fait, vérifié le 2026-12-02 (avant tout test)**

- Migrations `20261203_1` → `_3` appliquées et inscrites au registre le 2026-12-01, après un essai annulé réussi.
- Edges déployées le 2026-12-01 : `documents-ingestion` (version 3) et `baikal-admin` (version 24), `verify_jwt` à
  faux pour les deux ; chacune démarre et refuse un appel sans son secret (401).
- Site poussé le 2026-12-02 (`2cef0c9c..3f7753cb`, 17 commits) ; build, lint et audit qualité au vert avant le push.
- Droits : 6 défauts pour `documents`, 0 surcharge chez Mayer.
- File : 299 documents communs (9 prêts, 290 en attente en priorité 0), 28 passages du cron, le dernier le
  2026-11-30 à 23:49 UTC. Aucun document « à classer », aucun dépôt à la main, 0 usage `classement_document`
  (`ia_usages` = 53 lignes), journal de la bibliothèque vide. 25 modèles installés chez Mayer.
- **Jamais exercé** : le classement par le modèle sur un vrai document (C415 est le premier) ; les quatre actions de
  bibliothèque de `baikal-admin` avec la vraie clé.
- **Compte technicien** : C411 et la fin de C418 demandent un compte au rôle technicien ; aucun compte de test n'est créé.

### Pièce 1 — dépôt selon le profil (migration `20261203_1`, mise en ligne)

- [ ] **C411. Un technicien ne dépose que pour l'appareil (A403).**
  Où : avec un compte technicien, Clients → un client → onglet Équipements → carte d'un appareil → documents → « Déposer ».
  Saisir : rien d'autre que regarder la fenêtre ; fermer sans déposer.
  Attendu : pas de bloc « Pour qui ? » ; sous le titre, « Visible seulement sur cet appareil, chez ce client. ».
  Vérification : rien (affichage seul). En base, les défauts : `SELECT role, action, allowed FROM
  majordhome.app_role_permissions WHERE resource = 'documents'` (six lignes).

- [ ] **C412. Un responsable ou un administrateur choisit encore la portée.**
  Où : avec le compte d'Eric, même fenêtre.
  Saisir : cliquer « Tous les … » puis « Toute la marque … » ; fermer sans déposer.
  Attendu : le bloc « Pour qui ? » avec ses trois choix, « Cet appareil » présélectionné.
  Vérification : rien (affichage seul).

- [ ] **C413. Le droit se règle par profil.**
  Où : Paramètres → Droits d'accès.
  Saisir : chercher la ligne « Documents d'appareil ».
  Attendu : deux colonnes cochables, « Voir » et « Déposer pour un modèle ou une marque » ; responsable coché aux
  deux, commercial et technicien cochés à « Voir » seulement. Ne rien changer.
  Vérification : `SELECT count(*) FROM majordhome.role_permissions WHERE resource = 'documents'` (0 : aucune surcharge).

### Pièce 2 — type posé par l'IA (migration `20261203_2`, edge `documents-ingestion`, mise en ligne)

- [ ] **C414. La fenêtre de dépôt ne demande plus le type (A404).**
  Où : Clients → MURATET JOSE → onglet Équipements → carte du poêle ALTEA → documents → « Déposer ».
  Saisir : regarder ; cliquer « Tous les ALTEA » ; fermer sans déposer.
  Attendu : fichier et libellé seulement, plus de « Type de document » ; avec « Tous les ALTEA », la phrase « S'il
  s'agit d'un document de produit, son contenu sera consultable par toutes les entreprises. » ; rien avec « Cet appareil ».
  Vérification : rien (affichage seul).

- [ ] **C415. Un PDF déposé est classé tout seul en moins de deux minutes.**
  Où : même carte, « Déposer ».
  Saisir : choisir la notice PDF d'un appareil (un fichier du fabricant, sans nom de client), laisser « Cet
  appareil », « Déposer ».
  Attendu : la ligne apparaît avec la pastille « Classement en cours » ; sans recharger, la pastille disparaît et le
  titre devient « Notice technique » (ou le type du document) en moins de deux minutes.
  Vérification : `SELECT document_type, classement FROM majordhome.equipment_documents WHERE equipment_id = '<appareil>'
  ORDER BY created_at DESC LIMIT 1` (type posé, `type_lu`, `modele = claude-haiku-5-5`, `classe_le`) ;
  `ia_usages` (`usage = 'classement_document'`, 0 crédit, aucun `code_erreur`) ; `rag_ingestion_runs` (dernier passage,
  `detail -> 'classement'`). Retirer le document ensuite.

- [ ] **C416. Une image déposée est « Autre » d'emblée.**
  Où : même carte, « Déposer ».
  Saisir : une photo (JPEG), « Déposer ».
  Attendu : la ligne apparaît sans pastille « Classement en cours ».
  Vérification : même requête : `document_type = 'autre'`, `classement` nul. Retirer le document ensuite.

- [ ] **C417. Un document qui nomme un client n'est pas partagé.**
  Où : même carte, « Déposer », avec le compte d'Eric.
  Saisir : un PDF de devis ou de courrier portant un nom et une adresse, choisir « Tous les ALTEA », « Déposer ».
  Attendu : après classement, la pastille « Contient des données de client : non partagé ».
  Vérification : `document_type = 'autre'`, `classement ->> 'partage_bloque' = 'true'` ; aucune ligne `rag_documents`
  de couche `commune` pour ce document (`rag_sources` → `rag_documents.couche = 'entreprise'`). Retirer le document ensuite.

- [ ] **C418. L'administrateur corrige le type.**
  Où : sur la ligne d'un document déposé (celui de C415 avant son retrait), menu « … » → « Changer le type ».
  Saisir : choisir un autre type, « Enregistrer ».
  Attendu : message « Type du document changé », le titre de la ligne suit. Sur le document de C417 (portée modèle),
  les quatre types de produit sont grisés avec la phrase « Ce document contient des données de client : il ne peut pas
  être partagé. ». Avec un compte technicien, pas de menu « … » : la corbeille seule sur son document d'appareil.
  Vérification : `document_type` de la ligne.

### Pièce 3 — bibliothèque (migration `20261203_3`, edge `baikal-admin`, mise en ligne)

- [ ] **C419. La page Bibliothèque compte les documents partagés (A405).**
  Où : menu → « Bibliothèque ».
  Saisir : regarder l'en-tête et la ligne « Total » du tableau.
  Attendu : « N documents, dont P partagés » ; le total du tableau égal à N.
  Vérification : P = `SELECT count(*) FROM majordhome.rag_documents WHERE couche = 'commune'` (299 le 2026-12-01) ;
  N = P + les documents de Mayer de portée modèle ou marque qui ne sont la source d'aucun document commun.

- [ ] **C420. Un modèle installé sans notice se voit.**
  Où : Bibliothèque, déplier « INVICTA ».
  Saisir : chercher une ligne portant « Installé » et « — » dans la colonne « Notice ».
  Attendu : les modèles installés chez un client ont la pastille « Installé » ; une ligne peut être à zéro partout.
  Vérification : 25 modèles installés chez Mayer le 2026-12-01 (`SELECT count(DISTINCT equipment_model_id) FROM
  majordhome.equipments WHERE equipment_model_id IS NOT NULL`, à l'entreprise près).

- [ ] **C421. Une case ouvre ses documents, un document prêt s'ouvre.**
  Où : Bibliothèque, filtre « État » → « Prêt », cliquer un nombre.
  Saisir : dans le panneau, « Ouvrir » sur un document.
  Attendu : le panneau liste les documents de la case (état, type, origine, « Partagé ») ; le PDF s'ouvre dans un
  nouvel onglet ; à la fermeture du panneau, le focus revient sur la case ; le filtre est dans l'adresse (`?etat=pret`).
  Vérification : rien (affichage seul).

- [ ] **C422. Les filtres et la recherche d'un modèle.**
  Où : Bibliothèque.
  Saisir : « Rechercher un modèle » : « lodi » ; puis effacer et choisir « De l'entreprise ».
  Attendu : seules les lignes des modèles « Lodi » restent, marques dépliées ; « De l'entreprise » ne montre que les
  documents non partagés (aucun chez Mayer aujourd'hui : « Aucun document ne correspond », bouton « Effacer les filtres »).
  Vérification : rien (affichage seul).

- [-] **C423. Les gestes d'administration (préparer, relancer, retirer du partage).**
  Non testable dans le navigateur de Majord'home : ils ne sont offerts que par l'edge `baikal-admin` (clé de Baikal),
  l'écran de Baikal reste à construire. Vérifiés par la répétition `assert-bibliotheque.sql` et par 4 tests de l'edge.

## Anomalies et remarques

- **R401 (C402, mineure, réponse de la notice et non outil Documents).** La pièce « Brûleur » s'affiche
  « À vérifier, absente de la nomenclature » alors que la nomenclature du modèle la porte : repère 11, référence
  `1121114601`, BRULEUR, 42,24 € HT public (lu dans `equipment_model_parts`). Cause : le modèle a recopié la ligne
  entière de la consigne (« 11 | 1121114601 | BRULEUR ») dans le champ référence ; `verifierReponse` en fait une seule
  clé, qui ne correspond à aucune ligne. Eric (2026-11-30) : « je ne veux pas de correction particulière, c'est une
  correction systémique ». Corrigé à la source, pas pour ce cas : le modèle ne recopie plus de référence, il DÉSIGNE la
  ligne de nomenclature par son numéro (comme une citation désigne un document et une page) et c'est la nomenclature
  qui donne référence, désignation et repère. Ce qu'il écrit en plus ne peut que contredire la ligne (rien n'est alors
  attaché), jamais la remplacer ; une pièce hors nomenclature garde l'ancienne voie (ligne 0, référence lue dans un
  document, « à vérifier »). `src/lib/ia/reponseNotice.js` (consigne numérotée, outil `repondre` avec `ligne`,
  `verifierReponse`), 7 tests ajoutés (20 sur 20). Commit `569e7418`, poussé ; edge `ia-notice` redéployée sur le oui
  d'Eric le 2026-11-30 à 23:12 UTC (version 4, `verify_jwt` vrai, 401 sans jeton, la nouvelle consigne est dans le code
  déployé). Seule cette edge embarque le module. Non vérifié sur le vrai modèle avant le retest : C408.
- **A401 (C402, qualité du texte).** La réponse écrit « au moins 3 fois par semaine ou quotidiennement » et précise
  « le nombre exact est illisible dans le texte extrait ». Instruit le 2026-12-01 : c'est l'anomalie R402.
- **A402 (C403, remarque d'Eric).** « Tu indexes le document au lancement ? » Oui, pour un document du STOCK : les
  291 documents relevés chez le fabricant avant la mise en service sont en file en priorité 0, jamais traités d'office
  (décision : pas de traitement du stock avant mesure du coût et accord). Ouvrir un appareil relève la priorité de ses
  documents, d'où la préparation à ce moment-là. Un document déposé ou relevé APRÈS la mise en service est préparé dès
  son arrivée. L'attente à l'ouverture disparaît le jour où le stock est traité.
- **R403 (C405, importante, à trancher par Eric).** À l'ouverture, la fenêtre de dépôt propose « Cet appareil (ce
  client seulement) » et « Notice technique », et affiche à la fois « Visible seulement sur cet appareil, chez ce
  client. » et « son contenu sera consultable par toutes les entreprises ». Les deux sont vraies : le fichier n'est
  visible que sur cette fiche, mais son CONTENU part en couche commune, parce que la nature décide de la couche quelle
  que soit la portée (`coucheDuDocument`, et le déclencheur `rag_enfiler_equipment_document`). Avec les deux choix par
  défaut, un technicien qui dépose un document propre au client sans changer le type en partage le contenu avec
  toutes les entreprises. Rien n'a été déposé ainsi à ce jour (0 dépôt).
  **Corrigé en local le 2026-12-01 sur le oui d'Eric** : « ce client seulement » l'emporte — un document de portée
  « appareil » va toujours au dossier du client, quel que soit son type ; la nature ne décide que pour « Tous les
  <modèle> » et « Toute la marque ». `coucheDuDocument` et `mentionPartage(type, portée)` (la mention ne s'affiche
  plus que pour ces deux portées et renvoie à « Cet appareil »), edge `ia-notice` (`empreinteCommuneDepot`,
  `modePreparation`), migration `20261202_1` (mise en file, rattrapage, commande du cron ; elle se refuse si un
  document d'appareil est déjà en couche commune). Tests : 190 sur 190 ; migration répétée sur le cluster local
  (`assert-rag-portee-appareil.sql` : les cinq types déposés pour un appareil vont au dossier, marque : la nature
  décide, rattrapage, droits). **Mis en service le 2026-12-01 sur le oui d'Eric**, dans l'ordre : essai annulé en
  production (la vraie fonction range une notice d'appareil au dossier du client, une notice de marque en commune, un
  « autre » de modèle à l'entreprise ; annulation constatée, 299 documents avant et après) ; migration appliquée en
  0,4 s et inscrite au registre (`20261201000429`) ; edge `ia-notice` version 6 (00:04 UTC, 401 sans jeton) ; commit
  `2cef0c9c` poussé, déploiement Vercel prêt. Vérifié en base après coup : règle en place dans la mise en file et le
  rattrapage, une seule tâche de cron `documents-ingestion`, active, chaque minute, deux passages réussis depuis ;
  aucune fonction ouverte à `anon` ni à un utilisateur ; file inchangée (9 prêts, 290 en attente). Conséquence dite à
  Eric : une notice déposée pour « ce client seulement » n'est plus
  cherchable par personne tant que la couche dossier n'est pas traitée. Retest : C410.
- **A405 (Eric, 2026-12-01).** « Concernant la bibliothèque commune, il faudrait aussi un accès ailleurs pour voir les
  documents partagés (comme le ferait un TCD), et ça facilite l'administration aussi. » Aujourd'hui un document
  partagé ne se voit que depuis la carte d'un appareil d'un client. État lu en base : 299 documents communs, tous
  Invicta, tous relevés chez le fabricant (173 notices, 82 procédures, 44 fiches techniques), 9 prêts pour la
  recherche et 290 en attente ; un document sert de 2 à 176 modèles. À cadrer avec A403 et A404.
- **A404 (Eric, 2026-12-01, sur C410).** « Le type de document devrait être vu par l'IA » : le déposant ne devrait
  pas choisir entre Notice, Vue éclatée, Fiche technique, Procédure et Autre. Aujourd'hui le type est choisi à la main
  (présélection « Notice technique », ou par le nom du fichier) et sert à quatre choses : le tiroir et le libellé, la
  couche (partagé ou non), les documents lus par « Demander à la notice », le titre d'un document commun. À cadrer
  avec A403 : c'est la même fenêtre.
- **A403 (Eric, 2026-12-01, pendant R403).** « Attention, le type de dépôt doit dépendre du profil de l'utilisateur
  qui dépose. » Aujourd'hui tout rôle qui peut modifier un client (technicien compris) dépose pour l'appareil, le
  modèle ou la marque ; seul le retrait d'un document de modèle ou de marque est réservé à l'administrateur. À cadrer
  avec Eric : quels profils peuvent déposer pour tout un modèle ou toute une marque (contenu partagé), garde en base
  et pas seulement à l'écran.
- **R402 (C402 et C408, importante, préparation du texte : socle IA et outil Documents).** Sur une page à police
  décalée, **les chiffres et la ponctuation sont perdus**. `decaler` ne corrige que les lettres (points de code 0x21 à
  0x5F) ; or la police décale TOUT de 31, chiffres compris : « 2 » est rangé comme le caractère de contrôle U+0013,
  « . » comme U+000F, « - » comme U+000E, « : » comme U+001B, « / » comme U+0010. Lu en base, page 43 de la notice du
  Lodi : « effectuer au moins [U+0013] fois par semaine », soit « 2 fois » ; le modèle a répondu « 3 » puis « 2 », il
  devine. Preuve de la règle sur la page 12 : « 2011/65/EU », « NUOVA NOLA 7 - NUOVA NOLA 10 - NUOVA LODI 7 - NUOVA
  LODI 10 » se relisent exactement avec ce décalage.
  Deux états en base : texte préparé le 29/11 (notice du Lodi, 47 pages décalées, 2 895 caractères de contrôle à la
  place des chiffres et de la ponctuation) ; textes préparés le 30/11 (deux documents, 18 et 12 pages décalées) où
  `nettoyerTextePdf`, passé AVANT le décalage, a retiré ces caractères : plus aucun chiffre, et les mots sont collés
  (« EntretienscourantsdetypeA », l'espace de ces polices est U+0001), donc introuvables par la recherche par mots.
  **Corrigé le 2026-12-01 sur le oui d'Eric** (commit `c47329bc`) : `decaler` couvre toute la plage (espace, chiffres,
  ponctuation), `lirePdfTexte` rend le texte brut et `choisirMethode` nettoie le texte qu'il retient, après le
  décalage. 5 tests ajoutés (25 sur 25 ; 190 sur 190 sur le socle IA et l'outil Documents). Vérifié sur les vrais PDF
  avec l'extracteur de l'edge : Lodi « 4.1.3 Entretiens courants de type A · À effectuer au moins 2 fois par
  semaine », « 2011/65/EU », 1 496 chiffres retrouvés (exactement le nombre de caractères de contrôle comptés en base).
  Edges `ia-notice` (version 5) et `documents-ingestion` (version 2) redéployées à 23:39 UTC, 401 sans jeton ni secret.
  **Coût caché du défaut** : avec le texte nettoyé trop tôt, les mots collés faisaient rater le seuil de lisibilité et
  les pages partaient à la lecture par l'image. Datura : 38 pages lues par l'image là où 4 suffisent ; Idol : 40 pour
  6. Soit 68 pages payées pour rien le 30/11, environ 1,20 $ sur les 1,41 $ dépensés. La mesure du stock sera donc
  bien plus basse que ce que ces deux notices laissaient craindre.
  **Réparation des trois notices** (écriture en production, sur le même oui) : une page n'a été remplacée que si son
  texte était exactement celui que l'ancien code produisait (47, 18 et 12 pages, soit les nombres de pages décalées
  notés en base) ; les transcriptions par l'image, déjà payées et de meilleure qualité, sont gardées (8, 37 et 39
  pages). Copie d'avant gardée hors dépôt. Puis les trois documents remis en file : ré-indexés en 15 s par le cron
  (génération 2 ; 92, 103 et 94 passages), 0,0022 $ de vecteurs payés par la plateforme, aucun crédit de Mayer.
  Vérifié en base : plus aucune page avec un caractère de contrôle, plus aucun passage à mots collés, 3 passages
  portent « au moins 2 fois par semaine », et la recherche « entretien courant de type A combien de fois par semaine »
  rend en premier la page 43 de la notice du Lodi avec ce texte. File : 8 prêts, 291 en attente, inchangée.
  Limites qui restent : « ( », « ) », « , », « * », « + », « ? » sont rendus en espace par l'extracteur ; les accents
  restent faux (« Ï » pour « é », « h » pour l'apostrophe : 1 941 « é » dans la seule notice du Lodi), donc la
  recherche par mots ne retrouve pas ces mots-là. Retest : C409.

## Résumé

À remplir en fin de recette.
