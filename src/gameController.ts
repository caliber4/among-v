import { SoundEngine } from './core/audio';
import { Disposer } from './core/disposer';
import { GameFSM } from './core/fsm';
import { FixedLoop } from './core/loop';
import { EffectsPool } from './core/pools';
import { getDefaultStats, loadPrefs, loadStats, savePrefs, saveStats } from './core/storage';
import { BotAIController } from './game/ai';
import { GameEngine } from './game/engine';
import { EMERGENCY_POS, EMERGENCY_RADIUS, INTERACT_RADIUS, PLAYER_RADIUS, REPORT_RADIUS, SPAWN_POINTS, TASK_STATIONS, VENTS, WORLD_H, WORLD_W, getRoomAt, getVentById, isPointWalkable } from './game/mapData';
import { GameRenderer } from './game/renderer';
import { MultiplayerClient } from './net/client';
import { F4TParticipant, Free4TalkBridge } from './net/free4talk';
import { ActionAvailability, BadgeStyle, CareerStats, CardStyle, GameSettings, HatId, NetRoomSnapshot, Player, QuickIconId, SUIT_PALETTES, SabotageKind, SavedPrefs, ScreenMode, VisorTint } from './types';
import { FloatingNamesOverlay } from './ui/floatingNames';
import { HudOverlay } from './ui/hud';
import { MeetingOverlay } from './ui/meeting';
import { MenusOverlay } from './ui/menus';
import { MinimapOverlay } from './ui/minimap';
import { StationConsolesOverlay } from './ui/stations';
import { TaskModal } from './ui/tasks/taskModal';

const VALID_VISORS = new Set<VisorTint>(['sky', 'gold', 'rose', 'mint', 'violet']);
const VALID_BADGES = new Set<BadgeStyle>(['solid', 'outline', 'glow']);
const VALID_HATS = new Set<HatId>(['auto', 'none', 'antenna', 'crown', 'sprout', 'cap', 'halo', 'beanie']);
const VALID_CARDS = new Set<CardStyle>(['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit']);
const VALID_ICONS = new Set<QuickIconId>(['question', 'check', 'cross', 'alert', 'eye', 'shield', 'arrow', 'bolt', 'search', 'heart']);
const VALID_SABOTAGES = new Set<SabotageKind>(['lights', 'reactor', 'comms', 'doors']);

const ROLE_REVEAL_MS = 3200;
const MEETING_BANNER_MS = 1600;
const VOTE_REVEAL_MS = 2500;
const EJECTION_MS = 4200;
const RESULTS_AUTO_RESET_MS = 20000;

export class GameController {
  private disposer = new Disposer();
  private fsm = new GameFSM();
  private effects = new EffectsPool();
  private audio = new SoundEngine();
  private ai = new BotAIController();
  private prefs: SavedPrefs;
  private stats: CareerStats;
  private recordedResultKey = '';
  private currentMatchId = 0;
  private engine: GameEngine;
  private renderer: GameRenderer;
  private loop: FixedLoop;
  private floatingNames: FloatingNamesOverlay;
  private hud: HudOverlay;
  private meetingUi: MeetingOverlay;
  private menus: MenusOverlay;
  private minimap: MinimapOverlay;
  private consoles: StationConsolesOverlay;
  private taskModal: TaskModal;
  private net: MultiplayerClient;
  private f4t: Free4TalkBridge;
  private lastF4TPosBroadcastAt = 0;
  private f4tCamViewers = new Set<string>();
  private f4tChatAt = new Map<string, number>();
  private f4tMoveAt = new Map<string, number>();
  private f4tLobbyChatAt = new Map<string, number>();
  private wasF4THost = false;
  private localCamOpen = false;
  private prevSabotageId: string | null = null;
  private prevNoiseAlertUntil = 0;
  private prevDoorsClosed = false;
  private ghostFollowId: string | null = null;
  private toastEl: HTMLDivElement;

  private screen: ScreenMode = 'MENU';
  private canvas: HTMLCanvasElement;
  private keys = new Set<string>();
  private joyX = 0;
  private joyY = 0;
  private dragPointerId: number | null = null;
  private dragOriginX = 0;
  private dragOriginY = 0;
  private lastHudUpdate = 0;
  private lastMeetingUpdate = 0;
  private lastNetMoveAt = 0;
  private onlineIsHost = true;
  private lastAvail: ActionAvailability = {
    useTarget: null,
    reportTarget: null,
    scanTarget: null,
    eliminateTarget: null,
    ventTarget: null,
    canMorph: false,
    canSabotage: false,
    canSabotageSystem: false,
    canSabotageDoors: false,
    sabotageCooldown: 0,
    doorCooldown: 0,
  };
  private onlineStatus: string | null = null;
  private lobbyMessages: Array<{ id: string; senderName: string; f4tId?: string; text: string; suitIndex: number }> = [];
  private errorCount = 0;
  private toastTimerId: number | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.prefs = loadPrefs();
    this.stats = loadStats();
    this.audio.configure(this.prefs.sfxEnabled, this.prefs.musicEnabled, this.prefs.hapticsEnabled, this.prefs.masterVolume);

    this.engine = new GameEngine(this.prefs.settings, this.effects, {
      onEliminate: (killer, victim) => {
        if (killer.isLocal || victim.isLocal) this.audio.playEliminate();
      },
      onNoisemaker: (alert) => {
        this.audio.playAlarm();
        this.showToast(`NOISEMAKER ALERT IN ${alert.roomName}!`, 'alert');
      },
      onMorph: (player) => {
        if (player.isLocal) this.audio.playVent();
      },
      onTaskComplete: (player) => {
        if (player.isLocal) {
          this.audio.playTaskComplete();
          this.markHint('interacted');
          if (!this.net.connected && !(this.f4t.active && !this.f4t.isHost)) {
            this.stats.tasksDone++;
            saveStats(this.stats);
          }
        }
      },
      onVisualTask: (player) => {
        this.ai.recordVisualTask(player, this.engine);
      },
      onMeetingStart: () => {
        this.audio.playMeetingStinger();
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.f4tCamViewers.clear();
        this.engine.camWatchingCount = 0;
        this.ghostFollowId = null;
        this.minimap.toggle(false);
        this.ai.prepareMeeting(this.engine, MEETING_BANNER_MS);
      },
      onSabotage: () => this.audio.playAlarm(),
      onDoorsSealed: () => this.audio.playDoorSeal(),
      onSabotageFixed: () => this.audio.playTaskComplete(),
      onVoteCast: () => this.audio.playVote(),
      onVent: (player) => {
        if (player.isLocal) this.audio.playVent();
        this.ai.recordVentSighting(player, this.engine);
      },
      onStep: () => this.audio.playStep(),
      onWin: (res) => {
        const localRole = this.engine.localPlayer?.role ?? 'CREW';
        this.audio.playVictory(res.winner === localRole);
      },
    });
    this.syncRoster();

    this.renderer = new GameRenderer(canvas);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'app-toast hidden';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    uiRoot.appendChild(this.toastEl);

    const wsUrl = () => {
      const configured = import.meta.env.VITE_WS_URL;
      if (configured && typeof configured === 'string') return configured;
      return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.hostname || 'localhost'}:8787`;
    };

    this.net = new MultiplayerClient({
      onStatus: (s) => {
        this.onlineStatus = s;
        const level = /error|offline|not found|unable|full|removed|progress/i.test(s) ? 'warn' : 'ok';
        this.showToast(s, level);
        if (this.screen === 'MENU') this.menus.renderMainMenu(this.prefs, this.onlineStatus, this.stats);
      },
      onSnapshot: (snap) => this.applyServerSnapshot(snap),
      onDisconnect: () => {
        this.onlineStatus = null;
        this.onlineIsHost = true;
      },
    });

    this.floatingNames = new FloatingNamesOverlay(uiRoot);
    this.hud = new HudOverlay(uiRoot, {
      onUse: () => this.triggerUse(),
      onReport: () => this.triggerReport(),
      onScan: () => this.triggerMedicScan(),
      onEliminate: () => this.triggerEliminate(),
      onVent: () => this.triggerVent(),
      onVentSelect: (dest) => this.handleVentSelect(dest),
      onMorphSelect: (targetId) => this.handleMorphSelect(targetId),
      onSabotage: (kind) => this.triggerSabotage(kind),
      onToggleMap: () => this.toggleMap(),
      onOpenSettings: () => this.menus.openSettings(this.prefs, this.screen === 'GAME', this.isCurrentHost()),
      onToggleMute: () => this.toggleMute(),
      onCycleGhostFollow: () => this.cycleGhostFollow(),
      onJoystick: (x, y) => {
        this.joyX = x;
        this.joyY = y;
        if (Math.hypot(x, y) > 0.25) this.markHint('moved');
      },
    });

    this.meetingUi = new MeetingOverlay(uiRoot, {
      onVote: (targetId) => this.castLocalVote(targetId),
      onChat: (text, iconId) => this.sendLocalChat(text, iconId),
      onHostSkipPhase: () => this.hostSkipMeetingPhase(),
    });

    this.minimap = new MinimapOverlay(uiRoot, () => this.minimap.toggle(false));
    this.consoles = new StationConsolesOverlay(
      uiRoot,
      () => this.setLocalCameraWatching(false),
      () => this.audio.playCameraSwitch()
    );
    this.taskModal = new TaskModal(uiRoot, () => {});

    this.menus = new MenusOverlay(uiRoot, {
      onQuickPlay: () => {
        this.audio.unlock();
        this.audio.playClick();
        this.syncRoster();
        this.startMatch();
      },
      onOpenLobby: () => {
        this.audio.unlock();
        this.audio.playClick();
        this.syncRoster();
        this.setScreen('LOBBY');
      },
      onHostOnline: () => {
        if (this.f4t.active || (window.location.hostname.endsWith('.github.io') && !import.meta.env.VITE_WS_URL)) {
          this.menus.closeOnlineModal();
          this.setScreen('LOBBY');
          this.showToast('In Free4Talk, everyone in the room joins automatically via Lobby.', 'info');
          return;
        }
        this.audio.unlock();
        this.net.connect(
          wsUrl(),
          'host',
          this.prefs.playerName,
          this.prefs.suitIndex,
          undefined,
          this.prefs.visorTint,
          this.prefs.badgeStyle,
          this.prefs.hat,
          this.prefs.cardStyle
        );
        this.syncRoster();
      },
      onJoinRoom: (code) => {
        if (this.f4t.active || (window.location.hostname.endsWith('.github.io') && !import.meta.env.VITE_WS_URL)) {
          this.menus.closeOnlineModal();
          this.setScreen('LOBBY');
          this.showToast('In Free4Talk, everyone in the room joins automatically via Lobby.', 'info');
          return;
        }
        this.audio.unlock();
        this.net.connect(
          wsUrl(),
          'join',
          this.prefs.playerName,
          this.prefs.suitIndex,
          code,
          this.prefs.visorTint,
          this.prefs.badgeStyle,
          this.prefs.hat,
          this.prefs.cardStyle
        );
      },
      onStartMatch: () => {
        this.audio.unlock();
        this.audio.playClick();
        this.startMatch();
      },
      onBackToMenu: () => {
        this.audio.playClick();
        this.resetToMenu();
      },
      onUpdatePrefs: (patch) => {
        this.prefs = { ...this.prefs, ...patch };
        savePrefs(this.prefs);
        this.audio.configure(this.prefs.sfxEnabled, this.prefs.musicEnabled, this.prefs.hapticsEnabled, this.prefs.masterVolume);
        this.hud.setMuted(!this.prefs.sfxEnabled);
        if (patch.joystickEnabled !== undefined) {
          this.hud.setJoystickEnabled(this.prefs.joystickEnabled);
          this.clearFloatingDrag();
        }
        const profileChanged =
          patch.playerName !== undefined ||
          patch.suitIndex !== undefined ||
          patch.visorTint !== undefined ||
          patch.badgeStyle !== undefined ||
          patch.hat !== undefined ||
          patch.cardStyle !== undefined;
        if (!profileChanged) return;
        if (this.f4t.active) {
          const meId = this.f4t.me?.id;
          const meP = this.engine.players.find((p) => p.f4tId === meId);
          if (meP) {
            if (patch.suitIndex !== undefined && !this.engine.players.some((o) => o.id !== meP.id && o.suitIndex === patch.suitIndex)) {
              meP.suitIndex = patch.suitIndex;
              meP.name = SUIT_PALETTES[patch.suitIndex]?.name ?? meP.name;
            }
            if (patch.visorTint && VALID_VISORS.has(patch.visorTint)) meP.visorTint = patch.visorTint;
            if (patch.badgeStyle && VALID_BADGES.has(patch.badgeStyle)) meP.badgeStyle = patch.badgeStyle;
            if (patch.hat && VALID_HATS.has(patch.hat)) meP.hat = patch.hat;
            if (patch.cardStyle && VALID_CARDS.has(patch.cardStyle)) meP.cardStyle = patch.cardStyle;
          }
          if (this.f4t.isHost) {
            this.broadcastF4TSnapshot();
          } else if (this.f4t.hostId) {
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_profile', suitIndex: patch.suitIndex, visorTint: patch.visorTint, badgeStyle: patch.badgeStyle, hat: patch.hat, cardStyle: patch.cardStyle });
          }
        } else if (this.net.connected) {
          this.net.sendUpdateProfile({
            name: patch.playerName,
            suitIndex: patch.suitIndex,
            visorTint: patch.visorTint,
            badgeStyle: patch.badgeStyle,
            hat: patch.hat,
            cardStyle: patch.cardStyle,
          });
        } else {
          this.syncRoster();
        }
        if (this.screen === 'LOBBY') {
          this.renderCurrentLobby();
        } else if (this.screen === 'MENU') {
          this.menus.renderMainMenu(this.prefs, this.onlineStatus, this.stats);
        }
      },
      onUpdateSettings: (patch: Partial<GameSettings>) => {
        this.prefs = {
          ...this.prefs,
          settings: { ...this.prefs.settings, ...patch },
        };
        savePrefs(this.prefs);
        if (this.f4t.active) {
          if (this.f4t.isHost) {
            this.engine.settings = { ...this.prefs.settings };
            this.syncF4TRoster(this.f4t.participants);
            this.broadcastF4TSnapshot();
          }
        } else if (this.net.connected) {
          if (this.onlineIsHost) this.net.sendUpdateSettings(this.prefs.settings);
        } else {
          this.syncRoster();
        }
        this.renderCurrentLobby();
      },
      onKickPlayer: (targetId) => {
        if (this.net.connected && this.onlineIsHost) {
          this.net.sendKickPlayer(targetId);
        }
      },
      onLobbyChat: (text) => {
        if (this.f4t.active) {
          if (this.f4t.isHost) {
            this.appendF4TLobbyChat(this.f4t.me?.id ?? '', text);
          } else if (this.f4t.hostId) {
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_lobby_chat', text });
          }
          return;
        }
        if (this.net.connected) this.net.sendLobbyChat(text);
      },
      onCopyRoomCode: (code) => {
        navigator.clipboard?.writeText(code).then(
          () => this.showToast(`Room code ${code} copied.`, 'ok'),
          () => this.showToast(`Room code: ${code}`, 'info')
        );
      },
      onPlayAgain: () => {
        if (!this.isCurrentHost()) return;
        this.audio.playClick();
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        if (!this.net.connected && !this.f4t.active) {
          this.syncRoster();
        }
        this.startMatch();
      },
      onReturnLobby: () => {
        if (!this.isCurrentHost()) return;
        this.audio.playClick();
        this.resetToLobby();
      },
      onResetHints: () => {
        this.prefs.hintsSeen = { moved: false, interacted: false, voted: false };
        savePrefs(this.prefs);
        this.showToast('First-match hints reset.');
      },
      onResetStats: () => {
        this.stats = getDefaultStats();
        saveStats(this.stats);
        this.showToast('Career stats reset.');
        if (this.screen === 'MENU') this.menus.renderMainMenu(this.prefs, this.onlineStatus, this.stats);
      },
      onEndMatch: () => {
        if (!this.isCurrentHost()) return;
        this.audio.playClick();
        this.showToast('Match ended. Returning to lobby.');
        this.resetToLobby();
      },
    });

    this.hud.setMuted(!this.prefs.sfxEnabled);
    this.hud.setJoystickEnabled(this.prefs.joystickEnabled);
    this.bindGlobalEvents();
    this.setupFsmListeners();

    this.f4t = new Free4TalkBridge({
      onReady: (_me, participants, mode) => {
        this.menus.closeOnlineModal();
        this.audio.setForceMuted(mode === 'MINIMIZED');
        this.wasF4THost = this.f4t.isHost;
        this.syncF4TRoster(participants);
        this.setScreen('LOBBY');
        this.fsm.transition('LOBBY', { force: true });
        this.renderCurrentLobby();
        if (this.f4t.isHost) {
          this.broadcastF4TSnapshot();
        } else {
          const hid = this.f4t.hostId;
          if (hid) this.f4t.sendTcp(hid, { t: 'f4t_join_req', suitIndex: this.prefs.suitIndex, visorTint: this.prefs.visorTint, badgeStyle: this.prefs.badgeStyle, hat: this.prefs.hat, cardStyle: this.prefs.cardStyle });
        }
      },
      onParticipantsChange: (participants) => {
        const liveIds = new Set(participants.map((p) => p.id));
        for (const id of this.f4tCamViewers) {
          if (!liveIds.has(id)) this.f4tCamViewers.delete(id);
        }
        for (const id of this.f4tChatAt.keys()) {
          if (!liveIds.has(id)) this.f4tChatAt.delete(id);
        }
        for (const id of this.f4tMoveAt.keys()) {
          if (!liveIds.has(id)) this.f4tMoveAt.delete(id);
        }
        for (const id of this.f4tLobbyChatAt.keys()) {
          if (!liveIds.has(id)) this.f4tLobbyChatAt.delete(id);
        }
        const promotedMidMatch = this.f4t.isHost && !this.wasF4THost && this.fsm.phase !== 'LOBBY';
        this.wasF4THost = this.f4t.isHost;
        if (promotedMidMatch) {
          this.showToast('Previous host left. Returning to lobby.', 'warn');
          this.fsm.transition('RESET', { force: true });
          this.ai.reset();
          this.syncF4TRoster(participants);
          this.setScreen('LOBBY');
          this.fsm.transition('LOBBY', { force: true });
          this.broadcastF4TSnapshot();
          return;
        }
        if (this.f4t.isHost) {
          this.syncF4TRoster(participants);
          this.engine.camWatchingCount = this.f4tCamViewers.size;
          if (this.screen === 'LOBBY') this.renderCurrentLobby();
          this.broadcastF4TSnapshot();
        } else if (this.fsm.phase === 'LOBBY') {
          this.syncF4TRoster(participants);
          if (this.screen === 'LOBBY') this.renderCurrentLobby();
        }
      },
      onDisplayMode: (mode) => {
        this.audio.setForceMuted(mode === 'MINIMIZED');
      },
      onMessage: (from, data) => this.handleF4TMessage(from, data),
    });

    this.loop = new FixedLoop({
      step: (dt) => this.step(dt),
      render: (_alpha, nowMs) => this.render(nowMs),
      onError: (err) => this.handleFatalError(err),
    });

    this.setScreen('MENU');
    this.loop.start();
    this.f4t.start();

    // Lightweight read-only debug hook for automated soak testing (no state bypass)
    (window as unknown as { __STARCREW_STATE__?: () => unknown }).__STARCREW_STATE__ = () => ({
      screen: this.screen,
      phase: this.fsm.phase,
      players: this.engine.players.length,
      alive: this.engine.players.filter((p) => p.alive).length,
      fps: this.loop.currentFps,
    });
  }

  private syncRoster(): void {
    this.engine.setupLobbyRoster(
      this.prefs.playerName,
      this.prefs.suitIndex,
      this.prefs.settings,
      this.prefs.visorTint,
      this.prefs.badgeStyle,
      this.prefs.hat,
      this.prefs.cardStyle
    );
  }

  private bindGlobalEvents(): void {
    this.disposer.listen(window, 'resize', () => this.renderer.resize());
    this.disposer.listen(window, 'keydown', (e) => this.onKeyDown(e));
    this.disposer.listen(window, 'keyup', (e) => this.keys.delete(e.code));
    this.disposer.listen(window, 'blur', () => {
      this.keys.clear();
      this.clearFloatingDrag();
      this.joyX = 0;
      this.joyY = 0;
      this.hud.resetJoystick();
    });
    this.disposer.listen(window, 'pagehide', (e) => {
      if (!e.persisted) this.dispose();
    });
    this.disposer.listen(document, 'visibilitychange', () => {
      if (document.hidden) {
        this.keys.clear();
        this.clearFloatingDrag();
        this.joyX = 0;
        this.joyY = 0;
        this.hud.resetJoystick();
      }
    });

    // Floating touch-drag anywhere on canvas (default mobile movement when Fixed Joystick is OFF)
    const maxR = 44;
    const deadzone = 6;
    const fullSpeedR = 30;
    const updateDrag = (cx: number, cy: number): void => {
      let dx = cx - this.dragOriginX;
      let dy = cy - this.dragOriginY;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        // Gently slide the anchor ring behind the thumb for effortless cornering & reversals
        const nx = dx / dist;
        const ny = dy / dist;
        this.dragOriginX = cx - nx * maxR;
        this.dragOriginY = cy - ny * maxR;
        dx = nx * maxR;
        dy = ny * maxR;
      }
      const clampedDist = Math.hypot(dx, dy);
      if (clampedDist < deadzone) {
        this.joyX = 0;
        this.joyY = 0;
        if (this.screen === 'GAME') this.hud.showFloatingStick(this.dragOriginX, this.dragOriginY, dx, dy);
        return;
      }
      const mag = Math.min(1, (clampedDist - deadzone) / Math.max(1, fullSpeedR - deadzone));
      this.joyX = (dx / clampedDist) * mag;
      this.joyY = (dy / clampedDist) * mag;
      if (this.screen === 'GAME') {
        this.hud.showFloatingStick(this.dragOriginX, this.dragOriginY, dx, dy);
      }
      if (mag > 0.25) this.markHint('moved');
    };

    this.disposer.listen(this.canvas, 'pointerdown', (e: PointerEvent) => {
      if (this.prefs.joystickEnabled) return;
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (this.dragPointerId !== null) return;
      const canMove = this.screen === 'LOBBY' || (this.screen === 'GAME' && this.fsm.phase === 'PLAYING');
      if (!canMove || this.hasOpenModal()) return;
      this.audio.unlock();
      this.dragPointerId = e.pointerId;
      this.dragOriginX = e.clientX;
      this.dragOriginY = e.clientY;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }
      if (this.screen === 'GAME') this.hud.showFloatingStick(e.clientX, e.clientY, 0, 0);
    });
    this.disposer.listen(this.canvas, 'pointermove', (e: PointerEvent) => {
      if (this.dragPointerId === null || e.pointerId !== this.dragPointerId) return;
      if (this.hasOpenModal()) {
        this.clearFloatingDrag();
        return;
      }
      updateDrag(e.clientX, e.clientY);
    });
    const endDrag = (e: PointerEvent) => {
      if (this.dragPointerId === null || e.pointerId !== this.dragPointerId) return;
      this.clearFloatingDrag();
    };
    this.disposer.listen(this.canvas, 'pointerup', endDrag);
    this.disposer.listen(this.canvas, 'pointercancel', endDrag);
    this.disposer.listen(this.canvas, 'lostpointercapture', endDrag);
  }

  private clearFloatingDrag(): void {
    if (this.dragPointerId !== null) {
      this.dragPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
    }
    this.hud.hideFloatingStick();
  }

  private hasOpenModal(): boolean {
    return (
      this.taskModal.isOpen ||
      this.minimap.isOpen ||
      this.consoles.isOpen ||
      this.menus.isSettingsOpen
    );
  }

  private setupFsmListeners(): void {
    this.fsm.subscribe((next) => {
      if (next !== 'PLAYING' && next !== 'LOBBY') {
        this.clearFloatingDrag();
      }
      if (next === 'LOBBY') {
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.meetingUi.show(false);
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.f4tCamViewers.clear();
        this.engine.camWatchingCount = 0;
        this.ghostFollowId = null;
        this.minimap.toggle(false);
        this.hud.show(false);
      } else if (next === 'ROLE_REVEAL') {
        this.hud.show(false);
        this.meetingUi.show(false);
        this.menus.hideEjectionCaption();
        const local = this.engine.localPlayer;
        if (local) {
          const allies =
            local.role === 'IMPOSTOR'
              ? this.engine.players.filter((p) => p.role === 'IMPOSTOR' && !p.isLocal)
              : [];
          this.menus.showRoleReveal(local.role, local.subRole, allies, local.suitIndex, local.visorTint);
          this.renderer.snapCamera(local.x, local.y);
        }
      } else if (next === 'PLAYING') {
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.meetingUi.show(false);
        this.hud.show(true);
      } else if (next === 'MEETING_BANNER') {
        const isRemoteGuest = this.net.connected || (this.f4t.active && !this.f4t.isHost);
        if (isRemoteGuest) this.audio.playMeetingStinger();
        this.hud.show(false);
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.minimap.toggle(false);
        const m = this.engine.meeting;
        if (m) {
          const caller = this.engine.players.find((p) => p.id === m.callerId);
          const victim = m.reason === 'body' ? this.engine.players.find((p) => p.name === m.bodyName) : undefined;
          const suit = m.reason === 'body' ? (m.bodySuitIndex ?? 0) : (caller?.suitIndex ?? 0);
          const name = m.reason === 'body' ? (m.bodyName ?? 'Crewmate') : (caller?.name ?? 'Crewmate');
          const tint = m.reason === 'body' ? (victim?.visorTint ?? 'sky') : (caller?.visorTint ?? 'sky');
          this.menus.showMeetingBanner(m.reason, suit, name, tint);
        }
      } else if (next === 'MEETING' || next === 'VOTING' || next === 'VOTE_REVEAL') {
        this.hud.show(false);
        this.menus.hideBanner();
        this.meetingUi.show(true);
        this.meetingUi.update(
          this.engine,
          next === 'VOTING',
          next === 'VOTE_REVEAL',
          this.prefs.hintsSeen,
          this.isCurrentHost()
        );
        if (next === 'VOTE_REVEAL') this.audio.playVoteRevealPop();
      } else if (next === 'EJECTION') {
        this.meetingUi.show(false);
        this.menus.hideBanner();
        this.audio.playEject();
        if (this.engine.ejection) {
          this.menus.showEjectionCaption(this.engine.ejection);
        }
      } else if (next === 'RESULTS') {
        const isRemoteGuest = this.net.connected || (this.f4t.active && !this.f4t.isHost);
        this.hud.show(false);
        this.meetingUi.show(false);
        this.menus.hideEjectionCaption();
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.minimap.toggle(false);
        if (this.engine.result) {
          if (isRemoteGuest) {
            const localRole = this.engine.localPlayer?.role ?? 'CREW';
            this.audio.playVictory(this.engine.result.winner === localRole);
          }
          const rKey = `${this.currentMatchId || this.engine.matchStartTime}-${this.engine.result.reason}-${this.engine.result.durationSec}`;
          if (rKey !== this.recordedResultKey) {
            this.recordedResultKey = rKey;
            const localRole = this.engine.localPlayer?.role ?? 'CREW';
            const won = this.engine.result.winner === localRole;
            this.stats.matches++;
            if (won) {
              if (localRole === 'CREW') this.stats.crewWins++;
              else this.stats.impWins++;
              this.stats.currentStreak++;
              if (this.stats.currentStreak > this.stats.bestStreak) {
                this.stats.bestStreak = this.stats.currentStreak;
              }
            } else {
              this.stats.currentStreak = 0;
            }
            saveStats(this.stats);
          }
          const autoSec = Number.isFinite(this.fsm.remainingMs)
            ? Math.max(1, Math.ceil(this.fsm.remainingMs / 1000))
            : Math.round(RESULTS_AUTO_RESET_MS / 1000);
          this.menus.showResults(
            this.engine.result,
            this.engine.players,
            this.engine.localPlayer?.role ?? 'CREW',
            this.isCurrentHost(),
            autoSec
          );
        }
      }
    });
  }

  private setScreen(mode: ScreenMode): void {
    this.screen = mode;
    this.menus.setScreen(mode);
    if (mode === 'MENU') {
      this.menus.renderMainMenu(this.prefs, this.onlineStatus, this.stats);
      this.hud.show(false);
    } else if (mode === 'LOBBY') {
      this.renderCurrentLobby();
      this.renderer.snapCamera(EMERGENCY_POS.x, EMERGENCY_POS.y);
      this.hud.show(false);
    }
  }

  private applyServerSnapshot(snap: NetRoomSnapshot): void {
    if (!this.f4t.active) {
      this.onlineIsHost = snap.hostId === this.net.id;
    }
    const clockOffsetMs = snap.serverTime - Date.now();
    if (snap.matchId) this.currentMatchId = snap.matchId;
    this.engine.settings = { ...snap.settings };

    // Reconcile full authoritative roster by player ID
    const incomingIds = new Set(snap.players.map((p) => p.id));
    this.engine.players = this.engine.players.filter((p) => incomingIds.has(p.id));
    for (const rp of snap.players) {
      const isLocal = this.f4t.active ? rp.id === `f4t-${this.f4t.me?.id ?? ''}` : rp.id === this.net.id;
      let existing = this.engine.players.find((p) => p.id === rp.id);
      if (!existing) {
        existing = {
          id: rp.id,
          f4tId: (rp as { f4tId?: string }).f4tId,
          name: rp.name,
          suitIndex: rp.suitIndex,
          visorTint: rp.visorTint ?? 'sky',
          badgeStyle: rp.badgeStyle ?? 'outline',
          hat: rp.hat ?? 'auto',
          cardStyle: rp.cardStyle ?? 'ivory',
          role: rp.role ?? 'CREW',
          subRole: rp.subRole ?? 'STANDARD',
          isBot: rp.isBot,
          isLocal,
          connected: rp.connected,
          x: rp.x,
          y: rp.y,
          vx: rp.vx,
          vy: rp.vy,
          lastDirX: rp.facingX || 1,
          lastDirY: 0,
          facingX: rp.facingX || 1,
          facingY: rp.facingY || 0,
          walkPhase: 0,
          breathPhase: 0,
          alive: rp.alive,
          ejected: Boolean(rp.ejected),
          inVentId: rp.inVentId,
          ventStayTimer: rp.ventStayTimer ?? 0,
          eliminateCooldown: rp.eliminateCooldown ?? 0,
          ventCooldown: rp.ventCooldown ?? 0,
          morphCooldown: rp.morphCooldown ?? 0,
          morphTimer: rp.morphTimer ?? 0,
          disguisePlayerId: rp.disguisePlayerId ?? null,
          disguiseLook: rp.disguiseLook ?? null,
          emergenciesLeft: rp.emergenciesLeft ?? snap.settings.emergencyMeetings,
          medicScanUsed: Boolean(rp.medicScanUsed),
          tasks: rp.tasks ?? [],
          netTasksDone: rp.tasksDone,
          netTasksTotal: rp.tasksTotal,
          stepTimer: 0,
          flashTimer: 0,
          visualTaskTimer: 0,
          lungeTimer: 0,
          lungeDirX: 0,
          lungeDirY: 0,
          trailTimer: 0,
        } as Player;
        this.engine.players.push(existing);
      } else {
        existing.name = rp.name;
        existing.suitIndex = rp.suitIndex;
        if (rp.visorTint) existing.visorTint = rp.visorTint;
        if (rp.badgeStyle) existing.badgeStyle = rp.badgeStyle;
        if (rp.hat) existing.hat = rp.hat;
        if (rp.cardStyle) existing.cardStyle = rp.cardStyle;
        existing.isBot = rp.isBot;
        existing.isLocal = isLocal;
        existing.connected = rp.connected;
        existing.alive = rp.alive;
        existing.ejected = Boolean(rp.ejected);
        existing.inVentId = rp.inVentId;
        existing.disguisePlayerId = rp.disguisePlayerId ?? null;
        existing.disguiseLook = rp.disguiseLook ?? null;
        if (rp.emergenciesLeft !== undefined) existing.emergenciesLeft = rp.emergenciesLeft;
        if (rp.medicScanUsed !== undefined) existing.medicScanUsed = rp.medicScanUsed;
        if (rp.role) existing.role = rp.role;
        if (rp.subRole) existing.subRole = rp.subRole;
        if (rp.tasks) existing.tasks = rp.tasks;
        if (rp.tasksDone !== undefined) existing.netTasksDone = rp.tasksDone;
        if (rp.tasksTotal !== undefined) existing.netTasksTotal = rp.tasksTotal;
        if (isLocal) {
          if (rp.eliminateCooldown !== undefined) existing.eliminateCooldown = rp.eliminateCooldown;
          if (rp.ventCooldown !== undefined) existing.ventCooldown = rp.ventCooldown;
          if (rp.ventStayTimer !== undefined) existing.ventStayTimer = rp.ventStayTimer;
          if (rp.morphCooldown !== undefined) existing.morphCooldown = rp.morphCooldown;
          if (rp.morphTimer !== undefined) existing.morphTimer = rp.morphTimer;
          // Only correct local player on major server drift to keep movement snappy
          if (rp.x > -500 && rp.y > -500 && Math.hypot(rp.x - existing.x, rp.y - existing.y) > 95) {
            existing.x = rp.x;
            existing.y = rp.y;
          }
        } else {
          if (rp.x > -500 && rp.y > -500) {
            if (existing.x < -500 || existing.y < -500) {
              existing.x = rp.x;
              existing.y = rp.y;
            } else {
              existing.x += (rp.x - existing.x) * 0.45;
              existing.y += (rp.y - existing.y) * 0.45;
            }
          } else {
            existing.x = rp.x;
            existing.y = rp.y;
          }
          existing.vx = rp.vx;
          existing.vy = rp.vy;
          existing.facingX = rp.facingX;
          existing.facingY = rp.facingY ?? 0;
        }
      }
    }

    const prevLocal = this.engine.players.find((p) => p.isLocal);
    const localWasAlive = prevLocal ? prevLocal.alive : true;
    const nowPerf = performance.now();
    this.engine.bodies = (snap.bodies ?? []).map((b) => ({
      ...b,
      spawnTime: nowPerf - Math.max(0, snap.serverTime - b.spawnTime),
    }));
    if (snap.camWatchingCount !== undefined) {
      this.engine.camWatchingCount = snap.camWatchingCount;
    }
    const nextSabId = snap.sabotage ? snap.sabotage.id : null;
    if (nextSabId && nextSabId !== this.prevSabotageId && snap.phase === 'PLAYING') {
      this.audio.playAlarm();
    } else if (!nextSabId && this.prevSabotageId && snap.phase === 'PLAYING') {
      this.audio.playTaskComplete();
    }
    this.prevSabotageId = nextSabId;
    this.engine.sabotage = snap.sabotage
      ? {
          ...snap.sabotage,
          deadline:
            snap.sabotage.deadline !== null
              ? performance.now() + (snap.sabotage.deadline - snap.serverTime)
              : null,
        }
      : null;
    if (snap.sabotageCooldown !== undefined) this.engine.sabotageCooldown = snap.sabotageCooldown;
    if (snap.doorCooldown !== undefined) this.engine.doorCooldown = snap.doorCooldown;
    const nextNoiseUntil = snap.noiseAlert ? snap.noiseAlert.until : 0;
    if (snap.noiseAlert && nextNoiseUntil > this.prevNoiseAlertUntil && snap.phase === 'PLAYING') {
      this.audio.playAlarm();
      this.showToast(`NOISEMAKER ALERT IN ${snap.noiseAlert.roomName}!`, 'alert');
    }
    this.prevNoiseAlertUntil = nextNoiseUntil;
    this.engine.noiseAlert = snap.noiseAlert
      ? { ...snap.noiseAlert, until: performance.now() + Math.max(0, snap.noiseAlert.until - snap.serverTime) }
      : null;

    const doorsClosedNow = Boolean(snap.doorsClosedUntil && snap.doorsClosedUntil > snap.serverTime);
    if (doorsClosedNow && !this.prevDoorsClosed && snap.phase === 'PLAYING') {
      this.audio.playDoorSeal();
    }
    this.prevDoorsClosed = doorsClosedNow;
    if (doorsClosedNow && snap.doorsClosedUntil) {
      const localCloseAt = performance.now() + (snap.doorsClosedUntil - snap.serverTime);
      for (const d of this.engine.doors) {
        d.closed = true;
        d.closesAt = localCloseAt;
      }
    } else {
      for (const d of this.engine.doors) {
        d.closed = false;
        d.closesAt = 0;
      }
    }

    const nextLocal = this.engine.players.find((p) => p.isLocal);
    if (localWasAlive && nextLocal && !nextLocal.alive && snap.phase === 'PLAYING') {
      this.audio.playEliminate();
    }

    if (snap.meeting) {
      const remMs = Math.max(0, (snap.meeting.phaseEndsAt ?? snap.serverTime) - (Date.now() + clockOffsetMs));
      const normMsgs = (snap.meeting.messages ?? []).map((m) => ({
        ...m,
        timestamp:
          m.timestamp > 1e11
            ? nowPerf - Math.max(0, snap.serverTime - m.timestamp)
            : m.timestamp,
      }));
      this.engine.meeting = { ...snap.meeting, messages: normMsgs, phaseEndsAt: performance.now() + remMs };
    } else {
      this.engine.meeting = null;
    }
    if (snap.ejection) {
      this.engine.ejection = snap.ejection;
    } else if (snap.phase === 'LOBBY' || snap.phase === 'PLAYING') {
      this.engine.ejection = null;
    }
    if (snap.result) {
      this.engine.result = snap.result;
    } else if (snap.phase === 'LOBBY' || snap.phase === 'PLAYING') {
      this.engine.result = null;
    }

    if (snap.lobbyMessages) {
      this.lobbyMessages = snap.lobbyMessages;
    }

    // Drive screen & FSM strictly from server phase
    if (snap.phase === 'LOBBY') {
      if (this.screen !== 'LOBBY') {
        this.setScreen('LOBBY');
        this.fsm.transition('LOBBY', { force: true });
      }
      this.renderCurrentLobby();
    } else {
      if (this.screen !== 'GAME') this.setScreen('GAME');
      if (this.fsm.phase !== snap.phase) {
        this.fsm.transition(snap.phase, { force: true });
      }
    }
  }

  private startMatch(broadcastNet = true): void {
    this.ai.reset();
    this.keys.clear();
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        this.syncF4TRoster(this.f4t.participants);
        this.engine.startMatch();
        this.setScreen('GAME');
        this.fsm.transition('ROLE_REVEAL', {
          force: true,
          timeoutMs: ROLE_REVEAL_MS,
          onTimeout: () => {
            this.fsm.transition('PLAYING');
            this.broadcastF4TSnapshot();
          },
        });
        this.broadcastF4TSnapshot();
      }
      return;
    }
    if (this.net.connected) {
      if (broadcastNet && this.onlineIsHost) {
        this.net.sendStart(this.prefs.settings);
      }
      return;
    }
    this.engine.startMatch();
    this.setScreen('GAME');
    this.fsm.transition('ROLE_REVEAL', {
      force: true,
      timeoutMs: ROLE_REVEAL_MS,
      onTimeout: () => this.fsm.transition('PLAYING'),
    });
  }

  private resetToLobby(): void {
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        this.fsm.transition('RESET', { force: true });
        this.ai.reset();
        this.syncF4TRoster(this.f4t.participants);
        this.setScreen('LOBBY');
        this.fsm.transition('LOBBY', { force: true });
        this.broadcastF4TSnapshot();
      }
      return;
    }
    if (this.net.connected && this.onlineIsHost) {
      this.net.sendReturnLobby();
      return;
    }
    this.fsm.transition('RESET', { force: true });
    this.ai.reset();
    this.syncRoster();
    this.setScreen('LOBBY');
    this.fsm.transition('LOBBY', { force: true });
  }

  private resetToMenu(): void {
    this.net.disconnect();
    this.lobbyMessages = [];
    this.fsm.transition('RESET', { force: true });
    this.ai.reset();
    this.menus.hideBanner();
    this.menus.hideEjectionCaption();
    this.setScreen('MENU');
    this.fsm.transition('LOBBY', { force: true });
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      if (this.taskModal.isOpen) this.taskModal.close();
      else if (this.consoles.isOpen) this.consoles.close();
      else if (this.minimap.isOpen) this.minimap.toggle(false);
      else if (this.menus.hasOpenModal()) this.menus.closeSettings();
      else if (this.screen === 'GAME' && this.hud.closePopovers()) return;
      else if (this.screen === 'LOBBY' && !this.f4t.active) this.resetToMenu();
      else this.menus.closeSettings();
      return;
    }

    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (this.consoles.isOpen) {
      if (e.code === 'ArrowLeft') { this.consoles.stepCamera(-1); return; }
      if (e.code === 'ArrowRight') { this.consoles.stepCamera(1); return; }
    }

    this.keys.add(e.code);
    if (this.screen !== 'GAME' || this.fsm.phase !== 'PLAYING') return;

    if (e.code === 'Space' || e.code === 'KeyE') {
      e.preventDefault();
      if (!this.taskModal.isOpen && !this.consoles.isOpen) this.triggerUse();
    } else if (e.code === 'KeyR') this.triggerReport();
    else if (e.code === 'KeyQ') this.triggerEliminate();
    else if (e.code === 'KeyV') this.triggerVent();
    else if (e.code === 'KeyF') this.triggerMedicScan();
    else if (e.code === 'KeyM') this.toggleMap();
    else if (e.code === 'KeyU') this.toggleMute();
  }

  private isCurrentHost(): boolean {
    if (this.f4t.active) return this.f4t.isHost;
    if (this.net.connected) return this.onlineIsHost;
    return true;
  }

  private hostSkipMeetingPhase(): void {
    if (!this.isCurrentHost()) return;
    if (this.net.connected) {
      this.net.sendSkipPhase();
      return;
    }
    if (this.fsm.phase === 'MEETING') {
      this.enterVoting();
    } else if (this.fsm.phase === 'VOTING') {
      this.enterVoteReveal();
    }
  }

  private step(dt: number): void {
    this.fsm.checkTimeout(performance.now());

    const isRemoteGuest = this.net.connected || (this.f4t.active && !this.f4t.isHost);
    if (this.screen === 'LOBBY') {
      this.updateLocalInput(dt);
      if (this.f4t.active && this.f4t.isHost) this.maybeBroadcastF4TPositions();
      return;
    }
    if (this.screen !== 'GAME') return;

    const phase = this.fsm.phase;
    if (phase === 'PLAYING') {
      const blockedByUi = this.taskModal.isOpen || this.minimap.isOpen || this.consoles.isOpen;
      if (!blockedByUi) {
        this.updateLocalInput(dt);
      } else {
        const local = this.engine.localPlayer;
        if (local) {
          local.vx = 0;
          local.vy = 0;
        }
      }

      if (!isRemoteGuest) {
        this.ai.updatePlaying(this.engine, dt, (reporter, bodyId) => {
          const body = this.engine.bodies.find((b) => b.id === bodyId);
          if (body) this.beginMeeting(reporter.id, 'body', body.id);
        });
      }

      const win = this.engine.tickPlaying(dt);
      if (win && !isRemoteGuest) {
        this.enterResults();
        if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
        return;
      }

      if (this.f4t.active && this.f4t.isHost) this.maybeBroadcastF4TPositions();

      const local = this.engine.localPlayer;
      if (local) {
        this.lastAvail = this.engine.getActionAvailability(local);
        const rm = getRoomAt(local.x, local.y);
        if (rm) this.audio.setRoomAmbience(rm.id);
      }

      if (this.engine.sabotage?.id === 'reactor' && this.engine.sabotage.deadline !== null) {
        const remSec = (this.engine.sabotage.deadline - performance.now()) / 1000;
        this.audio.tickTension(remSec, performance.now());
      }
    } else if (phase === 'MEETING' || phase === 'VOTING') {
      if (!isRemoteGuest) {
        this.ai.updateMeeting(this.engine, phase === 'VOTING');
        if (phase === 'VOTING' && this.engine.allAliveHaveVoted()) {
          this.enterVoteReveal();
          if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
        }
      }
    }
  }

  private updateLocalInput(dt: number): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    let dx = this.joyX;
    let dy = this.joyY;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy += 1;

    if (Math.hypot(dx, dy) > 0.05) {
      this.markHint('moved');
      if (this.ghostFollowId) this.ghostFollowId = null;
    }
    this.engine.movePlayer(local, dx, dy, dt);

    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      const now = performance.now();
      if (now - this.lastNetMoveAt > 95) {
        this.lastNetMoveAt = now;
        this.f4t.sendUdp(this.f4t.hostId, { t: 'f4t_move', x: Math.round(local.x), y: Math.round(local.y), vx: Math.round(local.vx), vy: Math.round(local.vy) });
      }
    } else if (this.net.connected) {
      const now = performance.now();
      if (now - this.lastNetMoveAt > 80) {
        this.lastNetMoveAt = now;
        this.net.sendMove(local.x, local.y, local.vx, local.vy);
      }
    }
  }

  private render(nowMs: number): void {
    const ejectProg =
      this.fsm.phase === 'EJECTION'
        ? Math.min(1, Math.max(0, this.fsm.elapsedMs / EJECTION_MS))
        : 0;

    const local = this.engine.localPlayer;
    if (this.ghostFollowId && (!local || local.alive || this.fsm.phase !== 'PLAYING')) {
      this.ghostFollowId = null;
    }
    const followTarget = this.ghostFollowId
      ? this.engine.players.find((p) => p.id === this.ghostFollowId && p.alive && !p.inVentId)
      : undefined;
    if (this.ghostFollowId && !followTarget) {
      this.ghostFollowId = null;
    }

    this.renderer.render(
      this.screen,
      this.fsm.phase,
      this.engine,
      this.lastAvail,
      nowMs,
      this.prefs.colorblindLabels,
      ejectProg,
      followTarget
    );

    const showFloatingNames =
      (this.screen === 'LOBBY' || (this.screen === 'GAME' && this.fsm.phase === 'PLAYING')) &&
      !this.hasOpenModal();
    this.floatingNames.sync(this.renderer.getFloatingNameLabels(), showFloatingNames);

    if (this.minimap.isOpen) this.minimap.draw(this.engine, nowMs);
    if (this.consoles.isOpen) this.consoles.draw(this.engine, this.renderer, nowMs);

    if (this.screen === 'GAME' && this.fsm.phase === 'PLAYING' && nowMs - this.lastHudUpdate > 90) {
      this.lastHudUpdate = nowMs;
      this.hud.update(this.engine, this.engine.localPlayer, this.lastAvail, this.prefs.hintsSeen, followTarget?.name ?? null);
    }

    if (
      this.screen === 'GAME' &&
      (this.fsm.phase === 'MEETING' || this.fsm.phase === 'VOTING' || this.fsm.phase === 'VOTE_REVEAL') &&
      nowMs - this.lastMeetingUpdate > 140
    ) {
      this.lastMeetingUpdate = nowMs;
      this.meetingUi.update(
        this.engine,
        this.fsm.phase === 'VOTING',
        this.fsm.phase === 'VOTE_REVEAL',
        this.prefs.hintsSeen,
        this.isCurrentHost()
      );
    }
  }

  private triggerUse(): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    const avail = this.engine.getActionAvailability(local);
    const t = avail.useTarget;
    if (!t) return;

    this.audio.unlock();
    this.markHint('interacted');

    if (t.kind === 'emergency') {
      if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'emergency' });
        return;
      }
      if (this.net.connected) {
        this.net.sendEmergency();
        return;
      }
      this.beginMeeting(local.id, 'emergency');
      return;
    }

    if (t.kind === 'console') {
      this.audio.playCameraSwitch();
      if (t.consoleDef.kind === 'security') {
        this.setLocalCameraWatching(true);
      }
      this.consoles.open(t.consoleDef.kind);
      return;
    }

    if (t.kind === 'sabotageFix') {
      this.audio.playTaskOpen();
      this.taskModal.open(t.sabotage.kind, `REPAIR: ${t.sabotage.label} ${t.node}`, {
        onTick: () => this.audio.playTaskTick(),
        onSnap: () => this.audio.playTaskSnap(),
        onError: () => this.audio.playTaskError(),
        onComplete: () => {
          if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'fix', node: t.node });
            return;
          }
          if (this.net.connected) {
            this.net.sendFixSabotage(t.node);
            return;
          }
          this.engine.fixSabotageNode(t.node);
          if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
        },
      });
      return;
    }

    if (t.kind === 'task') {
      this.audio.playTaskOpen();
      this.taskModal.open(t.task.kind, t.task.label, {
        onTick: () => this.audio.playTaskTick(),
        onSnap: () => this.audio.playTaskSnap(),
        onError: () => this.audio.playTaskError(),
        onComplete: () => {
          if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
            this.audio.playTaskComplete();
            this.markHint('interacted');
            this.stats.tasksDone++;
            saveStats(this.stats);
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'task', stationId: t.station.id });
            return;
          }
          if (this.net.connected) {
            this.audio.playTaskComplete();
            this.markHint('interacted');
            this.stats.tasksDone++;
            saveStats(this.stats);
            this.net.sendTaskComplete(t.station.id);
            return;
          }
          this.engine.completeTask(local, t.station.id);
          const win = this.engine.checkWinCondition();
          if (win) this.enterResults();
          if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
        },
      });
    }
  }

  private triggerMedicScan(): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive || local.subRole !== 'MEDIC') return;
    const target = this.engine.getActionAvailability(local).scanTarget;
    if (!target) return;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'scan', bodyId: target.id });
    } else if (this.net.connected) {
      this.net.sendScanBody(target.id);
    }
    const msg = this.engine.scanBodyAsMedic(local, target);
    if (msg) {
      this.audio.playTaskComplete();
      this.showToast(`MEDIC SCAN: ${msg}`, 'ok');
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
    }
  }

  private triggerReport(): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive) return;
    const body = this.engine.getActionAvailability(local).reportTarget;
    if (!body) return;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'report', bodyId: body.id });
      return;
    }
    if (this.net.connected) {
      this.net.sendReport(body.id);
      return;
    }
    this.beginMeeting(local.id, 'body', body.id);
  }

  private triggerEliminate(): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive) return;
    const target = this.engine.getActionAvailability(local).eliminateTarget;
    if (!target) return;
    this.audio.unlock();
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'elim', targetId: target.id });
      return;
    }
    if (this.net.connected) {
      this.net.sendEliminate(target.id);
      return;
    }
    this.engine.tryEliminate(local, target);
    const win = this.engine.checkWinCondition();
    if (win) this.enterResults();
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private triggerVent(): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive) return;
    if (local.role !== 'IMPOSTOR' && local.subRole !== 'ENGINEER') return;
    const vent = this.engine.getActionAvailability(local).ventTarget;
    if (!vent) return;
    const nextVentId = local.inVentId === vent.id ? null : vent.id;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'vent', ventId: nextVentId });
      return;
    }
    if (this.net.connected) {
      this.net.sendVent(nextVentId);
      return;
    }
    this.engine.toggleVent(local, vent.id);
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private handleVentSelect(dest: string): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive || !local.inVentId) return;
    if (dest === 'EXIT') {
      if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'vent', ventId: null });
        return;
      }
      if (this.net.connected) {
        this.net.sendVent(null);
        return;
      }
      this.engine.toggleVent(local, local.inVentId);
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
      return;
    }
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'vent', ventId: dest });
      return;
    }
    if (this.net.connected) {
      this.net.sendVent(dest);
      return;
    }
    this.engine.travelVent(local, dest);
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private handleMorphSelect(targetId: string | null): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'morph', targetId });
      this.showToast(targetId ? 'Disguise requested.' : 'Disguise cleared.', 'info');
      return;
    }
    if (this.net.connected) {
      this.net.sendMorph(targetId);
      this.showToast(targetId ? 'Disguise requested.' : 'Disguise cleared.', 'info');
      return;
    }
    if (this.engine.morphInto(local, targetId)) {
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
      this.showToast(targetId ? 'Disguise active!' : 'Disguise cleared.', 'info');
    }
  }

  private triggerSabotage(kind: SabotageKind): void {
    this.audio.unlock();
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'sab', kind });
      return;
    }
    if (this.net.connected) {
      this.net.sendSabotage(kind);
      return;
    }
    if (this.engine.triggerSabotage(kind)) {
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
      this.showToast(
        kind === 'lights'
          ? 'Lights disabled.'
          : kind === 'reactor'
            ? 'Core countdown started. Fix A and B.'
            : kind === 'comms'
              ? 'Comms offline! Cameras & tasks hidden.'
              : 'Corridor doors sealed for 10s.',
        kind === 'reactor' ? 'alert' : 'warn'
      );
    }
  }

  private beginMeeting(callerId: string, reason: 'emergency' | 'body', bodyId?: string): void {
    if (this.fsm.phase !== 'PLAYING') return;
    const caller = this.engine.players.find((p) => p.id === callerId);
    if (!caller) return;
    const body = bodyId ? this.engine.bodies.find((b) => b.id === bodyId) : undefined;
    this.engine.startMeeting(caller, reason, body);

    this.fsm.transition('MEETING_BANNER', {
      timeoutMs: MEETING_BANNER_MS,
      onTimeout: () => {
        const discMs = Math.max(0, this.engine.settings.discussionTime * 1000);
        if (discMs === 0) {
          this.enterVoting();
        } else {
          this.engine.beginDiscussionTimer();
          this.fsm.transition('MEETING', {
            timeoutMs: discMs,
            onTimeout: () => this.enterVoting(),
          });
          if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
        }
      },
    });
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private enterVoting(): void {
    this.engine.beginVotingPhase();
    const voteMs = Math.max(5000, this.engine.settings.votingTime * 1000);
    this.fsm.transition('VOTING', {
      timeoutMs: voteMs + 1000,
      onTimeout: () => this.enterVoteReveal(),
    });
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private enterVoteReveal(): void {
    if (this.fsm.phase !== 'VOTING' && this.fsm.phase !== 'MEETING') return;
    this.engine.resolveVotes();
    this.fsm.transition('VOTE_REVEAL', {
      timeoutMs: VOTE_REVEAL_MS,
      onTimeout: () => this.enterEjection(),
    });
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private enterEjection(): void {
    this.fsm.transition('EJECTION', {
      timeoutMs: EJECTION_MS,
      onTimeout: () => {
        const win = this.engine.checkWinCondition();
        if (win) {
          this.enterResults();
        } else {
          this.engine.resetPlayersToTable();
          this.fsm.transition('PLAYING');
        }
        if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
      },
    });
    if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
  }

  private castLocalVote(targetId: string): void {
    const local = this.engine.localPlayer;
    if (!local || this.fsm.phase !== 'VOTING') return;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'vote', targetId });
      this.markHint('voted');
      return;
    }
    if (this.net.connected) {
      this.net.sendVote(targetId);
      this.markHint('voted');
      return;
    }
    if (this.engine.castVote(local.id, targetId)) {
      this.markHint('voted');
      this.meetingUi.update(this.engine, true, false, this.prefs.hintsSeen, this.isCurrentHost());
      if (this.engine.allAliveHaveVoted()) this.enterVoteReveal();
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
    }
  }

  private sendLocalChat(text: string, iconId?: QuickIconId): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'chat', text, iconId });
      return;
    }
    if (this.net.connected) {
      this.net.sendChat(text, iconId);
      return;
    }
    this.engine.addChatMessage(local, text, iconId);
    if (this.f4t.active && this.f4t.isHost) {
      this.broadcastF4TSnapshot();
    }
    this.meetingUi.update(
      this.engine,
      this.fsm.phase === 'VOTING',
      this.fsm.phase === 'VOTE_REVEAL',
      this.prefs.hintsSeen,
      this.isCurrentHost()
    );
  }

  private enterResults(): void {
    this.fsm.transition('RESULTS', {
      force: true,
      timeoutMs: RESULTS_AUTO_RESET_MS,
      onTimeout: () => this.resetToLobby(),
    });
  }

  private toggleMap(): void {
    if (this.screen !== 'GAME' || this.fsm.phase !== 'PLAYING') return;
    this.minimap.toggle(!this.minimap.isOpen);
  }

  private setLocalCameraWatching(active: boolean): void {
    if (this.localCamOpen === active) return;
    this.localCamOpen = active;
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        const meId = this.f4t.me?.id;
        if (meId) {
          if (active) this.f4tCamViewers.add(meId);
          else this.f4tCamViewers.delete(meId);
          this.engine.camWatchingCount = this.f4tCamViewers.size;
          this.broadcastF4TSnapshot();
        }
      } else if (this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'cams', active });
      }
      return;
    }
    if (this.net.connected) {
      this.net.sendWatchCams(active);
      return;
    }
    this.engine.camWatchingCount = active ? 1 : 0;
  }

  private cycleGhostFollow(): void {
    const local = this.engine.localPlayer;
    if (!local || local.alive || this.fsm.phase !== 'PLAYING') return;
    const alive = this.engine.players.filter((p) => p.alive && !p.inVentId);
    if (alive.length === 0) {
      this.ghostFollowId = null;
      return;
    }
    if (!this.ghostFollowId) {
      this.ghostFollowId = alive[0].id;
    } else {
      const idx = alive.findIndex((p) => p.id === this.ghostFollowId);
      if (idx === -1 || idx + 1 >= alive.length) {
        this.ghostFollowId = null;
      } else {
        this.ghostFollowId = alive[idx + 1].id;
      }
    }
    const target = this.ghostFollowId ? this.engine.players.find((p) => p.id === this.ghostFollowId) : null;
    this.showToast(target ? `Following ${target.name}` : 'Free camera', 'info');
  }

  private toggleMute(): void {
    const next = !this.prefs.sfxEnabled;
    this.prefs.sfxEnabled = next;
    this.prefs.musicEnabled = false;
    savePrefs(this.prefs);
    this.audio.configure(next, false, this.prefs.hapticsEnabled);
    this.hud.setMuted(!next);
  }

  private markHint(key: 'moved' | 'interacted' | 'voted'): void {
    if (this.prefs.hintsSeen[key]) return;
    this.prefs.hintsSeen[key] = true;
    savePrefs(this.prefs);
  }

  private showToast(msg: string, level: 'info' | 'ok' | 'warn' | 'alert' = 'info'): void {
    this.toastEl.textContent = msg;
    this.toastEl.className = `app-toast is-${level}`;
    if (this.toastTimerId !== null) this.disposer.clearTimeout(this.toastTimerId);
    this.toastTimerId = this.disposer.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 3200);
  }

  private handleFatalError(err: unknown): void {
    this.errorCount++;
    console.error('[Among V ErrorBoundary]', err);
    if (this.errorCount >= 3) {
      this.loop.stop();
      this.errorCount = 0;
      const isRemoteGuest =
        (this.net.connected && !this.onlineIsHost) || (this.f4t.active && !this.f4t.isHost);
      if (isRemoteGuest) {
        this.showToast('Recovered to menu after repeated errors.', 'warn');
        if (!this.f4t.active) this.resetToMenu();
      } else {
        this.showToast('Recovered to lobby after an error.', 'warn');
        this.resetToLobby();
      }
      this.loop.start();
    } else {
      this.showToast('Minor error recovered.');
    }
  }

  private renderCurrentLobby(): void {
    const isHost = this.f4t.active ? this.f4t.isHost : this.net.connected ? this.onlineIsHost : true;
    const viewPrefs = isHost ? this.prefs : { ...this.prefs, settings: this.engine.settings };
    this.menus.renderLobby(
      viewPrefs,
      this.engine.players,
      this.net.code,
      isHost,
      this.net.pingMs,
      this.lobbyMessages,
      this.f4t.active ? (this.f4t.me?.id ?? null) : null
    );
  }

  private syncF4TRoster(participants: readonly F4TParticipant[]): void {
    const meId = this.f4t.me?.id;
    const effectiveList =
      this.f4t.me && !participants.some((p) => p.id === this.f4t.me!.id)
        ? [this.f4t.me, ...participants]
        : [...participants];
    const realIds = new Set(effectiveList.map((p) => p.id));
    const existingByF4t = new Map<string, Player>();
    for (const p of this.engine.players) {
      if (p.f4tId) existingByF4t.set(p.f4tId, p);
    }

    const nextPlayers: Player[] = [];
    const usedSuits = new Set<number>();

    const isMidMatch = this.fsm.phase !== 'LOBBY';
    effectiveList.forEach((pt, idx) => {
      const prev = existingByF4t.get(pt.id);
      const isLocal = pt.id === meId;
      const sp = SPAWN_POINTS[idx % SPAWN_POINTS.length];
      let suit = prev ? prev.suitIndex : isLocal ? this.prefs.suitIndex : idx % SUIT_PALETTES.length;
      if (usedSuits.has(suit)) {
        for (let s = 0; s < SUIT_PALETTES.length; s++) {
          if (!usedSuits.has(s)) { suit = s; break; }
        }
      }
      usedSuits.add(suit);
      const suitName = SUIT_PALETTES[suit]?.name ?? `Crew ${idx + 1}`;
      nextPlayers.push({
        ...(prev ?? {
          role: 'CREW',
          subRole: 'STANDARD',
          x: sp.x,
          y: sp.y,
          vx: 0,
          vy: 0,
          lastDirX: 1,
          lastDirY: 0,
          facingX: sp.x <= EMERGENCY_POS.x ? 1 : -1,
          facingY: 0,
          walkPhase: 0,
          breathPhase: 0,
          alive: !isMidMatch,
          ejected: isMidMatch,
          inVentId: null,
          ventStayTimer: 0,
          eliminateCooldown: 0,
          ventCooldown: 0,
          morphCooldown: 0,
          morphTimer: 0,
          disguisePlayerId: null,
          emergenciesLeft: isMidMatch ? 0 : this.prefs.settings.emergencyMeetings,
          medicScanUsed: false,
          tasks: [],
          stepTimer: 0,
          flashTimer: 0,
          visualTaskTimer: 0,
          lungeTimer: 0,
          lungeDirX: 0,
          lungeDirY: 0,
          trailTimer: 0,
        }),
        id: `f4t-${pt.id}`,
        f4tId: pt.id,
        name: suitName,
        suitIndex: suit,
        visorTint: prev?.visorTint ?? (isLocal ? this.prefs.visorTint : 'sky'),
        badgeStyle: prev?.badgeStyle ?? (isLocal ? this.prefs.badgeStyle : 'outline'),
        hat: prev?.hat ?? (isLocal ? this.prefs.hat : 'auto'),
        cardStyle: prev?.cardStyle ?? (isLocal ? this.prefs.cardStyle : 'ivory'),
        isBot: false,
        isLocal,
        connected: true,
      });
    });

    if (isMidMatch) {
      for (const prev of this.engine.players) {
        if (prev.f4tId && !realIds.has(prev.f4tId)) {
          nextPlayers.push({ ...prev, isBot: true, isLocal: false, connected: false });
        } else if (!prev.f4tId) {
          // Preserve existing bots intact during an active match
          nextPlayers.push(prev);
        }
      }
      this.engine.players = nextPlayers;
      return;
    }

    const targetCount = this.prefs.settings.botBackfill === false ? 0 : Math.max(4, Math.min(10, this.prefs.settings.playerCount));
    const botNames = ['Nova', 'Orin', 'Vega', 'Kestrel', 'Luma', 'Taro', 'Sora', 'Miro', 'Juno', 'Aero'];
    let bi = 0;
    while (nextPlayers.length < targetCount && bi < 10) {
      let suit = 0;
      for (let s = 0; s < SUIT_PALETTES.length; s++) {
        if (!usedSuits.has(s)) { suit = s; break; }
      }
      usedSuits.add(suit);
      const sp = SPAWN_POINTS[nextPlayers.length % SPAWN_POINTS.length];
      nextPlayers.push({
        id: `bot-${bi + 1}`,
        name: botNames[bi % botNames.length],
        suitIndex: suit,
        visorTint: (['sky', 'gold', 'rose', 'mint', 'violet'] as const)[bi % 5],
        badgeStyle: 'outline',
        hat: 'auto',
        cardStyle: (['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit'] as const)[bi % 6],
        role: 'CREW',
        subRole: 'STANDARD',
        isBot: true,
        isLocal: false,
        connected: true,
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        lastDirX: 1,
        lastDirY: 0,
        facingX: sp.x <= EMERGENCY_POS.x ? 1 : -1,
        facingY: 0,
        walkPhase: 0,
        breathPhase: 0,
        alive: true,
        ejected: false,
        inVentId: null,
        ventStayTimer: 0,
        eliminateCooldown: 0,
        ventCooldown: 0,
        morphCooldown: 0,
        morphTimer: 0,
        disguisePlayerId: null,
        emergenciesLeft: this.prefs.settings.emergencyMeetings,
        medicScanUsed: false,
        tasks: [],
        stepTimer: 0,
        flashTimer: 0,
        visualTaskTimer: 0,
        lungeTimer: 0,
        lungeDirX: 0,
        lungeDirY: 0,
        trailTimer: 0,
      });
      bi++;
    }
    this.engine.players = nextPlayers;
  }

  private appendF4TLobbyChat(fromF4tId: string, text: string): void {
    const clean = text.trim().slice(0, 100);
    if (!clean) return;
    const sender = this.engine.players.find((p) => p.f4tId === fromF4tId);
    this.lobbyMessages.push({
      id: `lc-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      senderName: sender?.name ?? 'Crew',
      f4tId: fromF4tId || undefined,
      suitIndex: sender?.suitIndex ?? 0,
      text: clean,
    });
    if (this.lobbyMessages.length > 30) this.lobbyMessages.shift();
    this.renderCurrentLobby();
    this.broadcastF4TSnapshot();
  }

  private maybeBroadcastF4TPositions(): void {
    const now = performance.now();
    if (now - this.lastF4TPosBroadcastAt < 95) return;
    this.lastF4TPosBroadcastAt = now;
    this.f4t.broadcastUdp({
      t: 'f4t_pos',
      p: this.engine.players.map((p) => {
        const hidden = Boolean(p.inVentId);
        return [
          p.id,
          hidden ? -999 : Math.round(p.x),
          hidden ? -999 : Math.round(p.y),
          hidden ? 0 : Math.round(p.vx),
          hidden ? 0 : Math.round(p.vy),
          p.facingX >= 0 ? 1 : -1,
        ];
      }),
    });
  }

  private broadcastF4TSnapshot(): void {
    if (!this.f4t.active || !this.f4t.isHost) return;
    const revealAll = this.fsm.phase === 'RESULTS';
    const anonVotes = this.engine.settings.anonymousVotes;
    const nowPerf = performance.now();
    const nowWall = Date.now();
    for (const pt of this.f4t.participants) {
      if (pt.id === this.f4t.me?.id) continue;
      const viewer = this.engine.players.find((p) => p.f4tId === pt.id);
      const viewerIsImp = viewer?.role === 'IMPOSTOR';
      const viewerAlive = Boolean(viewer?.alive);

      let safeMeeting = null;
      if (this.engine.meeting) {
        const filteredMessages = viewerAlive
          ? this.engine.meeting.messages.filter((m) => m.channel !== 'ghost')
          : this.engine.meeting.messages;
        let safeVotes = this.engine.meeting.votes;
        if (anonVotes && !revealAll) {
          safeVotes = {};
          if (this.fsm.phase === 'VOTE_REVEAL' || this.fsm.phase === 'EJECTION') {
            Object.values(this.engine.meeting.votes)
              .sort()
              .forEach((t, idx) => {
                safeVotes[`anon-${idx}`] = t;
              });
          } else {
            const viewerId = viewer?.id ?? '';
            for (const [vid, tid] of Object.entries(this.engine.meeting.votes)) {
              safeVotes[vid] = vid === viewerId ? tid : 'VOTED';
            }
          }
        }
        safeMeeting = {
          ...this.engine.meeting,
          votes: safeVotes,
          messages: filteredMessages.map((m) => ({
            ...m,
            timestamp: m.timestamp > 1e11 ? m.timestamp : nowWall - Math.max(0, nowPerf - m.timestamp),
          })),
          phaseEndsAt: nowWall + Math.max(0, this.engine.meeting.phaseEndsAt - nowPerf),
        };
      }

      let safeEjection = this.engine.ejection;
      if (this.engine.ejection && anonVotes && this.engine.ejection.votesSnapshot) {
        const anonSnap: Record<string, string> = {};
        Object.values(this.engine.ejection.votesSnapshot)
          .sort()
          .forEach((t, idx) => {
            anonSnap[`anon-${idx}`] = t;
          });
        safeEjection = { ...this.engine.ejection, votesSnapshot: anonSnap };
      }

      const snap = {
        code: 'FREE4TALK',
        hostId: `f4t-${this.f4t.hostId ?? ''}`,
        matchId: this.engine.matchStartTime,
        phase: this.fsm.phase,
        settings: this.engine.settings,
        players: this.engine.players.map((p) => {
          const isSelf = p.f4tId === pt.id;
          const canSeeRole = revealAll || isSelf || (viewerIsImp && p.role === 'IMPOSTOR');
          const canSeeVent = revealAll || isSelf || (viewerIsImp && p.role === 'IMPOSTOR');
          const canSeeDisguiseId = revealAll || isSelf || (viewerIsImp && p.role === 'IMPOSTOR');
          let disguiseLook = null;
          if (p.disguisePlayerId && !canSeeDisguiseId) {
            const target = this.engine.players.find((o) => o.id === p.disguisePlayerId);
            if (target) {
              disguiseLook = {
                name: target.name,
                f4tId: target.f4tId,
                suitIndex: target.suitIndex,
                visorTint: target.visorTint,
                badgeStyle: target.badgeStyle,
                hat: target.hat,
              };
            }
          }
          const hiddenInVent = Boolean(p.inVentId && !canSeeVent);
          return {
            id: p.id,
            f4tId: p.f4tId,
            name: p.name,
            suitIndex: p.suitIndex,
            visorTint: p.visorTint,
            badgeStyle: p.badgeStyle,
            hat: p.hat,
            cardStyle: p.cardStyle,
            isBot: p.isBot,
            connected: p.connected,
            x: hiddenInVent ? -999 : Math.round(p.x),
            y: hiddenInVent ? -999 : Math.round(p.y),
            vx: hiddenInVent ? 0 : Math.round(p.vx),
            vy: hiddenInVent ? 0 : Math.round(p.vy),
            facingX: p.facingX,
            facingY: p.facingY,
            alive: p.alive,
            ejected: p.ejected,
            inVentId: canSeeVent ? p.inVentId : null,
            disguisePlayerId: canSeeDisguiseId ? p.disguisePlayerId : null,
            disguiseLook,
            eliminateCooldown: isSelf ? Math.max(0, p.eliminateCooldown) : undefined,
            ventCooldown: isSelf ? Math.max(0, p.ventCooldown) : undefined,
            ventStayTimer: isSelf ? Math.max(0, p.ventStayTimer) : undefined,
            morphCooldown: isSelf ? Math.max(0, p.morphCooldown) : undefined,
            morphTimer: isSelf ? Math.max(0, p.morphTimer) : undefined,
            emergenciesLeft: p.emergenciesLeft,
            medicScanUsed: isSelf || revealAll ? Boolean(p.medicScanUsed) : undefined,
            role: canSeeRole ? p.role : undefined,
            subRole: isSelf || revealAll ? p.subRole : undefined,
            tasks: isSelf ? p.tasks : undefined,
            tasksDone: p.tasks.filter((t) => t.completed).length,
            tasksTotal: p.tasks.length,
          };
        }),
        bodies: this.engine.bodies.map((b) => ({
          ...b,
          spawnTime: nowWall - Math.max(0, nowPerf - b.spawnTime),
        })),
        noiseAlert: this.engine.noiseAlert
          ? { ...this.engine.noiseAlert, until: nowWall + Math.max(0, this.engine.noiseAlert.until - nowPerf) }
          : null,
        sabotage: this.engine.sabotage
          ? {
              ...this.engine.sabotage,
              deadline:
                this.engine.sabotage.deadline !== null
                  ? nowWall + Math.max(0, this.engine.sabotage.deadline - nowPerf)
                  : null,
            }
          : null,
        sabotageCooldown: this.engine.sabotageCooldown,
        doorCooldown: this.engine.doorCooldown,
        doorsClosedUntil: (() => {
          let maxClose = 0;
          for (const d of this.engine.doors) {
            if (d.closed && d.closesAt > maxClose) maxClose = d.closesAt;
          }
          return maxClose > nowPerf ? nowWall + (maxClose - nowPerf) : 0;
        })(),
        camWatchingCount: this.f4tCamViewers.size,
        tasksDone: this.engine.getTaskProgress().done,
        tasksTotal: this.engine.getTaskProgress().total,
        meeting: safeMeeting,
        ejection: safeEjection,
        result: this.engine.result,
        lobbyMessages: this.lobbyMessages,
        serverTime: nowWall,
      };
      this.f4t.sendTcp(pt.id, { t: 'f4t_snap', snap });
    }
  }

  private handleF4TMessage(from: string, raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const type = String(msg.t || '');

    if (this.f4t.isHost) {
      const sender = this.engine.players.find((p) => p.f4tId === from);
      const applyValidatedProfile = (p: Player, data: Record<string, unknown>) => {
        if (typeof data.suitIndex === 'number' && Number.isFinite(data.suitIndex)) {
          const nextSuit = Math.max(0, Math.min(9, Math.floor(data.suitIndex)));
          if (!this.engine.players.some((o) => o.id !== p.id && o.suitIndex === nextSuit)) {
            p.suitIndex = nextSuit;
            p.name = SUIT_PALETTES[nextSuit]?.name ?? p.name;
          }
        }
        if (typeof data.visorTint === 'string' && VALID_VISORS.has(data.visorTint as VisorTint)) {
          p.visorTint = data.visorTint as VisorTint;
        }
        if (typeof data.badgeStyle === 'string' && VALID_BADGES.has(data.badgeStyle as BadgeStyle)) {
          p.badgeStyle = data.badgeStyle as BadgeStyle;
        }
        if (typeof data.hat === 'string' && VALID_HATS.has(data.hat as HatId)) {
          p.hat = data.hat as HatId;
        }
        if (typeof data.cardStyle === 'string' && VALID_CARDS.has(data.cardStyle as CardStyle)) {
          p.cardStyle = data.cardStyle as CardStyle;
        }
      };

      if (type === 'f4t_join_req') {
        if (sender) applyValidatedProfile(sender, msg);
        this.renderCurrentLobby();
        this.broadcastF4TSnapshot();
      } else if (type === 'f4t_move' && sender && !sender.inVentId && (this.fsm.phase === 'LOBBY' || this.fsm.phase === 'PLAYING')) {
        const now = performance.now();
        const prevAt = this.f4tMoveAt.get(from) ?? now - 120;
        const dtSec = Math.min(0.6, Math.max(0.05, (now - prevAt) / 1000));
        this.f4tMoveAt.set(from, now);
        const rawX = Math.max(80, Math.min(WORLD_W - 80, Number(msg.x)));
        const rawY = Math.max(60, Math.min(WORLD_H - 60, Number(msg.y)));
        if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
          const maxStep = 240 * Math.max(0.8, this.engine.settings.speedMultiplier) * dtSec + 28;
          const dist = Math.hypot(rawX - sender.x, rawY - sender.y);
          const scale = dist > maxStep ? maxStep / dist : 1;
          const tx = sender.x + (rawX - sender.x) * scale;
          const ty = sender.y + (rawY - sender.y) * scale;
          if (!sender.alive) {
            sender.x = tx;
            sender.y = ty;
          } else {
            const steps = Math.max(1, Math.ceil(Math.hypot(tx - sender.x, ty - sender.y) / 16));
            const sx = (tx - sender.x) / steps;
            const sy = (ty - sender.y) / steps;
            for (let i = 0; i < steps; i++) {
              if (isPointWalkable(sender.x + sx, sender.y, PLAYER_RADIUS, this.engine.doors)) sender.x += sx;
              if (isPointWalkable(sender.x, sender.y + sy, PLAYER_RADIUS, this.engine.doors)) sender.y += sy;
            }
          }
        }
        sender.vx = Math.max(-400, Math.min(400, Number(msg.vx) || 0));
        sender.vy = Math.max(-400, Math.min(400, Number(msg.vy) || 0));
        if (Math.abs(sender.vx) > 2) sender.facingX = sender.vx >= 0 ? 1 : -1;
      } else if (type === 'f4t_profile' && sender && this.fsm.phase === 'LOBBY') {
        applyValidatedProfile(sender, msg);
        this.renderCurrentLobby();
        this.broadcastF4TSnapshot();
      } else if (type === 'f4t_lobby_chat' && typeof msg.text === 'string') {
        const lastLobbyAt = this.f4tLobbyChatAt.get(from) ?? 0;
        if (Date.now() - lastLobbyAt < 650) return;
        this.f4tLobbyChatAt.set(from, Date.now());
        this.appendF4TLobbyChat(from, msg.text);
      } else if (type === 'f4t_action' && sender) {
        const act = String(msg.a || '');
        if (act === 'task' && this.fsm.phase === 'PLAYING' && sender.role === 'CREW' && !sender.inVentId && typeof msg.stationId === 'string') {
          const st = TASK_STATIONS.find((s) => s.id === msg.stationId);
          if (st && Math.hypot(st.x - sender.x, st.y - sender.y) <= INTERACT_RADIUS + 100) {
            this.engine.completeTask(sender, msg.stationId);
            const win = this.engine.checkWinCondition();
            if (win) this.enterResults();
          }
        } else if (act === 'elim' && this.fsm.phase === 'PLAYING' && sender.role === 'IMPOSTOR' && sender.alive && !sender.inVentId && typeof msg.targetId === 'string') {
          const vic = this.engine.players.find((p) => p.id === msg.targetId);
          if (vic) this.engine.tryEliminate(sender, vic);
          const win = this.engine.checkWinCondition();
          if (win) this.enterResults();
        } else if (act === 'report' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && typeof msg.bodyId === 'string') {
          const body = this.engine.bodies.find((b) => b.id === msg.bodyId);
          if (body && Math.hypot(body.x - sender.x, body.y - sender.y) <= REPORT_RADIUS + 80) {
            this.beginMeeting(sender.id, 'body', body.id);
          }
        } else if (act === 'scan' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && sender.subRole === 'MEDIC' && !sender.medicScanUsed && typeof msg.bodyId === 'string') {
          const body = this.engine.bodies.find((b) => b.id === msg.bodyId);
          if (body && !body.scanned && Math.hypot(body.x - sender.x, body.y - sender.y) <= REPORT_RADIUS + 80) {
            this.engine.scanBodyAsMedic(sender, body);
          }
        } else if (act === 'emergency' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && !this.engine.sabotage && this.engine.meetingCooldown <= 0 && sender.emergenciesLeft > 0) {
          if (Math.hypot(EMERGENCY_POS.x - sender.x, EMERGENCY_POS.y - sender.y) <= EMERGENCY_RADIUS + 100) {
            this.beginMeeting(sender.id, 'emergency');
          }
        } else if (act === 'sab' && this.fsm.phase === 'PLAYING' && sender.role === 'IMPOSTOR' && typeof msg.kind === 'string' && VALID_SABOTAGES.has(msg.kind as SabotageKind)) {
          this.engine.triggerSabotage(msg.kind as SabotageKind);
        } else if (act === 'fix' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && this.engine.sabotage) {
          const isNodeB = msg.node === 'B' && this.engine.sabotage.fixBX !== undefined && this.engine.sabotage.fixBY !== undefined;
          const fx = isNodeB ? this.engine.sabotage.fixBX! : this.engine.sabotage.fixX;
          const fy = isNodeB ? this.engine.sabotage.fixBY! : this.engine.sabotage.fixY;
          if (Math.hypot(sender.x - fx, sender.y - fy) <= INTERACT_RADIUS + 110) {
            this.engine.fixSabotageNode(isNodeB ? 'B' : 'A');
          }
        } else if (act === 'vent' && this.fsm.phase === 'PLAYING' && sender.alive && (sender.role === 'IMPOSTOR' || sender.subRole === 'ENGINEER')) {
          const nextVentId = typeof msg.ventId === 'string' ? msg.ventId : null;
          if (!nextVentId && sender.inVentId) {
            this.engine.toggleVent(sender, sender.inVentId);
          } else if (nextVentId && !sender.inVentId) {
            const v = getVentById(nextVentId) ?? VENTS.find((vv) => vv.id === nextVentId);
            if (v && Math.hypot(v.x - sender.x, v.y - sender.y) <= 130) {
              this.engine.toggleVent(sender, nextVentId);
            }
          } else if (nextVentId && sender.inVentId) {
            this.engine.travelVent(sender, nextVentId);
          }
        } else if (act === 'morph' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && sender.role === 'IMPOSTOR' && sender.subRole === 'SHAPESHIFTER') {
          const tid = typeof msg.targetId === 'string' ? msg.targetId : null;
          this.engine.morphInto(sender, tid);
        } else if (act === 'vote' && this.fsm.phase === 'VOTING' && sender.alive && typeof msg.targetId === 'string') {
          this.engine.castVote(sender.id, msg.targetId);
          if (this.engine.allAliveHaveVoted()) this.enterVoteReveal();
        } else if (act === 'cams' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId) {
          if (msg.active) this.f4tCamViewers.add(from);
          else this.f4tCamViewers.delete(from);
          this.engine.camWatchingCount = this.f4tCamViewers.size;
        } else if (act === 'chat' && this.engine.meeting && (this.fsm.phase === 'MEETING' || this.fsm.phase === 'VOTING') && typeof msg.text === 'string') {
          const lastAt = this.f4tChatAt.get(from) ?? 0;
          if (Date.now() - lastAt < 650) return;
          this.f4tChatAt.set(from, Date.now());
          const iconId = typeof msg.iconId === 'string' && VALID_ICONS.has(msg.iconId as QuickIconId) ? (msg.iconId as QuickIconId) : undefined;
          this.engine.addChatMessage(sender, msg.text, iconId);
          this.meetingUi.update(
            this.engine,
            this.fsm.phase === 'VOTING',
            false,
            this.prefs.hintsSeen,
            this.isCurrentHost()
          );
        }
        this.broadcastF4TSnapshot();
      }
      return;
    }

    if (from !== this.f4t.hostId) return;
    if (type === 'f4t_pos' && Array.isArray(msg.p)) {
      for (const row of msg.p as Array<[string, number, number, number, number, number]>) {
        const [id, x, y, vx, vy, fx] = row;
        const p = this.engine.players.find((pl) => pl.id === id);
        if (!p || p.isLocal) continue;
        if (x < -500 || y < -500) {
          p.x = x;
          p.y = y;
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        if (p.x < -500 || p.y < -500) {
          p.x = x;
          p.y = y;
        } else {
          p.x += (x - p.x) * 0.5;
          p.y += (y - p.y) * 0.5;
        }
        p.vx = vx;
        p.vy = vy;
        p.facingX = fx;
      }
    } else if (type === 'f4t_snap' && msg.snap) {
      const snap = msg.snap as NetRoomSnapshot;
      if (snap.lobbyMessages) this.lobbyMessages = snap.lobbyMessages;
      this.applyServerSnapshot(snap);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    this.f4t.dispose();
    this.net.disconnect();
    this.disposer.dispose();
    this.fsm.clearListeners();
    this.audio.dispose();
    this.taskModal.destroy();
    this.consoles.destroy();
    this.minimap.destroy();
    this.meetingUi.destroy();
    this.hud.destroy();
    this.floatingNames.destroy();
    this.menus.destroy();
    this.toastEl.remove();
    delete (window as unknown as { __STARCREW_STATE__?: unknown }).__STARCREW_STATE__;
  }
}
