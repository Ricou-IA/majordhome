# Interroger la documentation (POC sur l'Invicta) — plan de la tranche 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** une barre « Demander à la documentation » sur la fiche client et dans la Bibliothèque, qui rend une réponse courte avec ses sources ouvertes à la page, pour Mayer seulement.

**Architecture:** une edge `documents-repondre` enchaîne la recherche existante (`rag_rechercher`, au jeton de la personne), le contexte du client lu avec ses droits, un appel à Claude avec un outil strict, la vérification de la réponse et les crédits. Toutes les règles sont dans des modules purs de `src/lib/documents/`, testés par `node --test` et copiés pour Deno. Un seul composant d'écran sert les deux entrées.

**Tech Stack:** React 18 + TanStack Query + Tailwind (`src/components/ui`), Supabase (Postgres, RLS, edge functions Deno), Claude par `appelerClaude` (`supabase/functions/_shared/ia.ts`), vecteurs par `vectoriser` (`_shared/documents/vecteurs.ts`).

**Spec:** `docs/superpowers/specs/2026-12-04-recyclage-arpet-ged-design.md` (validé par Eric le 2026-12-04). L'exécutant lit aussi `CLAUDE.md`, sections « Outil Documents (RAG) », « Socle IA et notice en SAV », « Multi-tenant & sécurité ».

## Global Constraints

- **Rien n'est mis en service par ce plan.** Aucune migration appliquée, aucune edge déployée, aucun secret posé, aucun module ouvert, aucun appel payant, aucun `git push` : chacun est un geste d'Eric, listé dans le document de mise en service (tâche 13).
- `main` partagé avec d'autres sessions : `git commit --only <fichiers de la tâche>`, jamais `git add -A`, jamais de stash, de reset ni de changement de branche. Messages de commit en français, terminés par `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Ne pas modifier `src/lib/assistant/`, `supabase/functions/assistant-base/`, `scripts/assistant/`.
- Ne jamais éditer une copie de `supabase/functions/_shared/` : modifier `src/lib/…` puis `npm run sync:tournee-engine`.
- Pas d'outil d'aperçu ni de serveur de dev : la vérification d'écran est `npx vite build`, `npm run lint`, `node scripts/audit-ui.mjs`.
- Module `questions_documents`, fermé par défaut, exigé EN PLUS de `ia_service`.
- Jamais de prix d'achat, de marge, de nom, d'adresse, de téléphone ni d'e-mail du client dans ce qui part au modèle.
- La question et la réponse ne sont jamais journalisées (`console.*`, `ia_usages`) ; elles ne sont gardées que dans `majordhome.documents_questions`.
- Toute lecture de l'edge sur un client ou sur des passages se fait au jeton de la personne ; le client de service ne sert qu'aux RPC `service_role` et aux réglages de l'organisation.
- Interface en français, sans émoji, boutons en `primary` cuivre, pas de texte sous 11 px, chargement en blocs gris (`ui/squelette.jsx`).
- Constantes de la spec : 8 passages, question de 500 caractères au plus, 0,018 $ la page lue par l'image, cinq modèles au plus nommés par source, dix dernières interventions.

## Review Focus

1. **Double clic ou Entrée répétée** sur « Demander » : une seule question part et une seule est payée (tâche 8, `creerVerrou`).
2. **Le modèle cite un passage qui n'existe pas** (0, négatif, au-delà du dernier, en double, non entier) : la citation est retirée, jamais affichée (tâche 2).
3. **Fiche d'un client sans appareil, sans devis, sans passage** : aucun appel au modèle, aucun crédit, une phrase (tâche 2, `decisionAppel` → `rien_a_lire`).
4. **Recherche en panne** (service de vecteurs et mots tous deux indisponibles, ou RPC en erreur) : « indisponible », jamais « Rien dans la documentation » (tâche 2 et tâche 6).
5. **Document qui sert 176 modèles** : la source affichée nomme la marque et cinq modèles au plus, la consigne aussi (tâche 2, `sourcesDeLaReponse`).

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/lib/modules.js`, `src/lib/ia/credits.js` | module `questions_documents`, usage `question_documents` |
| `src/lib/documents/reponseQuestion.js` (nouveau) | codes, validation, décision d'appel, outil, consigne, vérification, sources, réponse gardée |
| `src/lib/documents/contexteClient.js` (nouveau) | colonnes autorisées et texte du contexte du client |
| `src/lib/documents/questionEcran.js` (nouveau) | règles de l'écran (non copié pour Deno) |
| `supabase/functions/_shared/documents/recherche.ts` (nouveau) | recherche partagée entre les deux edges |
| `supabase/functions/documents-rechercher/index.ts` | appelle la recherche partagée, comportement inchangé |
| `supabase/migrations/20261205_1_documents_questions.sql` (nouveau) | table, vue, quatre RPC |
| `scripts/migration-rehearsal/assert-documents-questions.sql` (nouveau) | assertions du harnais |
| `supabase/functions/documents-repondre/index.ts` (nouveau), `supabase/config.toml` | l'edge de réponse |
| `src/lib/catalogue/documentsAppareil.js`, `…/equipements/lecteur/LecteurDocument.jsx` | lecteur ouvert sur un document commun |
| `src/shared/services/questionsDocuments.service.js`, `src/shared/hooks/useQuestionsDocuments.js`, `src/shared/hooks/cacheKeys.js` | appel de l'edge |
| `src/apps/artisan/components/documents/QuestionDocuments.jsx`, `ReponseDocumentation.jsx`, `QuestionsPosees.jsx` (nouveaux) | l'écran |
| `src/apps/artisan/pages/client-detail/TabResume.jsx`, `src/apps/artisan/pages/Bibliotheque.jsx`, `…/bibliotheque/TableauCroise.jsx` | les deux entrées |
| `src/lib/documents/ingestion.js` | constante de coût corrigée |
| `scripts/documents/banc-reponse.mjs`, `banc-reponse-regles.mjs` (nouveaux) | banc de réponses |
| `scripts/sync-tournee-engine.mjs` | liste `DOCUMENTS` complétée |

---

### Task 1: Module de l'offre et usage en crédits

**Files:**
- Modify: `src/lib/modules.js` (catalogue, après `exploration_base`), `src/lib/ia/credits.js` (`USAGES`)
- Test: `scripts/modules.test.mjs`, `scripts/ia/credits.test.mjs`

**Interfaces:**
- Produces: `moduleActif(settings, 'questions_documents')` ; `USAGES.question_documents = { libelle: 'Question à la documentation', estimation: 2, modele: 'claude-haiku-5-5' }` (estimation provisoire, fixée par le banc de la tâche 12).

- [ ] **Step 1: tests qui échouent**

```js
// scripts/modules.test.mjs
test('questions_documents : fermé par défaut, ouvert sur drapeau', () => {
  assert.equal(moduleActif({}, 'questions_documents'), false);
  assert.equal(moduleActif({ modules: { questions_documents: true } }, 'questions_documents'), true);
});
// scripts/ia/credits.test.mjs
test('usage question_documents', () => {
  assert.equal(USAGES.question_documents.modele, 'claude-haiku-5-5');
  assert.ok(Object.hasOwn(TARIFS_MODELES, USAGES.question_documents.modele));
  assert.ok(Number.isInteger(USAGES.question_documents.estimation) && USAGES.question_documents.estimation >= 1);
});
```

- [ ] **Step 2:** `node --test scripts/modules.test.mjs scripts/ia/credits.test.mjs` → les deux nouveaux tests échouent.
- [ ] **Step 3:** ajouter l'entrée du catalogue `{ key: 'questions_documents', label: 'Questions à la documentation (POC)', description: 'Question en français sur les notices et fiches techniques, depuis la fiche client et la Bibliothèque.', parDefaut: false, accueil: null, sansReglage: true }` et la ligne de `USAGES`. Aucune route : rien dans `ROUTES_PAR_MODULE`.
- [ ] **Step 4:** `npm run sync:tournee-engine` puis `node --test scripts/modules.test.mjs scripts/ia/credits.test.mjs scripts/tournee/sync-engine.test.mjs` → tout passe.
- [ ] **Step 5:** commit `feat(documents): module questions_documents et usage en crédits` (les quatre fichiers et les copies `_shared` régénérées).

### Task 2: Règles de la question et de la réponse

**Files:**
- Create: `src/lib/documents/reponseQuestion.js`
- Modify: `scripts/sync-tournee-engine.mjs` (ajouter `'reponseQuestion'` à `DOCUMENTS`)
- Test: `scripts/documents/reponse-question.test.mjs`

**Interfaces:**
- Consumes: `QUESTION_MAX` de `./reponseRecherche.js` ; `coutUsd`, `creditsDepuisCout` de `../ia/credits.js`.
- Produces (module pur, JSDoc sur chaque export, aucun import hors `src/lib`) :

```js
/** @typedef {{ rang: number, passageId: string, documentId: string, titre: string, typeDocument: string|null,
 *   pageDebut: number|null, pageFin: number|null, section: string|null, contenu: string,
 *   bucket: string|null, chemin: string|null, appareils: string[] }} Passage */
export const PASSAGES_MAX = 8;
export const MAX_TOKENS_QUESTION = 1200;
export const APPAREILS_PAR_SOURCE_MAX = 5;
export const CODES_QUESTION;            // code → phrase, voir Step 3
export function validerDemande(corps);  // → { ok: true, params: { orgId, question, clientId, equipmentModelId } } | { ok: false, code }
export function decisionAppel({ passages, clientId, contexteVide }); // → 'appeler' | 'rien_documentation' | 'rien_a_lire'
export const OUTIL_REPONSE_QUESTION;    // outil strict, voir Step 3
export function construireConsigneQuestion({ question, passages, contexte }); // → { system: string, blocs: Array<{ type: 'text', text: string }> }
export function verifierReponseQuestion(entree, { nbPassages, avecContexte });
// → { ok: true, reponse, rienTrouve, citations: number[], dApresLaFiche, etapes: string[], sansSource } | { ok: false, brut: string }
export function sourcesDeLaReponse(citations, passages);
// → Array<{ documentId, titre, typeDocument, appareils: string[], pages: string, pageDebut: number|null, bucket, chemin }>
export function reponseAGarder(verif, passages, { modele });
// → { texte, etapes, rien_trouve, d_apres_la_fiche, sans_source, sources, modele }
export function reponseSansModele(decision); // 'rien_documentation' | 'rien_a_lire' → même forme, rien_trouve: true, sources: [], modele: null
export function creditsMaxQuestion({ caracteres, maxTokens, modele }); // → entier ≥ 1
```

- [ ] **Step 1: tests qui échouent** (`scripts/documents/reponse-question.test.mjs`), au minimum :

```js
const P = (n) => Array.from({ length: n }, (_, i) => ({ rang: i + 1, passageId: `p${i}`, documentId: i < 2 ? 'd1' : `d${i}`,
  titre: 'Notice', typeDocument: 'notice', pageDebut: 10 + i, pageFin: 10 + i, section: null, contenu: `texte ${i}`,
  bucket: 'documents-communs', chemin: `etag_${i}.pdf`, appareils: ['INVICTA Lodi 10'] }));

test('validerDemande : client et modèle ensemble refusés', () => {
  const uuid = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  assert.deepEqual(validerDemande({ org_id: uuid, question: 'x', client_id: uuid, equipment_model_id: uuid }), { ok: false, code: 'identifiant_invalide' });
  assert.equal(validerDemande({ org_id: uuid, question: ' ' }).code, 'question_requise');
  assert.equal(validerDemande({ org_id: uuid, question: 'a'.repeat(501) }).code, 'question_trop_longue');
});
test('decisionAppel', () => {
  assert.equal(decisionAppel({ passages: P(1), clientId: null, contexteVide: true }), 'appeler');
  assert.equal(decisionAppel({ passages: [], clientId: null, contexteVide: true }), 'rien_documentation');
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: false }), 'appeler');
  assert.equal(decisionAppel({ passages: [], clientId: 'c', contexteVide: true }), 'rien_a_lire');
});
test('verifier : citations hors des passages retirées, doublons retirés', () => {
  const v = verifierReponseQuestion({ reponse: 'Conduit de 80 mm.', rien_trouve: false, citations: [2, 2, 0, -1, 9, 1.5, 1], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 3, avecContexte: false });
  assert.deepEqual(v.citations, [2, 1]);
  assert.equal(v.sansSource, false);
});
test('verifier : sans citation valable ni fiche ⇒ sans source vérifiée', () => {
  const v = verifierReponseQuestion({ reponse: 'Oui.', rien_trouve: false, citations: [7], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 3, avecContexte: false });
  assert.equal(v.sansSource, true);
});
test('verifier : d_apres_la_fiche ignoré sans contexte ; rien_trouve vide les citations', () => {
  assert.equal(verifierReponseQuestion({ reponse: 'x', rien_trouve: false, citations: [], d_apres_la_fiche: true, etapes: [] }, { nbPassages: 0, avecContexte: false }).dApresLaFiche, false);
  assert.deepEqual(verifierReponseQuestion({ reponse: '', rien_trouve: true, citations: [1], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 2, avecContexte: false }).citations, []);
});
test('verifier : forme non respectée ⇒ ok false', () => {
  assert.equal(verifierReponseQuestion('du texte', { nbPassages: 1, avecContexte: false }).ok, false);
  assert.equal(verifierReponseQuestion({ reponse: '', rien_trouve: false, citations: [], d_apres_la_fiche: false, etapes: [] }, { nbPassages: 1, avecContexte: false }).ok, false);
});
test('sources : une par document et page, cinq appareils au plus', () => {
  const p = P(3); p[0].appareils = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const s = sourcesDeLaReponse([1, 2, 1], p);
  assert.equal(s.length, 2);
  assert.equal(s[0].appareils.length, 5);
  assert.equal(s[0].pages, 'p. 10');
});
test('consigne : passages numérotés, appareils nommés, aucun prix', () => {
  const { system, blocs } = construireConsigneQuestion({ question: 'Quel diamètre ?', passages: P(2), contexte: '' });
  const tout = system + blocs.map((b) => b.text).join('\n');
  assert.match(tout, /\[Passage 1\]/); assert.match(tout, /INVICTA Lodi 10/); assert.match(tout, /p\. 10/);
  assert.doesNotMatch(tout, /prix d.achat|marge/i);
});
test('creditsMaxQuestion : au moins 1, croît avec la taille', () => {
  const a = creditsMaxQuestion({ caracteres: 1000, maxTokens: 1200, modele: 'claude-haiku-5-5' });
  const b = creditsMaxQuestion({ caracteres: 400000, maxTokens: 1200, modele: 'claude-sonnet-5-5' });
  assert.ok(a >= 1 && b > a);
});
test('CODES_QUESTION : chaque code a sa phrase', () => {
  for (const c of ['module_ferme', 'non_autorise', 'question_requise', 'question_trop_longue', 'identifiant_invalide', 'client_introuvable', 'credits_epuises', 'ia_indisponible', 'reponse_illisible', 'recherche_indisponible', 'action_inconnue', 'question_introuvable']) {
    assert.ok(CODES_QUESTION[c] && CODES_QUESTION[c].length < 120, c);
  }
});
```

- [ ] **Step 2:** `node --test scripts/documents/reponse-question.test.mjs` → échec (module absent).
- [ ] **Step 3:** écrire le module. Ce que les signatures ne fixent pas :
  - `OUTIL_REPONSE_QUESTION` : `name: 'repondre'`, `strict: true`, `additionalProperties: false`, tous les champs requis, aucun type union : `reponse` (string), `rien_trouve` (boolean), `citations` (array d'integer : numéros de passages), `d_apres_la_fiche` (boolean), `etapes` (array de string).
  - Consigne (`system`), en français, reprise d'Arpet : répondre seulement à partir des passages et, s'il y en a une, de la fiche du client ; toute affirmation technique vient d'un passage et le cite par son numéro ; ne jamais citer un numéro absent ; si la documentation ne répond pas, `rien_trouve` vrai et `reponse` vide ; la fiche du client sert à savoir de quel appareil et de quel historique on parle, `d_apres_la_fiche` vrai quand la réponse s'en sert ; sans passage, aucune affirmation technique ; réponse courte, sans mise en forme Markdown.
  - Bloc d'un passage : `[Passage N] [Document : <titre>] [Appareils : <5 au plus>] [<p. X ou p. X-Y>] [Section : <section>]` puis le contenu ENTIER. Le bloc de contexte vient après, titré « Fiche du client ».
  - `creditsMaxQuestion` : jetons d'entrée = `Math.ceil(caracteres / 3)`, sortie = `maxTokens`, coût par `coutUsd(modele, …)`, crédits par `creditsDepuisCout`, plancher 1.
  - `sansSource` = réponse non vide, `rienTrouve` faux, aucune citation gardée, `dApresLaFiche` faux.
- [ ] **Step 4:** le test passe ; `npm run sync:tournee-engine`.
- [ ] **Step 5:** commit `feat(documents): règles de la question à la documentation`.

### Task 3: Contexte du client

**Files:**
- Create: `src/lib/documents/contexteClient.js`
- Modify: `scripts/sync-tournee-engine.mjs` (`'contexteClient'` dans `DOCUMENTS`)
- Test: `scripts/documents/contexte-client.test.mjs`

**Interfaces:**
- Produces :

```js
export const CONTEXTE_MAX = 6000;      // caractères
export const CHAMP_MAX = 400;          // par champ libre
export const INTERVENTIONS_MAX = 10;
export const DEVIS_MAX = 10;
export const LIGNES_DEVIS_MAX = 40;
export const COLONNES_CONTEXTE = Object.freeze({
  appareils: ['id', 'category', 'brand', 'model', 'serial_number', 'installation_year', 'install_date', 'equipment_model_id'],
  modeles: ['id', 'brand', 'name', 'reference'],
  contrat: ['status', 'frequency', 'maintenance_month', 'next_maintenance_date'],
  interventions: ['intervention_type', 'scheduled_date', 'report_date', 'status', 'workflow_status', 'sav_description', 'work_performed', 'created_at'],
  devisPennylane: ['quote_number', 'label', 'status', 'quote_date', 'amount_ht', 'amount_ttc'],
  devisNatifs: ['id', 'quote_number', 'status', 'subject', 'total_ht', 'total_ttc', 'created_at'],
  lignesDevis: ['quote_id', 'sort_order', 'line_type', 'designation', 'reference', 'quantity', 'unit', 'unit_price_ht', 'total_ht'],
});
/** Toute entrée absente ou nulle = partie non lue (droit manquant, lecture en échec) : elle n'apparaît pas. */
export function construireContexteClient({ appareils, modeles, contrat, interventions, devisPennylane, devisNatifs, lignesDevis });
// → { texte: string, vide: boolean, tronque: boolean }
```

- [ ] **Step 1: tests qui échouent** :

```js
test('aucune colonne interdite dans les listes', () => {
  const interdites = /purchase|marge|first_name|last_name|client_name|display_name|address|postal|city|phone|email|notes/;
  for (const liste of Object.values(COLONNES_CONTEXTE)) for (const c of liste) assert.doesNotMatch(c, interdites, c);
});
test('une clé hors liste présente dans les données ne sort jamais', () => {
  const { texte } = construireContexteClient({
    appareils: [{ id: 'e1', brand: 'INVICTA', model: 'Lodi 10', notes: 'chez M. DURAND' }],
    devisNatifs: [{ id: 'q1', quote_number: 'D-1', subject: 'Poêle', total_ht: 3000, client_last_name: 'DURAND', client_email: 'a@b.fr' }],
    lignesDevis: [{ quote_id: 'q1', designation: 'Poêle Lodi 10', quantity: 1, unit_price_ht: 2500, purchase_price_ht: 1400 }],
  });
  assert.match(texte, /Lodi 10/); assert.match(texte, /2500|2 500/);
  assert.doesNotMatch(texte, /DURAND|a@b\.fr|1400|1 400/);
});
test('vide quand rien n\'est fourni', () => {
  assert.deepEqual(construireContexteClient({}), { texte: '', vide: true, tronque: false });
  assert.equal(construireContexteClient({ appareils: [], interventions: [] }).vide, true);
});
test('bornes : dix interventions, champ libre coupé, texte borné', () => {
  const interventions = Array.from({ length: 30 }, (_, i) => ({ intervention_type: 'sav', created_at: `2026-01-${String(i + 1).padStart(2, '0')}`, sav_description: 'x'.repeat(5000) }));
  const r = construireContexteClient({ interventions });
  assert.ok(r.texte.length <= CONTEXTE_MAX); assert.equal(r.tronque, true);
  assert.equal((r.texte.match(/sav/gi) || []).length <= INTERVENTIONS_MAX * 2, true);
});
test('caractères de contrôle retirés', () => {
  assert.doesNotMatch(construireContexteClient({ interventions: [{ intervention_type: 'sav', work_performed: 'a\u0000b\u0007c' }] }).texte, /[\u0000-\u0008]/);
});
```

- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** écrire le module. Sections dans l'ordre : Appareils (avec la fiche de modèle rattachée : marque, nom, référence), Contrat, Interventions (les plus récentes d'abord, date = `report_date` sinon `scheduled_date` sinon `created_at`), Devis Pennylane (en-tête), Devis Majord'home (en-tête puis lignes hors `section_title`). Une section sans donnée n'a pas de titre. Coupe finale à `CONTEXTE_MAX` sur une fin de ligne, avec la mention « (fiche tronquée) ». `tronque` est vrai dès qu'un champ libre, une liste ou le texte entier a été coupé.
- [ ] **Step 4:** test vert, `npm run sync:tournee-engine`.
- [ ] **Step 5:** commit `feat(documents): contexte du client pour la question à la documentation`.

### Task 4: Recherche partagée entre les deux edges

**Files:**
- Create: `supabase/functions/_shared/documents/recherche.ts`
- Modify: `supabase/functions/documents-rechercher/index.ts:85-135`
- Test: `scripts/documents/edges-question.test.mjs` (test statique sur le texte des sources, comme `scripts/aspirateur/edges.test.mjs`)

**Interfaces:**
- Produces :

```ts
export type LigneRecherche = { passage_id: string; document_id: string; couche: string; titre: string | null; document_type: string | null;
  page_debut: number | null; page_fin: number | null; titre_section: string | null; contenu: string;
  similarite: number | null; score: number; provenance: string; bucket: string | null; storage_path: string | null };
export async function rechercherPassages(user: SupabaseClient, p: {
  orgId: string; question: string; couches: string[]; clientId: string | null; equipmentModelId: string | null; nombre: number;
}): Promise<
  | { ok: true; lignes: LigneRecherche[]; termes: string[]; parMotsSeulement: boolean; jetons: number; coutUsd: number | null; codeErreur: string | null; dureeMs: number }
  | { ok: false; code: "non_autorise" | "recherche_indisponible" }>;
```

- [ ] **Step 1: test statique qui échoue**

```js
const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');
test('la recherche n\'a qu\'une définition', () => {
  assert.equal((lire('supabase/functions/_shared/documents/recherche.ts').match(/rpc\("rag_rechercher"/g) || []).length, 1);
  assert.doesNotMatch(lire('supabase/functions/documents-rechercher/index.ts'), /rpc\("rag_rechercher"/);
  assert.match(lire('supabase/functions/documents-rechercher/index.ts'), /rechercherPassages\(/);
});
```

- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** déplacer dans `rechercherPassages` les lignes 85 à 122 de `documents-rechercher/index.ts` (mots-clés, vecteur avec repli « mots seuls », appel `rag_rechercher` avec les mêmes arguments, `42501` → `non_autorise`, autre erreur → `recherche_indisponible`). Ni vecteur ni requête par mots ⇒ `{ ok: true, lignes: [], parMotsSeulement: true }`. `documents-rechercher` garde `validerParametres`, le contrôle du client, le journal `recherche_documents` et `mettreEnForme` : sa réponse ne change pas d'un caractère.
- [ ] **Step 4:** `node --test scripts/documents/edges-question.test.mjs scripts/documents/reponse-recherche.test.mjs` vert ; si `deno` est installé, `deno check supabase/functions/documents-rechercher/index.ts`.
- [ ] **Step 5:** commit `refactor(documents): recherche partagée entre les edges, comportement inchangé`.

### Task 5: Table des questions et lectures de service

**Files:**
- Create: `supabase/migrations/20261205_1_documents_questions.sql`, `scripts/migration-rehearsal/assert-documents-questions.sql`

**Interfaces:**
- Produces (toutes les fonctions : `SECURITY DEFINER`, `SET search_path = majordhome, core, public`, `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role`) :
  - Table `majordhome.documents_questions` : `id uuid PK`, `org_id uuid NOT NULL` (org CORE), `created_by uuid NOT NULL`, `created_by_name text`, `client_id uuid`, `equipment_model_id uuid`, `question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 500)`, `reponse jsonb NOT NULL`, `rien_trouve boolean NOT NULL DEFAULT false`, `modele text`, `cout_usd numeric`, `credits int`, `duree_ms int`, `ia_usage_id uuid`, `signalee_at timestamptz`, `signalee_par uuid`, `signalement text CHECK (signalement IS NULL OR char_length(signalement) <= 1000)`, `created_at timestamptz NOT NULL DEFAULT now()`. Index `(org_id, created_at DESC)` et `(org_id, client_id, created_at DESC)`.
  - RLS activée ; une seule policy, `SELECT` pour `authenticated`, écrite en positif : auteur (`created_by = auth.uid()`), OU question sur un client ET membre actif de `org_id` ET `majordhome.role_can(org_id, 'clients', 'view') IS TRUE`, OU administrateur actif de `org_id`. Aucune policy d'écriture. `REVOKE ALL … FROM PUBLIC, anon, authenticated` puis `GRANT SELECT … TO authenticated, service_role`.
  - Vue `public.majordhome_documents_questions WITH (security_invoker = true)` (toutes les colonnes), `REVOKE ALL … FROM PUBLIC, anon`, `GRANT SELECT … TO authenticated, service_role`.
  - `public.documents_question_ranger(p_org_id uuid, p_user_id uuid, p_client_id uuid, p_equipment_model_id uuid, p_question text, p_reponse jsonb, p_rien_trouve boolean, p_details jsonb, p_ia_usage_id uuid) RETURNS uuid` : refuse `membre_requis` si `p_user_id` n'est pas membre actif de `p_org_id`, `client_autre_organisation` si le client n'est pas de `p_org_id`, `modele_autre_organisation` de même ; `p_details` = `{ modele, cout_usd, credits, duree_ms }`.
  - `public.documents_question_signaler(p_org_id uuid, p_id uuid, p_user_id uuid, p_commentaire text) RETURNS boolean` : vrai si la question est de `p_org_id` ; le premier signalement est gardé (un second ne l'écrase pas).
  - `public.documents_question_etat_client(p_org_id uuid, p_client_id uuid) RETURNS TABLE (equipment_id uuid, equipment_model_id uuid, documents int, prets int, sources_en_attente uuid[])` : une ligne par appareil du client (`equipments.project_id` = `clients.project_id`) ; documents = lignes de `majordhome_equipment_model_documents` de l'appareil pour `p_org_id` ; `prets` = celles dont le document du RAG (par `rag_sources.source_id`) est `pret` ; `sources_en_attente` = identifiants `equipment_documents` dont le document est `en_attente`.
  - `public.rag_documents_appareils(p_org_id uuid, p_document_ids uuid[], p_client_id uuid DEFAULT NULL) RETURNS TABLE (document_id uuid, appareil text)` : pour chaque document, les fiches de modèle de `p_org_id` qu'il sert (`rag_sources` → `equipment_documents.equipment_model_id` → `equipment_models`), `appareil` = `brand || ' ' || name` ; avec `p_client_id`, seulement les modèles des appareils de ce client ; un document de marque sans modèle rend la marque seule.

- [ ] **Step 1: écrire les assertions** (`assert-documents-questions.sql`, blocs `DO $$ … RAISE EXCEPTION … $$`), chacune nommée :
  1. `anon` n'a aucun privilège sur la table ni sur la vue ; `authenticated` n'a ni INSERT, ni UPDATE, ni DELETE ;
  2. les quatre fonctions ne sont exécutables ni par `anon` ni par `authenticated` (`has_function_privilege`) ;
  3. `ranger` refuse un utilisateur non membre et un client d'une autre organisation ;
  4. sous `SET LOCAL ROLE authenticated` : l'auteur lit sa question ; un membre d'une AUTRE organisation lit 0 ligne ; un membre sans `clients.view` ne lit pas la question d'un collègue sur un client ; un membre avec `clients.view` la lit ; un membre non administrateur ne lit pas la question libre (sans client) d'un collègue ; l'administrateur lit tout ;
  5. `signaler` : rend faux pour une question d'une autre organisation ; un second signalement ne remplace pas le premier ;
  6. `etat_client` et `rag_documents_appareils` ne rendent rien pour un client ou un document d'une autre organisation.
- [ ] **Step 2: écrire la migration**, puis la répéter : `node scripts/migration-rehearsal/run.mjs --migration <chaîne> --assert scripts/migration-rehearsal/assert-documents-questions.sql`, la chaîne étant `fixture-equipment-documents-prod.sql`, `20261201_1`, `20261201_3`, `20261203_1`, `20261203_2`, `20261203_3` puis celle-ci (les tables du RAG ne sont pas dans la photo ; `20261201_2` ne se rejoue pas en local, pgvector manque). Attendu : aucune exception.
- [ ] **Step 3:** si la photo du harnais est trop ancienne pour la chaîne, le dire dans le compte rendu de la tâche au lieu de contourner ; l'essai annulé en production (tâche 13) reste alors la seule preuve.
- [ ] **Step 4:** commit `feat(documents): table des questions à la documentation et lectures de service (non appliquée)`.

### Task 6: Edge `documents-repondre`

**Files:**
- Create: `supabase/functions/documents-repondre/index.ts`
- Modify: `supabase/config.toml` (`[functions.documents-repondre]`, `verify_jwt = true`, une ligne de commentaire comme ses voisines)
- Test: `scripts/documents/edges-question.test.mjs` (complété)

**Interfaces:**
- Consumes: `rechercherPassages` (tâche 4) ; `validerDemande`, `decisionAppel`, `construireConsigneQuestion`, `verifierReponseQuestion`, `reponseAGarder`, `reponseSansModele`, `creditsMaxQuestion`, `OUTIL_REPONSE_QUESTION`, `MAX_TOKENS_QUESTION`, `PASSAGES_MAX` (tâche 2) ; `COLONNES_CONTEXTE`, `construireContexteClient` (tâche 3) ; `appelerClaude`, `iaConfiguree` (`_shared/ia.ts`) ; `reserverCredits`, `reglerCredits`, `annulerCredits` (`_shared/iaCredits.ts`) ; `USAGES` ; les quatre RPC de la tâche 5 ; `rag_document_prioriser(p_org_id, p_source_ids)`.
- Produces: `POST /functions/v1/documents-repondre`, corps `{ org_id, action, … }`, réponse HTTP 200 `{ data, error }` où `error` est un code de `CODES_QUESTION` (500 seulement pour l'inattendu) :
  - `etat` `{ client_id? }` → `{ estimation, appareils: [{ id, libelle, documents, prets }] }` (`appareils` absent sans client) ;
  - `preparer` `{ client_id }` → `{ demandes: number }` ;
  - `demander` `{ question, client_id?, equipment_model_id? }` → `{ question_id: string|null, reponse, par_mots_seulement: boolean }` ;
  - `historique` `{ client_id?, portee? }` → `{ questions: [...] }` (30 au plus, récentes d'abord) ;
  - `signaler` `{ question_id, commentaire? }` → `{ ok: true }`.

- [ ] **Step 1: tests statiques qui échouent** (ajoutés à `edges-question.test.mjs`) :

```js
const src = () => lire('supabase/functions/documents-repondre/index.ts');
test('ordre : crédits réservés avant le modèle, annulés en cas d\'échec', () => {
  const s = src();
  assert.ok(s.indexOf('reserverCredits(') > 0 && s.indexOf('reserverCredits(') < s.indexOf('appelerClaude('));
  assert.ok((s.match(/annulerCredits\(/g) || []).length >= 2);
});
test('le contexte du client ne lit que les colonnes autorisées, au jeton de la personne', () => {
  const s = src();
  assert.doesNotMatch(s, /purchase_price|first_name|last_name|client_email|client_phone|notes_internes/);
  assert.match(s, /COLONNES_CONTEXTE\.appareils/); assert.match(s, /COLONNES_CONTEXTE\.lignesDevis/);
});
test('ni la question ni la réponse dans les journaux ; pas de contrôle du nom du client', () => {
  const s = src();
  for (const ligne of s.split('\n').filter((l) => l.includes('console.'))) assert.doesNotMatch(ligne, /question|reponse|contexte/i, ligne);
  assert.doesNotMatch(s, /controlerDemande/);
});
test('module, droits et recherche partagée', () => {
  const s = src();
  assert.match(s, /"questions_documents"/); assert.match(s, /"ia_service"/);
  assert.match(s, /p_resource: "documents", p_action: "view"/); assert.match(s, /p_resource: "clients", p_action: "view"/);
  assert.match(s, /rechercherPassages\(/); assert.doesNotMatch(s, /rpc\("rag_rechercher"/);
});
test('les devis ne sont lus qu\'avec le droit de les voir ; la recherche est jugée avant la décision', () => {
  const s = src();
  assert.match(s, /p_resource: "devis", p_action: "view"/);
  assert.ok(s.indexOf('rechercherPassages(') < s.indexOf('decisionAppel('));
});
```

Les messages de `console.*` de cette edge n'emploient pas les mots « question », « reponse » ni « contexte » (le test les refuse) : écrire « demande », « rangement », « fiche ».

- [ ] **Step 2:** échec constaté.
- [ ] **Step 3: écrire l'edge**, sur le patron de `supabase/functions/ia-notice/index.ts` (mêmes aides `ok` / `refus`, client `user` au jeton, `sanitizeError`). Ordre de `demander`, qui ne se discute pas :
  1. `requireOrgMembership` ; modules `ia_service` ET `questions_documents` (`module_ferme`) ; `user_can(documents, view)` ; avec `client_id` : `user_can(clients, view)` puis le client lu AU JETON dans `majordhome_clients` (`id, project_id`, filtré `org_id`), absent ⇒ `client_introuvable` ; `validerDemande` ;
  2. `rechercherPassages(user, { couches: ['commune', 'entreprise', 'dossier'], nombre: PASSAGES_MAX, … })` ; `ok: false` ⇒ refus du code rendu ; journal `recherche_documents` à 0 crédit comme `documents-rechercher` ;
  3. appareils des documents trouvés : `rag_documents_appareils(org, ids, client_id)` par le client de service ; une erreur ici laisse `appareils: []` et se journalise (code seul) ;
  4. contexte (avec `client_id`) : lectures au jeton, en parallèle, chacune avec la liste de `COLONNES_CONTEXTE` ; une lecture en erreur ou refusée rend `null` pour sa partie (jamais une erreur globale). Appareils par `project_id` ; modèles par leurs identifiants ; contrat par `client_id` ; interventions par `project_id`, `parent_id IS NULL`, dix dernières ; **les devis ne sont lus que si `user_can(devis, view)` est vrai** (sinon les deux parties sont `null`) : devis natifs par `client_id` et leurs lignes par `quote_id` ; devis Pennylane : identifiant du client chez Pennylane lu dans `majordhome_pennylane_sync` avec les mêmes filtres que `src/shared/services/pennylane.service.js:140-173`, puis `majordhome_pennylane_quotes` par `customer_id` (pas de correspondance ⇒ partie absente) ;
  5. `decisionAppel` : `rien_documentation` ou `rien_a_lire` ⇒ `reponseSansModele`, rangée (`modele` nul, 0 crédit), rendue, aucun appel ;
  6. `iaConfiguree()` sinon `ia_indisponible` ; `reserverCredits` (usage `question_documents`, `creditsMax` par `creditsMaxQuestion` sur la consigne construite, `objet: {}`) ; solde épuisé ⇒ `credits_epuises` ;
  7. `appelerClaude({ modele: USAGES.question_documents.modele, system, blocs, outil: OUTIL_REPONSE_QUESTION, maxTokens: MAX_TOKENS_QUESTION })` ; échec ⇒ `annulerCredits` puis `ia_indisponible` ;
  8. `verifierReponseQuestion` ; `ok: false` ⇒ `annulerCredits` puis `reponse_illisible` ;
  9. `reglerCredits` (un échec de règlement est journalisé, la réponse est rendue) ; `documents_question_ranger` (un échec rend `question_id: null` avec la réponse).
  - `etat` et `preparer` : `documents_question_etat_client` ; `libelle` d'un appareil = marque et modèle lus au jeton ; `preparer` passe l'union des `sources_en_attente` à `rag_document_prioriser`.
  - `historique` : lu AU JETON dans `majordhome_documents_questions` (la RLS décide) ; `portee: 'toutes'` exige `auth.membershipRole === 'org_admin'`, sinon `non_autorise` ; signalées d'abord pour cette portée.
  - `signaler` : la question doit être lisible AU JETON (sinon `question_introuvable`), puis `documents_question_signaler`.
  - Chaque écriture lit son `{ error }`.
- [ ] **Step 4:** `node --test scripts/documents/edges-question.test.mjs` vert ; `deno check supabase/functions/documents-repondre/index.ts` si `deno` est installé.
- [ ] **Step 5:** commit `feat(documents): edge documents-repondre (non déployée)`.

### Task 7: Le lecteur ouvre un document commun

**Files:**
- Modify: `src/lib/catalogue/documentsAppareil.js`, `src/apps/artisan/components/equipements/lecteur/LecteurDocument.jsx`
- Test: `scripts/catalogue/documents-appareil.test.mjs`

**Interfaces:**
- Produces: `cibleDeSignature(doc)` → `{ bucket: 'product-documents' | 'documents-communs', chemin: string } | null`. `LecteurDocument` accepte `source.doc.bucket` (facultatif, défaut `product-documents`).

- [ ] **Step 1: test qui échoue**

```js
test('cibleDeSignature', () => {
  assert.deepEqual(cibleDeSignature({ storage_path: 'o/x.pdf' }), { bucket: 'product-documents', chemin: 'o/x.pdf' });
  assert.deepEqual(cibleDeSignature({ storage_path: 'etag_a.pdf', bucket: 'documents-communs' }), { bucket: 'documents-communs', chemin: 'etag_a.pdf' });
  assert.equal(cibleDeSignature({ storage_path: 'x.pdf', bucket: 'invoices' }), null);
  assert.equal(cibleDeSignature({ bucket: 'documents-communs' }), null);
  assert.equal(cibleDeSignature(null), null);
});
```

- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** écrire `cibleDeSignature` ; dans `LecteurDocument`, signer par `storageService.getSignedUrl(cible.bucket, cible.chemin, 3600)` (`@services/storage.service`, déjà utilisé par `bibliotheque.service.js`) quand le bucket est `documents-communs`, sinon garder `equipmentDocumentsService.getSignedUrl`. L'effet dépend du bucket ET du chemin. Aucun autre appelant ne change.
- [ ] **Step 4:** test vert, `npm run lint`.
- [ ] **Step 5:** commit `feat(documents): le lecteur ouvre la copie d'un document commun`.

### Task 8: Service, hooks et règles de l'écran

**Files:**
- Create: `src/lib/documents/questionEcran.js`, `src/shared/services/questionsDocuments.service.js`, `src/shared/hooks/useQuestionsDocuments.js`
- Modify: `src/shared/hooks/cacheKeys.js`
- Test: `scripts/documents/question-ecran.test.mjs`

**Interfaces:**
- Produces :

```js
// questionEcran.js (pur, non copié pour Deno)
export function creerVerrou();                       // → { prendre(): boolean, rendre(): void }
export function etatBarre({ moduleOuvert, droit, enCours, question }); // → { visible: boolean, peutEnvoyer: boolean }
export function phraseCouverture(appareils);         // appareils de `etat`, undefined = inconnu → ''
export function libelleSource(source);               // « Notice · INVICTA Lodi 10 · p. 12 »
export function provenances(reponse);                // → Array<'documentation' | 'fiche' | 'sans_source' | 'rien'>
export function documentsEnPreparation(appareils);   // → number
// questionsDocuments.service.js — chaque méthode rend { data, error } ; un code de l'edge devient Error(CODES_QUESTION[code]) avec .code
export const questionsDocumentsService = { etat(orgId, { clientId }), preparer(orgId, clientId), demander(orgId, { question, clientId, equipmentModelId }), historique(orgId, { clientId, portee }), signaler(orgId, { questionId, commentaire }) };
// cacheKeys.js
export const questionsDocumentsKeys = { all: (orgId) => ['questions-documents', orgId], etat: (orgId, clientId) => [...], historique: (orgId, cle) => [...] };
// useQuestionsDocuments.js
export function useEtatQuestion({ clientId });       // useQuery, enabled: !!orgId
export function useDemanderDocumentation();          // useMutation, mutationFn déballe par unwrapResult
export function useHistoriqueQuestions({ clientId, portee, enabled });
export function useSignalerQuestion();
```

- [ ] **Step 1: tests qui échouent**

```js
test('verrou : un seul envoi à la fois', () => {
  const v = creerVerrou();
  assert.equal(v.prendre(), true); assert.equal(v.prendre(), false);
  v.rendre(); assert.equal(v.prendre(), true);
});
test('etatBarre', () => {
  assert.deepEqual(etatBarre({ moduleOuvert: false, droit: true, enCours: false, question: 'x' }), { visible: false, peutEnvoyer: false });
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: true, question: 'x' }).peutEnvoyer, false);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: '   ' }).peutEnvoyer, false);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: 'a'.repeat(501) }).peutEnvoyer, false);
});
test('phraseCouverture', () => {
  assert.equal(phraseCouverture(undefined), '');
  assert.equal(phraseCouverture([]), 'Ce client n’a aucun appareil enregistré : la réponse ne s’appuiera que sur sa fiche.');
  assert.equal(phraseCouverture([{ documents: 2, prets: 2 }, { documents: 0, prets: 0 }, { documents: 1, prets: 0 }]), 'Documentation : 1 appareil sur 3. 1 document en préparation.');
  assert.equal(phraseCouverture([{ documents: 0, prets: 0 }]), 'Aucune documentation pour les appareils de ce client : la réponse ne s’appuiera que sur sa fiche.');
});
test('libelleSource', () => {
  assert.equal(libelleSource({ titre: 'Notice', appareils: ['INVICTA Lodi 10'], pages: 'p. 12' }), 'Notice · INVICTA Lodi 10 · p. 12');
  assert.equal(libelleSource({ titre: 'Notice.pdf', appareils: [], pages: '' }), 'Notice.pdf');
});
test('provenances', () => {
  assert.deepEqual(provenances({ rien_trouve: true, sources: [] }), ['rien']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [{}], d_apres_la_fiche: true }), ['documentation', 'fiche']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [], sans_source: true }), ['sans_source']);
});
```

- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** écrire les trois fichiers et les clés. Un appareil est « documenté » quand `prets ≥ 1`. Le service appelle `supabase.functions.invoke('documents-repondre', { body })` et passe par `withErrorHandling`. `useDemanderDocumentation` invalide `questionsDocumentsKeys.historique` en cas de succès.
- [ ] **Step 4:** `node --test scripts/documents/question-ecran.test.mjs` vert, `npm run lint`.
- [ ] **Step 5:** commit `feat(documents): service, hooks et règles d'écran de la question à la documentation`.

### Task 9: Composant de question et entrée « fiche client »

**Files:**
- Create: `src/apps/artisan/components/documents/QuestionDocuments.jsx`, `src/apps/artisan/components/documents/ReponseDocumentation.jsx`
- Modify: `src/apps/artisan/pages/client-detail/TabResume.jsx` (colonne large, au-dessus des prochaines interventions)

**Interfaces:**
- Consumes: tâche 7 (`LecteurDocument`), tâche 8 (hooks, règles), `useAuth().organization.settings` par `useOrgSettings()` pour `moduleActif`, `useCanAccess().can`.
- Produces: `<QuestionDocuments clientId? equipmentModel? onRetirerModele? />` (`equipmentModel` = `{ id, libelle }`) ; `<ReponseDocumentation question reponse onSignaler />`.

- [ ] **Step 1:** `QuestionDocuments` : `Card` titrée « Demander à la documentation » ; champ d'une ligne (500 caractères, Entrée envoie) et bouton `primary` « Demander » ; garde `etatBarre` (rien de rendu si `visible` est faux) ; verrou `creerVerrou` pris avant `mutateAsync`, rendu dans `finally` ; pendant l'attente, blocs gris de `ui/squelette.jsx` ; erreur = la phrase de l'erreur dans un bandeau, la question reste dans le champ. Avec `clientId` : `useEtatQuestion`, `phraseCouverture` sous la barre, et un appel à `preparer` au montage quand `documentsEnPreparation(appareils) > 0` (une fois par montage). Avec `equipmentModel` : une étiquette retirable « Sur : <libellé> ».
- [ ] **Step 2:** `ReponseDocumentation` : le texte ; les étapes en liste numérotée ; une ligne par provenance (`provenances`) : « D'après la documentation » suivie des sources en boutons `link` (`libelleSource`), « D'après la fiche du client », « Sans source vérifiée » (ton `st-attente`), ou « Rien dans la documentation. » ; clic sur une source ⇒ `LecteurDocument` sous la réponse, dans la page, avec `source = { kind: 'doc', doc: { storage_path: chemin, bucket, file_name: 'document.pdf', label: titre } }` et `pageInitiale = pageDebut` ; source sans `chemin` ⇒ « Pas encore disponible » ; bouton `ghost` « Ce n'est pas juste » qui ouvre un champ de commentaire facultatif puis appelle `useSignalerQuestion` (masqué si `question_id` est nul), remplacé par « Signalé » ensuite. Mention « Recherche par mots seulement » quand `par_mots_seulement` est vrai.
- [ ] **Step 3:** dans `TabResume`, monter `<QuestionDocuments clientId={client.id} />`. Le bloc MonsieurDPE ne bouge pas.
- [ ] **Step 4:** `npm run lint`, `npx vite build`, `node scripts/audit-ui.mjs`, `npm run audit:dead-code` → aucun écart nouveau.
- [ ] **Step 5:** commit `feat(documents): demander à la documentation depuis la fiche client`.

### Task 10: Entrée « Bibliothèque » et questions posées

**Files:**
- Create: `src/apps/artisan/components/documents/QuestionsPosees.jsx`
- Modify: `src/apps/artisan/pages/Bibliotheque.jsx`, `src/apps/artisan/components/bibliotheque/TableauCroise.jsx`

**Interfaces:**
- Consumes: `QuestionDocuments` (tâche 9), `useHistoriqueQuestions({ portee: 'toutes' })`, `ReponseDocumentation`.

- [ ] **Step 1:** `Bibliotheque.jsx` : état `modeleQuestion` (`{ id, libelle } | null`) ; `<QuestionDocuments equipmentModel={modeleQuestion} onRetirerModele={() => setModeleQuestion(null)} />` au-dessus des filtres.
- [ ] **Step 2:** `TableauCroise.jsx` : sur la ligne d'un modèle qui a un identifiant de fiche de modèle, un bouton `ghost` « Demander sur ce modèle » appelle `onDemanderSurModele({ id, libelle })` (prop nouvelle, facultative) ; une ligne sans fiche de modèle n'a pas le bouton.
- [ ] **Step 3:** `QuestionsPosees.jsx` : `SidePanel` ouvert par un lien « Questions posées » de l'en-tête, visible de l'administrateur seul (`isOrgAdmin`) ; liste (date, auteur, question, pastille « Signalée ») ; clic ⇒ la réponse par `ReponseDocumentation` en lecture (sans bouton de signalement) et le commentaire du signalement ; lecture en échec ⇒ bandeau ; liste vide ⇒ `EmptyState`.
- [ ] **Step 4:** `npm run lint`, `npx vite build`, `node scripts/audit-ui.mjs`, `npm run audit:dead-code`.
- [ ] **Step 5:** commit `feat(documents): demander à la documentation depuis la Bibliothèque, questions posées`.

### Task 11: Coût d'une page lue par l'image

**Files:**
- Modify: `src/lib/documents/ingestion.js:11-14`
- Test: `scripts/documents/ingestion.test.mjs`

- [ ] **Step 1:** ajouter le test `assert.equal(COUT_LECTURE_PAGE_USD, 0.018)` et ajuster les montants attendus des tests d'estimation existants qui en dépendent.
- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** passer la constante à `0.018` et réécrire son commentaire : « mesuré le 2026-11-30 sur 78 pages lues par l'image (1,41 $ pour les 8 documents du banc) ».
- [ ] **Step 4:** `npm run sync:tournee-engine`, `npm run audit:documents` vert.
- [ ] **Step 5:** commit `fix(documents): coût mesuré de la lecture par l'image (0,018 $ la page)`.

### Task 12: Banc de réponses

**Files:**
- Create: `scripts/documents/banc-reponse.mjs`, `scripts/documents/banc-reponse-regles.mjs`
- Test: `scripts/documents/banc-reponse.test.mjs`

**Interfaces:**
- Consumes: `questionsDuBanc`, `sqlRecherche` (`banc-recherche-regles.mjs`) ; `construireConsigneQuestion`, `verifierReponseQuestion`, `OUTIL_REPONSE_QUESTION`, `MAX_TOKENS_QUESTION` ; `coutUsd` ; l'edge temporaire `ia-banc-relais` (dans le dépôt, à déployer puis supprimer sur le oui d'Eric).
- Produces: `noterReponse(q, { passages, verif })` → `{ pageCitee: boolean, documentCite: boolean, refusJuste: boolean|null, sansSource: boolean }` ; `resumerReponses(lignes)` → `{ total, pageCitee, documentCite, refusJustes, sansSource, coutMoyenUsd, dureeP50Ms }`.

- [ ] **Step 1: tests qui échouent** : une page attendue 12 citée par un passage `pageDebut 11, pageFin 12` ⇒ `pageCitee` vrai (± 1) ; citation d'un autre document ⇒ `documentCite` faux ; question marquée « sans réponse dans la documentation » avec `rienTrouve` vrai ⇒ `refusJuste` vrai ; `resumerReponses([])` rend des zéros sans division par zéro.
- [ ] **Step 2:** échec constaté.
- [ ] **Step 3:** écrire les règles puis le script, sur le patron de `scripts/documents/banc-recherche.mjs` (mêmes options `--env`, `--ref`, `--org`, `--ids`, `--out`, `--dry-run`) plus `--model` (défaut `USAGES.question_documents.modele`), `--sans-filtre`, `--relais`. `--dry-run` n'appelle rien et estime le coût. Sans `--relais` ni clé locale, le script s'arrête avec une phrase. Rapport dans `scripts/documents/out/` ; ce dossier n'est pas ignoré par git aujourd'hui : ajouter la ligne `scripts/documents/out/` à `.gitignore`, à côté de `scripts/ia/out/`. Contenu du rapport : taux par mesure, coût d'une question isolée, durée médiane, et la liste des questions dont les attendus ne sont pas validés par Eric.
- [ ] **Step 4:** `node --test scripts/documents/banc-reponse.test.mjs` vert ; `node scripts/documents/banc-reponse.mjs --dry-run` liste les 22 questions sans appel.
- [ ] **Step 5:** commit `feat(documents): banc de réponses de la question à la documentation`.

### Task 13: Mise en service, recette, règles du dépôt

**Files:**
- Create: `docs/superpowers/plans/2026-12-04-interroger-documentation-mise-en-service.md`, `docs/recette-2026-12-interroger-documentation.md`
- Modify: `CLAUDE.md` (une section « Interroger la documentation (POC, 2026-12) » après « Outil Documents (RAG) »)

- [ ] **Step 1: document de mise en service**, gestes numérotés, **un oui d'Eric par geste**, avec un journal daté en fin de fichier :
  1. Rattacher à leur fiche de modèle les 13 appareils Invicta qui ont un modèle saisi sans rattachement (à la main, dans l'application).
  2. Essai annulé en production de `20261205_1` avec les assertions (`scripts/documents/essai-en-prod.mjs`), puis application et inscription au registre des migrations.
  3. Déployer `documents-ingestion` (constante de coût), `documents-rechercher` (recherche partagée), `documents-repondre`, `baikal-admin` (catalogue des modules).
  4. Mesure gratuite : action `mesurer` de `documents-ingestion` ; requête SQL en lecture seule donnant, pour les documents rattachés à un modèle installé, les pages à lire par l'image ; montant = pages × 0,018 $, annoncé à Eric.
  5. Sur son oui au montant : `rag_document_prioriser` pour ces documents (organisation par organisation) ; suivi jusqu'à « prêt ».
  6. Banc de réponses : déployer `ia-banc-relais`, passer le banc borné puis sans borne avec Haiku, puis Sonnet si Haiku est sous 18 / 22 ; supprimer le relais ; fixer le modèle et `USAGES.question_documents.estimation` sur la mesure d'une question isolée ; redéployer `documents-repondre`.
  7. Pousser le site.
  8. Ouvrir `questions_documents` pour Mayer (Baikal ou `org_set_modules`).
  9. Recette dans le navigateur d'Eric.
  10. Ajouter les fonctions de `20261205_1` à `FUNCTIONS` de `scripts/migration-rehearsal/snapshot.mjs` avant toute nouvelle photo.
- [ ] **Step 2: recette** (`docs/recette-2026-12-interroger-documentation.md`), tests numérotés C701 et suivants, au format des recettes existantes : question sur un client Invicta documenté (réponse, source ouverte à la bonne page) ; client sans documentation (phrase, réponse d'après la fiche) ; question hors sujet (« Rien dans la documentation », 0 crédit) ; Bibliothèque en question libre puis « Demander sur ce modèle » ; « Ce n'est pas juste » puis « Questions posées » ; compte technicien (barre visible, devis absents du contexte) ; téléphone ; double clic ; crédits au journal « Utilisation de l'IA » ; dix vraies questions de SAV notées par Eric.
- [ ] **Step 3: `CLAUDE.md`** : les règles qui mordent, en dix lignes au plus — une seule définition de la recherche (`_shared/documents/recherche.ts`), les modules purs et leur copie, ce que le POC relâche et pour qui, colonnes du contexte = `COLONNES_CONTEXTE` seule liste, ordre crédits → modèle → vérification → rangement, edges à redéployer après toute modif de `src/lib/documents/`, état de mise en service.
- [ ] **Step 4:** `npm run audit:quality` vert de bout en bout.
- [ ] **Step 5:** commit `docs(documents): mise en service et recette de la question à la documentation`.

---

## Ce que ce plan ne fait pas

Le contenu des autres marques, la base articles, les questions de suivi, le branchement dans l'assistant, la lecture des lignes d'un devis Pennylane, les documents d'entreprise et les fichiers déposés sur un client : tranches suivantes de la spec (§ 11), chacune avec son cadrage.
