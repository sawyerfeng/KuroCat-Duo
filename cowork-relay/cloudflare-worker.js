/**
 * KuroCat Co-Work Public Room Relay — Cloudflare Workers + Durable Objects
 *
 * Deploy globally for free (`wss://<your-worker>.workers.dev`):
 *   cd cowork-relay && npx wrangler deploy
 *
 * Clients connect to `wss://<your-worker>.workers.dev/?room=CAT-4829`
 * (or any path — room code in query string routes directly to that room's Durable Object).
 */

const MAX_PEERS_PER_ROOM = 2;

function normalizeRoomCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(
        JSON.stringify({ ok: true, service: 'kurocat-cowork-relay-cf' }),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          },
        },
      );
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('KuroCat Co-Work Relay (Cloudflare Workers) — connect via WebSocket.', {
        status: 200,
      });
    }

    const room = normalizeRoomCode(url.searchParams.get('room')) || 'LOBBY';
    const id = env.COWORK_ROOM.idFromName(room);
    const stub = env.COWORK_ROOM.get(id);
    return stub.fetch(request);
  },
};

export class CoWorkRoom {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const room = normalizeRoomCode(url.searchParams.get('room')) || 'LOBBY';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.state.acceptWebSocket(server);
    server.serializeAttachment({
      room,
      peerId: null,
      nickname: '',
      profile: {},
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string') return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const meta = ws.deserializeAttachment() || {
      room: 'LOBBY',
      peerId: null,
      nickname: '',
      profile: {},
    };

    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', ts: msg.ts ?? Date.now() }));
      return;
    }

    const sockets = this.state.getWebSockets();

    if (msg.type === 'join') {
      const roomCode = normalizeRoomCode(msg.room) || meta.room;
      const peerId =
        typeof msg.peerId === 'string' && msg.peerId.trim()
          ? msg.peerId.trim().slice(0, 48)
          : `peer-${crypto.randomUUID().slice(0, 8)}`;
      const nickname =
        typeof msg.nickname === 'string' ? msg.nickname.trim().slice(0, 24) : '';
      const profile = msg.profile && typeof msg.profile === 'object' ? msg.profile : {};

      const activeOthers = [];
      for (const other of sockets) {
        if (other === ws) continue;
        const om = other.deserializeAttachment();
        if (!om || !om.peerId) continue;
        if (om.peerId === peerId) {
          try {
            other.close(1000, 'replaced');
          } catch {}
          continue;
        }
        activeOthers.push({ ws: other, meta: om });
      }

      if (activeOthers.length >= MAX_PEERS_PER_ROOM) {
        ws.send(JSON.stringify({ type: 'room_full', message: 'Room already has 2 cats' }));
        return;
      }

      ws.serializeAttachment({ room: roomCode, peerId, nickname, profile });

      const existingPeers = activeOthers.map(({ meta: om }) => ({
        peerId: om.peerId,
        nickname: om.nickname,
        profile: om.profile,
      }));

      for (const { ws: other } of activeOthers) {
        try {
          other.send(
            JSON.stringify({
              type: 'peer_joined',
              peer: { peerId, nickname, profile },
            }),
          );
        } catch {}
      }

      ws.send(
        JSON.stringify({
          type: 'welcome',
          room: roomCode,
          peerCount: activeOthers.length + 1,
          peers: existingPeers,
        }),
      );
      return;
    }

    if (
      ['sealed', 'profile', 'input', 'privacy', 'interact', 'bubble', 'pomo'].includes(msg.type) &&
      meta.peerId
    ) {
      if (msg.type === 'profile') {
        const nextMeta = {
          ...meta,
          profile: msg.profile && typeof msg.profile === 'object' ? msg.profile : meta.profile,
          nickname:
            typeof msg.nickname === 'string'
              ? msg.nickname.trim().slice(0, 24)
              : meta.nickname,
        };
        ws.serializeAttachment(nextMeta);
      }

      const out = JSON.stringify({
        type: 'relay',
        from: meta.peerId,
        payload: msg,
      });

      for (const other of sockets) {
        if (other === ws) continue;
        try {
          other.send(out);
        } catch {}
      }
    }
  }

  async webSocketClose(ws) {
    this.notifyLeft(ws);
  }

  async webSocketError(ws) {
    this.notifyLeft(ws);
  }

  notifyLeft(ws) {
    const meta = ws.deserializeAttachment();
    if (!meta || !meta.peerId) return;
    const msg = JSON.stringify({ type: 'peer_left', peerId: meta.peerId });
    for (const other of this.state.getWebSockets()) {
      if (other === ws) continue;
      try {
        other.send(msg);
      } catch {}
    }
  }
}
