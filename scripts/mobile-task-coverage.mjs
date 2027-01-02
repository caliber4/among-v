// Runs the production task modal with touch input in a controlled mobile fixture.
export async function runTaskCoverage(page, cdp) {
  await page.goto(new URL(page.url()).origin);
  await page.evaluate(async () => {
    const { TaskModal } = await import('/src/ui/tasks/taskModal.ts');
    const parent = document.createElement('div');
    parent.className = 'viewport';
    Object.assign(parent.style, { position: 'fixed', inset: '0', zIndex: '9999' });
    document.body.append(parent);
    const modal = new TaskModal(parent, () => {});
    window.taskFixture = { modal, completed: 0, errors: 0, open(kind) {
      this.completed = 0; this.errors = 0;
      modal.open(kind, kind, { onTick() {}, onError: () => this.errors++, onComplete: () => this.completed++ });
    }};
  });
  const open = (kind) => page.evaluate((k) => window.taskFixture.open(k), kind);
  const done = async (kind) => {
    await page.waitForFunction(() => window.taskFixture.completed === 1, null, { timeout: 10000 });
    await page.waitForFunction(() => !window.taskFixture.modal.isOpen);
    console.log(`PASS touch task: ${kind}`);
  };
  const touch = async (x, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const center = async (locator) => {
    const b = await locator.boundingBox();
    if (!b) throw new Error('Touch target is not visible');
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const solveSequence = async () => {
    for (let i = 1; i <= 8; i++) await page.locator(`.seq-btn[data-num="${i}"]`).tap();
  };
  const solveSwitches = async () => {
    while (await page.locator('.breaker[aria-pressed="false"]').count()) {
      await page.locator('.breaker[aria-pressed="false"]').first().tap();
    }
  };
  const solveSignal = async () => {
    for (let i = 0; i < 6 && await page.locator('[data-freq-badge]').textContent() !== 'LOCKED'; i++) {
      await page.locator('[data-step="freq:1"]').tap();
    }
    if (await page.locator('[data-freq-badge]').textContent() !== 'LOCKED') throw new Error('Could not lock frequency');
    for (let i = 0; i < 8 && await page.locator('[data-phase-badge]').textContent() !== 'LOCKED'; i++) {
      await page.locator('[data-step="phase:-1"]').tap();
    }
    for (let i = 0; i < 8 && await page.locator('[data-phase-badge]').textContent() !== 'LOCKED'; i++) {
      await page.locator('[data-step="phase:1"]').tap();
    }
  };

  await open('wires');
  for (const letter of ['A', 'B', 'C', 'D']) {
    await page.getByRole('button', { name: `Left cable ${letter}` }).tap();
    await page.getByRole('button', { name: `Right socket ${letter}` }).tap();
  }
  await done('wires');
  await open('debris');
  await page.touchscreen.tap(5, 400);
  await page.waitForFunction(() => !window.taskFixture.modal.isOpen);
  console.log('PASS touch task: deliberate backdrop close');
  await open('sequence'); await solveSequence(); await done('sequence');
  await open('dial');
  for (let attempts = 0; attempts < 12 && await page.locator('.dial-pips .pip-on').count() < 3; attempts++) {
    await page.waitForFunction(() => {
      const needle = document.querySelector('.dial-needle');
      const path = document.querySelector('.dial-zone')?.getAttribute('d');
      if (!needle || !path) return false;
      const match = path.match(/^M ([\d.]+) ([\d.]+)/);
      if (!match) return false;
      const angle = (x, y) => (Math.atan2(x - 100, 100 - y) * 180 / Math.PI + 360) % 360;
      const current = angle(Number(needle.getAttribute('x2')), Number(needle.getAttribute('y2')));
      const start = angle(Number(match[1]), Number(match[2]));
      const delta = (current - start + 360) % 360;
      return delta > 16 && delta < 40;
    }, null, { timeout: 9000, polling: 'raf' });
    const p = await center(page.locator('[data-lock]')); await touch(p.x, p.y);
    await page.waitForTimeout(80);
  }
  await done('dial');
  await open('debris');
  for (const item of await page.locator('.debris-item').all()) await item.tap();
  await done('debris');
  await open('switches'); await solveSwitches(); await done('switches');
  await open('fuel');
  const fuel = await center(page.locator('[data-fill]'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [fuel] });
  await page.waitForFunction(() => parseInt(document.querySelector('.fuel-readout')?.textContent || '0') >= 85);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await done('fuel');
  await open('keycard');
  const card = await center(page.locator('[data-card]'));
  const reader = await page.locator('.card-reader').boundingBox();
  const cardBox = await page.locator('[data-card]').boundingBox();
  const distance = Math.max(120, reader.width - cardBox.width - 20);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [card] });
  for (let i = 1; i <= 8; i++) {
    await page.waitForTimeout(75);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: card.x + distance * i / 8, y: card.y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await done('keycard');
  await open('meteors');
  for (let i = 0; i < 6;) {
    const rock = page.locator('.meteor-rock:not(.meteor-hit)').first();
    const p = await center(rock); await touch(p.x, p.y);
    await page.waitForTimeout(35);
    i = Number(await page.locator('[data-mc]').textContent());
  }
  await done('meteors');
  await open('signal'); await solveSignal(); await done('signal');
  await open('centrifuge');
  await page.locator('[data-spin]').tap();
  await page.locator('.vial.is-anomaly').waitFor();
  await page.locator('.vial.is-anomaly').tap();
  await done('centrifuge');

  await page.evaluate(async () => {
    window.taskFixture.modal.destroy();
    const { createRoleFixture } = await import('/scripts/mobile-role-fixture.js');
    window.roleFixture = createRoleFixture();
  });
  const role = page.locator('[data-mobile-role-fixture]');
  const setupRepair = (kind, node = 'A') => page.evaluate(({ kind, node }) => window.roleFixture.repair(kind, node), { kind, node });
  const useRepair = async (kind, node, solve) => {
    await setupRepair(kind, node);
    const use = role.locator('[data-use]');
    await page.waitForFunction(() => {
      const fixture = window.roleFixture;
      return fixture.engine.getActionAvailability(fixture.player).useTarget?.kind === 'sabotageFix' &&
        !document.querySelector('[data-mobile-role-fixture] [data-use]').disabled;
    });
    await use.tap();
    await page.waitForFunction(() => window.roleFixture.modal.isOpen, null, { timeout: 3000 }).catch(async () => {
      throw new Error(`Repair modal did not stay open: ${JSON.stringify(await page.evaluate(() => window.roleFixture.events))}`);
    });
    await solve();
    await page.waitForFunction(() => !window.roleFixture.modal.isOpen);
  };
  await useRepair('lights', 'A', solveSwitches);
  if (await page.evaluate(() => window.roleFixture.engine.sabotage !== null)) throw new Error('Lights repair did not clear sabotage');
  console.log('PASS touch repair: lights');
  await useRepair('comms', 'A', solveSignal);
  if (await page.evaluate(() => window.roleFixture.engine.sabotage !== null)) throw new Error('Comms repair did not clear sabotage');
  console.log('PASS touch repair: comms');
  await useRepair('reactor', 'A', solveSequence);
  if (!(await page.evaluate(() => window.roleFixture.engine.sabotage?.fixedA && !window.roleFixture.engine.sabotage?.fixedB))) throw new Error('Core A did not remain fixed while B was pending');
  await useRepair('reactor', 'B', solveSequence);
  if (await page.evaluate(() => window.roleFixture.engine.sabotage !== null)) throw new Error('Core B did not clear sabotage');
  console.log('PASS touch repair: core A and B');

  await page.evaluate(() => window.roleFixture.ghostCrew());
  await page.waitForFunction(() => !document.querySelector('[data-mobile-role-fixture] [data-use]').disabled);
  await role.locator('[data-use]').tap();
  await solveSequence();
  await page.waitForFunction(() => window.roleFixture.player.tasks[0].completed);
  await page.waitForFunction(() => !window.roleFixture.modal.isOpen);
  console.log('PASS ghost crew: touch and complete task');

  await page.evaluate(() => { window.roleFixture.ghostImpostor(); window.roleFixture.ghostAtDoor(); });
  await page.waitForFunction(() => !document.querySelector('[data-mobile-role-fixture] [data-sab]').disabled);
  const joy = await center(role.locator('[data-joy]'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [joy] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: joy.x + 50, y: joy.y }] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  if (await page.evaluate(() => window.roleFixture.player.x) <= 880) throw new Error('Ghost did not move through the sealed door');
  await role.locator('[data-sab]').tap();
  await role.locator('[data-sab-kind="lights"]').tap();
  await page.waitForFunction(() => window.roleFixture.engine.sabotage?.id === 'lights');
  await role.locator('[data-sab]').tap();
  await role.locator('[data-sab-kind="doors"]').tap();
  await page.waitForFunction(() => window.roleFixture.engine.doorCooldown > 0);
  console.log('PASS ghost impostor: phase through door, sabotage lights, seal doors');
  await page.evaluate(() => window.roleFixture.ghostMeeting());
  await role.locator('[data-quick-toggle]').tap();
  await role.locator('[data-phrase]').first().tap();
  await page.waitForFunction(() => window.roleFixture.engine.meeting.messages.some((message) => message.channel === 'ghost' && !message.system));
  await role.locator('.chat-msg.is-ghost').waitFor({ state: 'visible' });
  await page.evaluate(() => window.roleFixture.livingView());
  await page.waitForFunction(() => !document.querySelector('[data-mobile-role-fixture] .chat-msg.is-ghost'));
  console.log('PASS ghost chat: touch quick phrase and hide it from living players');
  await page.evaluate(() => window.roleFixture.destroy());
}
