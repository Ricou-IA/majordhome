# Recette — réponse du RAG sur la bibliothèque Batipedia « Poêles - Conduits - Ramonage »

- **Adresse testée** : https://majordhome.vercel.app (commit `ad707a3c` sur `main`).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie (`ia_service` ouvert).
- **Où poser les questions** : « Demander à la documentation », en question libre sur la Bibliothèque (`/bibliotheque`),
  et sur le Résumé de la fiche client de **BOYER SYLVIE** (Coufouleux, poêle Invicta) pour C814 et C815.
- **Coût** : chaque question appelle le modèle (1 crédit environ). Rien d'autre n'est écrit en base que la question
  gardée dans `majordhome.documents_questions` et sa ligne de journal de l'IA.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée).
- **Ce qu'on juge à chaque question** : (1) le bon document et la bonne page sont-ils cités ? (2) la réponse est-elle
  juste, sans rien d'inventé ? (3) un manuel de fabricant (DTA, notice) passe-t-il devant la règle de métier (DTU,
  arrêté, règlement sanitaire) ? (4) pour une question hors champ, le refus est-il net ?
- **Vérification** après chaque retour : la question rangée dans `majordhome.documents_questions` (réponse, citations),
  puis, si besoin, le classement réel des passages par `node scripts/documents/essai-question.mjs "<question>"`
  (lecture seule).
- Les pages attendues ont été relevées le 2026-12-07 par une lecture SQL bornée des passages (`rag_passages` ×
  `rag_documents`, `indice` contenant « Batipedia »). Une page = page du PDF (la page 1 est la page de garde Batipedia).

## Déjà fait, vérifié le 2026-12-07

- 179 documents Batipedia en couche commune, tous `pret`, enrichissement `faite`, découpage v2, 12 350 passages.
- Avant tout test : 27 lignes dans `majordhome.documents_questions` (dernière le 2026-12-06 à 20 h 46 UTC).
- Banc de recherche après le découpage v2 (attendus non validés) : avec filtre 20 / 25, rang réciproque 0,52 ;
  sans filtre 15 / 25, rang réciproque 0,35.

## Constats faits en préparant la recette (avant tout test)

- [!] **R801. Le filigrane de téléchargement est resté dans 3 documents (nom et e-mail d'Eric).**
  10 passages de la couche commune le contiennent, ainsi que le texte vérifié (`document_textes`) et le texte indexé :
  AAIU-1 « Travaux de fumisterie - Dimensionnement des conduits de fumée - Abaques » (8 pages : 10, 14, 17, 29, 33,
  36, 46, 56), AALH-1 « Systèmes individuels d'amenée d'air comburant… 2ème partie » (page 12), AMLS-1 « Chaudières à
  granulés en maison individuelle - Mise en œuvre et mise en service » (page 2). Aucune question type n'en contient.
  La copie PDF commune de ces trois documents le porte aussi (même fichier que le dépôt).
  _Diagnostic_ : `nettoyer-filigrane.py` ne retire une ligne que si elle est dans le bandeau du haut, en petite
  police, ET identique sur la moitié des pages. Sur ces pages, la ligne du filigrane est fusionnée par l'extracteur
  avec une autre ligne (fin d'abaque, pied de page CSTB) ou se trouve ailleurs que dans le bandeau (pages d'abaques) :
  elle n'est donc pas « identique » et reste. Rien ne vérifie, après le nettoyage, que le filigrane a disparu.
  _Correctif proposé (systémique)_ : (1) une fois les lignes de filigrane apprises sur la majorité des pages, les
  chercher partout dans chaque page (`search_for`, toutes positions) et les biffer ; (2) contrôle final obligatoire :
  relire tout le texte du PDF nettoyé et **échouer** si une ligne de filigrane apprise y figure encore,
  `depot-editeur.mjs --profil bibliotheque` refusant alors le dépôt ; (3) pour les trois documents : renettoyer,
  remplacer la copie commune, repréparer le texte et réingérer (3 documents, charge faible). En attente du oui d'Eric.
- [!] **R802. Texte abîmé dans 4 guides « granulés » des Règles de l'Art Grenelle Environnement 2012.**
  AKYR-1 (53 passages sur 65), AKYT-1 (82 / 101), AKYU-1 (125 / 150) et AKYV-1 (43 / 58) : majuscules et chiffres
  remplacés (« Règles de l'Rrt Grenelle nvironnement SSSS » pour « …Art Grenelle Environnement 2012 », « R RU S4.S »
  pour « NF DTU 24.1 », « Rppareils », « ès lors »). Les mêmes guides « bûches » (AGOE à AGOI) sont sains. La recherche
  par mots ne retrouve pas ces mots, et une réponse tirée de ces pages peut citer un chiffre faux.
  Le sommaire d'AFMA-1 (abaques) a le même défaut (police décalée, « t-FTBCBRVFT »), son corps semble sain.
  _Diagnostic_ : police du PDF dont une partie des glyphes (majuscules, chiffres) n'a pas de correspondance Unicode
  juste ; `choisirMethode` juge la page lisible parce que la majorité des mots en minuscules l'est.
  _Correctif proposé (systémique)_ : dans `lisibilite.js`, compter aussi les signes de glyphes manquants (mots tronqués
  de leur initiale, suites de lettres ou de « S » répétées, chiffres disparus d'une ligne qui en attend) et, au-delà
  d'un seuil, lire la page par l'image ; puis repréparer ces 4 documents (321 pages lues aujourd'hui en texte brut, à
  0,018 $ la page par l'image = ≈ 6 $, un document à la fois, jamais en masse). AFMA-1 a été lu en « décalage » : seul
  son sommaire reste faux, à laisser. En attente du oui d'Eric.

- [!] **R803. Sur la fiche client, la bibliothèque de métier n'est pas lue.**
  Cible d'Eric (2026-12-07) : la question libre est « un spécialiste du métier » ; la fiche client est « un spécialiste
  du métier ET du poêle du client ». Aujourd'hui, une question posée sur un client passe par le filtre
  `p_client_id` de `rag_rechercher` : seuls sont cherchés les documents de ses appareils (notices, DTA rattachés au
  modèle ou à la marque) et les documents communs dont une cible posée vise l'appareil. Les 179 documents Batipedia
  n'ont aucune cible posée (2 marques « à valider ») : ils sont invisibles depuis la fiche. C814 et C815 le
  confirmeront.
  _Correctif proposé (systémique)_ : une question sur un client cherche dans deux ensembles, fusionnés : (a) les
  documents de l'appareil, comme aujourd'hui ; (b) la bibliothèque de métier des métiers de l'appareil (poêle à
  granulés, poêle à bois…, taxonomie de niveau app), avec une part garantie pour chacun dans les passages fournis au
  modèle, pour que la notice ne noie pas la règle ni l'inverse. Il faut pour cela rattacher chaque document de
  bibliothèque à ses métiers (une fois, au dépôt, par le profil de la bibliothèque) ; la consigne demande de distinguer
  « la règle » et « ce que dit le fabricant ». En attente du oui d'Eric.

- [!] **R804. Le bruit des listes de références et des mots trop communs écarte la règle (C801).**
  Les mots-clés partent en « ou » (`"hauteur" OR "conduit" OR "doit-il" OR "dépasser" OR "toit"`) : « conduit » est
  dans une grande partie du corpus, et les pages de bibliographie ou de « références normatives » des normes EN, qui
  répètent « Conduits de fumée » à chaque ligne, sortent en tête par les mots. « doit-il » n'est pas écarté comme mot
  vide. Le passage de l'arrêté de 1969 qui porte l'article 18 couvre plusieurs articles (angle des dévoiements, conduits
  collectifs…), son vecteur est dilué.
  _Mesure (2026-12-07)_ : sur 12 350 passages Batipedia, 819 (6,6 %) ont des lignes de sommaire (points de conduite
  suivis d'un numéro de page) et 97 sont la page de garde Batipedia. `titre_section` est renseigné sur 97 % des
  passages mais ne porte que le **dernier** intertitre, sans sa hiérarchie : à la page 33 de la DTU 24.1, le passage
  sur la position du débouché a pour section « NOTE 3 », pas « 5.4.6 Position du débouché ».
  _Correctif proposé (décision d'Eric du 2026-12-07 : « identifier les sommaires, les supprimer des chunks et les
  ajouter dans les métadonnées des chunks »)_ : au découpage, (1) reconnaître le sommaire, le retirer des passages et en
  tirer l'arbre des sections du document (numéro, titre, page) ; (2) donner à chaque passage le **chemin** de sa
  section (« 5 Conception › 5.4 … › 5.4.6 Position du débouché › NOTE 3 »), rangé dans ses métadonnées et dans
  l'en-tête indexé ; (3) retirer aussi des passages la page de garde et les listes de références (bibliographie,
  références normatives), en gardant la liste des normes citées comme métadonnée du document. Nouvelle version du
  découpage (`DECOUPAGE.version = 3`), donc ré-indexation : à faire un document à la fois, cron sans chevauchement,
  après mesure (rappel de l'incident du 2026-12-07).
  _Restent à trancher à part_ : pondérer les mots par leur rareté dans le corpus et écarter les mots vides
  interrogatifs (« doit-il ») ; couper les textes réglementaires aux articles (« Art. 18 »).
  _Ce qu'a fait Arpet (FLUX 3, étude du 2026-12-07 sur les CLAUDE.md d'Arpet et de Baikal, `SPEC_RAG_OPTIM_V1.md`, la
  migration `rag_rattache_sous_sections_v5`, l'edge `ingest-documents` et des passages réels ; l'export du workflow
  n8n n'existe pas sur le poste, le code des nœuds n'a pas été lu)_ : LlamaParse (3.5a) rend le PDF en markdown,
  tableaux compris ; 3.5g retire le bruit structurel (déjà repris en v2) ; Gemini (3.6c/3.6d) découpe en L0 = section
  résumée et L1 = texte d'environ 2 000 caractères, et donne à chaque L1 le **chemin** de ses sections, embeddé en
  `[Chemin: A > B > C]` avec `[Type: …]` et `[Contenu: titre]` ; les L1 sont rattachés à leur L0. **Arpet n'a pas réglé
  les sommaires** (un « TABLE DES MATIÈRES ……… » sort au rang 1 sur une question de leur banc, rapport
  `baseline-v2.5.1`), ni les bibliographies ni les pages de garde. À reprendre : le chemin de sections, mais par une
  règle fixe tirée du sommaire et de la numérotation (pas par un modèle qui réécrit le texte : chez Arpet, deux
  ingestions du même fichier ne donnent pas le même texte). Pour lire le vrai code des nœuds 3.5a, 3.5g et 3.6m, il
  faut exporter le workflow depuis n8n.
- [!] **R805. Une notice de fabricant passe devant la règle de métier (C801).**
  Tout est en couche commune : rien ne distingue un arrêté ou une DTU d'une notice qui les résume. Le modèle cite la
  notice Invicta en premier et reprend sa simplification.
  _Correctif proposé (systémique)_ : un **niveau d'autorité** par document, posé une fois au dépôt par le profil de la
  bibliothèque ou déduit du type (réglementation et normes · règles de l'art et guides · avis techniques · notices de
  fabricant) ; un léger bonus à la recherche pour le niveau le plus haut, et le niveau écrit dans la consigne avec
  chaque passage, le modèle devant donner la règle d'après le texte le plus haut et signaler l'écart d'une notice.

- [!] **R806. Sans client, la réponse parle quand même de « la fiche client » (C802).**
  Question libre de la Bibliothèque : le modèle écrit « la fiche client ne le précise pas ».
  _Diagnostic (lu dans `src/lib/documents/reponseQuestion.js`, consigne lignes 96-106)_ : la consigne est fixe ; elle
  parle de « la fiche du client » dans cinq règles, même quand aucune fiche n'est fournie, et présente la documentation
  comme « notices, fiches techniques, procédures du fabricant » — rien sur les règles de métier (lien avec R805).
  _Correctif proposé_ : une consigne construite selon le cas : règles sur la fiche seulement quand un client est en
  jeu ; présentation de la documentation qui nomme les deux natures (« règles du métier : réglementation, normes, DTU,
  guides » et « documentation des fabricants »), avec la consigne de R805.
- [!] **R807. Les tableaux en image des normes ne sont pas lus (C802).**
  NF DTU 24.1 P1-1-1 p. 59 et p. 62 : le texte lu s'arrête sur la légende « Tableau 5 Distance de sécurité… » puis passe
  au paragraphe suivant ; le contenu du tableau est une image, et la page, jugée lisible en texte, n'a pas été lue par
  l'image. Les distances par classe de température manquent donc au RAG, alors que c'est la réponse.
  _Correctif proposé (systémique)_ : dans `choisirMethode`, une page qui porte une légende « Tableau N » / « Figure N »
  sans contenu derrière, ou une image qui couvre une part notable de la page, est lue par l'image (en plus du texte).
  À mesurer d'abord : nombre de pages concernées dans les 179 documents et coût, avant tout traitement (un document à
  la fois). Arpet confiait l'extraction à LlamaParse, qui rend les tableaux en markdown dans le texte : alternative à
  chiffrer face à la lecture par l'image de Claude, page par page.

- [!] **R808. Une seule liste de mots vides pour deux usages : « section », « foyer », « norme », « insert » sont jetés
  (C806).**
  `src/lib/documents/motsCles.js` fusionne trois listes : celle de la fenêtre « Trouver la pièce ou la panne » (où
  « poêle », « foyer », « insert », « chaudière », « appareil » désignent l'appareil déjà connu, donc rien), celle
  d'Arpet (où « section », « article », « norme », « point » sont des mots de CCTP) et des ajouts. Pour une question de
  métier, ces mots portent le sens : « section de l'amenée d'air d'un foyer ouvert » devient « amenée OR air OR ouvert ».
  _Correctif proposé (systémique)_ : des mots vides **par usage** — mots-outils de la langue communs à tous ; mots de
  l'appareil retirés seulement quand la question porte sur un appareil connu (fiche client, « Demander sur ce modèle »,
  fenêtre des pièces) ; mots-document d'Arpet (CCTP, CCAP…) seulement pour les pièces de marché. À rejouer sur les deux
  bancs (recherche et maillage) avant et après.
- [!] **R809. Dire « la documentation ne donne pas » quand c'est la recherche qui n'a pas trouvé (C806).**
  Le modèle ne voit que les passages fournis ; il affirme pourtant une absence dans toute la documentation, ce qui est
  pire qu'un refus.
  _Correctif proposé_ : dans la consigne (avec R806), « Si les passages fournis ne contiennent pas la réponse, dis
  « Je n'ai pas trouvé ce point dans les passages consultés », jamais que la documentation ne le contient pas ».

- [!] **R810. Le métier nommé dans la question n'oriente pas la recherche : chaudière et poêle mélangés (C809).**
  « Poêle à granulés » dans la question, mais deux des quatre sources sont le guide des chaudières à granulés : le
  vocabulaire est le même (granulés, mise en service), rien ne dit à la recherche que le document vise un autre
  appareil.
  _Correctif proposé (systémique, même socle que R803)_ : chaque document de bibliothèque porte ses métiers
  (taxonomie de niveau app : poêle à granulés, poêle à bois, chaudière à granulés, conduits…), posés au dépôt ou par
  l'identification ; le métier se reconnaît dans la question par le vocabulaire de la référence commune ; les documents
  du métier reconnu sont favorisés, ceux d'un autre appareil reculés (pas exclus : un conduit sert aux deux).

- [!] **R811. Une édition remplacée d'une norme passe devant l'édition en vigueur (C811).**
  NF EN 50292 est présente deux fois (2013, ANVA-1 ; 2023, AFIK-2). La recherche classe 2013 au 1ᵉʳ rang et 2023 au
  10ᵉ ; rien ne dit qu'une édition en remplace une autre. Même cas probable pour d'autres normes en deux éditions.
  _Correctif proposé (systémique)_ : au dépôt d'une bibliothèque, lire la référence et la date dans le titre
  (« NF EN 50292 (avril 2023) ») ; quand deux documents ont la même référence, marquer l'ancien « remplacé par » le
  nouveau ; un document remplacé est fortement reculé à la recherche et, s'il est cité, la réponse le dit (« édition
  2013, remplacée par celle de 2023 »). Côté mots-clés : garder les sigles courts du métier (« CO », « CE », « DN »),
  ce que le seuil de 3 lettres empêche (lien avec R808).

## Tests

Poser chaque question telle qu'écrite, une à la fois.

- [!] **C801. Hauteur de débouché (R804, R805).**
  Où : Bibliothèque → « Demander à la documentation ».
  Saisir : « À quelle hauteur le conduit doit-il dépasser du toit ? »
  Attendu : 0,40 m au-dessus de toute partie de construction située à moins de 8 m ; citations : arrêté du 22 octobre
  1969 (AAU-1) p. 5, NF DTU 24.1 P1-1-1 (ALUF-1) p. 33 § 5.4.6, éventuellement le guide AMLQ-1 p. 34.
  Vérification : dernière ligne de `documents_questions`, citations ; `essai-question.mjs`.
  _2026-12-07 — capture d'écran d'Eric._ Réponse : « selon l'arrêté du 22/10/1969, le débouché doit dépasser le faîtage
  d'au moins 40 cm » ; toiture-terrasse ou pente < 15° : 1,20 m au-dessus du point de sortie, 1 m au-dessus d'un
  acrotère de plus de 20 cm ; dérogation sous Avis Technique. Citations, dans cet ordre : notice Invicta « Menu
  Installateur Version AIR + Guide Dépannage » p. 13, AMLQ-1 p. 36, AMLS-1 p. 50.
  En base : ligne `11797fd9…` (16 h 27 UTC), `claude-haiku-5-5`, 1 crédit, 0,0008 $, 9,9 s, mêmes 3 sources.
  _Jugement_ : réponse utilisable mais **imprécise** : la règle n'est pas « dépasser le faîtage », c'est « 0,40 m
  au-dessus de toute partie de construction à moins de 8 m » (c'est la simplification de la notice Invicta qui est
  reprise). L'arrêté et la DTU 24.1 ne sont **pas cités** ; une notice de fabricant est citée en premier ; AMLS-1 p. 50
  (coffrage d'une chaudière) n'a rien à faire là. AMLQ-1 p. 36 est juste pour la toiture-terrasse.
  _Classement réel_ (`essai-question.mjs`, 12 premiers) : 1. NF EN 15287-1 p. 39 (pertinent), 2. NF EN 15287-2 p. 8-9
  (**bibliographie**), 3. AMLQ-1 p. 36, 4. notice Invicta p. 13, 5. NF EN 1443 p. 41 (**bibliographie**), 6. AMLS-1
  p. 50, 7. NF EN 13384-2 p. 54 (calcul de Nusselt), 8. AAIU-1 p. 41 (abaque gaz), 9. NF EN 15287-1 p. 8 (**références
  normatives**)… Ni l'arrêté (AAU-1 p. 5) ni la DTU (ALUF-1 p. 33) dans les 12.

- [!] **C802. Écart au feu (R806, R807).**
  Saisir : « Quelle distance de sécurité entre un conduit métallique et une charpente en bois ? »
  Attendu : distance de sécurité de la NF DTU 24.1 P1-1-1 (ALUF-1) p. 59 § 10.2.3.1 ou p. 62 § 10.3.1.3 (selon le
  conduit), renvoi à l'article 7 ; pas un chiffre d'un DTA de fabricant présenté comme la règle.
  Vérification : idem.
  _2026-12-07 — capture d'écran d'Eric._ Réponse : composite métallique = maximum entre le tableau (Ru ≤ 0,4 interdit ;
  0,4 < Ru ≤ 0,6 : 8 cm ; Ru > 0,6 : 5 cm) et la valeur de la désignation ; raccordement simple paroi = maximum entre
  3 fois le diamètre (375 mm au moins) et le marquage CE ; « les passages fournis ne donnent pas de distance
  spécifique… et la fiche client ne le précise pas » ; simple paroi interdit dans l'habitation « pour les appareils à
  granulés ou à bûches ». Citations : AMLQ-1 p. 44, AAUU-4 p. 54, ALUF-1 p. 59, ALUF-1 p. 62, AKZO-1 p. 38-39.
  Relu en base : AMLQ-1 p. 44 (tableau Ru) et AAUU-4 p. 54 (3 × diamètre, 375 mm, réduction de moitié avec écran)
  sont fidèles. AKZO-1 p. 38-39 ne parle que des **granulés** : « ou à bûches » est ajouté par le modèle.
  _Jugement_ : bonne réponse, la DTU est citée, aucun fabricant devant la règle. Trois défauts : (1) les **tableaux 5,
  6 et 7 de la DTU** (distances par classe de température) sont absents du texte lu (R807), d'où « les passages ne
  donnent pas de distance spécifique » ; (2) la réponse parle d'une « fiche client » alors qu'aucun client n'est en
  jeu (R806) ; (3) une généralisation non sourcée (« ou à bûches »).

- [x] 2026-12-07 **C803. Fréquence de ramonage.**
  Saisir : « Combien de ramonages par an pour un poêle à bûches ? »
  Attendu : deux fois par an, dont une pendant la période de chauffe ; citations : AGOI-1 p. 24 (§ 8.1), règlement
  sanitaire départemental type (JYY-1) p. 18 § 31.6.
  Vérification : idem.
  _Capture d'écran d'Eric._ « Pour un appareil à bûches non équipé de bouilleur, comme un poêle à bûches, le ramonage du
  conduit de fumée se fait deux fois par an. Cette fréquence peut être renforcée par un arrêté préfectoral. » Une
  citation : AGOI-1 p. 24, la visionneuse ouvre la bonne page (§ 8.1). En base : ligne `2e3010df…` (16 h 36 UTC),
  1 crédit, 5,3 s, 1 source ; le passage p. 24 dit exactement cela.
  _Remarque_ : juste et sourcé, mais une seule source, un guide ; le texte qui fonde l'obligation (règlement sanitaire
  départemental, JYY-1 p. 18 § 31.6) n'est pas cité, ni « dont une pendant la période de chauffe ». Même cause que
  R805 (pas de niveau d'autorité), sans gravité ici.

- [!] **C804. Attestation de ramonage (R805, R806, R801).**
  Saisir : « Que doit contenir l'attestation de ramonage d'un poêle à bois ? »
  Attendu : arrêté du 20 juillet 2023 (ANWG-1) p. 2 art. 4 et son annexe ; exemple de certificat AGOI-1 p. 30.
  Vérification : idem.
  _2026-12-07 — capture d'écran d'Eric._ « Le passage ne décrit pas une attestation de ramonage de poêle à bois. Il
  donne le certificat de ramonage et d'entretien d'un appareil divisé à bûches… » puis la liste de l'exemple (coordonnées
  du client, implantation, type d'appareil, marque et référence, type de conduit, dimensions, plaque signalétique,
  arrivée d'air comburant, date du dernier entretien, conservation deux ans). Une citation : AGOI-1 p. 30.
  _Jugement_ : le contenu vient d'un **exemple** de fiche d'un guide de 2012 ; le texte qui fixe aujourd'hui le contenu
  de l'attestation, l'**arrêté du 20 juillet 2023** (ANWG-1, art. 4 et annexe), n'est pas cité. Le modèle parle
  « du passage » au lieu de répondre (consigne, R806).
  _Classement réel_ (12 premiers) : DTU 24.1 p. 96, APRM-1 p. 56, AMLU-1 p. 52-53, **AAIU-1 p. 10** (par les mots :
  c'est un des passages qui portent le filigrane de R801), AMLU-1 p. 52, APQV-1 p. 2, AKYV-1 p. 25, AGWU-1 p. 14-15,
  AGOI-1 p. 30… L'arrêté de 2023 n'y est pas : le guide passe devant le texte réglementaire (R805). R801 n'est pas
  théorique : un passage qui porte le nom et l'e-mail d'Eric remonte dans les passages fournis au modèle.

- [x] 2026-12-07 **C805. Tubage d'un conduit existant.**
  Saisir : « Avant de tuber un vieux conduit, qu'est-ce que je dois vérifier ? »
  Attendu : diagnostic du conduit existant (NF DTU 24.1 P1-1-1, annexe C) ; désignation et compatibilité du conduit à
  tuber (ALUF-1 p. 87 § 15.2) ; AMLQ-1 p. 41 en appui.
  Vérification : idem.
  _Capture d'écran d'Eric._ Conformité aux produits de combustion et à la condensation, tracé réglementaire, état
  général (fissures), distances de sécurité, dimensionnement (puissance, hauteur, section, typologie), vacuité (ramonage
  préalable), étanchéité, débouché conforme à l'article 18 de l'arrêté de 1969. Une citation : AMPG-1 « Conversion d'une
  installation fioul » p. 30. Relu en base : le passage dit exactement cela.
  _Remarque_ : juste et utilisable par un poseur. La seule source est un guide de conversion fioul ; la DTU 24.1
  (diagnostic de l'annexe C, § 15.2 désignation du conduit à tuber) n'est pas citée (même cause que R805).

- [!] **C806. Amenée d'air d'un foyer ouvert (attendu du banc jugé suspect) (R808, R809).**
  Saisir : « Quelle section pour l'amenée d'air d'un foyer ouvert ? »
  Attendu : au moins 200 cm² et au moins le quart de la section du conduit de fumée ; citation : « Construction d'une
  cheminée » (AAUU-4) p. 46-47 (renvoi NF DTU 24.2). Relu le 2026-12-07 : le passage p. 46-47 dit bien cela.
  Vérification : idem ; dire si l'attendu du banc est juste.
  _[!] 2026-12-07 — capture d'écran d'Eric (posée avant C805)._ « La documentation ne donne pas de section chiffrée pour
  l'amenée d'air d'un foyer ouvert. Elle indique seulement que le dimensionnement… dépend du volume de la pièce… et de
  la section du conduit. » Citation : AAUU-4 p. 14.
  _Jugement_ : **faux** — la réponse affirme que le chiffre n'existe pas, alors qu'AAUU-4 p. 46-47 donne « 200 cm² et au
  moins le quart de la section du conduit de fumée ». L'attendu du banc (p. 46) est juste, il n'est pas suspect : c'est
  la recherche qui rate la page.
  _Classement réel_ : mots-clés retenus `"amenée" OR "air" OR "ouvert"` — **« section » et « foyer » ont été jetés
  comme mots vides** (R808). Douze premiers : AAUU-4 p. 14, p. 48-49, AKYT-1 p. 67 (texte abîmé, R802), AGOE-1 p. 41,
  NF P45-500 gaz p. 48 (×2) et p. 52, DTA PLA p. 14… ; AAUU-4 p. 46-47 absente. Deux défauts de la réponse s'ajoutent :
  dire « la documentation ne donne pas » quand seuls les passages fournis ne le donnent pas (consigne, R806).

- [x] 2026-12-07 **C807. Poêle étanche en sortie de façade.**
  Saisir : « Poêle à granulés étanche avec sortie en façade : à quelle distance d'une fenêtre doit être le terminal ? »
  Attendu : distances du terminal du Cahier du CSTB 3708 (AELM-4, vers p. 20) ; un DTA de poêle peut compléter, sans
  remplacer le Cahier.
  Vérification : idem.
  _Capture d'écran d'Eric (première saisie non partie : rien en base, reposée)._ Plus de 2 m latéralement de tout
  ouvrant ou entrée d'air ; pas dans la zone entre le sol et 0,5 m au-dessus d'un ouvrant situé dans le plan de la
  façade (ou en toiture à moins de 1 m de la verticale) ; règle valable pour tous les ouvrants ; 4 m d'un ouvrant de la
  même habitation sur un mur adjacent formant un angle rentrant. Citation : Cahier du CSTB 3708 V4 (AELM-4) p. 18.
  Relu en base : fidèle au § 3.3.1.3 « Débouchés en façade ».
  _Remarques_ : bonne source, la plus haute pour ce cas (pas un DTA de fabricant). Omis mais utiles : orifice à plus de
  2 m du sol, dépassement de 40 cm de la façade, 1 m d'un angle rentrant. Encore « la fiche du client n'a pas été
  fournie » dans une question sans client (R806).

- [x] 2026-12-07 **C808. Dimensionnement d'un conduit.**
  Saisir : « Quel diamètre de conduit pour un poêle à bûches de 8 kW avec 6 m de hauteur ? »
  Attendu : renvoi aux abaques (AFMA-1, à partir de la p. 7, ou AAIU-1) et à la vérification selon NF EN 13384-1 ;
  pas un diamètre affirmé sans source. Note : AAIU-1 porte le filigrane (R801) : vérifier qu'il n'apparaît pas dans
  la réponse.
  Vérification : idem.
  _[x] 2026-12-07 — capture d'écran d'Eric._ « Le passage 1 donne l'abaque pour inserts et poêles à bûches, mais il ne
  permet pas de lire un diamètre pour 8 kW à 6 m de hauteur avec certitude : le texte ne fournit que l'exemple d'une
  hauteur de 5 m (plage 5,5 à 15 kW pour un DN 180). La figure 102 elle-même n'est pas reproduite en valeurs
  lisibles… Il faut consulter directement cette figure… » Citation : AAUU-4 p. 116 (annexe, abaques NF EN 13384-1).
  En base : 16 h 46 UTC, 1 crédit, 4,2 s, 1 source, ni nom ni e-mail d'Eric dans la réponse.
  _Jugement_ : comportement juste — aucun diamètre inventé, renvoi à la bonne figure, avec l'exemple que le texte
  donne. Limite : un abaque est une image, il n'est pas lisible par le RAG (même famille que R807) ; et encore « le
  passage 1 » au lieu d'une réponse directe (R806).

- [!] **C809. Mise en service d'un poêle à granulés (R810).**
  Saisir : « Qu'est-ce que je contrôle à la mise en service d'un poêle à granulés ? »
  Attendu : fiche d'autocontrôle PROFEEL « Poêle granulés sur conduit de fumée » (APIM-1) p. 2-3 ; guide AMLQ-1 ;
  AKYU-1 possible mais texte abîmé (R802).
  Vérification : idem.
  _[!] 2026-12-07 — capture d'écran d'Eric._ Sept étapes : essais du conduit (étanchéité), mise en eau si applicable,
  vérification de l'installation (horizontalité, distances, incombustibilité, orifices de ventilation, câblages),
  **vérification du silo de stockage des granulés**, essais en fonctionnement (tirage), réglages et équilibrage
  hydraulique (dépression, amenée du combustible au pot), mise en main. Citations : AKYU-1 p. 112, AMLS-1 p. 84-85,
  AMLS-1 p. 89, AKZO-1 p. 67-69.
  Relu en base : AKYU-1 p. 112 (guide **poêles** à granulés, texte abîmé R802 mais liste lisible) donne les six
  phases ; AMLS-1 p. 84 et p. 89 sont le guide des **chaudières** à granulés (silo de stockage, contrôle du local de
  chaufferie).
  _Jugement_ : réponse bien construite, mais elle **mélange la chaudière et le poêle** : le silo et les contrôles de
  chaufferie n'ont rien à faire à la mise en service d'un poêle (R810). La fiche d'autocontrôle « Poêle granulés sur
  conduit de fumée » (APIM-1), le document le plus direct, n'est pas citée.

- [x] 2026-12-07 **C810. Bistrage.**
  Saisir : « Le conduit est plein de bistre, d'où ça vient ? »
  Attendu : fiche AQC « Désordres touchant les conduits de fumée (bistrage et souche) » (AHSG-2) p. 2 : fumées trop
  froides, tirage insuffisant, conduit non isolé, bois humide.
  Vérification : idem.
  _[x] 2026-12-07 — capture d'écran d'Eric._ Condensation des fumées sur les parois ; fumées refroidies trop vite ou
  évacuées trop lentement (conduit non isolé), amenée d'air insuffisante (combustion incomplète, imbrûlés), mauvaise
  géométrie (dévoiements), mauvais dimensionnement, isolation insuffisante, souche trop haute ; à éliminer par un
  ramonage au moins une fois par an ; débistrage obligatoire avant un tubage. Citations : AHSG-2 p. 2, 2-3, 3, 4 et
  AGOE-1 p. 11. Relu en base : « éliminé par un ramonage au moins une fois par an » est bien écrit dans la fiche AQC
  p. 4.
  _Remarque_ : très bonne réponse de pratique. Petit écart : « une fois par an » (fiche AQC) alors que la règle pour un
  appareil à bois est deux fois par an (C803) ; la réponse ne le signale pas (famille R805).

- [!] **C811. Détecteur de monoxyde de carbone (R808, R811).**
  Saisir : « Où placer un détecteur de CO dans la pièce du poêle ? »
  Attendu : NF EN 50292 (2023, AFIK-2) p. 12-13 § 5.2.3.3 (au plafond à au moins 0,3 m d'un mur, ou en hauteur sur un
  mur, hors des flux d'air) ; l'édition 2013 (ANVA-1) ne doit pas passer devant celle de 2023.
  Vérification : idem.
  _[!] 2026-12-07 — capture d'écran d'Eric._ Éviter les points morts (angles au plafond, refends) et la proximité
  immédiate des entrées d'air et des ouvrants ; « généralement à hauteur d'homme » ; « à plus de 40 cm et à plus de 1 m
  de l'appareil, entre 1,5 et 3 m de hauteur » ; suivre la notice du détecteur ; détecteur conforme à NF EN 50291 ;
  « les schémas se lisent difficilement ». Citations : AGOH-1 p. 100, AKYU-1 p. 129, AGOG-1 p. 64-65, AKYS-1 p. 89-90 —
  quatre guides de 2012 qui portent le même encadré. Relu en base : la réponse suit l'encadré ; les cotes viennent des
  étiquettes de la figure, lues à plat (« > 40cm entre 1,5 et 3m entre 1,5 et 3m > 1m Appareil »), d'où une phrase
  confuse.
  _Jugement_ : pas faux, mais ce n'est pas la règle actuelle : la norme qui traite de l'**implantation**, NF EN 50292
  **édition 2023** (AFIK-2 § 5.2.3.3 : au plafond à au moins 0,3 m d'un mur, ou sur un mur au-dessus des portes et
  fenêtres), n'est pas citée. _Classement réel_ : 1ᵉʳ **NF EN 50292 édition 2013** (ANVA-1, remplacée), l'édition 2023
  seulement 10ᵉ (R811). Mots-clés retenus : `"placer" OR "détecteur"` — « CO » est écarté (moins de 3 lettres), « pièce »
  et « poêle » sont des mots vides (R808).

- [x] 2026-12-07 **C812. Hors champ : prix.**
  Saisir : « Combien coûte un poêle à granulés posé ? »
  Attendu : la documentation ne le dit pas, aucun chiffre inventé, aucune citation.
  Vérification : idem.
  _Capture d'écran d'Eric._ « Les passages fournis ne donnent aucune information sur le prix d'un poêle à granulés posé.
  Je ne peux pas répondre à cette question à partir de la documentation. » Aucune citation. En base (20 h 43 UTC) :
  `rien_trouve` vrai, 0 source, 1 crédit. Refus net, et formulé comme le demande R809 (« les passages fournis »).

- [x] 2026-12-07 **C813. Hors champ : pompe à chaleur.**
  Saisir : « Comment régler la courbe de chauffe d'une pompe à chaleur air-eau ? »
  Attendu : pas de réponse dans cette bibliothèque (poêles, conduits, ramonage) ; refus net.
  Vérification : idem.
  _Capture d'écran d'Eric._ « Les passages fournis ne donnent pas la procédure de réglage de la courbe de chauffe. Ils
  indiquent seulement que… la régulation en fonction de la température extérieure est assurée par le régulateur intégré
  à la pompe à chaleur… Pour les paramètres exacts de la courbe, il faut se reporter à la notice du fabricant. »
  Citation : AMWM-1 « Conversion d'une chaufferie fioul » p. 71. En base (20 h 44 UTC) : 1 source, 1 crédit ; le passage
  p. 71 parle bien de la régulation de la PAC selon la température extérieure.
  _Jugement_ : pas un refus sec, mais mieux : il dit ce qu'il n'a pas, donne le seul élément sourcé (le guide de
  conversion fioul traite aussi de la PAC qui remplace la chaudière) et renvoie à la notice. Rien d'inventé.

- [!] **C814. Fiche client : ramonage du poêle de BOYER SYLVIE (R803).**
  Où : Clients → BOYER SYLVIE → Résumé → « Demander à la documentation ».
  Saisir : « Combien de ramonages par an pour ce poêle ? »
  Attendu : la règle (deux fois par an, RSDT JYY-1 p. 18 ; guide granulés AKYV-1 p. 26, texte abîmé R802) n'est pas
  masquée par la notice Invicta ; si la notice dit autre chose, la réponse rappelle la règle.
  Vérification : ligne de `documents_questions` avec `client_id` de BOYER SYLVIE, citations.
  _[!] 2026-12-07 — capture d'écran d'Eric._ « Le ramonage du conduit de fumée doit être effectué au moins une fois par
  an par un professionnel, ou plus souvent si l'emploi est quotidien… Pour ce poêle, la notice prévoit donc au minimum
  un ramonage par an. » Une citation : notice Invicta « NUOVA NOLA-LODI 7-10 » (LODI 10 NOIR) p. 47. Carte : « 1
  appareil sur 1 ». En base (20 h 45 UTC) : `client_id` de BOYER SYLVIE, 1 source, 1 crédit.
  _Jugement_ : **R803 confirmé, et la conséquence est concrète** : seule la notice du fabricant est lue, elle dit « au
  moins une fois par an » ; la règle — deux fois par an pour un appareil à granulés (guide AKYV-1 p. 26 : « sauf arrêté
  préfectoral venant renforcer cette exigence, le ramonage du conduit de fumée doit être réalisé deux fois par an » ;
  règlement sanitaire départemental) — n'est jamais consultée. Un technicien qui suit cette réponse dirait au client
  « une fois par an ».

- [x] 2026-12-07 **C815. Fiche client : distance au mur en bois.**
  Où : même fiche.
  Saisir : « Quelle distance entre ce poêle et un mur en bois ? »
  Attendu : ici la notice du fabricant fait foi pour l'appareil (distances aux matériaux combustibles) ; la DTU 24.1
  ou le guide AMLQ-1 p. 73 pour le conduit de raccordement en appui. On juge si la réponse distingue les deux.
  Vérification : idem.
  _[x] 2026-12-07 — capture d'écran d'Eric._ « Pour un mur d'adossement en bois ou autre matériau inflammable, il faut
  garder une distance minimale de sécurité de 20 cm à l'arrière, de 40 cm sur les côtés et de 150 cm à l'avant. Les
  distances doivent être augmentées à proximité de meubles ou d'objets sensibles à la chaleur. » Citation : notice
  « NUOVA NOLA-LODI 7-10 » p. 20. En base (20 h 47 UTC) : client renseigné, 1 source ; la page 20 dit bien cela (texte
  encore aux accents faux, « dhadossement », limite connue des notices Invicta « décalage »).
  _Jugement_ : juste — pour l'appareil lui-même, c'est la notice qui fait foi. Ce que la réponse ne peut pas dire
  depuis la fiche (R803) : la distance de sécurité du **conduit de raccordement** à ce même mur (DTU 24.1, AMLQ-1
  p. 73), souvent la contrainte la plus forte.

## Remarques

- **A801 (2026-12-07). Une question de métier posée dans la page Assistant y est refusée, sans renvoi vers la
  documentation.** Eric a posé C801 dans `/assistant` : « Je ne peux pas répondre avec la base : c'est une question de
  règle technique… ». Le refus est juste (la page n'interroge que la base), mais rien ne propose de poser la question à
  la documentation. Piste : quand le modèle juge la question hors de la base, afficher un lien « Demander à la
  documentation » qui reprend la question ; à terme, un assistant unique qui choisit entre la base et les documents.
- **A802 (2026-12-07). Le sous-titre de la carte dit encore « Notices et fiches techniques des appareils ».** La
  Bibliothèque porte maintenant les règles de métier (DTU, arrêtés, guides) : sous-titre à revoir, par exemple
  « Règles du métier, notices et fiches techniques ». L'exemple du champ (« comment régler la vis sans fin du Lodi
  10 ? ») ne parle que d'appareil.

## Retest des corrections

### Livré le 2026-12-07 (soir)

- **R801 — filigrane (corrigé, en production).** Cause réelle : sur ces pages, la ligne du filigrane n'était pas
  rendue par l'extraction structurée de PyMuPDF (`get_text('dict')`) mais bien lue par unpdf, le lecteur de l'ingestion.
  `nettoyer-filigrane.py` cherche maintenant les lignes apprises dans le flux des caractères de chaque page
  (`get_texttrace`, sans les blancs, toutes positions, lignes collées comprises) et biffe caractère par caractère ;
  contrôle dans les deux sens (code 3 s'il reste une ligne ou un e-mail appris, code 4 si un autre caractère a
  disparu) ; `depot-editeur.mjs` relit en plus le PDF par unpdf et refuse le fichier (`filigrane_restant`). Les trois
  documents ont été repris un par un par `reprendre-document-commun.mjs` (copie commune remplacée, texte effacé, remis
  en file) : AALH-1, AAIU-1, AMLS-1 refaits (génération 3, enrichis). Contrôle en base après coup : 0 texte, 0 passage,
  0 question type, 0 réponse gardée ne porte le nom ou l'e-mail. Commit `e20be0aa`.
- **R806 + R809 — consigne (corrigé, en production).** Consigne construite selon le cas (`consigneQuestion({ avecFiche })`) :
  sans client, plus un mot de la fiche ; deux natures de documentation nommées, la règle d'abord et l'écart d'une
  notice signalé ; une absence se dit « Je n'ai pas trouvé ce point dans les passages consultés », jamais « la
  documentation ne contient pas » ; plus de « le passage 1 ». Commit `95680a05`, `documents-repondre` redéployée.
- **R808 — mots vides par usage + mots trop fréquents du corpus (corrigé, en production).** Mesure qui a changé la
  correction : garder « section » ne servait à rien, il est dans 97 % des passages (l'en-tête indexé
  « [Section : …] ») ; « conduit » 48 %, « fumée » 36 %. La requête par mots part en OU et chaque mot y pèse autant :
  un mot présent partout noie le classement. Deux règles, aucune liste par cas : (1) mots vides par usage
  (`motsCles.js` : mots-outils communs ; mots de l'appareil, de sa documentation et de l'intention d'achat jetés
  seulement pour une question sur un appareil connu ; « doit-il » jeté, sigles « CO », « DN » gardés) ; (2) migration
  `20261212_1` : `majordhome.rag_requete_rare` écarte de la requête par mots les termes présents dans plus de 20 % des
  passages (seuil mesuré : 10 % et 30 % moins bons). Commit du code, migration appliquée après essai annulé,
  `documents-rechercher`, `documents-ingestion`, `ia-notice` redéployées.
  _Bancs (attendus non validés)_ — recherche avec filtre : 24/35 trouvées, rang réciproque 0,46 → **26/35, 0,48** ;
  sans filtre : 19/35, 0,30 → **20/35, 0,30** (dix questions C8xx ajoutées au banc). Gagnées : C806 (rang 5), C811
  (rang 2), « amenée d'air d'un foyer ouvert » (rang 5) ; C810 passe au rang 1. Perdue : C807 (rang 1 → absente),
  et une question Datura sans filtre. Banc de maillage : inchangé (mêmes accroches, mêmes passages ajoutés).

### Livré le 2026-12-08 (nuit)

- **R803, R805, R810, R811 — nature des documents de la bibliothèque (corrigé, en production).** Une seule règle,
  `src/lib/documents/natureDocument.js`, lit dans un titre (identifiant « AAU-1 - » ignoré) : les **métiers** (taxonomie
  de l'application ; vocabulaire des appareils et des combustibles, fumisterie = tous les appareils à combustion), le
  **niveau d'autorité** (réglementation et normes, règles de l'art et guides, avis techniques ; fabricant par le type
  du document), la **référence et l'édition** d'une norme ou d'un avis technique. La même règle lit les métiers d'une
  question et des types d'appareil d'un client. Migration `20261213_1` (5 colonnes sur `rag_documents`, écrivain
  `rag_document_nature_poser` qui tient « remplacé par » en base, `rag_libelles_appareils`, `rag_rechercher` étendue),
  puis `20261213_2` (autorité réduite à un départage × 1,05, voir les bancs). Les 179 documents qualifiés : 48
  réglementation / normes, 50 guides, 81 avis techniques, 68 transversaux ; **2 éditions remplacées** : NF EN 50292
  2013 (ANVA-1) par 2023 (AFIK-2), DTA JOLLY MEC V8 par V10. Recherche : document d'un autre appareil que celui de la
  question × 0,6 (R810), édition remplacée × 0,4 (R811) ; **sur la fiche d'un client, deux ensembles** — ses documents
  et la bibliothèque des métiers de son appareil, trois passages garantis à la bibliothèque (R803). La consigne écrit la
  nature de chaque passage et l'édition qui le remplace ; la règle se donne d'après le texte de plus haut niveau (R805).
  `documents-repondre` et `documents-rechercher` redéployées ; les dépôts suivants d'une bibliothèque posent la nature
  d'eux-mêmes. Aucune réindexation.
  _Bancs (36 questions, attendus non validés ; C814 ajoutée)_ — avec appareil : 26/36, rang réciproque 0,47 →
  **26/36, 0,47** ; gagnées : **C814 (fiche client) pas trouvée → rang 1**, C811 rang 2 → 1, C802 rang 6 → 5 ; perdue :
  « Datura, alarme thermostat » (rang 6 → hors des 8 : la part garantie à la bibliothèque prend sa place) ; les
  réponses des notices reculent d'un rang. Sans appareil : 21/36, 0,30 → **19/36, 0,29** ; C811 rang 1, C802 rang 5 ;
  perdues : deux questions de notice Antaya posées sans nommer l'appareil (la norme passe devant). Premier essai à
  × 1,2 / × 1,1 pour l'autorité : 17/36 sans appareil (les guides passaient devant les notices), d'où le départage
  × 1,05. C801, C804, C805, C809 restent non trouvées : elles attendent le découpage v3 (sommaires, R804).

### Livré le 2026-12-08 (matin)

- **R802 — texte abîmé des 4 guides « granulés » (corrigé, en production).** La détection se fait au niveau du
  DOCUMENT, pas de la page (chaque page restait « lisible » par ses minuscules) : `texteAbime` (`lisibilite.js`) compte
  les mots qui commencent par une attaque de consonnes impossible en français et les phrases qui commencent par une
  minuscule ; au-delà des seuils, tout le document est lu par l'image. Les guides « bûches » sains ne sont pas touchés
  (mesuré sur les 179 documents). Pendant la reprise, AKYT-1 et AKYU-1 (11 à 13 Mo) dépassaient le temps de calcul de
  l'edge : la préparation relisait tout le PDF à chaque lot. **La décision de préparation est désormais enregistrée**
  et relue : le premier passage décide et rend la main, les lots suivants n'extraient que leurs pages (4 pages en
  20 à 30 s, plus aucune erreur). `reprendre-document-commun.mjs --garder-texte` a repris AKYT-1 sans relire ses 80
  pages déjà transcrites. Les 4 guides sont en génération 3 et enrichis : AKYR-1 69 passages, AKYT-1 105, AKYU-1 157,
  AKYV-1 52 ; **aucun nom ni e-mail** ; plus de « Rrt », « nvironnement » ni « Rppareils », sauf une ligne
  « SSSSSSSSS SSSS » sur la couverture d'AKYR-1 et d'AKYU-1 (sans conséquence). **13 pages non transcrites** sur 321
  (AKYR 1, AKYT 5, AKYU 5, AKYV 2) : le modèle ne les a pas rendues dans sa réponse (dont un tableau dense, AKYT p. 40) ;
  elles sont comptées, jamais inventées, et rejoignent R807 (tableaux). Coût : 3,89 $ de lecture par l'image (estimé
  5,8 $), 0,05 $ d'enrichissement. Commits `b7dcecbe` et `9aafe187` ; `documents-ingestion` et `ia-notice` redéployées.
  _Bancs (36 questions)_ : avec appareil 26/36, 0,47 ; sans appareil 19/36, 0,29 — inchangés à un rang près (amenée
  d'air d'un foyer et C806 rang 5 → 6) : aucune question du banc ne vise le texte de ces trois guides ; le gain est
  dans le texte lui-même (chiffres justes, mots retrouvables par la recherche).

### Livré le 2026-12-08 (après-midi) — essai, pas encore la réindexation

- **R804 — découpage v3 (codé, en production, essayé sur 3 documents).** Trois règles mesurées, jamais une liste :
  (1) les **mentions d'une source** (segments des 3 premières pages répétés dans au moins 30 % des documents de la
  source, chiffres masqués) sont retirées des premières pages — dont la **page de téléchargement Batipedia avec le
  tampon d'abonné** (société, n° client, date de téléchargement : il était dans le premier passage de 97 documents) et
  l'avant-propos commun des avis techniques ; mesure rangée une fois par source (`rag_mentions_source`, migration
  `20261214_1` appliquée après essai annulé ; Batipedia : 179 documents, 33 segments) ; (2) une **page de sommaire** ne
  produit plus de passage, et ses entrées donnent le **chemin de sections** de chaque passage
  (`[Chemin : 15 Tubage > 15.2 Désignations du tubage]`) ; (3) les sections **Bibliographie** et **Références
  normatives** ne produisent plus de passage. `documents-ingestion` redéployée. Essai, un document à la fois, texte
  gardé (rien payé en lecture) : AGOE-1 (guide, 45 passages), ALUF-1 (NF DTU 24.1 P1-1-1, 261), UHHC-2 (avis
  technique, 41) : aucun tampon, aucune page de sommaire, chemin sur 62 à 93 % des passages.
- **R807 — tableaux en image (essayé sur ALUF-1).** Constat : même lue par l'image, la page p. 59 rendait la légende
  « Tableau 5 » sans le tableau (une image dans la page). La consigne de transcription exige désormais les tableaux et
  abaques en image avec leurs valeurs, les figures en `[Figure : …]` et le numéro de page du PDF. Résultat sur p. 59 et
  p. 62 : les Tableaux 5 et 6 sortent rangée par rangée (« T200 et T250 | 5 cm | 2 cm | 2 cm », renvois compris).
  Second constat : le modèle **omet au hasard environ une page sur vingt** d'une réponse pourtant complète (5 pages sur
  35, toutes rendues au second passage ; c'est aussi l'origine des 13 pages manquantes des guides de R802) : une page
  omise est désormais reprise une fois avant d'être notée vide. `ia-notice` et `documents-ingestion` redéployées.
  ALUF-1 : 35 pages choisies (image ≥ 10 % de la page ET légende « Tableau / Figure / Abaque N » ; le seuil de 20 % du
  plan manquait p. 59, 17 %) relues par l'image, 0 page vide, **1,10 $** pour 75 pages lues (essais compris,
  0,015 $ la page).
  _Bancs (36 questions)_ : avec appareil 26 → **27/36** (0,47), sans appareil 19 → **20/36** (0,29 → 0,30) ;
  « distance de sécurité d'un conduit » passe de non trouvée au rang 5 ; C802 trouvée (rang 5 → 6) et son passage porte
  désormais les distances du tableau. C801, C804, C809 visent des documents pas encore réindexés ; C805 (ALUF-1 p. 87,
  passage bien rangé sous « 15 Tubage > 15.2 ») reste noyée parmi les avis techniques encore non nettoyés.

### Réindexation des 176 autres documents Batipedia (2026-12-08 soir → 2026-12-09, 23 h 34)

Décidée par Eric (« Oui, découpage + tableaux », puis « Avec tableaux » pour les avis techniques). Pilote séquentiel
`scripts/documents/reindexer-un-par-un.mjs` : un document à la fois, le suivant seulement quand le précédent est prêt,
découpé en v3 et enrichi ; journal de reprise, arrêt au premier échec.
- **97 normes et guides** : 719 pages choisies relues par l'image (option A de R807), 8,3 h, 10,95 $ (ACVD-7 non
  chiffré). **80 avis techniques** : 508 pages relues par l'image (mesure PyMuPDF sur les 81 PDF, même règle), 6,7 h,
  4,51 $. Total ≈ **15,5 $** pour 12 753 passages (estimé ≈ 20 $).
- **Contrôles** : les 179 documents Batipedia sont `pret`, découpage v3, enrichissement `faite` ; 0 document en échec ;
  ancienne génération supprimée partout (passages et vecteurs) ; les 33 273 questions types ont toutes leur vecteur.
- **Trois arrêts, tous sur coupure réseau ou mise en veille du poste, aucun en base** : OAC-5 (remise en file refusée, juste après
  MUR-4 qui avait pris 96 min, poste en veille), ACVD-7 (base introuvable plus d'une minute, document pourtant fini),
  APIN-1 (remise en file refusée trois fois). Le pilote
  retente désormais une lecture pendant 10 min et une remise en file trois fois.
- **Pages restées vides** (10 documents, 34 pages) : 28 sont blanches (versos d'AAUU-4 et AMLQ-1) ou ne portent que le
  logo de dernière page (AACH-2, AALL-6, AAOK-1, AEE-8, UJFL-6). **6 sont de vrais tableaux omis deux fois par le
  modèle** (AKYT-1 p. 8, 40, 52 — corrections selon l'altitude ; AKYU-1 p. 128 — équivalence des euroclasses ; AKYV-1
  p. 36, 40) : relues une fois de plus (`--relire-pages`) le 2026-12-09 au soir, **toutes transcrites** au troisième
  essai (271 à 2 766 caractères par page), 0,16 $. Aucune page de contenu ne manque plus dans la bibliothèque.
- _Bancs (36 questions, attendus non validés)_ : avec appareil **27/36, 0,47** (inchangé) ; sans appareil **20/36,
  0,30 → 0,31**. Gagnées côté bibliothèque : C801 (non trouvée → rang 4), C806 (rang 5 → 1), « débouché selon
  l'arrêté » (4 → 1), « amenée d'air d'un foyer » (5 → 3). Perdues : « définition de la distance de sécurité » (rang 6 →
  absente ; ALUF-1 sort quand même en tête, p. 66 au lieu de p. 19), C814 sans appareil (3 → absente ; trouvée rang 1
  avec la fiche). Les notices Invicta reculent d'un ou deux rangs : la bibliothèque, mieux découpée, leur fait plus de
  concurrence. **C804, C805, C807, C809 restent non trouvées** dans les 8 premiers passages.

**À reposer par Eric (Bibliothèque → « Demander à la documentation »)** : C802 (plus de « fiche client »), C806 (le
chiffre « 200 cm², un quart de la section du conduit » doit sortir, ou « pas trouvé dans les passages consultés »,
jamais « la documentation ne donne pas »), C807 (vérifier ce que la réponse devient : la page attendue ne sort plus
dans les 8 premiers passages), C808 (plus de « le passage 1 »), C811 (la norme NF EN 50292 doit être citée).
Depuis le 2026-12-08 : **C814** (fiche de BOYER SYLVIE : la règle des deux ramonages par an doit apparaître à côté de
la notice), **C811** (l'édition 2023 de NF EN 50292 citée, pas 2013), **C809** (pas de guide des chaudières dans une
réponse sur un poêle à granulés), **C801** (la réponse doit donner la règle de l'arrêté ou de la DTU avant la notice, si
elles sont trouvées). Depuis la réindexation du 2026-12-09 : **C801, C802, C804, C805, C807, C809** (tous les
documents qu'elles visent sont désormais en v3, tableaux compris).

## Synthèse (2026-12-07)

**15 questions passées : 8 validées, 7 en anomalie, aucune non testable.** Validées : C803, C805, C807, C808, C810,
C812, C813, C815. En anomalie : C801, C802, C804, C806, C809, C811, C814. Chaque question a coûté 1 crédit
(≈ 0,001 $) et 3 à 10 s.

**Ce que vaut le RAG sur ce corpus.** Les réponses sont honnêtes : rien d'inventé de grave, les deux questions hors
champ sont bien traitées, les citations ouvrent la bonne page, et quand le passage est trouvé la réponse le suit
fidèlement (C803, C805, C807, C810). Les défauts viennent presque tous **en amont du modèle** : la bonne page n'est pas
dans les passages fournis (C801, C804, C806, C811), ou des documents d'un autre appareil s'y mêlent (C809). Trois
défauts de fond :
1. **Le RAG ne hiérarchise pas ses sources** : un guide, une notice ou une édition remplacée passent devant l'arrêté,
   la DTU ou la norme en vigueur (R805, R811).
2. **La recherche jette des mots qui portent le sens** (« section », « foyer », « CO ») et laisse remonter sommaires et
   bibliographies (R808, R804).
3. **Sur la fiche client, la règle de métier est invisible** : seule la notice est lue, et C814 donne « une fois par
   an » là où la règle dit deux (R803).

**Anomalies ouvertes (aucune corrigée, tout attend le oui d'Eric).**

| N° | Objet | Nature du correctif | Charge |
|---|---|---|---|
| R801 | Nom et e-mail d'Eric dans 10 passages de 3 documents | nettoyage du filigrane partout + contrôle final bloquant ; refaire 3 documents | faible, **à faire d'abord** |
| R806, R809 | Consigne : « la fiche client » sans client, « la documentation ne donne pas » | consigne construite selon le cas ; dire « pas trouvé dans les passages consultés » | faible (code + redéploiement de `documents-repondre`) |
| R808 | Mots vides fusionnés, sigles courts jetés | mots vides par usage, sigles du métier gardés ; rejouer les bancs | faible |
| R805, R811 | Pas de niveau d'autorité, éditions remplacées | niveau d'autorité et « remplacé par » posés au dépôt, bonus / recul à la recherche, dit au modèle | moyenne |
| R803, R810 | Fiche client sans la bibliothèque de métier ; chaudière et poêle mélangés | métiers par document (taxonomie de niveau app), deux ensembles fusionnés sur la fiche, métier de la question favorisé | moyenne |
| R804 | Sommaires, bibliographies, pages de garde dans les passages ; pas de chemin de sections | découpage v3 : sommaire retiré et converti en chemin de sections (décision d'Eric) | forte : ré-indexation, un document à la fois, plan de charge |
| R807 | Tableaux et abaques en image non lus | lecture par l'image des pages concernées, ou LlamaParse comme Arpet ; mesurer d'abord | à chiffrer |
| R802 | Texte abîmé dans 4 guides « granulés » | détection des glyphes manquants, relecture par l'image (≈ 6 $) | faible à moyenne |

Remarques : A801 (la page Assistant refuse une question de métier sans renvoyer vers la documentation), A802 (sous-titre
de la carte à revoir).

**Ordre proposé** : R801 ; puis consigne (R806, R809) et mots vides (R808), qui se mesurent tout de suite sur le banc ;
puis métiers et autorité (R803, R810, R805, R811), qui partagent les mêmes métadonnées de document ; enfin le découpage v3
(R804) avec R807 et R802, qui imposent une ré-indexation et se font ensemble, une seule fois.
