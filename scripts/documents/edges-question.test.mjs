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
