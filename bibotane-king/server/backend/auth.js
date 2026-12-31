// Authentification : register, login, logout, sessions.
// Le mot de passe est haché avec scrypt (jamais stocké en clair).

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { run, get } from './db.js';

const KEYLEN = 64;

function hashPassword(password, salt) {
  return scryptSync(password, salt, KEYLEN).toString('hex');
}

function verifyPassword(password, salt, expectedHex) {
  const derived = scryptSync(password, salt, KEYLEN);
  const a = Buffer.from(derived);
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function newId(prefix = 'u') {
  return prefix + '_' + randomBytes(16).toString('hex');
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  run(db, 'INSERT INTO sessions (token, user_id) VALUES (?, ?)', [token, userId]);
  return token;
}

export function validateSession(db, token) {
  if (!token) return null;
  return get(db, 'SELECT user_id FROM sessions WHERE token = ?', [token])?.user_id || null;
}

export function destroySession(db, token) {
  run(db, 'DELETE FROM sessions WHERE token = ?', [token]);
}

export function authenticateToken(db, token) {
  if (!token) return null;
  const userId = validateSession(db, token);
  if (!userId) return null;
  return get(db, 'SELECT * FROM users WHERE id = ?', [userId]) || null;
}

export function registerUser(db, { username, password, displayName }) {
  if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(username || '')) {
    throw new Error('username invalide (3-20 caractères alphanumériques, _ . -)');
  }
  if (typeof password !== 'string' || password.length < 6) {
    throw new Error('password trop court (min 6 caractères)');
  }
  if (get(db, 'SELECT id FROM users WHERE username = ?', [username])) {
    throw new Error('username déjà utilisé');
  }
  const salt = randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);
  const id = newId();
  run(db, 'INSERT INTO users (id, username, display_name, avatar, password_hash, salt) VALUES (?, ?, ?, ?, ?, ?)', [
    id, username, displayName || username, '', passwordHash, salt,
  ]);
  // Profil initial (0 XP) et wallet de bienvenue (1000 pièces, 100 diamants).
  run(db, 'INSERT INTO profiles (user_id) VALUES (?)', [id]);
  run(db, 'INSERT INTO wallets (user_id, coins, diamonds) VALUES (?, 1000, 100)', [id]);
  // Assets de départ : avatar actif + 2 avatars possédés, cadre classique.
  run(db, 'UPDATE users SET avatar = ? WHERE id = ?', ['av-1', id]);
  for (const av of ['av-1', 'av-2', 'av-3', 'av-4']) {
    run(db, 'INSERT OR IGNORE INTO user_avatars (user_id, avatar_id) VALUES (?, ?)', [id, av]);
  }
  run(db, 'INSERT OR IGNORE INTO user_frames (user_id, frame_id) VALUES (?, ?)', [id, 'frame-classic']);
  return get(db, 'SELECT * FROM users WHERE id = ?', [id]);
}

export function loginUser(db, { username, password }) {
  const user = get(db, 'SELECT * FROM users WHERE username = ?', [username]);
  if (!user || !verifyPassword(password, user.salt, user.password_hash)) {
    throw new Error('identifiants invalides');
  }
  return user;
}

export function extractBearer(req) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer (.+)$/.exec(h);
  return m ? m[1] : null;
}
