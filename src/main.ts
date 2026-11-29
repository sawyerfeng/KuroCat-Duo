import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  DEFAULT_TAIL_KEY_IDS,
  KuroCatEngine,
  type KeyboardOrientation,
  type PeekEdge,
  type TailKeyMode,
} from './catEngine';
import { catAudio } from './audio';
import { AgentCompanionController, type AgentCompanionEvent } from './agentCompanion';
import { DEFAULT_BUILTIN_CATS, type CatSkinConfig } from './catSkins';
import {
  getKeyboardLayout,
  resolveKeyByVk,
  type KeyboardLayoutDef,
  type KeyboardLayoutId,
  type KeySpec,
} from './keyboardLayout';
import type { CollarColorId, KuroCatEngine3D } from './catEngine3d';
import {
  CoWorkClient,
  generateRoomCode,
  normalizeRoomCode,
  pickCoWorkGreetKind,
  type CoworkInteractAction,
  type CoworkLayout,
  type CoworkMode,
  type CoworkPeerProfile,
  type CoworkPomoEvent,
  type CoworkStatusPreset,
  type CoworkStatusSnapshot,
} from './coworkClient';
import { CoWorkDeskController } from './coworkDesk';
import {
  applyDomTranslations,
  isMacPlatform,
  isWindowsPlatform,
  localizeBreedName,
  normalizeLanguageSetting,
  setActiveLocale,
  t,
} from './i18n';

type DesktopRenderMode = '2d' | '3d';
type HeadphoneMode = 'auto' | 'on' | 'off';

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
  obsEnabled?: boolean;
  obsPort?: number;
  obsHidePet?: boolean;
  liveCaptureEnabled?: boolean;
  liveChromaColor?: 'blue' | 'green' | 'magenta';
  liveHidePet?: boolean;
  renderMode?: DesktopRenderMode;
  collarColor?: CollarColorId;
  headphoneMode?: HeadphoneMode;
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

type InputEvent =
  | { kind: 'keyDown'; vk: number; scan: number; repeat: boolean }
  | { kind: 'keyUp'; vk: number; scan: number }
  | { kind: 'mouseDown'; button: string }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; x: number; y: number; nx: number; ny: number }
  | { kind: 'privacyTyping' };

interface WindowCursorInfo {
  relX: number;
  relY: number;
  insideWindow: boolean;
  overCat: boolean;
  altOverride?: boolean;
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
  stage: string;
  message: string;
  info: UpdateInfo | null;
}

const DISMISSED_UPDATE_STORAGE_KEY = 'kurocat_dismissed_update_version';

function loadDismissedVersion(): string | null {
  try {
    const saved = window.localStorage.getItem(DISMISSED_UPDATE_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

function saveDismissedVersion(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota/sandbox errors
  }
}

let appVersion = '1.0.8';
let latestUpdateInfo: UpdateInfo | null = null;
let updateBusy = false;
let dismissedVersion: string | null = loadDismissedVersion();
let currentToastKind: 'update' | 'admin' | 'transient' | null = null;
let toastAutoHideTimer: number | null = null;
const ADMIN_HINT_DISMISSED_KEY = 'kurocat_admin_game_hint_dismissed';
let adminHintShownThisSession = false;
let sliderDragging = false;
let opacitySliderDragging = false;
let altOverride = false;
let lastKnownLockState: boolean | null = null;
let syncWin7OverlayFn: ((focusMenu?: boolean) => void) | null = null;
let tailPickerOpen = false;
let tailPickerLoading = false;
let tailPickerSaving = false;
let tailPickerSelection = new Set<string>();
let tailPickerStatusOverride: string | null = null;
let resolvedBackendLocale: string | null = null;
const ARROW_KEY_IDS = new Set(['up', 'down', 'left', 'right']);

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
  coworkStatus: '',
  coworkStatusText: '',
  offworkEnabled: false,
  offworkTime: '18:00',
};

let catList: CatSkinConfig[] = [...DEFAULT_BUILTIN_CATS];

const canvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
let canvas3d = document.getElementById('pet-canvas-3d') as HTMLCanvasElement;
let canvas3dMouseDownListener: ((e: MouseEvent) => void) | null = null;
let canvas3dContextMenuListener: ((e: MouseEvent) => void) | null = null;
let canvas3dDblClickListener: (() => void) | null = null;
let canvas3dDirty = false;
let settingsPatchSeq = 0;
const menuEl = document.getElementById('context-menu') as HTMLDivElement;
const breedPillsEl = document.getElementById('breed-pills') as HTMLDivElement;
const scaleSliderEl = document.getElementById('scale-slider') as HTMLInputElement;
const scaleValueEl = document.getElementById('scale-value') as HTMLButtonElement;
const opacitySliderEl = document.getElementById('opacity-slider') as HTMLInputElement | null;
const opacityValueEl = document.getElementById('opacity-value') as HTMLButtonElement | null;
const updateToastEl = document.getElementById('update-toast') as HTMLDivElement;
const updateToastTextEl = document.getElementById('update-toast-text') as HTMLSpanElement;
const btnToastInstallEl = document.getElementById('btn-toast-install') as HTMLButtonElement;
const btnToastUnlockEl = document.getElementById('btn-toast-unlock') as HTMLButtonElement;
const btnToastAdminEl = document.getElementById('btn-toast-admin') as HTMLButtonElement | null;
const btnToastOpenEl = document.getElementById('btn-toast-open') as HTMLButtonElement;
const btnToastCloseEl = document.getElementById('btn-toast-close') as HTMLButtonElement;
const tailPickerBarEl = document.getElementById('tail-picker-bar') as HTMLDivElement;
const tailPickerTitleEl = document.getElementById('tail-picker-title') as HTMLSpanElement;
const tailPresetButtons = tailPickerBarEl.querySelectorAll<HTMLButtonElement>('.tail-picker-presets [data-tailpreset]');
const btnTailDoneEl = document.getElementById('btn-tail-done') as HTMLButtonElement;
const btnTailCancelEl = document.getElementById('btn-tail-cancel') as HTMLButtonElement;
const tailModeBadgeEl = document.getElementById('tail-mode-badge') as HTMLSpanElement;
const tailKeysCountEl = document.getElementById('tail-keys-count') as HTMLSpanElement;
const agentBubbleEl = document.getElementById('agent-bubble') as HTMLDivElement | null;
const engine = new KuroCatEngine(canvas);
engine.onDeepSleep = () => {
  void invoke('trim_idle_memory').catch(() => {});
};

// Lazy-loaded Three.js 3D engine (NEVER imported when user stays in 2D mode -> +0 MB overhead!)
let engine3d: KuroCatEngine3D | null = null;
let loading3dPromise: Promise<void> | null = null;
let dispose3dTimer: number | null = null;
const IDLE_3D_DISPOSE_MS = 8000;
let webgl3dUnavailable = false;
let isWin7Ulw = false;
let active3d = false;
let privacyActive = false;
let gameActive = false;

const agentCompanion = new AgentCompanionController({
  bubbleEl: agentBubbleEl,
  getTarget: () => (active3d && engine3d ? engine3d : engine),
  is3DTarget: () => Boolean(active3d && engine3d),
  allowSound: () => settings.soundEnabled !== false,
});

const deskStageEl = document.getElementById('desk-stage') as HTMLDivElement;
const peerSlotEl = document.getElementById('peer-pet-slot') as HTMLDivElement;
const peerCanvas2d = document.getElementById('peer-canvas') as HTMLCanvasElement;
const peerCanvas3dEl = document.getElementById('peer-canvas-3d') as HTMLCanvasElement;
const peerInteractDockEl = document.getElementById('peer-interact-dock') as HTMLDivElement;
const peerHighFiveCtaEl = document.getElementById('peer-highfive-cta') as HTMLButtonElement;
const peerBubbleEl = document.getElementById('peer-bubble') as HTMLDivElement;
const peerWaitingEl = document.getElementById('peer-waiting') as HTMLDivElement;
const peerWaitingTitleEl = document.getElementById('peer-waiting-title') as HTMLDivElement;
const peerWaitingSubEl = document.getElementById('peer-waiting-sub') as HTMLDivElement;
const localNameplateEl = document.getElementById('local-nameplate') as HTMLDivElement;
const peerNameplateEl = document.getElementById('peer-nameplate') as HTMLDivElement;
const pomoPillEl = document.getElementById('cowork-pomo-pill') as HTMLDivElement;
const pomoTextEl = document.getElementById('cowork-pomo-text') as HTMLSpanElement;
const pomoStopBtnEl = document.getElementById('btn-cowork-pomo-stop') as HTMLButtonElement;

function buildLocalCoworkProfile(): CoworkPeerProfile {
  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  const isCustom = Boolean(activeCat && activeCat.builtin === false);
  return {
    nickname: (settings.coworkNickname || '').trim(),
    catBreed: settings.catBreed || 'black',
    customSkin: isCustom ? activeCat : null,
    renderMode: settings.renderMode === '2d' ? '2d' : '3d',
    collarColor:
      settings.collarColor === 'red' ||
      settings.collarColor === 'blue' ||
      settings.collarColor === 'pink' ||
      settings.collarColor === 'green'
        ? settings.collarColor
        : 'none',
    headphoneMode:
      settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
        ? settings.headphoneMode
        : 'off',
    keyboardLayout: settings.keyboardLayout === '108' ? '108' : '65',
    keyboardOrientation: settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat',
    tailKeyMode:
      settings.tailKeyMode === 'custom' ||
      settings.tailKeyMode === 'edge' ||
      settings.tailKeyMode === 'off'
        ? settings.tailKeyMode
        : 'smart',
    tailKeyIds: Array.isArray(settings.tailKeyIds) ? settings.tailKeyIds : [...DEFAULT_TAIL_KEY_IDS],
    status: normalizeCoworkStatusPreset(settings.coworkStatus),
    statusText: (settings.coworkStatusText || '').trim().slice(0, 16),
  };
}

function normalizeCoworkStatusPreset(raw?: string): CoworkStatusPreset {
  if (
    raw === 'working' ||
    raw === 'slacking' ||
    raw === 'away' ||
    raw === 'overtime' ||
    raw === 'meeting' ||
    raw === 'custom'
  ) {
    return raw;
  }
  return '';
}

const offworkPillEl = document.getElementById('offwork-pill') as HTMLDivElement | null;
const offworkPillTextEl = document.getElementById('offwork-pill-text') as HTMLSpanElement | null;
let offworkWasCountingDown = false;
let lastOffworkCelebratedDay = '';

function formatHms(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (hh > 0) {
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function updateOffworkCountdown(): void {
  if (!offworkPillEl || !offworkPillTextEl) return;
  if (!settings.offworkEnabled) {
    offworkPillEl.classList.add('hidden');
    offworkWasCountingDown = false;
    return;
  }

  const rawTime = (settings.offworkTime || '18:00').trim();
  const match = rawTime.match(/^(\d{1,2}):(\d{2})$/);
  const targetH = match ? Math.min(23, Math.max(0, Number(match[1]))) : 18;
  const targetM = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;

  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetH, targetM, 0, 0);
  const diffMs = target.getTime() - now.getTime();
  const dayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

  offworkPillEl.classList.remove('hidden', 'is-soon', 'is-done', 'is-overtime');

  if (diffMs > 0) {
    offworkWasCountingDown = true;
    const totalSec = Math.ceil(diffMs / 1000);
    const soon = totalSec <= 30 * 60;
    if (soon) offworkPillEl.classList.add('is-soon');
    const icon = soon ? '✨' : '🕒';
    offworkPillTextEl.textContent = `${icon} ${t('cowork.offwork_left', { time: formatHms(totalSec) })}`;
    return;
  }

  // Reached or passed today's off-work time!
  if (offworkWasCountingDown && lastOffworkCelebratedDay !== dayKey) {
    offworkWasCountingDown = false;
    lastOffworkCelebratedDay = dayKey;
    const msg = t('cowork.offwork_celebrate_bubble');
    if (isDualStageActive()) {
      triggerBothCelebrate(msg);
      coworkClient.sendBubble({ emoji: '🎉', text: msg, ttlMs: 5500 });
    } else {
      getLocalActiveEngine().triggerCoWorkGreet('celebrate', 1);
      agentCompanion.handleEvent({ kind: 'bubble', text: msg, ttlMs: 5500 });
    }
  }

  if (settings.coworkStatus === 'overtime') {
    const overSec = Math.floor(Math.abs(diffMs) / 1000);
    offworkPillEl.classList.add('is-overtime');
    offworkPillTextEl.textContent = `🔥 ${t('cowork.offwork_overtime', { time: formatHms(overSec) })}`;
  } else {
    offworkPillEl.classList.add('is-done');
    offworkPillTextEl.textContent = `🎉 ${t('cowork.offwork_done')}`;
  }
}

function applyLocalHeadphonesOnly(): void {
  const wear = shouldWearHeadphonesNow();
  engine.setHeadphones(wear);
  engine3d?.setHeadphones(wear);
}

const JEALOUS_SELF_COOLDOWN_MS = 60_000;
const JEALOUS_PEER_SEND_COOLDOWN_MS = 60_000;
const JEALOUS_PEER_RECV_COOLDOWN_MS = 60_000;
const PEER_INTERACT_PET_BUBBLE_COOLDOWN_MS = 20_000;
const PEER_INTERACT_ACTION_BUBBLE_COOLDOWN_MS = 8_000;
const PEER_REJOIN_SILENT_MS = 45_000;

let localHighFiveOfferTimer: number | null = null;
let lastJealousSelfAt = 0;
let lastJealousPeerAt = 0;
let lastJealousPeerRecvAt = 0;
let lastPeerPetBubbleAt = 0;
const lastPeerActionBubbleAt = new Map<string, number>();
let lastPeerLeftId = '';
let lastPeerLeftAt = 0;
let lastSleepWatchAt = 0;
let coworkTogetherSeconds = 0;
let coworkTogetherKeys = 0;
let lastLedgerReportAt = 0;
let lastKnownCoworkStatus: CoworkStatusSnapshot | null = null;
const localComboKeyTimes: number[] = [];
const peerComboKeyTimes: number[] = [];
const CELEBRATE_KEYWORDS_RE = /(下班|上线|跑通|搞定|大功告成|合并成功|发版|shipped|deployed|all green|tests pass|done!|🎉|🚀)/i;

function getLocalActiveEngine(): KuroCatEngine | KuroCatEngine3D {
  return active3d && engine3d ? engine3d : engine;
}

function reportCoworkStatusWithLedger(status: CoworkStatusSnapshot): void {
  lastKnownCoworkStatus = status;
  const enriched: CoworkStatusSnapshot = {
    ...status,
    sessionSeconds: coworkTogetherSeconds,
    togetherKeys: coworkTogetherKeys,
  };
  void invoke('cowork_report_status', { status: enriched }).catch(() => {});
}

function triggerBothCelebrate(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('celebrate', 1);
  coworkDesk.triggerPeerMood('celebrate');
  if (bubbleText) {
    agentCompanion.handleEvent({ kind: 'bubble', text: bubbleText, ttlMs: 4200 });
  }
}

let activePeekEdge: PeekEdge = 'none';
let activePeekPreviewEdge: PeekEdge = 'none';

function syncPeekStageClasses(): void {
  const effectiveEdge: PeekEdge =
    activePeekPreviewEdge !== 'none' ? activePeekPreviewEdge : activePeekEdge;
  deskStageEl.classList.toggle('peek-edge-left', effectiveEdge === 'left');
  deskStageEl.classList.toggle('peek-edge-right', effectiveEdge === 'right');
}

function applyDualPeekEdge(edge: PeekEdge, isPreview: boolean): void {
  const dual = isDualStageActive();
  const active = edge !== 'none';
  if (isPreview) {
    activePeekPreviewEdge = edge;
    engine.setPeekVerticalOffset(dual && active ? -74 : 0);
    engine3d?.setPeekVerticalOffset(dual && active ? 0.46 : 0);
    engine.setPeekPreview(edge);
    engine3d?.setPeekPreview(edge);
    coworkDesk.setPeekPreview(dual ? edge : 'none');
  } else {
    activePeekEdge = edge;
    activePeekPreviewEdge = 'none';
    engine.setPeekVerticalOffset(dual && active ? -74 : 0);
    engine3d?.setPeekVerticalOffset(dual && active ? 0.46 : 0);
    engine.setPeekEdge(edge);
    engine3d?.setPeekEdge(edge);
    coworkDesk.setPeekEdge(dual ? edge : 'none');
  }
  syncPeekStageClasses();
}

function triggerHighFiveOfferOrAccept(): void {
  if (!isDualStageActive()) return;
  const peerName = coworkDesk.getPeerDisplayName();
  if (coworkDesk.isPeerHighFivePending()) {
    coworkDesk.setPeerHighFivePending(0);
    coworkClient.sendInteract('highfive_accept');
    getLocalActiveEngine().triggerCoWorkGreet('highfive', 1);
    coworkDesk.triggerPeerMood('highfive');
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: t('cowork.highfive_done_bubble', { name: peerName }),
      ttlMs: 3200,
    });
    return;
  }
  if (localHighFiveOfferTimer !== null) {
    window.clearTimeout(localHighFiveOfferTimer);
    localHighFiveOfferTimer = null;
  }
  coworkClient.sendInteract('highfive_offer');
  getLocalActiveEngine().triggerCoWorkGreet('highfive_wait', 1);
  agentCompanion.handleEvent({
    kind: 'bubble',
    text: t('cowork.highfive_wait_bubble'),
    ttlMs: 5600,
  });
  localHighFiveOfferTimer = window.setTimeout(() => {
    localHighFiveOfferTimer = null;
    if (isDualStageActive()) {
      getLocalActiveEngine().triggerCoWorkGreet('highfive_miss', 1);
      agentCompanion.handleEvent({
        kind: 'bubble',
        text: t('cowork.highfive_miss_bubble'),
        ttlMs: 2800,
      });
    }
  }, 6000);
}

function triggerBothCuddle(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('cuddle', 1);
  if (isDualStageActive()) {
    coworkDesk.triggerPeerMood('cuddle');
  }
  if (settings.soundEnabled) {
    catAudio.setPurrIntensity(0.78, 'normal');
    window.setTimeout(() => catAudio.setPurrIntensity(0), 2000);
  }
  if (bubbleText) {
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: bubbleText,
      ttlMs: 3600,
    });
  }
}

function triggerBothHeart(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('heart', 1);
  if (isDualStageActive()) {
    coworkDesk.triggerPeerMood('heart');
  }
  if (settings.soundEnabled) {
    catAudio.setPurrIntensity(0.65, 'normal');
    window.setTimeout(() => catAudio.setPurrIntensity(0), 1600);
  }
  if (bubbleText) {
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: bubbleText,
      ttlMs: 3600,
    });
  }
}

function triggerBothHiss(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('hiss', 1);
  if (isDualStageActive()) {
    coworkDesk.triggerPeerMood('hiss');
  }
  if (settings.soundEnabled) {
    catAudio.playTailFlick(true);
  }
  if (bubbleText) {
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: bubbleText,
      ttlMs: 3400,
    });
  }
}

function triggerBothPlayfight(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('playfight', 1);
  if (isDualStageActive()) {
    coworkDesk.triggerPeerMood('playfight');
  }
  if (settings.soundEnabled) {
    catAudio.playTailFlick(true);
    window.setTimeout(() => {
      if (settings.soundEnabled) catAudio.playSoftLand();
    }, 450);
    window.setTimeout(() => {
      if (settings.soundEnabled) catAudio.playTailFlick(false);
    }, 950);
    window.setTimeout(() => {
      if (settings.soundEnabled) catAudio.playSoftLand();
    }, 1500);
  }
  if (bubbleText) {
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: bubbleText,
      ttlMs: 3800,
    });
  }
}

function triggerBothSniff(bubbleText?: string): void {
  getLocalActiveEngine().triggerCoWorkGreet('sniff', 1);
  if (isDualStageActive()) {
    coworkDesk.triggerPeerMood('sniff');
  }
  if (settings.soundEnabled) {
    catAudio.playBoopSneeze();
  }
  if (bubbleText) {
    agentCompanion.handleEvent({
      kind: 'bubble',
      text: bubbleText,
      ttlMs: 3400,
    });
  }
}

function performLocalPeerInteract(action: CoworkInteractAction, fromDockOrMenu = false): void {
  if (action === 'highfive_offer' || action === 'highfive_accept') {
    triggerHighFiveOfferOrAccept();
    return;
  }
  coworkClient.sendInteract(action);
  if (action === 'cuddle') {
    triggerBothCuddle(t('cowork.cuddle_self_bubble'));
    return;
  }
  if (action === 'heart') {
    triggerBothHeart(t('cowork.heart_self_bubble'));
    return;
  }
  if (action === 'hiss') {
    triggerBothHiss(t('cowork.hiss_self_bubble'));
    return;
  }
  if (action === 'playfight') {
    triggerBothPlayfight(t('cowork.playfight_self_bubble'));
    return;
  }
  if (action === 'sniff') {
    triggerBothSniff(t('cowork.sniff_self_bubble'));
    return;
  }
  if (action === 'boop') {
    coworkDesk.triggerPeerBoop();
    if (fromDockOrMenu) {
      coworkDesk.showPeerBubble({
        emoji: '🐽',
        text: t('cowork.boop_sent_bubble'),
        ttlMs: 2800,
      });
    }
    return;
  }
  if (action === 'feed_fish') {
    coworkDesk.triggerPeerMood('feed_fish');
    coworkDesk.showPeerBubble({
      emoji: '🐟',
      text: t('cowork.feed_fish_sent_bubble'),
      ttlMs: 3000,
    });
  } else if (action === 'feed_coffee') {
    coworkDesk.triggerPeerMood('feed_coffee');
    coworkDesk.showPeerBubble({
      emoji: '☕',
      text: t('cowork.feed_coffee_sent_bubble'),
      ttlMs: 3000,
    });
  } else if (action === 'celebrate') {
    triggerBothCelebrate(t('cowork.celebrate_self_bubble'));
  } else if (fromDockOrMenu) {
    coworkDesk.playPeerCelebration();
  }
  if (action === 'pet' || action === 'chin') {
    const now = performance.now();
    if (now - lastJealousSelfAt > JEALOUS_SELF_COOLDOWN_MS) {
      lastJealousSelfAt = now;
      getLocalActiveEngine().triggerCoWorkGreet('glare_jealous', 1);
      agentCompanion.handleEvent({
        kind: 'bubble',
        text: t('cowork.jealous_self_bubble'),
        ttlMs: 2600,
      });
    }
  }
}

const coworkDesk = new CoWorkDeskController(
  {
    deskStageEl,
    peerSlotEl,
    peerCanvas2d,
    peerCanvas3d: peerCanvas3dEl,
    peerInteractDockEl,
    peerHighFiveCtaEl,
    peerBubbleEl,
    peerWaitingEl,
    peerWaitingTitleEl,
    peerWaitingSubEl,
    localNameplateEl,
    peerNameplateEl,
    pomoPillEl,
    pomoTextEl,
    pomoStopBtnEl,
  },
  {
    getBuiltinCats: () => catList,
    onInteractPeer: (action) => {
      performLocalPeerInteract(
        action,
        action === 'feed_fish' ||
          action === 'feed_coffee' ||
          action === 'celebrate' ||
          action === 'wake' ||
          action === 'boop',
      );
    },
    onPeerDockVisibilityChange: (open) => {
      void invoke('set_peer_dock_open', { open }).catch(() => {});
    },
    onPeerSharedKey: (vk, down) => {
      if (active3d && engine3d) engine3d.pressSharedKeyOnly(vk, down);
      else engine.pressSharedKeyOnly(vk, down);
    },
    onStopPomoRequested: () => {
      const stopEv: CoworkPomoEvent = { state: 'stop', durationSec: 0, startedAt: Date.now() };
      coworkDesk.applyPomoEvent(stopEv);
      coworkClient.sendPomo(stopEv);
    },
    onPomoFocusChanged: () => applyLocalHeadphonesOnly(),
    onPomoCompleted: (wasBreak) => {
      const msg = t(wasBreak ? 'cowork.pomo_break_done' : 'cowork.pomo_focus_done');
      triggerBothCelebrate(msg);
    },
  },
);

function isDualStageActive(): boolean {
  return Boolean(settings.coworkEnabled && coworkClient.isPeerConnected());
}

function syncCoworkStageVisuals(): void {
  const dualActive = isDualStageActive();
  const coworkLayout: CoworkLayout = settings.coworkLayout === 'dual' ? 'dual' : 'shared';
  const localSharedPose = dualActive && coworkLayout === 'shared' ? 'left' : 'solo';
  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  const fpsCapNum = settings.fpsCap === 30 ? 30 : 0;
  const cssOpacity = isWin7Ulw ? '1' : normalizeOpacity(settings.opacity).toFixed(3);

  engine.setContainerSized(dualActive);
  engine.setCoWorkSharedPose(localSharedPose);
  engine3d?.setCoWorkSharedPose(localSharedPose);
  coworkDesk.setLocalAppearanceParams({
    scale: settings.scale,
    fpsCap: fpsCapNum,
    cssOpacity,
    nickname: settings.coworkNickname || '',
    status: normalizeCoworkStatusPreset(settings.coworkStatus),
    statusText: settings.coworkStatusText || '',
    coworkLayout,
    keyboardLayout: kbLayout,
    keyboardOrientation: kbOrient,
  });
  coworkDesk.setEnabled(dualActive);
  updateOffworkCountdown();

  requestAnimationFrame(() => {
    engine.resize();
    engine3d?.resize();
    coworkDesk.resize();
  });
}

const coworkClient = new CoWorkClient({
  onStatusChange: (status: CoworkStatusSnapshot) => {
    coworkDesk.onConnectionStatus(status);
    reportCoworkStatusWithLedger(status);
  },
  onPeerJoined: (peer) => {
    const now = performance.now();
    const isQuickReconnect =
      lastPeerLeftAt > 0 &&
      now - lastPeerLeftAt < PEER_REJOIN_SILENT_MS &&
      (!peer.peerId || !lastPeerLeftId || peer.peerId === lastPeerLeftId);
    const greetKind = pickCoWorkGreetKind(coworkClient.getLocalPeerId(), peer.peerId);
    syncCoworkStageVisuals();
    coworkDesk.onPeerJoined(peer, greetKind, isQuickReconnect);
    const curPeek = engine.getPeekEdge() !== 'none' ? engine.getPeekEdge() : engine3d?.getPeekEdge() ?? 'none';
    if (curPeek !== 'none') {
      applyDualPeekEdge(curPeek, false);
    }
    if (!isQuickReconnect) {
      const localTarget = getLocalActiveEngine();
      localTarget.triggerCoWorkGreet(greetKind, 1);
      if (greetKind === 'hiss') {
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.greet_hiss_local'),
          ttlMs: 2600,
        });
        if (settings.soundEnabled) catAudio.playTailFlick(true);
      } else if (greetKind === 'cuddle') {
        if (settings.soundEnabled) {
          catAudio.setPurrIntensity(0.75, 'normal');
          window.setTimeout(() => catAudio.setPurrIntensity(0), 1800);
        }
      } else if (greetKind === 'sniff') {
        if (settings.soundEnabled) catAudio.playBoopSneeze();
      }
    }
    if (privacyActive) {
      coworkClient.sendPrivacy(true);
    }
  },
  onPeerLeft: (peerId) => {
    lastPeerLeftId = peerId || '';
    lastPeerLeftAt = performance.now();
    if (localHighFiveOfferTimer !== null) {
      window.clearTimeout(localHighFiveOfferTimer);
      localHighFiveOfferTimer = null;
    }
    coworkDesk.setPeerHighFivePending(0);
    engine.setComboHeat(0);
    engine3d?.setComboHeat(0);
    coworkDesk.setComboHeat(0);
    coworkDesk.onPeerLeft();
    syncCoworkStageVisuals();
    engine.setPeekVerticalOffset(0);
    engine3d?.setPeekVerticalOffset(0);
  },
  onPeerProfile: (profile, nickname) => {
    coworkDesk.applyPeerProfile(profile, nickname);
  },
  onPeerInput: (ev) => {
    if (ev.kind === 'keyDown' && !ev.repeat) {
      coworkTogetherKeys += 1;
      peerComboKeyTimes.push(performance.now());
    }
    coworkDesk.handlePeerInput(ev);
  },
  onPeerPrivacy: (active) => {
    coworkDesk.handlePeerPrivacy(active);
  },
  onPeerInteract: (action: CoworkInteractAction) => {
    const now = performance.now();
    const peerName = coworkDesk.getPeerDisplayName();
    const target = getLocalActiveEngine();
    const canShowActionBubble = (key: string, cooldownMs: number): boolean => {
      const prev = lastPeerActionBubbleAt.get(key) ?? 0;
      if (now - prev < cooldownMs) return false;
      lastPeerActionBubbleAt.set(key, now);
      return true;
    };
    if (action === 'pet' || action === 'wave') {
      target.triggerHappyDemo?.(active3d ? 1.5 : 1500);
      if (now - lastPeerPetBubbleAt >= PEER_INTERACT_PET_BUBBLE_COOLDOWN_MS) {
        lastPeerPetBubbleAt = now;
        if (settings.soundEnabled) {
          catAudio.setPurrIntensity(0.7, 'normal');
          window.setTimeout(() => catAudio.setPurrIntensity(0), 1100);
        }
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.interact_pet_bubble', { name: peerName }),
          ttlMs: 3200,
        });
      }
    } else if (action === 'boop') {
      target.triggerCuriousDemo?.(active3d ? 1.4 : 1400);
      if (settings.soundEnabled) catAudio.playBoopSneeze();
      if (canShowActionBubble('boop', PEER_INTERACT_ACTION_BUBBLE_COOLDOWN_MS)) {
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.interact_boop_bubble', { name: peerName }),
          ttlMs: 3200,
        });
      }
    } else if (action === 'poke') {
      target.triggerTailPatDemo?.();
      if (settings.soundEnabled) catAudio.playTailFlick(false);
      if (canShowActionBubble('poke', PEER_INTERACT_ACTION_BUBBLE_COOLDOWN_MS)) {
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.interact_poke_bubble', { name: peerName }),
          ttlMs: 3200,
        });
      }
    } else if (action === 'chin') {
      target.triggerHappyDemo?.(active3d ? 1.6 : 1600);
      if (now - lastPeerPetBubbleAt >= PEER_INTERACT_PET_BUBBLE_COOLDOWN_MS) {
        lastPeerPetBubbleAt = now;
        if (settings.soundEnabled) {
          catAudio.setPurrIntensity(0.75, 'chin');
          window.setTimeout(() => catAudio.setPurrIntensity(0), 1200);
        }
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.interact_chin_bubble', { name: peerName }),
          ttlMs: 3200,
        });
      }
    } else if (action === 'wake') {
      target.triggerWakeDemo?.();
      target.triggerCrossDemo?.();
      if (settings.soundEnabled) catAudio.playAgentNotice('waiting');
      if (canShowActionBubble('wake', PEER_INTERACT_ACTION_BUBBLE_COOLDOWN_MS)) {
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.interact_wake_bubble', { name: peerName }),
          ttlMs: 3600,
        });
      }
    } else if (action === 'highfive_offer') {
      coworkDesk.setPeerHighFivePending(6200);
      coworkDesk.triggerPeerMood('highfive_wait');
      coworkDesk.showPeerBubble({
        emoji: '✋',
        text: t('cowork.highfive_offer_bubble', { name: peerName }),
        ttlMs: 5800,
      });
    } else if (action === 'highfive_accept') {
      if (localHighFiveOfferTimer !== null) {
        window.clearTimeout(localHighFiveOfferTimer);
        localHighFiveOfferTimer = null;
      }
      coworkDesk.setPeerHighFivePending(0);
      target.triggerCoWorkGreet('highfive', 1);
      coworkDesk.triggerPeerMood('highfive');
      agentCompanion.handleEvent({
        kind: 'bubble',
        text: t('cowork.highfive_done_bubble', { name: peerName }),
        ttlMs: 3400,
      });
    } else if (action === 'feed_fish') {
      target.triggerCoWorkGreet('feed_fish', 1);
      if (settings.soundEnabled) {
        catAudio.setPurrIntensity(0.7, 'normal');
        window.setTimeout(() => catAudio.setPurrIntensity(0), 1300);
      }
      agentCompanion.handleEvent({
        kind: 'bubble',
        text: t('cowork.feed_fish_bubble', { name: peerName }),
        ttlMs: 3600,
      });
    } else if (action === 'feed_coffee') {
      target.triggerCoWorkGreet('feed_coffee', 1);
      agentCompanion.handleEvent({
        kind: 'bubble',
        text: t('cowork.feed_coffee_bubble', { name: peerName }),
        ttlMs: 3600,
      });
    } else if (action === 'celebrate') {
      triggerBothCelebrate(t('cowork.celebrate_bubble', { name: peerName }));
    } else if (action === 'cuddle') {
      triggerBothCuddle(t('cowork.cuddle_bubble', { name: peerName }));
    } else if (action === 'heart') {
      triggerBothHeart(t('cowork.heart_bubble', { name: peerName }));
    } else if (action === 'hiss') {
      triggerBothHiss(t('cowork.hiss_bubble', { name: peerName }));
    } else if (action === 'playfight') {
      triggerBothPlayfight(t('cowork.playfight_bubble', { name: peerName }));
    } else if (action === 'sniff') {
      triggerBothSniff(t('cowork.sniff_bubble', { name: peerName }));
    } else if (action === 'local_petted') {
      if (now - lastJealousPeerRecvAt >= JEALOUS_PEER_RECV_COOLDOWN_MS) {
        lastJealousPeerRecvAt = now;
        target.triggerCoWorkGreet('glare_jealous', 1);
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: t('cowork.jealous_peer_bubble', { name: peerName }),
          ttlMs: 2800,
        });
      }
    }
  },
  onPeerBubble: (bubble) => {
    coworkDesk.showPeerBubble(bubble);
    const txt = bubble.text || '';
    if (CELEBRATE_KEYWORDS_RE.test(txt)) {
      triggerBothCelebrate();
    } else if (bubble.source) {
      // Cross-screen AI coding watch: local cat turns curiously to watch partner's AI progress!
      getLocalActiveEngine().triggerCoWorkGreet('peek_watch', 1);
    }
  },
  onPeerPomo: (pomo) => {
    coworkDesk.applyPomoEvent(pomo);
  },
});

window.addEventListener('resize', () => {
  engine.resize();
  engine3d?.resize();
  coworkDesk.resize();
});

function bindCanvas3dListeners(el: HTMLCanvasElement): void {
  if (canvas3dMouseDownListener) {
    el.addEventListener('mousedown', canvas3dMouseDownListener);
  }
  if (canvas3dContextMenuListener) {
    el.addEventListener('contextmenu', canvas3dContextMenuListener);
  }
  if (canvas3dDblClickListener) {
    el.addEventListener('dblclick', canvas3dDblClickListener);
  }
  el.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
    if (el !== canvas3d) return;
    canvas3dDirty = true;
    if (engine3d) {
      const dead = engine3d;
      engine3d = null;
      dead.stop();
      if (active3d) {
        active3d = false;
        canvas3d.classList.add('hidden');
        canvas.classList.remove('hidden');
        engine.resize();
        engine.start();
      }
      window.setTimeout(() => {
        if (wants3DNow() && !engine3d && !loading3dPromise) {
          activateRenderEngine();
        }
      }, 300);
    }
  });
}

function replaceCanvas3d(): HTMLCanvasElement {
  const old = canvas3d;
  if (canvas3dMouseDownListener) {
    old.removeEventListener('mousedown', canvas3dMouseDownListener);
  }
  if (canvas3dContextMenuListener) {
    old.removeEventListener('contextmenu', canvas3dContextMenuListener);
  }
  if (canvas3dDblClickListener) {
    old.removeEventListener('dblclick', canvas3dDblClickListener);
  }
  const fresh = document.createElement('canvas');
  fresh.id = 'pet-canvas-3d';
  fresh.className = old.className;
  fresh.style.opacity = old.style.opacity;
  fresh.classList.remove('pet-hover', 'pet-dragging');
  old.replaceWith(fresh);
  canvas3d = fresh;
  canvas3dDirty = false;
  bindCanvas3dListeners(fresh);
  return fresh;
}

function disposeEngine3D(): void {
  if (!engine3d) return;
  const old = engine3d;
  engine3d = null;
  active3d = false;
  old.dispose();
  // Calling forceContextLoss() permanently loses the old <canvas>'s WebGL context per spec;
  // immediately swap in a brand-new <canvas id="pet-canvas-3d"> so switching back to 3D
  // always acquires a fresh WebGL2 context while the old canvas & GPU buffers are GC'd.
  replaceCanvas3d();
  canvas3d.classList.add('hidden');
}

function cancelPending3dDispose(): void {
  if (dispose3dTimer !== null) {
    window.clearTimeout(dispose3dTimer);
    dispose3dTimer = null;
  }
}

function schedule3dDisposeIf2D(): void {
  cancelPending3dDispose();
  if (!engine3d || active3d || tailPickerOpen || wants3DNow()) return;
  dispose3dTimer = window.setTimeout(() => {
    dispose3dTimer = null;
    if (engine3d && !active3d && !tailPickerOpen && !wants3DNow()) {
      disposeEngine3D();
      void invoke('trim_idle_memory').catch(() => {});
    }
  }, IDLE_3D_DISPOSE_MS);
}

function shouldWearHeadphonesNow(): boolean {
  if (settings.catBreed === 'dafeiyu') return false;
  if (coworkDesk.isPomoFocusing()) return true;
  const hm: HeadphoneMode =
    settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
      ? settings.headphoneMode
      : 'off';
  if (hm === 'on') return true;
  if (hm === 'off') return false;
  return gameActive;
}

function wants3DNow(): boolean {
  return (
    settings.renderMode !== '2d' &&
    settings.catBreed !== 'dafeiyu' &&
    !tailPickerOpen &&
    !isWin7Ulw &&
    !webgl3dUnavailable
  );
}

function syncEngine3DState(): void {
  if (!engine3d) return;
  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  const tailMode: TailKeyMode =
    settings.tailKeyMode === 'custom' ||
    settings.tailKeyMode === 'edge' ||
    settings.tailKeyMode === 'off'
      ? settings.tailKeyMode
      : 'smart';
  const tailIds = Array.isArray(settings.tailKeyIds) ? settings.tailKeyIds : [...DEFAULT_TAIL_KEY_IDS];
  const collar: CollarColorId =
    settings.collarColor === 'red' ||
    settings.collarColor === 'blue' ||
    settings.collarColor === 'pink' ||
    settings.collarColor === 'green'
      ? settings.collarColor
      : 'none';

  engine3d.showKeyBubbles = settings.showKeyBubbles;
  engine3d.setRenderStyle('3d');
  if (activeCat) {
    engine3d.setCatSkin(activeCat);
  }
  engine3d.setCollar(collar);
  engine3d.setHeadphones(shouldWearHeadphonesNow());
  engine3d.setGameActive(gameActive);
  engine3d.setKeyboardConfig(kbLayout, kbOrient);
  const coworkLayout: CoworkLayout = settings.coworkLayout === 'dual' ? 'dual' : 'shared';
  engine3d.setCoWorkSharedPose(isDualStageActive() && coworkLayout === 'shared' ? 'left' : 'solo');
  engine3d.setTailKeyConfig(tailMode, tailIds);
  engine3d.setPrivacyMode(privacyActive);
  engine3d.setFpsCap(settings.fpsCap === 30 ? 30 : 0);
  engine3d.setPeekEdge(engine.getPeekEdge());
  engine3d.resize();
}

function activateRenderEngine(): void {
  const want3d = wants3DNow();
  if (!want3d) {
    if (active3d) {
      engine3d?.stop();
      canvas3d.classList.add('hidden');
      canvas.classList.remove('hidden');
      engine.resize();
      engine.start();
      active3d = false;
    }
    schedule3dDisposeIf2D();
    return;
  }

  cancelPending3dDispose();

  if (engine3d && engine3d.isContextLost()) {
    disposeEngine3D();
  }

  if (engine3d) {
    syncEngine3DState();
    if (!active3d) {
      engine.stop();
      engine.releaseCachedResources();
      canvas.classList.add('hidden');
      canvas3d.classList.remove('hidden');
      engine3d.resize();
      engine3d.start();
      active3d = true;
    }
    return;
  }

  if (!loading3dPromise) {
    if (canvas3dDirty) {
      replaceCanvas3d();
    }
    loading3dPromise = import('./catEngine3d')
      .then(({ KuroCatEngine3D }) => {
        if (canvas3dDirty) {
          replaceCanvas3d();
        }
        const created = new KuroCatEngine3D(canvas3d, { embedded: false });
        if (created.isContextLost()) {
          created.dispose();
          replaceCanvas3d();
          throw new Error('WebGL context lost immediately after creation');
        }
        engine3d = created;
        engine3d.onDeepSleep = () => {
          void invoke('trim_idle_memory').catch(() => {});
        };
        activateRenderEngine();
      })
      .catch((err) => {
        console.warn('3D WebGL unavailable, keeping 2D mode:', err);
        webgl3dUnavailable = true;
        active3d = false;
        replaceCanvas3d();
        canvas3d.classList.add('hidden');
        canvas.classList.remove('hidden');
        engine.resize();
        engine.start();
      })
      .finally(() => {
        loading3dPromise = null;
      });
  }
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
  return `${emoji} KuroCatDuo ${bareName}`;
}

function renderBreedPills(): void {
  if (!breedPillsEl) return;
  breedPillsEl.innerHTML = '';
  for (const cat of catList) {
    const btn = document.createElement('button');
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

function applyPetOpacity(opacityVal: number | undefined): void {
  const clamped = normalizeOpacity(opacityVal);
  // On Win7/8 ULW mode, transparency is composited natively via UpdateLayeredWindow
  // SourceConstantAlpha, so keep the offscreen 2D canvas opaque to preserve alpha precision.
  const cssOpacity = isWin7Ulw ? '1' : clamped.toFixed(3);
  canvas.style.opacity = cssOpacity;
  canvas3d.style.opacity = cssOpacity;
}

let adminStatus: { supported: boolean; elevated: boolean } = { supported: false, elevated: false };

function syncMenuUI(): void {
  setActiveLocale(settings.language, resolvedBackendLocale);
  applyDomTranslations();

  const btnRestartAdmin = document.getElementById('btn-restart-admin') as HTMLButtonElement | null;
  const adminRestartLabel = document.getElementById('admin-restart-label');
  const adminText = t(adminStatus.elevated ? 'menu.admin_ready' : 'menu.admin_restart');
  if (btnRestartAdmin) {
    btnRestartAdmin.classList.toggle('hidden', !adminStatus.supported);
    btnRestartAdmin.disabled = adminStatus.elevated;
  }
  if (adminRestartLabel) {
    adminRestartLabel.textContent = adminText;
  }

  const setCheck = (id: string, on: boolean) => {
    const el = document.getElementById(id);
    if (el) el.textContent = on ? '✓' : '';
  };
  setCheck('chk-privacy', settings.privacyPasswordGuard !== false);
  setCheck('chk-bubbles', settings.showKeyBubbles);
  setCheck('chk-lock', settings.clickThroughLocked);
  setCheck('chk-sound', settings.soundEnabled);
  setCheck('chk-typing-sound', Boolean(settings.typingSoundEnabled));
  setCheck('chk-top', settings.alwaysOnTop);
  setCheck('chk-autostart', settings.autostart);
  setCheck('chk-mcp', settings.mcpEnabled);

  if (!sliderDragging) {
    updateScaleSliderVisual(settings.scale);
  }
  if (!opacitySliderDragging) {
    updateOpacitySliderVisual(settings.opacity);
    applyPetOpacity(settings.opacity);
  }

  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  const tailMode: TailKeyMode =
    settings.tailKeyMode === 'custom' ||
    settings.tailKeyMode === 'edge' ||
    settings.tailKeyMode === 'off'
      ? settings.tailKeyMode
      : 'smart';
  const tailIds = Array.isArray(settings.tailKeyIds) ? settings.tailKeyIds : [...DEFAULT_TAIL_KEY_IDS];

  document.querySelectorAll<HTMLButtonElement>('[data-kblayout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kblayout === kbLayout);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-kborient]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kborient === kbOrient);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-tailmode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tailmode === tailMode);
  });
  const fpsCapStr = settings.fpsCap === 30 ? '30' : '0';
  document.querySelectorAll<HTMLButtonElement>('[data-fpscap]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fpscap === fpsCapStr);
  });
  const langSetting = normalizeLanguageSetting(settings.language);
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === langSetting);
  });
  if (tailModeBadgeEl) {
    tailModeBadgeEl.textContent = t(`menu.tail_badge_${tailMode}`);
  }
  if (tailKeysCountEl) {
    tailKeysCountEl.textContent = t('menu.tail_keys_count', { count: tailIds.length });
  }
  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  renderBreedPills();

  const renderMode: DesktopRenderMode = settings.renderMode === '2d' ? '2d' : '3d';
  const collarColor: CollarColorId =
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
    btn.classList.toggle('active', btn.dataset.collar === collarColor);
  });
  const renderModeRowEl = document.getElementById('render-mode-row');
  if (renderModeRowEl) {
    renderModeRowEl.classList.toggle('hidden', settings.catBreed === 'dafeiyu');
  }
  const collarRowEl = document.getElementById('collar-row');
  if (collarRowEl) {
    collarRowEl.classList.toggle('hidden', renderMode === '2d' || settings.catBreed === 'dafeiyu');
  }

  const headphoneMode: HeadphoneMode =
    settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
      ? settings.headphoneMode
      : 'off';
  document.querySelectorAll<HTMLButtonElement>('[data-headphonemode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.headphonemode === headphoneMode);
  });
  const headphoneRowEl = document.getElementById('headphone-row');
  if (headphoneRowEl) {
    headphoneRowEl.classList.toggle('hidden', settings.catBreed === 'dafeiyu');
  }

  const headerEl = document.getElementById('menu-header');
  if (headerEl && activeCat) {
    headerEl.textContent = formatHeaderCatName(activeCat);
    headerEl.style.color = activeCat.accentColor || '#c8f538';
  }

  const updateLabelEl = document.getElementById('update-btn-label');
  if (updateLabelEl) {
    updateLabelEl.textContent = t('menu.check_update', { ver: appVersion }).replace(/\s*v[\d.]+$/i, '');
  }

  const fpsCapNum = settings.fpsCap === 30 ? 30 : 0;
  const coworkOn = Boolean(settings.coworkEnabled);
  engine.showKeyBubbles = settings.showKeyBubbles;
  engine.setCatAppearance(activeCat?.id || 'black', activeCat);
  engine.setHeadphones(shouldWearHeadphonesNow());
  engine.setKeyboardConfig(kbLayout, kbOrient);
  engine.setTailKeyConfig(tailMode, tailIds);
  engine.setFpsCap(fpsCapNum);
  engine3d?.setFpsCap(fpsCapNum);
  if (!sliderDragging) {
    engine.setRenderScale(settings.scale);
  }
  catAudio.setEnabled(settings.soundEnabled);
  catAudio.setTypingSoundEnabled(Boolean(settings.typingSoundEnabled));
  activateRenderEngine();

  const localProfile = buildLocalCoworkProfile();
  const mode: CoworkMode =
    settings.coworkMode === 'lan_host' || settings.coworkMode === 'lan_join'
      ? settings.coworkMode
      : 'relay';
  let roomCode = normalizeRoomCode(settings.coworkRoomCode || '');
  if (coworkOn && mode === 'relay' && !roomCode) {
    roomCode = generateRoomCode();
    settings.coworkRoomCode = roomCode;
    void invoke<AppSettings>('update_settings', { patch: settings }).catch(() => {});
  }
  coworkClient.configure(
    {
      enabled: coworkOn,
      mode,
      relayUrl: settings.coworkRelayUrl || 'ws://127.0.0.1:27423',
      roomCode,
      lanPort: settings.coworkLanPort || 27422,
      lanHostUrl: settings.coworkLanHostUrl || '',
      nickname: settings.coworkNickname || '',
      privacyMask: settings.coworkPrivacyMask !== false,
    },
    localProfile,
  );
  if (coworkOn) {
    coworkClient.updateProfile(localProfile);
  }
  syncCoworkStageVisuals();
  if (tailPickerOpen) syncTailPickerSelection();
}

function syncWindowInteractiveState(): void {
  const open = !menuEl.classList.contains('hidden');
  void invoke('set_menu_open', { open });
}

function syncTailPickerBounds(): void {
  if (!tailPickerOpen) {
    void invoke('set_tail_picker_bounds', { bounds: null });
    return;
  }

  const normalized = (rect: DOMRect) => [
    rect.left / window.innerWidth,
    rect.top / window.innerHeight,
    rect.right / window.innerWidth,
    rect.bottom / window.innerHeight,
  ];
  void invoke('set_tail_picker_bounds', {
    bounds: {
      toolbar: normalized(tailPickerBarEl.getBoundingClientRect()),
      keyboard: normalized(engine.getKeyboardClientBounds()),
      closeButton: normalized(btnTailCancelEl.getBoundingClientRect()),
    },
  });
}

function syncTailPickerSelection(): void {
  const layout = getKeyboardLayout(settings.keyboardLayout);
  const visibleCount = layout.keys.filter(({ id }) => tailPickerSelection.has(id)).length;
  tailPickerTitleEl.textContent =
    tailPickerStatusOverride ?? t('toast.tail_picker_hint', { count: visibleCount });
  for (const button of tailPresetButtons) {
    const presetKeys = getTailPresetKeys(button.dataset.tailpreset ?? '', layout);
    button.setAttribute('aria-pressed', String(isTailPresetSelected(presetKeys)));
  }
  engine.setTailPickerActive(true, tailPickerSelection);
  syncTailPickerBounds();
}

function closeContextMenu(): void {
  if (!menuEl.classList.contains('hidden')) {
    menuEl.classList.add('hidden');
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(false);
  }
  void invoke('close_context_menu');
}

function openContextMenu(clientX: number, clientY: number): void {
  // Always pop the dedicated non-overlapping side menu window beside the cat so it NEVER blocks the pet!
  if (!menuEl.classList.contains('hidden')) {
    menuEl.classList.add('hidden');
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(false);
  }
  void invoke('open_context_menu').catch(() => {
    // Defensive fallback to inline menu if side-window creation ever fails on an unsupported WM
    menuEl.classList.remove('hidden');
    const mw = menuEl.offsetWidth || 236;
    const mh = menuEl.offsetHeight || 360;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, clientX));
    const top = Math.max(8, Math.min(window.innerHeight - mh - 8, clientY));
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(true);
  });
}

async function openTailPicker(): Promise<void> {
  if (tailPickerOpen || tailPickerLoading) return;
  tailPickerLoading = true;
  try {
    settings = await invoke<AppSettings>('get_settings');
    tailPickerSelection = new Set(settings.tailKeyIds ?? DEFAULT_TAIL_KEY_IDS);
    tailPickerStatusOverride = null;
    tailPickerOpen = true;
    closeContextMenu();
    tailPickerBarEl.classList.remove('hidden');
    syncMenuUI();
    requestAnimationFrame(() => syncWin7OverlayFn?.(true));
  } catch (error) {
    console.error('加载自定义尾巴按键失败', error);
  } finally {
    tailPickerLoading = false;
  }
}

function closeTailPicker(): void {
  if (!tailPickerOpen || tailPickerSaving) return;
  tailPickerOpen = false;
  tailPickerStatusOverride = null;
  tailPickerSelection.clear();
  tailPickerBarEl.classList.add('hidden');
  canvas.classList.remove('tail-key-hover');
  engine.setTailPickerActive(false);
  syncTailPickerBounds();
  activateRenderEngine();
  syncWin7OverlayFn?.(false);
}

function toggleTailKeyId(specId: string): void {
  if (tailPickerSaving) return;
  if (!tailPickerSelection.delete(specId)) tailPickerSelection.add(specId);
  tailPickerStatusOverride = null;
  syncTailPickerSelection();
}

function getTailPresetKeys(presetKey: string, { keys, totalUnits, totalRows }: KeyboardLayoutDef): KeySpec[] {
  return keys.filter((key) => {
    switch (presetKey) {
      case 'office':
        return key.id === 'enter' || key.id === 'space';
      case 'rightFn':
        return ARROW_KEY_IDS.has(key.id) || key.id === 'numlk' || key.id.startsWith('np_');
      case 'edgeMods': {
        const top = key.rowY ?? key.row;
        const bottom = top + (key.rowSpan ?? 1);
        return key.uStart === 0 || key.uStart + key.uWidth >= totalUnits - 0.001 ||
          top === 0 || bottom >= totalRows - 0.001;
      }
      default:
        return false;
    }
  });
}

function isTailPresetSelected(keys: KeySpec[]): boolean {
  return keys.length > 0 && keys.every(({ id }) => tailPickerSelection.has(id));
}

function applyTailPreset(presetKey: string): void {
  if (tailPickerSaving) return;
  if (presetKey === 'clear') {
    tailPickerSelection.clear();
  } else {
    const presetKeys = getTailPresetKeys(presetKey, getKeyboardLayout(settings.keyboardLayout));
    if (isTailPresetSelected(presetKeys)) {
      for (const { id } of presetKeys) tailPickerSelection.delete(id);
    } else {
      for (const { id } of presetKeys) tailPickerSelection.add(id);
    }
  }
  tailPickerStatusOverride = null;
  syncTailPickerSelection();
}

async function confirmTailPicker(): Promise<void> {
  if (!tailPickerOpen || tailPickerSaving) return;
  tailPickerSaving = true;
  btnTailDoneEl.disabled = true;
  btnTailCancelEl.disabled = true;
  try {
    settings = await invoke<AppSettings>('save_tail_picker_selection', {
      keyIds: [...tailPickerSelection],
    });
  } catch (error) {
    console.error('保存自定义尾巴按键失败', error);
    tailPickerStatusOverride = '保存失败，请重试';
    syncTailPickerSelection();
    return;
  } finally {
    tailPickerSaving = false;
    btnTailDoneEl.disabled = false;
    btnTailCancelEl.disabled = false;
  }
  closeTailPicker();
  syncMenuUI();
}

async function applySettingsPatch(patch: Partial<AppSettings>): Promise<void> {
  if (patch.renderMode === '3d') {
    webgl3dUnavailable = false;
  }
  const seq = ++settingsPatchSeq;
  settings = { ...settings, ...patch };
  syncMenuUI();
  const updated = await invoke<AppSettings>('update_settings', { patch: settings });
  if (seq !== settingsPatchSeq) return;
  settings = updated;
  syncMenuUI();
}

async function copyMcpConfig(): Promise<void> {
  const hint = document.getElementById('mcp-copy-hint');
  try {
    const jsonText = await invoke<string>('get_mcp_config');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(jsonText);
    } else {
      const ta = document.createElement('textarea');
      ta.value = jsonText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.mcp_hint');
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
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(jsonText);
    } else {
      const ta = document.createElement('textarea');
      ta.value = jsonText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.hooks_hint');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to copy Agent hooks config:', err);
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
        hint.textContent = 'KuroCatDuo';
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to create desktop shortcut:', err);
  }
}

function setUpdateHint(text: string, mode: 'default' | 'ready' | 'error' = 'default'): void {
  const hint = document.getElementById('update-hint');
  if (!hint) return;
  hint.textContent = text;
  hint.classList.remove('update-ready', 'update-error');
  if (mode === 'ready') hint.classList.add('update-ready');
  else if (mode === 'error') hint.classList.add('update-error');
}

function formatAvailableUpdateText(ver: string): string {
  return window.innerWidth < 250 ? `⬆ v${ver}` : `✨ ${t('toast.available', { ver })}`;
}

function formatLockedToastText(_startup = false): string {
  if (window.innerWidth < 260) {
    return '🔒';
  }
  return isMacPlatform() ? `🔒 ${t('toast.locked_macos')}` : `🔒 ${t('toast.locked_windows')}`;
}

function formatAdminGameToastText(): string {
  if (window.innerWidth < 260) {
    return '🛡️';
  }
  return `🛡️ ${t('toast.game_admin_hint')}`;
}

function isAdminHintDismissed(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_HINT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveAdminHintDismissed(): void {
  try {
    window.localStorage.setItem(ADMIN_HINT_DISMISSED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

function showPendingUpdateToast(): boolean {
  if (
    updateBusy ||
    !latestUpdateInfo?.hasUpdate ||
    dismissedVersion === latestUpdateInfo.latestVersion
  ) {
    return false;
  }
  showUpdateToast(formatAvailableUpdateText(latestUpdateInfo.latestVersion), {
    showInstall: Boolean(latestUpdateInfo.downloadUrl),
    showOpen: !latestUpdateInfo.downloadUrl,
    kind: 'update',
  });
  return true;
}

function hideUpdateToast(restorePendingUpdate = false): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  const prevKind = currentToastKind;
  currentToastKind = null;
  if (restorePendingUpdate && (prevKind === 'transient' || prevKind === 'admin') && showPendingUpdateToast()) {
    return;
  }
  if (!updateToastEl.classList.contains('hidden')) {
    updateToastEl.classList.add('hidden');
    void invoke('set_update_banner_open', { open: false });
    syncWin7OverlayFn?.(false);
  }
}

function showUpdateToast(
  text: string,
  options: {
    showInstall?: boolean;
    showUnlock?: boolean;
    showAdmin?: boolean;
    showOpen?: boolean;
    autoHideMs?: number;
    busy?: boolean;
    kind?: 'update' | 'admin' | 'transient';
  } = {},
): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  currentToastKind = options.kind ?? 'transient';
  updateToastTextEl.textContent = text;
  btnToastInstallEl.classList.toggle('hidden', !options.showInstall);
  btnToastInstallEl.disabled = Boolean(options.busy);
  btnToastUnlockEl.classList.toggle('hidden', !options.showUnlock);
  btnToastAdminEl?.classList.toggle('hidden', !options.showAdmin);
  btnToastOpenEl.classList.toggle('hidden', !options.showOpen);
  updateToastEl.classList.remove('hidden');
  void invoke('set_update_banner_open', { open: true });
  requestAnimationFrame(() => syncWin7OverlayFn?.(false));

  if (options.autoHideMs && options.autoHideMs > 0) {
    toastAutoHideTimer = window.setTimeout(() => {
      hideUpdateToast(true);
    }, options.autoHideMs);
  }
}

function handleUpdateProgressEvent(ev: UpdateProgressEvent, fromManual = false): void {
  if (ev.info) {
    latestUpdateInfo = ev.info;
    appVersion = ev.info.currentVersion || appVersion;
  }

  switch (ev.stage) {
    case 'checking':
      updateBusy = true;
      setUpdateHint(t('menu.checking_short'));
      showUpdateToast(t('toast.checking'), { busy: true, kind: 'transient' });
      break;
    case 'available':
      updateBusy = false;
      if (latestUpdateInfo?.hasUpdate) {
        const ver = latestUpdateInfo.latestVersion;
        setUpdateHint(`⬆ v${ver}`, 'ready');
        if (fromManual || dismissedVersion !== ver) {
          showUpdateToast(formatAvailableUpdateText(ver), {
            showInstall: Boolean(latestUpdateInfo.downloadUrl),
            showOpen: !latestUpdateInfo.downloadUrl,
            kind: 'update',
          });
        }
      }
      break;
    case 'up_to_date':
      updateBusy = false;
      setUpdateHint(`✓ v${appVersion}`);
      showUpdateToast(`✓ ${t('toast.up_to_date', { ver: appVersion })}`, { autoHideMs: 2600, kind: 'transient' });
      break;
    case 'downloading':
    case 'verifying':
    case 'installing':
      updateBusy = true;
      setUpdateHint(t('menu.checking_short'), 'ready');
      showUpdateToast(`⏳ ${ev.message}`, { busy: true, kind: 'transient' });
      break;
    case 'error':
      updateBusy = false;
      setUpdateHint('⚠', 'error');
      showUpdateToast(`⚠ ${ev.message}`, {
        showOpen: true,
        autoHideMs: 5200,
        kind: 'transient',
      });
      break;
  }
}

async function triggerInstallUpdate(): Promise<void> {
  if (updateBusy || !latestUpdateInfo || !latestUpdateInfo.hasUpdate) return;
  updateBusy = true;
  closeContextMenu();
  showUpdateToast(`⏳ 正在下载 v${latestUpdateInfo.latestVersion}...`, { busy: true });
  setUpdateHint('下载中...', 'ready');
  try {
    await invoke('install_update', { info: latestUpdateInfo });
  } catch (err) {
    updateBusy = false;
    const msg = typeof err === 'string' ? err : String(err);
    setUpdateHint('更新失败', 'error');
    showUpdateToast(`⚠ ${msg}`, { showOpen: true, autoHideMs: 6500 });
  }
}

async function triggerManualUpdateCheck(): Promise<void> {
  if (updateBusy) return;
  // If we already know an update is ready, clicking the menu item immediately starts installing it!
  if (latestUpdateInfo?.hasUpdate && latestUpdateInfo.downloadUrl) {
    await triggerInstallUpdate();
    return;
  }
  updateBusy = true;
  setUpdateHint(t('menu.checking_short'));
  closeContextMenu();
  showUpdateToast(t('toast.checking'), { busy: true });
  try {
    const info = await invoke<UpdateInfo>('check_for_update');
    handleUpdateProgressEvent(
      {
        stage: info.hasUpdate ? 'available' : 'up_to_date',
        message: info.hasUpdate
          ? t('toast.available', { ver: info.latestVersion })
          : t('toast.up_to_date', { ver: info.currentVersion }),
        info,
      },
      true,
    );
  } catch (err) {
    const msg = typeof err === 'string' ? err : String(err);
    handleUpdateProgressEvent({ stage: 'error', message: msg, info: null }, true);
  }
}

async function bootstrap(): Promise<void> {
  engine.start();

  // Hide Windows-only desktop shortcut button on macOS
  if (/Mac/i.test(navigator.platform) || /Macintosh/i.test(navigator.userAgent)) {
    const shortcutBtn = document.getElementById('btn-desktop-shortcut');
    if (shortcutBtn) shortcutBtn.style.display = 'none';
  }

  try {
    const [loadedSettings, loadedCats, loadedVer, resolvedLoc, loadedAdmin] = await Promise.all([
      invoke<AppSettings>('get_settings'),
      invoke<CatSkinConfig[]>('get_cats'),
      invoke<string>('get_app_version'),
      invoke<string>('get_resolved_locale').catch(() => ''),
      invoke<{ supported: boolean; elevated: boolean }>('get_admin_status').catch(() => ({
        supported: false,
        elevated: false,
      })),
    ]);
    settings = loadedSettings;
    adminStatus = loadedAdmin;
    lastKnownLockState = settings.clickThroughLocked;
    if (Array.isArray(loadedCats) && loadedCats.length > 0) {
      catList = loadedCats;
    }
    if (loadedVer) {
      appVersion = loadedVer;
      setUpdateHint(`v${appVersion}`);
    }
    if (resolvedLoc) {
      resolvedBackendLocale = resolvedLoc;
    }
    syncMenuUI();
  } catch (err) {
    console.error('Failed to load settings or cats:', err);
  }

  await listen<UpdateProgressEvent>('kuro-update-status', (ev) => {
    handleUpdateProgressEvent(ev.payload, false);
  });

  btnToastInstallEl.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerInstallUpdate();
  });

  btnToastUnlockEl.addEventListener('click', (e) => {
    e.stopPropagation();
    hideUpdateToast(false);
    void applySettingsPatch({ clickThroughLocked: false });
  });

  btnToastAdminEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideUpdateToast(false);
    void invoke('restart_as_admin');
  });

  btnToastOpenEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const url = latestUpdateInfo?.releaseUrl || 'https://github.com/sawyerfeng/KuroCat-Duo/releases/latest';
    void invoke('open_release_page', { url });
  });

  btnToastCloseEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentToastKind === 'update' && latestUpdateInfo?.hasUpdate) {
      dismissedVersion = latestUpdateInfo.latestVersion;
      saveDismissedVersion(latestUpdateInfo.latestVersion);
      hideUpdateToast(false);
    } else if (currentToastKind === 'admin') {
      saveAdminHintDismissed();
      hideUpdateToast(true);
    } else {
      hideUpdateToast(true);
    }
  });

  window.addEventListener('resize', () => {
    if (
      !updateToastEl.classList.contains('hidden') &&
      currentToastKind === 'update' &&
      latestUpdateInfo?.hasUpdate &&
      !updateBusy
    ) {
      updateToastTextEl.textContent = formatAvailableUpdateText(latestUpdateInfo.latestVersion);
    }
  });

  if (scaleSliderEl) {
    scaleSliderEl.addEventListener('pointerdown', () => {
      sliderDragging = true;
    });
    scaleSliderEl.addEventListener('input', () => {
      sliderDragging = true;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      updateScaleSliderVisual(nextScale);
      engine.setRenderScale(nextScale);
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
      applyPetOpacity(nextOpacity);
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
      applyPetOpacity(1.0);
      void invoke('preview_opacity', { opacity: 1.0 }).catch(() => {});
      void applySettingsPatch({ opacity: 1.0 });
    });
  }

  await listen<AppSettings>('kuro-settings', (ev) => {
    const prevLock = lastKnownLockState;
    const prevRenderMode = settings.renderMode;
    settings = ev.payload;
    if (prevRenderMode === '2d' && settings.renderMode !== '2d') {
      webgl3dUnavailable = false;
    }
    lastKnownLockState = settings.clickThroughLocked;
    syncMenuUI();
    if (prevLock !== null && prevLock !== settings.clickThroughLocked) {
      if (settings.clickThroughLocked) {
        showUpdateToast(formatLockedToastText(false), {
          showUnlock: true,
          autoHideMs: 4200,
          kind: 'transient',
        });
      } else {
        showUpdateToast(
          window.innerWidth < 260 ? '🔓' : `🔓 ${t('toast.unlocked')}`,
          { autoHideMs: 2200, kind: 'transient' },
        );
      }
    }
  });

  await listen<CatSkinConfig[]>('kuro-cats', (ev) => {
    if (Array.isArray(ev.payload) && ev.payload.length > 0) {
      catList = ev.payload;
      syncMenuUI();
    }
  });

  await listen('kuro-open-tail-picker', () => {
    void openTailPicker();
  });

  await listen<number>('kuro-scale-preview', (ev) => {
    if (typeof ev.payload === 'number' && Number.isFinite(ev.payload)) {
      engine.setRenderScale(Math.max(0.2, Math.min(1.5, ev.payload)));
    }
  });

  await listen<number>('kuro-opacity-preview', (ev) => {
    if (typeof ev.payload === 'number' && Number.isFinite(ev.payload)) {
      applyPetOpacity(ev.payload);
    }
  });

  btnTailDoneEl.addEventListener('click', (e) => {
    e.stopPropagation();
    void confirmTailPicker();
  });

  btnTailCancelEl.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTailPicker();
  });

  window.addEventListener('resize', () => {
    if (tailPickerOpen) syncTailPickerBounds();
  });
  tailPickerBarEl.addEventListener('animationend', () => {
    if (!tailPickerOpen) return;
    syncTailPickerBounds();
    syncWin7OverlayFn?.(false);
  });

  tailPickerBarEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-tailpreset]');
    if (!btn) return;
    e.stopPropagation();
    const preset = btn.dataset.tailpreset;
    if (preset) applyTailPreset(preset);
  });

  let lastDragGlobalX: number | null = null;
  let dragInFlight = false;
  let nativeDragActive = false;
  let localLeftMouseDown = false;
  let localRightMouseDown = false;
  let cancelPendingTapVsDrag: (() => void) | null = null;

  const computeKeySoundPan = (vk: number): number => {
    const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
    const spec = resolveKeyByVk(vk, kbLayout);
    if (!spec) return 0;
    const layout = getKeyboardLayout(kbLayout);
    const centerU = spec.uStart + spec.uWidth * 0.5;
    const normX = Math.max(0, Math.min(1, centerU / layout.totalUnits));
    return (normX * 2 - 1) * 0.35;
  };

  await listen<InputEvent>('kuro-input', (ev) => {
    const p = ev.payload;
    if (settings.coworkEnabled && !tailPickerOpen) {
      coworkClient.sendLocalInput(p);
    }
    switch (p.kind) {
      case 'keyDown':
        agentCompanion.notifyRealUserInput();
        if (!p.repeat && isDualStageActive()) {
          coworkTogetherKeys += 1;
          localComboKeyTimes.push(performance.now());
        }
        if (tailPickerOpen) {
          if (!p.repeat) {
            const spec = resolveKeyByVk(p.vk, settings.keyboardLayout);
            if (spec) {
              toggleTailKeyId(spec.id);
            }
          }
          break;
        }
        if (!p.repeat && settings.typingSoundEnabled) {
          catAudio.playKeyDown(p.vk, computeKeySoundPan(p.vk));
        }
        if (active3d && engine3d) engine3d.onKeyDown(p.vk, p.repeat);
        else engine.onKeyDown(p.vk, p.repeat);
        break;
      case 'keyUp':
        if (!tailPickerOpen && settings.typingSoundEnabled) {
          catAudio.playKeyUp(p.vk, computeKeySoundPan(p.vk));
        }
        if (active3d || tailPickerOpen) engine3d?.onKeyUp(p.vk);
        if (!active3d) {
          engine.onKeyUp(p.vk);
        }
        break;
      case 'mouseMove': {
        if (canvas.classList.contains('pet-dragging') || canvas3d.classList.contains('pet-dragging')) {
          const prevX = lastDragGlobalX;
          lastDragGlobalX = p.nx;
          if (prevX !== null) {
            const vx = (p.nx - prevX) * 68;
            if (active3d && engine3d) engine3d.updateDragVelocity(vx);
            else engine.updateDragVelocity(vx);
          }
        }
        if (active3d && engine3d) engine3d.onGlobalMouseMove(p.nx, p.ny);
        else engine.onGlobalMouseMove(p.nx, p.ny);
        break;
      }
      case 'mouseDown':
        if (p.button === 'left') localLeftMouseDown = true;
        if (p.button === 'right') localRightMouseDown = true;
        agentCompanion.notifyRealUserInput();
        if (settings.typingSoundEnabled) {
          catAudio.playMouseDown(p.button);
        }
        if (active3d && engine3d) engine3d.onMouseDown(p.button);
        else engine.onMouseDown(p.button);
        break;
      case 'mouseUp':
        if (p.button === 'left') {
          localLeftMouseDown = false;
          resolveLinuxMouseUp?.();
          cancelPendingTapVsDrag?.();
        }
        if (p.button === 'right') localRightMouseDown = false;
        if (settings.typingSoundEnabled) {
          catAudio.playMouseUp(p.button);
        }
        if (active3d && engine3d) engine3d.onMouseUp(p.button);
        else engine.onMouseUp(p.button);
        break;
      case 'mouseWheel':
        if (active3d && engine3d) engine3d.onMouseWheel();
        else engine.onMouseWheel();
        break;
      case 'privacyTyping':
        if (active3d && engine3d) engine3d.onPrivacyTyping();
        else engine.onPrivacyTyping();
        break;
    }
  });

  await listen<boolean>('kuro-privacy', (ev) => {
    privacyActive = Boolean(ev.payload);
    engine.setPrivacyMode(privacyActive);
    engine3d?.setPrivacyMode(privacyActive);
    agentCompanion.setPrivacyMode(privacyActive);
    if (settings.coworkEnabled) {
      coworkClient.sendPrivacy(privacyActive);
    }
  });

  await listen<AgentCompanionEvent>('kuro-agent-event', (ev) => {
    agentCompanion.handleEvent(ev.payload);
    if (
      settings.coworkEnabled &&
      settings.coworkSyncAi !== false &&
      typeof ev.payload.text === 'string' &&
      ev.payload.text.trim()
    ) {
      coworkClient.sendBubble({
        text: ev.payload.text.trim(),
        source: ev.payload.source || 'AI',
        ttlMs: ev.payload.ttlMs ?? 5500,
      });
      if (isDualStageActive()) {
        if (CELEBRATE_KEYWORDS_RE.test(ev.payload.text)) {
          triggerBothCelebrate();
        } else {
          coworkDesk.triggerPeerMood('peek_watch');
        }
      }
    }
  });

  await listen<{
    type?: string;
    text?: string;
    emoji?: string;
    action?: CoworkInteractAction;
    durationSec?: number;
  }>('kuro-cowork-action', (ev) => {
    const act = ev.payload;
    if (!act || !act.type) return;
    switch (act.type) {
      case 'reconnect':
        coworkClient.reconnectNow();
        break;
      case 'send_bubble': {
        const text = (act.text || '').trim();
        if (!text) break;
        coworkClient.sendBubble({ text, emoji: act.emoji || '', ttlMs: 5500 });
        agentCompanion.handleEvent({
          kind: 'bubble',
          text: act.emoji ? `${act.emoji} ${text}` : text,
          ttlMs: 3600,
        });
        if (CELEBRATE_KEYWORDS_RE.test(text) && isDualStageActive()) {
          triggerBothCelebrate();
        }
        break;
      }
      case 'interact_peer': {
        const action: CoworkInteractAction = act.action || 'pet';
        performLocalPeerInteract(action, true);
        break;
      }
      case 'pomo_start': {
        const pomo: CoworkPomoEvent = {
          state: 'start',
          durationSec: act.durationSec || 25 * 60,
          startedAt: Date.now(),
        };
        coworkDesk.applyPomoEvent(pomo);
        coworkClient.sendPomo(pomo);
        break;
      }
      case 'pomo_break': {
        const pomo: CoworkPomoEvent = {
          state: 'break',
          durationSec: act.durationSec || 5 * 60,
          startedAt: Date.now(),
        };
        coworkDesk.applyPomoEvent(pomo);
        coworkClient.sendPomo(pomo);
        break;
      }
      case 'pomo_stop': {
        const pomo: CoworkPomoEvent = {
          state: 'stop',
          durationSec: 0,
          startedAt: Date.now(),
        };
        coworkDesk.applyPomoEvent(pomo);
        coworkClient.sendPomo(pomo);
        break;
      }
    }
  });

  await listen<string>('kuro-peek-edge', (ev) => {
    const raw = ev.payload;
    const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
    applyDualPeekEdge(edge, false);
  });

  await listen<string>('kuro-peek-preview', (ev) => {
    const raw = ev.payload;
    const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
    applyDualPeekEdge(edge, true);
  });

  // Periodic in-memory Co-Work ticker: Combo Fire heat, Sleep Watch curiosity, and RAM-only Session Ledger!
  window.setInterval(() => {
    const now = performance.now();
    if (!isDualStageActive()) {
      localComboKeyTimes.length = 0;
      peerComboKeyTimes.length = 0;
      return;
    }
    const cutoff = now - 1600;
    while (localComboKeyTimes.length > 0 && localComboKeyTimes[0] < cutoff) localComboKeyTimes.shift();
    while (peerComboKeyTimes.length > 0 && peerComboKeyTimes[0] < cutoff) peerComboKeyTimes.shift();
    const localCps = localComboKeyTimes.length / 1.6;
    const peerCps = peerComboKeyTimes.length / 1.6;
    const combined = localCps + peerCps;
    const heat = localCps >= 2.0 && peerCps >= 2.0 && combined >= 5.0 ? Math.min(1, (combined - 4.5) / 7.5) : 0;
    engine.setComboHeat(heat);
    engine3d?.setComboHeat(heat);
    coworkDesk.setComboHeat(heat);

    // Sleep watch: awake cat periodically glances curiously at sleeping buddy!
    const localSleep = getLocalActiveEngine().isAsleep();
    const peerSleep = coworkDesk.isPeerAsleep();
    if (localSleep !== peerSleep && now - lastSleepWatchAt > 10_000) {
      lastSleepWatchAt = now;
      if (peerSleep && !localSleep) {
        getLocalActiveEngine().triggerCoWorkGreet('peek_watch', 1);
      } else if (localSleep && !peerSleep) {
        coworkDesk.triggerPeerMood('peek_watch');
      }
    }
  }, 250);

  window.setInterval(() => {
    updateOffworkCountdown();
    if (!isDualStageActive()) return;
    coworkTogetherSeconds += 1;
    const now = Date.now();
    if (lastKnownCoworkStatus && now - lastLedgerReportAt >= 4000) {
      lastLedgerReportAt = now;
      reportCoworkStatusWithLedger(lastKnownCoworkStatus);
    }
  }, 1000);

  await listen<boolean>('kuro-native-drag', (ev) => {
    const active = Boolean(ev.payload);
    nativeDragActive = active;
    if (active) {
      // macOS unfocused first-click fallback claimed this drag directly in Rust:
      // cancel any armed JS tap detector and enter scruff-lift + velocity sway seamlessly!
      cancelPendingTapVsDrag?.();
      lastDragGlobalX = null;
      canvas.classList.add('pet-dragging');
      canvas3d.classList.add('pet-dragging');
      applyDualPeekEdge('none', true);
      if (engine.getPeekEdge() !== 'none' || (engine3d?.getPeekEdge() ?? 'none') !== 'none') {
        applyDualPeekEdge('none', false);
      }
      if (active3d && engine3d) engine3d.setDragging(true);
      else engine.setDragging(true);
    } else if (!dragInFlight) {
      lastDragGlobalX = null;
      canvas.classList.remove('pet-dragging');
      canvas3d.classList.remove('pet-dragging');
      engine.setDragging(false);
      engine3d?.setDragging(false);
      engine.onMouseUp('left');
      engine3d?.onMouseUp('left');
    }
  });

  try {
    gameActive = await invoke<boolean>('get_game_active');
    const wearNow = shouldWearHeadphonesNow();
    engine.setGameActive(gameActive);
    engine3d?.setGameActive(gameActive);
    engine.setHeadphones(wearNow);
    engine3d?.setHeadphones(wearNow);
  } catch {
    // non-Tauri or older backend
  }

  await listen<{ active?: boolean; gameName?: string | null; needsAdmin?: boolean }>('kuro-game-active', (ev) => {
    gameActive = Boolean(ev.payload?.active);
    const wearNow = shouldWearHeadphonesNow();
    engine.setGameActive(gameActive);
    engine3d?.setGameActive(gameActive);
    engine.setHeadphones(wearNow);
    engine3d?.setHeadphones(wearNow);

    if (
      isWindowsPlatform() &&
      gameActive &&
      ev.payload?.needsAdmin &&
      !updateBusy &&
      !adminHintShownThisSession &&
      !isAdminHintDismissed()
    ) {
      adminHintShownThisSession = true;
      showUpdateToast(formatAdminGameToastText(), {
        showAdmin: true,
        autoHideMs: 14000,
        kind: 'admin',
      });
    }
  });

  let lastPetHover = false;
  let lastPeerPetHover = false;
  await listen<WindowCursorInfo>('kuro-cursor', (ev) => {
    const c = ev.payload;
    altOverride = Boolean(c.altOverride);
    const draggingNow = dragInFlight || nativeDragActive;
    const interactive = !settings.clickThroughLocked || altOverride;

    if (isDualStageActive()) {
      const dualPeeking =
        engine.getPeekEdge() !== 'none' || (engine3d?.getPeekEdge() ?? 'none') !== 'none';
      const overPeerSlot = dualPeeking ? c.relY >= 0.5 : c.relX >= 0.5;
      const localRelX = dualPeeking ? c.relX : overPeerSlot ? 1.15 : c.relX * 2;
      const localOverCat = !overPeerSlot && c.overCat && interactive && !draggingNow;
      const peerRelX = dualPeeking ? c.relX : overPeerSlot ? (c.relX - 0.5) * 2 : -0.15;
      const peerOverCat =
        overPeerSlot &&
        c.overCat &&
        interactive &&
        !draggingNow &&
        !localLeftMouseDown &&
        !localRightMouseDown;

      if (active3d && engine3d) engine3d.onWindowCursor(localRelX, c.relY, localOverCat);
      else engine.onWindowCursor(localRelX, c.relY, localOverCat);
      coworkDesk.onPeerWindowCursor(
        peerRelX,
        c.relY,
        peerOverCat,
        c.relX,
        c.relY,
        interactive && !draggingNow,
      );

      // Only trigger partner jealousy when the user is genuinely petting their own cat (back-and-forth strokes),
      // never on casual hover or cursor pass-through.
      if (localOverCat && !dualPeeking && getLocalActiveEngine().isCursorPetting()) {
        const now = performance.now();
        if (now - lastJealousPeerAt > JEALOUS_PEER_SEND_COOLDOWN_MS) {
          lastJealousPeerAt = now;
          coworkDesk.triggerPeerMood('glare_jealous');
          coworkClient.sendInteract('local_petted');
        }
      }

      const petHover = localOverCat && interactive;
      if (petHover !== lastPetHover) {
        lastPetHover = petHover;
        canvas.classList.toggle('pet-hover', petHover);
        canvas3d.classList.toggle('pet-hover', petHover);
      }
      if (peerOverCat !== lastPeerPetHover) {
        lastPeerPetHover = peerOverCat;
        coworkDesk.setPeerHoverCursor(peerOverCat);
      }
      return;
    }

    const singleOverCat = c.overCat && !draggingNow;
    if (active3d && engine3d) engine3d.onWindowCursor(c.relX, c.relY, singleOverCat);
    else engine.onWindowCursor(c.relX, c.relY, singleOverCat);
    const petHover = singleOverCat && interactive;
    if (petHover !== lastPetHover) {
      lastPetHover = petHover;
      canvas.classList.toggle('pet-hover', petHover);
      canvas3d.classList.toggle('pet-hover', petHover);
    }
    if (lastPeerPetHover) {
      lastPeerPetHover = false;
      coworkDesk.setPeerHoverCursor(false);
    }
  });

  canvas.addEventListener('mousemove', (e) => {
    if (!tailPickerOpen) return;
    const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
    engine.setTailPickerHover(hit ? hit.id : null);
    canvas.classList.toggle('tail-key-hover', Boolean(hit));
  });

  canvas.addEventListener('mouseleave', () => {
    if (!tailPickerOpen) return;
    engine.setTailPickerHover(null);
    canvas.classList.remove('tail-key-hover');
  });

  // Left-click: quick tap (< 4px / < 220ms) pokes nose/tail/chin/head; drag >= 4px enters scruffed drag mode!
  const usesNativeDrag = isWindowsPlatform() || isMacPlatform();
  let resolveLinuxMouseUp: (() => void) | null = null;
  const waitForFallbackMouseUp = (): Promise<void> =>
    new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolveLinuxMouseUp = null;
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
        window.clearTimeout(timer);
        resolve();
      };
      resolveLinuxMouseUp = finish;
      window.addEventListener('mouseup', finish, { once: true });
      window.addEventListener('blur', finish, { once: true });
      const timer = window.setTimeout(finish, 15000);
    });

  const runPetWindowDrag = async () => {
    if (dragInFlight) return;
    dragInFlight = true;
    lastDragGlobalX = null;
    canvas.classList.add('pet-dragging');
    canvas3d.classList.add('pet-dragging');
    // Pulling from edge immediately pops out of peek mode into scruffed drag for BOTH cats and dafeiyu!
    // Let backend `start_pet_drag` (Win/macOS) or `wait_linux_drag_end` (Linux X11) atomically read & clear
    // `state.peek_edge` so `pulled_from_edge` suppression has zero IPC race conditions.
    const wasPeeking =
      engine.getPeekEdge() !== 'none' || (engine3d?.getPeekEdge() ?? 'none') !== 'none';
    applyDualPeekEdge('none', true);
    if (wasPeeking) {
      applyDualPeekEdge('none', false);
    }
    if (active3d && engine3d) engine3d.setDragging(true);
    else engine.setDragging(true);
    let usedFallbackDrag = false;
    try {
      if (usesNativeDrag) {
        // Both Windows and macOS use native `start_pet_drag`, which coordinates `state.dragging`
        // internally (via atomic `MACOS_NATIVE_DRAG_ACTIVE` on macOS). Do NOT pre-call `set_dragging(true)`
        // beforehand; only call `set_dragging` when falling back to `getCurrentWindow().startDragging()`.
        const nativeHandled = await invoke<boolean>('start_pet_drag').catch(() => false);
        if (!nativeHandled) {
          usedFallbackDrag = true;
          if (wasPeeking) {
            void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
          }
          void invoke('set_dragging', { dragging: true });
          await getCurrentWindow().startDragging();
        }
      } else {
        usedFallbackDrag = true;
        void invoke('set_dragging', { dragging: true });
        await getCurrentWindow().startDragging();
        // On Linux, GTK `begin_move_drag` resolves immediately (~1ms) before mouse release:
        // wait until the user actually releases Button 1 (with live 200ms edge-peek preview on X11,
        // or falling back to `mouseUp` event on pure Wayland without X11).
        const linuxWaited = await invoke<boolean>('wait_linux_drag_end').catch(() => false);
        if (!linuxWaited) {
          if (wasPeeking) {
            void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
          }
          await waitForFallbackMouseUp();
        }
      }
    } finally {
      dragInFlight = false;
      lastDragGlobalX = null;
      canvas.classList.remove('pet-dragging');
      canvas3d.classList.remove('pet-dragging');
      engine.setDragging(false);
      engine3d?.setDragging(false);
      engine.onMouseUp('left');
      engine3d?.onMouseUp('left');
      if (usedFallbackDrag) {
        void invoke('set_dragging', { dragging: false });
      }
      void invoke<string>('sync_peek_edge_after_drag')
        .then((raw) => {
          const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
          applyDualPeekEdge(edge, false);
          return invoke('save_window_pos');
        })
        .catch(() => {
          void invoke('save_window_pos').catch(() => {});
        });
    }
  };

  const handleCanvasMouseDown = async (e: MouseEvent) => {
    if (e.button !== 0) return;
    closeContextMenu();
    if (tailPickerOpen) {
      const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        toggleTailKeyId(hit.id);
        return;
      }
    }
    if (settings.clickThroughLocked && !altOverride && !e.altKey) return;
    if (nativeDragActive || dragInFlight) return;
    if ((e.target as HTMLElement | null)?.closest('#peer-interact-dock, #peer-highfive-cta')) {
      return;
    }

    const downX = e.clientX;
    const downY = e.clientY;
    const downAt = performance.now();

    const isSharedMode = Boolean(isDualStageActive() && settings.coworkLayout !== 'dual');
    const isPeerTarget = isSharedMode
      ? downX >= window.innerWidth * 0.5
      : isDualStageActive() && peerSlotEl.contains(e.target as Node);

    // On Linux, startDragging() must fire synchronously inside mousedown,
    // so only intercept direct taps on the crisp nose/tail hotspots; everywhere else drags immediately.
    if (!usesNativeDrag) {
      const zone = isPeerTarget
        ? coworkDesk.hitTestPeerZoneAtClientPoint(downX, downY)
        : active3d && engine3d
          ? engine3d.hitTestCatZoneAtClientPoint(downX, downY)
          : engine.hitTestCatZoneAtClientPoint(downX, downY);
      if (zone === 'nose' || zone === 'tail' || (isPeerTarget && coworkDesk.isPeerHighFivePending() && zone !== null)) {
        if (isPeerTarget) coworkDesk.onPeerTapAtClientPoint(downX, downY);
        else if (active3d && engine3d) engine3d.onCatTapAtClientPoint(downX, downY);
        else engine.onCatTapAtClientPoint(downX, downY);
        return;
      }
      await runPetWindowDrag();
      return;
    }

    // On Windows & macOS (native 120Hz start_pet_drag), wait up to 4px movement or 220ms hold
    // to cleanly separate Tap (boop nose/tail/chin/head) vs Scruff Drag!
    const DRAG_THRESHOLD_PX = 4;
    const TAP_MAX_MS = 220;
    let settled = false;
    let holdTimer: number | null = null;

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (cancelPendingTapVsDrag === onCancel) {
        cancelPendingTapVsDrag = null;
      }
    };

    const beginDrag = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (nativeDragActive) return;
      void runPetWindowDrag();
    };

    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) >= DRAG_THRESHOLD_PX) {
        beginDrag();
      }
    };

    const onUp = (ev: MouseEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (nativeDragActive) return;
      const dt = performance.now() - downAt;
      const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      if (dist < DRAG_THRESHOLD_PX && dt <= TAP_MAX_MS) {
        if (isPeerTarget) coworkDesk.onPeerTapAtClientPoint(downX, downY);
        else if (active3d && engine3d) engine3d.onCatTapAtClientPoint(downX, downY);
        else engine.onCatTapAtClientPoint(downX, downY);
      }
    };

    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };

    cancelPendingTapVsDrag?.();
    cancelPendingTapVsDrag = onCancel;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    holdTimer = window.setTimeout(beginDrag, TAP_MAX_MS);
  };
  canvas3dMouseDownListener = handleCanvasMouseDown;
  canvas.addEventListener('mousedown', handleCanvasMouseDown);
  peerSlotEl.addEventListener('mousedown', handleCanvasMouseDown);

  // Right-click opens sleek dark glass settings menu (both 2D & 3D canvases!)
  const handleCanvasContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (tailPickerSaving) return;
    if (tailPickerOpen) {
      closeTailPicker();
    }
    if (settings.clickThroughLocked && !altOverride && !e.altKey) return;
    openContextMenu(e.clientX, e.clientY);
  };
  canvas3dContextMenuListener = handleCanvasContextMenu;
  canvas.addEventListener('contextmenu', handleCanvasContextMenu);
  peerSlotEl.addEventListener('contextmenu', handleCanvasContextMenu);
  const handleCanvasDblClick = () => {
    if (engine.getPeekEdge() !== 'none' || (engine3d?.getPeekEdge() ?? 'none') !== 'none') {
      applyDualPeekEdge('none', false);
      void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
    }
  };
  canvas3dDblClickListener = handleCanvasDblClick;
  canvas.addEventListener('dblclick', handleCanvasDblClick);
  peerSlotEl.addEventListener('dblclick', handleCanvasDblClick);
  bindCanvas3dListeners(canvas3d);

  // Side menu window auto-closes on its own focus loss; do NOT close on main blur (clicking the menu blurs main!)
  window.addEventListener('keydown', (e) => {
    if (tailPickerOpen) {
      // Enter and Space can be selected without activating the focused toolbar button.
      e.preventDefault();
    } else if (e.key === 'Escape') {
      closeContextMenu();
    }
  });

  menuEl.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action], [data-scale], [data-breed], [data-rendermode], [data-collar], [data-headphonemode], [data-kblayout], [data-kborient], [data-tailmode], [data-fpscap], [data-lang]',
    );
    if (!target) return;

    const fpsAttr = target.dataset.fpscap;
    if (fpsAttr === '0' || fpsAttr === '30') {
      void applySettingsPatch({ fpsCap: fpsAttr === '30' ? 30 : 0 });
      return;
    }

    const langAttr = target.dataset.lang;
    if (langAttr) {
      void applySettingsPatch({ language: normalizeLanguageSetting(langAttr) });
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
      closeContextMenu();
      return;
    }

    const kbOrientAttr = target.dataset.kborient;
    if (kbOrientAttr === 'cat' || kbOrientAttr === 'viewer') {
      void applySettingsPatch({ keyboardOrientation: kbOrientAttr });
      closeContextMenu();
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
      closeContextMenu();
      return;
    }

    const scaleAttr = target.dataset.scale;
    if (scaleAttr) {
      void applySettingsPatch({ scale: Number(scaleAttr) });
      closeContextMenu();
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
        closeContextMenu();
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
      case 'toggle-mcp':
        void applySettingsPatch({ mcpEnabled: !settings.mcpEnabled });
        break;
      case 'copy-mcp':
        void copyMcpConfig();
        break;
      case 'copy-hooks':
        void copyAgentHooksConfig();
        break;
      case 'restart-admin':
        if (adminStatus.supported && !adminStatus.elevated) {
          closeContextMenu();
          void invoke('restart_as_admin').catch(() => {});
        }
        break;
      case 'desktop-shortcut':
        void createDesktopShortcut();
        break;
      case 'check-update':
        void triggerManualUpdateCheck();
        break;
      case 'open-tail-picker':
        void openTailPicker();
        break;
      case 'reset-pos':
        void invoke('reset_position');
        closeContextMenu();
        break;
      case 'quit':
        void invoke('quit_app');
        break;
    }
  });

  // On Windows 7/8 (where Microsoft WebView2 does not support DirectComposition alpha),
  // stream the live 2D Canvas RGBA pixels via zero-copy binary IPC to a native Win32
  // UpdateLayeredWindow(ULW_ALPHA) presenter window for true 256-level per-pixel anti-aliased
  // transparency (zero white box, zero jagged edges) on both Aero and Win7 Basic desktops.
  try {
    const useWin7Ulw = await invoke<boolean>('is_win7_ulw_mode');
    if (useWin7Ulw) {
      isWin7Ulw = true;
      coworkDesk.setWin7Ulw(true);
      applyPetOpacity(settings.opacity);
      activateRenderEngine();
      document.documentElement.classList.add('win7-ulw-mode');
      const petCtx = canvas.getContext('2d');
      let win7Visible = true;
      let frameBusy = false;
      let lastPresentMs = 0;
      let lastFrameKey = '';
      let lastOverlayKey = '';

      const syncWin7Overlay = (focusMenu = false) => {
        const dpr = Math.max(window.devicePixelRatio || 1, 1);
        const physW = Math.max(1, Math.round(window.innerWidth * dpr));
        const physH = Math.max(1, Math.round(window.innerHeight * dpr));
        const rects: number[] = [];

        if (menuEl && !menuEl.classList.contains('hidden')) {
          const r = menuEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              Math.max(0, Math.floor(r.top * dpr)),
              Math.min(physW, Math.ceil(r.right * dpr)),
              Math.min(physH, Math.ceil(r.bottom * dpr)),
              Math.round(12 * dpr),
            );
          }
        }
        if (tailPickerBarEl && !tailPickerBarEl.classList.contains('hidden')) {
          const toolbar = tailPickerBarEl.getBoundingClientRect();
          const closeButton = btnTailCancelEl.getBoundingClientRect();
          const pickerRegions = [
            { rect: toolbar, radius: 13 },
            { rect: closeButton, radius: closeButton.width / 2 },
          ];
          for (const { rect, radius } of pickerRegions) {
            if (rect.width <= 2 || rect.height <= 2) continue;
            rects.push(
              Math.max(0, Math.floor(rect.left * dpr)),
              Math.max(0, Math.floor(rect.top * dpr)),
              Math.min(physW, Math.ceil(rect.right * dpr)),
              Math.min(physH, Math.ceil(rect.bottom * dpr)),
              Math.round(radius * dpr),
            );
          }
        }
        if (updateToastEl && !updateToastEl.classList.contains('hidden')) {
          const r = updateToastEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            const top = Math.max(0, Math.floor(r.top * dpr));
            const bot = Math.min(physH, Math.ceil(r.bottom * dpr));
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              top,
              Math.min(physW, Math.ceil(r.right * dpr)),
              bot,
              Math.max(8, Math.round((bot - top) / 2)),
            );
          }
        }

        const key = rects.join(',');
        if (!focusMenu && key === lastOverlayKey) return;
        lastOverlayKey = key;
        void invoke('win7_sync_overlay', { rects, focusMenu });
      };
      syncWin7OverlayFn = syncWin7Overlay;

      await listen<{ x: number; y: number }>('kuro-win7-contextmenu', (ev) => {
        openContextMenu(ev.payload.x, ev.payload.y);
      });
      await listen('kuro-win7-close-menu', () => {
        closeContextMenu();
      });
      await listen<boolean>('kuro-win7-visibility', (ev) => {
        win7Visible = Boolean(ev.payload);
        if (win7Visible) {
          lastFrameKey = '';
        }
      });

      const presentWin7Frame = () => {
        if (!win7Visible || frameBusy || !petCtx) return;
        const now = performance.now();
        if (now - lastPresentMs < 28) return;
        const w = canvas.width;
        const h = canvas.height;
        if (w < 8 || h < 8) return;

        const imgData = petCtx.getImageData(0, 0, w, h);
        const u32 = new Uint32Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength >>> 2,
        );
        let hash = 2166136261 >>> 0;
        hash = Math.imul(hash ^ w, 16777619) >>> 0;
        hash = Math.imul(hash ^ h, 16777619) >>> 0;
        for (let i = 0; i < u32.length; i++) {
          hash = Math.imul(hash ^ u32[i], 16777619) >>> 0;
        }
        const key = `${w}x${h}:${hash}`;
        if (key === lastFrameKey) return;

        lastFrameKey = key;
        lastPresentMs = now;
        frameBusy = true;
        const payload = new Uint8Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength,
        );
        void invoke('win7_present_frame', payload, {
          headers: { 'x-w': String(w), 'x-h': String(h) },
        }).finally(() => {
          frameBusy = false;
        });
      };

      engine.onAfterRender = presentWin7Frame;
      // Kick initial presentation immediately & keep overlay bounds in sync if toast/menu resizes
      setTimeout(presentWin7Frame, 30);
      setInterval(() => syncWin7Overlay(false), 200);
    }
  } catch {
    // Non-Win7 or unsupported: keep native transparency untouched
  }

  // Issue #41 safety reminder: when click-through lock was persisted across restarts,
  // briefly show a one-click [解锁] toast so users can never feel trapped (even at 20%-36% scale).
  if (
    settings.clickThroughLocked &&
    !(settings.obsEnabled && settings.obsHidePet) &&
    !(settings.liveCaptureEnabled && settings.liveHidePet)
  ) {
    showUpdateToast(formatLockedToastText(true), {
      showUnlock: true,
      autoHideMs: 5200,
      kind: 'transient',
    });
  }

  // If the background updater already discovered a release before the webview finished loading, show it.
  try {
    const cachedUpd = await invoke<UpdateInfo | null>('get_cached_update_info');
    if (cachedUpd?.hasUpdate) {
      latestUpdateInfo = cachedUpd;
      setUpdateHint(`⬆ v${cachedUpd.latestVersion}`, 'ready');
      if (updateToastEl.classList.contains('hidden')) {
        showPendingUpdateToast();
      }
    }
  } catch {
    // Ignore if command unavailable
  }
}

void bootstrap();
