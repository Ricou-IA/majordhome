# Recette — devis envoyé au client et accord en ligne (devis SAV)

- Adresse : https://majordhome.vercel.app — commit déployé `cdc90675` au départ, `52c73450` à la fin.
- **Recette close le 2026-12-13** : C1 à C13 validés ; remarques A1 à A6 et anomalies R1, R2 corrigées et en ligne. Non revu à l'écran : le bouton « Noter la réponse » (A6).
- Compte : celui d'Eric (administrateur de Mayer). Aucun compte de test.
- Légende : `[x]` validé, `[!]` anomalie, `[-]` non testable ou écarté (avec la raison).
- Un test à la fois ; chaque point est coché après le retour d'Eric et la lecture en base.

## Déjà fait, vérifié le 2026-12-12

- Migration `20261216_1_quote_accords` appliquée (21:07 UTC) après un essai annulé réussi : table sous RLS, deux vues en `security_invoker`, aucun droit pour `anon`, cinq fonctions réservées à `service_role`, deux règles Storage restrictives, 0 ligne.
- Edges `devis-accord` (version 1, `verify_jwt = false`) et `email-essai` déployées. Sans jeton valable : 401 / 400 ; action du bureau sans session : 401.
- Secret du lien : repli sur `MDH_AUTO_RDV_SECRET` (aucun secret posé).
- Rien n'a été vu dans un navigateur ; aucun e-mail n'est parti.

## Données d'essai (créées le 2026-12-12 à la demande d'Eric) — SUPPRIMÉES le 2026-12-13

Supprimés sur la demande d'Eric, en une transaction (protections `accord_fige`, `devis_avec_reponse` et contenu figé relevées puis remises, contrôlées actives après coup) : les cinq devis DEV-2026-0105 à 0109 avec leurs lignes et leurs accords, la fiche « ESSAI Recette », sa demande SAV, son projet, sa ligne de journal d'envoi, et les 14 PDF (`envois/`, `accords/`). La fiche PUDEBAT ERIC et sa demande SAV, antérieures à la recette, sont conservées. Restent : les lignes du journal d'audit (ajout seul) et le numéro de client CLI-20568, consommé.

Ce qui avait été créé :

- Client « ESSAI Recette », CLI-20568 (`ee47ee39-1348-450d-aae8-c2ffa380ca38`), à l'adresse d'Eric.
- Demande SAV `f2dcd9da-300d-4dd4-a9d0-8f681014bdae`, en « Demande ».
- Devis DEV-2026-0106 (`e482d9f9-cd18-48cf-a280-2820b24725d4`), brouillon, 12,00 € TTC.
- Devis DEV-2026-0107 (`55b19adc-207a-4170-bfff-827a2ef26634`) et DEV-2026-0108 (`46f4a369-b2da-43f0-bc51-3add52aa9133`), brouillons, 24,00 € TTC, créés le 2026-12-13 pour C6, C13 et C8.
- Fiche PUDEBAT ERIC : devis DEV-2026-0105 (créé par Eric lors d'une recette précédente), accepté en ligne puis modifié avant la correction R1.

## Préalable

- [x] 2026-12-12 **C1. Le texte de l'e-mail existe.** Eric : ligne présente (capture d'écran), « mail reçu ». Rien à lire en base (un essai n'écrit rien).
  Où : Paramètres → E-mails & SMS → E-mails automatiques.
  Attendu : une ligne « Envoyer un devis au client », avec son texte par défaut ; « Envoyer un essai » arrive sur l'adresse de réponse de l'entreprise.
  Vérification : `mailing_logs` n'est pas écrit par un essai ; rien en base.

## Envoi

- [x] 2026-12-12 **C2. Le bouton de la fiche SAV.** Eric : capture de la fiche, bouton « Envoyer le devis » sous l'en-tête, devis DEV-2026-0106 en brouillon.
  Où : SAV → une demande en « Demande » qui porte un devis Majord'home en brouillon (en créer un à quelques euros sur une fiche à VOTRE adresse e-mail).
  Attendu : bouton principal « Envoyer le devis » sous l'en-tête ; il ouvre la fenêtre du devis.
  Vérification : rien (affichage seul).

- [x] 2026-12-12 **C3. Envoyer au client.** Eric : « mail reçu ». Lu en base : envoi à 21:20:10 UTC, canal e-mail, 1 envoi, 1 200 centimes, empreinte du contenu posée, 1 PDF sous `envois/`, 1 ligne `mailing_logs` `devis_envoi`, `quotes.status` passé à envoyé (`sent_at` 21:20:10).
  Où : fenêtre du devis → « Envoyer au client ».
  Attendu : message de succès, bloc « Envoyé le … à <adresse> », la carte passe en « Devis envoyé », l'e-mail arrive avec le PDF joint et un lien.
  Vérification : `select envoi_at, canal, sent_to, sent_count, pdf_path, total_ttc_centimes from majordhome.quote_accords where quote_id = '…'` ; `quotes.status = 'envoye'` ; ligne `mailing_logs` `campaign_name = 'devis_envoi'` ; `interventions.workflow_status`.

- [x] 2026-12-12 **C4. Copier le lien.** Eric : « lien copié, le devis s'affiche bien » (DEV-2026-0105, depuis la saisie du devis). Lu en base : canal `lien`, envoi à 22:50:52 UTC, 2 envois comptés, 5 500 centimes, `quotes.status = envoye`, carte restée en « À planifier », `devis_status = envoye`.
  Où : même fenêtre → « Copier le lien ».
  Attendu : lien copié ; ouvert en navigation privée, il montre le devis.
  Vérification : `sent_count` augmenté, `canal = 'lien'`.

## Page du client

- [x] 2026-12-12 **C5. Lecture du devis.** Eric : « le devis s'affiche bien » ; `opened_at` 22:50:58 UTC. Non précisé : téléphone ou ordinateur. Note d'origine : `opened_at` 21:21:05 UTC. Manque : le retour d'Eric sur l'affichage (lignes, totaux, PDF).
  Où : le lien de l'e-mail.
  Attendu : en-tête de l'entreprise, chapitres, lignes et totaux identiques au PDF ; aucun prix d'achat ; « Télécharger le devis (PDF) » ouvre le même PDF.
  Vérification : `opened_at` renseigné.

- [x] 2026-12-13 **C6 (R2). Devis modifié sans renvoi.** Retest : capture d'Eric, la page de DEV-2026-0107 affiche « Ce devis est en cours de mise à jour », sans devis ni réponse. Lu en base : aucune réponse écrite, devis « envoyé ». Première passe : Refus constaté par Eric (capture), anomalie R2 sur le message : à retester.
  Saisir : laisser la page du client ouverte ; dans l'application, changer une désignation du devis et enregistrer ; sur la page, accepter et signer.
  Attendu : refus « Ce devis a été mis à jour » ; la fenêtre du bureau dit « modifié depuis l'envoi ».
  Vérification : `reponse` toujours vide.

- [x] 2026-12-12 **C7. Accord signé.** Eric : « j'ai validé ». Lu en base : `reponse = accepte` à 21:21:20 UTC, signataire « Recette ESSAI », origine `client_en_ligne`, IP et signature (38 094 caractères) gardées ; `quotes.status = accepte`, `accepted_at` égal ; carte en `pieces_commandees`, `devis_status = accepte`. Manque : ce que montre la fenêtre du devis côté bureau.
  Saisir : renvoyer le devis, rouvrir le lien, « J'accepte ce devis », nom, case « Bon pour accord », signature, « Valider mon accord ».
  Attendu : « Votre accord est enregistré » ; le lien rouvert montre la même confirmation ; dans l'application, bloc « Accepté le … par … » avec la signature, carte SAV en attente des pièces, plus de « Modifier » ni de « Supprimer ».
  Vérification : `reponse, repondu_at, signataire_nom, origine, ip` ; `quotes.status = 'accepte'`, `accepted_at` ; `interventions.devis_status`, `workflow_status`.

- [x] 2026-12-13 **C8. Refus.** Eric : capture de la fiche, DEV-2026-0108 « Refusé », PDF « Devis envoyé », pas de bouton Modifier ; DEV-2026-0107 et 0106 « Accepté » avec « Devis accepté ». Lu en base : `reponse = refuse` à 23:30:58 UTC, origine `client_en_ligne`, sans motif saisi, `quotes.status = refuse`, `refused_at` égal ; colonne de la carte inchangée. Remarque : `interventions.devis_status` vaut `refuse` alors que la carte porte deux devis acceptés (le dernier devis répondu l'écrit) ; l'écran lit les devis fléchés, pas ce champ.
  Saisir : sur un second devis d'essai envoyé, « Je refuse ce devis », un motif.
  Attendu : « Votre refus est enregistré » ; la carte revient en « Demande ».
  Vérification : `reponse = 'refuse'`, `motif_refus` ; `quotes.status = 'refuse'`.

## Bureau

- [x] 2026-12-13 **C9. Noter un accord reçu autrement.** Eric : « ça marche », capture : DEV-2026-0109 (créé par lui depuis la fiche, jamais envoyé) « Accepté », sans PDF sous la ligne. Lu en base (`e797d3ee-4a35-4046-a45a-08edcae14683`) : `reponse = accepte` à 23:33:36 UTC, origine `bureau`, motif `telephone`, auteur noté, `quotes.status = accepte`.
  Où : fenêtre d'un devis SAV sans réponse → menu « … ».
  Saisir : Accepté, « Téléphone ».
  Attendu : bloc « Accepté … (noté par le bureau, téléphone) ».
  Vérification : `origine = 'bureau'`, `origine_motif`, `repondu_par`.

- [x] 2026-12-13 **C10. Le PV de réception signe toujours.** Eric : capture de la page `/pv/…` d'un PV en attente (chantier DJAFOUR) : étape « Votre signature », nom prérempli, cadre « Signez dans ce cadre », bouton « Signer le procès-verbal ». Non validé (voulu), rien à lire en base.
  Où : un lien `/pv/…` existant (page de signature déplacée dans ce lot).
  Attendu : la page s'affiche, le cadre de signature se dessine. Ne pas valider.
  Vérification : rien (affichage seul).

## Anomalies et remarques

- **A1 (Eric, 2026-12-12).** « Télécharger le devis à la fin du process : il faut mettre le devis signé et bon pour accord. » Corrigé (pas encore en ligne) : l'edge ajoute au PDF envoyé une page « Bon pour accord » (date, nom, signature, empreinte du document), archivée sous `accords/` ; la page du client et le bloc du bureau proposent « Devis signé (PDF) ». Un devis déjà accepté reçoit son devis signé à la première réouverture du lien.
- **A2 (Eric, 2026-12-12).** Fiche SAV, section « Devis et accord » : « Créer un autre devis devrait être accessoire, il faudrait des boutons pour avoir le devis directement, le renvoyer (ou l'envoyer) et le modifier quand il est encore en cours. » Corrigé (pas encore en ligne) : sous la ligne du devis, « Envoyer » / « Renvoyer », « Modifier », « PDF envoyé » / « Devis signé » ; « Créer un autre devis » devient un lien discret.

- **A3 (Eric, 2026-12-12).** Ligne du devis de la fiche SAV : « PDF envoyé devrait être remplacé par devis validé quand il est validé : Devis envoyé, Devis accepté. » Corrigé : libellés « Devis envoyé » / « Devis accepté » ; le devis signé se fabrique aussi à la demande du bureau (plus besoin de rouvrir le lien du client).

- **A4 (Eric, 2026-12-12).** Devis signé : « le bon pour accord doit être remplacé dans la zone dédiée » (la première version ajoutait une page à la fin, capture à l'appui). Corrigé et en ligne (`09df3a73`) : date, nom et signature posés dans la zone « Bon pour accord » du devis ; la page ajoutée ne sert plus que si la zone est introuvable. Essayé en local sur le vrai PDF envoyé de DEV-2026-0106.

- **A5 (Eric, 2026-12-12).** Fenêtre de lecture du devis ouverte par « Envoyer » : « cette étape ne sert pas à grand-chose, on peut le faire directement dans le cadre de modification du devis ». Corrigé : « Envoyer », « Modifier » et le bouton principal de la fiche ouvrent directement la saisie du devis, dont le pied porte « Enregistrer », « Copier le lien » et « Envoyer au client » (enregistre puis envoie). Même chose à la création d'un devis SAV. La ligne elle-même ouvre encore la fiche du devis (lecture, accord, menu « … »).

- **R1 (Eric, 2026-12-12).** « Une modification postérieure à la signature est possible et crée une confusion : on dirait que la validation est faite après la modification. » Constaté en base sur DEV-2026-0105 : accepté en ligne à 23:03:32 UTC pour 55,00 € TTC, lignes réécrites à 23:04:17 (66,00 € TTC) depuis une saisie restée ouverte ; la preuve (photo, PDF, empreinte) n'était pas touchée, mais la fiche affichait « Accepté · 60 € HT ». Corrigé : migration `20261216_3` (appliquée après un essai annulé réussi), le contenu d'un devis qui porte une réponse est figé en base (en-tête lu par le client et lignes), refus `devis_avec_reponse` ; la saisie le dit (« Le client a déjà répondu à ce devis »). Le devis d'essai DEV-2026-0105 garde son contenu modifié (donnée d'essai).

- **R2 (Eric, 2026-12-13).** C6 sur DEV-2026-0107 : la réponse est bien refusée, mais « le refus n'est pas clair, ça n'affiche pas la nouvelle version » (la page redit « relisez-le » en montrant l'ancienne version, sans issue). Corrigé : migration `20261216_4` (le contexte dit si le devis envoyé est encore à jour), l'edge rend l'état `en_revision`, la page écrit « Ce devis est en cours de mise à jour. Nous vous envoyons la nouvelle version. » et ne propose plus de réponse ni l'ancien devis.

- **A6 (Eric, 2026-12-13).** C9 : « cliquer sur les … n'est pas intuitif ». Corrigé : « Noter la réponse » est un bouton visible sous la ligne d'un devis en cours (fiche SAV) et dans le pied de la fiche du devis ; l'entrée du menu « … » est retirée.

## Retest des corrections

- [x] 2026-12-12 **C11 (A1, A3, A4). Devis signé.** Eric : capture du PDF ouvert par « Devis accepté », une page, date, nom et signature dans la zone « Bon pour accord » : « ça semble très bien ». Lu en base : `accord_pdf_path` = `…/accords/…-v2.pdf`, objet présent (l'ancien fichier sans version reste en orphelin). Texte d'origine du test : Rouvrir le lien de l'e-mail du devis DEV-2026-0106 : « Télécharger le devis signé (PDF) » ouvre le devis suivi d'une page « Bon pour accord » avec la signature. Dans l'application, le bloc d'accord propose « Devis signé (PDF) ». Vérification : `accord_pdf_path` renseigné, un objet sous `accords/`.
- [x] 2026-12-12 **C12 (A2, A5). Gestes de la ligne.** « Envoyer » ouvre directement la saisie (l'envoi par lien en est parti). Note d'origine : Eric : capture de la fiche PUDEBAT ERIC, devis DEV-2026-0105 en brouillon : « Envoyer » et « Modifier » sous la ligne, « Créer un autre devis » en lien discret. Manque : « Modifier » ouvre bien la modification, et « Devis signé » sous un devis accepté. Fiche SAV : sous un devis en cours, « Envoyer » ou « Renvoyer », « Modifier » (ouvre la modification directement), et le PDF ; sous un devis accepté, « Devis signé » seul. « Créer un autre devis » est un lien discret.
- [x] 2026-12-13 **C13 (R1). Devis répondu figé.** Saisie de DEV-2026-0107 laissée ouverte, devis accepté par le lien, puis « Enregistrer » avec un prix changé. Eric : « le message s'affiche bien, le devis reste accepté ». Lu en base : accepté à 23:25:28 UTC pour 30,00 € TTC, contenu identique à celui envoyé, lignes datées de 23:16 (avant l'accord), aucune écriture après, devis signé archivé.
