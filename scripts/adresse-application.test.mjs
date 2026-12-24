// Adresse de l'application (lien du portail client) : réglable par VITE_APP_URL,
// adresse de production sans variable. Aucun identifiant interne n'en dépend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAR_DEFAUT = 'https://app.arpet.ai';

// Le module lit la variable à son chargement : un suffixe d'adresse force un nouveau chargement.
async function charger(valeur, suffixe) {
  const avant = process.env.VITE_APP_URL;
  if (valeur === undefined) delete process.env.VITE_APP_URL;
  else process.env.VITE_APP_URL = valeur;
  try {
    return await import(`../src/lib/orgBranding.js?cas=${suffixe}`);
  } finally {
    if (avant === undefined) delete process.env.VITE_APP_URL;
    else process.env.VITE_APP_URL = avant;
  }
}

test('sans variable : adresse de production', async () => {
  const { buildCompanyInfo } = await charger(undefined, 'defaut');
  assert.equal(buildCompanyInfo(null).portalUrl, PAR_DEFAUT);
  assert.equal(buildCompanyInfo({ brand_name: 'X' }).portalUrl, PAR_DEFAUT);
});

test('VITE_APP_URL définie : le portail suit, sans barre finale', async () => {
  const { buildCompanyInfo } = await charger('https://essai.arpet.ai/', 'essai');
  assert.equal(buildCompanyInfo({}).portalUrl, 'https://essai.arpet.ai');
});

test("l'adresse ne se lit jamais dans les réglages de l'organisation", async () => {
  const { buildCompanyInfo } = await charger(undefined, 'reglages');
  assert.equal(buildCompanyInfo({ portal_url: 'https://ailleurs.example' }).portalUrl, PAR_DEFAUT);
});

test('adresseApplication : vide, espaces ou absente ⇒ adresse par défaut', async () => {
  const { adresseApplication } = await charger(undefined, 'pure');
  for (const v of [undefined, null, '', '   ', '///']) assert.equal(adresseApplication(v), PAR_DEFAUT);
  assert.equal(adresseApplication(' https://essai.arpet.ai// '), 'https://essai.arpet.ai');
});

test("invite-client lit MDH_APP_URL avant l'adresse par défaut", () => {
  const source = readFileSync(new URL('../supabase/functions/invite-client/index.ts', import.meta.url), 'utf8');
  assert.match(source, /Deno\.env\.get\("MDH_APP_URL"\)\s*\|\|\s*"https:\/\/app\.arpet\.ai"/);
});

test('vercel.json : noindex réservé à app.arpet.ai, en-têtes de sécurité intacts', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const robots = config.headers.filter((h) => h.headers.some((x) => x.key === 'X-Robots-Tag' && /nofollow/.test(x.value)));
  assert.equal(robots.length, 1);
  assert.deepEqual(robots[0].has, [{ type: 'host', value: 'app.arpet.ai' }]);
  const communs = config.headers.find((h) => h.source === '/(.*)' && !h.has);
  for (const cle of ['X-Frame-Options', 'X-Content-Type-Options', 'Strict-Transport-Security']) {
    assert.ok(communs.headers.some((x) => x.key === cle), cle);
  }
  assert.deepEqual(config.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);
  // Étape 5 : l'ancienne adresse renvoie vers la nouvelle, chemin et paramètres gardés ; temporaire tant qu'Eric n'a pas dit le contraire.
  // Les fichiers de l'application, eux, restent servis (« missing » : cf. ancienne-adresse.test.mjs).
  assert.deepEqual(config.redirects.map(({ missing: _missing, ...r }) => r), [{
    source: '/:path*',
    has: [{ type: 'host', value: 'majordhome.vercel.app' }],
    destination: 'https://app.arpet.ai/:path*',
    permanent: false,
  }, {
    // La racine seule : « /:path* » ne la prend pas (constaté en ligne le 2026-12-13).
    source: '/',
    has: [{ type: 'host', value: 'majordhome.vercel.app' }],
    destination: 'https://app.arpet.ai/',
    permanent: false,
  }]);
});
