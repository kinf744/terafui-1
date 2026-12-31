// Amis : demandes d'ami, acceptations, suppression, blocages.

import { get, run, all } from './db.js';

function isFriend(db, a, b) {
  return !!get(db, 'SELECT 1 FROM friendships WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)',
    [a, b, b, a]);
}

export function isBlocked(db, userId, targetId) {
  return !!get(db, 'SELECT 1 FROM blocks WHERE user_id = ? AND target_id = ?', [userId, targetId])
    || !!get(db, 'SELECT 1 FROM blocks WHERE user_id = ? AND target_id = ?', [targetId, userId]);
}

export function sendFriendRequest(db, fromId, toId) {
  if (fromId === toId) throw new Error('impossible d\'ajouter soi-même');
  if (!get(db, 'SELECT id FROM users WHERE id = ?', [toId])) throw new Error('utilisateur inconnu');
  if (isFriend(db, fromId, toId)) throw new Error('déjà amis');
  if (isBlocked(db, fromId, toId) || isBlocked(db, toId, fromId)) throw new Error('blocage');
  const pending = all(db, 'SELECT * FROM friend_requests WHERE status = ? AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))',
    ['pending', fromId, toId, toId, fromId]);
  if (pending.length > 0) throw new Error('demande déjà en cours');
  const id = 'fr_' + Math.random().toString(36).slice(2, 12);
  run(db, 'INSERT INTO friend_requests (id, from_id, to_id) VALUES (?, ?, ?)', [id, fromId, toId]);
  return id;
}

export function respondFriendRequest(db, requestId, accept) {
  const req = get(db, 'SELECT * FROM friend_requests WHERE id = ?', [requestId]);
  if (!req || req.status !== 'pending') throw new Error('demande introuvable');
  if (!accept) {
    run(db, 'UPDATE friend_requests SET status = ? WHERE id = ?', ['declined', requestId]);
    return false;
  }
  run(db, 'UPDATE friend_requests SET status = ? WHERE id = ?', ['accepted', requestId]);
  const a = req.from_id;
  const b = req.to_id;
  run(db, 'INSERT OR IGNORE INTO friendships (user_a, user_b) VALUES (?, ?)', [a, b]);
  run(db, 'INSERT OR IGNORE INTO friendships (user_a, user_b) VALUES (?, ?)', [b, a]);
  return true;
}

export function getFriendRequests(db, userId) {
  return all(db, 'SELECT * FROM friend_requests WHERE to_id = ? AND status = ? ORDER BY created_at', [userId, 'pending']);
}

export function listFriends(db, userId) {
  const ids = new Set();
  for (const f of all(db, 'SELECT * FROM friendships WHERE user_a = ? OR user_b = ?', [userId, userId])) {
    ids.add(f.user_a === userId ? f.user_b : f.user_a);
  }
  return [...ids];
}

export function removeFriend(db, userId, otherId) {
  if (!isFriend(db, userId, otherId)) throw new Error('pas amis');
  run(db, 'DELETE FROM friendships WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)', [userId, otherId, otherId, userId]);
  return true;
}

export function blockUser(db, userId, targetId) {
  if (userId === targetId) throw new Error('impossible de se bloquer');
  run(db, 'INSERT OR IGNORE INTO blocks (user_id, target_id) VALUES (?, ?)', [userId, targetId]);
  return true;
}

export function unblockUser(db, userId, targetId) {
  run(db, 'DELETE FROM blocks WHERE user_id = ? AND target_id = ?', [userId, targetId]);
  return true;
}
