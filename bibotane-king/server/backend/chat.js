// Chat : messages privés (1:1, entre amis) et messages de salon (room).
// - Messages privés : les deux utilisateurs doivent être amis.
// - Pagination (limit/offset) et anti-spam (max 5 messages / minute / utilisateur).

import { get, run, all } from './db.js';
import { isBlocked, isFriend } from './friends.js';

const MAX_TEXT = 500;
export const MAX_CHAT_SPAM = 5;
const DEFAULT_PAGE = 50;

export function sendChatMessage(db, { fromId, room, to, text }) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('texte requis');
  }
  if (text.length > MAX_TEXT) throw new Error('texte trop long (max ' + MAX_TEXT + ' caractères)');
  if (!get(db, 'SELECT id FROM users WHERE id = ?', [fromId])) throw new Error('expéditeur inconnu');
  // Anti-spam : plafond de messages par utilisateur sur la dernière minute.
  const spam = get(db, 'SELECT COUNT(*) AS c FROM chat_messages WHERE from_id = ? AND created_at >= datetime(\'now\', \'-60 seconds\')', [fromId])?.c || 0;
  if (spam >= MAX_CHAT_SPAM) throw new Error('anti-spam : trop de messages (max ' + MAX_CHAT_SPAM + '/minute)');
  if (room !== undefined && room !== null) {
    // Message de salon : les participants n'ont pas besoin d'être amis.
    run(db, 'INSERT INTO chat_messages (room, from_id, to_id, text) VALUES (?, ?, NULL, ?)', [room, fromId, text]);
    return;
  }
  if (!to) throw new Error('destinataire requis pour un message privé');
  if (to === fromId) throw new Error('impossible d\'envoyer un message à soi-même');
  if (!get(db, 'SELECT id FROM users WHERE id = ?', [to])) throw new Error('destinataire inconnu');
  if (isBlocked(db, fromId, to) || isBlocked(db, to, fromId)) {
    throw new Error('blocage entre les deux utilisateurs');
  }
  if (!isFriend(db, fromId, to)) throw new Error('les utilisateurs ne sont pas amis');
  run(db, 'INSERT INTO chat_messages (room, from_id, to_id, text) VALUES (NULL, ?, ?, ?)', [fromId, to, text]);
  return;
}

export function listRoomMessages(db, room, opts = {}) {
  const limit = Math.min(Math.max(1, Number(opts.limit) || DEFAULT_PAGE), 100);
  const offset = Math.max(0, Number(opts.offset) || 0);
  return all(db, 'SELECT * FROM chat_messages WHERE room = ? ORDER BY id LIMIT ? OFFSET ?', [room, limit, offset]);
}

export function listPrivateMessages(db, userId, otherId, opts = {}) {
  const limit = Math.min(Math.max(1, Number(opts.limit) || DEFAULT_PAGE), 100);
  const offset = Math.max(0, Number(opts.offset) || 0);
  return all(db, `SELECT * FROM chat_messages WHERE room IS NULL AND (
      (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) ORDER BY id LIMIT ? OFFSET ?`,
    [userId, otherId, otherId, userId, limit, offset]);
}
