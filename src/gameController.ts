import { SoundEngine } from './core/audio';
import { Disposer } from './core/disposer';
import { GameFSM } from './core/fsm';
import { FixedLoop } from './core/loop';
import { EffectsPool } from './core/pools';
import { getDefaultStats, loadPrefs, loadStats, savePrefs, saveStats } from './core/storage';
import { canPersistRoomRewards, isHatUnlocked, loadRoomRewards, recordRoomWin, RoomRewards } from './core/rewards';
import { BotAIController } from './game/ai';
import { GameEngine } from './game/engine';
import { hasLineOfSight } from './game/lighting';
import { EMERGENCY_POS, EMERGENCY_RADIUS, INTERACT_RADIUS, PLAYER_RADIUS, REPORT_RADIUS, SPAWN_POINTS, TASK_STATIONS, VENTS, WORLD_H, WORLD_W, getRoomAt, getVentById, isPointWalkable } from './game/mapData';
import { GameRenderer } from './game/renderer';
import { MultiplayerClient } from './net/client';
import { F4TParticipant, Free4TalkBridge, profileIframeHtml } from './net/free4talk';
import { ActionAvailability, ActiveSabotage, BadgeStyle, CareerStats, CardStyle, DownedBody, EjectionState, GameSettings, HatId, MatchResult, MeetingState, NetRoomSnapshot, Player, QuickIconId, SUIT_PALETTES, SabotageKind, SavedPrefs, ScreenMode, VisorTint } from './types';
import { FloatingNamesOverlay } from './ui/floatingNames';
import { HudOverlay } from './ui/hud';
import { MeetingOverlay } from './ui/meeting';
import { MenusOverlay } from './ui/menus';
import { MinimapOverlay } from './ui/minimap';
import { StationConsolesOverlay } from './ui/stations';
import { TaskModal } from './ui/tasks/taskModal';

const VALID_VISORS = new Set<VisorTint>(['sky', 'gold', 'rose', 'mint', 'violet']);
const VALID_BADGES = new Set<BadgeStyle>(['solid', 'outline', 'glow']);
const VALID_HATS = new Set<HatId>(['auto', 'none', 'antenna', 'crown', 'sprout', 'cap', 'halo', 'beanie', 'star', 'orbit', 'captain']);
const VALID_CARDS = new Set<CardStyle>(['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit']);
const VALID_ICONS = new Set<QuickIconId>(['question', 'check', 'cross', 'alert', 'eye', 'shield', 'arrow', 'bolt', 'search', 'heart']);
const VALID_SABOTAGES = new Set<SabotageKind>(['lights', 'reactor', 'comms', 'doors']);

const ROLE_REVEAL_MS = 3200;
const MEETING_BANNER_MS = 1600;
const VOTE_REVEAL_MS = 2500;
const EJECTION_MS = 4200;
const RESULTS_AUTO_RESET_MS = 20000;
const F4T_HOST_BACKUP_KEY = 'amongv_f4t_host_backup_v1';
const F4T_HOST_BACKUP_MAX_AGE_MS = 90000;
const F4T_HOST_GRACE_MS = 15000;

export class GameController {
  private disposer = new Disposer();
  private fsm = new GameFSM();
  private effects = new EffectsPool();
  private audio = new SoundEngine();
  private ai = new BotAIController();
  private prefs: SavedPrefs;
  private stats: CareerStats;
  private rewards: RoomRewards;
  private rewardsSaved = true;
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
  private hostGraceTimerId: number | null = null;
  private f4tPaused = false;
  private f4tPauseHostId: string | null = null;
  private readonly f4tPauseEl: HTMLDivElement;
  private localCamOpen = false;
  private prevSabotageId: string | null = null;
  private prevNoiseAlertUntil = 0;
  private prevDoorsClosed = false;
  private ghostFollowId: string | null = null;
  private pinnedTaskId: string | null = null;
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
  private lastSentMoving = false;
  private remoteTargets = new Map<string, { x: number; y: number; vx: number; vy: number; lastAt: number }>();
  private onlineIsHost = true;
  private onlineHostId: string | null = null;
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
    this.rewards = loadRoomRewards();
    this.rewardsSaved = canPersistRoomRewards();
    if (!isHatUnlocked(this.prefs.hat, this.rewards)) this.prefs.hat = 'auto';
    this.audio.configure(this.prefs.sfxEnabled, this.prefs.musicEnabled, this.prefs.hapticsEnabled, this.prefs.masterVolume);

    this.engine = new GameEngine(this.prefs.settings, this.effects, {
      onEliminate: (killer, victim) => {
        this.ai.recordElimination(killer, victim, this.engine);
        if (killer.isLocal || victim.isLocal) this.audio.playEliminate(victim.isLocal);
        if (victim.isLocal) {
          this.taskModal.close(false);
          this.consoles.close();
          const disguisedTarget = killer.disguisePlayerId
            ? this.engine.players.find((o) => o.id === killer.disguisePlayerId)
            : undefined;
          const killerLook = disguisedTarget ?? killer.disguiseLook ?? killer;
          this.menus.showKillCutIn(victim, {
            suitIndex: killerLook.suitIndex,
            visorTint: killerLook.visorTint,
            hat: killerLook.hat,
          });
        }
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
        this.menus.hideKillCutIn();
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
      onVent: (player, _ventId, visible) => {
        if (player.isLocal) this.audio.playVent();
        if (visible) this.ai.recordVentSighting(player, this.engine);
      },
      onStep: () => this.audio.playStep(),
      onWin: (res) => {
        if (this.engine.localPlayer?.inMatch === false) return;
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
    this.f4tPauseEl = document.createElement('div');
    this.f4tPauseEl.className = 'f4t-pause-overlay hidden';
    this.f4tPauseEl.setAttribute('role', 'status');
    this.f4tPauseEl.setAttribute('aria-live', 'assertive');
    this.f4tPauseEl.innerHTML = '<div><strong>HOST DISCONNECTED</strong><span>Waiting for the host to reconnect.<br>If they don\u2019t return, the room goes back to the lobby.</span></div>';
    uiRoot.appendChild(this.f4tPauseEl);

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
        if (!this.f4t.active && this.screen !== 'MENU') {
          this.resetToMenu();
        }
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
      onOpenHowTo: () => this.menus.openHowToModal(),
      onOpenViewers: () =>
        this.menus.openViewersModal(
          this.engine.players,
          this.isCurrentHost(),
          this.screen === 'LOBBY',
          this.engine.camWatchingCount,
          this.ghostFollowId
        ),
      onToggleMute: () => this.toggleMute(),
      onCycleGhostFollow: () => this.cycleGhostFollow(),
      onSelectTask: (stationId) => {
        if (!stationId) {
          this.pinnedTaskId = null;
        } else {
          this.pinnedTaskId = this.pinnedTaskId === stationId ? null : stationId;
        }
        this.lastHudUpdate = 0;
      },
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
        if (patch.hat && !isHatUnlocked(patch.hat, this.rewards)) return;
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
            if (!this.engine.settings.enableCameras && this.consoles.isSecurityOpen) {
              this.consoles.close();
            }
            if (!this.engine.settings.enableCameras) {
              this.f4tCamViewers.clear();
              this.engine.camWatchingCount = 0;
            }
            this.engine.ensureSeats();
            this.syncF4TRoster(this.f4t.participants);
            this.broadcastF4TSnapshot();
          }
        } else if (this.net.connected) {
          if (this.onlineIsHost) this.net.sendUpdateSettings(this.prefs.settings);
        } else {
          this.engine.settings = { ...this.prefs.settings };
          this.engine.ensureSeats();
          if (patch.playerCount !== undefined) {
            this.syncRoster();
          }
        }
        this.renderCurrentLobby();
      },
      onKickPlayer: (targetId) => {
        if (this.net.connected && this.onlineIsHost) {
          this.net.sendKickPlayer(targetId);
        }
      },
      onKickOut: (targetId) => this.handleKickOut(targetId),
      onKickIn: (targetId) => this.handleKickIn(targetId),
      onSwitchSeat: (fromId, toSeat) => this.handleSwitchSeat(fromId, toSeat),
      onToggleJoinNext: (queued) => this.handleToggleJoinNext(queued),
      onFollowPlayer: (targetId) => {
        const local = this.engine.localPlayer;
        if (!local || (local.alive && local.inMatch !== false) || this.fsm.phase !== 'PLAYING') return;
        this.ghostFollowId = targetId;
        const target = targetId ? this.engine.players.find((p) => p.id === targetId && p.alive) : null;
        if (target?.f4tId) {
          this.showF4TPlayerToast('Following ', target.f4tId, '', 'info');
        } else {
          this.showToast(target ? `Following ${target.name}` : 'Free camera', 'info');
        }
      },
      onOpenViewers: () =>
        this.menus.openViewersModal(
          this.engine.players,
          this.isCurrentHost(),
          this.screen === 'LOBBY',
          this.engine.camWatchingCount,
          this.ghostFollowId
        ),
      onLobbyChat: (text) => {
        if (this.f4t.active) {
          this.sendF4TLobbyChat(text);
          return;
        }
        if (this.net.connected) this.net.sendLobbyChat(text);
      },
      onCopyRoomCode: (code) => {
        if (!navigator.clipboard?.writeText) {
          this.showToast(`Copy unavailable. Room code: ${code}`, 'info');
          return;
        }
        navigator.clipboard.writeText(code).then(
          () => this.showToast(`Room code ${code} copied.`, 'ok'),
          () => this.showToast(`Copy unavailable. Room code: ${code}`, 'info')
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
        if (this.f4t.isHost && this.tryRestoreF4THostBackup(participants)) {
          this.showToast('Match restored after reconnect.', 'ok');
          this.broadcastF4TSnapshot();
          return;
        }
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
        if (this.f4tPaused && !this.f4t.isHost && this.f4t.hostId !== this.f4tPauseHostId) {
          this.setF4TPaused(false);
        }
        // If previous host returned within the grace period, cancel forced lobby reset
        if (!this.f4t.isHost && this.hostGraceTimerId !== null) {
          this.clearHostGraceTimer();
          this.setF4TPaused(false);
          this.showToast('Host reconnected. Resuming match.', 'ok');
        }
        const promotedMidMatch = this.f4t.isHost && !this.wasF4THost && this.fsm.phase !== 'LOBBY';
        this.wasF4THost = this.f4t.isHost;
        if (promotedMidMatch) {
          this.clearHostGraceTimer();
          this.setF4TPaused(true, this.f4t.me?.id ?? null);
          this.f4t.broadcastTcp({ t: 'f4t_pause' });
          this.showToast('Host disconnected. Waiting 15s to reconnect...', 'warn');
          this.hostGraceTimerId = this.disposer.setTimeout(() => {
            this.hostGraceTimerId = null;
            this.setF4TPaused(false);
            if (!this.f4t.isHost || this.fsm.phase === 'LOBBY') return;
            this.clearF4THostBackup();
            this.showToast('Host did not return. Returning to lobby.', 'warn');
            this.fsm.transition('RESET', { force: true });
            this.ai.reset();
            this.syncF4TRoster(this.f4t.participants);
            this.setScreen('LOBBY');
            this.fsm.transition('LOBBY', { force: true });
            this.broadcastF4TSnapshot();
          }, F4T_HOST_GRACE_MS);
          return;
        }
        if (this.f4tPaused) return;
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
      position: this.engine.localPlayer ? { x: this.engine.localPlayer.x, y: this.engine.localPlayer.y } : null,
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
      if (this.f4t.active && this.f4t.isHost && this.fsm.phase !== 'LOBBY') {
        this.saveF4THostBackup();
      }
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
      if (this.screen === 'GAME') this.hud.closePopovers();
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
      this.menus.hasOpenModal()
    );
  }

  private setupFsmListeners(): void {
    this.fsm.subscribe((next) => {
      if (next !== 'PLAYING' && next !== 'LOBBY') {
        this.clearFloatingDrag();
      }
      if (next === 'LOBBY') {
        this.clearHostGraceTimer();
        this.setF4TPaused(false);
        this.clearF4THostBackup();
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.meetingUi.show(false);
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.f4tCamViewers.clear();
        this.engine.camWatchingCount = 0;
        this.ghostFollowId = null;
        this.pinnedTaskId = null;
        this.minimap.toggle(false);
        this.hud.show(false);
      } else if (next === 'ROLE_REVEAL') {
        this.pinnedTaskId = null;
        this.engine.meetingTaskRatio = 0;
        this.hud.show(false);
        this.meetingUi.show(false);
        this.menus.hideEjectionCaption();
        const local = this.engine.localPlayer;
        if (local) {
          const allies =
            local.role === 'IMPOSTOR'
              ? this.engine.players.filter((p) => p.role === 'IMPOSTOR' && !p.isLocal)
              : [];
          this.menus.showRoleReveal(local.role, local.subRole, allies, local.suitIndex, local.visorTint, local.hat);
          this.renderer.snapCamera(local.x, local.y);
        }
      } else if (next === 'PLAYING') {
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.meetingUi.show(false);
        this.hud.show(true);
      } else if (next === 'MEETING_BANNER') {
        const isRemoteGuest = this.net.connected || (this.f4t.active && !this.f4t.isHost);
        if (isRemoteGuest) {
          this.audio.playMeetingStinger();
          this.engine.meetingTaskRatio = this.engine.getTaskProgress().ratio;
        }
        this.hud.show(false);
        this.taskModal.close(false);
        this.consoles.close();
        this.setLocalCameraWatching(false);
        this.minimap.toggle(false);
        const m = this.engine.meeting;
        if (m) {
          const caller = this.engine.players.find((p) => p.id === m.callerId);
          const victim = m.reason === 'body'
            ? (m.bodyF4tId
                ? this.engine.players.find((p) => p.f4tId === m.bodyF4tId)
                : this.engine.players.find((p) => p.name === m.bodyName))
            : undefined;
          const suit = m.reason === 'body' ? (m.bodySuitIndex ?? 0) : (caller?.suitIndex ?? 0);
          const name = m.reason === 'body' ? (m.bodyName ?? 'Crewmate') : (caller?.name ?? 'Crewmate');
          const f4tId = m.reason === 'body' ? (m.bodyF4tId ?? victim?.f4tId) : (m.callerF4tId ?? caller?.f4tId);
          const tint = m.reason === 'body' ? (victim?.visorTint ?? 'sky') : (caller?.visorTint ?? 'sky');
          this.menus.showMeetingBanner(m.reason, suit, name, tint, (m.reason === 'body' ? victim : caller)?.hat, f4tId);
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
          const localPlayer = this.engine.localPlayer;
          const isSpectator = !localPlayer || localPlayer.inMatch === false;
          const localRole = localPlayer?.role ?? 'CREW';
          const inOnlineRoom = this.f4t.active || this.net.connected;
          let newHats: HatId[] = [];
          let rewardCounted = false;
          if (isRemoteGuest && !isSpectator) {
            this.audio.playVictory(this.engine.result.winner === localRole);
          }
          const rKey = `${this.currentMatchId || this.engine.matchStartTime}-${this.engine.result.reason}-${this.engine.result.durationSec}`;
          if (!isSpectator && rKey !== this.recordedResultKey) {
            this.recordedResultKey = rKey;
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
          if (inOnlineRoom && !isSpectator && this.engine.result.winner === localRole && this.currentMatchId > 0) {
            const recorded = recordRoomWin(this.rewards, `${this.f4t.active ? 'f4t' : 'online'}:${this.currentMatchId}`);
            this.rewards = recorded.rewards;
            if (!recorded.duplicate) this.rewardsSaved = recorded.saved;
            newHats = recorded.unlocked;
            rewardCounted = !recorded.duplicate;
          }
          const autoSec = Number.isFinite(this.fsm.remainingMs)
            ? Math.max(1, Math.ceil(this.fsm.remainingMs / 1000))
            : Math.round(RESULTS_AUTO_RESET_MS / 1000);
          this.menus.showResults(
            this.engine.result,
            this.engine.players,
            localRole,
            this.isCurrentHost(),
            autoSec,
            isSpectator,
            inOnlineRoom && !isSpectator ? { wins: this.rewards.wins, newHats, saved: this.rewardsSaved, counted: rewardCounted } : undefined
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
    this.onlineHostId = snap.hostId;
    if (!this.f4t.active) {
      this.onlineIsHost = snap.hostId === this.net.id;
    }
    const clockOffsetMs = snap.serverTime - Date.now();
    if (snap.matchId) this.currentMatchId = snap.matchId;
    this.engine.settings = { ...snap.settings };
    if (!this.engine.settings.enableCameras && this.consoles.isSecurityOpen) {
      this.consoles.close();
    }
    if (typeof snap.tasksDone === 'number' && typeof snap.tasksTotal === 'number') {
      this.engine.setNetTaskProgress(snap.tasksDone, snap.tasksTotal);
    }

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
          inMatch: rp.inMatch ?? true,
          wantsNextMatch: Boolean(rp.wantsNextMatch),
          seatIndex: rp.seatIndex ?? -1,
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
          visualTaskTimer: rp.visualTaskTimer ?? 0,
          lungeTimer: 0,
          lungeDirX: 0,
          lungeDirY: 0,
          trailTimer: 0,
        } as Player;
        this.engine.players.push(existing);
      } else {
        const rpF4tId = (rp as { f4tId?: string }).f4tId;
        if (rpF4tId) existing.f4tId = rpF4tId;
        existing.name = rp.name;
        existing.suitIndex = rp.suitIndex;
        if (rp.visorTint) existing.visorTint = rp.visorTint;
        if (rp.badgeStyle) existing.badgeStyle = rp.badgeStyle;
        if (rp.hat) existing.hat = rp.hat;
        if (rp.cardStyle) existing.cardStyle = rp.cardStyle;
        existing.isBot = rp.isBot;
        existing.isLocal = isLocal;
        existing.connected = rp.connected;
        if (rp.inMatch !== undefined) existing.inMatch = rp.inMatch;
        if (rp.wantsNextMatch !== undefined) existing.wantsNextMatch = Boolean(rp.wantsNextMatch);
        if (rp.seatIndex !== undefined) existing.seatIndex = rp.seatIndex;
        const wasAlive = existing.alive;
        existing.alive = rp.alive;
        if (isLocal && wasAlive && !rp.alive && !rp.ejected && snap.phase === 'PLAYING') {
          this.audio.playEliminate(true);
          this.taskModal.close(false);
          this.consoles.close();
          const myBody = (snap.bodies ?? []).find((b) => b.playerId === rp.id);
          this.menus.showKillCutIn(existing, myBody?.killerLook);
        }
        existing.ejected = Boolean(rp.ejected);
        existing.inVentId = rp.inVentId;
        existing.disguisePlayerId = rp.disguisePlayerId ?? null;
        existing.disguiseLook = rp.disguiseLook ?? null;
        if (rp.emergenciesLeft !== undefined) existing.emergenciesLeft = rp.emergenciesLeft;
        if (rp.medicScanUsed !== undefined) existing.medicScanUsed = rp.medicScanUsed;
        existing.role = rp.role ?? 'CREW';
        existing.subRole = rp.subRole ?? 'STANDARD';
        if (rp.tasks) existing.tasks = rp.tasks;
        if (rp.tasksDone !== undefined) existing.netTasksDone = rp.tasksDone;
        if (rp.tasksTotal !== undefined) existing.netTasksTotal = rp.tasksTotal;
        if (rp.visualTaskTimer !== undefined) existing.visualTaskTimer = rp.visualTaskTimer;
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
            if (existing.x < -500 || existing.y < -500 || Math.hypot(rp.x - existing.x, rp.y - existing.y) > 220) {
              existing.x = rp.x;
              existing.y = rp.y;
            }
            this.remoteTargets.set(existing.id, {
              x: rp.x,
              y: rp.y,
              vx: rp.vx,
              vy: rp.vy,
              lastAt: performance.now(),
            });
          } else {
            this.remoteTargets.delete(existing.id);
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
      noisemakerUntil:
        b.noisemakerUntil !== undefined
          ? nowPerf + (b.noisemakerUntil - snap.serverTime)
          : undefined,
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
    for (const vent of snap.ventAnimations ?? []) {
      if (vent.remaining > 0) this.engine.ventAnims.set(vent.id, vent.remaining);
    }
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
      if (this.f4t.active) {
        this.mergeLobbyMessages(snap.lobbyMessages);
      } else {
        this.lobbyMessages = snap.lobbyMessages;
      }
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
      const prevPhase = this.fsm.phase;
      if (prevPhase !== snap.phase) {
        const enteringMeeting =
          (snap.phase === 'MEETING_BANNER' || snap.phase === 'MEETING' || snap.phase === 'VOTING') &&
          prevPhase !== 'MEETING_BANNER' &&
          prevPhase !== 'MEETING' &&
          prevPhase !== 'VOTING';
        if (enteringMeeting) {
          this.engine.meetingTaskRatio = this.engine.getTaskProgress().ratio;
        }
        this.fsm.transition(snap.phase, { force: true });
      }
    }
  }

  private startMatch(broadcastNet = true): void {
    const seatedCount = this.engine.players.filter((p) => p.inMatch !== false).length;
    if (this.engine.settings.botBackfill === false && seatedCount < 3) {
      this.showToast('Need at least 3 seated players to start.', 'warn');
      return;
    }
    this.ai.reset();
    this.keys.clear();
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        this.syncF4TRoster(this.f4t.participants, true);
        this.engine.seatQueuedSpectators();
        const syncedSeated = this.engine.players.filter((p) => p.inMatch !== false).length;
        if (this.engine.settings.botBackfill === false && syncedSeated < 3) {
          this.showToast('Need at least 3 seated players to start.', 'warn');
          return;
        }
        this.engine.startMatch();
        this.currentMatchId = Date.now();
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
        this.engine.seatQueuedSpectators();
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
    this.remoteTargets.clear();
    this.fsm.transition('RESET', { force: true });
    this.ai.reset();
    this.syncRoster();
    this.menus.hideBanner();
    this.menus.hideEjectionCaption();
    this.setScreen('MENU');
    this.fsm.transition('LOBBY', { force: true });
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.f4tPaused) { e.preventDefault(); return; }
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
    if (e.repeat) return;

    if (e.code === 'KeyU') {
      this.toggleMute();
      return;
    }

    if (e.code === 'KeyM') {
      if (!this.taskModal.isOpen && !this.consoles.isOpen && !this.menus.hasOpenModal()) {
        this.toggleMap();
      }
      return;
    }

    if (this.hasOpenModal()) return;

    if (e.code === 'Space' || e.code === 'KeyE') {
      e.preventDefault();
      this.triggerUse();
    } else if (e.code === 'KeyR') this.triggerReport();
    else if (e.code === 'KeyQ') this.triggerEliminate();
    else if (e.code === 'KeyV') this.triggerVent();
    else if (e.code === 'KeyG') this.hud.toggleSabotageMenu();
    else if (e.code === 'KeyF') this.triggerMedicScan();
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
    if (this.f4tPaused) return;
    this.fsm.checkTimeout(performance.now());

    const isRemoteGuest = this.net.connected || (this.f4t.active && !this.f4t.isHost);
    if (this.screen === 'LOBBY') {
      this.updateLocalInput(dt);
      if (isRemoteGuest) this.interpolateRemotePlayers(dt);
      if (this.f4t.active && this.f4t.isHost) {
        this.animateRemoteWalkPhases(dt);
        this.maybeBroadcastF4TPositions();
      }
      return;
    }
    if (this.screen !== 'GAME') return;

    const phase = this.fsm.phase;
    if (phase === 'PLAYING') {
      const blockedByUi = this.hasOpenModal();
      if (!blockedByUi) {
        this.updateLocalInput(dt);
      } else {
        const local = this.engine.localPlayer;
        if (local) {
          local.vx = 0;
          local.vy = 0;
          if (this.lastSentMoving) {
            this.lastSentMoving = false;
            this.lastNetMoveAt = performance.now();
            if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
              this.f4t.sendUdp(this.f4t.hostId, { t: 'f4t_move', x: Math.round(local.x), y: Math.round(local.y), vx: 0, vy: 0 });
            } else if (this.net.connected) {
              this.net.sendMove(local.x, local.y, 0, 0);
            }
          }
        }
      }

      if (!isRemoteGuest) {
        this.ai.updatePlaying(this.engine, dt, (reporter, bodyId) => {
          const body = this.engine.bodies.find((b) => b.id === bodyId);
          if (body) this.beginMeeting(reporter.id, 'body', body.id);
        });
        if (this.f4t.active && this.f4t.isHost) {
          this.animateRemoteWalkPhases(dt);
        }
      } else {
        this.interpolateRemotePlayers(dt);
      }

      const win = this.engine.tickPlaying(dt, this.consoles.isOpen);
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

    const isMoving = Math.hypot(local.vx, local.vy) > 4;
    const justStopped = this.lastSentMoving && !isMoving;
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      const now = performance.now();
      if (justStopped || (isMoving && now - this.lastNetMoveAt >= 50) || now - this.lastNetMoveAt >= 260) {
        this.lastNetMoveAt = now;
        this.lastSentMoving = isMoving;
        this.f4t.sendUdp(this.f4t.hostId, { t: 'f4t_move', x: Math.round(local.x), y: Math.round(local.y), vx: Math.round(local.vx), vy: Math.round(local.vy) });
      }
    } else if (this.net.connected) {
      const now = performance.now();
      if (justStopped || (isMoving && now - this.lastNetMoveAt >= 50) || now - this.lastNetMoveAt >= 260) {
        this.lastNetMoveAt = now;
        this.lastSentMoving = isMoving;
        this.net.sendMove(local.x, local.y, local.vx, local.vy);
      }
    }
  }

  /** Keeps remote guest stride/breathing smooth at 60fps on the Free4Talk host screen. */
  private animateRemoteWalkPhases(dt: number): void {
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.isLocal || p.isBot || p.inVentId) continue;
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > 12) {
        p.walkPhase += dt * (8 + Math.min(6, speed / 45));
      } else {
        p.walkPhase = 0;
        p.breathPhase += dt * 2.6;
      }
    }
  }

  /** Smooth 60fps remote player interpolation with bounded dead-reckoning to remove network stutter. */
  private interpolateRemotePlayers(dt: number): void {
    const now = performance.now();
    const alpha = 1 - Math.exp(-15 * dt);
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.isLocal || p.inVentId) continue;
      const target = this.remoteTargets.get(p.id);
      if (target) {
        const ageSec = Math.min(0.14, Math.max(0, (now - target.lastAt) / 1000));
        const predX = target.x + target.vx * ageSec;
        const predY = target.y + target.vy * ageSec;
        const dx = predX - p.x;
        const dy = predY - p.y;
        if (Math.hypot(dx, dy) > 220) {
          p.x = target.x;
          p.y = target.y;
        } else {
          p.x += dx * alpha;
          p.y += dy * alpha;
        }
      }
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > 12) {
        p.walkPhase += dt * (8 + Math.min(6, speed / 45));
      } else {
        p.walkPhase = 0;
        p.breathPhase += dt * 2.6;
      }
    }
  }

  private render(nowMs: number): void {
    const ejectProg =
      this.fsm.phase === 'EJECTION'
        ? Math.min(1, Math.max(0, this.fsm.elapsedMs / EJECTION_MS))
        : 0;

    const local = this.engine.localPlayer;
    if (this.pinnedTaskId && (!local || local.role !== 'CREW' || !local.tasks.some((tk) => tk.stationId === this.pinnedTaskId && !tk.completed))) {
      this.pinnedTaskId = null;
    }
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
      followTarget,
      this.pinnedTaskId
    );

    const showFloatingNames =
      (this.screen === 'LOBBY' || (this.screen === 'GAME' && this.fsm.phase === 'PLAYING')) &&
      !this.hasOpenModal();
    this.floatingNames.sync(this.renderer.getFloatingNameLabels(), showFloatingNames);

    if (this.minimap.isOpen) this.minimap.draw(this.engine, nowMs, this.pinnedTaskId);
    if (this.consoles.isOpen) this.consoles.draw(this.engine, this.renderer, nowMs);

    if (this.screen === 'GAME' && this.fsm.phase === 'PLAYING' && nowMs - this.lastHudUpdate > 90) {
      this.lastHudUpdate = nowMs;
      this.hud.update(this.engine, this.engine.localPlayer, this.lastAvail, this.prefs.hintsSeen, followTarget, this.pinnedTaskId);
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
    if (!local || local.inMatch === false) return;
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
      if (t.consoleDef.kind === 'security' && !this.engine.settings.enableCameras) return;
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
      if (target.f4tId) {
        const ageSec = Math.max(0, Math.round((performance.now() - target.spawnTime) / 1000));
        const bucket = ageSec <= 5 ? '0-5s ago' : ageSec <= 15 ? '6-15s ago' : `${ageSec}s ago`;
        this.showF4TPlayerToast('MEDIC SCAN: ', target.f4tId, ` downed ${bucket}.`, 'ok');
      } else {
        this.showToast(`MEDIC SCAN: ${msg}`, 'ok');
      }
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
    this.lastHudUpdate = 0;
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
    this.lastHudUpdate = 0;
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
      this.lastHudUpdate = 0;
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
          this.ai.beginNextRound();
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
    if (this.taskModal.isOpen || this.consoles.isOpen || this.menus.hasOpenModal()) return;
    this.minimap.toggle(!this.minimap.isOpen);
  }

  private setLocalCameraWatching(active: boolean): void {
    if (active && !this.engine.settings.enableCameras) return;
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
    if (target?.f4tId) {
      this.showF4TPlayerToast('Following ', target.f4tId, '', 'info');
    } else {
      this.showToast(target ? `Following ${target.name}` : 'Free camera', 'info');
    }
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

  private showF4TPlayerToast(
    prefix: string,
    f4tId: string,
    suffix: string,
    level: 'info' | 'ok' | 'warn' | 'alert' = 'info'
  ): void {
    this.toastEl.textContent = '';
    if (prefix) this.toastEl.appendChild(document.createTextNode(prefix));
    const holder = document.createElement('span');
    const color = level === 'ok' ? '#052e16' : level === 'warn' ? '#451a03' : '#fde047';
    holder.innerHTML = profileIframeHtml('name', f4tId, {
      width: '96px',
      height: '16px',
      fontSize: '12px',
      fontWeight: '800',
      color,
      textAlign: 'center',
      lineHeight: '16px',
    });
    this.toastEl.appendChild(holder);
    if (suffix) this.toastEl.appendChild(document.createTextNode(suffix));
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
    this.menus.setRoomRewards(this.rewards, this.rewardsSaved);
    const isHost = this.f4t.active ? this.f4t.isHost : this.net.connected ? this.onlineIsHost : true;
    const viewPrefs = isHost ? this.prefs : { ...this.prefs, settings: this.engine.settings };
    const activeHostId = this.f4t.active
      ? (this.f4t.hostId ? `f4t-${this.f4t.hostId}` : null)
      : this.net.connected
        ? this.onlineHostId
        : (this.engine.localPlayer?.id ?? null);
    this.menus.renderLobby(
      viewPrefs,
      this.engine.players,
      this.net.code,
      isHost,
      this.net.pingMs,
      this.lobbyMessages,
      this.f4t.active ? (this.f4t.me?.id ?? null) : null,
      activeHostId
    );
  }

  private handleKickOut(targetId: string): void {
    if (!this.isCurrentHost() || this.screen !== 'LOBBY') return;
    if (this.f4t.active) {
      if (this.engine.kickOutPlayer(targetId)) {
        this.renderCurrentLobby();
        this.broadcastF4TSnapshot();
      }
      return;
    }
    if (this.net.connected) {
      this.net.sendKickOut(targetId);
      return;
    }
    if (this.engine.kickOutPlayer(targetId)) {
      this.renderCurrentLobby();
    }
  }

  private handleToggleJoinNext(queued: boolean): void {
    const local = this.engine.localPlayer;
    if (!local || local.inMatch !== false) return;
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        if (this.engine.setJoinNext(local.id, queued)) {
          this.showToast(queued ? 'Queued for next match.' : 'Removed from queue.', 'ok');
          this.broadcastF4TSnapshot();
        }
      } else if (this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_join_next', queued });
        this.showToast(queued ? 'Queued for next match.' : 'Removed from queue.', 'ok');
      }
      return;
    }
    if (this.net.connected) {
      this.net.sendJoinNext(queued);
      this.showToast(queued ? 'Queued for next match.' : 'Removed from queue.', 'ok');
      return;
    }
    if (this.engine.setJoinNext(local.id, queued)) {
      this.showToast(queued ? 'Queued for next match.' : 'Removed from queue.', 'ok');
    }
  }

  private handleKickIn(targetId: string): void {
    if (!this.isCurrentHost() || this.screen !== 'LOBBY') return;
    if (this.f4t.active) {
      if (this.engine.kickInPlayer(targetId)) {
        this.renderCurrentLobby();
        this.broadcastF4TSnapshot();
      } else {
        this.showToast('No open seats left.', 'warn');
      }
      return;
    }
    if (this.net.connected) {
      this.net.sendKickIn(targetId);
      return;
    }
    if (this.engine.kickInPlayer(targetId)) {
      this.renderCurrentLobby();
    } else {
      this.showToast('No open seats left.', 'warn');
    }
  }

  private handleSwitchSeat(fromId: string, toSeat: number): void {
    if (this.screen !== 'LOBBY') return;
    if (this.f4t.active) {
      if (this.f4t.isHost) {
        if (this.engine.switchSeat(fromId, toSeat)) {
          this.renderCurrentLobby();
          this.broadcastF4TSnapshot();
        }
      } else if (this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_seat', toSeat });
      }
      return;
    }
    if (this.net.connected) {
      this.net.sendSwitchSeat(this.onlineIsHost ? fromId : undefined, toSeat);
      return;
    }
    if (this.engine.switchSeat(fromId, toSeat)) {
      this.renderCurrentLobby();
    }
  }

  private syncF4TRoster(participants: readonly F4TParticipant[], forceFreshRoster = false): void {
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

    const isMidMatch = !forceFreshRoster && this.fsm.phase !== 'LOBBY';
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
        inMatch: prev ? (prev.inMatch ?? true) : !isMidMatch,
        seatIndex: prev ? (prev.seatIndex ?? idx) : (isMidMatch ? -1 : idx),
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
    let activeCount = nextPlayers.filter((p) => p.inMatch !== false).length;
    let bi = 0;
    while (activeCount < targetCount && bi < 10) {
      let suit = 0;
      for (let s = 0; s < SUIT_PALETTES.length; s++) {
        if (!usedSuits.has(s)) { suit = s; break; }
      }
      usedSuits.add(suit);
      const usedSeats = new Set(nextPlayers.filter((p) => p.inMatch !== false && typeof p.seatIndex === 'number').map((p) => p.seatIndex!));
      let seat = 0;
      while (usedSeats.has(seat) && seat < targetCount) seat++;
      const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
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
        inMatch: true,
        seatIndex: seat,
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
      activeCount++;
      bi++;
    }
    this.engine.players = nextPlayers;
    this.engine.ensureSeats();
  }

  private sendF4TLobbyChat(text: string): void {
    const clean = text.trim().slice(0, 100);
    if (!clean) return;
    const myId = this.f4t.me?.id ?? '';
    const sender = this.engine.players.find((p) => p.f4tId === myId);
    const msg = {
      id: `lc-${Date.now()}-${myId.slice(0, 6)}-${Math.floor(Math.random() * 9999)}`,
      senderName: sender?.name ?? 'Crew',
      f4tId: myId || undefined,
      suitIndex: sender?.suitIndex ?? this.prefs.suitIndex,
      text: clean,
    };
    this.appendF4TLobbyChat(msg);
    this.f4t.broadcastTcp({ t: 'f4t_lobby_chat', msg, text: clean });
  }

  private appendF4TLobbyChat(
    entryOrFrom: string | { id: string; senderName: string; f4tId?: string; suitIndex: number; text: string },
    text?: string
  ): void {
    let msg: { id: string; senderName: string; f4tId?: string; suitIndex: number; text: string };
    if (typeof entryOrFrom === 'string') {
      const clean = (text ?? '').trim().slice(0, 100);
      if (!clean) return;
      const sender = this.engine.players.find((p) => p.f4tId === entryOrFrom);
      msg = {
        id: `lc-${Date.now()}-${entryOrFrom.slice(0, 6)}-${Math.floor(Math.random() * 9999)}`,
        senderName: sender?.name ?? 'Crew',
        f4tId: entryOrFrom || undefined,
        suitIndex: sender?.suitIndex ?? 0,
        text: clean,
      };
    } else {
      const clean = entryOrFrom.text.trim().slice(0, 100);
      if (!clean) return;
      msg = { ...entryOrFrom, text: clean };
    }
    if (this.lobbyMessages.some((m) => m.id === msg.id)) return;
    this.lobbyMessages.push(msg);
    if (this.lobbyMessages.length > 30) this.lobbyMessages.shift();
    if (this.screen === 'LOBBY') this.renderCurrentLobby();
  }

  private mergeLobbyMessages(incoming: readonly { id: string; senderName: string; f4tId?: string; text: string; suitIndex: number }[]): void {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const seen = new Set(this.lobbyMessages.map((m) => m.id));
    let changed = false;
    for (const m of incoming) {
      if (!m || typeof m.id !== 'string' || typeof m.text !== 'string' || seen.has(m.id)) continue;
      seen.add(m.id);
      this.lobbyMessages.push(m);
      changed = true;
    }
    if (changed && this.lobbyMessages.length > 30) {
      this.lobbyMessages = this.lobbyMessages.slice(-30);
    }
  }

  private maybeBroadcastF4TPositions(): void {
    const now = performance.now();
    if (now - this.lastF4TPosBroadcastAt < 50) return;
    this.lastF4TPosBroadcastAt = now;
    for (const pt of this.f4t.participants) {
      if (pt.id === this.f4t.me?.id) continue;
      const viewer = this.engine.players.find((p) => p.f4tId === pt.id);
      const viewerIsSpectator = viewer?.inMatch === false;
      const viewerIsImp = !viewerIsSpectator && viewer?.role === 'IMPOSTOR';
      this.f4t.sendUdp(pt.id, {
        t: 'f4t_pos',
        p: this.engine.players.map((p) => {
          const canSeeVent = (p.f4tId === pt.id && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
          const hidden = Boolean(p.inVentId && !canSeeVent);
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
      const viewerIsSpectator = viewer?.inMatch === false;
      const viewerIsImp = !viewerIsSpectator && viewer?.role === 'IMPOSTOR';
      const viewerAlive = Boolean(viewer?.alive);

      let safeMeeting = null;
      if (this.engine.meeting) {
        const filteredMessages = viewerAlive || viewerIsSpectator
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
        matchId: this.currentMatchId || this.engine.matchStartTime,
        phase: this.fsm.phase,
        settings: this.engine.settings,
        players: this.engine.players.map((p) => {
          const isSelf = p.f4tId === pt.id;
          const canSeeRole = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
          const canSeeVent = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
          const canSeeDisguiseId = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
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
            inMatch: p.inMatch !== false,
            wantsNextMatch: Boolean(p.wantsNextMatch),
            seatIndex: typeof p.seatIndex === 'number' ? p.seatIndex : -1,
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
            visualTaskTimer: (() => {
              if (!p.alive || !viewer || p.visualTaskTimer <= 0) return 0;
              if (!viewer.alive || isSelf) return p.visualTaskTimer;
              if (viewer.inVentId || p.inVentId) return 0;
              const vision =
                this.engine.sabotage?.id === 'lights' && viewer.role === 'CREW'
                  ? 195 * this.engine.settings.visionMultiplier
                  : 445 * this.engine.settings.visionMultiplier;
              return Math.hypot(viewer.x - p.x, viewer.y - p.y) <= vision &&
                hasLineOfSight(viewer.x, viewer.y, p.x, p.y, this.engine.doors)
                ? p.visualTaskTimer
                : 0;
            })(),
          };
        }),
        bodies: this.engine.bodies.map((b) => ({
          ...b,
          killerLook: viewer && b.playerId === viewer.id ? b.killerLook : undefined,
          spawnTime: nowWall - Math.max(0, nowPerf - b.spawnTime),
          noisemakerUntil:
            b.noisemakerUntil !== undefined
              ? nowWall + (b.noisemakerUntil - nowPerf)
              : undefined,
        })),
        ventAnimations: [...this.engine.ventAnims.entries()].flatMap(([id, remaining]) => {
          const vent = getVentById(id);
          if (!viewer || !vent || remaining <= 0 || (viewer.alive && viewer.inVentId)) return [];
          const vision =
            this.engine.sabotage?.id === 'lights' && viewer.role === 'CREW'
              ? 195 * this.engine.settings.visionMultiplier
              : 445 * this.engine.settings.visionMultiplier;
          const visible =
            !viewer.alive ||
            (Math.hypot(viewer.x - vent.x, viewer.y - vent.y) <= vision &&
              hasLineOfSight(viewer.x, viewer.y, vent.x, vent.y, this.engine.doors));
          return visible ? [{ id, remaining }] : [];
        }),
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
    this.saveF4THostBackup();
  }

  private clearHostGraceTimer(): void {
    if (this.hostGraceTimerId !== null) {
      this.disposer.clearTimeout(this.hostGraceTimerId);
      this.hostGraceTimerId = null;
    }
  }

  private setF4TPaused(paused: boolean, hostId: string | null = null): void {
    this.f4tPaused = paused;
    this.f4tPauseHostId = paused ? hostId : null;
    this.f4tPauseEl.classList.toggle('hidden', !paused);
    if (paused) {
      this.keys.clear();
      this.clearFloatingDrag();
      this.joyX = 0;
      this.joyY = 0;
    }
  }

  private saveF4THostBackup(): void {
    if (!this.f4t.active || !this.f4t.isHost) return;
    if (this.fsm.phase === 'LOBBY') {
      this.clearF4THostBackup();
      return;
    }
    try {
      const nowPerf = performance.now();
      const nowWall = Date.now();
      const payload = {
        savedAt: nowWall,
        hostF4tId: this.f4t.me?.id ?? '',
        phase: this.fsm.phase,
        matchStartTime: this.engine.matchStartTime,
        rewardMatchId: this.currentMatchId,
        settings: this.engine.settings,
        players: this.engine.players,
        bodies: this.engine.bodies.map((b) => ({
          ...b,
          spawnTime: nowWall - Math.max(0, nowPerf - b.spawnTime),
          noisemakerUntil:
            b.noisemakerUntil !== undefined ? nowWall + (b.noisemakerUntil - nowPerf) : undefined,
        })),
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
        meeting: this.engine.meeting
          ? {
              ...this.engine.meeting,
              messages: this.engine.meeting.messages.map((m) => ({
                ...m,
                timestamp: m.timestamp > 1e11 ? m.timestamp : nowWall - Math.max(0, nowPerf - m.timestamp),
              })),
              phaseEndsAt: nowWall + Math.max(0, this.engine.meeting.phaseEndsAt - nowPerf),
            }
          : null,
        ejection: this.engine.ejection,
        result: this.engine.result,
        lobbyMessages: this.lobbyMessages,
      };
      window.sessionStorage.setItem(F4T_HOST_BACKUP_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or restriction errors
    }
  }

  private clearF4THostBackup(): void {
    try {
      window.sessionStorage.removeItem(F4T_HOST_BACKUP_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private tryRestoreF4THostBackup(participants: readonly F4TParticipant[]): boolean {
    try {
      const raw = window.sessionStorage.getItem(F4T_HOST_BACKUP_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw) as {
        savedAt?: number;
        hostF4tId?: string;
        phase?: string;
        matchStartTime?: number;
        rewardMatchId?: number;
        settings?: GameSettings;
        players?: Player[];
        bodies?: DownedBody[];
        sabotage?: ActiveSabotage | null;
        sabotageCooldown?: number;
        doorCooldown?: number;
        meeting?: MeetingState | null;
        ejection?: EjectionState | null;
        result?: MatchResult | null;
        lobbyMessages?: Array<{ id: string; senderName: string; f4tId?: string; text: string; suitIndex: number }>;
      };
      if (
        !data ||
        typeof data.savedAt !== 'number' ||
        Date.now() - data.savedAt > F4T_HOST_BACKUP_MAX_AGE_MS ||
        !this.f4t.me?.id ||
        data.hostF4tId !== this.f4t.me.id ||
        !Array.isArray(data.players) ||
        data.players.length === 0 ||
        !data.phase ||
        data.phase === 'LOBBY'
      ) {
        this.clearF4THostBackup();
        return false;
      }
      const liveIds = new Set(participants.map((p) => p.id));
      const matched = data.players.some((p) => p.f4tId && liveIds.has(p.f4tId));
      if (!matched) {
        this.clearF4THostBackup();
        return false;
      }
      const nowPerf = performance.now();
      const nowWall = Date.now();
      if (data.settings) this.engine.settings = { ...data.settings };
      if (typeof data.matchStartTime === 'number') this.engine.matchStartTime = data.matchStartTime;
      this.currentMatchId = typeof data.rewardMatchId === 'number' ? data.rewardMatchId : (data.matchStartTime ?? 0);
      this.engine.players = data.players.map((p) => {
        if (!p.f4tId) return { ...p };
        const stillHere = liveIds.has(p.f4tId);
        return {
          ...p,
          isLocal: p.f4tId === this.f4t.me?.id,
          connected: stillHere,
          isBot: !stillHere,
        };
      });
      this.engine.bodies = (data.bodies ?? []).map((b) => ({
        ...b,
        spawnTime: nowPerf - Math.max(0, nowWall - b.spawnTime),
        noisemakerUntil:
          b.noisemakerUntil !== undefined ? nowPerf + (b.noisemakerUntil - nowWall) : undefined,
      }));
      this.engine.sabotage = data.sabotage
        ? {
            ...data.sabotage,
            deadline:
              data.sabotage.deadline !== null
                ? nowPerf + (data.sabotage.deadline - nowWall)
                : null,
          }
        : null;
      this.engine.sabotageCooldown = data.sabotageCooldown ?? 0;
      this.engine.doorCooldown = data.doorCooldown ?? 0;
      this.engine.meeting = data.meeting
        ? {
            ...data.meeting,
            messages: (data.meeting.messages ?? []).map((m) => ({
              ...m,
              timestamp: nowPerf - Math.max(0, nowWall - m.timestamp),
            })),
            phaseEndsAt: nowPerf + Math.max(1000, data.meeting.phaseEndsAt - nowWall),
          }
        : null;
      this.engine.ejection = data.ejection ?? null;
      this.engine.result = data.result ?? null;
      if (Array.isArray(data.lobbyMessages)) this.lobbyMessages = data.lobbyMessages;
      this.setScreen('GAME');
      this.fsm.transition(data.phase as Parameters<typeof this.fsm.transition>[0], { force: true });
      return true;
    } catch {
      this.clearF4THostBackup();
      return false;
    }
  }

  private handleF4TMessage(from: string, raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const type = String(msg.t || '');

    // Handle direct Free4Talk lobby chat for BOTH hosts and guests (zero host bottleneck)
    if (type === 'f4t_lobby_chat') {
      const lastLobbyAt = this.f4tLobbyChatAt.get(from) ?? 0;
      if (Date.now() - lastLobbyAt < 450) return;
      this.f4tLobbyChatAt.set(from, Date.now());
      const rawMsg = msg.msg as { id?: unknown; senderName?: unknown; suitIndex?: unknown; text?: unknown } | undefined;
      if (rawMsg && typeof rawMsg.text === 'string' && typeof rawMsg.id === 'string') {
        const sender = this.engine.players.find((p) => p.f4tId === from);
        this.appendF4TLobbyChat({
          id: rawMsg.id.slice(0, 64),
          senderName: sender?.name ?? (typeof rawMsg.senderName === 'string' ? rawMsg.senderName.slice(0, 18) : 'Crew'),
          f4tId: from,
          suitIndex: sender?.suitIndex ?? (typeof rawMsg.suitIndex === 'number' ? rawMsg.suitIndex : 0),
          text: rawMsg.text,
        });
      } else if (typeof msg.text === 'string') {
        this.appendF4TLobbyChat(from, msg.text);
      }
      return;
    }

    if (this.f4t.isHost) {
      if (this.f4tPaused) return;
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
          const spdMult = sender.alive ? 1 : 1.15;
          const maxStep = 240 * Math.max(0.8, this.engine.settings.speedMultiplier) * spdMult * dtSec + 28;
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
      } else if (type === 'f4t_join_next' && sender) {
        if (this.engine.setJoinNext(sender.id, Boolean(msg.queued))) {
          if (this.screen === 'LOBBY') this.renderCurrentLobby();
          this.broadcastF4TSnapshot();
        }
      } else if (type === 'f4t_seat' && sender && this.fsm.phase === 'LOBBY') {
        const toSeat = Math.round(Number(msg.toSeat));
        const occupant = this.engine.players.find(
          (p) => p.id !== sender.id && p.inMatch !== false && p.seatIndex === toSeat
        );
        if (!occupant && this.engine.switchSeat(sender.id, toSeat)) {
          this.renderCurrentLobby();
          this.broadcastF4TSnapshot();
        }
      } else if (type === 'f4t_action' && sender && sender.inMatch !== false) {
        const act = String(msg.a || '');
        if (act === 'task' && this.fsm.phase === 'PLAYING' && sender.role === 'CREW' && !sender.inVentId && typeof msg.stationId === 'string') {
          const st = TASK_STATIONS.find((s) => s.id === msg.stationId);
          if (st && Math.hypot(st.x - sender.x, st.y - sender.y) <= INTERACT_RADIUS + 100 && (!sender.alive || hasLineOfSight(sender.x, sender.y, st.x, st.y, this.engine.doors))) {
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
          if (body && Math.hypot(body.x - sender.x, body.y - sender.y) <= REPORT_RADIUS + 80 && hasLineOfSight(sender.x, sender.y, body.x, body.y, this.engine.doors)) {
            this.beginMeeting(sender.id, 'body', body.id);
          }
        } else if (act === 'scan' && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId && sender.subRole === 'MEDIC' && !sender.medicScanUsed && typeof msg.bodyId === 'string') {
          const body = this.engine.bodies.find((b) => b.id === msg.bodyId);
          if (body && !body.scanned && Math.hypot(body.x - sender.x, body.y - sender.y) <= REPORT_RADIUS + 80 && hasLineOfSight(sender.x, sender.y, body.x, body.y, this.engine.doors)) {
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
          if (Math.hypot(sender.x - fx, sender.y - fy) <= INTERACT_RADIUS + 110 && hasLineOfSight(sender.x, sender.y, fx, fy, this.engine.doors)) {
            this.engine.fixSabotageNode(isNodeB ? 'B' : 'A');
          }
        } else if (act === 'vent' && this.fsm.phase === 'PLAYING' && sender.alive && (sender.role === 'IMPOSTOR' || sender.subRole === 'ENGINEER')) {
          const nextVentId = typeof msg.ventId === 'string' ? msg.ventId : null;
          if (!nextVentId && sender.inVentId) {
            this.engine.toggleVent(sender, sender.inVentId);
          } else if (nextVentId && !sender.inVentId) {
            const v = getVentById(nextVentId) ?? VENTS.find((vv) => vv.id === nextVentId);
            if (v && Math.hypot(v.x - sender.x, v.y - sender.y) <= 130 && hasLineOfSight(sender.x, sender.y, v.x, v.y, this.engine.doors)) {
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
        } else if (act === 'cams' && this.engine.settings.enableCameras && this.fsm.phase === 'PLAYING' && sender.alive && !sender.inVentId) {
          if (msg.active) this.f4tCamViewers.add(from);
          else this.f4tCamViewers.delete(from);
          this.engine.camWatchingCount = this.f4tCamViewers.size;
        } else if (act === 'chat' && this.engine.meeting && (this.fsm.phase === 'MEETING' || this.fsm.phase === 'VOTING' || this.fsm.phase === 'VOTE_REVEAL') && typeof msg.text === 'string') {
          const lastAt = this.f4tChatAt.get(from) ?? 0;
          if (Date.now() - lastAt < 650) return;
          this.f4tChatAt.set(from, Date.now());
          const iconId = typeof msg.iconId === 'string' && VALID_ICONS.has(msg.iconId as QuickIconId) ? (msg.iconId as QuickIconId) : undefined;
          this.engine.addChatMessage(sender, msg.text, iconId);
          this.meetingUi.update(
            this.engine,
            this.fsm.phase === 'VOTING',
            this.fsm.phase === 'VOTE_REVEAL',
            this.prefs.hintsSeen,
            this.isCurrentHost()
          );
        }
        this.broadcastF4TSnapshot();
      }
      return;
    }

    if (from !== this.f4t.hostId) return;
    if (type === 'f4t_pause') {
      this.setF4TPaused(true, from);
    } else if (type === 'f4t_pos' && Array.isArray(msg.p)) {
      for (const row of msg.p as Array<[string, number, number, number, number, number]>) {
        const [id, x, y, vx, vy, fx] = row;
        const p = this.engine.players.find((pl) => pl.id === id);
        if (!p || p.isLocal) continue;
        if (x < -500 || y < -500) {
          this.remoteTargets.delete(p.id);
          p.x = x;
          p.y = y;
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        if (p.x < -500 || p.y < -500 || Math.hypot(x - p.x, y - p.y) > 220) {
          p.x = x;
          p.y = y;
        }
        this.remoteTargets.set(p.id, { x, y, vx, vy, lastAt: performance.now() });
        p.vx = vx;
        p.vy = vy;
        p.facingX = fx;
      }
    } else if (type === 'f4t_snap' && msg.snap) {
      const snap = msg.snap as NetRoomSnapshot;
      if (snap.phase === 'LOBBY') this.setF4TPaused(false);
      if (snap.lobbyMessages) this.mergeLobbyMessages(snap.lobbyMessages);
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
    this.f4tPauseEl.remove();
    delete (window as unknown as { __STARCREW_STATE__?: unknown }).__STARCREW_STATE__;
  }
}
