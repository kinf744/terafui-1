// GameSession : moteur de jeu autoritaire pour les parties multijoueurs en ligne.
// - Le serveur génère les dés (rollDie) : les clients ne peuvent pas imposer un état.
// - Les choix encombrants (plusieurs coups légaux) sont résolus via des intents
//   « choose » ; seuls les indices légaux sont acceptés.
// - Le state diffusé (serializeGame) est la seule source de vérité.

import { Game } from '../src/engine/game.js';
import { resolveTurn, serializeGame, restoreGame, rollDie } from '../src/ludo/driver.js';

// Vérifie qu'un état envoyé par un client correspond à l'état autoritaire.
export function isAuthoritativeState(session, state) {
  return JSON.stringify(session.getState()) === JSON.stringify(state);
}

export class GameSession {
  constructor(roomCode, colors, onStep) {
    this.roomCode = roomCode;
    this.game = new Game(colors);
    this.choices = new Map(); // color -> { resolve, moves }
    this.onStep = onStep || (() => {});
  }

  // Hook onRoll : le serveur tire le dé (autorité sur les dés).
  async onRoll() {
    return rollDie();
  }

  // Hook onChoose : attend un choix résolu par le serveur.
  async onChoose(color, moves) {
    return await new Promise((resolve) => {
      this.choices.set(color, { resolve, moves });
    });
  }

  // Résout un choix (index dans moves) pour le tour en cours.
  completeChoice(color, index) {
    const c = this.choices.get(color);
    if (!c || !Number.isInteger(index) || index < 0 || index >= c.moves.length) return false;
    c.resolve(c.moves[index]);
    this.choices.delete(color);
    return true;
  }

  hasPendingChoice(color) {
    return this.choices.has(color);
  }

  getState() {
    return serializeGame(this.game);
  }

  restoreState(state) {
    this.game = restoreGame(state);
  }

  // Démarre la boucle de jeu (comme startSolo du client).
  async start() {
    const hooks = {
      onRoll: () => this.onRoll(),
      onChoose: (color, moves) => this.onChoose(color, moves),
    };
    try {
      while (!this.game.gameOver) {
        await resolveTurn(this.game, hooks, () => this.onStep());
      }
    } catch (e) {
      console.error('GameSession drive error', e);
    }
  }
}
