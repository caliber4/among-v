# Among V Architecture

## High-Level Flow

```
main.ts -> GameController
  |-- Disposer              (central listener, timer, interval, RAF cleanup)
  |-- GameFSM               (LOBBY -> ROLE_REVEAL -> PLAYING -> MEETING_BANNER -> MEETING -> VOTING -> VOTE_REVEAL -> EJECTION -> RESULTS -> RESET)
  |-- FixedLoop             (1/60s physics step, rawDt clamped <= 0.05s, error boundary)
  |-- EffectsPool           (pre-allocated particles, steam, dust, ghost trails, shockwaves, footprints, callouts)
  |-- SoundEngine           (hybrid CC0 Kenney MP3 samples in public/sfx/ + Web Audio ambience/heartbeat)
  |-- GameEngine            (authoritative simulation, Ghost Mode, Classic Rules parity, Medic/Engineer/Noisemaker/Shapeshifter)
  |-- BotAIController       (BFS nav, sighting timestamps, buddy trust, visual verification, consensus voting)
  |-- GameRenderer          (2.5D bulkheads, contoured suits, live room props, cams, doors, dust motes, 72-ray fog, ejection cinema)
  |-- MultiplayerClient     (optional ws client with room codes, reconnect tokens, heartbeats, full state sync)
  |-- UI Overlays           (HudOverlay + live radar, StationConsolesOverlay, MeetingOverlay, MenusOverlay, MinimapOverlay, TaskModal)
```

## Key Systems

- **Map Systems (`src/game/mapData.ts`)**: 6 animated corridor airlock doors (`DOORS`), 4 sweeping security cameras (`CAMERAS`), 3 station consoles (`CONSOLES` for live Security Cameras and Admin anonymous occupancy table), dual-switch CORE Meltdown (`fixA` / `fixB`), `COMMS DOWN` sabotage (hides task bar & disables cameras/admin table), common task stations (`t-atrium-card`, `t-thrusters-wires`), and 19 task stations spanning 10 distinct mini-tasks.
- **Classic Rules Parity (`src/game/engine.ts`)**:
  - Shared `commonTasks` assigned identically to every player and mirrored into Impostor `FAKE TASKS`.
  - Kill/tag cooldown pauses while inside a vent.
  - Ghost Impostors can still sabotage lights, comms, core, and corridor doors.
  - `taskBarUpdates` (`always` / `meetings` / `never`), `anonymousVotes` (`?` vote pips), and `tagDistance` (`short` / `medium` / `long`).
  - Engineer max vent stay duration (`12s` auto-eject countdown).
- **Special Roles (`src/game/engine.ts`, Custom Lobby toggleable, default OFF)**:
  - `MEDIC` (Crew): one-time body scan revealing approximate time since downed.
  - `ENGINEER` (Crew): vent access on 18s cooldown with 12s max stay timer.
  - `NOISEMAKER` (Crew): emits a station-wide pulsing alert pointer for 6s when downed.
  - `SHAPESHIFTER` (Impostor): morph into any living crewmate's suit/visor/name for 12s (20s cooldown).
- **Zero-Glass Tactile UI & Visuals (`src/styles.css`, `src/ui/*`)**: Solid matte-steel panels with thick `#090f1a` ink borders, 3D pressable buttons, hero Main Menu with `HOW TO PLAY` 3-icon visual card, right-docked live walking Lobby Deck, Cobalt Industrial Meeting Tablet, contoured suits with utility belt/backpack/dual-glint visor, and PWA manifest/icon (`public/manifest.webmanifest`, `public/icon.svg`).
- **10 Tactile Mini-Tasks (`src/ui/tasks/miniTasks.ts`)**: Wires, Sequence, Timing Dial, Debris Clear, Breaker Switches, Fuel Hold-to-Fill, Keycard Swipe, Meteor Defense, Signal Match, and Sample Centrifuge.
- **Cinematic Meetings (`src/ui/menus.ts`, `src/ui/meeting.ts`)**: 1.6s slam-in alert banner, discussion & voting with SVG countdown ring, 2.5s animated Vote Reveal (or neutral `?` dots when Anonymous Votes is enabled), and Canvas-rendered Airlock Ejection Cinema with typewriter caption.
- **Cosmetics, Presets & Stats (`src/types.ts`, `src/core/storage.ts`, `src/ui/menus.ts`, `src/ui/meeting.ts`)**: Selectable hats (`auto`/`none`/`cap`/`crown`/`sprout`/`halo`/`antenna`/`beanie`) rendered on both Canvas suits and SVG portraits (synced online), 6 patterned meeting card themes (`ivory`/`stripes`/`stars`/`grid`/`hazard`/`circuit`), 1-tap `KIDS 5+` / `CLASSIC` / `EXPERT` lobby presets, and persistent `localStorage` career stats (`matches`, `crewWins`, `impWins`, `tasksDone`, `bestStreak`) shown on the Main Menu.
- **Offline AI & Visual Tasks (`src/game/ai.ts`, `src/game/mapData.ts`)**: Bot Shapeshifters morph when isolated, disguises fool crew observations, Crew bots rush to active `NOISEMAKER` death pings, Impostor bots trigger `comms` sabotage, Crew bots note degraded intel when Comms are down, and 3 stations (`Bio Scan`, `Fuel Cell`, `Meteor Shield`) display visual task confirmation rings.
- **PWA Offline Support (`public/manifest.webmanifest`, `public/icon.svg`, `public/sw.js`)**: Production builds register `sw.js` for installable offline caching of static assets (skipping WebSocket/API calls).
- **Free4Talk External App Adapter (`src/net/free4talk.ts`)**: Official `window.parent.postMessage` integration (`ME`, `PARTICIPANT_LIST`, `DISPLAY_MODE`, `READY`, `MESSAGE`). Uses `TCP` for snapshots/votes/chat/actions and `UDP` for throttled movement, hides manual name inputs in favor of official `external-app-client.html` profile iframes, forces audio mute on `DISPLAY_MODE === 'MINIMIZED'`, and performs deterministic host re-election when `OWNER` leaves (zero external backend needed).
- **Authoritative Server (`server/index.mjs`)**: HTTP `GET /health` + WebSocket upgrade on the same `PORT`. Exact map coords (`mapData.ts` parity for `ROOMS`, `CORRIDORS`, `DOORS`, `lights`/`reactor`/`comms`, tasks, vents, spawns), server-side wall & sealed-door collision (Ghosts phase freely), `fix_sabotage` proximity check (`<= 195px`), BFS corridor pathfinding for authoritative server bot AI (200ms sweep), `iconId` relay on meeting chat, unique suit auto-pick, `update_profile`, `kick_player`, `leave_room`, auto host migration, role secrecy, validated `move` (speed-clamped), `task_complete`, `eliminate`, `sabotage` (Ghost Impostor), `vent`, `morph`, `NOISEMAKER` alerts, `impostorsRemaining`, rate limiting, reconnect tokens, and 20m stale-room cleanup.
- **Online Client Reconciliation (`src/net/client.ts`, `src/gameController.ts`)**: Reads `VITE_WS_URL` (falls back to `:8787`), measures live `pingMs` RTT (8s interval), relays `iconId` in quick-chat, disables local `BotAIController` / win checks when online, reconciles full roster/tasks/roles/bodies/sabotage/meeting/ejection/result from server snapshots with clock-offset timers, auto-retries dropped sockets up to 3x, and exposes Lobby `COPY` code, `HOST`/`GUEST` pill, live `PING` badge, inline Lobby Chat drawer (draft & focus safe), locked guest settings, and `KICK` controls.

## Bot deduction and balance checks

Offline and server-hosted bots track visible room sightings, body proximity, vent use, witnessed eliminations, visual tasks, and trust. Meeting statements and votes use those memories; living players cannot receive ghost testimony or private bot memories. A shapeshifter is identified by their apparent appearance. Server snapshots include short-lived vent and visual-task effects only for players who can see them. The server and offline AI run in separate simulations, so changes to one should be checked against both.

`npm run test:deduction` runs focused evidence regressions. `npm run test:visibility` compares server and client visibility with open and closed doors. `npm run test:balance` runs seeded bot-only matches through both actual simulation loops. Set `BALANCE_PLAYERS` and `BALANCE_IMPOSTORS` to compare other lobby sizes. `npm run test:online` starts a local server and two WebSocket clients, so it requires permission to bind a local port. Bot-only results expose stalled matches and extreme rule imbalances; they do not establish human play balance or enjoyment.

Server and offline bot task durations are tuned separately because the two movement and update loops have different travel and interaction pacing. Server bot task actions take 4–7 seconds in a one-impostor lobby and 2.6–4.8 seconds with multiple impostors; ghost actions take 7 or 5 seconds, respectively. Offline living bots take 9–13 seconds and ghost bots take 9 seconds. These numbers are balance parameters, not player task timers.
