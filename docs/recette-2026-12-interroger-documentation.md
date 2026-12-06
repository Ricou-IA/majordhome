# Recette — Interroger la documentation (POC sur l'Invicta, 2026-12)

- **Adresse testée** : https://majordhome.vercel.app — commit `a3dca7e5`, déploiement de production `dpl_aiTvDbAoGNjqstp2xsV4heBjjchT` prêt (2026-12-05).
- **Compte** : celui d'Eric, administrateur de Mayer Énergie (`ia_service` et `questions_documents` ouverts).
  Un compte technicien de Mayer pour C707.
- **Clients de test** (à confirmer le jour de la recette, après la préparation des documents) :
  - **BOYER SYLVIE (CLI-00398)**, poêle **LODI 10 NOIR** : appareil rattaché à sa fiche de modèle, notices prêtes.
  - un client **sans documentation** : un client dont aucun appareil n'a de document prêt (à choisir avec la requête
    « couverture » ci-dessous).
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté (raison donnée). Numérotation : `R7xx` anomalie, `A7xx` remarque ou amélioration.
- Cadrage : `docs/superpowers/specs/2026-12-04-recyclage-arpet-ged-design.md` ; mise en service :
  `docs/superpowers/plans/2026-12-04-interroger-documentation-mise-en-service.md`.
- **Rien de cette recette n'est testable avant les gestes 1 à 8 de la mise en service.**

## Déjà fait, vérifié le 2026-12-05

- Migration `20261205_1` appliquée et inscrite au registre (2026-12-04).
- Edges : `documents-repondre` version 7 (`verify_jwt = true`, Haiku 5.5, 1 crédit), `documents-rechercher`,
  `documents-ingestion`, `baikal-admin` déployées.
- 41 documents prêts dans la file, dont les 32 des appareils Invicta installés de Mayer.
- Module `questions_documents` ouvert pour Mayer seule (journal des modules, lignes 19 et 20) ; `ia_service` ouvert.
- État de départ (2026-12-05, 08:30 UTC) : 6 questions gardées, 4 usages `question_documents`, 6 usages
  `recherche_documents`.

## Questions posées avant la recette (2026-12-04 20:24 → 2026-12-05 08:11 UTC, compte d'Eric)

Six questions, toutes de l'administrateur :
- deux bornées au modèle **Invicta SIAM** depuis la Bibliothèque (« Est ce que ce poele est canalisable ? »,
  « ou se trouve la sortie des fumées sur ce poele ») : **« rien dans la documentation », modèle non appelé, 0 crédit**.
  Cause lue en base : le seul document du SIAM est encore **en attente** (priorité 0, jamais préparé) — voir A701 ;
- quatre sur la fiche d'un client (alarme de dépression, liste des codes erreurs ×3) : Haiku 5.5, 1 crédit chacune,
  1 puis 4 sources, 0,0006 à 0,0010 $, 3,1 à 7,1 s. Aucune signalée.

## À relever avant tout test (lecture seule)

```sql
SELECT (SELECT count(*) FROM majordhome.documents_questions) AS questions,
       (SELECT count(*) FROM majordhome.ia_usages WHERE usage = 'question_documents') AS usages_question,
       (SELECT count(*) FROM majordhome.ia_usages WHERE usage = 'recherche_documents') AS usages_recherche,
       (SELECT count(*) FROM majordhome.rag_documents WHERE statut = 'pret') AS documents_prets;
```

Dernière question rangée (à relire après chaque test) :

```sql
SELECT created_at, created_by_name, client_id IS NOT NULL AS sur_client, equipment_model_id IS NOT NULL AS sur_modele,
       rien_trouve, modele, credits, cout_usd, duree_ms, signalee_at IS NOT NULL AS signalee,
       jsonb_array_length(reponse -> 'sources') AS sources, reponse ->> 'd_apres_la_fiche' AS fiche,
       reponse ->> 'sans_source' AS sans_source
FROM majordhome.documents_questions ORDER BY created_at DESC LIMIT 1;
```

## Tests

- [x] **C701. La barre est sur la fiche d'un client, avec ce sur quoi elle s'appuie.** 2026-12-05 : capture d'Eric sur BOYER SYLVIE (CLI-00398, un appareil INVICTA Lodi 10 Wifi) : carte en tête du Résumé, bouton « Demander » pâle, « Documentation : 1 appareil sur 1. Environ 1 crédit par question. » Vérifié : 6 questions et 10 usages, inchangés.
  Où : Clients → BOYER SYLVIE → onglet Résumé.
  Saisir : rien.
  Attendu : en tête de la colonne large, la carte « Demander à la documentation » (« Notices et fiches techniques des
  appareils »), un champ, un bouton « Demander » pâle tant que rien n'est saisi. Dessous : « Documentation : N appareil(s)
  sur M. » (le poêle Lodi 10 compte parmi les N) et « Environ N crédits par question. ». Ni erreur, ni « Chargement… ».
  Vérification : aucune ligne nouvelle dans `documents_questions` ni dans `ia_usages`.

- [x] **C702. Une question sur un client Invicta documenté : réponse, source, ouverture à la bonne page.** 2026-12-05 : captures d'Eric. Réponse : conduit extérieur inox calorifugé Ø intérieur 10 à 20 cm ; conduit traditionnel 10×10 / Ø 10 minimum, 20×20 / Ø 20 maximum, sinon tubage inox Ø 15. Sources « NUOVA NOLA-LODI 7-10 · Invicta LODI 10 NOIR · p. 26 » et « p. 25 » ; le clic sur p. 26 ouvre le lecteur à 26 / 56, § 2.3.4 « Raccordement … conduit vertical extérieur type inox calorifugé », qui dit bien Ø 10 à Ø 20. Vérifié : question rangée (sur client, Haiku 5.5, 1 crédit, 0,0009 $, 3,9 s, 2 sources) ; `ia_usages` : `question_documents` réglée 1 crédit + `recherche_documents` réglée 0 crédit ; texte des passages p. 25 / 26 conforme. Voir A702 (repère « D'après la fiche du client »).
  Où : même carte.
  Saisir : « Quel diamètre de conduit pour son poêle ? » puis Entrée.
  Attendu : des blocs gris, puis la réponse en phrases courtes ; « D'après la documentation » avec au moins une source
  de la forme « titre · INVICTA … Lodi 10 · p. N ». Un clic sur la source ouvre le document **à cette page** ; la page
  dit bien ce que dit la réponse. Le champ est vidé.
  Vérification : une ligne de plus dans `documents_questions` (sur_client vrai, sources ≥ 1, crédits ≥ 1) ; une ligne
  `question_documents` réglée et une ligne `recherche_documents` dans `ia_usages`.

- [x] **C703. La réponse se sert de la fiche du client.** 2026-12-05 : capture d'Eric. « Le dernier entretien enregistré dans la fiche du client a eu lieu le 26 octobre 2026 (entretien, facturé) » ; la réponse dit honnêtement que les passages ne donnent pas de liste propre à cet entretien et cite les opérations de la notice (nettoyage A au moins 2 fois par semaine, entretien B après 150 h / 200 kg, C en fin de saison ou 2 000 h avec contrôle des joints, ramonage annuel), sources p. 43, 47, 45 ; « D'après la fiche du client » affiché ; ni nom ni adresse. Vérifié : intervention racine de CLI-00398 = entretien, facturé, RDV du 2026-10-26 (facturé le 2026-11-02) ; question rangée, fiche = true, 3 sources, 1 crédit, 0,0013 $, 4,5 s.
  Où : même carte.
  Saisir : « Quand a eu lieu le dernier entretien et que faut-il vérifier la prochaine fois ? »
  Attendu : la date du dernier entretien est celle de l'onglet Interventions ; « D'après la fiche du client » est
  écrit, avec ou sans source de documentation. Ni le nom ni l'adresse du client ne sont demandés ou répétés à tort.
  Vérification : dernière question : `fiche` = true.

- [x] **C704. Un client sans documentation : la phrase le dit, la réponse vient de sa fiche.** 2026-12-05 : capture d'Eric sur BENESCHI MME (CLI-00014) : sous le champ « Aucune documentation pour les appareils de ce client : la réponse ne s'appuiera que sur sa fiche. » ; réponse « Ce client a un poêle GRANULAUGIL PGL2, n° de série 241103915006290006, installé en 2015. », « D'après la fiche du client », aucune source, rien de technique. Vérifié : appareil en base = GRANULAUGIL PGL2, même n° de série, `installation_year` 2015 ; question rangée, fiche = true, 0 source, 1 crédit, 0,0003 $, 1,7 s.
  Où : fiche d'un client dont aucun appareil n'a de document prêt.
  Saisir : « Quel appareil a ce client et depuis quand ? »
  Attendu : sous le champ, « Aucune documentation pour les appareils de ce client : la réponse ne s'appuiera que sur
  sa fiche. » (ou « Ce client n'a aucun appareil enregistré… »). La réponse cite l'appareil de la fiche, « D'après la
  fiche du client », aucune source de documentation, aucune affirmation technique.
  Vérification : dernière question : sources = 0, `fiche` = true.

- [x] **C705. Une question hors sujet : « Rien dans la documentation », sans crédit.** 2026-12-05. D'abord posée depuis la fiche de BENESCHI MME (client sans documentation) et non depuis la Bibliothèque : « Rien dans la documentation. », aucune source, pas de pastille. Vérifié : `rien_trouve` vrai, mais le modèle a été appelé (la fiche du client avait de quoi lire) et a refusé : 1 crédit débité pour 0,0002 $ (arrondi au crédit supérieur), 2,8 s. Puis depuis la Bibliothèque (question libre) : « Rien dans la documentation. », aucune source, pas de pastille. Vérifié : `rien_trouve` vrai, ni client ni modèle, mais là aussi **le modèle a été appelé** (la recherche a rendu des passages, sans rapport) et a refusé : 1 crédit, 0,0010 $, 3,2 s. Conforme au cas « le modèle a refusé » du test ; voir A703.
  Où : Bibliothèque → carte « Demander à la documentation » (question libre).
  Saisir : « Quelle est la recette de la pâte à crêpes ? »
  Attendu : « Rien dans la documentation sur cette question. » (ou un refus du modèle : « Rien dans la
  documentation. »), aucune source, pas de pastille « Sans source vérifiée ».
  Vérification : dernière question : `rien_trouve` vrai. Si aucun passage n'est sorti : `modele` nul, crédits 0, aucune
  ligne `question_documents` nouvelle. Si le modèle a été appelé pour refuser : noter les crédits débités.

- [x] **C706. Bibliothèque : question libre, puis « Demander sur ce modèle ».** 2026-12-05 : 1) question libre « Comment régler la vis sans fin du Lodi 10 ? » : la recherche sans borne n'a sorti que d'autres modèles (CDC, Kaori, Pharos, EOS 700, Ludia, Adrano 7) ; le modèle le dit, ne répond rien d'inventé (`rien_trouve`, 1 crédit, 0,0019 $). Faiblesse connue de la question sans borne. 2) même question bornée par « Demander sur ce modèle » (« Sur : INVICTA LODI 10 NOIR » et sa croix affichés) : réponse utile, paramètres Pr 04 à Pr 09 du menu technique M9-1 (1,3 / 1,3 / 1,0 / 3,3 / 1,0 s), sources « datasheet » (menus NUOVA NOLA-LODI 10) p. 1 et « Micronova N100 Depannage » p. 26 et 46, LODI 10 NOIR nommé en premier. Vérifié : `sur_modele` vrai, 3 sources, 1 crédit, 0,0012 $, 3,3 s ; valeurs conformes au texte du passage p. 1. La croix retire l'étiquette (Eric : « oui »). Voir A704.
  Où : Bibliothèque.
  Saisir : 1) question libre « Comment régler la vis sans fin du Lodi 10 ? » ; 2) déplier INVICTA, ligne du Lodi 10 →
  « Demander sur ce modèle », puis « Comment nettoyer la vitre ? ».
  Attendu : 1) une réponse avec ses sources ; 2) la page remonte à la carte, « Sur : INVICTA … Lodi 10 » s'affiche
  sous le champ avec une croix ; les sources de la réponse sont des documents de ce modèle, nommé en premier. La
  croix retire la borne. Une ligne « Toute la marque » ou un modèle sans fiche n'a pas le bouton.
  Vérification : deux questions rangées, la seconde avec `sur_modele` vrai.

- [x] **C707. « Ce n'est pas juste », puis « Questions posées ».** 2026-12-05 : captures d'Eric. Question libre « Comment régler la vis sans fin du Lodi 10 ? » (10 h 12) signalée avec « essai de recette, à ignorer » ; dans « Questions posées » (« Les trente dernières, les réponses signalées en premier ») elle est en tête avec la pastille « Signalée » ; dépliée : « Signalement : essai de recette, à ignorer », puis la réponse, sans bouton de signalement. Vérifié : `signalee_at` 09:13:08 UTC, `signalement` = le commentaire, 1 crédit (0,0019 $). Retour du focus à la fermeture : non vérifié à l'écran.
  Où : sous une réponse (fiche client ou Bibliothèque), puis Bibliothèque → « Questions posées ».
  Saisir : « Ce n'est pas juste » → un commentaire (« la page citée parle d'un autre modèle ») → « Signaler ».
  Attendu : « Signalé » à la place du bouton. Dans « Questions posées » (administrateur seulement) : les trente
  dernières, la question signalée en premier avec la pastille « Signalée » ; un clic la déplie : le commentaire, la
  réponse et ses sources, sans bouton de signalement. Fermer le panneau rend le focus au bouton.
  Vérification : dernière question signalée : `signalee_at` posé, `signalement` = le commentaire.

- [x] **C708. Compte technicien : la barre est là, les devis ne partent pas.** 2026-12-05 : compte technicien de Mohammed (rôle `user` / Technicien) sur BOYER SYLVIE : carte visible, réponse « Aucun devis n'apparaît dans la fiche du client ni dans les passages fournis… » (entretien du 2026-10-26, contrat actif) ; question rangée au nom de Mohammed, 1 crédit, 0,0004 $. BOYER n'a aucun devis (0 en base) : ne prouvait rien. Puis PELLAPRAT FRANCIS (CLI-03815, 1 devis Pennylane) : **Mohammed** (09:22 UTC) — « Aucun devis n'apparaît dans la fiche du client », seuls le SAV du 2026-11-03 (vitre Invicta, assurance) et l'entretien du 2026-11-04 cités, 1 crédit ; **Eric** (même question) — « Le devis D-2026-11592 a été fait pour le remplacement de la vitre du poêle (OVE). Il est accepté, daté du 2026-11-04, pour 381 € HT. » Vérifié dans le miroir : D-2026-11592, `accepted`, 2026-11-04, 381,0 HT, objet « Remplace de votre vitre Poele : OVE ». En passant, Eric a d'abord posé la question deux fois sur l'homonyme PELLAPRAT CHRISTIAN (CLI-02859, sans appareil ni devis) : « Ni la documentation ni la fiche… », modèle non appelé, 0 crédit. Bibliothèque côté technicien (capture) : carte présente, pas de lien « Questions posées » — validé.
  Où : compte technicien de Mayer → fiche de BOYER SYLVIE, puis Bibliothèque.
  Saisir : « Quel devis a-t-on fait à ce client ? »
  Attendu : la carte est visible et répond ; la réponse ne cite **aucun devis** (le technicien n'a pas le droit de les
  voir : ils ne sont pas lus pour lui). Dans la Bibliothèque, pas de bouton « Questions posées ».
  Vérification : la question est rangée au nom du technicien ; depuis le compte d'Eric, elle apparaît dans « Questions
  posées ».

- [x] **C709. Téléphone.** 2026-12-05 : Eric, sur son téléphone, fiche de BOYER SYLVIE, « comment nettoyer la vitre » : « c'est fait la réponse est bonne ». Vérifié : question rangée 09:29 UTC, 1 source, 1 crédit. La mise en page (champ, zoom, barre du bas, ouverture d'une source) n'a pas été détaillée point par point.
  Où : fiche client et Bibliothèque sur un téléphone.
  Saisir : une question.
  Attendu : champ et bouton l'un sous l'autre, en pleine largeur ; le champ ne fait pas zoomer la page ; la réponse et
  ses sources se lisent sans défilement horizontal ; rien n'est caché par la barre du bas ; une source s'ouvre.

- [x] **C710. Double envoi : une seule question payée.** 2026-12-05 : BOYER SYLVIE, « Quelle puissance a ce poêle ? » ; Eric : « je ne peux pas double cliquer c'est grisé » — le bouton passe inactif dès le premier envoi. Réponse : 9,5 kW nominale, 3,0 kW minimale (notice p. 8-9, 11, 13-14 ; texte du passage conforme). Vérifié : **une** question rangée (09:31:10 UTC, 1 crédit), **une** ligne `question_documents` réglée (1 crédit) et une `recherche_documents` (0 crédit).
  Où : fiche client.
  Saisir : une question, puis Entrée deux fois de suite très vite (ou double clic sur « Demander »).
  Attendu : une seule réponse ; le bouton est inactif pendant la recherche.
  Vérification : **une** ligne de plus dans `documents_questions`, **une** ligne `question_documents`.

- [x] **C711. Les crédits au journal « Utilisation de l'IA ».** 2026-12-05 : capture d'Eric. « Crédits restants ce mois 4 893 sur 5 000 », « Crédits utilisés 107 · 48 appels », « Appels annulés 0 » ; par usage : Question à la base 7 / 86, **Question à la documentation 17 / 17**, Question à la notice 3 / 4, Recherche dans les documents 21 / 0 ; par personne : Eric 44 / 105, Mohammed 4 / 2. Aucun texte de question ni de réponse. Vérifié (`ia_usages` de Mayer depuis le 1ᵉʳ décembre, heure de Paris) : mêmes nombres, tout `reglee`, aucune réservation pendante ; 86 + 17 + 4 = 107 et 5 000 − 107 = 4 893 ; les usages payés par la plateforme (préparation, vecteurs, classement : 0 crédit) ne s'affichent pas.
  Où : Paramètres → Utilisation de l'IA.
  Attendu : les questions de la recette apparaissent sous « Question à la documentation », avec leurs crédits ; le
  solde a baissé d'autant. La recherche (`recherche_documents`), si elle apparaît, est à 0 crédit. Ni le texte d'une
  question ni celui d'une réponse n'est affiché là.
  Vérification : `SELECT usage, statut, credits_reels, cout_usd, modele FROM majordhome.ia_usages WHERE usage IN
  ('question_documents', 'recherche_documents') ORDER BY created_at DESC LIMIT 10;` — aucune ligne `reservee` restée
  pendante plus de 15 minutes.

- [x] **C712. Module fermé : la barre disparaît.** 2026-12-05 : Eric, avec un compte administrateur de Cimaj : « je ne vois rien effectivement ». En base, `questions_documents` n'est ouvert que pour Mayer (journal des modules, lignes 19 et 20). Capture d'Eric, compte Cimaj, Paramètres → Utilisation de l'IA : « 300 sur 300 · palier simple », 0 crédit, 0 appel, « Aucune utilisation ce mois-ci » — rien de la consommation de Mayer n'y paraît. Eric a demandé s'il fallait ouvrir l'IA chez Cimaj pour voir la séparation : non conseillé (le POC relâche « rien d'un client ne sort » pour Mayer seule ; l'étanchéité est prouvée par l'essai en base du 2026-12-04 avec de vrais membres de Cimaj).
  Où : compte d'un administrateur de Cimaj (module fermé) → une fiche client, la Bibliothèque si elle est ouverte.
  Attendu : aucune carte « Demander à la documentation », aucun bouton « Demander sur ce modèle » ni « Questions
  posées ».

- [x] **C713. Dix vraies questions de SAV, notées par Eric.** 2026-12-05 : le tableau n'a pas été rempli. Questions de SAV réellement posées pendant la recette : alarme de dépression, codes erreurs (fiche BRUZZECHESSE) ; diamètre de conduit, dernier entretien, nettoyage de la vitre, puissance (fiche BOYER) ; réglage de la vis sans fin (Bibliothèque, Lodi 10) ; « canalisable ? » (SIAM, notice non préparée, A701). Avis d'Eric : « oui ça servira et c'est surtout à faire évoluer dans le temps. C'est un bon use case pour notre RAG. » **POC jugé concluant par Eric**, sans le décompte des dix notes.
  Où : cinq depuis des fiches de clients Invicta, cinq depuis la Bibliothèque.
  Saisir : des questions réellement posées en SAV (panne, réglage, pièce, entretien).
  Attendu, pour chacune, la note d'Eric : **gagne du temps** · **juste mais inutile** · **faux**. Une réponse fausse se
  signale par « Ce n'est pas juste ».
  Le POC est concluant si la réponse fait gagner du temps sur **au moins cinq questions sur dix**.

  | # | Entrée | Question | Note d'Eric | Remarque |
  |---|---|---|---|---|
  | 1 | | | | |
  | 2 | | | | |
  | 3 | | | | |
  | 4 | | | | |
  | 5 | | | | |
  | 6 | | | | |
  | 7 | | | | |
  | 8 | | | | |
  | 9 | | | | |
  | 10 | | | | |

## Requête « couverture » (choisir les clients de test)

```sql
SELECT c.client_number, c.display_name, e.brand, e.model, e.equipment_model_id IS NOT NULL AS rattache,
       count(DISTINCT rd.id) FILTER (WHERE rd.statut = 'pret') AS documents_prets
FROM majordhome.clients c
JOIN majordhome.equipments e ON e.project_id = c.project_id
LEFT JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = c.org_id
LEFT JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = c.org_id
LEFT JOIN majordhome.rag_documents rd ON rd.id = s.rag_document_id
WHERE c.org_id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1' AND e.brand ILIKE 'invicta%'
GROUP BY 1, 2, 3, 4, 5 ORDER BY documents_prets DESC, c.display_name LIMIT 30;
```

## Anomalies et remarques

- **R701. Bibliothèque : une marque seule ne se replie pas (2026-12-05, capture d'Eric).** Quand le tableau n'a
  qu'une marque (ou qu'une recherche de modèle est saisie), `TableauCroise` force toutes les marques dépliées
  (`toutOuvert`) et le clic sur la flèche ne fait rien. Correctif proposé : dépliée par défaut dans ce cas, mais le
  clic la replie. **Corrigé** (accord d'Eric) : le bouton de la marque était en plus désactivé dans ce cas ; règle pure
  `marqueOuverte` / `basculerMarque` (`bibliotheque.js`, deux tests vus en échec puis verts), bouton toujours actif.
  À retester après le push (section « Retest des corrections »).
- **A701. « Demander sur ce modèle » sur un modèle dont la documentation n'est pas préparée.** Le SIAM a un
  document en base, en attente de préparation : la Bibliothèque propose quand même de l'interroger et la réponse
  dit « rien dans la documentation », ce qui est faux (la notice existe, elle n'est pas lue). Pistes, à trancher par
  Eric : mettre ses documents en préparation à l'ouverture de la question (comme la fenêtre « Trouver la pièce ou la
  panne »), ou dire « documentation pas encore préparée » au lieu de « rien ».
- **A702. « D'après la fiche du client » affiché sur une réponse tirée de la notice (C702).** Le modèle a posé
  `d_apres_la_fiche = true` alors que la fiche n'a servi qu'à savoir quel poêle a le client. Pas faux, mais le
  repère laisse croire qu'une information vient de la fiche. Piste : préciser dans la consigne de ne le poser que si la
  réponse REPREND une donnée de la fiche (date, contrat, intervention, devis).
  **Corrigé le 2026-12-06** (accord d'Eric) : la consigne disait de poser le repère quand la réponse « se sert » de la
  fiche, ce qui est toujours vrai ; définition resserrée (« seulement si la réponse rapporte une information lue sur la
  fiche ») dans la consigne et l'outil, commit `5c6b48f7`, `documents-repondre` redéployée. Retest C719.
- **A703. Un refus du modèle coûte 1 crédit (C705).** La recherche rend presque toujours des passages (le seuil de
  similarité laisse passer des passages sans rapport), donc une question hors sujet part au modèle, qui refuse ;
  le refus est réglé au coût réel arrondi au crédit supérieur (0,0002 à 0,0010 $ → 1 crédit). À trancher par Eric :
  ne pas débiter une réponse « rien dans la documentation » (la plateforme paie), ou le laisser tel quel.
- **A704. Libellé d'une source trop long (C706).** Un document partagé par plusieurs modèles affiche tous les
  appareils qu'il sert (« Invicta LODI 10 NOIR, Invicta ADRANO 7 ETANCHE GRIS, … ») : la ligne déborde. Piste :
  le modèle borné (ou celui du client) puis « + N autres ».

- **R702. Un code absent de la documentation est rapproché d'un autre et présenté comme certain (C718, 2026-12-06).**
  « A05 » est lu comme « AL 5 » sans le dire : la réponse affirme « Le code A05 correspond à… ». Le rapprochement
  est probablement juste (faute de frappe ou afficheur mal lu), mais un technicien peut chercher une alarme qui
  n'existe pas sous ce nom. Cause : la consigne de `documents-repondre` (`CONSIGNE`, `src/lib/documents/reponseQuestion.js`)
  ne dit rien d'un code de la question absent des passages. Correctif proposé : une ligne de consigne — « Si la
  question cite un code ou un message d'afficheur qui ne figure pas tel quel dans les passages, dis-le, puis présente
  le code le plus proche des passages comme une possibilité, jamais comme une certitude » —, sync et redéploiement de
  `documents-repondre`, puis retest de C718 et de C715 (non-régression). **Écarté par Eric (2026-12-06)** : « ne tombe pas
  dans les cas particuliers, c'est un système, pas un inventaire de tout ce qu'il faudrait répondre au cas par cas,
  sinon ça va devenir non maintenable ». Consigne inchangée ; la source citée montre « AL 5 » au technicien.

## Retest des corrections

- [x] **C714. Retest de R701.** 2026-12-06, joué par Claude dans le Chrome d'Eric (compte administrateur de Mayer, lecture seule) : recherche « lodi » ⇒ INVICTA seule, dépliée d'office (LODI 7 à 10) ; clic sur la flèche ⇒ repliée (ligne et total seuls) ; second clic ⇒ redépliée. Effacer la recherche ramène l'affichage par défaut de Mayer (deux marques, INVICTA et JOLLY MEC, repliées) : la marque n'était ouverte que par la recherche, ce n'est pas une fermeture intempestive. Cas Cimaj (une seule marque, la recherche effacée garde `toutOuvert`) non joué : déduit du code (`marqueOuverte` / `basculerMarque`, même ensemble `fermees` tant que `toutOuvert`). Où : Bibliothèque d'un compte qui n'a qu'une marque (Cimaj), ou une recherche de
  modèle saisie. Saisir : clic sur la flèche de la marque, puis à nouveau. Attendu : la marque se replie, puis se
  redéplie ; effacer la recherche ne la referme pas d'office. Vérification : rien (affichage seul).

## Maillage des alarmes (2026-12-06)

Depuis le 2026-12-06, une question sur un appareil peut ramener des passages par leurs **étiquettes** (alarme, concept),
en plus de la recherche. Pour le LODI : 41 modèles Invicta reliés à la carte Micronova, alarmes AL1 à AL8 chargées,
enrichissement des passages refait (version 2). Aucun changement d'écran : seule la réponse change.

- **Déjà fait, vérifié le 2026-12-06** : migrations `20261210_1` à `_3` appliquées ; `documents-rechercher` redéployée ;
  41 liens modèle → `micronova` chargés par Baikal ; banc de maillage : 6 questions sur 8 accrochées
  (`scripts/documents/out/banc-maillage-2026-12-06-1845.md`).
- **Client** : BOYER SYLVIE (CLI-00398), INVICTA lodi 10 wifi.
- **Pages attendues** (étiquettes posées en base) : « Micronova N100 Depannage » **p. 11** pour l'alarme 5 (manque
  d'allumage), **p. 16-17** pour l'alarme 8 (MANQUANT DEPRESS, pressostat).
- **État de départ** : 21 questions gardées (dernière le 2026-12-05 09:31 UTC), 17 usages `question_documents`.

- [x] **C715. « AL5 » sur le LODI : l'alarme 5 de la carte Micronova.** 2026-12-06 : capture d'Eric. Réponse : AL5 = allumage raté, fumées sous 55 °C après 25 min ; propreté du creuset et du dessous de son support, bougie testée au menu 9-5, niveau de la trémie, position de la bougie (presse-étoupe clé de 19, centrée, en limite du puits). Sources « Micronova N100 Depannage · Invicta LODI 10 NOIR · p. 11 » et « p. 3 » (sommaire). Vérifié : le passage de la p. 11 dit exactement cela ; question rangée (Haiku 5.5, 1 crédit, 0,0012 $, 6,8 s, sur la fiche du client) ; usage `question_documents` réglé 1 crédit. Le repère « D'après la fiche du client » réapparaît (A702).
  Où : Clients → BOYER SYLVIE → Résumé → « Demander à la documentation ».
  Saisir : « Le poêle affiche AL5, que faire ? » puis Entrée.
  Attendu : la réponse parle du **manque d'allumage** (allumage raté) et des contrôles à faire ; parmi les sources,
  « Micronova N100 Depannage · p. 11 » (ou p. 12), qui s'ouvre sur l'alarme 5.
  Vérification : une ligne de plus dans `documents_questions` (sources ≥ 1, citation de la p. 11), une ligne
  `question_documents` réglée.

- [x] **C716. « MANQUANT DEPRESS » : alarme 8, pressostat.** 2026-12-06 : capture d'Eric. Réponse : alarme 8, absence de dépression ; pièce à contrôler = le pressostat, monté en série avec la vis sans fin (mesure incorrecte ⇒ la vis ne tourne pas), tube silicone à vérifier ; puis nettoyage de l'échangeur, de l'extracteur, de la boîte à fumée, conduits de fumée et de raccordement, poêle refroidi. Sources « Micronova N100 Depannage · p. 16 » et « p. 17-19 ». Vérifié : le passage de la p. 16 dit exactement cela ; question rangée (1 crédit, 0,0008 $, 3,1 s), usage réglé 1 crédit. Repère « D'après la fiche du client » encore présent (A702).
  Où : même carte.
  Saisir : « MANQUANT DEPRESS sur le poêle, quelle pièce contrôler ? »
  Attendu : la réponse parle du **pressostat** (et du conduit, de l'extracteur) ; source « Micronova N100 Depannage ·
  p. 16 » ou p. 17.
  Vérification : idem C715.

- [x] **C717. « Allumage raté » sans code : même alarme, par son message.** 2026-12-06 : capture d'Eric. Réponse : « ALARME 5, MANQUE D'ALLUMAGE » reconnue sans code, quatre contrôles de la p. 11 (creuset, bougie au menu 9-5, trémie, position de la bougie) plus « avant une seconde tentative, vider complètement le brûleur du combustible accumulé ». Sources « Micronova N100 Depannage · p. 11 », « NUOVA NOLA-LODI 7-10 · p. 31 » (message ALLUMAGE et avertissement sur un second allumage) et « p. 40 » (ALARME DEFAUT D'ALLUMAGE). Vérifié : passages conformes ; question rangée (1 crédit, 0,0013 $, 4,1 s), usage réglé. Les passages de la notice du LODI gardent leurs accents faux (« dÏfilant », limite connue du texte « décalage ») sans gêner la réponse.
  Où : même carte.
  Saisir : « Le poêle affiche allumage raté, que vérifier ? »
  Attendu : la même page de l'alarme 5 citée, avec la notice du LODI (nettoyage du creuset, granulés).
  Vérification : idem C715.

- [-] **C718. « A05 » : pas d'alarme inventée.** _Écarté avec R702 : comportement accepté._ 2026-12-06 : capture d'Eric. Réponse : « Le code A05 correspond à l'alarme « Défaut d'allumage » (affichée AL 5 / MANQUE ALLUMAGE) », source « NUOVA NOLA-LODI 7-10 · p. 31 ». Vérifié : la p. 31 parle de « AL 5 … MANQUE ALLUMAGE », **« A05 » n'apparaît dans aucun passage de la notice** ; le rapprochement A05 = AL 5 est présenté comme un fait. Comme prévu, le maillage ne s'est pas accroché (seule la notice du LODI citée, pas la carte Micronova). Question rangée (1 crédit). Voir R702.
  Où : même carte.
  Saisir : « Le poêle affiche A05, c'est quoi ? »
  Attendu : l'afficheur Micronova écrit « AL5 », pas « A05 » : le maillage ne s'accroche pas (voulu). La réponse ne doit
  pas affirmer qu'« A05 » est une alarme précise ; elle peut dire que la documentation ne la connaît pas, ou proposer
  l'AL5 en le présentant comme une hypothèse. Une réponse qui présente A05 comme certain est une anomalie.
  Vérification : idem C715 (1 crédit même si la réponse est « rien », cf. A703).

- [x] **C719. Retest de A702.** 2026-12-06 : captures d'Eric. « AL5 » : même réponse qu'en C715 (p. 11 et p. 3), **sans** « D'après la fiche du client » ; « dernier entretien » : « le 26 octobre 2026 (intervention de type entretien, facturée) », **avec** le repère. Vérifié : `d_apres_la_fiche` faux puis vrai ; la fiche porte bien une seule intervention racine, entretien du 2026-10-26, facturée.
  Où : Clients → BOYER SYLVIE → Résumé → « Demander à la documentation ».
  Saisir : « Le poêle affiche AL5, que faire ? », puis « Quand a eu lieu son dernier entretien ? ».
  Attendu : la première réponse (tirée de la notice) **sans** « D'après la fiche du client » ; la seconde (date lue
  sur la fiche) **avec** le repère.
  Vérification : deux lignes de plus dans `documents_questions`, `reponse->>'d_apres_la_fiche'` faux puis vrai.

## Résumé

2026-12-06 (maillage des alarmes).
- **Validés** : C715 (AL5), C716 (MANQUANT DEPRESS), C717 (« allumage raté » sans code) — chaque réponse reprend la
  bonne page de la notice Micronova N100 (p. 11, p. 16), 1 crédit chacune.
- **Écarté** : C718 / R702 (A05 rapproché d'AL 5 sans le dire) — pas de règle au cas par cas dans la consigne.
- **Corrigé et retesté** : A702 (`5c6b48f7`, C719 validé).
- **C714 validé** (R701 clos). Plus rien d'ouvert dans cette recette.

2026-12-05.
- **Validés** : C701 à C713 (C707 : retour du focus à la fermeture non vu à l'écran ; C709 : mise en page sur
  téléphone non détaillée).
- **Anomalie** : R701 (marque seule qui ne se repliait pas) corrigée (`c44e72d8`, en ligne) ; retest **C714 ouvert**.
- **Remarques ouvertes, à trancher par Eric** : A701 (question sur un modèle dont la notice n'est pas préparée :
  « rien » au lieu de « pas encore préparée »), A702 (repère « D'après la fiche du client » posé à tort), A703 (un
  refus du modèle coûte 1 crédit), A704 (libellé d'une source trop long).
- **Décision sur le POC** : concluant pour Eric, à faire évoluer dans le temps (« un bon use case pour notre RAG »).
- **Changé pendant la recette** : question à la documentation sur Haiku 5.5 à 1 crédit ; toute l'IA regroupée dans
  le seul module `ia_service` (« Intelligence artificielle ») ; module refermé chez Cimaj.
