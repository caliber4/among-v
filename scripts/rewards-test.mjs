import assert from 'node:assert/strict';
import { canPersistRoomRewards, isHatUnlocked, loadRoomRewards, recordRoomWin } from '../src/core/rewards.ts';

const store = new Map();
globalThis.window = { localStorage: {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
  removeItem: (key) => store.delete(key),
} };
assert.equal(canPersistRoomRewards(), true);
let rewards = loadRoomRewards();
assert.equal(rewards.wins, 0);
assert.ok(isHatUnlocked('crown', rewards));
assert.ok(!isHatUnlocked('star', rewards));
let recorded = recordRoomWin(rewards, 'f4t:100');
assert.equal(recorded.saved, true);
assert.deepEqual(recorded.unlocked, ['star']);
rewards = loadRoomRewards();
assert.equal(rewards.wins, 1);
assert.equal(recordRoomWin(rewards, 'f4t:100').rewards.wins, 1);
assert.equal(recordRoomWin(rewards, 'f4t:100').duplicate, true);
rewards = recordRoomWin(rewards, 'f4t:101').rewards;
recorded = recordRoomWin(rewards, 'f4t:102');
assert.deepEqual(recorded.unlocked, ['orbit']);
rewards = recordRoomWin(recorded.rewards, 'f4t:103').rewards;
recorded = recordRoomWin(rewards, 'f4t:104');
assert.deepEqual(recorded.unlocked, ['captain']);
assert.equal(loadRoomRewards().wins, 5);
window.localStorage.setItem = () => { throw new Error('Storage blocked'); };
assert.equal(canPersistRoomRewards(), false);
recorded = recordRoomWin(recorded.rewards, 'f4t:105');
assert.equal(recorded.saved, false);
assert.equal(recorded.rewards.wins, 6);
console.log('PASS room rewards, persistence, duplicate results, and blocked storage');
