# Recette — certificat d'entretien et signatures

- Adresse : https://app.arpet.ai — commit déployé `163e47c5`, puis `ac379bca` pour R1.
- Compte : celui d'Eric (administrateur de Mayer). Aucun compte de test.
- Légende : `[x]` validé, `[!]` anomalie, `[-]` non testable ou écarté (avec la raison).
- Un test à la fois ; chaque point est coché après le retour d'Eric.
- Rien n'est enregistré si l'on ferme l'onglet à la fin de chaque test, sans cliquer sur les boutons signalés.

## Déjà fait

Vérifié le 2026-12-22 :

- Déploiement de production prêt sur `163e47c5` ; les nouveaux textes sont servis par le domaine.
- Tests (2 693), lint et build passés sur ce commit. Ni migration ni edge dans ce lot.
- Aucun essai connecté dans un navigateur.

## Tests

- [x] 2026-12-22 **C1. La liste des appareils du client.** Eric : « l'appareil apparaît bien ». Vérifié en base : 0 certificat créé, intervention inchangée (`planifie`, sans appareil lié). Le remplissage au clic n'a pas été commenté.
  Où : `/certificat/3dcbfcfc-d8dd-4f56-9d79-b2b7a547c5c9` (CLI-02658, entretien sans appareil lié).
  Saisir : rien d'abord ; puis cliquer sur l'appareil proposé. Ne pas cliquer « Suivant » (un brouillon serait créé).
  Attendu : « Ou sélectionner dans le parc client : » avec un appareil ; au clic, « Type d'équipement » se remplit.
  Vérification : aucun certificat créé pour cette intervention.

- [x] 2026-12-22 **C2. La pression reste.** Eric : « la pression reste bien ». Vérifié en base : certificat inchangé (dernière modification le 2026-12-03, pression `conforme`, vase `na`). L'enregistrement d'une vraie pression reste à constater sur le prochain certificat rempli.
  Où : `/certificat/6703fb66-8024-4ee8-aed3-dd9e1932ff15?modifier=1` (CERT-2026-01800), étape « Contrôles ».
  Saisir : 1,5 dans « Pression du circuit », puis « N/A » puis « Conforme » sur « Pression conforme ». Passer à « Nettoyage », revenir à « Contrôles ». Ne pas cliquer « Enregistrer les corrections ».
  Attendu : « Pression du circuit » et « Vase d'expansion » n'ont qu'un champ, vide au départ, sans boutons ; 1,5 est toujours là à la fin.
  Vérification : `donnees_entretien` et `updated_at` du certificat inchangés.

- [x] 2026-12-22 **C3. Le texte F-Gaz.** Eric : « C3 ok ».
  Où : même certificat, étape « F-Gaz ».
  Saisir : rien. Fermer l'onglet ensuite.
  Attendu : « Règlement (UE) 2024/573 », seuils de 5 tonnes équivalent CO₂ et de 1 kg pour les HFO.
  Vérification : rien (affichage seul).

- [x] 2026-12-22 **C4. Un ancien certificat avec des valeurs.** Eric : « je lis bien 1,2 et 1,4 ». Vérifié en base : 1.2 et 1.4, certificat inchangé (dernière modification le 2026-09-11).
  Où : `/certificat/40394463-c97d-4468-bfb1-4455b201e5da?modifier=1` (CERT-2026-00745), étape « Contrôles ».
  Saisir : rien. Fermer l'onglet ensuite.
  Attendu : 1,2 dans « Pression du circuit », 1,4 dans « Vase d'expansion ».
  Vérification : valeurs lues en base le 2026-12-22, 1.2 et 1.4.

- [x] 2026-12-22 **C5. La signature du contrat.** Eric : « Oui, les deux ». Vérifié en base : `signed_at` vide.
  Où : `/clients/7a42d6f4-2f3a-4c73-8def-0feec82cf7a5/contrat/signer` (CTR-00938), en bas de page.
  Saisir : rien, ne pas signer.
  Attendu : « Nom du client » et « Signature du client ».
  Vérification : `signed_at` du contrat toujours vide.

- [x] 2026-12-22 **C6. Les signatures du PV de réception.** Capture d'Eric pour la partie technicien, puis « Oui, les deux » pour le reste. Vérifié en base : `pv_reception_path` vide. Anomalie R1, corrigée.
  Où : `/chantiers/f2b0b3a7-b6bc-4360-87cb-3313a6bbdfb8/pv-reception` (CLI-03820), en bas de page.
  Saisir : rien, ne pas signer.
  Attendu : côté technicien, « Nom du technicien » et « Signez ici » ; côté client, « Nom du client », « Signature du client » et « Demandez au client de signer ici ».
  Vérification : `pv_reception_path` du chantier toujours vide.

## Anomalies

- [x] **R1. PV de réception : l'adresse e-mail remplit « Nom du technicien »** (vue par Eric pendant C6, 2026-12-22 ; antérieure à ce lot, code du 2026-04-03).
  Cause : `PvReceptionSign.jsx` lit le nom du compte de connexion, puis l'e-mail à défaut, jamais le nom du profil. À Mayer, un membre sur huit est concerné (Eric), et son profil porte bien un nom.
  Effet : sans correction à la main, l'adresse s'imprime sur le PV remis au client.
  Corrigé par `ac379bca`, en ligne le 2026-12-22, retest C7 validé : le nom du profil d'abord, puis celui du compte ; le champ reste vide à défaut. Lint, tests (2 702) et build passés.

## Retest des corrections

- [x] 2026-12-22 **C7. Le nom du technicien sur le PV (R1).** Eric : « Oui, c'est bon ». Vérifié en base : `pv_reception_path` vide, chantier inchangé (dernière modification le 2026-12-21).
  Où : `/chantiers/f2b0b3a7-b6bc-4360-87cb-3313a6bbdfb8/pv-reception` (CLI-03820), partie « Signature du technicien ».
  Saisir : rien, ne pas signer.
  Attendu : « Nom du technicien » contient le nom d'Eric, pas son adresse e-mail.
  Vérification : `pv_reception_path` du chantier toujours vide.

## Résultat (2026-12-22)

- Sept tests validés sur sept. Une anomalie (R1), corrigée et retestée. Aucune anomalie ouverte.
- Reste à constater en base : la pression enregistrée sur le prochain certificat rempli (C2 a été fait sans enregistrer).
- Non commenté par Eric : le remplissage de « Type d'équipement » au clic sur l'appareil (C1).
