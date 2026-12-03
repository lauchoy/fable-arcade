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
  for (const index of [12, 14]) await game.locator(`[data-tile="${index}"]`).click();
  await game.getByRole('button', { name: 'Sail boat', exact: true }).click();
  await game.getByRole('button', { name: 'Next wall', exact: true }).click();
  assert.match(await game.locator('#status').innerText(), /^Wall 2\/6/);
}

test('arcade Restart starts a fresh run and a later reload resumes it', async t => {
  const context = await play(t);
  const page = await context.newPage();
  await page.goto(base);
  await page.locator('[data-play="tile-river"]').click();
  const game = page.frameLocator('#gameFrame');
  await openWallTwo(game);

  await Promise.all([
    page.waitForEvent('framenavigated', frame => new URL(frame.url()).searchParams.has('r')),
    page.locator('#gameRestart').click(),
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
