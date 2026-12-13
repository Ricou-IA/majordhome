// Une entreprise créée par la page « Créer mon compte » naît avec les seuls marqueurs d'essai dans ses
// réglages : pas de clé `modules`, pas d'identité, pas de siège. Ce test fige ce que les modules purs
// en font : les défauts du catalogue, du neutre, et aucune exception.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATALOGUE, moduleActif, modulesEffectifs, modulesVisibles, tuilesParametrage, accueilSansCrm, crmActif, peutOuvrirParametres,
} from '../src/lib/modules.js';
import { etapesDeDemarrage, demarrageTermine } from '../src/lib/organisation/demarrage.js';
import { buildCompanyInfo } from '../src/lib/orgBranding.js';
import { buildDevisConfig } from '../src/lib/devisConfig.js';
import { getOrgHeadquarters } from '../src/lib/territoire-config.js';

// Depuis la migration 20261222_1 (Eric 2026-12-13 : « CRM pour commencer »), la création pose aussi le nom
// commercial et ferme les modules ouverts par défaut au catalogue : une entreprise neuve n'a que le CRM.
const NEUVE = {
  statut_commercial: 'essai', essai_depuis: '2026-12-13', brand_name: 'Atelier Martin',
  modules: { entretiens: false, solaire: false, thermique: false },
};
const MIGRATION = readFileSync(
  fileURLToPath(new URL('../supabase/migrations/20261222_1_inscription_crm_seul_nom_commercial.sql', import.meta.url)),
  'utf8',
);
const ADMIN = { isOrgAdmin: true, can: () => true };

test('une entreprise neuve n’a que le CRM', () => {
  for (const entree of CATALOGUE) assert.equal(moduleActif(NEUVE, entree.key), entree.key === 'crm', entree.key);
  assert.equal(crmActif(NEUVE), true);
  assert.doesNotThrow(() => modulesEffectifs(NEUVE));
});

test('la création ferme tout module ouvert par défaut au catalogue, sauf le CRM', () => {
  // Un module ajouté au catalogue avec `parDefaut: true` doit être fermé dans la migration de création.
  const aFermer = CATALOGUE.filter((m) => m.parDefaut && m.key !== 'crm').map((m) => m.key).sort();
  assert.deepEqual(aFermer, Object.keys(NEUVE.modules).sort());
  for (const cle of aFermer) assert.ok(MIGRATION.includes(`'${cle}', false`), cle);
  assert.ok(!MIGRATION.includes("'crm', false"));
  assert.ok(MIGRATION.includes("'brand_name', v_nom"));
});

test('menu et Paramètres se construisent, l’accueil reste l’accueil', () => {
  const groupes = modulesVisibles(NEUVE, ADMIN);
  assert.ok(Array.isArray(groupes) && groupes.length > 0);
  const cles = groupes.map((g) => g.key);
  assert.ok(cles.includes('socle'));
  for (const ferme of ['entretiens', 'solaire', 'thermique', 'communication', 'telephonie', 'ia_service', 'webshop']) assert.ok(!cles.includes(ferme), ferme);
  assert.ok(tuilesParametrage().length > 0);
  assert.equal(peutOuvrirParametres(NEUVE, ADMIN), true);
  // accueilSansCrm ne sert que sans CRM : avec le CRM ouvert, l'index reste la page d'accueil.
  assert.doesNotThrow(() => accueilSansCrm(NEUVE));
});

test('identité, devis et carte rendent du neutre, sans exception', () => {
  const societe = buildCompanyInfo(NEUVE);
  assert.equal(typeof societe, 'object');
  assert.doesNotMatch(JSON.stringify(societe), /mayer|gaillac/i);
  const devis = buildDevisConfig(NEUVE);
  assert.deepEqual(devis.familles.filter((f) => f.actif).map((f) => f.key), ['autre']);
  assert.equal(getOrgHeadquarters(NEUVE), null);
});

test('tout reste à faire, et l’adresse d’envoi n’est pas proposée (Communication fermé)', () => {
  const etapes = etapesDeDemarrage(NEUVE, { types_equipement: false, tarifs: false, equipe: false, clients: false });
  assert.ok(etapes.every((e) => e.fait === false));
  assert.ok(!etapes.some((e) => e.cle === 'expediteur'));
  assert.equal(demarrageTermine(etapes), false);
});

test('aucun écran ne lit settings.modules sans passer par modules.js', () => {
  const racine = fileURLToPath(new URL('../src', import.meta.url));
  const fautifs = [];
  const parcourir = (dossier) => {
    for (const entree of readdirSync(dossier, { withFileTypes: true })) {
      const chemin = join(dossier, entree.name);
      if (entree.isDirectory()) parcourir(chemin);
      else if (/\.(js|jsx)$/.test(entree.name) && !chemin.replace(/\\/g, '/').endsWith('src/lib/modules.js')) {
        if (/settings\??\.modules\b/.test(readFileSync(chemin, 'utf8'))) fautifs.push(chemin);
      }
    }
  };
  parcourir(racine);
  assert.deepEqual(fautifs, []);
});
