import assert from 'node:assert/strict';
import { BotAIController } from '../src/game/ai.ts';
import { GameEngine } from '../src/game/engine.ts';
import { EffectsPool } from '../src/core/pools.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';

const originalRandom = Math.random;
const originalPerformance = globalThis.performance;
let clock = 1000;
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } });
const totals = { CREW: 0, IMPOSTOR: 0, unfinished: 0, reasons: {}, meetings: 0, statements: 0, ejectedCrew: 0, ejectedImpostor: 0, noMeetings: 0, time: 0 };
const count = Number(process.argv[3] || 100);
try {
  for (let seed = 1; seed <= count; seed++) {
    let state = seed;
    Math.random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
    clock = 1000;
    const ai = new BotAIController();
    const settings = { ...DEFAULT_SETTINGS, playerCount: Number(process.env.BALANCE_PLAYERS || 6), impostorCount: Number(process.env.BALANCE_IMPOSTORS || 1) };
    const engine = new GameEngine(settings, new EffectsPool(), {
      onVent: (p, _id, visible) => { if (visible) ai.recordVentSighting(p, engine); },
      onEliminate: (killer, victim) => ai.recordElimination(killer, victim, engine),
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
            if (ejection.wasImpostor) totals.ejectedImpostor++; else totals.ejectedCrew++;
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
  console.log(`Offline simulation: ${count} matches, ${process.env.BALANCE_PLAYERS || 6} players, ${process.env.BALANCE_IMPOSTORS || 1} impostors at 60 updates per second`);
  console.log(JSON.stringify({ ...totals, averageDurationSeconds: Math.round(totals.time / Math.max(1, count - totals.unfinished)) }, null, 2));
  assert.equal(totals.unfinished, 0, 'Some matches exceeded 12 simulated minutes');
} finally {
  Math.random = originalRandom;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: originalPerformance });
}
