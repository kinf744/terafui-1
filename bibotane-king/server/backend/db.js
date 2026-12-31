// Persistance du backend BIBOTANE KING (base SQLite intégrée à Node).
// Pas de dépendance externe : node:sqlite est disponible dans Node >= 22.5.
// La base est créée si elle n'existe pas et le schéma est appliqué (idempotent).

import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_DB_PATH = path.join(__dirname, 'bibotane-backend.db');

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  xp INTEGER NOT NULL DEFAULT 0,
  games_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  history TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS friend_requests (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL REFERENCES users(id),
  to_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS friendships (
  user_a TEXT NOT NULL REFERENCES users(id),
  user_b TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (user_a, user_b)
);

CREATE TABLE IF NOT EXISTS blocks (
  user_id TEXT NOT NULL REFERENCES users(id),
  target_id TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (user_id, target_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room TEXT,
  from_id TEXT NOT NULL REFERENCES users(id),
  to_id TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coins INTEGER NOT NULL DEFAULT 1000,
  diamonds INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_id)
);

CREATE TABLE IF NOT EXISTS shop_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  price_coins INTEGER NOT NULL DEFAULT 0,
  price_diamonds INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vip_subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  renews_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  max_players INTEGER NOT NULL DEFAULT 8,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- LOT 4 : avatars, cadres de profil, badges, notifications, bio, dernière activité.
CREATE TABLE IF NOT EXISTS avatars (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'free',
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS user_avatars (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  avatar_id TEXT NOT NULL REFERENCES avatars(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, avatar_id)
);

CREATE TABLE IF NOT EXISTS frames (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_frames (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  frame_id TEXT NOT NULL REFERENCES frames(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, frame_id)
);

CREATE TABLE IF NOT EXISTS badges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS user_badges (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id TEXT NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function openDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  const db = new DatabaseSync(dbPath);
  migrateDatabase(db);
  return db;
}

// Migration idempotente : ajoute les colonnes manquantes aux tables existantes
// et seede le catalogue statique (avatars, cadres, badges).
export function migrateDatabase(db) {
  db.exec(SCHEMA_SQL);
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('bio')) db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('last_seen')) db.exec('ALTER TABLE users ADD COLUMN last_seen TEXT');
  if (!cols.includes('avatar_frame')) db.exec('ALTER TABLE users ADD COLUMN avatar_frame TEXT');
  seedCatalog(db);
  return db;
}

export function run(db, sql, params = []) {
  return db.prepare(sql).run(...params);
}

export function get(db, sql, params = []) {
  return db.prepare(sql).get(...params);
}

export function all(db, sql, params = []) {
  return db.prepare(sql).all(...params);
}

// Catalogue statique de la LOT 4 (avatars, cadres, badges).
export function seedCatalog(db) {
  const avatars = [
    ['av-1', 'Avatar Ludo 1', 'free', 'Avatar de départ'],
    ['av-2', 'Avatar Ludo 2', 'free', 'Avatar de départ'],
    ['av-3', 'Avatar Ludo 3', 'free', 'Avatar déblocable'],
    ['av-4', 'Avatar Ludo 4', 'free', 'Avatar déblocable'],
    ['av-p1', 'Avatar Premium 1', 'premium', 'Avatar premium'],
    ['av-p2', 'Avatar Premium 2', 'premium', 'Avatar premium'],
  ];
  for (const a of avatars) {
    run(db, 'INSERT OR IGNORE INTO avatars (id, name, kind, description) VALUES (?, ?, ?, ?)', a);
  }
  const frames = [['frame-classic', 'Cadre classique'], ['frame-neon', 'Cadre néon']];
  for (const f of frames) {
    run(db, 'INSERT OR IGNORE INTO frames (id, name) VALUES (?, ?)', f);
  }
  const badges = [
    ['bienvenue', 'Bienvenue', 'Créé le compte'],
    ['victoire', 'Première victoire', 'Gagner sa première partie'],
    ['xp-250', 'XP 250', 'Atteindre 250 XP'],
    ['serie-3', 'Série de 3', '3 victoires d’affilée'],
  ];
  for (const b of badges) {
    run(db, 'INSERT OR IGNORE INTO badges (id, name, description) VALUES (?, ?, ?)', b);
  }
}
