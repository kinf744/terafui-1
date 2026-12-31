// Chat : messages privés (1:1) et messages de salon (room).

import { get, run, all } from './db.js';
import { isBlocked } from './friends.js';

const MAX_TEXT = 500;

export function sendChatMessage(db, { fromId, room, to, text }) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('texte requis');
  }
  if (text.length > MAX_TEXT) throw new Error('texte trop long (max ' + MAX_TEXT + ' caractères)');
  if (!get(db, 'SELECT id FROM users WHERE id = ?', [fromId])) throw new Error('expéditeur inconnu');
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
  run(db, 'INSERT INTO chat_messages (room, from_id, to_id, text) VALUES (NULL, ?, ?, ?)', [fromId, to, text]);
  return;
}

export function listRoomMessages(db, room) {
  return all(db, 'SELECT * FROM chat_messages WHERE room = ? ORDER BY id', [room]);
}

export function listPrivateMessages(db, userId, otherId) {
  return all(db, `SELECT * FROM chat_messages WHERE room IS NULL AND (
      (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) ORDER BY id`,
    [userId, otherId, otherId, userId]);
}
