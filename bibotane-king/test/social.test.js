import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase, run } from '../server/backend/db.js';
import { startBackendServer } from '../server/backend/server.js';
import { recordGameResult } from '../server/backend/profiles.js';

let db;
let server;
let base;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

before(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bibotane-social-'));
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

async function makeUser(username, password = 'secret1') {
  const r = await req('POST', '/api/register', { body: { username, password } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const lr = await req('POST', '/api/login', { body: { username, password } });
  assert.equal(lr.status, 200);
  return { id: r.json.user.id, token: lr.json.token, user: r.json.user };
}

// ── Profils avancés ────────────────────────────────────────────

test('profils avancés: champs, modification, pseudonyme, statistiques, profil public', async () => {
  const u = await makeUser('social_a1', 'secret1');
  const me = await req('GET', '/api/me', { token: u.token });
  assert.equal(me.status, 200);
  assert.equal(me.json.username, 'social_a1');
  assert.equal(me.json.displayName, 'social_a1');
  assert.equal(me.json.bio, '');
  assert.equal(me.json.avatar, 'av-1');
  assert.equal(me.json.avatarFrame, 'frame-classic');
  assert.equal(me.json.level, 1);
  assert.equal(me.json.xp, 0);
  assert.equal(me.json.gamesPlayed, 0);
  assert.equal(me.json.wins, 0);
  assert.equal(me.json.losses, 0);
  assert.equal(me.json.winRate, 0);
  assert.equal(me.json.bestWinStreak, 0);
  assert.ok(Array.isArray(me.json.history));
  assert.equal(me.json.online, true);
  assert.ok(me.json.lastSeen);
  assert.ok(me.json.createdAt);
  assert.ok(me.json.badges.some((b) => b.id === 'bienvenue'));
  assert.deepEqual(me.json.ownedAvatars, ['av-1', 'av-2', 'av-3', 'av-4']);

  // Modification du profil (affichage, bio).
  const upd = await req('PUT', '/api/profile', { token: u.token, body: { displayName: 'Alice', bio: 'Joueur Ludo' } });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.displayName, 'Alice');
  assert.equal(upd.json.bio, 'Joueur Ludo');

  // Pseudonyme modifiable avec règles strictes.
  const badName = await req('PUT', '/api/profile/username', { token: u.token, body: { username: 'ab' } });
  assert.equal(badName.status, 400);
  const dupName = await req('PUT', '/api/profile/username', { token: u.token, body: { username: 'social_a1' } });
  assert.equal(dupName.status, 400);
  const newName = await req('PUT', '/api/profile/username', { token: u.token, body: { username: 'alice2' } });
  assert.equal(newName.status, 200);
  assert.equal(newName.json.username, 'alice2');

  // Statistiques via recordGameResult (5 victoires -> xp 250, streak 5).
  for (let i = 0; i < 5; i++) recordGameResult(db, u.id, 'win');
  const me2 = await req('GET', '/api/me', { token: u.token });
  assert.equal(me2.json.xp, 250);
  assert.equal(me2.json.wins, 5);
  assert.equal(me2.json.gamesPlayed, 5);
  assert.equal(me2.json.bestWinStreak, 5);
  assert.ok(me2.json.badges.some((b) => b.id === 'victoire'));
  assert.ok(me2.json.badges.some((b) => b.id === 'xp-250'));
  assert.ok(me2.json.badges.some((b) => b.id === 'serie-3'));

  // Protection : le client ne peut pas modifier frauduleusement les stats.
  const fraud = await req('PUT', '/api/profile', { token: u.token, body: { xp: 9999, wins: 99, games_played: 5 } });
  assert.equal(fraud.status, 200);
  const me3 = await req('GET', '/api/me', { token: u.token });
  assert.equal(me3.json.xp, 250);
  assert.equal(me3.json.wins, 5);

  // Profil public : pas de hash/sel.
  const pub = await req('GET', '/api/users/' + u.id);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.id, u.id);
  assert.equal(pub.json.wins, 5);
  assert.ok(!('password_hash' in pub.json));
  assert.ok(!('salt' in pub.json));
  assert.ok(!('token' in pub.json));
});

// ── Avatars et cadres ───────────────────────────────────────────

test('avatars: catalogue, possession, sélection, refus', async () => {
  const u = await makeUser('social_av1', 'secret1');
  const cat = await req('GET', '/api/avatars');
  assert.equal(cat.status, 200);
  assert.ok(cat.json.avatars.some((a) => a.id === 'av-1' && a.kind === 'free'));
  assert.ok(cat.json.avatars.some((a) => a.id === 'av-p1' && a.kind === 'premium'));
  const frames = await req('GET', '/api/frames');
  assert.equal(frames.status, 200);
  assert.ok(frames.json.frames.some((f) => f.id === 'frame-classic'));
  assert.ok(frames.json.frames.some((f) => f.id === 'frame-neon'));
  const mine = await req('GET', '/api/avatars/mine', { token: u.token });
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.json.avatars, ['av-1', 'av-2', 'av-3', 'av-4']);
  // Avatar premium sans VIP -> refus.
  const noVip = await req('PUT', '/api/profile', { token: u.token, body: { avatar: 'av-p1' } });
  assert.equal(noVip.status, 400);
  // Avatar inconnu -> refus.
  const bad = await req('PUT', '/api/profile', { token: u.token, body: { avatar: 'av-xxx' } });
  assert.equal(bad.status, 400);
  // Sélection d'un avatar possédé.
  const sel = await req('PUT', '/api/profile', { token: u.token, body: { avatar: 'av-3' } });
  assert.equal(sel.status, 200);
  // Cadre non possédé -> refus.
  const badFrame = await req('PUT', '/api/profile', { token: u.token, body: { avatarFrame: 'frame-neon' } });
  assert.equal(badFrame.status, 400);
  // Acquisition du cadre premium après abonnement VIP.
  const vip = await req('POST', '/api/vip/subscribe', { token: u.token, body: { plan: 'monthly' } });
  assert.equal(vip.status, 200);
  const avPremium = await req('PUT', '/api/profile', { token: u.token, body: { avatar: 'av-p1' } });
  assert.equal(avPremium.status, 200);
  run(db, 'INSERT INTO user_frames (user_id, frame_id) VALUES (?, ?)', [u.id, 'frame-neon']);
  const frame = await req('PUT', '/api/profile', { token: u.token, body: { avatarFrame: 'frame-neon' } });
  assert.equal(frame.status, 200);
  const me = await req('GET', '/api/me', { token: u.token });
  assert.equal(me.json.avatar, 'av-p1');
  assert.equal(me.json.avatarFrame, 'frame-neon');
});

// ── Amis ───────────────────────────────────────────────────────

test('amis: recherche, demandes, doublons, anti-spam, blocage, annulation, suppression', async () => {
  const a = await makeUser('social_al2', 'secret1');
  const bob = await makeUser('social_bob', 'secret2');
  const carol = await makeUser('social_carol', 'secret3');
  const dave = await makeUser('social_dave', 'secret4');
  const eve = await makeUser('social_eve', 'secret5');
  const frank = await makeUser('social_frank', 'secret6');
  const grace = await makeUser('social_grace', 'secret7');
  const heidi = await makeUser('social_heidi', 'secret8');

  // Recherche par pseudonyme / identifiant public (displayName).
  const rb = await req('PUT', '/api/profile', { token: bob.token, body: { displayName: 'Boble' } });
  assert.equal(rb.status, 200);
  const search = await req('GET', '/api/users/search?q=Boble', { token: a.token });
  assert.equal(search.status, 200);
  assert.ok(search.json.users.some((u) => u.id === bob.id));
  const searchShort = await req('GET', '/api/users/search?q=a', { token: a.token });
  assert.equal(searchShort.status, 400);

  // Demande d'amitié, doublon, annulation.
  const r1 = await req('POST', '/api/friends/request', { token: a.token, body: { userId: bob.id } });
  assert.equal(r1.status, 201);
  const dup = await req('POST', '/api/friends/request', { token: a.token, body: { userId: bob.id } });
  assert.equal(dup.status, 400);
  const cancel = await req('POST', '/api/friends/cancel', { token: a.token, body: { requestId: r1.json.requestId } });
  assert.equal(cancel.status, 200);
  const bobIncoming = await req('GET', '/api/friends', { token: bob.token });
  assert.equal(bobIncoming.json.incoming.length, 0);

  // Anti-spam : max 5 demandes pending.
  for (const target of [carol, dave, eve, frank, grace]) {
    const r = await req('POST', '/api/friends/request', { token: a.token, body: { userId: target.id } });
    if (r.status !== 201) throw new Error('request to ' + target.username + ' failed: ' + JSON.stringify(r.json));
  }
  const over = await req('POST', '/api/friends/request', { token: a.token, body: { userId: heidi.id } });
  assert.equal(over.status, 400);
  assert.match(over.json.error, /demande/);

  // Blocage : empêche demandes d'amitié (dans les deux sens).
  const block = await req('POST', '/api/friends/block', { token: a.token, body: { userId: bob.id } });
  assert.equal(block.status, 200);
  const blockList = await req('GET', '/api/friends/blocks', { token: a.token });
  assert.ok(blockList.json.blocks.includes(bob.id));
  const reqToBlocked = await req('POST', '/api/friends/request', { token: a.token, body: { userId: bob.id } });
  assert.equal(reqToBlocked.status, 400);
  const reqFromBlocked = await req('POST', '/api/friends/request', { token: bob.token, body: { userId: a.id } });
  assert.equal(reqFromBlocked.status, 400);

  // Flux complet : demande -> acceptation -> suppression d'ami.
  const x1 = await makeUser('social_x1', 'secret9');
  const x2 = await makeUser('social_x2', 'secret10');
  const r2 = await req('POST', '/api/friends/request', { token: x1.token, body: { userId: x2.id } });
  assert.equal(r2.status, 201);
  const acc = await req('POST', '/api/friends/respond', { token: x2.token, body: { requestId: r2.json.requestId, accept: true } });
  assert.equal(acc.status, 200);
  assert.equal(acc.json.accepted, true);
  const friendsX = await req('GET', '/api/friends', { token: x1.token });
  assert.equal(friendsX.json.friends.length, 1);
  assert.equal(friendsX.json.friends[0].id, x2.id);
  const rem = await req('DELETE', '/api/friends/remove', { token: x1.token, body: { userId: x2.id } });
  assert.equal(rem.status, 200);
});

// ── Chat ───────────────────────────────────────────────────────

test('chat: pagination, longueur max, anti-spam, messages privés entre amis', async () => {
  const a = await makeUser('social_c1', 'secret1');
  const b = await makeUser('social_c2', 'secret2');
  // Amis pour le chat privé.
  const r = await req('POST', '/api/friends/request', { token: a.token, body: { userId: b.id } });
  assert.equal(r.status, 201);
  const acc = await req('POST', '/api/friends/respond', { token: b.token, body: { requestId: r.json.requestId, accept: true } });
  assert.equal(acc.status, 200);

  // Salon : pagination.
  for (let i = 0; i < 3; i++) {
    const m = await req('POST', '/api/chat/message', { token: a.token, body: { room: 'R1', text: 'msg ' + i } });
    assert.equal(m.status, 201);
  }
  const page1 = await req('GET', '/api/chat/room/R1?limit=2', { token: a.token });
  assert.equal(page1.json.messages.length, 2);
  const page2 = await req('GET', '/api/chat/room/R1?limit=2&offset=2', { token: a.token });
  assert.equal(page2.json.messages.length, 1);

  // Longueur max.
  const tooLong = await req('POST', '/api/chat/message', { token: a.token, body: { room: 'R1', text: 'x'.repeat(501) } });
  assert.equal(tooLong.status, 400);

  // Anti-spam : max 5 messages/minute par utilisateur.
  const c = await makeUser('social_c3', 'secret3');
  for (let i = 0; i < 5; i++) {
    const m = await req('POST', '/api/chat/message', { token: c.token, body: { room: 'R2', text: 'm' + i } });
    assert.equal(m.status, 201);
  }
  const spam = await req('POST', '/api/chat/message', { token: c.token, body: { room: 'R2', text: 'overflow' } });
  assert.equal(spam.status, 400);
  assert.match(spam.json.error, /anti-spam/);

  // Message privé entre amis -> OK ; entre non-amis -> refus.
  const priv = await req('POST', '/api/chat/message', { token: a.token, body: { to: b.id, text: 'salut' } });
  assert.equal(priv.status, 201);
  const d = await makeUser('social_c4', 'secret4');
  const privNoFriend = await req('POST', '/api/chat/message', { token: a.token, body: { to: d.id, text: 'salut' } });
  assert.equal(privNoFriend.status, 400);
  assert.match(privNoFriend.json.error, /pas amis/);
});

// ── Notifications ──────────────────────────────────────────────

test('notifications: création, compteur non lu, lecture, suppression, isolation', async () => {
  const n1 = await makeUser('social_n1', 'secret1');
  // Bienvenue automatique.
  const list1 = await req('GET', '/api/notifications?unread=1', { token: n1.token });
  assert.equal(list1.status, 200);
  assert.equal(list1.json.notifications.length, 1);
  assert.equal(list1.json.notifications[0].type, 'info');

  const n2 = await makeUser('social_n2', 'secret2');
  const r = await req('POST', '/api/friends/request', { token: n1.token, body: { userId: n2.id } });
  assert.equal(r.status, 201);
  // n2 reçoit la notification de demande d'amitié.
  const list2 = await req('GET', '/api/notifications?unread=1', { token: n2.token });
  assert.ok(list2.json.notifications.some((n) => n.type === 'friend_request'));

  // Marquer toutes les notifications comme lues.
  const nts = await req('GET', '/api/notifications', { token: n2.token });
  const ntf = nts.json.notifications.find((n) => n.type === 'friend_request');
  assert.ok(ntf);
  const rd = await req('POST', '/api/notifications/' + ntf.id + '/read', { token: n2.token });
  assert.equal(rd.status, 200);
  const readAll = await req('POST', '/api/notifications/read-all', { token: n2.token });
  assert.equal(readAll.status, 200);
  const unread = await req('GET', '/api/notifications?unread=1', { token: n2.token });
  assert.equal(unread.json.notifications.length, 0);

  // Suppression avec isolation : n1 ne peut pas supprimer la notification de n2.
  const del = await req('DELETE', '/api/notifications/' + ntf.id, { token: n1.token });
  assert.equal(del.status, 400);
  // n2 peut la supprimer.
  const del2 = await req('DELETE', '/api/notifications/' + ntf.id, { token: n2.token });
  assert.equal(del2.status, 200);
  const listAfter = await req('GET', '/api/notifications', { token: n2.token });
  assert.ok(!listAfter.json.notifications.some((n) => n.id === ntf.id));
});

// ── Sécurité ───────────────────────────────────────────────────

test('sécurité: routes protégées, isolation des données', async () => {
  const r = await req('GET', '/api/me');
  assert.equal(r.status, 401);
  const r2 = await req('GET', '/api/notifications');
  assert.equal(r2.status, 401);
  const u = await makeUser('social_sec1', 'secret1');
  // Profil public sans auth : données publiques seulement.
  const pub = await req('GET', '/api/users/' + u.id);
  assert.equal(pub.status, 200);
  assert.ok(!('password_hash' in pub.json));
  // Données d'un autre compte non exposées.
  const other = await makeUser('social_sec2', 'secret2');
  const nr = await req('GET', '/api/notifications', { token: u.token });
  assert.equal(nr.status, 200);
  assert.equal(nr.json.notifications.length, 1); // la bienvenue de u
  assert.ok(!nr.json.notifications.some((n) => n.user_id === undefined));
});
