# Mensualisation — présentation, contrat par e-mail, récapitulatif des incidents — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rendre la page d'adhésion présentable (mensualité en tête, contrat, prestations, remerciement), joindre un contrat de mensualisation en PDF à l'e-mail de confirmation, et remplacer l'alerte par passage par un récapitulatif hebdomadaire des incidents au bureau.

**Architecture:** Les règles d'affichage restent dans le module pur `src/lib/mensualisation.js` (copié pour Deno par `npm run sync:tournee-engine`) ; la page `src/pages/Mensualisation.jsx` ne fait que les rendre. Le PDF est généré à la demande dans les edges par un module partagé `_shared/mensualisationContratPdf.ts` (pdf-lib), sans stockage. Le récapitulatif est une action `recap` de l'edge `mensualisation-echeances`, appelée par une tâche `pg_cron` hebdomadaire.

**Tech Stack:** React 18 + Vite + Tailwind, Supabase (Postgres, edges Deno, pg_cron, pg_net), Resend, `npm:@cantoo/pdf-lib@2.11.1` (déjà utilisé par `devis-accord/accordPdf.ts`), tests `node --test` (scripts/*.test.mjs) et `deno test` (edges).

**Spec:** `docs/superpowers/specs/2026-12-14-mensualisation-presentation-design.md`

## Global Constraints

- Travailler uniquement dans le worktree `C:\Dev\Frontend-Majordhome-mensualisation-stripe`, branche `feat/mensualisation-stripe`. Ne jamais écrire dans `C:\Dev\Frontend-Majordhome`.
- Aucun push, déploiement d'edge, application de migration ni écriture SQL en production : ces gestes sont faits par le contrôleur, un par un, sur accord d'Eric.
- Ne jamais éditer une copie de `supabase/functions/_shared/` générée : modifier `src/lib/…` puis `npm run sync:tournee-engine`.
- La page ne nomme jamais la société de paiement. La case d'accord reste décochée par défaut.
- Le PDF et les e-mails ne contiennent aucune coordonnée bancaire. Seul identifiant externe affiché : l'identifiant du mandat.
- Textes en français, accents corrects, sans point d'exclamation ; montants au format `Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })` ; dates à Paris.
- Le moteur ne change pas : `calculerEcheancier`, `empreinteOffre`, `effetEvenement`, les états et le webhook restent tels quels. `empreinteOffre` ne doit pas dépendre des nouveaux champs.
- Clés de gabarit conservées : `mensualisation_confirmation`, `mensualisation_incident`.
- Motifs d'incident, liste fermée : `Prélèvement refusé`, `Contesté par le client`, `Mandat retiré`, `En retard`.
- Commits terminés par `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` ; `git commit --only -- <chemins>`.
- Contrôles avant chaque commit : `npm run lint:errors`, `node --test scripts/mensualisation.test.mjs scripts/mensualisation-edge.test.mjs`, et `deno test` sur le dossier d'edge touché.

## Review Focus

1. Une seule échéance (adhésion de décembre) : la page dit « 12,00 € en 1 prélèvement », jamais « par mois » ni « 1 prélèvements ». Test en tâche 1.
2. Contrat sans équipement ni mois de visite (cas de CTR-00930) : les lignes vides disparaissent, la fiche et le PDF restent corrects. Tests en tâches 1 et 3.
3. Nom de client ou d'équipement avec caractères hors WinAnsi (emoji, « œ ») : le PDF ne lève pas, il remplace le caractère. Test en tâche 3.
4. Deux appels simultanés du récapitulatif la même semaine : un seul e-mail (clé d'idempotence par organisation et semaine). Test en tâche 5.
5. Téléchargement du PDF avec le jeton d'un contrat dont la mensualisation est en attente de mandat ou absente : refus, jamais un PDF vide. Test en tâche 4.

---

### Task 1: Règles d'affichage de l'offre et du suivi (module pur)

**Files:**
- Modify: `src/lib/mensualisation.js` (`reglagesMensualisation`, `vueDeLaPage`, nouveaux exports)
- Modify: `supabase/functions/mensualisation/gardes.js` (`reponsePublique`)
- Modify: `supabase/functions/_shared/mensualisation.js` (copie, par `npm run sync:tournee-engine`)
- Test: `scripts/mensualisation.test.mjs`, `scripts/mensualisation-edge.test.mjs`

**Interfaces:**
- Produces:
  - `PRESTATIONS_DEFAUT: string[]` = `['Contrôle général de l’installation et réglages', 'Nettoyage des composants principaux', 'Ramonage des conduits, si l’appareil en a', 'Vérification des éléments de sécurité', 'Attestation d’entretien et rapport de visite']`
  - `reglagesMensualisation(settings).prestations: string[]` — `settings.mensualisation.prestations` si c'est une liste non vide de chaînes non vides (10 lignes au plus, 120 caractères chacune, rognées), sinon `PRESTATIONS_DEFAUT`.
  - `resumeMontants(echeances: {montant_centimes:number}[]): { nombre:number, courantCentimes:number, premiereCentimes:number, premiereDiffere:boolean }` — `courantCentimes` = montant du rang 2 s'il existe, sinon du rang 1.
  - `phraseMontant({ totalCentimes, echeances }): { titre:string, sousTitre:string }` — plusieurs échéances : titre `15,83 € par mois`, sous-titre `190,00 € par an · 12 prélèvements · sans frais` ; une seule : titre `12,00 €`, sous-titre `en 1 prélèvement · sans frais`.
  - `libelleMois(n): string|null` — 1..12 → `janvier`…`décembre`, sinon `null`.
  - `vueDeLaPage(reponse)` rend en plus `montant: {titre, sousTitre}` (écrans `offre` et `suivi`), `lignesContrat: {libelle, valeur}[]` (Contrat, Équipements, Visite annuelle, Montant annuel ; lignes sans valeur retirées), `prestations: string[]`, `etapes: string[]` (écran `suivi` : `Vous recevez un e-mail avec votre contrat de mensualisation.`, `Premier prélèvement le {date}, puis le {jour} de chaque mois.` ou, à une échéance, `Prélèvement le {date}.`, `Nous vous contactons pour fixer la date de votre visite{ de {mois}}.`), `contratTelechargeable: boolean` (vrai aux états `active`, `en_defaut`, `terminee`).
  - `reponsePublique` ajoute `contrat.mois_visite` (entier 1..12 ou `null`, depuis `contexte.contrat.maintenance_month`), `contrat.montant_annuel_centimes`, `prestations` (liste de `reglagesMensualisation`), et `mensualisation.jour_prelevement`.

- [ ] **Step 1: Tests qui échouent** dans `scripts/mensualisation.test.mjs` :

```js
test('phraseMontant : douze échéances', () => {
  const e = [{ montant_centimes: 1587 }, ...Array(11).fill({ montant_centimes: 1583 })];
  assert.deepEqual(phraseMontant({ totalCentimes: 19000, echeances: e }),
    { titre: '15,83 € par mois', sousTitre: '190,00 € par an · 12 prélèvements · sans frais' });
});
test('phraseMontant : une seule échéance, pas de « par mois » ni de pluriel', () => {
  assert.deepEqual(phraseMontant({ totalCentimes: 1200, echeances: [{ montant_centimes: 1200 }] }),
    { titre: '12,00 €', sousTitre: 'en 1 prélèvement · sans frais' });
});
test('resumeMontants : la première diffère', () => {
  const r = resumeMontants([{ montant_centimes: 1587 }, { montant_centimes: 1583 }]);
  assert.equal(r.premiereDiffere, true); assert.equal(r.courantCentimes, 1583);
});
test('reglagesMensualisation : prestations par défaut, puis celles de l’entreprise rognées', () => {
  assert.deepEqual(reglagesMensualisation({}).prestations, PRESTATIONS_DEFAUT);
  assert.deepEqual(reglagesMensualisation({ mensualisation: { prestations: [' A ', '', 3] } }).prestations, ['A']);
});
test('vueDeLaPage : contrat sans équipement ni mois', () => {
  const v = vueDeLaPage({ etat: 'offre', contrat: { numero: 'CTR-00930', equipements: [], mois_visite: null, montant_annuel_centimes: 1200 },
    prestations: PRESTATIONS_DEFAUT, offre: { annee: 2026, montant_annuel_centimes: 1200, estimee: true, echeances: [{ rang: 1, date: '2026-12-14', montant_centimes: 1200 }] } });
  assert.deepEqual(v.lignesContrat.map((l) => l.libelle), ['Contrat', 'Montant annuel']);
});
test('vueDeLaPage : suivi, étapes et téléchargement', () => {
  const v = vueDeLaPage({ etat: 'active', contrat: { numero: 'CTR-1', equipements: ['Poêle à granulés'], mois_visite: 10, montant_annuel_centimes: 19000 },
    mensualisation: { montant_annuel_centimes: 19000, jour_prelevement: 10, echeances: [
      { rang: 1, date: '2027-01-12', montant_centimes: 1587, etat: 'prevue' }, { rang: 2, date: '2027-02-10', montant_centimes: 1583, etat: 'prevue' }] } });
  assert.equal(v.contratTelechargeable, true);
  assert.equal(v.etapes[2], 'Nous vous contactons pour fixer la date de votre visite d’octobre.');
});
```

  (Les montants utilisent l'espace insécable étroit que rend `Intl` ; comparer avec le même formateur que le code si l'égalité stricte échoue sur l'espace.) Dans `scripts/mensualisation-edge.test.mjs` : `reponsePublique` rend `contrat.mois_visite`, `contrat.montant_annuel_centimes` et `prestations`.

- [ ] **Step 2:** `node --test scripts/mensualisation.test.mjs scripts/mensualisation-edge.test.mjs` → échecs « is not a function » / champs absents.
- [ ] **Step 3: Implémenter** les exports ci-dessus dans `src/lib/mensualisation.js` et `reponsePublique` dans `gardes.js`. `d’octobre` / `d’août` / `d’avril` : élision devant voyelle. `validerReglagesMensualisation` accepte `prestations` (mêmes bornes).
- [ ] **Step 4:** `npm run sync:tournee-engine` puis relancer les tests → verts ; `npm run lint:errors` → 0 erreur.
- [ ] **Step 5: Commit** `feat(mensualisation): règles d'affichage de l'offre et du suivi`.

### Task 2: Contexte SQL — mois de la visite

**Files:**
- Create: `supabase/migrations/20261221_1_mensualisation_contexte_visite.sql`
- Modify: `scripts/migration-rehearsal/assert-mensualisation.sql`

**Interfaces:**
- Produces: `public.mensualisation_contexte(uuid)` rend en plus `contrat.maintenance_month` (entier ou null). Signature, `SECURITY DEFINER`, `search_path` et droits inchangés.

- [ ] **Step 1:** Écrire la migration : `CREATE OR REPLACE FUNCTION public.mensualisation_contexte` recopiée à l'identique de `20261219_1_mensualisation_stripe.sql` (lignes 931 à la fin de la fonction), avec `'maintenance_month', v_contrat.maintenance_month` ajouté dans l'objet `contrat` ; rejouer `REVOKE EXECUTE … FROM PUBLIC, anon` et le `GRANT` existant. En-tête : but, requête de vérification `SELECT public.mensualisation_contexte('<id>') #> '{contrat,maintenance_month}';`.
- [ ] **Step 2:** Ajouter l'assertion correspondante dans `assert-mensualisation.sql`.
- [ ] **Step 3: Commit** `feat(mensualisation): mois de la visite dans le contexte`. **Ne pas appliquer** (contrôleur, sur accord).

### Task 3: Contrat de mensualisation en PDF

**Files:**
- Create: `supabase/functions/_shared/mensualisationContratPdf.ts`
- Test: `supabase/functions/_shared/mensualisationContratPdf.test.ts`

**Interfaces:**
- Consumes: `orgBranding` (`_shared/mail.ts`), `jourDeParis`, `PRESTATIONS_DEFAUT` (`_shared/mensualisation.js`).
- Produces:
  - `interface DonneesContratPdf { marque: { nom: string; telephone?: string|null; adresse?: string|null }; client: { prenom?: string|null; nom?: string|null }; contrat: { numero: string; equipements: string[]; moisVisite: number|null }; annee: number; montantAnnuelCentimes: number; echeances: { rang: number; date: string; montantCentimes: number }[]; texteEngagement: string; accord: { nom: string; at: string }; mandatReference: string|null; prestations: string[] }`
  - `donneesContratDepuisContexte(ctx: Json): DonneesContratPdf | null` — `null` si pas de mensualisation ou état hors `active`, `en_defaut`, `terminee`.
  - `genererContratPdf(d: DonneesContratPdf): Promise<Uint8Array>` — A4, une page (deux si plus de 12 échéances ne tiennent pas), police Helvetica standard.
  - `nomFichierContrat(numero: string): string` → `Contrat-mensualisation-CTR-00408.pdf` (via `sanitizeFilename`).
  - `texteSur(s: string): string` — remplace tout caractère hors WinAnsi par `?` (`œ` → `oe`, `’` → `'`).

- [ ] **Step 1: Tests qui échouent** :

```ts
Deno.test("genererContratPdf rend un PDF d'une page", async () => {
  const pdf = await genererContratPdf(exemple());           // 12 échéances
  assertEquals(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
  assertEquals((await PDFDocument.load(pdf)).getPageCount(), 1);
});
Deno.test("caractères hors WinAnsi : aucun rejet", async () => {
  await genererContratPdf({ ...exemple(), client: { prenom: "Zoé 🙂", nom: "Lœuf" } });
});
Deno.test("contrat sans équipement ni mois, une échéance", async () => {
  await genererContratPdf({ ...exemple(), contrat: { numero: "CTR-00930", equipements: [], moisVisite: null }, echeances: [{ rang: 1, date: "2026-12-14", montantCentimes: 1200 }] });
});
Deno.test("donneesContratDepuisContexte : null sans mensualisation active", () => {
  assertEquals(donneesContratDepuisContexte({ mensualisation: null }), null);
  assertEquals(donneesContratDepuisContexte({ mensualisation: { etat: "en_attente_mandat" } }), null);
});
Deno.test("texteSur", () => assertEquals(texteSur("Lœuf d’été 🙂"), "Loeuf d'été ?"));
```

- [ ] **Step 2:** `deno test supabase/functions/_shared/mensualisationContratPdf.test.ts` → échec (module absent).
- [ ] **Step 3: Implémenter.** Contenu, dans l'ordre : nom de l'entreprise et téléphone ; titre `Contrat de mensualisation {annee}` ; `Client`, `Contrat`, `Équipements`, `Visite annuelle` (si mois), `Montant annuel` ; `Ce qui est compris` (prestations) ; `Échéancier` (date longue, montant) ; texte d'engagement avec `{{ANNEE}}` remplacé ; `Les pièces éventuelles restent réglées lors de l’entretien.` ; `Accord donné par {nom} le {date à Paris} à {heure}` ; `Référence du mandat : {mandatReference}` si présente. Aucun IBAN, aucun nom de prestataire de paiement.
- [ ] **Step 4:** tests verts. **Step 5: Commit** `feat(mensualisation): contrat de mensualisation en PDF`.

### Task 4: PDF joint à la confirmation et téléchargeable

**Files:**
- Modify: `src/lib/mensualisationEmailTemplates.js` (+ copie par sync)
- Modify: `supabase/functions/_shared/mensualisationFinaliser.ts` (`EnvoiConfirmation`, `envoyerConfirmationReelle`)
- Modify: `supabase/functions/mensualisation/index.ts`, `lire.ts` (action `contrat_pdf`)
- Test: `supabase/functions/_shared/mensualisationFinaliser.test.ts`, `supabase/functions/mensualisation/actions.test.ts`

**Interfaces:**
- Consumes: tâche 3.
- Produces:
  - `EnvoiConfirmation.pieceJointe?: { filename: string; content: string /* base64 */ }` ; `finaliser` la construit depuis le contexte (`donneesContratDepuisContexte` + `genererContratPdf`). Si la génération échoue : l'e-mail part sans pièce jointe et l'erreur est journalisée (`confirmation_sans_contrat`), jamais de blocage de l'activation.
  - `POST { action: "contrat_pdf", token }` sur l'edge `mensualisation` → `200`, `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="…"` ; refus `contrat_indisponible` (409) si `donneesContratDepuisContexte` rend `null` ; limite `tropDeRequetes('pdf:<id>')`.
  - `MESSAGES_MENSUALISATION.contrat_indisponible = 'Le contrat de mensualisation n’est pas encore disponible.'` (dans `src/lib/mensualisation.js`).
  - Gabarit `mensualisation_confirmation` : objet `Votre entretien {{ANNEE}} en {{NOMBRE_PRELEVEMENTS}} : confirmation` ; corps : bonjour, « Votre mandat de prélèvement est signé. », contrat et total, `{{ECHEANCIER}}`, « Votre contrat de mensualisation est joint à cet e-mail. », engagement, pièces, signature. Nouveau placeholder `{{NOMBRE_PRELEVEMENTS}}` = `12 prélèvements` / `1 prélèvement`.

- [ ] **Step 1: Tests qui échouent** : `finaliser` appelle `envoyerConfirmation` avec `pieceJointe.filename === "Contrat-mensualisation-CTR-1.pdf"` ; si le générateur injecté lève, `envoyerConfirmation` est appelé sans `pieceJointe` et le résultat reste `ok`. `actionContratPdf` : jeton valide + mensualisation active → `application/pdf` ; `en_attente_mandat` → 409 `contrat_indisponible` ; pas de mensualisation → 409 ; jeton invalide → refus du jeton.
- [ ] **Step 2:** lancer `deno test supabase/functions/_shared/mensualisationFinaliser.test.ts supabase/functions/mensualisation/` → échecs.
- [ ] **Step 3: Implémenter** (dépendance `genererContrat` injectable dans `DepsFinaliser` et dans les deps de lecture). `sendResendEmail` reçoit `attachments: [pieceJointe]`.
- [ ] **Step 4:** `npm run sync:tournee-engine`, tests verts, `node --test scripts/mensualisation.test.mjs`.
- [ ] **Step 5: Commit** `feat(mensualisation): contrat joint à la confirmation et téléchargeable`.

### Task 5: Récapitulatif hebdomadaire des incidents

**Files:**
- Modify: `src/lib/mensualisation.js` (fonctions pures) + sync
- Modify: `src/lib/mensualisationEmailTemplates.js` (gabarit `mensualisation_incident`) + sync
- Modify: `supabase/functions/mensualisation-echeances/passage.ts`, `index.ts`
- Create: `supabase/functions/mensualisation-echeances/recap.ts`, `recap.test.ts`
- Create: `supabase/migrations/20261221_2_mensualisation_recap_hebdo.sql`
- Test: `scripts/mensualisation.test.mjs`, `supabase/functions/mensualisation-echeances/passage.test.ts`

**Interfaces:**
- Produces (module pur) :
  - `motifIncident({ etatEcheance, etatMensualisation, enRetard }): 'Prélèvement refusé'|'Contesté par le client'|'Mandat retiré'|'En retard'|null` — `rejetee` → Contesté ; `echouee` → Refusé ; mensualisation `resiliee` avec reste dû → Mandat retiré ; `prevue` en retard de plus de `RETARD_ALERTE_JOURS` → En retard.
  - `semaineIso(date: string): string` → `2027-W10`.
  - `classerIncidents(incidents: {depuis: string}[], aujourdhui: string): { nouveaux: [], ouverts: [] }` — nouveau = `depuis` dans les 7 derniers jours.
  - `objetRecap({ nouveaux, ouverts }): string` → `Mensualisation : 2 incidents cette semaine, 1 toujours ouvert` (accords singulier/pluriel ; `aucun nouvel incident` si 0 nouveau).
- Produces (SQL) : `public.mensualisation_incidents(p_org_id uuid) RETURNS jsonb` (`SECURITY DEFINER`, `search_path = majordhome, public`, `REVOKE … FROM PUBLIC, anon`, `GRANT EXECUTE … TO service_role`) : une ligne par incident `{ client, contrat, rang, date_prevue, montant_centimes, etat_echeance, etat_mensualisation, depuis, reste_du_centimes }`, mode de l'organisation seulement (`stripe_livemode` = mode réglé). Tâche `cron.schedule('mensualisation-recap-hebdo', '0 6 * * 1', …)` appelant l'edge avec `{"action":"recap"}` et le secret du coffre, sur le modèle de `mensualisation-echeances`.
- Produces (edge) : `recapHebdo(deps): Promise<{ ok: true; organisations: number; envoyes: number; sans_incident: number; sans_destinataire: number }>` ; clé d'idempotence Resend `mens-recap-<org_id>-<semaineIso>` ; `index.ts` route `body.action === 'recap'` vers `recapHebdo`, sinon le passage actuel.
- Changement : `passage.ts` n'envoie plus d'e-mail d'alerte (les colonnes `alerte_*_at` continuent d'être posées pour ne pas rappeler l'edge) ; `bilan.signalees` compte les échéances marquées.

- [ ] **Step 1: Tests qui échouent** (module pur) :

```js
test('motifIncident', () => {
  assert.equal(motifIncident({ etatEcheance: 'rejetee' }), 'Contesté par le client');
  assert.equal(motifIncident({ etatEcheance: 'echouee' }), 'Prélèvement refusé');
  assert.equal(motifIncident({ etatEcheance: 'annulee', etatMensualisation: 'resiliee' }), 'Mandat retiré');
  assert.equal(motifIncident({ etatEcheance: 'prevue', enRetard: true }), 'En retard');
  assert.equal(motifIncident({ etatEcheance: 'confirmee' }), null);
});
test('objetRecap', () => {
  assert.equal(objetRecap({ nouveaux: [1, 2], ouverts: [1] }), 'Mensualisation : 2 incidents cette semaine, 1 toujours ouvert');
  assert.equal(objetRecap({ nouveaux: [], ouverts: [1, 2] }), 'Mensualisation : aucun nouvel incident, 2 toujours ouverts');
});
test('semaineIso', () => assert.equal(semaineIso('2027-03-08'), '2027-W10'));
```

  `recap.test.ts` : aucune organisation avec incident → aucun envoi, `sans_incident` compté ; une organisation avec deux nouveaux et un ancien → un envoi, objet attendu, clé `mens-recap-<org>-<semaine>`, corps sans la chaîne `payment_intent` ; deux appels la même semaine → même clé ; organisation sans adresse → `sans_destinataire`.
  `passage.test.ts` : adapter les tests d'alerte — `envoyerAlerte` n'est plus appelé, les colonnes d'alerte sont toujours posées.

- [ ] **Step 2:** lancer les deux suites → échecs.
- [ ] **Step 3: Implémenter.** Gabarit `mensualisation_incident` : objet `{{OBJET}}`, corps `<p>Bonjour,</p>` + `{{NOUVEAUX}}` + `{{OUVERTS}}` + `<p>Ouvrez la fiche du client dans Majord’home pour voir le détail.</p><p>{{BRAND_NAME}}</p>` ; chaque ligne : client · contrat, échéance (mois, montant) ou « Reste dû : … », motif. Tout texte venu de la base est échappé (`escapeHtml`).
- [ ] **Step 4:** `npm run sync:tournee-engine`, toutes les suites vertes, `npm run lint:errors`.
- [ ] **Step 5: Commit** `feat(mensualisation): récapitulatif hebdomadaire des incidents`. **Migration non appliquée.**

### Task 6: Page publique — offre et remerciement

**Files:**
- Modify: `src/pages/Mensualisation.jsx`
- Modify: `src/pages/public/pageUi.jsx` (nouveaux blocs, sans changer ceux qu'utilisent les autres pages publiques)
- Modify: `src/pages/public/appelEdge.js` seulement si la réponse binaire l'exige

**Interfaces:**
- Consumes: `vueDeLaPage` (tâche 1 : `montant`, `lignesContrat`, `prestations`, `etapes`, `contratTelechargeable`), action `contrat_pdf` (tâche 4).
- Produces: composants `PageMontant({ titre, sousTitre })`, `PageListeCochee({ lignes })`, `PageEtapesNumerotees({ lignes })`, `PageDepliable({ libelle, children })` dans `pageUi.jsx`.

- [ ] **Step 1: Écran `offre`**, dans l'ordre de la maquette : surtitre `Bonjour {prénom}` ; titre `Votre entretien {année}, réglé en plusieurs fois` ; `PageMontant` ; `Votre contrat` (`lignesContrat`) ; `Ce qui est compris` (`prestations`) + phrase sur les pièces ; `Votre échéancier` : deux lignes résumées quand il y a plus de 3 échéances (`Vers le {date}` et `Le {jour} de chaque mois, de {mois} à {mois}`), la liste complète dans `PageDepliable` (« Voir les {n} dates ») ; `Votre accord` inchangé (texte, nom, case décochée, raisons de fermeture) ; bouton `Signer mon mandat` ; sous le bouton `Page bancaire sécurisée · 2 minutes` puis la phrase `AIDE_COORDONNEES`.
- [ ] **Step 2: Écran `suivi`** : coche ; titre `Merci {prénom}, c’est en place` au retour de signature (`retourFait`), sinon `Votre mensualisation {année}` ; `PageMontant` ; `Et maintenant` (`etapes`) au retour seulement ; `Votre contrat` ; échéancier avec états ; bouton secondaire `Télécharger mon contrat de mensualisation` si `contratTelechargeable` (appel `POST contrat_pdf`, `blob`, téléchargement ; en cas de refus, `PageAlerte` avec le message du code) ; pied « Une question ? … ».
- [ ] **Step 3:** `document.title` : `Votre entretien en plusieurs fois - {marque}`. Vérifier largeur 375 px : aucun débordement horizontal, bouton ≥ 44 px de haut, focus visible, contraste du texte sur la couleur de marque.
- [ ] **Step 4:** `npm run lint:errors` et `npm run build` → 0 erreur.
- [ ] **Step 5: Commit** `feat(mensualisation): page de l'offre et page de remerciement`.

### Task 7: Réglage « Ce qui est compris » et documentation

**Files:**
- Modify: `src/apps/artisan/pages/settings/entretiens/mensualisation/OffreMensualisation.jsx`, `MensualisationTab.jsx`
- Modify: `docs/MODULE_MENSUALISATION.md`, `docs/recette-2026-12-mensualisation.md`

- [ ] **Step 1:** Dans le bloc « Offre », une zone de texte `Ce qui est compris (une ligne par prestation)` ; vide ⇒ liste par défaut (affichée en indication) ; enregistrée dans `settings.mensualisation.prestations` par le bouton Enregistrer existant ; erreurs de `validerReglagesMensualisation` affichées sous le champ.
- [ ] **Step 2:** Documentation : page, PDF, récapitulatif, nouvelle tâche planifiée, ordre de mise en ligne (migrations `20261221_1` puis `_2`, edges `mensualisation`, `mensualisation-echeances`, `stripe-mensualisation-webhook` — ce dernier embarque `_shared/mensualisationFinaliser.ts` —, puis le site). Recette : ajouter les essais C16 (page de l'offre), C17 (remerciement et téléchargement), C18 (e-mail avec PDF), C19 (récapitulatif déclenché à la main), C20 (réglage des prestations), au format du fichier.
- [ ] **Step 3:** `npm run lint:errors`, `npm run build`. **Commit** `feat(mensualisation): réglage des prestations, documentation et recette`.

---

## Mise en ligne (contrôleur, hors tâches, un geste par accord d'Eric)

1. Contrôles au vert sur la branche ; fusion de `origin/main` si elle a avancé.
2. Migrations `20261221_1` puis `20261221_2`, chacune vérifiée en base (`mensualisation_contexte`, `cron.job`).
3. Edges `mensualisation`, `mensualisation-echeances`, `stripe-mensualisation-webhook`, drapeau `verify_jwt` relu et reposé tel quel.
4. Push (déploie le site), puis recette C16 à C20 en bac à sable sur CTR-00930, offre rouverte le temps des essais.
