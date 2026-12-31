import { SoundEngine } from './core/audio';
import { Disposer } from './core/disposer';
import { GameFSM } from './core/fsm';
import { FixedLoop } from './core/loop';
import { EffectsPool } from './core/pools';
import { getDefaultStats, loadPrefs, loadStats, savePrefs, saveStats } from './core/storage';
import { BotAIController } from './game/ai';
import { GameEngine } from './game/engine';
import { EMERGENCY_POS, SPAWN_POINTS, getRoomAt } from './game/mapData';
import { GameRenderer } from './game/renderer';
import { MultiplayerClient } from './net/client';
import { F4TParticipant, Free4TalkBridge } from './net/free4talk';
import { ActionAvailability, CareerStats, GameSettings, NetRoomSnapshot, Player, QuickIconId, SUIT_PALETTES, SabotageKind, SavedPrefs, ScreenMode } from './types';
import { HudOverlay } from './ui/hud';
import { MeetingOverlay } from './ui/meeting';
import { MenusOverlay } from './ui/menus';
import { MinimapOverlay } from './ui/minimap';
import { StationConsolesOverlay } from './ui/stations';
import { TaskModal } from './ui/tasks/taskModal';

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
  private engine: GameEngine;
  private renderer: GameRenderer;
  private loop: FixedLoop;
  private hud: HudOverlay;
  private meetingUi: MeetingOverlay;
  private menus: MenusOverlay;
  private minimap: MinimapOverlay;
  private consoles: StationConsolesOverlay;
  private taskModal: TaskModal;
  private net: MultiplayerClient;
  private f4t: Free4TalkBridge;
  private lastF4TPosBroadcastAt = 0;
  private toastEl: HTMLDivElement;

  private screen: ScreenMode = 'MENU';
  private keys = new Set<string>();
  private joyX = 0;
  private joyY = 0;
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
          this.stats.tasksDone++;
          saveStats(this.stats);
        }
      },
      onVisualTask: (player) => {
        this.ai.recordVisualTask(player, this.engine);
      },
      onMeetingStart: () => {
        this.audio.playMeetingStinger();
        this.taskModal.close(false);
        this.consoles.close();
        this.minimap.toggle(false);
        this.ai.prepareMeeting(this.engine);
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
      () => {},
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
        this.hud.setMuted(!this.prefs.sfxEnabled && !this.prefs.musicEnabled);
        if (this.f4t.active) {
          const meId = this.f4t.me?.id;
          const meP = this.engine.players.find((p) => p.f4tId === meId);
          if (meP) {
            if (patch.suitIndex !== undefined) meP.suitIndex = patch.suitIndex;
            if (patch.visorTint) meP.visorTint = patch.visorTint;
            if (patch.badgeStyle) meP.badgeStyle = patch.badgeStyle;
            if (patch.hat) meP.hat = patch.hat;
            if (patch.cardStyle) meP.cardStyle = patch.cardStyle;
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
        this.audio.playClick();
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.syncRoster();
        this.startMatch();
      },
      onReturnLobby: () => {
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
        this.audio.playClick();
        this.showToast('Match ended. Returning to lobby.');
        this.resetToLobby();
      },
    });

    this.hud.setMuted(!this.prefs.sfxEnabled && !this.prefs.musicEnabled);
    this.bindGlobalEvents();
    this.setupFsmListeners();

    this.f4t = new Free4TalkBridge({
      onReady: (_me, participants, mode) => {
        this.menus.closeOnlineModal();
        this.audio.setForceMuted(mode === 'MINIMIZED');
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
        this.syncF4TRoster(participants);
        if (this.screen === 'LOBBY') this.renderCurrentLobby();
        if (this.f4t.isHost) this.broadcastF4TSnapshot();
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
      this.joyX = 0;
      this.joyY = 0;
    });
    this.disposer.listen(window, 'pagehide', () => this.dispose());
    this.disposer.listen(document, 'visibilitychange', () => {
      if (document.hidden) {
        this.keys.clear();
        this.joyX = 0;
        this.joyY = 0;
      }
    });
  }

  private setupFsmListeners(): void {
    this.fsm.subscribe((next) => {
      if (next === 'LOBBY') {
        this.menus.hideBanner();
        this.menus.hideEjectionCaption();
        this.meetingUi.show(false);
        this.taskModal.close(false);
        this.consoles.close();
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
        this.hud.show(false);
        this.taskModal.close(false);
        this.consoles.close();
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
        this.hud.show(false);
        this.meetingUi.show(false);
        this.menus.hideEjectionCaption();
        this.taskModal.close(false);
        this.consoles.close();
        this.minimap.toggle(false);
        if (this.engine.result) {
          const rKey = `${this.engine.matchStartTime}-${this.engine.result.reason}-${this.engine.result.durationSec}`;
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
          this.menus.showResults(
            this.engine.result,
            this.engine.players,
            this.engine.localPlayer?.role ?? 'CREW'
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
    this.onlineIsHost = snap.hostId === this.net.id;
    const clockOffsetMs = snap.serverTime - Date.now();
    this.engine.settings = { ...snap.settings };
    if (this.onlineIsHost === false) {
      this.prefs.settings = { ...snap.settings };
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
          ventStayTimer: 0,
          eliminateCooldown: 0,
          ventCooldown: 0,
          morphCooldown: 0,
          morphTimer: 0,
          disguisePlayerId: rp.disguisePlayerId ?? null,
          emergenciesLeft: rp.emergenciesLeft ?? snap.settings.emergencyMeetings,
          medicScanUsed: false,
          tasks: rp.tasks ?? [],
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
        if (rp.emergenciesLeft !== undefined) existing.emergenciesLeft = rp.emergenciesLeft;
        if (rp.role) existing.role = rp.role;
        if (rp.subRole) existing.subRole = rp.subRole;
        if (rp.tasks) existing.tasks = rp.tasks;
        if (isLocal) {
          // Only correct local player on major server drift to keep movement snappy
          if (Math.hypot(rp.x - existing.x, rp.y - existing.y) > 95) {
            existing.x = rp.x;
            existing.y = rp.y;
          }
        } else {
          existing.x += (rp.x - existing.x) * 0.45;
          existing.y += (rp.y - existing.y) * 0.45;
          existing.vx = rp.vx;
          existing.vy = rp.vy;
          existing.facingX = rp.facingX;
        }
      }
    }

    this.engine.bodies = snap.bodies ?? [];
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
    this.engine.noiseAlert = snap.noiseAlert
      ? { ...snap.noiseAlert, until: performance.now() + Math.max(0, snap.noiseAlert.until - snap.serverTime) }
      : null;

    if (snap.doorsClosedUntil && snap.doorsClosedUntil > snap.serverTime) {
      const localCloseAt = performance.now() + (snap.doorsClosedUntil - snap.serverTime);
      for (const d of this.engine.doors) {
        d.closed = true;
        d.closesAt = localCloseAt;
      }
    } else if (snap.doorsClosedUntil === 0) {
      for (const d of this.engine.doors) {
        d.closed = false;
        d.closesAt = 0;
      }
    }

    if (snap.meeting) {
      const remMs = Math.max(0, (snap.meeting.phaseEndsAt ?? snap.serverTime) - (Date.now() + clockOffsetMs));
      this.engine.meeting = { ...snap.meeting, phaseEndsAt: performance.now() + remMs };
    }
    if (snap.ejection) {
      this.engine.ejection = snap.ejection;
    }
    if (snap.result) {
      this.engine.result = snap.result;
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
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (e.code === 'Escape') {
      if (this.taskModal.isOpen) this.taskModal.close();
      else if (this.consoles.isOpen) this.consoles.close();
      else if (this.minimap.isOpen) this.minimap.toggle(false);
      else if (this.screen === 'LOBBY') this.resetToMenu();
      else this.menus.closeSettings();
      return;
    }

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

    if (Math.hypot(dx, dy) > 0.05) this.markHint('moved');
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

    this.renderer.render(
      this.screen,
      this.fsm.phase,
      this.engine,
      this.lastAvail,
      nowMs,
      this.prefs.colorblindLabels,
      ejectProg
    );

    if (this.minimap.isOpen) this.minimap.draw(this.engine, nowMs);
    if (this.consoles.isOpen) this.consoles.draw(this.engine, this.renderer, nowMs);

    if (this.screen === 'GAME' && this.fsm.phase === 'PLAYING' && nowMs - this.lastHudUpdate > 90) {
      this.lastHudUpdate = nowMs;
      this.hud.update(this.engine, this.engine.localPlayer, this.lastAvail, this.prefs.hintsSeen);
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
          this.engine.fixSabotageNode(t.node);
          if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'fix', node: t.node });
          } else if (this.f4t.active && this.f4t.isHost) {
            this.broadcastF4TSnapshot();
          } else if (this.net.connected) this.net.sendFixSabotage(t.node);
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
          this.engine.completeTask(local, t.station.id);
          if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
            this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'task', stationId: t.station.id });
            return;
          }
          if (this.net.connected) {
            this.net.sendTaskComplete(t.station.id);
            return;
          }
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
    const msg = this.engine.scanBodyAsMedic(local, target);
    if (msg) {
      this.audio.playTaskComplete();
      this.showToast(`MEDIC SCAN: ${msg}`, 'ok');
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
    this.engine.tryEliminate(local, target);
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'elim', targetId: target.id });
      return;
    }
    if (this.net.connected) {
      this.net.sendEliminate(target.id);
      return;
    }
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
    this.engine.toggleVent(local, vent.id);
    if (this.net.connected) this.net.sendVent(local.inVentId);
  }

  private handleVentSelect(dest: string): void {
    const local = this.engine.localPlayer;
    if (!local || !local.alive || !local.inVentId) return;
    if (dest === 'EXIT') {
      this.engine.toggleVent(local, local.inVentId);
      if (this.net.connected) this.net.sendVent(null);
      return;
    }
    this.engine.travelVent(local, dest);
    if (this.net.connected) this.net.sendVent(local.inVentId);
  }

  private handleMorphSelect(targetId: string | null): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    if (this.engine.morphInto(local, targetId)) {
      if (this.net.connected) this.net.sendMorph(targetId);
      this.showToast(targetId ? 'Disguise active!' : 'Disguise cleared.', 'info');
    }
  }

  private triggerSabotage(kind: SabotageKind): void {
    this.audio.unlock();
    if (this.engine.triggerSabotage(kind)) {
      if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'sab', kind });
      } else if (this.f4t.active && this.f4t.isHost) {
        this.broadcastF4TSnapshot();
      } else if (this.net.connected) this.net.sendSabotage(kind);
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
    if (this.engine.castVote(local.id, targetId)) {
      if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
        this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'vote', targetId });
        this.markHint('voted');
        this.meetingUi.update(this.engine, true, false, this.prefs.hintsSeen, false);
        return;
      }
      if (this.net.connected) {
        this.net.sendVote(targetId);
        this.markHint('voted');
        this.meetingUi.update(this.engine, true, false, this.prefs.hintsSeen, this.onlineIsHost);
        return;
      }
      this.markHint('voted');
      this.meetingUi.update(this.engine, true, false, this.prefs.hintsSeen, this.isCurrentHost());
      if (this.engine.allAliveHaveVoted()) this.enterVoteReveal();
      if (this.f4t.active && this.f4t.isHost) this.broadcastF4TSnapshot();
    }
  }

  private sendLocalChat(text: string, iconId?: QuickIconId): void {
    const local = this.engine.localPlayer;
    if (!local) return;
    this.engine.addChatMessage(local, text, iconId);
    if (this.f4t.active && !this.f4t.isHost && this.f4t.hostId) {
      this.f4t.sendTcp(this.f4t.hostId, { t: 'f4t_action', a: 'chat', text, iconId });
    } else if (this.f4t.active && this.f4t.isHost) {
      this.broadcastF4TSnapshot();
    } else if (this.net.connected) this.net.sendChat(text, iconId);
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

  private toggleMute(): void {
    const anyOn = this.prefs.sfxEnabled || this.prefs.musicEnabled;
    const next = !anyOn;
    this.prefs.sfxEnabled = next;
    this.prefs.musicEnabled = next;
    savePrefs(this.prefs);
    this.audio.configure(next, next, this.prefs.hapticsEnabled);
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
      this.showToast('Recovered to lobby after an error.');
      this.errorCount = 0;
      this.resetToLobby();
      this.loop.start();
    } else {
      this.showToast('Minor error recovered.');
    }
  }

  private renderCurrentLobby(): void {
    const isHost = this.f4t.active ? this.f4t.isHost : this.net.connected ? this.onlineIsHost : true;
    this.menus.renderLobby(
      this.prefs,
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

    if (this.fsm.phase !== 'LOBBY') {
      for (const prev of this.engine.players) {
        if (prev.f4tId && !realIds.has(prev.f4tId)) {
          nextPlayers.push({ ...prev, isBot: true, isLocal: false, connected: false });
        }
      }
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
      p: this.engine.players.map((p) => [p.id, Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy), p.facingX >= 0 ? 1 : -1]),
    });
  }

  private broadcastF4TSnapshot(): void {
    if (!this.f4t.active || !this.f4t.isHost) return;
    const revealAll = this.fsm.phase === 'RESULTS';
    for (const pt of this.f4t.participants) {
      if (pt.id === this.f4t.me?.id) continue;
      const viewer = this.engine.players.find((p) => p.f4tId === pt.id);
      const viewerIsImp = viewer?.role === 'IMPOSTOR';
      const snap = {
        code: 'FREE4TALK',
        hostId: `f4t-${this.f4t.hostId ?? ''}`,
        phase: this.fsm.phase,
        settings: this.engine.settings,
        players: this.engine.players.map((p) => {
          const canSeeRole = revealAll || p.f4tId === pt.id || (viewerIsImp && p.role === 'IMPOSTOR');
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
            x: Math.round(p.x),
            y: Math.round(p.y),
            vx: Math.round(p.vx),
            vy: Math.round(p.vy),
            facingX: p.facingX,
            facingY: p.facingY,
            alive: p.alive,
            ejected: p.ejected,
            inVentId: p.inVentId,
            disguisePlayerId: p.disguisePlayerId,
            emergenciesLeft: p.emergenciesLeft,
            role: canSeeRole ? p.role : undefined,
            subRole: p.f4tId === pt.id || revealAll ? p.subRole : undefined,
            tasks: p.f4tId === pt.id ? p.tasks : undefined,
          };
        }),
        bodies: this.engine.bodies,
        noiseAlert: this.engine.noiseAlert
          ? { ...this.engine.noiseAlert, until: Date.now() + Math.max(0, this.engine.noiseAlert.until - performance.now()) }
          : null,
        sabotage: this.engine.sabotage
          ? {
              ...this.engine.sabotage,
              deadline:
                this.engine.sabotage.deadline !== null
                  ? Date.now() + Math.max(0, this.engine.sabotage.deadline - performance.now())
                  : null,
            }
          : null,
        sabotageCooldown: this.engine.sabotageCooldown,
        doorCooldown: this.engine.doorCooldown,
        tasksDone: this.engine.getTaskProgress().done,
        tasksTotal: this.engine.getTaskProgress().total,
        meeting: this.engine.meeting
          ? {
              ...this.engine.meeting,
              phaseEndsAt: Date.now() + Math.max(0, this.engine.meeting.phaseEndsAt - performance.now()),
            }
          : null,
        ejection: this.engine.ejection,
        result: this.engine.result,
        lobbyMessages: this.lobbyMessages,
        serverTime: Date.now(),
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
      if (type === 'f4t_join_req') {
        if (sender && typeof msg.suitIndex === 'number') sender.suitIndex = Math.max(0, Math.min(9, Math.floor(msg.suitIndex)));
        this.broadcastF4TSnapshot();
      } else if (type === 'f4t_move' && sender && !sender.inVentId) {
        sender.x = Number(msg.x) || sender.x;
        sender.y = Number(msg.y) || sender.y;
        sender.vx = Number(msg.vx) || 0;
        sender.vy = Number(msg.vy) || 0;
        if (Math.abs(sender.vx) > 2) sender.facingX = sender.vx >= 0 ? 1 : -1;
      } else if (type === 'f4t_profile' && sender) {
        if (typeof msg.suitIndex === 'number') sender.suitIndex = Math.max(0, Math.min(9, Math.floor(msg.suitIndex)));
        if (typeof msg.visorTint === 'string') sender.visorTint = msg.visorTint as Player['visorTint'];
        if (typeof msg.badgeStyle === 'string') sender.badgeStyle = msg.badgeStyle as Player['badgeStyle'];
        if (typeof msg.hat === 'string') sender.hat = msg.hat as Player['hat'];
        if (typeof msg.cardStyle === 'string') sender.cardStyle = msg.cardStyle as Player['cardStyle'];
        this.renderCurrentLobby();
        this.broadcastF4TSnapshot();
      } else if (type === 'f4t_lobby_chat' && typeof msg.text === 'string') {
        this.appendF4TLobbyChat(from, msg.text);
      } else if (type === 'f4t_action' && sender) {
        const act = String(msg.a || '');
        if (act === 'task' && typeof msg.stationId === 'string') {
          this.engine.completeTask(sender, msg.stationId);
          const win = this.engine.checkWinCondition();
          if (win) this.enterResults();
        } else if (act === 'elim' && typeof msg.targetId === 'string') {
          const vic = this.engine.players.find((p) => p.id === msg.targetId);
          if (vic) this.engine.tryEliminate(sender, vic);
          const win = this.engine.checkWinCondition();
          if (win) this.enterResults();
        } else if (act === 'report') {
          this.beginMeeting(sender.id, 'body', typeof msg.bodyId === 'string' ? msg.bodyId : undefined);
        } else if (act === 'emergency') {
          this.beginMeeting(sender.id, 'emergency');
        } else if (act === 'sab' && typeof msg.kind === 'string') {
          this.engine.triggerSabotage(msg.kind as SabotageKind);
        } else if (act === 'fix') {
          this.engine.fixSabotageNode(msg.node === 'B' ? 'B' : 'A');
        } else if (act === 'vote' && typeof msg.targetId === 'string') {
          this.engine.castVote(sender.id, msg.targetId);
          if (this.engine.allAliveHaveVoted()) this.enterVoteReveal();
        } else if (act === 'chat' && typeof msg.text === 'string') {
          this.engine.addChatMessage(sender, msg.text, msg.iconId as QuickIconId | undefined);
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
    if (type === 'f4t_pos' && Array.isArray(msg.p)) {
      for (const row of msg.p as Array<[string, number, number, number, number, number]>) {
        const [id, x, y, vx, vy, fx] = row;
        const p = this.engine.players.find((pl) => pl.id === id);
        if (!p || p.isLocal) continue;
        p.x += (x - p.x) * 0.5;
        p.y += (y - p.y) * 0.5;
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
    this.menus.destroy();
    this.toastEl.remove();
  }
}
