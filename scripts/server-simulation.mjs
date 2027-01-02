import assert from 'node:assert/strict';
import { recordBotVent, recordBotElimination, recordBotVisual, observeBots, prepareBotMeeting, emitBotStatements, chooseBotVote, resetBotRound } from '../server/bot-deduction.mjs';

process.env.AMONG_V_TEST_MODE = '1';
const { advanceRoom, serverTestApi } = await import('../server/index.mjs');
const { defaultSettings, backfillBots, assignRoles, hasBotLineOfSight, markVentAnimation, makeSnapshot, tickRoomBots, visibleHuntTargets } = serverTestApi;
const count = Number(process.argv[2] || 100);
const originalRandom = Math.random;
const originalNow = Date.now;
let clock = 1_000_000;
Date.now = () => clock;

function roomFixture(overrides = {}) {
  const room = {
    code: 'TEST', hostId: 'host', phase: 'PLAYING', phaseEndsAt: 0, matchStartTime: clock,
    lastActivity: clock, settings: { ...defaultSettings(), visionMultiplier: 1.1, eliminateCooldown: 24, votingTime: 45, ...overrides }, players: new Map(),
    sockets: new Map([['host', { readyState: 0 }]]), bodies: [], noiseAlert: null, sabotage: null,
    sabotageCooldownUntil: clock + 12000, doorCooldownUntil: clock + 8000, doorsClosedUntil: 0,
    meetingCooldownUntil: clock + 10000, camViewers: new Set(), meeting: null, ejection: null,
    result: null, lobbyMessages: [], lobbyMsgCounter: 0, posDirty: false,
  };
  backfillBots(room);
  assignRoles(room);
  return room;
}
function seedRandom(seed) {
  let state = seed >>> 0;
  Math.random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
function close(a, b, room, now = clock) { return hasBotLineOfSight(a.x, a.y, b.x, b.y, room, now); }
function basicFixture() {
  const room = roomFixture();
  const bots = [...room.players.values()];
  for (let i = 0; i < bots.length; i++) Object.assign(bots[i], { role: 'CREW', alive: true, inVentId: null, x: 1000 + i * 20, y: 500 });
  return { room, bots, witness: bots[0], suspect: bots[1], victim: bots[2] };
}

try {
  seedRandom(917);
  {
    const { room, witness, suspect, victim, bots } = basicFixture();
    witness.role = 'IMPOSTOR'; witness.x = 1000; witness.y = 500;
    suspect.x = 1050; suspect.y = 500;
    victim.x = 400; victim.y = 700;
    bots[4].x = 1070; bots[4].y = 500; bots[4].inVentId = 'vent-test';
    const targets = visibleHuntTargets(room, witness, clock);
    assert.ok(targets.includes(suspect));
    assert.ok(!targets.includes(victim));
    assert.ok(!targets.includes(bots[4]));
    console.log('PASS online impostor hunting uses visible living crew');
  }
  {
    const { room, bots } = basicFixture();
    const bot = bots[0];
    for (const player of bots) {
      player.isBot = player === bot;
      if (player !== bot) { player.x = 400; player.y = 700; }
    }
    Object.assign(bot, { role: 'IMPOSTOR', subRole: 'STANDARD', x: 1000, y: 500, eliminateCooldownUntil: clock + 2000, botHuntAt: clock + 5000, botWaitUntil: 0, botTarget: null, botPath: [] });
    Math.random = () => 0.3;
    tickRoomBots(room, clock, 0.2);
    assert.ok(bot.botTarget, 'An unseen target should fall back to a station rather than idle');
    assert.ok(bot.botTarget.x !== 400 || bot.botTarget.y !== 700, 'Bot must not track hidden crew');
    seedRandom(917);
    console.log('PASS online impostor patrols rather than tracking hidden crew');
  }
  {
    const { room, witness, suspect, victim } = basicFixture();
    suspect.role = 'IMPOSTOR';
    victim.alive = false;
    recordBotElimination(room, suspect, victim, clock, hasBotLineOfSight);
    room.meeting = { reason: 'body', bodyId: 'body', bodyRoomName: 'ATRIUM', messages: [], votes: {} };
    prepareBotMeeting(room, clock, () => 0);
    emitBotStatements(room, clock + 3000, ['ATRIUM'], () => 0);
    assert.ok(room.meeting.messages.some((m) => m.senderId === witness.id && m.text === `I saw ${suspect.name} eliminate someone.`));
    assert.equal(chooseBotVote(room, witness, () => 0), suspect.id);
    assert.equal(makeSnapshot(room, witness.id).botMemories, undefined);
    resetBotRound(room);
    room.meeting.messages = [];
    assert.equal(chooseBotVote(room, witness, () => 0), 'SKIP');
  }
  {
    const { room, witness, suspect } = basicFixture();
    witness.inVentId = 'v-engine';
    recordBotVent(room, suspect, clock, hasBotLineOfSight);
    room.meeting = { reason: 'emergency', messages: [], votes: {} };
    assert.equal(chooseBotVote(room, witness, () => 0), 'SKIP');
    witness.inVentId = null;
    room.settings.enableEngineer = true;
    recordBotVent(room, suspect, clock, hasBotLineOfSight);
    assert.equal(chooseBotVote(room, witness, () => 0), 'SKIP');
  }
  {
    const { room, witness, suspect } = basicFixture();
    suspect.x = 400; suspect.y = 700;
    assert.equal(close(witness, suspect, room), false);
    recordBotVisual(room, suspect, clock, hasBotLineOfSight);
    observeBots(room, clock, 0.2, hasBotLineOfSight, () => ({ name: 'ATRIUM' }));
    assert.equal(room.botMemories.get(witness.id).sightings.has(suspect.id), false);
  }
  {
    const { room, bots, witness, suspect, victim } = basicFixture();
    const disguise = bots[4];
    suspect.role = 'IMPOSTOR'; suspect.disguisePlayerId = disguise.id;
    victim.alive = false;
    recordBotElimination(room, suspect, victim, clock, hasBotLineOfSight);
    room.meeting = { reason: 'body', bodyId: 'body', bodyRoomName: 'ATRIUM', messages: [], votes: {} };
    assert.equal(chooseBotVote(room, witness, () => 0), disguise.id, 'A witness identifies the apparent disguise');
  }
  {
    const { room, bots, witness, suspect } = basicFixture();
    witness.x = 270; witness.y = 300;
    suspect.x = 1200; suspect.y = 500;
    markVentAnimation(room, 'v-engine', clock);
    assert.deepEqual(makeSnapshot(room, witness.id).ventAnimations.map(e => e.id), ['v-engine']);
    assert.deepEqual(makeSnapshot(room, suspect.id).ventAnimations, []);
    witness.visualTaskUntil = clock + 2000;
    assert.equal(makeSnapshot(room, suspect.id).players.find(p => p.id === witness.id).visualTaskTimer, 0);
    assert.equal(makeSnapshot(room, witness.id).players.find(p => p.id === witness.id).visualTaskTimer, 2);
    witness.inVentId = 'v-engine';
    assert.deepEqual(makeSnapshot(room, witness.id).ventAnimations, []);
    assert.equal(bots.length, 6);
  }
  {
    const { room, bots, suspect, victim } = basicFixture();
    const killer = bots[0], witness = bots[3];
    killer.role = 'IMPOSTOR'; killer.eliminateCooldownUntil = 0;
    for (const bot of bots) { bot.x = 400; bot.y = 700; }
    Object.assign(killer, { x: 1000, y: 500 });
    Object.assign(victim, { x: 1020, y: 500 });
    Object.assign(witness, { x: 1040, y: 500 });
    const previousRandom = Math.random;
    Math.random = () => 0.05;
    tickRoomBots(room, clock, 0.2);
    Math.random = previousRandom;
    assert.equal(victim.alive, false);
    assert.ok(room.botMemories.get(witness.id).eliminations.has(killer.id));
    assert.ok(room.meeting || room.bodies.length, 'The elimination produces a body or meeting');
    assert.ok(suspect.alive);
  }
  console.log('PASS online evidence, vent visibility, bot elimination, round reset, and snapshot secrecy');

  const result = { CREW: 0, IMPOSTOR: 0, unfinished: 0, reasons: {}, meetings: 0, statements: 0, votes: 0, ejectedCrew: 0, ejectedImpostor: 0, time: 0, noMeetings: 0, kills: 0, maxKills: 0, taskProgress: 0, claims: { elimination: 0, vent: 0, body: 0, visual: 0 } };
  for (let seed = 1; seed <= count; seed++) {
    seedRandom(seed);
    clock = 1_000_000;
    const room = roomFixture({ playerCount: Number(process.env.BALANCE_PLAYERS || 6), impostorCount: Number(process.env.BALANCE_IMPOSTORS || 1) });
    let lastMeeting = null;
    let lastEjection = null;
    let seenMessages = new Set();
    let matchMeetings = 0;
    let deadCrew = new Set();
    for (let step = 0; step < 3600 && !room.result; step++) {
      clock += 200;
      advanceRoom(room, clock, 0.2);
      for (const p of room.players.values()) if (p.role === 'CREW' && !p.alive && !p.ejected) deadCrew.add(p.id);
      if (room.meeting && room.meeting !== lastMeeting) {
        result.meetings++; matchMeetings++; lastMeeting = room.meeting; seenMessages = new Set();
      }
      if (room.meeting) for (const m of room.meeting.messages) {
        if (!m.system && !seenMessages.has(m.id)) {
          result.statements++; seenMessages.add(m.id);
          if (m.text.includes('eliminate someone')) result.claims.elimination++;
          else if (m.text.includes('use a vent')) result.claims.vent++;
          else if (m.text.includes('near the body')) result.claims.body++;
          else if (m.text.includes('visual task')) result.claims.visual++;
          const speaker = room.players.get(m.senderId);
          const mem = room.botMemories?.get(m.senderId);
          if (speaker?.role === 'CREW' && mem) {
            for (const target of room.players.values()) {
              if (m.text === `I saw ${target.name} eliminate someone.`) assert.ok(mem.eliminations.has(target.id));
              if (m.text === `I saw ${target.name} use a vent.`) assert.ok(mem.vents.has(target.id));
              if (m.text === `I saw ${target.name} complete a visual task.`) assert.ok(mem.visuals.has(target.id));
              if (m.text === `I saw ${target.name} near the body in ${room.meeting.bodyRoomName}.`) assert.ok(mem.nearBodies.get(room.meeting.bodyId)?.has(target.id));
            }
          }
        }
      }
      if (room.ejection && room.ejection !== lastEjection) {
        lastEjection = room.ejection;
        result.votes += Object.keys(room.ejection.votesSnapshot || {}).length;
        if (room.ejection.ejectedId) {
          if (room.ejection.wasImpostor) result.ejectedImpostor++;
          else result.ejectedCrew++;
        }
      }
    }
    result.kills += deadCrew.size; result.maxKills = Math.max(result.maxKills, deadCrew.size);
    if (!matchMeetings) result.noMeetings++;
    if (!room.result) result.unfinished++;
    else {
      result[room.result.winner]++;
      result.reasons[room.result.reason] = (result.reasons[room.result.reason] || 0) + 1;
      result.time += room.result.durationSec;
      result.taskProgress += room.result.tasksTotal ? room.result.tasksDone / room.result.tasksTotal : 0;
    }
  }
  console.log(`Online server simulation: ${count} matches, ${process.env.BALANCE_PLAYERS || 6} players, ${process.env.BALANCE_IMPOSTORS || 1} impostors`);
  console.log(JSON.stringify({ ...result, averageDurationSeconds: Math.round(result.time / Math.max(1, count - result.unfinished)), averageTaskPercent: Math.round(100 * result.taskProgress / Math.max(1, count - result.unfinished)) }, null, 2));
  assert.equal(result.unfinished, 0, 'Some matches exceeded 12 simulated minutes');
} finally {
  Math.random = originalRandom;
  Date.now = originalNow;
}
