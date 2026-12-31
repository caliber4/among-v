import { BadgeStyle, CareerStats, CardStyle, DEFAULT_SETTINGS, HatId, SavedPrefs, VisorTint } from '../types';

const STORAGE_KEY = 'amongv_prefs_v3';
const LEGACY_KEY = 'starcrew_prefs_v2';
const STATS_KEY = 'amongv_stats_v1';

const VALID_TINTS: VisorTint[] = ['sky', 'gold', 'rose', 'mint', 'violet'];
const VALID_BADGES: BadgeStyle[] = ['solid', 'outline', 'glow'];
const VALID_HATS: HatId[] = ['auto', 'none', 'antenna', 'crown', 'sprout', 'cap', 'halo', 'beanie'];
const VALID_CARDS: CardStyle[] = ['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit'];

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
      hintsSeen: {
        moved: Boolean(parsed.hintsSeen?.moved),
        interacted: Boolean(parsed.hintsSeen?.interacted),
        voted: Boolean(parsed.hintsSeen?.voted),
      },
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings ?? {}),
      },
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

export function loadStats(): CareerStats {
  const base = getDefaultStats();
  try {
    const raw = window.localStorage.getItem(STATS_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<CareerStats>;
    return {
      matches: Math.max(0, Number(p.matches) || 0),
      crewWins: Math.max(0, Number(p.crewWins) || 0),
      impWins: Math.max(0, Number(p.impWins) || 0),
      tasksDone: Math.max(0, Number(p.tasksDone) || 0),
      currentStreak: Math.max(0, Number(p.currentStreak) || 0),
      bestStreak: Math.max(0, Number(p.bestStreak) || 0),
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
