// Profils utilisateurs : XP, niveau, statistiques, historique des parties.

import { get, run, all } from './db.js';

// Niveau dérivé de l'XP (simple courbe quadratique) : n = 1 + floor(sqrt(xp/100)).
export function levelForXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1);
}

export function getProfile(db, userId) {
  const user = get(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  const p = get(db, 'SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (!p) return null;
  let history = [];
  try { history = JSON.parse(p.history || '[]'); } catch { history = []; }
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    avatar: user.avatar,
    level: levelForXp(p.xp),
    xp: p.xp,
    gamesPlayed: p.games_played,
    wins: p.wins,
    losses: p.losses,
    winRate: p.games_played > 0 ? p.wins / p.games_played : 0,
    history,
  };
}

export function updateProfile(db, userId, { displayName, avatar } = {}) {
  if (displayName !== undefined) {
    if (typeof displayName !== 'string' || displayName.length > 32) {
      throw new Error('displayName invalide (max 32 caractères)');
    }
    run(db, 'UPDATE users SET display_name = ? WHERE id = ?', [displayName, userId]);
  }
  if (avatar !== undefined) {
    if (typeof avatar !== 'string' || avatar.length > 128) {
      throw new Error('avatar invalide (max 128 caractères)');
    }
    run(db, 'UPDATE users SET avatar = ? WHERE id = ?', [avatar, userId]);
  }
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
}

function safeParse(s) {
  try { return JSON.parse(s || '[]'); } catch { return []; }
}
