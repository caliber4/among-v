# Among V - Project Guide

Original social deduction game set aboard Aegis Station, engineered with Vite + TypeScript + HTML5 Canvas 2D + Web Audio API (plus an authoritative Node.js WebSocket server for online room codes).

## Commands

- `npm install` - Install dependencies
- `npm run dev` - Run Vite dev server (default port 5173)
- `npm run typecheck` - Strict TypeScript check (`tsc --noEmit`)
- `npm run build` - Typecheck and production build to `dist/`
- `npm run preview` - Preview production build locally
- `npm run server` - Run optional authoritative WebSocket multiplayer server (`ws://localhost:8787`)
- `npm run test:soak` - Automated multi-viewport & match-cycle soak test (requires Playwright)

## Context Routing

| Concern | Files |
| --- | --- |
| Entry & orchestration | `src/main.ts`, `src/gameController.ts`, `src/types.ts` |
| Stability core (FSM, loop, pools, disposer, audio) | `src/core/*.ts` |
| Map, doors, cams, pathfinding, lighting, simulation, AI | `src/game/*.ts` |
| Canvas 2D renderer & ejection cinema | `src/game/renderer.ts` |
| HUD, live radar, meeting cinema, menus, consoles | `src/ui/*.ts`, `src/styles.css` |
| 10 tactile mini-tasks | `src/ui/tasks/miniTasks.ts`, `src/ui/tasks/taskModal.ts` |
| Free4Talk SDK & multiplayer server/client | `src/net/free4talk.ts`, `server/index.mjs`, `src/net/client.ts` |
| Soak & multi-viewport QA script | `scripts/soak-test.mjs` |
| Architecture, stability, Free4Talk, external setup | `docs/ARCHITECTURE.md`, `docs/STABILITY_CHECKLIST.md`, `docs/FREE4TALK_PUBLISH.md`, `docs/EXTERNAL_SETUP.md` |
| PWA manifest, 48x48 PNG & SVG icons, service worker | `public/manifest.webmanifest`, `public/icon.png`, `public/icon.svg`, `public/sw.js` |

## Key Invariants

- Strictly zero emojis across UI, code, comments, and docs (use SVG icons in `src/ui/icons.ts`).
- All match transitions flow through `GameFSM` (`src/core/fsm.ts`) with hard per-phase timeouts.
- Fixed timestep (`FIXED_DT = 1/60`) with `MAX_RAW_DT = 0.05` clamp in `src/core/loop.ts`.
- Every listener, timer, interval, RAF, and audio node must be cleaned up via `Disposer` / `destroy()` / `dispose()`.
- Object pools (`EffectsPool`) cap particles, footprints, steam, ghost trails, and callouts for zero GC churn over 24+ hours.
- Map geometry (`src/game/mapData.ts`) is the single source of truth for floors, doors, cameras, collision, pathfinding, and raycast walls.
