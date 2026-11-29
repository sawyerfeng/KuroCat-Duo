import {
  DEFAULT_TAIL_KEY_IDS,
  KuroCatEngine,
  type CatHitZone,
  type KeyboardOrientation,
  type PeekEdge,
  type TailKeyMode,
} from './catEngine';
import { DEFAULT_BUILTIN_CATS, type CatSkinConfig } from './catSkins';
import type { KeyboardLayoutId } from './keyboardLayout';
import type { CollarColorId, KuroCatEngine3D } from './catEngine3d';
import type {
  CoworkBubbleEvent,
  CoWorkGreetKind,
  CoWorkMoodEvent,
  CoworkInputEvent,
  CoworkInteractAction,
  CoworkLayout,
  CoworkPeerInfo,
  CoworkPeerProfile,
  CoworkPomoEvent,
  CoworkStatusPreset,
  CoworkStatusSnapshot,
} from './coworkClient';
import { t } from './i18n';
import { PetStrokeDetector } from './petStroke';

const PEER_PET_SEND_COOLDOWN_MS = 8000;
const PEER_DOCK_HOVER_SHOW_DELAY_MS = 220;

export interface CoWorkDeskElements {
  deskStageEl: HTMLDivElement;
  peerSlotEl: HTMLDivElement;
  peerCanvas2d: HTMLCanvasElement;
  peerCanvas3d: HTMLCanvasElement;
  peerInteractDockEl: HTMLDivElement;
  peerHighFiveCtaEl: HTMLButtonElement;
  peerBubbleEl: HTMLDivElement;
  peerWaitingEl: HTMLDivElement;
  peerWaitingTitleEl: HTMLDivElement;
  peerWaitingSubEl: HTMLDivElement;
  localNameplateEl: HTMLDivElement;
  peerNameplateEl: HTMLDivElement;
  pomoPillEl: HTMLDivElement;
  pomoTextEl: HTMLSpanElement;
  pomoStopBtnEl: HTMLButtonElement;
}

export interface CoWorkDeskHooks {
  getBuiltinCats: () => CatSkinConfig[];
  onInteractPeer: (action: CoworkInteractAction) => void;
  onPeerSharedKey?: (vk: number, down: boolean) => void;
  onPeerDockVisibilityChange?: (open: boolean) => void;
  onStopPomoRequested: () => void;
  onPomoFocusChanged: (focusing: boolean) => void;
  onPomoCompleted: (wasBreak: boolean) => void;
}

const DEFAULT_PEER_PROFILE: CoworkPeerProfile = {
  nickname: '',
  catBreed: 'ragdoll',
  customSkin: null,
  renderMode: '3d',
  collarColor: 'blue',
  headphoneMode: 'off',
  keyboardLayout: '65',
  keyboardOrientation: 'cat',
  tailKeyMode: 'smart',
  tailKeyIds: [...DEFAULT_TAIL_KEY_IDS],
  status: '',
  statusText: '',
};

/**
 * Owns the Partner Pet's rendering engine (2D + lazy Three.js 3D), nameplate, bubble,
 * waiting card, cross-screen petting/tapping detection, and synchronized Pomodoro bar.
 */
export class CoWorkDeskController {
  private readonly els: CoWorkDeskElements;
  private readonly hooks: CoWorkDeskHooks;
  private peerCanvas3d: HTMLCanvasElement;
  private peerEngine2d: KuroCatEngine | null = null;
  private peerEngine3d: KuroCatEngine3D | null = null;
  private loadingPeer3d: Promise<void> | null = null;
  private peer3dGen = 0;
  private peer3dRecoverTimer: number | null = null;
  private peer3dLossCount = 0;
  private peerActive3d = false;
  private webglUnavailable = false;
  private enabled = false;
  private coworkLayout: CoworkLayout = 'shared';
  private localKbLayout: KeyboardLayoutId = '65';
  private localKbOrient: KeyboardOrientation = 'cat';
  private peerConnected = false;
  private peerPrivacy = false;
  private peerProfile: CoworkPeerProfile = { ...DEFAULT_PEER_PROFILE };
  private localScale = 1;
  private localFpsCap = 0;
  private localOpacity = '1';
  private localNickname = '';
  private localStatus: CoworkStatusPreset = '';
  private localStatusText = '';
  private isWin7Ulw = false;
  private peerBubbleTimer: number | null = null;
  private readonly peerPetStroke = new PetStrokeDetector();
  private lastPeerPetSentAt = 0;
  private lastPeerTypingAt = 0;
  private peerStatusDotTimer: number | null = null;
  private pendingJoinWelcome = false;
  private joinWelcomeFallbackTimer: number | null = null;
  private activeGreetKind: CoWorkGreetKind | null = null;
  private activeGreetAt = 0;
  private currentPeekEdge: PeekEdge = 'none';
  private currentPeekPreview: PeekEdge = 'none';
  private peerHighFiveUntil = 0;
  private peerHighFiveTimer: number | null = null;
  private peerDockHovered = false;
  private peerDockVisible = false;
  private peerDockShowTimer: number | null = null;
  private peerDockHideTimer: number | null = null;
  private lastReportedDockOpen = false;
  private peerDockHighFiveBtn: HTMLButtonElement | null = null;

  // Shared Pomodoro timer state
  private pomoState: 'idle' | 'start' | 'break' = 'idle';
  private pomoEndAt = 0;
  private pomoTickTimer: number | null = null;

  constructor(els: CoWorkDeskElements, hooks: CoWorkDeskHooks) {
    this.els = els;
    this.hooks = hooks;
    this.peerCanvas3d = els.peerCanvas3d;
    this.bindPeerCanvas3dListeners(this.peerCanvas3d);
    this.peerDockHighFiveBtn = els.peerInteractDockEl.querySelector<HTMLButtonElement>(
      '#btn-peer-dock-highfive',
    );

    this.els.pomoStopBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hooks.onStopPomoRequested();
    });

    this.els.peerInteractDockEl.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    this.els.peerInteractDockEl.addEventListener('mouseenter', () => {
      this.peerDockHovered = true;
      this.cancelPeerDockHide();
    });
    this.els.peerInteractDockEl.addEventListener('mouseleave', () => {
      this.peerDockHovered = false;
      this.schedulePeerDockHide(260);
    });
    this.els.peerInteractDockEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-peer-act]');
      if (!btn || !this.enabled || !this.peerConnected) return;
      const rawAct = btn.dataset.peerAct as CoworkInteractAction | undefined;
      if (!rawAct) return;
      btn.classList.add('is-popped');
      window.setTimeout(() => btn.classList.remove('is-popped'), 160);
      if (rawAct === 'highfive_offer' && this.isPeerHighFivePending()) {
        this.setPeerHighFivePending(0);
        this.hooks.onInteractPeer('highfive_accept');
        return;
      }
      this.hooks.onInteractPeer(rawAct);
    });

    this.els.peerHighFiveCtaEl.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    this.els.peerHighFiveCtaEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.enabled || !this.peerConnected) return;
      this.setPeerHighFivePending(0);
      this.hooks.onInteractPeer('highfive_accept');
    });
  }

  public setWin7Ulw(isWin7: boolean): void {
    this.isWin7Ulw = isWin7;
    if (this.enabled) {
      this.activatePeerRenderEngine();
    }
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.els.deskStageEl.classList.toggle('cowork-active', enabled);
    this.els.deskStageEl.classList.toggle('cowork-shared', enabled && this.coworkLayout === 'shared');
    this.els.peerSlotEl.classList.toggle('hidden', !enabled);
    this.els.peerNameplateEl.classList.toggle('hidden', !enabled);

    if (!enabled) {
      this.stopPomoLocal();
      this.hidePeerBubble();
      this.peerPetStroke.reset();
      this.peerConnected = false;
      this.peerPrivacy = false;
      this.setPeerHighFivePending(0);
      this.hidePeerDockImmediately();
      this.currentPeekEdge = 'none';
      this.currentPeekPreview = 'none';
      this.els.deskStageEl.classList.remove('cowork-peeking');
      this.stopAndDisposePeer();
      this.updateNameplates();
      return;
    }

    this.els.peerCanvas2d.classList.remove('hidden');
    this.peerCanvas3d.classList.add('hidden');
    this.ensurePeer2dEngine();
    this.updateWaitingVisibility();
    this.updateNameplates();
    this.syncPeerEnginesState();
    this.peerEngine2d?.resize();
    this.peerEngine2d?.start();
    this.activatePeerRenderEngine();
    this.resize();
  }

  public setLocalAppearanceParams(params: {
    scale: number;
    fpsCap: number;
    cssOpacity: string;
    nickname: string;
    status?: CoworkStatusPreset;
    statusText?: string;
    coworkLayout: CoworkLayout;
    keyboardLayout: KeyboardLayoutId;
    keyboardOrientation: KeyboardOrientation;
  }): void {
    const layoutChanged =
      this.coworkLayout !== params.coworkLayout ||
      this.localKbLayout !== params.keyboardLayout ||
      this.localKbOrient !== params.keyboardOrientation;
    this.localScale = params.scale;
    this.localFpsCap = params.fpsCap;
    this.localOpacity = params.cssOpacity;
    this.localNickname = params.nickname;
    this.localStatus = params.status || '';
    this.localStatusText = (params.statusText || '').trim();
    this.coworkLayout = params.coworkLayout;
    this.localKbLayout = params.keyboardLayout;
    this.localKbOrient = params.keyboardOrientation;

    this.els.deskStageEl.classList.toggle(
      'cowork-shared',
      this.enabled && this.coworkLayout === 'shared',
    );
    this.els.peerCanvas2d.style.opacity = this.localOpacity;
    this.peerCanvas3d.style.opacity = this.localOpacity;
    this.peerEngine2d?.setRenderScale(this.localScale);
    this.peerEngine2d?.setFpsCap(this.localFpsCap);
    this.peerEngine3d?.setFpsCap(this.localFpsCap);
    if (this.enabled && layoutChanged) {
      this.syncPeerEnginesState();
      this.resize();
    }
    this.updateNameplates();
  }

  public resize(): void {
    if (!this.enabled) return;
    this.peerEngine2d?.resize();
    this.peerEngine3d?.resize();
  }

  public isPomoFocusing(): boolean {
    return this.pomoState === 'start';
  }

  public onConnectionStatus(status: CoworkStatusSnapshot): void {
    if (!this.enabled) return;
    if (status.state === 'connected' && status.peerConnected) {
      this.peerConnected = true;
      if (status.peerName) {
        this.peerProfile.nickname = status.peerName;
      }
    } else {
      this.peerConnected = false;
    }
    this.updateWaitingVisibility(status);
    this.updateNameplates();
  }

  public onPeerJoined(peer: CoworkPeerInfo, greetKind?: CoWorkGreetKind, silent = false): void {
    this.peerConnected = true;
    this.peerPrivacy = false;
    this.activeGreetKind = greetKind ?? null;
    this.activeGreetAt = performance.now();
    this.peerProfile = { ...DEFAULT_PEER_PROFILE };
    if (peer.profile && Object.keys(peer.profile).length > 0) {
      this.applyPeerProfile(peer.profile, peer.nickname);
    } else if (peer.nickname) {
      this.peerProfile.nickname = peer.nickname;
    }
    this.updateWaitingVisibility();
    this.updateNameplates();
    if (this.activeGreetKind) {
      this.getActivePeerEngine()?.triggerCoWorkGreet?.(this.activeGreetKind, -1);
    } else {
      this.getActivePeerEngine()?.triggerHappyDemo?.(1.6);
    }

    if (silent) {
      this.pendingJoinWelcome = false;
      if (this.joinWelcomeFallbackTimer !== null) {
        window.clearTimeout(this.joinWelcomeFallbackTimer);
        this.joinWelcomeFallbackTimer = null;
      }
      return;
    }

    if (this.peerProfile.nickname.trim()) {
      this.pendingJoinWelcome = false;
      this.showJoinWelcomeBubble();
    } else {
      // Zero-knowledge join carries no plaintext nickname; wait briefly for E2EE profile packet
      this.pendingJoinWelcome = true;
      if (this.joinWelcomeFallbackTimer !== null) {
        window.clearTimeout(this.joinWelcomeFallbackTimer);
      }
      this.joinWelcomeFallbackTimer = window.setTimeout(() => {
        this.joinWelcomeFallbackTimer = null;
        if (this.pendingJoinWelcome && this.peerConnected) {
          this.pendingJoinWelcome = false;
          this.showJoinWelcomeBubble();
        }
      }, 650);
    }
  }

  private showJoinWelcomeBubble(): void {
    const name = this.getPeerDisplayName();
    let emoji = '👋';
    let text = t('cowork.peer_joined_bubble', { name });
    if (this.activeGreetKind === 'hiss') {
      emoji = '💢';
      text = t('cowork.greet_hiss_bubble', { name });
    } else if (this.activeGreetKind === 'cuddle') {
      emoji = '💕';
      text = t('cowork.greet_cuddle_bubble', { name });
    } else if (this.activeGreetKind === 'highfive') {
      emoji = '🐾';
      text = t('cowork.greet_highfive_bubble', { name });
    } else if (this.activeGreetKind === 'sniff') {
      emoji = '👃';
      text = t('cowork.greet_sniff_bubble', { name });
    }
    this.showPeerBubble({
      emoji,
      text,
      ttlMs: 3600,
    });
  }

  public onPeerLeft(): void {
    this.peerConnected = false;
    this.peerPrivacy = false;
    this.pendingJoinWelcome = false;
    this.activeGreetKind = null;
    if (this.joinWelcomeFallbackTimer !== null) {
      window.clearTimeout(this.joinWelcomeFallbackTimer);
      this.joinWelcomeFallbackTimer = null;
    }
    this.hidePeerBubble();
    this.peerPetStroke.reset();
    this.setPeerHighFivePending(0);
    this.hidePeerDockImmediately();
    this.peerEngine2d?.setPrivacyMode(false);
    this.peerEngine3d?.setPrivacyMode(false);
    this.updateWaitingVisibility();
    this.updateNameplates();
  }

  public applyPeerProfile(patch?: Partial<CoworkPeerProfile>, nickname?: string): void {
    const merged: CoworkPeerProfile = {
      ...this.peerProfile,
      ...(patch || {}),
    };
    if (typeof nickname === 'string') {
      merged.nickname = nickname;
    }
    this.peerProfile = merged;
    this.syncPeerEnginesState();
    this.activatePeerRenderEngine();
    this.updateNameplates();
    if (this.pendingJoinWelcome && this.peerConnected) {
      this.pendingJoinWelcome = false;
      if (this.joinWelcomeFallbackTimer !== null) {
        window.clearTimeout(this.joinWelcomeFallbackTimer);
        this.joinWelcomeFallbackTimer = null;
      }
      this.showJoinWelcomeBubble();
    }
  }

  public handlePeerInput(ev: CoworkInputEvent): void {
    if (!this.enabled || !this.peerConnected) return;
    const eng = this.getActivePeerEngine();
    if (!eng) return;

    switch (ev.kind) {
      case 'keyDown':
        this.lastPeerTypingAt = performance.now();
        this.scheduleTypingNameplateRefresh();
        eng.onKeyDown(ev.vk, Boolean(ev.repeat));
        if (this.coworkLayout === 'shared') {
          this.hooks.onPeerSharedKey?.(ev.vk, true);
        }
        break;
      case 'keyUp':
        eng.onKeyUp(ev.vk);
        if (this.coworkLayout === 'shared') {
          this.hooks.onPeerSharedKey?.(ev.vk, false);
        }
        break;
      case 'mouseMove':
        eng.onGlobalMouseMove(ev.nx, ev.ny);
        break;
      case 'mouseDown':
        this.lastPeerTypingAt = performance.now();
        eng.onMouseDown(ev.button);
        break;
      case 'mouseUp':
        eng.onMouseUp(ev.button);
        break;
      case 'mouseWheel':
        eng.onMouseWheel();
        break;
      case 'privacyTyping':
        eng.onPrivacyTyping();
        break;
    }
  }

  public handlePeerPrivacy(active: boolean): void {
    this.peerPrivacy = Boolean(active);
    this.peerEngine2d?.setPrivacyMode(this.peerPrivacy);
    this.peerEngine3d?.setPrivacyMode(this.peerPrivacy);
  }

  public showPeerBubble(bubble: CoworkBubbleEvent): void {
    if (!this.enabled) return;
    if (this.peerBubbleTimer !== null) {
      window.clearTimeout(this.peerBubbleTimer);
      this.peerBubbleTimer = null;
    }
    const prefix = bubble.emoji ? `${bubble.emoji} ` : '';
    const sourceTag = bubble.source ? `[${bubble.source}] ` : '';
    this.els.peerBubbleEl.textContent = `${prefix}${sourceTag}${bubble.text}`;
    this.els.peerBubbleEl.classList.remove('hidden');
    const ttl = Math.max(1800, Math.min(12000, bubble.ttlMs ?? 5500));
    this.peerBubbleTimer = window.setTimeout(() => {
      this.hidePeerBubble();
    }, ttl);
  }

  public hidePeerBubble(): void {
    if (this.peerBubbleTimer !== null) {
      window.clearTimeout(this.peerBubbleTimer);
      this.peerBubbleTimer = null;
    }
    this.els.peerBubbleEl.classList.add('hidden');
  }

  public applyPomoEvent(pomo: CoworkPomoEvent): void {
    if (pomo.state === 'stop' || pomo.durationSec <= 0) {
      this.stopPomoLocal();
      return;
    }
    const durationMs = Math.max(10, Math.min(10800, pomo.durationSec)) * 1000;
    const endAt = (pomo.startedAt || Date.now()) + durationMs;
    if (endAt <= Date.now()) {
      this.stopPomoLocal();
      return;
    }
    this.pomoState = pomo.state;
    this.pomoEndAt = endAt;
    this.els.pomoPillEl.classList.remove('hidden');
    this.els.pomoPillEl.classList.toggle('is-break', pomo.state === 'break');
    this.hooks.onPomoFocusChanged(this.pomoState === 'start');
    this.syncPeerHeadphones();
    this.renderPomoTick();
    if (this.pomoTickTimer !== null) {
      window.clearInterval(this.pomoTickTimer);
    }
    this.pomoTickTimer = window.setInterval(() => this.renderPomoTick(), 500);
  }

  public stopPomoLocal(): void {
    const wasFocusing = this.pomoState === 'start';
    this.pomoState = 'idle';
    this.pomoEndAt = 0;
    if (this.pomoTickTimer !== null) {
      window.clearInterval(this.pomoTickTimer);
      this.pomoTickTimer = null;
    }
    this.els.pomoPillEl.classList.add('hidden');
    if (wasFocusing) {
      this.hooks.onPomoFocusChanged(false);
    }
    this.syncPeerHeadphones();
  }

  private syncPeerDockHitState(): void {
    const ctaVisible = !this.els.peerHighFiveCtaEl.classList.contains('hidden');
    const peeking = this.currentPeekEdge !== 'none' || this.currentPeekPreview !== 'none';
    const anyOpen = this.enabled && this.peerConnected && !peeking && (this.peerDockVisible || ctaVisible);
    if (anyOpen !== this.lastReportedDockOpen) {
      this.lastReportedDockOpen = anyOpen;
      this.hooks.onPeerDockVisibilityChange?.(anyOpen);
    }
  }

  private cancelPeerDockShow(): void {
    if (this.peerDockShowTimer !== null) {
      window.clearTimeout(this.peerDockShowTimer);
      this.peerDockShowTimer = null;
    }
  }

  private cancelPeerDockHide(): void {
    if (this.peerDockHideTimer !== null) {
      window.clearTimeout(this.peerDockHideTimer);
      this.peerDockHideTimer = null;
    }
  }

  private showPeerDock(): void {
    if (!this.enabled || !this.peerConnected) return;
    if (this.currentPeekEdge !== 'none' || this.currentPeekPreview !== 'none') return;
    this.cancelPeerDockShow();
    this.cancelPeerDockHide();
    if (!this.peerDockVisible) {
      this.peerDockVisible = true;
      this.els.peerInteractDockEl.classList.remove('hidden');
      this.syncPeerDockHitState();
    }
  }

  private schedulePeerDockShow(delayMs = PEER_DOCK_HOVER_SHOW_DELAY_MS): void {
    if (!this.enabled || !this.peerConnected) return;
    if (this.currentPeekEdge !== 'none' || this.currentPeekPreview !== 'none') return;
    this.cancelPeerDockHide();
    if (this.peerDockVisible || this.peerDockShowTimer !== null) return;
    this.peerDockShowTimer = window.setTimeout(() => {
      this.peerDockShowTimer = null;
      this.showPeerDock();
    }, delayMs);
  }

  private schedulePeerDockHide(delayMs = 420): void {
    this.cancelPeerDockShow();
    if (!this.peerDockVisible || this.peerDockHovered) return;
    if (this.peerDockHideTimer !== null) return;
    this.peerDockHideTimer = window.setTimeout(() => {
      this.peerDockHideTimer = null;
      if (this.peerDockHovered) return;
      this.peerDockVisible = false;
      this.els.peerInteractDockEl.classList.add('hidden');
      this.syncPeerDockHitState();
    }, delayMs);
  }

  public hidePeerDockImmediately(): void {
    this.cancelPeerDockShow();
    this.cancelPeerDockHide();
    this.peerDockHovered = false;
    if (this.peerDockVisible) {
      this.peerDockVisible = false;
      this.els.peerInteractDockEl.classList.add('hidden');
    }
    this.syncPeerDockHitState();
  }

  private isWindowPointOverDock(winRelX: number, winRelY: number): boolean {
    if (!this.peerDockVisible && this.els.peerHighFiveCtaEl.classList.contains('hidden')) {
      return false;
    }
    const px = winRelX * window.innerWidth;
    const py = winRelY * window.innerHeight;
    const pad = 12;
    const hitEl = (el: HTMLElement): boolean => {
      if (el.classList.contains('hidden')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && px >= r.left - pad && px <= r.right + pad && py >= r.top - pad && py <= r.bottom + pad;
    };
    return hitEl(this.els.peerInteractDockEl) || hitEl(this.els.peerHighFiveCtaEl);
  }

  public onPeerWindowCursor(
    slotRelX: number,
    slotRelY: number,
    overPeerCat: boolean,
    winRelX?: number,
    winRelY?: number,
    interactive = true,
  ): void {
    if (!this.enabled || !this.peerConnected) {
      this.peerPetStroke.reset();
      return;
    }
    const eng = this.getActivePeerEngine();
    if (!eng) return;
    eng.onWindowCursor(slotRelX, slotRelY, overPeerCat);

    const overDockByCoords =
      interactive && typeof winRelX === 'number' && typeof winRelY === 'number'
        ? this.isWindowPointOverDock(winRelX, winRelY)
        : false;
    if (!interactive) {
      this.hidePeerDockImmediately();
    } else if (overDockByCoords || this.peerDockHovered) {
      this.showPeerDock();
    } else if (overPeerCat) {
      this.schedulePeerDockShow(PEER_DOCK_HOVER_SHOW_DELAY_MS);
    } else {
      this.schedulePeerDockHide(420);
    }

    const now = performance.now();
    // Only send cross-screen pet/chin interactions after intentional back-and-forth / circular rubbing,
    // never on casual cursor pass-through or stationary hover.
    const petHit = this.peerPetStroke.update(
      slotRelX * 420,
      slotRelY * 440,
      overPeerCat && interactive,
      now,
    );
    if (petHit.unlocked && now - this.lastPeerPetSentAt > PEER_PET_SEND_COOLDOWN_MS) {
      this.lastPeerPetSentAt = now;
      const isChin = slotRelY >= 0.45 && slotRelY <= 0.62 && slotRelX >= 0.36 && slotRelX <= 0.64;
      this.hooks.onInteractPeer(isChin ? 'chin' : 'pet');
    }
  }

  public setPeerHighFivePending(durationMs: number): void {
    if (this.peerHighFiveTimer !== null) {
      window.clearTimeout(this.peerHighFiveTimer);
      this.peerHighFiveTimer = null;
    }
    if (durationMs > 0 && this.enabled && this.peerConnected) {
      this.peerHighFiveUntil = Date.now() + durationMs;
      this.els.peerHighFiveCtaEl.classList.remove('hidden');
      this.peerDockHighFiveBtn?.classList.add('is-highfive-urgent');
      this.syncPeerDockHitState();
      this.peerHighFiveTimer = window.setTimeout(() => {
        this.peerHighFiveTimer = null;
        this.setPeerHighFivePending(0);
      }, durationMs);
    } else {
      this.peerHighFiveUntil = 0;
      this.els.peerHighFiveCtaEl.classList.add('hidden');
      this.peerDockHighFiveBtn?.classList.remove('is-highfive-urgent');
      this.syncPeerDockHitState();
    }
  }

  public isPeerHighFivePending(): boolean {
    return Date.now() < this.peerHighFiveUntil;
  }

  public triggerPeerMood(kind: CoWorkMoodEvent): void {
    if (!this.enabled || !this.peerConnected) return;
    this.getActivePeerEngine()?.triggerCoWorkGreet?.(kind, -1);
  }

  public triggerPeerBoop(): void {
    if (!this.enabled || !this.peerConnected) return;
    this.getActivePeerEngine()?.triggerBoopDemo?.();
  }

  public setComboHeat(heat: number): void {
    this.peerEngine2d?.setComboHeat(heat);
    this.peerEngine3d?.setComboHeat(heat);
  }

  public isPeerAsleep(): boolean {
    return Boolean(this.getActivePeerEngine()?.isAsleep?.());
  }

  public setPeekEdge(edge: PeekEdge): void {
    this.currentPeekEdge = edge;
    const peeking = this.enabled && (edge !== 'none' || this.currentPeekPreview !== 'none');
    this.els.deskStageEl.classList.toggle('cowork-peeking', peeking);
    if (peeking) this.hidePeerDockImmediately();
    else this.syncPeerDockHitState();
    this.peerEngine2d?.setPeekVerticalOffset(peeking ? 74 : 0);
    this.peerEngine3d?.setPeekVerticalOffset(peeking ? -0.46 : 0);
    this.peerEngine2d?.setPeekEdge(edge);
    this.peerEngine3d?.setPeekEdge(edge);
  }

  public setPeekPreview(edge: PeekEdge): void {
    this.currentPeekPreview = edge;
    const peeking = this.enabled && (this.currentPeekEdge !== 'none' || edge !== 'none');
    this.els.deskStageEl.classList.toggle('cowork-peeking', peeking);
    if (peeking) this.hidePeerDockImmediately();
    else this.syncPeerDockHitState();
    this.peerEngine2d?.setPeekVerticalOffset(peeking ? 74 : 0);
    this.peerEngine3d?.setPeekVerticalOffset(peeking ? -0.46 : 0);
    this.peerEngine2d?.setPeekPreview(edge);
    this.peerEngine3d?.setPeekPreview(edge);
  }

  public onPeerTapAtClientPoint(clientX: number, clientY: number): CatHitZone {
    if (!this.enabled || !this.peerConnected) return null;
    const eng = this.getActivePeerEngine();
    if (!eng) return null;
    const zone = eng.onCatTapAtClientPoint(clientX, clientY);
    if (!zone) return null;
    if (this.isPeerHighFivePending()) {
      this.peerHighFiveUntil = 0;
      this.hooks.onInteractPeer('highfive_accept');
      return zone;
    }
    if (zone === 'nose') {
      this.hooks.onInteractPeer('boop');
    } else if (zone === 'tail') {
      this.hooks.onInteractPeer('poke');
    } else if (zone === 'chin') {
      this.hooks.onInteractPeer('chin');
    } else if (zone === 'head') {
      this.hooks.onInteractPeer('pet');
    } else if (zone === 'body') {
      this.hooks.onInteractPeer('wake');
    }
    return zone;
  }

  public hitTestPeerZoneAtClientPoint(clientX: number, clientY: number): CatHitZone {
    if (!this.enabled || !this.peerConnected) return null;
    const eng = this.getActivePeerEngine();
    if (!eng) return null;
    return eng.hitTestCatZoneAtClientPoint(clientX, clientY);
  }

  public setPeerHoverCursor(hover: boolean): void {
    this.els.peerCanvas2d.classList.toggle('pet-hover', hover);
    this.peerCanvas3d.classList.toggle('pet-hover', hover);
  }

  public setPeerDraggingVisual(dragging: boolean): void {
    this.els.peerCanvas2d.classList.toggle('pet-dragging', dragging);
    this.peerCanvas3d.classList.toggle('pet-dragging', dragging);
  }

  public getPeerDisplayName(): string {
    return this.peerProfile.nickname.trim() || t('cowork.default_peer_name');
  }

  public getPeerActiveCanvas(): HTMLCanvasElement {
    return this.peerActive3d ? this.peerCanvas3d : this.els.peerCanvas2d;
  }

  public playPeerCelebration(): void {
    this.getActivePeerEngine()?.triggerHappyDemo?.(2.2);
  }

  private renderPomoTick(): void {
    if (this.pomoState === 'idle') return;
    const remainingMs = this.pomoEndAt - Date.now();
    if (remainingMs <= 0) {
      const wasBreak = this.pomoState === 'break';
      this.stopPomoLocal();
      this.playPeerCelebration();
      this.hooks.onPomoCompleted(wasBreak);
      return;
    }
    const totalSec = Math.ceil(remainingMs / 1000);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    const prefix =
      this.pomoState === 'break'
        ? `☕ ${t('cowork.pomo_break_label')}`
        : `🍅 ${t('cowork.pomo_focus_label')}`;
    this.els.pomoTextEl.textContent = `${prefix} ${mm}:${ss}`;
  }

  private scheduleTypingNameplateRefresh(): void {
    this.updateNameplates();
    if (this.peerStatusDotTimer !== null) {
      window.clearTimeout(this.peerStatusDotTimer);
    }
    this.peerStatusDotTimer = window.setTimeout(() => {
      this.peerStatusDotTimer = null;
      this.updateNameplates();
    }, 3200);
  }

  private formatPersistentStatus(
    status?: CoworkStatusPreset | string,
    customText?: string,
  ): string {
    switch (status) {
      case 'working':
        return t('cowork.st_working');
      case 'slacking':
        return t('cowork.st_slacking');
      case 'away':
        return t('cowork.st_away');
      case 'overtime':
        return t('cowork.st_overtime');
      case 'meeting':
        return t('cowork.st_meeting');
      case 'custom': {
        const clean = (customText || '').trim();
        return clean ? `✨ ${clean}` : '';
      }
      default:
        return '';
    }
  }

  private updateNameplates(): void {
    const localBadge = this.formatPersistentStatus(this.localStatus, this.localStatusText);
    if (!this.enabled) {
      if (localBadge) {
        this.els.localNameplateEl.classList.remove('hidden');
        this.els.localNameplateEl.classList.add('is-solo-status');
        this.els.localNameplateEl.dataset.status = this.localStatus || '';
        this.els.localNameplateEl.textContent = localBadge;
      } else {
        this.els.localNameplateEl.classList.add('hidden');
        this.els.localNameplateEl.classList.remove('is-solo-status');
        delete this.els.localNameplateEl.dataset.status;
      }
      return;
    }
    this.els.localNameplateEl.classList.remove('hidden', 'is-solo-status');
    const myName = this.localNickname.trim() || t('cowork.default_me_name');
    this.els.localNameplateEl.textContent = localBadge ? `● ${myName} · ${localBadge}` : `● ${myName}`;
    if (this.localStatus) {
      this.els.localNameplateEl.dataset.status = this.localStatus;
    } else {
      delete this.els.localNameplateEl.dataset.status;
    }

    if (this.peerConnected) {
      const typing = performance.now() - this.lastPeerTypingAt < 3000;
      const stateTag = this.peerPrivacy
        ? `🙈`
        : typing
          ? `⌨️`
          : `🟢`;
      const peerBadge = this.formatPersistentStatus(
        this.peerProfile.status,
        this.peerProfile.statusText,
      );
      this.els.peerNameplateEl.textContent = peerBadge
        ? `${stateTag} ${this.getPeerDisplayName()} · ${peerBadge}`
        : `${stateTag} ${this.getPeerDisplayName()}`;
      this.els.peerNameplateEl.classList.add('is-online');
      if (this.peerProfile.status) {
        this.els.peerNameplateEl.dataset.status = this.peerProfile.status;
      } else {
        delete this.els.peerNameplateEl.dataset.status;
      }
    } else {
      this.els.peerNameplateEl.textContent = `○ ${t('cowork.waiting_short')}`;
      this.els.peerNameplateEl.classList.remove('is-online');
      delete this.els.peerNameplateEl.dataset.status;
    }
  }

  private updateWaitingVisibility(status?: CoworkStatusSnapshot): void {
    const showWaiting = this.enabled && !this.peerConnected;
    this.els.peerWaitingEl.classList.toggle('hidden', !showWaiting);
    this.els.peerCanvas2d.classList.toggle('peer-ghost', showWaiting);
    this.peerCanvas3d.classList.toggle('peer-ghost', showWaiting);

    if (!showWaiting) return;
    if (status?.state === 'connecting') {
      this.els.peerWaitingTitleEl.textContent = t('cowork.overlay_connecting');
      this.els.peerWaitingSubEl.textContent = status.room ? `# ${status.room}` : '';
    } else if (status?.state === 'room_full') {
      this.els.peerWaitingTitleEl.textContent = t('cowork.overlay_room_full');
      this.els.peerWaitingSubEl.textContent = t('cowork.overlay_change_room');
    } else if (status?.state === 'error') {
      this.els.peerWaitingTitleEl.textContent = t('cowork.overlay_reconnecting');
      this.els.peerWaitingSubEl.textContent = status.room ? `# ${status.room}` : t('cowork.overlay_check_menu');
    } else {
      this.els.peerWaitingTitleEl.textContent = t('cowork.overlay_waiting');
      this.els.peerWaitingSubEl.textContent = status?.room
        ? `${t('cowork.room_prefix')} ${status.room}`
        : t('cowork.overlay_open_menu');
    }
  }

  private resolvePeerSkin(): CatSkinConfig {
    if (this.peerProfile.customSkin && this.peerProfile.customSkin.id) {
      return this.peerProfile.customSkin;
    }
    const cats = this.hooks.getBuiltinCats();
    const found =
      cats.find((c) => c.id === this.peerProfile.catBreed) ??
      DEFAULT_BUILTIN_CATS.find((c) => c.id === this.peerProfile.catBreed) ??
      cats[1] ??
      DEFAULT_BUILTIN_CATS[1] ??
      DEFAULT_BUILTIN_CATS[0];
    return found;
  }

  private shouldPeerWearHeadphones(): boolean {
    if (this.peerProfile.catBreed === 'dafeiyu') return false;
    if (this.pomoState === 'start') return true;
    return this.peerProfile.headphoneMode === 'on';
  }

  private syncPeerHeadphones(): void {
    const wear = this.shouldPeerWearHeadphones();
    this.peerEngine2d?.setHeadphones(wear);
    this.peerEngine3d?.setHeadphones(wear);
  }

  private wantsPeer3D(): boolean {
    return (
      this.enabled &&
      this.peerProfile.renderMode !== '2d' &&
      this.peerProfile.catBreed !== 'dafeiyu' &&
      !this.isWin7Ulw &&
      !this.webglUnavailable
    );
  }

  private bindPeerCanvas3dListeners(el: HTMLCanvasElement): void {
    el.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      if (el !== this.peerCanvas3d) return;
      this.handlePeerContextLost(this.peerEngine3d);
    });
  }

  private clearPeer3dRecoverTimer(): void {
    if (this.peer3dRecoverTimer !== null) {
      window.clearTimeout(this.peer3dRecoverTimer);
      this.peer3dRecoverTimer = null;
    }
  }

  private handlePeerContextLost(lostEngine: KuroCatEngine3D | null): void {
    if (lostEngine && this.peerEngine3d && lostEngine !== this.peerEngine3d) return;
    this.clearPeer3dRecoverTimer();
    this.peer3dLossCount += 1;
    // Immediately fall back to live 2D canvas so the partner model NEVER disappears!
    if (this.peerEngine3d) {
      this.disposePeer3d();
    } else {
      this.peerActive3d = false;
      this.peerCanvas3d.classList.add('hidden');
    }
    if (!this.enabled) return;
    this.els.peerCanvas2d.classList.remove('hidden');
    this.ensurePeer2dEngine();
    this.syncPeerEnginesState();
    this.peerEngine2d?.resize();
    this.peerEngine2d?.start();

    if (this.peer3dLossCount >= 3) {
      console.warn('Peer 3D WebGL context lost repeatedly; staying on 2D renderer.');
      this.webglUnavailable = true;
      return;
    }
    this.peer3dRecoverTimer = window.setTimeout(() => {
      this.peer3dRecoverTimer = null;
      if (this.enabled && this.wantsPeer3D() && !this.peerEngine3d && !this.loadingPeer3d) {
        this.activatePeerRenderEngine();
      }
    }, 400);
  }

  private ensurePeer2dEngine(): void {
    if (!this.peerEngine2d) {
      this.peerEngine2d = new KuroCatEngine(this.els.peerCanvas2d, { containerSized: true });
      this.peerEngine2d.showKeyBubbles = false;
    }
    this.syncPeerEnginesState();
    if (!this.peerActive3d) {
      this.peerEngine2d.start();
    }
  }

  private syncPeerEnginesState(): void {
    const skin = this.resolvePeerSkin();
    const isShared = this.coworkLayout === 'shared';
    const kbLayout: KeyboardLayoutId = isShared
      ? this.localKbLayout
      : this.peerProfile.keyboardLayout === '108'
        ? '108'
        : '65';
    const kbOrient: KeyboardOrientation = isShared
      ? this.localKbOrient
      : this.peerProfile.keyboardOrientation === 'viewer'
        ? 'viewer'
        : 'cat';
    const sharedPose = isShared ? 'right' : 'solo';
    const tailMode: TailKeyMode =
      this.peerProfile.tailKeyMode === 'custom' ||
      this.peerProfile.tailKeyMode === 'edge' ||
      this.peerProfile.tailKeyMode === 'off'
        ? this.peerProfile.tailKeyMode
        : 'smart';
    const tailIds = Array.isArray(this.peerProfile.tailKeyIds)
      ? this.peerProfile.tailKeyIds
      : [...DEFAULT_TAIL_KEY_IDS];
    const collar: CollarColorId =
      this.peerProfile.collarColor === 'red' ||
      this.peerProfile.collarColor === 'blue' ||
      this.peerProfile.collarColor === 'pink' ||
      this.peerProfile.collarColor === 'green'
        ? this.peerProfile.collarColor
        : 'none';
    const wearHeadphones = this.shouldPeerWearHeadphones();

    if (this.peerEngine2d) {
      this.peerEngine2d.showKeyBubbles = false;
      this.peerEngine2d.setCoWorkSharedPose(sharedPose);
      this.peerEngine2d.setCatAppearance(skin.id, skin);
      this.peerEngine2d.setHeadphones(wearHeadphones);
      this.peerEngine2d.setKeyboardConfig(kbLayout, kbOrient);
      this.peerEngine2d.setTailKeyConfig(tailMode, tailIds);
      this.peerEngine2d.setPrivacyMode(this.peerPrivacy);
      this.peerEngine2d.setFpsCap(this.localFpsCap);
      this.peerEngine2d.setRenderScale(this.localScale);
      const peeking = this.currentPeekEdge !== 'none' || this.currentPeekPreview !== 'none';
      this.peerEngine2d.setPeekVerticalOffset(peeking ? 74 : 0);
      this.peerEngine2d.setPeekEdge(this.currentPeekEdge);
      this.peerEngine2d.setPeekPreview(this.currentPeekPreview);
    }

    if (this.peerEngine3d) {
      this.peerEngine3d.showKeyBubbles = false;
      this.peerEngine3d.setRenderStyle('3d');
      this.peerEngine3d.setCatSkin(skin);
      this.peerEngine3d.setCollar(collar);
      this.peerEngine3d.setHeadphones(wearHeadphones);
      this.peerEngine3d.setKeyboardConfig(kbLayout, kbOrient);
      this.peerEngine3d.setCoWorkSharedPose(sharedPose);
      this.peerEngine3d.setTailKeyConfig(tailMode, tailIds);
      this.peerEngine3d.setPrivacyMode(this.peerPrivacy);
      this.peerEngine3d.setFpsCap(this.localFpsCap);
      const peeking = this.currentPeekEdge !== 'none' || this.currentPeekPreview !== 'none';
      this.peerEngine3d.setPeekVerticalOffset(peeking ? -0.46 : 0);
      this.peerEngine3d.setPeekEdge(this.currentPeekEdge);
      this.peerEngine3d.setPeekPreview(this.currentPeekPreview);
      this.peerEngine3d.resize();
    }
  }

  private activatePeerRenderEngine(): void {
    if (!this.enabled) return;
    const want3d = this.wantsPeer3D();
    if (!want3d) {
      this.clearPeer3dRecoverTimer();
      const was3d = this.peerActive3d;
      if (this.peerEngine3d) {
        this.peerEngine3d.stop();
      }
      this.peerActive3d = false;
      this.peerCanvas3d.classList.add('hidden');
      this.els.peerCanvas2d.classList.remove('hidden');
      this.ensurePeer2dEngine();
      this.peerEngine2d?.resize();
      this.peerEngine2d?.start();
      if (was3d && this.activeGreetKind && performance.now() - this.activeGreetAt < 900) {
        this.peerEngine2d?.triggerCoWorkGreet(this.activeGreetKind, -1);
      }
      return;
    }

    if (this.peerEngine3d) {
      if (this.peerEngine3d.isContextLost()) {
        this.disposePeer3d();
      } else {
        this.syncPeerEnginesState();
        if (!this.peerActive3d) {
          this.peerEngine2d?.stop();
          this.els.peerCanvas2d.classList.add('hidden');
          this.peerCanvas3d.classList.remove('hidden');
          this.peerEngine3d.resize();
          this.peerEngine3d.start();
          this.peerActive3d = true;
          if (this.activeGreetKind && performance.now() - this.activeGreetAt < 900) {
            this.peerEngine3d.triggerCoWorkGreet(this.activeGreetKind, -1);
          }
        }
        return;
      }
    }

    if (!this.loadingPeer3d) {
      const myGen = ++this.peer3dGen;
      const targetCanvas = this.peerCanvas3d;
      this.loadingPeer3d = import('./catEngine3d')
        .then(({ KuroCatEngine3D }) => {
          if (!this.enabled || myGen !== this.peer3dGen || targetCanvas !== this.peerCanvas3d || !this.wantsPeer3D()) {
            return;
          }
          const created = new KuroCatEngine3D(targetCanvas, { embedded: false });
          if (created.isContextLost()) {
            created.dispose();
            throw new Error('Peer WebGL context lost immediately');
          }
          created.onContextLost = () => this.handlePeerContextLost(created);
          this.peerEngine3d = created;
          this.peerCanvas3d.style.opacity = this.localOpacity;
          this.activatePeerRenderEngine();
        })
        .catch((err) => {
          console.warn('Peer 3D WebGL unavailable, falling back to 2D:', err);
          this.webglUnavailable = true;
          this.peerActive3d = false;
          this.peerCanvas3d.classList.add('hidden');
          if (this.enabled) {
            this.els.peerCanvas2d.classList.remove('hidden');
            this.ensurePeer2dEngine();
            this.peerEngine2d?.resize();
            this.peerEngine2d?.start();
          }
        })
        .finally(() => {
          this.loadingPeer3d = null;
        });
    }
  }

  private disposePeer3d(): void {
    this.peer3dGen += 1;
    this.clearPeer3dRecoverTimer();
    if (!this.peerEngine3d) return;
    const old = this.peerEngine3d;
    this.peerEngine3d = null;
    this.peerActive3d = false;
    old.onContextLost = null;
    old.dispose();
    const fresh = document.createElement('canvas');
    fresh.id = 'peer-canvas-3d';
    fresh.className = 'peer-canvas hidden';
    fresh.style.opacity = this.localOpacity;
    this.peerCanvas3d.replaceWith(fresh);
    this.peerCanvas3d = fresh;
    this.bindPeerCanvas3dListeners(fresh);
  }

  private stopAndDisposePeer(): void {
    this.peerEngine2d?.stop();
    this.peerEngine2d?.releaseCachedResources();
    this.disposePeer3d();
  }

  private getActivePeerEngine(): KuroCatEngine | KuroCatEngine3D | null {
    if (this.peerActive3d && this.peerEngine3d) return this.peerEngine3d;
    return this.peerEngine2d;
  }
}
