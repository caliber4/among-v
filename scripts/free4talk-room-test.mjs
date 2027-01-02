import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { chromium, devices } from 'playwright';

// Local Free4Talk protocol emulator. Separate browser contexts represent devices.
const sockets = new Map();
const packets = [];
const latencyMs = Math.max(0, Number(process.env.F4T_LATENCY_MS) || 0);
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style></head><body><iframe id="game" src="http://localhost:3456/"></iframe><script>
const id=new URL(location.href).searchParams.get('id');
const game=document.querySelector('#game');
const socket=new WebSocket('ws://localhost:6969/relay?id='+id);
window.disconnectRoom=()=>socket.close();
let ready=false, list=[];
function send(cmd,data,from){game.contentWindow.postMessage({cmd,data,from},'http://localhost:3456')}
function handshake(){if(ready&&socket.readyState===1){send('ME',{id,role:id==='owner'?'OWNER':'GUEST'});send('PARTICIPANT_LIST',list);send('READY')}}
socket.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.type==='participants'){list=msg.list;if(ready)send('PARTICIPANT_LIST',list)}else if(msg.type==='relay')send('MESSAGE',msg.data,msg.from)};
socket.onopen=handshake;
window.addEventListener('message',e=>{if(e.source!==game.contentWindow||e.origin!=='http://localhost:3456')return;const msg=e.data;if(msg.cmd==='READY'){ready=true;handshake()}else if(msg.cmd==='MESSAGE'&&socket.readyState===1)socket.send(JSON.stringify(msg))});
</script></body></html>`;
const parent = http.createServer((req, res) => {
  if (req.url?.startsWith('/external-app-client.html')) {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><body style="margin:0;color:inherit;font:12px system-ui">Player</body>');
  } else { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); }
});
const wss = new WebSocketServer({ server: parent, path: '/relay' });
function announce() {
  const list = [...sockets.keys()].map((id) => ({ id, role: id === 'owner' ? 'OWNER' : 'GUEST' }));
  for (const ws of sockets.values()) if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'participants', list }));
}
wss.on('connection', (ws, req) => {
  const id = new URL(req.url, 'http://localhost:6969').searchParams.get('id');
  sockets.set(id, ws); announce();
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.cmd !== 'MESSAGE') return;
    packets.push({ from: id, to: msg.to, protocol: msg.protocol, data: msg.data });
    for (const to of String(msg.to).split('|')) {
      const peer = sockets.get(to);
      if (peer?.readyState === 1) {
        const payload = JSON.stringify({ type: 'relay', from: id, data: msg.data });
        if (latencyMs) setTimeout(() => { if (peer.readyState === 1) peer.send(payload); }, latencyMs);
        else peer.send(payload);
      }
    }
  });
  ws.on('close', () => { if (sockets.get(id) === ws) { sockets.delete(id); announce(); } });
});

const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '3456', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  parent.listen(6969, '127.0.0.1');
  await once(parent, 'listening');
  await Promise.race([new Promise((resolve) => vite.stdout.on('data', (chunk) => { if (String(chunk).includes(':3456/')) resolve(); })), new Promise((_, reject) => setTimeout(() => reject(new Error('Vite did not start')), 10000))]);
  browser = await chromium.launch({ headless: true });
  const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const guestContext = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const helperContext = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const spectatorContext = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  for (const context of [hostContext, guestContext, helperContext, spectatorContext]) await context.addInitScript(() => {
    if (location.origin === 'http://localhost:3456' && !localStorage.getItem('amongv_prefs_v3')) {
      localStorage.setItem('amongv_prefs_v3', JSON.stringify({ settings: { playerCount: 4, impostorCount: 1, tasksPerPlayer: 3, discussionTime: 0, votingTime: 15, eliminateCooldown: 10, botBackfill: false } }));
    }
  });
  const errors = [];
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const helperPage = await helperContext.newPage();
  for (const [name, page] of [['host', hostPage], ['guest', guestPage], ['helper', helperPage]]) page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`));
  await hostPage.goto('http://localhost:6969/?id=owner');
  await guestPage.goto('http://localhost:6969/?id=guest');
  await helperPage.goto('http://localhost:6969/?id=helper');
  const getFrame = (page) => page.frames().find((frame) => frame.url().startsWith('http://localhost:3456/'));
  await hostPage.waitForFunction(() => document.querySelector('#game')?.contentWindow);
  await guestPage.waitForFunction(() => document.querySelector('#game')?.contentWindow);
  await helperPage.waitForFunction(() => document.querySelector('#game')?.contentWindow);
  let host = getFrame(hostPage), guest = getFrame(guestPage), helper = getFrame(helperPage);
  await host.locator('[data-start]').waitFor({ state: 'visible' });
  await guest.getByText('Waiting for host to start...').waitFor({ state: 'visible' });
  await host.waitForFunction(() => window.__STARCREW_STATE__?.().players === 3);
  await guest.waitForFunction(() => window.__STARCREW_STATE__?.().players === 3);
  assert.ok(packets.some((p) => p.from === 'guest' && p.data?.t === 'f4t_join_req'));
  await guest.locator('[data-ltab="style"]').tap();
  assert.match(await guest.locator('.f4t-me-badge iframe[title="Participant avatar"]').getAttribute('src'), /external-app-client\.html\?type=avatar/);
  assert.equal(await guest.locator('[data-hat="star"]').isDisabled(), true);
  assert.match(await guest.locator('.reward-progress').innerText(), /0 ROOM WINS/);
  await host.locator('[data-start]').click();
  await host.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  await guest.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  await helper.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  const spectatorPage = await spectatorContext.newPage();
  spectatorPage.on('pageerror', (error) => errors.push(`spectator: ${error.message}`));
  await spectatorPage.goto('http://localhost:6969/?id=observer');
  const spectator = getFrame(spectatorPage);
  await spectator.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  const before = await guest.evaluate(() => window.__STARCREW_STATE__().position);
  const cdp = await guestContext.newCDPSession(guestPage);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 70, y: 440 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 120, y: 440 }] });
  await guestPage.waitForTimeout(400);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const after = await guest.evaluate(() => window.__STARCREW_STATE__().position);
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 15, 'Guest touch movement should move the player');
  assert.ok(packets.some((p) => p.from === 'guest' && p.protocol === 'UDP' && p.data?.t === 'f4t_move'));
  const moveDeadline = Date.now() + 5000;
  while (Date.now() < moveDeadline && !packets.some((p) => p.from === 'owner' && p.data?.t === 'f4t_pos' && p.data.p?.some((row) => row[0] === 'f4t-guest' && Math.hypot(row[1] - before.x, row[2] - before.y) > 15))) await guestPage.waitForTimeout(50);
  assert.ok(packets.some((p) => p.from === 'owner' && p.data?.t === 'f4t_pos' && p.data.p?.some((row) => row[0] === 'f4t-guest' && Math.hypot(row[1] - before.x, row[2] - before.y) > 15)), 'Host should reconcile and broadcast the guest movement');
  console.log('PASS Free4Talk host and mobile guest join, lobby, role reveal, and touch movement');

  await hostPage.keyboard.down('KeyD'); await hostPage.waitForTimeout(500); await hostPage.keyboard.up('KeyD');
  await hostPage.keyboard.down('KeyS'); await hostPage.waitForTimeout(300); await hostPage.keyboard.up('KeyS');
  await host.waitForFunction(() => {
    const button = document.querySelector('.hud:not(.hidden) [data-use]');
    return button && !button.disabled && button.querySelector('[data-use-lbl]')?.textContent === 'CALL';
  }, null, { timeout: 15000 });
  await host.locator('.hud:not(.hidden) [data-use]').click();
  for (const frame of [host, guest, helper]) await frame.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'VOTING');
  for (const frame of [host, guest, helper]) {
    await frame.locator('.vote-card[data-pid="f4t-owner"]').click();
    await frame.locator('[data-confirm-vote]').click();
  }
  await host.getByRole('dialog', { name: 'Match results' }).waitFor({ state: 'visible', timeout: 20000 });
  await guest.getByRole('dialog', { name: 'Match results' }).waitFor({ state: 'visible', timeout: 5000 });
  await helper.getByRole('dialog', { name: 'Match results' }).waitFor({ state: 'visible', timeout: 5000 });
  await spectator.getByRole('dialog', { name: 'Match results' }).waitFor({ state: 'visible', timeout: 5000 });
  if (process.env.F4T_SCREENSHOT) await guestPage.screenshot({ path: process.env.F4T_SCREENSHOT });
  const hostWon = await host.getByRole('heading', { name: 'YOU WIN' }).isVisible();
  const guestWon = await guest.getByRole('heading', { name: 'YOU WIN' }).isVisible();
  const helperWon = await helper.getByRole('heading', { name: 'YOU WIN' }).isVisible();
  assert.ok(hostWon || guestWon || helperWon, 'At least one room player should win this fixture match');
  const progress = async (frame) => frame.evaluate(() => JSON.parse(localStorage.getItem('amongv_room_rewards_v1') || '{"wins":0}').wins);
  assert.equal(await progress(host), hostWon ? 1 : 0);
  assert.equal(await progress(guest), guestWon ? 1 : 0);
  assert.equal(await progress(helper), helperWon ? 1 : 0);
  assert.equal(await progress(spectator), 0);
  await spectator.getByRole('heading', { name: 'MATCH OVER' }).waitFor({ state: 'visible' });
  const winnerPage = guestWon ? guestPage : helperPage;
  let winner = guestWon ? guest : helper;
  await winner.getByText('NEW HAT: STAR').waitFor({ state: 'visible' });
  // A page reconnecting to the same result must not claim the win twice.
  await winnerPage.reload();
  winner = getFrame(winnerPage);
  await winner.getByRole('dialog', { name: 'Match results' }).waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await progress(winner), 1);
  await host.locator('[data-tolobby]').click();
  await winner.locator('[data-ltab="style"]').waitFor({ state: 'visible' });
  await winner.locator('[data-ltab="style"]').click();
  await winner.locator('[data-hat="star"]').click();
  assert.ok(await winner.locator('[data-hat="star"]').evaluate((el) => el.classList.contains('is-active')));
  const winnerId = guestWon ? 'guest' : 'helper';
  const syncDeadline = Date.now() + 5000;
  while (Date.now() < syncDeadline && !packets.some((p) => p.from === 'owner' && p.data?.t === 'f4t_snap' && p.data.snap?.players?.some((player) => player.id === `f4t-${winnerId}` && player.hat === 'star'))) await winnerPage.waitForTimeout(50);
  assert.ok(packets.some((p) => p.from === winnerId && p.data?.t === 'f4t_profile' && p.data.hat === 'star'), 'Winner should send the equipped hat to the host');
  assert.ok(packets.some((p) => p.from === 'owner' && p.data?.t === 'f4t_snap' && p.data.snap?.players?.some((player) => player.id === `f4t-${winnerId}` && player.hat === 'star')), 'Host should share the equipped hat with the room');
  await winnerPage.reload();
  winner = getFrame(winnerPage);
  await winner.locator('[data-ltab="style"]').waitFor({ state: 'visible' });
  await winner.locator('[data-ltab="style"]').click();
  assert.ok(await winner.locator('[data-hat="star"]').evaluate((el) => el.classList.contains('is-active')));
  assert.equal(await progress(winner), 1);
  const oldMatchId = packets.findLast((p) => p.from === 'owner' && p.data?.t === 'f4t_snap' && p.data.snap?.phase === 'RESULTS')?.data.snap.matchId;
  await host.locator('[data-start]:not([disabled])').waitFor({ state: 'visible', timeout: 10000 });
  await host.locator('[data-start]').click();
  await host.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  await winner.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  const nextMatchId = packets.findLast((p) => p.from === 'owner' && p.data?.t === 'f4t_snap' && p.data.snap?.phase === 'PLAYING')?.data.snap.matchId;
  assert.ok(oldMatchId && nextMatchId && oldMatchId !== nextMatchId, 'Replay must use a new match identity');
  // A replacement host has only a filtered snapshot and must not simulate the match.
  guest = getFrame(guestPage); helper = getFrame(helperPage);
  await hostPage.evaluate(() => window.disconnectRoom());
  await guest.locator('.f4t-pause-overlay').waitFor({ state: 'visible', timeout: 8000 });
  await helper.locator('.f4t-pause-overlay').waitFor({ state: 'visible', timeout: 8000 });
  const pausedPosition = await guest.evaluate(() => window.__STARCREW_STATE__().position);
  await guestPage.waitForTimeout(1200);
  assert.equal((await guest.evaluate(() => window.__STARCREW_STATE__())).phase, 'PLAYING');
  assert.deepEqual(await guest.evaluate(() => window.__STARCREW_STATE__().position), pausedPosition);
  await hostPage.reload();
  host = getFrame(hostPage);
  await guest.locator('.f4t-pause-overlay').waitFor({ state: 'hidden', timeout: 10000 });
  await helper.locator('.f4t-pause-overlay').waitFor({ state: 'hidden', timeout: 10000 });
  await host.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  await hostPage.evaluate(() => window.disconnectRoom());
  await guest.locator('.f4t-pause-overlay').waitFor({ state: 'visible', timeout: 8000 });
  await guest.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'LOBBY', null, { timeout: 22000 });
  await helper.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'LOBBY', null, { timeout: 6000 });
  assert.equal(await progress(winner), 1, 'Interrupted match must not award a win');
  assert.deepEqual(errors, []);
  console.log('PASS rewards, spectator exclusion, room hat sync, replay, host recovery, and safe host departure');
} finally {
  await browser?.close();
  for (const ws of sockets.values()) ws.terminate();
  wss.close(); parent.close(); vite.kill('SIGTERM');
}
