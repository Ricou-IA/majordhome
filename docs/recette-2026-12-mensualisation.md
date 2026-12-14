# Recette — mensualisation de l'entretien par prélèvements Stripe (tranche 1 « Adhésion »), bac à sable

- Adresse : https://app.arpet.ai — commit déployé `09993d8c` (2026-12-14 ; C1 à C15 ont été faits sur `e5aa0987`). L'ancienne adresse `majordhome.vercel.app` peut resservir une vieille copie de l'écran (bloc « Connexion GoCardless ») : ne pas l'utiliser.
- Compte : celui d'Eric (administrateur de Mayer). Aucun compte de test.
- Stripe : environnement de test « environnement de test Mayer Energie » seulement. Rien sur le compte réel.
- Légende : `[x]` validé, `[!]` anomalie, `[-]` non testable ou écarté (avec la raison).
- Un test à la fois ; chaque point est coché après le retour d'Eric et la lecture en base (SQL en lecture seule).

## Déjà fait, vérifié le 2026-12-14

- Migration `20261219_1_mensualisation_stripe` appliquée ; les trois tables sont vides (0 mensualisation, 0 échéance, 0 événement).
- Edges `mensualisation`, `mensualisation-echeances`, `stripe-mensualisation-webhook` déployées ; `gocardless-webhook` supprimée (2026-12-13).
- Tâche planifiée `mensualisation-echeances` présente, `*/10 5-7 * * 1-5`, active.
- Stripe (test) : configuration « Mensualisation » `pmc_1UmKog3P4bkRNizDAOEl5Nm4` (SEPA seul), clé restreinte à six droits, point de réception `we_1UmLGV3P4bkRNizDGDAjKtEU` actif, huit événements.
- Réglages en base : `settings.stripe = { mode: test, enabled: false, secrets_mode: test, webhook_secret_mode: test, payment_method_configuration: pmc_1UmKog… }` ; les deux secrets sont au coffre (clé restreinte 2026-12-13, secret du webhook 2026-12-14).
- Site : `app.arpet.ai` sert l'écran « Connexion Stripe » (aucune trace de l'ancien prestataire dans le code servi).
- Rien n'a encore été vu par un client ; aucun e-mail n'est parti ; aucun appel à Stripe n'a été fait par Majord'home.

## Contrainte de calendrier (constatée dans le code le 2026-12-14)

- Une adhésion se fait **dans l'année du contrat** (`calculerEcheancier` : `hors_annee` sinon). Une adhésion « 2027 » n'est donc possible qu'à partir du 1er janvier 2027 : janvier ⇒ 12 mensualités, février ⇒ 11, etc.
- En 2026, l'écran refuse une date limite d'adhésion après le 10 décembre. Aujourd'hui l'offre 2026 est donc fermée (`offre_fermee`), et l'écran ne permet pas de la rouvrir.
- **Pour essayer avant le 1er janvier**, il faut une écriture SQL unique, sur accord d'Eric : date limite d'adhésion portée au `2026-12-31`, avec un délai de premier prélèvement à 0 jour. L'adhésion d'essai donne alors **une seule échéance**, due le jour même. Cela exerce toute la chaîne (accord, mandat, échéance, prélèvement, événements) ; le découpage en 12 mensualités, lui, n'est couvert que par les tests automatiques et sera constaté en janvier (C14).
- Après la recette : année 2027, date limite et délai remis par l'écran, lignes d'essai retirées (étape 9 de la mise en service).

## Données d'essai

Créé le 2026-12-14 à la demande d'Eric, par l'écran « Nouveau client » :

- Client « PUDEBAT ERIC (ESSAI MENSUALISATION) », CLI-20590 (`d050ae6e-9682-4b5e-b950-5a22dbd32758`), à l'adresse d'Eric.
- Contrat A : CTR-00930 (`3de586d5-bb9f-4519-ac9f-e0fb94f98c64`), `active`, 12,00 €, créé par « Créer un contrat » puis « Modifier » pour le montant ; aucun équipement lié, aucune intervention.

Anomalies vues en créant le contrat (hors module mensualisation, à reprendre à part) :

- [!] **R1.** Fenêtre « Nouveau contrat » : « Poêle à bois ou Insert » coché à 90 €, le récapitulatif affiche « 1 équipement — 0.00 € » (`poele_bois_insert — 0€`) ; le contrat est créé sans montant ni équipement lié. Fiche sans adresse (« zone par défaut appliquée »).
- [!] **R2.** Même fenêtre : le compteur affiche « Étape 3/2 ».

Reste à créer dans l'interface (les autres fiches PUDEBAT ERIC n'ont pas de contrat non plus) :

- Quatre contrats d'entretien **en cours**, à quelques euros (12 € par exemple), sur des fiches à l'adresse e-mail d'Eric, sans entretien facturé en 2026 : A (succès), B (échec), C (litige), D (session expirée puis mandat révoqué).
- IBAN d'essai Stripe pour le SEPA (à confirmer sur la page de test Stripe au moment de l'essai) : `AT611904300234573201` (réussit), `AT861904300235473202` (échoue), `AT591904300235473203` (réussit puis litige).

## Préalable

- [x] 2026-12-14 **C1 à C3. Réglages de l'essai, posés en une écriture SQL sur l'accord d'Eric (« Oui, en base »).**
  Raison : l'écran refuse une date limite après le 10 décembre ; une tentative par l'écran a échoué (l'onglet avait changé de page pendant la saisie, rien n'a été enregistré).
  Geste : `UPDATE core.organizations` sur l'organisation Mayer, gardé par `mode`, `secrets_mode` et `webhook_secret_mode` = test : `mensualisation.date_limite_adhesion` = `2026-12-31`, `mensualisation.delai_premier_prelevement_jours` = 0, `mensualisation.enabled` = true, `stripe.enabled` = true.
  Relu : `stripe = { mode: test, enabled: true, secrets_mode: test, webhook_secret_mode: test, payment_method_configuration: pmc_1UmKog… }` ; `mensualisation = { annee: 2026, enabled: true, jour_prelevement: 10, date_limite_adhesion: 2026-12-31, montant_annuel_minimum: 0, delai_premier_prelevement_jours: 0 }`.
  Attention : ne pas enregistrer le bloc « Offre » à l'écran pendant la recette (il refuserait cette date).
  Constaté ensuite : le bouton « Copier le lien d'adhésion » est présent et ouvert sur le contrat CTR-00930.

## Adhésion (contrat A)

- [x] 2026-12-14 **C4. Le bouton de la fiche.** Eric : capture d'un contrat réel (CTR-00408) où le bouton « Copier le lien d'adhésion » apparaît sous la tarification ; lien copié depuis CTR-00930.
  Où : fiche du client A → onglet Contrat → « Copier le lien d'adhésion ».
  Attendu : bouton ouvert ; un clic copie un lien `https://app.arpet.ai/mensualisation/…`.
  Vérification : rien (affichage seul ; le lien n'écrit rien en base).
  Noté : offre ouverte, le bouton apparaît sur tous les contrats en cours dont le client a une adresse ; le bureau est à prévenir de ne pas l'utiliser pendant la recette.

- [x] 2026-12-14 **C5. La page de l'offre.** Eric : capture de la page, « Bonjour Eric (essai Mensualisation) », « 12,00 € par an, soit 1 prélèvements », contrat CTR-00930, échéance « vers le 14 décembre, 12,00 € », texte de l'engagement 2026, champ du nom, case d'accord, bouton fermé tant que le nom manque. Aucune société de paiement nommée.
  Où : le lien, ouvert dans une fenêtre de navigation privée.
  Vérification : case d'accord non cochée par défaut dans le code (`useState(false)`, `src/pages/Mensualisation.jsx`) ; elle est cochée sur la capture parce qu'Eric l'a cochée.

Remarques d'Eric sur la page (2026-12-14), à traiter avant d'écrire aux clients :

- **A1.** « Il faut faire un truc plus sexy » : la page de l'offre est à redessiner.
- **A2.** « Reprendre les éléments du contrat » : la page ne montre que le numéro du contrat ; y faire figurer ce que le contrat couvre (appareils, visite annuelle, montant).
- **A3.** « Il faut faire une page de remerciement » : la page de retour après la signature (« C'est noté ») est à refaire en vraie page de remerciement.
- **A4.** « Prévoir d'envoyer le contrat de mensualisation par mail » : joindre à l'e-mail de confirmation un document récapitulant l'engagement (montant, échéancier, texte accepté, date de l'accord). Contenu et forme à définir avec Eric.
- [!] **R3.** « soit 1 prélèvements » : pluriel fautif quand il n'y a qu'une échéance (`Mensualisation.jsx:217`). Ne se voit qu'à une échéance, donc en décembre.

- [x] 2026-12-14 **C6. Accord et mandat.** Eric : capture de la page Stripe (« Environnement de test », e-mail prérempli, prélèvement SEPA seul, mandat au nom de « environnement de test Mayer Energie »), puis de la page de retour « C'est noté — Votre mandat de prélèvement est signé », échéance « 14 décembre, 12,00 €, à venir ».
  Saisi : nom, case d'accord ; IBAN d'essai `AT611904300234573201`.
  Lu en base : mensualisation `829c461c-3d25-4628-a937-f3a10932d956`, `etat` = `active`, `annee` 2026, 1 200 centimes, `nb_echeances` 1, `stripe_livemode` faux, `accord_at` 10:18:12 UTC, client, session, SetupIntent, moyen de paiement et mandat notés ; échéance `f186ba67-af33-4c75-bae0-51a66cd99777`, rang 1, `prevue`, 2026-12-14, 1 200 centimes ; événement `checkout.session.completed` consigné à 10:19:13 UTC, effet `finaliser`, forme réduite (aucune donnée du client).
  Relevé : la signature du point de réception est donc acceptée ; la page de retour a confirmé directement (pas d'état « en cours de validation » vu).

- [ ] **C7. E-mail de confirmation.** _Partiel_ : `confirmation_sent_at` posé à 10:19:16 UTC ; reste le retour d'Eric sur la réception et le contenu de l'e-mail.
  Attendu : e-mail reçu à l'adresse de la fiche, avec l'échéancier ; aucune société de paiement nommée.

- [x] 2026-12-14 **C8. Le bouton après l'adhésion.** Eric : capture de la fiche après le prélèvement, bouton « Copier le lien d'adhésion » grisé, « Mensualisé, 1 échéance sur 1 prélevée », « Ce contrat est déjà mensualisé cette année. »
  Où : fiche du client A → onglet Contrat.
  Vérification : rien (affichage seul) ; cohérent avec la base (échéance `confirmee`, mensualisation `terminee`).

## Prélèvement

- [x] 2026-12-14 **C9. Passage forcé.** Eric : « Oui, lance-le » (après s'être assuré qu'aucun argent réel ne bouge).
  Geste : `net.http_post` vers l'edge `mensualisation-echeances`, corps `{ "force": true }`, secret lu au coffre dans la requête (jamais affiché) ; requête 11526.
  Bilan de l'edge : 200, `{ ok: true, ouvert: true, prises: 1, soumises: 1, echouees: 0, pannes: 0, signalees: 0, sans_destinataire: 0, ecartees: 0, arret: "fini" }`.
  Lu en base : échéance prise à 10:20:48 UTC, `tentatives` 1, paiement posé, `soumise` ; `payment_intent.processing` consigné à 10:20:50 (effet `sans_changement`) ; `payment_intent.succeeded` à 10:21:08 (effet `echeance_confirmee`) ; échéance `confirmee`, mensualisation `terminee`.
  Relevé : `payment_method_configuration` est accepté sur un paiement hors session ; en bac à sable, le succès arrive environ 20 secondes après la création.
  Reste à regarder : le paiement dans Stripe (libellé), l'e-mail de pré-notification de Stripe s'il y en a un, et le bouton de la fiche (C8).
  Depuis, le passage n'envoie plus d'e-mail au bureau : le compte `sans_destinataire` a quitté son bilan, et les signalements passent par le récapitulatif de la semaine (C19).

Décision d'Eric (2026-12-14) : pas de contrats B, C, D ; **le contrat CTR-00930 est réutilisé**, la mensualisation d'essai étant effacée en base entre deux cas (« Oui, réutilise le CTR-00930 »).

- 2026-12-14, après C9 : mensualisation `829c461c-3d25-4628-a937-f3a10932d956` (essai, `stripe_livemode` faux) et son échéance effacées en une requête (1 et 1 ligne) ; le journal `stripe_events` est conservé. Le client Stripe d'essai et son mandat restent dans le bac à sable.

- [x] 2026-12-14 **C10. Paiement en échec (CTR-00930, deuxième adhésion).** Eric : capture de la fiche, bouton grisé, « Mensualisé, 0 échéance sur 1 prélevée, incident de paiement à traiter ».
  Eric : capture de la page « C'est noté » après signature avec l'IBAN `AT861904300235473202` ; « Oui, lance-le » pour le prélèvement.
  Lu en base avant le prélèvement : mensualisation `7a757057-1665-4a95-bc65-da6573e6c2dd` `active`, mandat noté, confirmation notée à 11:15:39 UTC, échéance `79ace6ff-d165-468a-920b-961d919f2894` `prevue`.
  Passage forcé (requête 11563) : 200, `prises` 1, `soumises` 1, `echouees` 0, `pannes` 0.
  Lu ensuite : `payment_intent.processing` à 11:16:41, `payment_intent.payment_failed` à 11:17:03 (effet `echeance_echouee`) ; échéance `echouee`, `derniere_cause` = `payment_intent_payment_attempt_failed` ; mensualisation `en_defaut`.
  Relevé (question ouverte 7) : en bac à sable, le refus n'arrive pas à la création du paiement (qui est acceptée, `soumise`) mais environ 20 secondes après, par l'événement `payment_failed`. La cause notée est un code technique, pas un motif lisible.
  Attendu à l'écran : bouton de la fiche « …, incident de paiement à traiter ».

- 2026-12-14, après C10 : mensualisation `7a757057-1665-4a95-bc65-da6573e6c2dd` et son échéance effacées (1 et 1 ligne).

- **A5.** (constat de C10) Un refus ne prévient personne et la cause notée est un code technique (`payment_intent_payment_attempt_failed`) : e-mail au bureau à chaque refus et motif lisible, à faire avant le mode réel (rejoint I3). **Décidé par Eric le 2026-12-14** : « l'alerte doit aussi me parvenir par mail » ; un e-mail au bureau à chaque incident (refus, litige, mandat révoqué), en plus de la mention sur la fiche. Eric demande ensuite si un seul e-mail récapitulatif par semaine est possible (oui). **Tranché par Eric** : « il le remplace, un mail pour chaque incident c'est ingérable ». Donc un seul e-mail récapitulatif par semaine (lundi matin) au bureau : nouveaux incidents de la semaine et incidents toujours ouverts, motif en clair, aucun e-mail les semaines sans incident ; pas d'e-mail immédiat. **Fait (2026-12-14, code et migration `20261223_2`), à tester en C19** ; l'ancienne alerte envoyée à chaque passage n'existe plus.

- **A6.** (constat de C20, 2026-12-14) Eric : le champ « Ce qui est compris » vide qui applique une liste cachée de cinq prestations, « c'est du mi-figue mi-raisin, pas génial ». **Accordé par Eric** (« Oui, corrige ») et **fait le 2026-12-14 dans le code, pas encore en ligne** : tant que rien n'est enregistré, le champ arrive rempli avec les cinq lignes ; ce qui est écrit dans le champ est exactement ce que voit le client ; plus aucune liste de repli (champ vidé puis enregistré = pas de rubrique sur la page ni dans le PDF). **En ligne le 2026-12-14 (22 h 50 UTC)** : fonctions `mensualisation` v6, `stripe-mensualisation-webhook` v4, `mensualisation-echeances` v4 ; site au commit `2b6e07cb` (déploiement Vercel `dpl_8qEmRuzTrRuarp2M61ANcug5zEQH` READY, texte « Le client voit exactement ces lignes » lu dans le fichier servi, aucune erreur d'exécution sur 3 h). À tester en C22. **2026-12-15, écriture en production sur accord d'Eric (« Oui, remets-les »)** : `settings.mensualisation.prestations` passé de `["Trst1","TEst2","Test3"]` aux cinq lignes de départ (UPDATE conditionné à l'ancienne valeur, 1 ligne) ; les sept autres réglages relus identiques. Capture d'Eric : nouveau texte d'aide bien affiché sous le champ.

- [x] 2026-12-14 **C11. Litige (CTR-00930, troisième adhésion).** Eric : « C'est signé », avec l'IBAN `AT591904300235473203`.
  Lu en base avant : mensualisation `5167c313-d7ca-4beb-8188-236057587eef` `active`, mandat noté, échéance `e5b48b80-e0b1-4eb0-bf68-66886c0c840c` `prevue`.
  Passage forcé (requête 11579) : 200, `prises` 1, `soumises` 1, `pannes` 0.
  Lu ensuite : `payment_intent.processing` à 11:34:11 UTC, `payment_intent.succeeded` à 11:34:27 (échéance `confirmee`, mensualisation `terminee`), puis `charge.dispute.created` à 11:35:16 (effet `echeance_rejetee`) ; échéance `rejetee`, `derniere_cause` = `customer_initiated`, mensualisation revenue de `terminee` à `en_defaut`.
  Relevé : en bac à sable, le litige suit le succès d'environ 50 secondes. L'affichage de la fiche n'a pas été regardé pour ce cas (même mention « incident de paiement » que C10).
- 2026-12-14, après C11 : mensualisation `5167c313-d7ca-4beb-8188-236057587eef` et son échéance effacées (1 et 1 ligne).

## Mandat

- [ ] **C12. Session expirée (contrat D).**
  Saisir : accord donné, page Stripe quittée sans signer ; attendre l'expiration (24 h).
  Attendu : pendant l'attente, le même lien ramène à la même page Stripe ; après expiration, ligne `abandonnee` et l'offre se représente.
  Vérification : `etat` = `en_attente_mandat` puis `abandonnee` ; `checkout.session.expired` consigné.

- [x] 2026-12-14 **C13. Mandat révoqué (CTR-00930, quatrième adhésion).** Eric : « C'est signé » (IBAN `AT611904300234573201`), puis « Oui, supprime-le ».
  Lu en base avant : mensualisation `ff7df89b-bdde-42b1-b26d-68b3797c9988` `active`, mandat noté, échéance `963804ba-ef92-48a3-bab1-ad7053aba434` `prevue`.
  Geste : dans Stripe (environnement de test), fiche du client `cus_Vo9xXyRyFVVeQE` → Moyens de paiement → Supprimer le prélèvement SEPA. La fenêtre de confirmation a été ouverte par Claude ; la suppression était déjà faite (11:44:38 UTC) quand l'accord d'Eric est arrivé, sans clic de confirmation de Claude (confirmée dans l'onglet, sans doute par Eric).
  Lu ensuite : `mandate.updated` consigné à 11:44:39 UTC, effet `mensualisation_resiliee` ; mensualisation `resiliee` ; échéance `annulee`.
  Relevé : supprimer le moyen de paiement suffit à faire émettre `mandate.updated` (mandat inactif). Ligne d'essai laissée en place pour regarder le bouton de la fiche ; à effacer ensuite.

## En janvier

- [ ] **C14. Échéancier de 12 mensualités.**
  Quand : à partir du 1er janvier 2027, année réglée sur 2027, toujours en mode Essai.
  Attendu : 12 échéances, la première à la date d'adhésion + délai, les suivantes au jour de prélèvement de chaque mois, le reste des centimes sur la première.
  Vérification : `mensualisation_echeances` du contrat, somme = montant annuel.

## Clôture

- [x] 2026-12-14 **C15. Remise en ordre (faite en fin d'essais de décembre).** Eric : « Oui, remets en ordre ».
  Fait en une requête SQL (gardée par `stripe.mode` = test) : dernière mensualisation d'essai `ff7df89b…` et son échéance effacées (1 et 1 ligne) ; `mensualisation.enabled` = false, `annee` = 2027, `date_limite_adhesion` = `2027-12-10`, `delai_premier_prelevement_jours` = 7 ; `stripe.enabled` = false. Les valeurs d'avant l'essai n'avaient pas été relevées : date limite et délai remis aux valeurs par défaut du code (10 décembre, 7 jours), à ajuster par Eric à l'écran.
  Relu : 0 mensualisation, 0 échéance, journal `stripe_events` conservé ; offre fermée, prélèvements désactivés, mode test.
  Conservés : la fiche d'essai CLI-20590 et le contrat CTR-00930 (pour les essais de la nouvelle présentation) ; les clients d'essai du bac à sable Stripe.
  À refaire avant le passage en réel si de nouveaux essais sont menés.

- [-] **C15 (formulation d'origine).**
  Geste (sur accord) : retrait des lignes d'essai (`stripe_livemode` faux) et de leurs échéances ; année 2027, date limite et délai remis par l'écran ; « Offre ouverte » et « Prélèvements activés » décochés jusqu'au passage en réel.
  Vérification : 0 mensualisation, 0 échéance ; `settings` relus.

## Présentation de l'offre et récapitulatif (essais de la nouvelle version)

**Mis en ligne le 2026-12-14 (soir)**, chaque geste sur l'accord d'Eric : répétition des quatre migrations sur le banc (au vert), migration `20261223_1` puis `20261223_2` appliquées et vérifiées en base, edges `mensualisation-echeances` (version 3), `mensualisation` (version 5) et `stripe-mensualisation-webhook` (version 3) déployés (`verify_jwt = false` relu), site poussé (commit `09993d8c`). État laissé : offre fermée, interrupteur Stripe éteint, aucune mensualisation en base. Détail des vérifications dans `docs/MODULE_MENSUALISATION.md`.

Préalable commun à C16 à C21 : tout est en ligne dans l'ordre du document `docs/MODULE_MENSUALISATION.md` (migrations `20261223_1` puis `20261223_2`, les trois edges, le site). Les essais se font en bac à sable Stripe, sur le contrat CTR-00930 du client d'essai CLI-20590 (réutilisé, comme décidé plus haut). Un seul essai à la fois. IBAN d'essai qui réussit : `AT611904300234573201` ; IBAN d'essai refusé : `AT861904300235473202`.
Ordre de la séance : **C20 (étape 1) d'abord**, l'offre étant encore fermée (état laissé par C15 : année 2027, date limite au 10 décembre 2027, que l'écran accepte) ; puis le contrôleur rouvre l'offre pour les essais (même écriture SQL que C1 à C3, sur l'accord d'Eric) ; puis C16 (qui constate aussi l'étape 2 de C20), C17, C18, C19, C21. Ne pas enregistrer l'écran des réglages une fois l'offre rouverte : la date limite du 31 décembre 2026 y serait refusée.

- [ ] **C16. Page de l'offre.**
  Où : le lien d'adhésion copié depuis la fiche du client CLI-20590 → onglet Contrat, ouvert dans une fenêtre de navigation privée, d'abord sur téléphone (ou fenêtre étroite), puis sur ordinateur.
  Saisir : rien (lecture seule).
  Attendu : « Bonjour Eric (essai Mensualisation) », le titre « Votre entretien 2026, réglé par prélèvement » (une seule échéance en décembre), le montant en grand avec « par mois », puis les blocs « Votre contrat » (numéro CTR-00930, mois de la visite s'il est renseigné), « Ce qui est compris » avec les lignes enregistrées en C20 (et non les cinq lignes proposées par défaut, dont la liste est couverte par les tests automatiques) et la phrase sur les pièces, « Votre échéancier », « Votre accord » (texte, champ du nom, case décochée) et le bouton « Signer mon mandat » grisé tant que le nom manque. Sur ordinateur, le montant reste visible dans la colonne de droite ; sur téléphone, il suit le titre. Les boutons sont assez grands pour le doigt. Aucune société de paiement n'est nommée. Le résumé de l'échéancier avec « Voir les N dates » ne se voit qu'à partir de quatre échéances : il n'est donc pas visible en décembre (à constater en janvier, avec C14).
  Vérification : rien (affichage seul). Lecture seule en base : `SELECT annee, etat FROM majordhome.contract_mensualisations WHERE contract_id = '3de586d5-bb9f-4519-ac9f-e0fb94f98c64';` doit ne rien rendre (aucune adhésion en cours avant l'essai).

- [ ] **C17. Remerciement et téléchargement du contrat.**
  Où : sur la même page, signer avec l'IBAN `AT611904300234573201` ; à la fin de la page bancaire, retour sur la page.
  Saisir : le nom, la case d'accord, puis l'IBAN d'essai sur la page bancaire.
  Attendu : la page de remerciement « Merci Eric (essai Mensualisation), c'est en place », le montant, le bloc « Et maintenant » (étapes numérotées), le contrat, l'échéancier avec l'état de chaque échéance (« à venir ») et le bouton « Télécharger mon contrat de mensualisation ». Un clic télécharge un fichier PDF nommé `Contrat-mensualisation-CTR-00930.pdf` qui montre : l'entreprise, « Contrat de mensualisation 2026 », client, contrat, équipements, montant annuel, « Ce qui est compris » (les lignes enregistrées en C20), l'échéancier, « Votre engagement », la phrase sur les pièces et « Accord donné par … le … à … ». Aucun IBAN ni nom de société de paiement dans le fichier. Recharger la page sans `?retour=1` donne « Votre mensualisation 2026 » sans le bloc « Et maintenant », avec le même bouton.
  Vérification :
  `SELECT id, etat, annee, montant_annuel_centimes, nb_echeances, accord_at, confirmation_sent_at FROM majordhome.contract_mensualisations WHERE contract_id = '3de586d5-bb9f-4519-ac9f-e0fb94f98c64' ORDER BY created_at DESC LIMIT 1;` → `etat` = `active`, `accord_at` et `confirmation_sent_at` renseignés.
  `SELECT rang, date_prevue, montant_centimes, etat FROM majordhome.mensualisation_echeances WHERE mensualisation_id = '<id lu ci-dessus>' ORDER BY rang;` → une échéance `prevue`.

- [ ] **C18. E-mail de confirmation avec le contrat en pièce jointe.**
  Où : la boîte de l'adresse du client d'essai, juste après C17.
  Saisir : rien.
  Attendu : un e-mail de confirmation avec l'échéancier, aucune société de paiement nommée, et le PDF du contrat joint (même nom et même contenu que le téléchargement de C17). Un seul e-mail, même si on recharge la page de remerciement plusieurs fois.
  Vérification : `SELECT campaign_name, subject, email_to, status, sent_at FROM majordhome_mailing_logs WHERE email_to = '<adresse du client d''essai>' ORDER BY sent_at DESC LIMIT 5;` → une seule ligne `sent` de confirmation pour cet essai ; `confirmation_sent_at` renseigné (voir C17). La pièce jointe elle-même ne se lit pas en base : la constater dans l'e-mail reçu. Cela clôt C7 si l'e-mail est conforme.
  Après C17 et C18 : lancer le prélèvement (même geste que C9 : `net.http_post` vers l'edge `mensualisation-echeances`, corps `{ "force": true }`, secret lu au coffre dans la requête, jamais affiché) pour que l'essai soit allé jusqu'au bout, puis effacer la ligne d'essai sur accord d'Eric, comme après C9.

- [ ] **C19. Récapitulatif hebdomadaire déclenché à la main.**
  Où : pas d'écran : le contrôleur déclenche l'edge, puis Eric ouvre la boîte du bureau (l'adresse de réponse de l'organisation).
  Saisir : créer d'abord un incident : nouvelle adhésion sur CTR-00930 avec l'IBAN refusé `AT861904300235473202` (comme C10), puis passage forcé (même geste que C9). Attendre environ 20 secondes : l'échéance passe `echouee` et la mensualisation `en_defaut`. Ensuite, déclencher le récapitulatif par le même appel `net.http_post` que pour le passage, vers la même edge `mensualisation-echeances`, avec le corps `{"action":"recap","force":true}` et le secret lu au coffre dans la requête (jamais écrit ni affiché). `force` ignore le lundi et l'heure ; sans lui, un essai hors du lundi 7 h ne fait rien.
  Attendu : réponse 200 `{ ok: true, ouvert: true, organisations: …, envoyes: 1, sans_incident: …, sans_destinataire: 0, erreurs: 0 }` ; **un seul e-mail** à l'adresse de réponse du bureau, dont l'objet se lit « Mensualisation : 1 incident cette semaine » ; une section « Nouveaux cette semaine » avec le client d'essai, le contrat CTR-00930, la date et le montant de l'échéance (12,00 €) et le motif en clair « Prélèvement refusé » ; pas de section « À vérifier » (rien à vérifier) ni de section « Toujours ouverts » (l'incident est de l'instant). Aucun code technique (pas de `payment_intent_payment_attempt_failed`), aucun IBAN, aucune société de paiement nommée. Les chiffres de l'objet et des sections concordent.
  Vérification :
  `SELECT e.rang, e.date_prevue, e.montant_centimes, e.etat, m.etat AS etat_mensualisation FROM majordhome.mensualisation_echeances e JOIN majordhome.contract_mensualisations m ON m.id = e.mensualisation_id WHERE m.contract_id = '3de586d5-bb9f-4519-ac9f-e0fb94f98c64';` → `echouee` et `en_defaut`.
  `SELECT campaign_name, subject, email_to, status, sent_at FROM majordhome_mailing_logs WHERE campaign_name = 'mensualisation_incident' ORDER BY sent_at DESC LIMIT 3;` → une ligne `sent`, objet conforme, adresse du bureau.
  Contre-épreuve : refaire l'appel sans `force` (corps `{"action":"recap"}`), hors du lundi 7 h → réponse `ouvert: false`, aucun nouvel e-mail. Rappeler avec `force` dans la même minute ne renvoie rien non plus (même clé d'envoi) ; une minute plus tard, il repart.
  Après l'essai : effacer la mensualisation d'essai et son échéance sur accord d'Eric (comme après C10).

- [ ] **C20. Réglage « Ce qui est compris ».** En deux étapes.
  Où : Réglages → Entretiens → Mensualisation, bloc « Offre », champ « Ce qui est compris (une ligne par prestation) ».
  **Étape 1, offre fermée, avant que le contrôleur la rouvre.**
  Saisir : trois lignes par exemple (« Contrôle de la chaudière », « Nettoyage du brûleur », « Attestation d'entretien »), puis Enregistrer. Rien d'autre à régler : avec l'année 2027 et la date limite du 10 décembre 2027, l'écran accepte l'enregistrement.
  Attendu : champ vide au départ avec, sous lui, la liste proposée (cinq prestations) en indication ; après l'enregistrement et le rechargement de l'écran, les trois lignes réapparaissent. Un essai de plus de dix lignes, ou d'une ligne de plus de 120 caractères, est refusé : le message s'affiche sous le champ et Enregistrer reste grisé.
  Vérification : `SELECT settings->'mensualisation'->'prestations' AS prestations, (settings->'mensualisation') - 'prestations' AS autres_reglages FROM core.organizations WHERE settings->'mensualisation' IS NOT NULL;` → `prestations` est la liste des trois textes ; `autres_reglages` garde toutes les clés d'avant (`enabled`, `annee`, `jour_prelevement`, `delai_premier_prelevement_jours`, `montant_annuel_minimum`, `date_limite_adhesion`, `texte_engagement`), sans clé perdue.
  _Partiel_ — **Étape 1 faite le 2026-12-14** : Eric « C'est fait ». Lu en base : `prestations` = `["Trst1","TEst2","Test3"]` ; `autres_reglages` garde les sept clés (`enabled` false, `annee` 2027, `jour_prelevement` 10, `delai_premier_prelevement_jours` 7, `montant_annuel_minimum` 0, `date_limite_adhesion` 2027-12-10, `texte_engagement`). Refus au-delà de dix lignes ou de 120 caractères : non rapporté par Eric. Reste l'étape 2. Remarque d'Eric sur le champ vide : voir A6.
  **Étape 2, après la réouverture de l'offre, en même temps que C16.**
  Attendu : la page de l'offre (C16) puis le PDF (C17, C18) montrent les trois lignes enregistrées et non les cinq proposées par défaut.
  Pour finir : ~~vider le champ doit rendre la liste proposée~~ remplacé par C22 (A6).

- [ ] **C22. « Ce qui est compris » sans liste cachée (A6).** Après remise en ligne du site et des trois fonctions.
  Où : Réglages → Entretiens → Mensualisation, bloc « Offre », champ « Ce qui est compris ».
  Saisir : remplacer les lignes d'essai par les vraies prestations, Enregistrer, recharger. Puis, offre ouverte, regarder la page de l'offre et le PDF.
  Attendu : sous le champ, « Le client voit exactement ces lignes… » et plus de liste proposée ; la page et le PDF montrent les mêmes lignes que le champ, dans le même ordre. Champ vidé puis enregistré : la rubrique « Ce qui est compris » disparaît de la page et du PDF.
  Vérification : même requête que C20 ; `prestations` = les lignes du champ (ou `[]` si vidé).

- [ ] **C21. Section « À vérifier » : essai partiel.** _Partiel_ : trois signaux la remplissent, aucun ne se provoque proprement en bac à sable.
  Où : le même e-mail que C19 ; plus une lecture en base.
  Ce qui ne peut pas être provoqué ici :
  - « Prélèvement en double » : il faut que Stripe ait deux paiements pour une même échéance ; le passage ne les crée pas, et en fabriquer un à la main chez Stripe ne prouverait que ce geste ;
  - « Sans nouvelle de la banque » : un prélèvement parti dont l'issue manque depuis plus de 14 jours, donc une attente de deux semaines (même raison que les alertes de retard plus haut) ;
  - « Paiement à vérifier » : un prélèvement parti sur une échéance déjà close, qui n'arrive que si l'échéance est close pendant la création du paiement ; non provocable sans toucher à la base.
  Ce qui se vérifie : (1) en C19, la section « À vérifier » est bien absente quand il n'y a rien à vérifier ; (2) la fonction de lecture ne rend pas de faux signal : `SELECT public.mensualisation_incidents('<id de l''organisation>');` (avec les droits administrateur, lecture seule) après C19 rend un tableau avec une entrée, celle de l'échéance refusée, dont `double_prelevement` et `paiement_a_verifier` sont faux ; (3) le fonctionnement de ces trois signaux repose sur les tests automatiques (`mensualisation-echeances/recap.test.ts`, `scripts/mensualisation.test.mjs`) et sur le premier cas réel, à surveiller dans les récapitulatifs des premières semaines.
  Attendu : (1) et (2) conformes ; le reste reste « non testé en bac à sable », coche partielle seulement.

## Non testable ici

- [-] Versement (`versee`) : la tranche 1 ne lit pas les versements.
- [-] Alertes de retard (3 jours), de blocage (10 jours) et de prélèvement sans nouvelle (14 jours) : demandent d'attendre ; à constater si une ligne d'essai reste en place assez longtemps. Elles ne donnent plus d'e-mail à chaque passage : elles figurent dans le récapitulatif du lundi (voir C19 et C21).
- [-] Frais par prélèvement et par litige, ce que Pennylane fait remonter : à lire sur le compte réel, avec le comptable.
