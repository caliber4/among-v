import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';
import { runTaskCoverage } from './mobile-task-coverage.mjs';

const port = 4181;
const url = `http://127.0.0.1:${port}/`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Dev server timed out')), 10000);
    server.stdout.on('data', (data) => {
      if (String(data).includes(`:${port}/`)) { clearTimeout(timer); resolve(); }
    });
    server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Dev server exited: ${code}`)); });
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  const cdp = await context.newCDPSession(page);
  await runTaskCoverage(page, cdp);
  await page.goto(url);
  await page.locator('button[data-quick]').tap();
  await page.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'PLAYING');
  await page.getByText('Drag on the floor to move').waitFor({ state: 'visible' });
  const mute = page.locator('.hud:not(.hidden) [data-mute]');
  await mute.tap();
  if (await mute.getAttribute('aria-label') !== 'Unmute sound' || await mute.getAttribute('aria-pressed') !== 'true') throw new Error('Mute state is not exposed after touch');
  await mute.tap();
  if (await mute.getAttribute('aria-label') !== 'Mute sound' || await mute.getAttribute('aria-pressed') !== 'false') throw new Error('Unmute state is not exposed after touch');
  const state = () => page.evaluate(() => window.__STARCREW_STATE__());
  const before = await state();
  const drag = async (x, y, dx, dy, duration) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy }] });
    await page.waitForTimeout(duration);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await drag(80, 420, 50, 0, 450);
  const after = await state();
  if (!before.position || !after.position || after.position.x - before.position.x < 30) throw new Error('Touch drag did not move the player right');
  await page.locator('[data-toggle-tasks]').tap();
  if (!(await page.locator('[data-task-list]').isVisible())) throw new Error('Touch did not open the task list');
  const task = page.locator('[data-track-task]').first();
  let trackedTask = false;
  if (await task.count()) {
    const taskId = await task.getAttribute('data-track-task');
    await task.tap();
    await page.waitForFunction((id) => [...document.querySelectorAll('[data-track-task]')].some((element) => element.getAttribute('data-track-task') === id && element.getAttribute('aria-pressed') === 'true'), taskId);
    trackedTask = true;
  }
  await page.locator('[data-toggle-tasks]').tap();
  // Approach the central emergency button and wait for its initial cooldown.
  await drag(80, 420, 0, 50, 300);
  const use = page.locator('button[data-use]');
  await page.waitForFunction(() => {
    const button = document.querySelector('.hud:not(.hidden) button[data-use]');
    return button && !button.disabled && button.querySelector('[data-use-lbl]')?.textContent === 'CALL';
  }, null, { timeout: 15000 });
  await use.tap();
  await page.locator('.meeting-tablet').waitFor({ state: 'visible' });
  const endTalk = page.locator('[data-host-skip]');
  if (await endTalk.isVisible()) await endTalk.tap();
  await page.waitForFunction(() => window.__STARCREW_STATE__?.().phase === 'VOTING');
  const skip = page.locator('button[data-skip]');
  await skip.tap();
  const confirm = page.locator('button[data-confirm-vote]');
  await confirm.waitFor({ state: 'visible' });
  if (!(await skip.isEnabled())) throw new Error('Selecting skip locked the vote before confirmation');
  await confirm.tap();
  await page.getByText(/VOTE LOCKED/).waitFor();
  if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
  console.log(`PASS touch onboarding, mute controls, movement, task list${trackedTask ? ' and task tracking' : ' (impostor role)'}, emergency meeting, and vote confirmation`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
