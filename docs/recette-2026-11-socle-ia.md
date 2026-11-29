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

- [ ] **C301. Le bouton apparaît sur l'appareil.**
  Où : Clients → BOYER SYLVIE → onglet Équipements → carte du poêle LODI 10.
  Saisir : rien.
  Attendu : un bouton « Trouver la pièce ou la panne » (et plus « Trouver une pièce »).
  Vérification : rien (affichage seul).

- [ ] **C302. Préparer la notice.**
  Où : clic sur « Trouver la pièce ou la panne » → étage « Demander à la notice ».
  Saisir : « Préparer la notice », puis attendre (la fenêtre avance seule, lot par lot).
  Attendu : une progression, puis la notice prête sans message d'erreur. Compter environ 1 minute.
  Vérification : `document_textes` (statut `pret`, `nb_pages`, `qualite.pagesNonTranscrites`), `ia_usages`
  (usage `preparation_document`, coût réel, aucun `code_erreur`), solde inchangé (texte commun payé par la plateforme).

- [ ] **C303. Une question dont la réponse est dans la notice.**
  Où : même fenêtre, champ « Pièce ou panne recherchée ».
  Saisir : « La vitre est fêlée, quelle pièce commander ? », puis « Demander à la notice ».
  Attendu : en quelques secondes, une réponse qui cite la notice avec une page cliquable et une référence de pièce
  reconnue dans la nomenclature. Cliquer la page ouvre le lecteur à cette page.
  Vérification : `ia_usages` (usage `question_notice` réglé, coût réel), `notice_questions` (question gardée, auteur),
  solde = 5 000 moins le coût, référence présente dans `equipment_model_parts` du modèle.

- [ ] **C304. Une question hors de la notice.**
  Saisir : « Comment connecter le poêle au wifi ? », puis « Demander à la notice ».
  Attendu : la réponse dit que la notice n'en parle pas, sans inventer de pièce ; le bouton « Chercher sur le web »
  apparaît alors.
  Vérification : `ia_usages` (une ligne de plus), `notice_questions` (réponse `rien_trouve`).

- [ ] **C305. L'historique de l'appareil.**
  Où : fermer la fenêtre, la rouvrir sur le même poêle.
  Attendu : les deux questions précédentes et leurs réponses, sans nouvel appel ni nouveau crédit.
  Vérification : `ia_usages` inchangé.

- [ ] **C306. Utilisation de l'IA.**
  Où : Paramètres → Fonctions IA → Utilisation de l'IA.
  Attendu : le solde du mois (5 000 moins ce qui a été consommé), la consommation par usage et par personne, la liste
  des derniers appels avec ton nom.
  Vérification : refaire le calcul depuis `ia_usages` et le comparer aux chiffres affichés.

- [ ] **C307. Recherche sur le web, payée en crédits (facultatif : ≈ 0,60 $).**
  Où : depuis C304, « Chercher sur le web ».
  Saisir : lancer la recherche proposée, attendre la réponse (1 à 3 minutes).
  Attendu : la recherche aboutit comme avant ; le solde baisse du coût réel (≈ 60 crédits), pas des 120 réservés.
  Vérification : `assistant_recherches` (statut final, `ia_usage_id` renseigné), `ia_usages` (usage `recherche_web`
  réglé, coût aux jetons du relais), solde.

- [ ] **C308. Le même bouton dans la fiche SAV.**
  Où : une carte SAV dont l'appareil a un modèle fabricant (fiche SAV → bloc des pièces du modèle).
  Attendu : « Trouver la pièce ou la panne » à la place de « Trouver une pièce ».
  Vérification : rien (affichage seul).

- [-] **C309. Une entreprise sans `ia_service` garde l'ancien bouton.**
  Non testable par Eric sans compte Cimaj ou H&E. Vérifié en base : `ia_service` absent ou faux pour Cimaj et H&E.

## Anomalies

_Aucune pour l'instant._

## Retest des corrections

_Rien pour l'instant._
