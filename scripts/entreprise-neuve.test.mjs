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

const NEUVE = { statut_commercial: 'essai', essai_depuis: '2026-12-13' };
const ADMIN = { isOrgAdmin: true, can: () => true };

test('sans clé modules, chaque module suit le défaut du catalogue', () => {
  for (const entree of CATALOGUE) assert.equal(moduleActif(NEUVE, entree.key), entree.parDefaut, entree.key);
  for (const ouvert of ['crm', 'entretiens', 'solaire', 'thermique']) assert.equal(moduleActif(NEUVE, ouvert), true, ouvert);
  // Ce qui coûte reste fermé pendant l'essai : rien ne s'ouvre à tort.
  for (const ferme of ['communication', 'telephonie', 'ia', 'ia_service', 'webshop', 'maintenance', 'dpe']) {
    assert.equal(moduleActif(NEUVE, ferme), false, ferme);
  }
  assert.deepEqual(modulesEffectifs(NEUVE), modulesEffectifs({}));
  assert.equal(crmActif(NEUVE), true);
});

test('menu et Paramètres se construisent, l’accueil reste l’accueil', () => {
  const groupes = modulesVisibles(NEUVE, ADMIN);
  assert.ok(Array.isArray(groupes) && groupes.length > 0);
  const cles = groupes.map((g) => g.key);
  assert.ok(cles.includes('socle') && cles.includes('entretiens'));
  for (const ferme of ['communication', 'telephonie', 'ia_service', 'webshop']) assert.ok(!cles.includes(ferme), ferme);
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
