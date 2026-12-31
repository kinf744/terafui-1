import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, API_WS_PATH, STUN_SERVERS } from '../src/net/config.js';

test('config: domaine vlo.kingom.ggff.net est le point de contact', () => {
  assert.equal(API_BASE, 'https://vlo.kingom.ggff.net');
  assert.equal(API_WS_PATH, '/ws');
});

test('config: plusieurs serveurs STUN pour la traversée de NAT (pays/régions différents)', () => {
  assert.ok(Array.isArray(STUN_SERVERS));
  assert.ok(STUN_SERVERS.length >= 2, 'au moins 2 STUN requis');
  for (const s of STUN_SERVERS) {
    assert.ok(typeof s === 'string' && s.startsWith('stun:'), 'entrée STUN invalide: ' + s);
  }
});
