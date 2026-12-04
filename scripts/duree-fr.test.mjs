import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDuree } from '../src/lib/dureeFr.js';

test('formatDuree : minutes, heures pleines, heures et minutes', () => {
  assert.equal(formatDuree(510), '8 h 30');
  assert.equal(formatDuree(45), '45 min');
  assert.equal(formatDuree(60), '1 h');
  assert.equal(formatDuree(125), '2 h 05');
  assert.equal(formatDuree(-90), '-1 h 30');
  assert.equal(formatDuree(Number.NaN), '—');
});
