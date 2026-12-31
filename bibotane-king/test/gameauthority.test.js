import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

process.env.PORT = '0';
process.env.MATCH_TIMEOUT_MS = '500';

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

function waitFor(ws, pred) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for message')), 3000);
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
    await roomP;
    const listP = waitFor(a, (m) => m.t === 'rooms');
    send(a, { t: 'list' });
    const list = await listP;
    const code = list.rooms[0].code;
    const v1 = waitFor(a, (m) => m.t === 'voice');
    send(a, { t: 'voice', room: code, from: 'a1', enabled: true, id: 'x1' });
    const m1 = await v1;
    assert.equal(m1.enabled, true);
    // Le message dupliqué (même id) ne doit rien arriver.
    await assert.rejects(() => waitFor(a, (m) => m.t === 'voice'), /timeout/);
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
