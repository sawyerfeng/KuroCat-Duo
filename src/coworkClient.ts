import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { CatSkinConfig } from './catSkins';
import type { KeyboardOrientation, TailKeyMode } from './catEngine';
import type { KeyboardLayoutId } from './keyboardLayout';
import type { CollarColorId } from './catEngine3d';

export type CoworkMode = 'relay' | 'lan_host' | 'lan_join';
export type CoworkLayout = 'shared' | 'dual';
export type CoworkRenderMode = '2d' | '3d';
export type CoworkHeadphoneMode = 'auto' | 'on' | 'off';
export type CoworkStatusPreset =
  | ''
  | 'working'
  | 'slacking'
  | 'away'
  | 'overtime'
  | 'meeting'
  | 'custom';
export type CoworkInteractAction =
  | 'pet'
  | 'boop'
  | 'poke'
  | 'chin'
  | 'wake'
  | 'wave'
  | 'highfive_offer'
  | 'highfive_accept'
  | 'feed_fish'
  | 'feed_coffee'
  | 'celebrate'
  | 'cuddle'
  | 'heart'
  | 'hiss'
  | 'playfight'
  | 'sniff'
  | 'local_petted'
  | 'sleep_on'
  | 'sleep_off';
export type CoWorkGreetKind = 'hiss' | 'cuddle' | 'highfive' | 'sniff';
export type CoWorkMoodEvent =
  | CoWorkGreetKind
  | 'highfive_wait'
  | 'highfive_miss'
  | 'feed_fish'
  | 'feed_coffee'
  | 'celebrate'
  | 'heart'
  | 'playfight'
  | 'glare_jealous'
  | 'peek_watch';

const COWORK_GREET_KINDS: readonly CoWorkGreetKind[] = ['hiss', 'cuddle', 'highfive', 'sniff'];

/**
 * Deterministically picks the same random room-join greeting event on both peers
 * from their ephemeral per-session peer IDs (zero extra network round-trip, fresh every session).
 */
export function pickCoWorkGreetKind(peerA: string, peerB: string): CoWorkGreetKind {
  const a = (peerA || '').trim();
  const b = (peerB || '').trim();
  if (!a || !b) {
    return COWORK_GREET_KINDS[Math.floor(Math.random() * COWORK_GREET_KINDS.length)];
  }
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return COWORK_GREET_KINDS[h % COWORK_GREET_KINDS.length];
}

export interface CoworkPeerProfile {
  nickname: string;
  catBreed: string;
  customSkin?: CatSkinConfig | null;
  renderMode: CoworkRenderMode;
  collarColor: CollarColorId;
  headphoneMode: CoworkHeadphoneMode;
  keyboardLayout: KeyboardLayoutId;
  keyboardOrientation: KeyboardOrientation;
  tailKeyMode: TailKeyMode;
  tailKeyIds: string[];
  status?: CoworkStatusPreset;
  statusText?: string;
}

export type CoworkInputEvent =
  | { kind: 'keyDown'; vk: number; repeat?: boolean; masked?: boolean }
  | { kind: 'keyUp'; vk: number; masked?: boolean }
  | { kind: 'mouseDown'; button: string }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; nx: number; ny: number }
  | { kind: 'privacyTyping' };

export interface CoworkBubbleEvent {
  text: string;
  emoji?: string;
  ttlMs?: number;
  source?: string;
}

export interface CoworkPomoEvent {
  state: 'start' | 'break' | 'stop';
  durationSec: number;
  startedAt: number;
}

export interface CoworkPeerInfo {
  peerId: string;
  nickname: string;
  profile: Partial<CoworkPeerProfile>;
}

export interface CoworkStatusSnapshot {
  state: 'off' | 'connecting' | 'waiting' | 'connected' | 'error' | 'room_full';
  mode: CoworkMode;
  room: string;
  peerConnected: boolean;
  peerName: string;
  detail: string;
  sessionSeconds?: number;
  togetherKeys?: number;
}

export interface CoworkConnectionConfig {
  enabled: boolean;
  mode: CoworkMode;
  relayUrl: string;
  roomCode: string;
  lanPort: number;
  lanHostUrl: string;
  nickname: string;
  privacyMask: boolean;
}

export interface CoworkClientCallbacks {
  onStatusChange: (status: CoworkStatusSnapshot) => void;
  onPeerJoined: (peer: CoworkPeerInfo) => void;
  onPeerLeft: (peerId: string) => void;
  onPeerProfile: (profile: Partial<CoworkPeerProfile>, nickname?: string) => void;
  onPeerInput: (ev: CoworkInputEvent) => void;
  onPeerPrivacy: (active: boolean) => void;
  onPeerInteract: (action: CoworkInteractAction) => void;
  onPeerBubble: (bubble: CoworkBubbleEvent) => void;
  onPeerPomo: (pomo: CoworkPomoEvent) => void;
}

/** Generates a fresh ephemeral per-session peer ID (never persisted for tracking). */
export function createEphemeralPeerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `p-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `p-${Math.random().toString(36).slice(2, 14)}`;
}

/** High-entropy human-readable room code (~40 bits) used to derive both hashed room ID and E2EE key. */
export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const randBytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randBytes);
  } else {
    for (let i = 0; i < randBytes.length; i++) {
      randBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += chars[randBytes[i] % chars.length];
    p2 += chars[randBytes[i + 4] % chars.length];
  }
  return `CAT-${p1}-${p2}`;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
}

export interface ParsedCoworkInvite {
  kind: 'relay' | 'direct';
  url: string;
  roomCode: string;
  fromInviteUri: boolean;
}

/**
 * Encodes a room endpoint + room code into a single shareable one-click invite code:
 *   - Direct (LAN / Tailscale): `kuro://direct/<host:port>/<ROOM>`
 *   - Relay (`ws://`):          `kuro://relay/<host:port[/path]>/<ROOM>`
 *   - Relay (`wss://`):         `kuro://relays/<host[:port][/path]>/<ROOM>`
 */
export function buildCoworkInviteCode(opts: {
  kind: 'relay' | 'direct';
  address: string;
  roomCode: string;
}): string {
  const trimmed = opts.address.trim();
  if (!trimmed) return '';
  let normalized = trimmed;
  if (!/^wss?:\/\//i.test(normalized)) {
    if (/^https?:\/\//i.test(normalized)) {
      normalized = normalized.replace(/^http/i, 'ws');
    } else {
      normalized = `ws://${normalized}`;
    }
  }
  try {
    const parsed = new URL(normalized);
    const isSecure = parsed.protocol === 'wss:';
    const scheme =
      opts.kind === 'direct' ? 'direct' : isSecure ? 'relays' : 'relay';
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const room = normalizeRoomCode(opts.roomCode) || (opts.kind === 'direct' ? 'LAN' : 'CAT');
    return `kuro://${scheme}/${parsed.host}${cleanPath}/${room}`;
  } catch {
    return '';
  }
}

function looksLikeDirectHost(host: string, port: string): boolean {
  const lower = host.toLowerCase();
  if (port === '27422') return true;
  if (port === '27423') return false;
  if (lower.endsWith('.ts.net') || lower.endsWith('.local') || lower === 'localhost') return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(lower)) return true; // Tailscale CGNAT
  if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(lower)) return true; // LAN / loopback
  return false;
}

/**
 * Parses either a `kuro://...` invite code (even pasted inside chat text) or a raw server/host address.
 */
export function parseCoworkInviteCode(raw: string): ParsedCoworkInvite | null {
  const input = raw.trim();
  if (!input) return null;

  // 1) Extract `kuro://(direct|relay|relays)/...` even if wrapped in WeChat/Slack message text
  const uriMatch = input.match(/kuro:\/\/(direct|relays?)\/([^\s"'<>]+)/i);
  if (uriMatch) {
    const kindRaw = uriMatch[1].toLowerCase();
    const rest = uriMatch[2].replace(/[.,;!?。，；！？]+$/, '');
    const lastSlash = rest.lastIndexOf('/');
    const hostAndPath = lastSlash > 0 ? rest.slice(0, lastSlash) : rest;
    const rawRoom = lastSlash > 0 ? rest.slice(lastSlash + 1) : '';
    const proto = kindRaw === 'relays' ? 'wss://' : 'ws://';
    const kind: 'relay' | 'direct' = kindRaw === 'direct' ? 'direct' : 'relay';
    try {
      const parsed = new URL(`${proto}${hostAndPath}`);
      if (!parsed.port && proto === 'ws://') {
        parsed.port = kind === 'direct' ? '27422' : '27423';
      }
      const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
      const roomCode = normalizeRoomCode(rawRoom) || (kind === 'direct' ? 'LAN' : '');
      return {
        kind,
        url: `${parsed.protocol}//${parsed.host}${cleanPath}`,
        roomCode,
        fromInviteUri: true,
      };
    } catch {
      return null;
    }
  }

  // 2) Fallback: raw URL / IP / Tailscale hostname
  const token = input.split(/\s+/)[0] || '';
  if (!token) return null;
  let candidate = token;
  if (!/^wss?:\/\//i.test(candidate)) {
    if (/^https?:\/\//i.test(candidate)) {
      candidate = candidate.replace(/^http/i, 'ws');
    } else {
      candidate = `ws://${candidate}`;
    }
  }
  try {
    const parsed = new URL(candidate);
    const roomFromQuery = normalizeRoomCode(parsed.searchParams.get('room') || '');
    const isSecure = parsed.protocol === 'wss:';
    const direct = !isSecure && looksLikeDirectHost(parsed.hostname, parsed.port);
    if (!parsed.port && !isSecure) {
      parsed.port = direct ? '27422' : '27423';
    }
    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return {
      kind: direct ? 'direct' : 'relay',
      url: `${parsed.protocol}//${parsed.host}${cleanPath}`,
      roomCode: roomFromQuery,
      fromInviteUri: false,
    };
  } catch {
    return null;
  }
}

// ---- Web Crypto AES-256-GCM End-to-End Encryption (Zero dependencies) ----

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export interface RoomCryptoSession {
  readonly wireRoomId: string;
  readonly e2eeEnabled: boolean;
  seal(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  open(sealed: Record<string, unknown>): Promise<Record<string, unknown> | null>;
}

/**
 * Derives an opaque one-way room routing hash and a 256-bit AES-GCM E2EE key locally
 * from the shared room code so the relay server never sees the real room code, nickname,
 * cat skin, keystrokes, or chat bubbles.
 */
export async function createRoomCryptoSession(
  roomCode: string,
  hashRoomId: boolean,
): Promise<RoomCryptoSession> {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (!subtle) {
    return {
      wireRoomId: roomCode,
      e2eeEnabled: false,
      async seal(payload) {
        return payload;
      },
      async open(sealed) {
        return sealed;
      },
    };
  }

  const secretMaterial = roomCode || 'LAN-DEFAULT';
  let wireRoomId = roomCode;
  if (hashRoomId) {
    const hashBuf = await subtle.digest(
      'SHA-256',
      textEncoder.encode(`kurocat-room-id-v1:${secretMaterial}`),
    );
    wireRoomId = `r_${bytesToHex(new Uint8Array(hashBuf)).slice(0, 24)}`;
  }

  const keyMaterial = await subtle.importKey(
    'raw',
    textEncoder.encode(secretMaterial),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: textEncoder.encode('kurocat-cowork-e2ee-v1'),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  return {
    wireRoomId,
    e2eeEnabled: true,
    async seal(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plaintext = textEncoder.encode(JSON.stringify(payload));
      const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
      return {
        type: 'sealed',
        v: 1,
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(cipherBuf)),
      };
    },
    async open(sealed: Record<string, unknown>): Promise<Record<string, unknown> | null> {
      if (typeof sealed.iv !== 'string' || typeof sealed.ct !== 'string') return null;
      try {
        const iv = base64ToBytes(sealed.iv);
        const ct = base64ToBytes(sealed.ct);
        const plainBuf = await subtle.decrypt(
          { name: 'AES-GCM', iv: iv as BufferSource },
          aesKey,
          ct as BufferSource,
        );
        const parsed = JSON.parse(textDecoder.decode(plainBuf));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        // Authentication tag mismatch / wrong key — drop silently
        return null;
      }
    },
  };
}

// Left-hand, right-hand, and center/tail VK pools for privacy-preserving typing animation
const LEFT_HAND_VKS: readonly number[] = [
  0x51, 0x57, 0x45, 0x52, 0x54, // Q W E R T
  0x41, 0x53, 0x44, 0x46, 0x47, // A S D F G
  0x5a, 0x58, 0x43, 0x56, 0x42, // Z X C V B
];
const RIGHT_HAND_VKS: readonly number[] = [
  0x59, 0x55, 0x49, 0x4f, 0x50, // Y U I O P
  0x48, 0x4a, 0x4b, 0x4c, // H J K L
  0x4e, 0x4d, 0xbc, 0xbe, // N M , .
];
const LEFT_HAND_SET = new Set<number>([
  ...LEFT_HAND_VKS,
  0x31, 0x32, 0x33, 0x34, 0x35, // 1-5
  0x09, 0x14, 0xa0, 0x10, 0xa2, 0x11, 0x1b, 0xc0,
]);
const TAIL_SAFE_VKS = new Set<number>([0x20, 0x0d, 0x08, 0x1b, 0x25, 0x26, 0x27, 0x28]);

/**
 * Masks real keystrokes into hand-zone-matched safe virtual keys so the remote peer sees authentic
 * typing rhythm, left/right paw alternation, and tail pats without ever leaking typed text.
 */
export class PrivacyInputSanitizer {
  private readonly activeKeyMap = new Map<number, number>();
  private lastMouseSentAt = 0;

  public reset(): void {
    this.activeKeyMap.clear();
    this.lastMouseSentAt = 0;
  }

  public sanitize(
    ev: {
      kind: string;
      vk?: number;
      repeat?: boolean;
      button?: string;
      delta?: number;
      nx?: number;
      ny?: number;
    },
    maskKeys: boolean,
  ): CoworkInputEvent | null {
    switch (ev.kind) {
      case 'keyDown': {
        const vk = typeof ev.vk === 'number' ? ev.vk : 0x41;
        if (!maskKeys) {
          return { kind: 'keyDown', vk, repeat: Boolean(ev.repeat), masked: false };
        }
        let mapped = this.activeKeyMap.get(vk);
        if (mapped === undefined || !ev.repeat) {
          if (TAIL_SAFE_VKS.has(vk)) {
            mapped = vk;
          } else if (LEFT_HAND_SET.has(vk)) {
            mapped = LEFT_HAND_VKS[Math.floor(Math.random() * LEFT_HAND_VKS.length)];
          } else {
            mapped = RIGHT_HAND_VKS[Math.floor(Math.random() * RIGHT_HAND_VKS.length)];
          }
          this.activeKeyMap.set(vk, mapped);
        }
        return { kind: 'keyDown', vk: mapped, repeat: Boolean(ev.repeat), masked: true };
      }
      case 'keyUp': {
        const vk = typeof ev.vk === 'number' ? ev.vk : 0x41;
        if (!maskKeys) {
          return { kind: 'keyUp', vk, masked: false };
        }
        const mapped = this.activeKeyMap.get(vk);
        this.activeKeyMap.delete(vk);
        if (mapped === undefined) {
          return null;
        }
        return { kind: 'keyUp', vk: mapped, masked: true };
      }
      case 'mouseMove': {
        const now = performance.now();
        if (now - this.lastMouseSentAt < 55) return null;
        this.lastMouseSentAt = now;
        const nx = Math.round(Math.max(0, Math.min(1, Number(ev.nx ?? 0.5))) * 100) / 100;
        const ny = Math.round(Math.max(0, Math.min(1, Number(ev.ny ?? 0.5))) * 100) / 100;
        return { kind: 'mouseMove', nx, ny };
      }
      case 'mouseDown':
        return { kind: 'mouseDown', button: String(ev.button || 'left') };
      case 'mouseUp':
        return { kind: 'mouseUp', button: String(ev.button || 'left') };
      case 'mouseWheel':
        return { kind: 'mouseWheel', delta: Number(ev.delta || 0) };
      case 'privacyTyping':
        return { kind: 'privacyTyping' };
      default:
        return null;
    }
  }
}

function buildSocketUrl(
  baseUrl: string,
  wireRoomId: string,
  defaultPort?: number,
): string | null {
  const trimmed = baseUrl.trim();
  if (!trimmed) return null;
  let normalized = trimmed;
  if (!/^wss?:\/\//i.test(normalized)) {
    if (/^https?:\/\//i.test(normalized)) {
      normalized = normalized.replace(/^http/i, 'ws');
    } else {
      normalized = `ws://${normalized}`;
    }
  }
  try {
    const parsed = new URL(normalized);
    if (defaultPort && !parsed.port && parsed.protocol === 'ws:') {
      parsed.port = String(defaultPort);
    }
    if (wireRoomId) {
      parsed.searchParams.set('room', wireRoomId);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

interface CoworkSocketTransport {
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onerror: (() => void) | null;
  onclose: ((reason?: string) => void) | null;
  isOpen(): boolean;
  isClosed(): boolean;
  send(data: string): void;
  close(): void;
}

interface NativeWsEventPayload {
  id: number;
  kind: 'open' | 'message' | 'close';
  data?: string;
  reason?: string;
}

const nativeWsRegistry = new Map<number, TauriNativeWsTransport>();
const nativeWsPendingEvents = new Map<number, NativeWsEventPayload[]>();
let nativeWsListenerReady: Promise<void> | null = null;

function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function ensureNativeWsListener(): Promise<void> {
  if (!nativeWsListenerReady) {
    nativeWsListenerReady = listen<NativeWsEventPayload>('kuro-cowork-ws', (ev) => {
      const payload = ev.payload;
      if (!payload || typeof payload.id !== 'number') return;
      const target = nativeWsRegistry.get(payload.id);
      if (target) {
        target.handleNativeEvent(payload);
      } else {
        const queue = nativeWsPendingEvents.get(payload.id) ?? [];
        queue.push(payload);
        nativeWsPendingEvents.set(payload.id, queue);
      }
    })
      .then(() => undefined)
      .catch(() => {
        nativeWsListenerReady = null;
      });
  }
  return nativeWsListenerReady;
}

class BrowserWebSocketTransport implements CoworkSocketTransport {
  public onopen: (() => void) | null = null;
  public onmessage: ((data: string) => void) | null = null;
  public onerror: (() => void) | null = null;
  public onclose: ((reason?: string) => void) | null = null;
  private readonly ws: WebSocket;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.onopen = () => this.onopen?.();
    this.ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        this.onmessage?.(ev.data);
      }
    };
    this.ws.onerror = () => this.onerror?.();
    this.ws.onclose = (ev) => {
      const reason = ev.reason || (ev.code ? `code ${ev.code}` : undefined);
      this.onclose?.(reason);
    };
  }

  public isOpen(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  public isClosed(): boolean {
    return this.ws.readyState === WebSocket.CLOSED;
  }

  public send(data: string): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    }
  }

  public close(): void {
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

class TauriNativeWsTransport implements CoworkSocketTransport {
  public onopen: (() => void) | null = null;
  public onmessage: ((data: string) => void) | null = null;
  public onerror: (() => void) | null = null;
  public onclose: ((reason?: string) => void) | null = null;
  private connId: number | null = null;
  private state: 'connecting' | 'open' | 'closed' = 'connecting';
  private closedByCaller = false;

  constructor(url: string) {
    void this.start(url);
  }

  private async start(url: string): Promise<void> {
    try {
      await ensureNativeWsListener();
      if (this.closedByCaller) return;
      const id = await invoke<number>('cowork_ws_connect', { url });
      if (this.closedByCaller) {
        nativeWsPendingEvents.delete(id);
        void invoke('cowork_ws_close', { id }).catch(() => {});
        return;
      }
      this.connId = id;
      nativeWsRegistry.set(id, this);
      const buffered = nativeWsPendingEvents.get(id);
      if (buffered) {
        nativeWsPendingEvents.delete(id);
        for (const ev of buffered) {
          this.handleNativeEvent(ev);
          if (this.state === 'closed') break;
        }
      }
    } catch (err) {
      if (this.closedByCaller) return;
      this.state = 'closed';
      this.onerror?.();
      this.onclose?.(err instanceof Error ? err.message : String(err || 'connect_failed'));
    }
  }

  public handleNativeEvent(ev: NativeWsEventPayload): void {
    if (this.closedByCaller || this.state === 'closed') return;
    if (ev.kind === 'open') {
      this.state = 'open';
      this.onopen?.();
    } else if (ev.kind === 'message') {
      if (typeof ev.data === 'string') {
        this.onmessage?.(ev.data);
      }
    } else if (ev.kind === 'close') {
      this.state = 'closed';
      if (this.connId !== null) {
        nativeWsRegistry.delete(this.connId);
      }
      this.onclose?.(ev.reason);
    }
  }

  public isOpen(): boolean {
    return this.state === 'open';
  }

  public isClosed(): boolean {
    return this.state === 'closed';
  }

  public send(data: string): void {
    if (this.state !== 'open' || this.connId === null) return;
    void invoke('cowork_ws_send', { id: this.connId, data }).catch(() => {});
  }

  public close(): void {
    this.closedByCaller = true;
    this.state = 'closed';
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    if (this.connId !== null) {
      const id = this.connId;
      this.connId = null;
      nativeWsRegistry.delete(id);
      nativeWsPendingEvents.delete(id);
      void invoke('cowork_ws_close', { id }).catch(() => {});
    }
  }
}

function openCoworkTransport(fullUrl: string): CoworkSocketTransport {
  if (isTauriDesktopRuntime() && /^ws:\/\//i.test(fullUrl)) {
    return new TauriNativeWsTransport(fullUrl);
  }
  return new BrowserWebSocketTransport(fullUrl);
}

export class CoWorkClient {
  private readonly callbacks: CoworkClientCallbacks;
  private peerId = createEphemeralPeerId();
  private readonly sanitizer = new PrivacyInputSanitizer();
  private ws: CoworkSocketTransport | null = null;
  private cryptoSession: RoomCryptoSession | null = null;
  private connectGen = 0;
  private config: CoworkConnectionConfig | null = null;
  private localProfile: CoworkPeerProfile | null = null;
  private activeBaseUrl = '';
  private activeRoom = '';
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectAttempts = 0;
  private disposed = false;
  private peerConnected = false;
  private peerName = '';
  private lastStatusKey = '';
  private status: CoworkStatusSnapshot = {
    state: 'off',
    mode: 'relay',
    room: '',
    peerConnected: false,
    peerName: '',
    detail: '',
  };

  constructor(callbacks: CoworkClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getStatus(): CoworkStatusSnapshot {
    return { ...this.status };
  }

  public isPeerConnected(): boolean {
    return this.peerConnected;
  }

  public getLocalPeerId(): string {
    return this.peerId;
  }

  public updateProfile(profile: CoworkPeerProfile): void {
    this.localProfile = profile;
    if (this.peerConnected && this.ws && this.ws.isOpen()) {
      this.sendEncrypted({
        type: 'profile',
        nickname: profile.nickname,
        profile,
      });
    }
  }

  public configure(next: CoworkConnectionConfig, profile: CoworkPeerProfile): void {
    this.localProfile = profile;
    const prev = this.config;
    this.config = { ...next };

    if (!next.enabled) {
      this.disconnect('off', '');
      return;
    }

    const { baseUrl, room, error } = this.resolveEndpoint(next);
    if (error || !baseUrl) {
      this.disconnect('error', error || 'Invalid server address');
      return;
    }

    const endpointChanged =
      !prev ||
      !prev.enabled ||
      baseUrl !== this.activeBaseUrl ||
      room !== this.activeRoom ||
      prev.mode !== next.mode;

    if (endpointChanged || !this.ws || this.ws.isClosed()) {
      if (endpointChanged) {
        this.peerId = createEphemeralPeerId();
      }
      this.activeBaseUrl = baseUrl;
      this.activeRoom = room;
      this.reconnectAttempts = 0;
      void this.connectNow();
    } else if (prev.nickname !== next.nickname) {
      this.updateProfile(profile);
    }
  }

  public reconnectNow(): void {
    if (!this.config || !this.config.enabled) return;
    const { baseUrl, room, error } = this.resolveEndpoint(this.config);
    if (error || !baseUrl) {
      this.disconnect('error', error || 'Invalid server address');
      return;
    }
    this.activeBaseUrl = baseUrl;
    this.activeRoom = room;
    this.reconnectAttempts = 0;
    void this.connectNow();
  }

  public sendLocalInput(ev: {
    kind: string;
    vk?: number;
    repeat?: boolean;
    button?: string;
    delta?: number;
    nx?: number;
    ny?: number;
  }): void {
    if (!this.peerConnected || !this.ws || !this.ws.isOpen()) return;
    const mask = this.config ? this.config.privacyMask !== false : true;
    const sanitized = this.sanitizer.sanitize(ev, mask);
    if (!sanitized) return;
    this.sendEncrypted({ type: 'input', ev: sanitized });
  }

  public sendPrivacy(active: boolean): void {
    if (!this.peerConnected || !this.ws || !this.ws.isOpen()) return;
    this.sendEncrypted({ type: 'privacy', active: Boolean(active) });
  }

  public sendInteract(action: CoworkInteractAction): void {
    if (!this.peerConnected || !this.ws || !this.ws.isOpen()) return;
    this.sendEncrypted({ type: 'interact', action });
  }

  public sendBubble(bubble: CoworkBubbleEvent): void {
    if (!this.peerConnected || !this.ws || !this.ws.isOpen()) return;
    const text = bubble.text.trim().slice(0, 80);
    if (!text) return;
    this.sendEncrypted({
      type: 'bubble',
      text,
      emoji: bubble.emoji || '',
      ttlMs: bubble.ttlMs ?? 5500,
      source: bubble.source || '',
    });
  }

  public sendPomo(pomo: CoworkPomoEvent): void {
    if (!this.peerConnected || !this.ws || !this.ws.isOpen()) return;
    this.sendEncrypted({
      type: 'pomo',
      state: pomo.state,
      durationSec: pomo.durationSec,
      startedAt: pomo.startedAt,
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.disconnect('off', '');
  }

  private resolveEndpoint(cfg: CoworkConnectionConfig): {
    baseUrl: string | null;
    room: string;
    error?: string;
  } {
    const room = normalizeRoomCode(cfg.roomCode);
    if (cfg.mode === 'relay') {
      if (!room) {
        return { baseUrl: null, room: '', error: 'room_required' };
      }
      const checked = buildSocketUrl(cfg.relayUrl, '', 27423);
      if (!checked) return { baseUrl: null, room, error: 'invalid_url' };
      return { baseUrl: checked, room };
    }
    if (cfg.mode === 'lan_host') {
      const port = cfg.lanPort >= 1024 ? cfg.lanPort : 27422;
      const effRoom = room || 'LAN';
      return { baseUrl: `ws://127.0.0.1:${port}`, room: effRoom };
    }
    const effRoom = room || 'LAN';
    const defPort = cfg.lanPort >= 1024 ? cfg.lanPort : 27422;
    const checked = buildSocketUrl(cfg.lanHostUrl, '', defPort);
    if (!checked) return { baseUrl: null, room: effRoom, error: 'host_url_required' };
    return { baseUrl: checked, room: effRoom };
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private closeSocketOnly(): void {
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close();
      } catch {
        // ignore
      }
    }
  }

  private disconnect(state: CoworkStatusSnapshot['state'], detail: string): void {
    this.connectGen += 1;
    this.clearTimers();
    this.closeSocketOnly();
    this.cryptoSession = null;
    this.sanitizer.reset();
    if (this.peerConnected) {
      this.peerConnected = false;
      this.peerName = '';
      this.callbacks.onPeerLeft('peer');
    }
    this.emitStatus({
      state,
      mode: this.config?.mode ?? 'relay',
      room: this.activeRoom || normalizeRoomCode(this.config?.roomCode ?? ''),
      peerConnected: false,
      peerName: '',
      detail,
    });
  }

  private async connectNow(preserveRoomFullStatus = false): Promise<void> {
    if (this.disposed || !this.config?.enabled || !this.activeBaseUrl) return;
    const myGen = ++this.connectGen;
    this.clearTimers();
    this.closeSocketOnly();
    this.sanitizer.reset();

    if (!preserveRoomFullStatus || this.status.state !== 'room_full') {
      this.emitStatus({
        state: 'connecting',
        mode: this.config.mode,
        room: this.activeRoom,
        peerConnected: false,
        peerName: '',
        detail: '',
      });
    }

    // Derive hashed room ID (for public relay) + 256-bit AES-GCM E2EE key locally
    const hashRoomId = this.config.mode === 'relay';
    const session = await createRoomCryptoSession(this.activeRoom, hashRoomId);
    if (this.disposed || myGen !== this.connectGen || !this.config?.enabled) return;
    this.cryptoSession = session;

    const fullUrl = buildSocketUrl(this.activeBaseUrl, session.wireRoomId);
    if (!fullUrl) {
      this.emitStatus({
        state: 'error',
        mode: this.config.mode,
        room: this.activeRoom,
        peerConnected: false,
        peerName: '',
        detail: 'invalid_url',
      });
      return;
    }

    let ws: CoworkSocketTransport;
    try {
      ws = openCoworkTransport(fullUrl);
    } catch {
      this.emitStatus({
        state: 'error',
        mode: this.config.mode,
        room: this.activeRoom,
        peerConnected: false,
        peerName: '',
        detail: 'connect_failed',
      });
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      // Zero-knowledge join: send ONLY hashed room ID + ephemeral session ID (no nickname/skin in plaintext!)
      this.sendRaw({
        type: 'join',
        room: session.wireRoomId,
        peerId: this.peerId,
      });
      this.heartbeatTimer = window.setInterval(() => {
        if (this.ws === ws && ws.isOpen()) {
          this.sendRaw({ type: 'ping', ts: Date.now() });
        }
      }, 20_000);
    };

    ws.onmessage = (rawData) => {
      if (this.ws !== ws || typeof rawData !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData);
      } catch {
        return;
      }
      void this.handleMessage(msg, ws);
    };

    ws.onerror = () => {
      // Handled cleanly in onclose
    };

    ws.onclose = (reason) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      if (this.peerConnected) {
        this.peerConnected = false;
        this.peerName = '';
        this.callbacks.onPeerLeft('peer');
      }
      if (!this.disposed && this.config?.enabled) {
        if (this.status.state !== 'room_full') {
          this.emitStatus({
            state: 'error',
            mode: this.config.mode,
            room: this.activeRoom,
            peerConnected: false,
            peerName: '',
            detail: reason ? `reconnecting: ${reason}` : 'reconnecting',
          });
          this.scheduleReconnect();
        }
      }
    };
  }

  private scheduleReconnect(fixedDelayMs?: number, preserveRoomFullStatus = false): void {
    if (this.disposed || !this.config?.enabled) return;
    if (this.reconnectTimer !== null) return;
    this.reconnectAttempts += 1;
    const delayMs =
      typeof fixedDelayMs === 'number'
        ? fixedDelayMs
        : Math.min(5000, 1200 + this.reconnectAttempts * 900);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectNow(preserveRoomFullStatus);
    }, delayMs);
  }

  private sendLocalProfileEncrypted(): void {
    const profile = this.localProfile ?? {
      nickname: this.config?.nickname || '',
      catBreed: 'black',
      renderMode: '3d',
      collarColor: 'none',
      headphoneMode: 'off',
      keyboardLayout: '65',
      keyboardOrientation: 'cat',
      tailKeyMode: 'smart',
      tailKeyIds: [],
    };
    this.sendEncrypted({
      type: 'profile',
      nickname: profile.nickname,
      profile,
    });
  }

  private async handleMessage(msg: Record<string, unknown>, originWs: CoworkSocketTransport): Promise<void> {
    if (this.ws !== originWs) return;
    const kind = String(msg.type || '');
    const mode = this.config?.mode ?? 'relay';

    switch (kind) {
      case 'welcome': {
        const peers = Array.isArray(msg.peers) ? (msg.peers as CoworkPeerInfo[]) : [];
        if (peers.length > 0) {
          const peer = peers[0];
          this.peerConnected = true;
          this.peerName = peer.nickname || peer.profile?.nickname || '';
          this.callbacks.onPeerJoined(peer);
          // Exchange full profile & nickname inside an E2EE sealed packet
          this.sendLocalProfileEncrypted();
          this.emitStatus({
            state: 'connected',
            mode,
            room: this.activeRoom,
            peerConnected: true,
            peerName: this.peerName,
            detail: this.cryptoSession?.e2eeEnabled ? 'e2ee' : '',
          });
        } else {
          this.peerConnected = false;
          this.peerName = '';
          this.emitStatus({
            state: 'waiting',
            mode,
            room: this.activeRoom,
            peerConnected: false,
            peerName: '',
            detail: this.cryptoSession?.e2eeEnabled ? 'e2ee' : '',
          });
        }
        break;
      }

      case 'peer_joined': {
        const peer = msg.peer as CoworkPeerInfo | undefined;
        if (!peer) return;
        this.peerConnected = true;
        this.peerName = peer.nickname || peer.profile?.nickname || '';
        this.callbacks.onPeerJoined(peer);
        // Send our encrypted profile immediately so the newly joined peer gets our skin & nickname
        this.sendLocalProfileEncrypted();
        this.emitStatus({
          state: 'connected',
          mode,
          room: this.activeRoom,
          peerConnected: true,
          peerName: this.peerName,
          detail: this.cryptoSession?.e2eeEnabled ? 'e2ee' : '',
        });
        break;
      }

      case 'peer_left': {
        const leftId = String(msg.peerId || 'peer');
        this.peerConnected = false;
        this.peerName = '';
        this.callbacks.onPeerLeft(leftId);
        this.emitStatus({
          state: 'waiting',
          mode,
          room: this.activeRoom,
          peerConnected: false,
          peerName: '',
          detail: this.cryptoSession?.e2eeEnabled ? 'e2ee' : '',
        });
        break;
      }

      case 'room_full': {
        this.emitStatus({
          state: 'room_full',
          mode,
          room: this.activeRoom,
          peerConnected: false,
          peerName: '',
          detail: 'room_full',
        });
        this.closeSocketOnly();
        // Gently retry in case an abrupt app restart/update left a stale socket awaiting relay heartbeat cleanup
        this.scheduleReconnect(6000, true);
        break;
      }

      case 'error': {
        this.emitStatus({
          state: 'error',
          mode,
          room: this.activeRoom,
          peerConnected: false,
          peerName: '',
          detail: String(msg.code || msg.message || 'error'),
        });
        break;
      }

      case 'relay': {
        const rawPayload = msg.payload as Record<string, unknown> | undefined;
        if (!rawPayload || typeof rawPayload !== 'object') return;
        let payload: Record<string, unknown> | null = rawPayload;
        if (rawPayload.type === 'sealed') {
          if (!this.cryptoSession) return;
          payload = await this.cryptoSession.open(rawPayload);
          if (!payload || this.ws !== originWs) return;
        }
        this.handleDecryptedPayload(payload);
        break;
      }
    }
  }

  private handleDecryptedPayload(payload: Record<string, unknown>): void {
    const pType = String(payload.type || '');
    if (pType === 'profile') {
      const prof = (payload.profile as Partial<CoworkPeerProfile>) || {};
      const nick =
        typeof payload.nickname === 'string'
          ? payload.nickname
          : typeof prof.nickname === 'string'
            ? prof.nickname
            : undefined;
      if (nick !== undefined && nick !== this.peerName) {
        this.peerName = nick;
        this.emitStatus({
          ...this.status,
          peerName: this.peerName,
        });
      }
      this.callbacks.onPeerProfile(prof, nick);
    } else if (pType === 'input' && payload.ev && typeof payload.ev === 'object') {
      this.callbacks.onPeerInput(payload.ev as CoworkInputEvent);
    } else if (pType === 'privacy') {
      this.callbacks.onPeerPrivacy(Boolean(payload.active));
    } else if (pType === 'interact' && typeof payload.action === 'string') {
      this.callbacks.onPeerInteract(payload.action as CoworkInteractAction);
    } else if (pType === 'bubble' && typeof payload.text === 'string') {
      this.callbacks.onPeerBubble({
        text: payload.text,
        emoji: typeof payload.emoji === 'string' ? payload.emoji : undefined,
        ttlMs: typeof payload.ttlMs === 'number' ? payload.ttlMs : undefined,
        source: typeof payload.source === 'string' ? payload.source : undefined,
      });
    } else if (pType === 'pomo' && typeof payload.state === 'string') {
      this.callbacks.onPeerPomo({
        state: payload.state as CoworkPomoEvent['state'],
        durationSec: Number(payload.durationSec || 0),
        startedAt: Number(payload.startedAt || Date.now()),
      });
    }
  }

  private sendEncrypted(payload: Record<string, unknown>): void {
    const ws = this.ws;
    const session = this.cryptoSession;
    if (!ws || !ws.isOpen()) return;
    if (!session || !session.e2eeEnabled) {
      this.sendRaw(payload);
      return;
    }
    void session
      .seal(payload)
      .then((sealed) => {
        if (this.ws === ws && ws.isOpen()) {
          this.sendRaw(sealed);
        }
      })
      .catch(() => {});
  }

  private sendRaw(obj: Record<string, unknown>): void {
    if (!this.ws || !this.ws.isOpen()) return;
    try {
      this.ws.send(JSON.stringify(obj));
    } catch {
      // ignore transient write failure
    }
  }

  private emitStatus(next: CoworkStatusSnapshot): void {
    this.status = next;
    const key = JSON.stringify(next);
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.callbacks.onStatusChange(next);
  }
}
