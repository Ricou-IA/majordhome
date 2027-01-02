# Un devis ouvert n'expire jamais

Plan de réalisation, 01/01/2027. Statut au 02/01/2027 : migration appliquée, balayage déployé, essai réel réussi sur un devis, écran mis en ligne. **Le réglage est éteint : c'est à Eric de le cocher.**
Remplace le cahier des charges « Prolonger des devis expirés depuis Arpet », qui prévoyait une fenêtre de prolongation à la main.

Le dépôt est public : ni nom de client, ni numéro de devis, ni clé, ni secret dans ce fichier, dans le code ou dans les commits.

## 1. Le problème

Pennylane passe un devis en « expiré » quand son échéance est dépassée. Un devis expiré ne peut plus être accepté ni refusé : il faut d'abord rallonger sa date à la main. Ce statut n'apprend rien à Eric et il bloque deux gestes utiles.

**But :** un devis en attente le reste jusqu'à ce qu'il soit accepté ou refusé.

Relevé en base le 01/01/2027, pour l'organisation pilote :

| Devis | Nombre |
|---|---|
| Expirés, donc bloqués | 223 |
| dont émis depuis le 01/09/2026 | 114 |
| En attente | 76 |
| Ouverts dont l'échéance tombe au plus tard le 31/01/2027 | 288 sur 299 |

Une prolongation à la main serait donc à refaire chaque mois.

## 2. La règle

1. **Devis concernés :** statut en attente ou expiré, échéance atteinte ou dépassée.
2. **Nouvelle échéance :** la fin du mois, avec au moins 15 jours devant. Le délai va de 15 à 45 jours.
3. **Devis jamais touchés :** accepté, facturé, refusé, archivé ou disparu de Pennylane.
4. **Échéance encore à venir :** jamais modifiée. Une date fixée plus loin par quelqu'un est respectée.
5. **Seule l'échéance est envoyée.** Jamais de ligne, de montant, de client ni de statut.
6. **Réglage par entreprise, éteint par défaut.**

| Jour du passage | Nouvelle échéance |
|---|---|
| 01/01/2027 | 31/01/2027 |
| 16/01/2027 | 31/01/2027 |
| 17/01/2027 | 28/02/2027 |
| 31/01/2027 | 28/02/2027 |
| 28/02/2027 | 31/03/2027 |

**Pourquoi la fin du mois en cours et non la fin du mois suivant :** l'e-mail de vœux du 24/12/2026 annonce aux clients que leur devis reste valable jusqu'à fin janvier 2027. Mise en route avant le 17/01, la règle donne cette date.

**Conséquence à accepter :** un devis prolongé engage de nouveau l'entreprise sur son prix, y compris un devis de mars 2026. Un devis mort doit être refusé, ce qui redevient possible.

## 3. Décisions qui changent par rapport au cahier des charges

| Avant | Maintenant | Raison |
|---|---|---|
| Aucune migration, aucune fonction serveur | Une migration et un redéploiement de `pennylane-quotes-sweep` | L'automatisme tourne sans écran ouvert |
| Ne pas modifier le balayage | Le balayage applique la règle | Il passe déjà toutes les 5 minutes et sait modifier une échéance |
| Sauvegarde des anciennes dates en CSV | Journal en base, écrit avant chaque modification | Le CSV suppose quelqu'un devant l'écran |
| Relire chaque devis avant de le modifier | La copie locale vient d'être rafraîchie dans le même passage | Une seconde lecture doublerait les appels |

La règle « émission + 3 mois » (`pl_quote_target_deadline`, secret `MDH_PL_APPLY_DEADLINES`) est retirée : une seule règle d'échéance doit exister. Elle est éteinte aujourd'hui (`apply_deadlines: false` au passage du 01/01/2027) et ne débloquerait que 79 devis sur 223.

## 4. Fonctionnement

À chaque passage, après la mise à jour de la copie locale :

1. Si le réglage est éteint, rien ne se passe. La base le vérifie elle-même.
2. La base réserve au plus 40 devis à prolonger et inscrit chacun au journal avec son ancienne échéance.
3. Le balayage envoie `PUT /quotes/{id}` avec `{ "deadline": "AAAA-MM-JJ" }`, 3 devis par seconde au plus. La limite de Pennylane est de 25 requêtes par tranche de 5 secondes, partagée avec le reste d'Arpet.
4. Il contrôle la réponse : échéance égale à celle demandée, montant HT inchangé.
5. Il inscrit le résultat au journal. La copie locale se met à jour au passage suivant.

Les 224 devis à traiter le 01/01 partent en 6 passages, soit une demi-heure. Ensuite, le gros du travail tombe le dernier jour de chaque mois.

### En cas de problème

| Situation | Ce qui se passe |
|---|---|
| Un devis est refusé par Pennylane | Il est noté en échec et retenté 24 heures plus tard. Les autres continuent |
| La réponse ne permet pas de vérifier la date ou le montant | Le devis est noté en échec et le passage s'arrête |
| Limite de débit (429) | Le passage s'arrête. Les réservations restantes sont effacées et reprises 5 minutes plus tard |
| Clé refusée (401 ou 403) | Le passage s'arrête. Le devis en cours est noté en échec, les autres réservations sont effacées |
| Le montant HT renvoyé diffère | Toutes les prolongations s'arrêtent pendant 24 heures et l'écran le signale |
| Panne entre l'envoi et le résultat | L'ancienne échéance est déjà au journal. Les passages suivants prennent d'autres devis. Après une heure, la copie locale dit si Pennylane avait pris la date |
| Copie locale vieille de plus de 10 minutes | Aucun devis n'est prolongé |

## 5. Écran

Réglages → Facturation Pennylane, nouvelle section sous « Intégration » :

```text
ÉCHÉANCE DES DEVIS

[ ] Prolonger les devis restés sans réponse

    Quand un devis en attente arrive à son échéance, Arpet la repousse dans
    Pennylane à la fin du mois, avec 15 jours au moins. Vous pouvez ainsi
    l'accepter ou le refuser à tout moment.
    Vos prix restent valables jusqu'à la nouvelle date.

    226 prolongations ces 30 derniers jours.
```

En cas d'échec, le numéro du devis et la raison s'affichent dessous. Un bandeau rouge annonce une suspension et nomme le devis en cause. L'écran reste réservé à l'administrateur, comme aujourd'hui.

## 6. Lots

### Lot 1 : base

| Fichier | Action |
|---|---|
| `supabase/migrations/20270109_1_devis_sans_expiration.sql` | Nouveau |
| `scripts/migration-rehearsal/assert-devis-sans-expiration.sql` | Nouveau |
| `scripts/export-entreprise/classement.mjs` | Classer la nouvelle table |

Contenu de la migration :
- `majordhome.pl_devis_nouvelle_echeance(p_jour date)` : seule définition de la date, `date_trunc('month', p_jour + 15)` puis dernier jour de ce mois.
- Table `majordhome.pennylane_devis_prolongations` : organisation, devis, ancienne et nouvelle échéance, résultat (`en_cours`, `prolonge`, `echec`, `interrompu`), raison, statut renvoyé, heures. Lecture sous `role_can(org_id, 'devis', 'view')`, aucune écriture par un membre.
- Vue `public.majordhome_pennylane_devis_prolongations`, `security_invoker = true`.
- `public.pennylane_devis_prolonger_reserver(p_org_id, p_limite, p_essai)` : choisit les devis et les inscrit au journal en une seule opération. `p_essai` limite le passage à un devis.
- `public.pennylane_devis_prolonger_noter(p_org_id, p_rows)` : inscrit les résultats.
- Les deux fonctions sont réservées à `service_role`. « Aujourd'hui » se lit à l'heure de Paris.

Cas couverts :
- les cinq dates du tableau de la section 2 ;
- échéance du jour (prise) et du lendemain (laissée) ;
- devis accepté, facturé, refusé, archivé, disparu, d'une autre organisation ;
- échec de moins de 24 heures, réservation en cours, limite de 40, essai sur un seul devis ;
- refus pour `anon`, pour un membre connecté et pour un membre d'une autre organisation.

La migration est répétée sur une base PostgreSQL locale et jetable. La photo de la production demande une clé absente de cette session : les quelques tables utiles sont reconstruites d'après leur structure réelle, lue en lecture seule.

**Fait le 02/01/2027 :** migration répétée deux fois de suite, contrôles passés. Seize erreurs introduites exprès dans la règle sont toutes détectées. Huit passages lancés ensemble ne prennent jamais le même devis. 224 devis d'essai partent en 6 passages, une fois chacun. Le retour arrière ne laisse rien.

**Reste :** la répétition sur la photo complète de la production, si Eric la souhaite, depuis un poste qui a la clé.

**Point de validation :** Eric lit le SQL complet et la liste des devis qui seraient pris.

### Lot 2 : balayage

| Fichier | Action |
|---|---|
| `supabase/functions/pennylane-quotes-sweep/prolongation.ts` | Nouveau |
| `supabase/functions/pennylane-quotes-sweep/prolongation.test.ts` | Nouveau, avec un faux Pennylane |
| `supabase/functions/pennylane-quotes-sweep/index.ts` | Appeler la prolongation, retirer la règle des 3 mois |

Cas couverts : réglage éteint, seule l'échéance envoyée, devis en échec isolé, arrêt sur 401, 403 et 429, montant différent, échéance renvoyée différente, rythme respecté.

Une panne de la prolongation n'empêche ni la mise à jour de la copie locale ni le relevé des lignes.

**Fait le 02/01/2027 :** 14 tests sur la prolongation, 6 tests existants sur les lignes. Essai complet avec le vrai balayage, la vraie migration sur une base jetable et un faux Pennylane : réglage éteint, aucun envoi ; essai sur un devis, un seul envoi avec la date seule ; 91 devis prolongés une fois chacun en 3 passages ; montant différent, arrêt ; migration absente, la copie locale se met à jour quand même.

La documentation de Pennylane confirme que l'échéance peut être envoyée seule et que la réponse contient la date, le statut et le montant HT.

**Essai sur un seul devis (lot 4) :** le corps `{ "essai_devis": <identifiant Pennylane> }` limite le passage à ce devis, même réglage éteint.

**Point de validation :** tests verts. Rien n'est déployé.

### Lot 3 : réglage

| Fichier | Action |
|---|---|
| `src/apps/artisan/pages/settings/pennylane/EcheanceDevisSection.jsx` | Nouveau |
| `src/apps/artisan/pages/settings/pennylane/FacturationTab.jsx` | Afficher la section, enregistrer le réglage |
| `src/shared/hooks/useOrgSettings.js` | Lire `settings.pennylane.devis_sans_expiration` |
| `src/shared/services/pennylaneQuotes.service.js`, `src/shared/hooks/usePennylane.js`, `src/shared/hooks/cacheKeys.js` | Lire le journal |
| `src/lib/prolongationDevis.js`, `scripts/prolongation-devis.test.mjs`, `scripts/tests-audit-quality.txt` | Nouveau : phrases et tri des échecs, avec leur test |

**Fait le 02/01/2027 :** écran ouvert dans la vraie application avec un serveur factice, sur ordinateur et sur téléphone. Cocher puis enregistrer garde le reste du bloc Pennylane. Un compte non administrateur n'y accède pas.

**Point de validation :** Eric voit l'écran avant toute mise en ligne.

### Lot 4 : mise en route

Chaque ligne a attendu l'accord d'Eric.

1. **Fait.** Migration appliquée et vérifiée : droits conformes, code des fonctions identique au dépôt, aucun devis pris réglage éteint.
2. **Fait.** `pennylane-quotes-sweep` redéployée (version 47, `verify_jwt = false`), code en ligne identique au dépôt. Passages suivants : 772 devis lus, aucun prolongé.
3. **Fait.** Essai réel sur un devis expiré. Il repasse en attente, avec la nouvelle échéance. Date d'émission, montant et lignes inchangés, aucun e-mail.
4. **Fait.** Site mis en ligne avec le reste de la branche.
5. Eric coche le réglage. Contrôle du bilan une demi-heure plus tard.

**E-mails au client, vérifié dans Pennylane :** sur 106 devis dont l'échéance est à 3 mois pile (campagne du 07/08/2026), dont 48 déjà envoyés par e-mail, aucun e-mail n'est parti le 7 ni le 8 août. La seule séquence de relance de Pennylane n'est active sur aucun client.

**PDF :** Pennylane le refabrique à chaque changement d'échéance, avec sa présentation du jour. Le texte et les prix ne changent pas, le nombre de pages peut changer. Le lien déjà envoyé au client montre la nouvelle version, avec la nouvelle date d'expiration.

#### Recette d'Eric

- [ ] **C1. Refuser le devis d'essai.** Dans Pennylane, refuser le devis prolongé. Attendu : le refus est accepté, et le devis passe en refusé dans Arpet en 5 minutes.
- [ ] **C2. Voir le réglage.** Paramètres → Pennylane → onglet Pennylane. Attendu : la section « Échéance des devis », case décochée, « 1 prolongation ces 30 derniers jours ».
- [ ] **C3. Allumer.** Cocher, enregistrer, revenir une demi-heure plus tard. Attendu : environ 225 prolongations de plus, aucun échec.
- [ ] **C4. Contrôler un devis au hasard.** Dans Pennylane : en attente, échéance au 31/01/2027, même montant.

### Lot 5 : ménage

- Migration `20270111_1` (les numéros précédents sont pris par le chantier des droits) : supprimer `pl_quote_target_deadline` et le calcul des 3 mois dans `pennylane_quotes_upsert_batch`.
- Retirer le secret `MDH_PL_APPLY_DEADLINES` s'il existe.
- Proposer la règle pour `docs/regles/pennylane.md` dans `.claude/proposed-updates.md`.

## 7. Effets vérifiés sur le reste d'Arpet

- **Pipeline :** expiré et en attente sont dans le même groupe (`quote_status_bucket`). Aucune carte ne change de colonne.
- **Relance automatique :** elle dépend de la date d'envoi du devis et de la colonne de la carte. Une prolongation n'ajoute aucun e-mail d'Arpet.
- **Historique des devis :** un changement d'échéance ou de statut ne crée ni révision ni activité.
- **Relevé des lignes :** chaque devis prolongé est relu une fois, 30 par passage.
- **Explorateur des devis :** la colonne « Expiré » se vide. Elle reste en place.

## 8. Limites et points ouverts

1. **E-mail envoyé par Pennylane :** aucun constaté, voir le lot 4.
2. **Devis faits dans Arpet :** ils ont leur propre date de validité. 13 des 114 devis expirés depuis septembre sont dans ce cas. Ils seront débloqués dans Pennylane, mais l'accord en ligne d'Arpet restera fermé. Sujet à traiter à part.
3. **Accepter au moment précis du passage :** si un devis est accepté dans Pennylane pendant les quelques secondes du passage, son échéance peut encore être repoussée. Son statut, lui, n'est pas envoyé.
4. **Retour en arrière :** décocher le réglage arrête tout. Les anciennes dates restent au journal. Aucun écran ne les restaure.

## 9. Hors de ce plan

- Refuser plusieurs devis d'un coup depuis Arpet. L'API de Pennylane propose ce changement de statut. Ce serait la suite logique pour trier les 109 devis expirés émis avant septembre.
- Actualiser le prix, la TVA ou les aides d'un ancien devis.

## 10. Contrôles avant chaque commit

```powershell
npm run lint
```

```powershell
npm run audit:quality
```

```powershell
npm run build
```

## 11. Dette voisine, signalée et non corrigée

- Le proxy Pennylane accepte une modification de devis de tout membre de l'organisation. La réserve à l'administrateur n'existe qu'à l'écran.
- L'explorateur lit au plus 1 000 devis, sans le dire au-delà. Il y en a 772, et une centaine de plus par mois.
- L'explorateur affiche les devis archivés dans Pennylane (8 le 01/01/2027).
