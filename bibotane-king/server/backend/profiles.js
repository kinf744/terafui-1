// Profils utilisateurs : XP, niveau, statistiques, historique des parties,
// bio, statut de présence, avatars/cadres possédés, badges.

import { get, run, all } from './db.js';
import { getVipStatus } from './economy.js';

// Niveau dérivé de l'XP (simple courbe quadratique) : n = 1 + floor(sqrt(xp/100)).
export function levelForXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1);
}

export function isOnline(db, userId) {
  return !!get(db, 'SELECT 1 FROM sessions WHERE user_id = ?', [userId]);
}

export function touchUser(db, userId) {
  run(db, "UPDATE users SET last_seen = ? WHERE id = ?", [new Date().toISOString(), userId]);
}

export function getProfile(db, userId) {
  const user = get(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  const p = get(db, 'SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (!p) return null;
  return buildProfileView(db, user, p);
}

// Vue publique d'un profil : jamais de hash/sel du mot de passe, pas de token.
export function getPublicProfile(db, userId) {
  const user = get(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  const p = get(db, 'SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (!p) return null;
  const v = buildProfileView(db, user, p);
  delete v.passwordHash;
  delete v.salt;
  return v;
}

function safeParse(s) {
  try { return JSON.parse(s || '[]'); } catch { return []; }
}

function bestWinStreak(history) {
  let best = 0;
  let cur = 0;
  for (const h of history) {
    if (h && h.result === 'win') { cur += 1; if (cur > best) best = cur; }
    else cur = 0;
  }
  return best;
}

function avatarFrameOf(db, userId) {
  const u = get(db, 'SELECT avatar_frame FROM users WHERE id = ?', [userId]);
  if (u && u.avatar_frame) return u.avatar_frame;
  const row = get(db, 'SELECT frame_id FROM user_frames WHERE user_id = ? ORDER BY rowid LIMIT 1', [userId]);
  return row ? row.frame_id : null;
}

function ownedAvatars(db, userId) {
  return all(db, 'SELECT avatar_id FROM user_avatars WHERE user_id = ? ORDER BY avatar_id', [userId]).map((r) => r.avatar_id);
}

function ownedFrames(db, userId) {
  return all(db, 'SELECT frame_id FROM user_frames WHERE user_id = ? ORDER BY frame_id', [userId]).map((r) => r.frame_id);
}

function badgesOf(db, userId) {
  return all(db, 'SELECT b.id, b.name, b.description FROM user_badges ub JOIN badges b ON b.id = ub.badge_id WHERE ub.user_id = ? ORDER BY b.id', [userId]);
}

function buildProfileView(db, user, p) {
  let history = [];
  try { history = JSON.parse(p.history || '[]'); } catch { history = []; }
  const games = p.games_played;
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    bio: user.bio || '',
    avatar: user.avatar || null,
    avatarFrame: avatarFrameOf(db, user.id),
    ownedFrames: ownedFrames(db, user.id),
    level: levelForXp(p.xp),
    xp: p.xp,
    gamesPlayed: games,
    wins: p.wins,
    losses: p.losses,
    winRate: games > 0 ? p.wins / games : 0,
    bestWinStreak: bestWinStreak(history),
    history,
    online: isOnline(db, user.id),
    lastSeen: user.last_seen || null,
    createdAt: user.created_at,
    badges: badgesOf(db, user.id),
    ownedAvatars: ownedAvatars(db, user.id),
  };
}

export function updateProfile(db, userId, { displayName, bio, avatar, avatarFrame } = {}) {
  if (displayName !== undefined) {
    if (typeof displayName !== 'string' || displayName.length < 1 || displayName.length > 32) {
      throw new Error('displayName invalide (1-32 caractères)');
    }
    run(db, 'UPDATE users SET display_name = ? WHERE id = ?', [displayName, userId]);
  }
  if (bio !== undefined) {
    if (typeof bio !== 'string' || bio.length > 200) {
      throw new Error('bio invalide (max 200 caractères)');
    }
    run(db, 'UPDATE users SET bio = ? WHERE id = ?', [bio, userId]);
  }
  if (avatar !== undefined) {
    const av = get(db, 'SELECT * FROM avatars WHERE id = ?', [avatar]);
    if (!av) throw new Error('avatar inconnu');
    const owned = get(db, 'SELECT 1 FROM user_avatars WHERE user_id = ? AND avatar_id = ?', [userId, avatar]);
    if (!owned) {
      // Avatar premium : réservé aux abonnés VIP.
      const vip = getVipStatus(db, userId);
      if (!vip || !vip.vip || av.kind !== 'premium') throw new Error('avatar non possédé');
    }
    run(db, 'UPDATE users SET avatar = ? WHERE id = ?', [avatar, userId]);
  }
  if (avatarFrame !== undefined) {
    const fr = get(db, 'SELECT 1 FROM frames WHERE id = ?', [avatarFrame]);
    if (!fr) throw new Error('cadre inconnu');
    const owned = get(db, 'SELECT 1 FROM user_frames WHERE user_id = ? AND frame_id = ?', [userId, avatarFrame]);
    if (!owned) throw new Error('cadre non possédé');
    run(db, 'UPDATE users SET avatar_frame = ? WHERE id = ?', [avatarFrame, userId]);
  }
  return getProfile(db, userId);
}

export function updateUsername(db, userId, username) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_.-]{3,20}$/.test(username)) {
    throw new Error('username invalide (3-20 caractères alphanumériques, _ . -)');
  }
  if (get(db, 'SELECT id FROM users WHERE username = ?', [username])) {
    throw new Error('username déjà utilisé');
  }
  run(db, 'UPDATE users SET username = ? WHERE id = ?', [username, userId]);
  return getProfile(db, userId);
}

// Enregistre le résultat d'une partie et ajuste XP/statistiques.
// xpWin = 50, xpLoss = 0.
export function recordGameResult(db, userId, result) {
  const p = get(db, 'SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (!p) throw new Error('profil introuvable');
  let xp = p.xp;
  let wins = p.wins;
  let losses = p.losses;
  let games = p.games_played + 1;
  if (result === 'win') { wins += 1; xp += 50; }
  else { losses += 1; }
  const history = safeParse(p.history);
  history.push({ result, xp: result === 'win' ? 50 : 0, at: new Date().toISOString() });
  if (history.length > 50) history = history.slice(-50);
  run(db, 'UPDATE profiles SET xp = ?, games_played = ?, wins = ?, losses = ?, history = ? WHERE user_id = ?',
    [xp, games, wins, losses, JSON.stringify(history), userId]);
  checkBadges(db, userId);
}

// Attribue les badges dont les conditions sont remplies.
export function checkBadges(db, userId) {
  const p = get(db, 'SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (!p) return [];
  const history = safeParse(p.history);
  const badgeIds = new Set(all(db, 'SELECT badge_id FROM user_badges WHERE user_id = ?', [userId]).map((r) => r.badge_id));
  const conditions = [
    ['bienvenue', true],
    ['victoire', p.wins >= 1],
    ['xp-250', p.xp >= 250],
    ['serie-3', bestWinStreak(history) >= 3],
  ];
  for (const [id, ok] of conditions) {
    if (ok && !badgeIds.has(id)) {
      run(db, 'INSERT OR IGNORE INTO user_badges (user_id, badge_id) VALUES (?, ?)', [userId, id]);
      badgeIds.add(id);
    }
  }
  return all(db, 'SELECT b.id, b.name FROM user_badges ub JOIN badges b ON b.id = ub.badge_id WHERE ub.user_id = ? ORDER BY b.id', [userId]);
}
