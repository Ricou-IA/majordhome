// scripts/documents/sans-module-ia.test.mjs — l'IA est réservée au module `ia_service` (Eric, 2026-12-22).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONCTIONS_IA } from '../../src/lib/modules.js';
import { deposeSansModule, mentionDepot, mentionChangementType } from '../../src/lib/documents/sansModuleIa.js';
import { MENTION_PARTAGE, MENTION_PARTAGE_AU_DEPOT } from '../../src/lib/documents/reglages.js';
import { mentionClassement, typesProposes } from '../../src/lib/documents/classement.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FERME = { document_type: 'autre', scope: 'modele', classement: { raison_code: 'module_ferme' } };

test('dépôt : le partage n’est annoncé qu’avec le module', () => {
  assert.equal(mentionDepot('modele', true), MENTION_PARTAGE_AU_DEPOT);
  assert.equal(mentionDepot('appareil', true), null);
  for (const m of [false, undefined, null]) assert.equal(mentionDepot('modele', m), null);
});

test('changement de type : rien n’est partagé sans le module, ni pour un document déposé sans lui', () => {
  assert.equal(mentionChangementType('notice', { scope: 'modele', classement: null }, true), MENTION_PARTAGE);
  assert.equal(mentionChangementType('notice', { scope: 'modele', classement: null }, false), null);
  assert.equal(mentionChangementType('notice', FERME, true), null);
  assert.equal(mentionChangementType(null, { scope: 'modele' }, true), null);
});

test('un document déposé sans le module n’affiche aucune mention de classement et garde tous ses types', () => {
  assert.equal(deposeSansModule(FERME), true);
  assert.equal(deposeSansModule({ classement: null }), false);
  assert.equal(deposeSansModule(null), false);
  assert.equal(mentionClassement(FERME), null);
  assert.ok(typesProposes(FERME).every((t) => t.bloque === false));
});

// Toute edge qui appelle un modèle contrôle le module. Une exception s'écrit ici, avec sa raison.
const EXCEPTIONS = {
  'documents-ingestion': 'cron : la base ne lui donne que les documents des entreprises dont le module est ouvert (20270102_1)',
  'ia-banc-relais': 'outil de mesure lancé depuis un poste (secret partagé), aucune entreprise',
  'assistant-pieces-cron': 'reprend les demandes ouvertes par assistant-pieces, qui contrôle le module',
  'fournisseur-aspirer-modele': 'relais du service : le travail est ouvert par fournisseur-aspirer, qui contrôle le module',
  'transcribe-dictation': 'partagée avec une autre application de l’instance ; aucun appel depuis Arpet',
};
// La garde nomme la fonction IA : c'est elle qui dit quel module est amélioré (FONCTIONS_IA, src/lib/modules.js).
const GARDE = /(?:refusSansModuleIa|iaOuverte)\([^;]*?["']([a-z_]+)["']\s*\)/g;
test('chaque edge qui appelle un modèle contrôle l’option IA et le module amélioré', () => {
  const dossier = path.join(RACINE, 'supabase', 'functions');
  const sansGarde = [];
  const attendu = {
    'ia-notice': 'depannage', 'assistant-pieces': 'depannage', 'documents-repondre': 'documentation', 'documents-rechercher': 'documentation',
    'mailing-rediger': 'redaction', 'assistant-base': 'assistant', 'supplier-offer-import': 'offre_fournisseur',
    'catalog-item-enrich': 'catalogue', 'catalog-normalize': 'catalogue', 'fournisseur-aspirer': 'catalogue',
    'equipment-model-enrich': 'appareil', 'company-document-extract': 'documents_entreprise', 'voice-extract-fieldreport': 'compte_rendu_vocal',
  };
  for (const [nom, fonction] of Object.entries(attendu)) {
    const lues = [...fs.readFileSync(path.join(dossier, nom, 'index.ts'), 'utf8').matchAll(GARDE)].map((m) => m[1]);
    assert.ok(lues.length > 0, `${nom} : aucune garde`);
    assert.ok(lues.every((f) => f === fonction), `${nom} : ${lues.join(', ')} au lieu de ${fonction}`);
    assert.ok(fonction in FONCTIONS_IA, `${fonction} hors FONCTIONS_IA`);
  }
  for (const nom of fs.readdirSync(dossier)) {
    const index = path.join(dossier, nom, 'index.ts');
    if (nom.startsWith('_') || !fs.existsSync(index)) continue;
    const code = fs.readdirSync(path.join(dossier, nom)).filter((f) => /\.(ts|js)$/.test(f) && !f.includes('.test.'))
      .map((f) => fs.readFileSync(path.join(dossier, nom, f), 'utf8')).join('\n');
    if (!/ANTHROPIC_API_KEY|OPENAI_API_KEY|api\.anthropic\.com|api\.openai\.com|_shared\/ia\.ts|vecteurs\.ts|assistantHermes\.ts/.test(code)) continue;
    if (![...code.matchAll(GARDE)].some((m) => m[1] in FONCTIONS_IA) && !(nom in EXCEPTIONS)) sansGarde.push(nom);
  }
  assert.deepEqual(sansGarde, []);
});
