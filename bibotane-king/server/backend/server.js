// Serveur HTTP du backend BIBOTANE KING (comptes, profils, amis, chat,
// économie, VIP, tournois, notifications). Routes REST JSON sous /api/*.

import http from 'node:http';
import { get, openDatabase, all } from './db.js';
import { extractBearer, authenticateToken, destroySession, createSession, registerUser, loginUser } from './auth.js';
import { getProfile, updateProfile, updateUsername, getPublicProfile, checkBadges, touchUser, recordGameResult } from './profiles.js';
import { sendFriendRequest, respondFriendRequest, listFriends, getFriendRequests, removeFriend, blockUser, unblockUser, searchUsers, getSentFriendRequests, cancelFriendRequest, listBlocks } from './friends.js';
import { sendChatMessage, listRoomMessages, listPrivateMessages } from './chat.js';
import { getWallet, getInventory, getTransactions, purchaseItem, subscribeVip, getVipStatus, SHOP_ITEMS } from './economy.js';
import { createTournament, listTournaments } from './tournaments.js';
import { createNotification, listNotifications, markNotificationRead, markAllNotificationsRead, deleteNotification } from './notifications.js';

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}

function requireAuth(db, req) {
  const token = extractBearer(req);
  if (!token) return { error: { status: 401, message: 'authentification requise' } };
  const user = authenticateToken(db, token);
  if (!user) return { error: { status: 401, message: 'session invalide' } };
  return { user };
}

function queryParams(req) {
  const i = (req.url || '').indexOf('?');
  if (i < 0) return new URLSearchParams();
  return new URLSearchParams(req.url.slice(i + 1));
}

function pageOpts(q) {
  const opts = {};
  if (q.has('limit')) opts.limit = Number(q.get('limit'));
  if (q.has('offset')) opts.offset = Number(q.get('offset'));
  return opts;
}

function notify(db, userId, type, title, body, data) {
  createNotification(db, userId, { type, title, body, data });
}

async function handle(db, req, res, pathname) {
  if (pathname === '/api/register' && req.method === 'POST') {
    try {
      const b = await readBody(req);
      const user = registerUser(db, b);
      notify(db, user.id, 'info', 'Bienvenue', 'Bienvenue sur BIBOTANE KING !', { username: user.username });
      checkBadges(db, user.id);
      return sendJson(res, 201, { user });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }
  if (pathname === '/api/login' && req.method === 'POST') {
    try {
      const b = await readBody(req);
      const user = loginUser(db, b);
      const token = createSession(db, user.id);
      // Notification "X est connecté" aux amis de X.
      const friends = listFriends(db, user.id);
      for (const fid of friends) {
        const f = get(db, 'SELECT * FROM users WHERE id = ?', [fid]);
        if (f) notify(db, fid, 'info', f.display_name + ' est connecté', f.display_name + ' est maintenant en ligne');
      }
      return sendJson(res, 200, { token, user });
    } catch (e) {
      return sendJson(res, 401, { error: e.message });
    }
  }
  if (pathname === '/api/logout' && req.method === 'POST') {
    const authz = requireAuth(db, req);
    if (authz.error) return sendJson(res, authz.error.status, { error: authz.error.message });
    destroySession(db, extractBearer(req));
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/tournaments' && req.method === 'POST') {
    try {
      const b = await readBody(req);
      return sendJson(res, 201, createTournament(db, b));
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }
  if (pathname === '/api/tournaments' && req.method === 'GET') {
    return sendJson(res, 200, { tournaments: listTournaments(db) });
  }
  // Catalogue d'avatars : public (galerie).
  if (pathname === '/api/avatars' && req.method === 'GET') {
    return sendJson(res, 200, { avatars: all(db, 'SELECT id, name, kind, description FROM avatars ORDER BY id') });
  }
  // Catalogue de cadres : public (galerie).
  if (pathname === '/api/frames' && req.method === 'GET') {
    return sendJson(res, 200, { frames: all(db, 'SELECT id, name FROM frames ORDER BY id') });
  }
  // Profil public d'un utilisateur : pas de données sensibles.
  // (le chemin /api/users/search est réservé à l'authentifié)
  let pubM = /^\/api\/users\/([^/]+)$/.exec(pathname);
  if (pubM && pubM[1] === 'search') pubM = null;
  if (pubM && req.method === 'GET') {
    const pub = getPublicProfile(db, pubM[1]);
    if (!pub) return sendJson(res, 404, { error: 'utilisateur inconnu' });
    return sendJson(res, 200, pub);
  }
  const authz = requireAuth(db, req);
  if (authz.error) return sendJson(res, authz.error.status, { error: authz.error.message });
  touchUser(db, authz.user.id);
  try {
    return await dispatch(db, authz.user, req, res, pathname);
  } catch (e) {
    return sendJson(res, 400, { error: e.message });
  }
}

function friendsList(db, userId) {
  const ids = listFriends(db, userId);
  const friends = ids.map((id) => ({
    id,
    username: get(db, 'SELECT username FROM users WHERE id = ?', [id])?.username || id,
  }));
  const incoming = getFriendRequests(db, userId).map((r) => ({ id: r.id, from: r.from_id }));
  return { friends, incoming };
}

async function dispatch(db, me, req, res, pathname) {
  if (pathname === '/api/me') {
    return sendJson(res, 200, getProfile(db, me.id));
  }
  if (pathname === '/api/profile/result' && req.method === 'POST') {
    const b = await readBody(req);
    if (b.result !== 'win' && b.result !== 'loss') throw new Error('result doit être win ou loss');
    const before = get(db, 'SELECT COUNT(*) AS c FROM user_badges WHERE user_id = ?', [me.id])?.c || 0;
    recordGameResult(db, me.id, b.result);
    if (b.result === 'win') {
      notify(db, me.id, 'reward', 'Récompense obtenue', 'Vous avez gagné +50 XP', { xp: 50 });
    }
    const after = get(db, 'SELECT COUNT(*) AS c FROM user_badges WHERE user_id = ?', [me.id])?.c || 0;
    if (after > before) {
      const names = all(db, 'SELECT name FROM badges WHERE id IN (SELECT badge_id FROM user_badges WHERE user_id = ?)', [me.id]).map((r) => r.name);
      notify(db, me.id, 'badge', 'Nouveau badge', 'Badges débloqués : ' + names.join(', '), { badges: names });
    }
    return sendJson(res, 200, getProfile(db, me.id));
  }
  if (pathname === '/api/profile' && req.method === 'PUT') {
    const b = await readBody(req);
    return sendJson(res, 200, updateProfile(db, me.id, b));
  }
  if (pathname === '/api/profile/username' && req.method === 'PUT') {
    const b = await readBody(req);
    return sendJson(res, 200, updateUsername(db, me.id, b.username));
  }
  if (pathname === '/api/friends' && req.method === 'GET') {
    return sendJson(res, 200, friendsList(db, me.id));
  }
  if (pathname === '/api/friends/sent' && req.method === 'GET') {
    return sendJson(res, 200, { requests: getSentFriendRequests(db, me.id) });
  }
  if (pathname === '/api/friends/request' && req.method === 'POST') {
    const b = await readBody(req);
    const requestId = sendFriendRequest(db, me.id, b.userId);
    const target = get(db, 'SELECT * FROM users WHERE id = ?', [b.userId]);
    if (target) notify(db, target.id, 'friend_request', 'Nouvelle demande d\'amitié', (me.display_name || me.username) + ' veut être votre ami', { from: me.id });
    return sendJson(res, 201, { requestId });
  }
  if (pathname === '/api/friends/cancel' && req.method === 'POST') {
    const b = await readBody(req);
    cancelFriendRequest(db, b.requestId, me.id);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/friends/respond' && req.method === 'POST') {
    const b = await readBody(req);
    const reqRow = get(db, 'SELECT * FROM friend_requests WHERE id = ?', [b.requestId]);
    if (!reqRow || reqRow.status !== 'pending') throw new Error('demande introuvable ou déjà répondue');
    if (reqRow.to_id !== me.id) return sendJson(res, 403, { error: 'seulement le destinataire peut répondre' });
    const accepted = respondFriendRequest(db, b.requestId, !!b.accept);
    if (accepted) {
      const otherId = b.accept ? reqRow.from_id : reqRow.to_id;
      const other = get(db, 'SELECT id, display_name AS dn FROM users WHERE id = ?', [otherId]);
      const meRow = get(db, 'SELECT id, display_name AS dn FROM users WHERE id = ?', [me.id]);
      if (other) notify(db, other.id, 'friend_accepted', (meRow && meRow.dn) + ' est votre ami', (meRow && meRow.dn) + ' est votre ami');
      if (other) notify(db, me.id, 'friend_accepted', other.dn + ' est votre ami', other.dn + ' est votre ami');
    }
    return sendJson(res, 200, { ok: true, accepted });
  }
  if (pathname === '/api/friends/remove' && req.method === 'DELETE') {
    const b = await readBody(req);
    removeFriend(db, me.id, b.userId);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/friends/block' && req.method === 'POST') {
    const b = await readBody(req);
    blockUser(db, me.id, b.userId);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/friends/unblock' && req.method === 'DELETE') {
    const b = await readBody(req);
    unblockUser(db, me.id, b.userId);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/friends/blocks' && req.method === 'GET') {
    return sendJson(res, 200, { blocks: listBlocks(db, me.id) });
  }
  if (pathname === '/api/chat/message' && req.method === 'POST') {
    const b = await readBody(req);
    sendChatMessage(db, { fromId: me.id, room: b.room, to: b.to, text: b.text });
    if (!b.room && b.to && b.to !== me.id) {
      const t = get(db, 'SELECT * FROM users WHERE id = ?', [b.to]);
      if (t) notify(db, t.id, 'message', 'Nouveau message privé', (get(db, 'SELECT display_name FROM users WHERE id = ?', [me.id])?.display_name || me.id) + ' : ' + String(b.text).slice(0, 200), { from: me.id });
    }
    return sendJson(res, 201, { ok: true });
  }
  let m = /^\/api\/chat\/room\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'GET') {
    return sendJson(res, 200, { messages: listRoomMessages(db, m[1], pageOpts(queryParams(req))) });
  }
  m = /^\/api\/chat\/with\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'GET') {
    return sendJson(res, 200, { messages: listPrivateMessages(db, me.id, m[1], pageOpts(queryParams(req))) });
  }
  if (pathname === '/api/users/search' && req.method === 'GET') {
    const q = queryParams(req).get('q') || '';
    return sendJson(res, 200, { users: searchUsers(db, q) });
  }
  if (pathname === '/api/avatars/mine' && req.method === 'GET') {
    const ids = all(db, 'SELECT avatar_id FROM user_avatars WHERE user_id = ? ORDER BY avatar_id', [me.id]).map((r) => r.avatar_id);
    return sendJson(res, 200, { avatars: ids });
  }
  if (pathname === '/api/notifications' && req.method === 'GET') {
    const q = queryParams(req);
    const unreadOnly = q.get('unread') === '1';
    return sendJson(res, 200, { notifications: listNotifications(db, me.id, { unreadOnly }) });
  }
  m = /^\/api\/notifications\/([^/]+)\/read$/.exec(pathname);
  if (m && req.method === 'POST') {
    markNotificationRead(db, m[1], me.id);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/notifications/read-all' && req.method === 'POST') {
    markAllNotificationsRead(db, me.id);
    return sendJson(res, 200, { ok: true });
  }
  m = /^\/api\/notifications\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'DELETE') {
    deleteNotification(db, m[1], me.id);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/shop' && req.method === 'GET') {
    return sendJson(res, 200, { items: SHOP_ITEMS });
  }
  if (pathname === '/api/shop/purchase' && req.method === 'POST') {
    const b = await readBody(req);
    const { item, wallet } = purchaseItem(db, me.id, b.itemId);
    return sendJson(res, 201, { item, wallet });
  }
  if (pathname === '/api/inventory' && req.method === 'GET') {
    return sendJson(res, 200, { items: getInventory(db, me.id).map((r) => r.item_id) });
  }
  if (pathname === '/api/wallet' && req.method === 'GET') {
    return sendJson(res, 200, getWallet(db, me.id));
  }
  if (pathname === '/api/transactions' && req.method === 'GET') {
    return sendJson(res, 200, { transactions: getTransactions(db, me.id) });
  }
  if (pathname === '/api/vip/subscribe' && req.method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, subscribeVip(db, me.id, b.plan));
  }
  if (pathname === '/api/vip' && req.method === 'GET') {
    return sendJson(res, 200, getVipStatus(db, me.id));
  }
  return sendJson(res, 404, { error: 'route inconnue' });
}

export function startBackendServer(options = {}) {
  const db = options.db || openDatabase(options.dbPath || process.env.DB_PATH || undefined);
  const port = options.port || Number(process.env.PORT_BACKEND || 8081);
  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return sendJson(res, 400, { error: 'URL invalide' }); }
    Promise.resolve(handle(db, req, res, url.pathname)).catch((e) => {
      if (!res.headersSent) sendJson(res, 500, { error: e.message });
      else res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(port, () => resolve(server));
  });
}
