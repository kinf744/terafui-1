import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, BASE } from '../src/engine/game.js';
import { PLAYERS } from '../src/engine/constants.js';
import { resolveTurn, serializeGame, restoreGame, rollDie } from '../src/ludo/driver.js';

test('Game initial: tous les tokens en base', () => {
  const g = new Game(PLAYERS.slice());
  for (const c of PLAYERS) {
    for (let t = 0; t < 4; t++) assert.equal(g.tokens[c][t], BASE);
  }
});

test('Aucun coup légal sans dé de 6', () => {
  const g = new Game(PLAYERS.slice());
  assert.equal(g.legalMoves(g.current, 3).length, 0);
});

test('Avec un 6, chaque token en base peut sortir', () => {
  const g = new Game(PLAYERS.slice());
  const moves = g.legalMoves(g.current, 6);
  assert.equal(moves.length, 4);
  assert.equal(moves[0].to, 0);
});

test('serialize / restoreGame préserve la partie', () => {
  const g = new Game(PLAYERS.slice());
  g.lastDice = 6;
  g.tokens['red'][0] = 0;
  const state = serializeGame(g);
  const g2 = restoreGame(state);
  assert.equal(g2.current, g.current);
  assert.equal(g2.tokens['red'][0], 0);
  assert.equal(g2.lastDice, 6);
});

test('rollDie renvoie entre 1 et 6', () => {
  for (let i = 0; i < 100; i++) {
    const d = rollDie();
    assert.ok(d >= 1 && d <= 6);
  }
});

test('resolveTurn: trois 6 consécutifs met fin au tour', async () => {
  const g = new Game(['red', 'green']);
  g.sixStreak = 2;
  let count = 0;
  const hooks = {
    onRoll: async () => { count++; return 6; },
    onChoose: async () => { throw new Error('should not choose'); },
  };
  await resolveTurn(g, hooks);
  assert.equal(count, 1);
  assert.equal(g.sixStreak, 0);
});
