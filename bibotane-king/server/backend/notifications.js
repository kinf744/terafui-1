// Notifications : persistance en base, isolation par utilisateur,
// lecture (unread), marquer lu, suppression.

import { get, run, all } from './db.js';

export function createNotification(db, userId, { type, title, body, data }) {
  if (!get(db, 'SELECT id FROM users WHERE id = ?', [userId])) throw new Error('utilisateur inconnu');
  const id = 'ntf_' + Math.random().toString(36).slice(2, 12);
  run(db, 'INSERT INTO notifications (id, user_id, type, title, body, data) VALUES (?, ?, ?, ?, ?, ?)',
    [id, userId, type || 'info', title || '', body || '', JSON.stringify(data || {})]);
  return id;
}

export function listNotifications(db, userId, opts = {}) {
  const limit = Math.min(Math.max(1, Number(opts.limit) || 50), 100);
  const offset = Math.max(0, Number(opts.offset) || 0);
  let rows = all(db, 'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC', [userId]);
  if (opts.unreadOnly) rows = rows.filter((r) => !r.read);
  return rows.slice(offset, offset + limit);
}

export function getUnreadCount(db, userId) {
  const row = get(db, 'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0', [userId]);
  return row ? row.c : 0;
}

export function markNotificationRead(db, notificationId, userId) {
  const n = get(db, 'SELECT * FROM notifications WHERE id = ?', [notificationId]);
  if (!n || n.user_id !== userId) throw new Error('notification introuvable');
  run(db, 'UPDATE notifications SET read = 1 WHERE id = ?', [notificationId]);
  return true;
}

export function markAllNotificationsRead(db, userId) {
  run(db, 'UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0', [userId]);
  return true;
}

export function deleteNotification(db, notificationId, userId) {
  const n = get(db, 'SELECT * FROM notifications WHERE id = ?', [notificationId]);
  if (!n || n.user_id !== userId) throw new Error('notification introuvable');
  run(db, 'DELETE FROM notifications WHERE id = ?', [notificationId]);
  return true;
}
