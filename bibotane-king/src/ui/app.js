// Interface BIBOTANE KING : menu, salon (créer/rejoindre), rendu du plateau,
// contrôles de tour (dé, choix de coup) et micro.

import { SignalingClient } from '../net/client.js';
import { Game, BASE } from '../engine/game.js';
import { PLAYERS, TRACK, TRACK_LEN, SAFE_INDICES, YARDS, HOME_COLUMNS, CENTER, GOAL_OFFSET, START_INDEX } from '../engine/constants.js';
import { resolveTurn, describeMove, serializeGame, restoreGame, rollDie } from '../ludo/driver.js';
import { chooseMove } from '../engine/ai.js';
import { VoiceManager } from '../voice/voiceManager.js';

const $ = (id) => document.getElementById(id);

// ── État global ───────────────────────────────────────────────────
let sigClient = null;
let room = null;
let myId = null;
let game = null;
let currentDice = null;
let voiceManager = null;
let voiceStates = {};
let rollWaiter = null;
let choiceWaiter = null;
let multiGameStarted = false;

// ── Vues ──────────────────────────────────────────────────────────
function showView(name) {
  for (const v of ['menu', 'lobby', 'game', 'social']) {
    const el = $(`#view-${v}`);
    if (el) el.hidden = v !== name;
  }
}

// ── Promesses contrôlées par l'UI ─────────────────────────────────
function waitRoll() {
  return new Promise((resolve) => {
    rollWaiter = resolve;
    refresh();
  });
}
function waitChoice(moves) {
  return new Promise((resolve) => {
    choiceWaiter = resolve;
    refresh();
  });
}
function settleRoll(value) {
  if (rollWaiter) { const r = rollWaiter; rollWaiter = null; r(value); }
}
function settleChoice(move) {
  if (choiceWaiter) { const r = choiceWaiter; choiceWaiter = null; r(move); }
}

// ── Initialisation ───────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  $('btn-solo').addEventListener('click', startSolo);
  $('btn-multi').addEventListener('click', startMultiCreate);
  for (const n of [2, 3, 4]) {
    const btn = $(`#btn-local-${n}`);
    if (btn) btn.addEventListener('click', () => startLocal(n));
  }
  const joinBtn = $('btn-join');
  if (joinBtn) joinBtn.addEventListener('click', joinWithCode);
  const voiceBtn = $('btn-voice');
  if (voiceBtn) voiceBtn.addEventListener('click', toggleVoice);
  const voiceGameBtn = $('#btn-voice-game');
  if (voiceGameBtn) voiceGameBtn.addEventListener('click', toggleVoice);
  const leaveLobby = $('btn-leave');
  if (leaveLobby) leaveLobby.addEventListener('click', leaveLobbyFlow);
  const leaveGame = $('#btn-leave-game');
  if (leaveGame) leaveGame.addEventListener('click', leaveGameFlow);
  const btnSocial = $('btn-social');
  if (btnSocial) btnSocial.addEventListener('click', () => showView('social'));
});

// Hooks partagés : pour un tour humain, on attend la saisie via l'UI
// (bouton « Relancer le dé » ou choix de coup) ; pour un tour d'IA,
// on utilise le moteur IA.
function makeHumanGameHooks() {
  return {
    onRoll: async (color) => {
      if (game && game.isHuman(color)) {
        const d = await waitRoll();
        currentDice = d;
        return d;
      }
      currentDice = rollDie();
      return currentDice;
    },
    onChoose: async (color, moves) => {
      if (game && game.isHuman(color)) {
        return await waitChoice(moves);
      }
      return chooseMove(game, color, currentDice, moves, 'normal');
    },
  };
}

// ── Solo ──────────────────────────────────────────────────────────
async function startSolo() {
  const g = new Game(PLAYERS.slice());
  g.humans = new Set(['red']);
  g.difficulty = 'normal';
  game = g;
  setGameTitle('Partie solo');
  showView('game');
  refresh();
  const hooks = makeHumanGameHooks();
  const onStep = () => refresh();
  const drive = async () => {
    while (!game.gameOver) {
      await resolveTurn(game, hooks, onStep);
    }
  };
  drive();
}

// Mode local : plusieurs humains sur le même appareil (2, 3 ou 4 joueurs).
// Chaque joueur contrôle la couleur de son index ; le dé et les choix de
// coups sont fournis par les boutons de l'interface.
async function startLocal(n) {
  const colors = PLAYERS.slice(0, n);
  const g = new Game(colors);
  g.humans = new Set(colors);
  g.difficulty = 'normal';
  game = g;
  setGameTitle('Partie locale (' + n + ' joueurs)');
  showView('game');
  refresh();
  const hooks = makeHumanGameHooks();
  const onStep = () => refresh();
  const drive = async () => {
    while (!game.gameOver) {
      await resolveTurn(game, hooks, onStep);
    }
  };
  drive();
}

// ── Multi (salon) ────────────────────────────────────────────────
async function startMultiCreate() {
  try {
    await connectSignaling();
    const res = await createRoomWith(sigClient);
    room = res.room;
    myId = res.id;
    watchRoomTransition(res.room);
    watchVoiceStates(res.room);
    if (room.players.length >= 2) {
      startMultiGame(room, myId);
      return;
    }
    renderLobby(room);
    showView('lobby');
  } catch (e) { console.error(e); }
}

async function joinWithCode() {
  const code = $('join-code').value.trim().toUpperCase();
  try {
    await connectSignaling();
    const res = await joinRoomWith(sigClient, code);
    room = res.room;
    myId = res.id;
    watchRoomTransition(res.room);
    watchVoiceStates(res.room);
    if (room.players.length >= 2) {
      startMultiGame(room, myId);
      return;
    }
    renderLobby(room);
    showView('lobby');
  } catch (e) { console.error(e); }
}

function connectSignaling() {
  if (sigClient) return Promise.resolve(sigClient);
  sigClient = new SignalingClient();
  return sigClient.connect();
}
function createRoomWith(client) {
  const id = 'u-' + Math.random().toString(36).slice(2, 10);
  return new Promise((resolve, reject) => {
    const h = (msg) => {
      client.off(h);
      if (msg.t === 'room') resolve({ room: msg.room, id });
      else reject(new Error(msg.msg || 'create failed'));
    };
    client.on(h, 'room');
    client.send({ t: 'create', id });
  });
}
function joinRoomWith(client, code) {
  const id = 'u-' + Math.random().toString(36).slice(2, 10);
  return new Promise((resolve, reject) => {
    const h = (msg) => {
      client.off(h);
      if (msg.t === 'joined') resolve({ room: msg.room, id });
      else reject(new Error(msg.msg || 'join failed'));
    };
    client.on(h, 'joined');
    client.send({ t: 'join', code, id });
  });
}

// Démarre la partie multi dès que le salon contient 2 joueurs
// (le créateur rejoint le salon via un « room » broadcast).
function watchRoomTransition(roomObj) {
  if (!sigClient) return;
  const h = (msg) => {
    if (msg.t !== 'room' || !msg.room || msg.room.code !== roomObj.code) return;
    if (msg.room.players.length >= 2) startMultiGame(msg.room, myId);
  };
  sigClient.on(h, 'room');
}

// Suit l'état du micro de chaque joueur (même dans le salon).
function watchVoiceStates(roomObj) {
  if (!sigClient) return;
  const h = (msg) => {
    if (msg.t !== 'voice' || msg.room !== roomObj.code) return;
    voiceStates[msg.from] = msg.enabled;
    maybeInitiateVoice();
    updateVoiceButton();
  };
  sigClient.on(h, 'voice');
}

function updateVoiceButton() {
  for (const sel of ['#btn-voice', '#btn-voice-game']) {
    const el = $(sel);
    if (!el) continue;
    el.textContent = voiceStates[myId] === true ? 'Micro : on' : 'Micro : off';
  }
}


// Démarre la partie multi quand le salon contient 2 joueurs.
// Chaque pas de la partie est diffusé à bord via le message "state".
function startMultiGame(roomObj, id) {
  if (multiGameStarted) return;
  multiGameStarted = true;
  // Le moteur Ludo supporte jusqu'à 4 couleurs ; chaque joueur du salon
  // contrôle la couleur de son index (rouge, vert, jaune, bleu).
  const n = Math.min(roomObj.players.length, PLAYERS.length);
  const colors = PLAYERS.slice(0, n);
  const g = new Game(colors);
  g.humans = new Set(colors);
  g.difficulty = 'normal';
  game = g;
  setGameTitle('Partie multi');
  showView('game');
  renderBoard(g);
  refreshStatus(g);
  refresh();
  setupVoiceForRoom(roomObj, id);
  // Adopter les états reçus du salon
  sigClient.on((msg) => {
    if (msg.t === 'state' && msg.room === roomObj.code) {
      game = restoreGame(msg.state);
      renderBoard(game);
      refreshStatus(game);
      refresh();
    }
  }, 'state');
  const hooks = makeHumanGameHooks();
  const onStep = () => {
    if (sigClient && room) {
      sigClient.send({ t: 'state', room: room.code, state: serializeGame(game) });
    }
    refresh();
  };
  const drive = async () => {
    while (!game.gameOver) {
      await resolveTurn(game, hooks, onStep);
    }
  };
  drive();
}

// ── Rendu du plateau ─────────────────────────────────────────────
function renderBoard(g) {
  const grid = Array.from({ length: 15 }, () => Array(15).fill(null));
  for (const abs of SAFE_INDICES) {
    const [r, c] = TRACK[abs];
    grid[r][c] = 'safe';
  }
  for (const color of g.colors) {
    const offs = g.tokens[color];
    for (let t = 0; t < offs.length; t++) {
      const off = offs[t];
      if (off === BASE) {
        const [r, c] = YARDS[color].slots[t];
        grid[r][c] = color;
      } else if (off >= 0 && off <= 50) {
        const abs = (START_INDEX[color] + off) % TRACK_LEN;
        const [r, c] = TRACK[abs];
        grid[r][c] = color;
      } else if (off >= 51 && off <= 55) {
        const [r, c] = HOME_COLUMNS[color][off - 51];
        grid[r][c] = color;
      } else if (off === GOAL_OFFSET) {
        grid[CENTER[0]][CENTER[1]] = color;
      }
    }
  }
  const el = $('#board');
  if (!el) return;
  let html = '<div class="board">';
  for (let r = 0; r < 15; r++) {
    html += '<div class="row">';
    for (let c = 0; c < 15; c++) {
      const v = grid[r][c];
      if (v === 'safe') html += '<div class="cell safe"></div>';
      else if (v) html += '<div class="cell ' + v + '"></div>';
      else html += '<div class="cell"></div>';
    }
    html += '</div>';
  }
  html += '</div>';
  el.innerHTML = html;
}

function refreshStatus(g) {
  const el = $('#status');
  if (!el) return;
  if (g.gameOver) { el.textContent = 'Partie terminée.'; return; }
  const color = g.current;
  el.textContent = (g.isHuman(color) ? 'Ton tour (' + color + ')' : color + ' tour (IA)');
}

// ── Contrôles de tour (dé / choix) ────────────────────────────────
function refresh() {
  const controls = $('#controls');
  if (!controls) return;
  controls.innerHTML = '';
  const diceEl = $('#dice-area');
  if (diceEl) {
    diceEl.textContent = game && game.lastDice !== null ? 'Dé: ' + game.lastDice : '';
  }
  if (!game || game.gameOver) return;
  const color = game.current;
  if (!game.isHuman(color)) return;
  if (choiceWaiter) {
    // Un choix de coup est en attente : proposer les coups légaux.
    const moves = game.legalMoves(color, game.lastDice);
    for (let i = 0; i < moves.length; i++) {
      const b = document.createElement('button');
      b.textContent = (i + 1) + ') ' + describeMove(game, color, moves[i]);
      b.addEventListener('click', () => {
        settleChoice(moves[i]);
      });
      controls.appendChild(b);
    }
    return;
  }
  // Aucun choix en attente : le joueur peut relancer le dé.
  const btn = document.createElement('button');
  btn.id = 'btn-roll';
  btn.textContent = 'Relancer le dé';
  btn.addEventListener('click', () => {
    settleRoll(rollDie());
  });
  controls.appendChild(btn);
}

function setGameTitle(t) {
  const el = $('#game-title');
  if (el) el.textContent = t;
}

// ── Salon / lobby ────────────────────────────────────────────────
function renderLobby(roomObj) {
  const el = $('#room-code');
  if (el) el.textContent = roomObj.code;
  const list = $('#room-players');
  if (list) {
    list.innerHTML = '';
    for (const p of roomObj.players) {
      const li = document.createElement('li');
      li.textContent = p.name;
      list.appendChild(li);
    }
  }
}

function toggleVoice() {
  if (!room || !sigClient || !myId) return;
  if (voiceManager) {
    if (voiceManager.stream) {
      voiceManager.disable();
      voiceStates[myId] = false;
    } else {
      voiceManager.enable().then(() => {
        voiceStates[myId] = true;
      }).catch((e) => console.error(e));
    }
    updateVoiceButton();
    maybeInitiateVoice();
    return;
  }
  const enabled = voiceStates[myId] !== true;
  voiceStates[myId] = enabled;
  sigClient.send({ t: 'voice', room: room.code, from: myId, enabled });
  updateVoiceButton();
  maybeInitiateVoice();
}

// Initialise le VoiceManager pour la salle et démarre les paires
// dès que les deux joueurs d'une paire ont activé le micro.
function setupVoiceForRoom(roomObj, id) {
  const peerIds = roomObj.players.filter((p) => p.id !== id).map((p) => p.id);
  voiceManager = new VoiceManager({ signaling: sigClient, room: roomObj.code, localId: id, peerIds });
  sigClient.on((msg) => {
    if (msg.t === 'signal' && msg.data && msg.data.kind && msg.to === myId) {
      if (voiceManager) {
        voiceManager.handleSignal(msg.from, msg.data).catch((e) => console.error(e));
      }
    }
  }, 'signal');
  // Conserver l'état du micro déjà défini dans le salon.
  voiceStates[id] = voiceStates[id] ?? false;
  maybeInitiateVoice();
  updateVoiceButton();
  // Si le micro était déjà activé dans le salon, on l'active dans le VoiceManager.
  if (voiceStates[id] === true) {
    voiceManager.enable().catch((e) => console.error(e));
  }
}

// Démarre la communication audio pour une paire dès que les deux joueurs
// ont activé leur micro. L'initiateur d'une paire est le joueur de
// l'id le plus petit (règle anti-glare).
function maybeInitiateVoice() {
  if (!voiceManager || !room || myId == null) return;
  if (voiceStates[myId] !== true) return;
  const peerIds = room.players.filter((p) => p.id !== myId).map((p) => p.id);
  for (const peerId of peerIds) {
    if (voiceStates[peerId] !== true) continue;
    if (myId < peerId) voiceManager.initiatePair(peerId);
  }
}

function leaveLobbyFlow() {
  if (sigClient) sigClient.close();
  room = null;
  showView('menu');
}

function leaveGameFlow() {
  if (voiceManager) {
    voiceManager.disable();
    voiceManager = null;
  }
  showView('menu');
}
