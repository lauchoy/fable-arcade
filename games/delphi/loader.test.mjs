import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const base = process.env.DELPHI_TEST_URL || 'http://localhost:8080';

test('Delphi keeps the procedural scan when scan.glb returns 404', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  const scanUrl = new URL('/games/delphi/assets/scan.glb', base).href;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.location().url !== scanUrl) errors.push(message.text());
  });
  await page.route(scanUrl, route => route.fulfill({ status: 404, body: 'Not found' }));

  const [missing] = await Promise.all([
    page.waitForResponse(scanUrl),
    page.goto(new URL('/games/delphi/index.html', base).href),
  ]);
  assert.equal(missing.status(), 404);

  const mountedAt = await page.waitForFunction(() => {
    const env = window.__arcadeEnv;
    return env?.assets.size === 2 && document.querySelector('#loading').hidden && env.frame;
  });
  await page.waitForFunction(frame => window.__arcadeEnv.frame > frame + 1, await mountedAt.jsonValue());

  const state = await page.evaluate(() => {
    const env = window.__arcadeEnv;
    return {
      scanGeometry: env.nodes.get('scan')?.geometry,
      proceduralScanRendered: env.scene.parts.some(part => part.name === 'scan'),
      assetNodes: env.scene.inspect().assets.map(asset => asset.node).sort(),
      runtimeError: env.error ?? null,
    };
  });
  assert.deepEqual(state, {
    scanGeometry: 'box',
    proceduralScanRendered: true,
    assetNodes: ['mark-0', 'mark-1', 'mark-2', 'studio-art'],
    runtimeError: null,
  });
  assert.deepEqual(errors, []);
});
