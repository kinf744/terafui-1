import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Game } from '../src/engine/game.js';
import { serializeGame } from '../src/ludo/driver.js';
import { PLAYERS } from '../src/engine/constants.js';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

process.env.PORT = '0';
process.env.MATCH_TIMEOUT_MS = '500';
process.env.RECONNECT_GRACE_MS = '300';

let server;
let port;

before(async () => {
  ({ server } = await import('../server/signaling-server.js'));
  port = server.address().port;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

function send(ws, obj) { ws.send(JSON.stringify(obj)); }

function waitFor(ws, pred, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for message')), timeout);
    const onMsg = (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (pred(msg)) { clearTimeout(timer); ws.removeListener('message', onMsg); resolve(msg); }
    };
    ws.on('message', onMsg);
  });
}

test('messages dupliqués (même id) sont ignorés', async () => {
  const a = await connect();
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;
    const listP = waitFor(a, (m) => m.t === 'rooms');
    send(a, { t: 'list' });
    const list = await listP;
    assert.equal(list.rooms.length, 1);
    const v1 = waitFor(a, (m) => m.t === 'voice');
    send(a, { t: 'voice', room: code, from: 'a1', enabled: true, id: 'x1' });
    const m1 = await v1;
    assert.equal(m1.enabled, true);
    // Le message dupliqué (même id) ne doit rien arriver.
    send(a, { t: 'voice', room: code, from: 'a1', enabled: false, id: 'x1' });
    await assert.rejects(() => waitFor(a, (m) => m.t === 'voice', 250), /timeout/);
  } finally {
    a.close();
  }
});

test('matchmaking: match puis joinMatch par les deux joueurs', async () => {
  const a = await connect();
  const b = await connect();
  try {
    const mmP = waitFor(a, (m) => m.t === 'matchmake');
    send(a, { t: 'match', count: 2 });
    const mm = await mmP;
    assert.equal(mm.count, 2);
    send(b, { t: 'joinMatch', code: mm.code, id: 'b1' });
    send(a, { t: 'joinMatch', code: mm.code, id: 'a1' });
    const roomP = waitFor(a, (m) => m.t === 'room' && m.room && m.room.players.length >= 2);
    const roomMsg = await roomP;
    assert.equal(roomMsg.room.players.length, 2);
  } finally {
    a.close();
    b.close();
  }
});

test('état non autorisé est rejeté', async () => {
  const a = await connect();
  const b = await connect();
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;
    const joinedP = waitFor(b, (m) => m.t === 'joined');
    send(b, { t: 'join', code, id: 'b1' });
    await joinedP;
    const errP = waitFor(a, (m) => m.t === 'state_error');
    send(a, { t: 'state', room: code, state: { v: 999 } });
    const err = await errP;
    assert.equal(err.error, 'état non autorisé');
  } finally {
    a.close();
    b.close();
  }
});

test('état autoritaire accepté avec nouveau seq', async () => {
  const a = await connect();
  const b = await connect();
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;
    assert.equal(roomMsg.room.players.length, 1);
    const joinedP = waitFor(b, (m) => m.t === 'joined');
    send(b, { t: 'join', code, id: 'b1' });
    await joinedP;
    // État initial autoritaire : la salle a 2 joueurs -> 2 couleurs.
    const n = roomMsg.room.players.length + 1;
    const colors = PLAYERS.slice(0, n);
    const state = JSON.parse(JSON.stringify(serializeGame(new Game(colors))));
    // Aucun state_error ne doit arriver.
    const errP = waitFor(a, (m) => m.t === 'state_error', 300);
    // a envoie son état (echo) avec un id.
    const stateP = waitFor(a, (m) => m.t === 'state' && m.seq === 1);
    send(a, { t: 'state', room: code, id: 's1', state });
    const st = await stateP;
    assert.equal(st.room, code);
    assert.equal(st.seq, 1);
    assert.deepEqual(st.state, state);
    // b reçoit aussi le broadcast.
    const stBP = waitFor(b, (m) => m.t === 'state' && m.seq === 1);
    const stb = await stBP;
    assert.deepEqual(stb.state, state);
    await assert.rejects(() => errP, /timeout/);
  } finally {
    a.close();
    b.close();
  }
});

test('reconnexion : join pendant la grâce', async () => {
  const a = await connect();
  const b = await connect();
  let a2;
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;
    const joinedP = waitFor(b, (m) => m.t === 'joined');
    send(b, { t: 'join', code, id: 'b1' });
    await joinedP;
    // Fermer le socket de a1 (la reconnexion est planifiée pendant la grace).
    a.close();
    await new Promise((r) => setTimeout(r, 100));
    // Un nouveau socket rejoint avec le même id pendant la grâce.
    a2 = await connect();
    const joined2P = waitFor(a2, (m) => m.t === 'joined');
    send(a2, { t: 'join', code, id: 'a1' });
    const joined2 = await joined2P;
    assert.equal(joined2.room.players.length, 2);
    assert.ok(joined2.room.players.some((p) => p.id === 'a1'));
    // Le joueur a1 est toujours dans le salon (reconnexion annulée).
    await new Promise((r) => setTimeout(r, 400));
    const listP = waitFor(b, (m) => m.t === 'rooms');
    send(b, { t: 'list' });
    const list = await listP;
    const r = list.rooms.find((x) => x.code === code);
    assert.ok(r);
    assert.equal(r.players.length, 2);
  } finally {
    if (a2) a2.close();
    a.close();
    b.close();
  }
});

test('reconnexion expirée retire le joueur', async () => {
  const a = await connect();
  const b = await connect();
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;
    const joinedP = waitFor(b, (m) => m.t === 'joined');
    send(b, { t: 'join', code, id: 'b1' });
    await joinedP;
    a.close();
    // La grace est de 300 ms : attendre puis lister.
    await new Promise((r) => setTimeout(r, 450));
    const listP = waitFor(b, (m) => m.t === 'rooms');
    send(b, { t: 'list' });
    const list = await listP;
    const r = list.rooms.find((x) => x.code === code);
    assert.ok(r);
    assert.equal(r.players.length, 1);
    assert.equal(r.players[0].id, 'b1');
  } finally {
    a.close();
    b.close();
  }
});
