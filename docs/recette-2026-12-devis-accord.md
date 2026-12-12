# Recette — devis envoyé au client et accord en ligne (devis SAV)

- Adresse : https://majordhome.vercel.app — commit déployé `cdc90675`.
- Compte : celui d'Eric (administrateur de Mayer). Aucun compte de test.
- Légende : `[x]` validé, `[!]` anomalie, `[-]` non testable ou écarté (avec la raison).
- Un test à la fois ; chaque point est coché après le retour d'Eric et la lecture en base.

## Déjà fait, vérifié le 2026-12-12

- Migration `20261216_1_quote_accords` appliquée (21:07 UTC) après un essai annulé réussi : table sous RLS, deux vues en `security_invoker`, aucun droit pour `anon`, cinq fonctions réservées à `service_role`, deux règles Storage restrictives, 0 ligne.
- Edges `devis-accord` (version 1, `verify_jwt = false`) et `email-essai` déployées. Sans jeton valable : 401 / 400 ; action du bureau sans session : 401.
- Secret du lien : repli sur `MDH_AUTO_RDV_SECRET` (aucun secret posé).
- Rien n'a été vu dans un navigateur ; aucun e-mail n'est parti.

## Préalable

- [ ] **C1. Le texte de l'e-mail existe.**
  Où : Paramètres → E-mails & SMS → E-mails automatiques.
  Attendu : une ligne « Envoyer un devis au client », avec son texte par défaut ; « Envoyer un essai » arrive sur l'adresse de réponse de l'entreprise.
  Vérification : `mailing_logs` n'est pas écrit par un essai ; rien en base.

## Envoi

- [ ] **C2. Le bouton de la fiche SAV.**
  Où : SAV → une demande en « Demande » qui porte un devis Majord'home en brouillon (en créer un à quelques euros sur une fiche à VOTRE adresse e-mail).
  Attendu : bouton principal « Envoyer le devis » sous l'en-tête ; il ouvre la fenêtre du devis.
  Vérification : rien (affichage seul).

- [ ] **C3. Envoyer au client.**
  Où : fenêtre du devis → « Envoyer au client ».
  Attendu : message de succès, bloc « Envoyé le … à <adresse> », la carte passe en « Devis envoyé », l'e-mail arrive avec le PDF joint et un lien.
  Vérification : `select envoi_at, canal, sent_to, sent_count, pdf_path, total_ttc_centimes from majordhome.quote_accords where quote_id = '…'` ; `quotes.status = 'envoye'` ; ligne `mailing_logs` `campaign_name = 'devis_envoi'` ; `interventions.workflow_status`.

- [ ] **C4. Copier le lien.**
  Où : même fenêtre → « Copier le lien ».
  Attendu : lien copié ; ouvert en navigation privée, il montre le devis.
  Vérification : `sent_count` augmenté, `canal = 'lien'`.

## Page du client

- [ ] **C5. Lecture du devis (téléphone de préférence).**
  Où : le lien de l'e-mail.
  Attendu : en-tête de l'entreprise, chapitres, lignes et totaux identiques au PDF ; aucun prix d'achat ; « Télécharger le devis (PDF) » ouvre le même PDF.
  Vérification : `opened_at` renseigné.

- [ ] **C6. Devis modifié sans renvoi.**
  Saisir : laisser la page du client ouverte ; dans l'application, changer une désignation du devis et enregistrer ; sur la page, accepter et signer.
  Attendu : refus « Ce devis a été mis à jour » ; la fenêtre du bureau dit « modifié depuis l'envoi ».
  Vérification : `reponse` toujours vide.

- [ ] **C7. Accord signé.**
  Saisir : renvoyer le devis, rouvrir le lien, « J'accepte ce devis », nom, case « Bon pour accord », signature, « Valider mon accord ».
  Attendu : « Votre accord est enregistré » ; le lien rouvert montre la même confirmation ; dans l'application, bloc « Accepté le … par … » avec la signature, carte SAV en attente des pièces, plus de « Modifier » ni de « Supprimer ».
  Vérification : `reponse, repondu_at, signataire_nom, origine, ip` ; `quotes.status = 'accepte'`, `accepted_at` ; `interventions.devis_status`, `workflow_status`.

- [ ] **C8. Refus.**
  Saisir : sur un second devis d'essai envoyé, « Je refuse ce devis », un motif.
  Attendu : « Votre refus est enregistré » ; la carte revient en « Demande ».
  Vérification : `reponse = 'refuse'`, `motif_refus` ; `quotes.status = 'refuse'`.

## Bureau

- [ ] **C9. Noter un accord reçu autrement.**
  Où : fenêtre d'un devis SAV sans réponse → menu « … ».
  Saisir : Accepté, « Téléphone ».
  Attendu : bloc « Accepté … (noté par le bureau, téléphone) ».
  Vérification : `origine = 'bureau'`, `origine_motif`, `repondu_par`.

- [ ] **C10. Le PV de réception signe toujours.**
  Où : un lien `/pv/…` existant (page de signature déplacée dans ce lot).
  Attendu : la page s'affiche, le cadre de signature se dessine. Ne pas valider.
  Vérification : rien (affichage seul).

## Anomalies et remarques

(à remplir)
