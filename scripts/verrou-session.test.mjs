// node --test scripts/verrou-session.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { creerVerrouSession } from '../src/lib/verrouSession.js';

const NOM = 'lock:test-session';

/** Tient le verrou sans jamais le rendre, comme l'onglet bloqué du 2026-12-04. */
function tenirSansRendre(nom) {
  let pris;
  const acquis = new Promise((r) => { pris = r; });
  navigator.locks
    .request(nom, async () => { pris(); await new Promise(() => {}); })
    .catch(() => {}); // rejetée quand le verrou est repris
  return acquis;
}

test('verrou libre : exécute et rend le résultat', async () => {
  const verrou = creerVerrouSession();
  assert.equal(await verrou(`${NOM}-libre`, 1000, async () => 42), 42);
  const etat = await navigator.locks.query();
  assert.equal(etat.held.some((v) => v.name === `${NOM}-libre`), false);
});

test('verrou gardé sans fin par un autre : repris après le délai, au lieu d\'une erreur', async () => {
  const nom = `${NOM}-bloque`;
  await tenirSansRendre(nom);
  const messages = [];
  const verrou = creerVerrouSession({ avertir: (m) => messages.push(m) });
  const debut = Date.now();
  assert.equal(await verrou(nom, 100, async () => 'session'), 'session');
  assert.ok(Date.now() - debut >= 90, 'attend d\'abord le délai');
  assert.equal(messages.length, 1);
  const etat = await navigator.locks.query();
  assert.equal(etat.held.some((v) => v.name === nom), false, 'le verrou repris est rendu');
});

test('délai 0 : verrou occupé = erreur marquée isAcquireTimeout (tâche de rafraîchissement)', async () => {
  const nom = `${NOM}-zero`;
  await tenirSansRendre(nom);
  const verrou = creerVerrouSession();
  await assert.rejects(verrou(nom, 0, async () => 'jamais'), (e) => e.isAcquireTimeout === true);
});

test('une erreur de la fonction remonte telle quelle, sans reprise', async () => {
  const messages = [];
  const verrou = creerVerrouSession({ avertir: (m) => messages.push(m) });
  const interrompue = new DOMException('requête interrompue', 'AbortError');
  await assert.rejects(verrou(`${NOM}-erreur`, 1000, async () => { throw interrompue; }), (e) => e === interrompue);
  assert.equal(messages.length, 0);
});

test('les appels se suivent : jamais deux fonctions en même temps', async () => {
  const verrou = creerVerrouSession();
  let enCours = 0;
  let maximum = 0;
  const tache = () => verrou(`${NOM}-ordre`, 1000, async () => {
    enCours += 1; maximum = Math.max(maximum, enCours);
    await new Promise((r) => setTimeout(r, 10));
    enCours -= 1;
  });
  await Promise.all([tache(), tache(), tache()]);
  assert.equal(maximum, 1);
});

test('délai plafonné : 10 s demandées, reprise au plafond', async () => {
  const nom = `${NOM}-plafond`;
  await tenirSansRendre(nom);
  const verrou = creerVerrouSession({ delaiMaxMs: 80 });
  const debut = Date.now();
  assert.equal(await verrou(nom, 10000, async () => 'ok'), 'ok');
  assert.ok(Date.now() - debut < 1000);
});

test('sans navigator.locks : exécute directement', async () => {
  const verrou = creerVerrouSession({ locks: null });
  assert.equal(await verrou(NOM, 1000, async () => 'ok'), 'ok');
});
