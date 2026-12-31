// Configuration de l'application BIBOTANE KING.
// Le domaine vlo.kingom.ggff.net est le point de contact entre le VPS et
// l'application : il héberge le serveur de signalling WebSocket (API) et
// les fichiers statiques du build.

export const API_BASE = 'https://vlo.kingom.ggff.net';
export const API_WS_PATH = '/ws';

// Serveurs STUN publics pour la traversée de NAT (fonctionnement audio
// WebRTC entre joueurs situés dans des pays/régions différents).
export const STUN_SERVERS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun2.l.google.com:19302',
  'stun:stun.stunprotocol.org:3478',
];
