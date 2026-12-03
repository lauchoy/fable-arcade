import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const base = process.env.RIVER_TEST_URL || 'http://localhost:8080';

async function play(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 640, height: 700 } });
  return context;
}

async function openWallTwo(game) {
  for (const index of [12, 14]) await game.locator(`[data-tile="${index}"]`).dispatchEvent('click');
  await game.getByRole('button', { name: 'Sail boat', exact: true }).dispatchEvent('click');
  await game.getByRole('button', { name: 'Next wall', exact: true }).dispatchEvent('click');
  assert.match(await game.locator('#status').innerText(), /^Wall 2\/6/);
}

test('arcade Restart starts a fresh run and a later reload resumes it', async t => {
  const context = await play(t);
  const page = await context.newPage();
  await page.goto(base);
  await page.locator('[data-play="tile-river"]').dispatchEvent('click');
  const game = page.frameLocator('#gameFrame');
  await openWallTwo(game);

  await Promise.all([
    page.waitForEvent('framenavigated', frame => new URL(frame.url()).searchParams.has('r')),
    page.locator('#gameRestart').dispatchEvent('click'),
  ]);
  await game.locator('[data-tile="12"]').waitFor();
  assert.match(await game.locator('#status').innerText(), /^Wall 1\/6 · 0 moves/);

  await openWallTwo(game);
  const frame = await page.locator('#gameFrame').elementHandle().then(handle => handle.contentFrame());
  await Promise.all([
    page.waitForEvent('framenavigated', event => event === frame),
    frame.evaluate(() => location.reload()),
  ]);
  await game.locator('[data-tile="12"]').waitFor();
  assert.match(await game.locator('#status').innerText(), /^Wall 2\/6/);
});

test('a standalone restart link cannot delete the saved wall', async t => {
  const context = await play(t);
  const page = await context.newPage();
  const url = base + '/games/tile-river/index.html';
  await page.goto(url);
  await openWallTwo(page);

  await page.goto(url + '?r=123');
  await page.locator('[data-tile="12"]').waitFor();
  assert.match(await page.locator('#status').innerText(), /^Wall 2\/6/);
});

test('a stale tab cannot overwrite a cleared or later wall', async t => {
  const context = await play(t);
  const older = await context.newPage(), newer = await context.newPage();
  const url = base + '/games/tile-river/index.html';
  await older.goto(url);
  await older.locator('[data-tile="12"]').waitFor();
  await newer.goto(url);
  for (const index of [12, 14]) await newer.locator(`[data-tile="${index}"]`).dispatchEvent('click');
  await newer.getByRole('button', { name: 'Sail boat', exact: true }).dispatchEvent('click');

  const read = () => newer.evaluate(() => localStorage.getItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026'));
  const cleared = await read();
  await older.locator('[data-tile="12"]').dispatchEvent('click');
  const afterClear = await read();

  await newer.getByRole('button', { name: 'Next wall', exact: true }).dispatchEvent('click');
  const advanced = await read();
  await older.locator('[data-tile="13"]').dispatchEvent('click');
  const afterAdvance = await read();

  const position = raw => {
    const { level, sailed } = JSON.parse(raw);
    return [level + 1, sailed];
  };
  assert.deepEqual([position(afterClear), position(afterAdvance)], [[1, true], [2, false]]);
  assert.equal(afterClear, cleared);
  assert.equal(afterAdvance, advanced);
});
