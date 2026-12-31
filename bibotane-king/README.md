# BIBOTANE KING

Application web de jeux de ludo (type Ludo King), jouable **seul** (contre l'IA) ou **avec d'autres joueurs situés dans des pays/régions différents**.

## Fonctionnalités

- **Interface moderne** : menu, salon et partie stylés (thème sombre,
  glassmorphism, animations de transition).
- **Mode solo** : 1 humain + 3 joueurs IA (mouvements IA par `chooseMove`).
- **Modes locaux** : 2, 3 ou 4 joueurs sur le même appareil (pass-and-play,
  chaque joueur contrôle la couleur de son index).
- **Mode multi** : création/rejoindre un salon (code à 4 lettres) ; le salon
  supporte jusqu'à 4 joueurs (couleurs rouge, vert, jaune, bleu). Les états
  de partie sont synchronisés via le serveur de signaling (message `state`).
- **Communication audio** : activation du micro par joueur (bouton « Micro »
  dans le salon et pendant la partie) ; les échanges audio se font
  peer-to-peer via WebRTC (mesh de paires) avec un serveur STUN
  public. Un pair de joueurs est relié dès que **les deux** joueurs de la
  paire ont activé leur micro (initiative de l'offre depuis le joueur de
  l'id le plus petit). Le micro est diffusé via `getUserMedia` et les SDP/ICE
  sont relayés par le serveur de signaling.
- **Application Android** : le projet est enveloppé avec [Capacitor](https://capacitorjs.com/) ; la plateforme Android est générée dans `bibotane-king/android` et le workflow CI assemble un APK (`app-debug.apk`).
- **Domaine `vlo.kingom.ggff.net`** : point de contact entre le VPS et
  l'application. Le client se connecte au serveur de signaling sur
  `wss://vlo.kingom.ggff.net/ws` et le serveur sert aussi les fichiers du
  build (statique).

## Architecture

```
bibotane-king/
├── index.html                 # UI (menu, salon, plateau)
├── vite.config.js
├── package.json
├── src/
│   ├── main.js                # point d'entrée
│   ├── net/client.js          # client WebSocket (signaling)
│   ├── net/config.js          # base URL du domaine, STUN
│   ├── engine/                # moteur Ludo (vendored, MIT — terminal-ludo)
│   ├── ludo/driver.js         # logique de tours (dé, choix, 6 streak…)
│   ├── voice/voiceManager.js  # WebRTC mesh (STUN, mic)
│   └── ui/app.js              # menu, salon, rendu plateau, contrôles
└── server/
    └── signaling-server.js   # serveur WS (/ws) + statique (dist/)
```

Le moteur Ludo est basé sur l'implémentation open source
[terminal-ludo](https://github.com/rohan4naik/CLI-Ludo) (MIT), convertie en ESM.

## Domaine et déploiement (VPS)

Le domaine `vlo.kingom.ggff.net` pointe déjà vers l'IP du VPS
(204.152.219.23). Sur le VPS :

1. Lancer le serveur de signaling (`node bibotane-king/server/signaling-server.js`)
   avec `ROOT` pointant vers le dossier `dist` après build.
2. Exposer le WebSocket sur `/ws` et servir les fichiers statiques :

```nginx
server {
  listen 443 ssl;
  server_name vlo.kingom.ggff.net;
  # ssl_certificate / ssl_certificate_key ...;

  location /ws {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
  }

  location /api {
    proxy_pass http://127.0.0.1:8081;
  }

  location / {
    proxy_pass http://127.0.0.1:8080;
  }
}
```

Le client utilise `API_BASE = 'https://vlo.kingom.ggff.net'` et le chemin
`/ws` (voir `src/net/config.js`). L'API REST du backend est aussi exposée
sur le domaine (`https://vlo.kingom.ggff.net/api`), y compris dans
`src/ui/social.js` (override possible via `window.BIBOTANE_API_BASE`).

## Backend (comptes, profils, amis, chat, économie, VIP, tournois)

Un second serveur HTTP (port `PORT_BACKEND`, défaut 8081) expose une API
REST sous `/api/*`, sur une base SQLite persistante
(`node:sqlite`, intégré à Node ≥ 22.5 ; aucune dépendance ajoutée).

Démarrage :

```bash
node bibotane-king/server/backend/main.js
```

Base par défaut : `bibotane-king/server/backend/bibotane-backend.db`
(override avec `DB_PATH`).

Endpoints clés :

- Auth : `POST /api/register`, `POST /api/login`, `POST /api/logout`
  (session par Bearer token).
- Profil : `GET /api/me`, `PUT /api/profile`,
  `POST /api/profile/result` (enregistre un résultat de partie : +50 XP
  pour une victoire, ajustement des statistiques).
- Amis : `GET /api/friends`, `POST /api/friends/request`,
  `POST /api/friends/respond`, `DELETE /api/friends/remove`,
  `POST /api/friends/block`, `DELETE /api/friends/unblock`.
- Chat : `POST /api/chat/message`, `GET /api/chat/room/:code`,
  `GET /api/chat/with/:userId`.
- Économie : `GET /api/wallet`, `GET /api/inventory`,
  `GET /api/transactions`, `POST /api/shop/purchase`, `POST /api/vip/subscribe`,
  `GET /api/vip`.
- Tournois : `POST /api/tournaments`, `GET /api/tournaments`.

Mots de passe : hachés avec scrypt (`salt:hash`), jamais en clair.

## Protocole multijoueur en ligne (serveur autoritaire)

Le serveur de signaling devient l'autorité du jeu en ligne :

- Les clients ne peuvent pas imposer un état de partie : tout message
  `state` est comparé à l'état autoritaire (`GameSession`, `server/gameSession.js`).
  Un état différent est rejeté (`state_error`) ; seuls les états exacts sont
  diffusés, avec un numéro de séquence (`seq`).
- Les dés sont générés côté serveur (`rollDie` du moteur).
- Les choix encombrants (plusieurs coups légaux) sont résolus via des
  intents `choose` (`{t:'choose', room, color, index}`); seul le joueur
  propriétaire de la couleur concernée peut répondre, et l'index doit être
  légal.
- Déduplication : les messages WebSocket portant un `id` sont traités une
  seule fois (protection contre les messages dupliqués).
- Reconnexion : après une déconnexion, le joueur garde sa place pendant
  `RECONNECT_GRACE_MS` (défaut 15 s) ; un `join` avec le même identifiant
  reprend la place.
- Matchmaking : `match` (count 2-4) + `joinMatch` créent une salle réelle ;
  annulation via `cancelMatch` ; timeout `MATCH_TIMEOUT_MS` (défaut 60 s).

## Build et tests

Le build de l'application est **uniquement** réalisé par GitHub Actions
(`.github/workflows/bibotane-king.yml` à la racine du dépôt) : le workflow
installe les dépendances (`npm ci`), lance les tests (`npm test`), build le
web avec Vite (`npx vite build`), puis assemble l'APK debug Android
(`./gradlew assembleDebug` dans `bibotane-king/android`, après `npx cap sync android`)
et publie les artefacts `dist` et le
APK (`bibotane-king-apk`).

En local, seuls les tests peuvent être lancés : `npm test`.

## Qualité du code

Nous avons suivi les principes de la skill moderne
[addyosmani/agent-skills](https://github.com/addyosmani/agent-skills)
(TDD, code review à cinq axes, contraintes, simplification, sécurité,
performance). La skill est installée dans le dépôt, dossier
`.kilo/skills/` (voir `/.kilo/skills/` à la racine du dépôt).

## Licence

- Code BIBOTANE KING : voir le dépôt.
- Moteur Ludo vendored : MIT — [terminal-ludo](https://github.com/rohan4naik/CLI-Ludo).
