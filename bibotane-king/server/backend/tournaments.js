// Tournois : structure de données minimale (création, listing, consultation).

import { get, run, all } from './db.js';
import { newId } from './auth.js';

export function createTournament(db, { name, maxPlayers }) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 40) {
    throw new Error('nom invalide (2-40 caractères)');
  }
  if (maxPlayers === undefined || maxPlayers < 2 || maxPlayers > 16) {
    throw new Error('maxPlayers invalide (2-16)');
  }
  const id = newId('t');
  run(db, 'INSERT INTO tournaments (id, name, max_players) VALUES (?, ?, ?)', [id, name.trim(), maxPlayers]);
  return getTournament(db, id);
}

export function listTournaments(db) {
  return all(db, 'SELECT * FROM tournaments ORDER BY created_at');
}

export function getTournament(db, id) {
  return get(db, 'SELECT * FROM tournaments WHERE id = ?', [id]);
}
