import assert from 'node:assert/strict';
import { build } from 'esbuild';

process.env.AMONG_V_TEST_MODE = '1';
const { serverTestApi } = await import('../server/index.mjs');
const bundle = await build({ entryPoints: ['src/game/lighting.ts'], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const { hasLineOfSight } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
const doors = Array.from({ length: 6 }, (_, id) => ({ id: String(id), closed: true, progress: 1 }));
let state = 7;
const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
let compared = 0;
for (let i = 0; i < 20000; i++) {
  const x = 100 + random() * 2200, y = 100 + random() * 1320;
  const bx = x + (random() - 0.5) * 700, by = y + (random() - 0.5) * 700;
  if (!serverTestApi.isPointInFloor(x, y) || !serverTestApi.isPointInFloor(bx, by)) continue;
  for (const closed of [false, true]) {
    const actual = serverTestApi.hasBotLineOfSight(x, y, bx, by, { doorsClosedUntil: closed ? 100 : 0 }, 0);
    assert.equal(actual, hasLineOfSight(x, y, bx, by, closed ? doors : []), `Visibility differs for ${x},${y} to ${bx},${by}; closed=${closed}`);
    compared++;
  }
}
assert.ok(compared > 1000);
console.log(`PASS ${compared} client/server line-of-sight comparisons with open and sealed doors`);
