// Client WebSocket de liaison (signaling) vers le serveur de l'API.
// Le serveur est exposé sur https://vlo.kingom.ggff.net (chemin /ws).

import { API_BASE, API_WS_PATH } from './config.js';

export class SignalingClient {
  constructor() {
    this.socket = null;
    this.messageHandlers = {};
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = API_BASE.startsWith('https') ? 'wss' : 'ws';
      this.socket = new WebSocket(`${proto}://${API_BASE.replace(/^https?:\/\//, '')}${API_WS_PATH}`);
      this.socket.onopen = () => resolve();
      this.socket.onclose = () => reject(new Error('Signaling connection closed'));
      this.socket.onerror = (ev) => reject(new Error('Signaling connection error'));
      this.socket.onmessage = (ev) => this._onMessage(ev.data);
    });
  }

  on(handler, type) {
    if (!this.messageHandlers[type]) this.messageHandlers[type] = [];
    this.messageHandlers[type].push(handler);
    return () => this.off(handler, type);
  }

  off(handler, type) {
    const list = this.messageHandlers[type];
    if (list) this.messageHandlers[type] = list.filter((h) => h !== handler);
  }

  _onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg.t && this.messageHandlers[msg.t]) {
      for (const h of this.messageHandlers[msg.t].slice()) h(msg);
    }
  }

  send(obj) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(obj));
  }

  close() {
    if (this.socket) this.socket.close();
  }
}
