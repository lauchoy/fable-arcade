import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startBoard } from './board.js';

const origin = process.env.RIVER_TEST_URL || 'http://localhost:8080';
const url = origin + '/games/tile-river/index.html?seed=2026';
const canvasMode = page => page.locator('#tiles').getAttribute('data-canvas-board');

async function open(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test('a late core model does not block play; a missing bridge keeps its own SVG', async t => {
  const page = await open(t);
  await page.goto(origin);
  const board = startBoard(1, 2026);
  await page.evaluate(board => localStorage.setItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026',
    JSON.stringify({ version: 1, level: 1, moves: 0, hints: 0, elapsed: 0, sailed: false, board })), board);
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  await page.route('**/straight.glb', async route => { await gate.promise; await route.continue(); });
  const optional = Promise.withResolvers();
  t.after(optional.resolve);
  await page.route('**/index.glb', async route => { await optional.promise; await route.continue(); });
  await page.route('**/bridge.glb', route => route.fulfill({ status: 404 }));
  await page.goto(url);
  await page.locator('#loading').waitFor({ state: 'hidden' });
  const tile = page.locator('[data-tile="10"]');
  const before = await tile.getAttribute('aria-label');
  await tile.click();
  assert.notEqual(await tile.getAttribute('aria-label'), before);
  assert.equal(await canvasMode(page), null);
  gate.resolve();
  await page.locator('#tiles[data-canvas-board]').waitFor();
  assert.equal(await tile.locator('svg').isVisible(), false);
  assert.equal(await page.locator('[data-tile="12"] svg').isVisible(), true);
  optional.resolve();
  assert.equal(await page.evaluate(() => window.__arcadeEnv.error), undefined);
});

for (const failure of ['bad manifest', 'missing core model']) {
  test(failure + ' leaves the entire interactive SVG board in place', async t => {
    const page = await open(t);
    if (failure === 'bad manifest') {
      await page.route('**/manifest.json', route => route.fulfill({ json: { version: 1, models: { straight: 'not-a-digest' } } }));
    } else {
      await page.route('**/bend.glb', route => route.fulfill({ status: 404 }));
    }
    await page.goto(url);
    await page.locator('#loading').waitFor({ state: 'hidden' });
    await page.locator('[data-tile="12"]').click();
    assert.match(await page.locator('[data-tile="12"]').getAttribute('aria-label'), /wet path/i);
    assert.equal(await canvasMode(page), null);
    assert.equal(await page.locator('[data-tile="12"] svg').isVisible(), true);
    assert.equal(await page.evaluate(() => window.__arcadeEnv.error), undefined);
  });
}
