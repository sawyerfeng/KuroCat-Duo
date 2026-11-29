import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { DEFAULT_TAIL_KEY_IDS, type KeyboardOrientation, type TailKeyMode } from './catEngine';
import { DEFAULT_BUILTIN_CATS, type CatSkinConfig } from './catSkins';
import type { KeyboardLayoutId } from './keyboardLayout';
import {
  buildCoworkInviteCode,
  generateRoomCode,
  normalizeRoomCode,
  parseCoworkInviteCode,
  type CoworkLayout,
  type CoworkMode,
  type CoworkStatusPreset,
  type CoworkStatusSnapshot,
} from './coworkClient';
import {
  applyDomTranslations,
  isMacPlatform,
  localizeBreedName,
  normalizeLanguageSetting,
  setActiveLocale,
  t,
} from './i18n';

interface AppSettings {
  x: number | null;
  y: number | null;
  scale: number;
  opacity?: number;
  alwaysOnTop: boolean;
  clickThroughLocked: boolean;
  showKeyBubbles: boolean;
  soundEnabled: boolean;
  typingSoundEnabled?: boolean;
  autostart: boolean;
  catBreed: string;
  mcpEnabled: boolean;
  mcpPort: number;
  keyboardLayout: KeyboardLayoutId;
  keyboardOrientation: KeyboardOrientation;
  privacyPasswordGuard: boolean;
  tailKeyMode: TailKeyMode;
  tailKeyIds: string[];
  obsEnabled: boolean;
  obsPort: number;
  obsHidePet: boolean;
  liveCaptureEnabled?: boolean;
  liveChromaColor?: 'blue' | 'green' | 'magenta';
  liveHidePet?: boolean;
  renderMode?: '2d' | '3d';
  collarColor?: 'none' | 'red' | 'blue' | 'pink' | 'green';
  headphoneMode?: 'auto' | 'on' | 'off';
  fpsCap?: number;
  language?: string;
  coworkEnabled?: boolean;
  coworkMode?: CoworkMode;
  coworkRelayUrl?: string;
  coworkRoomCode?: string;
  coworkLanPort?: number;
  coworkLanHostUrl?: string;
  coworkNickname?: string;
  coworkPrivacyMask?: boolean;
  coworkSyncAi?: boolean;
  coworkLayout?: CoworkLayout;
  coworkStatus?: CoworkStatusPreset;
  coworkStatusText?: string;
  offworkEnabled?: boolean;
  offworkTime?: string;
}

interface TailscalePeerInfo {
  name: string;
  dnsName: string;
  ip: string;
  online: boolean;
}

interface CoworkHostInfo {
  running: boolean;
  port: number;
  lanIp: string;
  wsUrl: string;
  localUrl: string;
  roomPin: string;
  peerCount: number;
  tailscaleIp?: string | null;
  tailscaleDns?: string | null;
  tailscaleWsUrl?: string | null;
  tailscaleDnsWsUrl?: string | null;
  tailscalePeers?: TailscalePeerInfo[];
}

interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  assetName: string | null;
  downloadUrl: string | null;
  assetSha256: string | null;
  assetSize: number | null;
  installKind: string;
  notesSummary: string;
}

interface UpdateProgressEvent {
  stage: 'checking' | 'available' | 'up_to_date' | 'downloading' | 'verifying' | 'installing' | 'error';
  message: string;
  info?: UpdateInfo | null;
}

interface AdminStatus {
  supported: boolean;
  elevated: boolean;
  macInputDiag?: boolean;
}

type MenuTabId = 'appearance' | 'interact' | 'cowork' | 'system';

let settings: AppSettings = {
  x: null,
  y: null,
  scale: 1,
  opacity: 1,
  alwaysOnTop: true,
  clickThroughLocked: false,
  showKeyBubbles: true,
  soundEnabled: true,
  typingSoundEnabled: false,
  autostart: false,
  catBreed: 'black',
  mcpEnabled: true,
  mcpPort: 27420,
  keyboardLayout: '65',
  keyboardOrientation: 'cat',
  privacyPasswordGuard: true,
  tailKeyMode: 'smart',
  tailKeyIds: [...DEFAULT_TAIL_KEY_IDS],
  obsEnabled: false,
  obsPort: 27421,
  obsHidePet: false,
  liveCaptureEnabled: false,
  liveChromaColor: 'blue',
  liveHidePet: false,
  renderMode: '3d',
  collarColor: 'none',
  headphoneMode: 'off',
  fpsCap: 0,
  language: 'auto',
  coworkEnabled: false,
  coworkMode: 'relay',
  coworkRelayUrl: 'ws://127.0.0.1:27423',
  coworkRoomCode: '',
  coworkLanPort: 27422,
  coworkLanHostUrl: '',
  coworkNickname: '',
  coworkPrivacyMask: true,
  coworkSyncAi: true,
  coworkLayout: 'shared',
};

let catList: CatSkinConfig[] = [...DEFAULT_BUILTIN_CATS];
let resolvedBackendLocale: string | null = null;
let sliderDragging = false;
let opacitySliderDragging = false;
let currentAppVersion = '1.0.8';
let cachedUpdateInfo: UpdateInfo | null = null;
let updateBusy = false;
let activeTab: MenuTabId = 'appearance';
let settingsPatchSeq = 0;
let adminStatus: AdminStatus = { supported: false, elevated: false, macInputDiag: false };

const menuEl = document.getElementById('context-menu') as HTMLDivElement;
const tabBodyEl = document.getElementById('menu-tab-body') as HTMLDivElement | null;
const breedPillsEl = document.getElementById('breed-pills') as HTMLDivElement;
const scaleSliderEl = document.getElementById('scale-slider') as HTMLInputElement;
const scaleValueEl = document.getElementById('scale-value') as HTMLButtonElement;
const opacitySliderEl = document.getElementById('opacity-slider') as HTMLInputElement | null;
const opacityValueEl = document.getElementById('opacity-value') as HTMLButtonElement | null;
const tailModeBadgeEl = document.getElementById('tail-mode-badge') as HTMLSpanElement;
const tailKeysCountEl = document.getElementById('tail-keys-count') as HTMLSpanElement;
const btnOpenTailPickerEl = document.getElementById('btn-open-tail-picker') as HTMLButtonElement | null;
const langSelectEl = document.getElementById('lang-select') as HTMLSelectElement | null;
const btnHeaderAdminEl = document.getElementById('btn-header-admin') as HTMLButtonElement | null;
const btnRestartAdminEl = document.getElementById('btn-restart-admin') as HTMLButtonElement | null;
const adminRestartLabelEl = document.getElementById('admin-restart-label') as HTMLSpanElement | null;
const btnMacInputDiagEl = document.getElementById('btn-mac-input-diag') as HTMLButtonElement | null;
const macInputDiagLabelEl = document.getElementById('mac-input-diag-label') as HTMLSpanElement | null;
const btnHeaderLockEl = document.getElementById('btn-header-lock') as HTMLButtonElement | null;
const mcpCardBodyEl = document.getElementById('mcp-card-body') as HTMLDivElement | null;
const obsCardBodyEl = document.getElementById('obs-card-body') as HTMLDivElement | null;
const obsPortPillEl = document.getElementById('obs-port-pill') as HTMLSpanElement | null;
const liveCardBodyEl = document.getElementById('live-card-body') as HTMLDivElement | null;
const btnCheckUpdateEl = document.getElementById('btn-check-update') as HTMLButtonElement | null;
const lockKbdEl = document.getElementById('lock-kbd') as HTMLElement | null;

// Co-Work elements
const coworkStatusDotEl = document.getElementById('cowork-status-dot') as HTMLSpanElement | null;
const coworkStatusBadgeEl = document.getElementById('cowork-status-badge') as HTMLSpanElement | null;
const coworkNicknameInputEl = document.getElementById('cowork-nickname-input') as HTMLInputElement | null;
const coworkPanelCreateEl = document.getElementById('cowork-panel-create') as HTMLDivElement | null;
const coworkPanelJoinEl = document.getElementById('cowork-panel-join') as HTMLDivElement | null;
const coworkCreateRelayWrapEl = document.getElementById('cowork-create-relay-wrap') as HTMLDivElement | null;
const coworkRelayUrlEl = document.getElementById('cowork-relay-url') as HTMLInputElement | null;
const coworkRoomCodeEl = document.getElementById('cowork-room-code') as HTMLInputElement | null;
const coworkLanPortEl = document.getElementById('cowork-lan-port') as HTMLInputElement | null;
const coworkDirectAdvEl = document.getElementById('cowork-direct-adv') as HTMLDetailsElement | null;
const coworkCreateTsBadgeEl = document.getElementById('cowork-create-ts-badge') as HTMLSpanElement | null;
const coworkInvitePreviewEl = document.getElementById('cowork-invite-preview') as HTMLSpanElement | null;
const coworkInviteLanAltEl = document.getElementById('cowork-invite-lan-alt') as HTMLDivElement | null;
const coworkLanAltAddrEl = document.getElementById('cowork-lan-alt-addr') as HTMLSpanElement | null;
const btnCoworkCreateLabelEl = document.getElementById('btn-cowork-create-label') as HTMLSpanElement | null;
const btnCoworkStopCreateEl = document.getElementById('btn-cowork-stop-create') as HTMLButtonElement | null;
const coworkJoinInputEl = document.getElementById('cowork-join-input') as HTMLInputElement | null;
const coworkJoinParsePillEl = document.getElementById('cowork-join-parse-pill') as HTMLDivElement | null;
const coworkJoinRoomWrapEl = document.getElementById('cowork-join-room-wrap') as HTMLDivElement | null;
const coworkJoinRoomCodeEl = document.getElementById('cowork-join-room-code') as HTMLInputElement | null;
const btnCoworkJoinLabelEl = document.getElementById('btn-cowork-join-label') as HTMLSpanElement | null;
const btnCoworkStopJoinEl = document.getElementById('btn-cowork-stop-join') as HTMLButtonElement | null;
const coworkTsPeersWrapEl = document.getElementById('cowork-ts-peers-wrap') as HTMLDivElement | null;
const coworkTsPeersListEl = document.getElementById('cowork-ts-peers-list') as HTMLDivElement | null;
const coworkCustomBubbleEl = document.getElementById('cowork-custom-bubble') as HTMLInputElement | null;
const coworkCustomStatusEl = document.getElementById('cowork-custom-status') as HTMLInputElement | null;
const offworkTimePillEl = document.getElementById('offwork-time-pill') as HTMLSpanElement | null;
const offworkBodyEl = document.getElementById('offwork-body') as HTMLDivElement | null;
const offworkTimeInputEl = document.getElementById('offwork-time-input') as HTMLInputElement | null;
const coworkLedgerEl = document.getElementById('cowork-session-ledger') as HTMLDivElement | null;

type CoworkRoleTab = 'create' | 'join';
type CoworkCreateChannel = 'direct' | 'relay';

let coworkRoleTab: CoworkRoleTab | null = null;
let coworkCreateChannel: CoworkCreateChannel | null = null;
let latestPrimaryInviteCode = '';
let latestLanInviteCode = '';

let coworkStatus: CoworkStatusSnapshot = {
  state: 'off',
  mode: 'relay',
  room: '',
  peerConnected: false,
  peerName: '',
  detail: '',
};
let coworkHostInfo: CoworkHostInfo | null = null;

function formatLedgerDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

function renderCoworkStatus(): void {
  if (!coworkStatusDotEl || !coworkStatusBadgeEl) return;
  coworkStatusDotEl.classList.remove('is-online', 'is-waiting', 'is-error');
  if (coworkLedgerEl) {
    const secs = coworkStatus.sessionSeconds ?? 0;
    const keys = coworkStatus.togetherKeys ?? 0;
    const showLedger = Boolean(settings.coworkEnabled && (secs > 0 || keys > 0 || coworkStatus.peerConnected));
    coworkLedgerEl.classList.toggle('hidden', !showLedger);
    if (showLedger) {
      coworkLedgerEl.textContent = t('cowork.ledger_text', {
        time: formatLedgerDuration(secs),
        keys: keys.toLocaleString(),
      });
    }
  }
  if (!settings.coworkEnabled || coworkStatus.state === 'off') {
    coworkStatusBadgeEl.textContent = t('cowork.status_off');
    return;
  }
  switch (coworkStatus.state) {
    case 'connected':
      coworkStatusDotEl.classList.add('is-online');
      coworkStatusBadgeEl.textContent = coworkStatus.peerName
        ? `${t('cowork.status_connected')} · ${coworkStatus.peerName}`
        : t('cowork.status_connected');
      break;
    case 'waiting':
      coworkStatusDotEl.classList.add('is-waiting');
      coworkStatusBadgeEl.textContent = coworkStatus.room
        ? `${t('cowork.status_waiting')} · ${coworkStatus.room}`
        : t('cowork.status_waiting');
      break;
    case 'connecting':
      coworkStatusDotEl.classList.add('is-waiting');
      coworkStatusBadgeEl.textContent = t('cowork.status_connecting');
      break;
    case 'room_full':
      coworkStatusDotEl.classList.add('is-error');
      coworkStatusBadgeEl.textContent = t('cowork.status_room_full');
      break;
    default:
      coworkStatusDotEl.classList.add('is-error');
      coworkStatusBadgeEl.textContent = t('cowork.status_error');
      coworkStatusBadgeEl.title = coworkStatus.detail || '';
      break;
  }
}

function getEffectiveCoworkRole(): CoworkRoleTab {
  if (coworkRoleTab) return coworkRoleTab;
  return settings.coworkMode === 'lan_join' ? 'join' : 'create';
}

function getEffectiveCreateChannel(): CoworkCreateChannel {
  if (coworkCreateChannel) return coworkCreateChannel;
  if (settings.coworkMode === 'lan_host') return 'direct';
  if (settings.coworkMode === 'relay' && settings.coworkRelayUrl && !/^ws:\/\/127\.0\.0\.1:27423\/?$/i.test(settings.coworkRelayUrl.trim())) {
    return 'relay';
  }
  return settings.coworkMode === 'relay' ? 'relay' : 'direct';
}

function updateCoworkInvitePreview(): void {
  const channel = getEffectiveCreateChannel();
  const portNum = Number(coworkLanPortEl?.value || settings.coworkLanPort || 27422);
  const port = Number.isFinite(portNum) && portNum >= 1024 && portNum <= 65535 ? Math.round(portNum) : 27422;
  const room = normalizeRoomCode(coworkRoomCodeEl?.value || settings.coworkRoomCode || '') || (channel === 'direct' ? 'LAN' : 'CAT');

  if (channel === 'relay') {
    const relayUrl = (coworkRelayUrlEl?.value || settings.coworkRelayUrl || '').trim();
    latestPrimaryInviteCode = buildCoworkInviteCode({
      kind: 'relay',
      address: relayUrl,
      roomCode: room,
    });
    latestLanInviteCode = '';
    coworkCreateTsBadgeEl?.classList.add('hidden');
    coworkInviteLanAltEl?.classList.add('hidden');
    if (coworkInvitePreviewEl) {
      coworkInvitePreviewEl.textContent = latestPrimaryInviteCode || t('cowork.invite_need_relay');
      coworkInvitePreviewEl.title = latestPrimaryInviteCode;
    }
    return;
  }

  // Direct channel (Tailscale preferred when installed; falls back cleanly to LAN IP)
  const tsAddr = coworkHostInfo?.tailscaleDnsWsUrl || coworkHostInfo?.tailscaleWsUrl || '';
  const lanAddr = coworkHostInfo?.wsUrl || `ws://127.0.0.1:${port}`;
  const hasTs = Boolean(tsAddr);
  latestPrimaryInviteCode = buildCoworkInviteCode({
    kind: 'direct',
    address: hasTs ? tsAddr : lanAddr,
    roomCode: room,
  });
  latestLanInviteCode = hasTs
    ? buildCoworkInviteCode({ kind: 'direct', address: lanAddr, roomCode: room })
    : '';
  coworkCreateTsBadgeEl?.classList.toggle('hidden', !hasTs);
  if (coworkInvitePreviewEl) {
    coworkInvitePreviewEl.textContent = latestPrimaryInviteCode;
    coworkInvitePreviewEl.title = latestPrimaryInviteCode;
  }
  if (coworkInviteLanAltEl && coworkLanAltAddrEl) {
    coworkInviteLanAltEl.classList.toggle('hidden', !latestLanInviteCode);
    if (latestLanInviteCode) {
      coworkLanAltAddrEl.textContent = latestLanInviteCode;
      coworkLanAltAddrEl.title = latestLanInviteCode;
    }
  }
}

function updateJoinInputPreview(): void {
  const raw = (coworkJoinInputEl?.value || '').trim();
  if (!raw) {
    coworkJoinParsePillEl?.classList.add('hidden');
    coworkJoinRoomWrapEl?.classList.add('hidden');
    return;
  }
  const parsed = parseCoworkInviteCode(raw);
  if (!parsed) {
    if (coworkJoinParsePillEl) {
      coworkJoinParsePillEl.classList.remove('hidden');
      coworkJoinParsePillEl.classList.add('is-error');
      coworkJoinParsePillEl.textContent = t('cowork.parse_invalid');
    }
    coworkJoinRoomWrapEl?.classList.add('hidden');
    return;
  }
  if (coworkJoinParsePillEl) {
    coworkJoinParsePillEl.classList.remove('hidden', 'is-error');
    const hostDisplay = parsed.url.replace(/^wss?:\/\//i, '');
    const modeTag = parsed.kind === 'direct' ? t('cowork.parse_tag_direct') : t('cowork.parse_tag_relay');
    const roomPart = parsed.roomCode ? ` · ${parsed.roomCode}` : '';
    coworkJoinParsePillEl.textContent = `✓ ${modeTag} · ${hostDisplay}${roomPart}`;
    coworkJoinParsePillEl.title = coworkJoinParsePillEl.textContent;
  }
  // Only show separate room-code box if the user typed a bare address without a kuro:// room code
  coworkJoinRoomWrapEl?.classList.toggle('hidden', parsed.fromInviteUri || Boolean(parsed.roomCode));
}

function renderTailscaleInfo(info: CoworkHostInfo | null): void {
  updateCoworkInvitePreview();
  if (coworkTsPeersWrapEl && coworkTsPeersListEl) {
    const peers = Array.isArray(info?.tailscalePeers) ? info.tailscalePeers : [];
    const port = info?.port || settings.coworkLanPort || 27422;
    coworkTsPeersListEl.innerHTML = '';
    if (peers.length === 0) {
      coworkTsPeersWrapEl.classList.add('hidden');
      return;
    }
    coworkTsPeersWrapEl.classList.remove('hidden');
    for (const peer of peers.slice(0, 8)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cowork-ts-peer-btn${peer.online ? ' is-online' : ''}`;
      const targetHost = peer.dnsName || peer.ip;
      btn.dataset.tsPeerUrl = `ws://${targetHost}:${port}`;
      btn.title = `ws://${peer.ip}:${port}`;
      btn.textContent = `${peer.online ? '🟢' : '⚪'} ${peer.name}`;
      coworkTsPeersListEl.appendChild(btn);
    }
  }
}

async function refreshCoworkHostInfo(): Promise<void> {
  try {
    coworkHostInfo = await invoke<CoworkHostInfo>('get_cowork_host_info');
    renderTailscaleInfo(coworkHostInfo);
  } catch {
    renderTailscaleInfo(null);
  }
}

function readCoworkCreatePatch(): Partial<AppSettings> {
  const channel = getEffectiveCreateChannel();
  const mode: CoworkMode = channel === 'direct' ? 'lan_host' : 'relay';
  let roomCode = normalizeRoomCode(coworkRoomCodeEl?.value ?? settings.coworkRoomCode ?? '');
  if (!roomCode) {
    roomCode = channel === 'direct' ? 'LAN' : generateRoomCode();
    if (coworkRoomCodeEl) coworkRoomCodeEl.value = roomCode;
  }
  const portNum = Number(coworkLanPortEl?.value || settings.coworkLanPort || 27422);
  const coworkLanPort = Number.isFinite(portNum) && portNum >= 1024 && portNum <= 65535 ? Math.round(portNum) : 27422;
  return {
    coworkMode: mode,
    coworkNickname: (coworkNicknameInputEl?.value ?? settings.coworkNickname ?? '').trim().slice(0, 24),
    coworkRelayUrl: (coworkRelayUrlEl?.value ?? settings.coworkRelayUrl ?? 'ws://127.0.0.1:27423').trim(),
    coworkRoomCode: roomCode,
    coworkLanPort,
  };
}

function formatBreedPillLabel(cat: CatSkinConfig): string {
  const displayName = localizeBreedName(cat.id, cat.name, cat.builtin);
  if (cat.emoji) {
    return displayName.startsWith(cat.emoji) ? displayName : `${cat.emoji} ${displayName}`;
  }
  return `🐱 ${displayName}`;
}

function formatHeaderCatName(cat: CatSkinConfig): string {
  const emoji = cat.emoji || '🐱';
  const displayName = localizeBreedName(cat.id, cat.name, cat.builtin);
  const bareName =
    cat.emoji && displayName.startsWith(cat.emoji)
      ? displayName.slice(cat.emoji.length).trimStart()
      : displayName;
  return `${emoji} KuroCatDuo · ${bareName}`;
}

function switchTab(nextTab: MenuTabId): void {
  activeTab = nextTab;
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    const isActive = btn.dataset.tab === activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  document.querySelectorAll<HTMLElement>('[data-tab-panel]').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.tabPanel !== activeTab);
  });
  if (tabBodyEl) {
    tabBodyEl.scrollTop = 0;
  }
}

function renderFooterUpdateState(customLabel?: string, ready = false): void {
  const hint = document.getElementById('update-hint');
  const isReady = ready || Boolean(cachedUpdateInfo?.hasUpdate);
  if (btnCheckUpdateEl) {
    btnCheckUpdateEl.classList.toggle('update-ready', isReady);
  }
  if (!hint) return;
  if (customLabel) {
    hint.textContent = customLabel;
  } else if (cachedUpdateInfo?.hasUpdate) {
    hint.textContent = `⬆ ${t('menu.update_ready', { ver: cachedUpdateInfo.latestVersion })}`;
  } else {
    hint.textContent = t('menu.check_update', { ver: currentAppVersion });
  }
}

function closeMenu(): void {
  void invoke('close_context_menu');
}

function updateScaleSliderVisual(scaleVal: number): void {
  const pctNum = Math.round(Math.max(20, Math.min(150, scaleVal * 100)));
  if (scaleSliderEl) {
    scaleSliderEl.value = String(pctNum);
    const fillPct = ((pctNum - 20) / (150 - 20)) * 100;
    scaleSliderEl.style.setProperty('--pct', `${fillPct.toFixed(1)}%`);
  }
  if (scaleValueEl) {
    scaleValueEl.textContent = `${pctNum}%`;
  }
}

function normalizeOpacity(opacityVal: number | undefined): number {
  if (typeof opacityVal !== 'number' || !Number.isFinite(opacityVal)) return 1;
  const normalized = opacityVal >= 10 && opacityVal <= 100 ? opacityVal / 100 : opacityVal;
  return Math.max(0.2, Math.min(1, normalized));
}

function updateOpacitySliderVisual(opacityVal: number | undefined): void {
  const pctNum = Math.round(normalizeOpacity(opacityVal) * 100);
  if (opacitySliderEl) {
    opacitySliderEl.value = String(pctNum);
    const fillPct = ((pctNum - 20) / (100 - 20)) * 100;
    opacitySliderEl.style.setProperty('--pct', `${fillPct.toFixed(1)}%`);
  }
  if (opacityValueEl) {
    opacityValueEl.textContent = `${pctNum}%`;
  }
}

function renderBreedPills(): void {
  if (!breedPillsEl) return;
  breedPillsEl.innerHTML = '';
  for (const cat of catList) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'breed-pill';
    btn.dataset.breed = cat.id;
    const label = formatBreedPillLabel(cat);
    btn.textContent = label;
    btn.title = label;
    const accent = cat.accentColor || (cat.id === 'ragdoll' ? '#7ac7ff' : '#c8f538');
    btn.style.setProperty('--pill-accent', accent);
    btn.classList.toggle('active', cat.id === settings.catBreed);
    breedPillsEl.appendChild(btn);
  }
}

function setToggleSwitch(id: string, on: boolean): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('is-on', on);
  el.setAttribute('aria-checked', on ? 'true' : 'false');
}

function syncUI(): void {
  setActiveLocale(settings.language, resolvedBackendLocale);
  applyDomTranslations();

  if (lockKbdEl) {
    lockKbdEl.textContent = isMacPlatform() ? 'Option' : 'Alt';
  }

  setToggleSwitch('sw-privacy', settings.privacyPasswordGuard !== false);
  setToggleSwitch('sw-bubbles', settings.showKeyBubbles);
  setToggleSwitch('sw-lock', settings.clickThroughLocked);
  setToggleSwitch('sw-sound', settings.soundEnabled);
  setToggleSwitch('sw-typing-sound', Boolean(settings.typingSoundEnabled));
  setToggleSwitch('sw-top', settings.alwaysOnTop);
  setToggleSwitch('sw-autostart', settings.autostart);
  setToggleSwitch('sw-mcp', settings.mcpEnabled);
  setToggleSwitch('sw-obs', Boolean(settings.obsEnabled));
  setToggleSwitch('sw-obs-hide', Boolean(settings.obsEnabled && settings.obsHidePet));
  setToggleSwitch('sw-live', Boolean(settings.liveCaptureEnabled));
  setToggleSwitch('sw-live-hide', Boolean(settings.liveCaptureEnabled && settings.liveHidePet));
  setToggleSwitch('sw-cowork', Boolean(settings.coworkEnabled));
  setToggleSwitch('sw-cowork-privacy', settings.coworkPrivacyMask !== false);
  setToggleSwitch('sw-cowork-ai', settings.coworkSyncAi !== false);
  setToggleSwitch('sw-offwork', Boolean(settings.offworkEnabled));

  const curStatus = settings.coworkStatus || '';
  document.querySelectorAll<HTMLButtonElement>('[data-coworkstatus]').forEach((btn) => {
    const val = btn.dataset.coworkstatus ?? '';
    btn.classList.toggle('active', val !== '' && val === curStatus);
  });
  const offworkTime = settings.offworkTime || '18:00';
  if (offworkTimePillEl) {
    offworkTimePillEl.textContent = offworkTime;
    offworkTimePillEl.classList.toggle('hidden', !settings.offworkEnabled);
  }
  offworkBodyEl?.classList.toggle('hidden', !settings.offworkEnabled);
  document.querySelectorAll<HTMLButtonElement>('[data-offworkpreset]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.offworkpreset === offworkTime);
  });

  const coworkLayout: CoworkLayout = settings.coworkLayout === 'dual' ? 'dual' : 'shared';
  document.querySelectorAll<HTMLButtonElement>('[data-coworklayout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.coworklayout === coworkLayout);
  });
  const roleTab = getEffectiveCoworkRole();
  const createChannel = getEffectiveCreateChannel();
  document.querySelectorAll<HTMLButtonElement>('[data-coworkrole]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.coworkrole === roleTab);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-coworkchannel]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.coworkchannel === createChannel);
  });
  coworkPanelCreateEl?.classList.toggle('hidden', roleTab !== 'create');
  coworkPanelJoinEl?.classList.toggle('hidden', roleTab !== 'join');
  coworkCreateRelayWrapEl?.classList.toggle('hidden', createChannel !== 'relay');
  coworkDirectAdvEl?.classList.toggle('hidden', createChannel !== 'direct');

  const isCoworkOn = Boolean(settings.coworkEnabled);
  if (btnCoworkCreateLabelEl) {
    btnCoworkCreateLabelEl.textContent = t(
      isCoworkOn ? 'cowork.btn_reconnect_room' : 'cowork.btn_start_room',
    );
  }
  if (btnCoworkJoinLabelEl) {
    btnCoworkJoinLabelEl.textContent = t(
      isCoworkOn ? 'cowork.btn_reconnect_room' : 'cowork.btn_join_room',
    );
  }
  btnCoworkStopCreateEl?.classList.toggle('hidden', !isCoworkOn);
  btnCoworkStopJoinEl?.classList.toggle('hidden', !isCoworkOn);

  const syncInputIfUnfocused = (el: HTMLInputElement | null, value: string) => {
    if (!el || document.activeElement === el) return;
    el.value = value;
  };
  syncInputIfUnfocused(coworkNicknameInputEl, settings.coworkNickname || '');
  syncInputIfUnfocused(coworkRelayUrlEl, settings.coworkRelayUrl || 'ws://127.0.0.1:27423');
  syncInputIfUnfocused(coworkRoomCodeEl, settings.coworkRoomCode || '');
  syncInputIfUnfocused(coworkLanPortEl, String(settings.coworkLanPort || 27422));
  syncInputIfUnfocused(coworkJoinRoomCodeEl, settings.coworkRoomCode || '');
  syncInputIfUnfocused(coworkCustomStatusEl, settings.coworkStatusText || '');
  syncInputIfUnfocused(offworkTimeInputEl, offworkTime);
  // Pre-fill Join input with the last connected invite code if empty
  if (coworkJoinInputEl && document.activeElement !== coworkJoinInputEl && !coworkJoinInputEl.value.trim()) {
    if (settings.coworkMode === 'lan_join' && settings.coworkLanHostUrl) {
      coworkJoinInputEl.value = buildCoworkInviteCode({
        kind: 'direct',
        address: settings.coworkLanHostUrl,
        roomCode: settings.coworkRoomCode || 'LAN',
      });
    } else if (
      settings.coworkMode === 'relay' &&
      settings.coworkRelayUrl &&
      settings.coworkRoomCode &&
      !/^ws:\/\/127\.0\.0\.1:27423\/?$/i.test(settings.coworkRelayUrl.trim())
    ) {
      coworkJoinInputEl.value = buildCoworkInviteCode({
        kind: 'relay',
        address: settings.coworkRelayUrl,
        roomCode: settings.coworkRoomCode,
      });
    }
  }
  updateCoworkInvitePreview();
  updateJoinInputPreview();
  renderCoworkStatus();

  if (btnHeaderLockEl) {
    btnHeaderLockEl.classList.toggle('is-locked', settings.clickThroughLocked);
    btnHeaderLockEl.setAttribute('aria-pressed', settings.clickThroughLocked ? 'true' : 'false');
  }

  const adminText = t(adminStatus.elevated ? 'menu.admin_ready' : 'menu.admin_restart');
  const macDiagText = t('menu.mac_input_diag');
  const showHeaderShield = adminStatus.supported || Boolean(adminStatus.macInputDiag);
  if (btnHeaderAdminEl) {
    btnHeaderAdminEl.classList.toggle('hidden', !showHeaderShield);
    btnHeaderAdminEl.classList.toggle('is-elevated', adminStatus.supported && adminStatus.elevated);
    btnHeaderAdminEl.disabled = adminStatus.supported && adminStatus.elevated;
    btnHeaderAdminEl.dataset.action = adminStatus.supported ? 'restart-admin' : 'mac-input-diag';
    const headerTip = adminStatus.supported ? adminText : macDiagText;
    btnHeaderAdminEl.title = headerTip;
    btnHeaderAdminEl.setAttribute('aria-label', headerTip);
  }
  if (btnRestartAdminEl) {
    btnRestartAdminEl.classList.toggle('hidden', !adminStatus.supported);
    btnRestartAdminEl.classList.toggle('is-elevated', adminStatus.elevated);
    btnRestartAdminEl.disabled = adminStatus.elevated;
    btnRestartAdminEl.title = adminText;
  }
  if (adminRestartLabelEl) {
    adminRestartLabelEl.textContent = adminText;
  }
  if (btnMacInputDiagEl) {
    btnMacInputDiagEl.classList.toggle('hidden', !adminStatus.macInputDiag);
    btnMacInputDiagEl.title = macDiagText;
  }
  if (macInputDiagLabelEl) {
    macInputDiagLabelEl.textContent = macDiagText;
  }

  // Conditionally reveal MCP, OBS & Live Capture bodies only when enabled
  if (mcpCardBodyEl) {
    mcpCardBodyEl.classList.toggle('hidden', !settings.mcpEnabled);
  }
  if (obsCardBodyEl) {
    obsCardBodyEl.classList.toggle('hidden', !settings.obsEnabled);
  }
  if (obsPortPillEl) {
    obsPortPillEl.textContent = `:${settings.obsPort || 27421}`;
    obsPortPillEl.classList.toggle('hidden', !settings.obsEnabled);
  }
  if (liveCardBodyEl) {
    liveCardBodyEl.classList.toggle('hidden', !settings.liveCaptureEnabled);
  }
  const liveChromaColor =
    settings.liveChromaColor === 'green' || settings.liveChromaColor === 'magenta'
      ? settings.liveChromaColor
      : 'blue';
  document.querySelectorAll<HTMLButtonElement>('[data-livechroma]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.livechroma === liveChromaColor);
  });

  const obsHint = document.getElementById('obs-copy-hint');
  if (obsHint && !obsHint.classList.contains('copied')) {
    obsHint.textContent = t('menu.obs_hint');
  }
  const mcpHint = document.getElementById('mcp-copy-hint');
  if (mcpHint && !mcpHint.classList.contains('copied')) {
    mcpHint.textContent = t('menu.copy_mcp');
  }
  const hooksHint = document.getElementById('hooks-copy-hint');
  if (hooksHint && !hooksHint.classList.contains('copied')) {
    hooksHint.textContent = t('menu.copy_hooks');
  }
  const shortcutHint = document.getElementById('shortcut-hint');
  if (shortcutHint && !shortcutHint.classList.contains('copied')) {
    shortcutHint.textContent = t('menu.desktop_shortcut_short');
  }

  if (!sliderDragging) {
    updateScaleSliderVisual(settings.scale);
  }
  if (!opacitySliderDragging) {
    updateOpacitySliderVisual(settings.opacity);
  }

  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  document.querySelectorAll<HTMLButtonElement>('[data-kblayout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kblayout === kbLayout);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-kborient]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kborient === kbOrient);
  });

  const fpsCap = settings.fpsCap === 30 ? '30' : '0';
  document.querySelectorAll<HTMLButtonElement>('[data-fpscap]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fpscap === fpsCap);
  });

  const langSetting = normalizeLanguageSetting(settings.language);
  if (langSelectEl) {
    langSelectEl.value = langSetting;
  }

  const tailMode: TailKeyMode =
    settings.tailKeyMode === 'custom' ||
    settings.tailKeyMode === 'edge' ||
    settings.tailKeyMode === 'off'
      ? settings.tailKeyMode
      : 'smart';
  const tailIds = Array.isArray(settings.tailKeyIds) ? settings.tailKeyIds : [...DEFAULT_TAIL_KEY_IDS];
  document.querySelectorAll<HTMLButtonElement>('[data-tailmode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tailmode === tailMode);
  });
  if (tailModeBadgeEl) {
    tailModeBadgeEl.textContent = t(`menu.tail_badge_${tailMode}`);
  }
  if (tailKeysCountEl) {
    tailKeysCountEl.textContent = t('menu.tail_keys_count', { count: tailIds.length });
  }
  if (btnOpenTailPickerEl) {
    btnOpenTailPickerEl.classList.toggle('hidden', tailMode !== 'custom');
  }

  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  renderBreedPills();

  const renderMode = settings.renderMode === '2d' ? '2d' : '3d';
  const collarColor =
    settings.collarColor === 'red' ||
    settings.collarColor === 'blue' ||
    settings.collarColor === 'pink' ||
    settings.collarColor === 'green'
      ? settings.collarColor
      : 'none';
  document.querySelectorAll<HTMLButtonElement>('[data-rendermode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rendermode === renderMode);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-collar]').forEach((btn) => {
    const isActive = btn.dataset.collar === collarColor;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });

  const isDafeiyu = settings.catBreed === 'dafeiyu';
  const styleCardEl = document.getElementById('style-card');
  if (styleCardEl) {
    styleCardEl.classList.toggle('hidden', isDafeiyu);
  }
  const renderModeRowEl = document.getElementById('render-mode-row');
  if (renderModeRowEl) {
    renderModeRowEl.classList.toggle('hidden', isDafeiyu);
  }
  const collarRowEl = document.getElementById('collar-row');
  if (collarRowEl) {
    collarRowEl.classList.toggle('hidden', renderMode === '2d' || isDafeiyu);
  }

  const headphoneMode =
    settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
      ? settings.headphoneMode
      : 'off';
  document.querySelectorAll<HTMLButtonElement>('[data-headphonemode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.headphonemode === headphoneMode);
  });
  const headphoneRowEl = document.getElementById('headphone-row');
  if (headphoneRowEl) {
    headphoneRowEl.classList.toggle('hidden', isDafeiyu);
  }

  const headerEl = document.getElementById('menu-header');
  if (headerEl && activeCat) {
    headerEl.textContent = formatHeaderCatName(activeCat);
    headerEl.style.color = activeCat.accentColor || '#c8f538';
  }

  if (!updateBusy) {
    renderFooterUpdateState();
  }
}

async function applySettingsPatch(patch: Partial<AppSettings>): Promise<void> {
  const seq = ++settingsPatchSeq;
  settings = { ...settings, ...patch };
  syncUI();
  try {
    const updated = await invoke<AppSettings>('update_settings', { patch: settings });
    if (seq !== settingsPatchSeq) return;
    settings = updated;
    syncUI();
  } catch (err) {
    console.error('Failed to update settings:', err);
  }
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

async function copyMcpConfig(): Promise<void> {
  const hint = document.getElementById('mcp-copy-hint');
  try {
    const jsonText = await invoke<string>('get_mcp_config');
    await copyText(jsonText);
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.copy_mcp');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to copy MCP config:', err);
  }
}

async function copyAgentHooksConfig(): Promise<void> {
  const hint = document.getElementById('hooks-copy-hint');
  try {
    const jsonText = await invoke<string>('get_agent_hooks_config');
    await copyText(jsonText);
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.copy_hooks');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to copy Agent hooks config:', err);
  }
}

async function copyObsUrl(): Promise<void> {
  const hint = document.getElementById('obs-copy-hint');
  try {
    if (!settings.obsEnabled) {
      await applySettingsPatch({ obsEnabled: true });
    }
    const url = await invoke<string>('get_obs_url');
    await copyText(url);
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.classList.remove('copied');
        hint.textContent = t('menu.obs_hint');
      }, 2000);
    }
  } catch (err) {
    console.error('Failed to copy OBS url:', err);
  }
}

async function createDesktopShortcut(): Promise<void> {
  const hint = document.getElementById('shortcut-hint');
  try {
    await invoke<string>('create_desktop_shortcut');
    if (hint) {
      hint.textContent = t('menu.created_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.desktop_shortcut_short');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to create shortcut:', err);
    if (hint) {
      hint.textContent = '✕';
      setTimeout(() => {
        hint.textContent = t('menu.desktop_shortcut_short');
      }, 1800);
    }
  }
}

async function triggerManualUpdateCheck(): Promise<void> {
  if (updateBusy) return;
  if (cachedUpdateInfo?.hasUpdate) {
    if (cachedUpdateInfo.downloadUrl) {
      updateBusy = true;
      renderFooterUpdateState(t('menu.checking_short'), true);
      closeMenu();
      try {
        await invoke('install_update', { info: cachedUpdateInfo });
      } catch {
        updateBusy = false;
        renderFooterUpdateState();
      }
      return;
    }
    if (cachedUpdateInfo.releaseUrl) {
      void invoke('open_release_page', { url: cachedUpdateInfo.releaseUrl });
      closeMenu();
      return;
    }
  }

  updateBusy = true;
  renderFooterUpdateState(t('menu.checking_short'), false);
  try {
    const info = await invoke<UpdateInfo>('check_for_update');
    updateBusy = false;
    if (info.hasUpdate) {
      cachedUpdateInfo = info;
      renderFooterUpdateState(`⬆ ${t('menu.update_ready', { ver: info.latestVersion })}`, true);
    } else {
      cachedUpdateInfo = info;
      renderFooterUpdateState(`✓ v${info.currentVersion}`, false);
      setTimeout(() => {
        renderFooterUpdateState();
      }, 2200);
    }
  } catch {
    updateBusy = false;
    renderFooterUpdateState('⚠ Retry', false);
    setTimeout(() => {
      renderFooterUpdateState();
    }, 2200);
  }
}

async function bootstrap(): Promise<void> {
  if (isMacPlatform()) {
    const shortcutBtn = document.getElementById('btn-desktop-shortcut');
    if (shortcutBtn) shortcutBtn.classList.add('hidden');
    const actionRow = document.getElementById('sys-action-row');
    if (actionRow) actionRow.classList.add('single-action');
  }

  let resolveInitReady!: () => void;
  const initReadyPromise = new Promise<void>((resolve) => {
    resolveInitReady = resolve;
  });

  // Register menu click delegation immediately so fast clicks right after side-menu
  // recreation (post 25s idle destroy) are queued behind initial IPC load rather than dropped.
  menuEl.addEventListener('click', (e) => {
    const tabBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.tab;
      if (next === 'appearance' || next === 'interact' || next === 'cowork' || next === 'system') {
        switchTab(next);
        if (next === 'cowork') {
          void refreshCoworkHostInfo();
        }
      }
      return;
    }

    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action], [data-breed], [data-rendermode], [data-collar], [data-headphonemode], [data-kblayout], [data-kborient], [data-tailmode], [data-fpscap], [data-livechroma], [data-coworkrole], [data-coworkchannel], [data-coworklayout], [data-coworkstatus], [data-offworkpreset], [data-cowork-bubble], [data-ts-peer-url]',
    );
    if (!target) return;

    void initReadyPromise.then(() => {
      const tsPeerUrl = target.dataset.tsPeerUrl;
      if (tsPeerUrl) {
        const pin = normalizeRoomCode(coworkJoinRoomCodeEl?.value || settings.coworkRoomCode || '') || 'LAN';
        if (coworkJoinInputEl) {
          coworkJoinInputEl.value = buildCoworkInviteCode({
            kind: 'direct',
            address: tsPeerUrl,
            roomCode: pin,
          });
        }
        updateJoinInputPreview();
        void applySettingsPatch({
          coworkNickname: (coworkNicknameInputEl?.value ?? settings.coworkNickname ?? '').trim().slice(0, 24),
          coworkMode: 'lan_join',
          coworkLanHostUrl: tsPeerUrl,
          coworkRoomCode: pin,
          coworkEnabled: true,
        }).then(() => {
          void invoke('cowork_action', { payload: { type: 'reconnect' } });
        });
        return;
      }
      const coworkLayoutAttr = target.dataset.coworklayout;
      if (coworkLayoutAttr === 'shared' || coworkLayoutAttr === 'dual') {
        void applySettingsPatch({ coworkLayout: coworkLayoutAttr });
        return;
      }

      const coworkRoleAttr = target.dataset.coworkrole;
      if (coworkRoleAttr === 'create' || coworkRoleAttr === 'join') {
        coworkRoleTab = coworkRoleAttr;
        syncUI();
        void refreshCoworkHostInfo();
        return;
      }

      const coworkChannelAttr = target.dataset.coworkchannel;
      if (coworkChannelAttr === 'direct' || coworkChannelAttr === 'relay') {
        coworkCreateChannel = coworkChannelAttr;
        const nextMode: CoworkMode = coworkChannelAttr === 'direct' ? 'lan_host' : 'relay';
        syncUI();
        void applySettingsPatch({ coworkMode: nextMode }).then(() => {
          void refreshCoworkHostInfo();
        });
        return;
      }

      const coworkStatusAttr = target.dataset.coworkstatus;
      if (coworkStatusAttr !== undefined) {
        const nextStatus: CoworkStatusPreset =
          coworkStatusAttr === ''
            ? ''
            : settings.coworkStatus === coworkStatusAttr
              ? ''
              : (coworkStatusAttr as CoworkStatusPreset);
        void applySettingsPatch({ coworkStatus: nextStatus });
        return;
      }

      const offworkPreset = target.dataset.offworkpreset;
      if (offworkPreset) {
        if (offworkTimeInputEl) offworkTimeInputEl.value = offworkPreset;
        void applySettingsPatch({ offworkEnabled: true, offworkTime: offworkPreset });
        return;
      }

      const quickBubble = target.dataset.coworkBubble;
      if (quickBubble) {
        void invoke('cowork_action', { payload: { type: 'send_bubble', text: quickBubble } });
        return;
      }
      const liveChromaAttr = target.dataset.livechroma;
      if (liveChromaAttr === 'blue' || liveChromaAttr === 'green' || liveChromaAttr === 'magenta') {
        void applySettingsPatch({ liveChromaColor: liveChromaAttr });
        return;
      }

      const fpsAttr = target.dataset.fpscap;
      if (fpsAttr === '0' || fpsAttr === '30') {
        void applySettingsPatch({ fpsCap: fpsAttr === '30' ? 30 : 0 });
        return;
      }

      const headphoneAttr = target.dataset.headphonemode;
      if (headphoneAttr === 'auto' || headphoneAttr === 'on' || headphoneAttr === 'off') {
        void applySettingsPatch({ headphoneMode: headphoneAttr });
        return;
      }

      const renderModeAttr = target.dataset.rendermode;
      if (renderModeAttr === '2d' || renderModeAttr === '3d') {
        void applySettingsPatch({ renderMode: renderModeAttr });
        return;
      }

      const collarAttr = target.dataset.collar;
      if (
        collarAttr === 'none' ||
        collarAttr === 'red' ||
        collarAttr === 'blue' ||
        collarAttr === 'pink' ||
        collarAttr === 'green'
      ) {
        void applySettingsPatch({ collarColor: collarAttr });
        return;
      }

      const kbLayoutAttr = target.dataset.kblayout;
      if (kbLayoutAttr === '65' || kbLayoutAttr === '108') {
        void applySettingsPatch({ keyboardLayout: kbLayoutAttr });
        return;
      }

      const kbOrientAttr = target.dataset.kborient;
      if (kbOrientAttr === 'cat' || kbOrientAttr === 'viewer') {
        void applySettingsPatch({ keyboardOrientation: kbOrientAttr });
        return;
      }

      const tailModeAttr = target.dataset.tailmode;
      if (
        tailModeAttr === 'smart' ||
        tailModeAttr === 'custom' ||
        tailModeAttr === 'edge' ||
        tailModeAttr === 'off'
      ) {
        void applySettingsPatch({ tailKeyMode: tailModeAttr });
        return;
      }

      const breedAttr = target.dataset.breed;
      if (breedAttr) {
        void applySettingsPatch({ catBreed: breedAttr });
        return;
      }

      switch (target.dataset.action) {
        case 'toggle-privacy':
          void applySettingsPatch({ privacyPasswordGuard: !(settings.privacyPasswordGuard !== false) });
          break;
        case 'toggle-bubbles':
          void applySettingsPatch({ showKeyBubbles: !settings.showKeyBubbles });
          break;
        case 'toggle-lock':
          void applySettingsPatch({ clickThroughLocked: !settings.clickThroughLocked });
          closeMenu();
          break;
        case 'toggle-sound':
          void applySettingsPatch({ soundEnabled: !settings.soundEnabled });
          break;
        case 'toggle-typing-sound':
          void applySettingsPatch({ typingSoundEnabled: !settings.typingSoundEnabled });
          break;
        case 'toggle-top':
          void applySettingsPatch({ alwaysOnTop: !settings.alwaysOnTop });
          break;
        case 'toggle-autostart':
          void applySettingsPatch({ autostart: !settings.autostart });
          break;
        case 'toggle-obs': {
          const nextObs = !settings.obsEnabled;
          void applySettingsPatch({
            obsEnabled: nextObs,
            obsHidePet: nextObs ? settings.obsHidePet : false,
          });
          break;
        }
        case 'copy-obs':
          void copyObsUrl();
          break;
        case 'toggle-obs-hide': {
          const nextHide = !settings.obsHidePet;
          void applySettingsPatch({ obsHidePet: nextHide });
          if (nextHide) {
            closeMenu();
          }
          break;
        }
        case 'toggle-live-capture': {
          const nextLive = !settings.liveCaptureEnabled;
          void applySettingsPatch({
            liveCaptureEnabled: nextLive,
            liveHidePet: nextLive ? Boolean(settings.liveHidePet) : false,
          });
          break;
        }
        case 'toggle-live-hide': {
          const nextHide = !settings.liveHidePet;
          void applySettingsPatch({ liveHidePet: nextHide });
          if (nextHide) {
            closeMenu();
          }
          break;
        }
        case 'toggle-cowork': {
          const nextOn = !settings.coworkEnabled;
          if (!nextOn) {
            void applySettingsPatch({ coworkEnabled: false });
            break;
          }
          const formPatch = readCoworkCreatePatch();
          void applySettingsPatch({ ...formPatch, coworkEnabled: true }).then(() => {
            void refreshCoworkHostInfo();
            void invoke('cowork_action', { payload: { type: 'reconnect' } });
          });
          break;
        }
        case 'cowork-disconnect': {
          void applySettingsPatch({ coworkEnabled: false });
          break;
        }
        case 'cowork-set-custom-status': {
          const text = (coworkCustomStatusEl?.value || '').trim().slice(0, 16);
          if (!text) {
            void applySettingsPatch({ coworkStatus: '', coworkStatusText: '' });
          } else {
            void applySettingsPatch({ coworkStatus: 'custom', coworkStatusText: text });
          }
          break;
        }
        case 'toggle-offwork': {
          const nextOn = !settings.offworkEnabled;
          const timeVal = (offworkTimeInputEl?.value || settings.offworkTime || '18:00').trim();
          void applySettingsPatch({ offworkEnabled: nextOn, offworkTime: timeVal });
          break;
        }
        case 'cowork-gen-room': {
          const code = generateRoomCode();
          if (coworkRoomCodeEl) coworkRoomCodeEl.value = code;
          updateCoworkInvitePreview();
          void applySettingsPatch({ ...readCoworkCreatePatch(), coworkRoomCode: code });
          break;
        }
        case 'cowork-copy-invite': {
          updateCoworkInvitePreview();
          if (!latestPrimaryInviteCode) break;
          void copyText(latestPrimaryInviteCode).then(() => {
            const btn = document.getElementById('btn-copy-invite');
            if (btn) {
              btn.textContent = t('menu.copied_hint');
              btn.classList.add('copied');
              setTimeout(() => {
                btn.classList.remove('copied');
                btn.textContent = t('cowork.btn_copy_invite');
              }, 1600);
            }
          });
          break;
        }
        case 'cowork-copy-lan-invite': {
          updateCoworkInvitePreview();
          if (!latestLanInviteCode) break;
          void copyText(latestLanInviteCode).then(() => {
            const btn = document.getElementById('btn-copy-lan-invite');
            if (btn) {
              btn.textContent = t('menu.copied_hint');
              setTimeout(() => {
                btn.textContent = t('cowork.btn_copy_lan_invite');
              }, 1600);
            }
          });
          break;
        }
        case 'cowork-create-start': {
          const formPatch = readCoworkCreatePatch();
          void applySettingsPatch({ ...formPatch, coworkEnabled: true }).then(() => {
            void refreshCoworkHostInfo();
            void invoke('cowork_action', { payload: { type: 'reconnect' } });
          });
          break;
        }
        case 'cowork-paste-join': {
          if (navigator.clipboard && navigator.clipboard.readText) {
            void navigator.clipboard
              .readText()
              .then((clip) => {
                if (!clip || !coworkJoinInputEl) return;
                coworkJoinInputEl.value = clip.trim();
                updateJoinInputPreview();
              })
              .catch(() => {
                coworkJoinInputEl?.focus();
              });
          } else {
            coworkJoinInputEl?.focus();
          }
          break;
        }
        case 'cowork-join-connect': {
          const raw = (coworkJoinInputEl?.value || '').trim();
          const parsed = parseCoworkInviteCode(raw);
          if (!parsed) {
            updateJoinInputPreview();
            coworkJoinInputEl?.focus();
            break;
          }
          const manualRoom = normalizeRoomCode(coworkJoinRoomCodeEl?.value || '');
          const roomCode = parsed.roomCode || manualRoom || (parsed.kind === 'direct' ? 'LAN' : '');
          if (parsed.kind === 'relay' && !roomCode) {
            coworkJoinRoomWrapEl?.classList.remove('hidden');
            coworkJoinRoomCodeEl?.focus();
            break;
          }
          const nick = (coworkNicknameInputEl?.value ?? settings.coworkNickname ?? '').trim().slice(0, 24);
          const patch: Partial<AppSettings> =
            parsed.kind === 'direct'
              ? {
                  coworkNickname: nick,
                  coworkMode: 'lan_join',
                  coworkLanHostUrl: parsed.url,
                  coworkRoomCode: roomCode || 'LAN',
                  coworkEnabled: true,
                }
              : {
                  coworkNickname: nick,
                  coworkMode: 'relay',
                  coworkRelayUrl: parsed.url,
                  coworkRoomCode: roomCode,
                  coworkEnabled: true,
                };
          void applySettingsPatch(patch).then(() => {
            void invoke('cowork_action', { payload: { type: 'reconnect' } });
          });
          break;
        }
        case 'cowork-send-bubble': {
          const text = (coworkCustomBubbleEl?.value || '').trim();
          if (!text) break;
          if (coworkCustomBubbleEl) coworkCustomBubbleEl.value = '';
          void invoke('cowork_action', { payload: { type: 'send_bubble', text } });
          break;
        }
        case 'cowork-pet-peer':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'pet' } });
          break;
        case 'cowork-wake-peer':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'wake' } });
          break;
        case 'cowork-cuddle':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'cuddle' } });
          break;
        case 'cowork-heart':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'heart' } });
          break;
        case 'cowork-hiss':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'hiss' } });
          break;
        case 'cowork-playfight':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'playfight' } });
          break;
        case 'cowork-boop':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'boop' } });
          break;
        case 'cowork-sniff':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'sniff' } });
          break;
        case 'cowork-highfive':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'highfive_offer' } });
          break;
        case 'cowork-feed-fish':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'feed_fish' } });
          break;
        case 'cowork-feed-coffee':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'feed_coffee' } });
          break;
        case 'cowork-celebrate':
          void invoke('cowork_action', { payload: { type: 'interact_peer', action: 'celebrate' } });
          break;
        case 'cowork-pomo-focus':
          void invoke('cowork_action', { payload: { type: 'pomo_start', durationSec: 25 * 60 } });
          break;
        case 'cowork-pomo-break':
          void invoke('cowork_action', { payload: { type: 'pomo_break', durationSec: 5 * 60 } });
          break;
        case 'cowork-pomo-custom-focus':
        case 'cowork-pomo-custom-break': {
          const minEl = document.getElementById('cowork-pomo-minutes') as HTMLInputElement | null;
          const rawMin = Number(minEl?.value ?? 25);
          const clampedMin = Number.isFinite(rawMin)
            ? Math.max(1, Math.min(180, Math.round(rawMin)))
            : 25;
          if (minEl) minEl.value = String(clampedMin);
          try {
            localStorage.setItem('kurocatduo-pomo-custom-min', String(clampedMin));
          } catch {
            // ignore
          }
          const isBreak = target.dataset.action === 'cowork-pomo-custom-break';
          void invoke('cowork_action', {
            payload: { type: isBreak ? 'pomo_break' : 'pomo_start', durationSec: clampedMin * 60 },
          });
          break;
        }
        case 'cowork-pomo-stop':
          void invoke('cowork_action', { payload: { type: 'pomo_stop' } });
          break;
        case 'toggle-cowork-privacy':
          void applySettingsPatch({ coworkPrivacyMask: !(settings.coworkPrivacyMask !== false) });
          break;
        case 'toggle-cowork-ai':
          void applySettingsPatch({ coworkSyncAi: !(settings.coworkSyncAi !== false) });
          break;
        case 'toggle-mcp':
          void applySettingsPatch({ mcpEnabled: !settings.mcpEnabled });
          break;
        case 'copy-mcp':
          void copyMcpConfig();
          break;
        case 'copy-hooks':
          void copyAgentHooksConfig();
          break;
        case 'open-tail-picker':
          void invoke('open_tail_picker_from_menu');
          break;
        case 'restart-admin':
          if (adminStatus.supported && !adminStatus.elevated) {
            closeMenu();
            void invoke('restart_as_admin').catch(() => {});
          }
          break;
        case 'mac-input-diag':
          if (adminStatus.macInputDiag) {
            closeMenu();
            void invoke('diagnose_macos_input').catch(() => {});
          }
          break;
        case 'desktop-shortcut':
          void createDesktopShortcut();
          break;
        case 'reset-pos':
          void invoke('reset_position');
          closeMenu();
          break;
        case 'check-update':
          void triggerManualUpdateCheck();
          break;
        case 'quit':
          void invoke('quit_app');
          break;
      }
    });
  });

  if (langSelectEl) {
    langSelectEl.addEventListener('change', () => {
      void initReadyPromise.then(() => {
        void applySettingsPatch({ language: normalizeLanguageSetting(langSelectEl.value) });
      });
    });
  }

  let inTauri = true;
  try {
    const [loadedSettings, loadedCats, ver, cachedUpd, resolvedLoc, loadedAdmin] = await Promise.all([
      invoke<AppSettings>('get_settings'),
      invoke<CatSkinConfig[]>('get_cats'),
      invoke<string>('get_app_version'),
      invoke<UpdateInfo | null>('get_cached_update_info').catch(() => null),
      invoke<string>('get_resolved_locale').catch(() => ''),
      invoke<AdminStatus>('get_admin_status').catch(() => ({ supported: false, elevated: false })),
    ]);
    settings = loadedSettings;
    adminStatus = loadedAdmin;
    if (Array.isArray(loadedCats) && loadedCats.length > 0) {
      catList = loadedCats;
    }
    if (ver) {
      currentAppVersion = ver;
    }
    if (cachedUpd) {
      cachedUpdateInfo = cachedUpd;
    }
    if (resolvedLoc) {
      resolvedBackendLocale = resolvedLoc;
    }
  } catch (err) {
    inTauri = false;
    console.warn('Running menu outside Tauri IPC:', err);
    // Allow static browser layout verification via ?lang=en-US&tab=system&obs=1&tail=custom
    const params = new URLSearchParams(window.location.search);
    const qLang = params.get('lang');
    if (qLang) settings.language = qLang;
    if (params.get('obs') === '1') settings.obsEnabled = true;
    if (params.get('live') === '1') settings.liveCaptureEnabled = true;
    if (params.get('mcp') === '0') settings.mcpEnabled = false;
    const qTail = params.get('tail');
    if (qTail === 'smart' || qTail === 'custom' || qTail === 'edge' || qTail === 'off') {
      settings.tailKeyMode = qTail;
    }
    const qBreed = params.get('breed');
    if (qBreed) settings.catBreed = qBreed;
    const qTab = params.get('tab');
    if (qTab === 'appearance' || qTab === 'interact' || qTab === 'cowork' || qTab === 'system') activeTab = qTab;
    // Populate all 7 built-in cats for realistic layout verification outside Tauri
    catList = [
      ...DEFAULT_BUILTIN_CATS.slice(0, 2),
      { ...DEFAULT_BUILTIN_CATS[0], id: 'orange-tabby', name: '大橘猫', emoji: '🍊', accentColor: '#ff9f43' },
      { ...DEFAULT_BUILTIN_CATS[0], id: 'calico', name: '三花猫', emoji: '🌸', accentColor: '#ff7eb3' },
      { ...DEFAULT_BUILTIN_CATS[0], id: 'tuxedo', name: '奶牛猫', emoji: '🐄', accentColor: '#d0d7de' },
      { ...DEFAULT_BUILTIN_CATS[0], id: 'siamese', name: '暹罗猫', emoji: '☕', accentColor: '#c9a679' },
      DEFAULT_BUILTIN_CATS[2],
    ];
  }
  syncUI();
  renderFooterUpdateState();
  switchTab(activeTab);
  resolveInitReady();

  if (inTauri) {
    const isWin7 = await invoke<boolean>('is_win7_ulw_mode').catch(() => false);
    if (isWin7) {
      document.documentElement.classList.add('win7-ulw-mode');
    }
  }

  document.getElementById('btn-close-menu')?.addEventListener('click', () => closeMenu());

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });

  if (scaleSliderEl) {
    scaleSliderEl.addEventListener('pointerdown', () => {
      sliderDragging = true;
    });
    scaleSliderEl.addEventListener('input', () => {
      sliderDragging = true;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      updateScaleSliderVisual(nextScale);
      void invoke('preview_scale', { scale: nextScale }).catch(() => {});
    });
    const commitSliderScale = () => {
      sliderDragging = false;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      void applySettingsPatch({ scale: nextScale });
    };
    scaleSliderEl.addEventListener('change', commitSliderScale);
    scaleSliderEl.addEventListener('pointerup', () => {
      sliderDragging = false;
    });
  }

  if (scaleValueEl) {
    scaleValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      sliderDragging = false;
      updateScaleSliderVisual(1.0);
      void applySettingsPatch({ scale: 1.0 });
    });
  }

  if (opacitySliderEl) {
    opacitySliderEl.addEventListener('pointerdown', () => {
      opacitySliderDragging = true;
    });
    opacitySliderEl.addEventListener('input', () => {
      opacitySliderDragging = true;
      const nextOpacity = Math.max(0.2, Math.min(1.0, Number(opacitySliderEl.value) / 100));
      updateOpacitySliderVisual(nextOpacity);
      void invoke('preview_opacity', { opacity: nextOpacity }).catch(() => {});
    });
    const commitSliderOpacity = () => {
      opacitySliderDragging = false;
      const nextOpacity = Math.max(0.2, Math.min(1.0, Number(opacitySliderEl.value) / 100));
      void applySettingsPatch({ opacity: nextOpacity });
    };
    opacitySliderEl.addEventListener('change', commitSliderOpacity);
    opacitySliderEl.addEventListener('pointerup', () => {
      opacitySliderDragging = false;
    });
  }

  if (opacityValueEl) {
    opacityValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      opacitySliderDragging = false;
      updateOpacitySliderVisual(1.0);
      void invoke('preview_opacity', { opacity: 1.0 }).catch(() => {});
      void applySettingsPatch({ opacity: 1.0 });
    });
  }

  coworkRelayUrlEl?.addEventListener('input', () => updateCoworkInvitePreview());
  coworkRoomCodeEl?.addEventListener('input', () => updateCoworkInvitePreview());
  coworkLanPortEl?.addEventListener('input', () => updateCoworkInvitePreview());
  coworkJoinInputEl?.addEventListener('input', () => updateJoinInputPreview());
  coworkJoinInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-cowork-join')?.click();
    }
  });
  coworkJoinRoomCodeEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-cowork-join')?.click();
    }
  });

  coworkCustomStatusEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = coworkCustomStatusEl.value.trim().slice(0, 16);
      if (!text) {
        void applySettingsPatch({ coworkStatus: '', coworkStatusText: '' });
      } else {
        void applySettingsPatch({ coworkStatus: 'custom', coworkStatusText: text });
      }
    }
  });

  offworkTimeInputEl?.addEventListener('change', () => {
    const val = (offworkTimeInputEl.value || '').trim();
    if (/^\d{1,2}:\d{2}$/.test(val)) {
      void applySettingsPatch({ offworkEnabled: true, offworkTime: val });
    }
  });

  coworkCustomBubbleEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = coworkCustomBubbleEl.value.trim();
      if (!text) return;
      coworkCustomBubbleEl.value = '';
      void invoke('cowork_action', { payload: { type: 'send_bubble', text } });
    }
  });

  const coworkPomoMinutesEl = document.getElementById('cowork-pomo-minutes') as HTMLInputElement | null;
  if (coworkPomoMinutesEl) {
    try {
      const savedMin = Number(localStorage.getItem('kurocatduo-pomo-custom-min'));
      if (Number.isFinite(savedMin) && savedMin >= 1 && savedMin <= 180) {
        coworkPomoMinutesEl.value = String(Math.round(savedMin));
      }
    } catch {
      // ignore
    }
    coworkPomoMinutesEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const rawMin = Number(coworkPomoMinutesEl.value);
        const clampedMin = Number.isFinite(rawMin)
          ? Math.max(1, Math.min(180, Math.round(rawMin)))
          : 25;
        coworkPomoMinutesEl.value = String(clampedMin);
        try {
          localStorage.setItem('kurocatduo-pomo-custom-min', String(clampedMin));
        } catch {
          // ignore
        }
        void invoke('cowork_action', {
          payload: { type: 'pomo_start', durationSec: clampedMin * 60 },
        });
      }
    });
  }

  if (!inTauri) return;

  void invoke<CoworkStatusSnapshot>('get_cowork_status')
    .then((st) => {
      if (st) {
        coworkStatus = st;
        renderCoworkStatus();
      }
    })
    .catch(() => {});
  void refreshCoworkHostInfo();

  await listen<CoworkStatusSnapshot>('kuro-cowork-status', (ev) => {
    coworkStatus = ev.payload;
    renderCoworkStatus();
  });

  await listen<AppSettings>('kuro-settings', (ev) => {
    settings = ev.payload;
    syncUI();
    void refreshCoworkHostInfo();
  });

  await listen<CatSkinConfig[]>('kuro-cats', (ev) => {
    if (Array.isArray(ev.payload) && ev.payload.length > 0) {
      catList = ev.payload;
      syncUI();
    }
  });

  await listen<UpdateProgressEvent>('kuro-update-status', (ev) => {
    if (ev.payload.info) {
      cachedUpdateInfo = ev.payload.info;
    }
    if (ev.payload.stage === 'available' && cachedUpdateInfo?.hasUpdate) {
      updateBusy = false;
      renderFooterUpdateState();
    } else if (
      ev.payload.stage === 'downloading' ||
      ev.payload.stage === 'verifying' ||
      ev.payload.stage === 'installing'
    ) {
      updateBusy = true;
      renderFooterUpdateState(t('menu.checking_short'), true);
    } else if (ev.payload.stage === 'up_to_date' || ev.payload.stage === 'error') {
      updateBusy = false;
      renderFooterUpdateState();
    }
  });

  await listen('kuro-menu-opened', async () => {
    try {
      const [latestSettings, latestCats, cachedUpd, resolvedLoc] = await Promise.all([
        invoke<AppSettings>('get_settings'),
        invoke<CatSkinConfig[]>('get_cats'),
        invoke<UpdateInfo | null>('get_cached_update_info').catch(() => null),
        invoke<string>('get_resolved_locale').catch(() => ''),
      ]);
      settings = latestSettings;
      if (Array.isArray(latestCats) && latestCats.length > 0) {
        catList = latestCats;
      }
      if (cachedUpd) {
        cachedUpdateInfo = cachedUpd;
      }
      if (resolvedLoc) {
        resolvedBackendLocale = resolvedLoc;
      }
      syncUI();
      renderFooterUpdateState();
      void invoke<CoworkStatusSnapshot>('get_cowork_status')
        .then((st) => {
          if (st) {
            coworkStatus = st;
            renderCoworkStatus();
          }
        })
        .catch(() => {});
      void refreshCoworkHostInfo();
      if (tabBodyEl) tabBodyEl.scrollTop = 0;
    } catch {}
  });
}

void bootstrap();
