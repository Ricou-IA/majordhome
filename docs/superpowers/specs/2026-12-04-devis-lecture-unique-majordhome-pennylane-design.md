# Une lecture des devis, quelle que soit leur origine (Majord'home ou Pennylane)

Date : 2026-12-04 · Statut : approuvée par Eric le 2026-12-04 (les six points du § 11 validés tels que proposés) · Étapes suivantes : plan, migration, relevé, carte de l'assistant.

## 1. Pourquoi

L'assistant (`/assistant`), interrogé sur « les clients qui ont reçu un devis avec des clims Hitachi », n'a lu que les lignes des devis Majord'home et a manqué les devis Pennylane de Mayer. Les devis Pennylane n'ont aujourd'hui que leur en-tête en base (`majordhome.pennylane_quotes`, 26 objets citent « Hitachi ») ; leurs lignes ne sont lues qu'à l'écran, à la demande (`getQuoteLines`), et jamais gardées.

Eric (2026-12-04) :
- toutes les entreprises n'auront pas Pennylane ; à terme elles construisent leurs devis dans Majord'home : **le devis Majord'home est le modèle de référence** ;
- une entreprise qui a Pennylane doit **retrouver le contenu** de ses devis Pennylane.

Le besoin dépasse l'assistant : toute lecture « quels devis, quelles lignes » (statistiques, recherche, fiche client, futur portail) doit avoir une seule réponse, sans savoir d'où vient le devis.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Une vue des devis et une vue des lignes de devis, mêmes colonnes quelle que soit l'origine, avec une colonne `origine`.
- Les lignes des devis Pennylane recopiées en base, en lecture seule, tenues à jour par le balayage existant.
- Sans doublon : un devis Majord'home envoyé à Pennylane apparaît une fois.
- Une entreprise sans Pennylane voit ses devis Majord'home et rien de vide ou de cassé.

**Non-objectifs**
- Importer les devis Pennylane dans `majordhome.quotes` (voir § 4).
- Modifier un devis Pennylane depuis Majord'home, ou ses lignes.
- Changer un écran existant (éditeur de devis, explorateur `/devis`, fiche client) : ils pourront lire les nouvelles vues plus tard, dans un passage à part.
- Historique des versions de lignes (dernière version seulement, § 7.4).

**Anti-objectifs (échec même si « ça marche »)**
- Un devis Pennylane qui devient éditable, numérotable ou renvoyable à Pennylane par un écran de Majord'home.
- Un devis compté deux fois (natif + sa copie Pennylane).
- Un devis dont les lignes n'ont pas pu être lues présenté comme « sans ligne » : on doit savoir qu'on ne sait pas.
- Un échec de lecture des lignes qui empêche la mise à jour des en-têtes (le balayage actuel nourrit le pipeline).
- Une fuite entre entreprises, ou une vue ouverte à `anon`.

## 3. L'existant, mesuré le 2026-12-04 (production `ejqqqwudmizqisdkxohw`)

| | Mayer | Cimaj |
|---|---|---|
| Devis Majord'home (`majordhome.quotes`) | 73 (18 brouillons, 52 envoyés, 1 accepté, 1 refusé) | 3 brouillons |
| dont envoyés à Pennylane (`pennylane_quote_id`) | 54, tous présents dans le miroir | 0 |
| Devis Pennylane du miroir | 711 (77 en attente, 205 expirés, 37 acceptés, 125 facturés, 267 refusés), aucun `missing_since` | — (pas de Pennylane) |
| Lignes natives (`quote_lines`) | 1 184 lignes pour 75 devis (812 produit, 38 main d'œuvre, 334 titres de chapitre) ≈ 16 par devis | |

- **Statut d'un devis envoyé** : sur les 54, 19 ont un statut Majord'home en retard sur Pennylane (10 « envoyé » acceptés dans Pennylane, 1 facturé, 7 refusés, 1 « accepté » refusé dans Pennylane). Pennylane fait foi (règle du module Pennylane).
- **Rattachement d'un devis Pennylane** : 708 / 711 ont un client par `pennylane_sync` (type `client`, `pennylane_id` = `customer_id`) ; 672 ont un lead par `lead_pennylane_quotes` (non éjecté, un seul lead par devis). 16 clients Pennylane correspondent à plusieurs fiches Majord'home (payeurs partagés) : 6 devis concernés, dont 4 tranchés par le client de leur lead.
- **Lecture** : `quotes`, `quote_lines`, `pennylane_quotes` se lisent au niveau membre de l'organisation (policies `quotes_select`, `quote_lines_select`, `plq_select`), plus `baikal_read` (rôle de lecture de Baikal).
- **Lien devis natif ↔ devis Pennylane** : porté deux fois, par `quotes.pennylane_quote_id` et par `pennylane_sync` (type `quote`, écrit par `pushQuote`). Mesuré : 54 liens, identiques des deux côtés, aucun orphelin.
- **Balayage** `pennylane-quotes-sweep` : planifié sur la production (`cron.job`, `*/5`, délai pg_net 120 s, passages réussis ce soir), liste `/quotes` (5 statuts, 100 par page), upsert des en-têtes par `pennylane_quotes_upsert_batch` (service_role), résolution de 40 noms de clients au plus par passage, marque `missing_since`. Un jeton unique `PENNYLANE_API_TOKEN` pour toutes les organisations ayant `settings.pennylane.enabled` (limite existante, hors de ce chantier).

### Forme des lignes Pennylane (documentation V2 lue le 2026-12-04)

`GET /quotes/{id}/invoice_lines` (100 par page, curseur, tri `rank` possible) : `id`, `label`, `description`, `unit` (nullable), `quantity` (chaîne), `raw_currency_unit_price` (prix unitaire HT, chaîne), `discount { type: absolute | relative, value }`, `vat_rate` (code, ex. `FR_200` ; de nouveaux codes peuvent apparaître), `currency_amount_before_tax` (HT), `currency_tax`, `currency_amount` / `amount` (TTC), `product { id, url }` (nullable), `section_rank`, `rank` (nullables), `created_at`, `updated_at`, `custom_fields` (expérimental, ignoré).
`GET /quotes/{id}/invoice_line_sections` : `id`, `title`, `description`, `rank` (unique, peut commencer à 0). Une ligne rejoint sa section par `section_rank` = `rank`. Ordre du PDF : `section_rank` puis `rank`.
**Pas** de référence, de marque, de prix d'achat, de compte comptable sur une ligne. La liste `/quotes` n'a pas de filtre sur `updated_at` ; le devis porte `updated_at`, la doc ne dit pas si une modification de ligne le change.

**Non mesuré sur de vrais devis** : le jeton Pennylane n'est lisible que par les edges. La première passe du relevé (§ 6.4) se fait en mode mesure, sans écrire, et ses chiffres sont relus avant d'écrire quoi que ce soit.

## 4. Approches

| | Ce que c'est | Pour | Contre |
|---|---|---|---|
| **A. Deux écrivains, une lecture** *(recommandée)* | Lignes Pennylane copiées dans une table miroir en lecture seule ; deux vues communes (devis, lignes) qui réunissent les deux origines | Aucun écran d'édition ne voit un devis Pennylane ; le devis Majord'home reste seul modifiable ; une entreprise sans Pennylane n'a qu'une origine ; suit le principe « miroir = lecture, Pennylane = écriture » | Deux tables de lignes, une vue d'union à tenir |
| B. Import dans `quotes` / `quote_lines` | Les devis Pennylane deviennent des lignes de `majordhome.quotes` marquées « importé » | Une seule table | Numérotation, statuts, éditeur, envoi vers Pennylane (POST / PUT) les traiteraient comme des devis à nous : risque de réécrire Pennylane ; chaque écran devrait filtrer « importé » ; le cycle Pennylane (statut, deadline) se battrait avec les déclencheurs natifs |
| C. Lecture à la demande | L'assistant (ou une fonction) appelle Pennylane au moment de la question | Rien à stocker | L'assistant n'appelle jamais Pennylane (règle) ; 711 appels par question ; aucune requête SQL possible |

B et C sont écartées pour les raisons ci-dessus. **A est retenue (Eric, 2026-12-04).**

## 5. Le modèle

### 5.1 Table miroir des lignes Pennylane : `majordhome.pennylane_quote_lines`

Une ligne par ligne Pennylane **et** une par section (la section devient une ligne `section_title`, comme dans un devis Majord'home : même lecture pour les deux origines).

| Colonne | Type | Source Pennylane |
|---|---|---|
| `org_id` | uuid, NOT NULL | organisation du devis (core), FK `pennylane_quotes (org_id, pennylane_quote_id)` ON DELETE CASCADE |
| `pennylane_quote_id` | bigint NOT NULL | devis |
| `pennylane_line_id` | bigint NOT NULL | `id` de la ligne, ou de la section |
| `line_type` | text NOT NULL | `section_title` pour une section, `product` pour une ligne (Pennylane ne distingue pas main d'œuvre et produit) |
| `sort_order` | integer NOT NULL | rang calculé par le relevé : sections dans l'ordre de `rank`, chaque section suivie de ses lignes par `rank`, lignes sans section en tête (comme le PDF) ; 0, 1, 2… |
| `section_rank` | integer | `section_rank` de la ligne, `rank` de la section |
| `designation` | text | `label` (section : `title`) |
| `description` | text | `description` |
| `unit` | text | `unit` |
| `quantity` | numeric | `quantity` |
| `unit_price_ht` | numeric | `raw_currency_unit_price` |
| `discount_type` | text | `discount.type` (`relative` \| `absolute`) |
| `discount_value` | numeric | `discount.value` |
| `vat_code` | text | `vat_rate` brut (ex. `FR_200`) |
| `tva_rate` | numeric | taux lu dans le code (`FR_200` → 20.00) ; NULL si le code n'est pas reconnu (jamais 0 deviné) |
| `total_ht` | numeric | `currency_amount_before_tax` |
| `total_tva` | numeric | `currency_tax` |
| `total_ttc` | numeric | `currency_amount` |
| `pennylane_product_id` | bigint | `product.id` |
| `pl_updated_at` | timestamptz | `updated_at` |
| `synced_at` | timestamptz NOT NULL DEFAULT now() | |

Clé primaire `(org_id, pennylane_quote_id, pennylane_line_id, line_type)` (l'identifiant d'une section et celui d'une ligne peuvent se croiser). Index `(org_id, pennylane_quote_id, sort_order)`.

**État du relevé, par devis** : trois colonnes ajoutées à `majordhome.pennylane_quotes` — `lines_synced_at` (dernier relevé réussi), `lines_pl_updated_at` (le `pl_updated_at` du devis au moment de ce relevé), `lines_error` (code du dernier échec, NULL sinon). « Lignes connues » = `lines_synced_at IS NOT NULL`. Un devis jamais relevé ou en échec n'est **pas** un devis sans ligne.

**Accès** : RLS activée ; SELECT sous `majordhome.role_can(org_id, 'devis', 'view')` (proposé, § 11 point 1 — le miroir des en-têtes, lui, est lisible par tout membre) ; pas de `baikal_read` (à ajouter seulement si Baikal en a l'usage) ; aucune policy d'écriture ; `GRANT SELECT … TO service_role` ; rien pour `anon`.

**Écrivain unique** : `public.pennylane_quote_lines_replace(p_org_id uuid, p_rows jsonb)` — SECURITY DEFINER, `SET search_path = majordhome, public`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE TO service_role` (le corps porte `org_id`). Pour chaque devis du lot `[{ pennylane_quote_id, pl_updated_at, lignes: [...] }]`, dans une transaction : DELETE des lignes du devis, INSERT des nouvelles, mise à jour de `lines_synced_at` / `lines_pl_updated_at`, `lines_error = NULL`. Un devis absent de `pennylane_quotes` pour cette organisation est refusé (`devis_inconnu`). Une seconde RPC `pennylane_quote_lines_mark_error(p_org_id, p_pennylane_quote_id, p_code)` note un échec sans toucher aux lignes déjà connues.

### 5.2 Vue commune des devis : `public.majordhome_quotes_all`

`WITH (security_invoker = true)`, `REVOKE ALL … FROM PUBLIC, anon`, `GRANT SELECT TO authenticated, service_role`. Union de deux branches :

- **origine `majordhome`** : toutes les lignes de `majordhome.quotes` ;
- **origine `pennylane`** : les lignes de `pennylane_quotes` **sans** devis Majord'home lié dans la même organisation. *(Choix du constructeur, à vérifier)* « lié » = `quotes.pennylane_quote_id` **ou** `pennylane_sync` type `quote` : un lien présent d'un seul côté (échec partiel de `pushQuote`) suffit à écarter la copie, pour ne jamais compter un devis deux fois. Le harnais et le premier relevé comptent les liens qui se contredisent (0 aujourd'hui). `quotes.pennylane_quote_id` est en `text` : comparaison sur `pennylane_quote_id::text`.

| Colonne | origine majordhome | origine pennylane |
|---|---|---|
| `cle` (text, unique) | `'mdh:' \|\| id` | `'pl:' \|\| pennylane_quote_id` |
| `origine` | `majordhome` | `pennylane` |
| `org_id` | `org_id` | `org_id` |
| `quote_id` (uuid) | `id` | NULL |
| `pennylane_quote_id` (bigint) | `pennylane_quote_id::bigint` | `pennylane_quote_id` |
| `quote_number` | `quote_number` | `quote_number` |
| `subject` | `subject` | `pdf_invoice_subject` |
| `quote_date` | `sent_at::date`, sinon `created_at::date` | `quote_date` |
| `validity_date` | `validity_date` | `deadline` |
| `total_ht` / `total_ttc` | `total_ht` / `total_ttc` | `amount_ht` / `amount_ttc` |
| `status_source` | `status` natif, **ou statut Pennylane du miroir s'il est envoyé** | `status` |
| `statut` | voir § 5.4 | voir § 5.4 |
| `client_id` | `client_id` | client du lead s'il en a un, sinon le client unique de `pennylane_sync` pour ce `customer_id`, sinon NULL |
| `lead_id` | `lead_id` | lead de `lead_pennylane_quotes` non éjecté |
| `intervention_id` | `intervention_id` | NULL |
| `lignes_connues` (bool) | true | `lines_synced_at IS NOT NULL` |
| `supprime_dans_pennylane_depuis` | `missing_since` du miroir si envoyé | `missing_since` |
| `created_at`, `updated_at` | `created_at`, `updated_at` | `pl_created_at`, `pl_updated_at` |

Pas de note interne, de conditions, ni de commentaire (ils restent dans `majordhome_quotes`). Les devis Pennylane archivés (`archived_at`) et ceux marqués absents restent dans la vue : on ne les efface jamais (§ 7.3).

### 5.3 Vue commune des lignes : `public.majordhome_quote_lines_all`

Même posture (`security_invoker`, pas d'`anon`). Une ligne de vue par ligne de devis, rattachée à `majordhome_quotes_all` par `cle`.

| Colonne | origine majordhome | origine pennylane |
|---|---|---|
| `cle`, `origine`, `org_id`, `quote_id`, `pennylane_quote_id` | du devis | du devis |
| `sort_order` | `sort_order` | `sort_order` |
| `line_type` | `product` \| `labor` \| `section_title` | `product` \| `section_title` |
| `chapitre` | titre de la dernière ligne `section_title` qui précède (fenêtre sur `sort_order`) | titre de la section de `section_rank` |
| `designation`, `description`, `unit`, `quantity`, `unit_price_ht` | idem | idem |
| `reference` | `reference` | NULL |
| `brand` | `brand` | NULL (aucune marque chez Pennylane : la marque se cherche dans `designation` / `description`) |
| `catalog_item_id` | `catalog_item_id` | NULL |
| `remise_pourcent` | `discount_percent` | `discount_value` si `relative` |
| `remise_montant` | NULL | `discount_value` si `absolute` |
| `tva_rate` | `tva_rate` | `tva_rate` (NULL si code inconnu) |
| `total_ht`, `total_tva`, `total_ttc` | idem | idem |

**Prix d'achat et marge ne figurent pas** dans la vue commune (proposition) : ils restent dans `majordhome_quote_lines`, où l'écran les masque selon le droit `devis · marges`. Les lignes d'un devis Majord'home envoyé à Pennylane sont celles de Majord'home (plus riches : marque, article, caractéristiques ; un chapitre à prix masqués devient UNE ligne chez Pennylane) — on ne relève donc pas les lignes Pennylane de ces devis.

### 5.4 Statut commun

Liste commune : `brouillon`, `en_attente`, `valide`, `refuse`, `autre`.
- devis Pennylane, ou devis Majord'home envoyé (statut lu dans le miroir) : `majordhome.quote_status_bucket(status)` → `pending` = `en_attente`, `validated` = `valide`, `refused` = `refuse`, `other` = `autre`. Aucune liste de statuts recopiée.
- devis Majord'home non envoyé : une petite fonction `majordhome.quote_native_status_bucket(text)` traduit le vocabulaire natif (`brouillon` → `brouillon`, `envoye` → `en_attente`, `accepte` → `valide`, `refuse` → `refuse`, autre → `autre`). C'est la seule définition du statut natif, à côté de `quote_status_bucket`.
- `brouillon` n'existe que pour un devis Majord'home jamais envoyé : un brouillon Pennylane n'est pas dans le miroir (statut non filtrable chez Pennylane).

## 6. Le relevé des lignes (dans `pennylane-quotes-sweep`)

### 6.1 Quand un devis est relevé
Un devis du miroir est « à relever » si : pas de devis Majord'home lié (§ 5.3), et `lines_synced_at IS NULL` ou `lines_pl_updated_at IS DISTINCT FROM pl_updated_at`. Un devis en échec est retenté au plus tôt une heure après (`lines_error` + date du dernier essai — colonne `lines_tried_at`). **Filet** (§ 11 point 2) : un devis encore en attente (`pending`, `expired`) dont les lignes ont plus de 7 jours est relu même si `updated_at` n'a pas bougé (≈ 280 devis, ≈ 40 relectures par jour), au cas où modifier une ligne ne change pas `updated_at` chez Pennylane. Une RPC `pennylane_quotes_lines_due(p_org_id, p_limit)` (service_role) rend la liste, les plus récents d'abord (`pl_updated_at DESC`), pour que les devis en cours de vente passent avant le stock.

### 6.2 Après les en-têtes, jamais avant
L'étape vient à la fin de `sweepOrg`, après l'upsert, la normalisation des échéances, la résolution des noms et `mark_missing`, dans son propre `try` : une erreur y est rapportée (`lines_error` dans la réponse JSON) et n'empêche ni ne défait rien de ce qui précède.

### 6.3 Débit et plafond
- Par devis : `GET /quotes/{id}/invoice_lines?limit=100&sort=rank` (pagination si plus de 100 lignes) ; `GET /quotes/{id}/invoice_line_sections?limit=100` **seulement** si au moins une ligne porte un `section_rank`.
- Au plus **30 devis par passage** et un budget de **45 s** (le cron attend 120 s la réponse ; l'étape s'arrête bien avant) pour l'étape (aucun nouveau devis entamé au-delà), 2 appels de front avec la file existante (`callPennylane` gère déjà le 429) : environ 60 appels, sous 25 requêtes / 5 s, loin des 150 s du plafond.
- Reprise du stock : 657 devis (711 moins les 54 natifs) ÷ 30 ≈ 22 passages ≈ 2 h à raison d'un passage toutes les 5 min. Ensuite, quelques devis par passage.
- Écriture par lots de 10 devis vers `pennylane_quote_lines_replace` : un lot refusé n'arrête pas les suivants, chaque devis du lot en échec reçoit `pennylane_quote_lines_mark_error`.

### 6.4 Règles pures et mode mesure
- Module pur `src/lib/pennylane/lignesDevis.js` (copié pour Deno par `sync:tournee-engine`, testé `scripts/pennylane-lignes-devis.test.mjs`) : lecture d'une ligne et d'une section, conversion des nombres en chaîne, taux de TVA lu dans le code (reprend `parseVatRate` de `pennylane.service.js`, qui l'importera ensuite au lieu de le redéfinir), calcul de `sort_order`, contrôle « somme des HT des lignes = HT du devis » (écart > 0,05 € signalé dans le résultat, jamais bloquant : une remise globale du devis peut l'expliquer).
- **Trois modes**, secret `MDH_PL_QUOTE_LINES` : absent (ou toute autre valeur) ⇒ `off`, aucun appel — le déploiement ne change rien ; `mesure` ⇒ l'étape lit 30 devis, n'écrit rien, rend des chiffres (lignes, sections, codes TVA inconnus, unités vues, remises, écarts de total, devis de plus de 100 lignes, durée) ; `ecrire` ⇒ écriture. On relit les chiffres de la mesure avec Eric avant de passer à `ecrire`. *(Ajusté à la construction : le plan avait d'abord `mesure` par défaut, ce qui aurait relu 30 devis toutes les 5 minutes sans rien écrire.)*

## 7. Cas particuliers

1. **Devis Majord'home envoyé à Pennylane** : apparaît une fois, origine `majordhome`, lignes de Majord'home, statut de Pennylane. Si ses lignes ont été modifiées dans Pennylane, la vue ne le voit pas (limite connue ; un contrôle d'écart pourra comparer les totaux plus tard).
2. **Entreprise sans Pennylane** : la branche `pennylane` est vide, la vue ne rend que l'origine `majordhome` ; le relevé ne la parcourt pas (`settings.pennylane.enabled`).
3. **Devis supprimé dans Pennylane** : jamais effacé. `missing_since` (existant) est repris en `supprime_dans_pennylane_depuis` ; ses lignes restent. Le relevé ne le retente pas (absent de la liste).
4. **Historique** : dernière version seulement (remplacement entier des lignes d'un devis). L'historique des montants existe déjà côté pipeline (`lead_quote_revisions`).
5. **Lignes inconnues** : `lignes_connues = false` dans la vue des devis. Une requête « devis dont une ligne cite X » doit le dire ; la note de l'assistant le rappelle.
6. **Client ambigu** (client Pennylane partagé par plusieurs fiches, 6 devis aujourd'hui) : client du lead, sinon NULL — jamais une fiche choisie au hasard, jamais une ligne dédoublée.

## 8. Assistant

- Régénérer la carte (`node scripts/assistant/carte-base.mjs --env .env.local`) : les deux vues y entrent ; vérifier que la vue des lignes ne liste pas de valeurs (désignations = texte libre, au-delà de 20 valeurs : rien n'est listé).
- Note dans `src/lib/assistant/notesBase.js` : « Pour toute question sur les devis ou leur contenu, lire `majordhome_quotes_all` et `majordhome_quote_lines_all` (toutes origines) ; `majordhome_quotes` / `majordhome_quote_lines` ne portent que les devis faits dans Majord'home. Une marque se cherche dans `brand`, `designation`, `description` et l'objet du devis. `lignes_connues = false` : contenu pas encore relevé. » Puis sync + redéploiement de `assistant-base` (sur le oui d'Eric).
- `COLONNES_LIENS` : la colonne `quote_id` mène à un devis Majord'home ; pour un devis Pennylane, `lead_id` / `client_id` restent les liens (pas de changement de `liens.js`).
- Rejouer la question Hitachi en lecture seule (banc ou `--releve`) après le relevé du stock.

## 9. Livraison, un geste à la fois (chacun sur le oui d'Eric)

1. Migration versionnée (table, colonnes d'état, deux RPC d'écriture, RPC `lines_due`, fonction de statut natif, deux vues, droits), répétée sur `scripts/migration-rehearsal/` avec un harnais `assert-devis-lecture-unique.sql` : RLS (un membre de Cimaj ne voit aucune ligne de Mayer), `anon` sans droit sur les vues et sans `EXECUTE`, `authenticated` sans `EXECUTE` sur les RPC, remplacement atomique, anti-doublon, devis Cimaj sans Pennylane visibles. Ajouter les nouvelles fonctions et tables à `snapshot.mjs`.
2. Application en production (après essai annulé).
3. Déploiement de `pennylane-quotes-sweep` en mode mesure ; lecture des chiffres.
4. Passage en mode `ecrire` (secret `MDH_PL_QUOTE_LINES=ecrire`) ; suivi de la reprise du stock (`count(*) filter (where lines_synced_at is null)`).
5. Carte de l'assistant + note, sync, redéploiement de `assistant-base`.

## 10. Laissé au constructeur
Noms internes des fonctions TypeScript, découpage du module pur, forme exacte du JSON de mesure, index secondaires si une requête de l'assistant les réclame.

## 11. Décisions d'Eric (2026-12-04 : « Oui, les six »)
1. **Qui lit les lignes Pennylane ?** La règle du projet veut une lecture sous `role_can(org, 'devis', 'view')` pour toute nouvelle ressource ; le technicien n'a pas `devis.view` par défaut. Mais les devis natifs (`quotes_select`, `quote_lines_select`) et les en-têtes Pennylane se lisent aujourd'hui par tout membre. Proposé : la nouvelle table sous `role_can(…, 'devis', 'view')` ; aligner `quotes` / `quote_lines` / `pennylane_quotes` sur la même règle dans un passage à part (sinon la vue commune donne des droits différents selon l'origine jusqu'à ce passage).
2. **Modifier une ligne dans Pennylane change-t-il la date de mise à jour du devis ?** Inconnu. Proposé : le filet du § 6.1 d'office, plus une vérification par Eric sur un devis d'essai (modifier une ligne, on regarde `updated_at`) ; si la date bouge, le filet peut être retiré.
3. **Statut d'un devis Majord'home envoyé** : celui de Pennylane (proposé — 19 sur 54 divergent aujourd'hui).
4. **Prix d'achat hors de la vue commune** (proposé).
5. **Dernière version des lignes seulement**, pas d'historique (proposé).
6. **Le relevé saute les 54 devis natifs** envoyés à Pennylane (proposé) : leurs lignes Majord'home font foi.
