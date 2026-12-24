// scripts/documents/edges-question.test.mjs — contrôles statiques des edges de la question à la documentation
// (lecture des sources, pas d'exécution). Run : node --test scripts/documents/edges-question.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');

test('la recherche n\'a qu\'une définition', () => {
  assert.equal((lire('supabase/functions/_shared/documents/recherche.ts').match(/rpc\("rag_rechercher"/g) || []).length, 1);
  assert.doesNotMatch(lire('supabase/functions/documents-rechercher/index.ts'), /rpc\("rag_rechercher"/);
  assert.match(lire('supabase/functions/documents-rechercher/index.ts'), /rechercherPassages\(/);
});

test('la recherche partagée : au jeton reçu, modèle de vecteurs actif, refus distingués', () => {
  const s = lire('supabase/functions/_shared/documents/recherche.ts');
  assert.match(s, /MODELE_VECTEURS_ACTIF/);
  assert.match(s, /"42501"/); assert.match(s, /"non_autorise"/); assert.match(s, /"recherche_indisponible"/);
  assert.doesNotMatch(s, /SERVICE_ROLE|getAdminClient/);
  for (const ligne of s.split('\n').filter((l) => l.includes('console.'))) assert.doesNotMatch(ligne, /p\.question|\$\{question/, ligne);
});

test('documents-rechercher garde sa validation, son contrôle du client, son journal et sa mise en forme', () => {
  const s = lire('supabase/functions/documents-rechercher/index.ts');
  for (const motif of [/validerParametres\(/, /controlerDemande\(/, /"recherche_documents"/, /mettreEnForme\(/, /par_mots_seulement/]) assert.match(s, motif);
});

// ── documents-repondre ─────────────────────────────────────────────────────────────────────────────────────────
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
  for (const partie of ['modeles', 'contrat', 'interventions', 'devisPennylane', 'devisNatifs']) assert.ok(s.includes(`COLONNES_CONTEXTE.${partie}`), partie);
  // aucune lecture « tout » : une colonne ajoutée à une vue ne doit jamais partir au modèle sans passer par la liste
  assert.doesNotMatch(s, /\.select\(\s*["'`]\*["'`]/);
});

test('ni la question ni la réponse dans les journaux ; pas de contrôle du nom du client', () => {
  const s = src();
  for (const ligne of s.split('\n').filter((l) => l.includes('console.'))) assert.doesNotMatch(ligne, /question|reponse|contexte/i, ligne);
  assert.doesNotMatch(s, /controlerDemande/);
});

test('module, droits et recherche partagée', () => {
  const s = src();
  assert.doesNotMatch(s, /"questions_documents"/); assert.match(s, /iaOuverte\(settings, "documentation"\)/);
  assert.match(s, /p_resource: "documents", p_action: "view"/); assert.match(s, /p_resource: "clients", p_action: "view"/);
  assert.match(s, /rechercherPassages\(/); assert.doesNotMatch(s, /rpc\("rag_rechercher"/);
});

test('les devis ne sont lus qu\'avec le droit de les voir ; la recherche est jugée avant la décision', () => {
  const s = src();
  assert.match(s, /p_resource: "devis", p_action: "view"/);
  assert.ok(s.indexOf('rechercherPassages(') < s.indexOf('decisionAppel('));
});

test('recherche en panne : « indisponible », jamais « rien trouvé » ; rien à lire : aucun appel au modèle', () => {
  const s = src();
  assert.match(s, /if \(!r\.ok\) return refus\(r\.code\);\s*\n\s*if \(!r\.cherche\) return refus\("recherche_indisponible"\);/);
  // la décision « rien » rend avant toute réservation de crédits
  assert.ok(s.indexOf('reponseSansModele(') > 0 && s.indexOf('reponseSansModele(') < s.indexOf('reserverCredits('));
  assert.ok(s.indexOf('if (decision !== "appeler")') < s.indexOf('reserverCredits('));
});

test('fiche illisible : comptée, dite au modèle, jamais rangée comme « rien à lire »', () => {
  const s = lire('supabase/functions/documents-repondre/index.ts');
  assert.match(s, /partiesEnErreur\s*\+=\s*1/);
  assert.match(s, /decisionAppel\(\{[^}]*ficheIncomplete/);
  assert.match(s, /construireConsigneQuestion\(\{[^}]*ficheIncomplete/);
  const i = s.indexOf('"fiche_indisponible"');
  assert.ok(i > 0, 'refus fiche_indisponible');
  assert.ok(i < s.indexOf('reponseSansModele(decision'), 'le refus passe avant la réponse sans modèle rangée');
});

test('codes rendus par l\'edge : tous connus de CODES_QUESTION', async () => {
  const { CODES_QUESTION } = await import('../../src/lib/documents/reponseQuestion.js');
  const codes = [...src().matchAll(/refus\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(codes.length >= 6, 'trop peu de refus trouvés');
  for (const c of codes) assert.ok(Object.hasOwn(CODES_QUESTION, c), `code inconnu : ${c}`);
});

test('vérification, règlement puis rangement ; chaque RPC de service est appelée par le client de service', () => {
  const s = src();
  const i = (m) => s.indexOf(m);
  // `ranger(` est l'aide locale qui appelle documents_question_ranger : son DERNIER appel suit le règlement.
  assert.ok(i('appelerClaude(') > 0 && i('appelerClaude(') < i('verifierReponseQuestion(')
    && i('verifierReponseQuestion(') < i('reglerCredits(') && i('reglerCredits(') < s.lastIndexOf('await ranger('));
  for (const rpc of ['documents_question_ranger', 'documents_question_signaler', 'documents_question_etat_client', 'rag_documents_appareils', 'rag_document_prioriser']) {
    assert.ok(s.includes(`admin.rpc("${rpc}"`), rpc);
  }
  // l'historique et la question à signaler se lisent au jeton de la personne (la RLS décide)
  assert.match(s, /user\.from\("majordhome_documents_questions"\)/);
  assert.doesNotMatch(s, /admin\.from\("majordhome_documents_questions"\)/);
});

test('config : verify_jwt de documents-repondre à true', () => {
  assert.match(lire('supabase/config.toml'), /\[functions\.documents-repondre\]\s*\r?\nverify_jwt = true/);
});

test('consigne : la fiche n’est évoquée que si un client est en jeu (R806)', () => {
  const s = lire('supabase/functions/documents-repondre/index.ts');
  assert.match(s, /construireConsigneQuestion\(\{[^}]*avecFiche: Boolean\(p\.clientId\)/);
});

test('R803, R810 : métiers de la question et de l’appareil, bibliothèque fusionnée avec part garantie, jamais bloquante', () => {
  const s = lire('supabase/functions/_shared/documents/recherche.ts');
  assert.match(s, /metiersDuTexte\(p\.question\)/);
  assert.match(s, /rpc\("rag_libelles_appareils"/);
  assert.match(s, /p_metiers_favoris/);
  assert.match(s, /p_metiers: metiersAppareil/);
  assert.match(s, /fusionnerAvecPart\(/);
  assert.match(s, /bibliothèque de métier illisible/);
  const r = lire('supabase/functions/documents-repondre/index.ts');
  assert.match(r, /autorite: l\.autorite/);
  assert.match(r, /remplacePar: l\.remplace_par_titre/);
});

test('genre : passé par les deux edges, envoyé à la base seulement s’il est demandé', () => {
  for (const f of ['documents-rechercher', 'documents-repondre']) {
    assert.match(lire(`supabase/functions/${f}/index.ts`), /rechercherPassages\(user, \{[^}]*genre: p\.genre/, f);
  }
  assert.match(lire('supabase/functions/_shared/documents/recherche.ts'), /p\.genre \? \{ p_genre: p\.genre \} : \{\}/);
});
