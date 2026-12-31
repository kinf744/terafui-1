// Serveur de liaison (signaling) pour BIBOTANE KING.
// - WebSocket sur /ws (salles, voice state, signalement WebRTC, état de partie).
// - HTTP statique pour servir le build (dist/) à la racine du domaine.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8080);
const ROOT = process.env.ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
// 2 à 4 joueurs (le moteur Ludo supporte jusqu'à 4 couleurs).
const MAX_PLAYERS = 4;

const rooms = new Map(); // code -> { code, players: Map<id, ws> }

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
    if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function targetWs(room, id) {
  for (const p of room.players.values()) if (p.id === id) return p.ws;
  return null;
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

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    handleMessage(ws, msg, (err) => { if (err) console.error(err); });
  });

  ws.on('close', () => {
    const id = ws.__id || ws.id;
    for (const code of [...ws.__rooms]) {
      const room = rooms.get(code);
      if (!room) continue;
      removePlayer(room, id);
      sendRoomUpdateToRoom(room);
      deleteRoomIfEmpty(code);
    }
  });
});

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
      broadcastRoom(room, { t: 'state', room: msg.room, state: msg.state });
      break;
    }
    case 'list': {
      ws.send(JSON.stringify({ t: 'rooms', rooms: [...rooms.values()].map(publicRoom) }));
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
