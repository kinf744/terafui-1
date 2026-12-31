import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, BASE } from '../src/engine/game.js';
import { GOAL_OFFSET } from '../src/engine/constants.js';

test('capture: atterrit sur une case occupée par un adversaire', () => {
  const g = new Game(['red', 'green']);
  g.tokens['red'][0] = 0;
  g.tokens['green'][0] = 1; // case abs = 14, non protégée
  const res = g.applyMove('red', { token: 0, from: 0, to: 14 });
  assert.equal(res.captured.length, 1);
  assert.equal(g.tokens['green'][0], BASE);
});

test('aucune capture sur une case protégée', () => {
  const g = new Game(['red', 'green']);
  g.tokens['red'][0] = 0;
  g.tokens['green'][0] = 8; // case abs = 21, protégée
  const res = g.applyMove('red', { token: 0, from: 0, to: 21 });
  assert.equal(res.captured.length, 0);
});

test('token arrivé à la case d\'arrivée est "home"', () => {
  const g = new Game(['red']);
  for (let t = 0; t < 4; t++) g.tokens['red'][t] = GOAL_OFFSET;
  assert.equal(g.hasFinished('red'), true);
  assert.equal(g.homeCount('red'), 4);
});

test('gameOver dès qu\'il reste un seul joueur non terminé', () => {
  const g = new Game(['red', 'green']);
  assert.equal(g.gameOver, false);
  for (let t = 0; t < 4; t++) g.tokens['green'][t] = GOAL_OFFSET;
  assert.equal(g.hasFinished('green'), true);
  assert.equal(g.gameOver, true);
});
