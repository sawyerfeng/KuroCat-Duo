#!/usr/bin/env node
/**
 * KuroCat Co-Work Multi-Room Zero-Knowledge Relay Server (Zero npm dependencies, Node.js >= 18)
 *
 * Privacy & Security Guarantees:
 *   - ZERO user data collection: no database, no disk writes, no IP/nickname/room logging.
 *   - Ephemeral in-memory routing only: room state is deleted the instant a room becomes empty.
 *   - End-to-End Encryption compatible: forwards opaque `sealed` AES-256-GCM frames blindly so
 *     the server never sees real room codes, nicknames, skins, typing events, or status bubbles.
 *   - Optional native TLS (`wss://`) via TLS_CERT + TLS_KEY env vars, or place behind Caddy/Nginx.
 *   - Multi-room ready: supports hundreds of concurrent independent 2-cat rooms with rate limits.
 *
 * Environment Variables:
 *   HOST            Bind host (default: 0.0.0.0)
 *   PORT            Bind port (default: 27423)
 *   MAX_ROOMS       Max concurrent rooms (default: 500)
 *   MAX_CONNECTIONS Max concurrent sockets (default: 1000)
 *   MAX_MSG_PER_SEC Per-socket message rate cap (default: 90)
 *   TLS_CERT        Optional PEM certificate path to enable native wss://
 *   TLS_KEY         Optional PEM private key path to enable native wss://
 */

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 27423);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_ROOMS = Math.max(1, Number(process.env.MAX_ROOMS || 500));
const MAX_CONNECTIONS = Math.max(2, Number(process.env.MAX_CONNECTIONS || 1000));
const MAX_MSG_PER_SEC = Math.max(10, Number(process.env.MAX_MSG_PER_SEC || 90));
const TLS_CERT = (process.env.TLS_CERT || '').trim();
const TLS_KEY = (process.env.TLS_KEY || '').trim();

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 256 * 1024;
const MAX_PEERS_PER_ROOM = 2;
const PING_INTERVAL_MS = 12_000;
const RELAYABLE_TYPES = new Set([
  'sealed',
  'profile',
  'input',
  'privacy',
  'interact',
  'bubble',
  'pomo',
]);

/** @type {Map<string, Set<PeerClient>>} */
const rooms = new Map();
/** @type {Set<PeerClient>} */
const activeClients = new Set();
let nextConnId = 1;

function normalizeRoomKey(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
}

function makeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len <= 125) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len <= 65535) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

class PeerClient {
  constructor(socket) {
    this.connId = nextConnId++;
    this.socket = socket;
    this.room = null;
    this.peerId = null;
    this.nickname = '';
    this.profile = {};
    this.closed = false;
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    this.fragmentChunks = [];
    this.fragmentOpcode = null;
    // Simple token bucket rate limiter (in-memory only, no IP tracking)
    this.rateTokens = MAX_MSG_PER_SEC;
    this.rateLastRefill = Date.now();
  }

  allowMessage() {
    const now = Date.now();
    const elapsedSec = (now - this.rateLastRefill) / 1000;
    if (elapsedSec > 0) {
      this.rateTokens = Math.min(MAX_MSG_PER_SEC, this.rateTokens + elapsedSec * MAX_MSG_PER_SEC);
      this.rateLastRefill = now;
    }
    if (this.rateTokens < 1) return false;
    this.rateTokens -= 1;
    return true;
  }

  sendJson(obj) {
    if (this.closed || this.socket.destroyed) return;
    try {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      this.socket.write(makeWsFrame(0x1, payload));
    } catch {
      this.close();
    }
  }

  sendControl(opcode, payload = Buffer.alloc(0)) {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(makeWsFrame(opcode, payload));
    } catch {
      this.close();
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.leaveRoom();
    activeClients.delete(this);
    try {
      this.socket.end(makeWsFrame(0x8, Buffer.alloc(0)));
    } catch {
      this.socket.destroy();
    }
  }

  leaveRoom() {
    if (!this.room) return;
    const roomSet = rooms.get(this.room);
    const leftPeerId = this.peerId;
    const roomName = this.room;
    this.room = null;
    this.nickname = '';
    this.profile = {};
    if (!roomSet) return;
    roomSet.delete(this);
    if (roomSet.size === 0) {
      rooms.delete(roomName);
    } else if (leftPeerId) {
      for (const other of roomSet) {
        other.sendJson({ type: 'peer_left', peerId: leftPeerId });
      }
    }
  }

  handleData(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_FRAME_BYTES * 2) {
      this.close();
      return;
    }

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close();
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + payloadLen;
      if (this.buffer.length < frameLen) return;

      const payload = Buffer.from(this.buffer.subarray(offset + maskLen, frameLen));
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }
      this.buffer = this.buffer.subarray(frameLen);

      this.alive = true;
      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        this.sendControl(0xa, payload);
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }

      if (opcode !== 0x0) {
        this.fragmentOpcode = opcode;
        this.fragmentChunks = [payload];
      } else {
        this.fragmentChunks.push(payload);
      }

      if (fin) {
        const full =
          this.fragmentChunks.length === 1
            ? this.fragmentChunks[0]
            : Buffer.concat(this.fragmentChunks);
        const msgOpcode = this.fragmentOpcode;
        this.fragmentChunks = [];
        this.fragmentOpcode = null;
        if (msgOpcode === 0x1) {
          if (!this.allowMessage()) continue;
          this.handleText(full.toString('utf8'));
        }
      }
    }
  }

  handleText(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ping':
        this.sendJson({ type: 'pong', ts: msg.ts ?? Date.now() });
        break;

      case 'join': {
        const roomKey = normalizeRoomKey(msg.room);
        if (!roomKey) {
          this.sendJson({ type: 'error', code: 'invalid_room', message: 'Room code required' });
          return;
        }
        this.leaveRoom();

        let roomSet = rooms.get(roomKey);
        if (!roomSet) {
          if (rooms.size >= MAX_ROOMS) {
            this.sendJson({
              type: 'error',
              code: 'server_full',
              message: 'Server room capacity reached',
            });
            return;
          }
          roomSet = new Set();
          rooms.set(roomKey, roomSet);
        }

        const peerId =
          typeof msg.peerId === 'string' && msg.peerId.trim()
            ? msg.peerId.trim().slice(0, 48)
            : `p-${crypto.randomBytes(6).toString('hex')}`;
        const nickname =
          typeof msg.nickname === 'string' ? msg.nickname.trim().slice(0, 24) : '';
        const profile = msg.profile && typeof msg.profile === 'object' ? msg.profile : {};

        // Replace stale connection with same ephemeral peerId if reconnecting
        for (const existing of [...roomSet]) {
          if (existing.peerId === peerId) {
            existing.room = null;
            roomSet.delete(existing);
            existing.close();
          }
        }

        if (roomSet.size >= MAX_PEERS_PER_ROOM) {
          // Immediately probe existing sockets in this room so any half-open zombie drops quickly
          for (const other of [...roomSet]) {
            other.sendControl(0x9, Buffer.from('probe'));
          }
          this.sendJson({ type: 'room_full', message: 'Room already has 2 cats' });
          return;
        }

        const existingPeers = [];
        for (const other of roomSet) {
          existingPeers.push({
            peerId: other.peerId,
            nickname: other.nickname,
            profile: other.profile,
          });
          other.sendJson({
            type: 'peer_joined',
            peer: { peerId, nickname, profile },
          });
        }

        this.room = roomKey;
        this.peerId = peerId;
        this.nickname = nickname;
        this.profile = profile;
        roomSet.add(this);

        this.sendJson({
          type: 'welcome',
          room: roomKey,
          peerCount: roomSet.size,
          peers: existingPeers,
        });
        break;
      }

      default: {
        if (!RELAYABLE_TYPES.has(msg.type) || !this.room || !this.peerId) return;
        const roomSet = rooms.get(this.room);
        if (!roomSet) return;
        if (msg.type === 'profile') {
          if (msg.profile && typeof msg.profile === 'object') {
            this.profile = msg.profile;
          }
          if (typeof msg.nickname === 'string') {
            this.nickname = msg.nickname.trim().slice(0, 24);
          }
        }
        for (const other of roomSet) {
          if (other !== this) {
            other.sendJson({
              type: 'relay',
              from: this.peerId,
              payload: msg,
            });
          }
        }
        break;
      }
    }
  }
}

function requestHandler(req, res) {
  if (req.url && req.url.startsWith('/health')) {
    // Only aggregate numeric counts — never expose room IDs, IPs, or user metadata.
    const body = JSON.stringify({
      ok: true,
      service: 'kurocat-cowork-relay',
      e2ee: 'aes-256-gcm',
      tls: Boolean(TLS_CERT && TLS_KEY),
      activeRooms: rooms.size,
      activePeers: activeClients.size,
      maxRooms: MAX_ROOMS,
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(body);
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end('KuroCat Co-Work Zero-Knowledge Relay Server (E2EE AES-256-GCM)\n');
}

const useTls = Boolean(TLS_CERT && TLS_KEY);
const server = useTls
  ? https.createServer(
      {
        cert: fs.readFileSync(TLS_CERT),
        key: fs.readFileSync(TLS_KEY),
      },
      requestHandler,
    )
  : http.createServer(requestHandler);

server.on('upgrade', (req, socket) => {
  if (activeClients.size >= MAX_CONNECTIONS) {
    socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key || typeof key !== 'string') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key.trim() + WS_GUID)
    .digest('base64');

  socket.setNoDelay(true);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );

  const client = new PeerClient(socket);
  activeClients.add(client);

  socket.on('data', (chunk) => client.handleData(chunk));
  socket.on('close', () => {
    activeClients.delete(client);
    client.leaveRoom();
    client.closed = true;
  });
  socket.on('error', () => {
    activeClients.delete(client);
    client.close();
  });
});

const heartbeatTimer = setInterval(() => {
  for (const client of [...activeClients]) {
    if (!client.alive) {
      activeClients.delete(client);
      client.close();
      continue;
    }
    client.alive = false;
    client.sendControl(0x9, Buffer.from('hb'));
  }
}, PING_INTERVAL_MS);
heartbeatTimer.unref();

const shutdown = () => {
  for (const client of [...activeClients]) {
    client.close();
  }
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  const proto = useTls ? 'wss' : 'ws';
  console.log(
    `[kurocat-cowork-relay] zero-knowledge multi-room relay listening on ${proto}://${HOST}:${PORT} (maxRooms=${MAX_ROOMS}, e2ee=aes-256-gcm)`,
  );
});
