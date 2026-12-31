import {
  BadgeStyle,
  CARD_STYLES,
  CareerStats,
  CardStyle,
  EjectionState,
  GameSettings,
  HAT_OPTIONS,
  HatId,
  MatchResult,
  Player,
  Role,
  SUIT_PALETTES,
  SavedPrefs,
  SubRole,
  TagDistanceMode,
  TaskBarMode,
  VISOR_TINTS,
  VisorTint,
} from '../types';
import { profileIframeHtml } from '../net/free4talk';
import { iconSvg, suitPortraitSvg } from './icons';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface MenuCallbacks {
  onQuickPlay: () => void;
  onOpenLobby: () => void;
  onJoinRoom: (code: string) => void;
  onHostOnline: () => void;
  onStartMatch: () => void;
  onBackToMenu: () => void;
  onUpdatePrefs: (patch: Partial<SavedPrefs>) => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
  onResetHints: () => void;
  onResetStats?: () => void;
  onEndMatch?: () => void;
  onKickPlayer?: (targetId: string) => void;
  onCopyRoomCode?: (code: string) => void;
  onLobbyChat?: (text: string) => void;
}

/**
 * Tactile, zero-glass game menus:
 * - Hero Main Menu with clean PLAY / CUSTOM / ONLINE / SETTINGS layout
 * - Live side-docked Lobby Deck letting players walk around the Atrium in real time
 * - Dedicated Online Room modal (HOST / JOIN)
 * - In-place slider/cosmetic updates (zero focus loss or scroll reset)
 */
export class MenusOverlay {
  private menuEl: HTMLDivElement;
  private lobbyEl: HTMLDivElement;
  private onlineEl: HTMLDivElement;
  private bannerEl: HTMLDivElement;
  private ejectEl: HTMLDivElement;
  private settingsEl: HTMLDivElement;
  private cb: MenuCallbacks;
  private lobbyTab: 'match' | 'style' | 'rules' = 'match';
  private ejectTextTimer: number | null = null;
  private resultsTimer: number | null = null;
  private lastOnlineStatus: string | null = null;
  private lobbyInteracting = false;
  private pendingLobbyArgs: Parameters<MenusOverlay['renderLobby']> | null = null;
  private flushTimer: number | null = null;
  private disarmTimers: number[] = [];
  private onWindowPointerUpBound: () => void;

  constructor(parent: HTMLElement, cb: MenuCallbacks) {
    this.cb = cb;

    this.menuEl = document.createElement('div');
    this.menuEl.className = 'screen-menu';
    this.lobbyEl = document.createElement('div');
    this.lobbyEl.className = 'screen-lobby hidden';
    this.onlineEl = document.createElement('div');
    this.onlineEl.className = 'modal-backdrop hidden';
    this.onlineEl.setAttribute('role', 'dialog');
    this.onlineEl.setAttribute('aria-modal', 'true');
    this.onlineEl.setAttribute('aria-label', 'Online rooms');
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'modal-backdrop hidden';
    this.ejectEl = document.createElement('div');
    this.ejectEl.className = 'eject-overlay hidden';
    this.settingsEl = document.createElement('div');
    this.settingsEl.className = 'modal-backdrop hidden';
    this.settingsEl.setAttribute('role', 'dialog');
    this.settingsEl.setAttribute('aria-modal', 'true');
    this.settingsEl.setAttribute('aria-label', 'Settings');

    this.settingsEl.addEventListener('click', (e) => {
      if (e.target === this.settingsEl) this.closeSettings();
    });
    this.onlineEl.addEventListener('click', (e) => {
      if (e.target === this.onlineEl) this.onlineEl.classList.add('hidden');
    });

    // Preserve active range drags and focused <select> menus against incoming network lobby updates
    const scheduleFlush = () => {
      if (this.flushTimer !== null) window.clearTimeout(this.flushTimer);
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null;
        if (!this.lobbyInteracting && this.pendingLobbyArgs) {
          const args = this.pendingLobbyArgs;
          this.pendingLobbyArgs = null;
          this.renderLobby(...args);
        }
      }, 0);
    };
    this.lobbyEl.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.matches('input[type="range"], select')) {
        this.lobbyInteracting = true;
      }
    });
    this.lobbyEl.addEventListener('focusin', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.matches('select')) {
        this.lobbyInteracting = true;
      }
    });
    this.lobbyEl.addEventListener('focusout', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.matches('select')) {
        this.lobbyInteracting = false;
        scheduleFlush();
      }
    });
    this.lobbyEl.addEventListener('change', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.matches('input[type="range"], select')) {
        this.lobbyInteracting = false;
        scheduleFlush();
      }
    });
    this.onWindowPointerUpBound = () => {
      if (!this.lobbyInteracting) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && active.matches('select') && this.lobbyEl.contains(active)) return;
      this.lobbyInteracting = false;
      scheduleFlush();
    };
    window.addEventListener('pointerup', this.onWindowPointerUpBound);
    window.addEventListener('pointercancel', this.onWindowPointerUpBound);

    parent.appendChild(this.menuEl);
    parent.appendChild(this.lobbyEl);
    parent.appendChild(this.onlineEl);
    parent.appendChild(this.bannerEl);
    parent.appendChild(this.ejectEl);
    parent.appendChild(this.settingsEl);
  }

  renderMainMenu(prefs: SavedPrefs, onlineStatus: string | null, stats?: CareerStats): void {
    this.lastOnlineStatus = onlineStatus;
    const liveStatusEl = this.onlineEl.querySelector('[data-online-status]');
    if (liveStatusEl && !this.onlineEl.classList.contains('hidden')) {
      liveStatusEl.textContent = onlineStatus ?? '';
      liveStatusEl.classList.toggle('hidden', !onlineStatus);
    }
    const suit = SUIT_PALETTES[prefs.suitIndex] ?? SUIT_PALETTES[0];
    const wins = (stats?.crewWins ?? 0) + (stats?.impWins ?? 0);
    const inIframe = typeof window !== 'undefined' && window.parent !== window;
    this.menuEl.innerHTML = `
      <div class="menu-hero">
        <div class="hero-logo">
          <div class="hero-badge">${suitPortraitSvg(prefs.suitIndex, 64, prefs.visorTint, prefs.hat)}</div>
          <div>
            <h1 class="hero-title">AMONG V</h1>
            <div class="hero-sub">AEGIS STATION</div>
          </div>
        </div>
        <p class="hero-tagline">Complete station tasks. Find the impostor.</p>

        ${
          stats && stats.matches > 0
            ? `<div class="hero-stats-strip">
                <span><b>${stats.matches}</b> PLAYED</span>
                <span><b>${wins}</b> WINS</span>
                <span><b>${stats.tasksDone}</b> TASKS</span>
                <span><b>${stats.bestStreak}</b> STREAK</span>
              </div>`
            : ''
        }

        <div class="hero-actions">
          <button type="button" class="btn-chunky btn-play" data-quick>
            ${iconSvg('play', 24)}<span>PLAY</span>
          </button>
          <div class="hero-sub-row">
            <button type="button" class="btn-chunky btn-steel" data-lobby>
              ${iconSvg('users', 20)}<span>LOBBY</span>
            </button>
            ${
              inIframe
                ? ''
                : `<button type="button" class="btn-chunky btn-cobalt" data-open-online>
                    ${iconSvg('bolt', 20)}<span>ONLINE</span>
                  </button>`
            }
          </div>
          <div class="hero-foot">
            <button type="button" class="btn-chip" data-open-howto>
              ${iconSvg('help', 15)}<span>HOW TO PLAY</span>
            </button>
            <button type="button" class="btn-chip" data-open-settings>
              ${iconSvg('settings', 16)}<span>SETTINGS</span>
            </button>
            <span class="pilot-tag" style="--pt:${suit.body}"><i></i>${esc(prefs.playerName)}</span>
          </div>
          ${onlineStatus ? `<div class="online-note" data-menu-online-status role="status">${esc(onlineStatus)}</div>` : ''}
        </div>
      </div>
      <div class="menu-credit">Built by <strong>kidnapper</strong></div>
    `;

    this.menuEl.querySelector('[data-quick]')?.addEventListener('click', () => this.cb.onQuickPlay());
    this.menuEl.querySelector('[data-lobby]')?.addEventListener('click', () => this.cb.onOpenLobby());
    this.menuEl.querySelector('[data-open-online]')?.addEventListener('click', () => this.openOnlineModal());
    this.menuEl.querySelector('[data-open-howto]')?.addEventListener('click', () => this.openHowToModal());
    this.menuEl.querySelector('[data-open-settings]')?.addEventListener('click', () => this.openSettings(prefs));
  }

  private openHowToModal(activeTab: 'basics' | 'roles' | 'controls' = 'basics'): void {
    this.onlineEl.setAttribute('aria-label', 'How to play');

    const basicsHtml = `
      <div class="howto-teams">
        <div class="howto-team is-crew">
          <div class="howto-team-head">${iconSvg('shield', 18)}<span>CREWMATE</span></div>
          <p>Finish all station tasks <strong>or</strong> vote out every Impostor to win.</p>
        </div>
        <div class="howto-team is-imp">
          <div class="howto-team-head">${iconSvg('eliminate', 18)}<span>IMPOSTOR</span></div>
          <p>Fake tasks, sabotage systems, and outnumber the crew to win.</p>
        </div>
      </div>

      <div class="howto-grid">
        <div class="howto-item">
          <span class="howto-step">1</span>
          <span class="howto-ico is-use">${iconSvg('use', 24)}</span>
          <strong>DO TASKS</strong>
          <small>Follow glowing rings to fill the crew bar.</small>
        </div>
        <div class="howto-item">
          <span class="howto-step">2</span>
          <span class="howto-ico is-rep">${iconSvg('report', 24)}</span>
          <strong>REPORT</strong>
          <small>Tap REPORT near a downed crewmate or press CALL.</small>
        </div>
        <div class="howto-item">
          <span class="howto-step">3</span>
          <span class="howto-ico is-vote">${iconSvg('check', 24)}</span>
          <strong>DISCUSS & VOTE</strong>
          <small>Share clues, vote a suspect, or tap SKIP.</small>
        </div>
      </div>

      <div class="howto-strip">
        <div class="howto-tool">
          <span class="ht-ico is-cam">${iconSvg('play', 14)}</span>
          <div><b>CAMERAS</b><small>Watch 4 station halls live.</small></div>
        </div>
        <div class="howto-tool">
          <span class="ht-ico is-sens">${iconSvg('users', 14)}</span>
          <div><b>SENSORS</b><small>See room counts on Bridge.</small></div>
        </div>
        <div class="howto-tool">
          <span class="ht-ico is-sab">${iconSvg('bolt', 14)}</span>
          <div><b>SABOTAGE</b><small>Fix Lights, Core A+B, or Comms.</small></div>
        </div>
      </div>
    `;

    const rolesHtml = `
      <div class="howto-roles">
        <div class="role-row">
          <span class="role-ico is-medic">${iconSvg('shield', 18)}</span>
          <div class="role-meta">
            <div><strong>MEDIC</strong><span class="role-tag is-crew">CREW</span></div>
            <small>Scan a downed body once per match to see how long ago it happened.</small>
          </div>
        </div>
        <div class="role-row">
          <span class="role-ico is-eng">${iconSvg('vent', 18)}</span>
          <div class="role-meta">
            <div><strong>ENGINEER</strong><span class="role-tag is-crew">CREW</span></div>
            <small>Use vents to check halls. Max 12s inside before an 18s cooldown.</small>
          </div>
        </div>
        <div class="role-row">
          <span class="role-ico is-noise">${iconSvg('alert', 18)}</span>
          <div class="role-meta">
            <div><strong>NOISEMAKER</strong><span class="role-tag is-crew">CREW</span></div>
            <small>Triggers a 6s pulsing alert pointer across the station when downed.</small>
          </div>
        </div>
        <div class="role-row">
          <span class="role-ico is-shift">${iconSvg('refresh', 18)}</span>
          <div class="role-meta">
            <div><strong>SHAPESHIFTER</strong><span class="role-tag is-imp">IMPOSTOR</span></div>
            <small>Disguise as any living crewmate for 12s on a 20s cooldown.</small>
          </div>
        </div>
        <div class="role-row">
          <span class="role-ico is-ghost">${iconSvg('chat', 18)}</span>
          <div class="role-meta">
            <div><strong>GHOST</strong><span class="role-tag is-both">BOTH</span></div>
            <small>Float through walls. Crew finishes tasks; Impostors can still sabotage.</small>
          </div>
        </div>
      </div>
      <div class="howto-note">Special roles are OFF in Easy and Classic presets for clarity. Toggle them in Lobby &gt; Rules.</div>
    `;

    const controlsHtml = `
      <div class="howto-controls">
        <div class="ctrl-group">
          <div class="ctrl-head">DESKTOP KEYBOARD</div>
          <div class="ctrl-list">
            <div class="ctrl-row"><kbd>WASD / ARROWS</kbd><span>Move character</span></div>
            <div class="ctrl-row"><kbd>SPACE / E</kbd><span>Use task, console, or CALL</span></div>
            <div class="ctrl-row"><kbd>R</kbd><span>Report downed crewmate</span></div>
            <div class="ctrl-row"><kbd>Q</kbd><span>Tag crewmate (Impostor)</span></div>
            <div class="ctrl-row"><kbd>V</kbd><span>Enter / switch / exit vent</span></div>
            <div class="ctrl-row"><kbd>F</kbd><span>Medic body scan</span></div>
            <div class="ctrl-row"><kbd>M</kbd><span>Toggle station map</span></div>
            <div class="ctrl-row"><kbd>ESC</kbd><span>Close active panel</span></div>
          </div>
        </div>
        <div class="ctrl-group">
          <div class="ctrl-head">MOBILE & TABLET</div>
          <div class="ctrl-touch-card">
            <div class="ctrl-touch-item">
              <b>LEFT THUMB</b>
              <small>Drag the joystick anywhere in the bottom-left corner to walk smoothly.</small>
            </div>
            <div class="ctrl-touch-item">
              <b>RIGHT THUMB</b>
              <small>Only usable actions light up (USE, REPORT, TAG, VENT, MORPH, SABOTAGE).</small>
            </div>
            <div class="ctrl-touch-item">
              <b>ONLINE PLAY</b>
              <small>Share your 4-letter room code. Use Lobby Chat and quick-chat icons in meetings.</small>
            </div>
          </div>
        </div>
      </div>
    `;

    this.onlineEl.innerHTML = `
      <div class="game-dialog howto-dialog">
        <div class="dialog-header">
          <span class="dialog-title">HOW TO PLAY</span>
          <button type="button" class="btn-icon-sq" data-close aria-label="Close how to play">${iconSvg('close', 18)}</button>
        </div>

        <div class="howto-tabs" role="tablist" aria-label="How to play sections">
          <button type="button" class="howto-tab ${activeTab === 'basics' ? 'is-active' : ''}" data-htab="basics" role="tab" aria-selected="${activeTab === 'basics'}">BASICS</button>
          <button type="button" class="howto-tab ${activeTab === 'roles' ? 'is-active' : ''}" data-htab="roles" role="tab" aria-selected="${activeTab === 'roles'}">ROLES</button>
          <button type="button" class="howto-tab ${activeTab === 'controls' ? 'is-active' : ''}" data-htab="controls" role="tab" aria-selected="${activeTab === 'controls'}">CONTROLS</button>
        </div>

        <div class="howto-body">
          ${activeTab === 'basics' ? basicsHtml : activeTab === 'roles' ? rolesHtml : controlsHtml}
        </div>
      </div>
    `;
    this.onlineEl.classList.remove('hidden');
    this.onlineEl.querySelector('[data-close]')?.addEventListener('click', () => this.onlineEl.classList.add('hidden'));
    this.onlineEl.querySelectorAll('[data-htab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = (btn as HTMLElement).dataset.htab as 'basics' | 'roles' | 'controls';
        this.openHowToModal(next);
      });
    });
  }

  closeOnlineModal(): void {
    this.onlineEl.classList.add('hidden');
  }

  private openOnlineModal(): void {
    this.onlineEl.setAttribute('aria-label', 'Online rooms');
    this.onlineEl.innerHTML = `
      <div class="game-dialog online-dialog">
        <div class="dialog-header">
          <span class="dialog-title">ONLINE ROOM</span>
          <button type="button" class="btn-icon-sq" data-close aria-label="Close online modal">${iconSvg('close', 18)}</button>
        </div>
        <div class="online-stack">
          <button type="button" class="btn-chunky btn-play" data-host>${iconSvg('play', 18)}<span>HOST NEW ROOM</span></button>
          <div class="online-divider">OR JOIN WITH 4-LETTER CODE</div>
          <form class="online-join-row" data-join-form>
            <input type="text" class="game-input code-input" data-code maxlength="4" placeholder="ABCD" autocomplete="off" aria-label="Room code" />
            <button type="submit" class="btn-chunky btn-cobalt" data-join>JOIN</button>
          </form>
          <div class="online-note hidden" data-online-err role="alert"></div>
          <div class="online-note ${this.lastOnlineStatus ? '' : 'hidden'}" data-online-status role="status">${this.lastOnlineStatus ? esc(this.lastOnlineStatus) : ''}</div>
        </div>
      </div>
    `;
    this.onlineEl.classList.remove('hidden');
    this.onlineEl.querySelector('[data-close]')?.addEventListener('click', () => this.onlineEl.classList.add('hidden'));
    this.onlineEl.querySelector('[data-host]')?.addEventListener('click', () => {
      this.onlineEl.classList.add('hidden');
      this.cb.onHostOnline();
    });
    const codeInp = this.onlineEl.querySelector('[data-code]') as HTMLInputElement;
    const errEl = this.onlineEl.querySelector('[data-online-err]') as HTMLElement;
    codeInp.addEventListener('input', () => {
      codeInp.value = codeInp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (errEl) errEl.classList.add('hidden');
    });
    this.onlineEl.querySelector('[data-join-form]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = codeInp.value.trim().toUpperCase();
      if (code.length < 4) {
        errEl.textContent = 'Enter a 4-letter room code to join.';
        errEl.classList.remove('hidden');
        codeInp.focus();
        return;
      }
      this.onlineEl.classList.add('hidden');
      this.cb.onJoinRoom(code);
    });
  }

  /** Side-docked Lobby Deck so players walk around the live Atrium on the left! */
  renderLobby(
    prefs: SavedPrefs,
    players: Player[],
    roomCode: string | null,
    isHost: boolean,
    pingMs: number | null = null,
    lobbyMessages: Array<{ id: string; senderName: string; f4tId?: string; text: string; suitIndex: number }> = [],
    free4talkMeId: string | null = null
  ): void {
    if (this.lobbyInteracting) {
      this.pendingLobbyArgs = [prefs, players, roomCode, isHost, pingMs, lobbyMessages, free4talkMeId];
      return;
    }
    this.pendingLobbyArgs = null;

    const isF4T = Boolean(free4talkMeId);
    const isNetworked = Boolean(roomCode) || isF4T;
    const prevScroll = this.lobbyEl.querySelector('.dock-scroll')?.scrollTop ?? 0;
    const prevChatList = this.lobbyEl.querySelector('[data-lobby-chat-list]');
    const prevChatNearBottom = !prevChatList
      || prevChatList.scrollHeight - prevChatList.scrollTop - prevChatList.clientHeight < 48;
    const prevChatScroll = prevChatList?.scrollTop ?? 0;
    const prevChatEl = this.lobbyEl.querySelector('[data-lobby-chat-input]') as HTMLInputElement | null;
    const prevDraft = prevChatEl?.value ?? '';
    const hadChatFocus = Boolean(prevChatEl && document.activeElement === prevChatEl);
    const prevChatSelStart = hadChatFocus && prevChatEl ? prevChatEl.selectionStart : null;
    const prevChatSelEnd = hadChatFocus && prevChatEl ? prevChatEl.selectionEnd : null;
    const prevNameEl = this.lobbyEl.querySelector('[data-name]') as HTMLInputElement | null;
    const hadNameFocus = Boolean(prevNameEl && document.activeElement === prevNameEl);
    const prevNameDraft = hadNameFocus && prevNameEl ? prevNameEl.value : prefs.playerName;
    const prevNameSelStart = hadNameFocus && prevNameEl ? prevNameEl.selectionStart : null;
    const prevNameSelEnd = hadNameFocus && prevNameEl ? prevNameEl.selectionEnd : null;
    const takenSuits = isNetworked
      ? new Set(players.filter((p) => !p.isLocal).map((p) => p.suitIndex))
      : new Set<number>();
    const s = prefs.settings;
    const tints: VisorTint[] = ['sky', 'gold', 'rose', 'mint', 'violet'];
    const badges: BadgeStyle[] = ['solid', 'outline', 'glow'];

    const activePreset: 'kids' | 'classic' | 'expert' | 'custom' =
      s.playerCount === 6 && s.impostorCount === 1 && s.tasksPerPlayer === 3 && s.commonTasks === 0 && !s.enableMedic && !s.enableEngineer && !s.enableNoisemaker && !s.enableShapeshifter
        ? 'kids'
        : s.playerCount === 6 && s.impostorCount === 1 && s.tasksPerPlayer === 4 && s.commonTasks === 1 && s.visualTasks && s.confirmEjects && !s.anonymousVotes && !s.enableMedic && !s.enableEngineer && !s.enableNoisemaker && !s.enableShapeshifter
          ? 'classic'
          : s.playerCount === 10 && s.impostorCount === 2 && s.tasksPerPlayer === 6 && s.commonTasks === 2 && !s.visualTasks && !s.confirmEjects && s.anonymousVotes && s.enableMedic && s.enableEngineer && s.enableNoisemaker && s.enableShapeshifter
            ? 'expert'
            : 'custom';

    const presetDesc =
      activePreset === 'kids'
        ? 'Easy mode: 1 impostor, bright vision, extra time to vote.'
        : activePreset === 'classic'
          ? 'Balanced default: 1 impostor, visual tasks on, classic rules.'
          : activePreset === 'expert'
            ? 'Hard mode: 2 impostors, dim vision, anonymous votes, all special roles.'
            : 'Custom rules active. Adjust anytime in the Rules tab.';

    const specialRoleCount =
      (s.enableMedic ? 1 : 0) +
      (s.enableEngineer ? 1 : 0) +
      (s.enableNoisemaker ? 1 : 0) +
      (s.enableShapeshifter ? 1 : 0);

    const lockedCls = isNetworked && !isHost ? 'is-disabled' : '';
    const lockedAttr = isNetworked && !isHost ? 'disabled' : '';

    const matchTabHtml = `
      <div class="dock-section">
        <div class="section-head">
          <span class="field-lbl">DIFFICULTY</span>
          ${activePreset === 'custom' ? `<span class="custom-pill">CUSTOM</span>` : ''}
        </div>
        <div class="preset-strip">
          <button type="button" class="preset-btn ${activePreset === 'kids' ? 'is-active' : ''} ${lockedCls}" data-preset="kids" ${lockedAttr}>EASY</button>
          <button type="button" class="preset-btn ${activePreset === 'classic' ? 'is-active' : ''} ${lockedCls}" data-preset="classic" ${lockedAttr}>CLASSIC</button>
          <button type="button" class="preset-btn ${activePreset === 'expert' ? 'is-active' : ''} ${lockedCls}" data-preset="expert" ${lockedAttr}>EXPERT</button>
        </div>
        <div class="preset-desc">${presetDesc}</div>
        <div class="quick-stats">
          <div class="stat-pill"><span>CREW</span><strong>${s.playerCount}</strong></div>
          <div class="stat-pill"><span>IMPS</span><strong>${s.impostorCount}</strong></div>
          <div class="stat-pill"><span>TASKS</span><strong>${s.tasksPerPlayer}</strong></div>
          <div class="stat-pill"><span>VOTE</span><strong>${s.votingTime}s</strong></div>
        </div>
        ${specialRoleCount > 0 ? `<div class="active-roles-note">${specialRoleCount} special role${specialRoleCount === 1 ? '' : 's'} enabled</div>` : ''}
      </div>

      <div class="dock-section">
        <div class="section-head">
          <span class="field-lbl">CREW ROSTER</span>
          <span class="roster-num">${players.length}/${s.playerCount}</span>
        </div>
        <div class="roster-compact">
          ${players
            .map(
              (p) => `<span class="r-chip">${suitPortraitSvg(p.suitIndex, 22, p.visorTint, p.hat)}${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '76px', height: '16px', color: '#f8fafc', fontSize: '11px' }) : `<b>${esc(p.name)}</b>`}${p.isLocal ? `<em class="you-mini">YOU</em>` : ''}${!isF4T && roomCode && isHost && !p.isLocal ? `<button type="button" class="r-kick" data-kick="${esc(p.id)}" aria-label="Kick ${esc(p.name)}">${iconSvg('close', 11)}</button>` : ''}</span>`
            )
            .join('')}
        </div>
      </div>

      ${
        isNetworked
          ? `<div class="dock-section lobby-chat-sec">
              <div class="field-lbl">LOBBY CHAT</div>
              <div class="lobby-chat-list" data-lobby-chat-list>
                ${
                  lobbyMessages.length === 0
                    ? `<div class="lobby-chat-empty">Say hello to the crew...</div>`
                    : lobbyMessages
                        .slice(-16)
                        .map(
                          (m) =>
                            `<div class="lobby-chat-row">${suitPortraitSvg(m.suitIndex, 16)}${m.f4tId ? profileIframeHtml('name', m.f4tId, { width: '68px', height: '15px', color: '#fde047', fontSize: '11px' }) : `<b>${esc(m.senderName)}:</b>`} <span>${esc(m.text)}</span></div>`
                        )
                        .join('')
                }
              </div>
              <form class="lobby-chat-form" data-lobby-chat-form>
                <input type="text" class="game-input lobby-chat-inp" data-lobby-chat-input maxlength="100" placeholder="Chat..." aria-label="Lobby chat message" value="${esc(prevDraft)}" />
                <button type="submit" class="btn-icon-sq lobby-chat-send" aria-label="Send lobby message">${iconSvg('send', 15)}</button>
              </form>
            </div>`
          : ''
      }
    `;

    const styleTabHtml = `
      <div class="dock-section">
        <div class="cosmetic-group">
          <div class="field-lbl">VISOR TINT</div>
          <div class="mini-swatches">
            ${tints
              .map(
                (vt) =>
                  `<button type="button" class="visor-dot ${prefs.visorTint === vt ? 'is-active' : ''}" data-visor="${vt}" style="background:${VISOR_TINTS[vt].mid}" aria-label="${VISOR_TINTS[vt].label} visor" title="${VISOR_TINTS[vt].label}"></button>`
              )
              .join('')}
          </div>
        </div>

        <div class="cosmetic-group">
          <div class="field-lbl">HAT</div>
          <div class="mini-tabs wrap-tabs">
            ${HAT_OPTIONS.map(
              (h) =>
                `<button type="button" class="mini-tab ${prefs.hat === h.id ? 'is-active' : ''}" data-hat="${h.id}">${h.label}</button>`
            ).join('')}
          </div>
        </div>

        <div class="cosmetic-group">
          <div class="field-lbl">BADGE STYLE</div>
          <div class="mini-tabs">
            ${badges
              .map(
                (bs) =>
                  `<button type="button" class="mini-tab ${prefs.badgeStyle === bs ? 'is-active' : ''}" data-badge="${bs}">${bs.toUpperCase()}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="cosmetic-group">
          <div class="field-lbl">MEETING CARD</div>
          <div class="mini-tabs wrap-tabs">
            ${CARD_STYLES.map(
              (cs) =>
                `<button type="button" class="mini-tab card-preview-chip card-${cs.id} ${prefs.cardStyle === cs.id ? 'is-active' : ''}" data-card="${cs.id}">${cs.label}</button>`
            ).join('')}
          </div>
        </div>
      </div>
    `;

    const rulesTabHtml = `
      <div class="dock-section">
        <div class="rules-group-title">MATCH SETUP</div>
        <div class="settings-grid ${isNetworked && !isHost ? 'is-locked' : ''}">
          ${sliderRow('playerCount', 'Crew Size', s.playerCount, 4, 10, 1, '')}
          ${sliderRow('impostorCount', 'Impostors', s.impostorCount, 1, Math.max(1, Math.min(3, Math.floor((s.playerCount - 1) / 2))), 1, '')}
          ${sliderRow('tasksPerPlayer', 'Tasks per Crew', s.tasksPerPlayer, 3, 7, 1, '')}
          ${sliderRow('commonTasks', 'Shared Tasks', s.commonTasks, 0, 2, 1, '')}
          ${sliderRow('emergencyMeetings', 'Emergency Calls', s.emergencyMeetings, 0, 3, 1, '')}
          <label class="toggle-row"><span>Fill Empty Seats (Bots)</span><input type="checkbox" data-toggle="botBackfill" ${s.botBackfill !== false ? 'checked' : ''} /></label>
        </div>
      </div>

      <div class="dock-section">
        <div class="rules-group-title">PACING & VISION</div>
        <div class="settings-grid ${isNetworked && !isHost ? 'is-locked' : ''}">
          ${sliderRow('visionMultiplier', 'Vision Range', s.visionMultiplier, 0.6, 1.5, 0.1, 'x')}
          ${sliderRow('speedMultiplier', 'Walk Speed', s.speedMultiplier, 0.8, 1.4, 0.1, 'x')}
          ${sliderRow('eliminateCooldown', 'Tag Cooldown', s.eliminateCooldown, 10, 45, 5, 's')}
          <div class="select-row">
            <span>Tag Range</span>
            <select data-select="tagDistance" class="game-select">
              <option value="short" ${s.tagDistance === 'short' ? 'selected' : ''}>SHORT</option>
              <option value="medium" ${s.tagDistance === 'medium' ? 'selected' : ''}>MEDIUM</option>
              <option value="long" ${s.tagDistance === 'long' ? 'selected' : ''}>LONG</option>
            </select>
          </div>
          ${sliderRow('discussionTime', 'Discussion Time', s.discussionTime, 0, 30, 5, 's')}
          ${sliderRow('votingTime', 'Voting Time', s.votingTime, 15, 90, 5, 's')}
        </div>
      </div>

      <div class="dock-section">
        <div class="rules-group-title">FAIR PLAY</div>
        <div class="settings-grid ${isNetworked && !isHost ? 'is-locked' : ''}">
          <div class="select-row">
            <span>Task Bar Updates</span>
            <select data-select="taskBarUpdates" class="game-select">
              <option value="always" ${s.taskBarUpdates === 'always' ? 'selected' : ''}>ALWAYS</option>
              <option value="meetings" ${s.taskBarUpdates === 'meetings' ? 'selected' : ''}>MEETINGS</option>
              <option value="never" ${s.taskBarUpdates === 'never' ? 'selected' : ''}>NEVER</option>
            </select>
          </div>
          <label class="toggle-row"><span>Visual Tasks</span><input type="checkbox" data-toggle="visualTasks" ${s.visualTasks ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Confirm Ejects</span><input type="checkbox" data-toggle="confirmEjects" ${s.confirmEjects ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Anonymous Votes</span><input type="checkbox" data-toggle="anonymousVotes" ${s.anonymousVotes ? 'checked' : ''} /></label>
        </div>
      </div>

      <div class="dock-section">
        <div class="rules-group-title">SPECIAL ROLES <small>(Optional)</small></div>
        <div class="settings-grid ${isNetworked && !isHost ? 'is-locked' : ''}">
          <label class="toggle-row"><span>Medic <small class="role-hint">Scan bodies once</small></span><input type="checkbox" data-toggle="enableMedic" ${s.enableMedic ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Engineer <small class="role-hint">Timed vent access</small></span><input type="checkbox" data-toggle="enableEngineer" ${s.enableEngineer ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Noisemaker <small class="role-hint">Alert ping when downed</small></span><input type="checkbox" data-toggle="enableNoisemaker" ${s.enableNoisemaker ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Shapeshifter <small class="role-hint">Disguise as crew</small></span><input type="checkbox" data-toggle="enableShapeshifter" ${s.enableShapeshifter ? 'checked' : ''} /></label>
        </div>
      </div>
    `;

    this.lobbyEl.innerHTML = `
      <div class="lobby-walk-hint">Walk around with WASD / Arrows</div>
      <aside class="lobby-dock">
        <div class="dock-top">
          <button type="button" class="btn-icon-sq" data-back aria-label="Back to menu">${iconSvg('back', 18)}</button>
          <div class="dock-heading">
            <div class="dock-title-row">
              <span class="dock-title">${isF4T ? 'FREE4TALK' : roomCode ? `ROOM ${esc(roomCode)}` : 'LOBBY'}</span>
              ${!isF4T && roomCode ? `<button type="button" class="copy-code-btn" data-copy-code="${esc(roomCode)}">COPY</button>` : ''}
            </div>
            <span class="dock-count">${players.length}/${s.playerCount} CREW${isNetworked ? ` <b class="online-role-pill">${isHost ? 'HOST' : 'GUEST'}</b>${!isF4T && pingMs !== null ? ` <b class="online-ping-pill">${pingMs}ms</b>` : ''}` : ''}</span>
          </div>
          <div class="dock-top-actions">
            <button type="button" class="btn-icon-sq" data-lobby-howto aria-label="How to play" title="How to play">${iconSvg('help', 18)}</button>
            <button type="button" class="btn-icon-sq" data-settings aria-label="Settings" title="Settings">${iconSvg('settings', 18)}</button>
          </div>
        </div>

        <div class="dock-identity">
          <div class="suit-preview-row">
            <div class="preview-box" data-preview>${suitPortraitSvg(prefs.suitIndex, 50, prefs.visorTint, prefs.hat)}</div>
            <div class="preview-meta">
              ${
                isF4T && free4talkMeId
                  ? `<div class="field-lbl">YOUR PROFILE</div>
                     <div class="f4t-me-badge">${profileIframeHtml('avatar', free4talkMeId, { width: '24px', height: '24px' })}${profileIframeHtml('name', free4talkMeId, { width: '120px', height: '20px', color: '#fde047', fontSize: '13px' })}</div>`
                  : `<label class="field-lbl" for="pilot-name">CALLSIGN</label>
                     <input id="pilot-name" class="game-input" data-name maxlength="14" value="${esc(prevNameDraft)}" />`
              }
            </div>
          </div>

          <div class="suit-picker">
            ${SUIT_PALETTES.map((sp, idx) => {
              const taken = takenSuits.has(idx);
              return `<button type="button" class="suit-btn ${idx === prefs.suitIndex ? 'is-active' : ''} ${taken ? 'is-taken' : ''}" data-suit="${idx}" style="--sc:${sp.body}" aria-label="${sp.name} suit${taken ? ' (taken)' : ''}" title="${taken ? 'Taken' : sp.name}" ${taken ? 'disabled' : ''}>
                  ${suitPortraitSvg(idx, 28, prefs.visorTint, prefs.hat)}
                </button>`;
            }).join('')}
          </div>
        </div>

        <div class="dock-tabs dock-tabs-3" role="tablist" aria-label="Lobby sections">
          <button type="button" class="dock-tab ${this.lobbyTab === 'match' ? 'is-active' : ''}" data-ltab="match" role="tab" aria-selected="${this.lobbyTab === 'match'}">MATCH</button>
          <button type="button" class="dock-tab ${this.lobbyTab === 'style' ? 'is-active' : ''}" data-ltab="style" role="tab" aria-selected="${this.lobbyTab === 'style'}">STYLE</button>
          <button type="button" class="dock-tab ${this.lobbyTab === 'rules' ? 'is-active' : ''}" data-ltab="rules" role="tab" aria-selected="${this.lobbyTab === 'rules'}">RULES</button>
        </div>

        <div class="dock-scroll">
          ${this.lobbyTab === 'match' ? matchTabHtml : this.lobbyTab === 'style' ? styleTabHtml : rulesTabHtml}
        </div>

        <div class="dock-footer">
          ${
            isHost
              ? `<button type="button" class="btn-chunky btn-play start-btn" data-start>${iconSvg('play', 20)}<span>START MATCH</span></button>`
              : `<div class="waiting-host">Waiting for host to start...</div>`
          }
        </div>
      </aside>
    `;

    this.lobbyEl.querySelector('[data-back]')?.addEventListener('click', () => this.cb.onBackToMenu());
    this.lobbyEl.querySelector('[data-lobby-howto]')?.addEventListener('click', () => this.openHowToModal());
    this.lobbyEl.querySelector('[data-settings]')?.addEventListener('click', () => this.openSettings(prefs, false, isHost));
    this.lobbyEl.querySelector('[data-start]')?.addEventListener('click', () => this.cb.onStartMatch());
    this.lobbyEl.querySelector('[data-copy-code]')?.addEventListener('click', (e) => {
      const code = (e.currentTarget as HTMLElement).dataset.copyCode;
      if (code) this.cb.onCopyRoomCode?.(code);
    });
    this.lobbyEl.querySelectorAll('[data-kick]').forEach((b) => {
      b.addEventListener('click', () => {
        const tid = (b as HTMLElement).dataset.kick;
        if (tid) this.cb.onKickPlayer?.(tid);
      });
    });

    if (isNetworked && !isHost) {
      this.lobbyEl.querySelectorAll('.settings-grid input, .settings-grid select').forEach((el) => {
        (el as HTMLInputElement | HTMLSelectElement).disabled = true;
      });
    }

    const scrollEl = this.lobbyEl.querySelector('.dock-scroll');
    if (scrollEl && prevScroll > 0) scrollEl.scrollTop = prevScroll;

    const lList = this.lobbyEl.querySelector('[data-lobby-chat-list]');
    if (lList) {
      lList.scrollTop = prevChatNearBottom ? lList.scrollHeight : prevChatScroll;
    }
    const lForm = this.lobbyEl.querySelector('[data-lobby-chat-form]');
    const lInp = this.lobbyEl.querySelector('[data-lobby-chat-input]') as HTMLInputElement | null;
    if (hadChatFocus && lInp) {
      lInp.focus();
      const sStart = prevChatSelStart ?? lInp.value.length;
      const sEnd = prevChatSelEnd ?? sStart;
      lInp.setSelectionRange(sStart, sEnd);
    }
    lForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!lInp) return;
      const val = lInp.value.trim();
      if (!val) return;
      lInp.value = '';
      this.cb.onLobbyChat?.(val);
    });

    const nameInp = this.lobbyEl.querySelector('[data-name]') as HTMLInputElement | null;
    if (hadNameFocus && nameInp) {
      nameInp.focus();
      const sStart = prevNameSelStart ?? nameInp.value.length;
      const sEnd = prevNameSelEnd ?? sStart;
      nameInp.setSelectionRange(sStart, sEnd);
    }
    nameInp?.addEventListener('change', () => {
      this.cb.onUpdatePrefs({ playerName: nameInp.value.trim().slice(0, 14) || 'Pilot' });
    });

    this.lobbyEl.querySelectorAll('[data-suit]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdatePrefs({ suitIndex: Number((b as HTMLElement).dataset.suit) }));
    });
    this.lobbyEl.querySelectorAll('[data-visor]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdatePrefs({ visorTint: (b as HTMLElement).dataset.visor as VisorTint }));
    });
    this.lobbyEl.querySelectorAll('[data-badge]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdatePrefs({ badgeStyle: (b as HTMLElement).dataset.badge as BadgeStyle }));
    });
    this.lobbyEl.querySelectorAll('[data-hat]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdatePrefs({ hat: (b as HTMLElement).dataset.hat as HatId }));
    });
    this.lobbyEl.querySelectorAll('[data-card]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onUpdatePrefs({ cardStyle: (b as HTMLElement).dataset.card as CardStyle }));
    });
    this.lobbyEl.querySelectorAll('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const mode = (b as HTMLElement).dataset.preset;
        if (mode === 'kids') {
          this.cb.onUpdateSettings({
            playerCount: 6,
            impostorCount: 1,
            tasksPerPlayer: 3,
            commonTasks: 0,
            visionMultiplier: 1.3,
            eliminateCooldown: 30,
            discussionTime: 10,
            votingTime: 45,
            speedMultiplier: 1.1,
            visualTasks: true,
            confirmEjects: true,
            anonymousVotes: false,
            taskBarUpdates: 'always',
            tagDistance: 'short',
            enableMedic: false,
            enableEngineer: false,
            enableNoisemaker: false,
            enableShapeshifter: false,
            emergencyMeetings: 2,
            botBackfill: true,
          });
        } else if (mode === 'classic') {
          this.cb.onUpdateSettings({
            playerCount: 6,
            impostorCount: 1,
            tasksPerPlayer: 4,
            commonTasks: 1,
            visionMultiplier: 1.1,
            eliminateCooldown: 24,
            discussionTime: 10,
            votingTime: 45,
            speedMultiplier: 1,
            visualTasks: true,
            confirmEjects: true,
            anonymousVotes: false,
            taskBarUpdates: 'always',
            tagDistance: 'medium',
            enableMedic: false,
            enableEngineer: false,
            enableNoisemaker: false,
            enableShapeshifter: false,
            emergencyMeetings: 1,
            botBackfill: true,
          });
        } else if (mode === 'expert') {
          this.cb.onUpdateSettings({
            playerCount: 10,
            impostorCount: 2,
            tasksPerPlayer: 6,
            commonTasks: 2,
            visionMultiplier: 0.8,
            eliminateCooldown: 18,
            discussionTime: 15,
            votingTime: 60,
            speedMultiplier: 1,
            visualTasks: false,
            confirmEjects: false,
            anonymousVotes: true,
            taskBarUpdates: 'meetings',
            tagDistance: 'medium',
            enableMedic: true,
            enableEngineer: true,
            enableNoisemaker: true,
            enableShapeshifter: true,
            emergencyMeetings: 1,
            botBackfill: true,
          });
        }
      });
    });

    this.lobbyEl.querySelectorAll('[data-ltab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.lobbyTab = (b as HTMLElement).dataset.ltab as 'match' | 'style' | 'rules';
        this.renderLobby(prefs, players, roomCode, isHost, pingMs, lobbyMessages, free4talkMeId);
        const scroller = this.lobbyEl.querySelector('.dock-scroll');
        if (scroller) scroller.scrollTop = 0;
      });
    });

    // Live numeric update on `input` without destroying DOM or losing scroll/focus!
    this.lobbyEl.querySelectorAll('[data-setting]').forEach((inp) => {
      const el = inp as HTMLInputElement;
      const unit = el.dataset.unit ?? '';
      const step = Number(el.step) || 1;
      el.addEventListener('input', () => {
        const lbl = el.parentElement?.querySelector('strong');
        if (lbl) lbl.textContent = `${step < 1 ? Number(el.value).toFixed(1) : el.value}${unit}`;
      });
      el.addEventListener('change', () => {
        const key = el.dataset.setting as keyof GameSettings;
        const val = Number(el.value);
        if (key === 'playerCount') {
          const maxImp = Math.max(1, Math.min(3, Math.floor((val - 1) / 2)));
          if (s.impostorCount > maxImp) {
            this.cb.onUpdateSettings({ playerCount: val, impostorCount: maxImp });
            return;
          }
        }
        this.cb.onUpdateSettings({ [key]: val });
      });
    });

    this.lobbyEl.querySelectorAll('[data-toggle]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const key = (inp as HTMLElement).dataset.toggle as
          | 'visualTasks'
          | 'confirmEjects'
          | 'anonymousVotes'
          | 'botBackfill'
          | 'enableMedic'
          | 'enableEngineer'
          | 'enableNoisemaker'
          | 'enableShapeshifter';
        this.cb.onUpdateSettings({ [key]: (inp as HTMLInputElement).checked });
      });
    });

    this.lobbyEl.querySelectorAll('[data-select]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const key = (sel as HTMLElement).dataset.select as 'taskBarUpdates' | 'tagDistance';
        const val = (sel as HTMLSelectElement).value;
        if (key === 'taskBarUpdates') {
          this.cb.onUpdateSettings({ taskBarUpdates: val as TaskBarMode });
        } else {
          this.cb.onUpdateSettings({ tagDistance: val as TagDistanceMode });
        }
      });
    });
  }

  showRoleReveal(role: Role, subRole: SubRole, allies: Player[], suitIndex: number, visorTint: VisorTint = 'sky'): void {
    const isImp = role === 'IMPOSTOR';
    const subTag =
      subRole === 'MEDIC'
        ? ' - MEDIC'
        : subRole === 'ENGINEER'
          ? ' - ENGINEER'
          : subRole === 'NOISEMAKER'
            ? ' - NOISEMAKER'
            : subRole === 'SHAPESHIFTER'
              ? ' - SHIFTER'
              : '';
    const allyNamesHtml = allies
      .map((a) => (a.f4tId ? profileIframeHtml('name', a.f4tId, { width: '90px', height: '16px', color: '#fca5a5', fontSize: '12px' }) : esc(a.name)))
      .join(', ');
    const desc = isImp
      ? subRole === 'SHAPESHIFTER'
        ? allies.length > 0
          ? `Ally: ${allyNamesHtml} - Morph into crewmates, sabotage systems, and avoid getting voted out.`
          : 'Morph into crewmates, sabotage systems, and avoid getting voted out.'
        : allies.length > 0
          ? `Ally: ${allyNamesHtml} - Eliminate crew and sabotage.`
          : 'Fake tasks, sabotage systems, and outnumber the crew.'
      : subRole === 'MEDIC'
        ? 'Finish tasks and SCAN one downed body to check when it happened.'
        : subRole === 'ENGINEER'
          ? 'Finish tasks and use timed VENTS to check rooms.'
          : subRole === 'NOISEMAKER'
            ? 'Finish tasks. Your location pings the crew if you are downed.'
            : 'Finish your tasks or vote out the Impostor.';

    this.bannerEl.innerHTML = `
      <div class="reveal-card ${isImp ? 'is-imp' : 'is-crew'}">
        <div class="reveal-kicker">${isImp ? 'SECRET ASSIGNMENT' : 'STATION CREW'}</div>
        <h2 class="reveal-title">${isImp ? 'IMPOSTOR' : `CREWMATE${subTag}`}</h2>
        <div class="reveal-avatar">${suitPortraitSvg(suitIndex, 88, visorTint)}</div>
        <p class="reveal-sub">${isImp && allies.length > 0 ? desc : esc(desc)}</p>
      </div>
    `;
    this.bannerEl.classList.remove('hidden');
  }

  showMeetingBanner(reason: 'emergency' | 'body', suitIndex: number, name: string, visorTint: VisorTint = 'sky'): void {
    this.bannerEl.innerHTML = `
      <div class="slam-banner ${reason === 'body' ? 'is-body' : 'is-call'}">
        <div class="spotlight-sweep"></div>
        <div class="slam-kicker">${reason === 'body' ? 'REPORT RECEIVED' : 'ALERT SOUNDED'}</div>
        <div class="slam-title">${reason === 'body' ? 'BODY REPORTED' : 'EMERGENCY MEETING'}</div>
        <div class="slam-avatar">${suitPortraitSvg(suitIndex, 80, visorTint)}</div>
        <div class="slam-name">${esc(name)}</div>
      </div>
    `;
    this.bannerEl.classList.remove('hidden');
  }

  showEjectionCaption(ej: EjectionState): void {
    this.clearEjectTimer();
    let fullLine = 'No one was ejected.';
    if (ej.reason === 'tie') fullLine = 'Tie vote. No one was ejected.';
    if (ej.reason === 'voted' && ej.ejectedName) {
      if (ej.confirmed) {
        const base = `${ej.ejectedName} was ${ej.wasImpostor ? 'an Impostor.' : 'not an Impostor.'}`;
        const rem =
          ej.impostorsRemaining !== undefined
            ? ` ${ej.impostorsRemaining} Impostor${ej.impostorsRemaining === 1 ? '' : 's'} remain${ej.impostorsRemaining === 1 ? 's' : ''}.`
            : '';
        fullLine = `${base}${rem}`;
      } else {
        fullLine = `${ej.ejectedName} was ejected.`;
      }
    }

    this.ejectEl.innerHTML = `<div class="eject-caption" data-cap></div>`;
    this.ejectEl.classList.remove('hidden');
    const cap = this.ejectEl.querySelector('[data-cap]')!;
    let idx = 0;
    this.ejectTextTimer = window.setInterval(() => {
      idx++;
      cap.textContent = fullLine.slice(0, idx);
      if (idx >= fullLine.length) this.clearEjectTimer();
    }, 42);
  }

  hideEjectionCaption(): void {
    this.clearEjectTimer();
    this.ejectEl.classList.add('hidden');
  }

  private clearEjectTimer(): void {
    if (this.ejectTextTimer !== null) {
      window.clearInterval(this.ejectTextTimer);
      this.ejectTextTimer = null;
    }
  }

  showResults(res: MatchResult, players: Player[], localRole: Role, isHost = true, autoResetSec = 20): void {
    this.clearResultsTimer();
    const won = res.winner === localRole;
    const imps = players.filter((p) => res.impostorIds.includes(p.id));
    const reasonText: Record<MatchResult['reason'], string> = {
      CREW_TASKS: 'All station tasks completed.',
      CREW_VOTE: 'All Impostors discovered.',
      IMPOSTOR_OUTNUMBER: 'Impostors took control of Aegis Station.',
      IMPOSTOR_REACTOR: 'Station core went critical.',
    };

    this.bannerEl.innerHTML = `
      <div class="results-card ${won ? 'is-win' : 'is-loss'}">
        <div class="reveal-kicker">${res.winner === 'CREW' ? 'CREW VICTORY' : 'IMPOSTOR VICTORY'}</div>
        <h2 class="reveal-title">${won ? 'YOU WIN' : 'DEFEAT'}</h2>
        <p class="reveal-sub">${reasonText[res.reason]}</p>

        <div class="results-imps">
          ${imps
            .map(
              (p) =>
                `<div class="res-chip">${suitPortraitSvg(p.suitIndex, 42, p.visorTint, p.hat)}<span>${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '92px', height: '16px', color: '#f8fafc', fontSize: '12px', textAlign: 'center' }) : esc(p.name)}</span><small>IMPOSTOR</small></div>`
            )
            .join('')}
        </div>

        <div class="results-scoreboard">
          ${players
            .map((p) => {
              const isImp = res.impostorIds.includes(p.id);
              const sub = p.subRole && p.subRole !== 'STANDARD' ? ` / ${esc(p.subRole)}` : '';
              const status = p.alive ? 'ALIVE' : p.ejected ? 'EJECTED' : 'DOWN';
              const done = p.tasks.length > 0 ? p.tasks.filter((t) => t.completed).length : (p.netTasksDone ?? 0);
              const tot = p.tasks.length > 0 ? p.tasks.length : (p.netTasksTotal ?? 0);
              const taskTxt = isImp ? 'FAKE' : tot > 0 ? `${done}/${tot}` : '-';
              return `
                <div class="sb-row ${isImp ? 'is-imp' : ''} ${!p.alive ? 'is-out' : ''}">
                  <span class="sb-name">${suitPortraitSvg(p.suitIndex, 20, p.visorTint, p.hat)}<b>${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '88px', height: '15px', color: '#f8fafc', fontSize: '11px' }) : esc(p.name)}</b></span>
                  <span class="sb-role">${isImp ? 'IMPOSTOR' : 'CREW'}${sub}</span>
                  <span class="sb-tasks">${taskTxt}</span>
                  <span class="sb-status">${status}</span>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="results-stats">
          <span>TASKS ${res.tasksDone}/${res.tasksTotal}</span>
          <span>TIME ${res.durationSec}s</span>
        </div>

        <div class="results-countdown" data-res-cd>Returning to lobby in ${autoResetSec}s...</div>

        <div class="results-actions">
          ${
            isHost
              ? `<button type="button" class="btn-chunky btn-play" data-replay>${iconSvg('refresh', 18)}<span>PLAY AGAIN</span></button>
                 <button type="button" class="btn-chunky btn-steel" data-tolobby>LOBBY</button>`
              : `<div class="waiting-host">Waiting for host...</div>`
          }
        </div>
      </div>
    `;
    this.bannerEl.classList.remove('hidden');
    this.bannerEl.querySelector('[data-replay]')?.addEventListener('click', () => this.cb.onPlayAgain());
    this.bannerEl.querySelector('[data-tolobby]')?.addEventListener('click', () => this.cb.onReturnLobby());

    let remain = autoResetSec;
    const cdEl = this.bannerEl.querySelector('[data-res-cd]');
    this.resultsTimer = window.setInterval(() => {
      remain = Math.max(0, remain - 1);
      if (cdEl) cdEl.textContent = remain > 0 ? `Returning to lobby in ${remain}s...` : 'Returning to lobby...';
      if (remain <= 0) this.clearResultsTimer();
    }, 1000);
  }

  private clearResultsTimer(): void {
    if (this.resultsTimer !== null) {
      window.clearInterval(this.resultsTimer);
      this.resultsTimer = null;
    }
  }

  hideBanner(): void {
    this.clearResultsTimer();
    this.bannerEl.classList.add('hidden');
  }

  get isSettingsOpen(): boolean {
    return !this.settingsEl.classList.contains('hidden');
  }

  openSettings(prefs: SavedPrefs, inGame = false, isHost = true): void {
    this.clearDisarmTimers();
    const onMainMenu = !inGame && !this.menuEl.classList.contains('hidden');
    const volPct = Math.round((prefs.masterVolume ?? 0.7) * 100);
    this.settingsEl.innerHTML = `
      <div class="game-dialog settings-card">
        <div class="dialog-header">
          <span class="dialog-title">SETTINGS</span>
          <button type="button" class="btn-icon-sq" data-close aria-label="Close settings">${iconSvg('close', 18)}</button>
        </div>
        <div class="settings-list">
          <div class="slider-row">
            <span>Master Volume <strong data-vol-lbl>${volPct}%</strong></span>
            <input type="range" min="0" max="100" step="5" value="${volPct}" data-vol />
          </div>
          <label class="toggle-row"><span>Sound Effects</span><input type="checkbox" data-pref="sfxEnabled" ${prefs.sfxEnabled ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Touch Haptics</span><input type="checkbox" data-pref="hapticsEnabled" ${prefs.hapticsEnabled ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Fixed Joystick (Mobile)</span><input type="checkbox" data-pref="joystickEnabled" ${prefs.joystickEnabled ? 'checked' : ''} /></label>
          <label class="toggle-row"><span>Color Names on Suits</span><input type="checkbox" data-pref="colorblindLabels" ${prefs.colorblindLabels ? 'checked' : ''} /></label>
        </div>
        <div class="settings-actions-grid">
          <button type="button" class="btn-chunky btn-steel" data-open-howto>HOW TO PLAY</button>
          <button type="button" class="btn-chunky btn-steel" data-reset-hints>RESET HINTS</button>
          <button type="button" class="btn-chunky btn-steel" data-reset-stats>RESET STATS</button>
          ${
            inGame && isHost
              ? `<button type="button" class="btn-chunky btn-amber-solid" data-end-match>END MATCH</button>`
              : ''
          }
          ${
            onMainMenu
              ? ''
              : `<button type="button" class="btn-chunky btn-alert" data-leave>MAIN MENU</button>`
          }
        </div>
      </div>
    `;
    this.settingsEl.classList.remove('hidden');

    this.settingsEl.querySelector('[data-close]')?.addEventListener('click', () => this.closeSettings());
    const volInp = this.settingsEl.querySelector('[data-vol]') as HTMLInputElement | null;
    const volLbl = this.settingsEl.querySelector('[data-vol-lbl]');
    volInp?.addEventListener('input', () => {
      const v = Number(volInp.value);
      if (volLbl) volLbl.textContent = `${v}%`;
    });
    volInp?.addEventListener('change', () => {
      const v = Number(volInp.value);
      this.cb.onUpdatePrefs({ masterVolume: v / 100 });
    });

    this.settingsEl.querySelectorAll('[data-pref]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = (el as HTMLElement).dataset.pref as 'sfxEnabled' | 'musicEnabled' | 'hapticsEnabled' | 'colorblindLabels' | 'joystickEnabled';
        this.cb.onUpdatePrefs({ [key]: (el as HTMLInputElement).checked });
      });
    });
    this.settingsEl.querySelector('[data-open-howto]')?.addEventListener('click', () => {
      this.closeSettings();
      this.openHowToModal();
    });
    this.settingsEl.querySelector('[data-reset-hints]')?.addEventListener('click', () => {
      this.cb.onResetHints();
      this.closeSettings();
    });
    this.settingsEl.querySelector('[data-reset-stats]')?.addEventListener('click', () => {
      this.cb.onResetStats?.();
      this.closeSettings();
    });

    // 2-tap safety confirm for END MATCH and MAIN MENU (auto-disarms after 4s)
    let endArmed = false;
    let endTimer: number | null = null;
    const endBtn = this.settingsEl.querySelector('[data-end-match]') as HTMLButtonElement | null;
    endBtn?.addEventListener('click', () => {
      if (!endArmed) {
        endArmed = true;
        endBtn.textContent = 'CONFIRM END?';
        endTimer = window.setTimeout(() => {
          endArmed = false;
          endBtn.textContent = 'END MATCH';
        }, 4000);
        this.disarmTimers.push(endTimer);
        return;
      }
      if (endTimer !== null) window.clearTimeout(endTimer);
      this.closeSettings();
      this.cb.onEndMatch?.();
    });

    let leaveArmed = false;
    let leaveTimer: number | null = null;
    const leaveBtn = this.settingsEl.querySelector('[data-leave]') as HTMLButtonElement | null;
    leaveBtn?.addEventListener('click', () => {
      if (inGame && !leaveArmed) {
        leaveArmed = true;
        leaveBtn.textContent = 'CONFIRM LEAVE?';
        leaveTimer = window.setTimeout(() => {
          leaveArmed = false;
          leaveBtn.textContent = 'MAIN MENU';
        }, 4000);
        this.disarmTimers.push(leaveTimer);
        return;
      }
      if (leaveTimer !== null) window.clearTimeout(leaveTimer);
      this.closeSettings();
      this.cb.onBackToMenu();
    });
  }

  private clearDisarmTimers(): void {
    this.disarmTimers.forEach((id) => window.clearTimeout(id));
    this.disarmTimers = [];
  }

  hasOpenModal(): boolean {
    return !this.settingsEl.classList.contains('hidden') || !this.onlineEl.classList.contains('hidden');
  }

  closeSettings(): void {
    this.clearDisarmTimers();
    this.settingsEl.classList.add('hidden');
    this.onlineEl.classList.add('hidden');
  }

  setScreen(mode: 'MENU' | 'LOBBY' | 'GAME'): void {
    this.menuEl.classList.toggle('hidden', mode !== 'MENU');
    this.lobbyEl.classList.toggle('hidden', mode !== 'LOBBY');
    if (mode !== 'LOBBY') {
      this.lobbyInteracting = false;
      this.pendingLobbyArgs = null;
      if (this.flushTimer !== null) {
        window.clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
    }
  }

  destroy(): void {
    this.clearEjectTimer();
    this.clearResultsTimer();
    this.clearDisarmTimers();
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    window.removeEventListener('pointerup', this.onWindowPointerUpBound);
    window.removeEventListener('pointercancel', this.onWindowPointerUpBound);
    this.menuEl.remove();
    this.lobbyEl.remove();
    this.onlineEl.remove();
    this.bannerEl.remove();
    this.ejectEl.remove();
    this.settingsEl.remove();
  }
}

function sliderRow(
  key: keyof GameSettings,
  label: string,
  val: number,
  min: number,
  max: number,
  step: number,
  unit: string
): string {
  const display = step < 1 ? val.toFixed(1) : String(val);
  return `
    <label class="slider-row">
      <span>${label} <strong>${display}${unit}</strong></span>
      <input type="range" data-setting="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${val}" />
    </label>
  `;
}
