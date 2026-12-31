// Serveur de liaison (signaling) pour BIBOTANE KING.
// - WebSocket sur /ws (salles, voice state, signalement WebRTC, état de partie).
// - HTTP statique pour servir le build (dist/) à la racine du domaine.
// - Autorité serveur du jeu : les états de partie doivent correspondre à
//   l'état autoritaire (GameSession) ; les dés sont générés côté serveur.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { GameSession, isAuthoritativeState } from './gameSession.js';
import { serializeGame } from '../src/ludo/driver.js';
import { PLAYERS } from '../src/engine/constants.js';

const PORT = Number(process.env.PORT || 8080);
const ROOT = process.env.ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
// 2 à 4 joueurs (le moteur Ludo supporte jusqu'à 4 couleurs).
const MAX_PLAYERS = 4;

const GRACE_MS = () => Number(process.env.RECONNECT_GRACE_MS || 15000);
const MATCH_TIMEOUT_MS = () => Number(process.env.MATCH_TIMEOUT_MS || 60000);

const rooms = new Map(); // code -> { code, players: Map<id, ws> }
const roomGames = new Map(); // code -> GameSession (autoritatif)
const matchmakeRooms = new Map(); // code -> { code, count, players:Set }
const pendingReconnects = new Map(); // id -> { code, timer }
const seqCounters = new Map(); // code -> int

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

function publicRoom(room) {
  return {
    code: room.code,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name })),
  };
}

function createRoom() {
  const code = makeCode();
  const room = { code, players: new Map() };
  rooms.set(code, room);
  return room;
}

function addPlayer(room, id, name, ws) {
  room.players.set(id, { id, name, ws });
}

function removePlayer(room, id) {
  room.players.delete(id);
}

function deleteRoomIfEmpty(code) {
  const room = rooms.get(code);
  if (room && room.players.size === 0) rooms.delete(code);
}

function sendRoomUpdate(ws, room) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ t: 'room', room: publicRoom(room) }));
  }
}

function broadcastRoom(room, msg) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.ws && p.ws.readyState === 1) p.ws.send(data);
  }
}

function targetWs(room, id) {
  for (const p of room.players.values()) if (p.id === id) return p.ws;
  return null;
}

// ── Jeux autoritaires ──────────────────────────────────────────
function getOrCreateRoomGame(code, playerIds) {
  if (!roomGames.has(code)) {
    const n = Math.min(playerIds.length, PLAYERS.length);
    const colors = PLAYERS.slice(0, n);
    const room = rooms.get(code);
    const session = new GameSession(code, colors, () => {
      const g = session.getState();
      broadcastRoom(room, { t: 'state', room: code, seq: nextSeq(code), state: g });
    });
    session.start();
    roomGames.set(code, session);
  }
  return roomGames.get(code);
}

function nextSeq(code) {
  const s = seqCounters.get(code) || 0;
  seqCounters.set(code, s + 1);
  return s + 1;
}

// ── HTTP (statique) ─────────────────────────────────────────────
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/' || urlPath === '/index.html') urlPath = '/index.html';
  const filePath = path.join(ROOT, urlPath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath);
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ── WebSocket ────────────────────────────────────────────────────
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (req.url === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  ws.id = crypto.randomUUID();
  ws.__rooms = new Set();
  const clientId = ws.id;

  // Dédup des messages par id (protection contre les messages dupliqués).
  const seenIds = new Set();

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.id) {
      if (seenIds.has(msg.id)) return;
      seenIds.add(msg.id);
    }
    handleMessage(ws, msg, (err) => { if (err) console.error(err); });
  });

  ws.on('close', () => {
    const id = ws.__id || ws.id;
    for (const code of [...ws.__rooms]) {
      const room = rooms.get(code);
      if (!room) continue;
      // Si le socket a déjà été remplacé (reconnexion), ne rien faire.
      const entry = [...room.players.values()].find((p) => p.id === id);
      if (!entry || entry.ws !== ws) continue;
      scheduleReconnect(id, code);
    }
  });
});

function scheduleReconnect(id, code) {
  const timer = setTimeout(() => {
    const room = rooms.get(code);
    if (!room) return;
    removePlayer(room, id);
    sendRoomUpdateToRoom(room);
    deleteRoomIfEmpty(code);
    pendingReconnects.delete(id);
  }, GRACE_MS());
  pendingReconnects.set(id, { code, timer });
}

function cancelReconnect(id) {
  const p = pendingReconnects.get(id);
  if (p) {
    clearTimeout(p.timer);
    pendingReconnects.delete(id);
  }
}

function isPendingReconnect(id) {
  return pendingReconnects.has(id);
}

function sendRoomUpdateToRoom(room) {
  const data = JSON.stringify({ t: 'room', room: publicRoom(room) });
  for (const p of room.players.values()) {
    if (p.ws && p.ws.readyState === 1) p.ws.send(data);
  }
}

function handleMessage(ws, msg, onError) {
  switch (msg.t) {
    case 'create': {
      const room = createRoom();
      const id = msg.id || ws.id;
      ws.__id = id;
      addPlayer(room, id, 'Joueur ' + id.slice(0, 8), ws);
      ws.__rooms.add(room.code);
      ws.send(JSON.stringify({ t: 'room', room: publicRoom(room) }));
      break;
    }
    case 'join': {
      const room = rooms.get(msg.code);
      if (!room) return onError(new Error('Salon introuvable'));
      if (room.players.size >= MAX_PLAYERS) return onError(new Error('Salon plein'));
      const id = msg.id || ws.id;
      // Reconnexion : le même identifiant reprend la place.
      if (pendingReconnects.has(id)) cancelReconnect(id);
      if (room.players.has(id)) {
        // Remplacement du socket (reconnexion).
        const old = room.players.get(id);
        room.players.set(id, { id, name: old.name, ws });
        sendRoomUpdateToRoom(room);
        ws.send(JSON.stringify({ t: 'joined', room: publicRoom(room) }));
        break;
      }
      ws.__id = id;
      addPlayer(room, id, 'Joueur ' + id.slice(0, 8), ws);
      ws.__rooms.add(room.code);
      sendRoomUpdateToRoom(room);
      ws.send(JSON.stringify({ t: 'joined', room: publicRoom(room) }));
      break;
    }
    case 'leave': {
      for (const code of [...ws.__rooms]) {
        const room = rooms.get(code);
        if (!room) continue;
        removePlayer(room, ws.__id || ws.id);
        sendRoomUpdateToRoom(room);
        deleteRoomIfEmpty(code);
      }
      break;
    }
    case 'signal': {
      const room = rooms.get(msg.room);
      if (!room) return onError(new Error('Salon inconnu'));
      const target = targetWs(room, msg.to);
      if (!target) return onError(new Error('Destinataire inconnu'));
      if (target === ws) return;
      target.send(JSON.stringify({ t: 'signal', room: msg.room, from: msg.from, to: msg.to, data: msg.data }));
      break;
    }
    case 'voice': {
      const room = rooms.get(msg.room);
      if (!room) return onError(new Error('Salon inconnu'));
      broadcastRoom(room, { t: 'voice', room: msg.room, from: msg.from, enabled: msg.enabled });
      break;
    }
    case 'state': {
      const room = rooms.get(msg.room);
      if (!room) return onError(new Error('Salon inconnu'));
      // Autorité serveur : l'état doit correspondre au GameSession autoritaire.
      const session = getOrCreateRoomGame(msg.room, [...room.players.keys()]);
      if (!isAuthoritativeState(session, msg.state)) {
        ws.send(JSON.stringify({ t: 'state_error', room: msg.room, error: 'état non autorisé' }));
        return;
      }
      broadcastRoom(room, { t: 'state', room: msg.room, seq: nextSeq(msg.room), state: msg.state });
      break;
    }
    case 'choose': {
      const room = rooms.get(msg.room);
      if (!room) return onError(new Error('Salon inconnu'));
      const ids = [...room.players.keys()];
      const colorIndex = PLAYERS.indexOf(msg.color);
      if (colorIndex < 0 || colorIndex >= ids.length) return onError(new Error('couleur inconnue'));
      if (ids[colorIndex] !== msg.id) return onError(new Error('pas ton tour'));
      const session = getOrCreateRoomGame(msg.room, ids);
      if (!session.completeChoice(msg.color, msg.index)) {
        ws.send(JSON.stringify({ t: 'choose_error', room: msg.room, error: 'choix invalide' }));
        return;
      }
      break;
    }
    case 'list': {
      ws.send(JSON.stringify({ t: 'rooms', rooms: [...rooms.values()].map(publicRoom) }));
      break;
    }
    case 'match': {
      const count = msg.count;
      if (!Number.isInteger(count) || count < 2 || count > MAX_PLAYERS) {
        return onError(new Error('count invalide (2-4)'));
      }
      const code = makeCode();
      matchmakeRooms.set(code, { code, count, players: new Map() });
      setTimeout(() => matchmakeRooms.delete(code), MATCH_TIMEOUT_MS());
      ws.send(JSON.stringify({ t: 'matchmake', code, count }));
      break;
    }
    case 'joinMatch': {
      const mm = matchmakeRooms.get(msg.code);
      if (!mm) return onError(new Error('matchmaking inconnu'));
      if (mm.players.has(msg.id)) return onError(new Error('déjà inscrit'));
      mm.players.set(msg.id, ws);
      if (mm.players.size >= mm.count) {
        // La file est pleine : création de la salle réelle.
        matchmakeRooms.delete(msg.code);
        const code = makeCode();
        const room = createRoom();
        for (const [id, w] of mm.players) {
          addPlayer(room, id, 'Joueur ' + id.slice(0, 8), w);
        }
        broadcastRoom(room, { t: 'room', room: publicRoom(room) });
      }
      ws.send(JSON.stringify({ t: 'matchjoin', code: msg.code, players: [...mm.players.keys()].length }));
      break;
    }
    case 'cancelMatch': {
      matchmakeRooms.delete(msg.code);
      break;
    }
    default:
      break;
  }
}

server.listen(PORT, () => {
  console.log(`Signaling server listening on port ${PORT}, static root: ${ROOT}`);
});

export { server };
