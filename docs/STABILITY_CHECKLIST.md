# 24-Hour Stability Verification Checklist

## Memory Leak Prevention
- [x] `EffectsPool` pre-allocates fixed ring buffers (`360` particles, `180` footprints, `28` callouts).
- [x] `pathfinding.ts` reuses module-level `Uint32Array` / `Int32Array` buffers with monotonic stamp counters.
- [x] `lighting.ts` reuses fixed 72-element `Float32Array` visibility buffers.
- [x] `GameEngine.addChatMessage()` caps meeting history at 72 entries; `server/index.mjs` caps lobby chat at 30 entries.
- [x] `GameRenderer` keeps one offscreen shadow canvas resized only on viewport resize and fixed dust-mote/star arrays.
- [x] `HudOverlay` and `MeetingOverlay` diff-gate DOM writes (`lastTaskKey`, `lastGridKey`, `lastMsgCount`).

## Event Listener, Timer, RAF & Audio Cleanup
- [x] `Disposer` removes all global listeners and clears pending timeouts/intervals/RAFs.
- [x] `FixedLoop.stop()` sets `running = false` and cancels the active RAF handle.
- [x] All 10 mini-tasks return `destroy()` removing listeners, clearing timers, and cancelling local RAF handles.
- [x] `TaskModal.close()` clears its 45s safety timeout and countdown interval.
- [x] `MenusOverlay.destroy()` clears its typewriter ejection interval (`ejectTextTimer`).
- [x] `SoundEngine` disconnects transient nodes on `onended`, stops ambient oscillators, and closes `AudioContext` on `dispose()`.
- [x] `MultiplayerClient.disconnect()` clears its 15s heartbeat interval and closes the socket cleanly.

## Finite State Machine & Hard Timeouts
- [x] `GameFSM` enforces legal transitions across: `LOBBY -> ROLE_REVEAL -> PLAYING -> MEETING_BANNER -> MEETING -> VOTING -> VOTE_REVEAL -> EJECTION -> RESULTS -> RESET`.
- [x] Hard timeouts enforced on every active phase:
  - `ROLE_REVEAL`: 3.2s -> `PLAYING`
  - `MEETING_BANNER`: 1.6s -> `MEETING` (or `VOTING` if discussion is 0s)
  - `MEETING`: `settings.discussionTime` -> `VOTING`
  - `VOTING`: `settings.votingTime + 1s` -> `VOTE_REVEAL`
  - `VOTE_REVEAL`: 2.5s -> `EJECTION`
  - `EJECTION`: 4.2s -> `PLAYING` or `RESULTS`
  - `RESULTS`: 20.0s -> auto-reset to `LOBBY`
  - `TaskModal`: 45.0s -> auto-close
- [x] `GameController.handleFatalError()` recovers to `LOBBY` after 3 consecutive frame errors and restarts cleanly.

## Fixed Timestep & Clamped Delta Time
- [x] `FIXED_DT = 1 / 60`, `MAX_RAW_DT = 0.05`, `MAX_STEPS_PER_FRAME = 5`.
- [x] Input state clears on `window.blur` and `document.visibilitychange`.

## Server Reliability (`server/index.mjs`)
- [x] Per-socket rate limit (`35` messages / `1000ms`).
- [x] 15s ping/pong heartbeat sweep terminates dead sockets.
- [x] Automatic bot takeover on disconnect and `sessionStorage` reconnect token restoration.
- [x] 60s cleanup sweep removes empty rooms idle longer than 20 minutes.
- [x] Full FSM phase timer sweep (`ROLE_REVEAL`, `MEETING_BANNER`, `MEETING`, `VOTING`, `VOTE_REVEAL`, `EJECTION`, `RESULTS`).
- [x] Classic rules server enforcement (tag distance validation, Ghost Impostor sabotage, dual-node CORE/COMMS/Lights sabotage, `vote` tally resolution, `impostorsRemaining` confirm).
- [x] Online anti-desync: client disables local bot AI & win checks when connected; server enforces wall/sealed-door collision, `fix_sabotage` proximity, BFS corridor bot pathing, live ping RTT, and `GET /health` check.
- [x] Auto host migration on leave/disconnect, 6-retry (~30s) WebSocket reconnect with `sessionStorage` token, and 20s lobby seat-hold grace window on unexpected drops.
- [x] Free4Talk host-only `sessionStorage` match backup (90s TTL) + 15s grace period when a new host is promoted mid-match.
