import { BadgeStyle, CareerStats, CardStyle, DEFAULT_SETTINGS, GameSettings, HatId, SavedPrefs, TagDistanceMode, TaskBarMode, VisorTint } from '../types';

const STORAGE_KEY = 'amongv_prefs_v3';
const LEGACY_KEY = 'starcrew_prefs_v2';
const STATS_KEY = 'amongv_stats_v1';

const VALID_TINTS: VisorTint[] = ['sky', 'gold', 'rose', 'mint', 'violet'];
const VALID_BADGES: BadgeStyle[] = ['solid', 'outline', 'glow'];
const VALID_HATS: HatId[] = ['auto', 'none', 'antenna', 'crown', 'sprout', 'cap', 'halo', 'beanie', 'star', 'orbit', 'captain'];
const VALID_CARDS: CardStyle[] = ['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit'];
const VALID_TASK_BAR: TaskBarMode[] = ['always', 'meetings', 'never'];
const VALID_TAG_DIST: TagDistanceMode[] = ['short', 'medium', 'long'];

function clampNum(v: unknown, min: number, max: number, fallback: number, round = false): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const c = Math.max(min, Math.min(max, n));
  return round ? Math.round(c) : c;
}

export function sanitizeGameSettings(raw: Partial<GameSettings> | undefined): GameSettings {
  const s = raw ?? {};
  const playerCount = clampNum(s.playerCount, 4, 10, DEFAULT_SETTINGS.playerCount, true);
  const maxImp = Math.max(1, Math.min(3, Math.floor((playerCount - 1) / 2)));
  return {
    playerCount,
    impostorCount: clampNum(s.impostorCount, 1, maxImp, DEFAULT_SETTINGS.impostorCount, true),
    tasksPerPlayer: clampNum(s.tasksPerPlayer, 3, 7, DEFAULT_SETTINGS.tasksPerPlayer, true),
    commonTasks: clampNum(s.commonTasks, 0, 2, DEFAULT_SETTINGS.commonTasks, true),
    visionMultiplier: clampNum(s.visionMultiplier, 0.6, 1.5, DEFAULT_SETTINGS.visionMultiplier),
    eliminateCooldown: clampNum(s.eliminateCooldown, 10, 45, DEFAULT_SETTINGS.eliminateCooldown, true),
    discussionTime: clampNum(s.discussionTime, 0, 30, DEFAULT_SETTINGS.discussionTime, true),
    votingTime: clampNum(s.votingTime, 15, 90, DEFAULT_SETTINGS.votingTime, true),
    speedMultiplier: clampNum(s.speedMultiplier, 0.8, 1.4, DEFAULT_SETTINGS.speedMultiplier),
    visualTasks: typeof s.visualTasks === 'boolean' ? s.visualTasks : DEFAULT_SETTINGS.visualTasks,
    confirmEjects: typeof s.confirmEjects === 'boolean' ? s.confirmEjects : DEFAULT_SETTINGS.confirmEjects,
    anonymousVotes: typeof s.anonymousVotes === 'boolean' ? s.anonymousVotes : DEFAULT_SETTINGS.anonymousVotes,
    taskBarUpdates:
      s.taskBarUpdates && VALID_TASK_BAR.includes(s.taskBarUpdates)
        ? s.taskBarUpdates
        : DEFAULT_SETTINGS.taskBarUpdates,
    tagDistance:
      s.tagDistance && VALID_TAG_DIST.includes(s.tagDistance)
        ? s.tagDistance
        : DEFAULT_SETTINGS.tagDistance,
    emergencyMeetings: clampNum(s.emergencyMeetings, 0, 3, DEFAULT_SETTINGS.emergencyMeetings, true),
    botBackfill: typeof s.botBackfill === 'boolean' ? s.botBackfill : DEFAULT_SETTINGS.botBackfill,
    enableCameras: typeof s.enableCameras === 'boolean' ? s.enableCameras : DEFAULT_SETTINGS.enableCameras,
    enableMedic: typeof s.enableMedic === 'boolean' ? s.enableMedic : DEFAULT_SETTINGS.enableMedic,
    enableEngineer: typeof s.enableEngineer === 'boolean' ? s.enableEngineer : DEFAULT_SETTINGS.enableEngineer,
    enableNoisemaker: typeof s.enableNoisemaker === 'boolean' ? s.enableNoisemaker : DEFAULT_SETTINGS.enableNoisemaker,
    enableShapeshifter: typeof s.enableShapeshifter === 'boolean' ? s.enableShapeshifter : DEFAULT_SETTINGS.enableShapeshifter,
  };
}

export function getDefaultPrefs(): SavedPrefs {
  return {
    playerName: 'Pilot',
    suitIndex: 1,
    visorTint: 'sky',
    badgeStyle: 'outline',
    hat: 'auto',
    cardStyle: 'ivory',
    sfxEnabled: true,
    musicEnabled: true,
    masterVolume: 0.7,
    hapticsEnabled: true,
    colorblindLabels: false,
    joystickEnabled: false,
    hintsSeen: {
      moved: false,
      interacted: false,
      voted: false,
    },
    settings: { ...DEFAULT_SETTINGS },
  };
}

export function loadPrefs(): SavedPrefs {
  const base = getDefaultPrefs();
  try {
    const rawCurrent = window.localStorage.getItem(STORAGE_KEY);
    const raw = rawCurrent || window.localStorage.getItem(LEGACY_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
    const migrated = !rawCurrent;
    return {
      playerName:
        typeof parsed.playerName === 'string' && parsed.playerName.trim()
          ? parsed.playerName.trim().slice(0, 14)
          : base.playerName,
      suitIndex:
        typeof parsed.suitIndex === 'number' && parsed.suitIndex >= 0 && parsed.suitIndex < 10
          ? Math.floor(parsed.suitIndex)
          : base.suitIndex,
      visorTint: parsed.visorTint && VALID_TINTS.includes(parsed.visorTint) ? parsed.visorTint : base.visorTint,
      badgeStyle:
        !migrated && parsed.badgeStyle && VALID_BADGES.includes(parsed.badgeStyle) ? parsed.badgeStyle : 'outline',
      hat: parsed.hat && VALID_HATS.includes(parsed.hat) ? parsed.hat : base.hat,
      cardStyle: parsed.cardStyle && VALID_CARDS.includes(parsed.cardStyle) ? parsed.cardStyle : base.cardStyle,
      sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : base.sfxEnabled,
      musicEnabled: typeof parsed.musicEnabled === 'boolean' ? parsed.musicEnabled : base.musicEnabled,
      masterVolume:
        typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)
          ? Math.max(0, Math.min(1, parsed.masterVolume))
          : base.masterVolume,
      hapticsEnabled: typeof parsed.hapticsEnabled === 'boolean' ? parsed.hapticsEnabled : base.hapticsEnabled,
      colorblindLabels:
        !migrated && typeof parsed.colorblindLabels === 'boolean' ? parsed.colorblindLabels : false,
      joystickEnabled: typeof parsed.joystickEnabled === 'boolean' ? parsed.joystickEnabled : false,
      hintsSeen: {
        moved: Boolean(parsed.hintsSeen?.moved),
        interacted: Boolean(parsed.hintsSeen?.interacted),
        voted: Boolean(parsed.hintsSeen?.voted),
      },
      settings: sanitizeGameSettings(parsed.settings),
    };
  } catch {
    return base;
  }
}

export function savePrefs(prefs: SavedPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function getDefaultStats(): CareerStats {
  return {
    matches: 0,
    crewWins: 0,
    impWins: 0,
    tasksDone: 0,
    currentStreak: 0,
    bestStreak: 0,
  };
}

function safeStatNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function loadStats(): CareerStats {
  const base = getDefaultStats();
  try {
    const raw = window.localStorage.getItem(STATS_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<CareerStats>;
    return {
      matches: safeStatNum(p.matches),
      crewWins: safeStatNum(p.crewWins),
      impWins: safeStatNum(p.impWins),
      tasksDone: safeStatNum(p.tasksDone),
      currentStreak: safeStatNum(p.currentStreak),
      bestStreak: safeStatNum(p.bestStreak),
    };
  } catch {
    return base;
  }
}

export function saveStats(stats: CareerStats): void {
  try {
    window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage errors
  }
}
