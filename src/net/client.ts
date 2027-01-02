import { BadgeStyle, CardStyle, GameSettings, HatId, NetRoomSnapshot, QuickIconId, SabotageKind, VisorTint } from '../types';

export interface NetClientCallbacks {
  onSnapshot: (snap: NetRoomSnapshot) => void;
  onStatus: (status: string) => void;
  onDisconnect: () => void;
}

const TOKEN_STORAGE_KEY = 'starcrew_reconnect_token';
const RETRY_DELAYS_MS = [1000, 2000, 4000, 6000, 8000, 9000];
const MAX_RETRIES = RETRY_DELAYS_MS.length;

/**
 * Authoritative WebSocket multiplayer client with room codes, heartbeat pings,
 * sessionStorage reconnect tokens, automatic drop-reconnect, and clean teardown.
 */
export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private heartbeatId: number | null = null;
  private retryTimerId: number | null = null;
  private cb: NetClientCallbacks;
  private roomCode: string | null = null;
  private playerId: string | null = null;
  private reconnectToken: string | null = null;
  private lastUrl: string | null = null;
  private lastName = 'Pilot';
  private lastSuit = 0;
  private lastVisor: VisorTint = 'sky';
  private lastBadge: BadgeStyle = 'outline';
  private lastHat: HatId = 'auto';
  private lastCard: CardStyle = 'ivory';
  private intentionalClose = false;
  private retryCount = 0;
  private rttMs: number | null = null;

  constructor(cb: NetClientCallbacks) {
    this.cb = cb;
    try {
      this.reconnectToken = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      this.reconnectToken = null;
    }
  }

  get code(): string | null {
    return this.roomCode;
  }

  get id(): string | null {
    return this.playerId;
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  get pingMs(): number | null {
    return this.rttMs;
  }

  connect(
    url: string,
    action: 'host' | 'join',
    name: string,
    suitIndex: number,
    code?: string,
    visorTint: VisorTint = 'sky',
    badgeStyle: BadgeStyle = 'outline',
    hat: HatId = 'auto',
    cardStyle: CardStyle = 'ivory'
  ): void {
    this.disconnect(false);
    this.intentionalClose = false;
    this.lastUrl = url;
    this.lastName = name;
    this.lastSuit = suitIndex;
    this.lastVisor = visorTint;
    this.lastBadge = badgeStyle;
    this.lastHat = hat;
    this.lastCard = cardStyle;
    this.cb.onStatus(this.retryCount > 0 ? `Reconnecting (${this.retryCount}/${MAX_RETRIES})...` : 'Connecting...');

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        ws.send(
          JSON.stringify({
            type: action === 'host' ? 'create_room' : 'join_room',
            name,
            suitIndex,
            visorTint,
            badgeStyle,
            hat,
            cardStyle,
            code: code?.toUpperCase(),
            token: this.reconnectToken,
          })
        );
        ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        this.heartbeatId = window.setInterval(() => {
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
          }
        }, 8000);
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            t?: number;
            playerId?: string;
            token?: string;
            snapshot?: NetRoomSnapshot;
            message?: string;
          };
          if (msg.type === 'pong' && typeof msg.t === 'number') {
            this.rttMs = Math.max(1, Date.now() - msg.t);
            return;
          }
          if (msg.type === 'joined' && msg.playerId && msg.snapshot) {
            this.retryCount = 0;
            this.playerId = msg.playerId;
            this.roomCode = msg.snapshot.code;
            if (msg.token) {
              this.reconnectToken = msg.token;
              try {
                window.sessionStorage.setItem(TOKEN_STORAGE_KEY, msg.token);
              } catch {
                // Ignore storage errors
              }
            }
            this.cb.onStatus(`Connected: ${msg.snapshot.code}`);
            this.cb.onSnapshot(msg.snapshot);
          } else if (msg.type === 'snapshot' && msg.snapshot) {
            this.roomCode = msg.snapshot.code;
            this.cb.onSnapshot(msg.snapshot);
          } else if (msg.type === 'error' && msg.message) {
            if (/removed|not found|room is full|match already in progress/i.test(msg.message)) {
              this.disconnect(false);
              this.clearSession();
              this.cb.onStatus(msg.message);
              this.cb.onDisconnect();
              return;
            }
            this.cb.onStatus(msg.message);
          }
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        if (!this.roomCode) {
          this.cb.onStatus('Server offline. Playing local mode.');
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.cleanupTimers();
        this.ws = null;
        if (!this.intentionalClose && this.lastUrl && this.roomCode && this.retryCount < MAX_RETRIES) {
          const delay = RETRY_DELAYS_MS[this.retryCount] ?? 6000;
          this.retryCount++;
          this.cb.onStatus(`Connection dropped. Reconnecting (${this.retryCount}/${MAX_RETRIES})...`);
          this.retryTimerId = window.setTimeout(() => {
            if (this.lastUrl && this.roomCode) {
              this.connect(
                this.lastUrl,
                'join',
                this.lastName,
                this.lastSuit,
                this.roomCode,
                this.lastVisor,
                this.lastBadge,
                this.lastHat,
                this.lastCard
              );
            }
          }, delay);
          return;
        }
        if (!this.intentionalClose) {
          this.clearSession();
          this.cb.onStatus('Connection lost. Returned to local mode.');
        }
        this.cb.onDisconnect();
      };
    } catch {
      this.clearSession();
      this.cb.onStatus('Unable to reach server. Using local mode.');
      this.cb.onDisconnect();
    }
  }

  sendMove(x: number, y: number, vx: number, vy: number): void {
    this.send({ type: 'move', x, y, vx, vy });
  }

  sendStart(settings: GameSettings): void {
    this.send({ type: 'start_match', settings });
  }

  sendTaskComplete(stationId: string): void {
    this.send({ type: 'task_complete', stationId });
  }

  sendEliminate(targetId: string): void {
    this.send({ type: 'eliminate', targetId });
  }

  sendReport(bodyId: string): void {
    this.send({ type: 'report', bodyId });
  }

  sendScanBody(bodyId: string): void {
    this.send({ type: 'scan_body', bodyId });
  }

  sendSabotage(kind: SabotageKind): void {
    this.send({ type: 'sabotage', kind });
  }

  sendFixSabotage(node: 'A' | 'B'): void {
    this.send({ type: 'fix_sabotage', node });
  }

  sendEmergency(): void {
    this.send({ type: 'emergency' });
  }

  sendVent(ventId: string | null): void {
    this.send({ type: 'vent', ventId });
  }

  sendMorph(targetId: string | null): void {
    this.send({ type: 'morph', targetId });
  }

  sendUpdateSettings(settings: GameSettings): void {
    this.send({ type: 'update_settings', settings });
  }

  sendUpdateProfile(patch: {
    name?: string;
    suitIndex?: number;
    visorTint?: VisorTint;
    badgeStyle?: BadgeStyle;
    hat?: HatId;
    cardStyle?: CardStyle;
  }): void {
    this.send({ type: 'update_profile', ...patch });
  }

  sendKickPlayer(targetId: string): void {
    this.send({ type: 'kick_player', targetId });
  }

  sendKickOut(targetId: string): void {
    this.send({ type: 'kick_out', targetId });
  }

  sendKickIn(targetId: string): void {
    this.send({ type: 'kick_in', targetId });
  }

  sendJoinNext(queued: boolean): void {
    this.send({ type: 'join_next', queued });
  }

  sendSwitchSeat(fromId: string | undefined, toSeat: number): void {
    this.send({ type: 'switch_seat', fromId, toSeat });
  }

  sendReturnLobby(): void {
    this.send({ type: 'return_lobby' });
  }

  sendSkipPhase(): void {
    this.send({ type: 'skip_phase' });
  }

  sendVote(targetId: string): void {
    this.send({ type: 'vote', targetId });
  }

  sendChat(text: string, iconId?: QuickIconId): void {
    this.send({ type: 'chat', text, iconId });
  }

  sendLobbyChat(text: string): void {
    this.send({ type: 'lobby_chat', text });
  }

  sendWatchCams(active: boolean): void {
    this.send({ type: 'watch_cams', active });
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private cleanupTimers(): void {
    if (this.heartbeatId !== null) {
      window.clearInterval(this.heartbeatId);
      this.heartbeatId = null;
    }
    if (this.retryTimerId !== null) {
      window.clearTimeout(this.retryTimerId);
      this.retryTimerId = null;
    }
  }

  private clearSession(): void {
    this.roomCode = null;
    this.playerId = null;
    this.reconnectToken = null;
    this.retryCount = 0;
    this.rttMs = null;
    try {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  disconnect(sendLeave = true): void {
    this.intentionalClose = true;
    this.cleanupTimers();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (sendLeave && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'leave_room' }));
        } catch {
          // Ignore
        }
      }
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    if (sendLeave) {
      this.clearSession();
    }
  }
}
