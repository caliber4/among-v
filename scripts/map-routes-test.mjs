import assert from 'node:assert/strict';
import { findPath } from '../src/game/pathfinding.ts';
import { DOORS, INTERACT_RADIUS, PLAYER_RADIUS, SPAWN_POINTS, TASK_STATIONS, isPointWalkable, isPointBlockedByDoor } from '../src/game/mapData.ts';
import { hasLineOfSight } from '../src/game/lighting.ts';
import { GameEngine } from '../src/game/engine.ts';
import { EffectsPool } from '../src/core/pools.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';

for (const start of SPAWN_POINTS) {
  for (const station of TASK_STATIONS) {
    const path = findPath(start.x, start.y, station.x, station.y);
    let previous = start;
    let reachable = false;
    for (const next of path) {
      const distance = Math.hypot(next.x - previous.x, next.y - previous.y);
      const steps = Math.max(1, Math.ceil(distance / 3));
      let blocked = false;
      for (let i = 1; i <= steps; i++) {
        const x = previous.x + (next.x - previous.x) * i / steps;
        const y = previous.y + (next.y - previous.y) * i / steps;
        if (!isPointWalkable(x, y, PLAYER_RADIUS)) { blocked = true; break; }
        if (Math.hypot(station.x - x, station.y - y) < INTERACT_RADIUS && hasLineOfSight(x, y, station.x, station.y)) {
          reachable = true;
          break;
        }
      }
      if (reachable) break;
      if (blocked) break;
      previous = next;
    }
    assert.ok(reachable, `Station ${station.id} was not reachable from spawn ${start.x},${start.y}`);
  }
}
console.log(`PASS routes from ${SPAWN_POINTS.length} spawns to ${TASK_STATIONS.length} stations`);

for (const door of DOORS) {
  for (const direction of [-1, 1]) {
    const engine = new GameEngine(DEFAULT_SETTINGS, new EffectsPool());
    engine.setupLobbyRoster('Pilot', 0, DEFAULT_SETTINGS);
    const player = engine.localPlayer;
    player.x = door.x + door.w / 2; player.y = door.y + door.h / 2;
    engine.doors.find((state) => state.id === door.id).closed = true;
    for (let i = 0; i < 120 && isPointBlockedByDoor(player.x, player.y, PLAYER_RADIUS, engine.doors); i++) {
      engine.movePlayer(player, door.vertical ? direction : 0, door.vertical ? 0 : direction, 1 / 60);
    }
    assert.ok(!isPointBlockedByDoor(player.x, player.y, PLAYER_RADIUS, engine.doors), `Cannot escape ${door.id} in direction ${direction}`);
  }
}
console.log(`PASS escape from ${DOORS.length} closing doors in both directions`);
