import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase, get } from '../server/backend/db.js';
import { startBackendServer } from '../server/backend/server.js';
import { recordGameResult } from '../server/backend/profiles.js';

let db;
let server;
let base;
let aliceToken;
let bobId;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

before(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bibotane-backend-'));
  db = openDatabase(path.join(dir, 'test.db'));
  server = await startBackendServer({ db });
  const port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});

function req(method, pathname, { token, body } = {}) {
  return fetch(base + pathname, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).then(async (r) => {
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json };
  });
}

test('auth: register, login, session, mot de passe haché', async () => {
  const r1 = await req('POST', '/api/register', { body: { username: 'alice', password: 'secret1' } });
  assert.equal(r1.status, 201);
  const alice = r1.json.user;
  assert.ok(alice.id);

  const r1b = await req('POST', '/api/register', { body: { username: 'alice', password: 'secret1' } });
  assert.equal(r1b.status, 400);

  const r2 = await req('POST', '/api/login', { body: { username: 'alice', password: 'wrong' } });
  assert.equal(r2.status, 401);

  const r3 = await req('POST', '/api/login', { body: { username: 'alice', password: 'secret1' } });
  assert.equal(r3.status, 200);
  aliceToken = r3.json.token;

  // Le mot de passe ne doit jamais être stocké en clair.
  const row = get(db, 'SELECT * FROM users WHERE id = ?', [alice.id]);
  assert.ok(!JSON.stringify(row).includes('secret1'));

  const r5 = await req('GET', '/api/me');
  assert.equal(r5.status, 401);
  const r4 = await req('GET', '/api/me', { token: aliceToken });
  assert.equal(r4.status, 200);
  assert.equal(r4.json.username, 'alice');
  assert.equal(r4.json.level, 1);
  assert.equal(r4.json.gamesPlayed, 0);
});

test('profil: mise à jour, XP et statistiques', async () => {
  recordGameResult(db, get(db, 'SELECT id FROM users WHERE username = ?', ['alice']).id, 'win');
  const r = await req('PUT', '/api/profile', { token: aliceToken, body: { displayName: 'Alice King' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.displayName, 'Alice King');
  const me = await req('GET', '/api/me', { token: aliceToken });
  assert.equal(me.json.xp, 50);
  assert.equal(me.json.wins, 1);
  assert.equal(me.json.gamesPlayed, 1);
  assert.equal(me.json.level, 1);
});

test('amis: demande, réponse, liste, blocage', async () => {
  const regBob = await req('POST', '/api/register', { body: { username: 'bob', password: 'secret2' } });
  const bob = regBob.json.user;

  const reqA = await req('POST', '/api/friends/request', { token: aliceToken, body: { userId: bob.id } });
  assert.equal(reqA.status, 201);
  const requestId = reqA.json.requestId;

  const bobLogin = await req('POST', '/api/login', { body: { username: 'bob', password: 'secret2' } });
  const bobToken = bobLogin.json.token;

  const incoming = await req('GET', '/api/friends', { token: bobToken });
  assert.equal(incoming.status, 200);
  assert.equal(incoming.json.incoming.length, 1);

  const respond = await req('POST', '/api/friends/respond', { token: bobToken, body: { requestId, accept: true } });
  assert.equal(respond.status, 200);
  assert.equal(respond.json.accepted, true);

  const friendsA = await req('GET', '/api/friends', { token: aliceToken });
  assert.equal(friendsA.status, 200);
  assert.equal(friendsA.json.friends.length, 1);
  assert.equal(friendsA.json.friends[0].id, bob.id);

  // Bob ne peut pas répondre à la demande d'Alice après acceptation.
  const respond2 = await req('POST', '/api/friends/respond', { token: bobToken, body: { requestId, accept: false } });
  assert.equal(respond2.status, 400);

  // Blocage
  const block = await req('POST', '/api/friends/block', { token: aliceToken, body: { userId: bob.id } });
  assert.equal(block.status, 200);
  const blockList = await req('GET', '/api/friends', { token: aliceToken });
  assert.equal(blockList.json.friends.length, 1);
  const unblock = await req('DELETE', '/api/friends/unblock', { token: aliceToken, body: { userId: bob.id } });
  assert.equal(unblock.status, 200);
});

test('chat: salon et privé', async () => {
  // Utilisateurs locaux (autonome).
  const regAlice = await req('POST', '/api/register', { body: { username: 'chat_alice', password: 'secret1' } });
  const alice = regAlice.json.user;
  const loginAlice = await req('POST', '/api/login', { body: { username: 'chat_alice', password: 'secret1' } });
  const aliceToken = loginAlice.json.token;
  const regCarol = await req('POST', '/api/register', { body: { username: 'chat_carol', password: 'secret2' } });
  const carol = regCarol.json.user;
  const carolLogin = await req('POST', '/api/login', { body: { username: 'chat_carol', password: 'secret2' } });
  const carolToken = carolLogin.json.token;

  // Alice et Carol doivent être amis pour le chat privé.
  const reqAC = await req('POST', '/api/friends/request', { token: aliceToken, body: { userId: carol.id } });
  assert.equal(reqAC.status, 201);
  const acceptAC = await req('POST', '/api/friends/respond', { token: carolToken, body: { requestId: reqAC.json.requestId, accept: true } });
  assert.equal(acceptAC.status, 200);

  const roomMsg = await req('POST', '/api/chat/message', { token: aliceToken, body: { room: 'ABCD', text: 'salut le salon' } });
  assert.equal(roomMsg.status, 201);

  const priv = await req('POST', '/api/chat/message', { token: aliceToken, body: { to: carol.id, text: 'coucou carol' } });
  assert.equal(priv.status, 201);

  const roomList = await req('GET', '/api/chat/room/ABCD', { token: aliceToken });
  assert.equal(roomList.status, 200);
  assert.equal(roomList.json.messages.length, 1);

  const privList = await req('GET', '/api/chat/with/' + carol.id, { token: aliceToken });
  assert.equal(privList.status, 200);
  assert.equal(privList.json.messages.length, 1, JSON.stringify(privList));

  // Carol voit la conversation privée (message d'Alice).
  const carolPriv = await req('GET', '/api/chat/with/' + alice.id, { token: carolToken });
  assert.equal(carolPriv.json.messages.length, 1, JSON.stringify(carolPriv));

  // Un message privé entre non-amis est rejeté.
  const regDave = await req('POST', '/api/register', { body: { username: 'chat_dave', password: 'secret3' } });
  const dave = regDave.json.user;
  const daveLogin = await req('POST', '/api/login', { body: { username: 'chat_dave', password: 'secret3' } });
  const daveToken = daveLogin.json.token;
  const privNoFriend = await req('POST', '/api/chat/message', { token: aliceToken, body: { to: dave.id, text: 'salut dave' } });
  assert.equal(privNoFriend.status, 400);
});

test('économie: achat, inventaire, VIP', async () => {
  const me = await req('GET', '/api/me', { token: aliceToken });
  const wallet0 = await req('GET', '/api/wallet', { token: aliceToken });
  assert.equal(wallet0.json.coins, 1000);
  assert.equal(wallet0.json.diamonds, 100);

  const buy = await req('POST', '/api/shop/purchase', { token: aliceToken, body: { itemId: 'die-classic' } });
  assert.equal(buy.status, 201);
  assert.equal(buy.json.item.id, 'die-classic');

  const wallet = await req('GET', '/api/wallet', { token: aliceToken });
  assert.equal(wallet.json.coins, 900);

  const inv = await req('GET', '/api/inventory', { token: aliceToken });
  assert.deepEqual(inv.json.items, ['die-classic']);

  const vip = await req('POST', '/api/vip/subscribe', { token: aliceToken, body: { plan: 'monthly' } });
  assert.equal(vip.status, 200);
  assert.equal(vip.json.vip, true);
  assert.equal(vip.json.plan, 'monthly');

  const vipStatus = await req('GET', '/api/vip', { token: aliceToken });
  assert.equal(vipStatus.json.vip, true);
});

test('tournois: création et listing', async () => {
  const create = await req('POST', '/api/tournaments', { body: { name: 'Tournoi d\'été', maxPlayers: 8 } });
  assert.equal(create.status, 201);
  assert.equal(create.json.name, "Tournoi d'été");
  const list = await req('GET', '/api/tournaments');
  assert.equal(list.status, 200);
  assert.equal(list.json.tournaments.length, 1);
});

test('enregistrement d\'un résultat de partie (XP, stats)', async () => {
  const me = await req('GET', '/api/me', { token: aliceToken });
  const r = await req('POST', '/api/profile/result', { token: aliceToken, body: { result: 'win' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.wins, me.json.wins + 1);
  assert.equal(r.json.xp, me.json.xp + 50);
  assert.equal(r.json.gamesPlayed, me.json.gamesPlayed + 1);
  const bad = await req('POST', '/api/profile/result', { token: aliceToken, body: { result: 'draw' } });
  assert.equal(bad.status, 400);
});

test('déconnexion invalide la session', async () => {
  const out = await req('POST', '/api/logout', { token: aliceToken });
  assert.equal(out.status, 200);
  const me = await req('GET', '/api/me', { token: aliceToken });
  assert.equal(me.status, 401);

});
