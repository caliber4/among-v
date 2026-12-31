# External Setup Checklist

Track every external service or deployment configuration outside this repository. Never store secret keys, tokens, or passwords here.

## Local / Offline Mode
- [x] No external services, databases, or API keys required (`2026-12-31`).

## Free4Talk External App Store (Primary Target)
- [x] Built-in `postMessage` adapter (`src/net/free4talk.ts`), `MINIMIZED` audio mute, profile iframes, and `48x48` `public/icon.png` (`2026-12-31`).
- [x] Publish `dist/` to a public GitHub Pages repo (`https://caliber4.github.io/among-v/`) via GitHub Actions `pages.yml` (`2026-12-31`).
- [x] Test in a live room with `?app-store-dev=true` and submit publishing email per `docs/FREE4TALK_PUBLISH.md` — **Approved** by Free4Talk support (`2027-01-01`).

## Optional Standalone Multiplayer Server (`server/index.mjs`)
- [ ] Host `server/index.mjs` on a Node.js host supporting WebSockets (Railway, Render, Fly.io, or VPS).
- [ ] Health check endpoint available at `GET /health` returning `{ ok, rooms, clients, uptimeSec }`.
- [ ] Env var `PORT`: not set externally (defaults to `8787`).
- [ ] Frontend env var `VITE_WS_URL`: set to `wss://<your-server-domain>` when deploying static `dist/` over HTTPS (falls back to `${protocol}//${hostname}:8787` locally).

## Static Frontend Hosting
- [ ] Deploy `dist/` output from `npm run build` to Vercel, Netlify, Cloudflare Pages, or any static host.
- [ ] Configure build command `npm run build` and output directory `dist`.
