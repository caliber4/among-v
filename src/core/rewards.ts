import { HatId } from '../types';

const KEY = 'amongv_room_rewards_v1';
const MAX_MATCH_IDS = 100;

export const ROOM_REWARDS: ReadonlyArray<{ hat: HatId; label: string; wins: number }> = [
  { hat: 'star', label: 'STAR', wins: 1 },
  { hat: 'orbit', label: 'ORBIT', wins: 3 },
  { hat: 'captain', label: 'CAPTAIN', wins: 5 },
];

export interface RoomRewards {
  wins: number;
  matchIds: string[];
}

export function canPersistRoomRewards(): boolean {
  try {
    const probe = `${KEY}_storage_check`;
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function loadRoomRewards(): RoomRewards {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<RoomRewards>;
      const wins = typeof data.wins === 'number' && Number.isSafeInteger(data.wins) && data.wins >= 0 ? data.wins : 0;
      const matchIds = Array.isArray(data.matchIds) ? data.matchIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 100).slice(-MAX_MATCH_IDS) : [];
      return { wins, matchIds };
    }
  } catch {
    // Storage can be blocked in an embedded browser.
  }
  return { wins: 0, matchIds: [] };
}

export function isHatUnlocked(hat: HatId, rewards: RoomRewards): boolean {
  const reward = ROOM_REWARDS.find((item) => item.hat === hat);
  return !reward || rewards.wins >= reward.wins;
}

export function recordRoomWin(rewards: RoomRewards, matchId: string): { rewards: RoomRewards; unlocked: HatId[]; saved: boolean; duplicate: boolean } {
  if (!matchId || rewards.matchIds.includes(matchId)) return { rewards, unlocked: [], saved: true, duplicate: true };
  const next = { wins: rewards.wins + 1, matchIds: [...rewards.matchIds, matchId].slice(-MAX_MATCH_IDS) };
  const unlocked = ROOM_REWARDS.filter((item) => item.wins > rewards.wins && item.wins <= next.wins).map((item) => item.hat);
  let saved = false;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    saved = true;
  } catch {
    // Keep progress for this session and tell the player it was not saved.
  }
  return { rewards: next, unlocked, saved, duplicate: false };
}
