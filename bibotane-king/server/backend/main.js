// Point d'entrée du backend (base SQLite + serveur HTTP /api).
// Base par défaut : bibotane-king/server/backend/bibotane-backend.db
// (override avec la variable d'environnement DB_PATH).
import { openDatabase } from './db.js';
import { startBackendServer } from './server.js';

const db = openDatabase();
startBackendServer({ db }).then((server) => {
  console.log('Backend BIBOTANE KING en écoute sur le port ' + server.address().port);
});
