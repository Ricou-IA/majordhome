# Socle IA et notice en SAV — mise en service

> Construit et relu tâche par tâche du 2026-11-28 au 2026-11-29 (commits `e875481f` → `60d83e99`, 27 + 6), puis relu
> en entier. Rien n'est encore appliqué, déployé ni poussé. **Chaque geste ci-dessous se fait sur le oui d'Eric.**
> Plan : `2026-11-28-socle-ia-notice-sav.md`. Spec : `../specs/2026-11-28-socle-ia-notice-sav-design.md`.

## Fait le 2026-11-29

- Étape 1 : harnais vert sur une photo du schéma prise le 2026-11-29 (4 migrations, 4 assertions).
- Étape 2 : `20261130_1` → `_4` appliquées en production et inscrites au registre ; droits constatés par
  `has_function_privilege` / `has_table_privilege` (aucune RPC ni table nouvelle ouverte à `anon` ni à `authenticated`,
  `org_update_settings` toujours ouverte à `authenticated`) ; `permissions-coherence.mjs` : 0 erreur, `anon` : rien.
- Étape 3 : essai annulé par `RAISE` pour un administrateur de Mayer, de Cimaj et de H&E — patch ordinaire passe,
  `modules` renvoyé inchangé passe, ouverture d'un module refusée par la fonction ET par écriture directe, écriture
  sous le rôle `service_role` (chemin de Baikal) acceptée. Rien n'a été conservé.
- Étapes 4 à 7 : copies Deno à jour (seules des fins de ligne bougeaient), secrets présents (`ANTHROPIC_API_KEY`,
  `MDH_HERMES_*`, `MDH_BAIKAL_KEY`, `MDH_CRON_SECRET`) ; `baikal-admin`, `assistant-pieces`, `assistant-pieces-cron`,
  `ia-notice` déployées dans cet ordre (`--use-api`). Contrôle : appel sans jeton → 401 sur les quatre ; `ia-notice` et
  `assistant-pieces` démarrent et répondent depuis leur code (« org_id requis ») ; journaux : démarrages seuls, aucune
  erreur. À constater par Eric : les clés `ia` et `ia_service` dans la console Baikal.
- Étape 8 : `main` poussé (`758c6acc`), déploiement Vercel de production `READY` en ~45 s, servi sur
  `majordhome.vercel.app` (la route `settings/ia` est dans le paquet en ligne). Rien de visible tant que `ia_service`
  est éteint.
- Étape 9 : banc par le relais temporaire `ia-banc-relais` (clé `ANTHROPIC_API_KEY` du serveur, garde `MDH_IMPORT_SECRET`,
  supprimé après usage) : **18/20**, références 11/11, refus justes 20/20, p50 3,5 s, p95 5 s, 0,0017 $ par question
  (`claude-haiku-5-5`, outil `repondre` forcé accepté). Les 2 échecs : page citée pour les bougies du Datura (56 et 50
  au lieu de 52) — attendu signalé incertain, à relire. Attendus toujours non validés par Eric.
- Étape 10 : préparation éprouvée hors base (`scripts/ia/essai-preparation.ts`, même code que l'action `preparer`) sur
  la notice Lodi 10 (56 pages, police décalée, PDF chiffré) : 9 pages à lire par l'image en 3 lots, 35 s, 0,08 $
  (`claude-sonnet-5-5`, bloc PDF et format `=== PAGE n ===` acceptés), aucune page manquante, page 9 (marquage CE)
  transcrite mot pour mot. Reste à voir une vraie préparation en base (`document_textes.qualite`) après l'étape 11.

## Ordre des gestes

1. **Harnais** : rejouer `20261130_1` → `_4` sur une photo récente avec `assert-org-settings-cle-reservee.sql`,
   `assert-socle-ia.sql`, `assert-document-textes-lire.sql`, `assert-assistant-recherche-ia-usage.sql`
   (`assert-assistant-pieces.sql` échouait déjà avant cette branche).
2. **Migrations en prod**, dans l'ordre `_1`, `_2`, `_3`, `_4`, inscrites au registre. Puis :
   `has_function_privilege('anon' | 'authenticated', …)` faux pour les RPC nouvelles et `ia_objet_verifier`,
   `has_table_privilege('anon', …)` faux sur `ia_usages`, `document_textes`, `notice_questions` et les deux vues,
   `node scripts/permissions-coherence.mjs --env .env.local` § 6.
3. **Réglages toujours enregistrables** : un enregistrement dans Réglages par un administrateur de Mayer, de Cimaj et
   de H&E (`org_update_settings` et le trigger `organizations_garde_modules`).
4. `npm run sync:tournee-engine` (diff vide attendu), puis `npm run audit:quality`.
5. **Déployer `baikal-admin`** (sinon `ia` et `ia_service` sont refusés `unknown_module`) ; vérifier que la console
   Baikal affiche les deux clés ET qu'elle peut encore changer un module (le trigger laisse passer le rôle
   `service_role` : à constater sur un vrai changement, la clé `sb_secret` n'ayant jamais été éprouvée).
6. **Déployer `assistant-pieces` et `assistant-pieces-cron`** — seulement après les migrations. Constater qu'une
   recherche web d'une entreprise sans `ia_service` se clôt toujours.
7. **Déployer `ia-notice`** (`verify_jwt = true` ; `ANTHROPIC_API_KEY` déjà posé pour d'autres edges).
8. **Pousser le front** (sans risque : tout est masqué sans `ia_service`).
9. **Banc** : `node scripts/ia/banc-notice.mjs --source local --pdf-dir <notices>` avec `ANTHROPIC_API_KEY` dans
   `.env.local` ; Eric valide d'abord les attendus de `scripts/ia/data/banc-notice.json` (`valide_par_eric`), en
   particulier `elo-vitre` (AX610244 dans la notice, AX610244A dans la nomenclature), les pages des bougies, les
   références de thermostat et de fusible, `datura-absent-wifi` (à reconfirmer en `--source base`).
10. **Une seule notice scannée d'abord** : préparer un document à pages illisibles, lire
    `document_textes.qualite` (`pagesNonTranscrites`, `abandon`, `essais_sans_texte`) avant d'ouvrir plus largement.
11. **Baikal** : `ia` puis `ia_service` pour Mayer. Prévenir les techniciens : la recherche web passe de 10 par
    personne et par jour à environ 40 par mois pour l'entreprise (5 000 crédits / 120 réservés) ; en version simple,
    2 par mois.
12. **Recette navigateur** (skill `recette-navigateur`), puis surveiller `ia_usages` : réservations de plus de
    15 min jamais réglées, `cout_usd` NULL, `code_erreur`.

## Jamais éprouvé avant la mise en service (à regarder aux étapes 9 à 12)

- Appels réels : outil `repondre` forcé sur Haiku 5.5 (repli `auto` prévu), flux du SDK `@anthropic-ai/sdk@1.3.0`
  à l'abandon par délai, bloc PDF et format de transcription `=== PAGE n ===` sur Sonnet 5.5, statut HTTP réel
  d'un PDF refusé.
- `storage.info()` pour l'empreinte d'un document déposé à la main (repli taille + date) — aucun document déposé à
  la main n'existe aujourd'hui.
- Forme de l'erreur de téléchargement du client Storage (404 = fichier introuvable).
- Rendu de la fenêtre « Trouver la pièce ou la panne » et de « Utilisation de l'IA », Échap, lecteur ouvert à la page.
- Tarifs des modèles (relevés le 2026-11-28 dans la table du skill claude-api, cache du 2026-11-03).

## À arbitrer par Eric

- Dotations mensuelles (provisoires : simple 300, IA 5 000) au vu de la consommation de Mayer.
- Le prix affiché d'une question (« ≈ 3 crédits ») est l'estimation ; la réserve réelle est plus haute (≈ 9) et le
  coût réel se situe entre 2 et 9 crédits.

## Petits défauts connus, laissés pour plus tard

Bail de 3 min non rendu sur un texte commun quand la copie d'une entreprise manque ; `lancer` dit
« équipement introuvable » pour une intervention d'une autre organisation ; réservation périmée affichée « En cours » ;
page lisible de moins de 20 caractères envoyée à la lecture par l'image ; possible faux « lisible » sur une langue
proche ; somme du solde non bornée par date (index à prévoir quand le journal grossira) ; pas de garde-fou contre la
dérive de la copie de `consigneQuestion` dans le banc ; règlement échoué après un appel réussi = appel offert (à
surveiller au journal).
