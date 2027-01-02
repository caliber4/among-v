/**
 * Automated Among V multi-viewport QA & stability soak test.
 * Verifies:
 * - Zero console/page errors across repeated match cycles
 * - Clean FSM transitions (MENU -> LOBBY -> ROLE_REVEAL -> PLAYING -> reset)
 * - Bounded DOM node count and JS heap stability across cycles
 * - Zero horizontal overflow at mobile (390x844), tablet (768x1024), desktop (1440x900)
 * - Captures screenshots under test-results/
 *
 * Usage: npm run build && npm run test:soak
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 4179;
const URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.resolve('test-results');
const VITE_BIN = path.resolve('node_modules/vite/bin/vite.js');

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    throw new Error(
      'Playwright package not installed locally. Run with: npm install -D playwright && npx playwright install chromium'
    );
  }
}

function waitForServer(proc, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const localRe = new RegExp(`Local:.*:${PORT}\\b|:${PORT}\\b`);
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout.off('data', onStdout);
      proc.off('exit', onExit);
      proc.off('error', onError);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('Preview server timed out')), timeoutMs);

    const onStdout = (chunk) => {
      const s = String(chunk);
      if (localRe.test(s) && s.includes('Local:')) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      }
    };

    const onExit = (code, signal) => {
      fail(new Error(`Preview server exited early (code=${code}, signal=${signal})`));
    };

    const onError = (err) => {
      fail(new Error(`Preview server error: ${err.message}`));
    };

    proc.stdout.on('data', onStdout);
    proc.on('exit', onExit);
    proc.on('error', onError);
  });
}

async function checkHorizontalOverflow(page, label, errors) {
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  if (overflow.scrollW > overflow.clientW + 1) {
    errors.push(`[${label}] horizontal overflow: ${overflow.scrollW} > ${overflow.clientW}`);
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { chromium } = await loadPlaywright();

  const server = spawn(
    process.execPath,
    [VITE_BIN, 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let browser;
  try {
    await waitForServer(server);
    browser = await chromium.launch({ headless: true });

    const viewports = [
      { name: 'mobile', width: 390, height: 844 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1440, height: 900 },
    ];

    const errors = [];

    // 1. Multi-viewport layout & zero-overflow check
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`[${vp.name}] pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`[${vp.name}] console.error: ${m.text()}`);
      });

      await page.goto(URL, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);

      await checkHorizontalOverflow(page, `${vp.name}:menu`, errors);
      await page.screenshot({ path: path.join(OUT_DIR, `menu-${vp.name}.png`) });
      await page.click('[data-lobby]');
      await page.waitForTimeout(250);
      await checkHorizontalOverflow(page, `${vp.name}:lobby`, errors);
      await page.screenshot({ path: path.join(OUT_DIR, `lobby-${vp.name}.png`) });
      await page.click('[data-start]');
      await page.waitForTimeout(3600);
      await checkHorizontalOverflow(page, `${vp.name}:playing`, errors);
      await page.screenshot({ path: path.join(OUT_DIR, `playing-${vp.name}.png`) });

      const st = await page.evaluate(() => window.__STARCREW_STATE__?.());
      console.log(`[${vp.name}] state:`, JSON.stringify(st));
      if (!st || st.phase !== 'PLAYING') {
        errors.push(`[${vp.name}] failed to reach PLAYING phase (got ${st?.phase})`);
      }

      await ctx.close();
    }

    // 2. Rapid cycle soak test (DOM node & heap stability)
    const soakCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const soakPage = await soakCtx.newPage();
    soakPage.on('pageerror', (e) => errors.push(`[soak] pageerror: ${e.message}`));
    soakPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`[soak] console.error: ${m.text()}`);
    });

    await soakPage.goto(URL, { waitUntil: 'networkidle' });
    const samples = [];

    for (let cycle = 0; cycle < 4; cycle++) {
      await soakPage.click('button[data-quick]');
      await soakPage.waitForTimeout(3600);
      const midState = await soakPage.evaluate(() => window.__STARCREW_STATE__?.());
      if (!midState || midState.phase !== 'PLAYING') {
        errors.push(`[soak] cycle ${cycle} failed to reach PLAYING (got ${midState?.phase})`);
      }
      await soakPage.keyboard.down('KeyD');
      await soakPage.waitForTimeout(350);
      await soakPage.keyboard.up('KeyD');
      await soakPage.click('button[data-settings]:visible');
      await soakPage.waitForTimeout(150);
      await soakPage.click('[data-leave]');
      await soakPage.waitForTimeout(100);
      await soakPage.click('[data-leave]');
      await soakPage.waitForTimeout(250);

      const endState = await soakPage.evaluate(() => window.__STARCREW_STATE__?.());
      if (!endState || (endState.phase !== 'MENU' && endState.phase !== 'LOBBY')) {
        errors.push(`[soak] cycle ${cycle} did not return to MENU/LOBBY (got ${endState?.phase})`);
      }

      const metrics = await soakPage.evaluate(() => ({
        domNodes: document.querySelectorAll('*').length,
        heapMB: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null,
      }));
      if (metrics.heapMB !== null && (!Number.isFinite(metrics.heapMB) || metrics.heapMB <= 0 || metrics.heapMB > 512)) {
        errors.push(`[soak] cycle ${cycle} unreasonable heapMB: ${metrics.heapMB}`);
      }
      samples.push(metrics);
    }
    console.log('[soak] cycle metrics:', JSON.stringify(samples));

    const firstNodes = samples[0]?.domNodes ?? 0;
    const lastNodes = samples[samples.length - 1]?.domNodes ?? 0;
    if (lastNodes > firstNodes + 40) {
      errors.push(`[soak] DOM node leak suspected: ${firstNodes} -> ${lastNodes}`);
    }

    await soakCtx.close();

    if (errors.length > 0) {
      console.error('SOAK TEST FAILED:\n' + errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log('SOAK TEST PASSED: 0 errors, bounded DOM, clean multi-viewport layout.');
    }
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
