import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

process.env.PORT = '0';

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

function send(ws, obj) {
  ws.send(JSON.stringify(obj));
}

function waitFor(ws, pred) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for message')), 3000);
    const onMsg = (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (pred(msg)) {
        clearTimeout(timer);
        ws.removeListener('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

test('signaling server: salon, micro, signal et état', async () => {
  const a = await connect();
  const b = await connect();
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;

    const joinedP = waitFor(b, (m) => m.t === 'joined');
    const roomP2 = waitFor(a, (m) => m.t === 'room' && m.room.players.length === 2);
    send(b, { t: 'join', code, id: 'b1' });
    const joined = await joinedP;
    assert.equal(joined.room.players.length, 2);
    await roomP2;

    const voiceP = waitFor(a, (m) => m.t === 'voice');
    const voiceBP = waitFor(b, (m) => m.t === 'voice' && m.from === 'a1');
    send(a, { t: 'voice', room: code, from: 'a1', enabled: true });
    const voice = await voiceP;
    assert.equal(voice.from, 'a1');
    assert.equal(voice.enabled, true);
    await voiceBP;

    const sigP = waitFor(b, (m) => m.t === 'signal' && m.to === 'b1');
    send(a, { t: 'signal', room: code, from: 'a1', to: 'b1', data: { kind: 'candidate', candidate: {} } });
    const sig = await sigP;
    assert.equal(sig.data.kind, 'candidate');

    const stateP = waitFor(a, (m) => m.t === 'state');
    const stateBP = waitFor(b, (m) => m.t === 'state' && m.state.v === 1);
    send(a, { t: 'state', room: code, state: { v: 1 } });
    const state = await stateP;
    assert.equal(state.state.v, 1);
    await stateBP;
  } finally {
    a.close();
    b.close();
  }
});

test('signaling server: salon accepte jusqu à 4 joueurs', async () => {
  const a = await connect();
  const bs = [];
  for (let i = 0; i < 3; i++) bs.push(await connect());
  try {
    const roomP = waitFor(a, (m) => m.t === 'room');
    send(a, { t: 'create', id: 'a1' });
    const roomMsg = await roomP;
    const code = roomMsg.room.code;

    // Avant les joins : on écoute la salle une fois 4 joueurs présents.
    const room4P = waitFor(a, (m) => m.t === 'room' && m.room.players.length === 4);

    for (let i = 1; i <= 3; i++) {
      const joinedP = waitFor(bs[i - 1], (m) => m.t === 'joined');
      send(bs[i - 1], { t: 'join', code, id: 'p' + i });
      const joined = await joinedP;
      assert.equal(joined.room.players.length, i + 1);
    }

    // Un 5e joueur est refusé : la salle reste à 4.
    const e = await connect();
    send(e, { t: 'join', code, id: 'e1' });
    const room4 = await room4P;
    assert.equal(room4.room.players.length, 4);
    e.close();
  } finally {
    a.close();
    for (const b of bs) b.close();
  }
});
