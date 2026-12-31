// Serveur HTTP du backend BIBOTANE KING (comptes, profils, amis, chat,
// économie, VIP, tournois). Routes REST JSON sous /api/*.

import http from 'node:http';
import { get, openDatabase } from './db.js';
import { extractBearer, authenticateToken, destroySession, createSession, registerUser, loginUser } from './auth.js';
import { getProfile, updateProfile, recordGameResult } from './profiles.js';
import { sendFriendRequest, respondFriendRequest, listFriends, getFriendRequests, removeFriend, blockUser, unblockUser } from './friends.js';
import { sendChatMessage, listRoomMessages, listPrivateMessages } from './chat.js';
import { getWallet, getInventory, getTransactions, purchaseItem, subscribeVip, getVipStatus, SHOP_ITEMS } from './economy.js';
import { createTournament, listTournaments } from './tournaments.js';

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

async function handle(db, req, res, pathname) {
  if (pathname === '/api/register' && req.method === 'POST') {
    try {
      const b = await readBody(req);
      const user = registerUser(db, b);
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
  const authz = requireAuth(db, req);
  if (authz.error) return sendJson(res, authz.error.status, { error: authz.error.message });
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
    recordGameResult(db, me.id, b.result);
    return sendJson(res, 200, getProfile(db, me.id));
  }
  if (pathname === '/api/profile' && req.method === 'PUT') {
    const b = await readBody(req);
    return sendJson(res, 200, updateProfile(db, me.id, b));
  }
  if (pathname === '/api/friends' && req.method === 'GET') {
    return sendJson(res, 200, friendsList(db, me.id));
  }
  if (pathname === '/api/friends/request' && req.method === 'POST') {
    const b = await readBody(req);
    const requestId = sendFriendRequest(db, me.id, b.userId);
    return sendJson(res, 201, { requestId });
  }
  if (pathname === '/api/friends/respond' && req.method === 'POST') {
    const b = await readBody(req);
    const reqRow = get(db, 'SELECT * FROM friend_requests WHERE id = ?', [b.requestId]);
    if (!reqRow || reqRow.status !== 'pending') throw new Error('demande introuvable ou déjà répondue');
    if (reqRow.to_id !== me.id) return sendJson(res, 403, { error: 'seulement le destinataire peut répondre' });
    const accepted = respondFriendRequest(db, b.requestId, !!b.accept);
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
  if (pathname === '/api/chat/message' && req.method === 'POST') {
    const b = await readBody(req);
    sendChatMessage(db, { fromId: me.id, room: b.room, to: b.to, text: b.text });
    return sendJson(res, 201, { ok: true });
  }
  let m = /^\/api\/chat\/room\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'GET') {
    return sendJson(res, 200, { messages: listRoomMessages(db, m[1]) });
  }
  m = /^\/api\/chat\/with\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'GET') {
    return sendJson(res, 200, { messages: listPrivateMessages(db, me.id, m[1]) });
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
