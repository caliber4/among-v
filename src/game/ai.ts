import { Player, QuickIconId, Vec2 } from '../types';
import { GameEngine } from './engine';
import { hasLineOfSight } from './lighting';
import { REPORT_RADIUS, ROOMS, TASK_STATIONS, VENTS, getRoomAt, getStationById, isPointBlockedByDoor } from './mapData';
import { findPath } from './pathfinding';

interface Sighting {
  roomName: string;
  time: number;
}

interface BotMemory {
  path: Vec2[];
  actionTimer: number;
  taskStationId: string | null;
  fixNode: 'A' | 'B' | null;
  repathTimer: number;
  huntTimer: number;
  riskyKillCheckAt: number;
  suspicion: Map<string, number>;
  trust: Map<string, number>;
  seenNearBody: Map<string, Map<string, number>>;
  seenBodySightings: Set<string>;
  sawVenting: Set<string>;
  sawElimination: Set<string>;
  verifiedVisual: Set<string>;
  lastSawPlayer: Map<string, Sighting>;
  myLastRoom: string;
  voteScheduledAt: number;
  chatScheduledAt: number;
  hasChatted: boolean;
  stuckTimer: number;
  ventElapsed: number;
  ventTraveled: boolean;
  lastX: number;
  lastY: number;
}

const SUSPICION_MIN = -10;
const SUSPICION_MAX = 12;

function clampSuspicion(v: number): number {
  return Math.max(SUSPICION_MIN, Math.min(SUSPICION_MAX, v));
}

/** Only use crew and witnesses the impostor can currently see. */
export function visibleHuntTargets(bot: Player, engine: GameEngine): Player[] {
  const sight = 445 * engine.settings.visionMultiplier;
  const visible = engine.players.filter((p) => p.inMatch !== false && p.alive && !p.inVentId && p.role === 'CREW' &&
    Math.hypot(p.x - bot.x, p.y - bot.y) <= sight && hasLineOfSight(bot.x, bot.y, p.x, p.y, engine.doors));
  return visible.map((player) => ({
    player,
    witnesses: visible.filter((other) => other.id !== player.id && Math.hypot(other.x - player.x, other.y - player.y) < 300 && hasLineOfSight(other.x, other.y, player.x, player.y, engine.doors)).length,
    distance: Math.hypot(player.x - bot.x, player.y - bot.y),
  })).sort((a, b) => a.witnesses - b.witnesses || a.distance - b.distance).map((entry) => entry.player);
}

/**
 * Smart deduction AI for Crewmates and Impostors.
 * Tracks exact room sighting timestamps, buddy trust pairs, visual-task clearances,
 * vent sightings, sabotage repairs (including dual-switch CORE), and meeting consensus.
 */
export class BotAIController {
  private memories = new Map<string, BotMemory>();
  private votingStarted = false;

  reset(): void {
    this.memories.clear();
    this.votingStarted = false;
  }

  beginNextRound(): void {
    for (const mem of this.memories.values()) {
      mem.seenNearBody.clear();
      mem.seenBodySightings.clear();
      mem.sawVenting.clear();
      mem.sawElimination.clear();
      mem.lastSawPlayer.clear();
      mem.riskyKillCheckAt = 0;
      for (const [id, score] of mem.suspicion) mem.suspicion.set(id, score * 0.1);
    }
  }

  private getMem(id: string): BotMemory {
    let m = this.memories.get(id);
    if (!m) {
      m = {
        path: [],
        actionTimer: 0.4 + Math.random() * 1.2,
        taskStationId: null,
        fixNode: null,
        repathTimer: 0,
        huntTimer: 0,
        riskyKillCheckAt: 0,
        suspicion: new Map(),
        trust: new Map(),
        seenNearBody: new Map(),
        seenBodySightings: new Set(),
        sawVenting: new Set(),
        sawElimination: new Set(),
        verifiedVisual: new Set(),
        lastSawPlayer: new Map(),
        myLastRoom: 'ATRIUM',
        voteScheduledAt: 0,
        chatScheduledAt: 0,
        hasChatted: false,
        stuckTimer: 0,
        ventElapsed: 0,
        ventTraveled: false,
        lastX: 0,
        lastY: 0,
      };
      this.memories.set(id, m);
    }
    return m;
  }

  recordVentSighting(venter: Player, engine: GameEngine): void {
    const apparentId = venter.disguisePlayerId ?? venter.id;
    for (const p of engine.players) {
      if (!p.isBot || !p.alive || p.inVentId || p.id === venter.id || p.id === apparentId || p.role === 'IMPOSTOR') continue;
      const dist = Math.hypot(p.x - venter.x, p.y - venter.y);
      const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
      if (dist < vision && hasLineOfSight(p.x, p.y, venter.x, venter.y, engine.doors)) {
        const mem = this.getMem(p.id);
        if (!mem.sawVenting.has(apparentId)) {
          mem.sawVenting.add(apparentId);
          mem.suspicion.set(apparentId, clampSuspicion((mem.suspicion.get(apparentId) ?? 0) + (engine.settings.enableEngineer ? 0.8 : 5.5)));
        }
      }
    }
  }

  recordElimination(killer: Player, victim: Player, engine: GameEngine): void {
    const apparentId = killer.disguisePlayerId ?? killer.id;
    const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
    for (const witness of engine.players) {
      if (!witness.isBot || !witness.alive || witness.inVentId || witness.role !== 'CREW' || witness.id === killer.id || witness.id === apparentId) continue;
      if (Math.hypot(witness.x - victim.x, witness.y - victim.y) > vision ||
          Math.hypot(witness.x - killer.x, witness.y - killer.y) > vision ||
          !hasLineOfSight(witness.x, witness.y, victim.x, victim.y, engine.doors) ||
          !hasLineOfSight(witness.x, witness.y, killer.x, killer.y, engine.doors)) continue;
      const mem = this.getMem(witness.id);
      mem.sawElimination.add(apparentId);
      mem.suspicion.set(apparentId, SUSPICION_MAX);
    }
  }

  recordVisualTask(performer: Player, engine: GameEngine): void {
    for (const p of engine.players) {
      if (!p.isBot || !p.alive || p.inVentId || p.id === performer.id || p.role === 'IMPOSTOR') continue;
      const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
      if (Math.hypot(p.x - performer.x, p.y - performer.y) < vision && hasLineOfSight(p.x, p.y, performer.x, performer.y, engine.doors)) {
        const mem = this.getMem(p.id);
        mem.verifiedVisual.add(performer.id);
        mem.trust.set(performer.id, (mem.trust.get(performer.id) ?? 0) + 4);
      }
    }
  }

  prepareMeeting(engine: GameEngine, delayMs = 0): void {
    this.votingStarted = false;
    const now = performance.now();
    const safeDelay = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    const discMs = engine.settings.discussionTime * 1000;
    const voteWindow = Math.max(7000, Math.min(20000, engine.settings.votingTime * 500));
    const isBodyMeeting = engine.meeting?.reason === 'body';
    for (const p of engine.players) {
      if (!p.isBot || !p.alive) continue;
      const mem = this.getMem(p.id);
      mem.path = [];
      mem.actionTimer = 0;
      mem.ventElapsed = 0;
      mem.ventTraveled = false;
      mem.seenBodySightings.clear();
      if (!isBodyMeeting) mem.seenNearBody.clear();
      else for (const id of mem.seenNearBody.keys()) {
        if (id !== engine.meeting?.bodyId) mem.seenNearBody.delete(id);
      }
      for (const [id, s] of mem.lastSawPlayer.entries()) {
        if (now - s.time > 45000) {
          mem.lastSawPlayer.delete(id);
        }
      }
      mem.hasChatted = false;
      mem.chatScheduledAt = now + safeDelay + 1100 + Math.random() * Math.max(2400, discMs * 0.72 + 2400);
      mem.voteScheduledAt = now + safeDelay + discMs + 1200 + Math.random() * voteWindow;
    }
  }

  updatePlaying(
    engine: GameEngine,
    dt: number,
    onBodyReport: (reporter: Player, bodyId: string) => void
  ): void {
    for (const bot of engine.players) {
      if (!bot.isBot) continue;
      // Ghost bots continue completing tasks calmly!
      if (!bot.alive) {
        if (bot.role === 'CREW') this.updateGhostCrew(bot, dt, engine);
        continue;
      }

      const mem = this.getMem(bot.id);
      const room = getRoomAt(bot.x, bot.y);
      if (room) mem.myLastRoom = room.name;

      if (bot.role === 'CREW' && !bot.inVentId) {
        this.observeWorld(bot, mem, engine, dt);
        const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
        const body = engine.bodies.find(
          (b) => Math.hypot(b.x - bot.x, b.y - bot.y) <= Math.min(REPORT_RADIUS, vision) && hasLineOfSight(bot.x, bot.y, b.x, b.y, engine.doors)
        );
        if (body) {
          onBodyReport(bot, body.id);
          return;
        }
      }

      if (bot.inVentId) {
        mem.ventElapsed += dt;
        mem.actionTimer -= dt;
        if (bot.role === 'IMPOSTOR' && !mem.ventTraveled && mem.ventElapsed >= 0.35) {
          const curVent = VENTS.find((v) => v.id === bot.inVentId);
          if (curVent && curVent.linksTo.length > 0) {
            const destId = curVent.linksTo[Math.floor(Math.random() * curVent.linksTo.length)];
            engine.travelVent(bot, destId);
          }
          mem.ventTraveled = true;
        }
        if (mem.actionTimer <= 0) {
          engine.toggleVent(bot, bot.inVentId);
          mem.path = [];
          mem.actionTimer = 0.5;
          mem.ventElapsed = 0;
          mem.ventTraveled = false;
        }
        continue;
      }

      if (bot.role === 'IMPOSTOR') {
        mem.huntTimer -= dt;
        if (bot.eliminateCooldown <= 4 && mem.huntTimer <= 0) {
          mem.huntTimer = 0.9;
          const targets = visibleHuntTargets(bot, engine);
          if (targets[0]) {
            mem.taskStationId = null;
            mem.actionTimer = 0;
            mem.path = findPath(bot.x, bot.y, targets[0].x, targets[0].y);
            mem.repathTimer = 6;
          }
        }
      }

      // A fake task is only a pose; an impostor can still react to a nearby opening.
      if (bot.role === 'IMPOSTOR' && this.runImpostorTactics(bot, mem, engine)) continue;

      if (mem.actionTimer > 0) {
        mem.actionTimer -= dt;
        bot.vx = 0;
        bot.vy = 0;
        if (mem.actionTimer <= 0 && mem.taskStationId) {
          if (mem.taskStationId === 'FIX_SABOTAGE') {
            engine.fixSabotageNode(mem.fixNode ?? 'A');
            mem.fixNode = null;
          } else if (bot.role === 'CREW') {
            engine.completeTask(bot, mem.taskStationId);
          }
          mem.taskStationId = null;
        }
        continue;
      }

      mem.repathTimer -= dt;
      if (mem.path.length === 0 || mem.repathTimer <= 0) {
        this.chooseDestination(bot, mem, engine);
        mem.repathTimer = 6.2 + Math.random() * 3.8;
      }

      const next = mem.path[0];
      if (!next) continue;
      const dx = next.x - bot.x;
      const dy = next.y - bot.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 22) {
        mem.path.shift();
        if (mem.path.length === 0) {
          if (mem.taskStationId === 'FIX_SABOTAGE' && engine.sabotage) {
            mem.actionTimer = 1.4;
          } else if (mem.taskStationId) {
            mem.actionTimer = bot.role === 'CREW' ? 9 + Math.random() * 4 : 1.9 + Math.random() * 1.7;
          } else {
            mem.actionTimer = 0.55 + Math.random() * 1.25;
          }
        }
      } else {
        const aheadX = bot.x + (dx / dist) * 28;
        const aheadY = bot.y + (dy / dist) * 28;
        if (isPointBlockedByDoor(aheadX, aheadY, 18, engine.doors)) {
          // Wait politely at sealed corridor door instead of burning anti-stuck repath
          bot.vx = 0;
          bot.vy = 0;
          mem.stuckTimer = 0;
        } else {
          engine.movePlayer(bot, dx / dist, dy / dist, dt);
        }
      }

      if (Math.hypot(bot.x - mem.lastX, bot.y - mem.lastY) < 0.35) {
        mem.stuckTimer += dt;
        if (mem.stuckTimer > 1.2) {
          mem.path = [];
          mem.repathTimer = 0;
          mem.stuckTimer = 0;
        }
      } else {
        mem.stuckTimer = 0;
      }
      mem.lastX = bot.x;
      mem.lastY = bot.y;
    }
  }

  private updateGhostCrew(bot: Player, dt: number, engine: GameEngine): void {
    const mem = this.getMem(bot.id);
    if (mem.actionTimer > 0) {
      mem.actionTimer -= dt;
      if (mem.actionTimer <= 0 && mem.taskStationId) {
        engine.completeTask(bot, mem.taskStationId);
        mem.taskStationId = null;
      }
      return;
    }
    const pending = bot.tasks.filter((t) => !t.completed);
    if (pending.length === 0) return;
    const st = getStationById(pending[0].stationId);
    if (!st) return;
    const dx = st.x - bot.x;
    const dy = st.y - bot.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 24) {
      mem.taskStationId = st.id;
      mem.actionTimer = 9;
    } else {
      engine.movePlayer(bot, dx / dist, dy / dist, dt);
    }
  }

  private observeWorld(bot: Player, mem: BotMemory, engine: GameEngine, dt = 1 / 60): void {
    const now = performance.now();
    const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 1 / 60);
    if (engine.bodies.length === 0 && mem.seenNearBody.size > 0) {
      mem.seenNearBody.clear();
    }
    const vision = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
    for (const other of engine.players) {
      if (other.id === bot.id || !other.alive || other.inVentId) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y);
      if (d > vision || !hasLineOfSight(bot.x, bot.y, other.x, other.y, engine.doors)) continue;
      const room = getRoomAt(other.x, other.y);
      const roomName = room?.name ?? 'CORRIDOR';
      // Shapeshifter disguise fools bot observers into logging the disguised identity!
      const apparentId = other.disguisePlayerId ?? other.id;
      if (apparentId !== bot.id) {
        mem.lastSawPlayer.set(apparentId, { roomName, time: now });
      }

      // Buddy trust builds slowly when walking peacefully together
      if (apparentId !== bot.id && engine.bodies.length === 0 && d < 180) {
        mem.trust.set(apparentId, Math.min(3, (mem.trust.get(apparentId) ?? 0) + 0.6 * safeDt));
      }

      for (const body of engine.bodies) {
        if (apparentId !== bot.id && Math.hypot(other.x - body.x, other.y - body.y) < 175 &&
            Math.hypot(bot.x - body.x, bot.y - body.y) <= vision &&
            hasLineOfSight(other.x, other.y, body.x, body.y, engine.doors) &&
            hasLineOfSight(bot.x, bot.y, body.x, body.y, engine.doors)) {
          const sightingKey = `${body.id}:${apparentId}`;
          if (!mem.seenBodySightings.has(sightingKey)) {
            mem.seenBodySightings.add(sightingKey);
            const sightings = mem.seenNearBody.get(body.id) ?? new Map<string, number>();
            sightings.set(apparentId, (sightings.get(apparentId) ?? 0) + 1);
            mem.seenNearBody.set(body.id, sightings);
          }
        }
      }
    }
  }

  private runImpostorTactics(bot: Player, mem: BotMemory, engine: GameEngine): boolean {
    const avail = engine.getActionAvailability(bot);
    // Shapeshifter bots morph into an isolated crewmate when out of sight!
    if (avail.canMorph && Math.random() < 0.015) {
      let witnesses = 0;
      for (const p of engine.players) {
        if (p.id === bot.id || !p.alive || p.role === 'IMPOSTOR') continue;
        if (Math.hypot(p.x - bot.x, p.y - bot.y) < 320 && hasLineOfSight(bot.x, bot.y, p.x, p.y, engine.doors)) {
          witnesses++;
        }
      }
      if (witnesses === 0) {
        const candidates = engine.players.filter((p) => p.alive && p.role === 'CREW');
        if (candidates.length > 0) {
          const disguise = candidates[Math.floor(Math.random() * candidates.length)];
          engine.morphInto(bot, disguise.id);
        }
      }
    }

    if (avail.eliminateTarget) {
      let witnesses = 0;
      for (const p of engine.players) {
        if (p.id === bot.id || p.id === avail.eliminateTarget.id || !p.alive || p.inVentId || p.role === 'IMPOSTOR') continue;
        const d = Math.hypot(p.x - bot.x, p.y - bot.y);
        const sight = (engine.sabotage?.id === 'lights' ? 200 : 350) * engine.settings.visionMultiplier;
        if (d < sight && hasLineOfSight(bot.x, bot.y, p.x, p.y, engine.doors)) witnesses++;
      }
      // When observed, dim the lights before looking for a safer opening.
      if (witnesses > 0 && avail.canSabotageSystem && engine.triggerSabotage('lights')) return true;
      const now = performance.now();
      let takeRisk = false;
      if (witnesses === 1 && now >= mem.riskyKillCheckAt) {
        mem.riskyKillCheckAt = now + 2500;
        takeRisk = Math.random() < 0.12;
      }
      if (witnesses === 0 || takeRisk) {
        engine.tryEliminate(bot, avail.eliminateTarget);
        mem.taskStationId = null;
        mem.actionTimer = 0;
        mem.huntTimer = 7;
        const nearVent = VENTS.find(
          (v) => Math.hypot(v.x - bot.x, v.y - bot.y) <= 90 && hasLineOfSight(bot.x, bot.y, v.x, v.y, engine.doors)
        );
        if (nearVent && Math.random() < 0.65 && engine.toggleVent(bot, nearVent.id)) {
          mem.path = [];
          mem.ventElapsed = 0;
          mem.ventTraveled = false;
          mem.actionTimer = 1.4;
        } else {
          const farRoom = [...ROOMS].sort((a, b) =>
            Math.hypot(b.rect.x + b.rect.w / 2 - bot.x, b.rect.y + b.rect.h / 2 - bot.y) -
            Math.hypot(a.rect.x + a.rect.w / 2 - bot.x, a.rect.y + a.rect.h / 2 - bot.y))[0];
          mem.path = findPath(bot.x, bot.y, farRoom.rect.x + farRoom.rect.w * 0.5, farRoom.rect.y + farRoom.rect.h * 0.5);
        }
        return true;
      }
    }

    if (avail.canSabotage && Math.random() < 0.0024) {
      const r = Math.random();
      if (r < 0.34) engine.triggerSabotage('lights');
      else if (r < 0.62) engine.triggerSabotage('reactor');
      else if (r < 0.82) engine.triggerSabotage('comms');
      else engine.triggerSabotage('doors');
    }
    return false;
  }

  private chooseDestination(bot: Player, mem: BotMemory, engine: GameEngine): void {
    // Crew bots rush to investigate active Noisemaker alert beacons!
    if (bot.role === 'CREW' && engine.noiseAlert && performance.now() < engine.noiseAlert.until) {
      mem.taskStationId = null;
      mem.path = findPath(bot.x, bot.y, engine.noiseAlert.x, engine.noiseAlert.y);
      return;
    }

    if (bot.role === 'CREW' && engine.sabotage) {
      const chance = engine.sabotage.id === 'reactor' ? 0.9 : 0.65;
      if (Math.random() < chance) {
        mem.taskStationId = 'FIX_SABOTAGE';
        if (!engine.sabotage.fixedA) {
          mem.fixNode = 'A';
          mem.path = findPath(bot.x, bot.y, engine.sabotage.fixX, engine.sabotage.fixY);
          return;
        }
        if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
          mem.fixNode = 'B';
          mem.path = findPath(bot.x, bot.y, engine.sabotage.fixBX, engine.sabotage.fixBY);
          return;
        }
      }
    }

    if (bot.role === 'CREW') {
      const pending = bot.tasks.filter((t) => !t.completed);
      if (pending.length > 0) {
        const chosen = pending[Math.floor(Math.random() * pending.length)];
        const st = getStationById(chosen.stationId);
        if (st) {
          mem.taskStationId = st.id;
          mem.path = findPath(bot.x, bot.y, st.x, st.y);
          return;
        }
      }
    } else {
      const visibleCrew = visibleHuntTargets(bot, engine);
      if (bot.eliminateCooldown <= 4 && visibleCrew.length > 0 && Math.random() < 0.6) {
        const target = visibleCrew[0];
        mem.taskStationId = null;
        mem.path = findPath(bot.x, bot.y, target.x, target.y);
        return;
      }
      const fake = TASK_STATIONS[Math.floor(Math.random() * TASK_STATIONS.length)];
      mem.taskStationId = fake.id;
      mem.path = findPath(bot.x, bot.y, fake.x, fake.y);
      return;
    }

    const room = ROOMS[Math.floor(Math.random() * ROOMS.length)];
    mem.taskStationId = null;
    mem.path = findPath(
      bot.x,
      bot.y,
      room.rect.x + 80 + Math.random() * (room.rect.w - 160),
      room.rect.y + 80 + Math.random() * (room.rect.h - 160)
    );
  }

  updateMeeting(engine: GameEngine, votingOpen: boolean): void {
    if (!engine.meeting) return;
    const now = performance.now();
    if (votingOpen && !this.votingStarted) {
      this.votingStarted = true;
      const windowMs = Math.min(8000, engine.settings.votingTime * 500);
      for (const p of engine.players) {
        if (p.isBot && p.alive) this.getMem(p.id).voteScheduledAt = now + 800 + Math.random() * windowMs;
      }
    }

    for (const bot of engine.players) {
      if (!bot.isBot || !bot.alive) continue;
      const mem = this.getMem(bot.id);

      if (!mem.hasChatted && now >= mem.chatScheduledAt) {
        mem.hasChatted = true;
        this.emitBotStatement(bot, mem, engine);
      }

      if (votingOpen && !engine.meeting.votes[bot.id] && now >= mem.voteScheduledAt) {
        const choice = this.pickVoteTarget(bot, mem, engine);
        engine.castVote(bot.id, choice);
      }
    }
  }

  private emitBotStatement(bot: Player, mem: BotMemory, engine: GameEngine): void {
    const meeting = engine.meeting;
    if (!meeting) return;
    const now = performance.now();

    const refFor = (p: Player) => (p.f4tId ? [{ name: p.name, f4tId: p.f4tId }] : undefined);

    if (bot.role === 'CREW') {
      const killerId = Array.from(mem.sawElimination).find((id) => engine.players.some((p) => p.id === id && p.alive));
      const killer = engine.players.find((p) => p.id === killerId);
      if (killer) {
        engine.addChatMessage(bot, `I saw ${killer.name} eliminate someone.`, 'alert', undefined, refFor(killer));
        return;
      }
      if (mem.sawVenting.size > 0) {
        const targetId = Array.from(mem.sawVenting).find((id) => engine.players.some((p) => p.id === id && p.alive));
        const target = engine.players.find((p) => p.id === targetId);
        if (target) {
          engine.addChatMessage(bot, `I saw ${target.name} use a vent.`, 'alert', undefined, refFor(target));
          return;
        }
      }
      const bodySightings = meeting.bodyId ? mem.seenNearBody.get(meeting.bodyId) : undefined;
      if (meeting.reason === 'body' && bodySightings?.size) {
        const [targetId] = Array.from(bodySightings.entries()).sort((a, b) => b[1] - a[1])[0];
        const target = engine.players.find((p) => p.id === targetId && p.alive);
        if (target) {
          const room = meeting.bodyRoomName ?? 'that hall';
          engine.addChatMessage(bot, `I saw ${target.name} near the body in ${room}.`, 'eye', undefined, refFor(target));
          return;
        }
      }
      if (mem.verifiedVisual.size > 0) {
        const safeId = Array.from(mem.verifiedVisual).find((id) => engine.players.some((p) => p.id === id && p.alive));
        const safeP = engine.players.find((p) => p.id === safeId);
        if (safeP) {
          engine.addChatMessage(bot, `I saw ${safeP.name} complete a visual task.`, 'shield', undefined, refFor(safeP));
          return;
        }
      }

      // When Comms were sabotaged, bots report degraded intel naturally
      if (engine.sabotage?.id === 'comms' && Math.random() < 0.5) {
        engine.addChatMessage(bot, 'Comms were down, I missed the timing.', 'alert');
        return;
      }

      // Specific room + timestamp sighting clue
      const sightings = Array.from(mem.lastSawPlayer.entries())
        .map(([id, s]) => ({ id, s, age: Math.round((now - s.time) / 1000) }))
        .filter((x) => x.age < 35 && engine.players.some((p) => p.id === x.id && p.alive))
        .sort((a, b) => a.age - b.age);

      if (sightings.length > 0 && Math.random() < 0.72) {
        const pick = sightings[0];
        const p = engine.players.find((pl) => pl.id === pick.id);
        if (p) {
          engine.addChatMessage(bot, `Saw ${p.name} in ${pick.s.roomName} ${Math.max(2, pick.age)}s ago.`, 'search', undefined, refFor(p));
          return;
        }
      }

      const usedTexts = new Set((engine.meeting?.messages ?? []).map((m) => m.text));
      const lines: Array<{ text: string; icon: QuickIconId }> = [
        { text: `I was in ${mem.myLastRoom}.`, icon: 'check' },
        { text: 'Where was everyone?', icon: 'question' },
        { text: 'Any real proof yet?', icon: 'search' },
        { text: `Finishing tasks near ${mem.myLastRoom}.`, icon: 'check' },
        { text: 'Skip if we have no proof.', icon: 'shield' },
        { text: 'Let us not guess randomly.', icon: 'alert' },
      ];
      const fresh = lines.filter((l) => !usedTexts.has(l.text));
      const pool = fresh.length > 0 ? fresh : lines;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      engine.addChatMessage(bot, pick.text, pick.icon);
    } else {
      // Impostor crafts plausible room alibi or shifts suspicion
      const crew = engine.players.filter((p) => p.alive && p.role === 'CREW');
      const fakeRoom = ROOMS[Math.floor(Math.random() * ROOMS.length)].name;
      if (Math.random() < 0.38 && crew.length > 0) {
        const frame = crew[Math.floor(Math.random() * crew.length)];
        engine.addChatMessage(bot, `${frame.name} was quiet near ${fakeRoom}.`, 'eye', undefined, refFor(frame));
      } else {
        const usedTexts = new Set((engine.meeting?.messages ?? []).map((m) => m.text));
        const lines: Array<{ text: string; icon: QuickIconId }> = [
          { text: `I was doing tasks in ${fakeRoom}.`, icon: 'check' },
          { text: 'Any witnesses?', icon: 'question' },
          { text: 'Vote skip for now?', icon: 'arrow' },
          { text: `Came from ${fakeRoom}, saw nobody.`, icon: 'search' },
        ];
        const fresh = lines.filter((l) => !usedTexts.has(l.text));
        const pool = fresh.length > 0 ? fresh : lines;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        engine.addChatMessage(bot, pick.text, pick.icon);
      }
    }
  }

  private pickVoteTarget(bot: Player, mem: BotMemory, engine: GameEngine): string {
    const alive = engine.players.filter((p) => p.alive && p.id !== bot.id);
    if (alive.length === 0) return 'SKIP';

    if (bot.role === 'CREW') {
      // Factor in meeting chat consensus softly
      const statements = (engine.meeting?.messages ?? [])
        .filter((m) => m.channel === 'all' && !m.system && m.senderId !== bot.id && engine.players.some((p) => p.id === m.senderId && p.alive))
        .map((m) => m.text.trim().toLowerCase());
      let bestId = 'SKIP';
      let bestScore = 1.6;
      for (const p of alive) {
        let s = (mem.suspicion.get(p.id) ?? 0) - (mem.trust.get(p.id) ?? 0) * 0.8 + Math.random() * 0.55;
        const bodyId = engine.meeting?.bodyId;
        if (bodyId && mem.seenNearBody.get(bodyId)?.has(p.id)) s += 2.8;
        if (mem.verifiedVisual.has(p.id)) s -= 4;
        const escName = p.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (statements.some((text) => new RegExp(`^i saw ${escName} eliminate someone[.!]?$`).test(text))) s += 4;
        if (statements.some((text) => new RegExp(`^i saw ${escName} use a vent[.!]?$`).test(text))) s += engine.settings.enableEngineer ? 0.8 : 2.2;
        if (statements.some((text) => new RegExp(`^i saw ${escName} near the body in .+[.!]?$`).test(text))) s += 1.4;
        if (s > bestScore) {
          bestScore = s;
          bestId = p.id;
        }
      }
      return bestId;
    }

    if (Math.random() < 0.5) return 'SKIP';
    const crew = alive.filter((p) => p.role === 'CREW');
    if (crew.length === 0) return 'SKIP';
    return crew[Math.floor(Math.random() * crew.length)].id;
  }
}
