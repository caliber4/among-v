# Free4Talk External App Store Publishing Guide

Among V complies with the official Free4Talk External App Store policies (`ReadMe.md`, `Before-You-Start.md`, `Integration-Guide.md`, `Publish-Guide.md`).

## Compliance Checklist
- [x] **No PII / No Manual Name Input**: Inside Free4Talk, the callsign input is hidden and replaced with Free4Talk's official `external-app-client.html` profile iframes (`type=name` & `type=avatar`). Canvas labels show suit colors only.
- [x] **Real-Time Multi-User Interaction**: Uses Free4Talk's native `window.parent.postMessage` relay (`TCP` for state/actions/votes/chat, `UDP` for throttled movement). Zero external backend server required.
- [x] **Owner Departure Handling**: Deterministic host election falls back to the lowest participant ID when the `OWNER` leaves.
- [x] **Sender Validation**: Always identifies guests via `event.data.from`, validates `event.source === window.parent && event.origin === 'https://www.free4talk.com'`.
- [x] **Minimized Audio Mute**: Immediately mutes all Web Audio output whenever `DISPLAY_MODE === 'MINIMIZED'`.
- [x] **Non-Commercial**: No ads, payments, accounts, or external tracking. Room wins unlock free cosmetic hats; progress is stored only in the player's local browser storage.
- [x] **Exact App Files**: `dist/index.html` and `dist/icon.png` (exact `48 x 48` pixels), relative Vite base (`base: './'`) for GitHub Pages subpath hosting.

## Local Developer Mode Testing
1. Keep Vite running at `http://localhost:5173`.
2. Open any Free4Talk room with `?app-store-dev=true`:
   `https://www.free4talk.com/room/<ROOM_ID>?app-store-dev=true`
3. Open **App Store -> Add New App** and enter `http://localhost:5173/`.
4. Launch **Among V** inside the room.

## GitHub Pages Deployment
1. Run `npm run build`.
2. Push the contents of `dist/` to a public GitHub repo (e.g. `among-v/` folder or `gh-pages` branch).
3. Enable **Settings -> Pages** for that branch/folder.
4. Confirm both `index.html` and `icon.png` (48x48) load over `https://<username>.github.io/<repo>/<path>/`.

## Submission Email Template
Send to: `free4talk.help@gmail.com`
Subject: `Request to Publish an External App on Free4Talk`

```text
App Name: Among V
App Description: Real-time social deduction game aboard Aegis Station. Complete tasks, call meetings, share clues, and vote out Impostors with your room.

GitHub Username: <your-github-username>
GitHub Repository: <your-public-repo>
App Path: <path-containing-index.html-and-icon.png>

Contact Email: <your-email>
```
