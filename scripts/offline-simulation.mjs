import assert from 'node:assert/strict';
import { BotAIController } from '../src/game/ai.ts';
import { GameEngine } from '../src/game/engine.ts';
import { EffectsPool } from '../src/core/pools.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { hasLineOfSight } from '../src/game/lighting.ts';

// Example: BALANCE_SEED_START=2001 BALANCE_PLAYERS=10 BALANCE_IMPOSTORS=2
//   node scripts/run-deduction-tests.mjs scripts/offline-simulation.mjs 500
// Set BALANCE_VISUAL_TASKS=0 to compare rules with visual confirmations disabled.
// These are all-bot matches; their win rates do not predict human outcomes.
const originalRandom = Math.random;
const originalPerformance = globalThis.performance;
let clock = 1000;
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } });
const totals = { CREW: 0, IMPOSTOR: 0, unfinished: 0, reasons: {}, meetings: 0, statements: 0, kills: 0, witnessedKills: 0, visibleVentEvents: 0, impostorEjectionsWithKillClaim: 0, impostorEjectionsWithVentClaim: 0, ejectedCrew: 0, ejectedImpostor: 0, noMeetings: 0, time: 0 };
const count = Number(process.argv[3] || 100);
const seedStart = Number(process.env.BALANCE_SEED_START || 1);
try {
  for (let seed = seedStart; seed < seedStart + count; seed++) {
    let state = seed;
    Math.random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
    clock = 1000;
    const ai = new BotAIController();
    const settings = { ...DEFAULT_SETTINGS, playerCount: Number(process.env.BALANCE_PLAYERS || 6), impostorCount: Number(process.env.BALANCE_IMPOSTORS || 1), visualTasks: process.env.BALANCE_VISUAL_TASKS === undefined ? DEFAULT_SETTINGS.visualTasks : process.env.BALANCE_VISUAL_TASKS !== '0' };
    const engine = new GameEngine(settings, new EffectsPool(), {
      onVent: (p, _id, visible) => {
        if (visible) {
          ai.recordVentSighting(p, engine);
          const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
          if (engine.players.some((other) => other.isBot && other.alive && !other.inVentId && other.role === 'CREW' && other.id !== p.id && other.id !== p.disguisePlayerId && Math.hypot(other.x - p.x, other.y - p.y) < vision && hasLineOfSight(other.x, other.y, p.x, p.y, engine.doors))) totals.visibleVentEvents++;
        }
      },
      onEliminate: (killer, victim) => {
        totals.kills++;
        ai.recordElimination(killer, victim, engine);
        const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
        if (engine.players.some((other) => other.isBot && other.alive && !other.inVentId && other.role === 'CREW' && other.id !== killer.id && other.id !== killer.disguisePlayerId && Math.hypot(other.x - killer.x, other.y - killer.y) <= vision && Math.hypot(other.x - victim.x, other.y - victim.y) <= vision && hasLineOfSight(other.x, other.y, killer.x, killer.y, engine.doors) && hasLineOfSight(other.x, other.y, victim.x, victim.y, engine.doors))) totals.witnessedKills++;
      },
      onVisualTask: p => ai.recordVisualTask(p, engine),
      onMeetingStart: () => ai.prepareMeeting(engine),
    });
    engine.setupLobbyRoster('Pilot', 1, settings);
    engine.startMatch();
    for (const p of engine.players) p.isBot = true;
    let playing = true, meetingAt = 0, matchMeetings = 0;
    let lastMeeting = null;
    let seenMessages = new Set();
    for (let step = 0; step < 43200 && !engine.result; step++) {
      clock += 1000 / 60;
      if (playing) {
        ai.updatePlaying(engine, 1 / 60, (reporter, id) => {
          const body = engine.bodies.find((b) => b.id === id);
          if (body && playing) { engine.startMeeting(reporter, 'body', body); totals.meetings++; matchMeetings++; playing = false; meetingAt = clock; }
        });
        if (playing) engine.tickPlaying(1 / 60);
      } else {
        if (engine.meeting !== lastMeeting) { lastMeeting = engine.meeting; seenMessages = new Set(); }
        const voting = clock - meetingAt >= engine.settings.discussionTime * 1000;
        ai.updateMeeting(engine, voting);
        for (const m of engine.meeting.messages) if (!m.system && !seenMessages.has(m.id)) { totals.statements++; seenMessages.add(m.id); }
        if (voting && (engine.allAliveHaveVoted() || clock - meetingAt > (engine.settings.discussionTime + engine.settings.votingTime) * 1000)) {
          const ejection = engine.resolveVotes();
          if (ejection.ejectedId) {
            if (ejection.wasImpostor) {
              totals.ejectedImpostor++;
              const claims = engine.meeting.messages.filter((m) => !m.system && m.channel === 'all' && m.text.toLowerCase().includes(ejection.ejectedName.toLowerCase()));
              if (claims.some((m) => /i saw .+ eliminate someone/i.test(m.text))) totals.impostorEjectionsWithKillClaim++;
              if (claims.some((m) => /i saw .+ use a vent/i.test(m.text))) totals.impostorEjectionsWithVentClaim++;
            } else totals.ejectedCrew++;
          }
          if (!engine.checkWinCondition()) { engine.resetPlayersToTable(); ai.beginNextRound(); playing = true; }
        }
      }
    }
    if (!matchMeetings) totals.noMeetings++;
    if (!engine.result) totals.unfinished++;
    else {
      totals[engine.result.winner]++;
      totals.reasons[engine.result.reason] = (totals.reasons[engine.result.reason] || 0) + 1;
      totals.time += engine.result.durationSec;
    }
  }
  console.log(`Offline simulation: ${count} matches, seeds ${seedStart}-${seedStart + count - 1}, ${process.env.BALANCE_PLAYERS || 6} players, ${process.env.BALANCE_IMPOSTORS || 1} impostors, visual tasks ${process.env.BALANCE_VISUAL_TASKS === '0' ? 'off' : 'on'} at 60 updates per second`);
  console.log(JSON.stringify({ ...totals, averageDurationSeconds: Math.round(totals.time / Math.max(1, count - totals.unfinished)) }, null, 2));
  assert.equal(totals.unfinished, 0, 'Some matches exceeded 12 simulated minutes');
} finally {
  Math.random = originalRandom;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: originalPerformance });
}
