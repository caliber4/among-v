export type GamePhase =
  | 'LOBBY'
  | 'ROLE_REVEAL'
  | 'PLAYING'
  | 'MEETING_BANNER'
  | 'MEETING'
  | 'VOTING'
  | 'VOTE_REVEAL'
  | 'EJECTION'
  | 'RESULTS'
  | 'RESET';

export type ScreenMode = 'MENU' | 'LOBBY' | 'GAME';

export type Role = 'CREW' | 'IMPOSTOR';
export type SubRole = 'STANDARD' | 'MEDIC' | 'ENGINEER' | 'NOISEMAKER' | 'SHAPESHIFTER';

export type TaskBarMode = 'always' | 'meetings' | 'never';
export type TagDistanceMode = 'short' | 'medium' | 'long';

export type VisorTint = 'sky' | 'gold' | 'rose' | 'mint' | 'violet';
export type BadgeStyle = 'solid' | 'outline' | 'glow';
export type HatId = 'auto' | 'none' | 'antenna' | 'crown' | 'sprout' | 'cap' | 'halo' | 'beanie' | 'star' | 'orbit' | 'captain';
export type CardStyle = 'ivory' | 'stripes' | 'stars' | 'grid' | 'hazard' | 'circuit';

export interface CareerStats {
  matches: number;
  crewWins: number;
  impWins: number;
  tasksDone: number;
  currentStreak: number;
  bestStreak: number;
}

export const HAT_OPTIONS: ReadonlyArray<{ id: HatId; label: string }> = [
  { id: 'auto', label: 'AUTO' },
  { id: 'none', label: 'NONE' },
  { id: 'cap', label: 'CAP' },
  { id: 'crown', label: 'CROWN' },
  { id: 'sprout', label: 'LEAF' },
  { id: 'halo', label: 'HALO' },
  { id: 'antenna', label: 'PING' },
  { id: 'beanie', label: 'KNIT' },
  { id: 'star', label: 'STAR' },
  { id: 'orbit', label: 'ORBIT' },
  { id: 'captain', label: 'CAPTAIN' },
];

export const CARD_STYLES: ReadonlyArray<{ id: CardStyle; label: string }> = [
  { id: 'ivory', label: 'IVORY' },
  { id: 'stripes', label: 'STRIPE' },
  { id: 'stars', label: 'STARS' },
  { id: 'grid', label: 'GRID' },
  { id: 'hazard', label: 'HAZARD' },
  { id: 'circuit', label: 'PCB' },
];

export const VISOR_TINTS: Record<VisorTint, { label: string; top: string; mid: string; deep: string }> = {
  sky: { label: 'Sky', top: '#bae6fd', mid: '#38bdf8', deep: '#0369a1' },
  gold: { label: 'Solar', top: '#fef08a', mid: '#f59e0b', deep: '#92400e' },
  rose: { label: 'Prism', top: '#fbcfe8', mid: '#ec4899', deep: '#831843' },
  mint: { label: 'Jade', top: '#a7f3d0', mid: '#10b981', deep: '#065f46' },
  violet: { label: 'Nova', top: '#ddd6fe', mid: '#8b5cf6', deep: '#4c1d95' },
};

export type SuitEmblem =
  | 'triangle'
  | 'diamond'
  | 'circle'
  | 'square'
  | 'star'
  | 'hexagon'
  | 'cross'
  | 'ring'
  | 'chevron'
  | 'bars';

export type SuitAccessory =
  | 'antenna'
  | 'band'
  | 'sprout'
  | 'goggles'
  | 'crown'
  | 'headset'
  | 'cap'
  | 'halo'
  | 'crest'
  | 'beanie';

export interface SuitPalette {
  id: string;
  name: string;
  body: string;
  shade: string;
  highlight: string;
  emblem: SuitEmblem;
  accessory: SuitAccessory;
}

export const SUIT_PALETTES: readonly SuitPalette[] = [
  { id: 'coral', name: 'Coral', body: '#e11d48', shade: '#9f1239', highlight: '#fb7185', emblem: 'triangle', accessory: 'antenna' },
  { id: 'cobalt', name: 'Cobalt', body: '#2563eb', shade: '#1e3a8a', highlight: '#60a5fa', emblem: 'diamond', accessory: 'band' },
  { id: 'mint', name: 'Mint', body: '#10b981', shade: '#047857', highlight: '#6ee7b7', emblem: 'circle', accessory: 'sprout' },
  { id: 'gold', name: 'Gold', body: '#f59e0b', shade: '#b45309', highlight: '#fcd34d', emblem: 'square', accessory: 'goggles' },
  { id: 'violet', name: 'Violet', body: '#8b5cf6', shade: '#5b21b6', highlight: '#c4b5fd', emblem: 'star', accessory: 'crown' },
  { id: 'cyan', name: 'Cyan', body: '#06b6d4', shade: '#0e7490', highlight: '#67e8f9', emblem: 'hexagon', accessory: 'headset' },
  { id: 'orange', name: 'Amber', body: '#f97316', shade: '#c2410c', highlight: '#fdba74', emblem: 'cross', accessory: 'cap' },
  { id: 'rose', name: 'Rose', body: '#ec4899', shade: '#9d174d', highlight: '#f9a8d4', emblem: 'ring', accessory: 'halo' },
  { id: 'chalk', name: 'Chalk', body: '#e2e8f0', shade: '#94a3b8', highlight: '#f8fafc', emblem: 'chevron', accessory: 'crest' },
  { id: 'lime', name: 'Moss', body: '#84cc16', shade: '#4d7c0f', highlight: '#bef264', emblem: 'bars', accessory: 'beanie' },
];

export type MiniTaskKind =
  | 'wires'
  | 'sequence'
  | 'dial'
  | 'debris'
  | 'switches'
  | 'fuel'
  | 'keycard'
  | 'meteors'
  | 'signal'
  | 'centrifuge';

export type SabotageKind = 'lights' | 'reactor' | 'comms' | 'doors';

export interface GameSettings {
  playerCount: number;        // 4..10
  impostorCount: number;      // 1..3
  tasksPerPlayer: number;     // 3..7
  commonTasks: number;        // 0..2
  visionMultiplier: number;   // 0.6..1.5
  eliminateCooldown: number;  // 10..45s
  discussionTime: number;     // 0..30s
  votingTime: number;         // 15..90s
  speedMultiplier: number;    // 0.8..1.4
  visualTasks: boolean;
  confirmEjects: boolean;
  anonymousVotes: boolean;
  taskBarUpdates: TaskBarMode;
  tagDistance: TagDistanceMode;
  emergencyMeetings: number;  // 0..3
  botBackfill: boolean;       // Fill empty seats with AI bots
  enableCameras: boolean;     // Optional Security Cameras (default off)
  enableMedic: boolean;       // Optional Crew role
  enableEngineer: boolean;    // Optional Crew role (max vent timer + cooldown)
  enableNoisemaker: boolean;  // Optional Crew role (alert beacon on down)
  enableShapeshifter: boolean;// Optional Impostor role (temporary disguise)
}

export const DEFAULT_SETTINGS: GameSettings = {
  playerCount: 6,
  impostorCount: 1,
  tasksPerPlayer: 4,
  commonTasks: 1,
  visionMultiplier: 1.1,
  eliminateCooldown: 24,
  discussionTime: 10,
  votingTime: 45,
  speedMultiplier: 1.0,
  visualTasks: true,
  confirmEjects: true,
  anonymousVotes: false,
  taskBarUpdates: 'always',
  tagDistance: 'medium',
  emergencyMeetings: 1,
  botBackfill: true,
  enableCameras: false,
  enableMedic: false,
  enableEngineer: false,
  enableNoisemaker: false,
  enableShapeshifter: false,
};

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoomDef {
  id: string;
  name: string;
  rect: Rect;
  floorColor: string;
  floorAccent: string;
  labelPos: Vec2;
  tileStyle: 'hex' | 'diag' | 'grid' | 'panel' | 'stripe';
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DoorDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  vertical: boolean;
  roomId: string;
}

export interface DoorState {
  id: string;
  closed: boolean;
  progress: number;
  closesAt: number;
}

export interface CameraDef {
  id: string;
  label: string;
  x: number;
  y: number;
  angle: number;
}

export interface ConsoleDef {
  id: string;
  kind: 'security' | 'admin';
  label: string;
  roomId: string;
  x: number;
  y: number;
}

export interface VentDef {
  id: string;
  roomId: string;
  x: number;
  y: number;
  linksTo: string[];
}

export interface TaskStationDef {
  id: string;
  roomId: string;
  label: string;
  kind: MiniTaskKind;
  x: number;
  y: number;
  visual?: boolean;
  common?: boolean;
}

export interface PropDef {
  id: string;
  roomId: string;
  kind:
    | 'roundTable'
    | 'console'
    | 'pod'
    | 'crate'
    | 'reactorCore'
    | 'bed'
    | 'tank'
    | 'planter'
    | 'terminal'
    | 'shelf'
    | 'holoGlobe'
    | 'conveyor';
  x: number;
  y: number;
  w: number;
  h: number;
  collides: boolean;
  accent?: string;
}

export interface SabotageDef {
  id: SabotageKind;
  label: string;
  fixRoomId: string;
  fixX: number;
  fixY: number;
  fixB?: { x: number; y: number; roomId: string };
  kind: MiniTaskKind;
  countdown?: number;
}

export interface PlayerTaskState {
  stationId: string;
  kind: MiniTaskKind;
  label: string;
  roomId: string;
  completed: boolean;
  common?: boolean;
}

export interface DisguiseLook {
  name: string;
  f4tId?: string;
  suitIndex: number;
  visorTint: VisorTint;
  badgeStyle: BadgeStyle;
  hat?: HatId;
}

export interface Player {
  id: string;
  f4tId?: string;
  name: string;
  suitIndex: number;
  visorTint: VisorTint;
  badgeStyle: BadgeStyle;
  hat?: HatId;
  cardStyle?: CardStyle;
  role: Role;
  subRole: SubRole;
  isBot: boolean;
  isLocal: boolean;
  connected: boolean;
  inMatch?: boolean;
  wantsNextMatch?: boolean;
  seatIndex?: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  lastDirX: number;
  lastDirY: number;
  facingX: number;
  facingY: number;
  walkPhase: number;
  breathPhase: number;
  alive: boolean;
  ejected: boolean;
  inVentId: string | null;
  ventStayTimer: number; // Engineer max vent duration countdown
  eliminateCooldown: number;
  ventCooldown: number;
  morphCooldown: number;
  morphTimer: number;
  disguisePlayerId: string | null; // Shapeshifter disguise target
  disguiseLook?: DisguiseLook | null; // Server-masked visual disguise for non-allies
  emergenciesLeft: number;
  medicScanUsed: boolean;
  tasks: PlayerTaskState[];
  netTasksDone?: number;
  netTasksTotal?: number;
  // Animation states
  stepTimer: number;
  flashTimer: number;
  visualTaskTimer: number;
  lungeTimer: number;
  lungeDirX: number;
  lungeDirY: number;
  trailTimer: number;
}

export interface KillerVisual {
  suitIndex: number;
  visorTint: VisorTint;
  hat?: HatId;
}

export interface DownedBody {
  id: string;
  playerId: string;
  f4tId?: string;
  suitIndex: number;
  name: string;
  x: number;
  y: number;
  roomId: string;
  spawnTime: number;
  scanned: boolean;
  noisemakerUntil?: number; // Pulsing alert beacon timestamp
  killerLook?: KillerVisual;
}

export interface NoiseAlert {
  x: number;
  y: number;
  roomName: string;
  until: number;
}

export interface ChatNameRef {
  name: string;
  f4tId: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderF4tId?: string;
  senderName: string;
  suitIndex: number;
  text: string;
  nameRefs?: ChatNameRef[];
  iconId?: QuickIconId;
  timestamp: number;
  system?: boolean;
  channel: 'all' | 'ghost';
}

export type QuickIconId =
  | 'question'
  | 'check'
  | 'cross'
  | 'alert'
  | 'eye'
  | 'shield'
  | 'arrow'
  | 'bolt'
  | 'search'
  | 'heart';

export interface QuickPhrase {
  id: string;
  label: string;
  icon: QuickIconId;
  text: string;
}

export interface MeetingState {
  callerId: string;
  callerF4tId?: string;
  reason: 'emergency' | 'body';
  bodyId?: string;
  bodyF4tId?: string;
  bodySuitIndex?: number;
  bodyName?: string;
  bodyRoomName?: string;
  votes: Record<string, string>;
  messages: ChatMessage[];
  phaseEndsAt: number;
}

export interface EjectionState {
  ejectedId: string | null;
  ejectedF4tId?: string | null;
  ejectedName: string | null;
  ejectedSuitIndex: number | null;
  ejectedVisorTint?: VisorTint | null;
  ejectedHat?: HatId | null;
  wasImpostor: boolean | null;
  impostorsRemaining?: number;
  reason: 'voted' | 'skip' | 'tie';
  confirmed: boolean;
  votesSnapshot: Record<string, string>;
}

export interface ActiveSabotage {
  id: 'lights' | 'reactor' | 'comms';
  label: string;
  startedAt: number;
  deadline: number | null;
  fixX: number;
  fixY: number;
  fixRoomId: string;
  fixBX?: number;
  fixBY?: number;
  fixBRoomId?: string;
  fixedA: boolean;
  fixedB: boolean;
  kind: MiniTaskKind;
}

export type WinReason =
  | 'CREW_TASKS'
  | 'CREW_VOTE'
  | 'IMPOSTOR_OUTNUMBER'
  | 'IMPOSTOR_REACTOR';

export interface MatchResult {
  winner: Role;
  reason: WinReason;
  impostorIds: string[];
  tasksDone: number;
  tasksTotal: number;
  durationSec: number;
}

export interface ActionAvailability {
  useTarget:
    | { kind: 'task'; task: PlayerTaskState; station: TaskStationDef }
    | { kind: 'emergency' }
    | { kind: 'sabotageFix'; sabotage: ActiveSabotage; node: 'A' | 'B' }
    | { kind: 'console'; consoleDef: ConsoleDef }
    | null;
  reportTarget: DownedBody | null;
  scanTarget: DownedBody | null;
  eliminateTarget: Player | null;
  ventTarget: VentDef | null;
  canMorph: boolean;
  canSabotage: boolean;
  canSabotageSystem: boolean;
  canSabotageDoors: boolean;
  sabotageCooldown: number;
  doorCooldown: number;
}

export interface HintProgress {
  moved: boolean;
  interacted: boolean;
  voted: boolean;
}

export interface SavedPrefs {
  playerName: string;
  suitIndex: number;
  visorTint: VisorTint;
  badgeStyle: BadgeStyle;
  hat: HatId;
  cardStyle: CardStyle;
  sfxEnabled: boolean;
  musicEnabled: boolean;
  masterVolume: number;       // 0..1
  hapticsEnabled: boolean;
  colorblindLabels: boolean;
  joystickEnabled: boolean;
  hintsSeen: HintProgress;
  settings: GameSettings;
}

export interface NetRoomSnapshot {
  code: string;
  hostId: string;
  matchId?: number;
  phase: GamePhase;
  phaseEndsAt?: number;
  settings: GameSettings;
  players: Array<{
    id: string;
    name: string;
    suitIndex: number;
    visorTint?: VisorTint;
    badgeStyle?: BadgeStyle;
    hat?: HatId;
    cardStyle?: CardStyle;
    isBot: boolean;
    connected: boolean;
    inMatch?: boolean;
    wantsNextMatch?: boolean;
    seatIndex?: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    facingX: number;
    facingY: number;
    alive: boolean;
    ejected?: boolean;
    inVentId: string | null;
    disguisePlayerId?: string | null;
    disguiseLook?: DisguiseLook | null;
    eliminateCooldown?: number;
    ventCooldown?: number;
    ventStayTimer?: number;
    morphCooldown?: number;
    morphTimer?: number;
    emergenciesLeft?: number;
    medicScanUsed?: boolean;
    role?: Role;
    subRole?: SubRole;
    tasks?: PlayerTaskState[];
    tasksDone?: number;
    tasksTotal?: number;
    visualTaskTimer?: number;
  }>;
  bodies: DownedBody[];
  noiseAlert?: NoiseAlert | null;
  sabotage: ActiveSabotage | null;
  sabotageCooldown?: number;
  doorCooldown?: number;
  doorsClosedUntil?: number;
  ventAnimations?: Array<{ id: string; remaining: number }>;
  camWatchingCount?: number;
  tasksDone: number;
  tasksTotal: number;
  meeting: MeetingState | null;
  ejection: EjectionState | null;
  result: MatchResult | null;
  lobbyMessages?: Array<{ id: string; senderName: string; text: string; suitIndex: number }>;
  serverTime: number;
}
