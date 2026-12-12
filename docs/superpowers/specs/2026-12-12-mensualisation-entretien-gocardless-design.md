# Mensualisation du contrat d'entretien par prélèvement GoCardless

Cahier de conception, 2026-12-12. Rien n'est codé, aucune migration, rien en production, rien créé
dans GoCardless ni dans Pennylane.
Origine, Eric : « mettre en place le prélèvement automatique des interventions d'entretien pour 2027 »,
« je veux ouvrir cette possibilité », puis le process voulu : un e-mail à tous les clients en janvier
2027 avec le mois de leur entretien, la prise de RDV en ligne (M-1 à M+1) et **une proposition de
mensualisation**.

Ce cahier couvre **la mensualisation seule**. Deux autres cahiers suivront, dans cet ordre : l'e-mail de
janvier (il portera le lien décrit ici), puis la fenêtre M-1 / M+1 et la mise en service de l'auto-RDV.

## 0. Décisions d'Eric (2026-12-12), mes choix, points à vérifier

| # | Sujet | Décision d'Eric |
|---|-------|-----------------|
| D1 | Ce qui est payé | Le prix annuel du contrat d'entretien, **en 12 mensualités**. |
| D2 | Caractère | Une possibilité offerte, jamais imposée. Qui ne répond pas continue de payer comme aujourd'hui. |
| D3 | Engagement | **12 mois**, écrit dans l'offre que le client accepte. Un prélèvement annulé ne libère pas du solde. |
| D4 | Façon de construire | Laissée à mon choix : Majord'home pilote GoCardless (§ 3, approche B). |

Mes choix, **à relire par Eric** (aucun n'a été discuté en détail) :

| # | Sujet | Choix | Raison |
|---|-------|-------|--------|
| C1 | Période | Année civile : les échéances d'une adhésion finissent toutes en décembre. | Une seule règle, un seul message, même calendrier pour tous en 2028. |
| C2 | Nombre d'échéances | Une par mois civil restant, **mois d'adhésion compris** : 12 pour qui adhère en janvier, 11 en février, etc. | L'e-mail part en janvier : sans cette règle presque personne n'aurait 12 échéances. |
| C3 | Dates | La première part dès que la banque le permet ; les suivantes le **10** de chaque mois (réglable). | Encaisser vite la première sans attendre le mois suivant. Conséquence : qui adhère fin janvier a deux prélèvements rapprochés (début février, puis le 10). L'échéancier exact, dates et montants, est montré avant la signature. |
| C4 | Montant | `contracts.amount` au moment de l'adhésion, **figé** pour l'année. Divisé au centime ; le reste des centimes va sur la première échéance. | Même règle que le contrat signé : on lit la valeur enregistrée, on ne recalcule pas. |
| C5 | Pièces | Hors mensualisation : les pièces non offertes restent facturées et réglées à l'entretien. | Leur montant n'est pas connu en janvier. |
| C6 | Impayé | Échéance rejetée : la mensualisation passe « en défaut », le bureau est prévenu, rien n'est représenté tout seul. | Un second rejet coûte des frais et fâche le client ; le bureau appelle d'abord. |
| C7 | Mandat annulé | Les échéances restantes sont annulées, le **solde dû est affiché** ; le bureau décide de la suite. | D3 donne le droit de facturer le solde, pas l'obligation de le faire sans regarder. |
| C8 | 2028 | Hors champ. Le mandat reste valable ; la reconduction se décide avant l'automne 2027. | Reconduire sans prévenir un particulier est encadré (information préalable). |
| C9 | Entretien de l'année déjà facturé | L'offre est fermée pour ce contrat (« contactez-nous ») : garde à l'ouverture de la page et à l'accord, sur une intervention d'entretien de l'année portant `invoiced_at`. | Sinon le client paierait deux fois. En janvier le cas est rare (3 contrats). |
| C10 | Échéance réglée autrement | Le bureau peut marquer une échéance en échec « réglée hors prélèvement » (chèque, virement, espèces ; moyen et auteur notés). Elle compte comme payée dans le solde. | Sans cet état, une mensualisation régularisée ne finirait jamais. |
| C11 | Nouvelle adhésion après résiliation | Possible, sur le **solde dû**, réparti sur les mois restants. | Le déjà payé reste acquis. |
| C12 | Contrat clos en cours d'année | Rien d'automatique : la liste de suivi signale « contrat clos, mensualisation active » et le bureau résilie ou laisse courir. | D3 laisse le solde dû ; prélever quelqu'un qui a déménagé sans regarder serait une faute. |
| C13 | Client sans e-mail | L'offre exige un e-mail sur la fiche client ; sans lui, « Copier le lien » est fermé avec sa raison. | Les avis de prélèvement de GoCardless et la confirmation partent par e-mail. |
| C14 | Mensualisation en défaut | Les échéances suivantes continuent d'être prélevées. Les arrêter = résilier. | Un seul rejet est souvent un accident de trésorerie. |
| C15 | Facture en attendant la tranche 3 | La facture d'entretien part comme aujourd'hui, pour le montant entier ; la carte porte « Mensualisé » et n'est pas marquée encaissée à la main. | Provisoire : dépend de la réponse du comptable, à obtenir **avant la première adhésion réelle**. |

À vérifier avant le plan :
- **Comptable (bloque la tranche 3 seulement)** : des mensualités encaissées avant la facture sont des
  acomptes (TVA à l'encaissement, facture d'acompte). Deux voies : (a) garder la facture à l'entretien et
  traiter les mensualités en acomptes ; (b) émettre la facture annuelle à l'adhésion, « payable en N
  prélèvements ». Les tranches 1 et 2 ne dépendent pas de la réponse.
- **Conseil juridique** : texte de l'engagement (D3), droit de rétractation d'un accord donné en ligne,
  qualification d'un paiement étalé sur plus de trois mois après la prestation (client entretenu en mars).
- **Compte GoCardless de Mayer Energie** : il existe (compte bancaire « Compte Gocardless » dans
  Pennylane). À lire : schéma SEPA actif, frais par transaction, notifications envoyées au client par
  GoCardless (à garder : elles valent pré-notification), accès à l'environnement d'essai.
- **API GoCardless** (doc lue le 2026-12-12, `docs.gocardless.com`) : la ressource « échéancier »
  (`instalment_schedules`) existe mais ses champs n'ont pas été lus ; le repli vérifié est décrit § 6.
- **Levé le 2026-12-12** : la clé Pennylane est un secret d'edge commun à toutes les organisations, pas
  un modèle à suivre. Les clés GoCardless vont dans le **Vault par organisation** (`org_secret_set` /
  `org_secret_read`, migration `20261024_2`), jamais dans `settings`.
- **Levé le 2026-12-12** : `POST /instalment_schedules/create_with_dates` crée un échéancier à dates et
  montants choisis (somme = total exigée, création asynchrone, paiements dans `links.payments`). C'est la
  voie retenue ; le repli du § 6 n'est plus nécessaire. Le parcours ne verrouille les coordonnées du
  client que si elles sont complètes : nom et e-mail sont pré-remplis, non verrouillés.

## 1. Ce qui existe (lu le 2026-12-12)

- 499 contrats actifs chez Mayer Energie, tous annuels, 105 998 € par an, 213 € en moyenne. 461 ont un
  e-mail, 497 un téléphone. Montants de 82,50 € à plus de 500 €, des dizaines de valeurs différentes
  (zones, dégressivité, remises, prix forcés).
- `majordhome.contracts` : `amount` (source de vérité figée), `status`, `maintenance_month`,
  `client_id`. **Aucune colonne de mandat, d'échéancier ou de mode de paiement.**
- Rien sur GoCardless dans le dépôt ni en base.
- Lien public sans compte : `_shared/jetonLien.ts` (`creerJeton(prefixe, secrets)`, jeton
  `<prefixe>.<id>.<exp>.<sig>`, HMAC, sans état, l'organisation toujours dérivée de l'objet porté).
  Pages `/rdv/:token` (`src/pages/PriseRdv.jsx`, edge `auto-rdv`) et `/pv/:token` (edge `chantier-pv`),
  habillées par `pageUi.jsx`.
- Preuve d'un accord en ligne : cahier `2026-12-12-devis-envoi-acceptation-en-ligne-design.md`
  (nom saisi, case, horodatage serveur, IP et navigateur gardés côté bureau).
- E-mail : `_shared/mail.ts` (`orgBranding`, `wrapWithSkeleton`, `sendResendEmail`, `insertMailingLog`),
  textes du registre par `chargerTexteEmail`, édités dans Mailing → Campagnes.
- Webhook tiers : `resend-webhook` (signature vérifiée, événements dédoublonnés par identifiant unique,
  une RPC qui applique tout en une fois).
- Facture d'entretien : émise à l'entretien réalisé (bouton « Facturer »), une ligne par équipement au
  prix du contrat (`computeContractLines`), pièces non offertes sur la même facture.
- Intégration par organisation : drapeau `settings.<integration>.enabled`, réglages éditables dans
  `/settings/*` avant d'être consommés.

## 2. Ce que ça doit faire

**But** : un client sous contrat accepte en deux minutes, depuis un lien personnel, de payer son
entretien par prélèvements mensuels ; le bureau sait à tout moment qui est mensualisé, ce qui est
encaissé et ce qui a échoué ; le technicien sait qu'il n'a rien à encaisser.

**Hors champ** : l'e-mail de janvier (cahier suivant), la prise de RDV, le prélèvement d'une facture
ponctuelle (SAV, pièces), la reconduction 2028, la relance automatique d'un impayé, un espace client,
la modification du montant en cours d'année, tout autre prestataire que GoCardless.

**Ce qui serait un échec même si ça marche** :
- un client prélevé d'un montant ou à une date qu'il n'a pas vus avant de signer ;
- un client prélevé deux fois pour la même échéance (rejeu, double clic, webhook reçu deux fois) ;
- un rejet ou une annulation que personne au bureau ne voit ;
- un technicien qui réclame un paiement à un client mensualisé ;
- une donnée bancaire du client stockée ou affichée par Majord'home (elle reste chez GoCardless).

## 3. Approches

| | Approche | Pour | Contre |
|---|----------|------|--------|
| A | GoCardless seul : des modèles d'abonnement et leurs liens de souscription, mis dans l'e-mail | Presque rien à développer | Un modèle par montant, or il y en a des dizaines ; aucun lien entre le payeur et son contrat ; suivi à la main dans GoCardless |
| **B** | **Majord'home pilote GoCardless par son API** : lien personnel, offre au montant du contrat, mandat signé sur la page GoCardless, échéances créées et suivies par Majord'home | Montant exact par client, adhésion tardive gérée, état visible sur la fiche et sur la carte du technicien | Le plus gros chantier : une page publique, deux edges, un suivi |
| C | Pennylane : une facture par mois, prélevée par GoCardless | Comptabilité tenue sans effort | Jusqu'à 6 000 factures de 17 € par an ; capacité du compte Pennylane non vérifiée |

**Retenue : B** (choix délégué par Eric, D4). A casse sur les remises ; C noie la comptabilité.

## 4. Ce que le client voit

**Le lien** : `/mensualisation/:token`, jeton `mens.<contract_id>.<exp>.<sig>` (secret propre
`MDH_MENSUALISATION_SECRET`), valable jusqu'au 30 novembre de l'année visée. Il arrive par l'e-mail de
janvier (cahier suivant), ou le bureau le copie depuis la fiche du contrat pour l'envoyer par SMS ou le
lire au téléphone (38 clients n'ont pas d'e-mail).

**La page**, sans compte :

```
[logo]  Mayer Energie                                   [Appeler]

Payer votre entretien en plusieurs fois
Contrat CTR-00457 · Poêle à granulés, Ramonage

  213,00 € par an, soit 12 prélèvements

   vers le 22 janvier   17,75 €
   10 février           17,75 €
   …                    …
   10 décembre          17,75 €

  Vous vous engagez pour l'année 2027. Si un prélèvement est annulé,
  le reste de l'année reste dû.                [texte réglable, § 7]

  Votre nom  [______________]
  [ ] J'accepte de payer mon contrat d'entretien 2027 par prélèvements

            [ Continuer vers la signature du mandat ]

  Vos coordonnées bancaires sont saisies chez GoCardless, notre
  prestataire de prélèvement. Nous ne les voyons pas.
```

1. Le client coche, saisit son nom, continue.
2. Il arrive sur la page de GoCardless (son nom et son e-mail déjà remplis), saisit son IBAN, valide le
   mandat SEPA.
3. Il revient sur `/mensualisation/:token` : « C'est noté », l'échéancier définitif, et un e-mail de
   confirmation avec ce même échéancier.
4. Le lien rouvert montre l'état : échéancier et échéances déjà prélevées. Plus rien à signer.

États particuliers de la page : contrat qui n'est plus actif ou sans montant (« contactez-nous ») ;
mandat commencé mais pas terminé (reprendre) ; après le 30 novembre ou mensualisation fermée dans les
réglages (« l'offre n'est plus ouverte ») ; déjà mensualisé (l'état).

**Jamais envoyé à la page** : téléphone, e-mail et adresse du client, notes, autres contrats, identifiants
GoCardless. L'edge construit sa réponse champ par champ depuis une liste fermée, testée.

## 5. Ce que le bureau et le technicien voient

- **Fiche du contrat**, bloc « Mensualisation » : absente (bouton « Copier le lien d'adhésion »),
  en attente de mandat, active, en défaut, résiliée, terminée ; l'échéancier ligne par ligne avec l'état
  de chaque échéance ; le total encaissé et le solde dû.
- **Liste de suivi** (Entretiens) : toutes les mensualisations de l'année, filtrées par état ; en tête,
  celles « en défaut » et « mandat annulé ». Compteurs : adhésions, encaissé, attendu, en défaut.
- **Avis au bureau** par e-mail, à l'adresse de réponse de l'entreprise, à chaque échéance rejetée ou
  mandat annulé (nom du client, contrat, montant, motif donné par la banque).
- **Carte d'entretien et écran du technicien** : pastille « Mensualisé », et à la clôture « rien à
  encaisser pour le contrat » (les pièces restent à régler, C5). En défaut : « Mensualisé, en défaut ».
- Gestes du bureau, réservés au responsable d'équipe et à l'administrateur : copier le lien ; résilier
  une mensualisation (motif obligatoire, annule les échéances à venir chez GoCardless).

## 6. Mécanique

### États

Mensualisation : `en_attente_mandat → active → terminee`, avec `active ⇄ en_defaut` et
`active | en_defaut → resiliee`. Une mensualisation en attente depuis plus de 7 jours (durée du lien
GoCardless) est abandonnée ; le client peut recommencer.

Échéance : `prevue → soumise → confirmee → versee`, ou `echouee`, `annulee`, `rejetee` (contestée par
le client après encaissement), ou `reglee_hors_prelevement` (geste du bureau sur une échéance en échec,
C10 ; compte comme payée partout où `confirmee` compte).

- Une échéance `echouee` ou `rejetee` ⇒ mensualisation `en_defaut`. Elle redevient `active` quand il n'y a
  plus d'échéance en échec non régularisée (régularisation : geste du bureau, tranche 2).
- Mandat annulé, échoué ou expiré ⇒ `resiliee`, motif « mandat », échéances à venir `annulee`.
- Toutes les échéances `confirmee` ou `versee` ⇒ `terminee`.
- Solde dû = montant annuel figé − somme des échéances `confirmee` ou `versee`.

### Calcul de l'échéancier (module pur, testé)

Entrées : montant annuel en centimes, date d'adhésion (jour de Paris), première date possible de
prélèvement (donnée par GoCardless pour le mandat, estimée par un délai réglable avant la signature),
jour de prélèvement, année. Sortie : la liste `(rang, date, montant)`.
- N = nombre de mois civils de l'adhésion à décembre, mois d'adhésion compris (C2).
- Échéance 1 : première date possible. Échéances 2 à N : le jour réglé de chaque mois suivant.
- Montant : `floor(total / N)` partout, le reste en centimes ajouté à l'échéance 1. Somme = total, exactement.
- Si la première date possible tombe après le jour réglé du mois suivant, l'échéance 2 est repoussée au
  lendemain de l'échéance 1 (jamais deux prélèvements le même jour).
- Adhésion en décembre : une seule échéance.
- La page montre l'échéancier **estimé** avant signature (« vers le 22 janvier ») et le **définitif** après.

### Données (schéma `majordhome`, RLS par organisation, vues `public.majordhome_*` en `security_invoker`)

- `contract_mensualisations` : une ligne par contrat et par année (unique sur les états vivants).
  Organisation, contrat, client, année, état, montant annuel figé, nombre d'échéances, jour ; l'accord
  (nom saisi, horodatage serveur, IP, navigateur, e-mail du client à ce moment, empreinte du texte
  accepté et de l'échéancier montré) ; identifiants GoCardless (client, demande, mandat) ; résiliation
  (date, auteur, motif).
- `mensualisation_echeances` : mensualisation, rang, date prévue, montant, identifiant du paiement
  GoCardless, état, date et cause du dernier événement.
- `gocardless_events` : identifiant d'événement GoCardless **unique**, type, action, charge utile, reçu le.
  Sert au dédoublonnage et à l'audit, comme `mailing_events`.
- Écritures : uniquement par des RPC `SECURITY DEFINER` réservées à `service_role` (elles reçoivent
  l'organisation en paramètre). Le front ne fait que lire.
- Aucun IBAN, aucun nom de banque, aucune donnée du mandat autre que son identifiant et son état.

### Edge `mensualisation` (`verify_jwt = false`, page publique, actions fermées)

- `POST { action: "sign", org_id, contract_id }` + JWT du bureau → `requireOrgMembership`, contrat de
  l'organisation → `{ url, expires_at }`.
- `GET ?token=` → l'offre ou l'état (§ 4). Limite de débit par jeton, comme `auto-rdv`.
- `POST { action: "accept", token, nom, accord: true }` → relit le contrat (actif, montant > 0, pas de
  mensualisation vivante pour l'année), enregistre l'accord, crée chez GoCardless la demande de mandat
  (`POST /billing_requests`, `mandate_request.scheme = "sepa_core"`) et le parcours hébergé
  (`POST /billing_request_flows` : `redirect_uri` et `exit_uri` vers la page, client pré-rempli et
  verrouillé) → `{ authorisation_url }`. Rejouée, elle rend le parcours en cours s'il est encore valable.
- `POST { action: "retour", token }` (appelée par la page au retour de GoCardless) → `finaliser`.

`finaliser(mensualisation)`, **idempotente**, appelée par le retour de la page ET par le webhook (l'un
peut arriver avant l'autre) : relit la demande chez GoCardless ; si elle est remplie, lit le mandat
(`links.mandate_request_mandate`) et sa première date possible, calcule l'échéancier définitif, écrit
les échéances, les crée chez GoCardless, passe la mensualisation `active`, envoie l'e-mail de
confirmation (une seule fois).

### Création des échéances chez GoCardless

Chaque création porte `Idempotency-Key` = identifiant de l'échéance (ou de la mensualisation) : un rejeu
ne crée jamais un second prélèvement.
- Voie préférée, **à confirmer en lisant la doc** : un échéancier GoCardless (`instalment_schedules`)
  avec les dates et montants calculés ici.
- Repli vérifié : échéance 1 par un paiement ponctuel (`POST /payments`, `charge_date`, `links.mandate`),
  les suivantes par un abonnement (`POST /subscriptions` : `interval_unit = monthly`, `day_of_month`,
  `start_date`, `count = N − 1`). Les paiements nés de l'abonnement sont rattachés aux échéances par leur
  date à la réception de l'événement.
- `metadata` (3 clés au plus) : identifiants de la mensualisation, du contrat, de l'organisation.
- `retry_if_possible = false` (C6).

### Edge `gocardless-webhook` (`verify_jwt = false`, webhook tiers)

- Vérifie `Webhook-Signature` : HMAC-SHA256 en hexadécimal du corps brut avec le secret du point de
  réception. Invalide ⇒ 498, rien n'est lu. Répond 2xx en moins de 10 secondes ; type inconnu ⇒ 204.
- L'organisation vient du point de réception (un secret par organisation), jamais du contenu.
- Chaque événement passe par une RPC `gocardless_apply_event` : insertion dédoublonnée dans
  `gocardless_events`, puis effet. Un événement ne fait jamais reculer un état final (`versee` ne redevient
  pas `confirmee`).

| Événement (`resource_type` / `action`) | Effet |
|---|---|
| `billing_requests` / `fulfilled` | `finaliser` |
| `payments` / `confirmed` | échéance `confirmee` |
| `payments` / `paid_out` | échéance `versee` |
| `payments` / `failed` | échéance `echouee`, mensualisation `en_defaut`, avis au bureau |
| `payments` / `charged_back` | échéance `rejetee`, `en_defaut`, avis au bureau |
| `payments` / `cancelled` | échéance `annulee` |
| `mandates` / `cancelled`, `failed`, `expired` | mensualisation `resiliee`, échéances à venir `annulee`, avis au bureau |
| `subscriptions` / `cancelled`, `finished` | consigné ; pas d'effet propre |

La cause affichée au bureau vient de `details.cause` (pas de `details.reason_code`).

## 7. Réglages (avant toute consommation par le code)

Réglages → Entretiens → « Mensualisation », administrateur :
- `settings.gocardless = { enabled, environment: 'sandbox' | 'live' }` : affiché en lecture, posé à la
  mise en service ; la clé d'API et le secret du webhook ne sont **pas** dans `settings`.
- `settings.mensualisation = { enabled, annee, jour_prelevement (1-28, défaut 10),
  delai_premier_prelevement_jours (défaut 7, sert à l'estimation), montant_annuel_minimum (défaut 0),
  texte_engagement, date_limite_adhesion }`.
- Deux textes du registre des e-mails : `mensualisation_confirmation` (au client : `{{PRENOM}}`,
  `{{MONTANT_ANNUEL}}`, `{{ECHEANCIER}}`, `{{CONTRAT}}`) et `mensualisation_incident` (au bureau).
- Organisation sans `gocardless.enabled` : aucun bloc, aucun lien, la page publique répond « non ouvert ».

## 8. Sécurité

- Règles du dépôt : tables avec RLS dès leur création, vues `security_invoker`, `REVOKE … FROM PUBLIC,
  anon` sur chaque RPC et chaque vue, `GRANT SELECT … TO service_role` sur les tables lues par les edges,
  gardes écrites en `IS NOT TRUE`, chaque écriture d'une edge relit `{ error }`.
- La page publique ne prend du client que son nom et sa case ; contrat, organisation, montant et e-mail
  sont relus en base à partir du jeton.
- Le montant prélevé ne vient jamais de la requête : il est relu sur le contrat à l'accord, figé, puis
  seul le serveur calcule l'échéancier.
- Clés GoCardless : secrets côté serveur, par organisation ; essais sur l'environnement d'essai de
  GoCardless tant que la recette n'est pas faite.
- Journal d'audit (mouchard) : résiliation par le bureau et copie du lien.

## 9. Tranches

1. **Adhésion** : réglages, tables, module de calcul, edges `mensualisation` et `gocardless-webhook`,
   page `/mensualisation/:token`, e-mail de confirmation. Recette de bout en bout sur l'environnement
   d'essai de GoCardless, puis une adhésion réelle (celle d'Eric).
2. **Suivi** : bloc de la fiche contrat, liste de suivi, avis d'incident, pastille sur la carte et chez le
   technicien, résiliation par le bureau, régularisation d'un impayé.
3. **Facture et comptabilité** : selon la réponse du comptable (§ 0) : mention et état de règlement sur
   la facture d'entretien, rapprochement des versements GoCardless dans Pennylane.

L'e-mail de janvier (cahier suivant) n'a besoin que de la tranche 1 : il insère le lien personnel de
chaque client.

## 10. Laissé au constructeur

- Noms définitifs des colonnes, des RPC et des composants ; découpage des fichiers.
- Voie de création des échéances (échéancier GoCardless ou repli), après lecture de la doc.
- Rangement de la clé GoCardless par organisation, calqué sur celui de la clé Pennylane.
- Mise en page de la page publique dans `pageUi.jsx`, à l'image de `/rdv/:token`.
- Harnais d'assertions SQL et tests du module de calcul, selon les usages du dépôt.
