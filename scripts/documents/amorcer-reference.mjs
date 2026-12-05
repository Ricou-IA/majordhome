// ============================================================================
// Amorçage de la référence commune des appareils (étiquetage des documents, tranche 1).
// Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.7.
//   - Invicta : lu en production dans la vue public.majordhome_equipment_models (origine `releve_fabricant`,
//     marque `invicta`), par pages de 1 000 triées par id (jamais la table entière d'un coup), puis
//     `construireLotInvicta` (un relevé vu par plusieurs entreprises ne compte qu'une fois).
//   - Edilkamin : lu dans scripts/documents/data/reference-edilkamin.json, RELU PAR ERIC avant tout chargement.
// `verifierLot` doit être vide, sinon rien ne part.
// Sans --envoyer : le lot est écrit dans scripts/documents/out/ et le script s'arrête (aucune écriture en base).
// Avec --envoyer (sur le oui d'Eric) : envoi à l'edge baikal-admin, action `reference-charger`, par tranches de
// 2 000 éléments au plus (marques, familles, variantes, électroniques et composants, liens, alias). Il faut
// MDH_BAIKAL_KEY dans le fichier env ; l'adresse des edges est DST_URL/functions/v1 (ou MDH_FUNCTIONS_URL).
// Usage : node scripts/documents/amorcer-reference.mjs --marque invicta|edilkamin [--envoyer] [--env .env.local]
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { construireLotInvicta, lotDepuisFichier, lotPourEnvoi, tranches, verifierLot, MAX_ELEMENTS } from './reference-lot.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MARQUE = opt('--marque');
const ENVOYER = args.includes('--envoyer');
const FICHIER_ENV = opt('--env', '.env.local');
const ICI = new URL('.', import.meta.url);
const PAGE = 1000;

if (!['invicta', 'edilkamin'].includes(MARQUE)) {
  console.error('--marque invicta|edilkamin requis');
  process.exit(2);
}

/** Lit le fichier env seulement quand il sert (Edilkamin sans envoi n'en a pas besoin). */
function lireEnv() {
  let brut;
  try { brut = readFileSync(FICHIER_ENV, 'utf8'); } catch {
    console.error(`Fichier env illisible : ${FICHIER_ENV}`);
    process.exit(2);
  }
  return Object.fromEntries(brut.split(/\r?\n/).filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')]; }));
}

/** Modèles Invicta relevés, par pages de 1 000 triées par id (curseur sur l'id). */
async function lireInvicta(env) {
  const { DST_URL, DST_KEY } = env;
  if (!DST_URL || !DST_KEY) { console.error('DST_URL et DST_KEY (service_role) requis dans le fichier env'); process.exit(2); }
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(DST_URL, DST_KEY, { auth: { persistSession: false } });
  const lignes = [];
  let apres = null;
  for (;;) {
    let q = supabase.from('majordhome_equipment_models')
      .select('id, brand, brand_key, source_id, reference, model_name, model_name_key, category, lifecycle')
      .eq('origin', 'releve_fabricant').eq('brand_key', 'invicta')
      .order('id', { ascending: true }).limit(PAGE);
    if (apres) q = q.gt('id', apres);
    const { data, error } = await q;
    if (error) { console.error(`Lecture des modèles Invicta impossible : ${error.message}`); process.exit(1); }
    lignes.push(...data);
    console.log(`  … ${lignes.length} modèles lus`);
    if (data.length < PAGE) break;
    apres = data[data.length - 1].id;
  }
  return lignes;
}

const env = MARQUE === 'invicta' || ENVOYER ? lireEnv() : {};
let lot;
let rapport = null;
if (MARQUE === 'invicta') {
  const lignes = await lireInvicta(env);
  lot = construireLotInvicta(lignes);
  rapport = lot._rapport;
} else {
  lot = lotDepuisFichier(JSON.parse(readFileSync(new URL('data/reference-edilkamin.json', ICI), 'utf8')));
}

const erreurs = verifierLot(lot);
if (erreurs.length) {
  console.error(`Lot refusé (${erreurs.length} erreur(s)) :\n${erreurs.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}

const envoi = lotPourEnvoi(lot);
const compte = Object.fromEntries(Object.entries(envoi).map(([k, v]) => [k, v.length]));
console.log(`Lot ${MARQUE} : ${JSON.stringify(compte)}`);
if (rapport) {
  console.log(`Relevé : ${rapport.lignes} lignes, ${rapport.doublons_releve} doublon(s) entre entreprises, ${rapport.ecartees.length} écartée(s), ${rapport.collisions.length} nom(s) ambigu(s) devenus familles`);
  for (const c of rapport.collisions) console.log(`  - ${c.cle} : ${c.variantes.map((v) => `${v.cle} (${v.reference || v.source_id})`).join(', ')}`);
  for (const e of rapport.ecartees) console.log(`  - écartée ${e.source_id} : ${e.raison}`);
}

if (!ENVOYER) {
  const dossier = new URL('out/', ICI);
  mkdirSync(dossier, { recursive: true });
  const jour = new Date().toISOString().slice(0, 10);
  const sortie = new URL(`reference-${MARQUE}-${jour}.json`, dossier);
  writeFileSync(sortie, `${JSON.stringify({ ...envoi, ...(rapport ? { _rapport: rapport } : {}) }, null, 2)}\n`);
  console.log(`Écrit : ${decodeURIComponent(sortie.pathname).replace(/^\/([A-Za-z]:)/, '$1')} (rien n'est envoyé ; --envoyer pour charger, sur le oui d'Eric)`);
  process.exit(0);
}

const CLE = env.MDH_BAIKAL_KEY;
if (!CLE) {
  console.error(`MDH_BAIKAL_KEY absent de ${FICHIER_ENV} : envoi refusé.`);
  process.exit(2);
}
const base = env.MDH_FUNCTIONS_URL || (env.DST_URL ? `${env.DST_URL.replace(/\/+$/, '')}/functions/v1` : '');
if (!base) { console.error(`MDH_FUNCTIONS_URL ou DST_URL requis dans ${FICHIER_ENV} : envoi refusé.`); process.exit(2); }

const parts = tranches(lot, MAX_ELEMENTS);
for (const [i, tr] of parts.entries()) {
  const r = await fetch(`${base}/baikal-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Baikal-Key': CLE },
    body: JSON.stringify({ action: 'reference-charger', lot: tr }),
  });
  const corps = await r.json().catch(() => null);
  if (!r.ok) {
    console.error(`Tranche ${i + 1} / ${parts.length} refusée (HTTP ${r.status}) : ${JSON.stringify(corps)}. Les tranches précédentes sont chargées ; relancer rejoue tout sans doublon.`);
    process.exit(1);
  }
  console.log(`Tranche ${i + 1} / ${parts.length} chargée : ${JSON.stringify(corps)}`);
}
