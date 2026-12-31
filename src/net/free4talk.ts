/**
 * Free4Talk External App Store SDK adapter.
 * Implements the official postMessage protocol (Integration-Guide.md):
 * - Validates event.source === window.parent && event.origin === PARENT_ORIGIN
 * - Sends READY exactly once after listener registration
 * - Receives ME, PARTICIPANT_LIST, DISPLAY_MODE, READY, MESSAGE
 * - Relays reliable actions via TCP and high-frequency movement via UDP
 * - Deterministically elects a fallback host when OWNER leaves
 * - Builds sandboxed official profile iframe URLs (zero manual PII collection)
 */

export type F4TRole = 'OWNER' | 'GUEST';
export type F4TDisplayMode = 'NORMAL' | 'MINIMIZED';

export interface F4TParticipant {
  id: string;
  role: F4TRole;
}

export interface F4TCallbacks {
  onReady: (me: F4TParticipant, participants: F4TParticipant[], displayMode: F4TDisplayMode) => void;
  onParticipantsChange: (participants: F4TParticipant[], hostId: string) => void;
  onDisplayMode: (mode: F4TDisplayMode) => void;
  onMessage: (from: string, data: unknown) => void;
}

const PROD_ORIGINS = ['https://www.free4talk.com', 'https://free4talk.com'];
const DEV_PARENT_ORIGIN = 'http://localhost:6969';

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  const href = window.location.href;
  return href.startsWith('http://localhost:3456/') || href.startsWith('http://127.0.0.1:3456/');
}

function isValidParticipant(value: unknown): value is F4TParticipant {
  if (!value || typeof value !== 'object') return false;
  const p = value as { id?: unknown; role?: unknown };
  return typeof p.id === 'string' && p.id.length > 0 && (p.role === 'OWNER' || p.role === 'GUEST');
}

function sanitizePx(value: string | undefined, fallback: number): string {
  const parsed = value !== undefined ? Number.parseFloat(String(value)) : NaN;
  const px = Math.max(1, Math.round(Number.isFinite(parsed) && parsed > 0 ? parsed : fallback));
  return `${px}px`;
}

export function getFree4TalkOrigin(): string {
  if (typeof window === 'undefined') return PROD_ORIGINS[0];
  if (isLocalDevHost()) return DEV_PARENT_ORIGIN;
  if (typeof document !== 'undefined' && document.referrer) {
    try {
      const refOrigin = new URL(document.referrer).origin;
      if (PROD_ORIGINS.includes(refOrigin)) return refOrigin;
    } catch {
      // Ignore invalid referrer
    }
  }
  return PROD_ORIGINS[0];
}

/** Deterministic host election: prefer OWNER, else lexicographically lowest participant ID. */
export function resolveFree4TalkHost(participants: readonly F4TParticipant[]): string | null {
  if (participants.length === 0) return null;
  const owner = participants.find((p) => p.role === 'OWNER');
  if (owner) return owner.id;
  return [...participants].map((p) => p.id).sort()[0] ?? null;
}

/** Builds an official Free4Talk profile iframe HTML snippet (safe sandbox attributes). */
export function profileIframeHtml(
  type: 'name' | 'avatar',
  participantId: string,
  opts: {
    width?: string;
    height?: string;
    fontSize?: string;
    fontWeight?: string;
    color?: string;
    textAlign?: string;
    whiteSpace?: string;
    overflow?: string;
    textOverflow?: string;
    lineHeight?: string;
  } = {}
): string {
  const origin = getFree4TalkOrigin();
  const params = new URLSearchParams({
    type,
    id: participantId,
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: opts.fontSize ?? '12px',
    fontWeight: opts.fontWeight ?? '800',
    color: opts.color ?? '#0f172a',
    textAlign: opts.textAlign ?? 'left',
    whiteSpace: opts.whiteSpace ?? 'nowrap',
    overflow: opts.overflow ?? 'hidden',
    textOverflow: opts.textOverflow ?? 'ellipsis',
    lineHeight: opts.lineHeight ?? (opts.height ?? '18px'),
  });
  const w = sanitizePx(opts.width, type === 'avatar' ? 28 : 110);
  const h = sanitizePx(opts.height, type === 'avatar' ? 28 : 18);
  const safeSrc = `${origin}/external-app-client.html?${params.toString()}`
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;');
  return `<iframe class="f4t-profile-iframe" src="${safeSrc}" sandbox="allow-scripts allow-same-origin" scrolling="no" style="width:${w};height:${h};border:none;background:transparent;pointer-events:none;vertical-align:middle;display:inline-block;" title="Participant ${type}"></iframe>`;
}

export class Free4TalkBridge {
  private readonly allowedOrigins: ReadonlySet<string>;
  private targetOrigin: string;
  private readonly cb: F4TCallbacks;
  private meData: F4TParticipant | null = null;
  private list: F4TParticipant[] = [];
  private displayModeData: F4TDisplayMode = 'NORMAL';
  private initialized = false;
  private readyReceived = false;
  private participantListReceived = false;
  private readyFallbackTimer: number | null = null;
  private readySent = false;
  private disposed = false;

  constructor(cb: F4TCallbacks) {
    this.cb = cb;
    this.allowedOrigins = isLocalDevHost() ? new Set([DEV_PARENT_ORIGIN]) : new Set(PROD_ORIGINS);
    this.targetOrigin = getFree4TalkOrigin();
  }

  get active(): boolean {
    return this.initialized;
  }

  get me(): F4TParticipant | null {
    return this.meData;
  }

  get participants(): readonly F4TParticipant[] {
    return this.getEffectiveParticipants();
  }

  get hostId(): string | null {
    return resolveFree4TalkHost(this.getEffectiveParticipants());
  }

  get isHost(): boolean {
    return Boolean(this.meData && this.hostId && this.meData.id === this.hostId);
  }

  private getEffectiveParticipants(): F4TParticipant[] {
    if (!this.meData) return [...this.list];
    if (this.list.some((p) => p.id === this.meData!.id)) return [...this.list];
    return [this.meData, ...this.list];
  }

  get displayMode(): F4TDisplayMode {
    return this.displayModeData;
  }

  /** Registers listener and sends READY once if embedded inside an iframe. */
  start(): void {
    if (this.disposed || this.readySent) return;
    if (typeof window === 'undefined' || window.parent === window) return;

    window.addEventListener('message', this.handleMessage);
    this.readySent = true;
    try {
      window.parent.postMessage({ cmd: 'READY' }, this.targetOrigin);
    } catch {
      // Running inside an unrelated iframe origin; stay in standalone mode
    }
  }

  sendTcp(to: string | readonly string[], data: unknown): void {
    this.sendMessage(to, data, 'TCP');
  }

  sendUdp(to: string | readonly string[], data: unknown): void {
    this.sendMessage(to, data, 'UDP');
  }

  broadcastTcp(data: unknown): void {
    const others = this.list.filter((p) => p.id !== this.meData?.id).map((p) => p.id);
    if (others.length > 0) this.sendTcp(others, data);
  }

  broadcastUdp(data: unknown): void {
    const others = this.list.filter((p) => p.id !== this.meData?.id).map((p) => p.id);
    if (others.length > 0) this.sendUdp(others, data);
  }

  private sendMessage(to: string | readonly string[], data: unknown, protocol: 'TCP' | 'UDP'): void {
    if (this.disposed || !this.initialized || !to) return;
    const target = Array.isArray(to) ? to.join('|') : to;
    if (!target) return;
    try {
      window.parent.postMessage(
        {
          cmd: 'MESSAGE',
          protocol,
          to: target,
          data,
        },
        this.targetOrigin
      );
    } catch {
      // Ignore postMessage failure if parent closed
    }
  }

  private clearReadyFallback(): void {
    if (this.readyFallbackTimer !== null) {
      window.clearTimeout(this.readyFallbackTimer);
      this.readyFallbackTimer = null;
    }
  }

  private finishHandshake(): void {
    if (this.disposed || this.initialized || !this.meData) return;
    this.clearReadyFallback();
    this.initialized = true;
    this.cb.onReady(this.meData, this.getEffectiveParticipants(), this.displayModeData);
  }

  private tryCompleteHandshake(): void {
    if (this.disposed || this.initialized) return;
    if (this.readyReceived && this.meData) {
      if (this.participantListReceived) {
        this.finishHandshake();
      } else if (this.readyFallbackTimer === null) {
        this.readyFallbackTimer = window.setTimeout(() => {
          this.readyFallbackTimer = null;
          this.finishHandshake();
        }, 600);
      }
    }
  }

  private handleMessage = (event: MessageEvent): void => {
    if (this.disposed) return;
    if (event.source !== window.parent) return;
    if (!this.allowedOrigins.has(event.origin)) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    this.targetOrigin = event.origin;

    const { cmd, data, from } = msg as { cmd?: string; data?: unknown; from?: string };

    switch (cmd) {
      case 'ME': {
        if (isValidParticipant(data)) {
          this.meData = data;
          if (!this.initialized) {
            this.tryCompleteHandshake();
          } else {
            const hid = this.hostId;
            if (hid) {
              this.cb.onParticipantsChange(this.getEffectiveParticipants(), hid);
            }
          }
        }
        break;
      }
      case 'PARTICIPANT_LIST': {
        if (Array.isArray(data)) {
          this.list = data.filter(isValidParticipant);
          this.participantListReceived = true;
          if (!this.initialized) {
            this.tryCompleteHandshake();
          } else {
            const hid = this.hostId;
            if (hid) {
              this.cb.onParticipantsChange(this.getEffectiveParticipants(), hid);
            }
          }
        }
        break;
      }
      case 'DISPLAY_MODE': {
        if (data === 'NORMAL' || data === 'MINIMIZED') {
          this.displayModeData = data;
          this.cb.onDisplayMode(data);
        }
        break;
      }
      case 'READY': {
        if (!this.initialized) {
          this.readyReceived = true;
          this.tryCompleteHandshake();
        }
        break;
      }
      case 'MESSAGE': {
        if (this.initialized && typeof from === 'string' && from.length > 0) {
          this.cb.onMessage(from, data);
        }
        break;
      }
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearReadyFallback();
    if (this.readySent) {
      window.removeEventListener('message', this.handleMessage);
    }
  }
}
