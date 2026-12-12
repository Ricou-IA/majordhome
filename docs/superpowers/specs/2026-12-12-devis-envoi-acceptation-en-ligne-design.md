# Envoi d'un devis par e-mail et preuve de son acceptation en ligne

Cahier de conception, 2026-12-12. Rien n'est codé, aucune migration, rien en production.
Origine : recette du module SAV, Eric : « on va l'exploiter avec l'envoi depuis l'application comme
les PV de réception. L'idée c'est d'envoyer le devis par e-mail et ensuite de garder la preuve
d'acceptation du devis ».

## 0. Décisions d'Eric (2026-12-12) et points restant à vérifier

| # | Sujet | Décision |
|---|-------|----------|
| D1 | Périmètre | **Devis fléchés SAV d'abord**, sur un mécanisme écrit pour tout devis (clé = le devis, pas la carte). Extension au pipeline ensuite (§ 2). |
| D2 | PDF | **En pièce jointe de l'e-mail, pour l'instant**, en plus du lien. Le lien reste le seul endroit où le client répond. |
| D3 | Forme de l'accord | Nom saisi + case « Bon pour accord » + signature tracée, le même geste que le PV. Refus = un clic, motif facultatif. |
| D4 | Adresse IP et navigateur | Gardés avec l'accord, visibles du bureau seulement, jamais sur le PDF. |
| D5 | Accord par téléphone ou sur papier | Geste « Noter un accord reçu autrement » (menu « … » du devis), motif obligatoire et auteur, jamais présenté comme une signature du client. Les boutons Accepté / Refusé disparaissent. |
| D6 | Modification après envoi | Avant la réponse : oui, à renvoyer (l'ancien lien dit « devis mis à jour », réponse refusée). Après un accord : non à l'écran ; corriger = dupliquer. |
| D7 | Durée du lien | Jusqu'à la date de validité du devis, 90 jours au plus. |
| D8 | Pennylane | **Oui : l'accord en ligne doit passer le devis en « accepté » dans Pennylane.** Faisabilité à vérifier (voir ci-dessous) ; tranche 4. |
| D9 | Avis au bureau | E-mail à l'adresse de réponse de l'entreprise à chaque réponse, en tranche 2. |

Restent à vérifier avant le plan (aucune décision d'Eric n'en dépend) :
- **API Pennylane** : peut-on changer le statut d'un devis par l'API ? Si non, D8 se réduit à un message
  « à accepter aussi dans Pennylane » et le pipeline avec Pennylane reste fermé à l'accord en ligne.
- les actions exactes de la ressource `devis` du registre des droits (`edit` supposé) ;
- le poids réel d'un PDF de devis avec annexes (plafond d'envoi 35 Mo).

## 1. Ce qui existe (lu dans le code le 2026-12-12)

- `majordhome.quotes` : statuts `brouillon · envoye · accepte · refuse · expire`, dates `sent_at`,
  `accepted_at`, `refused_at`, `validity_date`, `quote_pdf_path`, `intervention_id` (devis fléché SAV),
  `pennylane_quote_id`. Écritures front par `majordhome_quotes_write` (`devisService.sendQuote`,
  `acceptQuote`, `refuseQuote` : un simple UPDATE, sans preuve ni auteur autre que le journal).
- Le PDF est rendu **dans le navigateur** (`buildDevisDocumentModel` → `generateDevisPdfBlob`, annexes
  jointes) et rangé dans le compartiment `quotes` sous `${orgId}/${quoteId}.pdf`, **remplacé à chaque
  génération**. Une edge ne sait pas le rendre.
- Fiche SAV : `SAVLinkedQuotes` ouvre `DevisModal` ; à chaque changement de statut, le navigateur du
  bureau relit le devis et applique `effetDevisSurCarte` (`src/lib/savDevis.js`) : envoyé ⇒ « Devis
  envoyé », accepté ⇒ `pieces_commandees`, refusé ⇒ rien. `savService.updateWorkflowStatus` n'est qu'un
  UPDATE de `workflow_status`. Le statut manuel de `SAVDevisSection` ne sert plus qu'à un devis fait hors
  de l'outil (`devisManuelPermis`).
- PV en ligne : edge `chantier-pv` (`verify_jwt = false`, actions fermées), jeton `pv.<id>.<exp>.<sig>`
  (`_shared/pvToken.ts`, même construction que `autoRdvToken.ts`), table `chantier_pv` écrite par des RPC
  `service_role`, figée par trigger à la signature, contrat `prepare_at`, page `/pv/:token` habillée par
  `pageUi.jsx`, signature `PvSignature.jsx`, e-mail par `chargerTexteEmail` + `wrapWithSkeleton` +
  `sendResendEmail` + `insertMailingLog`, expéditeur par `orgBranding`.
- Pièce jointe : `sav-report-send` et `invoice-send` joignent déjà un PDF lu dans le Storage.

## 2. Périmètre

| Cas | Aujourd'hui | Avec ce projet |
|-----|-------------|----------------|
| Devis fléché SAV, toute organisation | Statut à la main ; avec Pennylane, l'accord donné dans Pennylane ne remonte pas sur la carte | **Tranche 1.** Envoi, réponse du client, carte qui bouge seule. L'envoi à Pennylane n'est pas requis (la facture SAV repart du devis Majord'home). |
| Devis du pipeline, organisation **sans** Pennylane | Statut à la main, lead déplacé à la main | **Tranche 3.** Même envoi, même preuve. Ce que l'accord fait au lead (Gagné, chantier) est une décision à part : aujourd'hui « gagner » passe par un devis Pennylane. |
| Devis du pipeline, organisation **avec** Pennylane | Pennylane fait foi pour le placement | **Tranche 4 (D8).** Tant que Pennylane ne reçoit pas l'accord, deux vérités se contrediraient. La preuve seule (sans effet sur le lead) reste possible. |
| Devis fait hors de l'outil | Statut à la main sur la fiche SAV | Inchangé : pas de devis, donc rien à envoyer ni à prouver. |

Hors champ : acompte ou paiement en ligne, signature qualifiée (tiers de confiance), relances
automatiques, portail client, devis Pennylane non créés dans Majord'home.

Limite connue en tranche 1 : un devis SAV déjà poussé dans Pennylane y reste « en attente » après
l'accord en ligne. Il n'entre pas dans le pipeline (`pennylane_sync_auto_attach_pending` l'exclut) ; la
fiche l'écrit en une ligne.

## 3. Ce que le client reçoit et voit

**E-mail** (gabarit `devis_envoi` du registre) : objet « Votre devis {{QUOTE_NUMBER}} », deux phrases, le
montant TTC, un bouton « Voir et répondre au devis », le PDF joint (D2). Variables :
`{{CLIENT_NAME}} {{QUOTE_NUMBER}} {{QUOTE_SUBJECT}} {{QUOTE_AMOUNT}} {{VALIDITY_DATE}} {{LIEN}}` + marque.
Destinataire relu en base (e-mail de la fiche client), jamais pris de la requête.

**Page publique `/accord/:token`** (sans compte ; pas `/devis/…`, déjà une page de l'application) :

1. En-tête de l'entreprise (`PageCoque` : logo, couleur, bouton d'appel).
2. Le devis : numéro, objet, date, validité, puis les chapitres et lignes **tels que le PDF les montre**
   (désignation, quantité, prix selon les colonnes affichées, chapitres à prix masqués respectés),
   totaux HT / TVA / TTC, commentaire visible, conditions. Bouton « Télécharger le devis (PDF) ».
3. Réponse : « J'accepte ce devis » (nom, case « Bon pour accord », signature) ou « Je refuse »
   (motif facultatif, 500 caractères).
4. Après réponse : confirmation, date, et le PDF du devis accepté à télécharger. Le lien rouvert
   montre la même chose, sans nouvelle réponse possible.

**Jamais envoyé à la page** : prix d'achat, marge, fournisseur, référence fournisseur, notes internes,
compte comptable, téléphone et e-mail du client, quoi que ce soit de la carte SAV. L'edge construit
sa réponse champ par champ à partir d'une **liste fermée** (pas un `select *` filtré), testée.

Ce que la page affiche vient de la **photo prise à l'envoi** (§ 4), pas du devis vivant : le client lit
exactement ce qu'il a reçu.

## 4. La preuve d'acceptation

**Principe repris du PV : la réponse du client est la donnée de référence ; le PDF en est un rendu.**

À l'envoi, le navigateur du bureau génère le PDF (même chaîne que « Générer PDF », annexes comprises) et
le dépose sous un chemin propre à l'envoi : `quotes/${orgId}/envois/${quoteId}/${envoiId}.pdf`. L'edge le
relit, vérifie `%PDF-`, calcule son **empreinte SHA-256** et l'enregistre avec la photo du devis
(lignes visibles, totaux, mentions). Ce fichier n'est plus jamais régénéré.

À la réponse, l'edge relit le fichier et **compare l'empreinte** avant d'écrire : fichier remplacé ou
absent ⇒ refus `devis_modifie`, rien n'est écrit. On n'ajoute donc aucune règle de Storage : un membre
peut techniquement écraser le fichier, mais cela se voit et bloque.

La preuve enregistrée :

| Élément | Détail |
|---------|--------|
| Réponse | `accepte` ou `refuse`, horodatage du serveur |
| Qui | nom saisi ; e-mail auquel le lien a été envoyé |
| Geste | case « Bon pour accord » + image de la signature (accord) ; motif (refus) |
| Quoi | empreinte du PDF, chemin du PDF, photo du devis, total TTC, version d'envoi |
| Contexte | date d'envoi, première ouverture du lien, adresse IP et navigateur (D4) |
| Origine | `client_en_ligne`, ou `bureau` avec motif et auteur (D5) |

Valeur : signature électronique **simple**. Elle suffit pour un devis de dépannage ou de pose ; ce n'est
pas une signature qualifiée et l'écran ne dit jamais « signature certifiée ».

Lecture : bloc « Accord du client » dans la fenêtre du devis, visible avec `devis.view` (le technicien ne
l'a pas par défaut) : réponse, nom, date, signature, lien vers le PDF figé ; IP et navigateur repliés.
Document : « Devis accepté » = le PDF figé suivi d'une page « Accord du client » (nom, date, signature,
empreinte), produit à la demande par un module pur puis archivé, comme le PV. La fiche client le liste
dans « Devis et factures ». Rien n'est jamais supprimé avec le devis : la suppression d'un devis qui a
une réponse est refusée en base.

## 5. Effets sur les statuts

| Moment | `quotes` | Carte SAV (devis fléché) |
|--------|----------|--------------------------|
| Envoi (e-mail ou lien copié) | `envoye`, `sent_at` | `devis_status = envoye` ; Demande ⇒ « Devis envoyé » |
| Accord | `accepte`, `accepted_at` | `accepte` ; Demande ou Devis envoyé ⇒ `pieces_commandees` |
| Refus | `refuse`, `refused_at` | `refuse` ; la carte ne change pas de colonne |
| Renvoi après modification | reste `envoye`, `sent_at` mis à jour | rien |

- **La règle reste `effetDevisSurCarte`, seule définition.** Mais le client répond quand aucun navigateur
  du bureau n'est ouvert : le report ne peut plus être fait par l'écran. L'edge importe `savDevis.js`
  (copié pour Deno), calcule l'effet et le passe à la RPC, qui écrit devis **et** carte dans la même
  transaction. `SAVLinkedQuotes.reporterSurCarte` ne garde que le cas « envoyé à Pennylane ».
- Garde reprise de la recette SAV (LENDRIN) : une transition ne joue que depuis un statut d'attente ; une
  carte déjà planifiée ou réalisée ne recule jamais, la RPC le revérifie sous verrou.
- `quotes.status` n'est plus écrit par le front pour `accepte` / `refuse` : `devisService.acceptQuote` et
  `refuseQuote` sont retirés, avec les boutons Accepté / Refusé de `DevisModal`. « Envoyer dans
  Pennylane » reste et continue de poser `envoye`.
- Fiche SAV : plus aucun bouton Envoyé / Accepté / Refusé dès qu'un devis est fléché (déjà le cas). Le
  bandeau « prochaine action » de la fiche gagne un cas : devis en brouillon ⇒ bouton principal
  « Envoyer le devis » ; devis envoyé ⇒ « Attente accord » + date d'envoi (et « ouvert le … » si connu).
- Devis fait hors de l'outil : `SAVDevisSection manuel` inchangé.
- Devis expiré : la page refuse la réponse ; le statut `expire` n'est pas écrit par ce projet.
- Le journal d'audit trace déjà les cartes ; les écritures de la RPC y portent `source` = nom de la RPC.

## 6. Données et sécurité

**Table `majordhome.quote_accords`** : une ligne par devis (clé `quote_id`), `org_id` (org du devis),
`envoi_id`, `envoi_at`, `sent_to`, `sent_count`, `canal` (`email` | `lien`), `opened_at`, `pdf_path`,
`pdf_sha256`, `photo` (jsonb : ce que la page affiche), `total_ttc`, `reponse`, `repondu_at`,
`signataire_nom`, `signature_png`, `motif_refus`, `origine`, `origine_motif`, `repondu_par`, `ip`,
`user_agent`, `accord_pdf_path`.

- RLS activée ; **lecture** par un membre sous `role_can(org, 'devis', 'view')` ; **aucune règle
  d'écriture** ; `REVOKE ALL … FROM PUBLIC, anon` ; `GRANT SELECT … TO service_role`.
- Vue `public.majordhome_quote_accords` (`security_invoker`, `REVOKE … FROM PUBLIC, anon`) **sans**
  `signature_png`, `ip`, `user_agent` dans la liste ; ces trois champs se lisent par la fenêtre du devis
  seulement (vue de détail ou RPC de lecture sous le même droit, à choisir au plan).
- Trigger : une ligne qui porte une réponse est figée (ni modification, ni suppression, cascade
  comprise) ; seul `accord_pdf_path` peut encore être posé.
- Toute nouvelle table qui référence un client ou un projet doit entrer dans `client_merge_cibles()` :
  celle-ci référence le **devis**, pas le client ; à vérifier au plan quand même (`fk_inconnue`).

**RPC, toutes `service_role` seul** (`REVOKE … FROM PUBLIC, anon, authenticated`), organisation toujours
dérivée du devis :

| RPC | Rôle |
|-----|------|
| `quote_accord_contexte(p_quote_id, p_marquer_ouverture)` | tout ce que l'edge lit : devis, lignes, client, réglages, ligne d'accord |
| `quote_accord_envoyer(p_quote_id, p_envoi, p_user_id)` | pose l'envoi (photo, empreinte), `quotes.status = envoye`, effet sur la carte. Refus si une réponse existe. |
| `quote_accord_repondre(p_quote_id, p_envoi_id, p_reponse, p_effet_carte)` | sous verrou : `envoi_id` égal sinon `devis_modifie` ; écrit la réponse, le devis, la carte. Une seule réponse (`deja_repondu`). |
| `quote_accord_noter(p_quote_id, p_reponse, p_motif, p_user_id)` | accord reçu autrement (D5), origine `bureau` |
| `quote_accord_archiver(p_quote_id, p_path)` | chemin du document « Devis accepté » |

Garde d'autorisation positive partout (`IS NOT TRUE`), `auth.uid()` jamais lu dans ces fonctions.

**Jeton** : `devis.<quote_id>.<exp>.<sig>`, HMAC, sans état. Secret `MDH_DEVIS_SECRET`, sinon repli sur
`MDH_AUTO_RDV_SECRET` déjà en place (le préfixe signé sépare les usages) : **aucun secret à poser pour
démarrer**. Le jeton désigne le devis ; la version acceptée est tenue par `envoi_id`, rendu par le GET
et renvoyé tel quel à la réponse (même contrat que `prepare_at` du PV : ne jamais le reformater).

**Edge `devis-accord`** (`verify_jwt = false`, actions fermées, réponses `{ data, error: code }`) :

| Action | Qui | Gardes |
|--------|-----|--------|
| `envoyer` | bureau | membre + `user_can(devis, edit)` + devis de son organisation + module Communication + client avec e-mail + aucune ligne produit à 0 € + PDF de l'envoi présent |
| `lien` | bureau | mêmes gardes sans le module Communication ni l'e-mail ; note l'envoi (`canal = lien`) |
| `noter` | bureau | membre + `user_can(devis, edit)` ; motif obligatoire |
| GET `?token=` | client | jeton ; note la première ouverture ; rend la liste fermée du § 3 |
| `repondre` | client | jeton, limite de débit par devis, validité du devis, empreinte du PDF, `envoi_id` |

**Module Communication** : requis pour l'e-mail, comme pour le PV et la facture. Sans lui, « Copier le
lien » reste (SMS, WhatsApp à la main) et la preuve fonctionne quand même.

**Expéditeur** : `orgBranding` / `resoudreExpediteur`, envoi `individuel` — une entreprise sans domaine
vérifié envoie depuis l'adresse commune, réponse chez elle. Aucune reconstruction d'un `from`.

**Gabarit** : entrée `devis_envoi` dans `EMAILS_AUTOMATIQUES` (texte par défaut neutre, valeurs d'exemple,
sans `module` : il sert à toutes), lu par `chargerTexteEmail` ; essai par `email-essai`. Trace
`mailing_logs`, `campaign_name = 'devis_envoi'`. Tranche 2 : `devis_reponse` (avis au bureau).

**Codes ↔ messages** : `src/lib/devisAccord.js` (pur, testé contre l'edge, copié pour Deno) :
`deja_repondu`, `devis_modifie`, `devis_expire`, `sans_email`, `lignes_a_chiffrer`, `pdf_absent`,
`module_ferme`, `invalid_token`, `token_expired`, `too_many_requests`.

## 7. Réutilisé tel quel, partagé, nouveau

**Tel quel** : `pageUi.jsx` (coque, titres, boutons, alertes), `teintesDeMarque`, `PvSignature.jsx`,
`requireOrgMembership`, `user_can`, `orgBranding` / `wrapWithSkeleton` / `sendResendEmail` /
`insertMailingLog`, `chargerTexteEmail`, `moduleActif`, `buildDevisDocumentModel` et
`generateDevisPdfBlob`, `fetchAsDataUrl`, `effetDevisSurCarte`, `CalqueModal`, `ConfirmDialog`.

**À partager plutôt que recopier une troisième fois** (sans toucher au PV dans ce projet) :

| Pièce | Aujourd'hui | Proposition |
|-------|-------------|-------------|
| Jeton HMAC à préfixe | `pvToken.ts` et `autoRdvToken.ts`, deux copies | `_shared/jetonLien.ts` (`signer(prefixe, id, exp)`, `verifier`), utilisé par la nouvelle edge ; bascule du PV et de l'auto-RDV dans un passage dédié (elle impose de redéployer leurs edges) |
| Limite de débit en mémoire | dans `chantier-pv` | `_shared/limiteDebit.ts` |
| Appel d'une edge par une page publique | `pages/pv/pvPageApi.js::appelerEdge` | `pages/public/appelEdge.js`, paramétré par le nom de l'edge |
| Signature | `pages/pv/PvSignature.jsx` | déplacée dans `pages/public/` (import du PV mis à jour, aucun changement de comportement) |
| Bornes de saisie (nom 120, texte, image 400 000) | `pvReception.js` | réimportées, pas redéfinies |

**Nouveau** : table, cinq RPC, edge `devis-accord`, page `/accord/:token` (`src/pages/accord/`), module pur
`devisAccord.js` (validation de la réponse, messages, photo du devis à liste fermée, données du document
« Devis accepté »), gabarit, bloc « Accord du client » et bouton « Envoyer au client » de `DevisModal`.

## 8. Écrans du bureau

- `DevisModal`, pied : bouton principal **« Envoyer au client »** (un clic, pas de fenêtre : le PDF est
  généré, déposé, l'e-mail part ; le message dit à quelle adresse). À côté, « Copier le lien ».
  Désactivé avec sa raison : client sans e-mail, ligne à chiffrer, module fermé (seul « Copier le lien »).
- Après envoi : « Envoyé le … à … », « ouvert le … », bouton « Renvoyer ». Devis modifié depuis l'envoi :
  mention « modifié depuis l'envoi : à renvoyer ».
- Après réponse : bloc « Accord du client » ; plus de « Modifier » (D6) ; « Dupliquer » reste.
- Menu « … » : « Noter un accord reçu autrement » (D5).
- Fiche SAV : bandeau et carte suivent le devis sans geste (§ 5).
- Chargements en blocs gris ; une lecture en échec de l'accord se dit, jamais « pas envoyé ».

## 9. Tranches

| Tranche | Contenu | Ce qu'Eric voit à la fin |
|---------|---------|--------------------------|
| 1 | Migration (table, RPC, trigger), module pur, edge, page publique, gabarit, envoi et preuve dans `DevisModal`, report sur la carte SAV, accord noté par le bureau (D5), retrait des boutons Accepté / Refusé. Devis fléchés SAV seulement (le bouton n'apparaît que là). | Depuis une fiche SAV : envoyer un devis, le recevoir, l'accepter sur son téléphone, voir la carte passer seule en « À planifier » et la preuve dans le devis. |
| 2 | Document « Devis accepté » archivé et listé sur la fiche client ; avis au bureau par e-mail (D9). | Le PDF d'accord sur la fiche client, un e-mail à chaque réponse. |
| 3 | Devis du pipeline, organisations sans Pennylane ; effet sur le lead à cadrer. | Même parcours depuis une fiche lead. |
| 4 | Pipeline avec Pennylane, accord poussé dans Pennylane (D8), après vérification de l'API. | À cadrer. |

Chaque tranche se termine sur un point de validation ; rien d'une tranche suivante n'est commencé avant.

## 10. Tests et contrôles

- `scripts/devis-accord.test.mjs` (dans `audit:quality`) : validation de la réponse, codes ↔ messages
  alignés avec l'edge, **photo du devis sans aucun champ interdit** (devis d'essai garni de prix d'achat,
  marge, notes internes : aucun ne sort), chapitres à prix masqués, bornes.
- `scripts/sav-devis.test.mjs` complété : effet calculé côté serveur, carte planifiée qui ne recule pas.
- Registre des e-mails : le test existant couvre la nouvelle entrée (variables, texte neutre).
- Harnais `scripts/migration-rehearsal/assert-quote-accords.sql` : RLS, `anon` et `authenticated` sans
  écriture ni exécution, ligne figée après réponse, `envoi_id` différent refusé, seconde réponse refusée,
  devis d'une autre organisation refusé, suppression d'un devis répondu refusée.
- Essai annulé en production avant application (bloc `DO` + `RAISE EXCEPTION`), puis
  `permissions-coherence.mjs`.
- Recette dans le navigateur d'Eric (skill `recette-navigateur`) : envoi réel à sa propre adresse,
  réponse sur téléphone, renvoi après modification, lien expiré, refus, organisation sans module
  Communication.

## 11. Ce qui demande le oui d'Eric

1. Le plan de mise en œuvre, tranche par tranche.
2. L'application de la migration en production.
3. Le déploiement de l'edge `devis-accord`, et le redéploiement de `email-essai` (registre modifié).
4. Poser `MDH_DEVIS_SECRET` (facultatif ; le poser plus tard invalide les liens déjà envoyés).
5. Le push du site (retrait de boutons existants : à faire après migration et edge, jamais avant).
6. Tout redéploiement de `chantier-pv` ou `auto-rdv` si l'on bascule leurs jetons sur la pièce partagée.

## 12. Risques

- **Deux vérités avec Pennylane** si l'on ouvre le pipeline trop tôt (§ 2, D8).
- **PDF lourd** (annexes) : refus d'envoi au-delà de 35 Mo, dit à l'écran ; le lien suffit alors.
- **E-mail du client faux ou partagé** : la preuve dit à quelle adresse le lien est parti, pas qui a cliqué.
  C'est la limite d'une signature simple, à assumer.
- **Carte SAV changée entre l'envoi et l'accord** (annulée, passée en projet) : la RPC ne touche qu'une
  carte en statut d'attente ; l'accord est enregistré sur le devis dans tous les cas.
