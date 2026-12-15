# Module Mensualisation (paiement de l'entretien par prélèvements Stripe) — tranche 1 « Adhésion »

Spec : `docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md` (avenant, **fait autorité**), et
le cahier d'origine du 2026-12-12 (`docs/superpowers/specs/`) pour tout ce que l'avenant ne change pas.
Plans : `docs/superpowers/plans/2026-12-13-mensualisation-passage-stripe.md` (passage à Stripe, ses « Questions
ouvertes » sont à relire par Eric) et le plan d'origine de la tranche 1 (2026-12-12).

**État : rien n'est appliqué ni déployé.** Migration `20261219_1_mensualisation_stripe.sql` (après `20261217_1`, déjà
écrite, qu'on ne modifie jamais) non appliquée ; edges `mensualisation`, `mensualisation-echeances`,
`stripe-mensualisation-webhook` non déployées ; tâche pg_cron non créée ; aucun appel à l'API Stripe réelle. Voir
« Mise en service » plus bas.

## À quoi ça sert

Un client sous contrat d'entretien reçoit un lien personnel (`/mensualisation/:token`, copié depuis la fiche du
contrat par le bureau). Il y lit l'offre (montant annuel du contrat réparti en mensualités jusqu'à la fin de
l'année), donne son accord, signe un mandat SEPA sur une **session Checkout Stripe en mode enregistrement**
(`mode=setup`), puis revient sur la page. Le mandat validé, l'échéancier définitif est écrit en base et un e-mail
de confirmation part. Ensuite, **Majord'home déclenche lui-même chaque prélèvement à sa date** : la tâche planifiée
crée un paiement hors session (PaymentIntent) par échéance. Les événements Stripe font avancer les états.

Aucun IBAN, nom de banque ni détail de mandat n'est stocké ni affiché : seulement des identifiants Stripe et des
états. Montants en centimes entiers partout. Le montant vient toujours de `contracts.amount` relu en base à
l'accord, jamais d'une requête. Aucune société n'est nommée dans ce que voit le client (« notre partenaire de
paiement ») : test dans `scripts/mensualisation.test.mjs`.

## Code

- **Module pur** `src/lib/mensualisation.js` (testé `scripts/mensualisation.test.mjs`) : réglages, validation,
  échéancier (`calculerEcheancier`), empreinte de l'offre, `offreOuverte`, `effetEvenement` et `evenementReduit`
  (événements Stripe), jours ouvrés (`estJourOuvre`, `passageOuvert`), `issuePrelevement`, `descriptionEcheance`,
  transitions, messages, `vueDeLaPage`, `urlParcoursSure`, règles de l'écran Stripe (`cleRestreinteAdmise`,
  `secretWebhookAdmis`, `validerConnexionStripe`, `modeDeLaCle`), liste des prestations (`PRESTATIONS_DEFAUT`),
  règles du récapitulatif (`motifIncident`, `classerIncidents`, `objetRecap`, `heureRecapOuverte`). Copié pour Deno par `npm run sync:tournee-engine`
  avec `mensualisationEmailTemplates.js` et `datesFr.js` (jours fériés) : ne jamais éditer les copies de
  `supabase/functions/_shared/`.
- **Bureau** : `src/lib/mensualisationLien.js` (état du bouton, copie du lien, testé
  `scripts/mensualisation-lien.test.mjs`), `MensualisationLienBouton.jsx` (fiche client, onglet Contrat),
  `mensualisation.service.js`, `useMensualisation.js` ; réglages `settings/entretiens/MensualisationTab.jsx` et
  `settings/entretiens/mensualisation/` (`ConnexionStripe.jsx`, `ChampSecret.jsx`, `OffreMensualisation.jsx`,
  `TexteEngagement.jsx`), secrets par `stripeSecrets.service.js` / `useStripeSecrets.js`.
- **Page publique** `src/pages/Mensualisation.jsx` (offre, remerciement, suivi), bâtie sur les blocs de
  `src/pages/public/pageUi.jsx` (`PageMontant`, `PageListeCochee`, `PageEtapesNumerotees`, `PageDepliable`,
  `PageSection`, `PageReleve`). Le chemin `/mensualisation/` est dispensé de la réduction d'échelle de l'écran
  (`src/lib/echelleEcran.js`, comme `/pv/`, `/accord/` et `/rdv/`), pour garder des cibles de 44 px sur ordinateur.
  Le contenu de la page vient de `vueDeLaPage` (module pur), qui reprend `prestations` des réglages.
- **Contrat en PDF** `supabase/functions/_shared/mensualisationContratPdf.ts` (voir « Contrat en PDF »).
- **Récapitulatif hebdomadaire** `supabase/functions/mensualisation-echeances/recap.ts` (voir « Récapitulatif
  hebdomadaire des incidents »), règles pures `motifIncident`, `classerIncidents`, `objetRecap`,
  `heureRecapOuverte` du module pur.
- **Edges** (règles pures testées sous Node par `scripts/mensualisation-edge.test.mjs`, le reste sous Deno) :
  - `supabase/functions/mensualisation/` : `index.ts` (aiguillage, `sign`), `accepter.ts` (`accept`), `lire.ts`
    (GET et `retour`), `commun.ts`, `gardes.js` ; tests Deno `actions.test.ts` ;
  - `supabase/functions/mensualisation-echeances/` : `index.ts` (branchement), `passage.ts` (toute la logique),
    tests `passage.test.ts` ;
  - `supabase/functions/stripe-mensualisation-webhook/` : `index.ts`, `requete.ts` (HTTP, signature), `traiter.ts`
    (effets), tests `index.test.ts` ;
  - partagés `_shared/stripe.ts` (client HTTP Stripe sans SDK, signature du webhook, tests `stripe.test.ts`) et
    `_shared/mensualisationFinaliser.ts` (`finaliser`, tests `mensualisationFinaliser.test.ts`).

## Client Stripe (`_shared/stripe.ts`)

`fetch` vers `https://api.stripe.com`, corps `application/x-www-form-urlencoded`, en-tête
`Stripe-Version: 2026-09-30.endive` fixé dans le code, délai 20 s. Aucune méthode ne lève : tout échec revient en
`{ ok: false, status, code, type, message, paymentIntentId, param }` (`param` : paramètre en cause selon Stripe, ou
null), la clé purgée de tout message.
- **Un POST sans clé d'idempotence est refusé** avant tout appel. Clés : `mens-client-<id mensualisation>`,
  `mens-session-<id mensualisation>` (et une seule seconde tentative `mens-session-<id>-b` si le client Stripe
  repris a été supprimé : `resource_missing` dont le `param` n'est pas `payment_method_configuration` ; une
  configuration introuvable est un défaut de réglage, refusé sans créer de client), `mens-echeance-<id échéance>`.
- Jamais `payment_method_types` : toujours `payment_method_configuration` (`pmc_…`).
- **Adresse de session acceptée seulement en `https` sur `stripe.com` ou un sous-domaine.**
- **Corps vide sur une réponse 2xx = panne réessayable** (jamais un succès supposé).
- Clé restreinte lue au coffre (`stripe:restricted_key`) ; son mode (`rk_test_` / `rk_live_`) doit être celui de
  `settings.stripe.mode`, sinon le client n'est pas construit.
- `signatureStripeValide` : HMAC-SHA256 hexadécimal de `<t>.<corps brut>`, plusieurs `v1` admis, tolérance 300 s,
  comparaison en temps constant.

## Modèle de données (schéma `majordhome`, `org_id` = organisation core)

- `contract_mensualisations` : une ligne par adhésion (contrat, année, état, montant figé, nombre d'échéances,
  jour de prélèvement, preuve de l'accord `accord_*`, `confirmation_sent_at`, `resiliee_*`) et les identifiants
  Stripe `stripe_customer_id`, `stripe_session_id`, `stripe_session_url`, `stripe_session_expires_at`,
  `stripe_setup_intent_id`, `stripe_payment_method_id`, `stripe_mandate_id`, `stripe_livemode` (mode de la
  session : une ligne d'essai n'est jamais prélevée en réel). Unique partiel `(contract_id, annee)` sur les états
  vivants (`en_attente_mandat`, `active`, `en_defaut`).
- `mensualisation_echeances` : rang, date prévue, montant, `stripe_payment_intent_id` (unique), état,
  `dernier_evenement_at`, `derniere_cause`, bail `prise_at` / `tentatives`, repères `alerte_retard_at`,
  `alerte_blocage_at`, `alerte_contrat_clos_at`, `alerte_soumise_at` (de simples marques posées une fois, aucun e-mail ne part ;
  le bureau est prévenu par le récapitulatif du lundi).
- `stripe_events` (ex-table de l'ancien prestataire, renommée) : journal dédoublonné `UNIQUE (org_id, event_id)`,
  **forme réduite seulement** (`evenementReduit` : liste fermée, aucune donnée du client). Écrit et lu par
  `service_role` seulement (aucun GRANT à `authenticated`).
- Vues `public.majordhome_contract_mensualisations` (sans `accord_ip`, `accord_navigateur`, `stripe_session_url`)
  et `public.majordhome_mensualisation_echeances`, `security_invoker`, lecture par les membres de l'organisation.
- **Les 9 RPC, toutes `service_role` seul** (`REVOKE … FROM PUBLIC, anon, authenticated`) :
  - `mensualisation_contexte` (contrat, client, réglages, ligne vivante, `stripe_customer_connu`) ;
  - `mensualisation_accord_enregistrer` (accord sous verrou, montant revérifié ; reprise rend `session_url`) ;
  - `mensualisation_lier_session` (session d'une ligne en attente ; une autre session ⇒ `deja_liee`) ;
  - `mensualisation_activer` (échéancier définitif, ligne `active` ; idempotente ; client Stripe différent de la
    session ⇒ `client_different` ; **peut rendre `setup_intent_deja_pose`** : un SetupIntent noté n'est jamais
    remplacé) ;
  - `mensualisation_noter` (`confirmation_sent_at`, `stripe_setup_intent_id` posé une fois) ;
  - `mensualisation_echeances_prendre(date, integer, uuid[])` : prend **une** échéance due, atomiquement (bail de
    30 minutes, `tentatives + 1`, `SKIP LOCKED`), d'une mensualisation active ou en défaut au mandat complet, **d'un
    contrat `active`** (un contrat annulé, archivé ou revenu en attente n'est plus prélevé), d'une organisation où
    Stripe est activé et dans le mode de la session ; plus de 10 jours de retard ⇒ jamais prise ; **une date passée
    au-delà du jour de Paris + 1 est refusée** (`parametres_invalides`, rien n'est pris) ; le troisième paramètre
    liste les **organisations à exclure** (coupe-circuit de l'edge) ;
  - `mensualisation_echeance_noter` (issue d'un prélèvement ou d'un repère : `soumise`, `echouee`, `panne`,
    `alerte_retard`, `alerte_blocage`, `alerte_contrat_clos`, `alerte_soumise` ; autre paiement déjà posé ⇒ `paiement_different` ; **peut rendre l'effet
    `echeance_plus_prevue`** quand l'échéance a été close entre la prise et la note : le paiement est posé, l'état
    ne bouge pas, l'edge le relève « paiement à vérifier », repris par le récapitulatif du lundi) ;
  - `mensualisation_echeances_a_signaler` (pas encore signalées, motifs : `retard` ⩾ 3 jours, `blocage` > 10 jours,
    `contrat_clos` pour une échéance due d'un contrat qui n'est plus actif, `soumise_sans_issue` pour un prélèvement
    `soumise` sans événement depuis plus de 14 jours de Paris, seuil écrit dans la fonction ; ce dernier motif ne
    dépend ni de l'interrupteur ni du mode) ;
  - `stripe_apply_event` (consigne et applique un événement dans l'organisation du point de réception ; **un
    événement plus ancien que le dernier appliqué sur l'échéance, ou sans date alors qu'une date est notée, est
    refusé** : `transition_refusee`).
- Migration : **garde de tête** (les trois tables doivent être vides, contrôlées sous verrou `ACCESS EXCLUSIVE`
  tenu jusqu'au `COMMIT`), aucun `DROP TABLE`, retour arrière écrit en en-tête.
- Tâche pg_cron `mensualisation-echeances` : `*/10 5-7 * * 1-5` (UTC), n'appelle l'edge (secret `mdh_cron_secret`
  du coffre) que s'il existe une échéance due, non bloquée, d'une organisation active dans le bon mode (contrat
  actif, ou contrat clos pas encore signalé), ou une échéance soumise sans nouvelle depuis plus de 14 jours pas
  encore signalée.
- **Appliquer la migration en une seule transaction** (`psql --single-transaction`, ou l'outil de migration qui le
  fait) : comme les autres migrations du dépôt, elle n'écrit pas elle-même `BEGIN` / `COMMIT`, et sa garde de tête
  tient son verrou jusqu'à la fin de la transaction qui l'enveloppe.
- Harnais : `scripts/migration-rehearsal/assert-mensualisation.sql` (les deux migrations à la suite).

## États

Mensualisation : `en_attente_mandat` → `active` ⇄ `en_defaut` → `terminee` ; `resiliee` (mandat devenu inactif) ;
`abandonnee` (session expirée, ou accord remplacé par un autre).

Échéance (`transitionEcheancePermise` en JS = `majordhome.mensualisation_transition_permise` en SQL, même table, à
modifier des deux côtés, et le harnais) — **table inchangée** :

| De | Vers |
|---|---|
| `prevue` | `soumise`, `confirmee`, `versee`, `echouee`, `annulee` |
| `soumise` | `confirmee`, `versee`, `echouee`, `annulee` |
| `confirmee` | `versee`, `rejetee`, `echouee` (échec tardif) |
| `versee` | `rejetee`, `echouee` (échec tardif) |
| `echouee` | `soumise`, `confirmee`, `reglee_hors_prelevement` |
| `rejetee` | `reglee_hors_prelevement` |
| `annulee`, `reglee_hors_prelevement` | — |

**`versee` n'a plus d'événement entrant** : Stripe ne rattache pas un versement à une échéance sans lire les
virements ; l'état reste dans la liste. Une échéance `echouee` ou `rejetee` passe la mensualisation `en_defaut` ;
plus aucune ⇒ retour `active` ; toutes payées ⇒ `terminee`.

**État public `mise_en_place`** (page client) : session complète mais SetupIntent encore en cours de validation
(`processing`) : la ligne reste `en_attente_mandat` avec `stripe_setup_intent_id` noté. La page dit que
l'autorisation est en cours de validation (jamais « C'est noté ») : **l'edge publique répond 200 avec l'état
`mise_en_place`** (ce n'est pas une erreur pour le client), **le webhook répond 500** (`mandat_en_cours`) pour que
Stripe rejoue l'événement jusqu'à la validation.

## `finaliser` (`_shared/mensualisationFinaliser.ts`)

Appelée par le webhook (`checkout.session.completed`) **et** par la page (GET, `retour`, et `accept` d'une ligne
déjà liée) ; idempotente, chaque étape relit la base. Session relue chez Stripe (non complète ⇒ `mandat_incomplet`,
rien n'est écrit), SetupIntent (`processing` ⇒ noté, `mandat_en_cours`), moyen de paiement SEPA exigé, mandat actif
exigé ; échéancier définitif (adhésion = jour de Paris de l'accord, première date = jour de Paris de l'activation +
`delai_premier_prelevement_jours`) ; `mensualisation_activer` ; e-mail de confirmation (clé Resend
`mens-confirmation-<id>`), noté seulement s'il est parti.

Rend `{ ok, etat, code? }` et, selon le cas :
- `confirmation_envoyee` (ligne active ou en défaut) : `false` ⇒ l'e-mail repartira au prochain appel ;
- `confirmation_possible: false` : le client n'a aucune adresse, rejouer n'y changerait rien ;
- `durable: true` : refus qui ne changera jamais (ligne sans suite, session d'un autre mode, d'une autre
  mensualisation ou d'un autre client, moyen de paiement autre que SEPA) ;
- `session_statut` (avec `mandat_incomplet`) : statut de la session chez Stripe (`open`, `expired`, `complete`).

Codes : `mandat_incomplet`, `mandat_en_cours`, `stripe_indisponible`, `erreur_interne` (vrai motif au journal :
identifiants et codes seulement).

## Edges

**`mensualisation`** (`verify_jwt = false`, enveloppe `{ data, error }`) :
- `POST { action: "sign", org_id, contract_id }` + JWT d'un responsable d'équipe ou administrateur, organisation
  avec `settings.stripe.enabled` : rend `{ url, expires_at }` (jeton HMAC `mens.<contract_id>.<exp>.<sig>`, expire
  à la fin du jour de Paris de la date limite d'adhésion).
- `GET ?token=` : offre ou état, liste fermée de champs (`gardes.js::reponsePublique`, aucun identifiant Stripe).
  **Si une session est liée à une ligne en attente, ou si la confirmation d'une ligne active n'est pas partie
  (`finaliserARejouer`), `finaliser` est relancée une fois**, puis la base est relue (`lire.ts`).
- `POST { action: "accept", token, nom, accord, empreinte }` : offre recalculée, empreinte comparée
  (`offre_modifiee`), accord enregistré, client Stripe retrouvé (`stripe_customer_connu`, même mode) ou créé,
  session Checkout `mode=setup`, `currency=eur`, `success_url` = `<APP_URL>/mensualisation/<jeton>?retour=1`,
  `cancel_url` = la page ; rend `{ mandat_url }`. **Avant tout nouvel accord, une ligne en attente dont la session
  est liée est d'abord vérifiée chez Stripe par `finaliser`** : signée ⇒ l'état (forme du GET), jamais un second
  mandat ; une nouvelle adhésion ne suit que si la session est `open` ou `expired`. Même accord rejoué avec une
  session ouverte ⇒ la même adresse (si elle est sûre et du mode actuel).
- `POST { action: "retour", token }` : `finaliser` (relance aussi une confirmation non partie), puis même réponse
  que le GET.
- `POST { action: "contrat_pdf", token }` : rend le contrat de mensualisation en PDF (`application/pdf`, en pièce
  jointe, nom `Contrat-mensualisation-<numéro>.pdf`), seulement quand le mandat est actif (ligne `active`,
  `en_defaut` ou `terminee`) ; sinon 409 `contrat_indisponible`. Le bouton « Télécharger mon contrat de
  mensualisation » de la page de suivi l'appelle.
- Statuts : 409 (`offre_modifiee`, `deja_mensualise`, `mandat_incomplet`, `contrat_indisponible`), 429, 502 (`stripe_indisponible`), 500
  (`erreur_interne`, `secret_non_configure`), 400 sinon.

**`mensualisation-echeances`** (`verify_jwt = false`, `Authorization: Bearer <MDH_CRON_SECRET>`, POST seul) :
corps `{}` ou `{ "force": true }` (passage), ou `{ "action": "recap" }` / `{ "action": "recap", "force": true }`
(récapitulatif hebdomadaire) ; toute autre action ⇒ 400. Le passage rend 200 `{ ok, ouvert, prises, soumises,
echouees, pannes, signalees, ecartees, arret }`, 500 si une RPC a échoué, 401 sans le secret. Le récapitulatif rend
`{ ok, ouvert, organisations, envoyes, sans_incident, sans_destinataire, erreurs }`. Détail aux paragraphes suivants.
Capacité : le passage n'agit qu'à 7 h et 8 h de Paris, soit 12 passages par matin ouvré ; chacun prend 100
échéances au plus dans un budget de 80 s, appels Stripe en série : compter **de l'ordre de 600 échéances par
matin**. Au-delà, le reste part le jour ouvré suivant (jusqu'à 10 jours de retard).

**`stripe-mensualisation-webhook`** (`verify_jwt = false`) : `…/functions/v1/stripe-mensualisation-webhook?org=<uuid
core>`, une adresse par organisation ; l'organisation vient **toujours** de l'adresse. Ordre : corps brut lu en
premier (plafond 256 Ko), organisation, secret du coffre, signature, `JSON.parse` du corps brut. Réponses :
- GET / HEAD ⇒ 200 ; autre méthode ⇒ 405 ; **corps > 256 Ko ⇒ 413** ; `org` invalide, signature fausse ou corps
  illisible ⇒ 400 ; coffre illisible ou secret absent ⇒ 500 ;
- **Stripe coupé (`settings.stripe.enabled` faux) n'arrête pas la réception** : la signature est toujours vérifiée
  et les événements des échéances et des mensualisations existantes sont appliqués (succès, échecs, litiges, mandats
  révoqués : l'issue d'un prélèvement déjà parti n'est jamais perdue). Seule la finalisation d'un nouveau mandat est
  refusée : `finaliser` rend `stripe_indisponible`, les réglages relus disent coupé ⇒ 200, journalisé
  (`stripe_desactive`), la ligne reste en attente. Plus de 503 ;
- événement appliqué ⇒ 200 `{ ok, effet }` ; écriture en échec ⇒ 500 (Stripe rejoue) ;
- `checkout.session.completed` : **`mandat_en_cours` ⇒ 500** (rejoué jusqu'à la validation) ; `mandat_incomplet`
  ⇒ 200 ; **refus durable ⇒ 200 journalisé** « à examiner » (sinon trois jours de 500 feraient désactiver le point
  de réception) ; confirmation non partie ⇒ 500, sauf client sans adresse ⇒ 200.

Effets (`effetEvenement`, puis `stripe_apply_event`). **Un événement s'applique à une ligne de SON mode** (son
`livemode` = `stripe_livemode` de la ligne), jamais selon le mode actuel de l'organisation : une ligne réelle reçoit
ses événements réels même si l'organisation est repassée en Essai, et inversement. **Limite** : le coffre ne garde
qu'UN secret de point de réception par organisation, et Stripe signe chaque mode avec un secret différent ; dès qu'on
enregistre le secret de l'autre mode, les événements du premier sont refusés (400 `signature_invalide`) puis perdus au
bout d'environ trois jours. Ne jamais repasser en Essai ni changer de secret tant qu'il reste des adhésions réelles en
cours — à verrouiller dans le code avant le mode réel. Un événement qui ne correspond à
aucune ligne de ce mode, ou sans les métadonnées de la mensualisation (webshop, Pennylane), est consigné
« étranger », sans effet, 200 :

| Événement | Effet |
|---|---|
| `checkout.session.completed` (mode setup, métadonnée `mensualisation_id`) | `finaliser` |
| `checkout.session.expired` | ligne en attente ⇒ `abandonnee` |
| `payment_intent.processing` | échéance `soumise` |
| `payment_intent.succeeded` | échéance `confirmee` |
| `payment_intent.payment_failed` | échéance `echouee`, cause notée ⇒ `en_defaut` |
| `payment_intent.canceled` | échéance `annulee` |
| `charge.dispute.created` | échéance `rejetee` ⇒ `en_defaut` |
| `mandate.updated` statut `inactive` | mensualisation `resiliee` (motif « mandat »), échéances prévues annulées |

## Prélèvement d'une échéance (`mensualisation-echeances/passage.ts`)

Seule partie du système qui crée un prélèvement. Dans le doute, l'échéance est rendue (« panne ») pour un passage
suivant, avec la même clé d'idempotence.

1. **Horaire** : n'agit qu'un jour ouvré de Paris (samedi, dimanche, férié ⇒ jour ouvré suivant), à 7 h ou 8 h de
   Paris. **`force`** ignore l'horaire ; un jour non ouvré, il ne vaut **que pour le mode essai** (une organisation
   en mode réel est écartée).
2. **Prise** une par une (`mensualisation_echeances_prendre`) : bail de 30 minutes, 100 échéances au plus, **budget
   de 80 s** par passage.
3. Client Stripe de l'organisation (lu une fois) et mode de la mensualisation égal à celui de la clé ; sinon panne et
   l'organisation est écartée pour le passage.
4. **Échéance déjà prise une fois (`tentatives ≠ 1`)** : les paiements du client (créés depuis 5 jours avant la date
   prévue) sont relus chez Stripe **avant toute création** (Stripe oublie la clé d'idempotence au bout d'environ
   24 h) ; celui qui porte la métadonnée de l'échéance est rattaché ; liste en échec, incomplète ou ambiguë ⇒
   panne, jamais de création à l'aveugle.
5. **L'échéance et sa mensualisation sont relues juste avant de créer le paiement** (toujours prévue, mensualisation
   active ou en défaut).
6. PaymentIntent hors session : `customer`, `payment_method`, `mandate`, `off_session=true`, `confirm=true`,
   `currency=eur`, `payment_method_configuration`, `automatic_payment_methods[enabled]=true` et
   `[allow_redirects]=never`, description « Entretien <année> — échéance <rang>/<N> — contrat <numéro> »,
   métadonnées `org_id`, `mensualisation_id`, `echeance_id`, clé `mens-echeance-<id>`.
7. **Issue** (`mensualisation_echeance_noter`) : `processing` / `succeeded` ⇒ `soumise` ; seul un 402 portant un
   paiement est un refus ⇒ `echouee` avec la cause ; tout le reste (réseau, délai, 5xx, 429, 409, réponse invalide)
   ⇒ panne, l'échéance reste `prevue`, le bail court, elle revient au passage suivant. Une note qui révèle une
   échéance ou une mensualisation close entre-temps (`echeance_plus_prevue`) ⇒ paiement journalisé et relevé
   « paiement à vérifier » sur l'échéance (`paiement_a_verifier_at`), repris par le récapitulatif hebdomadaire.
8. **Coupe-circuit par organisation** : une cause de configuration (Stripe non configuré, mode différent) écarte
   l'organisation tout de suite ; **3 pannes incertaines d'affilée** l'écartent pour le passage (les autres
   organisations continuent). Un refus net ou un succès remet le compteur à zéro.
9. **Signalements** (dans le budget) : retard de 3 jours, puis blocage au-delà de 10 jours (l'échéance n'est
   alors plus jamais prélevée toute seule) ; **contrat clos** (« contrat clos : prélèvement suspendu ») ;
   **prélèvement envoyé sans nouvelle depuis plus de 14 jours**. Le passage **n'envoie plus aucun e-mail** : il
   pose seulement la colonne `alerte_*_at` de l'échéance (`alerte_retard`, `alerte_blocage`, `alerte_contrat_clos`,
   `alerte_soumise`), une fois, pour que la tâche planifiée n'appelle plus l'edge pour elle ; le compte est au
   bilan (`signalees`). Ces signaux, comme le paiement parti sur une échéance close, sont repris par le
   récapitulatif hebdomadaire (paragraphe suivant), qui est la seule source d'e-mail au bureau.
10. **Juste avant la création**, la relecture vérifie aussi que le contrat est toujours `active`.

Le paiement de la dernière échéance (mensualisation passée `terminee` à la note) n'est pas un « paiement
inattendu ».

## Récapitulatif hebdomadaire des incidents (`mensualisation-echeances/recap.ts`)

Décision d'Eric (2026-12-14) : **un seul e-mail par semaine** au bureau, qui remplace tout e-mail par incident ou par
passage. Il part le **lundi à 7 h de Paris**, à l'adresse de réponse de l'organisation (à défaut, son adresse de
contact), par le gabarit `mensualisation_incident`. Aucun e-mail les semaines sans incident.

- **Planification** : tâche pg_cron `mensualisation-recap-hebdo`, `0 5,6 * * 1` (UTC), créée par la migration
  `20261223_2`. 7 h de Paris tombe à 6 h UTC en hiver et à 5 h UTC en été : la tâche tire aux deux heures, l'edge
  (`heureRecapOuverte`) n'envoie que s'il est lundi 7 h à Paris. Même adresse et même secret du coffre que la tâche
  `mensualisation-echeances`. Corps de l'appel : `{ "action": "recap" }`.
- **Lecture** : pour chaque organisation qui a au moins une mensualisation (`public.mensualisation_organisations()`),
  **interrupteur Stripe coupé ou non** : des prélèvements déjà partis peuvent encore être refusés, contestés ou rester
  sans nouvelle. Une organisation sans incident ne reçoit rien (`mensualisation_incidents` rend `[]`). La fonction
  `public.mensualisation_incidents(p_org_id)` rend une ligne par incident, dans le mode réglé de l'organisation (sauf « sans nouvelle »), âgé de moins de
  180 jours. Elle ne rend aucun code du prestataire de paiement.
- **Trois sections**, dans cet ordre, l'e-mail partant dès qu'une est non vide : « À vérifier » (prélèvement en
  double, sans nouvelle de la banque, paiement à vérifier : une vérification chez le prestataire), « Nouveaux cette
  semaine » (incident né depuis 7 jours au plus), « Toujours ouverts ». 50 lignes au plus par section, puis « et N
  autres ». Objet du type « Mensualisation : 1 point à vérifier, 2 incidents cette semaine, 1 toujours ouvert ».
- **Motifs en clair**, jamais un code technique : Paiement à vérifier, Contesté par le client, Prélèvement refusé,
  Sans nouvelle de la banque, Prélèvement en double, Mandat retiré (seulement s'il reste un montant dû), Contrat
  clos, En retard.
- **Idempotence** : clé Resend `mens-recap-<org>-<semaine ISO>`, un second appel de la même semaine ne renvoie rien.
  `force` (essai à la main) ignore l'heure et ajoute à la clé `-force-<minute>` : un essai peut repartir sans jamais
  doubler l'e-mail normal de la semaine.
- **Journal** : une ligne `majordhome_mailing_logs` par envoi (`campaign_name` = `mensualisation_incident`,
  `status` `sent` ou `failed`), sans client ni prospect : il faut la migration `20261225_1`, sans laquelle la ligne est
  refusée et l'envoi ne laisse pas de trace (recette, R4). Sans adresse à prévenir : `recap_sans_destinataire` au journal de l'edge et compte
  `sans_destinataire` au bilan ; clé Resend, expéditeur ou gabarit absent : `recap_non_configure`.
- **Paiement à vérifier** : quand le passage relève un prélèvement parti sur une échéance close, il note la date et la
  référence du paiement (`paiement_a_verifier_at`, `paiement_a_verifier_ref`, par
  `mensualisation_echeance_paiement_a_verifier`, qui ne pose qu'une fois). La référence n'est jamais écrite dans un
  e-mail. La ligne reste dans le récapitulatif 35 jours.

## Contrat en PDF (`_shared/mensualisationContratPdf.ts`)

Le client reçoit le contrat qu'il a accepté, de deux façons : **en pièce jointe de l'e-mail de confirmation**
(`finaliser`, `contratEnPieceJointe`), et **en téléchargement sur la page de suivi** (action `contrat_pdf`). Contenu :
l'entreprise (nom, téléphone, adresse), « Contrat de mensualisation <année> », client, numéro de contrat,
équipements, mois de la visite annuelle (`contrat.maintenance_month`, migration `20261223_1`), montant annuel,
« Ce qui est compris » (la liste des réglages ou celle par défaut), échéancier, texte d'engagement (**celui que le
client a accepté**, `accord_texte` de la ligne, rendu par `mensualisation_contexte` ; à défaut, celui des réglages), la phrase sur les
pièces, et « Accord donné par <nom> le <date> à <heure> » avec la référence du mandat. Police standard, aucun IBAN,
aucune donnée bancaire, aucun nom de prestataire de paiement. Le document est déterministe : le même contrat donne le
même fichier, ce qui garde l'envoi idempotent.

**Présentation : celle du devis** (`DevisPDF.jsx`, recette A7, Eric 2026-12-15), redessinée à la main dans le
générateur (react-pdf ne tourne pas dans une edge ; une mesure qui change sur le devis se reporte ici) : titre
« Contrat de mensualisation » à la couleur de l'entreprise (`accent_color`, gris neutre à défaut), année et numéro
dessous ; à droite le logo (`logo_url`), le nom, l'adresse, le téléphone et l'e-mail ; cadres gris « Prestataire »
(avec SIRET et TVA) et « Client » ; cadre « Objet » ; tableau à en-tête coloré (contrat et équipements, visite
annuelle, montant annuel) ; blocs gris « Ce qui est compris » et « Votre engagement » à gauche, échéancier à droite
(tout à la suite, en pleine largeur et sur plusieurs pages, si cela ne tient pas côte à côte) ; cadre « Accord donné
par … » à droite ; pied de page légal sur chaque page (nom, adresse, SIRET, TVA, forme, capital, RCS).
- **Mentions** : `siret`, `tva_intra`, `legal_form`, `capital`, `rcs` viennent des réglages de l'organisation, rendus
  par `mensualisation_contexte` depuis la migration `20261224_1_mensualisation_contexte_mentions.sql`. Absents, le
  contrat sort sans eux.
- **Logo** : lu à chaque génération par `chargerLogo` (https seulement, 4 s et 1,5 Mo au plus, PNG ou JPEG). Injoignable
  ou illisible : le contrat sort sans logo. Le fichier reste le même tant que le logo ne change pas ; un logo qui
  change ou ne répond plus entre deux générations change les octets (le premier envoi, lui, est déjà parti). Un logo
  lourd alourdit d'autant la pièce jointe (celui de Mayer Énergie, 2000 × 1000 : environ 450 Ko).

Si la génération échoue, l'e-mail part sans pièce jointe (le
téléchargement reste possible). La phrase « Votre contrat de mensualisation est joint à cet e-mail. » de l'e-mail
de confirmation est portée par le repère `{{PHRASE_CONTRAT}}` : remplie quand le PDF est en pièce jointe, vide (et son
paragraphe retiré) sinon. Un texte enregistré avant ce repère perd lui aussi son paragraphe « contrat joint » quand le
PDF n'a pas pu être joint.

Le retard se compte en jours calendaires depuis `date_prevue`.

## Réglages et secrets

- `settings.mensualisation` (Réglages → Entretiens → Mensualisation, bloc « Offre ») : `enabled`, `annee`
  (2000-2100), `jour_prelevement` (1-28), `delai_premier_prelevement_jours` (0-14 ; une valeur plus grande écrite à
  la main est ramenée à 14), `montant_annuel_minimum` (€),
  `date_limite_adhesion` (dans l'année, au plus tard le 10 décembre), `texte_engagement` (`{{ANNEE}}` seule
  variable), `prestations` (liste de textes, une par ligne de l'écran, 10 au plus, 120 caractères chacun ; clé
  absente, jamais enregistrée : la liste de départ `PRESTATIONS_DEFAUT`, que l'écran affiche dans le champ ; liste
  enregistrée, même vide : montrée telle quelle sur la page de l'offre et dans le contrat PDF, sans repli, une liste
  vide retirant la rubrique). Toujours enregistrer l'objet entier (`org_update_settings` fusionne au niveau 1).
- `settings.stripe` (bloc « Connexion Stripe ») : `enabled`, `mode` (`test` | `live`),
  `payment_method_configuration` (`pmc_…`), **`secrets_mode`** (mode de la dernière clé restreinte enregistrée, lu
  sur son préfixe) et **`webhook_secret_mode`** (mode enregistré au moment où le secret du webhook l'a été), tous
  deux non secrets et ignorés des edges. Règles de l'écran :
  - la clé et le secret ne s'enregistrent que pour le mode déjà enregistré ; une clé `sk_` est refusée, une clé
    `rk_` d'un autre mode aussi ;
  - **changer de mode décoche l'activation et efface l'identifiant `pmc_…`** (chaque mode a sa configuration) ;
    on n'active que si `secrets_mode`, `webhook_secret_mode` et `mode` concordent et que la configuration est
    renseignée ; un secret du webhook enregistré avant cette règle (mode inconnu) est à enregistrer de nouveau ; on
    peut toujours couper ;
  - **pas d'activation en mode réel tant qu'il reste des adhésions d'essai en cours** (lignes `stripe_livemode`
    faux en attente, actives ou en défaut, comptées par `mensualisationService.compterAdhesionsEssai` sur la vue) :
    « Des adhésions d’essai existent encore : retirez-les avant de passer en mode réel. » ; compte illisible ou en
    chargement ⇒ refusé aussi ;
  - **activer en mode réel demande une confirmation** (« Activer les prélèvements réels ») ;
  - l'écran affiche l'adresse du point de réception à copier et **la liste des huit événements à cocher chez
    Stripe**.
- **Coffre (Vault) par organisation** : `stripe:restricted_key` (clé restreinte `rk_test_…` / `rk_live_…`, droits de
  l'avenant § 6), `stripe:webhook_secret` (`whsec_…`) ; `org_secret_set` côté administrateur, `org_secret_read` côté
  edge. Jamais dans `settings`, jamais au journal, jamais réaffichés, même en partie.
- Secrets d'edge : `MDH_MENSUALISATION_SECRET` (32 caractères au moins), `MDH_CRON_SECRET`, `MDH_APP_URL`,
  `RESEND_API_KEY` ; coffre de la base : `mdh_cron_secret` (appel de pg_cron).
- Gabarits d'e-mail (registre `src/lib/emailsAutomatiques.js`) : `mensualisation_confirmation` (client, avec le
  contrat en pièce jointe), `mensualisation_incident` (bureau : le récapitulatif hebdomadaire).

## Codes d'erreur

Chaque code a son message dans `MESSAGES_MENSUALISATION` (tests dans `scripts/mensualisation.test.mjs` et
`scripts/mensualisation-edge.test.mjs`, qui lit les codes dans le source des edges) : `non_ouvert`, `offre_fermee`,
`contrat_inactif`, `montant_absent`, `sous_le_minimum`, `deja_facture`, `email_manquant`, `deja_mensualise`,
`total_invalide`, `date_invalide`, `hors_annee`, `montant_trop_faible`, `invalid_token`, `signature_mismatch`,
`token_expired`, `secret_non_configure`, `too_many_requests`, `action_inconnue`, `nom_requis`, `accord_requis`,
`offre_modifiee`, `stripe_indisponible`, `mandat_incomplet`, `mandat_en_cours`, `erreur_interne`.

Les codes internes des RPC (`parametres_invalides`, `deja_liee`, `setup_intent_deja_pose`, `client_different`,
`echeancier_incoherent`…) sortent en `erreur_interne` (`codePublicRpc`) ; le vrai motif est journalisé. Exception :
`deja_resiliee` (nouvelle adhésion refusée par la base après une résiliation dans l'année) sort en `deja_mensualise`
(409).

## Ce que la tranche 1 ne fait pas

- Pas de bloc de suivi sur la fiche contrat ni de liste de suivi : une ligne d'état sur le bouton seulement.
- **Aucun avis d'échec au client**, et le bureau n'est prévenu qu'**une fois par semaine** (récapitulatif du lundi),
  pas à chaque incident (décision d'Eric, question ouverte 8 du plan). Pas de pastille sur
  la carte d'entretien ni chez le technicien.
- **Aucun geste du bureau sur une échéance bloquée** (plus de 10 jours) : elle reste `prevue` ; d'ici la tranche 2,
  SQL à la main, sur accord.
- Pas de résiliation par le bureau, pas de régularisation d'un impayé (`reglee_hors_prelevement` n'a pas de
  geste), pas de ré-adhésion après une résiliation dans l'année (le bouton est fermé, et la base la refuse :
  `mensualisation_accord_enregistrer` rend `deja_resiliee`, que l'edge traduit en `deja_mensualise`).
- Pas de lecture des versements (`versee` n'est jamais atteint), pas de remboursement depuis Majord'home.
- Facture et comptabilité inchangées (tranche 3, selon la réponse du comptable) : la facture d'entretien part pour
  le montant entier.

## Mise en service (hors plan, sur accord d'Eric)

Rien ci-dessous n'est fait. Un geste à la fois, chacun sur le oui d'Eric. Reprend la section « Mise en service » du
plan du 2026-12-13, qui fait foi.

1. **Stripe, bac à sable du compte existant** (Eric, tableau de bord) : activer le prélèvement SEPA ; créer la
   configuration de moyens de paiement « Mensualisation » où seul le SEPA est actif, relever son `pmc_…` ; vérifier
   que le SEPA reste désactivé dans la configuration par défaut ; créer une clé restreinte `rk_test_…` aux droits de
   l'avenant § 6.
2. **Appliquer la migration** `20261219_1_mensualisation_stripe.sql` en production, après avoir vérifié que les trois
   tables sont vides (la garde de tête le refait), **en une seule transaction**. Contrôler les droits par
   `has_function_privilege` / `has_table_privilege`. **Cette étape crée la tâche pg_cron réelle** ; elle n'appelle
   l'edge que s'il y a quelque chose à faire. Contrôles de la tâche planifiée :
   - la ligne existe : `SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'mensualisation-echeances'`
     (`*/10 5-7 * * 1-5`, `active` vrai) ;
   - le secret du coffre existe : `SELECT count(*) FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret'` (1),
     et il vaut `MDH_CRON_SECRET` de l'edge (sinon chaque appel finit en 401) ;
   - l'edge `mensualisation-echeances` est déployée avec `verify_jwt = false` (sinon la passerelle refuse l'appel
     avant le secret) ;
   - après le premier matin ouvré avec une échéance due : dernier passage lu dans `cron.job_run_details`
     (`status = 'succeeded'`) et dans `net._http_response` (statut 200), et le bilan au journal de l'edge.
3. **Déployer les trois edges** avec leurs fichiers `_shared/` : `mensualisation` (**joindre aussi
   `supabase/functions/devis-accord/gardes.js`**, dont `accepter.ts` importe `ipDuClient`, sinon le déploiement par
   le MCP échoue), `mensualisation-echeances`, `stripe-mensualisation-webhook`. Secrets d'edge déjà posés :
   `MDH_MENSUALISATION_SECRET`, `MDH_CRON_SECRET`, `MDH_APP_URL`, `RESEND_API_KEY`.
4. **Mettre en ligne le front** (fusion et poussée).
5. **Stripe** : créer le point de réception avec l'adresse affichée dans Réglages → Mensualisation, relever son
   `whsec_…`.
6. **Réglages → Entretiens → Mensualisation** : mode Essai, identifiant de la configuration, clé restreinte, secret
   du webhook, puis activer.
7. **Recette en bac à sable** sur un contrat de test : offre, accord, session Checkout (IBAN d'essai), retour,
   e-mail, échéances en base ; appel manuel de `mensualisation-echeances` avec `{ "force": true }` ; paiement
   réussi, paiement en échec, contestation, mandat révoqué, session expirée ; chaque effet lu en base. Points à
   constater : liste « À vérifier en bac à sable Stripe » plus bas.
8. **Supprimer l'edge `gocardless-webhook`** déployée en production.
9. **Retirer les lignes d'essai** (mensualisations `stripe_livemode = false` et leurs échéances) avant le réel :
   l'écran de réglages refuse d'activer le mode réel tant qu'il en reste en attente, actives ou en défaut.
10. **Réponse du comptable** sur la facture (cahier d'origine § 0) et décision sur la question ouverte 8 (avis
    d'échec), avant la première adhésion réelle.
11. **Passage en réel** : SEPA activé sur le compte réel, configuration « Mensualisation » réelle, mode Réel
    enregistré d'abord (prélèvements coupés), puis clé `rk_live_…` et secret du point de réception réel (chacun noté
    avec son mode), identifiant `pmc_…` réel, et enfin activation (confirmation demandée) ; puis une adhésion réelle,
    celle d'Eric.

### Mise en ligne de la présentation (page de l'offre, contrat PDF, récapitulatif hebdomadaire)

Nouveauté livrée sur la branche `feat/mensualisation-stripe`, **rien n'est appliqué ni déployé** tant qu'Eric n'a pas
dit oui à chaque geste. Ordre :

0. **Migration `20261224_1_mensualisation_contexte_mentions.sql`** (recette A7) : reprend `public.mensualisation_contexte` à
   l'identique, avec en plus dans `settings` les clés `siret`, `tva_intra`, `legal_form`, `capital`, `rcs`, écrites par le
   contrat PDF. Vérification : `SELECT public.mensualisation_contexte('<id du contrat>') #> '{settings,siret}';`.
   **Appliquée en production et vérifiée le 2026-12-15** (accord d'Eric) : avant, corps de la fonction identique à
   `20261223_1` (même empreinte) ; après, empreinte du corps identique au fichier, `SECURITY DEFINER`, `search_path`,
   exécution réservée à `service_role`, les cinq clés rendues sur CTR-00930. Edges redéployés le même jour
   (voir plus bas).
1. **Migration `20261223_1_mensualisation_contexte_visite.sql`** : reprend `public.mensualisation_contexte` à
   l'identique, avec en plus `contrat.maintenance_month` et `mensualisation.accord_texte` (le texte d'engagement accepté,
   repris par le contrat PDF ; jamais renvoyé au navigateur). Vérification :
   `SELECT public.mensualisation_contexte('<id du contrat>') #> '{contrat,maintenance_month}';` et `… #> '{mensualisation,accord_texte}'`.
   **Appliquée en production et vérifiée le 2026-12-14** (répétée d'abord sur le banc, chaîne des quatre migrations au
   vert) : fonction relue au catalogue (empreinte du corps identique au fichier, `SECURITY DEFINER`, `search_path`,
   exécution réservée à `service_role`), `contrat.maintenance_month` rendu sur CTR-00930.
2. **Migration `20261223_2_mensualisation_recap_hebdo.sql`** (après la première) : deux colonnes
   `paiement_a_verifier_at` et `paiement_a_verifier_ref`, les fonctions `public.mensualisation_incidents`,
   `public.mensualisation_organisations` et `public.mensualisation_echeance_paiement_a_verifier`, la tâche
   `mensualisation-recap-hebdo`. **Horaire** : la migration ajoute des colonnes à `mensualisation_echeances`, un verrou
   exclusif sur une petite table ; l'appliquer **hors de 05 h à 07 h 50 UTC les jours ouvrés** (passage des
   prélèvements) et **pas un lundi avant 07 h UTC** (récapitulatif). Vérifications :
   `SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'mensualisation-recap-hebdo';` (`0 5,6 * * 1`,
   actif) ; droits des deux fonctions réservés au rôle de service (`has_function_privilege`) ; retour arrière dans
   l'en-tête du fichier.
   **Appliquée en production et vérifiée le 2026-12-14 à 21 h 14 UTC** : deux colonnes nulles, trois fonctions au corps
   identique au fichier (empreinte), `SECURITY DEFINER`, exécution réservée à `service_role`, tâche
   `mensualisation-recap-hebdo` `0 5,6 * * 1` active ; `mensualisation_incidents` et `mensualisation_organisations`
   rendent `[]` (aucune mensualisation en base). Edge `mensualisation-echeances` déployé dans la foulée (version 3,
   `verify_jwt = false` relu) : `recap` forcé → 200 `organisations: 0`, `recap` hors heure → `ouvert: false`, action
   inconnue → 400, passage → 200 `arret: ferme`.
   Chaque migration s'applique **sur l'accord explicite d'Eric**, **après une répétition sur le banc de répétition
   des migrations** (leur SQL n'a jamais été exécuté), puis se vérifie en base.
3. **Edges** `mensualisation`, `mensualisation-echeances`, `stripe-mensualisation-webhook`. Le webhook embarque
   `_shared/mensualisationFinaliser.ts` (qui joint le contrat à l'e-mail de confirmation) : il doit être redéployé
   lui aussi : **déployer `mensualisation` et `stripe-mensualisation-webhook` ensemble**. **Contrainte stricte : déployer
   l'edge `mensualisation-echeances` dans la même séance que la migration `20261223_2`** : le nouvel edge sans la
   migration n'a ni récapitulatif ni alerte, et cela sans aucune erreur visible. **Relire le drapeau `verify_jwt` de chacune avant et après** et le laisser tel quel (`false` pour les
   trois). Les migrations passent avant les edges : les edges appellent les nouvelles fonctions.
   **Déployés le 2026-12-14** depuis la branche `feat/mensualisation-stripe` : `mensualisation` version 5,
   `stripe-mensualisation-webhook` version 3, `mensualisation-echeances` version 3, `verify_jwt = false` relu sur les trois.
   Réponses relues : `contrat_pdf` avec un jeton invalide → 400 `invalid_token` (l'action existe), action inconnue → 400,
   webhook sans signature → 400 `signature_invalide`.
   **Redéployés le 2026-12-14 (22 h 50 UTC) au commit `286f1f01`** (A6, « Ce qui est compris » sans liste cachée) :
   `mensualisation` version 6, `stripe-mensualisation-webhook` version 4, `mensualisation-echeances` version 4, tous
   ACTIVE, déployés avec `--no-verify-jwt`. Réponses relues sans jeton : `contrat_pdf` jeton invalide → 400
   `invalid_token`, webhook sans organisation → 400 `org_invalide`, échéances sans secret → 401 `Unauthorized` rendu par
   la fonction (la passerelle laisse donc passer les trois).
   **Redéployés le 2026-12-15 (13 h 41 UTC) au commit `b9179626`** (A7, contrat PDF à la présentation du devis) :
   `mensualisation` version 7, `stripe-mensualisation-webhook` version 5, ACTIVE, déployés avec `--no-verify-jwt` ;
   `mensualisation-echeances` non concerné (version 4 inchangée). Réponses relues sans jeton : `contrat_pdf` jeton
   invalide → 400 `invalid_token`, webhook sans organisation → 400 `org_invalide`.
4. **Le site** (poussée) : page de l'offre, réglage « Ce qui est compris ».
5. **Recette C16 à C21** de `docs/recette-2026-12-mensualisation.md`, en bac à sable, offre rouverte le temps des
   essais.

### Points d'attention de la mise en service

- **Ne cocher chez Stripe que les huit types d'événements utiles**, ceux que liste l'écran de réglages
  (`checkout.session.completed`, `checkout.session.expired`, `payment_intent.processing`,
  `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`,
  `charge.dispute.created`, `mandate.updated`). Tout autre type serait consigné « étranger » pour rien.
- **Pour couper, décocher « Activer » dans Réglages → Mensualisation, et laisser le point de réception ACTIF chez
  Stripe** tant qu'il reste des prélèvements en cours (échéances `soumise`, litiges possibles jusqu'à 13 mois après
  un prélèvement SEPA). La coupure arrête la création : plus de prise d'échéance, plus de nouvelle session, plus
  d'activation de mandat ; le webhook continue d'appliquer l'issue des prélèvements déjà partis. Désactiver le point
  de réception chez Stripe rend Majord'home aveugle : à ne faire qu'une fois tout réglé.
- **Retirer les lignes d'essai avant le mode réel** : elles ne seraient jamais prélevées en réel, mais elles
  occupent l'index « une mensualisation vivante par contrat et par année ».
- **Restes de l'ancien prestataire à nettoyer** : l'objet `settings.gocardless` des organisations s'il a été posé,
  et les secrets `gocardless:*` du coffre s'il en existe (l'avenant dit qu'ils n'ont jamais été posés : le vérifier) ;
  l'edge `gocardless-webhook` déployée en production est à supprimer (étape 8).

## À vérifier en bac à sable Stripe

Points écrits d'après la documentation, jamais constatés sur l'API :

- (avenant § 10) Le prélèvement SEPA s'active sans pièce supplémentaire et la configuration dédiée ne montre que lui.
- (avenant § 10) Hôte de l'adresse de la session (`urlParcoursSure` et le client n'acceptent que `https` sur
  `stripe.com` ou un sous-domaine) ; nom affiché sur le mandat et sur le relevé.
- (avenant § 10) E-mails de pré-notification envoyés par Stripe (réglage du compte) et leur délai.
- (avenant § 10) Délai réel entre la création du paiement et `payment_intent.succeeded` ; échec tardif après succès
  (contestation) et son événement.
- (avenant § 10) `mandate.updated` bien émis à la révocation du mandat.
- (avenant § 10) Frais par prélèvement et par contestation dans la grille du compte.
- (avenant § 10) Ce que Pennylane fait remonter de ces paiements (question du comptable).
- **`payment_method_configuration` accepté sur un paiement hors session** confirmé (`off_session`, `confirm`,
  `automatic_payment_methods[allow_redirects]=never`) : question ouverte 2 du plan.
- **Codes de refus** d'un mandat inactif ou d'un compte clos : sont-ils rendus en 402 avec un paiement (classés
  `echouee`) ou sans paiement (classés panne, retentés, repris au récapitulatif au bout de 3 jours) ? Question ouverte 7.
- **La liste des paiements du client est-elle à jour immédiatement** après une création (relecture avant toute
  nouvelle tentative, `GET /v1/payment_intents?customer=…`) ? Un paiement absent de la liste juste après sa
  création ferait recréer un paiement après l'oubli de la clé d'idempotence.
- SetupIntent `processing` ou non au retour du client (affichage « mise en place », webhook en 500 jusqu'à la
  validation).

## Limites connues de la tranche 1

- **Le bureau n'est prévenu d'une échéance rejetée, en échec ou en retard que par le récapitulatif du lundi**
  (jusqu'à sept jours après l'incident) ; le client n'est jamais prévenu.
- **Mandat signé mais non abouti** (session complète, SetupIntent qui échoue ou mandat inactif, moyen de paiement
  autre que SEPA) : la ligne reste en attente ou le refus est journalisé « à examiner » ; **intervention du bureau**
  nécessaire (rien ne l'y invite à l'écran).
- **E-mail de confirmation refusé définitivement** (adresse invalide chez le prestataire d'envoi) : `finaliser` rend
  `confirmation_envoyee: false`, le webhook répond 500 et **Stripe rejoue l'événement pendant trois jours** ; la page
  relance aussi l'envoi à chaque lecture.
- Un pont de trois jours suivi d'une panne peut faire entrer l'échéance au récapitulatif un jour trop tôt (retard en jours
  calendaires), sans autre effet.
- Points relevés par la revue finale et laissés hors de cette tranche (à reprendre avant la tranche 2) :
  - **I3** (revue finale, `.superpowers/sdd/2026-12-13-mensualisation-passage-stripe/final-review.md`) : rejet,
    échec, litige, mandat révoqué, deux paiements pour une échéance : le bureau n'est prévenu que par le
    récapitulatif hebdomadaire (voir la première limite) ;
  - **I7** : aucun geste pour arrêter un client, pas de sortie pour une ligne bloquée ni pour un mandat signé non
    abouti ; la procédure (détacher le moyen de paiement chez Stripe, requêtes SQL de déblocage) reste à écrire et à
    essayer ;
  - **I9** : la facture d'entretien part pour le montant entier ; un client mensualisé peut payer deux fois tant que
    la pastille « Mensualisé » (tranche 2) et la réponse du comptable manquent : pas d'adhésion réelle autre que
    celle d'Eric d'ici là ;
  - **`ON DELETE CASCADE`** : supprimer un contrat, un client ou une organisation efface la mensualisation et ses
    échéances, y compris des prélèvements en cours (`RESTRICT` serait préférable) ;
  - **l'ancienne session Stripe reste ouverte** quand une ligne en attente est abandonnée pour une offre
    différente : si le client la signe quand même, `finaliser` refuse la ligne abandonnée (refus journalisé « à
    examiner ») ; mandat orphelin chez Stripe, sans prélèvement ;
  - une ligne réelle dont le mandat est signé alors que l'organisation est repassée en Essai n'est pas finalisée
    (le client du mode Essai ne lit pas la session réelle) : refus journalisé, à reprendre à la main.
