// Driver de jeu : gère les tours (lancer le dé, choix de coup, tours
// supplémentaires, trois 6 consécutifs) sur top du moteur Ludo.
// `onStep` (optionnel) est appelé après chaque évolution de la partie
// (après chaque lancer, après chaque coup appliqué) — utilisé pour la
// synchronisation d'état en mode multi.

import { chooseMove } from '../engine/ai.js';
import { Game } from '../engine/game.js';

export function rollDie() {
  return 1 + Math.floor(Math.random() * 6);
}

// hooks.onRoll(color) -> Promise<number>
// hooks.onChoose(color, moves) -> Promise<{token, from, to}>
export async function resolveTurn(game, hooks, onStep) {
  const color = game.current;
  for (;;) {
    const dice = await hooks.onRoll(color);
    game.lastDice = dice;
    game.sixStreak = dice === 6 ? game.sixStreak + 1 : 0;
    if (onStep) onStep();
    if (game.sixStreak >= 3) {
      game.nextTurn();
      return;
    }
    const moves = game.legalMoves(color, dice);
    if (moves.length === 0) {
      if (dice !== 6) game.nextTurn();
      return;
    }
    let move;
    if (moves.length === 1) {
      move = moves[0];
    } else {
      move = await hooks.onChoose(color, moves);
    }
    const result = game.applyMove(color, move);
    if (onStep) onStep();
    if (result.extraTurn && !game.hasFinished(color)) {
      return; // même joueur, nouveau tour
    }
    game.nextTurn();
    return;
  }
}

// Joue une partie complète en mode solo (un humain + bots IA).
export async function playSolo(game, hooks) {
  while (!game.gameOver) {
    await resolveTurn(game, hooks);
  }
}

// Description courte d'un coup, pour l'UI.
export function describeMove(game, color, move) {
  let where;
  if (move.from < 0) where = 'quitter la base → case de départ';
  else if (move.to === 56) where = 'token ' + (move.token + 1) + ' → maison';
  else if (move.to >= 51) where = 'token ' + (move.token + 1) + ' → couloir';
  else where = 'token ' + (move.token + 1) + ': offset ' + move.from + ' → ' + move.to;
  const caps = game.capturesFor(color, move.to);
  if (caps.length) where += ' (capture ' + caps.map((c) => c.color).join(',') + ')';
  return where;
}

// Sérialisation / restauration du jeu (utilisé pour la synchro multi).
export function serializeGame(game) {
  return game.serialize();
}

export function restoreGame(state) {
  return Game.deserialize(state);
}

export { chooseMove };
