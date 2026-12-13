// scripts/sync-tournee-engine.mjs
// ============================================================================
// Copie les modules PURS du moteur de tournées (src/lib/tournee/*.js +
// src/lib/sectorClustering.js) vers supabase/functions/_shared/tournee/, pour
// que l'edge slots-propose exécute EXACTEMENT le code de l'écran — et, depuis
// 2026-09-12, les modules partagés listés dans PARTAGES vers _shared/ (SMS).
//
// Source unique = src/lib. Ne JAMAIS éditer les copies : elles sont régénérées
// par `npm run sync:tournee-engine`, et scripts/tournee/sync-engine.test.mjs
// (dans `npm run audit:quality`) échoue dès qu'une copie diverge de sa source.
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(racine, 'src', 'lib', 'tournee');
const DST = path.join(racine, 'supabase', 'functions', '_shared', 'tournee');
const NOMS = [
  'arrets', 'creneaux', 'duree', 'eligibilite', 'geo', 'matrice', 'timeline', 'sequence',
  'proposer-contrat', 'loaders', 'trajets-core', 'reglages', 'plein', 'competences', 'etat', 'auto-rdv',
  'populations', 'secteurs', 'etiquetage', 'invitations', 'extremites',
];

// Modules purs hors moteur de tournées, partagés avec d'autres edges (sms-rappel-rdv) :
// copiés à plat dans _shared/. Même règle : source unique = src/lib, copie régénérée.
const PARTAGES = ['smsCampaigns', 'phoneUtils', 'modules', 'autoRdvEmailTemplates', 'agentTelephonique', 'leadWelcomeEmail', 'dpeCorpus', 'dpeLien', 'dpeRapportEmailTemplate', 'assistantPieces', 'pvReception', 'pvPoints', 'interventionStoragePath', 'rapportSav', 'invoiceEmailTemplate', 'contratEmailTemplates', 'emailsAutomatiques', 'expediteur', 'sequencesEmails', 'mailHabillage', 'mailCorps', 'mailRedaction', 'pennylaneLignesDevis', 'devisAccord', 'savDevis', 'mensualisation', 'mensualisationEmailTemplates', 'datesFr'];

// Module Maintenance (règle d'échéance + contenu de l'e-mail du soir) → edge maintenance-digest.
// Copiés dans _shared/maintenance/ : digestModel importe './echeances.js' (même dossier).
const MAINTENANCE = ['echeances', 'digestModel', 'vocabulaire'];

// Webshop (process de l'étape 2 : actions par envoi, gabarits d'e-mail) → edge des transitions.
// Copiés dans _shared/webshop/ : process.js et emailTemplates.js importent './orders.js' et
// './reglages.js' (même dossier, imports relatifs conservés tels quels).
const WEBSHOP = ['orders', 'reglages', 'process', 'emailTemplates'];

// Catalogue fournisseur (adaptateurs relevé → lignes de catalogue) → edge supplier-catalog-sync ; enrichissement → catalog-item-enrich ;
// offreFournisseur (offre PDF lue par l'IA) → supplier-offer-import.
// Copiés dans _shared/catalogue/ (offreFournisseur importe './modelKey.js', même dossier).
const CATALOGUE = ['suitecommerce', 'woocommerce', 'woocommercePieces', 'cataloguePieces', 'modelKey', 'mapping', 'releve', 'enrichissement', 'enrichissementAppareil', 'ressourcesPage', 'offreFournisseur', 'nomenclature'];

// Identité de l'entreprise et liaison HésiaSun → edges hesiasun-identite et hesiasun-identite-cron.
// Copiés dans _shared/organisation/ : liaisonHesiasun.js importe './identite.js' (même dossier).
const ORGANISATION = ['identite', 'liaisonHesiasun'];

// Aspirateur de sites fournisseurs → edges fournisseur-aspirer, -modele, -retour. Copiés dans _shared/aspirateur/
// (recette.js importe './domaine.js', même dossier). Le service VPS a sa propre copie (scripts/sync-aspirateur.mjs).
const ASPIRATEUR = ['codes', 'domaine', 'recette', 'lecture', 'propositions', 'relais'];

// Socle IA (crédits, notice) → edges IA. Copiés dans _shared/ia/ (credits.js importe '../modules.js', déjà copié dans _shared/).
const IA = ['credits', 'lisibilite', 'codes', 'reponseNotice'];

// Outil Documents (RAG) → edges documents-ingestion, documents-rechercher. Copiés dans _shared/documents/.
const DOCUMENTS = ['motsCles', 'poidsCouche', 'reglages', 'decoupage', 'vecteursLots', 'ingestion', 'reponseRecherche', 'classement', 'identification', 'reponseQuestion', 'contexteClient', 'enrichissement', 'accrochesQuestion', 'signature', 'natureDocument'];

// Assistant IA, bêta « explorer la base » → edge assistant-base. Copiés dans _shared/assistant/.
const ASSISTANT = ['codes', 'question', 'resultat', 'notesBase', 'carte'];

export const FICHIERS = [
  ...ORGANISATION.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'organisation', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'organisation', `${n}.js`),
  })),
  ...NOMS.map((n) => ({ source: path.join(SRC, `${n}.js`), cible: path.join(DST, `${n}.js`) })),
  ...MAINTENANCE.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'maintenance', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'maintenance', `${n}.js`),
  })),
  ...WEBSHOP.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'webshop', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'webshop', `${n}.js`),
  })),
  ...ASPIRATEUR.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'aspirateur', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'aspirateur', `${n}.js`),
  })),
  ...IA.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'ia', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'ia', `${n}.js`),
  })),
  ...DOCUMENTS.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'documents', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'documents', `${n}.js`),
  })),
  ...ASSISTANT.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'assistant', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'assistant', `${n}.js`),
  })),
  ...CATALOGUE.map((n) => ({
    source: path.join(racine, 'src', 'lib', 'catalogue', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', 'catalogue', `${n}.js`),
  })),
  { source: path.join(racine, 'src', 'lib', 'sectorClustering.js'), cible: path.join(DST, 'sectorClustering.js') },
  ...PARTAGES.map((n) => ({
    source: path.join(racine, 'src', 'lib', `${n}.js`),
    cible: path.join(racine, 'supabase', 'functions', '_shared', `${n}.js`),
  })),
];

/**
 * Contenu d'une copie à partir de sa source. Seule réécriture : geo.js importe
 * sectorClustering depuis le même dossier (la copie est à plat).
 */
export function transformer(source, contenu) {
  const relatif = path.relative(racine, source).replace(/\\/g, '/');
  const entete = `// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis ${relatif} — ne pas éditer.\n`;
  // Fins de ligne normalisées en LF : un checkout Windows (autocrlf) livre la source
  // en CRLF ; la copie doit rester identique octet pour octet à ce que git versionne.
  return entete + contenu
    .replace(/\r\n/g, '\n')
    .replace("from '../sectorClustering.js'", "from './sectorClustering.js'");
}

const lanceDirectement = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (lanceDirectement) {
  for (const { source, cible } of FICHIERS) {
    mkdirSync(path.dirname(cible), { recursive: true });
    writeFileSync(cible, transformer(source, readFileSync(source, 'utf8')));
  }
  console.log(`${FICHIERS.length} fichiers synchronisés vers ${path.relative(racine, DST)}`);
}
