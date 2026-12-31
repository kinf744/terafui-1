import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameSession, isAuthoritativeState } from '../server/gameSession.js';
import { serializeGame } from '../src/ludo/driver.js';

test('onRoll génère un dé entre 1 et 6', async () => {
  const s = new GameSession('CODE', ['red']);
  for (let i = 0; i < 20; i++) {
    const d = await s.onRoll();
    assert.ok(Number.isInteger(d) && d >= 1 && d <= 6, 'dé invalide: ' + d);
  }
});

test('completeChoice refuse un index hors bornes et accepte un index valide', async () => {
  const s = new GameSession('CODE', ['red']);
  const p = s.onChoose('red', [{ id: 0 }, { id: 1 }, { id: 2 }]);
  assert.equal(s.hasPendingChoice('red'), true);
  assert.equal(s.completeChoice('red', 5), false);
  assert.equal(s.completeChoice('red', -1), false);
  assert.equal(s.completeChoice('red', 1), true);
  assert.equal(s.hasPendingChoice('red'), false);
  const move = await p;
  assert.equal(move.id, 1);
});

test('completeChoice sans choix en attente retourne false', () => {
  const s = new GameSession('CODE', ['red']);
  assert.equal(s.completeChoice('red', 0), false);
});

test('isAuthoritativeState accepte l état autoritaire et rejette une altération', () => {
  const s = new GameSession('CODE', ['red']);
  const state = s.getState();
  assert.equal(isAuthoritativeState(s, state), true);
  const falsified = { ...state, v: 999 };
  assert.equal(isAuthoritativeState(s, falsified), false);
});

test('restoreState restaure l’état', () => {
  const s1 = new GameSession('CODE', ['red']);
  s1.restoreState(s1.getState());
  const s2 = new GameSession('CODE', ['red']);
  s2.restoreState(s1.getState());
  assert.equal(JSON.stringify(s2.getState()), JSON.stringify(s1.getState()));
});
