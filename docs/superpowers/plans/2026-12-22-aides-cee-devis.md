# Aides CEE dans le devis : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** calculer la prime CEE depuis la saisie d'un devis Arpet et la poser en ligne négative, sans bloquer l'envoi du devis.

**Architecture:** le moteur MonsieurDPE calcule ; une edge `aides-calcul` garde le secret et construit la demande ; l'écran
propose le montant et pose la ligne par des fonctions pures (`src/lib/devisAides.js`). Les calculs de totaux, le PDF et la
charge utile Pennylane acceptent déjà une ligne négative (essayé le 2026-12-22) : on ne les modifie pas, on les teste.

**Tech Stack:** React 18, React Query 5, Tailwind, edge Deno (Supabase), tests `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-22-aides-cee-devis-design.md`

## Global Constraints

- Travailler sur `main` dans `C:\Dev\Frontend-Majordhome`, sans worktree. Ne pas utiliser les outils d'aperçu : vérifier par `npx vite build`.
- Aucun commit poussé, secret posé, edge déployée ni module ouvert sans le oui d'Eric (`main` = production).
- Indexer les fichiers un par un : l'arbre contient des modifications étrangères, dont trois copies de `_shared/documents/`.
- Aucun barème dans Arpet, aucun nom ni texte de délégataire, aucune valeur propre à Mayer dans le code.
- Revenus : jamais enregistrés, imprimés, journalisés ni mis en cache ; aucun nom ni adresse envoyé au moteur.
- MaPrimeRénov' n'est jamais déduite. Pas de migration.
- Composant ≤ 500 lignes et ≤ 10 `useState` ; règles métier dans `src/lib/`, imports relatifs avec extension.
- Service `{ data, error }` ; hook déballé par `unwrapResult()` ; clés React Query avec `orgId` en premier.
- Tout nouveau test Node est ajouté à `scripts/tests-audit-quality.txt`.
- Commits terminés par `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- **Moteur contrôlé le 2026-12-22** et en production (`master` de `C:\Dev\DPE`, `8bc3533`) : clés et
  champs HTTP inchangés. MaPrimeRénov' sort à `null` pour les six travaux, Arpet n'affiche donc que son motif.

## Review Focus

1. Le montant de la prime est corrigé dans la ligne : le texte du délégataire doit porter le nouveau montant (tâche 1).
2. Un code postal couvre plusieurs communes : l'utilisateur choisit, on ne devine pas (tâche 3).
3. Le moteur ne sait pas calculer (`null`) : le motif s'affiche, jamais « 0 € » ni une ligne posée (tâche 3).
4. La prime dépasse le coût des travaux, hors prime déjà posée : la fenêtre le signale (tâches 1 et 5).
5. Un administrateur enregistre le modèle de devis, module fermé : les délégataires déjà réglés restent (tâche 4).

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/lib/devisAides.js` (créé) | Tout ce qui touche à la ligne de prime |
| `src/lib/aides/demande.js` (créé) | Formulaire : travaux par famille, préremplissage, contrôle, communes |
| `supabase/functions/aides-calcul/{index.ts,regles.js}` (créés) | Garde, appel du moteur ; règles pures |
| `src/shared/services/aides.service.js`, `src/shared/hooks/useAides.js` (créés) | Accès à l'edge |
| `src/apps/artisan/components/devis/aides/` (créé) | `BlocAides`, `FenetreAides`, `FormulaireAides`, `ResultatAides`, `MontantAide` |
| `src/apps/artisan/pages/settings/devis/DelegatairesCee.jsx` (créé) | Réglage des délégataires |

---

### Task 1: Règles de la ligne de prime

**Files:**
- Create: `src/lib/devisAides.js`
- Modify: `src/lib/devisAccord.js:326`, `src/lib/devisConfig.js` (`typeChapitreDeduit`, `tvaDesLignes`), `src/lib/devisOrdre.js` (`reclasserDansSections`), `src/lib/catalogue/natures.js` (`lignesSansArticle`)
- Test: `scripts/devis-aides.test.mjs` (créé), `scripts/devis-accord.test.mjs`, `scripts/pennylane-quote-payload.test.mjs`, `scripts/devis-document-model.test.mjs`

**Interfaces — Produces** (`src/lib/devisAides.js`, sauf mention) :
- `TITRE_CHAPITRE_AIDES = 'Aides'`
- `estLigneAide(line): boolean` : pas un titre, `reference` commence par `BAR-`, `Number(unit_price_ht) < 0`, `Number(tva_rate) === 0`
- `construireLigneAide({ montant, fiche, date, texte }): object` : `montant` positif, `date` ISO ou null
- `poserLigneAide(lines, ligne): object[]` ; `retirerLignesAide(lines): object[]`
- `changerMontantAide(line, saisie): object` ; `appliquerTva(lines, taux): object[]`
- `coutTravauxTtc(lines, remiseGlobale): number`
- `ligneAChiffrer(line): boolean`, exportée par `src/lib/devisAccord.js` et utilisée par `lignesAChiffrer`

- [x] **Step 1: Écrire `scripts/devis-aides.test.mjs`** avec ces données et assertions :

```js
const titre = (designation) => ({ line_type: 'section_title', designation });
const pac = { line_type: 'product', designation: 'PAC', quantity: 1, unit_price_ht: 10000, tva_rate: 5.5 };
const texte = 'Prime de [Montant] au titre de la fiche [Fiche], barème du [Date].';
const prime = construireLigneAide({ montant: 3545, fiche: 'BAR-TH-171', date: '2026-12-11', texte });

test('ligne de prime : négative, sans TVA, texte rempli', () => {
  assert.equal(prime.designation, 'Prime CEE, fiche BAR-TH-171');
  assert.equal(prime.reference, 'BAR-TH-171');
  assert.equal(prime.line_type, 'product');
  assert.equal(prime.is_freeform, true);
  assert.equal(prime.quantity, 1);
  assert.equal(prime.unit_price_ht, -3545);
  assert.equal(prime.tva_rate, 0);
  assert.equal(prime.description, 'Prime de 3 545,00 € au titre de la fiche BAR-TH-171, barème du 11/12/2026.');
  assert.equal(construireLigneAide({ montant: 200, fiche: 'BAR-TH-112', date: null, texte: '' }).description, '');
});
test('reconnaissance : ni article, ni remise commerciale négative, ni titre', () => {
  assert.equal(estLigneAide(prime), true);
  assert.equal(estLigneAide(pac), false);
  assert.equal(estLigneAide({ ...pac, unit_price_ht: -100 }), false);
  assert.equal(estLigneAide({ ...pac, reference: 'BAR-TH-171' }), false);
  assert.equal(estLigneAide(titre('BAR-TH-171')), false);
});
test('poser : chapitre Aides en fin de devis, puis remplacement sans doublon', () => {
  const un = poserLigneAide([titre('Équipement'), pac], prime);
  assert.deepEqual(un.map((l) => l.designation), ['Équipement', 'PAC', 'Aides', 'Prime CEE, fiche BAR-TH-171']);
  const autre = construireLigneAide({ montant: 500, fiche: 'BAR-TH-172', date: null, texte: '' });
  const deux = poserLigneAide(un, autre);
  assert.equal(deux.length, 4);
  assert.equal(deux[3].unit_price_ht, -500);
});
test('devis type : la prime et son chapitre vide sont retirés, un chapitre Aides garni reste', () => {
  assert.deepEqual(retirerLignesAide(poserLigneAide([titre('Équipement'), pac], prime)).map((l) => l.designation), ['Équipement', 'PAC']);
  assert.equal(retirerLignesAide([titre('Aides'), pac, prime]).length, 2);
});
test('montant corrigé : le texte suit, le signe reste négatif, une saisie vide ne change rien', () => {
  const l = changerMontantAide(prime, '3400,50');
  assert.equal(l.unit_price_ht, -3400.5);
  assert.match(l.description, /^Prime de 3 400,50 € au titre/);
  assert.equal(changerMontantAide(prime, '-100').unit_price_ht, -100);
  assert.equal(changerMontantAide(prime, ''), prime);
  assert.equal(changerMontantAide(prime, '0'), prime);
});
test('TVA du devis : la prime reste à 0 % et ne compte pas dans le taux majoritaire', () => {
  assert.deepEqual(appliquerTva([titre('A'), pac, prime], 10).map((l) => l.tva_rate), [undefined, 10, 0]);
  assert.equal(tvaDesLignes([prime]), null);
  assert.equal(tvaDesLignes([prime, pac]), 5.5);
});
test('coût des travaux : hors prime, après remise globale', () => {
  assert.equal(coutTravauxTtc([titre('A'), pac, prime], 0), 10550);
  assert.equal(coutTravauxTtc([titre('A'), pac, prime], 10), 9495);
});
test('la prime n’est pas un article à créer et reste dans son chapitre au changement de famille', () => {
  assert.deepEqual(lignesSansArticle([prime]), []);
  const suite = reclasserDansSections(poserLigneAide([titre('Équipement'), pac], prime), [titre('Poêle')],
    { typeAvant: typeChapitreDeduit, typeApres: typeChapitreDeduit });
  assert.deepEqual(suite.map((l) => l.designation), ['Poêle', 'PAC', 'Aides', 'Prime CEE, fiche BAR-TH-171']);
  assert.equal(typeChapitreDeduit('Aides'), 'libre');
});
```

- [x] **Step 2: Compléter les tests existants**
  - `devis-accord` : `lignesAChiffrer([{ line_type: 'product', unit_price_ht: -3545 }])` vaut `false` ; avec en plus un produit à `0`, `null` ou `''`, `true`.
  - `pennylane-quote-payload` : la prime sort avec `raw_currency_unit_price: '-3545.00'` et `vat_rate: 'exempt'`, à la création comme au renvoi.
  - `devis-document-model` : PAC à 13 270,14 € HT à 5,5 % et prime de 3 545 € donnent la ligne `-3 545,00 €` et un Total TTC de `10 455,00 €`.
- [x] **Step 3: Lancer** `node --test scripts/devis-aides.test.mjs scripts/devis-accord.test.mjs`. Attendu : échec, module absent et prix négatif bloquant.
- [x] **Step 4: Implémenter.** Montants du texte : format français PDF-safe, espaces ordinaires et deux décimales. `devisConfig.js`, `devisOrdre.js` et `natures.js` importent `estLigneAide`. Dans `reclasserDansSections`, un chapitre qui contient une prime est gardé tel quel en fin de devis.
- [x] **Step 5: Lancer** `npm run sync:tournee-engine` puis les cinq fichiers de tests touchés et `scripts/devis-ordre.test.mjs`, `scripts/devis-config.test.mjs`. Attendu : tout passe ; `_shared/devisAccord.js` est la seule copie nouvelle à indexer.
- [x] **Step 6: Commit** `feat(devis): une prime CEE négative ne bloque plus le devis`

---

### Task 2: La prime dans les écrans existants

**Files:**
- Create: `src/apps/artisan/components/devis/aides/MontantAide.jsx`
- Modify: `DevisLineRow.jsx`, `DevisLecture.jsx:75`, `DevisModal.jsx:90,215`, `DevisStepLines.jsx` (`changerTvaDevis`), `DevisConditions.jsx`, `EnregistrerDevisType.jsx` (`lignesDuDevisType`), tous dans `src/apps/artisan/components/devis/`

**Interfaces:**
- Consumes: tâche 1.
- Produces: `MontantAide({ line, onChange })` : saisie locale, montant positif affiché après un signe « − », `onChange(changerMontantAide(line, saisie))` à la sortie du champ.

- [x] **Step 1:** remplacer les trois tests locaux « à chiffrer » par `ligneAChiffrer`, et `changerTvaDevis` par `appliquerTva`.
- [x] **Step 2:** sur une ligne de prime, `DevisLineRow` affiche `MontantAide` à la place du prix ; quantité, remise et TVA sont désactivées ; « Créer l'article dans la base » n'est pas proposé.
- [x] **Step 3:** `lignesDuDevisType` part de `retirerLignesAide(lines)`.
- [x] **Step 4:** `DevisConditions`, sous la remise globale, si elle est > 0 et qu'une prime est posée : « La remise globale réduit aussi la prime CEE. Passez plutôt par une remise sur chaque ligne. »
- [x] **Step 5:** après une duplication, si le devis porte une prime : `toast.info('Prime CEE recopiée : recalculez-la avant l’envoi.')`.
- [x] **Step 6: Vérifier** `npm run lint` (0 avertissement) et `npx vite build` (succès).
- [x] **Step 7: Commit** `feat(devis): prime CEE lisible et modifiable dans la saisie`

---

### Relecture des tâches 1 et 2 (2026-12-22) : à reprendre avant la tâche 5

- Import d'une offre : un accessoire peut se ranger sous la prime, dans « Aides » (`insererLignesOffre`).
- Aperçu en modification : le total de la ligne garde l'ancien montant jusqu'à l'enregistrement (`total_ht` conservé).
- Prime supérieure au HT des travaux : « --20,00 € » sur la remise du document, « — » dans les listes de devis.
- Remise globale et net HT presque nul : TVA fausse (`computeQuoteTotals`, ratio) ; cas très rare.

### Task 3: Calcul par l'edge

**Files:**
- Create: `supabase/functions/aides-calcul/regles.js`, `supabase/functions/aides-calcul/index.ts`, `src/lib/aides/demande.js`, `src/shared/services/aides.service.js`, `src/shared/hooks/useAides.js`
- Modify: `src/lib/modules.js` (catalogue), `src/shared/hooks/cacheKeys.js`, `supabase/config.toml`
- Test: `scripts/aides-calcul-edge.test.mjs`, `scripts/aides-demande.test.mjs`, `scripts/modules.test.mjs`

**Interfaces — Produces:**
- Module `{ key: 'aides', label: 'Aides CEE', description: 'Calcul de la prime CEE dans le devis.', parDefaut: false, accueil: null, sansReglage: true }`
- Demande : `{ geste, reponses: Record<string,string>, code_insee, type_logement: 'maison'|'appartement', surface, annee_construction: number, residence_principale: boolean, personnes, revenu, remplace_chaudiere_fossile: boolean, cout_ttc }`
- Résultat : `{ cee: { montant: number|null, motif: string|null, coup_de_pouce: boolean, fiche: string|null, date_bareme: string|null, conditions: string|null }, maprimerenov: { montant: number|null, motif: string|null }, classe: string }`. `conditions` = `reserve` de l'aide retenue.
- `regles.js` : `lireDemande(body, anneeCourante): { demande, erreur }`, `construireSituation(demande, commune, anneeCourante)`, `resultatDepuisAides(aides, classe)`, `lireReponseMoteur(status, corps): { data, code, detail }`
- `demande.js` : `gestesDeFamille(cle): string[]`, `demandeInitiale({ client, lead, famille }): object`, `manqueDemande(form, questions): string|null`, `communesDuCodePostal(cp, fetchImpl = fetch): Promise<{ data, error }>`
- `aidesService.gestes(orgId)`, `aidesService.calculer(orgId, demande)` ; `useGestesAides(actif)`, `useCalculAides()`

Codes d'erreur : `module_ferme`, `droit_requis`, `demande_invalide`, `commune_inconnue`, `moteur_indisponible`, `moteur_refus` (avec `detail`, le motif du moteur).

- [x] **Step 1: Écrire les tests de l'edge**
  - `lireDemande` refuse : surface ≤ 0, personnes < 1 ou non entières, revenu négatif ou absent, année absente ou future (le moteur refuse un logement sans période de construction), geste hors des six autorisés, code INSEE hors `/^(\d{5}|2[AB]\d{3})$/`, clé de `reponses` qui ne commence pas par `${geste}.CEE.`. Un revenu de 0 passe.
  - `construireSituation` pour Gaillac (`81099`, `81`, `76`), maison de 110 m² de 1980 : codes entre guillemets doubles, sur les six clés `ménage.` et `logement.` (`commune`, `code département`, `code région`) ; `'logement.type': "'maison'"` ; `"parcours d'aide": "'rénovation énergétique'"` et `'vous.propriétaire.statut': "'propriétaire'"`, sans lesquelles le calcul d'une pompe à chaleur est refusé ; `'logement.période de construction': "'au moins 15 ans'"` ; `'CEE.projet.remplacement chaudière thermique': 'oui'`. Les réponses sont recopiées à l'identique, `'4'` compris.
  - Les trois clés `logement.propriétaire occupant`, `logement.résidence principale propriétaire` et `logement.résidence principale locataire` valent `'oui'`, ou `'non'` hors résidence principale. Périodes : moins de 2 ans, de 2 à 10, de 10 à 15, au moins 15.
  - `resultatDepuisAides` : Coup de pouce 8 227,20 et CEE `null` donnent `{ montant: 8227.2, coup_de_pouce: true, fiche: 'BAR-TH-171', date_bareme: '2026-12-11' }`, la fiche venant de la référence `BAR-TH-171 vA91-6` de l'aide `.CEE`, et `conditions` reprend la réserve du Coup de pouce. CEE 709,02 sans Coup de pouce garde 709,02. Les deux à `null` donnent `montant: null` et le motif, jamais 0.
  - `lireReponseMoteur` : 200 rend les données ; 422 rend `moteur_refus` et le motif ; 401, 500 et un corps illisible rendent `moteur_indisponible` sans détail.
- [x] **Step 2: Écrire les tests de l'écran**
  - `gestesDeFamille('chauffage_pac')` : `gestes.chauffage.PAC.air-eau`, `gestes.chauffage.PAC.géo` ; `climatisation` : `gestes.chauffage.PAC.air-air` ; `poele_granules` : `gestes.chauffage.bois.poêle.à granulés`, `gestes.chauffage.bois.foyer et insert` ; `poele_bois` : `gestes.chauffage.bois.poêle.à bûches`, le même insert ; autre famille : les six.
  - `demandeInitiale` prend le client avant le lead, et laisse vides le revenu, les personnes et la performance.
  - `manqueDemande` nomme le premier champ manquant ; `communesDuCodePostal('81600', faux)` rend toutes les communes, et une erreur de réseau rend `{ data: null, error }`.
  - `modules` : `moduleActif({}, 'aides')` est faux.
- [x] **Step 3: Lancer les trois fichiers.** Attendu : échec, modules absents.
- [x] **Step 4: Implémenter les règles pures et le module**, puis relancer. Attendu : tout passe.
- [x] **Step 5: Écrire `index.ts`** sur le modèle de `dpe-lien/index.ts` : `verify_jwt = true`, `requireOrgMembership`, module `aides`, puis `user_can` sur `devis` (`create` ou `edit`). Action `gestes` : `GET /gestes`, réduit aux six. Action `calculer` : commune relue sur `https://geo.api.gouv.fr/communes/{code_insee}?fields=nom,code,codeDepartement,codeRegion`, puis `POST /menage` et `POST /aides` avec l'en-tête `x-aides-secret`. Secrets `MDH_AIDES_URL` et `MDH_AIDES_SECRET`, délai de 10 s. Réponses HTTP 200 `{ data, error, detail }`. Journaliser le code et le statut, jamais le corps.
- [x] **Step 6: Service et hooks.** `useGestesAides` : clé `aidesKeys.gestes(orgId)`, `staleTime` d'une heure. `useCalculAides` : mutation avec `gcTime: 0`, pour ne garder aucun revenu en cache.
- [x] **Step 7: Vérifier** `npm run sync:tournee-engine`, les tests, `npm run lint`, `npx vite build`.
- [x] **Step 8: Commit** `feat(aides): edge de calcul des aides, module fermé par défaut`

---

### Task 4: Réglage des délégataires

**Files:**
- Create: `src/apps/artisan/pages/settings/devis/DelegatairesCee.jsx`
- Modify: `src/lib/devisConfig.js` (`buildDevisConfig`, `validerDevisConfig`), `src/apps/artisan/pages/settings/DevisSettings.jsx`, `src/apps/artisan/pages/settings/devis/ReglagesDevisPanel.jsx`
- Test: `scripts/devis-config.test.mjs`

**Interfaces — Produces:** `buildDevisConfig(settings).cee = { delegataires: Array<{ nom: string, texte: string }> }`, liste vide par défaut.

- [x] **Step 1: Tests :** sans réglage, `cee` vaut `{ delegataires: [] }` ; une entrée sans nom est écartée à la lecture ; `validerDevisConfig` refuse un nom vide ou en double ; `buildDevisConfig({ devis: config })` rend les mêmes délégataires (aller-retour).
- [x] **Step 2: Lancer** `node --test scripts/devis-config.test.mjs`. Attendu : échec.
- [x] **Step 3: Implémenter.** `depuisConfig` et `versSettings` portent toujours `cee`, module ouvert ou non : l'objet `devis` est enregistré en entier, l'oublier effacerait le réglage.
- [x] **Step 4: Accordéon « Prime CEE »**, visible si le module `aides` est ouvert : ajouter, renommer, supprimer un délégataire ; zone de texte ; trois boutons qui insèrent `[Montant]`, `[Fiche]` et `[Date]` au curseur. Aide : « Texte fourni par votre délégataire, imprimé sous la prime. »
- [x] **Step 5: Vérifier** les tests, `npm run lint`, `npx vite build`.
- [x] **Step 6: Commit** `feat(devis): textes des délégataires CEE dans les réglages`

---

### Task 5: Fenêtre « Calculer les aides »

**Files:**
- Create: `BlocAides.jsx`, `FenetreAides.jsx`, `FormulaireAides.jsx`, `ResultatAides.jsx` dans `src/apps/artisan/components/devis/aides/`
- Modify: `src/apps/artisan/components/devis/CreateDevisModal.jsx`

**Interfaces:**
- Consumes: tâches 1, 3 et 4.
- Produces: `BlocAides({ lead, family, lines, setLines, remiseGlobale, devisConfig })`, monté entre les lignes et `DevisConditions`. Il ne rend rien si le module est fermé ou si le devis n'a aucune ligne chiffrée.

- [x] **Step 1: `BlocAides`** : bouton « Calculer les aides », ou « Recalculer les aides » si une prime est posée. Le client est lu par `useClient(lead?.client_id)`.
- [x] **Step 2: `FormulaireAides`** : les champs de la conception. Une seule commune pour le code postal : choisie d'office ; plusieurs : liste à choisir. Les questions de performance viennent de `useGestesAides`. « Chauffage remplacé » : Chaudière individuelle fioul, Chaudière individuelle gaz, Chaudière individuelle charbon, Chauffage collectif, autre ou aucun (le Coup de pouce exclut le collectif) ; les trois premières valent `remplace_chaudiere_fossile: true`. Sous le revenu : « Sert au calcul, n'est pas enregistré. »
- [x] **Step 3: `ResultatAides`** : montant CEE modifiable, « Coup de pouce compris » le cas échéant, fiche et date du barème, `conditions` en entier (appareil agréé, aucune demande MaPrimeRénov' déposée), motif quand un montant est `null`, MaPrimeRénov' compris. Choix du délégataire s'il y en a, premier choisi d'office. Si le montant dépasse `coutTravauxTtc` : « La prime dépasse le coût des travaux du devis. »
- [x] **Step 4: `FenetreAides`** : `CalqueModal`, un seul état `useReducer` pour la demande. Modifier un champ après un calcul efface le résultat. « Ajouter au devis » reste fermé sans montant > 0 ou sans fiche ; il appelle `poserLigneAide(lines, construireLigneAide(…))`. Coût envoyé : `coutTravauxTtc(lines, remiseGlobale)`.
- [x] **Step 5: Messages d'erreur**, sans fermer la fenêtre ni perdre la saisie : `moteur_refus` affiche le motif du moteur ; `moteur_indisponible` : « Le calcul des aides ne répond pas. Réessayez dans un instant. » ; `commune_inconnue` : « Commune introuvable : choisissez-la dans la liste. »
- [x] **Step 6: Vérifier** `npm run audit:quality` et `npx vite build`.
- [x] **Step 7: Commit** `feat(devis): calculer les aides et poser la prime CEE`

---

### Task 6: Documentation, mise en service et recette

**Files:**
- Modify: `docs/regles/devis-parametrage.md`, `docs/regles/modules-offre.md`, la conception (statut)
- Create: `docs/recette-2026-12-aides-cee-devis.md`

- [x] **Step 1: Fiches de règles** : reconnaissance de la ligne, écrivain unique `poserLigneAide`, une seule prime par devis, `devis.cee` toujours réenregistré, revenus jamais gardés, prix du CEE fixé par le moteur.
- [x] **Step 2: Écrire la recette**, puis commit `docs(aides): règles et recette`.
- [x] **Step 3: Demander une fois l'accord d'Eric** pour toute la mise en service : pousser `main` ; poser les deux secrets, dont Eric saisit lui-même la valeur ; déployer `aides-calcul`, `devis-accord` et `baikal-admin` ; ouvrir le module pour Mayer depuis Baikal.
- [ ] **Step 4: Contrôler** le déploiement Vercel, puis que `aides-calcul` répond 401 sans jeton.
- [ ] **Step 5: Recette avec Eric** : un devis PAC et un devis poêle, du calcul au PDF, à l'accord en ligne et à Pennylane. Témoin : maison de 110 m² à Gaillac, 3 personnes, revenu 32 000 €, chaudière fioul remplacée, PAC air/eau à 140 % ou plus : 8 227,20 €. Comparer les autres montants au moteur, et vérifier que le total Pennylane égale celui d'Arpet au centime.
