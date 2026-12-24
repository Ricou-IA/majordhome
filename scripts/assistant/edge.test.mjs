// scripts/assistant/edge.test.mjs — contrôles statiques de l'edge `assistant-base` (lecture du source, pas d'exécution).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CODES_ASSISTANT } from '../../src/lib/assistant/codes.js';

const src = readFileSync(new URL('../../supabase/functions/assistant-base/index.ts', import.meta.url), 'utf8');
const toml = readFileSync(new URL('../../supabase/config.toml', import.meta.url), 'utf8');
/** Corps de la fonction d'une action (`async function <nom>(`) jusqu'à la suivante. */
const corps = (nom) => {
  const debut = src.indexOf(`async function ${nom}(`);
  assert.ok(debut !== -1, `fonction ${nom} absente`);
  const suite = src.indexOf('\nasync function ', debut + 10);
  const fin = suite === -1 ? src.indexOf('\nDeno.serve(', debut) : suite;
  return src.slice(debut, fin === -1 ? undefined : fin);
};
const pos = (texte, motif) => { const i = texte.indexOf(motif); assert.ok(i !== -1, `« ${motif} » absent`); return i; };

test('config : verify_jwt = true', () => {
  assert.match(toml, /\[functions\.assistant-base\]\s*\nverify_jwt = true/);
});

test('cinq actions, pas une de plus', () => {
  const actions = [...src.matchAll(/case\s+"([a-z_]+)"\s*:/g)].map((m) => m[1]).sort();
  assert.deepEqual(actions, ['demander', 'historique', 'rejouer', 'signalements', 'signaler']);
});

test('gardes communes : administrateur, adhésion active relue, modules relus, avant toute action', () => {
  assert.match(src, /requiredRole:\s*"org_admin"/);
  const service = src.slice(pos(src, 'Deno.serve('));
  const iMembre = pos(service, 'requireOrgMembership(');
  const iActive = pos(service, '"active"');
  const iModules = pos(service, 'iaOuverte(');
  const iAction = pos(service, 'switch (action)');
  assert.ok(iMembre < iActive && iActive < iModules && iModules < iAction, 'ordre : rôle → adhésion active → modules → action');
  assert.match(service, /iaOuverte\(settings, "assistant"\)/);
  assert.doesNotMatch(service, /"exploration_base"/);
});

test('demander : question validée, clé présente, crédits réservés AVANT l’appel au modèle', () => {
  const d = corps('demander');
  // `executer` = la lecture au jeton de l'utilisateur ; `rangerQuestion` = l'écriture de la question gardée
  const ordre = ['validerQuestion(', 'iaConfiguree()', 'reserverCredits(', 'appelerClaude(', 'lireReponseModele(', 'executer(', 'rangerQuestion('];
  const positions = ordre.map((m) => pos(d, m));
  for (let i = 1; i < positions.length; i += 1) assert.ok(positions[i - 1] < positions[i], `${ordre[i - 1]} doit précéder ${ordre[i]}`);
  assert.match(d, /RESERVE_CREDITS/);
  assert.match(d, /reglerCredits\(|annulerCredits\(/);
});

test('la requête est exécutée par le client au jeton de l’utilisateur, jamais par le client de service', () => {
  assert.match(corps('executer'), /assistant_base_lire/);
  assert.match(corps('rangerQuestion'), /assistant_question_ranger/);
  const appels = src.split('\n').filter((l) => l.includes('assistant_base_lire') && l.includes('.rpc('));
  assert.ok(appels.length >= 1, 'aucun appel à assistant_base_lire');
  for (const l of appels) {
    assert.match(l, /\buser\.rpc\(/, l.trim());
    assert.doesNotMatch(l, /\badmin\b/, l.trim());
  }
  assert.match(src, /Authorization: req\.headers\.get\("Authorization"\)/);
});

test('le modèle ne reçoit ni ligne de résultat ni message brut de la base', () => {
  const d = corps('demander');
  assert.match(d, /erreurPourCorrection\(/);
  // tout ce qui part au modèle passe par construireDemande, dont les échanges ne portent que des champs relus en base
  assert.match(src, /construireDemande\(/);
  const appelsModele = [...src.matchAll(/appelerClaude\(\{[^}]*\}/gs)].map((m) => m[0]);
  for (const a of appelsModele) assert.doesNotMatch(a, /lignes/, 'un appel au modèle cite des lignes');
});

test('les échanges précédents sont relus en base (id, organisation, auteur), jamais pris de l’écran', () => {
  const d = corps('demander');
  const i = pos(d, 'precedents');
  const bloc = d.slice(i, i + 900);
  assert.match(bloc, /precedentsRetenus/);
  assert.match(d, /\.eq\("org_id", orgId\)/);
  assert.match(d, /\.eq\("created_by", /);
});

test('rejouer : requête relue en base, ni modèle ni crédit', () => {
  const r = corps('rejouer');
  assert.doesNotMatch(r, /appelerClaude|reserverCredits/);
  assert.ok(r.includes('executer('), 'rejouer doit exécuter la requête gardée');
  assert.match(r, /\.eq\("org_id", orgId\)/);
});

test('journal : aucun console.log, aucune question, requête ni message de la base dans les erreurs', () => {
  assert.doesNotMatch(src, /console\.(log|info|debug)\(/);
  for (const m of src.matchAll(/console\.(error|warn)\(([^;]*)\);/gs)) {
    assert.doesNotMatch(m[2], /question|requete|\bsql\b|\.message|comprehension|commentaire/, `journal bavard : ${m[0].slice(0, 120)}`);
  }
});

test('tout code rendu est connu de l’écran', () => {
  const codes = [...src.matchAll(/refus\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(codes.length >= 8, 'trop peu de refus trouvés');
  for (const c of codes) assert.ok(Object.hasOwn(CODES_ASSISTANT, c), `code inconnu de codes.js : ${c}`);
  for (const c of ['question_inconnue', 'ia_indisponible', 'reponse_illisible', 'requete_en_erreur', 'module_ferme', 'non_autorise', 'credits_epuises']) {
    assert.ok(codes.includes(c) || src.includes(`"${c}"`), `code jamais rendu : ${c}`);
  }
});

test('chaque écriture lit son erreur', () => {
  for (const rpc of ['assistant_question_ranger', 'assistant_signalement_creer']) {
    const i = pos(src, `"${rpc}"`);
    assert.match(src.slice(i - 120, i + 400), /error/, `${rpc} : erreur non lue`);
  }
});

// ── Relecture indépendante de l'edge (2026-12-04) ──────────────────────────────────────────────────────────────────

test('tout appel à executer passe le client de l’utilisateur ; rejouer exécute la requête GARDÉE', () => {
  const appels = [...src.matchAll(/(?<!function )\bexecuter\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(appels.length >= 3, 'appels à executer introuvables');
  for (const a of appels) assert.match(a, /^user, orgId, /, `executer(${a})`);
  assert.match(corps('rejouer'), /executer\(user, orgId, garde\.requete\)/);
});

test('le compte est sondé AVANT toute réservation : un compte non admis ne paie rien', () => {
  const d = corps('demander');
  assert.ok(pos(d, 'sonder(') < pos(d, 'reserverCredits('), 'la sonde doit précéder la réservation');
  assert.match(corps('sonder'), /executer\(user, orgId, "select 1"\)/);
});

test('deux appels au modèle au plus ; la correction ne part que pour une erreur de la requête, et à temps', () => {
  const d = corps('demander');
  const appels = [...d.matchAll(/await interroger\(/g)];
  assert.equal(appels.length, 2, 'la question, puis une seule correction');
  const i = pos(d, 'CORRECTION_AVANT_MS');
  const condition = d.slice(d.lastIndexOf('if (', i), d.indexOf('{', i));
  assert.match(condition, /corrigeable\(lecture\.error\)/);
  // ce qui part au modèle après un refus : le message nettoyé, jamais le message rendu à l'administrateur
  const iCorrection = pos(d, 'await interroger({');
  const correction = d.slice(iCorrection, d.indexOf(');', iCorrection));
  assert.match(correction, /erreurPourCorrection\(/);
  assert.doesNotMatch(correction, /messageErreurBase/);
});

test('une panne de la lecture n’est ni corrigée, ni gardée, ni présentée comme une requête fausse', () => {
  for (const nom of ['demander', 'rejouer']) {
    const c = corps(nom);
    assert.match(c, /natureErreurLecture\(/, nom);
    assert.match(c, /"service_injoignable"/, nom);
  }
  assert.match(corps('demander'), /formeAttendue\(/);
  assert.match(corps('rejouer'), /formeAttendue\(/);
});

test('les échanges relus pour le modèle : colonnes figées, jamais le message d’une erreur, jamais un échange en échec', () => {
  const d = corps('demander');
  assert.match(d, /\.select\("id, question, comprehension, requete, nb_lignes"\)/);
  assert.match(d, /\.is\("erreur", null\)/);
});

test('rangement raté après règlement : la réponse est rendue quand même, et le journal dit que c’est réglé', () => {
  const d = corps('demander');
  assert.match(d, /non_gardee/);
  assert.match(d, /crédits réglés/);
});

test('refus du modèle : son code à lui, pas « réessayez »', () => {
  assert.match(corps('demander'), /"refus_modele"/);
});

test('journal : jamais l’erreur elle-même', () => {
  assert.doesNotMatch(src, /console\.(error|warn)\(\s*e\s*[,)]/);
  assert.doesNotMatch(src, /String\(e\)|sanitizeError|e\.message|\.stack/);
});

test('corps de requête : un JSON qui n’est pas un objet ne fait pas tomber l’edge', () => {
  assert.match(src, /lireCorps\(/);
  assert.match(corps('lireCorps'), /typeof [a-z]+ === "object"/);
});

test('précédents : dédoublonnés par la règle pure (la dernière occurrence fait foi)', () => {
  assert.match(corps('demander'), /precedentsRetenus\(body\.precedents\)/);
});
