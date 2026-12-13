# Module Mensualisation (paiement de l'entretien par prélèvements GoCardless) — tranche 1 « Adhésion »

Spec : `docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md`.
Plan : `docs/superpowers/plans/2026-12-12-mensualisation-tranche-1-adhesion.md`.

**État : rien n'est appliqué ni déployé.** Migration `20261217_1_mensualisation.sql` non appliquée, edges
`mensualisation` et `gocardless-webhook` non déployées, aucun appel à l'API GoCardless réelle. Voir
« Mise en service » plus bas.

## À quoi ça sert

Un client sous contrat d'entretien reçoit un lien personnel (`/mensualisation/:token`, copié depuis la fiche du
contrat par le bureau). Il y lit l'offre (montant annuel du contrat réparti en mensualités jusqu'à la fin de
l'année), donne son accord, signe un mandat SEPA sur la page hébergée par GoCardless, puis revient sur la page.
Le serveur crée alors l'échéancier chez GoCardless (Instalment Schedule), enregistre les échéances et envoie un
e-mail de confirmation. Chaque événement de paiement reçu de GoCardless est consigné dans Majord'home.

Aucun IBAN, nom de banque ni détail de mandat n'est stocké ni affiché : seulement les identifiants GoCardless et
les états. Montants en centimes entiers partout. Le montant vient toujours de `contracts.amount` relu en base à
l'accord, jamais d'une requête.

## Code

- **Module pur** `src/lib/mensualisation.js` (testé `scripts/mensualisation.test.mjs`) : réglages, validation,
  calcul de l'échéancier, empreinte de l'offre, `offreOuverte`, `effetEvenement`, transitions, messages,
  `vueDeLaPage`. Copié pour Deno par `npm run sync:tournee-engine` (avec `mensualisationEmailTemplates.js`) :
  ne jamais éditer les copies de `supabase/functions/_shared/`.
- **Bureau** : `src/lib/mensualisationLien.js` (état du bouton, copie du lien, testé
  `scripts/mensualisation-lien.test.mjs`), `MensualisationLienBouton.jsx` (fiche client, onglet Contrat),
  `mensualisation.service.js`, réglages `src/apps/artisan/pages/settings/entretiens/mensualisation/`.
- **Page publique** `src/pages/Mensualisation.jsx`.
- **Edges** : `supabase/functions/mensualisation/` (`index.ts`, `commun.ts`, `accepter.ts`, `gardes.js`, testé
  `scripts/mensualisation-edge.test.mjs`), `supabase/functions/gocardless-webhook/` (`requete.ts`, `traiter.ts`),
  partagés `_shared/gocardless.ts` (client API) et `_shared/mensualisationFinaliser.ts` (`finaliser`).

## Modèle de données (schéma `majordhome`, `org_id` = organisation core)

- `contract_mensualisations` : une ligne par adhésion (contrat, année, état, montant figé, nombre d'échéances,
  jour de prélèvement, preuve de l'accord `accord_*`, identifiants `gc_*`, `confirmation_sent_at`,
  `resiliee_*`, et l'incident de programmation `incident_code`, `incident_at`, `incident_notifie_at`). Unique
  partiel `(contract_id, annee)` sur les états vivants (`en_attente_mandat`, `active`, `en_defaut`).
- `mensualisation_echeances` : rang, date prévue, montant, `gc_payment_id` (unique), état, dernier événement.
- `gocardless_events` : journal dédoublonné `UNIQUE (org_id, event_id)`. Écrit et lu par `service_role`
  seulement (aucun GRANT à `authenticated`).
- Vues `public.majordhome_contract_mensualisations` (sans `accord_ip`, `accord_navigateur`, `gc_flow_url`) et
  `public.majordhome_mensualisation_echeances`, `security_invoker`, lecture par les membres de l'organisation.
- **RPC, toutes `service_role` seul** : `mensualisation_contexte`, `mensualisation_accord_enregistrer`,
  `mensualisation_lier_demande`, `mensualisation_activer`, `mensualisation_noter`,
  `mensualisation_rattacher_paiements`, `gocardless_apply_event`. Le front ne fait que lire les vues.
- Harnais : `scripts/migration-rehearsal/assert-mensualisation.sql`.

## États

Mensualisation : `en_attente_mandat` → `active` ⇄ `en_defaut` → `terminee` ; `resiliee` (mandat annulé ou
expiré) ; `abandonnee` (parcours de mandat expiré, ou accord remplacé par un autre).

Échéance (`transitionEcheancePermise` en JS = `majordhome.mensualisation_transition_permise` en SQL, même
table, à modifier des deux côtés) :

| De | Vers |
|---|---|
| `prevue` | `soumise`, `confirmee`, `versee`, `echouee`, `annulee` |
| `soumise` | `confirmee`, `versee`, `echouee`, `annulee` |
| `confirmee` | `versee`, `rejetee`, `echouee` (échec tardif) |
| `versee` | `rejetee`, `echouee` (échec tardif) |
| `echouee` | `soumise`, `confirmee`, `reglee_hors_prelevement` |
| `rejetee` | `reglee_hors_prelevement` |
| `annulee`, `reglee_hors_prelevement` | — |

Une échéance `echouee` ou `rejetee` passe la mensualisation `en_defaut` ; plus aucune ⇒ retour `active` ;
toutes payées ⇒ `terminee`.

**État public `mise_en_place`** (page client) : mandat signé (ligne `active` ou `en_defaut`) mais échéancier pas
encore créé chez GoCardless (`gc_instalment_schedule_id` vide). La page dit que la programmation est en cours ;
une lecture de la page relance `finaliser` une fois. Si GoCardless refuse l'échéancier, `finaliser` note
`incident_code` (`echeancier_refuse`, `date_depassee`, `echeancier_incoherent`) et, pour les deux premiers,
envoie **une** alerte à l'adresse de l'entreprise (objet « Mensualisation : prélèvements non programmés »,
clé d'idempotence `mens-incident-<id>`). Le bouton du bureau affiche alors « Prélèvements non programmés chez
GoCardless (<code>) — à reprendre ». Poser l'échéancier efface l'incident.

## Edges

**`mensualisation`** (`verify_jwt = false`, enveloppe `{ data, error }`) :
- `POST { action: "sign", org_id, contract_id }` + JWT d'un responsable d'équipe ou administrateur : rend
  `{ url, expires_at }` (jeton HMAC `mens.<contract_id>.<exp>.<sig>`, expire à la date limite d'adhésion).
- `GET ?token=` : offre ou état, liste fermée de champs construite par `gardes.js::reponsePublique`.
- `POST { action: "accept", token, nom, accord, empreinte }` : enregistre l'accord, ouvre le parcours de mandat
  GoCardless, rend `{ authorisation_url }`.
- `POST { action: "retour", token }` : `finaliser`, puis même réponse que le GET.

**`gocardless-webhook`** (`verify_jwt = false`) : `…/functions/v1/gocardless-webhook?org=<uuid core>`.
Signature `Webhook-Signature` (HMAC-SHA256 du corps brut) fausse ⇒ 498. Chaque événement passe par
`gocardless_apply_event` (dédoublonné) ; paiement inconnu ⇒ rattachement depuis l'échéancier puis rejeu ;
demande de mandat remplie ⇒ `finaliser`. 200 si tout est appliqué, 500 si une RPC échoue (GoCardless
représente le lot).

## Réglages et secrets

- `settings.mensualisation` (Réglages → Entretiens → Mensualisation) : `enabled`, `annee` (2000-2100),
  `jour_prelevement` (1-28), `delai_premier_prelevement_jours`, `montant_annuel_minimum` (€),
  `date_limite_adhesion` (dans l'année, au plus tard le 10 décembre), `texte_engagement` (`{{ANNEE}}` seule
  variable). Toujours enregistrer l'objet entier.
- `settings.gocardless` : `enabled`, `environment` (`sandbox` | `live`).
- **Coffre (Vault) par organisation** : `gocardless:access_token`, `gocardless:webhook_secret`
  (`org_secret_set` côté administrateur, `org_secret_read` côté edge). Jamais dans `settings`.
- Secrets d'edge : `MDH_MENSUALISATION_SECRET` (32 caractères au moins), `MDH_APP_URL`, `RESEND_API_KEY`.
- Gabarit d'e-mail transactionnel : confirmation de la mensualisation (registre `src/lib/emailsAutomatiques.js`).

## Codes d'erreur

Chaque code a son message dans `MESSAGES_MENSUALISATION` (test par expression régulière dans
`scripts/mensualisation-edge.test.mjs`) : `non_ouvert`, `offre_fermee`, `contrat_inactif`, `montant_absent`,
`sous_le_minimum`, `deja_facture`, `email_manquant`, `deja_mensualise`, `total_invalide`, `date_invalide`,
`hors_annee`, `montant_trop_faible`, `invalid_token`, `signature_mismatch`, `token_expired`,
`secret_non_configure`, `too_many_requests`, `action_inconnue`, `nom_requis`, `accord_requis`, `offre_modifiee`,
`gocardless_indisponible`, `mandat_incomplet`, `echeancier_refuse`, `erreur_interne`.

GoCardless 401 et 403 ne sont pas un refus définitif de l'échéancier (clé à corriger) : `finaliser` rend
`gocardless_indisponible` et journalise le statut HTTP.

## Ce que la tranche 1 ne fait pas

- Pas de bloc de suivi sur la fiche contrat ni de liste de suivi : une ligne d'état sur le bouton seulement.
- Pas d'avis d'incident de paiement au client, pas de pastille sur la carte d'entretien ni chez le technicien.
- Pas de résiliation par le bureau, pas de régularisation d'un impayé (`reglee_hors_prelevement` n'a pas encore
  de geste), pas de ré-adhésion après une résiliation dans l'année (le bouton est fermé).
- Pas de reprise à la main d'un échéancier refusé : l'alerte prévient, la reprise se fait chez GoCardless.
- Facture et comptabilité inchangées (tranche 3, selon la réponse du comptable) : la facture d'entretien part
  pour le montant entier.

## Mise en service (hors exécution du plan — un geste à la fois, sur le oui d'Eric)

1. Eric crée (ou ouvre) son accès à l'**environnement d'essai** GoCardless et y génère une clé d'accès en
   lecture-écriture.
2. Appliquer la migration `20261217_1_mensualisation.sql` ; vérifier les droits par `has_function_privilege` /
   `has_table_privilege`, pas en relisant le texte.
3. Poser le secret d'edge `MDH_MENSUALISATION_SECRET` (32 caractères au moins) ; déployer `mensualisation` et
   `gocardless-webhook` (avec leurs fichiers `../_shared/…`). **Par le MCP, joindre aussi
   `supabase/functions/devis-accord/gardes.js`** à l'edge `mensualisation` (`accepter.ts` en importe
   `ipDuClient`), sinon le déploiement échoue.
4. Dans Réglages → Mensualisation : environnement « Essai », clé d'accès ; créer le point de réception du webhook
   dans GoCardless avec l'adresse affichée, recopier son secret ; activer.
5. Recette en essai, sur un contrat de test : offre, accord, mandat (IBAN d'essai de GoCardless), retour, e-mail,
   échéances en base ; puis, depuis le tableau de bord d'essai, simuler un paiement confirmé, un paiement rejeté,
   un mandat annulé, et lire chaque effet en base.
6. Réponse du comptable sur la facture (cahier § 0) **avant** la première adhésion réelle.
7. Passage en réel : clé et webhook réels, puis une adhésion réelle, celle d'Eric.

## À vérifier en environnement d'essai GoCardless

Points écrits d'après la documentation, jamais constatés sur l'API :

- Hôte de l'adresse du parcours (`authorisation_url`) : `urlParcoursSure` n'accepte que `https` sur
  `gocardless.com` ou un de ses sous-domaines ; vérifier celui que rend l'essai.
- `payments/cancelled` bien émis pour chaque paiement quand un échéancier est annulé.
- Échecs tardifs après `confirmed` (`payments/failed` ou `charged_back` sur un paiement confirmé ou versé).
- Cas où `next_possible_charge_date` du mandat est vide (le contrôle `date_depassee` est alors sauté).
- Délai de la demande de mandat à passer `fulfilled` au retour du client (remplissage asynchrone : la page
  peut afficher « mise en place » puis se compléter au webhook).
- Pré-remplissage avec un nom vide : les clés vides ne sont plus envoyées dans `prefilled_customer`, vérifier
  que le parcours les demande.
- Report de la date de prélèvement un week-end ou jour férié (`charge_date` décalée par rapport à la date prévue :
  le rattachement apparie par date puis par montant).
- Idempotence de `POST /billing_request_flows` (`Idempotency-Key` `flow-<id>`) : rejeu, conflit 409.
