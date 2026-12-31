// VoiceManager : met en place un mesh WebRTC pour la communication audio
// entre les joueurs d'une même salle. Chaque paire de joueurs crée une
// RTCPeerConnection ; le microphone local est diffusé via addTrack et le
// SDP/ICE est échangé via le serveur de signaling.

import { STUN_SERVERS } from '../net/config.js';

function sendSignal(signaling, room, from, to, data) {
  signaling.send({ t: 'signal', room, from, to, data });
}

export class VoiceManager {
  constructor({ signaling, room, localId, peerIds }) {
    this.signaling = signaling;
    this.room = room;
    this.localId = localId;
    this.peerIds = peerIds;
    this.stream = null;
    this.pcs = new Map(); // peerId -> RTCPeerConnection (côté local)
    this.audioEls = new Map(); // peerId -> HTMLAudioElement
    this._offersSent = new Set(); // peerId déjà initié
  }

  async enable() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Micro non supporté par ce navigateur');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const [peerId, pc] of this.pcs) {
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
    }
    this.sendVoiceState(true);
  }

  disable() {
    if (this.stream) {
      for (const track of this.stream.getAudioTracks()) track.stop();
      this.stream = null;
    }
    for (const [peerId, pc] of this.pcs) pc.close();
    this.pcs.clear();
    this.sendVoiceState(false);
  }

  sendVoiceState(enabled) {
    this.signaling.send({ t: 'voice', room: this.room, from: this.localId, enabled });
  }

  // Créer (une fois) la RTCPeerConnection avec un pair donné.
  getPC(peerId) {
    if (this.pcs.has(peerId)) return this.pcs.get(peerId);
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS.map((s) => ({ urls: [s] })) });
    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal(this.signaling, this.room, this.localId, peerId, { kind: 'candidate', candidate: ev.candidate });
      }
    };
    pc.ontrack = (ev) => {
      const stream = ev.streams && ev.streams[0];
      if (!stream) return;
      let el = this.audioEls.get(peerId);
      if (!el) {
        el = document.createElement('audio');
        el.hidden = true;
        document.body.appendChild(el);
        this.audioEls.set(peerId, el);
      }
      el.srcObject = stream;
      try { el.play(); } catch { /* autoplay may be blocked */ }
    };
    // Si le micro a déjà été activé, on ajoute les tracks au PC créé tardivement.
    if (this.stream) {
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
    }
    this.pcs.set(peerId, pc);
    return pc;
  }

  // Appelé quand un signal de l'autre côté arrive pour ce pair.
  async handleSignal(from, data) {
    if (data.kind === 'offer') {
      const pc = this.getPC(from);
      await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal(this.signaling, this.room, this.localId, from, { kind: 'answer', sdp: answer.sdp, type: 'answer' });
    } else if (data.kind === 'answer') {
      const pc = this.getPC(from);
      await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
    } else if (data.kind === 'candidate') {
      const pc = this.getPC(from);
      try { await pc.addIceCandidate(data.candidate); } catch { /* ignore */ }
    }
  }

  // Appelé par le client pour initier l'offre sur les paires.
  // L'initiateur d'une paire est le joueur de l'id le plus petit.
  initiate() {
    for (const peerId of this.peerIds) {
      if (this.localId >= peerId) continue;
      if (this._offersSent.has(peerId)) continue;
      this._offersSent.add(peerId);
      const pc = this.getPC(peerId);
      pc.createOffer().then((offer) => {
        return pc.setLocalDescription(offer).then(() => {
          sendSignal(this.signaling, this.room, this.localId, peerId, { kind: 'offer', sdp: offer.sdp, type: 'offer' });
        });
      });
    }
  }
}
