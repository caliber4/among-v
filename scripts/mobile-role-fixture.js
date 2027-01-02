import { DEFAULT_SETTINGS } from '../src/types.ts';
import { EffectsPool } from '../src/core/pools.ts';
import { GameEngine } from '../src/game/engine.ts';
import { SABOTAGES, TASK_STATIONS } from '../src/game/mapData.ts';
import { HudOverlay } from '../src/ui/hud.ts';
import { TaskModal } from '../src/ui/tasks/taskModal.ts';
import { MeetingOverlay } from '../src/ui/meeting.ts';

// Deterministic component fixture: uses the production engine, HUD and modal,
// while placing the player directly at scenarios that are random in a match.
export function createRoleFixture() {
  const parent = document.createElement('div');
  parent.className = 'viewport';
  parent.dataset.mobileRoleFixture = '';
  Object.assign(parent.style, { position: 'fixed', inset: '0', zIndex: '10000' });
  document.body.append(parent);
  const engine = new GameEngine(DEFAULT_SETTINGS, new EffectsPool());
  engine.setupLobbyRoster('Pilot', 0, DEFAULT_SETTINGS);
  engine.startMatch();
  const player = engine.localPlayer;
  const events = { uses: 0, closes: 0 };
  const modal = new TaskModal(parent, () => { events.closes++; });
  let vx = 0, vy = 0;
  const noop = () => {};
  const callbacks = {
    onUse() {
      events.uses++;
      const target = engine.getActionAvailability(player).useTarget;
      if (!target) return;
      const kind = target.kind === 'sabotageFix' ? target.sabotage.kind : target.kind === 'task' ? target.task.kind : null;
      if (!kind) return;
      modal.open(kind, kind, {
        onTick: noop, onError: noop,
        onComplete() {
          if (target.kind === 'sabotageFix') engine.fixSabotageNode(target.node);
          else if (target.kind === 'task') engine.completeTask(player, target.station.id);
        },
      });
    },
    onSabotage: (kind) => engine.triggerSabotage(kind),
    onJoystick(x, y) { vx = x; vy = y; },
    onReport: noop, onScan: noop, onEliminate: noop, onVent: noop,
    onVentSelect: noop, onMorphSelect: noop, onToggleMap: noop,
    onOpenSettings: noop, onToggleMute: noop,
  };
  const hud = new HudOverlay(parent, callbacks);
  const meeting = new MeetingOverlay(parent, { onVote: noop, onChat: (text, icon) => engine.addChatMessage(player, text, icon) });
  let meetingOpen = false;
  hud.show(true);
  hud.setJoystickEnabled(true);
  const timer = setInterval(() => {
    engine.movePlayer(player, vx, vy, 1 / 60);
    hud.update(engine, player, engine.getActionAvailability(player), { moved: true, interacted: true, voted: false });
    if (meetingOpen) meeting.update(engine, false, false, { moved: true, interacted: true, voted: false });
  }, 1000 / 60);
  const task = TASK_STATIONS.find((station) => station.kind === 'sequence');
  return {
    engine, player, modal, events,
    repair(kind, node = 'A') {
      player.alive = true; player.role = 'CREW';
      if (engine.sabotage?.id !== kind) { engine.sabotage = null; engine.sabotageCooldown = 0; engine.triggerSabotage(kind); }
      const def = SABOTAGES[kind];
      const pos = node === 'B' ? def.fixB : { x: def.fixX, y: def.fixY };
      player.x = pos.x; player.y = pos.y;
    },
    ghostCrew() {
      engine.sabotage = null; player.alive = false; player.role = 'CREW';
      player.x = task.x; player.y = task.y;
      player.tasks = [{ stationId: task.id, kind: task.kind, label: task.label, roomId: task.roomId, completed: false, common: false }];
    },
    ghostImpostor() {
      player.alive = false; player.role = 'IMPOSTOR'; engine.sabotage = null;
      engine.sabotageCooldown = 0; engine.doorCooldown = 0;
    },
    ghostAtDoor() {
      player.x = 810; player.y = 710;
      const door = engine.doors.find((item) => item.id === 'd-atrium-w');
      door.closed = true; door.progress = 1;
    },
    ghostMeeting() {
      engine.startMeeting(engine.players.find((item) => item !== player && item.alive), 'emergency');
      meetingOpen = true; meeting.show(true);
    },
    livingView() { player.isLocal = false; engine.players.find((item) => item !== player && item.alive).isLocal = true; },
    destroy() { clearInterval(timer); modal.destroy(); meeting.destroy(); hud.destroy(); parent.remove(); },
  };
}
