import assert from 'node:assert/strict';
import { BotAIController } from '../src/game/ai.ts';
import { GameEngine } from '../src/game/engine.ts';
import { EffectsPool } from '../src/core/pools.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { VENTS } from '../src/game/mapData.ts';
import { chooseBotVote } from '../server/bot-deduction.mjs';

let failures = 0;
function scenario(name, fn) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}: ${error.message}`); }
}
function setup() {
  const ai = new BotAIController();
  const engine = new GameEngine(DEFAULT_SETTINGS, new EffectsPool(), {
    onVent: (p, _ventId, visible) => { if (visible) ai.recordVentSighting(p, engine); },
    onEliminate: (killer, victim) => ai.recordElimination?.(killer, victim, engine),
    onMeetingStart: () => ai.prepareMeeting(engine),
  });
  engine.setupLobbyRoster('Pilot', 1, DEFAULT_SETTINGS);
  engine.players.forEach((p, i) => { p.role = 'CREW'; p.alive = true; p.x = 1000 + i * 30; p.y = 500; p.inVentId = null; });
  const [local, witness, suspect, victim, other] = engine.players;
  return { ai, engine, local, witness, suspect, victim, other, mem: ai.getMem(witness.id) };
}
function observe(ai, witness, engine) { ai.observeWorld(witness, ai.getMem(witness.id), engine, 1 / 60); }
function body(id, x, y) { return { id, playerId: id, suitIndex: 0, name: id, x, y, roomId: 'atrium', spawnTime: performance.now(), scanned: false }; }
function vote(ai, witness, engine) { return ai.pickVoteTarget(witness, ai.getMem(witness.id), engine); }

scenario('A hidden player in a vent is not observed as walking nearby', () => {
  const { ai, engine, witness, suspect, mem } = setup();
  suspect.inVentId = 'vent-test';
  observe(ai, witness, engine);
  assert.equal(mem.lastSawPlayer.has(suspect.id), false);
});
scenario('A venting witness cannot see another player vent', () => {
  const { ai, engine, witness, suspect, mem } = setup();
  witness.inVentId = 'vent-test';
  ai.recordVentSighting(suspect, engine);
  assert.equal(mem.sawVenting.has(suspect.id), false);
});
scenario('Bots do not accuse a player near a body outside their vision', () => {
  const { ai, engine, witness, suspect, mem } = setup();
  engine.settings.visionMultiplier = 0.6;
  witness.x = 900; suspect.x = 1100; witness.y = suspect.y = 500;
  engine.bodies = [body('body-far', 1250, 500)];
  observe(ai, witness, engine);
  assert.equal(mem.seenNearBody.get('body-far')?.has(suspect.id) ?? false, false);
});
scenario('Visible proximity to the reported body is usable evidence', () => {
  const { ai, engine, witness, suspect, local, mem } = setup();
  const found = body('found', suspect.x, suspect.y);
  engine.bodies = [found];
  for (const p of engine.players) if (p !== witness && p !== suspect) { p.x = 400; p.y = 600; }
  observe(ai, witness, engine);
  assert.equal(mem.seenNearBody.get(found.id)?.has(suspect.id), true);
  engine.startMeeting(local, 'body', found);
  assert.equal(vote(ai, witness, engine), suspect.id);
});
scenario('A crew bot responds to a clear vent report from another player', () => {
  const { ai, engine, local, witness, suspect } = setup();
  engine.startMeeting(local, 'emergency');
  engine.addChatMessage(local, `I saw ${suspect.name} use a vent.`, 'alert');
  assert.equal(vote(ai, witness, engine), suspect.id);
});
scenario('A denial is not mistaken for an accusation', () => {
  const { ai, engine, local, witness, suspect } = setup();
  engine.startMeeting(local, 'emergency');
  engine.addChatMessage(local, `I did not see ${suspect.name} use a vent.`, 'alert');
  assert.equal(vote(ai, witness, engine), 'SKIP');
});
scenario('A crew bot does not treat a ghost message as living testimony', () => {
  const { ai, engine, local, witness, suspect, other } = setup();
  engine.startMeeting(local, 'emergency');
  other.alive = false;
  engine.addChatMessage(other, `I saw ${suspect.name} use a vent.`, 'alert');
  assert.equal(vote(ai, witness, engine), 'SKIP');
});
scenario('A visible elimination gives the witness actionable evidence', () => {
  const { ai, engine, witness, suspect, victim } = setup();
  suspect.role = 'IMPOSTOR'; suspect.eliminateCooldown = 0;
  assert.equal(engine.tryEliminate(suspect, victim), true);
  engine.startMeeting(witness, 'body', engine.bodies[0]);
  ai.emitBotStatement(witness, ai.getMem(witness.id), engine);
  assert.equal(engine.meeting.messages.at(-1).text, `I saw ${suspect.name} eliminate someone.`);
  assert.equal(vote(ai, witness, engine), suspect.id);
});
scenario('No evidence leads a crew bot to skip', () => {
  const { ai, engine, local, witness } = setup();
  engine.startMeeting(local, 'emergency');
  assert.equal(vote(ai, witness, engine), 'SKIP');
});

scenario('Evidence from a different body is not attributed to the reported body', () => {
  const { ai, engine, witness, suspect, local } = setup();
  const first = body('first', suspect.x, suspect.y);
  const second = body('second', 1300, 500);
  engine.bodies = [first, second];
  for (const p of engine.players) if (p !== witness && p !== suspect) { p.x = 400; p.y = 600; }
  observe(ai, witness, engine);
  engine.startMeeting(local, 'body', second);
  assert.equal(vote(ai, witness, engine), 'SKIP');
});
scenario('An engineer-enabled lobby treats a vent sighting as uncertain', () => {
  const { ai, engine, witness, suspect, local } = setup();
  engine.settings.enableEngineer = true;
  ai.recordVentSighting(suspect, engine);
  engine.startMeeting(local, 'emergency');
  assert.equal(vote(ai, witness, engine), 'SKIP');
});
scenario('Old sightings do not become fresh evidence in the next round', () => {
  const { ai, engine, witness, suspect, local, mem } = setup();
  ai.recordVentSighting(suspect, engine);
  engine.startMeeting(local, 'emergency');
  ai.beginNextRound();
  assert.equal(mem.sawVenting.size, 0);
  assert.equal(vote(ai, witness, engine), 'SKIP');
});
scenario('A hidden vent journey is not witnessed at its destination', () => {
  const { ai, engine, witness, suspect, mem } = setup();
  suspect.role = 'IMPOSTOR';
  const from = VENTS.find(v => v.linksTo.length);
  const dest = VENTS.find(v => v.id === from.linksTo[0]);
  suspect.inVentId = from.id;
  suspect.x = from.x; suspect.y = from.y;
  witness.x = dest.x; witness.y = dest.y;
  assert.equal(engine.travelVent(suspect, dest.id), true);
  assert.equal(mem.sawVenting.has(suspect.id), false);
});
scenario('Starting voting early schedules a prompt bot vote', () => {
  const { ai, engine, local, witness, mem } = setup();
  engine.settings.discussionTime = 30;
  engine.startMeeting(local, 'emergency');
  ai.updateMeeting(engine, true);
  assert.ok(mem.voteScheduledAt - performance.now() < 9000);
});

scenario('Online crew skip without evidence and follow public eyewitness testimony', () => {
  const { engine, local, witness, suspect, other } = setup();
  const room = { players: new Map(engine.players.map(p => [p.id, p])), settings: engine.settings, meeting: { messages: [] } };
  assert.equal(chooseBotVote(room, witness, () => 0.99), 'SKIP');
  room.meeting.messages.push({ senderId: local.id, channel: 'all', text: `I saw ${suspect.name} use a vent.` });
  assert.equal(chooseBotVote(room, witness), suspect.id);
  room.meeting.messages[0].senderId = other.id;
  other.alive = false;
  assert.equal(chooseBotVote(room, witness), 'SKIP');
});
scenario('Online crew do not turn an engineer vent sighting into a conviction', () => {
  const { engine, local, witness, suspect } = setup();
  const room = { players: new Map(engine.players.map(p => [p.id, p])), settings: { ...engine.settings, enableEngineer: true }, meeting: { messages: [{ senderId: local.id, channel: 'all', text: `I saw ${suspect.name} use a vent.` }] } };
  assert.equal(chooseBotVote(room, witness), 'SKIP');
});
scenario('Four seeded bot matches progress through deduction and voting', () => {
  const originalRandom = Math.random;
  const originalPerformance = globalThis.performance;
  let clock = 1000;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } });
  try {
    for (let seed = 1; seed <= 4; seed++) {
      let state = seed;
      Math.random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
      const { ai, engine } = setup();
      engine.startMatch();
      for (const p of engine.players) p.isBot = true;
      let meetings = 0;
      let playing = true;
      let meetingAt = 0;
      let voted = false;
      let votes = 0;
      let chats = 0;
      for (let step = 0; step < 6000 && !engine.result; step++) {
        clock += 50;
        if (playing) {
          ai.updatePlaying(engine, 0.05, (reporter, id) => {
            const found = engine.bodies.find(b => b.id === id);
            if (found && playing) { engine.startMeeting(reporter, 'body', found); meetings++; playing = false; meetingAt = clock; voted = false; }
          });
          if (playing) engine.tickPlaying(0.05);
        } else {
          const voting = clock - meetingAt >= engine.settings.discussionTime * 1000;
          ai.updateMeeting(engine, voting);
          if (voting && (engine.allAliveHaveVoted() || clock - meetingAt > (engine.settings.discussionTime + engine.settings.votingTime) * 1000)) {
            votes += Object.keys(engine.meeting.votes).length;
            chats += engine.meeting.messages.filter(m => !m.system).length;
            engine.resolveVotes();
            voted = true;
            if (!engine.checkWinCondition()) { engine.resetPlayersToTable(); ai.beginNextRound(); playing = true; }
          }
        }
      }
      assert.ok(engine.result, `match ${seed} did not finish`);
      if (meetings) { assert.ok(voted, `match ${seed} did not complete voting`); assert.ok(votes > 0); assert.ok(chats > 0); }
      console.log(`  match ${seed}: ${engine.result.winner} (${engine.result.reason}), ${meetings} meetings, ${votes} votes, ${chats} statements`);
    }
  } finally {
    Math.random = originalRandom;
    Object.defineProperty(globalThis, 'performance', { configurable: true, value: originalPerformance });
  }
});
if (failures) process.exitCode = 1;

